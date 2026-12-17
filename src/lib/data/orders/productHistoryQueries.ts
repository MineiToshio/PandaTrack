import type { Prisma, SellerType, StoreStatus } from "../../../../generated/prisma/client";
import { prisma } from "@/lib/prisma";

export type HistoryProductKind = "received" | "cancelled";

/**
 * One product that already left the pending list, as the Orders list shows it: enough to answer
 * "when did I order this and what did it cost", and nothing a row does not render. Arrival and
 * cancellation dates, payments and the delivery live in the product modal, which loads them.
 */
export type HistoryProductRow = {
  itemId: string;
  name: string;
  quantity: number;
  kind: HistoryProductKind;
  currencyCode: string;
  /** The product's total (quantity included), or `null` when its price was never known. */
  totalMinor: number | null;
  /** The price was derived (for example, split from an order total) rather than typed. */
  isEstimated: boolean;
  /** Money assigned to the product. Only read for received products, where a balance is payable. */
  paidMinor: number;
  orderDate: Date;
};

export type HistoryStoreSummary = {
  id: string;
  slug: string;
  name: string;
  logoUrl: string | null;
  sellerType: SellerType;
  status: StoreStatus;
};

export type ProductHistoryScope = {
  kinds: readonly HistoryProductKind[];
  stores?: readonly string[];
  productTypes?: readonly string[];
  purchaseFrom?: Date | null;
  purchaseTo?: Date | null;
};

export type ProductHistoryEntry = {
  row: HistoryProductRow;
  store: HistoryStoreSummary;
  /** Server-side only: the list's arrival filter reads them, the client never needs them. */
  expectedDeliveryFrom: Date | null;
  expectedDeliveryTo: Date | null;
};

const historySelect = {
  id: true,
  name: true,
  quantity: true,
  unitPrice: true,
  lineTotal: true,
  isEstimated: true,
  currencyCode: true,
  purchaseDate: true,
  batchId: true,
  cancelledAt: true,
  expectedDeliveryFrom: true,
  expectedDeliveryTo: true,
  store: { select: { id: true, slug: true, name: true, logoUrl: true, sellerType: true, status: true } },
} as const satisfies Prisma.PurchasedProductSelect;

function kindWhere(kind: HistoryProductKind): Prisma.PurchasedProductWhereInput {
  return kind === "cancelled"
    ? { cancelledAt: { not: null } }
    : { cancelledAt: null, deliveryItems: { some: { delivery: { status: "DELIVERED" } } } };
}

/** The scope's refinements that the database can apply before anything is sent anywhere. */
function scopeWhere(userId: string, scope: ProductHistoryScope): Prisma.PurchasedProductWhereInput {
  return {
    userId,
    ...(scope.stores?.length ? { storeId: { in: [...scope.stores] } } : {}),
    ...(scope.productTypes?.length ? { productTypeKey: { in: [...scope.productTypes] } } : {}),
    ...(scope.purchaseFrom || scope.purchaseTo
      ? {
          purchaseDate: {
            ...(scope.purchaseFrom ? { gte: scope.purchaseFrom } : {}),
            ...(scope.purchaseTo ? { lte: scope.purchaseTo } : {}),
          },
        }
      : {}),
  };
}

/**
 * Received and cancelled products for the Orders list, read with a lean `select` instead of the
 * full product include. The full include carries every allocation with its payment and that
 * payment's own allocations, which is what the integrity checks of `projectProduct` need and what
 * makes reading the whole catalogue cost seconds; a history row needs none of it.
 *
 * What a received row does need is how much of it is paid, because a received product with a
 * balance is still payable from its modal. That comes from two `groupBy` sums, applying ADR 0043's
 * rule for reading a declaration: a direct allocation (its `purchasedProductId` is the product)
 * counts its own amount, and a split allocation counts only its child rows for this product, never
 * the parent amount as well. Cancelled rows skip it: the list shows no payment for them.
 */
export async function readProductHistory(userId: string, scope: ProductHistoryScope): Promise<ProductHistoryEntry[]> {
  if (!scope.kinds.length) return [];
  const base = scopeWhere(userId, scope);
  const where: Prisma.PurchasedProductWhereInput = {
    ...base,
    OR: scope.kinds.map(kindWhere),
  };
  const receivedWhere: Prisma.PurchasedProductWhereInput | null = scope.kinds.includes("received")
    ? { ...base, ...kindWhere("received") }
    : null;

  const [rows, direct, splits] = await Promise.all([
    prisma.purchasedProduct.findMany({
      where,
      select: historySelect,
      orderBy: [{ purchaseDate: "desc" }, { batchId: "asc" }, { position: "asc" }],
    }),
    receivedWhere
      ? prisma.paymentAllocation.groupBy({
          by: ["purchasedProductId"],
          where: { userId, purchasedProduct: receivedWhere },
          _sum: { amountMinor: true },
        })
      : [],
    receivedWhere
      ? prisma.paymentAllocationSplit.groupBy({
          by: ["purchasedProductId"],
          where: { purchasedProduct: receivedWhere },
          _sum: { amountMinor: true },
        })
      : [],
  ]);

  const paidById = new Map<string, number>();
  for (const line of [...direct, ...splits]) {
    if (!line.purchasedProductId) continue;
    paidById.set(line.purchasedProductId, (paidById.get(line.purchasedProductId) ?? 0) + (line._sum.amountMinor ?? 0));
  }

  return rows.map((row) => {
    const kind: HistoryProductKind = row.cancelledAt ? "cancelled" : "received";
    return {
      store: row.store,
      expectedDeliveryFrom: row.expectedDeliveryFrom,
      expectedDeliveryTo: row.expectedDeliveryTo,
      row: {
        itemId: row.id,
        name: row.name,
        quantity: row.quantity,
        kind,
        currencyCode: row.currencyCode,
        // The pending list's own rule for "no price yet": an estimate of zero with no unit price.
        totalMinor: row.unitPrice === null && row.isEstimated && row.lineTotal === 0 ? null : row.lineTotal,
        isEstimated: row.isEstimated,
        paidMinor: kind === "received" ? (paidById.get(row.id) ?? 0) : 0,
        orderDate: row.purchaseDate,
      },
    };
  });
}

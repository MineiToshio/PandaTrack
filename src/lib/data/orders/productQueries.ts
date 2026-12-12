import { resolveSplitStep } from "@/lib/orders/splitPaymentAmount";
import type { Prisma, OrderStatus, OrderItemDeliveryState } from "../../../../generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { STORE_CREDIT_ELIGIBILITY_SELECT } from "../progression/storeCreditEligibility";

const allocationSelect = {
  id: true,
  userId: true,
  purchasedProductId: true,
  amountMinor: true,
  consumedByDeliveryId: true,
  splits: { select: { amountMinor: true, purchasedProductId: true } },
  payment: {
    select: {
      id: true,
      userId: true,
      storeId: true,
      currencyCode: true,
      amount: true,
      paymentDate: true,
      settledByDeliveryId: true,
      migratedFromOrderId: true,
      allocations: {
        select: { purchasedProductId: true, splits: { select: { purchasedProductId: true } }, amountMinor: true },
      },
    },
  },
} as const;

export const productInclude = {
  store: {
    select: {
      id: true,
      slug: true,
      name: true,
      logoUrl: true,
      removalReason: true,
      sellerType: true,
      ...STORE_CREDIT_ELIGIBILITY_SELECT,
    },
  },
  paymentAllocations: { select: allocationSelect },
  allocationSplits: { select: { amountMinor: true, allocation: { select: allocationSelect } } },
  deliveryItems: {
    where: { delivery: { status: { not: "CANCELLED" } } },
    select: {
      delivery: {
        select: {
          id: true,
          storeId: true,
          userId: true,
          status: true,
          deliveryDate: true,
          receivedDate: true,
          expectedArrivalFrom: true,
          expectedArrivalTo: true,
        },
      },
    },
  },
} satisfies Prisma.PurchasedProductInclude;

type ProductRow = Prisma.PurchasedProductGetPayload<{ include: typeof productInclude }>;

/** Exactly one representation per declaration. A split is part of its parent, never extra cash. */
export function projectProduct(row: ProductRow) {
  const { paymentAllocations, allocationSplits, deliveryItems, ...product } = row;
  const step = resolveSplitStep(row.currencyCode);
  if (!Number.isSafeInteger(row.lineTotal) || row.lineTotal < 0 || row.lineTotal % step)
    throw new Error("Invalid product cost");
  const delivery = deliveryItems[0]?.delivery;
  if (
    deliveryItems.length > 1 ||
    (delivery && (delivery.userId !== row.userId || delivery.storeId !== row.storeId || row.cancelledAt))
  )
    throw new Error("Inconsistent delivery links");
  const allocations = [
    ...paymentAllocations.map((a) => ({ allocation: a, amountMinor: a.amountMinor })),
    ...allocationSplits,
  ].map(({ allocation: a, amountMinor }) => {
    const payment = a.payment;
    if (
      a.userId !== row.userId ||
      payment.userId !== row.userId ||
      payment.storeId !== row.storeId ||
      payment.currencyCode !== row.currencyCode ||
      payment.amount % step ||
      amountMinor % step ||
      !Number.isSafeInteger(amountMinor) ||
      (a.purchasedProductId
        ? a.splits.length > 0 || a.purchasedProductId !== row.id
        : !a.splits.some((s) => s.purchasedProductId === row.id && s.amountMinor === amountMinor) ||
          a.splits.reduce((sum, s) => sum + s.amountMinor, 0) !== a.amountMinor) ||
      payment.allocations.reduce((sum, line) => sum + line.amountMinor, 0) > payment.amount ||
      amountMinor <= 0
    )
      throw new Error("Inconsistent payment allocation");
    return {
      id: a.id,
      amountMinor,
      payment,
      split: !a.purchasedProductId,
      sourceAmount: a.amountMinor,
      consumedByDeliveryId: a.consumedByDeliveryId,
    };
  });
  const paid = allocations.reduce((sum, a) => sum + a.amountMinor, 0);
  if (paid > row.lineTotal) throw new Error("Product capacity exceeded");
  const deliveryState: OrderItemDeliveryState =
    delivery?.status === "DELIVERED"
      ? "DELIVERED"
      : delivery
        ? "IN_TRANSIT"
        : row.readyAtStore
          ? "ARRIVED_AT_STORE"
          : "NONE";
  const status: OrderStatus = row.cancelledAt
    ? "CANCELLED"
    : deliveryState === "DELIVERED"
      ? "COMPLETED"
      : delivery
        ? "IN_TRANSIT"
        : "OPEN";
  return { ...product, delivery, deliveryState, status, allocations, paid, balance: row.lineTotal - paid };
}

export type Product = ReturnType<typeof projectProduct>;

export async function readProducts(
  userId: string,
  where: Prisma.PurchasedProductWhereInput = {},
  tx: Prisma.TransactionClient = prisma,
): Promise<Product[]> {
  const rows = await tx.purchasedProduct.findMany({
    where: { ...where, userId },
    include: productInclude,
    orderBy: [{ purchaseDate: "asc" }, { batchId: "asc" }, { position: "asc" }],
  });
  return rows.map(projectProduct);
}

export function byBatch(products: Product[]): Map<string, Product[]> {
  const result = new Map<string, Product[]>();
  for (const p of products) {
    const batch = result.get(p.batchId) ?? [];
    batch.push(p);
    result.set(p.batchId, batch);
  }
  return result;
}

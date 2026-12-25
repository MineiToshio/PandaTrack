import { resolveSplitStep } from "@/lib/orders/splitPaymentAmount";
import type { OrderStatus, OrderItemDeliveryState } from "@/types/productStatus";
import type { Prisma } from "../../../../generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { STORE_CREDIT_ELIGIBILITY_SELECT } from "../progression/storeCreditEligibility";

const allocationSelect = {
  id: true,
  userId: true,
  purchasedProductId: true,
  amountMinor: true,
  consumedByDeliveryId: true,
  payment: {
    select: {
      id: true,
      userId: true,
      storeId: true,
      currencyCode: true,
      amount: true,
      paymentDate: true,
      settledByDeliveryId: true,
      isHistoricalMirror: true,
      allocations: {
        select: { purchasedProductId: true, amountMinor: true },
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

type ProductIdentity = Pick<ProductRow, "id" | "userId" | "storeId" | "currencyCode" | "lineTotal" | "cancelledAt">;
type DeliveryLink = { userId: string; storeId: string; status: string };
type PaymentIdentity = { userId: string; storeId: string; currencyCode: string; amount: number };
type AllocationShape = {
  userId: string;
  purchasedProductId: string;
  amountMinor: number;
};

function assertProductCost(row: ProductIdentity, step: number): void {
  if (!Number.isSafeInteger(row.lineTotal) || row.lineTotal < 0 || row.lineTotal % step)
    throw new Error("Invalid product cost");
}

function resolveDeliveryLink<D extends DeliveryLink>(row: ProductIdentity, links: { delivery: D }[]): D | undefined {
  const delivery = links[0]?.delivery;
  if (
    links.length > 1 ||
    (delivery && (delivery.userId !== row.userId || delivery.storeId !== row.storeId || row.cancelledAt))
  )
    throw new Error("Inconsistent delivery links");
  return delivery;
}

function assertAllocationLine(
  row: ProductIdentity,
  step: number,
  a: AllocationShape,
  payment: PaymentIdentity,
  amountMinor: number,
  paymentAllocatedMinor: number,
): void {
  if (
    a.userId !== row.userId ||
    payment.userId !== row.userId ||
    payment.storeId !== row.storeId ||
    payment.currencyCode !== row.currencyCode ||
    payment.amount % step ||
    amountMinor % step ||
    !Number.isSafeInteger(amountMinor) ||
    a.purchasedProductId !== row.id ||
    paymentAllocatedMinor > payment.amount ||
    amountMinor <= 0
  )
    throw new Error("Inconsistent payment allocation");
}

function assertCapacity(row: ProductIdentity, paid: number): void {
  if (paid > row.lineTotal) throw new Error("Product capacity exceeded");
}

function resolveProductStatus(row: ProductIdentity, delivery: DeliveryLink | undefined): OrderStatus {
  return row.cancelledAt
    ? "CANCELLED"
    : delivery?.status === "DELIVERED"
      ? "COMPLETED"
      : delivery
        ? "IN_TRANSIT"
        : "OPEN";
}

export function projectProduct(row: ProductRow) {
  const { paymentAllocations, deliveryItems, ...product } = row;
  const step = resolveSplitStep(row.currencyCode);
  assertProductCost(row, step);
  const delivery = resolveDeliveryLink(row, deliveryItems);
  const allocations = paymentAllocations.map((a) => {
    const { amountMinor } = a;
    const payment = a.payment;
    assertAllocationLine(
      row,
      step,
      a,
      payment,
      amountMinor,
      payment.allocations.reduce((sum, line) => sum + line.amountMinor, 0),
    );
    return {
      id: a.id,
      amountMinor,
      payment,
      consumedByDeliveryId: a.consumedByDeliveryId,
    };
  });
  const paid = allocations.reduce((sum, a) => sum + a.amountMinor, 0);
  assertCapacity(row, paid);
  const deliveryState: OrderItemDeliveryState =
    delivery?.status === "DELIVERED"
      ? "DELIVERED"
      : delivery
        ? "IN_TRANSIT"
        : row.readyAtStore
          ? "ARRIVED_AT_STORE"
          : "NONE";
  const status = resolveProductStatus(row, delivery);
  return { ...product, delivery, deliveryState, status, allocations, paid, balance: row.lineTotal - paid };
}

export type Product = ReturnType<typeof projectProduct>;

/** Neither received nor cancelled: the products the Orders list calls pending and debt is owed on. */
export const OPEN_PRODUCT_WHERE = {
  cancelledAt: null,
  deliveryItems: { none: { delivery: { status: "DELIVERED" } } },
} as const satisfies Prisma.PurchasedProductWhereInput;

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

const debtPaymentSelect = { id: true, userId: true, storeId: true, currencyCode: true, amount: true } as const;

/**
 * Only what the debt figures and their integrity checks read. The full `productInclude` drags every
 * sibling allocation of every transfer; the per-transfer total that check needs comes from one
 * aggregate instead (`readDebtProducts`).
 */
export const debtProductSelect = {
  id: true,
  userId: true,
  storeId: true,
  currencyCode: true,
  lineTotal: true,
  cancelledAt: true,
  deliveryItems: {
    where: productInclude.deliveryItems.where,
    select: { delivery: { select: { userId: true, storeId: true, status: true } } },
  },
  paymentAllocations: {
    select: {
      userId: true,
      purchasedProductId: true,
      amountMinor: true,
      payment: { select: debtPaymentSelect },
    },
  },
} satisfies Prisma.PurchasedProductSelect;

export type DebtProductRow = Prisma.PurchasedProductGetPayload<{ select: typeof debtProductSelect }>;

/**
 * The money projection of {@link projectProduct}, through the same checks and the same status rule.
 * `allocatedByPaymentId` is each transfer's total assigned across every product.
 */
export function projectDebtProduct(row: DebtProductRow, allocatedByPaymentId: ReadonlyMap<string, number>) {
  const step = resolveSplitStep(row.currencyCode);
  assertProductCost(row, step);
  const delivery = resolveDeliveryLink(row, row.deliveryItems);
  let paid = 0;
  for (const a of row.paymentAllocations) {
    const { amountMinor } = a;
    assertAllocationLine(row, step, a, a.payment, amountMinor, allocatedByPaymentId.get(a.payment.id) ?? 0);
    paid += amountMinor;
  }
  assertCapacity(row, paid);
  return {
    id: row.id,
    storeId: row.storeId,
    currencyCode: row.currencyCode,
    cancelledAt: row.cancelledAt,
    lineTotal: row.lineTotal,
    status: resolveProductStatus(row, delivery),
    paid,
    balance: row.lineTotal - paid,
  };
}

export type DebtProduct = ReturnType<typeof projectDebtProduct>;

/** {@link readProducts} reduced to the debt figures, for reads that never show the product itself. */
export async function readDebtProducts(
  userId: string,
  storeId?: string,
  tx: Prisma.TransactionClient = prisma,
): Promise<DebtProduct[]> {
  const [rows, allocated] = await Promise.all([
    tx.purchasedProduct.findMany({
      where: { storeId, userId },
      select: debtProductSelect,
      orderBy: [{ purchaseDate: "asc" }, { batchId: "asc" }, { position: "asc" }],
    }),
    tx.paymentAllocation.groupBy({
      by: ["paymentId"],
      where: { userId, payment: { userId, storeId } },
      _sum: { amountMinor: true },
    }),
  ]);
  const allocatedByPaymentId = new Map(allocated.map((group) => [group.paymentId, group._sum.amountMinor ?? 0]));
  return rows.map((row) => projectDebtProduct(row, allocatedByPaymentId));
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

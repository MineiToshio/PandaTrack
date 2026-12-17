import { createHash } from "node:crypto";
import { planSettlement } from "@/lib/deliveries/settlementOrder";
import { OrderStatus, type Prisma } from "../../../../generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { readDebtProducts, readProducts, type DebtProduct, type Product } from "./productQueries";

export type StoreDebtRow = {
  storeId: string;
  currencyCode: string;
  committedMinor: number;
  paidMinor: number;
  debtMinor: number;

  lostMinor: number;

  activeCommittedMinor: number;

  activePaidMinor: number;

  openOrderDebtMinor: number;

  unrecordedPaymentsMinor: number;

  unassignedMinor: number;
};

export const ACTIVE_ORDER_STATUSES = [
  OrderStatus.OPEN,
  OrderStatus.PARTIALLY_IN_TRANSIT,
  OrderStatus.IN_TRANSIT,
  OrderStatus.PARTIALLY_DELIVERED,
] as const;

const ACTIVE_ORDER_STATUS_SET: ReadonlySet<OrderStatus> = new Set(ACTIVE_ORDER_STATUSES);

export function isActiveOrderStatus(status: OrderStatus): boolean {
  return ACTIVE_ORDER_STATUS_SET.has(status);
}

export function summarizeDebt(
  products: DebtProduct[],
  payments: { storeId: string; currencyCode: string; amount: number }[],
): StoreDebtRow[] {
  const rows = new Map<string, StoreDebtRow>();
  function get({ storeId, currencyCode }: { storeId: string; currencyCode: string }) {
    const key = storeId + "|" + currencyCode;
    const row = rows.get(key) ?? {
      storeId,
      currencyCode,
      committedMinor: 0,
      paidMinor: 0,
      debtMinor: 0,
      lostMinor: 0,
      activeCommittedMinor: 0,
      activePaidMinor: 0,
      openOrderDebtMinor: 0,
      unrecordedPaymentsMinor: 0,
      unassignedMinor: 0,
    };
    rows.set(key, row);
    return row;
  }
  for (const payment of payments) {
    const row = get(payment);
    row.paidMinor += payment.amount;
    row.unassignedMinor += payment.amount;
  }
  for (const p of products) {
    const row = get(p);
    row.unassignedMinor -= p.paid;
    if (p.cancelledAt) {
      row.lostMinor += p.paid;
      row.paidMinor -= p.paid;
      continue;
    }
    row.committedMinor += p.lineTotal;
    if (p.status === "COMPLETED") {
      row.unrecordedPaymentsMinor += p.balance;
      continue;
    }
    row.activeCommittedMinor += p.lineTotal;
    row.activePaidMinor += p.paid;
    row.openOrderDebtMinor += p.balance;
  }
  for (const row of rows.values()) {
    if (row.unassignedMinor < 0) throw new Error("Assigned money exceeds cash");
    row.debtMinor = row.committedMinor - row.paidMinor;
  }
  return [...rows.values()];
}

export function readStoreCash(tx: Prisma.TransactionClient, userId: string, storeId?: string, currencyCode?: string) {
  return tx.storePayment.findMany({
    where: { userId, storeId, currencyCode },
    select: {
      id: true,
      userId: true,
      storeId: true,
      currencyCode: true,
      amount: true,
      paymentDate: true,
      settledByDeliveryId: true,
    },
  });
}

export async function getStoreDebtByCurrency(
  userId: string,
  storeId?: string,
  tx: Prisma.TransactionClient = prisma,
): Promise<StoreDebtRow[]> {
  const [products, payments] = await Promise.all([
    readDebtProducts(userId, storeId, tx),
    readStoreCash(tx, userId, storeId),
  ]);
  return summarizeDebt(products, payments);
}

export async function getStoreDebtMinor(
  tx: Prisma.TransactionClient,
  userId: string,
  storeId: string,
  currencyCode: string,
): Promise<number> {
  const rows = await getStoreDebtByCurrency(userId, storeId, tx);
  return rows.find((row) => row.currencyCode === currencyCode)?.debtMinor ?? 0;
}
export type StorePaymentRemainder = {
  storeId: string;
  currencyCode: string;
  paymentId: string;
  paymentDate: Date;

  remainderMinor: number;
};

export async function getStorePaymentRemainders(
  tx: Prisma.TransactionClient,
  userId: string,
  storeId?: string,
  currencyCode?: string,
): Promise<StorePaymentRemainder[]> {
  const payments = await tx.storePayment.findMany({
    where: { userId, storeId, currencyCode, settledByDeliveryId: null },
    select: { id: true, amount: true, paymentDate: true, storeId: true, currencyCode: true },
    orderBy: [{ paymentDate: "asc" }, { id: "asc" }],
  });
  if (payments.length === 0) return [];

  const paymentIds = payments.map((payment) => payment.id);

  const allocatedGroups = await tx.paymentAllocation.groupBy({
    by: ["paymentId"],
    where: { userId, paymentId: { in: paymentIds } },
    _sum: { amountMinor: true },
  });
  const allocatedByPaymentId = new Map(allocatedGroups.map((group) => [group.paymentId, group._sum.amountMinor ?? 0]));

  return payments.map((payment) => ({
    storeId: payment.storeId,
    currencyCode: payment.currencyCode,
    paymentId: payment.id,
    paymentDate: payment.paymentDate,
    remainderMinor: payment.amount - (allocatedByPaymentId.get(payment.id) ?? 0),
  }));
}

export async function getAvailableStoreCredits(userId: string, storeId: string, currencyCode: string) {
  const remainders = await getStorePaymentRemainders(prisma, userId, storeId, currencyCode);
  return remainders.filter((payment) => payment.remainderMinor > 0);
}

export async function readSettlementPlan(
  userId: string,
  products: Product[],
  receivedDate: Date,
  tx: Prisma.TransactionClient = prisma,
) {
  if (!products.length) return [];
  const credits = await getStorePaymentRemainders(tx, userId, products[0].storeId);
  if (credits.some((c) => c.remainderMinor < 0)) throw new Error("Overallocated transfer");
  return planSettlement(products, credits, receivedDate).map((row) => {
    const p = row.product;
    const version = createHash("sha256")
      .update(
        JSON.stringify([
          p.id,
          p.storeId,
          p.currencyCode,
          p.purchaseDate,
          p.lineTotal,
          p.paid,
          receivedDate,
          row.claims,
        ]),
      )
      .digest("hex");
    return { ...row, previewVersion: version };
  });
}

export async function previewSettlement(userId: string, ids: string[], receivedDate: Date) {
  const products = await readProducts(userId, { id: { in: ids }, cancelledAt: null });
  if (
    products.length !== ids.length ||
    products.some((p) => p.storeId !== products[0].storeId || p.purchaseDate > receivedDate || p.delivery)
  )
    return null;
  return readSettlementPlan(userId, products, receivedDate);
}

export async function getUnassignedStoreMoneyMinor(
  tx: Prisma.TransactionClient,
  userId: string,
  storeId: string,
  currencyCode: string,
): Promise<number> {
  const remainders = await getStorePaymentRemainders(tx, userId, storeId, currencyCode);
  return remainders.reduce((sum, remainder) => sum + remainder.remainderMinor, 0);
}

export const STORE_PAYMENTS_LIST_LIMIT = 20;

export type StorePaymentAllocationLine = {
  orderId: string;

  orderHumanReadableId: string;

  orderCancelled: boolean;

  orderActive: boolean;

  orderItemId: string | null;

  orderItemName: string | null;
  amountMinor: number;
  settlesTarget: boolean;
};

export type StorePaymentListRow = {
  id: string;
  amount: number;
  currencyCode: string;
  paymentDate: Date;
  note: string | null;

  allocatedTotal: number;

  claimingOrdersCount: number;

  allocations: StorePaymentAllocationLine[];
};

export type StorePaymentsForStoreResult = {
  payments: StorePaymentListRow[];

  totalCount: number;
};

export function paymentLine(p: Product, amountMinor: number): StorePaymentAllocationLine {
  return {
    orderId: p.id,
    orderItemId: p.id,
    orderItemName: p.name,
    orderHumanReadableId: p.name,
    orderCancelled: !!p.cancelledAt,
    orderActive: isActiveOrderStatus(p.status),
    amountMinor,
    settlesTarget: false,
  };
}
export async function getStorePaymentsForStore(
  userId: string,
  storeId: string,
  options?: { limit?: number | null },
): Promise<StorePaymentsForStoreResult> {
  const where = { userId, storeId };
  const totalCount = await prisma.storePayment.count({ where });
  const payments = await prisma.storePayment.findMany({
    where,
    orderBy: [{ paymentDate: "desc" }, { createdAt: "desc" }],
    take: options?.limit === null ? undefined : (options?.limit ?? STORE_PAYMENTS_LIST_LIMIT),
    select: { id: true, amount: true, currencyCode: true, paymentDate: true, note: true },
  });
  const lines = new Map<string, StorePaymentAllocationLine[]>();
  for (const p of await readProducts(userId, { storeId })) {
    for (const a of p.allocations) {
      const list = lines.get(a.payment.id) ?? [];
      list.push(paymentLine(p, a.amountMinor));
      lines.set(a.payment.id, list);
    }
  }
  return {
    totalCount,
    payments: payments.map((payment) => {
      const allocations = lines.get(payment.id) ?? [];
      return {
        ...payment,
        allocations,
        allocatedTotal: allocations.reduce((sum, a) => sum + a.amountMinor, 0),
        claimingOrdersCount: new Set(allocations.map((a) => a.orderId)).size,
      };
    }),
  };
}
export async function resolveInheritedStoreCurrency(
  tx: Prisma.TransactionClient,
  userId: string,
  storeId: string,
): Promise<string | null> {
  const rows = await tx.purchasedProduct.findMany({
    where: { userId, storeId, cancelledAt: null },
    select: { currencyCode: true },
    distinct: ["currencyCode"],
  });
  return rows.length === 1 ? rows[0].currencyCode : null;
}

export async function getOpenBalanceMinorByOrderIds(userId: string, orderIds: string[]): Promise<Map<string, number>> {
  return new Map(
    (await readProducts(userId, { id: { in: orderIds }, cancelledAt: null })).map((p) => [p.id, p.balance]),
  );
}

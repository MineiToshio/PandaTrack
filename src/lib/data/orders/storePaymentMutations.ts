import type { Prisma } from "../../../../generated/prisma/client";
import { apportion } from "@/lib/orders/productAllocation";
import { resolveSplitStep } from "@/lib/orders/splitPaymentAmount";
import { MAX_PAYMENT_AMOUNT } from "@/lib/orders/orderValidation";
import { readProducts, type Product } from "./productQueries";
import { paymentRecords, type OrderPaymentRecord } from "./orderPaymentAllocations";
import {
  readSettlementPlan,
  readStoreCash,
  summarizeDebt,
  resolveInheritedStoreCurrency,
  paymentLine,
  type StorePaymentListRow,
} from "./storePaymentQueries";
import { runSerializableTransaction } from "../serializableTransaction";
import {
  creditOrderPayment,
  settleProgression,
  type CreditOutcome,
  type ProgressionDelta,
} from "../progression/accrual";
import { isStoreCreditEligible, STORE_CREDIT_ELIGIBILITY_SELECT } from "../progression/storeCreditEligibility";
import { storeVisibleToViewerFilter } from "../stores/storeQueries";
export type StorePaymentAllocationInput = {
  orderId: string;
  orderItemId?: string | null;
  amountMinor: number;
  settlesTarget?: boolean;
};

export type CreateStorePaymentInput = {
  applyCreditMinor?: number;
  userId: string;
  storeId: string;
  amount: number;
  paymentDate: Date;

  currencyCode?: string;
  note?: string | null;

  exchangeRate?: number | null;
  exchangeRateBaseCode?: string | null;
  allocations?: StorePaymentAllocationInput[];

  declarePaidItemIds?: string[];

  requireFullAllocation?: boolean;

  parkedAmountMinor?: number;

  productIds?: string[];
};

export type CreateStorePaymentError =
  | "AMOUNT_INVALID"
  | "AMOUNT_FRACTIONAL_SUBUNITS"
  | "STORE_NOT_FOUND"
  | "CURRENCY_REQUIRED"
  | "STORE_DEBT_EXCEEDED"
  | "ALLOCATION_SUM_EXCEEDS_PAYMENT"
  | "ALLOCATION_SUM_BELOW_PAYMENT"
  | "ORDER_NOT_FOUND"
  | "STORE_MISMATCH"
  | "ORDER_CANCELLED"
  | "CURRENCY_MISMATCH"
  | "ALLOCATION_AMOUNT_INVALID"
  | "SETTLES_TARGET_UNSUPPORTED"
  | "EXCEEDS_BALANCE"
  | "ITEM_ORDER_MISMATCH"
  | "EXCEEDS_ITEM_BASE"
  | "DATE_BEFORE_ORDER";

export type AffectedOrderSnapshot = {
  orderId: string;
  totalCost: number;
  allocatedAmountMinor: number;
  payments: OrderPaymentRecord[];
};

type CreateStorePaymentSuccess = {
  ok: true;
  paymentId: string;
  currencyCode: string;
  affectedOrders: AffectedOrderSnapshot[];

  payment: StorePaymentListRow;
};

type CreateStorePaymentFailure = {
  ok: false;
  error: CreateStorePaymentError;
  orderId?: string;
  orderItemId?: string;
};

export type CreateStorePaymentResult =
  (CreateStorePaymentSuccess & { progression: ProgressionDelta | null }) | CreateStorePaymentFailure;

export type CreateStorePaymentTxResult =
  (CreateStorePaymentSuccess & { credited: CreditOutcome }) | CreateStorePaymentFailure;

export type DeleteStorePaymentResult = { ok: true; affectedOrderIds: string[] } | { ok: false; error: "NOT_FOUND" };

export type OrderCloseSettlementInput = {
  enabled: boolean;

  deliveredItemIds: string[];
  settlementDate: Date;

  manualAmountMinor?: number;
};

export type ClosedOrderInput = {
  orderId: string;

  closed: boolean;

  settlement?: OrderCloseSettlementInput;
};

export type OrderCloseMoneyOutcome =
  | { orderId: string; status: "settled"; consumedMinor: number; settledAmountMinor: number | null }
  | {
      orderId: string;
      status: "refused";
      consumedMinor: number;
      settledAmountMinor: null;
      error: CreateStorePaymentError;
    }
  | { orderId: string; status: "pending"; consumedMinor: null; settledAmountMinor: null };

export type RestoreSettlementAllocationSnapshot = {
  orderId: string;
  orderItemId: string | null;
  amountMinor: number;
};

export type RestoreSettlementPaymentSnapshot = {
  storeId: string;
  amount: number;
  paymentDate: Date;
  currencyCode: string;
  note: string | null;

  exchangeRate: string | null;
  exchangeRateBaseCode: string | null;
  settledByDeliveryId: string | null;
  allocations: RestoreSettlementAllocationSnapshot[];
};

export async function recordPayment(
  tx: Prisma.TransactionClient,
  input: {
    userId: string;
    storeId: string;
    currencyCode: string;
    amount: number;
    paymentDate: Date;
    exchangeRate?: number | string | null;
    exchangeRateBaseCode?: string | null;
    note?: string | null;
    settledByDeliveryId?: string;
  },
  lines: { purchasedProductId: string; amountMinor: number }[],
) {
  const payment = await tx.storePayment.create({
    data: input,
    select: { id: true, amount: true, paymentDate: true, currencyCode: true, note: true },
  });
  if (lines.length)
    await tx.paymentAllocation.createMany({
      data: lines.map((line) => ({ ...line, paymentId: payment.id, userId: input.userId })),
    });
  return payment;
}

export function distributePayment(amount: number, products: Pick<Product, "id" | "balance">[], currencyCode: string) {
  const capacities = products.map((p) => p.balance);
  if (!products.length || amount > capacities.reduce((sum, c) => sum + c, 0)) return null;
  const step = resolveSplitStep(currencyCode);
  if (amount % step || capacities.some((c) => c < 0 || c % step)) return null;
  return apportion(amount, capacities, step).flatMap((amountMinor, i) =>
    amountMinor ? [{ purchasedProductId: products[i].id, amountMinor }] : [],
  );
}

export async function createStorePaymentInTx(
  tx: Prisma.TransactionClient,
  input: CreateStorePaymentInput,
): Promise<CreateStorePaymentTxResult> {
  const { userId, storeId, amount, paymentDate, allocations = [], productIds = [], parkedAmountMinor = 0 } = input;
  if (
    !Number.isSafeInteger(amount) ||
    amount < 1 ||
    amount > MAX_PAYMENT_AMOUNT ||
    paymentDate > new Date() ||
    parkedAmountMinor < 0 ||
    parkedAmountMinor > amount
  )
    return { ok: false, error: "AMOUNT_INVALID" };
  const store = await tx.store.findFirst({
    where: { id: storeId, ...storeVisibleToViewerFilter(userId) },
    select: STORE_CREDIT_ELIGIBILITY_SELECT,
  });
  if (!store) return { ok: false, error: "STORE_NOT_FOUND" };
  const currencyCode = input.currencyCode ?? (await resolveInheritedStoreCurrency(tx, userId, storeId));
  if (!currencyCode) return { ok: false, error: "CURRENCY_REQUIRED" };
  const step = resolveSplitStep(currencyCode);
  if (amount % step || parkedAmountMinor % step) return { ok: false, error: "AMOUNT_FRACTIONAL_SUBUNITS" };
  if (input.declarePaidItemIds?.length || allocations.some((a) => a.settlesTarget))
    return { ok: false, error: "SETTLES_TARGET_UNSUPPORTED" };
  if (productIds.length && allocations.length) return { ok: false, error: "ALLOCATION_AMOUNT_INVALID" };
  const ids = new Set([...productIds, ...allocations.map((a) => a.orderId)]);
  if (ids.size !== productIds.length + allocations.length) return { ok: false, error: "ALLOCATION_AMOUNT_INVALID" };
  // Reuse the store snapshot for both destination checks and the cash ceiling.
  const storeProducts = await readProducts(userId, { storeId, currencyCode }, tx);
  const products = storeProducts.filter((p) => ids.has(p.id));
  if (products.length !== ids.size) return { ok: false, error: "ORDER_NOT_FOUND" };
  const lines: { purchasedProductId: string; amountMinor: number }[] = [];
  for (const p of products) {
    const orderId = p.id;
    if (p.cancelledAt) return { ok: false, error: "ORDER_CANCELLED", orderId };
    if (p.storeId !== storeId) return { ok: false, error: "STORE_MISMATCH", orderId };
    if (p.currencyCode !== currencyCode) return { ok: false, error: "CURRENCY_MISMATCH", orderId };
    if (paymentDate < p.purchaseDate) return { ok: false, error: "DATE_BEFORE_ORDER", orderId };
    const a = allocations.find((line) => line.orderId === orderId);
    if (!a) continue;
    if (a.orderItemId && a.orderItemId !== p.id) return { ok: false, error: "ITEM_ORDER_MISMATCH", orderId };
    if (!Number.isSafeInteger(a.amountMinor) || a.amountMinor <= 0 || a.amountMinor % step)
      return { ok: false, error: "ALLOCATION_AMOUNT_INVALID", orderId };
    if (a.amountMinor > p.balance) return { ok: false, error: "EXCEEDS_BALANCE", orderId };
    lines.push({ purchasedProductId: p.id, amountMinor: a.amountMinor });
  }
  if (productIds.length) {
    const shares = distributePayment(amount - parkedAmountMinor, products, currencyCode);
    if (!shares) return { ok: false, error: "EXCEEDS_BALANCE" };
    lines.push(...shares);
  }
  const allocatedTotal = lines.reduce((sum, a) => sum + a.amountMinor, 0);
  if (allocatedTotal + parkedAmountMinor > amount) return { ok: false, error: "ALLOCATION_SUM_EXCEEDS_PAYMENT" };
  if (input.requireFullAllocation && allocatedTotal + parkedAmountMinor < amount)
    return { ok: false, error: "ALLOCATION_SUM_BELOW_PAYMENT" };
  const payments = await readStoreCash(tx, userId, storeId, currencyCode);
  const debt = summarizeDebt(storeProducts, payments).find((row) => row.currencyCode === currencyCode);
  if (amount > (debt?.debtMinor ?? 0)) return { ok: false, error: "STORE_DEBT_EXCEEDED" };
  if (input.applyCreditMinor !== undefined) {
    const [p] = products;
    if (allocations.length !== 1 || !p || allocatedTotal !== amount || amount + input.applyCreditMinor !== p.balance)
      return { ok: false, error: "EXCEEDS_BALANCE" };
    if (debt?.unassignedMinor || input.applyCreditMinor) {
      const [plan] = await readSettlementPlan(userId, [p], paymentDate, tx);
      if (plan.remaining !== amount) return { ok: false, error: "EXCEEDS_BALANCE" };
      if (plan.claims.length)
        await tx.paymentAllocation.createMany({ data: plan.claims.map((c) => ({ ...c, userId })) });
    }
  }
  if (productIds.length > 1 && lines.length)
    await tx.purchasedProduct.updateMany({
      where: { userId, id: { in: lines.map((l) => l.purchasedProductId) } },
      data: { isEstimated: true },
    });
  const payment = await recordPayment(
    tx,
    {
      userId,
      storeId,
      amount,
      paymentDate,
      currencyCode,
      note: input.note,
      exchangeRate: input.exchangeRate,
      exchangeRateBaseCode: input.exchangeRateBaseCode,
    },
    lines,
  );
  const affected = lines.length
    ? await readProducts(userId, { id: { in: lines.map((a) => a.purchasedProductId) } }, tx)
    : [];
  const credited = await creditOrderPayment(tx, {
    userId,
    storeId,
    orderIds: affected.map((p) => p.batchId),
    storeCreditEligible: isStoreCreditEligible(store),
  });
  const affectedOrders = affected.map((p) => ({
    orderId: p.id,
    totalCost: p.lineTotal,
    allocatedAmountMinor: p.paid,
    payments: paymentRecords(p),
  }));
  return {
    ok: true,
    paymentId: payment.id,
    currencyCode,
    affectedOrders,
    credited,
    payment: {
      ...payment,
      allocatedTotal,
      claimingOrdersCount: lines.length,
      allocations: lines.map((line) =>
        paymentLine(
          products.find((p) => p.id === line.purchasedProductId)!,
          line.amountMinor,
        ),
      ),
    },
  };
}

/** A fully covered balance has no new cash record. */
export async function applyProductCredit(
  userId: string,
  storeId: string,
  productId: string,
  currencyCode: string,
  paymentDate: Date,
  amount: number,
) {
  const result = await runSerializableTransaction(async (tx) => {
    const [p] = await readProducts(userId, { id: productId, storeId, currencyCode, cancelledAt: null }, tx);
    if (!p || p.balance !== amount || amount <= 0 || paymentDate > new Date()) return { ok: false } as const;
    const [plan] = await readSettlementPlan(userId, [p], paymentDate, tx);
    if (plan.remaining) return { ok: false } as const;
    await tx.paymentAllocation.createMany({ data: plan.claims.map((c) => ({ ...c, userId })) });
    const credited = await creditOrderPayment(tx, {
      userId,
      storeId,
      orderIds: [p.batchId],
      storeCreditEligible: isStoreCreditEligible(p.store),
    });
    return { ok: true, credited } as const;
  });
  if (!result.ok) return result;
  return { ok: true, progression: await settleProgression(userId, result.credited) } as const;
}

export async function createStorePayment(input: CreateStorePaymentInput): Promise<CreateStorePaymentResult> {
  const result = await runSerializableTransaction((tx) => createStorePaymentInTx(tx, input));
  if (!result.ok) return result;
  const { credited, ...success } = result;
  return { ...success, progression: await settleProgression(input.userId, credited) };
}

/** Release only this destination. A shared historical parent must still equal its surviving splits. */
export async function releaseAllocations(tx: Prisma.TransactionClient, p: Product, paymentId?: string): Promise<void> {
  for (const a of p.allocations) {
    if (paymentId && a.payment.id !== paymentId) continue;
    if (a.payment.settledByDeliveryId) throw new Error("Settlement is locked");
    const where = { id: a.id, userId: p.userId };
    if (a.split && a.amountMinor !== a.sourceAmount) {
      await tx.paymentAllocationSplit.delete({
        where: { allocationId_purchasedProductId: { allocationId: a.id, purchasedProductId: p.id } },
      });
      await tx.paymentAllocation.update({ where, data: { amountMinor: { decrement: a.amountMinor } } });
    } else await tx.paymentAllocation.delete({ where });
  }
}
export async function deleteStorePayment(paymentId: string, userId: string): Promise<DeleteStorePaymentResult> {
  return runSerializableTransaction<DeleteStorePaymentResult>(async (tx) => {
    const payment = await tx.storePayment.findFirst({
      where: { id: paymentId, userId, settledByDeliveryId: null },
      select: { storeId: true },
    });
    if (!payment) return { ok: false, error: "NOT_FOUND" };
    const products = await readProducts(userId, { storeId: payment.storeId }, tx);
    const affectedOrderIds = products
      .filter((p) => p.allocations.some((a) => a.payment.id === paymentId))
      .map((p) => p.id);
    await tx.storePayment.delete({ where: { id: paymentId, userId } });
    return { ok: true, affectedOrderIds };
  });
}

import * as Sentry from "@sentry/nextjs";
import { getCollectorToday } from "./productPaymentQueries";
import { recomputeUserProgress } from "../progression/recompute";
import type { Prisma } from "../../../../generated/prisma/client";
import { resolveSplitStep } from "@/lib/orders/splitPaymentAmount";
import { readProducts, type Product } from "./productQueries";
import { readSettlementPlan } from "./storePaymentQueries";
import { runSerializableTransaction } from "../serializableTransaction";
import {
  creditOrderPayment,
  measureProgression,
  settleProgression,
  type CreditOutcome,
  type ProgressionDelta,
} from "../progression/accrual";
import { isStoreCreditEligible } from "../progression/storeCreditEligibility";

export type SettlementPaymentError =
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
  | "EXCEEDS_BALANCE"
  | "ITEM_ORDER_MISMATCH"
  | "EXCEEDS_ITEM_BASE"
  | "DATE_BEFORE_ORDER";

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
      error: SettlementPaymentError;
    }
  | { orderId: string; status: "pending"; consumedMinor: null; settledAmountMinor: null };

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

/** Secondary failures must never turn committed money into a failed submission. */
export async function afterPaymentCommit<T>(action: string, work: () => T | Promise<T>): Promise<T | null> {
  try {
    return await work();
  } catch (error) {
    Sentry.captureException(error, { tags: { feature: "product_payment", action } });
    return null;
  }
}

export type ProductPaymentCredit = { credited: CreditOutcome; eligible: boolean };

export async function creditProductPayment(
  tx: Prisma.TransactionClient,
  products: Product[],
): Promise<ProductPaymentCredit> {
  const { userId, storeId, store } = products[0];
  const eligible = isStoreCreditEligible(store);
  const credited = await creditOrderPayment(tx, {
    userId,
    storeId,
    orderIds: products.map((p) => p.batchId),
    storeCreditEligible: eligible,
  });
  return { credited, eligible };
}

/** The real delta of a payment, including points and medals it reaches without a new ledger entry. */
export function settleProductPayment(userId: string, credit: ProductPaymentCredit): Promise<ProgressionDelta | null> {
  return afterPaymentCommit("pay_progression", () =>
    credit.eligible && credit.credited === 0 ? measureProgression(userId) : settleProgression(userId, credit.credited),
  );
}

/** Withdraws the points of a removed payment. Its response announces nothing, so it grants no medal. */
export async function recomputeAfterPaymentRemoval(userId: string): Promise<void> {
  await afterPaymentCommit("remove_progression", () => recomputeUserProgress(userId, undefined, null));
}

/** Claim the full eligible share, even when it only covers part of the balance. */
export async function applyProductCredit(
  userId: string,
  storeId: string,
  productId: string,
  currencyCode: string,
  amount: number,
) {
  const result = await runSerializableTransaction(async (tx) => {
    const [p] = await readProducts(userId, { id: productId, storeId, currencyCode, cancelledAt: null }, tx);
    if (!p || !Number.isSafeInteger(amount) || amount <= 0 || amount % resolveSplitStep(currencyCode))
      return { ok: false } as const;
    const paymentDate = await getCollectorToday(userId, tx);
    const [plan] = await readSettlementPlan(userId, [p], paymentDate, tx);
    if (
      amount !== p.balance - plan.remaining ||
      plan.claims.some((claim) => claim.amountMinor % resolveSplitStep(currencyCode))
    )
      return { ok: false } as const;
    await tx.paymentAllocation.createMany({ data: plan.claims.map((c) => ({ ...c, userId })) });
    const credit = await creditProductPayment(tx, [p]);
    return { ok: true, credit } as const;
  });
  if (!result.ok) return result;
  const progression = await settleProductPayment(userId, result.credit);
  return { ok: true, progression } as const;
}

/** Release only this destination. */
export async function releaseAllocations(tx: Prisma.TransactionClient, p: Product): Promise<void> {
  for (const a of p.allocations) {
    if (a.payment.settledByDeliveryId) throw new Error("Settlement is locked");
    await tx.paymentAllocation.delete({
      where: { id: a.id, userId: p.userId, purchasedProductId: p.id },
      select: { id: true },
    });
  }
}
export async function deleteStorePayment(paymentId: string, userId: string): Promise<DeleteStorePaymentResult> {
  const result = await runSerializableTransaction<DeleteStorePaymentResult>(async (tx) => {
    const payment = await tx.storePayment.findFirst({
      where: { id: paymentId, userId, settledByDeliveryId: null },
      select: { storeId: true },
    });
    if (!payment) return { ok: false, error: "NOT_FOUND" };
    const products = await readProducts(userId, { storeId: payment.storeId }, tx);
    const affectedOrderIds = products
      .filter((p) => p.allocations.some((a) => a.payment.id === paymentId))
      .map((p) => p.id);
    await tx.storePayment.delete({ where: { id: paymentId, userId }, select: { id: true } });
    return { ok: true, affectedOrderIds };
  });
  if (result.ok) await recomputeAfterPaymentRemoval(userId);
  return result;
}

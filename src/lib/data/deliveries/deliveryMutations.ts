import { runSerializableTransaction } from "../serializableTransaction";
import { readProducts, type Product } from "../orders/productQueries";
import { resolveSplitStep } from "@/lib/orders/splitPaymentAmount";
import { readSettlementPlan } from "../orders/storePaymentQueries";
import {
  recomputeAfterPaymentRemoval,
  recordPayment,
  type ClosedOrderInput,
  type OrderCloseMoneyOutcome,
} from "../orders/storePaymentMutations";
import { getCollectorToday } from "../orders/productPaymentQueries";
import { batchFacts } from "../progression/moneyPredicateAdapter";
import type { SettlementOrderIntent, UndoReopenInput } from "@/lib/deliveries/deliveryValidation";
import type { Prisma } from "../../../../generated/prisma/client";
import { generateDeliveryHumanReadableId } from "@/lib/deliveries/deliveryIdentifier";
import { needsFxReconciliation, resolveFxPair } from "@/lib/fx/reconciliation";
import { prisma } from "@/lib/prisma";
import type { DeliveryCreateInput, DeliveryEditInput } from "@/lib/deliveries/deliveryValidation";
import {
  combineCredits,
  creditDeliveryReceived,
  creditOrderPayment,
  creditOrdersCompleted,
  measureProgression,
  settleProgression,
  type CreditOutcome,
  type ProgressionDelta,
} from "@/lib/data/progression/accrual";
import {
  STORE_CREDIT_ELIGIBILITY_SELECT,
  isStoreCreditEligible,
  type StoreEligibilityRow,
} from "@/lib/data/progression/storeCreditEligibility";

export type ClosedOrderSnapshot = {
  orderId: string;
  storeId: string;
  currencyCode: string;
  totalCost: number;
  allocatedAmountMinor: number;
  adjustmentLineTotalMinor: number;
  orderDate: Date;
  humanReadableId: string;
};

export type CreateDeliveryResult =
  | {
      ok: true;
      deliveryId: string;
      productCount: number;
      orderCount: number;
      closedOrders: ClosedOrderSnapshot[];
      moneyOutcomes: MoneyOutcome[];
      progression: ProgressionDelta | null;
    }
  | {
      ok: false;
      error:
        | "STORE_NOT_FOUND"
        | "NO_PRODUCTS_SELECTED"
        | "PRODUCTS_FROM_DIFFERENT_STORE"
        | "PRODUCT_NOT_ELIGIBLE"
        | "STALE_PREVIEW"
        | "ORDER_CANCELLED";
      ineligibleProductIds?: string[];
    };

type CreateDeliveryTxOutcome =
  | (Omit<Extract<CreateDeliveryResult, { ok: true }>, "progression"> & { credited: CreditOutcome })
  | Extract<CreateDeliveryResult, { ok: false }>;

type MoneyOutcome = OrderCloseMoneyOutcome & { currencyCode: string };
type RestoreSettlementPaymentSnapshot = UndoReopenInput["snapshot"][number];
type ReceiptOptions = {
  settleRemainder?: boolean;
  settlementDate?: Date;
  settlementIntents?: SettlementOrderIntent[];
  restore?: RestoreSettlementPaymentSnapshot[];
};

// A refusal discovered while applying credit must roll back the receipt as well.
class ReceiptConflict extends Error {}
class StalePreview extends ReceiptConflict {}

async function settleProducts(
  tx: Prisma.TransactionClient,
  userId: string,
  deliveryId: string,
  products: Product[],
  receivedDate: Date,
  options: ReceiptOptions,
) {
  const outcomes: MoneyOutcome[] = [];
  const paidBatches = new Set<string>();
  const ids = new Set(products.map((p) => p.id));
  if (options.settlementIntents?.some((i) => !ids.has(i.orderId))) throw new ReceiptConflict();
  if (products.some((p) => p.cancelledAt || p.purchaseDate > receivedDate || p.storeId !== products[0].storeId))
    throw new ReceiptConflict();
  // Unassigned cash can predate a purchase. Only eligible claims reduce its payable balance.
  if (options.restore) {
    // Undo restores the original transfers and never consumes newly available credit. It earns no
    // points either: `paidBatches` stays empty.
    const byId = new Map(products.map((p) => [p.id, p]));
    const restored = new Map<string, number>();
    const paymentIds = new Set<string>();
    const allocationIds = new Set<string>();
    for (const snapshot of options.restore) {
      const { settledByDeliveryId, storeId, currencyCode, paymentDate, allocations, amount } = snapshot;
      if (paymentIds.has(snapshot.id)) throw new ReceiptConflict();
      paymentIds.add(snapshot.id);
      if (
        settledByDeliveryId !== deliveryId ||
        !allocations.length ||
        amount <= 0 ||
        paymentDate > new Date() ||
        allocations.reduce((sum, line) => sum + line.amountMinor, 0) !== amount
      )
        throw new ReceiptConflict();
      for (const allocation of allocations) {
        const { purchasedProductId, amountMinor, consumedByDeliveryId } = allocation;
        if (allocationIds.has(allocation.id) || (consumedByDeliveryId && consumedByDeliveryId !== deliveryId))
          throw new ReceiptConflict();
        allocationIds.add(allocation.id);
        const p = byId.get(purchasedProductId);
        const total = (restored.get(purchasedProductId) ?? 0) + amountMinor;
        if (
          !p ||
          p.storeId !== storeId ||
          p.currencyCode !== currencyCode ||
          paymentDate < p.purchaseDate ||
          amountMinor <= 0 ||
          amountMinor % resolveSplitStep(currencyCode) ||
          total > p.balance
        )
          throw new ReceiptConflict();
        restored.set(p.id, total);
      }
    }
    for (const payment of options.restore) {
      await tx.storePayment.create({
        select: { id: true },
        data: {
          id: payment.id,
          storeId: payment.storeId,
          amount: payment.amount,
          currencyCode: payment.currencyCode,
          createdAt: payment.createdAt,
          updatedAt: payment.updatedAt,
          paymentDate: payment.paymentDate,
          exchangeRate: payment.exchangeRate,
          exchangeRateBaseCode: payment.exchangeRateBaseCode,
          note: payment.note,
          userId,
          settledByDeliveryId: deliveryId,
          allocations: {
            create: payment.allocations.map(
              ({ id, purchasedProductId, amountMinor, createdAt, consumedByDeliveryId }) => ({
                id,
                purchasedProductId,
                amountMinor,
                createdAt,
                consumedByDeliveryId,
                userId,
              }),
            ),
          },
        },
      });
    }
    for (const p of products)
      outcomes.push({
        orderId: p.id,
        currencyCode: p.currencyCode,
        status: "settled",
        consumedMinor: 0,
        settledAmountMinor: restored.get(p.id) ?? null,
      });
  } else {
    const plan = await readSettlementPlan(userId, products, receivedDate, tx);
    const intents = new Map(options.settlementIntents?.map((i) => [i.orderId, i]));
    if (
      options.settlementIntents?.some((i) => i.previewVersion) &&
      (intents.size !== options.settlementIntents.length ||
        plan.some((row) => intents.get(row.product.id)?.previewVersion !== row.previewVersion))
    )
      throw new StalePreview();
    const paymentDate = options.settlementDate ?? receivedDate;
    for (const { product: p, claims, remaining } of plan) {
      const settle = options.settleRemainder && (!intents.size || intents.has(p.id));
      if (settle && (paymentDate < p.purchaseDate || paymentDate > new Date())) throw new ReceiptConflict();
      for (const claim of claims)
        await tx.paymentAllocation.create({
          select: { id: true },
          data: { ...claim, userId, consumedByDeliveryId: deliveryId },
        });
      if (settle && remaining)
        await recordPayment(
          tx,
          {
            userId,
            storeId: p.storeId,
            currencyCode: p.currencyCode,
            amount: remaining,
            paymentDate,
            settledByDeliveryId: deliveryId,
            exchangeRate: p.exchangeRate?.toString() ?? null,
            exchangeRateBaseCode: p.exchangeRateBaseCode,
          },
          [{ purchasedProductId: p.id, amountMinor: remaining }],
        );
      if (claims.length || (settle && remaining)) paidBatches.add(p.batchId);
      outcomes.push({
        orderId: p.id,
        currencyCode: p.currencyCode,
        status: "settled",
        consumedMinor: p.balance - remaining,
        settledAmountMinor: settle && remaining ? remaining : null,
      });
    }
  }
  const credited = paidBatches.size
    ? await creditOrderPayment(tx, {
        userId,
        storeId: products[0].storeId,
        storeCreditEligible: isStoreCreditEligible(products[0].store),
        orderIds: [...paidBatches],
      })
    : 0;
  return { outcomes, credited };
}
async function receive(
  tx: Prisma.TransactionClient,
  userId: string,
  deliveryId: string,
  products: Product[],
  store: StoreEligibilityRow,
  receivedDate: Date,
  options: ReceiptOptions,
) {
  const { outcomes, credited } = await settleProducts(tx, userId, deliveryId, products, receivedDate, options);
  // A restored arrival brings its points back with it. One imported from before the points existed had
  // none, and crediting it here would date its history today.
  const receipt = options.restore ? 0 : await creditReceipt(tx, userId, deliveryId, products, store);
  const closedOrders = products.map((p) => ({
    orderId: p.id,
    storeId: p.storeId,
    currencyCode: p.currencyCode,
    totalCost: p.lineTotal,
    allocatedAmountMinor: p.paid,
    adjustmentLineTotalMinor: 0,
    orderDate: p.purchaseDate,
    humanReadableId: p.name,
  }));
  return { credited: combineCredits(credited, receipt), moneyOutcomes: outcomes, closedOrders };
}

/** Every credit is keyed by what it rewards, so crediting the same delivery again adds nothing. */
async function creditReceipt(
  tx: Prisma.TransactionClient,
  userId: string,
  deliveryId: string,
  products: Product[],
  store: StoreEligibilityRow,
): Promise<CreditOutcome> {
  const batches = await batchFacts(userId, { batchId: { in: products.map((p) => p.batchId) } }, tx);
  const completion = await creditOrdersCompleted(tx, {
    userId,
    orders: batches.filter((b) => b.status === "COMPLETED").map((b) => ({ orderId: b.id, store: b.store })),
  });
  const delivery = await creditDeliveryReceived(tx, {
    userId,
    deliveryId,
    store,
    deliveredItemIds: products.map((p) => p.id),
  });
  return combineCredits(completion, delivery);
}

/** `currencyCode` is only optional for an arrival, whose cost of 0 needs no currency from anyone. */
type CreateDeliveryInput = Omit<DeliveryCreateInput, "currencyCode"> & { currencyCode?: string } & ReceiptOptions;

export async function createDelivery(userId: string, input: CreateDeliveryInput): Promise<CreateDeliveryResult> {
  const ids = [...new Set(input.productIds)];
  if (!ids.length) return { ok: false, error: "NO_PRODUCTS_SELECTED" };
  const result = await runSerializableTransaction<CreateDeliveryTxOutcome>(async (tx) => {
    const store = await tx.store.findFirst({ where: { id: input.storeId }, select: STORE_CREDIT_ELIGIBILITY_SELECT });
    if (!store) return { ok: false, error: "STORE_NOT_FOUND" };
    const products = await readProducts(userId, { id: { in: ids } }, tx);
    if (products.some((p) => p.storeId !== input.storeId)) return { ok: false, error: "PRODUCTS_FROM_DIFFERENT_STORE" };
    if (products.some((p) => p.cancelledAt)) return { ok: false, error: "ORDER_CANCELLED" };
    const eligible = new Set(
      products.filter((p) => !p.delivery && p.purchaseDate <= input.deliveryDate).map((p) => p.id),
    );
    const ineligibleProductIds = ids.filter((id) => !eligible.has(id));
    if (ineligibleProductIds.length || (input.receivedDate && input.receivedDate < input.deliveryDate))
      return { ok: false, error: "PRODUCT_NOT_ELIGIBLE", ineligibleProductIds };
    const humanReadableId = await generateDeliveryHumanReadableId(tx, userId, input.deliveryDate);
    const user = await tx.user.findUnique({ where: { id: userId }, select: { baseCurrencyCode: true } });
    const currencyCode = input.currencyCode ?? user?.baseCurrencyCode ?? products[0].currencyCode;
    const fx = resolveFxPair(currencyCode, input.exchangeRate ?? null, user?.baseCurrencyCode ?? null);
    const { id: deliveryId } = await tx.delivery.create({
      data: {
        userId,
        storeId: input.storeId,
        humanReadableId,
        deliveryDate: input.deliveryDate,
        receivedDate: input.receivedDate,
        status: input.receivedDate ? "DELIVERED" : "IN_TRANSIT",
        cost: input.cost,
        currencyCode,
        expectedArrivalFrom: input.expectedArrivalFrom,
        expectedArrivalTo: input.expectedArrivalTo,
        ...fx,
      },
      select: { id: true },
    });
    await tx.deliveryPurchasedProduct.createMany({
      data: ids.map((purchasedProductId) => ({ deliveryId, purchasedProductId })),
    });
    const money = input.receivedDate
      ? await receive(tx, userId, deliveryId, products, store, input.receivedDate, input)
      : { credited: 0, moneyOutcomes: [], closedOrders: [] };
    return {
      ok: true,
      deliveryId,
      productCount: ids.length,
      orderCount: new Set(products.map((p) => p.batchId)).size,
      ...money,
    };
  }).catch((error) => {
    if (error instanceof StalePreview) return { ok: false, error: "STALE_PREVIEW" } as const;
    if (error instanceof ReceiptConflict) return { ok: false, error: "PRODUCT_NOT_ELIGIBLE" } as const;
    throw error;
  });
  if (!result.ok) return result;
  const { credited, ...success } = result;
  return { ...success, progression: await settleProgression(userId, credited) };
}
/**
 * Records a box that is already in the collector's hands. Its cost and its dispatch date are not
 * known at that point, so neither is taken from the caller: cost 0 in the collector's own currency
 * (the product's when they have none), and dispatched the day it arrived.
 */
export function recordArrival(
  userId: string,
  input: { storeId: string; productIds: string[]; receivedDate: Date } & Omit<ReceiptOptions, "restore">,
): Promise<CreateDeliveryResult> {
  const { storeId, productIds, receivedDate, settleRemainder, settlementDate, settlementIntents } = input;
  return createDelivery(userId, {
    storeId,
    productIds,
    deliveryDate: receivedDate,
    receivedDate,
    cost: 0,
    settleRemainder,
    settlementDate,
    settlementIntents,
  });
}
export type DeliveryLifecycleError =
  "DELIVERY_NOT_FOUND" | "INVALID_STATUS" | "PRODUCTS_IN_OTHER_DELIVERY" | "RECEIVED_DATE_REQUIRED";

export type DeliveryLifecycleResult = { ok: true; productCount: number } | { ok: false; error: DeliveryLifecycleError };

export type MarkDeliveryDeliveredResult =
  | {
      ok: true;
      productCount: number;
      closedOrders: ClosedOrderSnapshot[];
      moneyOutcomes: MoneyOutcome[];
      progression: ProgressionDelta | null;
    }
  | { ok: false; error: DeliveryLifecycleError | "STALE_PREVIEW" };

type MarkDeliveryDeliveredTxOutcome =
  | {
      ok: true;
      productCount: number;
      closedOrders: ClosedOrderSnapshot[];
      moneyOutcomes: MoneyOutcome[];
      credited: CreditOutcome;
    }
  | { ok: false; error: DeliveryLifecycleError };

export type RevertedStorePaymentSnapshot = RestoreSettlementPaymentSnapshot;

export type SurvivingConsumedAllocationSnapshot = {
  amountMinor: number;
  currencyCode: string;
};

export type ReopenDeliveryResult =
  | {
      ok: true;
      productCount: number;
      revertedSettlements: {
        totalsByCurrency: Record<string, number>;
        consumedByCurrency: Record<string, number>;
        totalAmountMinor: number;
        payments: RevertedStorePaymentSnapshot[];
        survivingConsumedMinor: number;
        survivingConsumedAllocations: SurvivingConsumedAllocationSnapshot[];
      };
    }
  | { ok: false; error: DeliveryLifecycleError };

async function findDelivery(tx: Prisma.TransactionClient, deliveryId: string, userId: string) {
  const d = await tx.delivery.findFirst({
    where: { id: deliveryId, userId },
    include: {
      store: { select: STORE_CREDIT_ELIGIBILITY_SELECT },
      purchasedProducts: { select: { purchasedProductId: true } },
    },
  });
  if (!d) return null;
  const ids = d.purchasedProducts.map((i) => i.purchasedProductId);
  const products = ids.length ? await readProducts(userId, { id: { in: ids }, storeId: d.storeId }, tx) : [];
  if (products.length !== ids.length) return null;
  return { ...d, products };
}
export async function markDeliveryDelivered(
  deliveryId: string,
  userId: string,
  receivedDate: Date,
  options: ReceiptOptions = {},
): Promise<MarkDeliveryDeliveredResult> {
  const result = await runSerializableTransaction<MarkDeliveryDeliveredTxOutcome>(async (tx) => {
    const d = await findDelivery(tx, deliveryId, userId);
    if (!d) return { ok: false, error: "DELIVERY_NOT_FOUND" };
    // Undoing an "undo arrival" brings back the same arrival, never a different one.
    const restoresUndoneArrival =
      options.restore !== undefined && isUndoneArrival(d) && d.receivedDate?.getTime() === receivedDate.getTime();
    if (
      (d.status !== "IN_TRANSIT" && !restoresUndoneArrival) ||
      receivedDate < d.deliveryDate ||
      receivedDate > new Date()
    )
      return { ok: false, error: "INVALID_STATUS" };
    if (d.products.some((p) => p.cancelledAt || (p.delivery && p.delivery.id !== deliveryId)))
      return { ok: false, error: "PRODUCTS_IN_OTHER_DELIVERY" };
    await tx.delivery.update({ where: { id: deliveryId, userId }, data: { status: "DELIVERED", receivedDate } });
    const money = await receive(tx, userId, deliveryId, d.products, d.store, receivedDate, options);
    return { ok: true, productCount: d.products.length, ...money };
  }).catch((error) => {
    if (error instanceof StalePreview) return { ok: false, error: "STALE_PREVIEW" } as const;
    if (error instanceof ReceiptConflict) return { ok: false, error: "INVALID_STATUS" } as const;
    throw error;
  });
  if (!result.ok) return result;
  const { credited, ...success } = result;
  // A restored arrival appends no new credit, but the credits it already had count again.
  const progression = options.restore ? await measureProgression(userId) : await settleProgression(userId, credited);
  return { ...success, progression };
}

export async function retryDeliverySettlement({
  deliveryId,
  userId,
  closedOrders,
}: {
  deliveryId: string;
  userId: string;
  closedOrders: ClosedOrderInput[];
}): Promise<MoneyOutcome[]> {
  return runSerializableTransaction(async (tx) => {
    const d = await findDelivery(tx, deliveryId, userId);
    if (!d || d.status !== "DELIVERED" || !d.receivedDate) throw new ReceiptConflict();
    const intents = closedOrders.filter((i) => i.settlement?.enabled);
    const { outcomes } = await settleProducts(tx, userId, deliveryId, d.products, d.receivedDate, {
      settleRemainder: !!intents.length,
      settlementDate: intents[0]?.settlement?.settlementDate,
      settlementIntents: intents.map((i) => ({ orderId: i.orderId })),
    });
    return outcomes;
  });
}

function totals(rows: { currencyCode: string; amountMinor: number }[]) {
  const result: Record<string, number> = {};
  for (const row of rows) result[row.currencyCode] = (result[row.currencyCode] ?? 0) + row.amountMinor;
  return result;
}
function singleCurrency(values: Record<string, number>) {
  return Object.keys(values).length === 1 ? Object.values(values)[0] : 0;
}

type DeliveryWithProducts = NonNullable<Awaited<ReturnType<typeof findDelivery>>>;

/**
 * A cancelled delivery that keeps its arrival date is an arrival the collector undid. One cancelled
 * on its way never had a date.
 */
export function isUndoneArrival(delivery: { status: string; receivedDate: Date | null }): boolean {
  return delivery.status === "CANCELLED" && delivery.receivedDate !== null;
}

/**
 * The payments born from this arrival, complete enough to write them back later. `null` when they no
 * longer match what the arrival recorded: reverting them would then take away someone else's money.
 */
async function readArrivalPayments(
  tx: Prisma.TransactionClient,
  userId: string,
  d: DeliveryWithProducts,
): Promise<RevertedStorePaymentSnapshot[] | null> {
  const generated = await tx.storePayment.findMany({
    where: { userId, settledByDeliveryId: d.id },
    select: {
      id: true,
      storeId: true,
      amount: true,
      currencyCode: true,
      paymentDate: true,
      exchangeRate: true,
      exchangeRateBaseCode: true,
      createdAt: true,
      updatedAt: true,
      note: true,
      isHistoricalMirror: true,
      allocations: {
        select: {
          id: true,
          userId: true,
          purchasedProductId: true,
          amountMinor: true,
          createdAt: true,
          consumedByDeliveryId: true,
        },
      },
    },
  });
  if (generated.some((p) => p.isHistoricalMirror || p.allocations.some((a) => a.userId !== userId))) return null;
  const payments: RevertedStorePaymentSnapshot[] = generated.map(({ isHistoricalMirror: _mirror, ...payment }) => ({
    settledByDeliveryId: d.id,
    ...payment,
    exchangeRate: payment.exchangeRate?.toString() ?? null,
    allocations: payment.allocations.map((a) => ({
      id: a.id,
      purchasedProductId: a.purchasedProductId,
      amountMinor: a.amountMinor,
      createdAt: a.createdAt,
      consumedByDeliveryId: a.consumedByDeliveryId,
    })),
  }));
  const isInconsistent = payments.some(
    (p) =>
      p.storeId !== d.storeId ||
      p.amount <= 0 ||
      p.allocations.some((a) => {
        const target = d.products.find((product) => product.id === a.purchasedProductId);
        return (
          !target ||
          target.currencyCode !== p.currencyCode ||
          p.paymentDate < target.purchaseDate ||
          a.amountMinor <= 0 ||
          a.amountMinor % resolveSplitStep(p.currencyCode) !== 0 ||
          (a.consumedByDeliveryId && a.consumedByDeliveryId !== d.id)
        );
      }) ||
      p.allocations.reduce((sum, a) => sum + a.amountMinor, 0) !== p.amount,
  );
  return isInconsistent ? null : payments;
}

/** Takes a delivery out of its final state together with the payments its arrival recorded. */
async function revertDelivery(deliveryId: string, userId: string, to: "IN_TRANSIT" | "CANCELLED") {
  const result = await runSerializableTransaction<ReopenDeliveryResult>(async (tx) => {
    const d = await findDelivery(tx, deliveryId, userId);
    if (!d) return { ok: false, error: "DELIVERY_NOT_FOUND" };
    const canRevert = to === "CANCELLED" ? d.status === "DELIVERED" : d.status !== "IN_TRANSIT" && !isUndoneArrival(d);
    if (!canRevert) return { ok: false, error: "INVALID_STATUS" };
    if (d.products.some((p) => p.cancelledAt || (p.delivery && p.delivery.id !== deliveryId)))
      return { ok: false, error: "PRODUCTS_IN_OTHER_DELIVERY" };
    const payments = await readArrivalPayments(tx, userId, d);
    if (!payments) return { ok: false, error: "INVALID_STATUS" };
    const survivingConsumedAllocations = d.products.flatMap((p) =>
      p.allocations
        .filter((a) => a.consumedByDeliveryId === deliveryId && !a.payment.settledByDeliveryId)
        .map((a) => ({ amountMinor: a.amountMinor, currencyCode: p.currencyCode })),
    );
    const totalsByCurrency = totals(payments.map((p) => ({ amountMinor: p.amount, currencyCode: p.currencyCode })));
    const consumedByCurrency = totals(survivingConsumedAllocations);
    if (payments.length) await tx.storePayment.deleteMany({ where: { userId, settledByDeliveryId: deliveryId } });
    await tx.delivery.update({
      where: { id: deliveryId, userId },
      data: to === "CANCELLED" ? { status: to } : { status: to, receivedDate: null },
    });
    return {
      ok: true,
      productCount: d.products.length,
      revertedSettlements: {
        payments,
        survivingConsumedAllocations,
        totalsByCurrency,
        consumedByCurrency,
        totalAmountMinor: singleCurrency(totalsByCurrency),
        survivingConsumedMinor: singleCurrency(consumedByCurrency),
      },
    };
  });
  // Points are derived from what is still true, so they are read again instead of subtracted.
  if (result.ok) await recomputeAfterPaymentRemoval(userId);
  return result;
}

/** Puts a delivery back on its way. An arrival that was undone is restored instead, never reopened. */
export function reopenDelivery(deliveryId: string, userId: string): Promise<ReopenDeliveryResult> {
  return revertDelivery(deliveryId, userId, "IN_TRANSIT");
}

/**
 * The box never arrived: its products go back to pending and the payments recorded with it are
 * removed. Money the collector had paid before stays where it was. The delivery is kept, cancelled
 * and with its arrival date, so the undo of this undo can bring the very same arrival back.
 */
export function undoArrival(deliveryId: string, userId: string): Promise<ReopenDeliveryResult> {
  return revertDelivery(deliveryId, userId, "CANCELLED");
}

export type ArrivalFacts = {
  productIds: string[];
  receivedDate: Date;
  /** Minor units of `currencyCode`. */
  cost: number;
  currencyCode: string;
  exchangeRate: number | null;
};

export type CorrectArrivalInput = ArrivalFacts & {
  /** What the collector was looking at. A correction never lands on top of one they have not seen. */
  expected: ArrivalFacts;
};

export type CorrectArrivalResult =
  | {
      ok: true;
      addedCount: number;
      removedCount: number;
      revertedTotals: { currencyCode: string; amountMinor: number }[];
    }
  | {
      ok: false;
      error:
        | "DELIVERY_NOT_FOUND"
        | "INVALID_STATUS"
        | "ARRIVAL_CHANGED"
        | "NO_PRODUCTS_SELECTED"
        | "PRODUCT_NOT_ELIGIBLE"
        | "PRODUCTS_FROM_DIFFERENT_STORE"
        | "RECEIVED_DATE_IN_FUTURE"
        | "RECEIVED_BEFORE_PURCHASE"
        | "RECEIVED_BEFORE_SHIPPED"
        | "EXCHANGE_RATE_REQUIRED";
    };

function isSameArrival(a: ArrivalFacts, b: ArrivalFacts): boolean {
  const ids = new Set(a.productIds);
  return (
    a.receivedDate.getTime() === b.receivedDate.getTime() &&
    a.cost === b.cost &&
    a.currencyCode === b.currencyCode &&
    a.exchangeRate === b.exchangeRate &&
    ids.size === new Set(b.productIds).size &&
    b.productIds.every((id) => ids.has(id))
  );
}

/**
 * Corrects a delivery that already arrived: what came in it, when, and what it cost.
 *
 * A product taken out goes back to pending and loses only the money this arrival recorded for it.
 * One put in is received without a payment, because nobody has said it was paid. Payment dates never
 * move: when the box arrived says nothing about when the money left.
 */
export async function correctArrival(
  deliveryId: string,
  userId: string,
  input: CorrectArrivalInput,
): Promise<CorrectArrivalResult> {
  const selectedIds = [...new Set(input.productIds)];
  if (!selectedIds.length) return { ok: false, error: "NO_PRODUCTS_SELECTED" };

  const result = await runSerializableTransaction<CorrectArrivalResult>(async (tx) => {
    const d = await findDelivery(tx, deliveryId, userId);
    if (!d) return { ok: false, error: "DELIVERY_NOT_FOUND" };
    if (d.status !== "DELIVERED" || !d.receivedDate) return { ok: false, error: "INVALID_STATUS" };

    const current: ArrivalFacts = {
      productIds: d.products.map((p) => p.id),
      receivedDate: d.receivedDate,
      cost: d.cost,
      currencyCode: d.currencyCode,
      exchangeRate: d.exchangeRate === null ? null : Number(d.exchangeRate),
    };
    // The same correction sent twice: the first one already did it.
    if (isSameArrival(current, input)) return { ok: true, addedCount: 0, removedCount: 0, revertedTotals: [] };
    if (!isSameArrival(current, input.expected)) return { ok: false, error: "ARRIVAL_CHANGED" };

    const { receivedDate } = input;
    if (receivedDate > (await getCollectorToday(userId, tx))) return { ok: false, error: "RECEIVED_DATE_IN_FUTURE" };
    // A dispatch date equal to the arrival was never known, only filled in: it follows the arrival.
    const deliveryDate = d.deliveryDate.getTime() === d.receivedDate.getTime() ? receivedDate : d.deliveryDate;
    if (receivedDate < deliveryDate) return { ok: false, error: "RECEIVED_BEFORE_SHIPPED" };

    const currentIds = new Set(current.productIds);
    const addedIds = selectedIds.filter((id) => !currentIds.has(id));
    const added = addedIds.length ? await readProducts(userId, { id: { in: addedIds } }, tx) : [];
    if (added.some((p) => p.storeId !== d.storeId)) return { ok: false, error: "PRODUCTS_FROM_DIFFERENT_STORE" };
    if (added.length !== addedIds.length || added.some((p) => p.cancelledAt || p.delivery))
      return { ok: false, error: "PRODUCT_NOT_ELIGIBLE" };
    const kept = d.products.filter((p) => selectedIds.includes(p.id));
    if ([...kept, ...added].some((p) => p.purchaseDate > receivedDate))
      return { ok: false, error: "RECEIVED_BEFORE_PURCHASE" };
    if (added.some((p) => p.purchaseDate > deliveryDate)) return { ok: false, error: "PRODUCT_NOT_ELIGIBLE" };

    const user = await tx.user.findUnique({ where: { id: userId }, select: { baseCurrencyCode: true } });
    // With no cost there is nothing to convert.
    const fx = resolveFxPair(
      input.currencyCode,
      input.cost > 0 ? input.exchangeRate : null,
      user?.baseCurrencyCode ?? null,
    );
    if (
      input.cost > 0 &&
      needsFxReconciliation({ currencyCode: input.currencyCode, ...fx }, user?.baseCurrencyCode ?? null)
    )
      return { ok: false, error: "EXCHANGE_RATE_REQUIRED" };

    const removedIds = new Set(current.productIds.filter((id) => !selectedIds.includes(id)));
    const payments = removedIds.size ? await readArrivalPayments(tx, userId, d) : [];
    if (!payments) return { ok: false, error: "INVALID_STATUS" };

    const reverted: { currencyCode: string; amountMinor: number }[] = [];
    for (const payment of payments) {
      const lines = payment.allocations.filter((a) => removedIds.has(a.purchasedProductId));
      if (!lines.length) continue;
      const amountMinor = lines.reduce((sum, a) => sum + a.amountMinor, 0);
      reverted.push({ currencyCode: payment.currencyCode, amountMinor });
      if (amountMinor === payment.amount) {
        await tx.storePayment.deleteMany({ where: { id: payment.id, userId, settledByDeliveryId: deliveryId } });
        continue;
      }
      // An older payment can cover several products: only the part of the removed ones goes away.
      await tx.paymentAllocation.deleteMany({ where: { id: { in: lines.map((a) => a.id) }, userId } });
      await tx.storePayment.update({
        where: { id: payment.id, userId },
        data: { amount: payment.amount - amountMinor },
        select: { id: true },
      });
    }
    if (removedIds.size)
      await tx.deliveryPurchasedProduct.deleteMany({
        where: { deliveryId, purchasedProductId: { in: [...removedIds] } },
      });
    if (addedIds.length)
      await tx.deliveryPurchasedProduct.createMany({
        data: addedIds.map((purchasedProductId) => ({ deliveryId, purchasedProductId })),
      });
    await tx.delivery.update({
      where: { id: deliveryId, userId },
      data: { receivedDate, deliveryDate, cost: input.cost, currencyCode: input.currencyCode, ...fx },
    });
    if (added.length) await creditReceipt(tx, userId, deliveryId, added, d.store);

    return {
      ok: true,
      addedCount: addedIds.length,
      removedCount: removedIds.size,
      revertedTotals: Object.entries(totals(reverted)).map(([currencyCode, amountMinor]) => ({
        currencyCode,
        amountMinor,
      })),
    };
  });
  if (result.ok) await recomputeAfterPaymentRemoval(userId);
  return result;
}

async function endDelivery(deliveryId: string, userId: string, remove: boolean): Promise<DeliveryLifecycleResult> {
  return runSerializableTransaction<DeliveryLifecycleResult>(async (tx) => {
    const d = await findDelivery(tx, deliveryId, userId);
    if (!d) return { ok: false, error: "DELIVERY_NOT_FOUND" };
    if (d.status === "DELIVERED" || (!remove && d.status !== "IN_TRANSIT"))
      return { ok: false, error: "INVALID_STATUS" };
    if (remove) await tx.delivery.delete({ where: { id: deliveryId, userId } });
    else await tx.delivery.update({ where: { id: deliveryId, userId }, data: { status: "CANCELLED" } });
    return { ok: true, productCount: d.products.length };
  });
}
export function cancelDelivery(deliveryId: string, userId: string) {
  return endDelivery(deliveryId, userId, false);
}
export function deleteDelivery(deliveryId: string, userId: string) {
  return endDelivery(deliveryId, userId, true);
}
export type UpdateDeliveryNoteResult =
  { ok: true; note: string | null; updatedAt: Date; changed: boolean } | { ok: false; error: "DELIVERY_NOT_FOUND" };

export async function updateDeliveryNote(
  deliveryId: string,
  userId: string,
  rawNote: string | null,
): Promise<UpdateDeliveryNoteResult> {
  return prisma.$transaction(async (tx) => {
    const delivery = await tx.delivery.findFirst({
      where: { id: deliveryId, userId },
      select: { note: true, updatedAt: true },
    });

    if (!delivery) return { ok: false, error: "DELIVERY_NOT_FOUND" };

    const newTrimmed = rawNote?.trim() ?? "";
    const oldTrimmed = delivery.note?.trim() ?? "";

    if (newTrimmed === oldTrimmed) {
      return { ok: true, note: delivery.note, updatedAt: delivery.updatedAt, changed: false };
    }

    const persistedNote = newTrimmed.length > 0 ? newTrimmed : null;

    const updated = await tx.delivery.update({
      where: { id: deliveryId, userId },
      data: { note: persistedNote },
      select: { updatedAt: true },
    });

    return { ok: true, note: persistedNote, updatedAt: updated.updatedAt, changed: true };
  });
}

export type EditDeliveryResult =
  | { ok: true; productCount: number; addedCount: number; removedCount: number }
  | {
      ok: false;
      error:
        | "DELIVERY_NOT_FOUND"
        | "INVALID_STATUS"
        | "NO_PRODUCTS_SELECTED"
        | "PRODUCTS_FROM_DIFFERENT_STORE"
        | "PRODUCT_NOT_ELIGIBLE";
    };

export async function editDelivery(
  deliveryId: string,
  userId: string,
  input: Omit<DeliveryEditInput, "deliveryId"> & { productIds: string[] },
): Promise<EditDeliveryResult> {
  const uniqueProductIds = [...new Set(input.productIds)];
  if (uniqueProductIds.length === 0) {
    return { ok: false, error: "NO_PRODUCTS_SELECTED" };
  }

  return runSerializableTransaction<EditDeliveryResult>(async (tx) => {
    const delivery = await tx.delivery.findFirst({
      where: { id: deliveryId, userId },
      select: {
        id: true,
        status: true,
        storeId: true,
        currencyCode: true,
        deliveryDate: true,
        purchasedProducts: { select: { purchasedProductId: true } },
      },
    });

    if (!delivery) return { ok: false, error: "DELIVERY_NOT_FOUND" };
    if (delivery.status !== "IN_TRANSIT") return { ok: false, error: "INVALID_STATUS" };

    const currentIds = delivery.purchasedProducts.map((link) => link.purchasedProductId);
    const currentIdSet = new Set(currentIds);
    const selectedIdSet = new Set(uniqueProductIds);
    const addedIds = uniqueProductIds.filter((id) => !currentIdSet.has(id));
    const removedIds = currentIds.filter((id) => !selectedIdSet.has(id));

    const products = await readProducts(userId, { id: { in: uniqueProductIds } }, tx);
    if (products.some((p) => p.storeId !== delivery.storeId))
      return { ok: false, error: "PRODUCTS_FROM_DIFFERENT_STORE" };
    if (
      products.length !== uniqueProductIds.length ||
      products.some(
        (p) =>
          p.cancelledAt ||
          p.purchaseDate > (input.deliveryDate ?? delivery.deliveryDate) ||
          (p.delivery && p.delivery.id !== deliveryId),
      )
    )
      return { ok: false, error: "PRODUCT_NOT_ELIGIBLE" };
    if (addedIds.length)
      await tx.deliveryPurchasedProduct.createMany({
        data: addedIds.map((purchasedProductId) => ({ deliveryId, purchasedProductId })),
      });
    if (removedIds.length)
      await tx.deliveryPurchasedProduct.deleteMany({ where: { deliveryId, purchasedProductId: { in: removedIds } } });
    const user = await tx.user.findUnique({ where: { id: userId }, select: { baseCurrencyCode: true } });
    const fxPair = resolveFxPair(
      input.currencyCode ?? delivery.currencyCode,
      input.exchangeRate ?? null,
      user?.baseCurrencyCode ?? null,
    );

    await tx.delivery.update({
      where: { id: deliveryId, userId },
      data: {
        ...(input.deliveryDate !== undefined ? { deliveryDate: input.deliveryDate } : {}),
        expectedArrivalFrom: input.expectedArrivalFrom ?? null,
        expectedArrivalTo: input.expectedArrivalTo ?? null,
        ...(input.cost !== undefined ? { cost: input.cost } : {}),
        ...(input.currencyCode !== undefined ? { currencyCode: input.currencyCode } : {}),
        exchangeRate: fxPair.exchangeRate,
        exchangeRateBaseCode: fxPair.exchangeRateBaseCode,
      },
    });

    return {
      ok: true,
      productCount: uniqueProductIds.length,
      addedCount: addedIds.length,
      removedCount: removedIds.length,
    };
  });
}

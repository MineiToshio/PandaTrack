import { runSerializableTransaction } from "../serializableTransaction";
import { readProducts, type Product } from "../orders/productQueries";
import { resolveSplitStep } from "@/lib/orders/splitPaymentAmount";
import { readSettlementPlan } from "../orders/storePaymentQueries";
import { recordPayment, type ClosedOrderInput, type OrderCloseMoneyOutcome } from "../orders/storePaymentMutations";
import { batchFacts } from "../progression/moneyPredicateAdapter";
import type { SettlementOrderIntent, UndoReopenInput } from "@/lib/deliveries/deliveryValidation";
import type { Prisma } from "../../../../generated/prisma/client";
import { generateDeliveryHumanReadableId } from "@/lib/deliveries/deliveryIdentifier";
import { resolveFxPair } from "@/lib/fx/reconciliation";
import { prisma } from "@/lib/prisma";
import type { DeliveryCreateInput, DeliveryEditInput } from "@/lib/deliveries/deliveryValidation";
import {
  combineCredits,
  creditDeliveryReceived,
  creditOrderPayment,
  creditOrdersCompleted,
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
    // Undo restores the original transfers and never consumes newly available credit.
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
        paidBatches.add(p.batchId);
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
  return { credited: combineCredits(credited, completion, delivery), moneyOutcomes: outcomes, closedOrders };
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
    if (d.status !== "IN_TRANSIT" || receivedDate < d.deliveryDate || receivedDate > new Date())
      return { ok: false, error: "INVALID_STATUS" };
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
  return { ...success, progression: await settleProgression(userId, credited) };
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

export async function reopenDelivery(deliveryId: string, userId: string): Promise<ReopenDeliveryResult> {
  return runSerializableTransaction<ReopenDeliveryResult>(async (tx) => {
    const d = await findDelivery(tx, deliveryId, userId);
    if (!d) return { ok: false, error: "DELIVERY_NOT_FOUND" };
    if (d.status === "IN_TRANSIT") return { ok: false, error: "INVALID_STATUS" };
    if (d.products.some((p) => p.cancelledAt || (p.delivery && p.delivery.id !== deliveryId)))
      return { ok: false, error: "PRODUCTS_IN_OTHER_DELIVERY" };
    const generated = await tx.storePayment.findMany({
      where: { userId, settledByDeliveryId: deliveryId },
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
    const payments: RevertedStorePaymentSnapshot[] = generated.map(({ isHistoricalMirror: _mirror, ...payment }) => ({
      settledByDeliveryId: deliveryId,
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
    const ids = new Set(d.products.map((p) => p.id));
    if (
      generated.some((p) => p.isHistoricalMirror || p.allocations.some((a) => a.userId !== userId)) ||
      payments.some(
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
              (a.consumedByDeliveryId && a.consumedByDeliveryId !== deliveryId)
            );
          }) ||
          p.allocations.reduce((sum, a) => sum + a.amountMinor, 0) !== p.amount,
      )
    )
      return { ok: false, error: "INVALID_STATUS" };
    const survivingConsumedAllocations = d.products.flatMap((p) =>
      p.allocations
        .filter((a) => a.consumedByDeliveryId === deliveryId && !a.payment.settledByDeliveryId)
        .map((a) => ({ amountMinor: a.amountMinor, currencyCode: p.currencyCode })),
    );
    const totalsByCurrency = totals(payments.map((p) => ({ amountMinor: p.amount, currencyCode: p.currencyCode })));
    const consumedByCurrency = totals(survivingConsumedAllocations);
    if (payments.length) await tx.storePayment.deleteMany({ where: { userId, settledByDeliveryId: deliveryId } });
    await tx.delivery.update({ where: { id: deliveryId, userId }, data: { status: "IN_TRANSIT", receivedDate: null } });
    return {
      ok: true,
      productCount: ids.size,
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

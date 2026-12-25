import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import type { OrderItemDeliveryState } from "@/types/productStatus";
import type { Prisma } from "../../../../generated/prisma/client";
import { resolveExchangeRateBaseCode, resolveFxPair } from "@/lib/fx/reconciliation";
import { allocateProducts, defaultEditedTotal } from "@/lib/orders/productAllocation";
import { findUncoveredLines, isZeroTotalWithPrices } from "@/lib/orders/productPricing";
import { resolveSplitStep } from "@/lib/orders/splitPaymentAmount";
import { readProducts } from "./productQueries";
import { recordPayment, releaseAllocations } from "./storePaymentMutations";
import { runSerializableTransaction } from "../serializableTransaction";
import { storeVisibleToViewerFilter } from "../stores/storeQueries";
import {
  creditOrderCreation,
  creditOrderPayment,
  previewDeferredOrderPoints,
  settleProgression,
  type ProgressionDelta,
} from "../progression/accrual";
import { isStoreCreditEligible, STORE_CREDIT_ELIGIBILITY_SELECT } from "../progression/storeCreditEligibility";
import { resolveProgressionOccurredOn } from "../progression/progressionQueries";
import {
  MAX_TOTAL_COST,
  type CancelPaymentsChoice,
  type OrderCreateInput,
  type OrderEditInput,
} from "@/lib/orders/orderValidation";
export async function findInvalidProductTypeKey(tx: Prisma.TransactionClient, keys: string[]): Promise<string | null> {
  const uniqueKeys = [...new Set(keys)];
  if (uniqueKeys.length === 0) return null;

  const validTypes = await tx.storeProductType.findMany({
    where: { key: { in: uniqueKeys }, isActive: true },
    select: { key: true },
  });

  const validKeySet = new Set(validTypes.map((t) => t.key));
  return uniqueKeys.find((k) => !validKeySet.has(k)) ?? null;
}

type EditOrderResult =
  | { ok: true }
  | {
      ok: false;
      error:
        | "ORDER_NOT_FOUND"
        | "ORDER_NOT_EDITABLE"
        | "STORE_NOT_FOUND"
        | "STORE_CHANGE_BLOCKED"
        | "INVALID_PRODUCT_TYPE"
        | "ITEM_HAS_LIVE_DELIVERY"
        | "CURRENCY_CHANGE_BLOCKED"
        | "ITEM_HAS_ALLOCATION"
        | "ITEM_PRICE_BELOW_ALLOCATED"
        | "TOTAL_BELOW_PAID"
        | "UNIT_PRICE_REQUIRED";
    };

type CancelOrderResult =
  | { ok: true }
  | {
      ok: false;
      error: "ORDER_NOT_FOUND" | "HAS_LIVE_DELIVERY_LINKS" | "PAYMENT_CONFIRMATION_REQUIRED" | "ITEM_HAS_ALLOCATION";
    };

type ReactivateOrderResult = { ok: true } | { ok: false; error: "ORDER_NOT_FOUND" | "ORDER_NOT_CANCELLED" };

const receiptSchema = z.object({
  batchId: z.string(),
  productIds: z.array(z.string()).nonempty(),
  paymentIds: z.array(z.string()),
  humanReadableId: z.string(),
});
type Receipt = z.infer<typeof receiptSchema>;
export type IntakePayment = { amount: number; paymentDate: Date; lines?: { position: number; amountMinor: number }[] };
type CreateOrderResult =
  | IntakeSuccess
  | {
      ok: false;
      error:
        | "INITIAL_PAYMENT_INVALID"
        | "INVALID_PRODUCT_TYPE"
        | "STORE_NOT_FOUND"
        | "TOTAL_COST_ZERO"
        | "UNIT_PRICE_REQUIRED";
    };
type IntakeFailure =
  | Extract<CreateOrderResult, { ok: false }>
  | { ok: false; error: "IMAGE_INTAKE_FOREIGN_ATTEMPT" | "IMAGE_INTAKE_NOT_LINKABLE" };
type IntakeSuccess = Receipt & { ok: true; orderId: string; progression: ProgressionDelta | null; replayed: boolean };
type IntakeTx =
  IntakeFailure | (Receipt & { ok: true; credited: number; deferredOrderPoints: number | null; replayed: boolean });

function newId() {
  return "c" + randomBytes(12).toString("hex");
}

/** The batch one save of the form always lands on. Derived with the owner, so no key reaches another's. */
function submissionBatchId(userId: string, submissionKey: string) {
  return (
    "c" +
    createHash("sha256")
      .update(JSON.stringify([userId, submissionKey]))
      .digest("hex")
      .slice(0, 24)
  );
}

/** What a save already created, or `null` when it is the first time it arrives. */
async function findSubmittedBatch(tx: Prisma.TransactionClient, userId: string, batchId: string) {
  const products = await tx.purchasedProduct.findMany({
    where: { userId, batchId },
    orderBy: { position: "asc" },
    select: { id: true, name: true, paymentAllocations: { select: { paymentId: true } } },
  });
  if (!products.length) return null;
  return receiptSchema.parse({
    batchId,
    productIds: products.map(({ id }) => id),
    paymentIds: [...new Set(products.flatMap((p) => p.paymentAllocations.map(({ paymentId }) => paymentId)))],
    humanReadableId: products[0].name,
  });
}

export async function createOrder(
  userId: string,
  input: OrderCreateInput,
  imageIntakeUsageId?: string,
  payments: IntakePayment[] = input.initialPayment ? [input.initialPayment] : [],
): Promise<IntakeFailure | IntakeSuccess> {
  const outcome = await runSerializableTransaction<IntakeTx>(async (tx) => {
    if (imageIntakeUsageId) {
      const [usage] = await tx.$queryRaw<{ status: string; hasReceipt: boolean; productConfirmation: unknown }[]>`
    SELECT "status", "productConfirmation", "productConfirmation" IS NOT NULL AS "hasReceipt" FROM "image_intake_usage" WHERE "userId"=${userId} AND id=${imageIntakeUsageId} FOR UPDATE`;
      if (!usage) return { ok: false, error: "IMAGE_INTAKE_FOREIGN_ATTEMPT" };
      if (usage.status !== "SUCCEEDED") return { ok: false, error: "IMAGE_INTAKE_NOT_LINKABLE" };
      if (usage.hasReceipt || usage.productConfirmation != null)
        return {
          ok: true,
          ...receiptSchema.parse(usage.productConfirmation),
          replayed: true,
          credited: 0,
          deferredOrderPoints: null,
        };
    }
    // A photo attempt carries its own receipt. A purchase typed by hand is recognized by its batch.
    const submittedBatchId =
      !imageIntakeUsageId && input.submissionKey ? submissionBatchId(userId, input.submissionKey) : null;
    const submitted = submittedBatchId && (await findSubmittedBatch(tx, userId, submittedBatchId));
    if (submitted) return { ok: true, ...submitted, replayed: true, credited: 0, deferredOrderPoints: null };
    if (!input.items?.length) return { ok: false, error: "INVALID_PRODUCT_TYPE" };
    const store = await tx.store.findFirst({
      where: { id: input.storeId, ...storeVisibleToViewerFilter(userId) },
      select: STORE_CREDIT_ELIGIBILITY_SELECT,
    });
    if (!store) return { ok: false, error: "STORE_NOT_FOUND" };
    const items = [...input.items]
      .sort((a, b) => a.position - b.position)
      .map((item, index) => ({ ...item, position: index + 1, id: newId(), unitPrice: item.unitPrice ?? null }));
    if (
      await findInvalidProductTypeKey(
        tx,
        items.flatMap((i) => (i.productTypeKey ? [i.productTypeKey] : [])),
      )
    )
      return { ok: false, error: "INVALID_PRODUCT_TYPE" };
    const { currencyCode, storeId } = input;
    if (isZeroTotalWithPrices(input.totalCost, items)) return { ok: false, error: "TOTAL_COST_ZERO" };
    if (findUncoveredLines(input.totalCost, currencyCode, items).length)
      return { ok: false, error: "UNIT_PRICE_REQUIRED" };
    const step = resolveSplitStep(currencyCode);
    const targets: Parameters<typeof allocateProducts>[3] = [];
    for (const [index, payment] of payments.entries()) {
      if (
        !Number.isSafeInteger(payment.amount) ||
        payment.amount <= 0 ||
        payment.amount % step ||
        payment.paymentDate < input.orderDate ||
        payment.paymentDate > new Date()
      )
        return { ok: false, error: "INITIAL_PAYMENT_INVALID" };
      let residual = payment.amount;
      for (const line of payment.lines ?? []) {
        const item = items[line.position - 1];
        if (!item || line.amountMinor <= 0 || line.amountMinor % step)
          return { ok: false, error: "INITIAL_PAYMENT_INVALID" };
        residual -= line.amountMinor;
        targets.push({ id: String(index), orderItemId: item.id, amountMinor: line.amountMinor });
      }
      if (residual < 0) return { ok: false, error: "INITIAL_PAYMENT_INVALID" };
      if (residual) targets.push({ id: String(index), orderItemId: null, amountMinor: residual });
    }
    let plan;
    try {
      plan = allocateProducts(input.totalCost, currencyCode, items, targets);
    } catch {
      return { ok: false, error: "INITIAL_PAYMENT_INVALID" };
    }
    const user = await tx.user.findUnique({ where: { id: userId }, select: { baseCurrencyCode: true } });
    const fx = resolveFxPair(currencyCode, input.exchangeRate ?? null, user?.baseCurrencyCode ?? null);
    const batchId = submittedBatchId ?? newId();
    await tx.purchasedProduct.createMany({
      data: items.map((item, index) => ({
        ...item,
        userId,
        storeId,
        batchId,
        currencyCode,
        ...fx,
        purchaseDate: input.orderDate,
        expectedDeliveryFrom: input.expectedDeliveryFrom,
        expectedDeliveryTo: input.expectedDeliveryTo,
        note: input.note,
        lineTotal: plan.totals[index],
        // A gift costs exactly nothing, however the rest of the purchase or its deposit was split.
        isEstimated:
          !(item.unitPrice === 0 && plan.totals[index] === 0) &&
          (item.unitPrice === null ||
            item.unitPrice * item.quantity !== plan.totals[index] ||
            input.pricesApproximate === true ||
            (items.length > 1 && targets.some((a) => !a.orderItemId))),
      })),
    });
    const paymentIds: string[] = [];
    for (const [index, { amount, paymentDate }] of payments.entries()) {
      const lines = plan.destinations
        .filter((d) => d.allocationId === String(index))
        .map(({ purchasedProductId, amountMinor }) => ({ purchasedProductId, amountMinor }));
      const payment = await recordPayment(tx, { userId, storeId, currencyCode, amount, paymentDate, ...fx }, lines);
      paymentIds.push(payment.id);
    }
    const created = await creditOrderCreation(tx, { userId, orderId: batchId, storeId, store });
    const eligible = isStoreCreditEligible(store);
    const paid = payments.length
      ? await creditOrderPayment(tx, { userId, storeId, orderIds: [batchId], storeCreditEligible: eligible })
      : 0;
    if (created === null || paid === null) throw new Error("Intake progression failed");
    const deferredOrderPoints =
      !payments.length && eligible
        ? await previewDeferredOrderPoints(tx, {
            userId,
            storeId,
            orderId: batchId,
            occurredOn: await resolveProgressionOccurredOn(userId, new Date(), tx),
          })
        : null;
    const receipt = { batchId, productIds: items.map((i) => i.id), paymentIds, humanReadableId: items[0].name };
    if (imageIntakeUsageId)
      await tx.imageIntakeUsage.update({
        where: { id: imageIntakeUsageId, userId },
        data: { productConfirmation: receipt },
        select: { id: true },
      });
    return { ok: true, ...receipt, credited: created + paid, deferredOrderPoints, replayed: false };
  });
  if (!outcome.ok) return outcome;
  const { credited, deferredOrderPoints, ...receipt } = outcome;
  return {
    ...receipt,
    orderId: receipt.productIds[0],
    progression: receipt.replayed
      ? null
      : await settleProgression(userId, credited, { fromPhoto: !!imageIntakeUsageId }, { deferredOrderPoints }),
  };
}

export async function editOrder(orderId: string, userId: string, input: OrderEditInput): Promise<EditOrderResult> {
  return runSerializableTransaction<EditOrderResult>(async (tx) => {
    const [p] = await readProducts(userId, { id: orderId }, tx);
    if (!p) return { ok: false, error: "ORDER_NOT_FOUND" };
    if (p.cancelledAt || p.delivery) return { ok: false, error: "ORDER_NOT_EDITABLE" };
    const item = input.items?.[0];
    if (input.items && (input.items.length !== 1 || (item?.id && item.id !== p.id)))
      return { ok: false, error: "ORDER_NOT_EDITABLE" };
    const unitPrice = item ? (item.unitPrice ?? null) : p.unitPrice;
    if (p.unitPrice !== null && unitPrice === null) return { ok: false, error: "UNIT_PRICE_REQUIRED" };
    const quantity = item?.quantity ?? p.quantity;
    const storeId = input.storeId ?? p.storeId,
      currencyCode = input.currencyCode ?? p.currencyCode,
      lineTotal = input.totalCost ?? defaultEditedTotal(p, unitPrice, quantity),
      purchaseDate = input.orderDate ?? p.purchaseDate;
    if (p.paid && storeId !== p.storeId) return { ok: false, error: "STORE_CHANGE_BLOCKED" };
    if (p.paid && currencyCode !== p.currencyCode) return { ok: false, error: "CURRENCY_CHANGE_BLOCKED" };
    if (p.paid > lineTotal) return { ok: false, error: "TOTAL_BELOW_PAID" };
    // The form posts every field even on a rename. A total-only patch is an explicit confirmation.
    const confirmsPricing =
      lineTotal !== p.lineTotal ||
      (unitPrice !== null && unitPrice !== p.unitPrice) ||
      ((!item || input.totalConfirmed) && input.totalCost !== undefined);
    const step = resolveSplitStep(currencyCode);
    const from = input.expectedDeliveryFrom === undefined ? p.expectedDeliveryFrom : input.expectedDeliveryFrom;
    const to = input.expectedDeliveryTo === undefined ? p.expectedDeliveryTo : input.expectedDeliveryTo;
    if (
      (from && to && from > to) ||
      p.allocations.some((a) => a.payment.paymentDate < purchaseDate) ||
      !Number.isSafeInteger(lineTotal) ||
      lineTotal > MAX_TOTAL_COST ||
      lineTotal % step ||
      (unitPrice ?? 0) % step
    )
      return { ok: false, error: "ORDER_NOT_EDITABLE" };
    if (
      storeId !== p.storeId &&
      !(await tx.store.findFirst({
        where: { id: storeId, ...storeVisibleToViewerFilter(userId) },
        select: { id: true },
      }))
    )
      return { ok: false, error: "STORE_NOT_FOUND" };
    if (item?.productTypeKey && (await findInvalidProductTypeKey(tx, [item.productTypeKey])))
      return { ok: false, error: "INVALID_PRODUCT_TYPE" };
    const fx =
      input.exchangeRate !== undefined || currencyCode !== p.currencyCode
        ? resolveFxPair(
            currencyCode,
            input.exchangeRate ?? null,
            (await tx.user.findUnique({ where: { id: userId }, select: { baseCurrencyCode: true } }))
              ?.baseCurrencyCode ?? null,
          )
        : {};
    await tx.purchasedProduct.update({
      where: { id: p.id, userId },
      data: {
        storeId,
        currencyCode,
        lineTotal,
        purchaseDate,
        expectedDeliveryFrom: from,
        expectedDeliveryTo: to,
        note: input.note,
        ...fx,
        name: item?.name,
        quantity: item?.quantity,
        unitPrice,
        productTypeKey: item?.productTypeKey,
        isEstimated: confirmsPricing ? false : p.isEstimated,
      },
    });
    return { ok: true };
  });
}
export async function cancelOrder(
  orderId: string,
  userId: string,
  cancellationReason: string | null = null,
  paymentsChoice: CancelPaymentsChoice = "lost",
  confirmedPaidMinor?: number,
): Promise<CancelOrderResult> {
  return runSerializableTransaction<CancelOrderResult>(async (tx) => {
    const [p] = await readProducts(userId, { id: orderId, cancelledAt: null }, tx);
    if (!p) return { ok: false, error: "ORDER_NOT_FOUND" };
    if (p.delivery) return { ok: false, error: "HAS_LIVE_DELIVERY_LINKS" };
    if (confirmedPaidMinor !== p.paid) return { ok: false, error: "PAYMENT_CONFIRMATION_REQUIRED" };
    if (p.allocations.some((a) => a.payment.settledByDeliveryId)) return { ok: false, error: "ITEM_HAS_ALLOCATION" };
    if (paymentsChoice === "credit") await releaseAllocations(tx, p);
    await tx.purchasedProduct.update({
      where: { id: p.id, userId },
      data: {
        cancelledAt: new Date(),
        cancellationReason,
        cancellationDisposition: p.paid ? (paymentsChoice === "lost" ? "LOST" : "CREDIT") : null,
      },
    });
    return { ok: true };
  });
}
export async function reactivateOrder(orderId: string, userId: string): Promise<ReactivateOrderResult> {
  const result = await prisma.purchasedProduct.updateMany({
    where: { id: orderId, userId, cancelledAt: { not: null } },
    data: { cancelledAt: null, cancellationReason: null, cancellationDisposition: null },
  });
  return result.count ? { ok: true } : { ok: false, error: "ORDER_NOT_CANCELLED" };
}
export async function applyOrderExchangeRates(
  userId: string,
  baseCurrencyCode: string | null,
  updates: Array<{ orderId: string; exchangeRate: number }>,
): Promise<number> {
  const rateByOrderId = new Map<string, number>();
  for (const update of updates) {
    rateByOrderId.set(update.orderId, update.exchangeRate);
  }
  if (rateByOrderId.size === 0) return 0;

  const orderIdsByRate = new Map<number, string[]>();
  for (const [orderId, exchangeRate] of rateByOrderId) {
    const grouped = orderIdsByRate.get(exchangeRate);
    if (grouped) grouped.push(orderId);
    else orderIdsByRate.set(exchangeRate, [orderId]);
  }

  const results = await prisma.$transaction(
    [...orderIdsByRate].map(([exchangeRate, orderIds]) =>
      prisma.purchasedProduct.updateMany({
        where: {
          id: { in: orderIds },
          userId,
          ...(baseCurrencyCode !== null ? { currencyCode: { not: baseCurrencyCode } } : {}),
        },
        data: {
          exchangeRate,
          exchangeRateBaseCode: resolveExchangeRateBaseCode(exchangeRate, baseCurrencyCode),
        },
      }),
    ),
  );

  return results.reduce((sum, result) => sum + result.count, 0);
}

type SetItemDeliveryStateResult =
  | { ok: true; deliveryState: OrderItemDeliveryState }
  | { ok: false; error: "ITEM_NOT_FOUND" | "ITEM_HAS_LIVE_DELIVERY" | "ORDER_CANCELLED" };

export async function setOrderItemArrivedAtStore(
  itemId: string,
  userId: string,
  arrived: boolean,
): Promise<SetItemDeliveryStateResult> {
  return runSerializableTransaction<SetItemDeliveryStateResult>(async (tx) => {
    const [p] = await readProducts(userId, { id: itemId }, tx);
    if (!p) return { ok: false, error: "ITEM_NOT_FOUND" };
    if (p.cancelledAt) return { ok: false, error: "ORDER_CANCELLED" };
    if (p.delivery) return { ok: false, error: "ITEM_HAS_LIVE_DELIVERY" };
    await tx.purchasedProduct.update({ where: { id: itemId, userId }, data: { readyAtStore: arrived } });
    return { ok: true, deliveryState: arrived ? "ARRIVED_AT_STORE" : "NONE" };
  });
}
type SaveOrderNoteResult =
  { ok: true; note: string | null; updatedAt: Date; changed: boolean } | { ok: false; error: "ORDER_NOT_FOUND" };

export async function saveOrderNote(
  orderId: string,
  userId: string,
  rawNote: string | null,
): Promise<SaveOrderNoteResult> {
  return prisma.$transaction(async (tx) => {
    const order = await tx.purchasedProduct.findFirst({
      where: { id: orderId, userId },
      select: { note: true, updatedAt: true },
    });

    if (!order) return { ok: false, error: "ORDER_NOT_FOUND" };

    const newTrimmed = rawNote?.trim() ?? "";
    const oldTrimmed = order.note?.trim() ?? "";

    if (newTrimmed === oldTrimmed) {
      return { ok: true, note: order.note, updatedAt: order.updatedAt, changed: false };
    }

    const persistedNote = newTrimmed.length > 0 ? newTrimmed : null;

    const updatedOrder = await tx.purchasedProduct.update({
      where: { id: orderId, userId },
      data: { note: persistedNote },
      select: { updatedAt: true },
    });

    return { ok: true, note: persistedNote, updatedAt: updatedOrder.updatedAt, changed: true };
  });
}

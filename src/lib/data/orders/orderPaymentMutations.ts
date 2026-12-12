import { resolveSplitStep } from "@/lib/orders/splitPaymentAmount";
import { prisma } from "@/lib/prisma";
import { calculatePaymentSummary, type PaymentSummary } from "@/lib/orders/paymentSummary";
import { paymentRecords } from "./orderPaymentAllocations";
import { readProducts } from "./productQueries";
import { releaseAllocations } from "./storePaymentMutations";
import type { OrderPaymentRecord } from "./orderPaymentAllocations";
import { runSerializableTransaction } from "../serializableTransaction";
import { createStorePayment, type CreateStorePaymentError } from "./storePaymentMutations";

type PaymentMutationSuccess = PaymentSummary & {
  payments: OrderPaymentRecord[];
};

export type OrderPaymentAllocationInput = {
  orderItemId: string;
  amountMinor: number;
};

type AddPaymentParams = {
  orderId: string;
  userId: string;
  amount: number;
  paymentDate: Date;

  allocations?: OrderPaymentAllocationInput[];
};

type DeletePaymentParams = {
  paymentId: string;
  orderId: string;
  userId: string;
};

export type AddOrderPaymentError =
  | "ORDER_NOT_FOUND"
  | "EXCEEDS_BALANCE"
  | "DATE_BEFORE_ORDER"
  | "AMOUNT_FRACTIONAL_SUBUNITS"
  | "AMOUNT_INVALID"
  | "ORDER_CANCELLED"
  | "STORE_DEBT_EXCEEDED"
  | "ALLOCATION_SUM_EXCEEDS_PAYMENT"
  | "ALLOCATION_AMOUNT_INVALID"
  | "EXCEEDS_ITEM_BASE"
  | "ITEM_ORDER_MISMATCH";

type AddPaymentResult =
  | ({ ok: true; paymentId: string } & PaymentMutationSuccess)
  | {
      ok: false;
      error: AddOrderPaymentError;

      orderItemId?: string;
    };

type DeletePaymentResult =
  ({ ok: true; deletedPayment: boolean } & PaymentMutationSuccess) | { ok: false; error: "NOT_FOUND" };

function mapStorePaymentError(error: CreateStorePaymentError): AddOrderPaymentError {
  switch (error) {
    case "AMOUNT_INVALID":
      return "AMOUNT_INVALID";
    case "AMOUNT_FRACTIONAL_SUBUNITS":
      return "AMOUNT_FRACTIONAL_SUBUNITS";
    case "DATE_BEFORE_ORDER":
      return "DATE_BEFORE_ORDER";
    case "ORDER_CANCELLED":
      return "ORDER_CANCELLED";
    case "STORE_DEBT_EXCEEDED":
      return "STORE_DEBT_EXCEEDED";
    case "ALLOCATION_SUM_EXCEEDS_PAYMENT":
      return "ALLOCATION_SUM_EXCEEDS_PAYMENT";

    case "ALLOCATION_SUM_BELOW_PAYMENT":
      return "ALLOCATION_SUM_EXCEEDS_PAYMENT";
    case "ALLOCATION_AMOUNT_INVALID":
      return "ALLOCATION_AMOUNT_INVALID";
    case "EXCEEDS_ITEM_BASE":
      return "EXCEEDS_ITEM_BASE";
    case "ITEM_ORDER_MISMATCH":
      return "ITEM_ORDER_MISMATCH";
    case "EXCEEDS_BALANCE":
      return "EXCEEDS_BALANCE";
    case "STORE_NOT_FOUND":
    case "CURRENCY_REQUIRED":
    case "CURRENCY_MISMATCH":
    case "STORE_MISMATCH":
    case "ORDER_NOT_FOUND":
    case "SETTLES_TARGET_UNSUPPORTED":
      return "ORDER_NOT_FOUND";
  }
}

export async function addOrderPayment({
  orderId,
  userId,
  amount,
  paymentDate,
  allocations = [],
}: AddPaymentParams): Promise<AddPaymentResult> {
  const order = await prisma.purchasedProduct.findFirst({
    where: { id: orderId, userId },
    select: {
      storeId: true,
      currencyCode: true,
      exchangeRate: true,
      exchangeRateBaseCode: true,
      id: true,
    },
  });

  if (!order) {
    return { ok: false, error: "ORDER_NOT_FOUND" };
  }

  // The inline form now refers to a single product, including any undeclared remainder.
  for (const line of allocations) {
    if (line.orderItemId !== order.id)
      return { ok: false, error: "ITEM_ORDER_MISMATCH", orderItemId: line.orderItemId };
    if (
      !Number.isSafeInteger(line.amountMinor) ||
      line.amountMinor <= 0 ||
      line.amountMinor % resolveSplitStep(order.currencyCode)
    )
      return { ok: false, error: "ALLOCATION_AMOUNT_INVALID", orderItemId: line.orderItemId };
  }
  if (allocations.reduce((sum, line) => sum + line.amountMinor, 0) > amount)
    return { ok: false, error: "ALLOCATION_SUM_EXCEEDS_PAYMENT" };

  const result = await createStorePayment({
    userId,
    storeId: order.storeId,
    amount,
    paymentDate,
    currencyCode: order.currencyCode,

    exchangeRate: order.exchangeRate ? Number(order.exchangeRate) : null,
    exchangeRateBaseCode: order.exchangeRateBaseCode,
    productIds: [orderId],
  });

  if (!result.ok) {
    return { ok: false, error: mapStorePaymentError(result.error), orderItemId: result.orderItemId };
  }

  const snapshot = result.affectedOrders.find((candidate) => candidate.orderId === orderId);
  if (!snapshot) {
    return { ok: false, error: "ORDER_NOT_FOUND" };
  }

  const summary = calculatePaymentSummary(snapshot.totalCost, snapshot.payments);
  return { ok: true, paymentId: result.paymentId, ...summary, payments: snapshot.payments };
}

export async function deleteOrderPayment({
  paymentId,
  orderId,
  userId,
}: DeletePaymentParams): Promise<DeletePaymentResult> {
  return runSerializableTransaction<DeletePaymentResult>(async (tx) => {
    const [p] = await readProducts(userId, { id: orderId }, tx);
    const claim = p?.allocations.find((a) => a.payment.id === paymentId);
    if (!claim || claim.payment.settledByDeliveryId) return { ok: false, error: "NOT_FOUND" };
    const payments = paymentRecords(p).filter((a) => a.paymentId !== paymentId);
    const shared = paymentRecords(p).find((a) => a.paymentId === paymentId)?.isShared;
    if (shared) await releaseAllocations(tx, p, paymentId);
    else await tx.storePayment.delete({ where: { id: paymentId, userId } });
    return { ok: true, deletedPayment: !shared, ...calculatePaymentSummary(p.lineTotal, payments), payments };
  });
}

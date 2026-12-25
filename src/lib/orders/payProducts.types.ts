import type { z } from "zod";
import type { ProgressionDelta } from "@/lib/data/progression/accrual";
import type { ItemDeliveryState } from "./orderState";
import type { paymentReceiptSchema, payProductsSchema } from "./payProductsValidation";

export type PayableProduct = {
  id: string;
  name: string;
  quantity: number;
  currencyCode: string;
  lineTotalMinor: number | null;
  paidMinor: number;
  balanceMinor: number;
  isEstimated: boolean;
  canEditPrice: boolean;
  isReceived: boolean;
  deliveryState: ItemDeliveryState;
  purchaseDate: Date;
  expectedDeliveryFrom: Date | null;
  expectedDeliveryTo: Date | null;
};

export type PayableStore = {
  store: { id: string; name: string };
  today: string;
  currencies: { currencyCode: string; owedMinor: number; unassignedMinor: number }[];
  products: PayableProduct[];
};

/** A failed read is told apart from `store: null`, which means there is nothing of the collector's there. */
export type PayableProductsResult =
  { ok: true; store: PayableStore | null } | { ok: false; error: "unauthorized" | "server_error" };

/** The account the screen belongs to, so a list behind it is never completed with another's products. */
export type PayableProductsRequest = { storeId: string; userId: string };

export type PayProductsInput = z.infer<typeof payProductsSchema>;
/**
 * The account the screen was opened with travels in every request. The session can change underneath
 * an open tab, and an answer about somebody else's account would read as proof about this one.
 */
export type PayProductsRequest = PayProductsInput & { userId: string };
export type PaymentAttemptRequest = { key: string; userId: string };
export type PaymentReceipt = z.infer<typeof paymentReceiptSchema>;
export type PayConflictReason =
  | "NOT_FOUND"
  | "CANCELLED"
  | "CURRENCY_CHANGED"
  | "ALREADY_PAID"
  | "BALANCE_CHANGED"
  | "DATE_BEFORE_PURCHASE"
  | "AMOUNT_INVALID";
export type PayProductsResult =
  | { ok: true; receipt: PaymentReceipt; replayed: boolean; progression: ProgressionDelta | null }
  | { ok: false; error: "CONFLICT"; conflicts: { productId: string; reason: PayConflictReason }[] }
  | {
      ok: false;
      error: "KEY_CLOSED" | "KEY_REUSED" | "DATE_IN_FUTURE" | "validation" | "unauthorized" | "server_error";
    };

/**
 * What the server knows about an attempt. `closed` is final: that key can never record a payment.
 * `progression` appears only when the payment's own response was lost, and is handed over only once.
 */
export type PaymentAttemptState =
  { status: "recorded"; receipt: PaymentReceipt; progression?: ProgressionDelta } | { status: "closed" };
/** `unverified`: the session is missing or belongs to another account. Nothing was checked or written. */
export type PaymentAttemptResult = PaymentAttemptState | { status: "unverified" };
export type UndoPaymentResult = { ok: true } | { ok: false; error: "CHANGED" | "NOT_FOUND" | "unauthorized" };

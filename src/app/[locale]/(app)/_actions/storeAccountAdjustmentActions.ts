"use server";
import type { StoreReconciliationPreview } from "@/lib/data/orders/storeAccountAdjustmentQueries";
export type CreateStoreAccountAdjustmentError =
  | "NOT_FOUND"
  | "CURRENCY_INVALID"
  | "REASON_REQUIRED"
  | "NO_ADJUSTMENT_NEEDED"
  | "DUPLICATE_ORDER_LINE"
  | "AMOUNT_INVALID"
  | "STORE_HAS_UNASSIGNED_MONEY"
  | "ORDER_CANCELLED"
  | "ADJUSTMENT_EXCEEDS_ORDER_BALANCE";

export type GetStoreReconciliationPreviewActionResult =
  | { ok: true; preview: StoreReconciliationPreview }
  | { ok: false; error: "unauthorized" | "validation" | "server_error" };

export async function getStoreReconciliationPreviewAction(
  _storeId: string,
  _currencyCode: string,
): Promise<GetStoreReconciliationPreviewActionResult> {
  return { ok: false, error: "validation" };
}

export type CreateStoreAccountAdjustmentActionInput = {
  storeId: string;
  currencyCode: string;
  reason: string;
  lines: { orderId: string; amountMinor: number }[];
};

export type CreateStoreAccountAdjustmentActionResult =
  | { ok: true; adjustmentId: string }
  | {
      ok: false;
      error: CreateStoreAccountAdjustmentError | "unauthorized" | "validation" | "server_error";
      orderId?: string;
    };

export async function createStoreAccountAdjustmentAction(
  _input: CreateStoreAccountAdjustmentActionInput,
): Promise<CreateStoreAccountAdjustmentActionResult> {
  return { ok: false, error: "validation" };
}

export type DeleteStoreAccountAdjustmentActionResult =
  { ok: true } | { ok: false; error: "NOT_FOUND" | "unauthorized" | "validation" | "server_error" };

export async function deleteStoreAccountAdjustmentAction(
  _adjustmentId: string,
): Promise<DeleteStoreAccountAdjustmentActionResult> {
  return { ok: false, error: "validation" };
}

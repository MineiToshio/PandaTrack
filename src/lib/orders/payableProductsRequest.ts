import type { PayableProductsRequest, PayableProductsResult } from "./payProducts.types";
import { payableProductsResultSchema } from "./payProductsValidation";

/** The account the screen was opened with. A header, because addresses end up in logs. */
export const EXPECTED_ACCOUNT_HEADER = "x-expected-account";

/**
 * Reads what can be paid in a store. A plain request instead of a Server Action: the router runs
 * those one at a time, so a slow read would hold the payment back, and they cannot be aborted.
 */
export async function readPayableProducts(
  { storeId, userId }: PayableProductsRequest,
  signal: AbortSignal,
): Promise<PayableProductsResult> {
  const response = await fetch(`/api/stores/${encodeURIComponent(storeId)}/payable-products`, {
    headers: { [EXPECTED_ACCOUNT_HEADER]: userId },
    cache: "no-store",
    redirect: "manual",
    signal,
  });
  // The endpoint never redirects. Whoever does is asking to sign in, and that page is not an answer.
  if (response.type === "opaqueredirect" || response.status === 401) return { ok: false, error: "unauthorized" };
  const result = payableProductsResultSchema.parse(await response.json());
  // A list only counts as such when the answer says so throughout, and only for the store asked for.
  if (result.ok !== response.ok) throw new Error(`Payable products answered ${response.status} with ok: ${result.ok}`);
  if (result.ok && result.store && result.store.store.id !== storeId)
    throw new Error("Payable products answered for another store");
  return result;
}

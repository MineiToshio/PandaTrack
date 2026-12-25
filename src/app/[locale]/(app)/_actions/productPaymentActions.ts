"use server";

import * as Sentry from "@sentry/nextjs";
import { getSession } from "@/lib/auth/auth-server";
import { revalidateCollectionSurfaces } from "@/lib/cache/revalidateCollectionSurfaces";
import { POSTHOG_EVENTS } from "@/lib/constants";
import { trackPaymentEvent } from "@/lib/data/orders/paymentAnalytics";
import { payProducts, resolvePaymentAttempt, undoPayment } from "@/lib/data/orders/productPaymentMutations";
import { getPayableProducts } from "@/lib/data/orders/productPaymentQueries";
import { afterPaymentCommit } from "@/lib/data/orders/storePaymentMutations";
import type {
  PayableProductsRequest,
  PayableProductsResult,
  PaymentAttemptRequest,
  PaymentAttemptResult,
  PayProductsRequest,
  PayProductsResult,
  UndoPaymentResult,
} from "@/lib/orders/payProducts.types";
import { paymentAttemptKeySchema, paymentStoreIdSchema, payProductsSchema } from "@/lib/orders/payProductsValidation";

const events = POSTHOG_EVENTS.STORE;

/** The signed-in account, only when it is the one the request was made for. */
async function getExpectedUserId(expected: unknown): Promise<string | null> {
  const userId = (await getSession())?.user?.id;
  return userId && userId === expected ? userId : null;
}

export async function getPayableProductsAction(request: PayableProductsRequest): Promise<PayableProductsResult> {
  try {
    const userId = await getExpectedUserId(request.userId);
    if (!userId) return { ok: false, error: "unauthorized" };
    return { ok: true, store: await getPayableProducts(userId, paymentStoreIdSchema.parse(request.storeId)) };
  } catch (error) {
    Sentry.captureException(error, { tags: { feature: "product_payment", action: "read" } });
    return { ok: false, error: "server_error" };
  }
}

export async function payProductsAction({
  userId: expected,
  ...input
}: PayProductsRequest): Promise<PayProductsResult> {
  const userId = await getExpectedUserId(expected);
  if (!userId) return { ok: false, error: "unauthorized" };
  const parsed = payProductsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };

  let result: PayProductsResult;
  try {
    result = await payProducts(userId, parsed.data);
  } catch (error) {
    Sentry.captureException(error, { tags: { feature: "product_payment", action: "pay" } });
    return { ok: false, error: "server_error" };
  }
  if (result.ok && !result.replayed) {
    await afterPaymentCommit("revalidate", revalidateCollectionSurfaces);
    await trackPaymentEvent(userId, events.PAYMENT_REGISTERED, { allocations_count: result.receipt.lines.length });
  }
  return result;
}

/**
 * Settles what happened to a payment whose response never arrived.
 *
 * Resolving closes an unknown key for good, so it only runs for the account that created the key.
 * Any other session would find nothing there and report a saved payment as missing.
 */
export async function resolvePaymentAttemptAction(request: PaymentAttemptRequest): Promise<PaymentAttemptResult> {
  const userId = await getExpectedUserId(request.userId);
  const parsed = paymentAttemptKeySchema.safeParse(request.key);
  if (!userId || !parsed.success) return { status: "unverified" };
  const result = await resolvePaymentAttempt(userId, parsed.data);
  await trackPaymentEvent(userId, events.PAYMENT_ATTEMPT_RESOLVED, { status: result.status });
  return result;
}

export async function undoPaymentAction(request: PaymentAttemptRequest): Promise<UndoPaymentResult> {
  const userId = await getExpectedUserId(request.userId);
  if (!userId) return { ok: false, error: "unauthorized" };
  const parsed = paymentAttemptKeySchema.safeParse(request.key);
  if (!parsed.success) return { ok: false, error: "NOT_FOUND" };
  const result = await undoPayment(userId, parsed.data);
  if (result.ok) {
    await afterPaymentCommit("revalidate", revalidateCollectionSurfaces);
    await trackPaymentEvent(userId, events.PAYMENT_UNDONE);
  }
  return result;
}

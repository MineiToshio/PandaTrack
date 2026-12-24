"use server";

import * as Sentry from "@sentry/nextjs";
import { getSession } from "@/lib/auth/auth-server";
import { POSTHOG_EVENTS } from "@/lib/constants";
import { trackPaymentEvent } from "@/lib/data/orders/paymentAnalytics";
import { afterPaymentCommit, applyProductCredit, deleteStorePayment } from "@/lib/data/orders/storePaymentMutations";
import { getStorePaymentsForStore, type StorePaymentListRow } from "@/lib/data/orders/storePaymentQueries";
import { applyProductCreditSchema } from "@/lib/orders/payProductsValidation";
import { storePaymentDeleteSchema } from "@/lib/orders/orderValidation";
import { revalidateCollectionSurfaces } from "@/lib/cache/revalidateCollectionSurfaces";

export type ListAllStorePaymentsResult =
  { ok: true; payments: StorePaymentListRow[] } | { ok: false; error: "unauthorized" | "server_error" };

/**
 * The store's payments with no row cap, for the "Ver los N pagos" control of the store detail card.
 *
 * A read, so nothing is revalidated. The cap stays on the page's own render because most stores
 * have a single payment and the heaviest one in the collection has 102 (~43 KB with its allocation
 * lines): worth fetching on an explicit click, not worth carrying on every visit. The store is
 * scoped by the session's own `userId`, never one supplied by the caller.
 */
export async function listAllStorePaymentsAction(storeId: string): Promise<ListAllStorePaymentsResult> {
  const session = await getSession();
  if (!session?.user?.id) return { ok: false, error: "unauthorized" };

  try {
    const result = await getStorePaymentsForStore(session.user.id, storeId, { limit: null });
    return { ok: true, payments: result.payments };
  } catch (error) {
    Sentry.withScope((scope) => {
      scope.setTag("feature", "store_payment");
      scope.setContext("storePayment", { storeId });
      Sentry.captureException(error);
    });
    return { ok: false, error: "server_error" };
  }
}

export async function applyProductCreditAction(input: unknown) {
  const session = await getSession();
  const parsed = applyProductCreditSchema.safeParse(input);
  if (!session?.user?.id || !parsed.success) return { ok: false } as const;
  const userId = session.user.id;
  const { storeId, productId, currencyCode, amount } = parsed.data;
  try {
    const result = await applyProductCredit(userId, storeId, productId, currencyCode, amount);
    if (result.ok) {
      await afterPaymentCommit("revalidate", revalidateCollectionSurfaces);
      await trackPaymentEvent(userId, POSTHOG_EVENTS.STORE.UNASSIGNED_APPLIED);
    }
    return result;
  } catch (error) {
    Sentry.captureException(error);
    return { ok: false } as const;
  }
}

export type DeleteStorePaymentActionResult =
  | { ok: true; affectedOrderIds: string[] }
  | { ok: false; error: "NOT_FOUND" | "unauthorized" | "validation" | "server_error" };

/** Deleting a transfer removes every product assignment funded by that transfer. */
export async function deleteStorePaymentAction(paymentId: string): Promise<DeleteStorePaymentActionResult> {
  const session = await getSession();
  if (!session?.user?.id) return { ok: false, error: "unauthorized" };
  const userId = session.user.id;

  const parsed = storePaymentDeleteSchema.safeParse({ paymentId });
  if (!parsed.success) return { ok: false, error: "validation" };

  try {
    const result = await deleteStorePayment(parsed.data.paymentId, userId);
    if (!result.ok) return result;

    await afterPaymentCommit("revalidate", revalidateCollectionSurfaces);
    await trackPaymentEvent(userId, POSTHOG_EVENTS.STORE.PAYMENT_DELETED, {
      affected_orders_count: result.affectedOrderIds.length,
    });
    return result;
  } catch (error) {
    Sentry.withScope((scope) => {
      scope.setTag("feature", "store_payment");
      scope.setContext("storePayment", { paymentId });
      Sentry.captureException(error);
    });
    return { ok: false, error: "server_error" };
  }
}

"use server";

import * as Sentry from "@sentry/nextjs";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/auth-server";
import { getPostHogClient } from "@/lib/analytics/posthog-server";
import { POSTHOG_EVENTS, ROUTES } from "@/lib/constants";
import { cancelOrder, deleteOrder, reactivateOrder } from "@/lib/data/orders/orderMutations";
import {
  MAX_CANCELLATION_REASON_LENGTH,
  orderCancelSchema,
  orderDeleteSchema,
  orderReactivateSchema,
} from "@/lib/orders/orderValidation";
import { isLocale } from "@/types/locale";
import { revalidateCollectionSurfaces } from "@/lib/cache/revalidateCollectionSurfaces";

export type OrderLifecycleResult = { ok: true } | { ok: false; error: string };

/**
 * `paymentsChoice` accepts both the store-level vocabulary (`lost` / `credit`) and the per-order
 * one the current cancel dialog still sends (`keep` / `remove`); the schema normalizes them.
 */
export async function cancelOrderAction(
  orderId: string,
  cancellationReason: string | null = null,
  paymentsChoice: "lost" | "credit" | "keep" | "remove" = "lost",
  confirmedPaidMinor?: number,
): Promise<OrderLifecycleResult> {
  const session = await getSession();
  if (!session?.user?.id) return { ok: false, error: "unauthorized" };
  const userId = session.user.id;

  const parsed = orderCancelSchema.safeParse({ orderId, paymentsChoice, confirmedPaidMinor });
  if (!parsed.success) return { ok: false, error: "validation" };

  const reason = cancellationReason?.trim() ? cancellationReason.trim().slice(0, MAX_CANCELLATION_REASON_LENGTH) : null;

  try {
    const result = await cancelOrder(
      orderId,
      userId,
      reason,
      parsed.data.paymentsChoice,
      parsed.data.confirmedPaidMinor,
    );
    if (!result.ok) return { ok: false, error: result.error };

    // Any cached copy of a list or the dashboard is now wrong; see the helper for why

    // `router.refresh()` on the client is not enough.

    revalidateCollectionSurfaces();

    const posthog = getPostHogClient();
    posthog.capture({
      distinctId: userId,
      event: POSTHOG_EVENTS.ORDER.CANCELLED,
      properties: { orderId, hasReason: reason !== null, paymentsChoice: parsed.data.paymentsChoice },
    });
    await posthog.shutdown();

    return { ok: true };
  } catch (err) {
    Sentry.captureException(err);
    return { ok: false, error: "server_error" };
  }
}

export async function deleteOrderAction(orderId: string, locale: string): Promise<OrderLifecycleResult> {
  const session = await getSession();
  if (!session?.user?.id) return { ok: false, error: "unauthorized" };
  const userId = session.user.id;

  const parsed = orderDeleteSchema.safeParse({ orderId });
  if (!parsed.success) return { ok: false, error: "validation" };

  // Never let an unsupported locale reach redirect(); it is interpolated into the URL.
  if (!isLocale(locale)) return { ok: false, error: "validation" };

  try {
    const result = await deleteOrder(orderId, userId);
    if (!result.ok) return { ok: false, error: result.error };

    // Any cached copy of a list or the dashboard is now wrong; see the helper for why

    // `router.refresh()` on the client is not enough.

    revalidateCollectionSurfaces();

    const posthog = getPostHogClient();
    posthog.capture({ distinctId: userId, event: POSTHOG_EVENTS.ORDER.DELETED, properties: { orderId } });
    await posthog.shutdown();

    redirect(`/${locale}${ROUTES.orders}`);
  } catch (err) {
    if (err instanceof Error && err.message === "NEXT_REDIRECT") throw err;
    Sentry.captureException(err);
    return { ok: false, error: "server_error" };
  }
}

export async function reactivateOrderAction(orderId: string): Promise<OrderLifecycleResult> {
  const session = await getSession();
  if (!session?.user?.id) return { ok: false, error: "unauthorized" };
  const userId = session.user.id;

  const parsed = orderReactivateSchema.safeParse({ orderId });
  if (!parsed.success) return { ok: false, error: "validation" };

  try {
    const result = await reactivateOrder(orderId, userId);
    if (!result.ok) return { ok: false, error: result.error };

    // Any cached copy of a list or the dashboard is now wrong; see the helper for why

    // `router.refresh()` on the client is not enough.

    revalidateCollectionSurfaces();

    const posthog = getPostHogClient();
    posthog.capture({ distinctId: userId, event: POSTHOG_EVENTS.ORDER.REACTIVATED, properties: { orderId } });
    await posthog.shutdown();

    return { ok: true };
  } catch (err) {
    Sentry.captureException(err);
    return { ok: false, error: "server_error" };
  }
}

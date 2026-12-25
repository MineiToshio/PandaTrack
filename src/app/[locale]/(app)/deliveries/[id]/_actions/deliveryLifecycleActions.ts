"use server";

import * as Sentry from "@sentry/nextjs";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/auth-server";
import { getPostHogClient } from "@/lib/analytics/posthog-server";
import { POSTHOG_EVENTS, ROUTES } from "@/lib/constants";
import {
  cancelDelivery,
  deleteDelivery,
  markDeliveryDelivered,
  reopenDelivery,
  undoArrival,
  type RevertedStorePaymentSnapshot,
  type SurvivingConsumedAllocationSnapshot,
} from "@/lib/data/deliveries/deliveryMutations";

import type { ProgressionDelta } from "@/lib/data/progression/accrual";
import {
  deliveryCancelSchema,
  deliveryDeleteSchema,
  deliveryMarkDeliveredSchema,
  deliveryReopenSchema,
} from "@/lib/deliveries/deliveryValidation";
import { isLocale } from "@/types/locale";
import { revalidateCollectionSurfaces } from "@/lib/cache/revalidateCollectionSurfaces";

import type { SettlementMoneyOutcome } from "../../../_actions/settlementActionHelpers";

export type DeliveryLifecycleActionResult = { ok: true } | { ok: false; error: string };

export type MarkDeliveredActionResult =
  | {
      ok: true;
      moneyOutcomes: SettlementMoneyOutcome[];
      consumedUnassignedMinor: number;
      moneyTransactionPending: boolean;
      progression: ProgressionDelta | null;
    }
  | { ok: false; error: string };

export async function markDeliveredAction(
  deliveryId: string,
  receivedDate: Date,
  settleRemainder?: boolean,
): Promise<MarkDeliveredActionResult> {
  const session = await getSession();
  if (!session?.user?.id) return { ok: false, error: "unauthorized" };
  const userId = session.user.id;

  const parsed = deliveryMarkDeliveredSchema.safeParse({ deliveryId, receivedDate, settleRemainder });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "validation" };

  try {
    const result = await markDeliveryDelivered(parsed.data.deliveryId, userId, parsed.data.receivedDate, {
      settleRemainder: parsed.data.settleRemainder,
    });
    if (!result.ok) return { ok: false, error: result.error };

    // Any cached copy of a list or the dashboard is now wrong; see the helper for why

    // `router.refresh()` on the client is not enough.

    revalidateCollectionSurfaces();

    const consumedUnassignedMinor =
      new Set(result.moneyOutcomes.map((m) => m.currencyCode)).size > 1
        ? 0
        : result.moneyOutcomes.reduce((sum, m) => sum + (m.consumedMinor ?? 0), 0);
    const moneyTransactionPending = false;
    const posthog = getPostHogClient();
    posthog.capture({
      distinctId: userId,
      event: POSTHOG_EVENTS.DELIVERY.MARKED_DELIVERED,
      properties: {
        deliveryId,
        productCount: result.productCount,
        ...(consumedUnassignedMinor > 0 ? { consumed_unassigned_minor: consumedUnassignedMinor } : {}),
      },
    });
    await posthog.shutdown();

    return {
      ok: true,
      moneyOutcomes: result.moneyOutcomes,
      consumedUnassignedMinor,
      moneyTransactionPending,
      progression: result.progression,
    };
  } catch (err) {
    Sentry.captureException(err);
    return { ok: false, error: "server_error" };
  }
}

export type ReopenDeliveryActionResult =
  | {
      ok: true;
      revertedSettlements: {
        totalsByCurrency: Record<string, number>;
        consumedByCurrency: Record<string, number>;
        totalAmountMinor: number;
        payments: RevertedStorePaymentSnapshot[];
        survivingConsumedMinor: number;
        survivingConsumedAllocations: SurvivingConsumedAllocationSnapshot[];
      };
    }
  | { ok: false; error: string };

export async function reopenDeliveryAction(deliveryId: string): Promise<ReopenDeliveryActionResult> {
  return revertDeliveryAction(deliveryId, reopenDelivery);
}

/** The products go back to pending and the payment this arrival recorded is removed. */
export async function undoArrivalAction(deliveryId: string): Promise<ReopenDeliveryActionResult> {
  return revertDeliveryAction(deliveryId, undoArrival);
}

async function revertDeliveryAction(
  deliveryId: string,
  revert: typeof reopenDelivery | typeof undoArrival,
): Promise<ReopenDeliveryActionResult> {
  const session = await getSession();
  if (!session?.user?.id) return { ok: false, error: "unauthorized" };
  const userId = session.user.id;

  const parsed = deliveryReopenSchema.safeParse({ deliveryId });
  if (!parsed.success) return { ok: false, error: "validation" };

  try {
    const result = await revert(parsed.data.deliveryId, userId);
    if (!result.ok) return { ok: false, error: result.error };

    // Any cached copy of a list or the dashboard is now wrong; see the helper for why

    // `router.refresh()` on the client is not enough.

    revalidateCollectionSurfaces();

    const posthog = getPostHogClient();
    posthog.capture({
      distinctId: userId,
      event: POSTHOG_EVENTS.DELIVERY.REOPENED,
      properties: {
        deliveryId,
        productCount: result.productCount,
        ...(result.revertedSettlements.totalAmountMinor > 0
          ? { settlement_reverted_amount_minor: result.revertedSettlements.totalAmountMinor }
          : {}),
        ...(result.revertedSettlements.survivingConsumedMinor > 0
          ? { consumption_survived_amount_minor: result.revertedSettlements.survivingConsumedMinor }
          : {}),
      },
    });
    await posthog.shutdown();

    return { ok: true, revertedSettlements: result.revertedSettlements };
  } catch (err) {
    Sentry.captureException(err);
    return { ok: false, error: "server_error" };
  }
}

export async function cancelDeliveryAction(deliveryId: string): Promise<DeliveryLifecycleActionResult> {
  const session = await getSession();
  if (!session?.user?.id) return { ok: false, error: "unauthorized" };
  const userId = session.user.id;

  const parsed = deliveryCancelSchema.safeParse({ deliveryId });
  if (!parsed.success) return { ok: false, error: "validation" };

  try {
    const result = await cancelDelivery(parsed.data.deliveryId, userId);
    if (!result.ok) return { ok: false, error: result.error };

    // Any cached copy of a list or the dashboard is now wrong; see the helper for why

    // `router.refresh()` on the client is not enough.

    revalidateCollectionSurfaces();

    const posthog = getPostHogClient();
    posthog.capture({
      distinctId: userId,
      event: POSTHOG_EVENTS.DELIVERY.CANCELLED,
      properties: { deliveryId, productCount: result.productCount },
    });
    await posthog.shutdown();

    return { ok: true };
  } catch (err) {
    Sentry.captureException(err);
    return { ok: false, error: "server_error" };
  }
}

export async function deleteDeliveryAction(deliveryId: string, locale: string): Promise<DeliveryLifecycleActionResult> {
  const session = await getSession();
  if (!session?.user?.id) return { ok: false, error: "unauthorized" };
  const userId = session.user.id;

  const parsed = deliveryDeleteSchema.safeParse({ deliveryId });
  if (!parsed.success) return { ok: false, error: "validation" };

  // Never let an unsupported locale reach redirect(); it is interpolated into the URL.
  if (!isLocale(locale)) return { ok: false, error: "validation" };

  try {
    const result = await deleteDelivery(parsed.data.deliveryId, userId);
    if (!result.ok) return { ok: false, error: result.error };

    // Any cached copy of a list or the dashboard is now wrong; see the helper for why

    // `router.refresh()` on the client is not enough.

    revalidateCollectionSurfaces();

    const posthog = getPostHogClient();
    posthog.capture({
      distinctId: userId,
      event: POSTHOG_EVENTS.DELIVERY.DELETED,
      properties: { deliveryId, productCount: result.productCount },
    });
    await posthog.shutdown();

    redirect(`/${locale}${ROUTES.deliveriesAll}`);
  } catch (err) {
    if (err instanceof Error && err.message === "NEXT_REDIRECT") throw err;
    Sentry.captureException(err);
    return { ok: false, error: "server_error" };
  }
}

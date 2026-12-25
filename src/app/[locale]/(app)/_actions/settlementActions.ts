"use server";

import { compareSettlementOrders } from "@/lib/deliveries/settlementOrder";
import * as Sentry from "@sentry/nextjs";
import { getSession } from "@/lib/auth/auth-server";
import { getPostHogClient } from "@/lib/analytics/posthog-server";
import { POSTHOG_EVENTS } from "@/lib/constants";
import { getDeliveryDetail } from "@/lib/data/deliveries/deliveryQueries";
import { getOrderDetail } from "@/lib/data/orders/orderQueries";
import { previewSettlement } from "@/lib/data/orders/storePaymentQueries";
import {
  retryDeliverySettlement,
  markDeliveryDelivered,
  cancelDelivery,
} from "@/lib/data/deliveries/deliveryMutations";
import {
  retrySettlementSchema,
  settlementContextRequestSchema,
  undoReopenSchema,
  type SettlementOrderIntent,
  type UndoReopenInput,
} from "@/lib/deliveries/deliveryValidation";
import { revalidateCollectionSurfaces } from "@/lib/cache/revalidateCollectionSurfaces";
import {
  attachCurrencyCodes,
  buildClosedOrderInputs,
  buildOpenOrderSettlementInputs,
  summarizeSettlementAnalytics,
  type SettlementMoneyOutcome,
} from "./settlementActionHelpers";

// ---------------------------------------------------------------------------
// getSettlementContextAction — preview for QuickArrivalModal
// ---------------------------------------------------------------------------

export type SettlementPlanPreview =
  { kind: "nothingToSettle" } | { kind: "computedFull"; amountMinor: number; appliedUnassignedMinor: number };

export type SettlementOrderContext = {
  orderId: string;
  currencyCode: string;
  previewVersion: string;
  closesOrder: boolean;
  /** Unassigned money remaining in this order's (store, currency) pool at its turn in the preview. */
  unassignedMinor: number;
  plan: SettlementPlanPreview;
  /** The checkbox's recommended default for this order, per the double-counting guard (`FR-08-44`,
      `FR-08-46`): pre-marked unless the arrival leaves the order open AND unassigned money exists. */
  defaultChecked: boolean;
};

export type GetSettlementContextActionResult =
  { ok: true; contexts: SettlementOrderContext[] } | { ok: false; error: string };

export async function getSettlementContextAction(input: {
  receivedDate: Date;
  orders: { orderId: string; deliveredItemIds: string[] }[];
}): Promise<GetSettlementContextActionResult> {
  const session = await getSession();
  if (!session?.user?.id) return { ok: false, error: "unauthorized" };
  const userId = session.user.id;

  const parsed = settlementContextRequestSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "validation" };

  try {
    const { orders, receivedDate } = parsed.data;
    const ids = orders.flatMap((o) => o.deliveredItemIds);
    if (
      !ids.length ||
      new Set(ids).size !== ids.length ||
      orders.some((o) => o.deliveredItemIds.length !== 1 || o.deliveredItemIds[0] !== o.orderId)
    )
      return { ok: false, error: "validation" };
    const rows = await previewSettlement(userId, ids, receivedDate);
    if (!rows) return { ok: false, error: "PRODUCT_NOT_ELIGIBLE" };
    const contexts = rows.map(({ product, remaining, unassignedMinor, previewVersion }): SettlementOrderContext => ({
      orderId: product.id,
      currencyCode: product.currencyCode,
      closesOrder: true,
      unassignedMinor,
      previewVersion,
      plan: remaining
        ? { kind: "computedFull", amountMinor: remaining, appliedUnassignedMinor: product.balance - remaining }
        : { kind: "nothingToSettle" },
      defaultChecked: remaining > 0,
    }));
    return { ok: true, contexts };
  } catch (error) {
    Sentry.withScope((scope) => {
      scope.setTag("feature", "delivery_settlement");
      scope.setContext("settlementContext", { orderCount: parsed.data.orders.length });
      Sentry.captureException(error);
    });
    return { ok: false, error: "server_error" };
  }
}

// ---------------------------------------------------------------------------
// retrySettlementAction
// ---------------------------------------------------------------------------

export type RetrySettlementActionResult =
  | { ok: true; noLongerPending: false; outcomes: SettlementMoneyOutcome[] }
  | { ok: true; noLongerPending: true }
  | { ok: false; error: string };

/**
 * Re-attempts the money transaction for a delivery whose settlement failed after its delivery
 * transaction already committed (`FR-08-42`, `WO-08` risk 4).
 *
 * Re-reads the delivery fresh and refuses unless it still reads `DELIVERED` (`Retry`'s precondition,
 * Technical Notes): a reopen in the gap between the original failure and this call means there is
 * nothing left to settle against. Every source order's fresh status decides which of the two
 * branches it falls into today, never trusted from the client's stored intent: `COMPLETED` is the
 * closed branch (consumption always runs, settlement follows the checkbox), anything else is the
 * partial-still-open branch (`closed: false`, settlement only when checked and only when enabled by
 * `buildOpenOrderSettlementInputs`) — the partial branch used to be skipped entirely here (BLOCKER
 * F3, this same 2026-08-20 review), so a partial arrival's Retry silently did nothing for it. Only
 * the checkbox state, the date, and any manual figures survive from what the collector typed.
 *
 * Both sets are passed to ONE `retryDeliverySettlement` call, never one call per order
 * (review minor, same pass): a per-order call defeats that function's own stop-on-refusal ordering
 * and its shared-pool draining sequence (`FR-08-45`), both of which only hold across a single
 * invocation given the whole batch at once.
 */
export async function retrySettlementAction(input: {
  deliveryId: string;
  settleRemainder: boolean;
  settlementDate: Date;
  settlementIntents?: SettlementOrderIntent[];
}): Promise<RetrySettlementActionResult> {
  const session = await getSession();
  if (!session?.user?.id) return { ok: false, error: "unauthorized" };
  const userId = session.user.id;

  const parsed = retrySettlementSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "validation" };

  try {
    const delivery = await getDeliveryDetail(parsed.data.deliveryId, userId);
    if (!delivery || delivery.status !== "DELIVERED") {
      return { ok: true, noLongerPending: true };
    }

    // Fresh per-order status: a source order that reads COMPLETED right now closed for good; any
    // other status is the partial branch, still open, still eligible for its own settlement.
    const currencyByOrderId = new Map<string, string>();
    const closedOrderIds: string[] = [];
    const openOrderIds: string[] = [];
    const sourceOrders = [];
    for (const group of delivery.sourceOrders) {
      const order = await getOrderDetail(group.orderId, userId);
      if (!order) continue;
      currencyByOrderId.set(group.orderId, order.currencyCode);
      sourceOrders.push({ ...order, orderId: group.orderId, closesOrder: order.status === "COMPLETED" });
    }
    for (const order of sourceOrders.sort(compareSettlementOrders)) {
      if (order.closesOrder) closedOrderIds.push(order.orderId);
      else openOrderIds.push(order.orderId);
    }

    if (closedOrderIds.length === 0 && openOrderIds.length === 0) {
      return { ok: true, noLongerPending: true };
    }

    // The union of every source order's own items, passed uniformly to every entry: the resolver
    // intersects it with each order's own item set (the same established convention
    // `quickArrivalAction`/`storeArrivalAction` already rely on), so an id belonging to a different
    // order in the same delivery is simply ignored rather than mis-attributed.
    const submittedProductIds = delivery.sourceOrders.flatMap((group) => group.items.map((item) => item.id));
    const buildParams = {
      submittedProductIds,
      settleRemainder: parsed.data.settleRemainder,
      settlementDate: parsed.data.settlementDate,
      settlementIntents: parsed.data.settlementIntents,
    };
    const closedOrderInputs = [
      ...buildClosedOrderInputs(closedOrderIds, buildParams),
      ...buildOpenOrderSettlementInputs(openOrderIds, buildParams),
    ];

    if (closedOrderInputs.length === 0) {
      // Only open orders, and the checkbox is unchecked: nothing closed (so no consumption to run
      // either) and nothing to settle. Genuinely nothing left pending.
      return { ok: true, noLongerPending: true };
    }

    const rawOutcomes = await retryDeliverySettlement({
      userId,
      deliveryId: parsed.data.deliveryId,
      closedOrders: closedOrderInputs,
    });

    revalidateCollectionSurfaces();

    const outcomes = attachCurrencyCodes(rawOutcomes, currencyByOrderId);
    const summary = summarizeSettlementAnalytics(outcomes, parsed.data.settlementIntents);

    const posthog = getPostHogClient();
    posthog.capture({
      distinctId: userId,
      event: POSTHOG_EVENTS.DELIVERY.SETTLEMENT_RETRIED,
      properties: {
        deliveryId: parsed.data.deliveryId,
        settled: summary.settled,
        settlement_branch: summary.branch,
        settlement_amount_minor: summary.amountMinor,
        consumed_unassigned_minor: summary.consumedMinor,
        any_refused: outcomes.some((outcome) => outcome.status === "refused"),
      },
    });
    await posthog.shutdown();

    return { ok: true, noLongerPending: false, outcomes };
  } catch (error) {
    Sentry.withScope((scope) => {
      scope.setTag("feature", "delivery_settlement_retry");
      scope.setContext("settlementRetry", { deliveryId: input.deliveryId });
      Sentry.captureException(error);
    });
    return { ok: false, error: "server_error" };
  }
}

// ---------------------------------------------------------------------------
// undoReopenAction
// ---------------------------------------------------------------------------

export type UndoReopenActionResult = { ok: true } | { ok: false; error: string };

/**
 * Puts a delivery back the way it was before it was reopened, or before its arrival was undone, in
 * one transaction. The payments are restored verbatim and never recomputed (`ADR 0032` §9): if a
 * balance moved in the meantime and no longer takes them, nothing is written and the caller hears it.
 */
export async function undoReopenAction(input: {
  deliveryId: string;
  previousStatus: "DELIVERED" | "CANCELLED";
  receivedDate: Date | null;
  snapshot: UndoReopenInput["snapshot"];
}): Promise<UndoReopenActionResult> {
  const session = await getSession();
  if (!session?.user?.id) return { ok: false, error: "unauthorized" };
  const userId = session.user.id;

  const parsed = undoReopenSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "validation" };

  try {
    if (parsed.data.previousStatus === "CANCELLED" && parsed.data.snapshot.length)
      return { ok: false, error: "validation" };
    const result =
      parsed.data.previousStatus === "CANCELLED"
        ? await cancelDelivery(parsed.data.deliveryId, userId)
        : await markDeliveryDelivered(parsed.data.deliveryId, userId, parsed.data.receivedDate!, {
            restore: parsed.data.snapshot,
          });
    if (!result.ok) return { ok: false, error: result.error };
    revalidateCollectionSurfaces();

    const posthog = getPostHogClient();
    posthog.capture({
      distinctId: userId,
      event: POSTHOG_EVENTS.DELIVERY.REOPEN_UNDONE,
      properties: { deliveryId: parsed.data.deliveryId, restoredPaymentsCount: parsed.data.snapshot.length },
    });
    await posthog.shutdown();

    return { ok: true };
  } catch (error) {
    Sentry.withScope((scope) => {
      scope.setTag("feature", "delivery_settlement_undo");
      scope.setContext("undoReopenSettlement", { deliveryId: input.deliveryId });
      Sentry.captureException(error);
    });
    return { ok: false, error: "server_error" };
  }
}

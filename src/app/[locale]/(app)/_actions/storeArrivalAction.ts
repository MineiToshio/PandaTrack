"use server";

import * as Sentry from "@sentry/nextjs";
import { getSession } from "@/lib/auth/auth-server";
import { getPostHogClient } from "@/lib/analytics/posthog-server";
import { POSTHOG_EVENTS } from "@/lib/constants";
import { recordArrival } from "@/lib/data/deliveries/deliveryMutations";
import { deliveryStoreArrivalSchema, type SettlementOrderIntent } from "@/lib/deliveries/deliveryValidation";
import { revalidateCollectionSurfaces } from "@/lib/cache/revalidateCollectionSurfaces";
import type { ProgressionDelta } from "@/lib/data/progression/accrual";
import { summarizeSettlementAnalytics, type SettlementMoneyOutcome } from "./settlementActionHelpers";

export type StoreArrivalActionInput = {
  storeId: string;
  productIds: string[];
  receivedDate: Date;
  /** Settlement on arrival (`WO-08`, `ADR 0032`), applied per closed order in the batch. */
  settleRemainder: boolean;
  settlementDate?: Date;
  settlementIntents?: SettlementOrderIntent[];
};

export type StoreArrivalActionResult =
  | {
      ok: true;
      deliveryId: string;
      productCount: number;
      orderCount: number;
      moneyOutcomes: SettlementMoneyOutcome[];
      /** `null` when the credit step itself failed; never a partial or guessed delta. */
      progression: ProgressionDelta | null;
    }
  | { ok: false; error: string; ineligibleProductIds?: string[] };

/**
 * Records a delivery that already reached the collector, scoped to a store rather than to a single
 * order ("ya me llegó" from the orders list "Por tienda" view).
 *
 * One `Delivery` per confirmation, never one per order, even when the selection spans several
 * orders of that store (`FR-08-02`, `BR-08-12`): the physical fact is one box, so N rows would mean
 * N `DLV-*` identifiers for it.
 *
 * The products are never trusted as sent: `createDelivery` re-reads every item inside its own
 * transaction and refuses anything not owned by the caller (`PRODUCTS_FROM_DIFFERENT_STORE`), not
 * from `storeId`, not still eligible (`PRODUCT_NOT_ELIGIBLE`, with the offending ids so the client
 * can flag exactly those rows), or belonging to a cancelled order (`ORDER_CANCELLED`). This action
 * therefore does no ownership read of its own: adding one would be a second, drift-prone copy of a
 * rule the transaction already enforces atomically.
 */
export async function storeArrivalAction(input: StoreArrivalActionInput): Promise<StoreArrivalActionResult> {
  const session = await getSession();
  if (!session?.user?.id) {
    return { ok: false, error: "unauthorized" };
  }
  const userId = session.user.id;

  const parsed = deliveryStoreArrivalSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "validation" };
  }

  try {
    const result = await recordArrival(userId, {
      storeId: parsed.data.storeId,
      productIds: parsed.data.productIds,
      receivedDate: parsed.data.receivedDate,
      settleRemainder: parsed.data.settleRemainder,
      settlementDate: parsed.data.settlementDate,
      settlementIntents: parsed.data.settlementIntents,
    });

    if (!result.ok) {
      return { ok: false, error: result.error, ineligibleProductIds: result.ineligibleProductIds };
    }

    // Any cached copy of a list or the dashboard is now wrong; see the helper for why
    // `router.refresh()` on the client is not enough.
    revalidateCollectionSurfaces();
    const settlementDate = parsed.data.settlementDate ?? parsed.data.receivedDate;
    const moneyOutcomes = result.moneyOutcomes;
    const summary = summarizeSettlementAnalytics(moneyOutcomes, parsed.data.settlementIntents);

    const posthog = getPostHogClient();
    posthog.capture({
      distinctId: userId,
      event: POSTHOG_EVENTS.DELIVERY.STORE_ARRIVAL_LOGGED,
      properties: {
        deliveryId: result.deliveryId,
        store_id: parsed.data.storeId,
        entry_point: "orders_store_view",
        product_count: result.productCount,
        order_count: result.orderCount,
        backdated: parsed.data.receivedDate.toDateString() !== new Date().toDateString(),
        settled: summary.settled,
        settlement_branch: summary.branch,
        settlement_amount_minor: summary.amountMinor,
        settlement_date_edited: settlementDate.getTime() !== parsed.data.receivedDate.getTime(),
      },
    });
    await posthog.shutdown();

    return {
      ok: true,
      deliveryId: result.deliveryId,
      productCount: result.productCount,
      orderCount: result.orderCount,
      moneyOutcomes,
      progression: result.progression,
    };
  } catch (error) {
    Sentry.withScope((scope) => {
      scope.setTag("feature", "delivery_store_arrival");
      scope.setContext("storeArrival", {
        storeId: parsed.data.storeId,
        productCount: parsed.data.productIds.length,
      });
      Sentry.captureException(error);
    });
    return { ok: false, error: "server_error" };
  }
}

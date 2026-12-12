"use server";

import * as Sentry from "@sentry/nextjs";
import { getSession } from "@/lib/auth/auth-server";
import { getPostHogClient } from "@/lib/analytics/posthog-server";
import { POSTHOG_EVENTS } from "@/lib/constants";
import { setOrderItemArrivedAtStore } from "@/lib/data/orders/orderMutations";

import { orderItemDeleteSchema, orderItemPaidDeclarationSchema } from "@/lib/orders/orderValidation";
import { revalidateCollectionSurfaces } from "@/lib/cache/revalidateCollectionSurfaces";

export type SetOrderItemArrivedResult = { ok: true; arrived: boolean } | { ok: false; error: string };

export type SetOrderItemPaidDeclaredResult =
  | { ok: true; declared: boolean }
  | { ok: false; error: "unauthorized" | "validation" | "ITEM_NOT_FOUND" | "server_error" };

export async function setOrderItemArrivedAction(
  orderId: string,
  itemId: string,
  arrived: boolean,
): Promise<SetOrderItemArrivedResult> {
  const session = await getSession();
  if (!session?.user?.id) return { ok: false, error: "unauthorized" };
  const userId = session.user.id;

  // Reuse the item-id schema purely to validate the {orderId, itemId} cuid pair before mutating.
  const parsed = orderItemDeleteSchema.safeParse({ orderId, itemId });
  if (!parsed.success) return { ok: false, error: "validation" };

  try {
    const result = await setOrderItemArrivedAtStore(itemId, userId, arrived);
    if (!result.ok) return { ok: false, error: result.error };

    // Any cached copy of a list or the dashboard is now wrong; see the helper for why

    // `router.refresh()` on the client is not enough.

    revalidateCollectionSurfaces();

    const posthog = getPostHogClient();
    posthog.capture({
      distinctId: userId,
      event: arrived ? POSTHOG_EVENTS.ORDER.ITEM_MARKED_ARRIVED : POSTHOG_EVENTS.ORDER.ITEM_REVERTED_PENDING,
      properties: { orderId, itemId },
    });
    await posthog.shutdown();

    return { ok: true, arrived: result.deliveryState === "ARRIVED_AT_STORE" };
  } catch (err) {
    Sentry.captureException(err);
    return { ok: false, error: "server_error" };
  }
}

export async function setOrderItemPaidDeclaredAction(
  orderId: string,
  itemId: string,
  declared: boolean,
): Promise<SetOrderItemPaidDeclaredResult> {
  const session = await getSession();
  if (!session?.user?.id) return { ok: false, error: "unauthorized" };
  orderItemPaidDeclarationSchema.safeParse({ orderId, itemId, declared });
  return { ok: false, error: "validation" };
}

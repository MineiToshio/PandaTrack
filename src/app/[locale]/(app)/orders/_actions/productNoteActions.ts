"use server";

import * as Sentry from "@sentry/nextjs";
import { getSession } from "@/lib/auth/auth-server";
import { getPostHogClient } from "@/lib/analytics/posthog-server";
import { POSTHOG_EVENTS } from "@/lib/constants";
import { saveOrderNote } from "@/lib/data/orders/orderMutations";
import { productNoteSaveSchema } from "@/lib/orders/orderValidation";

export type SaveProductNoteResult =
  | { ok: true; note: string | null; updatedAt: Date }
  | { ok: false; error: "unauthorized" | "validation" | "not_found" | "server_error" };

/**
 * Saves the private note the Orders product modal edits inline. A blank note clears it. The
 * mutation is a no-op when the trimmed value did not change, and only a real change is tracked.
 *
 * Deliberately no `revalidatePath`: it refreshes the route the modal is open on, and that refresh
 * drops the `?product=` the modal wrote with `history.replaceState`. No list shows the note, and the
 * edit form is a dynamic page fetched fresh on every `router.push`.
 */
export async function saveProductNoteAction(productId: string, rawNote: string | null): Promise<SaveProductNoteResult> {
  const session = await getSession();
  if (!session?.user?.id) return { ok: false, error: "unauthorized" };
  const userId = session.user.id;

  const parsed = productNoteSaveSchema.safeParse({ orderId: productId, note: rawNote });
  if (!parsed.success) return { ok: false, error: "validation" };

  let result: Awaited<ReturnType<typeof saveOrderNote>>;
  try {
    result = await saveOrderNote(parsed.data.orderId, userId, parsed.data.note);
  } catch (error) {
    Sentry.captureException(error);
    return { ok: false, error: "server_error" };
  }
  if (!result.ok) return { ok: false, error: "not_found" };

  // The note is committed by now. Analytics failing must not turn that into a refusal, which the
  // field would answer by reverting text the server already stored.
  if (result.changed) {
    try {
      const posthog = getPostHogClient();
      posthog.capture({
        distinctId: userId,
        event:
          result.note !== null ? POSTHOG_EVENTS.ORDER.PRODUCT_NOTE_SAVED : POSTHOG_EVENTS.ORDER.PRODUCT_NOTE_DELETED,
        properties: { product_id: parsed.data.orderId },
      });
      await posthog.shutdown();
    } catch (error) {
      Sentry.captureException(error);
    }
  }

  return { ok: true, note: result.note, updatedAt: result.updatedAt };
}

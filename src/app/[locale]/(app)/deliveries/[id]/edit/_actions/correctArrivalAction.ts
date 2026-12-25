"use server";

import * as Sentry from "@sentry/nextjs";
import { flattenError } from "zod";
import { getPostHogClient } from "@/lib/analytics/posthog-server";
import { getSession } from "@/lib/auth/auth-server";
import { revalidateCollectionSurfaces } from "@/lib/cache/revalidateCollectionSurfaces";
import { POSTHOG_EVENTS } from "@/lib/constants";
import { correctArrival } from "@/lib/data/deliveries/deliveryMutations";
import { parseRateInput } from "@/lib/decimalInput";
import { deliveryCorrectArrivalSchema } from "@/lib/deliveries/deliveryValidation";
import { parseDecimalToMinorUnits } from "@/lib/money/parseDecimalToMinorUnits";
import type { DeliveryEditActionResult } from "./editDeliveryAction";

/** Saves the correction of a delivery that already arrived. Same form contract as `editDeliveryAction`. */
export async function correctArrivalAction(
  _prev: DeliveryEditActionResult | null,
  formData: FormData,
): Promise<DeliveryEditActionResult> {
  const session = await getSession();
  if (!session?.user?.id) return { success: false, error: "unauthorized" };
  const userId = session.user.id;

  const currencyCode = textField(formData, "currencyCode");
  const cost = parseDecimalToMinorUnits(textField(formData, "cost") ?? null, currencyCode);
  const rate = textField(formData, "exchangeRate")?.trim();
  const parsed = deliveryCorrectArrivalSchema.safeParse({
    deliveryId: textField(formData, "deliveryId"),
    receivedDate: textField(formData, "receivedDate"),
    cost,
    currencyCode,
    // Without a cost there is nothing to convert, so a leftover rate must not count as a change.
    exchangeRate: cost && rate ? parseRateInput(rate) : null,
    productIds: jsonField(formData, "productIds"),
    expected: jsonField(formData, "expected"),
  });
  if (!parsed.success) {
    return {
      success: false,
      error: "validation",
      fieldErrors: flattenError(parsed.error).fieldErrors as Record<string, string[]>,
    };
  }

  const { deliveryId, ...input } = parsed.data;
  try {
    const result = await correctArrival(deliveryId, userId, input);
    if (!result.ok) return { success: false, error: result.error };

    revalidateCollectionSurfaces();

    const posthog = getPostHogClient();
    posthog.capture({
      distinctId: userId,
      event: POSTHOG_EVENTS.DELIVERY.ARRIVAL_CORRECTED,
      properties: {
        added: result.addedCount,
        removed: result.removedCount,
        date_changed: input.receivedDate.getTime() !== input.expected.receivedDate.getTime(),
        reverted_payments: result.revertedTotals.length > 0,
      },
    });
    await posthog.shutdown();

    return { success: true, deliveryId };
  } catch (error) {
    Sentry.withScope((scope) => {
      scope.setTag("feature", "arrival_correction");
      scope.setContext("arrivalCorrection", { deliveryId, productCount: input.productIds.length });
      Sentry.captureException(error);
    });
    return { success: false, error: "server_error" };
  }
}

function textField(formData: FormData, name: string): string | undefined {
  const value = formData.get(name);
  return typeof value === "string" ? value : undefined;
}

function jsonField(formData: FormData, name: string): unknown {
  try {
    return JSON.parse(textField(formData, name) ?? "");
  } catch {
    return undefined;
  }
}

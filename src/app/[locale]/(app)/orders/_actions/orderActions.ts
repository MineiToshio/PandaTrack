"use server";

import * as Sentry from "@sentry/nextjs";
import { after } from "next/server";
import { flattenError, z } from "zod";
import { revalidateCollectionSurfaces } from "@/lib/cache/revalidateCollectionSurfaces";
import { getSession } from "@/lib/auth/auth-server";
import { getPostHogClient } from "@/lib/analytics/posthog-server";
import { POSTHOG_EVENTS } from "@/lib/constants";
import { createOrder, editOrder } from "@/lib/data/orders/orderMutations";
import type { ProgressionDelta } from "@/lib/data/progression/accrual";
import { isTotalCostZero, isUnitPriceRequired, orderCreateSchema, orderEditSchema } from "@/lib/orders/orderValidation";
import { parseRateInput } from "@/lib/decimalInput";
import { parseDecimalToMinorUnits } from "@/lib/money/parseDecimalToMinorUnits";

type OrderActionError =
  | "unauthorized"
  | "account_changed"
  | "validation"
  | "server_error"
  | Exclude<
      Extract<Awaited<ReturnType<typeof createOrder>>, { ok: false }>["error"],
      "IMAGE_INTAKE_NOT_LINKABLE" | "IMAGE_INTAKE_FOREIGN_ATTEMPT"
    >
  | Extract<Awaited<ReturnType<typeof editOrder>>, { ok: false }>["error"];

export type OrderActionResult =
  | {
      success: true;
      orderId: string;
      batchId?: string;
      productIds?: string[];
      paymentIds?: string[];
      /**
       * The progression this action produced. Three states, all meaningful: ABSENT when the action
       * credits nothing by design (an edit is not a new fact), `null` when a credit was attempted
       * and its own step failed, and a delta when the ledger actually moved.
       */
      progression?: ProgressionDelta | null;
    }
  | { success: false; error: OrderActionError; fieldErrors?: Record<string, string[]> };

function parseItemsJson(raw: FormDataEntryValue | null): unknown[] {
  if (typeof raw !== "string" || !raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Reads the optional advance the collector says they already handed over when creating the order.
 * Absent (or blank) means no advance, which is the common case; the date falls back to the order's
 * own date so a form can ask for the amount alone. The schema decides whether what comes out is
 * legal, so nothing here needs to refuse: an unparseable amount comes back as `null` and fails the
 * schema like any other bad field.
 */
function parseInitialPayment(
  formData: FormData,
  currencyCode: string | undefined,
): { amount: number | null; paymentDate: unknown; lines?: unknown } | undefined {
  const amountRaw = formData.get("initialPaymentAmount");
  if (typeof amountRaw !== "string" || amountRaw.trim() === "") return undefined;

  const dateRaw = formData.get("initialPaymentDate");
  const paymentDate = typeof dateRaw === "string" && dateRaw !== "" ? dateRaw : formData.get("orderDate");

  // The collector's own split of the advance across the products, when they chose to make one.
  // Absent means the automatic split; malformed JSON becomes a value the schema refuses, never a
  // silent fall back to the automatic split the collector explicitly overrode.
  const linesRaw = formData.get("initialPaymentLines");
  if (typeof linesRaw !== "string" || linesRaw === "") {
    return { amount: parseDecimalToMinorUnits(amountRaw, currencyCode), paymentDate };
  }
  let lines: unknown;
  try {
    lines = JSON.parse(linesRaw);
  } catch {
    lines = null;
  }
  return { amount: parseDecimalToMinorUnits(amountRaw, currencyCode), paymentDate, lines };
}

/** Several payments of different days. Anything that is not a list becomes a value the schema refuses. */
function parsePayments(raw: FormDataEntryValue | null): unknown {
  if (typeof raw !== "string" || raw === "") return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function createOrderAction(
  _prev: OrderActionResult | null,
  formData: FormData,
): Promise<OrderActionResult> {
  const session = await getSession();
  if (!session?.user?.id) {
    return { success: false, error: "unauthorized" };
  }
  const userId = session.user.id;
  if (formData.get("expectedUserId") !== userId) {
    return { success: false, error: "account_changed" };
  }

  const currencyCodeRaw = formData.get("currencyCode");
  const currencyCode = typeof currencyCodeRaw === "string" ? currencyCodeRaw : undefined;

  const rawItems = parseItemsJson(formData.get("items"));
  const items = rawItems.map((item: unknown) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const row = item as Record<string, unknown>;
    return {
      name: row.name,
      quantity: typeof row.quantity === "string" ? parseInt(row.quantity, 10) : row.quantity,
      unitPrice:
        row.unitPrice != null && row.unitPrice !== ""
          ? (parseDecimalToMinorUnits(String(row.unitPrice), currencyCode) ?? NaN)
          : null,
      productTypeKey: row.productTypeKey || null,
      position: typeof row.position === "number" ? row.position : 1,
    };
  });

  const usageId = z.cuid().safeParse(formData.get("imageIntakeUsageId"));
  const fromPhoto = usageId.success;
  // Only a photo brings a total of its own. A hand-entered total is the sum of these very prices.
  if (!fromPhoto && items.some((item) => item?.unitPrice == null))
    return { success: false, error: "validation", fieldErrors: { items: ["unitPriceRequired"] } };

  const totalRaw = formData.get("totalCost");
  const lineTotal = items.reduce((sum, row) => {
    if (!row || typeof row.quantity !== "number" || row.unitPrice === null) return NaN;
    return sum + row.quantity * row.unitPrice;
  }, 0);
  const exchangeRateRaw = formData.get("exchangeRate");

  const raw = {
    storeId: formData.get("storeId") ?? undefined,
    orderDate: formData.get("orderDate") ?? undefined,
    expectedDeliveryFrom: formData.get("expectedDeliveryFrom") || null,
    expectedDeliveryTo: formData.get("expectedDeliveryTo") || null,
    currencyCode: currencyCode ?? undefined,
    exchangeRate:
      exchangeRateRaw && typeof exchangeRateRaw === "string" && exchangeRateRaw !== ""
        ? parseRateInput(exchangeRateRaw)
        : null,
    totalCost: fromPhoto
      ? parseDecimalToMinorUnits(typeof totalRaw === "string" ? totalRaw : null, currencyCode)
      : lineTotal,
    items,
    pricesApproximate: formData.get("pricesApproximate") === "true",
    submissionKey: formData.get("submissionKey") ?? undefined,
    initialPayment: parseInitialPayment(formData, currencyCode),
    payments: parsePayments(formData.get("payments")),
  };

  const parsed = orderCreateSchema.safeParse(raw);
  if (!parsed.success) {
    if (isTotalCostZero(parsed.error))
      return { success: false, error: "validation", fieldErrors: { totalCost: ["totalCostZeroWithPrices"] } };
    if (isUnitPriceRequired(parsed.error))
      return { success: false, error: "validation", fieldErrors: { items: ["unpricedNotCovered"] } };
    const fieldErrors = flattenError(parsed.error).fieldErrors as Record<string, string[]>;
    return { success: false, error: "validation", fieldErrors };
  }

  const { initialPayment, payments } = parsed.data;
  // A photo payment needs the attempt lock and receipt to make retries idempotent.
  if (((formData.has("imageIntakeUsageId") && initialPayment) || payments) && !usageId.success)
    return { success: false, error: "validation" };

  try {
    const result = await createOrder(userId, parsed.data, usageId.success ? usageId.data : undefined, payments);
    if (!result.ok) {
      if (result.error === "IMAGE_INTAKE_FOREIGN_ATTEMPT") return { success: false, error: "account_changed" };
      if (result.error === "IMAGE_INTAKE_NOT_LINKABLE") return { success: false, error: "validation" };
      return { success: false, error: result.error as OrderActionError };
    }
    if (result.replayed)
      return {
        success: true,
        orderId: result.orderId,
        batchId: result.batchId,
        productIds: result.productIds,
        paymentIds: result.paymentIds,
      };
    revalidateCollectionSurfaces();
    const posthog = getPostHogClient();
    posthog.capture({ distinctId: userId, event: POSTHOG_EVENTS.ORDER.CREATED });
    if (fromPhoto) {
      const declared = payments ?? (initialPayment ? [initialPayment] : []);
      const splits = declared.flatMap(({ lines }) => (lines ? [lines] : []));
      posthog.capture({
        distinctId: userId,
        event: POSTHOG_EVENTS.IMAGE_INTAKE.ORDER_SAVED_FROM_IMAGE,
        properties: {
          product_count: parsed.data.items.length,
          payments_recorded: result.paymentIds.length,
          breakdown_payments: splits.length,
          breakdown_lines: splits.reduce((sum, lines) => sum + lines.length, 0),
        },
      });
    }
    if (initialPayment) {
      posthog.capture({
        distinctId: userId,
        event: POSTHOG_EVENTS.ORDER.CREATED_WITH_ADVANCE,
        properties: { orderId: result.orderId, split: initialPayment.lines ? "manual" : "automatic" },
      });
    }
    // Flushing analytics is a network round trip the collector has no reason to wait for.
    after(() => posthog.shutdown());

    return {
      success: true,
      orderId: result.orderId,
      batchId: result.batchId,
      productIds: result.productIds,
      paymentIds: result.paymentIds,
      progression: result.progression,
    };
  } catch (error) {
    Sentry.captureException(error);
    return { success: false, error: "server_error" };
  }
}

export async function editOrderAction(
  orderId: string,
  _prev: OrderActionResult | null,
  formData: FormData,
): Promise<OrderActionResult> {
  const session = await getSession();
  if (!session?.user?.id) {
    return { success: false, error: "unauthorized" };
  }
  const userId = session.user.id;
  if (formData.get("expectedUserId") !== userId) return { success: false, error: "account_changed" };

  const currencyCodeRaw = formData.get("currencyCode");
  const currencyCode = typeof currencyCodeRaw === "string" ? currencyCodeRaw : undefined;

  const rawItems = parseItemsJson(formData.get("items"));
  const items = rawItems.map((item: unknown) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const row = item as Record<string, unknown>;
    return {
      id: typeof row.id === "string" ? row.id : undefined,
      name: row.name,
      quantity: typeof row.quantity === "string" ? parseInt(row.quantity, 10) : row.quantity,
      unitPrice:
        row.unitPrice != null && row.unitPrice !== ""
          ? (parseDecimalToMinorUnits(String(row.unitPrice), currencyCode) ?? NaN)
          : null,
      productTypeKey: row.productTypeKey || null,
      position: typeof row.position === "number" ? row.position : 1,
    };
  });

  const totalCostRaw = formData.get("totalCost");
  const exchangeRateRaw = formData.get("exchangeRate");
  const storeIdRaw = formData.get("storeId");

  const raw = {
    storeId: typeof storeIdRaw === "string" && storeIdRaw ? storeIdRaw : undefined,
    orderDate: formData.get("orderDate") ?? undefined,
    expectedDeliveryFrom: formData.get("expectedDeliveryFrom") || null,
    expectedDeliveryTo: formData.get("expectedDeliveryTo") || null,
    currencyCode: currencyCode ?? undefined,
    exchangeRate:
      exchangeRateRaw && typeof exchangeRateRaw === "string" && exchangeRateRaw !== ""
        ? parseRateInput(exchangeRateRaw)
        : undefined,
    totalConfirmed: formData.get("totalConfirmed") === "true",
    totalCost:
      totalCostRaw && typeof totalCostRaw === "string"
        ? parseDecimalToMinorUnits(totalCostRaw, currencyCode)
        : undefined,
    items,
    note: typeof formData.get("note") === "string" ? String(formData.get("note")).trim() || null : undefined,
  };

  const parsed = orderEditSchema.safeParse(raw);
  if (!parsed.success) {
    const fieldErrors = flattenError(parsed.error).fieldErrors as Record<string, string[]>;
    return { success: false, error: "validation", fieldErrors };
  }

  try {
    const result = await editOrder(orderId, userId, parsed.data);
    if (!result.ok) {
      return { success: false, error: result.error };
    }

    revalidateCollectionSurfaces();
    const posthog = getPostHogClient();
    posthog.capture({ distinctId: userId, event: POSTHOG_EVENTS.ORDER.EDITED });
    await posthog.shutdown();

    return { success: true, orderId };
  } catch (error) {
    Sentry.captureException(error);
    return { success: false, error: "server_error" };
  }
}

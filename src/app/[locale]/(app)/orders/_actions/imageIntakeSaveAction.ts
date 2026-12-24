"use server";

import { z } from "zod";
import * as Sentry from "@sentry/nextjs";
import { revalidateCollectionSurfaces } from "@/lib/cache/revalidateCollectionSurfaces";
import { getSession } from "@/lib/auth/auth-server";
import { getPostHogClient } from "@/lib/analytics/posthog-server";
import { POSTHOG_EVENTS } from "@/lib/constants";
import { createOrder } from "@/lib/data/orders/orderMutations";
import { parseImageIntakeDraft } from "@/lib/imageIntake/draftSchema";
import { intakeBreakdownSchema, type IntakeBreakdownPayload } from "@/lib/imageIntake/intakeBreakdownContract";
import {
  mapDraftToOrderCreateInput,
  mapDraftToOrderPaymentCreateInputs,
} from "@/lib/imageIntake/mapDraftToOrderCreate";
import {
  exchangeRateSchema,
  isTotalCostZero,
  isUnitPriceRequired,
  orderCreateSchema,
  orderPaymentCreateSchema,
} from "@/lib/orders/orderValidation";
import type { ImageIntakeSaveResult } from "./imageIntakeContract";

function resolveExchangeRate(raw: unknown): { ok: true; value: number | null } | { ok: false } {
  if (raw === undefined || raw === null) return { ok: true, value: null };
  const parsed = exchangeRateSchema.safeParse(raw);
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false };
}

function resolveBreakdown(raw: unknown): { ok: true; value: IntakeBreakdownPayload } | { ok: false } {
  if (raw === undefined || raw === null) return { ok: true, value: [] };
  const parsed = intakeBreakdownSchema.safeParse(raw);
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false };
}

export async function saveOrderFromDraftAction(
  rawDraft: unknown,
  rawExchangeRate?: unknown,
  rawBreakdown?: unknown,
  rawUsageId?: unknown,
  expectedUserId?: unknown,
): Promise<ImageIntakeSaveResult> {
  const session = await getSession();
  if (!session?.user?.id) {
    return { ok: false, code: "unauthorized" };
  }
  const userId = session.user.id;
  if (expectedUserId !== userId) return { ok: false, code: "account-changed" };

  const parsedDraft = parseImageIntakeDraft(rawDraft);
  if (!parsedDraft.ok) {
    return { ok: false, code: "invalid-draft" };
  }
  const draft = parsedDraft.draft;

  const parsedExchangeRate = resolveExchangeRate(rawExchangeRate);
  if (!parsedExchangeRate.ok) {
    return { ok: false, code: "invalid-draft" };
  }

  const parsedBreakdown = resolveBreakdown(rawBreakdown);
  if (!parsedBreakdown.ok) {
    return { ok: false, code: "invalid-draft" };
  }
  const breakdowns = parsedBreakdown.value;

  const createInput = mapDraftToOrderCreateInput(draft);
  if (!createInput.storeId) {
    return { ok: false, code: "store-required" };
  }
  if (createInput.totalCost === null) {
    return { ok: false, code: "total-required" };
  }

  const usageId = z.cuid().safeParse(rawUsageId);
  if (!usageId.success) return { ok: false, code: "invalid-draft" };

  const parsedOrder = orderCreateSchema.safeParse({
    storeId: createInput.storeId,
    orderDate: createInput.orderDate ?? undefined,
    expectedDeliveryFrom: createInput.expectedDeliveryFrom,
    expectedDeliveryTo: createInput.expectedDeliveryTo,
    currencyCode: createInput.currencyCode ?? undefined,
    exchangeRate: parsedExchangeRate.value,
    totalCost: createInput.totalCost,

    items: createInput.items,
  });

  if (!parsedOrder.success) {
    if (isTotalCostZero(parsedOrder.error)) return { ok: false, code: "total-zero" };
    return { ok: false, code: isUnitPriceRequired(parsedOrder.error) ? "price-required" : "invalid-draft" };
  }

  try {
    const drafts = mapDraftToOrderPaymentCreateInputs(draft, usageId.data);
    if (
      breakdowns.some((b) => !drafts[b.paymentIndex]) ||
      new Set(breakdowns.map((b) => b.paymentIndex)).size !== breakdowns.length
    )
      return { ok: false, code: "invalid-draft" };
    const payments = [];
    for (const [index, row] of drafts.entries()) {
      const parsed = orderPaymentCreateSchema.safeParse({ ...row, paymentDate: row.paymentDate ?? undefined });
      if (!parsed.success) return { ok: false, code: "invalid-draft" };
      const breakdown = breakdowns.find((b) => b.paymentIndex === index);
      payments.push({
        amount: parsed.data.amount,
        paymentDate: parsed.data.paymentDate,
        lines: breakdown?.isAutomatic ? undefined : breakdown?.lines,
      });
    }
    const order = await createOrder(userId, parsedOrder.data, usageId.data, payments);
    if (!order.ok) {
      if (order.error === "IMAGE_INTAKE_FOREIGN_ATTEMPT") return { ok: false, code: "account-changed" };
      if (order.error === "STORE_NOT_FOUND") return { ok: false, code: "store-not-found" };
      if (order.error === "TOTAL_COST_ZERO") return { ok: false, code: "total-zero" };
      if (order.error === "UNIT_PRICE_REQUIRED") return { ok: false, code: "price-required" };
      return { ok: false, code: order.error === "INVALID_PRODUCT_TYPE" ? "invalid-product-type" : "invalid-draft" };
    }
    const recorded = order.paymentIds.length;
    if (!order.replayed) {
      revalidateCollectionSurfaces();
      const posthog = getPostHogClient();
      posthog.capture({
        distinctId: userId,
        event: POSTHOG_EVENTS.IMAGE_INTAKE.ORDER_SAVED_FROM_IMAGE,
        properties: {
          product_count: createInput.items.length,
          group_count: draft.groups.length,
          payments_recorded: recorded,
          payments_skipped: 0,
          breakdown_payments: breakdowns.length,
          breakdown_lines: breakdowns.reduce((sum, entry) => sum + entry.lines.length, 0),
          warning_count: draft.warnings.length,
        },
      });
      await posthog.shutdown();
    }

    return {
      ok: true,
      orderId: order.orderId,
      paymentsRecorded: recorded,
      paymentsSkipped: 0,
      batchId: order.batchId,
      productIds: order.productIds,
      paymentIds: order.paymentIds,
      skippedBreakdownIndexes: [],
      breakdownDropped: 0,
      progression: order.progression,
    };
  } catch (error) {
    Sentry.captureException(error, { tags: { feature: "imageIntake", action: "saveOrderFromDraft" } });
    return { ok: false, code: "server-error" };
  }
}

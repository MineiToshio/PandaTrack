import { z } from "zod";
import { isAllowedCollectorBaseCurrency } from "@/lib/catalog/collectorCountries";
import { isWholeMajorAmount, isZeroDecimalCurrency } from "@/lib/currency";
import { allocateProducts } from "./productAllocation";
import { findUncoveredLines, isZeroTotalWithPrices } from "./productPricing";
import { domainDateSchema } from "@/lib/domainDateSchema";

/** The money declared with a new order, whichever of the two fields carries it, with its issue path. */
function declaredPayments<T>(data: {
  initialPayment?: T | null;
  payments?: T[];
}): { payment: T; path: (string | number)[] }[] {
  return [
    ...(data.initialPayment ? [{ payment: data.initialPayment, path: ["initialPayment"] }] : []),
    ...(data.payments ?? []).map((payment, index) => ({ payment, path: ["payments", index] })),
  ];
}

/**
 * Zero-decimal currencies have no subunit, so a ×100 minor-units amount must land on a whole
 * major amount. Flags `totalCost` and any item `unitPrice` that carry fractional subunits when
 * the order currency is exponent-0 (CLP, JPY, KRW). Skips when currency or amount is absent
 * (partial edit payloads), leaving the field-level rules to handle those.
 */
function zeroDecimalAmountRefinement(
  data: {
    currencyCode?: string;
    totalCost?: number;
    items?: { unitPrice?: number | null }[];
    initialPayment?: { amount: number; lines?: { amountMinor: number }[] } | null;
    payments?: { amount: number; lines?: { amountMinor: number }[] }[];
  },
  ctx: z.RefinementCtx,
) {
  if (!data.currencyCode || !isZeroDecimalCurrency(data.currencyCode)) {
    return;
  }
  if (typeof data.totalCost === "number" && !isWholeMajorAmount(data.totalCost)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["totalCost"],
      message: "TOTAL_COST_FRACTIONAL_SUBUNITS",
    });
  }
  for (const { payment, path } of declaredPayments(data)) {
    if (!isWholeMajorAmount(payment.amount)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [...path, "amount"],
        message: "AMOUNT_FRACTIONAL_SUBUNITS",
      });
    }
    payment.lines?.forEach((line, index) => {
      if (!isWholeMajorAmount(line.amountMinor)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [...path, "lines", index, "amountMinor"],
          message: "AMOUNT_FRACTIONAL_SUBUNITS",
        });
      }
    });
  }
  data.items?.forEach((item, index) => {
    if (typeof item.unitPrice === "number" && !isWholeMajorAmount(item.unitPrice)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["items", index, "unitPrice"],
        message: "UNIT_PRICE_FRACTIONAL_SUBUNITS",
      });
    }
  });
}

export const MAX_TOTAL_COST = 999_999_999;
const MIN_PAYMENT_AMOUNT = 1;
/** Shared ceiling for any money amount recorded as paid, in minor units. */
export const MAX_PAYMENT_AMOUNT = 999_999_999;
// Weak-currency pairs in the supported catalog produce sub-cent rates (e.g. CLP→USD ≈ 0.001,
// KRW→USD ≈ 0.0007), and the FX providers quote 6 decimals — a 2-decimal floor would make
// those orders impossible to reconcile.
const MIN_EXCHANGE_RATE = 0.000001;
const MAX_EXCHANGE_RATE = 99_999.99;
const EXCHANGE_RATE_MAX_DECIMALS = 6;
export const MAX_CANCELLATION_REASON_LENGTH = 500;
const UNIT_PRICE_REQUIRED = "UNIT_PRICE_REQUIRED";
const TOTAL_COST_ZERO = "TOTAL_COST_ZERO";

/** A product's private note: the same ceiling the stores and deliveries notes use. */
export const MAX_PRODUCT_NOTE_LENGTH = 2000;
// Upper bound on line items per order write. Guards the DB and downstream loops against an
// unbounded array from a tampered client payload; far above any realistic single-order size.
const MAX_ORDER_ITEMS = 200;
/** Upper bound on the payments one new order may carry, the most a reading of its photos can return. */
const MAX_ORDER_PAYMENTS = 60;

const currencyCodeSchema = z
  .string()
  .length(3)
  .refine((code) => isAllowedCollectorBaseCurrency(code), { message: "INVALID_CURRENCY" });

const nonNegativeTotalSchema = z
  .number()
  .int({ message: "TOTAL_COST_MUST_BE_INTEGER" })
  .min(0, { message: "TOTAL_COST_TOO_LOW" })
  .max(MAX_TOTAL_COST, { message: "TOTAL_COST_TOO_HIGH" });

const paymentAmountSchema = z
  .number()
  .int({ message: "AMOUNT_MUST_BE_INTEGER" })
  .min(MIN_PAYMENT_AMOUNT, { message: "AMOUNT_TOO_LOW" })
  .max(MAX_PAYMENT_AMOUNT, { message: "AMOUNT_TOO_HIGH" });

export const exchangeRateSchema = z
  .number()
  .min(MIN_EXCHANGE_RATE, { message: "EXCHANGE_RATE_TOO_LOW" })
  .max(MAX_EXCHANGE_RATE, { message: "EXCHANGE_RATE_TOO_HIGH" })
  // String round-trip instead of multipleOf: float modulo on 1e-6 steps produces
  // false negatives for values that are exactly representable at 6 decimals.
  .refine((value) => Number(value.toFixed(EXCHANGE_RATE_MAX_DECIMALS)) === value, {
    message: "EXCHANGE_RATE_INVALID_PRECISION",
  });

export const orderItemRowSchema = z.object({
  name: z.string().min(1, { message: "ITEM_NAME_REQUIRED" }).max(500, { message: "ITEM_NAME_TOO_LONG" }),
  quantity: z.number().int({ message: "QUANTITY_MUST_BE_INTEGER" }).min(1, { message: "QUANTITY_TOO_LOW" }),
  unitPrice: z
    .number()
    .int({ message: "UNIT_PRICE_MUST_BE_INTEGER" })
    .min(0, { message: "UNIT_PRICE_TOO_LOW" })
    .nullable()
    .optional(),
  // Catalog membership is enforced at write time against the DB
  // (findInvalidProductTypeKey); this bound only rejects oversized payloads early.
  productTypeKey: z.string().max(64, { message: "PRODUCT_TYPE_KEY_TOO_LONG" }).nullable().optional(),
  position: z.number().int().min(1, { message: "POSITION_TOO_LOW" }),
});

/**
 * Money handed over at the moment the order is created (a deposit, a first instalment). Optional:
 * an order with nothing paid yet is the common case. It becomes a store payment declared entirely
 * against the new order, inside the same transaction that creates it.
 */
const initialPaymentSchema = z.object({
  amount: paymentAmountSchema,
  paymentDate: domainDateSchema.refine((date) => date <= new Date(), { message: "PAYMENT_DATE_IN_FUTURE" }),
  /**
   * How much of the advance the collector declared against each product, keyed by the product's
   * `position` in this same payload because the products have no ids until the create transaction
   * commits. Absent means "split it for me": the write path apportions the advance by remaining
   * capacity, the same rule every shared payment follows. Present, it must account for the whole
   * advance (checked below), so nothing is left for the automatic split to place.
   */
  lines: z
    .array(
      z.object({
        position: z.number().int().min(1, { message: "POSITION_TOO_LOW" }),
        amountMinor: z.number().int().min(1, { message: "AMOUNT_TOO_LOW" }).max(MAX_PAYMENT_AMOUNT),
      }),
    )
    .min(1)
    .max(MAX_ORDER_ITEMS, { message: "TOO_MANY_ITEMS" })
    .optional(),
});

/**
 * A per-product split of the advance has to be one the write path can honour as written: every
 * line names a product of this payload once, no line asks a product for more than its own price,
 * and the lines add up to the advance exactly. Refusing here keeps the collector's declaration from
 * being silently re-split by the automatic rule.
 */
function initialPaymentLinesRefinement(
  data: {
    currencyCode: string;
    totalCost: number;
    items: { position: number; quantity: number; unitPrice?: number | null }[];
    initialPayment?: { amount: number; lines?: { position: number; amountMinor: number }[] };
    payments?: { amount: number; lines?: { position: number; amountMinor: number }[] }[];
  },
  ctx: z.RefinementCtx,
) {
  const declared = declaredPayments(data).filter(({ payment }) => payment.lines);
  if (!declared.length) return;
  // A discount or surcharge changes the capacity of each line. Use the write path's rounding.
  const items = [...data.items].sort((a, b) => a.position - b.position);
  let totals: number[];
  try {
    totals = allocateProducts(
      data.totalCost,
      data.currencyCode,
      items.map((item) => ({ ...item, id: String(item.position), unitPrice: item.unitPrice ?? null })),
      [],
    ).totals;
  } catch {
    ctx.addIssue({ code: "custom", path: [...declared[0].path, "lines"], message: "INITIAL_PAYMENT_LINE_INVALID" });
    return;
  }
  // Several payments share the same products, so each takes from what the ones before it left.
  const leftByPosition = new Map(items.map((item, index) => [item.position, totals[index]]));
  for (const { payment, path } of declared) {
    const lines = payment.lines ?? [];
    const seen = new Set<number>();
    lines.forEach((line, index) => {
      const left = leftByPosition.get(line.position);
      if (left === undefined || seen.has(line.position)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [...path, "lines", index, "position"],
          message: "INITIAL_PAYMENT_LINE_INVALID",
        });
      } else if (line.amountMinor > left) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [...path, "lines", index, "amountMinor"],
          message: "INITIAL_PAYMENT_LINE_EXCEEDS_PRODUCT",
        });
      } else leftByPosition.set(line.position, left - line.amountMinor);
      seen.add(line.position);
    });
    if (lines.reduce((sum, line) => sum + line.amountMinor, 0) !== payment.amount) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [...path, "lines"],
        message: "INITIAL_PAYMENT_LINES_MISMATCH",
      });
    }
  }
}

export const orderCreateSchema = z
  .object({
    storeId: z.string().cuid({ message: "INVALID_STORE_ID" }),
    orderDate: domainDateSchema,
    expectedDeliveryFrom: domainDateSchema.nullable().optional(),
    expectedDeliveryTo: domainDateSchema.nullable().optional(),
    currencyCode: currencyCodeSchema,
    exchangeRate: exchangeRateSchema.nullable().optional(),
    // Zero is legal: a purchase made only of gifts costs nothing.
    totalCost: nonNegativeTotalSchema,
    /** The collector says these prices are not final yet. Stored as an estimate, never as a new amount. */
    pricesApproximate: z.boolean().optional(),
    /** Names one save of the form, so sending it again returns the purchase it already created. */
    submissionKey: z.uuid().toLowerCase().optional(),
    note: z.string().max(MAX_PRODUCT_NOTE_LENGTH).nullable().optional(),
    items: z.array(orderItemRowSchema).min(1).max(MAX_ORDER_ITEMS, { message: "TOO_MANY_ITEMS" }),
    initialPayment: initialPaymentSchema.optional(),
    /** Several payments of different days, read from the photos of one purchase. Replaces `initialPayment`. */
    payments: z.array(initialPaymentSchema).min(1).max(MAX_ORDER_PAYMENTS, { message: "TOO_MANY_PAYMENTS" }).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.expectedDeliveryFrom && data.expectedDeliveryTo) {
      if (data.expectedDeliveryTo < data.expectedDeliveryFrom) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["expectedDeliveryTo"],
          message: "DELIVERY_TO_BEFORE_FROM",
        });
      }
    }
    if (data.initialPayment && data.payments) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["payments"], message: "PAYMENTS_DECLARED_TWICE" });
    }
    const declared = declaredPayments(data);
    if (declared.length && declared.reduce((sum, { payment }) => sum + payment.amount, 0) > data.totalCost) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [...declared[0].path, "amount"],
        message: "INITIAL_PAYMENT_EXCEEDS_TOTAL",
      });
    }
    for (const { payment, path } of declared) {
      if (payment.paymentDate < data.orderDate) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [...path, "paymentDate"], message: "DATE_BEFORE_ORDER" });
      }
    }
    if (isZeroTotalWithPrices(data.totalCost, data.items)) {
      // The total is what is wrong here, so it is named alone, before any price it fails to cover.
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["totalCost"], message: TOTAL_COST_ZERO });
    } else {
      for (const index of findUncoveredLines(data.totalCost, data.currencyCode, data.items)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["items", index, "unitPrice"],
          message: UNIT_PRICE_REQUIRED,
        });
      }
    }
    initialPaymentLinesRefinement(data, ctx);
    zeroDecimalAmountRefinement(data, ctx);
  });

/** Whether a create payload was refused over a product the total leaves nothing for. */
export function isUnitPriceRequired(error: z.ZodError): boolean {
  return error.issues.some((issue) => issue.message === UNIT_PRICE_REQUIRED);
}

/** Whether a create payload was refused over a total of zero beside a product with a price. */
export function isTotalCostZero(error: z.ZodError): boolean {
  return error.issues.some((issue) => issue.message === TOTAL_COST_ZERO);
}

export const orderItemEditRowSchema = orderItemRowSchema.extend({
  id: z.string().cuid().optional(),
});

export const orderEditSchema = z
  .object({
    storeId: z.string().cuid({ message: "INVALID_STORE_ID" }).optional(),
    orderDate: domainDateSchema.optional(),
    expectedDeliveryFrom: domainDateSchema.nullable().optional(),
    expectedDeliveryTo: domainDateSchema.nullable().optional(),
    currencyCode: currencyCodeSchema.optional(),
    exchangeRate: exchangeRateSchema.nullable().optional(),
    totalCost: nonNegativeTotalSchema.optional(),
    totalConfirmed: z.boolean().optional(),
    note: z.string().max(MAX_PRODUCT_NOTE_LENGTH).nullable().optional(),
    items: z.array(orderItemEditRowSchema).max(MAX_ORDER_ITEMS, { message: "TOO_MANY_ITEMS" }).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.expectedDeliveryFrom && data.expectedDeliveryTo) {
      if (data.expectedDeliveryTo < data.expectedDeliveryFrom) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["expectedDeliveryTo"],
          message: "DELIVERY_TO_BEFORE_FROM",
        });
      }
    }
    zeroDecimalAmountRefinement(data, ctx);
  });

/**
 * What happens to the money already declared against an order when it is cancelled. Under
 * store-level payments the payment itself is never destroyed by a cancellation, only its
 * declaration: `lost` leaves the declarations attached to the cancelled order (the money is gone,
 * and the dashboard reads it as such), `credit` removes them so the money returns to the store's
 * undeclared pool, available to cover another order.
 */
export const CANCEL_PAYMENTS_CHOICES = ["lost", "credit"] as const;
export type CancelPaymentsChoice = (typeof CANCEL_PAYMENTS_CHOICES)[number];

export const cancelPaymentsChoiceSchema = z.enum(CANCEL_PAYMENTS_CHOICES).default("lost");

export const orderCancelSchema = z.object({
  orderId: z.string().cuid({ message: "INVALID_ORDER_ID" }),
  paymentsChoice: cancelPaymentsChoiceSchema,
  confirmedPaidMinor: z.number().int().nonnegative().optional(),
});

export const orderReactivateSchema = z.object({
  orderId: z.string().cuid({ message: "INVALID_ORDER_ID" }),
});

/** The product modal's inline note: `null` (or blank, once trimmed) clears it. */
export const productNoteSaveSchema = z.object({
  orderId: z.string().cuid({ message: "INVALID_ORDER_ID" }),
  note: z.string().max(MAX_PRODUCT_NOTE_LENGTH).nullable(),
});

/** Upper bound on declaration lines per payment. Guards against a tampered client payload. */
const MAX_PAYMENT_ALLOCATIONS = 200;

/**
 * One product's share of an order payment, as the order detail's breakdown emits it.
 *
 * No `orderId`: on this surface the whole payment lands on one order by construction, so the only
 * thing a line adds is which product it covers. Each declaration must carry a positive amount.
 * The mutation derives the residual as `amount - sum` so it agrees with the amount actually paid.
 */
const orderPaymentAllocationSchema = z.object({
  orderItemId: z.string().cuid({ message: "INVALID_ITEM_ID" }),
  amountMinor: z.number().int().min(1).max(MAX_PAYMENT_AMOUNT),
});

export const orderPaymentCreateSchema = z.object({
  orderId: z.string().cuid({ message: "INVALID_ORDER_ID" }),
  amount: paymentAmountSchema,
  paymentDate: domainDateSchema.refine((d) => d <= new Date(), { message: "PAYMENT_DATE_IN_FUTURE" }),
  allocations: z.array(orderPaymentAllocationSchema).max(MAX_PAYMENT_ALLOCATIONS).optional(),
});

/** Deletes a whole store payment (and every allocation hanging off it) from the store detail
    "Pagos a esta tienda" list — the collector is taking the money itself back, not just a declaration. */
export const storePaymentDeleteSchema = z.object({
  paymentId: z.string().cuid({ message: "INVALID_PAYMENT_ID" }),
});

export const orderItemDeleteSchema = z.object({
  itemId: z.string().cuid({ message: "INVALID_ITEM_ID" }),
  orderId: z.string().cuid({ message: "INVALID_ORDER_ID" }),
});

export type OrderCreateInput = z.infer<typeof orderCreateSchema>;
export type OrderEditInput = z.infer<typeof orderEditSchema>;

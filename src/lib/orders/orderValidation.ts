import { z } from "zod";
import { isAllowedCollectorBaseCurrency } from "@/lib/catalog/collectorCountries";
import { isWholeMajorAmount, isZeroDecimalCurrency } from "@/lib/currency";
import { allocateProducts } from "./productAllocation";
import { domainDateSchema } from "@/lib/domainDateSchema";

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
  if (data.initialPayment && !isWholeMajorAmount(data.initialPayment.amount)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["initialPayment", "amount"],
      message: "AMOUNT_FRACTIONAL_SUBUNITS",
    });
  }
  data.initialPayment?.lines?.forEach((line, index) => {
    if (!isWholeMajorAmount(line.amountMinor)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["initialPayment", "lines", index, "amountMinor"],
        message: "AMOUNT_FRACTIONAL_SUBUNITS",
      });
    }
  });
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

const MIN_TOTAL_COST = 1;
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

/** A product's private note: the same ceiling the stores and deliveries notes use. */
export const MAX_PRODUCT_NOTE_LENGTH = 2000;
// Upper bound on line items per order write. Guards the DB and downstream loops against an
// unbounded array from a tampered client payload; far above any realistic single-order size.
const MAX_ORDER_ITEMS = 200;

const currencyCodeSchema = z
  .string()
  .length(3)
  .refine((code) => isAllowedCollectorBaseCurrency(code), { message: "INVALID_CURRENCY" });

const nonNegativeTotalSchema = z
  .number()
  .int({ message: "TOTAL_COST_MUST_BE_INTEGER" })
  .min(0, { message: "TOTAL_COST_TOO_LOW" })
  .max(MAX_TOTAL_COST, { message: "TOTAL_COST_TOO_HIGH" });

const totalCostSchema = nonNegativeTotalSchema.min(MIN_TOTAL_COST, { message: "TOTAL_COST_TOO_LOW" });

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
  },
  ctx: z.RefinementCtx,
) {
  const lines = data.initialPayment?.lines;
  if (!data.initialPayment || !lines) return;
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
    ctx.addIssue({ code: "custom", path: ["initialPayment", "lines"], message: "INITIAL_PAYMENT_LINE_INVALID" });
    return;
  }
  const totalByPosition = new Map(items.map((item, index) => [item.position, totals[index]]));
  const seen = new Set<number>();
  lines.forEach((line, index) => {
    const total = totalByPosition.get(line.position);
    if (total === undefined || seen.has(line.position)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["initialPayment", "lines", index, "position"],
        message: "INITIAL_PAYMENT_LINE_INVALID",
      });
    } else if (line.amountMinor > total) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["initialPayment", "lines", index, "amountMinor"],
        message: "INITIAL_PAYMENT_LINE_EXCEEDS_PRODUCT",
      });
    }
    seen.add(line.position);
  });
  const assigned = lines.reduce((sum, line) => sum + line.amountMinor, 0);
  if (assigned !== data.initialPayment.amount) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["initialPayment", "lines"],
      message: "INITIAL_PAYMENT_LINES_MISMATCH",
    });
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
    totalCost: totalCostSchema,
    note: z.string().max(MAX_PRODUCT_NOTE_LENGTH).nullable().optional(),
    items: z.array(orderItemRowSchema).min(1).max(MAX_ORDER_ITEMS, { message: "TOO_MANY_ITEMS" }),
    initialPayment: initialPaymentSchema.optional(),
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
    if (data.initialPayment && data.initialPayment.amount > data.totalCost) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["initialPayment", "amount"],
        message: "INITIAL_PAYMENT_EXCEEDS_TOTAL",
      });
    }
    if (data.initialPayment && data.initialPayment.paymentDate < data.orderDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["initialPayment", "paymentDate"],
        message: "DATE_BEFORE_ORDER",
      });
    }
    initialPaymentLinesRefinement(data, ctx);
    zeroDecimalAmountRefinement(data, ctx);
  });

export const photoOrderCreateSchema = orderCreateSchema.safeExtend({ totalCost: nonNegativeTotalSchema });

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
 * thing a line adds is WHICH product of it the money names. No zero either, for the same reason the
 * store sheet refuses one: a zero-amount declaration covers nothing, and the server refuses it. The
 * residual is not a line here at all; the mutation derives it as `amount - sum` so it can never
 * disagree with the amount actually paid.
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

const storePaymentAllocationSchema = z.strictObject({
  orderId: z.string().cuid({ message: "INVALID_ORDER_ID" }),
  orderItemId: z.string().cuid({ message: "INVALID_ITEM_ID" }).optional(),
  amountMinor: z.number().int().min(1).max(MAX_PAYMENT_AMOUNT),
});

/**
 * The deliberate "no sé todavía" amount (WO-09, `FR-05-58`/`FR-05-60`, `ADR 0033`), imitating
 * {@link paymentAmountSchema} but allowing 0 (the default, and the only legal value on any surface
 * that has not offered the "no sé todavía" action at all): the collector never TYPES this figure,
 * the store payment sheet only ever writes it as "the exact current remainder", but a crafted
 * client payload must still be bounded the same way any other minor-units amount on this boundary
 * is.
 */
const parkedAmountMinorSchema = z
  .number()
  .int({ message: "AMOUNT_MUST_BE_INTEGER" })
  .min(0, { message: "AMOUNT_TOO_LOW" })
  .max(MAX_PAYMENT_AMOUNT, { message: "AMOUNT_TOO_HIGH" });

/**
 * A payment to a store, with its optional "what this covers" declaration. `currencyCode` is
 * omitted when the store's standing orders agree on one; the mutation inherits it in that case and
 * refuses with `CURRENCY_REQUIRED` otherwise.
 *
 * `parkedAmountMinor` travels through this boundary (WO-09), but `requireFullAllocation` never
 * does: only `createStorePaymentAction` sets that flag, itself, after this schema has already
 * parsed the request, so a client can never request the hardened equality rule (or opt out of it).
 */
export const storePaymentCreateSchema = z.strictObject({
  applyCreditMinor: parkedAmountMinorSchema.optional(),
  storeId: z.string().cuid({ message: "INVALID_STORE_ID" }),
  amount: paymentAmountSchema,
  paymentDate: domainDateSchema.refine((d) => d <= new Date(), { message: "PAYMENT_DATE_IN_FUTURE" }),
  currencyCode: currencyCodeSchema.optional(),
  note: z.string().max(2000).nullable().optional(),
  allocations: z.array(storePaymentAllocationSchema).max(MAX_PAYMENT_ALLOCATIONS).optional(),
  productIds: z.array(z.string().cuid()).max(MAX_PAYMENT_ALLOCATIONS).optional(),
  parkedAmountMinor: parkedAmountMinorSchema.optional(),
});

export const productCreditSchema = storePaymentCreateSchema
  .pick({ storeId: true, amount: true, paymentDate: true })
  .extend({ productId: z.string().cuid(), currencyCode: currencyCodeSchema });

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

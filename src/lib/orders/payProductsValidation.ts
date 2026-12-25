import { z } from "zod";
import { isAllowedCollectorBaseCurrency } from "@/lib/catalog/collectorCountries";
import { domainDateSchema } from "@/lib/domainDateSchema";
import type { ItemDeliveryState } from "./orderState";
import { MAX_PAYMENT_AMOUNT } from "./orderValidation";
import type { PayableProductsResult } from "./payProducts.types";

export const paymentAttemptKeySchema = z.uuid().toLowerCase();
export const paymentStoreIdSchema = z.string().min(1).max(200);
const productId = z.string().min(1).max(200);
const currencyCode = z.string().length(3).refine(isAllowedCollectorBaseCurrency);
const amountMinor = z.int().positive().max(MAX_PAYMENT_AMOUNT);
// The coercing domain schema accepts unknown input, narrowed here to a real ISO day.
const isoDay: z.ZodType<unknown, string> = z.iso.date();
const paymentDate = isoDay.pipe(domainDateSchema).transform((date) => date.toISOString().slice(0, 10));
const MAX_LINES = 200;

export const payProductsSchema = z.strictObject({
  key: paymentAttemptKeySchema,
  storeId: paymentStoreIdSchema,
  currencyCode,
  paymentDate,
  lines: z
    .array(z.strictObject({ productId, amountMinor, balanceMinor: z.int().positive() }))
    .min(1)
    .max(MAX_LINES)
    .refine((lines) => new Set(lines.map((line) => line.productId)).size === lines.length)
    .refine((lines) => lines.reduce((sum, line) => sum + line.amountMinor, 0) <= MAX_PAYMENT_AMOUNT),
});

export const applyProductCreditSchema = z.strictObject({
  storeId: paymentStoreIdSchema,
  productId,
  currencyCode,
  amount: amountMinor,
});

// Strip private undo metadata when returning a persisted receipt to the client.
export const paymentReceiptSchema = z.object({
  storeId: paymentStoreIdSchema,
  currencyCode,
  paymentDate,
  totalMinor: amountMinor,
  lines: z
    .array(
      z.strictObject({
        productId,
        name: z.string(),
        amountMinor,
        lineTotalMinor: z.int().positive(),
        paidAfterMinor: z.int().positive(),
        deliveryId: z.string().nullable(),
      }),
    )
    .min(1)
    .max(MAX_LINES),
});

// These days come from the server as they are stored. They are read back exactly, not checked like
// one a collector enters: refusing an old row would hide the whole store.
const storedDay = z.iso.datetime().transform((value) => new Date(value));

/** The answer of the payable products endpoint, which travels as JSON. */
export const payableProductsResultSchema: z.ZodType<PayableProductsResult> = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    store: z
      .object({
        store: z.object({ id: z.string(), name: z.string() }),
        today: z.iso.date(),
        currencies: z.array(z.object({ currencyCode: z.string(), owedMinor: z.int(), unassignedMinor: z.int() })),
        products: z.array(
          z.object({
            id: z.string(),
            name: z.string(),
            quantity: z.number(),
            currencyCode: z.string(),
            lineTotalMinor: z.int().nullable(),
            paidMinor: z.int(),
            balanceMinor: z.int(),
            isEstimated: z.boolean(),
            canEditPrice: z.boolean(),
            isReceived: z.boolean(),
            deliveryState: z.enum([
              "open",
              "arrived_at_store",
              "in_transit",
              "delivered",
            ] satisfies ItemDeliveryState[]),
            purchaseDate: storedDay,
            expectedDeliveryFrom: storedDay.nullable(),
            expectedDeliveryTo: storedDay.nullable(),
          }),
        ),
      })
      .nullable(),
  }),
  z.object({ ok: z.literal(false), error: z.enum(["unauthorized", "server_error"]) }),
]);

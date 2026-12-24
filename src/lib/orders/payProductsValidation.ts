import { z } from "zod";
import { isAllowedCollectorBaseCurrency } from "@/lib/catalog/collectorCountries";
import { domainDateSchema } from "@/lib/domainDateSchema";
import { MAX_PAYMENT_AMOUNT } from "./orderValidation";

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

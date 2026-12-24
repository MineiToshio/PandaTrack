import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { applyProductCreditSchema, payProductsSchema } from "../payProductsValidation";
import { MAX_PAYMENT_AMOUNT } from "../orderValidation";

const line = { productId: "legacy_product", amountMinor: 10, balanceMinor: 10 };
const input = {
  key: randomUUID(),
  storeId: "store",
  currencyCode: "PEN",
  paymentDate: "2026-02-28",
  lines: [line],
};

it.each([
  { key: "invalid" },
  { currencyCode: "XXX" },
  { paymentDate: "2026-02-30" },
  { paymentDate: new Date("2026-02-28") },
  { paymentDate: "2026-02-28T00:00:00Z" },
  { userId: "intruder" },
  { declarePaidItemIds: [line.productId] },
  { lines: [] },
  { lines: [line, line] },
  { lines: [{ ...line, unknown: true }] },
  { lines: [{ ...line, settlesTarget: true }] },
  { lines: [{ ...line, amountMinor: 0 }] },
  { lines: [{ ...line, amountMinor: 1.5 }] },
  { lines: [{ ...line, balanceMinor: -1 }] },
  { lines: [line, { ...line, productId: "other", amountMinor: MAX_PAYMENT_AMOUNT }] },
  { lines: Array.from({ length: 201 }, (_, i) => ({ ...line, productId: String(i) })) },
])("rejects invalid payment input %#", (override) => {
  expect(payProductsSchema.safeParse({ ...input, ...override }).success).toBe(false);
});

it("accepts both upper bounds, preserves civil dates and normalizes UUID case", () => {
  const lines = Array.from({ length: 200 }, (_, i) => ({ ...line, productId: String(i), amountMinor: 1 }));
  lines[0].amountMinor = MAX_PAYMENT_AMOUNT - 199;
  const parsed = payProductsSchema.parse({ ...input, lines, key: input.key.toUpperCase() });
  expect(parsed).toEqual({ ...input, lines });
});

it("never lets a credit claim supply its own day", () => {
  const claim = { productId: line.productId, amount: 10, currencyCode: "PEN", storeId: "store" };
  expect(applyProductCreditSchema.safeParse(claim).success).toBe(true);
  expect(applyProductCreditSchema.safeParse({ ...claim, paymentDate: input.paymentDate }).success).toBe(false);
});

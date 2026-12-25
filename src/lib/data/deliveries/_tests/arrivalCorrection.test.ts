import { beforeEach, describe, expect, it, vi } from "vitest";
import { day, fakeArrivalLedger, USER } from "./fakeArrivalLedger";

const { db, recompute, measure, creditReceived } = vi.hoisted(() => ({
  db: {} as Record<string, unknown>,
  recompute: vi.fn(),
  measure: vi.fn(),
  creditReceived: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/data/progression/recompute", () => ({ recomputeUserProgress: recompute }));
vi.mock("../../progression/moneyPredicateAdapter", () => ({ batchFacts: async () => [] }));
vi.mock("@/lib/data/progression/accrual", async (original) => ({
  ...(await original<typeof import("@/lib/data/progression/accrual")>()),
  creditDeliveryReceived: creditReceived,
  creditOrdersCompleted: async () => 0,
  creditOrderPayment: async () => 0,
  measureProgression: measure,
}));

import { correctArrival, markDeliveryDelivered, reopenDelivery, undoArrival } from "../deliveryMutations";

const ARRIVED = day("2026-06-10");
const facts = (productIds: string[], overrides: object = {}) => ({
  productIds,
  receivedDate: ARRIVED,
  cost: 0,
  currencyCode: "PEN",
  exchangeRate: null,
  ...overrides,
});
/** A correction made while looking at a delivery with `from`. */
const correction = (from: string[], to: string[], overrides: object = {}) => ({
  ...facts(to, overrides),
  expected: facts(from),
});
const reverted = (result: Awaited<ReturnType<typeof undoArrival>>) => {
  if (!result.ok) throw new Error(result.error);
  return result.revertedSettlements;
};

let ledger: ReturnType<typeof fakeArrivalLedger>;
beforeEach(() => {
  vi.clearAllMocks();
  creditReceived.mockResolvedValue(0);
  ledger = fakeArrivalLedger();
  Object.assign(db, ledger.tx, { $transaction: ledger.$transaction });
  for (const id of ["a", "b", "c"]) ledger.product(id, 10000);
});

describe("undoArrival", () => {
  it("returns the products to pending and takes away only the money this arrival recorded", async () => {
    ledger.payment({ a: 4000 });
    ledger.payment({ b: 1500 }, { consumedBy: "d", extra: 500 });
    ledger.payment({ c: 3000 }, { settledByDeliveryId: "other" });
    ledger.delivery("d", ["a", "b"]);
    ledger.delivery("other", ["c"]);
    ledger.payment({ a: 6000 }, { settledByDeliveryId: "d" });
    ledger.payment({ b: 8500 }, { settledByDeliveryId: "d" });

    const money = reverted(await undoArrival("d", USER));

    expect(money).toMatchObject({ totalsByCurrency: { PEN: 14500 }, consumedByCurrency: { PEN: 1500 } });
    expect(money.payments).toHaveLength(2);
    expect([ledger.paidOn("a"), ledger.paidOn("b"), ledger.paidOn("c")]).toEqual([4000, 1500, 3000]);
    const { deliveries, links, payments } = ledger.snapshot();
    expect(payments.map((p) => p.amount)).toEqual([4000, 2000, 3000]);
    expect(deliveries.find((d) => d.id === "d")).toMatchObject({ status: "CANCELLED", receivedDate: ARRIVED });
    expect(links).toHaveLength(3);
    expect(recompute).toHaveBeenCalledWith(USER, undefined, null);
  });

  it("leaves the account exactly as it was when the undo is undone", async () => {
    ledger.product("usd", 5000, { currencyCode: "USD" });
    ledger.payment({ a: 4000 });
    ledger.delivery("d", ["a", "b", "usd"], { cost: 1200 });
    ledger.payment({ a: 6000, b: 10000 }, { settledByDeliveryId: "d", note: "  cash  ", exchangeRate: null });
    ledger.payment(
      { usd: 5000 },
      { settledByDeliveryId: "d", currencyCode: "USD", exchangeRate: "3.51230000", exchangeRateBaseCode: "PEN" },
    );
    const before = ledger.snapshot();

    const money = reverted(await undoArrival("d", USER));
    expect(money.totalsByCurrency).toEqual({ PEN: 16000, USD: 5000 });
    expect(ledger.snapshot()).not.toEqual(before);
    expect(await markDeliveryDelivered("d", USER, ARRIVED, { restore: money.payments })).toMatchObject({ ok: true });

    expect(ledger.snapshot()).toEqual(before);
    // Restoring adds no credit of its own, so the points have to be read again.
    expect(measure).toHaveBeenCalledTimes(1);
  });

  it("does it once: a second undo and a second restore are refused and write nothing", async () => {
    ledger.delivery("d", ["a"]);
    ledger.payment({ a: 10000 }, { settledByDeliveryId: "d" });
    const money = reverted(await undoArrival("d", USER));
    const undone = ledger.snapshot();
    expect(await undoArrival("d", USER)).toEqual({ ok: false, error: "INVALID_STATUS" });
    expect(ledger.snapshot()).toEqual(undone);

    const restore = () => markDeliveryDelivered("d", USER, ARRIVED, { restore: money.payments });
    expect(await restore()).toMatchObject({ ok: true });
    const restored = ledger.snapshot();
    expect(await restore()).toEqual({ ok: false, error: "INVALID_STATUS" });
    expect(ledger.snapshot()).toEqual(restored);
    expect(ledger.paidOn("a")).toBe(10000);
  });

  it.each([
    ["paid again meanwhile", () => ledger.payment({ a: 100 }), "INVALID_STATUS"],
    ["received in another delivery", () => ledger.delivery("later", ["a"]), "PRODUCTS_IN_OTHER_DELIVERY"],
    [
      "cancelled meanwhile",
      () => Object.assign(ledger.tx, { purchasedProduct: cancelledProducts() }),
      "PRODUCTS_IN_OTHER_DELIVERY",
    ],
  ])("refuses to restore a product %s", async (_case, change, error) => {
    ledger.delivery("d", ["a"]);
    ledger.payment({ a: 10000 }, { settledByDeliveryId: "d" });
    const money = reverted(await undoArrival("d", USER));
    change();
    const before = ledger.snapshot();

    expect(await markDeliveryDelivered("d", USER, ARRIVED, { restore: money.payments })).toEqual({ ok: false, error });
    expect(ledger.snapshot()).toEqual(before);
  });

  it("restores the same arrival only: not another day, and not as a fresh one", async () => {
    ledger.delivery("d", ["a"]);
    const money = reverted(await undoArrival("d", USER));
    const undone = ledger.snapshot();

    for (const attempt of [
      () => markDeliveryDelivered("d", USER, day("2026-06-11"), { restore: money.payments }),
      () => markDeliveryDelivered("d", USER, ARRIVED, { settleRemainder: true }),
      () => reopenDelivery("d", USER),
    ])
      expect(await attempt()).toEqual({ ok: false, error: "INVALID_STATUS" });
    expect(ledger.snapshot()).toEqual(undone);
  });

  it.each([
    ["was redirected to another product", { c: 10000 }, {}],
    ["is not fully assigned", { a: 9000 }, { extra: 1000 }],
  ])("refuses when a payment of the arrival %s", async (_case, lines, overrides) => {
    ledger.delivery("d", ["a"]);
    ledger.payment(lines, { settledByDeliveryId: "d", ...overrides });
    const before = ledger.snapshot();

    expect(await undoArrival("d", USER)).toEqual({ ok: false, error: "INVALID_STATUS" });
    expect(ledger.snapshot()).toEqual(before);
    expect(recompute).not.toHaveBeenCalled();
  });

  it("only undoes an arrival, and only the caller's", async () => {
    ledger.delivery("way", ["a"], { status: "IN_TRANSIT", receivedDate: null });
    ledger.delivery("d", ["b"]);
    expect(await undoArrival("way", USER)).toEqual({ ok: false, error: "INVALID_STATUS" });
    expect(await undoArrival("d", "someone-else")).toEqual({ ok: false, error: "DELIVERY_NOT_FOUND" });
  });
});

function cancelledProducts() {
  const read = ledger.tx.purchasedProduct.findMany;
  return {
    findMany: async (args: Parameters<typeof read>[0]) =>
      (await read(args)).map((row) => ({ ...row, cancelledAt: day("2026-06-20") })),
  };
}

describe("correctArrival", () => {
  it("takes out one product with its own payment and leaves the others to the cent", async () => {
    ledger.payment({ b: 2500 });
    ledger.delivery("d", ["a", "b", "c"]);
    ledger.payment({ a: 10000 }, { settledByDeliveryId: "d" });
    ledger.payment({ b: 7500 }, { settledByDeliveryId: "d" });
    ledger.payment({ c: 10000 }, { settledByDeliveryId: "d" });
    const before = ledger.snapshot();

    expect(await correctArrival("d", USER, correction(["a", "b", "c"], ["a", "c"]))).toEqual({
      ok: true,
      addedCount: 0,
      removedCount: 1,
      revertedTotals: [{ currencyCode: "PEN", amountMinor: 7500 }],
    });

    // What it had been paid before the arrival is still paid.
    expect([ledger.paidOn("a"), ledger.paidOn("b"), ledger.paidOn("c")]).toEqual([10000, 2500, 10000]);
    const after = ledger.snapshot();
    expect(after.payments).toEqual(before.payments.filter((p) => p.amount !== 7500));
    expect(after.links.map((l) => l.purchasedProductId)).toEqual(["a", "c"]);
    expect(after.deliveries[0].status).toBe("DELIVERED");
    expect(recompute).toHaveBeenCalledWith(USER, undefined, null);
  });

  it("reduces an older payment that covers several products by the removed part only", async () => {
    ledger.delivery("d", ["a", "b"]);
    const id = ledger.payment({ a: 10000, b: 6000 }, { settledByDeliveryId: "d" });

    expect(await correctArrival("d", USER, correction(["a", "b"], ["a"]))).toMatchObject({
      revertedTotals: [{ currencyCode: "PEN", amountMinor: 6000 }],
    });
    const { payments, allocations } = ledger.snapshot();
    expect(payments).toMatchObject([{ id, amount: 10000, paymentDate: ARRIVED }]);
    expect(allocations).toMatchObject([{ purchasedProductId: "a", amountMinor: 10000 }]);
  });

  it("never adds up what it reverts in different currencies", async () => {
    ledger.product("usd", 5000, { currencyCode: "USD" });
    ledger.delivery("d", ["a", "b", "usd"]);
    ledger.payment({ b: 10000 }, { settledByDeliveryId: "d" });
    ledger.payment({ usd: 5000 }, { settledByDeliveryId: "d", currencyCode: "USD" });

    expect(await correctArrival("d", USER, correction(["a", "b", "usd"], ["a"]))).toMatchObject({
      revertedTotals: [
        { currencyCode: "PEN", amountMinor: 10000 },
        { currencyCode: "USD", amountMinor: 5000 },
      ],
    });
  });

  it("keeps earlier credit applied to a product that is taken out", async () => {
    ledger.payment({ b: 3000 }, { consumedBy: "d", extra: 2000 });
    ledger.delivery("d", ["a", "b"]);
    const before = ledger.snapshot();

    expect(await correctArrival("d", USER, correction(["a", "b"], ["a"]))).toMatchObject({ revertedTotals: [] });
    expect(ledger.snapshot().payments).toEqual(before.payments);
    expect(ledger.snapshot().allocations).toEqual(before.allocations);
  });

  it("receives an added product without a payment and credits only what is new", async () => {
    ledger.delivery("d", ["a"]);
    ledger.payment({}, { extra: 9000 });

    expect(await correctArrival("d", USER, correction(["a"], ["a", "b"]))).toMatchObject({
      ok: true,
      addedCount: 1,
      removedCount: 0,
      revertedTotals: [],
    });
    expect(ledger.paidOn("b")).toBe(0);
    expect(ledger.snapshot().payments).toHaveLength(1);
    expect(creditReceived).toHaveBeenCalledTimes(1);
    expect(creditReceived.mock.calls[0][1]).toMatchObject({ deliveryId: "d", deliveredItemIds: ["b"] });
  });

  it("moves an unknown dispatch date with the arrival, and no payment date", async () => {
    ledger.delivery("d", ["a"]);
    ledger.payment({ a: 10000 }, { settledByDeliveryId: "d" });
    const { payments } = ledger.snapshot();
    const receivedDate = day("2026-06-05");

    expect(await correctArrival("d", USER, correction(["a"], ["a"], { receivedDate }))).toMatchObject({ ok: true });
    expect(ledger.snapshot().deliveries[0]).toMatchObject({ receivedDate, deliveryDate: receivedDate });
    expect(ledger.snapshot().payments).toEqual(payments);
  });

  it("keeps a dispatch date the collector did write", async () => {
    ledger.delivery("d", ["a"], { deliveryDate: day("2026-06-03") });
    const move = (iso: string) => correctArrival("d", USER, correction(["a"], ["a"], { receivedDate: day(iso) }));

    expect(await move("2026-06-02")).toEqual({ ok: false, error: "RECEIVED_BEFORE_SHIPPED" });
    expect(await move("2026-06-08")).toMatchObject({ ok: true });
    expect(ledger.snapshot().deliveries[0]).toMatchObject({ deliveryDate: day("2026-06-03") });
  });

  it("asks for a rate only when there is a foreign cost to convert", async () => {
    ledger.delivery("d", ["a"]);
    const inUsd = (overrides: object) =>
      correctArrival("d", USER, correction(["a"], ["a"], { currencyCode: "USD", ...overrides }));

    expect(await inUsd({ cost: 500 })).toEqual({ ok: false, error: "EXCHANGE_RATE_REQUIRED" });
    expect(await inUsd({ cost: 500, exchangeRate: 3.5 })).toMatchObject({ ok: true });
    expect(ledger.snapshot().deliveries[0]).toMatchObject({
      cost: 500,
      exchangeRate: 3.5,
      exchangeRateBaseCode: "PEN",
    });
  });

  it("accepts a foreign currency without a rate when nothing was paid for shipping", async () => {
    ledger.delivery("d", ["a"]);
    expect(await correctArrival("d", USER, correction(["a"], ["a"], { currencyCode: "USD" }))).toMatchObject({
      ok: true,
    });
  });

  it.each([
    ["no products", [], {}, "NO_PRODUCTS_SELECTED"],
    ["a future date", ["a"], { receivedDate: day("2999-01-01") }, "RECEIVED_DATE_IN_FUTURE"],
    ["a date before the purchase", ["a"], { receivedDate: day("2026-04-30") }, "RECEIVED_BEFORE_PURCHASE"],
    ["a product of another store", ["a", "foreign"], {}, "PRODUCTS_FROM_DIFFERENT_STORE"],
    ["a product already on its way", ["a", "c"], {}, "PRODUCT_NOT_ELIGIBLE"],
    ["a cancelled product", ["a", "gone"], {}, "PRODUCT_NOT_ELIGIBLE"],
    ["an unknown product", ["a", "nobody"], {}, "PRODUCT_NOT_ELIGIBLE"],
  ])("refuses %s before writing anything", async (_case, to, overrides, error) => {
    ledger.product("foreign", 100, { storeId: "s2" });
    ledger.product("gone", 100, { cancelledAt: ARRIVED });
    ledger.delivery("way", ["c"], { status: "IN_TRANSIT", receivedDate: null });
    ledger.delivery("d", ["a", "b"]);
    ledger.payment({ b: 10000 }, { settledByDeliveryId: "d" });
    const before = ledger.snapshot();

    expect(await correctArrival("d", USER, correction(["a", "b"], to, overrides))).toEqual({ ok: false, error });
    expect(ledger.snapshot()).toEqual(before);
    expect(recompute).not.toHaveBeenCalled();
  });

  it("refuses to take out a product whose payment no longer matches the arrival", async () => {
    ledger.delivery("d", ["a", "b"]);
    ledger.payment({ b: 9000 }, { settledByDeliveryId: "d", extra: 1000 });
    const before = ledger.snapshot();

    expect(await correctArrival("d", USER, correction(["a", "b"], ["a"]))).toEqual({
      ok: false,
      error: "INVALID_STATUS",
    });
    expect(ledger.snapshot()).toEqual(before);
  });

  it("lets one of two corrections win and tells the other what happened", async () => {
    ledger.delivery("d", ["a", "b", "c"]);
    ledger.payment({ b: 10000 }, { settledByDeliveryId: "d" });
    ledger.payment({ c: 10000 }, { settledByDeliveryId: "d" });

    expect(await correctArrival("d", USER, correction(["a", "b", "c"], ["a", "c"]))).toMatchObject({ ok: true });
    const winner = ledger.snapshot();
    // The other tab still sees all three, and would bring "b" back while taking "c" out.
    expect(await correctArrival("d", USER, correction(["a", "b", "c"], ["a", "b"]))).toEqual({
      ok: false,
      error: "ARRIVAL_CHANGED",
    });
    expect(ledger.snapshot()).toEqual(winner);
  });

  it("does nothing more when the same correction is sent twice", async () => {
    ledger.delivery("d", ["a", "b"]);
    ledger.payment({ b: 10000 }, { settledByDeliveryId: "d" });
    const send = () => correctArrival("d", USER, correction(["a", "b"], ["a"]));

    expect(await send()).toMatchObject({ removedCount: 1 });
    const once = ledger.snapshot();
    expect(await send()).toEqual({ ok: true, addedCount: 0, removedCount: 0, revertedTotals: [] });
    expect(ledger.snapshot()).toEqual(once);
  });

  it("only corrects an arrival", async () => {
    ledger.delivery("d", ["a", "b"], { status: "IN_TRANSIT", receivedDate: null });
    expect(await correctArrival("d", USER, correction(["a", "b"], ["a"]))).toEqual({
      ok: false,
      error: "INVALID_STATUS",
    });
  });
});

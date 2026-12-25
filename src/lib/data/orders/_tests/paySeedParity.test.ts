import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toLatestProduct, toProductDetail } from "@/app/[locale]/(app)/orders/_utils/productDetail";
import type { PayableProduct } from "@/lib/orders/payProducts.types";
import { buildPaySeed } from "@/lib/orders/payProductsSeed";
import { showReadStore } from "@/lib/orders/payProductsShownStore";
import { day, fakeAccount, USER, type CashSpec, type ProductSpec } from "./fakeAccount";

const db = vi.hoisted(() => ({}) as Record<string, unknown>);
vi.mock("@/lib/prisma", () => ({ prisma: db }));

import { getPendingProductsByStore, type ProductView } from "../pendingProductsByStoreQueries";
import { getPayableProducts } from "../productPaymentQueries";
import { readProducts } from "../productQueries";

/**
 * The payment screen opens with what the Orders list knows and then reads the store. Both paths run
 * here over the same account, each through its own queries: a rule they do not share would show the
 * collector one amount and then another.
 */

const TODAY = "2026-07-10";
const today = day(TODAY);
const EVERYTHING: ProductView[] = ["pending", "received", "cancelled"];

function serve(products: ProductSpec[], cash: CashSpec[] = []) {
  Object.assign(db, fakeAccount(products, cash), {
    user: { findUnique: async () => ({ timezone: "UTC" }) },
    $transaction: async (work: (tx: unknown) => unknown) => work(db),
  });
}

async function readBoth(scope: Omit<Parameters<typeof getPendingProductsByStore>[1], "today"> = {}, storeId = "s1") {
  const [groups, read] = await Promise.all([
    getPendingProductsByStore(USER, { ...scope, today }),
    getPayableProducts(USER, storeId),
  ]);
  const group = groups.find(({ store }) => store.id === storeId);
  // The list never offers a price to edit: whether it can still be is the server's to say.
  const shown = read && showReadStore(read);
  return {
    seed: group ? buildPaySeed(group, today) : null,
    read: shown && { ...shown, products: shown.products.map((product) => ({ ...product, canEditPrice: false })) },
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${TODAY}T15:00:00.000Z`) });
  return () => vi.useRealTimers();
});

/** Cents included, except where the currency has none. */
const amountIn = (currency: string, minor: number) => (currency === "JPY" ? minor * 100 : minor);
const amount = fc.integer({ min: 1, max: 9999 });
const date = fc.constantFrom(undefined, "2026-07-01", "2026-07-20", "2026-09-05");
const productSpec = fc
  .record({
    total: fc.oneof({ weight: 1, arbitrary: fc.constant(0) }, { weight: 6, arbitrary: amount }),
    paidShare: fc.constantFrom(0, 0, 0.5, 1),
    currency: fc.constantFrom("PEN", "PEN", "USD", "JPY"),
    state: fc.constantFrom<NonNullable<ProductSpec["state"]>>("open", "ready", "transit", "received", "cancelled"),
    isEstimated: fc.boolean(),
    from: date,
    to: date,
    parcel: fc.record({ from: date, to: date }),
  })
  .map(({ paidShare, ...spec }) => {
    const paid = amountIn(spec.currency, Math.floor(spec.total * paidShare));
    return {
      ...spec,
      total: amountIn(spec.currency, spec.total),
      paid: paid > 0 ? [{ amount: paid, on: "2026-06-01" }] : [],
    };
  });
const cashSpec = fc
  .record({ currency: fc.constantFrom("PEN", "USD", "JPY"), amount })
  .map((spec) => ({ ...spec, amount: amountIn(spec.currency, spec.amount) }));
const account = fc.record({
  products: fc
    .array(productSpec, { minLength: 1, maxLength: 9 })
    .map((specs) => specs.map((spec, index): ProductSpec => ({ ...spec, id: `p${index}` }))),
  cash: fc.array(cashSpec, { maxLength: 2 }),
});

describe("what the list knows about paying a store, next to what the server reads", () => {
  it("is the same store, in the same order, when the list has no filter", async () => {
    await fc.assert(
      fc.asyncProperty(account, async ({ products, cash }) => {
        serve(products, cash);
        const { seed, read } = await readBoth({ views: EVERYTHING });
        if (seed) expect(seed).toEqual({ ...read, isUnread: true, isFromList: true });
        else expect(read?.products ?? []).toEqual([]);
      }),
      { numRuns: 300 },
    );
  });

  it("waits for the server about a product that changed lists between their two reads", async () => {
    await fc.assert(
      fc.asyncProperty(account, async ({ products, cash }) => {
        const moved: ProductSpec = { id: "moved", total: 4099, paid: [{ amount: 1050, on: "2026-06-01" }] };
        serve([...products, moved], cash);
        const [before] = await getPendingProductsByStore(USER, { views: EVERYTHING, today });
        serve([...products, { ...moved, state: "received" }], cash);
        const [after] = await getPendingProductsByStore(USER, { views: EVERYTHING, today });
        const seed = buildPaySeed({ ...after, pendingProducts: before.pendingProducts }, today);
        const { read } = await readBoth({ views: EVERYTHING });
        expect(read?.products.map(({ id }) => id)).toContain("moved");
        expect(seed?.products ?? []).toEqual(read?.products.filter(({ id }) => id !== "moved"));
        if (seed) expect(seed.areFiguresKnown).toBe(false);
      }),
      { numRuns: 150 },
    );
  });

  it("states a product read on its own as the server does, whatever the list held", async () => {
    await fc.assert(
      fc.asyncProperty(account, fc.nat(), async ({ products, cash }, pick) => {
        const { id } = products[pick % products.length];
        // The list is from before: nothing was paid yet, and nothing had moved.
        serve(
          products.map((product) => ({ ...product, paid: [], state: "open" as const })),
          cash,
        );
        const [stale] = await getPendingProductsByStore(USER, { views: EVERYTHING, today });
        serve(products, cash);
        const latest = (await readProducts(USER, { id }))[0];
        if (latest.cancelledAt) return;
        const seed = buildPaySeed(stale, today, toLatestProduct(toProductDetail(latest, [])));
        const { read } = await readBoth({ views: EVERYTHING });
        const find = (list?: PayableProduct[]) => list?.find((product) => product.id === id);
        expect(find(seed?.products)).toEqual(find(read?.products));
      }),
      { numRuns: 200 },
    );
  });

  it.each([
    ["only what is pending", { views: ["pending"] }],
    ["only what was received", { views: ["received"] }],
    ["only what has a balance", { views: EVERYTHING, balance: true }],
    ["only what is at the store", { ready: true }],
  ] satisfies [string, Parameters<typeof readBoth>[0]][])(
    "never states an amount or a figure the server denies, listing %s",
    async (_name, scope) => {
      await fc.assert(
        fc.asyncProperty(account, async ({ products, cash }) => {
          serve(products, cash);
          const { seed, read } = await readBoth(scope);
          if (!seed) return;
          const known = new Set(seed.products.map(({ id }) => id));
          expect(seed.products).toEqual(read?.products.filter(({ id }) => known.has(id)));
          if (seed.areFiguresKnown) expect(seed.figures).toEqual(read?.figures);
        }),
        { numRuns: 150 },
      );
    },
  );

  it("covers each case that changes what can be paid", async () => {
    serve(
      [
        { id: "partial", total: 5000, paid: [{ amount: 2000, on: "2026-06-01" }], to: "2026-08-01" },
        { id: "paid", total: 5000, paid: [{ amount: 5000, on: "2026-06-01" }] },
        { id: "unpriced", total: 0, isEstimated: true },
        { id: "gift", total: 0 },
        { id: "estimated", total: 700, isEstimated: true, to: "2026-07-15" },
        { id: "transit", total: 900, currency: "USD", state: "transit", parcel: { to: "2026-07-12" } },
        { id: "received", total: 4000, state: "received", paid: [{ amount: 1000, on: "2026-06-01" }] },
        { id: "cancelled", total: 4000, state: "cancelled" },
      ],
      [{ amount: 600 }],
    );
    const { seed } = await readBoth({ views: EVERYTHING });
    expect(seed?.products).toMatchObject([
      { id: "transit", balanceMinor: 900, canEditPrice: false, expectedDeliveryTo: day("2026-07-12") },
      { id: "estimated", balanceMinor: 700, isEstimated: true, canEditPrice: false },
      { id: "partial", balanceMinor: 3000, paidMinor: 2000 },
      { id: "unpriced", lineTotalMinor: null, balanceMinor: 0 },
      { id: "received", balanceMinor: 3000, isReceived: true, canEditPrice: false },
    ]);
    expect(seed).toMatchObject({
      today: TODAY,
      areFiguresKnown: true,
      figures: [
        { currencyCode: "PEN", owedMinor: 3700, unrecordedMinor: 3000, unassignedMinor: 600 },
        { currencyCode: "USD", owedMinor: 900, unrecordedMinor: 0, unassignedMinor: 0 },
      ],
    });
  });

  it("states the store's money only while the product read later agrees about it", async () => {
    serve([{ id: "a", total: 10000 }], [{ amount: 10000 }]);
    const [group] = await getPendingProductsByStore(USER, { views: EVERYTHING, today });
    const [latest] = await readProducts(USER, { id: "a" });
    const credit = { storeId: "s1", currencyCode: "PEN", paymentId: "c", paymentDate: today, remainderMinor: 10000 };
    const known = (credits: (typeof credit)[]) =>
      buildPaySeed(group, today, toLatestProduct(toProductDetail(latest, credits)))?.areFiguresKnown;
    expect(known([credit])).toBe(true);
    // The credit was removed after the list loaded: it must not be said to cover the debt.
    expect(known([])).toBe(false);
  });

  it("holds the figures back while the list leaves out something with a balance", async () => {
    serve([
      { id: "a", total: 5000 },
      { id: "r", total: 4000, state: "received" },
    ]);
    const { seed } = await readBoth();
    expect(seed).toMatchObject({ products: [{ id: "a" }], areFiguresKnown: false, hasSearch: true });
  });
});

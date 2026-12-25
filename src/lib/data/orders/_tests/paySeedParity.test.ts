import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildPaySeed } from "@/lib/orders/payProductsSeed";
import { showReadStore } from "@/lib/orders/payProductsShownStore";
import { day, fakeAccount, USER, type CashSpec, type ProductSpec } from "./fakeAccount";

const db = vi.hoisted(() => ({}) as Record<string, unknown>);
vi.mock("@/lib/prisma", () => ({ prisma: db }));

import { getPendingProductsByStore, type ProductView } from "../pendingProductsByStoreQueries";
import { getPayableProducts } from "../productPaymentQueries";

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
  return { seed: group ? buildPaySeed(group, today) : null, read: read && showReadStore(read) };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${TODAY}T15:00:00.000Z`) });
  return () => vi.useRealTimers();
});

const amount = fc.integer({ min: 1, max: 90 }).map((units) => units * 100);
const date = fc.constantFrom(undefined, "2026-07-01", "2026-07-20", "2026-09-05");
const productSpec = fc
  .record({
    total: fc.oneof({ weight: 1, arbitrary: fc.constant(0) }, { weight: 6, arbitrary: amount }),
    paidShare: fc.constantFrom(0, 0, 0.5, 1),
    currency: fc.constantFrom("PEN", "PEN", "USD"),
    state: fc.constantFrom<NonNullable<ProductSpec["state"]>>("open", "ready", "transit", "received", "cancelled"),
    isEstimated: fc.boolean(),
    from: date,
    to: date,
    parcel: fc.record({ from: date, to: date }),
  })
  .map(({ paidShare, ...spec }) => {
    const paid = Math.floor((spec.total * paidShare) / 100) * 100;
    return { ...spec, paid: paid > 0 ? [{ amount: paid, on: "2026-06-01" }] : [] };
  });
const cashSpec = fc.record({ currency: fc.constantFrom("PEN", "USD"), amount });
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
      { id: "estimated", balanceMinor: 700, isEstimated: true, canEditPrice: true },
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

  it("holds the figures back while the list leaves out something with a balance", async () => {
    serve([
      { id: "a", total: 5000 },
      { id: "r", total: 4000, state: "received" },
    ]);
    const { seed } = await readBoth();
    expect(seed).toMatchObject({ products: [{ id: "a" }], areFiguresKnown: false, hasSearch: true });
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseProductListing } from "@/app/[locale]/(app)/orders/_utils/productListing";
import { fakeAccount, day, USER, type ProductSpec, type ShippingSpec } from "@/lib/data/orders/_tests/fakeAccount";

const db = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
const preferences = vi.hoisted(() => ({ baseCurrencyCode: "PEN" as string | null, timezone: "UTC" }));
vi.mock("@/lib/prisma", () => ({
  prisma: new Proxy({}, { get: (_target, model: string) => db.current[model] }),
}));
vi.mock("@/lib/data/user-settings/userSettingsQueries", () => ({
  getCollectorPreferencesSnapshot: async () => ({ ...preferences, budgetAmount: null, budgetResetDayOfMonth: null }),
}));

import { getPendingProductsByStore } from "@/lib/data/orders/pendingProductsByStoreQueries";
import { getCashSummary, getDashboardData } from "../dashboardQueries";
import { rollUpToBaseCurrency } from "../dashboardRollup";

const TODAY = day("2026-07-15");

/** Every shape a due date can take around a July 15, in every state a product can be in. */
const PRODUCTS: ProductSpec[] = [
  { id: "openWindow", total: 1_100, from: "2026-07-01", to: "2026-07-20" },
  { id: "endsToday", total: 1_201, from: "2026-07-02", to: "2026-07-15" },
  { id: "late", total: 1_303, from: "2026-07-01", to: "2026-07-14", paid: [{ amount: 300, on: "2026-06-30" }] },
  { id: "lateOneDay", total: 1_407, from: "2026-06-03", storeId: "s2" },
  { id: "acrossPast", total: 1_511, from: "2026-06-20", to: "2026-07-25" },
  { id: "acrossNext", total: 1_613, from: "2026-07-28", to: "2026-08-04" },
  { id: "acrossLater", total: 1_709, from: "2026-08-30", to: "2026-09-10", paid: [{ amount: 9, on: "2026-07-01" }] },
  { id: "september", total: 1_811, from: "2026-09-01" },
  { id: "october", total: 1_901, from: "2026-10-31", to: "2026-11-15", storeId: "s2" },
  { id: "beyond", total: 2_003, from: "2026-11-01" },
  { id: "onlyEnd", total: 2_111, to: "2026-08-10" },
  { id: "noDate", total: 2_203, storeId: "s3" },
  { id: "readyLate", total: 2_309, from: "2026-05-01", state: "ready" },
  { id: "readyNoDate", total: 2_411, state: "ready", paid: [{ amount: 2_411, on: "2026-07-31" }] },
  // The forecast and the parcel disagree on purpose, in both directions.
  { id: "parcelLate", total: 2_503, from: "2026-08-01", state: "transit", parcel: { to: "2026-07-10" } },
  { id: "parcelOnTime", total: 2_609, from: "2026-05-01", state: "transit", parcel: { to: "2026-07-30" } },
  { id: "dollarsA", total: 101, currency: "USD", rate: 3.5, batchId: "usd", from: "2026-08-05" },
  { id: "dollarsB", total: 101, currency: "USD", rate: 3.5, batchId: "usd", from: "2026-08-05" },
  { id: "settled", total: 900, from: "2026-07-05", paid: [{ amount: 900, on: "2026-07-15" }] },
  { id: "received", total: 5_000, from: "2026-06-01", state: "received", paid: [{ amount: 1_000, on: "2026-07-03" }] },
  { id: "receivedEarlier", total: 700, state: "received", paid: [{ amount: 700, on: "2026-06-30" }] },
  { id: "cancelled", total: 800, from: "2026-07-01", state: "cancelled", paid: [{ amount: 400, on: "2026-07-04" }] },
];

function open(products: ProductSpec[] = PRODUCTS, shipping: ShippingSpec[] = []) {
  db.current = fakeAccount(products, shipping);
}

/** The products a link lists, read exactly as the Orders page reads them. */
async function listed(query: string): Promise<ProductSpec[]> {
  const params = new URLSearchParams(query);
  const raw = Object.fromEntries([...new Set(params.keys())].map((key) => [key, params.getAll(key)]));
  const groups = await getPendingProductsByStore(USER, {
    ...parseProductListing({ ...raw, ...single(params, ["balance", "ready", "delLate"]) }),
    today: TODAY,
  });
  const ids = groups.flatMap((group) =>
    [...group.pendingProducts, ...(group.historyProducts ?? [])].map((product) => product.itemId),
  );
  return ids.map((id) => PRODUCTS.find((product) => product.id === id)!);
}

function single(params: URLSearchParams, keys: string[]) {
  return Object.fromEntries(keys.flatMap((key) => (params.has(key) ? [[key, params.get(key)!]] : [])));
}

function inBase(products: ProductSpec[], amount: (product: ProductSpec) => number): number {
  return rollUpToBaseCurrency(
    products.map((product) => ({
      amountMinor: amount(product),
      batchId: product.batchId ?? product.id,
      currencyCode: product.currency ?? "PEN",
      exchangeRate: product.rate ?? null,
      exchangeRateBaseCode: product.rate ? "PEN" : null,
    })),
    "PEN",
  ).totalMinor;
}

const paidOf = (product: ProductSpec) => (product.paid ?? []).reduce((sum, payment) => sum + payment.amount, 0);
const balanceOf = (product: ProductSpec) => product.total - paidOf(product);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-07-15T12:00:00Z"));
  preferences.baseCurrencyCode = "PEN";
  open();
});
afterEach(() => vi.useRealTimers());

describe("a dated debt figure equals the sum of the list it links to", () => {
  it("for overdue, the current month and money without a date", async () => {
    const { cashObligations } = await getDashboardData(USER);
    const cases = [
      ["due=overdue", cashObligations.overdue.totalMinor],
      ["due=2026-07", cashObligations.currentMonth.totalMinor],
      ["due=none", cashObligations.noDateOutstanding.totalMinor],
      ["due=after-2026-10", cashObligations.laterOutstanding.totalMinor],
      ["view=pending&balance=true", cashObligations.totalOutstanding.totalMinor],
    ] as const;
    for (const [query, figure] of cases) {
      const products = await listed(query);
      expect(products.length, query).toBeGreaterThan(0);
      expect(inBase(products, balanceOf), query).toBe(figure);
    }
  });

  it("for each of the next three months, with no window in two of them", async () => {
    const { cashObligations } = await getDashboardData(USER);
    const seen: string[] = [];
    for (const { year, month, totalMinor } of cashObligations.upcomingMonths) {
      const products = await listed(`due=${year}-${String(month).padStart(2, "0")}`);
      expect(products.length).toBeGreaterThan(0);
      expect(inBase(products, balanceOf)).toBe(totalMinor);
      seen.push(...products.map((product) => product.id));
    }
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen).toContain("acrossLater");
  });

  it("calls overdue only what passed its last day, ready at the store included", async () => {
    const ids = (await listed("due=overdue")).map((product) => product.id).sort();
    expect(ids).toEqual(["late", "lateOneDay", "parcelOnTime", "readyLate"]);
    const { cashObligations } = await getDashboardData(USER);
    const overdue = cashObligations.upcomingPayments.filter((payment) => payment.dueState === "overdue");
    expect(overdue.map((payment) => payment.orderId).sort()).toEqual(ids);
  });

  it("never lists received or cancelled products by due date, whatever states the link asks for", async () => {
    for (const filter of ["due=overdue", "due=2026-07", "ready=true"]) {
      const ids = (await listed(`${filter}&view=all`)).map((product) => product.id);
      expect(ids.length).toBeGreaterThan(0);
      expect(ids).not.toEqual(expect.arrayContaining(["received"]));
      expect(ids).not.toEqual(expect.arrayContaining(["cancelled"]));
    }
  });
});

describe("the cash summary", () => {
  it("counts exactly the products each shortcut lists", async () => {
    const summary = await getCashSummary(USER);
    expect(summary.readyCount).toBe((await listed("view=pending&ready=true")).length);
    expect(summary.lateCount).toBe((await listed("view=pending&delLate=true")).length);
    expect(summary.withBalanceCount).toBe((await listed("view=pending&balance=true")).length);
    expect([summary.readyCount, summary.lateCount]).toEqual([2, 4]);
  });

  it("is the same object the dashboard carries", async () => {
    const [summary, dashboard] = await Promise.all([getCashSummary(USER), getDashboardData(USER)]);
    expect(dashboard.cashSummary).toEqual(summary);
    expect(summary.totalOutstanding).toEqual(dashboard.cashObligations.totalOutstanding);
    expect(summary.currentMonth).toEqual(dashboard.cashObligations.currentMonth);
    expect(summary.overdue).toEqual(dashboard.cashObligations.overdue);
    expect(summary.currentMonthDue).toBe("2026-07");
  });

  it("still counts without a base currency, and leaves the amounts empty", async () => {
    preferences.baseCurrencyCode = null;
    const summary = await getCashSummary(USER);
    expect(summary).toMatchObject({ baseCurrencyCode: null, readyCount: 2, lateCount: 4, hasProducts: true });
    expect(summary.totalOutstanding.totalMinor).toBe(0);
  });

  it("knows a collector whose products are all received from one who has none", async () => {
    open(PRODUCTS.filter((product) => product.state === "received"));
    expect(await getCashSummary(USER)).toMatchObject({ hasProducts: true, withBalanceCount: 0 });
    open([]);
    expect(await getCashSummary(USER)).toMatchObject({ hasProducts: false, withBalanceCount: 0 });
  });
});

describe("debt by store", () => {
  it("adds up to the total and to each store's own list", async () => {
    const { stores, cashObligations } = await getDashboardData(USER);
    expect(stores.reduce((sum, store) => sum + store.outstandingMinor, 0)).toBe(
      cashObligations.totalOutstanding.totalMinor,
    );
    expect(stores.map((store) => store.outstandingMinor)).toEqual(
      stores.map((store) => store.outstandingMinor).toSorted((a, b) => b - a),
    );
    for (const store of stores) {
      const products = await listed(`store=${store.storeId}&view=pending&balance=true`);
      expect(inBase(products, balanceOf)).toBe(store.outstandingMinor);
    }
  });
});

describe("what was paid in a period", () => {
  it("equals the payments of the listed products plus the shipping the figure names", async () => {
    open(PRODUCTS, [
      { id: "box", cost: 250, on: "2026-07-08" },
      { id: "before", cost: 999, on: "2026-06-30" },
    ]);
    const { spend } = await getDashboardData(USER);
    const products = await listed("view=pending&view=received&paidFrom=2026-07-01&paidTo=2026-07-31");
    const paidInJuly = (product: ProductSpec) =>
      (product.paid ?? []).reduce((sum, { amount, on }) => (on.startsWith("2026-07") ? sum + amount : sum), 0);

    expect(products.map((product) => product.id).sort()).toEqual(["acrossLater", "readyNoDate", "received", "settled"]);
    expect(spend.currentMonthDeliveriesMinor).toBe(250);
    expect(inBase(products, paidInJuly) + spend.currentMonthDeliveriesMinor).toBe(spend.currentMonthMinor);
  });

  it("takes one open end and never lists a cancelled product, whose payments the figure leaves out", async () => {
    const since = await listed("view=all&paidFrom=2026-07-15");
    expect(since.map((product) => product.id).sort()).toEqual(["readyNoDate", "settled"]);
    const until = await listed("view=all&paidTo=2026-06-30");
    expect(until.map((product) => product.id).sort()).toEqual(["late", "receivedEarlier"]);
    const july = await listed("view=all&paidFrom=2026-07-04&paidTo=2026-07-04");
    expect(july).toEqual([]);
  });
});

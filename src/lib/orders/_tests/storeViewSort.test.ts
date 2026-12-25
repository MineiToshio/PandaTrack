import { describe, expect, it } from "vitest";
import { parseStoreViewSort, sortStoreGroups, STORE_VIEW_SORT_VALUES } from "../storeViewSort";
import type { PendingProductRow, PendingProductsByStoreGroup } from "@/lib/data/orders/pendingProductsByStoreQueries";
import type { HistoryProductRow } from "@/lib/data/orders/productHistoryQueries";

function makeStore(id: string, name: string): PendingProductsByStoreGroup["store"] {
  return { id, slug: id, name, logoUrl: null, sellerType: "RETAILER", status: "APPROVED", removalReason: null };
}

function makeProduct(overrides: Partial<PendingProductRow> = {}): PendingProductRow {
  return {
    itemId: "item-1",
    name: "Product",
    quantity: 1,
    deliveryState: "open",
    unitPrice: 1000,
    allocatedMinor: 0,

    orderId: "order-1",
    orderHumanReadableId: "PED-001",
    orderDate: new Date("2026-01-01T00:00:00.000Z"),
    expectedDeliveryFrom: null,
    expectedDeliveryTo: null,
    orderAllocatedAmountMinor: 0,
    orderHasUndetailedMoney: false,
    orderTotalCost: 1000,
    orderItemCount: 1,
    currencyCode: "PEN",
    basePagableMinor: 1000,
    ...overrides,
  };
}

function makeHistory(overrides: Partial<HistoryProductRow> = {}): HistoryProductRow {
  return {
    itemId: "h-1",
    name: "Old product",
    quantity: 1,
    kind: "received",
    currencyCode: "PEN",
    totalMinor: 1000,
    isEstimated: false,
    paidMinor: 1000,
    orderDate: new Date("2022-03-03T00:00:00.000Z"),
    ...overrides,
  };
}

function makeGroup(
  store: PendingProductsByStoreGroup["store"],
  pendingProducts: PendingProductRow[],
  debts: PendingProductsByStoreGroup["debts"] = [],
): PendingProductsByStoreGroup {
  return { store, openOrdersCount: 1, pendingProducts, debts, undetailedByOrder: [] };
}

describe("parseStoreViewSort", () => {
  it("accepts every allow-listed value", () => {
    for (const value of STORE_VIEW_SORT_VALUES) {
      expect(parseStoreViewSort(value)).toBe(value);
    }
  });

  it("falls back to arrival-asc for an unknown or missing value", () => {
    expect(parseStoreViewSort(undefined)).toBe("arrival-asc");
    expect(parseStoreViewSort("bogus")).toBe("arrival-asc");
    expect(parseStoreViewSort(["bogus"])).toBe("arrival-asc");
  });
});

describe("sortStoreGroups arrival-asc (default)", () => {
  it("orders products within a store by soonest arrival, nulls last", () => {
    const noWindow = makeProduct({ itemId: "no-window" });
    const soon = makeProduct({ itemId: "soon", expectedDeliveryTo: new Date("2026-03-01") });
    const later = makeProduct({ itemId: "later", expectedDeliveryTo: new Date("2026-06-01") });
    const group = makeGroup(makeStore("s1", "Store A"), [noWindow, later, soon]);

    const [sorted] = sortStoreGroups([group], "arrival-asc");

    expect(sorted.pendingProducts.map((p) => p.itemId)).toEqual(["soon", "later", "no-window"]);
  });

  it("orders stores by their soonest own arrival", () => {
    const groupA = makeGroup(makeStore("a", "Store A"), [
      makeProduct({ itemId: "a1", expectedDeliveryTo: new Date("2026-06-01") }),
    ]);
    const groupB = makeGroup(makeStore("b", "Store B"), [
      makeProduct({ itemId: "b1", expectedDeliveryTo: new Date("2026-01-01") }),
    ]);

    const sorted = sortStoreGroups([groupA, groupB], "arrival-asc");

    expect(sorted.map((g) => g.store.id)).toEqual(["b", "a"]);
  });
});

describe("sortStoreGroups recent / oldest", () => {
  it("orders products by orderDate desc for recent, and stores by their max orderDate", () => {
    const groupA = makeGroup(makeStore("a", "Store A"), [
      makeProduct({ itemId: "a1", orderDate: new Date("2026-01-01") }),
      makeProduct({ itemId: "a2", orderDate: new Date("2026-05-01") }),
    ]);
    const groupB = makeGroup(makeStore("b", "Store B"), [
      makeProduct({ itemId: "b1", orderDate: new Date("2026-03-01") }),
    ]);

    const sorted = sortStoreGroups([groupA, groupB], "recent");

    expect(sorted[0].store.id).toBe("a"); // max orderDate 2026-05-01 beats 2026-03-01
    expect(sorted[0].pendingProducts.map((p) => p.itemId)).toEqual(["a2", "a1"]);
  });

  it("inverts to ascending orderDate and the store's min orderDate for oldest", () => {
    const groupA = makeGroup(makeStore("a", "Store A"), [
      makeProduct({ itemId: "a1", orderDate: new Date("2026-01-01") }),
      makeProduct({ itemId: "a2", orderDate: new Date("2026-05-01") }),
    ]);
    const groupB = makeGroup(makeStore("b", "Store B"), [
      makeProduct({ itemId: "b1", orderDate: new Date("2026-02-01") }),
    ]);

    const sorted = sortStoreGroups([groupA, groupB], "oldest");

    expect(sorted[0].store.id).toBe("a"); // min orderDate 2026-01-01 beats 2026-02-01
    expect(sorted[0].pendingProducts.map((p) => p.itemId)).toEqual(["a1", "a2"]);
  });
});

describe("sortStoreGroups store-asc / store-desc", () => {
  it("orders stores alphabetically and leaves products in arrival-asc order", () => {
    const groupZ = makeGroup(makeStore("z", "Zelda Store"), [
      makeProduct({ itemId: "z-late", expectedDeliveryTo: new Date("2026-06-01") }),
      makeProduct({ itemId: "z-soon", expectedDeliveryTo: new Date("2026-01-01") }),
    ]);
    const groupA = makeGroup(makeStore("a", "Akiba Store"), [makeProduct({ itemId: "a1" })]);

    const asc = sortStoreGroups([groupZ, groupA], "store-asc");
    expect(asc.map((g) => g.store.id)).toEqual(["a", "z"]);
    expect(asc[1].pendingProducts.map((p) => p.itemId)).toEqual(["z-soon", "z-late"]);

    const desc = sortStoreGroups([groupZ, groupA], "store-desc");
    expect(desc.map((g) => g.store.id)).toEqual(["z", "a"]);
  });
});

describe("sortStoreGroups tie-break when the aggregate key is infinite", () => {
  // Every group aggregate can legitimately be infinite: `+Infinity` when no product of the store
  // has an arrival window, `-Infinity` when the store has no debt row at all. `Infinity - Infinity`
  // is `NaN`, and `Array.prototype.sort` reads a `NaN` comparator as 0 WITHOUT falling through to
  // the tie-break, so the result degenerates into "keep the input order". The client's optimistic
  // patch and the server's payload do not hold the groups in the same order, which is exactly the
  // divergence the client-side re-sort exists to prevent.
  const zzz = () => makeGroup(makeStore("zzz", "Zzz Store"), [makeProduct({ itemId: "z1" })]);
  const aaa = () => makeGroup(makeStore("aaa", "Aaa Store"), [makeProduct({ itemId: "a1" })]);

  it("orders two stores with no arrival window at all by store id, whatever the input order", () => {
    expect(sortStoreGroups([zzz(), aaa()], "arrival-asc").map((g) => g.store.id)).toEqual(["aaa", "zzz"]);
    expect(sortStoreGroups([aaa(), zzz()], "arrival-asc").map((g) => g.store.id)).toEqual(["aaa", "zzz"]);
  });

  it("orders two stores with no debt row by store id, whatever the input order (total-desc)", () => {
    expect(sortStoreGroups([zzz(), aaa()], "total-desc").map((g) => g.store.id)).toEqual(["aaa", "zzz"]);
    expect(sortStoreGroups([aaa(), zzz()], "total-desc").map((g) => g.store.id)).toEqual(["aaa", "zzz"]);
  });
});

describe("sortStoreGroups total-desc", () => {
  it("orders products by basePagableMinor desc, nulls last", () => {
    const cheap = makeProduct({ itemId: "cheap", basePagableMinor: 500 });
    const noPrice = makeProduct({ itemId: "no-price", basePagableMinor: null });
    const expensive = makeProduct({ itemId: "expensive", basePagableMinor: 5000 });
    const group = makeGroup(makeStore("s1", "Store A"), [cheap, noPrice, expensive]);

    const [sorted] = sortStoreGroups([group], "total-desc");

    expect(sorted.pendingProducts.map((p) => p.itemId)).toEqual(["expensive", "cheap", "no-price"]);
  });

  it("orders stores by the highest debtMinor across their currencies", () => {
    const groupA = makeGroup(
      makeStore("a", "Store A"),
      [makeProduct({ itemId: "a1" })],
      [{ currencyCode: "PEN", debtMinor: 1000, openOrderDebtMinor: 1000, unrecordedPaymentsMinor: 0 }],
    );
    const groupB = makeGroup(
      makeStore("b", "Store B"),
      [makeProduct({ itemId: "b1" })],
      [
        { currencyCode: "USD", debtMinor: 200, openOrderDebtMinor: 200, unrecordedPaymentsMinor: 0 },
        { currencyCode: "EUR", debtMinor: 5000, openOrderDebtMinor: 5000, unrecordedPaymentsMinor: 0 },
      ],
    );

    const sorted = sortStoreGroups([groupA, groupB], "total-desc");

    // Store B's max debt (5000 EUR) outranks Store A's single 1000 PEN debt, even though the
    // currencies differ — the documented multi-currency simplification.
    expect(sorted.map((g) => g.store.id)).toEqual(["b", "a"]);
  });

  it("ranks by openOrderDebtMinor, the figure the chip actually displays, not the lifetime debtMinor (FIX D)", () => {
    // A registration-gap store: a huge lifetime `debtMinor` (an unregistered balance on a COMPLETED
    // order, `unrecordedPaymentsMinor`) but nothing open right now. Ranking on `debtMinor` would put
    // it ahead of a store that genuinely owes money today.
    const registrationGap = makeGroup(
      makeStore("gap", "Registration Gap Store"),
      [makeProduct({ itemId: "gap-1" })],
      [{ currencyCode: "PEN", debtMinor: 100000, openOrderDebtMinor: 0, unrecordedPaymentsMinor: 100000 }],
    );
    const genuinelyOwing = makeGroup(
      makeStore("owing", "Owing Store"),
      [makeProduct({ itemId: "owing-1" })],
      [{ currencyCode: "PEN", debtMinor: 500, openOrderDebtMinor: 8000, unrecordedPaymentsMinor: 0 }],
    );

    const sorted = sortStoreGroups([registrationGap, genuinelyOwing], "total-desc");

    expect(sorted.map((g) => g.store.id)).toEqual(["owing", "gap"]);
  });
});

describe("sortStoreGroups with history", () => {
  const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
  const withHistory = (group: PendingProductsByStoreGroup, history: HistoryProductRow[]) => ({
    ...group,
    historyProducts: history,
  });
  const active = withHistory(makeGroup(makeStore("a", "Zeta"), [makeProduct({ itemId: "p" })]), [
    makeHistory({ itemId: "old", orderDate: day("2021-01-01") }),
    makeHistory({ itemId: "new", orderDate: day("2023-01-01") }),
  ]);
  const historyRecent = withHistory(makeGroup(makeStore("b", "Alfa"), []), [
    makeHistory({ itemId: "b1", orderDate: day("2024-05-01") }),
  ]);
  const historyOld = withHistory(makeGroup(makeStore("c", "Beta"), []), [
    makeHistory({ itemId: "c1", orderDate: day("2020-05-01") }),
  ]);

  it("lists stores with pending products first, then history-only stores by most recent purchase", () => {
    const sorted = sortStoreGroups([historyOld, historyRecent, active], "arrival-asc");
    expect(sorted.map((group) => group.store.id)).toEqual(["a", "b", "c"]);
    expect(sorted[0].historyProducts?.map((row) => row.itemId)).toEqual(["new", "old"]);
  });

  it("reverses both the history-only stores and the history rows for the oldest sort", () => {
    const sorted = sortStoreGroups([historyRecent, active, historyOld], "oldest");
    expect(sorted.map((group) => group.store.id)).toEqual(["a", "c", "b"]);
    expect(sorted[0].historyProducts?.map((row) => row.itemId)).toEqual(["old", "new"]);
  });

  it("keeps one alphabetical list for the store-name sorts", () => {
    const sorted = sortStoreGroups([active, historyOld, historyRecent], "store-asc");
    expect(sorted.map((group) => group.store.name)).toEqual(["Alfa", "Beta", "Zeta"]);
  });
});

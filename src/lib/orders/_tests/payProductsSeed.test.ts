import { describe, expect, it } from "vitest";
import type { PendingProductRow, PendingProductsByStoreGroup } from "@/lib/data/orders/pendingProductsByStoreQueries";
import type { HistoryProductRow } from "@/lib/data/orders/productHistoryQueries";
import type { PayableProduct, PayableStore } from "../payProducts.types";
import { groupSections } from "../payProductsDraft";
import { buildPaySeed } from "../payProductsSeed";
import { mergeReadStore, showReadStore } from "../payProductsShownStore";

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const TODAY = day("2026-12-23");

function row(itemId: string, balance: number, overrides: Partial<PendingProductRow> = {}): PendingProductRow {
  return {
    itemId,
    name: itemId,
    quantity: 1,
    deliveryState: "open",
    unitPrice: balance + 1000,
    allocatedMinor: 1000,
    orderId: itemId,
    orderHumanReadableId: "",
    orderDate: day("2026-08-01"),
    expectedDeliveryFrom: null,
    expectedDeliveryTo: null,
    orderTotalCost: balance + 1000,
    orderAllocatedAmountMinor: 1000,
    orderHasUndetailedMoney: false,
    orderItemCount: 1,
    currencyCode: "PEN",
    basePagableMinor: balance + 1000,
    isEstimated: false,
    ...overrides,
  };
}

function received(itemId: string, overrides: Partial<HistoryProductRow> = {}): HistoryProductRow {
  return {
    itemId,
    name: itemId,
    quantity: 1,
    kind: "received",
    currencyCode: "PEN",
    totalMinor: 5000,
    isEstimated: false,
    paidMinor: 1000,
    orderDate: day("2026-08-01"),
    forecast: { from: null, to: null },
    ...overrides,
  };
}

/** `owed` and `unrecorded` are the store's own figures, whatever the list leaves out. */
function group(
  pendingProducts: PendingProductRow[],
  {
    owed = 0,
    unrecorded = 0,
    historyProducts,
  }: { owed?: number; unrecorded?: number; historyProducts?: HistoryProductRow[] },
): PendingProductsByStoreGroup {
  return {
    store: {
      id: "s1",
      slug: "s1",
      name: "Pop Dealer",
      logoUrl: null,
      sellerType: "RETAILER",
      status: "APPROVED",
      removalReason: null,
    },
    openOrdersCount: 1,
    pendingProducts,
    historyProducts,
    debts: [
      {
        currencyCode: "PEN",
        debtMinor: 0,
        openOrderDebtMinor: owed,
        unrecordedPaymentsMinor: unrecorded,
        unassignedMinor: 0,
      },
    ],
    undetailedByOrder: [],
  };
}

const ids = (store: { products: { id: string }[] } | null) => store?.products.map((product) => product.id);

describe("what the list can open the payment with", () => {
  it("knows the figures when its products add up to them", () => {
    const seed = buildPaySeed(group([row("a", 3000), row("b", 2000)], { owed: 5000 }), TODAY);
    expect(seed).toMatchObject({ areFiguresKnown: true, hasSearch: false, isUnread: true, today: "2026-12-23" });
    expect(seed?.currencies).toEqual([{ currencyCode: "PEN", owedMinor: 5000, unassignedMinor: 0 }]);
  });

  it("holds the figures back when a filter leaves products out", () => {
    const seed = buildPaySeed(group([row("a", 3000)], { owed: 5000 }), TODAY);
    expect(seed).toMatchObject({ areFiguresKnown: false, hasSearch: true, figures: [{ owedMinor: 5000 }] });
  });

  it("holds them back when they do not say how much is unassigned", () => {
    const partial = group([row("a", 3000)], { owed: 3000 });
    delete partial.debts[0].unassignedMinor;
    expect(buildPaySeed(partial, TODAY)?.areFiguresKnown).toBe(false);
  });

  it("does not guess a balance while money of the purchase is not assigned to its products", () => {
    const undetailed = row("a", 3000, { orderHasUndetailedMoney: true });
    expect(ids(buildPaySeed(group([undetailed, row("b", 2000)], { owed: 5000 }), TODAY))).toEqual(["b"]);
    expect(buildPaySeed(group([undetailed], { owed: 3000 }), TODAY)).toBeNull();
  });

  it("leaves out what is cancelled, paid or not described well enough", () => {
    const historyProducts = [
      received("owing"),
      received("cancelled", { kind: "cancelled" }),
      received("unknown", { forecast: undefined }),
    ];
    const pending = [row("paid", 0), row("gone", 3000, { isCancelled: true })];
    expect(ids(buildPaySeed(group(pending, { unrecorded: 4000, historyProducts }), TODAY))).toEqual(["owing"]);
  });

  it("leaves out a product the list holds twice, until the server settles which one is true", () => {
    // Pending and received are read apart: an arrival in between puts the product in both.
    const both = group([row("a", 3000), row("b", 2000)], {
      owed: 5000,
      historyProducts: [received("a", { totalMinor: 4000, paidMinor: 1000 })],
    });
    expect(buildPaySeed(both, TODAY)).toMatchObject({ products: [{ id: "b" }], areFiguresKnown: false });
    const cancelled = group([row("a", 3000)], { historyProducts: [received("a", { kind: "cancelled" })] });
    expect(buildPaySeed(cancelled, TODAY)).toBeNull();
  });

  it("does not offer a price to edit, because only the server knows if it still can be", () => {
    const seed = buildPaySeed(group([row("a", 0, { basePagableMinor: null, allocatedMinor: 0 })], {}), TODAY);
    expect(seed?.products).toMatchObject([{ id: "a", lineTotalMinor: null, canEditPrice: false }]);
  });

  describe("with a product read after the list", () => {
    const listed = group([row("a", 3000), row("b", 2000)], { owed: 5000 });
    const known = buildPaySeed(listed, TODAY)!.products[0];

    it("takes the later data and stops trusting the figures of the list", () => {
      const latest = { ...known, lineTotalMinor: 4500, paidMinor: 1500 };
      const seed = buildPaySeed(listed, TODAY, { product: latest, unassignedMinor: 0 });
      expect(seed?.products).toMatchObject([
        { id: "a", balanceMinor: 3000, lineTotalMinor: 4500 },
        { id: "b", balanceMinor: 2000 },
      ]);
      expect(seed?.areFiguresKnown).toBe(false);
    });

    it("stops trusting the figures when the money without a product is another", () => {
      const debts = [{ ...listed.debts[0], unassignedMinor: 5000 }];
      const withCredit = { ...listed, debts };
      expect(buildPaySeed(withCredit, TODAY, { product: known, unassignedMinor: 5000 })?.areFiguresKnown).toBe(true);
      const seed = buildPaySeed(withCredit, TODAY, { product: known, unassignedMinor: 0 });
      expect(seed).toMatchObject({ areFiguresKnown: false, products: [{ id: "a" }, { id: "b" }] });
    });

    it("changes nothing when both agree", () => {
      expect(buildPaySeed(listed, TODAY, { product: known, unassignedMinor: 0 })).toEqual(buildPaySeed(listed, TODAY));
    });

    it("adds it when the list left it out, and settles a product held twice", () => {
      const other = buildPaySeed(group([row("b", 2000)], { owed: 5000 }), TODAY, {
        product: known,
        unassignedMinor: 0,
      });
      expect(ids(other)?.sort()).toEqual(["a", "b"]);
      const twice = group([row("a", 9000)], { owed: 3000, historyProducts: [received("a")] });
      expect(buildPaySeed(twice, TODAY, { product: known, unassignedMinor: 0 })?.products).toMatchObject([
        { id: "a", balanceMinor: 3000 },
      ]);
    });
  });

  it("waits for the server when nothing here can be paid", () => {
    expect(buildPaySeed(group([row("paid", 0)], { owed: 2000 }), TODAY)).toBeNull();
  });
});

function payable(id: string, overrides: Partial<PayableProduct> = {}): PayableProduct {
  return {
    id,
    name: id,
    quantity: 1,
    currencyCode: "PEN",
    lineTotalMinor: 5000,
    paidMinor: 0,
    balanceMinor: 5000,
    isEstimated: false,
    canEditPrice: true,
    isReceived: false,
    deliveryState: "open",
    purchaseDate: day("2026-08-01"),
    expectedDeliveryFrom: null,
    expectedDeliveryTo: null,
    ...overrides,
  };
}

function read(products: PayableProduct[]): PayableStore {
  const owedMinor = products.reduce((total, product) => total + product.balanceMinor, 0);
  return {
    store: { id: "s1", name: "Pop Dealer" },
    today: "2026-12-24",
    currencies: [{ currencyCode: "PEN", owedMinor, unassignedMinor: 0 }],
    products,
  };
}

describe("a read landing under the list", () => {
  const RECEIVED = { isReceived: true, deliveryState: "delivered" } as const;

  it("keeps every row where it was and adds the new ones after them", () => {
    const shown = showReadStore(read([payable("b"), payable("a")]));
    const merged = mergeReadStore(shown, read([payable("n"), payable("a"), payable("b"), payable("r", RECEIVED)]));
    expect(ids(merged)).toEqual(["b", "a", "n", "r"]);
  });

  it("does not push the received ones down when more pending ones arrive", () => {
    const shown = showReadStore(read([payable("a"), payable("r", RECEIVED)]));
    const merged = mergeReadStore(
      shown,
      read([payable("n"), payable("a"), payable("r", RECEIVED), payable("s", RECEIVED)]),
    );
    expect(ids(merged)).toEqual(["a", "r", "s", "n"]);
  });

  it("leaves a product that can no longer be paid in its place, with nothing left", () => {
    const merged = mergeReadStore(showReadStore(read([payable("a"), payable("b")])), read([payable("b")]));
    expect(merged.products).toMatchObject([
      { id: "a", balanceMinor: 0 },
      { id: "b", balanceMinor: 5000 },
    ]);
    expect(merged.figures).toMatchObject([{ owedMinor: 5000 }]);
  });

  it("keeps an undone receipt in its place without calling it received", () => {
    const shown = showReadStore(read([payable("a"), payable("r", RECEIVED), payable("s", RECEIVED)]));
    const merged = mergeReadStore(shown, read([payable("r"), payable("a"), payable("s", RECEIVED)]));
    expect(ids(merged)).toEqual(["a", "r", "s"]);
    expect(merged.products[1]).toMatchObject({ isReceived: false, deliveryState: "open" });
    expect(groupSections(merged.products, merged.receivedIds, new Set(ids(merged)))).toMatchObject([
      { title: "pending" },
      { title: "mixed", products: [{ id: "r" }, { id: "s" }] },
    ]);
  });

  it("never holds the same product twice", () => {
    const twice = [payable("a"), payable("a", RECEIVED), payable("b")];
    const merged = mergeReadStore({ ...showReadStore(read([])), products: twice }, read([...twice, payable("c")]));
    expect(ids(merged)).toEqual(["a", "b", "c"]);
  });

  it("counts a product received meanwhile as received, without moving its row", () => {
    const shown = showReadStore(read([payable("a"), payable("b")]));
    const merged = mergeReadStore(shown, read([payable("b"), payable("a", RECEIVED)]));
    expect(merged.products).toMatchObject([
      { id: "a", isReceived: true, deliveryState: "delivered" },
      { id: "b", isReceived: false },
    ]);
    expect(merged.figures).toMatchObject([{ owedMinor: 5000, unrecordedMinor: 5000 }]);
  });
});

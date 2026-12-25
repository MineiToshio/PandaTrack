import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProductHistoryEntry } from "../productHistoryQueries";

const readProducts = vi.hoisted(() => vi.fn());
const readProductHistory = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("../productQueries", async (importOriginal) => ({ ...(await importOriginal<object>()), readProducts }));
vi.mock("../productHistoryQueries", () => ({ readProductHistory }));
vi.mock("../storePaymentQueries", () => ({
  getStoreDebtByCurrency: async () => [{ storeId: "s2", currencyCode: "PEN", debtMinor: 0, openOrderDebtMinor: 0 }],
}));

import { getPendingProductsByStore } from "../pendingProductsByStoreQueries";

const today = new Date("2026-06-01T00:00:00Z");

function projectedStore(id: string) {
  return {
    id,
    slug: id,
    name: `Store ${id}`,
    logoUrl: null,
    sellerType: "RETAILER",
    status: "APPROVED",
    removalReason: null,
  } as const;
}

/** A pending product as `readProducts` projects it. */
function product(id: string, storeId: string) {
  return {
    id,
    name: "Kit",
    quantity: 1,
    storeId,
    store: projectedStore(storeId),
    productTypeKey: null,
    purchaseDate: today,
    deliveryState: "NONE",
    delivery: undefined,
    unitPrice: 1000,
    lineTotal: 1000,
    isEstimated: false,
    paid: 0,
    balance: 1000,
    batchId: "b",
    currencyCode: "PEN",
    expectedDeliveryFrom: null,
    expectedDeliveryTo: null,
  };
}

function historyEntry(overrides: Partial<ProductHistoryEntry["row"]> = {}, storeId = "s2"): ProductHistoryEntry {
  return {
    store: projectedStore(storeId),
    expectedDeliveryFrom: null,
    expectedDeliveryTo: null,
    row: {
      itemId: "h",
      name: "Old",
      quantity: 1,
      kind: "received",
      currencyCode: "PEN",
      totalMinor: 1000,
      isEstimated: false,
      paidMinor: 1000,
      orderDate: new Date("2022-01-01T00:00:00Z"),
      ...overrides,
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  readProducts.mockResolvedValue([product("p", "s1")]);
  readProductHistory.mockResolvedValue([historyEntry()]);
});

describe("getPendingProductsByStore with history in scope", () => {
  it("reads no history for the default scope", async () => {
    await getPendingProductsByStore("u", { today });
    expect(readProductHistory).toHaveBeenCalledWith("u", expect.objectContaining({ kinds: [] }));
  });

  it("keeps history rows apart from pending rows and lists a store that only has history", async () => {
    const groups = await getPendingProductsByStore("u", { views: ["pending", "received", "cancelled"], today });
    const byStore = Object.fromEntries(groups.map((group) => [group.store.id, group]));
    expect(byStore.s1.pendingProducts.map((row) => row.itemId)).toEqual(["p"]);
    expect(byStore.s1.historyProducts).toEqual([]);
    expect(byStore.s2.pendingProducts).toEqual([]);
    expect(byStore.s2.historyProducts?.map((row) => row.itemId)).toEqual(["h"]);
    expect(byStore.s2.debts).toHaveLength(1);
  });

  it("skips the pending read when only history states are asked for", async () => {
    const groups = await getPendingProductsByStore("u", { views: ["received"], today });
    expect(readProducts).not.toHaveBeenCalled();
    expect(readProductHistory).toHaveBeenCalledWith("u", expect.objectContaining({ kinds: ["received"] }));
    expect(groups.map((group) => group.store.id)).toEqual(["s2"]);
  });

  it("keeps only received products with a balance, and no cancelled ones, under the balance filter", async () => {
    readProductHistory.mockResolvedValue([
      historyEntry({ itemId: "settled", paidMinor: 1000 }),
      historyEntry({ itemId: "owing", paidMinor: 400 }),
    ]);
    const groups = await getPendingProductsByStore("u", { views: ["received", "cancelled"], balance: true, today });
    expect(readProductHistory).toHaveBeenCalledWith("u", expect.objectContaining({ kinds: ["received"] }));
    expect(groups.flatMap((group) => group.historyProducts?.map((row) => row.itemId) ?? [])).toEqual(["owing"]);
  });

  it("never reads history for the late filter, since nothing resolved can be late", async () => {
    await getPendingProductsByStore("u", { views: ["pending", "received"], overdue: true, today });
    expect(readProductHistory).toHaveBeenCalledWith("u", expect.objectContaining({ kinds: [] }));
  });
});

describe("getPendingProductsByStore and a store removed by moderation", () => {
  const removed = { status: "REJECTED", removalReason: "ABUSE" } as const;

  it("still lists the store and carries why it was removed, from pending and history alike", async () => {
    const pending = product("p", "s1");
    const received = historyEntry();
    readProducts.mockResolvedValue([{ ...pending, store: { ...pending.store, ...removed } }]);
    readProductHistory.mockResolvedValue([{ ...received, store: { ...received.store, ...removed } }]);

    const groups = await getPendingProductsByStore("u", { views: ["pending", "received"], today });
    expect(groups.map(({ store }) => store)).toEqual([
      expect.objectContaining({ id: "s1", ...removed }),
      expect.objectContaining({ id: "s2", ...removed }),
    ]);
  });
});

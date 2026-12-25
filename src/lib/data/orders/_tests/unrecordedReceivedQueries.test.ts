import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeAccount, USER, type ProductSpec } from "./fakeAccount";

const db = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock("@/lib/prisma", () => ({
  prisma: new Proxy({}, { get: (_target, model: string) => db.current[model] }),
}));

import { getPendingProductsByStore } from "../pendingProductsByStoreQueries";
import { getStoreDebtByCurrency } from "../storePaymentQueries";
import { getUnrecordedReceived } from "../unrecordedReceivedQueries";

const PRODUCTS: ProductSpec[] = [
  { id: "nothingPaid", storeId: "s2", total: 1_000, state: "received" },
  { id: "partlyPaid", storeId: "s1", total: 800, state: "received", paid: [{ amount: 300, on: "2026-05-01" }] },
  { id: "abroad", storeId: "s1", total: 90, currency: "USD", state: "received" },
  { id: "settled", storeId: "s1", total: 700, state: "received", paid: [{ amount: 700, on: "2026-05-01" }] },
  { id: "free", storeId: "s3", total: 0, state: "received" },
  { id: "open", storeId: "s1", total: 400 },
  { id: "ready", storeId: "s3", total: 410, state: "ready" },
  { id: "onItsWay", storeId: "s2", total: 420, state: "transit" },
  { id: "cancelled", storeId: "s2", total: 430, state: "cancelled" },
];

beforeEach(() => {
  db.current = fakeAccount(PRODUCTS);
});

describe("getUnrecordedReceived", () => {
  it("groups by store what was received and still has a balance, one total per currency", async () => {
    expect(await getUnrecordedReceived(USER)).toEqual([
      {
        storeId: "s1",
        storeName: "Store s1",
        products: [
          { id: "partlyPaid", name: "Product partlyPaid" },
          { id: "abroad", name: "Product abroad" },
        ],
        totals: [
          { currencyCode: "PEN", amountMinor: 500 },
          { currencyCode: "USD", amountMinor: 90 },
        ],
      },
      {
        storeId: "s2",
        storeName: "Store s2",
        products: [{ id: "nothingPaid", name: "Product nothingPaid" }],
        totals: [{ currencyCode: "PEN", amountMinor: 1_000 }],
      },
    ]);
  });

  it("matches the unrecorded payments of the store debt, for the account and for each store", async () => {
    for (const storeId of [undefined, "s1", "s2", "s3"]) {
      const debt = (await getStoreDebtByCurrency(USER, storeId))
        .filter((row) => row.unrecordedPaymentsMinor > 0)
        .map((row) => [row.storeId, row.currencyCode, row.unrecordedPaymentsMinor]);
      const notice = (await getUnrecordedReceived(USER, storeId)).flatMap((store) =>
        store.totals.map((total) => [store.storeId, total.currencyCode, total.amountMinor]),
      );
      expect(notice).toEqual(debt);
    }
  });

  it("holds the products of the list it links to", async () => {
    const groups = await getPendingProductsByStore(USER, { views: ["received"], balance: true, today: new Date() });
    const listed = groups.flatMap((group) => group.historyProducts?.map((product) => product.itemId) ?? []);
    const noticed = (await getUnrecordedReceived(USER)).flatMap((store) => store.products.map(({ id }) => id));
    expect(noticed.sort()).toEqual(listed.sort());
  });

  it("has nothing to say when every received product is paid", async () => {
    db.current = fakeAccount(PRODUCTS.filter(({ id }) => id === "settled" || id === "open"));
    expect(await getUnrecordedReceived(USER)).toEqual([]);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeAccount, USER, type ProductSpec } from "@/lib/data/orders/_tests/fakeAccount";

type Row = Record<string, unknown>;

const findMany = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({
  prisma: { purchasedProduct: { findMany }, delivery: { findMany: async () => [] } },
}));
vi.mock("@/lib/data/user-settings/userSettingsQueries", () => ({
  getCollectorPreferencesSnapshot: async () => ({
    baseCurrencyCode: "PEN",
    timezone: "UTC",
    budgetAmount: null,
    budgetResetDayOfMonth: null,
  }),
}));

import { getDashboardData } from "../dashboardQueries";

/** One product per store, so each list holds the four of them. */
const PRODUCTS: ProductSpec[] = ["approved", "pending", "closed", "abuse"].flatMap((storeId) => [
  { id: `late-${storeId}`, storeId, total: 1_000, from: "2026-07-01", to: "2026-07-10" },
  { id: `soon-${storeId}`, storeId, total: 1_000, from: "2026-07-18" },
]);
const MODERATION: Record<string, Row> = {
  approved: { status: "APPROVED", removalReason: null },
  pending: { status: "PENDING", removalReason: null },
  closed: { status: "REJECTED", removalReason: "CLOSED_OR_INACTIVE" },
  abuse: { status: "REJECTED", removalReason: "ABUSE" },
};
const EXPECTED: Record<string, object> = {
  "Store approved": { isRemoved: false, tone: "neutral" },
  "Store pending": { isRemoved: false, tone: "neutral" },
  "Store closed": { isRemoved: true, tone: "neutral" },
  "Store abuse": { isRemoved: true, tone: "sanction" },
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-07-15T12:00:00Z"));
  // Like the database, it returns only the store columns the read asked for.
  findMany.mockImplementation(async (args: { where: Row; include: { store: { select: Row } } }) => {
    const rows = await fakeAccount(PRODUCTS).purchasedProduct.findMany(args);
    return rows.map((row) => {
      const store = { ...(row.store as Row), ...MODERATION[row.storeId as string] };
      const columns = Object.keys(args.include.store.select).map((column) => [column, store[column]]);
      return { ...row, store: Object.fromEntries(columns) };
    });
  });
});
afterEach(() => vi.useRealTimers());

describe("getDashboardData: stores removed by moderation", () => {
  it("says which ones they are in every list that names a store, with one read of the products", async () => {
    const { activity, cashObligations, collection } = await getDashboardData(USER);
    const lists = {
      upcomingArrivals: activity.upcomingArrivals,
      overdueArrivals: activity.overdueArrivals,
      upcomingPayments: cashObligations.upcomingPayments,
      topStores: collection.topStores,
    };
    for (const [name, rows] of Object.entries(lists)) {
      const seen = Object.fromEntries(rows.map((row) => [row.storeName, row.storeTombstone]));
      expect(seen, name).toEqual(EXPECTED);
    }
    expect(activity.recentOrders.length).toBeGreaterThan(0);
    for (const row of activity.recentOrders) expect(row.storeTombstone).toEqual(EXPECTED[row.storeName]);
    expect(findMany).toHaveBeenCalledTimes(1);
  });
});

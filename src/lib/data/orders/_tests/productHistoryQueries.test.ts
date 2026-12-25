import { beforeEach, describe, expect, it, vi } from "vitest";
import { allocation, day, delivered, product } from "./productFixtures";
import { projectProduct } from "../productQueries";

const db = vi.hoisted(() => ({
  purchasedProduct: { findMany: vi.fn() },
  paymentAllocation: { groupBy: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

import { readProductHistory } from "../productHistoryQueries";

const fullRow = product({
  isEstimated: true,
  readyAtStore: false,
  cancelledAt: null,
  deliveryItems: [{ delivery: delivered }],
  paymentAllocations: [allocation("first", 300), allocation("second", 400)],
});

/** The same product as the lean select reads it. */
const selectedRow = {
  id: "p",
  name: "Kit",
  quantity: 2,
  unitPrice: 500,
  lineTotal: 1000,
  isEstimated: true,
  currencyCode: "PEN",
  purchaseDate: day,
  batchId: "batch",
  cancelledAt: null,
  expectedDeliveryFrom: null,
  expectedDeliveryTo: null,
  store: { id: "s", slug: "s", name: "Collector", logoUrl: null, sellerType: "RETAILER", status: "PENDING" },
};

beforeEach(() => {
  vi.clearAllMocks();
  db.purchasedProduct.findMany.mockResolvedValue([selectedRow]);
  db.paymentAllocation.groupBy.mockResolvedValue([{ purchasedProductId: "p", _sum: { amountMinor: 700 } }]);
});

describe("readProductHistory", () => {
  it("counts both direct payments, exactly as the full projection does", async () => {
    const [entry] = await readProductHistory("u", { kinds: ["received"] });
    expect(entry.row.paidMinor).toBe(projectProduct(fullRow).paid);
    expect(entry.row).toMatchObject({ kind: "received", totalMinor: 1000, quantity: 2, isEstimated: true });
  });

  it("reads with a lean select, never the payment graph the full include carries", async () => {
    await readProductHistory("u", { kinds: ["received", "cancelled"] });
    const args = db.purchasedProduct.findMany.mock.calls[0][0];
    expect(args.include).toBeUndefined();
    expect(JSON.stringify(args.select)).not.toMatch(/payment|allocation|deliveryItems/i);
  });

  it("applies store, type and purchase range in the database, for both states", async () => {
    const from = new Date("2026-01-01T00:00:00Z");
    await readProductHistory("u", {
      kinds: ["received", "cancelled"],
      stores: ["s"],
      productTypes: ["manga"],
      purchaseFrom: from,
    });
    const { where } = db.purchasedProduct.findMany.mock.calls[0][0];
    expect(where).toMatchObject({
      userId: "u",
      storeId: { in: ["s"] },
      productTypeKey: { in: ["manga"] },
      purchaseDate: { gte: from },
    });
    expect(where.OR).toEqual([
      { cancelledAt: null, deliveryItems: { some: { delivery: { status: "DELIVERED" } } } },
      { cancelledAt: { not: null } },
    ]);
  });

  it("filters by payment day in the database without narrowing what each product has paid", async () => {
    const from = new Date("2026-07-01T00:00:00Z");
    const to = new Date("2026-07-31T00:00:00Z");
    await readProductHistory("u", { kinds: ["received"], paidFrom: from, paidTo: to });
    const { where } = db.purchasedProduct.findMany.mock.calls[0][0];
    expect(where.paymentAllocations).toEqual({ some: { payment: { paymentDate: { gte: from, lte: to } } } });
    const sums = db.paymentAllocation.groupBy.mock.calls[0][0];
    expect(Object.keys(sums.where)).toEqual(["userId", "purchasedProduct"]);
  });

  it("skips the payment sums when only cancelled products are asked for", async () => {
    db.purchasedProduct.findMany.mockResolvedValue([]);
    await readProductHistory("u", { kinds: ["cancelled"] });
    expect(db.paymentAllocation.groupBy).not.toHaveBeenCalled();
  });

  it("tells an unknown price from a zero one", async () => {
    db.purchasedProduct.findMany.mockResolvedValue([
      { ...selectedRow, unitPrice: null, isEstimated: true, lineTotal: 0 },
    ]);
    const [entry] = await readProductHistory("u", { kinds: ["received"] });
    expect(entry.row.totalMinor).toBeNull();
  });
});

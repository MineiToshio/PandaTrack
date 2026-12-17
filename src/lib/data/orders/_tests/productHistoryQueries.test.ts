import { beforeEach, describe, expect, it, vi } from "vitest";
import { allocation, day, delivered, product } from "./productFixtures";
import { projectProduct } from "../productQueries";

const db = vi.hoisted(() => ({
  purchasedProduct: { findMany: vi.fn() },
  paymentAllocation: { groupBy: vi.fn() },
  paymentAllocationSplit: { groupBy: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

import { readProductHistory } from "../productHistoryQueries";

/** A split declaration: one payment line for two products, of which 400 belongs to `p`. */
function splitAllocation() {
  const line = {
    id: "split",
    userId: "u",
    amountMinor: 600,
    purchasedProductId: null,
    splits: [
      { amountMinor: 400, purchasedProductId: "p" },
      { amountMinor: 200, purchasedProductId: "q" },
    ],
  };
  return {
    ...line,
    consumedByDeliveryId: null,
    payment: {
      id: "split-cash",
      userId: "u",
      storeId: "s",
      amount: 600,
      currencyCode: "PEN",
      paymentDate: day,
      allocations: [line],
      settledByDeliveryId: null,
      migratedFromOrderId: null,
    },
  };
}

/** The received product, as the full include would read it: one direct line and one split. */
const fullRow = product({
  isEstimated: true,
  readyAtStore: false,
  cancelledAt: null,
  deliveryItems: [{ delivery: delivered }],
  paymentAllocations: [allocation("direct", 300)],
  allocationSplits: [{ amountMinor: 400, allocation: splitAllocation() }],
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
  // What the database answers for the two sums: the direct line by its own product id, and the
  // split only through its child row. The split's parent line has no product id, so it never
  // reaches the first sum.
  db.paymentAllocation.groupBy.mockResolvedValue([{ purchasedProductId: "p", _sum: { amountMinor: 300 } }]);
  db.paymentAllocationSplit.groupBy.mockResolvedValue([{ purchasedProductId: "p", _sum: { amountMinor: 400 } }]);
});

describe("readProductHistory", () => {
  it("counts a direct line and a split's own share, exactly as the full projection does", async () => {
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

  it("skips the payment sums when only cancelled products are asked for", async () => {
    db.purchasedProduct.findMany.mockResolvedValue([]);
    await readProductHistory("u", { kinds: ["cancelled"] });
    expect(db.paymentAllocation.groupBy).not.toHaveBeenCalled();
    expect(db.paymentAllocationSplit.groupBy).not.toHaveBeenCalled();
  });

  it("tells an unknown price from a zero one", async () => {
    db.purchasedProduct.findMany.mockResolvedValue([
      { ...selectedRow, unitPrice: null, isEstimated: true, lineTotal: 0 },
    ]);
    const [entry] = await readProductHistory("u", { kinds: ["received"] });
    expect(entry.row.totalMinor).toBeNull();
  });
});

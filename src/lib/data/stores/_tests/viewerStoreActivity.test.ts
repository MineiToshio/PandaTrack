import { describe, expect, it, vi, beforeEach } from "vitest";

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: { readProducts: vi.fn() },
}));

vi.mock("@/lib/data/orders/productQueries", () => ({ readProducts: prismaMock.readProducts }));

import { OrderStatus } from "@/types/productStatus";
import { ACTIVE_ORDER_STATUSES } from "@/lib/data/orders/storePaymentQueries";
import { getViewerStoreActivity } from "../storeQueries";

function order(status: OrderStatus, currencyCode = "PEN", lineTotal = 1000, paid = 0) {
  return { status, currencyCode, lineTotal, paid, cancelledAt: status === "CANCELLED" ? new Date() : null };
}

describe("getViewerStoreActivity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  /**
   * The aside puts "Pedidos activos" directly above a progress bar whose denominator is the cost of
   * those same orders (`getStoreDebtByCurrency`, over `ACTIVE_ORDER_STATUSES`). A count that names a
   * different set than the bar measures is two figures about the same orders that disagree, and the
   * only way to keep them together is one predicate. Every member of `OrderStatus` is enumerated
   * here on purpose: a seventh status is exactly the change that would split them again.
   */
  it("counts the same set of statuses the payment bar's denominator is built from", async () => {
    const allStatuses = Object.values(OrderStatus);
    prismaMock.readProducts.mockResolvedValue(allStatuses.map((status) => order(status)));

    const activity = await getViewerStoreActivity("user-1", "store-1");

    expect(activity.ordersTotal).toBe(allStatuses.length);
    expect(activity.ordersActive).toBe(ACTIVE_ORDER_STATUSES.length);
    // Spelled out rather than derived, so this fails if the shared set itself is widened without
    // the aside's copy and the bar's caption being revisited together.
    expect(activity.ordersActive).toBe(2);
    expect(allStatuses).toHaveLength(4);
  });

  it("bills by currency regardless of payment or cancellation", async () => {
    prismaMock.readProducts.mockResolvedValue([
      order(OrderStatus.OPEN, "PEN", 1000),
      order(OrderStatus.OPEN, "PEN", 1000, 400),
      order(OrderStatus.CANCELLED, "PEN", 1600, 600),
      order(OrderStatus.CANCELLED, "PEN", 800),
      order(OrderStatus.COMPLETED, "USD", 3200, 3200),
      { ...order(OrderStatus.OPEN, "USD", 500), unitPrice: null },
      { ...order(OrderStatus.OPEN, "USD", 0), unitPrice: null },
    ]);

    const activity = await getViewerStoreActivity("user-1", "store-1");

    expect(activity.ordersTotal).toBe(7);
    expect(activity.ordersActive).toBe(4);
    expect(activity.totalBilledByCurrency).toEqual([
      { currencyCode: "PEN", totalMinorUnits: 4400 },
      { currencyCode: "USD", totalMinorUnits: 3700 },
    ]);
  });

  it("reads billed totals, cancelled totals and active counts from the same products", async () => {
    prismaMock.readProducts.mockResolvedValueOnce([
      order(OrderStatus.OPEN, "PEN", 0),
      order(OrderStatus.COMPLETED, "PEN", 1000, 1000),
      order(OrderStatus.CANCELLED, "PEN", 600, 200),
      order(OrderStatus.CANCELLED, "USD", 300),
    ]);

    const activity = await getViewerStoreActivity("user-1", "store-1");

    expect(prismaMock.readProducts).toHaveBeenCalledExactlyOnceWith("user-1", { storeId: "store-1" });
    expect(activity).toMatchObject({
      ordersActive: 1,
      activeOrdersByCurrency: { PEN: 1 },
      totalBilledByCurrency: [
        { currencyCode: "PEN", totalMinorUnits: 1600 },
        { currencyCode: "USD", totalMinorUnits: 300 },
      ],
      totalCancelledByCurrency: [
        { currencyCode: "PEN", totalMinorUnits: 600 },
        { currencyCode: "USD", totalMinorUnits: 300 },
      ],
    });
  });

  it("keeps two billed products at 20.00 before payment, after payment and after undo", async () => {
    for (const paid of [0, 1000, 0]) {
      prismaMock.readProducts.mockResolvedValue([
        order(OrderStatus.OPEN, "PEN", 1000, paid),
        order(OrderStatus.OPEN, "PEN", 1000),
      ]);

      const activity = await getViewerStoreActivity("user-1", "store-1");

      expect(activity.totalBilledByCurrency).toEqual([{ currencyCode: "PEN", totalMinorUnits: 2000 }]);
    }
  });

  it("returns zeroed totals when the viewer has never ordered from this store", async () => {
    prismaMock.readProducts.mockResolvedValue([]);

    expect(await getViewerStoreActivity("user-1", "store-1")).toEqual({
      ordersTotal: 0,
      ordersActive: 0,
      activeOrdersByCurrency: {},
      totalBilledByCurrency: [],
      totalCancelledByCurrency: [],
    });
  });
});

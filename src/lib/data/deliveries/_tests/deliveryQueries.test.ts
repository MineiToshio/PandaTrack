import { beforeEach, describe, expect, it, vi } from "vitest";

const { count, findMany, findFirst, findAllocations, preferences } = vi.hoisted(() => ({
  findFirst: vi.fn(),
  findAllocations: vi.fn(),
  preferences: vi.fn(),
  count: vi.fn().mockResolvedValue(0),
  findMany: vi.fn().mockResolvedValue([]),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: { delivery: { count, findMany, findFirst }, paymentAllocation: { findMany: findAllocations } },
}));
vi.mock("@/lib/data/user-settings/userSettingsQueries", () => ({
  getCollectorPreferencesSnapshot: preferences,
}));

import { getArrivalPaymentsByProduct, getDeliveriesList, getDeliveryDetail } from "../deliveryQueries";

describe("getDeliveriesList ordering", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("orders in-transit deliveries first and breaks date ties by ID before paginating", async () => {
    await getDeliveriesList("user-1", { page: 2, pageSize: 25 });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        // Cancelled deliveries and undone arrivals are only listed when asked for.
        where: { userId: "user-1", status: { not: "CANCELLED" } },
        skip: 25,
        take: 25,
        orderBy: [
          { status: "asc" },
          { receivedDate: { sort: "desc", nulls: "last" } },
          { deliveryDate: "desc" },
          { id: "asc" },
        ],
      }),
    );
  });

  it("lists the cancelled ones when the filter names them", async () => {
    await getDeliveriesList("user-1", { statuses: ["CANCELLED"], page: 1, pageSize: 25 });
    expect(count).toHaveBeenCalledWith({ where: { userId: "user-1", status: { in: ["CANCELLED"] } } });
  });

  it("preserves the explicit in-transit filter and oldest shipment order", async () => {
    await getDeliveriesList("user-1", { statuses: ["IN_TRANSIT"], sort: "oldest", page: 1, pageSize: 25 });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: "user-1", status: { in: ["IN_TRANSIT"] } },
        orderBy: [{ deliveryDate: "asc" }, { id: "asc" }],
      }),
    );
  });

  it.each([{ statuses: [] }, { statuses: ["DELIVERED" as const] }])(
    "restricts overdue rows to in transit for $statuses",
    async ({ statuses }) => {
      await getDeliveriesList("user-1", { statuses, overdueOnly: true, page: 1, pageSize: 25 });

      const where = expect.objectContaining({
        userId: "user-1",
        status: "IN_TRANSIT",
        // The first day is the promise when there is no last one.
        AND: [
          {
            OR: [
              { expectedArrivalTo: { lt: expect.any(Date) } },
              { expectedArrivalTo: null, expectedArrivalFrom: { lt: expect.any(Date) } },
            ],
          },
        ],
      });
      expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where }));
      expect(count).toHaveBeenCalledWith({ where });
    },
  );
});

it("keeps the overdue rule when a name is searched too", async () => {
  await getDeliveriesList("user-1", { nameQuery: "saga", overdueOnly: true, page: 1, pageSize: 25 });
  const { where } = findMany.mock.lastCall![0];
  expect(where.AND).toHaveLength(1);
  expect(where.OR).toHaveLength(2);
});

describe("getDeliveryDetail", () => {
  const foreign = {
    id: "d",
    status: "DELIVERED",
    currencyCode: "USD",
    exchangeRate: null,
    exchangeRateBaseCode: null,
    purchasedProducts: [],
  };

  it.each([
    [0, false],
    [500, true],
  ])("with a cost of %i in another currency, asks for a rate: %s", async (cost, expected) => {
    preferences.mockResolvedValue({ baseCurrencyCode: "PEN" });
    findFirst.mockResolvedValue({ ...foreign, cost });
    expect((await getDeliveryDetail("d", "user-1"))?.needsExchangeRateUpdate).toBe(expected);
  });
});

describe("a delivery's store", () => {
  const store = { id: "s", name: "Store", slug: "store", logoUrl: null, status: "REJECTED", removalReason: "ABUSE" };
  const row = { id: "d", currencyCode: "PEN", cost: 0, exchangeRate: null, store, purchasedProducts: [] };
  const moderation = { status: true, removalReason: true };

  it("reaches the list with whether moderation removed it, and why", async () => {
    findMany.mockResolvedValueOnce([row]);
    const { deliveries } = await getDeliveriesList("user-1", { page: 1, pageSize: 25 });
    expect(findMany.mock.lastCall![0].select.store.select).toMatchObject(moderation);
    expect(deliveries[0].store).toEqual(store);
  });

  it("reaches the detail with the same", async () => {
    findFirst.mockResolvedValueOnce(row);
    const delivery = await getDeliveryDetail("d", "user-1");
    expect(findFirst.mock.lastCall![0].select.store.select).toMatchObject(moderation);
    expect(delivery?.store).toEqual(store);
  });
});

describe("getArrivalPaymentsByProduct", () => {
  it("reads only the money this arrival recorded and keeps currencies apart", async () => {
    const line = (purchasedProductId: string, amountMinor: number, currencyCode: string) => ({
      purchasedProductId,
      amountMinor,
      payment: { currencyCode },
    });
    findAllocations.mockResolvedValue([line("a", 100, "PEN"), line("b", 50, "USD"), line("a", 25, "PEN")]);

    expect(await getArrivalPaymentsByProduct("d", "user-1")).toEqual({
      a: [
        { currencyCode: "PEN", amountMinor: 100 },
        { currencyCode: "PEN", amountMinor: 25 },
      ],
      b: [{ currencyCode: "USD", amountMinor: 50 }],
    });
    expect(findAllocations.mock.lastCall![0].where).toEqual({
      userId: "user-1",
      payment: { userId: "user-1", settledByDeliveryId: "d" },
    });
  });
});

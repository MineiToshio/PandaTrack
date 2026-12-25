import { beforeEach, describe, expect, it, vi } from "vitest";

const { count, findMany } = vi.hoisted(() => ({
  count: vi.fn().mockResolvedValue(0),
  findMany: vi.fn().mockResolvedValue([]),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: { delivery: { count, findMany } },
}));
vi.mock("@/lib/data/user-settings/userSettingsQueries", () => ({
  getCollectorPreferencesSnapshot: vi.fn(),
}));

import { getDeliveriesList } from "../deliveryQueries";

describe("getDeliveriesList ordering", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("orders in-transit deliveries first and breaks date ties by ID before paginating", async () => {
    await getDeliveriesList("user-1", { page: 2, pageSize: 25 });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: "user-1" },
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
        expectedArrivalTo: { lt: expect.any(Date) },
      });
      expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where }));
      expect(count).toHaveBeenCalledWith({ where });
    },
  );
});

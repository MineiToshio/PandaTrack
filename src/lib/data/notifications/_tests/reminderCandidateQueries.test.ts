import { beforeEach, expect, it, vi } from "vitest";
import { allocation, day, product, store } from "../../orders/_tests/productFixtures";
import {
  getAllReminderCandidates,
  getPaymentDueCandidates,
  getArrivalDueCandidates,
  getArrivalOverdueCandidates,
} from "../reminderCandidateQueries";
const db = vi.hoisted(() => ({
  purchasedProduct: { findMany: vi.fn() },
  delivery: { findMany: vi.fn() },
  pushSubscription: { findFirst: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const user = { locale: "es", timezone: null };
const row = { user, expectedDeliveryFrom: day };
beforeEach(() => {
  db.purchasedProduct.findMany.mockResolvedValue([product(row)]);
  db.delivery.findMany.mockResolvedValue([]);
});
it("skips the scans without subscribers", async () => {
  db.pushSubscription.findFirst.mockResolvedValue(null);
  expect(await getAllReminderCandidates(day)).toEqual([]);
  expect(db.purchasedProduct.findMany).not.toHaveBeenCalled();
});
it("preserves unpaid siblings and separates currencies, users and dates", async () => {
  db.purchasedProduct.findMany.mockResolvedValue([
    product({ ...row, paymentAllocations: [allocation("paid", 1000)] }),
    product(row),
    product(row),
    product({ ...row, currencyCode: "USD" }),
    product({ ...row, userId: "v" }),
    product({ ...row, expectedDeliveryFrom: new Date("2026-06-02") }),
  ]);
  const list = await getPaymentDueCandidates(day);
  expect(list).toHaveLength(4);
  expect(list[0]).toMatchObject({
    userId: "u",
    subjectType: "STORE",
    subjectId: "s|PEN",
    type: "PAYMENT_DUE",
    dueDate: day,
  });
  expect(db.purchasedProduct.findMany.mock.calls.at(-1)?.[0].where).toMatchObject({
    cancelledAt: null,
    deliveryItems: { none: { delivery: { status: "DELIVERED" } } },
    user: { pushSubscriptions: { some: {} } },
    expectedDeliveryFrom: { gte: expect.any(Date), lte: expect.any(Date) },
  });
  db.purchasedProduct.findMany.mockResolvedValue([product({ ...row, paymentAllocations: [allocation("paid", 1000)] })]);
  expect(await getPaymentDueCandidates(day)).toEqual([]);
});
it("deduplicates store arrivals against deliveries using product currency", async () => {
  db.delivery.findMany.mockResolvedValue([
    {
      userId: "u",
      storeId: "s",
      store,
      user,
      expectedArrivalFrom: day,
      currencyCode: "USD",
      purchasedProducts: [{ purchasedProduct: { currencyCode: "PEN" } }],
    },
  ]);
  expect(await getArrivalDueCandidates(day)).toHaveLength(1);
  expect(db.purchasedProduct.findMany.mock.calls.at(-1)?.[0].where).toMatchObject({
    readyAtStore: false,
    deliveryItems: { none: { delivery: { status: { not: "CANCELLED" } } } },
  });
});
it("uses the window end for overdue notices with start as fallback", async () => {
  const end = new Date("2026-06-02");
  db.purchasedProduct.findMany.mockResolvedValue([product(row), product({ ...row, expectedDeliveryTo: end })]);
  expect((await getArrivalOverdueCandidates(day)).map((x) => x.dueDate)).toEqual([day, end]);
});

import { expect, it, vi } from "vitest";
import { product, delivered } from "@/lib/data/orders/_tests/productFixtures";
import { composeReminderPayload } from "@/lib/notifications/reminderPayload";
import OrdersPage from "../../page";
import LegacyOrderRedirect from "../../[id]/page";
const findMany = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({
  prisma: { purchasedProduct: { findMany }, storePayment: { findMany: async () => [] } },
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw Error(url);
  },
}));
vi.mock("@/lib/auth/auth-server", () => ({ getSession: async () => ({ user: { id: "u" } }), getIsAdmin: () => false }));
vi.mock("@/lib/data/user-settings/userSettingsQueries", () => ({ getCollectorPreferencesSnapshot: async () => null }));
vi.mock("@/lib/data/imageIntake/imageIntakeQuotaQueries", () => ({
  getImageIntakeQuotaSnapshotCached: async () => null,
}));
vi.mock("../../_components/StoreGroupedView", () => ({ default: () => null }));
vi.mock("../../_components/FxAnnouncer", () => ({ default: () => null }));
vi.mock("../../../_components/AddPurchaseButton", () => ({ default: () => null }));
vi.mock("@/lib/seo", () => ({ buildPageMetadata: vi.fn() }));
it("opens late transit from a store reminder and excludes ready products", async () => {
  const past = new Date("2020-01-01");
  findMany.mockResolvedValue([
    product({
      id: "box",
      deliveryItems: [{ delivery: { ...delivered, status: "IN_TRANSIT", expectedArrivalTo: past } }],
    }),
    product({ id: "ready", readyAtStore: true, expectedDeliveryTo: past }),
  ]);
  const { url } = composeReminderPayload({
    type: "ARRIVAL_OVERDUE",
    subjectType: "STORE",
    subjectId: "s|PEN",
    locale: "en",
    descriptor: "Store",
    translate: (k) => k,
  });
  const page = await OrdersPage({
    params: Promise.resolve({ locale: "en" }),
    searchParams: Promise.resolve(Object.fromEntries(new URL(url!, "https://example.com").searchParams)),
  });
  const groups = page.props.children.at(-1).props.groups;
  expect(groups).toMatchObject([{ products: [{ id: "box", deliveryState: "in_transit", expectedDeliveryTo: past }] }]);
});
it("redirects a received and cancelled legacy batch to received", async () => {
  findMany.mockResolvedValue([
    product({ deliveryItems: [{ delivery: delivered }] }),
    product({ id: "q", cancelledAt: new Date() }),
  ]);
  await expect(
    LegacyOrderRedirect({ params: Promise.resolve({ locale: "en", id: "batch" }), searchParams: Promise.resolve({}) }),
  ).rejects.toThrow("/en/orders?store=s&view=received");
});

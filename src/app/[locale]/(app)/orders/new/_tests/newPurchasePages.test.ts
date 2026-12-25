import { beforeEach, expect, it, vi } from "vitest";

const { redirect, session } = vi.hoisted(() => ({
  redirect: vi.fn((url: string) => {
    throw new Error(url);
  }),
  session: vi.fn(),
}));
vi.mock("next/navigation", () => ({ redirect }));
vi.mock("next-intl/server", () => ({ getTranslations: vi.fn() }));
vi.mock("@/lib/auth/auth-server", () => ({ getSession: session, getIsAdmin: () => false }));
vi.mock("@/lib/data/stores/storeQueries", () => ({ getOrderableStores: vi.fn() }));
vi.mock("@/lib/data/catalog/storeProductTypeQueries", () => ({ listActiveStoreProductTypeKeysCached: vi.fn() }));
vi.mock("@/lib/data/imageIntake/imageIntakeQuotaQueries", () => ({ getImageIntakeQuotaSnapshotCached: vi.fn() }));
vi.mock("@/lib/data/user-settings/userSettingsQueries", () => ({ getCollectorPreferencesSnapshot: vi.fn() }));
vi.mock("@/lib/data/dashboard/dashboardPeriods", () => ({ getTodayStart: vi.fn() }));
vi.mock("../../_actions/orderActions", () => ({ createOrderAction: vi.fn() }));
vi.mock("../../_components/share/ProductForm", () => ({ default: () => null }));

import ImageIntakePage from "../image/page";
import NewProductsPage from "../page";

const params = Promise.resolve({ locale: "es" });

beforeEach(() => session.mockResolvedValue(null));

it.each([
  [{}, "/es/orders/new"],
  [{ source: "share" }, "/es/orders/new?source=share"],
  [{ source: "share", stash: "failed" }, "/es/orders/new?source=share&stash=failed"],
  [{ source: "ios-shortcut" }, "/es/orders/new?source=ios-shortcut"],
  [{ source: ["share", "x"], other: "1" }, "/es/orders/new?source=share"],
])("sends the old photo address to the form, keeping %j", async (query, target) => {
  await expect(ImageIntakePage({ params, searchParams: Promise.resolve(query) })).rejects.toThrow(target);
  expect(redirect).toHaveBeenLastCalledWith(target);
});

it.each([
  [{}, "/es/orders/new"],
  [{ source: "share" }, "/es/orders/new?source=share"],
  [{ source: "share", stash: "failed" }, "/es/orders/new?source=share&stash=failed"],
  [{ source: "https://evil.test", stash: "x" }, "/es/orders/new"],
])("comes back to the form after signing in, with %j", async (query, returnTo) => {
  await expect(NewProductsPage({ params, searchParams: Promise.resolve(query) })).rejects.toThrow();
  const url = new URL(redirect.mock.lastCall![0], "https://x.test");
  expect([...url.searchParams.values()]).toEqual([returnTo]);
});

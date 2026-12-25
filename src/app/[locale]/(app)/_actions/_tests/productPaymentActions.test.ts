import { beforeEach, describe, expect, it, vi } from "vitest";

const { getSession, getPayableProducts } = vi.hoisted(() => ({ getSession: vi.fn(), getPayableProducts: vi.fn() }));
vi.mock("@/lib/auth/auth-server", () => ({ getSession }));
vi.mock("@/lib/data/orders/productPaymentQueries", () => ({ getPayableProducts }));
vi.mock("@/lib/data/orders/productPaymentMutations", () => ({}));
vi.mock("@/lib/data/orders/storePaymentMutations", () => ({}));
vi.mock("@/lib/data/orders/paymentAnalytics", () => ({}));
vi.mock("@/lib/cache/revalidateCollectionSurfaces", () => ({}));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));

import { getPayableProductsAction } from "../productPaymentActions";

const STORE_ID = "clstore000000000000000001";

describe("reading a store to pay it", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getPayableProducts.mockResolvedValue(null);
  });

  it("answers the account the screen was opened with", async () => {
    getSession.mockResolvedValue({ user: { id: "u1" } });
    expect(await getPayableProductsAction({ storeId: STORE_ID, userId: "u1" })).toEqual({ ok: true, store: null });
    expect(getPayableProducts).toHaveBeenCalledExactlyOnceWith("u1", STORE_ID);
  });

  it.each([
    ["another account signed in", { user: { id: "u2" } }],
    ["nobody is signed in", null],
  ])("reads nothing when %s", async (_name, session) => {
    getSession.mockResolvedValue(session);
    const answer = await getPayableProductsAction({ storeId: STORE_ID, userId: "u1" });
    expect(answer).toEqual({ ok: false, error: "unauthorized" });
    expect(getPayableProducts).not.toHaveBeenCalled();
  });
});

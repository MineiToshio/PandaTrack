import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildStore } from "@/components/modules/PayProducts/_tests/payProductsFixtures";
import { readPayableProducts } from "@/lib/orders/payableProductsRequest";

const { getSession, getPayableProducts, captureException } = vi.hoisted(() => ({
  getSession: vi.fn(),
  getPayableProducts: vi.fn(),
  captureException: vi.fn(),
}));
vi.mock("@/lib/auth/auth-server", () => ({ getSession }));
vi.mock("@/lib/data/orders/productPaymentQueries", () => ({ getPayableProducts }));
vi.mock("@sentry/nextjs", () => ({ captureException }));

import { GET } from "../route";

const STORE_ID = "clstore000000000000000001";
const answers: Response[] = [];

/** The browser's own request, answered by the route instead of the network. */
function read(storeId = STORE_ID, userId = "u1") {
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    const url = new URL(path, "https://app.test");
    const segment = decodeURIComponent(url.pathname.split("/")[3]);
    expect(url.pathname).toBe(`/api/stores/${encodeURIComponent(segment)}/payable-products`);
    expect(url.href).not.toContain(userId);
    const request = new Request(url, { headers: init.headers });
    const response = await GET(request, { params: Promise.resolve({ storeId: segment }) });
    answers.push(response);
    return response;
  });
  return readPayableProducts({ storeId, userId }, new AbortController().signal);
}

beforeEach(() => {
  vi.clearAllMocks();
  answers.length = 0;
  getSession.mockResolvedValue({ user: { id: "u1" } });
  return () => vi.unstubAllGlobals();
});

describe("reading what can be paid in a store", () => {
  it("gives the screen exactly what the server read, dates included", async () => {
    const [first, ...rest] = buildStore().products;
    const products = [{ ...first, expectedDeliveryFrom: new Date("2026-12-01T00:00:00.000Z") }, ...rest];
    const store = { ...buildStore(), store: { id: STORE_ID, name: "Pop Dealer" }, products };
    getPayableProducts.mockResolvedValue(store);
    expect(await read()).toEqual({ ok: true, store });
    expect(getPayableProducts).toHaveBeenCalledExactlyOnceWith("u1", STORE_ID);
  });

  it("answers null for a store where the collector has nothing, be it somebody else's or none", async () => {
    getPayableProducts.mockResolvedValue(null);
    expect(await read("clstore000000000000000009")).toEqual({ ok: true, store: null });
    expect(getPayableProducts).toHaveBeenCalledExactlyOnceWith("u1", "clstore000000000000000009");
  });

  it.each([
    ["another account signed in", { user: { id: "u2" } }],
    ["nobody is signed in", null],
  ])("reads nothing when %s", async (_name, session) => {
    getSession.mockResolvedValue(session);
    expect(await read()).toEqual({ ok: false, error: "unauthorized" });
    expect(answers[0].status).toBe(401);
    expect(getPayableProducts).not.toHaveBeenCalled();
    expect(captureException).not.toHaveBeenCalled();
  });

  it("needs to be told the account", async () => {
    const request = new Request("https://app.test/api");
    expect((await GET(request, { params: Promise.resolve({ storeId: STORE_ID }) })).status).toBe(401);
  });

  it("refuses a store id that cannot be one", async () => {
    expect(await read("x".repeat(201))).toEqual({ ok: false, error: "server_error" });
    expect(answers[0].status).toBe(400);
    expect(getPayableProducts).not.toHaveBeenCalled();
  });

  it("reports a failed read once and keeps its detail on the server", async () => {
    getPayableProducts.mockRejectedValue(new Error("connection lost"));
    expect(await read()).toEqual({ ok: false, error: "server_error" });
    expect(answers[0].status).toBe(500);
    expect(captureException).toHaveBeenCalledOnce();
  });

  it("is never cached, whatever it answers", async () => {
    getPayableProducts.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("connection lost"));
    await read();
    await read();
    await read("x".repeat(201));
    getSession.mockResolvedValue(null);
    await read();
    const policies = answers.map((response) => response.headers.get("Cache-Control"));
    expect(policies).toEqual(Array(4).fill("private, no-store"));
  });
});

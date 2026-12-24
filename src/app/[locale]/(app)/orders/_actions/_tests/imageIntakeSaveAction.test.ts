import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  getSessionMock,
  getPostHogClientMock,
  captureMock,
  shutdownMock,
  createOrderMock,
  addOrderPaymentMock,
  createDeliveryMock,
  captureExceptionMock,
} = vi.hoisted(() => ({
  getSessionMock: vi.fn(),
  getPostHogClientMock: vi.fn(),
  captureMock: vi.fn(),
  shutdownMock: vi.fn(),
  createOrderMock: vi.fn(),
  addOrderPaymentMock: vi.fn(),
  createDeliveryMock: vi.fn(),
  captureExceptionMock: vi.fn(),
}));

vi.mock("@/lib/cache/revalidateCollectionSurfaces", () => ({ revalidateCollectionSurfaces: vi.fn() }));

vi.mock("@/lib/auth/auth-server", () => ({ getSession: getSessionMock }));
vi.mock("@/lib/analytics/posthog-server", () => ({ getPostHogClient: getPostHogClientMock }));
vi.mock("@/lib/data/orders/orderMutations", () => ({ createOrder: createOrderMock }));
// Doubled only so the suite can prove it is never reached: a draft's delivery block is an expected
// arrival window plus a shipping cost, and a delivery is a shipment that already went out.
vi.mock("@/lib/data/deliveries/deliveryMutations", () => ({ createDelivery: createDeliveryMock }));
vi.mock("@sentry/nextjs", () => ({ captureException: captureExceptionMock }));

import { saveOrderFromDraftAction as saveOrderForAccount } from "../imageIntakeSaveAction";

function saveOrderFromDraftAction(draft: unknown, rate?: unknown, breakdown?: unknown, usageId?: unknown) {
  return saveOrderForAccount(draft, rate, breakdown, usageId, "user-1");
}

const USER_SESSION = { user: { id: "user-1" } };
const STORE_ID = "clh1234567890abcdefghijkl";
const ORDER_ID = "clo1234567890abcdefghijkl";
const USAGE_ID = "clh1234567890abcdefghijklm";

function field<T>(value: T | null, source: "read" | "assumed" | null) {
  return { value, source };
}

function buildDraft(overrides: Record<string, unknown> = {}) {
  return {
    store: { matchedStoreId: STORE_ID, name: field("Pop Dealer", "read"), phone: field(null, null), candidates: [] },
    currency: field("PEN", "read"),
    orderDate: field("2026-07-20", "read"),
    totalCost: field(15000, "read"),
    groups: [
      {
        sourcePhrase: "el pack chase de Gojo",
        reason: "split" as const,
        doubtful: false,
        priceSplit: "explicit-unit" as const,
        products: [
          { name: "Gojo", unitPrice: 9000 },
          { name: "Gojo (chase)", unitPrice: 6000 },
        ],
      },
    ],
    payments: [],
    delivery: null,
    warnings: [],
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  getPostHogClientMock.mockReturnValue({ capture: captureMock, shutdown: shutdownMock });
  getSessionMock.mockResolvedValue(USER_SESSION);
  createOrderMock.mockResolvedValue({
    ok: true,
    orderId: ORDER_ID,
    humanReadableId: "Figure",
    paymentIds: [],
    productIds: [ORDER_ID, "other"],
    batchId: "batch",
  });
  addOrderPaymentMock.mockResolvedValue({ ok: true, paymentId: "pay-1" });
});

describe("saveOrderFromDraftAction", () => {
  it("refuses an unauthenticated caller before writing anything", async () => {
    getSessionMock.mockResolvedValue(null);

    const result = await saveOrderFromDraftAction(buildDraft(), undefined, undefined, USAGE_ID);

    expect(result).toEqual({ ok: false, code: "unauthorized" });
    expect(createOrderMock).not.toHaveBeenCalled();
  });

  it("refuses a confirmation from a previously mounted account before persistence", async () => {
    getSessionMock.mockResolvedValue({ user: { id: "user-2" } });

    await expect(saveOrderForAccount(buildDraft(), null, undefined, USAGE_ID, "user-1")).resolves.toEqual({
      ok: false,
      code: "account-changed",
    });
    expect(createOrderMock).not.toHaveBeenCalled();
  });

  it("rejects a payload that does not re-parse against the draft contract", async () => {
    const result = await saveOrderFromDraftAction(
      { store: { matchedStoreId: STORE_ID }, injected: true },
      undefined,
      undefined,
      USAGE_ID,
    );

    expect(result).toEqual({ ok: false, code: "invalid-draft" });
    expect(createOrderMock).not.toHaveBeenCalled();
  });

  it("requires a store before it will write an order", async () => {
    const base = buildDraft();
    const draft = { ...base, store: { ...base.store, matchedStoreId: null } };

    const result = await saveOrderFromDraftAction(draft, undefined, undefined, USAGE_ID);

    expect(result).toEqual({ ok: false, code: "store-required" });
    expect(createOrderMock).not.toHaveBeenCalled();
  });

  it("requires a total before it will write an order", async () => {
    const result = await saveOrderFromDraftAction(
      buildDraft({ totalCost: field(null, null) }),
      undefined,
      undefined,
      USAGE_ID,
    );

    expect(result).toEqual({ ok: false, code: "total-required" });
    expect(createOrderMock).not.toHaveBeenCalled();
  });

  it("writes the order with one item per confirmed product without mixing confirmation into the note", async () => {
    const result = await saveOrderFromDraftAction(buildDraft(), undefined, undefined, USAGE_ID);

    expect(result).toMatchObject({
      ok: true,
      orderId: ORDER_ID,
      paymentsRecorded: 0,
      paymentsSkipped: 0,
      skippedBreakdownIndexes: [],
      breakdownDropped: 0,
    });
    expect(createOrderMock).toHaveBeenCalledExactlyOnceWith("user-1", expect.anything(), USAGE_ID, []);
    const [, input] = createOrderMock.mock.calls[0];
    expect(input.items).toHaveLength(2);
    expect(input.items[0]).toMatchObject({ name: "Gojo", quantity: 1, position: 1 });
    expect(input.note).toBeUndefined();
  });

  it("carries the extracted arrival window onto the order, and creates no delivery from it", async () => {
    const result = await saveOrderFromDraftAction(
      buildDraft({
        delivery: {
          expectedFrom: field("2026-08-01", "read"),
          expectedTo: field("2026-08-15", "read"),
          cost: field(2500, "read"),
        },
      }),
      undefined,
      undefined,
      USAGE_ID,
    );

    expect(result).toMatchObject({ ok: true });
    const [, input] = createOrderMock.mock.calls[0];
    expect(input.expectedDeliveryFrom.toISOString()).toContain("2026-08-01");
    expect(input.expectedDeliveryTo.toISOString()).toContain("2026-08-15");
    expect(createDeliveryMock).not.toHaveBeenCalled();
  });

  it("passes payment breakdowns into the only write and never commits a separate payment", async () => {
    const lines = [{ position: 1, amountMinor: 2000 }];
    const draft = buildDraft({ payments: [{ amount: field(5000, "read"), paidAt: field("2026-07-21", "read") }] });
    createOrderMock.mockResolvedValueOnce({
      ok: true,
      orderId: ORDER_ID,
      paymentIds: ["payment"],
      productIds: [ORDER_ID],
      batchId: "batch",
    });
    const result = await saveOrderFromDraftAction(draft, null, [{ paymentIndex: 0, lines }], USAGE_ID);
    expect(result).toMatchObject({ ok: true, paymentsRecorded: 1, paymentIds: ["payment"] });
    expect(createOrderMock.mock.calls[0][3]).toEqual([{ amount: 5000, paymentDate: new Date("2026-07-21"), lines }]);
    expect(addOrderPaymentMock).not.toHaveBeenCalled();
  });
  it("rejects an invalid payment before writing", async () => {
    const draft = buildDraft({ payments: [{ amount: field(5000, "read"), paidAt: field(null, null) }] });
    expect(await saveOrderFromDraftAction(draft, null, [], USAGE_ID)).toMatchObject({ ok: false });
    expect(createOrderMock).not.toHaveBeenCalled();
  });
  it("returns the stored confirmation and does not duplicate analytics", async () => {
    createOrderMock.mockResolvedValueOnce({
      ok: true,
      replayed: true,
      orderId: ORDER_ID,
      productIds: [ORDER_ID],
      batchId: "batch",
      paymentIds: ["p"],
    });
    expect(await saveOrderFromDraftAction(buildDraft(), null, [], USAGE_ID)).toMatchObject({
      ok: true,
      productIds: [ORDER_ID],
      paymentsRecorded: 1,
    });
    expect(captureMock).not.toHaveBeenCalled();
  });
  it("maps a missing store from the mutation to its own code", async () => {
    createOrderMock.mockResolvedValue({ ok: false, error: "STORE_NOT_FOUND" });

    const result = await saveOrderFromDraftAction(buildDraft(), undefined, undefined, USAGE_ID);

    expect(result).toEqual({ ok: false, code: "store-not-found" });
  });

  it("reports an unexpected failure to Sentry and returns a generic code", async () => {
    createOrderMock.mockRejectedValue(new Error("connection lost"));

    const result = await saveOrderFromDraftAction(buildDraft(), undefined, undefined, USAGE_ID);

    expect(result).toEqual({ ok: false, code: "server-error" });
    expect(captureExceptionMock).toHaveBeenCalled();
  });

  it("stores the exchange rate the review screen confirmed, so the order counts toward base totals", async () => {
    const result = await saveOrderFromDraftAction(buildDraft(), 3.812345, undefined, USAGE_ID);

    expect(result).toMatchObject({ ok: true });
    const [, input] = createOrderMock.mock.calls[0];
    // A stored rate is what keeps the order out of the FX-pending bucket the dashboard excludes.
    expect(input.exchangeRate).toBe(3.812345);
  });

  it("saves without a rate when the collector left the field empty", async () => {
    const result = await saveOrderFromDraftAction(buildDraft(), null, undefined, USAGE_ID);

    expect(result).toMatchObject({ ok: true });
    const [, input] = createOrderMock.mock.calls[0];
    expect(input.exchangeRate).toBeNull();
  });

  it("refuses a rate the order schema would reject rather than writing a corrupt one", async () => {
    // Seven decimals: past the precision `exchangeRateSchema` allows.
    const result = await saveOrderFromDraftAction(buildDraft(), 3.8123456, undefined, USAGE_ID);

    expect(result).toEqual({ ok: false, code: "invalid-draft" });
    expect(createOrderMock).not.toHaveBeenCalled();
  });

  it("never attaches extracted content to the confirmation analytics event", async () => {
    await saveOrderFromDraftAction(buildDraft(), undefined, undefined, USAGE_ID);

    expect(captureMock).toHaveBeenCalledOnce();
    const serialized = JSON.stringify(captureMock.mock.calls);
    expect(serialized).not.toContain("Gojo");
    expect(serialized).not.toContain("pack chase");
  });
});

describe("saveOrderFromDraftAction · products without a price", () => {
  function draftWithPrices(total: number, prices: (number | null)[]) {
    const base = buildDraft();
    return buildDraft({
      totalCost: field(total, "read"),
      groups: [{ ...base.groups[0], products: prices.map((unitPrice, index) => ({ name: `P${index}`, unitPrice })) }],
    });
  }

  it("refuses a total that leaves nothing for them, before writing", async () => {
    expect(await saveOrderFromDraftAction(draftWithPrices(10000, [10000, null]), null, undefined, USAGE_ID)).toEqual({
      ok: false,
      code: "price-required",
    });
    expect(createOrderMock).not.toHaveBeenCalled();
  });

  it("saves them without a unit price while the total covers them", async () => {
    expect(
      await saveOrderFromDraftAction(draftWithPrices(10000, [null, null]), null, undefined, USAGE_ID),
    ).toMatchObject({ ok: true });
    expect(createOrderMock.mock.calls[0][1].items).toMatchObject([{ unitPrice: null }, { unitPrice: null }]);
  });

  it("saves a purchase made only of gifts", async () => {
    expect(await saveOrderFromDraftAction(draftWithPrices(0, [0]), null, undefined, USAGE_ID)).toMatchObject({
      ok: true,
    });
    expect(createOrderMock.mock.calls[0][1].totalCost).toBe(0);
  });

  it("refuses a total of zero beside a price, before writing", async () => {
    expect(await saveOrderFromDraftAction(draftWithPrices(0, [10000, 0]), null, undefined, USAGE_ID)).toEqual({
      ok: false,
      code: "total-zero",
    });
    expect(createOrderMock).not.toHaveBeenCalled();
  });

  it("maps the mutation's own refusal to the same code", async () => {
    createOrderMock.mockResolvedValue({ ok: false, error: "UNIT_PRICE_REQUIRED" });
    expect(await saveOrderFromDraftAction(buildDraft(), null, undefined, USAGE_ID)).toEqual({
      ok: false,
      code: "price-required",
    });
  });
});

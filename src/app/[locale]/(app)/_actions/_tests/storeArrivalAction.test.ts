import { POSTHOG_EVENTS } from "@/lib/constants";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  getSessionMock,
  recordArrivalMock,
  getEligibleProductsForStoreMock,
  getOrderDetailMock,
  posthogCaptureMock,
  revalidateMock,
  runOrderCloseMoneyTransactionMock,
} = vi.hoisted(() => ({
  getSessionMock: vi.fn(),
  recordArrivalMock: vi.fn(),
  getEligibleProductsForStoreMock: vi.fn(),
  getOrderDetailMock: vi.fn(),
  posthogCaptureMock: vi.fn(),
  revalidateMock: vi.fn(),
  runOrderCloseMoneyTransactionMock: vi.fn(),
}));

// Cache revalidation is a Next request-scoped API; the unit under test only needs it to be
// called, and calling it for real here throws outside a request.
vi.mock("@/lib/cache/revalidateCollectionSurfaces", () => ({
  revalidateCollectionSurfaces: revalidateMock,
}));

vi.mock("@/lib/auth/auth-server", () => ({ getSession: getSessionMock }));

vi.mock("@/lib/data/deliveries/deliveryMutations", () => ({ recordArrival: recordArrivalMock }));

vi.mock("@/lib/data/deliveries/deliveryQueries", () => ({
  getEligibleProductsForStore: getEligibleProductsForStoreMock,
}));

vi.mock("@/lib/data/orders/orderQueries", () => ({ getOrderDetail: getOrderDetailMock }));

vi.mock("@/lib/data/orders/storePaymentMutations", () => ({
  runOrderCloseMoneyTransaction: runOrderCloseMoneyTransactionMock,
}));

vi.mock("@/lib/analytics/posthog-server", () => ({
  getPostHogClient: () => ({ capture: posthogCaptureMock, shutdown: vi.fn() }),
}));

vi.mock("@sentry/nextjs", () => ({
  withScope: (callback: (scope: unknown) => void) => callback({ setTag: vi.fn(), setContext: vi.fn() }),
  captureException: vi.fn(),
}));

import { storeArrivalAction, type StoreArrivalActionInput } from "../storeArrivalAction";
import { addUtcDays, utcMidnightToday } from "@/test/domainDateFixtures";

const AUTHENTICATED_SESSION = { user: { id: "user-1" } };
const VALID_STORE_ID = "clh1234567890abcdefghijk";
const PRODUCT_A = "clh0000000000abcdefghijk";
const PRODUCT_B = "clh1111111111abcdefghijk";
const RECEIVED_DATE = new Date("2026-05-02T00:00:00.000Z");

function buildInput(overrides: Partial<StoreArrivalActionInput> = {}): StoreArrivalActionInput {
  return {
    storeId: VALID_STORE_ID,
    productIds: [PRODUCT_A, PRODUCT_B],
    receivedDate: RECEIVED_DATE,
    settleRemainder: true,
    settlementIntents: [
      { orderId: ORDER_A_SNAPSHOT.orderId, previewVersion: "a".repeat(64) },
      { orderId: ORDER_B_SNAPSHOT.orderId, previewVersion: "b".repeat(64) },
    ],
    ...overrides,
  };
}

const ORDER_A_SNAPSHOT = {
  orderId: "clhaaaaaaaaaaabcdefghijk",
  storeId: VALID_STORE_ID,
  currencyCode: "USD",
  totalCost: 5000,
  allocatedAmountMinor: 0,
  adjustmentLineTotalMinor: 0,
  orderDate: new Date("2026-03-01T00:00:00.000Z"),
  humanReadableId: "PED-001",
};

const ORDER_B_SNAPSHOT = {
  orderId: "clhbbbbbbbbbbabcdefghijk",
  storeId: VALID_STORE_ID,
  currencyCode: "USD",
  totalCost: 3000,
  allocatedAmountMinor: 0,
  adjustmentLineTotalMinor: 0,
  orderDate: new Date("2026-03-05T00:00:00.000Z"),
  humanReadableId: "PED-002",
};

describe("storeArrivalAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getSessionMock.mockResolvedValue(AUTHENTICATED_SESSION);
    recordArrivalMock.mockResolvedValue({
      ok: true,
      deliveryId: "delivery-1",
      productCount: 2,
      orderCount: 2,
      closedOrders: [],
      moneyOutcomes: [],
    });
    runOrderCloseMoneyTransactionMock.mockResolvedValue([]);
    // Empty by default: no eligible product maps to an order, so the partial-branch lookup (BLOCKER
    // F3 wiring) finds nothing to add and every existing test below keeps its original shape. The
    // dedicated tests for that branch configure this explicitly.
    getEligibleProductsForStoreMock.mockResolvedValue({ byOrder: [] });
    getOrderDetailMock.mockResolvedValue({ currencyCode: "USD" });
  });

  it("rejects an unauthenticated caller before touching the data layer", async () => {
    getSessionMock.mockResolvedValue(null);

    const result = await storeArrivalAction(buildInput());

    expect(result).toEqual({ ok: false, error: "unauthorized" });
    expect(recordArrivalMock).not.toHaveBeenCalled();
  });

  it("writes a single already-received delivery for the whole selection", async () => {
    const result = await storeArrivalAction(buildInput());

    expect(recordArrivalMock).toHaveBeenCalledTimes(1);
    expect(recordArrivalMock).toHaveBeenCalledWith("user-1", {
      settleRemainder: true,
      settlementIntents: buildInput().settlementIntents,
      storeId: VALID_STORE_ID,
      receivedDate: RECEIVED_DATE,
      productIds: [PRODUCT_A, PRODUCT_B],
    });
    expect(result).toEqual({ ok: true, deliveryId: "delivery-1", productCount: 2, orderCount: 2, moneyOutcomes: [] });
  });

  it("returns the server's own counts, so the client never has to infer how many orders it hit", async () => {
    recordArrivalMock.mockResolvedValue({
      ok: true,
      deliveryId: "delivery-9",
      productCount: 5,
      orderCount: 3,
      closedOrders: [],
      moneyOutcomes: [],
    });

    const result = await storeArrivalAction(buildInput());

    expect(result).toEqual({ ok: true, deliveryId: "delivery-9", productCount: 5, orderCount: 3, moneyOutcomes: [] });
  });

  it("refuses an invalid store id", async () => {
    const result = await storeArrivalAction(buildInput({ storeId: "not-a-cuid" }));

    expect(result).toEqual({ ok: false, error: "INVALID_STORE_ID" });
    expect(recordArrivalMock).not.toHaveBeenCalled();
  });

  it("refuses an empty selection", async () => {
    const result = await storeArrivalAction(buildInput({ productIds: [] }));

    expect(result).toEqual({ ok: false, error: "NO_PRODUCTS_SELECTED" });
    expect(recordArrivalMock).not.toHaveBeenCalled();
  });

  it("drops a cost, a currency, a rate and a dispatch date sent by an older client", async () => {
    const stale = { cost: 1500, currencyCode: "JPY", exchangeRate: 0.02, shippedDate: new Date("2026-04-20") };

    const result = await storeArrivalAction({ ...buildInput(), ...stale });

    expect(result.ok).toBe(true);
    for (const key of Object.keys(stale)) expect(recordArrivalMock.mock.calls[0][1]).not.toHaveProperty(key);
  });

  it("refuses a future arrival date", async () => {
    const future = addUtcDays(utcMidnightToday(), 1);

    const result = await storeArrivalAction(buildInput({ receivedDate: future }));

    expect(result).toEqual({ ok: false, error: "RECEIVED_DATE_IN_FUTURE" });
    expect(recordArrivalMock).not.toHaveBeenCalled();
  });

  /**
   * Ownership and store scope are never re-checked here: `recordArrival` re-reads every product
   * inside its transaction, so the only correct behaviour for this action is to relay the refusal
   * untouched. A second copy of the rule up here would be the thing that drifts.
   */
  it("relays a foreign-store refusal from the data layer untouched", async () => {
    recordArrivalMock.mockResolvedValue({ ok: false, error: "PRODUCTS_FROM_DIFFERENT_STORE" });

    const result = await storeArrivalAction(buildInput());

    expect(result).toEqual({ ok: false, error: "PRODUCTS_FROM_DIFFERENT_STORE", ineligibleProductIds: undefined });
  });

  it("relays a cancelled-order refusal from the data layer", async () => {
    recordArrivalMock.mockResolvedValue({ ok: false, error: "ORDER_CANCELLED" });

    const result = await storeArrivalAction(buildInput());

    expect(result.ok).toBe(false);
    expect(result).toMatchObject({ error: "ORDER_CANCELLED" });
  });

  it("propagates the ineligible product ids so the client can flag exactly those rows", async () => {
    recordArrivalMock.mockResolvedValue({
      ok: false,
      error: "PRODUCT_NOT_ELIGIBLE",
      ineligibleProductIds: [PRODUCT_B],
    });

    const result = await storeArrivalAction(buildInput());

    expect(result).toEqual({
      ok: false,
      error: "PRODUCT_NOT_ELIGIBLE",
      ineligibleProductIds: [PRODUCT_B],
    });
  });

  it("does not revalidate or report a refused write", async () => {
    recordArrivalMock.mockResolvedValue({ ok: false, error: "PRODUCT_NOT_ELIGIBLE" });

    await storeArrivalAction(buildInput());

    expect(revalidateMock).not.toHaveBeenCalled();
    expect(posthogCaptureMock).not.toHaveBeenCalled();
  });

  it("invalidates the cached collection surfaces after a successful write", async () => {
    await storeArrivalAction(buildInput());

    expect(revalidateMock).toHaveBeenCalledTimes(1);
  });

  it("captures the funnel event with the store, the counts and the backdating flag", async () => {
    await storeArrivalAction(buildInput());

    expect(posthogCaptureMock).toHaveBeenCalledWith({
      distinctId: "user-1",
      event: POSTHOG_EVENTS.DELIVERY.STORE_ARRIVAL_LOGGED,
      properties: {
        deliveryId: "delivery-1",
        store_id: VALID_STORE_ID,
        entry_point: "orders_store_view",
        product_count: 2,
        order_count: 2,
        backdated: true,
        settled: false,
        settlement_branch: "not_settled",
        settlement_amount_minor: 0,
        settlement_date_edited: false,
      },
    });
  });

  it("reports a server error without leaking the exception", async () => {
    recordArrivalMock.mockRejectedValue(new Error("boom"));

    const result = await storeArrivalAction(buildInput());

    expect(result).toEqual({ ok: false, error: "server_error" });
  });

  it("commits the settlement intent with the delivery and returns the same transaction outcome", async () => {
    const moneyOutcomes = [
      {
        orderId: buildInput().productIds[0],
        currencyCode: "USD",
        status: "settled",
        consumedMinor: 100,
        settledAmountMinor: 400,
      },
    ];
    recordArrivalMock.mockResolvedValueOnce({
      ok: true,
      deliveryId: "d",
      productCount: 1,
      orderCount: 1,
      moneyOutcomes,
    });
    const result = await storeArrivalAction(buildInput());
    expect(result).toMatchObject({ ok: true, moneyOutcomes });
    expect(recordArrivalMock).toHaveBeenCalledWith(
      "user-1",
      expect.objectContaining({ settleRemainder: true, settlementIntents: buildInput().settlementIntents }),
    );
    expect(runOrderCloseMoneyTransactionMock).not.toHaveBeenCalled();
  });
});

import { POSTHOG_EVENTS } from "@/lib/constants";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  getSessionMock,
  recordArrivalMock,
  getDeliverySourceOrderMock,
  getOrderDetailMock,
  posthogCaptureMock,
  runOrderCloseMoneyTransactionMock,
} = vi.hoisted(() => ({
  getSessionMock: vi.fn(),
  recordArrivalMock: vi.fn(),
  getDeliverySourceOrderMock: vi.fn(),
  getOrderDetailMock: vi.fn(),
  posthogCaptureMock: vi.fn(),
  runOrderCloseMoneyTransactionMock: vi.fn(),
}));

// Cache revalidation is a Next request-scoped API; the unit under test only needs it to be
// called, and calling it for real here throws outside a request.
vi.mock("@/lib/cache/revalidateCollectionSurfaces", () => ({
  revalidateCollectionSurfaces: vi.fn(),
}));

vi.mock("@/lib/auth/auth-server", () => ({ getSession: getSessionMock }));

vi.mock("@/lib/data/deliveries/deliveryMutations", () => ({ recordArrival: recordArrivalMock }));

vi.mock("@/lib/data/deliveries/deliveryQueries", () => ({ getDeliverySourceOrder: getDeliverySourceOrderMock }));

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

import { quickArrivalAction, type QuickArrivalActionInput } from "../quickArrivalAction";
import { addUtcDays, utcMidnightToday } from "@/test/domainDateFixtures";

const AUTHENTICATED_SESSION = { user: { id: "user-1" } };
const VALID_ORDER_ID = "clh1234567890abcdefghijk";
const VALID_PRODUCT_ID = "clh0000000000abcdefghijk";
const RECEIVED_DATE = new Date("2026-05-02T00:00:00.000Z");

function buildInput(overrides: Partial<QuickArrivalActionInput> = {}): QuickArrivalActionInput {
  return {
    orderId: VALID_ORDER_ID,
    productIds: [VALID_PRODUCT_ID],
    receivedDate: RECEIVED_DATE,
    settleRemainder: true,
    settlementIntents: [{ orderId: VALID_ORDER_ID, previewVersion: "a".repeat(64) }],
    ...overrides,
  };
}

describe("quickArrivalAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getSessionMock.mockResolvedValue(AUTHENTICATED_SESSION);
    getDeliverySourceOrderMock.mockResolvedValue({
      orderId: VALID_ORDER_ID,
      orderHumanReadableId: "PED-001",
      storeId: "store-1",
      storeName: "AmiAmi",
      status: "OPEN",
    });
    recordArrivalMock.mockResolvedValue({
      ok: true,
      deliveryId: "delivery-1",
      productCount: 1,
      orderCount: 1,
      closedOrders: [],
      moneyOutcomes: [],
    });
    runOrderCloseMoneyTransactionMock.mockResolvedValue([]);
    // Default recordArrival leaves the order open (`closedOrders: []`), and `settleRemainder`
    // defaults to `true` (BLOCKER F3 wiring): most tests below hit the new partial-branch lookup,
    // so it needs a harmless default resolution to avoid an unrelated real-Prisma call.
    getOrderDetailMock.mockResolvedValue({ currencyCode: "USD" });
  });

  it("rejects an unauthenticated caller before touching the data layer", async () => {
    getSessionMock.mockResolvedValue(null);

    const result = await quickArrivalAction(buildInput());

    expect(result).toEqual({ ok: false, error: "unauthorized" });
    expect(getDeliverySourceOrderMock).not.toHaveBeenCalled();
    expect(recordArrivalMock).not.toHaveBeenCalled();
  });

  it("creates a delivery already received, with the store resolved from the owned order", async () => {
    const result = await quickArrivalAction(buildInput());

    expect(result).toEqual({ ok: true, deliveryId: "delivery-1", productCount: 1, moneyOutcomes: [] });
    expect(recordArrivalMock).toHaveBeenCalledWith("user-1", {
      settleRemainder: true,
      settlementIntents: buildInput().settlementIntents,
      storeId: "store-1",
      receivedDate: RECEIVED_DATE,
      productIds: [VALID_PRODUCT_ID],
    });
  });

  it("never calls the money transaction when no order closed and the checkbox is unchecked", async () => {
    await quickArrivalAction(buildInput({ settleRemainder: false }));

    expect(runOrderCloseMoneyTransactionMock).not.toHaveBeenCalled();
  });

  it("drops a cost, a currency, a rate and a dispatch date sent by an older client", async () => {
    const stale = { cost: 1500, currencyCode: "JPY", exchangeRate: 0.02, shippedDate: new Date("2026-04-20") };

    const result = await quickArrivalAction({ ...buildInput(), ...stale });

    expect(result.ok).toBe(true);
    for (const key of Object.keys(stale)) expect(recordArrivalMock.mock.calls[0][1]).not.toHaveProperty(key);
  });

  it("refuses a future arrival date", async () => {
    const future = addUtcDays(utcMidnightToday(), 1);

    const result = await quickArrivalAction(buildInput({ receivedDate: future }));

    expect(result).toEqual({ ok: false, error: "RECEIVED_DATE_IN_FUTURE" });
    expect(recordArrivalMock).not.toHaveBeenCalled();
  });

  it("refuses an order that is not the caller's", async () => {
    getDeliverySourceOrderMock.mockResolvedValue(null);

    const result = await quickArrivalAction(buildInput());

    expect(result).toEqual({ ok: false, error: "ORDER_NOT_FOUND" });
    expect(recordArrivalMock).not.toHaveBeenCalled();
  });

  /**
   * The cancelled-order refusal moved into `recordArrival`, so every entry point into a delivery
   * inherits it (the create wizard's product picker never filtered cancelled orders either). This
   * action must therefore relay it rather than pre-empt it: a second copy up here would be the
   * thing that drifts once the two paths change independently.
   */
  it("relays the cancelled-order refusal now owned by the data layer", async () => {
    getDeliverySourceOrderMock.mockResolvedValue({
      orderId: VALID_ORDER_ID,
      orderHumanReadableId: "PED-001",
      storeId: "store-1",
      storeName: "AmiAmi",
      status: "CANCELLED",
    });
    recordArrivalMock.mockResolvedValue({ ok: false, error: "ORDER_CANCELLED" });

    const result = await quickArrivalAction(buildInput());

    expect(result).toEqual({ ok: false, error: "ORDER_CANCELLED" });
    // The refusal is decided inside the transaction, against the products' real orders.
    expect(recordArrivalMock).toHaveBeenCalledTimes(1);
    expect(runOrderCloseMoneyTransactionMock).not.toHaveBeenCalled();
  });

  it("surfaces a data-layer refusal unchanged", async () => {
    recordArrivalMock.mockResolvedValue({ ok: false, error: "PRODUCT_NOT_ELIGIBLE" });

    const result = await quickArrivalAction(buildInput());

    expect(result).toEqual({ ok: false, error: "PRODUCT_NOT_ELIGIBLE" });
  });

  it.each(["actions_card", "mobile_actions", "dashboard_activity", "order_list"] as const)(
    "records the %s source on the successful arrival",
    async (source) => {
      await quickArrivalAction(buildInput({ source }));

      expect(posthogCaptureMock).toHaveBeenCalledWith(
        expect.objectContaining({
          distinctId: "user-1",
          event: POSTHOG_EVENTS.DELIVERY.QUICK_ARRIVAL_LOGGED,
          properties: expect.objectContaining({
            deliveryId: "delivery-1",
            product_count: 1,
            backdated: true,
            entry_point: source,
          }),
        }),
      );
    },
  );

  it("reports a server error without leaking the exception", async () => {
    recordArrivalMock.mockRejectedValue(new Error("boom"));

    const result = await quickArrivalAction(buildInput());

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
    const result = await quickArrivalAction(buildInput());
    expect(result).toMatchObject({ ok: true, moneyOutcomes });
    expect(recordArrivalMock).toHaveBeenCalledWith(
      "user-1",
      expect.objectContaining({ settleRemainder: true, settlementIntents: buildInput().settlementIntents }),
    );
    expect(runOrderCloseMoneyTransactionMock).not.toHaveBeenCalled();
  });
});

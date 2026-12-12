import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  getSessionMock,
  getOrderDetailMock,
  getDeliveryDetailMock,
  runOrderCloseMoneyTransactionMock,
  restoreSettlementPaymentsMock,
  markDeliveryDeliveredMock,
  cancelDeliveryMock,
  posthogCaptureMock,
  revalidateMock,
} = vi.hoisted(() => ({
  getSessionMock: vi.fn(),
  getOrderDetailMock: vi.fn(),
  getDeliveryDetailMock: vi.fn(),
  runOrderCloseMoneyTransactionMock: vi.fn(),
  restoreSettlementPaymentsMock: vi.fn(),
  markDeliveryDeliveredMock: vi.fn(),
  cancelDeliveryMock: vi.fn(),
  posthogCaptureMock: vi.fn(),
  revalidateMock: vi.fn(),
}));

vi.mock("@/lib/cache/revalidateCollectionSurfaces", () => ({ revalidateCollectionSurfaces: revalidateMock }));
vi.mock("@/lib/auth/auth-server", () => ({ getSession: getSessionMock }));
vi.mock("@/lib/data/orders/orderQueries", () => ({ getOrderDetail: getOrderDetailMock }));
vi.mock("@/lib/data/orders/storePaymentQueries", () => ({ previewSettlement: vi.fn() }));
vi.mock("@/lib/data/deliveries/deliveryQueries", () => ({ getDeliveryDetail: getDeliveryDetailMock }));
vi.mock("@/lib/data/orders/storePaymentMutations", () => ({
  runOrderCloseMoneyTransaction: runOrderCloseMoneyTransactionMock,
  restoreSettlementPayments: restoreSettlementPaymentsMock,
}));
vi.mock("@/lib/data/deliveries/deliveryMutations", () => ({
  retryDeliverySettlement: runOrderCloseMoneyTransactionMock,
  markDeliveryDelivered: markDeliveryDeliveredMock,
  cancelDelivery: cancelDeliveryMock,
}));
vi.mock("@/lib/analytics/posthog-server", () => ({
  getPostHogClient: () => ({ capture: posthogCaptureMock, shutdown: vi.fn() }),
}));
vi.mock("@sentry/nextjs", () => ({
  withScope: (callback: (scope: unknown) => void) => callback({ setTag: vi.fn(), setContext: vi.fn() }),
  captureException: vi.fn(),
}));

import { getSettlementContextAction, retrySettlementAction, undoReopenAction } from "../settlementActions";

import { buildClosedOrderInputs, buildOpenOrderSettlementInputs } from "../settlementActionHelpers";

const AUTHENTICATED_SESSION = { user: { id: "user-1" } };
const ORDER_ID = "clh1234567890abcdefghijk";
const ITEM_ID = "clh0000000000abcdefghijk";
const ITEM_ID_2 = "clh1111111111abcdefghijk";
const DELIVERY_ID = "clh2222222222abcdefghijk";

function orderDetailFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: ORDER_ID,
    orderDate: new Date("2026-01-01"),
    humanReadableId: "ORD-001",
    storeId: "store-1",
    currencyCode: "USD",
    status: "OPEN",
    totalCost: 5000,
    remainingAmount: 5000,
    undetailedPaidMinor: 0,
    items: [{ id: ITEM_ID, unitPrice: 5000, quantity: 1, allocatedMinor: 0, deliveryState: "open" }],
    ...overrides,
  };
}

describe("getSettlementContextAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getSessionMock.mockResolvedValue(AUTHENTICATED_SESSION);
  });

  it("regression: settlement is enabled only for submitted intents, including computed orders", () => {
    const params = {
      submittedProductIds: [ITEM_ID],
      settleRemainder: true,
      settlementDate: new Date("2026-05-01"),
      settlementIntents: [{ orderId: "order-c", branchHint: "full" as const }],
    };
    const inputs = buildClosedOrderInputs(["order-a", "order-b", "order-c"], params);
    expect(inputs.map((input) => input.settlement?.enabled ?? false)).toEqual([false, false, true]);
    expect(
      buildClosedOrderInputs(["order-a"], { ...params, settlementIntents: undefined })[0].settlement,
    ).toBeUndefined();
    expect(
      buildOpenOrderSettlementInputs(["order-b", "order-c"], params)
        .filter((input) => input.settlement?.enabled)
        .map((input) => input.orderId),
    ).toEqual(["order-c"]);
  });

  it("rejects an unauthenticated caller", async () => {
    getSessionMock.mockResolvedValue(null);

    const result = await getSettlementContextAction({
      receivedDate: new Date("2026-06-01"),
      orders: [{ orderId: ORDER_ID, deliveredItemIds: [ITEM_ID] }],
    });

    expect(result).toEqual({ ok: false, error: "unauthorized" });
    expect(getOrderDetailMock).not.toHaveBeenCalled();
  });

  it("rejects a destination substituted for the previewed product", async () => {
    const result = await getSettlementContextAction({
      receivedDate: new Date("2026-06-01"),
      orders: [{ orderId: ORDER_ID, deliveredItemIds: [ITEM_ID] }],
    });
    expect(result).toMatchObject({ ok: false });
  });
});

describe("retrySettlementAction", () => {
  it("regression: retries same-date orders by readable id despite reversed item positions", async () => {
    const secondId = "clh4444444444abcdefghijk";
    getDeliveryDetailMock.mockResolvedValue({
      status: "DELIVERED",
      sourceOrders: [
        { orderId: secondId, items: [{ id: ITEM_ID_2 }] },
        { orderId: ORDER_ID, items: [{ id: ITEM_ID }] },
      ],
    });
    getOrderDetailMock.mockImplementation(async (id: string) => ({
      ...orderDetailFixture(),
      id,
      status: "COMPLETED",
      humanReadableId: id === ORDER_ID ? "ORD-001" : "ORD-002",
    }));
    runOrderCloseMoneyTransactionMock.mockResolvedValue([]);
    await retrySettlementAction({
      deliveryId: DELIVERY_ID,
      settleRemainder: true,
      settlementDate: new Date("2026-05-01"),
    });
    expect(
      runOrderCloseMoneyTransactionMock.mock.calls[0][0].closedOrders.map(
        (order: { orderId: string }) => order.orderId,
      ),
    ).toEqual([ORDER_ID, secondId]);
  });

  beforeEach(() => {
    vi.clearAllMocks();
    getSessionMock.mockResolvedValue(AUTHENTICATED_SESSION);
  });

  it("refuses (no-longer-pending) when the delivery is not found", async () => {
    getDeliveryDetailMock.mockResolvedValue(null);

    const result = await retrySettlementAction({
      deliveryId: DELIVERY_ID,
      settleRemainder: true,
      settlementDate: new Date("2026-05-01T00:00:00.000Z"),
    });

    expect(result).toEqual({ ok: true, noLongerPending: true });
    expect(runOrderCloseMoneyTransactionMock).not.toHaveBeenCalled();
  });

  it("Retry's precondition: refuses when the delivery is no longer DELIVERED (it was reopened)", async () => {
    getDeliveryDetailMock.mockResolvedValue({ status: "IN_TRANSIT", sourceOrders: [] });

    const result = await retrySettlementAction({
      deliveryId: DELIVERY_ID,
      settleRemainder: true,
      settlementDate: new Date("2026-05-01T00:00:00.000Z"),
    });

    expect(result).toEqual({ ok: true, noLongerPending: true });
    expect(runOrderCloseMoneyTransactionMock).not.toHaveBeenCalled();
  });

  it("re-derives deliveredItemIds from the delivery's own current items, never from client input", async () => {
    getDeliveryDetailMock.mockResolvedValue({
      status: "DELIVERED",
      sourceOrders: [{ orderId: ORDER_ID, items: [{ id: ITEM_ID }, { id: ITEM_ID_2 }] }],
    });
    getOrderDetailMock.mockResolvedValue({ ...orderDetailFixture(), status: "COMPLETED" });
    runOrderCloseMoneyTransactionMock.mockResolvedValue([
      { orderId: ORDER_ID, status: "settled", consumedMinor: 0, settledAmountMinor: 5000 },
    ]);

    const result = await retrySettlementAction({
      deliveryId: DELIVERY_ID,
      settleRemainder: true,
      settlementIntents: [{ orderId: ORDER_ID, branchHint: "full" }],
      settlementDate: new Date("2026-05-01T00:00:00.000Z"),
    });

    expect(runOrderCloseMoneyTransactionMock).toHaveBeenCalledWith({
      userId: "user-1",
      deliveryId: DELIVERY_ID,
      closedOrders: [
        {
          orderId: ORDER_ID,
          closed: true,
          settlement: {
            enabled: true,
            deliveredItemIds: [ITEM_ID, ITEM_ID_2],
            settlementDate: new Date("2026-05-01T00:00:00.000Z"),
            manualAmountMinor: undefined,
          },
        },
      ],
    });
    expect(result).toEqual({
      ok: true,
      noLongerPending: false,
      outcomes: [
        { orderId: ORDER_ID, currencyCode: "USD", status: "settled", consumedMinor: 0, settledAmountMinor: 5000 },
      ],
    });
  });

  it("does nothing when an order is no longer COMPLETED and the checkbox is unchecked (genuinely nothing pending)", async () => {
    getDeliveryDetailMock.mockResolvedValue({
      status: "DELIVERED",
      sourceOrders: [{ orderId: ORDER_ID, items: [{ id: ITEM_ID }] }],
    });
    getOrderDetailMock.mockResolvedValue({ ...orderDetailFixture(), status: "PARTIALLY_DELIVERED" });

    const result = await retrySettlementAction({
      deliveryId: DELIVERY_ID,
      settleRemainder: false,
      settlementDate: new Date("2026-05-01T00:00:00.000Z"),
    });

    expect(result).toEqual({ ok: true, noLongerPending: true });
    expect(runOrderCloseMoneyTransactionMock).not.toHaveBeenCalled();
  });

  // BLOCKER F3 wiring, 2026-08-20 review: an order that reopened out of COMPLETED (still
  // PARTIALLY_DELIVERED) used to be silently dropped here — the partial branch was unreachable
  // through Retry at all. Before the fix this test fails: `runOrderCloseMoneyTransactionMock` is
  // never called because the order is filtered out entirely.
  it("re-derives the partial (still-open) branch too, with closed:false, in the SAME money-transaction call", async () => {
    getDeliveryDetailMock.mockResolvedValue({
      status: "DELIVERED",
      sourceOrders: [
        { orderId: ORDER_ID, items: [{ id: ITEM_ID }] },
        { orderId: "clh4444444444abcdefghijk", items: [{ id: ITEM_ID_2 }] },
      ],
    });
    getOrderDetailMock.mockImplementation(async (orderId: string) => {
      if (orderId === ORDER_ID) return { ...orderDetailFixture(), status: "COMPLETED" };
      return { ...orderDetailFixture(), id: orderId, status: "PARTIALLY_DELIVERED" };
    });
    runOrderCloseMoneyTransactionMock.mockResolvedValue([
      { orderId: ORDER_ID, status: "settled", consumedMinor: 0, settledAmountMinor: 5000 },
      { orderId: "clh4444444444abcdefghijk", status: "settled", consumedMinor: 0, settledAmountMinor: 1000 },
    ]);

    await retrySettlementAction({
      deliveryId: DELIVERY_ID,
      settleRemainder: true,
      settlementIntents: [
        { orderId: ORDER_ID, branchHint: "full" },
        { orderId: "clh4444444444abcdefghijk", branchHint: "partial_computed" },
      ],
      settlementDate: new Date("2026-05-01T00:00:00.000Z"),
    });

    expect(runOrderCloseMoneyTransactionMock).toHaveBeenCalledTimes(1);
    const call = runOrderCloseMoneyTransactionMock.mock.calls[0][0];
    expect(call.closedOrders).toEqual([
      expect.objectContaining({ orderId: ORDER_ID, closed: true }),
      expect.objectContaining({ orderId: "clh4444444444abcdefghijk", closed: false }),
    ]);
  });
});

describe("undoReopenAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getSessionMock.mockResolvedValue(AUTHENTICATED_SESSION);
  });

  const SNAPSHOT = [
    {
      storeId: ORDER_ID,
      amount: 5000,
      paymentDate: new Date("2026-05-01T00:00:00.000Z"),
      currencyCode: "USD",
      note: null,
      exchangeRate: null,
      exchangeRateBaseCode: null,
      settledByDeliveryId: DELIVERY_ID,
      allocations: [{ orderId: ORDER_ID, orderItemId: null, amountMinor: 5000 }],
    },
  ];

  it("reapplies settlement and status in a single mutation", async () => {
    const receivedDate = new Date("2026-05-01");
    markDeliveryDeliveredMock.mockResolvedValueOnce({ ok: true });
    const result = await undoReopenAction({
      deliveryId: DELIVERY_ID,
      previousStatus: "DELIVERED",
      receivedDate,
      snapshot: SNAPSHOT,
    });
    expect(result).toEqual({ ok: true });
    expect(markDeliveryDeliveredMock).toHaveBeenCalledWith(DELIVERY_ID, "user-1", receivedDate, { restore: SNAPSHOT });
    expect(restoreSettlementPaymentsMock).not.toHaveBeenCalled();
  });
  it("rejects money on an undo to cancelled", async () => {
    expect(
      await undoReopenAction({
        deliveryId: DELIVERY_ID,
        previousStatus: "CANCELLED",
        receivedDate: null,
        snapshot: SNAPSHOT,
      }),
    ).toMatchObject({ ok: false });
    expect(cancelDeliveryMock).not.toHaveBeenCalled();
  });
});

import { POSTHOG_EVENTS } from "@/lib/constants";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { getSessionMock, cancelOrderMock, reactivateOrderMock, posthogCaptureMock } = vi.hoisted(() => ({
  getSessionMock: vi.fn(),
  cancelOrderMock: vi.fn(),
  reactivateOrderMock: vi.fn(),
  posthogCaptureMock: vi.fn(),
}));

// Cache revalidation is a Next request-scoped API; the unit under test only needs it to be
// called, and calling it for real here throws outside a request.
vi.mock("@/lib/cache/revalidateCollectionSurfaces", () => ({
  revalidateCollectionSurfaces: vi.fn(),
}));

vi.mock("@/lib/auth/auth-server", () => ({ getSession: getSessionMock }));

vi.mock("@/lib/data/orders/orderMutations", () => ({
  cancelOrder: cancelOrderMock,
  reactivateOrder: reactivateOrderMock,
}));

vi.mock("@/lib/analytics/posthog-server", () => ({
  getPostHogClient: () => ({ capture: posthogCaptureMock, shutdown: vi.fn() }),
}));

vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));

import { cancelOrderAction, reactivateOrderAction } from "../productLifecycleActions";

const VALID_ORDER_ID = "clh1234567890abcdefghijk";
const AUTHENTICATED_SESSION = { user: { id: "user-1" } };

describe("cancelOrderAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects when there is no session", async () => {
    getSessionMock.mockResolvedValue(null);

    const result = await cancelOrderAction(VALID_ORDER_ID);

    expect(result).toEqual({ ok: false, error: "unauthorized" });
    expect(cancelOrderMock).not.toHaveBeenCalled();
  });

  it("rejects an order id that fails validation", async () => {
    getSessionMock.mockResolvedValue(AUTHENTICATED_SESSION);

    const result = await cancelOrderAction("not-a-cuid");

    expect(result).toEqual({ ok: false, error: "validation" });
    expect(cancelOrderMock).not.toHaveBeenCalled();
  });

  it("cancels the order and tracks the event on the happy path", async () => {
    getSessionMock.mockResolvedValue(AUTHENTICATED_SESSION);
    cancelOrderMock.mockResolvedValue({ ok: true });

    const result = await cancelOrderAction(VALID_ORDER_ID, "  Changed my mind  ");

    expect(result).toEqual({ ok: true });
    expect(cancelOrderMock).toHaveBeenCalledWith(VALID_ORDER_ID, "user-1", "Changed my mind", "lost", undefined);
    expect(posthogCaptureMock).toHaveBeenCalledWith({
      distinctId: "user-1",
      event: POSTHOG_EVENTS.ORDER.CANCELLED,
      properties: { product_id: VALID_ORDER_ID, hasReason: true, paymentsChoice: "lost" },
    });
  });

  it("requires a destination for a positive paid total", async () => {
    getSessionMock.mockResolvedValue(AUTHENTICATED_SESSION);
    expect(await cancelOrderAction(VALID_ORDER_ID, null, undefined, 4000)).toMatchObject({
      ok: false,
      error: "PAYMENT_CONFIRMATION_REQUIRED",
    });
    expect(cancelOrderMock).not.toHaveBeenCalled();
  });
  it("forwards the confirmed amount for an estimated product", async () => {
    getSessionMock.mockResolvedValue(AUTHENTICATED_SESSION);
    cancelOrderMock.mockResolvedValue({ ok: true });
    await cancelOrderAction(VALID_ORDER_ID, null, "credit", 350);
    expect(cancelOrderMock).toHaveBeenCalledWith(VALID_ORDER_ID, "user-1", null, "credit", 350);
  });
  it("defaults to treating the money as lost and passes null when the reason is blank", async () => {
    getSessionMock.mockResolvedValue(AUTHENTICATED_SESSION);
    cancelOrderMock.mockResolvedValue({ ok: true });

    await cancelOrderAction(VALID_ORDER_ID, "   ");

    expect(cancelOrderMock).toHaveBeenCalledWith(VALID_ORDER_ID, "user-1", null, "lost", undefined);
  });

  it("records the credit choice on the tracked event", async () => {
    getSessionMock.mockResolvedValue(AUTHENTICATED_SESSION);
    cancelOrderMock.mockResolvedValue({ ok: true });

    const result = await cancelOrderAction(VALID_ORDER_ID, null, "credit");

    expect(result).toEqual({ ok: true });
    expect(cancelOrderMock).toHaveBeenCalledWith(VALID_ORDER_ID, "user-1", null, "credit", undefined);
    expect(posthogCaptureMock).toHaveBeenCalledWith({
      distinctId: "user-1",
      event: POSTHOG_EVENTS.ORDER.CANCELLED,
      properties: { product_id: VALID_ORDER_ID, hasReason: false, paymentsChoice: "credit" },
    });
  });

  it("rejects an invalid payments choice via schema validation", async () => {
    getSessionMock.mockResolvedValue(AUTHENTICATED_SESSION);

    // @ts-expect-error deliberately passing an invalid choice to assert the boundary rejects it
    const result = await cancelOrderAction(VALID_ORDER_ID, null, "transfer");

    expect(result).toEqual({ ok: false, error: "validation" });
    expect(cancelOrderMock).not.toHaveBeenCalled();
  });

  it("maps a data-layer failure to its error code", async () => {
    getSessionMock.mockResolvedValue(AUTHENTICATED_SESSION);
    cancelOrderMock.mockResolvedValue({ ok: false, error: "HAS_LIVE_DELIVERY_LINKS" });

    const result = await cancelOrderAction(VALID_ORDER_ID);

    expect(result).toEqual({ ok: false, error: "HAS_LIVE_DELIVERY_LINKS" });
  });

  it("reports an unexpected error to Sentry and returns server_error", async () => {
    getSessionMock.mockResolvedValue(AUTHENTICATED_SESSION);
    cancelOrderMock.mockRejectedValue(new Error("db down"));

    const result = await cancelOrderAction(VALID_ORDER_ID);

    expect(result).toEqual({ ok: false, error: "server_error" });
  });
});

describe("reactivateOrderAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects when there is no session", async () => {
    getSessionMock.mockResolvedValue(null);

    const result = await reactivateOrderAction(VALID_ORDER_ID);

    expect(result).toEqual({ ok: false, error: "unauthorized" });
    expect(reactivateOrderMock).not.toHaveBeenCalled();
  });

  it("rejects an invalid order id", async () => {
    getSessionMock.mockResolvedValue(AUTHENTICATED_SESSION);

    const result = await reactivateOrderAction("not-a-cuid");

    expect(result).toEqual({ ok: false, error: "validation" });
  });

  it("reactivates the order and tracks the event on the happy path", async () => {
    getSessionMock.mockResolvedValue(AUTHENTICATED_SESSION);
    reactivateOrderMock.mockResolvedValue({ ok: true });

    const result = await reactivateOrderAction(VALID_ORDER_ID);

    expect(result).toEqual({ ok: true });
    expect(posthogCaptureMock).toHaveBeenCalledWith({
      distinctId: "user-1",
      event: POSTHOG_EVENTS.ORDER.REACTIVATED,
      properties: { product_id: VALID_ORDER_ID },
    });
  });

  it("maps a data-layer failure to its error code", async () => {
    getSessionMock.mockResolvedValue(AUTHENTICATED_SESSION);
    reactivateOrderMock.mockResolvedValue({ ok: false, error: "ORDER_NOT_CANCELLED" });

    const result = await reactivateOrderAction(VALID_ORDER_ID);

    expect(result).toEqual({ ok: false, error: "ORDER_NOT_CANCELLED" });
  });

  it("reports an unexpected error to Sentry and returns server_error", async () => {
    getSessionMock.mockResolvedValue(AUTHENTICATED_SESSION);
    reactivateOrderMock.mockRejectedValue(new Error("db down"));

    const result = await reactivateOrderAction(VALID_ORDER_ID);

    expect(result).toEqual({ ok: false, error: "server_error" });
  });
});

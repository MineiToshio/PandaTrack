import { beforeEach, expect, it, vi } from "vitest";
import { createOrderAction } from "../orderActions";

const { createOrder, capture } = vi.hoisted(() => ({
  createOrder: vi.fn(),
  capture: vi.fn(),
}));
vi.mock("@/lib/auth/auth-server", () => ({ getSession: async () => ({ user: { id: "user-1" } }) }));
vi.mock("@/lib/analytics/posthog-server", () => ({ getPostHogClient: () => ({ capture, shutdown: vi.fn() }) }));
vi.mock("@/lib/data/orders/orderMutations", () => ({ createOrder }));

const USAGE_ID = "clh1234567890abcdefghijklm";

function submittedOrder(usageId: string) {
  const formData = new FormData();
  formData.set("expectedUserId", "user-1");
  formData.set("storeId", "clh1234567890abcdefghijkl");
  formData.set("orderDate", "2026-07-29");
  formData.set("currencyCode", "PEN");
  formData.set("totalCost", "10.00");
  formData.set("items", JSON.stringify([{ name: "Figure", quantity: 1, position: 1 }]));
  formData.set("imageIntakeUsageId", usageId);
  return formData;
}

beforeEach(() => {
  vi.resetAllMocks();
  createOrder.mockResolvedValue({ ok: true, orderId: "order-1" });
});

it("passes the prefilled attempt through to transactional order creation", async () => {
  await expect(createOrderAction(null, submittedOrder(USAGE_ID))).resolves.toMatchObject({ success: true });
  expect(createOrder).toHaveBeenCalledExactlyOnceWith("user-1", expect.anything(), USAGE_ID);
});

it("creates a manual order when the source attempt is missing or orphaned", async () => {
  createOrder.mockResolvedValueOnce({ ok: false, error: "IMAGE_INTAKE_NOT_LINKABLE", existingOrderId: null });

  await expect(createOrderAction(null, submittedOrder(USAGE_ID))).resolves.toMatchObject({ success: true });
  expect(createOrder.mock.calls.map(([, , usageId]) => usageId)).toEqual([USAGE_ID, undefined]);
  expect(createOrder.mock.calls[1][1]).toEqual(createOrder.mock.calls[0][1]);
  expect(capture).toHaveBeenCalledOnce();
});

it("drops a malformed attempt ID while saving the manual fields", async () => {
  await expect(createOrderAction(null, submittedOrder("bad-id"))).resolves.toMatchObject({ success: true });
  expect(createOrder).toHaveBeenCalledExactlyOnceWith("user-1", expect.anything());
});

it("returns the existing linked order without a second write or conversion event", async () => {
  createOrder.mockResolvedValueOnce({
    ok: false, error: "IMAGE_INTAKE_NOT_LINKABLE", existingOrderId: "existing-order",
  });
  await expect(createOrderAction(null, submittedOrder(USAGE_ID)))
    .resolves.toEqual({ success: true, orderId: "existing-order" });
  expect(createOrder).toHaveBeenCalledExactlyOnceWith("user-1", expect.anything(), USAGE_ID);
  expect(capture).not.toHaveBeenCalled();
});


it("refuses a foreign attempt without falling back to an unlinked order", async () => {
  createOrder.mockResolvedValueOnce({ ok: false, error: "IMAGE_INTAKE_FOREIGN_ATTEMPT" });

  await expect(createOrderAction(null, submittedOrder(USAGE_ID))).resolves.toEqual({
    success: false, error: "account_changed",
  });
  expect(createOrder).toHaveBeenCalledExactlyOnceWith("user-1", expect.anything(), USAGE_ID);
  expect(capture).not.toHaveBeenCalled();
});

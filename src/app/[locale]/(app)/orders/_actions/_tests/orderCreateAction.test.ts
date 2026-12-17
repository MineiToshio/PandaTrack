import { beforeEach, expect, it, vi } from "vitest";
import { createOrderAction } from "../orderActions";

const { createOrder, capture } = vi.hoisted(() => ({
  createOrder: vi.fn(),
  capture: vi.fn(),
}));
vi.mock("@/lib/cache/revalidateCollectionSurfaces", () => ({ revalidateCollectionSurfaces: vi.fn() }));

vi.mock("@/lib/auth/auth-server", () => ({ getSession: async () => ({ user: { id: "user-1" } }) }));
vi.mock("@/lib/analytics/posthog-server", () => ({ getPostHogClient: () => ({ capture, shutdown: vi.fn() }) }));
vi.mock("@/lib/data/orders/orderMutations", () => ({ createOrder }));
// The analytics flush is deferred past the response; outside a request it simply runs here.
vi.mock("next/server", () => ({ after: (task: () => unknown) => void task() }));

const USAGE_ID = "clh1234567890abcdefghijklm";

function submittedOrder(usageId: string) {
  const formData = new FormData();
  formData.set("expectedUserId", "user-1");
  formData.set("storeId", "clh1234567890abcdefghijkl");
  formData.set("orderDate", "2026-07-29");
  formData.set("currencyCode", "PEN");
  formData.set("totalCost", "10.00");
  formData.set("items", JSON.stringify([{ name: "Figure", quantity: 1, unitPrice: "10.00", position: 1 }]));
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

it("refuses a stale attempt without creating an unlinked duplicate", async () => {
  createOrder.mockResolvedValueOnce({ ok: false, error: "IMAGE_INTAKE_NOT_LINKABLE" });
  await expect(createOrderAction(null, submittedOrder(USAGE_ID))).resolves.toMatchObject({ success: false });
  expect(createOrder).toHaveBeenCalledOnce();
});

it("drops a malformed attempt ID while saving the manual fields", async () => {
  await expect(createOrderAction(null, submittedOrder("bad-id"))).resolves.toMatchObject({ success: true });
  expect(createOrder).toHaveBeenCalledExactlyOnceWith("user-1", expect.anything(), undefined);
});

it("returns the existing linked order without a second write or conversion event", async () => {
  createOrder.mockResolvedValueOnce({
    ok: true,
    replayed: true,
    orderId: "existing-order",
  });
  await expect(createOrderAction(null, submittedOrder(USAGE_ID))).resolves.toEqual({
    success: true,
    orderId: "existing-order",
  });
  expect(createOrder).toHaveBeenCalledExactlyOnceWith("user-1", expect.anything(), USAGE_ID);
  expect(capture).not.toHaveBeenCalled();
});

it("refuses a foreign attempt without falling back to an unlinked order", async () => {
  createOrder.mockResolvedValueOnce({ ok: false, error: "IMAGE_INTAKE_FOREIGN_ATTEMPT" });

  await expect(createOrderAction(null, submittedOrder(USAGE_ID))).resolves.toEqual({
    success: false,
    error: "account_changed",
  });
  expect(createOrder).toHaveBeenCalledExactlyOnceWith("user-1", expect.anything(), USAGE_ID);
  expect(capture).not.toHaveBeenCalled();
});

function orderWithAdvance(lines?: unknown) {
  const formData = new FormData();
  formData.set("expectedUserId", "user-1");
  formData.set("storeId", "clh1234567890abcdefghijkl");
  formData.set("orderDate", "2026-07-29");
  formData.set("currencyCode", "PEN");
  formData.set(
    "items",
    JSON.stringify([
      { name: "Figure", quantity: 1, unitPrice: "100.00", position: 1 },
      { name: "Manga", quantity: 2, unitPrice: "25.00", position: 2 },
    ]),
  );
  formData.set("initialPaymentAmount", "60.00");
  if (lines !== undefined) formData.set("initialPaymentLines", typeof lines === "string" ? lines : JSON.stringify(lines));
  return formData;
}

it("forwards the collector's per-product split of the advance as explicit lines", async () => {
  const lines = [
    { position: 1, amountMinor: 1000 },
    { position: 2, amountMinor: 5000 },
  ];
  await expect(createOrderAction(null, orderWithAdvance(lines))).resolves.toMatchObject({ success: true });
  expect(createOrder).toHaveBeenCalledExactlyOnceWith(
    "user-1",
    expect.objectContaining({ initialPayment: expect.objectContaining({ amount: 6000, lines }) }),
    undefined,
  );
  expect(capture).toHaveBeenCalledWith(expect.objectContaining({ properties: expect.objectContaining({ split: "manual" }) }));
});

it("leaves the advance unsplit when no lines are sent, so the write path splits it automatically", async () => {
  await expect(createOrderAction(null, orderWithAdvance())).resolves.toMatchObject({ success: true });
  const input = createOrder.mock.calls[0][1];
  expect(input.initialPayment).toMatchObject({ amount: 6000 });
  expect(input.initialPayment.lines).toBeUndefined();
});

it.each([
  ["lines that do not add up to the advance", [{ position: 1, amountMinor: 1000 }]],
  ["a line above its product's price", [{ position: 2, amountMinor: 5001 }, { position: 1, amountMinor: 999 }]],
  ["a line naming no product", [{ position: 3, amountMinor: 6000 }]],
  ["two lines for one product", [{ position: 1, amountMinor: 3000 }, { position: 1, amountMinor: 3000 }]],
  ["a zero line", [{ position: 1, amountMinor: 6000 }, { position: 2, amountMinor: 0 }]],
  ["malformed JSON", "[{"],
])("refuses %s before reaching the write path", async (_label, lines) => {
  await expect(createOrderAction(null, orderWithAdvance(lines))).resolves.toMatchObject({
    success: false,
    error: "validation",
  });
  expect(createOrder).not.toHaveBeenCalled();
});

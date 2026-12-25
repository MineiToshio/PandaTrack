import { beforeEach, expect, it, vi } from "vitest";
import { POSTHOG_EVENTS } from "@/lib/constants";
import { createOrderAction, editOrderAction } from "../orderActions";

const { createOrder, editOrder, capture } = vi.hoisted(() => ({
  createOrder: vi.fn(),
  editOrder: vi.fn(),
  capture: vi.fn(),
}));
vi.mock("@/lib/cache/revalidateCollectionSurfaces", () => ({ revalidateCollectionSurfaces: vi.fn() }));

vi.mock("@/lib/auth/auth-server", () => ({ getSession: async () => ({ user: { id: "user-1" } }) }));
vi.mock("@/lib/analytics/posthog-server", () => ({ getPostHogClient: () => ({ capture, shutdown: vi.fn() }) }));
vi.mock("@/lib/data/orders/orderMutations", () => ({ createOrder, editOrder }));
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
  editOrder.mockResolvedValue({ ok: true });
  createOrder.mockResolvedValue({ ok: true, orderId: "order-1", paymentIds: [] });
});

it("passes the prefilled attempt through to transactional order creation", async () => {
  await expect(createOrderAction(null, submittedOrder(USAGE_ID))).resolves.toMatchObject({ success: true });
  expect(createOrder).toHaveBeenCalledExactlyOnceWith("user-1", expect.anything(), USAGE_ID, undefined);
});

it("refuses a stale attempt without creating an unlinked duplicate", async () => {
  createOrder.mockResolvedValueOnce({ ok: false, error: "IMAGE_INTAKE_NOT_LINKABLE" });
  await expect(createOrderAction(null, submittedOrder(USAGE_ID))).resolves.toMatchObject({ success: false });
  expect(createOrder).toHaveBeenCalledOnce();
});

it("drops a malformed attempt ID while saving the manual fields", async () => {
  await expect(createOrderAction(null, submittedOrder("bad-id"))).resolves.toMatchObject({ success: true });
  expect(createOrder).toHaveBeenCalledExactlyOnceWith("user-1", expect.anything(), undefined, undefined);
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
  expect(createOrder).toHaveBeenCalledExactlyOnceWith("user-1", expect.anything(), USAGE_ID, undefined);
  expect(capture).not.toHaveBeenCalled();
});

it("refuses a foreign attempt without falling back to an unlinked order", async () => {
  createOrder.mockResolvedValueOnce({ ok: false, error: "IMAGE_INTAKE_FOREIGN_ATTEMPT" });

  await expect(createOrderAction(null, submittedOrder(USAGE_ID))).resolves.toEqual({
    success: false,
    error: "account_changed",
  });
  expect(createOrder).toHaveBeenCalledExactlyOnceWith("user-1", expect.anything(), USAGE_ID, undefined);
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
  if (lines !== undefined)
    formData.set("initialPaymentLines", typeof lines === "string" ? lines : JSON.stringify(lines));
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
    undefined,
  );
  expect(capture).toHaveBeenCalledWith(
    expect.objectContaining({ properties: expect.objectContaining({ split: "manual" }) }),
  );
});

it("leaves the advance unsplit when no lines are sent, so the write path splits it automatically", async () => {
  await expect(createOrderAction(null, orderWithAdvance())).resolves.toMatchObject({ success: true });
  const input = createOrder.mock.calls[0][1];
  expect(input.initialPayment).toMatchObject({ amount: 6000 });
  expect(input.initialPayment.lines).toBeUndefined();
});

it.each([
  ["lines that do not add up to the advance", [{ position: 1, amountMinor: 1000 }]],
  [
    "a line above its product's price",
    [
      { position: 2, amountMinor: 5001 },
      { position: 1, amountMinor: 999 },
    ],
  ],
  ["a line naming no product", [{ position: 3, amountMinor: 6000 }]],
  [
    "two lines for one product",
    [
      { position: 1, amountMinor: 3000 },
      { position: 1, amountMinor: 3000 },
    ],
  ],
  [
    "a zero line",
    [
      { position: 1, amountMinor: 6000 },
      { position: 2, amountMinor: 0 },
    ],
  ],
  ["malformed JSON", "[{"],
])("refuses %s before reaching the write path", async (_label, lines) => {
  await expect(createOrderAction(null, orderWithAdvance(lines))).resolves.toMatchObject({
    success: false,
    error: "validation",
  });
  expect(createOrder).not.toHaveBeenCalled();
});

it("keeps the photo total even with priced lines", async () => {
  const data = submittedOrder(USAGE_ID);
  data.set("totalCost", "8.00");
  expect(await createOrderAction(null, data)).toMatchObject({ success: true });
  expect(createOrder.mock.calls[0][1].totalCost).toBe(800);
});

it.each([
  ["-1", "PEN", ""],
  ["8", "PEN", "9"],
  ["8.10", "JPY", ""],
  ["8", "JPY", "5.25"],
  ["8", "XYZ", "5"],
  ["bad", "PEN", ""],
])("rejects photo total %s in %s with deposit %s before writing", async (total, currency, payment) => {
  const data = submittedOrder(USAGE_ID);
  data.set("currencyCode", currency);
  data.set("items", JSON.stringify([{ name: "Figure", quantity: 1, unitPrice: "10", position: 1 }]));
  data.set("totalCost", total);
  data.set("initialPaymentAmount", payment);
  expect(await createOrderAction(null, data)).toMatchObject({ success: false, error: "validation" });
  expect(createOrder).not.toHaveBeenCalled();
});

it("still computes a fresh manual purchase from prices and quantities", async () => {
  const data = orderWithAdvance();
  data.set("totalCost", "125");
  expect(await createOrderAction(null, data)).toMatchObject({ success: true });
  expect(createOrder.mock.calls[0][1].totalCost).toBe(15000);
});

it("checks the manual payment lines against discounted totals", async () => {
  const data = orderWithAdvance([
    { position: 1, amountMinor: 1500 },
    { position: 2, amountMinor: 4500 },
  ]);
  data.set("imageIntakeUsageId", USAGE_ID);
  data.set("totalCost", "120");
  expect(await createOrderAction(null, data)).toMatchObject({ success: false, error: "validation" });
  expect(createOrder).not.toHaveBeenCalled();
});

it("refuses to write a photo payment without a usable attempt for retries", async () => {
  const data = submittedOrder("bad-id");
  data.set("initialPaymentAmount", "5");
  expect(await createOrderAction(null, data)).toMatchObject({ success: false, error: "validation" });
  expect(createOrder).not.toHaveBeenCalled();
});

it.each(["", "invalid"])("ignores independent totals without a valid attempt %s", async (id) => {
  const data = submittedOrder(id);
  data.set("totalCost", "0.01");
  expect(await createOrderAction(null, data)).toMatchObject({ success: true });
  expect(createOrder.mock.calls[0][1].totalCost).toBe(1000);
});

it.each(["create", "edit"])("parses whole rate and price strings on %s", async (mode) => {
  const data = submittedOrder(USAGE_ID);
  const submit = () => (mode === "create" ? createOrderAction(null, data) : editOrderAction(USAGE_ID, null, data));
  const write = mode === "create" ? createOrder : editOrder;
  data.set("exchangeRate", "3,75");
  expect(await submit()).toMatchObject({ success: true });
  expect(write.mock.calls[0][mode === "create" ? 1 : 2].exchangeRate).toBe(3.75);
  for (const rate of ["3.7x", "1e2", "1,2,3", "0.1234567"]) {
    data.set("exchangeRate", rate);
    expect(await submit()).toMatchObject({ success: false, error: "validation" });
  }
  data.delete("exchangeRate");
  data.set("items", JSON.stringify([{ name: "A", quantity: 1, unitPrice: "10x", position: 1 }]));
  expect(await submit()).toMatchObject({ success: false });
  expect(write).toHaveBeenCalledOnce();
});

function withPrices(data: FormData, prices: string[]) {
  data.set(
    "items",
    JSON.stringify(
      prices.map((unitPrice, index) => ({ name: `P${index}`, quantity: 1, unitPrice, position: index + 1 })),
    ),
  );
  return data;
}

it.each(["", "bad-id"])("requires every price when there is no photo attempt to back the total (%j)", async (id) => {
  const data = withPrices(submittedOrder(id), [""]);
  expect(await createOrderAction(null, data)).toEqual({
    success: false,
    error: "validation",
    fieldErrors: { items: ["unitPriceRequired"] },
  });
  expect(createOrder).not.toHaveBeenCalled();
});

it("saves a photo purchase with a missing price its total covers", async () => {
  const data = withPrices(submittedOrder(USAGE_ID), ["80", ""]);
  data.set("totalCost", "100");
  expect(await createOrderAction(null, data)).toMatchObject({ success: true });
  expect(createOrder.mock.calls[0][1]).toMatchObject({
    totalCost: 10000,
    items: [{ unitPrice: 8000 }, { unitPrice: null }],
  });
});

it("refuses a photo purchase whose total leaves nothing for the missing price", async () => {
  const data = withPrices(submittedOrder(USAGE_ID), ["100", ""]);
  data.set("totalCost", "100");
  expect(await createOrderAction(null, data)).toEqual({
    success: false,
    error: "validation",
    fieldErrors: { items: ["unpricedNotCovered"] },
  });
  expect(createOrder).not.toHaveBeenCalled();
});

it("refuses a photo purchase whose total is zero beside a price", async () => {
  const data = withPrices(submittedOrder(USAGE_ID), ["100", "0"]);
  data.set("totalCost", "0");
  expect(await createOrderAction(null, data)).toEqual({
    success: false,
    error: "validation",
    fieldErrors: { totalCost: ["totalCostZeroWithPrices"] },
  });
  expect(createOrder).not.toHaveBeenCalled();
});

it("creates a hand-entered purchase made only of gifts", async () => {
  expect(await createOrderAction(null, withPrices(submittedOrder(""), ["0"]))).toMatchObject({ success: true });
  expect(createOrder.mock.calls[0][1]).toMatchObject({ totalCost: 0, items: [{ unitPrice: 0 }] });
});

it("passes the approximate mark only when the collector ticked it", async () => {
  const data = submittedOrder("");
  await createOrderAction(null, data);
  expect(createOrder.mock.calls[0][1].pricesApproximate).toBe(false);
  data.set("pricesApproximate", "true");
  await createOrderAction(null, data);
  expect(createOrder.mock.calls[1][1].pricesApproximate).toBe(true);
});

function withPayments(payments: unknown, usageId = USAGE_ID) {
  const data = withPrices(submittedOrder(usageId), ["10", "20"]);
  data.set("orderDate", "2026-07-20");
  data.set("totalCost", "30");
  data.set("payments", typeof payments === "string" ? payments : JSON.stringify(payments));
  return data;
}

it("records each photo payment on its own day and reports where the purchase came from", async () => {
  createOrder.mockResolvedValue({ ok: true, orderId: "order-1", paymentIds: ["p1", "p2"] });
  const data = withPayments([
    { amount: 1000, paymentDate: "2026-07-20", lines: [{ position: 1, amountMinor: 1000 }] },
    { amount: 2000, paymentDate: "2026-07-25" },
  ]);
  expect(await createOrderAction(null, data)).toMatchObject({ success: true });
  expect(createOrder.mock.calls[0][2]).toBe(USAGE_ID);
  expect(createOrder.mock.calls[0][3]).toMatchObject([
    { amount: 1000, paymentDate: new Date("2026-07-20"), lines: [{ position: 1, amountMinor: 1000 }] },
    { amount: 2000, paymentDate: new Date("2026-07-25") },
  ]);
  expect(capture).toHaveBeenCalledWith(
    expect.objectContaining({
      event: POSTHOG_EVENTS.IMAGE_INTAKE.ORDER_SAVED_FROM_IMAGE,
      properties: { product_count: 2, payments_recorded: 2, breakdown_payments: 1, breakdown_lines: 1 },
    }),
  );
});

it("does not call a hand-entered purchase one saved from a photo", async () => {
  await createOrderAction(null, submittedOrder(""));
  expect(capture).not.toHaveBeenCalledWith(
    expect.objectContaining({ event: POSTHOG_EVENTS.IMAGE_INTAKE.ORDER_SAVED_FROM_IMAGE }),
  );
});

it.each([
  ["more than the total", [{ amount: 3001, paymentDate: "2026-07-20" }], undefined],
  ["a day before the purchase", [{ amount: 1000, paymentDate: "2026-07-19" }], undefined],
  ["something that is not a list", "{", undefined],
  [
    "lines that do not add up",
    [{ amount: 1000, paymentDate: "2026-07-20", lines: [{ position: 1, amountMinor: 1 }] }],
    undefined,
  ],
  ["no attempt to protect a retry", [{ amount: 1000, paymentDate: "2026-07-20" }], ""],
])("refuses several payments with %s", async (_label, payments, usageId) => {
  expect(await createOrderAction(null, withPayments(payments, usageId))).toMatchObject({
    success: false,
    error: "validation",
  });
  expect(createOrder).not.toHaveBeenCalled();
});

it("refuses payments declared two ways at once", async () => {
  const data = withPayments([{ amount: 1000, paymentDate: "2026-07-20" }]);
  data.set("initialPaymentAmount", "5");
  expect(await createOrderAction(null, data)).toMatchObject({ success: false, error: "validation" });
  expect(createOrder).not.toHaveBeenCalled();
});

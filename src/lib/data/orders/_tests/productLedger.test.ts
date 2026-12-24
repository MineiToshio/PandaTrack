import { beforeEach, describe, expect, it, vi } from "vitest";
import { allocation, day, delivered, intake, product, transaction } from "./productFixtures";
import { createOrder, editOrder, cancelOrder, setOrderItemArrivedAtStore } from "../orderMutations";
import { readProducts, projectProduct } from "../productQueries";
import { paymentRecords } from "../orderPaymentAllocations";
import { getStoreDebtByCurrency, summarizeDebt } from "../storePaymentQueries";
import {
  applyProductCredit,
  createStorePayment,
  deleteStorePayment,
  distributePayment,
} from "../storePaymentMutations";
import { getAssignableOrdersByStore } from "../storePaymentAssignableOrdersQueries";
import { getPendingProductsByStore } from "../pendingProductsByStoreQueries";
import { orderCreateSchema } from "@/lib/orders/orderValidation";

const db = vi.hoisted(() => ({ $transaction: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
let tx: ReturnType<typeof transaction>;
beforeEach(() => {
  tx = transaction();
  Object.assign(db, tx);
  db.$transaction.mockImplementation(async (fn) => fn(tx));
});

describe("intake", () => {
  it("locks one owned attempt and returns all original identities on replay even after an edit", async () => {
    const payment = { amount: 320, paymentDate: day };
    const first = await createOrder("u", { ...intake, initialPayment: payment }, "photo");
    const receipt = tx.imageIntakeUsage.update.mock.calls[0][0].data.productConfirmation;
    tx.$queryRaw.mockResolvedValue([{ status: "SUCCEEDED", productConfirmation: receipt }]);
    const next = await createOrder("u", { ...intake, totalCost: 900 }, "photo");
    expect(next).toMatchObject({ ...receipt, ok: true, replayed: true });
    expect(first).toMatchObject({ ...receipt, ok: true, replayed: false });
    expect(tx.purchasedProduct.createMany).toHaveBeenCalledOnce();
    expect(tx.storePayment.create).toHaveBeenCalledOnce();
    expect(tx.paymentAllocation.createMany.mock.calls[0][0].data).toEqual(
      receipt.productIds.map((purchasedProductId: string, index: number) => ({
        purchasedProductId,
        userId: "u",
        paymentId: "cash",
        amountMinor: [128, 192][index],
      })),
    );
    expect(tx.$queryRaw.mock.calls[0].slice(1)).toEqual(["u", "photo"]);
    expect(tx.$queryRaw.mock.calls[0][0].join("")).toContain("FOR UPDATE");
    expect(db.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({ isolationLevel: "Serializable" }),
    );
  });
  it.each([[], [{ status: "PENDING" }], [{ status: "FAILED" }]])("rejects unavailable attempts %#", async (...rows) => {
    tx.$queryRaw.mockResolvedValue(rows);
    expect(await createOrder("u", intake, "photo")).toMatchObject({ ok: false });
    expect(tx.purchasedProduct.createMany).not.toHaveBeenCalled();
  });
  it.each([false, null, {}, { productIds: [] }])(
    "never overwrites a malformed receipt %#",
    async (productConfirmation) => {
      tx.$queryRaw.mockResolvedValue([{ status: "SUCCEEDED", hasReceipt: true, productConfirmation }]);
      await expect(createOrder("u", intake, "photo")).rejects.toThrow();
      expect(tx.purchasedProduct.createMany).not.toHaveBeenCalled();
      expect(tx.imageIntakeUsage.update).not.toHaveBeenCalled();
    },
  );
  it("requires at least one real product", async () => {
    expect(orderCreateSchema.safeParse({ ...intake, storeId: "clh1234567890abcdefghijkl", items: [] }).success).toBe(
      false,
    );
    expect(await createOrder("u", { ...intake, items: [] })).toMatchObject({ ok: false });
  });
  it.each([0, 1001, -1, 2.5])("refuses invalid advance %i before writing", async (amount) => {
    expect(await createOrder("u", { ...intake, initialPayment: { amount, paymentDate: day } })).toEqual({
      ok: false,
      error: "INITIAL_PAYMENT_INVALID",
    });
    expect(tx.purchasedProduct.createMany).not.toHaveBeenCalled();
  });
  it("reserves explicit lines before distributing shared transfers", async () => {
    await createOrder("u", intake, "photo", [
      { amount: 600, paymentDate: day },
      { amount: 400, paymentDate: day, lines: [{ position: 1, amountMinor: 400 }] },
    ]);
    const products = tx.purchasedProduct.createMany.mock.calls[0][0].data;
    expect(tx.paymentAllocation.createMany.mock.calls.map(([arg]) => arg.data[0].purchasedProductId)).toEqual([
      products[1].id,
      products[0].id,
    ]);
  });
  it("resolves shuffled intake positions to persisted product names", async () => {
    const items = [{ ...intake.items[0], position: 3, name: "c" }, ...intake.items];
    await createOrder("u", { ...intake, items, totalCost: 1400 }, "photo", [
      {
        amount: 500,
        paymentDate: day,
        lines: [
          { position: 3, amountMinor: 300 },
          { position: 1, amountMinor: 200 },
        ],
      },
    ]);
    const rows: { id: string; name: string }[] = tx.purchasedProduct.createMany.mock.calls[0][0].data;
    expect(
      tx.paymentAllocation.createMany.mock.calls[0][0].data.map(
        (line: { purchasedProductId: string }) => rows.find((row) => row.id === line.purchasedProductId)?.name,
      ),
    ).toEqual(["c", "a"]);
  });
  it("persists the manual form's own split of the advance as explicit per-product lines", async () => {
    const lines = [
      { position: 1, amountMinor: 50 },
      { position: 2, amountMinor: 250 },
    ];
    await createOrder("u", { ...intake, initialPayment: { amount: 300, paymentDate: day, lines } });
    const products: { id: string; isEstimated: boolean }[] = tx.purchasedProduct.createMany.mock.calls[0][0].data;
    expect(tx.paymentAllocation.createMany.mock.calls[0][0].data).toEqual([
      expect.objectContaining({ purchasedProductId: products[0].id, amountMinor: 50 }),
      expect.objectContaining({ purchasedProductId: products[1].id, amountMinor: 250 }),
    ]);
    // A split the collector declared is not an estimate.
    expect(products.map((row) => row.isEstimated)).toEqual([false, false]);
  });
  it("refuses a manual split line above its product's price before writing anything", async () => {
    const lines = [
      { position: 1, amountMinor: 401 },
      { position: 2, amountMinor: 99 },
    ];
    expect(await createOrder("u", { ...intake, initialPayment: { amount: 500, paymentDate: day, lines } })).toEqual({
      ok: false,
      error: "INITIAL_PAYMENT_INVALID",
    });
    expect(tx.purchasedProduct.createMany).not.toHaveBeenCalled();
    expect(tx.storePayment.create).not.toHaveBeenCalled();
  });
  it("propagates an allocation failure so the transaction rolls back", async () => {
    tx.paymentAllocation.createMany.mockRejectedValue(new Error("failed"));
    await expect(createOrder("u", intake, "photo", [{ amount: 1000, paymentDate: day }])).rejects.toThrow("failed");
    expect(tx.imageIntakeUsage.update).not.toHaveBeenCalled();
  });
  it("does not generate payment rows when no money was entered", async () => {
    expect(await createOrder("u", intake)).toMatchObject({ ok: true, paymentIds: [] });
    expect(tx.storePayment.create).not.toHaveBeenCalled();
  });
  it("rejects an unknown category before creating products", async () => {
    expect(await createOrder("u", { ...intake, items: [{ ...intake.items[0], productTypeKey: "bad" }] })).toMatchObject(
      { error: "INVALID_PRODUCT_TYPE" },
    );
    expect(tx.purchasedProduct.createMany).not.toHaveBeenCalled();
  });
});
describe("money and product projections", () => {
  const payment = { storeId: "s", userId: "u", currencyCode: "PEN", amount: 300, paymentDate: day, productIds: ["p"] };
  it.each(["CLP", "JPY", "KRW"])("apportions whole units with position ties in %s", (code) => {
    const rows = [
      { id: "a", balance: 100 },
      { id: "b", balance: 100 },
      { id: "c", balance: 100 },
    ];
    expect(distributePayment(200, rows, code)).toEqual([
      { purchasedProductId: "a", amountMinor: 100 },
      { purchasedProductId: "b", amountMinor: 100 },
    ]);
    expect(distributePayment(101, rows, code)).toBeNull();
  });
  it("uses remaining capacity including prior advances and never overshoots", () => {
    const rows = [
      { id: "a", balance: 1 },
      { id: "b", balance: 999 },
    ];
    expect(distributePayment(700, rows, "PEN")).toEqual([
      { purchasedProductId: "a", amountMinor: 1 },
      { purchasedProductId: "b", amountMinor: 699 },
    ]);
    expect(distributePayment(1001, rows, "PEN")).toBeNull();
  });
  it.each([
    { storeId: "other" },
    { currencyCode: "USD" },
    { purchaseDate: new Date("2026-07-01") },
    { cancelledAt: day },
    { lineTotal: 299 },
  ])("refuses an incompatible destination %j", async (overrides) => {
    tx.purchasedProduct.findMany.mockResolvedValue([product(overrides)]);
    expect(await createStorePayment(payment)).toMatchObject({ ok: false });
    expect(tx.storePayment.create).not.toHaveBeenCalled();
  });
  it("rejects an unowned product", async () => {
    tx.purchasedProduct.findMany.mockResolvedValue([]);
    expect(await createStorePayment(payment)).toMatchObject({ ok: false, error: "ORDER_NOT_FOUND" });
    expect(tx.purchasedProduct.findMany.mock.calls[0][0].where.userId).toBe("u");
  });
  it("writes one transfer across two products with a free remainder", async () => {
    tx.purchasedProduct.findMany.mockResolvedValue([product(), product({ id: "b", lineTotal: 3000 })]);
    expect(await createStorePayment({ ...payment, productIds: ["p", "b"], parkedAmountMinor: 100 })).toMatchObject({
      ok: true,
      payment: { allocatedTotal: 200 },
    });
    expect(tx.storePayment.create).toHaveBeenCalledOnce();
    expect(tx.paymentAllocation.createMany.mock.calls[0][0].data).toMatchObject([
      { purchasedProductId: "p", amountMinor: 50 },
      { purchasedProductId: "b", amountMinor: 150 },
    ]);
  });
  it("protects generated settlements from deletion", async () => {
    expect(await deleteStorePayment("automatic", "u")).toMatchObject({ ok: false });
    expect(tx.storePayment.findFirst.mock.calls[0][0].where).toEqual({
      userId: "u",
      id: "automatic",
      settledByDeliveryId: null,
    });
  });
  it("keeps received deficits and cancellation loss out of active progress", () => {
    const rows = [
      product(),
      product({ deliveryItems: [{ delivery: delivered }], paymentAllocations: [allocation("a", 800)] }),
      product({ cancelledAt: day, paymentAllocations: [allocation("b", 100)] }),
    ].map(projectProduct);
    expect(summarizeDebt(rows, [{ ...payment, amount: 950 }])[0]).toMatchObject({
      committedMinor: 2000,
      activeCommittedMinor: 1000,
      activePaidMinor: 0,
      openOrderDebtMinor: 1000,
      unrecordedPaymentsMinor: 200,
      unassignedMinor: 50,
      lostMinor: 100,
      paidMinor: 850,
      debtMinor: 1150,
    });
  });
  it("groups claims from one transfer once", () => {
    const first = allocation("a", 200);
    const second = allocation("b", 200);
    const payment = {
      ...first.payment,
      amount: 400,
      allocations: [...first.payment.allocations, ...second.payment.allocations],
    };
    const p = projectProduct(
      product({
        paymentAllocations: [
          { ...first, payment },
          { ...second, payment },
        ],
      }),
    );
    expect(paymentRecords(p)).toMatchObject([{ amount: 400, detailedLineCount: 1 }]);
  });
  it("rejects overpayment and ambiguous delivery state", () => {
    expect(() => projectProduct(product({ paymentAllocations: [allocation("a", 1001)] }))).toThrow();
    expect(() =>
      projectProduct(product({ deliveryItems: [{ delivery: delivered }, { delivery: delivered }] })),
    ).toThrow();
  });
  it("reads the pending store view with its currency debt", async () => {
    const groups = await getPendingProductsByStore("u", { views: ["pending"], today: new Date("2026-01-01") });
    expect(groups[0].debts[0].debtMinor).toBe(1000);
    const pendingQuery = tx.purchasedProduct.findMany.mock.calls
      .map((call) => call[0].where)
      .find((where) => where.deliveryItems?.none);
    expect(pendingQuery).toMatchObject({
      cancelledAt: null,
      deliveryItems: { none: { delivery: { status: "DELIVERED" } } },
    });
    expect(await getStoreDebtByCurrency("u")).toHaveLength(1);
    expect(await getAssignableOrdersByStore("u", "s")).toMatchObject([{ orderId: "p", assignableMinor: 1000 }]);
    expect(await readProducts("u")).toHaveLength(1);
  });
});
describe("product lifecycle", () => {
  beforeEach(() => {
    tx.purchasedProduct.findMany.mockResolvedValue([product({ paymentAllocations: [allocation("a", 400)] })]);
  });
  it("retains a loss without changing the transfer or allocation", async () => {
    expect(await cancelOrder("p", "u", "broken", "lost", 400)).toEqual({ ok: true });
    expect(tx.paymentAllocation.delete).not.toHaveBeenCalled();
    expect(tx.purchasedProduct.update.mock.calls[0][0].data).toMatchObject({
      cancellationDisposition: "LOST",
      cancellationReason: "broken",
    });
  });
  it("releases only the selected claim, leaving the transfer intact", async () => {
    await cancelOrder("p", "u", null, "credit", 400);
    expect(tx.paymentAllocation.delete).toHaveBeenCalledWith({
      where: { id: "a", userId: "u", purchasedProductId: "p" },
      select: { id: true },
    });
    expect(tx.storePayment.delete).not.toHaveBeenCalled();
  });
  it("releases only the confirmed direct line of a shared transfer", async () => {
    const a = allocation("a", 400);
    a.payment.amount = 1000;
    a.payment.allocations.push({ ...a.payment.allocations[0], id: "b", purchasedProductId: "q", amountMinor: 600 });
    tx.purchasedProduct.findMany.mockResolvedValue([product({ isEstimated: true, paymentAllocations: [a] })]);
    expect(await cancelOrder("p", "u", null, "credit", 399)).toMatchObject({ error: "PAYMENT_CONFIRMATION_REQUIRED" });
    expect(tx.paymentAllocation.delete).not.toHaveBeenCalled();
    expect(await cancelOrder("p", "u", null, "credit", 400)).toEqual({ ok: true });
    expect(tx.paymentAllocation.delete).toHaveBeenCalledExactlyOnceWith({
      where: { id: "a", userId: "u", purchasedProductId: "p" },
      select: { id: true },
    });
    expect(tx.storePayment.delete).not.toHaveBeenCalled();
  });
  it.each(["IN_TRANSIT", "DELIVERED"])("blocks cancellation and readiness for %s", async (status) => {
    tx.purchasedProduct.findMany.mockResolvedValue([
      product({ deliveryItems: [{ delivery: { ...delivered, status } }] }),
    ]);
    expect(await cancelOrder("p", "u")).toMatchObject({ error: "HAS_LIVE_DELIVERY_LINKS" });
    expect(await setOrderItemArrivedAtStore("p", "u", true)).toMatchObject({ ok: false });
    expect(tx.purchasedProduct.update).not.toHaveBeenCalled();
  });
  it("preserves batch identity on edit and protects allocated money", async () => {
    expect(await editOrder("p", "u", { note: "test" })).toEqual({ ok: true });
    expect(tx.purchasedProduct.update.mock.calls[0][0].data).not.toHaveProperty("batchId");
    expect(await editOrder("p", "u", { totalCost: 399 })).toMatchObject({ error: "TOTAL_BELOW_PAID" });
    expect(tx.purchasedProduct.delete).not.toHaveBeenCalled();
  });
  it.each([{ totalCost: 1000 }, { items: [{ id: "p", name: "Kit", quantity: 1, position: 1, unitPrice: 900 }] }])(
    "clears the estimate when the collector confirms pricing %j",
    async (patch) => {
      tx.purchasedProduct.findMany.mockResolvedValue([product({ isEstimated: true, unitPrice: null })]);
      expect(await editOrder("p", "u", patch)).toEqual({ ok: true });
      expect(tx.purchasedProduct.update.mock.calls[0][0].data.isEstimated).toBe(false);
    },
  );
  it("keeps the estimate when editing only a note", async () => {
    tx.purchasedProduct.findMany.mockResolvedValue([product({ isEstimated: true })]);
    expect(await editOrder("p", "u", { note: "Updated note" })).toEqual({ ok: true });
    expect(tx.purchasedProduct.update.mock.calls[0][0].data.isEstimated).toBe(true);
  });
  it.each([{ currencyCode: "USD" }, { storeId: "other" }, { totalCost: 399 }, { orderDate: new Date("2026-07-01") }])(
    "protects paid products from incompatible edits %j",
    async (patch) => {
      expect(await editOrder("p", "u", patch)).toMatchObject({ ok: false });
      expect(tx.purchasedProduct.update).not.toHaveBeenCalled();
    },
  );
});

it("refuses a zero-paid cancellation after another tab pays PEN 40", async () => {
  tx.purchasedProduct.findMany.mockResolvedValue([
    product({ isEstimated: false, lineTotal: 10000, paymentAllocations: [allocation("new", 4000)] }),
  ]);
  expect(await cancelOrder("p", "u", null, "lost", 0)).toEqual({ ok: false, error: "PAYMENT_CONFIRMATION_REQUIRED" });
  expect(tx.purchasedProduct.update).not.toHaveBeenCalled();
  expect(tx.paymentAllocation.delete).not.toHaveBeenCalled();
});

it("flags both exact products after an inferred transfer", async () => {
  tx.purchasedProduct.findMany.mockResolvedValue([
    product({ isEstimated: false }),
    product({ id: "b", isEstimated: false }),
  ]);
  const { updateMany } = tx.purchasedProduct;
  expect(
    await createStorePayment({
      userId: "u",
      storeId: "s",
      currencyCode: "PEN",
      paymentDate: day,
      amount: 700,
      productIds: ["p", "b"],
    }),
  ).toMatchObject({ ok: true });
  expect(updateMany).toHaveBeenCalledWith({
    where: { userId: "u", id: { in: ["p", "b"] } },
    data: { isEstimated: true },
  });
});
it("applies PEN 40 credit and charges only PEN 60 for the sole PEN 100 product", async () => {
  tx.purchasedProduct.findMany.mockResolvedValue([product({ lineTotal: 10000 })]);
  tx.storePayment.findMany.mockResolvedValue([
    { id: "prior", amount: 4000, storeId: "s", currencyCode: "PEN", paymentDate: day },
  ]);
  const input = {
    userId: "u",
    storeId: "s",
    currencyCode: "PEN",
    paymentDate: day,
    amount: 6000,
    allocations: [{ orderId: "p", amountMinor: 6000 }],
    applyCreditMinor: 4000,
  };
  expect(await createStorePayment(input)).toMatchObject({ ok: true });
  expect(tx.storePayment.create.mock.calls[0][0]).toMatchObject({ select: { id: true }, data: { amount: 6000 } });
  expect(tx.paymentAllocation.createMany.mock.calls.flatMap(([arg]) => arg.data)).toHaveLength(2);
  expect(tx.paymentAllocation.createMany.mock.calls.flatMap(([arg]) => arg.data)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ paymentId: "prior", purchasedProductId: "p", amountMinor: 4000 }),
      expect.objectContaining({ paymentId: "cash", purchasedProductId: "p", amountMinor: 6000 }),
    ]),
  );
});

it("applies full credit without recording zero cash", async () => {
  tx.storePayment.findMany.mockResolvedValue([
    { id: "old", amount: 1000, storeId: "s", currencyCode: "PEN", paymentDate: day },
  ]);
  expect(await applyProductCredit("u", "s", "p", "PEN", day, 1000)).toMatchObject({ ok: true });
  expect(tx.storePayment.create).not.toHaveBeenCalled();
  expect(tx.paymentAllocation.createMany.mock.calls[0][0].data).toEqual([
    { paymentId: "old", userId: "u", amountMinor: 1000, purchasedProductId: "p" },
  ]);
});

it("keeps the estimate on a full form submission without pricing changes", async () => {
  tx.purchasedProduct.findMany.mockResolvedValue([product({ isEstimated: true, lineTotal: 900 })]);
  const items = [{ id: "p", name: "Renamed", quantity: 1, position: 1, unitPrice: 1000 }];
  expect(await editOrder("p", "u", { totalCost: 900, items })).toEqual({ ok: true });
  expect(tx.purchasedProduct.update.mock.calls[0][0].data).toMatchObject({ lineTotal: 900, isEstimated: true });
});

it.each([
  [1000, 2200],
  [900, 900],
])("derives only a previously matching total when omitted (%i)", async (lineTotal, expected) => {
  tx.purchasedProduct.findMany.mockResolvedValue([product({ lineTotal })]);
  const items = [{ id: "p", name: "Kit", quantity: 2, position: 1, unitPrice: 1100 }];
  expect(await editOrder("p", "u", { items })).toEqual({ ok: true });
  expect(tx.purchasedProduct.update.mock.calls[0][0].data.lineTotal).toBe(expected);
});

it.each([0, 7000])("keeps an unpriced estimate of %i on quantity-only edits", async (lineTotal) => {
  tx.purchasedProduct.findMany.mockResolvedValue([product({ lineTotal, unitPrice: null, isEstimated: true })]);
  const items = [{ name: "Kit", quantity: 2, unitPrice: null, position: 1 }];
  expect(await editOrder("p", "u", { items, totalCost: lineTotal })).toEqual({ ok: true });
  expect(tx.purchasedProduct.update.mock.calls[0][0].data.isEstimated).toBe(true);
});

it("refuses an oversized derived total before writing", async () => {
  const items = [{ name: "Kit", quantity: 2, unitPrice: 500000000, position: 1 }];
  expect(await editOrder("p", "u", { items })).toMatchObject({ ok: false });
  expect(tx.purchasedProduct.update).not.toHaveBeenCalled();
});

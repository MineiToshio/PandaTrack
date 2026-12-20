import dotenv from "dotenv";
import { expect, it, vi } from "vitest";
import { census } from "../../../../../scripts/productCensus";
import {
  anonymous,
  migrationOptions,
  project,
  readTarget,
  type Source,
  type Tx,
} from "../../../../../scripts/productMigration";
import { day, delivered, product, transaction } from "./productFixtures";
import { reopenDelivery } from "../../deliveries/deliveryMutations";
import { getStorePaymentRemainders } from "../storePaymentQueries";

const db = vi.hoisted(() => ({ $transaction: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const scope = { userId: "u", storeId: "s", currencyCode: "PEN" };
const payment = { ...scope, id: "cash", paymentDate: day, amount: 5000, settledByDeliveryId: null };
const source = { orders: [], payments: [payment], deliveries: [], legacy: [], adjustments: 0 } as unknown as Source;

function targetDb() {
  const tx = transaction([]);
  tx.storePayment.findMany.mockResolvedValue([payment]);
  return {
    ...tx,
    user: { findMany: vi.fn().mockResolvedValue([{ id: "u" }]) },
    paymentAllocation: { ...tx.paymentAllocation, findMany: vi.fn().mockResolvedValue([]) },
    paymentAllocationSplit: { findMany: vi.fn().mockResolvedValue([]) },
    deliveryPurchasedProduct: { findMany: vi.fn().mockResolvedValue([]) },
  } as unknown as Tx;
}

it("detects a PEN 50 allocation without order, product or splits", async () => {
  const tx = targetDb();
  vi.mocked(tx.paymentAllocation.findMany)
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ id: "orphan" }] as never);
  vi.mocked(tx.paymentAllocation.groupBy).mockResolvedValue([
    { paymentId: "cash", _sum: { amountMinor: 5000 } },
  ] as never);
  expect(await getStorePaymentRemainders(tx, "u", "s", "PEN")).toMatchObject([{ remainderMinor: 0 }]);
  const result = census(source, project(source), await readTarget(tx));
  expect(result.differenceCount).toBeGreaterThan(0);
  expect(result.after.PEN.freeCredit).toBe(0);
  expect(result.differences).toContainEqual(expect.stringContaining("Missing destination"));
});

it("compares independent cash and freight reads", async () => {
  const tx = targetDb();
  vi.mocked(tx.storePayment.findMany).mockResolvedValue([{ ...payment, amount: 4900 }] as never);
  vi.mocked(tx.delivery.findMany).mockResolvedValue([{ ...scope, id: "d", cost: 100 }] as never);
  const result = census(source, project(source), await readTarget(tx));
  expect(result.after.PEN).toMatchObject({ cash: 4900, freight: 100 });
  expect(result.differenceCount).toBeGreaterThan(0);
});

it("reports an application balance missing for a census group", async () => {
  const actual = await readTarget(targetDb());
  expect(census(source, project(source), actual).differenceCount).toBe(0);
  const result = census(source, project(source), { ...actual, debts: [] });
  expect(result.differenceCount).toBe(1);
  expect(result.differences).toEqual([expect.stringContaining("Application balance")]);
});

it("reports an application balance for a group absent from the census, even with zero amounts", async () => {
  const actual = await readTarget(targetDb());
  const extra = {
    ...actual.debts[0],
    currencyCode: "USD",
    paidMinor: 0,
    debtMinor: 0,
    unassignedMinor: 0,
  };
  expect(census(source, project(source), { ...actual, debts: [...actual.debts, extra] }).differences).toEqual([
    expect.stringContaining("Application balance"),
  ]);
});

it("reopens only the second parcel after migrating a common settlement", async () => {
  const transfer = { ...payment, settledByDeliveryId: "d2" };
  const common = { userId: "u", id: "a", paymentId: "cash", orderItemId: null, orderId: "batch", amountMinor: 5000 };
  const history = {
    ...source,
    payments: [transfer],
    orders: [
      {
        ...scope,
        id: "batch",
        orderDate: day,
        createdAt: day,
        history: [],
        totalCost: 20000,
        allocatedAmountMinor: 5000,
        paymentAllocations: [common],
        items: ["p", "q"].map((id) => product({ id, unitPrice: 10000, deliveryState: "DELIVERED" })),
      },
    ],
    deliveries: ["p", "q"].map((id, i) => ({
      ...scope,
      ...delivered,
      id: "d" + (i + 1),
      cost: 0,
      orderItems: [{ orderItemId: id, createdAt: day }],
    })),
  } as unknown as Source;
  const projected = project(history);
  const tx = transaction([product({ id: "q", deliveryItems: [{ delivery: { ...delivered, id: "d2" } }] })]);
  db.$transaction.mockImplementation((fn) => fn(tx));
  tx.delivery.findFirst.mockResolvedValue({ ...delivered, id: "d2", purchasedProducts: [{ purchasedProductId: "q" }] });
  tx.storePayment.findMany.mockResolvedValue([{ ...transfer, allocations: [{ ...common, splits: projected.splits }] }]);
  expect(await reopenDelivery("d2", "u")).toMatchObject({
    ok: true,
    revertedSettlements: { totalsByCurrency: { PEN: 5000 } },
  });
  expect(projected.splits).toEqual([{ allocationId: "a", purchasedProductId: "q", amountMinor: 5000 }]);
});

it("projects order notes without the internal provenance markers", () => {
  const noted = (note: string | null) =>
    ({
      ...source,
      payments: [],
      orders: [
        {
          ...scope,
          id: "batch",
          orderDate: day,
          createdAt: day,
          history: [],
          totalCost: 1000,
          allocatedAmountMinor: 0,
          paymentAllocations: [],
          note,
          items: [product({ id: "p", unitPrice: 1000, deliveryState: "NONE" })],
        },
      ],
    }) as unknown as Source;
  const notes = (note: string | null) => project(noted(note)).products.map((row) => row.note);
  expect(notes("Llega en marzo\n\n[import:notion-pedidos:0123456789abcdef]")).toEqual(["Llega en marzo"]);
  expect(notes("[import:whatsapp-some-store:0123456789abcdef]")).toEqual([null]);
  expect(notes("[image-intake:0123456789abcdef]")).toEqual([null]);
  expect(notes("Sin marca")).toEqual(["Sin marca"]);
  expect(notes(null)).toEqual([null]);
});

function markedOrder(totalCost = payment.amount): Source {
  return {
    ...source,
    orders: [
      {
        ...scope,
        id: "batch",
        status: "COMPLETED",
        orderDate: day,
        createdAt: day,
        history: [],
        totalCost,
        allocatedAmountMinor: payment.amount,
        paymentAllocations: [
          { userId: "u", id: "a", paymentId: "cash", orderItemId: "p", orderId: "batch", amountMinor: payment.amount },
        ],
        items: [product({ deliveryState: "DELIVERED", paidDeclaredAt: day, unitPrice: totalCost })],
      },
    ],
    deliveries: [{ ...delivered, orderItems: [{ orderItemId: "p", createdAt: day }] }],
  } as unknown as Source;
}

it("preserves a historical manual mark without changing money or its source", () => {
  const history = markedOrder();
  const original = structuredClone(history);
  const result = project(history);
  expect(history).toEqual(original);
  expect(result.products).toMatchObject([{ id: "p", lineTotal: payment.amount }]);
  expect(result.review.manualMarks).toEqual([
    { batchId: anonymous("batch"), productId: anonymous("p"), paidDeclaredAt: day.toISOString() },
  ]);
  expect(result.direct).toEqual([{ id: "a", purchasedProductId: "p", amountMinor: payment.amount }]);
  expect(result.splits).toEqual([]);
});

it("refuses a manual mark even with only one minor unit outstanding", () => {
  expect(() => project(markedOrder(payment.amount + 1))).toThrow("Manual payment mark requires zero balance");
});

it("refuses a manual mark before delivery even with zero balance", () => {
  const history = markedOrder();
  history.orders[0].status = "OPEN";
  history.orders[0].items[0].deliveryState = "NONE";
  history.deliveries = [];
  expect(() => project(history)).toThrow("Manual payment mark");
});

it.each([
  ["COMPLETED", "every item delivered"],
  ["PARTIALLY_DELIVERED", "a completed order"],
] as const)("refuses a delivered marked item with an undelivered sibling under %s", (status, reason) => {
  const history = markedOrder();
  const order = history.orders[0];
  order.status = status;
  const item = order.items[0];
  const allocation = order.paymentAllocations[0];
  allocation.amountMinor = order.totalCost / 2;
  item.unitPrice = allocation.amountMinor;
  order.items.push({ ...item, id: "q", position: 2, deliveryState: "NONE", paidDeclaredAt: null });
  order.paymentAllocations.push({ ...allocation, id: "b", orderItemId: "q" });
  expect(() => project(history)).toThrow("Manual payment mark requires " + reason);
});

it("requires completed status even when all items are delivered and the balance is zero", () => {
  const history = markedOrder();
  history.orders[0].status = "PARTIALLY_DELIVERED";
  expect(() => project(history)).toThrow("Manual payment mark requires a completed order");
});

it.each([true, false])("refuses a cancelled order with a manual mark (paid: %s)", (paid) => {
  const history = markedOrder();
  const order = history.orders[0];
  order.status = "CANCELLED";
  order.history = [{ userId: order.userId, createdAt: day }];
  order.items[0].deliveryState = "NONE";
  history.deliveries = [];
  if (!paid) {
    order.allocatedAmountMinor = 0;
    order.paymentAllocations = [];
    history.payments = [];
  }
  expect(() => project(history)).toThrow("Manual payment mark requires a completed order");
});

it("reports a missing pending price while keeping the exact single line total", () => {
  const history = markedOrder();
  const order = history.orders[0];
  order.status = "OPEN";
  Object.assign(order.items[0], { deliveryState: "NONE", paidDeclaredAt: null, unitPrice: null });
  history.deliveries = [];
  const result = project(history);
  const price = { unitPrice: null, lineTotal: order.totalCost, isEstimated: true };
  expect(result.products).toMatchObject([price]);
  expect(result.review.pendingMissingPrices).toEqual([
    {
      ...price,
      batchId: anonymous("batch"),
      productId: anonymous("p"),
      currencyCode: "PEN",
      totalMinor: order.totalCost,
    },
  ]);
});

const production = {
  NODE_ENV: "production",
  DATABASE_URL: "postgresql://db.example:5432/collector",
  CONFIRM_PRODUCTION_DB_HOST: "db.example",
};

it.each(["backfill", "census"] as const)("requires the explicit production flag for %s", (command) => {
  const local = { DATABASE_URL: "postgresql://localhost/collector" };
  expect(() => migrationOptions(command, [], { ...local, NODE_ENV: "production" })).toThrow("--allow-production");
  expect(() => migrationOptions(command, [], { ...local, VERCEL_ENV: "production" })).toThrow("--allow-production");
});

it.each(["backfill", "census"] as const)("requires exact host confirmation for %s", (command) => {
  for (const host of [undefined, "wrong.example", "db.example:5432"]) {
    expect(() =>
      migrationOptions(command, ["--allow-production"], { ...production, CONFIRM_PRODUCTION_DB_HOST: host }),
    ).toThrow("CONFIRM_PRODUCTION_DB_HOST");
  }
  for (const url of [undefined, "invalid", "postgresql://localhost/collector?host=wrong.example"]) {
    for (const flags of [[], ["--allow-production"]]) {
      expect(() => migrationOptions(command, flags, { DATABASE_URL: url })).toThrow("Invalid DATABASE_URL");
    }
  }
});

it("allows confirmed production rehearsal and census, applying only on explicit request", () => {
  const flag = "--allow-production";
  expect(migrationOptions("backfill", [flag], production)).toEqual({ apply: false });
  expect(migrationOptions("census", [flag], production)).toEqual({ apply: false });
  expect(migrationOptions("backfill", ["--apply", flag], production)).toEqual({ apply: true });
  expect(migrationOptions("backfill", [flag, "--apply"], production)).toEqual({ apply: true });
});

it("refuses non-loopback databases even without a production environment", () => {
  const remote = { DATABASE_URL: production.DATABASE_URL };
  expect(() => migrationOptions("backfill", [], remote)).toThrow("--allow-production");
  expect(() => migrationOptions("backfill", ["--apply"], remote)).toThrow("--allow-production");
  expect(() => migrationOptions("census", [], remote)).toThrow("--allow-production");
});

it("compares confirmed hostnames case-insensitively", () => {
  const env = { DATABASE_URL: "postgresql://DB.example/collector", CONFIRM_PRODUCTION_DB_HOST: "db.EXAMPLE" };
  expect(migrationOptions("backfill", ["--allow-production"], env)).toEqual({ apply: false });
});

it("rejects confirmation supplied only by dotenv while loading its database URL", () => {
  vi.stubEnv("DATABASE_URL", undefined);
  vi.stubEnv("CONFIRM_PRODUCTION_DB_HOST", undefined);
  const config = vi.spyOn(dotenv, "config").mockImplementationOnce(() => {
    const parsed = { DATABASE_URL: production.DATABASE_URL, CONFIRM_PRODUCTION_DB_HOST: "db.example" };
    Object.assign(process.env, parsed);
    return { parsed };
  });
  try {
    expect(() => migrationOptions("backfill", ["--allow-production", "--apply"])).toThrow("CONFIRM_PRODUCTION_DB_HOST");
    expect(process.env.DATABASE_URL).toBe(production.DATABASE_URL);
  } finally {
    config.mockRestore();
    vi.unstubAllEnvs();
  }
});

it("keeps dry runs and explicit apply available on all three loopback hosts", () => {
  for (const host of ["localhost", "127.0.0.1", "[::1]"]) {
    const local = { DATABASE_URL: "postgresql://" + host + ":5542/collector" };
    expect(migrationOptions("backfill", [], local)).toEqual({ apply: false });
    expect(migrationOptions("backfill", ["--apply"], local)).toEqual({ apply: true });
    expect(migrationOptions("census", [], local)).toEqual({ apply: false });
    expect(() => migrationOptions("backfill", ["--allow-production"], local)).toThrow("CONFIRM_PRODUCTION_DB_HOST");
  }
});

it("rejects malformed flags and census writes", () => {
  const local = { DATABASE_URL: "postgresql://localhost/collector" };
  expect(() => migrationOptions("backfill", ["--apply", "--apply"], local)).toThrow("option");
  expect(() => migrationOptions("backfill", ["--force"], local)).toThrow("option");
  expect(() => migrationOptions("census", ["--apply"], local)).toThrow("option");
});

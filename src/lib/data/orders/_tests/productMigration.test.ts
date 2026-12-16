import { expect, it, vi } from "vitest";
import { census } from "../../../../../scripts/productCensus";
import { project, readTarget, type Source, type Tx } from "../../../../../scripts/productMigration";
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

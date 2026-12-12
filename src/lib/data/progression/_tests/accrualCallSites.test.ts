import { beforeEach, describe, expect, it, vi } from "vitest";

const { prismaMock, recomputeMock, cacheMock, captureExceptionMock } = vi.hoisted(() => ({
  prismaMock: { $transaction: vi.fn() },
  recomputeMock: vi.fn(),
  cacheMock: vi.fn(),
  captureExceptionMock: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@sentry/nextjs", () => ({
  captureException: captureExceptionMock,
  withScope: (callback: (scope: unknown) => void) =>
    callback({ setTag: vi.fn(), setContext: vi.fn(), setLevel: vi.fn() }),
}));
vi.mock("../recompute", () => ({ recomputeUserProgress: recomputeMock }));
vi.mock("../progressionQueries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../progressionQueries")>()),
  getUserProgressCache: cacheMock,
}));

import { StoreStatus, StoreVisibility } from "../../../../../generated/prisma/client";

import { createOrder } from "@/lib/data/orders/orderMutations";
import { POINT_RULE_KEYS } from "../pointRules";

const ELIGIBLE_STORE = {
  id: "store-1",
  status: StoreStatus.APPROVED,
  visibility: StoreVisibility.PUBLIC,
  isPrivate: false,
  createdByUserId: "user-1",
};

type AnyMock = ReturnType<typeof vi.fn>;

function ledgerRuleKeys(createMany: AnyMock): string[] {
  return createMany.mock.calls.flatMap((call) =>
    ((call[0].data ?? []) as Array<{ ruleKey: string }>).map((row) => row.ruleKey),
  );
}

function makeOrderTx() {
  return {
    store: { findFirst: vi.fn().mockResolvedValue(ELIGIBLE_STORE) },
    storeProductType: { findMany: vi.fn().mockResolvedValue([]) },
    purchasedProduct: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      createMany: vi.fn(),
    },
    storePayment: { create: vi.fn().mockResolvedValue({ id: "payment-1" }) },
    paymentAllocation: { createMany: vi.fn().mockResolvedValue({ count: 0 }), groupBy: vi.fn().mockResolvedValue([]) },
    storeAccountAdjustmentLine: { groupBy: vi.fn().mockResolvedValue([]) },
    user: { findUnique: vi.fn().mockResolvedValue({ baseCurrencyCode: null, timezone: null }) },
    pointLedgerEntry: {
      createMany: vi.fn().mockImplementation(async ({ data }: { data: unknown[] }) => ({
        count: Array.isArray(data) ? data.length : 0,
      })),
    },
  };
}

function useTx(tx: unknown): void {
  prismaMock.$transaction.mockImplementation(async (cb: (client: unknown) => unknown) => cb(tx));
}

const orderInput = {
  storeId: "store-1",
  orderDate: new Date("2026-08-01T00:00:00.000Z"),
  currencyCode: "USD",
  totalCost: 10000,
  items: [
    { name: "first", position: 1, quantity: 1 },
    { name: "second", position: 2, quantity: 1 },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  cacheMock.mockResolvedValue({ userId: "user-1", maturedPoints: 100, rankIndex: 2, highestRankIndex: 2 });
  recomputeMock.mockResolvedValue({
    derivedTotal: 125,
    currentRankIndex: 3,
    highestRankIndex: 3,
    unlockedThisRun: [],
  });
});

describe("batch credits", () => {
  it("credits once per intake and only after a successful commit recomputes the delta", async () => {
    const tx = makeOrderTx();
    useTx(tx);
    const result = await createOrder("user-1", orderInput);
    expect(result).toMatchObject({ ok: true, progression: { pointsDelta: 25 } });
    if (!result.ok) throw new Error("Unexpected refusal");
    expect(tx.purchasedProduct.createMany.mock.calls[0][0].data.map((p: { batchId: string }) => p.batchId)).toEqual([
      result.batchId,
      result.batchId,
    ]);
    expect(ledgerRuleKeys(tx.pointLedgerEntry.createMany)).toEqual([
      POINT_RULE_KEYS.ORDER_CREATED,
      POINT_RULE_KEYS.STORE_FIRST_ORDER,
    ]);
    expect(tx.pointLedgerEntry.createMany.mock.calls[0][0].data[0].entityId).toBe(result.batchId);
  });
  it("rejects an incomplete ledger instead of committing a phantom photo confirmation", async () => {
    const tx = makeOrderTx();
    useTx(tx);
    tx.pointLedgerEntry.createMany.mockRejectedValue(new Error("ledger"));
    await expect(createOrder("user-1", orderInput)).rejects.toThrow("Intake progression failed");
    expect(recomputeMock).not.toHaveBeenCalled();
  });
  it("does not credit refused input", async () => {
    const tx = makeOrderTx();
    useTx(tx);
    expect(await createOrder("user-1", { ...orderInput, items: [] })).toMatchObject({ ok: false });
    expect(tx.pointLedgerEntry.createMany).not.toHaveBeenCalled();
  });
});

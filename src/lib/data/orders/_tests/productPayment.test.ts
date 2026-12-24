import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Prisma } from "../../../../../generated/prisma/client";
import { runSerializableTransaction } from "../../serializableTransaction";
import { getCollectorToday } from "../productPaymentQueries";
import { payProducts } from "../productPaymentMutations";
import { applyProductCredit } from "../storePaymentMutations";
import { day, product, transaction } from "./productFixtures";

const db = vi.hoisted(() => ({ $transaction: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const input = {
  key: randomUUID(),
  storeId: "s",
  currencyCode: "PEN",
  paymentDate: "2026-06-16",
  lines: [{ productId: "p", amountMinor: 100, balanceMinor: 1000 }],
};

function fixture() {
  return {
    ...transaction([product({ updatedAt: day })]),
    storePaymentAttempt: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn() },
  };
}
let tx: ReturnType<typeof fixture>;
beforeEach(() => {
  tx = fixture();
  Object.assign(db, tx);
  db.$transaction.mockReset().mockImplementation((work) => work(tx));
});
afterEach(() => {
  vi.useRealTimers();
});

it.each([
  ["Asia/Tokyo", "2026-06-15T16:30:00Z", "2026-06-16", true],
  ["America/Lima", "2026-06-16T02:00:00Z", "2026-06-15", false],
  ["UTC", "2026-06-16T02:00:00Z", "2026-06-16", true],
  [null, "2026-06-15T23:59:59Z", "2026-06-15", false],
] as const)("uses the profile day for cash and credit in %s", async (timezone, instant, today, allowed) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(instant));
  tx.user.findUnique.mockResolvedValue({ timezone });
  expect(await getCollectorToday("u")).toEqual(new Date(today));
  const result = await payProducts("u", input);
  if (allowed) {
    expect(result.ok).toBe(true);
    expect(tx.storePayment.create.mock.calls[0][0].data.paymentDate).toEqual(new Date(input.paymentDate));
  } else {
    expect(result).toEqual({ ok: false, error: "DATE_IN_FUTURE" });
    expect(tx.storePayment.create).not.toHaveBeenCalled();
  }
  tx.storePayment.findMany.mockResolvedValue([
    { id: "prior", storeId: "s", amount: 200, currencyCode: "PEN", paymentDate: new Date(input.paymentDate) },
  ]);
  expect((await applyProductCredit("u", "s", "p", "PEN", 200)).ok).toBe(allowed);
});

it.each(["JPY", "CLP", "KRW"])("rejects fractional %s before writing", async (currencyCode) => {
  tx.purchasedProduct.findMany.mockResolvedValue([product({ currencyCode })]);
  const lines = [{ ...input.lines[0], amountMinor: 101 }];
  expect(await payProducts("u", { ...input, lines, currencyCode })).toMatchObject({
    error: "CONFLICT",
    conflicts: [{ reason: "AMOUNT_INVALID" }],
  });
  expect(tx.storePayment.create).not.toHaveBeenCalled();
});

it("refuses payments before purchase", async () => {
  expect(await payProducts("u", { ...input, paymentDate: "2026-05-31" })).toMatchObject({
    error: "CONFLICT",
    conflicts: [{ reason: "DATE_BEFORE_PURCHASE" }],
  });
  expect(tx.storePayment.create).not.toHaveBeenCalled();
});

it("retries a PostgreSQL commit conflict and the quoted composite attempt key only", async () => {
  const conflict = new Error("TransactionWriteConflict", {
    cause: { kind: "TransactionWriteConflict", originalCode: "40001" },
  });
  conflict.name = "DriverAdapterError";
  const collision = (fields: string[]) =>
    new Prisma.PrismaClientKnownRequestError("Collision", {
      code: "P2002",
      clientVersion: "test",
      meta: {
        modelName: "StorePaymentAttempt",
        driverAdapterError: { cause: { constraint: { fields } } },
      },
    });
  db.$transaction.mockRejectedValueOnce(conflict).mockRejectedValueOnce(collision(['"userId"', "key"]));
  expect(await runSerializableTransaction(async () => true)).toBe(true);
  expect(db.$transaction).toHaveBeenCalledTimes(3);
  const unrelated = collision(["paymentId"]);
  db.$transaction.mockRejectedValueOnce(unrelated);
  await expect(runSerializableTransaction(async () => true)).rejects.toBe(unrelated);
  expect(db.$transaction).toHaveBeenCalledTimes(4);
});

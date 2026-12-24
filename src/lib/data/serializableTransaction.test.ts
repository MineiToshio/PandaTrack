import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "../../../generated/prisma/client";

const transaction = vi.fn();
vi.mock("@/lib/prisma", () => ({ prisma: { $transaction: (...args: unknown[]) => transaction(...args) } }));

import { SERIALIZABLE_TRANSACTION_TIMEOUT_MS, runSerializableTransaction } from "./serializableTransaction";

describe("runSerializableTransaction", () => {
  beforeEach(() => transaction.mockReset());

  it("outlives Prisma's 5s default so a long money mutation is not cut mid-write", async () => {
    transaction.mockResolvedValue("done");
    await expect(runSerializableTransaction(async () => "done")).resolves.toBe("done");
    const options = transaction.mock.calls[0][1] as { isolationLevel: string; timeout: number };
    expect(options.isolationLevel).toBe("Serializable");
    expect(options.timeout).toBe(SERIALIZABLE_TRANSACTION_TIMEOUT_MS);
    expect(options.timeout).toBeGreaterThan(5_000);
  });

  it.each([
    ["Delivery", "delivery_userId_humanReadableId_key", true],
    ["StorePaymentAttempt", "store_payment_attempt_pkey", true],
    ["StorePaymentAttempt", "store_payment_attempt_paymentId_key", false],
  ])("handles a named unique constraint on %s (%s)", async (modelName, index, retries) => {
    const error = new Prisma.PrismaClientKnownRequestError("Unique constraint violation", {
      code: "P2002",
      clientVersion: "test",
      meta: { modelName, driverAdapterError: { cause: { constraint: { index } } } },
    });
    transaction.mockRejectedValueOnce(error).mockResolvedValueOnce("saved");
    const result = runSerializableTransaction(async () => "saved");
    if (retries) {
      await expect(result).resolves.toBe("saved");
    } else {
      await expect(result).rejects.toBe(error);
    }
    expect(transaction).toHaveBeenCalledTimes(retries ? 2 : 1);
  });
});

it("checks transaction health exactly once after the work and never delays success", async () => {
  const query = vi.fn();
  const work = vi.fn().mockResolvedValue("saved");
  transaction.mockImplementation((callback) => callback({ $queryRaw: query }));
  const delay = vi.spyOn(globalThis, "setTimeout");
  try {
    expect(await runSerializableTransaction(work)).toBe("saved");
    expect(query).toHaveBeenCalledOnce();
    expect(query.mock.calls[0][0].join("")).toBe("SELECT 1");
    expect(work).toHaveBeenCalledBefore(query);
    expect(delay).not.toHaveBeenCalled();
  } finally {
    delay.mockRestore();
  }
});

it("spreads retries outside transactions with a bounded random delay", async () => {
  vi.useFakeTimers();
  const random = vi.spyOn(Math, "random").mockReturnValueOnce(0).mockReturnValueOnce(0.99).mockReturnValue(0.5);
  try {
    const started: number[] = [];
    const error = new Error("TransactionWriteConflict", {
      cause: { originalCode: "40001", kind: "TransactionWriteConflict" },
    });
    error.name = "DriverAdapterError";
    transaction.mockImplementation(async () => {
      started.push(Date.now());
      if (started.length <= 3) throw error;
      return "saved";
    });
    const result = runSerializableTransaction(async () => "saved");
    await vi.runAllTimersAsync();
    expect(await result).toBe("saved");
    expect(started).toHaveLength(4);
    const delays = started.slice(1).map((time, i) => time - started[i]);
    expect(Math.min(...delays)).toBeGreaterThan(0);
    expect(new Set(delays).size).toBeGreaterThan(1);
    expect(Math.max(...delays)).toBeLessThanOrEqual(100);
    expect(started[3] - started[0]).toBeLessThan(SERIALIZABLE_TRANSACTION_TIMEOUT_MS);
  } finally {
    random.mockRestore();
    vi.useRealTimers();
  }
});

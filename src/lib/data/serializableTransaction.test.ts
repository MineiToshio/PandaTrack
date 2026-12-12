import { beforeEach, describe, expect, it, vi } from "vitest";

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
});

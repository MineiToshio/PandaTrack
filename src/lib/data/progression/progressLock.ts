import type { Prisma } from "../../../../generated/prisma/client";
import { prisma } from "@/lib/prisma";

/** Above the longest recompute, so a waiter only ever gives up on a stuck one. */
const PROGRESS_TRANSACTION_TIMEOUT_MS = 10_000;

/**
 * Makes the recomputes of one collector take turns until `tx` ends.
 *
 * A recompute reads the facts first and writes the total last. Two that overlap can finish in the
 * opposite order they read in, and the older one then writes back points that no longer exist.
 *
 * Take it after the host mutation has committed, never inside a payment or receipt transaction: the
 * holder waits for nobody, which is what rules out a deadlock. Taking it twice in one transaction is
 * harmless.
 */
export async function lockUserProgress(tx: Prisma.TransactionClient, userId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"user_progress:" + userId}, 0))`;
}

/**
 * Runs `work` alone among this collector's recomputes. Read Committed on purpose: each statement
 * issued after the lock sees everything the previous holder and every finished mutation committed.
 */
export async function withUserProgressLock<T>(
  userId: string,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(
    async (tx) => {
      // The figures are rebuildable, so a response is worth more than its place in the queue.
      await tx.$executeRaw`SET LOCAL lock_timeout = '3s'`;
      await lockUserProgress(tx, userId);
      return work(tx);
    },
    { isolationLevel: "ReadCommitted", timeout: PROGRESS_TRANSACTION_TIMEOUT_MS },
  );
}

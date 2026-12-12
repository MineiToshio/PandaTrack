import { Prisma } from "../../../generated/prisma/client";
import { prisma } from "@/lib/prisma";

/**
 * Runs `work` in a Serializable transaction, retrying a bounded number of times on a
 * serialization failure.
 *
 * Money mutations read a balance and then write against it, so under concurrent submissions a
 * plain transaction can double-count on a stale read. Serializable isolation makes that
 * read-then-write conflict detectable: the database aborts the loser with `P2034`, and the loser
 * simply replays the whole decision against fresh data.
 *
 * The retry is safe only because every caller decides its refusals from data it reads inside the
 * callback: a replay re-reads and can legitimately reach a different verdict.
 */
const SERIALIZATION_FAILURE_CODE = "P2034";
const MAX_SERIALIZATION_RETRIES = 3;
/**
 * Prisma's interactive-transaction default is 5s. A money mutation issues dozens of sequential
 * queries, so over a remote database round trip (~100ms from a developer machine) it expires
 * mid-write and the whole mutation surfaces as a generic server error.
 */
export const SERIALIZABLE_TRANSACTION_TIMEOUT_MS = 20_000;

export function isSerializationFailure(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  if (error.code === SERIALIZATION_FAILURE_CODE) return true;
  // A row lock acquired with raw SQL can surface the underlying PostgreSQL serialization error.
  if (error.code !== "P2010") return false;
  const adapter = error.meta?.driverAdapterError as { cause?: { originalCode?: string } } | undefined;
  return error.meta?.code === "40001" || adapter?.cause?.originalCode === "40001";
}

// Two concurrent receipts can choose the same daily code before PostgreSQL reports a read conflict.
function isDeliveryCodeCollision(error: unknown): boolean {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
    error.code !== "P2002" ||
    error.meta?.modelName !== "Delivery"
  )
    return false;
  const adapter = error.meta.driverAdapterError as { cause?: { constraint?: { fields?: string[] } } } | undefined;
  const target = error.meta.target ?? adapter?.cause?.constraint?.fields;
  return Array.isArray(target) && target.includes("userId") && target.includes("humanReadableId");
}

export async function runSerializableTransaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(work, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        timeout: SERIALIZABLE_TRANSACTION_TIMEOUT_MS,
      });
    } catch (error) {
      if ((isSerializationFailure(error) || isDeliveryCodeCollision(error)) && attempt < MAX_SERIALIZATION_RETRIES) {
        continue;
      }
      throw error;
    }
  }
}

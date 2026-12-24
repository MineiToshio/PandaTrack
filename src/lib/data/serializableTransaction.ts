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
const RETRY_JITTER_MS = 50;
/**
 * Prisma's interactive-transaction default is 5s. A money mutation issues dozens of sequential
 * queries, so over a remote database round trip (~100ms from a developer machine) it expires
 * mid-write and the whole mutation surfaces as a generic server error.
 */
export const SERIALIZABLE_TRANSACTION_TIMEOUT_MS = 20_000;

export function isSerializationFailure(error: unknown): boolean {
  // A failure at COMMIT can escape the adapter directly, without a Prisma request wrapper.
  if (error instanceof Error && error.name === "DriverAdapterError") {
    const cause = error.cause as { originalCode?: string; kind?: string } | undefined;
    return cause?.originalCode === "40001" && cause.kind === "TransactionWriteConflict";
  }
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  if (error.code === SERIALIZATION_FAILURE_CODE) return true;
  // A row lock acquired with raw SQL can surface the underlying PostgreSQL serialization error.
  if (error.code !== "P2010") return false;
  const adapter = error.meta?.driverAdapterError as { cause?: { originalCode?: string } } | undefined;
  return error.meta?.code === "40001" || adapter?.cause?.originalCode === "40001";
}

// A unique insert may lose before PostgreSQL reports the corresponding read conflict.
function isRetryableKeyCollision(error: unknown): boolean {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
    error.code !== "P2002" ||
    (error.meta?.modelName !== "Delivery" && error.meta?.modelName !== "StorePaymentAttempt")
  )
    return false;
  const isDelivery = error.meta.modelName === "Delivery";
  const adapter = error.meta.driverAdapterError as
    | { cause?: { constraint?: { index?: string; fields?: string[] } } }
    | undefined;
  const constraint = adapter?.cause?.constraint;
  const target = error.meta.target ?? constraint?.index ?? constraint?.fields;
  if (typeof target === "string") {
    return target === (isDelivery ? "delivery_userId_humanReadableId_key" : "store_payment_attempt_pkey");
  }
  const field = isDelivery ? "humanReadableId" : "key";
  if (!Array.isArray(target) || target.length !== 2) return false;
  const fields = target.map((name) => String(name).replace(/^"|"$/g, ""));
  return fields.includes("userId") && fields.includes(field);
}

export async function runSerializableTransaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(
        async (tx) => {
          const result = await work(tx);
          // A caught SQL error leaves PostgreSQL aborted. COMMIT would silently roll back.
          await tx.$queryRaw`SELECT 1`;
          return result;
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          timeout: SERIALIZABLE_TRANSACTION_TIMEOUT_MS,
        },
      );
    } catch (error) {
      if ((isSerializationFailure(error) || isRetryableKeyCollision(error)) && attempt < MAX_SERIALIZATION_RETRIES) {
        // Sleep only after rollback, outside both transactions and their timeouts.
        const delay = 1 + Math.floor(Math.random() * RETRY_JITTER_MS);
        await new Promise<void>((resolve) => setTimeout(resolve, delay));
        continue;
      }
      throw error;
    }
  }
}

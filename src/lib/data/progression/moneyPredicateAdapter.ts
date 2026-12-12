import type { Prisma, OrderStatus } from "../../../../generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { readProducts, byBatch } from "../orders/productQueries";

/** The ledger keeps its historical entity keys. Each key now identifies an immutable batch. */
export async function batchFacts(
  userId: string,
  where: Prisma.PurchasedProductWhereInput,
  db: Prisma.TransactionClient = prisma,
) {
  const groups = byBatch(await readProducts(userId, where, db));
  return [...groups].map(([id, products]) => {
    const standing = products.filter((p) => !p.cancelledAt);
    const first = standing[0] ?? products[0];
    const status: OrderStatus = !standing.length
      ? "CANCELLED"
      : standing.every((p) => p.status === "COMPLETED")
        ? "COMPLETED"
        : "OPEN";
    const allocations = standing.flatMap((p) => p.allocations);
    return {
      id,
      status,
      store: first.store,
      storeId: first.storeId,
      orderDate: first.purchaseDate,
      settled: standing.length > 0 && standing.every((p) => p.balance === 0),
      complete: standing.length > 0 && standing.every((p) => p.unitPrice !== null && p.productTypeKey !== null),
      migrated: allocations.some((a) => !!a.payment.migratedFromOrderId),
      paymentDays: allocations.map((a) => a.payment.paymentDate),
      items: standing.map((p) => ({
        deliveryState: p.deliveryState,
        deliveryItems: p.delivery ? [{ delivery: p.delivery }] : [],
      })),
    };
  });
}
export async function resolveSettledOrderIds(
  userId: string,
  ids: readonly string[],
  db: Prisma.TransactionClient = prisma,
): Promise<Set<string>> {
  if (!ids.length) return new Set();
  return new Set(
    (await batchFacts(userId, { batchId: { in: [...ids] } }, db)).filter((b) => b.settled).map((b) => b.id),
  );
}
export async function isFullyAllocated(orderId: string, userId: string, db: Prisma.TransactionClient = prisma) {
  return (await resolveSettledOrderIds(userId, [orderId], db)).has(orderId);
}
export async function countOrdersWithCompleteProductRecords(
  userId: string,
  where: Prisma.PurchasedProductWhereInput,
  db: Prisma.TransactionClient = prisma,
) {
  return (await batchFacts(userId, where, db)).filter((b) => b.complete).length;
}

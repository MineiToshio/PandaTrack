import type { Prisma, OrderStatus } from "../../../../generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { readProducts, byBatch } from "../orders/productQueries";
import { STORE_CREDIT_ELIGIBILITY_SELECT } from "./storeCreditEligibility";

/**
 * Only the columns the progression predicates read: whether each product of a batch is standing,
 * delivered, priced, typed and covered. `readProducts` loads the full money projection (every
 * allocation with its payment and that payment's other allocations) and costs about fifteen
 * sequential round trips; these answers need four, and a fraction of the payload.
 */
const coverageSelect = {
  batchId: true,
  cancelledAt: true,
  lineTotal: true,
  unitPrice: true,
  productTypeKey: true,
  store: { select: { id: true, ...STORE_CREDIT_ELIGIBILITY_SELECT } },
  paymentAllocations: { select: { amountMinor: true } },
  allocationSplits: { select: { amountMinor: true } },
  deliveryItems: { where: { delivery: { status: "DELIVERED" } }, select: { deliveryId: true } },
} satisfies Prisma.PurchasedProductSelect;

/**
 * The batch-level booleans of `batchFacts` (`status`, `settled`, `complete`, whether any money is
 * assigned) read through `coverageSelect`, with exactly the same definitions: a batch is
 * `COMPLETED` when every standing product is delivered, `settled` when every standing product's
 * declared money equals its cost (direct allocations plus split shares, as `projectProduct` sums
 * them), `complete` when every standing product has a unit price and a type.
 */
export async function batchCoverage(
  userId: string,
  where: Prisma.PurchasedProductWhereInput,
  db: Prisma.TransactionClient = prisma,
) {
  const rows = await db.purchasedProduct.findMany({ where: { ...where, userId }, select: coverageSelect });
  const groups = new Map<string, typeof rows>();
  for (const row of rows) groups.set(row.batchId, [...(groups.get(row.batchId) ?? []), row]);
  return [...groups].map(([id, products]) => {
    const standing = products.filter((p) => !p.cancelledAt);
    const paid = (p: (typeof rows)[number]) =>
      p.paymentAllocations.reduce((sum, a) => sum + a.amountMinor, 0) +
      p.allocationSplits.reduce((sum, a) => sum + a.amountMinor, 0);
    const status: OrderStatus = !standing.length
      ? "CANCELLED"
      : standing.every((p) => p.deliveryItems.length > 0)
        ? "COMPLETED"
        : "OPEN";
    return {
      id,
      status,
      store: (standing[0] ?? products[0]).store,
      settled: standing.length > 0 && standing.every((p) => p.lineTotal - paid(p) === 0),
      complete: standing.length > 0 && standing.every((p) => p.unitPrice !== null && p.productTypeKey !== null),
      hasAssignedPayment: standing.some((p) => p.paymentAllocations.length + p.allocationSplits.length > 0),
    };
  });
}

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
    (await batchCoverage(userId, { batchId: { in: [...ids] } }, db)).filter((b) => b.settled).map((b) => b.id),
  );
}
export async function isFullyAllocated(orderId: string, userId: string, db: Prisma.TransactionClient = prisma) {
  return (await resolveSettledOrderIds(userId, [orderId], db)).has(orderId);
}

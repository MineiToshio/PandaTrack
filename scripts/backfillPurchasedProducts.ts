import { mkdirSync, writeFileSync } from "node:fs";
import { census, sameFields } from "./productCensus";
import {
  MigrationError,
  prisma,
  project,
  readSource,
  readProjection,
  readTarget,
  reportFailure,
  transactionOptions,
  type Tx,
} from "./productMigration";

const reportPath = "scripts/local/product-review.json";

async function backfill(tx: Tx) {
  const source = await readSource(tx);
  const expected = project(source);
  const previous = await readProjection(tx);
  const byId = new Map(previous.products.map((p) => [p.id, p]));
  const incoming = new Set(expected.products.map((p) => p.id));
  if (previous.products.some((p) => !incoming.has(p.id)))
    throw new MigrationError("Unmatched product. Review before replay");
  const insert = expected.products.filter((p) => !byId.has(p.id));
  const update = expected.products.filter((p) => {
    const existing = byId.get(p.id);
    if (!existing) return false;
    if (existing.userId !== p.userId || existing.batchId !== p.batchId)
      throw new MigrationError("Product origin changed");
    return !sameFields(p, existing);
  });
  const inserted = await tx.purchasedProduct.createMany({ data: insert });
  for (const product of update) {
    await tx.purchasedProduct.update({ where: { id: product.id, userId: product.userId }, data: product });
  }

  // Leave the original payment, amount, order and item untouched for legacy readers.
  const direct = await tx.$executeRaw`
    UPDATE payment_allocation a SET "purchasedProductId" = a."orderItemId"
    FROM "order" o
    WHERE o.id = a."orderId" AND o."userId" = a."userId"
      AND a."purchasedProductId" IS DISTINCT FROM a."orderItemId"
  `;
  const splits = new Map(expected.splits.map((s) => [JSON.stringify([s.allocationId, s.purchasedProductId]), s]));
  const staleSplits = previous.splits.filter((s) => {
    const key = JSON.stringify([s.allocationId, s.purchasedProductId]);
    if (splits.get(key)?.amountMinor !== s.amountMinor) return true;
    splits.delete(key);
    return false;
  });
  const links = new Map(expected.links.map((l) => [JSON.stringify([l.deliveryId, l.purchasedProductId]), l]));
  const staleLinks = previous.links.filter((l) => {
    const key = JSON.stringify([l.deliveryId, l.purchasedProductId]);
    if (links.get(key)?.createdAt.getTime() !== l.createdAt.getTime()) return true;
    links.delete(key);
    return false;
  });
  if (staleSplits.length) await tx.paymentAllocationSplit.deleteMany({ where: { OR: staleSplits } });
  if (staleLinks.length) await tx.deliveryPurchasedProduct.deleteMany({ where: { OR: staleLinks } });
  const splitWrites = await tx.paymentAllocationSplit.createMany({ data: [...splits.values()] });
  const linkWrites = await tx.deliveryPurchasedProduct.createMany({ data: [...links.values()] });

  const result = census(source, expected, await readTarget(tx));
  if (result.differenceCount) throw new MigrationError("Census mismatch " + JSON.stringify(result.differences));
  return {
    review: expected.review,
    changes: {
      inserted: inserted.count,
      updated: update.length,
      direct,
      splits: splitWrites.count,
      links: linkWrites.count,
      staleSplits: staleSplits.length,
      staleLinks: staleLinks.length,
    },
    groups: result.groups,
    differences: result.differenceCount,
  };
}

type Outcome = Awaited<ReturnType<typeof backfill>>;

class DryRun extends Error {
  constructor(readonly outcome: Outcome) {
    super("Dry run");
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const apply = args.length === 1 && args[0] === "--apply";
  if ((args.length && !apply) || process.env.NODE_ENV === "production" || process.env.VERCEL_ENV === "production") {
    throw new MigrationError("Development only. Use no arguments for rehearsal or --apply to persist");
  }
  const outcome = await prisma
    .$transaction(async (tx) => {
      const result = await backfill(tx);
      if (!apply) throw new DryRun(result);
      return result;
    }, transactionOptions)
    .catch((error: unknown): Outcome => {
      if (error instanceof DryRun) return error.outcome;
      throw error;
    });
  mkdirSync("scripts/local", { recursive: true });
  writeFileSync(reportPath, JSON.stringify(outcome.review, null, 2) + "\n", { mode: 0o600 });
  console.log(JSON.stringify({ apply, reportPath, ...outcome }));
}

main()
  .catch(reportFailure)
  .finally(() => prisma.$disconnect());

# Product storage and release procedure

Release A (`20261222153756_flatten_product_allocations`) is deployed on staging and production. Products, prices, notes, payment dates and parcel links are authoritative. Never replay the product import or reconstruct payments from old headers. Existing backups are the historical archive. The optional historical points operation is independent of deployment.

## Release B

The build runs migrations before promoting the application. Pushing the migration can therefore remove storage while A is still serving traffic. Obtain owner approval before pushing. Rehearse and stage before production. Use [ADR 0044](../design/decisions/0044-direct-product-allocations.md) for the compatibility boundary.

1. Verify the target, successful migration checksums through A, rollback history and schema diff. Check dependent views, triggers, indexes, policies, permissions and external consumers. Retire pre-A binaries, previews, jobs and stale undo requests. Pause writes and drain requests, scheduled dispatch and pooled connections for the enum change.
2. Take and verify a restricted backup of the current target. Restore to a new isolated database. Record counts of every retired table and populated outgoing column. Review all exceptions before deploying. Historical rows can legitimately differ from current purchases. Never use an earlier dump as a live equality gate.
3. Rehearse the entire migration chain from empty and B on the restore. For a pre-A backup, run through A first. Run ordinary writes with A on a separate copy. Capture sorted UTC comparisons for each payment, product, batch and store/currency, pending balances, losses, credit, FX, delivery links, receipts, ledger and medals. Compare readers and capture A client SQL before and after B. Exercise the rollback path on another copy.
4. Apply `20261222164112_retire_legacy_storage` through Prisma migrate deploy. Prisma submits the file as one PostgreSQL query. Executing statements individually breaks atomicity and releases locks. The guards require direct positive allocations, matching historical provenance, valid active links and empty unsupported storage. A cancelled parcel can reference products subsequently moved or cancelled. Investigate any refusal on a clone. Never bypass a guard by clearing data.
5. Check migration status, zero Prisma schema drift, the positive amount constraint, enum labels and all captured vectors. Verify A during the switch, then promote B and verify the same readers. On isolated copies test receipts, undo, payments, credit, image retries and notification deduplication. Recycle connections, invalidate stale clients and resume writes after verification.

## Restoring Neon dumps to vanilla PostgreSQL

Neon dumps can include column attribute versions that vanilla PostgreSQL rejects. Render the dump as SQL and filter only the standalone `SET (pg_attver=...)` statements. Keep the original backup unchanged. Use a clean local target with an explicitly overridden `DATABASE_URL`. Check the host, port, database name and ownership of the new database before restoring. Keep credentials out of logs.

```bash
set -euo pipefail
pg_restore --no-owner --no-privileges --file=- "$dump" |
  sed -E '/^ALTER TABLE ONLY public\..* ALTER COLUMN .* SET \(pg_attver=[0-9]+\);$/d' |
  psql -X --single-transaction --set=ON_ERROR_STOP=1 --dbname="$DATABASE_URL"
```

Discard a failed restore and investigate any other errors. Verify the migration history, row counts and catalog before using the copy.

## Recovery

If migration fails, keep the freeze. PostgreSQL can roll back every application change while Prisma records P3018 and blocks later deploys with P3009. Compare schema and data with the verified pre-window state before resolving the failed migration as rolled back and retrying. Never edit an applied migration.

If the build fails after B commits, keep A serving and fix forward. A is the oldest compatible binary. Rolling back application code cannot restore retired storage. Before any intervening writes, a verified pre-window restore with its matching binary is an alternative. After writes resume, freeze again and reconcile intervening changes on a clone before switching. Never overwrite newer collector activity with a historical dump.

# Product model cutover

Run from the approved checkout with dependencies installed, including `tsx`. Rehearse on a
restored copy first. Test manual and photo intake, retries, payments, receipt, reopening,
cancellation, dashboard, reminders and progression in isolation. Reopening must reverse only
the delivery’s settlement payments and preserve previously consumed credit. [ADR 0043](../design/decisions/0043-product-centric-model-retire-order.md)
defines the transitional schema. **Hold automatic promotion.** The deploy build applies migrations
without running the backfill. Orders would show an empty projection.

## Connection checks

Both the backfill and census validate `DATABASE_URL` before opening a connection, including
dry runs. Without `--allow-production` they accept only `localhost`, `127.0.0.1` or IPv6
loopback (`[::1]` in a URL). If either `NODE_ENV` or `VERCEL_ENV` is `production`, even a local
rehearsal needs the flag. Every other host requires the flag regardless of environment.

With the flag, supply `CONFIRM_PRODUCTION_DB_HOST` in the invoking process, even on loopback.
The hostname must match exactly, ignoring case. Omit the port, scheme and path. A missing or
invalid PostgreSQL URL or a `host` query override stops the command. The scripts can load
`DATABASE_URL` from `.env`, but discard confirmation supplied by that file. Never save the
confirmation in an environment file or preload one into the shell. Use a dedicated shell
for the cutover and close it afterwards.

## Freeze and expand

Pause traffic, writers and scheduled jobs including notification dispatch. Drain in-flight requests.
Inject the direct production `DATABASE_URL` and matching libpq settings privately. Set
`CONFIRM_PRODUCTION_DB_HOST` independently from the approved endpoint, without scheme or port.
Verify the database name and host. Keep backups and reports private.

```bash
set -eu
umask 077
export NODE_ENV=production
export CONFIRM_PRODUCTION_DB_HOST='<verified-direct-hostname>'
: "${DATABASE_URL:?missing direct database URL}" "${PGHOST:?}" "${PGDATABASE:?}" "${PRIVATE_DIR:?}"
node -e '
  const u = new URL(process.env.DATABASE_URL)
  const host = u.hostname.toLowerCase()
  if (host !== process.env.PGHOST.toLowerCase() ||
      host !== process.env.CONFIRM_PRODUCTION_DB_HOST.toLowerCase() ||
      u.searchParams.has("host") ||
      decodeURIComponent(u.pathname.slice(1)) !== process.env.PGDATABASE) process.exit(1)
'
psql -X -w -v ON_ERROR_STOP=1 -c 'SELECT current_database(), inet_server_addr(), inet_server_port()'
pg_dump -w -Fc --no-owner --no-privileges -f "$PRIVATE_DIR/frozen.dump"
npx prisma generate
npx prisma migrate status || { migration_status=$?; test "$migration_status" = 1; }
```

Stop and inspect status. Exit 1 is expected only for reviewed pending migrations
`20261212055002_add_purchased_products` and `20261212061000_allow_product_only_allocations`.
Verify a full restore in isolation and save baseline counts, per-order balances, cash, allocations,
marks and delivery links. Continue only with a matching frozen source. Skip deploy if already current.

```bash
npx prisma migrate deploy
npx prisma migrate status
npx tsx scripts/backfillPurchasedProducts.ts --allow-production
cp scripts/local/product-review.json "$PRIVATE_DIR/dry-run.json"
```

## Review and switch

The default dry run writes inside a serializable transaction and rolls back. Stop on any failure
or difference. Review identifiers are 12-character SHA-256 prefixes. Match every `manualMarks`
timestamp to its untouched legacy item.
Only fully delivered, completed orders with zero balance qualify. Marks create no cash or allocation.
Review `pendingMissingPrices` for null unit prices and estimated lines. A single line must carry the
exact order total. Reconcile every pending price, payment and remainder. Inspect mixed or zero prices,
shared allocations outside the inferred July 19 to 21, 2026 UTC import, and early arrival windows.

```bash
npx tsx scripts/backfillPurchasedProducts.ts --allow-production --apply
cp scripts/local/product-review.json "$PRIVATE_DIR/apply.json"
npx tsx scripts/censusPurchasedProducts.ts --allow-production
npx tsx scripts/backfillPurchasedProducts.ts --allow-production --apply
cp scripts/local/product-review.json "$PRIVATE_DIR/replay.json"
npx tsx scripts/censusPurchasedProducts.ts --allow-production
```

Require zero replay changes and zero census differences by collector, store and currency. Verify
the frozen baseline against products, direct and split destinations, receipts and the Orders reader.
Deploy the same revision with promotion held. Check counts and balances before switching all readers
and writers together. Resume jobs after smoke checks. Keep the archive and legacy tables intact.

On failure keep writes frozen. Report output can fail after commit, so inspect database state first.
Before any product write, verify legacy parity before resuming the old app. Repeat reconciliation
after any legacy writes. After product writes begin, preserve and reconcile them before recovery.
Never replay or run the legacy parity census against a live product ledger.

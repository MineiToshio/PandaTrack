#!/bin/bash
# Runs the Playwright suite against the disposable local `pandatrack_e2e` database.
#
# WHY: the dev database (`pandatrack_dev`) holds the collector's real imported history. The suite
# writes to whatever database its server and helpers point at, so it must never run against it.
# This script rebuilds `pandatrack_e2e` as a fresh copy of `pandatrack_dev` (same migrations, same
# accounts and catalogs the specs rely on), applies any pending migration, and starts Playwright
# with `DATABASE_URL` pointed at the copy. Playwright's own server, the baseline guard and every
# cleanup helper inherit that variable (`dotenv` never overrides an exported value).
#
# A fresh server is guaranteed by refusing to start when the Playwright port is already taken:
# outside CI `reuseExistingServer` would otherwise attach to the running dev server, which reads
# `pandatrack_dev`. Stop the dev server first; `next dev` also holds `.next/dev/lock`.
#
# Usage: npm run test:e2e:local [-- <playwright args>]
# See docs/development/local-database.md.
set -euo pipefail

cd "$(dirname "$0")/.."

PG_BIN="${PG_BIN:-$(brew --prefix postgresql@17 2>/dev/null)/bin}"
PORT="${PLAYWRIGHT_PORT:-7100}"
E2E_DB_NAME="pandatrack_e2e"
DEV_DB_NAME="pandatrack_dev"

# Same precedence as Next.js: exported value, then .env.local, then .env.
read_dev_url() {
  node -e '
    const dotenv = require("dotenv");
    dotenv.config({ path: ".env.local", quiet: true });
    dotenv.config({ path: ".env", quiet: true });
    process.stdout.write(process.env.DATABASE_URL ?? "");
  '
}

# Prints the target URL with the database name swapped, or fails unless the source is the local
# cluster's dev database. Never prints the source URL itself.
derive_url() {
  node -e '
    const [source, expectedDb, targetDb] = process.argv.slice(1);
    let url;
    try { url = new URL(source); } catch { console.error("DATABASE_URL is not a valid URL"); process.exit(1); }
    const localHosts = new Set(["127.0.0.1", "localhost", "[::1]"]);
    if (!localHosts.has(url.hostname) || url.pathname !== `/${expectedDb}`) {
      console.error(`Refusing: DATABASE_URL must point at the local ${expectedDb} database.`);
      process.exit(1);
    }
    url.pathname = `/${targetDb}`;
    process.stdout.write(url.toString());
  ' "$1" "$2" "$3"
}

DEV_URL="$(read_dev_url)"
E2E_URL="$(derive_url "$DEV_URL" "$DEV_DB_NAME" "$E2E_DB_NAME")"
ADMIN_URL="$(derive_url "$DEV_URL" "$DEV_DB_NAME" "postgres")"

if lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "Port $PORT is in use. Stop the dev server first so Playwright starts a fresh one on $E2E_DB_NAME." >&2
  exit 1
fi

echo "[e2e-local] rebuilding $E2E_DB_NAME from $DEV_DB_NAME"
"$PG_BIN/psql" "$ADMIN_URL" -X -q -v ON_ERROR_STOP=1 \
  -c "DROP DATABASE IF EXISTS $E2E_DB_NAME WITH (FORCE)" \
  -c "CREATE DATABASE $E2E_DB_NAME"
"$PG_BIN/pg_dump" -Fc "$DEV_URL" | "$PG_BIN/pg_restore" --no-owner --no-acl --single-transaction --exit-on-error -d "$E2E_URL"
DATABASE_URL="$E2E_URL" npx prisma migrate deploy >/dev/null

echo "[e2e-local] running Playwright on port $PORT against $E2E_DB_NAME"
export DATABASE_URL="$E2E_URL"
export PLAYWRIGHT_PORT="$PORT"
exec npx playwright test "$@"

# Local development database

Daily development runs against a **local PostgreSQL 17 cluster**, not Neon. Vercel environments
(preview, staging, production) keep their Neon databases; nothing here changes them.

**Why (2026-12-17):** the Neon dev branch shared the project's monthly network-transfer quota with
production. Every dev-server query, script and E2E run spent transfer that production needs, and the
quota was nearly exhausted. A local cluster costs no transfer, has no cold start and makes E2E runs
disposable.

The dev data is the collector's **real history** (imported from Notion, then edited in the app). It
was copied from the Neon dev branch once, verified table by table, and the Neon dev branch was left
untouched as a fallback (see [Revert to Neon](#revert-to-neon)).

## Topology

| Item             | Value                                                                                   |
| ---------------- | --------------------------------------------------------------------------------------- |
| Server           | Homebrew `postgresql@17` (`$(brew --prefix postgresql@17)/bin`)                         |
| Listen address   | `127.0.0.1:5542` only (TCP; Unix sockets disabled). Never exposed to the LAN.           |
| Data directory   | `~/.local/share/pandatrack-pg` (mode `0700`)                                            |
| Server log       | `~/.local/share/pandatrack-pg.log`                                                      |
| Auto-start       | User LaunchAgent `com.pandatrack.postgres` (`~/Library/LaunchAgents/`), starts at login |
| Locale           | `UTF8`, builtin provider `C.UTF-8` (same as Neon, so text ordering matches)             |
| Cluster admin    | your macOS user (superuser, password auth)                                              |
| App role         | `pandatrack`: `LOGIN CREATEDB`, not superuser. Owns the databases below.                |
| `pandatrack_dev` | The real history. What `DATABASE_URL` in `.env` points at.                              |
| `pandatrack_e2e` | Disposable copy of `pandatrack_dev`, rebuilt on every `npm run test:e2e:local`.         |

Passwords live in `~/.pgpass` (mode `0600`), so `psql -h 127.0.0.1 -p 5542 -U pandatrack -d
pandatrack_dev` needs no password prompt. The app reads its connection string from `.env`:

```
DATABASE_URL=postgresql://pandatrack:<password>@127.0.0.1:5542/pandatrack_dev
```

No `sslmode` or Neon parameters. Do not set `DATABASE_URL` in `.env.local` or in the shell: both
win over `.env` and would silently send the app somewhere else. Keep `.env` and `.env.local` at mode
`0600`.

Only one checkout should run against `pandatrack_dev` at a time, and only one whose migrations
match the database. A checkout on an older branch can lack migrations the database already has.

## Start, stop, status

The LaunchAgent starts the server at login and restarts it if it crashes (`KeepAlive` on unsuccessful
exit only, so a clean stop stays stopped).

```bash
# Status
pg_isready -h 127.0.0.1 -p 5542
launchctl print gui/$(id -u)/com.pandatrack.postgres | grep -E 'state|pid'

# Stop (until the next login or the next start)
launchctl bootout gui/$(id -u)/com.pandatrack.postgres

# Start
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.pandatrack.postgres.plist

# Restart a running server
launchctl kickstart -k gui/$(id -u)/com.pandatrack.postgres
```

To stop it from starting at login, boot it out and move the plist out of `~/Library/LaunchAgents/`.
Do not use `pg_ctl start` while the LaunchAgent is loaded: launchd already owns the process. Without
the LaunchAgent, `pg_ctl -D ~/.local/share/pandatrack-pg -l ~/.local/share/pandatrack-pg.log start`
works too.

The plist sets `LC_ALL=C` in its environment. Without it, launchd starts `postgres` with no locale
and the server aborts with `postmaster became multithreaded during startup`.

## Set up on a new machine

```bash
PG17="$(brew --prefix postgresql@17)/bin"
PT_PG="$HOME/.local/share/pandatrack-pg"
umask 077
"$PG17/initdb" -D "$PT_PG" -U "$USER" -A scram-sha-256 -W -E UTF8 \
  --locale-provider=builtin --builtin-locale=C.UTF-8 --locale=C.UTF-8
cat >> "$PT_PG/postgresql.conf" <<'CONF'
listen_addresses = '127.0.0.1'
port = 5542
unix_socket_directories = ''
timezone = 'UTC'
log_timezone = 'UTC'
CONF
```

Then create the LaunchAgent plist (label `com.pandatrack.postgres`, `ProgramArguments` =
`<brew prefix>/opt/postgresql@17/bin/postgres -D <data dir>`, `RunAtLoad`, `KeepAlive` with
`SuccessfulExit = false`, `EnvironmentVariables` `LC_ALL=C`, stdout and stderr to the log file),
bootstrap it, add both passwords to `~/.pgpass`, and create the role and database:

```sql
CREATE ROLE pandatrack LOGIN CREATEDB NOSUPERUSER NOCREATEROLE PASSWORD '<password>';
CREATE DATABASE pandatrack_dev OWNER pandatrack;
```

Load data by restoring a backup (below), or start empty with `npm run db-migrate-deploy` followed by
`npm run db-seed` (catalogs) and `npm run db-seed-dev` (a synthetic collector dataset).

## Migrations

`npm run db-migrate -- --name <name>` works unchanged. The `pandatrack` role has `CREATEDB`, so
`prisma migrate dev` creates and drops its temporary shadow database by itself.
`SHADOW_DATABASE_URL` (read by `prisma.config.ts`) is optional and only needed against a server
where the role cannot create databases. Never run `migrate reset` or `db-reset` against
`pandatrack_dev`: it holds real data.

Vercel deployments still run `prisma migrate deploy` against their own Neon databases during
`npm run build`. A migration created locally reaches them only through a deploy.

## E2E runs

```bash
npm run test:e2e:local                       # full suite
npm run test:e2e:local -- e2e/orders.spec.ts # one spec
```

`scripts/e2e-local.sh` drops and rebuilds `pandatrack_e2e` as a copy of `pandatrack_dev`, applies
pending migrations, refuses to start when the Playwright port is already taken (so Playwright always
spawns a fresh server instead of reusing the dev server, which reads `pandatrack_dev`), and runs
Playwright with `DATABASE_URL` pointed at the copy. Stop the dev server first: `next dev` also holds
`.next/dev/lock`, so two instances cannot share one checkout.

A plain `npm run test:e2e` still targets whatever `DATABASE_URL` resolves to, which is
`pandatrack_dev`. The baseline guard in `e2e/_helpers/dataGuard.ts` keeps catching damage there, but
the copy is the supported path.

The [critical E2E workflow](testing.md#disposable-postgresql-in-ci) uses its own PostgreSQL 17
service. It starts from an empty schema, applies migrations, and seeds synthetic fixtures for
each job.

## Backups and restore

Backups live outside the repository and outside the cluster's data directory. Take one before any
risky operation:

```bash
umask 077
pg_dump -Fc -h 127.0.0.1 -p 5542 -U pandatrack -d pandatrack_dev -f "<backups>/dev-local-$(date +%Y%m%d-%H%M).dump"
shasum -a 256 "<backups>/dev-local-<stamp>.dump" > "<backups>/dev-local-<stamp>.dump.sha256"
```

Restore into an empty database, in one transaction, without Neon's owners or grants:

```bash
dropdb -h 127.0.0.1 -p 5542 -U pandatrack --force pandatrack_dev   # only with a verified backup
createdb -h 127.0.0.1 -p 5542 -U pandatrack pandatrack_dev
pg_restore -h 127.0.0.1 -p 5542 -U pandatrack -d pandatrack_dev \
  --single-transaction --no-owner --no-acl --exit-on-error "<backups>/<file>.dump"
```

A dump taken **from Neon** needs two adjustments, both found during the cutover:

1. Skip the `SCHEMA - public` and `COMMENT - SCHEMA public` entries (`pg_restore -l` into a list
   file, delete those two lines, restore with `-L <list>`): the empty database already has `public`,
   and the single transaction aborts on `schema "public" already exists`.
2. Remove Neon's internal column option `ALTER TABLE ONLY ... ALTER COLUMN ... SET (pg_attver=N);`.
   Stock PostgreSQL rejects it (`unrecognized parameter "pg_attver"`). Render the dump to SQL with
   `pg_restore -L <list> --no-owner --no-acl -f restore.sql`, drop those lines, and load it with
   `psql --single-transaction -v ON_ERROR_STOP=1 -f`.

After any restore, compare row counts and money totals per currency with the source and run
`npx prisma migrate status`. For a frozen legacy rehearsal, follow the
[product model cutover](product-model-cutover.md) through both censuses. A local non-production
run can omit the production flag and host confirmation. The census compares historical orders
to the populated projection. Never replay the backfill over subsequent product writes.

## Revert to Neon

The Neon dev branch still holds the data as of the cutover, and nothing has written to it since.
Everything written locally after the cutover exists only here. To go back:

1. Stop the dev server. Take a local backup (above).
2. Reconcile: bring the local writes made since the cutover into Neon dev, or accept losing them.
   Restoring a full local dump into Neon replaces its data and spends transfer roughly the size of
   the uncompressed data.
3. In `.env`, comment the local `DATABASE_URL` and uncomment the labelled Neon dev line.
4. Restart the dev server and confirm `npx prisma migrate status` reports the Neon host.

The local cluster can stay installed; stop it (above) if it is not used.

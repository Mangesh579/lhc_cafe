#!/usr/bin/env bash
# DEMO_MODE (owner, 2026-12-15; docs/ird/demo-setup.md): rebuild the demo database sulimhadesk_demo from nothing and seed it.
# It drops ONLY the database named exactly sulimhadesk_demo (the name is written here, never taken from a variable), and
# refuses to start unless the demo env file says DEMO_MODE=true and its DATABASE_URL names sulimhadesk_demo.
# Steps: stop the demo API, drop and create the database, create the tables (drizzle push of lib/db), run every numbered
# migration in order, start the demo API, wait for it, then run scripts/demo/seed.ts against it.
#
# Usage (on the server, from the repository folder):
#   DEMO_ENV=/mnt/e/sulimhadesk_demo/.env DEMO_ADMIN_PASSWORD='...' bash scripts/demo/reset.sh
# Optional: DEMO_IRD_PASSWORD (Build 5: the demo ird_officer login's password, at least 8 characters; else a random one). PSQL (how to reach PostgreSQL as its superuser; default "sudo -u postgres psql"), PM2_NAME (default
# sulimhadesk-demo-api; set PM2_NAME=none when the API is started by hand), DEMO_API (default http://localhost:$PORT/api).
# Build 4 (docs/ird/db-role.md): when the demo's DATABASE_URL uses the app role sulimhadesk_app, the tables must still be
# built and owned by postgres: set DEMO_OWNER_URL (in the shell, never in the env file) to the postgres URL of
# sulimhadesk_demo. The schema, the migrations and the seed's two migration re-runs use it, then db/roles/app_role.sql
# gives the app role its grants (the password is not touched). The API and the seed's own rows use the app role.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
ENVF="${DEMO_ENV:?Set DEMO_ENV to the env file of the demo API}"
[ -f "$ENVF" ] || { echo "REFUSED: $ENVF not found"; exit 2; }
val() { grep -E "^$1=" "$ENVF" | tail -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//"; }
URL="$(val DATABASE_URL)"; MODE="$(val DEMO_MODE)"; PORT="$(val PORT)"
[ "$MODE" = "true" ] || { echo "REFUSED: $ENVF does not say DEMO_MODE=true"; exit 2; }
urlpart() { node -e 'const u = new URL(process.argv[1]); process.stdout.write(process.argv[2] === "db" ? decodeURIComponent(u.pathname.slice(1)) : (decodeURIComponent(u.username) || "postgres"))' "$URL" "$1"; }
DBNAME="$(urlpart db)"; DBUSER="$(urlpart user)"
[ "$DBNAME" = "sulimhadesk_demo" ] || { echo "REFUSED: DATABASE_URL in $ENVF names '$DBNAME', not sulimhadesk_demo"; exit 2; }
OWNER_URL="$URL"
if [ "$DBUSER" = "sulimhadesk_app" ]; then
  OWNER_URL="${DEMO_OWNER_URL:-}"
  [ -n "$OWNER_URL" ] || { echo "REFUSED: the demo's DATABASE_URL uses sulimhadesk_app; set DEMO_OWNER_URL to postgres's URL of sulimhadesk_demo (see docs/ird/db-role.md)"; exit 2; }
  ONAME="$(node -e 'process.stdout.write(decodeURIComponent(new URL(process.argv[1]).pathname.slice(1)))' "$OWNER_URL")"
  DBUSER="$(node -e 'process.stdout.write(decodeURIComponent(new URL(process.argv[1]).username) || "postgres")' "$OWNER_URL")"
  [ "$ONAME" = "sulimhadesk_demo" ] || { echo "REFUSED: DEMO_OWNER_URL names '$ONAME', not sulimhadesk_demo"; exit 2; }
  [ "$DBUSER" != "sulimhadesk_app" ] || { echo "REFUSED: DEMO_OWNER_URL must be the owner (postgres), not the app role"; exit 2; }
fi
: "${DEMO_ADMIN_PASSWORD:?Set DEMO_ADMIN_PASSWORD (the password of the demo admin, at least 8 characters)}"
PSQL="${PSQL:-sudo -u postgres psql}"
PM2_NAME="${PM2_NAME:-sulimhadesk-demo-api}"
# Build 3 A1: cafe-nexus-api is production's API; this script stops, deletes and restarts the process it names, so it never names that one
[ "$PM2_NAME" != "cafe-nexus-api" ] || { echo "REFUSED: PM2_NAME=cafe-nexus-api is production's API process; reset.sh would stop and replace it. Use the demo's own name (default sulimhadesk-demo-api) or none."; exit 2; }
API="${DEMO_API:-http://localhost:${PORT:-3100}/api}"
say() { echo "[$(date -Is)] $*"; }

[ "$PM2_NAME" = "none" ] || pm2 stop "$PM2_NAME" > /dev/null 2>&1 || true
say "dropping and creating sulimhadesk_demo (owner $DBUSER)"
$PSQL -X -v ON_ERROR_STOP=1 -d postgres -c "DROP DATABASE IF EXISTS sulimhadesk_demo WITH (FORCE)"
$PSQL -X -v ON_ERROR_STOP=1 -d postgres -c "CREATE DATABASE sulimhadesk_demo OWNER \"$DBUSER\""
# the app stores UTC in "timestamp without time zone" columns, as production's server (Etc/UTC) does
$PSQL -X -v ON_ERROR_STOP=1 -d postgres -c "ALTER DATABASE sulimhadesk_demo SET timezone TO 'UTC'"

say "tables (drizzle push)"
(cd "$ROOT/lib/db" && DATABASE_URL="$OWNER_URL" pnpm run push-force > /dev/null)
say "migrations"
for f in "$ROOT"/db/migrations/[0-9][0-9][0-9]_*.sql; do
  PGOPTIONS="-c client_min_messages=warning" psql "$OWNER_URL" -X -q -v ON_ERROR_STOP=1 < "$f" > /dev/null || { echo "FAILED: $(basename "$f")"; exit 1; }
done
say "$(ls "$ROOT"/db/migrations/[0-9][0-9][0-9]_*.sql | wc -l) migrations run"
if [ "$OWNER_URL" != "$URL" ]; then
  say "grants for sulimhadesk_app (db/roles/app_role.sql, the password untouched)"
  $PSQL -X -q -v ON_ERROR_STOP=1 -d sulimhadesk_demo < "$ROOT/db/roles/app_role.sql" > /dev/null || { echo "FAILED: db/roles/app_role.sql"; exit 1; }
fi

# a clean start (Build 2): `pm2 restart --update-env` keeps variables that were removed from the env file, so the process is
# deleted and started again from an environment that holds only the demo's env file (plus PATH and HOME for pm2 itself)
if [ "$PM2_NAME" != "none" ]; then
  pm2 delete "$PM2_NAME" > /dev/null 2>&1 || true
  env -i PATH="$PATH" HOME="$HOME" bash -c 'set -a; . "$1"; set +a; cd "$2/artifacts/api-server" && exec pm2 start dist/index.mjs --name "$3" --node-args="--enable-source-maps"' _ "$ENVF" "$ROOT" "$PM2_NAME" > /dev/null
  pm2 save > /dev/null
fi
for i in $(seq 1 60); do
  if curl -fsS "$API/healthz" 2>/dev/null | grep -q '"demo":true'; then break; fi
  [ "$i" = 60 ] && { echo "FAILED: the demo API at $API did not answer as a demo"; exit 1; }
  sleep 1
done
say "seeding through the demo API at $API"
SEED_OWNER_URL="$( [ "$OWNER_URL" != "$URL" ] && echo "$OWNER_URL" )" DATABASE_URL="$URL" DEMO_API="$API" DEMO_ADMIN_PASSWORD="$DEMO_ADMIN_PASSWORD" DEMO_IRD_PASSWORD="${DEMO_IRD_PASSWORD:-}" pnpm --dir "$ROOT/scripts" exec tsx demo/seed.ts
say "done: sign in as demo_admin with DEMO_ADMIN_PASSWORD"

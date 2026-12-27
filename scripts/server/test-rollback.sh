#!/usr/bin/env bash
# Shell test of rollback.sh and deploy.sh's deploy record (security-speed-audit) in a throwaway git repo with fake pnpm, pm2
# and curl: no server, no database, no network. Run it anywhere with bash and git:   bash scripts/server/test-rollback.sh
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
FAILS=0
ok()   { echo "ok   $1"; }
bad()  { echo "FAIL $1"; FAILS=$((FAILS + 1)); }
check() { if eval "$2"; then ok "$1"; else bad "$1"; fi; }
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com

# fakes: they log what they were asked (with the commit checked out), curl fails while $T/HEALTH_FAIL exists
mkdir -p "$T/bin"
cat > "$T/bin/pnpm" <<EOF
#!/usr/bin/env bash
echo "pnpm \$* @ \$(git rev-parse --short HEAD) in \$(basename "\$PWD")" >> "$T/calls.log"
EOF
cat > "$T/bin/pm2" <<EOF
#!/usr/bin/env bash
echo "pm2 \$*" >> "$T/calls.log"
EOF
cat > "$T/bin/curl" <<EOF
#!/usr/bin/env bash
[ -f "$T/HEALTH_FAIL" ] && exit 22
echo '{"status":"ok"}'
EOF
for f in psql pg_dump pg_restore; do printf '#!/usr/bin/env bash\necho "%s $*" >> "%s/db.log"\n' "$f" "$T" > "$T/bin/$f"; done
chmod +x "$T/bin/"*
export PATH="$T/bin:$PATH" HEALTH_WAIT=0 HEALTH_TRIES=2 PM2_NAME=cafe-nexus-api

# origin with main at v1, the server's clone, then v2 (with a migration) pushed to origin
git init -q -b main "$T/work" && cd "$T/work"
mkdir -p artifacts/api-server db/migrations scripts/server
cp "$HERE/rollback.sh" scripts/server/ && cp "$HERE/../../deploy.sh" deploy.sh
echo api > artifacts/api-server/package.json; echo v1 > version.txt; git add -A; git commit -qm v1; V1="$(git rev-parse HEAD)"
git clone -q --bare "$T/work" "$T/origin.git"; git remote add origin "$T/origin.git"; git fetch -q origin; git branch -q -u origin/main
git clone -q "$T/origin.git" "$T/app"
echo v2 > version.txt; echo "ALTER TABLE x ADD COLUMN IF NOT EXISTS y int;" > db/migrations/079_new.sql; git add -A; git commit -qm v2; V2="$(git rev-parse HEAD)"; git push -q origin main
export APP_DIR="$T/app"
R() { bash "$T/app/scripts/server/rollback.sh" "$@"; }
head_is() { [ "$(git -C "$T/app" rev-parse HEAD)" = "$1" ]; }

# 1. nothing deployed yet: the clone has no reflog entry before HEAD, so it says so and changes nothing
OUT="$(R --yes 2>&1)"; RC=$?
check "no previous commit: refused (exit 1)" '[ $RC -eq 1 ] && echo "$OUT" | grep -q "No previous commit"'

# 2. deploy v1 -> v2 records v1
OUT="$(bash "$T/app/deploy.sh" 2>&1)"; RC=$?
check "deploy: exit 0, at v2" '[ $RC -eq 0 ] && head_is "$V2"'
check "deploy: wrote the commit that ran before" '[ "$(cat "$T/app/.git/cafe-deploy-previous")" = "$V1" ]'

# 3. no answer to the question: nothing changes
: > "$T/calls.log"
OUT="$(R < /dev/null 2>&1)"; RC=$?
check "asked, no answer: exit 0, still v2, nothing run" '[ $RC -eq 0 ] && head_is "$V2" && [ ! -s "$T/calls.log" ] && echo "$OUT" | grep -q "Nothing changed"'
check "it lists the migration the rollback does not undo" 'echo "$OUT" | grep -q "db/migrations/079_new.sql"'

# 4. the rollback: v1 checked out, installed, built there, restarted, healthy
OUT="$(R --yes 2>&1)"; RC=$?
check "rollback: exit 0, at v1" '[ $RC -eq 0 ] && head_is "$V1" && echo "$OUT" | grep -q "Rolled back to"'
check "rollback: install, build in api-server at v1, then pm2 restart" '[ "$(cat "$T/calls.log")" = "$(printf "pnpm install --frozen-lockfile @ %s in app\npnpm build @ %s in api-server\npm2 restart cafe-nexus-api" "${V1:0:7}" "${V1:0:7}")" ]'
check "rollback: remembers where it came from" '[ "$(cat "$T/app/.git/cafe-rolled-back-from")" = "$V2" ]'

# 5. again: already there
: > "$T/calls.log"
OUT="$(R --yes 2>&1)"; RC=$?
check "second rollback: already there, nothing run" '[ $RC -eq 0 ] && echo "$OUT" | grep -q "Already at" && [ ! -s "$T/calls.log" ]'

# 6. deploy after a rollback returns to main and records v1 as the one before
OUT="$(bash "$T/app/deploy.sh" 2>&1)"; RC=$?
check "deploy after rollback: back on main at v2" '[ $RC -eq 0 ] && head_is "$V2" && [ "$(git -C "$T/app" symbolic-ref --short HEAD)" = main ] && echo "$OUT" | grep -q "returning to main"'
check "deploy after rollback: previous is v1" '[ "$(cat "$T/app/.git/cafe-deploy-previous")" = "$V1" ]'

# 7. a failed health check after the rollback: exit 1 with the way back
touch "$T/HEALTH_FAIL"
OUT="$(R --yes 2>&1)"; RC=$?; rm -f "$T/HEALTH_FAIL"
check "unhealthy: exit 1 and says how to return" '[ $RC -eq 1 ] && echo "$OUT" | grep -q "did not answer" && echo "$OUT" | grep -q "git checkout main && bash deploy.sh"'
bash "$T/app/deploy.sh" > /dev/null 2>&1

# 8. files changed by hand on the server: refused before anything changes
echo hand-edit >> "$T/app/version.txt"; : > "$T/calls.log"
OUT="$(R --yes 2>&1)"; RC=$?
check "changed files: refused, still v2, nothing run" '[ $RC -eq 1 ] && head_is "$V2" && [ ! -s "$T/calls.log" ] && echo "$OUT" | grep -q "changed by hand"'
git -C "$T/app" checkout -q -- version.txt

# 9. a named commit that does not exist
OUT="$(R --yes not-a-commit 2>&1)"; RC=$?
check "unknown commit: refused" '[ $RC -eq 1 ] && head_is "$V2"'

# 10. a build that fails: stops with the way back, no restart
cat > "$T/bin/pnpm" <<EOF
#!/usr/bin/env bash
echo "pnpm \$*" >> "$T/calls.log"; [ "\$1" = build ] && exit 1; exit 0
EOF
: > "$T/calls.log"
OUT="$(R --yes 2>&1)"; RC=$?
check "failed build: exit non-zero, no pm2 restart, says how to return" '[ $RC -ne 0 ] && ! grep -q pm2 "$T/calls.log" && echo "$OUT" | grep -q "stopped at: building the API"'

# 11. never the database
check "no database command was ever run" '[ ! -f "$T/db.log" ]'
check "rollback.sh has no database command" '! grep -v "^ *#" "$HERE/rollback.sh" | grep -E -q "psql|pg_dump|pg_restore|DATABASE_URL"'

echo; [ $FAILS -eq 0 ] && echo "all rollback tests passed" || { echo "$FAILS failed"; exit 1; }

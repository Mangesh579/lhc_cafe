#!/usr/bin/env bash
# Shell test of backup-requests.sh (Build 3 Part C) with a fake backups.sh: no database, no rclone, no cron. Run it anywhere
# with bash and node:   bash scripts/server/test-backup-requests.sh
# It also checks that the real backups.sh refuses a bad FY_LABEL before it reads or writes anything.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
FAILS=0
ok()   { echo "ok   $1"; }
bad()  { echo "FAIL $1"; FAILS=$((FAILS + 1)); }
check() { if eval "$2"; then ok "$1"; else bad "$1"; fi; }
field() { node -e 'const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); const v = r[process.argv[2]]; console.log(v === undefined ? "undefined" : v === null ? "null" : v)' "$1" "$2"; }

D="$T/requests"; mkdir -p "$D"
# the fake backups.sh: records what it was given, then succeeds (or fails when FAKE_FAIL exists)
cat > "$T/fake-backups.sh" <<'EOF'
echo "BACKUPS_ENV=$BACKUPS_ENV FY_LABEL=$FY_LABEL" >> "$(dirname "$0")/calls.log"
if [ -f "$(dirname "$0")/FAKE_FAIL" ]; then echo "[2026-12-16T10:00:00+00:00] FAILED: pg_dump returned an error"; echo "[x] later line"; exit 1; fi
printf 'cafenexus_20261216_1600.dump\n4242\n' > "$BACKUP_INFO_FILE"
echo "[2026-12-16T10:00:00+00:00] OK cafenexus_20261216_1600.dump in 3 s"
EOF
cat > "$T/settings.env" <<EOF
BACKUP_REQUEST_DIR=$D
BACKUPS_SH=$T/fake-backups.sh
EOF
W() { bash "$HERE/backup-requests.sh" "$T/settings.env"; }
req() { printf '%s\n' "$1" > "$D/request.json"; }

# 1. nothing to do: silent, exit 0, fake not called
OUT="$(W)"; RC=$?
check "empty folder: exit 0" '[ $RC -eq 0 ]'
check "empty folder: no output" '[ -z "$OUT" ]'
check "empty folder: backups.sh not run" '[ ! -f "$T/calls.log" ]'

# 2. a regular request
req '{"id":"11111111-1111-4111-8111-111111111111","type":"regular","user":"admin","requestedAt":"2026-12-16T10:00:00.000Z"}'
W > /dev/null
check "regular: result ok" '[ "$(field "$D/result.json" status)" = ok ]'
check "regular: file and size" '[ "$(field "$D/result.json" file)" = cafenexus_20261216_1600.dump ] && [ "$(field "$D/result.json" size)" = 4242 ]'
check "regular: the id and user copied" '[ "$(field "$D/result.json" id)" = 11111111-1111-4111-8111-111111111111 ] && [ "$(field "$D/result.json" user)" = admin ]'
check "regular: request and running removed" '[ ! -f "$D/request.json" ] && [ ! -f "$D/running.json" ]'
check "regular: no FY_LABEL, the settings file passed as BACKUPS_ENV" '[ "$(tail -1 "$T/calls.log")" = "BACKUPS_ENV=$T/settings.env FY_LABEL=" ]'

# 3. a fiscal-year request
req '{"id":"22222222-2222-4222-8222-222222222222","type":"fiscal_year","user":"admin","requestedAt":"2026-12-16T10:00:00.000Z","fyLabel":"2083-84"}'
W > /dev/null
check "fiscal year: FY_LABEL=2083-84 passed" '[ "$(tail -1 "$T/calls.log")" = "BACKUPS_ENV=$T/settings.env FY_LABEL=2083-84" ]'
check "fiscal year: result ok with the label" '[ "$(field "$D/result.json" status)" = ok ] && [ "$(field "$D/result.json" fyLabel)" = 2083-84 ]'

# 4-5. text in the request never reaches a command
N=$(wc -l < "$T/calls.log")
req '{"id":"x","type":"fiscal_year","user":"admin","fyLabel":"2083-84; touch '"$T"'/pwned"}'
W > /dev/null
check "bad label: refused, backups.sh not run" '[ "$(wc -l < "$T/calls.log")" -eq $N ] && [ "$(field "$D/result.json" status)" = failed ]'
req '{"id":"x","type":"regular; touch '"$T"'/pwned","user":"$(touch '"$T"'/pwned)"}'
W > /dev/null
check "bad type: refused, backups.sh not run" '[ "$(wc -l < "$T/calls.log")" -eq $N ] && [ "$(field "$D/result.json" error)" = "the request was not valid" ]'
req 'not json at all'
W > /dev/null
check "not JSON: refused" '[ "$(field "$D/result.json" status)" = failed ] && [ ! -f "$D/running.json" ]'
check "nothing was executed from a request" '[ ! -e "$T/pwned" ]'

# 6. backups.sh fails: the first error line is the result's error
touch "$T/FAKE_FAIL"
req '{"id":"33333333-3333-4333-8333-333333333333","type":"regular","user":"admin"}'
W > /dev/null
check "failure: result failed" '[ "$(field "$D/result.json" status)" = failed ]'
check "failure: the first error line" '[ "$(field "$D/result.json" error)" = "FAILED: pg_dump returned an error" ]'
rm -f "$T/FAKE_FAIL"

# 7. a running.json left by a run that died
printf '{"id":"44444444-4444-4444-8444-444444444444","type":"regular","user":"admin"}\n' > "$D/running.json"
W > /dev/null
check "stale running.json: failed result, cleared" '[ "$(field "$D/result.json" status)" = failed ] && [ "$(field "$D/result.json" id)" = 44444444-4444-4444-8444-444444444444 ] && [ ! -f "$D/running.json" ]'

# 8. the demo never uses production's folder, and never runs without its own
printf 'DEMO=true\nBACKUP_REQUEST_DIR=/mnt/e/lhc_cafe/backup_requests/\nBACKUPS_SH=%s\n' "$T/fake-backups.sh" > "$T/demo.env"
OUT="$(bash "$HERE/backup-requests.sh" "$T/demo.env")"; RC=$?
check "demo pointing at production's folder: refused" '[ $RC -eq 2 ] && [[ "$OUT" == *"cannot use production"* ]]'
printf 'DEMO=true\nBACKUPS_SH=%s\n' "$T/fake-backups.sh" > "$T/demo2.env"
OUT="$(bash "$HERE/backup-requests.sh" "$T/demo2.env")"; RC=$?
check "demo without its own folder: refused" '[ $RC -eq 2 ] && [[ "$OUT" == *"BACKUP_REQUEST_DIR is not set"* ]]'
check "a missing settings file given as the argument is refused" '! bash "$HERE/backup-requests.sh" "$T/missing.env" > /dev/null'

# 9. the real backups.sh refuses a bad FY_LABEL before anything else
OUT="$(FY_LABEL='2083-84; rm -rf /' BACKUPS_ENV=/dev/null bash "$HERE/backups.sh" 2>&1)"; RC=$?
check "backups.sh: bad FY_LABEL refused with exit 2" '[ $RC -eq 2 ] && [ "$OUT" = "REFUSED: FY_LABEL must look like 2083-84" ]'
OUT="$(FY_LABEL='83-84' BACKUPS_ENV=/dev/null bash "$HERE/backups.sh" 2>&1)"; RC=$?
check "backups.sh: short FY_LABEL refused" '[ $RC -eq 2 ]'
check "backups.sh: a settings file cannot set FY_LABEL" 'grep -q "^FY_LABEL=\"\$FY_IN\"" "$HERE/backups.sh"'

echo; [ $FAILS -eq 0 ] && echo "all passed" || { echo "$FAILS failed"; exit 1; }

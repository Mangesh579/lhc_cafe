#!/usr/bin/env bash
# Shell test of healthcheck.sh's backup watch (backup-watch, 2026-12-28) with fake curl, pm2 and sudo (psql) on the PATH and
# fake log and status files: no server, no database. Run it in Linux or WSL:   bash scripts/server/test-healthcheck.sh
# It proves: nothing is said before wal-copy.sh or the weekly rehearsal first ran; each problem writes one WARNING line, then
# nothing while it lasts, then one "recovered:" line; the night the PC is off does not count towards the 3 hours; a FAILED
# copy, a failing archiver, an old or FAILED rehearsal are each caught; the API check behaves as before.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
FAILS=0 N=0
check() { N=$((N + 1)); if eval "$2"; then echo "ok   $1"; else echo "FAIL $1"; FAILS=$((FAILS + 1)); fi; }

B="$T/bin"; mkdir -p "$B"
printf '#!/usr/bin/env bash\n[ ! -f "%s/API_DOWN" ]\n' "$T" > "$B/curl"
printf '#!/usr/bin/env bash\necho "$*" >> "%s/pm2.args"\n' "$T" > "$B/pm2"
# sudo -u postgres psql ...: prints $T/archiver (the failing segment), or fails when $T/PSQL_DOWN exists
printf '#!/usr/bin/env bash\n[ ! -f "%s/PSQL_DOWN" ] || exit 2\ncat "%s/archiver" 2>/dev/null\nexit 0\n' "$T" "$T" > "$B/sudo"
chmod +x "$B"/*
export PATH="$B:$PATH" HEALTH_FLAG="$T/flag" HEALTH_STATE_DIR="$T/state" WAL_LOG="$T/wal-copy.log" WAL_STATUS="$T/wal-copy.status" \
  REHEARSAL_LOG="$T/rehearsal.log" REHEARSAL_STATUS="$T/rehearsal.status"
ago() { date -Is -d "@$(( $(date +%s) - $1 ))"; }
export BOOT_TIME=$(( $(date +%s) - 10 * 3600 ))   # up for 10 hours
hc() { bash "$HERE/healthcheck.sh" 2>&1; }

# 0. before the new scripts ran: the old bare cron line left only rclone's own lines, no rehearsal yet
echo "2026/12/20 05:06:01 ERROR : couldn't fetch token" > "$WAL_LOG"
OUT="$(hc)"; check "not set up yet: silent" '[ -z "$OUT" ]'

# 1. a fresh OK
echo "[$(ago 600)] OK 2 files copied in 3 s" >> "$WAL_LOG"; ago 600 > "$WAL_STATUS"
OUT="$(hc)"; check "fresh OK: silent" '[ -z "$OUT" ]'

# 2. the last OK 4 hours ago, up for 10 hours: one warning, then quiet, then recovered once
ago $(( 4 * 3600 )) > "$WAL_STATUS"
OUT="$(hc)"; check "stale: one WARNING" '[ "$(echo "$OUT" | grep -c WARNING)" -eq 1 ] && echo "$OUT" | grep -q "no successful log archive Drive copy for over 3 hours"'
OUT="$(hc)"; check "stale: no repeat 5 minutes later" '[ -z "$OUT" ]'
OUT="$(hc)"; check "stale: still no repeat" '[ -z "$OUT" ]'
ago 60 > "$WAL_STATUS"; echo "[$(ago 60)] OK 1 files copied in 2 s" >> "$WAL_LOG"
OUT="$(hc)"; check "stale: one recovered line" '[ "$(echo "$OUT" | grep -c "recovered: wal-copy-stale")" -eq 1 ] && [ "$(echo "$OUT" | wc -l)" -eq 1 ]'
OUT="$(hc)"; check "stale: quiet after recovery" '[ -z "$OUT" ]'

# 3. the night off: last OK 9 hours ago, but the PC came up 30 minutes ago
ago $(( 9 * 3600 )) > "$WAL_STATUS"
OUT="$(BOOT_TIME=$(( $(date +%s) - 1800 )) hc)"; check "night off: no warning 30 min after boot" '[ -z "$OUT" ]'
OUT="$(BOOT_TIME=$(( $(date +%s) - 4 * 3600 )) hc)"; check "night off: warning once up 4 h without a copy" 'echo "$OUT" | grep -q "WARNING: no successful log archive"'
ago 60 > "$WAL_STATUS"; hc > /dev/null

# 4. a FAILED line newer than the last OK
echo "[$(ago 30)] FAILED after 4 s: couldn't fetch token - maybe it has expired?" >> "$WAL_LOG"
OUT="$(hc)"; check "FAILED: one WARNING with the reason" '[ "$(echo "$OUT" | grep -c WARNING)" -eq 1 ] && echo "$OUT" | grep -q "Drive copy FAILED: after 4 s: couldn.t fetch token"'
echo "[$(ago 20)] FAILED after 4 s: couldn't fetch token" >> "$WAL_LOG"
OUT="$(hc)"; check "FAILED: a second FAILED hour adds no line" '[ -z "$OUT" ]'
echo "[$(ago 10)] OK 5 files copied in 6 s" >> "$WAL_LOG"; ago 10 > "$WAL_STATUS"
OUT="$(hc)"; check "FAILED: recovered on the next OK" 'echo "$OUT" | grep -q "recovered: wal-copy-failed"'
echo "[$(ago 5)] SKIPPED: the previous run is still going" >> "$WAL_LOG"
OUT="$(hc)"; check "SKIPPED is not a failure" '[ -z "$OUT" ]'

# 5. PostgreSQL's archiver
echo "000000010000000000000042 at 2026-12-28 05:00:00+00" > "$T/archiver"
OUT="$(hc)"; check "archiver: one WARNING with the segment" 'echo "$OUT" | grep -q "WARNING: PostgreSQL could not archive a log file (000000010000000000000042"'
OUT="$(hc)"; check "archiver: no repeat" '[ -z "$OUT" ]'
touch "$T/PSQL_DOWN"; OUT="$(hc)"; check "archiver: psql not answering changes nothing" '[ -z "$OUT" ]'; rm -f "$T/PSQL_DOWN"
: > "$T/archiver"
OUT="$(hc)"; check "archiver: recovered" 'echo "$OUT" | grep -q "recovered: wal-archiver-failing"'

# 6. the rehearsal
echo "[2026-12-26T04:30:00+00:00] Restore from Drive: ..." > "$REHEARSAL_LOG"
OUT="$(hc)"; check "rehearsal not run yet: silent" '[ -z "$OUT" ]'
echo "$(ago 3600) PASS dump=cafenexus_x.dump size=1 download_s=1 restore_s=1 total_s=2 reason=\"ok\"" >> "$REHEARSAL_LOG"; printf '%s\nx\n' "$(ago 3600)" > "$REHEARSAL_STATUS"
OUT="$(hc)"; check "rehearsal PASS: silent" '[ -z "$OUT" ]'
printf '%s\nx\n' "$(ago $(( 10 * 86400 )))" > "$REHEARSAL_STATUS"
OUT="$(hc)"; check "rehearsal 10 days old: one WARNING" 'echo "$OUT" | grep -q "WARNING: no restore rehearsal PASS for over 9 days"'
OUT="$(hc)"; check "rehearsal old: no repeat" '[ -z "$OUT" ]'
echo "$(ago 60) FAIL dump=cafenexus_y.dump size=1 download_s=1 restore_s=- total_s=2 reason=\"restore-drive exited 1: pg_restore: error\"" >> "$REHEARSAL_LOG"
OUT="$(hc)"; check "rehearsal FAIL: one WARNING with the reason" 'echo "$OUT" | grep -q "WARNING: the weekly restore rehearsal FAILED: dump=cafenexus_y.dump"'
echo "$(ago 30) WARN dump=z size=1 download_s=1 restore_s=1900 total_s=1901 reason=\"over the target\"" >> "$REHEARSAL_LOG"; printf '%s\nz\n' "$(ago 30)" > "$REHEARSAL_STATUS"
OUT="$(hc)"; check "rehearsal WARN (slow) clears both" 'echo "$OUT" | grep -q "recovered: rehearsal-failed" && echo "$OUT" | grep -q "recovered: rehearsal-stale"'
rm -f "$REHEARSAL_STATUS"; echo "$(ago 10) FAIL dump=- size=- download_s=- restore_s=- total_s=0 reason=\"x\"" > "$REHEARSAL_LOG"
OUT="$(hc)"; check "rehearsal never passed but ran: both warnings" 'echo "$OUT" | grep -q "rehearsal FAILED" && echo "$OUT" | grep -q "last PASS: never"'

# 7. the API part as before
touch "$T/API_DOWN"; OUT="$(hc)"; check "API: failed once" 'echo "$OUT" | grep -q "healthz failed once"'
OUT="$(hc)"; check "API: twice -> pm2 restart" 'echo "$OUT" | grep -q "healthz failed twice: pm2 restart" && grep -q "restart cafe-nexus-api" "$T/pm2.args"'
rm -f "$T/API_DOWN"; OUT="$(hc)"; check "API: healthy again, quiet, flag gone" '[ -z "$OUT" ] && [ ! -f "$HEALTH_FLAG" ]'
bash "$HERE/healthcheck.sh" > /dev/null 2>&1; check "exit 0" '[ $? -eq 0 ]'

echo "$((N - FAILS)) of $N passed"; [ "$FAILS" -eq 0 ]

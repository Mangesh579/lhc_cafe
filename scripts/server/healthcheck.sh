#!/usr/bin/env bash
# Server-side health check (owner, 2026-12-03), every 5 minutes by cron, beside the free external uptime checker:
#   */5 * * * * bash /mnt/e/lhc_cafe/scripts/server/healthcheck.sh >> /home/lhc_cafe/health.log 2>&1
# Two failures in a row: restart the API once and write it to the log. It never touches the database.
# backup-watch (2026-12-28; docs/server/backup-watch.md): it also watches the log archive's Drive copy (wal-copy.sh), the
# PostgreSQL archiver and the weekly restore rehearsal (rehearsal.sh weekly). Its alert is the same as for the API: a line in
# health.log. Each problem writes one "WARNING:" line when it starts and one "recovered:" line when it clears, never a line
# every 5 minutes (the state is kept in STATE_DIR, so a reboot does not repeat a warning). Read-only: one SELECT on
# pg_stat_archiver. The paths can be overridden for scripts/server/test-healthcheck.sh.
set -uo pipefail
FLAG="${HEALTH_FLAG:-/tmp/cafe-health-failed}"
STATE_DIR="${HEALTH_STATE_DIR:-/home/lhc_cafe/health-state}"
WAL_LOG="${WAL_LOG:-/home/lhc_cafe/wal-copy.log}"
WAL_STATUS="${WAL_STATUS:-/home/lhc_cafe/wal-copy.status}"
REH_LOG="${REHEARSAL_LOG:-/home/lhc_cafe/rehearsal.log}"
REH_STATUS="${REHEARSAL_STATUS:-/home/lhc_cafe/rehearsal.status}"
WAL_MAX_S=$(( 3 * 3600 ))      # no good WAL copy in 3 hours of server time
REH_MAX_S=$(( 9 * 86400 ))     # no restore rehearsal PASS in 9 days
NOW=$(date +%s)
BOOT="${BOOT_TIME:-$(awk '/^btime/ {print $2}' /proc/stat 2>/dev/null)}"; BOOT="${BOOT:-0}"

# 1. The API (unchanged)
if curl -sf -m 10 localhost:3000/api/healthz > /dev/null; then rm -f "$FLAG"
elif [ -f "$FLAG" ]; then
  echo "[$(date -Is)] healthz failed twice: pm2 restart cafe-nexus-api"
  pm2 restart cafe-nexus-api > /dev/null 2>&1 || echo "[$(date -Is)] pm2 restart failed"
  rm -f "$FLAG"
else
  echo "[$(date -Is)] healthz failed once"; touch "$FLAG"
fi

# once per problem: $1 the problem's name, $2 (warn only) what is wrong
warn() {
  [ -f "$STATE_DIR/$1" ] && return 0
  mkdir -p "$STATE_DIR" && date -Is > "$STATE_DIR/$1"
  echo "[$(date -Is)] WARNING: $2"
}
ok() {
  [ -f "$STATE_DIR/$1" ] || return 0
  echo "[$(date -Is)] recovered: $1 (warned since $(cat "$STATE_DIR/$1"))"
  rm -f "$STATE_DIR/$1"
}
stamp() { local l; l="$(head -1 "$1" 2>/dev/null)"; [ -n "$l" ] && date -d "$l" +%s 2>/dev/null; }   # date -d "" would be midnight
age() { local t; t=$(stamp "$1") || return 1; echo $(( NOW - t )); }

# 2. The log archive's Drive copy: watched from wal-copy.sh's first run on (the old bare cron line wrote no OK or FAILED)
last_wal="$(grep -E '^\[[^]]*\] (OK|FAILED) ' "$WAL_LOG" 2>/dev/null | tail -1)"
if [ -f "$WAL_STATUS" ] || [ -n "$last_wal" ]; then
  case "$last_wal" in
    *"] FAILED "*) warn wal-copy-failed "the log archive's Drive copy FAILED: ${last_wal#*] FAILED } (see $WAL_LOG)";;
    *) ok wal-copy-failed;;
  esac
  # server time: the hours the PC is switched off at night do not count (from boot, or from the last OK if later)
  last_ok=$(stamp "$WAL_STATUS") || last_ok=0
  since=$(( last_ok > BOOT ? last_ok : BOOT ))
  if [ $(( NOW - since )) -gt "$WAL_MAX_S" ]; then
    warn wal-copy-stale "no successful log archive Drive copy for over 3 hours of server time (last OK: $(head -1 "$WAL_STATUS" 2>/dev/null || echo never)); see $WAL_LOG"
  else ok wal-copy-stale; fi
fi

# 3. PostgreSQL's archiver: a failure newer than the last archived file (empty when archiving is off or psql cannot answer)
arch="$(sudo -u postgres psql -XAtc "SELECT last_failed_wal || ' at ' || last_failed_time FROM pg_stat_archiver WHERE last_failed_time IS NOT NULL AND (last_archived_time IS NULL OR last_failed_time > last_archived_time)" 2>/dev/null)"; rc=$?
if [ "$rc" -eq 0 ]; then
  if [ -n "$arch" ]; then warn wal-archiver-failing "PostgreSQL could not archive a log file ($arch); check archive_command and the disk"
  else ok wal-archiver-failing; fi
fi

# 4. The weekly restore rehearsal: watched from its first run on
last_reh="$(grep -E '^[0-9-]+T[^ ]+ (PASS|WARN|FAIL) ' "$REH_LOG" 2>/dev/null | tail -1)"
if [ -f "$REH_STATUS" ] || [ -n "$last_reh" ]; then
  case "$last_reh" in
    *" FAIL "*) warn rehearsal-failed "the weekly restore rehearsal FAILED: ${last_reh#* FAIL } (see $REH_LOG)";;
    *) ok rehearsal-failed;;
  esac
  if a=$(age "$REH_STATUS") && [ "$a" -le "$REH_MAX_S" ]; then ok rehearsal-stale
  else warn rehearsal-stale "no restore rehearsal PASS for over 9 days (last PASS: $(head -1 "$REH_STATUS" 2>/dev/null || echo never)); see $REH_LOG"; fi
fi
exit 0

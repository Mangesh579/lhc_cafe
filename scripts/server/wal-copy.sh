#!/usr/bin/env bash
# The hourly copy of PostgreSQL's log archive (WAL) to the ENCRYPTED Drive remote (backup-watch, 2026-12-28;
# docs/server/backup-watch.md). It replaces the bare cron line that copied to gdrive: unencrypted and printed nothing,
# so 22 failed runs (19-22 Dec 2026) went unseen. Root's crontab:
#   5 * * * * bash /mnt/e/lhc_cafe/scripts/server/wal-copy.sh >> /home/lhc_cafe/wal-copy.log 2>&1
# Each run writes exactly one line to LOG:
#   [time] OK <n> files copied in <s> s
#   [time] FAILED after <s> s: <rclone's last error line, secrets removed>
#   [time] SKIPPED: the previous run is still going
# and, only on OK, the time to STATUS, which healthcheck.sh reads. rclone copy, never sync: nothing on Drive is deleted.
# It never prints the rclone config, a token or a key. The paths can be overridden for scripts/server/test-wal-copy.sh.
set -uo pipefail
SRC="${WAL_SRC:-/var/lib/postgresql/wal_archive}"
DEST="${WAL_DEST:-gdrive-crypt:wal_archive}"
LOG="${WAL_LOG:-/home/lhc_cafe/wal-copy.log}"
STATUS="${WAL_STATUS:-/home/lhc_cafe/wal-copy.status}"
LOCK="${WAL_LOCK:-/tmp/wal-copy.lock}"
TRY_MINUTES="${WAL_TRY_MINUTES:-50}"   # a hung copy is stopped before the next hourly run

line() { # one line to LOG, and to the screen too when run by hand
  local l; l="[$(date -Is)] $*"
  echo "$l" >> "$LOG"
  [ ! -t 1 ] || echo "$l"
}
# one line, at most 300 characters; anything that looks like a token, key or password is replaced
clean() {
  tr '\r\n\t' '   ' | sed -E 's/[[:space:]]+/ /g; s/^ //; s/ $//' |
    sed -E 's/("?(access_token|refresh_token|token|client_secret|password|password2|secret|key)"?[[:space:]]*[:=][[:space:]]*)"?[^", }]+"?/\1<hidden>/gI;
            s/ya29\.[A-Za-z0-9._-]+/<hidden>/g; s#1//[A-Za-z0-9._-]{10,}#<hidden>#g; s/Bearer [A-Za-z0-9._~+\/=-]+/Bearer <hidden>/g' |
    cut -c1-300
}

exec 9> "$LOCK"
if ! flock -n 9; then line "SKIPPED: the previous run is still going"; exit 0; fi

t0=$(date +%s)
[ -d "$SRC" ] && [ -r "$SRC" ] || { line "FAILED after 0 s: $SRC is not a readable folder"; exit 1; }
ERR="$(mktemp)"; trap 'rm -f "$ERR"' EXIT
# -v lists each copied file on stderr (counted, never logged); rclone's own retries handle a short Drive hiccup
if timeout "$(( TRY_MINUTES * 60 ))" rclone copy "$SRC" "$DEST" --exclude "*.tmp" -v --stats 0 \
     --retries 3 --retries-sleep 30s --low-level-retries 10 --tpslimit 4 --transfers 2 --contimeout 60s --timeout 5m 2> "$ERR"; then
  n=$(grep -c ': Copied (' "$ERR")
  line "OK $n files copied in $(( $(date +%s) - t0 )) s"
  date -Is > "$STATUS.part" && mv "$STATUS.part" "$STATUS"
  exit 0
fi
rc=$?
if [ "$rc" -eq 124 ]; then msg="stopped after $TRY_MINUTES minutes"
else
  msg="$(grep -E 'ERROR|Failed|CRITICAL' "$ERR" | tail -1 | clean)"
  [ -n "$msg" ] || msg="$(grep -v ': Copied (' "$ERR" | tail -1 | clean)"
fi
line "FAILED after $(( $(date +%s) - t0 )) s: ${msg:-rclone exit $rc, no message}"
exit 1

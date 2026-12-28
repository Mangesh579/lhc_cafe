#!/usr/bin/env bash
# Shell test of healthcheck.sh's backup watch (backup-watch, 2026-12-28) with fake curl, pm2 and sudo (psql) on the PATH and
# fake log and status files: no server, no database. Run it in Linux or WSL:   bash scripts/server/test-healthcheck.sh
# It proves: nothing is said before wal-copy.sh or the weekly rehearsal first ran; each problem writes one WARNING line, then
# nothing while it lasts, then one "recovered:" line; the night the PC is off does not count towards the 3 hours; a FAILED
# copy, a failing archiver, an old or FAILED rehearsal are each caught; the API check behaves as before. The email (fake
# Resend, needs python3 to read the JSON): one mail when a WARNING starts and one at "recovered", none on the next runs, none
# from the nightly shutdown, the key only in its header file, a failed mail written to health.log once without stopping it.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
FAILS=0 N=0
check() { N=$((N + 1)); if eval "$2"; then echo "ok   $1"; else echo "FAIL $1"; FAILS=$((FAILS + 1)); fi; }

B="$T/bin"; mkdir -p "$B"
# curl: the API check fails while $T/API_DOWN exists. A call to Resend is recorded in $T/mails (args, header file, body) and
# answers as $T/MAIL_MODE says: ok (200, the default), http500, or down (no answer, curl exit 28).
cat > "$B/curl" <<'CURL'
#!/usr/bin/env bash
case "$*" in *api.resend.com*) ;; *) [ ! -f "$FAKE_T/API_DOWN" ]; exit;; esac
mkdir -p "$FAKE_T/mails"; n=$(( $(find "$FAKE_T/mails" -name '*.args' | wc -l) + 1 ))
printf '%s\n' "$*" > "$FAKE_T/mails/$n.args"
out=""
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift;;
    -H) case "$2" in @*) cp "${2#@}" "$FAKE_T/mails/$n.header";; esac; shift;;
    --data-binary) cp "${2#@}" "$FAKE_T/mails/$n.json"; shift;;
  esac; shift
done
case "$(cat "$FAKE_T/MAIL_MODE" 2>/dev/null || echo ok)" in
  ok) echo '{"id":"fake"}' > "$out"; printf 200;;
  http500) echo '{"message":"server error"}' > "$out"; printf 500;;
  down) printf 000; exit 28;;
esac
CURL
export FAKE_T="$T"
# the alert settings as backups.sh reads them: backups.env names APP_ENV; both with Windows line endings and quotes
KEY="re_testKEY_0123456789abcdef" TO="owner.alerts@example.com"
printf 'APP_ENV=%s\r\n' "$T/app.env" > "$T/backups.env"
printf 'RESEND_API_KEY="%s"\r\nADMIN_ALERT_EMAIL=%s\r\nRESEND_FROM_EMAIL=alerts@example.org\r\n' "$KEY" "$TO" > "$T/app.env"
export BACKUPS_ENV="$T/backups.env"
mails() { find "$T/mails" -name '*.json' 2> /dev/null | wc -l; }
field() { python3 -c "import json,sys; d=json.load(open(sys.argv[1])); print(d['to'][0] if sys.argv[2]=='to' else d[sys.argv[2]])" "$T/mails/$1.json" "$2"; }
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

# 8. the email. Every check above ran with mail on (and their exact-output checks show it adds no line); count afresh.
rm -rf "$T/mails" "$HEALTH_STATE_DIR"; : > "$REHEARSAL_LOG"; rm -f "$REHEARSAL_STATUS"
ago 60 > "$WAL_STATUS"; echo "[$(ago 60)] OK 1 files copied in 2 s" >> "$WAL_LOG"; hc > /dev/null
check "mail: nothing sent while all is well" '[ "$(mails)" -eq 0 ]'
echo "[$(ago 30)] FAILED after 4 s: couldn't fetch token" >> "$WAL_LOG"
OUT="$(hc)"
check "mail: warning sent once, health.log gets the same one line" '[ "$(mails)" -eq 1 ] && [ "$(echo "$OUT" | wc -l)" -eq 1 ] && echo "$OUT" | grep -q "WARNING: the log archive"'
check "mail: subject and the recipient from APP_ENV (\r and quotes removed)" '[ "$(field 1 subject)" = "SulimhaDesk server warning: wal-copy-failed" ] && [ "$(field 1 to)" = "$TO" ]'
field 1 text > "$T/body1"
check "mail: body has the health.log line, UTC and Nepal time, what to check" 'grep -qF -- "$OUT" "$T/body1" && grep -qE "^Server time: .* UTC, .* Nepal time\.$" "$T/body1" && grep -q "docs/server/backup-watch.md" "$T/body1"'
check "mail: the key only in the header file (never body, args or health.log)" 'grep -q "Bearer $KEY" "$T/mails/1.header" && ! grep -q "$KEY" "$T/mails/1.json" "$T/mails/1.args" "$T/body1" && ! echo "$OUT" | grep -qE "$KEY|$TO"'
check "mail: curl limited to 10 s" 'grep -q -- "-m 10" "$T/mails/1.args"'
OUT="$(hc)"; check "mail: no repeat on the next 5-minute run" '[ -z "$OUT" ] && [ "$(mails)" -eq 1 ]'
OUT="$(hc)"; check "mail: still no repeat" '[ -z "$OUT" ] && [ "$(mails)" -eq 1 ]'
echo "[$(ago 10)] OK 2 files copied in 3 s" >> "$WAL_LOG"; ago 10 > "$WAL_STATUS"
OUT="$(hc)"
check "mail: recovery sent once" '[ "$(mails)" -eq 2 ] && [ "$(field 2 subject)" = "SulimhaDesk server recovered: wal-copy-failed" ] && echo "$OUT" | grep -q "recovered: wal-copy-failed"'
OUT="$(hc)"; check "mail: nothing after the recovery" '[ -z "$OUT" ] && [ "$(mails)" -eq 2 ]'

# the nightly shutdown: last OK at 22:50 the evening before, the PC on again 30 minutes ago: no warning, no mail, so no
# "recovered" mail when the morning's first copy runs
ago $(( 9 * 3600 )) > "$WAL_STATUS"
OUT="$(BOOT_TIME=$(( $(date +%s) - 1800 )) hc)"; check "night: no warning and no mail 30 min after boot" '[ -z "$OUT" ] && [ "$(mails)" -eq 2 ]'
ago 5 > "$WAL_STATUS"; echo "[$(ago 5)] OK 9 files copied in 4 s" >> "$WAL_LOG"
OUT="$(BOOT_TIME=$(( $(date +%s) - 2700 )) hc)"; check "night: the morning's first copy sends no recovered mail" '[ -z "$OUT" ] && [ "$(mails)" -eq 2 ]'
# a problem still open at shutdown is not mailed again after the boot (its state is in health-state/, not /tmp)
echo "[$(ago 4)] FAILED after 1 s: x" >> "$WAL_LOG"; hc > /dev/null
OUT="$(BOOT_TIME=$(( $(date +%s) - 60 )) hc)"; check "night: a problem open across the reboot is not mailed again" '[ -z "$OUT" ] && [ "$(mails)" -eq 3 ]'
echo "[$(ago 3)] OK 0 files copied in 1 s" >> "$WAL_LOG"; hc > /dev/null

# the mail fails: health.log still gets the line, one failure line, exit 0; mail works again later
echo down > "$T/MAIL_MODE"; echo "[$(ago 2)] FAILED after 1 s: y" >> "$WAL_LOG"
OUT="$(hc)"; RC=$?
check "mail down: warning line kept, one failure line, exit 0" '[ $RC -eq 0 ] && echo "$OUT" | grep -q "WARNING: the log archive" && [ "$(echo "$OUT" | grep -c "alert email: not sent (no answer from Resend within 10 s, curl exit 28)")" -eq 1 ]'
echo "000000010000000000000042 at x" > "$T/archiver"
OUT="$(hc)"; check "mail down: a second problem adds its line, no second failure line" 'echo "$OUT" | grep -q "WARNING: PostgreSQL" && ! echo "$OUT" | grep -q "alert email"'
OUT="$(hc)"; check "mail down: quiet on the next run" '[ -z "$OUT" ]'
echo http500 > "$T/MAIL_MODE"; : > "$T/archiver"; OUT="$(hc)"
check "mail HTTP 500 while already failing: only the recovered line" '[ "$(echo "$OUT" | wc -l)" -eq 1 ] && echo "$OUT" | grep -q "recovered: wal-archiver-failing"'
echo ok > "$T/MAIL_MODE"; echo "[$(ago 1)] OK 1 files copied in 1 s" >> "$WAL_LOG"; ago 1 > "$WAL_STATUS"; OUT="$(hc)"
check "mail back: sent, the failure state cleared" 'echo "$OUT" | grep -q "recovered: wal-copy-failed" && [ ! -f "$HEALTH_STATE_DIR/alert-email-failed" ]'
echo http500 > "$T/MAIL_MODE"; echo "[$(date -Is)] FAILED after 1 s: z" >> "$WAL_LOG"; OUT="$(hc)"
check "mail HTTP 500: one failure line with the status, nothing secret" 'echo "$OUT" | grep -q "alert email: not sent (Resend answered HTTP 500)" && ! echo "$OUT" | grep -qE "$KEY|$TO"'
echo ok > "$T/MAIL_MODE"; date -Is > "$WAL_STATUS"; echo "[$(date -Is)] OK 0 files copied in 1 s" >> "$WAL_LOG"; hc > /dev/null
# no key or address in APP_ENV: written once, the check goes on
printf 'RESEND_FROM_EMAIL=a@example.org\r\n' > "$T/app.env"; echo "[$(date -Is)] FAILED after 1 s: w" >> "$WAL_LOG"
OUT="$(hc)"; check "no key: one line naming the file, the warning still there" 'echo "$OUT" | grep -q "WARNING: the log archive" && echo "$OUT" | grep -q "alert email: not sent (RESEND_API_KEY or ADMIN_ALERT_EMAIL missing in $T/app.env)"'

echo "$((N - FAILS)) of $N passed"; [ "$FAILS" -eq 0 ]

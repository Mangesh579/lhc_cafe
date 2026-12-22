#!/usr/bin/env bash
# Shell test of backups.sh (backup hardening, 2026-12-22) with fake sudo, pg_dump, pg_restore, rclone and curl on the PATH: no
# database, no Google Drive, no email. Run it anywhere with bash (Linux or WSL: it needs flock, timeout and script):
#   bash scripts/server/test-backups.sh
# It proves: Windows line endings, spaces and quotes are removed from backups.env and the app's .env; the alert is valid JSON
# and its answer is logged without the key or the address; ALERT_TEST=1 sends and exits without a backup; a Google rate limit is
# retried, then alerted in plain words; a run by hand is logged like a cron run, and a cron run is not logged twice.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
FAILS=0 N=0
ok()    { N=$((N + 1)); echo "ok   $1"; }
bad()   { N=$((N + 1)); echo "FAIL $1"; FAILS=$((FAILS + 1)); }
check() { if eval "$2"; then ok "$1"; else bad "$1"; fi; }
CR=$'\r'
KEY="re_testKEY_0123456789abcdef" TO="owner.alerts@example.com"

# --- the fakes -------------------------------------------------------------------------------------------------------------
B="$T/bin"; mkdir -p "$B" "$T/remote" "$T/backups" "$T/uploads"
cat > "$B/sudo" <<'EOF'
#!/usr/bin/env bash
[ "$1" = "-u" ] && shift 2
exec "$@"
EOF
cat > "$B/pg_dump" <<'EOF'
#!/usr/bin/env bash
echo "$*" >> "$FAKE_DIR/pg_dump.args"
printf 'PGDMP fake dump of %s\n' "${@: -1}"
EOF
cat > "$B/pg_restore" <<'EOF'
#!/usr/bin/env bash
exit 0
EOF
# rclone: remote "fake:<path>" is the folder $FAKE_DIR/remote/<path>. The first FAKE_COPY_FAILS copy calls fail with Google's
# rate-limit message.
cat > "$B/rclone" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$FAKE_DIR/rclone.args"
loc() { local p="${1#fake:}"; printf '%s' "$FAKE_DIR/remote/$p"; }
case "$1" in
  copy)
    n=$(( $(cat "$FAKE_DIR/copies" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$FAKE_DIR/copies"
    if [ "$n" -le "${FAKE_COPY_FAILS:-0}" ]; then
      echo "2026/12/21 08:16:02 ERROR : cafenexus.dump: Failed to copy: googleapi: Error 403: Quota exceeded for quota metric 'Queries' and limit 'Queries per minute', rateLimitExceeded" >&2
      exit 1
    fi
    d="$(loc "$3")"; mkdir -p "$d"; if [ -d "$2" ]; then cp -r "$2"/. "$d"/; else cp "$2" "$d"/; fi ;;
  lsjson)
    f="$(loc "$2")"; [ -f "$f" ] || { echo "[]"; exit 0; }; printf '[{"Path":"x","Size":%s}]\n' "$(stat -c %s "$f")" ;;
  check) exit 0 ;;
esac
EOF
# curl: keeps its arguments, the header file and the body; answers FAKE_HTTP (default 200) with FAKE_ANSWER
cat > "$B/curl" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$*" > "$FAKE_DIR/curl.args"
out="" fmt=""
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift ;;
    -w) fmt="$2"; shift ;;
    -H) case "$2" in @*) cat "${2#@}" >> "$FAKE_DIR/curl.headers";; *) printf '%s\n' "$2" >> "$FAKE_DIR/curl.headers";; esac; shift ;;
    --data-binary) cat "${2#@}" > "$FAKE_DIR/curl.body"; shift ;;
  esac; shift
done
n=$(( $(cat "$FAKE_DIR/curl.count" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$FAKE_DIR/curl.count"
printf '%s' "${FAKE_ANSWER:-{\"id\":\"4ef9a417-02e9-4d39-ad75-9611e0fcc33c\"}}" > "$out"
printf '%s' "${fmt//%\{http_code\}/${FAKE_HTTP:-200}}"
EOF
chmod +x "$B"/*
export PATH="$B:$PATH" FAKE_DIR="$T"

# --- the settings files, as Windows saved them: \r on every line, spaces, quotes ----------------------------------------------
LOG="$T/backups.log"
{ echo "# backups.env, saved on Windows$CR"
  echo "DB = \"cafenexus\"   $CR"
  echo "BACKUP_DIR='$T/backups'$CR"
  echo "REMOTE=fake:CafeNexusBackups   # the Drive folder$CR"
  echo "APP_ENV=\"$T/app.env\"$CR"
  echo "LOG=$LOG$CR"
  echo "RETRY_WAIT=0$CR"
  echo "KEEP=28$CR"
  echo "NODE=/usr/bin/node$CR"
  echo "SOMETHING_ELSE=1$CR"; } > "$T/backups.env"
{ echo "PORT=8080$CR"
  echo "RESEND_API_KEY=\"$KEY\"$CR"
  echo "RESEND_FROM_EMAIL=SulimhaDesk <backup@example.com>$CR"
  echo "ADMIN_ALERT_EMAIL= $TO $CR"
  echo "BACKUP_STAMP_PATH=$T/last_backup.txt$CR"; } > "$T/app.env"
export BACKUPS_ENV="$T/backups.env"
reset() { rm -f "$T"/copies "$T"/curl.* "$T"/rclone.args "$T"/pg_dump.args "$T"/last_backup.txt "$LOG"; rm -rf "$T/remote" "$T/backups"; mkdir -p "$T/remote" "$T/backups"; }
run() { bash "$HERE/backups.sh" < /dev/null > "$T/out" 2>&1; }   # stdin and stdout not a terminal: a cron-like run
json_ok() { python3 -c 'import json,sys; json.load(open(sys.argv[1]))' "$1" 2>/dev/null; }
no_secrets() { ! grep -qF "$KEY" "$1" && ! grep -qF "$TO" "$1" && ! grep -q "backup@example.com" "$1"; }

# 1. a backup with the Windows-saved settings: every value cleaned
reset; run; RC=$?
check "CRLF: the backup succeeds" '[ $RC -eq 0 ] && grep -q "OK cafenexus_" "$LOG"'
check "CRLF: the database name has no \\r (pg_dump got cafenexus)" '[ "$(cat "$T/pg_dump.args")" = "-Fc cafenexus" ]'
check "CRLF: the dump is in BACKUP_DIR (quotes removed)" 'ls "$T/backups"/cafenexus_*.dump > /dev/null 2>&1'
check "CRLF: the remote has no \\r or comment" '! grep -q "$CR" "$T/rclone.args" && grep -q "^copy .* fake:CafeNexusBackups --tpslimit 4 --transfers 2" "$T/rclone.args"'
check "CRLF: the stamp is written at the .env's BACKUP_STAMP_PATH" '[ -f "$T/last_backup.txt" ] && [ "$(sed -n 2p "$T/last_backup.txt")" = "$(basename "$(ls "$T/backups"/*.dump)")" ]'
check "CRLF: the upload's try is logged" 'grep -q "upload to fake:CafeNexusBackups: done on try 1 of 3" "$LOG"'
check "unknown settings are named in the log, the watcher's are not" 'grep -q "does not use: SOMETHING_ELSE$" "$LOG"'
check "no alert on success" '[ ! -f "$T/curl.count" ]'

# 2. ALERT_TEST=1: one email, valid JSON, clean values, no backup
reset; ALERT_TEST=1 bash "$HERE/backups.sh" < /dev/null > "$T/out" 2>&1; RC=$?
check "ALERT_TEST: exit 0" '[ $RC -eq 0 ]'
check "ALERT_TEST: one email sent" '[ "$(cat "$T/curl.count")" = 1 ]'
check "ALERT_TEST: the body is valid JSON" 'json_ok "$T/curl.body"'
check "ALERT_TEST: the address and sender are clean" 'grep -qF "\"to\":[\"$TO\"]" "$T/curl.body" && grep -qF "\"from\":\"SulimhaDesk <backup@example.com>\"" "$T/curl.body" && ! grep -q "$CR" "$T/curl.body"'
check "ALERT_TEST: the key goes in a header file, not on curl's command line" '! grep -qF "$KEY" "$T/curl.args" && grep -qxF "Authorization: Bearer $KEY" "$T/curl.headers"'
check "ALERT_TEST: no backup taken" '[ ! -f "$T/pg_dump.args" ] && [ ! -f "$T/rclone.args" ] && [ -z "$(ls "$T/backups")" ]'
check "ALERT_TEST: status and answer logged" 'grep -q "alert email: HTTP 200: {\"id\":\"4ef9a417" "$LOG" && grep -q "alert test: sent (HTTP 200); no backup taken" "$LOG"'
check "ALERT_TEST: no key or address in the log or on the screen" 'no_secrets "$LOG" && no_secrets "$T/out"'

# 3. Resend refuses: the status and Resend's message are logged, without secrets, and the test exits 1
reset; FAKE_HTTP=422 FAKE_ANSWER="{\"statusCode\":422,\"message\":\"Invalid \`to\` field: $TO\",\"name\":\"validation_error\"}" ALERT_TEST=1 bash "$HERE/backups.sh" < /dev/null > "$T/out" 2>&1; RC=$?
check "refused alert: exit 1" '[ $RC -eq 1 ]'
check "refused alert: HTTP status and message logged" 'grep -q "alert email: HTTP 422: {\"statusCode\":422,\"message\":\"Invalid \`to\` field: <address hidden>\"" "$LOG" && grep -q "alert test: FAILED (HTTP 422)" "$LOG"'
check "refused alert: the address in Resend's answer is hidden" 'no_secrets "$LOG"'

# 4. Google's rate limit: two failed tries, then the third works
reset; FAKE_COPY_FAILS=2 run; RC=$?
check "rate limit, then ok: exit 0" '[ $RC -eq 0 ] && grep -q "OK cafenexus_" "$LOG"'
check "rate limit, then ok: tries 1 and 2 logged with Google's message" '[ "$(grep -c "upload to fake:CafeNexusBackups: try [12] of 3 failed: .*rateLimitExceeded" "$LOG")" = 2 ]'
check "rate limit, then ok: waits logged" 'grep -q "waiting 0 s before try 2" "$LOG" && grep -q "waiting 0 s before try 3" "$LOG"'
check "rate limit, then ok: done on try 3" 'grep -q "upload to fake:CafeNexusBackups: done on try 3 of 3" "$LOG"'
check "rate limit, then ok: no alert" '[ ! -f "$T/curl.count" ]'

# 5. every try fails: FAILED first, then the alert in plain words with Google's last message
reset; FAKE_COPY_FAILS=9 run; RC=$?
check "rate limit, all tries: exit 1" '[ $RC -eq 1 ]'
check "rate limit, all tries: 3 tries, no more" '[ "$(cat "$T/copies")" = 3 ]'
check "rate limit, all tries: FAILED logged before the alert's answer" 'f=$(grep -n "FAILED: Google Drive refused" "$LOG" | cut -d: -f1); a=$(grep -n "alert email: HTTP 200" "$LOG" | cut -d: -f1); [ -n "$f" ] && [ -n "$a" ] && [ "$f" -lt "$a" ]'
check "rate limit, all tries: the alert says it in plain words" 'json_ok "$T/curl.body" && grep -q "too many requests were sent in a short time (Google.s rate limit), 3 tries" "$T/curl.body" && grep -q "Google.s last message: .*rateLimitExceeded" "$T/curl.body"'
check "rate limit, all tries: no stamp written" '[ ! -f "$T/last_backup.txt" ]'
check "rate limit, all tries: no key or address in the log" 'no_secrets "$LOG"'

# 6. the alert itself fails (no answer): the backup's FAILED line is still there and the exit is still 1
reset; printf '#!/usr/bin/env bash\nexit 7\n' > "$B/curl.down"; cp "$B/curl" "$B/curl.up"; cp "$B/curl.down" "$B/curl"; chmod +x "$B/curl"
FAKE_COPY_FAILS=9 run; RC=$?; cp "$B/curl.up" "$B/curl"
check "alert down: the backup's failure is still logged, exit 1" '[ $RC -eq 1 ] && grep -q "FAILED: Google Drive refused" "$LOG" && grep -q "alert email: not sent: no answer from Resend (curl exit 7)" "$LOG"'

# 7. a run by hand (a terminal) is logged like a cron run, with who started it
reset; script -qec "bash '$HERE/backups.sh'" /dev/null > "$T/out" 2>&1
# who: the script logs SUDO_USER (the login that ran sudo, e.g. lhc_cafe on the server), else id -un; the test expects the same
ME="${SUDO_USER:-$(id -un)}"
check "manual: logged with its start line" 'grep -q "start: manual run by $ME, cafenexus_" "$LOG" && grep -q "OK cafenexus_" "$LOG"'
check "manual: also shown on the screen" 'grep -q "OK cafenexus_" "$T/out"'
reset; SUDO_USER=other_login script -qec "bash '$HERE/backups.sh'" /dev/null > "$T/out" 2>&1
check "manual: a run by another login is shown by that name" 'grep -q "start: manual run by other_login, cafenexus_" "$LOG"'

# 8. a cron run (>> LOG) writes each line once
reset; : > "$LOG"; bash "$HERE/backups.sh" < /dev/null >> "$LOG" 2>&1
check "cron: logged once, marked cron" '[ "$(grep -c "start: cron run by" "$LOG")" = 1 ] && [ "$(grep -c "OK cafenexus_" "$LOG")" = 1 ]'

# 9. Back up now (backup-requests.sh gives BACKUP_INFO_FILE): logged as such
reset; BACKUP_INFO_FILE="$T/info" run
check "Back up now: logged as a request from the app" 'grep -q "start: Back up now (request from the app) run by" "$LOG"'

# 10. the demo guard still refuses before anything is written, and the demo cannot write production's log
reset; printf 'DEMO=true\r\nDB=cafenexus\r\n' > "$T/demo.env"; OUT="$(BACKUPS_ENV="$T/demo.env" bash "$HERE/backups.sh" 2>&1)"; RC=$?
check "demo guard: refused, exit 2, nothing dumped" '[ $RC -eq 2 ] && [[ "$OUT" == *"REFUSED: DEMO=true but DB is '"'"'cafenexus'"'"'"* ]] && [ ! -f "$T/pg_dump.args" ]'
check "the old FY_LABEL refusal is unchanged" '[ "$(FY_LABEL="83-84" bash "$HERE/backups.sh" 2>&1)" = "REFUSED: FY_LABEL must look like 2083-84" ]'

echo
if [ "$FAILS" -eq 0 ]; then echo "all passed ($N checks)"; else echo "$FAILS of $N checks FAILED"; exit 1; fi

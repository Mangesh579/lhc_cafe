#!/usr/bin/env bash
# The database backup (owner's spec, 2026-12-03). It replaces /home/lhc_cafe/backups.sh on the server (see docs/GO-LIVE.md part 6).
# Two runs a day, 14:00 and 22:00 Nepal time. The server clock is UTC, so root's crontab has exactly these two lines and no other
# backup job:
#   15 8 * * *  bash /home/lhc_cafe/backups.sh >> /home/lhc_cafe/backups.log 2>&1
#   15 16 * * * bash /home/lhc_cafe/backups.sh >> /home/lhc_cafe/backups.log 2>&1
# Each run:
#   1. pg_dump -Fc (compressed, custom format) of cafenexus, named cafenexus_YYYYMMDD_HHMM.dump in Asia/Kathmandu time, so the
#      two runs of a day never overwrite each other;
#   2. checks the file is not empty and pg_restore can read it;
#   3. rclone copy to Google Drive (gdrive:CafeNexusBackups), or to an encrypted rclone crypt remote when CRYPT_REMOTE is set,
#      then checks the file is there with the same size;
#   4. copies the uploaded files (UPLOAD_DIR, set in backups.env) to Drive the same way, and checks them;
#   5. keeps the last 28 local dumps (nothing is ever deleted on Drive: copy, never sync);
#   6. writes the backup stamp the Owner page reads, only when all of that worked.
# On any failure it writes FAILED to the log and sends an email alert (Resend, the app's own key and ADMIN_ALERT_EMAIL).
# It only reads the live database. Settings can be overridden in /home/lhc_cafe/backups.env.
# Build 3 Part C ("Back up now", backup-requests.sh): two optional variables from the caller, never from the settings file:
#   FY_LABEL          a Nepali fiscal year like 2083-84 (^[0-9]{4}-[0-9]{2}$; default empty). When set, the checked dump is
#                     also copied into BACKUP_DIR/fiscal-year/<label>/ and to Drive <remote>/fiscal-year/<label>/, both checked;
#                     those copies are never deleted (the 28-dump rule only looks at BACKUP_DIR itself; Drive is copy-only).
#   BACKUP_INFO_FILE  where to write the dump's file name and size (two lines) when the run succeeds.
# The stamp now holds three lines: the time, the dump's file name, its size in bytes (the Owner page reads line 1).
# The demo (DEMO_MODE, docs/ird/demo-setup.md) runs the same script with its own env file:
#   BACKUPS_ENV=/home/lhc_cafe/backups-demo.env bash /home/lhc_cafe/backups.sh
# which sets DEMO=true, DB=sulimhadesk_demo and its own BACKUP_DIR, UPLOAD_DIR, APP_ENV, STAMP and rclone REMOTE (a separate
# Google account). It refuses to run if the two disagree, or if a demo run points at production's database, folder or remote.
# Backup hardening (owner, 2026-12-22; docs/ird/backup-now.md "Alerts, the log and Google's rate limit"):
#   - backups.env and APP_ENV are read line by line, never sourced: Windows line endings (\r), spaces and quotes around a value
#     are removed (the .env on the E: drive had \r on every line, so the alert's JSON was invalid and Resend answered 400);
#   - the alert's JSON is escaped, and its HTTP status and Resend's answer are logged (never the key or the address);
#   - ALERT_TEST=1 bash backups.sh sends one test alert, logs the answer and exits without a backup;
#   - every rclone step is tried RCLONE_TRIES times (default 3) with growing waits, gentler on Google (--tpslimit 4,
#     --transfers 2), each try limited to RCLONE_TRY_MINUTES (default 45); the log says which try worked;
#   - every run, cron, manual or "Back up now", writes the same lines to LOG (default /home/lhc_cafe/backups.log; the demo's
#     backups-demo.log), starting with who started it and how.
set -uo pipefail
DEMO=false
PROD_DB=cafenexus PROD_DIR=/home/lhc_cafe/backups PROD_REMOTE=gdrive:CafeNexusBackups PROD_UPLOADS=/mnt/e/lhc_cafe

DB=cafenexus
BACKUP_DIR=/home/lhc_cafe/backups              # the folder the old script used: check it (GO-LIVE part 6) before the first run
REMOTE=gdrive:CafeNexusBackups
CRYPT_REMOTE=""                                # optional, e.g. gdrive-crypt:  (a crypt remote made with `rclone config`)
KEEP=28
UPLOAD_DIR=""                                  # F6: the app's UPLOAD_DIR (receipt pictures, event screenshots); set it in backups.env
APP_ENV=/mnt/e/lhc_cafe/.env                   # RESEND_API_KEY, RESEND_FROM_EMAIL, ADMIN_ALERT_EMAIL, BACKUP_STAMP_PATH
STAMP=/mnt/e/lhc_cafe/last_backup.txt
LOG=""                                         # default below: /home/lhc_cafe/backups.log, the demo's backups-demo.log
RCLONE_TRIES=3 RETRY_WAIT=60 RCLONE_TRY_MINUTES=45   # waits RETRY_WAIT x 1, x 4, x 9 ... seconds between tries
FY_IN="${FY_LABEL:-}" INFO_IN="${BACKUP_INFO_FILE:-}" ALERT_TEST="${ALERT_TEST:-}"   # the caller's, kept apart from the settings file
ENVFILE="${BACKUPS_ENV:-/home/lhc_cafe/backups.env}"
FY_LABEL="$FY_IN" BACKUP_INFO_FILE="$INFO_IN"
if [ -n "$FY_LABEL" ] && ! [[ "$FY_LABEL" =~ ^[0-9]{4}-[0-9]{2}$ ]]; then echo "REFUSED: FY_LABEL must look like 2083-84"; exit 2; fi

# One value from a KEY=value file, cleaned: \r removed, spaces trimmed, one pair of surrounding quotes removed, an unquoted
# " # comment" dropped. Prints nothing (and returns 1) when the key is not in the file.
fileval() {
  local file="$1" key="$2" line v
  [ -f "$file" ] || return 1
  line="$(tr -d '\r' < "$file" | grep -E "^[[:space:]]*(export[[:space:]]+)?$key[[:space:]]*=" | tail -1)" || return 1
  [ -n "$line" ] || return 1
  v="${line#*=}"
  v="${v#"${v%%[![:space:]]*}"}"
  if [[ "$v" == \"* ]]; then v="${v#\"}"; v="${v%%\"*}"
  elif [[ "$v" == \'* ]]; then v="${v#\'}"; v="${v%%\'*}"
  else v="${v%%[[:space:]]#*}"; v="${v%"${v##*[![:space:]]}"}"
  fi
  printf '%s' "$v"
}
# the settings backups.sh takes from backups.env (the watcher's BACKUP_REQUEST_DIR, BACKUPS_SH and NODE are read by it)
SETTINGS="DEMO DB BACKUP_DIR REMOTE CRYPT_REMOTE KEEP UPLOAD_DIR APP_ENV STAMP LOG RCLONE_TRIES RETRY_WAIT RCLONE_TRY_MINUTES RCLONE_CONFIG"
IGNORED=""
if [ -f "$ENVFILE" ]; then
  for k in $SETTINGS; do
    if v="$(fileval "$ENVFILE" "$k")"; then printf -v "$k" '%s' "$v"; [ "$k" = RCLONE_CONFIG ] && export RCLONE_CONFIG; fi
  done
  for k in $(tr -d '\r' < "$ENVFILE" | sed -nE 's/^[[:space:]]*(export[[:space:]]+)?([A-Za-z_][A-Za-z0-9_]*)[[:space:]]*=.*/\2/p' | sort -u); do
    case " $SETTINGS BACKUP_REQUEST_DIR BACKUPS_SH NODE " in *" $k "*) ;; *) IGNORED="$IGNORED $k";; esac
  done
fi
[[ "$KEEP" =~ ^[0-9]+$ ]] && [ "$KEEP" -ge 1 ] || KEEP=28
[[ "$RCLONE_TRIES" =~ ^[0-9]+$ ]] && [ "$RCLONE_TRIES" -ge 1 ] || RCLONE_TRIES=3
[[ "$RETRY_WAIT" =~ ^[0-9]+$ ]] || RETRY_WAIT=60
[[ "$RCLONE_TRY_MINUTES" =~ ^[0-9]+$ ]] && [ "$RCLONE_TRY_MINUTES" -ge 1 ] || RCLONE_TRY_MINUTES=45
[ -n "$LOG" ] || { [ "$DEMO" = "true" ] && LOG=/home/lhc_cafe/backups-demo.log || LOG=/home/lhc_cafe/backups.log; }
envval() { fileval "$APP_ENV" "$1" || true; }
STAMP_DEFAULT="$STAMP"; STAMP="$(envval BACKUP_STAMP_PATH)"; STAMP="${STAMP:-$STAMP_DEFAULT}"

# Every line goes to the screen (or cron's >> backups.log) and, when that is not already LOG, to LOG too, so a run by hand is
# logged like a cron run. Lines never hold the Resend key or the alert address.
# (refusals below stay on the screen only, as before: LOG is used once the demo guard has passed)
TO_LOG=0
say() {
  local line="[$(date -Is)] $*"
  echo "$line"
  [ "$TO_LOG" = 0 ] || echo "$line" >> "$LOG" 2>/dev/null || true
}
# one line, at most 300 characters, with the key and any e-mail address hidden
clean_line() {
  local s key; s="$(tr '\r\n\t' '   ' | sed -E 's/[[:space:]]+/ /g; s/^ //; s/ $//')"
  key="$(envval RESEND_API_KEY)"; [ -z "$key" ] || s="${s//"$key"/<key hidden>}"
  printf '%s' "$s" | sed -E 's/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/<address hidden>/g; s/re_[A-Za-z0-9_]{8,}/<key hidden>/g' | cut -c1-300
}
json_str() { # a JSON string's inside: backslash, quote and control characters escaped
  local s; s="$(printf '%s' "$1" | tr -d '\000-\010\013\014\016-\037\r')"
  s="${s//\\/\\\\}"; s="${s//\"/\\\"}"; s="${s//$'\n'/\\n}"; s="${s//$'\t'/\\t}"
  printf '%s' "$s"
}

# the demo's guard: checked before anything is read or written
LABEL="SulimhaDesk backup"
refuse() { say "REFUSED: $1"; exit 2; }
if [ "$DEMO" = "true" ]; then
  LABEL="SulimhaDesk DEMO backup"
  [ "$DB" = "sulimhadesk_demo" ] || refuse "DEMO=true but DB is '$DB', not sulimhadesk_demo"
  [ "$BACKUP_DIR" != "$PROD_DIR" ] || refuse "the demo cannot use production's backup folder $PROD_DIR"
  case "$REMOTE${CRYPT_REMOTE:+ $CRYPT_REMOTE}" in *CafeNexusBackups*|gdrive:*|"gdrive-crypt:"*) refuse "the demo cannot use production's rclone remote or folder ($REMOTE ${CRYPT_REMOTE})";; esac
  case "$UPLOAD_DIR" in "$PROD_UPLOADS"/*|"$PROD_UPLOADS") refuse "the demo cannot copy production's uploads ($UPLOAD_DIR)";; esac
  [ "$APP_ENV" != "/mnt/e/lhc_cafe/.env" ] || refuse "the demo must read its own APP_ENV, not production's .env"
  [ "$STAMP" != "/mnt/e/lhc_cafe/last_backup.txt" ] || refuse "the demo must write its own backup stamp"
  [ "$LOG" != "/home/lhc_cafe/backups.log" ] || refuse "the demo must write its own log, not production's backups.log"
elif [ "$DB" = "sulimhadesk_demo" ]; then
  refuse "DB is sulimhadesk_demo but DEMO is not true in $ENVFILE"
fi

TO_LOG=1
if [ -e "$LOG" ] && [ "$(readlink -f /proc/$$/fd/1 2>/dev/null)" = "$(readlink -f "$LOG" 2>/dev/null)" ]; then TO_LOG=0; fi   # cron's >> LOG already

NAME="${DB}_$(TZ=Asia/Kathmandu date +%Y%m%d_%H%M).dump"
FILE="$BACKUP_DIR/$NAME"
TARGET="${CRYPT_REMOTE:-$REMOTE}"
TMPD="$(mktemp -d)"; trap 'rm -rf "$TMPD"' EXIT

# who started it: "Back up now" (backup-requests.sh gives BACKUP_INFO_FILE), by hand (a terminal) or cron
if [ -n "$BACKUP_INFO_FILE" ]; then HOW="Back up now (request from the app)"; elif [ -t 0 ] || [ -t 1 ]; then HOW="manual"; else HOW="cron"; fi
WHO="${SUDO_USER:-$(id -un 2>/dev/null || echo unknown)}"
if [ -n "$ALERT_TEST" ]; then say "start: alert test, $HOW, by $WHO"
else say "start: $HOW run by $WHO, $NAME${FY_LABEL:+, fiscal-year archive $FY_LABEL}"; fi
[ -z "$IGNORED" ] || say "note: $ENVFILE has settings backups.sh does not use:$IGNORED"

# The alert: escaped JSON from a file, the key in a header file (not on the command line); the HTTP status and Resend's
# answer are logged. It never stops the script: the backup's own result is already in the log above it.
ALERT_HTTP=""
send_email() { # $1 subject, $2 text
  local key from to code rc body
  key="$(envval RESEND_API_KEY)"; from="$(envval RESEND_FROM_EMAIL)"; to="$(envval ADMIN_ALERT_EMAIL)"
  if [ -z "$key" ] || [ -z "$to" ]; then say "alert email: not sent: RESEND_API_KEY or ADMIN_ALERT_EMAIL missing in $APP_ENV"; ALERT_HTTP=none; return 1; fi
  ( umask 077; printf 'Authorization: Bearer %s\n' "$key" > "$TMPD/h" )
  printf '{"from":"%s","to":["%s"],"subject":"%s","text":"%s"}' "$(json_str "${from:-noreply@example.com}")" "$(json_str "$to")" "$(json_str "$1")" "$(json_str "$2")" > "$TMPD/body.json"
  code="$(curl -s -m 20 -o "$TMPD/answer" -w '%{http_code}' https://api.resend.com/emails -H @"$TMPD/h" -H "Content-Type: application/json" --data-binary @"$TMPD/body.json")"; rc=$?
  rm -f "$TMPD/h"
  body="$( [ -f "$TMPD/answer" ] && clean_line < "$TMPD/answer" )"
  ALERT_HTTP="${code:-000}"
  if [ "$rc" -ne 0 ] && [ "${code:-000}" = "000" ]; then say "alert email: not sent: no answer from Resend (curl exit $rc)"; return 1; fi
  say "alert email: HTTP $ALERT_HTTP${body:+: $body}"
  [[ "$ALERT_HTTP" == 2* ]]
}
alert() {
  send_email "$LABEL FAILED ($(TZ=Asia/Kathmandu date '+%d %b %H:%M'))" "The backup $NAME failed: $1. See /home/lhc_cafe/backups.log on the server. The last good backup stays as it was." || true
}
fail() { say "FAILED: $1"; rm -f "$FILE.part"; alert "$1"; exit 1; }

if [ -n "$ALERT_TEST" ]; then
  if send_email "$LABEL: alert test ($(TZ=Asia/Kathmandu date '+%d %b %H:%M'))" "This is a test of the backup alert email, started by hand on the server. No backup was taken. If you can read this, failure alerts reach you."; then
    say "alert test: sent (HTTP $ALERT_HTTP); no backup taken"; exit 0
  fi
  say "alert test: FAILED (HTTP ${ALERT_HTTP:-none}); no backup taken"; exit 1
fi

# rclone with retries: $1 says what it is (for the log), the rest are rclone's arguments. Each try is limited in time; the
# wait between tries grows (RETRY_WAIT x 1, x 4 ...). LAST_RCLONE keeps the last error line, RC_OUT the last try's output.
LAST_RCLONE="" RC_OUT="$TMPD/rclone.out"
rclone_try() {
  local what="$1" try w err; shift
  for (( try = 1; try <= RCLONE_TRIES; try++ )); do
    if timeout "$(( RCLONE_TRY_MINUTES * 60 ))" rclone "$@" > "$RC_OUT" 2> "$TMPD/rclone.err"; then
      case "$what" in check*) [ "$try" -eq 1 ] || say "$what: done on try $try of $RCLONE_TRIES";; *) say "$what: done on try $try of $RCLONE_TRIES";; esac
      return 0
    fi
    w=$?
    if [ "$w" -eq 124 ]; then err="it took longer than $RCLONE_TRY_MINUTES minutes and was stopped"
    else err="$(grep -E 'ERROR|Failed|error|Error' "$TMPD/rclone.err" | tail -1 | clean_line)"; [ -n "$err" ] || err="$(tail -1 "$TMPD/rclone.err" | clean_line)"; fi
    LAST_RCLONE="${err:-rclone exit $w, no message}"
    say "$what: try $try of $RCLONE_TRIES failed: $LAST_RCLONE"
    if [ "$try" -lt "$RCLONE_TRIES" ]; then say "$what: waiting $(( RETRY_WAIT * try * try )) s before try $(( try + 1 ))"; sleep "$(( RETRY_WAIT * try * try ))"; fi
  done
  return 1
}
# the alert's words for a step that failed every try
gave_up() {
  if printf '%s' "$LAST_RCLONE" | grep -qiE 'rate.?limit|RATE_LIMIT_EXCEEDED|userRateLimitExceeded|quota|too many requests|429'; then
    echo "Google Drive refused $1 because too many requests were sent in a short time (Google's rate limit), $RCLONE_TRIES tries. Nothing is wrong with the dump on the server; run the backup again later. Google's last message: $LAST_RCLONE"
  else
    echo "$1 failed $RCLONE_TRIES tries. The last message: $LAST_RCLONE"
  fi
}
GENTLE="--tpslimit 4 --transfers 2 --retries 3 --low-level-retries 10 --timeout 10m --contimeout 60s"

exec 9>"/tmp/${DB}-backup.lock"
flock -n 9 || fail "another backup run is still going"
mkdir -p "$BACKUP_DIR" || fail "cannot create $BACKUP_DIR"
t0=$(date +%s)

# 1-2. the dump, checked
sudo -u postgres pg_dump -Fc "$DB" > "$FILE.part" 2> "$TMPD/pg.err" || fail "pg_dump returned an error: $(tail -1 "$TMPD/pg.err" | clean_line)"
[ -s "$FILE.part" ] || fail "the dump is empty"
pg_restore --list "$FILE.part" > /dev/null 2>&1 || fail "pg_restore cannot read the dump"
mv "$FILE.part" "$FILE" || fail "cannot rename the dump"
SIZE=$(stat -c %s "$FILE")
say "dump $NAME: $SIZE bytes in $(( $(date +%s) - t0 )) s"

# 3. the upload, checked: rclone copy, never sync (Drive keeps everything), through rclone_try
# shellcheck disable=SC2086
rclone_try "upload to $TARGET" copy "$FILE" "$TARGET" $GENTLE || fail "$(gave_up "the upload of $NAME to $TARGET")"
rclone_try "check of $TARGET" lsjson "$TARGET/$NAME" || fail "$(gave_up "the check of $NAME on $TARGET")"
REMOTE_SIZE=$(grep -o '"Size":[0-9]*' "$RC_OUT" | head -1 | cut -d: -f2)
# (a crypt remote lists the decrypted size, so the same check holds)
[ "$REMOTE_SIZE" = "$SIZE" ] || fail "the file on $TARGET has size '${REMOTE_SIZE:-missing}', not $SIZE"
say "uploaded to $TARGET"

# 3b. F6 (owner, 2026-12-15): the uploaded files, copied (never synced: a file deleted on the server stays on Drive) to
#     $TARGET/uploads, then checked: every local file must be there with the same size. Skipped, with a line in the log, while
#     UPLOAD_DIR is not set in backups.env.
if [ -n "$UPLOAD_DIR" ]; then
  [ -d "$UPLOAD_DIR" ] || fail "UPLOAD_DIR $UPLOAD_DIR is not a folder"
  # shellcheck disable=SC2086
  rclone_try "uploads copy to $TARGET/uploads" copy "$UPLOAD_DIR" "$TARGET/uploads" $GENTLE || fail "$(gave_up "the copy of the uploads to $TARGET/uploads")"
  rclone_try "check of $TARGET/uploads" check "$UPLOAD_DIR" "$TARGET/uploads" --one-way --size-only || fail "the uploads on $TARGET/uploads do not match $UPLOAD_DIR ($LAST_RCLONE)"
  say "uploads copied to $TARGET/uploads ($(find "$UPLOAD_DIR" -type f | wc -l) files)"
else
  say "uploads not copied: UPLOAD_DIR is not set in $ENVFILE"
fi

# 3c. Build 3: the fiscal-year archive, a second copy kept apart and never pruned
if [ -n "$FY_LABEL" ]; then
  FYDIR="$BACKUP_DIR/fiscal-year/$FY_LABEL"
  mkdir -p "$FYDIR" && cp "$FILE" "$FYDIR/$NAME" || fail "cannot copy the dump into $FYDIR"
  [ "$(stat -c %s "$FYDIR/$NAME")" = "$SIZE" ] || fail "the copy in $FYDIR has the wrong size"
  # shellcheck disable=SC2086
  rclone_try "upload to $TARGET/fiscal-year/$FY_LABEL" copy "$FILE" "$TARGET/fiscal-year/$FY_LABEL" $GENTLE || fail "$(gave_up "the upload to $TARGET/fiscal-year/$FY_LABEL")"
  rclone_try "check of $TARGET/fiscal-year/$FY_LABEL" lsjson "$TARGET/fiscal-year/$FY_LABEL/$NAME" || fail "$(gave_up "the check on $TARGET/fiscal-year/$FY_LABEL")"
  FY_REMOTE_SIZE=$(grep -o '"Size":[0-9]*' "$RC_OUT" | head -1 | cut -d: -f2)
  [ "$FY_REMOTE_SIZE" = "$SIZE" ] || fail "the file on $TARGET/fiscal-year/$FY_LABEL has size '${FY_REMOTE_SIZE:-missing}', not $SIZE"
  say "fiscal-year archive $FY_LABEL: $FYDIR and $TARGET/fiscal-year/$FY_LABEL"
fi

# 4. the last 28 local dumps (the old plain .sql files keep the old 14-day rule until they are gone)
ls -1t "$BACKUP_DIR"/"${DB}"_*.dump 2>/dev/null | tail -n +$((KEEP + 1)) | xargs -r rm -f
find "$BACKUP_DIR" -maxdepth 1 -name '*.sql' -mtime +14 -delete 2>/dev/null

# 5. the stamp the Owner page reads
printf '%s\n%s\n%s\n' "$(date -Is)" "$NAME" "$SIZE" > "$STAMP" || fail "cannot write the backup stamp $STAMP"
[ -z "$BACKUP_INFO_FILE" ] || printf '%s\n%s\n' "$NAME" "$SIZE" > "$BACKUP_INFO_FILE" || fail "cannot write $BACKUP_INFO_FILE"
say "OK $NAME in $(( $(date +%s) - t0 )) s"

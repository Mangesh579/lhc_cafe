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
# The demo (DEMO_MODE, docs/ird/demo-setup.md) runs the same script with its own env file:
#   BACKUPS_ENV=/home/lhc_cafe/backups-demo.env bash /home/lhc_cafe/backups.sh
# which sets DEMO=true, DB=sulimhadesk_demo and its own BACKUP_DIR, UPLOAD_DIR, APP_ENV, STAMP and rclone REMOTE (a separate
# Google account). It refuses to run if the two disagree, or if a demo run points at production's database, folder or remote.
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
ENVFILE="${BACKUPS_ENV:-/home/lhc_cafe/backups.env}"; [ -f "$ENVFILE" ] && . "$ENVFILE"
envval() { [ -f "$APP_ENV" ] && grep -E "^$1=" "$APP_ENV" | tail -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' || true; }
STAMP_DEFAULT="$STAMP"; STAMP="$(envval BACKUP_STAMP_PATH)"; STAMP="${STAMP:-$STAMP_DEFAULT}"

# the demo's guard: checked before anything is read or written
LABEL="SulimhaDesk backup"
if [ "$DEMO" = "true" ]; then
  LABEL="SulimhaDesk DEMO backup"
  [ "$DB" = "sulimhadesk_demo" ] || { echo "REFUSED: DEMO=true but DB is '$DB', not sulimhadesk_demo"; exit 2; }
  [ "$BACKUP_DIR" != "$PROD_DIR" ] || { echo "REFUSED: the demo cannot use production's backup folder $PROD_DIR"; exit 2; }
  case "$REMOTE${CRYPT_REMOTE:+ $CRYPT_REMOTE}" in *CafeNexusBackups*|gdrive:*|"gdrive-crypt:"*) echo "REFUSED: the demo cannot use production's rclone remote or folder ($REMOTE ${CRYPT_REMOTE})"; exit 2;; esac
  case "$UPLOAD_DIR" in "$PROD_UPLOADS"/*|"$PROD_UPLOADS") echo "REFUSED: the demo cannot copy production's uploads ($UPLOAD_DIR)"; exit 2;; esac
  [ "$APP_ENV" != "/mnt/e/lhc_cafe/.env" ] || { echo "REFUSED: the demo must read its own APP_ENV, not production's .env"; exit 2; }
  [ "$STAMP" != "/mnt/e/lhc_cafe/last_backup.txt" ] || { echo "REFUSED: the demo must write its own backup stamp"; exit 2; }
elif [ "$DB" = "sulimhadesk_demo" ]; then
  echo "REFUSED: DB is sulimhadesk_demo but DEMO is not true in $ENVFILE"; exit 2
fi

NAME="${DB}_$(TZ=Asia/Kathmandu date +%Y%m%d_%H%M).dump"
FILE="$BACKUP_DIR/$NAME"
TARGET="${CRYPT_REMOTE:-$REMOTE}"
say() { echo "[$(date -Is)] $*"; }

alert() {
  local why="$1" key from to
  key="$(envval RESEND_API_KEY)"; from="$(envval RESEND_FROM_EMAIL)"; to="$(envval ADMIN_ALERT_EMAIL)"
  if [ -z "$key" ] || [ -z "$to" ]; then say "no alert sent: RESEND_API_KEY or ADMIN_ALERT_EMAIL missing in $APP_ENV"; return; fi
  curl -s -m 20 -o /dev/null -w "alert email: HTTP %{http_code}\n" https://api.resend.com/emails \
    -H "Authorization: Bearer $key" -H "Content-Type: application/json" \
    -d "{\"from\":\"${from:-noreply@example.com}\",\"to\":[\"$to\"],\"subject\":\"$LABEL FAILED ($(TZ=Asia/Kathmandu date '+%d %b %H:%M'))\",\"text\":\"The backup $NAME failed: $why. See /home/lhc_cafe/backups.log on the server. The last good backup stays as it was.\"}"
}
fail() { say "FAILED: $1"; rm -f "$FILE.part"; alert "$1"; exit 1; }

exec 9>"/tmp/${DB}-backup.lock"
flock -n 9 || fail "another backup run is still going"
mkdir -p "$BACKUP_DIR" || fail "cannot create $BACKUP_DIR"
t0=$(date +%s)

# 1-2. the dump, checked
sudo -u postgres pg_dump -Fc "$DB" > "$FILE.part" || fail "pg_dump returned an error"
[ -s "$FILE.part" ] || fail "the dump is empty"
pg_restore --list "$FILE.part" > /dev/null 2>&1 || fail "pg_restore cannot read the dump"
mv "$FILE.part" "$FILE" || fail "cannot rename the dump"
SIZE=$(stat -c %s "$FILE")
say "dump $NAME: $SIZE bytes in $(( $(date +%s) - t0 )) s"

# 3. the upload, checked (copy: Drive keeps everything)
rclone copy "$FILE" "$TARGET" --retries 3 || fail "rclone copy to $TARGET returned an error"
REMOTE_SIZE=$(rclone lsjson "$TARGET/$NAME" 2>/dev/null | grep -o '"Size":[0-9]*' | head -1 | cut -d: -f2)
# (a crypt remote lists the decrypted size, so the same check holds)
[ "$REMOTE_SIZE" = "$SIZE" ] || fail "the file on $TARGET has size '${REMOTE_SIZE:-missing}', not $SIZE"
say "uploaded to $TARGET"

# 3b. F6 (owner, 2026-12-15): the uploaded files, copied (never synced: a file deleted on the server stays on Drive) to
#     $TARGET/uploads, then checked: every local file must be there with the same size. Skipped, with a line in the log, while
#     UPLOAD_DIR is not set in backups.env.
if [ -n "$UPLOAD_DIR" ]; then
  [ -d "$UPLOAD_DIR" ] || fail "UPLOAD_DIR $UPLOAD_DIR is not a folder"
  rclone copy "$UPLOAD_DIR" "$TARGET/uploads" --retries 3 || fail "rclone copy of the uploads to $TARGET/uploads returned an error"
  rclone check "$UPLOAD_DIR" "$TARGET/uploads" --one-way --size-only > /dev/null 2>&1 || fail "the uploads on $TARGET/uploads do not match $UPLOAD_DIR"
  say "uploads copied to $TARGET/uploads ($(find "$UPLOAD_DIR" -type f | wc -l) files)"
else
  say "uploads not copied: UPLOAD_DIR is not set in $ENVFILE"
fi

# 4. the last 28 local dumps (the old plain .sql files keep the old 14-day rule until they are gone)
ls -1t "$BACKUP_DIR"/"${DB}"_*.dump 2>/dev/null | tail -n +$((KEEP + 1)) | xargs -r rm -f
find "$BACKUP_DIR" -maxdepth 1 -name '*.sql' -mtime +14 -delete 2>/dev/null

# 5. the stamp the Owner page reads
date -Is > "$STAMP" || fail "cannot write the backup stamp $STAMP"
say "OK $NAME in $(( $(date +%s) - t0 )) s"

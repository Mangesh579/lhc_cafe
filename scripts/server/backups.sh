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
set -uo pipefail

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
STAMP="$(envval BACKUP_STAMP_PATH)"; STAMP="${STAMP:-/mnt/e/lhc_cafe/last_backup.txt}"

NAME="cafenexus_$(TZ=Asia/Kathmandu date +%Y%m%d_%H%M).dump"
FILE="$BACKUP_DIR/$NAME"
TARGET="${CRYPT_REMOTE:-$REMOTE}"
say() { echo "[$(date -Is)] $*"; }

alert() {
  local why="$1" key from to
  key="$(envval RESEND_API_KEY)"; from="$(envval RESEND_FROM_EMAIL)"; to="$(envval ADMIN_ALERT_EMAIL)"
  if [ -z "$key" ] || [ -z "$to" ]; then say "no alert sent: RESEND_API_KEY or ADMIN_ALERT_EMAIL missing in $APP_ENV"; return; fi
  curl -s -m 20 -o /dev/null -w "alert email: HTTP %{http_code}\n" https://api.resend.com/emails \
    -H "Authorization: Bearer $key" -H "Content-Type: application/json" \
    -d "{\"from\":\"${from:-noreply@example.com}\",\"to\":[\"$to\"],\"subject\":\"SulimhaDesk backup FAILED ($(TZ=Asia/Kathmandu date '+%d %b %H:%M'))\",\"text\":\"The backup $NAME failed: $why. See /home/lhc_cafe/backups.log on the server. The last good backup stays as it was.\"}"
}
fail() { say "FAILED: $1"; rm -f "$FILE.part"; alert "$1"; exit 1; }

exec 9>/tmp/cafenexus-backup.lock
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
ls -1t "$BACKUP_DIR"/cafenexus_*.dump 2>/dev/null | tail -n +$((KEEP + 1)) | xargs -r rm -f
find "$BACKUP_DIR" -maxdepth 1 -name '*.sql' -mtime +14 -delete 2>/dev/null

# 5. the stamp the Owner page reads
date -Is > "$STAMP" || fail "cannot write the backup stamp $STAMP"
say "OK $NAME in $(( $(date +%s) - t0 )) s"

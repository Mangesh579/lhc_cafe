#!/usr/bin/env bash
# Backup of the live database (owner, 2026-12-03: a nightly and a midday backup). Run on the server as root by cron:
#   <min> <hour> * * * bash /mnt/e/lhc_cafe/scripts/server/backup.sh midday >> /mnt/e/lhc_cafe_backups/backup.log 2>&1
# The cron times are in the server's time zone: docs/GO-LIVE.md part 6 gives both lines for Nepal time and for UTC.
# Read-only on cafenexus (pg_dump). Keeps 14 nightly and 7 midday copies on E:, writes the stamp the Owner page reads
# (BACKUP_STAMP_PATH), and copies the nightly one to the Google Drive folder when GDRIVE_DIR is set.
set -euo pipefail
KIND="${1:-nightly}"                       # nightly | midday
OUT=/mnt/e/lhc_cafe_backups/$KIND
STAMP="${BACKUP_STAMP_PATH:-/mnt/e/lhc_cafe/last_backup.txt}"
KEEP=$([ "$KIND" = midday ] && echo 7 || echo 14)
mkdir -p "$OUT"
f="$OUT/cafenexus_$(date +%Y%m%d_%H%M).dump"
t0=$(date +%s)
sudo -u postgres pg_dump -Fc cafenexus > "$f.part"
mv "$f.part" "$f"
pg_restore --list "$f" > /dev/null            # the file is readable as a backup, or the script stops here (no stamp)
date -Is > "$STAMP"
echo "[$(date -Is)] $KIND backup $f $(du -h "$f" | cut -f1) in $(( $(date +%s) - t0 )) s"
ls -1t "$OUT"/cafenexus_*.dump | tail -n +$((KEEP + 1)) | xargs -r rm -f
if [ "$KIND" = nightly ] && [ -n "${GDRIVE_DIR:-}" ] && [ -d "$GDRIVE_DIR" ]; then cp "$f" "$GDRIVE_DIR/"; echo "copied to $GDRIVE_DIR"; fi

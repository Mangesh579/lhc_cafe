# "Back up now", the fiscal-year archive and the log archive (Build 3)

Procedure 6 ड (an authorised user backs up from the front end), 8 घ (a backup per fiscal year) and 6 ग (1) (the log archive).

## How it works

- The admin presses **Back up now** or **Fiscal-year archive** on the Owner page (Backups card). The accountant sees the card and its status, without the buttons.
- The API writes one small file, `request.json`, into the request folder. It never runs `pg_dump` and never holds its rights. The only things it writes are the type (`regular` or `fiscal_year`), the user, the time and, for a fiscal-year archive, the label of the current fiscal year (for example `2083-84`). The label comes from the server's own calendar, never from the user.
- Root's cron runs `backup-requests.sh` every minute. When a request is waiting, the script:
  - locks, so two runs never overlap;
  - checks the type and the label (only `regular` or `fiscal_year`, and only a label like `2083-84`);
  - runs the usual `backups.sh`.
- For a fiscal-year archive, `backups.sh` also copies the checked dump to:
  - `BACKUP_DIR/fiscal-year/<label>/` on the server;
  - `fiscal-year/<label>/` on Drive.
  
  Both copies are size-checked and are never pruned.
- The script writes `result.json`. The card shows it within 10 seconds: ok or failed, the time, the file, the size and the first error line.
- Each request is in the audit log (`backup_requested`).
- A second request is refused (409) while one is waiting or running.
- Folders:
  - **Production:** `/mnt/e/lhc_cafe/backup_requests`. This is the default: the folder next to `BACKUP_STAMP_PATH`, or `BACKUP_REQUEST_DIR` in `.env`.
  - **The demo:** `/mnt/e/sulimhadesk_demo/backup_requests`, next to its own stamp. The demo API refuses production's folder, and so does the watcher.

## 1. Copy the scripts (WSL, as root)

```bash
cd /mnt/e/lhc_cafe
cp scripts/server/backups.sh scripts/server/backup-requests.sh scripts/server/test-backup-requests.sh /home/lhc_cafe/
chmod 700 /home/lhc_cafe/backups.sh /home/lhc_cafe/backup-requests.sh /home/lhc_cafe/test-backup-requests.sh
bash /home/lhc_cafe/test-backup-requests.sh        # ends with: all passed (23 checks)
command -v node                                     # a path; cron's PATH may not have it, see below
```

The watcher needs `node` to read the request safely. Cron runs with a short PATH. Put the full path from `command -v node` into `/home/lhc_cafe/backups.env` as `NODE=/full/path/to/node`, and into `backups-demo.env` for the demo.

## 2. The request folders

The API runs as root under PM2, and so does root's cron. The folder belongs to root and nobody else:

```bash
mkdir -p /mnt/e/lhc_cafe/backup_requests
chmod 770 /mnt/e/lhc_cafe/backup_requests
mkdir -p /mnt/e/sulimhadesk_demo/backup_requests           # only if the demo is installed
chmod 770 /mnt/e/sulimhadesk_demo/backup_requests
ls -ld /mnt/e/lhc_cafe/backup_requests                      # drwxrwx--- (on /mnt/e WSL may show other bits; it is root's)
```

The demo's `backups-demo.env` must add:

```
BACKUP_REQUEST_DIR=/mnt/e/sulimhadesk_demo/backup_requests
NODE=/full/path/to/node
```

The demo's app env (`/mnt/e/sulimhadesk_demo/.env`) must have `BACKUP_STAMP_PATH=/mnt/e/sulimhadesk_demo/last_backup.txt`. Without it, the demo's card says "Backups from the app are not set up on this server yet", and the demo never falls back to production's folder.

## 3. The cron lines

`sudo crontab -e`, then add:

```
* * * * * bash /home/lhc_cafe/backup-requests.sh >> /home/lhc_cafe/backup-requests.log 2>&1
* * * * * bash /home/lhc_cafe/backup-requests.sh /home/lhc_cafe/backups-demo.env >> /home/lhc_cafe/backup-requests-demo.log 2>&1
```

The second line is for the demo only. With no request waiting, a run ends at once and writes nothing. The twice-daily backup lines stay as they are.

## 4. Test it with the button

1. Sign in as the admin. Open the Owner page, then the Backups card, then **Back up now**.
2. The card shows "Waiting to start". Within a minute it shows "Running", then "Done" with the time and the size.
3. Check it on the server:

```bash
tail -5 /home/lhc_cafe/backup-requests.log        # "starting a regular backup with /home/lhc_cafe/backups.env", then "done: cafenexus_….dump"
cat /mnt/e/lhc_cafe/backup_requests/result.json    # "status":"ok", "file":"cafenexus_….dump"
cat /mnt/e/lhc_cafe/last_backup.txt                # line 1 the time, line 2 the file, line 3 the size
```

4. Press **Fiscal-year archive** once. This is the end-of-year step: run it after the year's last day is posted, and again after the year is closed. Check it:

```bash
ls -l /home/lhc_cafe/backups/fiscal-year/2083-84/  # the dump
rclone ls gdrive:CafeNexusBackups/fiscal-year/2083-84
```

Use the folder and the remote from `backups.env` if yours differ.

If the card stays on "Waiting to start" for more than 2 minutes, the cron line is missing or `node` was not found. Look in `backup-requests.log`.

## 5. The log archive (WAL), an owner step, not part of the deploy

Do this at a quiet hour, after a backup. Claude has not run any of it. It is procedure-compliance.md Task 2a, with the corrected `archive_command`. The old one could leave a half-written file under the final name if gzip was interrupted. Then PostgreSQL would never retry it, because `test ! -f` would see the file.

```bash
# 0. The present state
sudo -u postgres psql -XAtc "SHOW archive_mode; SHOW wal_level; SHOW archive_command;"     # off / replica / (disabled)

# 1. The folder, readable by postgres only
sudo mkdir -p /var/lib/postgresql/wal_archive
sudo chown postgres:postgres /var/lib/postgresql/wal_archive
sudo chmod 700 /var/lib/postgresql/wal_archive

# 2. Switch archiving on: write to .tmp, then rename, so a finished name is always a whole file
sudo -u postgres psql -XAc "ALTER SYSTEM SET archive_mode = 'on';"
sudo -u postgres psql -XAc "ALTER SYSTEM SET archive_command = 'test ! -f /var/lib/postgresql/wal_archive/%f.gz && gzip -c %p > /var/lib/postgresql/wal_archive/%f.gz.tmp && mv /var/lib/postgresql/wal_archive/%f.gz.tmp /var/lib/postgresql/wal_archive/%f.gz';"
sudo -u postgres psql -XAc "ALTER SYSTEM SET archive_timeout = '1h';"

# 3. archive_mode needs a restart of PostgreSQL, then of the API (and the demo's, if it runs)
sudo service postgresql restart
pm2 restart cafe-nexus-api

# 4. Check: one segment out, no failures
sudo -u postgres psql -XAtc "SHOW archive_mode;"                                           # on
sudo -u postgres psql -XAtc "SELECT pg_switch_wal();"
sudo -u postgres psql -XAtc "SELECT archived_count, failed_count FROM pg_stat_archiver;"   # archived_count >= 1, failed_count 0
ls -la /var/lib/postgresql/wal_archive | tail -3                                           # …gz files, no .tmp left

# 5. A base backup to replay the archive on (weekly)
sudo -u postgres pg_basebackup -D /var/lib/postgresql/base_$(date +%Y%m%d) -Ft -z -P
```

Copy the archive to Drive with `rclone copy` (never `sync`), for example from root's crontab once an hour:

```
5 * * * * rclone copy /var/lib/postgresql/wal_archive gdrive:CafeNexusBackups/wal_archive --exclude "*.tmp" >> /home/lhc_cafe/wal-copy.log 2>&1
```

A recovery uses `restore_command = 'gunzip -c /var/lib/postgresql/wal_archive/%f.gz > %p'`. Rehearse it once on a test copy before relying on it. Keep the archive back to the oldest base backup that is kept.

The demo database is in the same PostgreSQL cluster. Its changes are in the same WAL, so nothing is added for it.

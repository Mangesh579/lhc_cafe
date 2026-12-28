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
cp scripts/server/backups.sh scripts/server/backup-requests.sh scripts/server/test-backup-requests.sh scripts/server/test-backups.sh /home/lhc_cafe/
chmod 700 /home/lhc_cafe/backups.sh /home/lhc_cafe/backup-requests.sh /home/lhc_cafe/test-backup-requests.sh /home/lhc_cafe/test-backups.sh
bash /home/lhc_cafe/test-backup-requests.sh        # ends with: all passed (23 checks)
bash /home/lhc_cafe/test-backups.sh                # ends with: all passed (38 checks); fakes only, no database, Drive or email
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

The archive is copied to Drive once an hour, encrypted, by `scripts/server/wal-copy.sh` (`rclone copy`, never `sync`; a lock,
retries, one OK or FAILED line per run in `/home/lhc_cafe/wal-copy.log`; docs/server/backup-watch.md). Root's crontab:

```
5 * * * * bash /mnt/e/lhc_cafe/scripts/server/wal-copy.sh >> /home/lhc_cafe/wal-copy.log 2>&1
```

Until 28 Dec 2026 the line was the bare, unencrypted
`5 * * * * rclone copy /var/lib/postgresql/wal_archive gdrive:CafeNexusBackups/wal_archive --exclude "*.tmp" >> /home/lhc_cafe/wal-copy.log 2>&1`.

**The Drive copy so far (the owner's word, recorded 28 Dec 2026):** it failed on 22 runs between 19 Dec 2026 05:06 UTC and
22 Dec 2026 10:05 UTC, because the Drive login had stopped working; it was repaired on 22 Dec. On 28 Dec the Drive copy matched the
server's archive: 170 of 170 files, 63 MiB. The server's own archive was not affected. That copy went to `gdrive:` and is **not
encrypted**; the owner keeps it (decision of 28 Dec 2026), and it is no longer added to.

**Encrypted since 28 Dec 2026 (the owner's word):** the copy goes hourly to `gdrive-crypt:wal_archive` by wal-copy.sh. A one-time
copy of 172 files (65.6 MiB) was made first, and `rclone cryptcheck` reported 0 differences, 172 matching. Counted from the
files, the archive holds segments 31 onward with no gap (170 segments at 16:03 Nepal time, 172 at 17:30). `pg_stat_archiver`'s
counter was reset on 25 Dec 2026 04:59 UTC, so it shows lower numbers than the files; count the files. A failed copy, or none
in 3 hours of server time, is a warning in `/home/lhc_cafe/health.log` and an email (once when it starts, once when it clears).

A recovery uses `restore_command = 'gunzip -c /var/lib/postgresql/wal_archive/%f.gz > %p'`. Rehearse it once on a test copy before relying on it. Keep the archive back to the oldest base backup that is kept.

The demo database is in the same PostgreSQL cluster. Its changes are in the same WAL, so nothing is added for it.

## 6. Alerts, the log and Google's rate limit (2026-12-22)

What went wrong on 21 Dec 2026: the 14:00 run failed on Google's rate limit (`RATE_LIMIT_EXCEEDED`), and its alert email never
arrived. The app's `.env` on the E: drive had Windows line endings, so every value backups.sh read from it ended in an invisible
`\r`. The alert's JSON was then invalid, and Resend answered HTTP 400 "Request body must be valid JSON".

What backups.sh does now:

- It reads `backups.env` and the app's `.env` line by line and never runs them as a script. It removes `\r`, spaces around a
  value, one pair of quotes and an unquoted ` # comment`. A setting it does not use is named on a `note:` line in the log.
- The alert's text is escaped JSON, and the Resend key is sent in a header file, not on the command line. The log gets the HTTP
  status and Resend's answer, with any key or e-mail address shown as `<key hidden>` / `<address hidden>`.
- A failed alert never hides the backup's result: the `FAILED:` line is written first and the run still ends with exit 1.
- Every rclone step is tried 3 times (`RCLONE_TRIES`). It waits 1, then 4 minutes between tries (`RETRY_WAIT=60` seconds x 1, x 4).
  The copies are gentler on Google (`--tpslimit 4 --transfers 2`, rclone's own 3 retries, `--timeout 10m`), and each try is
  stopped after 45 minutes (`RCLONE_TRY_MINUTES`). The log says which try worked.
- Every run writes the same lines to `/home/lhc_cafe/backups.log`: from cron, by hand, or from Back up now. The demo writes to
  `backups-demo.log` and is refused production's log. A cron run already appends to the log, so its lines are not written twice.

### Test the alert email

```bash
ALERT_TEST=1 bash /home/lhc_cafe/backups.sh
tail -3 /home/lhc_cafe/backups.log
```

It sends one email, "SulimhaDesk backup: alert test (...)", to ADMIN_ALERT_EMAIL, and takes no backup. The last lines say
`alert email: HTTP 200: {"id":"..."}` and `alert test: sent (HTTP 200); no backup taken`. Any other status, with Resend's message
after it, means the email did not go: the message says why (a wrong key, a sender domain not verified, invalid JSON). The demo:
`ALERT_TEST=1 BACKUPS_ENV=/home/lhc_cafe/backups-demo.env bash /home/lhc_cafe/backups.sh`.

### Read backups.log

```bash
grep -E 'start:|OK |FAILED|alert' /home/lhc_cafe/backups.log | tail -12
```

| Line | Means |
|---|---|
| `start: cron run by root, cafenexus_20261222_1400.dump` | a run began: `cron`, `manual` (typed in a terminal) or `Back up now (request from the app)`, and who started it |
| `dump ...: N bytes in N s` | the dump is made and checked |
| `upload to gdrive:CafeNexusBackups: done on try 1 of 3` | the Drive copy worked, on that try |
| `... try 1 of 3 failed: <rclone's message>` then `waiting 60 s before try 2` | Google refused that try; the script waits and tries again |
| `OK cafenexus_....dump in N s` | the run finished; the Owner page shows the backup as fresh |
| `FAILED: ...` | the run stopped; nothing after it was done, and the last good backup stays as it was |
| `alert email: HTTP 200: ...` | the failure email went out; any other status says Resend's reason |
| `alert email: not sent: ...` | no key or address in the app's `.env`, or no answer from Resend |
| `note: ... settings backups.sh does not use: X` | a line in backups.env backups.sh ignores (a typing mistake?) |

### On a rate-limit failure

The alert reads "Google Drive refused the upload ... because too many requests were sent in a short time (Google's rate
limit), 3 tries ... Google's last message: ...". The dump itself is fine and stays on the server.

1. Wait 30 minutes, then run it again by hand: `bash /home/lhc_cafe/backups.sh` (it ends with `OK ...`; the run is in the log as
   `manual`). Or press Back up now on the Owner page.
2. If it fails again, check that nothing else is using the same Google account at that time (the demo runs at minute 45, the
   WAL copy at minute 5), and look at `rclone about gdrive:` to see that the account still works.
3. If the rate limit keeps coming back, give rclone its own Google API client id (`rclone config`, the remote's `client_id` and
   `client_secret`): the shared default id is the usual cause of rate limits.

## 7. The Google account (the owner's word, recorded 28 Dec 2026)

- Every backup (the live database, the uploads, the demo) goes to a dedicated Google account with its own Google Cloud project
  and a new client secret. The earlier client secret and login, which had been exposed, were replaced; the old personal
  account's access was removed.
- Restore timing, one rehearsal, 28 Dec 2026: the encrypted Drive copy of the live database (a 2.5 MB dump) took 4 s to download
  and 9 s to restore; the counts of orders, the audit log, bill prints and reservations matched live.
- The earlier unencrypted copies still exist in the old personal Drive; the server can no longer reach them.
- The log archive's Drive copy (part 5) is still not encrypted.

### The rule for the .env

Do not edit `artifacts/api-server/.env` (or `backups.env`) on Windows unless the editor keeps LF line endings (VS Code shows
"LF" or "CRLF" in the status bar; click it to change). The safe way is to edit it in WSL with `nano`. After any edit, check it, and
repair it if needed:

```bash
grep -c $'\r' /mnt/e/lhc_cafe/artifacts/api-server/.env     # 0 is right
sed -i 's/\r$//' /mnt/e/lhc_cafe/artifacts/api-server/.env  # removes them (keep a copy first: cp .env .env.before-lf)
```

backups.sh copes with `\r` now, but other readers of the file may not.

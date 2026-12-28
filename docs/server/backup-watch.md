# Backup watch: the log archive copy, the weekly restore rehearsal and their warnings (2026-12-28)

Branch `backup-watch`. Server scripts and docs only: no app code, no migration, no SQL that writes. Claude has not run any of
this on the server. Every command below is run as root on the server, in this order.

## What changes

| Script | What it does |
|---|---|
| `scripts/server/wal-copy.sh` (new) | The hourly copy of `/var/lib/postgresql/wal_archive` to **`gdrive-crypt:wal_archive`** (encrypted), with a lock, retries and one line per run in `/home/lhc_cafe/wal-copy.log`. Replaces the bare `rclone copy … gdrive:CafeNexusBackups/wal_archive` cron line, which was unencrypted and printed nothing, so 22 failed runs (19-22 Dec 2026) went unseen. |
| `scripts/server/rehearsal.sh weekly` (new mode) | Runs the existing `restore-drive` from `gdrive-crypt:`, judges it PASS / WARN / FAIL, writes one line to `/home/lhc_cafe/rehearsal.log`, then drops `cafenexus_restore_test`. |
| `scripts/server/healthcheck.sh` (extended) | Also watches the copy, PostgreSQL's archiver and the rehearsal, writes a warning line to `health.log` once per problem, and emails it (once when it starts, once when it clears). |
| `deploy.sh` | The health check waits quietly up to 60 s and prints one line. |

### The three new cron lines (root's crontab; the server clock is UTC)

```
5 * * * * bash /mnt/e/lhc_cafe/scripts/server/wal-copy.sh >> /home/lhc_cafe/wal-copy.log 2>&1
30 4 * * 6 bash /mnt/e/lhc_cafe/scripts/server/rehearsal.sh weekly >> /home/lhc_cafe/rehearsal.log 2>&1
```
The first replaces the old `5 * * * * rclone copy /var/lib/postgresql/wal_archive gdrive:CafeNexusBackups/wal_archive …` line.
The second is new: Saturday 04:30 UTC = 10:15 Nepal. `healthcheck.sh` keeps its existing line
(`*/5 * * * * bash /mnt/e/lhc_cafe/scripts/server/healthcheck.sh >> /home/lhc_cafe/health.log 2>&1`); it picks up the new checks
with the deploy, so that line does not change. `:05 UTC` is `:50` Nepal time.

### The status files

| File | Written by | Holds |
|---|---|---|
| `/home/lhc_cafe/wal-copy.log` | wal-copy.sh, every run | `[time] OK <n> files copied in <s> s`, or `[time] FAILED after <s> s: <rclone's error>`, or `[time] SKIPPED: the previous run is still going` |
| `/home/lhc_cafe/wal-copy.status` | wal-copy.sh, only on OK | the time of the last good copy |
| `/home/lhc_cafe/rehearsal.log` | rehearsal.sh weekly | the restore's own lines, then one result line: `<time> PASS dump=<name> size=<bytes> download_s=<s> restore_s=<s> total_s=<s> reason="…"` (PASS, WARN or FAIL) |
| `/home/lhc_cafe/rehearsal.status` | rehearsal.sh weekly, on PASS or WARN | line 1 the time, line 2 the dump's name |
| `/home/lhc_cafe/health-state/` | healthcheck.sh | one small file per problem that is warned about now (its start time), and `alert-email-failed` while the alert email does not go through. Empty when all is well. |

No script prints or logs the rclone config, a token or a key; rclone's error lines are cut to 300 characters with anything
that looks like a token or password replaced by `<hidden>`.

### What each warning in health.log means

Each problem writes one `WARNING:` line to `/home/lhc_cafe/health.log` when it starts and one `recovered: <name>` line when it
clears; nothing in between. Read them with `grep -E 'WARNING|recovered|alert email' /home/lhc_cafe/health.log | tail`.

**The email.** Each of those two lines is also emailed, once, to the address backups.sh's failure email goes to: Resend, with
`RESEND_API_KEY`, `RESEND_FROM_EMAIL` and `ADMIN_ALERT_EMAIL` from the app's `.env` (`APP_ENV`, which `/home/lhc_cafe/backups.env`
may name; by default `/mnt/e/lhc_cafe/.env`), read line by line as backups.sh reads them. Neither the key nor the address is
printed, logged or put in the email.
- Subjects: `SulimhaDesk server warning: <name>` and `SulimhaDesk server recovered: <name>`, where `<name>` is
  `wal-copy-failed`, `wal-copy-stale`, `wal-archiver-failing`, `rehearsal-failed` or `rehearsal-stale`.
- Body: the same line as in health.log, the server time in UTC and Nepal time, and "What to check: docs/server/backup-watch.md,
  "What each warning in health.log means" (on the server: /mnt/e/lhc_cafe/docs/server/backup-watch.md), and
  /home/lhc_cafe/health.log."
- Never every 5 minutes: the mail goes with the line, and the line is written once per problem (the `health-state/` files).
  The night the PC is off sends nothing: the 3-hour clock starts at boot, so there is no warning in the morning and so no
  "recovered" mail; a problem still open at shutdown keeps its state file (on disk, not in /tmp) and is not mailed again.
- If the email fails (no key or address, Resend not answering within 10 s, or an HTTP error), the WARNING or recovered line is
  still in health.log, the check carries on, and one line says so: `alert email: not sent (<why>); the lines above stay in
  health.log`. It is written once until a mail goes through again. A mail that failed is not sent again later.
- The API's own lines (`healthz failed once`, `healthz failed twice: pm2 restart …`) are not emailed; the external uptime
  checker covers the API.
- To see it work once: the optional drill in step (e) sends a warning mail and a recovered mail.

| Line | Meaning | What to do |
|---|---|---|
| `WARNING: the log archive's Drive copy FAILED: …` | The last wal-copy.sh run failed (newer than the last OK). Usually the Drive login. | `tail -3 /home/lhc_cafe/wal-copy.log`; if it says token or login: `rclone config reconnect gdrive:`, then `bash /mnt/e/lhc_cafe/scripts/server/wal-copy.sh`. Recovers on the next OK. |
| `WARNING: no successful log archive Drive copy for over 3 hours of server time …` | No OK for 3 hours while the PC was on (the night it is switched off does not count: the clock starts at boot or at the last OK, whichever is later). The cron line may be missing, or every run fails or is SKIPPED. | `crontab -l \| grep wal-copy`, `tail -5 /home/lhc_cafe/wal-copy.log`. |
| `WARNING: PostgreSQL could not archive a log file (<segment> at <time>) …` | `pg_stat_archiver` shows a failure newer than the last archived file: `archive_command` failed (disk full, folder permissions). The server's own archive is behind. | `sudo -u postgres psql -XAtc "SELECT * FROM pg_stat_archiver"`, `df -h /var/lib/postgresql`, `ls -la /var/lib/postgresql/wal_archive \| tail -3`. Recovers when PostgreSQL archives again (it retries by itself). |
| `WARNING: the weekly restore rehearsal FAILED: …` | The last result line in rehearsal.log is FAIL; the reason follows. | `tail -20 /home/lhc_cafe/rehearsal.log`. Fix, then run it by hand (step R2). |
| `WARNING: no restore rehearsal PASS for over 9 days …` | No PASS or WARN in 9 days: a Saturday was missed twice (PC off at 10:15) or it fails. | Run it by hand (step R2). |

The copy checks start with wal-copy.sh's first run, the rehearsal checks with the first weekly run, so the deploy alone adds
no warning. A WARN rehearsal (restored and counted fine, but over the 30-minute target) counts as a pass for these checks; the
line in rehearsal.log says WARN.

## The owner's steps, in order

### 0. Deploy and check the starting point
```bash
cd /mnt/e/lhc_cafe && bash deploy.sh
```
Expected: the usual steps, then `✅ healthy after N s` (N is usually 2 to 10). The health check now waits up to 60 s and no
longer prints a curl error per try.
```bash
rclone listremotes                       # lists the remote NAMES only; expected to include gdrive: and gdrive-crypt:
date; cat /etc/timezone                  # expected: a time ending UTC, and Etc/UTC
crontab -l | grep -c CRON_TZ             # expected: 0 (cron uses the server clock, UTC, as every line assumes)
ls -l /mnt/e/lhc_cafe/scripts/server/wal-copy.sh   # expected: the file is there
```

### (a) Keep the crontab as it is now
```bash
crontab -l > /root/crontab.before_walcopy
grep -c . /root/crontab.before_walcopy                       # expected: the number of lines crontab -l shows
grep wal_archive /root/crontab.before_walcopy                # expected: the old line, 5 * * * * rclone copy … gdrive:CafeNexusBackups/wal_archive …
```
To undo everything later: `crontab /root/crontab.before_walcopy`.

### (b) One copy of the existing files to the encrypted remote
```bash
rclone copy /var/lib/postgresql/wal_archive gdrive-crypt:wal_archive --exclude "*.tmp" --progress
```
Expected: the progress ends with `Transferred: … 100%`, `Errors: 0`, and `Transferred: N / N, 100%` where N is the number of
archive files (about 170 on 28 Dec plus the files since; about 63 MiB plus about 6 MiB a day). It only adds files; it deletes
nothing on either side. `gdrive:CafeNexusBackups/wal_archive` (the old, unencrypted copy) is not touched by this or any later
step; whether to delete it is the owner's decision, later.

### (c) Prove it
```bash
rclone cryptcheck /var/lib/postgresql/wal_archive gdrive-crypt:wal_archive --exclude "*.tmp"
```
Expected, at the end: `0 differences found` and `N matching files`. (`--exclude "*.tmp"` because a file PostgreSQL is writing at
that second is named `.tmp` and is never copied.) If it reports a file missing on the remote, a new segment was archived since
(b): run (b) again, then (c).
```bash
find /var/lib/postgresql/wal_archive -maxdepth 1 -type f -name '*.gz' | wc -l     # expected: N
rclone lsf gdrive-crypt:wal_archive --files-only | grep -c '\.gz$'                 # expected: the same N
du -sh /var/lib/postgresql/wal_archive; rclone size gdrive-crypt:wal_archive      # expected: about the same size (rclone gives the decrypted size)
```

### (d) Replace the cron line
First one run by hand:
```bash
bash /mnt/e/lhc_cafe/scripts/server/wal-copy.sh
cat /home/lhc_cafe/wal-copy.status
```
Expected: one line `[2026-…] OK 0 files copied in N s` (or a small number, if a segment came since (b)), then the time.
Then `crontab -e`: delete the line `5 * * * * rclone copy /var/lib/postgresql/wal_archive gdrive:CafeNexusBackups/wal_archive --exclude "*.tmp" >> /home/lhc_cafe/wal-copy.log 2>&1` and put this line in its place:
```
5 * * * * bash /mnt/e/lhc_cafe/scripts/server/wal-copy.sh >> /home/lhc_cafe/wal-copy.log 2>&1
```
Check:
```bash
crontab -l | grep -n wal          # expected: exactly one line, the wal-copy.sh line
diff <(crontab -l) /root/crontab.before_walcopy    # expected: only the old line out and the new line in
```

### (e) After the next run (:05 UTC, :50 Nepal)
```bash
tail -3 /home/lhc_cafe/wal-copy.log      # expected: a new [time] OK <n> files copied in <s> s line from :05
cat /home/lhc_cafe/wal-copy.status       # expected: that run's time
tail -5 /home/lhc_cafe/health.log        # expected: no WARNING line
ls /home/lhc_cafe/health-state 2>/dev/null   # expected: nothing (no problem being warned about)
```
Optional, to see the warning work once (it writes one FAILED line to the real log on purpose):
```bash
WAL_DEST=no-such-remote:wal_archive bash /mnt/e/lhc_cafe/scripts/server/wal-copy.sh; tail -1 /home/lhc_cafe/wal-copy.log   # FAILED … didn't find section in config file
bash /mnt/e/lhc_cafe/scripts/server/healthcheck.sh         # expected: [time] WARNING: the log archive's Drive copy FAILED: …, and the mail "SulimhaDesk server warning: wal-copy-failed" arrives
bash /mnt/e/lhc_cafe/scripts/server/healthcheck.sh         # expected: nothing (once per problem)
bash /mnt/e/lhc_cafe/scripts/server/wal-copy.sh            # OK …
bash /mnt/e/lhc_cafe/scripts/server/healthcheck.sh         # expected: [time] recovered: wal-copy-failed (warned since …), and the mail "SulimhaDesk server recovered: wal-copy-failed"
```
(Run by hand like this the lines go to the screen, not to health.log; cron's run writes them to health.log.)

### R1. The weekly restore rehearsal: what it will restore
```bash
rclone lsf gdrive-crypt: --files-only | grep -E '^cafenexus.*\.(dump|sql)$' | sort | tail -2
```
Expected: the two newest dumps, e.g. `cafenexus_20261228_1400.dump`. The newest is the one restored.

### R2. Run it once by hand (before the first Saturday)
Not between 21:30 and 22:10 Nepal time (it refuses), and it waits for a running backup to finish (up to 30 minutes). It
never writes to `cafenexus`: it only creates and drops `cafenexus_restore_test` (today's leftover copy is dropped by it too,
unless a session is connected to it).
```bash
bash /mnt/e/lhc_cafe/scripts/server/rehearsal.sh weekly >> /home/lhc_cafe/rehearsal.log 2>&1; echo "exit $?"
tail -9 /home/lhc_cafe/rehearsal.log
cat /home/lhc_cafe/rehearsal.status
sudo -u postgres psql -XAtc "SELECT count(*) FROM pg_database WHERE datname = 'cafenexus_restore_test'"
```
Expected: `exit 0`; the restore's lines (download, restore, six tables "restored X (live now Y …)"), then
`<time> PASS dump=cafenexus_….dump size=<about 2500000> download_s=<about 4> restore_s=<about 9> total_s=<about 20> reason="6 key tables restored, none empty, none above live"`;
the status file with that time and dump name; `0` (the scratch database is gone). The downloaded dump is deleted from
`/mnt/e/lhc_cafe_rehearsal/from-drive/` (Drive keeps it).

### R3. Add the Saturday line
`crontab -e`, add:
```
30 4 * * 6 bash /mnt/e/lhc_cafe/scripts/server/rehearsal.sh weekly >> /home/lhc_cafe/rehearsal.log 2>&1
```
Check: `crontab -l | grep rehearsal` shows it. The next Saturday after 10:15 Nepal: `grep -E ' (PASS|WARN|FAIL) dump=' /home/lhc_cafe/rehearsal.log | tail -2`.

## What PASS, WARN and FAIL mean
- **PASS**: restore-drive exited 0; each of orders, journal_entries, journal_lines, audit_log, bill_print_logs and
  hotel_reservations that has rows live has rows restored; no restored count is above live (the dump is older, so restored
  counts are equal or lower); the whole run took under 30 minutes.
- **WARN**: as PASS but over 30 minutes.
- **FAIL**: anything else: no dump on the remote, the download or restore failed, a key table restored empty, a count above
  live, a backup still running after 30 minutes, started between 21:30 and 22:10 Nepal, or the scratch database could not be
  dropped (a session was connected to it: it is kept, and the reason says so).

While the rehearsal runs it holds backups.sh's lock (`/tmp/cafenexus-backup.lock`), so no backup runs beside it. A "Back up now"
pressed in the app during those few minutes is refused by backups.sh with its usual "another backup run is still going"
failure (and its email); press it again afterwards.

## Findings (not changed)
- **Pruning of the local archive:** nothing prunes `/var/lib/postgresql/wal_archive`. No script in the repository deletes from
  it, the documented steps (docs/ird/backup-now.md part 5) say only "keep the archive back to the oldest base backup that is
  kept", and nothing prunes the base backups in `/var/lib/postgresql/base_YYYYMMDD` either. Claude cannot see the server, so
  check for anything outside the repository: `crontab -l | grep -iE 'wal|archive|base_'` and `ls /var/lib/postgresql`.
- **Disk per week:** from the owner's figures (archiving started 18 Dec 2026; 170 files, 63 MiB on 28 Dec) about 17 files and
  6 MiB a day, so about **120 files and 44 MiB a week** (about 2.3 GB a year), with `archive_timeout = 1h` making at least one
  file an hour while the PC is on. Drive grows the same (copy, never sync). Measure it on the server:
  `find /var/lib/postgresql/wal_archive -name '*.gz' -mtime -7 -printf '%s\n' | awk '{n++; s+=$1} END {printf "%d files, %.1f MiB in 7 days\n", n, s/1048576}'`.
- **GO-LIVE.md part 8** said "Uptime checker plus the server health check (emails on failure)". The server health check never
  emailed before this branch: it only wrote health.log. Corrected: the uptime checker emails on `/api/healthz`; the health
  check's API restart is logged only; its backup-watch warnings are emailed from this deploy on.

## Pack wording once this runs (docs/ird and the packs are not changed by this branch)
- `scripts/ird/build_pack.py` line 567, "Backup checked by": "… a restore of a backup on a spare copy every week" becomes true
  as an automatic weekly rehearsal after the first Saturday PASS. Suggested: "… a restore of the newest encrypted Drive backup
  into a scratch database every Saturday (rehearsal.sh weekly), timed and checked against live row counts, the result logged
  and watched by the server's health check".
- line 569, "Restore test on record": "Server timing, one rehearsal, 28 Dec 2026: …" can name the weekly rehearsal and the
  latest PASS line (dump, size, download and restore seconds).
- line 150-153 (wal_archive_on, done text): "A copy of the archive is sent to Google Drive every hour with rclone copy." becomes
  "… every hour, encrypted (rclone crypt), by wal-copy.sh; each run is logged and a failed copy, or none in 3 hours, is warned
  about"; and "The Drive copy of the log archive is not encrypted yet." is no longer true from step (d) (keep that the
  earlier, unencrypted copy is still in gdrive:CafeNexusBackups/wal_archive until the owner deletes it).
- line 490 (cloud services table, Google Drive): "The database dumps (…)" could add "and the log archive (encrypted)".
- docs/ird/owner-fill-in.md section 5 item 4 ("The Drive copy of the log archive is still not encrypted") and
  docs/ird/backup-now.md part 5 (the old cron line, "**not encrypted**", "the cron line writes no alert of its own") need
  rewording to the new line and the health.log warning.

## Tests (on a PC, never on the server)
- `bash scripts/server/test-wal-copy.sh`: real rclone, a local folder with a crypt remote over it (18 checks).
- `bash scripts/server/test-healthcheck.sh`: fake curl (the API and Resend), pm2 and psql; needs python3 (48 checks: the 28 of
  the warnings, then the email: sent once at a warning and once at recovery, no repeat on the next runs, none from the
  nightly shutdown, the key only in the request's header file, a failed mail written once without stopping the check).
- `TEST_PG_PORT=<port> bash scripts/server/test-rehearsal.sh`: a throwaway PostgreSQL and the real rclone with a crypt remote
  (18 checks). It refuses to run where a `cafenexus` database exists.

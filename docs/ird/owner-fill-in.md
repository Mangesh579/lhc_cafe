# SulimhaDesk IRD pack: what the owner fills in

Every [square bracket] left in SulimhaDesk_IRD_Submission_Pack_b8.docx (Build 8, 2026-12-18; the same 14 as Build 7 after addendum 4) is listed here, word for word, grouped
by who finds it: 14 in all. `scripts/ird/check_pack.py` fails if the pack has a bracket this file does not list. (28 Dec 2026: the
restore timing in 2.4 is now filled in `scripts/ird/build_pack.py`, so the next rebuild leaves 13; the b8 pack is not rebuilt and
still shows it, so its row stays below.) Fill each in on the
printed pack (or in `scripts/ird/build_pack.py` and rebuild), or strike the line.

Filled in by Build 6 from the owner's facts: the producer, the applicant (Sulimha Durbar, Sulimha-16, Pimbahal, Patan, PAN/VAT
108826304), the server hours (07:00 to 23:00 Nepal time) and the backup times (14:00 and 22:00 Nepal time).

Filled in by Build 7 from the owner's answers of 2026-12-18 (section 4 has the details): the server's place, the app's web address,
the machine and its disks, where the database is, the versions, power, internet, the devices, the printers, how the server is
switched off and on, and the administrator with a second person. Addendum 4 (2026-12-18): the tax office (Inland Revenue Office,
Lalitpur-2, near Patan Hospital, Lagankhel), the VAT registration date (23 Mangsir 2083, 9 December 2026: the certificate prints
23/08/2083 BS, checked with the app's converter `nepali-date-converter`), the weekly restore (the administrator or the second
contact, whose name comes from `scripts/ird/private-facts.json`), and the retention sentence (Part 1, clause 4).

## 1. Signing and sending (every letter: Parts 0a to 0d, Part 1)

| Bracket | Where | Where the owner finds it |
|---|---|---|
| `[date, BS and AD]` | Every letter | The day of signing |
| `[signer's full name]`, `[designation]` | 0b, 0d, Part 1 | Sulimha Durbar's proprietor, partner or director |
| `[signature]`, `[office stamp]` | Under every letter (and the footer of every page) | By hand |
| `[Letterhead: Sulimha Durbar, Sulimha-16, Pimbahal, Patan, Nepal. PAN/VAT 108826304]` | Top of 0b, 0d, Part 1 | Print these pages on Sulimha's letterhead and strike the line |
| `[attach]` | Cover 1, Cover 2, 0a, 0b | The producer's PAN certificate and tax clearance certificate (Cover 1, 0a); Sulimha's PAN/VAT certificate (Cover 2, 0b) |

## 2. From IRD and the tax office

| Bracket | Where | Where the owner finds it |
|---|---|---|
| `[listing date and reference, once IRD lists the software]` | 0b | IRD's answer to the listing (Cover 1). Send Cover 2 only after it |
| `[owner to confirm with the office what each pen drive must hold]` | Cover 2, 0b | Ask the office. The pack puts the Part 4 sample files and `demo/sample-invoices.xlsx` on each |

## 3. The release (after every build is merged)

| Bracket | Where | Where the owner finds it |
|---|---|---|
| `[release day and commit, from the About screen once the release is tagged]` | Title page, 0a, 0b, Part 1, Part 3.1 | The owner tags the release (not done by any build), deploys, and copies the About line (Settings > About). The migration number (060) is already filled in |

## 4. The server: filled in (Build 7), and how to check it again

No bracket is left here. The pack states only what the owner gave on 2026-12-18 (Parts 0d and 2.5):

- Place: the ground-floor lobby reception of Sulimha Durbar, Sulimha-16, Pimbahal, Patan; the PC is protected by a Windows password
  and locked when nobody is at the desk. It is also the hotel desk's billing PC.
- The app's web address: https://lhc-cafe-lhc-cafe.vercel.app/ (the owner checked it is the production site, no demo band).
- Machine: a desktop PC, Intel H110 board, 8 GB RAM (8,107 MB), Windows 11 Home; a 128 GB SSD (system disk, C:) and a 1 TB hard
  disk (Seagate ST1000DM014, E:, 931 GB, the application folder). The database is inside WSL's Ubuntu disk file on the SSD (C:);
  the pack gives no file path, size or free space.
- Versions: Node.js v20.20.2; PostgreSQL 18.7 (Ubuntu 18.7-0ubuntu0.26.04.1).
- Power: the PC, the router and the modem are on an inverter (Smarten Bravo Series pure sine wave home UPS, 7.5 kVA, 96 V, from its
  display; 8 tubular batteries, 96 V; its battery-capacity switch at 100 to 135 Ah and input range 90 to 290 V are settings, not a
  measured size). It also runs the hotel's lights, not the room outlets. The longest cut the owner remembers was about 2 hours, with
  no problem for the server: written as the owner's recollection. No run time on battery is claimed; if the owner ever measures one,
  add it to the Power row of 2.5.
- Internet: Nepal Telecom (NTC), corporate package, 500 Mbps; no second line.
- Devices: one PC at the hotel desk (the server); one smartphone (Redmi) and the thermal printer at the café. More may be added; the
  owner notifies the change. Printers: Epson L3250 Series (A4, USB) at the hotel desk; POS CP-Q1UN (thermal, network) at the café.
- Switching off and on: by hand, off about 23:00 and on about 07:00, with Windows "Shut down" (nothing stopped first by hand); never
  between 22:00 and 22:10 Nepal time and never while the Backups card shows "Running". `server_schedule_confirmed` stays false.
- Administrator and a second person who can restart the server: their names and phone numbers are in the pack, but the phone
  numbers and the second person's name are kept only in `scripts/ird/private-facts.json` (git-ignored, never committed; the build
  stops without it, and `check_pack.py` fails if any of its values is in a tracked file). Keys: `admin_phone`, `second_name`,
  `second_phone`.

If the server changes, read the facts again with these and rebuild:

| Fact | Command |
|---|---|
| Node.js | `node -v` (in WSL) |
| PostgreSQL | `sudo -u postgres psql -XAtc 'select version()'` |
| Machine and Windows | Windows PowerShell: `systeminfo \| findstr /C:"System Manufacturer" /C:"System Model" /C:"Total Physical Memory" /C:"OS Name"` |
| Disks | Windows PowerShell: `Get-PhysicalDisk \| Select FriendlyName,MediaType,Size` and `Get-Volume -DriveLetter E` |

## 5. Backups (run on the server)

| Bracket | Where | How to find it |
|---|---|---|
| `[server restore timing: rehearsal.sh step 10]` | 2.4 | **Filled in (the owner's word), 28 Dec 2026**: the weekly rehearsal (`rehearsal.sh weekly`), run once by hand, PASSED: cafenexus_20261228_1546.dump (2.5 MB) from the encrypted Drive copy took 5 s to download and 9 s to restore, 17 s in all; the six key tables restored non-empty and none above live; the scratch database dropped. (An earlier rehearsal that day: 4 s and 9 s.) The Saturday run was set up on 28 Dec 2026; its first scheduled run is 2 Jan 2027. In `scripts/ird/build_pack.py` already; on the printed b8 pack, write it in by hand. To measure again: `scripts/server/rehearsal.sh` (step 10) |
| `[date the uploads copy was installed, and its file count]` | 2.4 | Install the uploads copy once: (1) `grep UPLOAD_DIR /mnt/e/lhc_cafe/artifacts/api-server/.env` (unset means `uploads/receipts` under the API's folder); (2) add `UPLOAD_DIR=<that folder>` to `/home/lhc_cafe/backups.env`; (3) `cp /home/lhc_cafe/backups.sh /home/lhc_cafe/backups.sh.old && cp /mnt/e/lhc_cafe/scripts/server/backups.sh /home/lhc_cafe/backups.sh`; (4) `sudo bash /home/lhc_cafe/backups.sh` prints "uploads copied to …/uploads (n files)"; (5) `rclone ls gdrive:CafeNexusBackups/uploads \| head` |

**The owner's word, 28 Dec 2026 (backups):**
1. All backups (the live database, the uploads and the demo) now go to a dedicated Google account, with its own Google Cloud
   project and a new client secret. The earlier client secret and login, which had been exposed, were replaced, and the old
   personal account's access was removed.
2. Restore timing, one rehearsal, 28 Dec 2026: a restore from the encrypted Drive copy of the live database (a 2.5 MB dump) took
   4 s to download and 9 s to restore. The counts of orders, the audit log, bill prints and reservations matched live.
3. The earlier, unencrypted copies still exist in the old personal Drive. The server can no longer reach them.
4. The log archive's hourly Drive copy (the write-ahead log, docs/ird/backup-now.md part 5) failed on 22 runs between
   19 Dec 2026 05:06 UTC and 22 Dec 2026 10:05 UTC: the Drive login had stopped working. It was repaired on 22 Dec. On 28 Dec the
   Drive copy matched the server's archive: 170 of 170 files, 63 MiB. The server's own archive was not affected. The Drive copy of
   the log archive was still not encrypted then (see the next block).

**The owner's word, 28 Dec 2026 (the log archive and the restore rehearsal, after backup-watch, docs/server/backup-watch.md):**
1. The log archive's copy now goes every hour to the encrypted remote (`gdrive-crypt:wal_archive`, scripts/server/wal-copy.sh,
   cron at :05 UTC). A one-time copy of the existing archive was made first: 172 files, 65.6 MiB; `rclone cryptcheck` reported
   0 differences, 172 matching. Counted from the files, the archive holds segments 31 onward with no gap (170 segments at
   16:03 Nepal time, 172 at 17:30). PostgreSQL's own archiver counter (`pg_stat_archiver`) was reset on 25 Dec 2026 04:59 UTC
   and so shows lower numbers; the files are the count to use.
2. The weekly restore rehearsal (`rehearsal.sh weekly`) was run by hand and PASSED: dump cafenexus_20261228_1546.dump, 2.5 MB,
   download 5 s, restore 9 s, total 17 s; the six key tables non-empty and none above live; the scratch database dropped. Its
   cron line (Saturday 10:15 Nepal = 04:30 UTC) was added on 28 Dec 2026; the first scheduled run is Saturday 2 Jan 2027. Until
   at least two scheduled runs have passed, the pack says "set up on 28 Dec 2026, first scheduled run 2 Jan 2027", not "every
   week".
3. The server's health check now emails each warning and each recovery (Resend, to ADMIN_ALERT_EMAIL), once per problem.
4. The earlier, unencrypted log archive copy in the new account (`gdrive:CafeNexusBackups/wal_archive`) is **kept** (the owner's
   decision). It is no longer added to.

Still open:
- The old unencrypted copies are full copies of the data outside Nepal until they are deleted or encrypted (decide with the
  accountant, against the six-year retention below).
- The log archive's earlier Drive copy (`gdrive:CafeNexusBackups/wal_archive`, 18 to 28 Dec 2026) is kept unencrypted, by the
  owner's decision; the pack says so. The hourly copy since 28 Dec is encrypted.
- `wal_archive_on` (section 7) is still `false` in pack-status.json, so a rebuild still prints its "not yet" text until the owner
  sets it; its "done" text now names the encrypted copy and counts from the files.
- `drive_copies_encrypted` (section 7) stays `false` until its check is read on the server, and the pack never says the log
  archive's Drive copy ran without a break. The pack is not rebuilt for this.

**Backup alerts (2026-12-22, docs/ird/backup-now.md part 6).** After installing the new backups.sh, run
`ALERT_TEST=1 bash /home/lhc_cafe/backups.sh` once: it must end with `alert test: sent (HTTP 200)` and the email must arrive.
Read `/home/lhc_cafe/backups.log` with `grep -E 'start:|OK |FAILED|alert' /home/lhc_cafe/backups.log | tail -12`. On a Google
rate-limit failure, wait 30 minutes and run `bash /home/lhc_cafe/backups.sh` by hand. Never edit the app's `.env` on Windows
unless the editor keeps LF line endings (`grep -c $'\r' .env` must print 0).

## 6. The owner's own statements

| Bracket | Where | What to decide |
|---|---|---|
| `[owner to confirm: LHC has the same owner as Sulimha Durbar]` | Part 1, clause 1 | Confirm the exact ownership sentence, or strike it |
| `[date the café moves under Sulimha's PAN]` | "What to send" step 3, the scope paragraph (0b, Part 4) | The planned date. Before it, send the notice of change with the café samples |

Not a bracket, but still open: **retention period: confirm with the accountant.** Part 1, clause 4 says records, the yearly
archive and the backups are kept for at least six years from the end of their fiscal year (Income Tax Act 2058 s.81(2): five years;
VAT Rules 2053 rule 23(7): six years). The server keeps the newest 28 dumps; the Drive copies and the fiscal-year archives are never
deleted, which is what makes six years true for the backups.

## 7. The switches (docs/ird/pack-status.json)

`backup_watcher_on_production` is `true` (Build 7: Back up now tested on production on 16 Dec 2026, it wrote
cafenexus_20261216_2217.dump and the card said Done). The other six are `false`. Change one to `true` only after its check, then
rebuild (`python scripts/ird/build_pack.py <old pack.docx> <new pack.docx>`) and run `python scripts/ird/check_pack.py <new pack.docx>`.

| Switch | The check |
|---|---|
| `wal_archive_on` | Started 18 Dec 2026; after a full day of archiving: `sudo -u postgres psql -XAtc 'show archive_mode'` gives `on` and `pg_stat_archiver` shows no failures (docs/ird/backup-now.md part 5). The owner, 28 Dec 2026: the server's archive was not affected by the Drive copy's 22 failed runs (19 to 22 Dec); its "done" text in build_pack.py says so and does not claim an unbroken Drive copy |
| `app_role_on_production` | The user in `DATABASE_URL` is `sulimhadesk_app` (docs/ird/db-role.md); never copy the password. And `SELECT sulimhadesk_app_grants();` prints **32 protected tables** (since 086; 31 after 085, 30 after 081; 080 moved one table to another group): a lower number means the database holds an older copy of the function, so re-run db/roles/app_role.sql (without `-v app_password`), then the function |
| `drive_copies_encrypted` | `CRYPT_REMOTE` is set in `/home/lhc_cafe/backups.env` |
| `cbms_connected` | IRD's test server report is in hand and the link is live |
| `server_schedule_confirmed` | Both the 23:00 shutdown (Task Scheduler) and the 07:00 start (BIOS power-on) are scheduled |
| `ird_login_created_for_dept` | Users shows an IRD officer login made for the Department; then fill in `[the IRD login's username and last day]` (it appears only once this is true) |
| `backup_watcher_on_production` | Done (see above) |

## 8. Before printing: checks on the server (read only)

Run on production and on the demo (the owner's word, 2026-12-22): every migration to 074 (073 and 074 on 2026-12-22: 25 protected tables, 27|30, health ok); Builds 17, 18
and 19 tested by the owner. 074 gives accounting_choices row history and the TRUNCATE guard, but it is one of the
tables left out below (settings, not a tax record), so the expected numbers stay.

```sql
-- 30 tables keep history, 33 refuse TRUNCATE (the pack's numbers; every migration to 086 must have been run;
-- 080 to 085 change neither number).
-- After 084 or 085 only (086 not run yet) the answer is history 29, truncate_guards 32.
-- After 078 only (079 not run yet) the answer is history 28, truncate_guards 31.
-- After 075 only (076 not run yet) the answer is history 27, truncate_guards 30.
-- After 069 only (070 not run yet) the answer is history 23, truncate_guards 26.
-- Eight newer tables have the same guards but are not tax records, so they are left out of the count:
-- access_bundle_actions (062, who may do what), activity_log (063, how the app was used), roles (066, the café's own roles),
-- accounting_choices (074, the accountant's dated choices), help_tickets and help_ticket_events (077, questions to the admin), accountant_questions (081, questions for the accountant),
-- reprint_requests (085, requests to reprint a bill).
SELECT count(*) FILTER (WHERE tgfoid = 'row_history_write'::regproc) AS history,
       count(*) FILTER (WHERE tgfoid = 'no_truncate'::regproc)       AS truncate_guards
FROM pg_trigger
WHERE NOT tgisinternal AND tgrelid::regclass::text NOT IN ('access_bundle_actions', 'activity_log', 'roles', 'accounting_choices', 'help_tickets', 'help_ticket_events', 'accountant_questions', 'reprint_requests');
-- expected: history 30, truncate_guards 33
```

After a migration, when the app role is in use: **re-run db/roles/app_role.sql when the file changed in this build, then the function** (`SELECT sulimhadesk_app_grants();`, which must print the count the build gives: 24 until 074, 25 after 074 and its app_role.sql, 26 after 076 and its app_role.sql, 28 after 077 and its app_role.sql, 29 after 079 and its app_role.sql, 30 after 081 and its app_role.sql, 32 after 085, 086 and their app_role.sql). The function is stored in the database as it was when the file last ran, so running only the function keeps its old table list (db-role.md, "After every later migration").

The pack counts the tables that hold tax records: bills, payments, purchases, the journal, the number series and their logs. The eight tables left out above also refuse to be emptied, and all but the activity log keep a history, but they hold the app's settings and its use, not tax records, so the pack does not count them. Their list is kept in one place, [non-tax-tables.json](non-tax-tables.json); a test runs this query on a test database and expects 30 and 33, so these numbers and the code cannot drift apart.

If the numbers differ, the server is missing a migration: do not print the pack until they match.

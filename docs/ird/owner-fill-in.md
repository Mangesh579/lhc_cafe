# SulimhaDesk IRD pack: what the owner fills in

Every [square bracket] left in SulimhaDesk_IRD_Submission_Pack.docx (Build 6, 2026-12-18) is listed here, word for word, grouped by
who finds it. `scripts/ird/check_pack.py` fails if the pack has a bracket this file does not list. Fill each in on the printed
pack (or in `scripts/ird/build_pack.py` and rebuild), or strike the line.

Filled in by Build 6 from the owner's facts: the producer (Mangesh Shrestha, PAN 148521788, Lalitpur-9, Chyashal Ombahal, Patan),
the applicant (Sulimha Durbar, Sulimha-16, Pimbahal, Patan, PAN/VAT 108826304), the server hours (07:00 to 23:00 Nepal time) and
the backup times (14:00 and 22:00 Nepal time).

## 1. Signing and sending (every letter: Parts 0a to 0d, Part 1)

| Bracket | Where | Where the owner finds it |
|---|---|---|
| `[date, BS and AD]` | Every letter | The day of signing |
| `[signer's full name]`, `[designation]` | 0b, 0d, Part 1 | Sulimha Durbar's proprietor, partner or director |
| `[signature]`, `[office stamp]` | Under every letter (and the footer of every page) | By hand |
| `[Letterhead: Sulimha Durbar, Sulimha-16, Pimbahal, Patan, Nepal. PAN/VAT 108826304]` | Top of 0b, 0d, Part 1 | Print these pages on Sulimha's letterhead and strike the line |
| `[attach]` | Cover 1, Cover 2, 0a, 0b | The producer's PAN certificate and tax clearance certificate (Cover 1, 0a); Sulimha's PAN/VAT certificate (Cover 2, 0b) |
| `[BS date as printed on the certificate: 9 December 2026 is 23 Mangsir 2083; 29 Mangsir 2083 is 15 December 2026]` | Title page, Cover 2, 0b | The brief gave "9 Dec 2026 (29 Mangsir 2083)", but those are two different days (the app's converter, `nepali-date-converter`). Copy the date the certificate prints |

## 2. From IRD and the tax office

| Bracket | Where | Where the owner finds it |
|---|---|---|
| `[name and address of Sulimha Durbar's tax office]` | Step 2 of "What to send", Cover 2, 0b, 0c, 0d | The office on Sulimha's VAT certificate |
| `[listing date and reference, once IRD lists the software]` | 0b | IRD's answer to the listing (Cover 1). Send Cover 2 only after it |
| `[owner to confirm with the office what each pen drive must hold]` | Cover 2, 0b | Ask the office. The pack puts the Part 4 sample files and `demo/sample-invoices.xlsx` on each |

## 3. The release (after every build is merged)

| Bracket | Where | Where the owner finds it |
|---|---|---|
| `[release day and commit, from the About screen once the release is tagged]` | Title page, 0a, 0b, Part 1, Part 3.1 | The owner tags the release (not done by any build), deploys, and copies the About line (Settings > About). The migration number (060) is already filled in |

## 4. The server (look at the server; nothing here is in the code)

| Bracket | Where | How to find it |
|---|---|---|
| `[server address: room, building, street, ward]` | 0d, 2.1, 2.5 | Where the server PC stands |
| `[the app's web address]` | 0d | The Vercel address staff open (Vercel dashboard > the project > Domains) |
| `[how the server is switched off and on: scheduled (Windows Task Scheduler, BIOS power-on) or by hand]` | 0d, 2.5 | Windows: Task Scheduler (a shutdown task near 23:00); the BIOS setup (an RTC or "power on by alarm" time near 07:00). Then set `server_schedule_confirmed` in pack-status.json if both are scheduled |
| `[server machine: make, model, RAM, disk]` | 2.5 | Windows Settings > System > About, or `systeminfo` |
| `[Node.js version: node -v]` | 2.5 | `node -v` in WSL |
| `[PostgreSQL version: psql --version]` | 2.5 | `sudo -u postgres psql -XAtc 'select version()'` |
| `[UPS make and model, and how long it lasts]`, `[internet provider and backup line]` | 2.5 | The UPS label; the internet bill |
| `[number of PCs, tablets and phones at the hotel desk and the café]`, `[bill printers: make, model, connection]` | 2.5 | Count them |
| `[administrator: name and phone]` | 2.5, 3.7 | Who looks after the server |
| `[administrator, phone]` | Appendix B, row 9 ग (copied from the audit) | The same person |

## 5. Backups (run on the server)

| Bracket | Where | How to find it |
|---|---|---|
| `[who restores a backup on a spare copy each week]` | 2.4 | A name |
| `[server restore timing: rehearsal.sh step 10]` | 2.4 | Run `scripts/server/rehearsal.sh` (step 10) and copy the dump and restore seconds |
| `[date the uploads copy was installed, and its file count]` | 2.4 | Install the uploads copy once: (1) `grep UPLOAD_DIR /mnt/e/lhc_cafe/artifacts/api-server/.env` (unset means `uploads/receipts` under the API's folder); (2) add `UPLOAD_DIR=<that folder>` to `/home/lhc_cafe/backups.env`; (3) `cp /home/lhc_cafe/backups.sh /home/lhc_cafe/backups.sh.old && cp /mnt/e/lhc_cafe/scripts/server/backups.sh /home/lhc_cafe/backups.sh`; (4) `sudo bash /home/lhc_cafe/backups.sh` prints "uploads copied to …/uploads (n files)"; (5) `rclone ls gdrive:CafeNexusBackups/uploads \| head` |

## 6. The owner's own statements

| Bracket | Where | What to decide |
|---|---|---|
| `[owner to confirm: LHC has the same owner as Sulimha Durbar]` | Part 1, clause 1 | Confirm the exact ownership sentence, or strike it |
| `[owner to confirm: 6 years (VAT), 5 years (income tax)]` | Part 1, clause 4 | The retention periods (ask the accountant) |
| `[date the café moves under Sulimha's PAN]` | "What to send" step 3, the scope paragraph (0b, Part 4) | The planned date. Before it, send the notice of change with the café samples |

## 7. The switches (docs/ird/pack-status.json)

All seven are `false` in this pack. Change one to `true` only after its check, then rebuild (`python scripts/ird/build_pack.py <old pack.docx> <new pack.docx>`) and run `python scripts/ird/check_pack.py <new pack.docx>`. Each switch's check is written beside it in the file.

| Switch | The check |
|---|---|
| `wal_archive_on` | `sudo -u postgres psql -XAtc 'show archive_mode'` gives `on` (docs/ird/backup-now.md part 5) |
| `app_role_on_production` | The user in `DATABASE_URL` is `sulimhadesk_app` (docs/ird/db-role.md); never copy the password |
| `drive_copies_encrypted` | `CRYPT_REMOTE` is set in `/home/lhc_cafe/backups.env` |
| `cbms_connected` | IRD's test server report is in hand and the link is live |
| `server_schedule_confirmed` | Section 4 above: both the shutdown and the start are scheduled |
| `ird_login_created_for_dept` | Users shows an IRD officer login made for the Department; then fill in `[the IRD login's username and last day]` (it appears only once this is true) |
| `backup_watcher_on_production` | Owner page > Backups > Back up now ends in "Done" (docs/ird/backup-now.md parts 1 to 4) |

## 8. Before printing: checks on the server (read only)

```sql
-- 22 tables keep history, 25 refuse TRUNCATE (the pack's numbers; migration 059 must have been run)
SELECT count(*) FILTER (WHERE tgfoid = 'row_history_write'::regproc) AS history,
       count(*) FILTER (WHERE tgfoid = 'no_truncate'::regproc)       AS truncate_guards
FROM pg_trigger WHERE NOT tgisinternal;
-- expected: history 22, truncate_guards 25
```

If the numbers differ, the server is missing a migration: do not print the pack until they match.

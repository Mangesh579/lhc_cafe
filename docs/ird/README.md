# IRD pack: material produced from the app and the code

Material for the IRD packs (kept beside the old Cafe_Nexus pack in Downloads, outside the repo), produced on 2026-12-15 and rebuilt from the final code on 2026-12-18 (Build 6). It replaces the LHC-only pack of 2026-12-03.

**Two packs (ird-two-packs, 2026-12-27).** The one pack is now two Word files from the same build and the same statements, so they never disagree: **SulimhaDesk_IRD_Pack_1_Producer_Listing_Schedule1.docx** (Mangesh Shrestha, PAN 148521788, to the Director General, IRD, Lazimpat: Cover 1, Parts 0a, 0d, 2, 3, 4, Appendices A and B; attachments: the producer's PAN and tax clearance certificates) and **SulimhaDesk_IRD_Pack_2_Sulimha_Permission_Schedule3.docx** (Sulimha Durbar, PAN/VAT 108826304, to the Inland Revenue Office, Lalitpur-2: Cover 2, Parts 0b, 0c, 0d, 1, 2, 3, 4, Appendices A and B; attachments: the PAN/VAT certificate, the two pen drives, the printed samples). Each has its own title page and checklist. Build: `python scripts/ird/build_pack.py <old Cafe_Nexus pack.docx> <output folder> [--audience producer|sulimha|both]` (default both); check: `python scripts/ird/check_pack.py --audience both <producer pack> <sulimha pack>` (or one audience and its pack). check_pack.py also fails when a pack holds the other pack's part, misses its own, lists the other pack's attachments, says one pack serves both filings, loses the test-document sentence, or names a sample file that is not in samples/.

**Applicant:** Sulimha Durbar, Sulimha-16, Pimbahal, Patan; PAN/VAT 108826304; VAT from 11 Dec 2026 (SD-TI- invoices from that day). The software is **SulimhaDesk** (the code, repository and database keep the name Cafe Nexus / cafenexus). LHC (PAN 194139113, not VAT registered) is a related business, not the applicant.

**Scope (owner, 2026-12-15):** the first submission is Sulimha's hotel billing and books, for two filings: software enlistment and electronic billing permission. The café and the school are billed under LHC today and move under Sulimha's PAN and VAT on [date]; before that date IRD gets a notice of change with the café samples in [samples/cafe-after-transfer/](samples/cafe-after-transfer/).

**Where it was produced:** a local test copy only. The 14 Dec 2026 14:00 server backup was restored into a local PostgreSQL 18.4, migrations 039 to 053 applied, and test users (`qa_admin`, `qa_reception`, `qa_accountant`, ...) added. Nothing was run against the server. Sample records are "Sample ..."; real names, phones and emails are masked in the screenshots (the mask list `scripts/ird/mask.json` is made from the copy and is git-ignored, never committed).

| File | What |
|---|---|
| [procedure-compliance.md](procedure-compliance.md) | The software checked clause by clause against IRD's Electronic Billing Procedure 2074 (4th amendment): 45 rows, the ten worst gaps, the CBMS design, the build order, the owner's server commands and paper list |
| [claims-audit.md](claims-audit.md) | Every claim of the old pack checked against the code: proof, verdict, the wording used now, and the fixes held for the owner |
| [db-role.md](db-role.md) | Build 4: the API's own database role `sulimhadesk_app` (no owner rights, so no DISABLE or DROP TRIGGER): demo first, the .env change, checks with the expected output, the way back |
| [owner-fill-in.md](owner-fill-in.md) | Every bracket in the pack and how to fill it (server commands for 2.5) |
| [configuration.md](configuration.md) | Part 2.6: env variable names, where each part runs, build and deploy, the health check |
| [schema-overview.md](schema-overview.md) | All 162 tables (migrations to 079, from a scratch database built from the code: drizzle push of lib/db, then every migration in order, as scripts/demo/reset.sh does) with columns, keys, purpose and the database protection (insert-only, history kept, TRUNCATE refused). `python scripts/ird/schema_overview.py <schema.json> <triggers.txt> docs/ird/schema-overview.md <newest migration> <pg version> "<source>"`; schema.json is `{cols, cons, idx}` from information_schema.columns, pg_constraint (p, f, u) and the unique indexes that are not constraints; triggers.txt is `table|function|before|update|delete|truncate`. Regenerate it with every new migration: build_pack.py takes the table count and the migration range from it, and check_pack.py fails while it is older than the newest migration file. |
| [pack-status.json](pack-status.json) | Build 6: the switches the pack reads (log archive, the app's database role, Drive encryption, CBMS, the server schedule, the IRD login, the backup watcher), each with its check; Build 7: backup_watcher_on_production true, the other six false |
| [pack-claims-audit.md](pack-claims-audit.md), [pack-claims.json](pack-claims.json) | Build 6: every sentence of the pack about what the software does, with its source; what was removed. `python scripts/ird/build_pack.py <old.docx> <output folder>` then `python scripts/ird/check_pack.py --audience both <producer.docx> <sulimha.docx>` (fails on an unresolved source, a forbidden claim, an unlisted bracket, a missing Part or a wrong count; Build 7: also when a switch's forbidden phrases miss its own "done" text, and when a tracked file holds a value of the git-ignored scripts/ird/private-facts.json, which the build needs for the phone numbers) |
| [architecture.svg](architecture.svg), [architecture.png](architecture.png) | Part 2.1 figure (the PNG is the SVG rendered at 2x) |
| [screenshots/](screenshots/) | Part 3, `node scripts/ird/make-screenshots.cjs`; `_captions.json` names the role of each shot |
| [samples/](samples/) | Part 4, `node scripts/ird/make-samples-hotel.cjs <out>`; [samples-log.txt](samples/samples-log.txt) says what, from which dump and which commit |

## Samples (Part 4)
| # | File |
|---|---|
| 1 | 1-hotel-room-tax-invoice-SD-TI-2083-84-00008.pdf (room nights, VAT inside the rate) |
| 2a, 2b | extras invoices: 13% on top (SD-TI-00009), amounts already include 13% (SD-TI-00011) |
| 3 | 3-counter-sale-tax-invoice-SD-TI-2083-84-00012.pdf |
| 4 | 4-reprint-SD-TI-2083-84-00008-copy-1.pdf (lists the credit note; made before Build 2, so it still shows the old label "COPY OF ORIGINAL - 1": the demo set prints "Copy of Original (1)" and "(2)") |
| 4b | 4b-reprint-fully-credited-SD-TI-2083-84-00010-copy-1.pdf ("CANCELLED BY CREDIT NOTE SD-CN-2083/84-00003": credit notes cover the full amount) |
| 5 | 5-hotel-credit-note-SD-CN-2083-84-00002.pdf |
| 6 | 6-payment-receipt-SD-RC-2083-84-00009.pdf |
| 7 | 7-guest-statement-booking-56.pdf ("NOT A TAX INVOICE") |
| 8 | 8-hotel-sales-register.pdf and .xlsx (with the VAT columns; one date column, "Date (BS) · AD" in the PDF) |
| 9 | the sales register carries the VAT; Sulimha's VAT return is demo sample 15 (Build 17) |
| 10 | 10a-payments-by-mode.pdf, 10b-deposits-held.pdf |
| 11 | 11-sulimha-audit-trail.pdf and .xlsx: Hotel > Books > Accounts > Audit trail under Sulimha's header (invoices, credit notes, receipts, prints and reprints, a payment void, booking events, the guest rename) |
| 12 | 12-sample-invoices-and-credit-notes.xlsx (20 tax invoices and 2 credit notes) |
| — | the Purchase Register is demo sample 14 (Build 17) |

## Demo samples ([samples/demo/](samples/demo/), `scripts/demo/export-samples.ts`, watermarked SAMPLE)
| # | File |
|---|---|
| 01 to 03 | an original printed as two copies (TAX INVOICE, INVOICE), then Copy of Original (1) and (2) |
| 04 to 08 | a credit invoice, an extras invoice with a discount, a counter sale, an invoice cancelled by credit note, the two credit notes |
| 09 | the Sales Book, PDF and Excel |
| 10 | the audit trail |
| 11 | the master bill (Schedule 5, migration 054), PDF (two tables: attributes 1-10, then 11-20) and Excel (one sheet) |
| 12 | the corrected and cancelled records (procedure 6 ta), PDF and Excel |
| sample-invoices.xlsx | the master bill again, for the pen drive (Schedule 3) |
| 13 | Data export (Build 3, procedure 6 ठ): the master bill and the hotel invoices with their lines in XML (each with the comment "SAMPLE – NOT A TAX DOCUMENT"), the audit log in Excel |
| 14 | Build 17: the Purchase Register in IRD's purchase book columns (a VAT bill, a PAN bill, an import with its customs notice, a debit note and a void), PDF and Excel |
| 15 | Build 17: Sulimha's VAT return for the seed's month, PDF and Excel: DRAFT (the go-live date is not set), so only the two paper invoices are sales |

**Build 8.** The login (Sulimha's logo), Users and Page access (3.1) and the three Help screens (3.5) were retaken on the demo, so the pack shows no test accounts and no Help placeholders. `scripts/ird/build_pack.py` cuts each picture below its content (scripts/ird/png_fill.py; cached in screenshots/_fill.json) and leaves out 3.2 Accounts, 3.3 Month close, 3.4 School and 3.4 Purchase bills, which showed only an empty list.

**Screenshots 3.5 and 3.6 (Build 6).** Taken on the local demo (fictional data, never production) with `node scripts/ird/make-screenshots.cjs` and its SHOT_USERS file (outside the repo): Help, a Help topic, the Help filter, the admin's and the accountant's Backups card, Data export; adding an IRD officer with a last day (not saved), the officer's menu and Sales register, Sulimha's audit trail with the officer's sign-ins.

## Backups (Part 2.4), from [scripts/server/backups.sh](../../scripts/server/backups.sh)
Twice a day at 08:15 and 16:15 UTC (14:00 and 22:00 Nepal); `pg_dump -Fc`, checked with `pg_restore --list`; the newest 28 dumps on the server; `rclone copy` to Google Drive (copy, never sync: Drive keeps every file); a failure emails the owner. Uploaded files (`UPLOAD_DIR`, set in backups.env) are copied to `CafeNexusBackups/uploads` the same way and checked (F6; installed by the owner, owner-fill-in.md 2.4). **Build 3:** Back up now and the fiscal-year archive from the Owner page, through a request file and root's cron (`scripts/server/backup-requests.sh`); the log archive steps. See [backup-now.md](backup-now.md). Restore test on a test copy (2026-12-03): dump 0.3 s, restore 1.7 s, all triggers restored. Server timing, one rehearsal, 28 Dec 2026: the encrypted Drive copy of the live database (a 2.5 MB dump) took 4 s to download and 9 s to restore, and the counts of orders, the audit log, bill prints and reservations matched live (the owner's word). Since 28 Dec 2026 every backup goes to a dedicated Google account (backup-now.md part 7); the earlier unencrypted copies stay in the old personal Drive, out of the server's reach. The log archive's hourly Drive copy failed on 22 runs (19 to 22 Dec 2026), was repaired on 22 Dec and matched the server on 28 Dec (170 of 170 files); it is not encrypted.

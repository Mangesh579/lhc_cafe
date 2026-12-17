# IRD pack: material produced from the app and the code

Material for **SulimhaDesk_IRD_Submission_Pack.docx** (kept beside the old Cafe_Nexus pack, outside the repo), produced on 2026-12-15 (29 Mangsir 2083). It replaces the LHC-only pack of 2026-12-03.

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
| [schema-overview.md](schema-overview.md) | All 146 tables (migrations to 053) with columns, keys, purpose and the trigger protection. `python scripts/ird/schema_overview.py <schema.json> <triggers.txt> docs/ird/schema-overview.md 053 18.4` |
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
| 9 | none: Sulimha has no VAT return report yet; the sales register carries the VAT |
| 10 | 10a-payments-by-mode.pdf, 10b-deposits-held.pdf |
| 11 | 11-sulimha-audit-trail.pdf and .xlsx: Hotel > Books > Accounts > Audit trail under Sulimha's header (invoices, credit notes, receipts, prints and reprints, a payment void, booking events, the guest rename) |
| 12 | 12-sample-invoices-and-credit-notes.xlsx (20 tax invoices and 2 credit notes) |
| — | no purchase register: Sulimha's purchases are not entered in the software yet |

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

**Screenshots to add (Build 3).** Capture them on the masked test copy with `node scripts/ird/make-screenshots.cjs` (the shots are in its list): `3.5-help.png` (Help, all topics), `3.5-help-topic-credit-notes.png`, `3.5-help-filter.png` (the search), `3.5-owner-backups.png` (the admin's Backups card with the two buttons), `3.5-owner-backups-accountant.png` (status only), `3.5-data-export.png`. They were tried on the local demo only; none is in [screenshots/](screenshots/) yet.

## Backups (Part 2.4), from [scripts/server/backups.sh](../../scripts/server/backups.sh)
Twice a day at 08:15 and 16:15 UTC (14:00 and 22:00 Nepal); `pg_dump -Fc`, checked with `pg_restore --list`; the newest 28 dumps on the server; `rclone copy` to Google Drive (copy, never sync: Drive keeps every file); a failure emails the owner. Uploaded files (`UPLOAD_DIR`, set in backups.env) are copied to `CafeNexusBackups/uploads` the same way and checked (F6; installed by the owner, owner-fill-in.md 2.4). **Build 3:** Back up now and the fiscal-year archive from the Owner page, through a request file and root's cron (`scripts/server/backup-requests.sh`); the log archive steps. See [backup-now.md](backup-now.md). Restore test on a test copy (2026-12-03): dump 0.3 s, restore 1.7 s, all triggers restored; the server timing is an owner fill-in.

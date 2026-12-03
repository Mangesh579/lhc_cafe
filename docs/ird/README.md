# IRD pack: material produced from the app and the code

Material for the Claude Doc **"Cafe Nexus: IRD Software Submission Pack"**, produced on 2026-12-03 (17 Mangsir 2083).

**Scope (owner, 2026-12-03): LHC only for now.** The hotel set is added after Sulimha Durbar's VAT registration; its draft samples are kept apart in [samples/hotel-after-vat/](samples/hotel-after-vat/) and are not part of this submission.

**Where it was produced:**
- on the local **test copy** of the database (prodcopy, PostgreSQL on port 5544), using the test users (`qa_admin`, `qa_accountant`, `qa_supervisor`, `qa_staff`, `qa_head_chef`, `qa_reception`, `qa_housekeeping`);
- nothing was run against the server, and no posted data was changed (no day is posted in the copy; the ledger starts 2026-12-16).

**Every sample record is test data:**
- buyers and guests are named "Sample …";
- reasons end "(sample)" or "(test data)";
- each café print carries a red "SAMPLE · TEST DATA" banner.

**Privacy:**
- real customers', staff's and suppliers' names, phones and emails that appear in the production copy are masked in the screenshots: "[name masked]", "98XXXXXXXX", "masked@example.com".

## 1. Technical documentation (Part 2)
| File | What |
|---|---|
| [schema-overview.md](schema-overview.md) | All 128 tables, with every column, its type, null and default, primary keys, foreign keys, unique keys, and a one-line purpose. Generated from the live schema by [scripts/ird/schema_overview.py](../../scripts/ird/schema_overview.py) |
| [architecture.svg](architecture.svg), [architecture.png](architecture.png) | System architecture: browsers → Vercel (web app) and the Cloudflare tunnel → API on the owner's server → PostgreSQL; Resend; NRB and iCal reads; backups |

### Versions
| Item | Value | Source |
|---|---|---|
| App version | **The final commit on main after the Dec 8 merge** (read it with `git log -1 --format="%h %cs" main`), with migrations to **041_loyalty_rewards.sql**. The draft used `3584b93`; the letter carries the final one | git; db/migrations |
| Package versions | 0.0.0 in every package.json (not used); the release is named by date and last migration | package.json |
| Node.js | v22.22.3 on the build PC. **Server: fill in** from `node -v` | — |
| PostgreSQL | 18.4 on the test copy. **Server: fill in** from `sudo -u postgres psql -XAtc 'select version()'` | — |
| Main libraries | Express 5, React, Vite, Drizzle ORM, pdfmake 0.2.20, exceljs 4.4.0 | package.json |

### Tables the database itself keeps insert-only (a trigger refuses UPDATE and DELETE)
| Table | What it holds |
|---|---|
| journal_entries, journal_lines | The journal (trigger `gl_immutable`; a second trigger refuses an unbalanced entry) |
| audit_log | Who did what and when |
| bill_print_logs | Every café bill print and reprint, with its copy number |
| hotel_invoices, hotel_invoice_lines, hotel_credit_notes, hotel_credit_note_lines | Sulimha's documents |
| hotel_folio_lines | Guest folio charges |
| hotel_print_log | Every hotel document print |
| hotel_reservation_events, hotel_room_status_log, stay_events | Booking, room and stay history |
| hotel_payments | Only its void flag may change (trigger `hotel_payment_void_only`) |

## 2. User manual screenshots (Part 3)
Each screenshot is in [screenshots/](screenshots/), named by section and taken as the role that uses the page:
- **3.1:** login, users, page access.
- **3.2:**
  - POS (staff), Active Orders (staff), Order Log (admin);
  - Cash Drawer, Tables and Dashboard (supervisor);
  - Owner page (admin).
- **3.3:**
  - menu (supervisor);
  - inventory, waste log and equipment (head chef);
  - suppliers, purchase bills, new purchase bill, payments, returns (debit notes) and aging (accountant).
- **3.4:**
  - loyalty and its log (supervisor);
  - school and fees due (admin);
  - staff (staff);
  - payroll, and TDS and SSF (admin).
- **3.5 (accountant):**
  - expenses, receivables, settlements;
  - Chart of Accounts: Post a day, Journals, Month close, Tax payments;
  - Reports: the reports page, Sales register, Audit trail.
- **3.6:**
  - Hotel Today, Calendar, Reservations and USD rate (reception);
  - Housekeeping (housekeeping);
  - Sulimha registers (accountant);
  - Settings (admin).

Each role's live menu is in [screenshots/_menus.json](screenshots/_menus.json).

### Where the doc differs from the live app
| Doc (Part 3) | Live app | Change in the doc |
|---|---|---|
| 3.2 "Removing an item after it was sent, cancelling a kitchen ticket or cancelling a bill is a fixed rule (admin or accountant, with a reason)" | Removing an item: admin, supervisor or head barista, with a reason. Cancelling a whole KOT: admin only. Credit notes, which cancel a paid bill: admin or accountant (2_User_Manual 2.1, 4.2) | Say it as the app does |
| 3.3 "Purchase bills, supplier payments, debit notes" (as a module) | No menu item of that name. They are tabs on **Suppliers**: Purchase bills, Payments, Returns (debit notes), Aging. A new bill opens at /purchases/new | "Suppliers > Purchase bills / Payments / Returns" |
| 3.3 "Payables ageing" | Tab **Aging** on Suppliers | Name the tab |
| 3.3 "Inventory, waste and equipment" | **Inventory** page, with tabs Ingredients, Equipment, Waste Log, Stock Log, Equipment Log | Name the tabs |
| 3.4 "the Loyalty tab lists customers, points history **and the rewards**" | Loyalty has **Customers** and **Points & Rewards Log**. **There is no rewards list**; the five reward levels are fixed in the code. The rewards list is a requested feature, not built | Remove "and the rewards" until it is built |
| 3.5 "Chart of Accounts, journals and posting" / "Month close and period lock" / "VAT and TDS payments" | One page, **Chart of Accounts**, with tabs Post a day, Month close, Accounts, Expense categories, Journals, Trial balance, Opening balances, Menu categories, Taxes, Tax payments | "Chart of Accounts > Post a day / Month close / Tax payments" |
| 3.6 "Reservations and calendar" | Hotel tabs: Today, Rooms, Calendar, Reservations, Housekeeping, History, Guests, Sulimha registers, Settings, USD rate | — |
| 3.6 "abbreviated invoices SD-TI-" | **SD-TI-** is Sulimha's **tax invoice** series, used only once Sulimha's VAT is on. With VAT off (now) invoices are **SD-** with no VAT. The hotel has **no abbreviated invoice**. Payment receipts: SD-RC- | Correct the series list |
| 3.6 "Hotel registers" | Tab **Sulimha registers** (accountant): sales register, payments by mode, deposits held | "Sulimha registers" |
| 3.6 "Calendar sync (iCal) … emailed to the owner and supervisor" | Emailed to ADMIN_ALERT_EMAIL plus the hotel's own alert list (Hotel > Settings) | "the owner and the alert list in Hotel settings" |

## 3. Samples (Part 4)
Each sample is in [samples/](samples/), numbered as in the doc's Part 4 table. They were made on 2026-12-03 by a script; its log is [samples/samples-log.txt](samples/samples-log.txt).

| # | File | From |
|---|---|---|
| 1 | 1-tax-invoice-TI-2083-84-00004.pdf | A full tax invoice to "Sample Traders Pvt. Ltd." (PAN 609000001). The app's tax-invoice print |
| 2 | 2-abbreviated-tax-invoice-TI-2083-84-00006.pdf | Abbreviated tax invoice, no buyer, under the Rs 10,000 limit |
| 3 | 3-reprint-TI-2083-84-00004-copy-1.pdf | Admin reprint, "COPY OF ORIGINAL - 1"; logged in bill_print_logs and the audit trail |
| 4 | 4-cancelled-bill-TI-2083-84-00019.pdf | Bill cancelled by credit note CN-2083/84-00001; the reprint shows CANCELLED |
| 5 | 5-credit-note-CN-2083-84-00002.pdf | Credit note (one cookie returned) against TI-2083/84-00020 |
| 6 | 6-debit-note-DN-2083-84-00001.pdf | Debit note to "Sample Dairy Suppliers Pvt. Ltd." |
| 7 | 7-sales-register.pdf | Reports > Sales register, 2–3 Dec 2026 |
| 8 | 8-purchase-register.pdf | Reports > Purchase register, 2–3 Dec 2026 |
| 9 | 9-audit-trail.pdf | Reports > Audit trail, 2–3 Dec 2026. It shows the two reprints (samples 3 and 4) at the top; the cancellation is on 2 Dec |
| 10 | 10-sample-invoices-sales-register.xlsx | Sales register in Excel: **21 tax invoices** (full and abbreviated, one cancelled) and **2 credit notes**. That is 21 rather than 20 invoices; delete one row if exactly 20 are wanted |
| 11 | (later) | **Not in this submission** (LHC only). Drafts kept in [samples/hotel-after-vat/](samples/hotel-after-vat/): SD- invoice, SD-CN- credit note, a reprint, the Sulimha sales register. Remake them after Sulimha's VAT registration, when SD-TI- tax invoices exist |

**For the hotel set, later:** SD-TI- tax invoices exist only once Sulimha's VAT is on, and the hotel has no abbreviated invoice in the app.

**Seen while checking:**
- the café bill PDFs have empty space below the bill: the page height was set generously (print size only);
- the Audit trail PDF wraps its BS and AD date columns onto several lines, which makes it long (10 pages for 2 days). The figures are right; widening those two columns is a small layout fix, if wanted.

## 4. Backup and recovery (for the doc's 2.4)
From the owner (2026-12-03) and the new script [scripts/server/backups.sh](../../scripts/server/backups.sh), which goes in on Dec 9 (GO-LIVE part 6).

| Item | Setting |
|---|---|
| What is backed up | The whole PostgreSQL database `cafenexus` |
| When | Twice a day, **14:00 and 22:00 Nepal time** (cron 15 8 and 15 16, UTC). Before 2026-12-09: once a day at 10:00 UTC |
| How | `pg_dump -Fc` (compressed). Each file is named `cafenexus_YYYYMMDD_HHMM` in Nepal time, so no run overwrites another. Checked after each run: not empty, readable by `pg_restore`, and on Drive with the same size |
| Where | On the server: the backup folder. Off the premises: **Google Drive**, `gdrive:CafeNexusBackups`, by `rclone copy`; an rclone crypt (encrypted) remote can be switched on |
| How long kept | Server: the last **28** files (14 days). Google Drive: **every file, never deleted** |
| If a backup fails | `FAILED` in the log, an email to the owner at once, and the Owner page shows the backup as old (the stamp is written only on success) |
| Restore drill | [scripts/server/rehearsal.sh](../../scripts/server/rehearsal.sh): `restore-drill` (a fresh dump restored into a spare database, timed, row counts) and `restore-drive` (the latest Drive file downloaded and restored, timed) |
| Restore test done 2026-12-03 | On the test copy (PostgreSQL 18.4, this PC), into a spare database `restore_drill`:<br>- `pg_dump -Fc` 0.3 s for 444 KB;<br>- `pg_restore` 1.7 s;<br>- row counts equal in 12 key tables (orders 414, order_items 599, audit_log 105, bill_print_logs 16 …);<br>- all 17 triggers restored, the insert-only ones included;<br>- the spare database was dropped afterwards. |
| Restore on the server | **Planned:** rehearsal step 10 on Dec 7 and Dec 11, local and from Drive. Write both times in the doc's 2.4 |
| Recovery target | Back in service within 30 minutes; at most the time since the last backup lost (8 to 16 hours) |
| Not yet in place | Until Dec 9: one plain .sql a day, no check, no alert. The old cron line `0 3 * * * pg_dump -U cafeadmin …` never ran and is deleted on Dec 9 |

## 5. Still missing: needs the owner
1. **Part 1 letter:**
   - signer's full name and designation;
   - date (BS and AD);
   - software version: the **final commit on main after the Dec 8 merge** and its date (`git log -1 --format="%h %cs" main`), "migrations to 041";
   - **record retention years** (ask the accountant or IRD; the VAT Act usually means at least 6 years);
   - signature and stamp.
2. **Part 2.4 backups:** the table in section 4 above gives the wording; still to fill in:
   - who checks the backups;
   - the server restore times from rehearsal step 10 (local and from Drive).
3. **Part 2.5 server and devices:**
   - make, model, RAM and disk;
   - Windows, Ubuntu (WSL), Node.js and PostgreSQL versions on the server;
   - location;
   - UPS and internet provider;
   - number of counter devices and phones;
   - receipt printer model;
   - **administrator name and phone.**
4. **The Rs 10,000 abbreviated-invoice limit:** confirm with the accountant or IRD before printing sample 2.
5. **Scope:** LHC only (decided 2026-12-03). In the Claude Doc, mark Part 3.6 and sample 11 as "hotel: after Sulimha's VAT registration", or leave them out of the print.
6. **Edit the doc's Part 3** with the differences listed in section 2 above.
7. **Print, sign and stamp** every manual page.

# SulimhaDesk against IRD's Electronic Billing Procedure 2074 (4th amendment, 2076-09-09)

An audit, documents only. It checks the software clause by clause against the procedure itself (विद्युतीय बिजक सम्बन्धी कार्यविधि, २०७४, 19 pages). The earlier [claims-audit.md](claims-audit.md) checked only the pack's own statements.

- **Updated by Build 1** (branch `ird-build-1`: a081d4d, 2b1de1c, d16f6f5, 555cadc): rows 4 क, 4 ङ, 6 छ, 6 झ, 7 क (2), 8 ख, Sch 1, 2, 3 and 6, the counts, and the new section "Series at go-live". The rest is as audited.
- **Updated by Build 2** (branch `ird-build-2`: c476655, e986d42, 3216ccd, c6cea90, c7c5c38): rows 6 च, 6 ङ, 6 ज, 6 ट and Sch 5, and the counts.
- **Updated by Build 3** (branch `ird-build-3`: 48c40d7, 93d5c1c, 390ad96, 0592bf8, and the docs commit): rows 6 ग, 6 ठ, 6 ड, 6 ढ, 8 घ, Sch 5 (Payment_Method, migration 055), the counts, and Task 2a's corrected `archive_command`. 6 ड and 8 घ become HAVE once the owner switches on the log archive ([backup-now.md](backup-now.md) part 5).
- **Updated by Build 4** (branch `ird-build-4`: 75171b9, 272a719, 5f9e6b6, and the docs commit): rows 6 ख, 6 ग, 6 घ, 6 ट, the counts, gap 8, Task 2b and 2c, and the new Task 2k (the protection on a real PostgreSQL). Migrations 056, 057, 058 and `db/roles/app_role.sql` are written and tested locally, **not run on the server**; each row says what waits on the owner.
- **Updated by Build 5** (branch `ird-build-5`: af942ba (Part C), a16de8a (Part D), 0b0a158 (Parts A and B), and the docs commit): rows 6 ख, 6 ट, 7 क (2), 9 क, the counts, gaps 7 and 8, Task 2c and Task 2k (25 TRUNCATE guards, 22 history tables). Migrations 059 and 060 are written and tested locally, **not run on the server**.
- **Code:** `main` at 81ed2ee (release tag release-2083-09 = 1ac26c2; there is no code change after it).
- **Database facts:** the local test copy (server backup of 14 Dec 2026 14:00, migrations to 053, PostgreSQL 18.4). Only read-only queries were run. No live server or database was touched, and no application code was changed.
- **Status** is for the **hotel module and Sulimha's books** (Sulimha Durbar is the applicant). The **Café** column is filled only where the café differs. It matters for the notice of change when the café moves under Sulimha's PAN.
- **Status values:**
  - HAVE: met in full.
  - PARTLY: only some tables, screens or documents meet it.
  - GAP: not met.
  - N/A: the clause does not apply to SulimhaDesk.
- **Fix size:**
  - S: hours to a day.
  - M: a few days, may include a migration.
  - L: a week or more, or work that waits on an outside document.

## Counts

| Status | Hotel and books (45 rows) | Café, where it differs |
|---|---|---|
| HAVE | 15 | 7 of them differ for the café: 6 छ, 6 झ, 6 ज, 6 ठ and Sch 6 (invoice) are PARTLY, 6 ङ and Sch 5 are GAP |
| PARTLY | 17 | |
| GAP | 7 | 2 more rows are GAP for the café: 6 ख and 6 ट (no protection in the database) |
| N/A | 6 | |

The rows cover sections 5, 6, 7, 8 and 9, the three parts of section 4 that bind the software (4 क, 4 ख and 4 ङ), and Schedules 1 to 8. Schedule 6 has two rows: the invoice and the sales book.

**Bottom line:** do not sign Schedule 1 or Schedule 3 as things stand.
- Schedule 1 certifies that *all* provisions are met, and the certifier accepts liability for any one that is not.
- Today 7 rows are GAP (15 before Build 1, 11 after it, 8 after Build 4; Build 5 moved 7 क (2) to PARTLY). The heaviest is the CBMS link: section 4 ङ makes it a condition of permission for a cloud-based system, and SulimhaDesk is one, because the bills are issued in a browser and kept on a central server.

## The ten most serious gaps (risk first, then effort)

| # | Gap | Clauses | Why it is serious | Size | Outside input |
|---|---|---|---|---|---|
| 1 | No CBMS link: nothing sends bills or credit notes to IRD's Central Billing Monitoring System. The pack (2.7) says "below the CBMS threshold" | 4 ङ, 6 ण, 8 ग, 9 क, Sch 3 (CBMS test-server report) | For a cloud-based system the office must make sure each bill is sent to CBMS *at the time it is issued* before granting permission (4 ङ). Turnover is not the test there. Schedule 3 also asks for a report of the materialised view synced to CBMS's test server. Without it the application cannot be complete | L | IRD's CBMS API document, test credentials and the test server |
| 2 | Tax invoices are already issued electronically: the 14 Dec backup holds SD-TI- tax invoices from 11 Dec 2026 (27 on the test copy) | 4 क | 4 क lets a person issue electronic bills only after the office's permission. This is a legal and timing question, not a code one | S | The owner and the accountant, with the tax office: how to bill until permission is granted |
| 3 | The pack tells staff to write bills on numbered paper (3.5), and the restore steps say to enter paper bills afterwards (2.4 step 4). Part 0 sends both filings to the Director General | 8 ख, 4 क-ख, 3 ख | Other ways of billing need the office's **prior** approval (8 ख). Listing (Schedule 1, by the producer, to the DG) and permission (Schedule 3, by the user, to Sulimha's own tax office) are two different filings | S (wording) | Owner's decision on the fallback; which office Sulimha files with |
| 4 | Schedule 1 certifies *every* provision with liability, and Schedule 3 certifies all of Chapter 4 | Sch 1, Sch 3 | Signing now would certify the GAP rows below | S | Owner: sign only after the gaps are closed, or after IRD accepts a written list of exceptions |
| 5 | No master bill table or materialised view with the Schedule 5 attributes | 6 ङ, 6 ज, Sch 5 | It is a named requirement, the source for CBMS, and a Schedule 3 attachment. 7 of 20 attributes are missing outright (see Task 2f) | M | None to start; the field names CBMS wants come from IRD |
| 6 | The hotel invoice differs from the Schedule 6 format: no S.No, no method of payment, one date instead of transaction date and invoice issue date, no Discount % line. The first copy is not printed "Tax Invoice" with the second copy "Invoice" | 6 छ, 6 झ, Sch 6, Sch 3 list | IRD checks the samples against Schedule 6 field by field. Schedule 3 asks for the first and second copies and for "Copy of Original (1)" and "(2)" | S to M | None |
| 7 | IRD has no access to the server, and the location of the server has not been notified | 7 क (1), 7 क (2), 9 ख-ग | 7 क requires prior notice of the server's location and access for the department and the office. The backup copies are on Google Drive, outside Nepal | S to M | **Build 5:** the read-only IRD login exists (7 क (2), PARTLY). Owner: create it when IRD asks (or a VPN), the location notice, and whether the Drive copies are acceptable (encrypted with the existing `CRYPT_REMOTE` option, or kept in Nepal) |
| 8 | Protection in the database is incomplete | 6 ख, 6 ग, 6 घ, 6 ट | Specifically: WAL archiving is off (archive_mode off). **Build 4** writes the rest (row history on 19 tables, TRUNCATE refused on 22, the API on its own role that cannot disable a trigger, rates and channel codes deactivated, entry time and user on the billing lines; Task 2k), but it is not on the server until the owner runs 056 to 058 and switches the role. **Build 5 (059):** the shared ledger masters (`accounts`, `opening_balance_lines`, `ledger_settings`) have history and the TRUNCATE guard too (22 history tables, 25 guards). Still open: the café | M | Owner runs the migrations, app_role.sql and the server commands |
| 9 | No backup from the app by an authorised user, and no backup per fiscal year | 6 ड, 8 घ | The procedure wants the front end to back up the database **and** the log archive. Today only the server's cron does it | M | Owner: a server change (a job the app may trigger) |
| 10 | Nothing sends Schedule 8 data to a payment operator for the 10% VAT refund on electronic payments | 6 त, 6 थ, Sch 8 | Sulimha takes card and QR payments (its own Nabil and HBL POS and QR, which are bank devices outside the software), so the clause applies on its face | L | IRD and the accountant: whether it is in force for hotels; the payment operator's interface (NRB standard) |

Next after these: no in-app Help (6 ढ), exports cover reports but not tables and have no XML (6 ठ), and the sales book is missing columns (Sch 6).

## Task 1: the compliance matrix

### Section 4 (the parts that bind the software or the filing)

| Clause | Requirement | Hotel | Café | Proof or why it is a gap | Size | Outside input |
|---|---|---|---|---|---|---|
| 4 क | Issue electronic bills only after the office's permission; IRD may tie the user to CBMS | PARTLY | | **Wording done (555cadc):** the pack now says every invoice the app issued before permission is a test document and Sulimha bills on paper until permission (Part 0b, Part 1, 3.2). **Still open:** the SD-TI- test invoices of 11 to 15 Dec stay in the insert-only tables and registers, and the official series cannot restart by a setting (see "Series at go-live") | S | Owner, accountant, tax office: the cut-off and the go-live series |
| 4 ख | Apply on Schedule 3 to the office concerned; branches use the head office's software | N/A | | One place of business (Pimbahal). The café is another PAN (LHC) today | | |
| 4 ङ | A cloud-based system must send each bill's data to CBMS at the time of issue; the office checks this before permission | GAP | GAP | Still no CBMS code. The pack no longer contradicts it (555cadc): 2.7 says CBMS is not connected yet and bills will go through IRD's CBMS web API once IRD gives the API document and test credentials; 3.5 says what happens if CBMS is unreachable (billing continues, an outbox, nothing renumbered) | L | IRD CBMS API document |

### Section 5: the equipment (here: ordinary PCs and phones with a browser)

| Clause | Requirement | Hotel | Café | Proof or why it is a gap | Size | Outside input |
|---|---|---|---|---|---|---|
| 5 क | Data processed on the device is stored automatically in the software, and IRD has access to it | HAVE | | Every screen writes through the API to PostgreSQL. Nothing is kept on the PC apart from the login token and the QR cart. IRD's access is covered under 7 क (2) | | |
| 5 ख | The equipment comes with the producer's and distributor's names, their contact addresses, the date of manufacture and the period of use | GAP | | Nothing like this exists. The About screen shows only the release and commit | S | Owner: who the producer is (Task 4) |
| 5 ग | An equipment user manual in Nepali or English, printed or as a file | PARTLY | | Pack Part 3 is a manual of the software. There is no equipment sheet (which browsers, printers, PCs) | S | |
| 5 घ | The billing software on the device meets section 6 | PARTLY | | It follows section 6 below | | |
| 5 ङ | IRD may ask for more detail on the software, database and architecture | N/A | | IRD's right. Ready: pack 2.1 and 2.2, [schema-overview.md](schema-overview.md), [architecture.svg](architecture.svg) | | |

### Section 6: the software

| Clause | Requirement | Hotel | Café | Proof or why it is a gap | Size | Outside input |
|---|---|---|---|---|---|---|
| 6 क | Based on a DBMS that runs SQL | HAVE | | PostgreSQL 18.4 on the test copy (server version: owner fill-in 2.5) | | |
| 6 ख | Data once entered cannot be deleted | PARTLY | GAP | **2026-12-27 (the owner's word):** migrations 056, 057, 059 and 060 are run on production and the demo, the owner check gives 28|31 on both (28 tables keep history, 31 refuse TRUNCATE; 27 counted tax tables refuse UPDATE and DELETE), and the production API connects as `sulimhadesk_app` (the day of the change is not recorded: a bracket in the pack). The "not on the server yet" below is history. Hotel documents are insert-only by trigger (`hotel_invoices`, lines, credit notes, folio lines, print log, reservation events) or void-only (`hotel_payments` and 3 more). **Build 4 (75171b9, 272a719; migrations 056, 057, `db/roles/app_role.sql`; not on the server yet):**<br>• `row_history` (insert-only): every UPDATE and DELETE on 19 hotel and Sulimha tables keeps the old row, the new row, the time and the API user (Task 2c).<br>• `DELETE /hotel/rates/:id` and `/hotel/channel-room-map/:id` now deactivate (who, when); a real removal is the admin's, with a reason, `row_history` and an `audit_log` line.<br>• A booking with a folio line, an invoice or a payment is never deleted (trigger).<br>• Room nights of a cancel or a shortened stay are still deleted, each kept in `row_history`.<br>• TRUNCATE is refused on 22 tables by trigger, for every user; the API's own role `sulimhadesk_app` owns nothing, so it cannot DISABLE or DROP a trigger, set `session_replication_role`, or UPDATE/DELETE an insert-only table (Task 2k, tested on a real PostgreSQL).<br>**Still PARTLY:** a superuser (postgres) and a table owner can still disable or drop a trigger (PostgreSQL allows it; Task 2k): backups, migrations and restores keep using postgres, the app never does. **Build 5 (migration 059; not on the server yet):** the shared ledger masters (`accounts`, `opening_balance_lines`, `ledger_settings`, shared with LHC) now keep every update and delete in `row_history` and refuse TRUNCATE (22 history tables, 25 guards). A never-used account or a draft opening line is still deleted (audited, and now in `row_history`); history only, nothing is blocked, and LHC's ledger behaves as before (ledgerHistory.test.ts). The opening confirm and reopen record the user; LHC's opening line edits and account edits run outside a transaction, so their history row has no user (the row's own `updated_by` has it).<br>Café: no trigger on `orders`, `order_items` and the rest (claims audit K2). Unpaid bill items and KOTs are deleted (`orders.ts:948`, `:1033`, each with a cancellation or correction row) | M | Owner: the shared ledger tables and the café (F3) are the owner's decision |
| 6 ग | "Log Archive Enabled": every action in the database is recorded automatically; backup and recovery of the data | PARTLY | | **2026-12-27 (the owner's word):** the log archive is on since 18 Dec 2026: 43 segments archived, 0 failures, at 27 Dec 2026 15:48 UTC; the hourly Drive copy of the archive is not encrypted yet. 056 (row history) is run on production and the demo. The "Not met" and "still off" below are history; status kept PARTLY (not every table is tracked row by row). Backups: `pg_dump -Fc` twice a day, checked, copied to Drive; restore tested (README). **Not met:** `archive_mode` is off on the test copy (`archive_mode=off`, `wal_level=replica`, `archive_command=(disabled)`, and the server's postgresql.conf is the same unless the owner changed it). Also, `audit_log` records the chosen actions, not every row change. See Task 2a. **Build 3:** the steps, with a corrected `archive_command` (write to `.tmp`, then rename), and the hourly Drive copy are in [backup-now.md](backup-now.md) part 5; still off until the owner runs them. **Build 4 (75171b9, migration 056; not on the server yet), part (2):** every change to a row of the 19 tracked hotel and Sulimha tables is recorded automatically in `row_history` by one trigger (old and new row, time, the API user from `app.user`), insert-only and TRUNCATE-proof, so the change log no longer depends on the route writing to `audit_log`. Not tracked: the shared ledger tables (owner's decision), iCal and import bookkeeping (machine state, listed in 056's header), the café | S (owner) | Owner: encrypt the hourly log-archive copy |
| 6 घ | Each record carries its entry date and time, its validity, and the user's identity | HAVE | | **Build 4 (75171b9, migration 058; not on the server yet):** every hotel and Sulimha billing table now has all three, or takes the missing one from its header (the table in Task 2b). Added: `created_at` (default now()) and `created_by` (the API user) on invoice lines, credit note lines, room nights and platform settlement lines; rows from before 058 keep NULL and take the header's time and user. Invoice validity is derived, not a flag: insert-only, ended only by a credit note, and shown as Is_bill_Active in the master bill (6 ङ). Reference tables are listed with the reason they need nothing more. Across all 146 tables it is still 51/55/16/24 (the café's are unchanged) | | Owner runs 058 |
| 6 ङ | A table or materialised view with the Schedule 5 attributes, the bill number running per fiscal year, with a report to view and print | HAVE | GAP | Hotel (c6cea90, migration 054): the read-only view `ird_master_bill` has Schedule 5's 20 attributes with its names, one row per invoice and per credit note; Hotel > Books > Registers > "Master bill (IRD)" by dates and fiscal year, PDF and Excel (sample 11 in [samples/demo](samples/demo/)). Café: none | M (café) | |
| 6 च | The front end prints a bill once. A reprint says "Copy of Original" (प्रतिलिपि) with how many times it was printed, and the count is stored and searchable | HAVE | | `logPrint` (`lib/hotelFolio.ts:364`): copy 0 is the original, and any later print is admin only, with a reason and "Copy of Original (n)" (`lib/hotelDocs.ts:15`; the label since e986d42, was "COPY OF ORIGINAL - n"). Stored in `hotel_print_log` (insert-only). Sample 4. Café: `bill_print_logs` (`lib/cafeReprint.ts`) | | |
| 6 छ | The bill meets the VAT, Income Tax and Excise Acts, in the prescribed format | HAVE | PARTLY | Hotel (2b1de1c): every Schedule 6 field is on the invoice (Task 2d); samples in [samples/demo](samples/demo/). The accountant still confirms the format. Café: S.No and amount in words added (template only); no transaction date or method-of-payment change, no two-copy print | S (café) | Accountant confirms the format |
| 6 ज | A cancellation records its reason, updates the master bill (Schedule 5), and cancelled bills have a report to view and print | HAVE | PARTLY | Hotel: an invoice is never cancelled; a credit note with its reason corrects it, and a full credit prints "CANCELLED BY CREDIT NOTE" (F1) and turns the master bill's Is_bill_Active false (c6cea90). "Corrected and cancelled" report (c6cea90): credit notes, payment voids, renames and channel changes with who, when and why, PDF and Excel (sample 12). Café: cancel with a reason (`orders.ts` ~819, `audit_log order_cancelled`); no master bill | S (café) | |
| 6 झ | Bill and sales details can be viewed and printed in the Schedule 6 format | HAVE | PARTLY | Hotel (2b1de1c): the invoice and the Sales Book in the Schedule 6 format, PDF and Excel (samples 01 to 09 in [samples/demo](samples/demo/)). Café: the Sales Book is in the format; the café invoice still differs (6 छ) | S (café) | |
| 6 ञ | An audit trail or activity log of every user's actions can be viewed and printed | PARTLY | PARTLY | Hotel > Books > Accounts > Audit trail: documents, prints, voids, booking events, renames, channel changes and reopens, with a user filter and PDF and Excel (sample 11). Logins, settings and access are in `audit_log`. Not shown or not logged as rows: rate edits and deletes, room blocks, charge items, the channel and room map | S to M | |
| 6 ट | Nothing entered can be deleted; a mistake is corrected by ending the record's validity and adding a new one, with a separate report of corrected records | PARTLY | GAP | Hotel: folio corrections are reversing lines (`reverses_id`), invoices are corrected by credit notes, payments by a void. **The separate report exists now** (c6cea90: Hotel > Books > Registers > "Corrected and cancelled", sample 12). **Build 4 (75171b9):** rates and channel codes are deactivated instead of deleted (the admin's removal has a reason and is audited), and every change to a booking, rate, setting or room is kept in `row_history`; **Build 5 (059)** adds the shared ledger masters. Still PARTLY: bookings, rates and settings are still corrected in place (the old row is in `row_history`, not a new valid row), and the corrected-records report shows documents only, not `row_history`. Café: the database does not protect paid orders | M | A row-history view in the report, if IRD asks |
| 6 ठ | The database's tables export to Excel or XML and to PDF from the front end | HAVE | PARTLY | Build 3 (93d5c1c, 390ad96): Money > **Data export** (admin, accountant): 8 allowlisted data sets: hotel invoices with their lines, credit notes, payments, the print log, the audit log, the master bill, corrections, Sulimha's journal. Excel and XML, and PDF for the report-type sets (the master bill, corrections). Named columns only, never a password, token, hash or ID number (a test checks); at most 400 days and 50,000 rows; each export is in the audit log (`data_exported`). Samples 13-* in [samples/demo](samples/demo/). The 27 reports keep Excel and PDF. Café: its reports only, no table export of orders | S (café) | |
| 6 ड | An authorised user backs up the database and the log archive from the front end | PARTLY | | **2026-12-27 (the owner's word):** the log archive runs (6 ग) and is copied to Drive every hour by the server, not from the screens. Build 3 (93d5c1c, 390ad96): Owner page > Backups: **Back up now** (admin; the accountant sees the status). The API only writes a request file; root's cron (`scripts/server/backup-requests.sh`, every minute) checks it and runs `backups.sh` (dump, check, Drive copy, stamp); the result shows on the card; audited (`backup_requested`). The API never holds the dump tool's rights, and no text from a user reaches a command. **Not yet:** the log archive, until the owner switches it on (6 ग); it is then copied to Drive every hour | S (owner) | None from the screens; the archive runs on the server |
| 6 ढ | A user manual in Nepali or English, printed **and** as Help inside the software | HAVE | | Printed: pack Part 3. Inside the app (390ad96): **Help** in the top bar opens /help: 16 topics from `docs/help/*.md`, searchable, printable, a "?" link next to the title of every Hotel tab, the stay page, the Owner page's Backups card and Data export. The owner's details are left as [bracketed] fill-ins. A test checks every file is listed, loads and is not empty | | Owner fills in the [brackets] |
| 6 ण | Ready to send data to CBMS's central server through a web service or API | GAP | GAP | Nothing exists. Design in Task 3 | L | IRD CBMS document |
| 6 त | On an electronic payment, Schedule 8 data is sent automatically to the payment operator or provider (for the 10% VAT refund to the consumer) | GAP | GAP | Nothing sends payment data out. The POS machines and QR codes are the banks' devices, outside the software (Task 2h) | L | IRD, accountant, payment operator |
| 6 थ | Bill, payment and VAT-refund details, the transaction reference and the activity log are kept in the database automatically | PARTLY | PARTLY | `hotel_payments` keeps the mode, bank, day, amount, receipt number, an optional `reference` and the user. There is no VAT per payment, no VAT refund, and no required transaction id. A booking's payments link to the booking, not to an invoice; only a counter sale links to its invoice (`invoice_id`). Café: `order_payments` has the mode per part | M | |

### Section 7: cloud-based computing (it applies: bills are issued in a browser and kept on a central server)

| Clause | Requirement | Hotel | Café | Proof or why it is a gap | Size | Outside input |
|---|---|---|---|---|---|---|
| 7 क (1) | Own central server: kept in Nepal, with the location notified to the department and the office beforehand | PARTLY | | **2026-12-27 (the owner's word):** the server address is in the pack (Part 0d, since Build 7). Since 22 Dec 2026 each dump and the uploads copy are encrypted before they leave the server; copies made before that date and the hourly log-archive copy are not. The API and PostgreSQL run on the owner's PC in Patan (WSL2, PM2). The notice is written (Build 6: pack Part 0d, sent with both filings, with the hours and IRD's access); not sent yet, and its server address is still the owner's to fill in. The full backup dumps are kept on Google Drive, outside Nepal (Task 2i) | S | Owner: the notice; a decision on Drive |
| 7 क (2) | The department and the office have access to the central server | PARTLY | | **2026-12-27 (the owner's word):** 060 is run on production and the demo; the pack's sign-in address is now a bracket for a Sulimha-named address (the current one, lhc-cafe-lhc-cafe.vercel.app, names LHC). **Build 5 (a16de8a; migration 060, not on the server yet):** a read-only login, role `ird` (IRD officer), made by the admin on the Users screen with an optional last day (sign-in refused after it). It reaches only Hotel > Books > Registers (Sales register, Master bill, Corrected and cancelled), Sulimha's audit trail, their downloads, Data export and Help; guest ID numbers are hidden; no write, café, LHC ledger, staff, payroll, stock, settings, users or backups route (irdRole.test.ts, the access baseline). Every sign-in, refusal and export is in the audit log and Sulimha's audit trail. **Still PARTLY:** access is through the app, not the server or the database; no print or reprint (a print writes the print log); the packs describe the login in the server notice (0d) and Sulimha Durbar's self-declaration (ird-two-packs) | S | Owner: a Sulimha-named address; create the login when IRD asks, give IRD the address and the password apart |
| 7 ख | Someone else's server: the operator registered in Nepal, the server in Nepal with notice, access, multi-tenant storage, and a Schedule 7 agreement | N/A | | Applies only if the server is rented. Vercel stores no business data and Cloudflare only passes traffic (Task 2i). If IRD treats Cloudflare or Google Drive as "someone else's server", 7 ख and Schedule 7 would apply | | Owner asks the office |

### Section 8: operation

| Clause | Requirement | Hotel | Café | Proof or why it is a gap | Size | Outside input |
|---|---|---|---|---|---|---|
| 8 क | Every transaction is billed through the permitted software | HAVE | | Rooms, extras and counter sales are all hotel invoices. Café extras are LHC's bills (another PAN) | | |
| 8 ख | Other means only with the office's prior approval | HAVE | | Pack wording (555cadc): 2.4 step 4 and 3.5 now allow paper bills only with the tax office's prior approval (8 ख); paper is no longer a normal procedure. The owner still asks the office for that approval | S | Owner asks the office |
| 8 ग | Designated taxpayers send each bill to CBMS at the time of issue | GAP | | As 4 ङ and 6 ण | L | IRD |
| 8 घ | Back up the database and the log for every fiscal year, and keep them as long as the accounts must be kept | PARTLY | | **2026-12-27 (the owner's word):** the log archive runs (6 ग); the uploads copy was installed on 15 Dec 2026 with 2 files and is encrypted since 22 Dec 2026. Dumps twice a day; the newest 28 on the server; Drive keeps every file; the plan keeps the month-end dump 6 years (owner to confirm). Build 3 (93d5c1c): **Fiscal-year archive** on the Owner page (admin) copies a checked dump to `fiscal-year/<FY>/` on the server and on Drive, never pruned. The audit log is inside the dump. **Not yet:** the log archive (6 ग). Uploads are copied once the owner installs F6 | S | Owner: the archive at each year end; the month-end retention |

### Section 9: monitoring

| Clause | Requirement | Hotel | Café | Proof or why it is a gap | Size | Outside input |
|---|---|---|---|---|---|---|
| 9 क | IRD may link the system to CBMS and watch it continuously | GAP | | As 6 ण. **Build 5:** the IRD login (7 क (2)) lets an officer watch the registers and the audit trail at any time, but there is still no CBMS link, which is what 9 क names | L | IRD |
| 9 ख | IRD may inspect and test the system, the equipment and the software at any time | PARTLY | | Possible on site (the PC in Patan). No remote access (7 क (2)) | S | Owner |
| 9 ग | Give the documents, technology, equipment and technical staff needed for an inspection | PARTLY | | The documents exist (pack, schema, configuration). The technical contacts are named in the pack (Part 2.5: the administrator and a second person who can restart the server; their phone numbers are kept out of the repository, Build 7). Still open: the owner signs Part 0d, which promises the inspection | S | Owner |
| 9 घ | Action under the law if a breach is found | N/A | | Consequence, not a requirement | | |

### Schedules

| Clause | Requirement | Hotel | Café | Proof or why it is a gap | Size | Outside input |
|---|---|---|---|---|---|---|
| Sch 1 | The producer certifies the equipment and software (all provisions met; liable if not) to the Director General for listing, with PAN, registration and tax clearance copies | PARTLY | | Drafted as the listing letter, 0a of the producer's pack (555cadc; two packs since ird-two-packs): the producer is the owner personally, with his own PAN and tax clearance (brackets in [owner-fill-in.md](owner-fill-in.md)). Do not sign while GAP rows remain | S (paper) | Owner |
| Sch 2 | The producer's consent letter to the user's tax office | PARTLY | | Drafted as the consent letter, 0c of Sulimha Durbar's pack (555cadc; two packs since ird-two-packs): the owner (producer) consents to Sulimha Durbar (user) using SulimhaDesk 1.0 | S (paper) | Owner |
| Sch 3 | The user's application to its tax office: producer, equipment (with the listing approval number and date), software, a server table, the number of terminals, attachments | PARTLY | | Drafted as the permission letter, 0b of Sulimha Durbar's pack (555cadc; two packs since ird-two-packs), to Sulimha's own tax office. **Have:** the manual, architecture, backup and recovery, the sales report (sample 8), credit note (5), audit trail (11), 20 invoices in Excel (12), reprint "COPY OF ORIGINAL - 1" (4). **Missing:** <br>• (done in d16f6f5: the first copy "Tax Invoice" and second copy "Invoice", Copy of Original (1) and (2), a bill cancelled by credit note, 20 invoices in Excel: [samples/demo](samples/demo/), from the demo copy, watermarked SAMPLE);<br>• the official setup file (a web app has none; decide what to give);<br>• the specification of the equipment;<br>• the number of terminals;<br>• the server table;<br>• the report of the CBMS test-server sync;<br>• the listing approval number (only after Sch 1) | S to L | Owner, IRD |
| Sch 4 | The office's permission letter | N/A | | The office writes it | | |
| Sch 5 | The master bill attributes | HAVE | GAP | c6cea90 (migration 054): all 20 attributes, derived from the documents, the print log and the payments. Four have no source yet and say so honestly: Sync with IRD "Not sent" and Is_realtime false (until CBMS, 4 ङ), VAT_Refund_Amount 0 and Transaction Id the payment references (until Schedule 8). Payment_Method (48c40d7, migration 055) uses the same words and order as the printed invoice; for a booking's invoice it is the booking's modes, with "(paid on the booking)" (see below). Café: none | M (café) | |
| Sch 6 (invoice) | The tax invoice format (and the abbreviated invoice, and the invoice of an income-tax-only registrant) | HAVE | PARTLY | Hotel (2b1de1c): Task 2d, all fields. Café: S.No and in words only | S (café) | |
| Sch 6 (sales book) | The Sales Book format | HAVE | | 2b1de1c: title "Sales Book", Month heading, Export sales and Discount columns, café and hotel, PDF and Excel | S | Accountant: whether sales to foreign guests are exports |
| Sch 7 | The three-party server agreement | N/A | | Only under 7 ख | | |
| Sch 8 | The data sent to the payment operator | GAP | GAP | Task 2h | L | |

## Task 2: facts from the test copy

### a. Log archive (6 ग)

On the test copy:

```
SHOW archive_mode;     -> off
SHOW wal_level;        -> replica
SHOW archive_command;  -> (disabled)
SHOW archive_timeout;  -> 0
```

These are the PostgreSQL defaults. The server will show the same unless the owner changed postgresql.conf. Run the first command below to see.

**What "Log Archive Enabled" means for SulimhaDesk.** It has two layers. Both are needed for the clause as written: "the details of every act in the database are kept automatically", and "backup and recovery".
1. **The database's own log, the write-ahead log (WAL), archived continuously.** Every change between the twice-daily dumps is then kept, and the database can be recovered to any moment, not only to the last dump. This is the literal "log archive" of a DBMS: Oracle's ARCHIVELOG mode, PostgreSQL's `archive_mode`. Today a failure at 13:59 loses up to 8 hours of bills.
2. **An application activity log of every change to a business row.** Today `audit_log`, the print logs and `hotel_reservation_events` record the chosen actions. Rows of `hotel_reservations`, `hotel_rates`, `hotel_settings`, `hotel_charge_items` and the other master tables change with no history of the row itself. A generic history trigger (old row, new row, user, time) on these tables closes it (branch B4).

**What the owner runs on the server** (WSL2 Ubuntu, after a backup, at a quiet hour). Claude has not run any of this.

```bash
# 0. See the present state and where the data lives
sudo -u postgres psql -XAtc "SHOW archive_mode; SHOW wal_level; SHOW archive_command; SHOW data_directory; SELECT version();"

# 1. A folder for the archive, readable by postgres only
sudo mkdir -p /var/lib/postgresql/wal_archive
sudo chown postgres:postgres /var/lib/postgresql/wal_archive
sudo chmod 700 /var/lib/postgresql/wal_archive

# 2. Switch archiving on (gzip: a mostly empty 16 MB segment shrinks to a few KB)
sudo -u postgres psql -XAc "ALTER SYSTEM SET archive_mode = 'on';"
sudo -u postgres psql -XAc "ALTER SYSTEM SET archive_command = 'test ! -f /var/lib/postgresql/wal_archive/%f.gz && gzip -c %p > /var/lib/postgresql/wal_archive/%f.gz.tmp && mv /var/lib/postgresql/wal_archive/%f.gz.tmp /var/lib/postgresql/wal_archive/%f.gz';"
sudo -u postgres psql -XAc "ALTER SYSTEM SET archive_timeout = '1h';"

# 3. archive_mode needs a restart of PostgreSQL (WSL has no systemd by default), then restart the API
sudo service postgresql restart
pm2 restart cafe-nexus-api

# 4. Check: force one segment out and confirm it arrived with no failures
sudo -u postgres psql -XAtc "SELECT pg_switch_wal();"
sudo -u postgres psql -XAtc "SELECT archived_count, last_archived_wal, failed_count, last_failed_wal FROM pg_stat_archiver;"
ls -la /var/lib/postgresql/wal_archive | tail -3

# 5. A base backup to recover from (weekly; the WAL archive replays on top of it)
sudo -u postgres pg_basebackup -D /var/lib/postgresql/base_$(date +%Y%m%d) -Ft -z -P
```

Then copy the archive and the base backup to Google Drive with `rclone copy` (never sync), as backups.sh does. Keep the archive back to the oldest base backup that is kept. A recovery uses `restore_command = 'gunzip -c /var/lib/postgresql/wal_archive/%f.gz > %p'`. Rehearse it once on a test copy before relying on it. Build 3: the hourly Drive copy is a cron line, not a step of backups.sh ([backup-now.md](backup-now.md) part 5). The `archive_command` above was corrected in Build 3: the old one wrote straight to the final name, so an interrupted gzip left a half file that `test ! -f` would then never replace.

### b. Entry time, user and validity on every table (6 घ)

The query matched the column names on all 146 tables:
- **time:** a timestamp column named created, issued, posted, logged, printed, saved, and so on;
- **user:** a column ending in `_by`, or user, staff, username;
- **flag:** status, void, active, cancel, an `is_` column, retired, reversed.

| Has | Tables |
|---|---|
| all three | 51 |
| two | 55 |
| one | 16 |
| none | 24 |

**No entry user** (has a time or a flag but no user): `cafe_tables`, `equipment_items`, `ingredient_price_history`, `inventory_items`, `loyalty_email_verifications`, `loyalty_redemptions`, `menu_categories`, `order_requests`, `qr_session_customers`, `table_requests`, `table_sessions`, `bestseller_cache`, `hotel_channels`, `hotel_charge_items`, `hotel_room_types`, `course_charges`, `event_claim_entries`.

**No validity or status flag** (these include the insert-only documents, whose validity is implied):
- hotel: `hotel_invoices`, `hotel_credit_notes`, `hotel_folio_lines`, `hotel_print_log`, `hotel_reservation_events`, `hotel_rates`, `hotel_settings`, `hotel_room_blocks`, `hotel_ical_conflicts`, `hotel_ical_exports`, `hotel_import_mappings`;
- ledger: `journal_entries`, `audit_log`, `bill_print_logs`, `card_refunds`;
- café: `order_corrections`, `order_payments`, `order_items`;
- masters and logs: `access_bundles`, `access_bundle_versions`, `account_conversions`, `attendance_*`, `credit_settings`, `day_reopens`, `debit_note_allocations`, `equipment_logs`, `event_settings`, `expense_*`, `fee_allocations`, `fx_rates`, `inventory_logs`, `loyalty_point_logs`, `menu_changelogs`, `opening_balance_*`, `payables_settings`, `payroll_rules`, `receipt_allocations`, `report_settings`, `role_*`, `salary_structures`, `settlement_settings`, `staff_shifts`, `stay_events`, `supplier_payment_allocations`, `tax_rates`, `users`, `waste_logs`.

**None of the three (24):**
- hotel: `hotel_invoice_lines`, `hotel_credit_note_lines`, `hotel_platform_settlement_lines`, `hotel_room_nights`, `hotel_channel_room_map`, `hotel_seasons`;
- ledger: `journal_lines`, `ledger_books`, `invoice_sequences`, `voucher_sequences`;
- café: `credit_note_items`, `debit_note_items`, `purchase_bill_items`, `fee_invoice_lines`, `fee_schedule`, `payslips`, `recipes`, `ingredient_components`;
- other: `access_bundle_areas`, `account_conversion_invoices`, `costing_settings`, `operating_profile_usage`, `operating_profiles`, `operating_resources`.

Most of these are document lines that take the header's time and user. The rest are lookup tables.

`audit_log` has `at` and `username` (counted under none of the patterns above, but it has both). Times are `timestamp without time zone` holding UTC on the hotel tables.

Strictly read, 6 घ is met for whole documents (header plus lines). It is not met for `hotel_room_nights`, the rates and seasons, and the sequences.

**Build 4 (migration 058, local demo database after 056 to 058):** the hotel and Sulimha billing tables.

| Table | Entry time | Validity | User |
|---|---|---|---|
| `hotel_invoices` | `created_at` | derived: insert-only; ended only by a credit note (master bill Is_bill_Active) | `created_by` |
| `hotel_invoice_lines` | `created_at` (058) | its invoice's | `created_by` (058) |
| `hotel_credit_notes` | `created_at` | insert-only; never ended | `created_by` |
| `hotel_credit_note_lines` | `created_at` (058) | its credit note's | `created_by` (058) |
| `hotel_folio_lines` | `created_at` | insert-only; a mistake is a reversing line (`reverses_id`) | `created_by` |
| `hotel_payments` | `created_at` | `status`, `voided_at`, `void_reason` | `created_by`, `voided_by` |
| `hotel_print_log` | `printed_at` | insert-only | `printed_by` |
| `hotel_reservations` | `created_at`, `updated_at` | `status`, `cancel_reason` (history in `row_history`) | `created_by`, `updated_by` |
| `hotel_reservation_events` | `created_at` | insert-only | `user_name` |
| `hotel_room_nights` | `created_at` (058) | its booking's; a removed night is in `row_history` | `created_by` (058) |
| `hotel_platform_settlements` | `created_at` | `status`, `voided_at`, `void_reason` | `created_by`, `voided_by` |
| `hotel_platform_settlement_lines` | `created_at` (058) | its settlement's | `created_by` (058) |
| `hotel_commissions` | `created_at` | `status`, `voided_at`, `void_reason` | `created_by`, `voided_by`, `paid_by` |
| `hotel_device_settlements` | `created_at` | `status`, `voided_at`, `void_reason` | `created_by`, `voided_by` |
| `hotel_cash_counts` | `counted_at` | `status`, `voided_at`, `void_reason` | `counted_by`, `voided_by` |
| `account_change_requests` | `requested_at`, `decided_at` | `status` (forward only) | `requested_by`, `decided_by` |
| `journal_entries` (shared, untouched) | `created_at` | insert-only; corrected by a reversing entry (`reverses_entry_id`) | `created_by` |
| `journal_lines` (shared, untouched) | its entry's | its entry's | its entry's |
| `row_history` (056) | `changed_at` | insert-only | `changed_by` |

Rows written before 058 keep NULL in the new columns: giving them the migration's time would be a false entry time.

Reference tables, listed only (what they have, and why nothing is added):
- `hotel_rates`: `updated_at`, `updated_by`, `active` (056): settings, with each change in `row_history`.
- `hotel_channel_room_map`: `active`, `deactivated_by`, `deactivated_at` (056): a lookup of channel codes; changes in `row_history`.
- `hotel_settings`: `updated_at`, `updated_by`: one settings row; each change in `row_history`.
- `fx_rates`: `created_at`, `entered_by`: one NRB rate per day; corrections in `row_history`.
- `hotel_room_blocks`: `created_at`, `created_by`, `released_at`, `released_by`: a block is released, not deleted.
- `hotel_rooms`: `status`, `status_by`, `status_at`: the room list (the café's tables); housekeeping in `hotel_room_status_log`.
- `hotel_room_types`, `hotel_channels`, `hotel_charge_items`: `active` only: short lists the admin keeps; who changed what is in `row_history`.
- `hotel_seasons`: none: date ranges for rates; every change in `row_history`.
- `voucher_sequences`, `ledger_books`, `accounts` (shared): counters and the chart; not billing records (the number on each document is the record).

### c. Deletes and overwrites, and what protects them (6 ख, 6 ट)

**Hotel and ledger tables**

| Route or code | What it does | Database protection |
|---|---|---|
| `DELETE /hotel/rates/:id` (`routes/hotel.ts:744`) | deletes a rate | none |
| `DELETE /hotel/channel-room-map/:id` (`routes/hotel.ts:788`) | deletes a channel room code | none |
| `lib/hotel.ts:178`, `routes/hotel.ts:658`, `lib/icalSync.ts:96` | delete `hotel_room_nights` (a cancel, a shortened stay, a released block) | none. The booking change is in `hotel_reservation_events` (insert-only) |
| `DELETE /hotel/books/accounts/:code` (`lib/sulimhaChart.ts:153`) | deletes a Sulimha account only if it was never used, has no children and no change request; audited | `accounts_parent_book` checks the book only |
| `DELETE /hotel/books/opening/lines/:id` (`lib/sulimhaBooks.ts:376`) | deletes a draft opening line before confirmation; logged in `opening_balance_log` | none |
| Updates in place: `hotel_reservations` (guest, dates, status, channel), `hotel_settings` (seller name, PAN, address, VAT switch), `hotel_rates`, `hotel_charge_items`, `hotel_rooms` | edit masters | none. An invoice freezes the seller's and buyer's fields on itself, so later edits do not change it |
| Issued documents: `hotel_invoices` and their lines, `hotel_credit_notes` and their lines, `hotel_folio_lines`, `hotel_print_log`, `hotel_reservation_events`, `hotel_room_status_log`, `journal_entries`, `journal_lines`, `audit_log` | no route changes them | **insert-only** triggers (UPDATE and DELETE refused) |
| `hotel_payments`, `hotel_cash_counts`, `hotel_device_settlements`, `hotel_platform_settlements` | void with a reason | **void-only** triggers |
| `hotel_commissions`, `account_change_requests` | status forward only | guard triggers |
| Any of the above | TRUNCATE, or the owner disabling triggers | **not protected** (F4). **Build 4:** TRUNCATE refused on 22 tables (057); the API on `sulimhadesk_app`, which owns nothing (Task 2k) |

**Café, school and other tables (LHC today)**

- **Real deletes:**
  - unpaid bill items and KOTs (`orders.ts:948`, `:1033`, with `order_kot_cancellations` and `order_corrections` rows);
  - waste rows and loyalty redemptions of a cancelled order (`orders.ts:805`, `:817`);
  - masters: users, bundles, equipment, inventory items, menu categories and items (never sold only), recipes, costing, ingredient suppliers, staff comments, tables, waste entries, expense attachments;
  - QR sessions and email codes.
- **No trigger** on `orders`, `order_items`, `order_payments`, `credit_notes`, `customer_receipts`, `purchase_bills`, `fee_invoices`, `debit_notes`, `expenses`, `supplier_payments` or `voucher_sequences`. The UPDATEs tested in the claims audit (K2) went through.
- `DELETE /loyalty/customers/:id` archives; it does not delete.

**Build 4 (migration 056, branch `ird-build-4`; not on the server yet).** What each tracked table gets. Every UPDATE and DELETE on these 19 tables (22 with Build 5's 059, below) writes the old row (and the new one) to `row_history` with `changed_by` = the API user of the transaction (`lib/actor.ts`; NULL for the iCal job's own changes when no person did them, and for the café's `routes/stays.ts`, which is not changed in this build).

| Table | Before | After Build 4 |
|---|---|---|
| `hotel_reservations` | updated in place | history; a booking with a folio line, an invoice or a payment is never deleted (trigger); no DELETE right for the app |
| `hotel_room_nights` | deleted on a cancel or a shorter stay | still deleted, each kept in history; `created_at`, `created_by` (058) |
| `hotel_rates` | `DELETE /hotel/rates/:id` deleted it | deactivated (`active`, `deactivated_by`, `deactivated_at`); `?remove=1` is the admin's with a reason, history and `audit_log` "hotel rate removed"; saving the rate again turns it back on; the rate lookup ignores inactive rates |
| `hotel_channel_room_map` | `DELETE` deleted it | the same as rates ("hotel channel room code removed"); adding an inactive code again reactivates it |
| `hotel_settings`, `hotel_charge_items`, `hotel_rooms`, `hotel_room_types`, `hotel_seasons`, `hotel_channels`, `hotel_room_blocks`, `fx_rates` | updated in place, no row history | history |
| `hotel_payments`, `hotel_platform_settlements`, `hotel_commissions`, `hotel_device_settlements`, `hotel_cash_counts`, `account_change_requests` | void-only or forward-only triggers | the same, plus the history of each void; no DELETE right for the app |
| `hotel_service_requests` | updated in place | history |

**Build 5 (migration 059):** `accounts` (key `code`), `opening_balance_lines` and `ledger_settings` (key `id`) get the same history trigger and the TRUNCATE guard. History only: no update or delete is refused, so LHC's and Sulimha's ledger screens behave as before.

Not tracked, and why: `journal_entries`, `journal_lines` are shared with LHC's book and already insert-only; the iCal feeds, events, exports and conflicts and the import mappings are the sync job's own state, rewritten every 15 minutes, with no money in them; the insert-only documents need none.

Not counted (Build 14 addendum 1): `access_bundle_actions` (062, history and TRUNCATE guard), `activity_log` (063, insert-only and TRUNCATE guard) and `roles` (066, history and TRUNCATE guard) have the same guards but hold the app's access settings and its use, not tax records, so the counts here and in the pack (22 keep history, 25 refuse TRUNCATE) leave them out. The list is [non-tax-tables.json](non-tax-tables.json); `irdOwnerChecks.test.ts` runs the owner's check queries on a test database against it.

### k. The protection on a real PostgreSQL (6 ख, F4; Build 4)

Tested on a local PostgreSQL 18 (never the server), in a fresh database with the migrations, by `src/__tests__/dbProtectionPg.test.ts` (`TEST_PG_URL` and `TEST_PG_APP=1`). Every attempt runs in a transaction that is rolled back.

| Who | Attempt | Result |
|---|---|---|
| sulimhadesk_app | TRUNCATE on each of the 22 protected tables (25 after Build 5's 059; ledgerHistory.test.ts) | refused: permission denied (and the trigger would refuse it too) |
| sulimhadesk_app | ALTER TABLE hotel_invoices DISABLE TRIGGER | refused: must be owner of table hotel_invoices |
| sulimhadesk_app | ALTER TABLE ... DISABLE TRIGGER ALL | refused: must be owner of table row_history |
| sulimhadesk_app | DROP TRIGGER | refused: must be owner of relation hotel_invoices |
| sulimhadesk_app | DROP FUNCTION (the guard) | refused: must be owner of function hotel_doc_insert_only |
| sulimhadesk_app | SET session_replication_role = replica | refused: permission denied to set parameter "session_replication_role" |
| sulimhadesk_app | UPDATE hotel_invoices (insert-only) | refused: hotel_invoices is insert-only: rows are never changed or deleted |
| sulimhadesk_app | DELETE FROM hotel_invoices | refused: permission denied for table hotel_invoices |
| sulimhadesk_app | UPDATE audit_log | refused: permission denied for table audit_log |
| sulimhadesk_app | INSERT INTO row_history (forge a history row) | refused: permission denied for table row_history |
| sulimhadesk_app | DELETE FROM hotel_payments (void-only) | refused: permission denied for table hotel_payments |
| sulimhadesk_app | DROP TABLE | refused: must be owner of table hotel_rates |
| sulimhadesk_app | ALTER TABLE ... OWNER TO sulimhadesk_app | refused: must be owner of table hotel_invoices |
| sulimhadesk_app | CREATE TABLE (in schema public) | refused: permission denied for schema public |
| superuser (postgres) | TRUNCATE hotel_invoices | refused: hotel_invoices is protected: TRUNCATE is refused (rows are never removed) |
| superuser (postgres) | UPDATE hotel_invoices | refused: hotel_invoices is insert-only: rows are never changed or deleted |
| superuser (postgres) | ALTER TABLE ... DISABLE TRIGGER, then UPDATE | **allowed** |
| superuser (postgres) | DROP TRIGGER, then UPDATE | **allowed** |
| superuser (postgres) | SET session_replication_role = replica, then UPDATE and TRUNCATE | **allowed** |
| table owner (not superuser) | ALTER TABLE ... DISABLE TRIGGER, then UPDATE | **allowed** |
| table owner (not superuser) | DROP TRIGGER | **allowed** |
| table owner (not superuser) | SET session_replication_role = replica | refused: permission denied to set parameter "session_replication_role" |

What this means: the triggers stop every user's ordinary statement, the superuser's included. A superuser can switch them off in three ways, and a table owner in two (not `session_replication_role`, which needs a superuser). PostgreSQL has no setting that takes this away from a superuser. So the API runs as `sulimhadesk_app`, which owns nothing and holds only the rights its routes use (`db/roles/app_role.sql`); postgres is used only by the owner for backups, migrations and restore tests ([db-role.md](db-role.md)).

Also checked locally (Build 4):
- The whole API suite ran on that PostgreSQL as postgres and as `sulimhadesk_app`, and the demo was reset and seeded with the API on `sulimhadesk_app` (`reset.sh` with `DEMO_OWNER_URL`). One blocker was found and fixed in the grants: `LOCK TABLE hotel_invoices IN SHARE ROW EXCLUSIVE MODE` (the extras invoice) needs a table-level UPDATE right; the insert-only trigger still refuses every UPDATE.
- `pg_dump -Fc` of the seeded demo restored with `pg_restore --no-owner` into an empty database in 1.8 s: the row counts of 8 tables matched, the 22 TRUNCATE triggers, the 19 history triggers and row_history's own guard came back, and TRUNCATE was refused in the copy. `rehearsal.sh restore-drill` itself needs the server's sudo and was not run; it uses postgres and is unchanged.

### d. The hotel invoice PDF against Schedule 6 (`invoicePdf`, `lib/hotelDocs.ts:145`)

**Build 1 (2b1de1c):** every **missing** item below is now on the invoice: Transaction date beside Invoice issue date, Method of payment (the modes, or "Credit"), S.No, a discount shown as "Amount before discount" and "Less discount", and the original prints two copies ("TAX INVOICE" first copy, buyer; "INVOICE" second copy, seller) in one print and one log entry. Copy of Original (1) and (2) are samples 02 and 03 in [samples/demo](samples/demo/). The table shows the state at the audit.

| Schedule 6 field | On the hotel invoice | State |
|---|---|---|
| Title "Tax Invoice" | "TAX INVOICE" (after Sulimha's VAT date). Before it: "INVOICE", which matches the Schedule 6 ख format for income tax only | have |
| Bill Number | "No." SD-TI-2083/84-00008 | have |
| Transactions Date | none. The stay box has Arrival and Departure, and a counter sale has "Date" | **missing** (named differently) |
| Invoice Issue Date | "Date" (BS with AD) = `invoice_date` | have, under another name |
| Seller's PAN, Name, Address | in the header band, "PAN / VAT No." | have |
| Purchaser's Name, Address, PAN | "Billed to" box; PAN and address printed only when given | have (when entered) |
| Method of payment: Cash / Cheque / Credit / other | none on a booking invoice (only "Paid" and "Balance due" amounts). A counter sale lists "Received (counter sale)" by mode | **missing** on booking invoices |
| S.No. | none | **missing** |
| Details | "Description" (room, nights and dates; the charge) | have |
| Quantity | "Qty" | have |
| Per Unit Amount | "Rate (Rs.)" | have |
| Total Amount (per line) | "Amount (Rs.)" | have |
| Discount % | none. A discount is a negative folio line | **missing** |
| Taxable Amount | "Taxable amount" | have (tax invoice) |
| VAT 13% | "VAT 13%" | have |
| Total | "Total" | have |
| In words | "In words" | have |
| Authorised Signature | a signature line, plus "Prepared by" | have |
| First copy "Tax Invoice", second copy "Invoice" (Schedule 3 list) | one copy is printed. A second print is "COPY OF ORIGINAL - n", admin only | **missing** |
| Reprint "Copy of Original (1)" and "(2)" (Schedule 3 list) | "COPY OF ORIGINAL - 1, 2, ..." | have. The pack has sample 4 (copy 1) only; add copy 2 |

The abbreviated tax invoice in Schedule 6 is not used: every hotel invoice is a full one.

The credit note (`creditNotePdf`) has no Schedule 6 form. It carries the number, date, invoice and reason, the lines, taxable amount, VAT, in words and a signature.

### e. The hotel sales register against the Schedule 6 Sales Book

**Build 1 (2b1de1c):** both registers are titled "Sales Book", head with the month (BS), and have Export sales (0; the accountant decides on foreign guests) and Discount columns. The table shows the state at the audit.

| Sales Book | Sulimha Durbar: Sales Register (`hotelSalesRegisterDoc`, `exportDocs.ts:545`) | State |
|---|---|---|
| Title "Sales Book" | "Sulimha Durbar: Sales Register" | named differently |
| Name of Firm, PAN | Sulimha's header (`sulimhaHeader`): name and PAN/VAT 108826304 | have |
| Duration: Month and Year | any range of days (BS with AD). A month can be chosen, but the heading is a range | partly |
| Date | Date (BS · AD) | have |
| Bill No | Bill number | have |
| Buyer's Name | Buyer | have |
| Buyer's PAN | PAN | have |
| Total Sales | Total | have |
| Non Taxable Sales | Non-taxable | have |
| Export Sales | none | **missing**. Sales to foreign guests may count as exports: the accountant decides |
| Discount | none | **missing** |
| Taxable Sales: Amount, Tax | Taxable, VAT | have |
| (extra) | Reference (booking or channel), Type / state | extra columns, allowed |
| Total amount row | Total row | have |

LHC's Sales Register (`exportDocs.ts:495`) has the same columns and the same two gaps. Its note says "No exports".

### f. Schedule 5 attributes mapped to hotel columns

**Build 2 (c6cea90, migration 054):** the view `ird_master_bill` now derives every attribute below. The table shows the state at the audit.

| Attribute | Hotel column | State |
|---|---|---|
| Fiscal Year | not a column. It is inside `invoice_no` (2083/84) and follows from `invoice_date` | derivable |
| Bill_no | `hotel_invoices.invoice_no` | present |
| Customer_name | `buyer_name` (frozen) | present |
| Customer_Pan | `buyer_pan` | present |
| Bill_Date | `invoice_date` (and `created_at`, the time in UTC) | present |
| Amount | not stored (the sum of `hotel_invoice_lines.amount` before any discount line) | derivable |
| Discount | none (a discount is a negative folio line) | **missing** |
| Taxable_Amount | `net` | present |
| Tax_Amount | `vat` | present |
| Total_Amount | `total` | present |
| Sync with IRD | none | **missing** |
| IS_Bill_Printed | `hotel_print_log` has a `copy_no = 0` row (20 of the 35 hotel invoices on the test copy have been printed) | derivable |
| Is_bill_Active | none. Inactive when credit notes cover the full total (`cancelledBy`) | derivable, no column |
| Printed_Time | `hotel_print_log.printed_at` of copy 0 | derivable |
| Entered_By | `created_by` | present |
| Printed_by | `hotel_print_log.printed_by` of copy 0 | derivable |
| Is_realtime | none | **missing** |
| Payment_Method | not on the invoice. `hotel_payments.mode` is per booking (one booking may have several modes and two invoices); only a counter sale has `invoice_id` | **missing** as an attribute (Build 3: see the limit below) |
| VAT_Refund_Amount | none | **missing** |
| Transaction Id | `hotel_payments.reference` (optional, free text, per payment, not per invoice) | **missing** as an attribute |

Count: 6 present, 7 derivable, 7 missing.

**The limit of Payment_Method (Build 3, 48c40d7, migration 055).** A booking's payments are on the booking, not on an invoice: the CHECK of migration 051 lets `hotel_payments.invoice_id` be set only on a counter sale, there is no allocation table, and a platform settlement is per booking. So the method of one booking invoice cannot be known. The print and the view now say the same thing in the same order: the distinct modes paid on the booking, then "(paid on the booking)", for example "Card (Nabil POS), Cash (paid on the booking)"; "Credit" when nothing is paid. A counter sale is paid at the sale, so its invoice shows its own modes without the suffix. Per-invoice methods for bookings would need a payment allocation table: a later build, if IRD asks.

**Credit notes.** `hotel_credit_notes` (note_no, invoice_id, note_date, kind, reason, net, vat, total, created_by, created_at) is its own series. In a master view a credit note would appear in one of two ways:
- as its own row, with negative amounts and the invoice number as a reference (as the sales register does);
- or in a separate return view, if CBMS wants a separate "bill return" call.

Only IRD's document settles which. In both cases an invoice that is credited in full becomes `Is_bill_Active = false`.

### g. Help, exports and backup

- **Help (6 ढ):** none in the app. There is no Help page or link, and the About card (`settings.tsx:102`) shows only the release. The manual exists only as pack Part 3.
- **Exports (6 ठ):**
  - **Excel and PDF, from a screen:** these 27 reports:
    - sulimha-trial-balance, sulimha-audit-trail, sulimha-profit-loss, sulimha-balance-sheet;
    - hotel-receivables, hotel-commissions, hotel-sales-register, hotel-payments, hotel-deposits;
    - sales-register, purchase-register, audit-trail, payroll-register, salary-tds;
    - fees-due, fees-collected, batch-fees, tds-payable, advance-course-fees, vat-return, tds-receivable;
    - day-book, trial-balance, profit-loss, balance-sheet, customer-statement, supplier-statement.
  - **No XML** anywhere.
  - **Not exportable as tables:** `hotel_invoices` with its lines, `hotel_credit_notes` with its lines, `hotel_reservations`, `hotel_folio_lines`, `hotel_print_log`, the raw `audit_log`, `loyalty_customers`, `hotel_rates`, and every other table not behind a report.
- **Backup (6 ड):** only the server's cron (`backups.sh`, twice a day). The admin sees the last backup's time on the Owner page (`BACKUP_STAMP_PATH`). No screen starts a backup, and there is no log archive to back up (a).

### h. Card and QR payments, Schedule 8 (6 त, 6 थ)

| Schedule 8 field | What the hotel stores | State |
|---|---|---|
| Seller PAN | `hotel_settings.sulimha_pan`; frozen on the invoice (`seller_pan`) | have |
| Invoice Number | `hotel_invoices.invoice_no`. A payment links to its invoice only on a counter sale (`hotel_payments.invoice_id`); a booking's payments link to the booking | partly |
| Payment Date | `hotel_payments.day` (and `created_at`) | have |
| Total Amount | `hotel_payments.amount` (the payment), `hotel_invoices.total` (the invoice) | have |
| VAT | on the invoice only, not per payment | partly |
| 10% of the VAT | not computed or stored | missing |
| Customer Id | the booking's customer (`hotel_reservations.customer_id` to `loyalty_customers`); a counter sale has only `buyer_name` | partly |
| Transaction Identification No. | `hotel_payments.reference`: optional free text that staff type from the slip | partly |

- **Devices:** Sulimha Nabil POS, HBL POS, Nabil QR and HBL QR are the banks' devices, outside the software. Staff choose the mode and may type the reference. The software does not talk to them.
- **Sending:** nothing could send this data to a payment operator. There is no outgoing integration apart from email (Resend) and the NRB rate fetch.
- Test copy, hotel payments by mode: cash 13, nabil_pos 8, ota_collect 5, bank_transfer 3, hbl_pos 1, nabil_qr 1.

### i. The real topology and where business data is stored

| Part | What it is | Business data stored there? |
|---|---|---|
| Browser (reception PCs, phones) | runs the screens | No. Only the login token, the QR cart and page settings in localStorage |
| Vercel | serves the static screens (built from GitHub main) | No. Code only, no API data |
| Cloudflare tunnel (`api.sulimhadurbar.com`) | https in, tunnel to the PC | Not stored, but Cloudflare terminates TLS, so every request and answer passes through its network decrypted |
| Owner's PC in Patan (WSL2 Ubuntu): API under PM2, PostgreSQL `cafenexus`, uploaded files | the central server | **Yes: all of it** |
| Resend | sends the email | Messages only: the backup-failure alert, the 10 pm daily summary (LHC's figures), calendar-sync alerts (room, platform, dates), loyalty sign-in codes. Resend keeps its sending logs |
| Google Drive (`gdrive:CafeNexusBackups`) | backup copies (dumps, uploads, the log archive) | **Yes: full copies of the database**, outside Nepal. The owner, 28 Dec 2026: a dedicated Google account since then, the dumps encrypted before they leave; the log archive's copy is not encrypted, and the earlier unencrypted copies are still in the old personal Drive (out of the server's reach) |
| Nepal Rastra Bank API | the daily USD rate | No (read only) |
| Cloudinary (optional, `CLOUDINARY_*`) | picture upload for the menu | menu pictures only, if set |

**Which sub-clause fits:** 7 क (own server). The central server is the owner's own PC in Nepal. What 7 क requires:
1. A prior notice of the server's location to the department and Sulimha's office.
2. Access for the department and the office.

Nothing else: there is no Schedule 7 agreement under 7 क.
- **Risks to raise with the office:**
  - the Drive copies are full copies of the data outside Nepal: encrypt them (`CRYPT_REMOTE`; the owner says the dumps are, since 28 Dec 2026, but not the log archive's copy or the old copies in the personal Drive), or keep a copy in Nepal and ask;
  - Cloudflare terminates TLS;
  - if the office treats either as "someone else's server", 7 ख applies: the operator registered in Nepal, the server in Nepal, multi-tenancy, and a Schedule 7 agreement. Neither Google nor Cloudflare meets that, so the answer matters before filing.
- **The café** is on the same server and database. 7 ख (4) multi-tenancy concerns other people's servers, but expect the office to ask how LHC's and Sulimha's data are kept apart. The answer: two books, every ledger query names its book (`ledgerBookLint.test.ts`), and separate document series.

### j. Pack wording the procedure contradicts (4 क-ख, 4 ङ, 8 ख)

**Build 1 (555cadc):** every row below is rewritten in `scripts/ird/build_pack.py` (Part 0 split into 0a, 0b and 0c; Part 1 §1 and §5; 2.1; 2.4 step 4; 2.7; 3.5). The table shows the wording at the audit.

The brief named 2.7 and 3.7; the pack's own numbers are used here (its user manual ends at 3.5).

| Place in the pack | Present wording | Conflict | What it must become (draft later) |
|---|---|---|---|
| Part 0, addressee and subject | one letter to the Director General for "enlistment ... and permission to issue electronic bills" | Listing is the producer's Schedule 1 to the DG (3 ख). Permission is the user's Schedule 3 to its own tax office (4 ख) | two letters: Schedule 1 (producer to the DG) and Schedule 3 (Sulimha to its office), each on the procedure's form |
| Part 0 and Part 1, the scope | Sulimha already "issues tax invoices from this software" (by implication: SD-TI- since 11 Dec) | 4 क: only after permission | owner and accountant decide what to say about bills issued before permission |
| Part 1 §5 | "I will give IRD officers access ... whenever they ask" | 7 क (2) wants access to the server arranged, not only promised | name the access (an IRD login or a read-only role), once it exists |
| 2.1 (cloud services paragraph) | "No data-centre agreement is needed: ... own server at [location], and no cloud service above keeps accounting records apart from the backup copies on the owner's Google Drive" | 7 क (1): a server in Nepal **with prior notice**. The Drive copies are outside Nepal | add the notice and the Drive decision |
| 2.4, restore step 4 | "enter any bills written on paper meanwhile" | 8 ख: paper bills need the office's prior approval | "with the office's prior approval (8 ख), bills written on ... are entered ..." or remove |
| 2.7 | "No CBMS connection. Sulimha's turnover is below the CBMS threshold [verify]" | 4 ङ: a cloud-based system must send to CBMS at the time of issue; 6 ण: the software must be ready to | remove the threshold reasoning; state the CBMS status truthfully (Task 3) |
| 3.5 "If the software is unreachable" | "Write bills on numbered paper and enter them afterwards with the correct date" | 8 ख | "Ask the tax office's approval before issuing bills any other way (section 8 ख); then ..." The owner decides the fallback |

## Task 3: CBMS design note (no code)

**Where the outbox sits.** A table `ird_outbox` holds one row per event. A row is written in the **same transaction** as the document, so a document never exists without its row:
- an invoice issued (`lib/hotelFolio.ts` issue, `lib/hotelCounter.ts`);
- a credit note issued (`lib/hotelFolio.ts` ~353).

Each row holds:
- the document type and id;
- the payload frozen at issue (the Schedule 5 fields from Task 2f: fiscal year, bill or note number, its invoice for a note, buyer name and PAN, date, amount, discount, taxable, VAT, total, payment method);
- `state` (pending, sent, failed, rejected), `attempts`, `last_error`, `sent_at`, `response_ref`;
- `is_realtime`: true when the first attempt succeeded within the issue request's few seconds, false when it was sent later by the retry job.

"Sync with IRD" in the master view (6 ङ) is read from this table. It is not a column on the invoice, so the insert-only document tables stay untouched.

**The sender.**
- **At issue:** after the document's transaction commits, the API tries the send at once with a short timeout (for example 3 s), so a slow IRD never blocks the desk.
- **Retries:** a job every minute picks up pending and failed rows (`FOR UPDATE SKIP LOCKED`) and retries with backoff (1, 5, 15, 60 minutes, then hourly).
- **IRD's answers:** a duplicate answer counts as sent; a validation error is `rejected` and goes to the admin.
- **The switch:** off by default. Credentials go in .env (`CBMS_URL`, `CBMS_USER`, `CBMS_PASSWORD`), never in the database or the code.
- **Logging:** each attempt goes to the server log, and each state change to `audit_log`.

**When IRD is unreachable.**
- Billing goes on. Every bill stays pending and is sent when IRD answers, in number order, with `is_realtime = false`.
- The Owner page and the desk show "N bills not yet sent to IRD (oldest at ...)". An email goes out after a threshold, for example 1 hour.
- A bill is never held back or renumbered because of CBMS.
- Whether IRD accepts late sends, and within how long, is an unknown (below).

**Testing.**
- Unit tests: the payload builder against fixtures, the retry and state machine, and rejected payloads, with a fake HTTP client.
- Then IRD's test server with the test credentials: send the 20 sample invoices and 2 credit notes on a test copy, read back what IRD shows, and print the "materialised view synced to CBMS's test server" report that Schedule 3 asks for. That report is the master view (6 ङ) with the outbox's state.

**Unknowns that only IRD's API document can settle.**
1. The endpoint URLs (test and live), and whether a bill and a credit note (bill return) are separate calls.
2. Authentication: user and password per call, a token, or a certificate. Who issues it to Sulimha.
3. The exact field names, types and formats: the date in BS or AD, and in which string format; the fiscal year format; decimals and rounding.
4. Required versus optional fields (buyer PAN when there is none; payment method values; transaction id).
5. How a credit note references its invoice, and how a full cancel is sent (a credit note, or a cancel call).
6. Whether `isrealtime` and the client's own timestamp are sent fields, and how late a non-realtime send may be.
7. Response codes: success, duplicate, validation error, and whether a duplicate is safe to treat as success.
8. Rate limits and batch sending.
9. Whether non-VAT invoices (SD- before 11 Dec) and pre-permission invoices are sent at all.
10. Whether the café (LHC) must sync too before it moves to Sulimha's PAN.
11. What the Schedule 3 "test server materialised view report" must look like.

Integrators commonly describe a JSON bill call and a bill-return call with username, password, seller PAN, buyer, fiscal year, invoice number and date, and amounts. Treat that as unverified until IRD's document is in hand.

**Size:** L, about 1 to 2 weeks after the document arrives.
- 1 migration (the outbox) and the master view (from B3).
- The sender, the retry job, the status screen and the tests.
- A test-server run with the samples.

**What the owner obtains from IRD first:**
- the CBMS API document for the current version;
- test credentials and the test server URL for PAN 108826304;
- a written answer on whether Sulimha (cloud-based, 4 ङ) must sync from permission day, and how bills issued before permission are treated.

## Series at go-live

The question: once IRD grants permission, can a settings change start the official SD-TI- series, so that the test invoices issued before it are not part of it?

**How the number is made today** (`nextVoucherNumber` in `lib/fiscal.ts`; the hotel calls it from `lib/hotelFolio.ts` and `lib/hotelCounter.ts`):
- one row in `voucher_sequences` per voucher type and BS fiscal year. The hotel's tax invoice is type `SDTI`, prefix `SD-TI` while Sulimha's VAT is on (else `SD`);
- each invoice adds 1 to `last_number` inside the invoice's transaction, so the series is gap-free;
- the number is `prefix-FY-00000`, for example SD-TI-2083/84-00012;
- the prefix is stored when the row is first made for that year, and never read from the settings again;
- `hotel_invoices.invoice_no` is unique.

**Finding:** no. No setting, screen or API route changes the prefix or the counter of an existing row. So the official series cannot start at go-live by a settings change alone. There are three ways:

| Way | What it does | Effect |
|---|---|---|
| 1. Wait for the new fiscal year | 1 Shrawan 2084 (about mid-July 2027) makes a new row, so numbers start at SD-TI-2084/85-00001 by themselves | No change at all. Only if permission and go-live fall on that date |
| 2. A one-off data change, run by the owner after a backup | `UPDATE voucher_sequences` for (`SDTI`, 2083/84): a new prefix (for example `SD-TI1`) and `last_number` 0. The next invoice is SD-TI1-2083/84-00001 | A data change on a numbering table; it needs the accountant's and the office's agreement and an audit-log note. Resetting the counter **without** a new prefix fails safely: the next number collides with the unique `invoice_no` and the invoice is refused |
| 3. A small code change | A go-live prefix setting (admin only, typed confirmation, audited), used only when the year's row is first made or switched once | A build of its own, with a test; no migration if the setting lives in an existing settings table |

Either way the test invoices (SD- and SD-TI- before permission) stay in the insert-only tables, the registers and the audit trail; nothing is deleted or renumbered. A cut-off note is needed: the date, the last test number and the first official number, signed by the owner and given to the office.

**Decision for the owner:** ask the accountant and the tax office which they want (the new year, a new prefix, or the test numbers continuing as official with a cut-off note). Nothing is built until then.


## Proposed build order (branches)

**Can start now**

| Branch | What | Size | Migration | Closes |
|---|---|---|---|---|
| B1 `ird-pack-wording` | Rewrite pack 2.1, 2.4 step 4, 2.7 and 3.5; split Part 0 into a Schedule 1 letter and a Schedule 3 letter; Part 1 §5; add the missing samples (Copy of Original 2; the first and second copies) once B2 exists | S | no | 8 ख, Task 2j, part of Sch 3 |
| B2 `ird-invoice-format` | Hotel invoice: S.No, method of payment (the modes paid, or "Credit" when nothing is paid), "Transaction date" (the stay, or the sale day) next to "Invoice issue date", a Discount line when a discount line exists; print the original as two copies ("Tax Invoice" and "Invoice") in one print and log. Sales book: Export sales and Discount columns, the "Sales Book" title, a month and year heading. Same for the café's tax invoice (in words, S.No) before it moves | S to M | no | 6 छ, 6 झ, Sch 6 |
| B3 `ird-master-bill` | View `ird_master_bill` (hotel invoices and credit notes, the Schedule 5 attributes, with fiscal year, discount, printed flags and active flag derived), a screen with PDF and Excel, and the "cancelled and corrected records" report | M | yes (a view) | 6 ङ, 6 ज, 6 ट report, Sch 5 |
| B4 `ird-db-hardening` | F4 (BEFORE TRUNCATE triggers on the protected tables; an app role that does not own them); a row-history trigger on hotel_reservations, hotel_rates, hotel_settings, hotel_charge_items, hotel_rooms, hotel_room_nights and the channel map; rates and channel map deactivated instead of deleted; F3 for the café before it moves | M | yes; the owner runs it and changes the DB role | 6 ख, 6 ग (2), 6 घ, 6 ट |
| B5 `ird-help-backup-export` | In-app Help (the manual, per page, from the repo's Markdown); "Back up now" for the admin, through a server job the app requests (it writes a request file that the cron picks up; the API never holds the dump tool's rights); the WAL archive copy and the fiscal-year-end backup in backups.sh; table exports (the hotel documents, the audit log, the print log) in Excel and XML | M | maybe | 6 ग (1) with the server commands, 6 ड, 6 ढ, 6 ठ, 8 घ |
| B6 `ird-access` (paper and setup) | An IRD read-only bundle and user, or a read-only DB role; the location notice | S | no | 7 क (1), 7 क (2), 9 ख |

**Waits for IRD**

| Branch | What | Waits for |
|---|---|---|
| B7 `cbms-outbox` | Task 3 | the CBMS API document and test credentials |
| B8 `payment-vat-refund` | Schedule 8 to the payment operator; the VAT and the 10% per payment; a required transaction id on card and QR | IRD and the accountant on whether it applies; the operator's interface |

Order: B1 and B2 first (small, and they fix what IRD reads first), then B3 (B7 needs it), B4 and B5, B6 alongside, and B7 as soon as the document arrives.

## Owner's server commands

The WAL archive commands are in Task 2a. Also:
- **For the location notice (7 क (1)):** the PC's address, and whether it is on a UPS. `hostnamectl; lsb_release -a; uname -a`.
- **To confirm that nothing else holds data:** `sudo -u postgres psql -XAtc "SELECT datname FROM pg_database"` and `grep -E '^(UPLOAD_DIR|CRYPT_REMOTE)=' ~/backups.env`. Use the path where backups.env sits on the server.
- **To encrypt the Drive copies** (if chosen): `rclone config` (a crypt remote over gdrive), then set `CRYPT_REMOTE` in backups.env.

## Owner's paper list (Task 4; nothing drafted yet)

1. **Who is the producer in Schedule 1.** Choose one:
   - **Sulimha Durbar itself, as in-house software.** Sulimha certifies and is liable. It attaches its own PAN certificate, company or firm registration and tax clearance copies. It then writes the Schedule 2 letter to its own office (consent to itself).
   - **A person or firm with its own PAN** (for example the owner as the developer). That person attaches their PAN, registration and tax clearance. They certify and are liable, and they give Sulimha the Schedule 2 letter.

   It must agree with Part 1 §1, which says "SulimhaDesk and its source code are owned by [owner's name]".
2. **Schedule 1 details:**
   - equipment: name, brand, model, country, date of manufacture, the built-in billing software, front end and back end (for a web app: "any PC with a current browser", React or Vite, Node.js or Express, PostgreSQL);
   - software: the name, the version (SulimhaDesk 1.0, tag release-2083-09), an application brief, the country (Nepal), the technologies;
   - the certifier's managing director, signature, email, phone, fax, mobile, website and stamp.
3. **Schedule 2 letter** to Sulimha's office: the user's PAN 108826304, the same equipment and software tables, the signature and stamp.
4. **Schedule 3 form** to Sulimha's office:
   - the producer and distributor with their PAN and address;
   - the equipment with the **listing approval number and date** (after Schedule 1 is accepted);
   - the software;
   - **the server table** (name and location: the owner's PC at Pimbahal, Patan);
   - **the number of terminals, computers and tellers** (reception PCs, phones);
   - **the equipment specification**; the user manual;
   - the data-correction method (credit notes and voids; insert-only triggers); backup and recovery; the system architecture;
   - the PAN and registration copies;
   - **pen drives:**
     - the official setup file: decide what it is for a web app (for example the source archive of tag release-2083-09, plus the URL);
     - 20 sample invoices in Excel (sample 12 exists; regenerate it from the app once B3 exists);
   - prints: the first copy "Tax Invoice" and the second copy "Invoice", Copy of Original (1) and (2), the Details of Sales report, a credit note, a cancelled bill (for the hotel: one credited in full), the audit trail report, and the CBMS test-server report;
   - the closing declaration (Chapter 4 met), signature, date and stamp.
5. **The notice of the server's location** to the department and the office (7 क (1)), and how IRD gets access (7 क (2)).
6. **Decisions:**
   - how Sulimha bills until permission (4 क);
   - the paper fallback and its approval (8 ख);
   - the Google Drive copies (encrypt, keep a copy in Nepal, or ask the office);
   - whether foreign guests' room sales are "export sales" in the sales book (the accountant);
   - whether 6 त / Schedule 8 applies to Sulimha now (the accountant, IRD);
   - the retention period (6 years, [owner to confirm]).

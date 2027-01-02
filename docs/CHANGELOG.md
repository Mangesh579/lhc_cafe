# Changelog

## 2026-11-22
- Cash drawer, payment-mode ledgers, orders.paid_at, expenses.paid_from_drawer, "QR Payment" label (commit 066e7ee). SQL run on server by owner. Added CLAUDE.md, docs/HANDOFF.md.
- Open: split payment, credit sales, settlements (steps 2 and 3).


## 2026-11-22 (b): Audit of step 1, then roadmap step 2 parts A and B

### Audit of step 1 (before any change)
- Cash drawer (routes/cash.ts, pages/cash-drawer.tsx): present, routed (/cash-drawer, sidebar), API mounted through routes/inventory.ts. Worked against a local copy of the schema.
- Payment-mode ledgers (routes/ledgers.ts, pages/ledgers.tsx): present and working. Defect: Collections "Total" included credit sales, which are receivables, not receipts. Fixed below.
- "QR Payment" label: present in POS, Pay dialog, receipts, Order Log filter and Ledgers. The stored value stays nabil_qr.
- orders.paid_at, expenses.paid_from_drawer: in the schema and set on payment.
- Day boundary: correct only while the PostgreSQL session timezone is UTC (paid_at/backdated_at are `timestamp without time zone` holding UTC). With the database timezone set to Asia/Kathmandu, a 12:10 am cash sale moved to the previous day (reproduced locally). Fixed below. Owner: run `SHOW timezone;` on the server and note the answer here.
- Typecheck and build: api-server, lhc-cafe and mockup-sandbox typecheck clean; both artifacts build (on Linux). `pnpm run typecheck` fails only in scripts/src/seed.ts (imports `bcryptjs` and `pg` without them in scripts/package.json); this predates the work.
- On Windows, tests and builds need esbuild's Windows binary, which pnpm-workspace.yaml strips; set ESBUILD_BINARY_PATH to an esbuild.exe 0.27.3, or build on the server.
- Other: a stray file named `udo -u postgres psql cafenexus -c SELECT ...` sits in artifacts/api-server/ (safe to delete). The invoice-number sequence was read-then-write, so two simultaneous payments could share a number. Fixed below.

### Delivered
A. Payment foundation
- Five modes: cash, nabil_qr (QR Payment), card_nabil (Card - Nabil POS), card_hbl (Card - HBL POS), credit. Legacy `card`/`esewa` still read as card (machine not recorded).
- New table order_payments (one row per part). Settlement accepts `payments: [{mode, amount, reference}]`; the parts must equal the bill to the paisa. orders.payment_method holds the single mode or `split`. Older screens that send one `paymentMethod` still work.
- paid_at recorded on settlement. Settlement runs in one transaction with a row lock: a double press or two tills give one invoice number and one set of rows. Invoice numbers come from one atomic upsert (lib/fiscal.ts).
- Cash drawer, Collections and every mode ledger read order_payments, falling back to orders.payment_method for orders with no rows. A split bill counts each part in its own mode. Credit and NC never count as cash.
- Day queries read paid_at/backdated_at `AT TIME ZONE 'UTC'`, so the Nepal day is right whatever the database timezone.
- UI: Pay dialog (Active Orders) has five mode buttons, Split payment with live "still to enter", references, and the payment parts on the printed bill. POS records the intended mode; split and credit are chosen at payment. Order Log shows the breakdown, filters by mode / split / "Credit, still owed", and exports the mode and outstanding amount.

B. Credit sales and receivables
- Credit needs a loyalty customer (picked in the Pay dialog). The bill gets its invoice number at that moment, is marked completed (leaves Active Orders) and posts to the customer's receivable. Credit may also be one part of a split.
- Optional credit_limit (warning, never a block) and credit_days on loyalty_customers.
- Receivables page (/receivables): balances, limit, overdue, oldest due; Overdue list; customer ledger; credit terms (admin/accountant).
- Receipt vouchers RV-<FY>-00001: cash, QR or bank; allocate fully or partly to specific invoices, keep the rest as an advance and allocate later; print; void with a reason (admin/accountant). Cash receipts go into that day's cash drawer; a cash receipt on a closed drawer day is refused. QR receipts go to the QR ledger, bank receipts to a new Bank ledger. The Credit ledger is the receivable control.
- A credit invoice with receipts allocated cannot be cancelled until those receipts are voided.
- Collections show Total sales (credit included), Customer receipts, and Money received (credit excluded); card is split into Nabil / HBL / not recorded.

### Tables
- New: order_payments, customer_receipts, receipt_allocations, voucher_sequences.
- Changed: loyalty_customers (+credit_limit, +credit_days). orders.paid_at repeated with IF NOT EXISTS. No existing rows are changed or backfilled.

### Migration
`db/migrations/001_payments_credit.sql`: NOT YET RUN on the server. Run it after a backup, before `deploy.sh` and before pushing the frontend to main.

### Tests
- `pnpm test`: 34 unit tests, all pass. Typecheck and build of both artifacts pass.
- Also run against a local throwaway Postgres 16 (not production): migration applied twice; 44 end-to-end API checks; a browser run of the new screens.
- Not run: production database; the real thermal printer; the QR order page (unchanged).

### Decisions made (by Claude; please confirm)
- A credit sale keeps payment_status = 'paid' ("settled and invoiced"), so sales, profit and VAT reports count it on its day. What is still owed comes from receipt allocations.
- Credit can be one part of a split bill.
- Loyalty points are earned on credit sales at the sale.
- A cash receipt from a credit customer goes into the cash drawer.
- Overdue uses the customer's credit days, or 30 days when none are set (placeholder).
- Partial credit/debit notes do not yet change a credit invoice's outstanding amount; full cancellation does.
- The OpenAPI spec and generated client still list only cash/nabil_qr; POS and the Pay dialog bypass the generated types.

### Open questions
- Accountant: default credit days and credit limits.
- Accountant: should a partial credit note reduce what a credit customer owes? How should a refund of a receipt be recorded?
- Accountant: one receipt settling several invoices is allowed now; confirm.
- Owner: database timezone (`SHOW timezone;`).
- Monthly accounts were not removed and not extended.


## 2026-11-23: Credit rules from the accountant's answers, credit notes, loyalty on payment, payout bill numbers

Built on the owner's Windows dev machine on top of commit 2b1c49e (migration 001 already run on the server).

### Delivered
1. Credit terms
- Default credit days 15 (was a 30-day placeholder) and one default credit limit for all customers, in a new one-row credit_settings table. The limit is blank until the owner sets it in Receivables > Change defaults (admin/accountant). A customer's own limit or days override the default; blank means "use the default".
- The limit still only warns (Pay dialog, settlement response, red in the Receivables list); it never blocks. Due dates and the overdue list use the effective days.
2. Customer credit notes (item-wise)
- credit_notes and credit_note_items; numbers CN-<FY>-00001 (voucher_sequences). Admin/accountant only. Each has a reason, prints, and is voided with a reason; never deleted.
- Each line is an item from the credit invoice: quantity limited to what is not yet credited (earlier notes count), priced at what was actually charged (the bill's discount applied), amount can be lowered for a price allowance; VAT at the invoice's own rate. The total cannot exceed what is still owed.
- Owed = credit part - credit notes - receipts allocated. Used by customer balances, the customer ledger, overdue, Order Log "Owes", receipt allocation and the Credit ledger.
- An invoice with active credit notes (or receipts) cannot be cancelled.
3. Loyalty points follow payment
- No points at a credit sale. Points are recomputed on the running total paid on the bill (non-credit parts + receipts allocated, capped at the bill after credit notes), pre-VAT, at the existing 1 point per Rs. 10. Each receipt earns in proportion; voiding a receipt takes the points back. Every change is written to loyalty_point_logs. The visit counts at the sale.
- Cash/QR/card bills earn in full at payment, as before. Bills paid before this change (loyalty_paid_basis empty) keep their points untouched.
4. Receipts and credit notes only for loyalty customers (clear message otherwise).
5. Petty cash bill number: POST /cash/payout refuses a payout without a bill number ("No bill, no payout") and stores it in expenses.bill_number. Cash Drawer form has a required field and lists it; the Expenses page and its export show it. Existing payouts keep an empty bill number.

### Files
- New: db/migrations/002_credit_rules_billno.sql; api-server src/lib/cashRules.ts; tests creditTerms, creditNotes, loyalty, pettyCash (.test.ts).
- Changed: lib/db schema payments.ts (credit_settings, credit_notes, credit_note_items), orders.ts (loyalty_paid_basis), expenses.ts (bill_number); api-server lib/receivableRules.ts, lib/receivables.ts; routes receivables.ts, orders.ts, cash.ts, ledgers.ts; __tests__/receivables.test.ts (15 days); lhc-cafe pages receivables.tsx, cash-drawer.tsx, expenses.tsx; CLAUDE.md (roadmap line); docs HANDOFF.md, TEST_PLAN_payments.md.

### Tables
- New: credit_settings (one row: 15 days, no limit), credit_notes, credit_note_items.
- Changed: orders (+loyalty_paid_basis), expenses (+bill_number). No existing row is changed.

### Migration
db/migrations/002_credit_rules_billno.sql: NOT YET RUN on the server.

### Tests
- Run: typecheck of api-server, lhc-cafe and mockup-sandbox: clean.
- Not run on this machine: `pnpm test` and both builds. esbuild's Windows binary is missing (pnpm-workspace.yaml strips it), so vitest and `pnpm run build` fail at startup; the API build fails the same way on unchanged main. Run them with ESBUILD_BINARY_PATH set (see HANDOFF), or on the server.
- New tests: credit terms (defaults, overrides, no warning until a limit is set, warn not block, due date), credit notes (discounted price, VAT, allowance, quantity limits with earlier notes, cap at outstanding, invalid items), loyalty (none at credit sale, proportional receipts, split, pre-VAT, rounding, void, cap after notes), petty cash (bill number required and trimmed).
- Not tested against any database on this machine. The same logic (with customer debit notes, since removed) passed end-to-end checks against a throwaway Postgres in the earlier cloud session.

### Decisions made (by Claude; please confirm)
- Following CLAUDE.md ("a debit note reduces what we owe the supplier"), only customer credit notes are built; supplier debit notes come with purchases (roadmap step 4).
- Credit notes only on credit invoices and never above what is still owed; refunds of received money are not handled (accountant: avoid refunds).
- Credit note lines are priced at the price actually charged; VAT at the invoice's own rate.
- Loyalty uses the pre-VAT amount and the existing 1 point per Rs. 10; total_spent moves with the points.
- Only admin and accountant issue/void credit notes and change default terms; supervisors can still record receipts.
- Drawer payouts require a bill number only; the CV voucher series and supplier PAN on cash expenses (CLAUDE.md) come with vouchers in roadmap step 5.

### Open questions
- Owner: the default credit limit amount.
- Accountant: should credit notes reach the sales/VAT reports before VAT registration?


## 2026-11-24: Migration 002 run; credit rules verified live

- The owner ran db/migrations/002_credit_rules_billno.sql on the server and deployed commit 7260b07 (API and frontend). Recorded as run in CLAUDE.md and docs/HANDOFF.md.
- Default credit terms set in production: 15 days, default limit Rs. 5,000 (owner's choice).
- Live test against https://api.sulimhadurbar.com with a temporary accountant login and a test customer ("ZZ Test Customer (Claude)", id 13): 43 checks passed. Covered default and per-customer terms, the over-limit warning (not blocking), credit sale (own invoice, leaves Active Orders, no points), points per receipt and their reversal on void, a cash bill earning points at once, a credit note (and its refusals and void), the Credit ledger and Order Log figures, receipts refused for non-loyalty customers, and a payout refused without a bill number. Real customers' balances were unchanged (total 2,660 before and after).
- Not tested live: saving a payout with a bill number (today's drawer was not open); the admin-only cancel guard; the screens themselves (API only).
- Test records left for the owner to clean up: orders #771 (2083/84-00295, credit 120), #772 (2083/84-00296, credit 60), #773 (2083/84-00297, cash 30) to cancel as admin; voided RV-2083/84-00004, RV-2083/84-00005 and CN-2083/84-00001 stay as audit records; the test customer keeps 3 points (cancelling does not reverse points); disable the temporary `test` user.
- Files: CLAUDE.md, docs/HANDOFF.md, docs/CHANGELOG.md. No code or tables changed.


## 2026-11-24: Card and QR settlements (roadmap step 3)

### Delivered
- New Settlements page (/settlements; admin, accountant, supervisor to view; admin and accountant to settle). For each machine (Card - Nabil POS, Card - HBL POS, QR Payment) and Nepal sales day it shows the unsettled sales total and bill count, with unsettled totals per machine at the top. Filters: unsettled / all days, machine.
- Sales come from order_payments (card_nabil, card_hbl, nabil_qr), falling back to orders.payment_method for orders without rows; a split bill counts each part on its own machine. NC, credit, cash and unpaid bills never count. QR receipt vouchers count as QR on their receipt date. Days use Nepal time (lib/ledgerData).
- Settle: the user enters what reached the bank, the date it arrived and the bank reference (required, like a bill number). The server recomputes the day's sales and refuses if they changed since the screen loaded. Bank charge = sales - received, booked as an expense (indirect, category "Bank and card charges", vendor = the bank, method bank transfer, bill no. = the reference, dated the settlement date; there is no VAT field on expenses). No expense when the charge is 0.
- Fee warning, never a block: Nabil POS outside 2.75%, HBL POS outside 3.00-3.25%, QR any shortfall (QR has no fee). A Rs. 0.50 rounding allowance applies (configurable). The warning is shown live in the dialog, asked to confirm, and stored with the settlement.
- QR and Nabil POS settle to the Nabil account; HBL POS to HBL.
- Settled days are read-only. The admin can void a settlement with a reason, which also voids its bank charge expense; the day can then be settled again. If a settled day's sales change later, the page shows the gap.
- Ledgers: the Card and QR ledgers show each settlement going out (amount to bank, bank charge), so their balance is what is still unsettled; the Bank ledger shows settlements coming in.
- Settings (admin/accountant): start date for tracking (default 2026-11-22, when split payments went live), rounding allowance, fee range per machine (CLAUDE.md: limits are settings, not hard-coded).
- "Bank and card charges" added to the indirect expense categories.

### Files
- New: db/migrations/003_settlements.sql; lib/db/src/schema/settlements.ts; api-server src/lib/settlementRules.ts, src/routes/settlements.ts, src/__tests__/settlements.test.ts; lhc-cafe src/pages/settlements.tsx.
- Changed: lib/db/src/schema/index.ts; api-server src/routes/index.ts, src/routes/ledgers.ts; lhc-cafe App.tsx, components/layout/Sidebar.tsx, lib/expenseApi.ts, pages/ledgers.tsx; CLAUDE.md (roadmap line); docs/HANDOFF.md.

### Tables
- New: settlement_machines (3 rows), settlement_settings (1 row), settlements. Expenses get new rows when a settlement has a bank charge. No existing row is changed.

### Migration
db/migrations/003_settlements.sql: NOT YET RUN on the server.

### Tests
- Run on the dev machine (with ESBUILD_BINARY_PATH): `pnpm test`, 74 tests pass (17 new in settlements.test.ts: machine mapping, split bills per machine, cash/credit/NC/unpaid excluded, payment_method fallback, legacy card kept apart, Nepal day boundary, QR receipts, Nabil exact and outside, rounding allowance, HBL inside and outside the range, QR no-fee warning, refusals, paisa, input checks). Typecheck: api-server, lhc-cafe, mockup-sandbox clean. Builds: API and frontend succeed.
- Not run: end-to-end against a database (no local Postgres; Docker Desktop was not running) and the screens in a browser. Nothing run against production.

### Decisions made (by Claude; please confirm)
- A day can be settled only after it ends (Nepal time); one settlement per machine and day.
- The bank reference is required, as the bill for the bank charge expense.
- The bank charge expense is dated the day the money reached the bank, not the sales day.
- QR receipt vouchers are included in QR settlements; bank receipts are not (they go straight to the bank).
- Received more than sales is refused (check the amount); a Rs. 0.50 rounding allowance before warning.
- Older "Card" payments without a machine are shown but cannot be settled.
- Voiding a settlement is admin-only.

### Open questions
- Accountant: does the card fee apply to the gross including VAT once VAT is on? (No change needed now; the charge is whatever the bank deducted.)
- Owner: start tracking from 2026-11-22, or from another date?


## 2026-11-24: Migration 003 run; settlements checked live

- The owner ran db/migrations/003_settlements.sql on the server and deployed commit 01ae1bc. Recorded as run in CLAUDE.md and docs/HANDOFF.md.
- Live check with the temporary accountant login (read-only, plus requests the server must refuse; nothing saved): 24 checks passed.
  - Machines and fee ranges as seeded (Nabil POS 2.75%, HBL POS 3.00-3.25%, QR no fee; QR and Nabil to the Nabil account); start date 2026-11-22; Rs. 0.50 allowance; today not listed.
  - Unsettled on 2026-11-24: Nabil POS Rs. 1,000 (23 Nov, 1 bill); QR Rs. 5,651 (22 Nov Rs. 3,780, 23 Nov Rs. 1,871, including QR receipt vouchers); HBL POS nothing. Every machine-day matches Ledgers > Collections.
  - One older "Card" payment with no machine (22 Nov, Rs. 250) is listed as not settleable, matching Collections.
  - Preview: no warning at the expected fee, a warning at 10% short. Refused: more than sales, no reference, bank date before the sales day, sales changed since loading (409), today, a day before the start date; void is admin-only. Card, QR and Bank ledgers load.
- Not checked: recording a real settlement (needs the bank statement amounts) and the screens in a browser.
- Files: CLAUDE.md, docs/HANDOFF.md, docs/CHANGELOG.md. No code or tables changed.


## 2026-11-24: Monthly-account conversion dry run (read-only)

### Delivered
- A read-only report of how every open monthly-account bill would become individual credit invoices. Nothing is converted, no data is changed and no monthly-account code was removed.
- API: GET /api/accounts/conversion-preview (admin and accountant). SELECT queries only. Option ?groupBy=visit (default: same Nepal day and same table), kot (one invoice per KOT) or day.
- Page: Monthly Accounts > "Conversion dry run" (/accounts/conversion), with an Excel export (planned invoices, issues, decisions).
- For each open bill: customer, KOT count, total; the planned invoices with day, table, time, KOTs and items, subtotal, share of the bill's discount, total and fiscal year; cancelled KOTs and loyalty redemptions for information. Summary: bills, customers, KOTs, invoices to create, totals, how many invoices would already be past the 15 credit days.
- Problems are listed per bill. "Blocks" (cannot convert cleanly): no loyalty customer, already invoiced, NC, payment rows, a total that does not equal items minus discount (plus VAT), an invoice that would be 0 or less, an empty bill with a total, bad item lines. "Check" (converts, but confirm): discount recorded for the whole bill (shared in proportion, to the paisa), items without a KOT time or table, a KOT spread over days or tables, price x quantity not matching the line, redemptions, more than one open bill for a customer, VAT on the bill, a backdated bill, a visit in an earlier fiscal year, a customer no longer marked monthly.
- The report also lists the decisions needed before conversion: the grouping, invoice numbering and dating, effect on past reports and due dates, discount split, loyalty points, and closing the old bill.

### Files
- New: artifacts/api-server/src/lib/accountConversion.ts, src/routes/accountConversion.ts, src/__tests__/accountConversion.test.ts; artifacts/lhc-cafe/src/pages/account-conversion.tsx.
- Changed: artifacts/api-server/src/routes/index.ts (mount); artifacts/lhc-cafe/src/App.tsx (route), pages/accounts.tsx (link only); docs/HANDOFF.md.
- Tables: none. Migration: none.

### Tests
- Run: `pnpm test` (with ESBUILD_BINARY_PATH), 86 tests pass (12 new: grouping per visit/KOT/day, Nepal day boundary, discount split to the paisa, total mismatch, blockers, missing KOT time/table, checks, cancelled KOTs, summary). Typecheck of all three artifacts clean; API and frontend builds succeed. A search of the new report code found no insert, update, delete or transaction calls.
- Not run: against any database. Not run against production, as asked. It runs on production only once deployed and opened by the admin or accountant; it is read-only.

### Open questions (shown in the report)
- Is "one per visit" = same Nepal day and same table?
- Invoice numbers today but dated at the visit (out of date order), or dated the conversion day?
- How to treat whole-bill discounts and redemptions.


## 2026-11-24: Monthly-account conversion (preview and confirm, one customer at a time)

Following the accountant's confirmation of 2026-11-24 (one credit invoice per visit, a visit = same Nepal day and same table, dated on the visit day; old bill closed as "converted" and linked).

### Delivered
- Admin only. On Monthly Accounts > Conversion dry run, each bill has "Preview conversion for <customer>". The preview shows exactly the invoices that will be created (visit day and time, table, KOTs and items, discount share, total), the customer's balance before and after, anything that refuses the bill, and the points to check. Converting needs a tick ("I have checked these invoices") and the Convert button for that one bill. There is no "convert all".
- The confirm step sends back a fingerprint of the preview; if the bill changed in between (a new or cancelled KOT, a discount), conversion is refused and must be previewed again.
- Each visit becomes a normal credit sale: invoice number in the visit's own fiscal-year series (nextInvoiceNumber now takes a date), payment_method credit with one order_payments credit row, paid_at and backdated_at = the visit's first KOT time, paid, completed, linked to the customer and to the old bill (orders.converted_from_order_id). Due date = visit day + credit days (from the existing receivables logic). Items are copied with their KOT numbers, times, tables, staff and cost snapshot; stock is not deducted again. Whole-bill discounts are shared in proportion, to the paisa, as in the dry run. No loyalty points at conversion (basis 0, so points follow each receipt); the customer's visit count goes up by the number of invoices.
- The old bill gets payment_status 'converted' (order status completed, so it leaves Active Orders), keeps its items, cancelled KOTs and redemptions, and its notes list the new invoice numbers. account_conversions (unique per old bill) and account_conversion_invoices record who, when, which bill, which invoices, the totals and the balance before and after.
- Everything for one bill runs in one transaction with the bill and customer rows locked. Inside it, the customer's balance after must equal the balance before plus the bill total (items minus the shared discount); otherwise everything is rolled back.
- Refused: anything the dry run marks as a block; a visit in a fiscal year other than the current one (an earlier year's register may be filed); the bill carries VAT; already converted (also enforced by a unique index); the bill belongs to another customer; the bill changed since the preview.
- Order routes now refuse to pay, discount, cancel, correct, change status of, or edit notes on a converted bill.
- Audit list "Conversions done" on the same page (admin, accountant); GET /api/accounts/conversions.
- API: GET /api/accounts/conversion/customers/:id/preview, POST /api/accounts/conversion/customers/:id/convert {billId, fingerprint, confirm: true}.

### Files
- New: db/migrations/004_account_conversion.sql; lib/db/src/schema/accountConversions.ts; api-server src/lib/accountConversionRun.ts; tests src/__tests__/accountConversionRun.test.ts, migration004.test.ts, pgliteDb.ts (test helper).
- Changed: lib/db/src/schema/index.ts, orders.ts (converted_from_order_id); api-server src/lib/fiscal.ts (nextInvoiceNumber(ex, at); require fallback for tests), src/routes/accountConversion.ts (preview, convert, audit routes), src/routes/orders.ts (converted guards), package.json (dev: @electric-sql/pglite 0.3.16, drizzle-kit); pnpm-lock.yaml; lhc-cafe src/pages/account-conversion.tsx; CLAUDE.md (roadmap line); docs/HANDOFF.md.
- Not removed: the monthly-account screens and merge code.

### Tables
- New: account_conversions, account_conversion_invoices. Changed: orders (+converted_from_order_id). Running the migration converts nothing.

### Migration
db/migrations/004_account_conversion.sql: NOT YET RUN on the server.

### Tests
- Run on the dev machine: `pnpm test` (ESBUILD_BINARY_PATH set), 96 tests pass. New database tests on PGlite (in-memory PostgreSQL): preview grouping and discount split (69.63 / 24.23 / 6.14 of Rs. 100); full conversion (three invoices 2083/84-00291 to 00293 continuing the series, credit rows, visit-time paid_at, items with KOT numbers and cost, due dates visit + 15, old bill converted with items kept, audit rows, no points, visits +3); balance check against an existing balance; double conversion refused (409, one audit row); rollback when the transaction fails at the end (no orders, items, payments or audit rows, invoice numbers not used up, bill still open, and it converts cleanly afterwards); a visit in fiscal year 2082/83 refused with nothing changed; a bill changed after preview refused; a dry-run block refused; another customer's bill refused. Migration 004 applied twice without error; its unique index refuses a second conversion and its check refuses mismatched totals.
- Typecheck of all three artifacts clean; API and frontend build. The API bundle contains no test code.
- Not run: against production or any real database; the page in a browser.

### Decisions made (by Claude; please confirm)
- Visits in an earlier fiscal year are refused rather than numbered into that year's series (its sales register may already be filed). The generator supports any year if the accountant wants otherwise.
- A bill with VAT is refused (VAT is not split per invoice yet; the cafe is not VAT registered).
- Loyalty redemptions and cancelled-KOT records stay on the old bill; prep-waste and stock logs also stay on the old bill (stock was deducted once, at ordering).
- Each new invoice counts as a visit (total_orders), as for a normal credit sale; no points.
- createdBy of each invoice is the staff member on its first KOT.

### Open questions
- Accountant: confirm the above, especially earlier-fiscal-year visits.
- Owner: after all open bills are converted, remove the monthly-account screens, the account-bill merge and the QR "charge to my account" option (not done yet).


## 2026-11-24: Head barista can receive payments; migration 004 run and open monthly bills converted

### Head barista records receipts
- Owner decision: the head barista also makes bills and takes payments, so they can now record receipts (Receivables > New receipt / Receive payment) and allocate a receipt's remainder. Supervisors, the admin and the accountant could already.
- Unchanged: voiding a receipt, credit notes and credit terms stay with the admin and the accountant.
- Files: artifacts/api-server/src/routes/receivables.ts (WRITE_ROLES), artifacts/lhc-cafe/src/pages/receivables.tsx (canWrite); CLAUDE.md (decision recorded). No tables, no migration.
- Tests: typecheck of api-server and lhc-cafe clean. No new unit test (a role list only).

### Migration 004 and the conversions
- The owner ran db/migrations/004_account_conversion.sql and deployed commit e484f60. Recorded as run in CLAUDE.md and docs/HANDOFF.md.
- Checked live (read-only, accountant login): the audit list loads, and the dry run shows 0 open monthly-account bills.
- Converted by the admin on 2026-11-24, one invoice each, no discounts; each balance went up by exactly the bill total:
  - Rajesh Shrestha, bill #703 -> 2083/84-00301, Rs. 220 (balance 0 -> 220)
  - Samir Shrestha, bill #770 -> 2083/84-00302, Rs. 150 (balance 1,270 -> 1,420)
  - Saroj Maharjan, bill #809 -> 2083/84-00303, Rs. 150 (balance 1,350 -> 1,500)
- Still to do: remove the monthly-account screens, the account-bill merge and the QR "charge to my account" option. Until then, a customer still marked as a monthly account can start a new monthly bill.


## 2026-11-24: Monthly accounts retired

All open monthly-account bills were converted on 2026-11-24 (3 bills). Checked live before this change with the read-only dry run: 0 open monthly bills.

### Delivered
- No more monthly (account) bills can be created:
  - Active Orders: "Make <customer> a monthly account" and the "make monthly too" option in Add customer are removed. Adding or changing a customer on an order only sets the customer; it never merges bills (PATCH /orders/:id/customer).
  - Staff orders (POST /orders): a customer's pays_monthly flag no longer sends the order to an account bill. Orders on a table still join that table's open bill as a new KOT (account bills excluded from that lookup).
  - QR page: the "Charge this order to my monthly account" checkbox, the "My monthly account" panel and the monthly-account card on My Order are removed. POST /public/order with chargeToAccount: true returns 410 with a clear message and places nothing. GET /public/loyalty/account answers "no monthly account". The QR OTP session binding (used only for the account) is removed; old qr_session_customers rows are kept.
  - API: PATCH /accounts/:id {paysMonthly: true} and GET /accounts return 410 with a clear message. Turning the flag off is still allowed. GET /accounts/customers (customer search for Add customer, the Pay dialog and Receivables) is unchanged except that it no longer returns paysMonthly.
  - lib/mergeOrders.ts removed (only the account flows used it). Table changes still merge with their own code.
- The pays_monthly flag is ignored everywhere and left in the data (no migration).
- Navigation: the Monthly Accounts page and sidebar entry are removed; /accounts opens Receivables. Receivables has a new tab "Converted monthly bills" (admin, accountant): the conversion history, read-only, plus a live check that no monthly bill is open (with a link to the conversion page for the admin if one ever is). The conversion page stays at /accounts/conversion, reachable from that link.
- Kept readable, nothing deleted: old account bills and their per-KOT tables (Order Log, per-KOT P&L reporting in lib/opcosting.ts and lib/accountSales.ts), converted bills, account_conversions and account_conversion_invoices, the conversion dry-run and audit routes.
- CLAUDE.md: Roadmap replaced with the owner's new list (1 monthly accounts retired; 2 suppliers and payables; 3 chart of accounts and posting; 4 reports; 5 VAT and TDS; 6 course fees; 7 payroll; 8 owner's live view; 9 CBMS). Staff clock-in was checked for item 7: it exists (attendance punches and shifts, routes/staff.ts).

### Files
- New: artifacts/api-server/src/lib/monthlyRetired.ts; artifacts/api-server/src/__tests__/monthlyRetired.test.ts; artifacts/lhc-cafe/src/components/ConvertedMonthlyBills.tsx.
- Changed: api-server routes/orders.ts, routes/accounts.ts, routes/public.ts, vitest.config.ts (dummy test-only env so the app loads in route tests); lhc-cafe App.tsx, components/layout/Sidebar.tsx, pages/orders.tsx, pages/public-order.tsx, pages/pos.tsx, pages/receivables.tsx, pages/account-conversion.tsx (back link); CLAUDE.md; docs/HANDOFF.md.
- Removed: artifacts/api-server/src/lib/mergeOrders.ts; artifacts/lhc-cafe/src/pages/accounts.tsx.
- Tables: none changed. Migration: none needed.

### Tests
- Run on the dev machine: `pnpm test`, 107 tests pass. New monthlyRetired.test.ts (11 tests) starts the real Express app on an in-memory PostgreSQL (PGlite): making a monthly account is refused (410) and the monthly list is gone; an order for a customer still flagged pays_monthly is a normal bill; orders on the same table still merge into one bill as KOT 2; adding a pays_monthly customer to an order never merges; QR "charge to my account" is refused with nothing placed; a normal QR order still joins the table's open bill; the QR account lookup says "no monthly account"; no monthly bill exists and the dry run shows 0; the conversion history, the converted bill with its items, and customer search are still readable.
- Typecheck of all three artifacts clean; API and frontend build.
- Live, read-only (accountant login): dry run shows 0 open monthly bills.
- Not run: the screens in a browser; anything that writes to production.

### Decisions made (by Claude; please confirm)
- pays_monthly is ignored rather than cleared, so the data still shows who used to pay monthly.
- The conversion page and its API stay (admin only), reachable only through the Receivables check, in case an old bill is ever found open.
- Old account bills in Active Orders still show their "Monthly account" label if one were ever open, so old data reads correctly.


## 2026-11-24: Suppliers and purchase bills (roadmap step 2, part A)

Plan approved by the owner the same day: docs/specs/step2-suppliers.md (audit, how bills fit the existing purchase and expense flow, roles, existing data, and the owner's answers).

### Delivered
- Supplier master (Suppliers page): name, PAN/VAT number (9 digits, mandatory, unique), address, phone, contact person, credit days, notes, active flag, type (goods or service; stored for TDS later). Admin and accountant edit; supervisors and the kitchen and drink heads can view (no amounts).
- Ingredient-supplier links: one or more suppliers per ingredient, at most one preferred. Unmapped ingredients (not made from other ingredients) are listed, with a banner on Suppliers and Inventory like the existing unlinked-ingredient banners. Saving a bill links its supplier to each ingredient automatically (preferred if there was none).
- Purchase bill (GRN), admin and accountant (/purchases/new):
  - Supplier dropdown fills in the PAN/VAT number and credit days; both can be edited on the bill (a warning shows if the PAN differs). The supplier's bill number and the bill date (as printed; backdating allowed within the fiscal year, never the future, Nepal time) are required.
  - Lines: ingredient, quantity (in its own unit), amount or rate, VAT per line or one VAT for the bill (shared over the lines to the paisa). VAT is stored but not claimed: it is part of the cost while the cafe is not VAT registered.
  - Credit (due = bill date + credit days) or paid now from the cash drawer, by cheque (number required) or online (reference required).
  - Refused: no PAN, no bill number, a duplicate bill number from the same PAN (any case or spacing; also enforced by a unique index; a voided bill's number may be entered again), composite ingredients, service-provider suppliers, an earlier fiscal year, a closed drawer day for drawer-paid bills.
  - Each bill gets a purchase-journal number (PJ-2083/84-00001, editable prefix, fiscal year of the bill date).
- Saving a bill runs in one transaction. For each line:
  - stock goes up in the ingredient's own inventory (kitchen or drink), with a Stock Log line;
  - cost per unit uses the same formula as before (weighted average by default, or the bill's price);
  - the last-purchase fields update. An older (backdated) bill never replaces a newer last purchase or price, and uses the average;
  - one direct expense is booked (same categories as before, linked to the bill, read-only on Expenses). So the accounting P&L memo, cash profit and the Expenses page count the purchase once;
  - a price-history row is stored.
  The supplier payable goes up for credit bills. A drawer-paid bill shows as a payout in that day's cash drawer.
- Bills are immutable. Void (with a reason), in one transaction:
  - takes the stock back out;
  - voids the linked expenses and price-history rows;
  - clears the payable;
  - restores cost per unit and the last-purchase fields only where nothing has changed them since (otherwise they are left and the void says which).
  Bills are never deleted.
- Supplier ledger: every bill with number, date, items, total, paid, balance, due date and overdue flag; totals billed, paid, balance and overdue; the items of each unpaid bill. Purchase-bills list for all suppliers. Price history per ingredient and supplier.
- The old one-ingredient Record purchase (no PAN, no bill number) returns 410; Inventory's cart button opens the bill form for that ingredient. Existing purchases and expenses are untouched and readable; they are not turned into bills or payables.

### Files
- New: db/migrations/005_suppliers_purchases.sql; lib/db/src/schema/purchases.ts; api-server src/lib/purchaseRules.ts, src/lib/purchasePosting.ts, src/routes/purchases.ts, tests purchaseRules, purchaseBills, migration005 (.test.ts); lhc-cafe src/pages/suppliers.tsx, src/pages/purchase-bill.tsx, src/components/SupplierGapsBanner.tsx; docs/specs/step2-suppliers.md.
- Changed: lib/db/src/schema/index.ts, expenses.ts (purchase_bill_id, purchase_bill_item_id); api-server src/lib/fiscal.ts (nextVoucherNumber takes a date), src/routes/expenses.ts (bill-linked expenses read-only; Record purchase closed), src/routes/index.ts; lhc-cafe App.tsx, Sidebar.tsx (Suppliers), pages/inventory.tsx (cart button opens the bill form; old dialog removed; banner), pages/expenses.tsx (bill-linked rows read-only; "Credit (supplier bill)" label); CLAUDE.md (owner decisions, roadmap step 2); docs/HANDOFF.md.

### Tables
- New: suppliers, ingredient_suppliers, purchase_bills, purchase_bill_items, ingredient_price_history. Changed: expenses (+purchase_bill_id, +purchase_bill_item_id). No existing row is changed.

### Migration
db/migrations/005_suppliers_purchases.sql: NOT YET RUN on the server.

### Tests
- Run on the dev machine: `pnpm test`, 135 tests pass. New:
  - purchaseRules (11): totals and due date, PAN and bill number required, bill VAT shared to the paisa, cash payment details, backdating and the Nepal day boundary (11:50 pm / 12:10 am), earlier fiscal year refused, zero lines refused, weighted and last cost, backdated bills not "latest", overdue days on the Nepal day, PAN and bill-number normalising, supplier checks.
  - purchaseBills (16, real routes on PGlite with the clock fixed):
    - suppliers and PAN uniqueness; other roles get no amounts and cannot edit;
    - the unmapped list;
    - refusals; a credit bill's stock in the right department, cost (111.8667 = (10 x 100 + 678) / 15), last purchase, Stock Log, two linked expenses, price history, auto-link, ledger and due date;
    - the P&L memo counting it once (1,808); the duplicate refused (case and spacing) with nothing posted; composite, service supplier, future and earlier-year dates refused;
    - a drawer-paid bill in the cash drawer; a backdated bill not overwriting the last purchase; bill expenses read-only; the old path closed (410);
    - void reversing stock, expenses, price history and payable, with cost left where later bills changed it, and restored where untouched; a voided number re-entered; overdue on the Nepal day; voided bills still listed.
  - migration005 (1): runs twice, PAN unique and 9 digits, duplicate active bill refused, voided number re-enterable.
- Typecheck of all three artifacts clean; API and frontend build.
- Not run: the screens in a browser; anything against production.

### Decisions made (by Claude; please confirm)
- Bills dated in an earlier fiscal year are refused (as for the monthly-account conversion).
- An older (backdated) bill never replaces a newer last purchase or, with "this bill's price", the cost; it uses the weighted average.
- Service-provider suppliers cannot have purchase bills (their bills stay on Expenses until vouchers and TDS).
- Unlinking a supplier from an ingredient deletes the link row (a setting; no bill or stock is affected).
- Line units must be the ingredient's own unit; unit conversion is not built.

### Next
- Part B (payments PV/CV, partial and full, allocation to bills, aging) and part C (returns with item-wise debit notes): later prompts.


## 2026-11-24: Migration 005 run

- The owner ran db/migrations/005_suppliers_purchases.sql on the server and deployed commit aab299d (suppliers and purchase bills, part A). Recorded as run in CLAUDE.md and docs/HANDOFF.md.
- Checked live (read-only, accountant login): the Suppliers, Purchase bills and unmapped-ingredient routes answer from the new tables. At the time: 0 suppliers, 0 bills, 293 ingredients with no supplier linked.
- Files: CLAUDE.md, docs/HANDOFF.md, docs/CHANGELOG.md. No code or tables changed.


## 2026-11-24: Part A additions (bank account on cheque/online bills; spec for opening balances and posting)

The owner's approval of part A arrived with four additions after part A was already live (migration 005 run, commit aab299d). Handled as follows:

1. Refuse a drawer-paid bill on a closed drawer day: already in part A (lib/purchasePosting.ts, same rule as cash receipts). Added a route test: the bill is refused with "The cash drawer for <day> is closed…", nothing is posted (stock unchanged, no bill), and the same bill paid by cheque that day is accepted.
2. Cheque and online bills store the bank account that paid (Nabil or HBL) with the cheque number or transaction reference.
   - New column purchase_bills.paid_from_account, required for cheque and online bills, empty for drawer and credit bills (API check, form field, database checks).
   - It shows on the bill, in the bill lists and in the expense description.
   - A new migration 006 is used because 005 had already run on the server.
3. Spec section 12, "Opening supplier balances" (part B): the accountant enters, per supplier, the unpaid bills at the start date (bill number, date, due date, amount). No stock, costing, price history or expense. A payable that part B payments can be allocated to. Same duplicate check. Opening balance of Accounts Payable in step 3. Not built.
4. Spec section 13, note for roadmap step 3, using the chart of accounts the accountant approved on 2026-11-24:
   - purchases post to 1400 Inventory - Kitchen / 1410 Inventory - Drinks, against 2100 Accounts Payable, 1100 Cash on Hand, or 1200 Bank - Nabil / 1210 Bank - HBL by how they were paid;
   - only consumption posts to 5000/5010 Ingredient consumption (waste 5100, NC 5200);
   - purchase expense rows (purchase_bill_id or, older, inventory_item_id) must never be posted as costs again.
   Also recorded in CLAUDE.md under the chart of accounts.

### Files
- New: db/migrations/006_purchase_bank_account.sql; artifacts/api-server/src/__tests__/migration006.test.ts.
- Changed: lib/db/src/schema/purchases.ts (paid_from_account); api-server src/lib/purchaseRules.ts, src/lib/purchasePosting.ts, tests purchaseRules and purchaseBills; lhc-cafe pages/purchase-bill.tsx (bank account field), pages/suppliers.tsx (shows it); docs/specs/step2-suppliers.md (sections 11 to 13); CLAUDE.md; docs/HANDOFF.md.

### Tables
- Changed: purchase_bills (+paid_from_account, with two checks; the "required" check is NOT VALID so any cheque/online bill entered before 006 is kept as it is). No existing row is changed.

### Migration
db/migrations/006_purchase_bank_account.sql: NOT YET RUN on the server.

### Tests
- Run on the dev machine: `pnpm test`, 139 tests pass. New:
  - a pure test: cheque and online need Nabil or HBL, drawer and credit have none;
  - two route tests: the closed drawer day is refused with nothing posted, and an online bill stores HBL with its reference;
  - migration006: runs twice; an old cheque bill without an account is kept; cheque/online need nabil or hbl; drawer and credit refuse an account.
- Typecheck of all three artifacts clean; API and frontend build.
- Not run: the screens in a browser; anything against production.


## 2026-11-24: Migration 006 run

- The owner ran db/migrations/006_purchase_bank_account.sql on the server and deployed commit 535451b. Recorded as run in CLAUDE.md and docs/HANDOFF.md.
- Checked live (accountant login): the purchase-bill list loads (it selects the new paid_from_account column), and a cheque bill without a bank account is refused by the API ("Choose the bank account that paid: Nabil or HBL.") before anything is saved. No purchase bills exist yet.
- Files: CLAUDE.md, docs/HANDOFF.md, docs/CHANGELOG.md. No code or tables changed.


## 2026-11-24: Supplier payments, opening balances and aging (roadmap step 2, part B)

### Delivered
1. Supplier payments (Suppliers > Payments, and "Pay <supplier>" on each ledger; admin and accountant):
   - How paid:
     - cash from the drawer, which gets a **CV** number;
     - by cheque (cheque number + Nabil or HBL) or online transfer (reference + Nabil or HBL), which get a **PV** number.
     Numbers come from the existing voucher sequences with editable prefixes, in the fiscal year of the payment date.
   - The payment date is the real date: backdating within the fiscal year, never the future (Nepal day).
   - A payment can be partial or full and allocated across that supplier's open bills (including opening bills), with an "Oldest first" helper. Anything not allocated stays as an advance to the supplier (account 1350 in step 3) and can be allocated later. Over-allocation, another supplier's bills and paid bills are refused.
   - No payment ever creates an expense: the bill's expense is already the cost record.
   - A CV payment reduces that day's expected drawer cash, read from its own table the same way the drawer already reads customer cash receipts. It is shown on the Cash Drawer and in the cash ledger. It is refused when that drawer day is closed, the same rule as cash receipts and drawer-paid bills.
   - PV payments, and bills paid by cheque or online when bought, now show as money out in the Bank ledger.
   - Payments are immutable. Void with a reason (admin or accountant) restores the bills' balances and the drawer; it is refused on a closed drawer day.
   - Voucher shown on screen and printed (Cash voucher / Payment voucher, with the allocations and any advance).
   - A purchase bill with payments allocated cannot be voided until those payments are voided.
2. Opening supplier balances (Suppliers > Opening balances):
   - The accountant sets the opening-balance date, then enters each supplier's unpaid bills at that date: bill number, bill date (on or before the opening date; any fiscal year), due date and amount.
   - They are purchase_bills of kind "opening" with an OB number: no lines, no stock change, no expense, no drawer effect.
   - They show in the supplier ledger as "opening", count in the payable, are paid, aged and voided like bills, and follow the same duplicate rule (supplier PAN + bill number) both ways.
3. Aging and ledger:
   - Payables aging by supplier on the Nepal day: not yet due, 1-15, 16-30, 31-60, over 60 days past due, with total owed, advance and net.
   - Bills due this week (today to today + 6) and overdue bills. Excel export (aging, due this week, overdue).
   - The supplier ledger now shows payments and a running balance (bills and opening bills add; paid-at-purchase and payments subtract; negative = advance), with Excel export (ledger, bills, payments). The supplier list shows net payable and any advance.
4. Roles: payments, aging, ledgers, opening bills and the opening date are admin and accountant only. The API refuses all other roles, and their supplier list has no amounts.

### Files
- New: db/migrations/007_supplier_payments.sql; api-server src/lib/payableRules.ts, src/lib/payables.ts, src/lib/supplierPaymentsRead.ts, tests payableRules, supplierPayments, migration007 (.test.ts); lhc-cafe src/components/SupplierPayables.tsx.
- Changed: lib/db/src/schema/purchases.ts (kind, payables_settings, supplier_payments, supplier_payment_allocations); api-server src/lib/purchasePosting.ts (void refused with allocations), src/routes/purchases.ts (payments, opening bills, settings, aging, ledger), src/routes/cash.ts (CV payments in the drawer), src/routes/ledgers.ts (cash and bank ledgers); lhc-cafe pages/suppliers.tsx, pages/cash-drawer.tsx; CLAUDE.md (roadmap step 2); docs/HANDOFF.md; docs/specs/step2-suppliers.md.

### Tables
- New: payables_settings (one row, opening date empty), supplier_payments, supplier_payment_allocations. Changed: purchase_bills (+kind, default 'purchase'). No existing row is changed.

### Migration
db/migrations/007_supplier_payments.sql: NOT YET RUN on the server.

### Tests
- Run on the dev machine: `pnpm test`, 166 tests pass. New:
  - payableRules (11): CV/PV rules and the bank account; real payment date (backdating, no future, no earlier year, Nepal midnight); allocation (partial, several bills, advance, refusals); oldest first; opening bills (date needed, on or before it, any fiscal year, due after bill); every aging bucket edge (0, 1, 15, 16, 30, 31, 60, 61 days) and Nepal midnight (11:50 pm not due, 12:10 am 1 day late); per-supplier totals with advance; due this week; the running-balance ledger.
  - supplierPayments (15, real routes on PGlite, clock fixed):
    - partial PV with no new expense; one payment over two bills leaving a 100 advance (ledger net -100); refused allocations;
    - the advance allocated later; a CV lowering the drawer's expected cash with no expense and appearing in the cash ledger;
    - a closed drawer day refusing a CV and its void; void restoring balances and the drawer (supervisor refused, reason needed, never deleted);
    - bill void refused with allocations; voucher fetch for print and the PV in the bank ledger;
    - opening date needed (admin/accountant, not future); an opening bill with no stock, expense or drawer effect, in the ledger as opening; duplicates both ways; opening bills paid and void refused when paid;
    - aging buckets (not due, 1, 30, 61 days) with due this week and overdue; roles (supervisor, head chef, staff refused; no amounts in their supplier list).
  - migration007 (1): runs twice; an old bill becomes 'purchase'; CV/PV and account checks; duplicate voucher refused; an opening bill must be credit.
- The migration test caught a check that let an online payment without a bank account through (SQL treats NULL as passing); fixed before finishing.
- Typecheck of all three artifacts clean; API and frontend build.
- Not run: the screens in a browser; anything against production.

### Decisions made (by Claude; please confirm)
- Opening bills live in purchase_bills (kind 'opening') so the duplicate check, ledger, payments and aging need no second path. They are dated on or before the opening-balance date (a setting) and may be in an earlier fiscal year. Their numbers (OB) use the entry date's fiscal year.
- "Not yet due" includes bills due today; 1-15 starts the day after the due date (Nepal day).
- Payments dated in an earlier fiscal year are refused, like bills.
- The supplier's net payable = owed on bills - advances; a negative running balance is shown as an advance.


## 2026-11-24: Migration 007 run

- The owner ran db/migrations/007_supplier_payments.sql on the server and deployed commit b567f0e (supplier payments, opening balances and aging, part B). Recorded as run in CLAUDE.md and docs/HANDOFF.md.
- Checked live (read-only, accountant login): the opening-balance settings, supplier payments, aging and purchase-bill routes answer from the new tables. At the time: opening-balance date not set, 0 payments, 0 bills, nothing owed.
- Files: CLAUDE.md, docs/HANDOFF.md, docs/CHANGELOG.md. No code or tables changed.


## 2026-11-24: Purchase returns with item-wise debit notes (roadmap step 2, part C)

### Summary
- Plan written first: docs/specs/step2-suppliers.md section 14. Nothing needed stopping.
- Debit notes (DN-<FY>-00001, voucher series DN, editable prefix) against an existing active purchase bill. Opening bills are refused with a clear message. Lines are chosen from the bill: quantity up to bought minus already returned, an optional reason per line, a reason for the note. Date: real return day, backdating to the bill date allowed, no future, current fiscal year, Nepal day.
- Effects, in one transaction with row locks: stock down in the ingredient's own inventory with a Stock Log line; the payable down by the returned value including its share of VAT (applied to its own bill up to what it still owes; the rest is a credit (advance) with the supplier, allocatable to other bills or left); one linked negative direct expense per line (category of the original expense; the original is never edited; read-only on Expenses); the price-history row records the returned quantity (and is voided when the whole line is returned). No cash or drawer effect.
- Void with a reason (admin or accountant) puts back stock (with a Stock Log line), the payable, price history and voids the negative expenses. Never deleted. A purchase bill with an active debit note cannot be voided until the note is voided.
- Shown in: the supplier ledger (running balance, "Returned" total, Excel sheet "Debit notes"), aging (lower owed or a larger advance), the bill detail (returns, "Return items"), price history (net, bought and returned quantity), a printable debit note, and Suppliers > Returns (list, print, allocate, void, Excel export with notes and items). Admin and accountant only.

### Files
- New: db/migrations/008_debit_notes.sql; api-server src/lib/debitNoteRules.ts, src/lib/debitNotes.ts, tests debitNoteRules, debitNotes, migration008 (.test.ts); lhc-cafe src/components/DebitNotes.tsx.
- Changed: lib/db/src/schema/purchases.ts (debit_notes, debit_note_items, debit_note_allocations, price history returned_quantity), lib/db/src/schema/expenses.ts (debit_note_id); api-server src/lib/payables.ts (bill balances and advances include debit notes), src/lib/payableRules.ts (ledger entries), src/lib/purchasePosting.ts (bill void refused with an active debit note), src/routes/purchases.ts (debit-note routes, ledger, bill detail, price history); lhc-cafe pages/suppliers.tsx; CLAUDE.md (roadmap step 2); docs/HANDOFF.md; docs/specs/step2-suppliers.md.

### Tables
- New: debit_notes, debit_note_items, debit_note_allocations. Changed: expenses (+debit_note_id), ingredient_price_history (+returned_quantity, default 0). No existing row is changed.

### Migration
db/migrations/008_debit_notes.sql: NOT YET RUN on the server.

### Tests
- Run on the dev machine: `pnpm test`, 23 files, 182 tests pass. New:
  - debitNoteRules (6): partial value with VAT share (4 kg of 10 kg rice = 400 + 52); exact remainder (33.33 + 66.67); limits (bought minus returned, same line twice); refusals; own bill then advance; date rules (backdating, no future, not before the bill, earlier fiscal year) and Nepal midnight (12:10 am).
  - debitNotes (9, real routes on PGlite, clock fixed): partial return (kitchen stock down, Stock Log, negative expense, original expense untouched, bill balance, price history, cost per unit unchanged); limits and a second partial return taking the remainder (price history voided); a return against a paid bill becoming an advance and then allocated (over-allocation refused); ledger running balance and totals; aging and the P&L memo; opening bill, future date and pre-bill date refused; bill void refused while a note is active; void (supervisor refused, reason needed, stock, expense, price history, payable and P&L restored, second void refused, never deleted); fetch for print; the negative expense cannot be voided on Expenses; supervisor and head barista refused on every route.
  - migration008 (1): runs twice; total = subtotal + VAT, line_total = amount + VAT, quantity > 0, allocation > 0, unique number; a negative expense with debit_note_id is accepted.
- Typecheck: api-server, lhc-cafe, db clean (`pnpm run typecheck` still fails only in scripts/src/seed.ts, as before). Both artifacts build.
- Not run: the screens in a browser; anything against production.

### Decisions made (by Claude; please confirm)
- Cost per unit is NOT recalculated on a return. Taking the returned value out of the average ((stock x average - value) / (stock - qty)) jumps or goes negative when little stock is left or stock is already used. Past sales profit never changes either way. Step 3 posting: Dr 2100 Accounts Payable, Cr 1400/1410 Inventory at the returned value.
- The note is applied to its own bill first; only the part above that bill's balance becomes an advance.
- A bill line can be returned even if its stock was already used (within the bought quantity); stock may go negative as elsewhere.

### Open questions
- Before running 008, confirm that expenses.amount accepts negative amounts on the server (query in the server steps).


## 2026-11-25: Migration 008 run

- The owner ran db/migrations/008_debit_notes.sql on the server (after a backup) and deployed part C (purchase returns with item-wise debit notes). Recorded as run in CLAUDE.md and docs/HANDOFF.md. Roadmap step 2 is complete.
- After the restart the API logged "Server listening" and /api/healthz answered 200. An older "Failed query ... order_items" entry in the pm2 error log came from a dropped database connection in orders.ts, which this change did not touch. If it shows up again in new logs, look into it separately.
- Files: CLAUDE.md, docs/HANDOFF.md, docs/CHANGELOG.md. No code or tables changed.


## 2026-11-25: Four card machines (LHC and Sulimha Durbar)

### Owner's testing of 2026-11-25 and answers
- Asked for: cancelling or moving a credit invoice in Receivables, petty cash without a bill number, hotel guests' included breakfast, and two more card machines.
- Answers: Sulimha Durbar is a separate business and pays LHC for guests' breakfasts at cost; Sulimha machine money lands in Sulimha's bank and Sulimha transfers it to LHC later (Nabil or HBL account), same fees (Nabil 2.75%, HBL 3.00-3.25%); petty cash gets a CV number with an optional bill number; order of work: card machines, receivables cancel/wrong customer, petty cash, room stays (plan first). Recorded in CLAUDE.md.

### Summary (this task: the card machines)
- Labels: Card - LHC Nabil POS, Card - LHC HBL POS (stored values card_nabil / card_hbl unchanged, so past sales stay on LHC's machines), new Card - Sulimha Nabil POS, Card - Sulimha HBL POS (card_sulimha_nabil / card_sulimha_hbl).
- All four count as card everywhere: Pay dialog (Active Orders) and POS buttons, split payments, receipts, Order Log filter, Collections (card split per machine, Excel), Card ledger.
- Settlements: two new machines (sulimha_nabil_pos, sulimha_hbl_pos, collected_by 'sulimha', same fee ranges). Settling one asks which LHC account Sulimha transferred into (Nabil or HBL) and refuses without it; the fee is a "Bank and card charges" expense with vendor Sulimha Durbar; the Bank ledger shows the money arriving "(transferred by Sulimha Durbar)".

### Files
- New: db/migrations/009_sulimha_card_machines.sql; api-server src/__tests__/sulimhaCards.test.ts.
- Changed: lib/db/src/schema/settlements.ts (collected_by), lib/db/src/schema/payments.ts (comment); api-server src/lib/payments.ts, src/lib/ledgerData.ts, src/lib/settlementRules.ts, src/routes/settlements.ts, src/routes/ledgers.ts, src/routes/orders.ts (comment); lhc-cafe src/lib/payments.ts, pages/orders.tsx, pages/pos.tsx, pages/order-log.tsx, pages/ledgers.tsx, pages/settlements.tsx; CLAUDE.md; docs/HANDOFF.md.

### Tables
- Changed: order_payments (mode check allows the two Sulimha modes), settlement_machines (+collected_by default 'lhc'; nabil_pos and hbl_pos relabelled; two rows added). No payment, order or settlement row is changed.

### Migration
db/migrations/009_sulimha_card_machines.sql: NOT YET RUN on the server.

### Tests
- Run on the dev machine: `pnpm test`, 24 files, 188 tests pass. New sulimhaCards (6): labels and modes; split bill per machine and collections per machine; settlement input with the LHC account; routes on PGlite (a Sulimha HBL sale unsettled "via Sulimha Durbar", refused without the account, settled into Nabil with the 3% fee as an expense from Sulimha Durbar, Bank ledger in, Card ledger back to 0); migration 009 runs twice, allows the new modes, refuses others, relabels and adds the machines.
- Typecheck api-server, lhc-cafe, libs clean; both artifacts build.
- Not run: the screens in a browser; anything against production.

### Decisions made (by Claude; please confirm)
- The existing card_nabil / card_hbl become LHC's machines (relabel only), so every past card sale stays LHC's.
- A Sulimha machine is "settled" when Sulimha's transfer reaches LHC; the gap is the card fee (warning outside the range), booked as a bank charge like LHC's machines.

### Open questions
- Step 3 posting needs an account for money owed by Sulimha Durbar (e.g. "Receivable - Sulimha Durbar"); the approved chart of accounts has none yet. Ask the accountant.


## 2026-11-26: Migration 009 run

- The owner ran db/migrations/009_sulimha_card_machines.sql on the server (after a backup) and deployed the four card machines (LHC Nabil/HBL POS, Sulimha Nabil/HBL POS). Recorded as run in CLAUDE.md and docs/HANDOFF.md.
- Files: CLAUDE.md, docs/HANDOFF.md, docs/CHANGELOG.md. No code or tables changed.


## 2026-11-26: Receivables, Cancel invoice and Wrong customer

### Summary
- Skills used: ponytail, tdd, backend-patterns, react-patterns (owner's global CLAUDE.md asks to load fitting skills).
- On each credit invoice in a customer's Receivables ledger (admin and accountant), next to Credit note:
  - Cancel: a full credit note for what is still owed (to the paisa; earlier item-wise notes are respected), dated today, with a reason. "Not served: put the stock back" (owner: ask each time) puts the ingredients back with Stock Log lines; voiding that note takes them out again.
  - Wrong customer: a full credit note on the old invoice and a new credit invoice for the right customer, with the same items, KOTs and cost snapshot, a credit payment part, dated on the visit day (new number in that fiscal year). No stock change. Loyalty points come when the customer pays. The note cannot be voided; to undo, move the new invoice back.
- Both refuse split bills (part cash/QR/card: use an item-wise credit note) and invoices with receipts allocated (void them first). Wrong customer also refuses an invoice that already has credit notes. A print of the credit note is offered after saving.

### Files
- New: db/migrations/010_credit_note_kinds.sql; api-server src/lib/stockMoves.ts, tests cancelInvoiceRules, cancelInvoice (.test.ts); lhc-cafe src/components/InvoiceActions.tsx.
- Changed: lib/db/src/schema/payments.ts (credit_notes kind, stock_restored, reissued_order_id); api-server src/lib/receivableRules.ts (fullCreditNote), src/routes/receivables.ts (two routes, void rules, note fields); lhc-cafe pages/receivables.tsx; CLAUDE.md; docs/HANDOFF.md.

### Tables
- Changed: credit_notes (+kind default 'note', +stock_restored default false, +reissued_order_id). Existing notes become 'note'. Wrong customer adds rows to orders, order_items and order_payments (the new invoice); nothing is edited or deleted.

### Migration
db/migrations/010_credit_note_kinds.sql: NOT YET RUN on the server.

### Tests
- Run on the dev machine: `pnpm test`, 26 files, 198 tests pass. New:
  - cancelInvoiceRules (4): full note equals what is owed with a discount; rounding paisa on the last line with VAT; only what an earlier note left; nothing left refused.
  - cancelInvoice (6, real routes on PGlite): cancel to the paisa with stock unchanged (supervisor refused, reason needed, second cancel refused); "not served" restores stock and voiding takes it out again with the balance back; split bill and allocated receipts refused; wrong customer (head barista refused, same customer refused, new invoice on the visit day with items, KOT and cost, old one at 0, stock unchanged, reissue note not voidable, moving back works); with an item-wise note, move refused and cancel credits the rest; migration 010 runs twice and its checks hold.
- Typecheck api-server, lhc-cafe, libs clean; both artifacts build.
- Not run: the screens in a browser; anything against production.

### Decisions made (by Claude; please confirm)
- The cancel or reissue note is dated today; the re-issued invoice is dated on the visit day (the rule for invoices).
- Stock is put back by today's recipe (same as cancelling an order).


## 2026-11-26: Migration 010 run

- The owner ran db/migrations/010_credit_note_kinds.sql on the server (after a backup) and deployed Cancel invoice and Wrong customer. The code had already reached main in commit d271248 ("commits for handoff 9") instead of its own branch. Recorded as run in CLAUDE.md and docs/HANDOFF.md.
- Files: CLAUDE.md, docs/HANDOFF.md, docs/CHANGELOG.md. No code or tables changed.


## 2026-11-26: Petty cash, CV number with an optional bill number

### Summary
- Skills used: ponytail, tdd, backend-patterns, react-patterns, database-migrations.
- Every petty cash payout from the drawer gets its own CV number (owner, 2026-11-25), in the same CV series as suppliers paid in cash from the drawer, in the fiscal year of the payout day. This covers the Cash Drawer payout and an expense on the Expenses page ticked "Paid from the cash drawer". Other expenses get no CV.
- The bill number is now optional on payouts. The Expenses page add form has a "Bill no. (if any)" field (the API now saves it).
- "Record payout and print CV" prints the cash voucher (CV no., date, paid to, bill no. or "No bill", what for, amount, Paid by / Received by / Approved by). Reprint from the Cash Drawer entries and the Expenses list. Excel export gains a CV no. column.

### Files
- New: db/migrations/011_petty_cash_cv.sql; api-server src/__tests__/pettyCashVoucher.test.ts; lhc-cafe src/lib/pettyCash.ts.
- Changed: lib/db/src/schema/expenses.ts (voucher_no, unique index); api-server src/lib/cashRules.ts, src/routes/cash.ts, src/routes/expenses.ts, src/__tests__/pettyCash.test.ts; lhc-cafe pages/cash-drawer.tsx, pages/expenses.tsx; CLAUDE.md; docs/HANDOFF.md.

### Tables
- Changed: expenses (+voucher_no text, unique index expenses_voucher_no_idx). Existing rows unchanged (no CV). New CV numbers use voucher_sequences type 'CV' (already used by supplier payments).

### Migration
db/migrations/011_petty_cash_cv.sql: NOT YET RUN on the server.

### Tests
- Run on the dev machine: `pnpm test`, 27 files, 202 tests pass. New or changed:
  - pettyCash (4): payout without a bill accepted; bill kept trimmed; amount and category checked; no bill and nothing about who or what refused.
  - pettyCashVoucher (3, real routes on PGlite): payouts continue the CV series after a supplier CV (00002, 00003), with and without a bill, shown on the drawer day with the right expected cash; an Expenses-page drawer expense gets the next CV and its bill number, a bank expense none; migration 011 runs twice, keeps old rows, refuses a duplicate CV.
- Typecheck api-server, lhc-cafe, libs clean; both artifacts build.
- Not run: the screens or the print in a browser; anything against production.

### Decisions made (by Claude; please confirm)
- Petty cash shares the CV series with supplier cash payments (both are cash vouchers from the drawer).
- Without a bill, the payout must say who was paid or what it was for.
- Old payouts are not given CV numbers afterwards (numbers would be out of date order).


## 2026-11-26: Migration 011 run

- The owner ran db/migrations/011_petty_cash_cv.sql on the server (after a backup), merged petty-cash-cv into main from the terminal (678d04d) and deployed petty cash CV numbers. Recorded as run in CLAUDE.md and docs/HANDOFF.md.
- Files: CLAUDE.md, docs/HANDOFF.md, docs/CHANGELOG.md. No code or tables changed.


## 2026-11-26: Complimentary at payment, Rs 0 bills, HBL 3%

### Summary
- Skills used: ponytail, diagnosing-bugs, tdd, backend-patterns, react-patterns.
- Bug: a 100% discount bill could not be paid with any method (Nabil POS, cash, QR, all): the API refused every Rs 0 payment part ("Enter an amount above 0"). It was a validation rule, not a card fee. Now a Rs 0 bill settles with no payment method (payment_method 'none', no order_payments rows, invoice number given). Money entered against a Rs 0 bill, or a Rs 0 part on a real bill, is still refused.
- Complimentary (owner asked for a recommendation): guests the cafe treats use NC (at ingredient cost, Complimentary cost, name required, no payment method). New: "Complimentary (NC): not charged" in the payment dialog, so an open bill can become NC at the payment step (before, only at the POS when placing the order). Loyalty rewards stay a discount on the sale.
- HBL POS fee 3% for both LHC and Sulimha HBL POS: no code; the owner sets it in Settlements > Settings (both HBL rows from 3 to 3).

### Files
- New: api-server src/__tests__/zeroBillNc.test.ts.
- Changed: api-server src/lib/payments.ts (validateSplit Rs 0, summaryMethod 'none', label), src/routes/orders.ts (NC at the payment step), src/__tests__/payments.test.ts; lhc-cafe src/lib/payments.ts (label), src/pages/orders.tsx (Complimentary option, Rs 0 state); CLAUDE.md; docs/HANDOFF.md.

### Tables
- No schema change. orders.payment_method gets a new value 'none' for Rs 0 bills.

### Migration
None.

### Tests
- Run on the dev machine: `pnpm test`, 28 files, 207 tests pass. New:
  - payments (2): Rs 0 bill gives no parts whatever mode was picked, summary 'none'; money against Rs 0 and Rs 0 on a real bill refused.
  - zeroBillNc (3, real routes on PGlite): 100% discount then settle with Nabil POS parts, a single HBL mode, or no parts: paid, 'none', invoice number, no payment rows; Rs 0 part on a Rs 300 bill refused; complimentary at the payment step needs a name, then the bill is NC at cost (2 x 40 = 80), no payment rows, invoice number given, even if payment parts were sent.
- Typecheck api-server, lhc-cafe, libs clean; both artifacts build.
- Not run: the dialog in a browser; anything against production.

### Decisions made (by Claude; please confirm)
- Loyalty rewards are a discount (Discounts allowed), not NC: the customer earned them by buying.
- A Rs 0 bill still gets an invoice number (IRD: one invoice per sale).

### Open questions
- A per-item reward (one free coffee on a bigger bill) still needs the discount % worked out by hand. A "reward item" button can be added if this is common.


## 2026-11-26: Reward item button (loyalty reward)

### Summary
- Skills used: ponytail, tdd, backend-patterns, react-patterns.
- Payment dialog (Orders): "Reward item (loyalty)" picks an item on the bill; one unit's price comes off the bill first, then any staff discount % on the rest. Never below Rs 0 (then "Settle Rs 0 bill"). Shown on screen, on the printed bill and the receipt preview; the order notes record "Loyalty reward: 1 x Latte (Rs. 150.00)" and the reason.
- Fix found on the way: a discount at the payment step replaced any discount already on the bill (e.g. given at the POS) in orders.discount_amount, while the total kept both. It now adds to it.

### Files
- Changed: api-server src/lib/payments.ts (billDiscount), src/routes/orders.ts (discount route: rewardItemId, adds to the earlier discount), src/__tests__/payments.test.ts, src/__tests__/zeroBillNc.test.ts; lhc-cafe src/pages/orders.tsx; CLAUDE.md; docs/HANDOFF.md.

### Tables
- No schema change.

### Migration
None.

### Tests
- Run on the dev machine: `pnpm test`, 28 files, 212 tests pass. New:
  - payments (3): reward then staff % (450, 150 off, 10% = 270); reward bigger than the bill gives Rs 0; staff % outside 0-100 refused.
  - zeroBillNc (2, real routes on PGlite): reward on a bill with Rs 10 already off gives 140 with total discount 160 and the note, an item from another bill refused, then paid by Nabil POS; a reward covering the whole bill settles as Rs 0 ('none').
- Typecheck api-server, lhc-cafe, libs clean; both artifacts build.
- Not run: the dialog or the print in a browser; anything against production.

### Decisions made (by Claude; please confirm)
- One reward item per bill, one unit, at the price it was sold at.


## 2026-11-26: Plan for hotel room stays

### Summary
- Skills used: ponytail, backend-patterns, database-migrations.
- Wrote docs/specs/room-stays.md: a room stay ties bills together. Included breakfasts become credit invoices to Sulimha Durbar at cost, extras become credit invoices to the guest at menu prices, and check-out is one receipt (cash, QR or card on any machine) settling the extras, with a folio print. It reuses credit invoices, receivables and receipts. Draft migration 012 is described: hotel_rooms, room_stays, orders.room_stay_id and stay_charge, optional customer email, no_points, card modes on receipts.
- Nothing built. Eight questions for the owner and the accountant are in section 11.

### Files
- New: docs/specs/room-stays.md. Changed: CLAUDE.md, docs/HANDOFF.md.

### Tables
- None changed.

### Migration
None (012 is a draft in the plan, not written).

### Tests
- None (plan only).


## 2026-11-26: Room stays plan updated with the owner's answers

### Summary
- docs/specs/room-stays.md now has the owner's answers (section 12):
  - a fixed Rs 800 per breakfast, VAT added on top once registered;
  - only menu items marked breakfast;
  - Sulimha's reception opens stays (a new reception role, Stays page only);
  - no loyalty points for hotel guests;
  - the rooms are the tables 103 to 402.
- The plan is changed to match: hotel_rooms dropped for cafe_tables.is_room, menu_items.is_breakfast, orders.breakfast_count, a hotel_settings price, the reception role, and no_points dropped (points are off on stay orders).
- Five questions are still open (section 13): a guest who leaves with unpaid extras, the menu price as the stand-in cost, Rs 800 per person or per room, reception logins, whether the room tables exist.

### Files
- Changed: docs/specs/room-stays.md.

### Migration
None (012 is still a draft in the plan).

### Tests
- None (plan only).


## 2026-11-26: Hotel room stays (migration 012)

### Summary
- Skills used: ponytail, tdd, backend-patterns, react-patterns, database-migrations.
- Owner's answers (docs/specs/room-stays.md sections 12 and 14):
  - Rs 800 per person for an included breakfast, VAT on top later;
  - the menu price stands in for a missing recipe cost in LHC's cost view;
  - breakfast items only;
  - reception opens stays, with one login each;
  - no points;
  - the rooms are the tables named 103 ... 402;
  - a guest who leaves with unpaid extras: the admin moves them to Sulimha.
- **Room Stays page:** rooms with the guest, dates, breakfasts today against guests, and extras "paid" or "Rs X to pay at LHC". Check in (the guest is found by phone or added; email optional), change, check out, cancel (only with no bills). The folio with a check-out payment (receipt by cash, QR or any card machine, oldest bill first) and a folio print. History with Excel. Settings: the breakfast price and the Sulimha Durbar customer.
- **Payment screen (Orders), "Hotel room" box** (filled in when the bill is on a room table): pay now, charge to room (a credit invoice on the guest, no credit-limit warning), or included breakfast (a credit invoice to Sulimha Durbar at the price x breakfasts; breakfast items only; refused if breakfast is not included; warns of items with no recipe cost).
- **Reception role:** the API refuses everything except /api/stays and auth/me and change-password; the app shows only Room Stays. A Users page option.
- **Receipts:** the four card modes. Card receipts count in that machine's settlement, the card ledger, and the collections Excel (Receipts - Card).
- **Menu:** a Breakfast tick box. **NC label** is now "owner / staff".
- **No points** on stay bills (syncLoyaltyForOrder skips them).
- **Shared reissueInvoice** (from Wrong customer) moves unpaid extras to Sulimha when the admin closes a stay; the re-issued bill keeps its stay link.

### Files
- New: db/migrations/012_room_stays.sql; lib/db/src/schema/stays.ts; api-server src/lib/stayRules.ts, src/routes/stays.ts, tests stayRules, stays (.test.ts); lhc-cafe src/pages/stays.tsx.
- Changed:
  - lib/db schema: orders.ts, menu-items.ts, tables.ts, loyalty.ts, index.ts.
  - api-server: middlewares/auth.ts (reception guard), routes/orders.ts (roomCharge), routes/receivables.ts (reissueInvoice, card modes message), routes/menu.ts (isBreakfast), routes/settlements.ts, routes/ledgers.ts, routes/index.ts, lib/receivables.ts (no points on stay bills), lib/receivableRules.ts (card receipt modes), lib/ledgerData.ts (receiptsCard), lib/settlementRules.ts (card receipts), __tests__/settlements.test.ts.
  - lhc-cafe: App.tsx, components/layout/Sidebar.tsx, contexts/notifications.tsx, lib/payments.ts, pages/orders.tsx, pages/menu.tsx, pages/users.tsx, pages/ledgers.tsx, pages/pos.tsx.
  - Docs: CLAUDE.md, docs/HANDOFF.md, docs/specs/room-stays.md.

### Tables
- New: room_stays, hotel_settings.
- Changed:
  - cafe_tables (+is_room; the 12 room tables set);
  - orders (+room_stay_id, stay_charge, breakfast_count, check);
  - menu_items (+is_breakfast);
  - loyalty_customers (email optional);
  - customer_receipts (mode check adds the card modes).

### Migration
db/migrations/012_room_stays.sql: NOT YET RUN on the server.

### Tests
- Run on the dev machine: `pnpm test`, 30 files, 228 tests pass. New:
  - stayRules (6):
    - check-in cleaned, email optional, the required fields and dates;
    - breakfast bill 2 x 800 = 1600, a non-breakfast item and count 0 refused;
    - cost view 691 with the menu price for a no-recipe item.
  - stays (9, real routes on PGlite):
    - reception refused on orders and receivables, allowed on stays and auth/me; rooms listed by name;
    - check-in on rooms only, one open stay per room, guest without an email;
    - breakfast needs the Sulimha customer (admin-only setting), then Rs 1,600 on Sulimha, credit, stay fields, note, no-recipe list, LHC cost for the admin only, breakfasts today;
    - a non-breakfast item refused;
    - extras on the guest: reception sees only the amount owed, cannot close, cannot cancel with bills;
    - check-out by card on LHC HBL POS plus cash, no points, reception closes;
    - breakfast refused when not included; unpaid extras: supervisor refused, admin needs a reason, then the extra is re-issued to Sulimha;
    - cancel needs a reason;
    - migration 012 runs twice, marks rooms by name (with spaces), keeps emails, allows card receipts and an email-less customer, one open stay per room, and a breakfast bill needs a count. This test found and fixed a NULL gap in the check.
  - settlements (+1): card receipts go to their machine.
- Typecheck api-server, lhc-cafe, libs clean; both artifacts build.
- Not run: the screens in a browser; the reception login in a browser; anything against production.

### Decisions made (by Claude; please confirm)
- Room charges are made on the payment screen (not the POS), because room bills often come from the room's QR.
- A guest found by phone is reused; a new guest goes on the customer list (with no points on stay bills).
- The breakfast warning counts adults plus children against the breakfasts used today; it never blocks.


## 2026-11-27: Migration 012 run

- The owner ran db/migrations/012_room_stays.sql on the server (after a backup), merged room-stays into main from the terminal (f8af8aa) and deployed hotel room stays. Recorded as run in CLAUDE.md and docs/HANDOFF.md.
- Files: CLAUDE.md, docs/HANDOFF.md, docs/CHANGELOG.md. No code or tables changed.


## 2026-11-27: Credit-note aware reports, Sulimha collections, breakfast line prices, not-served stock

### Summary
- Skills used: ponytail, tdd, backend-patterns, react-patterns, database-migrations.
- **Credit notes reduce sales.**
  - New readers in lib/ledgerData.ts: creditNotesBetween (active notes by Nepal note date, with the cost put back by not-served cancels), reissuedOrderIds and creditNoteEffect.
  - Collections: Credit notes and Net sales columns, VAT after notes; the totals reconcile.
  - Dashboard: today, the week and sales by day less notes; top items less credited items.
  - Profit: today and by day, revenue less notes and cost less the stock put back.
  - P&L: sales before notes, less credit notes, net sales; cost less the stock put back; Excel with the same lines and columns.
  - Order Log: each order shows its credit notes; paid sales after notes; profit after notes; CSV, Excel and PDF with Credit notes, Net after credit notes and Note columns.
  - **Wrong customer:** the reissue note is not a credit and the re-issued invoice is not counted, so the sale counts once, on the original invoice and day. The Order Log marks both ("Moved to ...", "Re-issue of ...: not counted again").
- **Sulimha's machines:**
  - Collections has a Sulimha POS column (bills and receipts on Sulimha's machines). Card is now LHC's machines only.
  - Sulimha's money is out of Money received until a Sulimha settlement is recorded; the transfer then counts on its settled date (Sulimha transfers column).
- **Hotel breakfast:** new breakfast invoices spread Rs 800 x breakfasts over the item lines in proportion to their menu value (to the paisa, the last line takes the remainder), so item and category reports add up to the invoice. Old invoices are not changed. The folio's cost view now uses the menu item's price as the stand-in cost.
- **Not served:** a cancel with "Not served" reverses the Stock Log movements the order recorded for each credited menu item (the sale, its prep waste, less any KOT cancelled), in proportion for a part credit. Older orders whose Stock Log lines have no menu item use today's recipe; the cancel's response says which ("stock": fromSale or fromRecipe). Voiding the note takes out exactly the lines it put back (found by the note number), falling back to the recipe only if none are found.
- **Docs:**
  - CLAUDE.md: the bill rule now applies to purchases and non-petty-cash expenses, and petty cash follows the owner's 2026-11-25 rule; a rule for reports and credit notes is added.
  - docs/HANDOFF.md: item 25; Known limits and Next work rewritten (stale items removed).

### Files
- New: api-server src/__tests__/collectionsCreditNotes.test.ts, src/__tests__/reportsCreditNotes.test.ts.
- Changed:
  - api-server: src/lib/ledgerData.ts, lib/stockMoves.ts, lib/stayRules.ts (allocateTotal); src/routes/ledgers.ts, routes/dashboard.ts, routes/opcosting.ts, routes/orders.ts (credit-note info on orders, profit/daily, breakfast allocation), routes/receivables.ts (stock reversal), routes/stays.ts (cost view).
  - api-server tests: sulimhaCards (collections expectation), stayRules (+2), stays (allocation).
  - lhc-cafe: pages/ledgers.tsx, pages/order-log.tsx, components/ProfitLoss.tsx, components/ProfitTodayCard.tsx.
  - Docs: CLAUDE.md, docs/HANDOFF.md.

### Tables
- None changed. New breakfast invoices store re-priced order_items.unit_price and subtotal at the moment they are billed.

### Migration
None needed.

### Tests
- Run on the dev machine: `pnpm test`, 32 files, 241 tests pass; typecheck api-server, lhc-cafe and libs clean; both artifacts build.
- New:
  - collectionsCreditNotes (4): note on its own day, reconciled totals; VAT follows the note; a moved sale counts once with no row for the reissue note; Sulimha column, received only by transfer.
  - reportsCreditNotes (7, real routes on PGlite):
    - Collections (sales 2,000, notes 1,000, net 1,000, received 250);
    - P&L (2,000 - 1,000 = 1,000, cost 320 - 160);
    - profit by day (revenue 1,000, cost 160);
    - dashboard (today's notes 1,000; top items 8 sold - 4 credited);
    - Order Log fields (credit notes, movedTo, reissueOf);
    - not served restores 0.3 L per latte as the sale took (today's recipe is 0.25), and voiding takes exactly that out again;
    - a part credit restores its share; an older order without menu items on its Stock Log uses today's recipe.
  - stayRules (+2): allocation 900:500 of 1,600 to the paisa, and by quantity when there is no menu value.
  - stays (+1 assertion): a breakfast bill's lines total Rs 1,600.
- Changed: sulimhaCards: Card 300, Sulimha POS 600, received 400 (was card 900, received 1,000), the owner's new rule.
- Not run: the screens in a browser; anything against production.

### Decisions made (by Claude; please confirm)
- A credit note counts on its own date, not on the invoice's date, so closed days do not change.
- A Wrong-customer move is not a sales return: neither the note nor the re-issued invoice is counted.
- A Sulimha transfer counts in Money received at the amount received (after Sulimha's fee), on the settlement's date.
- Breakfast lines share the total by their menu value.


## 2026-11-27: Hotel breakfast invoices name the guest, room and breakfasts; breakfast preselected

### Summary
- Skills used: ponytail, tdd, backend-patterns, react-patterns.
- **Stay text on invoices:** an invoice charged to a stay now carries its stay text: "Hotel breakfast x N · Room R · Guest" for an included breakfast (billed to Sulimha Durbar), or "Room R · Guest (charged to room)" for an extra. It shows in:
  - the Order Log: a badge, and the reprinted bill (Billed To: Sulimha Durbar; Hotel breakfast (included): N x Rs. price; Room and Guest);
  - Receivables: under the invoice number in the invoices list, and in the ledger description, i.e. Sulimha Durbar's statement ("Credit sale · Hotel breakfast x 2 · Room 103 · Ram Thapa");
  - the API: orders and credit invoices carry `stay` {room, guestName, stayCharge, breakfastCount} and `stayText`.
- **Old invoices:** the text is read through orders.room_stay_id each time, so no invoice row is changed.
- **Payment screen:** when the bill's room has an open stay with breakfast included and every item is a breakfast item, "Included breakfast" is preselected and the count is filled from the stay's adults (it was adults less today's breakfasts). Order items now carry isBreakfast.
- **Warning (never a block):** when the stay's breakfasts today with this bill would be more than its guests (adults plus children). The dialog shows the counts, and the payment answer returns breakfastWarning, shown in the toast.

### Files
- New: api-server src/lib/stayInfo.ts (stayInfoByOrder).
- Changed: api-server src/lib/stayRules.ts (stayText, breakfastWarning), src/lib/receivables.ts (stay on credit invoices), src/routes/receivables.ts (ledger description), src/routes/orders.ts (stay on orders, isBreakfast on items, breakfastWarning); tests stayRules (+2), stays (+1); lhc-cafe pages/order-log.tsx, pages/receivables.tsx, pages/orders.tsx; docs/HANDOFF.md.

### Tables
- None changed.

### Migration
None.

### Tests
- Run on the dev machine: `pnpm test`, 32 files, 244 tests pass; typecheck api-server, lhc-cafe and libs clean; both artifacts build.
- New:
  - stayRules: stay text for a breakfast and an extra, and empty without a stay; the warning at 2+1 for 2 guests, none at 2+1 for 3, none at 0+2 for 2.
  - stays (real routes on PGlite):
    - Sulimha's statement: the invoice shows stay and stayText, and the ledger reads "Credit sale · Hotel breakfast x 2 · Room 103 · Ram Thapa";
    - GET /orders/:id has the stay text and Sulimha as the customer;
    - the bill's items carry isBreakfast;
    - a third breakfast today is saved (not blocked) with the warning.
- Not run: the payment dialog's preselect and the printed bill in a browser (the frontend has no test runner); anything against production.


## 2026-11-27: Plan for step 3 (ledger)

### Summary
- Skills used: ponytail, backend-patterns, database-migrations.
- Wrote docs/specs/step3-ledger.md:
  - tables: accounts with headers and an active flag, an expense-category map, immutable balanced journal entries and lines with customer/supplier sub-ledger ids, posting days, ledger settings, month closes; opening balances as one opening entry;
  - how every event posts, with its source document;
  - the next-day review screen with problems, late-change reversals and reconciliation against Collections, the drawer, Receivables, Payables and Settlements;
  - lock after N days and the Nepali month close;
  - the build in parts 3a (accounts and engine), 3b (sales, credit notes, receipts, settlements, review), 3c (purchases, payments, expenses, drawer, consumption) and 3d (lock and month close), with the tests for each.
- 13 questions for the owner and the accountant (section 12). Nothing built.

### Files
- New: docs/specs/step3-ledger.md. Changed: docs/HANDOFF.md.

### Migration
None (013 to 016 are drafts in the plan).

### Tests
- None (plan only).


## 2026-11-27: Ledger part 3a, accounts and the journal engine (migration 013)

### Summary
- Skills used: ponytail, tdd, backend-patterns, database-migrations, react-patterns.
- **Plan updated** (docs/specs/step3-ledger.md): the owner's and accountant's answers (section 13, CLAUDE.md "Step 3 answers"), the new accounts, the start date, lock 3 days, breakfast to 4020, other cash in/out accounts, stock differences to 5150, VAT bills stopped and the bank fields in 3b, the opening balances as a draft with an audit trail, and "3a as built" (section 14).
- **Migration 013:**
  - **accounts:** the approved chart with the headers 1000 and 2000, plus 1280 Receivable - Sulimha Durbar (card collections), 3050 Opening balance equity, 4020 Hotel breakfast income, 5150 Stock adjustment, and 7110 Petty cash, no bill (inactive).
  - **expense_account_map:** the 21 Expenses-page categories with the accountant's defaults, unconfirmed.
  - **journal_entries / journal_lines:** triggers refuse UPDATE and DELETE; a deferred trigger refuses an unbalanced entry at commit; lines only on postable, active accounts; one post per source; an entry is reversed once.
  - **ledger_settings:** start date 2026-12-16 (Poush 1, 2083 BS, worked out with the nepali-date-converter library), lock 3 days, opening balances "draft".
  - **opening_balance_lines and opening_balance_log.**
- **Engine:**
  - lib/glRules.ts (pure): check an entry's lines (balance, sides, accounts, the customer on 1300 and the supplier on 2100 only), the balance by normal side, the mirror for a reversal, the 3050 balancer.
  - lib/ledger.ts: postEntry (numbered JV-2083/84-00001, refused before the start date), reverseEntry, trialBalance, accountLedger.
  - lib/openingBalances.ts: fill from the app, add/change/remove with the log, confirm (admin) into one OP entry on the start date.
  - lib/fiscal.ts: bsLabel and adOfBs.
- **API (routes/gl.ts, admin and accountant):** /gl/settings, /gl/accounts (+ /:code/ledger), /gl/expense-map, /gl/journals (+ /:id, /:id/reverse), /gl/trial-balance, /gl/opening (fill, lines, confirm).
- **Screen:** a "Chart of Accounts" page (sidebar, admin and accountant):
  - the start date card (BS and AD, lock);
  - "To do before posting" (unmapped and unconfirmed categories, the opening draft);
  - tabs for Accounts, Expense categories, Journals, Trial balance and Opening balances.

### Files
- New: db/migrations/013_ledger_accounts_journal.sql; lib/db/src/schema/ledger.ts; api-server src/lib/glRules.ts, lib/ledger.ts, lib/openingBalances.ts, routes/gl.ts, tests glRules, gl (.test.ts); lhc-cafe src/pages/chart-of-accounts.tsx.
- Changed: lib/db/src/schema/index.ts; api-server src/lib/fiscal.ts, src/routes/index.ts; lhc-cafe App.tsx, components/layout/Sidebar.tsx; CLAUDE.md (roadmap line); docs/HANDOFF.md; docs/specs/step3-ledger.md.

### Tables
- New: accounts, expense_account_map, journal_entries, journal_lines, ledger_settings, opening_balance_lines, opening_balance_log. Nothing existing is changed; nothing is posted.

### Migration
db/migrations/013_ledger_accounts_journal.sql: NOT YET RUN on the server.

### Tests
- Run on the dev machine: `pnpm test`, 34 files, 259 tests pass; typecheck api-server, lhc-cafe and libs clean; both artifacts build.
- New:
  - glRules (7): balance to the paisa; refused unbalanced, single, two-sided, header, inactive and unknown accounts; the customer on 1300 and the supplier on 2100 only; the balance by normal side; the mirror; the 3050 balancer.
  - gl (8, real routes on PGlite with migration 013):
    - settings: 1 Poush 2083 / 2026-12-16, lock 3, 4 refused, 2 allowed, the start date by the admin only;
    - the JV engine: refusals, numbering, lines with the customer;
    - reversal: once, not of a reversal, the trial balance balanced;
    - the database refuses update, delete, unbalanced and header lines;
    - accounts: add, duplicate refused, inactive rules, 52 accounts;
    - the expense map: 21 defaults (milk to 1400, coffee to 1410), an in-use category without an account listed, confirm;
    - opening balances: fill (customer 700, stock 200/500), typed bank, change, the log, the accountant refused, the admin confirms into OP-2083/84-00001 balanced by 3050 (49,400), read-only after, the start date then fixed;
    - migration 013 runs twice (51 accounts, 2 headers, 1 inactive, 21 categories, the settings).
  - The trigger bug found by these tests is fixed: PL/pgSQL checks both branches of a CASE against the triggering row.
- Not run: the page in a browser; anything against production.

### Decisions made (by Claude; please confirm)
- The opening entry uses its own number series (OP-...), because OB is already used for opening supplier bills.
- The lock setting allows 2 or 3 days only (the accountant's range).
- Opening balances filled "from the app" are today's figures and should be filled again on the start date.


## 2026-11-27: Ledger 3a fix: journal entry revisions (migration 013 edited)

### Summary
- Skills used: ponytail, tdd, database-migrations.
- **Design fix before 013 is run:** the unique index allowed one 'post' entry per source, but principle 5 needs a reversal followed by a corrected entry for the same source.
  - journal_entries gains `revision integer NOT NULL DEFAULT 1`.
  - The unique index journal_entries_source_idx is now (source_type, source_id, revision) for kinds 'post' and 'opening'.
- **Engine (lib/ledger.ts):**
  - postEntry gives a sourced 'post'/'opening' entry revision 1, or the next revision, but only when the revision in force has been reversed ("... is still in force for this document. Reverse it before posting the corrected entry.").
  - reverseEntry's reversal carries the revision it reverses.
  - Manual JVs stay revision 1.
- **Migration 013 is edited, not 014**, because CLAUDE.md does not mark 013 as run. Because main already holds the ledger-3a merge (and 013 may have been run on the server before the merge), the edited 013 also repairs an older run: `ADD COLUMN IF NOT EXISTS revision` and a rebuild of the index (DROP INDEX IF EXISTS, then CREATE).
- **Plan (docs/specs/step3-ledger.md):** principle 2 and the journal_entries table now describe revisions.

### Files
- Changed: db/migrations/013_ledger_accounts_journal.sql; lib/db/src/schema/ledger.ts; api-server src/lib/ledger.ts, src/__tests__/gl.test.ts; docs/specs/step3-ledger.md; docs/HANDOFF.md.

### Tables
- journal_entries: +revision (default 1); the unique index now covers revision.

### Migration
db/migrations/013_ledger_accounts_journal.sql (edited): NOT YET RUN on the server. If the first version was already run, running the edited file again adds the column and rebuilds the index.

### Tests
- Run on the dev machine: `pnpm test`, 34 files, 261 tests pass; typecheck api-server, lhc-cafe and libs clean; both artifacts build.
- New in gl:
  - post as revision 1;
  - a second post without reversing refused;
  - reverse (the reversal carries revision 1);
  - repost as revision 2;
  - a third without reversing the second refused;
  - reverse, then revision 3;
  - the database refuses a duplicate source and revision;
  - the trial balance nets to the revision in force (200);
  - migration 013 creates the (source_type, source_id, revision) index;
  - re-running the new 013 on a database built by the first 013 adds revision (default 1) and rebuilds the index.


## 2026-11-27: Migration 013 run

- The owner ran db/migrations/013_ledger_accounts_journal.sql on the server (the edited version, with journal_entries.revision and the (source_type, source_id, revision) index) and deployed ledger 3a with the revision fix (79247ba). Recorded as run in CLAUDE.md and docs/HANDOFF.md.
- **Open:** the owner has not yet said whether the first version of 013 had been run before the edit. Either way, the edited file leaves the same result; the check queries (the revision column and the index on revision) confirm it.
- Files: CLAUDE.md, docs/HANDOFF.md, docs/CHANGELOG.md. No code or tables changed.


## 2026-11-27: Ledger part 3b, posting of sales, credit notes, receipts and settlements (migration 014)

### Summary
- Skills used: ponytail, tdd, backend-patterns, react-patterns, database-migrations.
- **Migration 014:**
  - menu_categories.revenue_kind (food | beverage);
  - ledger_settings.vat_enabled (false);
  - bank_account (nabil | hbl) on customer_receipts, cash_movements and expenses;
  - cash_movements.account_code;
  - posting_days.
- **Operational changes:**
  - a receipt by bank, a drawer deposit, and an expense by bank transfer or cheque now require the bank;
  - other cash in/out requires its account (4200, 7100, 3000, 3100);
  - VAT bills are refused by the payment API ("VAT bills are stopped until LHC is VAT registered") and greyed out on the payment screen and the reprint, until the admin switches VAT on;
  - GET /gl/vat-status for every role.
- **Posting rules (lib/postingRules.ts, pure)**, one entry per document:
  - **Bills (SJ):** each part to its account: 1100 cash, 1270 QR, 1250/1260 LHC POS, 1280 Sulimha POS, 1300 credit with the customer; an older card with no machine goes to 1250, flagged. Sales go to 4000/4010 by the item's category at the gross item value. Also: 4950 for the discount; 4020 for a hotel breakfast; 2200 for VAT (flagged while VAT is off); a Rs 0 bill posts the sale and the full discount.
  - **Credit notes (SJ):** 4900 + 2200 against 1300. A Wrong-customer move is a 1300 to 1300 transfer between the customers.
  - **Receipts (RJ):** the mode's account, or 1200/1210 by the bank, against 1300.
  - **Settlements (ST):** the bank for what was received, 7000 for the fee, the machine cleared at gross.
- **Review and posting (lib/glPosting.ts; GET /gl/days, GET /gl/days/:day, POST /gl/days/:day/post):**
  - the blockers, must-fix and acknowledge problems, late changes and reconciliation (plan section 15);
  - posting in one transaction, the day row first;
  - late changes use journal revisions: reverse, then post at the next revision.
- **Screens (Chart of Accounts):**
  - "Post a day" (days list, review, problems, reconciliation, late changes, entries, totals, a note, Post);
  - "Menu categories" (Food / Beverage);
  - the VAT switch (admin).
  - **Other screens:** Receivables (the bank on a bank receipt), Cash Drawer (the bank on deposits, the account on other in/out), Expenses (the bank for bank transfer and cheque), Orders payment (VAT bill only when VAT is on), Order Log reprint (likewise).

### Files
- New: db/migrations/014_ledger_posting.sql; api-server src/lib/postingRules.ts, lib/glPosting.ts, tests postingRules, glPosting (.test.ts); lhc-cafe src/components/PostDay.tsx.
- Changed:
  - lib/db schema: menu-categories.ts, cash.ts, payments.ts, expenses.ts, ledger.ts.
  - api-server: routes/gl.ts, routes/orders.ts (VAT refusal), routes/receivables.ts (receipt bank), routes/cash.ts (deposit bank, other account), routes/expenses.ts (bank); __tests__/cancelInvoice.test.ts (its bank receipt names the bank).
  - lhc-cafe: pages/chart-of-accounts.tsx, pages/orders.tsx, pages/order-log.tsx, pages/receivables.tsx, pages/cash-drawer.tsx, pages/expenses.tsx.
  - Docs: CLAUDE.md, docs/HANDOFF.md, docs/specs/step3-ledger.md.

### Tables
- Changed: menu_categories, ledger_settings, customer_receipts, cash_movements, expenses (new columns, all nullable or defaulted).
- New: posting_days. Nothing existing is changed.

### Migration
db/migrations/014_ledger_posting.sql: NOT YET RUN on the server.

### Tests
- Run on the dev machine: `pnpm test`, 36 files, 279 tests pass; typecheck api-server, lhc-cafe and libs clean; both artifacts build.
- New:
  - postingRules (10):
    - a split bill of cash + QR + credit;
    - a discount;
    - Sulimha and HBL machines;
    - a breakfast to 4020;
    - a Rs 0 bill;
    - a VAT bill flagged;
    - must-fix (category, credit customer, mode) and acknowledge (card machine) problems;
    - a credit note with VAT, and a Wrong-customer transfer;
    - receipts in each mode, and a bank receipt needing the bank;
    - LHC, QR and Sulimha settlements with the fee.
  - glPosting (8, real routes on PGlite with 013 and 014):
    - blockers (before the start date, today, out of order) and must-fix problems (opening, category);
    - after the fixes: entries per invoice, lines, the drawer acknowledgement, and reconciliation equal (sales 1,425, receivables 300, Nabil POS 225);
    - posting needs a note, posts 5 entries, and only once; the trial balance is balanced;
    - day 2: a cancelled bill is reversed, a backdated bank receipt is posted late, and the Sulimha bill and the settlement post;
    - day 3: a changed bill is reversed and re-posted as revision 2;
    - VAT bills refused while VAT is off, and the admin alone switches it on;
    - the bank and account fields;
    - migration 014 runs twice, with its checks.
- Not run: the screens in a browser; anything against production.

### Decisions made (by Claude; please confirm)
- Journal numbers have their own series, SJ (sales and credit notes), RJ (receipts) and ST (settlements), so the RV, CV and PV document numbers are not consumed.
- The ingredient cost put back by a not-served cancel posts with consumption in 3c, not in 3b.
- A day is posted only after it has ended (Nepal time).
- Confirmed opening balances are a must-fix before the first posting.


## 2026-11-27: Migration 014 run

- The owner ran db/migrations/014_ledger_posting.sql on the server (after a backup) and deployed ledger 3b (70fb1c9). Recorded as run in CLAUDE.md and docs/HANDOFF.md.
- Files: CLAUDE.md, docs/HANDOFF.md, docs/CHANGELOG.md. No code or tables changed.


## 2026-11-27: Ledger 3b fixes: Rs 0 bills, read-only preview, faster late check

### Summary
- Skills used: ponytail, tdd, backend-patterns, react-patterns.
- **Rs 0 bills:** saleEntry skips payment parts of Rs 0. A Rs 0 bill (payment_method 'none', no payment rows, so it reached the rules as a 'none' part of Rs 0) no longer raises "no account". A fully discounted bill posts sales at the gross value and the discount to 4950, with no payment line.
- **Preview a day** (Chart of Accounts > Post a day; GET /gl/preview/:day, admin and accountant):
  - any day that has ended, even before the ledger start date, shows what would post, the problems and the reconciliation;
  - the banner says "Preview", and there is no Post button;
  - the API marks canPost false and never writes;
  - posting stays only on POST /gl/days/:day/post, with its own checks.
- **Late check:** unposted late sources are found by the database: sources with no journal entry at all (NOT EXISTS on journal_entries), instead of re-reading every source since the start date.
  - Same results: a source with any entry is either in force (checked as a late change) or was reversed because it was cancelled or voided, which cannot be undone.
- **Fix found by the preview test:** the "already posted" check on a day's own sources now looks at every entry in force, whatever its date. A source posted late or re-posted on a later day is no longer shown again when that earlier day is previewed. Posting itself was not affected (a day's later days are never posted before it).

### Files
- Changed: api-server src/lib/postingRules.ts, src/lib/glPosting.ts, src/routes/gl.ts, tests postingRules (+2), glPosting (+2); lhc-cafe src/components/PostDay.tsx.

### Tables
- None changed.

### Migration
None.

### Tests
- Run on the dev machine: `pnpm test`, 36 files, 283 tests pass; typecheck api-server, lhc-cafe and libs clean; both artifacts build.
- New:
  - postingRules: a Rs 0 reward bill (a 'none' part of Rs 0) gives 4950 / 4010 with no problem; a Rs 0 bill from a 100% discount picked as card gives the sales and the discount only.
  - glPosting: a day with a Rs 0 reward bill and no payment rows posts cleanly, and the bill cancelled earlier is not picked up again as late. The preview:
    - staff refused, today refused;
    - before the start date it shows the entry and the reconciliation (sales 400 = 400) with canPost false;
    - a posted day previews as already posted with nothing left;
    - no journal entry or posting day is written;
    - POST on that day is still refused.
- Not run: the preview in a browser; anything against production.


## 2026-11-27: Ledger part 3c, purchases, payments, expenses, the drawer and consumption

### Summary
- Skills used: ponytail, tdd, backend-patterns, database-migrations, react-patterns.
- **No migration:** every field needed already exists.
- **Posting rules (lib/postingRules.ts, pure):**
  - **purchase bills (PB):** 1400 kitchen / 1410 drink lines at line total (VAT in cost), against 2100 with the supplier, 1100 (drawer) or 1200/1210 (cheque or online). A cheque or online bill with no bank is a must-fix; opening bills are not posted.
  - **supplier payments (SP):** 2100 with the supplier against 1100 or the bank; an advance takes the supplier below zero.
  - **debit notes (DJ):** 2100 against 1400/1410.
  - **expenses (EX):** through expense_account_map, against 1100 or 1200/1210 by the bank. Card or QR, a missing bank or an unmapped category is a must-fix. Petty cash with no bill is flagged "no bill" (acknowledge).
  - **cash movements (CM):** deposit 1200/1210, owner draw 3100, other in/out to its account.
  - **drawer close (CC):** short Dr 7050, over Cr 7050.
  - **consumption (CO), one per day:**
    - Dr 5000/5010 by category kind from the sold items' cost snapshots;
    - Dr 5200 for NC; Dr 5100 for Waste Log entries (value, or quantity x cost);
    - against 1400/1410 by the recipe's ingredient departments;
    - not-served cancels reverse their consumption;
    - items with no recipe cost flagged (acknowledge) with the sales they carry.
- **Review (lib/glPosting.ts):**
  - **Skipped rows:** expense rows of purchase bills, debit notes, the old Record purchase and settlement bank charges are never posted.
  - **Late changes:** every new type is reversed, re-posted at the next revision, or posted late. A day's consumption is rebuilt when its sales change, and a late sale on a day with no consumption entry adds one.
  - **New checks:**
    - cash: the day's 1100 movement against the Cash Drawer's expected change; the 1100 balance at the close against the count;
    - payables: total and each supplier, against credit bills less payments and debit notes as at the day;
    - stock: 1400/1410 against stock x cost now, information only.
- **Fix found by the tests:** a posted document's acknowledged problem (for example "no bill") came back on every later day's review. It now comes back only if the document's entry changes.
- **Screen:** information-only reconciliation rows show "ℹ" and never red.

### Files
- New: api-server src/__tests__/postingRules3c.test.ts, src/__tests__/glPosting3c.test.ts.
- Changed: api-server src/lib/postingRules.ts, src/lib/glPosting.ts, src/routes/cash.ts (computeDay exported), src/__tests__/glPosting.test.ts (the "no recipe cost" acknowledgement); lhc-cafe src/components/PostDay.tsx; CLAUDE.md; docs/HANDOFF.md; docs/specs/step3-ledger.md.

### Tables
- None changed.

### Migration
None.

### Tests
- Run on the dev machine: `pnpm test`, 38 files, 303 tests pass; typecheck api-server, lhc-cafe and libs clean; both artifacts build.
- New:
  - postingRules3c (11):
    - a credit bill with kitchen and drink lines;
    - drawer-paid and HBL cheque bills; a bill with no bank;
    - payments from the drawer and online; a payment with no bank;
    - a debit note;
    - petty cash with a bill, and with no bill (flagged);
    - cheque from HBL; card, a missing bank and an unmapped category refused;
    - a deposit, an owner draw, other in and out; a deposit with no bank;
    - a short and an over (and none at 0);
    - the full consumption entry (sold, NC, put back, waste, the no-cost flag) and an empty day.
  - glPosting3c (9, real routes on PGlite with 013 and 014), one worked day on 16 Dec:
    - three bills (credit, drawer, HBL cheque);
    - a payment with a Rs 500 advance and a debit note;
    - three expenses, the purchase expense row never posted;
    - "no bill" flagged on one petty cash only;
    - a deposit, an owner draw, a Rs 120 short;
    - consumption 5000 120 / 5010 40 / 5200 120 / 5100 40 against 1400 280 / 1410 40;
    - cash movement -4,150 = the drawer, cash at the close 1,730 = the count, payables -600 = Suppliers, sales 650; stock marked information;
    - 13 entries posted, the trial balance balanced.
  - On 17 Dec: a Rs 35 over, cash at the close 1,765 = the count, the 16th's acknowledged problem not raised again.
  - On 18 Dec: a supplier payment voided after posting is reversed.
- Not run: the review screen in a browser; anything against production.

### Decisions made (by Claude; please confirm)
- **Consumption's stock credit:** split between 1400 and 1410 by today's recipe cost of each menu item (the amount is the sale's snapshot). The confirmed answer credits inventory by ingredient department, and the snapshot has no per-ingredient split.
- **Cash expenses:** an expense paid in cash but not from the drawer also credits 1100 Cash on Hand.
- **Waste:** Waste Log entries for equipment are not posted (equipment is not stock).
- **Journal series:** purchases (PB), supplier payments (SP), debit notes (DJ), expenses (EX), cash movements (CM), drawer close (CC) and consumption (CO). The PJ, CV, PV and DN document numbers are untouched.


## 2026-11-27: Fixing room-charged bills; ledger 3c fixes (expenses cash, drawer re-close, waste department)

### Summary
- Skills used: ponytail, tdd, backend-patterns, react-patterns.
- **Room-charged bills (and any credit invoice) can be fixed where staff work:** Order Log (opened order), the Orders page (paid credit bill) and the Stays folio (extras and breakfasts).
  - **Admin and accountant:**
    - **Cancel invoice:** the existing cancel route, with a reason and "Food was not served, put the stock back".
    - **Credit note:** the existing item-wise dialog, moved into components/CreditNoteDialog.tsx and shared with Receivables.
    - **Move to another room:** an open stay.
  - **Others:** "To fix a mistake on this bill ask the admin or accountant (Cancel invoice)".
  - No new money logic.
- **Receipts in the way:** when a cancel or move is refused because receipts are allocated, the message is "The guest has already paid for this bill (Rs. X). Void receipt RV-... first."
- **Move to another room:**
  - POST /receivables/invoices/:id/move accepts stayId (an open stay, not the bill's own).
  - reissueInvoice takes an optional target stay: the new invoice gets that room_stay_id and keeps stay_charge.
  - Extras go to that stay's guest; an included breakfast stays billed to Sulimha Durbar and needs breakfast included.
  - Moving to Sulimha Durbar when a guest leaves keeps the stay as before.
  - A bill with an active reissue note no longer shows on its old folio.
- **a) Expenses:**
  - **Posting rule:** an expense paid in cash but not from the drawer is a must-fix ("paid in cash but not from the drawer: say which account it came from") and does not post.
  - **POST /expenses:** refuses cash without "paid from the drawer", and card or QR.
  - **PATCH:** refuses a change to such a method; an existing row keeps the method it has.
  - **Form:** "Paid from the cash drawer" is ticked by default, and new expenses offer no card or QR.
- **b) Drawer close:** the unposted scan counts a close as unposted when it has no entry in force (a reversed one does not count), so a drawer reopened and closed again posts its new difference.
- **c) Waste:** stock is credited by the ingredient's own department, or the waste record's when no ingredient is linked.

### Files
- New: lhc-cafe src/components/CreditNoteDialog.tsx, src/components/InvoiceFix.tsx; api-server src/__tests__/roomBillFixes.test.ts.
- Changed:
  - api-server: src/routes/receivables.ts (receipt names, move with stayId, reissueInvoice target stay), src/routes/stays.ts (moved bills off the folio), src/routes/expenses.ts (method rule), src/lib/postingRules.ts (cash not from the drawer), src/lib/glPosting.ts (drawer close in force, waste department), src/lib/stayRules.ts and src/lib/stayInfo.ts (stayId).
  - api-server tests: postingRules3c, glPosting3c, cancelInvoice (message), pettyCashVoucher (a bank-transfer expense names its bank).
  - lhc-cafe: pages/receivables.tsx (uses the shared dialog), pages/order-log.tsx, pages/orders.tsx, pages/stays.tsx, pages/expenses.tsx, components/InvoiceActions.tsx (wording).
  - Docs: docs/HANDOFF.md.

### Tables
- None changed.

### Migration
None.

### Tests
- Run on the dev machine: `pnpm test`, 39 files, 311 tests pass; typecheck api-server, lhc-cafe and libs clean; both artifacts build.
- New:
  - roomBillFixes (5):
    - a room extra cancelled as served keeps the stock, and with the tick puts it back, the folio then owing 0;
    - an included breakfast cancelled (Rs 1,600 off Sulimha);
    - an allocated receipt refused with "The guest has already paid for this bill (Rs. 500.00). Void receipt RV-... first.";
    - an extra moved to room 104: on Sita's folio with room_stay_id and stay_charge, gone from room 103's folio;
    - a breakfast moved stays on Sulimha;
    - every credit note dated today; staff refused.
  - postingRules3c: cash not from the drawer is a must-fix.
  - glPosting3c:
    - the waste record says "drink" but rice is kitchen, and stock is credited 1400;
    - a drawer reopened after posting reverses its short, and closed again with another count, the new Rs 50 short posts late;
    - expenses: cash not from the drawer, and card, refused; the drawer and a cheque with its bank allowed; a changed method refused; an existing cash row edited with its own method allowed.
- Not run: the screens in a browser; anything against production.

## 2026-11-27 (k): Ledger part 3d, the period lock and the Nepali month close

### Summary
- **The lock:** a posted day is locked once ledger_settings.lock_after_days (3) days have passed after it. Posted on day D, it is still open on D+3 and locked from D+4. A posted day inside the 3 days stays editable; a change then is reversed and re-posted on the next posted day (3b/3c).
- **One shared guard:** lib/periodLock.ts (assertOpenPeriod / lockGuard). Every write route that creates, edits, voids or backdates a document dated in a locked day refuses it with 400 `{ error, locked: true }`. The message gives the date (AD and BS), says it is locked, and says "Enter it on today's date or ask the admin to reopen the day." (or "the month" when its month is closed).
- **Paid bills:** cancelling or correcting a paid bill dated in a locked day is refused with "For a credit invoice use Cancel invoice (a credit note dated today); otherwise ask the admin to reopen the day." A credit note is always dated today, so it is never blocked: that is the way to fix a locked day.
- **Admin reopen of a locked day:**
  - Post a day > the day > Reopen day. Admin only; a reason is required.
  - It is logged in day_reopens (who, when, why).
  - The day is open again until it re-locks by the same rule, counted from the reopen date (reopened on the 20th, it locks on the 24th).
  - The accountant sees the locks but cannot reopen.
  - Refused for a day that is not locked, a day that is not posted, or a day in a closed month.
- **Month close (BS month):** Chart of Accounts > Month close. Allowed only when:
  - the month has ended;
  - every day in it, from the ledger start, is posted and locked;
  - the month-end checks agree, or a note acknowledges them. The checks are receivables, payables, the four machines, and the cash count when the last day's drawer is closed.
  - The close records who and when, the note, the trial balance totals and the checks.
  - A closed month locks every day in it, and an admin reopen of one of its days is refused until the month is reopened.
  - The accountant or the admin closes a month. Only the admin reopens it, with a reason (who, when and why are kept on the row). It can be closed again later, and the history keeps every close.
- **Screens:**
  - **Post a day list:** "locked", "locked · month closed" or "open for edits until <date>" on each posted day, and a panel on the day saying what that means.
  - **Month close tab:**
    - the months, each with its status and counts of days posted and locked;
    - the month's blockers and its checks;
    - its summary: income, expenses, profit and the number of entries;
    - the trial balance at the month end;
    - close or reopen, and the history;
    - Excel: the trial balance, with the month's movement and the balance to date, plus a summary sheet.
  - A refused write shows the server's message in the existing error toasts.

### Routes guarded (the date checked)
- Orders:
  - POST /orders with backdatedAt (the backdated day);
  - PATCH /orders/:id/cancel when the bill is paid (its paid day);
  - POST /orders/:id/corrections (the bill's paid day).
  - Paid-later bills post on the day they are paid, which is today, so settling a bill is not blocked.
- Receivables:
  - POST /receipts (receipt date);
  - POST /receipts/:id/void (receipt date);
  - POST /credit-notes/:id/void (note date).
- Settlements: POST /settlements (settled on); POST /settlements/:id/void (settled on).
- Purchases:
  - POST /purchase-bills (bill date) and POST /purchase-bills/:id/void (bill date);
  - POST /opening-bills (bill date);
  - POST /supplier-payments (payment date) and POST /supplier-payments/:id/void (payment date);
  - POST /debit-notes (note date) and POST /debit-notes/:id/void (note date).
- Expenses and petty cash:
  - POST /expenses (expense date);
  - PATCH /expenses/:id (the old date, and the new date when it moves);
  - POST /expenses/:id/void (expense date);
  - POST /expenses/copy-recurring (every date the copy would write; all or nothing).
- Cash drawer:
  - POST /cash/open and POST /cash/reopen;
  - through requireOpenDay: POST /cash/movements, POST /cash/movements/:id/void, POST /cash/payout (petty cash) and POST /cash/close.
- Waste: POST /waste (dated now: refused only inside a closed month); DELETE /waste/:id (the entry's Nepal day).
- Ledger: POST /gl/journals (the JV's date); POST /gl/journals/:id/reverse (the reversal's date).
- Not guarded, because they are always dated today:
  - Cancel invoice and Wrong customer / Move to another room (credit notes dated today, re-issued invoice on its visit day as before). Corrected in (m) below: the item-wise POST /credit-notes takes a date and is now guarded;
  - paying a bill;
  - room-stay charges: breakfasts and extras are invoices made now;
  - receipt allocation (it does not change the ledger).

### Files
- New:
  - api-server: src/lib/periodLock.ts, src/lib/monthClose.ts, src/__tests__/periodLock.test.ts, src/__tests__/monthClose.test.ts;
  - lhc-cafe: src/components/MonthClose.tsx;
  - db/migrations/015_period_lock.sql.
- Changed:
  - lib/db: src/schema/ledger.ts (posting_days.reopened_on, day_reopens, period_closes).
  - api-server lib: src/lib/fiscal.ts (bsYearMonthOf, bsMonthRange); src/lib/glPosting.ts (lock status in listDays, balanceChecksAt for the month end).
  - api-server routes: gl.ts (reopen, months, close, reopen month; guards on JV and reverse), orders.ts, receivables.ts, settlements.ts, purchases.ts, expenses.ts, cash.ts, waste.ts.
  - lhc-cafe: src/components/PostDay.tsx (lock status, Reopen day), src/pages/chart-of-accounts.tsx (Month close tab).
  - Docs: CLAUDE.md, docs/HANDOFF.md, docs/specs/step3-ledger.md (section 17).

### Tables
- posting_days: + reopened_on (date, null).
- New: day_reopens (day, reason, reopened_by, reopened_at).
- New: period_closes:
  - bs_year, bs_month, from_day, to_day;
  - status (closed or reopened), note, totals;
  - closed_by/at, reopened_by/at, reopen_reason;
  - at most one close in force per month (a unique partial index).

### Migration
- db/migrations/015_period_lock.sql. Run on the server by the owner (recorded 2026-11-27). Idempotent (tested twice on PGlite). Run it after a backup and before deploy.sh.
- Named 015, not 016 as asked: the last migration is 014, and 016 would leave a gap in the numbering.

### Decisions
- The lock is computed, not stored. lockOn = (reopened_on if later than the day, else the day) + lock_after_days + 1. Tightening lock_after_days to 2 takes effect at once.
- A day that is not posted is never locked by the day rule; only a closed month locks it. In practice a month cannot close with unposted days.
- The month-end checks reuse the posting checks with nothing pending. Stock stays information only.
- Closing needs a balanced trial balance, which the database's balance triggers already ensure.

### Tests
- Run on the dev machine:
  - `pnpm test`: 41 files, 380 tests pass;
  - typecheck clean for api-server, lhc-cafe and the libs;
  - both artifacts build.
- New, periodLock (60):
  - the lock rule;
  - the Post a day list: the 16th locked on the 20th, the 17th still open (D+3);
  - the boundary: the 17th locked on D+4;
  - each of 26 guarded routes refuses the locked day with the date and the message, and does not refuse the open day (the paid-bill routes name Cancel invoice);
  - a new credit note on a locked day's invoice is not blocked;
  - copy-recurring into locked dates is refused;
  - day reopen: the accountant gets 403, a reason is required, an open day cannot be reopened; then reopen, edit, still open on the 23rd, locked again on the 24th, with the log row;
  - migration 015 runs twice.
- New, monthClose (9), on Poush 2083:
  - refused before the month ends;
  - refused with a day not posted;
  - refused with a posted day not locked yet;
  - refused with a failing receivables check and no note, then closed by the accountant with a note;
  - the closed month's trial balance balances, with the summary (rent 5,000, profit -5,000);
  - a late expense in the closed month is refused ("its month is closed"), and the admin's day reopen there is refused;
  - month reopen: admin only, with a reason; afterwards a day reopen works;
  - closed again after that day re-locks, with a history of 2.
- Not run: the screens in a browser; anything against production.

## 2026-11-27 (l): Migration 015 recorded as run
- The owner ran db/migrations/015_period_lock.sql on the server. Recorded in CLAUDE.md, docs/HANDOFF.md and the 3d entry above. Docs only; no code, no SQL, nothing to deploy.

## 2026-11-27 (m): Two fixes to ledger 3d

### Summary
1. **Item-wise credit notes:** POST /credit-notes takes a note date, so it is now guarded ("This credit note"). A note dated in a locked day is refused; one dated today is accepted. The 3d entry wrongly said every credit note is dated today: only Cancel invoice and Move are.
2. **Days before the ledger start:** once ledger_settings.opening_status is 'confirmed', every day before ledger_settings.start_date is locked.
   - lockStatusOf returns them as not posted, locked: true, beforeStart: true.
   - The message reads: "<what> is dated <day> (<BS>), which is before the ledger start (the opening balances are confirmed); enter it on today's date or ask the admin."
   - The admin day reopen is refused for these days ("before the ledger start ... cannot be reopened"). The Post a day list starts at the start date, so it never offers one.
   - The same guard covers every route listed in 3d, including POST /opening-bills: once the opening balances are confirmed, an opening bill dated before the start is refused.
   - The start date itself is not locked by this rule.
   - Before confirmation nothing changes: pre-start documents are still accepted.

### Files
- api-server:
  - src/routes/receivables.ts;
  - src/lib/periodLock.ts (beforeStart);
  - src/lib/monthClose.ts (reopen refusal);
  - new test src/__tests__/periodLockStart.test.ts;
  - src/__tests__/glPosting3c.test.ts: the "existing row keeps its method" expense moved from 2026-12-10 to 2026-12-18, because a pre-start date is now locked after confirmation.
- Docs: docs/CHANGELOG.md.

### Tables and migration
None.

### Tests
- Run on the dev machine:
  - `pnpm test`: 42 files, 386 tests pass;
  - typecheck clean for api-server, lhc-cafe and the libs;
  - both artifacts build.
- New, periodLockStart (6):
  - before confirmation, a November opening bill is accepted;
  - after confirmation, a purchase bill, an opening bill, a receipt, an expense and a drawer movement dated in November are refused with the before-start message;
  - the start date is not locked;
  - the admin cannot reopen a November day;
  - an item-wise note dated on a locked day is refused, and one dated today is accepted.
- Not run: the screens in a browser; anything against production.

## 2026-11-27 (n): Step 4 plan (reports from the ledger)
- Wrote docs/specs/step4-reports.md, a plan only; nothing is built.
- It covers:
  - Day Book, General Ledger with drill-down, Cash and Bank Books, Trial Balance (as at and for a period);
  - Profit and Loss, Balance Sheet, customer and supplier statements from the journal, and the month-against-month comparison;
  - admin and accountant only, read-only, Excel and PDF with BS dates and lakh grouping, performance for a year of data;
  - 15 questions for the accountant, each with a recommended answer;
  - build parts 4a, 4b and 4c with their tests.
- Proposed migration 016_report_indexes.sql (indexes only) for 4a; not written yet.
- Open: the "Aegis-style" comparison format is not described anywhere; the accountant is asked for a sample (question 9.8).

## 2026-11-27 (o): Ledger part 3e, stock adjustments post to 5150

### Summary
- **What counts as an adjustment:** a stock change made by hand is now marked on the Stock Log (inventory_logs.kind = 'adjustment'), with the ingredient's cost per unit at that moment (inventory_logs.unit_cost). The four places:
  - POST /inventory/:id/adjust by the admin;
  - the admin's approval of an adjustment request (POST /inventory/requests/:id/approve);
  - the admin's direct stock edit in PATCH /inventory/:id;
  - the "Initial stock" log when an ingredient is created with stock above 0.
- **Every other log stays kind null:** orders, purchases, debit notes, waste, cancels and an ingredient created at 0. Their own documents post them.
- **Posting:** one entry per adjustment, source_type 'stock_adjustment', source_id = the log id, voucher type SA, dated on the log's Nepal day.
  - An increase is Dr 1400 (kitchen) or 1410 (drink), by the ingredient's department, Cr 5150. A decrease is Dr 5150, Cr 1400/1410.
  - The amount is |change| x unit_cost.
- **No cost:** a log with no cost (unit_cost null or 0) is an acknowledge-level problem, "Stock adjustment #<id>: adjustment of <item> (<+/-change unit>) with no cost, not posted."
- **Where it appears:** in the day review, the totals, the unposted-sources scan (a late log is added on the next posted day) and the late-change check.
  - A Stock Log row never changes once written, so a posted adjustment is never re-checked, only added.
  - Logs before the ledger start are never posted: the review and the scan start at the start date.
- **Stock check:** 1400/1410 against stock x cost stays information only. Its note now says what is left to explain: cost-per-unit changes since the stock was bought, sales or waste with no cost, adjustments with no cost, and days not posted yet.
- **Step 4 plan:** stock_adjustment added to the drill-down list (Inventory > Stock Log) and SA to the Day Book voucher types. The report indexes planned as migration 016 are now 017_report_indexes.sql.

### Files
- New: db/migrations/016_stock_adjustments.sql; api-server src/__tests__/stockAdjustments.test.ts.
- Changed:
  - lib/db: src/schema/inventory.ts (kind, unitCost);
  - api-server: src/routes/inventory.ts (the four hand changes); src/lib/postingRules.ts (stockAdjustmentEntry, STOCK_ADJUSTMENT); src/lib/glPosting.ts (adjustment sources in the review, the scan and the totals; the posted ones skipped in the late check; the stock note);
  - Docs: CLAUDE.md, docs/HANDOFF.md, docs/specs/step3-ledger.md (section 18), docs/specs/step4-reports.md (drill-down, SA, 017).

### Tables
- inventory_logs: + kind (text, null or 'adjustment', with a check); + unit_cost (numeric(12,4)); a partial index on created_at where kind = 'adjustment'.
- No existing row changed: older logs stay kind null and never post.

### Migration
- db/migrations/016_stock_adjustments.sql. Run on the server by the owner (recorded 2026-11-28). Idempotent (tested twice on PGlite). Run it after a backup and before deploy.sh: the new code writes the new columns, so the API must not be deployed before it.

### Decisions
- The direct edit snapshots the cost after the same request's change, so an edit that sets both the stock and a new cost values the change at the new cost.
- An adjustment that rounds to under Rs 0.01 posts nothing and raises nothing.
- An ingredient with no department recorded is treated as kitchen (1400).
- The hand changes are dated now, so they never meet the day lock. Only a closed month could lock today, and that cannot happen while the month is running.

### Tests
- Run on the dev machine:
  - `pnpm test`: 43 files, 398 tests pass;
  - typecheck clean for api-server, lhc-cafe and the libs;
  - both artifacts build.
- New, stockAdjustments (12), through the real routes on 16 Dec 2026:
  - the Stock Log kinds and costs;
  - a new ingredient with starting stock (Dr 1400 200 / Cr 5150);
  - an increase on a drink (Dr 1410 500);
  - a decrease (Dr 5150 40);
  - a head chef's request approved by the admin (Dr 5150 20);
  - a direct edit (Dr 1400 40);
  - an ingredient with no cost (the ack with "+3 kg");
  - a pre-start log never in the review or the journal;
  - the day balances with 5150 at Dr 60 / Cr 740;
  - posting gives five SA entries, and nothing again the next day;
  - the rule's zero-cost and rounding cases;
  - migration 016 runs twice.
- Not run: the screens in a browser; anything against production.

## 2026-11-28: Migration 016 recorded as run
- The owner ran db/migrations/016_stock_adjustments.sql on the server. Recorded in CLAUDE.md, docs/HANDOFF.md and the 3e entry above. Docs only; no code, no SQL, nothing to deploy.

## 2026-11-28: Reports part 4a, the books from the ledger

### Summary
- **New Reports page** (/reports, sidebar "Reports", admin and accountant only), with four tabs. Each reads the journal only and is a GET.
  - **Day Book:** every voucher by day with its lines, day totals and the total for the whole filter. Filters: voucher type (SJ ... SA, JV, OPEN), kind (posted, correction, late, reversal, manual, opening), account, customer or supplier, and text in the narration, reference or voucher number. 200 vouchers a page.
  - **General Ledger:** one account, with the opening balance, each line (date in BS and AD, voucher, the other side of the entry, narration, party, memo), the running balance with Dr/Cr, the period totals and the closing. 500 lines a page; the running balance is computed over the whole period, so a page never changes it.
    - 1300 and 2100 take a customer or supplier; without one, a list of every party's opening, debit, credit and closing.
    - A header account shows a summary of its children.
  - **Cash and Bank Books:** 1100, 1200 and 1210 in book form: receipts, payments, the balance, a closing line per day, and a reference column for the banks. The Cash Book shows the drawer's counted cash on closed days beside the closing.
  - **Trial Balance:** for the period (six columns: opening, period and closing, Dr and Cr, grouped by type with subtotals) or as at a date. Accounts with nothing in them are hidden by default.
- **Periods** in BS: a BS month, a fiscal year (Shrawan 1 to the end of Ashadh; 2083/84 starts at the ledger start), one day, or from-to. Every report shows its period in BS and AD, "Posted up to <day>", and "<n> day(s) in this period are not posted yet; their figures are not included." A period before the ledger start says so.
- **Amounts** are in lakh grouping (1,23,45,678.50), with negatives in brackets.
- **Drill-down:**
  - Any voucher number opens its entry: lines with names, what it reverses or what reversed it, and the other entries for the same document.
  - The entry shows its source document read-only (fields and items) with an "Open in <page>" button. Only the purchase bill opens the exact document on its page (/suppliers?bill=); the other pages have no deep links yet, so the button opens the page.
  - Consumption entries open the new Consumption view (every consumption entry of the day, with lines and memos). It is also reachable as /reports?consumption=<day>.
  - Every source_type is covered, stock_adjustment included.
- Chart of Accounts > Trial balance now points to the Reports page.

### Endpoints (all GET, admin and accountant; 403 for everyone else)
- /reports/meta;
- /reports/day-book;
- /reports/ledger/:code;
- /reports/book/:code (1100, 1200, 1210);
- /reports/trial-balance (?to= as at; ?month, ?fy, ?day or ?from&to for the period);
- /reports/entries/:id;
- /reports/source/:type/:id;
- /reports/consumption/:day;
- /reports/parties.

### Files
- New:
  - api-server: src/lib/reports/periods.ts, src/lib/reports/books.ts, src/lib/reports/drilldown.ts, src/routes/reports.ts; src/__tests__/reports4a.test.ts, src/__tests__/reportsPerf.test.ts;
  - lhc-cafe: src/pages/reports.tsx, src/components/reports/common.tsx;
  - db/migrations/017_report_indexes.sql.
- Changed: api-server src/routes/index.ts; lhc-cafe src/App.tsx, src/components/layout/Sidebar.tsx, src/pages/chart-of-accounts.tsx; CLAUDE.md, docs/HANDOFF.md, docs/specs/step4-reports.md (section 12).

### Tables and migration
- No table or column changes.
- db/migrations/017_report_indexes.sql, indexes only:
  - journal_lines(account_code, entry_id);
  - journal_lines(customer_id) and journal_lines(supplier_id), each where not null;
  - journal_entries(voucher_type, entry_date).
- Run on the server by the owner (recorded 2026-11-28). Idempotent (tested twice). The reports work without it, only slower on a large journal, but run it before deploying as usual.

### Decisions
- The Day Book's "correction" and "late" kinds are posted entries whose narration says "(corrected: ...)" or "(late: ...)", as glPosting writes them.
- The source document is shown inside Reports instead of adding deep links to eight pages. It reads that document's own table for its fields; every amount in the reports still comes from the journal.
- The Trial Balance "as at" on the Reports page takes the end date of a one-day or from-to period, otherwise today.

### Tests
- Run on the dev machine:
  - `pnpm test`: 45 files, 431 tests pass;
  - typecheck clean for api-server, lhc-cafe and the libs;
  - both artifacts build.
- New, reports4a (20), on the step 3c worked days plus a credit customer:
  - BS periods: Poush 2083, FY 2083/84 from the ledger start, FY 2084/85 from Shrawan 1 to the end of Ashadh, a day, a bad range;
  - "Posted up to" on every report, and the warning (3 unposted days of Poush to the 20th; none for a posted day; before the start);
  - Day Book totals equal the Trial Balance movement; each voucher-type filter returns only its type and they add up to all; the kind, account, customer and text filters;
  - General Ledger: opening + movement = closing for every account with entries, on both normal sides; the closing equals the Trial Balance; the other side; page 2 changes no total;
  - the 1300 and 2100 party lists add up to the account, and one party's ledger equals its line (Asha 500 - 300 = 200); a header summary; an unknown account gives 404;
  - Cash Book: the closing equals 1100, and the 16th and 17th equal the counts (1,730 and 1,765); Bank Books equal 1200 and 1210; 1300 is refused as a book;
  - Trial Balance: opening + movement = closing per account, and all six columns and the subtotals balance; the period closing equals the as-at balance; hide-zero;
  - drill-down: every source_type in the posting code has a link; every entry opens, and a source document opens for every source type in the journal; the purchase bill opens its own bill; the Consumption view;
  - staff and supervisor get 403 on every route;
  - reports never write: every table's row count is unchanged after calling every endpoint;
  - migration 017 runs twice.
- New, reportsPerf (13): a generated year (50,000 entries, 200,000 lines, 50 customers, 20 suppliers) on PGlite.
  - Every endpoint answered in under 0.5 seconds; the limit is 5 seconds.
  - The year's Day Book total equals the Trial Balance movement.
- Not run: the screens in a browser; anything against production.

## 2026-11-28 (b): Migration 017 recorded as run
- The owner ran db/migrations/017_report_indexes.sql on the server. Recorded in CLAUDE.md, docs/HANDOFF.md and the 4a entry above. Docs only; no code, no SQL, nothing to deploy.

## 2026-11-28 (c): Reports part 4b, the statements

### Summary
Four new tabs on the Reports page (admin and accountant). Each reads the journal only, is a GET, and shows "Posted up to" with the unposted-days warning.
- **Profit and Loss** (GET /reports/profit-loss?(day|month|fy|from&to)&compare=prev|none). The layout is the one in CLAUDE.md "Step 4 decisions":
  - Revenue (4000, 4010, 4020, 4100), Gross sales, Less: Discounts 4950, Less: Sales returns 4900, Net sales.
  - Cost of sales (5000, 5010, 5200, 5100, 5150, and 5300 as "Other direct costs"), Gross profit with GP %.
  - Operating expenses (6000 to 6800, 7000, 7050 net as "Cash short/(over)", 7100, and 7110 only while active), Operating profit.
  - Other income 4200, Net profit.
  - **Columns** (config in lib/reportLayout.ts): this period, % of net sales, previous period, %, change Rs, change %, fiscal year to date, %.
  - **Last year:** "same period last year" and "last year to date" appear only when that period has ledger data (from Poush 2084); until then the reason is shown.
  - **Key ratios:** gross profit %, food cost % (5000/4000), beverage cost % (5010/4010), salaries % (6000), prime cost % ((cost of sales + 6000) / net sales).
  - **Check:** the net profit is checked against the Trial Balance's income less expenses (a red line if they differ).
- **The highlight rule:** a change is coloured only when above 20% AND above Rs 1,000. Green when it helps profit (income up, costs down), red when it hurts.
  - Both numbers are settings in report_settings (migration 018). The admin changes them on the Compare tab (PATCH /gl/report-settings, admin only), so every /reports route stays a GET.
- **Balance Sheet** (GET /reports/balance-sheet?at&compare=prev|none). The layout is 4.6:
  - customers who owe under assets, suppliers with a debit balance on 2100 as "Advances to suppliers" under assets;
  - suppliers we owe under liabilities; 2360 plus customers with a credit balance on 1300 as "Customer advances" under liabilities;
  - 1600 at cost with "No depreciation charged";
  - equity: 3000, Less: Drawings 3100, 3050 on its own line, Retained earnings (3200 plus the profit of every earlier fiscal year), Profit for the current fiscal year to date. The profit is split at Shrawan 1.
  - **Columns:** at the date, at last month end, change, and the fiscal year start (the opening entry alone in the ledger's first year).
  - A red line appears if total assets differ from total liabilities and equity.
- **Unplaced accounts:** an active account the layout does not place shows under "Other (not yet placed)" in the P&L, or in its Balance Sheet section, so the totals still agree.
- **Compare** (GET /reports/compare?period=month&at=2083/09, or period=fy&at=2083/84): the P&L with the previous period beside the Balance Sheet at the period's end.
- **Statements:**
  - **Customer** (GET /reports/customers/:id/statement): 1300 for one customer. Opening, then each invoice, credit note, cancelled invoice, re-issue, receipt and correction with a running balance, the closing ("owes us" or "paid in advance"), and the phone and credit days.
  - **Supplier** (GET /reports/suppliers/:id/statement): 2100 for one supplier. Bills, opening bills, payments (advances included) and debit notes; the closing is "we owe" or "advance paid"; with the PAN.
  - **Agreement:** each says whether its closing agrees with the Receivables or Suppliers screen balance at the last posted day.
  - **Summaries:** GET /reports/customers and /reports/suppliers show each party's opening, debits, credits and closing, with a total that is checked against 1300 or 2100.

### Files
- New:
  - api-server: src/lib/reportLayout.ts, src/lib/reports/statements.ts; src/__tests__/reports4b.test.ts, src/__tests__/statements4b.test.ts;
  - lhc-cafe: src/components/reports/statements.tsx;
  - db/migrations/018_report_settings.sql.
- Changed:
  - lib/db: src/schema/ledger.ts (reportSettingsTable);
  - api-server: src/lib/reports/periods.ts (period kinds; previous, last-year and year-to-date periods; fyStartOf), src/lib/glPosting.ts (receivablesAsOf and payablesAsOf exported), src/routes/reports.ts, src/routes/gl.ts (PATCH /gl/report-settings);
  - lhc-cafe: src/pages/reports.tsx;
  - Docs: CLAUDE.md, docs/HANDOFF.md, docs/specs/step4-reports.md (section 13).

### Tables and migration
- New: report_settings (one row: highlight_pct 20, highlight_min 1000, updated_by, updated_at).
- db/migrations/018_report_settings.sql. Run on the server by the owner (recorded 2026-11-28). Idempotent (tested twice). Without it the reports use 20% and Rs 1,000, but saving the setting fails, so run it before deploy.sh as usual.

### Decisions
- **Previous period:** the month before, the fiscal year before, the day before, or the same number of days just before a custom range.
- **Same period last year:** the same BS month or fiscal year, or the same BS days one year earlier. It is shown only when it starts on or after the ledger start.
- **Fiscal year to date:** from Shrawan 1, or from the ledger start in 2083/84.
- **The Balance Sheet on the screen** is drawn at the end of the period chosen on the page (never after today). Its date can be changed.
- **Colours:** the P&L's changes are coloured good or bad; the Balance Sheet's change column is shown without colour.

### Tests
- Run on the dev machine:
  - `pnpm test`: 47 files, 464 tests pass;
  - typecheck clean for api-server, lhc-cafe and the libs;
  - both artifacts build.
- New, reports4b (24): a worked ledger from journal entries with known numbers.
  - **Poush 2083 P&L line by line:**
    - gross sales 83,000, net sales 80,000;
    - cost of sales 23,200, gross profit 56,800 (71%);
    - operating expenses 22,250, operating profit 34,550, other income 700, net profit 35,250;
    - 4000 at 56.25% of net sales;
    - food cost 33.33%, beverage 30%, salaries 15%, prime cost 44%;
    - 7110 hidden while inactive;
    - the last-year column empty with its reason.
  - **Net profit against the Trial Balance:** equal for a day, a month, FY 2083/84 and a custom range. FY 2083/84 is 39,350.
  - **Comparison, Magh against Poush:**
    - food -15,000 (-33.33%), electricity +1,500 (+100%) and course fees -10,000 are highlighted as bad;
    - cash short +200 (+200%) is not highlighted, being under Rs 1,000;
    - salaries +4.17% is not highlighted;
    - year to date 38,450;
    - the last-year columns appear for Poush 2084 with Poush 2083's 35,250;
    - compare=none drops the columns;
    - the accountant cannot change the rule; the admin's change takes effect.
  - **Balance Sheet:**
    - balances at the ledger start (150,000), mid-month line by line (cash 43,500, receivables 4,000, supplier advance 2,500, payables 40,000, customer advance 1,500, drawings 3,000 deducted, opening balance equity 1,000, profit 35,250, total 2,24,750), at the month end, and after the Falgun reversal and repost;
    - profit split at Shrawan 1 (retained 39,350 and current 9,000 in Shrawan 2084);
    - the compare columns, including the opening as the fiscal-year start;
    - unplaced 1700 and 6900 under "Other (not yet placed)", still balancing.
  - **Other:** the side-by-side view; migration 018 runs twice and keeps one row.
- New, statements4b (9): the step 3c worked days plus two customers, posted through the real routes.
  - Asha's statement: invoice 500, receipt 300, closing 200, agrees with Receivables; credit days 15.
  - Bikash's statement: -400 paid in advance, agrees.
  - The customer summary equals 1300 (-200).
  - Valley Traders: bill, payment and debit note, -600 advance paid, agrees with the supplier ledger. The supplier summary equals 2100.
  - The Balance Sheet on posted data: supplier advance 600, customer advance 400, drawings 100, balanced.
  - Staff and supervisor get 403 on every new route; no route writes (all row counts unchanged).
- Not run: the screens in a browser; anything against production.

## 2026-11-28 (d): Migration 018 recorded as run
- The owner ran db/migrations/018_report_settings.sql on the server. Recorded in CLAUDE.md, docs/HANDOFF.md and the 4b entry above. Docs only; no code, no SQL, nothing to deploy.

## 2026-11-28 (e): Reports part 4c, Excel and PDF exports, and three 4b fixes

### Summary
- **The plan first:** docs/specs/step4c-exports.md, approved by the owner with the answers in its section 10 (recorded in CLAUDE.md "Step 4 decisions").
- **Part A, the 4b fixes:**
  1. **changeOf:** from a previous figure of 0, changePct stays null and the row is highlighted when |change| is above highlight_min, toned by direction.
  2. **The key ratios table:** now has a header row with the P&L's column and period labels (available columns only).
  3. **PATCH /gl/report-settings:** takes highlightPct 0 to 1,000 and highlightMin 0 to 1,00,00,00,000 only. Anything else, a non-number included, gets 400 with "The highlight percentage must be between 0 and 1,000." or "The highlight amount must be between 0 and 1,00,00,00,000."
- **Part B, the exports:** every report downloads as Excel (.xlsx) and PDF:
  - Day Book, General Ledger, Cash Book, Bank Books, Trial Balance (period and as at);
  - Profit and Loss, Balance Sheet, Compare;
  - customer and supplier statements, and the all-customers and all-suppliers summaries.
- **The route:** GET /reports/export/:report?format=xlsx|pdf&<the same query as the screen>. It is GET only, for the admin and the accountant (403 for others); nothing is written and no audit row is made.
  - The adapters (lib/reports/exportDocs.ts) call the same lib/reports functions as the screen and only reshape their JSON.
  - The builders are in lib/reportExport.ts: Excel through exceljs's streaming writer, PDF through pdfmake. The formatting helpers are in lib/reportFormat.ts.
- **Every file:**
  - **Header block:** Legendary House Cafe & Barista Coffee School; Sulimha Durbar, Patan · PAN 194139113; the report name; the period in BS with the AD dates; "Posted up to <BS date (AD date)>"; the unposted-days warning as on the screen; any party details; "Generated <date time> (Nepal time) by <user>".
  - **PDF footer:** "<report> · Page x of y".
- **Excel:**
  - **Values:** money as real numbers rounded to the paisa, in `#,##0.00;(#,##0.00);"-"` (books show 0.00); percentages as real percentages (`0.0%`); a date column split into the BS date (text) and the AD date (a real date).
  - **Layout:** headings, subtotals and totals bold, with a border over totals; the column-heading row frozen; widths set per column; one sheet per report (Compare has "Profit and Loss" and "Balance Sheet").
  - **Highlights:** a highlighted change is filled light green or light red, with the rule text under the table.
  - **No formulas:** totals are the values the server computed and checked.
  - **Large files:** the Day Book, ledgers, books and statements are written page by page, row by row, so a full year never sits in memory.
- **PDF:**
  - **Orientation:** A4 landscape for the Day Book, General Ledger, books, the period Trial Balance, Compare, and a P&L with comparison columns; portrait for the rest.
  - **Layout:** the column headings repeat on every page; highlighted changes keep their fill; statements end with "Prepared by / Checked by".
  - **Names:** a name the standard font cannot draw shows as "(name in Excel) customer #<id>".
  - **Size limit:** above 5,000 vouchers (Day Book) or lines (ledgers, books, statements) the PDF is refused with "Too many lines for a PDF: use Excel, or narrow the period."
- **File names:** LHC_<Report>_<period>, safe characters only, e.g. LHC_ProfitLoss_2083-09.xlsx, LHC_BalanceSheet_2083-09-30.pdf, LHC_Statement-Asha_2083-09.pdf. A name with no safe letters falls back to Customer-<id> or Supplier-<id>.
- **Screen:** Excel and PDF buttons on every tab and on an open statement, using the tab's current period and filters. Both are disabled while a file is prepared, and the server's refusal shows beside them.

### Files
- New:
  - api-server: src/lib/reportFormat.ts, src/lib/reportExport.ts, src/lib/reports/exportDocs.ts; src/__tests__/reportFormat.test.ts, src/__tests__/exports4c.test.ts;
  - docs/specs/step4c-exports.md.
- Changed:
  - api-server: package.json (exceljs 4.4.0, pdfmake 0.2.20, @types/pdfmake 0.2.11), build.mjs (exceljs, pdfmake and pdfkit kept external, because pdfkit reads its font files from disk), src/lib/reportLayout.ts (fix A1), src/routes/gl.ts (fix A3), src/routes/reports.ts (the export route), src/__tests__/reports4b.test.ts (fix tests);
  - lhc-cafe: src/lib/expenseApi.ts (apiDownload), src/components/reports/common.tsx (DownloadButtons), src/components/reports/statements.tsx (fix A2, the buttons), src/pages/reports.tsx (the buttons);
  - pnpm-lock.yaml; CLAUDE.md; docs/HANDOFF.md; docs/specs/step4-reports.md (section 14).

### Tables and migration
None.

### Decisions
- **Where:** exports are built on the server, not in the browser as step4-reports.md sections 5 and 8 first said. The request needs export routes with 403 tests, built from the server's report functions. So no test runner was added to lhc-cafe.
- **Libraries:** exceljs instead of SheetJS (whose free edition cannot write styles, fills or frozen rows); pdfmake for the PDF.
- **Two formatters:** the screen keeps its own (Intl en-IN); the tests pin the same strings.

### Tests
- Run on the dev machine:
  - `pnpm test`: 49 files, 484 tests pass;
  - typecheck clean for api-server, lhc-cafe and the libs;
  - both artifacts build;
  - the built server loads exceljs and pdfmake from node_modules and renders a PDF.
- New and changed:
  - **reports4b (+2, part A):**
    - changeOf from 0: 1,500 highlighted good or bad by direction, a fall of 1,500 bad, 800 not highlighted, 0 to 0 not;
    - the settings: -1, 1,001, "abc", "" and nulls refused with the messages; 0, 1,000, 1,000,000,000 and "25" accepted.
  - **reportFormat (8):**
    - 12,34,567.00; 99,99,999.99; 12,34,56,789.50; (1,250.00); "-" and 0.00 for zero;
    - 0.005 to 0.01 and -0.005 to (0.01); 1.005 to 1.01; 99,999.995 to 1,00,000.00;
    - one-decimal percentages;
    - BS with AD at the Poush start and end and at the fiscal-year end;
    - Nepal time;
    - safe file names (spaces, "Ram & Sita", accents, Devanagari to Customer-12, path characters, quotes).
  - **exports4c (10):**
    - **Excel P&L (Magh against Poush):** every money cell equals the JSON and is numeric; % cells are the JSON / 100; totals bold; the heading row frozen; food's change filled red; the rule text below.
    - **Excel Balance Sheet:** every cell equals the JSON.
    - **Compare:** two sheets.
    - **A customer statement PDF:** %PDF to %%EOF, with the header block, "Generated", "Page 1 of N" and "Prepared by".
    - **A Devanagari name:** the file is LHC_Statement-Customer-<id>; Excel keeps the name; the PDF shows "(name in Excel) customer #<id>".
    - **Every other PDF:** the P&L, Balance Sheet, Trial Balance, ledger, bank book and Day Book are produced.
    - **Size limit:** 5,001 vouchers make the PDF refused with the exact message, and the ledger too; the Excel of the same month has all 5,001 vouchers and 10,002 lines.
    - **Access:** 403 for staff and supervisor on all 12 routes in both formats; bad requests get 400 or 404.
    - **No writes:** every table's row count is unchanged after all 24 downloads.
- Not run: opening the files in Excel and a PDF viewer (by hand, see HANDOFF item 35); anything against production.

## 2026-11-28 (f): Reports 4c-fix, the PDF limit in rows drawn, and a failed Excel stream

### Summary
1. **The PDF limit counts the rows a PDF draws, not vouchers.**
   - ReportDoc has pdfRows:
     - the Day Book: every journal line, a heading and a total per day, and the grand total;
     - the General Ledger and the books: their lines, the opening, the day rows and the total;
     - the others: the rows of their sections.
   - PDF_LIMIT is now 3,000. Above it the route answers 400 "Too many lines for a PDF: use Excel, or narrow the period." with count and limit in the JSON. Excel stays unlimited.
   - Why rows: pdfmake lays the PDF out on the server's main thread, so the cost of a PDF follows the rows it draws. Under the old rule a Day Book of 5,000 vouchers (15,000 or more rows) could hold up every other request while it was built.
2. **A failed Excel download no longer looks finished.** In GET /reports/export/:report the Excel write goes through a PassThrough inside try/catch.
   - An error after the download started is logged ("Excel export failed") and the connection is cut with res.destroy(err), so the browser reports a failed download.
   - An error before any byte was sent answers 500 with "The Excel file could not be built. Please try again.".

### Files
- api-server:
  - src/lib/reportExport.ts (PDF_LIMIT 3000);
  - src/lib/reports/exportDocs.ts (count becomes pdfRows);
  - src/lib/reports/books.ts (the Day Book's lineCount and dayCount, the ledger's and books' dayCount);
  - src/routes/reports.ts (the pdfRows check, the guarded Excel stream);
  - src/__tests__/exports4c.test.ts (the size tests), src/__tests__/exportAbort.test.ts (new).
- Docs: docs/specs/step4c-exports.md, CLAUDE.md (Step 4 decisions), docs/HANDOFF.md.

### Tables and migration
None.

### Tests
- Run on the dev machine:
  - `pnpm test`: 50 files, 488 tests pass;
  - typecheck clean for api-server, lhc-cafe and the libs;
  - both artifacts build.
- **exports4c, size tests** (the old 5,000-voucher test replaced):
  - a Day Book of 1,200 vouchers (3,600 lines over 12 days, 3,625 rows) is refused as a PDF with count 3,625 and limit 3,000; its Excel has all 1,200 vouchers and 3,600 lines; the 1,100 ledger of that month (1,202 rows) still builds as a PDF;
  - a Day Book of 900 vouchers (2,721 rows) builds as a PDF in under 15 seconds. The test logs the time: 1,306 ms on the dev machine.
- **exportAbort (3, new):**
  - the Cash Book of 600 lines (two pages) downloads complete;
  - with the books function made to throw on page 2, the response is aborted, not a complete 200 file (logged as {"kind":"aborted"});
  - the server keeps serving afterwards.
- Not run: the screens in a browser; anything against production.

## 2026-11-28 (g): Part 3f, hotel guests, the stay folio and the stay history

### Summary
- **The plan:** docs/specs/stays-guests-3f.md, approved by the owner with questions 1 to 6 as recommended and four added points (section 12).
- **Hotel guests apart from loyalty members** (one customer table; loyalty_customers.kind):
  - **Check-in** (POST /stays) needs only the name; phone and email are optional.
    - A phone that matches a customer uses that customer: a member stays a member, and an archived guest is brought back (history 'guest_unarchived'), with no duplicate.
    - No phone always makes a new hotel guest; never matched by name.
    - A guest's email is not checked against members.
  - **Lists:** GET /loyalty/customers (Loyalty, the POS, Order Log) lists members only, never archived and never Sulimha Durbar. The admin's ?scope=all lists everyone.
    - The public QR page looks up and signs up members only.
    - A QR sign-up with a guest's phone promotes the guest (promoted_by 'QR sign-up', promoted_at) and returns only id, name, phone, points and loop.
  - **Promotion:**
    - POST /stays/guests/:customerId/promote (admin, supervisor, reception) and POST /loyalty/customers/:id/promote (admin, supervisor).
    - It needs a phone and an email (the email unique among members). The stays, invoices and points stay.
  - **Archive instead of delete:** POST /loyalty/customers/:id/archive and /unarchive (admin, supervisor). DELETE /loyalty/customers/:id now archives under the same rule; nothing is physically deleted.
    - Refused for anyone billed (an order, a receipt, a credit note or a journal line) with the reason, and for Sulimha Durbar.
- **Points** (owner, 2026-11-28; replaces "no loyalty points on stay bills"):
  - **Who earns:** a guest earns on the extras they pay for (as the money is paid); nothing on an included breakfast; Sulimha Durbar never earns.
  - **What was found:** before this, no stay bill earned points, Sulimha included, but the payment step added to Sulimha's visit count (total_orders) for every breakfast bill. That has stopped too.
  - **Not retroactive.**
- **The Stays page:**
  - check-in with "Phone (optional)";
  - a new Guests tab: search by name, phone or room; one row per stay with the room, dates, adults and children and status; Folio; Make member; Archive (or "billed: cannot archive" with the reason); Bring back.
- **The folio is a page** (/stays/:id):
  - **The stay:** the guest (hotel guest or loyalty member), room, dates, adults and children, notes.
  - **The bills:** every bill with who added it and when and who settled it ("not recorded" for older bills), and the totals by money role.
  - **The history**, Take payment, and Print bill.
  - **Print bill** (POST /stays/:id/bill) prints the guest's extras bill for that stay only: the invoices charged to the guest, with the invoice numbers, items, total, credited, paid and still to pay. It never includes the breakfast billed to Sulimha. It uses the receipts' style under "Legendary House Cafe & Barista Coffee School, Sulimha Durbar, Patan, PAN/VAT No: 194139113".
  - **Reception** may print it for any stay (with amounts) and sees no other amounts.
- **The stay history** (stay_events, insert-only by a database trigger), with GET /stays/:id/history and in the folio:
  - **Who reads it:** the admin, accountant, reception and supervisors; others get 403.
  - **The events:** opened, edited (field, old value, new value), closed (reason, and any extras moved to Sulimha), cancelled, order_charged (charge, total, added by, settled by), order_moved_out and order_moved_in (Move to another room, Wrong customer, unpaid extras moved to Sulimha), order_cancelled (Cancel invoice, with the reason), order_credited (an item-wise credit note and its void), bill_printed, guest_unarchived.
  - **Same transaction:** every row is written in the same transaction as the change it records.
- **orders.paid_by:** who settled the bill, from now on.
- **"Hotel guest" labels:** on Receivables (list, receipt picker, customer) and on the Reports statements and the customer summary. No figure changes.
- **Fixed on the way:** Receivables' customer search would have failed on a guest with no phone; the Loyalty, Order Log and POS searches are guarded the same way.

### Files
- New:
  - db/migrations/019_hotel_guests.sql;
  - api-server: src/lib/stayEvents.ts, src/__tests__/guests3f.test.ts;
  - lhc-cafe: src/pages/stay-folio.tsx, src/lib/guestBill.ts;
  - docs/specs/stays-guests-3f.md.
- Changed:
  - lib/db: src/schema/loyalty.ts (kind, archived and promoted columns, phone optional, the member-email index), src/schema/orders.ts (paid_by), src/schema/stays.ts (stayEventsTable);
  - api-server lib: src/lib/stayRules.ts (phone optional), src/lib/receivables.ts (the points rule; kind on balances), src/lib/reports/statements.ts (kind on statements);
  - api-server routes: src/routes/stays.ts, src/routes/loyalty.ts, src/routes/public.ts, src/routes/orders.ts (paid_by, order_charged, no visits for Sulimha or a breakfast), src/routes/receivables.ts (the history in Cancel invoice, credit notes, their void and re-issue);
  - api-server tests: src/__tests__/stays.test.ts (a guest now earns 50 points on Rs 500 of extras);
  - lhc-cafe: src/App.tsx, src/pages/stays.tsx, src/pages/receivables.tsx, src/components/reports/statements.tsx, src/pages/loyalty.tsx, src/pages/order-log.tsx, src/pages/pos.tsx;
  - CLAUDE.md, docs/HANDOFF.md.

### Tables
- loyalty_customers:
  - + kind ('member' / 'hotel_guest'), + archived, archived_by, archived_at, promoted_by, promoted_at;
  - phone now optional (still unique when present);
  - the table-wide email unique rule is replaced by loyalty_customers_member_email_idx (members only).
- orders: + paid_by.
- New: stay_events, with an insert-only trigger.
- **Existing data:**
  - customers who only ever stayed (a stay, no points or point or redemption logs, no orders outside stays, not Sulimha, never promoted) become 'hotel_guest';
  - every stay gets a backfilled 'opened' row, and 'closed' or 'cancelled' where it ended.
  - No journal, receivable or posted row changes.

### Migration
- db/migrations/019_hotel_guests.sql. Run on the server by the owner (recorded 2026-11-28). Idempotent (run twice in the tests).
- The owner's read-only check output did not reach me with the approval. The migration does not need the email constraint's name (it finds the unique rule on email by its definition), but please run the read-only check of plan section 4.2 before it, to see who becomes a hotel guest.

### Tests
- Run on the dev machine:
  - `pnpm test`: 51 files, 515 tests pass;
  - typecheck clean for api-server, lhc-cafe and the libs;
  - both artifacts build.
- New, guests3f (27):
  - **Check-in:** a name only (a hotel guest, no phone, an 'opened' row with room, adults and children); a member's phone (that member, still a member); two phone-less "Sita Rai" are two guests; a guest may share a member's email; a short phone is refused.
  - **Lists:** Loyalty lists no guests and not Sulimha; the admin's scope=all lists them.
  - **Points:**
    - an extra paid by receipt earns 50 on Rs 500, and paid_by is recorded;
    - a breakfast earns nothing, and Sulimha's points, visits and point logs stay unchanged;
    - an unpaid extra moved to Sulimha at check-out earns nothing;
    - the points stay on promotion.
  - **Promotion:**
    - refused without a phone, without an email, or with a member's email;
    - staff refused; reception refused on the loyalty route (its login is kept to /stays);
    - then a member with the stay kept, in the Loyalty list;
    - a QR sign-up promotes with promoted_by 'QR sign-up' and returns no stay.
  - **Archive:**
    - an unbilled guest is archived and hidden (reception refused; the customer count unchanged);
    - a billed guest is refused, through DELETE too, and the Guests view gives the reason;
    - checking in with an archived guest's phone brings them back with no duplicate and a 'guest_unarchived' row.
  - **History:**
    - an edit writes adults 2 to 3, check-out 2026-11-28 to 2026-11-29 and notes empty to "late arrival", and nothing for the unchanged children;
    - Cancel invoice writes order_cancelled; the credit note and its void write order_credited twice;
    - a move writes order_moved_out and order_moved_in;
    - UPDATE and DELETE on stay_events are refused;
    - the history is readable by the admin, accountant, reception and supervisor; staff gets 403 (and no history on the folio); reception gets the history but no amounts;
    - the folio shows "added by waiter1, settled by staff", and "not recorded" for an old order.
  - **The bill:** reception prints it with amounts and the business header; the extra is on it, the breakfast is not; 'bill_printed' is recorded; staff gets 403.
  - **Same transaction:**
    - a payment whose payment row fails leaves the bill pending and no history row;
    - an edit and a cancel whose history row fails are undone;
    - a refused close writes no 'closed' row.
  - **Nothing posted changes:** promotion, archive and running 019 twice change no order, receipt or journal figure, and a promoted guest stays a member.
  - **Migration 019 on existing data:** stayed-only becomes a guest; points, orders outside stays, Sulimha, promoted and never-stayed customers stay members; opened 5, closed 3, cancelled 1, all backfilled once.
- Not run: the screens in a browser; the public QR page on the cafe Wi-Fi; anything against production.

## 2026-11-28 (h): Migration 019 recorded as run
- The owner ran db/migrations/019_hotel_guests.sql on the server. Recorded in CLAUDE.md, docs/HANDOFF.md and the 3f entry above. Docs only; no code, no SQL, nothing to deploy.

## 2026-11-28 (i): Part 3f-fix

### Summary
1. **A QR sign-up never renames a hotel guest.** routes/public.ts now calls promoteGuest with no name: the name staff entered stays, because it is on the guest's invoices and statements. Only the email is taken (and the phone, which matched).
2. **The Guests view counts bills in one grouped query.** GET /stays/guests used billedCounts once per guest (four queries each). It now uses billedCountsMany (lib/stayEvents.ts): one UNION ALL query grouped by customer over orders, receipts, credit notes and journal lines. The output is the same.
3. **An archived customer's phone on the Loyalty page.** POST /loyalty/customers with the phone of an archived customer answers "This customer is archived. Ask the admin or a supervisor to bring them back."
   - **New list:** GET /loyalty/customers?archived=1 lists archived members, for the admin and supervisors only; anyone else gets the normal list.
   - **Loyalty page:** an "Archived" filter (admin, supervisor) shows them, with "Bring back" (POST /loyalty/customers/:id/unarchive).
   - **The trash button now says what it does:** "Archive customer ... nothing is deleted". A billed customer's refusal shows its reason (since 3f it archives; it never deleted).
4. **Checked: the Receivables pickers.** Record receipt (pages/receivables.tsx) and Wrong customer (components/InvoiceActions.tsx) search GET /accounts/customers, not the loyalty list. That search covers every customer: members, hotel guests, Sulimha Durbar and archived ones. So both still find Sulimha and a hotel guest who owes money, and nothing was broken. The search now also returns each customer's kind and archived flag. Note: that search route is open to any logged-in role (unchanged; it returns names and phones only).

### Files
- api-server:
  - src/routes/public.ts, src/lib/stayEvents.ts (billedCountsMany), src/routes/stays.ts, src/routes/loyalty.ts, src/routes/accounts.ts;
  - src/__tests__/guests3f.test.ts (+4).
- lhc-cafe: src/pages/loyalty.tsx.
- Docs: docs/CHANGELOG.md, docs/HANDOFF.md.

### Tables and migration
None.

### Tests
- Run on the dev machine:
  - `pnpm test`: 51 files, 519 tests pass;
  - typecheck clean for api-server, lhc-cafe and the libs;
  - both artifacts build.
- New in guests3f:
  - **QR sign-up:** typed as "Typed On The Phone", the guest stays "Krishna (desk)", now a member with the email; their invoice and the Receivables customer show the old name.
  - **30 guests:** billedCountsMany equals billedCounts for every one; the route's billed flags match; and the route runs the same number of database queries for 30 guests as for 3 (counted on the PGlite client).
  - **Archived phone:** the refusal message; ?archived=1 for a supervisor but not staff; unarchive refused for staff and allowed for a supervisor; then back in the list.
  - **The pickers' search:** finds Sulimha (with its kind) and a hotel guest.
- Not run: the screens in a browser; the public QR page on the cafe Wi-Fi; anything against production.

## 2026-11-28 (j): Step 5a, VAT and TDS settings and fields (no change while VAT is off)

### Summary
- **The plan:** docs/specs/step5-vat-tds.md. The owner answered its 16 questions (section 11; CLAUDE.md "Step 5 decisions"). Part 5a prepares everything; nothing posts differently.
- **Settings** (Chart of Accounts > settings, admin): "VAT registered from" (today or later only) and the VAT number (LHC's 9-digit PAN).
  - VAT cannot be switched on yet: PATCH /gl/settings answers "VAT cannot be switched on yet: output VAT on sales is built in step 5e...".
  - VAT bills stay refused as before.
- **A latent bug, fixed:** ledger_settings.vat_enabled was added by migration 014 but never put in the Drizzle schema. ledgerSettings() could not read it, and the old "Switch on" link could not save it. It is in the schema now. VAT was off throughout, so nothing was affected.
- **Editable rates** (new Chart of Accounts > Taxes tab, admin and accountant):
  - **VAT:** one row, 13%. Rates can carry effective dates, and the rate in force follows a document's date (lib/taxes.ts vatRateOn).
  - **TDS types**, seeded with the researched (UNVERIFIED) values:
    - service fee, VAT bill 1.5%;
    - service fee, PAN bill 15%;
    - contract 1.5% above NPR 50,000;
    - salary 1%;
    - rent 10%, inactive until the accountant decides (answer 14).
  - New types can be added; every row has a rate, a threshold, the Act section, who it is for, effective dates and an in-use switch.
- **Suppliers:** "VAT registered (issues VAT bills)" and "TDS when paid" (a TDS type in use).
- **Purchase bills:** a bill with VAT is stored as a VAT bill, one without as a PAN bill. A PAN bill with VAT, or a VAT bill without VAT, is refused. The form shows which it is.
- **Expenses:** bill type (none, PAN bill, VAT bill), the VAT inside the amount, and the supplier's PAN. VAT needs a VAT bill; a VAT bill needs its VAT and the PAN; the VAT must be less than the amount. Edits are logged in the expense history.
- **Customers:** an optional PAN (Receivables > customer > PAN > Change; admin and accountant), for Sulimha Durbar's tax invoices once VAT is on.
- **New tables** (used by later parts): tax_payments (5b and 5f); TDS columns on supplier payments and customer receipts (5b, 5c).
- **New accounts:** 1460 TDS receivable (advance tax), active; 2270 Income tax payable, inactive.

### Files
- New:
  - db/migrations/020_vat_tds_ready.sql;
  - api-server: src/lib/taxes.ts, src/__tests__/vatTds5a.test.ts;
  - lhc-cafe: src/components/TaxesTab.tsx;
  - docs/specs/step5-vat-tds.md.
- Changed:
  - lib/db schema: ledger.ts, purchases.ts, expenses.ts, payments.ts, loyalty.ts;
  - api-server: src/lib/ledger.ts, src/lib/purchaseRules.ts, src/lib/purchasePosting.ts, src/routes/gl.ts, src/routes/purchases.ts, src/routes/expenses.ts, src/routes/receivables.ts;
  - lhc-cafe: src/pages/chart-of-accounts.tsx, src/pages/suppliers.tsx, src/pages/purchase-bill.tsx, src/pages/expenses.tsx, src/pages/receivables.tsx;
  - CLAUDE.md, docs/HANDOFF.md.

### Tables
- ledger_settings: + vat_start_date, vat_number (vat_enabled from 014, now in the schema).
- New: tax_rates, tds_types, tax_payments.
- suppliers: + vat_registered, default_tds_type.
- purchase_bills: + bill_type (default 'pan', with a check).
- expenses: + bill_type, vat_amount, supplier_pan, tds_type, tds_rate, tds_amount.
- supplier_payments: + tds_type, tds_rate, tds_amount.
- customer_receipts: + tds_amount, tds_reference.
- loyalty_customers: + pan.
- accounts: + 1460, 2270 (inactive).
- No existing row's values change.

### Migration
- db/migrations/020_vat_tds_ready.sql. Run on the server by the owner (recorded 2026-11-28). Idempotent (run twice in the tests).

### Tests
- Run on the dev machine:
  - `pnpm test`: 52 files, 529 tests pass;
  - typecheck clean for api-server, lhc-cafe and the libs;
  - both artifacts build.
- **No change while VAT is off:** every one of the 519 existing tests passes unchanged, including the 3b and 3c posting tests line by line.
- New, vatTds5a (10):
  - **Migration 020:** the seeds (VAT 13; the five TDS types with rent inactive; 1460 active and 2270 inactive), run twice.
  - **VAT settings:**
    - the accountant is refused (403);
    - a past date and a short VAT number are refused;
    - "194 139 113" is saved as 194139113;
    - switching on is refused;
    - vat-status is still off.
  - **VAT rate:** edited with dates; a bad rate or bad dates refused; a second rate from 2027-07-01; the rate in force on 2027-03-01 is 13 and on 2027-08-01 is 12; staff gets 403.
  - **TDS types:** the PAN-bill rate edited and noted; rent switched on; a new type; duplicate (409) and bad code refused; staff gets 403. Plus the validators alone.
  - **Suppliers:** VAT registered with a TDS type in use; an unknown type refused.
  - **Purchase bills:** a bill with VAT stored as a VAT bill, one without as a PAN bill; a PAN bill with VAT and a VAT bill without VAT refused.
  - **Expenses:**
    - VAT without a VAT bill, a VAT bill without a PAN, and VAT not less than the amount are refused;
    - a VAT bill is saved, and its VAT edit is logged;
    - a plain expense has no type and no VAT.
  - **Customer PAN:** staff refused, a bad PAN refused, saved for Sulimha.
- Not run: the screens in a browser; anything against production.

## 2026-11-28 (k): Migration 020 recorded as run
- The owner ran db/migrations/020_vat_tds_ready.sql on the server. Recorded in CLAUDE.md, docs/HANDOFF.md and the 5a entry above. Docs only; no code, no SQL, nothing to deploy.

## 2026-11-28 (l): Step 5b, TDS payable
Plan: docs/specs/step5-vat-tds.md sections 4a, 5, 6 and 8, the owner's answers in section 11; as built in section 13.

### Delivered
- **TDS base, a setting the accountant must confirm:** ledger_settings.tds_base, 'excl_vat' (default) or 'incl_vat' (Chart of Accounts > Taxes).
  - With excl_vat, TDS = rate x the amount before VAT when the bill is a VAT bill; otherwise rate x the amount.
  - Rounded to the paisa, half away from zero. Net paid = gross - TDS.
- **Confirmed rates:**
  - tax_rates and tds_types get confirmed_by and confirmed_at (empty at first). The admin or accountant presses Confirm on the Taxes tab.
  - Changing a rate, a threshold or a date clears the confirmation.
  - A document using an unconfirmed type is allowed, with the warning "This rate has not been confirmed by the accountant yet." The same warning appears on the save, on the form and on the TDS payable report.
- **TDS on expenses** (routes/expenses.ts, lib/tds.ts): the admin and accountant choose a TDS type; tds_type, tds_rate and tds_amount are stored. Refused without the payee's PAN, and refused for petty cash from the drawer.
  - **Contract type:** applies only when the payment plus the same PAN's payments under the same type in the 10 days before (expenses and supplier payments, active only) is above the threshold. The aggregated figure is returned and shown on saving. Earlier payments below the threshold are not caught up.
  - **Entry:** Dr expense (gross), Cr cash or bank (net), Cr 2250 (TDS, carrying the supplier found by the PAN, memo "type · PAN").
  - **Edits:** a change of the type, amount, VAT, PAN or bill type recomputes the TDS and logs a "TDS" change. After posting, it goes through the usual reverse and repost.
- **TDS on supplier payments** (lib/payables.ts, routes/purchases.ts): only for service suppliers, and the type starts from the supplier's default. Refused for goods suppliers and for cash from the drawer (CV).
  - **The base** leaves out the VAT share of the VAT bills the payment settles, pro rata. An unallocated part (an advance) counts in full.
  - **Entry:** Dr 2100 gross (supplier), Cr bank net, Cr 2250 TDS (supplier). The supplier's balance falls by the gross. Voiding reverses it.
- **Tax payment voucher TX** (routes/taxes.ts): source type tax_payment, with its drill-down link. Admin and accountant only.
  - **Fields:** the BS month, the date, the bank (Nabil or HBL), the e-TDS reference, the amount and notes. The amount defaults to what is still to deposit for that month, is never below zero, and 0 is refused.
  - **Entry:** Dr 2250, Cr bank.
  - **Refused** in a locked day or a closed month. Void with a reason (reverses once posted). The VAT payment kind waits for 5f.
- **Reports > TDS payable** (lib/reports/tdsReport.ts; GET /reports/tds-payable?month=YYYY-MM; Excel and PDF via /reports/export/tds-payable):
  - each payee with PAN, type, gross, rate, TDS, voucher and the unconfirmed marker;
  - totals by type; deposits; what is still to deposit;
  - "due by the 25th of <next BS month>";
  - the check that the posted documents' TDS equals the 2250 credits for the month (tax payments left out);
  - the "Posted up to" line and the unposted warning.
- **Balance Sheet:** 1460 TDS receivable is a current-asset line and 2270 Income tax payable a liability line. A placed account shows only when active or non-zero, so 2270 stays hidden while inactive.
- **Ledger rule widened** (lib/glRules.ts): a supplier may be on 2250 as well as 2100, and a customer on 1460 as well as 1300, so each TDS line carries its payee.
- **Screens:**
  - Expenses: TDS type with gross, TDS and net preview, and TDS and net under the amount in the list;
  - Suppliers > Record payment: the TDS line for service suppliers;
  - Chart of Accounts > Taxes: Confirm buttons and the TDS base;
  - Chart of Accounts > Tax payments: record and void a TDS deposit;
  - Reports > TDS payable, with Excel and PDF.

### Files
- **New:**
  - db/migrations/021_tds_payable.sql;
  - api-server: lib/tds.ts, lib/reports/tdsReport.ts, routes/taxes.ts, __tests__/tds5b.test.ts;
  - lhc-cafe: components/TaxPayments.tsx, components/reports/TdsPayable.tsx.
- **Changed:**
  - lib/db schema/ledger.ts;
  - api-server: lib/postingRules.ts, lib/glPosting.ts, lib/glRules.ts, lib/payableRules.ts, lib/payables.ts, lib/reportLayout.ts, lib/reports/drilldown.ts, lib/reports/exportDocs.ts, routes/expenses.ts, routes/purchases.ts, routes/gl.ts, routes/reports.ts, routes/index.ts;
  - lhc-cafe: pages/expenses.tsx, pages/chart-of-accounts.tsx, pages/reports.tsx, components/SupplierPayables.tsx, components/TaxesTab.tsx.

### Tables
- ledger_settings: + tds_base (default 'excl_vat', check).
- tax_rates and tds_types: + confirmed_by, confirmed_at.
- Indexes: expenses_tds_idx, supplier_payments_tds_idx, tax_payments_month_idx.
- No existing row's values change.

### Migration
- db/migrations/021_tds_payable.sql. Run on the server by the owner (recorded 2026-11-28). Idempotent (run twice in the tests).

### Tests
- Run on the dev machine:
  - `pnpm test`: 53 files, 545 tests pass;
  - typecheck clean for api-server, lhc-cafe and the libs;
  - both artifacts build.
- **No existing test changed.**
- New, tds5b (16):
  - **Rent:** Rs 50,000 at 10% (Dr 6100 50,000, Cr bank 45,000, Cr 2250 5,000, landlord on the line).
  - **Bill types:** a VAT bill uses 1.5% on the amount before VAT (150 on 10,000), and a PAN bill uses 15% (1,500).
  - **Refused:** no PAN; drawer-paid; a goods supplier; a drawer supplier payment.
  - **Contract:** 30,000 gets none, then 25,000 gets 375 (10-day total 55,000).
  - **Confirming:** an unconfirmed warning, and confirming removes it. Changing the rate clears the confirmation.
  - **Supplier payment:** 20,000 with 300 withheld; the balance falls by 20,000; the Payables check agrees.
  - **Late changes:** reverse and repost after posting; a void reverses.
  - **The deposit:** it defaults to the amount still to deposit, clears 2250, and the report totals equal 2250's movement; the export file names.
  - **Refused deposits:** a locked day and a closed month. A void needs a reason.
  - **Statements:** the TB balances, the P&L agrees, and the BS balances.
  - **Access:** staff and supervisor get 403 on every new route.
  - **Rules:** tds_base incl_vat (169.50); the pure rule (rounding, threshold).
  - **Migration:** 021 runs twice.
- Not run: the screens in a browser; anything against production.

### Decisions and open questions
- The TDS base (amount before VAT) is Claude's reading and **must be confirmed by the accountant**. It is a setting.
- Claude's interpretations, to confirm:
  - TDS is refused on drawer-paid supplier payments (as for petty cash);
  - the supplier-payment base pro-rates the VAT of the bills it settles;
  - the 10-day contract total spans expenses and supplier payments;
  - earlier below-threshold payments are not caught up.
- Service suppliers seldom have purchase bills, so supplier-payment TDS mostly concerns opening balances and advances. Most service TDS is entered on Expenses.

## 2026-11-28 (m): Migration 021 recorded as run; the app update notice; the QR page sign-in

### Migration 021 recorded
- The owner ran db/migrations/021_tds_payable.sql on the server. Recorded in CLAUDE.md, docs/HANDOFF.md and the 5b entry above.

### The app update notice (owner: people using the app did not know a new version had been deployed)
- **How it works:**
  - each frontend build gets an id (the Vercel commit, or the build time), baked into the page and written to /version.json (vite.config.ts);
  - components/UpdateNotice.tsx (mounted in App.tsx, so on every page, the QR page too) fetches /version.json, uncached, when the tab is shown again or focused, and every 5 minutes while it is open;
  - when the id differs, it shows "A new version of the app is ready" with Refresh and Later.
- **Never reloads by itself,** so a bill or form being typed is never lost.
- **vercel.json:** /version.json is never cached; /assets are cached for a year (their names change every build).
- **The first time:** pages opened before this deploy do not have the notice yet. They need one manual refresh (or closing the tab) after this deploy.

### The QR page sign-in and session
- **What was wrong:**
  - the loyalty sign-in lived only in the page's memory, so a phone that reloaded the page (common when the customer switches apps, or when the camera's QR browser closes) lost it;
  - any failed check (no network for a second, off the cafe Wi-Fi, a busy server) was treated as "Your session has ended";
  - asking for a new code was blocked until the old one expired (up to 10 minutes), and each sign-in in the same hour added 10 more minutes of wait;
  - redeeming points trusted the customer number the page sent.
- **The session length was not the problem.** The table session already lasts 30 minutes without activity, the page checks every 5 seconds while open, and it ends when staff close the table. Kept as it is.
- **Now:**
  - the session check says "idle" (the table is still open under the same opening) or "ended" (closed or reopened for new guests). On "idle" the page starts again by itself, as a new scan would. On "ended" it stays closed.
  - **Errors:** a network error, a Wi-Fi refusal, a 429 or a 5xx shows "Reconnecting…" (with Try again). It retries every 5 seconds and when the customer comes back to the browser.
  - **The sign-in:** verify-otp returns a loyalty token: signed, valid 4 hours, bound to the table and its opening, with its own key so it is never a staff login. The phone keeps it, and GET /api/public/loyalty/me restores the member after a reload. "Not you? Sign out" clears it.
  - **The cart** is kept on the phone for 3 hours and cleared when the order is placed.
  - **Redeeming** (POST /api/public/loyalty/redeem) needs the loyalty token of the same member, table and opening; otherwise it answers 401 "Please verify your loyalty account again".
  - **Email codes:** a new code 1 minute after the last (it replaces the old one). The first 3 codes in an hour need only that minute, then 10, 20, 30... minutes. A successful sign-in resets the count.

### Files
- **api-server:** lib/auth.ts (signQrLoyalty, verifyQrLoyalty), routes/public.ts, __tests__/qrSession.test.ts (new).
- **lhc-cafe:** vite.config.ts, vercel.json, src/App.tsx, src/components/UpdateNotice.tsx (new), src/pages/public-order.tsx.
- **Docs:** CLAUDE.md (the QR and update rules; 021 recorded), docs/HANDOFF.md (item 39), this entry.

### Tables and migration
- None. No SQL.

### Tests
- `pnpm test`: 54 files, 549 tests pass; typecheck clean; both artifacts build; dist/public/version.json and the bundle carry the same build id.
- New, qrSession (4):
  - **Codes:** a resend refused within the minute, 3 codes, the 4th waits 10 minutes; a sign-in resets the count.
  - **Staying signed in:** the sign-in comes back after a reload. After 30 idle minutes the check says "idle", a new session starts and the sign-in still works. After the table is reopened the check says "ended" and the sign-in is refused; a forged token is refused.
  - **Staff login:** the loyalty token is refused as a staff login.
  - **Redeeming:** another member's id is refused, with or without a sign-in. The member's own sign-in gets to the points rule.
- Not run: a real phone (switching apps, leaving the Wi-Fi), the notice on Vercel.

### Open
- The email code has no limit on wrong guesses, only the general public rate limit (30 requests a minute per address). Unchanged; a limit of 5 wrong tries per code is a small follow-up if wanted.

## 2026-11-28 (n): Step 5c, TDS receivable (and a 5b fix)
Plan: docs/specs/step5-vat-tds.md sections 4b, 5, 6, 8 and 11 (answers 11 and 12); as built in section 14.

### A. 5b fix
- **Deposit limit:** POST /tax-payments refuses an amount above the TDS still to deposit for the BS month (withheld less deposited): "That is more than the TDS still to deposit (Rs X). Record a fine or interest as an expense."
- **Two known limits** are written in the plan and in CLAUDE.md, for the accountant to confirm:
  - contract TDS has no catch-up on earlier payments;
  - a debit note does not adjust TDS already withheld (a JV instead).

### B. 5c
- **What a receipt means:** customer_receipts.amount is the money received, and tds_amount is extra. The receipt settles both. Allocations cover the total, and "unallocated" is computed on it.
- **Every place that sums receipts:**
  - **changed to money + TDS:**
    - lib/receivables.ts customerBalances (Receivables, the POS credit warning, opening balances, conversion);
    - lib/glPosting.ts receivablesAsOf (the daily and month-end Receivables checks, the 4b statement agreement);
    - routes/receivables.ts: unallocated, the customer ledger, the allocation limits on POST /receipts and /receipts/:id/allocate;
    - lib/postingRules.ts receiptEntry;
    - the 4b statement label;
    - the drill-down.
  - **kept as money only, on purpose** (TDS is not money): lib/ledgerData.ts receiptsBetween, so the drawer, Collections, the payment-mode ledgers, Settlements and the daily cash and sales checks.
- **Rules:**
  - TDS is 0 or more, no more than the part allocated to invoices, and only on cash or bank receipts (never card or QR);
  - only the admin and accountant enter it (supervisors and the head barista get 403 with TDS, and still record plain receipts);
  - the amount is never edited: void and re-enter.
- **The certificate:** the reference can be entered on the receipt or later with PATCH /receivables/receipts/:id/tds-reference (admin and accountant). That records who and when (migration 022) and changes no posting. Without it, the receipt shows "Waiting for certificate".
- **Posting:** Dr cash, bank or machine (money), Dr 1460 (TDS, customer on the line), Cr 1300 (money + TDS, customer on the line). A void reverses it. Problem codes receipt_tds and receipt_tds_mode.
- **Points:** they follow the allocations, so the TDS part counts as paid. Sulimha never earns. No code change was needed.
- **Report:** Reports > TDS receivable (one BS month, admin and accountant, GET only):
  - by customer, with date, receipt, invoices settled, money, TDS, the certificate or "waiting for certificate", and a running total;
  - totals;
  - the 1460 check for the posted days;
  - the year-end note;
  - Excel and PDF (LHC_TDSReceivable_YYYY-MM).
- **Screens:**
  - Receivables > Record receipt: the TDS and certificate fields with the hint line;
  - the receipt list: TDS, settled, certificate or "Waiting for certificate", with add or change;
  - the customer page: TDS this fiscal year and certificates missing;
  - the voucher print: the TDS and settled lines;
  - Reports > TDS receivable.
- **Small fix:** GET /receivables/customers/:id now returns the customer's PAN and kind. The PAN line added in 5a always showed "—".

### Files
- **New:**
  - db/migrations/022_tds_receivable.sql;
  - api-server: lib/reports/tdsReceivable.ts, __tests__/tds5c.test.ts;
  - lhc-cafe: components/reports/TdsReceivable.tsx.
- **Changed:**
  - lib/db schema/payments.ts;
  - api-server: lib/receivableRules.ts, lib/receivables.ts, lib/postingRules.ts, lib/glPosting.ts, lib/reports/statements.ts, lib/reports/drilldown.ts, lib/reports/exportDocs.ts, routes/receivables.ts, routes/reports.ts, routes/taxes.ts, __tests__/tds5b.test.ts;
  - lhc-cafe: pages/receivables.tsx, pages/reports.tsx.

### Tables
- customer_receipts: + tds_reference_by, tds_reference_at.
- Index customer_receipts_tds_idx.
- No existing row's values change. Existing receipts have tds_amount 0, so their entries and figures are unchanged.

### Migration
- db/migrations/022_tds_receivable.sql. Run on the server by the owner (recorded 2026-11-28). Idempotent (run twice in the tests).

### Tests
- Run on the dev machine:
  - `pnpm test`: 55 files, 559 tests pass;
  - typecheck clean for api-server, lhc-cafe and the libs;
  - both artifacts build.
- **One existing test changed:** tds5b "refused in a locked day and in a closed month". It recorded an extra Rs 10 deposit after everything was deposited, which the 5b fix now refuses on purpose. The test now expects that refusal. It voids the deposit, checks that Rs 8,676 is refused when Rs 8,675 is due, and then records and voids the Rs 10 as before.
- New, tds5c (10):
  - **The Sulimha example:** Rs 8,000 of breakfast invoices, Rs 120 withheld and Rs 7,880 by bank. Both invoices are fully settled, the balance is 0, and no points.
  - **Refused:** card (LHC and Sulimha machines) and QR with TDS; TDS on an advance; TDS above the allocated part; TDS below zero; allocations above money + TDS.
  - **403:** a supervisor or head barista with TDS (a plain receipt by the head barista still works).
  - **Waiting for certificate**, and the advance case: Rs 600 + 10 with Rs 400 allocated leaves Rs 210 unallocated.
  - **Points:** Asha earns on the whole Rs 1,000 and Rs 400, and a hotel guest on paid extras.
  - **The entries,** with the customer on the 1460 and 1300 lines; the Receivables day check agrees.
  - **The certificate added later:** no new journal entry and nothing late. Staff, supervisor and head barista get 403.
  - **A void after posting** reverses the receipt; the invoice is owed again and the points go back.
  - **Everything agrees:** the Receivables screen, the customer ledger, the 4b statement (with its agreement) and 1300 in the Trial Balance (400); 1460 is 140.
  - **Statements:** the Balance Sheet shows 1460 and balances; the P&L agrees.
  - **The register:** its total equals 1460's movement, with the certificates, the running total, the waiting flag, the year-end note and both exports.
  - **Access:** staff and supervisor get 403 on the new routes.
  - **Migration:** 022 runs twice.
- Not run: the screens in a browser; anything against production.

### Decisions and open questions
- **Claude's interpretation:** TDS may not exceed the invoices the receipt settles. "Not above the settled total" is always true, so this reads "more TDS than invoices is refused".
- **Claude's interpretation:** card and QR receipts carry no TDS (both are machine money, settled to LHC's bank).
- **Hint line:** it uses the service_vat type's rate (1.5%) on the allocated invoices. Once VAT is on (5e), it must leave out the VAT.

## 2026-11-28 (o): Migration 022 recorded as run
- The owner ran db/migrations/022_tds_receivable.sql on the server. Recorded in CLAUDE.md, docs/HANDOFF.md and the 5c entry above. Docs only; no code, no SQL, nothing to deploy.

## 2026-11-28 (p): Step 5d, input VAT
Plan: docs/specs/step5-vat-tds.md sections 3, 5, 8 and 11 (answers 2 and 9); as built in section 15.

### Delivered
- **vatActiveOn(day)** in lib/taxes.ts (vat_enabled, vat_start_date set, the day on or after it), and claimsInputVat (a VAT bill with VAT, on such a day). 5e and 5f will use the same helper.
- **The flag is frozen per document** (migration 023): purchase_bills.input_vat_claimed and expenses.input_vat_claimed. Posting reads only the stored flag.
  - **Bills:** set when made; a bill is never edited (void and re-enter).
  - **Expenses:** recomputed only when the date, bill type or VAT changes (logged). An edit after posting re-posts at the next revision with the new flag, so an expense moved across the switch-on date follows its new date.
  - **Opening bills** never claim; **debit notes** follow their bill.
- **Purchase bills:**
  - a bill that would claim needs the supplier ticked VAT registered ("Tick VAT registered on the supplier first"); before the switch-on date this is not checked, as before;
  - a claimed bill's stock costs the amount before VAT (cost per unit average or last, last purchase price, price history, its cost record on Expenses);
  - posting: Dr 1400/1410 net, Dr 1450 VAT, Cr 2100, cash or bank with the total.
- **Debit notes on a claimed bill:** Dr 2100 with the total, Cr 1400/1410 net, Cr 1450 with the returned VAT. Unclaimed: as before.
- **Expenses:**
  - claimed: Dr expense net, Dr 1450 VAT, Cr cash or bank with the amount less TDS, Cr 2250 TDS;
  - petty cash from the drawer with no bill number cannot have VAT.
- **Posting problems** (fix): input_vat (claimed but not a VAT bill with VAT) and input_vat_supplier (the supplier is no longer ticked VAT registered).
- **Screens:**
  - the purchase bill (Suppliers > bill) and the expense list say "Input VAT Rs X (claimable)" or "VAT stays in cost";
  - the drill-down of a bill, a debit note or an expense shows the same.
- **Nothing changes while VAT is off.** VAT cannot be switched on until 5e, so every existing flag stays false.

### Files
- **New:**
  - db/migrations/023_input_vat.sql;
  - api-server: __tests__/inputVat5d.test.ts.
- **Changed:**
  - lib/db schema/purchases.ts and expenses.ts;
  - api-server: lib/taxes.ts, lib/purchasePosting.ts, lib/debitNotes.ts, lib/postingRules.ts, lib/glPosting.ts, lib/reports/drilldown.ts, routes/expenses.ts;
  - lhc-cafe: pages/suppliers.tsx, pages/expenses.tsx.

### Migration
- db/migrations/023_input_vat.sql. Run on the server by the owner (recorded 2026-11-28). Idempotent; it ran twice in the tests and kept every flag.

### Tests
- Run on the dev machine:
  - `pnpm test`: 57 files, 575 tests pass;
  - typecheck clean for api-server, lhc-cafe and the libs;
  - both artifacts build.
- **No existing test changed;** all 559 passed with VAT off before the new tests were added.
- New, inputVat5d (11). VAT is set on directly in the test database, from 19 Dec 2026:
  - **vatActiveOn:** false on the 18th, true from the 19th.
  - **A VAT bill after:** Dr 1400 1,000, Dr 1450 130, Cr 2100 1,130. Rice costs Rs 100, not 113, in the price history and the cost record too.
  - **Unclaimed:** the same bill dated the 18th (Dr 1410 565), and a PAN bill after (Dr 1400 800), with the stock in full.
  - **Stock:** 1,800 and 678 in all three cases, equal to 1400 and 1410.
  - **The supplier tick:** a claiming VAT bill from an unticked supplier is refused (allowed on the 18th). An opening bill never claims.
  - **An expense with VAT and TDS:** Dr 7100 10,000, Dr 1450 1,300, Cr 1210 11,150, Cr 2250 150, balanced. Before the switch-on date the VAT stays in the expense. Petty cash without a bill and with VAT is refused.
  - **Debit notes:** on the claimed bill, Dr 2100 226, Cr 1400 200, Cr 1450 26; on the unclaimed bill, Dr 2100 113, Cr 1410 113.
  - **An edit after posting:** moving an expense from the 18th to the 19th re-posts at the next revision with the VAT claimed.
  - **Moving the VAT date later:** it posts nothing new and keeps every flag. An unrelated edit keeps the flag; changing the VAT re-reads the rule.
  - **Statements:** the TB balances, the P&L agrees, the BS balances with 1450 (1,534), and the supplier statements agree.
  - **Drill-down and migration:** the drill-down shows the claimable VAT; migration 023 runs twice and keeps the flags.
- Not run: the screens in a browser; anything against production.

### Decisions and open questions
- **Claude's choice:** the "VAT registered" refusal applies only to a bill that would claim input VAT. Existing VAT bills from unticked suppliers, while VAT is off, are still allowed (and existing tests rely on it).

## 2026-11-28 (q): The default TDS rate customers withhold
### Delivered
- **The setting:** ledger_settings.tds_receivable_rate (default 15.00, check 0 to 100), with tds_receivable_rate_confirmed_by and confirmed_at (empty = UNVERIFIED).
  - PATCH /gl/settings {tdsReceivableRate} edits it; a different rate clears the confirmation.
  - POST /gl/settings/tds-receivable-rate/confirm confirms it. Admin and accountant only.
- **Chart of Accounts > Taxes:** "Default TDS rate withheld by customers (15% while LHC is not VAT registered, 1.5% after registration). UNVERIFIED until the accountant confirms.", with Change and Confirm.
- **Record receipt:**
  - a "TDS withheld by the customer" tick pre-fills the TDS as rate x the taxable amount of the invoices being settled (the whole amount while VAT is off; the amount before VAT once an invoice carries VAT);
  - it follows the invoices until typed over, and the typed figure is kept;
  - under the field: "Default 15% - change in Settings";
  - a soft warning appears when the figure is above the default rate and more than Rs 1,000 above the pre-fill.
  - Only the amount typed is saved; posting is unchanged. This replaces the 5c hint line.
- **Where the rules live:** lib/tdsPrefill.ts in api-server (tested); the frontend re-exports it. The open-invoice list now carries each invoice's VAT.

### Files
- **New:**
  - db/migrations/024_tds_receivable_rate.sql;
  - api-server: lib/tdsPrefill.ts, __tests__/tdsReceivableRate.test.ts;
  - lhc-cafe: src/lib/tdsPrefill.ts (re-export).
- **Changed:**
  - lib/db schema/ledger.ts;
  - api-server: routes/gl.ts, lib/receivables.ts (vatAmount on credit invoices);
  - lhc-cafe: pages/receivables.tsx, components/TaxesTab.tsx.

### Migration
- db/migrations/024_tds_receivable_rate.sql. Run on the server by the owner (recorded 2026-11-28). Idempotent; a second run keeps the value.

### Tests
- New, tdsReceivableRate (5):
  - 15% and UNVERIFIED at first;
  - confirming records who; the same rate keeps the confirmation; a new rate clears it; bad rates are refused;
  - staff and supervisor get 403 on changing and confirming;
  - migration 024 runs twice;
  - the pre-fill equals rate x the settled amount (with and without VAT); typing over it is kept; the warning rule.
- Existing receipts and every existing test are unchanged.

## 2026-11-28 (r): Migrations 023 and 024 recorded as run
- The owner ran db/migrations/023_input_vat.sql and 024_tds_receivable_rate.sql on the server. Recorded in CLAUDE.md, docs/HANDOFF.md and the 5d and rate entries above. Docs only; no code, no SQL, nothing to deploy.

## 2026-11-28 (s): 5d-fix, voiding a bill that claimed input VAT restores the last purchase
- **The bug:** voidPurchaseBill (lib/purchasePosting.ts) restored the ingredient's last purchase price, qty, date and supplier only if the stored last price equalled the line total. A bill that claimed input VAT stores the amount before VAT as the last price, so the two never matched, and the last purchase was not restored on void.
- **The fix:** the void compares with the amount before VAT when the bill claimed input VAT (bill.inputVatClaimed ? amount : line total). The stock log line of a purchase now shows the figure that was costed: "for Rs. 1000.00 before VAT" on a claimed bill, the line total otherwise.
- **Files:** artifacts/api-server/src/lib/purchasePosting.ts; __tests__/inputVat5d.test.ts (one new test).
- **No migration.** Nothing to run on the server. No bill has claimed input VAT yet (VAT is off), so no data needs correcting.
- **Tests:**
  - `pnpm test`: 57 files, 576 tests pass; typecheck clean.
  - New: an ingredient bought on a PAN bill (Rs 500, 5 kg) and then on a claimed VAT bill (Rs 1,000 before VAT, 10 kg) on the same day. Voiding the VAT bill gives back the PAN bill's last price, qty, date and supplier; voiding the PAN bill gives back nothing (empty), as before. It also checks the two stock log lines.
  - Run without the fix, the test fails.

## 2026-11-28 (t): Step 5e, output VAT on sales
Plan: docs/specs/step5-vat-tds.md section 17 (approved as recommended); as built in 17.11.

### Delivered
- **The rule:**
  - menu prices are VAT-exclusive; VAT (the tax_rates rate in force, 13%) is added once per invoice on the bill after every discount, to the paisa (half away from zero);
  - it is charged only when vatActiveOn(payment day) is true;
  - the server works out the VAT; the screen's VAT figures are ignored while VAT is in force;
  - vat_amount, vat_rate, taxable_amount, tax_invoice_no and tax_invoice_at are frozen on the order at payment;
  - NC carries no VAT and no tax invoice; a Rs 0 bill gets a tax invoice with Rs 0 VAT;
  - room charges (extras, the breakfast to Sulimha: Rs 800 + 13% = Rs 904) follow the same rule.
- **Tax invoices:** their own series per fiscal year (TI-2083/84-00001), taken inside the payment's transaction, so a failed payment leaves no gap.
  - A cancelled or credited invoice keeps its number.
  - Wrong customer copies the frozen VAT and takes a new tax invoice number.
- **Posting:** unchanged in shape: Dr money or 1300 with the total, Dr 4950 discounts, Cr 4000/4010/4020 net, Cr 2200 VAT. A frozen VAT that does not match its rate and taxable amount is the fix problem sale_vat. Credit notes reverse the VAT by the invoice's own figures (as before).
- **Switching VAT on** (admin only):
  - the VAT number, a start date today or later, a rate in force on it confirmed by the accountant, and "SWITCH ON VAT" typed;
  - the settings card shows the checklist;
  - switching off needs "SWITCH OFF VAT" and affects only bills paid after it;
  - while VAT is on, the start date cannot be cleared.
- **Screens:**
  - the payment dialog (VAT shown from the server's rate, the tax invoice note, and the print offer after payment);
  - lib/taxInvoice.ts (the tax invoice print: LHC name, Sulimha Durbar, Patan, PAN 194139113, the number, the BS and AD date, the buyer and PAN, items, discount, taxable amount, VAT and total);
  - the Order Log reprint as "TAX INVOICE (COPY)";
  - Reports > Tax invoices (number order, state, gap check);
  - "+ VAT 13% extra" on the QR cart and the POS total once VAT is in force.
- **Nothing changes until the admin switches VAT on.**

### Files
- **New:**
  - db/migrations/025_output_vat.sql;
  - api-server: lib/salesVat.ts, lib/reports/taxInvoices.ts, __tests__/outputVat5e.test.ts;
  - lhc-cafe: lib/taxInvoice.ts, components/reports/TaxInvoices.tsx.
- **Changed:**
  - lib/db schema/orders.ts;
  - api-server: routes/orders.ts, routes/gl.ts, routes/receivables.ts, routes/reports.ts, routes/public.ts, lib/postingRules.ts, lib/glPosting.ts;
  - lhc-cafe: pages/orders.tsx, pages/order-log.tsx, pages/chart-of-accounts.tsx, pages/reports.tsx, pages/pos.tsx, pages/public-order.tsx.

### Migration
- db/migrations/025_output_vat.sql. Run on the server by the owner (recorded 2026-11-28). Idempotent (run twice in the tests). Existing rows stay empty.

### Tests
- Run on the dev machine:
  - `pnpm test`: 58 files, 590 tests pass;
  - typecheck clean for api-server, lhc-cafe and the libs;
  - both artifacts build.
- **No existing test changed;** all 576 passed with VAT off before the new tests.
- New, outputVat5e (14):
  - **Before the switch-on date:** a sale on the 20th carries no VAT and no number; a VAT bill is refused.
  - **Switching on:** refused for each missing check, for the accountant, supervisor and staff (403), and with the wrong words; the checklist; accepted.
  - **The rule:** 800 to 904, 810 to 915.30, and 0.50 to 0.07 VAT.
  - **Rs 800 becomes Rs 904,** frozen with TI-2083/84-00001. The screen's PAN figures are ignored (Rs 800 paid is refused).
  - **The split payment** after a 10% discount: total 915.30.
  - **Sulimha:** a credit sale of 10 breakfasts (9,040), and a room breakfast to Sulimha (904, 4020).
  - **NC and Rs 0:** NC has no VAT and no number; a Rs 0 bill gets a number with Rs 0 VAT.
  - **Numbering:** four payments at once take 6 to 9; a payment that fails inside its transaction leaves no gap.
  - **The entries:** Dr 1100 904 / Cr 4000 800 / Cr 2200 104; the split payment (1100 500, 1250 415.30, 4950 90, 4000 400, 4010 500, 2200 105.30); Sulimha (1300 9,040 / 4000 8,000 / 2200 1,040); the room breakfast (1300 904 / 4020 800 / 2200 104); the sale before (no 2200).
  - **Corrections:** a credit note on half (Dr 4900 4,000, Dr 2200 520, Cr 1300 4,520) and a cancel (Dr 4900 800, Dr 2200 104, Cr 1300 904).
  - **The tax invoice list:** 9 numbers, the cancelled one kept, no gaps; staff and supervisor get 403.
  - **Frozen figures:** moving the VAT date and switching VAT off change nothing paid; a later sale has no VAT.
  - **Statements:** the TB balances with 2200 at 859.30, the P&L agrees, the BS balances, and Sulimha's statement (4,520) agrees with Receivables.
  - **Migration:** 025 runs twice.
- Not run: the screens in a browser (the payment dialog, the prints, the switch); anything against production.

### Decisions and open questions
- **The invoice day is the payment day:** backdated bills are posted on their payment day, so their VAT follows it.
- **Not built in 5e** (small follow-ups if wanted):
  - an Excel or PDF of the tax invoice list;
  - the tax invoice number on the credit note print;
  - VAT lines on the guest extras bill.
- **Before switching VAT on:** the accountant must confirm the 13% rate on the Taxes tab, and the admin must set the start date (today or later) and the VAT number.

## 2026-11-28 (u): Migration 025 recorded as run
- The owner ran db/migrations/025_output_vat.sql on the server. Recorded in CLAUDE.md, docs/HANDOFF.md and the 5e entry above. Docs only; no code, no SQL, nothing to deploy. VAT stays off until the admin switches it on after registration.

## 2026-11-28 (v): 5e-fix, the VAT start date is fixed while VAT is on
- **The change:** PATCH /gl/settings now refuses any change of vatStartDate while ledger_settings.vat_enabled is true, not only clearing it: "VAT is on: switch it off before changing the start date." Sending the same date is accepted (the settings screen only sends the date when it changed).
- **HANDOFF (Known limits):** the known rule "a backdated sale paid after switch-on gets VAT": its VAT follows the payment day, like its posting.
- **Files:** artifacts/api-server/src/routes/gl.ts; __tests__/outputVat5e.test.ts (one new test); docs/HANDOFF.md.
- **No migration.**
- **Tests:**
  - New: while VAT is on, a later date, an earlier date, null and "" are each refused with that message; the same date is accepted.
  - `pnpm test`: 58 files, 591 tests pass; typecheck clean.

## 2026-11-28 (w): Step 5f, the VAT return and the VAT payment
Plan: docs/specs/step5-vat-tds.md section 18 (approved as recommended); as built in 18.8. Shipped with the 5e-fix (entry v).

### Delivered
- **Reports > VAT return** for one BS month (admin and accountant, GET only):
  - **sales book:** the month's tax invoices; a cancel in the same month is nil; a Wrong-customer replacement is nil (the VAT stays with the first invoice); credit notes, and cancels of earlier invoices, are negative lines against their invoice;
  - **purchase book:** bills and expenses that claimed input VAT; debit notes, and voids in a later month, negative;
  - **summary:** output less input less the credit brought forward = payable, or the credit carried forward;
  - the check against the 2200 and 1450 movements of the posted days (leaving out the VAT payment), and the balances at the month end;
  - the filing, unfiled earlier months, "changed after filing", and the due-date reminder;
  - Excel and PDF (LHC_VATReturn_YYYY-MM).
- **Filing** (TX, tax_payments kind vat_payment):
  - only for a closed month, in order, one active filing a month (migration 026);
  - the amount defaults to the payable, never above it; a credit or nil month is filed at Rs 0;
  - posting: Dr 2200 (input used + paid), Cr 1450 (input used), Cr bank (paid);
  - only the latest filing can be voided.
  - Chart of Accounts > Tax payments > File a VAT return shows the figures and the reasons it cannot be filed yet.
- **Month close:** a VAT month is blocked while the sales or purchase book differs from 2200 or 1450, or tax invoice numbers are missing.

### Files
- **New:**
  - db/migrations/026_vat_return.sql;
  - api-server: lib/reports/vatReturn.ts, __tests__/vatReturn5f.test.ts;
  - lhc-cafe: components/reports/VatReturn.tsx.
- **Changed:**
  - api-server: routes/taxes.ts, routes/reports.ts, lib/postingRules.ts, lib/glPosting.ts, lib/monthClose.ts, lib/reports/exportDocs.ts;
  - lhc-cafe: components/TaxPayments.tsx, pages/reports.tsx.

### Migration
- db/migrations/026_vat_return.sql. Run on the server by the owner (recorded 2026-11-28). Idempotent (run twice in the tests).

### Tests
- Run on the dev machine:
  - `pnpm test`: 59 files, 600 tests pass;
  - typecheck clean for api-server, lhc-cafe and the libs;
  - both artifacts build.
- **No earlier test changed.**
- New, vatReturn5f (9). VAT is in force from 16 Dec 2026, set in the test database. Poush and Magh are worked:
  - **Poush books:** output 188.50 (104 + 65 + 52 - 32.50; the same-month cancel nil and its note not listed), input 234 (130 + 130 - 26).
  - **Magh:** a sale, a late credit note on a Poush invoice and a Poush cancel go into Magh (123.50); Poush is not rewritten.
  - **Posted:** both books equal 2200 and 1450.
  - **Filing rules:** refused before the month is closed, and Magh before Poush.
  - **Month close:** blocked while a book disagrees, then closes.
  - **Poush filed at Rs 0:** Rs 1 refused; the entry Dr 2200 188.50 / Cr 1450 188.50; a second filing refused.
  - **Magh:** credit 45.50 brought forward, Rs 78 payable. A month with nothing shows zeros; a month before VAT is not a VAT month.
  - **A payable voucher:** Dr 2200 123.50, Cr 1450 45.50, Cr 1200 78; a nil return posts nothing.
  - **Statements:** the TB (2200 123.50 still owed for Magh, 1450 45.50), the P&L and the BS (1450 45.50) agree.
  - **Exports and access:** both exports; staff and supervisor get 403.
  - **Void and migration:** voiding the latest filing; 026 runs twice.
- Not run: the screens in a browser; anything against production.

### Decisions and open questions
- **Narrower than the plan:** a reopened filed month that changes shows "Changed after filing" with the difference. That difference is not added to the next return automatically.
- **A payment below the payable was allowed;** what was left stayed on 2200. The 5f-fix (entry y) refuses it.
- **Step 5 is complete** apart from CBMS (roadmap 9). The VAT return's columns switch to the accountant's IRD layout when he gives it.

## 2026-11-28 (x): Migration 026 recorded as run
- The owner ran db/migrations/026_vat_return.sql on the server. Recorded in CLAUDE.md, docs/HANDOFF.md and the 5f entry above. Docs only; no code, no SQL, nothing to deploy. Step 5 is complete apart from CBMS.

## 2026-11-28 (y): 5f-fix, a VAT return is filed for the full payable
- **The rule:** POST /tax-payments with kind vat_payment (routes/taxes.ts fileVat) now needs the amount to equal the month's payable exactly, to the paisa.
  - Lower: refused with "A VAT return is filed for the full payable (Rs X). Pay it in full; a fine or interest is an expense."
  - Higher: refused as before.
  - Credit and nil months still file with Rs 0.
- **The screen** (Chart of Accounts > Tax payments > File a VAT return): the payable is a fixed figure, not an editable box, and the filing sends the server's payable.
- **Files:** artifacts/api-server/src/routes/taxes.ts, artifacts/lhc-cafe/src/components/TaxPayments.tsx, __tests__/vatReturn5f.test.ts (one new test). The plan file (18.8) and CLAUDE.md are updated.
- **No migration.**
- **Tests:**
  - `pnpm test`: 59 files, 601 tests pass; typecheck clean; both artifacts build.
  - New: Poush (a credit month) files with Rs 0. Magh is closed with Rs 78 payable: Rs 77.99 is refused with the new message, Rs 78.01 with the old one, and Rs 78 files (output 123.50, input 0).

## 2026-11-29 (z): Step 6a, the barista school: admission, fee invoices and fees (and a voucher numbering fix)
Plan: docs/specs/step6-course-fees.md (all recommended answers approved 2026-11-28); as built in section 12.

### Delivered
- **School page** (/school; admin, accountant, supervisor, head barista):
  - **Courses** (admin, head barista): code, name, fee, length, hours, VAT taxable or exempt (UNVERIFIED), extra charges earned over the course or at the end. A change applies to later admissions.
  - **Batches** (admin, head barista): the end date defaults to the course length. The dates are fixed once the batch has started (admin, with a reason).
  - **Admit a student** (admin, supervisor, head barista):
    - a customer, or a new student (kind 'student');
    - an optional sponsor who is billed;
    - the charges, and a discount or scholarship (admin, with a reason);
    - the instalments (due dates, adding up to the total);
    - it makes one fee invoice FI-2083/84-00001 (and TI- when taxable with VAT on), and prints it.
  - **Students:** each enrolment with invoice, paid, owed, overdue and next due. The detail shows the invoice lines, the instalments (paid oldest first) and the receipts.
- **Fees** are paid in Receivables > Record receipt (and Allocate), set against fee invoices (fee_allocations), with TDS as in 5c. No loyalty points on fees.
- **Posting** (source fee_invoice, journal FJ): Dr 1300 (who is billed), Cr 2350 (fee before VAT), Cr 2200 (VAT).
- **Receivables:**
  - balances, open invoices, overdue, the receivables-as-at checks and the customer ledger count fee invoices;
  - the customer page lists them;
  - the 4b statement labels them "Course fee";
  - the TDS register lists them.
- **VAT:** taxable fee invoices with TI- numbers are in the tax invoice list (gap check over both) and the VAT return's sales book; exempt ones are in its non-taxable column.
- **The day's checks:** "Sales for the day" and "VAT for the day (2200)" compare only the sales sources, because a fee invoice or a VAT filing also moves 2200.
- **Numbering fix (found while building 6a):** posting numbers each journal entry in its voucher type's series. The tax payment journals used type TX, so posting a TDS deposit or a VAT filing took the next TX number and left a gap in the TX vouchers.
  - Tax payment journals now use TJ, and fee invoice journals FJ (never FI).
  - Journals already posted keep their TX numbers. The Day Book lists TJ, FJ, and TX as "Tax payments (before 6a)".

### Files
- **New:**
  - db/migrations/027_school_fees.sql;
  - lib/db schema/school.ts;
  - api-server: lib/school.ts, routes/school.ts, __tests__/school6a.test.ts;
  - lhc-cafe: pages/school.tsx.
- **Changed:**
  - lib/db schema/index.ts;
  - api-server: lib/postingRules.ts, lib/glPosting.ts, lib/receivables.ts, lib/reports/statements.ts, lib/reports/drilldown.ts, lib/reports/tdsReceivable.ts, lib/reports/taxInvoices.ts, lib/reports/vatReturn.ts, lib/reports/exportDocs.ts, lib/reports/books.ts, routes/receivables.ts, routes/index.ts, __tests__/vatReturn5f.test.ts (the TX numbers checked);
  - lhc-cafe: App.tsx, components/layout/Sidebar.tsx, pages/receivables.tsx.

### Migration
- db/migrations/027_school_fees.sql. Run on the server by the owner (recorded 2026-11-29). Idempotent (run twice in the tests).

### Tests
- Run on the dev machine:
  - `pnpm test`: 60 files, 612 tests pass;
  - typecheck clean for api-server, lhc-cafe and the libs;
  - both artifacts build.
- **No earlier test changed** except one added assertion in vatReturn5f: the TX vouchers are TX-2 and TX-3, with no gap.
- New, school6a (11):
  - **Courses:** set up by the admin and head barista (staff, supervisor and accountant get 403); a code check; a duplicate is 409; the batch end date from the length.
  - **The rules:** the fee and a 10% scholarship (29,000), the discount cap, the default instalment, and the instalments paid oldest first.
  - **Admission:** a supervisor admits a new student. FI-1 is Rs 32,000, kind 'student'; a second admission is 409; instalments that do not add up are refused.
  - **A scholarship** needs the admin (403 for a supervisor) and a reason. **A sponsor** is billed; the capacity warning shows.
  - **The entries:** Dr 1300 32,000 (the student) / Cr 2350, and Dr 1300 30,000 (the sponsor) / Cr 2350.
  - **A fee paid** by the head barista: over-allocation and another customer's invoice are refused; the balance, open invoices, instalments, receipt and ledger follow; no points and no orders.
  - **An advance** allocated later. **The sponsor's TDS** (29,550 + 450) settles its invoice, and the TDS register lists FI-3.
  - **Overdue:** an instalment past its date is overdue (16,000).
  - **Posted:** the Receivables check agrees; the TB (2350 91,000; 1300 35,000), the 4b statement ("Course fee") and the BS agree.
  - **VAT on:** a taxable course gets TI-1 and 13% (Dr 1300 11,300 / Cr 2350 10,000 / Cr 2200 1,300); an exempt course is non-taxable in the VAT return; FI numbers stay gap-free across posting; the tax invoice list is gap-free.
  - **Batch dates and access:** batch dates after the start need the admin and a reason; staff get 403 on every school route; 027 runs twice and allows 'student'.
- Not run: the screens in a browser; anything against production.

### Decisions and open questions
- **Supervisors see fee amounts** (they admit, and they already see Receivables). The spec listed amounts for the admin, accountant and head barista.
- **No correction of a fee invoice until 6c** (credit notes). Check each admission before saving.
- **For the server:** any TX tax payment vouchers already posted have TX journal numbers between them. The server steps include a query to see whether that happened.

## 2026-11-29 (aa): Migration 027 recorded as run
- The owner ran db/migrations/027_school_fees.sql on the server. Recorded in CLAUDE.md, docs/HANDOFF.md and the 6a entry above. Docs only; no code, no SQL, nothing to deploy.

## 2026-11-29 (ab): 6a-fix, students and sponsors are billed; a student who signs up becomes a member
- **Archiving:** billedCounts and billedCountsMany (lib/stayEvents.ts) also count fee invoices (fee_invoices.customer_id, active or void) and admissions (enrolments.customer_id and bill_to_id). isBilled uses them, and the archive refusal says "n fee invoice(s)", "n admission(s)". So an admitted student, and a sponsor billed for one, can never be archived, even before anything is paid or posted.
- **The same phone:** a customer of kind 'student' is treated like a hotel guest and promoted to member, keeping the name on their admission and fee invoice (3f), instead of a duplicate-phone error. This applies in:
  - the QR sign-up (routes/public.ts);
  - Add member on the Loyalty page (routes/loyalty.ts);
  - promoteGuest (routes/loyalty.ts).
  - Their enrolments and fee invoices stay, because they point at the customer id.
- **HANDOFF (Known limits):** "A fee invoice cannot be corrected until 6c: check the admission before saving."
- **Files:** api-server lib/stayEvents.ts, routes/loyalty.ts, routes/public.ts, __tests__/school6aFix.test.ts (new); docs/HANDOFF.md.
- **No migration.**
- **Tests:**
  - New, school6aFix (4):
    - an admitted, unpaid, unposted student, the sponsor and a sponsored student are refused archiving, with the new text;
    - a student is not on the members list;
    - the QR sign-up with a student's phone promotes them ("Ram Thapa" kept; the enrolment and the Rs 30,000 balance stay);
    - Add member on the Loyalty page does the same; a member's phone is still refused.
  - `pnpm test`: 61 files, 616 tests pass; typecheck clean; the API builds.

## 2026-11-29 (ac): Step 6b, earning course fees over the course
Plan: docs/specs/step6-course-fees.md section 13 (approved as recommended); as built in 13.7.

### Delivered
- **The rule** (lib/feeEarning.ts):
  - each active admission's fee before VAT has a course part (the fee, the "over the course" charges, less the discount) earned by calendar days given (both ends included; exactly the part on the last day) and an end part (the "at the end" charges) earned on the batch end day;
  - each admission rounds its own cumulative figure to the paisa, so nothing is left over.
- **Posting:**
  - on an earning day (a BS month end, a batch end, or the day of an invoice made after its batch ended), the day posting books fee_recognition (journal FR): the total earned to date less what 4100 earned before, Dr 2350 / Cr 4100, the other way round when a change earns less;
  - the source id is the day;
  - a posted earning is never re-checked as a late change: the next earning day settles any change (a late admission, a batch-date change), never in a posted or locked day;
  - the 6c hook earningEnd(enrolment) returns the batch end for now.
- **The checks:**
  - "Advance course fees (2350)" (2350 against the fees billed less earned in 4100) in the day review, the month-end checks and the month close blockers;
  - "Course fees earned (4100), information only" (4100 against the school's own figure at the latest earning day).
- **Reports > Advance course fees** (admin, accountant; the head barista can view it on School > Fees earned):
  - each admission with days given, billed, earned and still to earn;
  - the check against 2350;
  - Excel and PDF (LHC_AdvanceCourseFees_YYYY-MM-DD).
  - The fee_recognition drill-down lists each admission and opens the report on the day.
- **P&L:** 4100 Course fees moves as it is earned. **VAT:** no effect (billed at admission).

### Files
- **New:**
  - api-server: lib/feeEarning.ts, lib/reports/advanceFees.ts, __tests__/school6b.test.ts;
  - lhc-cafe: components/reports/AdvanceFees.tsx.
- **Changed:**
  - api-server: lib/postingRules.ts, lib/glPosting.ts, lib/monthClose.ts, lib/reports/drilldown.ts, lib/reports/exportDocs.ts, routes/reports.ts;
  - lhc-cafe: pages/reports.tsx (the Advance course fees tab; ?tab= and ?at= open it), pages/school.tsx (Fees earned).

### Migration
- None.

### Tests
- Run on the dev machine:
  - `pnpm test`: 62 files, 623 tests pass;
  - typecheck clean for api-server, lhc-cafe and the libs;
  - both artifacts build.
- **No earlier test changed.**
- New, school6b (7):
  - **The rule:** 16,500 at 11 of 20 days; exact on the last day; an odd Rs 1,000 over 7 days (428.57 then 571.43); the end charge waits; the discount and end-part split.
  - **Admissions:** a late admission (after the start); taxable (VAT 650) and exempt courses; an invoice after its batch ended.
  - **Posted through the Poush end:** FR entries on 9 Jan (28,100), 11 Jan (32,700, the late invoice), 12 Jan (8,350) and 14 Jan (8,700).
    - Ram 16,500 of 30,000 (11/20), Hari 14,850 of 27,000 (the discount), Gita 16,500 (days before her admission), Sita 11,000 (with the certificate), Kiran 5,000 (before VAT);
    - the report and the 2350 check agree (39,150);
    - the TB: 2350 39,150, 4100 77,850, 2200 2,080 (from the invoices only); the P&L and the BS agree.
  - **The drill-down** lists each admission.
  - **A batch made longer after the Poush end:** 2350 still agrees, the 4100 info line differs (73,500), nothing is re-posted; 25 Jan earns 39,150 (Ram 30,000 in all: 16,500 then 13,500); nothing on the 23rd; 2350 is 0.
  - **A reopened day** does not earn twice (five FR entries in all).
  - **Poush month review:** no 2350 blocker. The report's access (the head barista views; staff get 403) and both exports.
- Not run: the screens in a browser; anything against production.

### Decisions and open questions
- **The 2350 check** compares 2350 with the fees billed less what 4100 has earned, rather than with the school's own figure as 13.3 planned. So a batch-date change after a month end never leaves that month blocked. The school's figure is the information line.
- **Reopening a day** does not re-post it (as for every document): a change is posted with the next day.


## 2026-11-29 (f): Step 6c, withdrawals, fee credit notes, refunds, school reports and prints
Plan: docs/specs/step6-course-fees.md section 14 (the owner approved it as recommended). As built: section 14.11.

### Delivered
- **Withdrawal** (admin, accountant): the enrolment gets withdrawn_on (the last day taught), the reason and who withdrew it.
  - Earning stops on that day: the days given stay earned, and nothing is reversed.
  - **The fee credit note FC-** credits by default the fee not yet given (before VAT) plus its VAT share.
  - **Another amount** can be given, with a reason:
    - more takes earned days (Dr 4100);
    - less keeps part, earned at the next earning day.
- **Cancel before the start** (admin, accountant): the whole fee is credited and the admission is cancelled.
- **Discount after admission** (admin): at most the fee not yet credited or earned. The rest of the earning shrinks pro rata.
- **Void of a fee invoice** (admin, with a reason): only with nothing paid, no credit note and nothing earned. The FI and TI numbers stay, listed as cancelled, and the journal is reversed by the late change.
- **Void of a credit note** (admin): only if no refund was paid from the money it released. The allocations come back, and a withdrawal or cancel is undone.
- **Money already paid:** a note above what is still owed releases the excess from the receipts' fee allocations, newest first (negative rows), so it becomes the customer's credit on that receipt.
- **Refunds RF-** (admin, accountant): from one receipt's unallocated money, never more, with a reason.
  - Paid from today's drawer (a CV number, counted as money out, refused if the drawer is closed) or by cheque or online (Nabil or HBL, with a reference).
  - Refused from a receipt that carried TDS (the accountant uses a JV).
  - Voided by the admin.
  - A receipt cannot be voided while a refund from it is in force.
- **Completion** (admin, head barista): on or after the batch end, with an optional certificate number and date.
- **A batch** cannot be set to cancelled while a student on it is still admitted.
- **Posting:**
  - fee_credit_note (journal FN): Dr 2350 / Dr 4100 / Dr 2200, Cr 1300;
  - fee_refund (journal FD): Dr 1300, Cr 1100 or the bank.
  - Drill-down for both.
  - The 4b statement labels are "Fee credit note" and "Refund".
- **Checks:** 2350 = fees billed less credited less 4100. The 4100 information line and the Advance course fees report (now with "Credited") count the notes.
- **Sums:**
  - Receivables: balances, the open fee invoices, receivablesAsOf, a receipt's unallocated, the allocate route and the customer ledger count fee notes and refunds;
  - the cash drawer counts drawer refunds.
- **VAT:**
  - the VAT return's sales book lists fee notes (negative) and fee invoice voids (nil in the same month, negative in a later month);
  - the tax invoice list shows "credited".
- **Reports** (School and Reports; Excel and PDF):
  - Fees due (aging);
  - Fees collected (by mode, released and refunds apart);
  - By batch (fee, discount, credited, paid, owed, earned).
- **Prints:**
  - the admission slip, the fee credit note and the refund voucher (signed);
  - the fee invoice print lists its credit notes.

### Tables
- **enrolments:** + withdrawn_on, withdraw_reason, withdrawn_by, completed_by, completed_at.
- **fee_invoices:** + void_reason, voided_by, voided_at.
- **New tables:** fee_credit_notes, fee_refunds.
- **fee_allocations:**
  - + released_by_note_id;
  - the amount check is now amount <> 0 (fee_allocations_amount_chk).

### Files
- **New:**
  - db/migrations/028_school_corrections.sql;
  - api-server: lib/schoolCorrections.ts, lib/reports/schoolReports.ts, __tests__/school6c.test.ts;
  - lhc-cafe: components/school/Corrections.tsx, components/school/SchoolReports.tsx.
- **Changed:**
  - lib/db: src/schema/school.ts, src/schema/index.ts;
  - api-server:
    - lib/feeEarning.ts, lib/glPosting.ts, lib/postingRules.ts, lib/school.ts, lib/receivables.ts;
    - lib/reports/advanceFees.ts, drilldown.ts, exportDocs.ts, statements.ts, taxInvoices.ts, vatReturn.ts;
    - routes/school.ts, receivables.ts, reports.ts, cash.ts;
  - lhc-cafe: pages/school.tsx, pages/reports.tsx, pages/cash-drawer.tsx, components/reports/AdvanceFees.tsx;
  - docs/specs/step6-course-fees.md (section 14 marked built, 14.11).

### Migration
- 028_school_corrections.sql: run on the server by the owner (recorded 2026-11-29). It is idempotent: tested twice on PGlite.

### Tests
- **Run on the dev machine:**
  - `pnpm test`: 63 files, 633 tests pass. One run had tds5c's posting test go just past the 5-second limit under load; it passes alone in 1.1 s, and the next full run was clean;
  - typecheck clean for api-server, lhc-cafe and lib/db;
  - both artifacts build.
- **No earlier test changed.**
- **New, school6c (10):**
  - **Withdrawal after 5 of 20 days** on Rs 30,000 with 15,000 paid: earned 7,500; FC-1 22,500 (Dr 2350 / Cr 1300); 7,500 released; the receivable balance is -7,500 until refunded.
  - **Refunds:**
    - 7,600 is refused (only 7,500 left), and so is a bank refund with no bank;
    - RF-1 is voided (the accountant is refused, the admin voids it) and RF-2 made (Dr 1300 / Cr 1200);
    - the receipt cannot be voided while a refund from it is in force;
    - the customer ledger nets to 0.
  - **Cancel and void:**
    - a cancel before the start credits the whole 10,000;
    - a void of an unpaid, unearned invoice is admin only (the accountant gets 403) and is refused when money is set against it;
    - the voided invoice's journal is reversed (JV reverse);
    - a batch with students still admitted cannot be cancelled.
  - **Poush end:** one FR entry of 61,000 (Ram frozen at 7,500). The TB shows 2350 46,500, 4100 61,000 and 2200 1,300; the report's check agrees.
  - **VAT:** Kiran's note is 5,000 + VAT 650 = 5,650. The tax invoice list shows "credited" and the Magh VAT return has a -5,000 / -650 line.
  - **More and less than the default:**
    - Hari is credited 12,000 against a default of 10,500 (Dr 2350 10,500 / Dr 4100 1,500), and 7,000 is released and refunded from the drawer: CV-1, counted in the drawer;
    - the note's void is refused while that refund stands;
    - Gita is credited 9,000 (1,500 kept);
    - a refund from her TDS receipt is refused;
    - a discount above the room (9,000) is refused, and the accountant gets 403.
  - **The batch end:** FR entries of 17,500 on 20 Jan and 4,500 on 23 Jan, and nothing reversed for Ram.
    - The TB shows 2350 0, 4100 81,500 and 2200 650; the P&L and the BS agree.
    - Earned: Ram 7,500, Hari 19,500, Gita 21,000, Mina 30,000.
    - Balances: Hari 0, Gita 11,000, Kiran 5,650.
    - The statement labels and both drill-downs work.
  - **Completion:** the head barista completes with a certificate. The accountant and staff get 403, and a withdrawn admission is refused.
  - **The reports:**
    - fees due 46,650 (the buckets add up);
    - fees collected 50,000, released 14,500, refunds 14,500 (the voided refund left out);
    - by batch;
    - staff get 403;
    - all six exports.
  - **Migration 028** runs twice.
- **Not run:** the screens in a browser; anything against production.

### Decisions and open questions
- **Withdraw window:** withdraw from the batch start until before its end. Before the start, cancel; after the end, mark completed.
- **The lock:** a void checks the period lock on the document's own date. An old, locked invoice is corrected with a credit note (or the admin reopens the day).
- **A voided reversal** is the usual JV reverse entry on the day of the change.
- **Shortcut:** the Fees due report uses money paid and credited as it stands now; only the aging follows the chosen day.
- **For the accountant:**
  - a credit of earned days (Dr 4100) reduces course fee income in the month of the note;
  - a refund from a TDS receipt is refused, so he adjusts it with a JV.

## 2026-11-29 (g): Migration 028 recorded as run
- The owner ran 028_school_corrections.sql on the server. CLAUDE.md and HANDOFF.md updated (moved to "Applied on the server"). Docs only; no code or SQL change.

## 2026-11-29 (h): Step 7, payroll
Plan: docs/specs/step7-payroll.md. The owner's answers:
- there could be more staff;
- monthly pay for everyone;
- LHC is not registered with the SSF;
- overtime is priced by LHC, with the rate entered;
- the rest as recommended.

As built: section 11.

### Delivered
- **Employees** apart from app logins: department, PAN, tax status, SSF switch (off for everyone), how paid, default OT rate. Salary structures are effective dated (a raise is a new row). Admin only.
- **A payroll per BS month:**
  - the draft (admin or accountant) has one payslip per employee, prorated by the days employed less unpaid days;
  - the payslip carries overtime (hours × LHC's rate), the festival allowance (when chosen), bonus, arrears or recovery, advance recovery, a fine (admin only) and other deductions, each with a reason;
  - TDS uses the slab table, so 1% while pay is under the first slab, as today;
  - gratuity 8.33% of the basic is provided, because nobody is in SSF.
- **Approval and corrections:**
  - the admin approves only when every rule the payroll uses is confirmed;
  - the journal posts on the month's last day (PY), and that day cannot post until the payroll is approved or marked "no payroll";
  - a reopen before the lock reverses and reposts;
  - after a payment, a correction is an arrears or recovery line next month.
- **Payments:** by bank or cheque (PV) or from the drawer (CV, counted in the drawer); part payments; never more than owed.
- **Advances and loans:** from the drawer or a bank, or as an opening advance. They are recovered on the payslips, and can't be voided once recovered.
- **Deposits:** the TDS deposit limit includes salary TDS. There is a new SSF deposit kind on the tax payment voucher, not used while nobody is in SSF.
- **Reports:**
  - the payroll register, TDS on salary and SSF, with Excel and PDF;
  - the TDS payable report lists salary TDS;
  - payslip prints;
  - drill-down for payroll_run, salary_payment and staff_advance.
- **The rest of the system:**
  - the P&L places 6010, 6050, 6060 and 6070, and they count in the salaries %;
  - the Balance Sheet places 2310 and 2330;
  - menu costing uses approved payroll;
  - salary expenses are refused from the first payroll month.
- **Privacy:** every payroll route is admin and accountant only, and other roles get 403.

### Tables
- **New:** employees, salary_structures, payroll_runs, payslips, staff_advances, salary_payments, payroll_rules (8 rows), income_tax_slabs (2 rows: 2083/84 single and couple, 1% up to 10,00,000).
- **Changed:**
  - journal_lines: + employee_id;
  - tax_payments: the kind check now includes ssf_deposit.
- **Accounts:** 2310 SSF payable, 2330 Gratuity payable, 6010 Trainer salaries (school), 6050 Employer SSF contribution, 6060 Gratuity, 6070 Staff bonus and festival allowance.

### Files
- **New:**
  - db/migrations/029_payroll.sql;
  - lib/db: src/schema/payroll.ts;
  - api-server: lib/payroll.ts, lib/payrollRules.ts, lib/reports/payrollReports.ts, routes/payroll.ts, __tests__/payroll7.test.ts;
  - lhc-cafe: pages/payroll.tsx;
  - docs/specs/step7-payroll.md.
- **Changed:**
  - lib/db: src/schema/index.ts, src/schema/ledger.ts (journal_lines.employee_id);
  - api-server:
    - lib/glPosting.ts, glRules.ts, ledger.ts, postingRules.ts, monthClose.ts, opcosting.ts, reportLayout.ts;
    - lib/reports/drilldown.ts, exportDocs.ts, tdsReport.ts;
    - routes/cash.ts, expenses.ts, index.ts, taxes.ts;
  - lhc-cafe: App.tsx, components/layout/Sidebar.tsx, pages/cash-drawer.tsx.

### Migration
- 029_payroll.sql: run on the server by the owner (recorded 2026-11-29). It is idempotent: tested twice on PGlite.

### Tests
- **Run on the dev machine:**
  - `pnpm test`: 64 files, 645 tests pass;
  - typecheck clean for api-server, lhc-cafe and lib/db;
  - both artifacts build.
- **One earlier test kept unchanged** by adding a journal line's employeeId only when it is set.
- **New, payroll7 (12):**
  - **The arithmetic:** the slabs (including the "slabs stop" refusal and the SST waiver), the months left, proration, overtime, gratuity, and SSF for a registered employee.
  - **Roles:** staff, supervisor and head barista get 403. The accountant cannot add employees or salaries, set a fine, approve, reopen or mark no payroll.
  - **An advance** from the drawer is counted in the drawer.
  - **The Poush draft:**
    - Ram's gross is 23,000 with TDS 230; with 5 OT hours at his rate, the gross is 24,000 and TDS 240; a fine of 100 with a reason makes the net 21,660;
    - Sita (trainer, transport not taxable) has TDS 300 and net 31,700;
    - Hari (10 of 30 days) has a basic of 5,000.
  - **The salary expense** is refused.
  - **The month end** does not post before approval. Approval is refused until gratuity_rate and the 2083/84 slabs are confirmed.
  - **The PY entry:**
    - debits: 6000 29,000, 6010 32,000, 6060 4,581.50;
    - credits: 2300 58,310, 2250 590, 1350 2,000, 2330 4,581.50, 4200 100.
    - The TB, P&L and BS agree, and the TDS report lists the salary TDS and agrees with 2250.
  - **Reopen and approve again** (Hari's overtime 2 h at 250, so TDS 55 and net 5,445): the next day reverses (JV) and reposts. The TB then shows 2300 58,805 and 2250 595.
  - **Payments:**
    - PV and CV numbering;
    - the drawer counts 31,700;
    - an overpayment is refused (Rs 3,445 still owed);
    - a reopen is refused once paid;
    - the register totals.
  - **Deposits:** the TDS suggestion is 595, and 600 is refused. The SSF deposit is refused because nothing is owed. The SSF report notes that nobody is registered.
  - **The advance void** is refused once recovered. Magh's month review shows the payroll blocker, which is gone after "no payroll". The drill-down and the six exports work.
  - **Migration 029** runs twice.
- **Not run:** the screens in a browser; anything against production.

### Decisions and open questions
- **Overtime counts as regular pay** in the TDS projection. The festival allowance, bonus and arrears count once.
- **Fines and other deductions** go to 4200 Other income (the accountant to confirm).
- **For the accountant to confirm** on Payroll > Rules before the first approval:
  - gratuity 8.33% (and the festival rule if used);
  - the 2083/84 slabs, adding the higher slabs and checking the couple slab;
  - the salary TDS rate.
- **Gratuity is paid on leaving with a JV** (Dr 2330 / Cr bank). There is no gratuity payout screen.

## 2026-11-29 (i): Migration 029 recorded as run
- The owner ran 029_payroll.sql on the server. CLAUDE.md and HANDOFF.md updated (moved to "Applied on the server"). Docs only; no code or SQL change.

## 2026-11-29 (j): 7-fix, salaries hidden from the drawer roles
- **The leak:** GET /cash/day returned staffCash (each salary or staff advance paid from the drawer, with the employee's name, the voucher and the amount) to every drawer role: admin, accountant, supervisor and head barista.
- **The fix:**
  - the admin and accountant still get the rows;
  - every other drawer role gets `staffCash: []` and only `staffCashTotal`;
  - the expected cash is unchanged for everyone;
  - the Cash Drawer page shows "Salaries and staff advances Rs X", and the voucher numbers only when the rows are there.
- **Checked:**
  - GET /cash/history returns the drawer day rows only (no payroll field);
  - every other route that carries payroll data refuses other roles: all /payroll routes, the Day Book, ledgers, TDS payable, the drill-down, the day review and month close, the exports, and the costing and profit routes;
  - menu costing's per-dish overhead (which includes salaries in total) is already stripped for other roles by hideCosts.
- **Roles:** there is no "cashier" role. The counter roles with drawer access are the supervisor and the head barista; staff are refused the drawer (403).
- **Files:** artifacts/api-server/src/routes/cash.ts, artifacts/lhc-cafe/src/pages/cash-drawer.tsx, artifacts/api-server/src/__tests__/payroll7.test.ts.
- **Migration:** none.
- **Tests:** a new payroll7 test, after a drawer salary and a drawer advance:
  - for the supervisor and the head barista: /cash/day gives the total only and no row, and the same expected figure as the accountant;
  - no response they can read contains an employee name or a pay row;
  - 17 payroll, ledger, report, drill-down, export and costing routes give them 403;
  - staff get 403 on the drawer.
  - The test fails without the fix (checked) and passes with it. Full run: `pnpm test` 64 files, 646 tests pass; typecheck clean for api-server and lhc-cafe. Not run: the screen in a browser.

## 2026-11-29 (k): Step 8 plan, owner live view (FOR APPROVAL, not built)
- docs/specs/step8-owner-live-view.md:
  - what exists;
  - a one-screen Owner page (phone first, 60-second refresh);
  - 17 "needs attention" items with links;
  - roles enforced by the API (one summary endpoint, sections left out per role);
  - a 45-second in-memory cache, with the heavier parts cached for 10 minutes;
  - a daily summary email via the existing Resend set-up;
  - optional hardening;
  - tests and 10 questions.
- No code and no migration.

## 2026-11-29 (l): Room stays, a guest name typed wrong can be corrected
- **Owner's request:** a name typed wrong at check-in can be changed later.
- **The change:** PATCH /stays/:id accepts guestName (admin, supervisor, reception; open stays only). It renames the guest's record, and the stay history records an "edited" row (field guestName, old and new).
- **The rules:**
  - only a hotel guest is renamed. A stay on a loyalty member (matched by phone) is refused: change the member's name on the Loyalty page;
  - the rename is refused once a tax invoice (TI-) is issued in that name, because the buyer's name on it must not change.
- **The screen:** Room Stays > Change shows the guest name, editable for a hotel guest.
- **Files:** artifacts/api-server/src/routes/stays.ts, artifacts/lhc-cafe/src/pages/stays.tsx, artifacts/api-server/src/__tests__/guests3f.test.ts.
- **Migration:** none. The history uses the existing "edited" event.
- **Test:**
  - the rename and its history row;
  - staff get 403; an empty name is refused; an unchanged name writes nothing;
  - a member's stay is refused.
  - The test stay is cancelled again so room 108 stays free for the tests that follow.

## 2026-11-29 (m): Step 8, the owner live view
Plan: docs/specs/step8-owner-live-view.md (approved as recommended). As built: section 10.

### Delivered
- **The Owner page** (/owner, phone first; the admin's start page):
  - today so far by payment mode, against the same weekday last week;
  - the drawer and the banks (as posted, plus "since posting");
  - owed to LHC and what LHC owes this week;
  - school fees, rooms today, stock and items not selling;
  - the profit estimate;
  - "needs attention" (A1 to A17) with links.
- **Refresh:** every 60 s, with an ETag.
- **Roles enforced by the API:**
  - the admin sees everything (with the backup);
  - the accountant sees the money;
  - the supervisor sees today, the drawer total and stock;
  - the head barista sees the supervisor's sections plus the school.
  - Everyone else gets 403. No salary, payroll item or employee name reaches the supervisor or head barista.
- **Performance:** a 45-second cache per role, 10 minutes for the slower figures (cleared by any change), 2 minutes for profit. The day review, the full VAT return and exports are never called.
- **The daily summary email** (GET /alerts/daily-summary?secret=…, for the same external cron as the low-stock email).
- **The Dashboard** now uses the Nepal day. This removes the known limit.
- **Hardening:**
  - /accounts/customers is limited to the roles that pick customers, with no phones for staff;
  - the QR loyalty tokens are in headers, and redemptions only answer for the signed-in member;
  - a soft warning when a receipt's TDS is above the default rate.

### Files
- **New:**
  - api-server: lib/owner.ts, routes/owner.ts, __tests__/owner8.test.ts;
  - lhc-cafe: pages/owner.tsx.
- **Changed:**
  - api-server: app.ts, routes/index.ts, routes/dashboard.ts, routes/opcosting.ts (netDaily exported), routes/accounts.ts, routes/public.ts, routes/receivables.ts, __tests__/qrSession.test.ts (a new test added; the earlier ones are unchanged);
  - lhc-cafe: App.tsx, components/layout/Sidebar.tsx, contexts/auth.tsx, pages/public-order.tsx, pages/receivables.tsx.

### Migration
- None.
- **Optional server settings:**
  - BACKUP_STAMP_PATH (the backup time file);
  - OWNER_STALE_DAYS (14);
  - the daily email needs CRON_SECRET and ADMIN_ALERT_EMAIL, already used by the low-stock email.

### Tests
- **Run on the dev machine:**
  - `pnpm test`: 65 files, 657 tests pass;
  - typecheck clean for api-server and lhc-cafe;
  - both artifacts build.
- **New, owner8 (9):**
  - **The Nepal day:** 00:10 am and 11:50 pm in, 11:55 pm the day before out. The modes come to cash 800, QR 200, card Nabil 1,000 and credit 400; total 2,400 in 4 orders; NC excluded. Against last week: +1,200, +100%. The Dashboard shows the same day, and its sales-by-day labels are Nepal dates.
  - **Roles:** the exact JSON keys for the admin, accountant, supervisor and head barista. Staff, the head chef and reception get 403. The supervisor's summary has no profit, money owed, salary or customer name.
  - **Needs attention:** per role (the backup only for the admin; the supervisor A13 and A14; the head barista none here).
  - **The sections:** owed to LHC, stock below minimum, items not selling, the drawer total only, banks.
  - **The backup stamp:** fresh hides A15, and 30 hours old turns it red.
  - **The cache:** the same summary within 45 s, 304 with the ETag, rebuilt after 45 s.
  - **The daily email:** a wrong secret gets 403; with no address it skips; it is sent (mocked) with no salary detail.
  - **7.1:** the head chef gets 403, and staff get no phone.
  - **7.3:** TDS above the default rate gets 409, then saves when confirmed.
- **New in qrSession (1):** the header tokens work, a forged one gets 401, and redemptions by a customer id without a sign-in get 401.
- **Not run:** the Owner page on a phone; the real email (Resend is mocked); anything against production.

### Decisions
- **The /loyalty/me query form** is still accepted for one release, so phones with the old page keep working (spec 10, deviation from 8).
- **"Not selling"** is a server setting (OWNER_STALE_DAYS), not a screen setting.

## 2026-11-29 (n): 8-fix, one broken part never breaks the owner view
- **The change** (lib/owner.ts): build() and attention() run each section and each "needs attention" item through safely(label, fn). A failure:
  - logs the real error on the server with the section name ("owner view: a section failed");
  - returns that section as `{ error: true }`, or skips that item;
  - adds a red "Part of this view could not be loaded: <names>" item (code A0), for the admin only.
  - The rest of the summary still loads.
- **The Owner page** shows "Could not load this part" in the card of a failed section instead of breaking the page.
- **Files:** artifacts/api-server/src/lib/owner.ts, artifacts/lhc-cafe/src/pages/owner.tsx, artifacts/api-server/src/__tests__/owner8.test.ts.
- **Migration:** none.
- **Tests** (owner8, 2 new):
  - **A broken section:** with the stock table renamed for the test:
    - the admin's summary is 200 with stock `{ error: true }`, today, owed, drawer and the other items still there, and the notice "Part of this view could not be loaded: stock, low stock";
    - the supervisor gets 200 with stock `{ error: true }` and no notice;
    - after the table is back, no notice.
  - **A5 to A8 and A10 against a real database:** VAT on from 2026-12-16, two employees (one in SSF), and a batch that started on 10 Jan with its fee unpaid.
    - A8 shows "The payroll for Poush 2083 is not approved".
    - After the rules are confirmed and the payroll approved, A8 is gone and these show: A5 "TDS for Poush 2083 to deposit: Rs. 200.00" (the SSF member's first slab is waived), A6 the VAT return not filed, A7 SSF to deposit, A10 fees overdue.
    - School shows 1 batch running. The head barista sees only A10.
    - The supervisor sees none of these and no employee name.
- **Results:** `pnpm test` 65 files, 659 tests pass; typecheck clean for api-server and lhc-cafe.

## 2026-11-29 (o): Whole-system audit (security, correctness, load, accessibility), findings fixed
- **Skills used:** ponytail-audit, security-audit, production-audit, impeccable (audit and detector).
- **The prod-like copy:** PGlite with every migration 013 to 029, seeded through the real routes (opening balances, a course, a batch, an admission, an employee and salary, a payroll draft) and one login per role. Nothing touched production.
- **The sweep (__tests__/routeSweep.test.ts):**
  - every GET route (about 200) for all 7 roles: no 5xx;
  - every write route as the admin, with an empty body and with junk: no 5xx.
  - The per-role readable list is written only with ROUTE_SWEEP_REPORT=1.

### Fixed
1. **The role comes from the database** (middlewares/auth.ts). The token's role was used, so a demoted user kept the old powers for up to 8 hours. A role change now also logs the person out.
2. **Menu and table set-up are admin and supervisor only, in the API** (routes/menu.ts, routes/tables.ts). Any login could change prices, delete items or edit recipes before. Marking an item sold out stays open to every role.
3. **Order lines are checked** (lib/orderItems.ts) on the till and the QR page. A negative quantity took money off a bill, a fractional one crashed, and a non-list crashed. The QR page also refuses items taken off the menu.
4. **The NC bill print escapes every typed value** (pages/orders.tsx). The print frame shares the app's origin, so HTML in a name could have run with the admin's session.
5. **The cron routes need CRON_SECRET to be set** (routes/alerts.ts). With it unset, anyone could trigger the low-stock email.
6. **Users** (routes/auth.ts):
   - a new password needs 6 characters;
   - roles must be real;
   - an empty edit, or a non-text login, is a 400 (it crashed before);
   - you cannot delete yourself or the last admin;
   - a login with attendance history is disabled (kept) instead of deleted, because the delete cascaded its punches away.
   - The Users page no longer says "User deleted" when the server refused.
7. **Manual loyalty points must be a whole number** (routes/loyalty.ts). "100" + "50" made 10050 points before. The total cannot go below 0.
8. **A sold menu item, a category with items and a table with history are kept** (deleted before, which left old bills pointing at nothing and could block posting). The table is set inactive, and the table lists show active ones only.
9. **One JSON error handler** (app.ts): no stack trace in an error page, and the real error goes to the log. A CORS refusal is a 403.
10. **The body check no longer refuses everyday text** (middlewares/sanitize.ts): "Phone = 9841", "Bonus = 500" and "Donation = 500" were "disallowed content". HTML event handlers are still refused.
11. **Bad ids are a 400, not a 500:**
    - an impossible BS month on the month review (routes/gl.ts);
    - NaN ids on school batches and admissions, payroll payments and advances;
    - empty or junk menu, category, recipe, loyalty and table-name edits.
12. **The health check reaches the database** (routes/health.ts), and deploy.sh fails when it does not answer and installs with --frozen-lockfile.
13. **Accessibility:** 34 icon-only buttons got labels (screen readers said only "button"), and pinch-zoom is allowed again (index.html had maximum-scale=1).
14. **Test timeout:** posting tests could pass 5 s when the suite ran in parallel. The vitest default is now 20 s.

### Files
- api-server:
  - app.ts, middlewares/auth.ts, middlewares/sanitize.ts;
  - routes: alerts, auth, gl, health, loyalty, menu, orders, public, school, tables;
  - lib/orderItems.ts (new), lib/payroll.ts;
  - vitest.config.ts;
  - __tests__/routeSweep.test.ts and __tests__/auditFixes.test.ts (new).
- lhc-cafe: index.html, pages/orders.tsx, pages/users.tsx, and aria-labels in App.tsx, Sidebar.tsx, cash-drawer, expenses, inventory, loyalty, menu, pos, purchase-bill, staff, tables and users.
- deploy.sh.

### Migration
- None.

### Tests
- `pnpm test`: 67 files, 673 tests pass. Typecheck clean for api-server and lhc-cafe. Both artifacts build.
- **New:** the 2 sweep tests, and 12 audit regression tests (one per confirmed finding).

### Not done (recommendations)
- **CI:** there is no GitHub Actions workflow, so tests run only on the dev machine.
- **Customer details by role:** staff and the head chef can read loyalty customers' phones and emails (Loyalty page). This is the owner's decision.
- **The login token** sits in localStorage, so any future XSS could read it. An httpOnly cookie would be stronger, as a larger change.
- **One cosmetic:** the impeccable detector flagged a side accent border on the QR page.

### Not checked
- The screens in a real browser.
- Production data and server settings (NODE_ENV, firewall, Cloudflare).
- Load beyond one café.

## 2026-11-30 (p): Usability and security review on a running copy, every role
- **Skills used:** impeccable (critique, audit, detector), hallmark (the design lens only, no redesign), security-audit with the web-perimeter checks, ponytail-audit, production-audit.
- **The running copy:**
  - __tests__/zzDevServer.test.ts runs only with DEV_SERVER=1: PGlite, every migration, a realistic café day seeded through the real routes, one login per role (password Test@12345), the API on port 3999;
  - the Vite dev server was pointed at it;
  - about 60 screenshots at phone (390 px) and laptop (1366 px) sizes for admin, accountant, supervisor, staff, head barista and reception, through headless Edge (no new dependency);
  - no page scrolls sideways on a phone.

### Fixed: bugs found on the screens
1. **The Dashboard showed the wrong sales.** Rs 1,410 from 1 order against the Owner page's Rs 4,810 from 5. It counted only orders the kitchen had marked completed. It now uses the paid bills of each Nepal day (the Collections arithmetic), and so does its weekly chart.
2. **Busy times logged staff out.** Every café device shares one public IP, and the limit was 120 requests a minute per IP: four tills on Active Orders (a refresh every 2 seconds) used it up. A 429 then logged the user out, and so did any server restart during a deploy (seen on the copy).
   - Limits are now per login (300 a minute) and per QR table session (60), with a 3,000 a minute per-IP ceiling.
   - The app logs out only on a real 401.
3. **Payroll hung on "Loading…"** when there was no BS month yet (before the ledger start). It now says why, and that employees can already be added.

### Fixed: usability
4. **The sidebar's 22 links are in five groups** (Today, Stock & menu, Money, People & school, System). The current link is marked for screen readers, and roles read "Head barista", not "head_barista".
5. **The top bar names the page you are on** (it always said "LHC Cafe").
6. **Till cards with no photo are compact:** 10 items per phone screen instead of 4. Every card works from the keyboard (Enter or Space), and the info button has a label.
7. **The Dashboard header** no longer runs the title over the date on a phone.
8. **"Net profit Rs. 0" in green** when nothing could be costed now shows "—" with "Not worked out yet".
9. **The admin's System Health panel** no longer shows a 0.5 GB "Neon free tier" bar (the database is on the server PC) or the old Render and Railway links.
10. **Chart of Accounts** dropped a stale developer note ("step 3a … comes in 3b and 3c").
11. **School, Payroll and Owner** use the same page title style as the other pages.

### Fixed: security
12. **Standard security headers on every API answer:** nosniff, no framing, no referrer, a CSP of default-src 'none' and HSTS. No "X-Powered-By: Express".
13. **The frontend (vercel.json)** cannot be framed (clickjacking), and sends nosniff, a referrer policy and a permissions policy.
14. **vercel.json's /api fallback** pointed at an old Railway address. If VITE_API_BASE were ever missing, logins would have gone to an abandoned host. It now points at api.sulimhadurbar.com.
15. **The login lockout** is per username from one network (5 failures in 15 minutes), plus 30 per IP. Before, five wrong passwords by anyone in the café locked everyone out.

### Files
- api-server:
  - app.ts, middlewares/rateLimit.ts, routes/auth.ts, routes/dashboard.ts;
  - tests: __tests__/auditFixes.test.ts (+3 tests) and __tests__/zzDevServer.test.ts (new; skipped in pnpm test).
- lhc-cafe:
  - vercel.json, App.tsx, contexts/auth.tsx, components/layout/Sidebar.tsx, components/ProfitTodayCard.tsx;
  - pages: dashboard, pos, payroll, school, owner, chart-of-accounts.
- .gitignore (the local audit outputs).

### Migration
- None.

### Tests
- `pnpm test`: 67 files, 676 tests pass (the dev-server harness is skipped).
- Typecheck clean for api-server and lhc-cafe. Both artifacts build.

### Recommendations, not done
- **Dates:** tables show AD dates (2026-11-29) while the Owner page shows BS. Showing BS beside AD on the main lists would suit staff better, but it touches many screens.
- **Passwords:** the minimum is 6 characters. Raise it to 8 or more and ask the admin to reset the weak ones.
- **The login token** in localStorage: an httpOnly cookie would be stronger (a larger change).
- **CI:** no GitHub Actions workflow yet.


## 2026-11-30 (q): Stays-fix: renaming a guest never changes another room's guest

Two rooms checked in with the same phone share one guest record, so renaming the guest from one room renamed the other room's guest as well.

### What changed
1. **Rename on a guest used by one stay only:** unchanged; the record is renamed in place.
2. **Rename on a guest used by another stay too** (any status, so a closed earlier stay counts): the shared record is not touched. In one transaction a new hotel guest is made with the new name (no phone, no email), this stay points at it, and this stay's unpaid orders on the old guest move to it. The phone, email and points stay on the original. The stay history gets one "edited" row: field guestName, old, new, oldCustomerId, newCustomerId, "split from a guest shared with another room". The other stays' histories get nothing.
3. **Refused** when this room already has a paid extra on the old guest or its bill was printed: "This room's bills are already in <old name>'s account: use Wrong customer." The earlier rules still apply first: hotel guests only (members change on the Loyalty page), and never once a tax invoice is in that name.
4. **Check-in:** a phone that matches a customer with another open stay answers 409 "This phone is already on Room X (open). Same guest in two rooms? Save anyway?" (`needsConfirm: "confirmShared"`). The Stays screen asks and sends again with `confirmShared: true`. A member or guest with no open stay checks in without the question.

### Files
- api-server: routes/stays.ts; tests: __tests__/staysFix.test.ts (new, 7 tests).
- lhc-cafe: pages/stays.tsx (the check-in confirm).
- CLAUDE.md (Room stays decision).
- Tables touched: loyalty_customers (insert), room_stays.customer_id, orders.loyalty_customer_id (unpaid only), stay_events. No migration.

### Tests
- staysFix: 409 and confirm; a member with no open stay; the split (other room unchanged, phone and points on the original, unpaid orders move, the other room's order does not, history row); Guests tab and Receivables show both names; refused after a paid extra and after a printed bill; rename in place for a single stay; a closed earlier stay counts as shared.
- pnpm test, both typechecks and both builds: see below.

### Open question
- Check-in still uses the matched record's name, not the name typed, when the phone matches (as before). If reception types a different name for a matched phone, it is not saved; they can rename after check-in, which now splits safely.

## 2026-11-30 (r): The accounts checked end to end on a month of dummy data; stock kept to 4 decimals

The owner asked whether the accounting was checked for every function with realistic dummy data. It had not been: the review looked at the screens, but never posted days, closed a month or checked the books against each other. The ledger starts on Poush 1, 2083 (16 Dec 2026), so this was run with the clock moved forward.

### The run (__tests__/accountsMonth.test.ts, new, part of pnpm test)
Poush 2083 on the real routes, PGlite with every migration (001-030), one login per role. Each step is a real request; any refusal fails the test with its message.
- **Opening:** the system's stock filled in, banks and equipment typed in, owner's capital, the difference to 3050, confirmed by the admin.
- **Sales:** cash, QR, a cash and card split, HBL card, credit to a member, a Sulimha machine, complimentary (NC), and a Rs 0 loyalty reward bill.
- **Drawer and suppliers:** the drawer is Rs 20 short (to 7050); petty cash; a purchase on credit; a cash purchase from the drawer.
- **Next morning:** each day is posted the next morning, as the accountant will.
- **Settlements:** card, QR and Sulimha (fees to 7000).
- **Receivables:** a receipt by bank with 1.5% TDS withheld (to 1460); an item-wise credit note.
- **Room stay:** breakfast billed to Sulimha at Rs 800; an extra paid in cash at check-out.
- **Stock:** waste; a stock count (to 5150); a debit note for returned milk; the dairy paid online.
- **Expenses:** rent by bank; a plumber with 15% TDS. An internet bill entered twice is voided after its day was posted: reversed on the day of the void.
- **School:** an admission and a fee receipt, earned to 4100 over the course. Once VAT is on, a second student pays a VAT fee in full, withdraws after 5 of 15 days, gets a credit note and is refunded the rest by bank.
- **VAT:** switched on from Poush 6. A VAT sale, a VAT credit sale and a VAT purchase bill (input VAT).
- **Payroll:** three employees; the rules confirmed; approved; posted on the month's last day (salaries, trainer salaries, gratuity, TDS); paid on Magh 1.
- **Month end:** every day posted and locked; Poush closed.
- **Magh:** the TDS deposited; the VAT return filed (a credit carried forward); a Poush VAT invoice cancelled (negative VAT in Magh).

### What is checked (expected figures worked out by hand from the bills, not from the code)
- **The statements:**
  - the trial balance balances;
  - the Balance Sheet balances;
  - the P&L net profit equals the Balance Sheet's current-year profit.
- **Each income and cost account:** 4000, 4010, 4020, 4100, 4900, 4950, 5000, 5010, 5100, 5150, 5200, 5300, 6000, 6010, 6060, 6100, 6300 (0 after the void), 6700 and 7050.
- **Cash and machines:**
  - cash (1100) equals the drawer's last counted closing;
  - the card, QR and Sulimha receivables (1250, 1260, 1270, 1280) are all 0 after settlement.
- **Control accounts equal their registers:**
  - 1300 = the customer balances, and 2100 = the supplier balances;
  - 2250 = the TDS payable report;
  - 2200 and 1450 = the VAT return;
  - 2350 = the advance course fees report;
  - 2300 and 2330 = the payroll register;
  - 1460 = the TDS a customer withheld.
- **Stock:** 1400 and 1410 equal the stock on hand at cost.
- **After Magh:** the TDS and salaries are cleared to 0, and the VAT credit carries forward.

### Bug found and fixed: stock kept to 2 decimals
- **The problem:** inventory_items.current_stock was numeric(10,2), while recipes use 4 decimals. A latte's 0.018 kg of beans took 0.02 kg off the stock, 11% too much on every coffee, while the ledger posted the exact cost. The stock and the inventory accounts drifted apart on every sale. In the run, beans were Rs 24 apart after 20 coffees. The monthly count would have shown it as stock missing (5150).
- **The fix:** migration **030_stock_precision.sql** widens current_stock, min_stock_level and inventory_logs (change, before, after) to numeric(12,4), like the purchase bills already are. It only widens: existing values stay as they are. It has **NOT been run on the server**; the owner runs it. Schema: lib/db/src/schema/inventory.ts. The screens already show stock to 1 decimal.
- **Earlier drift:** stock rounded before 030 is not corrected by it; the first stock count corrects it as usual.

### Other findings (no change needed)
- **An expense category the screen never offers:** the API accepts it, then posting blocks it with a clear message ("has no account"). The screens send only the listed categories.
- **The local copy for the earlier review** ran only migrations 013 and later, so the card machines (003, 009) were missing there. zzDevServer now runs every migration, as the server has.
- **Things that looked wrong but were correct:**
  - the fee credit note is 16,666.67 + 13% VAT on that = 18,833.34 (VAT on the rounded taxable amount);
  - a VAT course fee invoice made after the switch-on carries VAT.

### Files
- db/migrations/030_stock_precision.sql (new, not run).
- lib/db/src/schema/inventory.ts.
- api-server tests: __tests__/accountsMonth.test.ts (new, 10 steps), __tests__/zzDevServer.test.ts (every migration).
- docs/HANDOFF.md (030 under "Not yet applied").

### Not covered by the run (covered by their own tests)
Wrong-customer move, staff advances, opening supplier bills, receipt and debit note voids, day and month reopen, and the Sulimha HBL machine.

## 2026-11-30 (s): The money screens made easier to read (usability, every accounting page checked on a running month)

The month of dummy books from (r) was served locally (DEV_SERVER=1 on accountsMonth.test.ts, port 3999). Every money page was screenshot as the accountant at laptop and phone size, and reviewed with impeccable's critique and audit lenses. Nothing was removed; only how things read and where links lead changed.

### Fixed
1. **Links into the Chart of Accounts opened the wrong tab (bug).**
   - The page always opened on "Post a day" and ignored `?tab=`.
   - The Owner page's "month not closed" link said `tab=close` (the tab is `month`).
   - Now the page opens the tab in the link, and the link says `tab=month`.
2. **Posted entries showed bare account codes.** The posting screen showed "1200", "2250"; it now shows "1200 Bank - Nabil", "2250 TDS payable" (in the entry lines and the day's totals).
3. **The Owner page's "Needs attention" items did not look clickable.** Each one that has a page now shows "Open →".
4. **Approved payroll still looked editable.** An approved (or no-payroll) month showed greyed input boxes that could not be typed in. It now shows the figures as text; the admin's Reopen is unchanged.
5. **BS dates on the money lists.** Cash Drawer (recent days, "carried from"), Receivables (oldest due, due dates), Settlements (sales day) and Expenses (date) show the BS date first with the AD date small beside it. One shared helper: lhc-cafe/src/lib/bsDate.ts.

### Not changed (recommendations)
- **Daily posting** stays a tab of the Chart of Accounts. The Owner page's links now reach it directly, so no new menu item.
- **Date pickers** show the browser's own format (mm/dd/yyyy on an English-US browser). A BS date picker is a bigger change.

### Files
- lhc-cafe:
  - components/PostDay.tsx;
  - pages/chart-of-accounts.tsx, owner.tsx, payroll.tsx, cash-drawer.tsx, receivables.tsx, settlements.tsx, expenses.tsx;
  - lib/bsDate.ts (new).
- api-server: lib/owner.ts (the A3 link).
- api-server tests: __tests__/accountsMonth.test.ts can serve the month (DEV_SERVER=1).

## 2026-11-30 (t): Speed: the open orders only, batched queries, gzip, the preflight remembered, the Speed card

The owner's earlier speed plan (a Speed card plus a direct café-network route) was checked against the code first. The code had bigger, cheaper problems, fixed here. Then the plan's Speed card and the optional route were added.

### Found and fixed
1. **Active Orders downloaded the whole order history every 5 seconds, on every device.** `GET /orders` with no filter returns every order ever taken; the screen then dropped the completed and cancelled ones. It now asks `GET /orders?active=1` (the same open orders, filtered on the server) and keeps its cache key, so every refresh after a change works as before. On 6 months of history (30,000 orders): 8 open orders in about 100 ms.
2. **3 extra queries per order.** The lines, corrections and cancelled KOTs were fetched one order at a time. They are now 3 queries for the whole list, in parts of 5,000 orders. The payment step is chunked too: a 30,000-order list crashed it (500).
3. **The Order Log opened on the whole history.** With no date chosen, it now shows the last 30 days (`?from=`), and "Show all history" loads everything as before.
4. **The Order Log's date filter used the server's UTC midnight (bug).** An order at 12:35 am Nepal time showed on the day before. It now uses the Nepal day (dayRangeUtc).
5. **Replies were not compressed.** Every reply left the café's internet line at full size. They are now gzipped (express `compression` 1.8.1, the one new dependency): JSON shrinks 80 to 90% on the upload, often the café's slowest link.
6. **The browser's permission check (CORS preflight) was forgotten after 5 seconds.** Every call carries an Authorization header, so Chrome asks first (OPTIONS). With no maxAge it remembered the answer for 5 s, so most taps went through the tunnel twice. Now `maxAge: 7200` (Chrome's cap).
7. **Background polling.**
   - The admin's stock-request card checked every 5 s, hidden or not. It now checks every 15 s, and only while the page is in view.
   - The menu-gaps and server-stats cards also pause while hidden.
   - The new-order and table-request sounds still check every 5 s (a kitchen tablet must hear them).
   - Moving between pages reuses data loaded in the last 10 s (React Query staleTime). A change still refreshes at once.

### From the owner's plan, added
- **The Speed card** on the admin's Dashboard (components/ConnectionSpeedCard.tsx). It shows:
  - this device to the server, typical and worst of 5;
  - the café-network route, once set up;
  - the database;
  - the server calling itself, directly and through the tunnel;
  - the slowest API calls since the last restart, timed for every route in app.ts (lib/slowLog.ts), not only orders and inventory.

  It tests once on opening and on "Test again", not every minute.
- **API:** `GET /api/speed/ping` (public, tiny) and `GET /api/speed/server` (admin only) in routes/speed.ts.
- **The optional café-network route** (lib/apiRoute.ts):
  - it does nothing unless VITE_LAN_API_BASE is set in Vercel;
  - the API now answers Chrome's private-network check (Access-Control-Allow-Private-Network);
  - the steps are in docs/SPEED.md, including Chrome's one-time "devices on your local network" prompt.

### Files
- api-server:
  - app.ts, routes/orders.ts, routes/index.ts;
  - routes/speed.ts and lib/slowLog.ts (new);
  - package.json (compression, @types/compression).
- lhc-cafe:
  - App.tsx, main.tsx;
  - pages/orders.tsx, order-log.tsx, dashboard.tsx;
  - components/StockRequestsCard.tsx, MenuGapsBanner.tsx, ServerStatsCard.tsx;
  - components/ConnectionSpeedCard.tsx and lib/apiRoute.ts (new).
- lib:
  - api-spec/openapi.yaml, api-client-react generated types, api-zod generated params (active, from);
  - pnpm-lock.yaml.
- docs/SPEED.md (new).
- No migration for (t).

### Tests
- __tests__/ordersPerf.test.ts (new):
  - 30,000 orders: ?active=1 is the 8 open orders, fast;
  - the full list is complete, in batches, gzipped;
  - ?date= is the Nepal day.
- __tests__/speed.test.ts (new):
  - the preflight is remembered for 7200 s and answers the private-network check;
  - ping is public; the server test is admin only; ids are folded into ":id" in the slowest list.

### Open
- **The tunnel's own delay:** the Speed card on a café device will show it. If it is still above about 250 ms, set up the café-network route (docs/SPEED.md).

## 2026-11-30 (u): deploy.sh health check waits for the API
- The first deploy of 2026-11-30 printed "❌ Health check failed" while the API was still starting (it answered a few seconds later). deploy.sh now tries /api/healthz every 2 s for up to 30 s before failing. File: deploy.sh. No migration, no tables.
- Server notes from the same deploy: migration 030_stock_precision.sql applied by the owner on 2026-11-30 (to be recorded as run once the owner confirms). Running as root, `psql -f ~/file.sql` cannot read /root (feed the file with `<`), and git needs `safe.directory /mnt/e/lhc_cafe`.

## 2026-11-30 (v): retire a sold menu item; remove single items from an active order
Owner's request, approved as recommended with: retiring a sold item is admin only; Cancel KOT always puts the stock back; removals on the Owner page.
- **Retire (menu):** DELETE /menu-items/:id still deletes an item never sold; a sold one answers 409 `needsRetire`. POST /menu-items/:id/retire (admin; replacement on the menu, reason; refused while the item is on an unpaid order) sets retired_at/by/reason, replaced_by_id and isAvailable false; POST /menu-items/:id/restore (admin) brings it back. Retired items: out of the POS (available=true) and QR menu, menu warnings, costing lists and the menu count; refused on a new order; kept in GET /menu-items (with replacedByName, for the Order Log) and shown on the Menu page under "Retired items" with Bring back. Top items label "Latte (retired, now Latte New)". A retired item cannot be marked available.
- **Remove an item:** POST /orders/:id/items/:itemId/remove { quantity, reason, wasMade } (admin, supervisor, head barista; unpaid bills only). Only the admin takes the last item off a KOT; nobody empties the bill this way (cancel the order). Not made: the recipe and prep waste go back to stock. Made: stock stays used and becomes Waste Log rows with no order, which the day's posting takes to 5100. The KOT's prep-waste rows shrink by the removed quantity either way. Kept in order_kot_cancellations (kind 'item'); Active Orders has Remove on each line (quantity, reason buttons, "Was it already made?") and shows the history; the Order Log shows it.
- **Owner page:** "Removed today" (admin only): removals and KOT cancels per person, count and amount.
- **Not as recommended:** removing an item from a bill that already has a discount or loyalty reward is refused instead of recalculating the discount (the % or reward was worked out on the old items and is not stored per item). Remove items before giving the discount.
- Files: db/migrations/031_menu_retire_item_removal.sql (NOT run), lib/db schema menu-items.ts and order-kot-cancellations.ts, routes/menu.ts, routes/orders.ts, routes/dashboard.ts, routes/opcosting.ts, lib/owner.ts; web pages orders.tsx, order-log.tsx, menu.tsx, inventory.tsx, owner.tsx; tests menuRetireRemoveItem.test.ts (new, 12), auditFixes and owner8 updated.
- Tests: pnpm test 72 files, 710 passed, 2 skipped; api and web typecheck clean; both build. Not checked by eye in a browser.

## 2026-12-01 (w): migrations 030 and 031 recorded as run
- The owner ran 030_stock_precision.sql (2026-11-30, column check: numeric(12,4)) and 031_menu_retire_item_removal.sql on the server, after backups, and deployed (main at 6834248 Merge menu-retire-item-removal). Recorded in CLAUDE.md and docs/HANDOFF.md ("Applied on the server"); nothing is waiting to be applied. Docs only, no code or tables.

## 2026-12-01 (x): fix-pack (no migration)
1. **Remove item** (routes/orders.ts, POST /orders/:id/items/:itemId/remove): inside the transaction the order row is locked (SELECT … FOR UPDATE) and checked again (unpaid, not cancelled, no discount, the line still there with enough quantity, the last-item rules); the total is lowered in SQL (`GREATEST(0, total_amount - amount)`) instead of writing a value worked out before the transaction. A changed line answers 409 "This item changed on the bill meanwhile". Tests: a KOT added mid-removal is kept; a line shrunk mid-removal is refused.
2. **Audit fixes:**
   - routes/public.ts: POST /public/session/start refuses an inactive (deleted) table and deletes its sessions; resolveSession ends a session whose table is inactive (session/validate says "ended", not "idle"). Set up again (POST /tables reactivates it), the table works. Test in qrSession.test.ts.
   - routes/auth.ts: `randomUUID` imported from node:crypto.
   - Passwords: MIN_PASSWORD 8 (was 6), also in reset-password (was a hard-coded 6), same message everywhere; the Users page says 8. Existing passwords stay valid (login never checks the length). Tests in auditFixes.test.ts.
3. **Stays rename split** (routes/stays.ts): when the guest is shared with another stay, the tax-invoice check looks only at this stay's bills (orders.room_stay_id); not shared, any tax invoice of the guest still blocks. Tests for both in staysFix.test.ts.
4. **GET /orders:** a non-empty `date` or `from` that is not a real YYYY-MM-DD day answers 400 "Enter the date as YYYY-MM-DD" (was ignored, or failed on an impossible day). Test in menuRetireRemoveItem.test.ts.
5. **docs/SPEED.md:** the café-network route needs an https URL with a trusted certificate (an HTTPS page cannot call plain http).
- Files: routes/orders.ts, routes/public.ts, routes/auth.ts, routes/stays.ts, lhc-cafe pages/users.tsx, docs/SPEED.md; tests menuRetireRemoveItem, staysFix, qrSession, auditFixes. No tables, no migration.

## 2026-12-01 (y): step 10 plan v2, and H1 built (reservations, calendar, housekeeping, walk-ins, USD rate)
Owner's and accountant's answers of 2026-12-01. Branch hotel-h1.
- **Plan v2** (docs/specs/step10-hotel.md, its own commit):
  - **Rooms:** the six types placed on the 12 rooms.
  - **Rates and VAT:** rates are the final price, each with "includes VAT". After Sulimha's VAT registration the VAT inside is amount × 13 / 113 (A8, confirmed). No service charge.
  - **USD:** NRB selling rate of the invoice date (A6).
  - **Housekeeping:** run by reception (Start, Done, Ready). Clean before check-in is on.
  - **Payers:** OTAs and agencies are channel rows, never LHC customers.
  - **Pages:** the Hotel page replaces Room Stays, and Sulimha Accounts is a separate page (reuse and new screens listed).
  - **Extras on the room bill (A7):** LHC's invoice names Sulimha as the buyer and is issued when the guest pays at the desk. Until then the bill is an open room charge (alerts, posting, stock check, period lock, a guest who leaves, the check-out rule; open points A7a to A7e).
  - **Sulimha's books:** start 1 Magh 2083 (2027-01-14), not enforced until H2b. What the engine ignores before that date, and what moving the date means.
  - **Links:** with breakfast, the Owner view and the email.
  - **Phases:** H1, H2a, H2b (after LHC's ledger is live and one month is closed), H2c, H3, H4.
- **Migration 032_hotel_reservations.sql (NOT run):**
  - **New tables:** `hotel_room_types`, `hotel_rooms`, `hotel_room_status_log` (insert-only), `hotel_seasons`, `hotel_rates`, `hotel_channels`, `hotel_channel_room_map`, `hotel_reservations`, `hotel_reservation_events` (insert-only), `hotel_room_blocks`, `hotel_room_nights` (unique room + night) and `fx_rates`.
  - **Columns:** `room_stays.reservation_id`, and on `hotel_settings` the times, clean before check-in, Sulimha's name, address and PAN, the books start and the room-charge warning days.
  - **Seeds:** the types and rooms, the seven channels, and the starting statuses (Occupied with an open stay, otherwise Ready).
  - **Backfill:** every open stay gets a checked-in reservation and its nights.
  - **Untouched:** no ledger, invoice, VAT or customer row.
- **API (routes/hotel.ts, lib/hotel.ts, lib/fx.ts):**
  - **Endpoints:** today, calendar, availability; reservations (create, edit, dates, move, check-in, cancel, no-show); housekeeping and the status change; blocks; setup and the settings (types, rooms, seasons, rates, channels, room-name map, hotel settings); the USD rate (list, manual entry, fetch now).
  - **The NRB job:** in src/index.ts, it refills the last 7 days at start-up and retries hourly until today's rate is stored. It never runs in tests.
- **routes/stays.ts:**
  - **POST /stays** writes a walk-in reservation and its nights in the same transaction, and refuses a room that is not Ready unless a supervisor or the admin gives a reason.
  - **PATCH** keeps the reservation in step (guests, breakfast, nights for a new check-out; 409 on a clash).
  - **Close** checks the reservation out, frees tonight onwards and makes the room Dirty.
  - **Cancel:** a walk-in is cancelled with its nights, a booking goes back to Confirmed, and the room returns to its status before check-in.
  - **GET /stays/rooms** adds each room's housekeeping status and type.
- **Access:**
  - **Reception** may use /api/hotel (middlewares/auth.ts; the message now says "Hotel page").
  - **New role `housekeeping`:** housekeeping screen only, not used yet.
- **Web:**
  - **pages/hotel.tsx (new):** Today, Rooms, Calendar, Reservations, Housekeeping, History, Guests, Settings and USD rate tabs, the booking form and the booking dialog.
  - **pages/stays.tsx** is shown inside it.
  - **Routing:** `/stays` redirects to `/hotel`; reception and housekeeping logins open the Hotel page.
  - **Labels:** the sidebar says Hotel, and the Owner tile and the folio link point to /hotel.
  - **Users page:** the housekeeping role.
- **Decisions in the build:**
  - **Tracked rooms:** housekeeping tracks rooms with a `hotel_rooms` row (all 12 after 032; a later room when the admin sets its type). Check-in and check-out leave an untracked room alone, which also keeps the existing stay tests unchanged.
  - **Past nights:** when a walk-in is entered late, a past night already held by a checked-out booking is skipped, not refused.
  - **Rates:** a booking may leave the rate empty ("to be set"); H2a will refuse to invoice it.
  - **NRB failures:** "Fetch now" answers 424 when NRB cannot be reached.
- **Tests:**
  - **New file:** hotel1.test.ts (29 tests) covers:
    - double booking, including at the same moment, and the unique index itself;
    - blocks; new dates and moves;
    - check-in opening the stay, and extending from the Rooms view;
    - check-out to Dirty, and Start → Done → Ready by reception, never automatic;
    - the Dirty-room override; a stay cancelled as a mistake (both kinds);
    - the walk-in as one transaction; the pax cap and extra bed;
    - the OTA reference per channel; rates and the admin-only typed rate;
    - cancel and no-show; insert-only histories; roles;
    - migration 032 idempotent, seeds, backfill; in-house and overstay blocking;
    - the USD parse, conversion, carried-forward flag, manual entry, fetch and NRB failure.
  - **Existing stay tests:** unchanged and passing.
  - **routeSweep:** passes; its sweep no longer reaches the network.
- **Checks:** after merging main (fix-pack) into hotel-h1, pnpm test ran 73 files: 745 passed, 2 skipped. API and web typecheck clean; both build. **Not checked by eye in a browser.**
- **Open:** the owner's O6, O13, O14 and O15 (platform room names, commissions, Sulimha's PAN, rates) and the accountant's A1 to A5 and A7a to A7e (plan section 13).

## 2026-12-02 (z): QA on a local copy of production (no migration)
Tested on a private copy: the 2026-08-30 Neon backup + Drizzle tables + migrations 002-031 replayed, 12 rooms and two open stays seeded, then 032 (ran clean, idempotent on a re-run). Every page at desktop and phone size, every tab and dropdown, 49 API edge cases, hotel flows as reception in the browser.
- Dropdowns ran off the screen and could not scroll (Order Log methods, Inventory > Stock Log ingredients, Expenses categories, every Radix Select): Tailwind v4 ignores the v3 `max-h-[--var]` syntax. All `-[--var]` classes in components/ui now use `-(--var)` (select height, calendar cell size, chart colours, animation origins).
- Phone: a long tab row pushed the whole page sideways when a far tab was chosen (Suppliers > Aging went blank). TabsList scrolls inside itself. Tables and Users headers wrap; the Users table scrolls; report selects capped at the screen width.
- Reports before the ledger start (production until 2026-12-16): every tab answered 400 ("A BS month is written like 2083-09"), the tax tabs said "Loading..." forever. The default period is the fiscal year when no month exists yet; the tax tabs say there is no month yet.
- POST /orders took any discountAmount: -50 raised the bill, "abc" gave NaN. Now 0 to the bill total, as PATCH /discount.
- A non-number id (/orders/abc, /stays/abc, /expenses/abc, /inventory/abc ...) answered 500; now 400 (orders router param + PostgreSQL 22P02 in the error handler).
- The API would not start without RESEND_API_KEY; the email client is built at send time.
- Reception and housekeeping: any other address now redirects to /hotel (the header said "Dashboard" over the Hotel page).
- Hotel: rooms sort by the trimmed name; the housekeeping card no longer shows "migration 032" as the last person.
- Chart of Accounts > Opening balances: a Badge (div) inside a p.
- Tests: qaCopy1202.test.ts (11). 756 passed, 2 skipped; both typechecks clean.

## 2026-12-02 (aa): IRD registration pack (migration 033, NOT run on the server)
Branch ird-pack (on top of hotel-h1). Owner, 2026-12-02: build the four features IRD's sample prints need; documents in English; Sulimha Durbar registers as a separate business, PAN 108826304 (also its VAT number once registered).
- **Abbreviated tax invoice (VAT Rules, Rule 17):** when VAT is on, a bill up to the limit (ledger_settings.abbreviated_invoice_limit, Rs 10,000, admin only, Chart of Accounts > settings) with no buyer named (no customer, no name, no PAN) is frozen at payment as orders.tax_invoice_kind 'abbreviated' and prints "ABBREVIATED TAX INVOICE" with no buyer lines; otherwise 'full'. A re-issued (wrong customer) invoice is 'full'. lib/salesVat.ts taxInvoiceKind.
- **Reprints "COPY OF ORIGINAL - n":** POST /orders/:id/print-log numbers each bill's reprints (bill_print_logs.copy_no, locked per bill, unique index), refuses an unpaid bill. Every reprint (tax invoice, PAN invoice, NC) prints the copy label; a cancelled bill (cancel or reissue note) prints "CANCELLED by credit note CN-... (date)". Order Log > Print log shows the copy number. Existing reprints are numbered by the migration.
- **Registers and audit trail:** Reports > Sales register, Purchase register, Audit trail, for any range of days (not tied to the ledger), Excel and PDF with a signature line (lib/reports/irdRegisters.ts, exports sales-register, purchase-register, audit-trail). The audit trail unions the new audit_log (logins, failed logins, user created/changed/disabled/deleted, password changes and resets, VAT switched on/off, the limit setting) with the documents' own who/when fields (invoices issued, reprints, corrections, removed items and KOT cancels, credit and debit notes, receipts, fee documents, purchases, supplier payments, voids, reopened days, month closes, drawer closes).
- **Insert-only:** audit_log and bill_print_logs get a trigger that refuses UPDATE and DELETE (ird_insert_only()).
- **Prints:** credit and debit notes show the BS date beside the AD date (noteDateBs from the API); the customer credit note shows the tax invoice number it refers to and the customer's PAN.
- Files: db/migrations/033_ird_pack.sql; lib/db schema (orders, bill-print-logs, ledger, audit-log, index); api-server lib/audit.ts, lib/salesVat.ts, lib/reports/irdRegisters.ts, lib/reports/exportDocs.ts, lib/debitNotes.ts, routes/orders.ts, auth.ts, gl.ts, receivables.ts, reports.ts; lhc-cafe lib/taxInvoice.ts, components/reports/IrdRegisters.tsx, CreditNoteDialog.tsx, DebitNotes.tsx, pages/order-log.tsx, reports.tsx, chart-of-accounts.tsx. Test: src/__tests__/irdPack1202.test.ts (11).
- Tables touched: bill_print_logs (copy_no, trigger), orders (tax_invoice_kind), ledger_settings (abbreviated_invoice_limit), audit_log (new).
- Checked on the local copy of production: 033 runs twice cleanly; the 11 existing reprints were numbered; samples made with VAT on in the copy only.
- IRD documents (outside the repo, C:\Users\user\Downloads\Cafe-Nexus\IRD_Pack): Technical and System Documentation, User Manual (signature and stamp box on every page), and the samples (8 prints, the registers, the audit trail, 20 invoices in Excel).
- Open: Sulimha Durbar's own invoices come with H2a, so its IRD samples wait for it. CBMS sending not built. The limit (Rs 10,000) and the 6-year record keeping are UNVERIFIED until the accountant confirms. The API's database pool has no 'error' handler: a database restart ends the Node process (PM2 restarts it).

## 2026-12-02 (ab): record migrations 032 and 033 as run (no migration)
- The owner ran 032_hotel_reservations.sql and 033_ird_pack.sql on the server (2026-12-02), after the backup and before the deploy of main (8c3c22d, Merge ird-pack: step 10 H1, QA fixes and the IRD pack).
- CLAUDE.md: both added to the migrations run; step 10 H1 marked run. HANDOFF.md: both moved from "Not yet applied" to the applied list; nothing is waiting.

## 2026-12-02 (ac): fix pack (no migration)
- **Database pool (lib/db/src/index.ts):** the pool now has an "error" listener. A database restart or a terminated connection used to end the whole API process (PM2 restarted it); now it is logged ("database pool: idle client error") and the pool opens a new connection. Checked on the local copy: pg_terminate_backend on the API's connections, the API kept answering.
- **Hotel extension price (lib/hotel.ts setDeparture):** nights added by moving a departure later are priced like the reservation's last night (its rate, currency and includes-VAT flag), so a typed or channel rate carries on. The rate table is used only when the reservation has no night with a rate. Covers both the Hotel page and the stay's check-out date.
- **Audit log (lib/audit.ts):** audit() never throws (a failed write is logged); the unused transaction parameter is gone.
- **Purchase Register:** checked: an expense's amount includes its VAT (expenseTaxFields refuses VAT larger than the amount), so taxable = amount - VAT is right. No change; a test now enters the expense through POST /expenses.
- Tests: fixPack1202.test.ts (login with a failing audit insert; the Audit Trail with one row per source table at 18:20 UTC = 00:05 next day Nepal; the expense split) and a new hotel1.test.ts case (typed rate carries; table rate with no nights). 772 passed, 2 skipped.

## 2026-12-02 (ad): step 10 H2a, Sulimha's folio and invoices (migration 034, NOT run on the server)
Branch hotel-h2a. Owner, 2026-12-02: H2a approved as planned (docs/specs/step10-hotel.md version 3), with the answers on numbering, collect modes, banks, café extras, guest ID, A4 prints, deposits across the VAT date, part credits and reprints. No ledger change.
- **Folio** (Hotel > booking > Folio and invoice): nights (with Set rate), charges from the admin's list or typed, discounts and reversals (supervisor, accountant, admin; insert-only lines), café bills shown only, deposits and payments, invoices and credit notes, the balance, the guest statement and Check out.
- **Money:** deposits and payments with SD-RC- receipts (cash, Sulimha Nabil/HBL POS and QR, bank transfer with the receiving bank, OTA collect and agency credit as the platform's share, no receipt). A payment above what is owed is refused. Refunds and kept deposits by the admin or a supervisor, with a reason; only the admin voids a payment (a trigger allows nothing else).
- **Invoices:** SD-2083/84-00001 before Sulimha's VAT date, SD-TI-2083/84-00001 from it (the existing gap-free voucher_sequences; a refusal never takes a number). VAT = amount x 13/113 per line, 13% on top of a rate without VAT, none before the date. USD at NRB's selling rate of the invoice date (fetched once if missing, carried from an earlier day, refused with no rate), frozen. Insert-only.
- **Credit notes (SD-CN-):** the accountant or the admin, part credits by line or everything left; a fully credited night goes back on the folio. Invoiced nights cannot be dropped by new dates, cancel, no-show or an early check-out.
- **Sulimha's VAT switch** (Hotel > Settings, the admin): SWITCH ON VAT typed, start date today or later, the PAN set; audit-logged; fixed once a tax invoice exists. PAN 108826304 set by the migration.
- **Prints (A4 PDF):** invoice, credit note, receipt, guest statement. The first print is the original; a reprint is the admin's, with a reason, "COPY OF ORIGINAL - n", numbered per document (hotel_print_log, insert-only).
- **Check-out:** refused until every night slept and every charge is invoiced and the guest owes nothing (the admin may leave a balance unpaid with a reason). A stay with an empty folio closes as before; café extras keep today's rule. A stay with money on its folio cannot be cancelled as a mistake.
- **Guest ID:** nationality (list or Other) and ID type and number on the booking, Edit and the walk-in form; required at check-in for every foreigner.
- **Registers** (Hotel > Sulimha registers, the admin and the accountant): sales register, payments by mode, deposits held, with Excel and PDF under Sulimha's own header (ReportDoc.business). LHC's registers are unchanged and never show SD- documents.
- Files: db/migrations/034_hotel_folio.sql; lib/db schema hotel.ts, stays.ts; api-server lib/hotelFolio.ts, lib/hotelDocs.ts, lib/reports/hotelRegisters.ts, lib/hotel.ts (invoiced nights kept), lib/reports/exportDocs.ts, lib/reportExport.ts, routes/hotelFolio.ts (new), routes/hotel.ts, routes/stays.ts, routes/reports.ts, routes/index.ts; lhc-cafe components/hotel/Folio.tsx, HotelRegisters.tsx, GuestIdFields.tsx, pages/hotel.tsx, pages/stays.tsx; docs/specs/step10-hotel.md v3.
- Tests: hotel2a.test.ts (24). 796 passed, 2 skipped; API and web typecheck clean; both build.
- Checked on the local copy of production: 034 runs twice cleanly (PAN set, VAT off, 9 hotel triggers). Live through the API: a booking with a charge, a deposit by bank transfer (SD-RC-00001), the invoice SD-2083/84-00001, the payment, the reprint "COPY OF ORIGINAL - 1", the statement, an Indian guest refused at check-in without an ID, the invoiced booking's cancel refused. The folio, registers and settings screens seen at desktop and phone size (no page overflow, no errors).
- Owner's note for H2b (not built): the OTA's commission is paid with a third party's card; record it as an expense paid by a third party ("due to the relative") with the OTA's commission invoice attached.
- Open: the accountant's A9 (OTA collect as a receivable from the platform) and A10 (does a kept deposit need an invoice once VAT is on); section 7 (Add to room bill) deferred.

## 2026-12-02 (ae): migration 034 recorded; phone layout and QA pass (no migration)
- **034 recorded:** the owner ran 034_hotel_folio.sql on the server (2026-12-02) and merged hotel-h2a to main. CLAUDE.md and HANDOFF.md updated; nothing is waiting.
- **Checked:** every page and tab at phone width (390 px, 107 views) and desktop (1280 px, 113 views) as the admin on the local copy, every harmless dialog opened at phone width (63), and the everyday jobs through the screens on a phone: take an order, pay it (tax invoice), Order Log, add an expense, adjust stock, register a loyalty customer, open the cash day, Receivables, a hotel booking with a deposit and its folio, a report's Excel.
- **Fixed:**
  - **POS on a phone:** the Total and Place Order sat at the bottom of a small scrolling box below the screen; they are now always on screen. The cart's minus, plus and delete buttons are 40 px on a phone (28 before). The page fills the screen instead of 100vh.
  - **The app shell** uses the phone's visible height (h-dvh), so nothing hides behind the browser's address bar.
  - **iPhone zoom:** every field is 16 px on a phone (42 views had smaller fields, which makes iOS zoom in on each tap).
  - **Tables on a phone** scroll sideways inside their box instead of squeezing their columns, and a cell of buttons no longer stacks them (Loyalty's rows were 175 px tall for one name).
  - **Inventory:** the header stacks on a phone; the ingredient name stays in view while the table scrolls to its buttons; rows align to the top.
  - **Hotel calendar:** on a phone the room column shows the room number only, so more nights fit.
  - **Expenses:** "…" and "—" were garbled ("Ncellâ€¦", "Savingâ€¦", "â€”") since migration 011's change; repaired.
  - **Labels:** about 150 labels were not linked to their fields (tapping a label did nothing; a screen reader could not name the field). A label without htmlFor now links itself to the next field in its box.
  - **Loyalty:** the required fields are marked with *.
- Open (owner): the loyalty form requires an email although the API does not; keep it required?

## 2026-12-02 (af): page access, admin-managed (migration 035, NOT run on the server)
Branch page-access (on top of qa-mobile-1202). Owner, 2026-12-02: plan approved with the recommended answers (1b, Hotel as six areas, the fixed list, refused attempts in the server log only, per-user exceptions later with a reason and an expiry, one role at a time on a phone).
- **Users > Page access** (the admin): 33 areas in 5 groups, View and Edit per role (Edit includes View); the admin's column is fixed; a cell that differs from the starting access is shaded with a "default" button; Save shows the list of changes first. A phone shows one role at a time. The fixed rules are listed under the grid.
- **The server decides** (lib/access.ts): every API route is mapped to an area (View or Edit), to "fixed" (the handler decides, as before) or to "signed in". The check runs in authenticate for every request (10 s cache, cleared on a change); an unmapped route is refused. About 220 area-level checks were removed from the handlers; the fixed rules stay in them (salaries and payroll, voids and reversals, credit notes, cancelled and re-issued invoices, both VAT switches, month close and reopen, reopening a day, opening balances, reprints, cost and profit, admin-only deletes and approvals, the hotel overrides, kitchen and drinks stock, reception and housekeeping confined to their screens). Sulimha's VAT switch now checks the admin itself (the rest of the hotel settings follow the grid). Each export needs View on its own report's area.
- **The web app:** the menu and the page guards follow /auth/me (refreshed every minute and when the window gets focus); a hidden page typed as an address says "No access to this page". The Hotel page's tabs and buttons follow their areas.
- **Defaults:** exactly the old access. accessMatrix.test.ts records who is refused on every route for every role (398 routes x 8 roles); the baseline was recorded before the change (7d0e44e) and the grid reproduced it (fea920f). Then, as answered (1b), 17 routes were put under their page: the accountant no longer creates or changes orders, resolves table requests, marks tables occupied, creates or edits loyalty customers or uses the Staff page (no screen of the accountant did). The head barista can now download the school fee reports they could already view.
- **Every change** is a line in audit_log ("page access changed": "supervisor: Receivables and receipts edit -> none"), so it shows in the Audit Trail. A refused attempt is logged in the server log only.
- Migration 035_page_access.sql: role_area_access (role, area, can_view, can_edit, who, when), no rows = the defaults; the admin can never be in it; edit needs view.
- Tests: accessMatrix.test.ts (the matrix equals the baseline; every route is mapped; full grant opens and full revoke closes every area route), pageAccess.test.ts (7: a hidden page refused by the API and gone from /auth/me on the next request, reset, view-only refuses changes, only the admin uses the grid, the admin row and the fixed rules cannot change, edit needs view, audit lines, housekeeping stays confined). 806 passed, 2 skipped.
- Checked live on the local copy: 035 runs twice cleanly; the admin hid Receivables from the supervisor in the grid: gone from the menu, the typed address shows "No access", the API answers 403 with the page's name, the Cash Drawer still opens; reset brought it back. Each role's menu with the default grid is identical to the old hard-coded menu (admin, accountant, supervisor, staff, head chef).
- Not yet: per-user exceptions (step 2, its own migration); custom roles.

## 2026-12-03 (ag): access bundles and suggested pages (migration 036, NOT run on the server)
Branch access-bundles. Owner, 2026-12-02: 035 has run; the loyalty email stays required; the admin builds bundles of page access (like AWS IAM roles and policies) and gives them to roles; when giving access, suggest the other pages a role needs; research with skills first, always.
- **Research** (docs/research/access-bundles.md, primary sources: AWS IAM managed and inline policies, policy evaluation, IAM Identity Center permission sets, Access Advisor and Access Analyzer, NIST RBAC, Azure and Google Cloud roles). Chosen: managed-style bundles, a role gets the highest level any of its bundles gives, no "deny" (the fixed rules in code act as the boundary), built-ins that follow the app and can be copied, versions, a preview of every change, separation-of-duty warnings.
- **Users > Page access** has two views. Roles: each role's bundles (add, take off, review and save with the per-role changes), what the role can do and from which bundle, suggested pages with one-click Add, separation-of-duty warnings. Bundles: built-in "<Role> (standard)" bundles (read-only, they follow the app) and the admin's own; make a copy, edit by area (View or Edit), versions with restore, delete when no role uses it; a copy is flagged when its built-in has changed since.
- **Suggestions** come from what each page's screens call (src/lib/access-deps.json, generated from the code; accessDeps.test.ts fails when it is out of date). E.g. Expenses also reads Chart of Accounts (TDS types), Receivables reads the ledger settings, Suppliers reads Inventory. One click puts the page into the role's "<Role> (extra)" bundle. Reception and housekeeping are never offered pages their fixed confinement blocks.
- **Separation of duties** (NIST static SoD, pairs): purchases + suppliers, hotel money + refunds, receivables + credit control, expenses + accounts, cash drawer + settlements, all with Edit. Saving one asks for a confirmation, written to the audit log.
- **Rules:** at most 10 bundles per role; every change in audit_log; applies on the next request. Migration 036 gives every role its standard bundle, so nobody's access changes (the access matrix is identical); a role the admin had adjusted in the old grid gets "<Role> (custom)" with exactly that access when the API starts.
- **Pages follow the bundles:** Expenses, Chart of Accounts, Cash Drawer, Ledgers, Receivables (credit control apart from the voids), Settlements, School, Suppliers, Purchase bill, Stay folio, Rooms and guests, Loyalty's archive and Staff's members list now check the role's access instead of fixed role lists. Fixed rules keep their role checks (voids, cancel and move, cost and profit tabs, removing items, departments' stock, payroll). The web client's apiJson keeps the server's extra fields on an error.
- Tests: pageAccess.test.ts (12: built-ins, a copy taken away and given back, versions and restore, two bundles adding up, the Expenses suggestion and one-click add, reception's confinement, the separation-of-duty confirmation, only the admin, fixed rules out of bundles, 10 per role, audit lines, the old grid's adjustments converted), accessDeps.test.ts, accessMatrix.test.ts with bundles. 812 passed, 2 skipped.
- Checked live on the local copy: 036 runs twice; at desktop and phone size the admin copied "Staff (standard)", added Expenses, gave the copy to staff (preview "Staff: Expenses none -> edit"), followed the suggestion (Chart of Accounts view), and staff opened Expenses with no errors; every role's menu with the standard bundles is unchanged.
- Loyalty: the email stays required (owner).

## 2026-12-03 (ah): ready-made bundles; screens no longer half-load for a role (migration 037, NOT run on the server)
Branch access-gaps. Owner, 2026-12-03: 036 has run; add ready-made bundles that can be edited later; recommend and build a fix for the gaps the suggestions showed.
- **Ready-made bundles** (migration 037), like AWS job-function policies (docs/research/access-bundles.md): Cashier, Kitchen and stock, Hotel front desk, Hotel manager, Bookkeeping, Owner view (read only). Ordinary bundles: edit, copy or delete them; given to no role, so nobody's access changes; none alone trips a separation-of-duty warning.
- **The gaps** (least privilege: give the list a screen needs, not the whole page): a read another page's screens need just to show themselves now lists that page's area too. Staff's Inventory reads the supplier list and unmapped ingredients; Suppliers, Purchases and Expenses read the TDS types; Reports and Taxes read the month list; Reports reads the account list; Owner, Purchases and Suppliers read the ingredient list; Dashboard reads stock requests; Chart of Accounts reads the supplier list; School reads an order's VAT preview. In practice, against the old access: staff now read the supplier list (no amounts), and the supervisor, head chef and head barista the TDS types. Nothing else changes (access matrix, re-recorded).
- **Features of another page** stay suggestions (now worded as optional) and their buttons or tabs are hidden without access: the course-fee tabs on Reports (school fee reports), Tax payments on Chart of Accounts (taxes), the Suppliers page's bills, payments, returns and aging (purchases) and opening balances (Chart of Accounts edit).
- Checked live on the local copy: 037 runs twice (six bundles, versions saved once); every screen and tab of staff, supervisor, head chef and accountant loads with no refused call.
- Tests: pageAccess.test.ts (14: + ready-made bundles valid and SoD-free, reference lists with their page, a feature suggestion added in one click), supplierPayments.test.ts (staff read the supplier list without amounts). 814 passed, 2 skipped.

## 2026-12-03 (ai): record migration 037 as run (no migration)
- The owner ran 037_ready_bundles.sql on the server (2026-12-03) and merged access-gaps to main (562ff13).
- CLAUDE.md: 037 added to the migrations run. HANDOFF.md: moved from "Not yet applied" to the applied list; nothing is waiting.

## 2026-12-06 (ay): migrations 042 and 043 recorded as run
- The owner ran 042_stock_counts.sql and 043_purchase_bill_requests.sql on the server (2026-12-06). No code change.

## 2026-12-06 (ax): purchase bills from the head chef and head barista, approved before posting (migration 043, run by the owner 2026-12-06); Counts by department; Inventory tab in the address
Owner, 2026-12-06.
- **Head chef and head barista** may now enter a purchase bill (Inventory > the cart button, or /purchases/new):
  - **Their own department's ingredients only:** the form offers no others, and the server refuses them.
  - **Nothing changes yet:** the bill waits in purchase_bill_requests; no stock, supplier balance, expense, drawer or ledger change.
  - **Approval:** the admin, the accountant or a supervisor reviews it on the Dashboard ("Purchase bills waiting for approval": the bill as typed, its lines and total). Approve posts it exactly as an ordinary purchase bill, with today's checks (the day lock, a duplicate bill number, the drawer). The bill's notes say who entered and who approved it.
  - **Reject or cancel:** an approver rejects with a reason; the person who entered it may cancel it with a reason.
  - **Duplicates:** the same bill (PAN and bill number) cannot wait twice, nor be sent when it is already entered.
  - **Status:** the head chef and head barista see their bills and the outcome under the form.
  - **Audit:** every step.
- **Counts tab:** the ingredients are split into Kitchen and Drink / Coffee, as on the Ingredients tab; the head barista starts on drinks.
- **Inventory tab in the address** (/inventory?tab=counts): the Dashboard's "Stock counts" card opens Inventory > Counts directly; a reload or Back keeps the tab.
- Access: 5 request routes (role rules in the routes: head chef and head barista send; admin, accountant and supervisor decide). The duplicate check (GET /purchase-bills/check) is now open to Inventory roles too, so the form can warn. The /purchases/new page also opens for the head chef and head barista.
- Files: db/migrations/043_purchase_bill_requests.sql; schema purchases.ts; routes/purchaseRequests.ts, routes/index.ts, lib/access.ts (baseline and page dependencies re-recorded); web pages/purchase-bill.tsx, pages/inventory.tsx, pages/dashboard.tsx, components/PurchaseRequestsCard.tsx, components/StockLedger.tsx, lib/access.ts.
- Tests: purchaseRequests.test.ts (7). 919 passed, 2 skipped.
- Checked on the production copy: 043 run twice. A browser check of 12 steps, all passing: the Dashboard's "open" lands on Counts; Kitchen / Drink; reload; the head chef's form and its banner; a bill sent waits and changes nothing; the admin reviews and approves it on the Dashboard and stock goes up; phone width. Screenshots: docs/screenshots/purchase-requests-2026-12-06/.

## 2026-12-04 (aw): inventory: Stock by date, summary, blind counts, weekly list, shortage hint (migration 042, run by the owner 2026-12-06)
Owner's approval and answers, 2026-12-04.
- **Movement types (042):** every Stock Log row has a movement type: opening, sale, recipe component, sale reversal, purchase, purchase return, waste, adjustment, count or other.
  - **In the database:** NOT NULL, default "other", with a CHECK on the list.
  - **Old rows** are typed from their reason text (the rules are in the migration). On the production copy all 1,020 rows were typed and none became "other": sale 755, sale reversal 207, opening 35, adjustment 19, waste 2, purchase 1, purchase return 1. The migration prints this report.
  - **Every writer** in the code now sets the type, and a test fails if one does not.
  - **Recipe component:** the part of a sale used through a prepared item (a sauce or syrup made from other ingredients) is its own row.
  - **Sale rows:** each sale row is one statement that lowers the stock and writes the row from the stock it actually changed, so two orders at once keep the chain.
- **Stock by date (new tab):**
  - **One date:** the opening, the day's movements and the closing of an ingredient (Nepal day).
  - **Two dates:** opening on the first, closing on the second, totals by type.
  - A day with no movement carries the last closing forward.
  - **Filters:** department, category, type, staff member, order number, only manual adjustments and counts, only counts outside the tolerance; Excel of the filtered view.
  - **Chain breaks:** a row whose stock before is not the previous row's stock after (or whose after is not before + change) is red with the reason.
- **Summary (new tab):** per ingredient, opening + purchases − sales − waste ± adjustments and counts ± other = closing, and "unexplained". Proved 0 wherever the chain is intact on the copy's real rows: 158 intact ranges, all 0. 23 ingredients show old breaks, June–August 2026 sales that stopped stock at 0, and broken links.
- **Counts (new tab):** blind entry: the system figure is hidden until saved; then counted, system and difference, plus Rs for the admin and the accountant only.
  - **Applies at once,** as a "count" row that posts to 5150 like any stock adjustment.
  - **Typing-error guard:** a difference over 50% of the system amount, or worth over Rs 5,000, is held: "waiting for the admin". The admin approves (the difference goes onto today's stock, so sales since are kept) or rejects, with a reason.
  - **Tolerance:** default ±15 for grams and ml, 0 for everything else; the admin edits it per ingredient. Outside the tolerance but under the guard: applied, and red on the Dashboard until the admin reviews it with a reason.
  - **Weekly:** the admin ticks "weekly" per ingredient; it is due with no count in the last 7 days.
  - **Repeated shortage:** short beyond tolerance in the last three counts running.
  - **Audit:** every count, decision, review and setting.
- **Dashboard:** a "Stock counts" card: held, red, due this week, repeated shortage.
- Files: db/migrations/042_stock_counts.sql; schema inventory.ts; lib/stockLedger.ts, routes/stockCounts.ts, lib/stockMoves.ts, lib/ingredientUsage.ts and the 9 Stock Log writers; lib/access.ts (10 routes; baseline and page dependencies re-recorded, additions only); web components/StockLedger.tsx, pages/inventory.tsx, pages/dashboard.tsx.
- Tests: stockCounts.test.ts (18), stockIntegrity.test.ts (1, on the copy's real rows, fixtures/stock-log-copy.json: amounts, types and times only). 912 passed, 2 skipped.
- Checked on the production copy: 042 run twice; a real sale and its cancellation write typed rows with an intact chain; a browser check of 10 steps, all passing (blind count, no Rs for staff, the guard, the Dashboard card, Rs and reject for the admin, Stock by date, Summary, phone width). Screenshots: docs/screenshots/inventory-042/.

## 2026-12-04 (av): requests where staff work; the Hotel tab in the address (no migration)
Owner, 2026-12-04.
- **Requests panel** (open requests, Add request, Delivered or Cancel, the room note) is now on:
  - each in-house guest's card on Hotel > Rooms (compact: open requests shown, earlier ones folded);
  - the guest folio page (/stays/:id);
  - the booking pop-up, as before.
- **Cleaning:** a request type of its own next to room service, charge and amenity. It is kept as an amenity whose item is "Cleaning" (migration 039's kinds are fixed; no migration), so it follows the amenity rule:
  - the occupied room goes Dirty, logged as "cleaning request #N (note)";
  - it shows on the housekeeping list with its note;
  - once housekeeping marks the room Ready, it goes back to Occupied.
- **"Request cleaning":** one click on an occupied room (card, folio page, pop-up). Reception, supervisor and admin may use it (hotel desk, edit); the accountant and housekeeping may not. Audited like every request. An occupied room's card shows Dirty or Cleaning beside Occupied.
- **Hotel tab in the address:**
  - /hotel?tab=rooms; a reload, the browser's Back and Forward, and links all keep the tab;
  - a tab the role cannot see, or an unknown one, falls back to the role's first tab (the address is corrected).
- **Folio links:** the folio carries ?from=rooms|history|guests, and its "← Hotel" link returns to that tab; the browser's Back does too. The Owner page's Rooms tile opens /hotel?tab=rooms.
- Also: the folio page's guest badge no longer sits inside a paragraph (a React warning).
- Tests: hotelService.test.ts +2 (cleaning: Dirty with reason and note, housekeeping list, back to Occupied, audit; who may ask). Browser check on the local copy, 16 steps all passing (open Rooms, open a folio, Back → Rooms, "← Hotel" → Rooms, Back between tabs, reload, unknown tab, phone width, housekeeping's fallback and list): scripts/e2e/requests-nav.js, screenshots and results in docs/screenshots/requests-2026-12-04/. 893 passed, 2 skipped.

## 2026-12-03 (au): sheet import checked against the real sheet (no migration)
Owner, 2026-12-03.
- **Platform column:** the platform is "Reservation platform". The "Booking.com" header (column B) is one of the TRUE/FALSE tick boxes B to H and no longer matches the platform.
- **Fixes found by running the owner's real reservation sheet.xlsx through the dry run:**
  - "Total nights" holds text ("2 nights", "1 night"), so it is now compared by its number; this had sent every row to review.
  - A payment typed as a hyperlink whose text is rich text ("Already paid to " + a linked "Expedia.com") read as "[object Object]"; it now reads as its text.
  - A month is read by its first three letters, so typos such as "2nd Janurary 2027" (row 178) still read.
- **Real sheet, dry run:** 57 rows from row 167: 34 ready (35 bookings), 21 to review, 2 cancelled (rows 191 and 221). All on the local copy; nothing confirmed.
- **Tests:** the owner's exact 24-column row 3 with TRUE/FALSE ticks; rows shaped like the real data ("Royal Mountain Travel", "expedia.com", "Website", "Pay from Royal Mountain", "$65*3 = $195", the red row 191, "2 nights", a hyperlinked payment). After a confirm, the saved bookings are read back: the full Special Requests (over 300 characters; saveReservation does not cut imported notes), the nationality, the adults and the transfer line. 891 passed, 2 skipped.

## 2026-12-03 (at): sheet import fitted to the real header row; check-out guard for open requests (no migration)
Owner, 2026-12-03.
- **Headers:** the real row 3 (S | Booking.com | … | Occupancy | Special Requests | Payment | Amount | Payment Nabil/HBL | Airport Pickup | Arrival Time | Shuttel Price | Flight Details) is read as follows:
  - "Occupancy" is the adults; "Special Requests" are the notes;
  - new fields: Country, Airport Pickup, Arrival Time, Shuttel Price, Flight Details;
  - "Booking.com" is the platform column;
  - "Arrival Time" is never taken for the check-in, "Shuttel Price" never for the amount, and "Payment Nabil/HBL" never for the payment terms;
  - a time-only cell is read as HH:MM.
- **What is saved:**
  - **Occupancy:** the first number is the adults, split as evenly as possible over the row's rooms (extra ones in the first rooms). A room given more adults than it takes goes to review.
  - **Special Requests:** in full at the top of the notes (the old 300-character cut is gone for imports).
  - **Country:** the booking's nationality (the field check-in uses; the guest record has none).
  - **Transfer:** one line, "Airport pickup: Yes · arrives 14:30 · shuttle 15 · flight QR 652".
  - **Notes, in order:** the requests, the transfer, the occupancy text when it says more than a number, the payment terms, the sheet amount, the sheet row.
- **Dry run:** each row shows the occupancy per room, Country, the requests and the transfer, and the exact notes that will be saved.
- **Check-out guard:** check-out (Rooms > Check out, POST /stays/:id/close) is refused while a hotel charge or a room-service request is still "requested". The message names each request (number, item, kind, who asked). Amenities do not stop it. The admin may check out with a reason: a "checkout_with_open_requests" booking event and an audit line "hotel check-out with open requests".
- Files: lib/sheetImport.ts, routes/hotelImport.ts, lib/hotelService.ts, routes/stays.ts; web components/hotel/SheetImport.tsx.
- Tests: hotelImport.test.ts +3 (the real header row, occupancy and transfer, dry run and confirm with rows in the sheet's style); hotelService.test.ts +2 (the guard and the override; delivered or cancelled lets check-out go). 889 passed, 2 skipped. Checked on the local copy: a dry run with the real header at desktop and phone width.

## 2026-12-03 (as): migrations 039, 040 and 041 recorded as run
- The owner ran 039_hotel_service_requests.sql, 040_hotel_sheet_import.sql and 041_loyalty_rewards.sql on the server (2026-12-03), after merging features-039-041 to main (726ab58). No code change.

## 2026-12-03 (ar): go-live and IRD documents brought up to date (no migration)
Owner's answers, 2026-12-03.
- **Staff:** Usha and Anupama are head baristas, Sangam and Kumar head chefs (GO-LIVE part 4).
- **Backups:** scripts/server/backups.sh replaces the server's /home/lhc_cafe/backups.sh on Dec 9:
  - pg_dump -Fc, named cafenexus_YYYYMMDD_HHMM in Nepal time;
  - checked: not empty, readable;
  - rclone copy to gdrive:CafeNexusBackups, checked by size;
  - FAILED and an email alert on any failure;
  - the last 28 kept locally, everything kept on Drive;
  - an optional rclone crypt remote;
  - the stamp written only on success.

  Two cron lines, 15 8 and 15 16 (UTC) = 14:00 and 22:00 Nepal time; the old 10:00 line and the broken cafeadmin line are deleted; no third job. Tested in WSL with stand-ins: a good run, and an upload failure (FAILED, one alert, no stamp). The earlier scripts/server/backup.sh is removed.
- **Rehearsal:** rehearsal.sh restore-drive downloads the latest Drive backup (or one named) and restores it into the spare database, timed (step 10).
- **Training:** the accountant's sheet says a hotel guest's café room service is LHC's sale, owed by Sulimha to LHC and settled between the two; the reception sheet covers requests and the room note.
- **IRD:** LHC only for now. The hotel samples are moved to docs/ird/samples/hotel-after-vat/. The letter's version is the final commit on main after the Dec 8 merge (migrations to 041). Section 4 is rewritten from the real backup set-up.

## 2026-12-03 (aq): loyalty rewards as editable rows (migration 041, run by the owner 2026-12-03)
Owner's decision, 2026-12-03.
- **Rewards:** the five reward levels were fixed in the code (twice: the API and the QR page). They are now rows (loyalty_rewards): level, name, points needed, reward text, active. Migration 041 seeds them exactly as they were.
- **The cycle:** "Level 5 takes off 1000 points and starts a new cycle" is now a flag on a level (ends the cycle), with an optional reward text from the second cycle on. The points taken off are those of the level and are stored on the redemption (points_deducted). A cancelled order gives back exactly that (was a fixed 1000). Old level 5 redemptions are set to 1000.
- **Who edits:** only the admin adds or edits a level (Loyalty > Rewards); none is deleted, a level is made inactive. Each change is in the audit log with what it was and what it became.
- **Rules:** more points with each active level, at most one level ends the cycle, and it is the highest active level.
- **Who sees:** everyone with Loyalty or POS sees the list. Staff redeem at the POS as today; the QR page reads the active levels from /api/public/loyalty/rewards.
- Files: db/migrations/041_loyalty_rewards.sql; schema loyalty.ts; routes/loyalty.ts, routes/public.ts, routes/orders.ts (cancel), lib/access.ts (3 routes; baseline re-recorded, additions only); web components/LoyaltyRewards.tsx, pages/loyalty.tsx, pages/public-order.tsx.
- Tests: loyaltyRewards.test.ts (5), qrSession.test.ts +1 (an edited level 5 takes off its own points; the cancelled order gives them back). Checked on the local copy: 041 run twice; the Rewards tab as admin (desktop) and supervisor (phone).

## 2026-12-03 (ap): import reservations from the sheet (migration 040, run by the owner 2026-12-03)
Owner's approval of the plan and answers, 2026-12-03. Admin only (Hotel > Settings).
- **Reading:** the .xlsx's Confirmed tab, header on row 3, data from row 167 (both can be changed). Columns are found by their header text; the dry run shows which header it used for each field.
- **Dates:** text dates ("7th December", "20th Dec", "22nd Dec", "11th March 2027", "March 3rd") or real date cells. The year starts at 2026 and goes up by one when the check-in month goes backwards down the sheet; a written year resets it. Nights must equal check-out minus check-in, or the row goes to review.
- **Rooms:** the room type from its text (one clear match, or a remembered choice); room numbers when present; "BB" means bed and breakfast; several numbers on a row make one group (group_ref), one booking per room. With no number, the first free room of the type is chosen.
- **Platforms:** a lookup table (Booking.com, Expedia, Agoda, Trip.com, Website, WhatsApp, Royal Mountain Travel and Nepalimmersive Travel as agency credit). Unknown text goes to review; the choice is remembered.
- **Payment:** "Already paid to X" = OTA collect; "Pay at the property" = due at the property; "Pay from <agency>" = agency credit. The amount is USD, shared over the nights and rooms as the rate per night. A text amount ("$65*3 = $195") goes to review.
- **Guests:** two people or a slash ("Bhattarai/Raj K") go to review.
- **Fill:** a row filled exactly FFFF0000 is kept as cancelled history (no nights held). Any other fill means booked.
- **Rows left out:** rows whose check-out is before today are skipped and counted. A row that arrived before today goes to review (check-in by hand).
- **Dry run:** counts, the rows to review with the reason, duplicates (same guest, dates and room, or room type when no number; in the database or earlier in the file), and clashes with bookings, blocks and platform holds. Nothing is written to the bookings.
- **Review:** per row, a typed name, a typed amount, or skip.
- **Confirm:** once. Each row in its own savepoint, so a row that fails is reported and the others go in. Bookings are confirmed, source "import", with the batch and the sheet row. Each has an "imported" history event; the dry run, the choices, the fixes and the confirm are in the audit log. **No payment, deposit or invoice.**
- Migration 040: hotel_import_batches, hotel_import_mappings; hotel_reservations + import_batch_id, import_row, group_ref; four channels added if missing (Website, WhatsApp, Royal Mountain Travel, Nepalimmersive Travel). The two agencies also appear in Calendar sync, which lists OTA and agency channels (as designed in H4).
- Files: lib/sheetImport.ts, routes/hotelImport.ts, lib/access.ts (6 routes, admin only; baseline re-recorded, additions only); web components/hotel/SheetImport.tsx, pages/hotel.tsx.
- Tests: hotelImport.test.ts (8; the workbook is generated with invented names). Checked on the local copy: 040 run twice; a dry run of an invented sheet at desktop and phone width.

## 2026-12-03 (ao): room service and amenities (migration 039, run by the owner 2026-12-03)
Owner's approval of the plan, 2026-12-03.
- **Requests** for a guest in house (hotel_service_requests): item, quantity, who asked, time, status requested / delivered / cancelled (a cancel needs a reason).
  - **Room service** from the café menu stays an LHC order charged to the room (POS, as today). The request can be linked to that order when delivered; on the folio it stays information only (café extras).
  - **A Sulimha charge item** posts its folio line when delivered (the deliverer needs Hotel: folio, payments and invoices, edit).
  - **An amenity** (towels, extra bed, cleaning) makes the room Dirty at once and shows on the housekeeping list. Cleaned with the guest still in, Ready puts the room back to Occupied.
- **Room note** on the booking (free text), shown on Today and Housekeeping.
- Every step is in the booking's history and the audit log. Access: hotel_desk (view to read, edit to add, deliver, cancel and write the note).
- Screens: the booking's "Room note and guest requests" panel; "Guest requests" and "Room notes" on Today; the same on Housekeeping.
- Files: db/migrations/039_hotel_service_requests.sql; schema hotel.ts; routes/hotelService.ts, lib/hotelService.ts, routes/hotel.ts (Today, Housekeeping, Ready → Occupied in house), lib/access.ts (6 routes; baseline re-recorded, additions only); web components/hotel/RoomService.tsx, pages/hotel.tsx.
- Tests: hotelService.test.ts (8). Checked on the local copy: 039 run twice; reception adds an amenity and a note; Today, the booking and Housekeeping at desktop and phone width.

## 2026-12-03 (an): Users > Page access preview fixed (no migration)
- **Add a suggested area** (POST /auth/roles/:role/add-area) takes preview: true. When the role has no "<Role> (extra)" bundle yet, the new bundle is counted as given to the role, so the lines and the separation-of-duty warnings include the new area. Before, the impact was worked out without it: the preview was empty and a separation-of-duty pair (e.g. Receivables and credit terms) was saved without a warning.
- **The screen:** "Add" on a suggestion opens the same preview dialog as every other change (no browser confirm box).
- **An empty preview says why:** "this bundle is not given to any role", or "the role already has this access".
- **A role change** (its bundles, or an added area) always shows that role's whole access before and after, with the changed areas marked.
- Tests: pageAccess.test.ts +4 (bundle edit, role bundle change, add-area with and without a change); one old case now expects the separation-of-duty confirmation it should always have asked for. 862 passed, 2 skipped.

## 2026-12-03 (am): fix pack, H4 calendar sync (no migration)
- **Echo rule** (lib/icalSync.ts heldByOthers): an unrecognised event is an echo when every night it covers is already held by a reservation of another channel or by a block that did not come from this feed's own events (replaces the exact-range match: platforms merge back-to-back bookings). A "closed" event with exactly the dates of a booking typed by hand on the same platform is linked to that booking.
- **Re-issued UIDs:** a new event with the same start and end as an event of the same feed that is absent from this fetch (active or missing) is adopted as that event (its uid is updated), so its hold or booking stays and is never released.
- **Fetch** (lib/ical.ts): every looked-up address is checked; they are tried in order, IPv4 first, and the fetch fails only when all fail. A host with any private address is still refused as a whole.
- **IPv6:** allowed only in 2000::/3, less 2001:db8::/32, 2002::/16 (6to4) and 2001::/32 (Teredo); IPv4-mapped addresses in dotted and hex form are judged as IPv4.
- **Expedia / Trip.com by hand:** the Today page lists every booking made elsewhere with "Close by hand on Expedia / Trip.com" until reception ticks Done (POST /hotel/reservations/:id/manual-close, a manual_close_done reservation event, no migration). The tick counts only for the room and dates it was given for. Only active Expedia / Trip.com channels are named.
- Tests: hotelIcal.test.ts +6 (35). 858 passed, 2 skipped. Access baseline: one route added.

## 2026-12-03 (al): migration 038 recorded as run
- The owner ran 038_hotel_ical.sql on the server (2026-12-03). H4 is merged to main (009378b). No code change.

## 2026-12-03 (ak): Step 10 H4, free iCal calendar sync (migration 038, run by the owner 2026-12-03)
Plan: docs/specs/step10-hotel.md v4, section 10a (owner's approval, answers 1-7 and changes A-D of 2026-12-03). Research: docs/research/ical-sync.md.
- **Export:** one secret link per room and platform (`/api/public/ical/<token>/room-<n>.ics`): busy nights only ("Not available"), all-day, check-out not blocked, stable UIDs, SEQUENCE, ETag/304, rate-limited, token stored as SHA-256 and redacted from the request log. A platform's own nights never go back to it. Rotate and revoke.
- **Import:** one link per room and platform, read every 15 minutes by the API (SKIP LOCKED claim; ICAL_JOB=off stops it), https only, 15 s, 2 MB, 3 redirects, ETag/Last-Modified, back-off 15/30/60/60 min, email after 3 hours failing.
- **SSRF guard (C):** every fetch and every redirect is refused for localhost, private, link-local, CGNAT, multicast, reserved and metadata addresses after DNS; the connection goes to the checked address.
- **Events:** "Reserved"-style bookings become reservations to complete (placeholder guest, platform reference, nights without a rate); a reservation typed by hand with the same reference (or same room, platform and dates) is linked instead. Unrecognised events (Booking.com "CLOSED", Vrbo "Blocked") are held for reception by default ("Not a booking" / "It is a booking"), or logged only per feed (A). Airbnb rule blocks logged only; our own echoes ignored.
- **Cancellations (B):** released after 2 missed successful fetches, only for events starting after today and inside the feed's visible window; a completed, paid or invoiced booking is only flagged "Cancelled on the platform?" (Keep or Cancel). Failed, junk or suddenly empty feeds release nothing.
- **Double bookings:** never take a held night; a conflict row, a red banner on Today, the Owner page and daily email (H1), and an immediate email to ADMIN_ALERT_EMAIL plus the hotel's alert list, until resolved with a note.
- **Reception (D):** Today lists arrivals today still to complete, bookings to complete, holds to check, platform alerts, failing feeds; check-in is refused until an imported booking is completed (name; ID for a foreigner as before). The manual quick-add stays the New booking form, reference unique per platform.
- **Access:** 14 new routes in lib/access.ts (hotel_setup for links and feeds; hotel_desk for the rest); baseline re-recorded (additions only).
- Files: lib/ical.ts, lib/icalSync.ts, routes/hotelIcal.ts, routes/hotel.ts, routes/public.ts, lib/owner.ts, app.ts, index.ts, middlewares/rateLimit.ts, lib/access.ts; schema hotel.ts, stays.ts; web components/hotel/CalendarSync.tsx, pages/hotel.tsx, GuestIdFields.tsx ("Nepalese" and "NP" now Nepali on screen too).
- Tables: hotel_ical_exports, hotel_ical_feeds, hotel_ical_events, hotel_ical_conflicts; hotel_reservations (+source, to_complete, ical_event_id, platform_alert, platform_alert_at), hotel_room_blocks (+ical_event_id), hotel_settings (+ical_alert_emails, ical_guest_id). Migration 038_hotel_ical.sql: run by the owner on 2026-12-03.
- Tests: hotelIcal.test.ts (29, with Airbnb, Booking.com and Vrbo/Expedia-style sample feeds). 852 passed, 2 skipped. Checked on the local copy: export link read back, an unreachable import shows its error, Today at desktop and phone width.
- Open: the owner lists which platforms and rooms to sync (answer 2); Booking.com's export should be set to "bookings only".

## 2026-12-03 (aj): fix pack, hotel money and prints (no migration)
- **Money held** (lib/hotelFolio.ts heldOf, folioOf, reports/hotelRegisters.ts hotelDepositsHeld): only money Sulimha actually received (cash, POS, QR, bank) less refunds and kept deposits, less the part of the open invoices the platform's share does not cover. A platform's share (OTA collect, agency credit) is owed to Sulimha and is never refundable or kept. Refunds and kept deposits check it. Deposits held shows "Platform owes" (screen, Excel, PDF).
- **Payments by mode**: two totals, "Received by Sulimha" (receipts less refunds) and "Owed by platforms"; the by-mode lines say which group they are in; kept deposits listed and in neither total. Screen, Excel and PDF.
- **Bug (owner): Hotel > Sulimha registers > Payments by mode blanked the whole page.** Right after switching tabs, the screen drew the sales register's data with the payments table, found no by-mode list and crashed ("Cannot read properties of undefined (reading 'map')"). The data is now kept with the address it came from; a tab never draws another tab's data (Deposits held had the same race).
- **Prints**: each PDF is built inside the transaction that logs it, so a PDF that fails leaves no print log row (the copy number is not used up). Two prints at the same moment: the unique index's refusal becomes a 409 "Someone printed this at the same moment. Try again."
- **Invoices**: a USD stay's rate is fetched from NRB before the invoice's transaction opens; the invoice reads the stored rate (no network call while the reservation is locked).
- **Nationality**: "Nepalese" and "NP" count as Nepali.
- Tests: fixPack1203.test.ts (9). 823 passed, 2 skipped. Checked on the local copy: the tab loads at desktop and phone size with both totals.


## 2026-12-06 (az): inventory count fixes (no migration)
Owner, 2026-12-06.
- **A newer count replaces a pending one:** when an ingredient already has a count waiting for the admin, a new count rejects it in the same transaction ("replaced by a newer count", decided by the person counting). A stale difference can never be approved later (approving it answers 409). Each replaced count gets an audit line "stock count replaced by a newer count" with the old difference.
- **Default tolerance by unit:** 15 for g and ml; 0.015 for kg and litre units (kg, kgs, kilo, L, lt, ltr, litre, liter...), the same 15 g or ml; 0 for pieces and everything else. A tolerance the admin typed for an ingredient still wins. The admin's tolerance field shows the unit beside it ("± [15] g").
- **First count is the opening:** a count of an ingredient with no stock movement at all applies at once as the opening stock (Stock Log type "opening", reason "Opening stock (first count)"). It is never held by the guard and never red; the audit says "stock count applied as the opening". The second count onwards is an ordinary count.
- Files: artifacts/api-server/src/lib/stockLedger.ts, src/routes/stockCounts.ts, src/__tests__/stockCounts.test.ts; artifacts/lhc-cafe/src/components/StockLedger.tsx. Tables written: stock_counts, inventory_logs, audit_log (no schema change).
- Tests: stockCounts.test.ts 21 passed (new: replace a pending count, kg tolerance 0.015, first count as the opening); full suite 922 passed, 2 skipped.

## 2026-12-06 (ba): BS date audit and full-app scan (no migration)
Owner, 2026-12-06. Branch app-scan (on top of count-fixes).

**Part A: BS dates.** nepali-date-converter is kept (checked by the owner against Hamro Patro).
- One BS helper for the API and the web app: artifacts/api-server/src/lib/bsCore.ts (the web's src/lib/bsDate.ts wraps it). One spelling of the months: "Ashadh" (the API said "Asar"). A moment becomes its Nepal day (UTC+5:45) before BS conversion.
- Test bsDate.test.ts: the owner's anchors (2026-11-17 = 1 Mangsir, 11-20 = 4 Mangsir, 12-05 = 19 Mangsir, 12-06 = 20 Mangsir, 12-16 = 1 Poush 2083), 2026-04-14 = 1 Baisakh and 2026-07-17 = 1 Shrawan 2083, both ways, and the 11:50 pm / 12:10 am cases.
- Checked: every page and report that shows a date (receivables, expenses, settlements, cash drawer, POS, owner, staff, order log, reports, hotel, exports). The "today" helpers were already Nepal days. Fixed:
  - Expenses > Operating costs / costing P&L grouped sales by the UTC month (SQL to_char without a time zone; month ranges built in the server's UTC): a sale between 00:00 and 05:45 Nepal time on the 1st counted in the previous month. Now Nepal months (dateAudit.test.ts).
  - Staff attendance list: from / to were UTC days; the punch list and day grouping now use Nepal days.
  - Hotel folio's USD estimate used the UTC day's rate; the expenses summary's default year used UTC.
  - POS missed order: the typed date and time are Nepal time, and its "max" was 5:45 behind (UTC now).
  - Order Log filenames and the 30-day window, the shopping list date, time displays and receipts: Nepal time on any device (a browser set to another time zone showed other days).
  - The drill-down showed times in UTC; now Nepal time.
- Receivables due date: the invoice's Nepal day (paid_at, else backdated, else created, the same day the ledger posts) + the customer's credit days (default 15). The Date column showed AD and Due showed BS; both now BS with the AD day.

**Part B: full-app scan** on a copy of the production copy (database appscan, after migrations 001-043; a new admin login). Every GET route as every role (161 routes, no 5xx), every page and tab as every role at desktop and the admin at phone size, the ledger (opening, 19 days posted, a JV and its reversal, the trial balance, month close and reopen rules), a café day (drawer, VAT sale split cash/QR, credit, receipt, credit note, NC, drawer close), the hotel (booking, ID, requests, check-out guard, invoice, payment), inventory counts, bill requests, loyalty, staff, bundles, and every report export in Excel and PDF. Found and fixed:
  1. Housekeeping polled /orders-signal and /table-requests every few seconds and got 403 each time: the poll now runs only for a login with the POS or Order Log (contexts/notifications.tsx).
  2. A double tap saved two "in" punches 8 ms apart, breaking the day's in/out pairs and hours: a punch must change the state (lib/punchRules.ts, locked per person); the Staff page shows the reason.
  3. A loyalty member could be created (or edited) without an email through the API, although the owner's rule is that the email is required: refused now.
  4. "Fill from the app" on the Opening balances takes today's figures: filled after sales, receipts or bills of the start day or later, those are counted twice (in the opening and on their own days). The tab and the confirm now warn with the count.
  5. An ingredient's cost per g or ml typed as a price per kg or litre (the copy has Milk at Rs. 120 per ml) made consumption and NC bills about 1,000 times too high: the form shows the price per kg / litre and asks above Rs. 50 per g or ml.
  6. Reports > Fees by batch showed an empty dropdown with no label when there are no batches: an empty state.
- Data on the copy to fix on the server (not code): Milk cost per unit 120 per ml (should be about 0.12); several ingredients have no cost per unit; Milk stock is negative.
- Files: api-server lib/bsCore.ts (new), lib/punchRules.ts (new), lib/fiscal.ts, lib/opcosting.ts, lib/hotelFolio.ts, lib/openingBalances.ts, lib/reports/drilldown.ts, routes/opcosting.ts, routes/expenses.ts, routes/staff.ts, routes/loyalty.ts; web lib/bsDate.ts, contexts/notifications.tsx, pages (pos, order-log, orders, staff, expenses, inventory, receivables, chart-of-accounts and the date displays), components/school/SchoolReports.tsx. Tests: bsDate.test.ts, dateAudit.test.ts, appScan.test.ts (new), reportFormat.test.ts (Ashadh). No migration, no table change.
- Tests: full suite 946 passed, 2 skipped; both typechecks and builds clean.

## 2026-12-06 (bb): "1 day late"; hotel paying later, platform settlements and commissions (migration 044)
Owner, 2026-12-06. Branch hotel-platform-pay.

**Small fix:** every day count reads "1 day", not "1 days" (shared helper dayCount in lib/bsCore.ts): Receivables, Suppliers, supplier payables, fees aging, credit terms, course length, the lock days, the Owner page and the TDS / VAT due reminders.

**Hotel: paying later** (migration 044, approved by the owner with three changes; run on the server by the owner and deployed, recorded 2026-12-06):
- Decisions (owner, 2026-12-06): record now, post in H2b (nothing goes to LHC's ledger); a month's commission is due on the 15th of the next month, by the AD calendar month of check-out (settings: hotel_settings.commission_due_day, commission_month_basis); a platform payment with no due date is due on the check-out day; one commission line per booking; USD payouts and settlement numbering are left for later.
- hotel_payments: payer_kind, payer_name, due_day; new mode on_account. An admin check-out with a balance needs who pays (guest, OTA, agency, company, other), the due day and a reason, and becomes an open receivable.
- Settlements (POST /hotel/platform-settlements): platform or payer, bank (Nabil, HBL, cash), day, reference, amount received, one line per booking. In full: the commission becomes an open line (billed later). Net: the deducted commission is recorded, already settled. Nothing above what the payer still owes on a booking; two settlements at once lock the bookings in order. Void (admin, accountant) with a reason voids its deducted commission lines in the same transaction; a settlement whose billed commission is already paid is refused (void that commission first). An OTA-collect payment a settlement covers cannot be voided.
- Commissions: at check-out for a hotel-collect OTA or agency booking (the channel's or booking's % of what was invoiced); on a settlement; or typed (with a reason). Mark paid: Nabil, HBL, cash, or a third party's card (a reference required, the owner's H2b note). Void: admin, accountant.
- Screens: Hotel > Receivables (by platform or payer, one line per booking, days overdue, Record settlement, settlements of the last 90 days); Hotel > Commissions (by month and platform, due date, red when overdue, Mark paid, Add commission); payment state badge (Paid / Part paid / Unpaid / Owed by X, and a red "Unpaid at check-out") on the folio, the Rooms list, History and Today's leaving list; the folio says who owes what and by when; Hotel > Settings has the due day and AD/BS months.
- Registers: Payments by mode lists settlements (with the bank, in "Received") and commission paid (apart); new Platform receivables and Commission register; Excel and PDF of both, BS dates through the shared helper.
- Access: new area hotel_platform (accountant edits; supervisor and reception view); voids fixed (admin, accountant); every new route in lib/access.ts; access-baseline.json and access-deps.json regenerated (only the 11 new routes added).
- Files: db/migrations/044_hotel_platform_settlements.sql; lib/db schema hotel.ts, stays.ts; api lib/hotelSettle.ts (new), routes/hotelSettle.ts (new), lib/hotelFolio.ts (OWED_MODES), routes/hotelFolio.ts, routes/stays.ts, routes/hotel.ts, lib/reports/hotelRegisters.ts, lib/reports/exportDocs.ts, routes/reports.ts, lib/access.ts; web components/hotel/PlatformMoney.tsx (new), Folio.tsx, HotelRegisters.tsx, pages/hotel.tsx, pages/stays.tsx, lib/access.ts.
- Tests: hotelSettle.test.ts (new, runs 044 on PGlite): full settlement then the commission bill; net of commission; partial; over-settlement refused; two at once; void (with its deducted commission, same transaction); due on the 15th of the next month incl. December to January (and BS); check-out with a balance creates a receivable; reconciliation after every case (what a payer owes = deferred payments less active settlements, in plain SQL vs the screen; commission totals = sum of lines). hotel2a.test.ts updated (a balance at check-out now also needs the payer and due day).
- Run on a fresh copy of the production copy (migrations 001-043, then 044 twice, a new admin login): every new screen used once (settle full, net, partial, over-settle, void and re-enter, check-out with balance, commission paid by a third party, registers and exports, as admin, accountant, reception, supervisor, desktop and phone). Found and fixed: commission totals followed the filter (Paid showed 0 with "Open" chosen); a settlement typed in lower case kept the typed spelling; the registers' "Commissions" tab had the same name as the page tab.
- Open questions: none.

## 2026-12-06 (bc): Hotel H2b slice 0: USD, numbers and vouchers, hotel bundles (migration 045)
Owner, 2026-12-06 (H2b go-ahead; 045 approved). Branch hotel-h2b, NOT merged: the live server gets no H2b migration before LHC's go-live week is stable. 045 not run on the server.
- USD: a platform settlement or a commission payment may be in US dollars, at NRB's selling rate of its day (the latest earlier day when NRB has none; another rate needs a reason). amount_received stays the NPR the bank received (USD x rate); fx_difference = that NPR less what the settlement covers (bookings less commission deducted); a commission payment keeps paid_npr and paid_fx_difference = paid_npr less the commission. More than 10% away is refused as a typing mistake. Shown on the settlement list (Hotel > Receivables), Commissions, the Payments by mode register and the commission export.
- Numbers: settlements SD-ST-<FY>-00001, commission payments SD-CP-<FY>-00001 (nextVoucherNumber, 5 digits like Sulimha's other series; taken last, so a refusal never uses one; a void keeps its number; the fiscal year follows the voucher's day). Printable vouchers (A4, hotel_print_log 'settlement' and 'commission_payment'): the first print is the original, a reprint is the admin's with a reason and says COPY OF ORIGINAL - n.
- Bundles: the ready-made "Hotel front desk" gets hotel_platform view, "Hotel manager" edit (only adds; a new bundle version and an audit_log row). Adding a commission by hand is now a fixed rule (admin, accountant), like voids. access-baseline.json: the two print routes added; nothing else changed.
- Files: db/migrations/045_hotel_usd_numbers_bundles.sql; lib/db schema hotel.ts; api lib/hotelSettle.ts, routes/hotelSettle.ts, lib/hotelDocs.ts (settlementPdf, commissionPaymentPdf), lib/hotelFolio.ts (print types), lib/reports/hotelRegisters.ts, lib/reports/exportDocs.ts, lib/access.ts; web components/hotel/PlatformMoney.tsx, Folio.tsx (openPdf exported). Tests: hotelSettle.test.ts (USD at NRB's rate and typed with a reason, the 10% guard, gap-free SD-ST numbers with a void, SD-CP in USD, voucher print and COPY reprint, the by-hand rule; reconciliation after each), pageAccess.test.ts (045's bundles, versions, audit rows, a role given Hotel manager).
- Run on a fresh copy of the production copy (044 and 045 applied, admin logins): the hotel flow with a USD payout and a USD commission payment, both vouchers and a reprint, every GET route as every role (no 5xx), every page and tab as every role.

## 2026-12-07 (be): Hotel H2b slice 1: two books in one ledger (migration 046)
Owner, 2026-12-07 (046 approved as written). Branch hotel-h2b, NOT merged; 045 and 046 not run on the server.
- Owner's scope (2026-12-07): Sulimha is completely separate in viewing. LHC's pages and routes are fixed to the lhc book with no book switch anywhere; Sulimha's live only inside Hotel (Hotel > Accounts, its own access area hotel_books, admin and accountant; API under /hotel/books/*, fixed to sulimha). No report, total or dashboard adds the two books together. Hotel > Accounts will be a Tally-style accounting core (vouchers Receipt, Payment, Contra, Journal, Sales, Purchase, Debit note, Credit note; Day Book, Ledger, group summaries, Trial Balance, P&L, Balance Sheet, Cash and Bank books, bill-by-bill receivables and payables with ageing, party statements, bank reconciliation, chart and groups, fixed assets with depreciation, opening balances, period lock, month close, Excel and PDF under Sulimha's header). Out of scope: stock inventory, GST, cost centres, budgets; payroll last. Order: slice 2 (chart and hotel posting), slice 3 (mirror entries), then Hotel > Accounts (reports, vouchers, bills and bank reconciliation, fixed assets).
- 046: ledger_books (lhc, sulimha); a book on accounts (Sulimha's codes start with S, LHC's never do; a header and its accounts share a book), journal_entries (a line's account must be in its entry's book: trigger), posting_days and day_reopens ((book, day) keys), period_closes (one closed month per book), ledger_settings (id 1 lhc, id 2 sulimha from hotel_settings.sulimha_books_start), opening balance lines and log. Every existing row is lhc.
- Code: lib/books.ts (LHC, SULIMHA). Every ledger query names its book: LHC's posting, month close, opening balances, statements, VAT and TDS reports, Owner page, IRD audit trail and the gl routes name lhc; the journal engine (lib/ledger.ts), the period lock and the book reports (lib/reports/books.ts) take a book (LHC by default) for Sulimha's use from slice 2. An entry of the other book is "not found" (an LHC route never opens or reverses a Sulimha entry). The one deliberate both-books read: whether a customer was ever billed (lib/stayEvents.ts).
- Tests: ledgerBookLint.test.ts reads every API file and fails on a ledger query without its book (its scanner checked on good and bad samples), and on a "// book:" note with code after it. accountsMonth.test.ts: after the full Poush 2083 month, Sulimha's accounts, entries (with LHC's own document references), posting days, a closed month, a reopen and opening lines are written into the same tables; LHC's trial balance (to date and for the period), P&L, Balance Sheet, VAT return, TDS, fees, payroll register, posted days, a day's review, months, Day Book, Cash Book, a ledger, journals, accounts, settings and opening are identical before and after; an LHC route refuses the Sulimha entry; shown to go red when the Day Book's book filter is removed.
- Proof on the production copy (the copy with LHC's 19 posted days): 23 LHC views from the old code before 046, and from the new code after 046 with a Sulimha twin of every posted entry and day: identical, apart from the new "book": "lhc" field on 98 raw rows. The proof found a bug made during this work (a "// book:" note put mid-line commented out the LHC journal list's order and limit); fixed, and the lint now refuses it.
- Whole-app scan on a fresh production copy (044, 045, 046, admin logins): LHC's ledger started, opening filled and confirmed, 19 days posted; every new row in the lhc book; the hotel flow with USD; every GET route as every role (no 5xx); every page and tab as every role.

## 2026-12-07 (bf): Hotel H2b slice 2: Sulimha's chart and posting (migration 047)
Owner, 2026-12-07 (047 approved with S3100 Drawings and chart change requests; the accountant's answers: S2150, S2160, S4150 (ask about VAT once registered), BS month-end accrual, S3100, headings kept). Branch hotel-h2b, NOT merged; 045 to 047 not run on the server.
- Chart (docs/specs/sulimha-chart.md): 15 groups and 39 accounts in the sulimha book; editable in Hotel > Accounts (admin, accountant): adding and renaming at once; code and type only while unused; moving to another group and deactivating (only at zero) wait for the accountant (the admin when the accountant asked), never decided by the person who asked; an account ever used is never deleted; every change in the audit log with old and new value (written after the change commits). The accountant approves the chart; nothing posts before.
- Posting (lib/sulimhaBooks.ts; one entry per document per book, Sulimha's own series S-RV, S-PV, S-SJ, S-CN, S-JV, S-CT, S-OP): deposits and payments (to S2360), refunds, kept deposits (S4150), invoices (S1300 / S4000, S4100, S4950, S2200), credit notes (S4900, S2200), the platform's share (S1310 from S1300), deposits applied to invoices (one entry a day), platform settlements in full or net with the USD exchange difference (S7200), billed commission (S6900 / S2150) and its payment (bank, cash or S2160, USD difference to S7200), device settlements (bank + S7000 / S125x-S127x), cash box counts (S7050). A document voided later is reversed on the void day (reverse-and-repost). Nights slept but not invoiced are accrued at each BS month end (S1320 / S4000) and reversed on the 1st. Period lock per book. Nothing before the start posts; the opening (as at the day before) is filled from the same figures.
- Checks after each posted day: S1300 by guest, S1310 and S2150 by channel, S2360 = deposits held, the four device accounts = takings not settled, S1100 = the day's cash count.
- Reports: Sulimha's Trial Balance, P&L and Balance Sheet, read from the sulimha book's entries outwards (the filter, not the S-code convention, keeps LHC out).
- Screens: Hotel > Accounts (Days with the checks, Trial Balance, P&L, Balance Sheet, Chart with requests and approval, Opening); Hotel > Cash & devices (front desk: cash box count, device takings to settle). Access: area hotel_books (accountant); cash counts and device settlements under hotel_money; voids, chart decisions, chart approval and opening confirmation are fixed rules.
- Engine: journal lines carry an OTA / agency (channel); Sulimha's sub-ledger rules apply only to S-codes (LHC's unchanged); a Sulimha reversal is numbered S-JV (never in LHC's JV series); Hotel > Settings moves the Sulimha start date only while its book is empty.
- Tests: sulimhaBooks.test.ts (a week: the gate, the opening, every document type, a USD payout and payment, a void, a credit note, the accrual and its reversal; every day's checks agree; balances and the P&L worked out by hand; Sulimha's statements unchanged by LHC entries, shown to go red when the book filter is removed from the P&L/Balance Sheet query or the Trial Balance query); ledgerBookLint.test.ts (no export or PDF declares a book column, shown to go red with one planted); accountsMonth.test.ts tolerates 047's chart.
- LHC unchanged: the 23 LHC views on the production copy with 19 posted days are identical between the old code (before 046) and slice 2's code after 044-047 with Sulimha twins of every posted entry (apart from new empty fields on raw rows).
- Whole-app scan on a fresh production copy (044-047, admin logins): Sulimha's gates, chart edits and approval, the opening fill (checked against the folios), a cash count, the device list; LHC's ledger posted (19 days); the hotel flow with USD; every GET route as every role (no 5xx); the new tabs as admin (desktop and phone), accountant, reception and supervisor; every page and tab as every role.
- Open question for the owner: the BS converter (checked by the owner against Hamro Patro) gives 2027-01-14 as 30 Poush 2083 and 2027-01-15 as 1 Magh 2083; the spec and the default start say "1 Magh 2083 (2027-01-14)". Which is meant: start on 2027-01-15 (1 Magh, opening as at 2027-01-14), or keep 2027-01-14?

## 2026-12-07 (bg): Sulimha's books start 1 Magh 2083 = 2027-01-15
- Owner's answer to the open question of slice 2: the books start on 1 Magh 2083, which is 2027-01-15 (2027-01-14 is 30 Poush); the opening balances are as at 2027-01-14.
- Changed: the code default (routes/hotel.ts, lib/db/src/schema/stays.ts), comments (lib/sulimhaBooks.ts, schema/ledger.ts), CLAUDE.md, docs/specs/step10-hotel.md (5.4, the decisions table, 5.3's opening row, 7's columns), docs/specs/sulimha-chart.md, the IRD pack's schema overview, hotel1.test.ts. GO-LIVE's "Poush ends 2027-01-14" is LHC's month close and was already right.
- The stored setting and the column default move to 2027-01-15 in migration 048 (slice 3, waiting for the owner's approval); migrations 032 and 046 are not edited (032 has run; 046 was approved as written). Until 048 runs, Hotel > Settings > Books start can be set by hand while Sulimha's book is empty.
- Tests run: hotel1.test.ts and sulimhaBooks.test.ts (43 passed).

## 2026-12-07 (bd): Sulimha's invoice, credit note, receipt and statement PDFs redesigned (no migration)
Owner, 2026-12-07: "less congested". Same content, numbering, COPY labelling, VAT rules and BS/AD dates.
- A header band (Sulimha's name, address and PAN left; title, number, date and the COPY label right); two equal boxes side by side (Billed to / Stay; Credited to / Against; Received from / For; Guest / Stay), each line "Label value" so a long value wraps under itself; the items table with 6pt padding and light rules, its heading repeated on a new page; room nights in a row at the same rate are one line with their dates and nightly rate; the totals box on the right (Taxable amount, VAT 13%, Total on a heavier rule; then Less credit notes, Paid, Owed by <platform or payer>, Balance due); "In words" on its own line; 8pt notes; the signature 40pt below.
- The invoice print shows the booking's payments applied to its open invoices oldest first, and the part a platform or payer still owes (lib/hotelSettle owedLines) as "Owed by X".
- Files: api lib/hotelDocs.ts, routes/hotelFolio.ts (invoicePay). Test hotelDocs.test.ts (night grouping; long names, a 12-line and a 40-line invoice, USD, credit-noted with COPY, credit note, receipt, statement); the PDFs were rendered to PNG and checked by eye, and two real invoices were printed from the production copy.

## 2026-12-07 (rh1): Rehearsal 1 (GO-LIVE part 3, steps 1 to 9) and its fixes (branch rehearsal1-fixes, from main)
- Run by Claude as the accountant on a local copy of production (prod_at_033 + 034-044 from main; ledger start 2026-11-17), with 20 café days generated through the real API with its clock set to each day (the dump has no trading after August). Report, SQL and CSVs: docs/golive/rehearsal-1/.
- Steps 1 to 9 pass after one blocker. The independent checks (journal and source tables against screens and exports) found no difference.
- **B1 (blocker, fixed):** an opening filled from the app after the start could be confirmed, counting every document since the start twice. lib/openingBalances.ts: confirm refuses system lines from a late fill (typed lines pass); the late-fill warning counts only receipts and bills dated on or after the start (an opening bill dated before it, typed later, belongs in the opening). Tests: appScan.test.ts (new, red without each fix); gl.test.ts and periodLockStart.test.ts were late fills themselves (invoice moved before the start / opening typed).
- **F1 (fixed):** components/hotel/PlatformMoney.tsx asks for payment badges only when the role can view hotel_desk, hotel_money or hotel_platform (staff, head chef and head barista got a 403 on every Hotel visit since 044).
- **F2 (fixed):** docs/GO-LIVE.md part 3 steps 1, 6, 7 and docs/golive/opening-balances.md now say what the app does (no late fill; a change is reversed on its own day; a locked day refuses a void until reopened).
- Open: F3 posting time grows with the ledger (0.4 s to 1.8 s a day over 20 days); F4 closed-month message says "day"; F5 free-text expense categories at the API. For the owner: D1 a cancelled paid cash bill takes cash out of 1100 but no drawer (only an ack); D2 recipe costs missing; D3 the opening entry in the period columns; D4 three August test bills with VAT.
- No migration. Nothing run on the server. Tests: full pnpm test, both typechecks and builds (see the commit).

## 2026-12-07 (rh1b-a): F4, F5, D1, D3 and the opening timing (branch main-1b, from main)
- **F4:** in a closed month, every lock message (a paid bill's, the payroll's, a fee invoice's) says "ask the admin to reopen the month" (lib/periodLock.ts). Test: monthClose.test.ts.
- **F5:** the API refuses an expense or petty-cash category that is not on the page's list and not added by the accountant under Expense categories (routes/gl.ts unknownExpenseCategory; expenses.ts POST and a changed category on PATCH; cash.ts payout). Tests: appScan.test.ts; four tests used invented categories and now use listed ones.
- **D1 (owner):** cancelling or crediting a paid bill with a cash part asks where the refund came from: today's drawer or the owner's pocket (lib/cashRefund.ts). It is recorded on today's drawer as a movement whose kind says what it does to the drawer and what it posts (refund, refund_noted, refund_owner, refund_owner_in; a credit carries 4900 and its VAT share). The drawer, the cash book (routes/ledgers.ts) and posting (postingRules.ts refundEntry, glPosting.ts) follow it; a refund cannot be voided on its own; today's drawer must be open. A credit never refunds more than the bill's cash. The month close checks cash (1100) against the drawer's last count in the month: a difference blocks unless the admin closes with a reason (kept in the close's totals and in the audit log). The Orders page asks the question (and no longer says "Order cancelled" when the cancel was refused); the drawer page shows refunds. Test: d1Refunds.test.ts (every kind, the guards, the posting, 1100 = drawer, the month close; red without the drawer change).
- **D3 (owner):** the period Trial Balance shows the opening entry (kind opening) in the Opening columns, not as movement; closings and balance unchanged (lib/reports/books.ts trialBalancePeriod; the Excel and PDF follow). Tests: reports4a.test.ts (new, red without the change; the Day Book total now equals movement plus the opening entry).
- **GO-LIVE:** the opening is confirmed on Dec 16 before the first bill, with Fill from the app or typed figures; after the first sale only typed figures as at 2026-12-15; the accountant's final figures by Dec 15; the owner (admin) confirms, not the accountant (GO-LIVE.md, golive/opening-balances.md, golive/training-accountant.md).
- No migration. Nothing run on the server.

## 2026-12-07 (rh1b-b): Rehearsal 1B and its fixes (branch main-1b)
- Rehearsal 1B on a fresh copy (rehearsal 1's 20 days): Mangsir and Poush payroll, school fees (instalments, a sponsor's receipt with TDS, a withdrawal credit note, a refund), VAT switched on (abbreviated and full tax invoices, a credit note, a VAT bill, the VAT return filed), TDS deposits, emails captured, two users at once, every PDF and print rendered and looked at. Report and evidence: docs/golive/rehearsal-1b/.
- **B2 (blocker, fixed):** two KOTs on one open bill at the same moment lost one amount (a Rs 1,200 bill showed Rs 800) and repeated KOT numbers. routes/orders.ts and routes/public.ts: a table's KOTs go one at a time (pg_advisory_xact_lock on the table, the open bill FOR UPDATE), the total is raised in SQL, the items are written in the same transaction. Proven on PostgreSQL (PGlite cannot show the race; d1Refunds.test.ts keeps the behaviour).
- **F6 (fixed):** two first orders on a table at once made two bills (the same lock). **F7 (fixed):** the same day posted twice at once answered 500; now 409 (lib/glPosting.ts). **F8 (fixed):** a document number split across two lines in a narrow PDF column (lib/reportExport.ts: one word with digits never wraps).
- For the owner: D5, the USD line on a rupee guest's hotel invoice.
- No migration. Nothing run on the server.

## 2026-12-07 (bh): H2b slice 3: Sulimha's book mirrors LHC's entries on what Sulimha owes LHC (branch hotel-h2b, migration 048)
- main (rehearsal 1, 1B, D1, D3) merged into hotel-h2b; conflicts resolved (LHC's month close keeps its book and gains the cash check; the period trial balance keeps the book filter and the opening columns).
- lib/sulimhaMirror.ts: every LHC entry touching LHC's 1300 for Sulimha Durbar or 1280 gets one Sulimha entry keyed to it (source lhc_entry): breakfast S5100 / other café charges S5110 against S2400; Sulimha's payment S2400 against the paying account (customer_receipts.sulimha_account) and S2250 its TDS; café takings on Sulimha's machines S1250/S1260 against S2410; Sulimha's transfer S2410 against the sending bank (settlements.sulimha_account, else the machine's own) and S7000 the fee. Reversals mirror the same way. An LHC journal by hand is a lasting warning on the Days screen until a Sulimha journal linked to it is posted (POST /hotel/books/lhc-links/:id/journal, admin and accountant).
- lib/sulimhaBooks.ts: a Sulimha day waits for LHC's (once LHC's ledger is live); the check "S2400 + S2410 = LHC's receivable from Sulimha (1300 + 1280, as posted)" is the only LHC figure on Sulimha's side; the opening fills S2400 and S2410 from LHC's ledger as at the day before the start and refuses to confirm until LHC has posted that day; the device check counts café takings on Sulimha's machines from the start.
- LHC side: a receipt from Sulimha Durbar (from Sulimha's books start) names the paying account (Receivables asks); a Sulimha machine settlement may name the sending bank (Settlements asks). LHC's postings never read these columns.
- Tests: sulimhaMirror.test.ts (the worked month: opening gate, four mirrors, the check 2,000 = 2,000; the four extra tests: an LHC reopen after both books locked, the opening gate, no adding of the books, the lasting warning), red without the engine hooks; access baseline (one new fixed route) and the page map regenerated.
- Migration 048 (approved): not run on the server. Docs: docs/specs/sulimha-chart.md (the mirrored rows).

## 2026-12-07 (bi): H2b reports piece: Sulimha's statements in Excel and PDF; device settlement numbers and vouchers (branch hotel-h2b, no new migration)
- Hotel > Accounts: Trial Balance, P&L and Balance Sheet each have Excel and PDF (exports sulimha-trial-balance, sulimha-profit-loss, sulimha-balance-sheet), built from the same functions as the screens, under Sulimha's header (name, address, PAN from Hotel settings: 108826304), Sulimha's book only. Access: area hotel_books (lib/access.ts exportArea). Files of Sulimha's reports are named without the "LHC_" prefix (lib/reportFormat.ts fileName); this also renames the existing Sulimha hotel registers' downloads.
- Device settlements (Hotel > Cash & devices): a new settlement takes SD-DS-<FY>-00001 by its received day, last, after every check (gap-free; a refusal takes none; a void keeps its number). POST /hotel/device-settlements/:id/print prints the voucher (hotel_print_log doc type device_settlement, from 047): the original by anyone who records settlements (hotel_money edit), a reprint by the admin with a reason, "COPY OF ORIGINAL - n". Settlements recorded before have no number and no voucher.
- The "to settle" list and the settlement's takings include café bills paid on Sulimha's card machines from Sulimha's books start (slice 3: LHC's money, owed through S2410); the voucher shows that part apart.
- Tests: sulimhaMirror.test.ts gains two (exports: header, PAN, the screen's figures, no book column, no LHC header, hotel_books only; the device settlement: café takings listed, SD-DS- numbering, print and reprint rules), both red with the header or the numbering removed. Access baseline (one new route) and page map regenerated.
- Tables touched: hotel_device_settlements (settlement_no now filled), hotel_print_log. Migrations: none new; 045 to 048 not run on the server.

## 2026-12-07 (rh1c): D5 and Rehearsal 1C (branch main-1c)
- **D5 (owner):** the hotel invoice prints "For information: US$" only for a booking priced in US dollars (lib/hotelFolio.ts stores no rate for a rupee booking; lib/hotelDocs.ts hides it on older ones). Test: hotelUsdLine.test.ts.
- Rehearsal 1C on a copy of 1B's end: card and QR refunds, payroll with an advance, a fine and overtime, a VAT credit carried over three months, iCal emails, Excel under English (India). Report and evidence: docs/golive/rehearsal-1c/.
- **B3 (blocker once VAT is on, fixed):** a paid VAT bill cancelled from Orders stayed in the VAT sales book while the ledger reversed it, so the month could not close or file its return. lib/reports/vatReturn.ts: such a cancel is nil in its month and negative in a later one; a D1 part refund is a negative line with its VAT share; routes/orders.ts stamps the cancel's correction with the app's clock. Test: d1Refunds.test.ts.
- **F11 (fixed):** the day's cash movement check counts a cancelled bill's late reversal with its refund (lib/glPosting.ts). **F10 (fixed):** long labels wrap in the Excel files (lib/reportExport.ts). hotelIcal.test.ts can write its emails to a file (ICAL_MAIL_DUMP).
- For the owner: G1 (how card and QR refunds are paid back), D6 (months closed out of order).
- No migration. Nothing run on the server.

## 2026-12-07 (rh1d-a): G1 card and QR refunds, D6 month order, GO-LIVE region line (branch main-1d, from main a5329e3)
- **G1:** cancelling or crediting a paid bill's card or QR part asks how it went back: on the card machine (or QR), or by bank transfer from Nabil or HBL (Orders: one dialog with the cash question; Credit: one list). New lib/cardRefund.ts and table card_refunds (migration 049, insert-only).
  - Machine: no entry for a cancel (the sale's reversal credits the machine's receivable); a credit Dr 4900 + its VAT share / Cr the machine's receivable. The refund nets that machine's settlement of the refund day: Settlements shows "refunds to net" and the fee is worked out on the net. Allowed only while today's takings on the machine cover it (a same-day cancel always); otherwise the screen says to refund by bank. Claude's rule, for the owner to confirm.
  - Bank: a cancel Dr the machine's receivable / Cr the bank (the machine still pays the bill); a credit Dr 4900 + VAT share / Cr the bank.
  - A bill cancelled with a card refund still counts in its paid day's machine takings (the machine took the money); Settlements, the ledger's unsettled-machine check and the owner's view use one helper (machineCellsBetween). Card credits are negative lines in the VAT sales book ("Card refund #n"). The report drill-down shows a card refund.
- **D6:** lib/monthClose.ts: a month closes only after every earlier month since the ledger start is closed ("Close Poush 2083 first: months close in order").
- **GO-LIVE:** the accountant's setup list says the PC region must be English (India), not only the digit grouping.
- Tests: g1CardRefunds.test.ts (cancel on the machine the same day; machine refund refused beyond today's takings; bank refunds; credits by machine and bank; independent SQL of card_refunds and the bank and receivable balances; settlements net the refunds with the fee on the net; VAT share in the posting and the VAT book; D6 order), red with the netting or the order rule removed.
- Migration 049_card_refunds.sql: new, NOT run on the server (needs the owner's approval). Tables touched: card_refunds (new); journal entries of source card_refund (voucher CR).

## 2026-12-07 (bj): main-1d merged into hotel-h2b; G1 on Sulimha's machines; Rehearsal 1D; the server plan (branch hotel-h2b)
- main-1d (G1 card and QR refunds, D6 month order, migration 049) merged into hotel-h2b. D6 filters LHC's month closes by book (Sulimha has no month close yet).
- G1 on Sulimha's machines: a café bill on a Sulimha machine refunded on the machine nets Sulimha's device settlement and device check (a bill cancelled with a card refund still counts on its paid day); refunded by LHC's bank, Sulimha still owes it. The mirror maps a card refund's 1280 line to the machine's S1250/S1260 against S2410 (lib/sulimhaMirror.ts, routes/sulimhaBooks.ts, lib/sulimhaBooks.ts). Tests: sulimhaMirror.test.ts (test (1) now refunds by bank, so its check carries the 400 still owed; a new test credits a Sulimha-machine bill on the machine), red with the mirror rule or the netting removed.
- Rehearsal 1D (docs/golive/rehearsal-1d/): main alone and main + hotel-h2b on two fresh copies of production, the same LHC steps of rehearsals 1, 1B and 1C and Sulimha's week; 80 of 81 LHC views identical, the Audit trail has three rows without amounts (two written by 045, Sulimha's chart approval). Independent SQL for both books agrees. Every new PDF rendered and read. No blocker. Findings R1 to R4 in the report.
- docs/golive/rehearsal-1d/SERVER-PLAN.md: why the old code cannot run on 046's schema (with evidence), the backup, pre-flight, 045 to 049 in order, post-checks, deploy, the restore-and-swap; dry-run on a fresh copy.
- Migrations 045 to 049: none run on the server.

## 2026-12-07 (bl): R2, R3, R4 and the drawer training line (branch release-dec9, from hotel-h2b)
- **R2 (owner):** Sulimha's posting follows LHC's rule: a document already voided when its day is posted is left out (it was posted on its day and reversed the next). Sulimha's checks count a voided document as at a day only when its day had been posted (lib/sulimhaBooks.ts activeAt/commissionAt). Test: sulimhaBooks.test.ts (a deposit typed wrong and voided the next day, before posting: never posted; the cash check agrees), red without the change.
- **R3 (owner):** LHC's Audit trail leaves out Sulimha's actions (audit actions "sulimha ..."); Hotel > Accounts > Audit trail shows them, with Sulimha's day reopens and month closes (lib/reports/irdRegisters.ts, GET /hotel/books/audit-trail, area hotel_books). Test: sulimhaBooks.test.ts, red without the filter.
- **R4 (owner):** the guest statement shows each amount with its own currency (US$ for a USD booking's nights, Rs. for the rest) under "Amount" (lib/hotelDocs.ts). Test: statementCurrency.test.ts.
- **Training:** docs/golive/training-cafe.md: the supervisor closes yesterday's drawer before opening today's (rehearsal 1D, R1).

## 2026-12-07 (ids): booking reference optional; the main guest's ID at check-in for every guest, asked in a dialog (branch hotel-ids, from main a5329e3)
- **Booking:** the reference is optional for every channel on create, edit and the calendar-sync completion (routes/hotel.ts, routes/hotelIcal.ts); one that is entered is still unique per channel (now also checked on completion). An OTA or agency booking without one shows a "no booking reference" badge on the Today rows, the reservation list and dialog, and Receivables (pages/hotel.tsx, components/hotel/PlatformMoney.tsx). The sheet import no longer invents "sheet row N" (routes/hotelImport.ts).
- **ID:** optional at booking (nationality, ID type and number). At check-in the main guest's ID type and number are required for every guest, Nepali or foreign (lib/hotelFolio.ts idProblem); children need none; nationality stays optional. The API refuses with needsId and "The main guest's ID is needed to check in: ...".
- **The dialog:** components/hotel/GuestIdAsk.tsx. Check in opens it right there (nationality, ID type, ID number; known values filled in; citizenship preset for a Nepali guest, passport for a foreigner; the first empty field focused); "Save and check in" sends the check-in again with the ID, which the server saves in the same transaction. Used by the Today tab, the booking dialog (typed, calendar-sync and imported bookings), the folio (new Check in button) and the Rooms tab walk-in.
- Tests: hotelIds.test.ts (a Nepali guest without ID refused; the dialog's path saves and checks in; a refused check-in keeps no ID (one transaction); a booking with no reference and no ID created and edited; duplicates refused on create and edit; the walk-in), red with the old rules; 11 test files now send an ID with their check-ins; hotel1's reference test and hotelImport's expectation updated; hotelIcal shows a completed import still needs the ID. Browser check of all four paths and the statement print: docs/golive/hotel-ids/.
- No migration.

## 2026-12-07 (bm): release review fix: the double-post guard recognises 046's key name (branch hotel-h2b)
- lib/glPosting.ts postedTwice(): the same LHC day posted twice at once answered 500 after migration 046, because the guard looked for the key name posting_days_pkey and 046 renamed it posting_days_book_day_pkey. Both names are recognised now (409 "was posted a moment ago by someone else").
- Grep of every check that reads a constraint or index name: only this one depended on a name 046 to 049 change (taxes.ts reads tax_payments_vat_month_key, which none of them touch; the others match the error code only; the one ON CONFLICT target on a re-keyed table, ledger_settings.id, is still its key). Sulimha's posting takes an advisory lock and re-checks inside it (a clean 400).
- Test: postedTwice.test.ts raises the real duplicate-key error with the key before 046 and after it, red with the old guard. The race itself on real PostgreSQL: docs/golive/release-dec9/.

## 2026-12-08 (bn): late check-in, no-show cut-off and reinstating; Sulimha's chart approval and where used (branch release-dec9-layout)
- **Late check-in (migration 050):** hotel_settings.arrivals_due_until (default 12:00, Hotel > Settings "Arrivals stay due until (the next day)"). Hotel > Today: a booking stays under "Arriving tonight" with Check in until its arrival's cut-off ("Late arrival: booked from ..., due until ..."), then shows under "Did not arrive" with "Check in (late arrival)" and No-show. The booking dialog shows "Check in (late arrival)" too. Check-in keeps its rules (the ID dialog, the cleanliness override, one transaction); a booking whose departure is today can check in until its cut-off (a one-night booking for yesterday at 01:30).
- **No-show:** only after the cut-off ("The guest may still arrive: a no-show can be marked after <date> <time>"); the confirmation says every night is released and that it can be reinstated within 24 hours. The nights it releases (with their rates) are kept in its reservation event.
- **Reinstate:** POST /hotel/reservations/:id/reinstate (hotel_desk edit), within 24 hours of the no-show, only if every night is still free and no deposit was kept or refunded since: the nights and rates come back, the booking is confirmed again, a "reinstated" event is logged. Nights are charged from the booked arrival date as before.
- **Sulimha's chart:** the admin may approve it (who and when shown); "Where used" on every account (posting rules, opening lines, journal lines, devices, banks, LHC's records); moving or deactivating an account a posting rule uses is refused (the rules are fixed in the app, so they cannot be re-pointed from the screen; rename instead); the audit entry of a rename, move or deactivation names the postings it touches (lines, entries, first and last entry number).
- Tests: hotelLate.test.ts (01:30 check-in for yesterday's booking; the cut-off for Today and no-show; a one-night booking after its cut-off refused; reinstated and checked in late; reinstatement refused when a night is taken and after 24 hours; the setting), chartUses.test.ts (every code the rules use is listed; the admin approves), sulimhaBooks.test.ts (where used, the rule refusal, the rename's audit), hotel1.test.ts updated for the cut-off. Each red with its change removed.
- Migration 050_late_arrival.sql: new, NOT run on the server (needs the owner's approval). SERVER-PLAN.md now names one branch (release-dec9-layout) and migrations 045 to 050.

## 2026-12-08 (bo): check-out with a balance, the OTA's share, who collects, the Hotel tabs (branch hotel-checkout-rules)
- **Check-out with a balance:** no one, the admin included, checks out while the folio has a balance due (the reason-only path and onAccountAtCheckout are gone). The dialog offers "Take the payment now" or, for the admin, "Record as owed by" (company, agency or other; payer name, due day, reason): POST /hotel/reservations/:id/owed-by (fixed rule, admin) writes the on_account line for the balance, shown on Hotel > Receivables; check-out then passes. Over-payment refund and invoiced-nights rules unchanged.
- **The OTA collects:** issuing an invoice records the OTA's or agency's share (the invoiced room nights) as owed by the channel (ota_collect / agency_credit, no receipt number); a credit note lowers it (never below what is settled). Only what the guest owes beyond it (extras) blocks check-out. OTA collect / agency credit cannot be typed on a hotel-collects booking.
- **Who collects:** PATCH collectModel follows lib/hotelSettle.ts changeCollectModel (rules in CLAUDE.md, owner 2026-12-08); event collect_model_changed.
- **Hotel tabs** wrap onto more rows (no sideways scroll); all 14 visible at 1366px (2 rows) and 390px (5 rows).
- Tests: hotelSettle.test.ts (receptionist and admin blocked; empty payer name refused; owed-by then check-out, line in Receivables; OTA booking with and without extras; who collects on confirmed, checked-in and checked-out bookings with payments, settlements and commissions); hotel2a, fixPack1203, sulimhaBooks updated for the automatic OTA line.
- No migration.

## 2026-12-08 (bp): browser check of the check-out dialog; "the OTA collects" only on an OTA or agency booking (branch hotel-checkout-rules)
- "Who collects = the OTA" is refused on a booking whose channel is neither an OTA nor an agency, at booking and on a change ("Only a booking made through an OTA or an agency can be collected by the OTA..."); a direct or walk-in booking with no choice given is always "the hotel collects". Test in hotelSettle.test.ts.
- Fix found in the browser: Hotel > Rooms showed a "Stay closed" toast when check-out was refused and the balance dialog opened (or a reason prompt was cancelled). It now shows only when the stay really closed.
- Browser walkthrough on a test copy: the admin records "owed by" a company and checks out (the line on Hotel > Receivables); the receptionist sees "Record as owed by" as admin-only and is refused; an OTA-collects booking is invoiced and checked out by the receptionist, its share under the OTA on Receivables.

## 2026-12-08 (bq): Inventory > Stock by date and Summary fixes (branch stock-by-date-fixes)
- **Bar showed nothing:** the Department list sent "bar", but ingredients are stored "kitchen" or "drink", so the drink side always came back empty (Stock by date, its Excel and Summary). The list now offers Kitchen and Drink; the server refuses any other department with a message instead of an empty list. The test fixture had used "bar" too, which hid it.
- Choosing a department now clears an ingredient from the other department (it left the list empty).
- Staff member matches whatever the case ("Rojal" = "rojal"); an order number that is not a number is refused with a message (it was ignored, showing every order).
- A range with more than 5,000 rows (20,000 in Excel) now says the list is cut, instead of cutting it silently.
- Tests: stockCounts.test.ts (drink rows and Summary; "bar" refused; staff case; bad order number; truncated). Browser check at 1280px and 390px.
- No migration.

## 2026-12-08 (br): Inventory add and edit follow the access grid (branch inventory-grid-edit)
- Owner, 2026-12-08: giving a role edit on Inventory did not let it add or edit ingredients, waste or equipment: the routes still checked the role name (admin, supervisor, head chef, head barista). Now a new edit-only area, "Ingredients, waste and equipment: add and edit" (inventory_items), decides: POST/PATCH /inventory, adjust, components, POST /waste, POST/PATCH /equipment and the equipment log. Defaults are who could do it before (supervisor, head chef, head barista; the admin always), so nothing changes on deploy. The "Inventory" area keeps view, counts and stock requests (its edit was already given to the accountant and staff for counts, so it could not be reused without opening ingredient editing to them).
- Fixed in code: the head chef works on kitchen stock only and the head barista on drinks only; removing ingredients, waste entries and equipment stays the admin's.
- The Inventory page buttons follow the same rule; a disabled button names the box to ask for.
- Access baseline re-recorded: 8 write routes now refuse the accountant and staff at the grid (they were refused before by the role check, which the empty-body matrix did not reach).
- Tests: pageAccess.test.ts (defaults as before; staff given the area add and edit in both departments; removing refused; the head chef refused on drinks). Browser check.
- No migration. A role on a custom bundle (not a "(standard)" one) needs the new box ticked in Users > Page access.

## 2026-12-08 (bs): the admin moves an ingredient to the other department (branch inventory-grid-edit)
- Owner, 2026-12-08: Black tea and Caramel syrup belong under Drink / Coffee. The edit dialog had no department and the server dropped one if sent, so a misfiled ingredient could not be moved. Now the admin sees a Department field when editing (with a confirmation); PATCH /inventory/:id moves it (admin only, 403 for anyone else; an unknown department 400). The K/D name prefix and the category follow; the stock and its history stay (no stock movement). The head barista then edits it, the head chef no longer.
- The "Will be saved as" hint follows the chosen department.
- Tests: pageAccess.test.ts (supervisor refused; same-department edit unchanged; the admin's move; prefix, category and stock; no log row). Browser check.
- No migration.

## 2026-12-10 (bt): paid-bill cancel reason, POS duplicate warning, department move lock (branch order-duplicates)
- Cancelling a paid bill (Active Orders) opens "Why is this paid bill cancelled?" with quick picks and Other (text); the server refuses a blank reason on a paid bill (needsReason). The correction reads "Order cancelled after payment — full refund — <reason>", so the VAT sales book (LIKE prefix) still finds it; the reason is on the drawer and card refund rows and in audit_log (order_cancelled, with the amount). Unpaid bills: a plain confirm, as before.
- POS: the same items and quantities as a KOT on the same table (or for the same take-away customer) in the last 10 minutes answers 409 "Possible duplicate: <who> placed the same items N minutes ago (order #, KOT)"; the till asks "Place it again?" and resends with confirmDuplicate. The refused request frees its request id. QR orders, room tables, missed orders and take-away with no customer are not checked.
- Moving an ingredient to the other department is refused once LHC has any posted day, with a pointer to a stock adjustment.
- Tests: orderDuplicates.test.ts (new), d1Refunds (reason needed; correction text; audit row), g1CardRefunds, pageAccess (move lock; a Sulimha posted day does not count).
- No migration.

## 2026-12-10 (bv): Recipes dialog: change a quantity in place (branch recipe-edit-qty)
- Owner, 2026-12-10: in Menu > Recipes, click an ingredient's amount to change its quantity and waste quantity on the same row (Save / Cancel, Escape cancels); the costing sheet and the item's calories refresh. No delete and re-add.
- PATCH /menu-items/:id/recipes/:ingredientId now takes quantityRequired and/or wasteQuantity (each 0 or more; one of them required). Same permission as before (Menu edit).
- Tests: recipeEdit.test.ts (new: quantity only, waste only, both, costing; refusals; a role without Menu edit). Browser check at 1280px and 390px.
- No migration.

## 2026-12-11 (bw): hotel extras on their own invoice (branch hotel-extras-invoices)
- Owner, 2026-12-11: every room price includes 13% VAT (unchanged); only extras get VAT on top. The room invoice now holds the room nights only. "Invoice extras" (folio, and the check-out dialog) issues a separate invoice of the folio charges in the same series; while Sulimha's VAT is on the desk picks "Add 13% VAT on top" (default) or "already include 13% VAT"; with VAT off nothing is added. Buyer details follow the booking's last invoice. Its PDF, credit notes and Sulimha's books (S4100, VAT to S2200) work as for a room invoice. An invoice with no room night is an extras invoice: no new column.
- Charge items and typed folio charges default to "+ VAT" (tick "Amount includes VAT"); rates, nights and typed booking rates are unchanged. Hotel > Settings (admin): "Mark all charge items as + VAT" (count first, audited, refused once a tax invoice exists).
- Commission at check-out = the channel's % of the room invoice only (roomInvoicedOpen: night lines after credit notes, VAT inside); it was the whole open invoice. The OTA's share uses the same figure.
- Check-out: "Issue the room invoice before check-out" for nights, "Invoice the extras first" for charges (the dialog opens Invoice extras, then retries); the balance due covers both invoices. "Not invoiced yet" includes the 13% expected on "+ VAT" extras. The invoice print spreads a payer's owed share over the invoices once (room invoice first).
- Tests: hotelExtras.test.ts (new); hotel2a and hotelSettle split their mixed invoices into room + extras.
- No migration.

## 2026-12-11 (bx): extras follow-up (branch hotel-extras-invoices)
- While Sulimha's VAT is on, "Not invoiced yet" and the balance count 13% on every pending extra (the default at Invoice extras), even a line marked "includes VAT"; the folio says "13% VAT will be added when you invoice the extras (you can choose 'already included' there)".
- Charges after check-out: the admin only, with a reason (audit_log "hotel charge after check-out"); anyone else is refused. Recording "owed by" now also works on a checked-out booking; a checked-out folio with a balance links to it.
- The folio header follows the server's VAT day (it read the browser's clock).
- Browser walkthrough (local copy, 1280px and 390px): OTA room invoice, laundry, Invoice extras with VAT off and on, check-out blocked then allowed after payment; Rooms tab check-out opening Invoice extras and retrying; a direct guest paying the extras with a receipt.
- Tests: hotelExtras.test.ts (old includes-VAT line counted; charge after check-out). No migration.

## 2026-12-13 (by): counter sales without a booking (branch hotel-counter-sales)
- Owner, 2026-12-11: Sulimha sells souvenirs and other items to people who are not guests. Hotel > "Counter sales & cash" (the money tab, renamed; no new tab): New counter sale with lines (item, quantity, price), quick items from the hotel charge list (usual price and + VAT mark, editable), an optional buyer, PAN and address, and the extras invoice's VAT choice (while Sulimha's VAT is on: "Add 13% VAT on top", the default, or "These prices already include 13% VAT"; with it off nothing is added). Paid in full at the sale in one or more lines on Sulimha's modes (cash, Nabil/HBL POS, Nabil/HBL QR). Save prints the invoice, which is also the receipt.
- A counter sale is a hotel invoice with no booking (reservation_id NULL): the same SD- / SD-TI- series, PDF layout (a "Received (counter sale)" box instead of the stay), print log and reprint rule. Its payments are hotel_payments rows pointing at the invoice (no SD-RC- receipt, never voided), so Sulimha's cash box count, device takings and settlements count them; LHC's drawer never does.
- Credit note (admin, accountant): refunds at once, to one payment of the sale. Cash goes back in cash; a card or QR part goes back on the machine while today's takings on it cover the refund (G1, Sulimha's machines incl. the café's bills on them), else by bank transfer from Nabil or HBL.
- Sulimha's book: one SSJ per sale (Dr cash S1100 / device S1250-S1275, Cr S4100 net, Cr S2200 VAT) and one SCN per credit note (Dr S4900, Dr S2200, Cr the refund's cash, device or bank S1200/S1210). No guest receivable. The sales register lists them ("Counter sale"), with the PAN; the payments register too.
- Access: GET /hotel/counter-sales and /:id under Hotel money (view); POST /hotel/counter-sales fixed to reception and the admin. Baseline updated (also records the two charge-items-plus-vat routes, admin only).
- Tests: hotelCounter.test.ts (new: 051 twice and its check, VAT off, on top, inside, a company with a PAN, a mixed cash + card sale, PDF and receipt rules, QR credit note by bank after the machine is refused, part credit in cash, registers, postings and checks on three days, 16 LHC views and LHC's row counts identical); pageAccess (who sells, who views).
- Migration 051_hotel_counter_sales.sql (not run anywhere).
- Merge follow-up (browser check on a test copy): the list's window is counted back from the server's today (?days=1/7/31/92) instead of the browser's clock (a sale hid when the PC's date was off); the price box is wider on phones.

## 2026-12-13 (ca): owner requests (branch owner-requests-1213)
- Receivables: "Receive payment" next to every open invoice (credit invoices, course fee invoices, the Overdue tab). It opens the existing receipt dialog with that invoice chosen and its balance filled in; the amount is editable up to the balance and the allocation follows it. Same receipt route, allocation, postings and G1 rules.
- Order log: "Cancel bill" on a paid bill (the admin any day; a supervisor only bills of today's business day) using PATCH /orders/:id/cancel and the paid-bill dialogs of Active Orders (moved to components/PaidBillCancel.tsx, shared). No button on a posted or locked day (GET /orders: dayClosed, billToday). The server now lets a supervisor cancel a paid bill of today (an open order stays the admin's); a locked day is refused as before. "Possible duplicate of #N": another order the same Nepal day, same café table (or the same customer on a take-away), identical items, within 10 minutes (GET /orders: possibleDuplicateOf; grouped, no slowdown on 30,000 orders).
- Inventory > Stock by date: a searchable "Menu item" filter: the sale, sub-recipe and sale-reversal movements of that item (order shown on each row) and per-ingredient totals for the period (out, put back, net, orders); works with the date, department and ingredient filters.
- Opening balances: "Reopen to correct (admin)" on LHC's and Sulimha's confirmed openings: reverses the opening entry on the start date (reason required, opening log and audit_log "opening balances reopened" / "sulimha opening reopened"), back to a draft for the usual editor, confirm posts it again (revision 2). Refused once the start day is locked or its month closed.
- Tests: ownerRequests1213.test.ts (new). Access baseline: PATCH /orders/:id/cancel no longer refuses the supervisor; the two reopen routes are the admin's. access-deps: Stock by date reads the menu list.
- No migration.

## 2026-12-13 (bz): 051 recorded as run
- 051_hotel_counter_sales.sql run on the server by the owner (after a backup); checks passed; deploy.sh passed (main 2b85d33). HANDOFF moved it to "Applied on the server". Docs only.

## 2026-12-13 (cb): quick fixes (branch quick-fixes-1213)
- Cash drawer: the admin changes a day's opening cash ("Change" on the Opening cash card), with a required note, also after the day is opened and after it is closed (POST /cash/opening). Refused once the day is posted (even inside its open window), locked, before the ledger start or in a closed month. Old and new amount, who, when and the note go to audit_log ("cash_opening_changed", ref = the day) in the same transaction as the change, and show as a small history on the card (GET /cash/day: openingChanges, openingLocked). The expected cash follows; on a closed day the stored expected closing and difference are worked out again (the counted amount stays). Staff roles see the amount and history, no Change.
- Public QR page, loyalty welcome popup: the hard-coded Lv1-3 list (Free Coffee 100 pts, ...) is gone; it shows the active reward levels from /api/public/loyalty/rewards (name and points), and the points rule from the new GET /api/public/loyalty/points-rule. There was no setting for the rule: it is the code constant RS_PER_POINT = 10 in lib/receivableRules.ts (one point per Rs. 10 before VAT), which pointsFor now uses. An empty list shows only the points line. Also on the page: the Loyalty tab's "!" badge used a hard-coded 500/1000/1500/2000-points % discount ladder (left from before migration 041); it now follows the active reward levels.
- Access: POST /cash/opening fixed (admin only; baseline updated).
- Tests: quickFixes1213.test.ts (new, 5). Browser pass on a test copy: 1280px and 390px opening change with history, supervisor without Change, QR popup with 5 levels and with none.
- No migration.

## 2026-12-13 (cc): one Bills panel per stay (branch hotel-bills-one-place)
- Before: the booking dialog's "Folio and invoice" held Sulimha's invoices (Print / Reprint per invoice, A4 PDFs) and a Guest statement; the Rooms tab and the stay page printed LHC's "Guest bill (extras)" (a thermal summary of the café bills, POST /stays/:id/bill); a café bill itself was reprinted only from the Order log (admin, bill_print_logs).
- Now one "Bills" panel (components/hotel/Folio.tsx, the booking dialog reworked; no "folio" in its labels), opened by "Bills" from a booking (Calendar and Reservations through the booking dialog), the Rooms and History cards and the stay page. Rows: Room bill, Extras bill, Café bill (LHC's, charged to the room), each with its invoice number in small text and its state (not issued / issued · paid, part paid or unpaid / credited), Issue where allowed, Print or Reprint (as before: the first print anyone at the desk, a reprint the admin's with a reason; a café bill reprint is the admin's, logged in bill_print_logs and printed exactly as the Order log does; the builder moved to lib/cafeReprint.ts). Sulimha's payments are on the booking, so an invoice shows as paid oldest first (display only).
- One primary button follows the stay: Check in, then Add extras while a booked night is today or later, then Issue room bill > Issue extras bill > Take payment > Check out; "Before check-out" lists what blocks it (no rate, room or extras bill not issued, money owed to Sulimha, café bills unpaid) with the button that fixes each ("Pay café bills" opens the stay page where LHC takes the money). The server's rules are unchanged.
- Print all: the issued bills in order (room, extras, café), each its own document with its own number and print-log line, one print window per click (a step box "1 of 4"), so no popup is blocked. Chosen because café bills are built in the browser (no server PDF), so one merged PDF would need a new LHC invoice layout. A bill already printed is reprinted by the admin only (one reason asked once); others skip it and are told.
- Guest statement (POST /hotel/reservations/:id/statement, unchanged route and log): one page listing the room, extras and café bills with the seller (Sulimha Durbar, PAN 108826304; Legendary House Cafe, PAN 194139113), date, amount and state, what is not billed yet, what was paid to Sulimha, and still to pay per seller; "NOT A TAX INVOICE" at the top.
- Removed: the Rooms/stay page "Print bill" (lib/guestBill.ts; the API route stays) and the per-invoice Print in the old Invoices block; LHC's stay buttons read "Café account" instead of "Folio". "Invoice the extras" dialog reads "Issue the extras bill".
- No change to numbering, VAT, postings or the books. Access: no new route; access-deps lists Order log (GET /orders) for the Hotel page (the admin's café reprint reads the bill).
- Tests: hotelDocs (statement rows, sellers, states, totals, one page), pageAccess (who opens the bills and the statement; café reprint admin only). Full suite incl. hotelCounter's LHC-unchanged compare. Browser pass on a test copy (1280px reception to check-out, 390px admin Print all).
- No migration.

## 2026-12-13 (cd): Hotel page for new staff (branch hotel-ux)
- What confused new staff: 14 tabs in one wrapping row; Calendar and Reservations, History and Guests split the same bookings and stays; Today's lists had no counts to jump from and "None." as the only empty text; check-out was explained as "from the Rooms tab"; statuses in three styles (calendar colours, plain words, pay badges in other colours); "folio" in labels; Settings one long page; the Exchange rate tab called "USD rate"; device settlements asked for the bank by typing "nabil or hbl" into a browser prompt; small buttons on phones.
- Navigation (lib/hotelNav.ts, pure): four sections as big buttons, Front desk (Today, Rooms, Bookings, Housekeeping, Guests), Money (Cash & counter sales, Receivables, Commissions), Books (Accounts, Registers), Setup (Settings, Exchange rate), with the section's tabs underneath; same access rules per tab as before; a section with one tab shows no sub-row; the last tab and view are remembered per user (this browser). Bookings = Calendar | List; Guests = In house | Past stays | All guests. Old links (tab=calendar, reservations, history, guests) land on the right tab and view.
- Today is the home screen: cards Arrivals, In house, Departures, Bills to issue, Unpaid (each opens its list; In house opens Guests > In house); new lists "Bills to issue" (in house, leaving today or overdue, nights or extras not billed; GET /hotel/today billsToIssue, read only) and "Unpaid"; leaving guests open their Bills. "+ New booking" and one search box (guest, room, booking ref → Bookings > List across all bookings) on every Front desk page.
- One status look (components/hotel/Status.tsx): Booked/Arriving teal, In house blue, Departing violet, Checked out grey, Unpaid red, Part paid orange, Paid green, owed by a payer sky; used on Today, the bookings and in-house lists, the calendar bars and legend, the pay badges and the Bills panel. The bookings list takes the server's day. "Folio" wording replaced (room service, settings, the Bills panel). Every empty list says what to do next.
- Phone: section and tab rows scroll sideways; every Hotel button at least 40px at phone width; the Bills panel's buttons stay at the bottom (sticky); its small links have 40px targets.
- Per tab: Housekeeping "Out of order" → "Put out of order" (an outlined button, 40px); Cash & counter sales: device settlement is a small form (fee, bank chosen from a list) instead of two prompts, empty text explains what shows there; Receivables and Commissions: commission empty text says when lines appear, the filter row is one column on phones; Registers: empty tables point to other dates; Settings: a "Jump to" row of its sections, forms one column on phones; Exchange rate: renamed, its form one column on phones, empty text says how to get a rate; Calendar: "Previous week / This week / Next week".
- No change to rules, numbering, VAT, postings or the books. No migration. No new route (access baseline unchanged).
- Tests: hotelNav.test.ts (sections per role from the default grid equal the old tabs; Guests views per area; old links and the remembered tab). Full suite incl. the LHC-unchanged compare. Browser pass on a test copy: admin 1280px and 1366px, reception 390px.

## 2026-12-13 (ce): Events rewards (branch events-rewards)
- Owner's rules: a guest posts a Reel (views) or a Post (likes) on Facebook, TikTok or Instagram that tags LHC and mentions "Legendary House Cafe at Pimbahal"; the goal within 3 weeks of posting; the counts of the same post on several platforms add up; each reward once per person (the loyalty member, by phone); one claim per post gives the highest reward reached; a post link is used once by anyone. Reels 7K Big Bite, 10K Double Trouble, 15K Timmure Tango, 20K+ Double Crunch + 1 drink under Rs. 200; Posts 300/400/500/600 likes the same.
- Mirrors loyalty rewards (041): migration 052 (event_rewards, event_settings, event_claims, event_claim_entries; the eight rewards seeded, each free item linked to the menu item of the same name when there is one; the rules text). Staff page Events (sidebar, area "events": supervisor, staff, head chef, head barista by default): Verify a claim (guest by phone, platform lines with link and views/likes, post date, three checks, a screenshot uploaded like expense receipts; the server shows the total, the highest reward and every reason it is refused), Claims (screenshot, give later, void), Rewards and rules (the admin edits type, goal, name, free item, the drink's max price, active, order, and the rules; audited).
- Giving: the free item (and, for the +drink reward, a drink from a beverage category up to its max price) goes on the bill as a normal KOT (stock and cost as any sale), then its price comes off the bill as a discount, exactly as the loyalty reward item (notes "Event reward (claim #n, ...)"; posts to 4950 with the bill). Voiding (admin, reason): the reward and the links are free again; an unpaid bill gets the price back (the items stay; staff remove them as usual); a paid bill keeps its reward.
- QR page: an Events tab (rules and the Reel and Post lists from GET /api/public/events; shown only while a reward is active) and the welcome popup as a carousel: Loyalty and Events slides, dots (40px targets), swipe, auto-advance every 5 s that stops on a touch (never with reduced motion).
- Access: new area "events"; GET/POST /events/* by the area; editing rewards and rules and voiding are fixed to the admin. Baseline and access-deps updated (giving needs POS: it adds a KOT).
- Tests: eventsRewards.test.ts (12: seeded list and admin edits, public endpoint, summing across platforms, highest reward, one-time rule, link reuse written differently, 21/22-day window, unticked checks and missing screenshot, giving with and without the drink and its max price, voiding unpaid and paid bills). Full suite incl. the LHC-unchanged compare. Browser pass on a test copy (1280px and 390px, the QR page).
- Migration 052_event_rewards.sql (not run anywhere).

## 2026-12-13 (cf): 052 recorded as run
- 052_event_rewards.sql run on the server by the owner (after a backup); checks passed; deploy.sh passed (main 9e74c1d). Also listed 051_hotel_counter_sales.sql (run 2026-12-13, recorded in HANDOFF then) in CLAUDE.md's list of migrations run. HANDOFF moved 052 to "Applied on the server". Docs only.

## 2026-12-13 (cg): QR page new look behind a safe switch (branch qr-modern)
- Safe switch (lib/qrLook.ts): the new look shows only at ?ui=new, remembered for that browser tab (sessionStorage); ?ui=old leaves it; without it the page is exactly as before. QR_NEW_LOOK_DEFAULT = true makes it the default; QR_NEW_LOOK_OFF = true switches back for everyone whatever the address says. The page decides once (useState(readQrLook)).
- The new look (components/qr/NewQrPage.tsx) is presentation only: it calls the page's own handlers (ordering, requests, loyalty, events); the logic, the API and the data are unchanged. Heritage kept: dark, brass gold, serif headings, a quiet Newari lattice in the header.
- Readability: body text 14 to 17px at full contrast (muted text #CDBFA9 on #0F0805), labels 12px+, tap targets 44px+ (checked at 390px and 360px).
- Menu: sticky search and category chips; photo-first cards (photo on top when there is one), clear price, Bestseller tag, a big + that becomes a − n + stepper; a floating "View order · N items · Rs. X" bar whenever the cart is not empty, opening the order sheet (items, whole-order note, Send order); loading placeholders.
- My order: the bill total and items on top; Call a waiter and Ask for the bill right there (and "Help" in the header on every tab); each order with a 4-step status (Received, Preparing, Ready, Served) and the current step large.
- Loyalty: a ring to the next reward ("120 points to <reward>") from the server's levels; rewards as cards (locked, ready to claim, claimed) with Claim; sign in with phone, then the code (the server still asks for the email the code is sent to); errors as plain text.
- Events: the three steps first, then the Reel and Post rewards as cards, then the rules, all from the server.
- Failures: the page's alerts go through one notify(); the old look shows the same alerts as before, the new look a short message ("Couldn't send your order. Tap to try again" retries).
- Every new-look string in lib/qrStrings.ts (no language switch yet). The welcome carousel is shared by both looks.
- Tests: qrLook.test.ts (?ui=new is the only way in; remembered per tab; the two constants; the page reads only the switch). Full suite green. Browser pass on a test copy at 390px and 360px, old and new look, all four tabs, an order placed end to end in the new look, no page errors.
- No migration, no API change.

## 2026-12-13 (ch): QR new look, the old look's missing features and a category-first menu (branch qr-modern-2)
- Compared the two looks; the new look (?ui=new) lacked: per-dish notes, the dish video panel, the full description, the category-tile home with Popular, category labels on search results, dish notes under My order, the VAT hint on the order bar, the Sulimha Durbar footer line. All added, display only, on the page's own state and handlers (noteDrafts, attachItemNote, updateItemNote, expandedItems, videoExpandedItems, mutedItems, DishMedia); the order sends the notes exactly as the old look.
- Menu, category first (owner): landing with the search (the whole menu; results show their category and add straight to the cart), Popular (the bestsellers), and a grid of category cards (a dish photo, else the brass icon; name; item count). A category shows only its dishes under a sticky "← All categories · <name>"; the phone's Back and swipe-back return to the categories through history state (a history entry per opened category; never leaves the page); "Next: <category> →" at the end (replaces the entry, so Back still lands on the categories); the last category is remembered for the browser session. The floating "View order" bar stays on every page.
- The dish video's mute button is kept inside its frame in the new look (it floated over the order sheet).
- QR_NEW_LOOK_DEFAULT unchanged (false). Old look unchanged.
- Checked on a test copy at 390px and 360px: landing, category, Next, Back, the remembered category after a reload, search and add, the video player, an order with a dish note saved on order_items.notes and shown under My order; ?ui=old as before; no page errors. Full suite green. No migration, no API change.

## 2026-12-13 (ci): the QR page's new look is the default
- Owner: lib/qrLook.ts QR_NEW_LOOK_DEFAULT = true. Every guest gets the new look; ?ui=old shows the old look for that browser tab (remembered for the tab); ?ui=new goes back. QR_NEW_LOOK_OFF stays false; setting it to true forces the old look for everyone.
- qrLook.test.ts updated: new look by default, ?ui=old gives the old look (remembered), QR_NEW_LOOK_OFF forces the old look for everyone. Web only; no API change, no migration.

## 2026-12-13 (cj): QR page privacy, my orders scoped to the visit (branch qr-my-orders-scope)
- Bug: GET /api/public/my-orders filtered only by table, so a guest scanning a table's QR saw every earlier guest's items, totals and times.
- Fix (routes/public.ts visitOrders): a QR session sees only the orders of its table created at or after the session started, or unpaid (not cancelled) and created in the last 12 hours. Response shape, order and no-store headers unchanged; room tables the same.
- Checked the other public endpoints: session/start and session/validate (the table's name and number only), menu, order (merges into the table's open bill and returns only its own order id and total), request (a per-table cooldown, returns no data), loyalty/* (by the signed-in member's token), events, points-rule. One more table-wide read: loyalty/redeem put the reward note on "the table's latest unpaid order" of any age (cancelled ones too) and returned its id; it now uses the same visit scope and skips cancelled orders.
- A session restarted after 30 idle minutes (same table opening) starts a new scope: this visit's paid orders from before the restart no longer show (unpaid ones do).
- Tests: qrMyOrdersScope.test.ts (an old paid order of the table not returned; this session's order and a cancelled one of this session returned; an unpaid one from 3 hours before the session returned; an unpaid one from 20 hours not; another table's not; shape and headers). Full suite green. No migration.


## 2026-12-13 (ck): QR Events, the rules at the top (branch qr-event-rules-top)
- The new look's Events tab now shows the admin's rules first, open in a card under the title, then "How it works", then the Reel and Post rewards. Before, they sat in a collapsed "The rules" box at the bottom. The old look already showed them at the top; unchanged.
- Web only (components/qr/NewQrPage.tsx); no API or migration. Checked in a browser on a test copy at 390px and 360px: rules start in the first screen, nothing collapsed, no sideways scroll, no page errors.

## 2026-12-13 (cl): Receivables, a "Settled" folder per customer (branch receivables-settled-folder)
- Customer detail page: a collapsed "Settled (N invoices, N credit notes, N receipts)" folder at the bottom holds what is finished, worked out at load time from the detail response (lib/receivablesSettled.ts splitSettled); nothing stored or deleted, so an item that becomes unsettled is back in the open lists on the next load.
- Rules: credit and course fee invoices with nothing outstanding (half a paisa or less); credit notes on settled invoices and void notes; receipts whose every paid invoice is settled with nothing unallocated (void receipts too); the ledger up to the last entry where the balance is exactly 0 and every document up to it is settled moves as "Earlier ledger (settled)", the open ledger starts with "Brought forward 0.00" and keeps its running balance; never 0 = whole ledger. Open lists say "Nothing open. All paid." when empty.
- Inside: tabs Invoices / Credit notes / Receipts / Earlier ledger with counts, newest first (the earlier ledger stays in date order so its running balance reads), search by invoice, receipt or note number. Same rows and buttons as the open lists.
- Frontend only (pages/receivables.tsx, lib/receivablesSettled.ts); no API, posting, balance or migration change. Tests: receivablesSettled.test.ts (6: each rule and "returns when unsettled"); receivables tests green. Browser pass on a test copy (1280px and 390px): partly and fully allocated receipts, a credit note, an advance, an all-paid customer, and a receipt voided (its invoice and note came back to the open lists).

## 2026-12-13 (cm): Menu, an emptied field now clears (branch menu-clear-fields)
- Bug: in the menu item edit dialog, emptying the image URL (also the video URL, description or calories) and saving kept the old value: the form left an empty field out of the save, and the server treats a missing field as "no change".
- Fix (pages/menu.tsx): an emptied field is sent as null, which the server already stores as empty. No API or migration change. The menu changelog records it as "(empty)".
- Test: auditFixes.test.ts checks that null clears the image URL, video URL, description and calories.

## 2026-12-14 (cn): Hotel booking, edit the guest's name and the channel (branch hotel-edit-guest-channel)
- The booking's Edit dialog and PATCH /hotel/reservations/:id take guestName and channelId (lib/hotelBookingEdit.ts). Both only on a confirmed or in-house booking; each writes a reservation event (guest_renamed, channel_changed: old, new, who) and an audit_log row (hotel_guest_renamed, hotel_channel_changed).
- Guest name: reception, a supervisor or the admin until a bill (any hotel invoice) exists; after that the admin only, with a reason. Issued invoices keep their frozen buyer name (the dialog says to credit and re-issue); the Bills panel, statement and the next bill take the new name (lib/hotelFolio.ts: a last invoice in the guest's old name no longer carries forward). A member is renamed on the Loyalty page (refused here, as on the stay). A guest record also used by another booking or stay, or by an LHC tax invoice, is not renamed: this booking, its stay and its unpaid café orders move to a new hotel guest (the Stays-fix rule). A checked-in stay gets a stay event.
- Channel: reception, a supervisor or the admin, refused with what blocks it: a bill is issued, a payment owed by a payer (OTA collect, agency credit, on account), a commission, a settlement. An iCal booking keeps its channel. The new channel's reference must be free (same duplicate check). Who collects and commission % come from the new channel (direct and walk-in are always the hotel collects); a % typed on the booking (different from the old channel's default) stays; to an OTA-collects channel is refused while the guest has paid Sulimha. Moving to direct or walk-in with a rate that differs from the rate table needs the admin (the H1 rule). The currency never changes (channels have no currency).
- Depends on the channel, and how: commission (taken at check-out from the booking's % and channel; follows, blocked once recorded); owed by the platform (blocked); rates (direct/walk-in rule above); reports and registers (read the booking's channel live; with no invoice yet nothing issued changes).
- Decision to confirm: the spec named "reception and admin"; supervisors keep the hotel edit access they already have.
- Tests: hotelBookingEdit.test.ts (12). No migration.

## 2026-12-14 (co): Events, "How it works" steps editable by the admin (branch events-how-it-works)
- The QR Events tab's steps were hard-coded in lib/qrStrings.ts. Now the admin edits them on the staff Events page (Rewards and rules tab, under the rules): an ordered list, add, remove, move up or down, at most 8 steps of up to 140 characters each (blanks dropped, trimmed). PUT /events/steps (admin only, fixed in lib/access.ts), audited as "event steps changed" with the old and new lists.
- GET /events/rewards and GET /public/events return steps. The QR page shows the server's steps in the new look and the old look (which had none before), and the welcome carousel's Events slide lists them instead of its hard-coded sentence ("within 3 weeks" would go stale). No steps saved = the built-in three (qrStrings eventStepsOr).
- Migration 053_event_steps.sql: event_settings.how_steps jsonb NOT NULL DEFAULT '[]', seeded with today's three steps. Run on the server by the owner 2026-12-14 (recorded 2026-12-14).
- Tests: eventsRewards.test.ts (seed, save and order, audit, limits, admin only, public endpoint); accessMatrix, accessDeps, qrLook green. Typecheck and web build green.

## 2026-12-14 (cp): migration 053 recorded as run
- The owner ran 053_event_steps.sql on the server (2026-12-14) and reported it ran fine. Recorded in CLAUDE.md's migration list and in entry (co). Docs only.

## 2026-12-14 (cq): QA Part 1, fixes (branch qa-part-1; report docs/qa/2026-12-1.md)
- QA on a local copy of production (4 Dec dump plus migrations 042-053): cash drawer, settlements, suppliers and payables, expenses, receivables. About 45 scenarios, 3 days posted, the trial balance and sub-ledgers check.
- HIGH fixed: cash cannot leave the drawer beyond its expected cash (routes/cash.ts drawerCashError, lib/cashRules.ts drawerShortError), on payouts, movements out, drawer expenses, drawer purchase bills and supplier payments, drawer salaries/advances and drawer fee refunds. Only an open drawer day is checked (closed days keep their refusal; a day never opened has no counted opening).
- MEDIUM fixed: a purchase bill with another supplier's PAN is refused (lib/purchasePosting.ts); the opening fill includes unsettled pre-start card and QR sales on 1250-1280 (lib/openingBalances.ts, glPosting machinesAsOf exported; draft opening only); GET /cash/day returns openingMismatch and the drawer page shows an amber note.
- LOW fixed: POST /expenses refuses an unknown payment method.
- Not fixed: Milk's cost per ml in production data (the owner corrects it before the first posting); migrations 045-050 are not recorded as run in CLAUDE.md (owner to confirm).
- No migration. Tests: qaPart1.test.ts (5); purchaseBills.test.ts fixture float 0 -> 500 (it paid 200 from an empty drawer).

## 2026-12-14 (cr): migrations 045-050 recorded as run
- The owner ran 045 to 050 on the server on 2026-12-08. Recorded in CLAUDE.md's migration list. Docs only.

## 2026-12-14 (cs): QA Part 2, fixes (branch qa-part-2; report docs/qa/2026-12-2.md)
- QA on a local copy of production (14 Dec 14:00 dump plus 053): chart of accounts, day posting, reverse and repost, lock and month close, every report and export, Hotel > Money and Books. About 60 scenarios over 15 Dec to 24 Jan; the trial balances, sub-ledgers, drawer, VAT books and exports all agree.
- MEDIUM fixed (routes/gl.ts): an LHC account the posting rules use (RULE_ACCOUNTS) or one with a balance cannot be deactivated; an expense category maps only to an expense account, 1400, 1410 or 1600; a JV dated after today is refused.
- LOW fixed (routes/taxes.ts): a second VAT filing of the same month at the same moment gets 409 "already filed" (uniqueViolation reads Drizzle's wrapped cause), not a 500.
- No change to how anything posts. No migration. Tests: qaPart2.test.ts (4); accountsMonth.test.ts dates its cross-book JV today (it used a future date, now refused).
- Not fixed: the LOW items and the data items in the report (category Food/Beverage marks, negative milk stock, menu items without recipe cost, unconfirmed expense categories, a possible duplicate supplier) are for the owner; no cash flow report, Sulimha month close or Sulimha VAT return yet.

## 2026-12-14 (ct): QA Part 3, fixes (branch qa-part-3; report docs/qa/2026-12-3.md)
- QA on a local copy of production (14 Dec dump plus 053): school (courses, batches, admissions, fee invoices, receipts, credit notes, refunds, VAT) and payroll (employees, salaries, advances, runs, TDS, posting, payments). About 75 scenarios, 15 Dec to 18 Jan; Poush closed; trial balance, 1300, 2350, 4100, 2300, 2250, 2330, 1350 and the drawer all equal their screens and reports, and the Excel files equal the screens.
- MEDIUM fixed: no payroll (or "no payroll") for a month not begun yet or one ending before the ledger start (lib/payroll.ts monthGuard); unpaid days at most the month's days and overtime at most 24 h a day; one PAN per employee on add and edit (routes/payroll.ts panTaken); the payroll table keeps Pay in view and formats approved amounts (pages/payroll.tsx).
- LOW fixed: a number too large for its column is a 400 for every route (app.ts, SQLSTATE 22003); allowances that are not a list are refused; an opening advance after the opening is confirmed points to reopening the opening balances; one money format (lib/payments.ts rs: whole rupees bare, else two digits, lakh grouping; cash drawer, expenses, operating costs and events use it, hotel's format follows the same rule); School > Students search, "owes" on phones, detail scrolls into view, link to Receivables; Batches show a hint when a batch's dates say it started or ended, and "(over)" capacity; "1 bill".
- No change to how anything posts. No migration. Tests: qaPart3.test.ts (7).
- Not fixed (owner's decision or wording only): correcting a mistyped salary row; the café credit limit applied to course fees; the void wording on a locked credit note. Usability recommendations U4-U12 in the report (rename Chart of Accounts to Accounting, move the VAT switch into Taxes, group the report tabs, Record payment from a student, one status badge, BS dates first, quieter Reopen day, "no salary yet" on employees).

## 2026-12-15 (cu): QA polish (branch qa-polish; decisions on docs/qa/2026-12-3.md)
- A (finding 13): PATCH /payroll/structures/:id (admin, fixed in access.ts): corrects a salary row's basic and allowances when no approved payroll used it, with a required reason; draft payrolls refresh; audit_log salary_corrected (old -> new and the reason). A row an approved payroll used is refused with "set the correct salary from a later date and pay the difference as arrears".
- B (finding 15, U11): the café credit limit counts café credit invoices only (lib/receivables.ts cafeOutstanding); the till's warning, the customer summary and Receivables' "over limit" use it, so course fees never put a student over the limit.
- C (finding 16): voiding a fee credit note or a refund in a locked day says "Ask the admin to reopen the day." (a closed month: "reopen the month", as every lock message).
- D (U4, U5): "Chart of Accounts" is "Accounting" in the menu, the page title, the access grid label and every message pointing to it; the VAT switch moved from the ledger start card into the Taxes tab (Post a day stays first).
- E (U7): the student detail has "Record payment · Rs X"; Receivables opens the receipt set to that fee invoice (?receipt=<customer>&fee=<invoice>, cleared from the address once read).
- F (U12): an employee with no salary shows "No salary yet: set it" on the Employees row.
- G (U10): Reopen day on the cash drawer is a quiet link (admin only, unchanged).
- H (U8, U9): School (batches, students, enrolment), Batches and Payroll (run, employees) use the Hotel status look (components/hotel/Status.tsx WorkStatus) and show dates BS first, then AD (lib/bsDate.ts bsAd).
- I (U6): Reports in four sections (Books, Statements, Tax, School) with their tabs underneath, like the Hotel page; ?tab= links still work.
- No change to posting or money. No migration. Tests: qaPolish.test.ts (3).

## 2026-12-15 (cv): QA polish, the salary correction screen and the browser check (branch qa-polish)
- Payroll > Employees: each salary row has "Correct" (admin): basic, allowances (edit, add, remove) and a required reason; the server's refusal shows in the form as it is (an approved payroll's row: set it from a later date, pay arrears). No API change; no test (no new logic beyond the form).
- Browser check of D-I as the admin at 1280 and 390 on the local QA copy: no sideways scroll and no console errors. Fixed:
  - Accounting > Taxes: the VAT box has a heading; the VAT start date, VAT number and abbreviated-invoice limit moved there from the ledger card (the date is fixed while VAT is on); "Type SWITCH OFF VAT to confirm" added; the start date shows BS first.
  - Reports: the tabs under a section wrap instead of scrolling sideways (Tax hid three tabs at 390).
  - School: amounts and BS (AD) dates no longer break mid-value; instalment and receipt amounts stay on one line.
  - Receivables: the receipt dialog (opened by Record payment) fitted wider than a 390 phone; it fits now.
  - Payroll: the employee's join date shows BS first; payslip statuses use the status look.
  - Cash drawer: the quiet Reopen day link is underlined so it reads as a link; cash sale time and amount stay on one line.
- Not changed: the refusal names the month as 2083-09 (the API's wording); the Employees table scrolls sideways at 390 inside its card.

## 2026-12-15 (cw): IRD pack for Sulimha Durbar, software "SulimhaDesk" (branch ird-sulimha)
- The applicant is Sulimha Durbar (PAN/VAT 108826304), for software enlistment and electronic billing permission; the first submission is the hotel's billing and books (owner, 2026-12-15). The café and the school stay under LHC until they move to Sulimha's PAN [date], with a notice of change to IRD first.
- Users see "SulimhaDesk" instead of "Cafe Nexus": one constant file (api-server/src/lib/brand.ts, shared with the web app as bsCore is); login text, sidebar, top bar, page title, PDF and Excel author, the low-stock email ("Log in to SulimhaDesk"), the daily summary email ("Sent by SulimhaDesk"). Package, repo and database names stay; "Legendary House Cafe" stays; the QR guest page keeps the title "LHC Cafe".
- The About line "SulimhaDesk 1.0 · release <BS date of the commit> · commit <short hash> · database migration <newest>" on the login page and in Settings > About (lhc-cafe/src/lib/release.ts; vite.config.ts writes __RELEASE__ at build time from git, or VERCEL_GIT_COMMIT_SHA, and db/migrations).
- docs/ird: claims-audit.md (30 claims: 15 TRUE, 7 PARTLY, 5 FALSE, 3 owner declarations; fixes F1-F8 held for the owner, none built), owner-fill-in.md, configuration.md, schema-overview.md regenerated (146 tables, migrations to 053, protection from the real trigger list: 15 insert-only, 4 void only, 2 status only), architecture figure, new screenshots (role per shot), hotel samples 1-12 with samples-log.txt; the old café samples moved to samples/cafe-after-transfer/, the old pre-VAT hotel drafts removed.
- Scripts: scripts/ird/make-samples-hotel.cjs (hotel samples on a local test copy), make-screenshots.cjs (replaces .js; masks from a git-ignored scripts/ird/mask.json), schema_overview.py ("SulimhaDesk" title, status-only mark, purposes for the 18 new tables), build_pack.py (builds SulimhaDesk_IRD_Submission_Pack.docx from the old pack as its template; the footer's page fields now have a result, so page numbers print).
- Samples and screenshots come from a local copy only (cafenexus_20261214_1400.dump plus 039-053); nothing ran against the server.
- No migration. No change to how anything posts or numbers. Tests: owner8.test.ts asserts "Sent by SulimhaDesk"; full suite run once (API strings changed).
- Open: the owner's decisions F1-F8 in docs/ird/claims-audit.md; the brackets in docs/ird/owner-fill-in.md.

## 2026-12-15 (cx): IRD fixes F1, F2, F5, F6, F8 and the rebuilt pack (branch ird-fixes, from ird-sulimha bfc88d1)
- F1: a hotel invoice's PDF (reprints included) prints "CANCELLED BY CREDIT NOTE SD-CN-…" when its credit notes cover its full amount (`cancelledBy`, lib/hotelDocs.ts); a part credit keeps the "Less credit notes" lines only.
- F2: Hotel > Books > Accounts > Audit trail (admin, accountant) now lists hotel invoices, credit notes, receipts and payments, prints and reprints, payment voids, booking events, guest renames and channel changes, besides Sulimha's book actions, day reopens and month closes; a user filter; PDF and Excel (`/reports/export/sulimha-audit-trail`, area hotel_books) under Sulimha's header. Read-only, no migration, no new route. LHC's Reports > Audit trail is unchanged (it now leaves out the two new audit actions below).
- F5: a hotel payment void (`hotel_payment_voided`) and a month reopen (`month_reopened`) are also written to audit_log; the booking event and the period_closes row stay.
- F6: scripts/server/backups.sh copies UPLOAD_DIR (from backups.env) to `$TARGET/uploads` with `rclone copy`, checks it with `rclone check --one-way`, fails the run on either error; skipped with a log line when UPLOAD_DIR is not set. The owner installs it (docs/ird/owner-fill-in.md 2.4).
- F8: every register PDF has one date column headed "Date (BS) · AD" (BS date, AD under it); Excel keeps "Date (BS)" and "Date (AD)". Also the LHC audit trail and hotel payments PDFs.
- Sulimha's export header says "PAN/VAT" once Sulimha's VAT is on (was "PAN").
- Docs: claims-audit.md (3.3, 3.4, B4, K3, K6, K10 now TRUE; 21 · 4 · 2 · 3), owner-fill-in.md, README.md, samples (4b new, 11 is the Sulimha audit trail, 8/10/12 regenerated), screenshots (3.2-hotel-audit-trail new; registers, LHC audit trail, About retaken), build_pack.py; SulimhaDesk_IRD_Submission_Pack.docx rebuilt.
- Tests: hotelDocs (F1), hotel2a (F2 trail, F5 void), monthClose (F5 reopen); sulimhaBooks R3 widened to the F2 scope.
- Files: api-server lib/hotelDocs.ts, lib/monthClose.ts, lib/reportExport.ts, lib/reports/exportDocs.ts, lib/reports/irdRegisters.ts, routes/hotelFolio.ts; lhc-cafe components/hotel/SulimhaAccounts.tsx; scripts/server/backups.sh; scripts/ird/*. Tables read: hotel_invoices, hotel_credit_notes, hotel_payments, hotel_print_log, hotel_reservation_events, audit_log. No migration.
- Held for the owner: F3 (café triggers), F4 (TRUNCATE, table owner), F7 (Sulimha VAT books).

## 2026-12-15 (cy): main fast-forwarded to ird-fixes (c802f7b); backup alert and the pack's release reference
- main fast-forwarded to origin/ird-fixes (c802f7b); no tests run (already checked on the branch).
- scripts/server/backups.sh: the failure email's subject is "SulimhaDesk backup FAILED (...)" (was "Cafe Nexus backup FAILED"). The server copy changes only when the owner copies the script again.
- scripts/ird/build_pack.py: Part 0 and Part 1 carry the release reference (tag release-2083-09, commit 1ac26c2; later builds show a newer commit; changes are in this changelog, and changes to billing, numbering, the audit trail or backups will be notified to IRD). The pack was rebuilt (42 pages); screenshots not retaken. No migration.
- Tag release-2083-09 (1ac26c2) pushed.

## 2026-12-15 (cz): IRD procedure audit (documents only), branch ird-procedure-audit
- New docs/ird/procedure-compliance.md: SulimhaDesk checked against IRD's Electronic Billing Procedure 2074 (4th amendment), clause by clause (sections 4 ka, kha, nga; 5; 6 ka to tha; 7; 8; 9; Schedules 1 to 8), status for the hotel and Sulimha's books with a café column. Counts: 4 HAVE, 20 PARTLY, 15 GAP, 6 N/A (the café adds 2 GAP rows: 6 kha, 6 ta).
- Facts from the local test copy (read-only queries): archive_mode off, wal_level replica, archive_command disabled; entry time, user and flag columns on all 146 tables (51 have all three, 24 none); the triggers; 27 SD-TI- and 8 SD- invoices from 5 to 15 Dec, 20 of 35 printed.
- Main findings: no CBMS link, though section 4 nga makes it a condition of permission for a cloud-based system; SD-TI- tax invoices issued before permission (4 ka); the pack's paper-bill fallback needs the office's prior approval (8 kha); Part 0 merges two filings (Schedule 1 to the DG, Schedule 3 to Sulimha's office); no Schedule 5 master bill view; invoice and sales book field gaps against Schedule 6; no IRD access to the server and no location notice (7 ka); Drive backup copies outside Nepal; no backup or Help from the app; no Schedule 8 sending.
- Includes a CBMS outbox design (no code), the build order B1 to B8, the owner's WAL archive commands (not run) and the owner's paper list.
- No application code changed, no migration, no tests run (documents only). docs/ird/README.md lists the new file.
- Open questions for the owner: who the Schedule 1 producer is; billing until permission; the paper fallback; the Drive copies; export sales; whether 6 ta / Schedule 8 applies.

## 2026-12-15 (da): IRD Build 1: pack wording (B1), Schedule 6 invoice and Sales Book (B2), DEMO_MODE (branch ird-build-1, from ird-procedure-audit cfd91a1)
- Commits: a081d4d (fix), 2b1de1c (B2), d16f6f5 (DEMO_MODE), 555cadc (B1), then this docs commit. Pushed as a branch; nothing merged; tag release-2083-09 untouched.
- Fix (a081d4d): a billed discount on a stay (a negative folio line) counted as "not billed yet", so the balance was too low by the discount and the last payment was refused (lib/hotelFolio.ts liveLine). Test in hotelExtras.test.ts (red without the fix).
- B2 (2b1de1c): the hotel tax invoice has S.No, Method of payment (modes, or "Credit"), Transaction date beside Invoice issue date, Amount before discount and Less discount; the original prints two copies in one print and one print-log line (TAX INVOICE first copy, buyer; INVOICE second copy, seller); reprints stay one copy "COPY OF ORIGINAL - n". Sales Book (café and hotel): title "Sales Book", Month heading, Export sales and Discount columns, PDF and Excel. Café tax invoice print: S.No and in words. rupeesInWords moved to lib/words.ts. Numbering, series, journal and insert-only tables unchanged.
- DEMO_MODE (d16f6f5): lib/demo.ts and lib/mail.ts (the one send function; all Resend calls go through it). The API refuses to start with DEMO_MODE on any database but sulimhadesk_demo, and on sulimhadesk_demo without DEMO_MODE. Banner "SAMPLE – TEST DATA" (DemoBanner.tsx), watermark "SAMPLE – NOT A TAX DOCUMENT" on every PDF, Excel and browser print; email only to DEMO_EMAIL_TO with "[DEMO]" and "Would have gone to:" (none sent, a warning logged, if unset); iCal sync off; /healthz and /auth/me report demo. backups.sh runs demo-only from a demo env (refuses production's database, folder, remote, uploads, env and stamp; subject "SulimhaDesk DEMO backup"). scripts/demo/reset.sh, seed.ts, export-samples.ts; docs/ird/demo-setup.md (owner's steps, nothing run on the server); docs/ird/samples/demo/ (from a local demo copy).
- B1 (555cadc): scripts/ird/build_pack.py: Part 0a (Schedule 1, producer = the owner, to the DG), 0b (Schedule 3, Sulimha Durbar to its tax office), 0c (Schedule 2 template); invoices before permission are test documents, Sulimha bills on paper until permission; 2.1 cloud; 2.4 step 4 and 3.5 paper only with the office's prior approval (8 kha); 2.7 CBMS not connected yet (web API once IRD gives the document and test credentials); Part 1 section 5 IRD read-only access offered, not set up; release line is a bracket. owner-fill-in.md lists the new brackets. Rebuilt pack: C:\Users\user\Downloads\SulimhaDesk_IRD_Submission_Pack_build1.docx (the old file was open in Word).
- Docs: procedure-compliance.md rows 4 ka, 4 nga, 6 chha, 6 jha, 7 ka (2), 8 kha, Sch 1, 2, 3, 6; counts now HAVE 9, PARTLY 19, GAP 11, N/A 6; new section "Series at go-live" (no setting can start a new SD-TI series; new fiscal year, a one-off data change or a small code change).
- Tables: none changed. No migration.
- Tests: hotelDocs, demo (new), hotelExtras; API and web typecheck; web build; full API suite once (1166 passed, 2 skipped). The pre-existing scripts/src/seed.ts typecheck failure (bcryptjs, pg) is unchanged.
- Open: the go-live series (owner, accountant, office); the café invoice's transaction date, method of payment and two copies; a credit note crediting an invoice with a discount line in full credits more than its total (found, not changed); CBMS (B-later); IRD read-only user.

## 2026-12-16 (db): IRD Build 2: credit-note over-credit fix, "Copy of Original (n)", the master bill (B3), the demo website (branch ird-build-2, from main 421e730)
- Commits: c476655 (fix), e986d42 (label), 3216ccd (website), c6cea90 (B3), c7c5c38 (B3 samples), then this docs commit. Pushed as a branch; nothing merged; tag release-2083-09 untouched.
- Part A, money (c476655): a full credit note on an invoice with a discount line credited more than the invoice (Rs 3,390 on Rs 3,051; VAT 390 on 351). Cause: "credit everything" took only lines with a positive rest, so the discount lines were skipped; part credits had no invoice-level cap. Now a full note takes every line's rest (discounts included), any note above what is left on the invoice is refused ("Only Rs. x is left to credit on SD-TI-..."), a note on a fully credited invoice is refused, and the closing note takes exactly the VAT left (the notes add up to the invoice to the paisa). The folio's billed rule follows a discount's negative rest. Journal rules unchanged (SCN Dr S4900, Dr S2200, Cr S1300). Journal check: the local copies (server backup of 14 Dec, demo) have no credit note on an invoice with a discount line and no hotel journal entries yet (Sulimha's books start 1 Magh); the test drafts of a full note net the invoice's revenue, VAT and S1300 to zero.
- Part B (e986d42): reprints print "Copy of Original (n)" (was "COPY OF ORIGINAL - n"), hotel and café, the audit trail lines, prompts and the pack text; the stored count unchanged.
- Part C, B3 (c6cea90, c7c5c38): migration 054_ird_master_bill.sql, a read-only VIEW ird_master_bill (Schedule 5's 20 attributes, one row per hotel invoice and per credit note; owner = the owner of hotel_invoices; SELECT to ird_readonly if it exists). Not run on the server yet. Hotel > Books > Registers: "Master bill (IRD)" (dates, fiscal year) and "Corrected and cancelled" (credit notes, payment voids, guest renames, channel changes), PDF and Excel; the master bill PDF prints in two tables (ReportDoc.pdfSections), Excel one sheet with the exact names. Demo samples 11 and 12 added; sample-invoices.xlsx is now the master bill; every demo sample regenerated.
- Part D (3216ccd): pages/menu.tsx called a relative /api, which vercel.json rewrites to production, so the demo website's menu reads reached production. Fixed; no other relative /api in the web source. scripts/check-api-base.mjs (pnpm check:api-base, also in the web typecheck) fails on any. vercel.json unchanged.
- scripts/demo/reset.sh restarts the demo with pm2 delete and a fresh start from the demo env file only (pm2 restart --update-env keeps removed variables). docs/ird/demo-setup.md step 9: the owner's steps after every update (production: backup, git pull, migration 054, checks, deploy.sh; the demo: clean restart, reset.sh, export-samples, copy the samples out, git checkout -- docs/ird/samples/demo). docs/ird/procedure-compliance.md: rows 6 cha, 6 nga, 6 ja, 6 ta, Sch 5; counts HAVE 12, PARTLY 18, GAP 9, N/A 6. docs/ird/README.md lists the demo samples.
- Tables: none changed (one view added). Migration 054 written, NOT run on the server.
- Tests: hotelExtras (Part A and B3), hotelDocs, hotel2a, irdPack1202, fixPack1202, accessMatrix (baseline: the two new routes as the hotel Sales Book), accessDeps; API and web typecheck; web build; the full API suite once (1181 passed, 2 skipped).
- Open: the café has no master bill (6 nga, Sch 5 GAP for the café); 6 ta stays PARTLY for the hotel until the real deletes in 6 kha go; Sync with IRD, Is_realtime, VAT_Refund_Amount and Transaction Id wait for CBMS (B7) and Schedule 8 (B8).

## 2026-12-16 (dc): IRD Build 3: in-app Help, "Back up now" and the fiscal-year archive, Data export, review fixes (branch ird-build-3, from main 1928dce)
- Commits: 48c40d7 (Part A), 93d5c1c (C and D, API and scripts), 390ad96 (B, and the screens of C and D), 0592bf8 (the Help picker on phones, samples 13-*, the screenshot list), then this docs commit. Pushed as a branch; nothing merged; tag release-2083-09 untouched.
- Part A (48c40d7):
  - scripts/demo/reset.sh refuses PM2_NAME=cafe-nexus-api (exit 2).
  - Payment method: migration 055_ird_master_bill_payment.sql (CREATE OR REPLACE VIEW ird_master_bill, the same 22 columns) and lib/hotelDocs.ts paymentMethod now say the same words in the same order. A booking invoice says the booking's modes, then "(paid on the booking)"; a counter sale its own modes; "Credit" when nothing is paid. The words are Cash, Card (Nabil POS), QR (HBL), and so on, sorted by code point. Why the booking's modes: hotel_payments.invoice_id is allowed only on a counter sale (051 CHECK), with no allocation table. The limit is written in procedure-compliance.md (Sch 5).
  - The master bill and the sales register are ordered by date, then number, and each credit note comes right after its invoice (billOrder in lib/reports/hotelRegisters.ts).
- Part B (390ad96, 0592bf8): Help in the top bar opens /help:
  - 16 topics in docs/help/*.md, with topics.json;
  - search, print, and a topic dropdown on phones;
  - a "?" link next to the title of every Hotel tab, on the stay page, on the Backups card and on Data export (lib/help.ts HELP_FOR);
  - the owner's details are left as [bracketed] fill-ins; CBMS is described only as not connected;
  - helpTopics.test.ts checks that every file is listed, loads and is not empty, that every HELP_FOR target exists, and the CBMS wording.
- Part C (93d5c1c, 390ad96): Back up now.
  - POST /backups/request (admin) writes request.json, then the API is done. It is linked into place, and a second request gets 409. GET /backups/status is for the admin and the accountant. The request is audited as backup_requested.
  - Root's cron runs scripts/server/backup-requests.sh every minute. It:
    - locks;
    - accepts only the type regular or fiscal_year, and the label NNNN-NN, read with node;
    - runs backups.sh;
    - writes result.json.
  - The API never runs pg_dump, and no user text reaches a command.
  - backups.sh FY_LABEL copies the checked dump to BACKUP_DIR/fiscal-year/<FY>/ and to Drive fiscal-year/<FY>/, both size-checked and never pruned. The caller's FY_LABEL and BACKUP_INFO_FILE cannot be set by the settings file. The stamp now has 3 lines (time, file, size); lib/owner.ts reads line 1.
  - The demo uses its own folder next to its own stamp, and both the API and the watcher refuse production's.
  - The Backups card is on the Owner page (admin buttons, the accountant sees the status).
  - scripts/server/test-backup-requests.sh has 23 checks.
  - The guide is docs/ird/backup-now.md: copy, folders, cron lines, the button test, and the WAL steps with the corrected archive_command (.tmp then mv).
- Part D (93d5c1c, 390ad96): Money > Data export (admin, accountant). GET /data-export/sets and /data-export/:set serve 8 allowlisted sets:
  - hotel invoices with their lines;
  - credit notes;
  - payments;
  - the print log;
  - the audit log, without ip;
  - the master bill;
  - corrections;
  - Sulimha's journal.

  Each set is Excel or XML, and the report-type sets are also PDF through the existing reports. Named columns only; a test refuses column names like password, token, secret, hash, id_no, api_key and session. The limits are 400 days and 50,000 rows (413). Each export is audited as data_exported. The demo's XML carries the comment "SAMPLE – NOT A TAX DOCUMENT", and its Excel a first row saying so.
- Part E: procedure-compliance.md:
  - 6 ठ and 6 ढ are now HAVE; 6 ड goes from GAP to PARTLY; 6 ग and 8 घ stay PARTLY, updated. 6 ड and 8 घ become HAVE once the owner switches on the log archive.
  - Sch 5 has the Payment_Method limit, and Task 2a the corrected archive_command.
  - The counts are HAVE 14, PARTLY 17, GAP 8, N/A 6.

  demo-setup.md: backups-demo.env BACKUP_REQUEST_DIR and NODE, the demo watcher's cron line, the restart reminder, the Build 3 update. README: samples 13-*, and the 3.5-* screenshots the owner captures. Demo samples regenerated.
- Tables: none changed. Migration 055_ird_master_bill_payment.sql (replaces the view) written, NOT run on the server; 054 is not run on the server either.
- Tests:
  - hotelExtras, hotelCounter, hotelDocs, hotel2a, backups, dataExport, accessMatrix (4 routes added to the baseline in place), helpTopics, accessDeps;
  - the shell test test-backup-requests.sh, 23 of 23;
  - API and web typecheck; web build; check-api-base; api-server build;
  - the full API suite once: 1205 passed, 2 skipped.

  The real cron, root and rclone were not run here; the watcher had an end-to-end dry run on the local demo with a fake backups.sh. Screens were checked with Playwright on the local demo.
- Open:
  - WAL archiving is the owner's step (backup-now.md part 5).
  - The café has no table export (6 ठ PARTLY for the café).
  - Per-invoice payment methods for bookings would need an allocation table.
  - Sulimha's books have no month close yet (Help says so).
  - The owner fills in the [brackets] in docs/help.

## 2026-12-16 (dd): IRD Build 4: row history, TRUNCATE guard, the app's own database role, entry time and user (branch ird-build-4, from main f02bbad)
- Commits: 75171b9 (Parts A, B and D: migrations 056 to 058, the actor helper, deactivate instead of delete), 272a719 (Part C: db/roles/app_role.sql, reset.sh and the seed with an owner URL, the real-PostgreSQL test mode), 5f9e6b6 (Part E), then this docs commit. Pushed as a branch; nothing merged; tag release-2083-09 untouched. Hotel and Sulimha's books only: no café or LHC table, trigger or route changed.
- Part A (6 ख, 6 ग (2)): migration 056_row_history.sql.
  - `row_history` (insert-only, TRUNCATE-proof) written by one AFTER UPDATE OR DELETE trigger, `row_history_write()` (SECURITY DEFINER, so the app needs no right on the table), on 19 hotel and Sulimha tables (list in procedure-compliance.md Task 2c). A no-op update writes nothing. `changed_by` = `current_setting('app.user', true)`.
  - lib/actor.ts: `actorContext` (on /hotel routes, AsyncLocalStorage) and `txAs()`: a transaction that first runs `set_config('app.user', <user>, true)`. Every hotel and Sulimha `db.transaction(` became `txAs(`, and the single writes to tracked tables are wrapped; the iCal job passes its sync user. No other route was rewritten.
  - DELETE /hotel/rates/:id and /hotel/channel-room-map/:id deactivate (`active`, `deactivated_by`, `deactivated_at`, added by 056 and in lib/db). `?remove=1` is the admin's only, with a reason: a real delete, kept in row_history, with `audit_log` "hotel rate removed" / "hotel channel room code removed". Saving a rate again, or adding an inactive code again, turns it back on. The rate lookup (`tableRates`) ignores inactive rates; the booking form ignores inactive codes. Hotel > Setup shows inactive rows muted with "Turn on", and "Deactivate" (and the admin's "Remove").
  - A booking with a folio line, an invoice or a payment is never deleted (trigger `hotel_reservation_no_delete`).
- Part B (6 ख, F4): migration 057_truncate_guard.sql: one function `no_truncate()`, BEFORE TRUNCATE on 22 tables (the hotel documents, payments and settlements, audit_log, journal_entries, journal_lines, voucher_sequences, row_history). audit_log, journal_* and voucher_sequences are shared with LHC: the trigger only refuses TRUNCATE, which no LHC code uses (checked). Who can still go round it: procedure-compliance.md Task 2k.
- Part C (6 ख, F4): db/roles/app_role.sql makes the login role `sulimhadesk_app` (no superuser, createdb, createrole, replication or bypassrls; owns nothing) and its grants through `sulimhadesk_app_grants()`, re-runnable; the password is a psql variable, never in the file. Insert-only tables: INSERT and SELECT only (plus a column UPDATE right where a route locks rows), no TRUNCATE anywhere; void-only tables: no DELETE; row_history: SELECT only. Default privileges for tables postgres creates later, and one line to run after each migration (`SELECT sulimhadesk_app_grants();`). Guide: docs/ird/db-role.md (demo first, then production; the way back).
  - Blockers found running the whole API suite as the role: `LOCK TABLE hotel_invoices IN SHARE ROW EXCLUSIVE MODE` (the extras invoice) needs a table-level UPDATE right: granted (the insert-only trigger still refuses every UPDATE). reset.sh and the seed need the owner for the schema, the migrations and the seed's two migration re-runs: `DEMO_OWNER_URL` (shell only) and `SEED_OWNER_URL`. No other blocker.
  - Test mode: `TEST_PG_URL` runs a test file on a real local PostgreSQL (a new database per file); `TEST_PG_APP=1` connects the routes as `sulimhadesk_app`. dbProtectionPg.test.ts proves the protection (Task 2k).
- Part D (6 घ): migration 058_billing_who_when.sql: `created_at` (default now()) and `created_by` (default the API user) on hotel_invoice_lines, hotel_credit_note_lines, hotel_room_nights and hotel_platform_settlement_lines; old rows stay NULL. The table of every billing table is in procedure-compliance.md Task 2b.
- Part E: the "Audit log" data export now holds the same hotel and Sulimha events as the Sulimha audit trail (`sulimhaAuditAction` in lib/reports/irdRegisters.ts, shared by both), titled "Audit log (Sulimha and the hotel)"; a test checks café, backup, login and month-close lines stay out. .gitignore: /backup_requests/ and /last_backup.txt.
- procedure-compliance.md: 6 घ is HAVE; 6 ख, 6 ग, 6 ट stay PARTLY, updated (what waits on the owner, the superuser and owner limits, the shared ledger tables); the counts are HAVE 15, PARTLY 16, GAP 8, N/A 6. demo-setup.md: the Build 4 steps. README: db-role.md.
- Tables: row_history (new); hotel_rates and hotel_channel_room_map +active, deactivated_by, deactivated_at; four line tables +created_at, created_by; triggers on 19 + 22 tables. Migrations 056_row_history.sql, 057_truncate_guard.sql, 058_billing_who_when.sql written, NOT run on the server (054 and 055 are not run either). db/roles/app_role.sql NOT applied anywhere but the local test cluster.
- Tests:
  - PGlite: rowHistory (10, new), hotelCounter (13, with E1); API typecheck, web typecheck, web build; the full API suite once (1216 passed, 6 skipped: dbProtectionPg and the other real-database tests skip on PGlite).
  - Real local PostgreSQL 18 (port 15545, never the server): the full API suite as postgres and as sulimhadesk_app (the failures were the same in both apart from the LOCK blocker, fixed, and are harness differences: PGlite's now() follows vitest's fake clock, real PostgreSQL's does not; plus a double tap on staff punch, below); after the fix hotelExtras, routeSweep, reportsPerf, exports4c and dbProtectionPg pass as the role; dbProtectionPg (4) alone.
  - reset.sh on the local demo with the API on sulimhadesk_app (DEMO_OWNER_URL) and with the old single postgres URL: both run the 58 migrations and seed. pg_dump -Fc of the seeded demo restored with pg_restore --no-owner into an empty database: counts match, triggers present, TRUNCATE refused.
  - Not run: anything on the server; rehearsal.sh restore-drill and backups.sh (they need the server's sudo and are unchanged; they use postgres).
- Found, not fixed (café, out of scope): on a real PostgreSQL two staff punches at the same moment both get 201 (appScan test expects 201 then 409); PGlite runs one query at a time, so it never shows. A unique index or a lock on the punch would fix it; for the owner to decide.
- Open: the shared ledger masters (accounts, opening_balance_lines, ledger_settings) have no row history (owner's decision); room nights are still deleted on a cancel (kept in row_history); the corrected-records report does not show row_history; the café (F3) waits for its own build.

## 2026-12-17 (ee): IRD Build 5: tests on a real PostgreSQL, the punch check, ledger history, the IRD officer login (branch ird-build-5, from main 1ddab66)
- Commits: af942ba (Part C), a16de8a (Part D), 0b0a158 (Parts A and B), and the docs commit
- Part A (tests on a real PostgreSQL): the whole API suite on a local PostgreSQL 18 as postgres failed 23 tests in 25 files before this build. All 25 were the test harness (class a), none the code (class b): 15 files timed out in the per-file database hooks, the rest relied on PGlite's `now()` following vitest's faked clock, and guests3f counted queries on the wrong connection. Fixed in the tests only: `pgliteDb.ts` gives each test database a `testclock.now()` that follows the faked clock (search_path, test databases only), hooks get 180 s on PostgreSQL, guests3f counts on the routes' pool. `pnpm test:pg` (scripts/test-pg.mjs) runs the listed files, or `--all`; it refuses the production database's name. The list, one row per failure: docs/ird/real-postgres-tests.md.
- Part B (café punch race): not a race. `POST /staff/punch` already locks the user's row (`SELECT ... FOR UPDATE`), so simultaneous punches run one after the other. Build 4's appScan failure was the clock (Part A). New `punchRace.test.ts` (8 simultaneous punches, 5 rounds in and out, separate connections, real clock): passes on PostgreSQL 18 with the code as it is, fails when the row lock is removed. No code change, no advisory lock, no migration; routes/staff.ts is unchanged.
- Part C (6 ख, 6 ट): migration 059_ledger_history.sql: row history and the TRUNCATE guard on `accounts` (key `code`), `opening_balance_lines` and `ledger_settings` (key `id`). History only, nothing is blocked. `/gl/opening/confirm` and `/gl/opening/reopen` run in `txAs` (the user is recorded); the Sulimha routes already did. Counts: history tables 19 to 22, TRUNCATE guards 22 to 25. New ledgerHistory.test.ts.
- Part D (7 क (2)): role `ird` (IRD officer, read only), migration 060_ird_login.sql (table `ird_logins`: the optional last day, who set it). lib/ird.ts lists every route the role reaches (IRD_ROUTES); authenticate refuses the rest, and refuses an expired login (401 "This IRD login has expired."). Reach: Hotel > Books > Registers (Sales register, Master bill, Corrected and cancelled, Sulimha's audit trail), their Excel and PDF, Data export (export only), Help, the user's own /auth/me. Guest ID numbers are hidden in the audit trail for this role. Users screen: "IRD officer (read only)" with "Last day (optional)"; the list shows the role and the last day or "Expired". Audit: "sulimha ird login", "sulimha ird login failed", "sulimha ird login refused", "sulimha ird report exported", "sulimha ird data exported"; all show in Sulimha's audit trail. The normal lockout applies. Help: docs/help/signing-in.md "An IRD officer's access". Demo seed: `ird_officer`, password from `DEMO_IRD_PASSWORD` (else random; never printed). New irdRole.test.ts; accessMatrix baseline re-recorded (the other roles unchanged; the ird column refused everywhere outside IRD_ROUTES).
- Not given to the IRD role: printing and reprinting (a print writes the print log, and the reprint is the admin's), changing its own password (the admin sets it), a per-invoice screen (invoices, credit notes and payments are seen through the registers and Data export).
- Café, payroll, attendance and LHC's ledger: unchanged behaviour (punchRace, ledgerHistory's LHC cases, the access baseline's other roles, the full suite).
- Tables: accounts, opening_balance_lines, ledger_settings (+2 triggers each); ird_logins (new). Migrations 059_ledger_history.sql and 060_ird_login.sql: NOT run on the server. Run 059 then 060 after a backup, before deploy.sh (docs/ird/demo-setup.md, Build 5).
- Docs: real-postgres-tests.md (new), procedure-compliance.md (6 ख, 6 ट, 7 क (2) PARTLY, 9 क, counts HAVE 15, PARTLY 17, GAP 7, N/A 6), demo-setup.md, CLAUDE.md (`pnpm test:pg`; the IRD login decision), HANDOFF.md.
- Correction to the 2026-12-16 (dd) entry: "two staff punches at the same moment both get 201" was the test clock, not the code (Part B).
- Tests:
  - PGlite: the whole API suite once (1237 passed, 6 skipped; 128 files passed, 2 skipped: the real-PostgreSQL-only files); ledgerHistory again after its last edit (8 passed); API and web typecheck; web build and API build.
  - Real local PostgreSQL 18 (port 15545, never the server), TZ=UTC: `pnpm test:pg` (31 files) as postgres (358 passed, 5 skipped; dbProtectionPg skips without the app role) and as sulimhadesk_app (362 passed, 1 skipped); then the whole suite as sulimhadesk_app (`pnpm test:pg --all`: 1241 passed, 2 skipped, 0 failed). Before the fixes, the whole suite as postgres: 23 tests failed in 25 files (docs/ird/real-postgres-tests.md).
  - punchRace with the row lock removed for one run (then restored; git diff of staff.ts empty): failed, 3 "out" punches succeeded in one round.
  - Not run: anything on the server; reset.sh on the demo (only the seed's new ird_officer step changed, through the same POST /auth/users the test covers).
- Open: the IRD pack text (Part 1 §5) is the next build's; LHC's opening line and account edits have history with no user (no transaction); hotel_settings' update (hotel.ts) is not in a transaction either.

## 2026-12-18 (ff): IRD Build 6: the submission pack rebuilt from the final code (branch ird-build-6, from main 91e3807)
- No app code changed, no migration, nothing run on the server or production data.
- Part A: docs/ird/pack-status.json, seven switches read by build_pack.py (wal_archive_on, app_role_on_production, drive_copies_encrypted, cbms_connected, server_schedule_confirmed, ird_login_created_for_dept, and backup_watcher_on_production, added because Back up now needs the server watcher). Each has a "done" and a "not yet" text; the build prints which it used. All false.
- Part B: scripts/ird/build_pack.py rewritten. Front page "What to send to whom, in what order"; Cover 1 (Schedule 1: 0a with 0d, 2, 3, 4) and Cover 2 (Schedule 3: 0b with 1 to 4, 0c, 0d, the certificate, pen drives, samples, the CBMS test report to follow); new Part 0d (procedure 7 क: the server's place, hours 07:00 to 23:00, backups at 14:00 and 22:00, the IRD officer login, inspection in those hours), sent with both filings because 7 क names the department and the office. The producer's and Sulimha's facts filled in. The text is refreshed from the code (22 history tables, 25 TRUNCATE guards, 148 tables, migration 060, Copy of Original (n), the master bill's four open columns, Corrected and cancelled, Data export Excel/XML, Help, Back up now and the fiscal-year archive, the IRD officer, pnpm test:pg). Counts and the per-row status come from procedure-compliance.md (45 rows: HAVE 15, PARTLY 17, GAP 7, N/A 6) into a new Appendix B with what is open per row; the table counts and lists from schema-overview.md.
- Screenshots (local demo only, reset.sh on a local PostgreSQL 18 at port 15545): the six 3.5 shots and three new 3.6 shots (adding an IRD officer with a last day, the officer's menu and Sales register, Sulimha's audit trail with the officer's sign-ins). make-screenshots.cjs: no passwords in the file any more (SHOT_USERS, a JSON file outside the repo, or SHOT_PASSWORD), new step kinds, a list of shots on the command line, captions merged.
- schema_overview.py: triggers.txt now carries the BEFORE flag (so the AFTER history triggers are not read as insert-only); the column is "Database protection" (yes / void flag only / status only; history kept; TRUNCATE refused). schema-overview.md regenerated from the demo built from 91e3807 (148 tables).
- Part C and D: scripts/ird/check_pack.py checks every claim's source (test name in the test file, migration, doc text, screenshot, switch), forbidden claims while their switch is false (CBMS connected, app role live, WAL on, Drive encrypted, IRD approved), stray TODO/YOUR-/XXX, every bracket listed in owner-fill-in.md, every Part and Appendix referred to, and the counts; it writes docs/ird/pack-claims-audit.md (97 statements). PASS.
- docs: owner-fill-in.md rewritten (30 brackets in 6 groups, the switches and their checks, the server check of 22/25); procedure-compliance.md 7 क (1) says the notice is now written (Part 0d; status unchanged, PARTLY); README.md; HANDOFF.md.
- Found, not fixed (app code, needs the owner's OK): in Users > Add User the long role label "IRD officer (read only: Sulimha's registers and Data export)" pushes the inputs and the Create button past the dialog's edge (visible in 3.6-users-ird-create.png).
- Found, for the owner: the brief's "9 Dec 2026 (29 Mangsir 2083)" are two different days (9 Dec 2026 is 23 Mangsir; 29 Mangsir is 15 Dec). The pack keeps 9 December 2026 and a bracket for the BS date on the certificate.
- Tests: python -m py_compile of build_pack.py, check_pack.py, schema_overview.py; node --check make-screenshots.cjs; the pack build and check_pack.py (PASS). Not run: pnpm test, pnpm test:pg (no app code changed), anything on the server; no visual check of the .docx (no LibreOffice).
- Open: the owner's brackets and switches; the pack (9.8 MB) is outside the repo, at Downloads/SulimhaDesk_IRD_Submission_Pack.docx.

## 2026-12-18 (gg): IRD Build 7: the IRD officer label, the owner's server facts, the pack rebuilt (branch ird-build-7, from main f6f232f)
- Part A (app, artifacts/lhc-cafe/src/pages/users.tsx only): the Role option reads "IRD officer (read only)" (as the sidebar); what the officer reaches is a helper line under the field (aria-describedby); min-w-0 on the dialog body, so the dialog's grid shrinks at 360 px. Add and Edit share the dialog. No API, role or access change. Checked with a Playwright measurement on the local demo (scratchpad script, not committed): the old code put the fields 96 px past the dialog at 360 px and 72 px past it at 1366 px; the new code has nothing outside the dialog and Create on screen at both widths, Add and Edit. 3.6-users-ird-create.png retaken on the demo.
- Part B (owner's answers of 2026-12-18, addenda 1 to 3): Part 0d and 2.5 give the server's place (ground-floor lobby reception, Sulimha-16, Pimbahal, Patan), the Windows password and lock, the machine and its two disks, the database inside WSL's Ubuntu disk file on the SSD (C:) (no path, size or free space), Node.js v20.20.2 and PostgreSQL 18.7, the inverter as read from its display (no run time claimed; the 2-hour cut as the owner remembers it), NTC 500 Mbps with no second line, the devices and printers, switching off and on by hand with Windows Shut down and the 22:00 to 22:10 / "Running" rule, the app's address, and the administrator with a second person. Appendix B row 9 ग (procedure-compliance.md): the contacts are named; still PARTLY until 0d is signed.
- Switches: backup_watcher_on_production true (Back up now tested on production 16 Dec 2026); server_schedule_confirmed false with the by-hand text; wal_archive_on false, its done text for later names 18 Dec 2026, the base backup and the hourly rclone copy.
- Personal data: the phone numbers and the second contact's name are only in scripts/ird/private-facts.json (git-ignored). build_pack.py stops with a clear message without it and redacts them from pack-claims.json; check_pack.py fails if any value is in a tracked file or the audit, or the file is tracked or not ignored. Already in tracked files since Build 6 (7788bc9), not rewritten: the producer's PAN in scripts/ird/build_pack.py, docs/ird/owner-fill-in.md, docs/ird/pack-claims.json, docs/ird/pack-claims-audit.md; the producer's home address in scripts/ird/build_pack.py and docs/ird/owner-fill-in.md.
- check_pack.py: each switch's forbidden phrases must catch its own done text and not its not-yet text (pack-claims.json now carries both); this found two blind spots, now covered (the CBMS outbox sentence of 3.7, the log archive on the SSD). A pack built with the four guarded switches true and checked with them false fails 15 times.
- Pack: Downloads/SulimhaDesk_IRD_Submission_Pack_b7.docx (Build 6 file kept). check_pack.py PASS: 28 headings, 10 tables, 51 pictures, 13 page breaks, 114 statements, 18 brackets.
- Tests: the web typecheck (tsc and check-api-base) and the web build; the dialog measurement at 360 and 1366 px (before and after); py_compile of build_pack.py and check_pack.py; the pack build and check_pack.py. Not run: pnpm test, pnpm test:pg (no API code changed; users.tsx has no test file), anything on the server; no visual check of the .docx.
- Open: the 18 brackets; the switches; the VAT certificate's BS date.

## 2026-12-18 (hh): IRD Build 7 addendum 4: the tax office, the VAT date, the weekly restore, retention (branch ird-build-7)
- The tax office: "Inland Revenue Office, Lalitpur-2, near Patan Hospital, Lagankhel" (step 2, Cover 2, 0b, 0c, 0d); no bracket left for it.
- The VAT registration: "VAT registered on 23 Mangsir 2083 (9 December 2026)" (the certificate prints 23/08/2083 BS; nepali-date-converter, as src/lib/bsDate.ts, gives 2026-12-09); the 23/29 Mangsir bracket is gone. The income-tax registration (23/04/2080 BS = 23 Shrawan 2080 = 2023-08-08 by the same converter) is not used: the pack does not name that registration.
- The weekly restore (2.4): the administrator or the second contact, whose name is read from scripts/ird/private-facts.json only (redacted in pack-claims.json and the audit).
- Retention (Part 1, clause 4): at least six years from the end of the fiscal year, longer if the Department notifies; the software deletes nothing (procedure 6 ख). Sourced to the owner (2026-12-18) and two law citations (Income Tax Act 2058 s.81(2), VAT Rules 2053 rule 23(7)); check_pack.py accepts a "law:" source. owner-fill-in.md: "retention period: confirm with the accountant". The server keeps 28 dumps; six years holds for the backups through the Drive copies and the fiscal-year archives, which are never deleted.
- Personal data: the check (with the corrected spelling) found the second contact's name in the "Author" metadata of artifacts/lhc-cafe/public/LHC.png and LHC_logo.png (Canva export, tracked since d6a4848, 2026-08-26, served by the web app). The owner approved stripping it: the tEXt, zTXt, iTXt, eXIf and tIME chunks are removed; the image chunks are byte-identical to the originals, so the pixels are unchanged. The name stays in git history (not rewritten).
- Pack: Downloads/SulimhaDesk_IRD_Submission_Pack_b7.docx rebuilt; check_pack.py PASS: 117 statements, 14 brackets (the signing details, the listing reference, the release line, the ownership sentence, the café move date, the pen-drive contents, the server restore timing, the uploads-copy install).
- Tests: the pack build and check_pack.py; the PNG chunk comparison. Not run: pnpm test, pnpm test:pg, the web build (only two images' metadata changed in the app), anything on the server.

## 2026-12-18 (ii): IRD Build 8: pack layout, Help without placeholders, Sulimha's logo (branch ird-build-8, from main e281c44)
- Part A (scripts/ird/build_pack.py): A4 portrait (210 x 297 mm, 19 mm sides, 18 mm top and bottom; the old template was US Letter). Appendix B is its own A4 landscape section (15 mm margins) with fixed columns (clause 0.75 in, requirement 2.85, hotel 0.65, café 0.65, what is open 5.4): the last column is no longer cut at 260 characters (6 rows ended in "..."), and commit ids are taken out of the visible text (kept in pack-claims.json); check_pack.py fails on a commit id in the pack. Each letter's enclosures (or its last paragraph) are kept with the signature. Parts start with "page break before" instead of a break paragraph, and the contents table has no empty paragraph after it, so page 2 is no longer nearly empty. Tables are never wider than the page. Screenshots: each is cut below its content (scripts/ird/png_fill.py, a pure-Python PNG reader with a self-check; cached in docs/ird/screenshots/_fill.json); 3.2 Accounts (Sulimha's books), 3.3 Accounting Month close, 3.4 School and 3.4 Purchase bills are left out (each showed only an empty list the text already describes). 3.1 Login, Users and Page access retaken on the demo (fictional users only).
- Word's layout (read-only COM probe, not a visual check): 56 pages; contents on page 1, "What to send" on page 2; every signature on the page of its last paragraph (0b runs to 2 pages, its enclosures with the signature); Appendix B pages 53 to 56, 10.3 in wide in a 10.5 in text area.
- Part B (docs/help/*.md, help.tsx): no owner brackets left: signing-in (the address the administrator gave), backups (the administrator restores), tax invoice (signature and stamp sentence), day and month close (the open question removed), offline (call the administrator; nothing is recorded in the app meanwhile; "Bills during an outage are handled as agreed with the tax office.", owner's wording, no promise), contacts (roles, not names or phone numbers; NTC for the internet). The Help page no longer says "[brackets] are filled in by the owner". helpTopics.test.ts: a new test refuses a [bracket] in any topic (red on the old files). 3.5 Help screenshots retaken.
- Part C: public/Sulimha_Durbar_Logo.png (the owner's 800 x 800 logo; its C2PA "caBX" chunk removed, only IHDR, IDAT, IEND kept) on the login page, in the existing round crop (nothing is clipped at 360 px or desktop; the logo's light background shows as a soft disc); public/sulimha-icon.png (64 x 64, the carved window, drawn by the browser's canvas, no metadata) is the tab icon in index.html. The LHC logo stays on the café dashboard and the kitchen ticket (kot.ts). No hotel print document (the server's PDFs) draws a logo, so none was added and no sample changed. 3.1 Login retaken.
- Tests: the web typecheck (tsc, check-api-base) and build; helpTopics.test.ts (6 passed; the new test fails on the old Help); png_fill.py self-check; the pack build and check_pack.py (PASS: 47 pictures, 14 brackets, 117 statements). Not run: the full API suite (no API code changed; only a test file), pnpm test:pg, anything on the server; no visual check of the .docx.


## 2026-12-19 (kk): Build 10: kitchen and drinks stock in the access grid; the access roadmap (branch ird-build-10, from main df891f0)
- Part A (lib/access.ts): the areas `inventory` and `inventory_items` are replaced by `stock_kitchen` and `stock_drinks` ("Kitchen stock: view, stock counts, stock requests", view and edit) and `ingredients_kitchen` and `ingredients_drinks` ("Kitchen ingredients, waste and equipment: add and edit", edit only). Defaults = the old access: every café role views and edits both stock areas; the supervisor has both ingredients areas, the head chef the kitchen's, the head barista the drinks'. The FIXED_RULES line "Kitchen and drinks stock: each department writes its own" is gone; departmentProblem is deleted. SOD_PAIRS unchanged, no stock pair.
- Department mapping: "kitchen" is kitchen; every other value ("drink" on ingredients, "bar" on purchase requests, an empty department) is drinks, as departmentProblem did (deptOf).
- Routes: the inventory, logs, unlinked, export, usage report, requests, waste, equipment, equipment logs, stock log, stock counts and count status lists return only the departments a role sees when it sees exactly one; both (or reached through another page's area, e.g. Suppliers or the Dashboard) return everything; a role with neither stock area is refused (403). Writes check the area of the record's department ("Your role cannot change kitchen ingredients, waste or equipment. Ask the admin." / "Your role cannot count or request kitchen stock. Ask the admin."). Not scoped: /inventory/usage-map and the components read (menu costing, no stock figures beyond the recipe).
- Behaviour change on purpose: a stock change request (POST /inventory/:id/adjust by a non-admin) now checks the department; the old check came after the request branch and never ran for a request.
- Purchase-bill requests: REQUESTERS is replaced by requestDepts: a role that is not an approver (admin, accountant, supervisor) with a department's stock edit and ingredients edit sends that department's bills; the defaults give exactly the head chef (kitchen) and head barista (drinks). One department per bill ("This bill has kitchen and drinks ingredients. Send one bill for each department."). Approval (admin) unchanged; the stock request flow sends no email (none before either).
- Part B: db/migrations/061_stock_areas.sql converts access_bundle_areas and role_area_access rows (a bundle given only to head chefs goes to kitchen, only to head baristas to drinks, any other to both, with a NOTICE for a mixed bundle; the highest level wins). Idempotent; run steps, undo and checks in its header. Until it runs the API reads the old keys the same way (splitLevels), so it can run right after deploy.sh. Saved bundle versions keep the old keys, shown as "(before the stock split)".
- Part C (web): the bundle editor shows the four areas; Inventory opens with either stock area and shows the department switch only to a role that sees both; Stock counts tabs, the stock log selects and the purchase bill form follow the role's departments. access-deps.json regenerated. Help (signing-in.md): "Bundles, and kitchen and drinks stock", with "give the head barista Kitchen ingredients".
- Part E: docs/access-roadmap.md: phases (Builds 10, 11, 12), every role-by-name check with file, line, what it protects, the target area and whether it is a tax-compliance lock; 164 fixed ROUTE_ACCESS entries counted by page.
- Tests: new stockAreas.test.ts (migration 061 per-family equality on a pre-061 database, the roles × routes × department table, the refusal messages, a head barista with Kitchen ingredients, a head chef without kitchen view, a role with neither, the purchase request approval flow); pageAccess.test.ts and helpTopics.test.ts updated; stockAreas added to PG_FILES. The access baseline (fixtures/access-baseline.json, role × route) is unchanged.
- Migration 061_stock_areas.sql: NOT run on the server.
- Open: none for the owner; procedure-compliance.md unchanged (it names the inventory_items table, not the area).

## 2026-12-20 (ll): Build 11: actions per page in bundles (branch ird-build-11, from main 540d209)
- Owner's brief 2026-12-20 with addendum 1 ("for every page I should be able to select which type of access: read, write, delete and many more actions, to be bundled in a bundle and given to a role"). Every built-in role and every existing bundle keeps exactly its access: the role × route baseline (fixtures/access-baseline.json) is unchanged.
- Stage 1 (engine, lib/access.ts): the action vocabulary (View, Add, Change, Delete, Approve, Export, Print, See costs, Override, then page-specific actions), each with a label and a description; every area route names its action (57 add, 76 change, 12 delete, 7 print, plus GL_WRITE for /gl); `can(role, area, action)` is the one check; Edit = Add + Change (only the everyday actions a page's routes use); the actions Edit included before on some pages (`same`: delete or print) are separate actions given to the same roles; page actions held by default (`acts`, [] = only the admin); `since` dates for "new actions since you saved"; LOCKED, the list that is never in a bundle, with reasons. Bundles store the level plus the extra actions (new table access_bundle_actions; versions get actions, null before Build 11); the old body (levels only) keeps its old meaning.
- Stage 2 (Users > Page access, PageAccess.tsx): per page No access / Read only / Choose what they can do; Everything on this page stores the actions one by one; "New actions since you saved"; sensitive badges (Delete, Approve, See costs, Override); the Preview tab (a role or a bundle: per page words, sensitive actions, separation-of-duty warnings); built-in bundles read only with Make a copy; the "Always the admin's" card. Checked at 390 and 1366 px.
- Stage 3, pages converted (the web hides or shows each button by the same `can`):
  - Inventory and stock: Delete (ingredients, waste, equipment), Approve (stock requests, counts, count settings), Change stock directly, Move to the other department, per department; only the admin by default. Replaces requireAdmin on DELETE /inventory/:id, /waste/:id, /equipment/:id, the request approve and reject, the count decisions and count settings, and the role checks on the direct stock change and the department move.
  - Menu: Retire and bring back (only the admin).
  - Orders and POS: Remove items from an unpaid bill (supervisor and head barista by default, was REMOVE_ROLES), Take the last item off a KOT and Cancel a KOT (only the admin).
  - A role the admin moved to custom bundles keeps what a role list gave it: migration 062 gives it "<Role>: kept from before Build 11" (View on the page it sees plus the action, a NOTICE each); the old-grid fallback and the start-up conversion do the same; an old-style bundle edit keeps the bundle's page actions.
  - Left for the next build, in order: purchase bills (open question below), expenses and costing, payroll, school, hotel, events and loyalty, receivables, the Owner page's sections, staff, customer phone numbers. Stage 5 (the activity log, migration 063) not started.
- Stage 4: Help "Signing in and roles" has "Actions on a page" (the three choices, the actions, both examples: the head barista on kitchen ingredients without Delete, a supervisor approving stock requests) and "Always the admin's"; docs/access-roadmap.md section 1a (done and left; Build 12 is custom roles). procedure-compliance.md, build_pack.py and pack-claims.json unchanged: their "admin only" claims are reprints, credit notes, month reopen and corrections, all on the locked list.
- Migration 062_access_actions.sql: NOT run on the server. Run it after a backup and BEFORE deploy.sh.
- Tests: new accessActions.test.ts (route × role decisions within the baseline, every action used, Edit = Add + Change, 062's lists equal the code's, 062 twice on the 061 state with custom bundles and a role moved off its standard bundle, the bundle API, new actions since saving) and accessStage3.test.ts (per converted page: refused, the admin passes, a bundle with only that action does exactly that; the locked list refuses with every action ticked; no 500 without View). pageAccess, accessMatrix, accessDeps, stockAreas and menuRetireRemoveItem updated (wording, acts in /auth/me). access-deps.json regenerated.
- Found, not changed: Cancel KOT reads recipes on the shared connection inside its transaction (fine on PostgreSQL, a deadlock on PGlite; the test stubs the read). POST /gl/journals/:id/reverse is a reversal (locked list item 4) but is reached with Chart of accounts (Edit).
- Open questions for the owner: purchase bills' approvers include the supervisor, who has no Purchase bills access; an Approve action there would show the page. Give the supervisor Purchase bills (View), or make approving a request the department's stock Approve? And should the GL reversal move to the admin?

## 2026-12-20 (mm): Build 11 round 2: Stage 3 continued (branch ird-build-11)
- The owner's round-2 decisions: (1) purchase-bill requests are approved by the action "Approve purchase-bill requests" on Kitchen stock and Drinks stock (one department per bill), held by the admin, the accountant and the supervisor; no View on Purchase bills comes with it; "Approve" stays the admin's. (2) "Reverse a journal entry" is its own Accounting action, held by Accounting's Edit roles (the accountant), grantable; the owner may want it the admin's only. (3) The Cancel KOT / PGlite hang is left and noted in HANDOFF as a known issue. (4) Migration 062 is changed again (it has run nowhere), idempotent.
- Pages converted, one commit each: Purchase bills (5833f81), Journal reversal (aa27ba7), Expenses and costing (8ce9946), Payroll (ac861a7), School (bd68462), Hotel (2923944), Events and Loyalty (b774341). The labels and holders are in docs/access-roadmap.md section 1a. Every built-in role keeps exactly its access: the baseline fixtures/access-baseline.json has no diff after each page.
- Files: lib/access.ts (areas, actions, route specs, HANDLER_ACTIONS, mayReq), routes purchaseRequests, gl, opcosting, inventory, orders, stockCounts, stays, payroll, school, hotel, hotelFolio, hotelSettle, hotelImport, loyalty, events, auth (AuthRequest.access); lib payroll, stockLedger, hotelBookingEdit; middlewares/hideCosts (now hideCosts(areas)); the matching web pages; tests accessStage3, accessActions, pageAccess, hotelExtras; access-deps.json.
- Tables: none new. Migration 062_access_actions.sql changed (more kept062 rows; newarea062 for Payroll). Not run on the server.
- Not done in this round (out of room): receivables (credit terms), the Owner page's sections, staff, customer phone numbers; Stage 5 (the activity log, migration 063); the new screenshots.
- Open questions: the locked list says credit notes are "always the admin's", but the accountant issues them today (receivables, school, hotel): reword or move them? School fee-report downloads are hidden from the head barista on the web only.

## 2026-12-20 (nn): Build 11 round 3: the last pages, the rules left, dead lists, screenshots (branch ird-build-11)
- The owner's round-3 decisions: (1) credit notes and voids keep their behaviour; the locked list, the "Always the admin's" screen, Help and docs/access-roadmap.md now say they are the admin's and the accountant's today and not changeable in bundles; (2) School fee reports get an Export action with the API's holders (accountant, head barista); the web buttons follow it; (3) journal reversal stays an Accounting action with the accountant by default. The activity log (migration 063) is Build 12 and custom roles Build 13 (roadmap renumbered).
- Pages, one commit each, the access baseline unchanged after each: Receivables (22ca71c: Record TDS a customer withheld), Owner page sections (bff5efb: Money sections, School section), Staff (3c03a68: everyone's records follow View on Staff: members list; Comments for others, Set shift schedules; PUT /staff/shifts/:userId no longer fixed), customer phone numbers (d6eb8d7: the view-only page "Customer phone numbers in searches").
- Rules marked "No" in the roadmap's lock column: the hotel rename and channel change before a bill (Hotel bookings Change), Change who collects after check-out, Remove a rate or mapping for good, Out of order (eedcdd1); Daily profit report, Recalculate costs, See costs on the Menu, Set the cost per unit, loyalty scope=all (1465624); School fee reports Export (9bf5507).
- Wording (98d563c): the locked list item on credit notes and voids; the "Also fixed in the app" list now names only what is still decided by role name. Dead role lists deleted (d846419) with deadRoleLists.test.ts. Page access: "New actions since you saved" lists only the ones not ticked yet (fa56d80). Screenshots of the bundle editor from the demo data in docs/screenshots/build-11-bundle-editor (de38173).
- Files: lib/access.ts, lib/owner.ts, lib/hotel.ts, lib/hotelBookingEdit.ts, lib/hotelSettle.ts, lib/school.ts; routes receivables, owner, staff, accounts, hotel, hotelFolio, inventory, orders, menu, loyalty, reports, stays, settlements, school, purchases; web receivables, staff, hotel, inventory, order-log, school, PageAccess; tests accessStage3, accessActions, deadRoleLists.
- Tables: none new. Migration 062_access_actions.sql changed again (kept062: receipt_tds, owner_money, owner_school, school_reports export; newarea062: customer_phones). Not run on the server. Fed twice to a local copy of the demo database: no errors, the second run changes nothing.
- Found, not changed: PATCH /inventory/:id with only a field the role may not set answers 500 (an update with nothing to set; older than Build 11).
- Open: none new. The owner may still make "Reverse a journal entry" the admin's only in a copy of the accountant's bundle.

## 2026-12-20 (oo): Build 12, part 1: the activity log engine and its first four pages (branch ird-build-12, from main fafd5da)
- Owner's brief 2026-12-20 (Build 12, the activity log). It stops at a finished stage, as the brief allows: the engine and pages 1 to 4 are done, and the other pages, the Activity screen, Help and screenshots are still to do (see HANDOFF "Not yet applied").
- Stage 1 (12cba4f): migration 063_activity_log.sql: activity_log (id, at, user_id, username, role at the time, page, action, outcome done/refused, what, ref_type, ref_id, count, ip), insert-only (ird_insert_only), TRUNCATE guard, indexes (at), (user_id, at), (page, at), and checks on outcome, a non-empty sentence and the count. It is in the app role's insert-only list (db/roles/app_role.sql). lib/activity.ts: `logActivity(req, {page, action, what, refType, refId})`, one line per request, written after a successful response (so after the transaction committed), and it never throws. Failed writes are counted on /healthz (`activityLogFailed`). Refused attempts on change routes: one line per person, page and action per minute, with a count. "Opened <page>" once a Nepal day for payroll and for see-costs or daily-profit reads. A request that fails its checks (4xx) writes nothing. Sign-ins and changes to users, roles and bundles stay in audit_log (NO_LOG, lib/activityRoutes.ts); the screen will read them from there.
- Pages: 1 Inventory and stock (f86833a), 2 Menu (c5404c3), 3 Orders and POS with tables and the cash drawer (9e171d3), 4 Purchase bills with the stock pages' bill requests (4d1e327). Sentences use names, rupees with lakh commas and BS dates, never ids.
- Tests: activityCoverage.test.ts lists every non-view and write route. Each needs a logActivity call, a NO_LOG reason, or a VIA helper, or must be a page still listed in PENDING. A fixed route must name its page. activityLog.test.ts covers the engine (also the app role with TEST_PG_APP=1); activityPages.test.ts checks each page's sentences.
- Pack counts: activity_log is left out of the "22 tables with history, 25 guards" claim. It records how the app was used, so it is not a tax record. ledgerHistory.test.ts excludes it like access_bundle_actions. No claim changed, so the pack was not rebuilt.
- Tables: activity_log (new). Migration 063_activity_log.sql is NOT run on the server.
- Open: the remaining pages, the Users > Activity screen, the Help topic, screenshots and the speed test are the next session.

## 2026-12-21 (pp): Build 12, part 2: every page logs, Users > Activity, Help, screenshots (branch ird-build-12)
- The owner's decisions of 2026-12-20: (1) reception and housekeeping turned away by their page limits write a refused line, with the same per-minute cap; who is refused and the answer are unchanged (3a47dda, activityLog.test.ts); (2) GET /hotel/import only reads and is a view on Hotel settings: no change, the baseline has no diff.
- Pages, one commit each: 5 Expenses and costing (9c09a0a), 6 Payroll (fddda28), 7 School (cd8e416), 8 Events and Loyalty (0889fc8), 9 Receivables (4c53e5f), 10 Accounting (cdee1ff), 11 Staff (6ff4904), 12 backups (fca18f6), 13 Hotel by area: bookings (8c8e684), folio (692a723), settlements (31af29f), setup and calendar sync (0638710), Sulimha's books (55731fe), sheet import (1eef2db). activityCoverage.test.ts has no page pending. The Owner page has no write routes.
- Users > Activity: the API (aca2516, routes/activity.ts: people, pages, lines, one line, download) and the screen (4aae00d, components/ActivityLog.tsx, a tab of Users). The admin's only: fixed in code and on the locked list as "Who did what". Lines merge activity_log with audit_log's sign-ins and changes to users and page access by time (never copied). Filters: person, page, kind, when, search. Lines are grouped by day with counts, 50 a page. The line panel shows the role then, the page, the record (a link while it exists), the address and What changed (row_history, old to new). On a phone the lines are cards and the filters sit behind one button. CSV and a printable A4 page (at most 20,000 lines) carry the filter and write their own line.
- Help: new topic "Who did what" (two examples: who deleted the bill, what the new barista touched this week), linked from "Signing in and roles" (5b202e2). Retention: build_pack.py says "the software deletes nothing" without listing the logs, so no claim changed and the pack is not rebuilt.
- Speed (2dacc55, activitySpeed.test.ts, run on purpose with ACTIVITY_SPEED=1 on the local PostgreSQL 18): 300,000 lines and 20,000 sign-ins over a year (98 MB with indexes). By person 16 ms, By page 19 ms, today 20 ms, a month for one person 21 ms, a year for one page 76 ms, a year of Not allowed 137 ms, a year's search 212 ms, a year's page 100 313 ms, a line's panel 9 ms, a month's CSV 182 ms.
- Rows per day on the demo data: the demo holds only hotel work, on one working day (37 booking-history events from 8 bookings, about 9 sign-ins). That is about 40 activity_log lines a day, about 15,000 a year (about 5 MB). The sign-ins add none (they stay in audit_log). A busy day of 800 lines is 300,000 a year, the speed test's figure.
- Screenshots from the demo (4110bca): docs/screenshots/build-12-activity/ (by person, by page, a refused line, the line panel, at 1366 and 390 px; the filters open at 390 px). No sideways overflow at either width.
- Files: lib/activity.ts, lib/activityRoutes.ts (NO_LOG, VIA), lib/activityHotel.ts, lib/access.ts (the five Activity routes, LOCKED), routes (every page above, activity.ts, index.ts), web components/ActivityLog.tsx, pages/users.tsx, docs/help/who-did-what.md, topics.json, signing-in.md; tests activityPages, activityCoverage, activityScreen, activitySpeed, accessStage3 (the locked routes include Activity), helpTopics, fixtures/access-baseline.json (only the five new routes, refused to every role but the admin).
- Tables: activity_log (migration 063, not run on the server; fed to the local demo database only).
- Tests: the tests of each changed file and both typechecks at every commit; the web build once (passed). The full API suite on PGlite once: 1 failure in 1326 (ledgerBookLint: five one-row lookups by id for the activity sentences named no book). They are marked "// book:" in c833167; the lint was rerun (4 passed), and the full suite was not run again. `pnpm test:pg` once on the local PostgreSQL 18: 430 passed, 5 skipped (35 files). activityLog, activityScreen and activityPages as the app role (TEST_PG_APP=1): 33 passed.
- noLog (lib/activityRoutes.ts): sign-in, change password, users and bundles (already in audit_log); sign-out (nothing is stored); the old Record purchase (closed, answers 410); checking an event claim (only reads).
- Found, not changed: PATCH /inventory/:id answers 500 when nothing is sent to change; POST /menu answers 404 (the menu route has another path).
- Open: none.

## 2026-12-21 (qq): Build 13 Part A: the stock count cycle, purchases without a bill, closing the drawer (branch ird-build-13, from main 3a32147)
- Owner's brief 2026-12-21 (Build 13) with addendum 1. Part A only; Part B (custom roles) follows on the same branch.
- A1 the count cycle (lib/countCycle.ts, GET and PATCH /inventory/count-cycle, web components/CountCycle.tsx in the Counts tab). Before Build 13 there was no cycle: only an item's "count weekly" flag and its tolerance. Now each department has a cycle (default 15 days) and a gap (default 12 days), table stock_count_settings. An item's last count that was not rejected decides: never counted, overdue (past the cycle, "Overdue 3 days"), due, or done ("Next count from 3 Magh"). The list sorts never counted and overdue first. A sticky bar shows "Counted 23 of 140 · 117 to go", per category too; tabs To count / Done / All; categories from the ingredient's category field ("Other" when empty), each with "x of y counted", a finished one folded with a tick, chips to jump. On a phone a sticky "Next item" button. "Count again" before the gap asks for a reason, which goes into the count's note and the activity sentence ("Counted again early …"). The API accepts a count again without a reason (the existing count tests count the same item repeatedly); the screen requires it. Posting, approval, valuation, reports and the Build 10 department rule are unchanged; the cycle is changed with Approve on that department's stock (the admin by default).
- A2 purchases without a bill (lib/cashVoucher.ts, routes/cashVouchers.ts, web components/CashVoucherForm.tsx and CashVouchersTab.tsx). The purchase form starts with "I have the seller's bill" (the old form, unchanged) or "No bill: paid from petty cash". A cash voucher is a purchase_bills row of kind cash_voucher: paid from the drawer (refused when its day is closed), numbered in the drawer's CV series (nextVoucherNumber "CV", shared with petty cash payouts, gap-free, taken in the same transaction), no PAN, no VAT, no TDS. Where or from whom is required (free text or a supplier); the reason is a pick-list (Market seller gives no bill, Small seller, not registered, Bill lost, Other with words). It posts like a bill paid from the drawer (Dr 1400/1410, Cr 1100, document type cash voucher); voids reverse it; locks apply. Warnings never block: above Rs 5,000 a reason is required, above Rs 25,000 the business-cost warning, "No VAT can be claimed on this" while VAT is on (both amounts are admin settings in payables_settings). Not in the Purchase register, the VAT purchase book, the bill list or the IRD export (which holds only Sulimha's sets). A debit note on a voucher is refused. A head chef or head barista sends it as a bill request; approval takes the number and adds the stock. Suppliers > Without a bill: the month's list with totals per month and per person, Excel, the accountant's Reviewed tick (cash_voucher_review, logged, can be taken off with a reason), the admin's limits. The photo of the slip is left out: attachments exist only for expenses, not for purchase bills. The Owner page shows no purchases, so nothing was added there.
- A3 closing the drawer: POST /cash/close is the only closing route and now needs the action drawer_close ("Close the drawer at the end of the day"), held by the accountant, supervisor and head barista as before. Opening, payouts and movements stay Add; reopening and changing the opening cash stay the admin's. The Close button follows can(drawer_close). With Close as its own action, the Cash drawer's everyday work is Add only (no Change box). Closing writes cash_days only; the short or over reaches the ledger (7050) when the day is posted, as before.
- Actions and default holders: drawer_close (accountant, supervisor, head barista), cash_voucher_add (accountant), cash_voucher_review (accountant); the admin holds all. Migration 064 gives them to custom bundles that did the same work before (Edit or Change on the drawer; Edit or Add on Purchase bills; the accountant's own bundle that sees Purchase bills), with a NOTICE per bundle.
- Files: lib/db schema purchases.ts, inventory.ts; api lib access.ts, countCycle.ts, cashVoucher.ts, purchasePosting.ts (addBillLines), postingRules.ts, glPosting.ts, payableRules.ts, debitNotes.ts, reports irdRegisters.ts, statements.ts, drilldown.ts; routes stockCounts.ts, cashVouchers.ts, purchaseRequests.ts, purchases.ts, index.ts; web StockLedger.tsx, CountCycle.tsx, CashVoucherForm.tsx, CashVouchersTab.tsx, purchase-bill.tsx, suppliers.tsx, cash-drawer.tsx, lib/access.ts, lib/pettyCash.ts; docs/help/buying-without-a-bill.md, topics.json.
- Tests: countCycle.test.ts (11), cashVoucher.test.ts (12), drawerClose.test.ts (4) new. accessActions: the 062 list check now covers only Build 11's actions (later ones come in 064). activityPages: the close line's action is drawer_close. accessDeps: a literal route beats /:id when the scanner reads a page's calls (it had read /purchase-bills/requests as /purchase-bills/:id and /stays/rooms as /stays/:id); access-deps.json regenerated. fixtures/access-baseline.json re-recorded: only the 8 new routes added, nothing removed or changed.
- IRD pack: procedure-compliance.md and the pack's claims say nothing about LHC purchases without a bill; the claims about purchases concern Sulimha (no purchases in the software), still true. Not rebuilt.
- Tables: stock_count_settings (new); purchase_bills (supplier_id nullable, cv_* columns); purchase_bill_requests (supplier_id nullable); payables_settings (cv_warn_amount, cv_cost_limit); access_bundle_actions rows for custom bundles. Migration 064_count_cycle_cash_voucher.sql is NOT run on the server.
- Migration numbering: the brief named custom roles 064; Part A ships first, so Part A is 064 and custom roles will be 065.
- Found on the demo copy, fixed before commit: saving a voucher answered 500 on real PostgreSQL ("violates check constraint purchase_bills_kind_chk"). 007's kind check allows only purchase and opening, and 005's PAN check needs nine digits; the tests' schema push has neither. Migration 064 now replaces both (a cash voucher: cash, from the drawer, no VAT, empty PAN; every other row keeps the old rules), and cashVoucher.test.ts adds both checks as a migrated database has them before running 064. After the fix the demo saved CV-2083/84-00001.
- Layout at 390 and 1366 px on the demo copy (Counts, the voucher form, Without a bill, Cash drawer): no sideways overflow, no page errors. The demo database's backup before 064 failed (its cluster is missing a system file); older dumps of the demo exist. Demo only.
- Test runs: the tests of each changed file and both typechecks; the web build once (passed); the full API suite on PGlite once: 1346 passed, 7 skipped; `pnpm test:pg` once on the local PostgreSQL 18: 430 passed, 5 skipped. Both full runs were before the check fix; after it cashVoucher and drawerClose were rerun (19 passed).

## 2026-12-21 (rr): Build 13b: hardening after Part A (branch ird-build-13b, from main 897e546)
- Owner's brief 2026-12-21 (Build 13b). Custom roles (Part B, branch ird-build-14) move to migration 066, because 13b takes 065.
- H1 migration 065_purchase_supplier_guard.sql: purchase_bills_supplier_chk CHECK (kind = 'cash_voucher' OR supplier_id IS NOT NULL) and purchase_bill_requests_supplier_chk CHECK (coalesce(body->>'kind', '') = 'cash_voucher' OR supplier_id IS NOT NULL). A request is told apart by its body's kind, which the app writes for every voucher request; coalesce because a NULL would pass a CHECK. Each is added NOT VALID in a short transaction and validated afterwards on its own; before that the file refuses with a plain message if a row would break the rule. cashVoucher.test.ts (now in `pnpm test:pg`) shows the database refusing a bill and a request without a supplier and accepting a voucher without one.
- H2 splitting: the warnings add up the same seller's active vouchers of the day (the supplier, or the "from" in lower case without punctuation or extra spaces); above the cash payment limit: "Today's vouchers from <seller> add up to Rs X." with the cash payment words (another day: "The vouchers of <BS day> from …"). Never blocks. The monthly list and the Excel download flag those vouchers "Same seller, same day: Rs X" (only when there are two or more and the sum is above the limit).
- H3 duplicate guard on POST /cash-vouchers: the same person, the same seller, the same ingredient lines (quantity and amount) and the same total within 3 minutes answers 409 {duplicate, voucherNo, message}, checked inside the voucher's transaction under an advisory lock per person, before the CV number is taken (so nothing is used up and two requests sent together see each other). The form shows the message with Cancel and Save anyway (confirmDuplicate: true); a voucher saved anyway says so in its activity sentence. An approved kitchen request is not checked. The refused request writes no activity line, like every request that fails its checks.
- H4 GET /inventory/count-cycle reads only each ingredient's latest count that was not rejected. On PostgreSQL 18 with 300 ingredients x 200 counts, DISTINCT ON read and sorted every row (76 ms; 60 ms even with an index in its order), so it is one LIMIT 1 lookup per ingredient on the existing index stock_counts_item_idx (3.7 ms), same answers (checked: 0 rows differ). The rows are then read through the schema by id, so counted_at is read as before. No new index.
- H5 POST /cash-vouchers/:id/review refuses a voided voucher: 409 "This voucher was voided."
- H6 (a) PATCH /inventory/:id with nothing it may set answers 400: "You cannot change that field: the cost per unit is set by a role with "Set the cost per unit"." (or "There is nothing to change."), was 500. (b) There is no ROUTE_ACCESS entry for POST /menu: menu items are created at POST /menu-items, mapped (Menu add) and in the baseline. The 404 in the Build 12 report came from the Build 12 screenshot script, which called POST /menu to make a refused line. Nothing removed; the baseline has no change.
- Files: db/migrations/065_purchase_supplier_guard.sql; api lib/cashVoucher.ts, routes/cashVouchers.ts, routes/stockCounts.ts, routes/inventory.ts, scripts/test-pg.mjs; web components/CashVoucherForm.tsx, CashVouchersTab.tsx; tests cashVoucher.test.ts, countCycle.test.ts; docs/help/buying-without-a-bill.md.
- Tables: purchase_bills and purchase_bill_requests get a check each (migration 065, NOT run on the server).

## 2026-12-21 (ss): Build 14: custom roles (Part B of the Build 13 brief; branch ird-build-14, from main 153a713)
- Owner's brief 2026-12-21 (Build 13, Part B), renumbered by the Build 13b brief to migration 066.
- Migration 066_custom_roles.sql: the roles table (id, name, description, active, based_on, created_by/at, updated_by/at); checks name 2 to 40 characters (trimmed) and description at most 300; unique index roles_name_key on the name in lower case with single spaces; row_history and TRUNCATE guard triggers. NOT run on the server; fed to the local demo database 2026-12-21 (checks: 0 roles, roles_name_key and roles_pkey, 2 triggers, 0 custom logins).
- Engine (lib/access.ts): custom roles are loaded with the state (10 s cache); `custom:<id>` gets exactly its bundles, or nothing when switched off or gone. New helpers gridRolesOf, roleLabelIn, roleLabel, isBuiltinRoleName, customRoleRefusal. The grid, the impact preview (lines and separation-of-duty warnings in the role's own name), the bundle delete check and PUT /auth/roles/:role/bundles and add-area work on the built-in and custom roles.
- Routes (all "fixed", the admin's, in audit_log; NO_LOG "already in audit_log"): GET /auth/roles; POST /auth/roles {name, description, copyFrom, confirmWarnings}; PATCH /auth/roles/:id {name, description, active}; DELETE /auth/roles/:id (409 while a login has it; its role_bundles go, the bundles stay). Users POST and PATCH accept an active custom role and refuse a switched-off or unknown one. /auth/me and GET /auth/users add the role's name. Sign-in and every request refuse a switched-off role (401, roleOff, "login refused" in audit_log). The Activity screen and its download show a custom role by its name. GET /accounts/customers lets a custom role search when it can view the till, Receivables, the hotel desk, School or Accounting (built-in roles unchanged).
- Web: Users > Roles (components/CustomRoles.tsx); "Your roles" in the Users form's role list and a "Your role" line in the table; Page access marks custom roles; the sign-in page shows the switched-off message (also after being stopped mid-session); Settings (the password) opens for custom roles; a role without the Dashboard starts on the first page it can open; the sidebar shows the role's name.
- Help: roles-with-your-own-names.md. Screenshots (demo copy, 390 and 1366 px, no sideways overflow, no page errors): docs/screenshots/build-13-roles/.
- Files: db/migrations/066_custom_roles.sql; lib/db schema access.ts; api lib access.ts, activityRoutes.ts, middlewares/auth.ts, routes auth.ts, activity.ts, accounts.ts; tests customRoles.test.ts (new, 8), helpTopics.test.ts; web components CustomRoles.tsx, PageAccess.tsx, layout/Sidebar.tsx, pages users.tsx, login.tsx, contexts/auth.tsx, lib/access.ts, App.tsx; docs CLAUDE.md, HANDOFF.md, access-roadmap.md, help.
- Decisions (Claude's reading, to confirm): customer search for custom roles by page, as above; housekeeping's Start/Done/Ready (HK_ROLES) and the old Room Stays lists (MONEY_ROLES, HISTORY_ROLES) stay fixed to named roles; the Owner page's drawer and stock reminders reach a custom role with the Owner page.
- Access baseline: unchanged (accessMatrix passed without re-recording); no existing decision changed.
- Test runs: the tests of each changed file and both typechecks at each stage; the web build once (passed). The full API suite on PGlite once: 1359 passed, 7 skipped, 1 failed (ledgerHistory counted the new roles table among the IRD pack's 22 tables with history; roles is access, not a tax record, so it is excluded like access_bundle_actions; the file passes). `pnpm test:pg` once on the local PostgreSQL 18 (customRoles added to its list): 453 passed, 5 skipped, 1 failed (cashVoucher H3 read its activity line after a fixed 60 ms; the line is written after the response, so it now waits up to 3 s for it; the file passes on PostgreSQL and PGlite, 19 each). Neither full run was repeated.
- Open: none in the code. To confirm with the owner: the customer search rule for custom roles, and that housekeeping and the old Room Stays lists stay fixed to their roles.

## 2026-12-21 (tt): Build 14 addendum 1: the owner's IRD trigger checks leave out every non-tax table (branch ird-build-14)
- Found: docs/ird/owner-fill-in.md section 8 left out only access_bundle_actions. activity_log (063, TRUNCATE guard and insert-only) and roles (066, history and TRUNCATE guard) are not tax records either, so on production the query would show 22 history and 26 guards after 063, and 23 and 27 after 066, instead of the pack's 22 and 25.
- One list: docs/ird/non-tax-tables.json (access_bundle_actions, activity_log, roles, each with its migration, guards and why). Read by build_pack.py and check_pack.py (they leave these tables out of the schema counts, so a later schema overview cannot move 22/25 or the 22 insert-only tables), ledgerHistory.test.ts and the new irdOwnerChecks.test.ts.
- Section 8's query now excludes all three, with the reason in plain words and a link to the list. Expected on production after 066: history 22, truncate_guards 25.
- The same fix in the other owner checks that count these triggers: docs/ird/demo-setup.md (four lines: 19/22 after 058, 22/25 after 059 and 060) and the check comments in the headers of 056, 057 and 059 (comments only; none of them has run on the server). Checks of named tables or triggers (059's "6", 062's and 066's "2") were already right.
- New test irdOwnerChecks.test.ts (also on test:pg): extracts section 8's SQL and runs it after every migration (22, 25, equal to pack-claims.json); checks its excluded tables are the list and its text names each; runs the four demo-setup and four header checks at their point (after 058, or after all) with the number beside them; and refuses any check in docs/ird or a migration header that counts these triggers without the list. Shown red with the old query (23 and 27).
- The pack: no claim changed (the schema counts with the list are 148 tables, 22 guarded, 22 history, 25 TRUNCATE, as in pack-claims.json), so it is not rebuilt. procedure-compliance.md gets one paragraph naming the three tables. check_pack.py could not be run against the local copy of the technical document (it stops at line 51 on a paragraph without a style, before the counts).
- Not changed: 057's undo (a loop that drops every TRUNCATE guard, the three non-tax tables' included) is an undo, not a check.
- Tests: irdOwnerChecks, ledgerHistory, rowHistory, dbProtectionPg (skipped without PostgreSQL) on PGlite: 23 passed; irdOwnerChecks and ledgerHistory on the local PostgreSQL 18: 13 passed; api typecheck clean. The full suites were not re-run.

## 2026-12-21 (uu): Build 15: the last role-name rules as page actions, safe role delete, the access list, the pack check (branch ird-build-15, from main d36af64)
- Owner's brief 2026-12-21 (E1 to E5). Built-in roles keep exactly today's access: accessMatrix passed without re-recording the baseline; the new actions are only additions.
- E1 actions (lib/access.ts; holders by default, the admin always): Housekeeping "Start, finish and mark rooms ready" (housekeeping_update: supervisor, reception, housekeeping; was lib/hotel.ts HK_ROLES and its web twin in lib/hotelNav.ts); Hotel bookings "Check out with service requests open" (checkout_open_requests: no built-in role, as before the admin's; lib/hotelService.ts openRequestsProblem takes a yes/no). Deviation from the brief: it is a new action, not the existing Override, because Override is the supervisor's and would have given the supervisor this path. The Room Stays folio (routes/stays.ts): amounts follow View on Receivables (exactly the old list: admin, accountant, supervisor, head barista), the stay history View on Hotel bookings (exactly the old list: admin, accountant, reception, supervisor); the two lists are deleted and a test proves no file names them. statusChange takes {clean, outOfOrder} instead of a role; the status route answers 403 to someone without the action, 400 for a move that is not allowed, as before. Closing a stay with extras owed and renaming a guest once a bill is issued stay the admin's.
- E2 the Owner page (lib/owner.ts, routes/owner.ts ownerSee): new action Owner "Drawer and stock reminders" (owner_reminders: accountant, supervisor); the drawer reminder also needs View on the Cash Drawer, the stock reminder View on a stock page; the calendar-sync reminders follow Override on Hotel bookings (the supervisor). The head barista still gets no drawer or stock reminder, through the defaults. The backup and removals stay the admin's.
- A copy of a built-in role (POST /auth/roles copyFrom) is put on that role's standard bundle, so it gets new default actions with no bundle edited (tested with a copy of Housekeeping pressing Start).
- Migration 067_build15_kept_actions.sql (data only): a role on custom bundles only that sees the page gets "<Role>: kept from before Build 15"; NOTICEs for each and for roles whose calendar reminders stop. Needs 066. NOT run on the server. Run on the local demo copy only: it added nothing (every demo role is on its standard bundle).
- E3 (routes/auth.ts): DELETE /auth/roles/:id checks "no login has it" and deletes in one transaction holding the role's row (SELECT ... FOR UPDATE); POST /auth/users and a role change in PATCH /auth/users/:id read the role FOR SHARE in the user write's transaction and refuse a deleted ("That role no longer exists (it was deleted). Choose another role.") or switched-off role. Tested with six rounds of a delete and a new login at the same moment on real PostgreSQL: exactly one wins each time, no login on a deleted role.
- E4: GET /auth/access-list (?format=print: an A4 page, also readable on a phone; otherwise CSV), fixed, the admin's; one block per login grouped by role, its bundles, each page as No access / Read only / its actions with sensitive ones marked, separation-of-duty warnings, the locked list and when it was printed; each print or download writes "Printed (Downloaded) the access list (N logins)". Users > Roles has Print access list and CSV. SENSITIVE_ACTIONS is the one list (the Page access screen's copy is checked equal; checkout_open_requests added to both). Help: a paragraph "Who can do what: the access list" in Signing in and roles (there is no topic titled "Who can do what"). Screenshots from the demo copy (Roles tab at 1366 and 390 px, the list at A4 width and 390 px; no sideways overflow, no page errors): docs/screenshots/build-15-access-list/.
- FIXED_RULES: Start/Done/Ready and the Owner reminders removed (now actions); the backup and removals remain.
- E5 pack check: the pack was built from the repository (scripts/ird/build_pack.py, template the old Cafe_Nexus pack, output in a scratch folder), and check_pack.py was run on that fresh build: PASS (148 tables, history 22, truncate 25, 117 claims, 45 rows). check_pack.py was not changed. Its console printout needs PYTHONIOENCODING=utf-8 on Windows (a Devanagari heading). The fresh build changed one claim's text only because build_pack.py takes the newest migration file (067) while schema-overview.md was generated at 060: "148 tables ... 001 to 067" would be wrong (064 added stock_count_settings, not in the overview), so pack-claims.json and pack-claims-audit.md were restored and the pack is not rebuilt.
- Files: db/migrations/067_build15_kept_actions.sql; api lib access.ts, hotel.ts, hotelService.ts, owner.ts; routes accessList.ts (new), auth.ts, hotel.ts, index.ts, owner.ts, stays.ts; scripts/test-pg.mjs; tests build15Access.test.ts (new, 13), hotel1, accessStage3, hotelNav; web components CustomRoles.tsx, PageAccess.tsx, lib/hotelNav.ts, pages/hotel.tsx; docs help/signing-in.md, access-roadmap.md, HANDOFF.md, CLAUDE.md, screenshots/build-15-access-list.
- Test runs: tests of each changed file and both typechecks at each stage; the web build once (passed); the full API suite on PGlite once: 1378 passed, 7 skipped; pnpm test:pg once on the local PostgreSQL 18: 472 passed, 5 skipped (build15Access 13/13).
- Left by role name (with reason): the customer search list CUSTOMER_PICK_ROLES (a fixed rule; custom roles follow their pages since Build 14); the Owner page's backup and removals (the admin's); closing a stay with extras owed and renaming a guest once a bill is issued (locked); Sulimha's chart approval (the accountant, or the admin when the accountant is away; an owner decision).
- Open: build_pack.py's "migrations 001 to N" should come from the schema overview, and the overview should be regenerated at 067 (149 counted tables); not done (outside the brief).

## 2026-12-21 (vv): IRD pack counts: the schema overview at migration 067 (branch ird-pack-counts, from main f9671ef)
- Why: schema-overview.md was generated at 060 (148 tables), but build_pack.py took the migration number from the newest file name (067), so a fresh pack said "148 tables ... migrations 001 to 067".
- docs/ird/schema-overview.md regenerated from a scratch database on the local PostgreSQL 18.4, built the way scripts/demo/reset.sh builds the demo: drizzle push of lib/db, then all 67 migrations in order. 152 tables (148 plus access_bundle_actions 062, activity_log 063, stock_count_settings 064, roles 066). The other changes it shows: purchase_bills and purchase_bill_requests supplier_id may be empty (065), the cash-voucher columns on purchase_bills and the voucher limits on payables_settings (064). The old file matched the new dump line for line otherwise.
- Count rule (unchanged): the tables of docs/ird/non-tax-tables.json are counted as tables (152) and listed in Appendix A with their real guards, and left out of the insert-only, history (22) and TRUNCATE (25) counts. Chosen because Appendix A lists every table, so the table count must equal the list; the protection counts are about tax records.
- scripts/ird/schema_overview.py: purposes for the four new tables. scripts/ird/build_pack.py: the migration range (MIG) now comes from the overview's "(all migrations to NNN)", never the newest file name; the table claim cites the overview's range and count; pack-claims.json records "migration"; one new Part 2.3 sentence names the 3 guarded tables that are not tax records (so Appendix A and the 22/25 counts agree for a reader). scripts/ird/check_pack.py: fails when the overview's migration is not the newest migration file, when its table count is not the number of tables it lists, when pack-claims.json's tables or migration differ from the overview, or when the pack does not say "N tables ... 001 to NNN". Seen failing on the old overview (3 failures), then passing.
- Places changed that quoted the numbers: docs/ird/pack-claims.json (148 -> 152, 001 to 060 -> 001 to 067, the new sentence, 118 claims), docs/ird/pack-claims-audit.md (regenerated), docs/ird/README.md (the overview line and how to regenerate it). Left as they are: the history lines of CHANGELOG, HANDOFF and check_pack.py's "Removed or reworded (Build 6)" list (they describe what was true then); 22 and 25 everywhere (still right).
- The pack was built fresh (template the old Cafe_Nexus pack, output in a scratch folder) and check_pack.py passed: 152 tables, 45 rows (HAVE 15, PARTLY 17, GAP 7, N/A 6), history 22, TRUNCATE 25, 118 claims, 14 brackets (none touched). Not signed or sent.
- Fixed (owner's go-ahead, same branch): lib/db/src/schema/access.ts wrote the roles name index as sql`...'\s+'...`, and a JavaScript template drops a lone backslash, so a database made by the schema push (the demo, the tests) got regexp_replace(..., 's+', ...): "Boss" and "Bos" counted as the same name and extra spaces were not folded. Now '\\s+' in the template, the same index as migration 066 (production made roles with 066 and was right). New test in customRoles.test.ts on a database made by the schema push alone: the index holds '\s+'; Boss, Bos and Bo ss are three names; boss with a trailing space, BOSS with a leading space, bo  ss, Bo<tab>ss and BOS are refused (seen failing before the fix). schema-overview.md regenerated at 067: its only change is that index line. The pack rebuilt and checked again: PASS, same counts, no claim changed.
- Tests: irdOwnerChecks, ledgerHistory, rowHistory (23 passed); then with the index fix customRoles, build15Access and the three pack tests (45 passed); api, web and root typechecks clean. No full suite. No migration.

## 2026-12-21 (ww): Build 16: ingredients made from other ingredients need no supplier (branch ird-build-16, from main f39ecf8)
- Before: GET /ingredient-suppliers/unmapped left out only items with components, so a new item made here showed as "no supplier" until its recipe was written; items with a recipe appeared nowhere on Suppliers > Ingredients; the link dropdown offered them as if bought.
- Migration **068_made_in_house.sql** (not run on the server): inventory_items.made_in_house boolean NOT NULL DEFAULT false, and every item that is a parent in ingredient_components marked true. Idempotent; proof queries and the app grants reminder in its header. No new table (the pack still counts 152). lib/db/src/schema/inventory.ts has the column.
- PUT /inventory/:id/components: a recipe with components sets made_in_house in the same transaction as the components (the item update moved into it); removing every component leaves the mark.
- New PATCH /inventory/:id/made-in-house { value }: deptAllowed on "ingredients" and Change on that department's ingredients (c(...ING), the recipe route's access), in lib/access.ts and the access baseline (same refusals as PUT /inventory/:id/components; the matrix shows no diff for any existing route). Activity: "Marked <item> as made in-house" / "Marked <item> as bought from suppliers" (only when it changes). Unmarking an item with a recipe: 400 "<item> is made from other ingredients. Remove its recipe first, then mark it as bought."
- GET /ingredient-suppliers/unmapped leaves out made_in_house or has-a-recipe. GET /inventory adds madeInHouse and hasRecipe. /inventory/unlinked untouched.
- Suppliers > Ingredients: "No supplier linked" is a list with a "Made in-house" button per row (shown to whoever has Change on that ingredient's page); a new "Made in-house (N)" section: item, department, "made from: Milk 500 ml, Sugar 50 g", "has a recipe" (a role that cannot read the stock pages' recipes), or "no recipe yet" with "write its recipe" (opens /inventory?recipe=<id>, the item's Components dialog), and "Buy from a supplier instead" for an item without a recipe, where allowed. The link dropdown labels these items "(made in-house)". The banner, the tab count and the Inventory page's banner all read the same unmapped list, so they follow the new rule. The page now loads /inventory for everyone who opens it (GET /inventory already lists the suppliers area) and /inventory/components where allowed.
- Inventory > Ingredients: a "Made in-house" badge on the row; the edit form has a "Made in-house" checkbox (saved through the new route after the item; it cannot be unticked while the item has a recipe).
- access-deps.json regenerated: the Suppliers page suggests the stock pages (recipes) and the ingredients pages (the mark), as suggestions only.
- docs/ird/schema-overview.md regenerated at 068 from a scratch database on the local PostgreSQL 18.4 (drizzle push, then all 68 migrations, and 068 a second time): the only changes are the range "to 068" and the made_in_house row. The pack was built fresh and check_pack.py passed: 152 tables, overview at 068, newest migration 068; 45 rows (HAVE 15, PARTLY 17, GAP 7, N/A 6), history 22, TRUNCATE 25, 118 claims, 14 brackets (none touched). pack-claims.json and its audit say 001 to 068; docs/ird/README.md updated. Not signed or sent.
- Tests: new madeInHouse.test.ts (unmapped excludes marked and recipe items and includes the others; marking and unmarking with the activity lines; unmarking refused with a recipe; saving a recipe marks it and removing it keeps the mark; the department rules; bad input; 068 twice on a database in the 067 state). See the end of this entry for the suite runs.
- Decision (Claude's reading of the brief, recorded in CLAUDE.md): an item with a recipe always counts as made in-house, whatever the column says.
- Test runs: madeInHouse (7), accessMatrix (no diff), accessDeps (after ACCESS_DEPS_WRITE=1), accessActions, activityCoverage, purchaseBills, stockAreas passed; api, web and root typechecks clean; web build passed. Full API suite on PGlite: 143 files, 1386 passed, 7 skipped. pnpm test:pg on the local PostgreSQL 18 (madeInHouse added to its list): 479 passed, 1 failed, 5 skipped. The failure was customRoles' schema-push name test (added in vv, not run on PostgreSQL then): it builds a second database and ran past the 20 s default while 40 files ran at once (a time-out, not a wrong answer). It now has 120 s like the 068 test, and customRoles passed on its own on PostgreSQL and on PGlite (9 of 9). test:pg was not run again in full.

## 2026-12-21 (xx): Build 17, first part: who paid a cash voucher, Sulimha's paper invoices, the DRAFT sales upload file (branch ird-build-17, from main 2e6dbe9; not merged)
- Owner's brief 2026-12-21 and two follow-ups. Built: part 8 (Paid from), part 3 (paper invoices, go-live date), the DRAFT sales upload file and the certification lines. Waiting: parts 1, 2, the purchase side of 4, then 5 to 7 (IRD's purchase book notice PDF answered 404; docs/ird/source had no circular when looked for).
- Migration **069_paid_from_paper_invoices.sql** (not run on the server): purchase_bills kind and paid checks widened (a cash voucher paid from the drawer, online, sulimha or owner); accounts 2380 Due to owner and 2390 Due to Sulimha Durbar, both "(to confirm with the accountant)"; hotel_settings.sulimha_go_live_date; table sulimha_paper_invoices (void only, row history, TRUNCATE guard; app_role no_delete). Needs 044, 056, 057. Schema overview at 069: 153 tables, history 23, TRUNCATE 26 (docs, tests and check_pack updated).
- Part 8: CashVoucherForm "Paid from" (petty cash by default, saved exactly as before; LHC bank Nabil/HBL with an optional reference; Sulimha Durbar; the owner). Posting Cr 1100 / 1200 / 1210 / 2390 / 2380; only petty cash moves the drawer and is refused on a closed drawer day. Monthly list and Excel: a Paid from column, "Owed to Sulimha" and "Owed to the owner". Repaying them is not built.
- Part 3: Hotel > Accounts > Paper invoices: add (Add on hotel_books), list, void with a reason (admin, accountant; fixed). In Sulimha's Sales Book (paper lines, credit notes negative, a void at zero), never in the master bill. Sulimha's go-live date: admin only, on the locked list, empty by default; refused on or before an active paper invoice's date; audited.
- IRD upload file (circular ref 12, 2078/05/05; the owner's templates in docs/ird/source, committed here: ird-sales-book-template-DRAFT.xlsx "Nepali SB", ird-purchase-book-template-DRAFT.xlsx "Nepali PB", public copies, unverified until the owner compares the Taxpayer Portal download): GET /hotel/books/ird-upload/sales?year&month (View on hotel_books; baseline key added; activity line). One sheet "Nepali SB", rows 1, 2, 5, 6 and the merges as the template, row 3 the DRAFT note, row 4 Sulimha's PAN, name, fiscal year and period; data from row 7 in General format, BS dates yyyy.mm.dd text; one item's name and quantity, "विविध सामान" for more; a nil month is the headings only. File name ..._DRAFT.xlsx. Download card on the Paper invoices tab. The purchase file is not built (no Sulimha purchase entry yet). Mapping, gaps and the comparison with our Sales Book (Schedule 6, not changed): docs/ird/upload-templates.md.
- Sulimha's printed Sales Book ends with the taxpayer's certification and signature lines (reportExport certify).
- Pack: one new claim, "IRD upload files (DRAFT)": the templates are an unverified public copy until the owner's portal download is compared. Rebuilt in a scratch folder; check_pack PASS (153 tables, history 23, TRUNCATE 26, 119 claims, 14 brackets untouched). Not signed.
- Tests: paidFromPaper.test.ts (13) and irdUpload.test.ts (each template's sheet, title, rule, column count and party heading match its file name; our headings equal the sales template cell for cell) passed; api, web typechecks clean; web build passed. Full API suite on PGlite once (before the switch to the template layout): 1396 passed, 2 failed, 7 skipped; the two (d1Refunds month close at 20.2 s, guests3f QR sign-up) passed when run alone (38 of 38), so they failed only under the full run's load. pnpm test:pg once on the local PostgreSQL 18 (paidFromPaper added to its list): 40 files, 493 passed, 5 skipped.

## 2026-12-21 (yy): Build 17, the rest: Sulimha's purchases, Purchase Register, purchase upload file, VAT return and checklist (branch ird-build-17; not merged)
- Owner's reply of 2026-12-21: keep 2380/2390; row 4 filled; the total includes VAT; the sales upload's unit is "night" on room-night lines and "nos" on others where a quantity is filled; the templates' creator and last-modified fields cleared (commit 3f0631f; still in the history of e5b4085); owner-fill-in.md's check updated.
- Migration **070_sulimha_purchases_vat_return.sql** (not run on the server): hotel_settings.sulimha_vat_registered_on (2026-12-09); sulimha_purchase_bills (void only), sulimha_purchase_lines, sulimha_vat_filings, sulimha_vat_checklist (insert-only), each with row history and the TRUNCATE guard; app_role.sql lists them (24 protected tables). The owner's check after 070: history 27, truncate_guards 30 (23 and 26 after 069 only). Build 18 takes 071.
- Part 1: Hotel > Accounts > Purchases (lib/sulimhaPurchases.ts, routes/sulimhaPurchases.ts, web SulimhaPurchases.tsx): bills (local or import with its customs notice), lines by IRD's kinds with optional quantity and unit, debit notes (negative, within what is left), voids (negative line in the month done; debit notes first), 409 on the same supplier + bill number, claim month (next open month when filed: "claimed late, bill dated <month>"), "VAT books only, before ledger start"; nothing posts.
- Part 2: the Purchase Register (screen, PDF and Excel; /reports/export/sulimha-purchase-register: Print for PDF, Export for Excel on hotel_books) and the purchase book upload file (GET /hotel/books/ird-upload/purchases, "Nepali PB" cell for cell, DRAFT, headings only for a nil month). docs/ird/upload-templates.md says what the file cannot fill (not-claimable VAT, units only where typed, local and imported capital in one pair of columns).
- Part 4: Hotel > Accounts > VAT return (lib/reports/sulimhaVatReturn.ts, web SulimhaVatReturn.tsx; PDF and Excel via /reports/export/sulimha-vat-return): one BS month from the registration day, DRAFT banner while the go-live date is empty, summary through the LHC return's code (vatReturn.ts carryChain and returnSummary, extracted; the LHC VAT return and registers are proven byte-identical to main by vatReturn5f.test.ts and a fixture made on main), the check against both registers, filing (admin, accountant; in order, after the month, the full payable; posts nothing; the month becomes read-only), the checklist ticks. The Sales Book reads go through the filing's transaction (hotelSalesRegister and salesUploadLines take an optional executor; existing callers unchanged).
- Access: 7 new route keys (the admin and accountant only by default; the baseline merged with no diff for existing routes); hotel_books gains Export and Print; filing, the checklist and the registration day on the locked list; activity lines for every change.
- Part 6: scripts/demo/seed.ts enters two paper invoices and Sulimha's purchases (a VAT bill, a PAN bill, an import, a debit note, a void); export-samples.ts adds 14-purchase-register and 15-vat-return-2083-09 (PDF and Excel, watermarked). The demo samples were regenerated as a set on a local throwaway database (fictional data). A Devanagari description prints in the PDF as "Several items (see Excel)".
- Part 7: K7 TRUE (VAT books; posting later), F7 built, README rows 9 and 14/15, the pack's 3.2 paragraph and 2.7 gaps, samples 22 and 23, Appendix A purposes; schema-overview.md regenerated at 070 (157 tables); counts 27/30 in check_pack.py, build_pack.py, irdOwnerChecks, ledgerHistory, non-tax-tables.json, owner-fill-in.md and HANDOFF; db-role.md 24 protected tables.
- Decisions recorded in CLAUDE.md (Sulimha's VAT books). Open for the accountant: PAN bills' lines exempt or not claimable; not-claimable VAT in the total only.
- Tests: new sulimhaVat.test.ts (12: 070's checks and triggers, validation, bills, import, debit note, duplicate, void order, the return's boundaries, DRAFT banner, credit carried, filing rules, read-only filed month, claimed late, checklist, access, activity lines, the go-live and registration-day guards, the register and the upload file cell for cell, the exports); dbProtectionPg checks the app role on the new tables. Full API suite on PGlite once: 149 files, 1413 passed, 7 skipped, 2 failed (irdOwnerChecks: demo-setup.md's count line still said 23; ledgerBookLint: the return's check column was keyed "book"); both fixed (and 059's header count) and those files rerun: passed. The full suite was not run again. pnpm test:pg on the local PostgreSQL 18 with TEST_PG_APP=1 once: 42 files, 510 passed, 1 skipped. API and web typechecks clean; web build passed; the root typecheck fails in scripts/src/seed.ts (pg and bcryptjs types), the same on main, not touched.
- Pack built fresh in a scratch folder; check_pack.py PASS: 157 tables, 45 rows (HAVE 15, PARTLY 17, GAP 7, N/A 6), history 27, TRUNCATE 30, 125 claims, 14 brackets untouched. Not signed or sent. Nothing run on the server.

## 2026-12-21 (zz): Build 18: buying packs and a unit-mismatch check on purchases (branch ird-build-18, stacked on ird-build-17 8a27bcb; not merged)
- Migration **071_buying_packs.sql** (not run on the server; run after 069 and 070, after a backup and before deploy.sh): inventory_items.pack_name, pack_size (both or neither, size above 0); purchase_bill_items.pack_qty, pack_size, pack_name (all or none). No table added; counts stay 27/30.
- Ingredient form (Inventory): "Bought in <packet> of <4> <unit>", same access as editing the ingredient; the activity line says "buying pack none to packet of 4 pcs".
- Entry screens: the purchase bill (and the kitchen and drinks requests sent from it), the cash voucher (and its requests). An ingredient with a pack is entered as "Quantity (packets)" and "Rate per packet", with "Enter in pcs instead"; the live line reads "3 packets x 4 pcs = 12 pcs added to stock, Rs 37.50 per pcs". Sulimha's VAT-book purchases are not touched.
- Server (lib/purchasePacks.ts, lib/purchasePosting.ts checkBillLines in addBillLines, before anything is written): quantity must equal pack_qty x the ingredient's pack size (else 400); the unit-mismatch check compares the landed cost per unit with the cost per unit (else the last purchase's price per unit) and stops the line at PRICE_CHECK_FACTOR = 2 times or more, or half or less, unless the line carries priceConfirmed (400 with priceCheck lines; a role without See costs gets the message without the last cost). Requests are checked when sent and again at approval (the approver's confirmPrices). The confirmation is added to the activity line ("unusual price confirmed: ... (last cost Rs ...)").
- Shown: the pack on the bill view, the cash voucher print and its reprint list, the price history and the Stock Log reason; the approver's review dialog shows the pack and the price stop with its tick.
- Inventory > "Set up buying packs" (GET /inventory/pack-suggestions, stock view access): ingredients with no pack bought 3 or more times, ordered by how often a line's cost per unit was 2x or half of the line before (Claude's reading of "how often the check fired", worked out from the bills).
- Access: one new route key (baseline merged with no diff for existing routes); access-deps unchanged.
- Tests: new buyingPacks.test.ts (14: the constant and thresholds, conversion, refusal of a mismatched pack quantity and of a pack line on an item without a pack, the database checks, the ingredient form and its log line, a bill in packets, the check on and off with the activity line, no check without a last cost, unchanged behaviour without a pack, a void restoring 12 pcs, the cash voucher, a request checked when sent and at approval, the Set up list); added to the test:pg list. Existing tests that post very different prices now send priceConfirmed on those lines (purchaseBills, cashVoucher, debitNotes, supplierPayments, vatTds5a); the check stays on. vatReturn5f's Build 17 snapshot compare now ignores CRLF (a Windows checkout had written the fixture with CRLF; the stored file is LF).
- Runs: full API suite on PGlite once: 150 files, 1404 passed, 22 skipped, 10 failed in 4 files (debitNotes, supplierPayments, vatTds5a: bills at very different prices without the flag; vatReturn5f: the CRLF fixture); fixed and those 4 files rerun: passed. The full suite was not run again. pnpm test:pg on the local PostgreSQL 18 with TEST_PG_APP=1 once: 43 files, 523 passed, 1 skipped, 1 failed (guests3f, a 20 s timeout in its migration-019 test, not touched by this build); that file alone then passed 32/32. API and web typechecks clean; web build passed. Pack built fresh in a scratch folder: check_pack.py PASS (157 tables, history 27, TRUNCATE 30, 125 claims, 14 brackets untouched). Nothing run on the server.
- Schema overview regenerated at 071 (157 tables; the five new columns), README wording; 071 run twice and on a database in the 070 state without the columns on the local PostgreSQL 18 (proof queries: 5 columns, 2 checks, 0 packs).
- Open: the accountant or owner to confirm the readings above (the Set up list's count; no last-cost figure for roles without See costs).

## 2026-12-21 (zz2): The app role after a migration: re-run app_role.sql when it changed (branch ird-app-role-steps, from main dc166c0; not merged)
- Why (owner): sulimhadesk_app_grants() is stored in the database as db/roles/app_role.sql was when it last ran, so running only the function after Build 17 kept the old lists (production printed 19 protected tables instead of 24). The file must be re-run, without -v app_password.
- Docs: docs/ird/db-role.md "After every later migration" now says: re-run db/roles/app_role.sql when the file changed in this build, then the function; the count today is 24 (14 insert-only, 9 never deleted, row_history); a lower count means re-run the file. The same step in owner-fill-in.md (the app_role_on_production check and after section 8), demo-setup.md (after 060 and later migrations), HANDOFF.md and the app_role.sql header comment (a comment only; the function is unchanged, so no re-run is needed for this branch).
- Rule (CLAUDE.md, Production): every build's server steps list app_role.sql explicitly when it changed, with the expected protected-table count.
- Test: new appRoleList.test.ts (3, no database): every table docs/ird/schema-overview.md marks insert-only is in insert_only and every void-only, status-only or never-deleted table in no_delete (except row_history and LHC's five protected tables on ordinary rights on purpose: bill_print_logs, card_refunds, journal_entries, journal_lines, stay_events); no name in the file the overview lacks; the overview is at the newest migration; the count is 24 and db-role.md says so. Checked red by removing two tables from the file (restored, no diff).
- Not changed: the headers of migrations 062 to 071 (already run) still say to run only the function.
- Runs: appRoleList, irdOwnerChecks, ledgerHistory (16 passed); root tsc --build, API tsc and web typecheck clean. The full suite and test:pg were not run.
- No migration. Nothing run on the server.

## 2026-12-22 (a): UI pass 1: one popup behaviour, the popup check, UI rules (branch ui-pass-1, from main ebe80c8; not merged)
- Why (owner): popups such as Edit ingredient opened taller than the screen, so Save was out of reach; staff must be able to use every screen without being told how.
- The shared popup (components/ui/dialog.tsx), for all 84 popups at once: never taller or wider than the visible screen (dvh, also at 125% and 150% zoom; full width on a phone); the title (DialogHeader) sticks to the top and the buttons (DialogFooter) to the bottom, only the middle scrolls; a click outside after typing asks "Discard what you typed?" (Keep editing / Discard and close); Enter in a one-line field presses the footer's Save / Add button (never a red one or one that cancels, voids or closes); the close X is a 36 px target after the form, so the first field gets the cursor. New DialogSection for headings inside long forms. AlertDialog got the same limits. The 21 popups' own max-h / overflow classes were removed.
- Long forms with sections: Edit / Add ingredient (The ingredient, Stock, Buying, Cost; labels tied to their fields, units in the labels, "Warn below" hint), New booking (The stay, The guest, Price and notes; the disabled Save says why).
- Wording: "Update" / "Create" / "Add" / "Book" / "OK" / "Done" / "Yes" / "No" buttons named for what they do (Save ingredient, Add equipment, Save menu item, Add category, Save expense, Save user, Save comment, Save booking, Mark as closed there, Mark done, "No, put it back in stock" / "Yes, count it as waste"), with "Saving..." while saving. The ingredient name preview no longer doubles the K/D prefix ("K K Basmati rice"): it strips it as the server does.
- The popup check: artifacts/lhc-cafe/tests/ui/popup-fit.mjs (Playwright, not in any normal run; docs/ui-audit.md section 2). It presses the buttons of every page, tab and Hotel tab, and fails when a popup is taller or wider than the screen or its last button is off screen. Every request that would change data is blocked in the browser.
- Docs: docs/ui-audit.md (the rules, every popup with file and page, the check, results, the word list, what is left for pass 2); CLAUDE.md "UI rules".
- Layout and wording only: no API, permission, number or printed text changed.
- Note: the first version of the check pressed buttons that write, on the local demo copy (fictional data, never production): it added tables 403 to 406 and "1", opened tables and the drawer day, activated account 2270, ran the costing setup and took two cleaning requests. That is why it now blocks every write. The demo copy was not reset.

## 2026-12-22 (b): UI pass 2, area 1: Hotel (branch ui-pass-2)
- Owner's request: pass 2 of the UI brief (docs/ui-audit.md), area by area, Hotel first. Layout and wording only: no button does anything different, no API, permission, number or printed text changed. No migration.
- Browser boxes: all 55 confirm and prompt boxes in Hotel and Room Stays now use the shared popup (new components/ui/ask.tsx, askConfirm and askText, mounted once in App.tsx): a title, what will happen, a button named for the action, red and "This cannot be undone." for dangerous ones, a reason box whose button stays greyed until something is typed. Same answers to the code as before. 72 remain in the other areas.
- Touch: on a touch screen (coarse pointer) every button, field and select is at least 40 px high (index.css and the Button sizes); a mouse keeps the compact sizes. The Help "?" link is 40 px.
- Hotel's hint paragraphs and the booking, guest and request lines are 14 px; every greyed-out action button says why in one line (new components/ui/why.tsx); empty lists say what they are for and how to add the first one; "What is this page for?" (new components/ui/page-help.tsx) on Hotel > Accounts, Purchases and VAT return; Hotel > Settings has sub-headings and a label above every field; buttons renamed Save charge, Save note, Save stay, Save go-live date, Add link / Replace link.
- The page audit: artifacts/lhc-cafe/tests/ui/page-audit.mjs (Playwright, not in any normal run): a screenshot per page, sign-in and size, and counts of sideways scrolling, small text, small touch targets, unnamed buttons, wide tables and disabled buttons. Hotel, 336 screenshots each side (14 pages x 6 sign-ins x 4 sizes): touch targets under 40 px 611 places on 120 pages before, 0 after; body text under 14 px 1,423 on 179 pages before, 100 on 44 after (small headings); sideways scrolling, wide tables and unnamed buttons 0 before and after. The popup check on the Hotel pages: 24 popups, 0 failing.
- Files: artifacts/lhc-cafe/src/App.tsx, index.css, components/ui/{ask,why,page-help,button}.tsx, components/HelpLink.tsx, components/InvoiceFix.tsx, components/hotel/* (CalendarSync, CounterSales, Folio, GuestIdAsk, HotelRegisters, PlatformMoney, RoomService, SheetImport, SulimhaAccounts, SulimhaPaperInvoices, SulimhaPurchases, SulimhaVatReturn), pages/hotel.tsx, stays.tsx, stay-folio.tsx, tests/ui/page-audit.mjs; docs/ui-audit.md. No table touched.
- Demo copy only (fictional data, never production): two logins made for the audit's head chef and supervisor sign-ins (demo_headchef, demo_supervisor; random passwords, not kept).
- Tests: web typecheck, web build, the API tests that read the hotel web source (accessDeps, hotelNav, helpTopics, build15Access: 26 passed), the page audit and the popup check on Hotel. Not run: the full API suite, test:pg (no API change).
- Open: Café and stock next, then Accounts, VAT and Admin.

## 2026-12-22 (c): Build 19: stock from purchases needs approval; old bills may be only recorded (branch ird-build-19, from main 3f7d6b2; not merged)
- Why (owner): a staff member's purchase bill added to current stock at once, with no approval; a bill with an older date also added to current stock, though it may only be an old bill to record.
- Step 0, who could add stock through a purchase before this build (default roles; custom roles by their bundles): POST /purchase-bills (Purchases Add: the admin, the accountant, any custom role given it; no approval), POST /cash-vouchers (Purchases "Add a purchase without a bill": the admin, the accountant, custom roles given it; no approval), POST /purchase-bills/requests then /approve (roles with a department's stock and ingredients edit and no approve action, by default the head chef and the head barista; approved by "Approve purchase-bill requests": the admin, the accountant, the supervisor). Not stock-adding: opening bills (no lines), debit notes and voids (take stock out), Sulimha's purchases (no stock), POST /inventory/:id/purchase (closed, 410), bills are never edited; stock counts and stock adjustments are not purchases.
- Migration **072_purchase_adds_to_stock.sql** (not run on the server): purchase_bills.adds_to_stock boolean NOT NULL DEFAULT true; no data changed, no table added; app_role.sql unchanged (24 protected tables). Run twice and on a database in the 071 state with a bill, on the local PostgreSQL 18: proofs boolean|NO|true, 0, 1.
- Rule 1 (lib/purchaseRules.ts, routes/purchaseRequests.ts approvesLines and sendForApproval, routes/purchases.ts, routes/cashVouchers.ts): a bill or cash voucher that adds to stock is posted only by a role with "Approve purchase-bill requests" for every department on its lines; anyone else's becomes a request in the existing approval list (202 { sentForApproval, request }), one department per bill. Such a role sees and cancels its own requests (GET /purchase-bills/requests). No permission widened: staff are still refused.
- Rule 2 and 3: addsToStock in the body. Dated before today (Nepal day) it is required ("This bill is dated before today. Choose ..."); false dated today or later is refused. A request keeps it; one sent without it (before this build, or dated the day it was sent) adds to stock at approval.
- Rule 4 (lib/purchasePosting.ts, lib/debitNotes.ts, lib/cashVoucher.ts): recorded only = bill, lines, expense, payable or payment, VAT, registers, supplier ledger, ledger posting and price history as before; no stock, cost per unit, last purchase (set_last_purchase false, cost_after = cost_before, stock_after = stock_before) or Stock Log row; the pack check stays, the unusual-price check is skipped (also left out of Inventory > Set up buying packs); its void and its debit notes (and their void) move no stock; duplicate check and period lock unchanged.
- Rule 5 and 6 (web): components/StockChoice.tsx (the two choices, no default, Save greyed with the reason), on the purchase bill and the cash voucher forms; labels "Adds N items to stock" / "Recorded only, stock not changed" on the approval card and its review popup, the bill view, the Purchase bills list, the cash voucher list and the requester's own list; "old bill, recorded only" in the price history; components/RecordedOnlyList.tsx, the admin's "Old bills recorded without stock (last 30 days)" on Suppliers > Purchase bills (GET /purchase-bills/recorded-only, admin only, fixed in code). Activity lines end "; old bill recorded only, stock not changed".
- Access (rule 7): no new area or action. access-baseline.json regenerated: additions only, six admin-only route keys: GET /purchase-bills/recorded-only (this build) and DELETE /auth/roles/:id, GET /auth/access-list, GET /auth/roles, PATCH /auth/roles/:id, POST /auth/roles (Builds 14 and 15, never recorded in the file); no existing route changed for any role. access-deps unchanged.
- Tests: new build19StockApproval.test.ts (17: the choice rules, the column, a custom "Purchase clerk" role gets requests for a bill and a cash voucher and the approval adds the stock, a bill of both departments refused, the accountant and the admin add at once, staff refused, the backdated and today errors, record-only changes no stock, cost, last purchase or Stock Log but posts the payable, expense, VAT, price history and activity line, the pack check stays, debit note and its void and the bill's void move no stock, a record-only cash voucher, a head chef's request keeps the flag through approval, an old request without the flag adds to stock, the admin's list); checked red by making approvesLines always true (3 failed). Added to the test:pg list. 18 existing test files send addsToStock: true on their (backdated) bills, which is the old behaviour; activityRoutes VIA names sendForApproval for the requests route.
- Runs: full API suite on PGlite once: 152 files, 1430 passed, 22 skipped, 4 failed (activityCoverage: the requests route logs through sendForApproval, fixed with VIA; supplierPayments: my test edit had changed a function's parameters, fixed; customRoles and d1Refunds: time-outs under load). Those 4 files rerun alone: 34 passed. The full suite was not run again. pnpm test:pg on the local PostgreSQL 18 with TEST_PG_APP=1 once: 44 files, 541 passed, 1 skipped. API and web typechecks clean; web build passed (run a second time after a one-line layout fix of the choice box). On the local demo copy (fictional data; 072 run there): the bill form at 1366x768 and 390x844 shows the choice for a backdated date, Save greyed until a choice is made, "Record old bill" after choosing it, and the admin's list; every write was blocked. Schema overview regenerated at 072 (157 tables, the new column, no protection changed); pack built fresh in a scratch folder: check_pack.py PASS (157 tables, history 27, TRUNCATE 30, 125 claims, 14 brackets). Nothing run on the server.
- Open (Claude's readings, to confirm): a requests-only role (head chef, head barista) still sends an old bill to record as a request (posting directly would widen its permission); "N items" counts the bill's lines; the ledger still debits inventory 1400/1410 for a recorded-only bill as before, so the accountant should check that the stock count's adjustment for the same goods is not counted twice.

## 2026-12-22 (d): Build 19 merged; UI pass 2 rebased; area 2: Café and stock (branch ui-pass-2)
- ird-build-19 merged into main with --no-ff (575181a) and pushed. After the merge: API and web typechecks clean, web build passed. The full suite was not run again (owner's instruction). Migration 072 is still not run on the server.
- ui-pass-2 rebased on the new main: only docs/CHANGELOG.md conflicted (both added an entry; both kept, in date order). The bill screens (purchase-bill.tsx, StockChoice, RecordedOnlyList, CashVoucherForm, CashVouchersTab, PurchaseRequestsCard, suppliers.tsx) were identical to main after the rebase. On the rebased build: the popup check on every page at four sizes, 240 popups (60 different), 0 failing; the page audit's Hotel numbers unchanged from area 1.
- Area 2, Café and stock (docs/ui-audit.md 3c), layout and wording only, no API, permission, number or printed text changed, no migration: the 39 browser confirm and prompt boxes in POS, Orders, Order log, Tables, Menu, Inventory, the purchase bill, Suppliers, Cash drawer, Events and their components use the shared popup with buttons named for the action (same answers to the code); a reason line under every greyed-out button the audit found (Inventory's Add buttons say who to ask; a row's Edit and Delete show only to a role that can use them); the Order log's AD/BS switch has a name; "Go to the start page" and "Link suppliers" are 40 px; hints 14 px; empty lists say what they are for and which button adds the first one. Build 19's stock choice, its labels and its reason line are unchanged; voiding a cash voucher or debit note now says no stock moves for one only recorded (the cash voucher always said the stock comes back out).
- Files: artifacts/lhc-cafe/src/App.tsx, pages/{pos,orders,order-log,tables,menu,inventory,purchase-bill,suppliers,cash-drawer,events}.tsx, components/{CashVoucherForm,CashVouchersTab,CreditNoteDialog,DebitNotes,OperatingCosts,PurchaseRequestsCard,StockLedger,StockRequestsCard,SupplierPayables,SupplierGapsBanner}.tsx; docs/ui-audit.md, docs/HANDOFF.md. No table touched.
- Checks (local demo copy, fictional data, every write blocked): page audit on the 11 pages x 6 sign-ins x 4 sizes, before / after: buttons with no name 20 / 0, touch targets under 40 px 38 / 0, small body text 152 / 44 places, disabled buttons 292 / 52 (each with its reason); popup check on those pages 80 popups, 0 failing. Web typecheck and web build. Not run: the API suites (no API change).
- Open: Accounts, VAT and Admin next.

## 2026-12-22 (e): The accountant's answers, settings for them, the café under Sulimha's PAN (plan) (branch ird-accountant-answers, from main 575181a; not merged)
- Recorded (owner's word, 2026-12-22): migrations 069, 070, 071 and 072 are run on production and on the demo; Builds 17, 18 and 19 were tested by the owner and work well (CLAUDE.md Production, docs/HANDOFF.md, docs/ird/owner-fill-in.md section 8). 072's proof numbers were not given and are not recorded.
- The accountant's nine answers ("follow the recommendation, aligned with the government"; not legal advice, to be confirmed): docs/ird/accountant-answers.md, what each means and what the app does. 2380 and 2390 stay named "(to confirm with the accountant)" until the owner confirms. Answer 3: LHC's posting already puts VAT that cannot be claimed into the cost; Sulimha's "not claimable" lines are in the total only and post nothing yet (they must go to cost when Sulimha's books post). Answer 8: the ledger is not changed; analysis and a proposed fix in the doc, for review.
- Migration **074_accounting_choices.sql** (not run on the server): table accounting_choices (key, value, from_day, set_by, set_at, note), insert-only by use; seeds 6 rows (VAT retention 6 years, income tax 5, cash voucher limit from payables_settings.cv_cost_limit or 25000.00, VAT due day 25, 1 month after, non-claimable VAT to cost). app_role.sql unchanged (24 protected tables). Run twice on a scratch PostgreSQL 18.4 built from the code: the proofs give the 6 keys and 0 mismatches.
- Settings > Accountant's choices (components/AccountingChoices.tsx; GET /accounting-choices admin and accountant, PUT admin only, audited and in the activity log): each change is a new row from today, so a locked day or a filed VAT month keeps the value in force then. The cash voucher limit is read by day (lib/cashVoucher.ts cvSettings); Cash vouchers > limits writes a choice too. The VAT return due date (25th of the next BS month, clamped to the month's length) is on LHC's and now also Sulimha's VAT return (Mangsir 2083: 9 Jan 2027). Only "the cost of the purchase" is built for non-claimable VAT.
- Plan only: docs/ird/lhc-under-sulimha.md (the café moving under Sulimha Durbar's PAN and VAT): what must change, and the owner's open questions.
- Schema overview regenerated at 074 (158 tables; scripts/ird/schema_overview.py has the new table's purpose); README, pack claims and audit follow; pack rebuilt in the scratchpad, check_pack PASS.
- Tests: new accountingChoices.test.ts (7); cashVoucher.test.ts H2 updated (the limit now applies by day); accessMatrix baseline regenerated (2 admin-only keys added). Runs: accountingChoices, cashVoucher, accessMatrix, accessDeps, activityCoverage, sulimhaVat, pettyCashVoucher, vatReturn5f, appRoleList: pass; accountingChoices and cashVoucher also on real PostgreSQL 18 (23 passed); API and web typecheck clean. The full suite was not run.
- Open (Claude's readings, to confirm): "read-only after the lock" is met by dated rows (no row is ever changed); a filed month's due rule is the one in force on its filing day.
- Nothing run on the server.

## 2026-12-22 (f): Build 20: deleting used ingredients, hiding, bought without a bill, waste when received (branch ird-build-20, from main 575181a; not merged)
- Bug: Delete on an ingredient with history showed "Failed to delete. Something went wrong." DELETE /inventory/:id deleted straight away and the foreign-key error became a 500. It happened only on production because the migrations' CREATE TABLE IF NOT EXISTS ... REFERENCES never add the foreign keys on a database built by drizzle push first (the demo, scratch and test databases have about 12 of them; production about 140). So the check is in code (lib/usage.ts): 409 "Apple is used in 3 recipes, 14 purchases and 2 counts, so it can't be deleted. Hide it instead." with Hide ingredient in the popup; an unused ingredient is deleted with its supplier links and opening row in one transaction. app.ts maps Postgres 23503 to a plain 409 for every other route.
- Other deletes checked: menu items (event rewards, waste entries: 409), tables and rooms (hotel bookings, nights, blocks, status log, service requests, calendar feeds: deactivated, not deleted), costing resources (used by a profile: 409 naming it), received waste rows (400, void the bill instead); equipment, bundles, hotel rates and mappings fall to the global 409; users, menu categories, loyalty customers and Sulimha accounts were already guarded; waste, opening lines, staff comments and expense attachments are leaf rows; suppliers, staff and rooms have no DELETE route.
- Hide / Show again (inventory_items.archived_at, archived_by): the ingredients' Delete permission; POST /inventory/:id/hide and /show; hidden items leave GET /inventory (?hidden=1 lists them), the unmapped-supplier list, the count cycle and low-stock checks; purchases and counts refuse them; refused while a menu item on sale uses it in its recipe. Inventory > Hidden ingredients.
- Bought without a bill (inventory_items.bought_without_bill; PATCH /inventory/:id/source, Change on ingredients): "Where it comes from" on the ingredient form (suppliers, made in-house, bought without a bill) and the two buttons on Suppliers > Ingredients' unmapped list, a "Bought without a bill" card with "Buy from a supplier instead"; database check inventory_items_one_source.
- Waste when received (waste_mode, waste_percent, waste_per_piece; purchase_bill_items.waste_qty, pieces_counted; waste_logs.kind, purchase_bill_item_id, voided_at): lib/purchaseWaste.ts (API and web). The bill keeps the billed quantity and amount; stock gets the usable quantity at amount / usable (the weighted average as before), so the inventory value equals the amount and the ledger is unchanged; the Stock Log reason, the received waste row (kind 'received', no stock change, no 5100 posting, left out of the operating-cost waste cost and the waste totals, shown apart in the Waste Log, the monthly card and the P&L); void reverses the usable quantity and voids the row; a debit note returns quantity x usable / billed and says so; the price check compares the cost per usable unit; record-only old bills get no waste; requests carry the pieces counted and the approval works the waste out again. The live line on the bill, cash voucher and request forms; Save waits for Pieces counted.
- Repo sweep (part E): no lint is configured (no eslint config or script); both typechecks clean; the stray LIMITS line in CLAUDE.md is gone. Fixed: the payment route's 500 sent the database's error text (detail) to the till and logged with console.error; it now logs through the logger and says "The payment could not be finished. Check the bill in the Order log before trying again (it may already be paid) ...". Found, not changed: 12 routes answer 500 from a catch (email, payment, system health: real server failures); 9 console.error calls in alerts.ts, public.ts and system.ts; about 19 places in the web swallow a failed load with .catch(() => {}) (dashboard, orders, payroll, menu, order log: a failed side-load shows nothing instead of an error).
- Migration 073_ingredient_hide_waste.sql: not run on the server. Run twice on a scratch PostgreSQL 18.4 built by push and all migrations, and on a copy at 074 without the columns (with an ingredient and a waste row): the proofs gave 8 columns, 0|0|0|0, 3 checks, 0|0; the waste check first let a NULL percent through (a CHECK that is unknown passes), fixed with IS NOT NULL and tested. app_role.sql unchanged (24 protected tables).
- Schema overview regenerated at 073 (157 tables, 11 new columns, triggers unchanged); README and pack claims updated; pack rebuilt in a scratch folder: check_pack.py PASS.
- Tests: new build20IngredientWaste.test.ts (17), added to the test:pg list; access baseline (27 lines added) and access-deps regenerated (additions only); activityRoutes VIA for hide and show. Runs: API and web typechecks clean; web build passed; full API suite on PGlite once: 150 files passed, 3 skipped (1466 passed, 7 skipped); pnpm test:pg once on local PostgreSQL 18 (without TEST_PG_APP): 44 files passed, 1 skipped (554 passed, 5 skipped). The popup check was not run.
- Open (Claude's readings, to confirm): hiding is refused while a menu item on sale uses it; hidden items are refused on new purchases and counts; the received waste row's value is for information only; the waste setting applies to bills saved after it changes.

## 2026-12-22 (g): Answer 8 built (old bills recorded only debit 5150), accounting_choices protected, HANDOFF fixed (branch ird-accountant-answers, with main merged in; not merged)
- Build 20 merged to main (6c51912, --no-ff, pushed). After the merge: popup check on the demo copy (073 run there, API rebuilt from main): 94 popups (47 different) at 1366x768 and 390x844, 0 failing, every write blocked; both typechecks clean; pnpm test:pg once with TEST_PG_APP=1: 45 files, 558 passed, 1 skipped. The full PGlite suite was not run again.
- main merged into ird-accountant-answers; doc conflicts resolved (CHANGELOG and HANDOFF keep both builds; the test:pg list has accountingChoices and build20IngredientWaste).
- Answer 8 (owner, 2026-12-22: build the proposed fix): new accounting choice recorded_only_account ('5150' default, or 'inventory' for the old posting) in 074's key check and seed. lib/postingRules.ts: a recorded-only bill's inventory lines go to that account (narration "old bill recorded only (stock already counted): 5150"); a debit note on such a bill credits the same account. lib/glPosting.ts picks the value in force on the day the bill was entered (Claude's reading: such bills are always backdated; a locked day posts the same way when looked at again). Days already posted keep their entries. Settings > Accountant's choices has the dropdown.
- accounting_choices (074): insert-only for the app role (db/roles/app_role.sql insert_only: **25 protected tables**, re-run the file after 074), row history and the TRUNCATE guard; 074 now needs 056/057 and says so. Listed in docs/ird/non-tax-tables.json (settings, not a tax record), so the pack's 27 tables with history and 30 TRUNCATE guards stay; the owner checks' NOT IN lists name it (comment lines in 056, 057, 059, 070, demo-setup.md, owner-fill-in.md).
- HANDOFF: 054 to 068 and 069 to 072 under Applied (the owner's word, 2026-12-22; the duplicate 072/Build 17-19 lines removed); Not yet applied holds 073 and 074 only (plus the Build 3 server steps, whose state is not recorded); the two known issues moved to Known limits. CLAUDE.md: 054 to 068 recorded as run; 072 recorded as run without proofs (owner).
- Schema overview regenerated at 074 (158 tables) from a scratch PostgreSQL 18.4 (push, every migration, 074 twice, app_role.sql): the 7 keys, 0, 2 triggers, f|f|t, 25 protected tables, history|truncate 28|31 counting every table (27|30 without the non-tax tables), an unknown key refused. Pack rebuilt in the scratchpad: check_pack.py PASS.
- Tests: accountingChoices.test.ts (answer 8: a count gain then the recorded-only bill leaves 1400 holding the goods once and 5150 at zero; with "inventory" they were in 1400 twice and 5150 kept a gain; the debit note; 7 keys), build19StockApproval.test.ts (the real routes: 5150 by default, 1400 for a stock bill, a change applies to bills entered from its day), appRoleList (25). Runs: accountingChoices, build19StockApproval, appRoleList, irdOwnerChecks, ledgerHistory, rowHistory, glPosting3c, debitNotes, cashVoucher, purchaseBills, build20IngredientWaste, accessMatrix, activityCoverage: all passed; both typechecks clean; pnpm test:pg once with TEST_PG_APP=1: 46 files, 568 passed, 2 failed, 1 skipped. The 2: vatReturn5f (its LHC snapshot predates this branch's due-date text "(25 Magh 2083, 2027-02-08)" from answer 5; my miss in the first commit of this branch, which did not run it; the fixture's two due lines updated, nothing else) and madeInHouse (its activity-line read waited a fixed 50 ms and lost the race under load; it now waits up to 3 s for the expected line). Both files rerun on real PostgreSQL as the app role and on PGlite: 18 passed. test:pg was not run again in full.
- Migration 074 not run on the server.

## 2026-12-22 (h): 073 and 074 recorded as run (docs only, on main)
- The owner's word (2026-12-22): 073_ingredient_hide_waste.sql and 074_accounting_choices.sql are run on production and on the demo; app_role.sql re-run: 25 protected tables; the owner check 27|30; health ok. Recorded in CLAUDE.md (Production), docs/HANDOFF.md (moved to Applied; Not yet applied now holds only the Build 3 server steps, whose state is not recorded) and docs/ird/owner-fill-in.md section 8.
- ird-accountant-answers merged to main as c244e6e (--no-ff); after the merge both typechecks clean and the web build passed; the full suite was not re-run.
- No code changed; no tests run (docs only).

## 2026-12-22 (i): UI pass 2: main merged in; area 2 continued (Build 20's screens, 12 px text) (branch ui-pass-2)
- main (c244e6e: Builds 20 and the accountant's answers) merged into ui-pass-2 (merge commit 63ee336). Conflicts: inventory.tsx (the delete question keeps the shared popup with Build 20's wording "An ingredient with purchases, counts or recipes is not deleted: you are offered Hide instead."; Hidden ingredients sits before Add Ingredient, which keeps its reason line), purchase-bill.tsx (Build 20's missing-pieces message is the last step of the Save bill reason line), CHANGELOG (both kept). After the merge: popup check on the Café and stock pages, 84 popups (21 different), 0 failing.
- Area 2 continued (docs/ui-audit.md 3d): Build 20's screens checked (its two popups already follow the rules); the purchase line's note, "Pieces counted" and the line labels are 14 px; Save cash voucher has a reason line for every missing piece; 73 hint sentences in 21 files and the cash drawer's card labels and headings are 14 px; "What is this page for?" on New purchase bill and Inventory > Counts.
- Page audit, 11 pages x 6 sign-ins x 2 sizes: 12 px text 22 places to 0; all other counts unchanged (0, and 26 disabled buttons, each with its reason). Popup check after: 84 popups, 0 failing.
- Files: pages/inventory.tsx, suppliers.tsx, purchase-bill.tsx, pos.tsx, orders.tsx, order-log.tsx, tables.tsx, menu.tsx, cash-drawer.tsx, events.tsx; components/PurchaseLinePack.tsx, CashVoucherForm.tsx, CashVouchersTab.tsx, PurchaseRequestsCard.tsx, DebitNotes.tsx, SupplierPayables.tsx, StockLedger.tsx, OperatingCosts.tsx, CreditNoteDialog.tsx; docs/ui-audit.md, HANDOFF.md.
- No API, table or migration change. Web typecheck clean, web build passed; API tests not run (no API change).

## 2026-12-22 (j): Backup hardening: Windows line endings, the alert's answer, ALERT_TEST, Google rate limits (branch ird-backup-hardening, from main; not merged)
- Root cause (found by the owner): the app's .env on the E: drive has Windows line endings; backups.sh read RESEND_API_KEY, RESEND_FROM_EMAIL and ADMIN_ALERT_EMAIL with a trailing \r, so the alert's JSON was invalid (Resend HTTP 400 "Request body must be valid JSON"). The 14:00 run on 2026-12-21 failed on Google RATE_LIMIT_EXCEEDED and its alert never arrived.
- scripts/server/backups.sh: backups.env and APP_ENV read line by line, never sourced (\r, spaces, one pair of quotes and an unquoted comment removed; unknown settings named in the log); the alert's JSON escaped, the key in a header file, HTTP status and Resend's answer logged with keys and addresses hidden; a failed alert never hides the backup's FAILED line or exit 1; ALERT_TEST=1 sends one test email and exits without a backup; every rclone step tried 3 times (waits 60 s, 240 s; RCLONE_TRIES, RETRY_WAIT), --tpslimit 4 --transfers 2 --timeout 10m, 45 minutes a try; the alert says a rate limit in plain words with Google's last message; every run (cron, manual, Back up now) logged to LOG (default backups.log; the demo backups-demo.log, refused production's) with who and how it started, cron's lines not written twice; pg_dump's error line in the FAILED line. Steps, file names, stamp and demo guard unchanged.
- New scripts/server/test-backups.sh (fake sudo, pg_dump, pg_restore, rclone, curl): 38 checks, all passed in WSL Ubuntu on the dev PC; against main's old backups.sh 28 of 37 fail. test-backup-requests.sh: all passed (Git Bash).
- Docs: docs/ird/backup-now.md part 6 (the alert test, reading backups.log, a rate-limit failure, the LF rule), part 1 copies the new test; owner-fill-in.md section 5; CLAUDE.md.
- Not changed: backup-requests.sh still reads its three settings (BACKUP_REQUEST_DIR, BACKUPS_SH, NODE) by sourcing backups.env; a \r there would break the watcher too (outside this brief). No app code, no migration. Both typechecks run; the full suite not run.
- Nothing run on the server.

## 2026-12-22 (k): Merges; UI pass 3, area 3: Accounts, VAT and Admin (branch ui-pass-3)
- ird-backup-hardening merged to main as f708eb2 (--no-ff; both typechecks clean), then ui-pass-2 as 4cd9daa (--no-ff; one CHANGELOG conflict, both entries kept, (i) before (j)); after the merges both typechecks clean and the web build passed; pushed. HANDOFF: both marked merged.
- ui-pass-3 made from main 4cd9daa. docs/ui-audit.md 3e: 10 pages x 6 sign-ins x 4 sizes on the demo copy, every write blocked: body text under 14 px 412 places to 0; disabled buttons 24 to 20, each with its reason; 19 browser confirm and prompt boxes to 0; the popup check 136 popups, 0 failing.
- Files: pages/expenses.tsx, ledgers.tsx, receivables.tsx, chart-of-accounts.tsx, reports.tsx, settlements.tsx, data-export.tsx, account-conversion.tsx, users.tsx; components/BackupsCard.tsx, MonthClose.tsx, PageAccess.tsx, CustomRoles.tsx, TaxPayments.tsx, TaxesTab.tsx, PostDay.tsx, reports/*.tsx.
- No API, table or migration change. Web typecheck clean, web build passed; API tests not run (no API change).
- Open: People and school (Payroll, School: 12 browser boxes) next.

## 2026-12-22 (l): ui-pass-3 merged; UI pass 4, the last area: People and school (branch ui-pass-4)
- ui-pass-3 merged to main as c4c49f9 (--no-ff); after the merge the web typecheck clean and the web build passed; pushed (the first push timed out and was repeated). HANDOFF: marked merged.
- ui-pass-4 made from main c4c49f9. docs/ui-audit.md 3f: Payroll, Staff, School x 6 sign-ins x 4 sizes on the demo copy, every write blocked: 12 browser confirm and prompt boxes to 0; buttons with no name 16 to 0 (Staff's AD/BS switch); body text under 14 px 12 to 0; every greyed-out button with its reason; the popup check on every page at 911x512 and 390x844: 170 popups (72 different), 0 failing.
- Shared: components/ui/ask.tsx's reason line is 14 px and reads "Type your answer first." for a question label; tests/ui/popup-fit.mjs makes its results folder (it failed on pages with no popup).
- Files: pages/payroll.tsx, staff.tsx, school.tsx; components/school/Corrections.tsx, SchoolReports.tsx; components/ui/ask.tsx; tests/ui/popup-fit.mjs.
- No API, table or migration change. Web typecheck clean, web build passed; API tests not run (no API change).
- Open: the guests' QR page (pages/public-order.tsx) still has one browser alert; outside the four staff areas.

## 2026-12-22 (m): ui-pass-4 merged; UI pass 5: the QR page's last browser alert (branch ui-pass-5, merged)
- ui-pass-4 merged to main as 4ad11f7 (--no-ff); after the merge the web typecheck clean and the web build passed; pushed.
- pages/public-order.tsx: the old look's notify() showed alert(); it now sets a message shown on the page (a bottom panel, 18 px, one Close button from lib/qrStrings.ts, role alertdialog, the button focused). Same events, same words; the new look is unchanged. docs/ui-audit.md 3g.
- Checked at 390x844 on the demo copy with the request blocked. Web typecheck clean, web build passed; API tests not run (no API change). No table or migration change.

## 2026-12-22 (n): Dark mode, phase 1 (branch ui-dark-mode, not merged)
- A Theme switch in the top bar (Light, Dark, Automatic; Light by default; kept per browser, no server setting; no flash): components/ThemeMenu.tsx, App.tsx (next-themes ThemeProvider), index.html. The guests' QR page is always Light.
- A dark palette designed for dark (src/index.css): warm dark page and 4 surface steps, cream text, quiet borders, the amber primary re-tuned for contrast, Tailwind's colour scales re-made for dark, `solid-*` colours for white-text badges and bars. Light values unchanged. Prints stay light (screen-only rules; prints are their own documents).
- Files: index.css, App.tsx, index.html, ThemeMenu.tsx (new), hotel/Status.tsx, DemoBanner, UpdateNotice, MonthClose, PostDay, chart-of-accounts, hotel.tsx, MenuGapsBanner, loyalty, orders, pos, and 20 files that lost old `dark:` classes; tests/ui/page-audit.mjs and popup-fit.mjs (UI_THEME; the popup check skips the Theme menu). docs/ui-audit.md section 6.
- No API change, no table, no migration. Web and API typecheck clean, web build passed; light screenshots compared with main (only the new control differs); the top screens and their popups checked in dark. API tests not run (no API change).
- Open: the remaining pages in dark, the contrast script, inline colours outside prints (phase 2, same branch).

## 2026-12-22 (o): Dark mode, phase 2 (branch ui-dark-mode, not merged)
- Every page and popup checked in both themes for the 6 sign-ins at 1366x768 and 390x844 (504 screenshots per theme; 448 popups in each theme, 0 failing the fit check). Dark contrast failures 68 places on 20 screens, now 4 (one decorative drawing); light failures are listed and left (light stays as today; docs/ui-audit.md 6).
- Fixes: the sidebar's and Tables' small labels in dark; red text lighter in dark (.dark .text-destructive); the Tables QR box keeps paper colours; the login and dashboard logos get a quiet ring in dark; `paper` keeps the light muted text. All dark-only.
- New tests/ui/contrast.mjs, run by page-audit.mjs and popup-fit.mjs (lowContrast in their JSON, a count on the last line).
- Light against main, pixel by pixel, all 504 screenshots: only the Theme control, the build id, QR addresses, live figures and anti-aliasing noise differ. No flash, measured on a throttled load; the guests' QR page always light.
- Files: index.css, Sidebar.tsx, tables.tsx, dashboard.tsx, login.tsx, tests/ui/contrast.mjs (new), page-audit.mjs, popup-fit.mjs; docs/ui-audit.md 6, CLAUDE.md, HANDOFF.
- No API change, no table, no migration. Web and API typecheck clean, web build passed. API tests not run (no API change).
- Open: the light contrast failures need the owner's decision (a darker amber button and a darker grey would change light).

## 2026-12-22 (p): ui-dark-mode merged; light contrast (branch ui-light-contrast, not merged)
- ui-dark-mode merged to main as 55b3f87 (--no-ff); after the merge the web typecheck clean and the web build passed; pushed.
- Light contrast (docs/ui-audit.md 6, "Light contrast fixed"): espresso text on the unchanged amber (white was 2.2:1); amber used as text is the new --primary-text (35 85% 30%, 58 places now text-primary-text); grey text 45% to 38%; red 50% to 42%; Overstay red-600; amber-600 text to amber-700 in light (15 places); the staff calendar label at 90%.
- Light failures 3,204 places on 498 screens to 13 on 13 (none of them text). Dark unchanged (compared back to back with main), prints unchanged, the guests' QR page pixel-identical. Before and after screenshots of the five worst screens in docs/ui-shots/light-contrast.
- tests/ui/contrast.mjs skips fully faded elements (a hidden toast close button was counted).
- Files: index.css, 24 files for text-primary-text, 9 for amber-700, staff.tsx, contrast.mjs; docs.
- No API change, no table, no migration. Web typecheck clean, web build passed, the contrast check once in each theme. API tests not run.
- Open: the dark red toast's text (4.03:1).

## 2026-12-23 (q): ui-light-contrast merged; dark fixes (branch ui-dark-fixes)
- Checks on ui-light-contrast before the merge: popups light 448 and dark 446 (Close day absent on the new day, in both themes on a rerun), 0 failing fit, 0 low contrast; contrast light 12 places (pulsing icon, decoration), dark 4 (decoration).
- ui-light-contrast merged to main as 904810f (--no-ff); web typecheck clean, web build passed; pushed.
- Dark only (docs/ui-audit.md 6, "Dark fixes"): the red pop-up's message at full strength (4.03 to 4.61:1); its close icon light red, white on hover (it was a dark red); the POS empty-cart drawing at 60% (1.45 to 3.34:1).
- Light pixel-identical (CSS diff: only .dark rules added; screenshots against main). Dark contrast failures 4 to 0; light unchanged at 12.
- Files: components/ui/toast.tsx, pages/pos.tsx; docs; CLAUDE.md (dark on-colour rule).
- No API change, no table, no migration. Web typecheck clean, web build passed. API tests not run.

## 2026-12-23 (r): Build 21, late fee, interest and penalty on Sulimha's VAT filing (branch ird-build-21; migration 075, NOT run on the server)
- The owner's choice (option A, 2026-12-23): record now, post nothing. Today Sulimha's VAT filing posts nothing (VAT books only; Sulimha's ledger starts 1 Magh 2083), so "the VAT payable is posted exactly as now" means nothing is posted, and the late fee, interest and penalty post nothing either. They post with the VAT payment in the later posting build.
- **Migration 075_sulimha_vat_late_fees.sql:** sulimha_vat_filings gains late_fee, interest, penalty (numeric(14,2), nullable, default 0, never negative: sulimha_vat_filings_fees_chk), date_paid, payment_reference (up to 60), note (up to 300), paid_from_note ("Paid from (for the books later)", free text up to 120, not an account); sulimha_vat_filings_paid_chk amount_paid = payable + the three (NOT VALID: rows before 075 are checked by the proof query). Sulimha's chart gains S7300 VAT late fee, S7310 VAT interest, S7320 VAT penalty, each "(to confirm with the accountant)", expenses under S5999, not deductible; no posting rule uses them. No other table change; db/roles/app_role.sql unchanged (25 protected tables).
- **Filing (Hotel > Accounts > VAT return):** the due day (the accountant's choice: 25th of the next BS month) and "N days late" (the later of the filing day and the day paid) in plain words, with "Enter the late fee and interest exactly as the IRD portal shows them; this app does not calculate them."; Late fee, Interest, Penalty (Rs); the total VAT payable + those shown live; amount paid follows it until typed by hand and must equal it (the API refuses otherwise, naming the total); a negative amount, a non-paisa amount, a day paid in the future or inside the month are refused. Day paid, payment reference, Paid from (for the books later) and a note are optional.
- **Shown apart from the VAT:** the return's VAT figures, the sales and purchase books, the IRD upload files and the next month's credit never carry them; the filed month shows "Paid with the return (not VAT)", and the PDF/Excel export adds that section (with the days late, the day paid, the reference, the paid-from note and the note) only when the filing has them. The activity line adds ", VAT payable Rs .., late fee Rs .., interest Rs .. (N days late)" only when there are fees.
- **On time (all 0) is byte-identical:** a filing without any of the new fields gains no key; artifacts/api-server/src/__tests__/fixtures/sulimha-vat-on-time.json was written by the new test on unchanged code (commit 7300316) and holds the hashes of the return JSON of three months, the PDF and Excel exports of two months, both upload files and the stored rows; it still matches with 075 applied.
- **Corrections:** a filing still cannot be voided or corrected in the app (insert-only, no route; the owner kept it so). A wrong filing is put right with the accountant on IRD's portal, and what was corrected is written in the next month's filing note; a VAT figure that changes after filing already shows "Changed after filing" and goes into the next return. Voiding or correcting a filing is on the later-builds list with the posting build (CLAUDE.md).
- **Period lock:** a filed month stays read-only (a second filing 409, a paper invoice in it refused) and months are still filed in order after they end; nothing here is in a ledger day, so the ledger's day lock is not involved.
- Files: db/migrations/075_sulimha_vat_late_fees.sql; lib/db/src/schema/hotel.ts; api-server lib/reports/sulimhaVatReturn.ts (readLateFees, daysLate, feesTotal, LATE_NOTE), lib/reports/exportDocs.ts, routes/sulimhaPurchases.ts; lhc-cafe components/hotel/SulimhaVatReturn.tsx; tests sulimhaVat.test.ts (5 new tests, 075 run twice), dbProtectionPg.test.ts (the app role cannot UPDATE the new columns), fixtures/sulimha-vat-on-time.json; docs/ird/schema-overview.md (regenerated at 075: 158 tables), scripts/ird/schema_overview.py (the table's purpose), docs/ird/README.md, scripts/ird/build_pack.py (one claim), docs/ird/pack-claims.json and pack-claims-audit.md (126 claims, check PASS); CLAUDE.md, HANDOFF.
- Screens: Hotel > Accounts > VAT return checked on the demo in light and dark at 1366x768 and 390x844 (fees typed, nothing filed): no contrast failure, no sideways scroll; the late banner checked with the due day moved in the test browser.
- Open (accountant): S7300 to S7320 and that they are not deductible; which account "Paid from" will mean when Sulimha's VAT posting is built.

## 2026-12-23 (s): Printing on Android and speed, findings (branch fix-print-speed, pushed, not merged)
- Printing: every print path listed (hidden print iframe in lib/kot.ts and the POS/Orders buttons, window.open, blob URLs, Help's window.print; no rawbt or intent link before or after). lib/kot.ts unchanged since 2026-12-15; the bill and KOT buttons byte-identical between f708eb2 and main; the print document has its own styles, so the dark-mode script and CSS never reach it. The UI passes (4cd9daa, c4c49f9, 4ad11f7) turned about 15 "print it now?" confirm() boxes into askConfirm; the old confirm() already came after an awaited save, and the popup's Print button is a fresh click (user activation measured in Chromium). No offending commit; nothing changed for printing. The symptom matches the printer's print-service app being stopped on the device.
- Speed (docs/speed-audit.md, measured on the demo with 300 ms added per request): calls, depth and time to data for Orders, POS, Dashboard, Hotel, Inventory and Cash drawer; polling 24 calls a minute per device from the two 5-second notification polls (also while hidden), 36 on Orders; main JS 3,118 kB (850 kB gzip) against 3,015 kB at f708eb2 (UI work +4%); compression and ETags on, one API origin; slowest GETs /system/health 1.9 s and /system/server-stats 1.5 s (not SQL), so no index and no migration.
- Changed: artifacts/lhc-cafe/src/pages/inventory.tsx, the "Set up buying packs" card no longer fetches /inventory/pack-suggestions a second time when the ingredient list first arrives (Inventory 12 calls, depth 3, data 2.45 s -> 11 calls, depth 2, 2.18 s); it still reloads after an ingredient is saved.
- No API change, no table, no migration. Web and API typecheck clean, web build passed. API tests not run (no API change, as the brief says).
- Open (owner): the proposals ranked in docs/speed-audit.md 6 (pages loaded on first use, one call for both notification polls and whether to slow them while hidden, access from the last sign-in, the Dashboard speed test on a button, /hotel/today with payment states, Orders reload on signal). The device checks for printing listed in the report.

## 2026-12-23 (t): Speed, the owner's decisions (branch fix-speed-2, merged to main as 291a928; deployed on production and on the demo 2026-12-23, the owner's word; no migration)
- fix-print-speed merged to main as 4b2106f. On the new branch, the owner's yes to items 1, 2, 3, 4, 5 and 7 of docs/speed-audit.md section 6 (section 7 has the details and the before and after table).
- Web: pages load on first use (lib/lazyPage.tsx, 30 pages; one reload, then "This page could not be loaded" with Reload when a page file of an older build is gone). Excel and PDF load when an export runs (lib/exportLibs.ts). The last /auth/me answer of this sign-in is shown at once and replaced by the fresh one; a page whose access is gone closes at once; cleared on sign-out (contexts/auth.tsx, lhc_me). One poll for both chimes every 5 s, never slowed while hidden, with the two old calls against an older API (contexts/notifications.tsx). Orders reloads on the signal, every 30 s and on Refresh; the header says Live (pages/orders.tsx). The Dashboard speed test runs on "Test the connection" only (components/ConnectionSpeedCard.tsx). Hotel Today uses the payment states it now gets (pages/hotel.tsx).
- API (old answers unchanged, old routes kept): GET /live-signal { kots, tableRequests } and with ?orders=1 activeOrders, the SHA-1 of the exact list GET /orders?active=1 sends that viewer (routes/orders.ts buildOrderList; routes/tableRequests.ts pendingTableRequests; lib/access.ts and the access baseline: the same roles as /orders-signal). GET /hotel/today adds payStates (lib/hotelSettle.ts paymentStates, shared with /hotel/payment-states). /system/health keeps the Cloudinary usage 5 minutes.
- Measured (300 ms added per request, median of 3): on a repeat open every page is one round instead of 2 to 7, and first data comes 0.3 to 0.5 s sooner. Main JS 3,118 kB -> 453 kB (850 -> 143 kB gzip). Polling per device: Orders 36 -> 15 a minute, POS 25 -> 13, hidden 24 -> 12. A change on another device showed on Orders in 3 to 5 s.
- Tests: __tests__/liveSignal.test.ts (new, 8 tests); hotelSettle.test.ts (Today's payStates); the access baseline gains GET /live-signal; accessDeps.test.ts reads the lazy page imports in App.tsx (without it every lazy page lost its routes; src/lib/access-deps.json is unchanged). Both typechecks clean; the web build passes. Full API suite on PGlite (once): 1490 passed, 7 skipped, 1 failed (accessDeps, fixed as above and then passed when run alone). pnpm test:pg with TEST_PG_APP=1 on a local PostgreSQL 18: 46 files, 575 pass, 1 skipped. Popup check, 6 sign-ins: 456 popups, 0 failing, 0 low contrast, light and dark. Page audit (Owner, Orders, Dashboard, Hotel Today, Inventory, Order Log, Expenses, Suppliers, Ledgers): 0 sideways scroll, 0 unnamed buttons, 0 low contrast in both themes (the Orders "Live" icon no longer pulses: it measured 2.2:1 in light mid-fade); left as before: the Owner page's reminder rows and "open" links and two Dashboard links under 40 px on a touch screen, and 12 px notes on those two pages.
- Open: on a first open (nothing saved in the browser) the page still waits for /auth/me; the Dashboard's health and server-stats cards wait on pg_database_size() (722 ms on the Windows demo, not measured on the server).

## 2026-12-23 (u): Failed loads are shown, server failures logged (branch fix-failed-loads, pushed, not merged; no migration; merged with fix-small-items as 6ce4312, deployed on production and the demo 2026-12-25)
- From the Build 20 sweep's "found, not changed" list (2026-12-22 (f); docs/speed-audit.md has no such list, the brief's numbers match the sweep).
- Web, 19 loads that hid a failure (an empty list that looked like no data): components/ui/load-error.tsx shows "Could not load this list. Try again." (or "this report", "the months", "the counts" ...) with a Try again button. Payroll: months, employees, advances, TDS and SSF report, rules; School: courses, batches, students, the admit form's batches and courses; School reports' batches; Events claims; stock counts (StockLedger); Staff: members and records, and the shift editor (Save is held while the saved schedule did not load, so an empty form cannot overwrite it); Dashboard usage data (Try again added to its message); POS open tables, Order Log customers (only a network or server failure: a refusal stays an empty list, as before); Reports' account and customer lists. Left as they were on purpose: optional side-loads (VAT flags, banners, the video, prints, suppliers' stock list for a role without stock access).
- API, 12 routes answering 500 from a catch: lib/serverError.ts logs the cause through the logger with what was being done and answers one plain sentence (the database's text never reaches the screen); used in alerts (low-stock email), system health and 8 QR routes (table session, order, request, sign-in code send and check, sign-up, redemption, rewards list); the payment route and the Excel export already did this. The 9 console.error calls are gone (alerts.ts, public.ts, system.ts). Success answers unchanged.
- Tests: __tests__/failedLoads.test.ts (new, 23): (b) a real route with a failing database answers the plain sentence, logs the cause and leaks no database text, and every route's 500 logs first; (c) no console.error in the API; (a) each of the 19 web loads keeps its failure and the page shows LoadError. Red on main's public.ts and payroll.tsx (8 failures), green on the branch.
- Runs: the 15 test files of the routes changed (178 passed); both typechecks clean; full API suite on PGlite once: 153 files, 1514 passed, 7 skipped; pnpm test:pg once with TEST_PG_APP=1 on a local PostgreSQL 18: 46 files, 575 passed, 1 skipped; web build passed. Popup check, 6 sign-ins, light and dark: 456 popups each, 0 failing, 0 low contrast. Page audit (Owner, Payroll, School, Events, Staff, Dashboard, POS, Order Log, Reports, Inventory): 0 sideways scroll, 0 unnamed buttons, dark 0 low contrast; light 8 places, all the POS empty-cart drawing (as before; fix-small-items). The failure screen itself, with the API answering 500 on Payroll, School, Staff, Dashboard and Events at 1366 and 390 px in both themes: shown every time, 0 low contrast, Try again 40 px on touch; Try again reloads the list once the API answers.

## 2026-12-24 (v): Small items (branch fix-small-items, from fix-failed-loads; pushed, not merged; no migration; merged as 6ce4312, deployed on production and the demo 2026-12-25)
- Approval: GET /purchase-bills/requests gives each pending cash voucher request sameDay { count, savedTotal, withThis, limit, over }: the same seller's active vouchers already saved that day (Build 13b H2's seller key), the total with this one and the cash payment limit in force on its day (routes/purchaseRequests.ts). The Review popup says "Same seller, same day: 2 vouchers already saved for Rs 55,000.00; with this one Rs 56,000.00." and, above the limit, that approving is still allowed; the list row flags it. Old fields unchanged.
- Duplicate guard (owner, 2026-12-24, after the question: no guard read the server clock as a date; the till's check was the one that crossed the business day): POST /orders's "possible duplicate" needs the earlier KOT within 10 minutes AND on the same Nepal day (lib/orderLogFlags.ts recentSameDay), so 11:58 pm is not matched at 12:05 am.
- Cancel KOT reads the dishes' recipes before its transaction (routes/orders.ts): inside it, the read waited on its own transaction whenever one connection was free (PGlite always). The three tests' expandRecipeLines mocks (liveSignal, accessStage3, activityPages) are removed; liveSignal hangs on the old code (3 timeouts) and passes now.
- Light contrast and touch (docs/ui-audit.md, dark fixes: "light 12 places"): the Orders countdown icon no longer pulses (as the Live icon); the POS empty-cart drawing at 80% in light (2.59:1 at 60%, 1.33:1 before; dark keeps 60%); index.css's touch rule takes [data-tap], used on the Owner page's attention links and "open" links and the Dashboard's Cloudinary, Neon and Resend links (38 px and 16 px before).
- Tests: posDuplicateDay.test.ts (new, 4: 11:58 pm / 12:05 am, the same day, UTC midnight inside one Nepal day, the 10-minute edge); cashVoucher.test.ts H2 (the approver's sameDay, with and without other vouchers of that seller); liveSignal, accessStage3, activityPages without the mock.
- Runs: the 12 changed or related test files (114 passed); both typechecks clean; full API suite on PGlite once: 154 files, 1518 passed, 7 skipped (Cancel KOT no longer needs the mock); pnpm test:pg once with TEST_PG_APP=1 on a local PostgreSQL 18: 46 files, 575 passed, 1 skipped; web build passed. Popup check, 6 sign-ins, light and dark: 456 popups each, 0 failing, 0 low contrast. Page audit (Owner, Dashboard, POS, Orders, Payroll, School, Staff, Inventory; 192 pages over the sign-ins), both themes: 0 sideways scroll, 0 touch targets under 40 px, 0 unnamed buttons, 0 low contrast. The approval popup with a pending voucher above the limit at 1366 and 390 px in both themes: the line shown, 0 low contrast.
- Open: small body text 16 (the Owner and Dashboard 12 px notes, not in this brief). The QR reward redemption's writes are not in one transaction (seen in fix-failed-loads, not changed).

## 2026-12-24 (w): QR reward redemption in one transaction (branch fix-qr-redeem-transaction, from main 6ce4312; merged to main as fd062ca on 2026-12-24; deployed on production and the demo 2026-12-25; no migration)
- fix-small-items (with fix-failed-loads) and docs-changelog-fix merged to main as 6ce4312 (2026-12-24); entries (u) and (v) were written before the merge.
- POST /public/loyalty/redeem (routes/public.ts): after the session, level and sign-in checks, one transaction locks the member's row (SELECT ... FOR UPDATE), checks the points and "already redeemed" again on the locked row, locks the visit's open bill, then writes the note on the bill, the redemption row and, for the cycle-ending level, the points taken off and the new cycle. A second tap waits for the first and then gets the existing 400 ("You have already redeemed this reward in the current cycle." or "You need ... points ..."); a failure part-way rolls everything back and answers the existing 500 sentence. The (customer, level, cycle) unique key, where the database has it (schema.ts; the table predates the migrations, so production's copy is not checked), answers as "already redeemed". Response shapes and messages unchanged. No migration: the row lock does it.
- Tests: __tests__/qrRedeemTx.test.ts (new, 4): a failure at the redemption row and at the points (database triggers) leaves the note, the redemptions and the points as they were, and the retry then redeems once; 8 taps at once on level 1 and on the cycle-ending level redeem once (one note, one row, points taken once). Added to pnpm test:pg's list (real concurrency). On main's code: red on PGlite for the 2 failure tests, red on PostgreSQL 18 for all 4 (the taps got a 500 after the note was written: a half redemption). Green on the branch on both, also as sulimhadesk_app.
- Runs: the 6 QR and loyalty test files plus failedLoads (49 passed); both typechecks clean; full API suite on PGlite once: 155 files, 1522 passed, 7 skipped; pnpm test:pg once with TEST_PG_APP=1 on a local PostgreSQL 18: 47 files, 579 passed, 1 skipped; web build passed (no web change).
- Not changed: staff-side point changes (routes/loyalty.ts sets the total from a read, orders.ts's cancel gives a cycle's points back the same way) do not lock the member's row; earning on receipts is an atomic increment.

## 2026-12-24 (x): The cost of a made-in-house ingredient is calculated from its recipe (branch fix-made-cost, from main 01a9945; merged to main as 0823a60 on 2026-12-25; deployed on production and the demo 2026-12-25; no migration)
- docs-qr-redeem-merged merged to main as 01a9945 (fix-qr-redeem-transaction is merged as fd062ca, not yet deployed).
- Rule (owner, 2026-12-24; CLAUDE.md, Made in-house ingredients): an ingredient with a recipe (ingredient_components) costs the sum of (part's cost per unit x quantity) / batch yield, through nested made parts with expandUsage's loop and depth guards (a loop or more than 6 levels falls back to the stored cost). A part with no cost at any level gives null, costIncomplete and the first such part's name. Computed on read (lib/ingredientUsage.ts madeCostOf, ingredientCosts, ingredientCost); cost_per_unit in the database is never changed and there is no migration.
- Before / after:
  - Inventory list, edit popup, export (cost, inventory value, 30-day usage cost), stock summary, the posting review's stock check, draft opening balances: the typed cost_per_unit -> the calculated cost. The list row says "Cost: Rs. X/unit, from its recipe" or "Cost incomplete: missing cost for X"; the popup's cost is read-only with "Calculated from its recipe".
  - PATCH /inventory/:id: a typed cost was saved -> refused (400, "This ingredient is made in-house from its recipe, so its cost per unit is calculated ..."); the value the screen loaded (stored or calculated) is ignored, so an older screen still saves.
  - Hand stock changes (Adjust, direct edit), approved stock requests and counts: the Stock Log row (and the count) stored the typed cost -> the calculated cost at that moment; incomplete stores none, as a missing cost always did, and the answer (costNote, the count message) names the missing part.
  - Purchase lines (bill, cash voucher, request, approval; lib/purchasePosting.ts checkBillLines): accepted for an ingredient with a recipe -> refused: "Line N, <name>: This ingredient is made in-house from its parts. Buy its parts, or remove its recipe if you buy it ready-made."
  - Waste posting (5100, lib/glPosting.ts): valued at the typed cost -> the calculated cost from now on; a posted day keeps its entry (re-posting is refused as before).
  - hideCosts strips costIncomplete and missingCostPart too. menuItemCosting and the cost saved on an order item: unchanged.
- Files: api-server lib/ingredientUsage.ts, lib/glPosting.ts, lib/openingBalances.ts, lib/purchasePosting.ts, lib/stockLedger.ts, middlewares/hideCosts.ts, routes/inventory.ts, routes/stockCounts.ts, scripts/test-pg.mjs; lhc-cafe pages/inventory.tsx, components/StockRequestsCard.tsx. Tables read only; none changed.
- Tests: __tests__/madeCost.test.ts (new, 9; also in pnpm test:pg): a sauce of two parts is the sum (stored 99 left as it is); a part's price change moves it; a nested made ingredient; a missing part gives costIncomplete with its name; the loop guard; the list, the export's 30-day usage cost and inventory value, and the stock summary agree; a typed cost refused, the loaded value accepted; Adjust, direct edit and count store the calculated cost (none when incomplete, with the note); bill and cash voucher lines refused; the waste of a posted day is unchanged after a price change and not re-posted. Not shown red on main (the test imports the new function).
- Runs: the 54 related test files (651 passed, 1 load timeout in d1Refunds, which passed alone); both typechecks clean; full API suite on PGlite once: 156 files, 1531 passed, 7 skipped; pnpm test:pg once with TEST_PG_APP=1 on a local PostgreSQL 18: 48 files, 588 passed, 1 skipped; web build passed. Popup check, 6 sign-ins, light and dark: 456 popups each, 0 failing, 0 low contrast. Page audit (Inventory, Suppliers, Owner, Dashboard; 96 pages over the sign-ins), both themes: 0 sideways scroll, 0 touch targets under 40 px, 0 unnamed buttons, 0 low contrast; small body text 16, all the Owner and Dashboard 12 px notes (as before). The edit popup and list row on the demo (a complete and an incomplete sauce) at 1366 and 390 px in both themes: read-only, the note and the missing part shown.
- Not changed: opcosting already valued waste through the parts; the stock summary route has no hideCosts (its costPerUnit was already visible to every role that opens it).

## 2026-12-25 (y): Staff-side loyalty point changes lock the member's row (branch fix-loyalty-lock, from main 0823a60; merged to main as a01f865 on 2026-12-25; deployed on production and the demo 2026-12-25; no migration)
- fix-made-cost merged to main as 0823a60 (2026-12-25; not yet deployed).
- POST /loyalty/customers/:id/points (routes/loyalty.ts): before, it read the points, then wrote read + change and the log line as separate statements, so two changes at once lost one and a failure at the log line left the points changed without a log. Now one transaction locks the member's row (SELECT ... FOR UPDATE), runs the same checks on it ("Customer not found", "That would leave N points."), updates the points and writes the log line. Response (the updated member) and messages unchanged.
- PATCH /orders/:id/cancel (routes/orders.ts), the points a cycle-ending redemption gives back: before, read the member, wrote read + points back and the cycle back one, then deleted the order's redemptions, all separately. Now one transaction locks the member's row first (the QR redeem's order of locks, so the two cannot deadlock), then the order's redemptions read again, gives the points back, steps the cycle back and deletes the redemptions: a change made at the same time still counts, a second cancel finds nothing to give back, and a failure part-way gives nothing back and deletes nothing. The rest of the cancel (correction, stock put back, refunds) is not in this transaction, as before.
- Tests: __tests__/loyaltyLock.test.ts (new, 7; added to pnpm test:pg's list): 15 manual changes at once (10 x +10, 5 x -4 on 100) end at 180 with 15 log lines; two -60 on 100: one passes, the other gets "That would leave -20 points."; the response unchanged and the 404; a failure at the log line leaves the points; a cancel and 3 manual +10 at once end at 1050 with the cycle back to 1; two cancels at once give back once; a failure at the redemptions' delete gives nothing back and keeps them, and the retry gives back once. On main's code: PGlite red on the 2 failure tests (one connection, so the timing tests pass there); PostgreSQL 18 red on 5 (the double cancel passed on the old code too). Green on the branch on both.
- Runs: the 18 test files that cancel orders or change points (253 passed); both typechecks clean; full API suite on PGlite once: 157 files, 1538 passed, 7 skipped; pnpm test:pg once with TEST_PG_APP=1 on a local PostgreSQL 18: 49 files, 595 passed, 1 skipped; web build passed (no web change).
- Not changed: two cancels of the same order at once can still both put the stock back and write two corrections (the "already cancelled" check is read before any write); earning on receipts stays an atomic increment.

## 2026-12-25 (z): Correcting saved purchase bills and cash vouchers, Add missing items, fixing a pending request (branch bill-corrections, from main 122f9ec; merged to main as 33e1233 on 2026-12-25; migration 076_purchase_bill_corrections.sql run on production and the demo, deployed on both 2026-12-25)
- fix-loyalty-lock merged to main as a01f865 and docs-not-deployed as 122f9ec (2026-12-25; neither deployed). Entry (y), HANDOFF and CLAUDE.md now say so.
- Before (investigated first): no route edited a saved purchase bill or cash voucher, for anyone; a wrong one was voided (admin and accountant, with a reason; refused with payments allocated, an active debit note, a closed drawer day or a locked day) and entered again. A request could only be approved, rejected or cancelled. Nothing checked a filed VAT month on purchases.
- After (owner's brief and answers, 2026-12-25; CLAUDE.md, Purchases and expenses):
  - Correct bill / Correct voucher on the bill (Suppliers > Purchase bills, and Open on Purchases without a bill): the page action "Correct purchase bills" (purchases bill_correct, sensitive; no built-in role, so the admin only). Items, quantities, prices, supplier and date; a required reason; the payment and the stock choice stay as saved. Same row and number. Old lines reversed as a void does (stock back, cost per unit and last purchase back when untouched, expense rows, price history and received waste voided) and kept with replaced_by; the new lines added as a new bill's are; the history row written; all one transaction. Refused while payments are allocated or a debit note is active, for a supplier and number already entered, and when the old or the new day is locked or its VAT month filed (the plain message offers a debit note dated today, for a voucher a stock adjustment and a journal voucher, or Add missing items). A posted day that is still open is fine: the next posting reverses and reposts it. A drawer-paid increase is checked against the drawer before the transaction.
  - History on the bill: every correction (reason, who, when, before and after) and every addition, with links; "Items added later to PJ-x" on an addition.
  - Add missing items (Add on Purchases): the same supplier bill number as its own row (parent_bill_id; a voucher the next CV number), the paper total must equal the bill with its additions and these items; dated the bill's day while it is open and not filed, else today with "its VAT goes to the return for <month>" (accountant's answer (b)); a filed return's VAT is not changed. findDuplicate and purchase_bills_no_duplicate_idx leave additions out, so a second bill with the same PAN and number is still refused; voiding a bill with an active addition is refused ("Void that addition first"). Adding to stock without "Approve purchase-bill requests" sends it for approval (Build 19); the approval adds it to the bill.
  - Edit on a request waiting for approval (My bills sent for approval, and Edit bill in the approver's Review): PATCH /purchase-bills/requests/:id, the sender (its own departments) or an approver of the department, same checks as sending, audit_log "purchase bill request fixed" (old and new) and an activity line; refused once decided (409).
  - Every read of a bill's lines (payables, GL posting, debit notes, cash voucher lists, drilldown, the pack mismatch report) leaves replaced lines out; usage.ts and the price-history join are unchanged on purpose.
- docs/ird/accountant-answers.md: the answers of 2026-12-24, (a) and (b), with what the app does.
- Migration 076 (insert-only history table with row history and the TRUNCATE guard; needs 056/057): purchase_bills.parent_bill_id, purchase_bill_items.replaced_by, the duplicate index rebuilt without additions, purchase_bills_parent_idx, purchase_bill_corrections. db/roles/app_role.sql: insert_only + purchase_bill_corrections, 26 protected tables. A tax record, so the pack counts 28 tables with history and 31 TRUNCATE guards (owner-fill-in.md section 8, 059's header, demo-setup.md, db-role.md, pack-claims.json, ledgerHistory, irdOwnerChecks, appRoleList, build_pack.py, check_pack.py). Schema overview regenerated at 076 (159 tables) from a scratch PostgreSQL 18.4 (push, every migration, 076 twice, app_role.sql: 26 protected tables, 28|31, the app role refused an UPDATE on the new table); pack rebuilt in the scratchpad: check_pack.py PASS.
- Files: lib/db schema/purchases.ts; api-server lib/billCorrections.ts (new), lib/purchasePosting.ts, lib/cashVoucher.ts, lib/access.ts, lib/debitNotes.ts, lib/glPosting.ts, lib/payables.ts, lib/reports/drilldown.ts, routes/purchases.ts, routes/purchaseRequests.ts, routes/cashVouchers.ts, routes/inventory.ts, scripts/test-pg.mjs, the access baseline (3 new routes only); lhc-cafe components/BillCorrections.tsx (new), CashVoucherForm.tsx, CashVouchersTab.tsx, PageAccess.tsx, PurchaseRequestsCard.tsx, pages/purchase-bill.tsx, pages/suppliers.tsx.
- Tests: __tests__/billCorrections.test.ts (new, 19; also in pnpm test:pg).
- The bill popup on Suppliers: its footer wraps (Correct bill and Add missing items on their own row), a cash voucher shows no empty "PAN" and no Return items (a voucher has no supplier bill to return; its help line names a stock adjustment and a journal voucher instead).
- Runs: the changed files' tests (accessMatrix and build15Access first failed on the 3 new routes and the web SENSITIVE list; fixed: baseline regenerated, only those 3 routes added; then accessMatrix, build15Access, accessDeps 17 passed); billCorrections 19 passed; both typechecks clean; web build and API build passed; full suite on PGlite 158 files passed (3 skipped), 1557 tests passed (7 skipped); pnpm test:pg (TEST_PG_APP=1, local PostgreSQL 18.4) 50 files, 614 passed (1 skipped), not at the same time. Popup check in light and dark (admin 149, accountant 57, reception 80 popups): 0 failing, 0 low contrast; again for admin in both themes after the footer fix: 149, 0, 0. Page audit (admin, 4 screen sizes, both themes) on the bill popup (a corrected bill with an addition, the addition, a cash voucher), Correct, Add missing items for a bill and a voucher, and the cash vouchers tab: 0 sideways, 0 small text, 0 small targets, 0 unnamed buttons, 0 low contrast; the disabled Save buttons show why. The local demo was rebuilt on another local PostgreSQL cluster (the old one's files had been removed from the temp folder), seeded, and given one corrected bill with an addition, a second bill and a cash voucher.
- Added before the merge (owner, 2026-12-25): a payment allocated to the bill refuses a correction with "Payments are allocated to this bill. Void those payments first, then correct it." and nothing changes (stock, cost, the bill and its lines, price history, expenses, history, the allocation, journal entries and lines); Add missing items on that bill still works and leaves the paid bill and its allocation as they were (an addition is its own row with its own amount owed). billCorrections 20 passed; both typechecks clean. The owner confirmed both readings (pack lines in the ingredient's own unit; an approved addition dated by the bill's day).

## 2026-12-25 (aa): Production and the demo run main at 33e1233 (docs only, branch docs-deployed-33e1233)
- The owner's word, recorded 2026-12-25: production and the demo run main at 33e1233. Migration 076_purchase_bill_corrections.sql run on both; db/roles/app_role.sql re-run (26 protected tables); the owner check (docs/ird/owner-fill-in.md section 8) answered 28|31 on production and on the demo, and the demo's health shows "demo":true (confirmed by the owner, 2026-12-25).
- Deployed on both: fix-failed-loads and fix-small-items (6ce4312), fix-qr-redeem-transaction (fd062ca), fix-made-cost (0823a60), fix-loyalty-lock (a01f865), bill-corrections (33e1233).
- Files: CLAUDE.md (Production), docs/HANDOFF.md (076 marked run; the deployed items), docs/CHANGELOG.md (entries u to z marked deployed). No code, no migration, no tests run.

## 2026-12-25 (ab): Ask admin, stage 1 (branch help-tickets, from main ce90c30; pushed, not merged; migration 077_help_tickets.sql, not yet run on the server)
- Ask admin (owner's brief 2026-12-25, no AI): a button in the top bar of every page (and "Ask admin for access" on "No access to this page") opens the shared popup "Ask the admin": What are you trying to do?, the page it is asked from, and the words "Do not write customers' or guests' names, phone numbers, room numbers or bill amounts." Send question (Sending..., greyed with "Write a few words first." until there are 5 letters). Every login but the IRD officer, reception and housekeeping included.
- Questions to the admin (/tickets, lazy-loaded; in the menu under System): My questions for everyone (opening it marks answers seen); All questions for the grid area "Help requests" (tickets; View sees the board, Change answers and closes; no built-in role, so the admin), with Waiting / Answered / Closed / All (with counts), a role filter and a search; Send answer / Change answer, Close question (asked first), the history (asked, answered, answer changed with the old answer, closed). The answer box says an answer does not change access and links the admin to Users > Page access. The Dashboard shows "Questions to the admin: N questions are waiting" to whoever sees the board.
- Notifications: the existing provider (contexts/notifications.tsx) also polls GET /help-tickets/signal every 30 s for every login but the IRD officer: a message "New question for the admin" for the board's holders and "The admin answered your question" for the asker; a dot on Ask admin while an answer is unread. No chime. The counts live in lib/ticketSignal.ts so the Dashboard card does not import the till's poll (access-deps.json unchanged).
- API (routes/helpTickets.ts, lib/helpTickets.ts): POST /help-tickets, GET /help-tickets/mine, POST /help-tickets/seen, GET /help-tickets/signal (signedIn); GET /help-tickets, POST /help-tickets/:id/answer, POST /help-tickets/:id/close (Help requests). Questions 5 to 1000 letters, answers up to 2000; text that looks like a phone number is refused; at most 20 open questions a person; a closed question is not answered again (409). Each change and its event row in one transaction; activity lines ("Asked the admin (Suppliers): ...", "Answered desk's question: ..."); POST /help-tickets/seen is in NO_LOG. middlewares/auth.ts lets reception and housekeeping reach /api/help-tickets (nothing else changes for them).
- Migration 077 (needs 056/057): help_tickets (status check, text check; never deleted by the app role) and help_ticket_events (insert-only for the app role), both with row history and the TRUNCATE guard. db/roles/app_role.sql: 28 protected tables. Not tax records: docs/ird/non-tax-tables.json lists both, so every owner check query (owner-fill-in.md section 8, demo-setup.md, the headers of 056, 057, 059, 070) leaves them out and still answers 28|31. Schema overview regenerated at 077 (161 tables) from a scratch PostgreSQL 18.4 (push, every migration, 077 twice, app_role.sql: 28 protected tables, 28|31, the app role refused UPDATE and DELETE on help_ticket_events and DELETE on help_tickets); pack rebuilt in the scratchpad (161 tables, 6 non-tax tables): check_pack.py PASS.
- Files: lib/db schema/help-tickets.ts (new), schema/index.ts; api-server routes/helpTickets.ts, lib/helpTickets.ts (new), lib/access.ts (area tickets, 7 routes), lib/activity.ts, lib/activityRoutes.ts, middlewares/auth.ts, routes/index.ts, scripts/test-pg.mjs, the access baseline (the 7 routes only); lhc-cafe components/AskAdmin.tsx, components/TicketsCard.tsx, lib/ticketSignal.ts, pages/tickets.tsx (new), App.tsx, components/layout/Sidebar.tsx, contexts/notifications.tsx, lib/access.ts, pages/dashboard.tsx; db/roles/app_role.sql, docs/ird (non-tax-tables.json, owner-fill-in.md, db-role.md, demo-setup.md, schema-overview.md, pack-claims), scripts/ird (build_pack.py, schema_overview.py), appRoleList.test.ts (28).
- Tests: __tests__/helpTickets.test.ts (new, 12; also in pnpm test:pg).
- Runs: helpTickets 12 passed; the 19 related API test files (access, activity, app role, owner checks, routes, Help) 194 passed; both typechecks clean; API and web builds passed (the Questions page is its own lazy chunk); full API suite on PGlite once: 159 files passed (3 skipped), 1570 tests passed (7 skipped); pnpm test:pg once with TEST_PG_APP=1 on a local PostgreSQL 18.4: 51 files, 627 passed (1 skipped), not at the same time. A scratch database built by drizzle push plus every migration and 077 twice: 161 tables, the owner check 28|31, app_role.sql 28 protected tables; check_pack PASS. Page audit (admin, accountant, reception; 4 screen sizes; light and dark) on the Questions page (both tabs), the Dashboard and No access (POS for the accountant and reception): first 2 links under 40 px on a touch screen (the page a question came from, Users > Page access), fixed with data-tap; then 0 small targets, 0 sideways, 0 unnamed buttons, 0 low contrast; the disabled Send answer shows why; the small text listed is on older cards (profit, System health, the hotel sync banner). Popup check in light and dark: admin 231 popups (111 different, Ask admin on every page), accountant 155 (70), reception 80 (40): 0 failing, 0 low contrast. The local demo has 077 applied and two questions (one answered).

## 2026-12-25 (ac): Help task guides, the pilot (branch help-guides, from help-tickets 5202005; pushed, not merged; no migration)
- Owner's brief 2026-12-25 (job 2): replace the long Help documents for staff with plain task guides with search, no AI; pilot 3 guides first.
- Guides are data files, one per task: docs/guides/pos-take-order.md (Take an order at the POS), purchase-supplier-bill.md (Record a supplier bill), hotel-new-booking.md (Make a hotel booking). Header between --- lines: id, title, area, page, for, permissions (real access keys, all needed: pos:edit, purchases:edit, hotel_desk:edit), needs (the grid's label in words), keywords, synonyms (Nepali too), related. Body: numbered Steps with the exact button and field names in bold, What can go wrong.
- Web: lib/guideSearch.ts (parse and search, pure: a query word scores 3 in the title, keywords or synonyms and 1 in the steps, a prefix of 3 letters or more matches, a guide under a third of the best score is left out); lib/guides.ts (bundles docs/guides/*.md into the Help page's chunk). pages/help.tsx: Task guides (the search box "What are you trying to do?", the list by area, each guide "You can do this" or "Needs permission: ..." with Ask admin) and the guide view (permission, Open the page, the steps, Related guides, "Did this help?": Yes thanks, No opens Ask admin filled with the guide's name; the IRD officer, who cannot ask, is told to ask whoever gave the login). Technical documents (?docs=1 and every ?topic= link) is the old manual, moved unchanged to components/help/TechnicalDocs.tsx and loaded only when opened; the Markdown renderer is components/help/Markdown.tsx. lib/helpTopics.ts holds the topic titles and the "?" links (HelpLink), so pages with a "?" link no longer carry the manual's text.
- "You can do this" = the guide's page opens for the login and it holds every permission key (useAccess). Claude's reading, to confirm: the head chef and head barista, who send supplier bills for approval, see "Needs permission" on Record a supplier bill (its key is purchases:edit), although the guide says they can send a bill for approval.
- CLAUDE.md UI rules: changing a screen means updating its guide in the same change.
- Tests: __tests__/helpGuides.test.ts (new, 7): the guides parse and have their parts; every permission key exists in lib/access.ts and the words name its label; the page is a route in App.tsx with a page gate; every bold label and quoted message is in the web or API code (checked to fail on a changed label); related guides exist; the search finds each guide first from 5 staff phrases, one in Nepali. helpTopics.test.ts reads HELP_FOR from lib/helpTopics.ts.
- Runs: helpGuides 7 and helpTopics 7 passed; both typechecks clean; web build passed (the guides in the Help chunk, 20 kB; the manual in its own TechnicalDocs chunk, 44 kB, loaded only when opened; the "?" links carry the titles only); full API suite on PGlite once: 160 files passed (3 skipped), 1577 tests passed (7 skipped); then pnpm test:pg (TEST_PG_APP=1, local PostgreSQL 18.4), not at the same time: the first run had 1 failure in guests3f.test.ts (migration 019 on existing data; no file of this branch touches it; it passed alone, 32 of 32, while the popup check was using the same cluster), the second run 51 files, 627 passed (1 skipped). Page audit (admin, accountant, reception; 4 sizes; light and dark) on Help, the 3 guides, Technical documents and a ?topic= link: first the manual's topic links were 32 px on a tablet (as before this build), fixed (min-h-10); then 0 small targets, 0 small text, 0 sideways, 0 unnamed buttons, 0 low contrast. A click-through on the demo (3 logins): each login's status per guide is right (the admin all 3; the accountant the supplier bill; reception the booking), the Nepali search finds the booking guide first, and No on "Did this help?" opens Ask admin with the guide's name. Popup check for the admin in light and dark: 231 popups (111 different), 0 failing, 0 low contrast.

## 2026-12-26 (ad): Help task guides, three states and the shorter style (help-guides)
- The guide header gets `approval` (optional) and `before`. Keys: "a + b" both, "a | b" either. lib/guideSearch.ts guideState: "do" (permissions), "approval" (approval keys: the login sends a request instead) or "needs". The Help screen shows "You can do this", "You can do this, but it goes to the admin for approval" or "Needs permission: ... Ask admin".
- The supplier-bill guide: entering directly needs purchases:edit plus Approve purchase-bill requests on a department; sending for approval comes from purchases:edit, or stock and ingredients edit of a department (the web's requestDepts). The head chef and the head barista see the approval state.
- The three pilot guides are shorter: a "Before you start" line, one action per step, optional detail (cheque or transfer, packs, VAT options, phone and email) in "Only if ..." notes under the step (shown muted, components/help/Markdown.tsx).
- A search with no result: "No guide found for '<words>'." with Ask admin, filled in with the words.
- Files: docs/guides/*.md, lib/guideSearch.ts, pages/help.tsx, components/help/Markdown.tsx, __tests__/helpGuides.test.ts (11: one per state, the step rule), CLAUDE.md. No migration, no API change.
- Runs: helpGuides and helpTopics 18 passed; both typechecks clean. Not re-run (owner's instruction): the full suites, the page audit and the popup check.

## 2026-12-26 (ae): merges; Help task guides, batch 1 (help-guides-2)
- Merged to main with --no-ff and pushed: help-tickets (b28a8b9), then help-guides (4127bef). After the merges: both typechecks and the web build passed (the full suites were not re-run, owner's instruction). Migration 077 is in main, not run on the server.
- Branch help-guides-2 (off main 4127bef): 23 new guides in docs/guides/, same style (Before you start, one action per step, Only if notes, what can go wrong): Café (pos-missed-order, orders-take-payment, orders-split-or-credit, orders-remove-item, orders-nc, order-log-find, menu-add-item, menu-sold-out, cash-drawer-day, cash-drawer-petty-cash, tables-open-qr), Stock and buying (ingredient-add, buying-pack, stock-count, stock-request, purchase-cash-voucher, purchase-add-missing, purchase-correct-bill), Hotel (hotel-check-in, hotel-check-out, hotel-change-stay, hotel-cancel-booking, hotel-housekeeping). 26 guides, at most 6 on one page (/hotel).
- Search (lib/guideSearch.ts): an exact word scores 3 and a word's start 2; a whole title, keyword or synonym phrase in the query (or the query in it) adds 4. With 26 guides, close ones tied before.
- Left out on purpose (fixed admin rules, no permission key for the guide's state): cancelling a paid bill and reprints (Order Log), retiring a menu item, reopening a drawer day.
- helpGuides.test.ts: the guide list follows the staff phrases (5 per guide, one in Nepali, 130 in all; every one finds its guide first), at most 8 guides on one page, a short lead line before the steps allowed, failures listed together.
- No migration, no API change. Files: docs/guides/*.md (23 new, 2 synonyms changed), lib/guideSearch.ts, __tests__/helpGuides.test.ts, docs/HANDOFF.md.
- Runs: helpGuides 11 and helpTopics 7 passed; both typechecks clean; the web build passed (help chunk 56 kB, 18 kB gzipped); the full PGlite suite 160 files, 1581 passed (7 skipped); pnpm test:pg (TEST_PG_APP=1) 51 files, 627 passed (1 skipped), run after PGlite. Not run: the page audit and the popup check (no screen changed in this batch, only guide text).

## 2026-12-26 (af): Help task guides, five states, the four admin guides, the Menu's Available button (help-guides-2)
- Owner's brief 2026-12-26, part 1. The approval state now reads "You can do this, but it goes for approval".
- Two more states (lib/guideSearch.ts guideState, pages/help.tsx): a guide's optional `approves` keys and `approvesText` show a login that approves the task but cannot do it, e.g. "You can approve bills. To enter one, ask admin." (purchase-supplier-bill; "... purchases without a bill ..." on purchase-cash-voucher); the supervisor sees it, because the bill form does not open for them. `adminOnly: true` (no permission keys) shows "Only the admin can do this." with Ask admin, and the steps are written for the admin; `alsoRoles` names a role the code also lets do it (the supervisor cancels today's paid bills). Ask admin is filled in to match each state. "Open the page" shows only for "do" and "approval".
- Four new guides: order-cancel-paid-bill (adminOnly, alsoRoles supervisor), order-reprint (adminOnly; a KOT is printed again from Active Orders by anyone there), cash-drawer-reopen (adminOnly), menu-retire-item (menu:delete + menu:menu_retire: the flow starts with Delete). 30 guides; at most 3 on one page among these.
- Menu page: the Available / Unavailable badge is a real button (Tab and Enter or Space reach it; its name starts with what it shows, "Available: mark Cake unavailable"; the shared Button's 40 px on touch). The menu-sold-out guide's words are unchanged.
- helpGuides.test.ts (13): a test for the approver state (supervisor) and one for Only the admin (admin do, accountant and reception admin, supervisor do on the cancel guide only); adminOnly guides carry no keys, every other guide has its keys; approves keys exist in the access map; the four new guides' staff phrases. One test phrase changed ("bill lost" to "lost the bill from the market"): "bill lost" fits a lost purchase bill and a guest's lost bill alike.
- Page audit (help, three guide pages, menu; 4 sizes; admin, accountant, reception; light and dark): 0 sideways scroll, 0 small targets, 0 unnamed buttons, 0 low contrast; 4 small-text hits are reception sent from /menu to the Hotel page (pre-existing, not this change). Popup check (help, two guides, menu; each login, light and dark): 0 failing, 0 low contrast. A click-through of the no-result message (phone and desktop, three logins, both themes): the message, Ask admin 40 px on touch and filled in with the words, the chips, no low contrast: all passed. Nothing needed fixing.
- The local demo copy was rebuilt with scripts/demo/reset.sh on the local test cluster (the old local cluster's files were damaged); local only.
- No migration, no API change. Files: docs/guides/*.md (4 new, 2 changed), lib/guideSearch.ts, pages/help.tsx, pages/menu.tsx, __tests__/helpGuides.test.ts, CLAUDE.md.
- Runs: helpGuides 13 and helpTopics 7 passed; both typechecks clean; the web build passed once (help chunk 63 kB, 20 kB gzipped).

## 2026-12-26 (ag): merge of help-guides-2; Help task guides, batch 2 (help-guides-3)
- Merged help-guides-2 into main with --no-ff and pushed: 4c2ea03. After the merge both typechecks and the web build passed (the full suites were not re-run, owner's instruction).
- Branch help-guides-3 (off main 4c2ea03): 33 new guides, same style, 63 in all.
  - Accounts and VAT: receivable-receive-payment, receivable-see-balance, settlement-record, expense-add, supplier-pay, supplier-return-debit-note, accounting-post-day, accounting-close-month (adminOnly, alsoRoles accountant: month close is fixed), report-download.
  - School: school-admit, school-fee-payment, school-course-batch, school-fees-due, school-withdraw (adminOnly, alsoRoles accountant), school-complete.
  - People and payroll: staff-shift-schedule, payroll-add-employee, payroll-prepare, payroll-approve, payroll-pay.
  - Admin and settings: users-add-login, users-page-access, activity-log, users-reset-password, users-disable-login (all adminOnly), tickets-answer, loyalty-add-member, reward-give, data-export (adminOnly, alsoRoles accountant), sign-in-password, print-trouble, app-slow-offline, ask-admin-read-answer.
- Readings, to confirm: "Change your password" (proposed list) and "Sign in and change your password" (the brief) are one guide. "Disable a login": the Users page has no switch; Delete user disables (keeps) a login with attendance history and deletes one without, so the guide uses Delete and points to Reset password for a short break. "Settings > Printing" is read as the tablet's own Android setting (the app has no printing settings; it prints through the device's print window).
- New header `everyone: true` (no keys): any login whose page opens can do it; page /help is allowed for such a guide (Help opens for every login, no page gate). lib/guideSearch.ts: "in" is no longer a stop word, so "sign in", "log in" and "check in" stay phrases (all 315 staff phrases still find their guide first).
- helpGuides.test.ts (14): five staff phrases per new guide (one in Nepali), an everyone-state test, adminOnly and everyone guides carry no keys, the no-result query is now "zebra unicorn" (payroll has guides now).
- No migration, no API change. Files: docs/guides/*.md (33 new, 5 keyword lines changed), lib/guideSearch.ts, __tests__/helpGuides.test.ts, CLAUDE.md, docs/HANDOFF.md.
- Runs: helpGuides 14 and helpTopics 7 passed; both typechecks clean; the web build passed once (help chunk 108 kB, 32 kB gzipped, loaded only on Help); full API suite on PGlite 160 files, 1584 passed (7 skipped); pnpm test:pg (TEST_PG_APP=1) 51 files, 627 passed (1 skipped), run after PGlite. Not run: the page audit and popup check on the new guide pages.

## 2026-12-26 (ah): help-guides-3 fixes (area order, the admin or the accountant, the Cash Drawer date label)
- Owner's brief 2026-12-26. Help lists the areas by use: For everyone, Café, Stock and buying, Hotel, Accounts and VAT, School, People and payroll, Admin and settings (lib/guideSearch.ts AREA_ORDER, lib/guides.ts sorts by it). The four everyone guides (print-trouble, ask-admin-read-answer, sign-in-password, app-slow-offline) moved from Admin and settings to the new area For everyone.
- The guides the code also lets the accountant do (accounting-close-month, school-withdraw, data-export; adminOnly with alsoRoles accountant) say "The admin or the accountant can do this." as the Steps lead line and on the chip for a login that cannot (its Ask admin text says the same). Other adminOnly guides keep "Only the admin can do this.".
- Cash Drawer: the date box is named "Drawer day" for screen readers (aria-label and title); the arrows are "Previous day" and "Next day".
- helpGuides.test.ts (16): the area order (every guide's area is listed; everyone guides are in For everyone) and the admin-or-accountant wording.
- Page audit (Help, 10 batch-2 guide pages, Cash Drawer; phone 390x844 and desktop 1366x768; admin, accountant, reception; light and dark): 0 sideways scroll, 0 small targets, 0 unnamed buttons, 0 low contrast; 2 small-text hits are reception sent from /cash-drawer to the Hotel page (pre-existing). Popup check on the same pages: 0 failing, 0 low contrast for all logins and themes. Nothing else to fix.
- No migration, no API change. Files: docs/guides/*.md (7 changed), lib/guideSearch.ts, lib/guides.ts, pages/help.tsx, pages/cash-drawer.tsx, __tests__/helpGuides.test.ts, CLAUDE.md.
- Runs: helpGuides 16 and helpTopics 7 passed; both typechecks clean; the web build passed.

## 2026-12-26 (ai): merge of help-guides-3; Disable and Enable a login (user-disable)
- Merged help-guides-3 into main with --no-ff and pushed: 22372b9. After the merge both typechecks and the web build passed (the full suites were not re-run, owner's instruction).
- Investigation (before the change): Delete user (DELETE /auth/users/:id) counted attendance_punches + attendance_comments; with any, it set role "disabled", bumped token_version and replaced the password with a random one (audit user_disabled), otherwise it deleted the row. "Inactive" existed only as that role (plus a switched-off custom role and an expired IRD login). Sign-in answered a "disabled" login "Invalid credentials" (logged login_failed); authenticate answered 401 "This login is disabled.". The Users page showed the raw role "disabled", a Delete popup saying "Permanently delete ... cannot be undone" (also when it only disabled) and no way to switch a login back on.
- Branch user-disable (off main 22372b9). Migration 078_user_disable.sql (not run on the server): users.disabled_at, users.disabled_by. No new table: app_role.sql unchanged (28 protected tables), the pack stays 28 / 31; users gets no row history on purpose (password hashes). docs/ird/schema-overview.md regenerated (all migrations to 078, 161 tables).
- API: POST /auth/users/:id/disable and /enable (admin, fixed in lib/access.ts; audited in lib/activityRoutes.ts). Disable: not your own login, not the last enabled admin, not twice; sets disabled_at/by and token_version + 1. Enable clears both. Sign-in with the right password on a disabled login: 401 "This login is disabled. Ask the admin to enable it." (disabled: true; audit "login refused"); a wrong password still "Invalid credentials". authenticate stops a disabled login right after the session check (before reception's and housekeeping's confinement). adminsBesides counts enabled admins only. GET /auth/users returns disabledAt and disabledBy. Users > Activity: "Turned on user X again", "Was refused at sign-in: the login is disabled" (refused kind).
- Users page: Disable / Enable on each row but your own (Disable asks "Disable X?" naming what happens, button "Disable X"); a disabled row says "Disabled by <admin> on <day>: cannot sign in". The Delete popup says "This deletes the login for good if it has no history. It cannot be undone." and points to Disable. The sign-in page shows the disabled message. The guide "Disable a login" (users-disable-login) rewritten for the switch.
- Tests: __tests__/userDisable.test.ts (7, also in pnpm test:pg): sign-in refused, the session stopped at the next request, Enable signs in again with the same password while the old session stays stopped, nothing else about the account changes (every column but disabled_at, disabled_by, token_version; the attendance stays), the audit and Activity lines, the refusals, a disabled reception login, the Delete wording. helpGuides: one phrase changed ("let him sign in again").
- Page audit (Users, the guide page; 4 sizes; admin, accountant, reception; light and dark): 0 sideways scroll, 0 small targets, 0 unnamed buttons, 0 low contrast; 4 small-text hits are reception sent from /users to the Hotel page (pre-existing). Popup check (the same pages; Disable, Delete, Edit, Reset, Add): 0 failing, 0 low contrast for all logins and themes.
- Files: db/migrations/078_user_disable.sql, lib/db/src/schema/users.ts, routes/auth.ts, routes/activity.ts, middlewares/auth.ts, lib/access.ts, lib/activityRoutes.ts, scripts/test-pg.mjs, __tests__/userDisable.test.ts, __tests__/helpGuides.test.ts, pages/users.tsx, pages/login.tsx, docs/guides/users-disable-login.md, docs/ird/schema-overview.md, CLAUDE.md, docs/HANDOFF.md.
- Readings, to confirm: Delete keeps its server behaviour (role "disabled" for a login with attendance history; Enable does not apply to those rows, Edit and Reset password bring them back); "history" for Delete is still attendance only (orders, bills and logs keep the username as text either way).
- Runs: userDisable 7, helpGuides 16, helpTopics 7, appRoleList, auditFixes, activityScreen, accessMatrix passed; both typechecks clean; the web build passed once; full API suite on PGlite 161 files, 1593 passed (7 skipped); pnpm test:pg (TEST_PG_APP=1) 52 files, 634 passed (1 skipped), run after PGlite.

## mixed-dept-bills
### 2026-12-27: kitchen and drinks ingredients on one bill
- Owner's brief 2026-12-27. Investigation: the posting was already per line (lib/purchasePosting.ts addBillLines: stock, cost, price history, the expense row with each ingredient's category; lib/glPosting.ts and postingRules purchaseBillEntry debit 1400/1410 by each line's department), and a direct bill or voucher by a login approving both departments already went through. The single-department assumptions were only in routes/purchaseRequests.ts: checkRequest refused a mixed bill ("Send one bill for each department."), and purchase_bill_requests.department (free text, no check) drove approval, reject, fix and the approver list; the screens said "one department per bill" (bill form, access action description). Reports read bill lines, not the request, so none changed.
- Change: checkRequest accepts a bill whose lines are all in the person's departments and stores department "both" for a mixed one (a line outside them keeps the existing 403). Approve, reject and fix (PATCH) of a "both" request need "Approve purchase-bill requests" on both departments or the admin, with a plain message; a kitchen-only approver's list now includes "both" requests (the drinks list already did). Request lines and the cash-voucher list carry each line's department (additive). Screens: the request review has a Department column and greys Approve and Reject with the reason for a one-department approver; the bill view shows each line's department; a mixed voucher names it per line; the bill form's request note no longer says "one department per bill". Guides updated: purchase-supplier-bill, purchase-cash-voucher, purchase-correct-bill, purchase-add-missing.
- No migration. Files: routes/purchaseRequests.ts, routes/cashVouchers.ts, lib/access.ts (description), scripts/test-pg.mjs, __tests__/mixedDeptBills.test.ts (new, 11), __tests__/build19StockApproval.test.ts and __tests__/stockAreas.test.ts (the mixed case now succeeds), components/PurchaseRequestsCard.tsx, components/CashVouchersTab.tsx, pages/suppliers.tsx, pages/purchase-bill.tsx, docs/guides (4), CLAUDE.md, docs/HANDOFF.md.
- Reading, to confirm: rejecting a mixed request needs both departments too; the activity line of a mixed request is filed under Kitchen stock.
- Runs: mixedDeptBills 11, build19StockApproval 18, stockAreas 9, helpGuides 16, helpTopics, accessMatrix and activityScreen passed; both typechecks clean; the web build passed once. Full API suite on PGlite: 1597 passed, 7 failed while other sessions loaded the machine (3 timeouts at 20 s, ordersPerf 32 s against its 30 s limit, 2 connection resets); the 6 files re-run alone: 74 passed. pnpm test:pg (TEST_PG_APP=1, after PGlite): 53 files, 645 passed (1 skipped). Page audit (Dashboard, Suppliers, the bill form; 1366x768 and 390x844; admin and accountant; light and dark): 0 sideways scroll, 0 small targets, 0 unnamed buttons, 0 low contrast; 4 small-text hits are existing Dashboard lines. Popup check (the same pages, admin and accountant, light and dark, the mixed request's Review included): 14 popups, 0 failing, 0 low contrast. Not checked on screen: the greyed Approve for a one-department approver (no such login in the demo; covered by the API tests).

## security-speed-audit (2026-12-27): security and speed audit, rollback script, timeouts, debounce, p95/p99
- Branch security-speed-audit off main c904254. No migration, no table touched, app_role.sql unchanged.
- Investigation (before the change; row counts from the 14 Dec production backup): search boxes all filter in the browser or wait 250-300 ms, except School > Admit's student and sponsor search (one /accounts/customers call per key); menu photos are typed URLs (Cloudinary-hosted), lazy only on the QR pages (not on the POS grid); receipt and event screenshots are uploaded raw to the server's disk, up to 10 MB, not compressed; unbounded lists: GET /orders with no filter (Order Log "All history": every order with its items, about 1,500 orders / 3,600 lines), /waste/monthly-report (every waste row, about 9,000), /inventory/export-data (reads every order stock row, about 25,000, answers per ingredient), /dashboard/top-items (sums every order line, answers per item), the rest are small tables (menu, ingredients, customers under 400 rows) or already capped (expenses 3,000, waste 200, activity 50 a page); no login cookie (an 8-hour JWT in localStorage, so no cookie flags apply); the API already sends nosniff, DENY, no-referrer, a CSP and HSTS (auditFixes.test.ts); timeouts: NRB rates 15 s, iCal 15 s, the speed test 5 s, rclone 10 min with retries, but none on Resend, the Cloudinary usage call or the database pool; deploy.sh stops at the first failed step (set -e) with no way back, and build.mjs deletes dist first, so a failed build leaves no API to restart.
- Rollback: scripts/server/rollback.sh goes back to the commit deploy.sh ran before (deploy.sh now writes it to .git/cafe-deploy-previous; without it git's reflog), lists migrations it does not undo, installs, builds, restarts and waits for /api/healthz; never the database; refuses files changed by hand on the server. deploy.sh returns to main after a rollback and says how to roll back when a step fails. Test: scripts/server/test-rollback.sh (17 checks, fake pnpm/pm2/curl).
- Timeouts: Resend 15 s (lib/mail.ts), the Cloudinary usage call 10 s (routes/system.ts), the database pool 10 s to connect, 60 s per statement, 60 s idle in a transaction (lib/db/src/index.ts POOL_TIMEOUTS). Test: __tests__/outgoingTimeouts.test.ts (every fetch passes a signal).
- Debounce: School > Admit's two customer searches wait 250 ms and drop a stale answer. Test: __tests__/searchDebounce.test.ts (no text field's onChange calls the server without a setTimeout).
- Speed card: "Server calls, last 24 hours: 95% within X, 99% within Y" from the request log (lib/slowLog.ts, in memory, so since the restart when that is sooner; the 5-second chime checks left out). Tests: __tests__/slowLogLatency.test.ts, speed.test.ts.
- Not changed: security headers (already there), cookie flags (no cookie), the unbounded lists, image compression and the POS grid's lazy loading (reported only).
- Files: scripts/server/rollback.sh, scripts/server/test-rollback.sh, deploy.sh, lib/db/src/index.ts, artifacts/api-server/src/lib/{mail,slowLog}.ts, routes/{speed,system}.ts, artifacts/lhc-cafe/src/pages/school.tsx, components/ConnectionSpeedCard.tsx, four test files.

## 2026-12-27: qr-readability (the guests' QR page made easy to read)
- Owner's brief: guests find the QR pages (menu and ordering, Loyalty, Events) hard to read. Investigation first: every guest screen (welcome popup, menu, category, order sheet, my order, loyalty signed out and in, events) measured at 360, 390 and 430 px. Before: 58 lines under contrast against the worst pixel, 330 under 3:1 in sunlight, 528 under 14 px (9 px on the welcome), 78 body lines under 16 px, 18 targets under 44 px; fonts 325 kB.
- Redesign, light only (guests always get Light): components/qr/NewQrPage.tsx rewritten, presentation only (the same handlers, words kept, aria labels and button names). One main thing per screen (the points, or the event, then the action); type scale 14/16/20/24/32/40 in rem, body 16, line height 1.5, Devanagari font stack; 8 pt spacing tokens; 44 px taps; a full-bleed hero with a scrim and a solid text panel; glow, glass and lattice as decoration only; prefers-reduced-motion respected; no layout shift (the welcome popup sizes itself before paint, the Events tab waits for its data, fonts display=optional). Events: a headline naming the top reward, How it works, the rewards, the rules last. Loyalty: the points figure, a meter, Ready to claim, All rewards.
- public-order.tsx: two presentation states (menuTried, eventsReady) and the welcome data passed to the new look; the old look (?ui=old) unchanged. lib/qrStrings.ts: new keys only.
- Hero: public/qr/hero-800.webp and hero-1600.webp (19 and 45 kB), a drawn lattice window (no café photo was available) by scripts/make-qr-hero.mjs, which also takes a real photo.
- Tests: tests/ui/guest-audit.mjs (new; fails on low contrast, sunlight under 3:1, text under 14 px, body under 16, taps under 44, sideways scroll, layout shift, lazy/size, dark, Devanagari capitals); tests/ui/contrast.mjs textBoxes(); tests/ui/page-audit.mjs UI_ALLOW. After: 0 on every check on 48 screens (and with the stress and missing hero); fonts 106 kB. Table and shots: docs/ui-audit.md section 7, docs/ui-shots/qr-readability/.
- No migration, no API change, no new library. Files: components/qr/NewQrPage.tsx, pages/public-order.tsx, lib/qrStrings.ts, public/qr/*, scripts/make-qr-hero.mjs, tests/ui/guest-audit.mjs, tests/ui/contrast.mjs, tests/ui/page-audit.mjs, docs/ui-audit.md, docs/ui-shots/qr-readability/, CLAUDE.md, docs/HANDOFF.md.
- Open: the hero is a drawing; a real photo of the café can replace it (node scripts/make-qr-hero.mjs <photo>).

## 2026-12-27: discount-design (design only, no code)
- docs/design/item-discounts.md: how the bill discount works today (storage, printed bill, KOT, VAT and the tax invoice, the 4950 posting, reports, NC, loyalty, receipts, credit notes, corrections), who may give it (any POS Change holder, no limit, reason optional), the places to change, and the proposal: an insert-only `order_discounts` table with who, when and why; per-line item discount, bill share and net frozen at payment; item discounts first, then the bill discount shared by largest remainder; VAT once on the nets; "Give item discounts" (admin, supervisor) with an optional staff limit (off), and "Give bill discounts" defaulting to today's holders; reasons required; the printed bill, tax invoice, Order Log, a Discounts report and exports; bills in other states; migration outline (079, app_role 29, pack 29 / 32); tests; risks; questions Q1 to Q7.
- docs/ird/accountant-answers.md: the accountant's answers (a) and (b) of 2026-12-27.
- Files and tables touched: docs only. No migration. No tests run (no code changed).
- Open: the owner's answers Q1 to Q5, the accountant's Q6 and Q7; then the build.

## 2026-12-27: item-discounts (item discounts and the bill discount on Active Orders > Pay)
- Branch item-discounts (off discount-design 4387697, with origin/main 6b0ec89 merged in). The design docs/design/item-discounts.md, built with the owner's answers Q1 to Q5 and the accountant's (a), (b), Q6 and Q7 of 2026-12-27 (docs/ird/accountant-answers.md; CLAUDE.md "item-discounts").
- Migration **079_item_discounts.sql (not run on the server)**: order_discounts (scope item or bill, source staff / loyalty_reward / event_reward / legacy, Rs or %, amount, reason, reverses_id with one reversal per row, who and when; checks; row history and the TRUNCATE guard); order_items.item_discount (default 0), bill_discount_share, net_amount (with order_items_net_check); ledger_settings.discount_staff_limit_pct (NULL = off); "Give bill discounts" added to custom bundles that have POS Change. Needs 056, 057 and 062. Idempotent (run twice in the tests and on a scratch PostgreSQL 18.4).
- API: lib/discounts.ts (parseDiscount, largestRemainder, applyDiscounts, the active rows, reversals, freezing the lines). PATCH /orders/:id/payment takes `discounts` and works the total out itself (409 "The bill changed ..." when the screen's total differs, VAT off), writing the rows and the line figures in the payment's transaction (a second check inside it: 409 when the discounts changed meanwhile). NC and hotel breakfast refuse discounts and take back any on the bill. PATCH /orders/:id/discount (older tills) needs a reason and the same permission. New GET /order-discount-settings (pos or order_log view) and POST /orders/:id/discounts/:did/reverse (Take back). POST /orders refuses discountAmount. Event rewards write and void their row; a table move and a Wrong-customer re-issue copy the rows; credit notes use each line's own net (lib/receivableRules.ts lineNet). GET /reports/discounts and its Excel and PDF (lib/reports/discounts.ts, exportDocs "discounts"). PATCH /gl/settings takes discountStaffLimitPct (admin only).
- Access: POS actions pos_item_discount "Give item discounts" (supervisor) and pos_bill_discount "Give bill discounts" (supervisor, staff, head chef, head barista), checked in the handler; the access baseline re-recorded (the three new routes, plus /auth/users/:id/disable and /enable that 078 had not recorded).
- Web: the Pay dialog (pages/orders.tsx) shows item discounts (Discount this item, Rs or %, a reason with Other) and the bill discount only when the API answers GET /order-discount-settings, else the old dialog; live totals from lib/billDiscounts.ts; greyed with the reason without the permission; Mark Paid greyed until each discount has a reason. Take back on an open bill's card. The printed bill: "Discount −Rs. X" under a discounted item and Subtotal, Item discounts, Bill discount (Q4); the tax invoice and the reprint: one discount figure and the net per line, the bill discount total in the footer (Q7). Order Log: each line's discount and net, the list of discounts (who, when, why, taken back), Item discounts and Bill discount in CSV and Excel. Reports > Tax > Discounts. Chart of Accounts settings: Staff discount limit (admin).
- Counts: app_role.sql insert_only gains order_discounts (29 protected tables); the pack 28 / 31 -> 29 / 32 (owner-fill-in.md section 8, demo-setup.md, 059's header, db-role.md, pack-claims.json and pack-claims-audit.md by hand as the 076 build did, build_pack.py, check_pack.py, ledgerHistory, irdOwnerChecks, appRoleList); docs/ird/schema-overview.md regenerated (all migrations to 079, 162 tables) with order_discounts in scripts/ird/schema_overview.py.
- Guides: new docs/guides/orders-give-discount.md (Give a discount; five staff phrases, one in Nepali, in helpGuides.test.ts); Take payment for a bill, Split a bill or put it on credit, Cancel a paid bill updated.
- Tests: __tests__/itemDiscounts.test.ts (also in pnpm test:pg): the rule (today's total to the paisa without item discounts, largest remainder, 10,000 random bills), the Pay dialog's preview equal to the server on 5,000 random bills, the prints, every route case (part-paid, split, on credit with a receipt and a credit note at each line's real discount, Wrong customer, NC, breakfast, correction, cancel, table move, loyalty reward and its undo, event rewards, reprint, the permission refused, the staff limit on, the 409s, a failure inside the transaction, VAT on), the Discounts report and its exports, and migration 079 on a database built by every migration. qaCopy1202, accessActions and pageAccess follow the new rules.
- Runs (2026-12-27/28, on this PC, my own ports: PostgreSQL 15571, API 3171, vite 5271): both typechecks clean (after the merge of origin/main); itemDiscounts 33, the changed areas (25 files, 248 tests) passed after the pageAccess expectation (staff's POS access now shows "edit + pos_bill_discount"); the web build passed once; the full API suite on PGlite: 161 of 169 files passed, 3 skipped, 7 tests in 5 files failed under load (timeouts, the 30 s list-speed limit, ECONNRESET) and each of the 5 files passed alone (customRoles 9, d1Refunds 6, guests3f 32, ordersPerf 3, sulimhaMirror 8); pnpm test:pg with TEST_PG_APP=1 on PostgreSQL 18.4: 53 of 54 files, 677 tests passed, helpTickets failed once on an activity-log count (a line written after the answer) and passed 12/12 alone twice; migration 079 on a scratch database from drizzle push and every migration, run twice: 29 protected tables, the owner check 29|32. The popup check (orders, order-log, reports, chart-of-accounts; 1366x768 and 390x844; light and dark): 23 popups, 0 failing, 0 low contrast, the Pay dialog included. The page audit (orders, order-log, Reports > Discounts, chart-of-accounts, help; 4 sizes; admin and staff; light and dark): 0 sideways scroll, 0 small targets, 0 unnamed buttons; low contrast 0 after darkening the Active Orders "PAID" badge (green-700 light, green-600 dark; it was 3.2:1, from 2026-11-11); 4 small-text hits are the Order Log's "not fully costed" note (older). Click-through on the demo as a staff (cashier) login: Discount this item greyed with "Needs permission: Give item discounts. ...", a 10% bill discount with Regular guest: Rs 450, Mark Paid grey until the reason; paid: one bill row, lines 200/300 -> shares 20/30, nets 180/270; an item discount sent by the cashier straight to the API: 403.
- Not checked: build_pack.py and check_pack.py were not run (they need scripts/ird/private-facts.json and the old pack, which are not in this worktree); the pack's figures were changed by hand.
- 2026-12-28, the previous web build against this API (owner's request before the merge): new __tests__/oldTillPay.test.ts (13 tests, also in pnpm test:pg) runs that till's two calls (PATCH /discount with an empty reason, then PATCH /payment with its old body) for cash, a loyalty reward with a %, split, credit, NC (with and without a discount saved first), the room charge (with and without) and the included breakfast, VAT off and on, and checks the server's total, discount, VAT and payment parts against the figures the API gave before (round2((base - reward) x (1 - pct/100)), VAT 13% once on it, NC at cost, breakfast Rs 800 a person). **One case broke and is fixed:** PATCH /orders/:id/discount refused a % without a reason (400 "Give a reason for the bill discount."), but the older dialog's reason box was optional, so a discounted bill could not be paid from an older till. It now takes it and the row's reason says "No reason given (older till)"; the new dialog still requires a reason (Q2). Also fixed there: a 403 for a login without Give bill discounts now stops the route (it went on to save). Q1 default recorded (CLAUDE.md, the design, HANDOFF): Give bill discounts is on for everyone who had it, checked in the test. Runs: oldTillPay 13 and itemDiscounts 33 on PGlite and on PostgreSQL 18 (port 15571); both typechecks clean (origin/main 0933bc1 already in); full pnpm test 1659 passed, 7 skipped; full pnpm test:pg 55 files, 691 passed, 1 skipped. Not tested: the 403 stop on PATCH /discount (no built-in POS role lacks Give bill discounts).

## 2026-12-28: fix-pay-back-load (Active Orders fell into "This page could not be loaded" after Mark Paid)
- Owner's report after item-discounts (main beef97d), live and demo: pay an order, go back to Active Orders, the page shows the failed-load box (console: `TypeError: Cannot read properties of null (reading 'items')`). The payment was saved.
- Cause: the item-discount list in the Pay dialog (pages/orders.tsx, `paymentModalOrder!.items!.map`) read the order without a guard. The dialog stays on screen while it closes; Mark Paid (and Cancel, room charge, breakfast, NC, credit) sets `paymentModalOrder` to null first, and `discSet` is still loaded, so that last draw read null.items. Fixed: both item lists in the dialog read `(paymentModalOrder?.items ?? [])`. Totals, discount rules and what is saved are unchanged (same figures before and after on the scratch demo).
- The failed-load box (lib/lazyPage.tsx) now says "This page could not be loaded. Check the internet connection" only when a page's code could not be downloaded (lib/pageFail.ts, PageCodeLoadError); any other fault while a page draws says "Something went wrong on this page. Reload the page." Reload stays.
- Checked for the same pattern in what item-discounts touched: Order Log, reprint (lib/cafeReprint.ts), tax invoice, the IRD discount and item registers: all read with `?.` / `?? []` or behind a loaded check. Nothing else to fix.
- Tests: new __tests__/payBackLoad.test.ts (4 tests; 2 fail on main's orders.tsx and lazyPage.tsx). New browser check tests/ui/pay-close.mjs (demo only, not in a normal run): cash, split and item + bill discount as a supervisor and as staff; on main 6 of 6 failed with the exact error, with the fix 6 of 6 passed.

## 2026-12-28: owner-backup-facts (docs only: the owner's word on backups and the restore timing)
- Recorded as the owner's word, 28 Dec 2026: (1) every backup (the database, the uploads, the demo) now goes to a dedicated Google account with its own project and a fresh client secret; (2) a restore from the encrypted Drive copy of the live database (2.5 MB dump) took 4 s to download and 9 s to restore, and the counts of orders, the audit log, bill prints and reservations matched live; (3) the earlier unencrypted copies are still in the old personal Drive, and the server no longer has access to it.
- docs/ird/owner-fill-in.md: the restore timing bracket (2.4) carries the answer (the bracket text is unchanged, so check_pack.py still lists it); section 5 has the three statements and what is still open (the old copies outside Nepal; drive_copies_encrypted stays false until its check is read on the server). docs/GO-LIVE.md: rehearsal step 10 "from Drive" time and the rollback line filled in.
- Not done: the packs were not rebuilt, pack-status.json and pack-claims.json are unchanged, and procedure-compliance.md and backup-now.md still describe the Drive copies as possibly unencrypted.

## 2026-12-28: owner's word on 079, backups and the log archive (docs only, nothing on the server)
- Migration 079 (item discounts) run on production and the demo. Both answered: 29 protected tables, the owner check 29|32 (history and TRUNCATE triggers), 0 existing order_discounts rows, 2 triggers on the new table, and the app role can insert into order_discounts but not update or delete. fix-pay-back-load (3fa3585, web only, no migration or SQL) merged and deployed. HANDOFF: 079 moved out of "Not yet applied"; CLAUDE.md's item-discounts line no longer says "not run on the server".
- Backups: every backup (the live database, the uploads, the demo) goes to a dedicated Google account with its own project and a new client secret; the exposed secret and login were replaced and the old personal account's access removed. Restore timing, one rehearsal, 28 Dec 2026: the encrypted Drive copy of the live database (2.5 MB dump) took 4 s to download and 9 s to restore; the counts of orders, the audit log, bill prints and reservations matched live. The earlier unencrypted copies still exist in the old personal Drive; the server can no longer reach them.
- Log archive: the hourly Drive copy of the write-ahead log failed on 22 runs between 19 Dec 2026 05:06 UTC and 22 Dec 2026 10:05 UTC (the Drive login had stopped working), was repaired on 22 Dec, and on 28 Dec matched the server's archive (170 of 170 files, 63 MiB). The server's own archive was not affected. The copy is still unencrypted.
- Files: docs/ird/owner-fill-in.md (the restore-timing row labelled "one rehearsal, 28 Dec 2026"; section 5; the wal_archive_on row), docs/GO-LIVE.md (step 10 and the rollback line), docs/HANDOFF.md, CLAUDE.md, docs/ird/backup-now.md (part 5: the Drive copy so far; new part 7: the Google account), docs/ird/README.md, docs/ird/procedure-compliance.md (the Drive row and its risk).
- The pack's wording, text only (no rebuild, no logic changed): in scripts/ird/build_pack.py the wal_archive_on "done" text now gives the 22 failed runs and the repair, so no pack wording says the Drive copy ran unbroken, and it always says the log archive's Drive copy is not encrypted (it used to follow drive_copies_encrypted, which covers the dumps); the restore-timing bracket is replaced by the figures (an owner:2026-12-28 claim). docs/ird/pack-claims.json carries the same "done" text. The b8 pack still shows the bracket and the switch stays false, so the current pack says the archive is "not switched on yet". build_pack.py and check_pack.py were not run; the ird-two-packs branch was not touched.

## 2026-12-28: backup-watch (the log archive's Drive copy, the weekly restore rehearsal and their warnings; server scripts only)
- Why: the hourly `rclone copy` of the write-ahead log archive failed silently on 22 runs (19-22 Dec 2026, Drive login) because rclone prints nothing on success and nothing watched its log; the copy also went to gdrive: unencrypted. The restore rehearsal was a one-off and left cafenexus_restore_test behind.
- New scripts/server/wal-copy.sh: flock (a slow run never overlaps: SKIPPED), rclone copy to gdrive-crypt:wal_archive with --exclude "*.tmp", rclone's retries (3, 30 s apart), --tpslimit 4 --transfers 2, each run stopped after 50 minutes; one line per run in /home/lhc_cafe/wal-copy.log (OK with the files copied and the seconds, or FAILED with rclone's last error line, tokens and passwords replaced by <hidden>, 300 characters at most); the time of a good copy in /home/lhc_cafe/wal-copy.status.
- scripts/server/rehearsal.sh: new mode `weekly` on top of restore-drive (unchanged apart from two fixes: a remote ending in ":" such as gdrive-crypt: no longer becomes "gdrive-crypt:/name", and an empty listing no longer stops the script silently under pipefail: "No backup found" or "Could not list"). PASS / WARN (over 30 minutes) / FAIL by the six key tables' counts against live, one result line in /home/lhc_cafe/rehearsal.log, PASS or WARN time in rehearsal.status; it holds backups.sh's lock (waits up to 30 minutes), refuses 21:30-22:10 Nepal, drops cafenexus_restore_test at the end (also on failure) only when no session is connected, and deletes the downloaded dump. DUMPS is overridable for the test only (REHEARSAL_DIR).
- scripts/server/healthcheck.sh: the API check unchanged; new checks for the copy (FAILED newer than the last OK; no OK for 3 hours counted from boot or the last OK, so the night the PC is off does not count), pg_stat_archiver (last_failed_time after last_archived_time; one read-only SELECT), the rehearsal (last result FAIL; no PASS in 9 days). Same alert as before, a line in health.log: one WARNING when a problem starts, one "recovered:" when it clears (state in /home/lhc_cafe/health-state). The checks start with the scripts' first runs, so the deploy alone adds no warning.
- deploy.sh: the health check asks every 2 s, quietly (no curl error lines), for up to 60 s, and prints "✅ healthy after N s" or one failure line with the rollback hint. Otherwise unchanged.
- Docs: new docs/server/backup-watch.md (the owner's steps (a) to (e) and R1 to R3 with expected outputs, the cron lines, status files, what each warning means, the pruning and disk findings, the pack wording to change once it runs). docs/ird/* and the packs not changed.
- Findings: nothing prunes /var/lib/postgresql/wal_archive or the base backups (from the owner's figures about 120 files and 44 MiB a week); GO-LIVE.md part 8's "server health check (emails on failure)" is not so: it only writes health.log.
- Tests (on this PC, WSL Ubuntu): new scripts/server/test-wal-copy.sh (18 checks, real rclone 1.76.1 with a crypt remote over a local folder: normal, cryptcheck 0 differences, .tmp skipped, failure leaves the status, a token hidden, the lock, a missing folder), test-healthcheck.sh (28 checks with fakes: once per problem and recovery for each warning, the night off, the API part), test-rehearsal.sh (18 checks on a throwaway PostgreSQL 18 with the real rclone: PASS, above live, empty table, broken dump, no dump, a connected session keeps the scratch database, the backup lock, 22:05 Nepal, live never changed, one line under cron). Existing test-rollback.sh (deploy.sh) and test-backups.sh pass. shellcheck 0.10.0 -S warning: clean on wal-copy.sh, healthcheck.sh and deploy.sh; rehearsal.sh's remaining warnings are in older lines (unchanged). No TypeScript touched, so no typecheck, build or vitest run.
- Not tested: anything on the server, the real Google Drive, cron itself, and the Back up now refusal during a rehearsal. Migration: none. Open: an email or Owner-page alert for these warnings (owner's decision); pruning of the archive and base backups; deleting the old unencrypted gdrive:CafeNexusBackups/wal_archive.

## 2026-12-28: backup-watch email (healthcheck.sh's warnings by email; server script and docs only)
- scripts/server/healthcheck.sh: a WARNING line and a "recovered: <name>" line are each also emailed once, through Resend with the key and recipient backups.sh uses for its failure email (APP_ENV from /home/lhc_cafe/backups.env, default /mnt/e/lhc_cafe/.env; RESEND_API_KEY, RESEND_FROM_EMAIL, ADMIN_ALERT_EMAIL read line by line with a copy of backups.sh's fileval; the JSON escaped with a copy of its json_str; the key in a temporary header file, never on the command line). Subjects "SulimhaDesk server warning: <name>" and "SulimhaDesk server recovered: <name>"; the body is the health.log line, the server time in UTC and Nepal time, and where to look (docs/server/backup-watch.md). No key or address in the email, the log or the screen.
- Once per problem through the existing health-state/ files: the mail goes with the line, so never every 5 minutes; the nightly shutdown sends nothing (the 3-hour clock starts at boot, and an open problem's state is on disk).
- A failed mail (no key or address, no answer within curl's 10 s, an HTTP error) leaves the line in health.log, does not stop the check, and writes one "alert email: not sent (<why>)" line until a mail goes through again (health-state/alert-email-failed). A failed mail is not retried. The API's restart lines are not emailed.
- docs/GO-LIVE.md part 8: "the server health check (emails on failure)" corrected: the uptime checker emails on /api/healthz, the API restart is logged only, the backup-watch warnings are emailed from this deploy on. docs/server/backup-watch.md: the email section, the drill's expected mails, the status file.
- Tests: scripts/server/test-healthcheck.sh 48 checks (was 28) with a fake curl that records the Resend call: warning mail once, recovery mail once, no repeat on the next runs, the night off and a reboot with an open problem send nothing, mail down (curl exit 28), HTTP 500, no key: each one line, exit 0. shellcheck 0.10.0 -S warning clean on healthcheck.sh (the copied fileval writes ${key} for SC1087) and test-healthcheck.sh (apart from SC2034 on variables read inside eval). Not tested: a real Resend call, and curl's 10 s limit against a server that does not answer (only that -m 10 is passed).
- Not changed: docs/HANDOFF.md's backup-watch line still says "no email" (left as asked: no other changes).

## 2026-12-28: the owner's word on the encrypted log archive copy and the restore rehearsal (docs and pack wording only)
- Recorded as the owner's word, 28 Dec 2026: (1) the log archive's copy goes hourly to the encrypted remote (wal-copy.sh, cron at :05 UTC); a one-time copy of 172 files (65.6 MiB) was made and rclone cryptcheck reported 0 differences, 172 matching; the archive holds segments 31 onward with no gap (170 segments at 16:03 Nepal, 172 at 17:30); PostgreSQL's archiver counter was reset on 25 Dec 2026 04:59 UTC and so shows lower numbers; (2) the weekly restore rehearsal run by hand PASSED: cafenexus_20261228_1546.dump, 2.5 MB, download 5 s, restore 9 s, total 17 s, six key tables non-empty and none above live, scratch database dropped; the Saturday cron line (10:15 Nepal = 04:30 UTC) added on 28 Dec 2026, first scheduled run Saturday 2 Jan 2027; (3) the health check emails each warning and each recovery (Resend), once per problem; (4) the earlier unencrypted log copy in the new account (gdrive:CafeNexusBackups/wal_archive) is kept (the owner's decision).
- Files: docs/ird/owner-fill-in.md (the restore-timing row, a new block in section 5, "Still open"), docs/ird/backup-now.md part 5 (the wal-copy.sh cron line, the encrypted copy, the old copy kept), docs/HANDOFF.md (backup-watch moved to delivered, the owner's word), this entry.
- Pack wording, text only (not rebuilt; no logic changed): scripts/ird/build_pack.py: the wal_archive_on "done" text (encrypted since 28 Dec, 172 of 172 files, counted from the files, segments 31 onward, the archiver counter reset, the earlier unencrypted copy kept; it keeps "log archive (WAL archiving) is on", which check_pack.py's forbidden phrase needs); "Backup checked by" no longer says "every week" as a fact but "An automatic restore rehearsal was set up on 28 Dec 2026, first scheduled run 2 Jan 2027 ..." (sources owner:2026-12-28 and code:scripts/server/rehearsal.sh > weekly); keep it so until at least two scheduled runs have passed; "Restore test on record" has the 28 Dec PASS; the cloud services row adds the log archive while wal_archive_on is true. docs/ird/pack-claims.json: the same switch text and the rehearsal claim split in two (text-only edit, its formatting kept).
- Not done: pack-status.json unchanged (wal_archive_on and drive_copies_encrypted still false, so a rebuild prints their "not yet" texts until the owner sets them); build_pack.py and check_pack.py not run (they need private-facts.json and the old pack); pack-claims-audit.md not regenerated. No migration, no code.

## 2026-12-28: small-hardening-2 (from the security/speed audit; branch small-hardening-2, no migration)
- Item 0, checked only: branch delete-uses-disable (98f25a2) is finished (tests, changelog) but not merged into main, and it now conflicts with main; so no item 7 here.
- 1. Email: sendMail (lib/mail.ts) returns { sent: false, reason: no_key | refused | timeout | other, detail } instead of "sent" when Resend refuses ({ error } answer), the key is missing, it times out (15 s) or fails; detail holds only Resend's error name and status or the error's class, never the key or an address. Callers changed: GET /alerts/low-stock-check and GET /alerts/daily-summary answer 502 "The ... email was not sent: <why>." (the daily summary no longer returns the raw error text); POST /public/loyalty/request-otp answers 502 "The code could not be emailed just now. Please try again in a minute, or ask staff." instead of "OTP sent" (the guest's page shows it; the code row stays and counts against the limit); calendar-sync alerts (lib/ical.ts, lib/icalSync.ts) mark a double booking emailed only when the email went. Tests: mailResult.test.ts (new), outgoingTimeouts, demo, owner8, qrSession.
- 2. POS item photos: loading="lazy" and decoding="async" with width and height; the first two rows (8 cards) stay eager; the h-28 box keeps the grid from moving. Test: smallHardening2.test.ts.
- 3. Receipt photos (Expenses) and event screenshots (Events) are shrunk in the browser before upload (lib/shrinkImage.ts): only JPEG, PNG or WebP larger than 1600 px on the longest side, to 1600 px, quality 0.8 (JPEG stays JPEG, PNG and WebP become WebP), turned by EXIF (createImageBitmap from-image); a PDF, a small picture, a browser that cannot write the type, a result no smaller, or any error sends the original. The 10 MB limit is unchanged. Test: smallHardening2.test.ts (the plan and the wiring; the canvas itself is not run in tests).
- 4. Order Log "Show all history": GET /orders takes ?limit= (1 to 1000) and ?offset=, newest first with id as the tie-break; without limit the whole list, as before. The page loads 100 bills and has "Load more (next 100 bills)"; the day view and the last 30 days are unchanged; filters work on the bills loaded; CSV, Excel and PDF in All history fetch the whole history again (from the export's From day). Shortcut: "possible duplicate" is worked out within a page. Tests: ordersPerf.test.ts (pages add up to the full list, bad values 400; 30,009 orders on PGlite: page 1 in 167 ms, the full list 11,048 ms), smallHardening2.test.ts. Guide: docs/guides/order-log-find.md.
- 5. Waste Log (Inventory > Waste): GET /waste takes ?limit=&offset= and ?all=1 (without them the newest 200, as before); the tab loads the department's newest 100 with "Load more (next 100 entries)" and reloads when the department changes; the month cards are unchanged; the three exports fetch every entry of the department (they held only the 200 loaded before). Tests: stockAreas.test.ts (pages, all, 400), smallHardening2.test.ts.
- 6. GET /dashboard/top-items takes ?limit= (1 to 200, default 50; it was a fixed 10); the Dashboard's Top Items card has Top 10 / 50 / 100 / 200 (default 50) and scrolls. GET /inventory/export-data sums the usage in SQL (one row per ingredient, all time and last 30 days with FILTER) instead of sending every sale's Stock Log row to Node: 8 queries whatever the size. Measured on the scratch demo (PostgreSQL 18, port 5520; the demo seed plus 60 ingredients, 36,500 bills and 109,500 sale stock rows): export-data median 295 ms before, 68 ms after (same 60 rows); top-items 28 ms; GET /orders?limit=100 79 ms against 4,925 ms (61 MB) for the whole list. Test: topItemsExport.test.ts (limits, the usage sums, the same 8 queries with twice the items and rows).
- Files: lib/mail.ts, lib/ical.ts, lib/icalSync.ts, routes/alerts.ts, routes/owner.ts, routes/public.ts, routes/orders.ts, routes/waste.ts, routes/dashboard.ts, routes/inventory.ts; web pages/pos.tsx, pages/order-log.tsx, pages/inventory.tsx, pages/dashboard.tsx, pages/events.tsx, lib/expenseApi.ts, lib/shrinkImage.ts (new); tests mailResult, smallHardening2, topItemsExport (new), outgoingTimeouts, demo, owner8, qrSession, ordersPerf, stockAreas; docs/guides/order-log-find.md. No table changed, no migration.
- Runs: the tests of each changed file as I went; both typechecks clean; the web build passed once; full API suite on PGlite 171 files, 1679 passed (7 skipped); pnpm test:pg (TEST_PG_APP=1, scratch PostgreSQL 18 on port 5520) 55 files, 692 passed (1 skipped), run after PGlite with the machine otherwise idle. Not run: the page audit and popup check (no popup changed), a real Resend send, the resize in a real browser (iPhone HEIC photos arrive as JPEG from Safari's picker; not checked).

## 2026-12-29: ird-guards (branch ird-guards, not merged; no migration, no SQL)
- 1. LHC's VAT switch: it could be turned on with only the PAN typed as the VAT number, a start date and a confirmed rate, and would then print tax invoices under PAN 194139113, which is not VAT registered. It now also needs LHC's VAT registration recorded beforehand (the certificate's number, which must be LHC's PAN, and its date, today or earlier; admin only; PATCH /gl/settings vatRegistration, null clears it, refused while VAT is on). A request that records and switches at once is refused. The record is a line in the insert-only audit_log, written in the settings' transaction, so there is no new column. Accounting > Taxes: the new field, the recorded date, and "VAT registered from" renamed "Charge VAT from" (it was always the charging date). Switching off is unchanged.
- 2. Sulimha's ledger and test invoices. Before: test invoices dated before 15 Jan 2027 never posted, but one dated from 15 Jan while the go-live date was empty or later did, so did a credit note made after 15 Jan on an older test invoice, and an unpaid test invoice reached the opening balances as a receivable. Now none of them does (lib/sulimhaBooks.ts), and the day review lists what was left out. The go-live date cannot move across a posted day, or before the books' start once the opening is confirmed. Paper invoices never posted and still do not. Guests' money, platform shares and settlements post as before; a test counter sale's money stays out with its invoice.
- 3. Report only: docs/cancellation-report.md (what a cancel, return or correction does at Sulimha and the café; every sentence about it in docs/ird and build_pack.py marked true, false or unclear). The pack was not changed.
- Files: lib/sulimhaBooks.ts, lib/taxes.ts, routes/gl.ts, routes/hotel.ts; web pages/chart-of-accounts.tsx, components/hotel/SulimhaPaperInvoices.tsx (wording); scripts/test-pg.mjs (two files added); tests sulimhaTestInvoices (new), outputVat5e, and fixtures that now record a registration (accountsMonth, d1Refunds, g1CardRefunds, irdPack1202, itemDiscounts, oldTillPay) or set a go-live date (hotelCounter, hotelExtras, sulimhaBooks). Tables written: audit_log only.
- Open questions: HANDOFF.md "ird-guards".
- Runs: tests of the changed files as I went; both app typechecks clean (`pnpm typecheck` still stops in scripts/src/seed.ts on bcryptjs and pg, as since 2026-11-22); web and API builds passed. Full API suite once on PGlite: 1658 passed, 32 skipped, 8 files failed on time limits or a dropped connection on a loaded PC (customRoles, d1Refunds, monthlyRetired, orderLogAllHistory, ordersPerf, reportsCreditNotes, roomBillFixes, sulimhaCards); those 8 rerun alone: all 52 passed. pnpm test:pg once (TEST_PG_APP=1, scratch PostgreSQL 18 on port 5540, after PGlite): 711 passed, 1 skipped, 1 timeout (guests3f); rerun alone: 32 passed. Not run: the page audit and popup check; the changed screens were not opened in a browser.

## 2026-12-28 (b): small-hardening-2 fix round (Order Log All history searched on the server; branch small-hardening-2, no migration)
- 1. Order Log "Show all history": every filter and box runs on the server over all bills: GET /orders (with limit/offset) takes payment (each mode, card, card_legacy, split, nc, none, credit_open, as the page's own check: a paid bill with payment rows by its rows, else payment_method), paymentStatus, categoryId, table, staff, customerId, bill (#id, an invoice or tax invoice number, part of one), dayFrom and dayTo (Nepal days, on the backdated day when there is one). A bad value answers 400. With limit it sends X-Total-Count, the number of matching bills (exposed to the browser). New GET /orders-staff (pos, order_log; lib/access.ts and the access baseline) lists everyone who ever took an order, for the Staff filter. The page shows the first 100 matching bills with Load more and "Showing all history: N matching bills, M loaded"; new boxes in All history only: Bill number, From day, To day (typing waits 250 ms). CSV, Excel and PDF fetch every matching bill with the same filters. The sales cards count the bills loaded (the card says so); the day view and the last 30 days are unchanged (same request as before). Old answers kept: without the new parameters GET /orders answers as before.
- 2. "Possible duplicate" across pages: a page's bills are checked together with the bills on the same table (or the same take-away customer) within the duplicate window that are not on the page, so a pair split over two pages is flagged on both. Decision: the neighbours ignore the page's filters, as the day view does (a cash bill and its card twin are still a pair). Removes round 1's shortcut.
- 3. Page audit (order-log, inventory?tab=waste, dashboard, pos; 4 sizes; admin and staff; light and dark, 32 pages each): low contrast 0 in both themes (the last run, fix-failed-loads: light 8 places on the POS empty cart, dark 0); sideways, touch targets, unnamed buttons, wide tables 0; small text on 11 pages, all older notes (the Order Log's "not fully costed" note and 12 px payment badges, the Dashboard's profit and server notes). The All history state checked apart (scratch script: click Show all history, Load more, type a bill number; 1366 and 390 wide, both themes): low contrast 0; one target under 40 px on the phone, the older AD/BS switch. Popup check (same four pages): light 30 popups, dark 31, failing 0 in both; low contrast 1 in each, the POS item popup's "No image" coffee icon at 20% opacity (1.31:1 light, 1.44:1 dark; older than this branch), fixed (full muted colour, aria-hidden); the POS re-check after it: 0 and 0 (last run on the Order Log: 0 failing, 0 low contrast). The line above the list says "counting the matching bills..." while the first page loads (it said 0).
- Timings on the scratch demo (PostgreSQL 18, port 5520, 36,500 bills; page 1 = limit 100 with the count | export = every match): no filter 87 ms | 5,049 ms (62 MB); bill 2082/83-01234 53 ms (1 bill) | 38 ms; bill #1234 51 ms | 37 ms; payment card 215 ms (7,300) | 916 ms; credit still owed 508 ms (7,300) | 1,239 ms; staff 42 ms (9,125) | 1,075 ms; a customer 82 ms (730) | 108 ms; a category 59 ms (18,250) | 2,263 ms; a two-month day range 56 ms (6,100) | 731 ms; card + staff + range 51 ms (460) | 114 ms.
- Correction to round 1: "both typechecks clean" was wrong for the web: check-api-base failed on the Dashboard's new "/api/..." query key (I had searched the output for "error" only). Fixed here (key "dashboard-top-items"); both typechecks now checked by exit code.
- Files: routes/orders.ts, lib/access.ts, __tests__/fixtures/access-baseline.json; web pages/order-log.tsx, pages/dashboard.tsx, pages/pos.tsx; tests orderLogAllHistory.test.ts (new: about 30 filter cases equal the page's own check over the whole list, pages add up, X-Total-Count, 400s, /orders-staff, a near-identical pair 4 minutes apart on two pages of 1 flagged on both, also under a payment filter), smallHardening2.test.ts; docs/guides/order-log-find.md. No table changed, no migration.
- Runs: orderLogAllHistory, smallHardening2, helpGuides, accessDeps, ordersPerf, accessMatrix, routeSweep, searchDebounce, ownerRequests1213, liveSignal, menuRetireRemoveItem passed; API and web typechecks rc=0; web build once (rc=0, before the last two one-line web edits, which the web typecheck covers). Not run: the full PGlite suite and pnpm test:pg (only orders.ts and access.ts changed on the API, both covered above).

## 2026-12-28: design, the café under Sulimha Durbar's PAN and VAT (branch design-cafe-move, docs only, no migration)
- docs/design/cafe-under-sulimha.md: what changes on the day, four options (department, second outlet, two ledgers combined by hand, wait for the new fiscal year), a recommendation, a cut-over plan (demo dry-run, rehearsal, the owner's day, rollback), 30 yes/no or date questions, and what can be built without answers. Facts from the code, from the documents and assumptions are marked. It builds on docs/ird/lhc-under-sulimha.md.
- Recommended, not decided: the café as a second outlet with its own series and accounts and one VAT return; not on 15 Jan 2027 but on the first day of a BS month after IRD's permission (1 Falgun 2083 = 2027-02-13 at the earliest).
- Found while reading, nothing changed: LHC's VAT switch would print tax invoices with LHC's PAN; the pack (build_pack.py 3.4) says a cancelled paid café bill makes a credit note, but orders.ts makes none for it; Sulimha's posting (sulimhaBooks.ts) does not check the go-live date, so hotel test invoices dated from 15 Jan 2027 would post.
- Open questions: section 5 of the document. No code, no tests run, nothing on the server.

## 2026-12-28 (c): design of the VAT return, its fees and correcting a filing (branch design-vat-return, docs only)
- New: docs/design/vat-return-and-fees.md. The held items (S7300 to S7320, voiding or correcting a filing) are Sulimha Durbar's return; LHC's already posts and can be voided. Design only: no code, no migration, nothing on the server, not merged.
- Proposed, not decided: filings become void-only with one active filing a month, totals by rate frozen at filing, "Correct the record" (any month) apart from "Void" and "Amended return" (latest month only), fees typed and never calculated, eight build steps.
- Found: the return cannot post until Sulimha's purchases post (S1450 is never used) and the sales before the go-live date are settled in the ledger. LHC's posting refuses a filed month whose VAT nets below zero (checked by running taxPaymentEntry); LHC's text "The difference goes into the next return" has no code behind it; voiding a paper invoice can race a filing. None fixed.
- Open questions: 19 for the accountant and 4 for the owner, in section 7. Sulimha's first return (Mangsir 2083) is due 9 January 2027.
- Files: docs/design/vat-return-and-fees.md, docs/CHANGELOG.md. No table changed. No tests run (docs only); IRD's site and the VAT Act were not consulted.

## 2026-12-29: design of posting Sulimha's purchases to its ledger (branch design-sulimha-purchases, docs only)
- New: docs/design/sulimha-purchases-posting.md, step 4 of docs/design/vat-return-and-fees.md. Design only: no code, no migration, nothing on the server, not merged.
- Proposed, not decided: an account per line apart from IRD's kind; every bill through S2100 with its payment as its own entry; suppliers shared with LHC's table; late bills post on the next day posted; a correction replaces the bill and the purchase book leaves the old one out; seven build steps.
- Found, none fixed: a bill voided in a later month before its own month is filed is still claimed in that month, so "void and re-enter" gives a wrong return (check Mangsir before 9 January 2027); a typed opening line on S2100 cannot be confirmed (no supplier); Sulimha has no general journal voucher; its posting never picks up a document entered after its day.
- Open questions: 19 for the accountant and 5 for the owner, in section 11.
- Files: docs/design/sulimha-purchases-posting.md, docs/CHANGELOG.md. No table changed. No tests run (docs only).

## 2026-12-29: fix-cancel-twice (branch fix-cancel-twice, from main 0bbce8e; no migration, no SQL, API only)
- The bug, reproduced on a real PostgreSQL 18: two cancels of one order at the same moment both answered 200 and the stock came back twice (1000 -> 1800 instead of 1400). PATCH /orders/:id/cancel read the status, then returned the stock, outside any transaction.
- The fix: the cancel is one transaction holding the order's row (SELECT ... FOR UPDATE), members' rows first as the QR redeem and receipts do. The status check, the correction, the stock, the waste rows, the loyalty give-back, the status and the drawer or card refund commit together. The second request waits, gets the same 400 "This order is already cancelled." and changes nothing (a supervisor's second tap got a 403 before); a failure part-way changes nothing. Two cancels of different orders on one ingredient now both count.
- Same fix, same cause: POST /orders/:id/kots/:kot/cancel (two at once both answered 200; a KOT and the whole order at once gave the KOT's stock back twice, 2000 instead of 1600), and a payment that waited on a cancel can no longer turn the cancelled order into a paid one ("This order was cancelled.").
- Two trivial fixes from the audit: POST /credit-notes/:id/void (two at once took the returned stock out twice: 1400 -> 600 instead of 1000; it now checks the note is still active after the customer's lock) and the school credit note void (two at once put the released money back twice, Rs 8,000 for Rs 4,000; the note's row is locked).
- Shared code: recipesFor, expandRecipeLines and expandUsage take the transaction; moveStockForSold locks its ingredients in id order. Side effects: a cancel's Stock Log rows now name who cancelled, and a zero-quantity row is no longer written.
- Audit, the same request sent twice at once (P = proved on PostgreSQL 18, R = by reading; nothing below was changed):
  - Applies twice, YES: a refund on a paid bill, POST /orders/:id/corrections (P: a full Rs 500 cash refund left the drawer twice in 4 of 6 rounds, and two corrections were written every time; nothing is locked); a TDS deposit for a month (P: the whole month's TDS twice; the SSF deposit reads the same way, R); petty cash payout, cash movement and a bank expense (P); manual loyalty points (P; two equal changes are two changes there); a receipt or supplier payment kept as an advance (P); a part credit note, a part debit note, a part refund (P), up to what is left on the bill; hotel deposits and part refunds, school part refunds (R); moving an order to another table with a merge (R).
  - Applies twice, NO: whole-invoice cancel (customer lock, what is left is read again) (P); receipt or supplier payment that settles the whole bill (the lock, then the open balance) (P); receipt void (P); supplier payment void (P; the second only overwrites who and when); purchase bill create (unique PAN + bill number), purchase bill void, debit note void (row lock) (P); cash voucher (asks within 3 minutes) (P); bill correction (P: the figures are right, a second history row is written); QR loyalty redemption (member's row lock, qrRedeemTx.test.ts); card and QR settlement (unique index settlements_one_active_idx), VAT filing (unique index), expense void, tax payment void, hotel payment void (R).
- Tests: cancelTwice.test.ts (new, 10) and school6c (one more), both added to pnpm test:pg. On the old cancel code 8 of the 10 fail; both credit note voids were seen failing without their fix.
- Tests that failed only under load, by cause:
  - all files: Node closes an idle connection after 5 s, and a test on a loaded machine could reuse it at that moment (ECONNRESET; reproduced 3 times in 7, 0 in 7 after). src/__tests__/setup.ts keeps test servers' connections open; the real server is unchanged.
  - guests3f, customRoles, d1Refunds, sulimhaMirror, and rowHistory (found in the PostgreSQL run): they check results, not speed; the limit is 120 s per test and 180 s per hook (was 20 s and 10 s). guests3f keeps its query count.
  - ordersPerf: "no query per order" is now counted (54 queries for 30,009 orders, at most a page's queries per 5,000) instead of the 30 s limit, which timed the machine (93 s under load); a query per order fails it (30,063). The 1.5 s and 3 s limits on the two calls the screens make stay, on the best of up to 5 tries.
  - helpTickets: the activity line is written after the answer, so the test waits for it (up to 15 s) instead of reading at once.
  - helpGuides (found in the full run): the guide files are read once, not at every look-up.
  - stockCounts: at least 17 Stock Log writers in the code (was 19): the two cancels now use the shared one.
- Runs: both typechecks clean (web not changed, so no web build). Full API suite on PGlite once, on a loaded PC (19.5 minutes): 171 of 176 files passed, 3 skipped, 2 failed: stockCounts (the writer count above) and helpGuides (a 20 s timeout); both fixed and rerun: passed. All six timing files passed in that run. Then pnpm test:pg once with TEST_PG_APP=1 on PostgreSQL 18.4 (57 files): 710 passed, 1 skipped, 3 failed, all in rowHistory (two 20 s timeouts and the test after them); that file alone: 10 of 10, and again after its limit was widened. Neither full run was repeated.
- Open, for the owner: the refund on a paid bill needs a rule for a bill already refunded in full (today a repeat is still recorded as a correction with no cash moved) and a request id, so that a repeat is told from a second real part refund; the same request id would cover petty cash, cash movements, expenses and advances. The TDS and SSF deposits need the month's check inside a locked transaction.

## 2026-12-29: Sulimha's VAT return, steps 1 and 2: status and history of filings, correct and void, the months, the register, the reminder (branch vat-filing-step1; migration 080, not run on the server)
- Migration **080_sulimha_vat_filing_status.sql** (not run on the server): sulimha_vat_filings + status, void_reason, voided_by, voided_at, replaces_id, replace_kind, paid_from, totals; void-only trigger (044's function) in place of insert-only; one active filing a month (partial unique index); accounting_choices + the key vat_reminder_days (25). **db/roles/app_role.sql changed** (sulimha_vat_filings from insert_only to no_delete; still 29 protected tables): re-run it. The owner check stays 29|32.
- API: GET /hotel/books/vat-return/periods, POST .../vat-return/filings/:id/void and .../correct; the return answers totals, record, history; filing freezes the totals and takes paidFrom; every reader of filings (the credit chain, the claim month, the go-live date, the registration day) counts active filings only; voiding a paper invoice takes the same lock as adding one, so it can no longer race a filing. Owner page item H7. Exports: sulimha-vat-filings (new), sulimha-vat-return (totals by kind and rate, VOIDED filings).
- Page access: "Void a VAT filing" and "Correct a VAT filing's record" on Sulimha's accounts (defaults: the admin; the admin and the accountant).
- Web: Hotel > Accounts > VAT return opens on the list of months (the oldest not filed is open), totals by kind and rate, Paid from, Correct this record, Void this filing, History. The old "a filing cannot be changed in the app" texts are gone. New guide docs/guides/hotel-vat-return.md. ?books=vat on the Hotel page opens the tab.
- New: scripts/demo/vat-return-dry-run.mjs (the design's part A), run on a local demo with the app role and in the tests.
- IRD wording: schema overview at 080 (162 tables), pack claims (18 insert-only and 7 void-only tables, the void and correction of a filing); the packs were not rebuilt.
- Decisions: CLAUDE.md, vat-filing-step1. To confirm by the owner: the reminder's 25 days (the design gives none). Open: the design's questions Q1 to Q19 stay as "if no answer".
- Tests: vatFilingStatus (new, 16), sulimhaVat, dbProtectionPg, accountingChoices, accessMatrix's baseline (three new routes), helpGuides. 
- Runs: API and web typechecks exit 0 (`pnpm typecheck` as a whole still stops in scripts/src/seed.ts, bcryptjs and pg missing there, as before this branch); web build once, exit 0. Full API suite once on PGlite, on a PC busy with other suites: 1694 passed, 8 skipped, 4 failed in 3 files (customRoles, guests3f: a dropped local connection; ordersPerf: 40 s against its 30 s limit); the three files passed when run again (45 passed). pnpm test:pg once (TEST_PG_APP=1, scratch PostgreSQL 18.4 on port 5550): 56 files, 708 passed, 1 skipped. Page audit (VAT return and Owner page; admin and accountant; light 3 sizes, dark 2): nothing sideways, under 40 px, unnamed or of low contrast; small text only in older notes (one of them, on the VAT return, put right). Popup check: 18 popups, 0 failing, both themes. The dry run and a click-through (correct, void, reminder, file again, register PDF) on a local demo. After the audit two small web edits (that note's size, the amount paid following the fees in the correction form) were typechecked and built, not audited again.
- Not run: anything on the server; the IRD pack build.

## 2026-12-29 (b): Correct this bill, for Sulimha's purchase bills (branch sulimha-purchase-correct, not merged)
- Step 1 of docs/design/sulimha-purchases-posting.md section 10. Hotel > Accounts > Purchases > **Correct this bill**: the old bill is voided with a required reason and the corrected bill saved as a new row naming it (replaces_id), in one transaction. Both stay in the list ("Replaced by bill ...", "Corrected: replaces bill ..."). Allowed while the VAT return that claims the bill is not filed; refused while a debit note is active; the button is greyed out with the reason.
- **Fixed (6.1):** a Mangsir bill typed with VAT 1,300 instead of 130 and found in Poush, before Mangsir is filed, now claims 130 in Mangsir and nothing in Poush (void and enter again gave 1,430 and -1,300). The replaced bill is in no book: purchase book, Purchase Register, upload file, VAT return.
- **Not changed:** a plain void is still a negative line in the month it is done (it waits for the accountant, Q1). The screen now says so above the list, next to Void on a bill claimed in another month, and in the Void box.
- Access: new page action "Correct a Sulimha purchase bill" (sulimha_bill_correct) on Hotel: Accounts, by default the accountant and the admin, sensitive, dated 2026-12-29 in the bundle editor. A role on a custom bundle only does not get it by itself.
- Migration **082_sulimha_purchase_correct.sql** (not run on the server): one nullable column, a foreign key, a check, a unique partial index. The old row changes only by the existing void, so 070's trigger, the grants and the protected-table counts (29; 29 / 32) stay as they are.
- Files: lib/sulimhaPurchases.ts, routes/sulimhaPurchases.ts, lib/access.ts, web SulimhaPurchases.tsx and PageAccess.tsx, lib/db schema hotel.ts, the guide sulimha-purchase-correct.md, scripts/ird/build_pack.py (wording only), docs/ird/schema-overview.md. Table touched: sulimha_purchase_bills.
- The packs are not rebuilt, so check_pack.py will ask for a rebuild (the overview is at 082, the pack at 079).
- Open: Q1 to the accountant (should a plain void leave its unfiled month too); correcting a debit note is not built; payments following the corrected bill can only be tested once Sulimha has payments (step 3).

## 2026-12-29: sulimha-journal, a general journal for Sulimha and no credit note on a test invoice (branch sulimha-journal, from main ac4811c; migration 084, NOT run on the server)
- Owner's brief 2026-12-29; step 4 of docs/design/sulimha-purchases-posting.md.
- **Journal** (Hotel > Accounts > Journal): balanced lines on Sulimha's accounts with a date and a reason (S-JV), a guest, OTA or supplier where the account needs one, optionally about a purchase bill. Refused: chart not approved, before the books' start, in the future, a locked day, no reason, not balanced, the same journal again within 3 minutes. Reverse once, with a reason; never edited or deleted. The list shows lines, who, when and what reversed it. A line on an account the day's checks compare gets a warning before posting.
- **Permission** "Post a Sulimha journal" (hotel_books sulimha_journal): the admin and the accountant by default, changed in the role editor; posting and reversing. Reading needs View.
- **Paper invoices of the month** beside the form: by VAT rate and by payment, credit notes negative, voids out, VAT that is not the day's rate named. Read only; nothing posts or is filled in from it.
- **Migration 084_paper_invoice_payment.sql**: sulimha_paper_invoices.payment_method (text, empty on old rows, a check on the values). Needed because nothing stored how a paper invoice was paid. The Paper invoices form now asks for it; a line from an older screen is saved without one ("Not recorded"). No app_role.sql change; 29 protected tables and 29|32 unchanged.
- **Credit notes on test invoices** (dated before Sulimha's go-live date, or any while it is empty) are refused with the reason; the button is grey in the bills panel and on Counter sales. A note made earlier on a test invoice is left out of the sales upload file and the VAT return.
- Effect: until the go-live date is set, no hotel credit note can be made at all, so a wrong test invoice stays and its nights cannot be invoiced again in the app.
- Demo seed: the go-live date is set only while its two sample credit notes are made, then emptied; the demo ends as before.
- Files: lib/sulimhaJournal.ts (new), lib/sulimhaPaper.ts, lib/hotelFolio.ts, lib/hotelCounter.ts, lib/reports (hotelRegisters, irdUpload, sulimhaVatReturn), lib/access.ts, routes/sulimhaBooks.ts, routes/sulimhaPaper.ts, SulimhaJournal.tsx (new), SulimhaAccounts, SulimhaPaperInvoices, Folio, CounterSales, PageAccess; guide docs/guides/sulimha-journal.md; tables sulimha_paper_invoices, journal_entries and journal_lines (written, not changed).
- Claude's readings, to confirm: a journal may post while the opening balances are still a draft; no second person approves it; no screen reopens a locked Sulimha day, so a late month's journal is dated on an open day and names its month.
- Tests: sulimhaJournal.test.ts (new, 11, also in pnpm test:pg); hotel2a, fixPack1203 and sulimhaTestInvoices changed for the new rule.
- Runs: both typechecks clean; web build once (before a last wrap fix to the grey button's reason line, typechecked and seen in the browser after it). Full API suite on PGlite once: 1,710 passed, 7 skipped, 0 failed (175 files, 3 skipped). Then pnpm test:pg once with TEST_PG_APP=1 on PostgreSQL 18: 744 passed, 1 skipped, 0 failed (60 files). Page audit (12 pages) and popup check (20 popups) clean in light and dark, and the Journal tab driven at three sizes in both themes: nothing found. The demo was rebuilt from nothing with the new seed.

## 2026-12-29: fix-refund-twice (branch fix-refund-twice, from main ac4811c; migration 083_action_requests.sql, NOT run on the server)
- From the fix-cancel-twice audit: the same money request sent twice (a double tap, a retry after a lost answer, two tabs) was recorded twice.
- A bill already refunded in full is refused: 400 "This bill is already refunded in full (Rs. X). Nothing was recorded." (before, a second correction was written and, for two at once, the cash left the drawer twice). It counts credits and credit notes against the bill's total, and the cash, card and QR money left. The refund is now one transaction holding the bill's row.
- A request number (requestId) for every action the audit named: refund on a paid bill, credit note, receipt and advance, debit note, supplier payment and advance, TDS and SSF deposit, petty cash, cash movement, expense, hotel deposit, refund, kept deposit and credit note, school refund, and moving a bill to another table. By the same code, VAT filing and a part fee discount. The web makes one when the form opens and sends it again on a retry; the server stores it in the action's own transaction (unique per action) and answers a repeat with the first answer. A second real part refund carries a new number and works.
- An older till that sends no number works as before, with the same payloads and answers; nothing is stored about it.
- Two more found on the way: two table merges at once could add the bill twice (both bills are now locked; the second gets "Only unpaid orders can be moved to another table."), and two TDS or SSF deposits at once could exceed the month (what is deposited is read again inside the transaction).
- Tables: new action_requests (action, request_id, fingerprint, username, status, response, created_at; rows older than 30 days are cleared by the app). Technical: no row history, not in the pack's 29 / 32, app_role.sql unchanged. docs/ird/schema-overview.md regenerated (163 tables, migrations to 083).
- Decisions by Claude, to confirm: the same number with other details, or from another login, is refused (409) and not answered with the first result; numbers are kept 30 days; a credit on a cancelled bill is refused too.
- Files: lib/requestOnce.ts (new), routes cash, expenses, taxes, receivables, purchases, school, hotelFolio, orders; lib/db schema action-requests.ts; web lib/requestId.ts and the forms on Orders, Cash Drawer, Expenses, Receivables, Suppliers, Chart of Accounts (tax payments), Hotel, Room Stays and School; guides cash-drawer-petty-cash, expense-add, order-cancel-paid-bill.
- Tests: requestOnce.test.ts (new, 81; also in pnpm test:pg): for each action two at once, a retry, a second real one, an older till, the same number with other details. With the guard switched off, 35 of its 36 double-request tests fail on PostgreSQL 18.
- Runs: both typechecks and the web build pass. Full API suite once on PGlite: 1,780 passed, 7 skipped, 0 failed. Then pnpm test:pg once with TEST_PG_APP=1 on PostgreSQL 18.4 (60 files): 814 passed, 1 skipped, 0 failed. Page audit (28 page views) and popup check (66 popups) at 1366x768 and 390x844 on the changed pages: no popup failing, no low contrast; one small body text place, not from this change. On the demo in a real browser, a saved request whose answer was lost and was sent again: petty cash and an expense were recorded once.

## 2026-12-29: the Accountant questions board (branch accountant-board, migration 081, not run on the server)
- New page **Accountant questions** (group Money, /accountant-questions): the questions for the accountant in English and Nepali, in the admin's order, with why, the kinds of answer, the group, the day needed, "On the next sheet", the status and the answer. The admin adds, edits, moves, answers, retires and brings back; filters by group, status and area. Every change keeps the old version (History and source).
- Table accountant_questions (db/migrations/081_accountant_questions.sql): checks on every list, row history and the TRUNCATE guard, never deleted by the app role (db/roles/app_role.sql changed: **30** protected tables). Not a tax record: the owner check stays 29|32. 53 questions seeded in the migration: VAT-Q1 to Q19, VAT-O1 to O4, CAFE-Q1 to Q30; a second run adds only a missing code and changes nothing.
- Access: grid area "Accountant questions: see them (View), edit them (Edit)": View the admin and the accountant, Edit the admin; the admin can give either to any role.
- Files: the next sheet as PDF and Excel (one A4 page across, tick boxes or a line for each kind of answer) and an Excel of everything, answers included. The PDF embeds Noto Sans Devanagari (assets/fonts, OFL licence) for the Nepali; the other PDFs are unchanged.
- Decisions: "needed by" is the day before the group's date; a code never changes (the seed knows a question by it); answering, retiring or "Not needed" takes a question off the next sheet; VAT-O1 to O4 are on the board as owner decisions; VAT-O1 and CAFE-Q15 are both read as "paper invoices in the app".
- Open: **the Nepali was written by Claude and needs a native reader** (the page and the sheet say so); 080 is not in main (no clash of numbers; the 080 branch also edits app_role.sql and the schema overview).
- Files touched: lib/db schema accountant-questions.ts; API lib/accountantQuestions.ts, routes/accountantQuestions.ts, lib/reportExport.ts, lib/reports/exportDocs.ts, lib/access.ts, lib/activity.ts, lib/activityRoutes.ts, routes/activity.ts, routes/index.ts, scripts/test-pg.mjs; web pages/accountant-questions.tsx, App.tsx, Sidebar.tsx, lib/access.ts; docs/guides/accountant-questions.md; docs/ird (README, accountant-answers, db-role, demo-setup, non-tax-tables, owner-fill-in, pack-claims, schema-overview); the owner-check comments in 056, 057, 059 and 070 (comments only).
- Runs: API and web typechecks rc=0; web build rc=0; full API suite once on PGlite 176 files, 1,697 passed, 7 skipped, 1 failed (ordersPerf's 30 s limit, on a machine shared with other test runs; passed alone, 26.5 s); pnpm test:pg once after it (TEST_PG_APP=1, scratch PostgreSQL 18 on 5560) 56 files, 707 passed, 1 skipped. Both full runs used longer time limits per test (180 s) because of the load. Migration 081 run twice on a database built from the code: 53|17|36|8, 30 protected tables, owner check 29|32. Page audit (4 sizes, admin, accountant, staff, light and dark): no sideways scroll, small text, small touch target or low contrast; it found the next-sheet ticks had no name, fixed after it (the audit was not run again). Popup check light and dark: 10 popups each, 0 failing. The page driven in a browser: add, edit, tick, answer, history, move, retire, bring back, filters, three downloads, the accountant's read-only view; 14 of the seeded questions fit on one page. Not tested: a real printer, Excel opened in Excel itself, the Nepali by a native reader, the IRD pack rebuilt (build_pack.py).

## 2026-12-29 (b): the purchases questions on the accountant board (branch accountant-board, migration 081 edited, not run on the server)
- origin/main merged in (conflicts only in CHANGELOG and HANDOFF, both sides kept). 081 has run nowhere, so it was edited, not followed by a new migration.
- The seed now has 77 questions: PUR-Q1 to Q19 (area Purchases posting) and PUR-O1 to O5 (area Owner, owner decisions) from docs/design/sulimha-purchases-posting.md section 11. Groups by the owner: PUR-Q1 and Q15 before 15 Jan 2027; Q2, Q3, Q8 and Q11 before 13 Feb 2027; the rest later. None is on the next sheet.
- VAT-O1 is off the next sheet (the owner's own question; CAFE-Q15 carries the accountant's half). Proof after the first run: **77|22|55|7** (was 53|17|36|8).
- PUR-Q2 names the 14 accounts in the question itself, because the sheet cannot point at section 2.2 of a document. The Nepali was written by Claude and needs a native reader.
- Files: db/migrations/081_accountant_questions.sql, __tests__/accountantQuestions.test.ts, docs/guides/accountant-questions.md (leave owner decisions off the sheet), docs/design/sulimha-purchases-posting.md (pointer to the board), CLAUDE.md, docs/HANDOFF.md.
- Runs: accountantQuestions, helpGuides, appRoleList and accessMatrix 37 of 37; API and web typechecks and both builds rc=0; 081 run twice on a scratch PostgreSQL 18: 77|22|55|7 both times, no history row added, 30 protected tables, t|f|t. Page audit again (4 sizes, admin, accountant, staff, light and dark): 0 on every check, buttons without a name included (4 before). The seeded sheet is one page. Not run again after the merge: the full suite and pnpm test:pg.

## 2026-12-29: release-2: five branches in one release (branch release-2; migrations 080 to 084, none run on the server)
- Merged from main at ac4811c, in this order: vat-filing-step1 (080), sulimha-purchase-correct (082), sulimha-journal (084), fix-refund-twice (083), accountant-board (081). Every conflict keeps both sides: the access actions and page-access labels (VAT filing void and correct, correct a purchase bill, post a journal), the shared VAT settings lock with the paper invoice's payment method, the VAT return reading only sales that count, the app role's lists, the test list and the documents.
- A Sulimha purchase bill can be corrected once its month's VAT filing is voided: only an active filing closes a month. The code already read it so after the merge; a test now proves it (void a filing, correct a bill of that month, file again).
- Migration 081's seed has 81 questions: CAFE-Q31 (before 13 Feb 2027), JNL-Q1 to JNL-Q3 (before 15 Jan 2027, new area Journal), open, off the next sheet. Proof 81|22|59|7. Their Nepali needs a native reader.
- Final counts after 080 to 084 and app_role.sql: 30 protected tables (17 insert-only, 12 never deleted, row_history), the owner check 29|32, 164 tables. docs/ird/schema-overview.md was made again from a new database, and the IRD pack was built and checked (check_pack.py PASS, with dummy private values, into a scratch folder); pack-claims.json and pack-claims-audit.md follow it.
- Tests changed only because two branches met: requestOnce sets a go-live date (sulimha-journal refuses a credit note on a test invoice), vatFilingStatus runs 082 after 080, helpGuides allows 9 guides on the Hotel page (was 8).
- docs/server/release-2.md: the one server runbook, with the expected output of every step. Its SQL was run as written on two copies at 079 (the 14 Dec server backup brought to 079, and the demo).
- Runs: both typechecks, the API build and the web build (once) rc=0. 080 to 084 twice on both copies: the second run changed no schema and no row. Full API suite once on PGlite: 1,834 passed, 9 skipped, 0 failed. Then pnpm test:pg once (TEST_PG_APP=1, PostgreSQL 18.4 on port 5600): 870 passed, 1 skipped, 0 failed (64 files). Page audit (18 pages, admin and accountant, 2 sizes, light and dark): nothing sideways, under 40 px, unnamed or of low contrast; two 12 px notes on the Owner page, as before. Popup check: 176 popups in each theme, none failing. The VAT dry run passed on the migrated demo copy, with the API connected as sulimhadesk_app.
- Open: a rollback of the API is not safe once a VAT filing has been voided or corrected, or a Sulimha purchase bill corrected (the runbook has the check).

## 2026-12-29: the owner's word on migrations 077, 078 and 079 (docs only)
- Migrations 077_help_tickets.sql (help tickets), 078_user_disable.sql (user disable) and 079_item_discounts.sql (item discounts) have been run on production and on the demo: the owner's word, 2026-12-29 (079 was already recorded on 2026-12-28). No proof numbers were given for 077 and 078 on their own.
- Files: docs/HANDOFF.md (077 and 078 moved out of "Not yet applied on the server"; user-disable's line also said "not merged", and it is in main), CLAUDE.md (the list of migrations run, and the user-disable line). Earlier entries here that say "not run on the server" keep their wording: they were true on their day.
- No code, no migration, no SQL; nothing run on the server by Claude. No tests run (docs only).

## 2027-01-02: release-2 takes main at b5f28f5 (branch release-2; docs only)
- From main: one commit, b5f28f5, the owner's word that migrations 077, 078 and 079 are run on production and on the demo (CLAUDE.md, docs/CHANGELOG.md, docs/HANDOFF.md). No code, no migration.
- Conflicts: docs/CHANGELOG.md (both sides' entries kept) and docs/HANDOFF.md (release-2's lines for 080 to 084 kept under "Not yet applied on the server"; 077 and 078 moved out of it, as main did).
- docs/server/release-2.md checked, not changed: its step 1 already expects 077 to 079 in place and 162 tables; db/ is the same as before the merge, so its counts stand (81|22|59|7, 30 protected tables, 29|32, 164 tables). 080 to 084 are still not run on the server.
- Runs: both typechecks and the web build rc=0; accountantQuestions (it reads HANDOFF.md), appRoleList and ledgerHistory on PGlite: 26 passed. The full API suite and pnpm test:pg were not run: main brought no API code.

## 2027-01-02: reprint-approval: ask for a reprint, the admin approves it (branch reprint-approval from release-2 at 1e4e2bf; migration 085, not run on the server)
- Every role asks to reprint a bill (a reason from a short list, or Other with words); the admin approves or rejects on Reprint requests (menu badge, a count beside the menu button, Dashboard card, filters); the requester then prints that bill, once within 24 hours by default (two new Accountant's choices). Enforced by the server on the café bill's print log and the six hotel prints; the approval is used in the transaction of the log row, with the document row locked. Request numbers (083) on ask, cancel, approve, reject and print; a retry of a print gets the same PDF and uses nothing more.
- Permissions: new area "Bill reprints" (ask: everyone; reprint without approval and approve: the admin). "Reprints" left the locked list; the print log stays on it. Access baseline regenerated.
- Table reprint_requests (insert-only, row history, no TRUNCATE; not a tax record): app_role.sql 31 protected tables; the owner check stays 29|32; 165 tables. Two rows in accounting_choices; custom bundles get View and "Request a bill reprint" on the first run only.
- Files: API lib/reprints.ts, routes/reprintRequests.ts, lib/access.ts, lib/accountingChoices.ts, lib/hotelFolio.ts, lib/hotelSettle.ts, lib/requestOnce.ts, lib/activity*.ts, middlewares/auth.ts, routes orders, hotelFolio, hotelSettle, sulimhaBooks, helpTickets (the 30 s signal carries the counts); web components/ReprintButton.tsx, ReprintsCard.tsx, pages/reprint-requests.tsx, lib/myReprints.ts, lib/printDoc.ts, order-log, dashboard, Sidebar, App, notifications, hotel Folio, CounterSales, PlatformMoney, SulimhaAccounts; ThemeMenu (on a phone only the icon, so Help stays on the top bar).
- Guides: order-reprint updated, reprint-ask and reprint-approve new (Nepali search words; a native reader should check them), print-trouble, order-log-find; manual docs/help/reprint.md. The staff screens have no Nepali labels, so none were added. IRD pack sources and the counts updated, packs not rebuilt.
- Browser check on a scratch demo (API 3310, web 5310, PostgreSQL 5610): ask, approve and print by clicking, for a café bill (staff) and a hotel invoice (reception). Page audit (4 logins, 4 sizes, light and dark): nothing sideways, under 40 px, unnamed or of low contrast; the 12 px notes on the Dashboard and Order Log were there before. Popup check: 11 popups, 0 failing.
- Migration 080 (release-2, run nowhere) edited: its list of accounting_choices keys names 085's two as well, because running 080 again after 085 was refused (found by sulimhaPurchaseCorrect.test.ts; 080, 085 and 085 again then ran clean on PostgreSQL 18.4).
- Runs: both typechecks and the API and web builds (the web once, before two class-name fixes that were typechecked) rc=0. Full API suite once on PGlite (183 files): 1,862 passed, 9 skipped, 13 failed, all in sulimhaPurchaseCorrect.test.ts (the re-run of 080 above); after the fix that file, vatFilingStatus, accountingChoices and reprintRequests pass, the full suite was not run again. Then pnpm test:pg once (TEST_PG_APP=1, PostgreSQL 18.4 on port 5610): 65 files, 911 passed, 1 skipped, 0 failed.
- Open: the browser-built papers have no print log and are unchanged (CLAUDE.md, reprint-approval): the owner decides.

## 2027-01-02: change a payment method from the Order Log (branch change-payment-method, migration 086, not run on the server)
- Order Log > a paid bill > **Change payment method**: one payment or one part of a split, among cash, QR and the card machines, with a reason (Wrong button pressed, Guest paid another way, Card or QR did not go through, Other). The amount never changes. Page action "Change a payment method" (the admin by default). Refused, with the reason on the screen, for a locked day, a closed drawer, a recorded settlement (old or new machine, Sulimha's device settlements too), a tax invoice or VAT bill, a cancelled or refunded bill.
- Table payment_method_changes (db/migrations/086_payment_method_changes.sql): insert-only for the app role, row history, TRUNCATE refused. db/roles/app_role.sql changed: **31** protected tables; the owner check **30|33**; 165 tables. Shown under the bill, in the activity log, in Reports > Tax > Payment method changes (Excel, PDF) and in the IRD audit trail.
- Found while checking and fixed with it: Sulimha's mirror read a bill's machines as they are now, so a reversal after a change would have gone to the wrong device; a change between Sulimha's two machines gives LHC the same lines, so nothing would have been reposted in Sulimha's book; the audit trail's "issued" line would have shown the new method; a settlement or drawer close saved at the same moment could have missed the change (one shared lock now).
- Decisions (Claude's readings, to confirm): a closed drawer refuses every change, also card to QR; a part-refunded bill is refused; a split stays a split even when both parts end on one method; SD-TI numbers are on hotel invoices only, so the café's rule is "has a tax invoice number (TI-) or VAT".
- Reprint: no reprint showed a payment method before. Only a corrected PAN bill's reprint now shows "Payment: ..." and "Payment method corrected on <date>"; a tax invoice's copy never does.
- Open, for the accountant: "May the payment method of an issued VAT invoice be corrected in the records after issue, and how?" (to add on the Accountant questions board; the 081 seed was not changed).
- Files: lib/db schema payments.ts; API lib/paymentMethodChange.ts, lib/reports/paymentMethodChanges.ts, lib/access.ts, lib/activityRoutes.ts, lib/glPosting.ts, lib/sulimhaMirror.ts, lib/reports/exportDocs.ts, lib/reports/irdRegisters.ts, routes/orders.ts, cash.ts, settlements.ts, sulimhaBooks.ts, reports.ts, scripts/test-pg.mjs; web components/PaymentMethodChange.tsx, PageAccess.tsx, reports/IrdRegisters.tsx, pages/order-log.tsx, reports.tsx, lib/cafeReprint.ts; docs/guides/order-change-payment-method.md and three guides that point to it; docs/ird counts, schema-overview.md, scripts/ird (the pack was not rebuilt).
- Tests: paymentMethodChange.test.ts, paymentMethodLedger.test.ts (new, both in pnpm test:pg), a line in requestOnce.test.ts.
- Runs: API and web typechecks and the web build (once) rc=0. Full API suite once on PGlite: 1,858 passed, 9 skipped, 0 failed. Then pnpm test:pg once (TEST_PG_APP=1, PostgreSQL 18.4 on port 5620, 66 files): 892 passed, 1 skipped, 2 failed, both in the new line of requestOnce.test.ts (its reset ran twice at once, and the test helper's GRANT collided: the test, not the app); the test was corrected and the file passed alone, twice on PostgreSQL and once on PGlite (85 of 85); the whole list was not run again. 086 run twice on a scratch PostgreSQL 18: proofs 0, 2, f|f|t and 31 protected tables. Page audit (Order Log and Reports, 4 sizes, light and dark) and popup check: nothing failing, no low contrast; the new popup and report tab measured the same way at 1366x768 and 390x844 in both themes.

## 2027-01-02: release-3: reprint approval and payment method change in one release (branch release-3 from release-2 at 1199ae9; migrations 085 and 086, built, not run on the server)
- Merged in this order with --no-ff: reprint-approval (085), change-payment-method (086). Conflicts kept both sides: docs/CHANGELOG.md in the first merge (the branch had saved it with Windows line endings); in the second, 16 files where both had added a table, a permission or a count (CLAUDE.md, test-pg.mjs, lib/access.ts, routes/orders.ts, PageAccess.tsx, 059, app_role.sql, this file, order-log-find.md and seven files of docs/ird).
- Counts from real databases after 085, 086 and app_role.sql: **32** protected tables (19 insert-only, 12 never deleted, row_history), **166** tables, the owner check **30|33**. reprint_requests joins the tables the check leaves out (a request, not a tax record; without that it answers 31|34); payment_method_changes is counted.
- Change payment method: a change among QR and card machines no longer needs the day's cash drawer open; to or from cash still does. Every other refusal is unchanged (settled machine, locked day or closed month, cancelled, credited or refunded, credit, NC, room charge).
- New setting "Allow payment method correction on tax invoices" (Settings > Accountant's choices, off; in 086). On: the admin corrects the payment record of a tax invoice, with a reason, until the VAT return of the invoice's date is filed; the invoice and its copy never change. Marked "tax invoice" in the history, the activity log, the report and the audit trail (new column payment_method_changes.tax_invoice).
- Default bundles: every built-in role gained View on Bill reprints and "Request a bill reprint"; nothing else changed. "Reprint without approval", "Approve bill reprints" and "Change a payment method" are in no built-in bundle (the admin only); the accountant could not reprint before and still cannot.
- Migration 080's edit proven: release-2.md's steps 5a to 5g give the same answers with the edited file on two databases at 079 (the 14 December backup, and one built from the code); the schema differs in one place, the list of allowed accounting_choices keys, and no row differs. 080 to 086 twice on both: the second run changed nothing, also after the new tables were used.
- Found: the API before release-3 cannot open Settings > Accountant's choices once 085 has run (an unknown key, 500); nothing else is affected (release-2's API run on a database with both tables in use). Fixed here for later releases; in the runbook for the minutes before the deploy and for a rollback.
- Tests: reprintMethodInterplay.test.ts (new, 12, also in pnpm test:pg): the two features together, the races, older tills, disabled logins, permissions. More cases in paymentMethodChange, paymentMethodLedger and accountingChoices.
- docs/server/release-3.md: the server runbook. Its SQL was run as written on both databases at 084. Guide order-change-payment-method.md updated. IRD pack text updated in scripts/ird/build_pack.py; the pack was not rebuilt.
- Runs: both typechecks rc=0; the web build rc=0; the full API suite once on PGlite: 1,921 passed, 9 skipped, 0 failed; then pnpm test:pg once (TEST_PG_APP=1, PostgreSQL 18.4 on port 5630): 957 passed, 1 skipped, 0 failed. In a browser on a scratch demo: ask, approve, print once, refused again; cash to QR; a tax invoice refused, allowed with the setting on, refused after it is off. The page audit and the popup check were not run again.
- To confirm: with the setting on, another role holding "Change a payment method" is still refused on a tax invoice (the admin only). Open, for the accountant: may the payment method of an issued VAT invoice be corrected, and how?

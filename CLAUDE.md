# Cafe Nexus: project guide (read first)

Cafe management system for LHC Cafe & Barista School (Sulimha Durbar, Patan, Nepal). Owner/developer: Mangesh.

## Stack and layout
- TypeScript pnpm monorepo. Frontend: artifacts/lhc-cafe (React, Wouter, shadcn/ui, React Query), deployed to Vercel from GitHub main.
- Backend: artifacts/api-server (Express, built with esbuild to dist/index.mjs). Database: PostgreSQL through Drizzle (lib/db/src/schema/*.ts). Generated API client: lib/api-client-react.
- Many frontend files define their own API_BASE = import.meta.env.VITE_API_BASE and call fetch with the Bearer token from localStorage "lhc_token".
- Roles: admin, supervisor, staff, head_chef, head_barista, accountant. The auth context's role type is narrow, so compare with `(user?.role as string | undefined)`.

## Production
- Server PC (Windows + WSL2 Ubuntu) at /mnt/e/lhc_cafe. API runs under PM2 (cafe-nexus-api), env in artifacts/api-server/.env. PostgreSQL is local, database `cafenexus` (server timezone Etc/UTC). Cloudflare Tunnel exposes https://api.sulimhadurbar.com. Nightly backups go to Google Drive.
- Deploy: push to GitHub, then on the server run /mnt/e/lhc_cafe/deploy.sh (git pull, pnpm install, build api-server, pm2 restart). Pushing to main also auto-deploys the frontend on Vercel, so the API and its SQL must be ready first.
- Migrations are NOT automatic. Write each as db/migrations/NNN_name.sql (idempotent, IF NOT EXISTS). The owner runs it on the server after a backup. Never run SQL against production yourself.
- Migrations run on the server so far: 001_payments_credit.sql (2026-11-22, by the owner); 002_credit_rules_billno.sql (2026-11-24, by the owner); 003_settlements.sql (2026-11-24, by the owner); 004_account_conversion.sql (2026-11-24, by the owner); 005_suppliers_purchases.sql (2026-11-24, by the owner); 006_purchase_bank_account.sql (2026-11-24, by the owner); 007_supplier_payments.sql (2026-11-24, by the owner); 008_debit_notes.sql (2026-11-25, by the owner); 009_sulimha_card_machines.sql (2026-11-26, by the owner); 010_credit_note_kinds.sql (2026-11-26, by the owner); 011_petty_cash_cv.sql (2026-11-26, by the owner); 012_room_stays.sql (recorded 2026-11-27, by the owner); 013_ledger_accounts_journal.sql (recorded 2026-11-27, by the owner; the edited version with journal_entries.revision); 014_ledger_posting.sql (recorded 2026-11-27, by the owner); 015_period_lock.sql (recorded 2026-11-27, by the owner); 016_stock_adjustments.sql (recorded 2026-11-28, by the owner); 017_report_indexes.sql (recorded 2026-11-28, by the owner); 018_report_settings.sql (recorded 2026-11-28, by the owner); 019_hotel_guests.sql (recorded 2026-11-28, by the owner); 020_vat_tds_ready.sql (recorded 2026-11-28, by the owner); 021_tds_payable.sql (recorded 2026-11-28, by the owner); 022_tds_receivable.sql (recorded 2026-11-28, by the owner); 023_input_vat.sql (recorded 2026-11-28, by the owner); 024_tds_receivable_rate.sql (recorded 2026-11-28, by the owner); 025_output_vat.sql (recorded 2026-11-28, by the owner); 026_vat_return.sql (recorded 2026-11-28, by the owner); 027_school_fees.sql (recorded 2026-11-29, by the owner); 028_school_corrections.sql (recorded 2026-11-29, by the owner); 029_payroll.sql (recorded 2026-11-29, by the owner); 030_stock_precision.sql (2026-11-30, by the owner; recorded 2026-12-01); 031_menu_retire_item_removal.sql (recorded 2026-12-01, by the owner); 032_hotel_reservations.sql (recorded 2026-12-02, by the owner); 033_ird_pack.sql (recorded 2026-12-02, by the owner); 034_hotel_folio.sql (recorded 2026-12-02, by the owner); 035_page_access.sql (recorded 2026-12-02, by the owner); 036_access_bundles.sql (recorded 2026-12-03, by the owner); 037_ready_bundles.sql (recorded 2026-12-03, by the owner); 038_hotel_ical.sql (recorded 2026-12-03, by the owner); 039_hotel_service_requests.sql (recorded 2026-12-03, by the owner); 040_hotel_sheet_import.sql (recorded 2026-12-03, by the owner); 041_loyalty_rewards.sql (recorded 2026-12-03, by the owner); 042_stock_counts.sql (recorded 2026-12-06, by the owner); 043_purchase_bill_requests.sql (recorded 2026-12-06, by the owner); 044_hotel_platform_settlements.sql (recorded 2026-12-06, by the owner); 045_hotel_usd_numbers_bundles.sql (2026-12-08, by the owner; recorded 2026-12-14); 046_ledger_books.sql (2026-12-08, by the owner; recorded 2026-12-14); 047_sulimha_chart.sql (2026-12-08, by the owner; recorded 2026-12-14); 048_sulimha_intercompany.sql (2026-12-08, by the owner; recorded 2026-12-14); 049_card_refunds.sql (2026-12-08, by the owner; recorded 2026-12-14); 050_late_arrival.sql (2026-12-08, by the owner; recorded 2026-12-14); 051_hotel_counter_sales.sql (2026-12-13, by the owner; recorded 2026-12-13); 052_event_rewards.sql (2026-12-13, by the owner; recorded 2026-12-13); 053_event_steps.sql (2026-12-14, by the owner; recorded 2026-12-14).
- The dev machine is remote and has no direct DB access.

## Working agreement
- After every task, append an entry to docs/CHANGELOG.md: date, summary, files and tables touched, migration file name and whether it has been run on the server, decisions made, open questions.
- Keep docs/HANDOFF.md accurate: move items from "not yet applied" to delivered, and mark retired features.
- Record any new business decision in the "Accountant's decisions" section below.
- Never mark a migration as run; only the owner does that.
- Never push to GitHub unless asked. Say which tests were run and which were not.

## Rules
- Money is NUMERIC (strings in Drizzle). Times are stored in UTC; the cafe runs on Nepal time (UTC+5:45). The fiscal year is Nepali (BS), invoice numbers look like 2082/83-00001.
- IRD compliance: paid invoices are immutable. No DELETE routes for orders or invoices. Cancelling a paid bill creates a credit note. Void with a reason instead of deleting, and keep audit trails.
- Costs and profit are visible to admin and accountant only (hideCosts middleware strips cost fields).
- Secrets only in .env, never in code.
- After every change: typecheck and build both artifacts, and run `pnpm test` (vitest, artifacts/api-server/src/__tests__, no database needed).
- After a change to API routes, access rules or a migration, also run `pnpm test:pg` against a local PostgreSQL 18 (TEST_PG_URL; never the server). docs/ird/real-postgres-tests.md.
- Tax rates, thresholds and limits are configurable settings or tables, never hard-coded.

## Payments and cash rules
- Payment modes: Cash, QR Payment, Card - LHC Nabil POS (`card_nabil`), Card - LHC HBL POS (`card_hbl`), Card - Sulimha Nabil POS (`card_sulimha_nabil`), Card - Sulimha HBL POS (`card_sulimha_hbl`), Credit. The stored value for QR Payment stays `nabil_qr`; only the label changed. Legacy values `card` and `esewa` count as card.
- Cash drawer and ledger totals are computed from order_payments rows, falling back to orders.payment_method only for orders that have no rows. A split bill (e.g. half cash, half QR) counts each part in its own mode.
- Credit and NC are never cash and never go into the drawer. Credit sales are receivables, not receipts.
- Reports and credit notes (2026-11-27): an active customer credit note (item-wise or cancel) reduces sales on its own Nepal date (note_date), in a separate "Credit notes" column or line, with its VAT. A Wrong-customer move (reissue note) is not a credit and its re-issued invoice is not a second sale: the sale counts once, on the original invoice. Use lib/ledgerData.ts (creditNotesBetween, reissuedOrderIds, creditNoteEffect). Money taken on Sulimha Durbar's machines is shown apart and counts as money received only when its settlement (Sulimha's transfer) is recorded.
- Owner, 2026-11-26: a guest the cafe treats (owner's guest, staff meal, hotel guest until room stays exist) is Complimentary (NC): booked at ingredient cost to Complimentary cost, with the person's name, no payment method. It can be chosen at the POS or at the payment step. A loyalty reward is a discount on the sale, not NC: the payment step has "Reward item (loyalty)", which takes one unit of a chosen item off the bill before any staff % (note "Loyalty reward: 1 x <item>"). A bill that comes to Rs 0 (100% discount) settles with no payment method (stored as payment_method 'none', no order_payments rows); card fees are a percentage of money the machine takes, so Rs 0 has no fee.
- Day boundaries use Nepal time (UTC+5:45), never UTC. An order paid at 11:50 pm Nepal time belongs to that Nepal day. Use lib/ledgerData.ts (nepalDay, dayRangeUtc) for all day calculations.
- Tests are required for: the split-payment drawer total, credit and NC exclusion from cash, and the Nepal day boundary (11:50 pm and 12:10 am cases).

## Accountant's decisions
General
- One invoice per sale and per purchase. No merged monthly bills. Credit sales get their own invoice at the visit and post to the customer's receivable.
- No service charge. No customer surcharge on cards. One cash drawer.
- Sales posting and purchase posting happen the next day (review screens that post a day's data to the ledger, then lock it).
- Staff: 5 people, no SSF, TDS only. Barista school course fees must be in the system.
- Hotel guests apart from loyalty (owner, 2026-11-28, docs/specs/stays-guests-3f.md, migration 019): one customer table with kind 'member' or 'hotel_guest'.
  - **Check-in:** only the name is required. A phone that matches a customer uses that customer (an archived one is brought back); with no phone it is always a new hotel guest, never matched by name.
  - **Lists:** every loyalty list and the public QR page show members only, never an archived customer or Sulimha Durbar.
  - **Promotion:** a guest becomes a member with a phone and an email (admin, supervisor, reception; or by a QR sign-up, promoted_by 'QR sign-up') and keeps their stays, invoices and points.
  - **No delete:** a customer who was never billed (no order, receipt, credit note or journal line) can be archived by the admin or a supervisor; a billed one cannot. DELETE /loyalty/customers/:id archives under the same rule.
  - **Points** (replaces "no loyalty points on stay bills"): a guest earns on the extras they pay for, nothing on an included breakfast, and Sulimha Durbar never earns points or visits. Not retroactive.
  - **History:** every stay has an insert-only history (stay_events), each row written in the same transaction as its change, readable by the admin, accountant, reception and supervisors.
  - **The bill:** reception may print the guest's extras bill (with amounts) for any stay, and sees no other amounts.
- Hotel guests (owner, 2026-11-25; not built yet): Sulimha Durbar is a separate business that pays LHC for its guests' included breakfasts at cost price. A guest's extras (snacks, dinner) are normal sales, paid at the end of the stay. Built 2026-11-26 (docs/specs/room-stays.md, migration 012, run by the owner and recorded 2026-11-27). The owner's answers:
  - the rooms are the tables named 103 ... 402;
  - Sulimha's reception opens and closes stays with its own login (role reception, one per receptionist, Room Stays page only);
  - an included breakfast is billed to Sulimha Durbar at a fixed Rs 800 per person (a setting; VAT added on top once registered), with only menu items marked Breakfast;
  - a breakfast that is not included is an extra at menu prices;
  - extras are credit invoices on the guest, paid at LHC before check-out (cash, QR or card);
  - a guest who leaves with extras unpaid: the admin closes the stay with a reason and the extras move to Sulimha Durbar;
  - no loyalty points on stay bills;
  - LHC's breakfast cost view uses the menu price where a recipe has no cost yet.

Receivables (answers of 2026-11-23)
- Receivables and payables are individual bills. One receipt can settle several invoices, for loyalty customers only.
- Credit days: 15 by default. Credit limit only warns, never blocks, and counts café credit invoices only, never course fees (owner, 2026-12-15). One default limit amount applies to all customers, with an optional per-customer override. The amount is still to be given by the owner; until it is set there is no limit warning.
- Credit notes and debit notes are item-wise (customer and vendor). A credit note reduces the customer's balance; a debit note reduces what we owe the supplier.
- Refunds: avoid them; refund only when necessary (guest satisfaction), and always record a void with a reason.
- Card and QR refunds (G1, owner 2026-12-07; migration 049, lib/cardRefund.ts): cancelling or crediting a card or QR bill asks how the money went back. On the machine (or QR): it stays on the machine's receivable and nets that machine's settlement of the refund day ("refunds to net"), so the fee is worked out on what the bank pays; allowed only while today's takings on that machine cover it (a same-day cancel always), Claude's rule to confirm. By bank transfer (Nabil or HBL): posts from the bank; the machine still pays the bill in full. A credit posts 4900 and its VAT share like D1. The drawer is never touched; refunds are never voided.
- Paid-bill cancel and duplicate orders (owner, 2026-12-10): cancelling a paid bill needs a reason (quick picks: duplicate entered by mistake, wrong table, customer changed mind, or other with text). The correction keeps "Order cancelled after payment — full refund" first, then the reason (the VAT sales book matches the prefix); the reason is also on the drawer or card refund and in audit_log (order_cancelled). A POS order with the same items and quantities as a KOT on the same table (or the same take-away customer) in the last 10 minutes gets 409 "possible duplicate" (who and how long ago); the till asks "Place it again?" and resends with confirmDuplicate. Not checked: QR orders, room tables, missed (backdated) orders, take-away with no customer.
- Month close order (D6, owner 2026-12-07): a month closes only after every earlier month since the ledger start is closed.
- Owner, 2026-11-26: a credit invoice can be cancelled or moved to the right customer from Receivables (admin and accountant). Both are a full credit note; the invoice is never edited or deleted. Cancel asks each time whether the order was not served (then the stock goes back). Wrong customer re-issues the same items as a new credit invoice, dated on the visit day, for the right customer. Only for invoices fully on credit with no receipts allocated.
- Loyalty points on credit sales are earned only when the customer pays (in proportion to what each receipt covers), not at the sale.
- Receipts (receive payment, allocate) can be recorded by the admin, the accountant, supervisors and the head barista, who also takes payments at the counter (owner, 2026-11-24). Voiding receipts, credit notes and credit terms stay with the admin and the accountant.
- Open monthly-account bills (accountant confirmed 2026-11-24): convert each into individual credit invoices, one per visit, where a visit is the same Nepal day and the same table. Invoices are always dated on the visit day, for sales and purchase bills alike. The old monthly bill is closed as "converted" and linked to the new invoices, never deleted. A dry-run report exists (/accounts/conversion-preview); the conversion itself must be previewed and confirmed per customer.

Settlements
- Card and QR settlement is per day. QR settles to the same bank account as Nabil POS. The bank charge is booked as an expense per settlement; no VAT on it.
- QR has no fee. Card machines deduct fees: Nabil POS 2.75%, HBL POS 3% (owner, 2026-11-26: 3% for both LHC and Sulimha HBL POS; was 3.00-3.25%). The fee is a setting (Settlements > Settings), the actual deduction is entered at settlement, warn if outside it.
- Owner, 2026-11-25: there are four card machines. LHC Nabil POS and LHC HBL POS are LHC's own (the old Nabil POS and HBL POS). Sulimha Nabil POS and Sulimha HBL POS belong to Sulimha Durbar, a separate business: their money lands in Sulimha's bank, and Sulimha transfers it to LHC later by bank transfer (into LHC's Nabil or HBL account), less the same fees (Nabil 2.75%, HBL 3.00-3.25%). Until that transfer, Sulimha owes LHC that money. A Sulimha settlement records the date, the amount received and which LHC account received it.

Purchases and expenses
- Purchase bills: supplier PAN mandatory, bill number mandatory, no purchase without a bill. Duplicate check is per supplier: the same bill number from the same PAN is refused. Record supplier credit days when a purchase is on credit.
- Purchase returns are item-wise and vendor-wise, with a debit note.
- Purchases without a bill (Build 13 A2, owner 2026-12-21 with addendum 1; migration 064; replaces "no purchase without a bill" for LHC stock bought for cash): a cash voucher (kind cash_voucher on purchase_bills) paid from the drawer's petty cash, in the drawer's CV series (gap-free, shared with payouts), no PAN, VAT or TDS; where or from whom is required (free text or a supplier); the reason from a list (Market seller gives no bill, Small seller, not registered, Bill lost, Other with words); Dr inventory, Cr 1100; voided and re-entered, never edited; not in the Purchase register, the VAT purchase book or the IRD export. Warnings never block: a reason above Rs 5,000, the business-cost warning above Rs 25,000 (admin settings), "No VAT can be claimed" while VAT is on. Actions cash_voucher_add and cash_voucher_review (the accountant; the review tick is logged). Kitchen and drinks roles send it for approval like a bill. No slip photo (purchase bills have no attachments). Build 13b (owner, 2026-12-21; migration 065): the database refuses a bill or bill request without a supplier unless it is a cash voucher; the same seller's vouchers of one day are added up and warned (with the sum) above the cash payment limit, and flagged "Same seller, same day" in the monthly list; the same person saving the same voucher again within 3 minutes is asked first (409, Save anyway); a voided voucher cannot be reviewed.
- Stock count cycle (Build 13 A1, owner 2026-12-21; migration 064): per department a cycle (default 15 days) and a gap (default 12 days); an item counted less than the gap ago shows "Next count from <BS date>"; past the cycle it is overdue. Counting again early asks for a reason on the screen (the API accepts it without one, as the older count tests do); the reason is in the count's note and the activity log. Changed with Approve on that department's stock. Posting, approval and valuation unchanged.
- Closing the cash drawer (Build 13 A3, owner 2026-12-21): its own action drawer_close, held by the accountant, supervisor and head barista; opening, payouts and movements are Add; reopening and the opening cash stay the admin's. Closing writes the drawer day only; the short or over posts to 7050 when the day is posted.
- Purchases and expenses other than petty cash need a bill: no bill, no purchase or expense. Cash expenses are recorded on a CV (cash voucher) with the bill number and, where the supplier has one, the PAN. Petty cash paid from the drawer follows the owner's 2026-11-25 rule below (its own CV number; the bill number is optional).
- Owner, 2026-11-25 (replaces "no bill, no payout" for petty cash; built 2026-11-26, migration 011 run 2026-11-26): petty cash often has no bill. Every petty cash payout gets its own CV number (cash voucher, printed and signed); the bill number is optional and recorded when there is one. The CV series is shared with suppliers paid in cash from the drawer. Without a bill, the payout must say who was paid or what it was for (Claude's rule, to confirm).
- Owner, 2026-11-24 (docs/specs/step2-suppliers.md): purchases of stock are entered only as purchase bills (the quick one-ingredient "Record purchase" is closed). One supplier record per PAN. A bill paid when bought is paid from the cash drawer (refused if that drawer day is closed), by cheque or by online transfer; cheque and online bills record which bank account paid (Nabil or HBL). Items not kept in stock stay on Expenses, with a bill number, until vouchers. The bill form's supplier dropdown fills in the PAN/VAT number and credit days, which can be edited on the bill.

Vouchers and period lock
- Vouchers: RV (receipt voucher, money received from customers), CV (cash voucher, for cash and petty-cash expenses), JV (journal voucher), PV (payment voucher). Purchases and payments have separate series (purchase journal PJ and PV). Prefixes are editable.
- Period lock: a posted day locks 2 to 3 days later (configurable). Each Nepali month is closed at its end.

VAT, TDS and CBMS
- VAT: 13% added on top of menu prices. The cafe is NOT VAT registered yet, so build VAT behind a switch that is OFF until registration (with a start date). Course fees will carry VAT once registered; they are paid in advance; refunds are rare.
- TDS: 1% on salary; 15% on payments to individual service providers with a PAN bill; 1.5% on VAT bills from service providers.
- Salary TDS: 1% is applied to every staff member's whole salary (annual income is under NPR 10,00,000). Rate and threshold live in a configurable table so they can change if a staff member's income ever crosses the limit.
- CBMS: keep IRD-ready fields and an outbox only (toggle off by default). The owner will apply to IRD first and supply test credentials later; do not sync until then.

Chart of accounts
- Chart of accounts (accountant approved 2026-11-24; he will tell the owner if more accounts are needed). Based on the owner's template (the COA picture in docs/specs/), adapted for Nepal. Postable accounts: 1100 Cash on Hand; 1200 Bank - Nabil (QR and Nabil POS settle here); 1210 Bank - HBL (HBL POS settles here); 1250 Card receivable - Nabil POS; 1260 Card receivable - HBL POS; 1270 QR receivable; 1300 Accounts Receivable (control, customers are the sub-ledger); 1350 Advances (supplier and staff); 1400 Inventory - Kitchen; 1410 Inventory - Drinks; 1450 Input VAT; 1600 Equipment and furniture; 2100 Accounts Payable (control, suppliers are the sub-ledger); 2200 Output VAT payable; 2250 TDS payable; 2300 Salary payable; 2350 Advance course fees; 2360 Customer advances; 3000 Owner's capital; 3100 Drawings; 3200 Retained earnings; 4000 Food sales; 4010 Beverage sales; 4100 Course fees; 4200 Other income; 4900 Sales returns (credit notes); 4950 Discounts allowed; 5000 Ingredient consumption - Food; 5010 Ingredient consumption - Beverage; 5100 Waste and spoilage; 5200 Complimentary (NC) cost; 5300 Operating consumables; 6000 Salaries, 6100 Rent, 6200 Electricity and water, 6300 Telephone and internet, 6400 Stationery, 6500 Fuel and gas, 6600 Insurance, 6700 Repairs and maintenance, 6800 Advertising; 7000 Bank and card charges; 7050 Cash short/over; 7100 Other expenses. Header accounts (Assets, Liabilities) are totals and not postable. Vehicles and Bank Loan are left out. Food and beverage income are separate. Input and output VAT accounts exist from day one but stay unused until VAT registration. Depreciation is postponed by the accountant (2026-11-24): equipment is carried at cost for now, with no depreciation accounts or entries. Add accounts 1650 Accumulated depreciation and 6850 Depreciation expense when he asks.
- Posting rule (owner, 2026-11-24; docs/specs/step2-suppliers.md section 13): purchases post to 1400 Inventory - Kitchen / 1410 Inventory - Drinks (credit 2100, 1100, or 1200/1210 by how they were paid), and only consumption posts to 5000/5010. Expense rows booked by purchase bills (expenses.purchase_bill_id) or by the old Record purchase (expenses.inventory_item_id) must never be posted as costs again.

Step 3 decisions (accountant and owner, 2026-11-27)
- Add accounts: 1280 Receivable - Sulimha Durbar (card collections), 4020 Hotel breakfast income, and (to confirm with the accountant) 7110 Petty cash, no bill. Hotel breakfast invoices post income to 4020.
- Hotel breakfast invoices must show the guest's name, the room and the number of breakfasts.
- Petty cash without a bill is allowed (local vendors); it posts to its category's expense account and is flagged "no bill" for review.
- Opening balances: editable with an audit trail until the owner confirms them; marked as dummy until then. Receivables, payables, inventory and cash are filled from the system's own figures where they exist; banks, equipment and equity are typed in; equity balances the entry.

Step 3 answers (owner and accountant, 2026-11-27, confirmed for the ledger plan in docs/specs/step3-ledger.md)
- Opening balance difference goes to 3050 Opening balance equity (to be cleared into 3200 by the accountant later).
- Ledger start date: Poush 1, 2083 BS (confirmed with the accountant). Nothing before it posts.
- Each menu category is marked Food or Beverage; sales post to 4000 or 4010 by the item's category, consumption to 5000 or 5010 the same way, and inventory is credited 1400 or 1410 by the ingredient's department.
- Receipts "by bank", drawer deposits and expenses paid by bank transfer or cheque record the bank (Nabil or HBL).
- Supplier advances stay on 2100 as a negative supplier balance; the balance sheet (step 4) may show them as an asset.
- VAT bills are stopped while the cafe is not VAT registered.
- Period lock: 3 days after posting (a setting; the accountant may tighten it to 2). The accountant closes each Nepali month; only the admin reopens a day or a month, with a reason.
- One journal entry per invoice (not a daily summary).
- "Other cash in/out" accounts: 4200, 7100, 3000, 3100.
- Stock count differences post to a new account 5150 Stock adjustment (not 5100 Waste and spoilage).
- Changes to a document after its day is posted: reverse the original and post the corrected entry on the day of the change.
- Expense category to account defaults (accountant reviews on the Chart of Accounts screen): ingredient categories to 1400/1410 (milk and dairy to 1400), packaging, other consumables, cooking gas, cooking oil and cleaning supplies to 5300, electricity and water to 6200, salaries to 6000, rent to 6100, internet and telephone to 6300, equipment repairs to 6700, laundry, pest control and other administrative to 7100, bank and card charges to 7000. An unmapped category blocks posting.

Step 4 decisions (owner, 2026-11-27, docs/specs/step4-reports.md section 9; all 15 recommended answers approved)
- Statements are vertical (revenue, cost of sales, gross profit, expenses, net profit; assets, liabilities, equity), not T-form.
- No depreciation lines for now; equipment shows at cost with a note. Accounts 1650 and 6850 are added when the accountant asks.
- Equity shows Owner's capital, Less: Drawings, Opening balance equity (on its own line until cleared to 3200), Retained earnings, Current year profit. Drawings are never an expense.
- Cash short/over (7050) is one net line in operating expenses.
- Stock adjustments (5150) are a line in cost of sales after Waste, shown even when zero.
- Operating consumables (5300) are in cost of sales as "Other direct costs".
- Supplier advances (debit balance on 2100) show under assets, and customer credit balances on 1300 are added to Customer advances under liabilities. The ledger and statements keep them on 2100 and 1300 as posted.
- Comparison (question 8, owner 2026-11-27): the P&L shows this month, last month, change in rupees and %, fiscal year to date, each with % of net sales, plus a key ratios block (gross profit %, food cost %, beverage cost %, salaries %, prime cost %); the same month and year to date of last year are added from Poush 2084. The Balance Sheet shows this month end, last month end, change and the fiscal year start. A change is highlighted only when above 20% and above Rs 1,000 (both settings), coloured by good or bad. The columns are a config in lib/reportLayout.ts. No budget column yet.
- Discounts and credit notes are deductions from gross sales (Gross sales, less Discounts, less Sales returns, equals Net sales). NC cost stays in cost of sales.
- No bank reconciliation in step 4 (the Bank Books show the ledger side with references).
- Latin digits with lakh grouping, BS month names in English letters, in the screen, Excel and PDF.
- No fiscal-year closing entry in step 4; the Balance Sheet computes earlier years' profit into retained earnings. The accountant decides at the first year end (Ashadh 2084).
- Reports show posted figures only, with a "Posted up to" line and a warning for unposted days.
- Hotel breakfast (4020) and course fees (4100) are their own revenue lines.
- Exports (owner, 2026-11-28, docs/specs/step4c-exports.md section 10):
  - Every report downloads as Excel and PDF, built on the server from the same functions as the screen. The header block reads "Legendary House Cafe & Barista Coffee School", "Sulimha Durbar, Patan · PAN 194139113".
  - A name the PDF's standard font cannot draw (e.g. Devanagari) shows as "(name in Excel)" with the customer or supplier number; Excel keeps every name as typed.
  - Excel's lakh commas come from the PC's region setting: the accountant's PC is set to English (India).
  - No carried-forward totals at the foot of each PDF page: the column headings repeat on every page and the totals are on the last page.
  - A PDF over 3,000 rows drawn (lines plus heading and total rows) is refused, because the PDF is laid out on the server's main thread; Excel has no limit (4c-fix, 2026-11-28).

Step 5 decisions (owner, 2026-11-28, docs/specs/step5-vat-tds.md section 11; VAT and TDS plan)
- **Rates:** every rate and threshold is an editable table row (tax_rates, tds_types), edited by the admin and accountant. The researched starting values are UNVERIFIED and are replaced by the accountant's confirmed figures:
  - VAT 13%;
  - TDS on a service with a VAT bill 1.5%, with a PAN bill 15%;
  - TDS on a contract 1.5% above NPR 50,000;
  - TDS on salary 1%.

  Rent TDS (10%) stays inactive until the accountant decides between TDS and the local rent tax.
- **The switch-on date:** VAT is switched on from a date that is today or later (never a past date). Each document gets VAT by its own date; documents before the date never do; a credit note follows its invoice.
- **Sales:** VAT 13% on top of menu prices, once per bill, rounded to the paisa. Every bill is a full tax invoice; the buyer's name and PAN print when given. Complimentary (NC) carries no VAT (no deemed supply).
- **Breakfast:** the included breakfast to Sulimha Durbar is Rs 800 + 13% = Rs 904 a person, with Sulimha's PAN on the invoice.
- **Input VAT** is claimed only on VAT bills dated on or after the switch-on date; earlier VAT stays in cost.
- **TDS LHC withholds** (2250) is recorded by the admin and accountant only, needs the payee's PAN, and is deposited with a tax payment voucher.
- **TDS a customer withholds from LHC** goes to 1460 TDS receivable (advance tax), with the certificate number. Sulimha Durbar does withhold TDS on its payments. 2270 Income tax payable is added inactive for the year-end set-off.
- **The VAT return:** it follows the accountant's IRD columns when he gives them. Deadlines (the 25th of the next BS month) are shown as reminders only.
- **CBMS** stays last on the roadmap; the owner says when LHC applies to IRD.
- **TDS base (Part 5b, Claude's reading, the accountant must confirm):** a setting, ledger_settings.tds_base. The default 'excl_vat' takes TDS on the amount before VAT when the bill is a VAT bill, otherwise on the amount; 'incl_vat' takes it on the whole amount. Rounded to the paisa, half away from zero; net paid = gross - TDS.
- **TDS rules (Part 5b):**
  - never on petty cash or a supplier paid from the drawer, and never on a goods supplier;
  - the contract type counts the same PAN's payments of the 10 days before under the same type;
  - a rate the accountant has not confirmed is allowed with a warning, and changing it asks for confirmation again;
  - a TDS deposit can never be more than is still to deposit for the month (a fine or interest is an expense).
""" + LIMITS + """
- **TDS a customer withholds (Part 5c, owner 2026-11-28):**
  - a receipt's amount is the money received, and its TDS is extra; the receipt settles both, and allocations cover both;
  - TDS is only on cash or bank receipts, and no more than the invoices the receipt settles;
  - only the admin and accountant enter it;
  - the certificate reference may come later ("waiting for certificate"), and adding it changes no posting;
  - the TDS amount is never edited (void and re-enter);
  - posting: Dr money, Dr 1460 (customer), Cr 1300 money + TDS (customer);
  - the TDS part counts as paid for points;
  - year end: the accountant sets 1460 against income tax with a JV (not automatic).
- **Input VAT (Part 5d, owner 2026-11-28):**
  - input VAT is claimed only on a VAT bill dated on or after the VAT switch-on date (vatActiveOn in lib/taxes.ts); before that, and on every PAN bill, the VAT stays in cost;
  - the decision is frozen on the document (input_vat_claimed); posting never reads the live settings;
  - an expense's flag is recomputed only when its date, bill type or VAT changes;
  - a bill is voided and re-entered, never edited;
  - opening bills never claim, and debit notes follow their bill;
  - a claimed bill's stock costs the amount before VAT, and needs the supplier ticked VAT registered.
- **Output VAT (Part 5e, owner 2026-11-28, approved as recommended):**
  - menu prices are VAT-exclusive; VAT (the rate in force, 13%) is added once per invoice on the bill after discounts, rounded to the paisa;
  - it is charged only when VAT is in force on the payment day, worked out by the server, and frozen on the order with a tax invoice number (its own series TI-<FY>-00001, gap-free, taken in the payment);
  - NC carries no VAT and no tax invoice; a Rs 0 bill gets a tax invoice with Rs 0 VAT;
  - corrections are credit notes that follow the invoice's frozen VAT; a cancelled invoice keeps its number;
  - switching on: admin only, with the VAT number, a start date today or later, the rate confirmed by the accountant, and "SWITCH ON VAT" typed; switching off ("SWITCH OFF VAT") affects only bills paid after it.
- **The VAT return (Part 5f, owner 2026-11-28, approved as recommended):**
  - filed (TX vat_payment) only for a closed month, in order, once a month, for the full payable to the paisa (5f-fix); a nil or credit month at Rs 0;
  - Dr 2200 (output cleared), Cr 1450 (input used), Cr bank (paid);
  - a credit carries forward until used;
  - the VAT of a moved sale stays with the first invoice; a cancel in the same month is nil, a later cancel or void is negative in its own month;
  - a filed month is never rewritten.
- **Course fees (step 6, owner 2026-11-28, docs/specs/step6-course-fees.md, all recommended answers approved):**
  - students are customers of kind 'student' (a member who enrols keeps their record);
  - courses have batches, and admission makes one fee invoice (FI-) for the whole fee, with instalments as due dates only;
  - the income goes to 2350 Advance course fees and is earned into 4100 over the course days, at each BS month end and at the batch end;
  - VAT is a setting per course (taxable 13% by default; exempt if the accountant confirms; UNVERIFIED), frozen on the invoice, with a TI- number when taxable and VAT is on;
  - an optional sponsor is billed (its TDS as in 5c);
  - discounts and scholarships: admin only, with a reason;
  - withdrawal: a credit note (FC-) for the days not given; refunds (RF-) by the admin and accountant;
  - no points on fees, no late fees, no attendance;
  - roles: courses and batches admin and head barista; admit admin, supervisor and head barista; fees the receipt roles.
- **Earning course fees (Part 6b, owner 2026-11-29, approved as recommended):**
  - each admission's fee before VAT (the course part by calendar days given, the "at the end" charges on the end day) is earned on each BS month end, each batch end, and the day of an invoice made after its batch ended;
  - the entry is "earned to date less earned before" (Dr 2350 / Cr 4100, journal FR), so a late admission or a batch-date change is settled on the next earning day, never in a posted or locked day;
  - a cancelled batch keeps earning until 6c's withdrawal or cancel (6c: a batch cannot be cancelled while a student is still admitted).
- **Withdrawals, credit notes and refunds (Part 6c, owner 2026-11-29, approved as recommended; docs/specs/step6-course-fees.md 14.11):**
  - withdrawal (admin, accountant) stops the earning at the last day taught; the days given stay earned;
  - the fee credit note FC- credits by default the fee not given plus its VAT share. Another amount needs a reason: more takes earned days (Dr 4100), less is earned at the next earning day;
  - cancel before the start credits the whole fee; a discount after admission is admin only;
  - a note beyond what is owed releases the receipts' allocations (newest first) as the customer's credit;
  - refund RF- (admin, accountant): from one receipt's unallocated money, from the drawer (CV) or a bank; never from a receipt with TDS (the accountant uses a JV); a refund is voided by the admin only;
  - void of a fee invoice (admin): only with nothing paid, no credit note and nothing earned; the numbers stay as cancelled;
  - void of a credit note (admin): only if no refund was paid from the money it released;
  - completion: admin or head barista, on or after the batch end, with an optional certificate;
  - journals FN (credit notes) and FD (refunds); the FC and RF series stay gap-free.
- **Payroll (step 7, owner 2026-11-29, docs/specs/step7-payroll.md sections 10 and 11):**
  - employees are kept apart from app logins, and there could be more than 5;
  - everyone is paid monthly;
  - the owner is not on payroll (drawings);
  - LHC is not registered with the SSF, so SSF is off for every employee and gratuity (8.33% of the basic, UNVERIFIED) is provided instead;
  - overtime is priced by LHC: hours × the rate entered on the payslip;
  - TDS on salary uses the editable slab table (1% in the first slab);
  - the Dashain allowance is one month's basic, prorated, when chosen;
  - no tips, no leave balances;
  - fines are admin only, with a reason;
  - the admin approves (and edits salaries); the accountant prepares drafts and records payments and deposits;
  - unconfirmed rules block approval;
  - the first payroll month is Poush 2083, and from it "Employee salaries and wages" expenses are refused;
  - cafe staff post to 6000 and trainers to 6010;
  - the payroll posts on the BS month's last day (journal PY), which cannot post before the payroll is approved or marked "no payroll";
  - salary payments use journal PP and advances AD;
  - fines go to 4200 (the accountant to confirm).
  - a mistyped salary row no approved payroll used is corrected by the admin with a reason (audited, drafts refresh); a row an approved payroll used is replaced from a later date and the difference paid as arrears (owner, 2026-12-15).
- **Room stays (owner, 2026-11-29):** a guest name typed wrong at check-in is corrected on the open stay. Only a hotel guest is renamed this way (a member is changed on the Loyalty page), never once a tax invoice is in that name, and the stay history records it. Stays-fix (2026-11-30): a guest record shared with another stay (same phone) is never renamed; this stay moves to a new hotel guest with the new name (the phone, email and points stay on the original), refused once this room has paid extras or a printed bill (use Wrong customer). Check-in asks before putting a phone already on an open room on a second room.
- **Menu items and removals (owner, 2026-11-30, migration 031, approved as recommended):**
  - an item never sold is deleted for real (admin, supervisor); a sold item is retired instead, admin only, with a required replacement item (a link for reports, no price or recipe copied) and a reason. It leaves the POS, QR menu, Menu page and menu warnings; old bills, the Order Log, reports, costs and the ledger keep it. Not while it is on an unpaid order. The admin can bring it back.
  - a recipe ingredient's quantity and waste are changed in place in the Recipes dialog (click the amount), with Menu edit, as the route already allowed (owner, 2026-12-10);
  - single items (or part of a quantity) come off an unpaid bill: admin, supervisor and head barista, with a reason. Only the admin takes the last item off a KOT; a whole KOT is cancelled by the admin only, and Cancel KOT always puts the stock back.
  - "Was it already made?": no puts the ingredients back in stock; yes leaves them used as waste (a Waste Log row with no order, posted to 5100).
  - removals and KOT cancels of the day show per person on the admin's Owner page (not in the email).
- **Hotel (step 10, owner and accountant 2026-12-01, docs/specs/step10-hotel.md v2):**
  - **Rooms:** Heritage Twin 103, 105, 106 (2); Heritage Queen Deluxe 104 (2); Heritage Family Room 201, 203, 303 (3); Heritage Deluxe Room (king) 202, 302 (2); Durbar Suite 301, 401 (2); Legendary Suite 402 (2). Names are editable. Guests are capped by the type's pax; the admin may allow one extra bed.
  - **Sulimha Durbar:** Sulimha-16, Pimbahal, Patan. PAN 108826304 (a setting, set by migration 034); VAT registration is expected soon.
  - **Rates and VAT:** no service charge. Rates are the final price, each with "includes VAT". After registration the rate stays and its VAT = amount × 13 / 113 (A8, confirmed).
  - **Room price vs extras (owner, 2026-12-11):** ALL room prices include 13% VAT (OTA, agency, direct, walk-in); rates, nights and typed booking rates stay "includes VAT". Only extras (any charge item or typed folio charge) get VAT on top: they default to "+ VAT" ("Amount includes VAT" when ticked). The room invoice holds the room nights only; the extras go on their own invoice ("Invoice extras", same SD-/SD-TI- series; while VAT is on the desk chooses "Add 13% VAT on top" (default) or "These amounts already include 13% VAT"; with VAT off nothing is added; buyer as on the room invoice). Commission = the channel's % of the room invoice only (VAT inside, after credit notes), never the extras; the OTA's share = the invoiced room nights. Check-out needs the extras invoiced ("Invoice the extras first"); the balance due covers both invoices. The admin's one-time "Mark all charge items as + VAT" (charge items only, counts first, audited, refused once a tax invoice exists). While VAT is on, the folio estimate counts 13% on every pending extra (the default at issue), whatever the line's flag. After check-out only the admin adds a charge or discount, with a reason (audited); it is invoiced as extras and paid or recorded as owed (owed-by now also works on a checked-out booking).
  - **Counter sales (owner, 2026-12-11; migration 051):** a hotel invoice without a booking for people who are not guests (souvenirs etc.), Hotel > Counter sales & cash. Reception (and the admin) sells; the accountant and the admin view, print and credit. Same SD-/SD-TI- series and PDF; VAT choice as the extras invoice (quick items keep their + VAT mark per line). Paid in full at the sale on Sulimha's modes only (cash, Nabil/HBL POS and QR; hotel_payments.invoice_id); the invoice is the receipt. Credit note = refund at once to one payment (cash in cash; card/QR on the machine while today's takings cover it, else bank Nabil/HBL). Sulimha's book: Dr money / Cr S4100 + S2200; credit Dr S4900 + S2200 / Cr money. No stock tracking.
  - **Owner requests (2026-12-13):** Receive payment per open invoice (the receipt dialog preset to that invoice, up to its balance). Cancel bill in the Order log: the admin any open day, a supervisor today's paid bills only, no button on a posted or locked day; "possible duplicate" = same Nepal day, same café table or take-away customer, identical items, within 10 minutes. Stock by date by menu item (its sale movements and per-ingredient totals). Confirmed openings (LHC, Sulimha): the admin reopens to correct (reverse on the start date with a reason and audit, edit, confirm again), refused once the start day is locked or its month closed.
  - **Quick fixes (owner, 2026-12-13):** the admin changes a drawer day's opening cash with a required note, open or closed, never once the day is posted or locked or its month closed; old/new, who, when and the note in audit_log (cash_opening_changed) with a history on the drawer; expected cash and a closed day's difference follow; staff roles see it only. The QR welcome popup shows the active reward levels and the points rule from the server (RS_PER_POINT, one point per Rs. 10 before VAT; a code constant, not a setting).
  - **Bills panel (owner, 2026-12-13):** one "Bills" panel per stay (from a booking in Rooms, Calendar, Reservations and the stay page): Room bill, Extras bill and Café bills (LHC's, never on Sulimha's invoice) with number and state, Issue, Print/Reprint (rules unchanged); one primary button (Add extras > Issue room bill > Issue extras bill > Take payment > Check out) naming what blocks check-out; Print all = each bill its own document and print-log line, one print window per click; the Guest statement lists all three with sellers and totals and says NOT A TAX INVOICE. No "folio" in its labels.
  - **Hotel page layout (owner, 2026-12-13):** four sections (Front desk, Money, Books, Setup) with their tabs underneath (lib/hotelNav.ts; same access per tab); Bookings = Calendar | List, Guests = In house | Past stays | All guests; old tab links still work; Today is the home screen (cards Arrivals, In house, Departures, Bills to issue, Unpaid); one status look (components/hotel/Status.tsx); no "folio" in labels.
  - **Events rewards (owner, 2026-12-13; migration 052, run 2026-12-13):** a Reel (views) or Post (likes) on Facebook, TikTok or Instagram that tags LHC and mentions "Legendary House Cafe at Pimbahal", goal within 3 weeks; counts of one post add up across platforms; the highest reward reached; each reward once per person (loyalty member by phone); a link once by anyone. Staff verify (three checks, a screenshot) and give the free item on the bill like the loyalty reward item (a discount); the admin edits rewards and rules and voids with a reason. The QR page reads the rewards and rules from the server.
  - **Housekeeping (reception):** Start, Done, Ready, with who and when logged. Check-out makes a room Dirty, and it never becomes Ready by itself. Clean before check-in is on (a supervisor or the admin overrides with a reason). The housekeeping role exists but is not used.
  - **Times and bookings:**
    - check-in 1 PM and check-out noon (settings); no-shows are marked by hand;
    - late check-in (owner, 2026-12-08; migration 050): a booking stays "Arriving tonight" with Check in until "Arrivals stay due until" (a setting, default 12:00 noon the next day, Nepal time); after it, "Did not arrive", where it can still be checked in late (same ID, cleanliness and one-transaction rules) or marked a no-show (which releases its nights; refused before the cut-off). A no-show is reinstated within 24 hours only if its nights are still free (its nights and rates come back; a reservation event is logged). Nights are charged from the booked arrival date;
    - a cancelled booking's or a no-show's deposit is kept or refunded by the admin or a supervisor, with a reason (v3; income only in H2b);
    - the collect model is stored per booking, with the channel's default;
    - inspection is off, and there is no paid channel manager.
  - **OTAs and agencies** are channel rows, never LHC customers.
  - **Sulimha's money:** it has its own banks, four devices (Nabil POS, HBL POS, Nabil QR, HBL QR) and its own cash box (S-chart in the plan, with QR receivables per bank and an exchange difference account).
  - **USD (A6):** foreign guests are quoted in USD at the NRB **selling** rate of the **invoice date**. NRB's free API is fetched daily, and the accountant enters a day by hand with a reason. A missing day uses the latest earlier rate, flagged "carried from <date>". Invoices always show NPR, with USD and the rate frozen as information.
  - **Café extras on the room bill (A7):** the payment step will offer Add to room bill or Pay now (visitors pay now). Until the guest pays at the hotel desk, the bill is an open room charge: stock is used at order time, but it is not a sale. When the guest pays, LHC's tax invoice names Sulimha as the buyer, with VAT and the TI number frozen then. A guest who leaves without paying is invoiced to Sulimha. Sulimha settles with LHC on the accountant's schedule (default monthly). Open points A7a to A7e.
  - **Sulimha's books:** kept in this app with the book approach and a separate Sulimha Accounts page. They include expenses, suppliers, fixed assets and payroll (payroll built last). They start on **1 Magh 2083 (2027-01-15)**, with opening balances as at 2027-01-14 (owner, 2026-12-07: 2027-01-14 is 30 Poush). The date is stored and not enforced until H2b; earlier hotel documents are kept but never posted.
- **Hotel H2a (owner, 2026-12-02, docs/specs/step10-hotel.md v3):**
  - Sulimha's series: SD-2083/84-00001 (invoice, before its VAT date), SD-TI- (tax invoice, from it), SD-CN- (credit note), SD-RC- (receipt); gap-free in voucher_sequences.
  - VAT comes out of the final rate (amount x 13/113, to the paisa, per line); a rate without VAT gets 13% on top; none before Sulimha's VAT date. Sulimha's VAT switch is the admin's, like the café's.
  - Payment modes: cash, Sulimha Nabil POS, Sulimha HBL POS, Sulimha Nabil QR, Sulimha HBL QR, bank transfer (the receiving bank, Nabil or HBL, per payment), OTA collect, agency credit. An OTA-collected booking's invoice names the guest; the platform's share is a payment against the channel (a receivable; accountant to confirm).
  - Café extras: unchanged (credit bills on the guest, paid at LHC); the folio shows them only. "Add to room bill" is deferred.
  - Guest ID optional on a booking. Owner, 2026-12-07 (replaces "for every foreigner"): at check-in the main guest's ID (type and number) is required for every guest, Nepali or foreign; children need none; nationality stays optional. The screen asks for it in a dialog when Check in is pressed (Today, Rooms, the booking, the folio); the API refuses a check-in without it.
  - Owner, 2026-12-07: the booking reference is optional for every channel (kept unique per channel when given); an OTA or agency booking without one shows a "no booking reference" badge, never a blocker. The sheet import no longer invents "sheet row N".
  - A4 PDFs for the invoice, credit note, receipt and statement; reprints by the admin only, "COPY OF ORIGINAL - n". Part credit notes by line.
  - Check-out needs every night slept and charge invoiced and nothing owed. Owner, 2026-12-08: no one, the admin included, checks out with a balance; it is paid, or the admin records it as owed by a named company, agency or other payer first ("Record as owed by").
  - Opening balances default 0, editable later; Sulimha's books start 1 Magh 2083. No rates are seeded.
  - For H2b: the OTA's commission is paid with a third party's card; record it as an expense paid by a third party ("due to the relative") with the commission invoice attached.
- **Hotel: paying later, platform settlements and commissions (owner, 2026-12-06, migration 044):**
  - OTAs and agencies pay the full booking (commission billed separately: an open commission line, a payable) or net of commission (the deducted commission is recorded, settled); one line per booking everywhere;
  - commission is its own expense ("OTA / agency commission", S6900) with "Commission payable" for the billed case; nothing posts until Sulimha's book (H2b): the documents are recorded now and posted later (owner's choice, 2026-12-06), never in LHC's ledger;
  - a month's commission is due on the 15th of the next month, by the AD calendar month of check-out (settings; BS months can be chosen); a platform payment with no due date is due on the check-out day;
  - a balance due at check-out is paid, or recorded beforehand by the admin as owed by a company, agency or other payer (name, due day, reason): an open receivable (mode on_account) on Hotel > Receivables; there is no reason-only path (owner, 2026-12-08);
  - when the OTA or agency collects, its share (the invoiced room nights, after credit notes) is recorded as owed by that channel when the nights are invoiced (a credit note lowers it, never below what is settled); it never blocks check-out, only what the guest owes beyond it does; OTA collect / agency credit cannot be typed on a hotel-collects booking (owner, 2026-12-08);
  - who collects: "the OTA collects" only on an OTA or agency booking (a direct or walk-in one is always collected by the hotel); changeable on a confirmed or in-house booking; after check-out by the admin only, with a reason, and only with no settlement recorded; refused while a commission line is live; to "the OTA collects" refused while the guest has paid Sulimha money (net of refunds), then the OTA's share is recorded; to "the hotel collects" refused while a settlement covers the OTA's share, else the OTA's lines are voided (and a checked-out booking gets its commission line); invoices are not touched (owner, 2026-12-08);
  - a settlement never covers more than the payer still owes on a booking; voiding it (admin, accountant, with a reason) voids its deducted commission in the same transaction;
  - a commission may be paid by a third party's card (a reference required);
  - H2b slice 0 (owner, 2026-12-06, migration 045): USD payouts and commission payments at NRB's selling rate of the day (another rate with a reason), the exchange difference kept on the document; settlement and commission payment numbers SD-ST- and SD-CP- with printed vouchers; the ready "Hotel front desk" bundle views and "Hotel manager" edits the area, while adding a commission by hand stays the admin's and the accountant's.
- **Sulimha's chart (owner, 2026-12-08):** the admin may approve the chart while the accountant is unavailable (who and when recorded); editing continues with the audit rules. Every account shows where it is used (posting rules, opening lines, journal lines, devices, banks, LHC's records). A rename shows at once everywhere (the name is kept in one place). An account a posting rule uses is not moved or deactivated (the rules are fixed in the app); every rename, move or deactivation's audit entry names the postings it touches.
- **Sulimha's books (owner, 2026-12-07, H2b; migration 046):** two books in one ledger, never added together. LHC's pages and routes are fixed to the lhc book with no book switch; Sulimha's live only inside Hotel (Hotel > Accounts, access area hotel_books, admin and accountant; API /hotel/books/*, fixed to sulimha). Every ledger query names its book (ledgerBookLint.test.ts). Hotel > Accounts is a Tally-style accounting core without stock inventory, GST, cost centres or budgets; payroll last.
- **Hotel H4 calendar sync (owner, 2026-12-03, docs/specs/step10-hotel.md v4 section 10a):**
  - free iCal only (no channel manager, no scraping); listings are not restructured: only the platforms that fit are synced, the rest stay manual;
  - one export link per room per platform (secret, rotate or revoke); one import link per room per platform, read every 15 minutes;
  - an event is released after 2 missed fetches, only when it starts after today and inside the feed's visible window; a completed, paid or invoiced booking is only flagged "Cancelled on the platform?";
  - unrecognised events: per feed, held for reception (default, one-tap "Not a booking") or logged only; Airbnb's rule blocks are logged; our own echoes are ignored;
  - double bookings and dead feeds (3 hours) email the owner and the supervisor (ADMIN_ALERT_EMAIL plus Hotel → Settings → Calendar sync); reception sees the banner;
  - check-in is refused until an imported booking is completed (name; ID for a foreigner);
  - every feed fetch and redirect passes the SSRF guard (public addresses only, checked after DNS).
- **Page access (owner, 2026-12-02; plan approved with the recommended answers):**
  - the admin sets per role which areas can be viewed and edited (Users > Page access); the server enforces it on every route (lib/access.ts maps every route; authenticate checks); the menu and page guards follow /auth/me;
  - the defaults are exactly the old access (accessMatrix.test.ts and its baseline); then the routes open to every café role went under their page (the accountant lost 17 routes no screen of theirs used);
  - fixed in code, never in the grid: voids and reversals, credit notes, both VAT switches, month close and reopen, the Users page, reprints, cost and profit, admin-only deletes and approvals, the hotel overrides, reception and housekeeping confined (Build 10: the kitchen and drinks split is no longer fixed, it is in the grid; Build 11: payroll is a page in the grid, its approval an action no built-in role but the admin holds);
  - every change goes to audit_log; refused attempts to the server log only; a change applies on the next request (10 s cache, cleared on save);
  - a new API route must be added to lib/access.ts (a test fails otherwise);
  - bundles (owner, 2026-12-02; docs/research/access-bundles.md): roles get bundles of area access; a role has the highest level any bundle gives; built-in "(standard)" bundles follow the code (copy to change); versions, preview, audit, separation-of-duty warnings, at most 10 per role; suggestions come from src/lib/access-deps.json (regenerate with ACCESS_DEPS_WRITE=1 after changing a page's calls);
  - pages check access with useAccess(); only fixed rules keep role checks;
  - a read another page's screens need just to show themselves (a supplier list on Inventory, the TDS types on Expenses, the month list on Reports) lists that page's area too (least privilege, owner 2026-12-03); a feature of another page is a suggestion and its buttons hide without access;
  - ready-made job bundles (migration 037: Cashier, Kitchen and stock, Hotel front desk, Hotel manager, Bookkeeping, Owner view) are ordinary editable bundles, given to no role;
  - the loyalty email stays required (owner, 2026-12-02);
  - adding and editing ingredients, waste and equipment follows the grid (owner, 2026-12-08): its own edit-only area "Ingredients, waste and equipment: add and edit" (inventory_items; default the supervisor, head chef and head barista, as before); "Inventory" edit is for counts and stock requests; the head chef stays on kitchen stock and the head barista on drinks; removing stays the admin's; a role on a custom bundle needs the new box ticked;
  - kitchen and drinks stock in the grid (Build 10, owner's brief 2026-12-19, migration 061; docs/access-roadmap.md): four areas replace "Inventory" and "Ingredients, waste and equipment": Kitchen stock and Drinks stock (view, counts, stock requests), Kitchen ingredients and Drinks ingredients (add and edit ingredients, waste, equipment). Defaults = the old access: every café role views and counts both; the supervisor edits both ingredients, the head chef the kitchen's, the head barista the drinks'. "kitchen" is kitchen stock and every other department value ("drink", "bar") drinks. A role that sees one department gets only its rows on every stock list; a role that sees none is refused the Inventory page. A purchase bill is sent for approval by a role that is not an approver and has a department's stock and ingredients (edit); one department per bill. Since Build 10 a stock change request (Request change) also checks the department (the old check never ran for a request);
  - an ingredient filed under the wrong department (Black tea, Caramel syrup under kitchen) is moved by the admin only, in its edit dialog; the K/D name prefix and the category follow, the stock and its history stay (owner, 2026-12-08); refused once LHC has any posted day: then a stock adjustment out of one and into the other (owner, 2026-12-10);
  - actions per page (Build 11, owner's brief 2026-12-20 with addendum 1; migration 062; docs/access-roadmap.md 1a): each page has actions (View, Add, Change, Delete, Approve, Export, Print, See costs, Override, page-specific ones), ticked per page in a bundle (No access / Read only / Choose what they can do); Edit = Add + Change and never includes another action; any action needs View; `can(role, area, action)` is the one check, the web hides buttons by the same can; defaults = the old access (actions that were admin-only are held by no built-in role); the locked list (LOCKED in lib/access.ts: users and bundles, the IRD login, the VAT and tax settings, credit notes, voids, reversals and cancelling bills, reprints, month close and reopen, backups and the export) is never in a bundle and shows as "Always the admin's"; a role list converted to an action keeps its roles on custom bundles ("<Role>: kept from before Build 11"); reception and housekeeping stay confined. Converted so far: Inventory and stock, Menu retire, POS removals and KOT cancel, purchase-bill approval (on the stock pages, owner 2026-12-20), journal reversal (an Accounting action held by its Edit roles, owner 2026-12-20), See costs and costing setup, Payroll (a page; approving, employees and salaries, fines the admin's), School, Hotel, Events and Loyalty; round 3 (owner 2026-12-20): Receivables (Record TDS a customer withheld), the Owner page's Money sections and School section, Staff (everyone's records follow View on Staff: members list; Comments for others, Set shift schedules), customer phone numbers (a view-only page, Customer phone numbers in searches), the hotel rename before a bill (Hotel bookings Change), Out of order, Remove a rate or mapping for good, Change who collects after check-out, loyalty scope=all (Hotel settings Change), Daily profit report and Recalculate costs (Order Log), See costs on the Menu (an item's costing), Set the cost per unit (ingredients), Export on School fee reports (the API's holders: accountant, head barista); credit notes and voids are the admin's and the accountant's today and stay locked (owner's decision, 2026-12-20, wording only); checks inside a transaction use mayReq (the access on the request);
  - later (owner, 2026-12-20): Build 12 the activity log (addendum 1 part 2, migration 063), Build 13 custom roles; per-user exceptions (with a reason and an expiry) after that.
  - custom roles (Build 13 Part B, owner's brief 2026-12-21; built as Build 14 on ird-build-14, migration 066): Users > Roles, the admin's (on the locked list with users and bundles). A role with the café's own name (2 to 40 characters, unique ignoring capitals and spaces, never a built-in role's name) has exactly what its bundles give: never the locked list, the admin, the IRD login or the hotel confinement (a copy of Reception is not kept to the hotel screens). Made empty or as a copy of a built-in role's bundles; separation-of-duty warnings as for any role. Switched off, its logins are refused at sign-in and on the next request with "Your role "<name>" is switched off ..."; deleted only when no login has it (its bundles stay). Every change is in audit_log ("page access changed"), shown in Users > Activity. Claude's reading, to confirm: a custom role searches customers when it can view the till, Receivables, the hotel desk, School or Accounting; housekeeping's Start/Done/Ready and the old Room Stays lists stay fixed to their named roles.
  - the activity log (Build 12, owner's brief 2026-12-20, migration 063, lib/activity.ts, routes/activity.ts; built on ird-build-12, 2026-12-21):
    - every route that changes something writes one line with its own plain sentence (names, rupees, BS dates, no ids), only after it succeeded; a request refused by its checks writes nothing;
    - a refused attempt is one 'refused' line per person, page and action per minute, with a count;
    - pages with payroll, costs or daily profit write "Opened <page>" once a Nepal day;
    - sign-ins and changes to users, roles and bundles stay in audit_log and are shown from there, not copied;
    - the table is insert-only; it is not a tax record, so it is not one of the IRD pack's counted tables.
    - a request that fails its own checks (validation, a 4xx) writes nothing; reception and housekeeping turned away by their page limits write a refused line too (owner, 2026-12-20; who is refused and the answer unchanged);
    - Users > Activity is the admin's only, fixed in code and on the locked list ("Who did what"); it merges activity_log with audit_log's sign-ins and access changes by time; What changed is read from row_history, never copied;
    - a download (CSV or the printable A4 page) holds at most 20,000 lines and writes its own line; the software deletes nothing from the log.
- **IRD registration pack (owner, 2026-12-02):**
  - documents in English; the signature and stamp are added by hand on every printed page;
  - Sulimha Durbar registers with IRD as a separate business, PAN 108826304 (also its VAT number once registered); it is a setting (Hotel > Settings), never hard-coded;
  - when VAT is on, a bill up to Rs 10,000 (a setting, UNVERIFIED until the accountant confirms) with no buyer named is an abbreviated tax invoice; a named buyer or a larger bill gets a full tax invoice; frozen at payment;
  - every reprint is numbered per bill and prints "COPY OF ORIGINAL - n"; the reprint log and the audit log are insert-only (database triggers);
  - Reports has a Sales register, a Purchase register and an Audit trail for any range of days.
  - IRD officer login (Build 5, owner's brief 2026-12-17; migration 060): role `ird`, made by the admin on the Users screen with an optional last day (sign-in refused after it, Nepal day). Read only: Hotel > Books > Registers (Sales register, Master bill, Corrected and cancelled, Sulimha's audit trail), their downloads, Data export and Help; guest ID numbers hidden. Outside the access grid (lib/ird.ts IRD_ROUTES is the whole list). Every sign-in, refusal and export is in audit_log. No print or reprint (a print writes the print log).
- **Owner live view (step 8, owner 2026-11-29, docs/specs/step8-owner-live-view.md, approved as recommended):**
  - the Owner page is the admin's start page and refreshes every 60 s;
  - one API summary per role:
    - the admin sees everything;
    - the accountant sees the money;
    - the supervisor sees today's sales, the drawer total and stock;
    - the head barista sees the supervisor's sections plus the school;
  - a section a role may not see is never sent, and no salary or payroll item reaches the supervisor or head barista;
  - today is compared with the same weekday last week up to the same time;
  - banks show the ledger as posted plus "since posting";
  - "not selling" means no sale in 14 days (OWNER_STALE_DAYS);
  - a daily summary email at 10 pm through Resend (no SMS or WhatsApp);
  - the backup is checked from a stamp the nightly backup writes (BACKUP_STAMP_PATH), with a warning after 26 hours;
  - the Dashboard uses the Nepal day.
  - **Hardening:** customer search by role (no phones at the till); QR loyalty tokens in headers; redemptions only for the signed-in member; a soft warning when a receipt's TDS is above the default rate. The Devanagari PDF font is left for now.
- **Journal voucher types never share a document series (6a-fix, 2026-11-29):** posting numbers each journal entry in its voucher type's series. Fee invoice journals are FJ and tax payment journals TJ, so the FI and TX document numbers stay gap-free.
- **Default TDS rate customers withhold** (migration 024): 15% while LHC is not VAT registered, 1.5% after, UNVERIFIED until the accountant confirms it. It is only a pre-fill on Record receipt; the amount typed is what is saved.

QR page and app updates (owner, 2026-11-28)
- **The QR session:** the table session still ends after 30 minutes without activity (the open page checks every 5 seconds, so only a phone that is away counts). If the table is still open under the same opening, the page simply starts again, as a new scan would. A closed or reopened table ends it for good.
- **Privacy (owner, 2026-12-13):** the QR page's My order shows only this visit: the table's orders since the session started, or unpaid (not cancelled) from the last 12 hours; never an earlier guest's paid order. The loyalty redeem's open bill uses the same scope.
- **Errors on the QR page:** a network error, being off the cafe Wi-Fi, or a busy server shows "Reconnecting…" and retries. It never ends the session.
- **New look (owner, 2026-12-13):** the QR page's modern look is the default (lib/qrLook.ts QR_NEW_LOOK_DEFAULT = true); ?ui=old shows the old look for that tab; QR_NEW_LOOK_OFF = true switches everyone back to the old look. It is presentation only (components/qr/NewQrPage.tsx) on the same logic; its words are in lib/qrStrings.ts for a later Nepali version.
- **The loyalty sign-in** stays on the phone for the same table opening (at most 4 hours). It is a signed token with its own key, never a staff login. The cart is kept on the phone too.
- **Redeeming** needs that sign-in: points can be redeemed only by the member who verified the email code on that phone.
- **Email codes:**
  - a new code can be asked for 1 minute after the last one;
  - the first 3 codes in an hour need only that minute, then the wait is 10, 20, 30... minutes;
  - a successful sign-in starts the count again.
- **App updates:** every build writes its id to /version.json. An open page checks it when the person comes back to the tab and every 5 minutes, then shows "A new version of the app is ready" with Refresh and Later. It never reloads by itself.

## Roadmap, in order
Done so far: cash drawer and payment-mode ledgers; payment modes, split payment, credit sales, receipt vouchers, credit rules and credit notes (migrations 001, 002); card and QR settlements (003); monthly-account conversion (004). See docs/CHANGELOG.md.
1. Monthly accounts retired (2026-11-24): all open monthly bills converted into credit invoices; "Make monthly account", the Add-customer merge into an account bill and the QR "charge to my account" option removed (the API answers with a clear error); the Monthly Accounts page replaced by Receivables (conversion history under Receivables > Converted monthly bills). No migration. Old data stays readable.
2. Suppliers, purchases, payables, supplier ledger, payments (PV), returns with debit notes, supplier on each ingredient, price history. Plan: docs/specs/step2-suppliers.md. Part A (suppliers, ingredient links, purchase bills, supplier ledger, price history) built 2026-11-24, migration 005 run on the server 2026-11-24. Bank account on cheque/online bills built 2026-11-24 (migration 006 run on the server 2026-11-24). Part B (supplier payments CV/PV with allocation and advances, opening supplier balances, aging) built 2026-11-24, migration 007 run on the server 2026-11-24. Part C (purchase returns with item-wise debit notes, DN) built 2026-11-24, migration 008 run on the server 2026-11-25. Step 2 is complete.
3. Chart of accounts, vouchers RV/CV/JV/PV, double-entry posting, next-day posting, period lock. Plan: docs/specs/step3-ledger.md (approved 2026-11-27 with the Step 3 answers). Part 3a (accounts, expense map, journal engine, accountant JV, trial balance, opening balances draft) built 2026-11-27, migration 013 run (recorded 2026-11-27). Part 3b (posting of sales, credit notes, receipts and settlements; the Post a day review; Food/Beverage on menu categories; VAT bills stopped; bank fields) built 2026-11-27, migration 014 run (recorded 2026-11-27). Part 3c (purchases, supplier payments, debit notes, expenses and petty cash, drawer movements and short/over, daily consumption, NC and waste; cash, payables and stock checks) built 2026-11-27, no migration. Part 3d (period lock, admin reopen of a day, Nepali month close with its trial balance) built 2026-11-27, migration 015 run (recorded 2026-11-27). Part 3e (stock changed by hand posts to 5150, voucher SA) built 2026-11-27, migration 016 run (recorded 2026-11-28). Part 3f (hotel guests apart from loyalty, the stay folio page and bill, the stay history) built 2026-11-28, migration 019 run (recorded 2026-11-28).
4. Day Book, Trial Balance, Balance Sheet, ledger P&L, aging. Plan: docs/specs/step4-reports.md (approved 2026-11-27: the owner accepted all 15 recommended answers in section 9, including the comparison layout for question 8). Parts: 4a books, 4b statements, 4c exports. 3e (stock adjustments to 5150) comes before 4a. Part 4a (Reports page: Day Book, General Ledger, Cash and Bank Books, Trial Balance by period, drill-down) built 2026-11-28, migration 017 run (recorded 2026-11-28). Part 4b (Profit and Loss, Balance Sheet, customer and supplier statements, comparison) built 2026-11-28, migration 018 run (recorded 2026-11-28). Part 4c (Excel and PDF of every report, plus three 4b fixes) built 2026-11-28, no migration. Step 4 is complete.
5. VAT (off until registration) and TDS. Plan: docs/specs/step5-vat-tds.md (questions answered 2026-11-28, Step 5 decisions above). Parts: 5a settings and VAT-ready fields (migration 020), 5b TDS payable, 5c TDS receivable, 5d input VAT, 5e output VAT, 5f VAT return and payment. CBMS (9) stays last. Part 5a built 2026-11-28, migration 020 run (recorded 2026-11-28). Part 5b (TDS payable: TDS on expenses and supplier payments, the TX deposit voucher, the TDS payable report, rate confirmation) built 2026-11-28, migration 021 run (recorded 2026-11-28). Part 5c (TDS receivable on customer receipts, the certificate, the TDS receivable register; the 5b deposit limit) built 2026-11-28, migration 022 run (recorded 2026-11-28). Part 5d (input VAT, frozen per document) built 2026-11-28, migration 023 run (recorded 2026-11-28); the default TDS rate on receipts built 2026-11-28, migration 024 run (recorded 2026-11-28). Part 5e (output VAT on sales, tax invoices, switching VAT on) built 2026-11-28, migration 025 run (recorded 2026-11-28); 5e-fix (the VAT start date is fixed while VAT is on) 2026-11-28. Part 5f (the VAT return and the VAT payment) built 2026-11-28, migration 026 run (recorded 2026-11-28). Step 5 is complete apart from CBMS (9).
6. Course fees. Plan: docs/specs/step6-course-fees.md (all answers approved 2026-11-28). Parts: 6a admission, fee invoice and receipts; 6b earning over the course; 6c withdrawals, refunds and reports. Part 6a built 2026-11-29, migration 027 run (recorded 2026-11-29); 6a-fix (students and sponsors are billed; a student who signs up becomes a member) 2026-11-29. Part 6b (earning course fees over the course) built 2026-11-29, no migration. Part 6c (withdrawals, fee credit notes, refunds, the school reports and prints) built 2026-11-29, migration 028 run (recorded 2026-11-29).
7. Payroll (check whether staff clock-in exists). Checked 2026-11-24: it does; attendance punches and shifts in routes/staff.ts (POST /staff/punch, attendance_punches, staff_shifts). Plan: docs/specs/step7-payroll.md (approved 2026-11-29 with the owner's answers in section 10). Built 2026-11-29 (section 11), migration 029 run (recorded 2026-11-29). Days are typed on the payroll; the punches are not used.
8. Owner's live view. Plan: docs/specs/step8-owner-live-view.md (approved as recommended 2026-11-29). Built 2026-11-29 (section 10), no migration.
9. CBMS-ready fields and outbox.
10. Sulimha Durbar hotel. Plan: docs/specs/step10-hotel.md (version 2, 2026-12-01). Phases:
    - **H1:** reservations, calendar, housekeeping, walk-ins and the USD rate. Built 2026-12-01 (branch hotel-h1, merged to main 2026-12-02); migration 032 run (recorded 2026-12-02).
    - **H2a:** folio, deposits and payments, Sulimha invoices, credit notes, prints and registers; no ledger. Approved 2026-12-02 (spec v3) and built 2026-12-02 (branch hotel-h2a, merged to main); migration 034 run (recorded 2026-12-02). Extras on the room bill deferred.
    - **H2b:** the books engine, only after LHC's ledger is live and one month is closed.
    - **H2c:** the Sulimha Accounts page.
    - **H3:** reports and commissions.
    - **H4:** iCal calendar sync. Approved 2026-12-03 (spec v4, section 10a) and built (branch hotel-h4-ical, merged to main 2026-12-03); migration 038 run (recorded 2026-12-03).

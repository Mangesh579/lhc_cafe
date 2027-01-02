# Delivered features (verify each in the repo)
1. Fiscal-year invoice numbers, credit corrections on cancelling a paid bill, NC bills, VAT/PAN bills.
2. Kitchen/Drink inventory split with approval requests, negative stock, waste log with restore, recipes with prep waste, composite ingredients, stock log, usage report, equipment log, ingredient categories, ingredient export.
3. Menu clone, change log; unlinked-ingredient and no-ingredient-dish banners.
4. Printing: lib/kot.ts (KOT and receipt builder), table on bills, compact zoom setting.
5. QR page redesign (category tiles, notes confirmation, help button).
6. One bill per table with KOT numbers, per-KOT cancel, change table with merge, idempotent order placement (order_requests).
7. Costing: cost_per_unit, order_items.unit_cost snapshot, hideCosts, profit in Order Log, dish cost sheet.
8. Expenses (expenses, attachments, change history), Record purchase, accountant role.
9. Operating costs, overhead allocation, P&L, break-even, waste in P&L.
10. Monthly accounts: RETIRED 2026-11-24. Every open monthly bill was converted (item 16). Removed: "Make monthly account", the Add-customer merge into an account bill, lib/mergeOrders.ts, the QR "charge to my account" option, the QR "My monthly account" panel and its OTP session binding, and the Monthly Accounts page (/accounts now opens Receivables). The API refuses with 410 and a clear message: PATCH /accounts/:id {paysMonthly: true}, GET /accounts, POST /public/order with chargeToAccount. The pays_monthly flag is ignored everywhere (left in the data). Still readable: old account bills (accountBill, per-KOT tables) in Order Log and in the per-KOT P&L reporting, converted bills (payment_status converted), account_conversions history (Receivables > Converted monthly bills), qr_session_customers rows. No rows deleted.
11. Connection speed card, slow-endpoint log, optional LAN route.
12. Cash drawer (routes/cash.ts, pages/cash-drawer.tsx), payment-mode ledgers (routes/ledgers.ts, pages/ledgers.tsx), orders.paid_at, expenses.paid_from_drawer, and the "QR Payment" label (stored value stays nabil_qr). Committed 2026-11-22 (066e7ee). The owner has run the SQL on the server; confirm the pages work live before relying on them.
13. Split payment and credit sales (roadmap step 2, parts A and B), 2026-11-22. Five payment modes (cash, nabil_qr, card_nabil, card_hbl, credit); order_payments table, written by the Pay dialog in Active Orders; cash drawer, collections and mode ledgers read order_payments with a fallback to orders.payment_method; paid_at on settlement; credit sales with their own invoice, the customer's receivable, credit limit (warning) and credit days; Receivables page (balances, overdue, customer ledger); receipt vouchers (RV) with allocation to invoices; Order Log shows the payment breakdown and what is still owed. Tests: `pnpm test` (vitest). See docs/TEST_PLAN_payments.md. Needs migration 001 (below).

14. Accountant's credit rules (2026-11-23): default credit terms in credit_settings (15 days; one default limit, blank until the owner sets it; a customer's own terms override; the limit only warns); item-wise customer credit notes (CN) that lower the receivable; loyalty points earned as the customer pays (none at a credit sale); receipts and credit notes only for loyalty customers; a required bill number on petty cash payouts (expenses.bill_number). Migration 002 applied 2026-11-24; verified live the same day (see CHANGELOG).

15. Card and QR settlements (roadmap step 3), 2026-11-24: Settlements page (/settlements). Per machine (Nabil POS, HBL POS, QR) and Nepal sales day: unsettled sales from order_payments (fallback payment_method) plus QR receipt vouchers; the user enters what reached the bank; the difference is a "Bank and card charges" expense (no VAT). Fee warning outside the machine's range (Nabil 2.75%, HBL 3.00-3.25%, QR none), configurable in settlement_machines. Settled days are read-only; the admin can void (also voids the expense). Card/QR ledgers show settlements going out; the Bank ledger shows them coming in. Migration 003 applied 2026-11-24; checked live the same day (see CHANGELOG).
   Four card machines (2026-11-25): LHC Nabil POS and LHC HBL POS (stored values card_nabil / card_hbl, relabelled), and Sulimha Nabil POS / Sulimha HBL POS (card_sulimha_nabil / card_sulimha_hbl, machines sulimha_nabil_pos / sulimha_hbl_pos, collected_by 'sulimha'). Sulimha's machines are settled when Sulimha transfers the money; the settlement records which LHC account received it, and the fee is booked as a bank charge with vendor Sulimha Durbar. Migration 009 applied 2026-11-26 (see CHANGELOG).

16. Monthly-account conversion (2026-11-24). Monthly Accounts > Conversion dry run: read-only report of every open bill; the admin previews one customer's bill (exactly the invoices that will be created, the balance before and after) and confirms. Each visit (same Nepal day and table) becomes a normal credit invoice dated at the visit, numbered in the visit's fiscal-year series, with an order_payments credit row, items copied with their KOT numbers, the bill's discount shared to the paisa and no loyalty points. The old bill becomes payment_status 'converted' (kept, with its items, linked through account_conversions and orders.converted_from_order_id). One transaction per bill; refused if the dry run blocks it, a visit is in another fiscal year, the bill has VAT, the bill changed since the preview, or it was already converted. Order routes refuse to pay, discount, cancel, correct, re-note or reopen a converted bill. Migration 004 applied 2026-11-24; all 3 open bills converted the same day (see CHANGELOG).

17. Suppliers and purchase bills (roadmap step 2, part A), 2026-11-24. Suppliers page (/suppliers): supplier master (PAN mandatory and unique, credit days, type goods/service, active), ingredient-supplier links with a preferred supplier and a "no supplier linked" banner (also on Inventory), purchase bills (/purchases/new) with the PAN and bill number required and duplicates refused per PAN, supplier ledger (billed, paid, balance, due, overdue, unpaid items), price history. Saving a bill, in one transaction: stock up in the ingredient's own inventory, cost per unit and last purchase (same formula as before), Stock Log, one direct expense per line (read-only on Expenses), price history, payable. Void reverses all of it. The old one-ingredient Record purchase is closed (410); Inventory's cart button opens the bill form. Migration 005 applied 2026-11-24; checked live the same day (see CHANGELOG). Plan: docs/specs/step2-suppliers.md.

18. Supplier payments, opening balances and aging (roadmap step 2, part B), 2026-11-24. Suppliers page, tabs Payments, Aging, Opening balances, and "Pay <supplier>" on each ledger:
   - Payments: cash from the drawer (CV number) or cheque/online from Nabil or HBL (PV number), dated on the real payment day. Partial or full, allocated across the supplier's open bills; the rest is an advance, allocatable later. No expense is ever created. A CV reduces that day's expected drawer cash (refused on a closed drawer day). Immutable; void with a reason (admin or accountant) restores bill balances (refused on a closed drawer day). Voucher on screen and printed.
   - Opening bills: purchase_bills kind 'opening' (OB numbers), dated on or before the opening-balance date (a setting), with their own due date; no stock, expense or drawer effect; same duplicate rule; paid, aged and voided like bills.
   - Aging by supplier on the Nepal day (not yet due, 1-15, 16-30, 31-60, over 60), bills due this week, overdue list, Excel export. Supplier ledger with payments and a running balance, Excel export.
   - Cash ledger shows CV payments; Bank ledger shows PV payments and bills paid by cheque/online when bought. A purchase bill with payments allocated cannot be voided.
   Migration 007 applied 2026-11-24; checked live the same day (see CHANGELOG).
19. Purchase returns with item-wise debit notes (roadmap step 2, part C), 2026-11-24. Bill detail > "Return items"; Suppliers > Returns tab (list, print, allocate, void, Excel); debit notes in the supplier ledger (running balance, totals, Excel sheet), bill detail and price history. Admin and accountant only.
   - A debit note (DN-<FY>-00001, voucher series DN, prefix editable) is raised against an active purchase bill, never an opening bill. Lines come from that bill: quantity up to bought minus already returned, value = the same share of the line's amount and VAT (the last units take the exact remainder). Dated on the real return day: backdating to the bill date, no future, current fiscal year (Nepal day).
   - One transaction: stock down in the ingredient's own inventory with a Stock Log line; set against its own bill up to what the bill still owes, the rest is a credit (advance) with the supplier, allocatable to other bills; a linked negative direct expense per line (the original expense is untouched; read-only on Expenses); price history records the returned quantity (void when the whole line is returned). Cost per unit is not recalculated (spec section 14). No cash or drawer effect.
   - Immutable; void with a reason (admin or accountant) puts the stock, payable, price history and expenses back. A purchase bill with an active debit note cannot be voided until the note is voided.
   Migration 008 applied 2026-11-25 (see CHANGELOG).

20. Cancel invoice and Wrong customer (Receivables), 2026-11-26. On each credit invoice in a customer's ledger (admin and accountant): Cancel = a full credit note (kind 'cancel') for what is still owed, with a reason and an optional "Not served: put the stock back" (Stock Log lines; voiding the note takes the stock out again). Wrong customer = a full credit note (kind 'reissue') plus a new credit invoice for the right customer: same items, KOTs and cost snapshot, dated on the visit day with a new number in that fiscal year, no stock change, points when paid. A reissue note cannot be voided (move it back with Wrong customer). Both refuse split bills and invoices with receipts allocated; Wrong customer also refuses an invoice with credit notes. Migration 010 run 2026-11-26.

21. Petty cash CV numbers, 2026-11-26. Every cash payout from the drawer (Cash Drawer > Petty cash payout, or an expense on the Expenses page ticked "Paid from the cash drawer") gets its own CV number in the same CV series as suppliers paid from the drawer (CV-2083/84-00001...), numbered in the fiscal year of the payout day. The bill number is optional; without one, who was paid or what it was for is required. The CV prints after saving (cash voucher with Paid by, Received by and Approved by lines) and can be reprinted from the Cash Drawer and Expenses lists; Excel export has a CV no. column. Older payouts keep their bill number and have no CV. Migration 011 run 2026-11-26.

22. Complimentary and Rs 0 bills, 2026-11-26. The payment dialog (Orders) has "Complimentary (NC): not charged": needs who it is for, optional reason; the open bill becomes NC at ingredient cost (order item cost snapshot), discount and VAT cleared, no payment rows, invoice number kept or given. A bill that comes to Rs 0 (100% discount) now settles: "Nothing to pay", button "Settle Rs 0 bill", payment_method 'none', no payment rows, invoice number given. Before, every mode was refused with "Enter an amount above 0". No migration. HBL POS fee set to 3% by the owner in Settlements > Settings (data, not code).

23. Reward item (loyalty reward), 2026-11-26. The payment dialog (Orders) has "Reward item (loyalty)": pick an item on the bill; one unit's price comes off first, then any staff %; never below Rs 0 (then the bill settles as Rs 0). Shown on screen, on the printed bill and the receipt preview as "Loyalty reward"; the order notes say "Loyalty reward: 1 x <item> (Rs. <price>)" with the reason. The discount route now adds to any discount already on the bill instead of replacing it. No migration.

24. Hotel room stays, 2026-11-26 (docs/specs/room-stays.md).
  - **Room Stays page:** check-in, change, check-out and cancel by reception, a supervisor or the admin; a folio with the check-out payment for LHC's money roles; history with Excel; settings for the breakfast price and the Sulimha Durbar customer (admin).
  - **Payment screen (Orders):** a "Hotel room" box. Charge to room makes a credit invoice on the guest. Included breakfast makes a credit invoice to Sulimha at Rs 800 x breakfasts, breakfast items only, with a warning listing items with no recipe cost.
  - **Reception role:** only /api/stays and auth/me and change-password; the app shows only Room Stays.
  - **Receipts** take the four card modes. Card receipts count in machine settlements, the card ledger, and the Receipts - Card column in the collections Excel.
  - **Menu items** have a Breakfast tick box.
  - **No points** on stay bills.
  - **Closing with unpaid extras** is admin only with a reason; the extras are re-issued to Sulimha (the Wrong customer logic, now the shared reissueInvoice).
  - Migration 012 run by the owner (recorded 2026-11-27).

25. Credit-note aware reports, 2026-11-27.
  - **Credit notes reduce sales:** Collections, the dashboard, profit (today and by day), the P&L and the Order Log subtract active customer credit notes on their own Nepal date, each in a separate Credit notes column or line, with the VAT following the note. A Wrong-customer move counts the sale once.
  - **Sulimha POS:** Sulimha's machines have their own Collections column and reach Money received only on the date their settlement is recorded.
  - **Hotel breakfast lines:** new breakfast invoices spread the Rs 800 x breakfasts total over their item lines.
  - **"Not served" cancel:** reverses the sale's own Stock Log movements, with today's recipe only for older orders. Voiding the note reverses exactly what it put back.
  - No migration.

26. Hotel stay bills name the stay, 2026-11-27.
  - **Where it shows:** a bill charged to a stay ("Hotel breakfast x 2 · Room 103 · Ram Thapa", or "Room 201 · Sita Rai (charged to room)") is named in the Order Log (badge, and the reprinted bill: Billed To Sulimha Durbar, the breakfasts x the price, the room and the guest), in Receivables (the invoices list and the ledger, i.e. Sulimha Durbar's statement), and in the API (orders and credit invoices carry `stay` and `stayText`).
  - **Old invoices:** the text is worked out from room_stay_id when read, so no invoice row is changed, and older stay bills show it too.
  - **Payment screen:** on a room with an open stay that includes breakfast, a bill of breakfast items only preselects "Included breakfast", with the count from the stay's adults.
  - **Warning:** it warns (never blocks), on screen and after saving, when that stay's breakfasts today would be more than its guests.
  - No migration.

27. Ledger part 3a, 2026-11-27 (docs/specs/step3-ledger.md).
  - **Chart of Accounts page** (admin and accountant):
    - the start date shown in BS and AD (Poush 1, 2083 = 2026-12-16; only the admin changes it, and only before any entry); lock 3 or 2 days;
    - the accounts (seeded chart plus 1280, 3050, 4020, 5150, and 7110 inactive): add, make inactive, an account's ledger;
    - the expense categories mapped to accounts, with the defaults to confirm; an unmapped category is listed as a problem;
    - journals: the list, an accountant JV with a narration, and reverse;
    - the trial balance (Excel);
    - opening balances: a draft (dummy) filled from the app (cash, customers, suppliers, stock) plus typed lines, with an audit trail, confirmed by the admin into one OP entry balanced by 3050.
  - **Database rules (013 triggers):** entries cannot be edited or deleted, must balance, and lines only go on postable, active accounts.
  - **Revisions:** a source posts as revision 1, and after a late change is reversed and re-posted as revision 2, 3 ... (unique per source and revision; a new revision only after the previous one is reversed).
  - **Not yet:** no source document posts yet (3b, 3c); no posting days or locks yet (3b, 3d). Migration 013 run (recorded 2026-11-27).

28. Ledger part 3b, 2026-11-27 (docs/specs/step3-ledger.md section 15).
  - **Chart of Accounts > Post a day:**
    - the days from the start date;
    - a day's review: what will post (one entry per bill, credit note, receipt, settlement), problems (must fix / to acknowledge), late changes (reverse, reverse and re-post as the next revision, post late) and the reconciliation (sales, VAT, receivables, machines);
    - Post, in one transaction; days in date order, only after the day ends, nothing before the start date.
  - **Chart of Accounts > Menu categories:** Food or Beverage.
  - **VAT:** VAT bills are refused (payment API and screen; the reprint too) until the admin switches VAT on (Chart of Accounts settings).
  - **Bank field:** Nabil or HBL is now required on receipts by bank (Receivables), drawer deposits (Cash Drawer), and expenses by bank transfer or cheque.
  - **Other cash in/out:** needs its account (4200, 7100, 3000, 3100).
  - Migration 014 run (recorded 2026-11-27).

29. Ledger part 3c, 2026-11-27 (docs/specs/step3-ledger.md section 16). The Post a day review now also posts:
  - purchase bills to stock (1400/1410) against 2100, the drawer or the bank;
  - supplier payments (advances included) and debit notes against 2100 with the supplier;
  - expenses through the expense map (petty cash flagged "no bill" when it has none; purchase, debit-note, Record-purchase and settlement-charge rows never posted);
  - deposits, owner draws, other cash in/out, the short or over at the drawer close;
  - one consumption entry a day (sold items' cost snapshots to 5000/5010, NC to 5200, waste to 5100, the not-served stock put back, against 1400/1410 by ingredient department).

  New checks: cash (the day's movement against the drawer's expected change, and the balance at the close against the count) and payables (each supplier). Stock is shown for information only. No migration.

30. Fixing room-charged bills where staff work, 2026-11-27 (docs/specs/room-stays.md).
  - **Where:** Order Log (opened order), the Orders page (a paid credit bill still on screen) and the Stays folio (each extra and breakfast).
  - **Admin and accountant see:**
    - **Cancel invoice:** reason, plus "Food was not served, put the stock back"; the existing cancel route.
    - **Credit note:** the item-wise dialog, now one shared component, also used by Receivables.
    - **Move to another room**, for a room-charged bill: a chosen open stay; the existing re-issue, now with a target stay that sets room_stay_id. Extras go to that stay's guest; an included breakfast stays on Sulimha Durbar and needs breakfast included.
  - **Everyone else sees:** "To fix a mistake on this bill ask the admin or accountant (Cancel invoice)".
  - **Receipts in the way:** a refusal because of allocated receipts now says "The guest has already paid for this bill" and names the receipt voucher(s) to void.
  - **Folio:** a bill moved away no longer shows on its old folio.
  - **Expenses (ledger 3c fix):**
    - cash only from the drawer; card and QR refused for new expenses or a changed method; existing rows untouched;
    - the posting rule makes cash-not-from-drawer a must-fix;
    - the expense form ticks "Paid from the cash drawer" by default and offers no card or QR for new expenses.
  - **Ledger 3c fixes:** a drawer reopened and closed again posts its new difference (the close counts as unposted when it has no entry in force); waste is credited by the ingredient's own department.
  - No migration.

31. Ledger part 3d, the period lock and the Nepali month close, 2026-11-27 (docs/specs/step3-ledger.md section 17). Migration 015 run (recorded 2026-11-27).
  - **Lock:** a posted day locks after lock_after_days (3) days: open on D+3, locked from D+4. One guard (lib/periodLock.ts) on every write route that dates a document; see the CHANGELOG for the list. A locked day's paid bill is fixed with Cancel invoice or a credit note, which are dated today.
  - **Reopen a day:** admin only, with a reason, logged in day_reopens. The day locks again 3 days after the reopen. Refused inside a closed month.
  - **Month close:** Chart of Accounts > Month close, by the accountant or the admin, once every day is posted and locked and the month-end checks agree or are noted. A closed month locks all its days. Only the admin reopens it, with a reason. The tab has the month's summary, its trial balance and an Excel export.

32. Ledger part 3e, stock adjustments, 2026-11-27 (docs/specs/step3-ledger.md section 18). Migration 016 run (recorded 2026-11-28).
  - **What posts:** stock changed by hand posts to 5150 Stock adjustment against 1400/1410, one SA entry per Stock Log row. That covers an admin adjust, an approved request, an admin's direct stock edit, and a new ingredient's starting stock.
  - **Cost:** the change is valued at the cost per unit recorded with the log. A log with no cost is an acknowledge-level problem and does not post.
  - **Other logs** (orders, purchases, debit notes, waste, cancels) are not adjustments; their own documents post them.

33. Reports part 4a, 2026-11-28 (docs/specs/step4-reports.md section 12). Migration 017 run (recorded 2026-11-28; indexes only).
  - **Reports page** (/reports, admin and accountant): Day Book, General Ledger (with the 1300/2100 party lists), Cash and Bank Books, Trial Balance for a period (six columns) or as at a date. All read from the journal, GET only.
  - **Every report** shows its period in BS and AD, "Posted up to", and a warning for days not posted yet.
  - **Drill-down:** voucher, entry, source document (read-only, with "Open in <page>"; only purchase bills open the exact document), plus the Consumption view.
  - **Not yet:** the P&L, Balance Sheet, statements and comparison (4b), and the Excel and PDF exports (4c).

34. Reports part 4b, 2026-11-28 (docs/specs/step4-reports.md section 13). Migration 018 run (recorded 2026-11-28).
  - **Profit and Loss:**
    - the layout of the Step 4 decisions;
    - this period, previous, change, fiscal year to date, each with % of net sales, and the key ratios;
    - last year's columns from Poush 2084;
    - changes coloured only above 20% and Rs 1,000. The admin can change both on the Compare tab.
  - **Balance Sheet:**
    - advances on the right side, drawings deducted, opening balance equity apart;
    - profit split at Shrawan 1 into retained earnings and this year to date;
    - columns at the date, last month end, change, and the fiscal year start.
  - **Statements and comparison:**
    - customer and supplier statements with a running balance, checked against the Receivables and Suppliers screens;
    - all-customer and all-supplier summaries;
    - the Compare tab, side by side.
  - **Not yet:** Excel and PDF (4c).

35. Reports part 4c, Excel and PDF exports, 2026-11-28 (docs/specs/step4c-exports.md). No migration. Step 4 is complete.
  - **The buttons:** every report tab, and an open statement, has Excel and PDF buttons. The files are built on the server from the same data as the screen (GET /reports/export/:report?format=xlsx|pdf). The header block names the business, the period in BS and AD, "Posted up to", any warning, and who generated it and when.
  - **The files:** Excel cells are real numbers with lakh commas (from the PC's region: set English (India)), totals bold, the heading row frozen, highlighted changes filled. PDFs are A4, with "Page x of y". A PDF over 3,000 rows drawn is refused (use Excel); a failed Excel download is cut off, never saved as a finished file (4c-fix, 2026-11-28).
  - **The 4b fixes:**
    - a change from 0 is highlighted on its amount alone;
    - the key ratios table has column headings;
    - the highlight settings are limited to 0 to 1,000 % and 0 to 1,00,00,00,000 rupees.
  - **New packages on the server:** exceljs and pdfmake, installed by deploy.sh (pnpm install).
  - **By hand, after deploying:**
    - open every report's Excel and PDF once;
    - check one P&L line by line against the screen;
    - check that the Excel cells add up with SUM and show lakh commas on the accountant's PC.

36. Part 3f, hotel guests, the stay folio and the stay history, 2026-11-28 (docs/specs/stays-guests-3f.md). Migration 019 run (recorded 2026-11-28).
  - **Guests:** hotel guests are kept apart from loyalty members (kind). Check-in needs only the name. The Loyalty lists and the QR page show members only. A guest can be made a member (Stays > Guests > Make member, or a QR sign-up) and keeps everything.
  - **No delete:** customers are never deleted; an unbilled one can be archived, and a billed one cannot.
  - **Points:** a guest earns on paid extras, nothing on an included breakfast; Sulimha never earns.
  - **The folio page** (/stays/:id): the bills with who added and settled them, the history, Take payment, and Print bill (the guest's extras for that stay; reception may print it).
  - **The history** (stay_events) is insert-only and written with each change.
  - **3f-fix (2026-11-28):** a QR sign-up keeps the guest's name; the Guests view counts bills in one query; adding a member with an archived customer's phone says to bring them back; the Loyalty page has an Archived filter with Bring back (admin, supervisor). The Receivables pickers (Record receipt, Wrong customer) were checked and still find Sulimha and hotel guests.

37. Step 5a, VAT and TDS settings and fields, 2026-11-28 (docs/specs/step5-vat-tds.md). Migration 020 run (recorded 2026-11-28).
  - **Settings:** Chart of Accounts > settings has "VAT registered from" and the VAT number. VAT itself cannot be switched on until step 5e.
  - **Taxes tab:** the VAT rate (13%) and the TDS types (researched values, UNVERIFIED, rent off) are editable. Enter the accountant's confirmed rates here.
  - **New fields:**
    - suppliers: VAT registered, TDS when paid;
    - purchase bills: VAT bill or PAN bill;
    - expenses: bill type, VAT inside the amount, the supplier's PAN;
    - customers: PAN (Sulimha Durbar).
  - **Nothing posts differently yet.** VAT stays in cost until 5d; TDS starts in 5b and 5c.

38. Step 5b, TDS payable, 2026-11-28 (docs/specs/step5-vat-tds.md section 13). Migration 021 run (recorded 2026-11-28).
  - **Withholding:** the admin and accountant pick a TDS type on an expense (needs the supplier's PAN; never petty cash from the drawer) or on a payment to a service supplier (pre-filled from the supplier). The form shows gross, TDS and net. The ledger gets Cr 2250 with the payee.
  - **Contract type:** only above its threshold, counting the same PAN's payments of the 10 days before.
  - **Confirming:** Chart of Accounts > Taxes has Confirm buttons. An unconfirmed rate is allowed with a warning. Changing a rate asks for it again. The TDS base (before VAT, the default) is a setting the accountant must confirm.
  - **Deposit:** Chart of Accounts > Tax payments records the TDS deposit (voucher TX, Dr 2250 Cr bank) and voids it with a reason.
  - **Report:** Reports > TDS payable for a BS month, with Excel and PDF, the deadline reminder and the 2250 check.
  - **Balance Sheet:** shows 1460 and, once active, 2270.

39. App update notice and the QR sign-in, 2026-11-28. No migration.
  - **Update notice:** after a deploy, an open page shows "A new version of the app is ready" with Refresh and Later. It checks when the tab is opened again and every 5 minutes, and never reloads by itself. Pages opened before this deploy need one manual refresh to get it.
  - **QR page:**
    - leaving the browser for another app no longer signs the member out (the sign-in lasts while the table stays open, at most 4 hours);
    - the cart is kept;
    - a Wi-Fi or network blip shows "Reconnecting…" instead of "Your session has ended";
    - "Not you? Sign out" on the loyalty screen.
  - **Email codes:** a new code can be asked for after 1 minute (3 an hour before a longer wait). A successful sign-in resets the count.
  - **Security fix:** redeeming points now needs the member's own sign-in. Before this, the page sent only a customer number.

40. Step 5c, TDS receivable, 2026-11-28 (docs/specs/step5-vat-tds.md section 14). Migration 022 run (recorded 2026-11-28).
  - **Record receipt** (admin and accountant, cash or bank only): "Tax withheld by the customer (TDS)" and the certificate reference. Money + TDS settle the invoices. The entry is Dr money, Dr 1460, Cr 1300.
  - **The certificate** can be added later from the receipt list ("Waiting for certificate" > add). That changes no posting.
  - **Customer page:** TDS withheld this fiscal year, and how many certificates are missing.
  - **Report:** Reports > TDS receivable for a BS month (by customer, running total, the 1460 check, the year-end note), with Excel and PDF.
  - **5b fix:** a TDS deposit can no longer be more than what is still to deposit.
  - **Small fix:** the customer page now gets the PAN and the kind from the server (the 5a PAN line always showed "—").

41. Step 5d, input VAT, 2026-11-28 (docs/specs/step5-vat-tds.md section 15). Migration 023 run (recorded 2026-11-28).
  - **The rule:** a VAT bill dated on or after the VAT switch-on date claims its VAT to 1450, and its stock costs the amount before VAT. Before that date, and on PAN bills, the VAT stays in cost, as now.
  - **Frozen:** the decision is stored on each bill and expense. Moving the VAT date later never changes a document.
  - **Nothing changes until VAT is switched on (5e).** Every existing figure stays the same.
  - **Screens:** the purchase bill, the expense list and the drill-down say "Input VAT Rs X (claimable)" or "VAT stays in cost".
42. Default TDS rate customers withhold, 2026-11-28 (section 16). Migration 024 run (recorded 2026-11-28).
  - **Setting:** Chart of Accounts > Taxes has the rate (15%, UNVERIFIED) with Change and Confirm.
  - **Record receipt:** "TDS withheld by the customer" pre-fills rate x the invoices being settled. It can be typed over, and warns softly when much higher.

43. Step 5e, output VAT on sales, 2026-11-28 (docs/specs/step5-vat-tds.md section 17). Migration 025 run (recorded 2026-11-28).
  - **Switching on:** Chart of Accounts > settings has "Switch VAT on". The checklist needs LHC's VAT registration recorded first (the number and date on its certificate; ird-guards, 2026-12-29), the VAT number, a start date today or later, and the rate confirmed by the accountant on the Taxes tab. The admin types SWITCH ON VAT.
  - **Every bill from the start date:** VAT 13% on top (the server works it out), a tax invoice number TI-2083/84-00001..., and a tax invoice print after payment. Order Log reprints it as a copy. NC has no VAT.
  - **Reports > Tax invoices:** the month's tax invoices with the gap check. A cancelled invoice keeps its number.
  - **Nothing changes until VAT is switched on.**

44. Step 5f, the VAT return and the VAT payment, 2026-11-28 (docs/specs/step5-vat-tds.md section 18). Migration 026 run (recorded 2026-11-28).
  - **Reports > VAT return** (one BS month): the sales book, the purchase book, the summary (payable or credit carried), the check against 2200 and 1450, Excel and PDF.
  - **Filing:** Chart of Accounts > Tax payments > File a VAT return, for a closed month, in order. Dr 2200, Cr 1450, Cr bank. A credit or nil month is filed at Rs 0.
  - **Month close:** a VAT month cannot close while its VAT books disagree with the ledger or tax invoice numbers are missing.
  - **Includes the 5e-fix:** the VAT start date cannot change while VAT is on.

45. Step 6a, the barista school: admission, fee invoices and fees, 2026-11-29 (docs/specs/step6-course-fees.md section 12). Migration 027 run (recorded 2026-11-29).
  - **School page** (admin, accountant, supervisor, head barista):
    - Courses (fee, length, VAT taxable or exempt, extra charges);
    - Batches (dates, places, trainer);
    - Admit a student (one fee invoice FI- for the whole fee, instalments as due dates, an optional sponsor, a discount or scholarship by the admin with a reason; it prints the invoice);
    - Students (paid, owed, overdue, the detail).
  - **Fees:** paid in Receivables > Record receipt, set against the fee invoice; TDS from a sponsor as in 5c.
  - **The entry:** Dr 1300, Cr 2350 Advance course fees (and Cr 2200 when taxable with VAT on). The income stays in 2350 until 6b earns it.
  - **No corrections yet:** a fee invoice cannot be cancelled or credited until 6c.
  - **Numbering fix:** tax payment journals use TJ and fee journals FJ, so the TX and FI voucher numbers have no gaps from now on.

46. Step 6b, course fees earned over the course, 2026-11-29 (docs/specs/step6-course-fees.md section 13). No migration.
  - **Earning:** the day posting moves the fees from 2350 Advance course fees into 4100 Course fees on each BS month end and each batch end (and on the day of an invoice made after its batch ended), by the days given. It is exact to the paisa at the end.
  - **The check:** "Advance course fees (2350)" in the day review and the month close.
  - **Report:** Reports > Advance course fees (and School > Fees earned), with Excel and PDF.

47. Step 6c, withdrawals, fee credit notes, refunds and the school reports, 2026-11-29 (docs/specs/step6-course-fees.md section 14.11). Migration 028 run (recorded 2026-11-29).
  - **Corrections on School > Students > a student:**
    - Withdraw (credit note FC- for the days not given, its VAT share; another amount with a reason);
    - Cancel before the start;
    - Discount (admin);
    - Void an unpaid, unearned invoice (admin);
    - Mark completed (admin, head barista);
    - Refund (RF-, from a receipt's unallocated money; drawer, cheque or online);
    - void of a note or a refund (admin).
  - **Money already paid:** a note above what is owed releases the money to the receipt (newest first), ready to refund.
  - **Earning stops** at the last day taught. The days given stay earned and nothing is reversed.
  - **Posting:** FN and FD journals. The 2350 check, Receivables, the drawer, the VAT return and the tax invoice list count them.
  - **Reports:** Fees due (aging), Fees collected, By batch; Excel and PDF.
  - **Prints:** the admission slip, the credit note, the refund voucher.

48. Step 7, payroll, 2026-11-29 (docs/specs/step7-payroll.md section 11). Migration 029 run (recorded 2026-11-29).
  - **The Payroll page** (admin and accountant):
    - employees with dated salaries;
    - one payroll per BS month with payslips (overtime at LHC's rate, festival allowance, bonus, arrears, advance recovery, fines by the admin);
    - TDS by the slab table, and a gratuity provision (LHC is not in SSF).
  - **Approval** (admin) needs the rules confirmed by the accountant. The payroll posts on the month's last day, and that day does not post until it is approved or marked "no payroll".
  - **Payments** by bank, cheque or the drawer; advances and loans; the SSF deposit kind; TDS on salary in the TDS deposit.
  - **Reports:** the payroll register, TDS on salary and SSF, with Excel and PDF, and payslip prints.
  - **Salary expenses** are refused from the first payroll month.

49. Room stays: a guest name typed wrong at check-in can be corrected on the open stay (Room Stays > Change), 2026-11-29. Hotel guests only, and not once a tax invoice is in that name. The history records it. No migration.

50. Step 8, the owner live view, 2026-11-29 (docs/specs/step8-owner-live-view.md section 10). No migration.
  - **The Owner page** (the admin's start page; also the accountant, supervisor and head barista, each with their own sections, enforced by the API):
    - today's sales by mode against last week;
    - the drawer and banks; money owed both ways; school fees; rooms; stock; the profit estimate;
    - "needs attention" with links.
  - **The daily summary email:** /alerts/daily-summary, for the external cron.
  - **The Dashboard** uses the Nepal day.
  - **Hardening:** customer search limited by role; QR loyalty tokens in headers; redemptions only for the signed-in member; a soft warning for TDS above the default rate.

## qr-readability (branch pushed, not merged, 2026-12-27; no migration)
- The guests' QR page (new look, the default) redesigned for reading: light, one main thing per screen, text 14 px and up (body 16), contrast 4.5:1 on the worst pixel and 3:1 in sunlight, 44 px taps, no layout shift; a drawn hero (public/qr/hero-*.webp, replace with a real photo by scripts/make-qr-hero.mjs). Same logic and API; ?ui=old unchanged. Checked by tests/ui/guest-audit.mjs (docs/ui-audit.md section 7).

# Applied on the server
- 001_payments_credit.sql (2026-11-22, by the owner).
- 002_credit_rules_billno.sql (2026-11-24, by the owner): credit_settings, credit_notes, credit_note_items, orders.loyalty_paid_basis, expenses.bill_number.
- 003_settlements.sql (2026-11-24, by the owner): settlement_machines, settlement_settings, settlements.
- 004_account_conversion.sql (2026-11-24, by the owner): account_conversions, account_conversion_invoices, orders.converted_from_order_id.
- 005_suppliers_purchases.sql (2026-11-24, by the owner): suppliers, ingredient_suppliers, purchase_bills, purchase_bill_items, ingredient_price_history; expenses.purchase_bill_id and purchase_bill_item_id.
- 006_purchase_bank_account.sql (2026-11-24, by the owner): purchase_bills.paid_from_account (Nabil or HBL, required for cheque and online bills).
- 007_supplier_payments.sql (2026-11-24, by the owner): purchase_bills.kind, payables_settings, supplier_payments, supplier_payment_allocations.
- 008_debit_notes.sql (2026-11-25, by the owner): debit_notes, debit_note_items, debit_note_allocations; expenses.debit_note_id; ingredient_price_history.returned_quantity.
- 009_sulimha_card_machines.sql (2026-11-26, by the owner): order_payments mode check with card_sulimha_nabil / card_sulimha_hbl; settlement_machines.collected_by; LHC machines relabelled; Sulimha machines added.
- 010_credit_note_kinds.sql (2026-11-26, by the owner): credit_notes.kind, stock_restored, reissued_order_id.
- 011_petty_cash_cv.sql (2026-11-26, by the owner): expenses.voucher_no with a unique index.
- 012_room_stays.sql (recorded 2026-11-27, by the owner): cafe_tables.is_room, room_stays, hotel_settings, orders.room_stay_id, stay_charge and breakfast_count, menu_items.is_breakfast, loyalty_customers.email optional, card modes on customer_receipts.
- 013_ledger_accounts_journal.sql (recorded 2026-11-27, by the owner; the edited version with journal_entries.revision): accounts, expense_account_map, journal_entries (with revision) and journal_lines (with triggers), ledger_settings (start 2026-12-16, lock 3), opening_balance_lines, opening_balance_log.

- 014_ledger_posting.sql (recorded 2026-11-27, by the owner): menu_categories.revenue_kind, ledger_settings.vat_enabled, bank_account on customer_receipts / cash_movements / expenses, cash_movements.account_code, posting_days.
- 015_period_lock.sql (recorded 2026-11-27, by the owner): posting_days.reopened_on, day_reopens, period_closes.
- 016_stock_adjustments.sql (recorded 2026-11-28, by the owner): inventory_logs.kind and unit_cost.
- 017_report_indexes.sql (recorded 2026-11-28, by the owner): report indexes on journal_lines and journal_entries.
- 018_report_settings.sql (recorded 2026-11-28, by the owner): report_settings (the highlight rule, 20% and Rs 1,000).
- 019_hotel_guests.sql (recorded 2026-11-28, by the owner): loyalty_customers kind, archive and promotion columns, phone optional, member-only email rule; orders.paid_by; stay_events.
- 020_vat_tds_ready.sql (recorded 2026-11-28, by the owner): VAT settings, tax_rates, tds_types, tax_payments, the VAT/PAN/TDS fields, accounts 1460 and 2270 (inactive).
- 021_tds_payable.sql (recorded 2026-11-28, by the owner): ledger_settings.tds_base; confirmed_by and confirmed_at on tax_rates and tds_types; TDS indexes.
- 022_tds_receivable.sql (recorded 2026-11-28, by the owner): customer_receipts.tds_reference_by and tds_reference_at; the TDS receivable register index.
- 023_input_vat.sql (recorded 2026-11-28, by the owner): purchase_bills.input_vat_claimed and expenses.input_vat_claimed (default false).
- 024_tds_receivable_rate.sql (recorded 2026-11-28, by the owner): ledger_settings.tds_receivable_rate (15.00) and its confirmation columns.
- 025_output_vat.sql (recorded 2026-11-28, by the owner): orders.vat_rate, taxable_amount, tax_invoice_no (unique), tax_invoice_at.
- 026_vat_return.sql (recorded 2026-11-28, by the owner): one active VAT filing per BS month (unique index on tax_payments).
- 027_school_fees.sql (recorded 2026-11-29, by the owner): the school tables (courses, batches, enrolments, instalments, fee invoices and lines, fee allocations) and the customer kind student.
- 028_school_corrections.sql (recorded 2026-11-29, by the owner): enrolments withdrawn and completed columns, fee_invoices void columns, fee_credit_notes, fee_refunds, fee_allocations.released_by_note_id and the amount check amount <> 0.
- 029_payroll.sql (recorded 2026-11-29, by the owner): the payroll tables (employees, salary structures, runs, payslips, advances, salary payments, rules, tax slabs), journal_lines.employee_id, the ssf_deposit tax payment kind and accounts 2310, 2330, 6010, 6050, 6060, 6070.
- 030_stock_precision.sql (2026-11-30, by the owner; recorded 2026-12-01): stock to 4 decimals (inventory_items.current_stock and min_stock_level, inventory_logs change_amount, stock_before, stock_after: numeric(12,4)).
- 031_menu_retire_item_removal.sql (recorded 2026-12-01, by the owner): menu_items retired_at, retired_by, retire_reason, replaced_by_id; order_kot_cancellations kind, order_item_id, quantity, was_made.
- 032_hotel_reservations.sql (recorded 2026-12-02, by the owner; step 10 H1): the hotel tables (room types and rooms, status log, seasons, rates, channels and room-name map, reservations and their history, blocks, room nights, fx_rates), room_stays.reservation_id, the new hotel_settings columns, the seeds and the open-stay backfill.
- 037_ready_bundles.sql (recorded 2026-12-03, by the owner): six ready-made, editable job bundles (Cashier, Kitchen and stock, Hotel front desk, Hotel manager, Bookkeeping, Owner view (read only)), given to no role.
- 036_access_bundles.sql (recorded 2026-12-03, by the owner; access bundles): access_bundles, access_bundle_areas, access_bundle_versions, role_bundles, the 7 built-in "(standard)" bundles.
- 035_page_access.sql (recorded 2026-12-02, by the owner; page access): role_area_access (empty: the defaults).
- 051_hotel_counter_sales.sql (2026-12-13, by the owner, after a backup; recorded 2026-12-13): hotel_invoices.reservation_id and hotel_payments.reservation_id nullable, hotel_payments.invoice_id (+ hotel_payments_invoice_idx), CHECK hotel_payments_owner_chk (a booking or a counter sale). Checks passed; deploy.sh passed with 2b85d33.
- 052_event_rewards.sql (2026-12-13, by the owner, after a backup; recorded 2026-12-13): event_rewards (8 rewards seeded, free items linked by menu-item name), event_settings (the rules), event_claims (once per guest and reward while active), event_claim_entries (a link once while active). Checks passed; deploy.sh passed with 9e74c1d.
- 034_hotel_folio.sql (recorded 2026-12-02, by the owner; step 10 H2a): Sulimha's VAT switch columns and PAN 108826304 on hotel_settings; nationality, id_type, id_no on hotel_reservations; hotel_charge_items, hotel_folio_lines, hotel_payments, hotel_invoices and lines, hotel_credit_notes and lines, hotel_print_log; the insert-only and void-only triggers.
- 033_ird_pack.sql (recorded 2026-12-02, by the owner; IRD pack): bill_print_logs.copy_no (reprints numbered, insert-only trigger), orders.tax_invoice_kind (abbreviated or full), ledger_settings.abbreviated_invoice_limit (Rs 10,000), the insert-only audit_log.
- **069_paid_from_paper_invoices.sql** (Build 17, branch ird-build-17, 2026-12-21): purchase_bills checks widened so a cash voucher may be paid from petty cash, an LHC bank account, by Sulimha Durbar or by the owner; accounts 2380 Due to owner and 2390 Due to Sulimha Durbar (both "to confirm with the accountant"); hotel_settings.sulimha_go_live_date; the table sulimha_paper_invoices (void only, row history, TRUNCATE guard). Needs 044, 056 and 057. Run after a backup and BEFORE deploy.sh, then `SELECT sulimhadesk_app_grants();` when the app role is in use; checks and undo in its header. Run on production and on the demo by the owner (recorded 2026-12-21); the check answers 27|30.
- **070_sulimha_purchases_vat_return.sql** (Build 17, branch ird-build-17, 2026-12-21): hotel_settings.sulimha_vat_registered_on (set to 2026-12-09 where empty); the tables sulimha_purchase_bills (void only), sulimha_purchase_lines, sulimha_vat_filings and sulimha_vat_checklist (insert-only), all four with row history and the TRUNCATE guard. Needs 033 and 069. Run after 069, after a backup and BEFORE deploy.sh, then `SELECT sulimhadesk_app_grants();` when the app role is in use (24 protected tables); the owner's section 8 check then answers history 27, truncate_guards 30. Checks and undo in its header. Run on production and on the demo by the owner (recorded 2026-12-21); the check answers 27|30. Build 18 (buying packs) takes 071.
- **071_buying_packs.sql** (Build 18, branch ird-build-18, 2026-12-21): inventory_items.pack_name and pack_size (both or neither, size above 0: inventory_items_pack_chk); purchase_bill_items.pack_qty, pack_size and pack_name (all or none: purchase_bill_items_pack_chk), display only. No table added; the owner's section 8 check still answers 27|30. Needs nothing new; run after 069 and 070 (main's order), after a backup and BEFORE deploy.sh (the new API reads the columns), then `SELECT sulimhadesk_app_grants();` when the app role is in use. Checks and undo in its header. Run on production and on the demo by the owner (recorded 2026-12-21): 24 protected tables, 5 columns, 2 checks, 0 packs; the check stays 27|30.

- **072_purchase_adds_to_stock.sql** (Build 19, branch ird-build-19, 2026-12-22): purchase_bills.adds_to_stock (boolean, NOT NULL, default true; every existing bill true, no data changed). No table added, app_role.sql unchanged (24 protected tables). Run after a backup and BEFORE deploy.sh (the new API reads the column), then `SELECT sulimhadesk_app_grants();` when the app role is in use. Proof queries and undo in its header. **Run on production and the demo; tested by the owner and works well (owner, 2026-12-22).**
- **Build 19 on branch ird-build-19 (2026-12-22, from main 3f7d6b2, not merged):** adding stock through a purchase needs "Approve purchase-bill requests" for the bill's department: anyone else's bill or cash voucher (POST /purchase-bills, POST /cash-vouchers, as well as the requests form) becomes a request in the existing approval list (202 sentForApproval). A bill or voucher dated before today asks "Add to current stock" (needs approval as above) or "Only record this old bill (stock was already counted)" (no approval; posts the payable or payment, expense, input VAT, registers, supplier ledger as before, but no stock, cost per unit, last purchase or Stock Log row; its void and debit notes move no stock; the unusual-price check is skipped, the pack check stays); dated today it always adds to stock. Labels "Adds N items to stock" / "Recorded only, stock not changed" on the approval card, the bill view, the bills list, the cash voucher list and "old bill, recorded only" in the price history; the activity line says "old bill recorded only, stock not changed"; Suppliers > Purchase bills has the admin's "Old bills recorded without stock (last 30 days)" (GET /purchase-bills/recorded-only, admin only, fixed in code). **Run on production and the demo; tested by the owner and works well (owner, 2026-12-22).**
- **Build 17 on branch ird-build-17 (2026-12-21, not merged):** cash voucher "Paid from" (petty cash, LHC bank, Sulimha, owner; owed totals on the monthly list, repaying them not built); Sulimha's paper invoices and credit notes (Hotel > Accounts > Paper invoices; in Sulimha's Sales Book, not in the master bill); Sulimha's go-live date (admin only, locked); Hotel > Accounts > Purchases (bills, imports, debit notes, voids; the Purchase Register PDF and Excel; the DRAFT purchase book upload file); Hotel > Accounts > VAT return (one BS month: sales and purchase books, the summary with the credit carried, the check against the registers, filing and the circular's checklist, the admin's and the accountant's); the DRAFT sales book upload file; the taxpayer's certification lines under the printed books. VAT books only: nothing posts to Sulimha's ledger yet. The upload templates in docs/ird/source stay unverified until the owner compares the Taxpayer Portal copy: do not upload (docs/ird/upload-templates.md, with what the purchase file cannot fill). Demo samples 14 and 15 added (docs/ird/samples/demo, regenerated as a set). **Run on production and the demo; tested by the owner and works well (owner, 2026-12-22).**
- **Build 18 on branch ird-build-18 (2026-12-21, stacked on ird-build-17, not merged):** buying packs on the ingredient form; purchase lines in packs (bill, cash voucher, requests) with "Enter in <unit> instead" and the live line; the unit-mismatch check (2x or half of the last cost) on every purchase line, confirmed per line and logged; the pack on the bill view, the voucher print, the price history and the Stock Log; Inventory > "Set up buying packs" (bought 3+ times, most often stopped first). **Run on production and the demo; tested by the owner and works well (owner, 2026-12-22).**
- **Run on production (the owner's word, recorded 2026-12-22): 054 to 068 and 069 to 072** (045 to 053 recorded earlier). The notes below were written when each was built; "not merged" and "not applied" in them are out of date.
- **068_made_in_house.sql** (Build 16, branch ird-build-16, 2026-12-21): inventory_items.made_in_house (default false), every item with a recipe marked. Run after a backup and BEFORE deploy.sh (the new API reads the column), then `SELECT sulimhadesk_app_grants();` when the app role is in use; the proof queries are in its header. Needs nothing from 066 or 067.
- **Build 16 on branch ird-build-16 (2026-12-21, not merged):** made-in-house ingredients need no supplier: saving a recipe marks the item, PATCH /inventory/:id/made-in-house marks or clears it (Change on that department's ingredients; refused while it has a recipe), Suppliers > Ingredients "No supplier linked" with a Made in-house button and a "Made in-house (N)" section, "(made in-house)" in the link dropdown, a badge and a checkbox on Inventory > Ingredients. Schema overview and pack at 068 (152 tables).
- **IRD pack counts on branch ird-pack-counts (2026-12-21, merged to main as f39ecf8; no migration, nothing on the server):** docs/ird/schema-overview.md regenerated at migration 067 (152 tables; history 22 and TRUNCATE 25 unchanged, the non-tax tables left out of those counts); build_pack.py takes the table count and the migration range from the overview, and check_pack.py fails when the overview is older than the newest migration. The pack is not signed or sent: rebuild it from the repository before printing.
- **067_build15_kept_actions.sql** (Build 15, branch ird-build-15, 2026-12-21): data only, no table changes. A role on custom bundles only (built-in or of the café's own) that sees Housekeeping or the Owner page gets "<Role>: kept from before Build 15" with the new action it could already do by a rule in the code (Start, finish and mark rooms ready; Drawer and stock reminders); a NOTICE lists each, and each role whose calendar-sync reminders stop (no Override on Hotel bookings). Needs 066 first. Run after a backup and BEFORE deploy.sh. On production (every role on its standard bundle) it adds nothing.
- **Build 15 on branch ird-build-15 (2026-12-21, merged to main as f9671ef; the API is not deployed yet):** Start/Done/Ready, the Room Stays folio's amounts and history, closing with open service requests and the Owner page's reminders follow page actions (built-in access unchanged); the role delete cannot race a new login on that role; Users > Roles > Print access list (A4 and CSV, logged). Pack check on a fresh build: PASS (148 tables, 22 history, 25 TRUNCATE guards); the pack is not rebuilt.
- **066_custom_roles.sql** (Build 14, Part B of the Build 13 brief, branch ird-build-14, 2026-12-21): the roles table (name 2 to 40 characters, unique ignoring capitals and spaces, description, on/off, based on, who and when), its row history and TRUNCATE guard. A login's role "custom:<id>" has exactly its bundles. Run after a backup and BEFORE deploy.sh (the new API reads the table at every sign-in), then `SELECT sulimhadesk_app_grants();` if the app role is in use. Checks and undo in its header. Fed to the local demo database on 2026-12-21; not run anywhere else but the test databases.
- **Build 14 on branch ird-build-14 (2026-12-21, merged to main as d36af64):** Users > Roles (make, copy a built-in role, rename, describe, switch off, delete when no login has it); the Users form's role list has "Your roles"; Page access, the impact preview, the Activity screen and the sidebar show a custom role by its name; a switched-off role is refused at sign-in and on the next request with its own message; Help "Roles with your own names"; screenshots in docs/screenshots/build-13-roles/.
- **065_purchase_supplier_guard.sql** (Build 13b, branch ird-build-13b, 2026-12-21): a purchase bill and a bill request always have a supplier unless they are a cash voucher (two checks, added NOT VALID and then validated). Run the proof queries in its header first (both 0), then the file after a backup and BEFORE deploy.sh. Not run anywhere but the test databases.
- **Build 13b (merged to main 2026-12-21, 153a713):** same-seller same-day sum warning and flag, the 3-minute duplicate guard with Save anyway, the count cycle reads only the latest counts, a voided voucher cannot be reviewed, PATCH /inventory/:id answers 400 instead of 500 with nothing to set. Custom roles (Part B, ird-build-14) use migration 066.
- **064_count_cycle_cash_voucher.sql** (Build 13 Part A, branch ird-build-13, 2026-12-21): stock_count_settings (count cycle 15 days, gap 12, per department), purchase_bills cash voucher columns (supplier_id nullable), purchase_bill_requests.supplier_id nullable, payables_settings cv_warn_amount 5000 and cv_cost_limit 25000, and the new actions (drawer_close, cash_voucher_add, cash_voucher_review) on custom bundles that did that work. Run after a backup and BEFORE deploy.sh, then `SELECT sulimhadesk_app_grants();` if the app role is in use. Header has the checks and the undo. Not run anywhere but the test databases.
- **Build 13 Part A (merged to main 2026-12-21, 897e546):** the stock count cycle on the Counts tab (progress, To count / Done / All, categories, gap and "Count again" with a reason, "Next item" on phones); purchases without a bill (cash voucher, CV series, Suppliers > Without a bill with the accountant's review and Excel; Help "Buying without a bill"); closing the drawer is the action "Close the drawer at the end of the day". Part B (custom roles, migration 066, branch ird-build-14) next.
- **062_access_actions.sql** (Build 11, branch ird-build-11, 2026-12-20): actions per page in bundles. New table access_bundle_actions (row history and TRUNCATE guard), access_bundle_versions.actions; custom bundles with Edit on a page whose Edit also deleted or printed get that action; a role on custom bundles gets "<Role>: kept from before Build 11" for what a role list gave it (NOTICEs name each). Run after a backup and BEFORE deploy.sh; then `SELECT sulimhadesk_app_grants();` if the app role is in use. Its header has the checks and the undo. Round 2 (2026-12-20, not run anywhere either) added the rows for purchase bills, See costs, costing setup and the hotel (`kept062`) and `newarea062` (the accountant keeps Payroll on custom bundles); still idempotent. Round 3 (2026-12-20, not run on the server) added `kept062` rows for Record TDS a customer withheld (accountant), the Owner page's Money sections (accountant) and School section (accountant, head barista), and School fee reports Export (accountant, head barista), and `newarea062` rows for Customer phone numbers in searches (accountant, supervisor, head barista). Fed to a local copy of the demo database twice: no errors, the second run changes nothing; with every role on its standard bundle it adds no rows.
- **063_activity_log.sql** (Build 12, branch ird-build-12, 2026-12-20; fed to the local demo database on 2026-12-21): the activity_log table (insert-only, TRUNCATE guard, three indexes). Run after a backup and BEFORE deploy.sh, then `SELECT sulimhadesk_app_grants();` if the app role is in use. Its header has the checks and the undo. Not run anywhere but the test databases.
- **Build 12 complete (merged to main 2026-12-21, 3a32147):** every page writes the activity log (activityCoverage.test.ts has no page pending; NO_LOG lists the routes that write none, each with its reason). Users > Activity (admin only, on the locked list): By person / By page, filters, search, day headings, a line panel with What changed from row_history, phone cards, CSV and printable A4 downloads that log themselves, paging at 50. Help topic "Who did what". Screenshots in docs/screenshots/build-12-activity/. The speed test (activitySpeed.test.ts) runs on purpose only: ACTIVITY_SPEED=1 with TEST_PG_URL. Custom roles are Build 13 (docs/access-roadmap.md).
- **061_stock_areas.sql** (Build 10, branch ird-build-10, 2026-12-19): the access areas Inventory and Ingredients become Kitchen stock, Drinks stock, Kitchen ingredients, Drinks ingredients (access_bundle_areas, role_area_access). Run AFTER deploy.sh (the new API reads the old keys the same way until then), after a backup. Its header has the checks (both 0 after) and the undo.
- **IRD pack, Build 6** (branch ird-build-6, 2026-12-18; no migration, nothing on the server): the pack is rebuilt from the code (`scripts/ird/build_pack.py`, checked by `scripts/ird/check_pack.py`); it sits outside the repo at Downloads/SulimhaDesk_IRD_Submission_Pack.docx (9.8 MB). Before printing: the owner fills the brackets in docs/ird/owner-fill-in.md, runs its section 8 check on the server (the numbers are in that section: 27 history, 30 TRUNCATE guards once every migration to 070 is run; 23 and 26 after 069), and flips the switches in docs/ird/pack-status.json that are true, then rebuilds.
- **IRD pack, Build 7** (branch ird-build-7, 2026-12-18; no migration, nothing on the server): the IRD officer role label is short with a helper line (the user dialog fits at 360 px); the owner's server facts are in Parts 0d and 2.5; backup_watcher_on_production is true. The pack is Downloads/SulimhaDesk_IRD_Submission_Pack_b7.docx, 14 brackets left after addendum 4 (docs/ird/owner-fill-in.md; the tax office, the VAT date, the weekly restore and retention are filled). The build needs scripts/ird/private-facts.json (git-ignored: the phone numbers and the second contact); keep a copy outside the repository.
- **IRD pack, Build 8** (branch ird-build-8, 2026-12-18; no migration, nothing on the server): the pack is A4 (Appendix B landscape, full text, no commit ids), letters end with their signature, empty screenshots are cut or left out: Downloads/SulimhaDesk_IRD_Submission_Pack_b8.docx, 56 pages in Word. The in-app Help has no owner brackets (helpTopics.test.ts refuses one). Sulimha's logo is on the login page and is the browser tab icon (public/Sulimha_Durbar_Logo.png, public/sulimha-icon.png); the LHC logo stays on the café dashboard and the kitchen ticket.
- **059_ledger_history.sql, 060_ird_login.sql** (IRD Build 5, branch ird-build-5, 2026-12-17): row history and the TRUNCATE guard on accounts, opening_balance_lines and ledger_settings (22 history tables, 25 guards); the table ird_logins for the read-only IRD officer login (role ird). Run after 056 to 058, after a backup, BEFORE deploy.sh. docs/ird/demo-setup.md section 9, Build 5.
- **056_row_history.sql, 057_truncate_guard.sql, 058_billing_who_when.sql** (IRD Build 4, branch ird-build-4, 2026-12-16): row history on 19 hotel and Sulimha tables; TRUNCATE refused on 22 tables; entry time and user on four line tables; rates and channel codes deactivated. Run in order after 054 and 055, after a backup, BEFORE deploy.sh (the new code writes the `active` columns). docs/ird/demo-setup.md section 9.
- **db/roles/app_role.sql** (IRD Build 4): the API's own role sulimhadesk_app. Not applied anywhere. Demo first, then production, by docs/ird/db-role.md; after every later migration re-run db/roles/app_role.sql when the file changed in that build (without `-v app_password`; the function stored in the database keeps its old table list otherwise: production printed 19 instead of 24 after Build 17), then `SELECT sulimhadesk_app_grants();`, which prints 24 protected tables today. Each build's server steps list the file when it changed, with the expected count; appRoleList.test.ts fails when a new protected table is missing from the file.
- **055_ird_master_bill_payment.sql** (IRD Build 3, branch ird-build-3, 2026-12-16): replaces the view ird_master_bill (same columns; Payment_Method in the printed invoice's words, "(paid on the booking)" for a booking). No tables. Runs after 054, after a backup.
- **054_ird_master_bill.sql** (IRD Build 2, merged 1928dce): the read-only view ird_master_bill (Schedule 5). No tables.
- **050_late_arrival.sql** (late check-in, 2026-12-08; shown to the owner for approval): hotel_settings.arrivals_due_until (default '12:00', format CHECK). Only adds. Runs after 049.
- **049_card_refunds.sql** (G1, branch main-1d, 2026-12-07; shown to the owner for approval): card_refunds (a card or QR part refunded on the machine or by bank; insert-only trigger). Only adds; independent of 045 to 048. Run in order 045, 046, 047, 048, 049 after a backup, before deploy.sh.
- **047_sulimha_chart.sql** (H2b slice 2: Sulimha's chart, the channel sub-ledger, the chart approval, device settlements, cash counts, chart change requests; approved 2026-12-07; the live hotel_print_log constraint name was confirmed by the owner). Needs 044, 045 and 046 first (it uses 045's trigger function). Branch hotel-h2b: NOT to be merged or run until the owner says so.
- **048_sulimha_intercompany.sql** (H2b slice 3: Sulimha's books start 2027-01-15 (setting and ledger start, only while the book is empty); customer_receipts.sulimha_account and settlements.sulimha_account; approved 2026-12-07). Not run on the server; runs after 045, 046, 047.
- **046_ledger_books.sql** (H2b slice 1: the book dimension; approved by the owner 2026-12-07). Branch hotel-h2b, with 045: NOT to be merged or run until the owner says so. Run after 045, after a backup, before deploy.sh.
- **045_hotel_usd_numbers_bundles.sql** (H2b slice 0: USD settlements and commission payments, SD-ST / SD-CP numbers and vouchers, the hotel bundles; approved by the owner 2026-12-06). Branch hotel-h2b: NOT to be merged or run until the owner says so (after LHC's go-live week). Run after a backup, before deploy.sh.
- **073 and 074 run on production and on the demo** (the owner's word, recorded 2026-12-22): 25 protected tables after app_role.sql, the owner check 27|30, health ok. 073 merged to main as 6c51912, 074 as c244e6e.
- **074_accounting_choices.sql** (the accountant's answers, branch ird-accountant-answers, 2026-12-22; numbered 074 because Build 20 takes 073, the two are independent): the table accounting_choices (a history of the accountant's choices: retention years, the cash voucher limit, the VAT due day, where non-claimable VAT goes, and answer 8's account for an old bill recorded only: 5150), seeded with today's values (the cash voucher limit copied from payables_settings); row history and the TRUNCATE guard. app_role.sql CHANGED: accounting_choices is insert-only for the app role, 25 protected tables. Run after 073, after a backup and BEFORE deploy.sh (the new API reads it), then re-run db/roles/app_role.sql (without -v app_password); proofs in the file's header.
- **The accountant's answers (2026-12-22, merged to main as c244e6e):** docs/ird/accountant-answers.md (nine decisions, answer 8's double-count analysis; the fix built: a recorded-only bill debits 5150, the choice recorded_only_account), Settings > Accountant's choices (admin changes, accountant sees; a change applies from today), the VAT due line on Sulimha's VAT return, the cash voucher limit read by the voucher's day; docs/ird/lhc-under-sulimha.md (plan only).
- **073_ingredient_hide_waste.sql** (Build 20, branch ird-build-20, 2026-12-22): inventory_items.archived_at, archived_by, bought_without_bill (default false), waste_mode (default 'none'), waste_percent, waste_per_piece; purchase_bill_items.waste_qty (default 0) and pieces_counted; waste_logs.kind (default 'waste'), purchase_bill_item_id, voided_at; checks inventory_items_one_source, inventory_items_waste_ok, waste_logs_kind_ok. No data changed, no table added, app_role.sql unchanged (24 protected tables). Run after a backup and BEFORE deploy.sh (the new API reads the columns), then `SELECT sulimhadesk_app_grants();`. Proof queries and undo in its header.
- **Build 20 (2026-12-22, merged to main as 6c51912):** Delete on a used ingredient answers 409 naming what uses it (it was a 500 on production, where the foreign keys exist) with "Hide ingredient" in the popup; Inventory > Hidden ingredients with Show again; every other foreign-key refusal is a plain 409 (app.ts); menu items, tables and rooms, costing resources check their history before deleting. "Bought without a bill (market / petty cash)" beside "Made in-house" on the ingredient form and Suppliers > Ingredients. "Waste when received" (percent or per piece) on the ingredient form; purchase lines show the live line "5000 g bought, 8 pieces x 10 g = 80 g trimming waste, 4920 g added to stock, Rs X per g" and need Pieces counted for a per-piece item; received waste is shown apart in the Waste Log, the monthly card and the P&L and posts nothing. Payment errors no longer send the database's text to the till. Tests build20IngredientWaste.test.ts (17, also on real PostgreSQL).
- **077_help_tickets.sql** (help-tickets, merged to main as b28a8b9 on 2026-12-26; run on production and on the demo, the owner's word, recorded 2026-12-29): help_tickets and help_ticket_events (row history, TRUNCATE refused); then db/roles/app_role.sql again (28 protected tables), then deploy.sh. The owner check after it: still 28|31 (both tables are on the non-tax list). Ask admin, Questions to the admin and the Dashboard card come with it; the new web against the old API: the Ask admin popup says the question could not be sent (the route is missing), nothing else changes. Run 077 before deploy.sh.
- **078_user_disable.sql** (user-disable, merged to main as c904254; run on production and on the demo, the owner's word, recorded 2026-12-29): users.disabled_at and users.disabled_by (no new table; app_role.sql unchanged, 28 protected tables; the pack stays 28 / 31). Run it BEFORE deploy.sh: the new API reads users.disabled_at at every sign-in and request. Users > Disable and Enable (the admin's): a disabled login cannot sign in ("This login is disabled. Ask the admin to enable it.") and its sessions stop at the next request; role, password and history stay; Enable lets it sign in with the same password (old sessions stay stopped). Who and when in audit_log (user_disabled, user_enabled; Users > Activity "Turned off user ...", "Turned on user ... again", "Was refused at sign-in"). Delete unchanged on the server (a login with attendance history still becomes role "disabled"); its popup says "This deletes the login for good if it has no history." The guide "Disable a login" uses the switch.
- **079 run on production and on the demo** (the owner's word, recorded 2026-12-28): 079_item_discounts.sql (item-discounts, merged to main as beef97d): order_discounts (row history, TRUNCATE refused), order_items.item_discount, bill_discount_share, net_amount, ledger_settings.discount_staff_limit_pct, pos_bill_discount for custom bundles with POS Change. Both answered: 29 protected tables, the owner check 29|32 (history and TRUNCATE triggers), 0 existing order_discounts rows, 2 triggers on the new table, and the app role can insert into it but not update or delete. The follow-up fix-pay-back-load (merged to main as 3fa3585, web only, no migration or SQL) is deployed.
- **Backups and the log archive** (the owner's word, recorded 2026-12-28; docs/ird/owner-fill-in.md section 5, docs/ird/backup-now.md parts 5 and 7): every backup (the live database, the uploads, the demo) goes to a dedicated Google account with its own project and a new client secret; the exposed secret and login were replaced and the old personal account's access removed. Restore timing, one rehearsal, 28 Dec 2026: the encrypted Drive copy of the live database (2.5 MB) took 4 s to download and 9 s to restore, counts of orders, audit log, bill prints and reservations matching live. The old unencrypted copies are still in the old personal Drive, which the server can no longer reach. The log archive's hourly Drive copy failed on 22 runs from 19 Dec 05:06 UTC to 22 Dec 10:05 UTC (the Drive login had stopped working), was repaired on 22 Dec, and matched the server's archive on 28 Dec (170 of 170 files, 63 MiB); the server's archive was not affected; that copy is still unencrypted. Packs not rebuilt.
- **backup-watch** (merged to main as b37370a; deployed and its server steps done, the owner's word, recorded 2026-12-28; server scripts and docs only, no migration; docs/server/backup-watch.md has the owner's steps with expected outputs): scripts/server/wal-copy.sh replaces the bare hourly `rclone copy … gdrive:CafeNexusBackups/wal_archive` cron line: it copies to **gdrive-crypt:wal_archive** (encrypted), takes a lock, retries, writes one OK / FAILED / SKIPPED line per run to /home/lhc_cafe/wal-copy.log and the time of a good copy to wal-copy.status. `rehearsal.sh weekly` runs restore-drive from gdrive-crypt:, writes one PASS / WARN / FAIL line to /home/lhc_cafe/rehearsal.log (PASS time to rehearsal.status), holds backups.sh's lock, refuses 21:30-22:10 Nepal, and always drops cafenexus_restore_test unless someone is connected to it; cron Saturday 04:30 UTC. healthcheck.sh also warns in health.log, once per problem with one "recovered" line, about a FAILED copy, no good copy in 3 hours of server time, a failing PostgreSQL archiver, a FAILED rehearsal or no PASS in 9 days. Each warning and its recovery is a line in health.log and, once deployed, one email each (Resend, to ADMIN_ALERT_EMAIL, with the key and address backups.sh uses; never every 5 minutes; a failed mail is written to health.log once). deploy.sh's health check waits quietly up to 60 s and prints "healthy after N s". The old unencrypted gdrive:CafeNexusBackups/wal_archive stays until the owner decides. Nothing prunes /var/lib/postgresql/wal_archive (about 44 MiB a week from the owner's figures). Pack wording to change once it runs: docs/server/backup-watch.md, last section.
- **The log archive and the restore rehearsal after backup-watch** (the owner's word, recorded 2026-12-28; docs/ird/owner-fill-in.md section 5, docs/ird/backup-now.md part 5): the log archive's copy goes hourly to the encrypted remote (wal-copy.sh, cron at :05 UTC); a one-time copy of 172 files (65.6 MiB) was made and rclone cryptcheck reported 0 differences, 172 matching; counted from the files, the archive holds segments 31 onward with no gap (170 segments at 16:03 Nepal, 172 at 17:30); pg_stat_archiver's counter was reset on 25 Dec 2026 04:59 UTC and so shows lower numbers. The weekly restore rehearsal, run by hand, PASSED (cafenexus_20261228_1546.dump, 2.5 MB, download 5 s, restore 9 s, total 17 s, six key tables non-empty and none above live, scratch database dropped); its cron line (Saturday 10:15 Nepal = 04:30 UTC) was added on 28 Dec 2026, first scheduled run Saturday 2 Jan 2027. The health check emails each warning and each recovery (Resend), once per problem. The earlier unencrypted log copy in the new account (gdrive:CafeNexusBackups/wal_archive) is kept (the owner's decision). Pack wording updated in scripts/ird/build_pack.py and docs/ird/pack-claims.json (the rehearsal says "set up on 28 Dec 2026, first scheduled run 2 Jan 2027" until two scheduled runs pass); wal_archive_on in pack-status.json is still false; packs not rebuilt.

# Not yet applied on the server
- **release-3** (branch release-3 from release-2 at 1199ae9, pushed, not merged, 2027-01-02): reprint-approval (085) and change-payment-method (086) in one release, with the rules that join them. **085 and 086: built, not run on the server.** **The one list of server steps is docs/server/release-3.md**, after release-2 is live; it replaces the separate steps of the lines below. After both and db/roles/app_role.sql once: 32 protected tables, the owner check 30|33 (reprint_requests joins the tables left out), 166 tables. New in it: a method change that does not touch cash no longer needs an open drawer; the setting "Allow payment method correction on tax invoices", off. Going back to release-2's API is safe for the data, but its Settings > Accountant's choices does not open once 085 has run, and not once a payment was moved to or from a Sulimha machine (the runbook has the check).
- **086_payment_method_changes.sql** (branch change-payment-method, now in release-3; built, not run on the server): one new table, payment_method_changes, and db/roles/app_role.sql changed (32 protected tables with 085; the owner check 30|33, 166 tables). Run it AFTER release-2 (it needs 083) and BEFORE deploy.sh: the new API reads the table on every order list. Independent of 085. The older API keeps working after 086, except its Accountant's choices screen. Going back to the older API once a method was changed is safe for the figures, but that API no longer shows the change, and a Sulimha-machine entry it reverses would be mirrored on the new machine.
- **release-2** (branch release-2, pushed, not merged, 2026-12-29): vat-filing-step1 (080), accountant-board (081), sulimha-purchase-correct (082), fix-refund-twice (083) and sulimha-journal (084) in one release. None of the five migrations is run on the server. **The one list of server steps is docs/server/release-2.md**; it replaces the separate steps of the lines below. After all five and db/roles/app_role.sql once: 30 protected tables, the owner check 29|32, 164 tables, the seed 81|22|59|7. Do not roll the API back once a VAT filing has been voided or corrected, or a Sulimha purchase bill corrected.
- **080_sulimha_vat_filing_status.sql** (branch vat-filing-step1, pushed, not merged, 2026-12-29; not run on the server): a Sulimha VAT filing's status, void and correction columns, "paid from" and frozen totals; the setting vat_reminder_days. Run it BEFORE deploying, then db/roles/app_role.sql again (it changed; 30 protected tables with 081; the owner check stays 29|32). The API running now keeps working after 080; the new API needs it. Do not go back to the previous API once a filing has been voided or corrected: it would count the voided one as filed. After it: the demo (reset, then scripts/demo/vat-return-dry-run.mjs), and the first real return, Mangsir 2083, due 9 January 2027.
- **082_sulimha_purchase_correct.sql** (branch sulimha-purchase-correct, pushed, not merged, 2026-12-29; not run on the server): sulimha_purchase_bills.replaces_id with its foreign key, check and one-replacement index. No new table and no new grant: this migration needs nothing in db/roles/app_role.sql, the owner check stays 29|32. Run it BEFORE deploy.sh: the new API reads the column on every purchase list, register and VAT return. "Correct this bill" on Hotel > Accounts > Purchases comes with it. 080 (VAT filing status) and 081 (accountant questions) belong to other branches; 082 needs neither.
- **084_paper_invoice_payment.sql** (sulimha-journal, 2026-12-29): one empty column, sulimha_paper_invoices.payment_method, with its list of values. Run on production and the demo BEFORE the deploy (the new API reads it). Needs 069; none of 080 to 083. It needs nothing in app_role.sql (30 protected tables after 081) and the owner check 29|32 stays.
- **083_action_requests.sql** (branch fix-refund-twice, pushed, not merged, 2026-12-29; not run on the server): one new table, action_requests; no change to app_role.sql (this build adds no protected table) or to the pack's 29 / 32. Run it BEFORE deploy.sh: without the table the new API answers 500 to every money form that sends a request number. The new web works against the older API (it ignores the number), so main may be pushed first.
- **help-guides** (merged to main as 4127bef on 2026-12-26, after help-tickets; no migration, no API change; deploy with 077): Help opens on task guides (docs/guides/), the old manual under Technical documents; five states (You can do this / it goes for approval / You can approve ... / Only the admin / Needs permission). **help-guides-2** (merged to main as 4c2ea03 on 2026-12-26; no migration, no API change): batch 1, 27 more guides for Café, Stock and buying, Hotel, the Menu's Available button. **help-guides-3** (merged to main as 22372b9 on 2026-12-26; no migration, no API change): batch 2, 33 guides for Accounts and VAT, School, People and payroll, Admin and settings (63 in all), the areas in order of use with For everyone first, the Cash Drawer date label.
- **076_purchase_bill_corrections.sql** (branch bill-corrections, merged as 33e1233; run on production and on the demo, the owner's word, recorded 2026-12-25; app_role.sql re-run: 26 protected tables; owner check 28|31): purchase_bills.parent_bill_id, purchase_bill_items.replaced_by, the duplicate index without additions, purchase_bill_corrections (row history, TRUNCATE refused); then db/roles/app_role.sql again (26 protected tables), then deploy.sh. The owner check after it: 28|31. Correct bill, Add missing items, the bill's History and the request Edit come with it; the new API reads the new columns on every purchase-bill list, so 076 must run before deploy.sh (the new web works against the old API: the buttons and the history simply do not show).
- **075_sulimha_vat_late_fees.sql** (Build 21, merged as 10271bf; run on production and on the demo, the owner's word, recorded 2026-12-23): sulimha_vat_filings.late_fee, interest, penalty (default 0), date_paid, payment_reference, note, paid_from_note, the checks fees_chk, text_chk and paid_chk (amount paid = payable + the three; NOT VALID); accounts S7300 VAT late fee, S7310 VAT interest, S7320 VAT penalty, each "(to confirm with the accountant)". Nothing posts. app_role.sql unchanged (25 protected tables). Run after a backup and BEFORE deploy.sh (the new API writes the columns); proofs in the file's header (7; 0; 3 rows t|t; 0).
- **Backup hardening** (merged to main as f708eb2, 2026-12-22; not SQL): copy the new scripts/server/backups.sh and test-backups.sh to /home/lhc_cafe, run `bash /home/lhc_cafe/test-backups.sh` (38 checks), then `ALERT_TEST=1 bash /home/lhc_cafe/backups.sh` once and check the email arrives (docs/ird/backup-now.md part 6). The crontab lines stay as they are.
- **Build 3 server steps** (not SQL): copy backups.sh and backup-requests.sh to /home/lhc_cafe, make the request folders, add the watcher cron lines (docs/ird/backup-now.md); WAL archiving is the owner's step at a quiet hour (part 5).

# Known limits
- **Known issue:** PATCH /inventory/:id whose only field is one the role may not set (the cost per unit without Set the cost per unit) answers 500 (an update with nothing to set). Older than Build 11; the screen always sends the other fields too.
- **Known issue (Build 11):** Cancel KOT reads a recipe through the global database connection while its transaction is open (`expandRecipeLines` in lib/ingredientUsage.ts). On real PostgreSQL that is a second pooled connection and works; on PGlite (one connection) the request hangs, so `accessStage3.test.ts` stubs `expandRecipeLines`. Left as it is (owner, 2026-12-20); the fix is to pass the transaction into it.
- **QR page new look (2026-12-13, merged; the default since 2026-12-13):** every guest gets it; ?ui=old shows the old look for that tab; lib/qrLook.ts QR_NEW_LOOK_OFF = true switches everyone back. The welcome carousel and the session, offline and "order sent" logic are shared; since qr-modern-2 the new look has every old-look feature (dish notes, video, Popular, categories) and a category-first menu with Back through browser history. Loyalty sign-in still needs the email (the server sends the code there).
- **Events rewards (2026-12-13, merged 9e74c1d; migration 052 run 2026-12-13):**
  - The free items must exist on the menu (The Big Bite Combo, Double Trouble Combo, Timmure Tango Combo, Double Crunch Combo); 052 links them by name, else the admin picks them on Events before a reward can be given.
  - Views and likes are typed by staff from the guest's phone; the screenshot is the proof. Nothing is read from the platforms.
  - Voiding a claim given on an unpaid bill gives the price back but leaves the items on the bill (staff remove them as usual).
- **Hotel page layout (2026-12-13, branch hotel-ux, not merged):** the remembered tab is per browser (localStorage), not per login on every device. "Unpaid" on Today counts in-house guests whose payment state is unpaid or part paid, which includes nights not billed yet.
- **Bills panel (2026-12-13, branch hotel-bills-one-place, not merged):**
  - Print all prints one bill per click (not one merged PDF): café bills are printed in the browser, so merging would need a new server-side LHC invoice layout.
  - A café bill on the room is only reprinted from the panel (admin); its original prints at the café as before.
  - Per-invoice paid state is shown oldest first from the booking's payments; it is not stored.
- **Quick fixes 2026-12-13 (branch quick-fixes-1213, not merged):**
  - The points rule (one point per Rs. 10 before VAT) is a code constant, not a setting; making it a setting needs a migration and a rule for points already earned. Owner to decide if it should be editable.
  - An opening-cash change is not allowed on a posted day even inside its 3-day open window; reopen the day first.
- **Owner requests 2026-12-13 (branch owner-requests-1213, not merged):**
  - Cancel bill: the Order log hides it on a posted or locked day, but the server still lets the admin cancel a paid bill of a posted day inside its 3-day open window or after a reopen (Active Orders, the API); D1, G1, the period lock and Sulimha's mirror rely on that. Making the server refuse every posted day is one line, but then a reopened day can no longer be corrected by a cancel. Owner to decide.
  - Opening balances: customer openings are LHC opening lines on 1300 (they do not show as invoices in Receivables); supplier openings are opening bills (void and re-enter; their days are locked once the opening is confirmed, so reopen the opening first); opening stock is the "Initial stock" or first-count movement per ingredient (its quantity is corrected by a count or adjustment today; its value is the 1400/1410 opening lines). Sulimha's draft lines are removed and added again (no in-place edit).
  - While an opening is reopened (draft) the books have no opening entry and posting the next days waits for the confirm.
- **Counter sales (2026-12-13, branch hotel-counter-sales, not merged):**
  - No stock is kept for souvenirs (no count, no cost of goods); the sale posts income only. Add a small stock list later if Sulimha wants to know what is on the shelf.
  - Sales post to S4100 (other hotel income) and credit notes to S4900 (named "Room returns", used by every hotel credit note). A separate "Counter sales" account would need a chart change approved by the accountant.
  - A credit note refunds to one payment of the sale; a sale paid by cash and card that is credited in full needs two credit notes when one part does not cover it.
  - A counter sale's payment is never voided: a mistake is a credit note (the money goes back) and a new sale.
- **Hotel extras invoices (2026-12-11, branch hotel-extras-invoices, not merged):**
  - The extra-bed rate on the rate table is stored but never billed; it belongs to the room price (VAT inside, commissionable). An extra bed has no automatic price today. Not changed.
  - Mixed invoices issued before this change (nights and charges on one) stay as they are; commission counts only their night lines.
  - The VAT choice applies to every charge on that extras invoice; split them over two extras invoices if they differ.
- **Paid-bill cancel and duplicate warning (2026-12-10, branch order-duplicates, merged 2026-12-11):**
  - The duplicate check compares whole KOTs (item and total quantity), not item notes; QR orders, room tables, missed orders and take-away with no customer are not checked.
  - An ingredient's department is fixed once LHC has a posted day; a misfile after that is a stock adjustment out and in.
- **Recipe quantity in place (2026-12-10, branch recipe-edit-qty, merged 2026-12-11):** changing an amount does not change stock already taken for past orders (as before; the recipe applies to new orders).
- **Hotel check-out rules (2026-12-08, branch hotel-checkout-rules, not merged):**
  - "Record as owed by" is the admin's only; the receptionist takes the payment or asks the admin.
  - The OTA's share = the invoiced room nights; extras stay the guest's. A booking switched to "the hotel collects" after check-out owes the nights again (Unpaid badge) and gets its commission line.
  - A credit note lowers the OTA's line by voiding it and writing one of the new share; never below what a settlement covers.
- **Hotel platform money (044, 2026-12-06):**
  - Nothing posts: settlements and commissions are recorded for Sulimha's book (H2b, from 1 Magh 2083).
  - USD payouts, numbers and the bundles: built in 045 (branch hotel-h2b, not merged yet). Settlements and commission payments made before 045 keep no number and print no voucher.
  - A commission line is recorded at check-out only for a hotel-collect OTA or agency booking with a % set; otherwise on the settlement, or typed on Commissions.
- **Hotel H2a (step 10, docs/specs/step10-hotel.md v3):**
  - Nothing posts to a ledger (H2b). Kept deposits are recorded, not income yet.
  - A night with no rate cannot be invoiced; no rates are seeded (the owner enters them). A stay whose folio is empty (no priced night, charge or money) still checks out without an invoice.
  - Café extras are shown on the folio only; "Add to room bill" (section 7) is deferred.
  - The LHC Audit Trail does not list Sulimha's documents; Sulimha's prints are in hotel_print_log and its documents in the Sulimha registers.
  - A Sulimha credit note cannot be voided (issue the right one; the accountant decides).
- **Hotel H1 (step 10, docs/specs/step10-hotel.md v2):**
  - USD shows an NPR estimate until invoiced (H2a freezes the rate on the invoice).
  - **Housekeeping:** it tracks rooms with a hotel_rooms row. All 12 get one from 032; a room table added later joins when the admin sets its type.
  - **Calendar:** no drag-and-drop (Move and Change dates buttons instead). iCal sync is H4 (built 2026-12-03, migration 038 run by the owner 2026-12-03; spec v4 section 10a).
  - **The NRB rate:** fetched by the API process (refill of 7 days at start-up, hourly until today's is stored). If the PC has no internet, the accountant enters the rate by hand.
  - **The calendar on a phone** scrolls sideways with the room column fixed. Not checked in a browser yet.
- **Removing items (031):** refused on a bill that already has a discount or loyalty reward (the discount was worked out on the old items); remove items before giving the discount, or the admin cancels the KOT. A made item's waste uses the ingredient cost per unit on the posting day.
- **Speed (2026-11-30):** the optional café-network route (docs/SPEED.md) is not set up; the Speed card on the admin's Dashboard shows whether it is needed. The API has one new dependency, express `compression` (deploy.sh's pnpm install fetches it).
- **School (6c):** a void of a fee invoice dated in a locked day is refused (use a credit note, or the admin reopens the day). The Fees due report takes money paid and credited as it stands now; only the aging follows the chosen day.
- **VAT follows the payment day (5e, known rule):** a sale backdated to before the VAT start date but paid after VAT is switched on gets VAT, because its VAT, like its posting, follows the day it is paid. While VAT is on, the VAT start date cannot be changed (switch VAT off first).
- **Tests:** the database tests run on PGlite (in-memory PostgreSQL), so `pnpm test` needs no server. On Windows, tests and builds need ESBUILD_BINARY_PATH (pnpm-workspace.yaml strips esbuild's Windows binary). scripts/src/seed.ts fails typecheck (bcryptjs and pg missing from scripts/package.json), unrelated.
- **Credit notes:**
  - Customer credit notes exist only for credit invoices and cannot exceed what is still owed. Refunds of money already received are not modelled (accountant: avoid refunds; void with a reason).
  - Reports subtract credit notes (item 25), but the category totals on the Order Log page are from the order lines and do not subtract item-wise notes. The VAT credit-note register comes with VAT (roadmap step 5).
- **Credit limit:** the default credit limit is blank until the owner sets it (Receivables > Change defaults).
- **Settlements:** one per machine and sales day, only for days that have ended. Older "Card" payments with no machine recorded are listed but cannot be settled. A day's sales that change after settling are flagged; the settled figures are not changed.
- **Sulimha's machines:** the money is owed by Sulimha Durbar until its settlement. The chart of accounts has no "Receivable - Sulimha Durbar" account yet (ask the accountant before step 3 posting).
- **Purchases (step 3 posting):** posting must go to inventory and only consumption to cost of sales, never the purchase expenses again (docs/specs/step2-suppliers.md section 13).
  - Bill line units must be the ingredient's own unit (no conversion).
  - Bills dated in an earlier fiscal year are refused.
  - Old "Record purchase" entries are not bills and not payables.
- **Debit notes:**
  - The cost per unit is not changed by a return.
  - A return of stock already used is allowed within the bill line, and stock can go negative.
  - A debit note's credit goes to its own bill first; other allocation is manual.
  - Debit notes in an earlier fiscal year are refused.
- **Petty cash:** a voided payout keeps its CV number (numbers are never reused). Payouts recorded before migration 011 have no CV number.
- **Complimentary and rewards:**
  - Complimentary at the payment step takes cost from each item's cost snapshot; items with no recipe cost count as 0.
  - A reward item is one unit at its sold price, and is not linked to the customer's redemption record.
- **"Not served" cancel:** orders whose Stock Log lines carry no menu item (older orders) are put back by today's recipe; the response and Stock Log say which.
- **Room stays:**
  - VAT on the breakfast price is not added yet (the VAT switch, step 5).
  - Breakfast invoices made before 2026-11-27 keep menu prices on their lines (not changed).
  - The bill printed from the payment screen before a room charge shows menu prices and no stay details; reprint from the Order Log after saving (that bill names the guest, the room and the breakfasts).
  - Sulimha Durbar must be on the Loyalty page and chosen in Room Stays > Settings before the first breakfast.
- **API docs:** the OpenAPI spec and generated client still list only cash and nabil_qr as payment methods.

# Next work

## item-discounts (merged to main as beef97d; deployed, 079 run on production and the demo, the owner's word, recorded 2026-12-28)
- Built on branch item-discounts (off discount-design): item discounts and the bill discount (Rs or %) on Active Orders > Pay, saved with the payment; docs/design/item-discounts.md, CLAUDE.md "item-discounts". Migration **079_item_discounts.sql, run on production and the demo (2026-12-28)**: both answered 29 protected tables and the owner check 29|32. Follow-up fix-pay-back-load (3fa3585, web only): Active Orders no longer falls into the failed-load box after Mark Paid; deployed. The previous web build's Pay flow still works against this API (oldTillPay.test.ts, 2026-12-28): its discount call now takes a % without a reason. Q1 default recorded: Give bill discounts is on for everyone who had it.
- Not in this build (say if wanted): discounts after payment (a credit note does that), a supervisor PIN at the till, the owner page's discounts per person, a Food/Beverage split of 4950 (the line data is there), discounts on a hotel breakfast bill.

- Production and the demo run main at 33e1233 (the owner's word, recorded 2026-12-25): 6ce4312 (fix-small-items with fix-failed-loads), fd062ca (fix-qr-redeem-transaction), 0823a60 (fix-made-cost), a01f865 (fix-loyalty-lock) and 33e1233 (bill-corrections, with migration 076 run on both, app_role.sql re-run: 26 protected tables, owner check 28|31) are deployed on both.
- Correcting purchase bills (branch bill-corrections, merged to main as 33e1233 on 2026-12-25; deployed on production and the demo 2026-12-25; migration 076 run on both): Correct bill or voucher (the admin's "Correct purchase bills"), the history on the bill, Add missing items, fixing a request waiting for approval.
- Made-in-house cost (branch fix-made-cost, merged to main as 0823a60 on 2026-12-25; deployed on production and the demo 2026-12-25; no migration): an ingredient with a recipe shows and uses its cost calculated from its parts (list, edit popup read-only, export, stock summary, waste posting, stock checks); "Cost incomplete: missing cost for X" when a part has none; a typed cost for it is refused; hand changes and counts store the calculated cost on the Stock Log row; purchase lines for it are refused. API and web both change; either order works (an older screen's save still passes: the value it loaded is ignored).
- QR reward redemption in one transaction (branch fix-qr-redeem-transaction, merged to main as fd062ca on 2026-12-24; deployed on production and the demo 2026-12-25; no migration): the note on the bill, the redemption row and the points taken off are written together with the member's row locked, so a double tap or a retry redeems once and a failure part-way changes nothing. Same answers and messages. API only.
- Staff-side loyalty points locked (branch fix-loyalty-lock, merged to main as a01f865 on 2026-12-25; deployed on production and the demo 2026-12-25; no migration): the manual points change and the points a cancelled order gives back lock the member's row in one transaction, so changes at the same time all count, a double cancel gives back once and a failure part-way changes nothing. Same answers and messages. API only.
- Small items (branch fix-small-items, merged to main as 6ce4312 on 2026-12-24; deployed on production and the demo 2026-12-25; no migration): the approver sees the same seller's day total on a pending cash voucher request; the till's duplicate check also needs the same Nepal day; Cancel KOT reads recipes before its transaction (no longer hangs on one connection); Orders' countdown icon no longer pulses, the POS empty-cart drawing passes 3:1 in light, the Owner page's links and the Dashboard's three usage links are 40 px on touch. API and web both change; either order works (the new sameDay field is extra).
- Failed loads (branch fix-failed-loads, merged to main with fix-small-items as 6ce4312 on 2026-12-24; deployed on production and the demo 2026-12-25; no migration): 19 web loads show "Could not load this list. Try again." with Try again instead of an empty list; 12 routes' server failures log the cause and answer a plain sentence (lib/serverError.ts); no console.error left. API and web both change; either order works (success answers unchanged).
- Speed, the owner's decisions (merged to main as 291a928 and deployed on production and the demo, the owner's word, recorded 2026-12-23; no migration; docs/speed-audit.md 7): pages and the Excel/PDF libraries load on use (one reload for a device on an old build), one poll for both chimes (never slowed while hidden), the last known access shown at once, the Dashboard speed test on a button, Hotel Today with its payment states, Orders reloads on a change (and every 30 s). Deploy the API before or with the web; an older API keeps working with the new web and the reverse.
- Printing and speed (merged to main as 4b2106f; docs/speed-audit.md): no commit changed how the bill or KOT print starts (the Android "open the printer app first" points to the printer's print-service app being stopped on the device); the Inventory page's duplicate call removed. Proposed, waiting for the owner: load pages on first use (one 3.1 MB file today), one call for the two 5-second notification polls (and whether to slow them while hidden), access shown from the last sign-in while /auth/me confirms, the Dashboard's speed test on a button, /hotel/today with the payment states.
- Build 21 (merged to main as 10271bf; migration 075 run on production and on the demo, the owner's word, recorded 2026-12-23): Sulimha's VAT filing records the late fee, interest and penalty as the IRD portal shows them, with the due day and "N days late"; amount paid must be VAT payable + those; shown apart from the VAT, never in the books or the upload files; nothing posts (owner's option A); an on-time filing is byte-identical. A filing still cannot be voided or corrected in the app.
- Dark fixes (merged to main as 11480a3; docs/ui-audit.md 6): the red pop-up text and close icon and the empty-cart drawing pass in dark; dark contrast failures 0, light unchanged.
- Light contrast (merged to main as 904810f; docs/ui-audit.md 6): dark text on the amber, a deeper amber for amber text, darker grey and red; light contrast failures 3,204 to 13 (no text). Dark, prints and the guests' page unchanged.
- Dark mode (merged to main as 55b3f87; docs/ui-audit.md 6): a Theme switch (Light, Dark, Automatic; Light by default, per browser) and a palette designed for dark; light unchanged, prints and the guests' QR page always light. Phases 1 and 2 pushed: every page and popup checked in both themes for the 6 sign-ins, the contrast check (tests/ui/contrast.mjs) passes in dark but for one decoration; light is unchanged and its old contrast failures are listed for the owner's decision (docs/ui-audit.md 6). Merged.
- UI pass 5 (branch ui-pass-5, merged to main; docs/ui-audit.md 3g): the guests' QR page's old look shows its messages on the page (large text, one Close button) instead of the browser's alert; no screen uses alert, confirm or prompt now.
- UI pass 4 (merged to main as 4ad11f7, 2026-12-22; docs/ui-audit.md 3f): the last area, People and school (Payroll, Staff, School): 12 browser boxes on the shared popup, a reason under every greyed-out button, the Staff AD/BS switch named, 14 px hints, empty lists, page help on Payroll and School; the shared popup's reason line reads well for question labels and is 14 px; the popup check makes its results folder. No API, table or migration change.
- UI pass 3 (merged to main as c4c49f9, 2026-12-22; docs/ui-audit.md 3e): area 3 Accounts, VAT and Admin done (19 browser boxes on the shared popup, a reason under every greyed-out button, clearer button names, 14 px hints 412 places to 0, empty lists, page help on Accounting, the VAT return and Roles). No API, table or migration change.
- UI pass 2 (merged to main as 4cd9daa, 2026-12-22; docs/ui-audit.md 3b to 3d): area 1 Hotel done (the shared popup instead of the browser's boxes, 40 px touch targets, 14 px hints, a reason under every greyed-out button, empty lists, page help on Hotel's Accounts, Purchases and VAT return, sectioned Hotel settings, the page audit tests/ui/page-audit.mjs). Rebased on main 575181a (Build 19) on 2026-12-22. Area 2 Café and stock done (3c: 39 browser boxes, reasons under greyed buttons, row Edit/Delete only for roles that can use them, 40 px links, 14 px hints, empty lists). main (Builds 20 and the accountant's answers) merged in on 2026-12-22; area 2 continued (3d: Build 20's screens, a reason line on Save cash voucher, 12 px text on the area's first views 22 places to 0, page help on New purchase bill and Counts). Accounts, VAT and Admin continue on ui-pass-3 (below).
- UI pass 1 (merged to main as 3f7d6b2; docs/ui-audit.md, CLAUDE.md "UI rules"): one popup behaviour in the shared Dialog (never taller than the screen, title and buttons fixed, only the middle scrolls; the 9 popups that ran off the screen before now fit at 1366x768, 125% and 150% zoom and on a phone), sections in the ingredient and booking forms, clearer button names, and the popup check (artifacts/lhc-cafe/tests/ui/popup-fit.mjs). Pass 2 on the same branch: every page screenshotted per role and size, the browser's confirm and prompt boxes moved onto the shared popup, the wording rules on every page.
Roadmap step 3: plan approved (docs/specs/step3-ledger.md, answers in its section 13). Parts 3a, 3b and 3c are built (items 27, 28, 29). Next is part 3d: the automatic lock of a posted day after N days, refusing new or backdated documents in a locked day, admin reopen with a reason, the Nepali month close and its trial balance. For the posting:
- ask the accountant for the Sulimha Durbar receivable account;
- follow the posting rules in docs/specs/step2-suppliers.md section 13 and docs/specs/room-stays.md section 5;
- credit notes post to 4900 Sales returns.

Then steps 4 to 9. Each task ends with a docs/CHANGELOG.md entry.
- Ledger (3a):
  - The opening balances filled "from the app" are today's figures; fill again on the start date before the owner confirms.
  - The start date cannot change once any journal entry exists.
  - Accountant JVs cannot be dated before the start date (16 Dec 2026), so none can be posted until then (except after the admin moves the start date).
- Ledger (3b):
  - The receivables check compares every customer as at the day; the machine check counts unsettled sales from the settlement start date. Both differ until the opening balances include them, so the accountant should type the unsettled machine amounts at the start date.
  - Consumption (3c) credits stock by today's recipe split between kitchen and drink (the cost amount itself is the sale's snapshot). A late NC bill on a day already posted with no consumption entry is not picked up (only late sales add a consumption entry).
  - The stock check compares with stock x cost per unit now, not as at the day; it is information only.

## mixed-dept-bills
- **mixed-dept-bills** (branch mixed-dept-bills, pushed, not merged, 2026-12-27; no migration, no app_role.sql change): kitchen and drinks ingredients on one purchase bill, cash voucher or Add missing items; a mixed request is stored as department "both" and needs an approver of both departments (or the admin). Server: after the merge, `git pull` and `./deploy.sh` only. An older web against the new API shows a mixed request as "drinks" (it reads only "kitchen"); approving still follows the server's rule.

## security-speed-audit (merged to main 2026-12-27, not deployed)
- No migration, no SQL. deploy.sh changed: the first deploy.sh after this merge already writes .git/cafe-deploy-previous, so `bash /mnt/e/lhc_cafe/scripts/server/rollback.sh` can go back one deploy from then on (before that it uses git's reflog). Only the API rolls back; the web is rolled back on Vercel (Instant Rollback).
- The database now stops one statement after 60 s and a transaction left idle after 60 s; a long report that ever hits it shows "Something went wrong" and the log says "canceling statement due to statement timeout".
- Open (reported, not built): Order Log "All history" and /waste/monthly-report load every row; uploads are not compressed; the POS grid's photos are not lazy.

## fix-cancel-twice (branch pushed, not merged, 2026-12-29; no migration, no SQL, API only)
- Cancelling an order, a KOT, a customer credit note's void and a school credit note's void apply once when sent twice at the same moment.
- The open list of that audit is closed by fix-refund-twice below, except manual loyalty points.

## ird-guards (branch ird-guards, pushed, not merged, 2026-12-29)
- No migration, no SQL, no app_role.sql change. LHC's VAT cannot be switched on until its VAT registration is recorded; app invoices before Sulimha's go-live date never post to Sulimha's ledger. Rules: CLAUDE.md "ird-guards".
- Open, for the owner and the accountant: (1) from 15 Jan 2027 until the go-live date Sulimha's paper invoices are in its VAT books but not in its ledger, so its sales and output VAT are missing there and guests' money waits on S2360 / S1300; (2) the month-end accrual counts every night with no app invoice, also nights billed on paper; (3) a credit note made after the go-live on a test invoice counts in the VAT return and the sales upload file although its invoice does not; (4) cancelling a paid café bill makes no credit note. The findings on cancellations and the list of the pack's sentences: docs/cancellation-report.md.

## vat-filing-step1 (pushed, not merged, 2026-12-29)
- Built: steps 1 and 2 of docs/design/vat-return-and-fees.md for Sulimha's VAT return (CLAUDE.md, vat-filing-step1). Not built: adjustments and amended returns (step 3 on; the accountant's Q1 to Q3), the late-fees-by-year report, any posting (later steps), LHC's own return.
- A filing made before 080 has no totals by kind and rate; it can still be corrected or voided.
- Left as it was: changing the go-live date or the registration day on Hotel > Settings checks the filings without the filing's lock (the admin only, two clicks at the same moment).
- To confirm by the owner: the reminder starts 25 days before the due day (Settings > Accountant's choices).

## sulimha-journal (branch sulimha-journal, pushed, not merged, 2026-12-29)
- Hotel > Accounts > Journal: the accountant's own journal in Sulimha's books, with the month's paper invoices added up beside it. No credit note on a test invoice. Rules: CLAUDE.md "sulimha-journal"; guide docs/guides/sulimha-journal.md. Migration 084, not run yet.
- Until the go-live date is set, a wrong test invoice cannot be credited, so its nights cannot be invoiced again in the app.
- For the accountant, on the board (081): JNL-Q1 May a Sulimha journal be posted while the opening balances are still a draft? JNL-Q2 Does a journal need a second person to approve it? JNL-Q3 No screen reopens a locked Sulimha day. A month's journal typed late is dated on an open day with the month named in the reason. Is that acceptable?
- Files in common with sulimha-purchase-correct (082): lib/access.ts, PageAccess.tsx, access-baseline.json, schema-overview.md, docs/ird/README.md, CHANGELOG, HANDOFF, CLAUDE.md, test-pg.mjs, helpGuides.test.ts. Whichever merges second keeps both sides.

## fix-refund-twice (branch pushed, not merged, 2026-12-29; migration 083)
- The same money request arriving twice counts once (a request number, action_requests); a bill already refunded in full is refused. Rules: CLAUDE.md "fix-refund-twice". An older till that sends no number works as before.
- Known limits: an older till's double tap still counts twice (it cannot be told from two real ones), except a full refund, a table merge and a TDS or SSF deposit above what is owed. No request number yet on: salary payments, staff advances, copying recurring expenses, hotel extra charges and counter sales, manual loyalty points.
- The IRD pack's claims say 164 tables and migration 084 since release-2 (built and checked with check_pack.py; the owner's own pack file is still to be rebuilt).

## accountant-board (branch accountant-board, pushed, not merged, 2026-12-29)
- **081_accountant_questions.sql** (not run on the server): the table, its history and TRUNCATE guards, and 81 seeded questions (proof 81|22|59|7; release-2 added CAFE-Q31 and JNL-Q1 to Q3); then db/roles/app_role.sql again (**30** protected tables), on production and the demo; then deploy.sh. The owner check stays 29|32 (the table is on the non-tax list). The new web against the old API: only the admin sees the menu item, and the page says it could not load until the API is deployed.
- **Open:** a native reader for the Nepali of every question; the readings in CLAUDE.md, accountant-questions.

## reprint-approval (branch reprint-approval, pushed, not merged, 2027-01-02)
- **085_reprint_requests.sql** (built, not run on the server; needs release-2's 080 to 084 first; now in release-3), then db/roles/app_role.sql again (**32** protected tables with 086), on production and the demo; then deploy.sh. Proof queries in the migration's header; the owner check stays 29|32 with 085 alone. The old API works on the new table (except its Accountant's choices screen), so the SQL can go first; the new web before the new API keeps the admin's reprint working.
- **Undo:** the previous API ignores the table; nothing else to undo.
- **Open:** whether the browser-built papers (receipt vouchers, LHC credit and debit notes, cash vouchers, school papers, payslips) should get a print log and this approval too; a native reader for the Nepali search words; the IRD pack is to be rebuilt by the owner.

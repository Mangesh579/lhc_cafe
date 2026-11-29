# Step 8: Owner live view (approved as recommended 2026-11-29; built, see section 10)

Written 2026-11-29 for the owner. Nothing here is built. The questions are in section 9; reply "as recommended" to take every recommended answer.

## 1. What exists today, and what is missing

| Area | Today | Where | Limits for an owner view |
|---|---|---|---|
| Dashboard | Today's sales and orders, the week's sales, pending orders, the low-stock count, menu and customer counts, the average bill; activity, sales by day, top items. | routes/dashboard.ts, pages/dashboard.tsx | Uses the **server's calendar day (UTC)**, not the Nepal day (known limit, HANDOFF). No payment modes, no comparison, no money owed, nothing on the school, stays or taxes. Open to every signed-in role. |
| Collections and mode ledgers | Sales and receipts by payment mode for a day or range, split bills counted per mode, credit and NC excluded from cash. | routes/ledgers.ts (/ledger/collections) | The right numbers for "today by payment mode" (Nepal day). |
| Cash drawer | Opening, sales, receipts, payouts, supplier payments, fee refunds, salaries (total only for non-pay roles, 7-fix), movements, expected, counted, difference. | routes/cash.ts (/cash/day, /cash/history) | Fine as it is. |
| Banks | Ledger balances of 1200 Nabil and 1210 HBL. | Trial balance, Cash and Bank Books | **Posted days only.** Today's bank movements are not posted until tomorrow. |
| Receivables | Balances, the oldest due, overdue per customer; fee invoices included. | lib/receivables.ts customerBalances, /receivables/overdue | Cheap enough per call. |
| Payables | Aging per supplier. | /payables/aging | Has no "due this week" cut, but due dates are on the bills. |
| Stock | minStockLevel per ingredient; low stock = below it. The daily low-stock email exists. | dashboard stats, routes/alerts.ts | "Reorder level" here is minStockLevel. |
| Items not selling | Nothing. | — | Needs a query: menu items with no sale in N days. |
| Stays | Room stays with status and breakfasts. | /stays | A count of today's open stays and today's breakfasts is cheap. |
| School | Fees due with aging, collected, by batch. | /reports/fees-due and others (6c) | Fine. |
| Profit for the day | The estimate from costing: revenue less ingredient, variable and overhead cost per order. | /profit/net-daily (admin, accountant) | Loads the costing context: moderate. Cache it. |
| Taxes | TDS payable to deposit and its 25th reminder (5b); TDS certificates missing (5c); the VAT return and payable (5f); SSF to deposit and its 15th reminder (step 7). | lib/reports/tdsReport, tdsReceivable, vatReturn, payroll | The VAT return is a heavy report: use only its payable figure, cached. |
| Posting and close | The day review, posted and locked days, month close blockers. | lib/glPosting reviewDay, lib/monthClose | reviewDay is heavy (it builds every source of the day): **never call it from the owner view.** Use posting_days and the month-close blockers only, cached. |
| Notifications | Resend email is set up: OTP codes for loyalty, and the daily low-stock email from an external cron with a secret. | routes/alerts.ts, routes/public.ts | A daily summary email is feasible the same way (section 6). |

**What is missing:**
- a single phone-friendly owner screen;
- a "needs attention" list;
- Nepal-day figures on one page;
- a role-safe summary endpoint.

## 2. The proposed page: "Owner" (one screen, phone first, read-only)
- **The page:** /owner, in the sidebar for the admin, accountant and supervisor (each sees their own sections, section 4). Cards stack in one column on a phone and two or three columns on a laptop.
- **Refresh:** every 60 seconds without a reload. It pauses while the tab is hidden and refreshes when the page comes back, like the update check.
- **The header:** "as of 3:42 pm" and the Nepal date in BS.
- **The cards, top to bottom:**
1. **Today so far** (Nepal day):
   - net sales (after credit notes), orders, the average bill;
   - by payment mode (cash, QR, each card machine, credit), from Collections;
   - against the same weekday last week up to the same time, as a rupee and % change.
2. **Cash and banks:**
   - the drawer now: expected cash, whether it is open or closed, yesterday's difference if any;
   - Nabil and HBL from the ledger, "as posted up to <day>", plus today's known receipts and payments by bank, shown as "since posting".
3. **Owed to LHC:**
   - the Receivables total and the overdue amount;
   - the 3 biggest balances and the 3 oldest due, each linking to the customer in Receivables.
4. **LHC owes:** supplier bills due in the next 7 days and overdue, the total and the top 3 (links to Suppliers).
5. **School:** fees due this month, overdue (with the aging buckets), and batches running and starting this week.
6. **Rooms:** stays open today, check-ins and check-outs today, and breakfasts to bill today.
7. **Stock:** ingredients below their minimum level (count and the first 5) and menu items not sold in 14 days (count and the first 5).
8. **Today's profit estimate** (admin and accountant): from the existing net-daily logic, with how many orders were excluded for missing costs.
9. **Needs attention** (section 3).

## 3. The "needs attention" list
- **Ordering:** most urgent first. Each line links to where it is fixed.
- **The figures:** each item is computed from a cheap query or from a cached figure (section 5).

| # | Item | Shown when | Link | Who sees it |
|---|---|---|---|---|
| A1 | Days not posted | yesterday or earlier, from the ledger start, not in posting_days | Chart of Accounts > Post a day | admin, accountant |
| A2 | Posting problems to review | the last posted day acknowledged problems (posting_days.problems), within 7 days | Post a day (that day) | admin, accountant |
| A3 | Month close | the last ended BS month is not closed: its blockers (cached) | Chart of Accounts > Month close | admin, accountant |
| A4 | TDS certificates missing (5c) | receipts with TDS and no certificate reference, this fiscal year | Reports > TDS receivable | admin, accountant |
| A5 | TDS to deposit | last month's TDS still to deposit, with days to the 25th; red when 5 days or less | Taxes (TDS deposit) | admin, accountant |
| A6 | VAT return due | VAT on, and last month not filed, with days to the 25th | Reports > VAT return | admin, accountant |
| A7 | SSF to deposit | any SSF owed (none while LHC is not in SSF), days to the 15th | Payroll > TDS and SSF | admin, accountant |
| A8 | Payroll not approved | this month ends within 3 days, or last month is not approved or marked "no payroll" | Payroll | admin, accountant |
| A9 | Money waiting | receipts with money not allocated (advances), fee money released by a credit note and not yet refunded, credit invoices over 30 days | Receivables / School | admin, accountant |
| A10 | Fee invoices overdue | any instalment overdue | School > Fees due | admin, accountant, head barista |
| A11 | Rates not confirmed | an unconfirmed VAT rate, TDS type, receivable TDS rate, payroll rule or tax slab that is in use | Chart of Accounts > Taxes; Payroll > Rules | admin, accountant |
| A12 | Opening balances not confirmed | openingStatus is not confirmed | Chart of Accounts > Opening balances | admin, accountant |
| A13 | Drawer | a day before today still open, or a closed day in the last 7 days with a difference | Cash Drawer | admin, accountant, supervisor |
| A14 | Low stock | ingredients below their minimum | Inventory | admin, accountant, supervisor |
| A15 | Backup | the last nightly backup is older than 26 hours (from a stamp the backup script writes, section 6), or no stamp yet ("check the Google Drive backup") | none (shows the time of the last backup) | admin only |
| A16 | Card and QR settlements | settlements not recorded for days that have ended (older than 2 days) | Settlements | admin, accountant |
| A17 | Sulimha owes | Sulimha card collections not yet transferred, older than 7 days | Settlements | admin, accountant |

**Owner-only:** A15 (the backup). Everything else for the admin is shared with the accountant (money), and A13 and A14 also with the supervisor. Nothing salary-related reaches the supervisor: A7 and A8 show no names or amounts even for the accountant; A8 is a yes or no.

## 4. Roles and privacy (enforced by the API, not the screen)
- **One endpoint,** GET /owner/summary.
  - The server builds only the sections the caller's role may see. A section the role cannot see is left out of the JSON entirely, never sent and then hidden.
  - **Admin (owner):** everything, including the profit estimate, the payroll items and the backup.
  - **Accountant:** every money section, the profit estimate, and needs-attention A1 to A14, A16 and A17. The payroll items show status and totals only, never a person's pay.
  - **Supervisor:** today's café sales, orders and payment modes, the drawer (the salary total only, 7-fix), and stock and items not selling, with needs-attention A13 and A14. No receivables, payables, banks, profit, school, taxes or payroll.
  - **Head barista** (question 3): the supervisor's sections plus the school card and A10.
  - **Every other role:** 403.
- **Salaries:** no response to a role other than admin or accountant contains a salary, an employee name or a payroll amount. The drawer total is the only figure, as in 7-fix.
- **Tests** check the JSON keys for each role, so a new section cannot leak by accident.
- **The existing dashboard** keeps working for every role. Its own day boundary is fixed to the Nepal day (question 6).

## 5. Performance (one PM2 process, one local PostgreSQL)
- **The cache:** one summary per role class (admin, accountant, supervisor, head barista), built on request and kept in memory for 45 seconds. A request inside that window gets the cached copy with its "as of" time. One process means one cache, so no Redis is needed.
- **Live (inside each 45-second build, cheap):**
  - today's sales and payment modes (one indexed query on orders and order_payments for the Nepal day);
  - the drawer (computeDay);
  - stays today;
  - low stock;
  - the not-posted days (posting_days);
  - unclosed drawer days.
- **Cached for 10 minutes:**
  - the month close blockers of the last ended month;
  - the VAT payable of last month;
  - TDS and SSF to deposit;
  - unconfirmed rates;
  - items not selling;
  - payables due this week;
  - the receivables top 3;
  - fees due.
  - Any posting, receipt, payment or payroll change clears this cache.
- **Cached for 2 minutes:** the profit estimate (it loads the costing context).
- **Never called:** reviewDay, the full VAT return, the trial balance or any export.
- **Budget:** a cold build under 1.5 s on the server and a cached answer under 50 ms. The test measures the cold build on PGlite as a regression guard.
- **The phone:** sends only "if changed since" (an ETag of the summary), so an unchanged minute costs one small response.

## 6. Notifications
- **Email: feasible now.** Resend is set up (RESEND_API_KEY, RESEND_FROM_EMAIL, ADMIN_ALERT_EMAIL), and an external cron already calls /alerts/low-stock-check with CRON_SECRET. A daily summary at 10 pm Nepal time can use the same pattern: /alerts/daily-summary?secret=…, built from the admin summary (today's sales by mode, the drawer, needs attention), with no salary detail.
- **SMS:** needs a Nepal SMS gateway account (for example Sparrow SMS), a monthly cost, and a sender ID. Not set up.
- **WhatsApp:** needs the WhatsApp Business API through Meta or a provider, a verified business, and approved templates. Not set up, and slower to get.
- **The backup stamp (A15):** the nightly backup script on the server writes the time to a file (e.g. /mnt/e/lhc_cafe/last_backup.txt), and the API reads it through an env path. The owner adds one line to the backup script.
- **Recommended:** build the daily summary email at the end of step 8 (small) and leave SMS and WhatsApp until you want to pay for a gateway (question 4).

## 7. Optional hardening at the end of step 8
1. **Restrict /accounts/customers.**
   - **Today:** it returns every customer's name and phone to any signed-in role, including reception and head chef.
   - **Recommended:** limit it to the roles whose pages use it: Orders and the payment step, Receivables, Stays, School, Chart of Accounts and the invoice actions. That is admin, accountant, supervisor, head barista, staff (at the till) and reception (stays). Leave out the phone for the till roles.
2. **The QR loyalty token and redemptions.**
   - **Today:** /public/loyalty/me sends the session and loyalty tokens in the URL (they end up in logs), and /public/loyalty/redemptions answers for any customer id from the cafe Wi-Fi.
   - **Recommended:** send both tokens in a header (X-Session-Token, X-Loyalty-Token), and have redemptions take the signed-in member from the loyalty token instead of a customer id in the query.
3. **A soft TDS warning on receipts.**
   - **Today:** a TDS amount typed on a receipt is saved as typed.
   - **Recommended:** a warning (not a block) when it is more than the default rate on the amount settled, with "confirm to save".
4. **The Devanagari font in PDFs.**
   - **Today:** pdfmake's standard font cannot draw Devanagari, so such names show as "(name in Excel)".
   - **The catch:** a Devanagari font can be embedded (Noto Sans Devanagari, about 200 KB), but pdfmake (pdfkit) does not shape Devanagari fully, so conjuncts and vowel signs may draw wrong (UNVERIFIED until tried).
   - **Recommended:** leave it while few names are in Nepali. Excel already keeps every name.

## 8. Tests and migration
- **Migration:** none for the view itself. A cache and an env path for the backup stamp need no table. The hardening items need none either.
- **Tests (PGlite, like steps 6 and 7):**
  - **Today so far:** on the Nepal day at 11:50 pm and 12:10 am; by payment mode with a split bill; credit and NC excluded from cash; against the same weekday last week up to the same time.
  - **The sections:** the drawer and banks "as posted up to"; receivables top 3 and oldest; payables due in 7 days; fees due and overdue; stays and breakfasts today; low stock and items not selling.
  - **Needs attention:** each item appears and disappears with its cause, among them A1 not posted, A4 a certificate missing, A5 TDS left with days to the 25th, A8 payroll near the month end, A11 an unconfirmed rate, A13 a drawer difference, and A15 a stale or missing backup stamp.
  - **Roles:** the JSON keys for the admin, accountant, supervisor and head barista; 403 for staff, head chef and reception; no employee name or pay amount for the supervisor or head barista; the profit only for the admin and accountant.
  - **The cache:** a second call within 45 s is served from the cache; a posting clears the 10-minute part; the ETag answers 304.
  - **Hardening** (if chosen): /accounts/customers 403 for the roles left out; the loyalty token works in the header and the query form is refused; redemptions refuse another customer; the TDS warning.
  - **The daily email** (if chosen): the secret is refused when wrong; the email body has no salary detail.
  - Every earlier test passes unchanged.

## 9. Questions for the owner (recommended answers first; reply "as recommended" to take them all)
1. **Where is the page?** Recommended: a new "Owner" page (/owner) in the sidebar, which becomes the admin's start page after login. The old Dashboard stays for the other roles.
2. **Refresh:** recommended: every 60 seconds while the page is open, with a "refresh now" button.
3. **Head barista:** recommended: sees the supervisor's sections plus the school card (fees due and overdue, batches).
4. **Daily summary:** recommended: a daily email at 10 pm Nepal time to ADMIN_ALERT_EMAIL through Resend (already set up). No SMS or WhatsApp for now.
5. **Comparison:** recommended: today against the same weekday last week up to the same time. Add "same day last month" later if wanted.
6. **The Dashboard's day:** recommended: fix the existing Dashboard to use the Nepal day too, since it is a known limit.
7. **Items not selling:** recommended: menu items active and available with no sale in 14 days (a setting).
8. **Banks:** recommended: show the ledger balance as posted, plus today's known bank receipts and payments as "since posting", clearly labelled.
9. **The backup stamp:** recommended: you add one line to the nightly backup script to write the time, and the page warns after 26 hours. Until then it shows a weekly "check the Google Drive backup" reminder.
10. **Hardening:** recommended: do 7.1, 7.2 and 7.3 at the end of step 8, and leave 7.4 (the Devanagari PDF font) for now.

## 10. As built (2026-11-29)
- **lib/owner.ts:**
  - **ownerSummary(role):** one summary per role class (admin, accountant, supervisor, head barista). A section the role may not see is never put in its JSON.
  - **Caches:**
    - the summary 45 s;
    - receivables, payables, school, stock, the last month's TDS, SSF, close blockers and settlements 10 minutes;
    - the profit estimate 2 minutes.
  - **Cache clearing:** any successful non-GET request clears the 10-minute part (app.ts).
  - **Today so far:** uses the same Collections arithmetic as the ledgers (the Nepal day, splits per mode, credit notes off, credit not received). The same weekday last week is counted up to the same time.
  - **The rest:** the drawer (computeDay, salaries as a total only); the banks as posted, with money in and out "since posting"; receivables (top 3 and oldest 3); supplier bills due in 7 days; school fees; rooms today; stock below minimum and menu items not sold in OWNER_STALE_DAYS (default 14); the profit estimate (netDaily, now exported from routes/opcosting.ts).
  - **Needs attention:** A1 to A17 as in section 3, sorted red, amber, info. The backup stamp is read from BACKUP_STAMP_PATH (an ISO time in the file, else its modified time).
- **routes/owner.ts:**
  - **GET /owner/summary:** admin, accountant, supervisor and head barista; 403 for every other role. An ETag (exposed to the page) lets an unchanged refresh answer 304.
  - **GET /alerts/daily-summary?secret=CRON_SECRET:** emails the admin's summary to ADMIN_ALERT_EMAIL through Resend. With no address set it skips.
- **Dashboard:** /dashboard/stats and /dashboard/sales-by-day now use the Nepal day, and each day in sales-by-day is labelled with its Nepal date.
- **The Owner page:** pages/owner.tsx, in the sidebar for the four roles.
  - It is the admin's page after login; others still land on the Dashboard.
  - It refreshes every 60 s while visible, and on return to the tab, with a "Refresh now" button and the ETag.
- **Hardening:**
  - **7.1:** /accounts/customers is for admin, accountant, supervisor, head barista, staff and reception (the head chef gets 403). Staff get no phone numbers.
  - **7.2:**
    - /public/loyalty/me reads X-Session-Token and X-Loyalty-Token. The QR page sends them as headers, so the tokens are no longer in its URLs.
    - /public/loyalty/redemptions answers only for the member signed in on that phone (from the loyalty token), never for a customer id in the URL.
    - **Deviation from 8:** the query form of /loyalty/me is still accepted, for phones that have the old page open and for the existing qrSession test. Remove it in a later release.
  - **7.3:** a receipt's TDS more than Rs 1 above the default receivable rate on the invoices it settles answers 409. Receivables asks to confirm and then saves it as typed (confirmTdsAbove).
  - **7.4:** not done, as recommended.
- **Settings (server .env, all optional):**
  - BACKUP_STAMP_PATH: the file the nightly backup writes the time to;
  - OWNER_STALE_DAYS: days for "not selling" (14);
  - CRON_SECRET and ADMIN_ALERT_EMAIL: already used by the low-stock email.

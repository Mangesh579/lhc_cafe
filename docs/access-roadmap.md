# Finer access control: the roadmap and the audit (Build 10)

Written 2026-12-19 with Build 10 (phases renumbered 2026-12-20 by the owner: the activity log is Build 12, custom roles Build 13). It plans the builds and lists, for Builds 11 and 12, every place where the app still decides access by a role's name instead of by the grid (Users > Page access). Line numbers are as of branch `ird-build-10`.

## 1. The three phases

| Build | What it does | Status |
|---|---|---|
| **10** | Kitchen and drinks stock are separate areas: `stock_kitchen` and `stock_drinks` (view, counts, stock requests), `ingredients_kitchen` and `ingredients_drinks` (add and edit ingredients, waste, equipment). The fixed rule "the head chef on kitchen stock, the head barista on drinks" (`departmentProblem`) is gone; the defaults give the same access. Lists show only the departments a role sees. Migration 061 moves the old rows. | Done (merged 2026-12-20) |
| **11** | Actions per page (owner's brief 2026-12-20, with addendum 1): each page has actions (View, Add, Change, Delete, Approve, Export, Print, See costs, Override, and page-specific ones), ticked per page in a bundle; Edit = Add + Change; `can(role, area, action)` is the one check; the admin-only checks and role lists become actions page by page (section 1a). Migration 062. | Done on branch `ird-build-11`, not merged (section 1a) |
| **12** | The activity log (addendum 1 part 2, migration 063): who did what on every page, Users > Activity, Help "Who did what". Moved out of Build 11 by the owner, 2026-12-20. | Next |
| **13** | Custom roles. The owner names a role (for example "Night cashier"), gives it bundles and assigns it to users from the Users screen. Every check by role name in the API and the web (section 2) becomes an area check, so a custom role works on every page. The built-in roles stay as ready-made roles with their standard bundles. | After 12 |
| **14** | The rest of section 1a's pages, and finer tasks inside every page (for example "take payments" apart from "give discounts" on the POS). The locked list (section 2.4) stays in code. | After 13 |

## 1a. Build 11: what is done and what is left

Done (branch `ird-build-11`; every built-in role keeps exactly its access, the baseline `fixtures/access-baseline.json` has no diff):

- The engine: the action vocabulary, `can()`, actions stored per bundle (`access_bundle_actions`, versions with actions), migration 062. Pages whose old Edit also deleted or printed (the `same` lists) keep that in every custom bundle.
- The screen (Users > Page access): No access / Read only / Choose what they can do per page; Everything on this page; New actions since you saved; the Preview tab; built-in bundles read only with Make a copy; Always the admin's (section 2.4) with reasons.
- Inventory and stock: Delete (ingredients, waste, equipment), Approve (stock requests, counts, count settings), Change stock directly, Move to the other department; per department. Only the admin by default.
- Menu: Retire and bring back. Only the admin by default.
- Orders and POS: Remove items from an unpaid bill (the supervisor and the head barista by default, as `REMOVE_ROLES` was), Take the last item off a KOT and Cancel a KOT (only the admin). A role on custom bundles keeps what a role list gave it: migration 062 gives it a bundle "<Role>: kept from before Build 11".

- Purchase bills (owner's decision 1, round 2): **Approve purchase-bill requests** on Kitchen stock and on Drinks stock (one department per bill), held by the admin, the accountant and the supervisor (`APPROVERS` before). It gives no View on Purchase bills. **Approve** (stock requests and counts) stays separate and the admin's.
- Accounting (decision 2): **Reverse a journal entry**, an action of Accounting held by its Edit roles (the accountant), as before. The owner may want it the admin's only: untick it in a copy of the accountant's bundle.
- Expenses and costing: **See costs** on Kitchen stock, Drinks stock, Order log, Hotel rooms and Expenses (the accountant); **Costing setup** on Expenses (the accountant). `requireAdminOrAccountant` is gone from costing.
- Payroll: a page now (it was the admin's and the accountant's by name): View and Edit for the accountant; **Approve the payroll** (flagged sensitive), **Employees and salaries** and **Set a fine** held by no one but the admin. Voiding a salary payment or an advance stays locked.
- School: **Discount or scholarship at admission** and **Change a started batch's dates** (the admin's). Withdraw, cancel and refund stay the admin's and the accountant's, and a discount after admission the admin's: they make credit notes or refunds (locked).
- Hotel: **Override** (clean before check-in: the admin and supervisors), **Allow an extra bed**, **Change a direct or walk-in rate**, **Discounts and reversing a folio line** (admin, accountant, supervisor), **Charges after check-out**, **Record who owes the balance**, **Counter sales** (admin, reception), **Enter a commission by hand** (admin, accountant), **Mark all charge items as + VAT**, **Import the bookings sheet**.
- Events and Loyalty: **Adjust points**, **Reward levels** (Loyalty) and **Rewards and rules** (Events), the admin's.

Migration 062 (not run anywhere yet) was changed for these pages, as decided (decision 4): more rows in `kept062`, and `newarea062` for a page made from a role list (Payroll), so a role on custom bundles keeps it. It stays idempotent; `accessActions.test.ts` compares both lists with the code.

Round 3 (owner's decisions 2026-12-20; one commit per page, the baseline unchanged after each):

- Receivables: credit terms already follow "Receivables: PAN, terms and settings". **Record TDS a customer withheld** (the accountant), was the admin and the accountant by name. Credit notes, voids, cancel and move stay locked.
- Owner page: **Money sections** (the accountant) and **School section** (the accountant and the head barista), as the role lists were.
- Staff: seeing everyone's attendance, comments and shifts follows View on "Staff: members list" (the supervisor, as the list was); **Comments for others** and **Set shift schedules** (the admin's).
- Customer phone numbers: a view-only page **Customer phone numbers in searches** (the accountant, the supervisor, the head barista: every role that may search but staff, as before; reception never reaches the search). Who may search stays fixed.
- Hotel: renaming a guest and changing the channel before a bill follow Hotel bookings Change (the same holders as `NAME_ROLES`); **Change who collects after check-out** (Hotel bookings), **Remove a rate or mapping for good** and **Out of order** (Hotel settings), the admin's.
- Loyalty `scope=all` (the Sulimha Durbar picker) follows Hotel settings Change (only the admin holds it by default).
- Order Log: **Change a payment method** (migration 086, 2027-01-02: the admin's by default, sensitive, any role can be given it).
- Order Log: **Daily profit report** and **Recalculate costs**; Menu: **See costs** (an item's costing); ingredients: **Set the cost per unit** (per department). All the admin's.
- School fee reports: **Export** (the Excel and PDF), held by the API's holders before, the accountant and the head barista (decision 2). The web download buttons follow it, so the head barista now sees them.
- Credit notes and voids (decision 1): the wording now says they are the admin's and the accountant's today and are not changeable in bundles; they stay locked.
- Dead role lists deleted (`deadRoleLists.test.ts` keeps them gone).

Still decided by role name, with the reason:
- Locked (section 2.4): voids, credit notes and refunds, reprints, the VAT switches, Sulimha's chart approval and opening balances, renaming a guest once a bill is issued.
- Build 15 (2026-12-21) converted housekeeping's Start/Done/Ready, the Room Stays lists, the service requests' admin path and the Owner page's drawer, stock and calendar-sync reminders (see the Build 15 paragraph at the end). Left by role name: the customer search list (`CUSTOMER_PICK_ROLES`, a fixed rule; custom roles follow their pages), the Owner page's backup and removals (the admin), closing a stay with extras owed and renaming a guest once a bill is issued (locked), and Sulimha's chart approval (the accountant, or the admin when the accountant is away).
- Not on the owner's round-3 list, so left for Build 14: housekeeping's Start, Done and Ready (`HK_ROLES`), the old Room Stays lists still in use (`MONEY_ROLES`, `HISTORY_ROLES` and closing a stay with extras owed in `routes/stays.ts`), the hotel service requests' admin path, who may search customers (`CUSTOMER_PICK_ROLES`), the Owner page's backup, removals, drawer, stock and calendar-sync reminders, the cash drawer's `DRAWER_ROLES` and `PAY_VIEW`, `GL_ROLES`, `FIN` on purchase bills.

Build 12 is the activity log (addendum 1 part 2, migration 063); the owner moved it out of Build 11 on 2026-12-20. Built on branch ird-build-12 (2026-12-21): every write route logs a plain sentence, and Users > Activity (the admin's, on the locked list) reads it. Next: Build 13, custom roles.

Build 13 Part A (branch ird-build-13, 2026-12-21, migration 064) added three actions: Cash drawer "Close the drawer at the end of the day" (drawer_close: accountant, supervisor, head barista; it was the only Change route of the drawer, so the drawer's everyday work is now Add only), Purchase bills "Record a purchase without a bill" (cash_voucher_add: accountant) and "Review purchases without a bill" (cash_voucher_review: accountant). The count cycle setting is Approve on the department's stock. Part B is custom roles: migration 066 (Build 13b took 065 for the purchase supplier guard), on branch ird-build-14.

What Build 11 needed from Build 10: the area check helpers (`can`, `deptRefusal`, `stockScope` in `lib/access.ts`) are the pattern every converted check follows. A user's role stays one text column; a custom role is a row with a key, a name and its bundles, and `GRID_ROLES` comes from that table instead of a constant.

## 2. Every place that tests a role by name

The full list, line by line, is in the appendix (433 lines: 285 in the API, 148 in the web; it includes the definitions and imports of each guard). This section groups them by what they protect. "Area" is the area the check should become in Build 11 (an existing one, or a new one marked *new*). **Lock** = a tax-compliance rule I propose to keep fixed to named roles (admin, accountant) even after Build 12: invoices, credit notes, voids, reprints, month close, the VAT switches, users, backups and the IRD role.

### 2.1 Guards in the middleware and the access engine (API)

| Check | Where | Protects | Becomes | Lock |
|---|---|---|---|---|
| `requireAdmin` | middlewares/auth.ts:75; on 49 routes: auth.ts (13), orders.ts (7), hotelImport.ts (6), events.ts (5), inventory.ts (4), stockCounts.ts (4), menu.ts (3), loyalty.ts (3), waste.ts, equipment.ts, system.ts, staff.ts (1 each) | Users and bundles; KOT cancel, bill corrections, the print log and profit (orders); the sheet import; event rewards and rules, claim voids; deleting ingredients, waste, equipment; approving stock requests and counts, count settings; retiring and restoring menu items, a recipe's costing; loyalty points by hand and rewards; system health; shifts | Users, bundles, corrections, print log: stay. The rest: *new* sensitive areas per page in Build 12 (`stock_approve`, `menu_retire`, `loyalty_rewards`, `events_setup`, `hotel_import`, `system`, `shifts_edit`) | Users, bundles, bill corrections, the print log: **lock** |
| `requireAdminOrSupervisor` | middlewares/auth.ts:83; one route, orders.ts:716 (staff.ts imports it but does not use it) | Cancelling a paid bill (a credit note) | *new* `bill_cancel` (Build 12) | Cancel a paid bill: **lock** |
| `requireAdminOrAccountant` | middlewares/auth.ts:92; opcosting.ts (17 routes), expenses.ts (1) | Costing, the operating P&L, break-even; one expense route | *new* `costing` (view, edit); `expenses` | No |
| Reception confined | middlewares/auth.ts:40 | Reception reaches only /stays, /hotel, its own login | Build 11: a property of the role ("hotel only"), not of the name | No |
| Housekeeping confined | middlewares/auth.ts:44 | Housekeeping reaches only its hotel screen | As reception | No |
| The IRD officer | middlewares/auth.ts:53, lib/ird.ts:15 `IRD_ROLE` and `IRD_ROUTES` | A read-only login with a fixed list of routes and an end date | Stays a fixed role, outside the grid | **lock** |
| `CONFINED` | lib/access.ts:379 | Which areas reception and housekeeping can use at all | Build 11: from the role's "hotel only" flag | No |
| `GRID_ROLES`, `ROLE_NAME` | lib/access.ts:20 and its `ROLE_NAME` | The roles shown in the grid and their names | Build 11: the roles table | No |
| `ROLES` | routes/auth.ts:17 | The roles a user can be given | Build 11: built-in roles plus the custom roles table | No |
| The admin always passes | lib/access.ts:337, 370, 373, 420, 445 | The admin has everything | Stays | **lock** |
| The last admin | routes/auth.ts:373, 404 | Never remove or demote the last admin | Stays | **lock** |
| `OWN_DEPT` (head chef, head barista) | lib/access.ts, `splitKey` | Only reads rows from before migration 061 | Delete once 061 has run on the server | No |
| `hideCosts` | middlewares/hideCosts.ts:19 | Cost and profit fields stripped for everyone but the admin and the accountant | *new* sensitive area `costs` (view) | No (owner's rule, not a tax rule) |

### 2.2 Role lists in the API routes

| List | Where | Protects | Becomes | Lock |
|---|---|---|---|---|
| `DRAWER_ROLES` | routes/cash.ts:16 (used :27) | Who sees the drawer day | `cash_drawer` view (already the route's area: delete the list) | No |
| `PAY_VIEW` | routes/cash.ts:17 (:110) | Who sees a salary paid from the drawer | *new* `salaries` (view) | No |
| `GL_ROLES` | routes/gl.ts:50 (:58) | Ledger screens | `accounts` (the route's area already) | No |
| VAT switch, VAT date, VAT number, abbreviated limit, ledger start | routes/gl.ts:84, 91, 108, 122, 148 (`role !== "admin"`) | Switching VAT on and its settings; the ledger start date | Stay | **lock** |
| `MENU_ROLES` | routes/menu.ts:12 (:13) | Menu edits | `menu` edit | No |
| `REMOVE_ROLES` | routes/orders.ts:965 (:968) | Taking items off an unpaid bill | *new* `pos_remove_items` (Build 12) | No |
| The last item on a KOT | routes/orders.ts:992, 1010 | Only the admin takes the last item off a KOT | *new* `kot_cancel` | No |
| Supervisor cancels today only | routes/orders.ts:728 | A supervisor cancels only today's paid bills | Part of `bill_cancel` | **lock** |
| `PAY_ROLES` | routes/payroll.ts:18 (:24) | Payroll | *new* `payroll` (view, edit); approve stays the admin's | Approving payroll: owner's rule |
| Fine on a payslip | lib/payroll.ts:52, 128 | Only the admin sets a fine | Stays with payroll approval | No |
| `APPROVERS` | routes/purchaseRequests.ts:19 (:24, :82, :96, :123) | Who approves or rejects a purchase-bill request; approvers do not send requests | *new* `purchase_approve` | No |
| `FIN`, `VIEW` | routes/purchases.ts:28 (:34, :57, :198, :297, :354), :29 (unused) | Money columns of purchase bills; `VIEW` is dead code | `purchases` view; delete `VIEW` | No |
| `ADMIN_ROLES` | routes/receivables.ts:24 (:236, :316, :417, :459, :533, :560) | Voiding receipts and credit notes, credit terms, cancel and move invoices | Voids, credit notes, cancel and move: stay; terms: `credit_control` | **lock** (voids, credit notes, cancelling invoices) |
| `VIEW_ROLES`, `WRITE_ROLES` | routes/receivables.ts:21, 23; routes/settlements.ts:13, 14 | Nothing: never used (the grid replaced them) | Delete | No |
| `REPORT_ROLES` | routes/reports.ts:31 (:33) | Report exports | `reports` | No |
| `TAX_ROLES` | routes/taxes.ts:20 (:22) | VAT and TDS payments | `taxes` | **lock** (VAT return and payment) |
| `FEE_CORRECT` | routes/school.ts:237 (:248, :254, :260, :298, :314) | Withdrawals, cancels, fee credit notes, refunds | Stay | **lock** (credit notes, refunds) |
| `FEE_COMPLETE` | routes/school.ts:238 | Nothing: never used | Delete | No |
| Batch dates after the start, discounts | routes/school.ts:106, 202 | Only the admin changes a started batch's dates or gives a discount | *new* `school_discounts` | No |
| `SCHOOL_VIEW`, `SCHOOL_SETUP`, `SCHOOL_ADMIT` | lib/school.ts:14-16 (routes/school.ts:17) | School screens | `school`, `school_setup` (already areas) | No |
| `STAY_ROLES`, `VIEW_ROLES`, `BILL_ROLES` | routes/stays.ts:27, 28, 33 | Nothing: never used | Delete | No |
| `MONEY_ROLES`, `HISTORY_ROLES`, `COST_ROLES` | routes/stays.ts:29, 32, 30 (:121, :122, :129) | The stay folio with amounts, the stay history, costs | `hotel_money` view, `hotel_desk` view, `costs` | No |
| Closing a stay with extras owed | routes/stays.ts:364 | Only the admin | *new* `hotel_overrides` | No |
| `VIEW`, `EDIT`, `OVERRIDE`, `FX_EDIT` | routes/hotel.ts:25-28 (`OVERRIDE` :488; the others unused) | Hotel overrides (a room not Ready); the rest is dead code | `hotel_overrides`; delete the others | No |
| Extra bed, a rate that differs, Sulimha's VAT | routes/hotel.ts:98, 138, 344, 436, 836 | Admin-only hotel decisions; Sulimha's VAT switch | `hotel_overrides`; Sulimha's VAT stays | Sulimha's VAT: **lock** |
| `MONEY`, `ADJUST`, `OUTCOME`, `CREDIT` | routes/hotelFolio.ts:21-24 (`ADJUST` :71, :105; `CREDIT` lib/hotelDocs.ts:134, 140, 225, routes/hotelFolio.ts:267; `OUTCOME` unused) | Folio discounts and reversals, hotel credit notes | `hotel_money` edit, *new* `hotel_adjust`; credit notes stay | Credit notes: **lock** |
| Late charge, charge items + VAT | routes/hotelFolio.ts:90, 388, 392 | Admin after check-out; the one-time VAT marking | `hotel_overrides`; the VAT marking stays | VAT marking: **lock** |
| `VOIDERS` | routes/hotelSettle.ts:19, routes/sulimhaBooks.ts:34 | Voiding settlements and Sulimha's book entries | Stay | **lock** |
| Who collects after check-out | lib/hotelSettle.ts:436 | Admin only | `hotel_overrides` | No |
| `HK_ROLES` | lib/hotel.ts:32 (:43; routes/hotel.ts:15, :618) | Start, Done, Ready on housekeeping | `housekeeping` edit | No |
| Out of order | lib/hotel.ts:38 | Only the admin takes a room out of use | `hotel_setup` | No |
| `NAME_ROLES` | lib/hotelBookingEdit.ts:12 (:28, :66), :32, :90 | Renaming a guest; after a bill only the admin; direct or walk-in channel change | `hotel_desk` edit; after a bill stays | Renaming on an issued bill: **lock** |
| Reprints | lib/hotelFolio.ts:370 | Only the admin reprints a Sulimha document | Stays | **lock** |
| Service requests | lib/hotelService.ts:36 | The admin's way round a refusal | `hotel_overrides` | No |
| Month close with a cash difference | lib/monthClose.ts:124 | Only the admin closes a month with a drawer difference | Stays | **lock** |
| Sulimha's chart decisions | lib/sulimhaChart.ts:206 | The accountant decides, the admin decides the accountant's own requests | Stays | **lock** |
| `OWNER_ROLES`, owner sections | lib/owner.ts:26, 228, 232, 244, 249, 317-322 | Which Owner page sections each role gets; backup and removals for the admin | *new* `owner_money`, `owner_school`; backup stays | Backup: **lock** |
| `COST_ROLES` | lib/stockLedger.ts:156 (routes/stockCounts.ts:16, :217) | Rs values on stock counts | `costs` | No |
| `CUSTOMER_PICK_ROLES`, staff without phones | routes/accounts.ts:20 (:23), :32 | The customer picker; staff do not see phone numbers | *new* `customer_phones` (view) | No (privacy rule) |
| Backups | routes/backups.ts:18 | Only the admin starts a backup | Stays | **lock** |
| Ingredients: cost, stock edit, department move | routes/inventory.ts:49, 74, 89, 97, 162, 219 | The admin sets a cost, edits stock directly, moves an ingredient between departments, approves adjustments; the export's values | *new* `stock_approve` (Build 12); values: `costs` | No |
| Menu retire message | routes/menu.ts:222 | Wording only | Follows `menu_retire` | No |
| Staff page | routes/staff.ts:110, 137 | The admin's view of staff records | `staff` edit | No |
| Sulimha audit trail | routes/sulimhaBooks.ts:85 | Passes the user's role to the trail | Nothing to change | No |

### 2.3 The web app

| Check | Where | Protects | Becomes | Lock |
|---|---|---|---|---|
| `PAGE_GATE` role lists and `orRoles` | lib/access.ts:20, 25, 27, 30, 38, 39 | Users, monthly conversion, payroll, the IRD officer on Hotel, Data export, Settings | Users and Data export stay; payroll: `payroll`; Settings: any signed-in role | Users, Data export: **lock** |
| `BILL_APPROVERS` | lib/access.ts:62 | The same as the API's `APPROVERS` | `purchase_approve` | No |
| Sidebar `roles:` | components/layout/Sidebar.tsx:27-51 (25 lines) | The menu entries before the access check | Build 11: the menu from `page()` alone (the grid) | No |
| Reprints and print buttons | components/hotel/Folio.tsx:94, 119, 123, 187, 239, 241; CounterSales.tsx:177; SulimhaAccounts.tsx:306; PlatformMoney.tsx:50 | Only the admin reprints | Stay | **lock** |
| Folio admin actions | components/hotel/Folio.tsx:145, 273, 327, 336 | Late charges, voiding a payment, recording a balance as owed | `hotel_overrides`; voids stay | Voids: **lock** |
| Sulimha's opening reopen | components/hotel/SulimhaAccounts.tsx:267 | Admin only | Stays | **lock** |
| Cost and profit | components/ProfitTodayCard.tsx:12; pages/expenses.tsx:213, 214; pages/inventory.tsx:99, 106, 178, 586 | Profit, P&L and cost fields | `costs` | No |
| Invoice fixes | components/InvoiceFix.tsx:21 | Correcting an invoice | Stays | **lock** |
| School corrections | components/school/Corrections.tsx:86, 116 | Fee corrections; completing a batch (admin, head barista) | Corrections stay; completing: `school_setup` | Corrections: **lock** |
| School tabs | pages/school.tsx:307-319 | Fee reports hidden from the supervisor; downloads | `school_reports` | No |
| Admin-only buttons | pages/inventory.tsx:172, 984, 1035, 1042, 1105, 1339, 1348; StockLedger.tsx:159; StockRequestsCard.tsx:19 | Delete, direct adjust, department move, count decisions | `stock_approve` (Build 12) | No |
| Buy more | pages/inventory.tsx:1037 | The purchase bill link: the admin, the accountant, or a role that sends bills for approval | `purchases` edit or `requestDepts` (done in Build 10 for the requester part) | No |
| Supplier gaps banner | pages/inventory.tsx:879 | Shown to five roles | `suppliers` view | No |
| Cash drawer | pages/cash-drawer.tsx:98, 125, 230 | Changing the opening cash; reopening a closed day | Stay | **lock** |
| Hotel | pages/hotel.tsx:71, 129, 394, 481-483, 561; lib/hotelNav.ts:26 | Extra bed, renaming after a bill, out of order, the IRD and housekeeping tab lists | `hotel_overrides`; the IRD tab list stays | IRD, renaming on a bill: **lock** |
| Users page | pages/users.tsx:40-74, 184-188 | Creating users and IRD logins | Stays | **lock** |
| Reports | pages/reports.tsx:46, 52 | Reports page for the admin and the accountant | `reports` | No |
| Account conversion | pages/account-conversion.tsx:28, 33 | Monthly-account conversion | Stays (retired feature) | No |
| Payroll | pages/payroll.tsx:77, 178, 275 | Approving and voiding | Stay with the API's payroll rules | No |
| Admin flags | pages/chart-of-accounts.tsx:34, dashboard.tsx:52, 199, loyalty.tsx:60, order-log.tsx:234, orders.tsx:109, owner.tsx:141, receivables.tsx:538, settlements.tsx:26, staff.tsx:724, 726, stays.tsx:40-41, 162; ServerStatsCard.tsx:45 | Admin-only buttons that follow the API's fixed rules | Each follows its API rule above | As the API rule |
| Start page | contexts/auth.tsx:85 | The admin starts on the Owner page | A role setting in Build 11 | No |

### 2.4 The locked list I propose (never grantable)

1. Users, bundles and roles (and the last-admin rule).
2. The IRD officer's login and its fixed route list.
3. Both VAT switches, the VAT number and date, the abbreviated-invoice limit, the ledger start date.
4. Credit notes, voids and reversals (receipts, purchases, payments, settlements, Sulimha's book, cash movements, fees), cancelling or moving an invoice, cancelling a paid bill. Today credit notes and voids are the admin's and the accountant's (a few voids the admin's alone; a supervisor may cancel a paid bill of the same day); no bundle changes who does them (owner, 2026-12-20).
5. Reprints and the print log.
6. Month close and reopen, reopening a posted day or a drawer day, confirming and reopening opening balances.
7. Backups and the data export.

Everything else in section 2 can become an area or a sensitive area.

## 3. Routes that still say "fixed"

`ROUTE_ACCESS` has 448 entries: 156 say `fixed`, 3 `signedIn`, the rest an area. Pattern rules add 7 more fixed ledger routes (`GL_FIXED`) and the report export (each report checks its own area). **164 fixed routes in all.** By page:

| Page | Fixed | What they do |
|---|---|---|
| Payroll | 27 | All of payroll: employees, salary structures, runs, payslips, payments, advances, rules and slabs, reports (the admin and the accountant; approving, voids and employees the admin) |
| Costing (Expenses > Operating costs) | 16 | Break-even, the operating P&L, rates, profiles and resources (admin, accountant) |
| Users | 13 | Users, passwords, bundles, role bundles, the access screen (admin) |
| School | 9 | Withdrawals, cancels, refunds, fee credit notes, voids, adjustments |
| Inventory | 7 | Delete an ingredient, approve or reject stock requests, decide and review counts, count settings (admin) |
| Accounts (old) | 7 | Customer accounts and the monthly-account conversion |
| Hotel import | 6 | The bookings sheet import (admin) |
| Purchase bills | 6 | Void a bill; the request flow (who sends and who approves is decided in the handler) |
| Orders | 5 | Cancel a paid bill, corrections, cancel a KOT, the print log, remove an item |
| Hotel books (Sulimha) | 5 | Chart decisions and approval, LHC links, confirming and reopening the opening |
| Events | 5 | Rewards and rules, steps, voiding a claim (admin) |
| Menu | 4 | Edit an item (cost fields), its costing, retire and restore |
| Ledger (`GL_FIXED`) | 7 | Reopen the opening, a day or a month, close a month, confirm the opening, report and ledger settings |
| Cash drawer | 3 | Void a movement, reopen a day, change the opening cash |
| Loyalty | 3 | Points by hand, reward levels |
| Profit | 3 | Daily profit and its recalculation |
| Hotel money | 10 | Voids (payments, platform and device settlements, cash counts), reversing a folio line, credit notes, owed-by, commissions, charge items + VAT, counter sales |
| Hotel rooms | 1 | Out of order |
| Receivables | 2 | Cancel or move a credit invoice |
| Credit notes | 2 | Issue and void a credit note |
| Other voids | 6 | Supplier payments, debit notes, expenses, receipts, settlements, tax payments |
| System | 7 | Health, server stats, speed, the daily summary and low-stock alerts, backups (status and request) |
| Data export | 2 | The data sets (admin, accountant, IRD) |
| Order corrections, print log | 2 | Lists for the admin |
| Waste, equipment | 2 | Delete (admin) |
| Staff | 1 | Shifts (admin) |
| Reports export | 1 | One route for every export; each checks its report's area |

Of these, roughly 70 are on the locked list (section 2.4); about 60 (payroll, costing, events and loyalty setup, the hotel import, count and request decisions, retire and restore) are candidates for sensitive areas in Build 12; the rest are admin tools (system, users) that stay.

## Appendix: every line

Produced by a script that matches a role literal compared with `===` or `!==`, an array of role names, `requireAdmin*`, the role-list constants and `orRoles` / `roles: [` (comments skipped).

### API (artifacts/api-server/src): 285 lines

| Where | Code |
|---|---|
| lib/access.ts:20 | `export const GRID_ROLES = ["accountant", "supervisor", "staff", "head_chef", "head_barista", "reception", "housekeeping"] as const;` |
| lib/access.ts:275 | `export const BUNDLES_PER_ROLE = 10;` |
| lib/access.ts:337 | `if (role === "admin") return Object.fromEntries(AREAS.map(a => [a.key, { view: true, edit: a.levels.includes("edit") }]));` |
| lib/access.ts:370 | `return effectiveFrom(role === "admin" ? ({} as State) : await loadState(), role);` |
| lib/access.ts:373 | `if (role === "admin") return true;` |
| lib/access.ts:381 | `housekeeping: ["housekeeping"],` |
| lib/access.ts:420 | `if (role === "admin") return null;` |
| lib/access.ts:445 | `if (role === "admin") return null;` |
| lib/hotel.ts:32 | `export const HK_ROLES = ["admin", "supervisor", "reception", "housekeeping"];` |
| lib/hotel.ts:38 | `if (role !== "admin") return "Only the admin puts a room out of order or back in use.";` |
| lib/hotel.ts:43 | `if (!HK_ROLES.includes(role)) return "Only reception, a supervisor or the admin changes a room's cleaning status.";` |
| lib/hotelBookingEdit.ts:12 | `const NAME_ROLES = ["admin", "supervisor", "reception"];` |
| lib/hotelBookingEdit.ts:28 | `if (!NAME_ROLES.includes(role)) throw new HotelError(403, "Only reception, a supervisor or the admin can change the guest's name.");` |
| lib/hotelBookingEdit.ts:32 | `if (role !== "admin") throw new HotelError(403, 'A bill is already issued for this booking: only the admin can change the guest's name (${RE…` |
| lib/hotelBookingEdit.ts:66 | `if (!NAME_ROLES.includes(role)) throw new HotelError(403, "Only reception, a supervisor or the admin can change the channel.");` |
| lib/hotelBookingEdit.ts:90 | `if ((to.kind === "direct" \|\| to.kind === "walk_in") && role !== "admin") {` |
| lib/hotelFolio.ts:370 | `if (role !== "admin") throw new HotelError(403, "This document was printed already. Only the admin can reprint it (as a Copy of Original).")…` |
| lib/hotelService.ts:36 | `if (role !== "admin") return '${head}, or ask the admin.';` |
| lib/hotelSettle.ts:436 | `if (role !== "admin") throw new HotelError(403, "Only the admin can change who collects after check-out.");` |
| lib/ird.ts:15 | `export const IRD_ROLE = "ird";` |
| lib/monthClose.ts:124 | `if (cash && role !== "admin") throw new LedgerError(400, '${CASH_CHECK}: the ledger shows Rs. ${cash.ledger.toFixed(2)}, the drawer counted …` |
| lib/owner.ts:26 | `export const OWNER_ROLES: OwnerRole[] = ["admin", "accountant", "supervisor", "head_barista"];` |
| lib/owner.ts:27 | `const MONEY: OwnerRole[] = ["admin", "accountant"];` |
| lib/owner.ts:228 | `if (money \|\| role === "head_barista") await item("fees overdue", async () => { // A10` |
| lib/owner.ts:232 | `if (role !== "head_barista") {` |
| lib/owner.ts:244 | `if (role === "admin") { // A15 the backup (owner only)` |
| lib/owner.ts:249 | `if (role === "admin" \|\| role === "supervisor") await item("hotel calendar sync", async () => { // H1-H5 (step 10 H4, owner 2026-12-03)` |
| lib/owner.ts:317 | `if (money \|\| role === "head_barista") out.school = await part("school", () => cached(slowCache, 'school:${today}', 600000, () => school(to…` |
| lib/owner.ts:318 | `if (role === "admin") out.backup = { at: backupStamp().at?.toISOString() ?? null };` |
| lib/owner.ts:319 | `if (role === "admin") out.removals = await part("removals", () => removals(today));` |
| lib/owner.ts:322 | `if (role === "admin" && failed.length) list.unshift({ code: "A0", level: "red", text: 'Part of this view could not be loaded: ${failed.join(…` |
| lib/payroll.ts:128 | `if (ADMIN_ONLY.includes(k) && role !== "admin" && String(body[k] ?? "") !== String((p as any)[k] ?? "")) fail(403, "Only the admin can set a…` |
| lib/school.ts:14 | `export const SCHOOL_VIEW = ["admin", "accountant", "supervisor", "head_barista"];` |
| lib/school.ts:15 | `export const SCHOOL_SETUP = ["admin", "head_barista"];          // courses and batches` |
| lib/school.ts:16 | `export const SCHOOL_ADMIT = ["admin", "supervisor", "head_barista"];` |
| lib/stockLedger.ts:156 | `export const COST_ROLES = ["admin", "accountant"];` |
| lib/stockLedger.ts:159 | `if (COST_ROLES.includes(role)) return x;` |
| lib/sulimhaBooks.ts:43 | `const REAL_MONEY = sql.raw('(p.mode IS NULL OR p.mode NOT IN ('ota_collect','agency_credit','on_account'))');` |
| lib/sulimhaBooks.ts:50 | `WHERE p.reservation_id = r.id AND p.day <= ${day} AND ${activeAt("p", day, "hotel_payment")} AND ${REAL_MONEY}), 0) AS r_,` |
| lib/sulimhaChart.ts:206 | `const deciderOk = role === "accountant" \|\| (role === "admin" && asker?.role === "accountant");` |
| lib/sulimhaChart.ts:207 | `if (!deciderOk) throw new LedgerError(403, asker?.role === "accountant" ? "The admin decides a change the accountant asked for." : "The acco…` |
| lib/sulimhaChart.ts:225 | `if (!["accountant", "admin"].includes(role)) throw new LedgerError(403, "The accountant or the admin approves Sulimha's chart.");` |
| middlewares/auth.ts:7 | `import { IRD_ROLE, irdRefusal, irdExpiresOn, irdExpired } from "../lib/ird";` |
| middlewares/auth.ts:40 | `if (dbUser.role === "reception" && !/^\/api\/(stays(\/\|\?\|$)\|hotel(\/\|\?\|$)\|auth\/(me\|change-password))/.test(req.originalUrl)) {` |
| middlewares/auth.ts:44 | `if (dbUser.role === "housekeeping" && !/^\/api\/(hotel\/(housekeeping\|setup\|rooms\/\d+\/status)(\/\|\?\|$)\|auth\/(me\|change-password))/.…` |
| middlewares/auth.ts:53 | `if (dbUser.role === IRD_ROLE) {` |
| middlewares/auth.ts:75 | `export function requireAdmin(req: AuthRequest, res: Response, next: NextFunction): void {` |
| middlewares/auth.ts:76 | `if (req.user?.role !== "admin") {` |
| middlewares/auth.ts:83 | `export function requireAdminOrSupervisor(req: AuthRequest, res: Response, next: NextFunction): void {` |
| middlewares/auth.ts:84 | `if (req.user?.role !== "admin" && req.user?.role !== "supervisor") {` |
| middlewares/auth.ts:92 | `export function requireAdminOrAccountant(req: AuthRequest, res: Response, next: NextFunction): void {` |
| middlewares/auth.ts:94 | `if (role !== "admin" && role !== "accountant") {` |
| middlewares/hideCosts.ts:19 | `res.json = (body: any) => (req.user?.role === "admin" \|\| req.user?.role === "accountant" ? send(body) : send(strip(body)));` |
| routes/accountConversion.ts:36 | `if (!["admin", "accountant"].includes(role)) { res.status(403).json({ error: "Only the admin or the accountant can see the conversion previe…` |
| routes/accountConversion.ts:146 | `if (!["admin", "accountant"].includes(role)) { res.status(403).json({ error: "Not allowed" }); return; }` |
| routes/accounts.ts:20 | `const CUSTOMER_PICK_ROLES = ["admin", "accountant", "supervisor", "head_barista", "staff", "reception"];` |
| routes/accounts.ts:23 | `if (!CUSTOMER_PICK_ROLES.includes(role)) { res.status(403).json({ error: "Not allowed" }); return; }` |
| routes/accounts.ts:32 | `res.json(role === "staff" ? rows.map(({ phone: _p, ...r }) => r) : rows);` |
| routes/accounts.ts:39 | `if (!["admin", "supervisor", "head_barista"].includes(role ?? "")) { res.status(403).json({ error: "Not allowed" }); return; }` |
| routes/auth.ts:4 | `import { AREAS, AREA, GRID_ROLES, FIXED_RULES, BUNDLES_PER_ROLE, CONFINED, ROLE_NAME, accessOf, clearAccessCache, loadState, effectiveFrom, …` |
| routes/auth.ts:8 | `import { authenticate, requireAdmin, type AuthRequest } from "../middlewares/auth";` |
| routes/auth.ts:12 | `import { IRD_ROLE, irdExpiresOn, irdExpired } from "../lib/ird";` |
| routes/auth.ts:17 | `export const ROLES = ["admin", "accountant", "supervisor", "staff", "head_chef", "head_barista", "reception", "housekeeping", "ird"]; // hou…` |
| routes/auth.ts:35 | `const ird = user?.role === IRD_ROLE; // Build 5 Part D: an IRD login's sign-ins go to Sulimha's audit trail ("sulimha ird ...")` |
| routes/auth.ts:99 | `for (const role of GRID_ROLES) {` |
| routes/auth.ts:109 | `if (change.bundleId != null && !change.role && !GRID_ROLES.some(r => state.roles.get(r)?.includes(change.bundleId!))) reason = "This bundle …` |
| routes/auth.ts:132 | `router.get("/auth/access", authenticate, requireAdmin, async (_req: AuthRequest, res: Response): Promise<void> => {` |
| routes/auth.ts:139 | `basedOnChanged: !!(m.basedOn && m.basedOnHash && baseNow !== m.basedOnHash), roles: GRID_ROLES.filter(r => state.roles.get(r)?.includes(b.id…` |
| routes/auth.ts:142 | `for (const role of GRID_ROLES) {` |
| routes/auth.ts:149 | `res.json({ areas: AREAS.map(({ key, label, group, levels, hint }) => ({ key, label, group, levels, hint })), bundles, roles, fixed: FIXED_RU…` |
| routes/auth.ts:153 | `router.post("/auth/bundles", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {` |
| routes/auth.ts:181 | `router.patch("/auth/bundles/:id", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {` |
| routes/auth.ts:206 | `router.delete("/auth/bundles/:id", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {` |
| routes/auth.ts:213 | `const users = GRID_ROLES.filter(r => state.roles.get(r)?.includes(id));` |
| routes/auth.ts:222 | `router.get("/auth/bundles/:id/versions", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {` |
| routes/auth.ts:226 | `router.post("/auth/bundles/:id/restore", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {` |
| routes/auth.ts:249 | `router.put("/auth/roles/:role/bundles", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {` |
| routes/auth.ts:252 | `if (role === "admin") throw new AccessError("The admin's access is fixed: the admin always has everything.");` |
| routes/auth.ts:253 | `if (!(GRID_ROLES as readonly string[]).includes(role)) throw new AccessError('Unknown role: ${role}.');` |
| routes/auth.ts:257 | `if (ids.length > BUNDLES_PER_ROLE) throw new AccessError('A role can have at most ${BUNDLES_PER_ROLE} bundles. Combine some into one.');` |
| routes/auth.ts:272 | `router.post("/auth/roles/:role/add-area", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {` |
| routes/auth.ts:275 | `if (!(GRID_ROLES as readonly string[]).includes(role)) throw new AccessError('Unknown role: ${role}.');` |
| routes/auth.ts:283 | `if (!bundle && ids.length >= BUNDLES_PER_ROLE) throw new AccessError('${ROLE_NAME[role]} has ${BUNDLES_PER_ROLE} bundles already.');` |
| routes/auth.ts:326 | `router.get("/auth/users", authenticate, requireAdmin, async (_req, res): Promise<void> => {` |
| routes/auth.ts:329 | `const last = users.some(u => u.role === IRD_ROLE) ? new Map((await db.select().from(irdLoginsTable)).map(r => [r.userId, r.expiresOn])) : ne…` |
| routes/auth.ts:330 | `res.json(users.map(u => (u.role === IRD_ROLE ? { ...u, expiresOn: last.get(u.id) ?? null } : u)));` |
| routes/auth.ts:333 | `router.post("/auth/users", authenticate, requireAdmin, async (req, res): Promise<void> => {` |
| routes/auth.ts:347 | `if (role !== IRD_ROLE) {` |
| routes/auth.ts:365 | `router.patch("/auth/users/:id", authenticate, requireAdmin, async (req, res): Promise<void> => {` |
| routes/auth.ts:373 | `if (before.role === "admin" && role && role !== "admin" && (await adminsBesides(id)) === 0) { res.status(400).json({ error: "This is the las…` |
| routes/auth.ts:374 | `const finalRole = role \|\| before.role, irdTouched = finalRole === IRD_ROLE \|\| before.role === IRD_ROLE;` |
| routes/auth.ts:384 | `const expiresOn = expiryGiven ? lastDay(req.body.expiresOn) : finalRole === IRD_ROLE && before.role === IRD_ROLE ? await irdExpiresOn(id) : …` |
| routes/auth.ts:386 | `const by = (req as any).user?.username ?? null, wasLast = before.role === IRD_ROLE ? await irdExpiresOn(id) : null;` |
| routes/auth.ts:390 | `if (finalRole === IRD_ROLE) await tx.insert(irdLoginsTable).values({ userId: id, expiresOn, updatedBy: by }).onConflictDoUpdate({ target: ir…` |
| routes/auth.ts:395 | `finalRole === IRD_ROLE && (expiresOn ?? null) !== (wasLast ?? null) ? 'last day ${wasLast ?? "none"} to ${expiresOn ?? "none"}' : ""].filter…` |
| routes/auth.ts:396 | `res.json({ id: user.id, username: user.username, role: user.role, createdAt: user.createdAt, ...(finalRole === IRD_ROLE ? { expiresOn } : {}…` |
| routes/auth.ts:399 | `router.delete("/auth/users/:id", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {` |
| routes/auth.ts:404 | `if (u.role === "admin" && (await adminsBesides(id)) === 0) { res.status(400).json({ error: "This is the last admin." }); return; }` |
| routes/auth.ts:413 | `if (u.role === IRD_ROLE) await db.delete(irdLoginsTable).where(eq(irdLoginsTable.userId, id)); // Build 5 Part D` |
| routes/auth.ts:419 | `router.post("/auth/users/:id/reset-password", authRateLimiter, authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<…` |
| routes/backups.ts:12 | `if (!["admin", "accountant"].includes(role(req))) { res.status(403).json({ error: "Only the admin and the accountant see the backups." }); r…` |
| routes/backups.ts:18 | `if (role(req) !== "admin") { res.status(403).json({ error: "Only the admin starts a backup." }); return; }` |
| routes/cash.ts:16 | `const DRAWER_ROLES = ["admin", "supervisor", "head_barista", "accountant"];` |
| routes/cash.ts:17 | `const PAY_VIEW = ["admin", "accountant"]; // step 7: who may see a salary` |
| routes/cash.ts:27 | `if (!DRAWER_ROLES.includes((req.user?.role as string \| undefined) ?? "")) { res.status(403).json({ error: "Not allowed" }); return false; }` |
| routes/dataExport.ts:7 | `import { IRD_ROLE } from "../lib/ird";` |
| routes/dataExport.ts:12 | `if (["admin", "accountant", IRD_ROLE].includes((req.user?.role as string \| undefined) ?? "")) return true;` |
| routes/dataExport.ts:30 | `await audit({ username: req.user!.username, action: req.user!.role === IRD_ROLE ? "sulimha ird data exported" : "data_exported", ref: set.ke…` |
| routes/equipment.ts:4 | `import { authenticate, requireAdmin, deptAllowed, scopeOf, type AuthRequest } from "../middlewares/auth";` |
| routes/equipment.ts:98 | `router.delete("/equipment/:id", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {` |
| routes/events.ts:13 | `import { authenticate, requireAdmin, type AuthRequest } from "../middlewares/auth";` |
| routes/events.ts:67 | `router.post("/events/rewards", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {` |
| routes/events.ts:78 | `router.patch("/events/rewards/:id", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {` |
| routes/events.ts:93 | `router.put("/events/rules", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {` |
| routes/events.ts:103 | `router.put("/events/steps", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {` |
| routes/events.ts:255 | `router.post("/events/claims/:id/void", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {` |
| routes/expenses.ts:9 | `import { authenticate, requireAdminOrAccountant, type AuthRequest } from "../middlewares/auth";` |
| routes/expenses.ts:305 | `router.post("/expenses/:id/void", authenticate, requireAdminOrAccountant, async (req: AuthRequest, res: Response): Promise<void> => {` |
| routes/gl.ts:50 | `const GL_ROLES = ["admin", "accountant"];` |
| routes/gl.ts:58 | `function can(req: AuthRequest, res: Response, roles = GL_ROLES, msg = "The ledger is for the admin and the accountant."): boolean {` |
| routes/gl.ts:84 | `if (roleOf(req) !== "admin") { res.status(403).json({ error: "Only the admin can change the ledger start date." }); return; }` |
| routes/gl.ts:91 | `if (roleOf(req) !== "admin") { res.status(403).json({ error: "Only the admin switches VAT on (after VAT registration)." }); return; }` |
| routes/gl.ts:108 | `if (roleOf(req) !== "admin") { res.status(403).json({ error: "Only the admin sets the VAT registration date." }); return; }` |
| routes/gl.ts:122 | `if (roleOf(req) !== "admin") { res.status(403).json({ error: "Only the admin sets the VAT number." }); return; }` |
| routes/gl.ts:148 | `if (roleOf(req) !== "admin") { res.status(403).json({ error: "Only the admin changes the abbreviated invoice limit." }); return; }` |
| routes/gl.ts:385 | `if (!can(req, res, ["admin"], "Only the admin (the owner) confirms the opening balances.")) return;` |
| routes/gl.ts:391 | `if (!can(req, res, ["admin"], "Only the admin reopens confirmed opening balances.")) return;` |
| routes/gl.ts:443 | `if (!can(req, res, ["admin"], "Only the admin can change the report settings.")) return;` |
| routes/gl.ts:456 | `if (!can(req, res, ["admin"], "Only the admin can reopen a locked day.")) return;` |
| routes/gl.ts:479 | `if (!can(req, res, ["admin"], "Only the admin can reopen a closed month.")) return;` |
| routes/hotel.ts:15 | `import { HotelError, addDays, nightsOf, realDay, paxProblem, statusChange, HK_ROLES, STATUS_LABEL, uniqueViolation, resEvent, roomRow, setRo…` |
| routes/hotel.ts:25 | `const VIEW = ["admin", "supervisor", "reception", "accountant"];` |
| routes/hotel.ts:26 | `const EDIT = ["admin", "supervisor", "reception"];` |
| routes/hotel.ts:27 | `const OVERRIDE = ["admin", "supervisor"];` |
| routes/hotel.ts:28 | `const FX_EDIT = ["admin", "accountant"];` |
| routes/hotel.ts:98 | `if (extraBed && role !== "admin") throw new HotelError(403, "Only the admin can allow an extra bed.");` |
| routes/hotel.ts:138 | `if (differs && (channel?.kind === "direct" \|\| channel?.kind === "walk_in") && opts.role !== "admin") throw new HotelError(403, "This rate …` |
| routes/hotel.ts:344 | `if (b.extraBed !== undefined) { if (roleOf(req) !== "admin" && (b.extraBed === true) !== r.extraBed) throw new HotelError(403, "Only the adm…` |
| routes/hotel.ts:436 | `if ((ch?.kind === "direct" \|\| ch?.kind === "walk_in") && roleOf(req) !== "admin") {` |
| routes/hotel.ts:618 | `if (why) throw new HotelError(roleOf(req) && !HK_ROLES.includes(roleOf(req)) ? 403 : 400, why);` |
| routes/hotel.ts:836 | `if (roleOf(req) !== "admin") throw new HotelError(403, "Only the admin switches Sulimha's VAT.");` |
| routes/hotelFolio.ts:21 | `const MONEY = ["admin", "supervisor", "reception", "accountant"];   // the folio, charges, deposits, payments, invoices, the first print` |
| routes/hotelFolio.ts:22 | `const ADJUST = ["admin", "supervisor", "accountant"];               // discounts, reversing a folio line` |
| routes/hotelFolio.ts:23 | `const OUTCOME = ["admin", "supervisor"];                            // refunds and keeping a deposit (owner, 2026-12-02)` |
| routes/hotelFolio.ts:24 | `const CREDIT = ["admin", "accountant"];                             // credit notes` |
| routes/hotelFolio.ts:90 | `if (late && roleOf(req) !== "admin") throw new HotelError(403, "The guest has checked out. Only the admin can add a charge now, with a reaso…` |
| routes/hotelFolio.ts:164 | `if (!can(req, res, ["admin"], "Only the admin can record who owes the balance.")) return;` |
| routes/hotelFolio.ts:200 | `if (!can(req, res, ["admin"], "Only the admin can void a payment.")) return;` |
| routes/hotelFolio.ts:358 | `if (!can(req, res, ["admin", "reception"], "Only reception (or the admin) records a counter sale.")) return;` |
| routes/hotelFolio.ts:388 | `await run(res, async () => { if (roleOf(req) !== "admin") throw new HotelError(403, "Only the admin can do this."); return chargeItemsVatCou…` |
| routes/hotelFolio.ts:392 | `if (roleOf(req) !== "admin") throw new HotelError(403, "Only the admin can do this.");` |
| routes/hotelImport.ts:15 | `import { authenticate, requireAdmin, type AuthRequest } from "../middlewares/auth";` |
| routes/hotelImport.ts:45 | `router.get("/hotel/import", authenticate, requireAdmin, async (_req: AuthRequest, res: Response): Promise<void> => {` |
| routes/hotelImport.ts:51 | `router.post("/hotel/import/dry-run", authenticate, requireAdmin, express.raw({ type: () => true, limit: "5mb" }), async (req: AuthRequest, r…` |
| routes/hotelImport.ts:64 | `router.get("/hotel/import/:id", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {` |
| routes/hotelImport.ts:69 | `router.patch("/hotel/import/:id/rows/:row", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {` |
| routes/hotelImport.ts:91 | `router.put("/hotel/import/mappings", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {` |
| routes/hotelImport.ts:115 | `router.post("/hotel/import/:id/confirm", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {` |
| routes/hotelSettle.ts:19 | `const VOIDERS = ["admin", "accountant"];` |
| routes/inventory.ts:6 | `import { authenticate, requireAdmin, deptAllowed, scopeOf, type AuthRequest } from "../middlewares/auth";` |
| routes/inventory.ts:49 | `costPerUnit: req.user?.role === "admin" && costPerUnit != null && costPerUnit !== "" ? String(costPerUnit) : null,` |
| routes/inventory.ts:74 | `if (dept !== existing.department && req.user?.role !== "admin") { res.status(403).json({ error: "Only the admin can move an ingredient to th…` |
| routes/inventory.ts:89 | `if (req.user?.role !== "admin") {` |
| routes/inventory.ts:97 | `if (costPerUnit !== undefined && req.user?.role === "admin") updateData.costPerUnit = costPerUnit === null \|\| costPerUnit === "" ? null : …` |
| routes/inventory.ts:113 | `router.delete("/inventory/:id", authenticate, requireAdmin, async (req: AuthRequest, res): Promise<void> => {` |
| routes/inventory.ts:162 | `if (req.user?.role !== "admin") {` |
| routes/inventory.ts:219 | `const isAdmin = req.user?.role === "admin" \|\| req.user?.role === "accountant";` |
| routes/inventory.ts:362 | `router.get("/system/server-stats", authenticate, requireAdmin, async (_req, res): Promise<void> => {` |
| routes/inventory.ts:431 | `router.post("/inventory/requests/:id/approve", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {` |
| routes/inventory.ts:486 | `router.post("/inventory/requests/:id/reject", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {` |
| routes/loyalty.ts:6 | `import { authenticate, AuthRequest, requireAdmin } from "../middlewares/auth";` |
| routes/loyalty.ts:20 | `const archived = req.query.archived === "1" && ["admin", "supervisor"].includes((req.user?.role as string \| undefined) ?? "");` |
| routes/loyalty.ts:89 | `router.post("/loyalty/customers/:id/points", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {` |
| routes/loyalty.ts:142 | `router.post("/loyalty/rewards", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {` |
| routes/loyalty.ts:158 | `router.patch("/loyalty/rewards/:id", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {` |
| routes/loyalty.ts:285 | `const ARCHIVE_ROLES = ["admin", "supervisor"];` |
| routes/loyalty.ts:286 | `const PROMOTE_ROLES = ["admin", "supervisor", "reception"];` |
| routes/menu.ts:5 | `import { authenticate, requireAdmin, type AuthRequest } from "../middlewares/auth";` |
| routes/menu.ts:12 | `const MENU_ROLES = ["admin", "supervisor"];` |
| routes/menu.ts:13 | `const menuWriter = (req: AuthRequest, res: Response) => { if (MENU_ROLES.includes(req.user?.role ?? "")) return true; res.status(403).json({…` |
| routes/menu.ts:222 | `res.status(409).json({ needsRetire: true, error: req.user?.role === "admin" ? "This item has been sold, so it is retired instead: choose the…` |
| routes/menu.ts:233 | `router.post("/menu-items/:id/retire", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {` |
| routes/menu.ts:256 | `router.post("/menu-items/:id/restore", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {` |
| routes/menu.ts:295 | `router.get("/menu-items/:id/costing", authenticate, requireAdmin, async (req, res): Promise<void> => {` |
| routes/opcosting.ts:5 | `import { authenticate, requireAdminOrAccountant, type AuthRequest } from "../middlewares/auth";` |
| routes/opcosting.ts:50 | `router.get("/costing/config", authenticate, requireAdminOrAccountant, async (_req, res): Promise<void> => {` |
| routes/opcosting.ts:67 | `router.put("/costing/settings", authenticate, requireAdminOrAccountant, async (req, res): Promise<void> => {` |
| routes/opcosting.ts:84 | `router.post("/costing/resources", authenticate, requireAdminOrAccountant, async (req, res): Promise<void> => {` |
| routes/opcosting.ts:91 | `router.patch("/costing/resources/:id", authenticate, requireAdminOrAccountant, async (req, res): Promise<void> => {` |
| routes/opcosting.ts:103 | `router.delete("/costing/resources/:id", authenticate, requireAdminOrAccountant, async (req, res): Promise<void> => {` |
| routes/opcosting.ts:119 | `router.post("/costing/profiles", authenticate, requireAdminOrAccountant, async (req, res): Promise<void> => {` |
| routes/opcosting.ts:127 | `router.patch("/costing/profiles/:id", authenticate, requireAdminOrAccountant, async (req, res): Promise<void> => {` |
| routes/opcosting.ts:135 | `router.delete("/costing/profiles/:id", authenticate, requireAdminOrAccountant, async (req, res): Promise<void> => {` |
| routes/opcosting.ts:142 | `router.put("/costing/assign-profile", authenticate, requireAdminOrAccountant, async (req, res): Promise<void> => {` |
| routes/opcosting.ts:151 | `router.post("/costing/seed-defaults", authenticate, requireAdminOrAccountant, async (_req, res): Promise<void> => {` |
| routes/opcosting.ts:183 | `router.get("/costing/rates", authenticate, requireAdminOrAccountant, async (req, res): Promise<void> => {` |
| routes/opcosting.ts:190 | `router.get("/costing/month-summary", authenticate, requireAdminOrAccountant, async (req, res): Promise<void> => {` |
| routes/opcosting.ts:234 | `router.get("/profit/net-daily", authenticate, requireAdminOrAccountant, async (req, res): Promise<void> => {` |
| routes/opcosting.ts:374 | `router.get("/costing/pnl", authenticate, requireAdminOrAccountant, async (req, res): Promise<void> => {` |
| routes/opcosting.ts:383 | `router.get("/costing/pnl-year", authenticate, requireAdminOrAccountant, async (req, res): Promise<void> => {` |
| routes/opcosting.ts:391 | `router.get("/costing/break-even", authenticate, requireAdminOrAccountant, async (req, res): Promise<void> => {` |
| routes/opcosting.ts:421 | `router.get("/costing/menu-summary", authenticate, requireAdminOrAccountant, async (req, res): Promise<void> => {` |
| routes/orders.ts:5 | `import { authenticate, requireAdmin, requireAdminOrSupervisor } from "../middlewares/auth";` |
| routes/orders.ts:716 | `router.patch("/orders/:id/cancel", authenticate, requireAdminOrSupervisor, async (req: any, res): Promise<void> => {` |
| routes/orders.ts:728 | `if (req.user?.role === "supervisor") {` |
| routes/orders.ts:829 | `router.get("/profit/daily", authenticate, requireAdmin, async (req, res): Promise<void> => {` |
| routes/orders.ts:869 | `router.post("/profit/recalculate", authenticate, requireAdmin, async (_req, res): Promise<void> => {` |
| routes/orders.ts:910 | `router.post("/orders/:id/kots/:kot/cancel", authenticate, requireAdmin, async (req: any, res): Promise<void> => {` |
| routes/orders.ts:965 | `const REMOVE_ROLES = ["admin", "supervisor", "head_barista"];` |
| routes/orders.ts:968 | `if (!REMOVE_ROLES.includes(role)) { res.status(403).json({ error: "Only the admin, a supervisor or the head barista can remove items." }); r…` |
| routes/orders.ts:992 | `if (leftOnKot <= 0 && role !== "admin") { res.status(403).json({ error: 'This is the last item on KOT #${kot}. Ask the admin to cancel the K…` |
| routes/orders.ts:1010 | `if (now.filter(i => (i.kotNumber ?? 1) === kot).reduce((t, i) => t + i.quantity, 0) - qty <= 0 && role !== "admin") throw new Refused(403, '…` |
| routes/orders.ts:1133 | `router.post("/orders/:id/corrections", authenticate, requireAdmin, async (req: any, res): Promise<void> => {` |
| routes/orders.ts:1191 | `router.get("/order-corrections", authenticate, requireAdmin, async (_req, res): Promise<void> => {` |
| routes/orders.ts:1215 | `router.post("/orders/:id/print-log", authenticate, requireAdmin, async (req: any, res): Promise<void> => {` |
| routes/orders.ts:1232 | `router.get("/bill-print-logs", authenticate, requireAdmin, async (_req, res): Promise<void> => {` |
| routes/owner.ts:9 | `import { ownerSummary, dailySummaryHtml, OWNER_ROLES, type OwnerRole } from "../lib/owner";` |
| routes/owner.ts:16 | `const body = await ownerSummary(((OWNER_ROLES as string[]).includes(role) ? role : "supervisor") as OwnerRole);` |
| routes/payroll.ts:18 | `const PAY_ROLES = ["admin", "accountant"];` |
| routes/payroll.ts:24 | `function can(req: AuthRequest, res: Response, roles = PAY_ROLES, msg = "Payroll is for the admin and the accountant only."): boolean {` |
| routes/payroll.ts:28 | `const adminOnly = (req: AuthRequest, res: Response, what: string) => can(req, res, ["admin"], 'Only the admin can ${what}.');` |
| routes/purchaseRequests.ts:19 | `export const APPROVERS = ["admin", "accountant", "supervisor"];` |
| routes/purchases.ts:28 | `const FIN = ["admin", "accountant"];` |
| routes/purchases.ts:29 | `const VIEW = ["admin", "accountant", "supervisor", "head_chef", "head_barista"];` |
| routes/receivables.ts:21 | `const VIEW_ROLES = ["admin", "accountant", "supervisor", "head_barista"];` |
| routes/receivables.ts:23 | `const WRITE_ROLES = ["admin", "accountant", "supervisor", "head_barista"];` |
| routes/receivables.ts:24 | `const ADMIN_ROLES = ["admin", "accountant"];` |
| routes/receivables.ts:236 | `if (tds !== 0 && !ADMIN_ROLES.includes(roleOf(req))) { res.status(403).json({ error: "Only the admin or the accountant can record TDS withhe…` |
| routes/receivables.ts:316 | `if (!can(req, res, ADMIN_ROLES, "Only the admin or the accountant can void a receipt.")) return;` |
| routes/receivables.ts:417 | `if (!can(req, res, ADMIN_ROLES, "Only the admin or the accountant can issue credit notes.")) return;` |
| routes/receivables.ts:459 | `if (!can(req, res, ADMIN_ROLES, "Only the admin or the accountant can void a credit note.")) return;` |
| routes/receivables.ts:533 | `if (!can(req, res, ADMIN_ROLES, "Only the admin or the accountant can cancel an invoice.")) return;` |
| routes/receivables.ts:560 | `if (!can(req, res, ADMIN_ROLES, "Only the admin or the accountant can move an invoice to another customer.")) return;` |
| routes/reports.ts:4 | `import { IRD_ROLE, irdExport } from "../lib/ird";` |
| routes/reports.ts:31 | `const REPORT_ROLES = ["admin", "accountant"];` |
| routes/reports.ts:33 | `if (!REPORT_ROLES.includes((req.user?.role as string \| undefined) ?? "")) { res.status(403).json({ error: "Reports are for the admin and th…` |
| routes/reports.ts:135 | `const ird = req.user?.role === IRD_ROLE; // Build 5 Part D: an IRD login downloads only lib/ird.ts's reports` |
| routes/school.ts:106 | `if (roleOf(req) !== "admin") { res.status(403).json({ error: "The batch has started: only the admin can change its dates, with a reason." })…` |
| routes/school.ts:202 | `if (fee.discount > 0 && roleOf(req) !== "admin") throw new SchoolError(403, "Only the admin can give a discount or scholarship.");` |
| routes/school.ts:237 | `const FEE_CORRECT = ["admin", "accountant"];          // withdraw, cancel, refund` |
| routes/school.ts:238 | `const FEE_COMPLETE = ["admin", "head_barista"];` |
| routes/school.ts:266 | `if (!can(req, res, ["admin"], "Only the admin can give a discount after admission.")) return;` |
| routes/school.ts:275 | `if (!can(req, res, ["admin"], "Only the admin can void a fee invoice.")) return;` |
| routes/school.ts:281 | `if (!can(req, res, ["admin"], "Only the admin can void a fee credit note.")) return;` |
| routes/school.ts:322 | `if (!can(req, res, ["admin"], "Only the admin can void a refund.")) return;` |
| routes/settlements.ts:13 | `const VIEW_ROLES = ["admin", "accountant", "supervisor"];` |
| routes/settlements.ts:14 | `const WRITE_ROLES = ["admin", "accountant"];` |
| routes/settlements.ts:170 | `if (!can(req, res, ["admin"], "Only the admin can void a settlement.")) return;` |
| routes/staff.ts:6 | `import { authenticate, requireAdmin, requireAdminOrSupervisor, type AuthRequest } from "../middlewares/auth";` |
| routes/staff.ts:15 | `const isAdmin = ["admin", "supervisor"].includes(req.user!.role);` |
| routes/staff.ts:28 | `router.put("/staff/shifts/:userId", authenticate, requireAdmin, async (req, res): Promise<void> => {` |
| routes/staff.ts:74 | `const isAdmin = ["admin", "supervisor"].includes(req.user!.role);` |
| routes/staff.ts:110 | `const isAdmin = req.user!.role === "admin";` |
| routes/staff.ts:137 | `const isAdmin = req.user!.role === "admin";` |
| routes/staff.ts:152 | `const isAdmin = ["admin", "supervisor"].includes(req.user!.role);` |
| routes/stays.ts:27 | `const STAY_ROLES = ["admin", "supervisor", "reception"];                                          // open, close, cancel` |
| routes/stays.ts:28 | `const VIEW_ROLES = ["admin", "supervisor", "reception", "accountant", "head_barista", "staff", "head_chef"];` |
| routes/stays.ts:29 | `const MONEY_ROLES = ["admin", "accountant", "supervisor", "head_barista"];                     // see the folio with amounts` |
| routes/stays.ts:30 | `const COST_ROLES = ["admin", "accountant"];` |
| routes/stays.ts:32 | `const HISTORY_ROLES = ["admin", "accountant", "reception", "supervisor"];` |
| routes/stays.ts:33 | `const BILL_ROLES = ["admin", "accountant", "supervisor", "head_barista", "reception"];` |
| routes/stays.ts:121 | `const history = HISTORY_ROLES.includes(roleOf(req)) ? await stayHistory(stay.id) : null;` |
| routes/stays.ts:122 | `if (!MONEY_ROLES.includes(roleOf(req)) && !COST_ROLES.includes(roleOf(req))) { res.json({ ...stay, bills: null, history }); return; }` |
| routes/stays.ts:129 | `const showCost = COST_ROLES.includes(roleOf(req));` |
| routes/stays.ts:237 | `arrival: v.checkIn, departure: v.checkOut > v.checkIn ? v.checkOut : addDays(v.checkIn, 1), adults: v.adults, children: v.children, extraBed…` |
| routes/stays.ts:364 | `if (roleOf(req) !== "admin") throw new StayError(400, 'The guest still owes Rs. ${owed.toFixed(2)} for extras. They must pay at LHC before t…` |
| routes/stockCounts.ts:12 | `import { authenticate, requireAdmin, deptAllowed, scopeOf, type AuthRequest } from "../middlewares/auth";` |
| routes/stockCounts.ts:16 | `import { stockLog, summary, countStatus, toleranceOf, holdReason, hideValues, COST_ROLES, EPS, TYPE_LABEL, type LogFilter } from "../lib/sto…` |
| routes/stockCounts.ts:193 | `router.post("/inventory/counts/:id/approve", authenticate, requireAdmin, (req: AuthRequest, res: Response) => decide(req, res, "approve"));` |
| routes/stockCounts.ts:194 | `router.post("/inventory/counts/:id/reject", authenticate, requireAdmin, (req: AuthRequest, res: Response) => decide(req, res, "reject"));` |
| routes/stockCounts.ts:195 | `router.post("/inventory/counts/:id/review", authenticate, requireAdmin, (req: AuthRequest, res: Response) => decide(req, res, "review"));` |
| routes/stockCounts.ts:198 | `router.patch("/inventory/:id/count-settings", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {` |
| routes/stockCounts.ts:217 | `export { COST_ROLES, TYPE_LABEL, nepalDay };` |
| routes/sulimhaBooks.ts:34 | `const VOIDERS = ["admin", "accountant"];` |
| routes/sulimhaBooks.ts:56 | `if (!["admin", "accountant"].includes(roleOf(req))) { res.status(403).json({ error: "The admin or the accountant posts Sulimha's journals." …` |
| routes/sulimhaBooks.ts:85 | `await run(res, async () => { const { from, to } = range(req); const { auditTrail } = await import("../lib/reports/irdRegisters"); return aud…` |
| routes/sulimhaBooks.ts:122 | `if (!["admin"].includes(String(req.user?.role ?? ""))) { res.status(403).json({ error: "Only the admin reopens Sulimha's confirmed opening b…` |
| routes/sulimhaBooks.ts:130 | `if (!["admin", "accountant"].includes(roleOf(req))) { res.status(403).json({ error: "The admin or the accountant confirms the opening balanc…` |
| routes/system.ts:4 | `import { authenticate, requireAdmin } from "../middlewares/auth";` |
| routes/system.ts:8 | `router.get("/system/health", authenticate, requireAdmin, async (_req, res): Promise<void> => {` |
| routes/tables.ts:26 | `const tableAdmin = (req: any, res: any) => { if (["admin", "supervisor"].includes(req.user?.role ?? "")) return true; res.status(403).json({…` |
| routes/taxes.ts:20 | `const TAX_ROLES = ["admin", "accountant"];` |
| routes/taxes.ts:22 | `if (TAX_ROLES.includes((req.user?.role as string \| undefined) ?? "")) return true;` |
| routes/waste.ts:6 | `import { authenticate, requireAdmin, deptAllowed, scopeOf, type AuthRequest } from "../middlewares/auth";` |
| routes/waste.ts:90 | `router.delete("/waste/:id", authenticate, requireAdmin, async (req: AuthRequest, res): Promise<void> => {` |

### Web (artifacts/lhc-cafe/src): 148 lines

| Where | Code |
|---|---|
| components/InvoiceFix.tsx:21 | `const canFix = role === "admin" \|\| role === "accountant";` |
| components/ProfitTodayCard.tsx:12 | `const allowed = role === "admin" \|\| role === "accountant";` |
| components/PurchaseRequestsCard.tsx:13 | `const APPROVERS = ["admin", "accountant", "supervisor"];` |
| components/ServerStatsCard.tsx:45 | `const isAdmin = user?.role === "admin";` |
| components/StockLedger.tsx:159 | `const isAdmin = user?.role === "admin";` |
| components/StockRequestsCard.tsx:19 | `const isAdmin = user?.role === "admin";` |
| components/hotel/CounterSales.tsx:168 | `const seller = ["admin", "reception"].includes(role), crediter = ["admin", "accountant"].includes(role);` |
| components/hotel/CounterSales.tsx:177 | `if (role !== "admin") { toast({ title: "Already printed", description: 'Only the admin can reprint ${s.invoiceNo} (as a Copy of Original).',…` |
| components/hotel/Folio.tsx:78 | `const adjust = ["admin", "supervisor", "accountant"].includes(role);` |
| components/hotel/Folio.tsx:80 | `const canCredit = ["admin", "accountant"].includes(role);` |
| components/hotel/Folio.tsx:94 | `if (role !== "admin") { toast({ title: "Already printed", description: 'Only the admin can reprint ${what} (as a Copy of Original).', varian…` |
| components/hotel/Folio.tsx:119 | `if (i.prints && role !== "admin") { skipped.push(i.invoiceNo); continue; }` |
| components/hotel/Folio.tsx:123 | `if (role !== "admin") { skipped.push(c.invoiceNumber); continue; }` |
| components/hotel/Folio.tsx:145 | `if (role === "admin" && !body.reason && /Give a reason/.test(e.error ?? "")) { const why = window.prompt('${e.error}\n\nReason:'); if (why?.…` |
| components/hotel/Folio.tsx:187 | `<td className="text-right pl-2 whitespace-nowrap text-xs">{(money \|\| role === "admin") && (i.prints === 0 \|\| role === "admin") && <butto…` |
| components/hotel/Folio.tsx:239 | `<td className="text-right pl-2 text-xs whitespace-nowrap">{c.paid && c.invoiceNumber && role === "admin" && <button className="underline inl…` |
| components/hotel/Folio.tsx:241 | `{cafe.length > 0 && role !== "admin" && <p className="text-xs text-muted-foreground">A café bill is printed at the café; only the admin repr…` |
| components/hotel/Folio.tsx:273 | `<Block title="Charges" right={money && live && (!late \|\| role === "admin") ? <div className="flex gap-1.5">` |
| components/hotel/Folio.tsx:327 | `{role === "admin" && p.status === "active" && <button className="underline text-destructive" onClick={() => { const why = window.prompt("Voi…` |
| components/hotel/Folio.tsx:336 | `{leave && <BalanceDueDialog reservationId={f.reservationId} message={leave} isAdmin={role === "admin"} onCancel={() => setLeave(null)} onRec…` |
| components/hotel/HotelRegisters.tsx:129 | `const MB_MONEY = new Set(["Amount", "Discount", "Taxable_Amount", "Tax_Amount", "Total_Amount", "VAT_Refund_Amount"]);` |
| components/hotel/HotelRegisters.tsx:132 | `: MB_MONEY.has(c) ? amt(l[c]) : typeof l[c] === "boolean" ? String(l[c]) : l[c] ?? "—";` |
| components/hotel/HotelRegisters.tsx:134 | `{MB.slice(5).map(c => <td key={c} className={MB_MONEY.has(c) ? tdr : td}>{MB_MONEY.has(c) ? amt(s[c]) : ""}</td>)}<td className={td} colSpan…` |
| components/hotel/HotelRegisters.tsx:137 | `{MB.map(c => <th key={c} className={MB_MONEY.has(c) ? thr : th}>{c}</th>)}<th className={th}>Document</th><th className={th}>Against invoice…` |
| components/hotel/HotelRegisters.tsx:140 | `{r.lines.map((l: any) => <tr key={l.Bill_no}>{MB.map(c => <td key={c} className={MB_MONEY.has(c) ? tdr : '${td} whitespace-nowrap'}>{cell(l,…` |
| components/hotel/PlatformMoney.tsx:50 | `if (role === "admin" && /reprint\|Give the reason/.test(e.error ?? "")) { const why = window.prompt("Reprint as a Copy of Original. Reason:"…` |
| components/hotel/PlatformMoney.tsx:164 | `const voider = ["admin", "accountant"].includes(role);` |
| components/hotel/PlatformMoney.tsx:281 | `const voider = ["admin", "accountant"].includes(role);` |
| components/hotel/SulimhaAccounts.tsx:211 | `{!d.approvedBy && ["admin", "accountant"].includes(role) && <Button size="sm" onClick={() => confirm("Approve Sulimha's chart of accounts? P…` |
| components/hotel/SulimhaAccounts.tsx:267 | `{!draft && role === "admin" && <Button size="sm" variant="outline" onClick={() => { const reason = window.prompt("Reopen Sulimha's confirmed…` |
| components/hotel/SulimhaAccounts.tsx:270 | `{["admin", "accountant"].includes(role) && <Button size="sm" onClick={() => confirm("Confirm Sulimha's opening balances? They post as the fi…` |
| components/hotel/SulimhaAccounts.tsx:293 | `const edit = can("hotel_money", "edit"), voider = ["admin", "accountant"].includes(role);` |
| components/hotel/SulimhaAccounts.tsx:306 | `if (role !== "admin") { toast({ title: "Already printed", description: 'Only the admin can reprint ${s.settlementNo} (as a Copy of Original)…` |
| components/layout/Sidebar.tsx:27 | `{ group: "Today", href: "/owner", label: "Owner", icon: Gauge, roles: ["admin", "accountant", "supervisor", "head_barista"] },` |
| components/layout/Sidebar.tsx:28 | `{ group: "Today", href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, roles: ["admin", "supervisor", "staff", "head_chef", "head_…` |
| components/layout/Sidebar.tsx:29 | `{ group: "Today", href: "/pos", label: "POS", icon: Coffee, roles: ["admin", "supervisor", "staff", "head_chef", "head_barista"] },` |
| components/layout/Sidebar.tsx:30 | `{ group: "Today", href: "/orders", label: "Active Orders", icon: ClipboardList, roles: ["admin", "supervisor", "staff", "head_chef", "head_b…` |
| components/layout/Sidebar.tsx:31 | `{ group: "Today", href: "/order-log", label: "Order Log", icon: History, roles: ["admin", "supervisor", "staff", "head_chef", "head_barista"…` |
| components/layout/Sidebar.tsx:32 | `{ group: "Stock & menu", href: "/menu", label: "Menu", icon: MenuSquare, roles: ["admin", "supervisor"] },` |
| components/layout/Sidebar.tsx:33 | `{ group: "Stock & menu", href: "/inventory", label: "Inventory", icon: PackageSearch, roles: ["admin", "supervisor", "staff", "head_chef", "…` |
| components/layout/Sidebar.tsx:34 | `{ group: "Stock & menu", href: "/tables", label: "Tables", icon: Grid2X2, roles: ["admin", "supervisor"] },` |
| components/layout/Sidebar.tsx:35 | `{ group: "People & school", href: "/loyalty", label: "Loyalty", icon: Users, roles: ["admin", "supervisor", "staff", "head_chef", "head_bari…` |
| components/layout/Sidebar.tsx:36 | `{ group: "People & school", href: "/events", label: "Events", icon: PartyPopper, roles: ["admin", "supervisor", "staff", "head_chef", "head_…` |
| components/layout/Sidebar.tsx:37 | `{ group: "System", href: "/users", label: "Users", icon: UserCog, roles: ["admin"] },` |
| components/layout/Sidebar.tsx:38 | `{ group: "Money", href: "/expenses", label: "Expenses", icon: Wallet, roles: ["admin", "accountant"] },` |
| components/layout/Sidebar.tsx:39 | `{ group: "Today", href: "/cash-drawer", label: "Cash Drawer", icon: Banknote, roles: ["admin", "supervisor", "head_barista", "accountant"] }…` |
| components/layout/Sidebar.tsx:40 | `{ group: "Money", href: "/ledgers", label: "Ledgers", icon: BookOpen, roles: ["admin", "accountant", "supervisor"] },` |
| components/layout/Sidebar.tsx:41 | `{ group: "Money", href: "/receivables", label: "Receivables", icon: HandCoins, roles: ["admin", "accountant", "supervisor", "head_barista"] …` |
| components/layout/Sidebar.tsx:42 | `{ group: "People & school", href: "/school", label: "School", icon: GraduationCap, roles: ["admin", "accountant", "supervisor", "head_barist…` |
| components/layout/Sidebar.tsx:43 | `{ group: "People & school", href: "/payroll", label: "Payroll", icon: IdCard, roles: ["admin", "accountant"] },` |
| components/layout/Sidebar.tsx:44 | `{ group: "Money", href: "/chart-of-accounts", label: "Accounting", icon: Library, roles: ["admin", "accountant"] },` |
| components/layout/Sidebar.tsx:45 | `{ group: "Money", href: "/reports", label: "Reports", icon: ScrollText, roles: ["admin", "accountant"] },` |
| components/layout/Sidebar.tsx:46 | `{ group: "Today", href: "/hotel", label: "Hotel", icon: BedDouble, roles: ["admin", "supervisor", "reception", "accountant", "head_barista",…` |
| components/layout/Sidebar.tsx:47 | `{ group: "Money", href: "/settlements", label: "Settlements", icon: Landmark, roles: ["admin", "accountant", "supervisor"] },` |
| components/layout/Sidebar.tsx:48 | `{ group: "Stock & menu", href: "/suppliers", label: "Suppliers", icon: Truck, roles: ["admin", "accountant", "supervisor", "head_chef", "hea…` |
| components/layout/Sidebar.tsx:49 | `{ group: "People & school", href: "/staff", label: "Staff", icon: CalendarCheck, roles: ["admin", "supervisor", "staff", "head_chef", "head_…` |
| components/layout/Sidebar.tsx:50 | `{ group: "Money", href: "/data-export", label: "Data export", icon: Download, roles: ["admin", "accountant", "ird"] },` |
| components/layout/Sidebar.tsx:51 | `{ group: "System", href: "/settings", label: "Settings", icon: Settings, roles: ["admin", "supervisor", "staff", "head_chef", "head_barista"…` |
| components/school/Corrections.tsx:86 | `const isAdmin = role === "admin", corrector = isAdmin \|\| role === "accountant";` |
| components/school/Corrections.tsx:116 | `["complete", "Mark completed", (isAdmin \|\| role === "head_barista") && admitted && ended],` |
| contexts/auth.tsx:85 | `setLocation((result as any)?.user?.role === "admin" ? "/owner" : "/dashboard");` |
| lib/access.ts:6 | `export type Gate = { areas: string[]; level?: "view" \| "edit"; orRoles?: string[]; orRequester?: boolean } \| { roles: string[] };` |
| lib/access.ts:20 | `"/users": { roles: ["admin"] },` |
| lib/access.ts:25 | `"/accounts/conversion": { roles: ["admin", "accountant"] },` |
| lib/access.ts:27 | `"/payroll": { roles: ["admin", "accountant"] },` |
| lib/access.ts:30 | `"/hotel": { areas: ["hotel_rooms", "hotel_desk", "housekeeping", "hotel_money", "hotel_platform", "hotel_books", "usd_rate", "sulimha_regist…` |
| lib/access.ts:37 | `"/staff": { areas: ["staff", "shifts"] },` |
| lib/access.ts:38 | `"/data-export": { roles: ["admin", "accountant", "ird"] }, // Build 3 Part D (fixed in the API too); Build 5 Part D: the IRD officer's read-…` |
| lib/access.ts:39 | `"/settings": { roles: ["admin", "accountant", "supervisor", "staff", "head_chef", "head_barista"] },` |
| lib/access.ts:49 | `if (!gate \|\| role === "admin") return true;` |
| lib/access.ts:51 | `if (gate.orRoles?.includes(role)) return true;` |
| lib/access.ts:60 | `const has = (role: string, access: Access \| undefined, area: string, level: "view" \| "edit") => role === "admin" \|\| !!access?.[area]?.[l…` |
| lib/access.ts:62 | `export const BILL_APPROVERS = ["admin", "accountant", "supervisor"];` |
| lib/access.ts:64 | `if (BILL_APPROVERS.includes(role)) return [];` |
| lib/hotelNav.ts:24 | `const hk = ["admin", "supervisor", "reception", "housekeeping"].includes(role); // pressing Start, Done and Ready (a fixed rule)` |
| lib/hotelNav.ts:26 | `const allowed = (t: TabKey): boolean => role === "housekeeping" ? t === "housekeeping" : role === "ird" ? t === "registers" : ({` |
| pages/account-conversion.tsx:28 | `const allowed = role === "admin" \|\| role === "accountant";` |
| pages/account-conversion.tsx:33 | `const isAdmin = role === "admin";` |
| pages/cash-drawer.tsx:98 | `This day opened with {money(d.openingMismatch.opening)}, but {bsDay(d.openingMismatch.previousDay)} ({d.openingMismatch.previousDay}) was co…` |
| pages/cash-drawer.tsx:125 | `{role === "admin" && !d.openingLocked && <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => setOpenEdit({ amount…` |
| pages/cash-drawer.tsx:230 | `{isClosed && role === "admin" && <Button variant="link" size="sm" className="self-center text-muted-foreground underline" onClick={() => { c…` |
| pages/chart-of-accounts.tsx:34 | `const isAdmin = role === "admin";` |
| pages/dashboard.tsx:52 | `if (user?.role !== "admin") { setHealthLoading(false); return; }` |
| pages/dashboard.tsx:199 | `{user?.role === "admin" && (` |
| pages/expenses.tsx:213 | `{(role === "admin" \|\| role === "accountant") && <TabsTrigger value="pnl">Profit &amp; Loss</TabsTrigger>}` |
| pages/expenses.tsx:214 | `{(role === "admin" \|\| role === "accountant") && <TabsTrigger value="operating">Operating costs</TabsTrigger>}` |
| pages/hotel.tsx:71 | `const known = role === "admin" \|\| role === "housekeeping" \|\| !!access; // the role's access has loaded` |
| pages/hotel.tsx:129 | `{tab === "registers" && <HotelRegisters ird={role === "ird"} />}` |
| pages/hotel.tsx:153 | `if (e.needsOverride && ["admin", "supervisor"].includes(role)) { const why = window.prompt('${e.error}\n\nReason:'); if (why?.trim()) { body…` |
| pages/hotel.tsx:394 | `{role === "admin" && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.extraBed} onChange={e => set("extr…` |
| pages/hotel.tsx:438 | `if (e.needsOverride && ["admin", "supervisor"].includes(role)) { const why = window.prompt('${e.error}\n\nReason:'); if (why?.trim()) return…` |
| pages/hotel.tsx:481 | `<div className="space-y-1"><Label htmlFor="rd-name">Guest's name</Label><Input id="rd-name" value={form.guestName} disabled={r.invoiceCount …` |
| pages/hotel.tsx:482 | `{r.invoiceCount > 0 && <p className="text-xs text-muted-foreground text-pretty">{role === "admin" ? "A bill is issued: a new name needs a re…` |
| pages/hotel.tsx:483 | `{r.invoiceCount > 0 && role === "admin" && form.guestName.trim() !== (r.guestName ?? "") && <div className="space-y-1"><Label htmlFor="rd-wh…` |
| pages/hotel.tsx:561 | `{role === "admin" && r.status !== "occupied" && (r.status === "out_of_order"` |
| pages/inventory.tsx:99 | `if (user?.role === "admin" && smallUnit(unit) && cpu > COST_CHECK && !confirm('Rs. ${cpu} per ${unit} is Rs. ${(cpu * 1000).toLocaleString("…` |
| pages/inventory.tsx:106 | `costPerUnit: user?.role === "admin" ? (costPerUnit.trim() === "" ? null : parseFloat(costPerUnit)) : undefined,` |
| pages/inventory.tsx:163 | `<div className="space-y-1"><Label>Current Stock</Label><Input type="number" value={currentStock} onChange={e => setCurrentStock(e.target.val…` |
| pages/inventory.tsx:172 | `{item && user?.role === "admin" && <div className="col-span-2 space-y-1">` |
| pages/inventory.tsx:178 | `<div className="col-span-2 space-y-1 border-t pt-3" style={{ display: user?.role === "admin" ? "block" : "none" }}>` |
| pages/inventory.tsx:586 | `const admin = role === "admin" \|\| role === "accountant";` |
| pages/inventory.tsx:879 | `{["admin", "accountant", "supervisor", "head_chef", "head_barista"].includes(String(role)) && <SupplierGapsBanner />}` |
| pages/inventory.tsx:984 | `{role === "admin" && (` |
| pages/inventory.tsx:1035 | `<RefreshCw className="w-3 h-3" /> {role === "admin" ? "Adjust" : "Request change"}` |
| pages/inventory.tsx:1037 | `{(role === "admin" \|\| role === "accountant" \|\| requestDepts.includes(item.department === "kitchen" ? "kitchen" : "drink")) && (compMap[i…` |
| pages/inventory.tsx:1042 | `<Button aria-label="Delete" variant="ghost" size="icon" onClick={() => handleDeleteIngredient(item.id, item.name)} disabled={role !== "admin…` |
| pages/inventory.tsx:1105 | `<Button aria-label="Delete" variant="ghost" size="icon" onClick={() => handleDeleteEquipment(eq.id)} disabled={role !== "admin"} title={role…` |
| pages/inventory.tsx:1339 | `{role !== "admin" && <p className="text-xs bg-amber-50 text-amber-800 border border-amber-200 rounded-md px-3 py-2">This sends a request to …` |
| pages/inventory.tsx:1348 | `<Button onClick={handleAdjust} disabled={adjustSaving \|\| !adjustQty \|\| !adjustReason}>{role === "admin" ? "Confirm" : "Send request"}</B…` |
| pages/loyalty.tsx:60 | `const isAdmin = user?.role === "admin";` |
| pages/order-log.tsx:234 | `const isAdmin = user?.role === "admin";` |
| pages/orders.tsx:109 | `const isAdmin = user?.role === "admin";` |
| pages/orders.tsx:416 | `const canRemoveItems = ["admin", "supervisor", "head_barista"].includes((user?.role as string \| undefined) ?? "");` |
| pages/owner.tsx:141 | `{(role === "admin" \|\| role === "accountant") && <BackupsCard admin={role === "admin"} />}` |
| pages/payroll.tsx:77 | `const isAdmin = role === "admin";` |
| pages/payroll.tsx:178 | `const isAdmin = role === "admin";` |
| pages/payroll.tsx:275 | `<td className={td}>{role === "admin" && a.status === "active" && <Button size="sm" variant="ghost" onClick={async () => { const why = prompt…` |
| pages/payroll.tsx:344 | `if (!["admin", "accountant"].includes(role)) return <p className="p-6 text-sm text-muted-foreground">Payroll is for the admin and the accoun…` |
| pages/receivables.tsx:68 | `const canAdmin = ["admin", "accountant"].includes(role);` |
| pages/receivables.tsx:538 | `{tab === "converted" && <ConvertedMonthlyBills isAdmin={role === "admin"} />}` |
| pages/reports.tsx:46 | `if (role !== "admin" && role !== "accountant") return;` |
| pages/reports.tsx:52 | `if (role !== "admin" && role !== "accountant") return <p className="p-6 text-sm text-muted-foreground">Reports are for the admin and the acc…` |
| pages/school.tsx:307 | `{role !== "supervisor" && <TabsTrigger value="advance">Fees earned</TabsTrigger>}` |
| pages/school.tsx:308 | `{role !== "supervisor" && <TabsTrigger value="due">Fees due</TabsTrigger>}` |
| pages/school.tsx:309 | `{role !== "supervisor" && <TabsTrigger value="collected">Fees collected</TabsTrigger>}` |
| pages/school.tsx:310 | `{role !== "supervisor" && <TabsTrigger value="bybatch">By batch</TabsTrigger>}` |
| pages/school.tsx:313 | `{canAdmit && <TabsContent value="admit"><Admit isAdmin={role === "admin"} onDone={() => setReload(r => r + 1)} /></TabsContent>}` |
| pages/school.tsx:314 | `<TabsContent value="batches"><Batches canSetup={canSetup} isAdmin={role === "admin"} /></TabsContent>` |
| pages/school.tsx:316 | `{role !== "supervisor" && <TabsContent value="advance"><AdvanceFeesTab downloads={role === "admin" \|\| role === "accountant"} /></TabsConte…` |
| pages/school.tsx:317 | `{role !== "supervisor" && <TabsContent value="due"><FeesDueTab downloads={role === "admin" \|\| role === "accountant"} /></TabsContent>}` |
| pages/school.tsx:318 | `{role !== "supervisor" && <TabsContent value="collected"><FeesCollectedTab downloads={role === "admin" \|\| role === "accountant"} /></TabsC…` |
| pages/school.tsx:319 | `{role !== "supervisor" && <TabsContent value="bybatch"><BatchFeesTab downloads={role === "admin" \|\| role === "accountant"} /></TabsContent…` |
| pages/settlements.tsx:26 | `const isAdmin = role === "admin";` |
| pages/staff.tsx:724 | `const isAdmin = user?.role === "admin";` |
| pages/staff.tsx:726 | `const isSupervisorViewing = !isAdmin && (user?.role as string) === "supervisor";` |
| pages/stays.tsx:40 | `const isAdmin = role === "admin";` |
| pages/stays.tsx:41 | `const canFolio = canStay \|\| canMoney \|\| role === "accountant"; // 3f: the folio page (reception sees it without amounts)` |
| pages/stays.tsx:87 | `if (i < 3 && e?.status === 400 && /not Ready/.test(e.error ?? "") && ["admin", "supervisor"].includes(role)) {` |
| pages/stays.tsx:162 | `{!only && <TabsList><TabsTrigger value="rooms">Rooms</TabsTrigger><TabsTrigger value="history">History</TabsTrigger>{(canStay \|\| role === …` |
| pages/users.tsx:40 | `await APIJSON('/auth/users/${user.id}', "PATCH", { username, role, ...(role === "ird" ? { expiresOn } : {}) });` |
| pages/users.tsx:42 | `await APIJSON('/auth/users', "POST", { username, password, role, ...(role === "ird" ? { expiresOn } : {}) });` |
| pages/users.tsx:59 | `<SelectTrigger id="user-role" aria-describedby={role === "ird" ? "ird-role-help" : undefined}><SelectValue /></SelectTrigger>` |
| pages/users.tsx:72 | `{role === "ird" && <p id="ird-role-help" className="text-xs text-muted-foreground text-pretty">Read only: Sulimha's registers, its audit tra…` |
| pages/users.tsx:74 | `{role === "ird" && <div className="space-y-1">` |
| pages/users.tsx:184 | `<Badge variant={user.role === "admin" ? "default" : user.role === "supervisor" ? "outline" : "secondary"} className="gap-1">` |
| pages/users.tsx:185 | `{user.role === "admin" ? <UserCheck className="w-3 h-3" /> : <UserX className="w-3 h-3" />}` |
| pages/users.tsx:186 | `{user.role === "ird" ? "IRD officer" : user.role}` |
| pages/users.tsx:188 | `{user.role === "ird" && <span className={'block mt-1 text-xs tabular-nums ${user.expiresOn && user.expiresOn < new Date(Date.now() + 345 * 6…` |

Build 14 (custom roles, Part B of the Build 13 brief; branch ird-build-14, 2026-12-21, migration 066): Users > Roles makes roles with the café's own names. A role is a row in `roles`; a login's `users.role` is `custom:<id>`; `role_bundles` already keyed roles by text, so a custom role's bundles need no new table. `gridRolesOf(state)` (the built-in GRID_ROLES, then the custom roles by name) replaced GRID_ROLES in the grid, the impact preview, the bundle delete check and the two role routes; `roleLabelIn` replaced ROLE_NAME there. A custom role has exactly what its bundles give: no defaults, no pre-036 grid rows, nothing from LOCKED, never the admin's guards (requireAdmin and the admin-or-X lists are allow-lists), never the IRD list, and no reception or housekeeping confinement (a copy of Reception says so). Switched off or deleted, it has nothing and its logins get 401 with "Your role "<name>" is switched off ..." at sign-in and on the next request. The checks by name that stay: `HK_ROLES` (housekeeping Start, Done, Ready), `HISTORY_ROLES` and `MONEY_ROLES` (old Room Stays, the latter also opens with See costs), and the Owner page's reminders; a custom role is outside the first three. `CUSTOMER_PICK_ROLES` now also lets a custom role search customers when it can view the till, Receivables, the hotel desk, School or Accounting. The access baseline (fixtures/access-baseline.json) did not change: every built-in decision is as it was.

Build 15 (owner's brief 2026-12-21; branch ird-build-15, migration 067): the last hotel and Owner page rules that named roles are page actions with the same holders. Housekeeping gets "Start, finish and mark rooms ready" (`housekeeping_update`: supervisor, reception, housekeeping); Hotel bookings gets "Check out with service requests open" (`checkout_open_requests`: no built-in role, so the admin as before; a new action because the existing Override is the supervisor's); the Owner page gets "Drawer and stock reminders" (`owner_reminders`: accountant, supervisor), each reminder also needing View on its page; the calendar-sync reminders follow Override on Hotel bookings. The Room Stays folio's amounts follow View on Receivables and its history View on Hotel bookings: both lists matched those pages' holders exactly, while Hotel money would have shown reception amounts. `lib/hotel.ts` `statusChange` takes what the person may do instead of a role; the web's Hotel tabs use `can("housekeeping", "housekeeping_update")`. A copy of a built-in role is on that role's standard bundle, so it gets a new default action without any bundle being edited. `SENSITIVE_ACTIONS` in lib/access.ts is the one list of sensitive actions (the Page access screen's copy is checked equal by a test). Users > Roles > Print access list (`GET /auth/access-list`, fixed, the admin's): one block per login grouped by role, the bundles, each page as No access / Read only / its actions with sensitive ones marked, the separation-of-duty warnings, the locked list and when it was printed; print and CSV each write an activity line.

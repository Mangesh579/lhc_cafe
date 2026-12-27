# UI audit: popups, wording and screen sizes (branches ui-pass-1 to ui-pass-5)

Started 2026-12-22 from the owner's brief: popups such as "Edit ingredient" opened taller than the screen, so the Save
button was out of reach; many screens make staff guess what a button, icon or field does. Staff are not technical:
every screen must be usable without being told how. Layout and wording only: no button does anything different, no
permission, number or API changed, and nothing that prints on bills, invoices, IRD documents or the pack was renamed.

The rules are also in CLAUDE.md ("UI rules"), so every later build follows them.

## 1. One popup behaviour (done in pass 1)

The cause was the shared popup (`components/ui/dialog.tsx`): a fixed box centred on the screen with no height limit, so
a long form grew past the top and bottom of the screen. Twenty-one popups had patched it with their own
`max-h-[90vh] overflow-y-auto`, which made the whole popup scroll, Save and title included.

Now, in the shared component, for every popup at once:

| Rule | How |
|---|---|
| Never taller or wider than the visible screen | `max-h: 100dvh - 3rem` (1rem on a phone), `width: 100vw - 2rem` (1rem on a phone); `dvh` follows the browser's real visible height, also at 125% and 150% zoom |
| Title at the top, Save / Cancel at the bottom, only the middle scrolls | the panel is a column; its middle scrolls; `DialogHeader` sticks to the top and `DialogFooter` to the bottom of it, with a line above the buttons. The close (X) button stays in the corner |
| The page behind does not scroll | Radix locks it while a popup is open (unchanged) |
| Esc closes | Radix (unchanged) |
| A click outside closes, unless something was typed | after any typing, a click outside shows "Discard what you typed?" with **Keep editing** and **Discard and close** |
| The first field gets the cursor | Radix focuses the first field; the X is now after the form, so it is never the first |
| Enter saves in a one-line form | Enter in a one-line field presses the footer's last button, only when it plainly saves (Save, Add, Create, Update, Record, Apply, Send, Rename, Change) and is not red; a real `<form>` already submits by itself; never in a form with a text area; never a button that cancels, voids, closes the day or cancels a bill |
| Save shows "Saving..." and cannot be pressed twice | per popup (the button is disabled while it runs); fixed in the popups changed in pass 1, the rest in pass 2 |
| Phone (390 px wide) | full width (1rem margin), up to the full height, the same fixed title and button row; the buttons stack, Save on top |
| Long forms get section headings | `DialogSection` (a heading across the form): Edit / Add ingredient (The ingredient, Stock, Buying, Cost), New booking (The stay, The guest, Price and notes) |

Callers no longer set their own height or scrolling: the `max-h-[..vh]`, `overflow-y-auto` and `flex flex-col` classes
were removed from the 21 popups that had them. `AlertDialog` got the same height and width limits.

### Hand-made popups

None: every popup in the web app uses the shared `Dialog` (84 places, listed below, plus the command palette in
`components/ui/command.tsx`). The other fixed boxes are not popups: the red demo banner, the "new version" notice and
the searchable drop-down list (`FloatingSelect`).

The browser's own boxes (`window.confirm` and `window.prompt`) are used in 44 files, 126 times (section 4). They always
fit the screen, but their buttons only say OK and Cancel and a reason is typed into a bare box: they are moved onto
the shared popup in pass 2, with buttons named for the action.

### Every popup

| # | File and line | Page | Popup (title) |
|---|---|---|---|
| 1 | [components/ActivityLog.tsx:193](../artifacts/lhc-cafe/src/components/ActivityLog.tsx#L193) | /users | (title set in code) |
| 2 | [components/CreditNoteDialog.tsx:83](../artifacts/lhc-cafe/src/components/CreditNoteDialog.tsx#L83) | /order-log, /orders, /receivables, /stays | Credit note on |
| 3 | [components/CustomRoles.tsx:104](../artifacts/lhc-cafe/src/components/CustomRoles.tsx#L104) | /users | Delete "…"? |
| 4 | [components/CustomRoles.tsx:142](../artifacts/lhc-cafe/src/components/CustomRoles.tsx#L142) | /users | (title set in code) |
| 5 | [components/DebitNotes.tsx:90](../artifacts/lhc-cafe/src/components/DebitNotes.tsx#L90) | /suppliers | Return items from bill |
| 6 | [components/DebitNotes.tsx:147](../artifacts/lhc-cafe/src/components/DebitNotes.tsx#L147) | /suppliers | Allocate the credit of |
| 7 | [components/InvoiceActions.tsx:49](../artifacts/lhc-cafe/src/components/InvoiceActions.tsx#L49) | /order-log, /orders, /receivables, /stays | (title set in code) |
| 8 | [components/InvoiceFix.tsx:58](../artifacts/lhc-cafe/src/components/InvoiceFix.tsx#L58) | /order-log, /orders, /stays | Move … to another room |
| 9 | [components/LoyaltyRewards.tsx:50](../artifacts/lhc-cafe/src/components/LoyaltyRewards.tsx#L50) | /loyalty | (title set in code) |
| 10 | [components/PageAccess.tsx:262](../artifacts/lhc-cafe/src/components/PageAccess.tsx#L262) | /users | (title set in code) |
| 11 | [components/PageAccess.tsx:287](../artifacts/lhc-cafe/src/components/PageAccess.tsx#L287) | /users | : what changes |
| 12 | [components/PaidBillCancel.tsx:43](../artifacts/lhc-cafe/src/components/PaidBillCancel.tsx#L43) | /order-log, /orders | How was the bill refunded? |
| 13 | [components/PaidBillCancel.tsx:62](../artifacts/lhc-cafe/src/components/PaidBillCancel.tsx#L62) | /order-log, /orders | Why is this paid bill cancelled? |
| 14 | [components/PurchaseRequestsCard.tsx:55](../artifacts/lhc-cafe/src/components/PurchaseRequestsCard.tsx#L55) | /dashboard | : bill |
| 15 | [components/StockLedger.tsx:226](../artifacts/lhc-cafe/src/components/StockLedger.tsx#L226) | /dashboard, /inventory | Count: |
| 16 | [components/StockLedger.tsx:240](../artifacts/lhc-cafe/src/components/StockLedger.tsx#L240) | /dashboard, /inventory | : |
| 17 | [components/SupplierPayables.tsx:110](../artifacts/lhc-cafe/src/components/SupplierPayables.tsx#L110) | /suppliers | (title set in code) |
| 18 | [components/hotel/CounterSales.tsx:65](../artifacts/lhc-cafe/src/components/hotel/CounterSales.tsx#L65) | /hotel | New counter sale |
| 19 | [components/hotel/CounterSales.tsx:142](../artifacts/lhc-cafe/src/components/hotel/CounterSales.tsx#L142) | /hotel | Credit note |
| 20 | [components/hotel/Folio.tsx:194](../artifacts/lhc-cafe/src/components/hotel/Folio.tsx#L194) | /hotel, /stay-folio, /stays | Bills · … · room … booking # |
| 21 | [components/hotel/GuestIdAsk.tsx:34](../artifacts/lhc-cafe/src/components/hotel/GuestIdAsk.tsx#L34) | /hotel, /stays | (title set in code) |
| 22 | [components/hotel/PlatformMoney.tsx:92](../artifacts/lhc-cafe/src/components/hotel/PlatformMoney.tsx#L92) | /hotel, /stay-folio, /stays | Balance due at check-out |
| 23 | [components/hotel/PlatformMoney.tsx:141](../artifacts/lhc-cafe/src/components/hotel/PlatformMoney.tsx#L141) | /hotel, /stay-folio, /stays | Issue the extras bill |
| 24 | [components/hotel/PlatformMoney.tsx:242](../artifacts/lhc-cafe/src/components/hotel/PlatformMoney.tsx#L242) | /hotel, /stay-folio, /stays | Record settlement · |
| 25 | [components/hotel/PlatformMoney.tsx:333](../artifacts/lhc-cafe/src/components/hotel/PlatformMoney.tsx#L333) | /hotel, /stay-folio, /stays | Mark commission paid · |
| 26 | [components/hotel/PlatformMoney.tsx:344](../artifacts/lhc-cafe/src/components/hotel/PlatformMoney.tsx#L344) | /hotel, /stay-folio, /stays | Add commission by hand |
| 27 | [components/reports/common.tsx:111](../artifacts/lhc-cafe/src/components/reports/common.tsx#L111) | /hotel, /payroll, /reports, /school | (title set in code) |
| 28 | [components/reports/common.tsx:157](../artifacts/lhc-cafe/src/components/reports/common.tsx#L157) | /hotel, /payroll, /reports, /school | Consumption of |
| 29 | [pages/account-conversion.tsx:194](../artifacts/lhc-cafe/src/pages/account-conversion.tsx#L194) | /accounts/conversion | Convert …&apos;s monthly bill into credit invoices |
| 30 | [pages/cash-drawer.tsx:258](../artifacts/lhc-cafe/src/pages/cash-drawer.tsx#L258) | /cash-drawer | Change the opening cash of |
| 31 | [pages/cash-drawer.tsx:273](../artifacts/lhc-cafe/src/pages/cash-drawer.tsx#L273) | /cash-drawer | Close |
| 32 | [pages/chart-of-accounts.tsx:217](../artifacts/lhc-cafe/src/pages/chart-of-accounts.tsx#L217) | /chart-of-accounts | Add account |
| 33 | [pages/chart-of-accounts.tsx:231](../artifacts/lhc-cafe/src/pages/chart-of-accounts.tsx#L231) | /chart-of-accounts | (title set in code) |
| 34 | [pages/chart-of-accounts.tsx:345](../artifacts/lhc-cafe/src/pages/chart-of-accounts.tsx#L345) | /chart-of-accounts | · |
| 35 | [pages/chart-of-accounts.tsx:357](../artifacts/lhc-cafe/src/pages/chart-of-accounts.tsx#L357) | /chart-of-accounts | New journal voucher (JV) |
| 36 | [pages/chart-of-accounts.tsx:441](../artifacts/lhc-cafe/src/pages/chart-of-accounts.tsx#L441) | /chart-of-accounts | (title set in code) |
| 37 | [pages/events.tsx:279](../artifacts/lhc-cafe/src/pages/events.tsx#L279) | /events | (title set in code) |
| 38 | [pages/expenses.tsx:362](../artifacts/lhc-cafe/src/pages/expenses.tsx#L362) | /expenses | (title set in code) |
| 39 | [pages/expenses.tsx:465](../artifacts/lhc-cafe/src/pages/expenses.tsx#L465) | /expenses | Void expense # |
| 40 | [pages/hotel.tsx:369](../artifacts/lhc-cafe/src/pages/hotel.tsx#L369) | /hotel | New booking |
| 41 | [pages/hotel.tsx:452](../artifacts/lhc-cafe/src/pages/hotel.tsx#L452) | /hotel | Booking #… · |
| 42 | [pages/inventory.tsx:185](../artifacts/lhc-cafe/src/pages/inventory.tsx#L185) | /inventory | (title set in code) |
| 43 | [pages/inventory.tsx:309](../artifacts/lhc-cafe/src/pages/inventory.tsx#L309) | /inventory | (title set in code) |
| 44 | [pages/inventory.tsx:412](../artifacts/lhc-cafe/src/pages/inventory.tsx#L412) | /inventory | Log … Waste |
| 45 | [pages/inventory.tsx:520](../artifacts/lhc-cafe/src/pages/inventory.tsx#L520) | /inventory | Components — |
| 46 | [pages/inventory.tsx:1405](../artifacts/lhc-cafe/src/pages/inventory.tsx#L1405) | /inventory | Adjust Stock: |
| 47 | [pages/inventory.tsx:1428](../artifacts/lhc-cafe/src/pages/inventory.tsx#L1428) | /inventory | Ingredient Usage Report |
| 48 | [pages/inventory.tsx:1464](../artifacts/lhc-cafe/src/pages/inventory.tsx#L1464) | /inventory | Export Stock Log (…) |
| 49 | [pages/inventory.tsx:1481](../artifacts/lhc-cafe/src/pages/inventory.tsx#L1481) | /inventory | Export Waste Log (…) |
| 50 | [pages/loyalty.tsx:428](../artifacts/lhc-cafe/src/pages/loyalty.tsx#L428) | /loyalty | Register Loyalty Customer |
| 51 | [pages/loyalty.tsx:457](../artifacts/lhc-cafe/src/pages/loyalty.tsx#L457) | /loyalty | Edit Customer |
| 52 | [pages/loyalty.tsx:485](../artifacts/lhc-cafe/src/pages/loyalty.tsx#L485) | /loyalty | 's Order History |
| 53 | [pages/loyalty.tsx:531](../artifacts/lhc-cafe/src/pages/loyalty.tsx#L531) | /loyalty | Adjust Points — |
| 54 | [pages/loyalty.tsx:593](../artifacts/lhc-cafe/src/pages/loyalty.tsx#L593) | /loyalty | Archive customer |
| 55 | [pages/menu.tsx:158](../artifacts/lhc-cafe/src/pages/menu.tsx#L158) | /menu | (title set in code) |
| 56 | [pages/menu.tsx:323](../artifacts/lhc-cafe/src/pages/menu.tsx#L323) | /menu | Ingredients — |
| 57 | [pages/menu.tsx:461](../artifacts/lhc-cafe/src/pages/menu.tsx#L461) | /menu | (title set in code) |
| 58 | [pages/menu.tsx:793](../artifacts/lhc-cafe/src/pages/menu.tsx#L793) | /menu | Retire |
| 59 | [pages/menu.tsx:818](../artifacts/lhc-cafe/src/pages/menu.tsx#L818) | /menu | Delete Category |
| 60 | [pages/order-log.tsx:1088](../artifacts/lhc-cafe/src/pages/order-log.tsx#L1088) | /order-log | Export Order Log |
| 61 | [pages/order-log.tsx:1110](../artifacts/lhc-cafe/src/pages/order-log.tsx#L1110) | /order-log | Print Bill — Order # |
| 62 | [pages/orders.tsx:946](../artifacts/lhc-cafe/src/pages/orders.tsx#L946) | /orders | Process Payment — Order # |
| 63 | [pages/orders.tsx:1291](../artifacts/lhc-cafe/src/pages/orders.tsx#L1291) | /orders | : Order # |
| 64 | [pages/orders.tsx:1318](../artifacts/lhc-cafe/src/pages/orders.tsx#L1318) | /orders | Remove … — Order # |
| 65 | [pages/orders.tsx:1355](../artifacts/lhc-cafe/src/pages/orders.tsx#L1355) | /orders | Change table — Order # |
| 66 | [pages/orders.tsx:1387](../artifacts/lhc-cafe/src/pages/orders.tsx#L1387) | /orders | Add Correction — Order # |
| 67 | [pages/pos.tsx:43](../artifacts/lhc-cafe/src/pages/pos.tsx#L43) | /pos | (title set in code) |
| 68 | [pages/pos.tsx:524](../artifacts/lhc-cafe/src/pages/pos.tsx#L524) | /pos | Order Placed |
| 69 | [pages/pos.tsx:631](../artifacts/lhc-cafe/src/pages/pos.tsx#L631) | /pos | Log Missed Order |
| 70 | [pages/receivables.tsx:546](../artifacts/lhc-cafe/src/pages/receivables.tsx#L546) | /receivables | (title set in code) |
| 71 | [pages/receivables.tsx:631](../artifacts/lhc-cafe/src/pages/receivables.tsx#L631) | /receivables | Default credit terms |
| 72 | [pages/receivables.tsx:651](../artifacts/lhc-cafe/src/pages/receivables.tsx#L651) | /receivables | Credit terms: |
| 73 | [pages/settlements.tsx:201](../artifacts/lhc-cafe/src/pages/settlements.tsx#L201) | /settlements | Settle …: |
| 74 | [pages/settlements.tsx:235](../artifacts/lhc-cafe/src/pages/settlements.tsx#L235) | /settlements | Settlement settings |
| 75 | [pages/stays.tsx:221](../artifacts/lhc-cafe/src/pages/stays.tsx#L221) | /stays | (title set in code) |
| 76 | [pages/stays.tsx:291](../artifacts/lhc-cafe/src/pages/stays.tsx#L291) | /stays | Café account, room …: |
| 77 | [pages/stays.tsx:358](../artifacts/lhc-cafe/src/pages/stays.tsx#L358) | /stays | Hotel settings |
| 78 | [pages/stays.tsx:431](../artifacts/lhc-cafe/src/pages/stays.tsx#L431) | /stays | Make … a loyalty member |
| 79 | [pages/suppliers.tsx:397](../artifacts/lhc-cafe/src/pages/suppliers.tsx#L397) | /suppliers | (title set in code) |
| 80 | [pages/suppliers.tsx:420](../artifacts/lhc-cafe/src/pages/suppliers.tsx#L420) | /suppliers | Purchase bill |
| 81 | [pages/tables.tsx:195](../artifacts/lhc-cafe/src/pages/tables.tsx#L195) | /tables | Rename Table |
| 82 | [pages/users.tsx:53](../artifacts/lhc-cafe/src/pages/users.tsx#L53) | /users | (title set in code) |
| 83 | [pages/users.tsx:116](../artifacts/lhc-cafe/src/pages/users.tsx#L116) | /users | Reset Password — |
| 84 | [pages/users.tsx:224](../artifacts/lhc-cafe/src/pages/users.tsx#L224) | /users | Delete User |

## 2. The popup check (stops it coming back)

`artifacts/lhc-cafe/tests/ui/popup-fit.mjs`, a Playwright script kept with the web package and not part of any normal
test run. It opens the popups of every page (and every tab of a page, and each Hotel tab), at the sizes asked for, and
fails when a popup is taller or wider than the screen or its last button (Save) is not on screen without scrolling.

It clicks the buttons that look like they open something (Add, New, Edit, View, Record ...) and closes each popup with
Esc. **Every request that would change data (anything but GET) is blocked in the browser**, so a button that acts at
once changes nothing; the run prints how many it blocked. Run it on the local demo copy only, never production.

How to run it (PowerShell, on the dev PC, with the demo copy's API and web running):

```powershell
cd artifacts\lhc-cafe                  # from the repo folder
# once: a folder with playwright-core (no browser download; it uses the installed Microsoft Edge)
npm install --prefix C:\tools\pw playwright-core
$env:PLAYWRIGHT_CORE = 'C:\tools\pw\node_modules\playwright-core'
$env:UI_USER = '<a demo admin login>'; $env:UI_PASSWORD = '<its password>'   # never a production login; never commit them
$env:UI_WEB = 'http://localhost:5173'; $env:UI_API = 'http://localhost:3100/api'
$env:UI_SIZES = '1366x768,390x844'          # the hotel PC and a phone (add 1093x614 and 911x512 for 125% and 150% zoom)
$env:UI_SHOTS = "$env:TEMP\popup-shots"     # optional: a screenshot of every popup, and popup-fit.json
node tests/ui/popup-fit.mjs                 # exit 0: every popup fits; 1: the FAIL lines say which
```

`UI_ROUTES=inventory,hotel?tab=today` checks only some pages. `UI_TOKEN` can replace the user and password.
`UI_THEME=dark` checks the dark theme (default `light`): it saves the Theme switch's choice in the browser before
the pages load. The check never presses the top bar's Theme menu (it is not a popup).

### The page audit (pass 2)

`artifacts/lhc-cafe/tests/ui/page-audit.mjs`, also Playwright and also outside every normal run. For each sign-in, screen
size and page it saves a full-page screenshot (`<page>_<sign-in>_<size>.png`) and measures: sideways scrolling, body
text under 14 px (an element whose own text is a sentence of 5 words or more; badges, names, dates and figures are
labels and not counted), buttons and fields under 40 px high on a touch screen (below 1024 px wide, with a coarse
pointer as a tablet or phone reports), buttons with no name, tables wider than the screen with no scroll box, disabled
buttons, and pages with almost no words. Writes are blocked as in the popup check.

```powershell
$env:UI_TOKENS = "$env:TEMP\ui-tokens.json"   # {"admin": "<token>", "reception": "<token>", ...}: demo logins only, never committed
$env:UI_WEB = 'http://localhost:5173'; $env:UI_SHOTS = "$env:TEMP\page-shots"
$env:UI_ROUTES = 'hotel?tab=today,hotel?tab=settings,stays'   # the pages to check
node tests/ui/page-audit.mjs                # prints the counts; page-audit.json in UI_SHOTS lists every problem per screenshot
```

`UI_THEME=dark` takes the screenshots in the dark theme (default `light`), as in the popup check.

## 3. Results

Run on 2026-12-22 against the local demo copy (fictional data), signed in as the admin, on built copies of main
(ebe80c8, before) and this branch (after). Every request that would change data was blocked. Sizes: the hotel PC
(1366x768), the same PC at 125% zoom (1093x614) and 150% zoom (911x512), and a phone (390x844).

| Size | Before: popups checked | Before: failing | After: popups checked | After: failing |
|---|---|---|---|---|
| 1366x768 | 46 | 1 | 46 | 0 |
| 1093x614 (125%) | 46 | 2 | 39 | 0 |
| 911x512 (150%) | 46 | 5 | 46 | 0 |
| 390x844 (phone) | 42 | 1 | 46 | 0 |
| **All** | **180** | **9** | **177** | **0** |

The 9 failures before (the panel ran past the screen; the check measured its last button, which on main was the
close X, so the top of the panel was cut off and Save was below the screen):

| Size | Page | Popup | Panel on the screen |
|---|---|---|---|
| 1366x768 | Inventory | Add ingredient | 859 px tall on a 768 px screen (45 px above the top) |
| 1093x614 | Inventory | Add ingredient | 859 px on 614 |
| 911x512 | Inventory | Add ingredient | 859 px on 512 |
| 390x844 | Inventory | Add ingredient | 901 px on 844 |
| 1093x614 | Hotel > Rooms | Check in | 750 px on 614 |
| 911x512 | Hotel > Rooms | Check in | 750 px on 512 |
| 911x512 | Inventory > Equipment | Add equipment | 574 px on 512 |
| 911x512 | Inventory > Waste Log | Log waste | 534 px on 512 |
| 911x512 | Suppliers | Add supplier | 586 px on 512 |

Edit ingredient (the owner's example) is taller still (955 px at 1366x768); the check reached it in an earlier run
(it failed at all three sizes before, and passes now).

The check reaches 39 to 46 of the 84 popups: the others open only from a row in a particular state (a paid bill to
credit, a booking to check out, a request to approve) that the demo copy does not have on every page, or from a
button the check does not press (print, export, download). Those share the same component, so they follow the same
rules; pass 2 adds the rows they need to the demo copy where it can.

## 3b. Pass 2, area 1: Hotel (branch ui-pass-2)

Run on 2026-12-22 against the local demo copy (fictional data), on built copies of main (3f7d6b2, before) and this
branch (after), every write blocked. 14 pages (Hotel's 12 tabs, Room Stays and a stay's page) x 6 sign-ins (admin,
front desk = reception, accountant, the custom role "cashier", and two logins made on the demo copy only for this, a
head chef and a supervisor) x 4 sizes (1366x768, 1920x1080, 768x1024, 390x844) = 336 screenshots each.

| Problem | Before: pages | Before: places | After: pages | After: places |
|---|---|---|---|---|
| Sideways scrolling | 0 | 0 | 0 | 0 |
| Tables wider than the screen | 0 | 0 | 0 | 0 |
| Buttons with no name | 0 | 0 | 0 | 0 |
| Buttons and fields under 40 px on a touch screen | 120 | 611 | 0 | 0 |
| Body text under 14 px | 179 | 1,423 | 44 | 100 |
| Disabled buttons with no reason next to them | 28 | 64 | 0 | 0 |
| Browser confirm and prompt boxes (in the code) | | 55 | | 0 |

What changed (layout and wording only):

- **Browser boxes:** all 55 in Hotel and Room Stays (pages/hotel.tsx, pages/stays.tsx, CalendarSync, CounterSales,
  Folio, InvoiceFix, PlatformMoney, RoomService, SheetImport, SulimhaAccounts, SulimhaPaperInvoices,
  SulimhaPurchases, SulimhaVatReturn) now use the shared popup (`components/ui/ask.tsx`: `askConfirm`, `askText`).
  Each popup says what will happen and has a button named for the action ("Cancel booking" / "Keep booking", "Mark as
  no-show", "Void payment", "File VAT return", "Revoke link"); dangerous ones are red and say it cannot be undone; a
  reason box keeps its button greyed until something is typed, with the reason under it. Cancel has the focus first.
  Same answers to the code as before (yes / no, the typed text or nothing).
- **Touch:** one rule in index.css and the Button sizes: on a touch screen (coarse pointer) every button, field and
  select is at least 40 px high; a mouse keeps the compact sizes. The Help "?" link is 40 px.
- **Text:** Hotel's hint paragraphs and the booking, guest and request lines are 14 px (were 12 px).
- **Disabled buttons:** each greyed-out action button in Hotel says why in one line under it (`components/ui/why.tsx`):
  "Choose a room type first.", "Type the reason first.", "The payments must add up to the total." ...
- **Empty lists:** say what they are for and how to add the first one (room types, seasons, open requests, charges,
  paper invoices, purchases, deposits, commission lines, Sulimha's statements).
- **Help:** "What is this page for?" (collapsed, `components/ui/page-help.tsx`) on Hotel > Accounts, Purchases and
  VAT return.
- **Room setup (Hotel > Settings):** sub-headings (Room types, Rooms and their type, Add a rate, Seasons, Add a channel,
  Platform room names, Times, Sulimha Durbar, Commissions and reminders) and a label above every field, with the
  currency in the rate labels, instead of placeholders.
- **Button names:** Save charge, Save note, Save stay, Save go-live date, Add link / Replace link (were Add, Save,
  Replace).

Not fixed in Hotel:

- Text: 100 places on 44 pages are still 12 px. They are small headings ("In force today", the calendar-sync Import
  and Export headings, a column heading) and one table cell. Table cells and status badges across Hotel stay 12 px on
  purpose, so the wide tables fit; they are labels and figures, not sentences.
- The popup check reached 6 different Hotel popups (24 at the four sizes), all fitting: most Hotel popups open only
  from a booking in a particular state.
- The audit opens each page as it loads; tabs inside a page (Accounts' Days, Chart, Purchases ...) are covered by their
  first view only.

## 3c. Pass 2, area 2: Café and stock (branch ui-pass-2)

Run on 2026-12-22 against the local demo copy (fictional data), every write blocked, on built copies of this branch
after it was rebased on main 575181a (Build 19 merged): before = the rebased branch (76ca6ad), after = area 2. 11
pages (POS, Orders, Order log, Tables, Menu, Inventory, New purchase bill, Suppliers, Cash drawer, Events, Loyalty) x
the same 6 sign-ins x 4 sizes = 264 screenshots each.

| Problem | Before: pages | Before: places | After: pages | After: places |
|---|---|---|---|---|
| Sideways scrolling | 0 | 0 | 0 | 0 |
| Tables wider than the screen | 0 | 0 | 0 | 0 |
| Buttons with no name | 20 | 20 | 0 | 0 |
| Buttons and links under 40 px on a touch screen | 38 | 38 | 0 | 0 |
| Body text under 14 px | 96 | 152 | 20 | 44 |
| Disabled buttons (all; after, each has its reason next to it) | 48 | 292 | 40 | 52 |
| Browser confirm and prompt boxes (in the code) | | 39 | | 0 |

After the rebase, before any area 2 change: the popup check on every page at 1366x768, 1093x614, 911x512 and 390x844
found 240 popups (60 different), 0 failing; the page audit's Hotel numbers were the same as in 3b (touch targets 0,
small text 100 places on 44 pages, buttons with no name 0). After area 2, the popup check on its 11 pages: 80 popups
(20 different), 0 failing.

What changed (layout and wording only; Build 19's stock choice, its labels and the reason line "Choose whether this
old bill adds to the stock (above)." are unchanged):

- **Browser boxes:** all 39 in the area use the shared popup, with buttons named for the action: Place it again /
  Don't place it (a possible duplicate order), Record credit sale (over the credit limit), Cancel KOT / Keep KOT (the
  reason stays optional), Cancel order, Recalculate costs, Delete table, Delete item, Bring it back, Save ingredient /
  Change the cost (the cost-per-unit check), Move ingredient, Delete ingredient, Cancel request, Delete equipment, Send
  for approval, Record old bill, Save bill, Void this bill, Unlink supplier, Void entry, Reopen day, Void claim, Save
  cash voucher / Record old purchase, Take review off, Void voucher, Void debit note, Reject bill, Mark reviewed /
  Approve count / Reject count, Reject request, Void payment, Delete resource, Delete profile, Apply profile; the print
  questions after a save say Print voucher / Print debit note / Print credit note / Print tax invoice / Not now. Same
  answers to the code as before.
- **Wording:** voiding a cash voucher says "It was only recorded, so no stock moves" for a voucher only recorded
  (Build 19; it always said the stock comes back out), as the purchase bill's void already did; voiding a debit note
  says none comes back for a bill only recorded.
- **Disabled buttons:** Inventory's Add ingredient, Add equipment and Log waste say under them why the role cannot use
  them (who to ask); a row's Edit and Delete are shown only to a role that can use them (they were greyed on every
  row, 240 places); Place order, Save bill, Record payout and print CV and Record movement say what is missing.
- **Names and touch:** the Order log's AD/BS switch has a name and is a switch for a screen reader; "Go to the start
  page" (no access) and "Link suppliers" are 40 px high.
- **Text and empty lists:** the hints on POS, the purchase bill, the cash drawer and the Order log are 14 px; the
  empty lists of suppliers, purchase bills, links, categories, supplier payments, opening bills and purchase returns
  say what they are for and which button adds the first one.

Not fixed in Café and stock: 44 places on 20 pages are still 12 px; they are small headings ("In force today", "Cash
sales", "Expected cash in the drawer") and a figure's label on the Order log. The audit opens each page as it loads,
so tabs inside a page are covered by their first view only; most popups open from an order or a bill in a particular
state, so the popup check reaches 20 of them.

## 3d. Pass 2, area 2 continued: Build 20's screens and the 12 px text (branch ui-pass-2)

Run on 2026-12-22 against the local demo copy (fictional data, 073 and 074 run there), every write blocked, after main
(Builds 20 and the accountant's answers, c244e6e) was merged into this branch. Same 11 pages x the same 6 sign-ins, at
1366x768 and 390x844 (132 page views).

| Problem | Before | After |
|---|---|---|
| Body text under 14 px (page views / places) | 10 / 22 | 0 / 0 |
| Sideways scrolling, wide tables, buttons with no name, touch targets under 40 px | 0 | 0 |
| Disabled buttons (page views / places; each has its reason next to it) | 20 / 26 | 20 / 26 |

The popup check on the same pages at 1366x768, 1093x614, 911x512 and 390x844: 84 popups (21 different), 0 failing,
before and after.

What changed (layout and wording only):

- **Build 20's screens:** the "can't be deleted" and Hidden ingredients popups already use the shared popup with
  named buttons (Keep it, Hide ingredient, Show again, Close); unchanged. The ingredient form's hints ("Where it comes
  from", "Waste when received"), the purchase line's live note ("5000 g bought, 8 pieces x 10 g = 80 g trimming waste
  ..."), the "Pieces counted" label and the bought-without-a-bill row note are 14 px.
- **Cash voucher:** Save cash voucher / Record old purchase had no reason when greyed for a missing seller, line,
  reason or bank; it now has one reason line like the purchase bill's ("Type where or from whom it was bought first.",
  "Add an ingredient with its quantity and amount.", "Say why there is no bill first.", "Say why so much was paid in
  cash (above).", "Choose which LHC bank account paid.", then Build 19's stock choice and Build 20's pieces counted).
- **Labels:** the field labels on purchase and voucher lines (Ingredient, Quantity, Rate, VAT) and in Inventory's
  export and usage popups (Date, From, To, Departments) are 14 px.
- **Text:** every hint sentence of five words or more in the area (73 places in 21 files) is 14 px; the cash drawer's
  card labels (Opening cash, Cash sales, Paid out of the drawer, Bank deposits and owner, Expected cash in the drawer,
  Counted at close), its section headings and the Order log's "Net profit" heading are 14 px.
- **Help:** "What is this page for?" on New purchase bill and Inventory > Counts.

Not fixed: table cells, column headings, badges and short figure labels (a unit, a date after a name) stay 12 px so
the tables fit; they are labels, not sentences. The audit opens each page as it loads, so popups and tabs other than
the first are checked by the popup check and by reading the code only.

## 3e. Pass 3: Accounts, VAT and Admin (branch ui-pass-3)

Run on 2026-12-22 against the local demo copy (fictional data), every write blocked, on ui-pass-3 made from main
4cd9daa (ird-backup-hardening and ui-pass-2 merged): before = main, after = this branch. 10 pages (Expenses, Ledgers,
Receivables, Accounting, Reports, Settlements, Data export, Account conversion, Users, Settings) x the same 6 sign-ins
x 4 sizes (1366x768, 1920x1080, 768x1024, 390x844) = 240 page views each.

| Problem | Before: page views | Before: places | After: page views | After: places |
|---|---|---|---|---|
| Sideways scrolling, tables wider than the screen, buttons with no name, touch targets under 40 px | 0 | 0 | 0 | 0 |
| Body text under 14 px | 76 | 412 | 0 | 0 |
| Disabled buttons (after, each has its reason next to it) | 16 | 24 | 12 | 20 |
| Browser confirm and prompt boxes (in the code) | | 19 | | 0 |

The popup check on the same 10 pages at 1366x768, 1093x614, 911x512 and 390x844, after: 136 popups (21 different),
0 failing.

What changed (layout and wording only; no permission, number, route or printed document changed):

- **Browser boxes:** all 19 in the area use the shared popup with buttons named for the action: Make the archive
  (fiscal-year backup), Close the month, Make the copy / Delete bundle (Page access), Void payment (tax payments),
  Reverse entry, Confirm opening balances (a late-fill warning shown in amber inside it), Reopen opening balances,
  Remove receipt, Copy expenses, Record settlement / Check it again, Void settlement, Save receipt / Change the TDS (TDS
  above the default rate), Save certificate, Void receipt, Void credit note, Save PAN, and the print questions Print
  voucher / Print credit note / Not now. Voids, reversals and deletes are red and say they cannot be undone; closing a
  month is red and says the admin can reopen it. Same answers to the code as before (an empty certificate or PAN
  still removes it). TaxesTab's "confirm" is its own function, not the browser's; its button is now "Confirm rate".
- **Disabled buttons:** a reason under Void expense, Record receipt (the first thing missing: customer, amount, more
  than the invoice owes, allocations, TDS), Save credit terms, Switch VAT on (every item in the list needs a tick),
  Post journal (narration, amounts, debits equal credits), Record settlement (the reference, Sulimha's account),
  Convert bill, Close the month and Reopen the month, File the return / Save TDS deposit, Add bundle (at most N per
  role), Save access (tick "I understand"), Back up now and the fiscal-year archive (a backup is running), Post a day
  and Show the day. Users: the Delete button is not shown on your own login (it was greyed); Edit and Delete say whose
  login in their name and tooltip.
- **Button names:** Post journal (was Post), Cancel on the journal popup (was Close), Save credit terms, Save TDS
  deposit, Add bundle, Save access, Delete role, Delete user / Keep user, Reset password (was Reset PW), Confirm rate,
  Show the day.
- **Text:** every hint sentence in the area's pages and tabs is 14 px (105 paragraphs in 24 files, the Post a day
  check notes, the settlement and expense notes); the small uppercase section headings stay 12 px except Post a day's
  "Days from ..." and "What will post", which the audit counted.
- **Empty lists:** Expenses, Journals and Tax payments say what they are for and which button adds the first one.
- **Help:** "What is this page for?" on Accounting, Reports > VAT return and Users > Roles.

Not checked: tabs other than each page's first view (the audit opens each page as it loads; the edits there were
made by reading the code and are covered by the typecheck and build only). Payroll and School followed in pass 4 (3f);
pages/public-order.tsx's one alert is the QR page's.

## 3f. Pass 4: People and school (branch ui-pass-4)

Run on 2026-12-22 against the local demo copy (fictional data), every write blocked, on ui-pass-4 made from main
c4c49f9 (ui-pass-3 merged): before = main, after = this branch. 3 pages (Payroll, Staff, School) x the same 6 sign-ins
x 4 sizes (1366x768, 1920x1080, 768x1024, 390x844) = 72 page views each.

| Problem | Before: page views | Before: places | After: page views | After: places |
|---|---|---|---|---|
| Sideways scrolling, tables wider than the screen, touch targets under 40 px | 0 | 0 | 0 | 0 |
| Buttons with no name | 16 | 16 | 0 | 0 |
| Body text under 14 px | 12 | 12 | 0 | 0 |
| Disabled buttons (after, each has its reason next to it) | 16 | 24 | 16 | 24 |
| Browser confirm and prompt boxes (in the code) | | 12 | | 0 |

These three pages have no popups of their own (their forms are on the page), so before the change the popup check
found none on them; it then failed writing its results file into a folder it had not made (fixed:
tests/ui/popup-fit.mjs makes the folder first). After: the check reaches "No payroll this month?" (4 at the four sizes,
0 failing). The shared popup's reason line changed (below), so the check was run again on every page at 911x512 and
390x844: 170 popups (72 different), 0 failing.

What changed (layout and wording only; no permission, number, route or printed document changed):

- **Browser boxes:** all 12 use the shared popup: Mark no payroll, Reopen payroll, Mark as left (the last day of work,
  then the reason), Void advance (Payroll); the batch dates (start, end, then the reason once the batch has started;
  Save dates) and Print fee invoice / Not now (School); Void credit note, Void refund and Print refund voucher / Not
  now (School corrections). Voids are red and say they cannot be undone. Same answers to the code as before; the
  dates are still typed as YYYY-MM-DD.
- **Disabled buttons:** a reason under Save the correction (salary), Set the salary, Add the employee, Record advance
  (was Record), Admit and make the fee invoice (the batch, the student, instalments that add up to the fee, the
  discount's reason), Withdraw and credit, Cancel the admission, Credit the discount, Void fee invoice (was Void),
  Record the refund and Save comment (Staff). Staff's Punch In / Punch Out: the line above them says "Currently
  punched out: Punch In when you start." (or in: Punch Out when you leave).
- **Names:** Staff's AD/BS switch has a name and is a switch for a screen reader (as the Order log's); Delete comment
  (was Delete).
- **The shared popup (components/ui/ask.tsx):** its reason line under a greyed confirm button is 14 px and reads
  "Type the reason first." or, for a question label ("Why?", "What did you find?"), "Type your answer first." (it read
  "Type the why? first."). This touches every reason popup in the app (Hotel, Café and stock, Accounts).
- **Text and empty lists:** hint paragraphs and empty-list cells are 14 px; the lists of employees, advances, courses
  and batches say what they are for and which button adds the first one.
- **Help:** "What is this page for?" on Payroll and School.

Not checked: tabs other than each page's first view (Employees, Advances, Rules, Courses, Batches, a student's
corrections were changed by reading the code; the typecheck and build cover them). With this area every browser
confirm and prompt box in the staff app is gone; the one left, pages/public-order.tsx's alert on the guests' QR page,
went in pass 5 (3g).

## 3g. Pass 5: the guests' QR page (branch ui-pass-5)

The QR page's old look (`?ui=old`, or everyone when QR_NEW_LOOK_OFF is on) told the guest with the browser's alert()
when a request, an order or a reward redemption did not go through, or a reward was redeemed. It now shows the same
words on the page: a panel at the bottom of the screen, 18 px text, one full-width Close button (52 px high, the
cursor on it), above the bottom bar on a phone. The new look (the default) already did this with its own message and
is unchanged. Nothing else changed: the same events show a message, with the same words, and Close only hides it.

Checked on the demo copy at 390x844 (a phone) with the request blocked: "Please wait before requesting again." in the
panel, Close below it. With this, no screen in the app uses the browser's alert, confirm or prompt.

## 4. Still to do (pass 2, same branch)

- Screenshots of every page (not only popups) at 1366x768, 1920x1080, 768x1024 and 390x844, signed in as the admin,
  the head chef, the front desk, the cashier / supervisor and a restricted custom role; each problem recorded here.
- The browser's own confirm and prompt boxes moved onto the shared popup, with buttons named for the action:

  | File | Times | Which |
  |---|---|---|
  | components/BackupsCard.tsx | 1 | 1 confirm: done (Accounts, VAT and Admin) |
  | components/CashVoucherForm.tsx | 2 | 2 confirm: done (Café and stock) |
  | components/CashVouchersTab.tsx | 2 | 2 prompt: done (Café and stock) |
  | components/CreditNoteDialog.tsx | 1 | 1 confirm: done (Café and stock) |
  | components/DebitNotes.tsx | 1 | 1 prompt: done (Café and stock) |
  | components/InvoiceFix.tsx | 1 | 1 confirm: done (Hotel) |
  | components/MonthClose.tsx | 1 | 1 confirm: done (Accounts, VAT and Admin) |
  | components/OperatingCosts.tsx | 3 | 3 confirm: done (Café and stock) |
  | components/PageAccess.tsx | 2 | 1 confirm, 1 prompt: done (Accounts, VAT and Admin) |
  | components/PurchaseRequestsCard.tsx | 1 | 1 prompt: done (Café and stock) |
  | components/StockLedger.tsx | 1 | 1 prompt: done (Café and stock) |
  | components/StockRequestsCard.tsx | 1 | 1 prompt: done (Café and stock) |
  | components/SupplierPayables.tsx | 2 | 1 confirm, 1 prompt: done (Café and stock) |
  | components/TaxPayments.tsx | 1 | 1 prompt: done (Accounts, VAT and Admin) |
  | components/TaxesTab.tsx | 1 | not the browser's (its own function, which confirms a rate); its button is now "Confirm rate" |
  | components/hotel/CalendarSync.tsx | 4 | 2 confirm, 2 prompt: done (Hotel) |
  | components/hotel/CounterSales.tsx | 1 | 1 prompt: done (Hotel) |
  | components/hotel/Folio.tsx | 7 | 1 confirm, 6 prompt: done (Hotel) |
  | components/hotel/PlatformMoney.tsx | 3 | 3 prompt: done (Hotel) |
  | components/hotel/RoomService.tsx | 2 | 2 prompt: done (Hotel) |
  | components/hotel/SheetImport.tsx | 3 | 1 confirm, 2 prompt: done (Hotel) |
  | components/hotel/SulimhaAccounts.tsx | 11 | 3 confirm, 8 prompt: done (Hotel) |
  | components/hotel/SulimhaPaperInvoices.tsx | 2 | 1 confirm, 1 prompt: done (Hotel) |
  | components/hotel/SulimhaPurchases.tsx | 1 | 1 prompt: done (Hotel) |
  | components/hotel/SulimhaVatReturn.tsx | 1 | 1 confirm: done (Hotel) |
  | components/school/Corrections.tsx | 3 | 1 confirm, 2 prompt: done (People and school) |
  | pages/cash-drawer.tsx | 2 | 2 prompt: done (Café and stock) |
  | pages/chart-of-accounts.tsx | 3 | 1 confirm, 2 prompt: done (Accounts, VAT and Admin) |
  | pages/events.tsx | 1 | 1 prompt: done (Café and stock) |
  | pages/expenses.tsx | 2 | 2 confirm: done (Accounts, VAT and Admin) |
  | pages/hotel.tsx | 12 | 7 confirm, 5 prompt: done (Hotel) |
  | pages/inventory.tsx | 5 | 5 confirm: done (Café and stock) |
  | pages/menu.tsx | 2 | 2 confirm: done (Café and stock) |
  | pages/order-log.tsx | 1 | 1 confirm: done (Café and stock) |
  | pages/orders.tsx | 4 | 3 confirm, 1 prompt: done (Café and stock) |
  | pages/payroll.tsx | 5 | 5 prompt: done (People and school) |
  | pages/pos.tsx | 1 | 1 confirm: done (Café and stock) |
  | pages/public-order.tsx | 1 | 1 alert |
  | pages/purchase-bill.tsx | 3 | 2 confirm, 1 prompt: done (Café and stock) |
  | pages/receivables.tsx | 7 | 3 confirm, 4 prompt: done (Accounts, VAT and Admin) |
  | pages/school.tsx | 4 | 1 confirm, 3 prompt: done (People and school) |
  | pages/settlements.tsx | 2 | 1 confirm, 1 prompt: done (Accounts, VAT and Admin) |
  | pages/stays.tsx | 7 | 3 confirm, 4 prompt: done (Hotel) |
  | pages/suppliers.tsx | 4 | 3 confirm, 1 prompt: done (Café and stock) |
  | pages/tables.tsx | 2 | 2 confirm: done (Café and stock) |

- Buttons and fields across all pages: names that say what they do, labels above fields, hints and units, a reason
  next to every disabled button, errors next to the field, empty lists that say what they are for, "What is this page
  for?" help on Accounts, VAT return, Purchases (done: Hotel, and the café's New purchase bill), Counts
  (done: Café and stock), Accounting, the VAT return and Roles (done: Accounts, VAT and Admin).

## 5. One name for each thing

| Use | Not | Meaning |
|---|---|---|
| Ingredient | item, stock item, inventory item | what the kitchen and bar keep in stock |
| Menu item | item, product, dish | what is sold |
| Supplier | vendor, seller (except "market seller" on a cash voucher) | who LHC buys from |
| Purchase bill | invoice (for a supplier's bill) | a supplier's bill |
| Bill | receipt (for a sale) | what a café customer pays |
| Invoice | bill (for the hotel) | Sulimha's room and extras invoices, and credit invoices |
| Booking | reservation | a hotel stay that was booked |
| Room bill, Extras bill | folio | the hotel's two bills of a stay |
| Cash drawer | till, drawer box | the café's one cash drawer |
| Customer / Guest / Member | client | a café customer, a hotel guest, a loyalty member |
| Cancel | Close, Back (on a popup with something to save) | leave the popup without saving |
| Close | Cancel, OK, Done (on a popup with nothing to save) | leave a popup that only shows something |

## 6. Dark mode (branch ui-dark-mode)

### The switch
The top bar has "Theme: Light / Dark / Automatic" (components/ThemeMenu.tsx, next-themes): a menu of three named
choices with a tick on the current one, 40 px items. Light is the default; Automatic follows the device. The choice is
kept in this browser only (localStorage `sulimhadesk-theme`), never on the server. A small script in index.html puts
the dark class on before the page draws, so there is no flash of light. The guests' QR page (`/order/...`, both looks)
is always Light: the script skips it and the provider forces light there, so staff's choice never reaches a guest. It
has no switch (the page's design has no place for one).

### The palette (src/index.css, `@media screen { .dark { ... } }`)
Designed for dark, not inverted: a warm espresso page (not black), steps page < card < popup < hover, cream text (not
white), quiet borders and a stronger field border, the brand amber lifted to 60% lightness with espresso text on it.

| Pair (dark) | Contrast |
| --- | --- |
| text on page / card / popup / muted | 13.9 / 12.8 / 11.7 / 10.9 |
| quiet text on page / card / popup / muted / hover | 7.4 / 6.8 / 6.2 / 5.8 / 4.9 |
| primary text on primary / primary on page / on card | 8.6 / 8.9 / 8.2 |
| white on the red (destructive) button | 4.6 |
| border on card (non-text) | 1.5 (quiet on purpose; fields use the stronger input border) |

Tailwind's colour scales (red ... rose, and the neutrals slate, gray, zinc, neutral, stone on a warm hue) are re-made
for dark in the same block, so every status class (badges, alerts, toasts, reason lines, form errors) follows: 50-300
become tinted dark surfaces and borders, 400-500 stay mid (dots, bars), 600-950 become light tinted text. Measured:
a 700 text on its 50 background about 8.1-8.7, a 600 text on a card 7.0-7.8, a 300 border on a card about 2.0.

Solid status colours behind white text use `bg-solid-<colour>` (`@theme`): exactly Tailwind's light value, deeper in
dark so white text stays readable. Used by: the hotel status bars (components/hotel/Status.tsx), the "Posted" badges
(MonthClose, PostDay, chart-of-accounts), the calendar's Blocked and Overstay nights and their legend (pages/hotel.tsx),
the demo banner and the update notice.

Light values were not changed: every dark rule is under `.dark`, the `dark:` variant applies on screens only, and the
new names equal today's light colours.

### Fixed colours changed (phase 1)
- 96 old `dark:` colour classes in 20 files removed: they only ever applied in dark and would have fought the re-made
  scales. The shared components keep theirs (`dark:bg-input/30`, `dark:border-destructive` ...).
- `bg-white` to `bg-card` (white in light, the card colour in dark): MenuGapsBanner's chips, UpdateNotice, the
  loyalty page's chips, the Orders page's credit customer search and its list.
- Kept white on purpose: QR codes (orders, POS, tables), the switch knobs (order log, POS, staff), and the bill
  previews on screen (orders, POS), which are paper: their box has the `paper` class, which keeps the light greys
  and border inside it in dark.
- Charts: the dashboard's bar uses the primary colour; recharts' own axis text and tooltip follow the theme in dark
  (index.css), unchanged in light.

### Print and exports stay light
Every print (bills, KOT, receipts, invoices, statements, registers, reports) is its own document (an iframe or a new
window) with no dark class, and all dark rules are inside `@media screen`, so printing the page itself is light too
(checked: with dark on, print media gives the light page colours). Excel and PDF are built on the server. No printed
wording or layout changed.

### Fixed colours changed (phase 2)
- Every remaining hex value is inside a print or export (bills, KOT, receipts, credit and debit notes, payslips, school
  receipts, petty cash vouchers: lib/kot.ts, cafeReprint.ts, taxInvoice.ts, pettyCash.ts and the print builders in
  orders, receivables, SupplierPayables, DebitNotes, school, payroll, CreditNoteDialog, Corrections) and stays as it is,
  or on the guests' QR page (always light). No arbitrary colour class, fixed SVG fill or inline screen colour is left.
- The sidebar's group labels and the Tables page's "Table 103" line: 4.38:1 in dark, now 60% instead of 50% of the
  sidebar text in dark only (`dark:` class; light unchanged).
- Red used as text (Cancel, Archive, Deactivate, Void, form errors): `.dark .text-destructive` is a lighter red,
  6.4:1 on a card and 4.6:1 on the hover colour; the red button keeps its colour and white text (4.6:1).
- The Tables page's QR box is white in both themes (a QR code must be dark on white); it has the `paper` class, so the
  lock shown on a closed table's code keeps its light colour (it was 2.4:1 on the white box in dark).
- Logos on a white disc (login, dashboard): in dark a quiet ring (`dark:ring-1 dark:ring-border`) and 90% brightness,
  so the bright disc sits in the dark page. Photos (menu items, the QR page) are photos and are left as they are.
- `paper` (index.css) now keeps the light greys, border and muted text inside a white box shown on screen: the bill
  previews (orders, POS) and the table QR codes.

### The contrast check
`artifacts/lhc-cafe/tests/ui/contrast.mjs`, run inside the page by the page audit (every page) and the popup check
(every open popup). For each visible element with its own text it takes the text colour and the colour behind it (its
own and its parents' backgrounds, see-through ones blended, read through a canvas so oklch and hsl come out as the
screen's sRGB) and needs 4.5:1, or 3:1 for large text (24 px, or 18.66 px bold); icons (lucide, drawn in the text
colour) need 3:1. Disabled controls are left out (WCAG exempts them); text over an image or gradient is skipped.
Results: `lowContrast` in page-audit.json and popup-fit.json, and a count on the last line of each. The popup check
reports contrast but fails only on fit.

### Results (demo copy, 2026-12-22)
All 42 pages, the 6 sign-ins (admin, reception, accountant, cashier, head chef, supervisor), 1366x768 and 390x844:
504 screenshots per theme. Popups: the popup check for each sign-in, both themes, both sizes (the dark run of 4 admin pages and 3 accountant
hotel tabs was taken again on its own: under the load of the page runs some popups had not opened in time; now both
themes cover the same 448 popups).

| | Light, main | Light, this branch | Dark, first run | Dark, after the fixes |
| --- | --- | --- | --- | --- |
| Screens with a contrast failure | 504 | 498 | 20 | 4 |
| Places | 3,230 | 3,204 | 68 | 4 |
| Colour pairs | 25 | 27 (same pairs, plus live ones) | 4 | 1 |
| Popups checked / failing fit / with low contrast | | 448 / 0 / 442 | | 448 / 0 / 0 |

Small text, touch targets, disabled buttons, sideways scroll and wide tables are the same in dark as on main (98, 24,
86, 0, 0 places): dark mode adds no layout problem. The light counts differ from main only by pages caught at a
different moment of loading and live items (the clock, the refresh icon spinning).

Dark, still failing (left on purpose): the POS's empty-cart drawing (1.45:1). It is a decoration beside its own text
"Cart is empty" (1.28:1 in light too), so WCAG does not ask for 3:1.

Light, failing on main and left as it is (the brief: light stays exactly as today; the owner decides):

| Pair | Contrast | Where |
| --- | --- | --- |
| White text and icons on the amber button (`bg-primary`) | 2.21 | every page: Sign In, Add ..., the active filter chip, tabs, totals |
| The quiet grey text (`text-muted-foreground`) on the page, a card, a table head or a muted box | 4.21-4.48 | 41 pages: dates, hints, table headings, tab names |
| Cream text on the amber cards (dashboard Today's Sales, expected cash, Paid Sales) | 1.75-2.05 | dashboard, cash drawer, expenses, order log |
| Amber as text ("Change", "next to post", the POS total) | 2.0-2.21 | cash drawer, chart of accounts, POS |
| White on the Overstay red (`bg-solid-red-500`) | 3.81 | hotel calendar |
| Red text links and the red count badge | 3.86 | hotel guests, rooms, settings; suppliers |
| Red "Absent" badge, orange % on the dashboard | 4.23, 3.20 | staff, dashboard |
| The refresh icon on Orders, the empty-cart drawing | 1.45, 1.28 | orders, POS |

The fix for most of them is one change each (a darker amber for the button and its text, a darker muted grey), but
both change how light looks, so they wait for the owner. (Done on branch ui-light-contrast, below.)

### Light contrast fixed (branch ui-light-contrast)
The owner asked to fix the light failures above with the smallest change that passes, in the same hue family, leaving
dark mode, prints and the guests' page alone. The choices (worked out before the change):

| What | Before | After | Contrast now |
| --- | --- | --- | --- |
| Text and icons on the amber (`--primary-foreground`, and the sidebar's) | white | espresso `25 35% 15%` (the page text) | 6.7 (at 80%: 4.5) |
| Amber used as text (`text-primary`, 58 places, now `text-primary-text`) | `35 85% 55%` | `--primary-text: 35 85% 30%` (dark: the dark primary, unchanged) | 5.4 on white, 4.9 on grey |
| Grey hints and headings (`--muted-foreground`) | `25 20% 45%` | `25 20% 38%` | 5.9 on the page, 5.5 on grey, 5.0 on hover |
| Red (`--destructive`: buttons, red text, the red count) | `15 80% 50%` | `15 80% 42%` | white on it 5.2; as text 5.0 |
| Overstay nights (`bg-solid-red-500`) | Tailwind red-500 | red-600 | white on it 4.8 |
| Orange % on the dashboard and costs (`text-amber-600`, 15 places) | amber-600 | `text-amber-700 dark:text-amber-600` | 5.0 on white |
| The staff calendar's day label ("Absent") | 70% strength | 90% (`dark:opacity-70` keeps dark) | 6+ |

The amber itself is unchanged: a darker amber with white text needed 33-35% lightness (a brown), and the cream text on
the amber cards would still have failed. Dark text on the existing amber passes on its own, so that was the smaller
change.

Not changed: dark mode (its tokens are separate; this branch's dark screenshots against main's, back to back: no
colour changed, only letter-edge anti-aliasing, clocks and live figures), printed documents (their own documents with
inline colours), the guests' QR page (it uses its own colours: both looks pixel-identical to main).

Contrast check after the change, every page, 6 sign-ins, both sizes:

| | Light, main | Light, this branch | Dark, this branch |
| --- | --- | --- | --- |
| Screens with a failure | 498 | 13 | 5 |
| Places | 3,204 | 13 | 6 |

Left: in light, Orders' refresh icon, which pulses (caught at its faintest; the countdown beside it says the same), and
the POS's empty-cart drawing (decoration). One icon "on its own colour" in both themes was the hidden close button of a
toast: contrast.mjs now skips fully faded elements. In dark, the red toast's text (4.03:1, "Too many requests", shown
because two checks ran at once against the demo API): a dark item for later, as this branch leaves dark alone.

The five screens with the most failures before (light, 1366x768, the admin):

**Inventory**

| Before | After |
| --- | --- |
| ![Inventory, before](ui-shots/light-contrast/inventory-before.png) | ![Inventory, after](ui-shots/light-contrast/inventory-after.png) |

**Order log**

| Before | After |
| --- | --- |
| ![Order log, before](ui-shots/light-contrast/order-log-before.png) | ![Order log, after](ui-shots/light-contrast/order-log-after.png) |

**Hotel > Bookings (calendar)**

| Before | After |
| --- | --- |
| ![Hotel > Bookings (calendar), before](ui-shots/light-contrast/hotel-tab-bookings-before.png) | ![Hotel > Bookings (calendar), after](ui-shots/light-contrast/hotel-tab-bookings-after.png) |

**Ledgers**

| Before | After |
| --- | --- |
| ![Ledgers, before](ui-shots/light-contrast/ledgers-before.png) | ![Ledgers, after](ui-shots/light-contrast/ledgers-after.png) |

**Hotel > Guests**

| Before | After |
| --- | --- |
| ![Hotel > Guests, before](ui-shots/light-contrast/hotel-tab-guests-before.png) | ![Hotel > Guests, after](ui-shots/light-contrast/hotel-tab-guests-after.png) |

Light unchanged: the 504 light screenshots of this branch against main, pixel by pixel below the top bar: 413
identical. The other 91 were all explained:
- the commit id in the footer (login, settings);
- the QR codes on Tables, which hold the page's address (the two builds ran on different ports);
- the clock and live figures (owner, orders, dashboard, accounts conversion);
- the new Theme control's edge at the top of the phone screen;
- the rest were taken again one sign-in at a time, main then branch, and differ only in anti-aliasing at letter edges
  (no surface, border or text colour changed), the same noise main shows against itself between its two runs.

No flash of the wrong theme, measured on a throttled load (a new tab, 400 ms latency, about 50 KB/s, CPU 6x slower,
cache off; every painted frame recorded with its brightness): with Dark chosen the dark class is set at the first frame
and the first frame the app paints (6.7 s on this link) is dark (brightness 0.09; Light 0.98). The only white frame is
the empty tab before the server answers, which the browser draws: with the device on dark that frame is dark too.
Automatic follows the device both ways. The guests' QR page (both looks, device light or dark, staff's choice Dark)
always shows Light and leaves the staff's choice untouched.

The theme in the checks: `UI_THEME=dark` (page audit and popup check, section 2 above).

### Dark fixes (branch ui-dark-fixes)
After ui-light-contrast was merged, the checks again on its build (every page, 6 sign-ins, both sizes):
popups light 448 and dark 446 checked, 0 failing fit, 0 with low contrast in either theme (the 2 missing in dark are
Cash drawer's "Close day" popup for the supervisor: on the new day the drawer had no open session, and light then
found 446 too). Contrast: light 12 screens, 12 places; dark 4 screens, 4 places.

Fixed, dark only (light pixel-identical: the built CSS gains only `.dark` rules and the red-950 token they use, and the
POS, orders and dashboard light screenshots against main differ only in the pulsing icon and live server timings):

| What | Before (dark) | After (dark) |
| --- | --- | --- |
| Red pop-up's message (`ToastDescription`, 90% strength) | 4.03:1 | `dark:opacity-100`: 4.61:1 |
| Red pop-up's close icon on hover or focus (`text-red-300`, `hover:text-red-50`: dark reds in dark) | dark red on red | `dark:...text-red-950`, hover white |
| POS empty-cart drawing (`opacity-20`) | 1.45:1 | `dark:opacity-60`: 3.34:1 |

The red pop-up is measured on its own (it shows only when the API answers 429): a test browser answers the Suppliers >
Without a bill load with 429, and contrast.mjs runs on the pop-up, at rest and with the close icon hovered. Main: 4.03;
this branch: nothing under the limit.

Contrast check after the fixes: dark 0 screens, 0 places; light 12 screens, 12 places, unchanged (Orders' pulsing
refresh icon caught at its faintest, and the empty-cart drawing, a decoration, left as it is in light).

## 7. The guests' QR page audit (branch qr-readability)

Guests said the QR pages (the menu and ordering, Loyalty, Events) were hard to read. The new look was dark espresso
with a 12 px small print, 9 px on the welcome popup, a thin serif for names and prices, and amber text that fell to
about 2.3:1 on a phone in sunlight. It is now light (as guests always get), with one main thing per screen.

### How it is measured
`artifacts/lhc-cafe/tests/ui/guest-audit.mjs` (not in any normal test run). It needs only the web: every
/api/public/* call is answered from fictional sample data (a table, a menu with photos and Nepali names, a member, an
event), so the same screens are measured every time. For each screen (welcome popup, menu, a category, the order
sheet, my order, loyalty signed out and in, events), each width (360, 390, 430) and both staff themes, it fails on:
- text under 4.5:1 (3:1 for 24 px+) against the worst pixel behind each line, read from a screenshot with the text
  hidden at every scroll step, so a photo, glow or glass panel behind text is caught;
- the same under 3:1 in sunlight (each luminance L becomes 0.5 L + 0.05: half brightness plus glare);
- text under 14 px, body sentences under 16 px; tap targets under 44 x 44 px;
- sideways scroll, layout shift above 0.02, photos below the first screen not lazy, photos without a size;
- the page turning dark for a guest; Devanagari in capitals or letter-spaced.

```
cd artifacts/lhc-cafe
PLAYWRIGHT_CORE=<playwright-core> UI_WEB=http://localhost:5173 UI_SHOTS=<folder> node tests/ui/guest-audit.mjs
# UI_HERO=stress (black and white stripes behind the hero) or missing; UI_LOOK=old; UI_THEMES=light
```
`tests/ui/contrast.mjs` gained `textBoxes()`, which the audit uses (the old `contrast()` is unchanged). The page audit
gained `UI_ALLOW` (a regular expression of writes let through, e.g. `/api/public/session/start$`, so
`UI_ROUTES=order/<table token>` opens a table session on the demo copy).

### Results (2026-12-27, 48 screens: 3 widths x 2 staff themes)
| Check | Before | After |
|---|---|---|
| Text under contrast (worst pixel) | 58 | 0 |
| Under 3:1 in sunlight | 330 | 0 |
| Text under 14 px | 528 | 0 |
| Body text under 16 px | 78 | 0 |
| Tap targets under 44 px | 18 | 0 |
| Sideways scroll, layout shift, lazy, sizes, dark, Devanagari | 0 | 0 |
| Fonts downloaded | 325 kB | 106 kB |

At 390 px (light; the full tables in docs/ui-shots/qr-readability/before-table.md and after-table.md):

| Screen | Smallest text before / after | Lowest contrast before / after | Lowest in sunlight before / after |
|---|---|---|---|
| Welcome popup | 9 / 14 px | 2.49 / 8.91 | 1.40 / 4.16 |
| Menu | 12 / 14 px | 6.25 / 7.45 | 2.42 / 4.13 |
| Category | 12 / 14 px | 5.17 / 6.31 | 2.29 / 3.57 |
| Order sheet | 12 / 14 px | 6.25 / 10.53 | 2.42 / 4.81 |
| Loyalty | 12 / 14 px | 6.25 / 7.45 | 2.42 / 4.13 |
| Events | 12 / 14 px | 5.17 / 8.91 | 2.29 / 4.16 |

With the stress hero (black and white stripes) and with the hero missing: 0 on every check. Shots:
docs/ui-shots/qr-readability/ (before-/after- menu, loyalty, events, welcome at 390). The page audit (order page,
events, loyalty; 360, 390, 430; light and dark) and the popup check on the demo copy: 0 everywhere.

### Rules for the guests' page (components/qr/NewQrPage.tsx)
- Type in rem: 14 / 16 / 20 / 24 / 32 / 40; body 16, secondary 14, line height 1.5; no text under 14 px.
- Spacing on an 8 pt grid (--s-1 0.5rem ... --s-8); taps 44 px (--tap), steppers 48 px.
- Text sits on solid panels (the espresso band, white cards, the hero's solid panel under a scrim). Glow, the glass
  panel and the lattice are decoration only, behind no text.
- Brass (#B87A2E) is decoration only; brass as text is --brass-ink #7A4A14.
- The hero is public/qr/hero-800.webp and hero-1600.webp (19 kB and 45 kB, drawn by scripts/make-qr-hero.mjs;
  `node scripts/make-qr-hero.mjs <photo.jpg>` makes them from a real photo). Images below the first screen are lazy.
- Fonts load with display=optional, so a late font never moves the text (on a slow first visit the system font
  shows instead).

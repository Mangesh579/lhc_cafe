# The accountant's answers (2026-12-22)

The owner's accountant answered the open accounting questions with "follow the recommendation, aligned with the
government". These are working decisions, **not legal advice**, and each stays to be confirmed with the accountant or
IRD when the first return or audit tests it. Where the app decides a point, the decision is a setting the admin can change
(Settings > Accountant's choices, migration 074) instead of a number in the code; see "Settings" at the end.

| # | Question | Decision | What the app does |
|---|---|---|---|
| 1 | What are accounts 2380 and 2390? | Liabilities: 2380 Due to owner, 2390 Due to Sulimha Durbar. | Already liabilities under 2000 (migration 069). Their names keep "(to confirm with the accountant)" until **the owner** confirms; renaming is one Chart of accounts edit, no build. |
| 2 | Does a PAN-only supplier bill give an input VAT credit? | No. | Already so: only a VAT bill dated on or after the VAT switch-on date claims input VAT (lib/taxes.ts vatActiveOn, frozen per document as input_vat_claimed); a PAN bill never does. Sulimha's PAN bills are exempt or not claimable lines. |
| 3 | VAT that cannot be claimed? | Added to the cost of the purchase. | Already so for LHC: a bill that does not claim keeps its VAT in the stock cost (cost per unit = the line total with VAT; posting Dr 1400/1410 the line total), an expense keeps it in the expense. **One difference:** Sulimha's purchase book keeps a "VAT not claimable" line in the bill total only (no IRD column) and posts nothing yet; when Sulimha's books post (from 1 Magh 2083), that VAT must go to the cost or expense of the line, not to input VAT. The setting has one working value, "the cost of the purchase"; sending it to an expense account instead would change 10 places (purchase posting, stock cost at entry, debit notes, price history, expenses, the drill-down) and needs its own build. |
| 4 | IRD sales book columns | Follow IRD's template headings: Total includes VAT, the taxable column excludes it. Unverified. | Already so: the sales upload file (lib/reports/irdUpload.ts) writes Total = taxable + non-taxable + VAT, then the non-taxable, taxable and VAT columns, on the template sheet "Nepali SB". The DRAFT line (row 3 and the file name; irdTemplates.ts UPLOAD_DRAFT) stays **until IRD's portal accepts a first file**. |
| 5 | When is the VAT return due? | The 25th of the next Nepali month. | Shown on Accounts > VAT return (LHC) and now on Hotel > Accounts > VAT return (Sulimha): Mangsir 2083 is due by 25 Poush 2083 = 9 January 2027. The day and how many months after are settings; a filed month keeps the rule in force on the day it was filed. A reminder only: the app files nothing with IRD. |
| 6 | Are Sulimha's paper invoices acceptable? | Yes, when they are numbered and in the monthly sales book. | Already so: each paper invoice and credit note is typed with its number (unique per kind) in Hotel > Accounts > Paper invoices and is in Sulimha's Sales Book and the sales upload file of its month (Build 17 part 3). |
| 7 | How long are records kept? | VAT records 6 years; income-tax records 5 years; keep the longer of the two (6 years). | The software deletes no business record (no DELETE of invoices, bills, journals; insert-only history and logs). The nightly backups copy to Google Drive and never delete there; the server keeps its last 28 dumps. So 6 years is met by keeping everything. The two numbers are settings, shown on the Settings card; nothing deletes by them. |
| 8 | Old bills recorded only (Build 19) | First: do not change the ledger, report and propose. Then (owner, 2026-12-22): **build the proposed fix** as a setting. | A bill recorded only debits 5150 Stock adjustment instead of 1400/1410 (the setting "recorded_only_account", default 5150); its debit notes credit 5150. See "Answer 8" below. |
| 9 | Cash voucher single cash payment limit | Rs 25,000 stays. | A warning, never a block (Build 13 A2). Now a setting read on the voucher's own day (it was payables_settings.cv_cost_limit; 074 copies the value in force). Cash vouchers > limits still changes it. |

## Answer 8: stock counts and an old bill recorded only

How a stock count posts today: an approved count sets the ingredient's stock to what was counted and writes one Stock Log
row of kind "adjustment" for the difference, valued at the cost per unit at that moment (routes/stockCounts.ts). Posting
the day turns that row into a stock adjustment entry (lib/postingRules.ts stockAdjustmentEntry, voucher SA):

- counted more than the app had: Dr 1400/1410 Inventory (the department), Cr 5150 Stock adjustment;
- counted less: Dr 5150, Cr 1400/1410.

How an old bill recorded only posts (Build 19, "exactly as now"): Dr 1400/1410 the line totals, Cr 2100 (or cash or bank),
with no change to the app's stock.

**Yes, goods can be counted twice.** The case Build 19 was made for: goods came in, the bill was not entered, a stock
count found them (Dr 1400 / Cr 5150 at the old cost), and later the old bill is recorded only (Dr 1400 / Cr 2100 at the
bill's price). The app's stock quantity is right, but account 1400/1410 now holds the same goods twice, and 5150 shows a
gain that is not real, so the profit is too high by the count's value. Consumption credits 1400 by what is used, so the
extra never washes out by itself. (When the count happened before the goods came, or the bill adds to stock, nothing is
counted twice.)

**The fix (proposed, then approved by the owner 2026-12-22 and built on this branch):** a bill recorded only debits **5150 Stock
adjustment** instead of 1400/1410 (Cr 2100, cash or bank as now; input VAT unchanged). The count already put the goods
into 1400 against a 5150 gain; the bill then takes that gain back out against what is owed. 1400 holds the goods once,
5150 is left with only the real difference between the count's cost and the bill's price, and the payable, VAT and
registers are unchanged. No new account; the entry's narration would say "old bill, recorded only (stock was counted)".

The alternative is a clearing account (for example 1490 "Goods counted, bill to come") that a count's gain posts to when
the counter says a bill is still to come, cleared by the bill. It is more exact but needs the counter to know at count
time and a new account; the 5150 route needs neither. Either way it changes the purchase posting of recorded-only bills,
so it waited for a yes. **Built:** lib/postingRules.ts (purchaseBillEntry, debitNoteEntry) with lib/glPosting.ts choosing the
account by the setting recorded_only_account, **as in force on the day the bill was entered** (not its date: such a bill
is always backdated, and a day posted and locked posts the same way when looked at again). "inventory" keeps the old
posting. Days already posted keep their entries. A debit note on such a bill credits the same account, so a return takes
out only what the bill put in. Tests: accountingChoices.test.ts (a count gain then the bill: 1400 holds the goods once,
5150 nets to nothing) and build19StockApproval.test.ts (the real routes, the choice by entry day).

## The answers of 2026-12-24: correcting purchase bills (branch bill-corrections, migration 076)

The accountant answered two more questions on 2026-12-24 (the owner's brief of 2026-12-25). Working decisions, not legal
advice, as above.

| # | Question | Decision | What the app does |
|---|---|---|---|
| (a) | May a saved purchase bill be corrected in the books? | Yes, with a history and a reason, until its VAT period is filed. | Suppliers > Purchase bills > the bill > Correct bill (the page action "Correct purchase bills", the admin by default): items, quantities, prices, supplier and date, with a required reason. Stock, cost per unit, price history, the expense rows and the bill change in one transaction; the ledger follows when the day is posted (a posted day's entry is reversed and the corrected one posted on the posting day, as for any document changed after posting). The owner's reading (2026-12-25): allowed while the bill's day is not locked and its VAT month is not filed (a closed month is locked, and a return is filed only for a closed month); once locked or filed the screen offers a debit note or Add missing items dated today instead. The bill as it was, the bill as it became, who, when and why are kept in purchase_bill_corrections (insert-only, row history, TRUNCATE refused) and shown on the bill. Cash vouchers are corrected the same way (no VAT). |
| (b) | Items were missed on a bill after its VAT return was filed? | The extra VAT is claimed in the next month's return. | The bill > Add missing items: the items are added to the same supplier bill number as their own row, linked to the bill, with the supplier's paper total (which must equal what is entered with them). While the bill's day is open and its VAT month not filed they are dated the bill's day; otherwise they are dated the day they are added, the screen says so ("its VAT goes to the return for <month>"), and their VAT is in that month's purchase book. A filed return's VAT never changes. Adding to stock without "Approve purchase-bill requests" for the department sends them for approval (Build 19); the duplicate-bill check still refuses a second bill with the same PAN and number. |

## Settings (Settings > Accountant's choices; migration 074)

The admin changes them; the accountant sees them; others do not. Every change is a new row in accounting_choices from
today (Nepal day): no row is ever changed, so a day already locked, or a VAT month already filed, keeps the value it had,
and the history is on the card. Changes are written to the audit log and the activity log.

| Setting | Default (the answer) | Used by |
|---|---|---|
| Keep VAT records for (years) | 6 | shown; nothing deletes |
| Keep income-tax records for (years) | 5 | shown; nothing deletes |
| Single cash payment limit on a cash voucher (Rs) | 25,000 (the value in force before 074) | cash voucher warnings, by the voucher's day; the monthly list's "same seller, same day" flag |
| VAT return due on day | 25 | LHC's and Sulimha's VAT return (the due line); a day past the month's end is its last day |
| VAT return due how many BS months after | 1 | the same |
| VAT that cannot be claimed goes to | the cost of the purchase (only value) | shown; the posting already does this |
| An old bill recorded only (stock already counted) is debited to | 5150 Stock adjustment (or "Inventory 1400 / 1410, as before") | the ledger posting of recorded-only bills and their debit notes, by the day the bill was entered |

## discount-design: the answers of 2026-12-27 (item discounts)

The accountant answered yes to (a) and (b) on 2026-12-27 (the owner's brief, branch discount-design), and Q6 and Q7 the
same day, both "as recommended". Working decisions, not legal advice, as above. Built on branch item-discounts
(docs/design/item-discounts.md, migration 079_item_discounts.sql).

| # | Question | Decision | What the app will do (design) |
|---|---|---|---|
| (a) | May the invoice show a discount on one item's line, with VAT charged on the discounted amount? | Yes. | Each tax invoice line shows gross, discount and net; VAT is charged once per invoice on the total of the nets (the taxable amount), as step 5e. |
| (b) | With a bill discount as well, which comes first? | Item discounts first, then the bill discount on the rest. | The bill discount is worked out on the total after item discounts and shared over the lines in proportion to each line's value after its item discount, with largest-remainder rounding so the lines add up to the total to the paisa. |
| Q6 | How many 4950 Discounts allowed lines per invoice? | One line per invoice (food and beverage discounts together), as today. | The sale's journal entry is unchanged: 4000/4010 credited with the lines' gross, 4950 debited with the whole discount. The lines' discounts are kept (order_items), so a split by food and beverage can be added later without a migration. |
| Q7 | What does each tax invoice line show? | One discount figure per line, and the bill discount total in the footer. | Each line shows its gross, one discount (its item discount plus its share of the bill discount) and its net; the footer shows Item discounts and Bill discount, then the taxable amount and VAT once on it. |

## New questions and answers: the Accountant questions board (2026-12-29)

The open questions are kept in the app from migration 081: **Accountant questions** (group Money), with their code, the
wording in English and Nepali, the day the answer is needed, the status and the answer. The admin prints the next sheet
there. The answers above were given before the board and are not on it.

To bring this document up to date: Accountant questions > **Download everything (Excel)**, then copy each row whose Status
is Answered here (Code, Question, Answer, Answered on, Answer entered by) with what the app does because of it. The Excel
is the board's own record; this document stays the place that says how the app follows an answer. An answer typed on the
board changes no setting and posts nothing.

The Nepali wording was written by Claude and has not been read by a native reader.

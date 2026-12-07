# Rehearsal 1C: card and QR refunds, payroll extras, a VAT credit carried forward, iCal emails, Excel in English (India)

**What this was run on:**
- **Database:** `reh1c`, a fresh copy of rehearsal 1B's end (VAT on from 17 Dec, Mangsir and Poush closed).
- **Code:** `main` with the 1C fixes (branch `main-1c`).
- **Clock:** the API's clock was set per step, as in 1B.
- **The live server was not touched.**

## Checklist

| Step | Result | Evidence |
|---|---|---|
| D5: the USD line on a hotel invoice | **Done.** "For information: US$" prints only for a booking priced in US dollars. Invoices issued from now on no longer store a rate for a rupee booking, and older invoices that carry one hide the line too | hotelUsdLine.test.ts (red without the change) |
| **Refunds of card and QR bills** | **Partly, with gap G1:**<br>• **Card bill cancelled after its machine settled:** the sale and its VAT are reversed (4010 Dr 400, 2200 Dr 52) into the machine's receivable (1250 Cr 452). The drawer is unaffected. No bank or fee effect is recorded (the card fee of 21.75 stays as charged).<br>• **QR bill credited Rs 226:** recorded as a correction, but **nothing is posted**: no 4900, no VAT share, no money out.<br>• **Split cash + card bill cancelled:** only the cash part is asked about (Rs 300, refunded from the drawer: drawer −300, 1100 −300, equal); the card part reverses into 1260.<br>• **Void rules:** a refund cannot be voided on its own; a cancelled bill cannot be cancelled again | independent1c_results.txt R1 to R4 |
| **Payroll: advance, fine, overtime** | **Pass.**<br>• **Advance:** 5,000 from the drawer (AD), 2,000 recovered on the Magh payslip; 1350 = 3,000 still owed.<br>• **Overtime:** 6 hours × 200 = 1,200 in Ramesh's gross (33,200), with TDS 332.<br>• **Fine:** admin only, with a reason; 300 goes to 4200.<br>• **Totals:** net 91,968 = 2300; gross by department to 6000 (58,200) and 6010 (37,000); gratuity 7,413.70 | P1, P2 |
| **A VAT credit carried forward** | **Pass after blocker B3.**<br>• **Magh:** output 143, input 13,000; filed at Rs 0 with 12,857 carried.<br>• **Falgun:** nil, 12,857 brought in and carried.<br>• **Chaitra:** output 15,600 − 12,857 = 2,743 paid.<br>• **After posting:** 2200 = 0 and 1450 = 0 | V1, V2 |
| **iCal email captures** | **Pass.** Three double-booking emails and one dead-feed email ("Vrbo's calendar for room 202 has not been read for 3 hours"), each to the owner and supervisor, none containing a feed's secret link. Captured from the iCal test's mail hook: on a real run the feeds must be public addresses, and the SSRF guard refuses local ones | ical_emails_captured.jsonl |
| **Excel under the PC's region setting** | **Pass, with one precision.** Excel itself exported the app's files to PDF:<br>• **English (United States):** 443,645.83.<br>• **Digit grouping alone set to 3;2;0:** still 443,645.83.<br>• **English (India):** **4,43,645.83**, 1,35,600.00, 13,85,000.00.<br>So the accountant's PC must be set to the whole English (India) region. The user's settings were backed up and restored, and the restore was verified.<br>Also found: long labels were cut off by the next column (F10, fixed) | excel_region.txt, renders/ |

## Problems

| # | Class | Problem | State |
|---|---|---|---|
| B3 | **Blocker** (from the day VAT is on) | A paid VAT bill cancelled from Orders stayed in the VAT sales book while the ledger reversed it. The book read Rs 299 against 2200's Rs 143, so **Magh could not close and no VAT return could be filed**. D1's part refunds post a VAT share that the book did not show either. | **Fixed** (lib/reports/vatReturn.ts): a bill cancelled from Orders is nil in its own month and a negative line in a later one; a part refund is a negative line with its VAT share. The cancel's date is now stamped by the app (routes/orders.ts). Test: d1Refunds.test.ts "VAT on" (red without the fix). On the copy, Magh then closed and the three returns filed in order |
| F11 | Fix | The day check "Cash movement for the day (1100)" flagged −300 against 0 on a day with a cash refund. The cancel's reversal is a late item, and the check counted only the day's own entries. | **Fixed** (lib/glPosting.ts): a cancelled bill's late reversal counts with its refund. Test: d1Refunds.test.ts (red without the fix) |
| F10 | Fix | In the Excel files a long label (for example "Equipment and furniture (No depreciation charged …)") was cut off by the next column when printed. | **Fixed** (lib/reportExport.ts): a label longer than its column wraps, and its figures start on its first line. Checked through Excel. Test: exports4c.test.ts |
| G1 | **Decide** | **Card and QR refunds:** how does the money go back to the guest?<br>• Today a cancel credits the machine's receivable after it has settled, so the receivable goes negative. If the bank takes the refund off the next settlement, that settlement's "fee" would absorb it.<br>• A part credit on a card or QR bill posts nothing. | Recommended: ask, like D1, "Refunded on the card machine / by bank transfer (Nabil, HBL)".<br>• **Machine:** the refund stays on the machine's receivable, and the next settlement form shows "refunds to net" so the fee is not inflated.<br>• **Bank:** Dr the receivable / Cr the bank.<br>A credit on such a bill posts 4900 and its VAT share the same way. Needs your choice before it is built |
| D6 | Decide | Months can be closed out of order: Falgun and Chaitra closed while Magh was still open, which forced Magh's VAT return to be dated in Baisakh. | Recommended: a month closes only after the earlier months |

## Not tested
- **Refunds on a real card machine or QR provider:** the bank and fee figures were typed as a settlement would show them.
- **An iCal fetch from a real platform:** the email content was checked through the test's mail hook.
- **Excel on the accountant's own PC:** checked on this PC with Excel 365, region switched for the test only.
- **The live server.**

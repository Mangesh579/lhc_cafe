# Rehearsal 1: GO-LIVE part 3, steps 1 to 9 (run by Claude as the accountant, 2026-12-07)

**What this was run on:**
- **Database:** a local copy of production. It came from the latest production dump available on the dev machine (`prod_at_033`), with migrations 034 to 044 from `main` applied, as on the server.
- **Ledger:** start 2026-11-17 (1 Mangsir 2083), opening as a draft.
- **Logins:** an admin login (`qa_admin`) and one login per role.
- **Code:** branch `main` (1335a56) plus the fixes on `rehearsal1-fixes`. H2b was not used.
- **The live server was not touched.**

**Data:**
- **Real days:** the dump's newest order is from 2026-08-30, and none of its 392 orders is paid. So there are no real days from 17 Nov.
- **Generated days:** 20 café days (17 Nov to 6 Dec) were entered through the real API. The API's clock was set to each day at 09:00 Nepal time. The database's own clock was not shifted, so database-stamped times (audit log, reopen time) show the real date, 2026-12-07.
- **Each day had:**
  - **Sales:** 15 to 22 bills, worth Rs 5,700 to 13,000, paid by cash, QR, both card machines and split, plus a credit sale to a club, NC bills, loyalty rewards, café bills paid on Sulimha's machines, and breakfasts invoiced to Sulimha;
  - **Money and bills:** petty cash, dairy and roaster bills, card settlements the next morning, Sulimha's transfers, the club's receipts with TDS 1.5%, weekly dairy payments and bank deposits;
  - **Expenses:** rent, internet, electricity and a plumber with TDS 15% on a PAN bill;
  - **The drawer:** closed every day; it was Rs 20 short twice and Rs 10 over once.
- **Totals:** 356 bills, Rs 2,20,715.60. VAT was off throughout.

## Checklist

| Step | Result | Evidence |
|---|---|---|
| 1. Opening balances as at 2026-11-16, balanced, 3050 explained, confirmed | **Pass, after blocker B1.** The first attempt used Fill from the app on 7 Dec. It warned that 371 documents from the start were inside the balances, yet confirm accepted it (B1). That was undone on the copy and redone with typed figures: cash 5,000, Nabil 4,52,300, HBL 1,87,650, stock 18,400, equipment 13,85,000, capital 18,00,000. **3050 = Rs 2,48,350 credit:** assets of Rs 20,48,350 less the owner's capital on record of Rs 18,00,000, which is the profit kept before the ledger start, for the accountant to clear to 3200. Posted as OP-2083/84-00002. | Trial balance after the confirm. With the fix, a late fill is refused at confirm, checked on a fresh copy |
| 2. Post every day 17 Nov to 6 Dec, one by one, timed | **Pass.** 20 days, 480 entries. Review plus posting took 0.42 s on the first day and 1.77 s on the twentieth, 21.9 s in all. Problems on each day: petty cash with no bill (ack) and items with no recipe cost (ack, D2). 23 Nov was refused once: the expense category "Electricity and water" had no account (F5). It was mapped to 6200 under Expense categories, then posted | out-step2.json (scratchpad) |
| 3. The scripted day (7 Dec) | **Pass.** Every entry matches the training doc: cash sale 1100/4000 Rs 1,000; breakfast for 2 to Sulimha 1300 (Sulimha)/4020 Rs 1,600; Sulimha's receipt 1200 Rs 1,360 + 1460 Rs 240 / 1300 Rs 1,600; milk on credit 1400/2100 Rs 5,000; PAN-bill expense with TDS 15%: 6700 Rs 10,000 / 1200 Rs 8,500 + 2250 Rs 1,500; drawer short 7050/1100 Rs 50. The other events are right too (below the table) | The 15 entries of 7 Dec, listed in the report to the owner |
| 4. rehearsal.sh check, and each control account against its screen | **Pass.** Trial balance difference 0.00. No unbalanced entry. No 1300/2100 line without a party. 1300 = 2,440 = Receivables (Sulimha 1,600 + Club 840). 2100 = 27,800 = supplier aging. 2250 = 2,250 = TDS payable report (600 + 1,500 + 150). 1460 = 279.60 = the receipts' TDS. 2350 = 0 = Advance fees. 1100 = 7,320 = the drawer counted on 7 Dec | check_results.txt, independent_results.txt |
| 5. VAT off | **Pass.** vat_enabled false, 2200 = 0, no TI- bill, no input VAT claimed. *Note:* three August test bills from before the ledger start carry Rs 13 VAT each (D4); they never post | independent_results.txt (F) |
| 6. Month lock | **Pass.** A cancel on the locked 20 Nov was refused. The accountant's reopen was refused (admin only). The admin's reopen, with a reason, was recorded in Day reopens and in the audit trail ("posted day reopened"). The cancel then worked. Its reversal (JV-00001, Dr 4010 / Cr 1100 Rs 620) landed on the day of the change (8 Dec), and 20 Nov's own entries were unchanged. The day locked again on 12 Dec, and a further change was refused. Found while doing this: D1 (cash) | out-step67.txt |
| 7. Reversal | **Pass.** Voiding RV-00003, dated 4 Dec and already locked, was refused, which is the lock working. RV-00004, dated 7 Dec, posted and not yet locked, was voided: its reversal JV-00002 landed on 9 Dec. The item-wise credit note CN-00001 on a 7 Dec invoice is dated and posted on 8 Dec. **Every posted day from 17 Nov to 7 Dec is unchanged:** the fingerprint (md5 of every line) is identical before and after | fingerprint_before.txt = fingerprint_after.txt |
| 8. Month close of Mangsir (ends 2026-12-15) | **Pass.** It was simulated by setting the API's clock to 2026-12-20, which is after the 3-day lock (a preloaded clock shift, `FAKE_NOW`). Days 8 to 15 Dec, with no trading on the copy, were posted first. No blockers; every month check agrees (1300, 2100, 2350, 1250, 1260, 1270, 1280). Closed. The trial balance balances (Rs 27,07,444.40 on each side), and so does the Balance Sheet (total assets = liabilities + equity = Rs 21,34,026.98). Net profit Rs 55,626.98. A change in the closed month is refused (F4: the message's wording) | out-step8*.json |
| 9. Every report as Excel and PDF, same totals as the screen | **Pass.** 31 exports, each as Excel and PDF (200 OK), including the hotel, school and payroll ones. Every number on a total row of the Excel file appears in the PDF and in the screen's data. The only exceptions are percentages, which the PDF prints as "19.7%", and day totals on the paged screen's later pages, which were checked page by page | out-step9.json, the exports in the scratchpad |

**The rest of step 3:**
- split QR + card: 1270 300 + 1250 220;
- credit sale: 1300 (Club);
- NC: no sale, cost Rs 46.80 to 5200;
- reward item: 4950 Rs 250 discount;
- a service on a VAT bill with TDS 1.5%: 7100 Rs 11,300 (VAT kept in cost) / 1210 Rs 11,150 + 2250 Rs 150, on the amount before VAT;
- petty cash: 5300/1100;
- card settlements, fees 2.75% and 3%.

**Independent checks (straight from the journal and the source tables, not the app's screens):**
- **Day book:** the app's Excel export, converted to CSV, against the SQL CSV from journal_lines. 1,236 voucher-and-account lines on both sides, no difference. Total Rs 27,05,024.40 on both.
- **Trial balance:** 30 accounts, period debit, period credit and closing, no difference.
- **Receivables:** from order_payments (credit) less receipts plus TDS, less credit notes: Sulimha 1,600 and Club 840. Equal to 1300 by customer, the Receivables screen and the customer export.
- **Payables:** from credit bills less payments, less debit notes: Dairy 12,200 and Roaster 15,600. Equal to 2100 by supplier, the aging screen and the supplier export.
- **TDS:** expenses 2,250 = 2250. Receipts' TDS 279.60 = 1460.
- **Net sales:** paid bills Rs 2,20,660.00 = 4000 + 4010 + 4020 − 4950 − 4900.
- **Cash:** the last count, 7,320, = 1100, before step 6. After step 6 they differ (D1).

**Other parts of the request:**
- **The hotel money flow of 044:** OTA collect; the admin's check-out with Rs 1,000 left on account to Himal Treks; a net settlement of 5,100 with 900 deducted; a full settlement of 6,500 with its commission of 975 billed (due 2027-01-15) and then paid from Nabil; a commission of 750 paid on a third party's card.
  - **Refusals checked:** reception leaving a balance at check-out; a check-out with a balance but no payer; a net settlement entered at the gross amount; an over-settlement; reception paying a commission; a third party's card with no reference. Each was refused.
  - **Exports:** the three hotel exports downloaded.
  - **LHC:** none of it posted to LHC's ledger.
  - **Not done:** room 302 was refused because it has a real guest from production who is overstaying, which is correct. That booking was redone in room 402.
- **BS dates against Hamro Patro:** Hamro Patro's calendar pages for Mangsir, Poush and Magh 2083 were checked on 2026-12-07.
  - 1 Mangsir = 17 Nov, 4 Mangsir = 20 Nov, 18 Mangsir = 4 Dec, 21 Mangsir = 7 Dec.
  - Mangsir has 29 days and ends on 15 Dec, the same range the month close used.
  - 1 Poush = 16 Dec, 30 Poush = 14 Jan, 1 Magh = 15 Jan.
  - Receivables (invoice and due dates), the day list and the reports show the same BS dates.
- **Staff, head chef, reception, head barista, supervisor, accountant and admin pages:** every page and tab on each menu was opened (the admin on desktop and phone). The only finding was F1, now fixed; after it there were no page errors and no refused requests.

## Problems

| # | Class | Problem | State |
|---|---|---|---|
| B1 | **Blocker** | **A late fill could be confirmed.** The opening filled from the app after the first sales showed a warning, but the admin's confirm still posted it. Every sale, receipt and bill from the start would then count twice: the 6 Dec drawer, Rs 22,800 of payables, Sulimha's Rs 1,600 and the current stock. A confirmed opening cannot be undone. At go-live this is likely: the opening is confirmed "by Dec 17", after the first day's sales. The warning also counted opening bills dated before the start but typed later, which belong in the opening. | **Fixed on `rehearsal1-fixes`:** confirm refuses lines filled late, while typed lines are accepted, and the warning counts only documents dated on or after the start. Tests: appScan.test.ts. They went red without each fix: the confirm returned 200, and the opening bill raised a warning. gl.test and periodLockStart were themselves late fills; their invoice is now before the start, or their opening is typed. Checked on a fresh copy: the late fill is refused |
| F1 | Fix | The Hotel page asked for payment badges as staff, head chef and head barista, who cannot see them: a refused request (403) on every visit, in the server log. Already on the live server since 044. | **Fixed** (the page asks only when the role can see one of the three areas). Rescanned: clean |
| F2 | Fix | GO-LIVE part 3 said "the day re-posts" (step 6) and asked to void a receipt on any posted day (step 7). The app reverses on the day of the change, and a locked day refuses until it is reopened. Fill from the app was not warned against in step 1. | **Fixed** (GO-LIVE steps 1, 6, 7; golive/opening-balances.md) |
| F3 | Fix | Posting time grows with the ledger: 0.42 s on the first day, 1.77 s on the twentieth, about 70 ms more for each day already posted. That is about 25 s a day after a year. | Open. Not a go-live blocker. To profile: the checks read the whole history for each day |
| F4 | Fix (minor) | In a closed month, a change to a paid bill is refused (correct), but the message says "ask the admin to reopen the day". It should say the month. | Open |
| F5 | Fix (minor) | The API accepts any expense category text. One that isn't in the list ("Electricity and water"; the screen's list says "Electricity") then blocks posting until it is mapped. The posting message names the fix. | Open. The screen uses the list; only the API or an import can do this |
| D1 | **Decide** | **Cancelling a paid cash bill after a reopen** reverses the cash (1100) on the day of the change, but records no money leaving any drawer. From then on 1100 is Rs 6,700 while the drawer counts 7,320. The month close has no cash check and passed. The next day with a drawer close flags it, but only as an acknowledgeable difference. | The owner decides: should the cancel ask where the refund came from (today's drawer, shown on the drawer), and should a cash difference block posting instead of being acknowledged? |
| D2 | **Decide** | 20 to 41 items a day were sold with no recipe cost, so consumption (5000/5010) is understated. In production, the ingredients have no cost per unit yet. | Enter costs and recipes before Dec 16, or accept short consumption until purchase bills set the costs |
| D3 | Decide | The opening entry is dated the start day, so a trial balance from the start shows it as movement in the period, not in the Opening columns. | The accountant chooses which way to show it |
| D4 | Decide | Three test bills from August 2026 in production carry VAT (Rs 13 each, bill type "vat"; two paid, one cancelled) although VAT was never on. They are before the start and never post, but the August Sales register shows them. | Leave them, or credit-note them |

## Not tested
- **The live server**, the rehearsal script on the server, the restore drills (steps 10 and 11) and Google Drive.
- **Real trading from 17 Nov:** the newest dump on the dev machine ends in August. The days were generated through the API.
- **The database clock:** it was not shifted. Database-stamped times show 2026-12-07, so a reopen made "on 8 Dec" appears in the audit trail of 7 Dec.
- **Not covered by the generated days:** payroll (no Mangsir payroll), school fees, switching VAT on, and emails.
- **The files themselves:**
  - the Excel files were read by a program, not opened in Excel (the lakh commas follow the PC's region setting);
  - the PDFs were checked by their text, not by eye in this run;
  - nothing was printed on paper.
- **Several people at once:** not tested.
- **Hamro Patro:** checked for 9 dates and Mangsir's length, not every day.

# Rehearsal 1B: payroll, school fees, VAT, emails, two users at once, every print (run by Claude, 2026-12-07)

**What this was run on:**
- **Database:** a fresh copy (`reh1b`) of rehearsal 1's production copy with its 20 generated café days (17 Nov to 6 Dec), before any opening.
- **Code:** `main` with the rehearsal 1 follow-ups (branch `main-1b`).
- **Clock:** the API's clock was set to each step's day. The database's own clock was not shifted, so times the database stamps (audit log, Order Log creation times) show 2026-12-07.
- **Email:** all sent to a local stand-in for Resend (`RESEND_BASE_URL`). Nothing left the machine.
- **The live server was not touched.**

## Checklist

| Step | Result | Evidence |
|---|---|---|
| Opening and days 17 Nov to 6 Dec | **Pass.** Typed opening (as rehearsal 1), confirmed; 20 days posted, no reconciliation difference | driver_log.txt |
| **Payroll, Mangsir** (draft, approve, post, SSF and TDS lines) | **Pass.** Three employees (service 22,000 + dearness 3,000; kitchen 32,000; school trainer 35,000 + transport 2,000 not taxable). The draft is made by the accountant. Approval is refused until every rule and slab is confirmed, the accountant cannot approve, and the admin approves. The run posts on 29 Mangsir (15 Dec, PY): 6000 = 57,000, 6010 = 37,000, 6060 gratuity = 7,413.70 (8.33% of basic), 2250 TDS = 920 (1% of taxable pay), 2300 = 93,080 net. Salaries paid by PV from Nabil. SSF: no member, as LHC is not registered, so the SSF report is empty and gratuity is provided instead. Poush run approved and posted the same way | independent1b_results.txt P1, P2 |
| **School fees** (admission, instalments, receipt with TDS, credit note, refund) | **Pass.** Course Barista Basic 30,000 + exam 2,000. Nisha is admitted with two instalments (16,000 each). Bikash is billed to a sponsor, who pays by bank with TDS 1.5% (29,550 + 450). Nisha pays 16,000 cash, then withdraws after 3 of 15 days: the credit note FC-00001 is 26,000 (30,000 × 12/15 + the exam not given), and 10,000 is refunded (RF-00001). 2350 = billed 62,000 − credited 26,000 − earned 36,000 = 0; each fee customer's 1300 = their documents | independent1b_results.txt S1, S2 |
| **VAT switched on** (start date, TI- bills, VAT return, abbreviated limit) | **Pass.** Start date 17 Dec, with the rate confirmed by the accountant; switching on is refused until "SWITCH ON VAT" is typed exactly. Bills on 17 Dec, VAT 13% added once per bill:<br>• no buyer, Rs 452: **abbreviated**;<br>• named buyer with PAN: **full**;<br>• Rs 10,170, over the 10,000 limit: **full**;<br>• credit sale to a club: **full**.<br>TI-00001 to 00005 have no gap. The credit note returns its VAT (26). The VAT purchase bill claims 676. Poush is closed, and the VAT return is filed and paid (TX-00001: output 1,352, input 676, paid 676), after which 2200 (Poush) and 1450 are 0 | independent1b_results.txt V1 to V4; renders sheets 11, 14 |
| TDS deposits | **Pass.** Mangsir and Poush deposited; 2250 = withheld (600 + 1,840) − deposited (2,440) = 0 | T1 |
| **Email sends** (captured) | **Pass.** Captured: the daily summary to the owner ("LHC daily summary · 6 Magh 2083 · Rs. 226.00"); the low-stock alert (17 items); a loyalty sign-in code to the member. A wrong cron secret is refused (403) | emails_captured.jsonl |
| **Two users at once** | Double-click on Pay: correct (one payment, one TI). **The rest failed:** two KOTs on one open bill at the same moment lost an amount (B2); two first orders made two bills (F6); posting the same day twice gave a 500 (F7). All three are fixed and proven on PostgreSQL | concurrency.txt |
| **Every PDF to PNG, looked at** | **Pass after F8.** 32 report PDFs and the 4 hotel PDFs (invoice, credit note, receipt, statement) were looked at, along with 8 browser prints: petty-cash voucher, credit note, supplier payment voucher, admission slip, fee credit note, refund voucher, guest bill, and the three VAT bills (abbreviated, full with buyer, full over the limit). Headers, PAN, numbers, totals, words and signature lines are all present. One fault, F8: document numbers split across two lines in narrow columns. Fixed and checked again | renders/ |
| LHC unchanged (D3 and the follow-ups) | **Pass.** The 23 LHC views on the rehearsal-1 copy, old `main` against `main-1b`, at the same clock: 21 are identical byte for byte, and the audit trail is identical apart from the runs' own logins. In the period trial balance only the opening and period columns moved (the opening entry); closings are unchanged | lhc_unchanged.txt |
| Whole-app page scan (admin, accountant, supervisor, staff, reception) | **Pass.** No page error, console error or refused request | — |

## Problems

| # | Class | Problem | State |
|---|---|---|---|
| B2 | **Blocker** | **KOTs on one table at the same moment.** Each new KOT raised the bill's total from a figure read a moment earlier. When two staff (or a waiter and a QR order) added to the same open bill together, one amount was lost: five pairs of KOTs left a bill at Rs 800 with Rs 1,200 of items, so the guest would pay Rs 400 too little. KOT numbers also repeated. | **Fixed** (routes/orders.ts and routes/public.ts): a table's KOTs go one at a time (a lock on the table, the open bill locked against a payment), the total is raised in SQL, and the items are written in the same transaction. Proven on PostgreSQL: the bill totals 1,200, equal to its items, with KOTs 1 to 11. The PGlite test keeps the behaviour, though PGlite cannot show the race |
| F6 | Fix | Two first orders on a free table at the same moment made two bills. | **Fixed** by the same lock: one bill, the second merged |
| F7 | Fix | Posting the same day twice at once: the second answered 500 "Something went wrong" (nothing was posted twice). | **Fixed:** 409, "was posted a moment ago by someone else. Refresh the list." |
| F8 | Fix | PDF registers split a document number over two lines in a narrow column (SD-RC-2083/84-0000 / 1, ER-VAT-60 / 1). | **Fixed** (lib/reportExport.ts): a one-word number never wraps; checked visually, and the tables stay within the page |
| F9 | Fix | Found while building D1: the Orders page never checked the cancel's answer, so a refused cancel said "Order cancelled". | **Fixed** with D1 (the page now shows the error, or asks where the refund came from) |
| D5 | Decide | The hotel invoice of a guest quoted in rupees still prints "For information: US$ 40.25 at NRB's selling rate". The spec says USD is information for guests quoted in USD. | The owner decides: show it for USD guests only, or for everyone |
| — | Minor | The Order Log shows Print on unpaid bills; pressing it is refused with a clear message ("Only a paid bill can be reprinted"). | Open (cosmetic) |

## Not tested
- **The live server**, Vercel, and real email delivery: Resend was replaced by a local stand-in.
- **Payroll extras:** advances, fines, overtime, the festival allowance and SSF members (LHC is not registered).
- **VAT edge cases:** a VAT credit carried forward, or changing the abbreviated-invoice limit; the limit was 10,000 throughout.
- **D1 for non-cash bills:** a cancelled card or QR bill keeps the earlier behaviour; only the cash part asks where the refund came from.
- **iCal alert emails:** they need live feeds.
- **Concurrency in the automated tests:** PGlite has one connection; the races were tested on PostgreSQL by hand.
- **Excel opened in Excel, and paper or thermal printing.** The browser prints were rendered from their HTML, not printed.
- **Database-stamped times:** these show 7 Dec, because only the app's clock moved.

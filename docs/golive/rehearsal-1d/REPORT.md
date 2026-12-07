# Rehearsal 1D: main + hotel-h2b on a fresh copy of production

For the owner. Run 2026-12-07 by Claude, on local copies only. Nothing was run on the server.

## Answer first

**LHC's books are not affected.** The same LHC steps (rehearsals 1, 1B and 1C, then the LHC side of Sulimha's week) were
run on two fresh copies of production, one with main alone and one with main + hotel-h2b. All 81 LHC views were read
at the same clock and compared. After removing database ids, entry numbers and timestamps (the two copies ran side by
side, so the same entries got different ids and numbers), 80 views are identical. The 81st, the Audit trail, has three
extra rows on H2b, none with an amount:
- two "access bundle changed" rows written by migration 045 (Hotel front desk: hotel_platform view; Hotel manager: edit);
- one "sulimha chart approved" row (the accountant approving Sulimha's chart).

The only other difference: LHC's lists of accounts, journals, month history and opening lines carry a new `book` field,
always "lhc", and opening lines an empty `channelId`.

## How it was run

- **Copies:** `prod_at_033` (the newest production dump on this machine; its last order is from August), plus 034 to 044
  as on the server. Copy A had main-1d's migration 049 added; copy B had 045, 046, 047, 048, 049. Both had LHC's ledger
  start at 17 Nov, as in rehearsals 1 to 1C. The same QA logins were added to both.
- **Builds:** main-1d (`fb58bd8`) on copy A; hotel-h2b (`73f49d9`, which contains main-1d) on copy B.
- **Steps:** the drivers of rehearsals 1, 1B and 1C, with the same random choices (seeded), then Sulimha's week. Each
  driver step logs ok/FAIL; the two logs have the same results line by line.
- **Changes since 1C, on purpose:** G1 asks how a card or QR refund went back, so 1C's refunds now answer it. D6 closes
  months only in order, so 1C's months now close Magh, Falgun, Chaitra in that order (1C had closed Falgun first).

## Results

| Area | Result | Evidence |
|---|---|---|
| LHC flows of 1 (20 café days), 1B (opening, school fees, payroll, VAT on, emails, races) and 1C (card and QR refunds, payroll with advance, overtime and fine, VAT credit carried forward) | Same on both copies | chain logs; `out-1b-*.log`, `out-1c-*.log` |
| G1 card and QR refunds (bank, machine, split cash + card) | Each asks, posts and nets as designed | independent SQL L1, L2 |
| D6 month order | Falgun refused while Magh was open; then Magh, Falgun, Chaitra closed in order | `out-1c-reh1d.log` |
| VAT credit carried forward | Magh credit 12,777.50 used by Falgun (payable 2,822.50) | `out-1c-reh1d.log` |
| Sulimha's opening | Filled from LHC's ledger (S2400 1,600, S2410 2,300), typed lines, confirmed after LHC had posted 14 Jan | `out-sul-reh1d.log` |
| Sulimha's days 15 Jan to 15 May | 121 days posted, each after LHC's same day | `out-sul-reh1d.log` |
| Sulimha's week | NPR, USD and OTA bookings, deposits on two devices, a payment voided by the admin (the accountant refused), invoices, a credit note, Airbnb paying net in US dollars, an agency paying in full, Booking.com's commission paid in US dollars on a third party's card, two device settlements (one with café takings and a G1 machine credit), a cash count, Sulimha paying LHC's breakfasts (from S1200, the account asked for) and transferring café card money (from S1210) | `out-sul-reh1d.log` |
| Accrual | 4 nights x 4,000 accrued on 31 Baisakh, reversed on 1 Jestha | independent SQL S6 |
| Mirror entries | Every LHC entry on Sulimha's balance since 15 Jan mirrored exactly once (orders, the receipt, the settlement, the G1 refund) | independent SQL S2 |
| S2400 + S2410 = LHC's receivable from Sulimha | 4,704 = 4,704 | independent SQL S1 |
| Sulimha's cash, devices, revenue, credit notes, commission, exchange difference, breakfast cost | Each equals its documents | independent SQL S3 to S5 |
| Both books balance; no line in the other book's accounts; nothing before Sulimha's start | Yes | independent SQL A1 |
| Numbers SD-ST, SD-CP, SD-DS | Gap-free | independent SQL S7 |
| Reports | Sulimha's TB, P&L and BS in Excel and PDF, Sulimha's header and PAN, balanced | `pdf/*.png` |
| New PDFs rendered and read | Settlement vouchers (NPR, USD net), commission voucher (USD, third party), device vouchers (with the café part), guest statements, TB, P&L, BS | `pdf/*.png` |
| LHC-unchanged comparison | 80 of 81 views identical; the Audit trail as above | `lhc-compare.txt` |
| Server plan | Pre-flight, 045 to 049 in order, all five again (idempotent), post-checks, backup and restore-and-swap: all run on a fresh copy | `server-plan-dry-run.txt` |
| Old code on the new schema | Main's build on the migrated copy shows 21 Sulimha accounts in LHC's Trial Balance and 54 in LHC's chart | `oldcode.txt` |

## Findings

| # | Kind | What | Decision or fix |
|---|---|---|---|
| R1 | Not a blocker (the guard worked) | 1B's driver left the 20 Jan drawer open with a Rs 226 cash bill in it; the next day opened from the last count. D1's month-end cash check stopped Magh, Falgun and Chaitra until the admin closed each with the reason | None in code: this is the check doing its job. Worth a line in the supervisors' training: close yesterday's drawer before opening today's |
| R2 | Finding, Sulimha only | A hotel payment voided **before its day is posted** is still posted on its day and reversed the next day; the day's cash check then shows the difference (here 9,999 on 11 May). LHC's rule leaves out a document voided before posting | For you: align Sulimha with LHC's rule (a small change in Sulimha's posting) or keep it. Balances are right from the next day on |
| R3 | Finding, small | LHC's Audit trail lists the whole app's audit log (it already lists every user's logins on main), so Sulimha's chart actions appear there, with no amount | For you: keep (one audit log for the app) or filter Sulimha's book actions out of LHC's Audit trail |
| R4 | Cosmetic | The guest statement's column says "Amount (Rs.)" while a USD booking's nights show US$ | Fix later (H2a's statement) |

No blocker was found. LHC's books are untouched.

## Not tested

- Real trading after August: the newest dump on this machine ends in August; every day after it was generated through the API.
- The server's own PostgreSQL version and timezone; the plan's commands were run on PostgreSQL 18 here.
- Vercel: the web build was checked locally (typecheck, build, the page scan), not deployed.
- Sulimha's month close: not built yet, so D6 does not apply to Sulimha's book.

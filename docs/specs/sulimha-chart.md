# Sulimha Durbar: chart of accounts and posting map (for the accountant's approval)

Prepared 2026-12-07 for Hotel H2b slice 2 (migration 047; docs/specs/step10-hotel.md sections 5.2, 6.1 and 6.4).
Sulimha's books start on **1 Magh 2083 (2027-01-15)**, with opening balances as at **2027-01-14**.
Nothing is posted until the accountant approves this chart in the app.
Sulimha's accounts are in their own book and are never added to LHC's figures.

Codes start with **S**. Groups are headings: they total their accounts and are not posted to.

## 1. The chart

| Code | Account | Type | Normal side | Group | Notes |
|---|---|---|---|---|---|
| **S1000** | **Assets** | asset | debit | — | heading |
| S1050 | Cash and bank | asset | debit | S1000 | group |
| S1100 | Cash - front desk | asset | debit | S1050 | Sulimha's own cash box, never LHC's drawer |
| S1200 | Bank - Sulimha Nabil | asset | debit | S1050 | |
| S1210 | Bank - Sulimha HBL | asset | debit | S1050 | |
| S1240 | Card and QR receivables | asset | debit | S1000 | group |
| S1250 | Card receivable - Sulimha Nabil POS | asset | debit | S1240 | until the device settles to the bank |
| S1260 | Card receivable - Sulimha HBL POS | asset | debit | S1240 | |
| S1270 | QR receivable - Sulimha Nabil QR | asset | debit | S1240 | |
| S1275 | QR receivable - Sulimha HBL QR | asset | debit | S1240 | |
| S1290 | Receivables | asset | debit | S1000 | group |
| S1300 | Guests receivable | asset | debit | S1290 | sub-ledger: guest (customer) |
| S1310 | OTA and agency receivable | asset | debit | S1290 | sub-ledger: OTA / agency (channel) |
| S1320 | Accrued room revenue (nights slept, not invoiced) | asset | debit | S1290 | month-end accrual, reversed on the 1st (A2) |
| S1440 | Taxes recoverable | asset | debit | S1000 | group |
| S1450 | Input VAT | asset | debit | S1440 | unused until Sulimha's VAT registration |
| S1590 | Fixed assets | asset | debit | S1000 | group |
| S1600 | Fixed assets | asset | debit | S1590 | sub-accounts by the accountant (fixed asset register later) |
| **S2000** | **Liabilities** | liability | credit | — | heading |
| S2090 | Payables | liability | credit | S2000 | group |
| S2100 | Payables (suppliers) | liability | credit | S2090 | sub-ledger: supplier |
| S2150 | Commission payable (OTAs and agencies) | liability | credit | S2090 | sub-ledger: channel (answer 1) |
| S2160 | Due to a third party (commission paid on their card) | liability | credit | S2090 | answer 2 |
| S2190 | Duties and taxes | liability | credit | S2000 | group |
| S2200 | Output VAT payable | liability | credit | S2190 | VAT off until Sulimha's switch |
| S2250 | TDS payable | liability | credit | S2190 | |
| S2290 | Staff | liability | credit | S2000 | group |
| S2300 | Salary payable | liability | credit | S2290 | payroll comes last |
| S2350 | Advances received | liability | credit | S2000 | group |
| S2360 | Advance deposits | liability | credit | S2350 | sub-ledger: guest |
| S2390 | Due to LHC (intercompany) | liability | credit | S2000 | group |
| S2400 | Payable to LHC | liability | credit | S2390 | breakfasts and café charges (slice 3) |
| S2410 | Collected for LHC (café card money) | liability | credit | S2390 | café bills paid on Sulimha's devices (slice 3) |
| **S3999** | **Equity** | equity | credit | — | heading |
| S3000 | Owner's capital | equity | credit | S3999 | |
| S3050 | Opening balance equity | equity | credit | S3999 | balances the opening entry |
| S3100 | Drawings (owner's) | equity | debit | S3999 | the owner's withdrawals; never an expense |
| S3200 | Retained earnings | equity | credit | S3999 | |
| **S4999** | **Income** | income | credit | — | heading |
| S4000 | Room revenue | income | credit | S4999 | nights |
| S4100 | Other hotel income (pickup, laundry, extra bed, late check-out) | income | credit | S4999 | folio charges |
| S4150 | Deposits kept (cancellations and no-shows) | income | credit | S4999 | answer 3 (VAT to ask once registered) |
| S4200 | Damages recovered | income | credit | S4999 | |
| S4300 | Café charges recovered (re-billed to guests) | income | credit | S4999 | |
| S4900 | Room returns (credit notes) | income | debit | S4999 | a deduction from income, like LHC's 4900 |
| S4950 | Discounts allowed | income | debit | S4999 | a deduction from income, like LHC's 4950 |
| **S5999** | **Expenses** | expense | debit | — | heading |
| S5100 | Breakfast cost (from LHC) | expense | debit | S5999 | slice 3 mirror of LHC's breakfast invoice |
| S5110 | Café charges re-billed (from LHC) | expense | debit | S5999 | slice 3 |
| S6000 | Salaries | expense | debit | S5999 | payroll comes last |
| S6900 | OTA and agency commission | expense | debit | S5999 | |
| S7000 | Bank and card charges | expense | debit | S5999 | device fees |
| S7050 | Cash short/over | expense | debit | S5999 | the cash box count |
| S7200 | Exchange difference (gain or loss) | expense | debit | S5999 | a gain is a credit on it |

## 2. What each document posts (one entry per document, Sulimha's book only)

| Document | Entry |
|---|---|
| Deposit received (before invoicing) | Dr S1100 / S1200 / S1210 / S125x / S127x · Cr **S2360** (guest) |
| Invoice (SD- / SD-TI-), at check-out or earlier | Dr **S1300** (guest) · Cr **S4000** nights, **S4100** charges (S4200 damages, S4300 café charges once 5.2 runs), **S2200** VAT when VAT is on (amount × 13/113). A discount line is Dr **S4950**. |
| Deposit or payment applied to an invoice | Dr S2360 · Cr S1300 (the deposit applied); a payment after the invoice is Dr money · Cr S1300 |
| OTA collect or agency credit (the platform's share) | Dr **S1310** (channel) · Cr S1300 (guest): the guest's debt moves to the platform |
| A balance left on account at an admin check-out | Dr **S1310** (OTA / agency payer) or stays on **S1300** (guest, company or other payer, memo names the payer) |
| Platform settlement received **in full** (044) | Dr bank (NPR received) · Cr **S1310** (bookings covered). The billed commission: Dr **S6900** · Cr **S2150** (channel) |
| Platform settlement received **net** (044) | Dr bank (NPR received) + Dr **S6900** (commission deducted) · Cr **S1310** (bookings covered) |
| A settlement in **US dollars** (045) | as above; the difference (NPR received less bookings covered after commission) is Dr or Cr **S7200** |
| Commission paid (SD-CP-, 045) | Dr **S2150** · Cr bank (Nabil / HBL) or S1100 (cash), or Cr **S2160** when a third party's card paid; in US dollars the difference goes to **S7200** |
| Settlement or commission payment voided | the original entry is reversed on the void day (reverse-and-repost) |
| Refund | Dr S2360 (or S1300) · Cr money |
| Deposit kept (cancellation, no-show) | Dr S2360 · Cr **S4150** |
| Credit note (SD-CN-) | Dr **S4900** (+ Dr S2200 its VAT) · Cr S1300 |
| Device settlement (new) | Dr bank (net) + Dr **S7000** (fee) · Cr S1250 / S1260 / S1270 / S1275 (gross) |
| Cash box count (new) | a difference: Dr **S7050** · Cr S1100 (short), or the other way (over) |
| Month end (A2 = yes) | nights slept but not invoiced: Dr **S1320** · Cr **S4000**; reversed on the 1st of the next month |
| **LHCs breakfast invoice to Sulimha** (slice 3, mirrored) | Dr **S5100** · Cr **S2400** (other café charges moved to Sulimha: **S5110**); an LHC credit note on it: the reverse |
| **Café bill paid on Sulimhas machine** (slice 3, mirrored) | Dr **S1250** / **S1260** (the machine) · Cr **S2410** |
| **Sulimha pays LHC** (LHCs receipt, slice 3, mirrored) | Dr **S2400** · Cr the account that paid (S1100, S1200, S1210, named on LHCs receipt) and Cr **S2250** any TDS Sulimha withheld |
| **Sulimha transfers the café card money** (LHCs settlement, slice 3, mirrored) | Dr **S2410** · Cr the bank that sent it (named on LHCs settlement, else the machines own) and Cr **S7000** the fee |
| An LHC entry that cannot be mirrored (an LHC journal by hand) | a lasting warning on the Days screen until the accountant posts a Sulimha journal linked to it |
| Opening balances (as at 2027-01-14) | prefilled from the app: deposits held → S2360 by guest; guests' unpaid invoices → S1300; platforms' unpaid shares → S1310 by channel; open commission → S2150; S2400 and S2410 from LHC's ledger as posted to that day (Sulimha's confirm waits for LHC's day); banks, cash, fixed assets and equity typed in; the difference to **S3050** |

Rules: nothing dated before 2027-01-15 is posted; a document changed after its day is posted is reversed and re-posted on the day of the change; a posted day locks after 3 days (Sulimha's own setting); Sulimha's months are closed separately from LHC's.

## 3. Posting checks (shown before a day is posted)

- **S1300** equals the guests' sub-ledger (each guest's unpaid invoices and on-account balances).
- **S1310** equals what each OTA and agency still owes (Hotel > Receivables).
- **S2360** equals the deposits held (Sulimha registers > Deposits held).
- **S2150** equals the open commission lines (Hotel > Commissions).
- **S1100** equals the last cash box count.
- **A journal by hand** (sulimha-journal, 2026-12-29): Hotel > Accounts > Journal posts balanced lines (S-JV, kind manual) on any postable account, on an open day from the start date; one on a compared account shows in the day's checks as a difference.
- **S125x / S127x** equal the device takings not yet settled.

## 4. The accountant's answers (2026-12-07, the recommended defaults; the accountant may override later by a journal)

1. Commission billed separately: **S2150 Commission payable**, by OTA or agency.
2. Commission paid with a third party's card: **S2160 Due to a third party**.
3. Deposits kept: their own line, **S4150**. *To ask the accountant once Sulimha is VAT-registered: does VAT apply to a kept deposit?*
4. The accrual of nights slept: at each **BS** month end, reversed on the 1st.
5. **S3100 Drawings (owner's)** is added.
6. The headings **S3999, S4999, S5999** stay.

## 5. Editing the chart (Hotel > Accounts, admin and accountant)

- Adding and renaming accounts and groups apply at once.
- Moving an account to another group, or deactivating it, needs the accountant's approval, never from the person who asked.
- An account's code and type are fixed once anything is posted to it. It is deactivated only at a zero balance, and an account that was ever used is never deleted.
- Every change is in the audit log with its old and new value.

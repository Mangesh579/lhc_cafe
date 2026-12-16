# Exporting data

**Data export** (in the menu) is for the admin and the accountant. It exports these data sets for a range of dates:

| Data set | What it holds |
|---|---|
| Hotel invoices with lines | Every invoice line, with the invoice's buyer, dates and totals |
| Credit notes with lines | Every credit-note line, with its invoice and reason |
| Payments | Deposits, payments, refunds and voids, with receipt numbers |
| Print log | Every print and reprint (Copy of Original), with who and why |
| Audit log | The insert-only audit log |
| Master bill (Schedule 5) | IRD's 20 attributes per bill and credit note |
| Corrected and cancelled | Credit notes, payment voids, renames and channel changes |
| Sulimha's journal entries | Sulimha's books, line by line |

## How

1. Choose the dates.
2. Press **Excel** or **XML** on the data set. The Master bill and Corrected and cancelled also have **PDF**.

## What the files contain

- Only the columns listed for each set. User accounts, passwords, tokens, keys and guest ID numbers are never exported.
- Dates are in ISO form (2026-12-16). Times are in Nepal time (+05:45).
- In XML, each column name is the element name. A space becomes "_", so "Fiscal Year" becomes `<Fiscal_Year>`.

## Limits

- At most 400 days per export.
- At most 50,000 rows. If a range has more, the app says so: export it in shorter parts.

Every export is written to the audit log: who, which set, the dates and the number of rows.

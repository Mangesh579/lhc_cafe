# The Sales Book, the Master bill and Corrected and cancelled

These registers are under **Hotel > Books > Registers**, for the accountant and the admin. Each one is for any range of dates (at most one year). It downloads as **PDF** and **Excel**.

## Sales register (the Sales Book)

Every Sulimha invoice and credit note in the dates. The columns:

- date (BS and AD) and bill number;
- buyer and PAN;
- total, non-taxable, taxable, VAT, export sales and discount.

The rows are in order of date, then number. Each credit note comes directly after its own invoice, with minus amounts.

## Master bill (IRD)

IRD's materialised view (Schedule 5): one row per invoice and one per credit note. It has the 20 attributes in IRD's order and with IRD's names, from Fiscal Year and Bill_no to VAT_Refund_Amount and Transaction Id. Two more columns follow, Document and Against invoice. Choose a fiscal year to see only that year.

The order is the same as the Sales Book: each credit note directly after its invoice. "Payment_Method" uses the same words as the printed invoice. For a booking, it is the modes paid on the booking, followed by "(paid on the booking)".

"Sync with IRD" reads "Not sent" and "Is_realtime" reads false: the app is **not** connected to IRD's CBMS.

## Corrected and cancelled

Every correction in the dates, with who, when and why:

- credit notes issued;
- payments voided;
- guest names corrected;
- a booking's channel changed.

## The other tabs

Payments by mode, Deposits held, Platform receivables and the Commission register.

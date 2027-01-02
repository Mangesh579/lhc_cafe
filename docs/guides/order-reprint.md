---
id: order-reprint
title: Reprint a bill or KOT
area: Café
page: /order-log
for: The admin reprints a bill directly. Everyone else asks first and prints it after approval. Anyone on Active Orders prints a KOT again.
permissions: order_log:view + reprints:reprint_direct
approval: order_log:view + reprints:reprint_request
needs: "Reprint without approval" on "Bill reprints: ask, approve, reprint"
before: Know the bill number or the table, and why a copy is needed.
keywords: reprint, print again, copy, duplicate bill, KOT, kitchen ticket, print log
synonyms: print the bill again, guest lost the bill, copy of bill, print KOT again, kitchen did not get the KOT, बिल फेरि छाप्ने, बिलको कपी
related: reprint-ask, reprint-approve, order-log-find
---
## Steps

To reprint a paid bill:
1. Open **Order Log** from the menu.
2. Find the bill (guide: Find a past order in the Order Log).
3. Press **Reprint** on its row.
   - Only if the button says **Request reprint**: you need approval first (guide: Ask for a reprint).
   - Only if the button says **Reprint (approved)**: press it, and the bill prints.
4. Choose **PAN Bill** or **VAT Bill**.
5. Type why in **Reason for reprint**.
6. Press **Print & Log**. The copy is numbered and kept in the print log.

To print a KOT again (anyone on Active Orders):
1. Open **Active Orders** and find the table's order.
2. Press **Print KOT**.

## What can go wrong

- **The row has no reprint button.** The bill is not paid yet, or your role may not ask for reprints. Ask admin.
- **VAT Bill is grey.** VAT is not switched on and the bill had no VAT. Print the PAN Bill.
- **Print & Log is grey.** Type the reason first.
- **"Could not reprint"** The reprint was not logged, so nothing printed. Try again; if it repeats, ask admin.
- **You want to see who reprinted what.** The admin presses the **Print Log** button at the top of the Order Log.
- **The printer printed nothing.** See the guide on a bill or KOT that will not print.
- **The payment method was corrected after the bill was printed.** The new copy of a PAN bill shows the method as it is now and "Payment method corrected on" with the date (guide: Change a payment method).

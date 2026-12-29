---
id: hotel-check-out
title: Check a guest out and take the bill
area: Hotel
page: /hotel
for: Reception and supervisors
permissions: hotel_desk:edit + hotel_money:edit
needs: Change on "Hotel: bookings, check-in and check-out" and on "Hotel: folio, payments and invoices"
before: The guest is leaving today. Ask if they used anything extra (minibar, laundry).
keywords: check out, leaving, departure, bill, invoice, pay, receipt, room bill, extras
synonyms: guest is leaving, final bill, settle the room, checkout, चेक आउट, होटल बिल
related: hotel-check-in, hotel-housekeeping, hotel-change-stay
---
## Steps

1. Open **Hotel**, tab **Today**, and tap the guest under **Leaving today**.
2. Press **Bills**.
3. Press **Issue room bill**.
4. Check **Buyer (as printed)** and press **Issue and print**.
   - Only if the guest had extras: press **Issue extras bill** and issue it too.
5. Press **Take payment**.
6. Choose **How** and type the **Amount (Rs.)**.
   - Only if paid by bank transfer: choose the bank in **Received in**.
7. Press **Save**. The receipt prints.
8. Press **Check out**, then **Check out** again in the question.

## What can go wrong

- **Check out is not shown.** The screen names what blocks it: a bill not issued, or money still to pay. Do that first.
- **The guest cannot pay everything.** Nobody checks out with a balance. Ask the admin: they record who owes it.
- **A mistake on an issued bill.** An invoice is never edited. Ask the admin or the accountant for a credit note.
- **Credit note is grey.** The invoice was made before Sulimha's go-live date, so it is a test invoice and takes no credit note. The guest's real invoice is the paper one: correct that with a paper credit note.
- **Café bills on the room.** They are LHC's bills, paid at the café, not on Sulimha's invoice.

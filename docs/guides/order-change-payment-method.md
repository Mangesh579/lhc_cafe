---
id: order-change-payment-method
title: Change a payment method
area: Café
page: /order-log
for: The admin, and any login the admin gives "Change a payment method" to
permissions: order_log:payment_method_change
needs: "Change a payment method" on "Order Log"
before: Know the bill, how the guest really paid, and why it was recorded wrong. Only the method changes, never the amount.
keywords: payment method, cash, card, wrong payment, correct payment, change payment, split, machine
synonyms: it was QR not cash, marked cash by mistake, wrong card machine, fix how the bill was paid, pressed the wrong payment, भुक्तानी गल्ती, नगद होइन क्यूआर
related: order-log-find, orders-take-payment, order-cancel-paid-bill, cash-drawer-reopen, settlement-record
---
## Steps

1. Open **Order Log** from the menu and find the bill (guide: Find a past order in the Order Log).
2. Tap the bill to open it, then press **Change payment method**.
   - Only if the bill was split: under **Which payment is wrong?**, tap the payment to correct. The others stay.
3. Under **It was really paid by**, tap the right method: cash, QR or a card machine.
4. Tap the **Reason**.
   - Only if none fits: tap **Other** and type it in **The reason**.
5. Press **Save payment method**.

To allow it on tax invoices (the admin; turn it on only after the accountant agrees):
1. Open **Settings** and go to **Accountant's choices**.
2. Set **Allow payment method correction on tax invoices** to **On: the admin may correct the payment record**.
3. Press **Save accountant's choices**. Turn it off again the same way.

The change shows under the bill with who, when and why, and in Reports > Tax > Payment method changes (Excel and PDF). The cash drawer, settlements and reports follow at once. A reprint shows the method as it is now and "Payment method corrected on" with the date.

## What can go wrong

- **There is no Change payment method button.** Your login does not have "Change a payment method", or the bill is not paid or is complimentary. Ask the admin.
- **Credit is not in the list.** Credit, complimentary bills and room charges are not payments in money. They are corrected with a credit note or in Receivables.
- **"The cash drawer of ... is already counted and closed."** This stops a change to or from cash only; card to QR, or one card machine to another, still works. The admin reopens that drawer day first. After the change, count and close it again.
- **"... is already settled for ..."** That machine's money for the day is already settled. The admin voids the settlement, the method is changed, and the day is settled again.
- **"This bill's day (...) is locked"** The day or its month is closed in the accounts. The admin reopens it first.
- **"This bill is a tax invoice ... Use a credit note."** The setting for tax invoices is off (the normal state).
- **"Only the admin corrects its payment record."** The setting is on, but a tax invoice's payment is corrected by the admin only. The invoice, its number, amounts, VAT and printed copy never change, and its copy shows no "corrected" line.
- **"... is already filed with IRD, so its payment record cannot be changed."** The VAT return with this invoice is filed. Nothing is changed any more.
- **"Money was already refunded on this bill"** or the bill is cancelled. Its payment method stays as it is.
- **"someone changed it a moment ago. Open it again."** Another login changed this payment first. Close the window and look at the bill again.
- **The day is already posted to the ledger.** You can still change it while the day is not locked: the old entry stays, and the next day posted reverses it and enters the corrected one.

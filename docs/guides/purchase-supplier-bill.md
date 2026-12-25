---
id: purchase-supplier-bill
title: Record a supplier bill
area: Stock and buying
page: /purchases/new
for: The accountant and the admin. The head chef and the head barista can send a bill for approval.
permissions: purchases:edit
needs: Change on "Purchase bills, supplier payments, debit notes"
keywords: purchase, bill, supplier, vendor, PAN, stock, invoice, bought, buying, delivery, goods
synonyms: purchase bill, enter a bill, supplier invoice, GRN, goods received, we bought, vegetables, milk delivery, सप्लायर, बिल, सप्लायरको बिल, खरिद
related: pos-take-order, hotel-new-booking
---
## Steps

1. Open **Suppliers** from the menu, tap the tab **Purchase bills**, then press **New purchase bill**.
2. Keep **I have the seller's bill** chosen. (No paper bill at all? That is a cash voucher, not this guide.)
3. In **Supplier**, type the first letters of the supplier's name and tap it. The **PAN/VAT no.** fills in by itself: check it is the number printed on the bill.
4. Type **Supplier's bill no.** exactly as it is printed on the bill.
5. Set **Bill date (on the bill)** to the date printed on the bill, not today's date.
6. Under **Payment**, choose **Credit (pay later)** and check the **Credit days**, or **Paid now**. If it was paid now, choose **Paid from**: **Cash drawer**, **Cheque** or **Online transfer** (then type the cheque or transfer number and choose the bank in **Paid from account**).
7. For each line on the bill, choose the **Ingredient**, then type the quantity and the amount from the bill. An ingredient bought in packets asks for the number of packets; the small link under it switches to its own unit. Press **Add item** for the next line.
8. Under **VAT on the bill**, choose **None** for a bill with only a PAN, or **One amount for the bill** or **Per line** for a VAT bill, and type the VAT.
9. Check that **Total** is the same as the total on the paper bill.
10. Leave **New cost per unit** on **Weighted average of stock and this bill (recommended)**.
11. Press **Save bill**. Read the question, then press **Save bill** again. The bill gets its PJ number.

## What can go wrong

- **The button is grey.** The reason is written next to it, for example "Choose the supplier first." or "Type the bill number first.". Do what it says.
- **"Already entered as ..."** This bill is already in the system. Do not enter it twice.
- **The supplier is not in the list.** Add the supplier first on the **Suppliers** tab of the same page, then come back.
- **The bill date is before today.** You must choose **Add to current stock** (the goods are not counted yet) or **Only record this old bill (stock was already counted)**. If you are not sure, ask the supervisor.
- **The price is far from the last price.** The line is stopped. If the bill really says that price, tick **Yes, this price is correct**. If not, check the quantity and the unit (grams or kilos).
- **"This ingredient is made in-house from its parts."** You cannot buy it as one item. Enter its parts instead, or ask the admin.
- **Pieces counted** is asked for. That ingredient loses some weight when it arrives (trimming). Count the pieces and type the number.
- **The button says Send for approval.** Your role sends bills for approval: nothing changes in stock until the admin, the accountant or a supervisor approves it.
- **You find a mistake after saving.** Do not enter the bill again. Tell the admin: they correct it from the bill, with a reason, while its day is open.

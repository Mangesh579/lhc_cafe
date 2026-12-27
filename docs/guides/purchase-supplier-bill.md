---
id: purchase-supplier-bill
title: Record a supplier bill
area: Stock and buying
page: /purchases/new
for: The accountant and the admin enter bills. The head chef and the head barista send a bill for approval.
permissions: purchases:edit + stock_kitchen:purchase_approve | purchases:edit + stock_drinks:purchase_approve
approval: purchases:edit | stock_kitchen:edit + ingredients_kitchen:edit | stock_drinks:edit + ingredients_drinks:edit
approves: stock_kitchen:purchase_approve | stock_drinks:purchase_approve
approvesText: You can approve bills. To enter one, ask admin.
needs: Change on "Purchase bills, supplier payments, debit notes"
before: Have the paper bill in your hand. The supplier must already be on the Suppliers list.
keywords: purchase, bill, supplier, vendor, PAN, stock, invoice, bought, buying, delivery, goods
synonyms: purchase bill, add a purchase, gave me a bill, vegetable man, enter a bill, supplier invoice, GRN, goods received, we bought, vegetables, milk delivery, सप्लायर, बिल, सप्लायरको बिल, खरिद
related: pos-take-order, hotel-new-booking
---
## Steps

1. Open **Suppliers** from the menu.
2. Tap the tab **Purchase bills**.
3. Press **New purchase bill**.
4. Keep **I have the seller's bill** chosen.
5. In **Supplier**, type the first letters of the name and tap it.
6. Check that **PAN/VAT no.** is the number printed on the bill.
7. Type **Supplier's bill no.** exactly as printed.
8. Set **Bill date (on the bill)** to the date printed on the bill.
9. Under **Payment**, choose **Credit (pay later)** or **Paid now**.
   - Only if paid now: choose **Paid from**: **Cash drawer**, **Cheque** or **Online transfer**. For a cheque or a transfer, type its number and choose the bank in **Paid from account**.
10. For each line on the bill, choose the **Ingredient** and type the quantity and the amount. Press **Add item** for the next line.
    - Only if the ingredient is bought in packets: type the number of packets. The small link under it switches to its own unit.
    - Only if the bill has kitchen and drinks items: enter them all on this one bill, with the supplier's one bill number and total. Each line goes to its own department's stock. The ingredient list shows each one's department.
11. Under **VAT on the bill**, choose **None** for a bill with only a PAN.
    - Only if it is a VAT bill: choose **One amount for the bill** or **Per line**, and type the VAT.
12. Check that **Total** is the same as the paper bill.
13. Press **Save bill**, then **Save bill** again in the question.

## What can go wrong

- **The button is grey.** The reason is written next to it, for example "Choose the supplier first." or "Type the bill number first.". Do what it says.
- **"Already entered as ..."** This bill is already in the system. Do not enter it twice.
- **The supplier is not in the list.** Add the supplier first on the **Suppliers** tab of the same page, then come back.
- **The bill date is before today.** Choose **Add to current stock** (the goods are not counted yet) or **Only record this old bill (stock was already counted)**. Not sure? Ask the supervisor.
- **The price is far from the last price.** The line is stopped. If the bill really says that price, tick **Yes, this price is correct**. If not, check the quantity and the unit (grams or kilos).
- **"This ingredient is made in-house from its parts."** You cannot buy it as one item. Enter its parts, or ask the admin.
- **Pieces counted** is asked for. That ingredient loses weight when it arrives (trimming). Count the pieces and type the number.
- **The button says Send for approval.** Your login sends bills for approval: nothing changes in stock until the admin, the accountant or a supervisor approves it.
- **"Each department enters its own bills."** An item is from a department your login does not enter. Leave it off: that department enters it on its own bill. Or ask the admin.
- **A bill with kitchen and drinks items waits for approval.** Only a login that approves both departments, or the admin, can approve it. The review shows the **Department** of each line.
- **You find a mistake after saving.** Do not enter the bill again. Tell the admin: they correct it from the bill, with a reason, while its day is open.

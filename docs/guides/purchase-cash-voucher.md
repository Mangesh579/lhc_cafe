---
id: purchase-cash-voucher
title: Record a purchase without a bill
area: Stock and buying
page: /purchases/new
for: The accountant and the admin record it. The head chef and the head barista send it for approval.
permissions: purchases:cash_voucher_add + stock_kitchen:purchase_approve | purchases:cash_voucher_add + stock_drinks:purchase_approve
approval: purchases:cash_voucher_add | stock_kitchen:edit + ingredients_kitchen:edit | stock_drinks:edit + ingredients_drinks:edit
approves: stock_kitchen:purchase_approve | stock_drinks:purchase_approve
approvesText: You can approve purchases without a bill. To enter one, ask admin.
needs: "Record a purchase without a bill" on "Purchase bills, supplier payments, debit notes"
before: Know where it was bought, what and how much, and what was paid.
keywords: no bill, cash voucher, CV, market, small seller, without bill, cash purchase
synonyms: bought at the market, seller gave no bill, bill lost, vegetables from the market, बिल नभएको खरिद, बजार
related: purchase-supplier-bill, cash-drawer-petty-cash
---
## Steps

1. Open **Suppliers**, tap **Purchase bills**, then press **New purchase bill**.
2. Choose **No bill: cash voucher**.
3. Set **Day bought**.
4. Choose **Paid from**.
5. Type **Where or from whom**.
6. Choose **Why there is no bill**.
7. For each thing bought, choose the **Ingredient** and type the quantity and the amount. Press **Add a line** for the next one.
   - Only if you bought kitchen and drinks items together: put them all on this one voucher. Each line goes to its own department's stock.
8. Press **Save cash voucher**, then confirm.
   - Only if your login sends it for approval: the button says **Send for approval**.

## What can go wrong

- **It is over Rs 5,000.** You are asked "Why so much in cash without a bill?". Answer it.
- **"Same seller, same day"** Vouchers to one seller on one day are added up. Check it is not entered twice.
- **The seller gave a bill.** Use **I have the seller's bill** instead (guide: Record a supplier bill).
- **The drawer day is closed.** Petty cash needs an open drawer day.
- **A voucher with kitchen and drinks items waits for approval.** Only a login that approves both departments, or the admin, can approve it.

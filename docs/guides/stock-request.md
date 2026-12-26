---
id: stock-request
title: Ask for a stock change
area: Stock and buying
page: /inventory
for: Everyone in the café
permissions: stock_kitchen:stock_direct_adjust | stock_drinks:stock_direct_adjust
approval: stock_kitchen:edit | stock_drinks:edit
needs: "Change stock directly" on "Kitchen stock: view, stock counts, stock requests" or "Drinks stock: view, stock counts, stock requests"
before: Know the ingredient, how much to add or take off, and why.
keywords: adjust, stock change, request, spoilage, correction, broken, add stock, deduct
synonyms: stock is wrong, milk spoiled, dropped a bottle, fix the stock, स्टक मिलाउने, बिग्रियो
related: stock-count, ingredient-add
---
## Steps

1. Open **Inventory** and find the ingredient.
2. Press **Request change** on its row.
   - Only if your login changes stock directly: the button says **Adjust**, and the popup's button **Confirm**.
3. In **Quantity Change (+ to add, - to deduct)**, type the amount: for example 500 to add or -100 to take off.
4. Type the **Reason**.
5. Press **Send request**.

## What can go wrong

- **Nothing changed.** That is right: the stock changes only when the admin approves the request.
- **The ingredient was wasted or spilled.** Use **Log Waste** instead, so the waste is counted.
- **It came from a supplier.** Enter the purchase bill instead (guide: Record a supplier bill).
- **You want to cancel the request.** Press **Cancel request** on it while it waits.

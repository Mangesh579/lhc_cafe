---
id: orders-give-discount
title: Give a discount
area: Café
page: /orders
for: Supervisors (item and bill discounts); waiters, baristas and the head chef (bill discounts)
permissions: pos:edit + pos:pos_item_discount | pos:edit + pos:pos_bill_discount
needs: Change on "POS and Active Orders", with "Give item discounts" or "Give bill discounts"
before: The guest is ready to pay. Know which item gets the discount, how much (rupees or percent) and why.
keywords: discount, item discount, bill discount, percent off, rupees off, reduce, cheaper, reason, take back
synonyms: less on one item, money off the bill, take money off, 10% off, give a discount, manager discount, complaint discount, guest complained, regular guest discount, छुट, डिस्काउन्ट, कम गर्ने
related: orders-take-payment, orders-split-or-credit, reward-give, order-cancel-paid-bill
---
## Steps

1. Open **Active Orders** and press **Pay** on the order.
2. For one item: press **Discount this item** on its line.
   - Tap **Rs** for an amount or **%** for a percent of that item, then type it.
   - Only if you change your mind: press **Remove discount**.
3. For the whole bill: under **Bill discount**, tap **Rs** or **%** and type it. It comes off what is left after the item discounts.
4. For each discount, pick the reason in **Choose a reason…**.
   - Only if none fits: pick **Other** and type the reason.
5. Check the total at the top: it shows **Item discounts** and **Bill discount** under it.
6. Press **Print Bill** if the guest wants it (a discounted item shows "Discount" under it), then take the payment and press **Mark Paid**.

The discounts are saved with the payment, with your name, the time and the reason. They show in the Order Log and in Reports > Discounts.

## What can go wrong

- **"Needs permission: ... Ask a supervisor or the admin."** Your login cannot give that kind of discount. Ask a supervisor or the admin to give it.
- **"Up to ... without the permission"** The admin set a staff limit: you may give up to that percent. Give less, or ask a supervisor.
- **"The discount on an item cannot be more than the item"** Lower the item's discount.
- **"The bill changed: it is Rs. ... Open it again."** Someone added or removed items while the dialog was open. Close it, press **Pay** again and check the discounts.
- **Mark Paid is grey.** A discount has no reason yet: pick one in **Choose a reason…**.
- **A discount given earlier on an open bill is wrong.** On the order's card press **Take back**, type why and press **Take back discount**. An event reward comes off by voiding its claim (Events).
- **The bill is already paid.** A discount cannot be added after payment: the admin or the accountant makes a credit note (guide: Cancel a paid bill).
- **A complimentary (NC) or hotel breakfast bill.** These take no discount.

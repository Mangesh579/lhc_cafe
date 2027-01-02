---
id: orders-take-payment
title: Take payment for a bill
area: Café
page: /orders
for: Waiters, baristas, the head chef and supervisors
permissions: pos:edit
needs: Change on "POS and Active Orders"
before: The guest is ready to pay. Know how they pay (cash, QR or card machine).
keywords: pay, payment, bill, cash, QR, card, settle, checkout, paid, receipt
synonyms: take money, pay by QR, close the bill, guest wants to pay, print bill, mark paid, पैसा, बिल तिर्ने, भुक्तानी
related: order-change-payment-method, orders-split-or-credit, orders-nc, orders-give-discount, cash-drawer-day
---
## Steps

1. Open **Active Orders** from the menu.
2. Find the table's order and press **Pay**.
   - Only if the guest gets a discount: give it now, before printing (guide: Give a discount). It is saved with the payment.
3. Press **Print Bill** and give the bill to the guest.
4. Under **Payment**, tap how the guest pays: **Cash**, **QR**, or the card machine used (**LHC Nabil**, **LHC HBL**, **Sulimha Nabil**, **Sulimha HBL**).
   - Only if it is QR or a card: type the slip number in the reference box (optional).
5. Press **Mark Paid**.

## What can go wrong

- **The guest pays part cash, part card.** Use **Split payment** (guide: Split a bill or put it on credit).
- **A loyalty member uses a reward.** Choose the item in **Reward item (loyalty)** before Mark Paid.
- **"The bill changed: it is Rs. ... Open it again."** Items were added or removed while the dialog was open. Close it and press **Pay** again.
- **The wrong payment was pressed and the bill is already paid.** The admin corrects it in the Order Log (guide: Change a payment method).
- **Mark Paid is grey.** A discount has no reason yet: pick one in **Choose a reason…**.
- **"The payments don't match the bill"** The parts of a split payment do not add up to the total. Fix the amounts.
- **The bill is Rs 0** (fully discounted). The button says **Settle Rs 0 bill**; no payment method is needed.
- **Wrong payment saved.** Do not pay it again. Tell the supervisor or the admin.
- **A hotel guest wants it on the room.** Choose the room under **Hotel room (Sulimha Durbar guest)**; the button becomes **Charge to room**.

---
id: order-log-find
title: Find a past order in the Order Log
area: Café
page: /order-log
for: Everyone in the café
permissions: order_log:view
needs: View on "Order Log"
before: Know roughly the day, the table or the customer.
keywords: find, search, past, history, old order, list, log, export
synonyms: order history, look up a bill, what did table 3 order, last week's orders, पुरानो अर्डर, अर्डर खोज्ने
related: pos-missed-order, orders-take-payment, order-change-payment-method
---
## Steps

1. Open **Order Log** from the menu.
2. Set **From Date** and **To Date**.
   - Only if the order is older than 30 days and you do not know the day: press **Show all history**. Type in **Bill number**, or set **From day** and **To day**; the other filters work too. They search every bill ever made, and the line above the list says how many bills match. The newest 100 come first; press **Load more** at the end of the list for the next 100. An export holds every matching bill.
3. Narrow it down if you need to: **Table (# or name)**, **Staff**, **Payment**, **Status** or **Loyalty Customer**.
4. Tap an order to see its items, payments and notes.
   - Only if you need a file: press **Export CSV**, then choose **Excel**, **PDF** or **CSV** in **Export Order Log**.

## What can go wrong

- **Nothing shows.** The dates are wrong, or a filter is still set. Clear the filters.
- **An old order is not in All history.** Check the filters and boxes: a payment type, staff or day range left set hides it. Clear them, or type the bill number.
- **The sales figures look small in All history.** They count the bills loaded so far, not every match. Press **Load more**, or use Reports for a period's sales.
- **You need to cancel a paid bill.** Only the admin, or a supervisor for today's bills, sees **Cancel bill**. Ask them.
- **The bill says the wrong payment.** Cash was pressed for a QR payment, for example: guide Change a payment method.
- **You need a copy of a bill.** Press **Request reprint** on its row (guide: Ask for a reprint).
- **The order is missing.** It may never have been entered. Use Log Missed Order on the POS (guide: Enter an order you forgot to enter).

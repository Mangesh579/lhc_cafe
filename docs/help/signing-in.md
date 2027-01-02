# Signing in and roles

Everyone signs in with their own **username** and **password**. Never share a login: every bill, payment, credit note and reprint records the username that did it.

## Signing in

1. Open the address your administrator gave you in the browser.
2. Type your username and password and press **Sign In**.
3. A sign-in lasts 8 hours. After that, the app asks you to sign in again.

To sign out, open the menu (the button at the top left) and press the **Log out** icon at the bottom.

## Passwords

- Café roles change their own password on the **Settings** page.
- Reception sees only the Hotel page. To change a reception password, ask the admin to reset it (**Users** page).
- An IRD officer's password is set and reset by the admin only.
- When the admin resets a password or changes someone's role, that person is signed out on every device at once.

## Roles

| Role | What it is for |
|---|---|
| Admin | The owner. Sees and can do everything, including reprints, voids, the VAT switches and backups |
| Accountant | The books, credit notes, registers, exports and the Owner page's money figures |
| Supervisor | Runs the day: bookings, payments, discounts, refunds and keeping deposits |
| Reception | Sulimha Durbar's front desk: bookings, check-in and check-out, charges, payments, issuing and first printing of bills, counter sales |
| Staff, head chef, head barista | The café: the POS, and kitchen and drinks stock as the admin sets them (below) |
| Housekeeping | Exists, but is not used yet |
| IRD officer | An officer of the Inland Revenue Department. Read only: see below |

The admin decides which pages each role may use, and what it may do on each, under **Users > Page access**. Some rules are fixed in the software and cannot be changed there. For example, only the admin or the accountant issues a credit note. A bill is printed again by the admin, or after the admin approves the request.

## Bundles, and kitchen and drinks stock

On **Users > Page access** the admin gives each role one or more **bundles**. A bundle is a named list of pages, and for each page what the role may do there. A role can do what any of its bundles allows. Built-in bundles follow the app and cannot be edited; to change one, press **Make a copy** and edit the copy.

Kitchen stock and drinks stock are separate lines, so a role can be given one department, the other, or both:

- **Kitchen stock** and **Drinks stock**: see the stock, count it and request a change.
- **Kitchen ingredients, waste and equipment** and **Drinks ingredients, waste and equipment**: add and edit ingredients, log waste, add and edit equipment.

By default every café role sees and counts both departments, the supervisor adds and edits both, the head chef the kitchen's and the head barista the drinks'. For example, to let the head barista look after kitchen ingredients too, give the head barista a bundle with **Kitchen ingredients, waste and equipment** (Edit) and **Kitchen stock** (Edit). A role that sees only one department sees only that department's ingredients, counts, requests, waste and equipment. Deleting an ingredient, approving a stock request or a count, changing stock directly and moving an ingredient to the other department are actions of their own (below); by default only the admin has them.

## Actions on a page

For each page in a bundle the admin chooses one of three:

- **No access**: the page does not show.
- **Read only**: the role sees the page and changes nothing.
- **Choose what they can do**: a tick for each action of that page. **View** is always ticked, because every action needs it. **Everything on this page** ticks all of the page's actions.

The actions, in the order the screen shows them:

| Action | What it allows |
|---|---|
| View | Open the page and read it |
| Add | Create new records on the page |
| Change | Edit records on the page |
| Delete | Remove records (marked sensitive) |
| Approve | Approve or reject what others sent, such as stock requests and counts (marked sensitive) |
| Export | Download the page's lists |
| Print | Print the page's documents |
| See costs | See cost prices and profit (marked sensitive) |
| Override | Go past a check the page normally enforces, with a reason (marked sensitive) |

A page shows only the actions it has. Some pages have actions of their own, for example **Change stock directly**, **Move to the other department** and **Approve purchase-bill requests** on the stock pages, **Retire and bring back** on the Menu, **Remove items from an unpaid bill**, **Take the last item off a KOT** and **Cancel a KOT** on the POS, **Reverse a journal entry** on Accounting, **Costing setup** on Expenses, **Approve the payroll**, **Employees and salaries** and **Set a fine** on Payroll, **Discount or scholarship at admission** on the School, **Allow an extra bed**, **Discounts and reversing a folio line**, **Counter sales** and others on the Hotel pages, **Adjust points**, **Reward levels** and **Rewards and rules** on Loyalty and Events, **Record TDS a customer withheld** on Receivables, **Money sections** and **School section** on the Owner page, **Comments for others** and **Set shift schedules** on Staff: members list, **Out of order**, **Remove a rate or mapping for good** and **Change who collects after check-out** on the Hotel pages, **Daily profit report** and **Recalculate costs** on the Order Log, **Set the cost per unit** on the ingredients pages, and **Export** on School fee reports (the Excel and PDF). Phone numbers in the customer search are their own page, **Customer phone numbers in searches**. Approving the payroll, approving purchase-bill requests and reversing a journal entry are marked sensitive.

The old **Edit** is Add plus Change. Delete, Approve and the other actions are never included in Edit; each is ticked on its own. When an app update adds an action to a page, a bundle that had **Everything on this page** does not get it by itself: the page shows **New actions since you saved**, and the admin ticks it if the role should have it.

Two examples:

- **The head barista looks after kitchen ingredients but may not delete them.** Make a copy of the head barista's bundle, or a new bundle, with **Kitchen stock** (View, Add, Change) and **Kitchen ingredients, waste and equipment** (View, Add, Change), and leave **Delete** unticked. The head barista can then add and edit kitchen ingredients, log kitchen waste and edit kitchen equipment; the Delete buttons stay greyed out, and the server refuses a delete.
- **A supervisor may approve stock requests.** Give the supervisor a bundle with **Kitchen stock** and **Drinks stock**, each with **Approve** ticked. The supervisor then sees the requests on the Dashboard and the counts on Inventory, with Approve and Reject. Tick only Drinks stock to let the supervisor approve the drinks' requests and counts but not the kitchen's.

The **Preview** tab shows, for a role or a bundle, what it may do on each page, its sensitive actions and any separation-of-duty warnings, before anything is saved.

To see what each person actually did with their access, and every try that was not allowed, open **Users > Activity** (the admin's only). The Help topic **Who did what** explains it, with two examples.

### Who can do what: the access list

To check everyone's access on paper, open **Users > Roles** and press **Print access list** (or **CSV** for a spreadsheet). It lists every login, grouped by role, with the bundles it gets and, for each page, **No access**, **Read only** or the actions it holds; sensitive actions are marked, and any separation-of-duty warning is printed under the login. The page ends with the list of what is always the admin's and the date and time it was printed. Each print or download is written in **Users > Activity** ("Printed the access list (14 logins)"). Only the admin can print it.

### Always the admin's

Some things are never in a bundle, whatever is ticked. **Users > Page access** lists them under **Always the admin's**, each with its reason: users, bundles and roles; the IRD officer's login; the VAT switches and the tax settings; credit notes, voids and reversals, cancelling or moving an invoice and cancelling a paid bill; the print log; month close and reopen, and reopening a posted day or a drawer day; backups and the data export; and reading **Users > Activity**.

Credit notes and voids are the admin's and the accountant's today (a few voids are the admin's alone, and a supervisor may cancel a paid bill of the same day). They stay locked: no bundle gives them to another role or takes them from these two.

## An IRD officer's access

The Inland Revenue Department may inspect Sulimha Durbar's records at any time. The admin gives the officer their own login on the **Users** page: role **IRD officer**, with an optional **last day**. After that day the sign-in is refused.

The officer can:

- open **Hotel > Registers**: the Sales register, the Master bill, Corrected and cancelled, and Sulimha's audit trail, for any dates, and download each as Excel or PDF;
- use the **Data export** page (Sulimha's and the hotel's data sets only);
- read this Help.

The officer cannot see anything of the café, LHC's books, staff, payroll, salaries, suppliers, stock, settings, users or backups, and never sees a guest's ID number. The officer cannot create, change, void, close, print or delete anything. Every sign-in, every refused sign-in and every download by an IRD login is written to the audit log, and Sulimha's audit trail shows these lines. Five wrong passwords lock the login for 15 minutes, as for everyone.

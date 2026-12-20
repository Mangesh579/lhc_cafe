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

The admin decides which pages each role may view or edit, under **Users > Page access**. Some rules are fixed in the software and cannot be changed there. For example, only the admin reprints a bill and only the admin or the accountant issues a credit note.

## Bundles, and kitchen and drinks stock

On **Users > Page access** the admin gives each role one or more **bundles**. A bundle is a named list of pages, each with **View** or **Edit**. A role can do what any of its bundles allows. Built-in bundles follow the app; to change one, make a copy.

Kitchen stock and drinks stock are separate lines, so a role can be given one department, the other, or both:

- **Kitchen stock** and **Drinks stock**: see the stock, count it and request a change.
- **Kitchen ingredients, waste and equipment** and **Drinks ingredients, waste and equipment**: add and edit ingredients, log waste, add and edit equipment.

By default every café role sees and counts both departments, the supervisor adds and edits both, the head chef the kitchen's and the head barista the drinks'. For example, to let the head barista look after kitchen ingredients too, give the head barista a bundle with **Kitchen ingredients, waste and equipment** (Edit) and **Kitchen stock** (Edit). A role that sees only one department sees only that department's ingredients, counts, requests, waste and equipment. Deleting an ingredient and approving a stock request or a count stay with the admin.

## An IRD officer's access

The Inland Revenue Department may inspect Sulimha Durbar's records at any time. The admin gives the officer their own login on the **Users** page: role **IRD officer**, with an optional **last day**. After that day the sign-in is refused.

The officer can:

- open **Hotel > Registers**: the Sales register, the Master bill, Corrected and cancelled, and Sulimha's audit trail, for any dates, and download each as Excel or PDF;
- use the **Data export** page (Sulimha's and the hotel's data sets only);
- read this Help.

The officer cannot see anything of the café, LHC's books, staff, payroll, salaries, suppliers, stock, settings, users or backups, and never sees a guest's ID number. The officer cannot create, change, void, close, print or delete anything. Every sign-in, every refused sign-in and every download by an IRD login is written to the audit log, and Sulimha's audit trail shows these lines. Five wrong passwords lock the login for 15 minutes, as for everyone.

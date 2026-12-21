# Who did what

The app keeps a line for everything someone changes: adding, changing or deleting, approving, printing and downloading. It also keeps a line when someone tries something their role does not allow. Only the admin can read these lines, on **Users > Activity**. No bundle gives them to another role.

Each line reads as a sentence, with the time first, in Nepal time:

*14:02 · barista1 (Head barista) · Drinks stock · Added ingredient Full-cream milk*

The role in brackets is the role the person had at that moment. If the role changes later, the old lines keep the old role. If a login is deleted, its lines keep the name.

## What is kept

- Every change on every page, in plain words with names, amounts and BS dates.
- Every print and every download (Excel, PDF, CSV).
- Sign-ins and wrong passwords, and changes to users and page access. These come from the audit log, so they are never written twice.
- A try that was not allowed, with a red **Not allowed** tag. If someone tries the same thing again and again, one line counts the tries in that minute.
- **Opened Payroll**, and the other pages that show costs or profit, once a day for each person.

Just looking at a page is not kept, so the log stays small and the app stays quick. Nothing is ever deleted from it, and nobody can change a line, the admin included.

## Finding a line

- **By person** lists every login with its role, when it was last seen and how many things it did today. Tap a person to see their day.
- **By page** lists the pages that had changes today. Tap a page to see who did what there.
- **Filters**: person, page, kind (Added, Changed, Deleted, Approved, Exported, Printed, Not allowed, Sign-ins, Access changes) and when (Today, Yesterday, This week, This month, or Pick dates). On a phone they sit behind the **Filters** button.
- **Search** looks inside the sentences: a bill number, an item, a guest's name.

The lines are grouped by day, with each day's count, 50 lines to a page. Tap a line to see who did it, their role then, the page, the record (with a link while it still exists) and the address it came from. Where the app keeps the record's history, the panel also shows **What changed**, old value to new value.

**CSV** downloads the lines of the current filter for Excel. **Print** opens the same lines on an A4 page with the filter at the top. Both downloads are themselves written to the log.

## Example: who deleted the bill?

A purchase bill PB-0042 is missing. Open **Users > Activity**, choose **When: This month**, and type **PB-0042** in the search. The line "Deleted purchase bill PB-0042" shows who deleted it, when, and their role at the time. Tap it for the details. If the search finds nothing, choose **Kind: Not allowed** as well, to see whether someone tried and was stopped.

## Example: what did the new barista touch this week?

Open **By person** and tap the new barista. Then choose **When: This week**. Every change they made this week is listed day by day: the orders, the stock counts, the waste. A red **Not allowed** line shows a page they tried to use without access. If they need it for their work, give their role a bundle on **Users > Page access**; if not, leave it as it is. **Print** gives a one-page list to go through with them.

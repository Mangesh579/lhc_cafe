---
id: hotel-vat-return
title: File Sulimha's VAT return, or put a filing right
area: Accounts and VAT
page: /hotel
for: The accountant and the admin
adminOnly: true
alsoRoles: accountant
needs: The accountant or the admin (filing is fixed in the app). "Correct a VAT filing's record" and "Void a VAT filing" are boxes on Hotel: Accounts (Sulimha's books) in Page access
before: Every paper invoice and purchase bill of the month is entered, and the return is filed on IRD's portal.
keywords: VAT return, file VAT, Sulimha VAT, void filing, correct filing, acknowledgement number, late fee, filing register, VAT due
synonyms: VAT filing, submit VAT, IRD return, wrong acknowledgement, undo VAT filing, VAT reminder, भ्याट विवरण, भ्याट बुझाउने
related: accounting-close-month, report-download, activity-log
---
## Steps

The app keeps a record of the return. You still file and pay on IRD's portal.
1. Open **Hotel** from the menu, then **Accounts**, then **VAT return**.
   - The months are listed first. The oldest month not filed is open below.
2. Check the figures: the sales book, the purchase book and **Totals by kind and rate**.
3. Tick **Sales book uploaded** and **Purchase book uploaded** when they are on IRD's portal.
4. Under **File the return**, type the day and the **Acknowledgement number** from IRD's portal.
   - Only if it is late: type the **Late fee**, **Interest** and **Penalty** exactly as IRD's portal shows them.
5. Choose **Paid from**.
   - Only if nothing was paid: leave it empty.
6. Press the **File** button with the month's name, then **File VAT return**.

### Put a wrong record right

Use this when IRD has the right return but a day, number, fee or payment was typed wrong here.
1. Tap the month in the list.
2. Press **Correct this record**.
3. Change what is wrong and type the **Reason for the correction**.
4. Press **Save corrected record**. The VAT figures do not change, and the old record stays under **History**.

### Void a filing

Use this when nothing was filed on IRD's portal, or the wrong month was marked.
1. Tap the latest filed month.
2. Press **Void this filing**, type the reason, then press **Void this filing** again.
3. The month says **Reopened: file it again**. Enter what was missing and file it again.

## What can go wrong

- **"Void this filing" is not there.** Only the admin has it, unless the admin ticked **Void a VAT filing** for your role.
- **"Only the latest filing can be voided".** Later months used its credit. Correct its record, or ask the accountant.
- **A bill dated in a filed month.** It is claimed in the next open month by itself.
- **The figures are wrong on IRD's portal too.** Ask the accountant. The app cannot send a changed return to IRD.
- **You need a list for the file.** Choose the fiscal year, then **Excel** or **PDF** under **Filing register**.
- **The reminder on the Owner page comes too early or too late.** The admin changes its days in Settings, **Accountant's choices**.

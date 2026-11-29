# Step 6: Course fees (barista school), plan for approval

Written 2026-11-28. The owner approved every recommended answer in section 10 on 2026-11-28 ("as recommended"). Build order: 6a, 6b, 6c (section 9).

## 1. What exists today, and what is missing
- **Exists:**
  - **Accounts** (migration 013): 2350 "Advance course fees" (liability) and 4100 "Course fees" (income), both active and never used. The P&L has a Course fees line (reportLayout revenue 4100), and the Balance Sheet lists 2350 under liabilities.
  - **Owner's notes (CLAUDE.md):** "Barista school course fees must be in the system"; "course fees will carry VAT once registered; they are paid in advance; refunds are rare".
  - **Reusable parts:**
    - customers (loyalty_customers with a kind: member, hotel_guest);
    - receipts (RV) with allocations, TDS withheld (5c), the receipt print and void;
    - credit notes;
    - Receivables (balances, aging, the customer ledger);
    - the 4b customer statement (from the 1300 lines);
    - next-day posting, reverse and repost, the period lock, month close;
    - VAT (vatActiveOn, the tax_rates rate, tax invoice numbers TI-, the VAT return);
    - the 4c Excel and PDF builders.
- **Missing:** students, courses, batches, admissions, fee schedules, fee invoices, recognising income over a course, withdrawals and refunds, and the school's reports. Nothing in the app records a student or a course today.
- **Why not reuse café orders for fees:** an order belongs to a table and a KOT. It would show up in the Order Log, the item and category sales, Collections, the dashboard, the cash drawer checks and loyalty points. So fees get their own small tables and post into the same ledger and the same Receivables (section 2.5 lists every place that must learn about them).

## 2. Design (reusing the ledger and Receivables)
### 2.1 Students
- **A student is a customer** (loyalty_customers) with kind 'student': name, phone, email optional, PAN optional.
- **An existing member or hotel guest** who enrols keeps their own record and kind. The enrolment points at the customer, whatever the kind.
- **Separate from loyalty:** students never appear in loyalty lists or the QR page (members only, as in 3f), and fees earn no points (question 11).
- **A sponsor** (a company paying for its staff): an optional "billed to" customer on the enrolment. The invoice goes to the sponsor, with the student's name printed. The sponsor's TDS is recorded on its receipt as in 5c.

### 2.2 Courses and batches
- **course:** code, name, standard fee, length in days, hours (for the certificate), VAT treatment ('taxable' or 'exempt', a setting per course, section 4), the extra charges (below), and active.
- **Extra charges** (course_charges): for example an exam fee, a certificate fee or a kit. Each has a name, an amount, and when it is earned: 'over the course' or 'at the end' (question 8).
- **batch:** course, name (e.g. "Barista Basic, Magh 2083 morning"), start date, end date (by default the start date plus the course length), capacity (a warning only), trainer (text), and status (planned, running, finished, cancelled).

### 2.3 Admission (enrolment) and the fee schedule
- **enrolment:** student (customer), batch, billed-to (the student, or the sponsor), standard fee and charges.
  - **Discount or scholarship:** an amount or %, a reason, and who approved it (admin; question 6).
  - **Net fee**, then the status: admitted, withdrawn, completed or cancelled (cancelled before the start, with nothing earned).
  - The admission date and who admitted.
- **Fee schedule:** the instalments, each with a number, a due date and an amount. Together they must equal the invoice total. The default is one instalment due on the start date. The schedule only drives "fees due" and the aging; it does not post anything (question 2).
- **Fee invoice** (one per enrolment, at admission; question 2):
  - **number:** its own series FI-2083/84-00001, plus a TI- tax invoice number when the course is taxable and VAT is in force on the admission day (section 4);
  - **amounts:** the lines (course fee, charges, the discount), taxable or non-taxable, VAT and total;
  - **frozen:** like orders in 5e, nothing is recomputed from the settings.

### 2.4 Money in, money back
- **Receipts:** the existing Record receipt (cash, bank, QR, any card machine; TDS on cash or bank, as in 5c), allocated to fee invoices. An allocation is set against the oldest instalment due first, for the "fees due" view.
  - Money received before admission or beyond the invoice stays unallocated, as a customer advance (as today).
  - Who: the existing receipt roles (admin, accountant, supervisor, head barista).
- **Withdrawal:**
  - a fee credit note for the part not earned, by default the days not yet given (question 7);
  - it reduces what the student owes;
  - its VAT follows its invoice;
  - a cancel before the start credits the whole invoice.
- **Refund** (rare; avoided where possible, as the accountant said for café refunds): a refund voucher (RF) that pays back money the student has paid beyond what is still owed after the credit note.
  - It is paid in cash from the drawer, or by cheque or bank, with a reason, admin and accountant only.
  - A refund is never more than the student's credit.
- **A discount after admission:** a fee credit note with the reason (admin).

### 2.5 Every place that must count fee invoices (as 5c listed receipts)
- **Receivables:**
  - customerBalances (invoiced = credit sales + fee invoices; received; unallocated);
  - receivablesAsOf (the day and month-end Receivables checks, the 4b statement agreement);
  - the open-invoices list and validateAllocations (fee invoices can be allocated);
  - the allocate and void receipt routes;
  - receiptsWithAllocations (allocations show FI numbers);
  - the customer ledger;
  - the overdue and aging lists (by instalment due date);
  - opening balances (customer balances).
- **Reports:**
  - the 4b statement labels ("Course fee FI-..."; the lines come from 1300 as now);
  - the drill-down (SOURCE_LINKS for fee_invoice, fee_credit_note, fee_recognition, fee_refund; the test that every source type has a link);
  - the TDS receivable register (5c lists the invoices a receipt settled);
  - the tax invoice list and the VAT return (5e/5f: fee invoices with TI- numbers in the sales book; exempt ones in the non-taxable column, which is 0 today).
- **Unchanged:** loyalty sync (fee invoices never earn points), and the café reports (Order Log, item sales, Collections, the drawer), which do not see fees.

## 3. Accounting: when the course income is earned
Example: Barista Basic, Rs 30,000, 20 days, from 4 Jan 2027 (Poush 20, 2083) to 23 Jan 2027 (Magh 9). Admitted on 30 Dec 2026. Rs 15,000 is paid at admission and Rs 15,000 on 10 Jan. VAT is off.

- **Option A: all income on admission.**
  - 30 Dec: Dr 1300 30,000 (student) / Cr 4100 30,000.
  - Simple, but Poush shows income for teaching done mostly in Magh, and a withdrawal reverses income already reported.
- **Option B: as each instalment falls due.**
  - Each due date: Dr 1300 / Cr 4100.
  - Money paid before a due date is an advance: Dr cash / Cr 2350, then Dr 2350 / Cr 1300 on the due date.
  - The income follows the payment plan, not the teaching.
- **Option C: spread over the course (recommended).**
  - **Admission:** the invoice for the whole fee: Dr 1300 30,000 / Cr 2350 30,000 (billed, not yet earned). With VAT on and the course taxable: Dr 1300 33,900 / Cr 2350 30,000 / Cr 2200 3,900.
  - **Receipts:** Dr cash or bank / Cr 1300, as now.
  - **The earning:** posted automatically with the day posting on each BS month's last day and on the batch's end day. The amount is earned to date less earned before, by days given: Dr 2350 / Cr 4100.
    - 14 Jan (Poush end), 11 of 20 days: Dr 2350 16,500 / Cr 4100 16,500.
    - 23 Jan (course end), the rest: Dr 2350 13,500 / Cr 4100 13,500.
  - **Charges** marked "at the end" are earned on the end day.
  - **Withdrawal after 5 days** (7,500 earned): fee credit note Dr 2350 22,500 / Cr 1300 22,500 (plus Dr 2200 for its VAT). If the student had paid 15,000, the refund voucher is Dr 1300 7,500 / Cr cash 7,500.
- **What an accountant expects:** service income recognised as the service is given (accrual; NFRS/IFRS 15 over time). Money or bills ahead of the teaching are a liability (2350 Advance course fees, which is why the account exists). Option C gives that.
  - **The check:** 2350 at any day = invoiced fees not yet earned (less credit notes). It is a new daily check next to the Receivables check, with a report.
  - Short courses inside one month simply earn everything on their end day.

## 4. VAT and TDS
- **VAT on education in Nepal (UNVERIFIED, for the accountant):** as far as I know, Schedule 1 of the VAT Act 2052 exempts educational services. It is not clear whether a private, non-affiliated barista training course counts as an exempt educational service or as taxable training. The owner's earlier note says course fees carry VAT once registered.
- **A setting per course:** taxable (VAT at the tax_rates rate, 13%) or exempt, changeable without code.
  - **Default:** taxable, as the owner decided, until the accountant confirms otherwise.
  - **Frozen:** the treatment and the VAT are fixed on the fee invoice when it is made (as in 5e), so changing a course later never changes an old invoice.
- **A taxable invoice while VAT is in force** (vatActiveOn the admission day): VAT on top of the net fee, a TI- tax invoice number, and the sales book of the VAT return.
- **Exempt:** no VAT and no TI- number. The invoice appears in the VAT return's sales book as a non-taxable sale (the column that is 0 today).
- **TDS:** a sponsor that withholds TDS records it on its receipt with the certificate, exactly as 5c (Dr 1460).

## 5. Screens, roles and reports
- **Screens** (a new "School" page, with tabs):
  - **Courses:** courses with their fee, length, VAT treatment and charges.
  - **Batches:** start, end, capacity, and the students in each.
  - **Admit a student:** find or add the student; the batch; the sponsor (optional); the discount or scholarship with a reason; the instalments. It prints the admission slip and the fee invoice (or tax invoice).
  - **Students:** each student's enrolments, invoice, instalments (due, paid, overdue), receipts, credit notes and refunds, and the statement.
  - **Withdraw or refund:** admin and accountant.
  - **Receivables:** students show with a "student" label; Record receipt can pick their fee invoices.
- **Roles** (question 9):
  - courses and batches: admin and head barista;
  - admit: admin, supervisor and head barista;
  - take fees: the receipt roles (admin, accountant, supervisor, head barista);
  - discounts and scholarships: admin;
  - withdraw, credit and refund: admin and accountant;
  - seeing amounts: admin, accountant, head barista.
- **Reports** (Reports and the School page; GET only; Excel and PDF through the 4c builders, same header and lakh grouping):
  - fees due (by instalment due date, with aging);
  - fees collected (receipts on fee invoices for a period, by mode);
  - by batch (each student's fee, discount, paid, owed and earned);
  - advance course fees (2350, by enrolment: billed, earned, still to earn), with the check against the 2350 balance;
  - the student statement (the 4b customer statement);
  - the receipt and invoice prints.
- **Balance Sheet:** student balances are in Accounts receivable (1300). 2350 Advance course fees is a liability until earned. 4100 Course fees is on the P&L as it is earned.

## 6. Migration 027 (idempotent, run by the owner)
- **New tables:**
  - courses, course_charges, course_batches, enrolments, fee_schedule (instalments);
  - fee_invoices and fee_invoice_lines (frozen VAT, FI and TI numbers, void);
  - fee_allocations (receipt to fee invoice; the café's receipt_allocations is left unchanged);
  - fee_credit_notes, fee_refunds (RF), fee_recognitions (optional; see below).
- **Changed:** loyalty_customers kind may be 'student' (a check); the voucher series FI, FC and RF.
- **The earning entries are worked out, not stored.** The day posting computes "earned to date less earned" per enrolment, like daily consumption. A table is only needed if the accountant wants a manual override.
- **No existing row changes.**

## 7. Posting (new source types, each with a drill-down link)
- **fee_invoice:** Dr 1300 total (billed-to customer) / Cr 2350 net / Cr 2200 VAT.
- **fee_recognition** (month end and batch end): Dr 2350 / Cr 4100.
- **fee_credit_note:** Dr 2350 (unearned part credited) / Dr 2200 VAT / Cr 1300. If the admin credits earned days too: Dr 4100 for that part.
- **fee_refund:** Dr 1300 / Cr cash (drawer, CV) or bank.
- **Receipts:** unchanged (Dr money / Cr 1300; TDS as 5c).
- **Late changes:** reverse and repost as for every source. The period lock and month close apply.
- **New daily check:** "Advance course fees (2350)" against the enrolments' billed less earned.

## 8. Tests (to add)
- **Admission:**
  - the invoice is Dr 1300 / Cr 2350 (and Cr 2200 when taxable with VAT on, with a TI- number);
  - an exempt course has no VAT and is non-taxable in the VAT return.
- **Earning:** split at the BS month end and finished on the batch end (16,500 and 13,500); a course inside one month earns on its end day; charges "at the end".
- **Receipts:**
  - allocated to fee invoices; instalments due and overdue; unallocated money as an advance;
  - TDS from a sponsor (5c);
  - the receipt void puts the fees back as owed.
- **Withdrawal:**
  - the credit note for the unearned days, the refund voucher, a refund above the credit refused;
  - a cancel before the start credits everything.
- **Discounts:** a discount or scholarship needs the admin and a reason; the invoice is at net.
- **Everything agrees:** Receivables balances, the 4b statement, 1300 in the TB, the 2350 check and report, the P&L (4100), and the Balance Sheet.
- **The café is unchanged:** fees appear in no café report (Order Log, Collections, item sales, the drawer) and earn no points.
- **Roles:** the right roles get 403 on each new route.
- **Exports:** the Excel and PDF file names.
- **Migration:** 027 runs twice.
- **Every earlier test passes unchanged.**

## 9. Build parts (after approval)
- 6a: courses, batches, students, admission, the fee invoice, receipts, and the fee screens.
- 6b: earning over the course, the 2350 check and report, and the month-end entries.
- 6c: withdrawal, credit notes, refunds, and the school reports with exports.

## 10. Questions for the owner (recommended answer first)
1. **When is the income earned?** Recommended: option C, spread over the course days. Billed fees sit in 2350 Advance course fees, and the income moves to 4100 at each BS month end and at the batch end. Option A puts it all on admission; option B follows the instalment dates.
2. **Invoices:** recommended, one fee invoice for the whole fee at admission, with the instalments as due dates only. The alternative is an invoice per instalment on its due date.
3. **VAT:** recommended, a setting per course, taxable 13% by default (your earlier decision). The accountant confirms whether the barista course is an exempt educational service (UNVERIFIED), and we switch the course to exempt if so.
4. **Students:** recommended, customers with kind 'student'. An existing member keeps their record, and the enrolment points at them.
5. **A company paying for its staff:** recommended, an optional "billed to" sponsor on the enrolment (the invoice goes to the sponsor and names the student). Its TDS is recorded on its receipt as in 5c.
6. **Discounts and scholarships:** recommended, set at admission (or later by a credit note) by the admin only, with a reason. The invoice is at the net fee and shows the discount.
7. **Withdrawal:** recommended, a credit note for the days not yet given, worked out automatically and editable by the admin or accountant with a reason. A refund of money paid beyond that, admin and accountant only, by cash, cheque or bank. A cancel before the start credits the whole fee.
8. **Extra charges** (exam, certificate, kit): recommended, optional charges per course, each earned either over the course or at the end (exam and certificate at the end).
9. **Roles:** recommended as in section 5:
   - courses and batches: admin and head barista;
   - admit: admin, supervisor and head barista;
   - fees: the receipt roles;
   - discounts: admin;
   - withdraw and refund: admin and accountant.
10. **Numbering:** recommended, fee invoices in their own series FI-2083/84-00001, with a TI- tax invoice number as well when taxable with VAT on. Fee credit notes FC-, refunds RF-.
11. **Loyalty points on course fees:** recommended, none.
12. **Attendance and certificates:** recommended, not in step 6. A certificate number and date can be recorded on a completed enrolment; attendance stays out.
13. **Late fees on overdue instalments:** recommended, none: a reminder (fees due and aging) only.
14. **Course length for the earning:** recommended, calendar days from the batch start to its end, both included. A batch's dates can be changed before it starts, and after that only by the admin, with a reason.

## 11. The owner's answers (2026-11-28)
All 14 recommended answers in section 10 approved as written:
- the income is spread over the course days (2350, then 4100 at each BS month end and at the batch end);
- one fee invoice for the whole fee at admission, with the instalments as due dates;
- VAT is a setting per course, taxable 13% by default, until the accountant confirms whether the course is exempt (UNVERIFIED);
- students are customers of kind 'student';
- an optional sponsor is billed;
- discounts and scholarships are admin only, with a reason;
- withdrawal: a credit note for the days not given, and refunds by the admin and accountant;
- extra charges per course, earned over the course or at the end;
- the roles in section 5;
- the FI, FC and RF numbering (plus TI when taxable with VAT on);
- no points on fees;
- no attendance (a certificate number only);
- no late fees;
- calendar days for the earning, with batch dates fixed once the batch starts (admin, with a reason).

## 12. Part 6a as built (2026-11-29; see docs/CHANGELOG.md)
- **Migration 027:**
  - courses, course_charges, course_batches, enrolments, fee_schedule, fee_invoices, fee_invoice_lines, fee_allocations;
  - loyalty_customers.kind may be 'student'.
- **lib/school.ts:**
  - the rules: validateCourse, validateBatch (end date = start + length - 1), admissionFee (a % discount is on the course fee), buildSchedule (default one instalment on the start date), instalmentsDue (paid oldest first);
  - feeInvoices (allocated, outstanding, next due, overdue);
  - validateFeeAllocations.
- **routes/school.ts:**
  - /school/courses, /school/batches (dates fixed after the start: admin, with a reason), /school/enrolments (list, detail, admit);
  - the admission is one transaction: the student (a new customer of kind 'student'; a phone already on the list uses that customer), the sponsor, the charges, the discount (admin, with a reason), the VAT (5e rules, frozen), the instalments, the FI invoice (and TI- when taxable with VAT on) and its lines.
- **Posting (source fee_invoice, journal type FJ):** Dr 1300 (who is billed), Cr 2350 (fee before VAT), Cr 2200 (VAT).
- **Receivables:**
  - customerBalances and receivablesAsOf count fee invoices;
  - the open-invoices list has fee rows (kind 'fee', feeInvoiceId);
  - Record receipt and Allocate take { feeInvoiceId, amount } next to { orderId, amount }, within money + TDS;
  - the customer ledger and the customer page show the fee invoices;
  - receipts list their FI allocations;
  - the TDS register lists FI invoices.
  - No points on fees.
- **VAT:** taxable fee invoices with a TI- number are in the tax invoice list (sharing the series, the gap check sees both) and the VAT return's sales book. Exempt ones made while VAT is on are in the sales book's non-taxable column.
- **The day's sales and VAT checks** now compare only the sales sources (orders and credit notes): a fee invoice or a VAT filing also moves 2200.
- **Numbering fix:** journal entries take numbers in their voucher type's series. The fee invoice journals use FJ and the tax payment journals now use TJ, so the FI and TX document series stay gap-free. Before this, a posted TX voucher's journal took the next TX number, so 5b and 5f vouchers had gaps (already-posted journals keep their TX numbers).
- **Not in 6a:**
  - earning into 4100 and the 2350 check (6b);
  - withdrawals, fee credit notes, refunds, and the school reports with exports (6c).
  - A fee invoice cannot be corrected until 6c (a credit note), so check the admission before saving.
  - Supervisors see the fee amounts (as they do in Receivables).

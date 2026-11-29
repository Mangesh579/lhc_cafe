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

## 13. Part 6b plan: earning course fees over the course (approved as recommended 2026-11-29; built, see 13.7)
No migration: the earned amounts are worked out from the fee invoices, the batches and the ledger, not stored.

### 13.1 The rule
- **Which enrolments earn:** the fee invoice is active (not void), and the enrolment is admitted or completed.
  - A 6c hook: earningEnd(enrolment) returns the batch end today. 6c (withdrawal, cancel) will return the withdrawal day instead, and the credit note takes the rest out of 2350. Nothing in 6b stops the earning early.
- **The parts of the fee before VAT** (from the invoice lines, frozen at admission):
  - **course part C** = the course fee, plus charges marked "over the course", plus the discount (negative);
  - **end part X** = charges marked "at the end".
  - If a discount is larger than the course part, the excess comes off the end part, so C and X are never below 0 and C + X = the invoice's net.
- **Days:** the batch runs from S to E. N = E - S + 1 calendar days, both included. Days given g(D) = D - S + 1, between 0 and N.
- **Earned to date on day D:**
  - course part: C x g / N rounded to the paisa, and exactly C once g = N;
  - end part: X when D >= E, otherwise 0;
  - earned_e(D) is the sum of the two.

### 13.2 Posting (source type fee_recognition, journal type FR, one entry per earning day)
- **Earning days:**
  - the last day of every BS month;
  - the end day of any batch;
  - the day a fee invoice is made for a batch that has already ended (so it is all earned at that day's posting).
- **The entry on an earning day D:** Dr 2350 / Cr 4100 for the total of Σ earned_e(D) over the enrolments, less what fee_recognition has already credited to 4100 before D (from the ledger). The memo lists each enrolment's share.
  - Source id = the day (as consumption is), with a drill-down link (SOURCE_LINKS; the test that every source type has one). The drill-down shows each enrolment: days given, earned to date, earned before, this entry.
  - An earning of Rs 0 posts nothing.
- **The cumulative method:** each entry is "earned to date less earned before", read from the ledger.
  - **Why it stays right:** whatever happened in between, the next earning day brings 4100 to exactly the earned-to-date figure. An earlier difference is never re-posted into a past or locked day.
  - **Re-checking:** a posted fee_recognition entry is not re-checked as a late change, like stock adjustments today. Any change is picked up by the next earning day instead.
- **The cases:**
  - **Admission after the start:** the days already given are earned at the next earning day.
  - **Invoice after the batch end:** that day is an earning day, so everything is earned at its own posting.
  - **Batch dates changed after the start** (admin, with a reason): the next earning day books the difference (positive or negative, e.g. Dr 4100 / Cr 2350 if the batch was made longer). Never into a locked month.
  - **A day posted late, or a reopened day posted again:** its entry is recomputed as earned to date less earned before that day. Nothing changed means the same lines, so nothing is earned twice.
  - **Withdrawn or cancelled** (6c): the hook above.
- **Rounding:** each enrolment is rounded on its own cumulative figure, to the paisa. On the batch end day, g = N gives exactly C, and X is added, so the total earned equals the net fee to the paisa. A day's entry is a difference of two rounded cumulative totals, so no leftover paisa builds up.

### 13.3 The check and the report
- **Daily check "Advance course fees (2350)"**, next to the Receivables check:
  - ledger 2350 at the day, against Σ (invoiced fee before VAT, dated up to the day) less Σ earned_e(R), where R is the latest earning day up to the day;
  - later, less fee credit notes (6c);
  - per enrolment in the report, and in total in the check.
  - It is a blocker in the month close, where the month end is itself an earning day.
  - Between earning days a batch-date change shows as a difference until the next earning day (the note says so).
- **Reports > Advance course fees** (admin and accountant; head barista can view; GET only):
  - as at a day: each enrolment with student, batch and dates, days given, billed (before VAT), earned to date and still to earn;
  - totals, the 2350 ledger balance and the check, and the "Posted up to" line;
  - Excel and PDF through the 4c builders (LHC_AdvanceCourseFees_YYYY-MM-DD).
  - The School page links to it.

### 13.4 P&L and VAT
- **P&L:** the 4100 Course fees line moves as it is earned (month end and batch end). The comparison columns use the same journal. The drill-down from 4100 opens the fee_recognition entry and its enrolment list.
- **VAT:** no effect (the VAT was billed at admission, on the fee invoice).

### 13.5 Tests
- **The example:** Rs 30,000, Poush 20 to Magh 9 (4 to 23 Jan 2027): Rs 16,500 at the Poush end (11 of 20 days), Rs 13,500 on the batch end day.
- **A course inside one month:** everything on its end day.
- **"End" charges:** earned on the end day only.
- **A late admission:** the days already given at the next earning day.
- **A discount:** the net fee is earned. **Exempt and taxable courses:** the fee before VAT is earned, and 2200 is untouched.
- **An invoice after the batch end:** all earned at that day's posting.
- **A changed batch date:** the difference is on the next earning day; the posted Poush is not re-posted.
- **Re-posting a reopened day** does not earn twice.
- **2350 agrees** with the enrolments (the check, the report and the month close). The TB, P&L (4100) and BS agree.
- **Rounding:** an odd fee over a 7-day course finishes exactly at the net, with no leftover paisa.
- **Access, exports and links:** the report's roles, its Excel and PDF, the drill-down link.
- **Every earlier test passes unchanged.**

### 13.6 Questions (recommended answers first)
1. **Earning days:** recommended, each BS month end, each batch end, and the day of an invoice made after its batch ended. The alternative is every posted day (more entries, the same result).
2. **Batch dates changed after earning has started:** recommended, the difference on the next earning day, never touching a posted or locked day.
3. **Charges "over the course"** are earned with the course days. A discount comes off the course part first.
4. **The report:** recommended, admin and accountant, with the head barista able to view.
5. **A cancelled batch** (status) with students still admitted: recommended, 6b keeps earning by the dates. Stopping it is a 6c withdrawal or cancel (with the credit note), so the money and the earning never disagree.

### 13.7 As built (2026-11-29)
- **lib/feeEarning.ts:**
  - feeParts (course part and end part; a discount above the course part comes off the end part);
  - daysGiven and earnedOn (exact on the last day);
  - earningEnd, the 6c hook (the batch end for now);
  - earningRows, isEarningDay, lastEarningDay, earnedBefore (from the ledger), earnedOnDay, advanceFeesExpected.
- **Posting:** glPosting adds the day's fee_recognition (feeRecognitionFor) next to consumption. It is posted once per day and never re-checked as a late change, because the next earning day books any change.
  - **Journal type FR.** The entry is Dr 2350 / Cr 4100, or the other way round when a change earns less.
- **Reopening a day** does not re-post it: a change is posted with the next day, as for every document. A reopened day's earning is never posted again.
- **The checks** (narrower than 13.3, so a past month never stays blocked after a later batch-date change):
  - "Advance course fees (2350)" compares 2350 with the fees billed (from the fee invoices) less what 4100 has earned. It is in the daily review, the month-end checks and the month close blockers.
  - "Course fees earned (4100), information only" compares 4100 with the school's own figure at the latest earning day. It differs after a batch-date change until the next earning day books the difference.
- **Reports > Advance course fees** (GET /reports/advance-course-fees?at=; admin, accountant, head barista):
  - each admission with days given, billed, earned and still to earn;
  - the check against 2350;
  - Excel and PDF (admin and accountant).
  - Also on the School page as "Fees earned" (not for supervisors). The fee_recognition drill-down opens it on the day.

## 14. Part 6c plan: withdrawal, fee credit notes, refunds, reports and prints (approved as recommended 2026-11-29; built, see 14.11)
Migration 028. The rules come from section 2.4 and the owner's answers 6 and 7.

### 14.1 What 6a and 6b leave
- **Earning:** feeEarning.earningRows only takes admissions that are admitted or completed, and earningEnd is always the batch end. If a withdrawn admission were simply dropped, the next earning day would reverse income already earned. 6c keeps it, with its days given up to the withdrawal date.
- **Fee allocations** must be above 0, and a fee invoice has no void columns.
- **The cash drawer's expected figure** knows payouts, supplier payments and movements. It must also count a refund paid from the drawer.

### 14.2 Withdrawal (admin and accountant)
- **The enrolment** gets withdrawn_on (the last day taught, on or after the start), withdraw_reason, withdrawn_by and status 'withdrawn'.
- **Earning stops on that date:** earningEnd = withdrawn_on.
  - **Before the note** (withdrawn but not yet credited), earned_e(D) for D >= withdrawn_on stays frozen at earned_e(withdrawn_on), the days given. It is never dropped and never reversed.
  - **After the note,** the final earned is net - Σ the notes' 2350 parts (14.3). This is equal to the days given by default, and higher when the admin kept part of the unearned fee (that part is then earned at the next earning day).
- **The fee credit note** (FC-2083/84-00001; kind 'withdrawal'). The default credit is the unearned fee before VAT, net - earned_e(withdrawn_on), plus its share of the invoice's VAT (pro rata, to the paisa; all of the VAT when the whole fee is credited).
  - The admin or accountant may change the amount, with a reason.
  - **Crediting more than the unearned part** takes earned days, and that part is Dr 4100.
  - **Crediting less** keeps part of the unearned fee, and that part is earned at the next earning day.
- **Entry** (source fee_credit_note, journal FN): Dr 2350 (the unearned part credited), Dr 4100 (any earned part credited), Dr 2200 (its VAT share), Cr 1300 (the billed-to customer). It is dated on the note's day, which is never in a locked day.
- **A note made after earning days were posted:** no change to those days. The note takes the unearned rest, the earning is frozen, so the next earning day books nothing more for that admission.
- **Cancel before the start** (kind 'cancel'): the whole invoice is credited (Dr 2350 net, Dr 2200 VAT, Cr 1300). The enrolment becomes 'cancelled' and nothing is ever earned.
- **A discount after admission** (kind 'adjustment', admin, with a reason): the whole credit is Dr 2350. For an admission still running, the rest of the earning shrinks pro rata (both parts x (net - notes) / net). Days already over-earned are corrected by the next earning day, as in 6b.
- **VAT:** a note on a tax invoice (TI-) is in the VAT return's sales book (5f) as a negative line in the note's month, "FC-... on TI-...". The tax invoice list shows that invoice as "credited". An exempt invoice's note is a negative non-taxable line.
- **The 2350 check becomes:** fees billed less earned in 4100 (fee_recognition only) less the notes' 2350 parts. The same goes for the 4100 information line and the Advance course fees report (billed, credited, earned, still to earn).

### 14.3 Money already paid: allocations released, then refunds
- **Releasing allocations:** a note can credit more than is still owed on the invoice (the student has paid part). The excess is released from the invoice's fee allocations, newest receipt first. This is recorded as negative fee_allocations rows, so the history stays (migration: amount <> 0 instead of > 0). The released money becomes unallocated on its receipt, which is the customer's credit.
- **Refund voucher** (RF-2083/84-00001; admin and accountant; source fee_refund, journal FD):
  - it is made against one receipt's unallocated money, never more than that, and with a reason;
  - paid from the cash drawer (it gets a CV number and counts as a payout in that day's drawer; refused if the drawer day is closed), or by cheque or bank (Nabil or HBL, with a reference);
  - entry: Dr 1300 (the customer) / Cr 1100 or 1200/1210.
  - A refund can be voided (admin, with a reason), which reverses it.
- **A sponsor's receipt that carried TDS:** a refund from it is refused, because the certificate already counts the TDS for the whole receipt. The accountant adjusts it with a JV (recommended).

### 14.4 Correcting an admission
- **Void:** a fee invoice with nothing paid (no fee allocation in force) and nothing earned (no posted earning day with days given) may be voided by the admin, with a reason.
  - The invoice becomes 'void' (with voided_by, voided_at and the reason) and the enrolment 'cancelled'.
  - Its journal entry is reversed by the usual late change (a void source is no longer postable).
  - The FI and TI numbers stay. The 5e rules apply: the tax invoice list shows it "cancelled". The VAT return lists it at nil in its own month, or as a negative line in the void's month when voided in a later month (as purchase bills in 5f).
- **Otherwise** the correction is a credit note (cancel or adjustment).

### 14.5 Completion and certificate
- **Who and when:** the admin or the head barista marks an enrolment completed, on or after the batch end, with an optional certificate number and date.
- **Earning:** nothing changes (completed admissions earn by the dates, as now).

### 14.6 Reports and prints
- **Reports** (Reports and the School page; GET only; Excel and PDF through the 4c builders, the same header, lakh grouping and limits):
  - **Fees due:** each open instalment by due date, with aging (not due, 1-30, 31-60, over 60 days) and the overdue total.
  - **Fees collected:** receipts set against fee invoices in a period, by mode, with refunds shown apart.
  - **By batch:** each student's fee, discount, credited, paid, owed and earned.
  - **The student statement:** the 4b customer statement, with the lines "Course fee", "Fee credit note" and "Refund".
- **Prints:**
  - the admission slip (student, batch and dates, fee, instalments);
  - the fee invoice or tax invoice (TI- number, student, sponsor; exists, and gains the credited lines);
  - the fee credit note (FC-, with the TI- it is against);
  - the refund voucher (RF-, signed);
  - the fee receipt (the existing receipt voucher, which lists FI and TI allocations).

### 14.7 Roles, links, checks
- **Roles:**
  - withdraw, credit, cancel and refund: admin and accountant;
  - void: admin;
  - complete: admin and head barista;
  - the reports: admin and accountant (the head barista views the school ones).
- **Drill-down:** fee_credit_note and fee_refund links (the test that every source type has one).
- **Locks and sums:** the period lock and the month close apply to notes, refunds and voids. These must count fee credit notes and refunds:
  - Receivables: customerBalances (credited, refunds) and receivablesAsOf;
  - the customer ledger and the 4b statement labels;
  - the TDS register (unchanged, since TDS receipts cannot be refunded);
  - the cash drawer (drawer refunds).

### 14.8 Migration 028 (idempotent)
- enrolments: + withdrawn_on, withdraw_reason, withdrawn_by, completed_by, completed_at.
- fee_invoices: + void_reason, voided_by, voided_at.
- **New tables:**
  - fee_credit_notes: note_no FC-; invoice; enrolment; customer; note_date; kind withdrawal/cancel/adjustment; fee before VAT, VAT and total; part_2350, part_4100; the default amount; reason; status and void fields; created_by;
  - fee_refunds: voucher_no RF-; receipt; customer; refund_date; amount; paid_via drawer/cheque/online; bank; reference; CV number; reason; status and void fields; created_by.
- fee_allocations: the amount check becomes amount <> 0 (negative rows record a release).

### 14.9 Tests
- **Withdrawal after 5 of 20 days** on a Rs 30,000 course with Rs 15,000 paid: earned 7,500; credit note FC-1 22,500 (Dr 2350 / Cr 1300); 7,500 released from the receipt; refund RF-1 7,500 (Dr 1300 / Cr bank).
- **Earning stops:** the next earning day books nothing more for that admission, and nothing is reversed.
- **More or less than the default:** more takes Dr 4100; less is earned at the next earning day.
- **A cancel before the start:** everything is credited.
- **A note with VAT:** its VAT share, and a negative line in the VAT return and "credited" in the tax invoice list.
- **A refund** above the receipt's unallocated is refused, and one from a TDS receipt is refused. A drawer refund counts in the drawer.
- **A void of an unpaid, unearned admission:** the journal is reversed and the number stays. A void with money paid is refused.
- **Completion:** with a certificate number.
- **Reports and prints:** fees due and aging, fees collected, by batch, and the exports.
- **Access:** 403 for the other roles on each new route.
- **Everything agrees:** 2350, Receivables and the 4b statements; the TB, P&L and BS.
- **Migration:** 028 runs twice.
- **Every earlier test passes unchanged.**

### 14.10 Questions (recommended answers first)
1. **Withdrawal credit:** the default is the unearned days with its VAT share, which the admin or accountant can change with a reason. More takes earned days (Dr 4100); less keeps part (earned at the next earning day).
2. **Money already paid:** a note beyond what is owed releases the receipt's allocation (newest first), so the money becomes the student's credit, then refunded with an RF voucher against that receipt.
3. **Refund of a sponsor's TDS receipt:** refused; the accountant adjusts it with a JV.
4. **Void:** admin only, with a reason, only when nothing is paid and nothing earned; otherwise a credit note.
5. **Completion:** admin or head barista, on or after the batch end, with an optional certificate number; earning unchanged.
6. **A cancelled batch with students:** cancelling a batch asks to cancel or withdraw each admission (a credit note each), so no admission is left earning on a cancelled batch.
7. **Voiding a fee credit note:** admin, with a reason, only when no refund has been paid from the money it released (the allocations come back).

### 14.11 As built (2026-11-29)
- **lib/schoolCorrections.ts** (every change in one transaction):
  - withdrawalDefault, withdraw, cancelAdmission, adjustFee, voidFeeInvoice, voidCreditNote, completeAdmission;
  - receiptUnallocated, createRefund, voidRefund.
  - The VAT share of a note is pro rata to the paisa; when the rest of the fee is credited, it takes all the VAT left.
  - A note above what is still owed releases the excess from the invoice's allocations, newest receipt first, as negative fee_allocations rows (released_by_note_id).
- **Earning (lib/feeEarning.ts):**
  - earningEnd is the last day taught for a withdrawn admission. earnedFor:
    - a withdrawn admission is frozen at its days given until its note; after the note it is the net less every note's 2350 part;
    - otherwise both parts shrink with the notes' 2350 parts.
  - advanceFeesExpected gives billed, credited (fee before VAT), credited4100 and earned.
- **The 2350 check** is billed less credited less the 4100 balance. This equals billed less the 2350 parts less what FR earned. The 4100 information line adds back the 4100 parts.
- **Posting:**
  - fee_credit_note (journal FN): Dr 2350, Dr 4100, Dr 2200, Cr 1300;
  - fee_refund (journal FD): Dr 1300, Cr 1100 or 1200/1210.
  - A voided invoice, note or refund is reversed by the usual late change (a JV reverse entry on the day of the change).
- **Rules as built** (narrower than the plan, or added):
  - **Withdraw** is allowed from the batch start until before the batch end. After the end, mark the admission completed. Before the start, cancel it.
  - **Last day taught:** from the start to today.
  - **Credit amount:** from 0 to the fee not yet credited. Another amount than the default needs a reason.
  - **A discount** after admission is at most the fee not yet credited or earned.
  - **A void of a fee invoice** is refused when money is set against it, when it has a credit note, or when any of it was earned on a past earning day.
  - **A voided withdrawal or cancel note** puts the admission back to admitted.
  - **A receipt** cannot be voided while a refund from it is in force.
  - **Refunds** are paid from today's drawer (refused if it is closed; a CV number from the drawer's series) or by cheque or online (Nabil or HBL).
  - **Refund voids** are admin only, as 14.3 says.
  - **Locks:** every note, refund and void checks the period lock on its own date. A void of an old, locked invoice is refused: use a credit note or ask the admin to reopen the day.
- **Sums that count them:**
  - Receivables: customerBalances (credited in creditNotes; refunds off received); feeInvoices (credited, outstanding); receivablesAsOf; the receipt's unallocated and the allocate route; the customer ledger lines.
  - The cash drawer: drawer refunds are money out (feeRefunds, feeRefundsTotal).
  - VAT:
    - the sales book has fee notes (negative, taxable or non-taxable) and fee invoice voids (nil in the same month, negative in a later void month);
    - the tax invoice list shows a credited invoice as "credited" (or "cancelled" for a cancel note).
- **Routes:**
  - admission changes:
    - withdraw: GET /school/enrolments/:id/withdrawal?lastDay= (the default), POST /school/enrolments/:id/withdraw;
    - POST /school/enrolments/:id/cancel, /adjust and /complete;
  - voids: POST /school/fee-invoices/:id/void, POST /school/credit-notes/:id/void;
  - lists: GET /school/credit-notes, GET /school/refundable?customerId=, GET /school/refunds;
  - refunds: POST /school/refunds, POST /school/refunds/:id/void.
  - The enrolment detail now lists its credit notes, the billed-to customer's refunds, and the amount credited.
  - A batch cannot be set to cancelled while an admission on it is still admitted.
- **Reports** (lib/reports/schoolReports.ts; admin, accountant and head barista; Excel and PDF for the admin and accountant):
  - GET /reports/fees-due?at= (aging);
  - GET /reports/fees-collected?from=&to= (by mode, released apart, refunds apart);
  - GET /reports/batch-fees?batchId=.
  - The exports are fees-due, fees-collected and batch-fees.
- **Screens:**
  - **School > Students > a student:** Withdraw, Cancel admission, Discount, Void the invoice, Mark completed, Refund; the credit notes and refunds with Print and Void.
  - **Prints:** the admission slip, the credit note and the refund voucher. The fee invoice print lists its credit notes.
  - **Report tabs:** Fees due, Fees collected and By batch, on the School page and on Reports. The Advance fees tab gains "Credited".
  - **The Cash Drawer** shows course fee refunds within "Paid out of the drawer".
- **Shortcut (known limit):** the Fees due report takes money paid and credited as it stands now, not as at the chosen day. Only the aging follows the day.

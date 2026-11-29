# Step 7: Payroll (approved 2026-11-29 with the owner's answers in section 10; built, see section 11)

Written 2026-11-29 for the owner and the accountant. Nothing here is built. The questions are in section 9; reply "as recommended" to take every recommended answer.

Every Nepal rule in section 3 is marked **UNVERIFIED**. They come from general knowledge and the step 5 research, not from the Acts or IRD and SSF notices. Each one is an editable row (like tax_rates and tds_types), and the accountant confirms or corrects it before the first payroll is approved.

## 1. What exists today, and what is missing

### 1.1 What exists
| Area | Today | Where |
|---|---|---|
| App users | username, password, role (admin, supervisor, staff, head_chef, head_barista, accountant, reception). No name, PAN, salary or join date. | `users` (lib/db/src/schema/users.ts) |
| Shifts and attendance | A weekly shift per user and day, clock-in and clock-out punches, a comment per user and day. Admin and supervisors see them. | `staff_shifts`, `attendance_punches`, `attendance_comments`; routes/staff.ts |
| Salaries in the books | Entered as an **Expense** with the category "Employee salaries and wages". It posts Dr 6000 Salaries, Cr bank or 1100 (the drawer), on the expense's day. One line per payment, with no employee and no payslip. | expense_account_map (migration 013); lib/glPosting expenseEntry |
| Costing | The menu costing spreads the month's "Employee salaries and wages" expenses over dishes as fixed cost. | lib/opcosting.ts (SALARY_CATEGORY) |
| Accounts | 6000 Salaries; 2300 Salary payable (unused); 2250 TDS payable; 1350 Advances (supplier and staff; nothing posts staff advances to it yet). No SSF or gratuity accounts. | migration 013 |
| TDS on salary | The tds_types row `salary`, 1%, payee kind employee, "first slab", UNVERIFIED. Nothing uses it. CLAUDE.md: "1% is applied to every staff member's whole salary (annual income is under NPR 10,00,000)". | migration 020; CLAUDE.md "VAT, TDS and CBMS" |
| Tax deposits | tax_payments: `tds_deposit` (Dr 2250 / Cr bank, never more than is still to deposit for the month) and `vat_payment`. The TDS payable report (5b) lists TDS from expenses and supplier payments. | routes/taxes.ts; lib/reports/tdsReport.ts |
| Ledger controls | Next-day posting by day review, late changes (reverse and repost on the day of the change), the period lock 3 days after posting, the BS month close with its blockers. | lib/glPosting.ts, lib/periodLock.ts, lib/monthClose.ts |
| P&L | The key ratios use 6000 (salaries % and prime cost %). | lib/reportLayout.ts |

### 1.2 What is missing
- **Employees:** an employee record apart from the login (name, PAN, SSF number, join date, department, bank account, how they are paid). A trainer or kitchen helper may have no login, and one login may be shared.
- **Pay:** a salary structure (basic, allowances, daily rate) and a monthly run per BS month, with a payslip for each employee.
- **Deductions:** SSF (employee share), income tax (TDS on salary) by the slabs, advances and loans, unpaid leave, and fines.
- **Additions:** overtime, the Dashain (festival) allowance and other bonuses, and tips if wanted.
- **Employer costs:** SSF (employer share, including gratuity) and a gratuity provision.
- **Postings:** salary payable, SSF payable and the staff advance sub-ledger, plus the deposits of SSF and TDS on salary.
- **Reports:** the payroll register, the SSF report, the salary section of the TDS report, and the payslips.

## 2. The proposed design (on the existing ledger)

### 2.1 Employees (not the same as app users)
- **Table employees:**
  - who they are: code (E-001), name, phone, address, citizenship number (optional), PAN;
  - employment: join date, leave date and its reason, department (kitchen, beverage, service, school, admin), designation;
  - pay: pay type monthly or daily, and how they are paid (bank: Nabil, HBL or their own bank account; or cash);
  - tax and SSF: marital status for tax (single or couple), SSF registered (yes or no) and the SSF number;
  - the optional linked user_id (only to pre-fill days from punches);
  - status: active or left.
  - An employee who leaves is kept, never deleted.
- **Salary structure** (salary_structures, effective dated: a raise is a new row from a date, never an edit):
  - monthly: basic and allowances (each named, each marked taxable or not, and whether it counts for SSF; by default only the basic does);
  - daily (part-time or trainers): a daily rate, and an optional hourly overtime rate.

### 2.2 The monthly payroll run (one per BS month)
- **Status flow:** draft → approved → paid (partly paid while some employees are unpaid). An approved run can be **reopened** before its day is locked (section 4.4).
- **Draft** (admin or accountant): the run is made for a BS month with one payslip per active employee. For each employee:
  - the days (section 6): days in the month, days payable, unpaid leave days, overtime hours;
  - the earnings: basic and allowances. A monthly employee's pay is prorated to days payable over the days in the month; a daily employee's is the daily rate × days worked. Then overtime, the festival allowance, bonus and tips, if any;
  - the deductions:
    - SSF employee share (on the SSF base);
    - income tax (TDS on salary), worked out as in 2.3;
    - an advance or loan instalment;
    - a fine (with a reason; see question 12);
    - other deductions, with a reason;
  - the employer costs: the SSF employer share (on the SSF base), and gratuity when the employee is not in SSF;
  - **net pay** = earnings − deductions. A negative net pay is refused.
- **Approve** (admin, or the accountant; question 13): the payslips are frozen (every rate used is copied onto the payslip) and the run gets its journal (section 4.1).
- **Pay:** a salary payment (by bank, cash, cheque or the cash drawer) for each employee or the whole run, with a voucher PV- (bank) or CV- (cash, the drawer's series). An employee can be paid in parts.

### 2.3 Income tax (TDS on salary)
- **The method:** the projected annual taxable income is the pay to date this fiscal year plus this month's pay × the months left. Then come the allowed deductions (the SSF contribution and any retirement contribution, up to the limit in the table). The tax uses the slabs for the employee's status (single or couple). This month's TDS is (the annual tax − the TDS already withheld this year) ÷ the months left, rounded to the rupee, so the year comes out exact in Ashadh.
- **The slabs:** the slabs, the deduction limits and the SST rule come from an editable table income_tax_slabs, one row per fiscal year, status and slab (section 3). The 1% `salary` row in tds_types stays as the fallback: with no slab table confirmed for the year, every payslip takes 1% of the taxable pay, as CLAUDE.md says today.
- **Recommended default:** the slab method, with the 2083/84 slabs that the accountant confirms. For LHC's 5 staff it gives the same 1% while each earns under the first slab (question 6).

### 2.4 Advances and loans
- **Table staff_advances:** the employee, date, amount, paid from (bank, cash or drawer), the monthly instalment, the reason, and the status (open or settled). A loan is an advance with a longer instalment plan.
- **When an advance is given:** Dr 1350 Advances (on the employee) / Cr bank or 1100. It posts on its own day (source staff_advance). A drawer advance counts as money out of the drawer that day.
- **Recovery:** each payslip deducts the instalment, which the payroll can change with a reason. The balance owed shows on the payslip.

### 2.5 Additions
- **Overtime:** hours × the hourly rate × the multiplier (1.5 by default, editable, UNVERIFIED). The hourly rate is the basic ÷ the days in the month ÷ 8 hours, unless the employee has their own rate.
- **The festival (Dashain) allowance:** the run for the month the admin chooses (usually Ashwin or Kartik) adds one month's basic per employee by default, prorated for less than a year of service (section 3). It can be changed with a reason.
- **Other bonus:** an amount per employee, with a reason (admin).
- **Tips:** only if the owner wants it (question 9). If so, a tips pool per month is entered with the cash counted. It is shared by days worked or by a weight per employee, and is not LHC's income: Dr 2390 Tips payable (filled when tips are collected) / Cr 2300.

### 2.6 Employer costs
- **The SSF employer share** on the SSF base. Part of it is the gratuity (section 3).
- **Gratuity for an employee not in SSF:** a monthly provision of 8.33% of the basic (UNVERIFIED), booked as Dr 6060 Gratuity / Cr 2330 Gratuity payable, and paid when the employee leaves after the qualifying service.

## 3. Nepal rules (all UNVERIFIED, all editable rows)
Each rule is a row in a small table (payroll_rules, plus income_tax_slabs), with effective dates, a note, "set by" and the accountant's confirmation, like tds_types. A payroll that uses a rule the accountant has not confirmed shows a warning and needs the confirmation before approval (question 14).

| # | Rule | Proposed default | UNVERIFIED notes | Accountant must confirm |
|---|---|---|---|---|
| N1 | SSF contribution | 31% of the basic: employee 11%, employer 20% | The split usually quoted for the Contribution-based Social Security Act 2074. | Yes |
| N2 | What the 31% funds | Of the 20% employer share: 8.33% gratuity and the rest to medical, accident, dependent and retirement schemes | The scheme split matters only for the SSF report's columns, not for the posting. | Yes (only for the report) |
| N3 | Is SSF mandatory for LHC | Yes: all private employers must register with the SSF, and the Labour Act 2074 links gratuity, PF and insurance to it | Enforcement and deadlines have moved several times. | Yes, and LHC's registration status (question 4) |
| N4 | The SSF base | The basic only | Some sources include some allowances. | Yes |
| N5 | SSF deposit day | Within 15 days after the end of each BS month | | Yes |
| N6 | Income-tax slabs, resident individual, single (annual, NPR) | 2083/84 as the step 5 research found it (R12): 1% up to 10,00,000. The higher slabs follow the budget: 10%, 20%, 30%, 36% and 39%. | The step 5 source (nepacalc) has 1% up to 10 lakh from 2083/84. Earlier years had 5 lakh (single) and 6 lakh (couple). The higher slab bounds must be read from the Finance Act 2083. | Yes, every row |
| N7 | Slabs, couple | As single, with the couple's first slab (the Finance Act value) | Must be read from the Finance Act. | Yes |
| N8 | The 1% SST (social security tax) | The first slab's 1% is the SST. It is waived for an employee contributing to the SSF. | If LHC's staff join the SSF, their first-slab tax may become 0%. This conflicts with CLAUDE.md's "1% on every staff member" (question 6). | Yes, this decides 1% or 0% |
| N9 | Deductions from taxable income | The SSF and retirement contribution, up to the lesser of 1/3 of the income or the limit in the table (Rs 5,00,000 proposed); insurance premium limits as the Act says | The limits change with the Finance Act. | Yes |
| N10 | TDS on salary, deposit and e-TDS | By the 25th of the next BS month (step 5 research R13) | | Yes |
| N11 | The festival allowance | One month's basic a year, paid before the main festival, prorated for less than a year's service | Labour Act 2074, as commonly summarised. | Yes |
| N12 | Gratuity (not in SSF) | 8.33% of the basic each month (one month a year), from day one | The older rule paid it only after some years of service. | Yes |
| N13 | Overtime | 1.5 × the hourly rate; at most 4 hours a day and 24 a week (a warning, not a block) | | Yes |
| N14 | Minimum wage | A warning when the basic plus dearness allowance is below the government minimum (a setting, empty until entered) | The amount changes every two years. | Yes, the amount |
| N15 | Leave | Home leave 1 day per 20 days worked; sick leave 12 days a year, paid; unpaid leave deducted | Used only to explain unpaid days. No leave balances are built in step 7 (question 10). | Yes |

## 4. Accounting entries

### 4.1 The payroll journal
- **Source:** payroll_run, journal type PY. It is dated the last day of the BS month and made on approval, with one entry per run.
- **Debits:**
  - Dr 6000 Salaries and wages (cafe staff) and Dr 6010 Trainer salaries (school; a new account so the school's cost is apart): the gross earnings by department;
  - Dr 6050 Employer SSF contribution (new): the employer share;
  - Dr 6060 Gratuity (new), only for employees not in SSF;
  - Dr 6070 Staff bonus and festival allowance (new), or inside 6000 (question 11).
- **Credits:**
  - Cr 2300 Salary payable (on the employee): the net pay;
  - Cr 2310 SSF payable (new): employee plus employer share;
  - Cr 2250 TDS payable (on the employee, TDS type `salary`). Recommended: one 2250 account, so the 5b deposit voucher and its limit keep working, with salary shown as its own section in the TDS report;
  - Cr 1350 Advances (on the employee): the instalments recovered;
  - Cr 2330 Gratuity payable (new): employees not in SSF.
- **Sub-ledger:** journal_lines gains employee_id (like customer_id and supplier_id), so 2300 and 1350 are per employee.

### 4.2 Paying the salaries
- **Bank or cheque:** Dr 2300 (employee) / Cr 1200 or 1210, voucher PV-.
- **Cash from the drawer:** Dr 2300 / Cr 1100, voucher CV- (the drawer's series). It counts as money out of that day's drawer and is refused if the drawer day is closed.
- **Source:** salary_payment, journal type **PP**. SP is already the supplier payments' journal, and journal types never share a document series (the 6a-fix rule).
- **An employee paid before approval** is an advance (2.4), recovered on the payslip.

### 4.3 Deposits (the tax_payments voucher)
- **TDS on salary:** the existing tds_deposit voucher (Dr 2250 / Cr bank) for the BS month. Its limit (never more than is still to deposit) counts payroll TDS too.
- **SSF:** a new kind `ssf_deposit` on tax_payments (Dr 2310 / Cr bank), with the SSF receipt reference. It is never more than 2310 still owes for that month.

### 4.4 When it posts and how a mistake is corrected
- **The month-end day:** posting the last day of a BS month needs that month's payroll approved. It is a blocker in the day review. The admin can tick "no payroll this month" with a reason.
- **Payments, advances and deposits** post on their own day, like other documents.
- **Before the month-end day is posted:** reopen the run (back to draft), edit, and approve again. The journal is made again.
- **After it is posted but before the lock:** reopen and approve again. The late change reverses the posted PY entry and posts the corrected one on the day of the change, like every other source.
- **After the lock or the month close:**
  - the run is never rewritten;
  - the correction is an adjustment line on the next month's payslip ("arrears" or "recovery"), with a reason;
  - TDS and SSF for the past month are corrected the same way. The accountant files the revised return himself.
- **A payslip already paid** cannot be reopened, apart from adding an arrears or recovery line in the next run.
- **The month close** adds blockers:
  - the month's payroll is approved (or marked "no payroll");
  - the payroll register equals the PY entry;
  - 2300 per employee equals net pay less what was paid.
  - It is an information line (not a blocker) when SSF and TDS for the month are not yet deposited, since their deadlines are later.

### 4.5 Balance Sheet effect
- **Liabilities:**
  - 2300 Salary payable (net pay not yet paid);
  - 2310 SSF payable and 2250 TDS payable (until deposited);
  - 2330 Gratuity payable (staff not in SSF).
- **Assets:** 1350 Advances (staff advances and loans still to recover).
- **Expenses** reach the P&L in the month of the payroll, not the month of the payment. Today they are booked when the expense is paid.

### 4.6 What changes for the old way
- **The expense category** "Employee salaries and wages" stops for new expenses dated on or after the first payroll month, so salaries are never booked twice. Older expenses keep their postings.
- **Menu costing** (lib/opcosting.ts) reads the month's gross salaries and employer costs from approved payroll runs instead of that category (with the old expenses for earlier months).
- **The P&L ratios** (salaries % and prime cost %) include 6000, 6010, 6050, 6060 and 6070.

## 5. Screens, roles and privacy

### 5.1 Who sees what
| Role | Payroll |
|---|---|
| Admin | Everything: employees, salaries, runs, approval, payments, reports |
| Accountant | Everything except creating or editing salary structures and fines (view only), if the owner prefers (question 13) |
| Supervisor, head chef, head barista, staff, reception | Nothing. No salary figure on any screen. Shifts and punches stay as they are today. |

### 5.2 Screens (a new Payroll page, admin and accountant only)
- **Employees:** the list, add or edit, the salary structure history, advances and loans, leaving.
- **Payroll:** choose the BS month, then the draft grid (one row per employee: days, earnings, deductions, net). Notes and the warnings (unconfirmed rule, minimum wage, overtime above the limit) show here, with Approve, Reopen and Pay.
- **Payslip print** (one or all), in the 4c header style: the employee, PAN and SSF number, the month in BS, days, each earning and deduction, the employer SSF (for information), the advance balance, the net pay, how it was paid, and signatures.
- **Reports** (on the Payroll page and Reports, with Excel and PDF through the 4c builders):
  - the payroll register (each employee and month, the totals by department);
  - the SSF report (each employee: SSF number, base, employee and employer shares; what was deposited and what is left; the deadline reminder);
  - TDS on salary (each employee: PAN, taxable pay, TDS this month and this year; deposited and left);
  - the salary section of the 5b TDS payable report;
  - the advances ledger.
- **Drill-down:** payroll_run opens the register for its month; salary_payment, staff_advance and ssf_deposit open their vouchers.

### 5.3 Privacy
- **The ledger reports** (Day Book, General Ledger, statements) are already admin and accountant only. They show the PY entry by department total; per-employee figures appear only on the 2300 and 1350 sub-ledger lines.
- **The school reports** the head barista sees never show trainer salaries.
- **The owner live view** (roadmap 8) shows only the month's total staff cost and salaries % of sales, never a person's pay.
- **Exports** carry the employee's name only on the payroll reports, which are admin and accountant only.
- **The API** removes salary fields for every other role (like hideCosts).

## 6. Attendance
- **The minimum per employee per month:** days payable, unpaid leave days and overtime hours, entered by the admin or accountant on the payroll grid.
- **The punches** exist only for app users, not every employee has a login, and nothing checks them for payroll use.
- **Recommended:** enter the days by hand in step 7. For an employee linked to a user, show the punched days as a hint beside the entry (read only), never as the source. A full attendance module (leave balances, approvals, late marks) waits until the owner asks.

## 7. Migration 029 (idempotent)
- **New tables:**
  - employees;
  - salary_structures (with salary_allowances);
  - payroll_runs (BS year and month, status, approved_by and approved_at, the "no payroll" note);
  - payslips (the frozen figures and rates per employee per run), with payslip_lines (each earning and deduction: kind, label, amount, the reason);
  - staff_advances;
  - salary_payments;
  - payroll_rules and income_tax_slabs (the researched starting values from section 3, all unconfirmed).
- **Changes to existing tables:**
  - journal_lines: + employee_id;
  - tax_payments: the kind may also be ssf_deposit (+ ssf_reference).
- **New accounts:** 6010 Trainer salaries, 6050 Employer SSF contribution, 6060 Gratuity, 6070 Staff bonus and festival allowance (question 11), 2310 SSF payable, 2330 Gratuity payable, 2390 Tips payable (only if question 9 is yes).
- No existing row changes.

## 8. Tests (PGlite, like steps 5 and 6)
- **A monthly employee in SSF:** basic 20,000, allowance 3,000, 2 unpaid days in a 30-day month: gross prorated, SSF 11% of the prorated basic, employer 20%, the TDS by the slab table. The journal lines balance; 2300 equals the net.
- **A daily trainer:** 12 days × Rs 1,500 posts to 6010.
- **Not in SSF:** gratuity 8.33% to 6060 / 2330.
- **The slabs:** an employee crossing a slab mid-year; the year's TDS exact in Ashadh; the fallback 1% when no slab is confirmed.
- **Advances:** an advance from the drawer counts in the drawer and posts to 1350; the instalment recovers it; the balance shows on the payslip.
- **Festival allowance:** one month's basic, prorated for a new joiner.
- **Approval:** the month-end day cannot post without an approved run (or "no payroll"). Reopening before the lock gives a reversal and repost; after the lock it is refused, and the arrears line in the next run works.
- **Payments:** a bank and a drawer payment, part payment, and 2300 per employee.
- **Deposits:** TDS (within the 5b limit, with the salary TDS included); SSF (never more than owed).
- **Reports and checks:** the register, SSF and TDS-on-salary reports and exports; the month close blockers; the TB, P&L and BS agree; the P&L ratios include the new accounts.
- **Privacy:** 403 for every role but admin and accountant on every payroll route; salary fields are absent from every other API answer.
- **The old category:** a salary expense dated after the first payroll month is refused.
- **Migration 029** runs twice. Every earlier test passes unchanged.

## 9. Questions for the owner (recommended answers first; reply "as recommended" to take them all)
1. **How many staff, and who?** Recommended: enter the 5 staff CLAUDE.md mentions, plus the trainers if they are paid by LHC. Please give each one's department, pay type and basic when you enter them; I don't need them in this reply.
2. **Monthly or daily pay?** Recommended: monthly for the 5 cafe staff, daily (per teaching day) for the trainers. Both are supported.
3. **Is the owner on payroll?** Recommended: no. The owner's money is drawings (3100), never salary, as today.
4. **SSF status:** is LHC registered with the SSF, and are the staff enrolled? Recommended: build SSF from the start, with a per-employee "SSF registered" switch. Until LHC registers, every employee is off and gratuity is provided instead (N12). Please tell us the registration status.
5. **Advances and loans now:** recommended: enter any open staff advance as an opening advance (Dr 1350 / Cr 3050 Opening balance equity, as for other opening balances), with its monthly instalment.
6. **TDS on salary: slabs or a flat 1%?** Recommended: the slab table, which gives 1% while pay is under the first slab, as today. The accountant must also decide whether the 1% SST is waived for SSF contributors (N8). If it is, enrolled staff pay 0% in the first slab.
7. **Overtime:** recommended: allowed, entered as hours on the payroll grid at 1.5 × the hourly rate, with a warning above 4 hours a day or 24 a week.
8. **Dashain bonus:** recommended: one month's basic, prorated, added in the Ashwin run (the month before Dashain), changeable per employee with a reason.
9. **Tips:** recommended: not in payroll for now. Tips are not LHC's income, and there is no tips collection in the app. If you later want tips shared through payroll, it is an addition from a tips pool.
10. **Leave:** recommended: no leave balances in step 7. Unpaid days are entered by hand; leave tracking can come later.
11. **Bonus account:** recommended: a separate 6070 Staff bonus and festival allowance, so the P&L shows it apart. It still counts in the salaries ratio.
12. **Fines:** recommended: allowed only by the admin, with a reason, and printed on the payslip (the accountant to check they are lawful).
13. **Who approves:** recommended: the admin approves; the accountant prepares the draft, records payments and deposits, and sees everything. The salary structures are edited by the admin only.
14. **Unconfirmed rules:** recommended: the first payroll cannot be approved until the accountant has confirmed every rule it uses (SSF rates, the slabs, the festival rule). After that, a changed rule needs confirming again, as for tds_types.
15. **The first payroll month:** recommended: Poush 2083 (from 2026-12-16, the ledger start), entered after it ends. From that month, the expense category "Employee salaries and wages" is closed for new salary expenses.
16. **Department of each employee for the P&L:** recommended: cafe staff to 6000 and trainers to 6010, with the department shown in the payroll register only. 6000 is not split further, so the P&L stays as it is.

## 10. The owner's answers (2026-11-29)
1. **Staff:** there could be more than 5. The design has no fixed number, and employees are added on the Employees screen.
2. **Monthly pay for everyone,** trainers included. There is no daily-rate pay type, and trainers post to 6010.
3. **The owner is not on payroll:** drawings (3100), as recommended.
4. **LHC is not registered with the SSF.** SSF is built with a per-employee switch that stays off, so no SSF is deducted or deposited. Every employee gets the gratuity provision instead (8.33% of the basic, rule N12, UNVERIFIED).
5. Open staff advances are entered as opening advances, as recommended.
6. **TDS on salary:** the slab table, as recommended. The N8 waiver applies only to SSF contributors, so with no one in SSF every employee pays the first-slab 1%, matching CLAUDE.md.
7. **Overtime is priced by LHC.** Each payslip takes overtime hours × an overtime rate entered on it (the employee's default OT rate pre-fills). There is no statutory multiplier, no hours limit and no rule N13.
8. to 16. As recommended:
   - the Dashain allowance is one month's basic, prorated, in the Ashwin run;
   - no tips;
   - no leave balances;
   - a 6070 bonus account;
   - fines are admin only, with a reason;
   - the admin approves and edits salaries, and the accountant prepares drafts and records payments and deposits;
   - unconfirmed rules block approval;
   - the first payroll month is Poush 2083;
   - cafe staff post to 6000 and trainers to 6010.

## 11. As built (2026-11-29)
- **Migration 029:**
  - new tables: employees, salary_structures, payroll_runs, payslips, staff_advances, salary_payments, payroll_rules, income_tax_slabs;
  - journal_lines: + employee_id;
  - tax_payments: the kind may be ssf_deposit;
  - accounts 2310, 2330, 6010, 6050, 6060, 6070. No 2390, since there are no tips.
- **lib/payrollRules.ts** (pure): proration by days employed less unpaid days, overtime = hours × the rate entered, SSF, gratuity, and TDS by the slabs.
  - **The TDS projection:** this month's regular pay is projected for the months left. Overtime counts as regular pay, while the festival allowance, bonus and arrears count once.
  - **Rounding:** TDS is rounded to the rupee, and in Ashadh to the paisa.
  - **Fallback:** with no slab for the fiscal year, the flat tds_types `salary` rate applies.
  - **Higher incomes:** above the last slab, approval is refused until the accountant adds the higher slabs.
- **lib/payroll.ts:**
  - **The draft** (createRun) has one payslip per employee employed in the month, with defaults: the employee's OT rate, the advance instalments (capped at what is owed) and the festival allowance when asked for;
  - **edits:** updatePayslip, where a fine is admin only and each bonus, arrears, fine or other deduction needs a reason; refreshRun recalculates after a salary, rule or slab change;
  - **approve:** approveRun is admin only. It is refused with any payslip error, or while a rule the run uses is unconfirmed. It freezes the journal on the run;
  - **reopen:** reopenRun is admin only, with a reason, and refused once a salary is paid. The posted journal stays until the run is approved again; then the late change reverses and reposts;
  - **no payroll:** markNoPayroll is admin only, with a reason;
  - **money:** paySalary (PV for bank and cheque, CV for the drawer), giveAdvance (CV, PV, or an opening advance against 3050), voidAdvance (refused once recovered), ssfToDeposit;
  - **checks:** payrollStatus (used by the month-end posting and the month close), and the salary expense guard.
- **The journal (PY),** dated the month's last day:
  - debits: 6000 (cafe) and 6010 (school), the gross less the festival allowance and bonus; 6070 the festival allowance and bonus; 6050 the employer SSF; 6060 the gratuity;
  - credits: 2300 the net pay, 2250 the TDS, 1350 the advances recovered and 2330 the gratuity, each on the employee; 2310 the SSF; 4200 the fines and other deductions.
  - **Choice to confirm:** I booked fines to 4200 Other income. The accountant should confirm this.
- **Other journals:**
  - salary payments (PP): Dr 2300 / Cr 1100 or the bank;
  - advances (AD): Dr 1350 / Cr 1100, the bank or 3050;
  - SSF deposit (TJ, on the TX voucher): Dr 2310 / Cr bank.
- **The rest of the system:**
  - **Posting and closing:** the last day of a BS month does not post until its payroll is approved or marked "no payroll", and the month close checks the same. Neither applies when nobody was employed in the month.
  - **Cash drawer:** it counts drawer salaries and advances.
  - **TDS:** the TDS payable report and the TDS deposit limit include salary TDS.
  - **Reports:** the P&L places 6010, 6050, 6060 and 6070, and the salaries ratio includes them. The Balance Sheet places 2310 and 2330.
  - **Costing:** menu costing takes approved payroll as the salary cost.
  - **The old expense category:** a salary expense dated on or after the first payroll month is refused, and copy-recurring skips it.
- **Routes:** /payroll/*, for the admin and accountant only. Reports:
  - GET /payroll/register?month= (the register);
  - /payroll/reports/salary-tds;
  - /payroll/reports/ssf.
  - Exports: payroll-register, salary-tds, ssf.
- **Screens:** the Payroll page (sidebar, admin and accountant) has the tabs Payroll, Employees, Advances, TDS and SSF, and Rules. The payroll grid is edited inline, with one payslip print or all. The Cash Drawer shows salary and advance cash.
- **Not built:**
  - arrears for an earlier month are typed in as an amount with a reason (not worked out);
  - gratuity is paid on leaving with a JV by the accountant;
  - no attendance hint from punches (days are typed);
  - no leave balances.

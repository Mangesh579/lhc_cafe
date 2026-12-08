// Step 7: the payroll reports (docs/specs/step7-payroll.md 5.2), admin and accountant only. Read-only.
//   register:   each payslip of a BS month, the totals by department, and the check against the posted PY entry
//   salary TDS: each employee's taxable pay and TDS this month and this fiscal year; the month's deposit position
//   SSF:        each employee in SSF with the base and both shares; deposited and left; the deadline reminder
import { db } from "@workspace/db";
import { sql, type SQL } from "drizzle-orm";
import { bsMonthRange, bsLabel, adOfBs, fiscalLabel } from "../fiscal";
import { paisa } from "../reportFormat";
import { tdsToDeposit } from "./tdsReport";
import { ssfToDeposit } from "../payroll";
import { LHC } from "../books"; // H2b slice 1: LHC's figures only

const rows = async (q: SQL): Promise<any[]> => ((await db.execute(q)) as any).rows;
const num = (v: unknown) => parseFloat(String(v ?? 0)) || 0;
const dayOf = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);
const sum = (list: any[], k: string) => paisa(list.reduce((t, x) => t + (x[k] ?? 0), 0));
const MONEY = ["basic", "earnedBasic", "allowances", "otAmount", "festival", "bonus", "arrears", "gross", "taxable", "ssfEmployee", "ssfEmployer", "gratuity", "tds", "advanceRecovery", "fine", "otherDeduction", "net", "paid"];

export async function payrollRegister(y: number, m: number) {
  const range = bsMonthRange(y, m);
  const [run] = await rows(sql`SELECT * FROM payroll_runs WHERE bs_year = ${y} AND bs_month = ${m}`);
  const list = run ? (await rows(sql`SELECT p.*, e.code, e.name, e.pan, e.designation,
      (SELECT COALESCE(sum(s.amount), 0) FROM salary_payments s WHERE s.run_id = p.run_id AND s.employee_id = p.employee_id AND s.status = 'active') AS paid
    FROM payslips p JOIN employees e ON e.id = p.employee_id WHERE p.run_id = ${run.id} ORDER BY e.code`)).map(p => {
      const o: Record<string, any> = { payslipId: Number(p.id), employeeId: Number(p.employee_id), code: p.code, name: p.name, pan: p.pan ?? null, designation: p.designation ?? null, department: p.department,
        daysInMonth: Number(p.days_in_month), daysEmployed: num(p.days_employed), unpaidDays: num(p.unpaid_days), otHours: num(p.ot_hours), otRate: num(p.ot_rate),
        bonusReason: p.bonus_reason, arrearsReason: p.arrears_reason, fineReason: p.fine_reason, otherReason: p.other_reason, detail: p.detail ?? {} };
      for (const k of MONEY) o[k] = paisa(num(p[k.replace(/[A-Z]/g, c => `_${c.toLowerCase()}`)]));
      o.owed = paisa(o.net - o.paid);
      return o;
    }) : [];
  const departments = [...new Set(list.map(l => l.department))].sort().map(d => { const ls = list.filter(l => l.department === d); return { department: d, count: ls.length, gross: sum(ls, "gross"), net: sum(ls, "net") }; });
  const totals = Object.fromEntries(MONEY.concat("owed").map(k => [k, sum(list, k)]));
  // the PY entry in force for this run (posted figures), against the payslips
  const [je] = run ? await rows(sql`SELECT je.entry_no, je.entry_date, COALESCE(sum(jl.debit), 0) AS dr FROM journal_entries je JOIN journal_lines jl ON jl.entry_id = je.id
    WHERE je.book = ${LHC} AND je.source_type = 'payroll_run' AND je.source_id = ${run.id} AND je.kind = 'post' AND NOT EXISTS (SELECT 1 FROM journal_entries r WHERE r.book = je.book AND r.reverses_entry_id = je.id)
    GROUP BY je.id ORDER BY je.id DESC LIMIT 1`) : [];
  const cost = paisa(totals.gross + totals.ssfEmployer + totals.gratuity);
  return { year: y, month: m, label: range.label, from: range.fromDay, to: range.toDay,
    run: run ? { id: Number(run.id), status: run.status, approvedBy: run.approved_by, approvedAt: run.approved_at, note: run.note, festival: !!run.festival, posted: !!run.journal } : null,
    list, departments, totals, cost,
    posted: je ? { entryNo: je.entry_no, day: dayOf(je.entry_date), debits: paisa(num(je.dr)) } : null };
}

export async function salaryTds(y: number, m: number) {
  const range = bsMonthRange(y, m);
  const fy = fiscalLabel(new Date(`${range.toDay}T06:00:00Z`));
  const list = (await rows(sql`SELECT e.id, e.code, e.name, e.pan, e.tax_status, p.taxable, p.tds, p.detail, r.to_day,
      (SELECT COALESCE(sum(q.taxable), 0) FROM payslips q JOIN payroll_runs x ON x.id = q.run_id WHERE q.employee_id = e.id AND x.journal IS NOT NULL AND x.to_day <= r.to_day AND x.to_day >= ${fyStart(range.toDay)}) AS ytd_taxable,
      (SELECT COALESCE(sum(q.tds), 0) FROM payslips q JOIN payroll_runs x ON x.id = q.run_id WHERE q.employee_id = e.id AND x.journal IS NOT NULL AND x.to_day <= r.to_day AND x.to_day >= ${fyStart(range.toDay)}) AS ytd_tds
    FROM payslips p JOIN payroll_runs r ON r.id = p.run_id JOIN employees e ON e.id = p.employee_id
    WHERE r.bs_year = ${y} AND r.bs_month = ${m} AND r.status = 'approved' ORDER BY e.code`)).map(x => ({ employeeId: Number(x.id), code: x.code, name: x.name, pan: x.pan ?? null, taxStatus: x.tax_status,
      taxable: paisa(num(x.taxable)), tds: paisa(num(x.tds)), ytdTaxable: paisa(num(x.ytd_taxable)), ytdTds: paisa(num(x.ytd_tds)), method: (x.detail?.tax?.method as string) ?? null, noPan: !x.pan }));
  const dep = await tdsToDeposit(y, m);
  const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1, due = adOfBs(ny, nm, 25);
  return { year: y, month: m, label: range.label, fiscalYear: fy, list, totals: { taxable: sum(list, "taxable"), tds: sum(list, "tds") },
    deposit: { ...dep, note: "TDS on salary is deposited with the other TDS of the month, on one TDS deposit voucher (Chart of Accounts > Taxes)." },
    due: { day: due, dayBs: bsLabel(due), text: `Due by the 25th of ${bsMonthRange(ny, nm).label} (${bsLabel(due)}), as a reminder (UNVERIFIED).` } };
}
// The fiscal year's first day (Shrawan 1) for a day
function fyStart(day: string) {
  const [y] = fiscalLabel(new Date(`${day}T06:00:00Z`)).split("/").map(Number);
  return bsMonthRange(y, 4).fromDay;
}

export async function ssfReport(y: number, m: number) {
  const range = bsMonthRange(y, m);
  const list = (await rows(sql`SELECT e.id, e.code, e.name, e.ssf_no, p.earned_basic, p.ssf_employee, p.ssf_employer
    FROM payslips p JOIN payroll_runs r ON r.id = p.run_id JOIN employees e ON e.id = p.employee_id
    WHERE r.bs_year = ${y} AND r.bs_month = ${m} AND r.status = 'approved' AND (p.ssf_employee > 0 OR p.ssf_employer > 0) ORDER BY e.code`))
    .map(x => ({ employeeId: Number(x.id), code: x.code, name: x.name, ssfNo: x.ssf_no ?? null, base: paisa(num(x.earned_basic)), employee: paisa(num(x.ssf_employee)), employer: paisa(num(x.ssf_employer)),
      total: paisa(num(x.ssf_employee) + num(x.ssf_employer)) }));
  const [g] = await rows(sql`SELECT count(*)::int AS n FROM employees WHERE ssf_registered`);
  const deposits = (await rows(sql`SELECT * FROM tax_payments WHERE kind = 'ssf_deposit' AND status = 'active' AND bs_year = ${y} AND bs_month = ${m} ORDER BY id`))
    .map(d => ({ id: Number(d.id), voucherNo: d.voucher_no, day: dayOf(d.payment_date), amount: paisa(num(d.amount)), bankAccount: d.bank_account, reference: d.reference }));
  const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1, due = adOfBs(ny, nm, 15);
  return { year: y, month: m, label: range.label, list, registered: Number(g?.n ?? 0),
    note: Number(g?.n ?? 0) === 0 ? "No employee is registered with the SSF (LHC is not registered yet): gratuity is provided instead." : null,
    totals: { base: sum(list, "base"), employee: sum(list, "employee"), employer: sum(list, "employer"), total: sum(list, "total") },
    deposits, ...(await ssfToDeposit(y, m)),
    due: { day: due, dayBs: bsLabel(due), text: `Due within 15 days after the month (${bsLabel(due)}), as a reminder (UNVERIFIED).` } };
}

// Step 7: payroll on the ledger (docs/specs/step7-payroll.md). Runs, payslips, the frozen journal, payments, advances,
// SSF and the checks the posting and the month close use. Every change runs in the caller's transaction.
import { db, employeesTable, salaryStructuresTable, payrollRunsTable, payslipsTable, staffAdvancesTable, salaryPaymentsTable, payrollRulesTable, incomeTaxSlabsTable, tdsTypesTable } from "@workspace/db";
import { and, eq, lte, desc, asc, inArray, sql } from "drizzle-orm";
import { bsMonthRange, fiscalLabel, nextVoucherNumber } from "./fiscal";
import { round2 } from "./payments";
import { nepalDay } from "./ledgerData";
import { computePayslip, festivalDefault, monthsLeftInFy, type Rules, type Slab } from "./payrollRules";

const num = (v: unknown) => parseFloat(String(v ?? 0)) || 0;
const idOrZero = (v: unknown) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : 0; }; // NaN in a query crashed it
const dayOf = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);
export class PayrollError extends Error { constructor(public status: number, message: string) { super(message); } }
const fail = (status: number, msg: string): never => { throw new PayrollError(status, msg); };
export const SALARY_ACCOUNT = (department: string) => (department === "school" ? "6010" : "6000");
export const DEPARTMENTS = ["kitchen", "beverage", "service", "school", "admin"] as const;

export async function rulesOf(ex: any = db) {
  const rows = await ex.select().from(payrollRulesTable);
  const rules: Rules = Object.fromEntries(rows.map((r: any) => [r.code, r.value == null ? null : num(r.value)]));
  return { rules, rows: rows as any[] };
}
export async function slabsOf(fiscalYear: string, status: string, ex: any = db) {
  return (await ex.select().from(incomeTaxSlabsTable).where(and(eq(incomeTaxSlabsTable.fiscalYear, fiscalYear), eq(incomeTaxSlabsTable.taxStatus, status))).orderBy(asc(incomeTaxSlabsTable.seq))) as any[];
}
const fyOf = (toDay: string) => fiscalLabel(new Date(`${toDay}T06:00:00Z`));

export async function structureOn(employeeId: number, day: string, ex: any = db) {
  const [s] = await ex.select().from(salaryStructuresTable).where(and(eq(salaryStructuresTable.employeeId, employeeId), lte(salaryStructuresTable.effectiveFrom, day)))
    .orderBy(desc(salaryStructuresTable.effectiveFrom)).limit(1);
  return s ? { basic: num(s.basic), allowances: ((s.allowances ?? []) as any[]).map(a => ({ name: String(a.name), amount: num(a.amount), taxable: a.taxable !== false })) } : null;
}

// What an employee still owes on advances: given (active) less recovered on approved payslips (other than one run)
export async function advanceOwed(employeeId: number, exceptRunId: number | null, ex: any = db) {
  const [g] = (await ex.execute(sql`SELECT COALESCE(sum(amount), 0) AS n, COALESCE(sum(instalment), 0) AS inst FROM staff_advances WHERE employee_id = ${employeeId} AND status = 'active'`)).rows;
  const [r] = (await ex.execute(sql`SELECT COALESCE(sum(p.advance_recovery), 0) AS n FROM payslips p JOIN payroll_runs r ON r.id = p.run_id
    WHERE p.employee_id = ${employeeId} AND r.journal IS NOT NULL AND r.id <> ${exceptRunId ?? 0}`)).rows;
  return { owed: round2(num(g?.n) - num(r?.n)), instalments: round2(num(g?.inst)) };
}

// This fiscal year's approved payslips before this month: taxable pay, TDS and retirement contributions
async function ytdOf(employeeId: number, run: { id: number; toDay: string }, ex: any) {
  const fy = fyOf(run.toDay);
  const list = (await ex.execute(sql`SELECT p.taxable, p.tds, p.ssf_employee, p.ssf_employer, r.to_day FROM payslips p JOIN payroll_runs r ON r.id = p.run_id
    WHERE p.employee_id = ${employeeId} AND r.journal IS NOT NULL AND r.id <> ${run.id} AND r.to_day < ${run.toDay}`)).rows.filter((x: any) => fyOf(dayOf(x.to_day)) === fy);
  return { ytdTaxable: round2(list.reduce((t: number, x: any) => t + num(x.taxable), 0)), ytdTds: round2(list.reduce((t: number, x: any) => t + num(x.tds), 0)),
    ytdRetirement: round2(list.reduce((t: number, x: any) => t + num(x.ssf_employee) + num(x.ssf_employer), 0)) };
}

const EDITABLE = ["unpaidDays", "otHours", "otRate", "festival", "bonus", "bonusReason", "arrears", "arrearsReason", "fine", "fineReason", "otherDeduction", "otherReason", "advanceRecovery"] as const;
const ADMIN_ONLY = ["fine", "fineReason"];

// Work a payslip out again from its editable fields, the employee, the structure, the rules and the year to date
async function computeFor(ex: any, run: any, emp: any, edits: Record<string, any>) {
  const st = await structureOn(emp.id, dayOf(run.toDay), ex);
  const { rules } = await rulesOf(ex);
  const slabs = await slabsOf(fyOf(dayOf(run.toDay)), emp.taxStatus, ex);
  const [flat] = await ex.select().from(tdsTypesTable).where(eq(tdsTypesTable.code, "salary"));
  const adv = await advanceOwed(emp.id, run.id, ex);
  const ytd = await ytdOf(emp.id, { id: run.id, toDay: dayOf(run.toDay) }, ex);
  const c = computePayslip({
    from: dayOf(run.fromDay), to: dayOf(run.toDay), bsMonth: run.bsMonth, joinDate: dayOf(emp.joinDate), leaveDate: emp.leaveDate ? dayOf(emp.leaveDate) : null,
    basic: st?.basic ?? 0, allowances: st?.allowances ?? [], unpaidDays: num(edits.unpaidDays),
    otHours: num(edits.otHours), otRate: num(edits.otRate), festival: num(edits.festival), bonus: num(edits.bonus), arrears: num(edits.arrears),
    fine: num(edits.fine), otherDeduction: num(edits.otherDeduction), advanceRequested: num(edits.advanceRecovery), advanceOwed: adv.owed,
    ssfRegistered: !!emp.ssfRegistered, rules,
    tax: { slabs: slabs.length ? slabs.map(s => ({ upto: s.upto == null ? null : num(s.upto), rate: num(s.rate) })) as Slab[] : null, fallbackRate: flat ? num(flat.rate) : 0, ...ytd },
  });
  if (!st) c.errors.push(`${emp.name} has no salary structure in force on ${dayOf(run.toDay)}.`);
  return { c, st, adv, slabs, rules };
}
const rowOf = (c: ReturnType<typeof computePayslip>, st: any, e: Record<string, any>) => ({
  daysInMonth: c.daysInMonth, daysEmployed: String(c.daysEmployed), unpaidDays: String(c.unpaidDays), basic: String(st?.basic ?? 0), earnedBasic: String(c.earnedBasic), allowances: String(c.allowances),
  otHours: String(num(e.otHours)), otRate: String(num(e.otRate)), otAmount: String(c.otAmount), festival: String(num(e.festival)), bonus: String(num(e.bonus)), bonusReason: e.bonusReason ?? null,
  arrears: String(num(e.arrears)), arrearsReason: e.arrearsReason ?? null, gross: String(c.gross), taxable: String(c.taxable),
  ssfEmployee: String(c.ssfEmployee), ssfEmployer: String(c.ssfEmployer), gratuity: String(c.gratuity), tds: String(c.tds), advanceRecovery: String(c.advanceRecovery),
  fine: String(num(e.fine)), fineReason: e.fineReason ?? null, otherDeduction: String(num(e.otherDeduction)), otherReason: e.otherReason ?? null, net: String(c.net),
  detail: { ...c.detail, errors: c.errors, warnings: c.warnings },
});

export function monthOf(raw: unknown) {
  const m = String(raw ?? "").match(/^(\d{4})-(\d{1,2})$/);
  return m && +m[2] >= 1 && +m[2] <= 12 ? { y: +m[1], m: +m[2] } : null;
}
// Employees on the payroll of a month: joined by its end and not left before its start
async function employeesFor(from: string, to: string, ex: any) {
  return (await ex.select().from(employeesTable).orderBy(asc(employeesTable.code))).filter((e: any) => dayOf(e.joinDate) <= to && (!e.leaveDate || dayOf(e.leaveDate) >= from));
}

// QA part 3: a payroll for a month not begun yet was approved (it took advance instalments early and could be paid), and
// one before the ledger start could never be approved yet moved payrollStart back; both are refused
async function monthGuard(tx: any, r: { label: string; fromDay: string; toDay: string }) {
  const today = nepalDay(new Date());
  if (r.fromDay > today) fail(400, `${r.label} has not started yet (it starts on ${r.fromDay}). Make its payroll during the month.`);
  const [s] = (await tx.execute(sql`SELECT start_date FROM ledger_settings WHERE book = 'lhc'`)).rows;
  const start = s?.start_date ? dayOf(s.start_date) : null;
  if (start && r.toDay < start) fail(400, `${r.label} ends before the ledger start (${start}). Salaries before it belong in the opening balances.`);
}

export async function createRun(tx: any, y: number, m: number, festival: boolean, user: string) {
  const r = bsMonthRange(y, m);
  await monthGuard(tx, r);
  const [had] = await tx.select().from(payrollRunsTable).where(and(eq(payrollRunsTable.bsYear, y), eq(payrollRunsTable.bsMonth, m)));
  if (had) fail(400, `${r.label} already has a payroll (${had.status}).`);
  const emps = await employeesFor(r.fromDay, r.toDay, tx);
  if (!emps.length) fail(400, `No employee is on the payroll in ${r.label}. Add the employees first, or mark the month "no payroll".`);
  const [run] = await tx.insert(payrollRunsTable).values({ bsYear: y, bsMonth: m, fromDay: r.fromDay, toDay: r.toDay, festival, createdBy: user }).returning();
  for (const emp of emps) {
    const st = await structureOn(emp.id, r.toDay, tx);
    const adv = await advanceOwed(emp.id, run.id, tx);
    const edits: Record<string, any> = { otRate: num(emp.otRate), advanceRecovery: Math.min(adv.instalments, Math.max(0, adv.owed)),
      festival: festival && st ? festivalDefault(st.basic, dayOf(emp.joinDate), r.toDay, (await rulesOf(tx)).rules) : 0 };
    const { c } = await computeFor(tx, run, emp, edits);
    await tx.insert(payslipsTable).values({ runId: run.id, employeeId: emp.id, department: emp.department, ...rowOf(c, st, edits) });
  }
  return run;
}

export async function updatePayslip(tx: any, payslipId: number, body: Record<string, any>, mayFine: boolean) {
  const [p] = await tx.select().from(payslipsTable).where(eq(payslipsTable.id, payslipId));
  if (!p) fail(404, "Payslip not found");
  const [run] = await tx.select().from(payrollRunsTable).where(eq(payrollRunsTable.id, p.runId));
  if (run.status !== "draft") fail(400, "The payroll is approved: reopen it to change a payslip.");
  const edits: Record<string, any> = {};
  for (const k of EDITABLE) edits[k] = (p as any)[k];
  for (const k of EDITABLE) if (body[k] !== undefined) {
    if (ADMIN_ONLY.includes(k) && !mayFine && String(body[k] ?? "") !== String((p as any)[k] ?? "")) fail(403, "Your role cannot set a fine (Payroll: Set a fine). Ask the admin.");
    if (k.endsWith("Reason")) { edits[k] = String(body[k] ?? "").trim().slice(0, 200) || null; continue; }
    const v = Number(body[k]);
    if (!Number.isFinite(v) || (k !== "arrears" && v < 0)) fail(400, `${k} must be a number${k === "arrears" ? "" : " of 0 or more"}.`);
    // QA part 3: 40 unpaid days were cut to the month silently, and 10,000 overtime hours (Rs 15 lakh) were accepted
    const days = Math.round((Date.parse(dayOf(run.toDay)) - Date.parse(dayOf(run.fromDay))) / 864e5) + 1;
    if (k === "unpaidDays" && v > days) fail(400, `Unpaid days are at most the ${days} days of the month.`);
    if (k === "otHours" && v > days * 24) fail(400, `Overtime is at most ${days * 24} hours in a ${days}-day month.`);
    edits[k] = round2(v);
  }
  for (const [k, reason] of [["bonus", "bonusReason"], ["arrears", "arrearsReason"], ["fine", "fineReason"], ["otherDeduction", "otherReason"]] as const)
    if (Math.abs(num(edits[k])) >= 0.005 && !edits[reason]) fail(400, `Give the reason for the ${k === "otherDeduction" ? "other deduction" : k}.`);
  const [emp] = await tx.select().from(employeesTable).where(eq(employeesTable.id, p.employeeId));
  const { c, st } = await computeFor(tx, run, emp, edits);
  const [row] = await tx.update(payslipsTable).set(rowOf(c, st, edits)).where(eq(payslipsTable.id, payslipId)).returning();
  return row;
}

// Recompute every payslip of a draft (after a structure, rule or slab change)
export async function refreshRun(tx: any, runId: number) {
  const [run] = await tx.select().from(payrollRunsTable).where(eq(payrollRunsTable.id, runId));
  if (!run || run.status !== "draft") return;
  for (const p of await tx.select().from(payslipsTable).where(eq(payslipsTable.runId, runId))) {
    const [emp] = await tx.select().from(employeesTable).where(eq(employeesTable.id, p.employeeId));
    const edits: Record<string, any> = {}; for (const k of EDITABLE) edits[k] = (p as any)[k];
    const { c, st } = await computeFor(tx, run, emp, edits);
    await tx.update(payslipsTable).set(rowOf(c, st, edits)).where(eq(payslipsTable.id, p.id));
  }
}

// The journal of a run (4.1): by department and per employee; fines and other deductions to 4200 Other income
export function journalOf(slips: any[], emps: Map<number, any>) {
  const lines: any[] = [];
  const add = (accountCode: string, amount: number, extra: Record<string, unknown> = {}) => {
    const a = round2(amount); if (Math.abs(a) < 0.005) return;
    lines.push({ accountCode, ...extra, debit: a > 0 ? a : 0, credit: a > 0 ? 0 : -a });
  };
  const by = new Map<string, number>();
  for (const s of slips) {
    const pay = num(s.gross) - num(s.festival) - num(s.bonus);
    by.set(SALARY_ACCOUNT(s.department), (by.get(SALARY_ACCOUNT(s.department)) ?? 0) + pay);
    by.set("6070", (by.get("6070") ?? 0) + num(s.festival) + num(s.bonus));
    by.set("6050", (by.get("6050") ?? 0) + num(s.ssfEmployer));
    by.set("6060", (by.get("6060") ?? 0) + num(s.gratuity));
  }
  for (const code of ["6000", "6010", "6070", "6050", "6060"]) add(code, by.get(code) ?? 0, { memo: code === "6070" ? "festival allowance and bonus" : null });
  let ssf = 0, other = 0;
  for (const s of slips) {
    const e = emps.get(s.employeeId);
    add("2300", -num(s.net), { employeeId: s.employeeId, memo: e?.name ?? null });
    add("2250", -num(s.tds), { employeeId: s.employeeId, memo: `TDS salary${e?.pan ? ` · PAN ${e.pan}` : ""}` });
    add("1350", -num(s.advanceRecovery), { employeeId: s.employeeId, memo: "advance recovered" });
    add("2330", -num(s.gratuity), { employeeId: s.employeeId, memo: "gratuity provision" });
    ssf += num(s.ssfEmployee) + num(s.ssfEmployer); other += num(s.fine) + num(s.otherDeduction);
  }
  add("2310", -ssf); add("4200", -other, { memo: "fines and other deductions from pay" });
  return lines;
}

// Which payroll rules a run uses, and whether the accountant confirmed each (answer 14: unconfirmed rules block approval)
async function unconfirmed(tx: any, run: any, slips: any[], emps: Map<number, any>) {
  const { rows } = await rulesOf(tx);
  const need = new Set<string>();
  for (const s of slips) {
    const e = emps.get(s.employeeId);
    if (e?.ssfRegistered) { need.add("ssf_employee"); need.add("ssf_employer"); need.add("sst_waived_for_ssf"); need.add("retirement_cap_amount"); need.add("retirement_cap_fraction"); }
    else need.add("gratuity_rate");
    if (num(s.festival) > 0) need.add("festival_months");
  }
  const out = rows.filter(r => need.has(r.code) && !r.confirmedAt).map(r => `${r.label} (${r.code})`);
  const fy = fyOf(dayOf(run.toDay));
  for (const status of new Set(slips.map(s => emps.get(s.employeeId)?.taxStatus ?? "single"))) {
    const sl = await slabsOf(fy, status, tx);
    if (!sl.length) { const [flat] = await tx.select().from(tdsTypesTable).where(eq(tdsTypesTable.code, "salary")); if (!flat?.confirmedAt) out.push("TDS type salary (no slabs for " + fy + ")"); }
    else if (sl.some((s: any) => !s.confirmedAt)) out.push(`the ${fy} tax slabs (${status})`);
  }
  return out;
}

export async function approveRun(tx: any, runId: number, user: string) {
  const [run] = await tx.select().from(payrollRunsTable).where(eq(payrollRunsTable.id, runId));
  if (!run) fail(404, "Payroll not found");
  if (run.status !== "draft") fail(400, `This payroll is ${run.status}.`);
  await refreshRun(tx, runId);
  const slips = await tx.select().from(payslipsTable).where(eq(payslipsTable.runId, runId));
  if (!slips.length) fail(400, "This payroll has no payslip.");
  const emps = new Map<number, any>((await tx.select().from(employeesTable).where(inArray(employeesTable.id, slips.map((s: any) => s.employeeId)))).map((e: any) => [e.id, e]));
  const errs = slips.flatMap((s: any) => ((s.detail?.errors ?? []) as string[]).map(x => `${emps.get(s.employeeId)?.name}: ${x}`));
  if (errs.length) fail(400, errs.join(" "));
  const un = await unconfirmed(tx, run, slips, emps);
  if (un.length) fail(400, `The accountant has not confirmed: ${un.join(", ")}. Confirm them on Payroll > Rules first.`);
  const journal = journalOf(slips, emps);
  await tx.update(payrollRunsTable).set({ status: "approved", journal, approvedBy: user, approvedAt: new Date() }).where(eq(payrollRunsTable.id, runId));
  return { ...run, status: "approved", journal };
}

// Back to draft (admin): the posted journal stays until the run is approved again (then the late change corrects it)
export async function reopenRun(tx: any, runId: number, reason: unknown, user: string) {
  const [run] = await tx.select().from(payrollRunsTable).where(eq(payrollRunsTable.id, runId));
  if (!run) fail(404, "Payroll not found");
  if (run.status === "draft") fail(400, "This payroll is already a draft.");
  const why = String(reason ?? "").trim().slice(0, 300);
  if (!why) fail(400, "Give the reason for reopening.");
  const [paid] = await tx.select({ n: sql<number>`count(*)::int` }).from(salaryPaymentsTable).where(and(eq(salaryPaymentsTable.runId, runId), eq(salaryPaymentsTable.status, "active")));
  if ((paid?.n ?? 0) > 0) fail(400, "Salaries of this payroll are paid: correct it with an arrears or recovery line in the next month instead.");
  const note = `${run.note ? `${run.note} · ` : ""}Reopened by ${user}: ${why}`;
  if (run.status === "no_payroll") { await tx.update(payrollRunsTable).set({ status: "draft", note }).where(eq(payrollRunsTable.id, runId)); return; }
  await tx.update(payrollRunsTable).set({ status: "draft", note }).where(eq(payrollRunsTable.id, runId));
}

// "No payroll this month" (admin, with a reason): only for a month with no run, or a draft never approved
export async function markNoPayroll(tx: any, y: number, m: number, reason: unknown, user: string) {
  const r = bsMonthRange(y, m);
  const why = String(reason ?? "").trim().slice(0, 300);
  if (!why) fail(400, "Give the reason there is no payroll.");
  await monthGuard(tx, r);
  const [had] = await tx.select().from(payrollRunsTable).where(and(eq(payrollRunsTable.bsYear, y), eq(payrollRunsTable.bsMonth, m)));
  if (had && (had.status !== "draft" || had.journal)) fail(400, `${r.label} has a payroll that was approved: reopen and correct it instead.`);
  if (had) { await tx.delete(payslipsTable).where(eq(payslipsTable.runId, had.id)); await tx.update(payrollRunsTable).set({ status: "no_payroll", note: why }).where(eq(payrollRunsTable.id, had.id)); return had.id; }
  const [run] = await tx.insert(payrollRunsTable).values({ bsYear: y, bsMonth: m, fromDay: r.fromDay, toDay: r.toDay, status: "no_payroll", note: why, createdBy: user }).returning();
  return run.id;
}

// Is a payroll needed for the month, and is it done? (the month-end posting and the month close)
export async function payrollStatus(y: number, m: number, ex: any = db) {
  const r = bsMonthRange(y, m);
  const [run] = await ex.select().from(payrollRunsTable).where(and(eq(payrollRunsTable.bsYear, y), eq(payrollRunsTable.bsMonth, m)));
  const needed = (await employeesFor(r.fromDay, r.toDay, ex)).length > 0;
  return { label: r.label, needed, run: run ?? null, done: !needed || run?.status === "approved" || run?.status === "no_payroll" };
}

// The first payroll month's start: from then, salaries are never entered as expenses (spec 4.6)
export async function payrollStart(ex: any = db): Promise<string | null> {
  const [x] = (await ex.execute(sql`SELECT min(from_day) AS d FROM payroll_runs`)).rows;
  return x?.d ? dayOf(x.d) : null;
}
export const SALARY_EXPENSE_CATEGORY = "Employee salaries and wages"; // lib/opcosting SALARY_CATEGORY
export async function salaryExpenseError(category: unknown, date: unknown): Promise<string | null> {
  if (String(category ?? "").trim() !== SALARY_EXPENSE_CATEGORY || typeof date !== "string") return null;
  const start = await payrollStart();
  return start && date >= start ? `Salaries from ${start} are paid through the Payroll page, not as an expense (so they are never booked twice).` : null;
}

// What is still owed on a payslip: net less active payments
export async function netLeft(payslip: any, ex: any = db) {
  const [p] = (await ex.execute(sql`SELECT COALESCE(sum(amount), 0) AS n FROM salary_payments WHERE run_id = ${payslip.runId} AND employee_id = ${payslip.employeeId} AND status = 'active'`)).rows;
  return round2(num(payslip.net) - num(p?.n));
}

export async function paySalary(tx: any, b: Record<string, any>, today: string, user: string) {
  const runId = idOrZero(b.runId), employeeId = idOrZero(b.employeeId);
  const [run] = await tx.select().from(payrollRunsTable).where(eq(payrollRunsTable.id, runId));
  if (!run) fail(404, "Payroll not found");
  if (run.status !== "approved") fail(400, "Salaries are paid once the payroll is approved.");
  const [slip] = await tx.select().from(payslipsTable).where(and(eq(payslipsTable.runId, runId), eq(payslipsTable.employeeId, employeeId)));
  if (!slip) fail(400, "This employee has no payslip in that payroll.");
  await tx.execute(sql`SELECT id FROM payslips WHERE id = ${slip.id} FOR UPDATE`);
  const left = await netLeft(slip, tx);
  const amount = b.amount === undefined || b.amount === null || b.amount === "" ? left : round2(Number(b.amount));
  if (!(amount > 0)) fail(400, left > 0 ? "The amount is above 0." : "This payslip is paid in full.");
  if (amount - left >= 0.005) fail(400, `That is more than the net pay still owed (Rs. ${left.toFixed(2)}).`);
  const paidVia = String(b.paidVia ?? "");
  if (!["drawer", "bank", "cheque"].includes(paidVia)) fail(400, "Pay from the drawer, by bank transfer or by cheque.");
  const bankAccount = paidVia === "drawer" ? null : String(b.bankAccount ?? "");
  if (paidVia !== "drawer" && !["nabil", "hbl"].includes(bankAccount!)) fail(400, "Choose the bank: Nabil or HBL.");
  const date = typeof b.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(b.date) ? b.date : today;
  if (date > today) fail(400, "The payment date cannot be in the future.");
  const voucherNo = await nextVoucherNumber(tx, paidVia === "drawer" ? "CV" : "PV", paidVia === "drawer" ? "CV" : "PV", new Date(`${date}T06:00:00Z`));
  const [row] = await tx.insert(salaryPaymentsTable).values({ voucherNo, runId, employeeId, paymentDate: date, amount: String(amount), paidVia, bankAccount,
    reference: String(b.reference ?? "").trim().slice(0, 80) || null, createdBy: user }).returning();
  return row;
}

export async function giveAdvance(tx: any, b: Record<string, any>, today: string, user: string) {
  const employeeId = idOrZero(b.employeeId);
  const [emp] = await tx.select().from(employeesTable).where(eq(employeesTable.id, employeeId));
  if (!emp) fail(404, "Employee not found");
  const kind = b.kind === "opening" ? "opening" : "advance";
  const amount = round2(Number(b.amount));
  if (!(amount > 0)) fail(400, "The amount is above 0.");
  const instalment = round2(Number(b.instalment ?? 0));
  if (!Number.isFinite(instalment) || instalment < 0 || instalment - amount >= 0.005) fail(400, "The monthly instalment is from 0 to the amount.");
  const reason = String(b.reason ?? "").trim().slice(0, 300);
  if (!reason) fail(400, "Give the reason for the advance.");
  const date = kind === "opening" ? String(b.date ?? "") : typeof b.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(b.date) ? b.date : today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) fail(400, "Enter the date (not in the future).");
  const paidVia = kind === "opening" ? null : String(b.paidVia ?? "");
  if (kind === "advance" && !["drawer", "bank", "cheque"].includes(paidVia!)) fail(400, "Pay the advance from the drawer, by bank transfer or by cheque.");
  const bankAccount = paidVia && paidVia !== "drawer" ? String(b.bankAccount ?? "") : null;
  if (bankAccount !== null && !["nabil", "hbl"].includes(bankAccount)) fail(400, "Choose the bank: Nabil or HBL.");
  const voucherNo = kind === "opening" ? null : await nextVoucherNumber(tx, paidVia === "drawer" ? "CV" : "PV", paidVia === "drawer" ? "CV" : "PV", new Date(`${date}T06:00:00Z`));
  const [row] = await tx.insert(staffAdvancesTable).values({ voucherNo, employeeId, advanceDate: date, amount: String(amount), kind, paidVia, bankAccount,
    reference: String(b.reference ?? "").trim().slice(0, 80) || null, instalment: String(instalment), reason, createdBy: user }).returning();
  return row;
}

export async function voidAdvance(tx: any, id: number, reasonRaw: unknown, user: string) {
  const [a] = await tx.select().from(staffAdvancesTable).where(eq(staffAdvancesTable.id, id));
  if (!a) fail(404, "Advance not found");
  if (a.status !== "active") fail(400, "This advance is already void.");
  const reason = String(reasonRaw ?? "").trim().slice(0, 300);
  if (!reason) fail(400, "Give the reason for the void.");
  const { owed } = await advanceOwed(a.employeeId, null, tx);
  if (owed - num(a.amount) < -0.005) fail(400, "Part of this advance is already recovered on a payslip: it cannot be voided.");
  await tx.update(staffAdvancesTable).set({ status: "void", voidReason: reason, voidedBy: user, voidedAt: new Date() }).where(eq(staffAdvancesTable.id, id));
}

// SSF still to deposit for a month: employee + employer shares of its approved payroll less SSF deposits
export async function ssfToDeposit(y: number, m: number, ex: any = db) {
  const [w] = (await ex.execute(sql`SELECT COALESCE(sum(p.ssf_employee + p.ssf_employer), 0) AS n FROM payslips p JOIN payroll_runs r ON r.id = p.run_id
    WHERE r.bs_year = ${y} AND r.bs_month = ${m} AND r.status = 'approved'`)).rows;
  const [d] = (await ex.execute(sql`SELECT COALESCE(sum(amount), 0) AS n FROM tax_payments WHERE kind = 'ssf_deposit' AND status = 'active' AND bs_year = ${y} AND bs_month = ${m}`)).rows;
  const owed = round2(num(w?.n)), deposited = round2(num(d?.n));
  return { owed, deposited, toDeposit: Math.max(0, round2(owed - deposited)) };
}

export { monthsLeftInFy };

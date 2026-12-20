// Step 7: payroll (docs/specs/step7-payroll.md, approved with the owner's answers in section 10). Admin and accountant only;
// every other role gets 403 and never sees a salary. The admin edits employees and salaries, sets fines, approves, reopens
// and voids; the accountant prepares drafts, records payments, advances and deposits, and confirms the rules.
import { Router } from "express";
import { audit } from "../lib/audit";
import type { Response } from "express";
import { logActivity, rs, bsDay } from "../lib/activity";
import { BS_MONTHS } from "../lib/bsCore";
import { db, employeesTable, salaryStructuresTable, payrollRunsTable, payslipsTable, staffAdvancesTable, salaryPaymentsTable, payrollRulesTable, incomeTaxSlabsTable } from "@workspace/db";
import { and, eq, ne, desc, asc, sql } from "drizzle-orm";
import { authenticate, type AuthRequest } from "../middlewares/auth";
import { can as canDo } from "../lib/access";
import { drawerCashError } from "./cash";
import { isDay, nepalDay, isDrawerClosed } from "../lib/ledgerData";
import { lockGuard } from "../lib/periodLock";
import { round2 } from "../lib/payments";
import { PayrollError, DEPARTMENTS, monthOf, createRun, updatePayslip, refreshRun, approveRun, reopenRun, markNoPayroll, paySalary, giveAdvance, voidAdvance, advanceOwed, structureOn } from "../lib/payroll";
import { payrollRegister, salaryTds, ssfReport } from "../lib/reports/payrollReports";

const router = Router();
// Build 11: the Payroll page (lib/access.ts) decides each route: View and Edit (the accountant by default), "Approve the
// payroll", "Employees and salaries" and "Set a fine" (the admin only by default). Voids stay the admin's (the locked list).
const roleOf = (req: AuthRequest) => (req.user?.role as string | undefined) ?? "";
const userOf = (req: AuthRequest) => req.user?.username ?? "user";
const idOf = (raw: string | string[]) => parseInt(Array.isArray(raw) ? raw[0] : raw, 10);
const num = (v: unknown) => parseFloat(String(v ?? 0)) || 0;
const text = (v: unknown, n = 120) => { const s = String(v ?? "").trim().slice(0, n); return s || null; };
const adminOnly = (req: AuthRequest, res: Response, what: string): boolean => {
  if (roleOf(req) === "admin") return true;
  res.status(403).json({ error: `Only the admin can ${what}.` }); return false;
};
async function run(res: Response, f: () => Promise<any>, status = 200) {
  try { res.status(status).json(await f()); }
  catch (e: any) { if (e instanceof PayrollError) { res.status(e.status).json({ error: e.message }); return; } throw e; }
}
const monthName = (y: unknown, m: unknown) => `${BS_MONTHS[Number(m) - 1] ?? m} ${y}`;
const empName = async (id: unknown) => { const n = Number(id); if (!Number.isInteger(n)) return "an employee"; const [e] = await db.select({ name: employeesTable.name }).from(employeesTable).where(eq(employeesTable.id, n)); return e?.name ?? "an employee"; };
const via = (p: any) => p.paidVia === "drawer" ? "from the cash drawer" : `${p.paidVia === "cheque" ? "by cheque" : "by bank transfer"}${p.bankAccount ? ` (${String(p.bankAccount) === "hbl" ? "HBL" : "Nabil"})` : ""}`;
const refreshDrafts = async (tx: any) => { for (const r of await tx.select().from(payrollRunsTable).where(eq(payrollRunsTable.status, "draft"))) await refreshRun(tx, r.id); };

// ── Employees ──
// QA part 3: two employees with one PAN were accepted (the salary TDS return is per PAN); a rehire reuses the old record
async function panTaken(pan: unknown, exceptId = 0): Promise<string | null> {
  if (!pan) return null;
  const [o] = await db.select({ code: employeesTable.code, name: employeesTable.name }).from(employeesTable).where(and(eq(employeesTable.pan, String(pan)), ne(employeesTable.id, exceptId)));
  return o ? `PAN ${pan} is already on ${o.code} ${o.name}. A returning employee keeps the old record: clear their leave date instead.` : null;
}

function employeeFields(b: any, partial: boolean): Record<string, any> | { error: string } {
  const out: Record<string, any> = {};
  if (!partial || b.name !== undefined) { const n = text(b.name, 120); if (!n) return { error: "Enter the employee's name." }; out.name = n; }
  if (!partial || b.joinDate !== undefined) { if (!isDay(b.joinDate)) return { error: "Enter the join date." }; out.joinDate = b.joinDate; }
  if (!partial || b.department !== undefined) { if (!(DEPARTMENTS as readonly string[]).includes(b.department)) return { error: `Choose the department: ${DEPARTMENTS.join(", ")}.` }; out.department = b.department; }
  if (b.taxStatus !== undefined) { if (!["single", "couple"].includes(b.taxStatus)) return { error: "Tax status is single or couple." }; out.taxStatus = b.taxStatus; }
  if (b.payVia !== undefined) { if (!["bank", "cash"].includes(b.payVia)) return { error: "Paid by bank or cash." }; out.payVia = b.payVia; }
  if (b.ssfRegistered !== undefined) out.ssfRegistered = !!b.ssfRegistered;
  if (b.otRate !== undefined) { if (b.otRate === null || b.otRate === "") out.otRate = null; else { const v = Number(b.otRate); if (!Number.isFinite(v) || v < 0) return { error: "The overtime rate is 0 or more." }; out.otRate = String(round2(v)); } }
  if (b.pan !== undefined) { const p = text(b.pan, 20); if (p && !/^\d{9}$/.test(p)) return { error: "A PAN has 9 digits." }; out.pan = p; }
  for (const k of ["phone", "address", "citizenshipNo", "designation", "ssfNo", "bankName", "bankAccountNo"]) if (b[k] !== undefined) out[k] = text(b[k]);
  if (b.userId !== undefined) out.userId = b.userId ? Number(b.userId) : null;
  return out;
}

router.get("/payroll/employees", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const today = nepalDay(new Date());
  const list = await db.select().from(employeesTable).orderBy(asc(employeesTable.code));
  res.json(await Promise.all(list.map(async e => ({ ...e, otRate: e.otRate == null ? null : num(e.otRate), salary: await structureOn(e.id, today), advance: await advanceOwed(e.id, null) }))));
});

router.get("/payroll/employees/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = idOf(req.params.id);
  const [e] = await db.select().from(employeesTable).where(eq(employeesTable.id, id));
  if (!e) { res.status(404).json({ error: "Employee not found" }); return; }
  const structures = (await db.select().from(salaryStructuresTable).where(eq(salaryStructuresTable.employeeId, id)).orderBy(desc(salaryStructuresTable.effectiveFrom))).map(s => ({ ...s, basic: num(s.basic) }));
  const advances = (await db.select().from(staffAdvancesTable).where(eq(staffAdvancesTable.employeeId, id)).orderBy(desc(staffAdvancesTable.id))).map(a => ({ ...a, amount: num(a.amount), instalment: num(a.instalment) }));
  const payslips = (await db.execute(sql`SELECT p.id, r.bs_year, r.bs_month, r.status, p.gross, p.tds, p.advance_recovery, p.net FROM payslips p JOIN payroll_runs r ON r.id = p.run_id WHERE p.employee_id = ${id} ORDER BY r.to_day DESC`) as any).rows
    .map((p: any) => ({ id: Number(p.id), month: `${p.bs_year}-${String(p.bs_month).padStart(2, "0")}`, status: p.status, gross: num(p.gross), tds: num(p.tds), advanceRecovery: num(p.advance_recovery), net: num(p.net) }));
  res.json({ ...e, otRate: e.otRate == null ? null : num(e.otRate), structures, advances, payslips, advance: await advanceOwed(id, null) });
});

router.post("/payroll/employees", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const v = employeeFields(req.body ?? {}, false);
  if ("error" in v) { res.status(400).json({ error: v.error }); return; }
  const taken = await panTaken(v.pan);
  if (taken) { res.status(409).json({ error: taken }); return; }
  const row = await db.transaction(async (tx) => {
    let code = text(req.body?.code, 20);
    if (!code) { const [x] = (await tx.execute(sql`SELECT count(*)::int AS n FROM employees`) as any).rows; code = `E-${String(Number(x.n) + 1).padStart(3, "0")}`; }
    const [dup] = await tx.select({ id: employeesTable.id }).from(employeesTable).where(eq(employeesTable.code, code));
    if (dup) throw new PayrollError(400, `The code ${code} is taken.`);
    const [r] = await tx.insert(employeesTable).values({ ...(v as any), code, createdBy: userOf(req) }).returning();
    return r;
  }).catch((e: any) => { if (e instanceof PayrollError) { res.status(e.status).json({ error: e.message }); return null; } throw e; });
  if (row) { logActivity(req, { what: `Added employee ${row.name} (${row.code}, ${row.department}), joining ${bsDay(row.joinDate)}`, refType: "employee", refId: row.id }); res.status(201).json(row); }
});

router.patch("/payroll/employees/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = idOf(req.params.id);
  const [e] = await db.select().from(employeesTable).where(eq(employeesTable.id, id));
  if (!e) { res.status(404).json({ error: "Employee not found" }); return; }
  const b = req.body ?? {};
  const v = employeeFields(b, true);
  if ("error" in v) { res.status(400).json({ error: v.error }); return; }
  const taken = await panTaken(v.pan, id);
  if (taken) { res.status(409).json({ error: taken }); return; }
  if (b.leaveDate !== undefined) {
    if (b.leaveDate === null || b.leaveDate === "") { v.leaveDate = null; v.leaveReason = null; v.status = "active"; }
    else { if (!isDay(b.leaveDate) || b.leaveDate < String(v.joinDate ?? e.joinDate)) { res.status(400).json({ error: "The leave date is on or after the join date." }); return; }
      const why = text(b.leaveReason, 300); if (!why) { res.status(400).json({ error: "Give the reason the employee left." }); return; }
      v.leaveDate = b.leaveDate; v.leaveReason = why; v.status = "left"; }
  }
  await run(res, () => db.transaction(async (tx) => {
    const [row] = await tx.update(employeesTable).set({ ...v, updatedAt: new Date() }).where(eq(employeesTable.id, id)).returning();
    await refreshDrafts(tx);
    const what = v.status === "left" ? `Marked ${e.name} as left on ${bsDay(v.leaveDate)}: ${v.leaveReason}`
      : v.status === "active" && e.status === "left" ? `Brought ${e.name} back (leave date cleared)`
      : `Changed employee ${e.name}${Object.keys(v).length ? ` (${Object.keys(v).filter(k => !["status", "leaveReason"].includes(k)).map(k => k.replace(/[A-Z]/g, c => ` ${c.toLowerCase()}`)).join(", ")})` : ""}`;
    logActivity(req, { what, refType: "employee", refId: id });
    return row;
  }));
});

// A salary structure from a date (admin): basic and allowances [{ name, amount, taxable }]
router.post("/payroll/employees/:id/structures", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = idOf(req.params.id);
  const [e] = await db.select().from(employeesTable).where(eq(employeesTable.id, id));
  if (!e) { res.status(404).json({ error: "Employee not found" }); return; }
  const b = req.body ?? {};
  if (!isDay(b.effectiveFrom)) { res.status(400).json({ error: "Enter the date the salary is from." }); return; }
  const basic = Number(b.basic);
  if (!Number.isFinite(basic) || basic < 0) { res.status(400).json({ error: "The basic salary is 0 or more." }); return; }
  // QA part 3: a number sent as allowances was dropped without a word (the screen sends a list)
  if (b.allowances !== undefined && b.allowances !== null && !Array.isArray(b.allowances)) { res.status(400).json({ error: "Allowances are a list of { name, amount, taxable }." }); return; }
  const allowances = Array.isArray(b.allowances) ? b.allowances : [];
  const clean: { name: string; amount: number; taxable: boolean }[] = [];
  for (const a of allowances) {
    const name = text(a?.name, 60), amount = Number(a?.amount);
    if (!name || !Number.isFinite(amount) || amount < 0) { res.status(400).json({ error: "Each allowance needs a name and an amount of 0 or more." }); return; }
    clean.push({ name, amount: round2(amount), taxable: a?.taxable !== false });
  }
  await run(res, () => db.transaction(async (tx) => {
    const [had] = await tx.select().from(salaryStructuresTable).where(and(eq(salaryStructuresTable.employeeId, id), eq(salaryStructuresTable.effectiveFrom, b.effectiveFrom)));
    if (had) throw new PayrollError(400, `A salary from ${b.effectiveFrom} exists: set it from another date (a raise is a new row).`);
    const [lockedRun] = (await tx.execute(sql`SELECT r.bs_year, r.bs_month FROM payroll_runs r JOIN payslips p ON p.run_id = r.id WHERE p.employee_id = ${id} AND r.status <> 'draft' AND r.to_day >= ${b.effectiveFrom} LIMIT 1`) as any).rows;
    if (lockedRun) throw new PayrollError(400, `The payroll of ${lockedRun.bs_year}-${String(lockedRun.bs_month).padStart(2, "0")} is approved: set the salary from a later date, and pay the difference as arrears.`);
    const [row] = await tx.insert(salaryStructuresTable).values({ employeeId: id, effectiveFrom: b.effectiveFrom, basic: String(round2(basic)), allowances: clean, note: text(b.note, 300), createdBy: userOf(req) }).returning();
    await refreshDrafts(tx);
    logActivity(req, { what: `Set ${e.name}'s salary from ${bsDay(b.effectiveFrom)}: basic ${rs(basic)}${clean.length ? `, allowances ${clean.map(a => `${a.name} ${rs(a.amount)}`).join(", ")}` : ""}`, refType: "employee", refId: id });
    return row;
  }), 201);
});

// Finding 13 (QA part 3, owner 2026-12-15): the admin corrects a salary row typed wrong, with a reason, while no approved
// payroll has used it (a payroll uses the row in force on its last day). A row an approved payroll used stays: a raise or a
// correction is then a new row from a later date, the difference paid as arrears.
router.patch("/payroll/structures/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const sid = idOf(req.params.id), b = req.body ?? {};
  const reason = text(b.reason, 300);
  if (!reason) { res.status(400).json({ error: "Give the reason for the correction." }); return; }
  const basic = Number(b.basic);
  if (!Number.isFinite(basic) || basic < 0) { res.status(400).json({ error: "The basic salary is 0 or more." }); return; }
  if (b.allowances !== undefined && b.allowances !== null && !Array.isArray(b.allowances)) { res.status(400).json({ error: "Allowances are a list of { name, amount, taxable }." }); return; }
  const clean: { name: string; amount: number; taxable: boolean }[] = [];
  for (const a of Array.isArray(b.allowances) ? b.allowances : []) {
    const name = text(a?.name, 60), amount = Number(a?.amount);
    if (!name || !Number.isFinite(amount) || amount < 0) { res.status(400).json({ error: "Each allowance needs a name and an amount of 0 or more." }); return; }
    clean.push({ name, amount: round2(amount), taxable: a?.taxable !== false });
  }
  await run(res, async () => { let before: any = null;
    const row = await db.transaction(async (tx) => {
    const [st] = await tx.select().from(salaryStructuresTable).where(eq(salaryStructuresTable.id, sid));
    if (!st) throw new PayrollError(404, "Salary row not found");
    await tx.execute(sql`SELECT id FROM salary_structures WHERE id = ${sid} FOR UPDATE`);
    const [used] = (await tx.execute(sql`SELECT r.bs_year, r.bs_month FROM payroll_runs r JOIN payslips p ON p.run_id = r.id
      WHERE p.employee_id = ${st.employeeId} AND r.status <> 'draft' AND r.to_day >= ${st.effectiveFrom}
        AND NOT EXISTS (SELECT 1 FROM salary_structures x WHERE x.employee_id = ${st.employeeId} AND x.effective_from > ${st.effectiveFrom} AND x.effective_from <= r.to_day) LIMIT 1`) as any).rows;
    if (used) throw new PayrollError(400, `The approved payroll of ${used.bs_year}-${String(used.bs_month).padStart(2, "0")} used this salary: set the correct salary from a later date and pay the difference as arrears.`);
    before = st;
    const [row] = await tx.update(salaryStructuresTable).set({ basic: String(round2(basic)), allowances: clean }).where(eq(salaryStructuresTable.id, sid)).returning();
    await refreshDrafts(tx);
    return row;
    });
    await audit({ username: userOf(req), action: "salary_corrected", ref: `employee ${before.employeeId} from ${before.effectiveFrom}`,
      detail: `basic ${num(before.basic)} -> ${round2(basic)}; allowances ${JSON.stringify(before.allowances)} -> ${JSON.stringify(clean)}; reason: ${reason}`, ip: req.ip });
    logActivity(req, { what: `Corrected ${await empName(before.employeeId)}'s salary from ${bsDay(before.effectiveFrom)}: basic ${rs(before.basic)} to ${rs(basic)} (${reason})`, refType: "employee", refId: before.employeeId });
    return row;
  });
});

// ── Payroll runs ──
router.get("/payroll/runs", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const list = (await db.execute(sql`SELECT r.*, (SELECT count(*)::int FROM payslips p WHERE p.run_id = r.id) AS payslips, (SELECT COALESCE(sum(net), 0) FROM payslips p WHERE p.run_id = r.id) AS net
    FROM payroll_runs r ORDER BY r.to_day DESC LIMIT 60`) as any).rows;
  res.json(list.map((r: any) => ({ id: Number(r.id), month: `${r.bs_year}-${String(r.bs_month).padStart(2, "0")}`, from: String(r.from_day).slice(0, 10), to: String(r.to_day).slice(0, 10), status: r.status, payslips: Number(r.payslips), net: num(r.net), approvedBy: r.approved_by, note: r.note })));
});

router.get("/payroll/register", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const mm = monthOf(req.query.month);
  if (!mm) { res.status(400).json({ error: "Choose the BS month, like 2083-09." }); return; }
  res.json(await payrollRegister(mm.y, mm.m));
});

router.post("/payroll/runs", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const mm = monthOf(req.body?.month);
  if (!mm) { res.status(400).json({ error: "Choose the BS month, like 2083-09." }); return; }
  await run(res, async () => { const r = await db.transaction(tx => createRun(tx, mm.y, mm.m, !!req.body?.festival, userOf(req)));
    logActivity(req, { what: `Started the payroll of ${monthName(mm.y, mm.m)}${req.body?.festival ? " with the Dashain allowance" : ""}`, refType: "payroll_run", refId: r?.id }); return r; }, 201);
});

router.patch("/payroll/payslips/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const fine = await canDo(roleOf(req), "payroll", "payroll_fine");
  await run(res, async () => { const r = await db.transaction(tx => updatePayslip(tx, idOf(req.params.id), req.body ?? {}, fine));
    const [x] = (await db.execute(sql`SELECT e.name, r.bs_year, r.bs_month FROM payslips p JOIN employees e ON e.id = p.employee_id JOIN payroll_runs r ON r.id = p.run_id WHERE p.id = ${idOf(req.params.id)}`) as any).rows;
    const fields = Object.keys(req.body ?? {}).map(k => k.replace(/[A-Z]/g, c => ` ${c.toLowerCase()}`)).join(", ");
    logActivity(req, { what: `Changed ${x?.name ? `${x.name}'s` : "a"} payslip for ${monthName(x?.bs_year, x?.bs_month)}${fields ? ` (${fields})` : ""}`, refType: "payslip", refId: idOf(req.params.id) }); return r; });
});

router.post("/payroll/runs/:id/refresh", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => { await db.transaction(tx => refreshRun(tx, idOf(req.params.id)));
    const r = await runDay(idOf(req.params.id)); logActivity(req, { what: `Refreshed the payroll of ${monthName(r?.bsYear, r?.bsMonth)}`, refType: "payroll_run", refId: r?.id }); return { success: true }; });
});

async function runDay(id: number) { const [r] = await db.select().from(payrollRunsTable).where(eq(payrollRunsTable.id, id)); return r ?? null; }
router.post("/payroll/runs/:id/approve", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const r = await runDay(idOf(req.params.id));
  if (r && !(await lockGuard(res, r.toDay, `The payroll of ${r.bsYear}-${String(r.bsMonth).padStart(2, "0")}`, { alt: "Pay the difference as arrears in the next month's payroll, or ask the admin to reopen the day." }))) return;
  await run(res, async () => { const out = await db.transaction(tx => approveRun(tx, idOf(req.params.id), userOf(req)));
    const [t] = (await db.execute(sql`SELECT count(*)::int AS n, COALESCE(sum(net), 0) AS net FROM payslips WHERE run_id = ${idOf(req.params.id)}`) as any).rows;
    logActivity(req, { what: `Approved the payroll of ${monthName(r?.bsYear, r?.bsMonth)}: ${t?.n ?? 0} payslip${Number(t?.n) === 1 ? "" : "s"}, net pay ${rs(t?.net)}`, refType: "payroll_run", refId: r?.id }); return out; });
});
router.post("/payroll/runs/:id/reopen", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const r = await runDay(idOf(req.params.id));
  if (r && !(await lockGuard(res, r.toDay, `The payroll of ${r.bsYear}-${String(r.bsMonth).padStart(2, "0")}`, { alt: "Correct it with an arrears or recovery line in the next month's payroll." }))) return;
  await run(res, async () => { await db.transaction(tx => reopenRun(tx, idOf(req.params.id), req.body?.reason, userOf(req)));
    logActivity(req, { what: `Reopened the payroll of ${monthName(r?.bsYear, r?.bsMonth)}: ${String(req.body?.reason ?? "").trim()}`, refType: "payroll_run", refId: r?.id }); return { success: true }; });
});
router.post("/payroll/no-payroll", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const mm = monthOf(req.body?.month);
  if (!mm) { res.status(400).json({ error: "Choose the BS month, like 2083-09." }); return; }
  await run(res, async () => { const id = await db.transaction(tx => markNoPayroll(tx, mm.y, mm.m, req.body?.reason, userOf(req)));
    logActivity(req, { what: `Marked ${monthName(mm.y, mm.m)} as no payroll: ${String(req.body?.reason ?? "").trim()}`, refType: "payroll_run", refId: id }); return { id }; });
});

// ── Salary payments ──
router.get("/payroll/payments", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const runId = Number(req.query.runId);
  const rows = await db.select({ p: salaryPaymentsTable, name: employeesTable.name }).from(salaryPaymentsTable).leftJoin(employeesTable, eq(employeesTable.id, salaryPaymentsTable.employeeId))
    .where(Number.isInteger(runId) && runId > 0 ? eq(salaryPaymentsTable.runId, runId) : undefined).orderBy(desc(salaryPaymentsTable.id)).limit(500);
  res.json(rows.map(({ p, name }) => ({ ...p, amount: num(p.amount), employee: name })));
});
router.post("/payroll/payments", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const date = isDay(req.body?.date) ? req.body.date : nepalDay(new Date());
  if (!(await lockGuard(res, date, "This salary payment"))) return;
  if (req.body?.paidVia === "drawer" && await isDrawerClosed(date)) { res.status(400).json({ error: "That day's cash drawer is closed. Ask the admin to reopen it, or pay by bank." }); return; }
  if (req.body?.paidVia === "drawer") { const short = await drawerCashError(date, Number(req.body?.amount)); if (short) { res.status(400).json({ error: short }); return; } }
  await run(res, async () => { const p = await db.transaction(tx => paySalary(tx, { ...(req.body ?? {}), date }, nepalDay(new Date()), userOf(req)));
    const r = await runDay(p.runId);
    logActivity(req, { what: `Paid ${await empName(p.employeeId)} ${rs(p.amount)} salary for ${monthName(r?.bsYear, r?.bsMonth)} ${via(p)} on ${bsDay(p.paymentDate)}, ${p.voucherNo}`, refType: "salary_payment", refId: p.id }); return p; }, 201);
});
router.post("/payroll/payments/:id/void", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!adminOnly(req, res, "void a salary payment")) return;
  const [p] = await db.select().from(salaryPaymentsTable).where(eq(salaryPaymentsTable.id, idOf(req.params.id)));
  if (!p) { res.status(404).json({ error: "Payment not found" }); return; }
  if (p.status !== "active") { res.status(400).json({ error: "This payment is already void." }); return; }
  const reason = text(req.body?.reason, 300);
  if (!reason) { res.status(400).json({ error: "Give the reason for the void." }); return; }
  if (!(await lockGuard(res, p.paymentDate, `Salary payment ${p.voucherNo}`))) return;
  if (p.paidVia === "drawer" && await isDrawerClosed(p.paymentDate)) { res.status(400).json({ error: "That day's cash drawer is closed. Ask the admin to reopen it first." }); return; }
  await db.update(salaryPaymentsTable).set({ status: "void", voidReason: reason, voidedBy: userOf(req), voidedAt: new Date() }).where(eq(salaryPaymentsTable.id, p.id));
  logActivity(req, { page: "payroll", action: "change", what: `Voided salary payment ${p.voucherNo} to ${await empName(p.employeeId)} of ${rs(p.amount)} (${bsDay(p.paymentDate)}): ${reason}`, refType: "salary_payment", refId: p.id });
  res.json({ success: true });
});

// ── Advances and loans ──
router.get("/payroll/advances", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const rows = await db.select({ a: staffAdvancesTable, name: employeesTable.name }).from(staffAdvancesTable).leftJoin(employeesTable, eq(employeesTable.id, staffAdvancesTable.employeeId)).orderBy(desc(staffAdvancesTable.id)).limit(500);
  res.json(rows.map(({ a, name }) => ({ ...a, amount: num(a.amount), instalment: num(a.instalment), employee: name })));
});
router.post("/payroll/advances", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const b = req.body ?? {};
  const date = isDay(b.date) ? b.date : nepalDay(new Date());
  // QA part 3: "enter it on today's date" made no sense for an advance owed from before the ledger start
  if (!(await lockGuard(res, date, "This advance", b.kind === "opening" ? { alt: "An advance owed from before the ledger start is added while the opening balances are a draft: the admin reopens them (Ledger > Opening balances), adds it here and on 1350, then confirms again." } : {}))) return;
  if (b.kind !== "opening" && b.paidVia === "drawer" && await isDrawerClosed(date)) { res.status(400).json({ error: "That day's cash drawer is closed. Ask the admin to reopen it, or pay by bank." }); return; }
  if (b.kind !== "opening" && b.paidVia === "drawer") { const short = await drawerCashError(date, Number(b.amount)); if (short) { res.status(400).json({ error: short }); return; } }
  await run(res, async () => { const a = await db.transaction(tx => giveAdvance(tx, { ...b, date }, nepalDay(new Date()), userOf(req)));
    logActivity(req, { what: a.kind === "opening" ? `Recorded an advance ${await empName(a.employeeId)} owed from before the ledger start: ${rs(a.amount)}`
      : `Gave ${await empName(a.employeeId)} an advance of ${rs(a.amount)} ${via(a)} on ${bsDay(a.advanceDate)}${Number(a.instalment) > 0 ? `, ${rs(a.instalment)} a month back` : ""}${a.voucherNo ? `, ${a.voucherNo}` : ""}`, refType: "advance", refId: a.id }); return a; }, 201);
});
router.post("/payroll/advances/:id/void", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!adminOnly(req, res, "void an advance")) return;
  const [a] = await db.select().from(staffAdvancesTable).where(eq(staffAdvancesTable.id, idOf(req.params.id)));
  if (a?.status === "active" && (await advanceOwed(a.employeeId, null)).owed - num(a.amount) < -0.005) { res.status(400).json({ error: "Part of this advance is already recovered on a payslip: it cannot be voided." }); return; }
  if (a && !(await lockGuard(res, a.advanceDate, `Advance ${a.voucherNo ?? `#${a.id}`}`))) return;
  if (a?.paidVia === "drawer" && await isDrawerClosed(a.advanceDate)) { res.status(400).json({ error: "That day's cash drawer is closed. Ask the admin to reopen it first." }); return; }
  await run(res, async () => { await db.transaction(async tx => { await voidAdvance(tx, idOf(req.params.id), req.body?.reason, userOf(req)); await refreshDrafts(tx); });
    logActivity(req, { page: "payroll", action: "change", what: `Voided the advance ${a?.voucherNo ?? ""} to ${await empName(a?.employeeId)} of ${rs(a?.amount)}: ${String(req.body?.reason ?? "").trim()}`.replace("advance  to", "advance to"), refType: "advance", refId: a?.id }); return { success: true }; });
});

// ── Rules and slabs (UNVERIFIED until the accountant, or the admin, confirms; a change clears the confirmation) ──
router.get("/payroll/rules", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const rules = (await db.select().from(payrollRulesTable).orderBy(asc(payrollRulesTable.code))).map(r => ({ ...r, value: r.value == null ? null : num(r.value) }));
  const slabs = (await db.select().from(incomeTaxSlabsTable).orderBy(desc(incomeTaxSlabsTable.fiscalYear), asc(incomeTaxSlabsTable.taxStatus), asc(incomeTaxSlabsTable.seq)))
    .map(s => ({ ...s, upto: s.upto == null ? null : num(s.upto), rate: num(s.rate) }));
  res.json({ rules, slabs });
});
router.patch("/payroll/rules/:code", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const code = String(req.params.code);
  const [r] = await db.select().from(payrollRulesTable).where(eq(payrollRulesTable.code, code));
  if (!r) { res.status(404).json({ error: "Rule not found" }); return; }
  const raw = req.body?.value;
  const value = raw === null || raw === "" ? null : Number(raw);
  if (value !== null && (!Number.isFinite(value) || value < 0)) { res.status(400).json({ error: "The value is 0 or more (or empty)." }); return; }
  if (value === null && code !== "minimum_wage") { res.status(400).json({ error: "This rule needs a value." }); return; }
  await run(res, () => db.transaction(async (tx) => {
    const changed = (r.value == null ? null : num(r.value)) !== value;
    const [row] = await tx.update(payrollRulesTable).set({ value: value === null ? null : String(value), note: req.body?.note !== undefined ? text(req.body.note, 300) : r.note, setBy: userOf(req), updatedAt: new Date(),
      ...(changed ? { confirmedBy: null, confirmedAt: null } : {}) }).where(eq(payrollRulesTable.code, code)).returning();
    await refreshDrafts(tx);
    logActivity(req, { what: `Changed the payroll rule ${r.label ?? code}: ${r.value == null ? "none" : num(r.value)} to ${value ?? "none"}`, refType: "payroll_rule", refId: code });
    return row;
  }));
});
router.post("/payroll/rules/:code/confirm", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const [row] = await db.update(payrollRulesTable).set({ confirmedBy: userOf(req), confirmedAt: new Date() }).where(eq(payrollRulesTable.code, String(req.params.code))).returning();
  if (!row) { res.status(404).json({ error: "Rule not found" }); return; }
  logActivity(req, { what: `Confirmed the payroll rule ${row.label ?? row.code} (${row.value ?? "none"})`, refType: "payroll_rule", refId: row.code });
  res.json(row);
});
function slabFields(b: any) {
  if (!/^\d{4}\/\d{2}$/.test(String(b.fiscalYear ?? ""))) return { error: "The fiscal year looks like 2083/84." };
  if (!["single", "couple"].includes(b.taxStatus)) return { error: "Tax status is single or couple." };
  const seq = Number(b.seq), rate = Number(b.rate), upto = b.upto === null || b.upto === "" || b.upto === undefined ? null : Number(b.upto);
  if (!Number.isInteger(seq) || seq < 1) return { error: "The slab number is 1 or more." };
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) return { error: "The rate is from 0 to 100%." };
  if (upto !== null && (!Number.isFinite(upto) || upto <= 0)) return { error: "The slab's top is above 0 (or empty for the last slab)." };
  return { fiscalYear: String(b.fiscalYear), taxStatus: b.taxStatus, seq, rate: String(rate), upto: upto === null ? null : String(upto), note: text(b.note, 300) };
}
router.post("/payroll/slabs", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const v = slabFields(req.body ?? {});
  if ("error" in v) { res.status(400).json({ error: v.error }); return; }
  await run(res, () => db.transaction(async (tx) => {
    const [had] = await tx.select().from(incomeTaxSlabsTable).where(and(eq(incomeTaxSlabsTable.fiscalYear, v.fiscalYear), eq(incomeTaxSlabsTable.taxStatus, v.taxStatus), eq(incomeTaxSlabsTable.seq, v.seq)));
    const row = had
      ? (await tx.update(incomeTaxSlabsTable).set({ ...v, setBy: userOf(req), updatedAt: new Date(), confirmedBy: null, confirmedAt: null }).where(eq(incomeTaxSlabsTable.id, had.id)).returning())[0]
      : (await tx.insert(incomeTaxSlabsTable).values({ ...v, setBy: userOf(req) }).returning())[0];
    await refreshDrafts(tx);
    logActivity(req, { what: `${had ? "Changed" : "Added"} tax slab ${v.seq} for ${v.fiscalYear} (${v.taxStatus}): ${v.rate}%${v.upto ? ` up to ${rs(v.upto)}` : " above the last slab"}`, refType: "tax_slab", refId: row.id });
    return row;
  }));
});
router.post("/payroll/slabs/:id/confirm", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const [row] = await db.update(incomeTaxSlabsTable).set({ confirmedBy: userOf(req), confirmedAt: new Date() }).where(eq(incomeTaxSlabsTable.id, idOf(req.params.id))).returning();
  if (!row) { res.status(404).json({ error: "Slab not found" }); return; }
  logActivity(req, { what: `Confirmed tax slab ${row.seq} for ${row.fiscalYear} (${row.taxStatus}): ${num(row.rate)}%`, refType: "tax_slab", refId: row.id });
  res.json(row);
});

// ── Reports ──
router.get("/payroll/reports/salary-tds", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const mm = monthOf(req.query.month);
  if (!mm) { res.status(400).json({ error: "Choose the BS month, like 2083-09." }); return; }
  res.json(await salaryTds(mm.y, mm.m));
});
router.get("/payroll/reports/ssf", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const mm = monthOf(req.query.month);
  if (!mm) { res.status(400).json({ error: "Choose the BS month, like 2083-09." }); return; }
  res.json(await ssfReport(mm.y, mm.m));
});

export default router;

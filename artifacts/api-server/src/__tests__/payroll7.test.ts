// Step 7: payroll (docs/specs/step7-payroll.md with the owner's answers in section 10). PGlite + migrations 013 to 029.
// Poush 2083 = 16 Dec 2026 to 14 Jan 2027 (30 days); the fiscal year 2083/84 has 7 months left from Poush (Poush to Ashadh).
//   Ram   kitchen, basic 20,000 + Dearness 3,000 (taxable), OT rate 200; advance 5,000 from the drawer (instalment 2,000)
//         5 OT hours = 1,000; gross 24,000; TDS 1% by the slab: 24,000 x 7 = 168,000 a year -> 1,680 / 7 = 240; fine 100
//         net 24,000 - 240 - 2,000 - 100 = 21,660; gratuity 8.33% of 20,000 = 1,666
//   Sita  school trainer, basic 30,000 + Transport 2,000 (not taxable): gross 32,000, taxable 30,000, TDS 300, net 31,700,
//         gratuity 2,499 (posts to 6010)
//   Hari  service, joined 5 Jan: 10 of 30 days, basic 15,000 -> 5,000; TDS 50, net 4,950, gratuity 416.50; after the
//         reopen 2 OT hours at 250 = 500 (regular pay, projected): gross 5,500, TDS 5,500 x 7 = 38,500 -> 385 / 7 = 55, net 5,445
// LHC is not registered with the SSF: nobody pays SSF, everyone gets the gratuity provision.
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});

import { usersTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";
import { computePayslip, taxOnSlabs, monthsLeftInFy } from "../lib/payrollRules";

const mig = (f: string) => readFileSync(fileURLToPath(new URL(`../../../../db/migrations/${f}`, import.meta.url)), "utf8");
const MIGS = ["013_ledger_accounts_journal.sql", "014_ledger_posting.sql", "015_period_lock.sql", "016_stock_adjustments.sql", "017_report_indexes.sql", "018_report_settings.sql",
  "019_hotel_guests.sql", "020_vat_tds_ready.sql", "021_tds_payable.sql", "022_tds_receivable.sql", "023_input_vat.sql", "024_tds_receivable_rate.sql", "025_output_vat.sql", "026_vat_return.sql",
  "027_school_fees.sql", "028_school_corrections.sql", "029_payroll.sql"];
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
let sign: () => void = () => {};
const setNow = (iso: string) => { vi.setSystemTime(new Date(iso)); sign(); };
const emp: Record<string, any> = {};
let run: any, slips: Record<string, any> = {};

async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
const addDay = (d: string, k: number) => new Date(Date.parse(`${d}T00:00:00Z`) + k * 86400000).toISOString().slice(0, 10);
async function postThrough(from: string, to: string) {
  for (let d = from; d <= to; d = addDay(d, 1)) { const r = await api("acct", "POST", `/gl/days/${d}/post`, { note: "test" }); expect(r.status, `${d}: ${JSON.stringify(r.body)}`).toBe(201); }
}
const linesOf = async (type: string, id: number) => (await ctx.client.query<any>(`SELECT je.voucher_type, je.kind, jl.account_code, jl.debit, jl.credit, jl.employee_id FROM journal_entries je JOIN journal_lines jl ON jl.entry_id = je.id
  WHERE je.source_type = $1 AND je.source_id = $2 ORDER BY je.id, jl.id`, [type, id])).rows.map((r: any) => [r.voucher_type, r.kind, r.account_code, Number(r.debit), Number(r.credit), r.employee_id]);
const tbRow = async (to: string) => { const tb = (await api("acct", "GET", `/reports/trial-balance?to=${to}`)).body; expect(tb.balanced).toBe(true); return (code: string) => tb.rows.find((x: any) => x.code === code)?.balance ?? 0; };
const register = async () => (await api("acct", "GET", "/payroll/register?month=2083-09")).body;
const slipOf = async (name: string) => (await register()).list.find((l: any) => l.name === name);

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-20T06:00:00Z"));
  ctx = await freshDb();
  for (const f of MIGS) await ctx.client.exec(mig(f));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  const users: [string, string, number][] = [];
  for (const [username, role] of [["admin", "admin"], ["acct", "accountant"], ["staff", "staff"], ["super", "supervisor"], ["barista", "head_barista"]]) {
    const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
    users.push([username, role, u.id]);
  }
  sign = () => { for (const [username, role, id] of users) tokens[username] = signToken({ id, username, role, tokenVersion: 0 }); };
  sign();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  await api("admin", "POST", "/gl/opening/lines", { accountCode: "1200", debit: 100000, memo: "Nabil" });
  expect((await api("admin", "POST", "/gl/opening/confirm")).status).toBeLessThan(300);
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });
beforeEach(() => { vi.setSystemTime(new Date(Date.now() + 61000)); });

describe("the arithmetic", () => {
  it("slabs, the months left, proration, overtime at LHC's rate, the gratuity provision", () => {
    expect([monthsLeftInFy(4), monthsLeftInFy(9), monthsLeftInFy(3)]).toEqual([12, 7, 1]);
    expect(taxOnSlabs(168000, [{ upto: 1000000, rate: 1 }], false)).toEqual({ tax: 1680 });
    expect(taxOnSlabs(1200000, [{ upto: 1000000, rate: 1 }], false)).toMatchObject({ error: expect.stringMatching(/stop at Rs\. 1000000/) });
    expect(taxOnSlabs(1200000, [{ upto: 1000000, rate: 1 }, { upto: null, rate: 10 }], false)).toEqual({ tax: 30000 });
    expect(taxOnSlabs(500000, [{ upto: 1000000, rate: 1 }], true)).toEqual({ tax: 0 }); // the SST waived
    const c = computePayslip({ from: "2026-12-16", to: "2027-01-14", bsMonth: 9, joinDate: "2027-01-05", leaveDate: null, basic: 15000, allowances: [], unpaidDays: 0,
      otHours: 2, otRate: 250, festival: 0, bonus: 0, arrears: 0, fine: 0, otherDeduction: 0, advanceRequested: 0, advanceOwed: 0, ssfRegistered: false,
      rules: { gratuity_rate: 8.33 }, tax: { slabs: [{ upto: 1000000, rate: 1 }], fallbackRate: 1, ytdTaxable: 0, ytdTds: 0, ytdRetirement: 0 } });
    expect(c).toMatchObject({ daysInMonth: 30, daysEmployed: 10, earnedBasic: 5000, otAmount: 500, gross: 5500, gratuity: 416.5, ssfEmployee: 0, tds: 55, net: 5445, errors: [] });
    const s = computePayslip({ from: "2026-12-16", to: "2027-01-14", bsMonth: 9, joinDate: "2020-01-01", leaveDate: null, basic: 20000, allowances: [], unpaidDays: 3,
      otHours: 0, otRate: 0, festival: 0, bonus: 0, arrears: 0, fine: 0, otherDeduction: 0, advanceRequested: 0, advanceOwed: 0, ssfRegistered: true,
      rules: { ssf_employee: 11, ssf_employer: 20, sst_waived_for_ssf: 1, retirement_cap_amount: 500000, retirement_cap_fraction: 33.333 }, tax: { slabs: [{ upto: 1000000, rate: 1 }], fallbackRate: 1, ytdTaxable: 0, ytdTds: 0, ytdRetirement: 0 } });
    expect(s).toMatchObject({ earnedBasic: 18000, ssfEmployee: 1980, ssfEmployer: 3600, gratuity: 0, tds: 0, net: 16020 }); // in SSF: no gratuity, the first slab waived
  });
});

describe("employees, salaries and an advance", () => {
  it("only the admin adds employees and salaries; other roles never see payroll", async () => {
    for (const who of ["staff", "super", "barista"]) expect((await api(who, "GET", "/payroll/employees")).status, who).toBe(403);
    expect((await api("acct", "POST", "/payroll/employees", { name: "X", joinDate: "2026-01-01", department: "kitchen" })).status).toBe(403);
    expect((await api("admin", "POST", "/payroll/employees", { name: "X", joinDate: "2026-01-01", department: "garden" })).body.error).toMatch(/department/);
    emp.ram = (await api("admin", "POST", "/payroll/employees", { name: "Ram", joinDate: "2026-01-01", department: "kitchen", pan: "123456789", otRate: 200 })).body;
    emp.sita = (await api("admin", "POST", "/payroll/employees", { name: "Sita", joinDate: "2026-12-16", department: "school" })).body;
    emp.hari = (await api("admin", "POST", "/payroll/employees", { name: "Hari", joinDate: "2027-01-05", department: "service" })).body;
    expect([emp.ram.code, emp.sita.code, emp.hari.code]).toEqual(["E-001", "E-002", "E-003"]);
    expect((await api("acct", "POST", `/payroll/employees/${emp.ram.id}/structures`, { effectiveFrom: "2026-01-01", basic: 20000 })).status).toBe(403);
    for (const [k, basic, allowances] of [["ram", 20000, [{ name: "Dearness", amount: 3000, taxable: true }]], ["sita", 30000, [{ name: "Transport", amount: 2000, taxable: false }]], ["hari", 15000, []]] as const) {
      const r = await api("admin", "POST", `/payroll/employees/${emp[k].id}/structures`, { effectiveFrom: "2026-01-01", basic, allowances });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
    }
  });

  it("an advance from the drawer: Dr 1350 / Cr 1100, counted in the drawer", async () => {
    expect((await api("acct", "POST", "/payroll/advances", { employeeId: emp.ram.id, amount: 5000, instalment: 6000, paidVia: "drawer", reason: "x" })).body.error).toMatch(/instalment/);
    const a = await api("acct", "POST", "/payroll/advances", { employeeId: emp.ram.id, amount: 5000, instalment: 2000, paidVia: "drawer", reason: "family emergency" });
    expect(a.body).toMatchObject({ voucherNo: "CV-2083/84-00001", amount: "5000.00" });
    emp.ramAdvance = a.body;
    const day = (await api("acct", "GET", "/cash/day?date=2026-12-20")).body;
    expect([day.staffCashTotal, day.expected - day.opening]).toEqual([5000, -5000]);
  });
});

describe("the Poush payroll", () => {
  it("a draft: proration, the default OT rate and advance instalment, the salary expense closed", async () => {
    setNow("2027-01-15T06:00:00Z");
    expect((await api("staff", "POST", "/payroll/runs", { month: "2083-09" })).status).toBe(403);
    const r = await api("acct", "POST", "/payroll/runs", { month: "2083-09" });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    run = r.body;
    expect((await api("acct", "POST", "/payroll/runs", { month: "2083-09" })).body.error).toMatch(/already has a payroll/);
    for (const n of ["Ram", "Sita", "Hari"]) slips[n] = await slipOf(n);
    expect(slips.Ram).toMatchObject({ daysEmployed: 30, earnedBasic: 20000, allowances: 3000, otRate: 200, advanceRecovery: 2000, gross: 23000, gratuity: 1666, tds: 230, net: 20770 });
    expect(slips.Sita).toMatchObject({ gross: 32000, taxable: 30000, tds: 300, net: 31700, gratuity: 2499, department: "school" });
    expect(slips.Hari).toMatchObject({ daysEmployed: 10, earnedBasic: 5000, tds: 50, net: 4950, gratuity: 416.5 });
    // salaries from the first payroll month are not expenses any more
    const ex = await api("acct", "POST", "/expenses", { type: "indirect", category: "Employee salaries and wages", amount: 1000, expenseDate: "2027-01-10", paymentMethod: "bank_transfer" });
    expect(ex.body.error).toMatch(/Payroll page/);
  });

  it("OT hours at the employee's rate; a fine is admin only and needs a reason", async () => {
    expect((await api("acct", "PATCH", `/payroll/payslips/${slips.Ram.payslipId}`, { otHours: 5 })).body).toMatchObject({ otAmount: "1000.00", gross: "24000.00", tds: "240.00", net: "21760.00" });
    expect((await api("acct", "PATCH", `/payroll/payslips/${slips.Ram.payslipId}`, { fine: 100, fineReason: "late" })).status).toBe(403);
    expect((await api("admin", "PATCH", `/payroll/payslips/${slips.Ram.payslipId}`, { fine: 100 })).body.error).toMatch(/reason for the fine/);
    expect((await api("admin", "PATCH", `/payroll/payslips/${slips.Ram.payslipId}`, { fine: 100, fineReason: "broke a cup" })).body.net).toBe("21660.00");
  });

  it("the month end does not post before approval; approval needs the rules confirmed and the admin", async () => {
    await postThrough("2026-12-16", "2027-01-13");
    const p = await api("acct", "POST", "/gl/days/2027-01-14/post", { note: "test" });
    expect(p.status).not.toBe(201);
    expect(JSON.stringify(p.body)).toMatch(/payroll for Poush 2083 is not approved/i);
    expect((await api("acct", "POST", `/payroll/runs/${run.id}/approve`)).status).toBe(403);
    const un = await api("admin", "POST", `/payroll/runs/${run.id}/approve`);
    expect(un.body.error).toMatch(/not confirmed: .*gratuity_rate.*2083\/84 tax slabs \(single\)/);
    expect((await api("acct", "POST", "/payroll/rules/gratuity_rate/confirm")).status).toBe(200);
    const rules = (await api("acct", "GET", "/payroll/rules")).body;
    for (const s of rules.slabs.filter((x: any) => x.fiscalYear === "2083/84")) expect((await api("acct", "POST", `/payroll/slabs/${s.id}/confirm`)).status).toBe(200);
    const ok = await api("admin", "POST", `/payroll/runs/${run.id}/approve`);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((await api("acct", "PATCH", `/payroll/payslips/${slips.Hari.payslipId}`, { otHours: 1 })).body.error).toMatch(/reopen/);
  }, 120000);

  it("posted on the month end (PY): by department, per employee, fines to 4200; everything agrees", async () => {
    await postThrough("2027-01-14", "2027-01-14");
    const l = await linesOf("payroll_run", run.id);
    const sum = (code: string, side: 3 | 4) => Math.round(l.filter(x => x[2] === code).reduce((t, x) => t + (x[side] as number), 0) * 100) / 100;
    expect(l.every(x => x[0] === "PY" && x[1] === "post")).toBe(true);
    expect([sum("6000", 3), sum("6010", 3), sum("6060", 3), sum("2300", 4), sum("2250", 4), sum("1350", 4), sum("2330", 4), sum("4200", 4)])
      .toEqual([29000, 32000, 4581.5, 58310, 590, 2000, 4581.5, 100]);
    expect(l.find(x => x[2] === "2300" && x[5] === emp.ram.id)?.[4]).toBe(21660);
    const row = await tbRow("2027-01-14");
    expect([row("6000"), row("6010"), row("2300"), row("2250"), row("1350"), row("2330")]).toEqual([29000, 32000, 58310, 590, 3000, 4581.5]);
    const tds = (await api("acct", "GET", "/reports/tds-payable?month=2083-09")).body;
    expect(tds.lines.filter((x: any) => x.type === "salary").map((x: any) => x.tds)).toEqual([50, 240, 300]); // Hari, Ram, Sita
    expect(tds.check.agrees).toBe(true);
    const pl = (await api("acct", "GET", "/reports/profit-loss?month=2083-09")).body;
    expect(pl.check.ok).toBe(true);
    expect(JSON.stringify(pl)).toMatch(/Trainer salaries/);
    const bs = (await api("acct", "GET", "/reports/balance-sheet?at=2027-01-14&compare=prev")).body;
    expect(bs.balanced).toBe(true);
  }, 120000);

  it("reopened before the lock and approved again: the next day reverses and reposts", async () => {
    expect((await api("acct", "POST", `/payroll/runs/${run.id}/reopen`, { reason: "x" })).status).toBe(403);
    expect((await api("admin", "POST", `/payroll/runs/${run.id}/reopen`, {})).body.error).toMatch(/reason/);
    expect((await api("admin", "POST", `/payroll/runs/${run.id}/reopen`, { reason: "Hari's overtime was missed" })).status).toBe(200);
    expect((await api("acct", "PATCH", `/payroll/payslips/${slips.Hari.payslipId}`, { otHours: 2, otRate: 250 })).body).toMatchObject({ gross: "5500.00", tds: "55.00", net: "5445.00" });
    expect((await api("admin", "POST", `/payroll/runs/${run.id}/approve`)).status).toBe(200);
    setNow("2027-01-16T06:00:00Z");
    await postThrough("2027-01-15", "2027-01-15");
    const kinds = (await linesOf("payroll_run", run.id)).map(x => `${x[0]}:${x[1]}`);
    expect([...new Set(kinds)]).toEqual(["PY:post", "JV:reverse"]);
    const row = await tbRow("2027-01-15");
    expect([row("2300"), row("2250"), row("6000")]).toEqual([58805, 595, 29500]);
  }, 120000);

  it("payments: bank (PV), the drawer (CV, counted in the drawer), never more than owed; reopen refused once paid", async () => {
    expect((await api("acct", "POST", "/payroll/payments", { runId: run.id, employeeId: emp.ram.id, paidVia: "bank", bankAccount: "nabil" })).body).toMatchObject({ voucherNo: "PV-2083/84-00001", amount: "21660.00" });
    expect((await api("acct", "POST", "/payroll/payments", { runId: run.id, employeeId: emp.sita.id, paidVia: "drawer" })).body).toMatchObject({ voucherNo: "CV-2083/84-00002", amount: "31700.00" });
    expect((await api("acct", "POST", "/payroll/payments", { runId: run.id, employeeId: emp.hari.id, amount: 2000, paidVia: "cheque", bankAccount: "hbl" })).status).toBe(201);
    expect((await api("acct", "POST", "/payroll/payments", { runId: run.id, employeeId: emp.hari.id, amount: 3450, paidVia: "cheque", bankAccount: "hbl" })).body.error).toMatch(/Rs\. 3445\.00/);
    const day = (await api("acct", "GET", "/cash/day?date=2027-01-16")).body;
    expect(day.staffCashTotal).toBe(31700);
    expect((await api("admin", "POST", `/payroll/runs/${run.id}/reopen`, { reason: "x" })).body.error).toMatch(/arrears/);
    expect((await register()).totals).toMatchObject({ net: 58805, paid: 55360, owed: 3445, gratuity: 4581.5 });
  });

  it("7-fix: after a drawer salary, a supervisor and the head barista get the total only, never a name or a row", async () => {
    const full = (await api("acct", "GET", "/cash/day?date=2027-01-16")).body;
    expect(full.staffCash).toEqual([expect.objectContaining({ kind: "salary", employee: "Sita", amount: 31700 })]);
    for (const who of ["super", "barista"]) {
      const d = await api(who, "GET", "/cash/day?date=2027-01-16");
      expect(d.status, who).toBe(200);
      expect(d.body).toMatchObject({ staffCash: [], staffCashTotal: 31700, expected: full.expected });
      expect((await api(who, "GET", "/cash/day?date=2026-12-20")).body).toMatchObject({ staffCash: [], staffCashTotal: 5000 }); // the advance
      // every route this role can read: nothing names an employee or shows a pay row
      const readable = ["/cash/day?date=2027-01-16", "/cash/day?date=2026-12-20", "/cash/history"];
      for (const path of readable) {
        const r = await api(who, "GET", path);
        expect(r.status, `${who} ${path}`).toBe(200);
        expect(JSON.stringify(r.body), `${who} ${path}`).not.toMatch(/Sita|Ram\b|Hari|"staffCash":\[\{|21660|31700\.?0*,"employee"/);
      }
      const refused = ["/payroll/employees", "/payroll/register?month=2083-09", "/payroll/payments", "/payroll/advances", "/payroll/rules", "/payroll/reports/salary-tds?month=2083-09",
        "/payroll/reports/ssf?month=2083-09", "/reports/day-book?from=2027-01-14&to=2027-01-16", "/reports/ledger/2300?from=2027-01-14&to=2027-01-16", "/reports/tds-payable?month=2083-09",
        `/reports/source/payroll_run/${run.id}`, "/reports/source/salary_payment/1", "/gl/days/2027-01-14", "/gl/months/2083/9", "/reports/export/payroll-register?month=2083-09&format=xlsx",
        "/costing/month-summary?month=2027-01", "/profit/net-daily"];
      for (const path of refused) expect((await api(who, "GET", path)).status, `${who} ${path}`).toBe(403);
    }
    expect((await api("staff", "GET", "/cash/day?date=2027-01-16")).status).toBe(403);
  });

  it("deposits: TDS within the 5b limit (salary included); no SSF while nobody is registered", async () => {
    expect((await api("acct", "GET", "/tax-payments/suggest?month=2083-09")).body).toMatchObject({ withheld: 595, toDeposit: 595 });
    expect((await api("acct", "POST", "/tax-payments", { kind: "tds_deposit", month: "2083-09", paymentDate: "2027-01-16", bankAccount: "nabil", amount: 600 })).body.error).toMatch(/more than the TDS/);
    expect((await api("acct", "POST", "/tax-payments", { kind: "tds_deposit", month: "2083-09", paymentDate: "2027-01-16", bankAccount: "nabil" })).status).toBe(201);
    expect((await api("acct", "POST", "/tax-payments", { kind: "ssf_deposit", month: "2083-09", paymentDate: "2027-01-16", bankAccount: "nabil" })).body.error).toMatch(/No SSF to deposit/);
    const ssf = (await api("acct", "GET", "/payroll/reports/ssf?month=2083-09")).body;
    expect(ssf).toMatchObject({ registered: 0, list: [], toDeposit: 0 });
    expect(ssf.note).toMatch(/not registered/);
    const st = (await api("acct", "GET", "/payroll/reports/salary-tds?month=2083-09")).body;
    expect(st.totals).toEqual({ taxable: 59500, tds: 595 }); // 24,000 + 30,000 + 5,500
    expect(st.list.find((l: any) => l.name === "Sita").noPan).toBe(true);
  });

  it("advances: recovered on the payslip, never voided once recovered; month close and no payroll; drill-down; exports", async () => {
    expect((await api("admin", "POST", `/payroll/advances/${emp.ramAdvance.id}/void`, { reason: "x" })).body.error).toMatch(/already recovered/);
    const e = (await api("acct", "GET", `/payroll/employees/${emp.ram.id}`)).body;
    expect(e.advance.owed).toBe(3000);
    const magh = (await api("acct", "GET", "/gl/months/2083/10")).body;
    expect(magh.blockers.join(" ")).toMatch(/payroll for Magh 2083 is not approved/);
    expect((await api("acct", "POST", "/payroll/no-payroll", { month: "2083-10", reason: "x" })).status).toBe(403);
    expect((await api("admin", "POST", "/payroll/no-payroll", { month: "2083-10", reason: "closed for the month" })).status).toBe(200);
    expect((await api("acct", "GET", "/gl/months/2083/10")).body.blockers.join(" ")).not.toMatch(/payroll/);
    expect((await api("acct", "GET", "/gl/months/2083/9")).body.blockers.join(" ")).not.toMatch(/payroll/);
    expect(JSON.stringify((await api("acct", "GET", `/reports/source/payroll_run/${run.id}`)).body)).toMatch(/Net pay.*58805/);
    for (const r of ["payroll-register", "salary-tds", "ssf"]) for (const format of ["xlsx", "pdf"]) {
      const x = await fetch(`${base}/reports/export/${r}?month=2083-09&format=${format}`, { headers: { Authorization: `Bearer ${tokens.acct}` } });
      expect(x.status, `${r} ${format}`).toBe(200);
    }
    expect((await api("super", "GET", "/payroll/register?month=2083-09")).status).toBe(403);
  });

  it("migration 029 runs twice", async () => {
    await ctx.client.exec(mig("029_payroll.sql"));
    expect(Number((await ctx.client.query<any>(`SELECT count(*) AS n FROM payroll_rules`)).rows[0].n)).toBe(8);
    expect(Number((await ctx.client.query<any>(`SELECT count(*) AS n FROM income_tax_slabs`)).rows[0].n)).toBe(2);
  });
});

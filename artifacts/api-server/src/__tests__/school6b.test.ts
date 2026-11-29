// Step 6b: earning course fees over the course (docs/specs/step6-course-fees.md section 13, approved as recommended).
// PGlite + migrations 013 to 027, the real routes, posted through the day review.
//   A  Barista Basic Rs 30,000, 4 to 23 Jan 2027 (Poush 20 to Magh 9), 20 days: Ram (full), Hari (10% off: 27,000), Gita
//      (admitted on 10 Jan, after the start)
//   B  Milk Basics Rs 10,000 + a Rs 1,000 certificate earned at the end, 5 to 9 Jan (inside Poush): Sita, and Bina admitted
//      on 11 Jan, after it ended
//   C  Latte Art Rs 5,000 taxable (VAT on from 10 Jan) and D Coffee Theory Rs 3,000 exempt, both 11 to 12 Jan: Kiran
// Earning days and the cumulative earned (each admission; the entry is the day's total less earned before):
//   9 Jan (B ends)    Ram 9,000 + Hari 8,100 + Sita 11,000                                        = 28,100
//   11 Jan (Bina)     Ram 12,000 + Hari 10,800 + Gita 12,000 + Sita 11,000 + Bina 11,000 + C 2,500 + D 1,500 = 60,800 (entry 32,700)
//   12 Jan (C, D end) Ram 13,500 + Hari 12,150 + Gita 13,500 + 11,000 + 11,000 + 5,000 + 3,000     = 69,150 (entry 8,350)
//   14 Jan (Poush end) Ram 16,500 + Hari 14,850 + Gita 16,500 + 11,000 + 11,000 + 5,000 + 3,000    = 77,850 (entry 8,700)
//   A's end moved to 25 Jan after the Poush end: 25 Jan earns the rest, 117,000 - 77,850 = 39,150; 23 Jan earns nothing.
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
import { earnedOn, feeParts } from "../lib/feeEarning";

const mig = (f: string) => readFileSync(fileURLToPath(new URL(`../../../../db/migrations/${f}`, import.meta.url)), "utf8");
const MIGS = ["013_ledger_accounts_journal.sql", "014_ledger_posting.sql", "015_period_lock.sql", "016_stock_adjustments.sql", "017_report_indexes.sql", "018_report_settings.sql",
  "019_hotel_guests.sql", "020_vat_tds_ready.sql", "021_tds_payable.sql", "022_tds_receivable.sql", "023_input_vat.sql", "024_tds_receivable_rate.sql", "025_output_vat.sql", "026_vat_return.sql", "027_school_fees.sql"];
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
let sign: () => void = () => {};
const setNow = (iso: string) => { vi.setSystemTime(new Date(iso)); sign(); };
const c: Record<string, any> = {}, b: Record<string, any> = {}, e: Record<string, any> = {};

async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
const addDay = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
async function postThrough(from: string, to: string) {
  for (let d = from; d <= to; d = addDay(d, 1)) { const r = await api("acct", "POST", `/gl/days/${d}/post`, { note: "test" }); expect(r.status, `${d}: ${JSON.stringify(r.body)}`).toBe(201); }
}
const frEntries = async () => (await ctx.client.query<any>(`SELECT je.entry_date::text AS d, je.voucher_type, sum(jl.credit) FILTER (WHERE jl.account_code = '4100') AS cr4100, sum(jl.debit) FILTER (WHERE jl.account_code = '4100') AS dr4100
  FROM journal_entries je JOIN journal_lines jl ON jl.entry_id = je.id WHERE je.source_type = 'fee_recognition' GROUP BY je.id, je.entry_date, je.voucher_type ORDER BY je.id`)).rows
  .map((r: any) => [String(r.d).slice(0, 10), r.voucher_type, Number(r.cr4100 ?? 0) - Number(r.dr4100 ?? 0)]);
const report = async (at: string, who = "acct") => (await api(who, "GET", `/reports/advance-course-fees?at=${at}`)).body;
const admit = (who: string, batch: number, name: string, extra: Record<string, unknown> = {}) => api(who, "POST", "/school/enrolments", { batchId: batch, newStudent: { name }, ...extra });

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-30T06:00:00Z"));
  ctx = await freshDb();
  for (const f of MIGS) await ctx.client.exec(mig(f));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  const users: [string, string, number][] = [];
  for (const [username, role] of [["admin", "admin"], ["acct", "accountant"], ["staff", "staff"], ["barista", "head_barista"]]) {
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
  c.A = (await api("admin", "POST", "/school/courses", { code: "BB-1", name: "Barista Basic", fee: 30000, lengthDays: 20 })).body;
  c.B = (await api("admin", "POST", "/school/courses", { code: "MB-1", name: "Milk Basics", fee: 10000, lengthDays: 5, charges: [{ name: "Certificate", amount: 1000, earned: "end" }] })).body;
  b.A = (await api("admin", "POST", "/school/batches", { courseId: c.A.id, name: "Magh", startDate: "2027-01-04" })).body;
  b.B = (await api("admin", "POST", "/school/batches", { courseId: c.B.id, name: "Poush short", startDate: "2027-01-05" })).body;
  e.ram = (await admit("barista", b.A.id, "Ram")).body;
  e.hari = (await admit("admin", b.A.id, "Hari", { discount: { percent: 10, reason: "staff family" } })).body;
  e.sita = (await admit("barista", b.B.id, "Sita")).body;
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });
beforeEach(() => { vi.setSystemTime(new Date(Date.now() + 61000)); });

describe("the rule", () => {
  it("days given, the course part exact on the last day, the end part on the end day, no leftover paisa", () => {
    const p = { course: 30000, end: 0 };
    expect([earnedOn(p, "2027-01-04", "2027-01-23", "2027-01-14"), earnedOn(p, "2027-01-04", "2027-01-23", "2027-01-23"), earnedOn(p, "2027-01-04", "2027-01-23", "2027-01-03")]).toEqual([16500, 30000, 0]);
    // an odd fee over 7 days: 3 days at a month end, then the rest; together exactly the fee
    const q = { course: 1000, end: 0 }, mid = earnedOn(q, "2027-01-12", "2027-01-18", "2027-01-14"), last = earnedOn(q, "2027-01-12", "2027-01-18", "2027-01-18");
    expect([mid, last, Math.round((last - mid) * 100) / 100]).toEqual([428.57, 1000, 571.43]);
    expect(earnedOn({ course: 10000, end: 1000 }, "2027-01-05", "2027-01-09", "2027-01-08")).toBe(8000); // the certificate waits for the end
    expect(feeParts([{ kind: "course", amount: 1000, earned: "course" }, { kind: "charge", amount: 500, earned: "end" }, { kind: "discount", amount: -1200, earned: "course" }], 300)).toEqual({ course: 0, end: 300 });
  });
});

describe("Poush", () => {
  it("a late admission, VAT-taxable and exempt courses, and an invoice after the batch ended", async () => {
    setNow("2027-01-10T06:00:00Z");
    e.gita = (await admit("barista", b.A.id, "Gita")).body; // after the start (4 Jan)
    await ctx.client.query(`UPDATE ledger_settings SET vat_enabled = true, vat_start_date = '2027-01-10' WHERE id = 1`);
    c.C = (await api("admin", "POST", "/school/courses", { code: "LA-1", name: "Latte Art", fee: 5000, lengthDays: 2 })).body;
    c.D = (await api("admin", "POST", "/school/courses", { code: "CT-1", name: "Coffee Theory", fee: 3000, lengthDays: 2, vatTreatment: "exempt" })).body;
    b.C = (await api("admin", "POST", "/school/batches", { courseId: c.C.id, name: "Latte Jan", startDate: "2027-01-11" })).body;
    b.D = (await api("admin", "POST", "/school/batches", { courseId: c.D.id, name: "Theory Jan", startDate: "2027-01-11" })).body;
    e.kiranC = (await admit("barista", b.C.id, "Kiran", { newStudent: { name: "Kiran", phone: "9844444444" } })).body;
    e.kiranD = (await api("barista", "POST", "/school/enrolments", { batchId: b.D.id, customerId: e.kiranC.customerId })).body;
    expect([e.kiranC.invoice.total, e.kiranC.invoice.vatAmount, e.kiranD.invoice.total]).toEqual([5650, 650, 3000]);
    setNow("2027-01-11T06:00:00Z");
    e.bina = (await admit("barista", b.B.id, "Bina")).body; // the batch ended on 9 Jan
    expect(e.bina.status).toBe("admitted");
  });

  it("posted through the Poush end: one entry per earning day, earned to date less earned before (journal type FR)", async () => {
    setNow("2027-01-15T06:00:00Z");
    await postThrough("2026-12-16", "2027-01-14");
    expect(await frEntries()).toEqual([["2027-01-09", "FR", 28100], ["2027-01-11", "FR", 32700], ["2027-01-12", "FR", 8350], ["2027-01-14", "FR", 8700]]);
    const r = await report("2027-01-14");
    const by = (inv: string) => r.list.find((l: any) => l.invoiceNo === inv);
    expect(by(e.ram.invoice.invoiceNo)).toMatchObject({ billed: 30000, earned: 16500, toEarn: 13500, daysGiven: 11, days: 20 }); // 11 of 20 days
    expect(by(e.hari.invoice.invoiceNo)).toMatchObject({ billed: 27000, earned: 14850 }); // the net fee is earned
    expect(by(e.gita.invoice.invoiceNo)).toMatchObject({ earned: 16500 });                // the days already given before the admission
    expect(by(e.sita.invoice.invoiceNo)).toMatchObject({ billed: 11000, earned: 11000, toEarn: 0 });
    expect(by(e.kiranC.invoice.invoiceNo)).toMatchObject({ billed: 5000, earned: 5000 });  // the fee before VAT
    expect(r).toMatchObject({ lastEarningDay: "2027-01-14", totals: { billed: 117000, earned: 77850, toEarn: 39150 }, check: { ledger: 39150, agrees: true } });
    const tb = (await api("acct", "GET", "/reports/trial-balance?to=2027-01-14")).body;
    const row = (code: string) => tb.rows.find((x: any) => x.code === code)?.balance ?? 0;
    expect(tb.balanced).toBe(true);
    expect([row("2350"), row("4100"), row("2200")]).toEqual([39150, 77850, 2080]); // VAT only from the invoices: Kiran 650 + Bina 1,430 (admitted with VAT on)
    const pl = (await api("acct", "GET", "/reports/profit-loss?month=2083-09")).body;
    expect(pl.check.ok).toBe(true);
    const bs = (await api("acct", "GET", "/reports/balance-sheet?at=2027-01-14&compare=prev")).body;
    expect(bs.balanced).toBe(true);
    expect(bs.rows.find((x: any) => x.key === "2350").values.current).toBe(39150);
  }, 120000);

  it("the drill-down lists each admission", async () => {
    const d = (await api("acct", "GET", "/reports/source/fee_recognition/20270114")).body;
    expect(JSON.stringify(d)).toMatch(/Earned to date.*77850/);
    expect(JSON.stringify(d)).toMatch(/11\/20 days: Rs\. 16500\.00 of 30000\.00/);
  });
});

describe("Magh: a batch made longer after it started", () => {
  it("the difference waits for the next earning day; Poush is never re-posted; 25 Jan earns the rest", async () => {
    setNow("2027-01-16T06:00:00Z");
    const ch = await api("admin", "PATCH", `/school/batches/${b.A.id}`, { endDate: "2027-01-25", reason: "two days lost to a strike" });
    expect(ch.status, JSON.stringify(ch.body)).toBe(200);
    // the review of the 15th: 2350 still agrees with the fees billed less earned; the school's own figure differs until 25 Jan
    const rv = (await api("acct", "GET", "/gl/days/2027-01-15")).body;
    expect(rv.reconciliation.find((x: any) => x.check.startsWith("Advance course fees")).ok).toBe(true);
    expect(rv.reconciliation.find((x: any) => x.check.startsWith("Course fees earned (4100)"))).toMatchObject({ ok: false, ledger: 77850, operational: 73500 }); // 11/22 days now
    expect(rv.late.filter((l: any) => l.sourceType === "fee_recognition")).toEqual([]);
    setNow("2027-01-26T06:00:00Z");
    await postThrough("2027-01-15", "2027-01-25");
    expect((await frEntries()).slice(4)).toEqual([["2027-01-25", "FR", 39150]]); // nothing on the 23rd any more
    const r = await report("2027-01-25");
    expect(r.list.find((l: any) => l.invoiceNo === e.ram.invoice.invoiceNo)).toMatchObject({ earned: 30000, toEarn: 0 }); // 16,500 then 13,500
    expect(r).toMatchObject({ totals: { billed: 117000, earned: 117000, toEarn: 0 }, check: { ledger: 0, agrees: true } });
    const tb = (await api("acct", "GET", "/reports/trial-balance?to=2027-01-25")).body;
    expect(tb.rows.find((x: any) => x.code === "4100")?.balance).toBe(117000);
  }, 120000);

  it("re-posting a reopened (locked) day does not earn twice", async () => {
    const ro = await api("admin", "POST", "/gl/days/2027-01-14/reopen", { reason: "test the re-post" });
    expect(ro.status, JSON.stringify(ro.body)).toBeLessThan(300);
    // a reopened day's changes are posted with the next day: its fee earning is never re-checked or posted again
    setNow("2027-01-27T06:00:00Z");
    const rv = (await api("acct", "GET", "/gl/days/2027-01-26")).body;
    expect(rv.late.filter((l: any) => l.sourceType === "fee_recognition")).toEqual([]);
    await postThrough("2027-01-26", "2027-01-26");
    expect((await frEntries()).filter(x => x[0] === "2027-01-14")).toEqual([["2027-01-14", "FR", 8700]]);
    expect((await frEntries()).length).toBe(5);
    expect((await api("acct", "GET", "/reports/trial-balance?to=2027-01-25")).body.rows.find((x: any) => x.code === "4100")?.balance).toBe(117000);
  });

  it("the Poush month review has no 2350 blocker; the report's access and exports", async () => {
    const m = (await api("acct", "GET", "/gl/months/2083/9")).body;
    expect(m.blockers.join(" ")).not.toMatch(/Advance course fees/);
    expect(m.checks.find((x: any) => x.check.startsWith("Advance course fees"))).toMatchObject({ ok: true, ledger: 39150 });
    expect((await report("2027-01-25", "barista")).totals.billed).toBe(117000);
    expect((await api("staff", "GET", "/reports/advance-course-fees?at=2027-01-25")).status).toBe(403);
    const x = await fetch(`${base}/reports/export/advance-course-fees?format=xlsx&at=2027-01-25`, { headers: { Authorization: `Bearer ${tokens.acct}` } });
    expect(x.status).toBe(200);
    expect(x.headers.get("content-disposition")).toMatch(/LHC_AdvanceCourseFees_2027-01-25\.xlsx/);
    expect((await fetch(`${base}/reports/export/advance-course-fees?format=pdf&at=2027-01-25`, { headers: { Authorization: `Bearer ${tokens.acct}` } })).status).toBe(200);
  });
});

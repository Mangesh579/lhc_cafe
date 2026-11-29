// Step 6a: the barista school (docs/specs/step6-course-fees.md, owner's answers 2026-11-28). PGlite + migrations 013 to
// 027, the real routes. Courses and batches, admission with one fee invoice for the whole fee (FI-), instalments as due
// dates, receipts set against fee invoices (with a sponsor's TDS), posting Dr 1300 / Cr 2350 (and Cr 2200 when taxable
// with VAT on), and everything agreeing. The clock starts on 30 Dec 2026.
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

import { eq } from "drizzle-orm";
import { usersTable, loyaltyCustomersTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";
import { admissionFee, buildSchedule, instalmentsDue } from "../lib/school";

const mig = (f: string) => readFileSync(fileURLToPath(new URL(`../../../../db/migrations/${f}`, import.meta.url)), "utf8");
const MIGS = ["013_ledger_accounts_journal.sql", "014_ledger_posting.sql", "015_period_lock.sql", "016_stock_adjustments.sql", "017_report_indexes.sql", "018_report_settings.sql",
  "019_hotel_guests.sql", "020_vat_tds_ready.sql", "021_tds_payable.sql", "022_tds_receivable.sql", "023_input_vat.sql", "024_tds_receivable_rate.sql", "025_output_vat.sql", "026_vat_return.sql", "027_school_fees.sql"];
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
let sign: () => void = () => {};
const setNow = (iso: string) => { vi.setSystemTime(new Date(iso)); sign(); };
const ids: Record<string, any> = {};
let sponsor = 0;

async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
const entryOf = async (day: string, type: string, id: number) => ((await api("acct", "GET", `/gl/days/${day}`)).body.entries ?? []).find((e: any) => e.sourceType === type && e.sourceId === id);
const lines = (e: any) => e.lines.map((l: any) => [l.accountCode, l.debit, l.credit, l.customerId ?? null]);
const addDay = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
async function postThrough(from: string, to: string) {
  for (let d = from; d <= to; d = addDay(d, 1)) { const r = await api("acct", "POST", `/gl/days/${d}/post`, { note: "test" }); expect(r.status, `${d}: ${JSON.stringify(r.body)}`).toBe(201); }
}
const balance = async (id: number) => (await api("acct", "GET", "/receivables/customers")).body.customers.find((c: any) => c.customerId === id);

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-30T06:00:00Z"));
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
  [{ id: sponsor }] = await ctx.db.insert(loyaltyCustomersTable).values({ name: "Hotel Everest Pvt Ltd", phone: "014400000", pan: "300000077" } as any).returning();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  await api("admin", "POST", "/gl/opening/lines", { accountCode: "1200", debit: 100000, memo: "Nabil" });
  expect((await api("admin", "POST", "/gl/opening/confirm")).status).toBeLessThan(300);
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });
beforeEach(() => { vi.setSystemTime(new Date(Date.now() + 61000)); });

describe("courses and batches", () => {
  it("the admin and head barista set up courses; others are refused; the batch ends after the course length", async () => {
    for (const who of ["staff", "super", "acct"]) expect((await api(who, "POST", "/school/courses", { code: "X1", name: "X", fee: 1, lengthDays: 1 })).status, who).toBe(403);
    expect((await api("admin", "POST", "/school/courses", { code: "?", name: "X", fee: 1, lengthDays: 1 })).body.error).toMatch(/course code/);
    const c = await api("barista", "POST", "/school/courses", { code: "bb-1", name: "Barista Basic", fee: 30000, lengthDays: 20, hours: 60, charges: [{ name: "Exam and certificate", amount: 2000, earned: "end" }] });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    ids.course = c.body.id;
    expect(c.body).toMatchObject({ code: "BB-1", vatTreatment: "taxable" });
    expect((await api("admin", "POST", "/school/courses", { code: "BB-1", name: "Again", fee: 1, lengthDays: 1 })).status).toBe(409);
    const b = await api("barista", "POST", "/school/batches", { courseId: ids.course, name: "Magh morning", startDate: "2027-01-04", capacity: 2 });
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    ids.batch = b.body.id;
    expect(b.body).toMatchObject({ startDate: "2027-01-04", endDate: "2027-01-23", status: "planned" }); // 20 calendar days, both included
    const list = (await api("super", "GET", "/school/courses")).body;
    expect(list[0].charges).toEqual([expect.objectContaining({ name: "Exam and certificate", amount: 2000, earned: "end" })]);
  });

  it("the pure rules: the fee, the discount, the instalments and what is still owed on each", () => {
    expect(admissionFee({ fee: 30000 }, [{ amount: 2000 }], { percent: 10 })).toEqual({ standard: 30000, charges: 2000, discount: 3000, net: 29000 });
    expect(admissionFee({ fee: 100 }, [], { amount: 101 })).toHaveProperty("error");
    expect(buildSchedule(undefined, 500, "2027-01-04")).toEqual([{ dueDate: "2027-01-04", amount: 500 }]);
    expect(buildSchedule([{ dueDate: "2027-01-10", amount: 100 }], 500, "2027-01-04")).toHaveProperty("error");
    expect(instalmentsDue([{ dueDate: "2026-12-30", amount: 16000 }, { dueDate: "2027-01-10", amount: 16000 }], 20000, "2027-01-12").map(i => [i.paid, i.owed, i.overdue]))
      .toEqual([[16000, 0, false], [4000, 12000, true]]);
  });
});

describe("admission and the fee invoice", () => {
  it("a supervisor admits a new student with two instalments: FI-2083/84-00001 for Rs 32,000 (VAT off)", async () => {
    const r = await api("super", "POST", "/school/enrolments", { batchId: ids.batch, newStudent: { name: "Ram Thapa", phone: "9811111111" },
      instalments: [{ dueDate: "2026-12-30", amount: 16000 }, { dueDate: "2027-01-10", amount: 16000 }] });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    ids.ram = r.body;
    expect(r.body).toMatchObject({ student: "Ram Thapa", standardFee: 30000, chargesTotal: 2000, netFee: 32000, invoice: { invoiceNo: "FI-2083/84-00001", total: 32000, vatAmount: 0, taxInvoiceNo: null }, owed: 32000 });
    const [stu] = await ctx.db.select().from(loyaltyCustomersTable).where(eq(loyaltyCustomersTable.id, r.body.customerId));
    expect(stu.kind).toBe("student");
    expect((await api("super", "POST", "/school/enrolments", { batchId: ids.batch, customerId: r.body.customerId })).status).toBe(409); // already admitted
    expect((await api("super", "POST", "/school/enrolments", { batchId: ids.batch, newStudent: { name: "Sita" }, instalments: [{ dueDate: "2027-01-04", amount: 100 }] })).body.error).toMatch(/add up to/);
  });

  it("a scholarship needs the admin and a reason; a sponsor is billed", async () => {
    const body = { batchId: ids.batch, newStudent: { name: "Sita Rai", phone: "9822222222" }, discount: { percent: 10 } };
    expect((await api("super", "POST", "/school/enrolments", body)).status).toBe(403);
    expect((await api("admin", "POST", "/school/enrolments", body)).body.error).toMatch(/reason/);
    const s = await api("admin", "POST", "/school/enrolments", { ...body, discount: { percent: 10, reason: "merit scholarship" } });
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    ids.sita = s.body;
    expect(s.body).toMatchObject({ discount: 3000, netFee: 29000, discountBy: "admin", invoice: { total: 29000 } });
    // a hotel pays for its staff: the invoice goes to the sponsor (no extra charges chosen)
    const h = await api("barista", "POST", "/school/enrolments", { batchId: ids.batch, newStudent: { name: "Hari KC" }, billToId: sponsor, chargeIds: [] });
    expect(h.status, JSON.stringify(h.body)).toBe(201);
    ids.hari = h.body;
    expect(h.body).toMatchObject({ billToId: sponsor, invoice: { total: 30000 }, capacityWarning: expect.stringMatching(/3 students for 2 places/) });
  });

  it("the entry: Dr 1300 (who is billed) / Cr 2350 Advance course fees", async () => {
    expect(lines(await entryOf("2026-12-30", "fee_invoice", ids.ram.invoice.id))).toEqual([["1300", 32000, 0, ids.ram.customerId], ["2350", 0, 32000, null]]);
    expect(lines(await entryOf("2026-12-30", "fee_invoice", ids.hari.invoice.id))).toEqual([["1300", 30000, 0, sponsor], ["2350", 0, 30000, null]]);
  });
});

describe("fees paid", () => {
  it("the head barista records Rs 16,000 against Ram's fee invoice; the balance, open invoices and instalments follow", async () => {
    const open = (await api("barista", "GET", `/receivables/open-invoices?customerId=${ids.ram.customerId}`)).body;
    expect(open).toEqual([expect.objectContaining({ kind: "fee", feeInvoiceId: ids.ram.invoice.id, invoiceNumber: "FI-2083/84-00001", outstanding: 32000, dueDate: "2026-12-30" })]);
    expect((await api("barista", "POST", "/receipts", { customerId: ids.ram.customerId, mode: "cash", amount: 40000, allocations: [{ feeInvoiceId: ids.ram.invoice.id, amount: 33000 }] })).body.error).toMatch(/only Rs\. 32000\.00 outstanding/);
    expect((await api("barista", "POST", "/receipts", { customerId: ids.ram.customerId, mode: "cash", amount: 100, allocations: [{ feeInvoiceId: ids.sita.invoice.id, amount: 100 }] })).body.error).toMatch(/not an open fee invoice|another customer/);
    const r = await api("barista", "POST", "/receipts", { customerId: ids.ram.customerId, mode: "cash", amount: 16000, allocations: [{ feeInvoiceId: ids.ram.invoice.id, amount: 16000 }] });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.allocations).toEqual([expect.objectContaining({ feeInvoiceId: ids.ram.invoice.id, invoiceNumber: "FI-2083/84-00001", amount: 16000 })]);
    expect(r.body.unallocated).toBe(0);
    expect(await balance(ids.ram.customerId)).toMatchObject({ kind: "student", invoiced: 32000, received: 16000, balance: 16000, outstanding: 16000, unallocated: 0, openInvoices: 1 });
    const d = (await api("acct", "GET", `/school/enrolments/${ids.ram.id}`)).body;
    expect(d.instalments.map((i: any) => [i.dueDate, i.paid, i.owed])).toEqual([["2026-12-30", 16000, 0], ["2027-01-10", 0, 16000]]);
    expect(d.receipts).toEqual([expect.objectContaining({ amount: 16000 })]);
    const led = (await api("acct", "GET", `/receivables/customers/${ids.ram.customerId}`)).body;
    expect(led.ledger.map((l: any) => [l.type, l.debit, l.credit])).toEqual([["fee_invoice", 32000, 0], ["receipt", 0, 16000]]);
    // the cafe never sees it: no points, no order
    const [stu] = await ctx.db.select().from(loyaltyCustomersTable).where(eq(loyaltyCustomersTable.id, ids.ram.customerId));
    expect(stu.totalPoints).toBe(0);
    expect((await ctx.client.query<any>(`SELECT count(*)::int AS n FROM orders`)).rows[0].n).toBe(0);
  });

  it("an advance first, allocated later; the sponsor's TDS settles its fee invoice", async () => {
    const adv = await api("barista", "POST", "/receipts", { customerId: ids.sita.customerId, mode: "nabil_qr", amount: 10000 });
    expect(adv.body.unallocated).toBe(10000);
    const al = await api("barista", "POST", `/receipts/${adv.body.id}/allocate`, { allocations: [{ feeInvoiceId: ids.sita.invoice.id, amount: 10000 }] });
    expect(al.status, JSON.stringify(al.body)).toBe(200);
    expect(al.body.unallocated).toBe(0);
    const t = await api("acct", "POST", "/receipts", { customerId: sponsor, mode: "bank", bankAccount: "nabil", amount: 29550, tdsAmount: 450, tdsReference: "eTDS-EV-1", allocations: [{ feeInvoiceId: ids.hari.invoice.id, amount: 30000 }] });
    expect(t.status, JSON.stringify(t.body)).toBe(201);
    expect(await balance(sponsor)).toMatchObject({ balance: 0, outstanding: 0 });
    const reg = (await api("acct", "GET", "/reports/tds-receivable?month=2083-09")).body;
    expect(reg.lines.find((l: any) => l.customerId === sponsor)).toMatchObject({ tds: 450, invoices: ["FI-2083/84-00003"] });
  });

  it("an instalment past its date is overdue", async () => {
    setNow("2027-01-12T06:00:00Z");
    expect(await balance(ids.ram.customerId)).toMatchObject({ overdue: 16000, oldestDue: "2027-01-10" });
    expect((await api("acct", "GET", `/receivables/open-invoices?customerId=${ids.ram.customerId}`)).body[0]).toMatchObject({ dueDate: "2027-01-10", daysOverdue: 2 });
  });
});

describe("everything agrees", () => {
  it("posted: Receivables, the 4b statement, 1300 and 2350 in the Trial Balance, the Balance Sheet", async () => {
    const review = (await api("acct", "GET", "/gl/days/2026-12-30")).body; // before posting (a posted day's review has no checks)
    expect(review.reconciliation.find((x: any) => x.check.startsWith("Receivables")).ok).toBe(true);
    await postThrough("2026-12-16", "2027-01-11");
    const tb = (await api("acct", "GET", "/reports/trial-balance?to=2027-01-11")).body;
    expect(tb.balanced).toBe(true);
    const row = (c: string) => tb.rows.find((r: any) => r.code === c)?.balance ?? 0;
    expect(row("2350")).toBe(91000);  // 32,000 + 29,000 + 30,000 billed, not earned yet (6b)
    expect(row("1300")).toBe(35000);  // 16,000 (Ram) + 19,000 (Sita) + 0 (the sponsor)
    const st = (await api("acct", "GET", `/reports/customers/${ids.ram.customerId}/statement?month=2083-09`)).body;
    expect(st.closing).toBe(16000);
    expect(st.agreement.agrees).toBe(true);
    expect(st.lines.map((l: any) => l.what)).toContain("Course fee");
    const bs = (await api("acct", "GET", "/reports/balance-sheet?at=2027-01-11&compare=prev")).body;
    expect(bs.balanced).toBe(true);
    expect(bs.rows.find((r: any) => r.key === "2350").values.current).toBe(91000);
  }, 120000);
});

describe("VAT, batch dates and access", () => {
  it("with VAT on: a taxable course gets a TI- number and 13% (Cr 2200); an exempt course is a non-taxable sale", async () => {
    await ctx.client.query(`UPDATE ledger_settings SET vat_enabled = true, vat_start_date = '2027-01-12' WHERE id = 1`);
    const tx = await api("admin", "POST", "/school/courses", { code: "LA-1", name: "Latte Art", fee: 10000, lengthDays: 5 });
    const ex = await api("admin", "POST", "/school/courses", { code: "EX-1", name: "Coffee Theory", fee: 5000, lengthDays: 3, vatTreatment: "exempt" });
    const bt = await api("admin", "POST", "/school/batches", { courseId: tx.body.id, name: "Latte Jan", startDate: "2027-01-20" });
    const be = await api("admin", "POST", "/school/batches", { courseId: ex.body.id, name: "Theory Jan", startDate: "2027-01-20" });
    const a = await api("barista", "POST", "/school/enrolments", { batchId: bt.body.id, customerId: ids.ram.customerId });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect(a.body.invoice).toMatchObject({ total: 11300, vatAmount: 1300, taxInvoiceNo: "TI-2083/84-00001" });
    const e = await api("barista", "POST", "/school/enrolments", { batchId: be.body.id, customerId: ids.ram.customerId });
    expect(e.body.invoice).toMatchObject({ total: 5000, vatAmount: 0, taxInvoiceNo: null });
    expect(lines(await entryOf("2027-01-12", "fee_invoice", a.body.invoice.id))).toEqual([["1300", 11300, 0, ids.ram.customerId], ["2350", 0, 10000, null], ["2200", 0, 1300, null]]);
    const vr = (await api("acct", "GET", "/reports/vat-return?month=2083-09")).body;
    expect(vr.sales.map((l: any) => [l.ref, l.taxable, l.nonTaxable, l.vat]), JSON.stringify(vr.sales)).toEqual(expect.arrayContaining([["TI-2083/84-00001", 10000, 0, 1300], ["FI-2083/84-00005", 0, 5000, 0]]));
    expect(vr.summary.output).toBe(1300);
    const ti = (await api("acct", "GET", "/reports/tax-invoices?month=2083-09")).body;
    expect(ti).toMatchObject({ count: 1, gapFree: true, first: "TI-2083/84-00001" });
  });

  it("batch dates are fixed once it has started (the admin, with a reason); staff are refused; migration 027 twice", async () => {
    setNow("2027-01-13T06:00:00Z");
    expect((await api("barista", "PATCH", `/school/batches/${ids.batch}`, { endDate: "2027-01-25" })).status).toBe(403);
    expect((await api("admin", "PATCH", `/school/batches/${ids.batch}`, { endDate: "2027-01-25" })).body.error).toMatch(/reason/);
    const ok = await api("admin", "PATCH", `/school/batches/${ids.batch}`, { endDate: "2027-01-25", reason: "two days lost to a strike" });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({ endDate: "2027-01-25", datesNote: expect.stringMatching(/strike/) });
    for (const [m, p] of [["GET", "/school/courses"], ["GET", "/school/batches"], ["GET", "/school/enrolments"], ["POST", "/school/enrolments"], ["GET", `/school/enrolments/${ids.ram.id}`]]) {
      expect((await api("staff", m, p, m === "POST" ? {} : undefined)).status, `${m} ${p}`).toBe(403);
    }
    await ctx.client.exec(mig("027_school_fees.sql"));
    await ctx.client.exec(mig("027_school_fees.sql"));
    const k = (await ctx.client.query<any>(`SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = 'loyalty_customers_kind_chk'`)).rows[0].d;
    expect(k).toMatch(/student/);
  });
});

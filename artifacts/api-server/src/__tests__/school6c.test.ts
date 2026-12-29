// Step 6c: withdrawal, fee credit notes, refunds, voids and completion (docs/specs/step6-course-fees.md section 14,
// approved as recommended). PGlite + migrations 013 to 028, the real routes, posted through the day review.
//   A  Barista Basic Rs 30,000, 4 to 23 Jan 2027 (20 days): Ram (paid 15,000), Hari (paid 25,000), Gita (a sponsor's
//      receipt of 9,850 + TDS 150), Mina (completes)
//   S  Milk Basics Rs 10,000 from 1 Feb: Sita (cancelled before the start), Pat (voided, nothing paid or earned)
//   C  Latte Art Rs 10,000 taxable (VAT on from 10 Jan), 11 to 20 Jan: Kiran (withdrawn after 5 of 10 days)
// Withdrawals: Ram after 5 days (earned 7,500, FC 22,500, 7,500 released, RF 7,500); Hari after 13 days with Rs 12,000
// credited (default 10,500: 1,500 of earned days, Dr 4100); Gita after 13 days with Rs 9,000 (1,500 kept, earned later).
// Earning days: 14 Jan (Poush end) 61,000; 20 Jan (C ends) 78,500 to date (entry 17,500); 23 Jan (A ends) 83,000 (4,500).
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

const mig = (f: string) => readFileSync(fileURLToPath(new URL(`../../../../db/migrations/${f}`, import.meta.url)), "utf8");
const MIGS = ["013_ledger_accounts_journal.sql", "014_ledger_posting.sql", "015_period_lock.sql", "016_stock_adjustments.sql", "017_report_indexes.sql", "018_report_settings.sql",
  "019_hotel_guests.sql", "020_vat_tds_ready.sql", "021_tds_payable.sql", "022_tds_receivable.sql", "023_input_vat.sql", "024_tds_receivable_rate.sql", "025_output_vat.sql", "026_vat_return.sql",
  "027_school_fees.sql", "028_school_corrections.sql"];
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
let sign: () => void = () => {};
const setNow = (iso: string) => { vi.setSystemTime(new Date(iso)); sign(); };
const e: Record<string, any> = {}, n: Record<string, any> = {}, rc: Record<string, any> = {};
let batchA: any, batchS: any, batchC: any;

async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
const addDay = (d: string, k: number) => new Date(Date.parse(`${d}T00:00:00Z`) + k * 86400000).toISOString().slice(0, 10);
async function postThrough(from: string, to: string) {
  for (let d = from; d <= to; d = addDay(d, 1)) { const r = await api("acct", "POST", `/gl/days/${d}/post`, { note: "test" }); expect(r.status, `${d}: ${JSON.stringify(r.body)}`).toBe(201); }
}
const frEntries = async () => (await ctx.client.query<any>(`SELECT je.entry_date::text AS d, sum(jl.credit) FILTER (WHERE jl.account_code = '4100') AS cr, sum(jl.debit) FILTER (WHERE jl.account_code = '4100') AS dr
  FROM journal_entries je JOIN journal_lines jl ON jl.entry_id = je.id WHERE je.source_type = 'fee_recognition' GROUP BY je.id, je.entry_date ORDER BY je.id`)).rows
  .map((r: any) => [String(r.d).slice(0, 10), Number(r.cr ?? 0) - Number(r.dr ?? 0)]);
const linesOf = async (type: string, id: number) => (await ctx.client.query<any>(`SELECT je.voucher_type, je.kind, jl.account_code, jl.debit, jl.credit, jl.customer_id FROM journal_entries je JOIN journal_lines jl ON jl.entry_id = je.id
  WHERE je.source_type = $1 AND je.source_id = $2 ORDER BY je.id, jl.id`, [type, id])).rows.map((r: any) => [r.voucher_type, r.kind, r.account_code, Number(r.debit), Number(r.credit), r.customer_id]);
const tbRow = async (to: string) => { const tb = (await api("acct", "GET", `/reports/trial-balance?to=${to}`)).body; expect(tb.balanced).toBe(true); return (code: string) => tb.rows.find((x: any) => x.code === code)?.balance ?? 0; };
const admit = (batch: number, name: string) => api("barista", "POST", "/school/enrolments", { batchId: batch, newStudent: { name } });
const balanceOf = async (customerId: number) => (await api("acct", "GET", `/receivables/customers/${customerId}`)).body.balance;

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
  const cA = (await api("admin", "POST", "/school/courses", { code: "BB-1", name: "Barista Basic", fee: 30000, lengthDays: 20 })).body;
  const cS = (await api("admin", "POST", "/school/courses", { code: "MB-1", name: "Milk Basics", fee: 10000, lengthDays: 5 })).body;
  batchA = (await api("admin", "POST", "/school/batches", { courseId: cA.id, name: "Magh", startDate: "2027-01-04" })).body;
  batchS = (await api("admin", "POST", "/school/batches", { courseId: cS.id, name: "Falgun", startDate: "2027-02-01" })).body;
  for (const [k, b] of [["ram", batchA], ["hari", batchA], ["gita", batchA], ["mina", batchA], ["sita", batchS], ["pat", batchS]] as const) {
    e[k] = (await admit(b.id, k[0].toUpperCase() + k.slice(1))).body;
    expect(e[k].invoice?.total, JSON.stringify(e[k])).toBeGreaterThan(0);
  }
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });
beforeEach(() => { vi.setSystemTime(new Date(Date.now() + 61000)); });

async function payAll() {
  const pay = async (k: string, body: Record<string, unknown>, amount: number) => {
    const r = await api("acct", "POST", "/receipts", { customerId: e[k].customerId, mode: "bank", bankAccount: "nabil", ...body, allocations: [{ feeInvoiceId: e[k].invoice.id, amount }] });
    expect(r.status, JSON.stringify(r.body)).toBe(201); return r.body;
  };
  rc.ram = await pay("ram", { amount: 15000 }, 15000);
  rc.hari = await pay("hari", { amount: 25000 }, 25000);
  rc.gita = await pay("gita", { amount: 9850, tdsAmount: 150, tdsReference: "eTDS-1" }, 10000);
}

describe("withdrawal after 5 of 20 days, with Rs 15,000 paid", () => {
  it("the default credit, roles, and the note: FC 22,500 (Dr 2350 / Cr 1300), 7,500 released", async () => {
    // 31 Dec: the days to the 30th posted (the 30th locks on 2 Jan), the receipts, and a void while its day is open
    setNow("2026-12-31T06:00:00Z");
    await postThrough("2026-12-16", "2026-12-30");
    await payAll();
    expect((await api("acct", "POST", `/school/fee-invoices/${e.pat.invoice.id}/void`, { reason: "entered twice" })).status).toBe(403);
    expect((await api("admin", "POST", `/school/fee-invoices/${e.hari.invoice.id}/void`, { reason: "x" })).body.error).toMatch(/Money is set against/);
    expect((await api("admin", "POST", `/school/fee-invoices/${e.pat.invoice.id}/void`, { reason: "entered twice" })).status).toBe(200);
    expect((await api("acct", "GET", `/school/enrolments/${e.pat.id}`)).body.status).toBe("cancelled");
    setNow("2027-01-09T06:00:00Z");
    await postThrough("2026-12-31", "2027-01-08");
    const d = await api("acct", "GET", `/school/enrolments/${e.ram.id}/withdrawal?lastDay=2027-01-08`);
    expect(d.body).toEqual({ remaining: 30000, earned: 7500, fee: 22500 });
    expect((await api("staff", "POST", `/school/enrolments/${e.ram.id}/withdraw`, { lastDay: "2027-01-08", reason: "moved abroad" })).status).toBe(403);
    expect((await api("barista", "POST", `/school/enrolments/${e.ram.id}/withdraw`, { lastDay: "2027-01-08", reason: "moved abroad" })).status).toBe(403);
    expect((await api("acct", "POST", `/school/enrolments/${e.ram.id}/withdraw`, { lastDay: "2027-01-08" })).body.error).toMatch(/reason/);
    expect((await api("acct", "POST", `/school/enrolments/${e.ram.id}/withdraw`, { lastDay: "2027-01-08", reason: "x", fee: 23000 })).body.error).toMatch(/give the reason/);
    const w = await api("acct", "POST", `/school/enrolments/${e.ram.id}/withdraw`, { lastDay: "2027-01-08", reason: "moved abroad" });
    expect(w.status, JSON.stringify(w.body)).toBe(200);
    n.ram = w.body.note;
    expect(n.ram).toMatchObject({ noteNo: "FC-2083/84-00001", kind: "withdrawal", fee: "22500.00", vatAmount: "0.00", part2350: "22500.00", part4100: "0.00" });
    expect(w.body.released).toBe(7500);
    const st = await api("acct", "GET", `/school/enrolments/${e.ram.id}`);
    expect(st.body).toMatchObject({ status: "withdrawn", withdrawnOn: "2027-01-08", credited: 22500 });
    const left = (await api("acct", "GET", `/school/refundable?customerId=${e.ram.customerId}`)).body;
    expect(left).toEqual([expect.objectContaining({ id: rc.ram.id, left: 7500, refundable: true })]);
    expect(await balanceOf(e.ram.customerId)).toMatchObject({ invoiced: 30000, creditNotes: 22500, received: 15000, balance: -7500, unallocated: 7500, outstanding: 0 });
  }, 120000);

  it("a refund: never more than the receipt has left; RF 7,500 (Dr 1300 / Cr bank); a void gives it back", async () => {
    expect((await api("barista", "POST", "/school/refunds", { receiptId: rc.ram.id, amount: 7500, paidVia: "online", bankAccount: "nabil", reason: "withdrawn" })).status).toBe(403);
    expect((await api("acct", "POST", "/school/refunds", { receiptId: rc.ram.id, amount: 7600, paidVia: "online", bankAccount: "nabil", reason: "withdrawn" })).body.error).toMatch(/more than the receipt has unallocated \(Rs\. 7500\.00\)/);
    expect((await api("acct", "POST", "/school/refunds", { receiptId: rc.ram.id, amount: 7500, paidVia: "online", reason: "withdrawn" })).body.error).toMatch(/Nabil or HBL/);
    const r1 = await api("acct", "POST", "/school/refunds", { receiptId: rc.ram.id, amount: 7500, paidVia: "online", bankAccount: "nabil", reference: "TRF-1", reason: "withdrawn" });
    expect(r1.body).toMatchObject({ voucherNo: "RF-2083/84-00001", amount: "7500.00", cvNo: null });
    expect((await api("acct", "POST", `/receipts/${rc.ram.id}/void`, { reason: "x" })).body.error).toMatch(/void the refund first/);
    expect((await api("acct", "POST", `/school/refunds/${r1.body.id}/void`, { reason: "wrong account" })).status).toBe(403);
    expect((await api("admin", "POST", `/school/refunds/${r1.body.id}/void`, { reason: "wrong account" })).status).toBe(200);
    expect((await api("acct", "GET", `/school/refundable?customerId=${e.ram.customerId}`)).body[0].left).toBe(7500);
    const r2 = await api("acct", "POST", "/school/refunds", { receiptId: rc.ram.id, amount: 7500, paidVia: "cheque", bankAccount: "nabil", reference: "CHQ-9", reason: "withdrawn" });
    expect(r2.body.voucherNo).toBe("RF-2083/84-00002");
    rc.ramRefund = r2.body;
    expect(await balanceOf(e.ram.customerId)).toMatchObject({ balance: 0, unallocated: 0, received: 7500 });
    const led = (await api("acct", "GET", `/receivables/customers/${e.ram.customerId}`)).body.ledger.map((l: any) => [l.type, l.debit, l.credit, l.balance]);
    expect(led).toEqual([["fee_invoice", 30000, 0, 30000], ["receipt", 0, 15000, 15000], ["fee_credit_note", 0, 22500, -7500], ["fee_refund", 7500, 0, 0]]);
  });

  it("a cancel before the start credits everything; a batch is cancelled only once its admissions are", async () => {
    expect((await api("acct", "POST", `/school/enrolments/${e.sita.id}/withdraw`, { reason: "x" })).body.error).toMatch(/not started: cancel/);
    const c = await api("acct", "POST", `/school/enrolments/${e.sita.id}/cancel`, { reason: "changed her mind" });
    expect(c.body.note).toMatchObject({ kind: "cancel", fee: "10000.00", part2350: "10000.00", total: "10000.00" });
    n.sita = c.body.note;
    expect((await api("acct", "GET", `/school/enrolments/${e.sita.id}`)).body.status).toBe("cancelled");
    // a cancelled batch needs each admission cancelled or withdrawn first
    expect((await api("admin", "PATCH", `/school/batches/${batchA.id}`, { status: "cancelled" })).body.error).toMatch(/still admitted/);
    expect((await api("admin", "PATCH", `/school/batches/${batchS.id}`, { status: "cancelled" })).status).toBe(200);
  });
});

describe("Poush end", () => {
  it("VAT-taxable course admitted; posted through the 14th: the note, the refund, the void reversed, one earning entry", async () => {
    setNow("2027-01-10T06:00:00Z");
    await ctx.client.query(`UPDATE ledger_settings SET vat_enabled = true, vat_start_date = '2027-01-10' WHERE id = 1`);
    const cC = (await api("admin", "POST", "/school/courses", { code: "LA-1", name: "Latte Art", fee: 10000, lengthDays: 10 })).body;
    batchC = (await api("admin", "POST", "/school/batches", { courseId: cC.id, name: "Latte Jan", startDate: "2027-01-11" })).body;
    e.kiran = (await admit(batchC.id, "Kiran")).body;
    expect(e.kiran.invoice).toMatchObject({ total: 11300, vatAmount: 1300, taxInvoiceNo: "TI-2083/84-00001" });
    setNow("2027-01-15T06:00:00Z");
    await postThrough("2027-01-09", "2027-01-14");
    expect(await linesOf("fee_credit_note", n.ram.id)).toEqual([["FN", "post", "2350", 22500, 0, null], ["FN", "post", "1300", 0, 22500, e.ram.customerId]]);
    expect(await linesOf("fee_refund", rc.ramRefund.id)).toEqual([["FD", "post", "1300", 7500, 0, e.ram.customerId], ["FD", "post", "1200", 0, 7500, null]]);
    expect(await linesOf("fee_invoice", e.pat.invoice.id)).toEqual([["FJ", "post", "1300", 10000, 0, e.pat.customerId], ["FJ", "post", "2350", 0, 10000, null],
      ["JV", "reverse", "1300", 0, 10000, e.pat.customerId], ["JV", "reverse", "2350", 10000, 0, null]]);
    // Ram 7,500 (frozen at the withdrawal), Hari, Gita, Mina 11/20 days 16,500 each, Kiran 4/10 days 4,000
    expect(await frEntries()).toEqual([["2027-01-14", 61000]]);
    const row = await tbRow("2027-01-14");
    expect([row("2350"), row("4100"), row("2200")]).toEqual([46500, 61000, 1300]); // 140,000 billed - 32,500 credited - 61,000 earned
    const r = (await api("acct", "GET", "/reports/advance-course-fees?at=2027-01-14")).body;
    expect(r.check).toMatchObject({ ledger: 46500, agrees: true });
    expect(r.list.find((l: any) => l.invoiceNo === e.ram.invoice.invoiceNo)).toMatchObject({ billed: 30000, credited: 22500, earned: 7500, toEarn: 0 });
    const rv = (await api("acct", "GET", "/gl/days/2027-01-14")).body;
    expect(rv.status).toBe("posted");
  }, 120000);
});

describe("Magh: more, less, VAT, the drawer; the earning stops", () => {
  it("Kiran's note carries its VAT share; the tax invoice is credited and the VAT return has a negative line", async () => {
    const w = await api("acct", "POST", `/school/enrolments/${e.kiran.id}/withdraw`, { lastDay: "2027-01-15", reason: "injury" });
    expect(w.body.note).toMatchObject({ fee: "5000.00", vatAmount: "650.00", total: "5650.00", part2350: "5000.00" });
    expect(w.body.released).toBe(0);
    n.kiran = w.body.note;
    const ti = (await api("acct", "GET", "/reports/tax-invoices?month=2083-09")).body;
    expect(ti.lines.find((l: any) => l.taxInvoiceNo === "TI-2083/84-00001")).toMatchObject({ status: "credited", notes: [n.kiran.noteNo] });
    const vr = (await api("acct", "GET", "/reports/vat-return?month=2083-10")).body;
    expect(vr.sales.find((l: any) => l.ref === n.kiran.noteNo)).toMatchObject({ kind: "fee_credit_note", against: "TI-2083/84-00001", taxable: -5000, vat: -650, total: -5650 });
  });

  it("more than the days not given takes earned days (Dr 4100); a drawer refund counts in the drawer; less keeps part", async () => {
    setNow("2027-01-17T06:00:00Z");
    expect((await api("acct", "GET", `/school/enrolments/${e.hari.id}/withdrawal?lastDay=2027-01-16`)).body).toEqual({ remaining: 30000, earned: 19500, fee: 10500 });
    const h = await api("acct", "POST", `/school/enrolments/${e.hari.id}/withdraw`, { lastDay: "2027-01-16", reason: "family", fee: 12000, feeReason: "goodwill" });
    expect(h.body.note).toMatchObject({ fee: "12000.00", part2350: "10500.00", part4100: "1500.00", defaultFee: "10500.00" });
    expect(h.body.released).toBe(7000); // 12,000 credited, 5,000 was still owed
    n.hari = h.body.note;
    const dr = await api("acct", "POST", "/school/refunds", { receiptId: rc.hari.id, amount: 7000, paidVia: "drawer", reason: "withdrawn" });
    expect(dr.body).toMatchObject({ voucherNo: "RF-2083/84-00003", cvNo: "CV-2083/84-00001" });
    const day = (await api("acct", "GET", "/cash/day?date=2027-01-17")).body;
    expect([day.feeRefundsTotal, day.expected - day.opening]).toEqual([7000, -7000]);
    expect((await api("acct", "POST", `/school/credit-notes/${n.hari.id}/void`, { reason: "x" })).status).toBe(403);
    expect((await api("admin", "POST", `/school/credit-notes/${n.hari.id}/void`, { reason: "x" })).body.error).toMatch(/void the refund first/);
    const g = await api("acct", "POST", `/school/enrolments/${e.gita.id}/withdraw`, { lastDay: "2027-01-16", reason: "work", fee: 9000, feeReason: "kept the kit fee" });
    expect(g.body.note).toMatchObject({ fee: "9000.00", part2350: "9000.00", part4100: "0.00" });
    expect((await api("acct", "POST", "/school/refunds", { receiptId: rc.gita.id, amount: 100, paidVia: "online", bankAccount: "hbl", reason: "x" })).body.error).toMatch(/carried TDS/);
    // a discount after admission (admin): at most the fee not yet credited or earned (Mina 14/20 days earned: 21,000)
    expect((await api("acct", "POST", `/school/enrolments/${e.mina.id}/adjust`, { fee: 100, reason: "x" })).status).toBe(403);
    expect((await api("admin", "POST", `/school/enrolments/${e.mina.id}/adjust`, { fee: 9500, reason: "x" })).body.error).toMatch(/at most Rs\. 9000\.00/);
  });

  it("posted through the batch end: nothing reversed for Ram; Hari and Gita settle the difference; everything agrees", async () => {
    setNow("2027-01-24T06:00:00Z");
    await postThrough("2027-01-15", "2027-01-23");
    expect(await frEntries()).toEqual([["2027-01-14", 61000], ["2027-01-20", 17500], ["2027-01-23", 4500]]);
    expect(await linesOf("fee_credit_note", n.hari.id)).toEqual([["FN", "post", "2350", 10500, 0, null], ["FN", "post", "4100", 1500, 0, null], ["FN", "post", "1300", 0, 12000, e.hari.customerId]]);
    expect(await linesOf("fee_credit_note", n.kiran.id)).toEqual([["FN", "post", "2350", 5000, 0, null], ["FN", "post", "2200", 650, 0, null], ["FN", "post", "1300", 0, 5650, e.kiran.customerId]]);
    const row = await tbRow("2027-01-23");
    expect([row("2350"), row("4100"), row("2200")]).toEqual([0, 81500, 650]); // 83,000 earned less 1,500 credited of earned days
    const r = (await api("acct", "GET", "/reports/advance-course-fees?at=2027-01-23")).body;
    expect(r.check).toMatchObject({ ledger: 0, agrees: true });
    const by = (inv: string) => r.list.find((l: any) => l.invoiceNo === inv);
    expect([by(e.ram.invoice.invoiceNo).earned, by(e.hari.invoice.invoiceNo).earned, by(e.gita.invoice.invoiceNo).earned, by(e.mina.invoice.invoiceNo).earned]).toEqual([7500, 19500, 21000, 30000]);
    expect((await balanceOf(e.hari.customerId)).balance).toBe(0);
    expect((await balanceOf(e.gita.customerId)).balance).toBe(11000);
    expect((await balanceOf(e.kiran.customerId)).balance).toBe(5650);
    const rv = (await api("acct", "GET", "/gl/days/2027-01-23")).body;
    expect(rv.status).toBe("posted");
    const pl = (await api("acct", "GET", "/reports/profit-loss?month=2083-10")).body;
    expect(pl.check.ok).toBe(true);
    const bs = (await api("acct", "GET", "/reports/balance-sheet?at=2027-01-23&compare=prev")).body;
    expect(bs.balanced).toBe(true);
    // the statement labels and the drill-down
    const stmt = JSON.stringify((await api("acct", "GET", `/reports/customers/${e.hari.customerId}/statement?from=2026-12-16&to=2027-01-23`)).body);
    expect(stmt).toMatch(/Fee credit note/);
    expect(stmt).toMatch(/Refund/);
    expect(JSON.stringify((await api("acct", "GET", `/reports/source/fee_credit_note/${n.hari.id}`)).body)).toMatch(/Earned days \(4100\).*1500/);
    expect(JSON.stringify((await api("acct", "GET", `/reports/source/fee_refund/${rc.ramRefund.id}`)).body)).toMatch(/RF-2083\/84-00002/);
  }, 120000);

  it("completion: the admin or the head barista, on or after the batch end, with a certificate", async () => {
    expect((await api("staff", "POST", `/school/enrolments/${e.mina.id}/complete`, {})).status).toBe(403);
    expect((await api("acct", "POST", `/school/enrolments/${e.mina.id}/complete`, {})).status).toBe(403);
    expect((await api("barista", "POST", `/school/enrolments/${e.ram.id}/complete`, {})).body.error).toMatch(/withdrawn/);
    expect((await api("barista", "POST", `/school/enrolments/${e.mina.id}/complete`, { certificateNo: "LHC-C-001" })).status).toBe(200);
    expect((await api("acct", "GET", `/school/enrolments/${e.mina.id}`)).body).toMatchObject({ status: "completed", certificateNo: "LHC-C-001", certificateDate: "2027-01-24", completedBy: "barista" });
  });

  it("the school reports: fees due with aging, fees collected with refunds apart, by batch; access and exports", async () => {
    const due = (await api("barista", "GET", "/reports/fees-due?at=2027-01-24")).body;
    expect(due.total).toBe(46650); // Gita 11,000 + Mina 30,000 + Kiran 5,650
    expect(Math.round((due.buckets.notDue + due.buckets.d30 + due.buckets.d60 + due.buckets.over60) * 100) / 100).toBe(46650);
    const col = (await api("acct", "GET", "/reports/fees-collected?from=2026-12-16&to=2027-01-24")).body;
    expect(col.totals).toEqual({ fees: 50000, released: 14500, refunds: 14500 }); // the voided refund is left out
    expect(col.refunds.map((r: any) => r.voucherNo)).toEqual(["RF-2083/84-00002", "RF-2083/84-00003"]);
    const bf = (await api("acct", "GET", `/reports/batch-fees?batchId=${batchA.id}`)).body;
    expect(bf.totals).toMatchObject({ billed: 120000, credited: 43500, paid: 35500, owed: 41000, earned: 78000 });
    expect(bf.list.map((l: any) => l.status)).toEqual(["withdrawn", "withdrawn", "withdrawn", "completed"]);
    expect((await api("staff", "GET", "/reports/fees-due?at=2027-01-24")).status).toBe(403);
    expect((await api("acct", "GET", "/reports/fees-collected?from=2027-01-24&to=2027-01-01")).status).toBe(400);
    for (const q of ["fees-due?at=2027-01-24", "fees-collected?from=2026-12-16&to=2027-01-24", `batch-fees?batchId=${batchA.id}`]) {
      for (const format of ["xlsx", "pdf"]) {
        const x = await fetch(`${base}/reports/export/${q}&format=${format}`, { headers: { Authorization: `Bearer ${tokens.acct}` } });
        expect(x.status, `${q} ${format}`).toBe(200);
      }
    }
  });

  // fix-cancel-twice: the note was read without a lock, so two voids at once each put the released money back (pnpm test:pg)
  it("a credit note voided twice at the same time puts the money it released back once (5 rounds)", async () => {
    const b = (await api("admin", "POST", "/school/batches", { courseId: batchS.courseId, name: "Chaitra", startDate: "2027-03-15" })).body;
    const z = (await admit(b.id, "Zed")).body;
    expect((await api("acct", "POST", "/receipts", { customerId: z.customerId, mode: "bank", bankAccount: "nabil", amount: 4000, allocations: [{ feeInvoiceId: z.invoice.id, amount: 4000 }] })).status).toBe(201);
    const allocated = async () => Number((await ctx.client.query<any>(`SELECT sum(amount) AS s FROM fee_allocations WHERE fee_invoice_id = ${z.invoice.id}`)).rows[0].s);
    for (let round = 0; round < 5; round++) {
      const c = await api("acct", "POST", `/school/enrolments/${z.id}/cancel`, { reason: "changed plans" });
      expect(c.status, JSON.stringify(c.body)).toBeLessThan(300);
      expect(await allocated()).toBe(0);
      const rs = await Promise.all([1, 2].map(() => api("admin", "POST", `/school/credit-notes/${c.body.note.id}/void`, { reason: "x" })));
      expect(await allocated(), `round ${round}: ${rs.map(r => r.status)}`).toBe(4000);
      expect(rs.map(r => r.status).sort()).toEqual([200, 400]);
    }
  });

  it("migration 028 runs twice", async () => {
    await ctx.client.exec(mig("028_school_corrections.sql"));
    const c = (await ctx.client.query<any>(`SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conrelid = 'fee_allocations'::regclass AND contype = 'c'`)).rows.map((r: any) => r.d);
    expect(c.join(" ")).toMatch(/<>/);
    expect(c.join(" ")).not.toMatch(/amount > /);
  });
});

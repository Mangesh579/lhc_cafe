// Counter sales (owner, 2026-12-11; migration 051): Sulimha sells souvenirs to people who are not guests. An invoice with no
// booking, paid in full at the sale on Sulimha's modes; the same number series, PDF, credit notes and registers; posted to
// Sulimha's book only (S4100, S2200, the cash box, machine or bank). LHC's figures stay exactly as they were.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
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
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
const ids: Record<string, number> = {};
const sale: Record<string, any> = {};
const USERS = [["admin", "admin"], ["acct", "accountant"], ["rec", "reception"], ["sup", "supervisor"]];
const r2 = (n: number) => Math.round(n * 100) / 100;

async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  const type = r.headers.get("content-type") ?? "";
  return { status: r.status, type, body: type.includes("json") ? await r.json() : null as any };
}
const ok = async (who: string, method: string, path: string, body?: unknown) => { const r = await api(who, method, path, body); expect(r.status, `${method} ${path}: ${JSON.stringify(r.body)}`).toBeLessThan(300); return r.body; };
async function at(day: string, time = "03:00") {
  vi.setSystemTime(new Date(`${day}T${time}:00Z`));
  const { signToken } = await import("../lib/auth");
  for (const [username, role] of USERS) tokens[username] = signToken({ id: ids[username], username, role, tokenVersion: 0 });
}
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
const bal = async (code: string) => r2(Number((await q(`SELECT COALESCE(SUM(jl.debit - jl.credit), 0) AS n FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id WHERE je.book = 'sulimha' AND jl.account_code = '${code}'`))[0].n));
const sell = (who: string, body: unknown) => api(who, "POST", "/hotel/counter-sales", body);
// LHC's views: every one must read the same after the counter sales and Sulimha's postings
const lhcViews = async () => {
  await at("2027-01-20"); // both snapshots at the same clock (the unposted-day count runs to today)
  const to = "2027-01-20", r = `from=2027-01-01&to=${to}`;
  const paths = [`/reports/trial-balance?to=${to}&hideZero=false`, `/reports/trial-balance?${r}&hideZero=false`, `/gl/trial-balance?to=${to}`, `/reports/profit-loss?${r}&compare=none`,
    `/reports/balance-sheet?at=${to}&compare=none`, "/reports/vat-return?month=2083-09", "/reports/vat-return?month=2083-10", `/reports/sales-register?${r}`, `/reports/day-book?${r}`,
    `/reports/book/1100?${r}`, `/reports/ledger/1300?${r}`, `/gl/journals?${r}`, "/gl/days", "/gl/accounts", "/gl/settings", "/gl/opening"];
  const out: Record<string, unknown> = {};
  for (const p of paths) out[p] = (await api("acct", "GET", p)).body;
  out["lhc rows"] = await q(`SELECT (SELECT count(*)::int FROM journal_entries WHERE book = 'lhc') AS entries, (SELECT count(*)::int FROM posting_days WHERE book = 'lhc') AS days, (SELECT count(*)::int FROM cash_movements) AS drawer`);
  return out;
};

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  ctx = await freshDb();
  await ctx.client.exec(mig("019_hotel_guests.sql"));
  for (const f of ["032_hotel_reservations.sql", "033_ird_pack.sql", "034_hotel_folio.sql", "044_hotel_platform_settlements.sql", "045_hotel_usd_numbers_bundles.sql", "046_ledger_books.sql", "047_sulimha_chart.sql",
    "051_hotel_counter_sales.sql", "051_hotel_counter_sales.sql", "054_ird_master_bill.sql", "055_ird_master_bill_payment.sql"]) await ctx.client.exec(mig(f)); // 051 twice: safe to run again
  holder.db = ctx.db;
  for (const [username, role] of USERS) [{ id: ids[username] }] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
  await at("2027-01-10");
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  await ok("admin", "PATCH", "/hotel/settings", { sulimhaBooksStart: "2027-01-11", sulimhaGoLiveDate: "2027-01-11" });
  await ok("acct", "POST", "/hotel/books/chart/approve", {});
  await ok("acct", "POST", "/hotel/books/opening/fill", {});
  await ok("acct", "POST", "/hotel/books/opening/confirm", {});
  sale.lhcBefore = await lhcViews();
  await at("2027-01-10");
}, 240000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("migration 051", () => {
  it("a payment belongs to a booking or to a counter sale, exactly one", async () => {
    await expect(ctx.client.query(`INSERT INTO hotel_payments (kind, mode, day, amount, created_by) VALUES ('payment', 'cash', '2027-01-10', 1, 't')`)).rejects.toThrow(/hotel_payments_owner_chk/);
    expect(await q(`SELECT is_nullable FROM information_schema.columns WHERE table_name IN ('hotel_invoices','hotel_payments') AND column_name = 'reservation_id'`)).toEqual([{ is_nullable: "YES" }, { is_nullable: "YES" }]);
  });
});

describe("counter sales", () => {
  it("VAT off: a cash sale of two souvenirs, SD- series, nothing added; reception sells, the accountant only views", async () => {
    await at("2027-01-11");
    expect((await sell("acct", {})).status).toBe(403);
    expect((await sell("sup", {})).status).toBe(403);
    expect((await sell("rec", { lines: [], payments: [] })).body.error).toMatch(/at least one item/);
    const s = (await sell("rec", { lines: [{ description: "Pashmina scarf", quantity: 2, unitPrice: 500 }], payments: [{ mode: "cash", amount: 1000 }] })).body;
    expect([s.invoiceNo, s.kind, s.reservationId, s.buyerName, s.total, s.vat, s.payments.map((p: any) => [p.mode, p.amount])]).toEqual(["SD-2083/84-00001", "invoice", null, "Walk-in customer", 1000, 0, [["cash", 1000]]]);
    sale.off = s;
    const list = await ok("acct", "GET", "/hotel/counter-sales?from=2027-01-11&to=2027-01-11");
    expect(list.sales.map((x: any) => [x.invoiceNo, x.items, x.total])).toEqual([["SD-2083/84-00001", "Pashmina scarf", 1000]]);
    // ?days counts back from the server's today (the screen never uses the browser's clock)
    expect((await ok("rec", "GET", "/hotel/counter-sales?days=1")).sales.map((x: any) => x.invoiceNo)).toEqual(["SD-2083/84-00001"]);
    expect((await ok("rec", "GET", "/hotel/counter-sales?days=1&to=2027-01-10")).sales).toEqual([]);
    await ok("admin", "PATCH", "/hotel/settings", { sulimhaVatEnabled: true, sulimhaVatStartDate: "2027-01-12", confirm: "SWITCH ON VAT" });
  });
  it("VAT on: on top (the default choice) by cash, inside by QR for a company with a PAN, and a mixed sale with a quick item's own mark", async () => {
    await at("2027-01-12");
    const lines = [{ description: "Thangka print", quantity: 1, unitPrice: 1000 }];
    expect((await sell("rec", { lines, payments: [{ mode: "cash", amount: 1130 }] })).body.error).toMatch(/added on top .* or is already inside/);
    expect((await sell("rec", { lines, addVat: true, payments: [{ mode: "cash", amount: 1000 }] })).body.error).toMatch(/add up to Rs. 1,000.00; the sale is Rs. 1,130.00/);
    expect((await sell("rec", { lines, addVat: true, payments: [{ mode: "nabil_pos_lhc", amount: 1130 }] })).body.error).toMatch(/Choose how it was paid/);
    sale.top = (await sell("rec", { lines, addVat: true, payments: [{ mode: "cash", amount: 1130 }] })).body;
    expect([sale.top.invoiceNo, sale.top.kind, sale.top.net, sale.top.vat, sale.top.total, sale.top.lines[0].includesVat]).toEqual(["SD-TI-2083/84-00001", "tax_invoice", 1000, 130, 1130, false]);
    expect((await sell("rec", { lines, addVat: false, buyerName: "Himal Traders", buyerPan: "12345", payments: [{ mode: "nabil_qr", amount: 1130 }] })).body.error).toMatch(/PAN has 9 digits/);
    sale.qr = (await sell("rec", { lines: [{ description: "Singing bowl", quantity: 1, unitPrice: 1130 }], addVat: false, buyerName: "Himal Traders Pvt. Ltd.", buyerPan: "600000001", buyerAddress: "Lalitpur",
      payments: [{ mode: "nabil_qr", amount: 1130, reference: "QR-77" }] })).body;
    expect([sale.qr.invoiceNo, sale.qr.buyerName, sale.qr.buyerPan, sale.qr.net, sale.qr.vat, sale.qr.total]).toEqual(["SD-TI-2083/84-00002", "Himal Traders Pvt. Ltd.", "600000001", 1000, 130, 1130]);
    // a typed line follows the sale (+ VAT); the quick item marked "VAT inside" keeps its mark
    sale.mix = (await sell("rec", { addVat: true, lines: [{ description: "Postcards", quantity: 4, unitPrice: 25 }, { description: "Prayer flags", quantity: 1, unitPrice: 226, addVat: false }],
      payments: [{ mode: "cash", amount: 200 }, { mode: "hbl_pos", amount: 139 }] })).body;
    expect([sale.mix.total, sale.mix.vat, sale.mix.lines.map((l: any) => [l.amount, l.vat, l.includesVat])]).toEqual([339, 39, [[113, 13, false], [226, 26, true]]]);
  });
  it("Build 3 A2: a counter sale's Method of payment is its own payments, the same on the print and in ird_master_bill", async () => {
    const { invoicePay } = await import("../routes/hotelFolio");
    const { invoiceView } = await import("../lib/hotelFolio");
    const { paymentMethod } = await import("../lib/hotelDocs");
    const all = ((await ctx.client.query(`SELECT i.id, m."Payment_Method" AS pm FROM hotel_invoices i JOIN ird_master_bill m ON m."Bill_no" = i.invoice_no WHERE i.reservation_id IS NULL`)) as any).rows;
    expect(all.length).toBeGreaterThanOrEqual(4);
    for (const r of all) expect(paymentMethod(await invoicePay(ctx.db, await invoiceView(ctx.db, r.id)), true), `sale ${r.id}`).toBe(r.pm);
    expect(all.find((r: any) => r.id === sale.off.id).pm).toBe("Cash");
    expect(all.every((r: any) => !/on the booking/.test(r.pm))).toBe(true);
  });
  it("the PDF is the receipt; a counter sale's payment has no receipt and is never voided", async () => {
    const pdf = await api("rec", "POST", `/hotel/invoices/${sale.qr.id}/print`, {});
    expect([pdf.status, pdf.type]).toEqual([200, "application/pdf"]);
    expect((await api("rec", "POST", `/hotel/invoices/${sale.qr.id}/print`, {})).status).toBe(403); // a reprint is the admin's
    const pay = sale.qr.payments[0];
    expect((await api("rec", "POST", `/hotel/payments/${pay.id}/print`, {})).body.error).toMatch(/counter sale's invoice is its receipt/);
    expect((await api("admin", "POST", `/hotel/payments/${pay.id}/void`, { reason: "x" })).body.error).toMatch(/issue a credit note/);
  });
  it("credit notes refund at once: QR by bank when today's takings do not cover it; part of the cash sale in cash", async () => {
    await at("2027-01-13");
    const all = { all: true, reason: "returned unused" };
    expect((await api("rec", "POST", `/hotel/invoices/${sale.qr.id}/credit-notes`, all)).status).toBe(403);
    expect((await api("acct", "POST", `/hotel/invoices/${sale.qr.id}/credit-notes`, all)).body).toMatchObject({ needsRefundMethod: true });
    expect((await api("acct", "POST", `/hotel/invoices/${sale.qr.id}/credit-notes`, { ...all, refundMethod: "machine" })).body.error).toMatch(/Today's takings on Sulimha Nabil QR \(Rs. 0.00\) do not cover/);
    const n1 = await ok("acct", "POST", `/hotel/invoices/${sale.qr.id}/credit-notes`, { ...all, refundMethod: "bank", refundBank: "nabil" });
    expect([n1.noteNo, n1.total, n1.vat, n1.refund]).toEqual(["SD-CN-2083/84-00001", 1130, 130, { mode: "bank_transfer", bank: "nabil", amount: 1130 }]);
    const line = sale.top.lines[0];
    expect((await api("acct", "POST", `/hotel/invoices/${sale.mix.id}/credit-notes`, { lines: [{ lineId: sale.mix.lines[1].id, amount: 226 }], reason: "x" })).body.error).toMatch(/Choose which payment/);
    const n2 = await ok("acct", "POST", `/hotel/invoices/${sale.top.id}/credit-notes`, { lines: [{ lineId: line.id, amount: 565 }], reason: "one of two returned" });
    expect([n2.total, n2.vat, n2.refund]).toEqual([565, 65, { mode: "cash", bank: null, amount: 565 }]);
    // the sale's view shows the refunds
    const v = await ok("acct", "GET", `/hotel/counter-sales/${sale.top.id}`);
    expect(v.payments.map((p: any) => [p.kind, p.mode, p.amount])).toEqual([["payment", "cash", 1130], ["refund", "cash", 565]]);
    expect(v.open).toBe(565);
  });
  it("Sulimha's sales register and payments list them; its VAT is the invoices' VAT less the credit notes'", async () => {
    const reg = await ok("acct", "GET", "/reports/hotel-sales-register?from=2027-01-11&to=2027-01-13");
    expect(reg.lines.map((l: any) => [l.billNo, l.ref, l.pan, l.total, l.vat])).toEqual([
      // Build 3 A3: each credit note directly after its own invoice
      ["SD-2083/84-00001", "Counter sale", null, 1000, 0], ["SD-TI-2083/84-00001", "Counter sale", null, 1130, 130], ["SD-CN-2083/84-00002", "SD-TI-2083/84-00001", null, -565, -65],
      ["SD-TI-2083/84-00002", "Counter sale", "600000001", 1130, 130], ["SD-CN-2083/84-00001", "SD-TI-2083/84-00002", "600000001", -1130, -130], ["SD-TI-2083/84-00003", "Counter sale", null, 339, 39]]);
    expect(reg.totals.vat).toBe(104);
    const pays = await ok("acct", "GET", "/reports/hotel-payments?from=2027-01-11&to=2027-01-13");
    expect(pays.receivedTotal).toBe(r2(1000 + 1130 + 1130 + 339 - 1130 - 565));
    expect(pays.lines[0].guest).toBe("Counter sale SD-2083/84-00001");
  });
  it("posts to Sulimha's book only: S4100 and S2200 against the cash box, the machine, the QR or the bank; every check agrees", async () => {
    await at("2027-01-14");
    for (const day of ["2027-01-11", "2027-01-12", "2027-01-13"]) {
      const p = await ok("acct", "POST", `/hotel/books/days/${day}/post`, {});
      expect(p.checks.filter((c: any) => !c.agrees), day).toEqual([]);
    }
    expect(await bal("S1100")).toBe(1765);   // 1000 + 1130 + 200 - 565 refunded in cash
    expect(await bal("S1270")).toBe(1130);   // the QR still pays the sale in full (refunded by bank)
    expect(await bal("S1260")).toBe(139);    // HBL POS
    expect(await bal("S1200")).toBe(-1130);  // the QR refund paid from Nabil
    expect(await bal("S4100")).toBe(-3300);  // net 1000 + 1000 + 1000 + 300
    expect(await bal("S2200")).toBe(-104);   // 130 + 130 + 39 - 130 - 65
    expect(await bal("S4900")).toBe(1500);   // credited net 1000 + 500
    expect(await bal("S1300")).toBe(0);      // no guest receivable
    const es = await q(`SELECT voucher_type AS v, source_ref AS ref FROM journal_entries WHERE book = 'sulimha' AND source_type IN ('hotel_invoice','hotel_credit_note') ORDER BY id`);
    expect(es.map(e => `${e.v} ${e.ref}`)).toEqual(["SSJ SD-2083/84-00001", "SSJ SD-TI-2083/84-00001", "SSJ SD-TI-2083/84-00002", "SSJ SD-TI-2083/84-00003", "SCN SD-CN-2083/84-00001", "SCN SD-CN-2083/84-00002"]);
    expect(await q(`SELECT count(*)::int AS n FROM journal_entries WHERE book = 'sulimha' AND source_type = 'hotel_payment'`)).toEqual([{ n: 0 }]); // the sale's entry holds its money
  });
  it("LHC's figures are unchanged: every LHC view reads the same as before the first sale", async () => {
    const after = await lhcViews();
    const keys = Object.keys(sale.lhcBefore);
    expect(keys.length).toBe(17);
    for (const k of keys) expect([k, after[k]]).toEqual([k, sale.lhcBefore[k]]);
  });
});

// Build 3 Part D: the Data export page's API on these sales (after the LHC check above: an export writes an audit line)
describe("data export", () => {
  const get = (who: string, path: string) => fetch(base + path, { headers: { Authorization: `Bearer ${tokens[who]}` } });
  it("the admin and the accountant only; every set exports as Excel and XML with exactly its listed columns", async () => {
    const { wellFormed } = await import("./xmlCheck");
    const { DATASETS, xmlName } = await import("../lib/dataExport");
    const ExcelJS = (await import("exceljs")).default;
    for (const who of ["rec", "sup"]) {
      expect((await get(who, "/data-export/sets")).status).toBe(403);
      expect((await get(who, "/data-export/hotel-invoices?from=2027-01-11&to=2027-01-14&format=xml")).status).toBe(403);
    }
    const sets = await ok("acct", "GET", "/data-export/sets");
    expect(sets.sets.map((s: any) => s.key)).toEqual(DATASETS.map(d => d.key));
    const counts: Record<string, number> = {};
    for (const d of DATASETS) {
      const x = await get("acct", `/data-export/${d.key}?from=2027-01-11&to=2027-01-14&format=xml`);
      expect(x.status, d.key).toBe(200);
      const xml = await x.text();
      expect(wellFormed(xml), d.key).toBeNull();
      const firstRow = xml.match(/<row>([\s\S]*?)<\/row>/)?.[1] ?? "";
      counts[d.key] = (xml.match(/<row>/g) ?? []).length;
      if (counts[d.key]) expect([...firstRow.matchAll(/<([\w.-]+)(?:\/>|>)/g)].map(m => m[1]), d.key).toEqual(d.columns.map(c => xmlName(c.name)));
      const w = await get("admin", `/data-export/${d.key}?from=2027-01-11&to=2027-01-14&format=xlsx`);
      expect(w.status, d.key).toBe(200);
      const wb = new ExcelJS.Workbook(); await wb.xlsx.load(Buffer.from(await w.arrayBuffer()) as any);
      expect((wb.worksheets[0].getRow(1).values as any[]).slice(1), d.key).toEqual(d.columns.map(c => c.name));
      expect(wb.worksheets[0].rowCount - 1, d.key).toBe(counts[d.key]);
    }
    for (const k of ["hotel-invoices", "hotel-credit-notes", "hotel-payments", "master-bill", "sulimha-journal"]) expect(counts[k], k).toBeGreaterThan(0);
    const inv = await (await get("acct", "/data-export/hotel-invoices?from=2027-01-11&to=2027-01-11&format=xml")).text();
    expect(inv).toContain("<invoice_date>2027-01-11</invoice_date>");
    expect(inv).toMatch(/<created_at>2027-01-1\dT\d\d:\d\d:\d\d\+05:45<\/created_at>/);
  });
  it("one audit line per export: who, which set, the range, the rows", async () => {
    const r = await get("acct", "/data-export/hotel-payments?from=2027-01-11&to=2027-01-13&format=xml");
    const n = ((await r.text()).match(/<row>/g) ?? []).length;
    const [a] = await q(`SELECT username, ref, detail FROM audit_log WHERE action = 'data_exported' ORDER BY id DESC LIMIT 1`);
    expect(a).toEqual({ username: "acct", ref: "hotel-payments", detail: `Payments, 2027-01-11 to 2027-01-13, ${n} rows, xml` });
  });
  it("Build 4 E1: the audit log export holds Sulimha's and the hotel's actions only, the same as Sulimha's audit trail", async () => {
    await ctx.client.query(`INSERT INTO audit_log (at, username, action, ref, detail) VALUES
      ('2027-01-12 06:00+00', 'admin', 'order_cancelled', 'order:1', 'café'), ('2027-01-12 06:01+00', 'admin', 'login', NULL, NULL),
      ('2027-01-12 06:02+00', 'admin', 'backup_requested', 'b1', 'regular backup'), ('2027-01-12 06:03+00', 'acct', 'month_closed', '2083-09', 'LHC'),
      ('2027-01-12 06:04+00', 'admin', 'sulimha account added', 'S6100', 'e1'), ('2027-01-12 06:05+00', 'admin', 'Sulimha VAT switch', NULL, 'e1 on'),
      ('2027-01-12 06:06+00', 'admin', 'hotel rate removed', 'rate:9', 'e1 typo'), ('2027-01-12 06:07+00', 'rec', 'hotel_guest_renamed', 'reservation:1', 'e1 A to B')`);
    const xml = await (await get("acct", "/data-export/audit-log?from=2027-01-12&to=2027-01-12&format=xml")).text();
    const actions = [...xml.matchAll(/<action>([^<]*)<\/action>/g)].map(m => m[1]);
    expect(actions).toEqual(expect.arrayContaining(["sulimha account added", "Sulimha VAT switch", "hotel rate removed", "hotel_guest_renamed"]));
    for (const a of ["order_cancelled", "login", "backup_requested", "month_closed", "data_exported"]) expect(actions, a).not.toContain(a);
    const trail = await ok("acct", "GET", "/hotel/books/audit-trail?from=2027-01-12&to=2027-01-12");
    const lines = JSON.stringify(trail);
    for (const d of ["e1", "e1 on", "e1 typo", "e1 A to B"]) expect(lines).toContain(d);
    for (const d of ["café", "regular backup", "LHC"]) expect(lines).not.toContain(`"${d}"`);
  });
  it("refuses an unknown set, a bad format and a range over the cap, with a clear message", async () => {
    expect((await get("acct", "/data-export/users?from=2027-01-11&to=2027-01-14&format=xml")).status).toBe(404);
    expect((await get("acct", "/data-export/audit-log?from=2027-01-11&to=2027-01-14&format=csv")).status).toBe(400);
    const r = await get("acct", "/data-export/audit-log?from=2025-01-01&to=2027-01-14&format=xml");
    expect(r.status).toBe(400);
    expect(((await r.json()) as any).error).toMatch(/at most 400 days/);
  });
});

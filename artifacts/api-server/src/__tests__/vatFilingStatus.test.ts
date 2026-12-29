// Migration 080 (docs/design/vat-return-and-fees.md, steps 1 and 2): a Sulimha VAT filing's status and history, the totals
// frozen when it is filed, "Paid from", correcting its record, voiding the latest, a paper void racing a filing, the list of
// months, the filing register, the Owner page's reminder and the demo dry run (part A). PGlite + the real routes; also in
// pnpm test:pg, where the race runs on separate connections.
// The clock: 29 Dec 2026 (Mangsir 2083 is due 9 Jan 2027), then 20 Feb 2027 (after Sulimha's books start, 15 Jan 2027).
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import type { AddressInfo } from "node:net";
import ExcelJS from "exceljs";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});
import { usersTable, accessBundlesTable, accessBundleAreasTable, accessBundleActionsTable, roleBundlesTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";
import { mig, B4_MIGRATIONS } from "./b4Fixtures";

let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {}, userIds: Record<string, number> = {};
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
const n = async (s: string) => Number((await q(s))[0].n);
async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  const type = r.headers.get("content-type") ?? "";
  return { status: r.status, body: type.includes("json") ? await r.json() : Buffer.from(await r.arrayBuffer()) as any };
}
async function lastLine(re: RegExp): Promise<string> {
  for (let i = 0; i < 60; i++) {
    const hit = (await q("SELECT what FROM activity_log ORDER BY id DESC LIMIT 20")).find(x => re.test(x.what));
    if (hit) return hit.what;
    await new Promise(res => setTimeout(res, 50));
  }
  throw new Error(`no activity line like ${re}`);
}
const ROLES: [string, string][] = [["admin", "admin"], ["acct", "accountant"], ["sup", "supervisor"], ["staff", "staff"], ["rec", "reception"]];
async function clock(at: string) {
  vi.setSystemTime(new Date(at));
  const { signToken } = await import("../lib/auth");
  for (const [username, role] of ROLES) tokens[username] = signToken({ id: userIds[username], username, role, tokenVersion: 0 });
}
const ret = async (month: number) => (await api("acct", "GET", `/hotel/books/vat-return?year=2083&month=${month}`)).body;
const periods = async () => (await api("acct", "GET", "/hotel/books/vat-return/periods")).body.periods as any[];
const file = (month: number, b: any, who = "acct") => api(who, "POST", "/hotel/books/vat-return/file", { year: 2083, month, ...b });
const correct = (id: number, b: any, who = "acct") => api(who, "POST", `/hotel/books/vat-return/filings/${id}/correct`, b);
const voidIt = (id: number, b: any, who = "admin") => api(who, "POST", `/hotel/books/vat-return/filings/${id}/void`, b);
const paper = (paperNo: string, invoiceDate: string, taxable: number) => api("acct", "POST", "/hotel/books/paper-invoices", { paperNo, invoiceDate, buyerName: "Himal Treks", taxable, vat: Math.round(taxable * 13) / 100 });
const attention = async (who: string) => {
  const { clearOwnerCache } = await import("../lib/owner"); clearOwnerCache(true);
  return ((await api(who, "GET", "/owner/summary")).body.attention as any[]).filter(a => a.code === "H7");
};

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-29T06:00:00Z"));
  ctx = await freshDb();
  for (const f of ["005_suppliers_purchases.sql", "007_supplier_payments.sql", "013_ledger_accounts_journal.sql", "014_ledger_posting.sql", "043_purchase_bill_requests.sql", "064_count_cycle_cash_voucher.sql", "065_purchase_supplier_guard.sql",
    ...B4_MIGRATIONS, "054_ird_master_bill.sql", "055_ird_master_bill_payment.sql", "069_paid_from_paper_invoices.sql"]) await ctx.client.exec(mig(f));
  await ctx.client.exec("DROP TABLE sulimha_vat_checklist, sulimha_vat_filings, sulimha_purchase_lines, sulimha_purchase_bills");
  await q("INSERT INTO hotel_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING");
  await q("UPDATE hotel_settings SET sulimha_books_start = '2027-01-15' WHERE id = 1");
  for (const f of ["070_sulimha_purchases_vat_return.sql", "074_accounting_choices.sql", "075_sulimha_vat_late_fees.sql"]) await ctx.client.exec(mig(f));
  await q("INSERT INTO tax_rates (tax, rate, note, set_by) VALUES ('vat', 13, 'as migration 020 seeds it', 'test')");
  holder.db = ctx.db;
  for (const [username, role] of ROLES) userIds[username] = (await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning())[0].id;
  await clock("2026-12-29T06:00:00Z");
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 240000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); }, 120000);

const INS = (cols: string, vals: string) => `INSERT INTO sulimha_vat_filings (bs_year, bs_month, filed_on, ack_no, amount_paid, output_vat, input_vat, credit_in, payable, carry_out, filed_by${cols}) VALUES (2090, 1, '2033-05-20', 'OLD-1', 0, 0, 0, 0, 0, 0, 'before'${vals}) RETURNING id`;

describe("migration 080", () => {
  it("runs twice on the server's shape (070's constraint) and on a drizzle push's (an index); a filing made before it stays active and untouched", async () => {
    const [{ id }] = await q(INS("", ""));
    const before = (await q(`SELECT to_jsonb(f) AS j FROM sulimha_vat_filings f WHERE id = ${id}`))[0].j;
    for (let i = 0; i < 2; i++) await ctx.client.exec(mig("080_sulimha_vat_filing_status.sql"));
    // the old rule as drizzle push made it: a plain unique index of the same name
    await ctx.client.exec("CREATE UNIQUE INDEX sulimha_vat_filings_month ON sulimha_vat_filings (bs_year, bs_month)");
    await ctx.client.exec(mig("080_sulimha_vat_filing_status.sql"));
    expect(await q("SELECT 1 FROM pg_class WHERE relname = 'sulimha_vat_filings_month'")).toEqual([]);
    const after = (await q(`SELECT to_jsonb(f) AS j FROM sulimha_vat_filings f WHERE id = ${id}`))[0].j;
    expect(after).toEqual({ ...before, status: "active", void_reason: null, voided_by: null, voided_at: null, replaces_id: null, replace_kind: null, paid_from: null, totals: null });
    expect((await q("SELECT tgname FROM pg_trigger WHERE tgrelid = 'sulimha_vat_filings'::regclass AND NOT tgisinternal ORDER BY 1")).map(r => r.tgname))
      .toEqual(["sulimha_vat_filings_no_truncate", "sulimha_vat_filings_row_history", "sulimha_vat_filings_void_only"]);
    expect(await q("SELECT value, set_by FROM accounting_choices WHERE key = 'vat_reminder_days'")).toEqual([{ value: "25", set_by: "migration 080" }]);
    await expect(ctx.client.query(INS("", ""))).rejects.toThrow(/sulimha_vat_filings_active_month/); // two active filings for a month
    await ctx.client.exec(mig("082_sulimha_purchase_correct.sql")); // the rest runs on the server's tables as they are after the release
  });
  it("the database: only active to void, once, with who, when and why; nothing else changes, nothing is deleted or emptied; the old row is in the history", async () => {
    const [{ id }] = await q("SELECT id FROM sulimha_vat_filings WHERE bs_year = 2090");
    const no = async (s: string, re: RegExp) => expect(ctx.client.query(s), s).rejects.toThrow(re);
    await no(`UPDATE sulimha_vat_filings SET output_vat = 1 WHERE id = ${id}`, /only be voided/);
    await no(`UPDATE sulimha_vat_filings SET ack_no = 'X' WHERE id = ${id}`, /only be voided/);
    await no(`UPDATE sulimha_vat_filings SET totals = '{}' WHERE id = ${id}`, /only be voided/);
    await no(`UPDATE sulimha_vat_filings SET status = 'void' WHERE id = ${id}`, /void_chk/);
    await no(`UPDATE sulimha_vat_filings SET status = 'void', void_reason = 'r', voided_by = 't', voided_at = now(), amount_paid = 5 WHERE id = ${id}`, /only be voided/);
    await no(`DELETE FROM sulimha_vat_filings WHERE id = ${id}`, /never deleted/);
    await no("TRUNCATE sulimha_vat_filings CASCADE", /TRUNCATE is refused/);
    await no(INS(", paid_from", ", 'owner'"), /paid_from_chk/);
    await no(INS(", replaces_id", `, ${id}`), /replace_chk/);
    await q(`UPDATE sulimha_vat_filings SET status = 'void', void_reason = 'test row', voided_by = 't', voided_at = now() WHERE id = ${id}`);
    await no(`UPDATE sulimha_vat_filings SET status = 'active', void_reason = NULL, voided_by = NULL, voided_at = NULL WHERE id = ${id}`, /only be voided/);
    await no(`UPDATE sulimha_vat_filings SET void_reason = 'another' WHERE id = ${id}`, /only be voided/);
    const h = await q(`SELECT operation, old_row->>'status' AS was, new_row->>'status' AS now FROM row_history WHERE table_name = 'sulimha_vat_filings' AND row_key = '${id}'`);
    expect(h).toEqual([{ operation: "UPDATE", was: "active", now: "void" }]);
  });
});

describe("the Owner page's reminder (29 Dec 2026: Mangsir 2083 is due 9 Jan 2027)", () => {
  it("shows to those who see Sulimha's accounts, with the due day; the days before it are the admin's setting", async () => {
    const line = { code: "H7", level: "amber", text: "Sulimha's VAT return for Mangsir 2083 is not filed: due 25 Poush 2083 (11 days left)", link: "/hotel?tab=accounts&books=vat" };
    expect(await attention("admin")).toEqual([line]);
    expect(await attention("acct")).toEqual([line]);
    expect(await attention("sup")).toEqual([]);
    const set = (who: string, v: unknown) => api(who, "PUT", "/accounting-choices", { vatReminderDays: v });
    expect((await set("acct", 5)).status).toBe(403);
    expect((await set("admin", 0)).status).toBe(400);
    expect((await set("admin", 10)).status).toBe(200);
    expect(await attention("admin")).toEqual([]); // 11 days left, asked for 10
    expect((await set("admin", 11)).status).toBe(200);
    expect(await attention("admin")).toEqual([line]);
    expect(await n("SELECT count(*) AS n FROM accounting_choices WHERE key = 'vat_reminder_days'")).toBe(3); // a history
  });
  it("is red on the due day and after it", async () => {
    await clock("2027-01-09T06:00:00Z");
    expect(await attention("admin")).toMatchObject([{ level: "red", text: "Sulimha's VAT return for Mangsir 2083 is not filed: due 25 Poush 2083 (today)" }]);
    await clock("2027-01-11T06:00:00Z");
    expect(await attention("admin")).toMatchObject([{ level: "red", text: "Sulimha's VAT return for Mangsir 2083 is not filed: due 25 Poush 2083 (2 days late)" }]);
    expect((await periods()).find(p => p.month === 8)).toMatchObject({ status: "overdue", daysLate: 2 });
    await clock("2026-12-29T06:00:00Z");
  });
});

describe("the demo dry run, part A (scripts/demo/vat-return-dry-run.mjs)", () => {
  it("passes from the first paper invoice to one filed and two voided", async () => {
    const script = "../../../../scripts/demo/vat-return-dry-run.mjs";
    const { dryRunPartA } = await import(/* @vite-ignore */ script);
    const said: string[] = [];
    await dryRunPartA(api, (s: string) => said.push(s));
    expect(said.at(-1)).toBe("ok  two voided, each with its reason");
    expect(await lastLine(/^Corrected the record/)).toBe("Corrected the record of Sulimha's VAT filing for Mangsir 2083: acknowledgement WRONG-ACK to ACK-2083-08. Reason: Acknowledgement number mistyped (dry run)");
    expect(await lastLine(/^Voided Sulimha's VAT filing/)).toBe("Voided Sulimha's VAT filing for Mangsir 2083, acknowledgement ACK-2083-08; the month is open again. Reason: Filed too early (dry run)");
    expect(await attention("admin")).toEqual([]); // filed: no reminder
  });
  it("kept every row: the replacement names the one it replaces, the filer stays, and the history says who voided", async () => {
    const rows = await q("SELECT id, ack_no, status, replaces_id, replace_kind, filed_by, voided_by, paid_from FROM sulimha_vat_filings WHERE bs_year = 2083 ORDER BY id");
    expect(rows).toEqual([
      { id: rows[0].id, ack_no: "WRONG-ACK", status: "void", replaces_id: null, replace_kind: null, filed_by: "acct", voided_by: "acct", paid_from: "nabil" },
      { id: rows[1].id, ack_no: "ACK-2083-08", status: "void", replaces_id: rows[0].id, replace_kind: "record", filed_by: "acct", voided_by: "admin", paid_from: "nabil" },
      { id: rows[2].id, ack_no: "ACK-2083-08B", status: "active", replaces_id: null, replace_kind: null, filed_by: "acct", voided_by: null, paid_from: "nabil" }]);
    expect(await q(`SELECT row_key AS k, operation AS op, changed_by AS who FROM row_history WHERE table_name = 'sulimha_vat_filings' AND row_key IN ('${rows[0].id}','${rows[1].id}','${rows[2].id}') ORDER BY id`))
      .toEqual([{ k: String(rows[0].id), op: "UPDATE", who: "acct" }, { k: String(rows[1].id), op: "UPDATE", who: "admin" }]);
  });
});

describe("frozen totals", () => {
  it("keep every kind and rate as filed, by the rate of each document's day, and add up to the return's VAT", async () => {
    const m = await ret(8);
    expect(m.totals).toEqual({ sales: [{ kind: "taxable", rate: 13, value: 16000, vat: 2080 }, { kind: "exempt", rate: 0, value: 0, vat: 0 }],
      purchases: [{ kind: "local", rate: 13, value: 3000, vat: 390 }, { kind: "import", rate: 13, value: 0, vat: 0 }, { kind: "capital", rate: 13, value: 0, vat: 0 }, { kind: "exempt", rate: 0, value: 0, vat: 0 }, { kind: "non_claimable", rate: 13, value: 0, vat: 0 }], adjustments: [] });
    // a new rate from a later day changes neither the filed month nor what it froze
    await q("INSERT INTO tax_rates (tax, rate, effective_from, set_by) VALUES ('vat', 15, '2026-12-14', 'test')");
    expect((await ret(8)).totals).toEqual(m.totals);
    // worked out again for an open month, the two rates are two rows
    const { returnTotals, totalsAgree } = await import("../lib/reports/sulimhaVatReturn");
    const t = await returnTotals([{ day: "2026-12-10", taxable: 100, nonTaxable: 20, vat: 13 }, { day: "2026-12-14", taxable: 100, nonTaxable: 0, vat: 15 }, { day: "2026-12-14", taxable: -10, nonTaxable: 0, vat: -1.5 }], [], "2026-12-15", ctx.db);
    expect(t.sales).toEqual([{ kind: "taxable", rate: 15, value: 90, vat: 13.5 }, { kind: "taxable", rate: 13, value: 100, vat: 13 }, { kind: "exempt", rate: 0, value: 20, vat: 0 }]);
    expect([totalsAgree(t, 26.5, 0), totalsAgree(t, 26.49, 0), totalsAgree(t, 26.5, 1)]).toEqual([true, false, false]);
    await q("DELETE FROM tax_rates WHERE rate = 15");
  });
});

describe("20 Feb 2027: Poush and Magh filed after it", () => {
  let mangsir = 0, poush = 0, magh = 0;
  beforeAll(async () => { await clock("2027-02-20T06:00:00Z"); });
  it("Paid from is required for money paid from the day Sulimha's books start; nothing paid needs none", async () => {
    await paper("Q1", "2026-12-20", 10000);
    const p = await ret(9), pay = p.summary.payable;
    expect(p.summary).toMatchObject({ output: 1300, input: 130 }); // the bill claimed late in Poush stayed there
    expect((await file(9, { filedOn: "2027-01-20", ackNo: "P", amountPaid: pay })).body.error).toBe("Choose where the money was paid from (Sulimha Nabil bank, Sulimha HBL bank, Front-desk cash): Sulimha's books start on 1 Magh 2083, and this was paid on or after that day.");
    expect((await file(9, { filedOn: "2027-01-20", ackNo: "P", amountPaid: pay, paidFrom: "owner" })).status).toBe(400);
    expect((await file(9, { filedOn: "2027-01-20", ackNo: "ACK-9", amountPaid: pay, paidFrom: "hbl", paidFromNote: "cheque 12" })).status).toBe(201);
    expect((await file(10, { filedOn: "2027-02-18", ackNo: "ACK-10", amountPaid: 0, paidFrom: "cash" })).status).toBe(201);
    [mangsir, poush, magh] = (await q("SELECT id FROM sulimha_vat_filings WHERE status = 'active' ORDER BY bs_month")).map(r => Number(r.id));
    expect((await ret(9)).record).toMatchObject({ paidFrom: "hbl", paidFromLabel: "Sulimha HBL bank", paidFromNote: "cheque 12" });
    expect((await ret(10)).record.paidFrom).toBeNull(); // nothing was paid
  });
  it("correcting a record: a reason, the exact amount, a real change; an older month too, and no figure of it or a later month moves", async () => {
    const b = { filedOn: "2026-12-28", ackNo: "ACK-2083-08B", amountPaid: 1690, datePaid: "2026-12-28", paidFrom: "nabil" };
    expect((await correct(mangsir, b)).body.error).toBe("Say why the filing's record is corrected.");
    expect((await correct(mangsir, { ...b, reason: "  " })).status).toBe(400);
    expect((await correct(mangsir, { ...b, reason: "x" })).body.error).toBe("Nothing is different from the filing as it is recorded.");
    expect((await correct(mangsir, { ...b, reason: "x", amountPaid: 1700 })).body.error).toBe("The amount paid is the VAT payable for Mangsir 2083 (Rs 1690.00)."); // the VAT is the filed VAT
    expect((await correct(mangsir, { ...b, reason: "x", amountPaid: "" })).status).toBe(400);
    expect((await correct(mangsir, { ...b, reason: "x", filedOn: "2026-12-15" })).body.error).toMatch(/^The filing day is after the month/);
    expect((await correct(mangsir, { ...b, reason: "x", filedOn: "2027-02-21" })).status).toBe(400);
    expect((await correct(999999, { ...b, reason: "x" })).status).toBe(404);
    const later = JSON.stringify([await ret(9), await ret(10), await ret(11)]), was = await ret(8);
    const ok = await correct(mangsir, { ...b, reason: "IRD charged a fee for a late payment", amountPaid: 1790.5, lateFee: 100, interest: 0.5, datePaid: "2027-01-12", paymentReference: "IRD-7" });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.changes).toEqual(["late fee Rs 0.00 to Rs 100.00", "interest Rs 0.00 to Rs 0.50", "amount paid Rs 1690.00 to Rs 1790.50", "day paid 13 Poush 2083 to 28 Poush 2083", "payment reference none to IRD-7"]);
    expect(JSON.stringify([await ret(9), await ret(10), await ret(11)])).toBe(later);
    const now = await ret(8);
    expect([now.summary, now.totals, now.sales, now.purchases]).toEqual([was.summary, was.totals, was.sales, was.purchases]);
    expect(now.record).toMatchObject({ status: "active", paid: 1790.5, fees: 100.5, replacesId: mangsir, filedBy: "acct" });
    expect(now.history[0]).toMatchObject({ id: mangsir, corrected: true, voidReason: "IRD charged a fee for a late payment", voidedBy: "acct" });
    expect((await correct(mangsir, { ...b, ackNo: "Z", reason: "again" })).status).toBe(409); // the replaced row is closed
    expect((await paper("Q2", "2026-12-14", 10)).body.error).toMatch(/Mangsir 2083 is filed/); // the month never opened
    mangsir = now.record.id;
  });
  it("only the latest filing is voided, with a reason; its month opens and every reader forgets the filing", async () => {
    expect((await voidIt(poush, { reason: "x" })).body.error).toMatch(/^Only the latest filing can be voided: Magh 2083 is filed after Poush 2083 and used its credit\./);
    expect((await voidIt(magh, {})).body.error).toBe("Give the reason for voiding this filing.");
    expect((await voidIt(magh, { reason: "wrong month marked" })).status).toBe(200);
    expect((await voidIt(magh, { reason: "again" })).status).toBe(409);
    expect((await ret(10))).toMatchObject({ filed: null, record: null, latestFiled: false });
    expect((await periods()).find(p => p.month === 10)).toMatchObject({ status: "reopened", filing: null });
    expect((await ret(9)).latestFiled).toBe(true);
    // the four readers: the credit chain, the claim month, the go-live day, the registration day
    const q3 = await paper("Q3", "2027-02-01", 100);
    expect(q3.status).toBe(201);
    const bill = await api("acct", "POST", "/hotel/books/purchases", { kind: "bill", origin: "local", supplierName: "A", supplierPan: "301234567", billNo: "B-10", billDate: "2027-02-02", lines: [{ description: "x", kind: "goods", amount: 100, vat: 13 }] });
    expect(bill.body).toMatchObject({ claimMonth: "Magh 2083", claimLate: false });
    const goLive = (d: string | null) => api("admin", "PATCH", "/hotel/settings", { sulimhaGoLiveDate: d });
    expect((await api("acct", "POST", `/hotel/books/paper-invoices/${q3.body.id}/void`, { reason: "test" })).status).toBe(200);
    expect((await goLive("2027-02-05")).status).toBe(200); // inside Magh, which is open again
    expect((await goLive(null)).status).toBe(200);
    expect((await goLive("2027-01-05")).body.error).toMatch(/Poush 2083 is filed/);
    await voidIt(poush, { reason: "test" });
    await voidIt(mangsir, { reason: "test" });
    expect((await api("admin", "PATCH", "/hotel/settings", { sulimhaVatRegisteredOn: "2026-12-08" })).status).toBe(200); // no active filing left
    expect((await api("admin", "PATCH", "/hotel/settings", { sulimhaVatRegisteredOn: "2026-12-09" })).status).toBe(200);
    expect((await q("SELECT count(*)::int AS n FROM journal_entries WHERE book = 'sulimha'"))[0].n).toBe(0); // nothing posts
  });
  it("the register: every month, the voided filings with their reasons; Excel needs Export and PDF needs Print; the return prints VOIDED", async () => {
    const pay = (await ret(8)).summary.payable;
    expect((await file(8, { filedOn: "2027-01-20", ackNo: "ACK-8C", amountPaid: pay + 50, lateFee: 50, paidFrom: "nabil" })).status).toBe(201);
    const text = async (path: string) => { const r = await api("acct", "GET", path); expect(r.status, String(r.body)).toBe(200); const wb = new ExcelJS.Workbook(); await wb.xlsx.load(r.body); const out: string[] = []; wb.worksheets.forEach(w => w.eachRow(row => out.push((row.values as any[]).slice(1).map(v => v ?? "").join("|")))); return out; };
    const reg = await text("/reports/export/sulimha-vat-filings?fy=2083&format=xlsx");
    expect(reg.filter(l => l.startsWith("Mangsir 2083|")).map(l => l.split("|")[1])).toEqual(["Filed", "VOIDED", "VOIDED (corrected)", "VOIDED", "VOIDED (corrected)"]);
    expect(reg.some(l => l.includes("wrong month marked (admin, "))).toBe(true);
    expect(reg.find(l => l.startsWith("Filed, in force|"))).toContain(String(pay + 50));
    expect(reg.some(l => l.startsWith("Poush 2083|Reopened: file it again|"))).toBe(true);
    const one = await text("/reports/export/sulimha-vat-return?month=2083-08&format=xlsx");
    expect(one.some(l => /VOIDED, record corrected: the filing of 13 Poush 2083, acknowledgement WRONG-ACK, .*Reason: Acknowledgement number mistyped/.test(l))).toBe(true);
    expect(one.some(l => l.startsWith("Totals by kind and rate, as filed"))).toBe(true);
    for (const r of ["sulimha-vat-filings?fy=2083", "sulimha-vat-return?month=2083-08"]) {
      expect((await api("acct", "GET", `/reports/export/${r}&format=pdf`)).status).toBe(200);
      for (const f of ["pdf", "xlsx"]) expect((await api("sup", "GET", `/reports/export/${r}&format=${f}`)).status).toBe(403);
    }
    expect((await api("acct", "GET", "/reports/export/sulimha-vat-filings?fy=2082&format=xlsx")).status).toBe(400);
  });
});

describe("the two permissions", () => {
  const latest = async () => Number((await q("SELECT id FROM sulimha_vat_filings WHERE status = 'active' ORDER BY bs_year DESC, bs_month DESC LIMIT 1"))[0].id);
  it("by default only the admin voids; the admin and the accountant correct; every other role is refused and nothing changes", async () => {
    const id = await latest(), rows = await n("SELECT count(*) AS n FROM sulimha_vat_filings");
    const r = await voidIt(id, { reason: "x" }, "acct");
    expect([r.status, r.body.error]).toEqual([403, "Your role (accountant) cannot use \"Void a VAT filing\" on Hotel: Accounts (Sulimha's books). Ask the admin."]);
    for (const who of ["sup", "staff", "rec"]) {
      expect((await voidIt(id, { reason: "x" }, who)).status, who).toBe(403);
      expect((await correct(id, { reason: "x" }, who)).status, who).toBe(403);
      expect((await api(who, "GET", "/hotel/books/vat-return/periods")).status, who).toBe(403);
    }
    expect((await correct(id, { reason: "x" }, "acct")).status).toBe(400); // past the access check
    expect([await latest(), await n("SELECT count(*) AS n FROM sulimha_vat_filings")]).toEqual([id, rows]);
    const see = async (who: string) => { const b = (await api(who, "GET", "/hotel/books/vat-return?year=2083&month=8")).body; return [b.canVoid, b.canCorrect]; };
    expect([await see("admin"), await see("acct")]).toEqual([[true, true], [false, true]]);
  });
  it("the admin gives them to a role or takes them away with a bundle, one at a time", async () => {
    const { clearAccessCache } = await import("../lib/access");
    const give = async (role: string, acts: string[]) => {
      await q(`DELETE FROM role_bundles WHERE role = '${role}'`);
      const [b] = await ctx.db.insert(accessBundlesTable).values({ name: `vat ${role} ${acts.join()} ${Math.random()}`, createdBy: "test" }).returning();
      await ctx.db.insert(accessBundleAreasTable).values({ bundleId: b.id, area: "hotel_books", level: "view" });
      if (acts.length) await ctx.db.insert(accessBundleActionsTable).values(acts.map(action => ({ bundleId: b.id, area: "hotel_books", action })));
      await ctx.db.insert(roleBundlesTable).values({ role, bundleId: b.id, assignedBy: "test" });
      clearAccessCache();
    };
    const id = await latest();
    await give("accountant", []);
    expect((await correct(id, { reason: "x" }, "acct")).status).toBe(403); // taken away
    await give("supervisor", ["vat_filing_correct"]);
    expect((await correct(id, { reason: "x" }, "sup")).status).toBe(400); // may correct (the empty form is what is refused)
    expect((await voidIt(id, { reason: "x" }, "sup")).status).toBe(403);
    await give("supervisor", ["vat_filing_void"]);
    expect((await correct(id, { reason: "x" }, "sup")).status).toBe(403);
    expect((await voidIt(id, { reason: "voided by a supervisor who was given it" }, "sup")).status).toBe(200);
    expect(await q(`SELECT voided_by FROM sulimha_vat_filings WHERE id = ${id}`)).toEqual([{ voided_by: "sup" }]);
    await q("DELETE FROM role_bundles"); clearAccessCache();
  });
});

describe("a paper void against a filing", () => {
  const state = async () => { const r = await ret(8); return { filed: r.filed?.output ?? null, live: r.summary.output, frozen: r.totals.sales.reduce((t: number, x: any) => t + x.vat, 0) }; };
  it("sent at the same moment, a filed month always holds what was filed", async () => {
    for (let i = 0; i < 6; i++) {
      const p = await paper(`RACE-${i}`, "2026-12-12", 1000 + i);
      expect(p.status).toBe(201);
      const pay = (await ret(8)).summary.payable;
      const [v, f] = await Promise.all([api("acct", "POST", `/hotel/books/paper-invoices/${p.body.id}/void`, { reason: "race" }), file(8, { filedOn: "2027-01-20", ackNo: `R-${i}`, amountPaid: pay, paidFrom: "nabil" })]);
      // one wins: the void first (then the amount no longer fits), or the filing first (then the month is read-only)
      expect([[200, 400], [400, 201]], `${v.status} ${f.status}`).toContainEqual([v.status, f.status]);
      const s = await state();
      if (f.status === 201) { expect(s.filed).toBe(s.live); expect(s.frozen).toBeCloseTo(s.live, 2); expect((await voidIt((await ret(8)).record.id, { reason: "next round" })).status).toBe(200); }
      else expect(s.filed).toBeNull();
    }
  });
  // the void waits for a filing that has started (separate connections: a real PostgreSQL only)
  it.skipIf(!process.env.TEST_PG_URL)("a void sent while a filing is being saved waits for it and is refused", async () => {
    const p = await paper("RACE-HELD", "2026-12-12", 2000);
    const c = await (ctx as any).pool.connect();
    let done = false;
    try {
      await c.query("BEGIN");
      await c.query("SELECT 1 FROM hotel_settings WHERE id = 1 FOR UPDATE"); // as a filing does
      const v = api("acct", "POST", `/hotel/books/paper-invoices/${p.body.id}/void`, { reason: "race" }).then(r => { done = true; return r; });
      await new Promise(r => setTimeout(r, 600));
      expect(done).toBe(false);
      await c.query(`INSERT INTO sulimha_vat_filings (bs_year, bs_month, filed_on, ack_no, amount_paid, output_vat, input_vat, credit_in, payable, carry_out, filed_by) VALUES (2083, 8, '2027-01-20', 'HELD', 0, 0, 0, 0, 0, 0, 't')`);
      await c.query("COMMIT");
      const r = await v;
      expect([r.status, r.body.error]).toEqual([400, expect.stringMatching(/Mangsir 2083 is filed: that month is read-only/)]);
    } finally { c.release(); }
    expect(await q(`SELECT status FROM sulimha_paper_invoices WHERE id = ${p.body.id}`)).toEqual([{ status: "active" }]);
  });
  it("two filings of a month at once give one", async () => {
    const id = (await ret(8)).record?.id;
    if (id) await voidIt(id, { reason: "next" });
    const pay = (await ret(8)).summary.payable;
    const rs = await Promise.all([1, 2, 3].map(i => file(8, { filedOn: "2027-01-20", ackNo: `T-${i}`, amountPaid: pay, paidFrom: "nabil" })));
    expect(rs.map(r => r.status).sort()).toEqual([201, 409, 409]);
  });
});

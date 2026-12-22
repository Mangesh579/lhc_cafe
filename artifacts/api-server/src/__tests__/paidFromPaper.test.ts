// Build 17 (owner's brief 2026-12-21), parts 8 and 3; migration 069.
// Part 8: a cash voucher says who paid. Each source posts balanced to the right account (petty cash 1100, a bank 1200/1210,
// Sulimha 2390, the owner 2380); the drawer's expected cash moves only for petty cash, and only petty cash waits for an open
// drawer day; a voucher sent without a source is petty cash exactly as before; the monthly list and its Excel show the source
// and the "owed to" totals. Part 3: Sulimha's paper invoices: entered by the admin or accountant, refused on or after the
// go-live date (the admin's setting), duplicates refused, a credit note negative, a void with a reason only (the database
// refuses any other change), in the Sulimha sales register with source "paper" and nowhere in the master bill.
// PGlite + the real routes.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import type { AddressInfo } from "node:net";
import { validateCashVoucher } from "../lib/cashVoucher";
import { validatePaper } from "../lib/sulimhaPaper";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});
import { usersTable, inventoryItemsTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";
import { mig, B4_MIGRATIONS } from "./b4Fixtures";

let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
let tomato = 0, milk = 0;
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  const type = r.headers.get("content-type") ?? "";
  return { status: r.status, headers: Object.fromEntries(r.headers) as Record<string, string>, body: type.includes("json") ? await r.json() : Buffer.from(await r.arrayBuffer()) as any };
}
const DAY = "2026-12-17";
const cv = (o: any = {}) => ({ billDate: DAY, addsToStock: true, from: "vegetable market", reason: "market", lines: [{ inventoryItemId: tomato, quantity: 2, amount: 200 }], ...o });
async function lineOf(id: number): Promise<string> {
  for (let i = 0; i < 60; i++) {
    const [r] = await q(`SELECT what FROM activity_log WHERE ref_id = '${id}' ORDER BY id DESC LIMIT 1`);
    if (r) return r.what;
    await new Promise(res => setTimeout(res, 50));
  }
  throw new Error(`no activity line for ${id}`);
}
const expectedCash = async (day: string) => (await api("acct", "GET", `/cash/day?date=${day}`)).body.expected as number;
const entryOf = async (day: string, ref: string) => (await api("admin", "GET", `/gl/days/${day}`)).body.entries.find((x: any) => x.sourceType === "purchase_bill" && x.sourceRef === ref);

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-20T06:00:00Z"));
  ctx = await freshDb();
  // the checks and triggers of a database built by the migrations (the schema push has none), then 069 twice (idempotent)
  for (const f of ["005_suppliers_purchases.sql", "007_supplier_payments.sql", "013_ledger_accounts_journal.sql", "014_ledger_posting.sql", "043_purchase_bill_requests.sql", "064_count_cycle_cash_voucher.sql", "065_purchase_supplier_guard.sql",
    ...B4_MIGRATIONS, "054_ird_master_bill.sql", "055_ird_master_bill_payment.sql", "069_paid_from_paper_invoices.sql", "069_paid_from_paper_invoices.sql"]) await ctx.client.exec(mig(f));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const [username, role] of [["admin", "admin"], ["acct", "accountant"], ["sup", "supervisor"], ["staff", "staff"], ["rec", "reception"]]) {
    const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
    tokens[username] = signToken({ id: u.id, username, role, tokenVersion: 0 });
  }
  [{ id: tomato }] = await ctx.db.insert(inventoryItemsTable).values({ name: "Tomato", unit: "kg", department: "kitchen", currentStock: "0", costPerUnit: "90" }).returning();
  [{ id: milk }] = await ctx.db.insert(inventoryItemsTable).values({ name: "Milk", unit: "L", department: "drink", currentStock: "0" }).returning();
  await q("INSERT INTO hotel_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING");
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 240000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("migration 069", () => {
  it("adds the two accounts once, widens paid_via for cash vouchers only, and protects the paper invoices", async () => {
    expect(await q("SELECT code, name, type, active FROM accounts WHERE code IN ('2380','2390') ORDER BY code")).toEqual([
      { code: "2380", name: "Due to owner (to confirm with the accountant)", type: "liability", active: true },
      { code: "2390", name: "Due to Sulimha Durbar (to confirm with the accountant)", type: "liability", active: true }]);
    const bill = (kind: string, via: string) => `INSERT INTO purchase_bills (pj_number, kind, supplier_name, supplier_pan, bill_number, bill_number_key, bill_date, terms, paid_via, credit_days, due_date, cost_method, subtotal, vat_amount, total, bill_type, created_by)
      VALUES ('X-${kind}-${via}', '${kind}', 'x', '${kind === "purchase" ? "600000009" : ""}', 'X-${kind}-${via}', 'x-${kind}-${via}', '${DAY}', 'cash', '${via}', 0, '${DAY}', 'average', 1, 0, 1, 'pan', 'test')`;
    await expect(ctx.client.query(bill("purchase", "owner"))).rejects.toThrow(/purchase_bills_paid_chk/); // a bill is never "paid by the owner"
    await expect(ctx.client.query(bill("cash_voucher", "cheque"))).rejects.toThrow(/purchase_bills_kind_chk/); // a voucher is never paid by cheque
    await ctx.client.exec(`BEGIN; ${bill("cash_voucher", "sulimha")}; ROLLBACK;`);
    expect((await q("SELECT tgname FROM pg_trigger WHERE tgrelid = 'sulimha_paper_invoices'::regclass AND NOT tgisinternal ORDER BY 1")).map(r => r.tgname))
      .toEqual(["sulimha_paper_invoices_no_truncate", "sulimha_paper_invoices_row_history", "sulimha_paper_invoices_void_only"]);
  });
});

describe("part 8: who paid a cash voucher", () => {
  it("the rules: no source is petty cash (an older screen or request); an unknown one is refused; a bank needs which", () => {
    const c = { today: "2026-12-20", currentFiscalYear: "2083/84", fiscalYearOf: () => "2083/84", warnAmount: 5000 };
    expect(validateCashVoucher(cv(), c)).toMatchObject({ paidFrom: "petty_cash", bankAccount: null });
    expect(validateCashVoucher(cv({ paidFrom: "friend" }), c)).toEqual({ error: expect.stringMatching(/Choose who paid/) });
    expect(validateCashVoucher(cv({ paidFrom: "bank" }), c)).toEqual({ error: "Choose which LHC bank account paid: Nabil Bank or HBL." });
    expect(validateCashVoucher(cv({ paidFrom: "bank", bankAccount: "hbl", reference: "T-1" }), c)).toMatchObject({ paidFrom: "bank", bankAccount: "hbl", reference: "T-1" });
  });

  const made: Record<string, { id: number; no: string }> = {};
  it("each source posts balanced to its own account; the drawer moves only for petty cash", async () => {
    expect((await api("acct", "POST", "/cash/open", { date: DAY, openingBalance: 50000 })).status).toBe(201);
    const cases: [string, any, string][] = [["petty", {}, "1100"], ["bank", { paidFrom: "bank", bankAccount: "nabil", reference: "TX-77" }, "1200"],
      ["sulimha", { paidFrom: "sulimha" }, "2390"], ["owner", { paidFrom: "owner" }, "2380"]];
    for (const [name, extra, credit] of cases) {
      const before = await expectedCash(DAY);
      const r = await api("acct", "POST", "/cash-vouchers", cv({ ...extra, from: `shop ${name}` }));
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      made[name] = { id: r.body.id, no: r.body.voucherNo };
      expect(await expectedCash(DAY)).toBe(name === "petty" ? before - 200 : before);
      const [exp] = await q(`SELECT paid_from_drawer, payment_method, description FROM expenses WHERE purchase_bill_id = ${r.body.id}`);
      expect(exp.paid_from_drawer).toBe(name === "petty");
      expect(exp.payment_method).toBe({ petty: "cash", bank: "bank_transfer", sulimha: "paid_by_sulimha", owner: "paid_by_owner" }[name]);
      const e = await entryOf(DAY, r.body.voucherNo);
      expect(e.lines.map((l: any) => [l.accountCode, l.debit, l.credit])).toEqual([["1400", 200, 0], [credit, 0, 200]]);
      expect(e.lines.every((l: any) => !l.supplierId)).toBe(true);
    }
    expect(await lineOf(made.sulimha.id)).toBe(`Recorded cash voucher ${made.sulimha.no}: Tomato Rs 200 paid by Sulimha Durbar, bought from shop sulimha, no bill (market seller gives no bill)`);
    expect(await lineOf(made.bank.id)).toMatch(/Rs 200 from LHC's Nabil Bank account, bought from shop bank/);
    expect(await lineOf(made.petty.id)).toBe(`Recorded cash voucher ${made.petty.no}: Tomato Rs 200 from petty cash, bought from shop petty, no bill (market seller gives no bill)`);
    const [bank] = await q(`SELECT paid_via, paid_from_account, payment_reference FROM purchase_bills WHERE id = ${made.bank.id}`);
    expect(bank).toEqual({ paid_via: "online", paid_from_account: "nabil", payment_reference: "TX-77" });
  });

  it("petty cash, chosen or not, is saved exactly as before (the same row, expense and entry)", async () => {
    const a = await api("acct", "POST", "/cash-vouchers", cv({ from: "same shop", lines: [{ inventoryItemId: milk, quantity: 1, amount: 75 }] }));
    const b = await api("acct", "POST", "/cash-vouchers", cv({ from: "same shop", paidFrom: "petty_cash", lines: [{ inventoryItemId: milk, quantity: 1, amount: 75 }], confirmDuplicate: true }));
    expect([a.status, b.status]).toEqual([201, 201]);
    const strip = (r: any, no: string) => JSON.parse(JSON.stringify(r).replaceAll(no, "N"));
    const row = async (id: number) => { const [x] = await q(`SELECT kind, supplier_name, terms, paid_via, paid_from_account, payment_reference, subtotal, total, cv_from, cv_reason FROM purchase_bills WHERE id = ${id}`); return x; };
    const ex = async (id: number) => q(`SELECT amount, paid_from_drawer, payment_method, description, category FROM expenses WHERE purchase_bill_id = ${id}`);
    expect(await row(a.body.id)).toEqual(await row(b.body.id));
    expect(strip(await ex(a.body.id), a.body.voucherNo)).toEqual(strip(await ex(b.body.id), b.body.voucherNo));
    const ea = await entryOf(DAY, a.body.voucherNo), eb = await entryOf(DAY, b.body.voucherNo);
    expect(strip({ n: ea.narration, l: ea.lines }, a.body.voucherNo)).toEqual(strip({ n: eb.narration, l: eb.lines }, b.body.voucherNo));
    expect(ea.lines.map((l: any) => [l.accountCode, l.debit, l.credit])).toEqual([["1410", 75, 0], ["1100", 0, 75]]);
  });

  it("only petty cash waits for an open drawer day", async () => {
    const D2 = "2026-12-18";
    await q(`INSERT INTO cash_days (day, opening_balance, status, opened_by) VALUES ('${D2}', 0, 'closed', 'admin')`);
    const petty = await api("acct", "POST", "/cash-vouchers", cv({ billDate: D2, addsToStock: true }));
    expect(petty.status).toBe(400);
    expect(petty.body.error).toMatch(/drawer/i);
    const owner = await api("acct", "POST", "/cash-vouchers", cv({ billDate: D2, addsToStock: true, paidFrom: "owner", from: "hardware shop" }));
    expect(owner.status, JSON.stringify(owner.body)).toBe(201);
  });

  it("the monthly list shows who paid and what is owed to Sulimha and the owner; the Excel has the column", async () => {
    const d = (await api("acct", "GET", "/cash-vouchers?year=2083&month=9")).body;
    const of = (id: number) => d.vouchers.find((v: any) => v.id === id);
    expect(of(made.sulimha.id)).toMatchObject({ paidFrom: "sulimha", paidWords: "paid by Sulimha Durbar" });
    expect(of(made.bank.id)).toMatchObject({ paidFrom: "bank", bankAccount: "nabil" });
    expect(of(made.petty.id)).toMatchObject({ paidFrom: "petty_cash", paidWords: "from petty cash" });
    expect(d.totals).toMatchObject({ owedSulimha: 200, owedOwner: 400 });
    const x = await api("acct", "GET", "/cash-vouchers/export?year=2083&month=9");
    expect(x.status).toBe(200);
    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(x.body);
    const cells = wb.worksheets[0].getSheetValues().flat().map(String);
    expect(cells).toContain("Paid from");
    expect(cells).toContain("paid by the owner");
    expect(cells).toContain("Owed to Sulimha");
  });
});

describe("part 3: Sulimha's paper invoices", () => {
  const P = (o: any = {}) => ({ paperNo: "101", invoiceDate: "2026-12-10", buyerName: "Himal Treks", buyerPan: "123456789", taxable: 10000, vat: 1300, ...o });
  it("the rules: the number, date and buyer are required; a PAN has 9 digits; VAT not 13% is a warning, never a block", () => {
    const c = { today: "2026-12-20", goLive: null, vatRate: 13 };
    expect(validatePaper(P({ paperNo: " " }), c)).toEqual({ error: "Enter the number printed on the paper invoice." });
    expect(validatePaper(P({ buyerPan: "12" }), c)).toEqual({ error: "A PAN has 9 digits (or leave it empty)." });
    expect(validatePaper(P({ kind: "credit_note" }), c)).toEqual({ error: "Enter the number of the paper invoice this credit note corrects." });
    expect(validatePaper(P({ invoiceDate: "2026-12-21" }), c)).toEqual({ error: "The date cannot be in the future." });
    expect(validatePaper(P(), c)).toMatchObject({ input: { total: 11300 }, warnings: [] });
    expect(validatePaper(P({ vat: 1000 }), c)).toMatchObject({ input: { total: 11000 }, warnings: [expect.stringMatching(/not 13% of the taxable amount/)] });
    expect(validatePaper(P(), { ...c, goLive: "2026-12-10" })).toEqual({ error: expect.stringMatching(/on or after it cannot be entered/) });
  });

  let inv = 0, note = 0;
  it("the admin and the accountant add; a duplicate number is refused; other roles are refused; logged", async () => {
    const r = await api("acct", "POST", "/hotel/books/paper-invoices", P());
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    inv = r.body.id;
    expect(r.body.warnings).toEqual([]);
    expect((await api("admin", "POST", "/hotel/books/paper-invoices", P({ paperNo: "1 01" }))).status).toBe(409);
    const n = await api("admin", "POST", "/hotel/books/paper-invoices", P({ kind: "credit_note", paperNo: "CN-1", againstNo: "101", invoiceDate: "2026-12-12", taxable: 1000, vat: 130 }));
    expect(n.status, JSON.stringify(n.body)).toBe(201);
    note = n.body.id;
    for (const who of ["sup", "staff", "rec"]) expect((await api(who, "POST", "/hotel/books/paper-invoices", P({ paperNo: `x-${who}` }))).status).toBe(403);
    expect((await api("staff", "GET", "/hotel/books/paper-invoices?from=2026-12-01&to=2026-12-31")).status).toBe(403);
    expect(await lineOf(inv)).toBe("Entered paper invoice 101 of 24 Mangsir 2083 for Himal Treks: Rs 11,300, VAT Rs 1,300");
  });

  it("in the Sulimha sales register with source paper, the credit note negative; not in the master bill", async () => {
    const reg = (await api("acct", "GET", "/reports/hotel-sales-register?from=2026-12-01&to=2026-12-31")).body;
    const paper = reg.lines.filter((l: any) => l.source === "paper");
    expect(paper.map((l: any) => [l.billNo, l.taxable, l.vat, l.total, l.status])).toEqual([["101", 10000, 1300, 11300, "paper tax invoice"], ["CN-1", -1000, -130, -1130, "paper credit note"]]);
    expect(reg.totals).toMatchObject({ taxable: 9000, vat: 1170, total: 10170 });
    const { hotelMasterBill } = await import("../lib/reports/hotelRegisters");
    expect(JSON.stringify(await hotelMasterBill("2026-12-01", "2026-12-31"))).not.toContain("Himal Treks");
  });

  it("the go-live date: the admin's only; refused before a paper invoice; then a paper invoice on or after it is refused", async () => {
    expect((await api("acct", "PATCH", "/hotel/settings", { sulimhaGoLiveDate: "2026-12-15" })).status).toBe(403);
    const early = await api("admin", "PATCH", "/hotel/settings", { sulimhaGoLiveDate: "2026-12-12" });
    expect(early.status).toBe(400);
    expect(early.body.error).toMatch(/Paper invoice CN-1 is dated/);
    expect((await api("admin", "PATCH", "/hotel/settings", { sulimhaGoLiveDate: "2026-12-15" })).status).toBe(200);
    const late = await api("acct", "POST", "/hotel/books/paper-invoices", P({ paperNo: "102", invoiceDate: "2026-12-15" }));
    expect(late.status).toBe(400);
    expect(late.body.error).toMatch(/go-live date/);
    expect((await api("acct", "POST", "/hotel/books/paper-invoices", P({ paperNo: "102", invoiceDate: "2026-12-14" }))).status).toBe(201);
    expect((await q("SELECT action, detail FROM audit_log WHERE action = 'Sulimha go-live date'"))).toEqual([{ action: "Sulimha go-live date", detail: "Sulimha go-live date 2026-12-15" }]);
  });

  it("a void needs the admin or the accountant and a reason; it stays in the register with no amount; the database refuses any other change", async () => {
    expect((await api("sup", "POST", `/hotel/books/paper-invoices/${note}/void`, { reason: "typed twice" })).status).toBe(403);
    expect((await api("acct", "POST", `/hotel/books/paper-invoices/${note}/void`, {})).status).toBe(400);
    expect((await api("acct", "POST", `/hotel/books/paper-invoices/${note}/void`, { reason: "typed twice" })).status).toBe(200);
    expect((await api("acct", "POST", `/hotel/books/paper-invoices/${note}/void`, { reason: "again" })).status).toBe(400);
    const reg = (await api("acct", "GET", "/reports/hotel-sales-register?from=2026-12-01&to=2026-12-31")).body;
    expect(reg.lines.find((l: any) => l.billNo === "CN-1")).toMatchObject({ total: 0, vat: 0, status: "paper credit note (void: typed twice)" });
    await expect(ctx.client.query(`UPDATE sulimha_paper_invoices SET total = 1, taxable = 1, vat = 0 WHERE id = ${inv}`)).rejects.toThrow(/only be voided/);
    await expect(ctx.client.query(`DELETE FROM sulimha_paper_invoices WHERE id = ${inv}`)).rejects.toThrow(/never deleted/);
    await expect(ctx.client.query("TRUNCATE sulimha_paper_invoices")).rejects.toThrow();
    expect((await q(`SELECT count(*)::int AS n FROM row_history WHERE table_name = 'sulimha_paper_invoices'`))[0].n).toBe(1);
    const list = (await api("acct", "GET", "/hotel/books/paper-invoices?from=2026-12-01&to=2026-12-31")).body;
    expect(list).toMatchObject({ goLiveDate: "2026-12-15", canVoid: true, totals: { count: 2, total: 22600 } });
  });
});

describe("the sales book upload file (IRD's Nepali SB layout, DRAFT until the owner checks the portal copy)", () => {
  const sheet = async (year: number, month: number) => {
    const r = await api("acct", "GET", `/hotel/books/ird-upload/sales?year=${year}&month=${month}`);
    expect(r.status).toBe(200);
    const ExcelJS = (await import("exceljs")).default;
    const { SB_SHEET, SB_HEAD, SB_MERGES } = await import("../lib/reports/irdTemplates");
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(r.body);
    expect(wb.worksheets.map(w => w.name)).toEqual([SB_SHEET]); // one data sheet, as the template
    const ws = wb.worksheets[0];
    const row = (n: number) => Array.from({ length: 15 }, (_, c) => ws.getCell(n, c + 1).value ?? null);
    for (const [n, texts] of Object.entries(SB_HEAD)) expect(row(Number(n))).toEqual(texts);
    expect([...(ws.model as any).merges].sort()).toEqual([...SB_MERGES].sort());
    const data = Array.from({ length: Math.max(0, ws.rowCount - 6) }, (_, i) => row(7 + i));
    for (let n = 1; n <= ws.rowCount; n++) for (let c = 1; c <= 15; c++) expect(ws.getCell(n, c).numFmt ?? "General").toBe("General");
    return { ws, data, a3: String(ws.getCell("A3").value), a4: String(ws.getCell("A4").value), name: /filename="([^"]+)"/.exec(String(r.headers["content-disposition"]))?.[1] };
  };
  it("one BS month per file, BS dates as yyyy.mm.dd text, voids left out, credit notes negative; a nil month is the headings only", async () => {
    // the sales book starts at Sulimha's VAT registration (23 Mangsir 2083, 2026-12-09): a paper tax invoice before it is refused
    const early = await api("acct", "POST", "/hotel/books/paper-invoices", { paperNo: "K-1", invoiceDate: "2026-11-10", buyerName: "Walk-in guest", taxable: 0, nonTaxable: 500, vat: 0 });
    expect(early.status).toBe(400);
    expect(early.body.error).toMatch(/start at its VAT registration/);
    const mangsir = await sheet(2083, 8);
    expect(mangsir.data).toEqual([
      ["2083.08.24", "101", "Himal Treks", "123456789", null, null, null, 11300, 0, 10000, 1300, 0, null, null, null],
      ["2083.08.28", "102", "Himal Treks", "123456789", null, null, null, 11300, 0, 10000, 1300, 0, null, null, null]]); // CN-1 was voided: left out
    expect(mangsir.data.every(r => typeof r[0] === "string" && /^\d{4}\.\d{2}\.\d{2}$/.test(r[0] as string))).toBe(true);
    expect(mangsir.a3).toMatch(/^DRAFT: /);
    expect(mangsir.a4).toMatch(/^करदाता दर्ता नं \(PAN\) : \d{9} .*कर अवधि: 2083\.08$/);
    expect(mangsir.name).toBe("Sulimha_SalesBook_2083.08_DRAFT.xlsx");
    const kartik = await sheet(2083, 7);
    expect(kartik.data).toEqual([]); // before the registration: no tax invoices
    const poush = await sheet(2083, 9); // after the go-live date, with no app invoices yet: a nil month
    expect(poush.ws.rowCount).toBe(6);
    expect(poush.data).toEqual([]);
    expect((await api("staff", "GET", "/hotel/books/ird-upload/sales?year=2083&month=8")).status).toBe(403);
    expect((await api("acct", "GET", "/hotel/books/ird-upload/sales?year=2083&month=13")).status).toBe(400);
  });
  it("app invoices count from the go-live date: one item gives its name, quantity and unit (night or nos), more than one item \"विविध सामान\"", async () => {
    const inv = (no: string, day: string, lines: [string, number, number][]) => `
      WITH i AS (INSERT INTO hotel_invoices (invoice_no, kind, invoice_date, buyer_name, buyer_pan, seller_name, seller_address, seller_pan, net, vat, total, created_by)
        VALUES ('${no}', 'tax_invoice', '${day}', 'Guest ${no}', NULL, 'Sulimha Durbar', 'Patan', '108826304', 10000, 1300, 11300, 'admin') RETURNING id)
      INSERT INTO hotel_invoice_lines (invoice_id, kind, description, quantity, includes_vat, amount, net, vat)
        SELECT i.id, v.k, v.d, v.q, true, v.a, v.a, 0 FROM i, (VALUES ${lines.map(([d, q, a]) => `('${a < 0 ? "discount" : d.startsWith("Room") ? "night" : "charge"}', '${d}', ${q}::numeric, ${a}::numeric)`).join(", ")}) AS v(k, d, q, a);`;
    await ctx.client.exec(inv("SD-TI-T1", "2026-12-10", [["Room 103", 1, 11300]])); // before the go-live date: a test, left out
    await ctx.client.exec(inv("SD-TI-A1", "2027-01-20", [["Room 104", 2, 11300]]));
    await ctx.client.exec(inv("SD-TI-A2", "2027-01-21", [["Room 201", 1, 8000], ["Laundry", 3, 3800], ["Discount", 1, -500]])); // the discount is not an item
    await ctx.client.exec(inv("SD-TI-A3", "2027-01-22", [["Laundry", 3, 11300]]));
    expect((await sheet(2083, 8)).data.map(r => r[1])).toEqual(["101", "102"]);
    expect((await sheet(2083, 10)).data.map(r => [r[0], r[1], r[4], r[5], r[6], r[7], r[9], r[10]])).toEqual([
      ["2083.10.06", "SD-TI-A1", "Room 104", 2, "night", 11300, 10000, 1300],
      ["2083.10.07", "SD-TI-A2", "विविध सामान", null, null, 11300, 10000, 1300],
      ["2083.10.08", "SD-TI-A3", "Laundry", 3, "nos", 11300, 10000, 1300]]);
  });
});

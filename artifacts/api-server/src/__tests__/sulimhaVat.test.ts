// Build 17 (owner's brief 2026-12-21), parts 1, 2 and 4; migration 070. Sulimha's purchase entry (VAT books only: nothing posts),
// the Purchase Register in IRD's purchase book layout, the purchase book upload file, and Sulimha's VAT return with its filing
// and checklist. PGlite + the real routes. Today is 8 Falgun 2083 (2027-02-20); Sulimha registered for VAT on 23 Mangsir 2083
// (2026-12-09).
//   Mangsir (from 23 Mangsir): paper P1 VAT 130; bill B1 (goods 5,000 + 650, services 1,000 + 130); PAN bill B2 (500, VAT not
//     claimable). Output 130, input 780: nothing payable, credit 650 carried.
//   Poush: paper P2 VAT 3,900; import B3 (capital 20,000 + 2,600); debit note D1 on B1 (-1,000 - 130); after Mangsir is filed,
//     B4 dated in Mangsir (1,000 + 130) is claimed late in Poush. Output 3,900, input 2,600, credit 650: payable 650.
//   Magh: nothing (a nil month). Falgun: B2 voided today (a negative line; Mangsir stays as filed).
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import ExcelJS from "exceljs";
import { validatePurchase } from "../lib/sulimhaPurchases";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});
import { usersTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";
import { mig, B4_MIGRATIONS } from "./b4Fixtures";

let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
const ids: Record<string, number> = {};
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  const type = r.headers.get("content-type") ?? "";
  return { status: r.status, body: type.includes("json") ? await r.json() : Buffer.from(await r.arrayBuffer()) as any };
}
async function lastLine(re: RegExp): Promise<string> {
  for (let i = 0; i < 60; i++) {
    const r = await q("SELECT what FROM activity_log ORDER BY id DESC LIMIT 20");
    const hit = r.find(x => re.test(x.what));
    if (hit) return hit.what;
    await new Promise(res => setTimeout(res, 50));
  }
  throw new Error(`no activity line like ${re}`);
}
const ret = async (y: number, m: number, who = "acct") => (await api(who, "GET", `/hotel/books/vat-return?year=${y}&month=${m}`)).body;
const HIMAL = { supplierName: "Himal Suppliers", supplierPan: "301234567" };
const bill = (o: any) => api("acct", "POST", "/hotel/books/purchases", { kind: "bill", origin: "local", ...o });
const paper = (o: any) => api("acct", "POST", "/hotel/books/paper-invoices", { buyerName: "Himal Treks", ...o });
const sheetOf = async (buf: Buffer) => { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf as any); return wb; };

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-02-20T06:00:00Z"));
  ctx = await freshDb();
  for (const f of ["005_suppliers_purchases.sql", "007_supplier_payments.sql", "013_ledger_accounts_journal.sql", "014_ledger_posting.sql", "043_purchase_bill_requests.sql", "064_count_cycle_cash_voucher.sql", "065_purchase_supplier_guard.sql",
    ...B4_MIGRATIONS, "054_ird_master_bill.sql", "055_ird_master_bill_payment.sql", "069_paid_from_paper_invoices.sql"]) await ctx.client.exec(mig(f));
  // 070 as on the server: the four tables built by the migration (the schema push has none of its checks or triggers), twice
  await ctx.client.exec("DROP TABLE sulimha_vat_checklist, sulimha_vat_filings, sulimha_purchase_lines, sulimha_purchase_bills");
  await q("INSERT INTO hotel_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING");
  for (let i = 0; i < 2; i++) await ctx.client.exec(mig("070_sulimha_purchases_vat_return.sql"));
  for (let i = 0; i < 2; i++) await ctx.client.exec(mig("075_sulimha_vat_late_fees.sql")); // Build 21, twice (idempotent)
  for (const f of ["074_accounting_choices.sql", "080_sulimha_vat_filing_status.sql"]) await ctx.client.exec(mig(f));
  await ctx.client.exec(mig("082_sulimha_purchase_correct.sql")); // the API reads replaces_id
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const [username, role] of [["admin", "admin"], ["acct", "accountant"], ["sup", "supervisor"], ["staff", "staff"], ["rec", "reception"]]) {
    const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
    tokens[username] = signToken({ id: u.id, username, role, tokenVersion: 0 });
  }
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 240000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("migration 070", () => {
  it("sets the registration day, makes four protected tables and is idempotent", async () => {
    expect((await q("SELECT to_char(sulimha_vat_registered_on, 'YYYY-MM-DD') AS d FROM hotel_settings"))[0].d).toBe("2026-12-09");
    const trig = (await q(`SELECT tgrelid::regclass::text AS t, tgname FROM pg_trigger WHERE NOT tgisinternal AND tgrelid::regclass::text LIKE 'sulimha_purchase%' OR NOT tgisinternal AND tgrelid::regclass::text LIKE 'sulimha_vat_%' ORDER BY 1, 2`)).map(r => r.tgname);
    expect(trig).toEqual(["sulimha_purchase_bills_no_truncate", "sulimha_purchase_bills_row_history", "sulimha_purchase_bills_void_only",
      "sulimha_purchase_lines_insert_only", "sulimha_purchase_lines_no_truncate", "sulimha_purchase_lines_row_history",
      "sulimha_vat_checklist_insert_only", "sulimha_vat_checklist_no_truncate", "sulimha_vat_checklist_row_history",
      "sulimha_vat_filings_no_truncate", "sulimha_vat_filings_row_history", "sulimha_vat_filings_void_only"]);
    // the checks: an import needs its customs notice number, an exempt line carries no VAT, a quantity needs its unit
    const ins = (o: string) => ctx.client.query(`INSERT INTO sulimha_purchase_bills (kind, origin, supplier_name, bill_no, bill_no_key, customs_notice_no, bill_date, claim_year, claim_month, created_by) VALUES ${o}`);
    await expect(ins("('bill','import','X','1','1',NULL,'2026-12-10',2083,8,'t')")).rejects.toThrow(/import_chk/);
    await expect(ins("('bill','local','X','1','1','N-1','2026-12-10',2083,8,'t')")).rejects.toThrow(/import_chk/);
    await expect(ctx.client.query("INSERT INTO sulimha_purchase_lines (bill_id, line_no, description, kind, amount, vat) VALUES (999, 1, 'x', 'exempt', 10, 1)")).rejects.toThrow(/exempt_chk|foreign key/);
  });
});

describe("part 1: Sulimha's purchase entry (VAT books only)", () => {
  it("checks a bill before saving it", () => {
    const ctx0 = { today: "2027-02-20", registeredOn: "2026-12-09", vatRate: 13 };
    const line = { description: "Rice", kind: "goods", amount: 1000, vat: 130 };
    const err = (b: any) => { const v = validatePurchase({ kind: "bill", origin: "local", supplierName: "A", billNo: "1", billDate: "2026-12-10", lines: [line], ...b }, ctx0); return "error" in v ? v.error : null; };
    expect(err({})).toBe("A VAT bill needs the supplier's PAN (9 digits).");
    expect(err({ supplierPan: "301234567" })).toBeNull();
    expect(err({ origin: "import" })).toBe("An import needs the customs notice (pragyapan patra) number.");
    expect(err({ supplierPan: "301234567", customsNoticeNo: "N-1" })).toBe("A customs notice number is only for an import.");
    expect(err({ supplierPan: "301234567", billDate: "2026-12-08" })).toMatch(/from its VAT registration \(23 Mangsir 2083\)/);
    expect(err({ supplierPan: "301234567", billDate: "2027-02-21" })).toBe("The date cannot be in the future.");
    expect(err({ supplierPan: "301234567", lines: [{ ...line, kind: "exempt" }] })).toBe("Line 1: an exempt purchase carries no VAT.");
    expect(err({ supplierPan: "301234567", lines: [{ ...line, quantity: 5 }] })).toBe("Line 1: give the quantity and its unit together (or neither).");
    expect(err({ lines: [{ ...line, kind: "non_claimable", vat: 0 }] })).toBeNull(); // a PAN bill (no VAT) needs no PAN
    const w = validatePurchase({ kind: "bill", origin: "local", ...HIMAL, billNo: "1", billDate: "2026-12-10", lines: [{ ...line, vat: 100 }] }, ctx0);
    expect("warnings" in w && w.warnings).toEqual(["Line 1: the VAT (Rs 100.00) is not 13% of the value (Rs 130.00). Check it against the bill."]);
  });

  it("enters bills, an import and a debit note; refuses a duplicate and too large a return; says nothing is posted", async () => {
    expect((await paper({ paperNo: "P1", invoiceDate: "2026-12-10", taxable: 1000, vat: 130 })).status).toBe(201);
    const b1 = await bill({ ...HIMAL, billNo: "H-501", billDate: "2026-12-11", lines: [
      { description: "Rice", quantity: 50, unit: "kg", kind: "goods", amount: 5000, vat: 650 }, { description: "Laundry service", kind: "services", amount: 1000, vat: 130 }] });
    expect(b1.status, JSON.stringify(b1.body)).toBe(201);
    expect(b1.body).toMatchObject({ claimMonth: "Mangsir 2083", claimLate: false, beforeLedgerStart: "VAT books only, before ledger start" });
    expect(b1.body.notPosted).toMatch(/^Not posted to Sulimha's ledger/);
    ids.b1 = b1.body.id;
    expect(await lastLine(/H-501/)).toBe("Entered Sulimha's purchase bill H-501 of 25 Mangsir 2083 from Himal Suppliers: Rs 6,780, VAT Rs 780; claimed in Mangsir 2083 (VAT books only, before ledger start)");
    const dup = await bill({ ...HIMAL, billNo: "h-501 ", billDate: "2026-12-12", lines: [{ description: "x", kind: "goods", amount: 10, vat: 1.3 }] });
    expect(dup.status).toBe(409);
    expect(dup.body.error).toBe("Bill h-501 from PAN 301234567 is already entered.");
    ids.b2 = (await bill({ supplierName: "Small Shop", supplierPan: "302222222", billNo: "77", billDate: "2026-12-12", lines: [{ description: "Flowers", kind: "non_claimable", amount: 500 }] })).body.id;
    expect((await paper({ paperNo: "P2", invoiceDate: "2026-12-20", taxable: 30000, vat: 3900 })).status).toBe(201);
    const b3 = await bill({ origin: "import", supplierName: "Kolkata Traders", billNo: "KT-9", customsNoticeNo: "CN-123", billDate: "2026-12-22",
      lines: [{ description: "Espresso machine", quantity: 1, unit: "nos", kind: "capital", amount: 20000, vat: 2600 }] });
    expect(b3.status, JSON.stringify(b3.body)).toBe(201);
    ids.b3 = b3.body.id;
    const tooMuch = await api("acct", "POST", "/hotel/books/purchases", { kind: "debit_note", againstId: ids.b1, billNo: "DN-1", billDate: "2026-12-25", lines: [{ description: "Rice return", kind: "goods", amount: 7000, vat: 910 }] });
    expect(tooMuch.status).toBe(400);
    expect(tooMuch.body.error).toBe("The debit note (Rs 7910.00) is more than is left on bill H-501 (Rs 6780.00).");
    const d1 = await api("acct", "POST", "/hotel/books/purchases", { kind: "debit_note", againstId: ids.b1, billNo: "DN-1", billDate: "2026-12-25", lines: [{ description: "Rice return", quantity: 10, unit: "kg", kind: "goods", amount: 1000, vat: 130 }] });
    expect(d1.status, JSON.stringify(d1.body)).toBe(201);
    ids.d1 = d1.body.id;
    const list = (await api("acct", "GET", "/hotel/books/purchases?from=2026-12-01&to=2027-01-14")).body;
    expect(list.docs.map((d: any) => [d.billNo, d.row.total, d.row.claimableVat])).toEqual([["H-501", 6780, 780], ["77", 500, 0], ["KT-9", 22600, 2600], ["DN-1", -1130, -130]]);
    expect(list.docs[3]).toMatchObject({ supplierName: "Himal Suppliers", supplierPan: "301234567", againstNo: "H-501" });
    expect((await api("acct", "POST", `/hotel/books/purchases/${ids.b1}/void`, { reason: "test" })).body.error).toBe("Void its debit note first (DN-1).");
  });

  it("only the admin and the accountant enter, view and void; other roles are refused", async () => {
    for (const who of ["staff", "sup", "rec"]) {
      expect((await api(who, "GET", "/hotel/books/purchases?from=2026-12-01&to=2026-12-31")).status).toBe(403);
      expect((await api(who, "POST", "/hotel/books/purchases", { kind: "bill" })).status).toBe(403);
      expect((await api(who, "POST", `/hotel/books/purchases/${ids.b2}/void`, { reason: "x" })).status).toBe(403);
      expect((await api(who, "GET", "/hotel/books/vat-return?year=2083&month=8")).status).toBe(403);
      expect((await api(who, "GET", "/reports/export/sulimha-purchase-register?from=2026-12-01&to=2026-12-31&format=xlsx")).status).toBe(403);
    }
  });

  it("the database keeps them: lines never change, a bill only by its void, nothing is emptied", async () => {
    await expect(ctx.client.query(`UPDATE sulimha_purchase_lines SET amount = 1 WHERE bill_id = ${ids.b1}`)).rejects.toThrow(/insert-only/);
    await expect(ctx.client.query(`UPDATE sulimha_purchase_bills SET bill_no = 'x' WHERE id = ${ids.b1}`)).rejects.toThrow(/only be voided/);
    await expect(ctx.client.query(`DELETE FROM sulimha_purchase_bills WHERE id = ${ids.b2}`)).rejects.toThrow(/never deleted/);
    await expect(ctx.client.query("TRUNCATE sulimha_purchase_lines")).rejects.toThrow();
  });
});

describe("part 4: Sulimha's VAT return", () => {
  it("Mangsir starts on the registration day, is a DRAFT while the go-live date is not set, and carries a credit", async () => {
    expect((await api("acct", "GET", "/hotel/books/vat-return?year=2083&month=7")).body.error).toMatch(/no return before Mangsir 2083/);
    const m = await ret(2083, 8);
    expect(m).toMatchObject({ from: "2026-12-09", to: "2026-12-15", draft: "DRAFT: app invoices are test until IRD permission (Sulimha's go-live date is not set).", nil: null,
      summary: { output: 130, input: 780, creditIn: 0, payable: 0, carryOut: 650 }, filed: null, ended: true });
    expect(m.check.output.agrees && m.check.input.agrees).toBe(true);
    expect(m.purchases.map((r: any) => r.billNo)).toEqual(["H-501", "77"]);
    const p = await ret(2083, 9);
    // the credit carried comes from filed returns only (the LHC rule): none until Mangsir is filed
    expect(p.summary).toEqual({ output: 3900, input: 2470, creditIn: 0, payable: 1430, carryOut: 0 });
    expect(p.unfiledBefore).toEqual(["Mangsir 2083"]);
  });

  it("files in order, for the full payable; a filed month is read-only and a later bill of it is claimed late", async () => {
    const file = (month: number, b: any, who = "acct") => api(who, "POST", "/hotel/books/vat-return/file", { year: 2083, month, filedOn: "2027-01-20", ackNo: `ACK-${month}`, ...b });
    expect((await file(9, { amountPaid: 780 })).body.error).toBe("File the earlier months first: Mangsir 2083.");
    expect((await file(8, { amountPaid: 0 }, "sup")).status).toBe(403);
    expect((await file(8, { amountPaid: 0, filedOn: "2026-12-15" })).body.error).toMatch(/^The filing day is after the month/);
    const ok = await file(8, { amountPaid: 0 });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(await lastLine(/Filed Sulimha's VAT return for Mangsir/)).toBe("Filed Sulimha's VAT return for Mangsir 2083 on 6 Magh 2083, acknowledgement ACK-8: output VAT Rs 130, input VAT Rs 780, paid Rs 0");
    expect((await file(8, { amountPaid: 0 })).status).toBe(409);
    // nothing posts: no journal entry for Sulimha at all
    expect(Number((await q("SELECT count(*)::int AS n FROM journal_entries WHERE book = 'sulimha'"))[0].n)).toBe(0);
    // read-only: a paper invoice in Mangsir, or a void of one, is refused
    expect((await paper({ paperNo: "P9", invoiceDate: "2026-12-14", taxable: 100, vat: 13 })).body.error).toBe("Sulimha's VAT return for Mangsir 2083 is filed: that month is read-only.");
    const p1 = (await q("SELECT id FROM sulimha_paper_invoices WHERE paper_no = 'P1'"))[0].id;
    expect((await api("acct", "POST", `/hotel/books/paper-invoices/${p1}/void`, { reason: "x" })).body.error).toMatch(/Mangsir 2083 is filed: that month is read-only/);
    // a bill dated in Mangsir, entered now, is claimed in Poush ("claimed late")
    const b4 = await bill({ ...HIMAL, billNo: "H-502", billDate: "2026-12-14", lines: [{ description: "Soap", quantity: 20, unit: "pcs", kind: "goods", amount: 1000, vat: 130 }] });
    expect(b4.body).toMatchObject({ claimMonth: "Poush 2083", claimLate: true });
    const p = await ret(2083, 9);
    expect(p.purchases.find((r: any) => r.billNo === "H-502").what).toBe("bill, claimed late, bill dated Mangsir 2083");
    expect(p.summary).toEqual({ output: 3900, input: 2600, creditIn: 650, payable: 650, carryOut: 0 });
    expect(p.check.input).toMatchObject({ register: 2470, book: 2600, agrees: false }); // the register lists H-502 in Mangsir, by its date
    expect((await ret(2083, 8)).summary.input).toBe(780); // Mangsir stays as filed
    expect((await file(9, { amountPaid: 600 })).body.error).toBe("The amount paid is the VAT payable for Poush 2083 (Rs 650.00).");
    expect((await file(9, { amountPaid: 650, filedOn: "2027-01-24", paidFrom: "nabil" })).status).toBe(201);
  });

  it("a void is a negative line in the month it is done; Magh is a nil month; Falgun has not ended", async () => {
    expect((await api("acct", "POST", `/hotel/books/purchases/${ids.b2}/void`, { reason: "bill belonged to the cafe" })).status).toBe(200);
    expect(await lastLine(/Voided Sulimha's purchase bill 77/)).toBe("Voided Sulimha's purchase bill 77 of 26 Mangsir 2083 from Small Shop: bill belonged to the cafe");
    expect((await ret(2083, 8)).purchases.map((r: any) => r.total)).toEqual([6780, 500]); // filed Mangsir unchanged
    const f = await ret(2083, 11);
    expect(f.purchases.map((r: any) => [r.billNo, r.total, r.what])).toEqual([["77", -500, "void of bill 77 of 26 Mangsir 2083: bill belonged to the cafe"]]);
    expect(f.ended).toBe(false);
    expect((await api("acct", "POST", "/hotel/books/vat-return/file", { year: 2083, month: 11, filedOn: "2027-02-20", ackNo: "A", amountPaid: 0 })).body.error).toBe("Falgun 2083 has not ended yet: file it after 30 Falgun 2083.");
    const magh = await ret(2083, 10);
    expect(magh.nil).toBe("No sales and no purchases this month: a nil return. IRD still needs both books uploaded (the files with no rows) and the return filed.");
    expect(magh.summary).toEqual({ output: 0, input: 0, creditIn: 0, payable: 0, carryOut: 0 });
  });

  it("the checklist: each item once, with its day, after the month; logged", async () => {
    const tick = (b: any, who = "acct") => api(who, "POST", "/hotel/books/vat-return/checklist", { year: 2083, month: 8, ...b });
    expect((await tick({ item: "sales_uploaded", doneOn: "2027-01-10" }, "staff")).status).toBe(403);
    expect((await tick({ item: "other", doneOn: "2027-01-10" })).status).toBe(400);
    expect((await tick({ item: "sales_uploaded", doneOn: "2027-01-10" })).status).toBe(201);
    expect((await tick({ item: "sales_uploaded", doneOn: "2027-01-11" })).status).toBe(409);
    expect(await lastLine(/Ticked/)).toBe("Ticked \"Sales book uploaded\" for Sulimha's Mangsir 2083 on 26 Poush 2083");
    expect((await ret(2083, 8)).checklist).toMatchObject({ sales_uploaded: { day: "2027-01-10", by: "acct" }, purchase_uploaded: null, filed: { day: "2027-01-20", by: "acct" } });
    expect((await api("acct", "POST", "/hotel/books/vat-return/checklist", { year: 2083, month: 11, item: "purchase_uploaded", doneOn: "2027-02-20" })).body.error).toMatch(/has not ended yet/);
    await expect(ctx.client.query("UPDATE sulimha_vat_checklist SET done_on = '2027-01-12'")).rejects.toThrow(/insert-only/);
    await expect(ctx.client.query("DELETE FROM sulimha_vat_filings")).rejects.toThrow(/never deleted/);
  });

  it("the go-live date cannot move into a filed month; once set after it, the DRAFT banner goes", async () => {
    const set = (d: string | null) => api("admin", "PATCH", "/hotel/settings", { sulimhaGoLiveDate: d });
    expect((await set("2027-01-01")).body.error).toBe("Sulimha's VAT return for Poush 2083 is filed: the go-live date cannot move into a filed month.");
    expect((await set("2027-02-15")).status).toBe(200);
    expect((await ret(2083, 11)).draft).toBeNull();
    expect((await set(null)).status).toBe(200); // clearing from a day after the filed months is allowed
    expect((await api("admin", "PATCH", "/hotel/settings", { sulimhaVatRegisteredOn: "2026-12-01" })).body.error).toBe("A Sulimha VAT return is filed: the registration day can no longer change.");
    expect((await api("acct", "PATCH", "/hotel/settings", { sulimhaVatRegisteredOn: "2026-12-01" })).status).toBe(403);
  });
});

describe("part 2 and the upload file: IRD's purchase book", () => {
  it("the Purchase Register lists the documents by date and the voids on their day; Excel and PDF download", async () => {
    const r = (await api("acct", "GET", "/hotel/books/purchase-register?from=2026-12-09&to=2027-02-20")).body;
    expect(r.rows.map((x: any) => [x.billNo, x.total, x.what])).toEqual([
      ["H-501", 6780, "bill"], ["77", 500, "bill (voided 8 Falgun 2083)"], ["H-502", 1130, "bill"], ["KT-9", 22600, "import"], ["DN-1", -1130, "debit note on bill H-501"],
      ["77", -500, "void of bill 77 of 26 Mangsir 2083: bill belonged to the cafe"]]);
    expect(r.totals).toMatchObject({ total: 29380, exempt: 0, localValue: 6000, localVat: 780, importValue: 0, importVat: 0, capitalValue: 20000, capitalVat: 2600, nonClaimable: 0, claimableVat: 3380 });
    for (const format of ["xlsx", "pdf"]) {
      const d = await api("acct", "GET", `/reports/export/sulimha-purchase-register?from=2026-12-09&to=2027-01-14&format=${format}`);
      expect(d.status, String(d.body)).toBe(200);
    }
    expect((await api("acct", "GET", "/reports/export/sulimha-vat-return?month=2083-09&format=pdf")).status).toBe(200);
  });

  it("the upload file of Poush: the template's headings, BS dates as text, the import's notice number, negative debit note; Magh is the headings only", async () => {
    const { PB_SHEET, PB_HEAD, PB_MERGES } = await import("../lib/reports/irdTemplates");
    const tpl = (await sheetOf(Buffer.from((await import("node:fs")).readFileSync(fileURLToPath(new URL("../../../../docs/ird/source/ird-purchase-book-template-DRAFT.xlsx", import.meta.url)))))).worksheets[0];
    const get = async (month: number) => {
      const r = await api("acct", "GET", `/hotel/books/ird-upload/purchases?year=2083&month=${month}`);
      expect(r.status).toBe(200);
      const wb = await sheetOf(r.body);
      expect(wb.worksheets.map(w => w.name)).toEqual([PB_SHEET]);
      return wb.worksheets[0];
    };
    const ws = await get(9);
    const row = (s: ExcelJS.Worksheet, n: number) => Array.from({ length: 16 }, (_, c) => s.getCell(n, c + 1).value ?? null);
    for (const n of Object.keys(PB_HEAD).map(Number)) { expect(row(ws, n)).toEqual(PB_HEAD[n]); expect(row(ws, n)).toEqual(row(tpl, n)); }
    expect([...(ws.model as any).merges].sort()).toEqual([...PB_MERGES].sort());
    expect(String(ws.getCell("A3").value)).toMatch(/^DRAFT: /);
    expect(String(ws.getCell("A4").value)).toMatch(/कर अवधि: 2083\.09$/);
    expect([7, 8, 9].map(n => row(ws, n))).toEqual([
      ["2083.08.28", "H-502", null, "Himal Suppliers", "301234567", "Soap", 20, "pcs", 1130, 0, 1000, 130, 0, 0, 0, 0],
      ["2083.09.07", "KT-9", "CN-123", "Kolkata Traders", null, "Espresso machine", 1, "nos", 22600, 0, 0, 0, 0, 0, 20000, 2600],
      ["2083.09.10", "DN-1", null, "Himal Suppliers", "301234567", "Rice return", 10, "kg", -1130, 0, -1000, -130, 0, 0, 0, 0]]);
    expect(ws.actualRowCount).toBe(9);
    const magh = await get(10);
    expect(magh.actualRowCount).toBe(6); // a nil month: the headings only
    expect((await api("staff", "GET", "/hotel/books/ird-upload/purchases?year=2083&month=9")).status).toBe(403);
    expect(await lastLine(/purchase book upload file/)).toBe("Downloaded Sulimha's purchase book upload file (draft) for Magh 2083: no purchases (a nil month)");
  });
});

// Build 21 (owner's brief 2026-12-23): a filing with no late fee, interest or penalty (and none of the new notes) gives
// exactly what it gave before 075. The fixture was written by this test on main before Build 21 (SULIMHA_GOLDEN_WRITE=1).
// 080: the filings are first made as they were before it (no frozen totals, no "paid from"); the answer's new keys are left out
// of the comparison, and everything else, the downloads included, is byte-identical.
describe("Build 21: a filing with nothing late is byte-identical to before", () => {
  it("the return, the filings, the exports, the upload files and the stored figures", async () => {
    const { createHash } = await import("node:crypto");
    const fs = await import("node:fs");
    const file = fileURLToPath(new URL("./fixtures/sulimha-vat-on-time.json", import.meta.url));
    const h = (b: any) => createHash("sha256").update(Buffer.isBuffer(b) ? b : JSON.stringify(b)).digest("hex");
    const got: Record<string, string> = {};
    await ctx.client.exec(`ALTER TABLE sulimha_vat_filings DISABLE TRIGGER sulimha_vat_filings_void_only;
      UPDATE sulimha_vat_filings SET totals = NULL, paid_from = NULL; ALTER TABLE sulimha_vat_filings ENABLE TRIGGER sulimha_vat_filings_void_only`);
    for (const m of [8, 9, 10]) {
      const { totals, record, history, latestFiled, canVoid, canCorrect, paidFromChoices, booksStart, ...before } = await ret(2083, m);
      expect([history, canVoid, canCorrect, booksStart, Object.keys(paidFromChoices)]).toEqual([[], false, true, "2027-01-15", ["nabil", "hbl", "cash"]]);
      expect([record?.id ?? null, latestFiled, m < 10 ? totals : null]).toEqual([before.filed?.id ?? null, m === 9, null]);
      got[`return-${m}`] = h(before);
    }
    for (const m of ["2083-08", "2083-09"]) for (const f of ["xlsx", "pdf"]) {
      const d = await api("acct", "GET", `/reports/export/sulimha-vat-return?month=${m}&format=${f}`);
      expect(d.status).toBe(200);
      got[`export-${m}-${f}`] = h(d.body);
    }
    for (const k of ["sales", "purchases"]) got[`upload-${k}-9`] = h((await api("acct", "GET", `/hotel/books/ird-upload/${k}?year=2083&month=9`)).body);
    got.rows = h(await q("SELECT id, bs_year, bs_month, to_char(filed_on, 'YYYY-MM-DD') AS filed_on, ack_no, amount_paid, output_vat, input_vat, credit_in, payable, carry_out, filed_by FROM sulimha_vat_filings ORDER BY id"));
    if (process.env.SULIMHA_GOLDEN_WRITE === "1") { fs.mkdirSync(fileURLToPath(new URL("./fixtures/", import.meta.url)), { recursive: true }); fs.writeFileSync(file, JSON.stringify(got, null, 2) + "\n"); }
    expect(got).toEqual(JSON.parse(fs.readFileSync(file, "utf8")));
  });
});

// Build 21 (owner's brief 2026-12-23, option A; migration 075): a late return's late fee, interest and penalty, typed as the
// IRD portal shows them. Magh 2083 (a nil month, payable 0) is due on 25 Falgun (2027-03-09); it is filed on 2027-03-20
// and paid on 2027-03-21 (12 days late), with the clock moved to 2027-04-01 for this block.
describe("Build 21: late fee, interest and penalty on a late filing", () => {
  const magh = (b: any, who = "acct") => api(who, "POST", "/hotel/books/vat-return/file", { year: 2083, month: 10, filedOn: "2027-03-20", ackNo: "ACK-10", ...b });
  beforeAll(async () => {
    vi.setSystemTime(new Date("2027-04-01T06:00:00Z"));
    const { signToken } = await import("../lib/auth"); // the tokens signed on 2027-02-20 have expired by then
    for (const [username, role] of [["acct", "accountant"], ["sup", "supervisor"]]) {
      const [u] = await q(`SELECT id FROM users WHERE username = '${username}'`);
      tokens[username] = signToken({ id: u.id, username, role, tokenVersion: 0 });
    }
  });
  afterAll(() => { vi.setSystemTime(new Date("2027-02-20T06:00:00Z")); });

  it("migration 075: the columns, their checks and the three accounts to confirm; nothing posts to them", async () => {
    const cols = (await q(`SELECT column_name AS c, column_default AS d, is_nullable AS n FROM information_schema.columns WHERE table_name = 'sulimha_vat_filings'
      AND column_name IN ('late_fee','interest','penalty','date_paid','payment_reference','note','paid_from_note') ORDER BY column_name`)).map(r => [r.c, r.n, /^0/.test(String(r.d ?? ""))]);
    expect(cols).toEqual([["date_paid", "YES", false], ["interest", "YES", true], ["late_fee", "YES", true], ["note", "YES", false], ["paid_from_note", "YES", false],
      ["payment_reference", "YES", false], ["penalty", "YES", true]]);
    expect(await q("SELECT code, name, type, parent_code AS p, is_postable AS post FROM accounts WHERE code IN ('S7300','S7310','S7320') ORDER BY code")).toEqual([
      { code: "S7300", name: "VAT late fee (to confirm with the accountant)", type: "expense", p: "S5999", post: true },
      { code: "S7310", name: "VAT interest (to confirm with the accountant)", type: "expense", p: "S5999", post: true },
      { code: "S7320", name: "VAT penalty (to confirm with the accountant)", type: "expense", p: "S5999", post: true }]);
    // the database refuses a negative amount and a paid amount that is not payable + the three (rolled back either way)
    const ins = (paid: number, fee: number) => ctx.client.query(`INSERT INTO sulimha_vat_filings (bs_year, bs_month, filed_on, ack_no, amount_paid, output_vat, input_vat, credit_in, payable, carry_out, filed_by, late_fee, interest, penalty) VALUES (2090, 1, '2033-05-01', 'X', ${paid}, 0, 0, 0, 100, 0, 't', ${fee}, 0, 0)`);
    await expect(ins(90, -10)).rejects.toThrow(/fees_chk/);
    await expect(ins(100, 50)).rejects.toThrow(/paid_chk/);
    // void-only (080; was insert-only) holds for the new columns (the trigger; the app role's grants are checked in dbProtectionPg)
    await expect(ctx.client.query("UPDATE sulimha_vat_filings SET late_fee = 1 WHERE bs_month = 8")).rejects.toThrow(/only be voided/);
    await expect(ctx.client.query("UPDATE sulimha_vat_filings SET note = 'fixed' WHERE bs_month = 8")).rejects.toThrow(/only be voided/);
  });

  it("reads the form's fields: empty is 0, a negative or a non-paisa amount and a future day are refused; days late", async () => {
    const { readLateFees, daysLate, feesTotal } = await import("../lib/reports/sulimhaVatReturn");
    expect(readLateFees({}, "2027-04-01")).toEqual({ lateFee: 0, interest: 0, penalty: 0, datePaid: null, paymentReference: null, note: null, paidFromNote: null });
    expect(readLateFees({ lateFee: "", interest: null, penalty: "25.5", paymentReference: "  TX  9 ", note: "", paidFromNote: "Nabil, owner's card" }, "2027-04-01"))
      .toEqual({ lateFee: 0, interest: 0, penalty: 25.5, datePaid: null, paymentReference: "TX 9", note: null, paidFromNote: "Nabil, owner's card" });
    expect(readLateFees({ interest: -1 }, "2027-04-01")).toEqual({ error: "The interest cannot be negative: enter it as the IRD portal shows it." });
    expect(readLateFees({ lateFee: "1.005" }, "2027-04-01")).toEqual({ error: "Enter the late fee in rupees and paisa (0 when there is none)." });
    expect(readLateFees({ penalty: "abc" }, "2027-04-01")).toEqual({ error: "Enter the penalty in rupees and paisa (0 when there is none)." });
    expect(readLateFees({ datePaid: "2027-04-02" }, "2027-04-01")).toEqual({ error: "Enter the day it was paid (today or earlier), or leave it empty." });
    expect(feesTotal({ lateFee: 0.1, interest: 0.2, penalty: 0 })).toBe(0.3);
    expect([daysLate("2027-03-09", "2027-03-09"), daysLate("2027-03-09", "2027-03-01"), daysLate("2027-03-09", "2027-03-20"), daysLate("2027-03-09", "2027-03-20", "2027-03-21"),
      daysLate("2027-03-09", "2027-03-20", "2027-03-15")]).toEqual([0, 0, 11, 12, 11]);
  });

  it("refuses an amount paid that is not the sum, a negative amount and a payment day inside the month; another role is refused", async () => {
    expect((await ret(2083, 10)).due).toMatchObject({ day: "2027-03-09" });
    expect((await magh({ amountPaid: 0, lateFee: 500 })).body.error).toBe("The amount paid is the VAT payable for Magh 2083 (Rs 0.00) plus the late fee, interest and penalty (Rs 500.00): Rs 500.00.");
    expect((await magh({ amountPaid: 600, lateFee: 500, interest: 120.5 })).body.error).toMatch(/\(Rs 620\.50\): Rs 620\.50\.$/);
    expect((await magh({ amountPaid: 0, lateFee: -500 })).body.error).toBe("The late fee cannot be negative: enter it as the IRD portal shows it.");
    expect((await magh({ amountPaid: 500, lateFee: 500, datePaid: "2027-02-10" })).body.error).toMatch(/^The day paid is after the month/);
    expect((await magh({ amountPaid: 500, lateFee: 500 }, "sup")).status).toBe(403);
    expect((await ret(2083, 10)).filed).toBeNull();
  });

  it("files with the fees: shown apart from the VAT, kept with the payment's notes, posting nothing; the month is then read-only", async () => {
    const ok = await magh({ amountPaid: 620.5, paidFrom: "nabil", lateFee: 500, interest: 120.5, penalty: 0, datePaid: "2027-03-21", paymentReference: "IRD-PAY-77", paidFromNote: "Sulimha Nabil", note: "Penalty waived by IRD" });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    const { bsLabel } = await import("../lib/fiscal");
    expect(await lastLine(/Filed Sulimha's VAT return for Magh/)).toMatch(/^Filed Sulimha's VAT return for Magh 2083 on .+, acknowledgement ACK-10: output VAT Rs 0, input VAT Rs 0, VAT payable Rs 0, late fee Rs 500, interest Rs 120\.5?0? \(12 days late\), paid Rs 620\.5?0?$/);
    const r = await ret(2083, 10);
    expect(r.summary).toEqual({ output: 0, input: 0, creditIn: 0, payable: 0, carryOut: 0 }); // the VAT figures are untouched
    expect(r.filed).toMatchObject({ paid: 620.5, late: { lateFee: 500, interest: 120.5, penalty: 0, fees: 620.5, datePaid: "2027-03-21", datePaidBs: bsLabel("2027-03-21"),
      paymentReference: "IRD-PAY-77", paidFromNote: "Sulimha Nabil", note: "Penalty waived by IRD" } });
    expect(await q("SELECT late_fee, interest, penalty, amount_paid, payable FROM sulimha_vat_filings WHERE bs_month = 10")).toEqual([{ late_fee: "500.00", interest: "120.50", penalty: "0.00", amount_paid: "620.50", payable: "0.00" }]);
    // nothing posts; the fees are never in the books or the upload files; the next month's credit is the VAT's alone
    expect(Number((await q("SELECT count(*)::int AS n FROM journal_entries WHERE book = 'sulimha'"))[0].n)).toBe(0);
    expect(r.sales).toEqual([]); expect(r.purchases).toEqual([]);
    for (const k of ["sales", "purchases"]) {
      const u = await api("acct", "GET", `/hotel/books/ird-upload/${k}?year=2083&month=10`);
      expect(u.status).toBe(200);
      expect((await sheetOf(u.body)).worksheets[0].actualRowCount, k).toBe(6); // the headings only
    }
    expect((await ret(2083, 11)).summary.creditIn).toBe(0);
    // the export shows them in their own section after the VAT summary
    const x = await api("acct", "GET", "/reports/export/sulimha-vat-return?month=2083-10&format=xlsx");
    const cells = (await sheetOf(x.body)).worksheets.flatMap(w => { const out: string[] = []; w.eachRow(row => out.push((row.values as any[]).slice(1).map(v => v ?? "").join("|"))); return out; });
    const at = cells.findIndex(c => c.startsWith("Paid with the return (not VAT)"));
    expect(at).toBeGreaterThan(cells.findIndex(c => c.startsWith("VAT payable")));
    expect(cells.slice(at, at + 8).join("\n")).toMatch(/Late fee\|500[\s\S]*Interest\|120\.5[\s\S]*Penalty\|0[\s\S]*Amount paid\|620\.5/);
    expect(cells.some(c => /Filed or paid 12 days after the due day/.test(c))).toBe(true);
    expect((await api("acct", "GET", "/reports/export/sulimha-vat-return?month=2083-10&format=pdf")).status).toBe(200);
    // read-only once filed, like any filed month: a second filing and a paper invoice in Magh are refused
    expect((await magh({ amountPaid: 0 })).status).toBe(409);
    expect((await paper({ paperNo: "P10", invoiceDate: "2027-02-01", taxable: 100, vat: 13 })).body.error).toBe("Sulimha's VAT return for Magh 2083 is filed: that month is read-only.");
  });
});

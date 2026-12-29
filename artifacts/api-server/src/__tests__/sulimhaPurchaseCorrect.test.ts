// sulimha-purchase-correct (owner's brief 2026-12-29; docs/design/sulimha-purchases-posting.md 6.1 and 6.2; migration 082):
// "Correct this bill" for Sulimha's purchase bills. PGlite + the real routes; on a real PostgreSQL (pnpm test:pg) the race with
// a VAT filing runs on separate connections, both ways round, with the first one held inside its transaction.
// The clock: 20 Mangsir's bills are entered on 2026-12-14 (Mangsir 2083 ends 2026-12-15), found wrong on 2026-12-20 (Poush).
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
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

const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
const mig = (f: string) => readFileSync(dir + f, "utf8");
const M082 = "082_sulimha_purchase_correct.sql";
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const users: { id: number; username: string; role: string }[] = [];
const tokens: Record<string, string> = {};
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  const type = r.headers.get("content-type") ?? "";
  return { status: r.status, body: type.includes("json") ? await r.json() : Buffer.from(await r.arrayBuffer()) as any };
}
async function at(day: string) { // the tokens are signed again: they expire with the clock
  vi.setSystemTime(new Date(`${day}T06:00:00Z`));
  const { signToken } = await import("../lib/auth");
  for (const u of users) tokens[u.username] = signToken({ id: u.id, username: u.username, role: u.role, tokenVersion: 0 });
}
const HIMAL = { origin: "local", supplierName: "Himal Suppliers", supplierPan: "301234567" };
const one = (vat: number, amount = 1000) => [{ description: "Rice", quantity: 10, unit: "kg", kind: "goods", amount, vat }];
const bill = async (billNo: string, billDate: string, vat = 130, o: any = {}) => {
  const r = await api("acct", "POST", "/hotel/books/purchases", { kind: "bill", ...HIMAL, billNo, billDate, lines: one(vat), ...o });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.id as number;
};
const correct = (id: number, o: any = {}, who = "acct") => api(who, "POST", `/hotel/books/purchases/${id}/correct`, { ...HIMAL, billNo: "H-1", billDate: "2026-12-11", lines: one(130), reason: "VAT typed wrong", ...o });
const ret = async (month: number) => (await api("acct", "GET", `/hotel/books/vat-return?year=2083&month=${month}`)).body;
const list = async (who = "acct") => (await api(who, "GET", "/hotel/books/purchases?from=2026-12-09&to=2027-03-01")).body;
const file = (month: number, filedOn: string) => api("acct", "POST", "/hotel/books/vat-return/file", { year: 2083, month, filedOn, ackNo: `ACK-${month}`, amountPaid: 0 });
// the bill numbers and totals in one month's purchase book file (IRD's 16 columns, data from row 7)
async function bookFile(month: number) {
  const r = await api("acct", "GET", `/hotel/books/ird-upload/purchases?year=2083&month=${month}`);
  expect(r.status).toBe(200);
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(r.body);
  const ws = wb.worksheets[0], out: any[] = [];
  for (let n = 7; n <= ws.actualRowCount; n++) out.push([ws.getCell(n, 2).value, ws.getCell(n, 9).value, ws.getCell(n, 12).value]); // number, total, VAT
  return out;
}
const row = async (id: number) => (await q(`SELECT status, void_reason, voided_by, replaces_id, claim_year, claim_month, bill_no FROM sulimha_purchase_bills WHERE id = ${id}`))[0];

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-14T06:00:00Z"));
  ctx = await freshDb();
  for (const f of readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f) && f >= "013").sort()) await ctx.client.exec(mig(f)); // as the demo: the schema push, then every migration
  await q("INSERT INTO hotel_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING");
  holder.db = ctx.db;
  for (const [username, role] of [["admin", "admin"], ["acct", "accountant"], ["sup", "supervisor"], ["staff", "staff"], ["rec", "reception"]]) {
    const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
    users.push({ id: u.id, username, role });
  }
  await at("2026-12-14");
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 240000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); }, 120000);

describe("migration 082", () => {
  const proof = async () => [
    await q("SELECT column_name AS c, data_type AS t, is_nullable AS n FROM information_schema.columns WHERE table_name = 'sulimha_purchase_bills' AND column_name = 'replaces_id'"),
    (await q("SELECT conname FROM pg_constraint WHERE conrelid = 'sulimha_purchase_bills'::regclass AND conname LIKE '%replaces%' ORDER BY 1")).map(r => r.conname),
    (await q("SELECT indexname FROM pg_indexes WHERE indexname LIKE 'sulimha_purchase_bills_replaces%'")).map(r => r.indexname),
    (await q("SELECT tgname FROM pg_trigger WHERE tgrelid = 'sulimha_purchase_bills'::regclass AND NOT tgisinternal ORDER BY 1")).map(r => r.tgname)];
  const want = [[{ c: "replaces_id", t: "integer", n: "YES" }], ["sulimha_purchase_bills_replaces_chk", "sulimha_purchase_bills_replaces_fk"], ["sulimha_purchase_bills_replaces_idx"],
    ["sulimha_purchase_bills_no_truncate", "sulimha_purchase_bills_row_history", "sulimha_purchase_bills_void_only"]];
  it("on a pushed schema (the demo) and on 070's own tables (the server), twice: the column, its checks, the same three triggers", async () => {
    expect(await proof()).toEqual(want);
    await ctx.client.exec("DROP TABLE sulimha_vat_checklist, sulimha_vat_filings, sulimha_purchase_lines, sulimha_purchase_bills");
    await expect(ctx.client.exec(mig(M082))).rejects.toThrow(/082 needs migration 070 first/);
    await ctx.client.exec("ROLLBACK");
    for (const f of ["070_sulimha_purchases_vat_return.sql", "075_sulimha_vat_late_fees.sql", "080_sulimha_vat_filing_status.sql", M082, M082]) await ctx.client.exec(mig(f));
    expect(await proof()).toEqual(want);
  });
});

describe("the example of 6.1: a Mangsir bill with VAT 130 typed as 1,300, found in Poush before Mangsir is filed", () => {
  let old = 0, now = 0;
  it("Mangsir claims only the corrected bill and Poush nothing: the return, its check, the purchase book file and the register", async () => {
    old = await bill("H-1", "2026-12-11", 1300);
    expect((await ret(8)).summary.input).toBe(1300);
    await at("2026-12-20");
    const r = await correct(old);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ replacesId: old, claimMonth: "Mangsir 2083", claimLate: false, warnings: [] });
    now = r.body.id;
    const m = await ret(8), p = await ret(9);
    expect(m.purchases.map((x: any) => [x.billNo, x.total, x.claimableVat, x.what])).toEqual([["H-1", 1130, 130, "bill"]]);
    expect(m.summary).toEqual({ output: 0, input: 130, creditIn: 0, payable: 0, carryOut: 130 });
    expect(m.check.input).toMatchObject({ register: 130, book: 130, agrees: true });
    expect(p.purchases).toEqual([]);
    expect(p.summary.input).toBe(0);
    expect(p.check.input).toMatchObject({ register: 0, book: 0, agrees: true });
    expect(p.nil).toMatch(/^No sales and no purchases this month/);
    expect(await bookFile(8)).toEqual([["H-1", 1130, 130]]);
    expect(await bookFile(9)).toEqual([]);
    const reg = (await api("acct", "GET", "/hotel/books/purchase-register?from=2026-12-09&to=2027-01-14")).body;
    expect(reg.rows.map((x: any) => [x.id, x.total])).toEqual([[now, 1130]]);
  });

  it("both stay in the list, each naming the other, with the reason, who and when; the old row changed only by its void", async () => {
    const l = await list();
    const o = l.docs.find((d: any) => d.id === old), n = l.docs.find((d: any) => d.id === now);
    expect(o).toMatchObject({ status: "void", voidReason: "VAT typed wrong", voidedBy: "acct", voidDay: "2026-12-20", replaces: null, replacedBy: { id: now, billNo: "H-1", day: "2026-12-11" } });
    expect(o.lines[0]).toMatchObject({ amount: 1000, vat: 1300 });
    expect(n).toMatchObject({ status: "active", replaces: { id: old, billNo: "H-1", day: "2026-12-11" }, replacedBy: null, correctBlocked: null });
    const h = await q(`SELECT operation, old_row, new_row FROM row_history WHERE table_name = 'sulimha_purchase_bills' AND row_key = '${old}'`);
    expect(h).toHaveLength(1);
    expect(h[0].operation).toBe("UPDATE");
    expect(Object.keys(h[0].new_row).filter(k => h[0].new_row[k] !== h[0].old_row[k]).sort()).toEqual(["status", "void_reason", "voided_at", "voided_by"]);
    expect(Number((await q(`SELECT count(*)::int AS n FROM row_history WHERE table_name = 'sulimha_purchase_lines'`))[0].n)).toBe(0); // no line ever changes
    let what = "";
    for (let i = 0; i < 60 && !what; i++) { what = (await q("SELECT what FROM activity_log WHERE action = 'sulimha_bill_correct' AND outcome = 'done' ORDER BY id DESC LIMIT 1"))[0]?.what ?? ""; if (!what) await new Promise(r => setTimeout(r, 50)); }
    expect(what).toBe("Corrected Sulimha's purchase bill H-1 of 25 Mangsir 2083 from Himal Suppliers (Rs 2,300, VAT Rs 1,300): now bill H-1 of 25 Mangsir 2083 from Himal Suppliers, Rs 1,130, VAT Rs 130; claimed in Mangsir 2083. Why: VAT typed wrong");
  });

  it("the plain void is unchanged: the bill stays in its month and a negative line goes to the month of the void", async () => {
    const id = await bill("V-1", "2026-12-12", 26, { lines: one(26, 200) });
    expect((await api("acct", "POST", `/hotel/books/purchases/${id}/void`, { reason: "entered twice" })).status).toBe(200);
    expect(await bookFile(8)).toEqual([["H-1", 1130, 130], ["V-1", 226, 26]]);
    expect(await bookFile(9)).toEqual([["V-1", -226, -26]]);
    expect((await ret(9)).summary.input).toBe(-26);
    expect((await correct(id, { billNo: "V-1" })).body.error).toBe("This bill is voided: it can no longer be corrected.");
  });
});

describe("the rules", () => {
  it("a reason is needed, the bill is checked as when it is entered, and a refusal changes nothing", async () => {
    const id = await bill("R-1", "2026-12-13"), before = await q("SELECT count(*)::int AS n FROM sulimha_purchase_bills");
    expect((await correct(id, { reason: "  " })).body.error).toBe("Say why the bill is corrected (for example \"VAT typed wrong\").");
    expect((await correct(id, { billNo: "R-1", supplierPan: "" })).body.error).toBe("A VAT bill needs the supplier's PAN (9 digits).");
    const dup = await correct(id, { billNo: "H-1" }); // another active bill has this number: the void inside the transaction is taken back
    expect([dup.status, dup.body.error]).toEqual([409, "Bill H-1 from PAN 301234567 is already entered."]);
    expect(await row(id)).toMatchObject({ status: "active", void_reason: null });
    expect(await q("SELECT count(*)::int AS n FROM sulimha_purchase_bills")).toEqual(before);
    expect((await correct(999999)).status).toBe(404);
    expect((await correct("x" as any)).status).toBe(404);
  });

  it("refused while a debit note is active (the list says so too); allowed once the note is voided; a debit note itself is not corrected here", async () => {
    const id = await bill("D-1", "2026-12-17", 130);
    const dn = (await api("acct", "POST", "/hotel/books/purchases", { kind: "debit_note", againstId: id, billNo: "DN-1", billDate: "2026-12-18", lines: one(13, 100) })).body.id;
    expect((await list()).docs.find((d: any) => d.id === id).correctBlocked).toBe("Void its debit note first (DN-1).");
    const r = await correct(id, { billNo: "D-1", billDate: "2026-12-17" });
    expect([r.status, r.body.error]).toEqual([400, "Void its debit note first (DN-1)."]);
    expect((await correct(dn)).body.error).toBe("Only a purchase bill can be corrected here. For a wrong debit note, ask the accountant.");
    expect(await row(id)).toMatchObject({ status: "active" });
    expect((await api("acct", "POST", `/hotel/books/purchases/${dn}/void`, { reason: "typed wrong" })).status).toBe(200);
    expect((await correct(id, { billNo: "D-1", billDate: "2026-12-17" })).status).toBe(201);
  });

  // Sulimha has no supplier payments yet (step 3 of the design): what a payment will follow is the replaces_id chain
  it("the chain a payment will follow: corrected twice, each bill names the one before, only the last is active and in the books", async () => {
    const a = await bill("C-1", "2026-12-18", 1300);
    const b = (await correct(a, { billNo: "C-1", billDate: "2026-12-18", lines: one(13) })).body.id;
    expect((await correct(a, { billNo: "C-1" })).status).toBe(400); // the first one is already replaced
    const c = (await correct(b, { billNo: "C-1A", billDate: "2026-12-14", reason: "number and date too" })).body.id;
    const chain = await q(`WITH RECURSIVE k AS (SELECT id, replaces_id, status FROM sulimha_purchase_bills WHERE id = ${a}
      UNION ALL SELECT n.id, n.replaces_id, n.status FROM sulimha_purchase_bills n JOIN k ON n.replaces_id = k.id) SELECT * FROM k`);
    expect(chain).toEqual([{ id: a, replaces_id: null, status: "void" }, { id: b, replaces_id: a, status: "void" }, { id: c, replaces_id: b, status: "active" }]);
    expect(await row(c)).toMatchObject({ claim_month: 8 }); // the corrected date moved it to Mangsir, still open
    for (const m of [8, 9]) for (const x of (await ret(m)).purchases) expect([a, b]).not.toContain(x.id);
    expect((await bookFile(8)).filter(x => String(x[0]).startsWith("C-"))).toEqual([["C-1A", 1130, 130]]);
    expect((await bookFile(9)).filter(x => String(x[0]).startsWith("C-"))).toEqual([]);
  });

  it("the database keeps it: replaces_id never changes, a bill is replaced once, never by itself or by a debit note, nothing is deleted or emptied", async () => {
    const [n] = await q("SELECT id, replaces_id FROM sulimha_purchase_bills WHERE replaces_id IS NOT NULL ORDER BY id LIMIT 1");
    const ins = (kind: string, against: string, rep: string) => ctx.client.query(`INSERT INTO sulimha_purchase_bills (id, kind, against_id, replaces_id, supplier_name, bill_no, bill_no_key, bill_date, claim_year, claim_month, created_by)
      VALUES (9001, '${kind}', ${against}, ${rep}, 'X', 'zz', 'zz', '2026-12-18', 2083, 9, 't')`);
    await expect(ctx.client.query(`UPDATE sulimha_purchase_bills SET replaces_id = NULL WHERE id = ${n.id}`)).rejects.toThrow(/only be voided/);
    await expect(ctx.client.query(`UPDATE sulimha_purchase_bills SET status = 'void', void_reason = 'x', voided_at = now(), replaces_id = NULL WHERE id = ${n.id}`)).rejects.toThrow(/only be voided/);
    await expect(ctx.client.query(`DELETE FROM sulimha_purchase_bills WHERE id = ${n.replaces_id}`)).rejects.toThrow(/never deleted/);
    await expect(ctx.client.query("TRUNCATE sulimha_purchase_bills CASCADE")).rejects.toThrow();
    await expect(ins("bill", "NULL", String(n.replaces_id))).rejects.toThrow(/replaces_idx/);
    await expect(ins("bill", "NULL", "9001")).rejects.toThrow(/replaces_chk/);
    await expect(ins("debit_note", String(n.id), String(n.id))).rejects.toThrow(/replaces_chk/);
    await expect(ins("bill", "NULL", "888888")).rejects.toThrow(/replaces_fk/);
  });
});

describe("who may correct: \"Correct a Sulimha purchase bill\"", () => {
  it("the admin and the accountant by default; every other role is refused", async () => {
    const id = await bill("P-1", "2026-12-19");
    for (const who of ["sup", "staff", "rec"]) expect((await correct(id, { billNo: "P-1" }, who)).status, who).toBe(403);
    expect((await list()).canCorrect).toBe(true);
    expect((await list("admin")).canCorrect).toBe(true);
    expect((await correct(id, { billNo: "P-1", billDate: "2026-12-19" }, "admin")).status).toBe(201);
  });

  it("the admin gives it to a role and takes it away in a bundle; Edit on the page does not include it", async () => {
    const { clearAccessCache, ACTIONS, AREA, actionsOf } = await import("../lib/access");
    expect(ACTIONS.sulimha_bill_correct.label).toBe("Correct a Sulimha purchase bill");
    expect(actionsOf(AREA.get("hotel_books")!)).toContain("sulimha_bill_correct");
    const saved = await q("SELECT role, bundle_id FROM role_bundles");
    const [b] = await ctx.db.insert(accessBundlesTable).values({ name: "Sulimha books, no corrections", createdBy: "test" }).returning();
    await ctx.db.insert(accessBundleAreasTable).values({ bundleId: b.id, area: "hotel_books", level: "edit" });
    await ctx.client.exec("DELETE FROM role_bundles WHERE role IN ('accountant', 'supervisor')");
    for (const role of ["accountant", "supervisor"]) await ctx.db.insert(roleBundlesTable).values({ role, bundleId: b.id, assignedBy: "test" });
    clearAccessCache();
    const id = await bill("P-2", "2026-12-19"); // the accountant still enters bills
    for (const who of ["acct", "sup"]) { expect((await correct(id, { billNo: "P-2" }, who)).status, who).toBe(403); expect((await list(who)).canCorrect, who).toBe(false); }
    await ctx.db.insert(accessBundleActionsTable).values({ bundleId: b.id, area: "hotel_books", action: "sulimha_bill_correct" });
    clearAccessCache();
    expect((await list("sup")).canCorrect).toBe(true);
    expect((await correct(id, { billNo: "P-2", billDate: "2026-12-19" }, "sup")).status).toBe(201);
    expect((await api("sup", "POST", `/hotel/books/purchases/${id}/void`, { reason: "x" })).status).toBe(403); // a plain void stays the admin's and the accountant's
    await ctx.client.exec("DELETE FROM role_bundles WHERE role IN ('accountant', 'supervisor')");
    for (const r of saved.filter(r => ["accountant", "supervisor"].includes(r.role))) await ctx.db.insert(roleBundlesTable).values({ role: r.role, bundleId: r.bundle_id, assignedBy: "test" });
    clearAccessCache();
  });
});

describe("the VAT filing", () => {
  const input = async (month: number) => Number((await q(`SELECT input_vat FROM sulimha_vat_filings WHERE status = 'active' AND bs_month = ${month}`))[0].input_vat);

  it("after the bill's claim month is filed the correction is refused and the filed month stays as it was", async () => {
    const id = await bill("F-1", "2026-12-14");
    const before = (await ret(8)).summary;
    expect((await file(8, "2026-12-20")).status).toBe(201);
    const words = "The VAT return for Mangsir 2083 is filed: this bill can no longer be corrected. For goods returned or overcharged, enter the supplier's debit note; otherwise ask the accountant.";
    const r = await correct(id, { billNo: "F-1" });
    expect([r.status, r.body.error]).toEqual([400, words]);
    expect((await list()).docs.find((d: any) => d.id === id).correctBlocked).toBe(words);
    expect((await ret(8)).summary).toEqual(before);
    // a Mangsir bill claimed late in Poush can be corrected while Poush is open, and stays in Poush
    const late = await bill("L-1", "2026-12-14", 1300);
    const c = await correct(late, { billNo: "L-1", billDate: "2026-12-14" });
    expect(c.body).toMatchObject({ claimMonth: "Poush 2083", claimLate: true });
    expect((await bookFile(9)).filter(x => x[0] === "L-1")).toEqual([["L-1", 1130, 130]]);
    expect((await ret(8)).summary).toEqual(before);
  });

  // 080 and 082 together: only an active filing closes a month, so a voided one no longer blocks the correction
  it("after the filing is voided a bill of that month is corrected in it again, and the month is filed with the corrected figure", async () => {
    const id = (await q("SELECT id FROM sulimha_purchase_bills WHERE bill_no = 'F-1' AND status = 'active'"))[0].id, filing = (await ret(8)).record.id, was = await input(8);
    expect((await correct(id, { billNo: "F-1", billDate: "2026-12-14", lines: one(100) })).status).toBe(400);
    expect((await api("admin", "POST", `/hotel/books/vat-return/filings/${filing}/void`, { reason: "never filed on the portal" })).status).toBe(200);
    expect((await list()).docs.find((d: any) => d.id === id).correctBlocked).toBeNull();
    const c = await correct(id, { billNo: "F-1", billDate: "2026-12-14", lines: one(100) });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    expect(c.body).toMatchObject({ replacesId: id, claimMonth: "Mangsir 2083", claimLate: false });
    expect((await bookFile(8)).filter(x => x[0] === "F-1")).toEqual([["F-1", 1100, 100]]);
    expect((await file(8, "2026-12-20")).status).toBe(201);
    expect(await input(8)).toBeCloseTo(was - 30, 2);
    expect((await correct(c.body.id, { billNo: "F-1", billDate: "2026-12-14" })).body.error).toMatch(/^The VAT return for Mangsir 2083 is filed/);
    expect((await q("SELECT status FROM sulimha_vat_filings WHERE bs_month = 8 ORDER BY id")).map(r => r.status)).toEqual(["void", "active"]);
  });

  // whichever is first: the correction is in the filed figures, or it is refused; never a filed month without it, never both bills
  it("a correction and a filing of the same month at the same moment: one of the two outcomes, never a mix", async () => {
    await at("2027-01-16");
    const id = await bill("X-1", "2027-01-10", 1300), old = (await ret(9)).summary.input;
    const [c, f] = await Promise.all([correct(id, { billNo: "X-1", billDate: "2027-01-10" }), file(9, "2027-01-16")]);
    expect(f.status, JSON.stringify(f.body)).toBe(201);
    expect([201, 400]).toContain(c.status);
    expect(await input(9)).toBeCloseTo(c.status === 201 ? old - 1170 : old, 2);
    expect((await row(id)).status).toBe(c.status === 201 ? "void" : "active");
    expect((await ret(9)).changedAfterFiling).toBeFalsy();
  });

  it.runIf(process.env.TEST_PG_URL)("real PostgreSQL, both orders, the first held inside its transaction: the second waits, then sees it", async () => {
    const pg = createRequire(new URL("../../../../lib/db/package.json", import.meta.url))("pg");
    const u = new URL(process.env.TEST_PG_URL!); u.pathname = `/${(await q("SELECT current_database() AS d"))[0].d}`;
    const hold = new pg.Client({ connectionString: u.toString() });
    await hold.connect();
    const waiting = async (n: number) => {
      for (let i = 0; i < 200; i++) {
        if (Number((await hold.query("SELECT count(DISTINCT pid)::int AS n FROM pg_locks WHERE NOT granted")).rows[0].n) >= n) return;
        await new Promise(r => setTimeout(r, 25));
      }
      throw new Error(`never ${n} waiting`);
    };
    try {
      // 1. the correction first: it holds the settings row and waits for the bill's row; the filing waits for the correction
      await at("2027-02-13"); // Magh 2083 has ended
      const a = await bill("Y-1", "2027-01-20", 1300);
      expect((await ret(10)).summary.input).toBe(1300);
      await hold.query("BEGIN"); await hold.query(`SELECT 1 FROM sulimha_purchase_bills WHERE id = ${a} FOR UPDATE`);
      const c1 = correct(a, { billNo: "Y-1", billDate: "2027-01-20" }); await waiting(1);
      const f1 = file(10, "2027-02-13"); await waiting(2);
      await hold.query("COMMIT");
      expect([(await c1).status, (await f1).status]).toEqual([201, 201]);
      expect(await input(10)).toBe(130);
      // 2. the filing first: it holds the settings row and waits to write; the correction waits, then finds the month filed
      await at("2027-03-16"); // Falgun 2083 has ended
      const b = await bill("Y-2", "2027-02-20", 1300);
      await hold.query("BEGIN"); await hold.query("LOCK TABLE sulimha_vat_filings IN EXCLUSIVE MODE");
      const f2 = file(11, "2027-03-16"); await waiting(1);
      const c2 = correct(b, { billNo: "Y-2", billDate: "2027-02-20" }); await waiting(2);
      await hold.query("COMMIT");
      expect((await f2).status).toBe(201);
      const r2 = await c2;
      expect([r2.status, r2.body.error]).toEqual([400, expect.stringMatching(/^The VAT return for Falgun 2083 is filed/)]);
      expect(await input(11)).toBe(1300);
      expect((await row(b)).status).toBe("active");
      // 3. two corrections of one bill at once: one is saved, the other refused
      const d = await bill("Y-3", "2027-03-15", 1300);
      const rs = await Promise.all([1, 2].map(() => correct(d, { billNo: "Y-3", billDate: "2027-03-15" })));
      expect(rs.map(r => r.status).sort()).toEqual([201, 400]);
      expect((await q(`SELECT count(*)::int AS n FROM sulimha_purchase_bills WHERE replaces_id = ${d}`))[0].n).toBe(1);
    } finally { await hold.query("ROLLBACK").catch(() => {}); await hold.end(); }
  }, 60000);
});

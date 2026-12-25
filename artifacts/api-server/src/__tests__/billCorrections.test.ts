// bill-corrections (owner's brief 2026-12-25; the accountant's answers of 2026-12-24; migration 076): a saved purchase bill
// or cash voucher is corrected in place by "Correct purchase bills" (the admin by default) with a reason, while its day is
// not locked and its VAT month not filed; stock, cost, price history and the expense rows change in one transaction and the
// history keeps the bill as it was. "Add missing items" adds lines to the same bill number as a linked row, with the paper
// total; once the bill's day is locked or its month filed they are dated today (the next return). A bill waiting for
// approval is fixed by its sender or an approver. PGlite + the real routes (also in pnpm test:pg).
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});

import { usersTable, inventoryItemsTable, suppliersTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";
import { changeWords, REASON_WORDS, ADD_REASON_WORDS } from "../lib/billCorrections";
import { bsYearMonthOf } from "../lib/fiscal";

const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
const MIGS = ["007_supplier_payments.sql", ...readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f) && f >= "013").sort(), "076_purchase_bill_corrections.sql"]; // 076 twice: idempotent
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
let rice = 0, milk = 0, made = 0, sup = 0, sup2 = 0;
const TODAY = "2026-12-20", YDAY = "2026-12-19", LOCKED = "2026-12-12", FILED = "2026-12-11";
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
const n = async (t: string, where = "true") => (await q(`SELECT count(*)::int AS n FROM ${t} WHERE ${where}`))[0].n as number;
const item = async (id: number) => (await q(`SELECT current_stock::float8 AS stock, cost_per_unit::float8 AS cost FROM inventory_items WHERE id = ${id}`))[0];
async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
let billNo = 0;
const bill = (o: any = {}) => ({ supplierId: sup, pan: "600000019", billNumber: `BC-${++billNo}`, billDate: TODAY, terms: "credit", creditDays: 0,
  lines: [{ inventoryItemId: rice, quantity: 10, amount: 1200 }], ...o });
const cv = (o: any = {}) => ({ kind: "cash_voucher", billDate: TODAY, from: "vegetable market", reason: "market", lines: [{ inventoryItemId: rice, quantity: 2, amount: 240 }], ...o });
async function saved(who: string, body: any) {
  const r = await api(who, "POST", body.kind === "cash_voucher" ? "/cash-vouchers" : "/purchase-bills", body);
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return (r.body.id ?? r.body.billId) as number;
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${TODAY}T06:00:00Z`));
  ctx = await freshDb();
  for (const f of MIGS) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const [username, role] of [["admin", "admin"], ["acct", "accountant"], ["chef", "head_chef"], ["staff", "staff"], ["barista", "head_barista"]]) {
    const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
    tokens[username] = signToken({ id: u.id, username, role, tokenVersion: 0 });
  }
  [{ id: rice }] = await ctx.db.insert(inventoryItemsTable).values({ name: "K Rice", unit: "kg", department: "kitchen", currentStock: "5", costPerUnit: "120" }).returning();
  [{ id: milk }] = await ctx.db.insert(inventoryItemsTable).values({ name: "K Milk", unit: "L", department: "kitchen", currentStock: "0", costPerUnit: "100" }).returning();
  [{ id: made }] = await ctx.db.insert(inventoryItemsTable).values({ name: "K Sauce", unit: "kg", department: "kitchen", currentStock: "0", costPerUnit: "0" }).returning();
  [{ id: sup }] = await ctx.db.insert(suppliersTable).values({ name: "Valley Traders", pan: "600000019", createdBy: "x" }).returning();
  [{ id: sup2 }] = await ctx.db.insert(suppliersTable).values({ name: "Hill Foods", pan: "600000027", createdBy: "x" }).returning();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  // a role that enters bills and vouchers but approves no department's stock
  const b = await api("admin", "POST", "/auth/bundles", { name: "Purchase clerk", grants: { purchases: ["view", "add", "cash_voucher_add"], suppliers: ["view"], stock_kitchen: ["view"], stock_drinks: ["view"] } });
  expect(b.status, JSON.stringify(b.body)).toBe(200);
  const r = await api("admin", "POST", "/auth/roles", { name: "Purchase clerk" });
  expect((await api("admin", "PUT", `/auth/roles/${r.body.key}/bundles`, { bundleIds: [b.body.id], confirmWarnings: true })).status).toBe(200);
  const [u] = await ctx.db.insert(usersTable).values({ username: "clerk", passwordHash: "x", role: r.body.key }).returning();
  tokens.clerk = signToken({ id: u.id, username: "clerk", role: r.body.key, tokenVersion: 0 });
}, 240000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("the words (no database)", () => {
  it("changeWords names what changed in plain words", () => {
    const line = (o: any) => ({ inventoryItemId: 1, itemName: "Rice", quantity: 10, unit: "kg", rate: 120, amount: 1200, vatAmount: 0, lineTotal: 1200, packQty: null, packName: null, ...o });
    const a = { supplierName: "A", billNumber: "1", billDate: TODAY, total: 1200, lines: [line({})] };
    expect(changeWords(a, { ...a, total: 960, lines: [line({ quantity: 8, amount: 960, lineTotal: 960 })] })).toBe("Rice 10 kg to 8 kg; Rice Rs 1200.00 to Rs 960.00; total Rs 1200.00 to Rs 960.00");
    expect(changeWords(a, a)).toBe("no figures changed");
  });
});

describe("migration 076", () => {
  it("the columns, the duplicate index leaving additions out, the history table insert-only with row history and no TRUNCATE", async () => {
    expect((await q(`SELECT column_name FROM information_schema.columns WHERE (table_name = 'purchase_bills' AND column_name = 'parent_bill_id') OR (table_name = 'purchase_bill_items' AND column_name = 'replaced_by') ORDER BY 1`)).map(r => r.column_name))
      .toEqual(["parent_bill_id", "replaced_by"]);
    const [ix] = await q(`SELECT indexdef FROM pg_indexes WHERE indexname = 'purchase_bills_no_duplicate_idx'`);
    expect(ix.indexdef).toMatch(/parent_bill_id IS NULL/);
    expect((await q(`SELECT tgname FROM pg_trigger WHERE tgrelid = 'purchase_bill_corrections'::regclass AND NOT tgisinternal ORDER BY 1`)).map(r => r.tgname))
      .toEqual(["purchase_bill_corrections_no_truncate", "purchase_bill_corrections_row_history"]);
    await expect(ctx.client.query("TRUNCATE purchase_bill_corrections")).rejects.toThrow();
    await expect(ctx.client.query(`INSERT INTO purchase_bill_corrections (bill_id, kind, reason, after, made_by) VALUES (1, 'other', 'x', '{}', 'x')`)).rejects.toThrow();
  });
  it("app_role.sql lists the table as insert-only", () => {
    const role = readFileSync(fileURLToPath(new URL("../../../../db/roles/app_role.sql", import.meta.url)), "utf8");
    expect(role).toMatch(/'purchase_bill_corrections'/);
  });
});

describe("correcting a saved bill", () => {
  let id = 0;
  it("only the admin holds Correct purchase bills; a reason is required", async () => {
    id = await saved("admin", bill({ billNumber: "FIX-1" }));
    for (const who of ["acct", "staff", "chef", "clerk"]) expect((await api(who, "POST", `/purchase-bills/${id}/correct`, { ...bill({ billNumber: "FIX-1" }), reason: "x" })).status, who).toBe(403);
    const r = await api("admin", "POST", `/purchase-bills/${id}/correct`, bill({ billNumber: "FIX-1" }));
    expect(r.status).toBe(400);
    expect(r.body.error).toBe(REASON_WORDS);
    expect((await api("admin", "GET", `/purchase-bills/${id}`)).body.canCorrect).toBe(true);
    expect((await api("acct", "GET", `/purchase-bills/${id}`)).body.canCorrect).toBe(false);
  });
  it("stock, cost, price history, expense rows and the bill change together; the history keeps the bill as it was", async () => {
    expect(await item(rice)).toEqual({ stock: 15, cost: 120 });
    const before = await q(`SELECT pj_number, total::float8 AS total FROM purchase_bills WHERE id = ${id}`);
    const r = await api("admin", "POST", `/purchase-bills/${id}/correct`, { ...bill({ billNumber: "FIX-1" }), lines: [{ inventoryItemId: rice, quantity: 8, amount: 1040 }], reason: "8 kg on the bill, 10 typed" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const [after] = await q(`SELECT pj_number, total::float8 AS total FROM purchase_bills WHERE id = ${id}`);
    expect(after).toEqual({ pj_number: before[0].pj_number, total: 1040 });
    const it = await item(rice);
    expect(it.stock).toBe(13);
    expect(it.cost).toBeCloseTo((5 * 120 + 1040) / 13, 2);
    expect(await n("purchase_bill_items", `bill_id = ${id} AND replaced_by IS NULL`)).toBe(1);
    expect(await n("purchase_bill_items", `bill_id = ${id} AND replaced_by IS NOT NULL`)).toBe(1);
    expect(await q(`SELECT status, quantity::float8 AS qty FROM ingredient_price_history WHERE bill_id = ${id} ORDER BY id`)).toEqual([{ status: "void", qty: 10 }, { status: "active", qty: 8 }]);
    expect(await q(`SELECT status, amount::float8 AS amount FROM expenses WHERE purchase_bill_id = ${id} ORDER BY id`)).toEqual([{ status: "void", amount: 1200 }, { status: "active", amount: 1040 }]);
    const g = (await api("admin", "GET", `/purchase-bills/${id}`)).body;
    expect(g.items.map((l: any) => l.quantity)).toEqual([8]);
    expect(g.history).toHaveLength(1);
    expect(g.history[0]).toMatchObject({ kind: "correction", reason: "8 kg on the bill, 10 typed", madeBy: "admin", before: { total: 1200 }, after: { total: 1040 } });
    expect(g.history[0].note).toMatch(/K Rice 10 kg to 8 kg/);
    // the app role may only insert (app_role.sql); a change made by the table's owner is still kept in row_history
    await q(`UPDATE purchase_bill_corrections SET note = 'changed by the owner' WHERE bill_id = ${id}`);
    expect(await n("row_history", `table_name = 'purchase_bill_corrections' AND operation = 'UPDATE'`)).toBe(1);
  });
  it("a refusal part-way changes nothing (a made-in-house ingredient on the new lines)", async () => {
    await q(`INSERT INTO ingredient_components (parent_item_id, child_item_id, quantity) VALUES (${made}, ${rice}, 1)`);
    const stock = await item(rice), lines = await n("purchase_bill_items", `bill_id = ${id}`), hist = await n("purchase_bill_corrections");
    const r = await api("admin", "POST", `/purchase-bills/${id}/correct`, { ...bill({ billNumber: "FIX-1" }), lines: [{ inventoryItemId: made, quantity: 1, amount: 100 }], reason: "x" });
    expect(r.status).toBe(400);
    expect(await item(rice)).toEqual(stock);
    expect(await n("purchase_bill_items", `bill_id = ${id}`)).toBe(lines);
    expect(await n("purchase_bill_corrections")).toBe(hist);
  });
  it("a supplier and number change is checked against other bills (duplicate refused)", async () => {
    await saved("admin", bill({ supplierId: sup2, pan: "600000027", billNumber: "HF-9" }));
    const r = await api("admin", "POST", `/purchase-bills/${id}/correct`, { ...bill({ supplierId: sup2, pan: "600000027", billNumber: "HF-9" }), reason: "wrong supplier" });
    expect(r.status).toBe(409);
    const ok = await api("admin", "POST", `/purchase-bills/${id}/correct`, { ...bill({ supplierId: sup2, pan: "600000027", billNumber: "HF-10" }), lines: [{ inventoryItemId: rice, quantity: 8, amount: 1040 }], reason: "wrong supplier" });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((await q(`SELECT supplier_id, bill_number FROM purchase_bills WHERE id = ${id}`))[0]).toEqual({ supplier_id: sup2, bill_number: "HF-10" });
  });
  it("a debit note against the bill blocks it", async () => {
    const b = await saved("admin", bill({ billNumber: "DN-1" }));
    const [line] = await q(`SELECT id FROM purchase_bill_items WHERE bill_id = ${b}`);
    expect((await api("acct", "POST", "/debit-notes", { billId: b, noteDate: TODAY, reason: "Returned", lines: [{ billItemId: line.id, quantity: 1 }] })).status).toBe(201);
    const r = await api("admin", "POST", `/purchase-bills/${b}/correct`, { ...bill({ billNumber: "DN-1" }), reason: "x" });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/Void the debit note first/);
  });
  it("a payment allocated to the bill blocks a correction, in plain words, and nothing changes; Add missing items leaves the paid bill as it was", async () => {
    const b = await saved("admin", bill({ billNumber: "PAID-1" }));
    const pay = await api("acct", "POST", "/supplier-payments", { supplierId: sup, paymentDate: TODAY, amount: 500, paidVia: "online", reference: "NABIL-1", paidFromAccount: "nabil", allocations: [{ billId: b, amount: 500 }] });
    expect(pay.status, JSON.stringify(pay.body)).toBe(201);
    const snap = async () => ({
      rice: await item(rice), milk: await item(milk),
      bill: (await q(`SELECT total::float8 AS total, bill_date::text AS d, supplier_id FROM purchase_bills WHERE id = ${b}`))[0],
      lines: await q(`SELECT id, quantity::float8 AS qty, amount::float8 AS amount, replaced_by FROM purchase_bill_items WHERE bill_id = ${b} ORDER BY id`),
      prices: await q(`SELECT id, status FROM ingredient_price_history WHERE bill_id = ${b} ORDER BY id`),
      expenses: await q(`SELECT id, status, amount::float8 AS amount FROM expenses WHERE purchase_bill_id = ${b} ORDER BY id`),
      history: await n("purchase_bill_corrections", `bill_id = ${b}`),
      alloc: await q(`SELECT amount::float8 AS amount FROM supplier_payment_allocations WHERE bill_id = ${b}`),
      journal: await n("journal_entries"), journalLines: await n("journal_lines"),
    });
    const before = await snap();
    const r = await api("admin", "POST", `/purchase-bills/${b}/correct`, { ...bill({ billNumber: "PAID-1" }), lines: [{ inventoryItemId: rice, quantity: 8, amount: 960 }], reason: "8 kg on the bill" });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe("Payments are allocated to this bill. Void those payments first, then correct it.");
    expect(await snap()).toEqual(before);
    // an addition is its own row with its own amount owed: the paid bill, its lines and its allocation stay as they were
    const add = await api("admin", "POST", `/purchase-bills/${b}/additions`, { lines: [{ inventoryItemId: milk, quantity: 1, amount: 100 }], reason: "page 2", paperTotal: 1300 });
    expect(add.status, JSON.stringify(add.body)).toBe(201);
    const after = await snap();
    expect({ bill: after.bill, lines: after.lines, prices: after.prices, expenses: after.expenses, alloc: after.alloc }).toEqual({ bill: before.bill, lines: before.lines, prices: before.prices, expenses: before.expenses, alloc: before.alloc });
    expect((await q(`SELECT parent_bill_id, total::float8 AS total FROM purchase_bills WHERE id = ${add.body.billId}`))[0]).toEqual({ parent_bill_id: b, total: 100 });
  });
});

describe("the edit window", () => {
  let locked = 0, filed = 0;
  beforeAll(async () => {
    locked = await saved("admin", bill({ billNumber: "OLD-L", billDate: LOCKED, addsToStock: true }));
    filed = await saved("admin", bill({ billNumber: "OLD-F", billDate: FILED, addsToStock: true }));
    await q(`INSERT INTO posting_days (day, posted_by) VALUES ('${LOCKED}', 'acct')`); // posted 3+ days ago: locked
    const { year, month } = bsYearMonthOf(FILED);
    await q(`INSERT INTO tax_payments (voucher_no, kind, bs_year, bs_month, payment_date, amount, bank_account, created_by) VALUES ('TX-T-1', 'vat_payment', ${year}, ${month}, '${TODAY}', 0, 'nabil', 'acct')`);
  });
  it("a locked day: no direct edit, the screen offers a debit note or Add missing items dated today", async () => {
    const r = await api("admin", "POST", `/purchase-bills/${locked}/correct`, { ...bill({ billNumber: "OLD-L", billDate: LOCKED }), reason: "x" });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/cannot be corrected directly: .* is locked\. .*debit note dated today.*Add missing items/);
    const g = (await api("admin", "GET", `/purchase-bills/${locked}`)).body;
    expect(g.correctBlocked).toMatch(/is locked/);
    expect(g.addsOn.day).toBe(TODAY);
  });
  it("a filed VAT month: refused the same way; moving an open bill into it too", async () => {
    const r = await api("admin", "POST", `/purchase-bills/${filed}/correct`, { ...bill({ billNumber: "OLD-F", billDate: FILED }), reason: "x" });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/the VAT return for .* is filed/);
    const open = await saved("admin", bill({ billNumber: "OPEN-1" }));
    const m = await api("admin", "POST", `/purchase-bills/${open}/correct`, { ...bill({ billNumber: "OPEN-1", billDate: FILED, addsToStock: true }), reason: "date" });
    expect(m.status).toBe(400);
    expect(m.body.error).toMatch(/is filed/);
  });
  it("Add missing items to a filed month's bill: dated today, its VAT for the next return, the filed bill unchanged", async () => {
    const before = await q(`SELECT total::float8 AS total, vat_amount::float8 AS vat, bill_date::text AS bill_date FROM purchase_bills WHERE id = ${filed}`);
    const r = await api("admin", "POST", `/purchase-bills/${filed}/additions`, { lines: [{ inventoryItemId: milk, quantity: 2, amount: 200 }], reason: "second page", paperTotal: 1400 });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.day).toBe(TODAY);
    expect(r.body.note).toMatch(/VAT return for/);
    expect(await q(`SELECT total::float8 AS total, vat_amount::float8 AS vat, bill_date::text AS bill_date FROM purchase_bills WHERE id = ${filed}`)).toEqual(before);
    expect((await q(`SELECT bill_date::text AS bill_date, parent_bill_id, bill_number FROM purchase_bills WHERE id = ${r.body.billId}`))[0]).toEqual({ bill_date: TODAY, parent_bill_id: filed, bill_number: "OLD-F" });
  });
});

describe("a posted day that is still open", () => {
  it("the bill is corrected and the next posting reverses the old entry and posts the corrected one", async () => {
    const id = await saved("admin", bill({ billNumber: "POST-1", billDate: YDAY, addsToStock: true }));
    await api("acct", "POST", "/gl/opening/lines", { accountCode: "1200", debit: 50000, memo: "Nabil statement" });
    const c = await api("admin", "POST", "/gl/opening/confirm");
    expect(c.status, JSON.stringify(c.body)).toBeLessThan(300);
    for (const d of ["2026-12-16", "2026-12-17", "2026-12-18", YDAY]) {
      const p = await api("acct", "POST", `/gl/days/${d}/post`, { note: "test" });
      expect(p.status, `${d}: ${JSON.stringify(p.body)}`).toBe(201);
    }
    const r = await api("admin", "POST", `/purchase-bills/${id}/correct`, { ...bill({ billNumber: "POST-1", billDate: YDAY, addsToStock: true }), lines: [{ inventoryItemId: rice, quantity: 9, amount: 1080 }], reason: "9 kg" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const review = (await api("acct", "GET", `/gl/days/${TODAY}`)).body;
    const late = review.late.find((l: any) => l.sourceType === "purchase_bill" && l.sourceId === id);
    expect(late?.action).toBe("repost");
    expect(late.draft.lines.find((l: any) => l.accountCode === "2100").credit).toBe(1080);
  });
});

describe("Add missing items", () => {
  let parent = 0;
  it("the paper total must match; the items go on the same bill number as a linked row; the reason is required", async () => {
    parent = await saved("admin", bill({ billNumber: "ADD-1" }));
    expect((await api("admin", "POST", `/purchase-bills/${parent}/additions`, { lines: [{ inventoryItemId: milk, quantity: 1, amount: 100 }], paperTotal: 1300 })).body.error).toBe(ADD_REASON_WORDS);
    const bad = await api("admin", "POST", `/purchase-bills/${parent}/additions`, { lines: [{ inventoryItemId: milk, quantity: 1, amount: 100 }], reason: "page 2", paperTotal: 1350 });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toMatch(/comes to Rs 1300\.00 .*paper total typed is Rs 1350\.00/);
    const milkBefore = (await item(milk)).stock;
    const ok = await api("admin", "POST", `/purchase-bills/${parent}/additions`, { lines: [{ inventoryItemId: milk, quantity: 1, amount: 100 }], reason: "page 2", paperTotal: 1300 });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.day).toBe(TODAY);
    expect((await item(milk)).stock).toBe(milkBefore + 1);
    const g = (await api("admin", "GET", `/purchase-bills/${parent}`)).body;
    expect(g.additions.map((a: any) => [a.id, a.total])).toEqual([[ok.body.billId, 100]]);
    expect(g.enteredTotal).toBe(1300);
    expect(g.history[0]).toMatchObject({ kind: "addition", reason: "page 2", paperTotal: 1300, madeBy: "admin" });
    const child = (await api("admin", "GET", `/purchase-bills/${ok.body.billId}`)).body;
    expect(child.parentBill).toMatchObject({ id: parent });
    expect((await api("admin", "POST", `/purchase-bills/${ok.body.billId}/additions`, { lines: [{ inventoryItemId: milk, quantity: 1, amount: 100 }], reason: "x", paperTotal: 1400 })).status).toBe(400);
  });
  it("the duplicate guard still stops a second bill with the same supplier and number", async () => {
    const r = await api("admin", "POST", "/purchase-bills", bill({ billNumber: "ADD-1" }));
    expect(r.status).toBe(409);
  });
  it("the bill is not voided while an addition is active", async () => {
    const r = await api("acct", "POST", `/purchase-bills/${parent}/void`, { reason: "wrong" });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/Void that addition first/);
  });
  it("adding to stock by someone without approval becomes a request; its approval adds the items to the bill", async () => {
    const p = await saved("admin", bill({ billNumber: "ADD-2" }));
    const r = await api("clerk", "POST", `/purchase-bills/${p}/additions`, { lines: [{ inventoryItemId: milk, quantity: 3, amount: 300 }], reason: "page 2", paperTotal: 1500 });
    expect(r.status, JSON.stringify(r.body)).toBe(202);
    expect(await n("purchase_bills", `parent_bill_id = ${p}`)).toBe(0);
    const bad = await api("clerk", "PATCH", `/purchase-bills/requests/${r.body.request.id}`, { ...r.body.request.body, lines: [{ inventoryItemId: milk, quantity: 3, amount: 350 }] });
    expect(bad.status).toBe(400); // the paper total no longer matches
    const a = await api("acct", "POST", `/purchase-bills/requests/${r.body.request.id}/approve`, {});
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect((await q(`SELECT parent_bill_id, bill_number, total::float8 AS total FROM purchase_bills WHERE id = ${a.body.bill.id}`))[0]).toEqual({ parent_bill_id: p, bill_number: "ADD-2", total: 300 });
    expect(await n("purchase_bill_corrections", `bill_id = ${p} AND kind = 'addition'`)).toBe(1);
  });
});

describe("cash vouchers", () => {
  it("corrected in place (the voucher's own reason kept apart from the correction's) and items added under a new CV number", async () => {
    const id = await saved("admin", cv());
    const r = await api("admin", "POST", `/purchase-bills/${id}/correct`, { ...cv(), lines: [{ inventoryItemId: rice, quantity: 3, amount: 330 }], correctionReason: "3 kg bought" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((await q(`SELECT total::float8 AS total, cv_reason FROM purchase_bills WHERE id = ${id}`))[0]).toEqual({ total: 330, cv_reason: "market" });
    const a = await api("admin", "POST", `/purchase-bills/${id}/additions`, { lines: [{ inventoryItemId: milk, quantity: 1, amount: 90 }], reason: "forgot the milk", paperTotal: 420 });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    const [child] = await q(`SELECT kind, parent_bill_id, pj_number FROM purchase_bills WHERE id = ${a.body.billId}`);
    expect(child).toMatchObject({ kind: "cash_voucher", parent_bill_id: id });
    expect(child.pj_number).not.toBe((await q(`SELECT pj_number FROM purchase_bills WHERE id = ${id}`))[0].pj_number);
  });
});

describe("fixing a bill waiting for approval", () => {
  let reqId = 0;
  it("the sender and an approver of its department fix it; anyone else is refused", async () => {
    const s = await api("chef", "POST", "/purchase-bills/requests", bill({ billNumber: "REQ-1" }));
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    reqId = s.body.id;
    const mine = await api("chef", "PATCH", `/purchase-bills/requests/${reqId}`, bill({ billNumber: "REQ-1", lines: [{ inventoryItemId: rice, quantity: 4, amount: 480 }] }));
    expect(mine.status, JSON.stringify(mine.body)).toBe(200);
    expect(mine.body.total).toBe(480);
    expect((await api("acct", "PATCH", `/purchase-bills/requests/${reqId}`, bill({ billNumber: "REQ-1B", lines: [{ inventoryItemId: rice, quantity: 4, amount: 500 }] }))).status).toBe(200);
    expect((await q(`SELECT bill_number, total::float8 AS total FROM purchase_bill_requests WHERE id = ${reqId}`))[0]).toEqual({ bill_number: "REQ-1B", total: 500 });
    for (const who of ["staff", "barista", "clerk"]) expect((await api(who, "PATCH", `/purchase-bills/requests/${reqId}`, bill({ billNumber: "REQ-1C" }))).status, who).toBe(403);
    expect(await n("audit_log", `action = 'purchase bill request fixed'`)).toBe(2);
  });
  it("once decided it is not fixed here", async () => {
    expect((await api("acct", "POST", `/purchase-bills/requests/${reqId}/approve`, {})).status).toBe(200);
    expect((await api("chef", "PATCH", `/purchase-bills/requests/${reqId}`, bill({ billNumber: "REQ-1B" }))).status).toBe(409);
  });
});

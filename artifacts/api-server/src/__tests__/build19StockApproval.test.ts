// Build 19 (owner's brief 2026-12-22; migration 072): a purchase that adds to stock needs approval unless the person has the
// "Approve purchase-bill requests" action; anyone else's bill or cash voucher, on any route, becomes a request. A bill dated
// before today must say whether it adds to stock or is only recorded (stock was already counted); a recorded-only bill posts
// the accounts as before but moves no stock, no cost, no last purchase and no Stock Log row, and neither do its void and its
// debit notes. PGlite + the real routes.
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
import { stockChoiceOf, STOCK_CHOICE_WORDS, RECORD_ONLY_TODAY_WORDS } from "../lib/purchaseRules";

const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
const MIGS = ["007_supplier_payments.sql", ...readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f) && f >= "013").sort(), "072_purchase_adds_to_stock.sql"]; // 072 twice: idempotent
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
let rice = 0, milk = 0, eggs = 0, sup = 0;
const TODAY = "2026-12-20", OLD = "2026-12-12";
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
const n = async (t: string, where = "true") => (await q(`SELECT count(*)::int AS n FROM ${t} WHERE ${where}`))[0].n as number;
const item = async (id: number) => (await q(`SELECT current_stock, cost_per_unit, last_purchase_price, last_purchase_date FROM inventory_items WHERE id = ${id}`))[0];
const logs = (id: number) => n("inventory_logs", `inventory_item_id = ${id}`);
async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
async function lineOf(refType: string, id: number): Promise<string> {
  for (let i = 0; i < 60; i++) {
    const [r] = await q(`SELECT what FROM activity_log WHERE ref_type = '${refType}' AND ref_id = '${id}' ORDER BY id DESC LIMIT 1`);
    if (r) return r.what;
    await new Promise(res => setTimeout(res, 50));
  }
  throw new Error(`no activity line for ${refType} ${id}`);
}
let billNo = 0;
const bill = (o: any = {}) => ({ supplierId: sup, pan: "600000019", billNumber: `B19-${++billNo}`, billDate: TODAY, terms: "credit", creditDays: 0,
  lines: [{ inventoryItemId: rice, quantity: 10, amount: 1200 }], ...o });
const cv = (o: any = {}) => ({ kind: "cash_voucher", billDate: TODAY, from: "vegetable market", reason: "market", lines: [{ inventoryItemId: rice, quantity: 2, amount: 240 }], ...o });

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${TODAY}T06:00:00Z`));
  ctx = await freshDb();
  for (const f of MIGS) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const [username, role] of [["admin", "admin"], ["acct", "accountant"], ["chef", "head_chef"], ["staff", "staff"]]) {
    const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
    tokens[username] = signToken({ id: u.id, username, role, tokenVersion: 0 });
  }
  [{ id: rice }] = await ctx.db.insert(inventoryItemsTable).values({ name: "K Rice", unit: "kg", department: "kitchen", currentStock: "5", costPerUnit: "120" }).returning();
  [{ id: milk }] = await ctx.db.insert(inventoryItemsTable).values({ name: "D Milk", unit: "L", department: "drink", currentStock: "8", costPerUnit: "100" }).returning();
  [{ id: eggs }] = await ctx.db.insert(inventoryItemsTable).values({ name: "K Eggs", unit: "pcs", department: "kitchen", currentStock: "0", costPerUnit: "15", packName: "tray", packSize: "30" } as any).returning();
  [{ id: sup }] = await ctx.db.insert(suppliersTable).values({ name: "Valley Traders", pan: "600000019", createdBy: "x" }).returning();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  // a custom role that enters purchase bills and cash vouchers but has no "Approve purchase-bill requests"
  const b = await api("admin", "POST", "/auth/bundles", { name: "Purchase clerk", grants: { purchases: ["view", "add", "cash_voucher_add"], suppliers: ["view"], stock_kitchen: ["view"], stock_drinks: ["view"] } });
  expect(b.status, JSON.stringify(b.body)).toBe(200);
  const r = await api("admin", "POST", "/auth/roles", { name: "Purchase clerk" });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  const put = await api("admin", "PUT", `/auth/roles/${r.body.key}/bundles`, { bundleIds: [b.body.id], confirmWarnings: true });
  expect(put.status, JSON.stringify(put.body)).toBe(200);
  const [u] = await ctx.db.insert(usersTable).values({ username: "clerk", passwordHash: "x", role: r.body.key }).returning();
  tokens.clerk = signToken({ id: u.id, username: "clerk", role: r.body.key, tokenVersion: 0 });
}, 240000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("the stock choice (no database)", () => {
  it("dated before today: one of the two is required; dated today: always adds to stock, record-only refused", () => {
    expect(stockChoiceOf({}, OLD, TODAY)).toEqual({ error: STOCK_CHOICE_WORDS });
    expect(stockChoiceOf({ addsToStock: true }, OLD, TODAY)).toEqual({ addsToStock: true });
    expect(stockChoiceOf({ addsToStock: false }, OLD, TODAY)).toEqual({ addsToStock: false });
    expect(stockChoiceOf({}, TODAY, TODAY)).toEqual({ addsToStock: true });
    expect(stockChoiceOf({ addsToStock: true }, TODAY, TODAY)).toEqual({ addsToStock: true });
    expect(stockChoiceOf({ addsToStock: false }, TODAY, TODAY)).toEqual({ error: RECORD_ONLY_TODAY_WORDS });
    expect(stockChoiceOf({ addsToStock: "no" }, OLD, TODAY)).toHaveProperty("error");
  });
  it("the migration's column: NOT NULL, default true, every existing row true", async () => {
    expect(await q(`SELECT data_type, is_nullable, column_default FROM information_schema.columns WHERE table_name = 'purchase_bills' AND column_name = 'adds_to_stock'`))
      .toEqual([{ data_type: "boolean", is_nullable: "NO", column_default: "true" }]);
  });
});

describe("rule 1: adding to stock needs the approve action", () => {
  it("a role without it posting a bill gets a request, not stock; it sees its own request; the approver's approval adds the stock", async () => {
    const before = await item(rice), logsBefore = await logs(rice);
    const r = await api("clerk", "POST", "/purchase-bills", bill({ billNumber: "CLERK-1" }));
    expect(r.status, JSON.stringify(r.body)).toBe(202);
    expect(r.body).toMatchObject({ sentForApproval: true, request: { status: "pending", submittedBy: "clerk", department: "kitchen", addsToStock: true } });
    expect(await n("purchase_bills", "bill_number = 'CLERK-1'")).toBe(0);
    expect(await item(rice)).toEqual(before);
    expect(await logs(rice)).toBe(logsBefore);
    expect((await api("clerk", "GET", "/purchase-bills/requests?status=all")).body.map((x: any) => x.billNumber)).toEqual(["CLERK-1"]);
    const a = await api("acct", "POST", `/purchase-bills/requests/${r.body.request.id}/approve`, {});
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect(Number((await item(rice)).current_stock)).toBe(Number(before.current_stock) + 10);
    expect(await logs(rice)).toBe(logsBefore + 1);
  });
  it("the same for a cash voucher on its own route", async () => {
    const before = Number((await item(rice)).current_stock);
    const r = await api("clerk", "POST", "/cash-vouchers", cv());
    expect(r.status, JSON.stringify(r.body)).toBe(202);
    expect(r.body.request).toMatchObject({ kind: "cash_voucher", status: "pending", addsToStock: true });
    expect(await n("purchase_bills", "kind = 'cash_voucher'")).toBe(0);
    expect(Number((await item(rice)).current_stock)).toBe(before);
    expect((await api("acct", "POST", `/purchase-bills/requests/${r.body.request.id}/approve`, {})).status).toBe(200);
    expect(Number((await item(rice)).current_stock)).toBe(before + 2);
  });
  it("a bill of both departments from a role without the approve action is one request (mixed-dept-bills: department both)", async () => {
    const r = await api("clerk", "POST", "/purchase-bills", bill({ lines: [{ inventoryItemId: rice, quantity: 1, amount: 120 }, { inventoryItemId: milk, quantity: 1, amount: 100 }] }));
    expect(r.status, JSON.stringify(r.body)).toBe(202);
    expect(r.body.request).toMatchObject({ department: "both", total: 220 });
    expect((await api("clerk", "POST", `/purchase-bills/requests/${r.body.request.id}/cancel`, { reason: "test" })).status).toBe(200);
  });
  it("the approver (the accountant, the admin) posting adds stock at once", async () => {
    for (const who of ["acct", "admin"]) {
      const before = Number((await item(rice)).current_stock);
      const r = await api(who, "POST", "/purchase-bills", bill());
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body.addsToStock).toBe(true);
      expect(Number((await item(rice)).current_stock)).toBe(before + 10);
    }
  });
  it("staff still cannot post a bill at all (no permission was widened)", async () => {
    expect((await api("staff", "POST", "/purchase-bills", bill())).status).toBe(403);
    expect((await api("staff", "POST", "/cash-vouchers", cv())).status).toBe(403);
    expect((await api("staff", "GET", "/purchase-bills/requests")).status).toBe(403);
  });
});

describe("rule 3: the choice for an old bill", () => {
  it("a backdated bill without a choice is refused with a plain message; today's date with adds_to_stock false is refused", async () => {
    const a = await api("acct", "POST", "/purchase-bills", bill({ billDate: OLD }));
    expect(a.status).toBe(400);
    expect(a.body.error).toBe(STOCK_CHOICE_WORDS);
    const b = await api("acct", "POST", "/purchase-bills", bill({ addsToStock: false }));
    expect(b.status).toBe(400);
    expect(b.body.error).toBe(RECORD_ONLY_TODAY_WORDS);
    expect((await api("acct", "POST", "/cash-vouchers", cv({ billDate: OLD }))).body.error).toMatch(/This purchase is dated before today/);
    expect((await api("acct", "POST", "/cash-vouchers", cv({ addsToStock: false }))).status).toBe(400);
    expect((await api("chef", "POST", "/purchase-bills/requests", bill({ billDate: OLD }))).body.error).toBe(STOCK_CHOICE_WORDS);
  });
  it("backdated and added to stock: as before", async () => {
    const before = Number((await item(rice)).current_stock);
    const r = await api("acct", "POST", "/purchase-bills", bill({ billDate: OLD, addsToStock: true }));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(Number((await item(rice)).current_stock)).toBe(before + 10);
  });
});

describe("rule 4: only record an old bill", () => {
  let billId = 0, lineId = 0;
  it("changes no stock, no cost, no last purchase and writes no Stock Log row; posts the payable, expense and VAT; needs no approval", async () => {
    const before = await item(rice), logsBefore = await logs(rice);
    const sBefore = (await api("acct", "GET", "/suppliers")).body.find((s: any) => s.id === sup).balance;
    // the clerk has no approve action: an old bill only recorded is saved at once; 10x the cost: the unusual-price check is skipped
    const r = await api("clerk", "POST", "/purchase-bills", bill({ billDate: OLD, addsToStock: false, billNumber: "OLD-1", billType: "vat",
      lines: [{ inventoryItemId: rice, quantity: 2, amount: 2400, vatAmount: 312 }] }));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    billId = r.body.id; lineId = r.body.items[0].id;
    expect(r.body).toMatchObject({ addsToStock: false, total: 2712, vatAmount: 312, balance: 2712 });
    expect(await item(rice)).toEqual(before);
    expect(await logs(rice)).toBe(logsBefore);
    const [line] = await q(`SELECT stock_before, stock_after, cost_before, cost_after, set_last_purchase FROM purchase_bill_items WHERE id = ${lineId}`);
    expect(line).toMatchObject({ set_last_purchase: false });
    expect(Number(line.stock_after)).toBe(Number(line.stock_before));
    expect(Number(line.cost_after)).toBe(Number(before.cost_per_unit));
    // the accounts: the expense record, the supplier's balance, the purchase register's bill with its VAT, the price history line
    expect(await n("expenses", `purchase_bill_id = ${billId} AND status = 'active'`)).toBe(1);
    expect((await api("acct", "GET", "/suppliers")).body.find((s: any) => s.id === sup).balance).toBe(sBefore + 2712);
    const ph = (await api("acct", "GET", `/price-history?inventoryItemId=${rice}`)).body.find((h: any) => h.billId === billId);
    expect(ph).toMatchObject({ addsToStock: false, quantity: 2 });
    expect(await lineOf("purchase_bill", billId)).toMatch(/old bill recorded only, stock not changed/);
  });
  it("the pack check stays for a recorded-only line", async () => {
    const r = await api("acct", "POST", "/purchase-bills", bill({ billDate: OLD, addsToStock: false, lines: [{ inventoryItemId: eggs, quantity: 50, packQty: 2, amount: 900 }] }));
    expect(r.status).toBe(400);
  });
  it("a debit note against it reduces no stock, and its void puts none back", async () => {
    const before = await item(rice), logsBefore = await logs(rice);
    const d = await api("acct", "POST", "/debit-notes", { billId, noteDate: TODAY, reason: "Returned to supplier", lines: [{ billItemId: lineId, quantity: 1 }] });
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    expect(await item(rice)).toEqual(before);
    expect(await logs(rice)).toBe(logsBefore);
    expect((await api("admin", "POST", `/debit-notes/${d.body.id}/void`, { reason: "test" })).status).toBe(200);
    expect(await item(rice)).toEqual(before);
    expect(await logs(rice)).toBe(logsBefore);
  });
  it("voiding it reverses no stock and no cost", async () => {
    const before = await item(rice), logsBefore = await logs(rice);
    const v = await api("admin", "POST", `/purchase-bills/${billId}/void`, { reason: "entered twice" });
    expect(v.status, JSON.stringify(v.body)).toBe(200);
    expect(await item(rice)).toEqual(before);
    expect(await logs(rice)).toBe(logsBefore);
    expect(await n("expenses", `purchase_bill_id = ${billId} AND status = 'active'`)).toBe(0);
  });
  it("a recorded-only cash voucher: no stock", async () => {
    const before = await item(rice);
    const r = await api("acct", "POST", "/cash-vouchers", cv({ billDate: OLD, addsToStock: false, lines: [{ inventoryItemId: rice, quantity: 3, amount: 330 }] }));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(await item(rice)).toEqual(before);
    expect((await q(`SELECT adds_to_stock FROM purchase_bills WHERE id = ${r.body.id}`))[0].adds_to_stock).toBe(false);
  });
  it("a request keeps the flag through approval (the head chef sends an old bill only to record)", async () => {
    const before = await item(rice), logsBefore = await logs(rice);
    const r = await api("chef", "POST", "/purchase-bills/requests", bill({ billDate: OLD, addsToStock: false, billNumber: "CHEF-OLD" }));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.addsToStock).toBe(false);
    const a = await api("acct", "POST", `/purchase-bills/requests/${r.body.id}/approve`, {});
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect((await q(`SELECT adds_to_stock FROM purchase_bills WHERE id = ${a.body.bill.id}`))[0].adds_to_stock).toBe(false);
    expect(await item(rice)).toEqual(before);
    expect(await logs(rice)).toBe(logsBefore);
  });
  it("a request sent before the choice existed (no flag) adds to stock when approved", async () => {
    const r = await api("chef", "POST", "/purchase-bills/requests", bill({ billNumber: "CHEF-TODAY" }));
    expect(r.status).toBe(201);
    await q(`UPDATE purchase_bill_requests SET bill_date = '${OLD}', body = jsonb_set(body - 'addsToStock', '{billDate}', '"${OLD}"') WHERE id = ${r.body.id}`);
    const before = Number((await item(rice)).current_stock);
    expect((await api("acct", "POST", `/purchase-bills/requests/${r.body.id}/approve`, {})).status).toBe(200);
    expect(Number((await item(rice)).current_stock)).toBe(before + 10);
  });
});

describe("rule 6: the admin's list of old bills recorded without stock", () => {
  it("the admin sees them (supplier, date, total, who entered); no one else", async () => {
    const r = await api("admin", "GET", "/purchase-bills/recorded-only");
    expect(r.status).toBe(200);
    expect(r.body.map((b: any) => [b.supplierName, b.billDate, b.createdBy])).toEqual(expect.arrayContaining([["Valley Traders", OLD, "clerk"], ["Valley Traders", OLD, "acct"]]));
    expect(r.body.find((b: any) => b.billNumber === "OLD-1")).toMatchObject({ total: 2712, status: "void" });
    for (const who of ["acct", "clerk", "chef"]) expect((await api(who, "GET", "/purchase-bills/recorded-only")).status).toBe(403);
  });
});

// Answer 8 (owner, 2026-12-22; migration 074's recorded_only_account): the ledger debits 5150 for an old bill recorded only, by
// the choice in force on the day the bill was ENTERED; a bill that adds to stock still debits 1400/1410.
describe("answer 8: where a recorded-only bill posts", () => {
  const DAY = "2026-12-18"; // after the ledger start, before today
  const pjLines = async (pj: string) => {
    const r = await api("admin", "GET", `/gl/days/${DAY}`);
    expect(r.status, JSON.stringify(r.body).slice(0, 300)).toBe(200);
    const e = r.body.entries.find((x: any) => x.sourceType === "purchase_bill" && x.sourceRef === pj);
    return e.lines.map((l: any) => [l.accountCode, l.debit, l.credit]);
  };
  it("5150 by default; the stock bill of the same day 1400; a change applies to bills entered from its day only", async () => {
    const old = await api("acct", "POST", "/purchase-bills", bill({ billDate: DAY, addsToStock: false, billNumber: "A8-1" }));
    expect(old.status, JSON.stringify(old.body)).toBe(201);
    const stock = await api("acct", "POST", "/purchase-bills", bill({ billDate: DAY, addsToStock: true, billNumber: "A8-2" }));
    expect(stock.status, JSON.stringify(stock.body)).toBe(201);
    expect(await pjLines(old.body.pjNumber)).toEqual([["5150", 1200, 0], ["2100", 0, 1200]]);
    expect(await pjLines(stock.body.pjNumber)).toEqual([["1400", 1200, 0], ["2100", 0, 1200]]);
    // entered yesterday: keeps the choice of yesterday when the admin changes it today
    await q(`UPDATE purchase_bills SET created_at = '2026-12-19T06:00:00Z' WHERE id = ${old.body.id}`);
    const ch = await api("admin", "PUT", "/accounting-choices", { recordedOnlyAccount: "inventory", note: "test" });
    expect(ch.status, JSON.stringify(ch.body)).toBe(200);
    expect(ch.body.history[0].value).toBe("Inventory (1400 kitchen / 1410 drinks), as before");
    const later = await api("acct", "POST", "/purchase-bills", bill({ billDate: DAY, addsToStock: false, billNumber: "A8-3" }));
    expect(await pjLines(later.body.pjNumber)).toEqual([["1400", 1200, 0], ["2100", 0, 1200]]);
    expect(await pjLines(old.body.pjNumber)).toEqual([["5150", 1200, 0], ["2100", 0, 1200]]);
    expect((await api("admin", "PUT", "/accounting-choices", { recordedOnlyAccount: "5150" })).status).toBe(200);
  });
});

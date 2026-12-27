// mixed-dept-bills (owner's brief 2026-12-27): one supplier bill (one bill number, one paper total) may hold kitchen and drinks
// ingredients when the person may enter both departments: bills, cash vouchers and Add missing items. A mixed request is stored
// with department "both" and is approved (or rejected) only by a login that approves both departments, or the admin. Stock,
// cost, price history, expenses and the ledger entry come out per line exactly as two separate bills would. Single-department
// bills answer as before. PGlite + the real routes.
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
import { purchaseBillEntry } from "../lib/postingRules";

const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
const MIGS = ["007_supplier_payments.sql", ...readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f) && f >= "013").sort()];
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
const ids: Record<string, number> = {};
let sup = 0;
const TODAY = "2026-12-20";
const MIXED_WORDS = /only a login that approves both kitchen and drinks purchase-bill requests \(or the admin\)/;
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
const item = async (id: number) => (await q(`SELECT current_stock::float AS stock, cost_per_unit::float AS cost, last_purchase_price::float AS last FROM inventory_items WHERE id = ${id}`))[0];
async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
let billNo = 0;
const line = (id: number, quantity: number, amount: number) => ({ inventoryItemId: id, quantity, amount });
const bill = (lines: any[], o: any = {}) => ({ supplierId: sup, pan: "600000027", billNumber: `MX-${++billNo}`, billDate: TODAY, terms: "credit", creditDays: 0, lines, ...o });
const cv = (lines: any[], o: any = {}) => ({ kind: "cash_voucher", billDate: TODAY, from: "vegetable market", reason: "market", paidFrom: "owner", lines, ...o });
async function role(name: string, grants: Record<string, string[]>) {
  const b = await api("admin", "POST", "/auth/bundles", { name, grants });
  expect(b.status, JSON.stringify(b.body)).toBe(200);
  const r = await api("admin", "POST", "/auth/roles", { name });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  expect((await api("admin", "PUT", `/auth/roles/${r.body.key}/bundles`, { bundleIds: [b.body.id], confirmWarnings: true })).status).toBe(200);
  return r.body.key as string;
}
// what a bill posted: its journal entry from the real posting rule, its expense rows, its price history
async function postedOf(billId: number) {
  const [b] = await q(`SELECT b.*, s.name AS supplier_name FROM purchase_bills b LEFT JOIN suppliers s ON s.id = b.supplier_id WHERE b.id = ${billId}`);
  const items = await q(`SELECT department, line_total::float AS t, inventory_item_id AS item FROM purchase_bill_items WHERE bill_id = ${billId} AND replaced_by IS NULL ORDER BY id`);
  const built = purchaseBillEntry({ billId, pjNumber: b.pj_number, billNumber: b.bill_number, day: String(b.bill_date).slice(0, 10), supplierId: b.supplier_id, supplierName: b.supplier_name ?? b.cv_from ?? "x", kind: b.kind,
    terms: b.terms, paidVia: b.paid_via, paidFromAccount: b.paid_from_account, total: Number(b.total), lines: items.map(i => ({ department: i.department, lineTotal: i.t })) } as any);
  const expenses = await q(`SELECT category, amount::float AS amount FROM expenses WHERE purchase_bill_id = ${billId} ORDER BY category`);
  const prices = await q(`SELECT inventory_item_id AS item, landed_unit_cost::float AS c, quantity::float AS qty FROM ingredient_price_history WHERE bill_id = ${billId} AND status = 'active' ORDER BY inventory_item_id`);
  return { total: Number(b.total), lines: built.entry?.lines ?? [], problems: built.problems, expenses, prices, items };
}
const byAccount = (lines: any[]) => { const m: Record<string, number> = {}; for (const l of lines) m[l.accountCode] = Math.round(((m[l.accountCode] ?? 0) + Number(l.debit) - Number(l.credit)) * 100) / 100; return m; };
const sumInto = (...ms: Record<string, number>[]) => { const o: Record<string, number> = {}; for (const m of ms) for (const [k, v] of Object.entries(m)) o[k] = Math.round(((o[k] ?? 0) + v) * 100) / 100; return o; };

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${TODAY}T06:00:00Z`));
  ctx = await freshDb();
  for (const f of MIGS) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  const user = async (username: string, r: string) => {
    const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role: r }).returning();
    tokens[username] = signToken({ id: u.id, username, role: r, tokenVersion: 0 });
  };
  for (const [u, r] of [["admin", "admin"], ["acct", "accountant"], ["chef", "head_chef"], ["barista", "head_barista"]]) await user(u, r);
  // matched pairs: "a" ingredients go on two separate bills, "b" ingredients on one mixed bill, from the same stock and cost
  for (const [k, name, unit, department, stock, cost] of [["riceA", "K Rice A", "kg", "kitchen", "5", "120"], ["riceB", "K Rice B", "kg", "kitchen", "5", "120"],
    ["milkA", "D Milk A", "L", "drink", "8", "100"], ["milkB", "D Milk B", "L", "drink", "8", "100"], ["flour", "K Flour", "kg", "kitchen", "0", "60"], ["tea", "D Tea", "kg", "drink", "0", "900"]]) {
    [{ id: ids[k] }] = await ctx.db.insert(inventoryItemsTable).values({ name, unit, department, currentStock: stock, costPerUnit: cost }).returning();
  }
  [{ id: sup }] = await ctx.db.insert(suppliersTable).values({ name: "Valley Traders", pan: "600000027", createdBy: "x" }).returning();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  // a login that sends bills for both departments (stock and ingredients, edit) but approves neither
  await user("both_sender", await role("Both departments buyer", { stock_kitchen: ["view", "add", "change"], ingredients_kitchen: ["view", "add", "change"], stock_drinks: ["view", "add", "change"], ingredients_drinks: ["view", "add", "change"] }));
  // a login that approves kitchen purchase-bill requests only, and one that approves both
  await user("k_approver", await role("Kitchen approver", { stock_kitchen: ["view", "purchase_approve"], stock_drinks: ["view"] }));
  await user("both_approver", await role("Both approver", { stock_kitchen: ["view", "purchase_approve"], stock_drinks: ["view", "purchase_approve"], purchases: ["view", "add", "cash_voucher_add"], suppliers: ["view"] }));
  // a clerk who enters bills and vouchers but approves neither department (Build 19: its bills become requests)
  await user("clerk", await role("Purchase clerk", { purchases: ["view", "add", "cash_voucher_add"], suppliers: ["view"], stock_kitchen: ["view"], stock_drinks: ["view"] }));
}, 240000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("a mixed bill entered directly", () => {
  it("stock, cost, price history, expenses and the ledger equal two separate bills; the total is the sum", async () => {
    const a1 = await api("admin", "POST", "/purchase-bills", bill([line(ids.riceA, 10, 1300)]));
    const a2 = await api("admin", "POST", "/purchase-bills", bill([line(ids.milkA, 6, 660)]));
    expect([a1.status, a2.status], JSON.stringify([a1.body, a2.body])).toEqual([201, 201]);
    const m = await api("admin", "POST", "/purchase-bills", bill([line(ids.riceB, 10, 1300), line(ids.milkB, 6, 660)]));
    expect(m.status, JSON.stringify(m.body)).toBe(201);
    expect(m.body.total).toBe(1960);
    expect(m.body.items.map((i: any) => i.department)).toEqual(["kitchen", "drink"]);
    // stock and cost per unit: each "b" ingredient ends exactly where its "a" twin did
    expect(await item(ids.riceB)).toEqual(await item(ids.riceA));
    expect(await item(ids.milkB)).toEqual(await item(ids.milkA));
    expect((await item(ids.riceB)).stock).toBe(15);
    const [p1, p2, pm] = [await postedOf(a1.body.id), await postedOf(a2.body.id), await postedOf(m.body.id)];
    expect(pm.problems).toEqual([]);
    // the ledger: Dr 1400 1300, Dr 1410 660, Cr 2100 1960, the same as the two bills added up
    expect(byAccount(pm.lines)).toEqual(sumInto(byAccount(p1.lines), byAccount(p2.lines)));
    expect(byAccount(pm.lines)).toEqual({ "1400": 1300, "1410": 660, "2100": -1960 });
    expect(pm.total).toBe(p1.total + p2.total);
    // expenses per line, in each line's own category
    expect(pm.expenses).toEqual([...p2.expenses, ...p1.expenses].sort((x, y) => x.category.localeCompare(y.category)));
    expect(pm.prices.map((p: any) => [p.c, p.qty])).toEqual([...p1.prices, ...p2.prices].map((p: any) => [p.c, p.qty]));
  });
  it("a login that approves both departments (the accountant, and a custom role) enters one mixed bill directly", async () => {
    for (const who of ["acct", "both_approver"]) {
      const r = await api(who, "POST", "/purchase-bills", bill([line(ids.flour, 2, 120), line(ids.tea, 1, 900)]));
      expect(r.status, `${who} ${JSON.stringify(r.body)}`).toBe(201);
      expect(r.body.sentForApproval).toBeUndefined();
    }
  });
  it("a mixed cash voucher by the admin is one voucher, posted per line", async () => {
    const before = [await item(ids.flour), await item(ids.tea)];
    const r = await api("admin", "POST", "/cash-vouchers", cv([line(ids.flour, 1, 60), line(ids.tea, 1, 900)]));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const [b] = await q(`SELECT id FROM purchase_bills WHERE kind = 'cash_voucher' ORDER BY id DESC LIMIT 1`);
    const p = await postedOf(b.id);
    expect(p.items.map((i: any) => i.department)).toEqual(["kitchen", "drink"]);
    expect(byAccount(p.lines)).toEqual({ "1400": 60, "1410": 900, "2380": -960 });
    expect((await item(ids.flour)).stock).toBe(before[0].stock + 1);
    expect((await item(ids.tea)).stock).toBe(before[1].stock + 1);
    // the monthly list names each line's department (the screen shows it on a mixed voucher)
    const list = await api("admin", "GET", "/cash-vouchers");
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    expect(list.body.vouchers.find((x: any) => x.items.length === 2).items.map((i: any) => i.department)).toEqual(["kitchen", "drinks"]);
  });
});

describe("a mixed request", () => {
  let reqId = 0;
  it("a login that sends for both departments sends one mixed bill: stored as department both, each line names its department", async () => {
    const r = await api("both_sender", "POST", "/purchase-bills/requests", bill([line(ids.flour, 3, 180), line(ids.tea, 2, 1800)]));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ department: "both", status: "pending", total: 1980 });
    expect(r.body.lines.map((l: any) => l.department)).toEqual(["kitchen", "drinks"]);
    reqId = r.body.id;
  });
  it("an approver of one department sees it but cannot approve or reject it, with a plain message", async () => {
    const list = await api("k_approver", "GET", "/purchase-bills/requests");
    expect(list.body.map((x: any) => x.id)).toContain(reqId);
    const a = await api("k_approver", "POST", `/purchase-bills/requests/${reqId}/approve`, {});
    expect(a.status).toBe(403);
    expect(a.body.error).toMatch(MIXED_WORDS);
    const j = await api("k_approver", "POST", `/purchase-bills/requests/${reqId}/reject`, { reason: "not mine" });
    expect(j.status).toBe(403);
    expect(j.body.error).toMatch(MIXED_WORDS);
    // nor fix it (it is not theirs and they do not approve both)
    expect((await api("k_approver", "PATCH", `/purchase-bills/requests/${reqId}`, bill([line(ids.flour, 3, 180)]))).status).toBe(403);
    expect((await q(`SELECT status FROM purchase_bill_requests WHERE id = ${reqId}`))[0].status).toBe("pending");
  });
  it("an approver of both departments approves it: one bill, stock added to both ingredients", async () => {
    const before = [await item(ids.flour), await item(ids.tea)];
    const a = await api("both_approver", "POST", `/purchase-bills/requests/${reqId}/approve`, {});
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect(a.body.bill.total).toBe(1980);
    expect((await item(ids.flour)).stock).toBe(before[0].stock + 3);
    expect((await item(ids.tea)).stock).toBe(before[1].stock + 2);
    const p = await postedOf(a.body.bill.id);
    expect(byAccount(p.lines)).toEqual({ "1400": 180, "1410": 1800, "2100": -1980 });
  });
  it("the admin approves a mixed request too; the sender may fix it while it waits", async () => {
    const r = await api("both_sender", "POST", "/purchase-bills/requests", bill([line(ids.flour, 1, 60), line(ids.tea, 1, 900)]));
    expect(r.body.department).toBe("both");
    const fix = await api("both_sender", "PATCH", `/purchase-bills/requests/${r.body.id}`, { ...bill([line(ids.flour, 2, 120), line(ids.tea, 1, 900)]), billNumber: r.body.billNumber });
    expect(fix.status, JSON.stringify(fix.body)).toBe(200);
    expect(fix.body).toMatchObject({ department: "both", total: 1020 });
    // fixed down to one department, it is an ordinary kitchen request again
    const one = await api("both_sender", "PATCH", `/purchase-bills/requests/${r.body.id}`, { ...bill([line(ids.flour, 2, 120)]), billNumber: r.body.billNumber });
    expect(one.body.department).toBe("kitchen");
    expect((await api("k_approver", "POST", `/purchase-bills/requests/${r.body.id}/approve`, {})).status).toBe(200);
    const r2 = await api("both_sender", "POST", "/purchase-bills/requests", bill([line(ids.flour, 1, 60), line(ids.tea, 1, 900)]));
    expect((await api("admin", "POST", `/purchase-bills/requests/${r2.body.id}/approve`, {})).status).toBe(200);
  });
  it("a clerk who approves neither department: a mixed bill and a mixed cash voucher each become one request", async () => {
    const b = await api("clerk", "POST", "/purchase-bills", bill([line(ids.flour, 1, 60), line(ids.tea, 1, 900)]));
    expect(b.status, JSON.stringify(b.body)).toBe(202);
    expect(b.body.request.department).toBe("both");
    const v = await api("clerk", "POST", "/cash-vouchers", cv([line(ids.flour, 1, 60), line(ids.tea, 1, 900)]));
    expect(v.status, JSON.stringify(v.body)).toBe(202);
    expect(v.body.request).toMatchObject({ department: "both", kind: "cash_voucher" });
    expect((await api("k_approver", "POST", `/purchase-bills/requests/${v.body.request.id}/approve`, {})).status).toBe(403);
    expect((await api("acct", "POST", `/purchase-bills/requests/${v.body.request.id}/approve`, {})).status).toBe(200);
  });
});

describe("single-department bills answer as before", () => {
  it("a head chef with a drinks line gets the existing 403; a kitchen bill is a kitchen request a kitchen approver approves", async () => {
    const x = await api("chef", "POST", "/purchase-bills/requests", bill([line(ids.flour, 1, 60), line(ids.tea, 1, 900)]));
    expect(x.status).toBe(403);
    expect(x.body.error).toBe("D Tea is not kitchen stock. Each department enters its own bills.");
    const k = await api("chef", "POST", "/purchase-bills/requests", bill([line(ids.flour, 1, 60)]));
    expect(k.status, JSON.stringify(k.body)).toBe(201);
    expect(k.body.department).toBe("kitchen");
    expect(k.body.lines[0].department).toBe("kitchen");
    expect((await api("k_approver", "POST", `/purchase-bills/requests/${k.body.id}/approve`, {})).status).toBe(200);
    const d = await api("barista", "POST", "/purchase-bills/requests", bill([line(ids.tea, 1, 900)]));
    expect(d.body.department).toBe("bar");
    const refused = await api("k_approver", "POST", `/purchase-bills/requests/${d.body.id}/approve`, {});
    expect(refused.status).toBe(403);
    expect(refused.body.error).toBe("Your role cannot approve drinks purchase-bill requests. Ask the admin.");
  });
});

describe("corrections and Add missing items on a mixed bill", () => {
  it("Add missing items with kitchen and drinks lines, matching the paper total", async () => {
    const m = await api("admin", "POST", "/purchase-bills", bill([line(ids.flour, 1, 60), line(ids.tea, 1, 900)]));
    expect(m.status).toBe(201);
    const before = [await item(ids.flour), await item(ids.tea)];
    const add = await api("admin", "POST", `/purchase-bills/${m.body.id}/additions`, { lines: [line(ids.flour, 1, 60), line(ids.tea, 1, 900)], paperTotal: 1920, reason: "second page of the bill" });
    expect(add.status, JSON.stringify(add.body)).toBe(201);
    expect((await item(ids.flour)).stock).toBe(before[0].stock + 1);
    expect((await item(ids.tea)).stock).toBe(before[1].stock + 1);
    expect(byAccount((await postedOf(add.body.billId)).lines)).toEqual({ "1400": 60, "1410": 900, "2100": -960 });
    // from a login that approves one department only, the mixed addition waits as one request
    const m2 = await api("admin", "POST", "/purchase-bills", bill([line(ids.flour, 1, 60)]));
    const w = await api("clerk", "POST", `/purchase-bills/${m2.body.id}/additions`, { lines: [line(ids.flour, 1, 60), line(ids.tea, 1, 900)], paperTotal: 1020, reason: "second page" });
    expect(w.status, JSON.stringify(w.body)).toBe(202);
    expect(w.body.request.department).toBe("both");
    expect((await api("both_approver", "POST", `/purchase-bills/requests/${w.body.request.id}/approve`, {})).status).toBe(200);
  });
  it("correcting a mixed bill moves each line's stock, and the corrected entry is per department", async () => {
    const m = await api("admin", "POST", "/purchase-bills", bill([line(ids.riceA, 2, 260), line(ids.milkA, 2, 220)]));
    expect(m.status).toBe(201);
    const before = [await item(ids.riceA), await item(ids.milkA)];
    const c = await api("admin", "POST", `/purchase-bills/${m.body.id}/correct`, { ...bill([line(ids.riceA, 3, 390), line(ids.milkA, 1, 110)]), billNumber: m.body.billNumber, correctionReason: "typed the wrong quantities" });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    expect((await item(ids.riceA)).stock).toBe(before[0].stock + 1);
    expect((await item(ids.milkA)).stock).toBe(before[1].stock - 1);
    expect(byAccount((await postedOf(m.body.id)).lines)).toEqual({ "1400": 390, "1410": 110, "2100": -500 });
  });
});

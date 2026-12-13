// Owner requests of 2026-12-13 on the real routes (PGlite, every migration): (1) the receipt the new "Receive payment" button
// opens, set against one invoice up to its balance; (2) Cancel bill from the Order log: the admin any open day, a supervisor
// today's paid bills only, nobody on a posted or locked day; "possible duplicate" on the order list; (3) Stock by date filtered
// by a menu item, with totals per ingredient; (4) confirmed opening balances reopened by the admin (reverse and repost), LHC
// and Sulimha, refused once the start day is locked or its month closed.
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
vi.mock("resend", () => ({ Resend: class { emails = { send: async () => ({ id: "test" }) }; } }));

import { usersTable, menuItemsTable, menuCategoriesTable, cafeTablesTable, loyaltyCustomersTable, inventoryItemsTable, recipesTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
let sign: () => void = () => {};
const setNow = (day: string, hh = "06:00") => { vi.setSystemTime(new Date(`${day}T${hh}:00Z`)); sign(); };
const ids: Record<string, number> = {};
async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
const ok = async (who: string, method: string, path: string, body?: unknown) => { const r = await api(who, method, path, body); expect(r.status, `${method} ${path}: ${JSON.stringify(r.body)}`).toBeLessThan(300); return r.body; };
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
async function paidSale(extra: Record<string, unknown>, items: { menuItemId: number; quantity: number }[], mode = "cash") {
  const o = await ok("staff", "POST", "/orders", { items, confirmDuplicate: true, ...extra });
  await ok("staff", "PATCH", `/orders/${o.id}/payment`, { paymentStatus: "paid", payments: [{ mode, amount: Number(o.totalAmount) }] });
  return o.id as number;
}
const orders = async () => (await ok("admin", "GET", "/orders?from=2026-12-16")) as any[];

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  ctx = await freshDb();
  const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
  for (const f of readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f)).sort()) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  const users: [string, number][] = [];
  for (const role of ["admin", "accountant", "supervisor", "staff"]) { const [u] = await ctx.db.insert(usersTable).values({ username: role, passwordHash: "x", role }).returning(); users.push([role, u.id]); }
  sign = () => { for (const [role, id] of users) tokens[role] = signToken({ id, username: role, role, tokenVersion: 0 }); };
  setNow("2026-12-16", "02:00");
  const [coffee] = await ctx.db.insert(menuCategoriesTable).values({ name: "Coffee", revenueKind: "beverage" }).returning();
  [{ id: ids.latte }] = await ctx.db.insert(menuItemsTable).values({ name: "Latte", price: "100", categoryId: coffee.id }).returning();
  [{ id: ids.cake }] = await ctx.db.insert(menuItemsTable).values({ name: "Cake", price: "150", categoryId: coffee.id }).returning();
  [{ id: ids.milk }] = await ctx.db.insert(inventoryItemsTable).values({ name: "D-Milk", currentStock: "10", unit: "l", department: "drink", costPerUnit: "100" }).returning();
  [{ id: ids.beans }] = await ctx.db.insert(inventoryItemsTable).values({ name: "D-Beans", currentStock: "2", unit: "kg", department: "drink", costPerUnit: "2000" }).returning();
  [{ id: ids.flour }] = await ctx.db.insert(inventoryItemsTable).values({ name: "K-Flour", currentStock: "5", unit: "kg", department: "kitchen", costPerUnit: "80" }).returning();
  await ctx.db.insert(recipesTable).values([{ menuItemId: ids.latte, inventoryItemId: ids.milk, quantityRequired: "0.2" }, { menuItemId: ids.latte, inventoryItemId: ids.beans, quantityRequired: "0.02" },
    { menuItemId: ids.cake, inventoryItemId: ids.flour, quantityRequired: "0.1" }]);
  [{ id: ids.t1 }] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 1, name: "Table 1", token: "tok1" }).returning();
  [{ id: ids.t2 }] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 2, name: "Table 2", token: "tok2" }).returning();
  [{ id: ids.ram }] = await ctx.db.insert(loyaltyCustomersTable).values({ name: "Ram", phone: "9800000001" }).returning();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  await ok("admin", "POST", "/gl/opening/lines", { accountCode: "1100", debit: 5000, memo: "Float" });
  await ok("admin", "POST", "/gl/opening/confirm");
  await ok("supervisor", "POST", "/cash/open", { date: "2026-12-16", openingBalance: 5000 });
}, 300000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("1. Receive payment on an open invoice: the existing receipt, set against that invoice up to its balance", () => {
  it("a credit bill of 200; more than its balance is refused; its balance clears it", async () => {
    setNow("2026-12-16", "03:00");
    ids.credit = await paidSale({ tableId: ids.t2, loyaltyCustomerId: ids.ram }, [{ menuItemId: ids.latte, quantity: 2 }], "credit");
    const inv = (await ok("accountant", "GET", `/receivables/customers/${ids.ram}`)).invoices.find((i: any) => i.orderId === ids.credit);
    expect(inv.outstanding).toBe(200);
    const over = await api("accountant", "POST", "/receipts", { customerId: ids.ram, mode: "cash", amount: 250, allocations: [{ orderId: ids.credit, amount: 250 }] });
    expect(over.status).toBe(400);
    await ok("accountant", "POST", "/receipts", { customerId: ids.ram, mode: "cash", amount: 200, allocations: [{ orderId: ids.credit, amount: 200 }] });
    expect((await ok("accountant", "GET", `/receivables/customers/${ids.ram}`)).invoices.find((i: any) => i.orderId === ids.credit).outstanding).toBe(0);
  });
});

describe("2. Order log: possible duplicates and Cancel bill", () => {
  it("the same items on the same table within 10 minutes are flagged both ways; 25 minutes later is not", async () => {
    setNow("2026-12-16", "04:00"); ids.x = await paidSale({ tableId: ids.t1 }, [{ menuItemId: ids.latte, quantity: 1 }]);
    setNow("2026-12-16", "04:05"); ids.y = await paidSale({ tableId: ids.t1 }, [{ menuItemId: ids.latte, quantity: 1 }]);
    setNow("2026-12-16", "04:30"); ids.z = await paidSale({ tableId: ids.t1 }, [{ menuItemId: ids.latte, quantity: 1 }]);
    setNow("2026-12-16", "04:31"); ids.w = await paidSale({ tableId: ids.t1 }, [{ menuItemId: ids.latte, quantity: 2 }]); // other quantity
    const os = await orders(), f = (id: number) => os.find(o => o.id === id);
    expect([f(ids.x).possibleDuplicateOf, f(ids.y).possibleDuplicateOf, f(ids.z).possibleDuplicateOf, f(ids.w).possibleDuplicateOf]).toEqual([ids.y, ids.x, null, null]);
    expect([f(ids.x).dayClosed, f(ids.x).billToday]).toEqual([false, true]);
  });
  it("a supervisor cancels today's paid bill (reason, refund from the drawer); stock comes back; an open order stays the admin's", async () => {
    const before = Number((await q(`SELECT current_stock FROM inventory_items WHERE id = ${ids.milk}`))[0].current_stock);
    expect((await api("supervisor", "PATCH", `/orders/${ids.y}/cancel`, {})).body.needsReason).toBe(true);
    await ok("supervisor", "PATCH", `/orders/${ids.y}/cancel`, { reason: "Duplicate entered by mistake", refundFrom: "drawer" });
    expect(Number((await q(`SELECT current_stock FROM inventory_items WHERE id = ${ids.milk}`))[0].current_stock)).toBeCloseTo(before + 0.2, 4);
    expect((await q(`SELECT count(*)::int AS n FROM audit_log WHERE detail LIKE '%Duplicate entered by mistake%'`))[0].n).toBeGreaterThan(0);
    const open = await ok("staff", "POST", "/orders", { tableId: ids.t2, items: [{ menuItemId: ids.cake, quantity: 1 }] });
    expect((await api("supervisor", "PATCH", `/orders/${open.id}/cancel`, {})).status).toBe(403);
    expect((await api("staff", "PATCH", `/orders/${ids.z}/cancel`, { reason: "x", refundFrom: "drawer" })).status).toBe(403);
    expect((await orders()).find(o => o.id === ids.x).possibleDuplicateOf).toBeNull(); // its twin is cancelled
    await ok("staff", "PATCH", `/orders/${open.id}/payment`, { paymentStatus: "paid", payments: [{ mode: "cash", amount: 150 }] });
    ids.cakeSale = open.id;
  });
  it("the next day: a supervisor is refused yesterday's bill; once the day is posted the Order log offers no Cancel bill", async () => {
    setNow("2026-12-17", "04:00");
    await ok("supervisor", "POST", "/cash/open", { date: "2026-12-17", openingBalance: 5000 });
    expect((await api("supervisor", "PATCH", `/orders/${ids.z}/cancel`, { reason: "late", refundFrom: "drawer" })).body.error).toMatch(/only bills of today's business day/);
    expect((await orders()).find(o => o.id === ids.z).billToday).toBe(false);
    expect((await orders()).find(o => o.id === ids.z).dayClosed).toBe(false);
    await ctx.client.query(`INSERT INTO posting_days (book, day, status, entries, posted_by) VALUES ('lhc', '2026-12-16', 'posted', 1, 'test')`);
    expect((await orders()).find(o => o.id === ids.z).dayClosed).toBe(true); // the button is gone (the screen follows dayClosed)
  });
});

describe("3. Stock by date: one menu item", () => {
  it("only the movements its sales caused, with totals per ingredient; together with the department and ingredient filters", async () => {
    const d = await ok("staff", "GET", `/inventory/stock-log?from=2026-12-16&to=2026-12-17&menuItemId=${ids.latte}`);
    // lattes sold: credit 2, x 1, y 1 (cancelled: put back), z 1, w 2 = 7 out, 1 back
    expect(d.rows.every((r: any) => ["Sale", "Sale reversed"].includes(r.typeLabel) && r.orderId)).toBe(true);
    const by = Object.fromEntries(d.byIngredient.map((r: any) => [r.ingredientName, [r.out, r.back, Math.round(r.net * 1000) / 1000, r.orders]]));
    expect(by).toEqual({ "D-Beans": [0.14, 0.02, 0.12, 5], "D-Milk": [1.4, 0.2, 1.2, 5] });
    expect((await ok("staff", "GET", `/inventory/stock-log?from=2026-12-16&menuItemId=${ids.latte}&department=kitchen`)).byIngredient).toEqual([]);
    expect((await ok("staff", "GET", `/inventory/stock-log?from=2026-12-16&menuItemId=${ids.latte}&itemId=${ids.milk}`)).byIngredient.map((r: any) => r.ingredientName)).toEqual(["D-Milk"]);
    expect((await ok("staff", "GET", `/inventory/stock-log?from=2026-12-16&menuItemId=${ids.cake}`)).byIngredient.map((r: any) => [r.ingredientName, r.out])).toEqual([["K-Flour", 0.1]]);
    expect((await api("staff", "GET", "/inventory/stock-log?from=2026-12-16&menuItemId=abc")).status).toBe(400);
    expect((await ok("staff", "GET", "/inventory/stock-log?from=2026-12-16")).byIngredient).toBeNull(); // unchanged without the filter
  });
});

describe("4. Opening balances: the admin reopens confirmed ones to correct them (reverse and repost)", () => {
  const tb1100 = async () => Number((await q(`SELECT COALESCE(SUM(l.debit - l.credit), 0) AS n FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.book = 'lhc' AND l.account_code = '1100' AND e.entry_date = '2026-12-16' AND e.voucher_type IN ('OPEN','JV')`))[0].n);
  it("LHC: only the admin, with a reason; the entry is reversed on the start date; edited as a draft; confirmed again as revision 2", async () => {
    expect((await api("admin", "PATCH", "/gl/opening/lines/1", { accountCode: "1100", debit: 6000 })).body.error).toMatch(/confirmed and posted/);
    expect((await api("accountant", "POST", "/gl/opening/reopen", { reason: "x" })).status).toBe(403);
    expect((await api("admin", "POST", "/gl/opening/reopen", {})).body.error).toMatch(/Say why/);
    const r = await ok("admin", "POST", "/gl/opening/reopen", { reason: "the float was 6,000" });
    expect([r.status, r.reversalNo.startsWith("JV-"), r.startDate]).toEqual(["draft", true, "2026-12-16"]);
    expect(await tb1100()).toBe(0);
    const line = r.lines.find((l: any) => l.accountCode === "1100");
    await ok("admin", "PATCH", `/gl/opening/lines/${line.id}`, { accountCode: "1100", debit: 6000, memo: "Float" });
    await ok("admin", "POST", "/gl/opening/confirm");
    expect(await tb1100()).toBe(6000);
    expect(await q(`SELECT revision, kind FROM journal_entries WHERE book = 'lhc' AND source_type = 'opening' AND kind = 'opening' ORDER BY id`)).toEqual([{ revision: 1, kind: "opening" }, { revision: 2, kind: "opening" }]);
    expect((await q(`SELECT action FROM opening_balance_log WHERE book = 'lhc' ORDER BY id`)).map(x => x.action)).toEqual(["added", "confirmed", "reopened", "changed", "confirmed"]);
    expect((await q(`SELECT detail FROM audit_log WHERE action = 'opening balances reopened'`)).map(x => JSON.parse(x.detail).reason)).toEqual(["the float was 6,000"]);
  });
  it("LHC: refused once the start day is locked (posted, 3 days passed); a bill of that locked day is not cancelled either", async () => {
    setNow("2026-12-20", "04:00");
    expect((await api("admin", "PATCH", `/orders/${ids.z}/cancel`, { reason: "late", refundFrom: "drawer" })).body.error).toMatch(/which is locked/);
    expect((await api("admin", "POST", "/gl/opening/reopen", { reason: "again" })).body.error).toMatch(/ledger start day \(2026-12-16.*\) is locked/);
  });
  it("Sulimha: reopened by the admin only; refused once the start's month is closed", async () => {
    setNow("2026-12-21", "04:00");
    await ok("admin", "PATCH", "/hotel/settings", { sulimhaBooksStart: "2026-12-22" });
    await ok("accountant", "POST", "/hotel/books/chart/approve", {});
    await ctx.client.query(`INSERT INTO posting_days (book, day, status, entries, posted_by) VALUES ('lhc', '2026-12-21', 'posted', 1, 'test')`); // confirm needs LHC's day before the start
    await ok("accountant", "POST", "/hotel/books/opening/lines", { accountCode: "S1100", debit: 3000, memo: "cash box" });
    await ok("accountant", "POST", "/hotel/books/opening/confirm", {});
    expect((await api("accountant", "POST", "/hotel/books/opening/reopen", { reason: "x" })).status).toBe(403);
    const r = await ok("admin", "POST", "/hotel/books/opening/reopen", { reason: "cash box was 3,500" });
    expect([r.status, r.reversalNo.startsWith("S-")]).toEqual(["draft", true]);
    await ok("accountant", "POST", "/hotel/books/opening/lines", { accountCode: "S1100", debit: 500, memo: "cash box, the rest" });
    await ok("accountant", "POST", "/hotel/books/opening/confirm", {});
    expect(Number((await q(`SELECT SUM(l.debit - l.credit) AS n FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.book = 'sulimha' AND l.account_code = 'S1100'`))[0].n)).toBe(3500);
    expect((await q(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'sulimha opening reopened'`))[0].n).toBe(1);
    await ctx.client.query(`INSERT INTO period_closes (book, bs_year, bs_month, from_day, to_day, status, closed_by) VALUES ('sulimha', 2083, 9, '2026-12-16', '2027-01-14', 'closed', 'test')`);
    expect((await api("admin", "POST", "/hotel/books/opening/reopen", { reason: "again" })).body.error).toMatch(/month of the ledger start .* is closed/);
  });
});

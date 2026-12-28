// Inventory (migration 042; owner's approval and answers, 2026-12-04): every writer types its Stock Log rows; the backfill of
// old rows; a sale split into sale and recipe component; the Stock Log by Nepal day (opening, movements, closing, carry forward,
// two dates, chain breaks); the filters and the Excel; the summary (unexplained 0 where the chain holds); blind counts with the
// tolerance, the typing-error guard, red until reviewed, the admin's decisions, Rs for the admin and accountant only; the weekly
// list and the repeated shortage. PGlite + the real routes.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import ExcelJS from "exceljs";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});

import { usersTable, inventoryItemsTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";
import { takeForSale, splitUse } from "../lib/stockMoves";
import { defaultTolerance, holdReason } from "../lib/stockLedger";

const MIG = readFileSync(fileURLToPath(new URL("../../../../db/migrations/042_stock_counts.sql", import.meta.url)), "utf8");
const SRC = fileURLToPath(new URL("..", import.meta.url));
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
const item: Record<string, number> = {};
const q = async (s: string, p: any[] = []) => ((await ctx.client.query(s, p)) as any).rows as any[];
async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  const type = r.headers.get("content-type") ?? "";
  return { status: r.status, body: type.includes("json") ? await r.json() : Buffer.from(await r.arrayBuffer()) as any };
}
// a Stock Log row at a given moment (UTC); the chain is the caller's
const logRow = (itemId: number, at: string, change: number, before: number, after: number, type: string, extra: Record<string, unknown> = {}) =>
  q(`INSERT INTO inventory_logs (inventory_item_id, change_amount, stock_before, stock_after, reason, movement_type, created_at, changed_by, order_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [itemId, change, before, after, extra.reason ?? type, type, at, extra.by ?? "kitchen1", extra.orderId ?? null]);
const stockOf = async (id: number) => Number((await q(`SELECT current_stock FROM inventory_items WHERE id = ${id}`))[0].current_stock);

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-10T06:00:00Z"));
  ctx = await freshDb();
  await ctx.client.exec(MIG); await ctx.client.exec(MIG); // idempotent, and adds the CHECK
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const [username, role] of [["admin", "admin"], ["acct", "accountant"], ["sup", "supervisor"], ["staff", "staff"], ["chef", "head_chef"]]) {
    const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
    tokens[username] = signToken({ id: u.id, username, role, tokenVersion: 0 });
  }
  for (const [k, name, unit, dept, cat, cost, stock] of [["milk", "Milk", "ml", "drink", "Dairy", "0.2", "5000"], ["beans", "Coffee beans", "grams", "drink", "Coffee", "2.5", "3000"],
    ["croissant", "Croissant", "pieces", "kitchen", "Bakery", "60", "40"], ["saffron", "Saffron", "grams", "kitchen", "Spices", "300", "100"], ["eggs", "Eggs", "pieces", "kitchen", "Dairy", "15", "0"]] as const) {
    const [r] = await ctx.db.insert(inventoryItemsTable).values({ name, unit, department: dept, category: cat, costPerUnit: cost, currentStock: stock }).returning();
    item[k] = r.id;
  }
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("every Stock Log writer sets the movement type", () => {
  it("no insert into inventory_logs in the code leaves movement_type unset (a new writer without it fails here)", () => {
    const files: string[] = [];
    const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) { if (f !== "__tests__") walk(p); } else if (/\.ts$/.test(f)) files.push(p); } };
    walk(SRC);
    const writers: string[] = [], missing: string[] = [];
    for (const f of files) {
      const s = readFileSync(f, "utf8");
      for (const m of s.matchAll(/insert\(inventoryLogsTable\)\s*\.values\(/g)) {
        let i = m.index! + m[0].length, depth = 1;
        while (depth && i < s.length) { if (s[i] === "(") depth++; else if (s[i] === ")") depth--; i++; }
        const call = s.slice(m.index!, i), where = `${f.slice(SRC.length)}:${s.slice(0, m.index!).split("\n").length}`;
        writers.push(where);
        if (!/movementType/.test(call)) missing.push(where);
      }
      for (const m of s.matchAll(/INSERT INTO inventory_logs\s*\(([^)]*)\)/g)) { writers.push(`${f.slice(SRC.length)} (SQL)`); if (!/movement_type/.test(m[1])) missing.push(`${f.slice(SRC.length)} (SQL)`); }
    }
    expect(writers.length).toBeGreaterThanOrEqual(17); // 19 until fix-cancel-twice: the two cancels now use moveStockForSold
    expect(missing).toEqual([]);
  });
  it("the database refuses a type outside the list and defaults to 'other'", async () => {
    await expect(q(`INSERT INTO inventory_logs (inventory_item_id, change_amount, stock_before, stock_after, reason, movement_type) VALUES (${item.eggs}, 1, 0, 1, 'x', 'gift')`)).rejects.toThrow();
    const [r] = await q(`INSERT INTO inventory_logs (inventory_item_id, change_amount, stock_before, stock_after, reason) VALUES (${item.eggs}, 0, 0, 0, 'x') RETURNING movement_type`);
    expect(r.movement_type).toBe("other");
    await q(`DELETE FROM inventory_logs WHERE inventory_item_id = ${item.eggs}`);
  });
});

describe("the backfill of old rows (reason texts as in the production copy)", () => {
  it("each reason lands on its type; a sale through a prepared item is a recipe component", async () => {
    const { recipesTable, menuItemsTable } = await import("@workspace/db");
    const [mi] = await ctx.db.insert(menuItemsTable).values({ name: "Latte", price: "250", category: "Coffee" } as any).returning();
    await ctx.db.insert(recipesTable).values({ menuItemId: mi.id, inventoryItemId: item.milk, quantityRequired: "200" } as any);
    const rows: [string, Record<string, unknown>][] = [
      ["Initial stock", {}], ["Order #407", { order_id: 407, menu_item_id: mi.id, inv: item.milk }], ["QR Order #35 (Table 1)", { order_id: 35, menu_item_id: mi.id, inv: item.beans }],
      ["Table order #6", { order_id: 6 }], ["Order #35 cancelled — stock restored", { order_id: 35 }], ["Order #48 · KOT 2 cancelled — stock restored", { order_id: 48 }],
      ["Latte (not made): stock restored", { order_id: 9 }], ["Order #5 — prep waste", { order_id: 5 }], ["Waste: spilled", {}], ["Waste entry deleted — stock restored (Milk: x)", {}],
      ["Purchase PJ-2083/84-00001: 1000 ml for Rs. 200.00 from Sample Dairy (bill 12)", {}], ["Purchase PJ-2083/84-00001 voided: wrong bill", {}], ["Purchase voided (expense #4): typo", {}],
      ["Returned to Sample Dairy: DN-2083/84-00001 on bill 12", {}], ["Return DN-2083/84-00001 voided: mistake", {}], ["Stock edited directly by admin", { kind: "adjustment" }],
      ["Restock", { by: "Rojal" }], ["test order 70", { by: "admin" }], ["something odd", { order_id: 77 }],
    ];
    await ctx.client.exec(`ALTER TABLE inventory_logs DROP CONSTRAINT inventory_logs_movement_type_check; ALTER TABLE inventory_logs ALTER COLUMN movement_type DROP NOT NULL`);
    const ids: number[] = [];
    for (const [reason, o] of rows) ids.push((await q(`INSERT INTO inventory_logs (inventory_item_id, change_amount, stock_before, stock_after, reason, order_id, menu_item_id, changed_by, kind, movement_type)
      VALUES ($1, 0, 0, 0, $2, $3, $4, $5, $6, NULL) RETURNING id`, [o.inv ?? item.eggs, reason, o.order_id ?? null, o.menu_item_id ?? null, o.by ?? null, o.kind ?? null]))[0].id);
    await ctx.client.exec(MIG);
    const got = await q(`SELECT movement_type FROM inventory_logs WHERE id = ANY($1) ORDER BY id`, [ids]);
    expect(got.map(r => r.movement_type)).toEqual(["opening", "sale", "recipe_component", "sale", "sale_reversal", "sale_reversal", "sale_reversal", "waste", "waste", "waste",
      "purchase", "purchase_return", "purchase_return", "purchase_return", "purchase_return", "adjustment", "adjustment", "adjustment", "other"]);
    expect((await q(`SELECT is_nullable, column_default FROM information_schema.columns WHERE table_name = 'inventory_logs' AND column_name = 'movement_type'`))[0]).toEqual({ is_nullable: "NO", column_default: "'other'::text" });
    await q(`DELETE FROM inventory_logs WHERE id = ANY($1)`, [ids]);
  });
});

describe("a sale through a prepared item", () => {
  it("the direct part is 'sale', the part through a component is 'recipe_component', in order, and the chain holds", async () => {
    expect(splitUse({ quantityRequired: 30, componentQuantity: 10 }, 60)).toEqual({ direct: 40, component: 20 });
    expect(splitUse({ quantityRequired: 30 }, 60)).toEqual({ direct: 60, component: 0 });
    const before = await stockOf(item.milk);
    await takeForSale(ctx.db, item.milk, 150, 50, { reason: "Order #900", orderId: 900, menuItemId: null });
    const rows = await q(`SELECT movement_type, change_amount::float AS c, stock_before::float AS b, stock_after::float AS a FROM inventory_logs WHERE order_id = 900 ORDER BY id`);
    expect(rows).toEqual([{ movement_type: "sale", c: -150, b: before, a: before - 150 }, { movement_type: "recipe_component", c: -50, b: before - 150, a: before - 200 }]);
    expect(await stockOf(item.milk)).toBe(before - 200);
    await q(`DELETE FROM inventory_logs WHERE order_id = 900`); await q(`UPDATE inventory_items SET current_stock = ${before} WHERE id = ${item.milk}`);
  });
});

describe("the Stock Log by Nepal day", () => {
  // Croissant, opening 40: Dec 1 (Nepal) a purchase and a sale; Dec 2 nothing; Dec 3 a waste and a sale
  beforeAll(async () => {
    await logRow(item.croissant, "2026-11-30T19:00:00Z", 40, 0, 40, "opening");                     // Dec 1, 00:45 Nepal
    await logRow(item.croissant, "2026-12-01T04:00:00Z", 20, 40, 60, "purchase");
    await logRow(item.croissant, "2026-12-01T06:00:00Z", -5, 60, 55, "sale", { orderId: 501, by: "staff1" });
    await logRow(item.croissant, "2026-12-03T05:00:00Z", -2, 55, 53, "waste");
    await logRow(item.croissant, "2026-12-03T08:00:00Z", -3, 53, 50, "sale", { orderId: 502, by: "staff2" });
    await q(`UPDATE inventory_items SET current_stock = 50 WHERE id = ${item.croissant}`);
  });
  it("one date: opening, the day's movements, closing (the 18:30 UTC row is the next Nepal day)", async () => {
    const r = (await api("staff", "GET", `/inventory/stock-log?from=2026-12-01&itemId=${item.croissant}`)).body;
    expect(r.rows.map((x: any) => [x.movementType, x.changeAmount])).toEqual([["opening", 40], ["purchase", 20], ["sale", -5]]);
    expect(r.item).toMatchObject({ opening: 0, closing: 55, unexplained: 0 });
  });
  it("a day with no movement carries the last closing forward", async () => {
    const r = (await api("staff", "GET", `/inventory/stock-log?from=2026-12-02&itemId=${item.croissant}`)).body;
    expect(r.rows).toEqual([]);
    expect(r.item).toMatchObject({ opening: 55, closing: 55, movements: 0, unexplained: 0 });
  });
  it("two dates: opening on the first, closing on the second, totals by type", async () => {
    const r = (await api("staff", "GET", `/inventory/stock-log?from=2026-12-02&to=2026-12-03&itemId=${item.croissant}`)).body;
    expect(r.item).toMatchObject({ opening: 55, closing: 50, waste: -2, sales: -3, purchases: 0, unexplained: 0 });
    const all = (await api("staff", "GET", `/inventory/summary?from=2026-12-01&to=2026-12-05`)).body.rows.find((x: any) => x.inventoryItemId === item.croissant);
    expect(all).toMatchObject({ opening: 0, purchases: 20, sales: -8, waste: -2, adjustments: 40, closing: 50, computed: 50, unexplained: 0, chainBreaks: [] });
  });
  it("a chain break is flagged on the row, and the summary shows what it leaves unexplained", async () => {
    await logRow(item.croissant, "2026-12-04T05:00:00Z", -4, 47, 43, "sale", { orderId: 503 }); // before 47, but the last after was 50
    const r = (await api("staff", "GET", `/inventory/stock-log?from=2026-12-04&itemId=${item.croissant}`)).body;
    expect(r.rows[0].chainBreak).toMatch(/stock before 47 is not the previous row's stock after 50/);
    expect(r.chainBreaks).toBe(1);
    const s = (await api("staff", "GET", `/inventory/summary?from=2026-12-03&to=2026-12-04&itemId=${item.croissant}`)).body.rows[0];
    expect(s).toMatchObject({ opening: 55, closing: 43, computed: 46, unexplained: -3 });
    expect(s.chainBreaks).toHaveLength(1);
  });
});

describe("filters and the Excel", () => {
  it("department, category, type, staff member, order number, manual only", async () => {
    const f = async (qs: string) => (await api("staff", "GET", `/inventory/stock-log?from=2026-12-01&to=2026-12-04&${qs}`)).body.rows.map((x: any) => x.changeAmount);
    expect(await f("department=kitchen&types=sale")).toEqual([-5, -3, -4]);
    expect(await f("category=Bakery&types=purchase,waste")).toEqual([20, -2]);
    expect(await f("user=staff2")).toEqual([-3]);
    expect(await f("orderId=%23501")).toEqual([-5]);
    expect(await f("manual=1")).toEqual([]);
  });
  // 2026-12-08: Stock by date sent department=bar while ingredients are stored "drink", so Bar always showed nothing
  it("the drink department (as stored) lists its rows; an unknown department is refused, not silently empty", async () => {
    await logRow(item.milk, "2026-12-02T05:00:00Z", -200, 5000, 4800, "sale", { by: "staff1" });
    const f = async (qs: string) => api("staff", "GET", `/inventory/stock-log?from=2026-12-01&to=2026-12-04&${qs}`);
    expect((await f("department=drink")).body.rows.map((x: any) => [x.ingredientName, x.changeAmount])).toEqual([["Milk", -200]]);
    expect((await api("staff", "GET", `/inventory/summary?from=2026-12-01&to=2026-12-04&department=drink`)).body.rows.map((x: any) => x.name)).toEqual(["Coffee beans", "Milk"]);
    const bar = await f("department=bar");
    expect(bar.status).toBe(400);
    expect(bar.body.error).toMatch(/Kitchen or Drink/);
    await q(`DELETE FROM inventory_logs WHERE inventory_item_id = ${item.milk} AND change_amount = -200`);
  });
  it("the staff member matches whatever the case; an order number that is not a number is refused", async () => {
    const f = async (qs: string) => api("staff", "GET", `/inventory/stock-log?from=2026-12-01&to=2026-12-04&${qs}`);
    expect((await f("user=%20STAFF2%20")).body.rows.map((x: any) => x.changeAmount)).toEqual([-3]);
    const bad = await f("orderId=abc");
    expect(bad.status).toBe(400);
    expect(bad.body.error).toMatch(/order number/);
  });
  it("a range with more rows than the page shows says so (truncated), instead of cutting the list silently", async () => {
    const { stockLog } = await import("../lib/stockLedger");
    const cut = await stockLog(ctx.db, { from: "2026-12-01", to: "2026-12-04" }, { limit: 2 });
    expect(cut.rows).toHaveLength(2);
    expect(cut.truncated).toBe(true);
    expect((await stockLog(ctx.db, { from: "2026-12-01", to: "2026-12-04" })).truncated).toBe(false);
  });
  it("the Excel holds exactly the filtered rows", async () => {
    const r = await api("staff", "GET", `/inventory/stock-log/export?from=2026-12-01&to=2026-12-04&department=kitchen&types=sale`);
    expect(r.status).toBe(200);
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(r.body);
    const ws = wb.worksheets[0];
    const data: any[] = []; ws.eachRow((row, i) => { if (i > 4) data.push([row.getCell(5).value, row.getCell(6).value]); });
    expect(data).toEqual([["Sale", -5], ["Sale", -3], ["Sale", -4]]);
    expect(String(ws.getCell("A2").value)).toMatch(/department = kitchen, types = sale/);
    expect((await api("staff", "GET", `/inventory/stock-log?from=2026-12-05&to=2026-12-01`)).body.error).toMatch(/second date is before/);
  });
});

describe("stock counts", () => {
  // these ingredients have a stock history, so their counts are ordinary counts (a first count with none is an opening)
  beforeAll(async () => {
    for (const k of ["beans", "milk", "saffron"]) { const s = await stockOf(item[k]); await logRow(item[k], "2026-12-01T04:00:00Z", s, 0, s, "opening"); }
  });
  it("the tolerance: 15 for grams and ml, 0.015 for kg and litres, 0 for pieces and the rest, the admin's own when set", async () => {
    expect([defaultTolerance("grams"), defaultTolerance("ml"), defaultTolerance("pieces"), defaultTolerance("bags")]).toEqual([15, 15, 0, 0]);
    expect([defaultTolerance("kg"), defaultTolerance("Kg."), defaultTolerance("litre"), defaultTolerance("L"), defaultTolerance("ltr"), defaultTolerance("g"), defaultTolerance("dozen")]).toEqual([0.015, 0.015, 0.015, 0.015, 0.015, 15, 0]);
    expect((await api("staff", "PATCH", `/inventory/${item.beans}/count-settings`, { countTolerance: 50 })).status).toBe(403);
    expect((await api("admin", "PATCH", `/inventory/${item.beans}/count-settings`, { countTolerance: 50 })).body).toMatchObject({ countTolerance: 50, tolerance: 50 });
    expect((await api("admin", "PATCH", `/inventory/${item.beans}/count-settings`, { countTolerance: "" })).body).toMatchObject({ countTolerance: null, tolerance: 15 });
    expect((await q(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'stock count settings'`))[0].n).toBe(2);
  });
  it("within the tolerance: applied, a 'count' row (posts to 5150 as an adjustment), not red; staff see no Rs", async () => {
    await q(`UPDATE inventory_items SET current_stock = 3000 WHERE id = ${item.beans}`);
    const r = await api("staff", "POST", `/inventory/${item.beans}/count`, { counted: 2990 });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ counted: 2990, systemStock: 3000, difference: -10, tolerance: 15, outside: false, status: "applied", message: "Saved." });
    expect(r.body.value).toBeUndefined();
    expect(await stockOf(item.beans)).toBe(2990);
    const [l] = await q(`SELECT movement_type, kind, unit_cost::float AS uc, change_amount::float AS c, count_id FROM inventory_logs WHERE count_id = ${r.body.id}`);
    expect(l).toEqual({ movement_type: "count", kind: "adjustment", uc: 2.5, c: -10, count_id: r.body.id });
    expect((await api("staff", "GET", "/inventory/count-status")).body.red).toEqual([]);
  });
  it("outside the tolerance but under the guard: applied and red until the admin reviews it with a reason (audited); the admin sees Rs", async () => {
    const r = await api("acct", "POST", `/inventory/${item.beans}/count`, { counted: 2900 });
    expect(r.body).toMatchObject({ difference: -90, outside: true, status: "applied", value: 225 });
    expect(await stockOf(item.beans)).toBe(2900);
    const st = (await api("staff", "GET", "/inventory/count-status")).body;
    expect(st.red).toEqual([expect.objectContaining({ id: r.body.id, name: "Coffee beans", difference: -90 })]);
    expect(st.red[0].value).toBeUndefined();
    expect((await api("admin", "GET", "/inventory/count-status")).body.red[0].value).toBe(225);
    expect((await api("sup", "POST", `/inventory/counts/${r.body.id}/review`, { reason: "x" })).status).toBe(403);
    expect((await api("admin", "POST", `/inventory/counts/${r.body.id}/review`, {})).status).toBe(400);
    expect((await api("admin", "POST", `/inventory/counts/${r.body.id}/review`, { reason: "Grinder spill, checked with the barista" })).status).toBe(200);
    expect((await api("staff", "GET", "/inventory/count-status")).body.red).toEqual([]);
    expect(await stockOf(item.beans)).toBe(2900); // a review never changes stock
    expect((await q(`SELECT detail FROM audit_log WHERE action = 'stock count reviewed'`))[0].detail).toMatch(/Grinder spill/);
  });
  it("the guard: over 50% of the system amount waits for the admin, stock unchanged; approval applies the difference to today's stock", async () => {
    const r = await api("staff", "POST", `/inventory/${item.milk}/count`, { counted: 500 }); // system 5000
    expect(r.body).toMatchObject({ status: "pending", holdReason: "the difference is more than 50% of the system amount", difference: -4500 });
    expect(r.body.message).toMatch(/Waiting for the admin/);
    expect(await stockOf(item.milk)).toBe(5000);
    expect((await api("staff", "GET", "/inventory/count-status")).body.pending).toHaveLength(1);
    await takeForSale(ctx.db, item.milk, 200, 0, { reason: "Order #950", orderId: 950, menuItemId: null }); // a sale meanwhile
    expect((await api("chef", "POST", `/inventory/counts/${r.body.id}/approve`, { reason: "y" })).status).toBe(403);
    const a = await api("admin", "POST", `/inventory/counts/${r.body.id}/approve`, { reason: "Checked the fridge: right" });
    expect(a.body).toMatchObject({ status: "approved", decidedBy: "admin" });
    expect(await stockOf(item.milk)).toBe(300); // 4800 now − 4500
    expect((await api("admin", "POST", `/inventory/counts/${r.body.id}/approve`, { reason: "again" })).status).toBe(409);
  });
  it("the guard: a difference worth over Rs 5,000 waits too; the admin may reject it (stock unchanged)", async () => {
    expect(holdReason(100, -20, 6000)).toBe("the difference is worth more than Rs 5,000");
    expect(holdReason(100, -60, 100)).toBe("the difference is more than 50% of the system amount");
    expect(holdReason(0, 5, 10)).toBe("the system shows none");
    expect(holdReason(100, -10, 100)).toBeNull();
    const r = await api("staff", "POST", `/inventory/${item.saffron}/count`, { counted: 80 }); // −20 g × Rs 300 = Rs 6,000
    expect(r.body).toMatchObject({ status: "pending", holdReason: "the difference is worth more than Rs 5,000" });
    expect((await api("admin", "POST", `/inventory/counts/${r.body.id}/reject`, { reason: "Typed 80 for 100" })).body).toMatchObject({ status: "rejected" });
    expect(await stockOf(item.saffron)).toBe(100);
    expect((await q(`SELECT action FROM audit_log WHERE action LIKE 'stock count%' ORDER BY id`)).map(x => x.action)).toEqual(expect.arrayContaining(["stock count applied", "stock count held for the admin", "stock count approved", "stock count rejected", "stock count reviewed"]));
  });
  it("a count is refused without a valid amount; anyone without Inventory edit cannot count", async () => {
    expect((await api("staff", "POST", `/inventory/${item.croissant}/count`, {})).status).toBe(400);
    expect((await api("staff", "POST", `/inventory/${item.croissant}/count`, { counted: -1 })).status).toBe(400);
    expect((await api("acct", "POST", `/inventory/${item.croissant}/count`, { counted: 50 })).status).toBe(201); // the accountant has Inventory edit by default
  });
});

describe("the weekly list and the repeated shortage", () => {
  it("weekly: due with no count in the last 7 days", async () => {
    await api("admin", "PATCH", `/inventory/${item.croissant}/count-settings`, { countWeekly: true });
    await api("admin", "PATCH", `/inventory/${item.eggs}/count-settings`, { countWeekly: true });
    const due = (await api("staff", "GET", "/inventory/count-status")).body.weeklyDue.map((x: any) => x.name);
    expect(due).toEqual(["Eggs"]); // the croissant was counted today
    vi.setSystemTime(new Date("2026-12-18T06:00:00Z"));
    const { signToken } = await import("../lib/auth");
    for (const [username, role] of [["staff", "staff"], ["admin", "admin"]]) { const [u] = await q(`SELECT id FROM users WHERE username = '${username}'`); tokens[username] = signToken({ id: u.id, username, role, tokenVersion: 0 }); }
    expect((await api("staff", "GET", "/inventory/count-status")).body.weeklyDue.map((x: any) => x.name)).toEqual(["Croissant", "Eggs"]);
  });
  it("short beyond tolerance in three counts running is flagged; an over-count breaks the run", async () => {
    await q(`UPDATE inventory_items SET current_stock = 40 WHERE id = ${item.croissant}`);
    for (const counted of [39, 38, 37]) { await api("staff", "POST", `/inventory/${item.croissant}/count`, { counted }); await q(`UPDATE inventory_items SET current_stock = ${counted + 0} WHERE id = ${item.croissant}`); }
    // the counts were 39 (−1), 38 (−1), 37 (−1): pieces, tolerance 0
    expect((await api("staff", "GET", "/inventory/count-status")).body.repeatedShortage).toEqual([expect.objectContaining({ name: "Croissant", last3: [-1, -1, -1] })]);
    await api("staff", "POST", `/inventory/${item.croissant}/count`, { counted: 38 }); // +1
    expect((await api("staff", "GET", "/inventory/count-status")).body.repeatedShortage).toEqual([]);
  });
});

describe("count fixes (2026-12-06)", () => {
  it("a newer count rejects a count still waiting for the same ingredient (audited); the stale difference can no longer be approved", async () => {
    const s0 = await stockOf(item.milk);
    const held = await api("staff", "POST", `/inventory/${item.milk}/count`, { counted: Math.round(s0 / 10) }); // over 50%: held
    expect(held.body.status).toBe("pending");
    const fresh = await api("staff", "POST", `/inventory/${item.milk}/count`, { counted: s0 - 5 });
    expect(fresh.body).toMatchObject({ status: "applied", replaced: [held.body.id] });
    expect((await q(`SELECT status, decision_reason, decided_by FROM stock_counts WHERE id = ${held.body.id}`))[0]).toEqual({ status: "rejected", decision_reason: "replaced by a newer count", decided_by: "staff" });
    expect((await api("admin", "POST", `/inventory/counts/${held.body.id}/approve`, { reason: "late" })).status).toBe(409);
    expect(await stockOf(item.milk)).toBe(s0 - 5);
    expect((await q(`SELECT detail FROM audit_log WHERE action = 'stock count replaced by a newer count' AND ref = 'stock_counts#${held.body.id}'`))).toHaveLength(1);
    expect((await api("staff", "GET", "/inventory/count-status")).body.pending.map((c: any) => c.id)).not.toContain(held.body.id);
  });
  it("kg and litre ingredients: 0.015 tolerance by default (the same 15 g)", async () => {
    const [flour] = await ctx.db.insert(inventoryItemsTable).values({ name: "Flour", unit: "kg", department: "kitchen", currentStock: "10", costPerUnit: "80" }).returning();
    await logRow(flour.id, "2026-12-01T04:00:00Z", 10, 0, 10, "opening");
    expect((await api("staff", "POST", `/inventory/${flour.id}/count`, { counted: 9.99 })).body).toMatchObject({ tolerance: 0.015, outside: false, status: "applied" });
    expect((await api("staff", "POST", `/inventory/${flour.id}/count`, { counted: 9.95 })).body).toMatchObject({ tolerance: 0.015, outside: true, status: "applied" });
  });
  it("a first count of an ingredient with no stock movement is its opening: applied at once, never held or red", async () => {
    const [card] = await ctx.db.insert(inventoryItemsTable).values({ name: "Cardamom", unit: "grams", department: "kitchen", currentStock: "0", costPerUnit: "40" }).returning();
    const r = await api("staff", "POST", `/inventory/${card.id}/count`, { counted: 250 }); // from 0: would be held (system none, and Rs 10,000)
    expect(r.body).toMatchObject({ status: "applied", outside: false, holdReason: null, difference: 250, message: "Saved as the opening stock (the first count of this ingredient)." });
    expect(await stockOf(card.id)).toBe(250);
    const [l] = await q(`SELECT movement_type, kind, change_amount::float AS c, stock_before::float AS b, stock_after::float AS a, reason FROM inventory_logs WHERE inventory_item_id = ${card.id}`);
    expect(l).toMatchObject({ movement_type: "opening", kind: "adjustment", c: 250, b: 0, a: 250, reason: "Opening stock (first count)" });
    expect((await api("admin", "GET", "/inventory/count-status")).body.red.map((c: any) => c.name)).not.toContain("Cardamom");
    const second = await api("staff", "POST", `/inventory/${card.id}/count`, { counted: 100 }); // now it has history: the guard applies
    expect(second.body.status).toBe("pending");
  });
});

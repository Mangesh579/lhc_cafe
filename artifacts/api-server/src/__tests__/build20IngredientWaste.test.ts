// Build 20 (owner's brief 2026-12-22; migration 073). A: an ingredient with history is never deleted (409 naming what uses it;
// production's foreign keys made it a 500) and can be hidden instead; a foreign key anywhere is a plain 409. B: "bought without a
// bill" needs no supplier. C: trimming waste when received: the bill keeps the billed quantity, stock gets the usable quantity at
// amount / usable, a "received" waste row records the trimming without moving stock or posting to 5100; void, debit notes,
// record-only bills and requests follow. PGlite + the real routes.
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

import { usersTable, inventoryItemsTable, suppliersTable, menuItemsTable, menuCategoriesTable, recipesTable, equipmentItemsTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";
import { wasteOf, parseWasteSetting } from "../lib/purchaseWaste";
import { usageWords, foreignKeyMessage } from "../lib/usage";

const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
const MIGS = ["007_supplier_payments.sql", ...readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f) && f >= "013").sort(), "073_ingredient_hide_waste.sql"]; // 073 twice: idempotent
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
let apple = 0, onion = 0, broccoli = 0, spare = 0, cheap = 0, sup = 0, latte = 0;
const TODAY = "2026-12-20", OLD = "2026-12-17";
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
const stock = async (id: number) => Number((await q(`SELECT current_stock FROM inventory_items WHERE id = ${id}`))[0].current_stock);
const cost = async (id: number) => Number((await q(`SELECT cost_per_unit FROM inventory_items WHERE id = ${id}`))[0].cost_per_unit);
async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
let billNo = 0;
const bill = (o: any = {}) => ({ supplierId: sup, pan: "600000019", billNumber: `B20-${++billNo}`, billDate: TODAY, terms: "credit", creditDays: 0, ...o });
const lineOfBill = async (billNumber: string) => (await q(`SELECT bi.* FROM purchase_bill_items bi JOIN purchase_bills b ON b.id = bi.bill_id WHERE b.bill_number = '${billNumber}'`))[0];

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${TODAY}T06:00:00Z`));
  ctx = await freshDb();
  for (const f of MIGS) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const [username, role] of [["admin", "admin"], ["acct", "accountant"], ["chef", "head_chef"], ["staff", "staff"], ["sup", "supervisor"]]) {
    const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
    tokens[username] = signToken({ id: u.id, username, role, tokenVersion: 0 });
  }
  [{ id: apple }] = await ctx.db.insert(inventoryItemsTable).values({ name: "K Apple", unit: "kg", department: "kitchen", currentStock: "0", costPerUnit: "150" }).returning();
  [{ id: onion }] = await ctx.db.insert(inventoryItemsTable).values({ name: "K Onion", unit: "g", department: "kitchen", currentStock: "0", wasteMode: "percent", wastePercent: "2" } as any).returning();
  [{ id: broccoli }] = await ctx.db.insert(inventoryItemsTable).values({ name: "K Broccoli", unit: "g", department: "kitchen", currentStock: "0", wasteMode: "per_piece", wastePerPiece: "10" } as any).returning();
  [{ id: spare }] = await ctx.db.insert(inventoryItemsTable).values({ name: "K Spare", unit: "kg", department: "kitchen", currentStock: "0" }).returning();
  [{ id: cheap }] = await ctx.db.insert(inventoryItemsTable).values({ name: "K Leek", unit: "g", department: "kitchen", currentStock: "0", costPerUnit: "0.2", wasteMode: "percent", wastePercent: "50" } as any).returning();
  [{ id: sup }] = await ctx.db.insert(suppliersTable).values({ name: "Valley Traders", pan: "600000019", createdBy: "x" }).returning();
  const [cat] = await ctx.db.insert(menuCategoriesTable).values({ name: "Food", revenueKind: "food" }).returning();
  [{ id: latte }] = await ctx.db.insert(menuItemsTable).values({ name: "Apple pie", price: "300", categoryId: cat.id }).returning();
  await ctx.db.insert(recipesTable).values({ menuItemId: latte, inventoryItemId: apple, quantityRequired: "0.2" });
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  await api("admin", "POST", "/gl/opening/lines", { accountCode: "1200", debit: 50000, memo: "Nabil statement" });
  await api("admin", "POST", "/gl/opening/confirm");
}, 240000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("the rules (no database)", () => {
  it("percent and per piece", () => {
    expect(wasteOf({ name: "Onion", unit: "g", wasteMode: "percent", wastePercent: "2" }, 5000, null, 1)).toEqual({ wasteQty: 100, usable: 4900, piecesCounted: null, words: "5000 g received, 100 g trimming waste (2%)" });
    expect(wasteOf({ name: "Broccoli", unit: "g", wasteMode: "per_piece", wastePerPiece: "10" }, 5000, 8, 1)).toEqual({ wasteQty: 80, usable: 4920, piecesCounted: 8, words: "5000 g received, 80 g trimming waste (8 x 10 g)" });
    expect(wasteOf({ name: "Broccoli", unit: "g", wasteMode: "per_piece", wastePerPiece: "10" }, 5000, null, 2)).toEqual({ error: "Line 2: Broccoli loses 10 g a piece when trimmed. Enter the pieces counted." });
    expect("error" in (wasteOf({ name: "Broccoli", unit: "g", wasteMode: "per_piece", wastePerPiece: "10" }, 50, 5, 1) as any)).toBe(true); // 50 g of waste on 50 g
    expect(wasteOf({ name: "Apple", unit: "kg" }, 3, 4, 1)).toEqual({ wasteQty: 0, usable: 3, piecesCounted: null, words: null });
    expect(parseWasteSetting({ wasteMode: "percent", wastePercent: 100 })).toHaveProperty("error");
    expect(parseWasteSetting({ wasteMode: "per_piece", wastePerPiece: "10" })).toEqual({ wasteMode: "per_piece", wastePercent: null, wastePerPiece: "10" });
    expect(parseWasteSetting({})).toBeUndefined();
  });
  it("the words of a refused delete", () => {
    expect(usageWords([{ n: 3, one: "recipe", many: "recipes" }, { n: 0, one: "x", many: "xs" }, { n: 14, one: "purchase", many: "purchases" }, { n: 2, one: "count", many: "counts" }])).toBe("3 recipes, 14 purchases and 2 counts");
    expect(foreignKeyMessage({ message: 'update or delete on table "inventory_items" violates foreign key constraint "f" on table "purchase_bill_items"' })).toMatch(/purchase bill items still use it/);
  });
});

describe("A: delete, hide and show again", () => {
  it("an ingredient with history answers 409 with what uses it, never a 500", async () => {
    expect((await api("acct", "POST", "/purchase-bills", bill({ lines: [{ inventoryItemId: apple, quantity: 2, amount: 300 }] }))).status).toBe(201);
    expect((await api("admin", "POST", `/inventory/${apple}/count`, { counted: 2 })).status).toBeLessThan(300);
    const r = await api("admin", "DELETE", `/inventory/${apple}`);
    expect(r.status, JSON.stringify(r.body)).toBe(409);
    expect(r.body.error).toMatch(/^Apple is used in 1 recipe, 1 purchase, 1 count, 1 expense and \d+ stock movements?, so it can't be deleted\. Hide it instead\.$/);
    expect(r.body.canHide).toBe(true);
    expect(await q(`SELECT id FROM inventory_items WHERE id = ${apple}`)).toHaveLength(1);
  });
  it("an ingredient never used is deleted, with its first stock line", async () => {
    const [{ id }] = await ctx.db.insert(inventoryItemsTable).values({ name: "K Typo", unit: "kg", department: "kitchen" }).returning();
    await q(`INSERT INTO inventory_logs (inventory_item_id, change_amount, stock_before, stock_after, reason, changed_by, movement_type) VALUES (${id}, 0, 0, 0, 'Initial stock', 'x', 'opening')`);
    expect((await api("admin", "DELETE", `/inventory/${id}`)).status).toBe(204);
    expect(await q(`SELECT id FROM inventory_logs WHERE inventory_item_id = ${id}`)).toHaveLength(0);
  });
  it("hiding is refused while a menu item on sale uses it in its recipe, and needs the delete permission", async () => {
    const r = await api("admin", "POST", `/inventory/${apple}/hide`);
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/recipe of 1 menu item/);
    expect((await api("staff", "POST", `/inventory/${spare}/hide`)).status).toBe(403);
    expect((await api("sup", "POST", `/inventory/${spare}/hide`)).status).toBe(403); // the supervisor edits ingredients but does not delete them
  });
  it("a hidden ingredient leaves the lists, purchases and counts; history keeps it; Show again brings it back", async () => {
    expect((await api("acct", "POST", "/purchase-bills", bill({ lines: [{ inventoryItemId: spare, quantity: 1, amount: 50 }] }))).status).toBe(201);
    const h = await api("admin", "POST", `/inventory/${spare}/hide`);
    expect(h.status, JSON.stringify(h.body)).toBe(200);
    expect(h.body.archivedAt).toBeTruthy();
    const ids = (r: any) => r.body.map((x: any) => x.id);
    expect(ids(await api("admin", "GET", "/inventory"))).not.toContain(spare);
    expect(ids(await api("admin", "GET", "/inventory?hidden=1"))).toEqual([spare]);
    expect(ids(await api("admin", "GET", "/ingredient-suppliers/unmapped"))).not.toContain(spare);
    const cycle = (await api("admin", "GET", "/inventory/count-cycle")).body.rows.map((x: any) => x.id ?? x.inventoryItemId);
    expect(cycle).toContain(onion);
    expect(cycle).not.toContain(spare);
    const p = await api("acct", "POST", "/purchase-bills", bill({ lines: [{ inventoryItemId: spare, quantity: 1, amount: 50 }] }));
    expect(p.status).toBe(400);
    expect(p.body.error).toMatch(/K Spare is hidden/);
    expect((await api("admin", "POST", `/inventory/${spare}/count`, { counted: 1 })).body.error).toMatch(/hidden/);
    expect((await api("admin", "GET", `/inventory/logs?inventoryItemId=${spare}`)).body[0].ingredientName).toBe("K Spare");
    expect((await api("admin", "POST", `/inventory/${spare}/show`)).status).toBe(200);
    expect(ids(await api("admin", "GET", "/inventory"))).toContain(spare);
  });
  it("any other foreign key is a plain 409 (here one production could have on equipment logs)", async () => {
    const [{ id }] = await ctx.db.insert(equipmentItemsTable).values({ name: "Blender", department: "kitchen" } as any).returning();
    await q(`ALTER TABLE equipment_logs ADD CONSTRAINT t20_fk FOREIGN KEY (equipment_item_id) REFERENCES equipment_items(id)`);
    const r = await api("admin", "DELETE", `/equipment/${id}`);
    await q(`ALTER TABLE equipment_logs DROP CONSTRAINT t20_fk`);
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/equipment logs still use it/);
  });
});

describe("B: bought without a bill", () => {
  it("is left out of the unmapped-supplier list; one source only; never away from made in-house with a recipe", async () => {
    const [{ id }] = await ctx.db.insert(inventoryItemsTable).values({ name: "K Coriander", unit: "g", department: "kitchen" }).returning();
    const ids = async () => (await api("admin", "GET", "/ingredient-suppliers/unmapped")).body.map((x: any) => x.id);
    expect(await ids()).toContain(id);
    const r = await api("admin", "PATCH", `/inventory/${id}/source`, { source: "bought_without_bill" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ boughtWithoutBill: true, madeInHouse: false });
    expect(await ids()).not.toContain(id);
    expect((await api("admin", "PATCH", `/inventory/${id}/made-in-house`, { value: true })).body).toMatchObject({ madeInHouse: true, boughtWithoutBill: false });
    await expect(q(`UPDATE inventory_items SET bought_without_bill = true WHERE id = ${id}`)).rejects.toThrow(/inventory_items_one_source/);
    // the waste check refuses a mode without its amount (a NULL comparison would otherwise pass a CHECK)
    await expect(q(`UPDATE inventory_items SET waste_mode = 'percent' WHERE id = ${id}`)).rejects.toThrow(/inventory_items_waste_ok/);
    await expect(q(`UPDATE inventory_items SET waste_mode = 'per_piece' WHERE id = ${id}`)).rejects.toThrow(/inventory_items_waste_ok/);
    await q(`INSERT INTO ingredient_components (parent_item_id, child_item_id, quantity) VALUES (${id}, ${spare}, 1)`);
    expect((await api("admin", "PATCH", `/inventory/${id}/source`, { source: "bought_without_bill" })).status).toBe(400);
    expect((await api("admin", "PATCH", `/inventory/${id}`, { source: "bad" })).status).toBe(400);
  });
});

describe("C: waste when received", () => {
  let pieceBill = "";
  it("percent: the bill keeps 5000 g; stock gets 4900 g at amount / 4900; a received waste row that moves no stock", async () => {
    const r = await api("acct", "POST", "/purchase-bills", bill({ lines: [{ inventoryItemId: onion, quantity: 5000, amount: 1000 }] }));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const l = await lineOfBill(`B20-${billNo}`);
    expect([Number(l.quantity), Number(l.amount), Number(l.waste_qty)]).toEqual([5000, 1000, 100]);
    expect(await stock(onion)).toBe(4900);
    expect(await cost(onion)).toBeCloseTo(1000 / 4900, 4);
    const [log] = await q(`SELECT change_amount, reason FROM inventory_logs WHERE inventory_item_id = ${onion} ORDER BY id DESC LIMIT 1`);
    expect(Number(log.change_amount)).toBe(4900);
    expect(log.reason).toMatch(/5000 g received, 100 g trimming waste \(2%\), 4900 g added to stock/);
    const [w] = await q(`SELECT kind, quantity, waste_value, voided_at FROM waste_logs WHERE inventory_item_id = ${onion}`);
    expect(w).toMatchObject({ kind: "received", voided_at: null });
    expect([Number(w.quantity), Number(w.waste_value)]).toEqual([100, 20.41]);
  });
  it("per piece: refused without the pieces counted; 8 x 10 g = 80 g of waste, 4920 g to stock", async () => {
    const no = await api("acct", "POST", "/purchase-bills", bill({ lines: [{ inventoryItemId: broccoli, quantity: 5000, amount: 2460 }] }));
    expect(no.status).toBe(400);
    expect(no.body.error).toMatch(/Enter the pieces counted/);
    const r = await api("acct", "POST", "/purchase-bills", bill({ lines: [{ inventoryItemId: broccoli, quantity: 5000, amount: 2460, piecesCounted: 8 }] }));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    pieceBill = `B20-${billNo}`;
    expect(await stock(broccoli)).toBe(4920);
    expect(await cost(broccoli)).toBeCloseTo(0.5, 4);
    const l = await lineOfBill(pieceBill);
    expect([Number(l.waste_qty), l.pieces_counted]).toEqual([80, 8]);
    expect((await q(`SELECT reason FROM inventory_logs WHERE inventory_item_id = ${broccoli} ORDER BY id DESC LIMIT 1`))[0].reason).toMatch(/5000 g received, 80 g trimming waste \(8 x 10 g\)/);
  });
  it("the price check compares the cost per usable unit", async () => {
    // Rs 90 for 1000 g is 0.09 a g billed (under half the 0.2 last cost), but 0.18 a usable g after 50% waste: not stopped
    const r = await api("acct", "POST", "/purchase-bills", bill({ lines: [{ inventoryItemId: cheap, quantity: 1000, amount: 90 }] }));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
  });
  it("a debit note takes out the returned quantity x usable / billed, and its void puts the same back", async () => {
    const l = await lineOfBill(pieceBill);
    const before = await stock(broccoli);
    const d = await api("acct", "POST", "/debit-notes", { billId: l.bill_id, noteDate: TODAY, reason: "Returned to supplier", lines: [{ billItemId: l.id, quantity: 1000 }] });
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    expect(await stock(broccoli)).toBeCloseTo(before - 984, 4);
    expect((await q(`SELECT reason FROM inventory_logs WHERE inventory_item_id = ${broccoli} ORDER BY id DESC LIMIT 1`))[0].reason).toMatch(/1000 g billed returned = 984 g of stock/);
    expect((await api("admin", "POST", `/debit-notes/${d.body.id}/void`, { reason: "test" })).status).toBe(200);
    expect(await stock(broccoli)).toBeCloseTo(before, 4);
  });
  it("voiding the bill takes out the usable quantity and voids its waste row", async () => {
    const l = await lineOfBill(pieceBill);
    const before = await stock(broccoli);
    expect((await api("admin", "POST", `/purchase-bills/${l.bill_id}/void`, { reason: "entered twice" })).status).toBe(200);
    expect(await stock(broccoli)).toBeCloseTo(before - 4920, 4);
    expect((await q(`SELECT voided_at FROM waste_logs WHERE purchase_bill_item_id = ${l.id}`))[0].voided_at).toBeTruthy();
  });
  it("an old bill only recorded: no stock, no waste", async () => {
    const before = await stock(onion), wasteRows = (await q(`SELECT count(*)::int AS n FROM waste_logs`))[0].n;
    const r = await api("acct", "POST", "/purchase-bills", bill({ billDate: OLD, addsToStock: false, lines: [{ inventoryItemId: broccoli, quantity: 2000, amount: 1000 }] }));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(Number((await lineOfBill(`B20-${billNo}`)).waste_qty)).toBe(0);
    expect(await stock(onion)).toBe(before);
    expect((await q(`SELECT count(*)::int AS n FROM waste_logs`))[0].n).toBe(wasteRows);
  });
  it("a request carries the pieces counted; sending without them is refused; the approval adds the usable quantity", async () => {
    expect((await api("chef", "POST", "/purchase-bills/requests", bill({ lines: [{ inventoryItemId: broccoli, quantity: 1000, amount: 500 }] }))).status).toBe(400);
    const r = await api("chef", "POST", "/purchase-bills/requests", bill({ lines: [{ inventoryItemId: broccoli, quantity: 1000, amount: 500, piecesCounted: 3 }] }));
    expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
    const before = await stock(broccoli);
    const a = await api("acct", "POST", `/purchase-bills/requests/${r.body.request?.id ?? r.body.id}/approve`, {});
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect(await stock(broccoli)).toBeCloseTo(before + 970, 4);
  });
  it("received waste is never deleted on its own, posts nothing to 5100 and is its own figure in the waste report", async () => {
    const [w] = await q(`SELECT id FROM waste_logs WHERE kind = 'received' AND voided_at IS NULL LIMIT 1`);
    const del = await api("admin", "DELETE", `/waste/${w.id}`);
    expect(del.status).toBe(400);
    expect(del.body.error).toMatch(/void the bill/);
    const day = (await api("admin", "GET", `/gl/days/${TODAY}`)).body;
    const lines = (day.entries ?? []).flatMap((e: any) => e.lines ?? []);
    expect(lines.some((x: any) => x.accountCode === "1400" && x.debit > 0)).toBe(true); // the day's purchases are there
    expect(lines.filter((x: any) => x.accountCode === "5100")).toEqual([]);
    const report = (await api("admin", "GET", "/waste/monthly-report")).body;
    const m = report.find((x: any) => x.month === "2026-12");
    expect(m.totalValue).toBe(0);
    expect(m.receivedCount).toBeGreaterThanOrEqual(2);
    expect(m.receivedValue).toBeGreaterThan(0);
  });
  it("the ingredient form saves the waste setting; it applies to new bills only", async () => {
    const r = await api("admin", "PATCH", `/inventory/${onion}`, { wasteMode: "percent", wastePercent: 5 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ wasteMode: "percent", wastePercent: "5.00" });
    const old = await q(`SELECT waste_qty FROM purchase_bill_items WHERE inventory_item_id = ${onion}`);
    expect(old.map(x => Number(x.waste_qty))).toEqual([100]);
    expect((await api("admin", "PATCH", `/inventory/${onion}`, { wasteMode: "per_piece", wastePerPiece: 0 })).status).toBe(400);
  });
});

// Build 18 (owner's brief 2026-12-21; migration 071): buying packs and the unit-mismatch check on purchase lines.
// A packet of 4 pcs typed as 3 packets is stored as 12 pcs at the rate per pc; quantity, stock, costing, price history and void
// stay in the ingredient's unit. Every line is checked against the last known cost per unit (2x or more, half or less) and is
// refused until it is confirmed; the confirmation is in the activity log. Bills, cash vouchers and bill requests. PGlite + routes.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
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
import { PRICE_CHECK_FACTOR, priceFlag, packError, packWords, lastCostOf } from "../lib/purchasePacks";
import { validateBill } from "../lib/purchaseRules";

const mig = (f: string) => readFileSync(fileURLToPath(new URL(`../../../../db/migrations/${f}`, import.meta.url)), "utf8");
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
let eggs = 0, rice = 0, fresh = 0, sup = 0;
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
const stock = async (id: number) => Number((await q(`SELECT current_stock FROM inventory_items WHERE id = ${id}`))[0].current_stock);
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
const DAY = "2026-12-16";
let billNo = 0;
const bill = (lines: any[], o: any = {}) => ({ supplierId: sup, pan: "600000001", billNumber: `PK-${++billNo}`, billDate: DAY, addsToStock: true, terms: "credit", creditDays: 0, lines, ...o });

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-20T06:00:00Z"));
  ctx = await freshDb();
  for (const f of ["007_supplier_payments.sql", "013_ledger_accounts_journal.sql", "014_ledger_posting.sql", "043_purchase_bill_requests.sql", "064_count_cycle_cash_voucher.sql",
    "065_purchase_supplier_guard.sql", "071_buying_packs.sql", "071_buying_packs.sql"]) await ctx.client.exec(mig(f)); // 071 twice: idempotent
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const [username, role] of [["admin", "admin"], ["acct", "accountant"], ["sup", "supervisor"], ["staff", "staff"], ["chef", "head_chef"]]) {
    const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
    tokens[username] = signToken({ id: u.id, username, role, tokenVersion: 0 });
  }
  [{ id: eggs }] = await ctx.db.insert(inventoryItemsTable).values({ name: "K Eggs", unit: "pcs", department: "kitchen", currentStock: "0", costPerUnit: "37.5" }).returning();
  [{ id: rice }] = await ctx.db.insert(inventoryItemsTable).values({ name: "K Rice", unit: "kg", department: "kitchen", currentStock: "5", costPerUnit: "120" }).returning();
  [{ id: fresh }] = await ctx.db.insert(inventoryItemsTable).values({ name: "K Basil", unit: "g", department: "kitchen", currentStock: "0" }).returning();
  [{ id: sup }] = await ctx.db.insert(suppliersTable).values({ name: "Valley Traders", pan: "600000001", createdBy: "x" }).returning();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("the rules (no database)", () => {
  const item = { name: "Eggs", unit: "pcs", packName: "packet", packSize: "4", costPerUnit: "37.5" };
  it("one named limit; 2x or more and half or less fire, just inside does not; no last cost, no check", () => {
    expect(PRICE_CHECK_FACTOR).toBe(2);
    const f = priceFlag(item, { inventoryItemId: 1, quantity: 3 }, 450, 1)!;
    expect(f.message).toBe("Line 1, Eggs: Rs 150 per pcs is 4 times the last cost of Rs 37.50. Did you type packets instead of pcs?");
    expect(f.plainMessage).not.toMatch(/37\.50/);
    expect(priceFlag(item, { inventoryItemId: 1, quantity: 1 }, 75, 1)).not.toBeNull(); // exactly 2x
    expect(priceFlag(item, { inventoryItemId: 1, quantity: 1 }, 74.9, 1)).toBeNull();
    expect(priceFlag(item, { inventoryItemId: 1, quantity: 1 }, 18.75, 1)?.higher).toBe(false); // exactly half
    expect(priceFlag(item, { inventoryItemId: 1, quantity: 1 }, 18.8, 1)).toBeNull();
    expect(priceFlag({ ...item, costPerUnit: null }, { inventoryItemId: 1, quantity: 1 }, 999, 1)).toBeNull();
    expect(lastCostOf({ ...item, costPerUnit: null, lastPurchasePrice: "300", lastPurchaseQty: "8" })).toBe(37.5);
  });
  it("conversion: 3 packets x 4 pcs = 12 pcs; a pack quantity that does not match is refused; no pack on the item, no pack line", () => {
    expect(packWords(3, 4, "packet", "pcs")).toBe("3 packets x 4 pcs");
    expect(packWords(1, 6, "box", "pcs")).toBe("1 box x 6 pcs");
    expect(packError(item, { inventoryItemId: 1, quantity: 12, packQty: 3 }, 1)).toBeNull();
    expect(packError(item, { inventoryItemId: 1, quantity: 3, packQty: 3 }, 1)).toMatch(/is 12 pcs, not 3/);
    expect(packError({ ...item, packName: null, packSize: null }, { inventoryItemId: 1, quantity: 3, packQty: 3 }, 1)).toMatch(/has no buying pack/);
    const ctxv = { today: "2026-12-20", currentFiscalYear: "2083/84", fiscalYearOf: () => "2083/84" };
    const v: any = validateBill(bill([{ inventoryItemId: 1, quantity: 12, packQty: 3, amount: 450, priceConfirmed: true }]), ctxv);
    expect(v.lines[0]).toMatchObject({ quantity: 12, rate: 37.5, amount: 450, packQty: 3, priceConfirmed: true });
    expect((validateBill(bill([{ inventoryItemId: 1, quantity: 12, packQty: 0, amount: 450 }]), ctxv) as any).error).toMatch(/number of packs/);
  });
});

describe("the ingredient's pack", () => {
  it("the database: both or neither, size above 0", async () => {
    await expect(ctx.client.query(`UPDATE inventory_items SET pack_name = 'packet' WHERE id = ${eggs}`)).rejects.toThrow(/inventory_items_pack_chk/);
    await expect(ctx.client.query(`UPDATE inventory_items SET pack_name = 'packet', pack_size = 0 WHERE id = ${eggs}`)).rejects.toThrow(/inventory_items_pack_chk/);
    await expect(ctx.client.query(`INSERT INTO inventory_items (name, unit, department, pack_size) VALUES ('x', 'pcs', 'kitchen', 4)`)).rejects.toThrow(/inventory_items_pack_chk/);
  });
  it("set on the ingredient form with the ingredient's own access, and logged; half a pack is refused", async () => {
    expect((await api("chef", "PATCH", `/inventory/${eggs}`, { packName: "packet" })).body.error).toMatch(/needs both/);
    expect((await api("staff", "PATCH", `/inventory/${eggs}`, { packName: "packet", packSize: 4 })).status).toBe(403);
    const r = await api("chef", "PATCH", `/inventory/${eggs}`, { packName: "packet", packSize: 4 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ packName: "packet", packSize: "4.0000" });
    expect(await lineOf("ingredient", eggs)).toMatch(/buying pack none to packet of 4 pcs/);
  });
});

describe("purchase bills", () => {
  let packBill = 0;
  it("3 packets x 4 pcs: 12 pcs to stock at Rs 37.50 a pc; the pack is kept for display (bill, Stock Log, price history)", async () => {
    const r = await api("acct", "POST", "/purchase-bills", bill([{ inventoryItemId: eggs, quantity: 12, packQty: 3, amount: 450 }]));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    packBill = r.body.id;
    expect(await stock(eggs)).toBe(12);
    const [li] = await q(`SELECT quantity, rate, amount, unit, pack_qty, pack_size, pack_name FROM purchase_bill_items WHERE bill_id = ${packBill}`);
    expect(li).toMatchObject({ quantity: "12.0000", rate: "37.5000", amount: "450.00", unit: "pcs", pack_qty: "3.0000", pack_size: "4.0000", pack_name: "packet" });
    expect(r.body.items[0]).toMatchObject({ quantity: 12, pack: "3 packets x 4 pcs" });
    await expect(ctx.client.query(`UPDATE purchase_bill_items SET pack_name = NULL WHERE bill_id = ${packBill}`)).rejects.toThrow(/purchase_bill_items_pack_chk/);
    const [log] = await q(`SELECT reason, change_amount FROM inventory_logs WHERE inventory_item_id = ${eggs} ORDER BY id DESC LIMIT 1`);
    expect(log.reason).toMatch(/: 12 pcs \(3 packets x 4 pcs\) for Rs\. 450\.00/);
    const h = await api("acct", "GET", `/price-history?inventoryItemId=${eggs}`);
    expect(h.body[0]).toMatchObject({ quantity: 12, landedUnitCost: 37.5, pack: "3 packets x 4 pcs" });
  });
  it("a pack quantity that does not match its quantity is refused, and nothing is written", async () => {
    const before = (await q("SELECT count(*)::int AS n FROM purchase_bills"))[0].n;
    const r = await api("acct", "POST", "/purchase-bills", bill([{ inventoryItemId: eggs, quantity: 3, packQty: 3, amount: 112.5 }]));
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/3 packets of 4 pcs is 12 pcs, not 3/);
    expect((await api("acct", "POST", "/purchase-bills", bill([{ inventoryItemId: rice, quantity: 3, packQty: 3, amount: 360 }]))).body.error).toMatch(/K Rice has no buying pack/);
    expect((await q("SELECT count(*)::int AS n FROM purchase_bills"))[0].n).toBe(before);
  });
  it("the mismatch check: 1 packet typed as 1 pc stops the line (400, nothing written) until it is confirmed; the confirmation is logged", async () => {
    const lines = [{ inventoryItemId: eggs, quantity: 1, amount: 150 }];
    const before = await stock(eggs);
    const r = await api("acct", "POST", "/purchase-bills", bill(lines));
    expect(r.status).toBe(400);
    expect(r.body.priceCheck).toEqual([expect.objectContaining({ line: 1, inventoryItemId: eggs, times: 4, higher: true, lastCost: 37.5, unitCost: 150 })]);
    expect(r.body.error).toContain("Rs 150 per pcs is 4 times the last cost of Rs 37.50. Did you type packets instead of pcs?");
    expect(await stock(eggs)).toBe(before);
    const ok = await api("acct", "POST", "/purchase-bills", bill([{ ...lines[0], priceConfirmed: true }]));
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(await stock(eggs)).toBe(before + 1);
    expect(await lineOf("purchase_bill", ok.body.id)).toMatch(/; unusual price confirmed: K Eggs Rs 150 per pcs \(last cost Rs 37\.50\)/);
  });
  it("half or less stops too; a role without See costs is told without the last cost; no last cost, no check", async () => {
    const [{ cost_per_unit }] = await q(`SELECT cost_per_unit FROM inventory_items WHERE id = ${rice}`);
    expect(Number(cost_per_unit)).toBe(120);
    const low = await api("chef", "POST", "/purchase-bills/requests", bill([{ inventoryItemId: rice, quantity: 10, amount: 500 }])); // Rs 50 a kg
    expect(low.status).toBe(400);
    expect(low.body.priceCheck[0]).toMatchObject({ higher: false });
    expect(low.body.priceCheck[0].lastCost).toBeUndefined();
    expect(low.body.error).not.toMatch(/120/);
    expect((await api("acct", "POST", "/purchase-bills", bill([{ inventoryItemId: fresh, quantity: 1, amount: 9999 }]))).status).toBe(201);
  });
  it("without a pack nothing changes: quantity, rate, stock and the Stock Log as before; the pack columns stay empty", async () => {
    const r = await api("acct", "POST", "/purchase-bills", bill([{ inventoryItemId: rice, quantity: 2, amount: 250 }]));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const [li] = await q(`SELECT quantity, rate, pack_qty, pack_size, pack_name FROM purchase_bill_items WHERE bill_id = ${r.body.id}`);
    expect(li).toMatchObject({ quantity: "2.0000", rate: "125.0000", pack_qty: null, pack_size: null, pack_name: null });
    const [log] = await q(`SELECT reason FROM inventory_logs WHERE inventory_item_id = ${rice} ORDER BY id DESC LIMIT 1`);
    expect(log.reason).toMatch(/: 2 kg for Rs\. 250\.00 from Valley Traders \(bill /);
  });
  it("a void takes the 12 pcs back out, in pcs", async () => {
    const before = await stock(eggs);
    const r = await api("acct", "POST", `/purchase-bills/${packBill}/void`, { reason: "entered twice" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await stock(eggs)).toBe(before - 12);
  });
});

describe("cash vouchers and bill requests", () => {
  it("a cash voucher in packets: converted the same way; the mismatch check stops it until confirmed", async () => {
    const before = await stock(eggs);
    const cv = (lines: any[]) => ({ billDate: DAY, addsToStock: true, from: "egg stall", reason: "market", lines });
    const r = await api("acct", "POST", "/cash-vouchers", cv([{ inventoryItemId: eggs, quantity: 8, packQty: 2, amount: 300 }]));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(await stock(eggs)).toBe(before + 8);
    expect((await q(`SELECT pack_qty FROM purchase_bill_items WHERE bill_id = ${r.body.id}`))[0].pack_qty).toBe("2.0000");
    const stop = await api("acct", "POST", "/cash-vouchers", cv([{ inventoryItemId: eggs, quantity: 2, amount: 300 }]));
    expect(stop.status).toBe(400);
    expect(stop.body.priceCheck[0]).toMatchObject({ inventoryItemId: eggs, higher: true });
    const ok = await api("acct", "POST", "/cash-vouchers", { ...cv([{ inventoryItemId: eggs, quantity: 2, amount: 300, priceConfirmed: true }]), confirmDuplicate: true });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(await lineOf("purchase_bill", ok.body.id)).toMatch(/unusual price confirmed/);
  });
  it("a request: checked when sent (the confirm flag travels in the stored request), checked again at approval", async () => {
    const sent = await api("chef", "POST", "/purchase-bills/requests", bill([{ inventoryItemId: eggs, quantity: 1, amount: 150 }]));
    expect(sent.status).toBe(400);
    expect(sent.body.priceCheck[0].lastCost).toBeUndefined(); // the head chef does not see costs
    const ok = await api("chef", "POST", "/purchase-bills/requests", bill([{ inventoryItemId: eggs, quantity: 4, packQty: 1, amount: 150 }, { inventoryItemId: rice, quantity: 1, amount: 500, priceConfirmed: true }]));
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.lines[0]).toMatchObject({ packWords: "1 packet x 4 pcs" });
    expect((await q(`SELECT body FROM purchase_bill_requests WHERE id = ${ok.body.id}`))[0].body.lines[1].priceConfirmed).toBe(true);
    const ap = await api("acct", "POST", `/purchase-bills/requests/${ok.body.id}/approve`, {});
    expect(ap.status, JSON.stringify(ap.body)).toBe(200);
    expect((await q(`SELECT pack_qty FROM purchase_bill_items WHERE bill_id = ${ap.body.bill.id} AND inventory_item_id = ${eggs}`))[0].pack_qty).toBe("1.0000");
    expect(await lineOf("purchase_bill", ap.body.bill.id)).toMatch(/unusual price confirmed: K Rice/);
  });
  it("a price that became unusual after it was sent stops the approval until the approver confirms it", async () => {
    const sent = await api("chef", "POST", "/purchase-bills/requests", bill([{ inventoryItemId: fresh, quantity: 1, amount: 9999 }]));
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    await q(`UPDATE inventory_items SET cost_per_unit = 100 WHERE id = ${fresh}`);
    const stop = await api("acct", "POST", `/purchase-bills/requests/${sent.body.id}/approve`, {});
    expect(stop.status).toBe(400);
    expect(stop.body.priceCheck[0]).toMatchObject({ inventoryItemId: fresh, lastCost: 100 });
    expect((await q(`SELECT status FROM purchase_bill_requests WHERE id = ${sent.body.id}`))[0].status).toBe("pending");
    expect((await api("acct", "POST", `/purchase-bills/requests/${sent.body.id}/approve`, { confirmPrices: true })).status).toBe(200);
  });
});

describe("Set up buying packs", () => {
  it("ingredients with no pack bought 3 or more times, the most often stopped first", async () => {
    // rice: 120 (cost) then bills at 125, 500 (stopped then confirmed above), 50 a kg: two jumps of 2x or more
    expect((await api("acct", "POST", "/purchase-bills", bill([{ inventoryItemId: rice, quantity: 10, amount: 500, priceConfirmed: true }]))).status).toBe(201);
    const r = await api("sup", "GET", "/inventory/pack-suggestions");
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.map((x: any) => x.name)).toEqual(["K Rice"]); // eggs have a pack; basil was bought twice
    expect(r.body[0]).toMatchObject({ bought: 3, stopped: 2, unit: "kg" });
    expect((await api("staff", "GET", "/inventory/pack-suggestions")).status).toBe(200);
  });
});

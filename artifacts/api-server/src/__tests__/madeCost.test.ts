// fix-made-cost (owner, 2026-12-24): a made-in-house ingredient (one with a recipe in ingredient_components) has a calculated
// cost per unit: the sum of (part's cost x quantity) / batch yield, through nested made parts. A part with no cost makes it null
// with costIncomplete and the part's name. The typed cost is refused; cost_per_unit in the database is never changed.
// Hand stock changes and counts store the calculated cost on the Stock Log row; purchases of a made ingredient are refused;
// the waste posting values it at the calculated cost, and a day already posted is not changed or posted again.
// On the real routes (PGlite + migrations 013 and 014; or a real PostgreSQL with TEST_PG_URL).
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

import { eq, and, desc } from "drizzle-orm";
import { usersTable, inventoryItemsTable, inventoryLogsTable, suppliersTable, wasteLogsTable, ordersTable, journalEntriesTable, journalLinesTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";
import { madeCostOf } from "../lib/ingredientUsage";

const mig = (f: string) => readFileSync(fileURLToPath(new URL(`../../../../db/migrations/${f}`, import.meta.url)), "utf8");
const NOW = new Date("2026-12-20T06:00:00Z"), WASTE_DAY = "2026-12-16";
const TYPED = "This ingredient is made in-house from its recipe, so its cost per unit is calculated from its parts and cannot be typed. Change its parts' costs or its recipe instead.";
const NOT_BOUGHT = "This ingredient is made in-house from its parts. Buy its parts, or remove its recipe if you buy it ready-made.";
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "", token = "";
let sup = 0, tomato = 0, oil = 0, salt = 0, base_ = 0, pizza = 0, salted = 0;

async function api(method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
const listed = async (id: number) => (await api("GET", "/inventory")).body.find((i: any) => i.id === id);
const stored = async (id: number) => (await ctx.db.select().from(inventoryItemsTable).where(eq(inventoryItemsTable.id, id)))[0].costPerUnit;
const lastLog = async (id: number) => (await ctx.db.select().from(inventoryLogsTable).where(eq(inventoryLogsTable.inventoryItemId, id)).orderBy(desc(inventoryLogsTable.id)).limit(1))[0];
const item = async (name: string, cost: string | null, o: Record<string, unknown> = {}) =>
  (await ctx.db.insert(inventoryItemsTable).values({ name, unit: "g", department: "kitchen", currentStock: "0", costPerUnit: cost, ...o } as any).returning())[0].id as number;
const recipe = async (id: number, batchYield: number, components: [number, number][]) => {
  const r = await api("PUT", `/inventory/${id}/components`, { batchYield, components: components.map(([childItemId, quantity]) => ({ childItemId, quantity })) });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
};
const close = (a: unknown, b: number) => expect(Number(a)).toBeCloseTo(b, 4);

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  ctx = await freshDb();
  await ctx.client.exec(mig("013_ledger_accounts_journal.sql"));
  await ctx.client.exec(mig("014_ledger_posting.sql"));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  const [u] = await ctx.db.insert(usersTable).values({ username: "boss", passwordHash: "x", role: "admin" }).returning();
  token = signToken({ id: u.id, username: "boss", role: "admin", tokenVersion: 0 });
  [{ id: sup }] = await ctx.db.insert(suppliersTable).values({ name: "Valley Traders", pan: "600000001", createdBy: "x" }).returning();
  tomato = await item("K Tomato", "0.5");
  oil = await item("K Oil", "2");
  salt = await item("K Salt", null);
  base_ = await item("K Base sauce", "99"); // a stale typed cost: shown nowhere, never changed
  pizza = await item("K Pizza sauce", null);
  salted = await item("K Salted sauce", "7");
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  await recipe(base_, 500, [[tomato, 400], [oil, 50]]);          // (400 x 0.5 + 50 x 2) / 500 = 0.6
  await recipe(pizza, 250, [[base_, 200], [tomato, 100]]);       // (200 x 0.6 + 100 x 0.5) / 250 = 0.68
  await recipe(salted, 100, [[tomato, 100], [salt, 5]]);         // Salt has no cost
  expect((await api("POST", "/gl/opening/lines", { accountCode: "1200", debit: 50000, memo: "Nabil statement" })).status).toBeLessThan(300);
  expect((await api("POST", "/gl/opening/confirm")).status).toBeLessThan(300);
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); }, 120000);

describe("the calculated cost", () => {
  it("a sauce of two parts is the sum of the parts / its batch yield; the stored typed cost stays as it was", async () => {
    const b = await listed(base_);
    close(b.costPerUnit, 0.6);
    expect(b).toMatchObject({ costCalculated: true, costIncomplete: false, missingCostPart: null });
    expect(await stored(base_)).toBe("99.0000");
    expect((await listed(tomato)).costCalculated).toBeUndefined(); // a basic ingredient is shown as before
  });

  it("a nested made ingredient goes through its made part", async () => {
    close((await listed(pizza)).costPerUnit, 0.68);
  });

  it("a part with no cost at any level: null, costIncomplete, the part's name", async () => {
    expect(await listed(salted)).toMatchObject({ costPerUnit: null, costCalculated: true, costIncomplete: true, missingCostPart: "K Salt" });
    expect(await stored(salted)).toBe("7.0000");
  });

  it("a loop or more than 6 levels counts the item at its own cost (expandUsage's guards)", () => {
    const items = new Map([[1, { id: 1, name: "A", costPerUnit: "3", batchYield: "1" }], [2, { id: 2, name: "B", costPerUnit: "5", batchYield: "2" }]]);
    const kids = new Map([[1, [{ parentItemId: 1, childItemId: 2, quantity: "1" }]], [2, [{ parentItemId: 2, childItemId: 1, quantity: "4" }]]]);
    expect(madeCostOf(1, items, kids)).toEqual({ cost: (4 * 3 / 2) / 1, missing: null }); // A -> B -> A: A counts at its own 3
  });
});

describe("the same cost on the list, the 30-day usage cost and the stock report", () => {
  it("list, export-data (value and usage cost) and the stock summary agree", async () => {
    expect((await api("POST", `/inventory/${base_}/adjust`, { quantity: 10, reason: "made a batch" })).status).toBe(200);
    const [o] = await ctx.db.insert(ordersTable).values({ totalAmount: "0", paymentStatus: "paid", orderStatus: "completed" } as any).returning();
    await ctx.db.insert(inventoryLogsTable).values({ inventoryItemId: base_, orderId: o.id, changeAmount: "-5", stockBefore: "10", stockAfter: "5", reason: "used", changedBy: "x", movementType: "sale" } as any);
    await ctx.db.update(inventoryItemsTable).set({ currentStock: "5" }).where(eq(inventoryItemsTable.id, base_));
    const list = Number((await listed(base_)).costPerUnit);
    const row = (await api("GET", "/inventory/export-data")).body.rows.find((r: any) => r.id === base_);
    const sum = (await api("GET", "/inventory/summary?from=2026-12-01&to=2026-12-31")).body.rows.find((r: any) => r.inventoryItemId === base_);
    close(list, 0.6);
    close(row.costPerUnit, list);
    close(sum.costPerUnit, list);
    close(row.inventoryValue, 5 * list);
    close(row.usageCost30, 5 * list);
    const s = (await api("GET", "/inventory/export-data")).body.rows.find((r: any) => r.id === salted);
    expect(s).toMatchObject({ costPerUnit: null, costIncomplete: true, missingCostPart: "K Salt", inventoryValue: null, usageCost30: null });
  });
});

describe("a typed cost for a made ingredient", () => {
  it("is refused with a plain 400; the value the screen loaded (calculated or stored) is accepted and nothing is stored", async () => {
    const r = await api("PATCH", `/inventory/${base_}`, { costPerUnit: 5 });
    expect([r.status, r.body.error]).toEqual([400, TYPED]);
    expect((await api("PATCH", `/inventory/${base_}`, { costPerUnit: 0.6, minStockLevel: 100 })).status).toBe(200); // a newer screen's loaded value
    expect((await api("PATCH", `/inventory/${base_}`, { costPerUnit: 99, minStockLevel: 200 })).status).toBe(200);  // an older screen's stored value
    expect((await api("PATCH", `/inventory/${salted}`, { costPerUnit: null, minStockLevel: 1 })).status).toBe(200); // incomplete: loaded empty
    expect(await stored(base_)).toBe("99.0000");
    expect((await api("PATCH", `/inventory/${tomato}`, { costPerUnit: 0.5 })).status).toBe(200);                 // a basic ingredient as before
  });
});

describe("hand stock changes and counts store the calculated cost on the Stock Log row", () => {
  it("adjust, direct edit and count: the calculated cost; incomplete: no cost (as a missing cost) and the missing part named", async () => {
    expect((await api("POST", `/inventory/${pizza}/adjust`, { quantity: 4, reason: "made" })).status).toBe(200);
    close((await lastLog(pizza)).unitCost, 0.68);
    expect((await api("PATCH", `/inventory/${pizza}`, { currentStock: 6 })).status).toBe(200);
    close((await lastLog(pizza)).unitCost, 0.68);
    const s = await api("POST", `/inventory/${salted}/adjust`, { quantity: 3, reason: "made" });
    expect(s.status).toBe(200);
    expect(s.body.costNote).toBe("Cost incomplete: missing cost for K Salt, so this stock change has no value.");
    expect((await lastLog(salted)).unitCost).toBeNull();
    const c = await api("POST", `/inventory/${pizza}/count`, { counted: 7 });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    close((await lastLog(pizza)).unitCost, 0.68);
    close(c.body.unitCost, 0.68);
    const cs = await api("POST", `/inventory/${salted}/count`, { counted: 2 });
    expect(cs.status).toBe(201);
    expect(cs.body.message).toContain("Cost incomplete: missing cost for K Salt, so this count has no value.");
    expect((await lastLog(salted)).unitCost).toBeNull();
  });
});

describe("a purchase line for a made ingredient", () => {
  it("is refused on a bill and on a cash voucher with the plain message; its parts are bought as before", async () => {
    const bill = (lines: unknown[], no: string) => api("POST", "/purchase-bills", { supplierId: sup, pan: "600000001", billNumber: no, billDate: "2026-12-20", addsToStock: true, terms: "credit", creditDays: 15, lines });
    const b = await bill([{ inventoryItemId: base_, quantity: 500, amount: 300 }], "B-1");
    expect(b.status).toBe(400);
    expect(b.body.error).toBe(`Line 1, K Base sauce: ${NOT_BOUGHT}`);
    const v = await api("POST", "/cash-vouchers", { billDate: "2026-12-20", addsToStock: true, from: "market", reason: "market", lines: [{ inventoryItemId: tomato, quantity: 10, amount: 5 }, { inventoryItemId: pizza, quantity: 10, amount: 7 }] });
    expect(v.status).toBe(400);
    expect(v.body.error).toBe(`Line 2, K Pizza sauce: ${NOT_BOUGHT}`);
    expect((await bill([{ inventoryItemId: oil, quantity: 10, amount: 20 }], "B-2")).status).toBe(201);
  });
});

describe("the waste posting", () => {
  const lines5100 = async () => {
    const es = await ctx.db.select().from(journalEntriesTable).where(and(eq(journalEntriesTable.entryDate, WASTE_DAY), eq(journalEntriesTable.sourceType, "consumption")));
    const ls = es.length ? await ctx.db.select().from(journalLinesTable).where(eq(journalLinesTable.entryId, es[0].id)) : [];
    return { entries: es.length, waste: ls.filter((l: any) => l.accountCode === "5100").map((l: any) => Number(l.debit)) };
  };
  it("values a made ingredient at its calculated cost; a day already posted is not changed or posted again", async () => {
    await ctx.db.insert(wasteLogsTable).values({ inventoryItemId: base_, itemName: "K Base sauce", quantity: "10", unit: "g", reason: "spilled", wasteValue: "0", department: "kitchen", createdAt: new Date(`${WASTE_DAY}T08:00:00Z`) });
    const preview = (await api("GET", `/gl/days/${WASTE_DAY}`)).body;
    const cons = preview.entries.find((e: any) => e.sourceType === "consumption");
    expect(cons.lines.filter((l: any) => l.accountCode === "5100").map((l: any) => l.debit)).toEqual([6]); // 10 g x 0.6, not x 99
    const p = await api("POST", `/gl/days/${WASTE_DAY}/post`, { note: "waste day" });
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    expect(await lines5100()).toEqual({ entries: 1, waste: [6] });
    const journals = (await ctx.db.select().from(journalEntriesTable)).length;
    // a part's price changes: the calculated cost moves, the posted day does not
    expect((await api("PATCH", `/inventory/${tomato}`, { costPerUnit: 1 })).status).toBe(200);
    close((await listed(base_)).costPerUnit, 1); // (400 x 1 + 50 x 2) / 500
    close((await listed(pizza)).costPerUnit, 1.2); // (200 x 1 + 100 x 1) / 250
    const again = await api("POST", `/gl/days/${WASTE_DAY}/post`, { note: "again" });
    expect(again.status).toBeGreaterThanOrEqual(400);
    expect(await lines5100()).toEqual({ entries: 1, waste: [6] });
    expect((await ctx.db.select().from(journalEntriesTable)).length).toBe(journals);
  });
});

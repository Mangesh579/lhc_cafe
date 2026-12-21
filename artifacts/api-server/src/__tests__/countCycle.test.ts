// Build 13 A1 (owner's brief 2026-12-21): the count cycle. The pure rules (lib/countCycle.ts): the gap rule, overdue, the three
// tabs' states, the progress numbers per department and category, an uncategorised ingredient under "Other", the settings'
// limits. Then the routes on PGlite: GET /inventory/count-cycle (department scope), PATCH /inventory/count-cycle (Approve, the
// admin by default), migration 064 twice, and an early count again with its reason in the note and the activity log.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import { cycleRows, progressOf, validCycle, type CycleCount } from "../lib/countCycle";

const S = { kitchen: { cycleDays: 15, gapDays: 12 }, drink: { cycleDays: 15, gapDays: 12 } };
const items = [
  { id: 1, name: "Milk", unit: "ml", department: "drink", category: "Dairy" },
  { id: 2, name: "Butter", unit: "g", department: "kitchen", category: "Dairy" },
  { id: 3, name: "Flour", unit: "kg", department: "kitchen", category: "Bakery" },
  { id: 4, name: "Salt", unit: "g", department: "kitchen", category: null },
  { id: 5, name: "Pepper", unit: "g", department: "kitchen", category: "  " },
];
const at = (day: string, id: number, item: number, status = "applied", by = "sita"): CycleCount =>
  ({ id, inventoryItemId: item, counted: 10, countedBy: by, countedAt: new Date(`${day}T04:47:00Z`), status, day });

describe("the count cycle rules", () => {
  it("a counted item is done until the gap has passed, due from the gap, overdue after the cycle", () => {
    const counts = [at("2026-12-01", 1, 2)];
    const row = (today: string) => cycleRows(items, counts, S, today).find(r => r.id === 2)!;
    expect(row("2026-12-01")).toMatchObject({ state: "done", nextFrom: "2026-12-13", dueBy: "2026-12-16", overdueDays: 0 });
    expect(row("2026-12-12").state).toBe("done");
    expect(row("2026-12-13").state).toBe("due");
    expect(row("2026-12-16").state).toBe("due");
    expect(row("2026-12-19")).toMatchObject({ state: "overdue", overdueDays: 3 });
  });

  it("the latest count that was not rejected counts; a count waiting for the admin is counted; never counted first, then overdue", () => {
    const counts = [at("2026-12-20", 3, 2, "rejected"), at("2026-12-01", 2, 2), at("2026-12-20", 1, 3, "pending")]; // newest first
    const rows = cycleRows(items, counts, S, "2026-12-20");
    expect(rows.find(r => r.id === 2)).toMatchObject({ state: "overdue", overdueDays: 4 });
    expect(rows.find(r => r.id === 3)).toMatchObject({ state: "done", last: { status: "pending" } });
    expect(rows.map(r => r.state)).toEqual(["never", "never", "never", "overdue", "done"]); // Milk, Pepper, Salt (by name), then Butter, then Flour
    expect(rows.slice(0, 3).map(r => r.name)).toEqual(["Milk", "Pepper", "Salt"]);
  });

  it("the three tabs: To count = never, due and overdue; Done = done; All = both", () => {
    const rows = cycleRows(items, [at("2026-12-20", 1, 3), at("2026-12-01", 2, 2)], S, "2026-12-20");
    const todo = rows.filter(r => r.state !== "done"), done = rows.filter(r => r.state === "done");
    expect(todo.map(r => r.id).sort()).toEqual([1, 2, 4, 5]);
    expect(done.map(r => r.id)).toEqual([3]);
    expect(todo.length + done.length).toBe(items.length);
  });

  it("progress per department and category; an ingredient with no category (or only spaces) is under Other, listed last", () => {
    const rows = cycleRows(items, [at("2026-12-20", 1, 3), at("2026-12-20", 2, 4)], S, "2026-12-20").filter(r => r.department === "kitchen");
    const p = progressOf(rows);
    expect(p).toMatchObject({ total: 4, done: 2, toGo: 2 });
    expect(p.categories).toEqual([{ category: "Bakery", total: 1, done: 1 }, { category: "Dairy", total: 1, done: 0 }, { category: "Other", total: 2, done: 1 }]);
  });

  it("each department has its own cycle and gap", () => {
    const rows = cycleRows(items, [at("2026-12-10", 1, 1), at("2026-12-10", 2, 2)], { kitchen: { cycleDays: 15, gapDays: 12 }, drink: { cycleDays: 7, gapDays: 5 } }, "2026-12-16");
    expect(rows.find(r => r.id === 1)!.state).toBe("due");   // drinks: due from the 15th
    expect(rows.find(r => r.id === 2)!.state).toBe("done");  // kitchen: not before the 22nd
  });

  it("the settings: whole days from 1 to 90, the gap never longer than the cycle", () => {
    expect(validCycle(15, 12)).toEqual({ cycleDays: 15, gapDays: 12 });
    expect(validCycle(15, 15)).toEqual({ cycleDays: 15, gapDays: 15 });
    expect(validCycle(12, 15)).toHaveProperty("error");
    expect(validCycle(0, 0)).toHaveProperty("error");
    expect(validCycle(91, 12)).toHaveProperty("error");
    expect(validCycle(15.5, 12)).toHaveProperty("error");
  });
});

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});
import { usersTable, inventoryItemsTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
const ids: Record<string, number> = {};
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}

describe("the count cycle on the Counts tab (routes)", () => {
  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-21T05:00:00Z"));
    ctx = await freshDb();
    for (const f of ["042_stock_counts.sql", "064_count_cycle_cash_voucher.sql", "064_count_cycle_cash_voucher.sql"]) await ctx.client.exec(readFileSync(dir + f, "utf8")); // 064 twice
    holder.db = ctx.db;
    const { signToken } = await import("../lib/auth");
    for (const [username, role] of [["admin", "admin"], ["staff", "staff"], ["chef", "head_chef"], ["sup", "supervisor"]]) {
      const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
      tokens[username] = signToken({ id: u.id, username, role, tokenVersion: 0 });
    }
    for (const [k, name, dept, cat] of [["milk", "Milk", "drink", "Dairy"], ["flour", "Flour", "kitchen", "Bakery"], ["salt", "Salt", "kitchen", null]] as const) {
      const [r] = await ctx.db.insert(inventoryItemsTable).values({ name, unit: "kg", department: dept, category: cat, currentStock: "10" }).returning();
      ids[k] = r.id;
    }
    const { default: app } = await import("../app");
    await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  }, 180000);
  afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

  it("migration 064 twice: one settings row per department, 15 and 12", async () => {
    expect(await q("SELECT department, cycle_days, gap_days FROM stock_count_settings ORDER BY 1")).toEqual([{ department: "drink", cycle_days: 15, gap_days: 12 }, { department: "kitchen", cycle_days: 15, gap_days: 12 }]);
  });

  it("everything starts in To count, never counted; a count moves the item to Done at once, with who, when and the next day", async () => {
    let r = await api("staff", "GET", "/inventory/count-cycle");
    expect(r.status).toBe(200);
    expect(r.body.progress.kitchen).toMatchObject({ total: 2, done: 0, toGo: 2 });
    expect(r.body.rows.find((x: any) => x.id === ids.salt)).toMatchObject({ category: "Other", state: "never" });
    expect((await api("staff", "POST", `/inventory/${ids.flour}/count`, { counted: 9 })).status).toBe(201);
    r = await api("staff", "GET", "/inventory/count-cycle");
    expect(r.body.progress.kitchen).toMatchObject({ total: 2, done: 1, toGo: 1 });
    expect(r.body.rows.find((x: any) => x.id === ids.flour)).toMatchObject({ state: "done", nextFrom: "2027-01-02", last: { countedBy: "staff", counted: 9, day: "2026-12-21" } });
    expect(r.body.rows.find((x: any) => x.id === ids.flour).nextFromLabel).toMatch(/Poush 2083$/);
  });

  it("a role that sees only the kitchen gets only kitchen rows and progress (the Build 10 department rule)", async () => {
    const { accessBundlesTable, accessBundleAreasTable, roleBundlesTable } = await import("@workspace/db");
    const { clearAccessCache } = await import("../lib/access");
    const [b] = await ctx.db.insert(accessBundlesTable).values({ name: "kitchen only (test)", createdBy: "test" }).returning();
    await ctx.db.insert(accessBundleAreasTable).values({ bundleId: b.id, area: "stock_kitchen", level: "edit" });
    await ctx.db.insert(roleBundlesTable).values({ role: "head_chef", bundleId: b.id, assignedBy: "test" });
    clearAccessCache();
    const r = await api("chef", "GET", "/inventory/count-cycle");
    expect(r.status).toBe(200);
    expect(r.body.rows.map((x: any) => x.department)).toEqual(["kitchen", "kitchen"]);
    expect(Object.keys(r.body.settings)).toEqual(["kitchen"]);
    expect(r.body.progress.drink.total).toBe(0);
  });

  it("count again early: the reason goes on the count's note and into the activity log; the count is checked as any other", async () => {
    const r = await api("staff", "POST", `/inventory/${ids.flour}/count`, { counted: 8, recountReason: "the first count missed a bag" });
    expect(r.status).toBe(201);
    const [c] = await q(`SELECT note, status FROM stock_counts WHERE inventory_item_id = ${ids.flour} ORDER BY id DESC LIMIT 1`);
    expect(c.note).toBe("counted again early: the first count missed a bag");
    await new Promise(res => setTimeout(res, 50));
    const [a] = await q("SELECT what FROM activity_log WHERE what LIKE 'Counted again early%' ORDER BY id DESC LIMIT 1");
    expect(a.what).toBe("Counted again early Flour: 8 kg (-1 kg): the first count missed a bag");
  });

  it("the cycle settings: Approve on that department (the admin by default), the gap never longer than the cycle, logged", async () => {
    expect((await api("sup", "PATCH", "/inventory/count-cycle", { department: "kitchen", cycleDays: 20, gapDays: 14 })).status).toBe(403);
    expect((await api("admin", "PATCH", "/inventory/count-cycle", { department: "kitchen", cycleDays: 10, gapDays: 12 })).status).toBe(400);
    expect((await api("admin", "PATCH", "/inventory/count-cycle", { department: "kitchen", cycleDays: 20, gapDays: 14 })).body).toEqual({ cycleDays: 20, gapDays: 14 });
    const r = await api("staff", "GET", "/inventory/count-cycle");
    expect(r.body.settings.kitchen).toEqual({ cycleDays: 20, gapDays: 14 });
    expect(r.body.rows.find((x: any) => x.id === ids.flour).nextFrom).toBe("2027-01-04");
    await new Promise(res => setTimeout(res, 50));
    const [a] = await q("SELECT what FROM activity_log WHERE what LIKE 'Changed the count cycle%' ORDER BY id DESC LIMIT 1");
    expect(a.what).toBe("Changed the count cycle of kitchen stock: cycle 15 days to 20 days, counted again after 12 days to 14 days");
  });

  it("Build 13b H4: many old counts and a newer rejected one change nothing: only the latest count that was not rejected is read", async () => {
    const before = (await api("staff", "GET", "/inventory/count-cycle")).body.rows.find((x: any) => x.id === ids.flour);
    expect(before.last).not.toBeNull();
    const cols = (await q("SELECT column_name FROM information_schema.columns WHERE table_name = 'stock_counts' AND column_name NOT IN ('id', 'counted_at', 'status') ORDER BY ordinal_position")).map(c => c.column_name).join(", ");
    const id = before.last.id;
    await ctx.client.exec(`INSERT INTO stock_counts (${cols}, counted_at, status) SELECT ${cols}, counted_at - make_interval(days => g), 'applied' FROM stock_counts, generate_series(1, 400) g WHERE id = ${id}`);
    await ctx.client.exec(`INSERT INTO stock_counts (${cols}, counted_at, status) SELECT ${cols}, counted_at + interval '1 hour', 'rejected' FROM stock_counts WHERE id = ${id}`);
    const after = (await api("staff", "GET", "/inventory/count-cycle")).body;
    expect(after.rows.find((x: any) => x.id === ids.flour)).toEqual(before);
    expect((await q(`SELECT count(*)::int AS n FROM stock_counts WHERE inventory_item_id = ${ids.flour}`))[0].n).toBeGreaterThan(400);
  });

  it("Build 13b H6a: PATCH /inventory/:id with only the cost per unit, by a role that may not set it, answers 400 in plain words (was 500)", async () => {
    const r = await api("sup", "PATCH", `/inventory/${ids.flour}`, { costPerUnit: 5 });
    expect(r).toEqual({ status: 400, body: { error: "You cannot change that field: the cost per unit is set by a role with \"Set the cost per unit\"." } });
    expect(await api("sup", "PATCH", `/inventory/${ids.flour}`, {})).toEqual({ status: 400, body: { error: "There is nothing to change." } });
    expect((await api("sup", "PATCH", `/inventory/${ids.flour}`, { minStockLevel: 2 })).status).toBe(200); // a field it may set still saves
  });
});

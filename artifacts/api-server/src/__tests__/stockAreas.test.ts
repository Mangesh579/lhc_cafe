// Build 10 (phase 1 of finer access, docs/access-roadmap.md): kitchen and drinks stock are separate areas (stock_kitchen,
// stock_drinks: view, counts, stock requests; ingredients_kitchen, ingredients_drinks: add and edit ingredients, waste and
// equipment). The fixed rule "the head chef on kitchen stock, the head barista on drinks" is now the grid's defaults.
// 1. Migration 061: every role's access per area family is the same before and after (bundles, the old grid's rows).
// 2. Every built-in role: the same allowed and refused results as before, per route and department.
// 3. A head barista given the kitchen's areas works on kitchen stock and still cannot do the admin's actions.
// 4. A head chef without kitchen stock sees drinks only; a role with neither department is refused (403, never a 500).
// PGlite + every migration + the real routes.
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

import { usersTable, inventoryItemsTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
const MIGS = readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f) && f >= "013").sort();
const ROLES = ["admin", "accountant", "supervisor", "staff", "head_chef", "head_barista", "reception"];
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
const item = { kitchen: 0, drinks: 0 };

async function api(who: string, method: string, path: string, body?: unknown) {
  vi.setSystemTime(new Date(Date.now() + 2100));
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
const bundleOf = async (name: string, areas: Record<string, string>) => {
  const r = await api("admin", "POST", "/auth/bundles", { name, areas });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.id as number;
};
const giveBundles = async (role: string, bundleIds: number[]) => {
  const r = await api("admin", "PUT", `/auth/roles/${role}/bundles`, { bundleIds, confirmWarnings: true });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
};
const std = async (role: string) => (await q(`SELECT id FROM access_bundles WHERE builtin_key = 'std:${role}'`))[0].id as number;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-12T06:00:00Z"));
  ctx = await freshDb();
  for (const f of MIGS) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const role of ROLES) {
    const [u] = await ctx.db.insert(usersTable).values({ username: `sa_${role}`, passwordHash: "x", role }).returning();
    tokens[role] = signToken({ id: u.id, username: u.username, role, tokenVersion: 0 });
  }
  [{ id: item.kitchen }] = await ctx.db.insert(inventoryItemsTable).values({ name: "K Rice", unit: "kg", department: "kitchen", currentStock: "50" }).returning();
  [{ id: item.drinks }] = await ctx.db.insert(inventoryItemsTable).values({ name: "D Milk", unit: "L", department: "drink", currentStock: "50" }).returning();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("migration 061: the same access per area family before and after", () => {
  it("custom bundles, a bundle only the head chef uses, a view-only bundle and the old grid's rows keep exactly their access", async () => {
    const { loadState, effectiveFrom, GRID_ROLES } = await import("../lib/access");
    const db = (await freshDb());
    try {
      for (const f of MIGS.filter(f => f < "061")) await db.client.exec(readFileSync(dir + f, "utf8"));
      const id = async (name: string) => (await db.client.query<any>(`SELECT id FROM access_bundles WHERE name = $1`, [name])).rows[0].id;
      const stdOf = async (role: string) => (await db.client.query<any>(`SELECT id FROM access_bundles WHERE builtin_key = $1`, [`std:${role}`])).rows[0].id;
      await db.client.exec(`
        INSERT INTO access_bundles (name, created_by) VALUES ('Stock clerk', 't'), ('Chef extra', 't'), ('Bar view', 't'), ('Unused', 't');
        INSERT INTO access_bundle_areas (bundle_id, area, level) SELECT id, 'inventory', 'edit' FROM access_bundles WHERE name = 'Stock clerk';
        INSERT INTO access_bundle_areas (bundle_id, area, level) SELECT id, 'inventory_items', 'edit' FROM access_bundles WHERE name IN ('Stock clerk', 'Chef extra', 'Unused');
        INSERT INTO access_bundle_areas (bundle_id, area, level) SELECT id, 'inventory', 'view' FROM access_bundles WHERE name = 'Bar view';
        DELETE FROM role_bundles WHERE role IN ('staff', 'head_barista', 'accountant');
        INSERT INTO role_area_access (role, area, can_view, can_edit, updated_by) VALUES ('accountant', 'inventory', true, false, 't'), ('accountant', 'inventory_items', true, true, 't');`);
      await db.client.query(`INSERT INTO role_bundles (role, bundle_id, assigned_by) VALUES ('staff', $1, 't'), ('head_chef', $2, 't'), ('head_barista', $3, 't')`, [await id("Stock clerk"), await id("Chef extra"), await id("Bar view")]);
      expect(await stdOf("head_chef")).toBeGreaterThan(0);
      // the access before the split, as the old code gave it: inventory on both departments; inventory_items on both, except
      // the head chef (kitchen only) and the head barista (drinks only)
      const OLD: Record<string, { inv: "view" | "edit" | null; items: boolean }> = {
        accountant: { inv: "view", items: true }, supervisor: { inv: "edit", items: true }, staff: { inv: "edit", items: true },
        head_chef: { inv: "edit", items: true }, head_barista: { inv: "view", items: false }, reception: { inv: null, items: false }, housekeeping: { inv: null, items: false } };
      const expected = (role: string) => {
        const o = OLD[role], stock = { view: !!o.inv, edit: o.inv === "edit" };
        return { stock_kitchen: stock, stock_drinks: stock,
          ingredients_kitchen: { view: o.items && role !== "head_barista", edit: o.items && role !== "head_barista" },
          ingredients_drinks: { view: o.items && role !== "head_chef", edit: o.items && role !== "head_chef" } };
      };
      const family = async () => {
        const state = await loadState(db.db);
        return Object.fromEntries(GRID_ROLES.map(r => { const e = effectiveFrom(state, r); const ve = (x: { view: boolean; edit: boolean }) => ({ view: x.view, edit: x.edit }); // Build 11 adds acts; this compares the levels
        return [r, { stock_kitchen: ve(e.stock_kitchen), stock_drinks: ve(e.stock_drinks), ingredients_kitchen: ve(e.ingredients_kitchen), ingredients_drinks: ve(e.ingredients_drinks) }]; }));
      };
      const want = Object.fromEntries(GRID_ROLES.map(r => [r, expected(r)]));
      expect(await family()).toEqual(want); // the new code on the old rows (deployed before 061 runs)
      await db.client.exec(readFileSync(dir + "061_stock_areas.sql", "utf8"));
      await db.client.exec(readFileSync(dir + "061_stock_areas.sql", "utf8")); // idempotent
      expect(await family()).toEqual(want); // after 061
      const rows = (await db.client.query<any>(`SELECT b.name, a.area, a.level FROM access_bundle_areas a JOIN access_bundles b ON b.id = a.bundle_id WHERE b.builtin_key IS NULL AND (a.area LIKE 'stock_%' OR a.area LIKE 'ingredients_%' OR a.area LIKE 'inventory%') AND b.name IN ('Stock clerk', 'Chef extra', 'Bar view', 'Unused') ORDER BY 1, 2`)).rows.map((r: any) => `${r.name}:${r.area}:${r.level}`);
      expect(rows).toEqual(["Bar view:stock_drinks:view", "Bar view:stock_kitchen:view", "Chef extra:ingredients_kitchen:edit",
        "Stock clerk:ingredients_drinks:edit", "Stock clerk:ingredients_kitchen:edit", "Stock clerk:stock_drinks:edit", "Stock clerk:stock_kitchen:edit",
        "Unused:ingredients_drinks:edit", "Unused:ingredients_kitchen:edit"]);
      expect((await db.client.query<any>(`SELECT role, area, can_view, can_edit FROM role_area_access ORDER BY 1, 2`)).rows.map((r: any) => `${r.role}:${r.area}:${r.can_view}:${r.can_edit}`))
        .toEqual(["accountant:ingredients_drinks:true:true", "accountant:ingredients_kitchen:true:true", "accountant:stock_drinks:true:false", "accountant:stock_kitchen:true:false"]);
      // the ready-made bundles of migration 037 moved too
      expect((await db.client.query<any>(`SELECT count(*)::int AS n FROM access_bundle_areas WHERE area IN ('inventory', 'inventory_items')`)).rows[0].n).toBe(0);
      expect((await db.client.query<any>(`SELECT a.area, a.level FROM access_bundle_areas a JOIN access_bundles b ON b.id = a.bundle_id WHERE b.name = 'Kitchen and stock' AND a.area LIKE 'stock_%' ORDER BY 1`)).rows)
        .toEqual([{ area: "stock_drinks", level: "edit" }, { area: "stock_kitchen", level: "edit" }]);
      // a restore of a version saved before the split gives its old level on both departments
      expect((await import("../lib/access")).splitLevels({ inventory: "view", inventory_items: "edit", menu: "view" })).toEqual({ stock_kitchen: "view", stock_drinks: "view", ingredients_kitchen: "edit", ingredients_drinks: "edit", menu: "view" });
    } finally { await db.client.close(); }
  }, 180000);
});

// Before Build 10: Inventory (view and edit) for every café role; ingredients, waste and equipment for the supervisor, the
// head chef (kitchen only) and the head barista (drinks only); reception confined to the hotel. One difference on purpose:
// the old department check of POST /inventory/:id/adjust came after the branch that files a request, so a head chef could
// file a request on a drinks ingredient (and the head barista on a kitchen one); it now checks the department first.
describe("every built-in role: the same allowed and refused results as before, kitchen and drinks", () => {
  const ING_OLD: Record<string, ("kitchen" | "drinks")[]> = { admin: ["kitchen", "drinks"], supervisor: ["kitchen", "drinks"], head_chef: ["kitchen"], head_barista: ["drinks"] };
  const CAFE = ["admin", "accountant", "supervisor", "staff", "head_chef", "head_barista"];
  type Case = { name: string; call: (who: string, d: "kitchen" | "drinks") => Promise<{ status: number; body: any }>; allowed: (who: string, d: "kitchen" | "drinks") => boolean };
  const dep = (d: string) => (d === "kitchen" ? "kitchen" : "drink");
  const ingredients = (who: string, d: "kitchen" | "drinks") => (ING_OLD[who] ?? []).includes(d);
  const stock = (who: string) => CAFE.includes(who);
  const CASES: Case[] = [
    { name: "GET /inventory", call: (w) => api(w, "GET", "/inventory"), allowed: stock },
    { name: "GET /inventory/summary", call: (w) => api(w, "GET", "/inventory/summary?from=2027-01-12"), allowed: stock },
    { name: "GET /inventory/stock-log", call: (w, d) => api(w, "GET", `/inventory/stock-log?from=2027-01-12&itemId=${item[d]}`), allowed: stock },
    { name: "GET /waste", call: (w) => api(w, "GET", "/waste"), allowed: stock },
    { name: "GET /equipment", call: (w) => api(w, "GET", "/equipment"), allowed: stock },
    { name: "GET /inventory/requests", call: (w) => api(w, "GET", "/inventory/requests"), allowed: stock },
    { name: "GET /inventory/counts", call: (w) => api(w, "GET", "/inventory/counts"), allowed: stock },
    { name: "POST /inventory", call: (w, d) => api(w, "POST", "/inventory", { name: `New ${w} ${d}`, unit: "kg", department: dep(d), currentStock: 0 }), allowed: ingredients },
    { name: "PATCH /inventory/:id", call: (w, d) => api(w, "PATCH", `/inventory/${item[d]}`, { minStockLevel: 1 }), allowed: ingredients },
    { name: "PUT /inventory/:id/components", call: (w, d) => api(w, "PUT", `/inventory/${item[d]}/components`, { batchYield: 1, components: [] }), allowed: ingredients },
    { name: "POST /inventory/:id/adjust", call: (w, d) => api(w, "POST", `/inventory/${item[d]}/adjust`, { quantity: 1, reason: "test" }), allowed: ingredients },
    { name: "POST /waste", call: (w, d) => api(w, "POST", "/waste", { itemName: "Spilt", quantity: 1, unit: "kg", reason: "test", department: dep(d) }), allowed: ingredients },
    { name: "POST /equipment", call: (w, d) => api(w, "POST", "/equipment", { name: `Tray ${w}`, department: dep(d), quantity: 1 }), allowed: ingredients },
    { name: "POST /inventory/:id/count", call: (w, d) => api(w, "POST", `/inventory/${item[d]}/count`, { counted: 50 }), allowed: stock },
    { name: "DELETE /waste/:id", call: (w) => api(w, "DELETE", "/waste/999999"), allowed: (w) => w === "admin" },
    { name: "POST /inventory/requests/:id/approve", call: (w) => api(w, "POST", "/inventory/requests/999999/approve"), allowed: (w) => w === "admin" },
    { name: "POST /inventory/counts/:id/approve", call: (w) => api(w, "POST", "/inventory/counts/999999/approve", { reason: "x" }), allowed: (w) => w === "admin" },
  ];
  it("roles x routes x department", async () => {
    const wrong: string[] = [];
    for (const c of CASES) for (const who of ROLES) for (const d of ["kitchen", "drinks"] as const) {
      const r = await c.call(who, d);
      if (r.status >= 500) wrong.push(`${c.name} ${who} ${d}: ${r.status}`);
      const refused = r.status === 403;
      if (refused === c.allowed(who, d)) wrong.push(`${c.name} ${who} ${d}: ${r.status} ${JSON.stringify(r.body)?.slice(0, 120)}`);
    }
    expect(wrong).toEqual([]);
  }, 300000);
  it("the refusal names the department's area in plain words", async () => {
    expect((await api("head_chef", "PATCH", `/inventory/${item.drinks}`, { minStockLevel: 2 })).body.error).toBe("Your role cannot change drinks ingredients, waste or equipment. Ask the admin.");
    expect((await api("head_barista", "POST", "/waste", { itemName: "x", quantity: 1, unit: "kg", reason: "x", department: "kitchen" })).body.error).toBe("Your role cannot change kitchen ingredients, waste or equipment. Ask the admin.");
  });
  it("a role with both departments sees every row, as before", async () => {
    for (const who of CAFE) expect((await api(who, "GET", "/inventory")).body.map((i: any) => i.id).sort(), who).toEqual(expect.arrayContaining([item.kitchen, item.drinks]));
  });
});

describe("a head barista given the kitchen's areas", () => {
  let bundle = 0, supplier = 0;
  it("adds, edits and counts kitchen ingredients and raises kitchen stock requests and purchase bills", async () => {
    bundle = await bundleOf("Kitchen for the barista", { stock_kitchen: "edit", ingredients_kitchen: "edit" });
    await giveBundles("head_barista", [await std("head_barista"), bundle]);
    const add = await api("head_barista", "POST", "/inventory", { name: "Flour", unit: "kg", department: "kitchen", currentStock: 0 });
    expect(add.status, JSON.stringify(add.body)).toBe(201);
    expect((await api("head_barista", "PATCH", `/inventory/${add.body.id}`, { minStockLevel: 3 })).status).toBe(200);
    expect((await api("head_barista", "POST", `/inventory/${add.body.id}/count`, { counted: 10 })).status).toBe(201);
    const req = await api("head_barista", "POST", `/inventory/${item.kitchen}/adjust`, { quantity: 2, reason: "found a sack" });
    expect(req.status, JSON.stringify(req.body)).toBe(202);
    supplier = (await api("accountant", "POST", "/suppliers", { name: "Flour Mill", pan: "301234567", creditDays: 15 })).body.id;
    const bill = (billNumber: string, inventoryItemId: number) => ({ supplierId: supplier, pan: "301234567", billNumber, billDate: "2027-01-11", addsToStock: true, terms: "credit", creditDays: 15, lines: [{ inventoryItemId, quantity: 1, amount: 100 }] });
    const k = await api("head_barista", "POST", "/purchase-bills/requests", bill("FM-1", item.kitchen));
    expect(k.status, JSON.stringify(k.body)).toBe(201);
    expect(k.body.department).toBe("kitchen");
    expect((await api("head_barista", "POST", "/purchase-bills/requests", bill("FM-2", item.drinks))).body.department).toBe("bar");
    const mixed = await api("head_barista", "POST", "/purchase-bills/requests", { ...bill("FM-3", item.kitchen), lines: [{ inventoryItemId: item.kitchen, quantity: 1, amount: 100 }, { inventoryItemId: item.drinks, quantity: 1, amount: 100 }] });
    // mixed-dept-bills: a sender of both departments sends one bill with both (department "both")
    expect(mixed.status, JSON.stringify(mixed.body)).toBe(201);
    expect(mixed.body.department).toBe("both");
    // the admin's actions stay the admin's
    expect((await api("head_barista", "DELETE", `/inventory/${add.body.id}`)).status).toBe(403);
    expect((await api("head_barista", "POST", `/inventory/requests/${req.body.request.id}/approve`)).status).toBe(403);
    expect((await api("head_barista", "POST", `/purchase-bills/requests/${k.body.id}/approve`)).status).toBe(403);
    expect((await api("head_barista", "POST", "/inventory/counts/1/approve", { reason: "x" })).status).toBe(403);
    // the approval flow is unchanged: the admin approves the request and the stock moves
    const before = Number((await q(`SELECT current_stock FROM inventory_items WHERE id = ${item.kitchen}`))[0].current_stock);
    expect((await api("admin", "POST", `/inventory/requests/${req.body.request.id}/approve`)).status).toBe(200);
    expect(Number((await q(`SELECT current_stock FROM inventory_items WHERE id = ${item.kitchen}`))[0].current_stock)).toBe(before + 2);
    expect((await api("supervisor", "POST", `/purchase-bills/requests/${k.body.id}/reject`, { reason: "wrong supplier" })).status).toBe(200);
  });
  it("without the bundle she is back on drinks only (the default)", async () => {
    await giveBundles("head_barista", [await std("head_barista")]);
    expect((await api("head_barista", "PATCH", `/inventory/${item.kitchen}`, { minStockLevel: 4 })).status).toBe(403);
    expect((await api("head_barista", "POST", "/purchase-bills/requests", { supplierId: supplier, pan: "301234567", billNumber: "FM-9", billDate: "2027-01-11", addsToStock: true, terms: "credit", creditDays: 15, lines: [{ inventoryItemId: item.kitchen, quantity: 1, amount: 100 }] })).body.error).toMatch(/K Rice is not drinks stock/);
  });
});

describe("a head chef without kitchen stock; a role with neither department", () => {
  it("kitchen lists are empty or refused, drinks still work", async () => {
    const drinksOnly = await bundleOf("Drinks only", { stock_drinks: "edit", ingredients_drinks: "edit", dashboard: "view" });
    await giveBundles("head_chef", [drinksOnly]);
    expect((await api("head_chef", "GET", "/inventory")).body.map((i: any) => i.department)).toEqual(expect.not.arrayContaining(["kitchen"]));
    expect((await api("head_chef", "GET", "/inventory?department=kitchen")).body).toEqual([]);
    expect((await api("head_chef", "GET", "/inventory/requests?status=pending,approved")).body.every((r: any) => r.department !== "kitchen")).toBe(true);
    expect((await api("head_chef", "GET", "/waste")).body.every((w: any) => w.department !== "kitchen")).toBe(true);
    expect((await api("head_chef", "GET", "/equipment")).body.every((x: any) => x.department !== "kitchen")).toBe(true);
    expect((await api("head_chef", "GET", "/inventory/summary?from=2027-01-12&department=kitchen")).body.rows).toEqual([]);
    expect((await api("head_chef", "GET", `/inventory/stock-log?from=2027-01-12&itemId=${item.kitchen}`)).status).toBe(403);
    expect((await api("head_chef", "GET", "/inventory/count-status")).body.pending.every((c: any) => c.inventoryItemId !== item.kitchen)).toBe(true);
    expect((await api("head_chef", "POST", `/inventory/${item.kitchen}/count`, { counted: 50 })).status).toBe(403);
    expect((await api("head_chef", "POST", `/inventory/${item.drinks}/count`, { counted: 50 })).status).toBe(201);
    expect((await api("head_chef", "PATCH", `/inventory/${item.drinks}`, { minStockLevel: 5 })).status).toBe(200);
    const drinks = (await api("head_chef", "GET", "/inventory")).body;
    expect(drinks.some((i: any) => i.id === item.drinks)).toBe(true);
    await giveBundles("head_chef", [await std("head_chef")]);
  });
  it("neither department: the Inventory page's routes are refused with 403, never a 500", async () => {
    const posOnly = await bundleOf("Till only", { pos: "edit" });
    await giveBundles("staff", [posOnly]);
    for (const [m, p, b] of [["GET", "/inventory"], ["GET", "/inventory/summary?from=2027-01-12"], ["GET", "/waste"], ["GET", "/equipment"], ["GET", "/inventory/counts"],
      ["POST", `/inventory/${item.kitchen}/count`, { counted: 1 }], ["POST", "/waste", { itemName: "x", quantity: 1, unit: "kg", reason: "x", department: "drink" }]] as [string, string, unknown?][])
      expect([p, (await api("staff", m, p, b)).status]).toEqual([p, 403]);
    await giveBundles("staff", [await std("staff")]);
  });
});

describe("suggestions name the department", () => {
  it("the head barista's default access suggests kitchen ingredients for the kitchen stock page, nothing for drinks", async () => {
    const { recommendationsFor, accessOf, clearAccessCache } = await import("../lib/access");
    clearAccessCache();
    const recs = recommendationsFor("head_barista", await accessOf("head_barista")).filter(r => r.forArea.startsWith("stock_"));
    expect(recs.map(r => `${r.forArea}->${r.area}`)).toContain("stock_kitchen->ingredients_kitchen");
    expect(recs.map(r => r.area)).not.toContain("ingredients_drinks");
  });
});

// small-hardening-2: the Waste Log is paged (Load more) and the exports get every entry; the old call keeps its newest 200
describe("the Waste Log in pages", () => {
  it("?limit=&offset= pages one department, ?all=1 is everything, no parameters the newest 200 as before", async () => {
    await ctx.client.exec(`
      INSERT INTO waste_logs (item_name, quantity, unit, reason, department, created_at)
        SELECT 'K page ' || g, 1, 'kg', 'test', 'kitchen', TIMESTAMPTZ '2026-12-01 00:00+00' + g * INTERVAL '1 minute' FROM generate_series(1, 250) g;
      INSERT INTO waste_logs (item_name, quantity, unit, reason, department, created_at)
        SELECT 'D page ' || g, 1, 'L', 'test', 'drink', TIMESTAMPTZ '2026-12-01 00:00+00' + g * INTERVAL '1 minute' FROM generate_series(1, 30) g;`);
    const kitchenAll = (await q(`SELECT id FROM waste_logs WHERE department = 'kitchen' ORDER BY created_at DESC, id DESC`)).map(r => r.id);
    expect((await api("admin", "GET", "/waste")).body).toHaveLength(200);
    const p1 = await api("admin", "GET", "/waste?department=kitchen&limit=100");
    const p2 = await api("admin", "GET", "/waste?department=kitchen&limit=100&offset=100");
    const p3 = await api("admin", "GET", "/waste?department=kitchen&limit=100&offset=200");
    expect([...p1.body, ...p2.body, ...p3.body].map((w: any) => w.id)).toEqual(kitchenAll);
    expect(p3.body.length).toBeLessThan(100); // the last page is short, so Load more goes away
    const all = await api("admin", "GET", "/waste?department=kitchen&all=1");
    expect(all.body.map((w: any) => w.id)).toEqual(kitchenAll);
    expect(all.body.length).toBeGreaterThan(200); // more than the old cap: the export is complete
    expect((await api("admin", "GET", "/waste?department=drink&all=1")).body.every((w: any) => w.department === "drink")).toBe(true);
    expect((await api("admin", "GET", "/waste?limit=0")).status).toBe(400);
    expect((await api("admin", "GET", "/waste?limit=10&offset=-1")).status).toBe(400);
  });
});

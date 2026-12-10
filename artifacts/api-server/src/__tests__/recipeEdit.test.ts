// Owner, 2026-12-10: the menu item's Recipes dialog changes an ingredient's quantity and waste in place through
// PATCH /menu-items/:id/recipes/:ingredientId (the menu edit area, as before); the costing follows.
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

import { usersTable, menuItemsTable, menuCategoriesTable, inventoryItemsTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
let sign: () => void = () => {};
const setNow = (day: string, hh: string) => { vi.setSystemTime(new Date(`${day}T${hh}:00Z`)); sign(); };
const ids: Record<string, number> = {};
async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  ctx = await freshDb();
  const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
  for (const f of readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f)).sort()) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  const users: [string, number][] = [];
  for (const [name, role] of [["admin", "admin"], ["staff", "staff"], ["sita", "staff"]]) { const [u] = await ctx.db.insert(usersTable).values({ username: name, passwordHash: "x", role }).returning(); users.push([name, u.id]); }
  sign = () => { for (const [name, id] of users) tokens[name] = signToken({ id, username: name, role: name === "admin" ? "admin" : "staff", tokenVersion: 0 }); };
  setNow("2026-12-16", "04:00");
  const [coffee] = await ctx.db.insert(menuCategoriesTable).values({ name: "Coffee", revenueKind: "beverage" }).returning();
  [{ id: ids.latte }] = await ctx.db.insert(menuItemsTable).values({ name: "Latte", price: "200", categoryId: coffee.id }).returning();
  [{ id: ids.milk }] = await ctx.db.insert(inventoryItemsTable).values({ name: "D Milk", unit: "ml", department: "drink", currentStock: "5000", costPerUnit: "0.1" }).returning();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 120_000);
afterAll(async () => { server?.close(); vi.useRealTimers(); });

const path = () => `/menu-items/${ids.latte}/recipes/${ids.milk}`;
const recipe = async () => ((await ctx.client.query(`SELECT quantity_required, waste_quantity FROM recipes WHERE menu_item_id = ${ids.latte}`)) as any).rows[0];
const cost = async () => (await api("admin", "GET", `/menu-items/${ids.latte}/costing`)).body.totalCost;

describe("Recipes dialog: change a quantity in place", () => {
  it("the quantity, the waste, or both change on the same row; the costing follows", async () => {
    expect((await api("admin", "POST", `/menu-items/${ids.latte}/recipes`, { inventoryItemId: ids.milk, quantityRequired: 150, wasteQuantity: 10 })).status).toBe(201);
    expect(await cost()).toBeCloseTo(16); // (150 + 10) x 0.1
    const q = await api("admin", "PATCH", path(), { quantityRequired: 180 });
    expect(q.status, JSON.stringify(q.body)).toBe(200);
    expect(q.body).toMatchObject({ ingredientName: "D Milk", unit: "ml" });
    expect(await recipe()).toEqual({ quantity_required: "180.0000", waste_quantity: "10.000" }); // the waste stays
    expect((await api("admin", "PATCH", path(), { wasteQuantity: 0 })).status).toBe(200);
    expect(await recipe()).toEqual({ quantity_required: "180.0000", waste_quantity: "0.000" });
    expect((await api("admin", "PATCH", path(), { quantityRequired: 200, wasteQuantity: 5 })).status).toBe(200);
    expect(await cost()).toBeCloseTo(20.5);
  });
  it("refuses a negative or missing amount, an ingredient not on the recipe, and a role without menu edit", async () => {
    expect((await api("admin", "PATCH", path(), { quantityRequired: -1 })).body.error).toBe("The quantity is 0 or more.");
    expect((await api("admin", "PATCH", path(), { wasteQuantity: "abc" })).body.error).toBe("The waste quantity is 0 or more.");
    expect((await api("admin", "PATCH", path(), {})).status).toBe(400);
    expect((await api("admin", "PATCH", `/menu-items/${ids.latte}/recipes/99999`, { quantityRequired: 1 })).status).toBe(404);
    expect((await api("staff", "PATCH", path(), { quantityRequired: 1 })).status).toBe(403);
    expect(await recipe()).toEqual({ quantity_required: "200.0000", waste_quantity: "5.000" });
  });
});

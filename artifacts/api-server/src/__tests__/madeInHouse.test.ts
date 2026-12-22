// Build 16 (owner's brief 2026-12-21): ingredients made from other ingredients need no supplier. inventory_items.made_in_house
// (migration 068): saving a recipe sets it, PATCH /inventory/:id/made-in-house sets or clears it (refused while a recipe is
// there), Suppliers' "No supplier linked" leaves out made-in-house and recipe items, GET /inventory says which have a recipe.
// The department rule is the recipe's (deptAllowed on "ingredients"), and 068 marks the items that already had a recipe.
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
import { usersTable, inventoryItemsTable, ingredientSuppliersTable, suppliersTable } from "@workspace/db";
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
const unmapped = async () => ((await api("admin", "GET", "/ingredient-suppliers/unmapped")).body as any[]).map(x => x.name).sort();
// the activity line is written after the answer: wait (up to 3 s) until the newest line is the one expected, else return it as it is
const lastWhat = async (like: string, expected?: string) => {
  let row: any;
  for (let i = 0; i < 60; i++) {
    row = (await q(`SELECT what, page FROM activity_log WHERE what LIKE '${like}' ORDER BY id DESC LIMIT 1`))[0];
    if (row && (!expected || row.what === expected)) return row;
    await new Promise(r => setTimeout(r, 50));
  }
  return row;
};

describe("made in-house ingredients need no supplier", () => {
  beforeAll(async () => {
    ctx = await freshDb();
    holder.db = ctx.db;
    const { signToken } = await import("../lib/auth");
    for (const [username, role] of [["admin", "admin"], ["chef", "head_chef"], ["barista", "head_barista"], ["staff", "staff"], ["sup", "supervisor"]]) {
      const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
      tokens[username] = signToken({ id: u.id, username, role, tokenVersion: 0 });
    }
    for (const [k, name, dept] of [["flour", "K Flour", "kitchen"], ["tomato", "K Tomato", "kitchen"], ["sauce", "K Tomato sauce", "kitchen"], ["paste", "K Garlic paste", "kitchen"],
      ["milk", "D Milk", "drink"], ["syrup", "D Sugar syrup", "drink"], ["beans", "D Beans", "drink"]] as const) {
      const [r] = await ctx.db.insert(inventoryItemsTable).values({ name, unit: "g", department: dept, currentStock: "10" }).returning();
      ids[k] = r.id;
    }
    const [s] = await ctx.db.insert(suppliersTable).values({ name: "Bhat Bhateni", pan: "123456789", createdBy: "test" }).returning();
    await ctx.db.insert(ingredientSuppliersTable).values({ inventoryItemId: ids.beans, supplierId: s.id, isPreferred: true, createdBy: "test" });
    const { default: app } = await import("../app");
    await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  }, 180000);
  afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); });

  it("No supplier linked lists every bought item without a supplier (a linked one is left out)", async () => {
    expect(await unmapped()).toEqual(["D Milk", "D Sugar syrup", "K Flour", "K Garlic paste", "K Tomato", "K Tomato sauce"]);
  });

  it("saving a recipe marks the item made in-house, in the same save; it leaves the list; GET /inventory says it has a recipe", async () => {
    const r = await api("chef", "PUT", `/inventory/${ids.sauce}/components`, { batchYield: 1000, components: [{ childItemId: ids.tomato, quantity: 800 }] });
    expect(r.status).toBe(200);
    expect(r.body.madeInHouse).toBe(true);
    expect(await unmapped()).not.toContain("K Tomato sauce");
    const inv = (await api("chef", "GET", "/inventory")).body as any[];
    expect(inv.find(i => i.id === ids.sauce)).toMatchObject({ madeInHouse: true, hasRecipe: true });
    expect(inv.find(i => i.id === ids.tomato)).toMatchObject({ madeInHouse: false, hasRecipe: false });
  });

  it("marking by hand: the item leaves the list, the activity line says so; unmarking brings it back", async () => {
    let r = await api("chef", "PATCH", `/inventory/${ids.paste}/made-in-house`, { value: true });
    expect(r.status).toBe(200);
    expect(r.body.madeInHouse).toBe(true);
    expect(await unmapped()).not.toContain("K Garlic paste");
    expect(await lastWhat("Marked %", "Marked Garlic paste as made in-house")).toEqual({ what: "Marked Garlic paste as made in-house", page: "ingredients_kitchen" });
    r = await api("chef", "PATCH", `/inventory/${ids.paste}/made-in-house`, { value: false });
    expect(r.status).toBe(200);
    expect(await unmapped()).toContain("K Garlic paste");
    expect(await lastWhat("Marked %", "Marked Garlic paste as bought from suppliers")).toEqual({ what: "Marked Garlic paste as bought from suppliers", page: "ingredients_kitchen" });
  });

  it("unmarking an item that still has a recipe is refused in plain words; removing the recipe keeps the mark until it is cleared", async () => {
    let r = await api("chef", "PATCH", `/inventory/${ids.sauce}/made-in-house`, { value: false });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe("Tomato sauce is made from other ingredients. Remove its recipe first, then mark it as bought.");
    r = await api("chef", "PUT", `/inventory/${ids.sauce}/components`, { batchYield: 1, components: [] });
    expect(r.body.madeInHouse).toBe(true);
    expect(await unmapped()).not.toContain("K Tomato sauce");
    expect((await api("chef", "PATCH", `/inventory/${ids.sauce}/made-in-house`, { value: false })).status).toBe(200);
    expect(await unmapped()).toContain("K Tomato sauce");
  });

  it("the department rule: the head chef marks kitchen items only, the head barista drinks only, staff neither; the supervisor both", async () => {
    expect((await api("chef", "PATCH", `/inventory/${ids.syrup}/made-in-house`, { value: true })).status).toBe(403);
    expect((await api("barista", "PATCH", `/inventory/${ids.flour}/made-in-house`, { value: true })).status).toBe(403);
    expect((await api("staff", "PATCH", `/inventory/${ids.syrup}/made-in-house`, { value: true })).status).toBe(403);
    expect((await api("barista", "PATCH", `/inventory/${ids.syrup}/made-in-house`, { value: true })).status).toBe(200);
    expect((await api("sup", "PATCH", `/inventory/${ids.flour}/made-in-house`, { value: true })).status).toBe(200);
    expect((await api("sup", "PATCH", `/inventory/${ids.flour}/made-in-house`, { value: false })).status).toBe(200);
    expect(await unmapped()).toEqual(["D Milk", "K Flour", "K Garlic paste", "K Tomato", "K Tomato sauce"]);
  });

  it("a value that is not true or false, or an item that does not exist, is refused", async () => {
    expect((await api("admin", "PATCH", `/inventory/${ids.milk}/made-in-house`, { value: "yes" })).status).toBe(400);
    expect((await api("admin", "PATCH", `/inventory/999999/made-in-house`, { value: true })).status).toBe(404);
  });
});

describe("migration 068 on a database as it was after 067", () => {
  it("adds the column and marks every item that has a recipe, and nothing else; twice changes nothing", async () => {
    const db = await freshDb();
    try {
      const rows = async (s: string) => ((await db.client.query(s)) as any).rows as any[];
      await db.client.exec("ALTER TABLE inventory_items DROP COLUMN made_in_house");
      await db.client.exec(`INSERT INTO inventory_items (name, unit, department, current_stock) VALUES
        ('K Tomato', 'g', 'kitchen', 0), ('K Tomato sauce', 'g', 'kitchen', 0), ('D Milk', 'ml', 'drink', 0), ('D Cold brew', 'ml', 'drink', 0), ('D Beans', 'g', 'drink', 0)`);
      await db.client.exec(`INSERT INTO ingredient_components (parent_item_id, child_item_id, quantity)
        SELECT p.id, c.id, 1 FROM inventory_items p, inventory_items c WHERE (p.name, c.name) IN (('K Tomato sauce', 'K Tomato'), ('D Cold brew', 'D Beans'), ('D Cold brew', 'D Milk'))`);
      const sql = readFileSync(dir + "068_made_in_house.sql", "utf8");
      await db.client.exec(sql);
      await db.client.exec(sql);
      expect(await rows("SELECT name FROM inventory_items WHERE made_in_house ORDER BY name")).toEqual([{ name: "D Cold brew" }, { name: "K Tomato sauce" }]);
      // the proof queries in the file's header
      expect((await rows("SELECT count(*)::int AS n FROM inventory_items WHERE made_in_house"))[0].n).toBe((await rows("SELECT count(DISTINCT parent_item_id)::int AS n FROM ingredient_components"))[0].n);
      expect((await rows("SELECT count(*)::int AS n FROM inventory_items i WHERE NOT i.made_in_house AND EXISTS (SELECT 1 FROM ingredient_components c WHERE c.parent_item_id = i.id)"))[0].n).toBe(0);
      expect(await rows("SELECT is_nullable, column_default FROM information_schema.columns WHERE table_name = 'inventory_items' AND column_name = 'made_in_house'")).toEqual([{ is_nullable: "NO", column_default: "false" }]);
    } finally { await db.client.close(); }
  }, 120000);
});

// Build 12: the sentences each page writes to activity_log, page by page (PGlite + every migration + the real routes).
// One request = at most one line; a request refused by its checks (400, 404, 409) writes none.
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
vi.mock("../lib/ingredientUsage", async (importOriginal) => ({ ...(await importOriginal<any>()), expandRecipeLines: async () => [] }));

import { usersTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
const MIGS = readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f) && f >= "013").sort();
const ROLES = ["admin", "accountant", "supervisor", "staff", "head_chef", "head_barista", "reception"];
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
export const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
let mark = 0;
async function api(who: string, method: string, path: string, body?: unknown) {
  vi.setSystemTime(new Date(Date.now() + 2100));
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
// the lines written since the last call (written after each response: wait a moment)
async function since() {
  await new Promise(r => setTimeout(r, 120));
  const rows = await q(`SELECT id, username, page, action, outcome, what FROM activity_log WHERE id > ${mark} ORDER BY id`);
  if (rows.length) mark = Number(rows[rows.length - 1].id);
  return rows.map(r => `${r.username} · ${r.page} · ${r.action} · ${r.what}`);
}
const ok = (r: { status: number; body: any }) => { expect(r.status, JSON.stringify(r.body)).toBeLessThan(300); return r.body; };

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-12T06:00:00Z"));
  ctx = await freshDb();
  for (const f of MIGS) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const role of ROLES) {
    const [u] = await ctx.db.insert(usersTable).values({ username: `ap_${role}`, passwordHash: "x", role }).returning();
    tokens[role] = signToken({ id: u.id, username: u.username, role, tokenVersion: 0 });
  }
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  await since();
}, 300000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); }, 120000);

describe("Menu", () => {
  it("categories, items, price, sold out, recipes, retire and bring back", async () => {
    const cat = ok(await api("admin", "POST", "/menu-categories", { name: "Coffee" }));
    ok(await api("admin", "PATCH", `/menu-categories/${cat.id}`, { name: "Hot coffee" }));
    const cap = ok(await api("admin", "POST", "/menu-items", { name: "Cappuccino", price: 220, categoryId: cat.id }));
    const lat = ok(await api("admin", "POST", "/menu-items", { name: "Latte", price: 250, categoryId: cat.id }));
    ok(await api("admin", "PATCH", `/menu-items/${cap.id}`, { price: 240 }));
    ok(await api("staff", "PATCH", `/menu-items/${cap.id}`, { isAvailable: false }));
    const [beans] = await q(`INSERT INTO inventory_items (name, unit, department, current_stock) VALUES ('D Coffee beans', 'g', 'drink', 1000) RETURNING id`);
    ok(await api("admin", "POST", `/menu-items/${cap.id}/recipes`, { inventoryItemId: beans.id, quantityRequired: 18 }));
    ok(await api("admin", "PATCH", `/menu-items/${cap.id}/recipes/${beans.id}`, { quantityRequired: 20 }));
    ok(await api("admin", "DELETE", `/menu-items/${cap.id}/recipes/${beans.id}`));
    ok(await api("admin", "POST", `/menu-items/${lat.id}/retire`, { replacementId: cap.id, reason: "seasonal" }));
    ok(await api("admin", "POST", `/menu-items/${lat.id}/restore`));
    ok(await api("admin", "DELETE", `/menu-items/${lat.id}`));
    expect((await api("admin", "PATCH", `/menu-items/${cap.id}`, {})).status).toBe(400);
    expect(await since()).toEqual([
      "ap_admin · menu · add · Added menu category Coffee",
      "ap_admin · menu · change · Changed menu category Hot coffee: name Coffee to Hot coffee",
      "ap_admin · menu · add · Added menu item Cappuccino at Rs 220 in Hot coffee",
      "ap_admin · menu · add · Added menu item Latte at Rs 250 in Hot coffee",
      "ap_admin · menu · change · Changed the price of Cappuccino from Rs 220 to Rs 240",
      "ap_staff · menu · change · Marked Cappuccino sold out",
      "ap_admin · menu · add · Set Coffee beans in the recipe of Cappuccino: 18 g",
      "ap_admin · menu · change · Changed Coffee beans in the recipe of Cappuccino: quantity 18 g to 20 g",
      "ap_admin · menu · delete · Removed Coffee beans from the recipe of Cappuccino",
      "ap_admin · menu · menu_retire · Retired Latte, replaced by Cappuccino (seasonal)",
      "ap_admin · menu · menu_retire · Brought back Latte to the menu",
      "ap_admin · menu · delete · Deleted menu item Latte (never sold)",
    ]);
  });
});

describe("Inventory and stock", () => {
  it("ingredients, stock changes, requests, counts, waste and equipment", async () => {
    const milk = ok(await api("admin", "POST", "/inventory", { name: "Full-cream milk", unit: "l", department: "kitchen", currentStock: 10, costPerUnit: 120 }));
    expect((await api("admin", "POST", "/inventory", { name: "x" })).status).toBe(400);
    ok(await api("admin", "PATCH", `/inventory/${milk.id}`, { costPerUnit: 130, minStockLevel: 2 }));
    ok(await api("admin", "POST", `/inventory/${milk.id}/adjust`, { quantity: -2, reason: "spilt" }));
    const rq = ok(await api("head_chef", "POST", `/inventory/${milk.id}/adjust`, { quantity: 3, reason: "found a crate" }));
    ok(await api("admin", "POST", `/inventory/requests/${rq.request.id}/approve`));
    ok(await api("head_chef", "POST", `/inventory/${milk.id}/count`, { counted: 11 }));
    ok(await api("head_chef", "POST", "/waste", { inventoryItemId: milk.id, itemName: milk.name, quantity: 1, unit: "l", reason: "sour", department: "kitchen" }));
    const pot = ok(await api("head_chef", "POST", "/equipment", { name: "Stock pot", department: "kitchen", quantity: 2 }));
    ok(await api("head_chef", "PATCH", `/equipment/${pot.id}`, { quantity: 3 }));
    ok(await api("admin", "DELETE", `/equipment/${pot.id}`));
    expect(await since()).toEqual([
      "ap_admin · ingredients_kitchen · add · Added ingredient Full-cream milk (kitchen) with 10 l in stock",
      "ap_admin · ingredients_kitchen · change · Changed ingredient Full-cream milk: cost per unit Rs 120 to Rs 130, minimum stock none to 2 l",
      "ap_admin · stock_kitchen · stock_direct_adjust · Changed the stock of Full-cream milk by -2 l to 8 l (spilt)",
      `ap_head_chef · stock_kitchen · change · Asked to change the stock of Full-cream milk by +3 l (stock request #${rq.request.id}: found a crate)`,
      `ap_admin · stock_kitchen · approve · Approved stock request #${rq.request.id}: Full-cream milk +3 l to 11 l, asked by ap_head_chef`,
      "ap_head_chef · stock_kitchen · add · Counted Full-cream milk: 11 l (no difference)",
      "ap_head_chef · ingredients_kitchen · add · Logged waste: 1 l of Full-cream milk (sour)",
      "ap_head_chef · ingredients_kitchen · add · Added equipment Stock pot (quantity 2)",
      "ap_head_chef · ingredients_kitchen · change · Changed equipment Stock pot: quantity 2 to 3",
      "ap_admin · ingredients_kitchen · delete · Deleted equipment Stock pot",
    ]);
  });
});

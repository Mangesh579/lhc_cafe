// QA on a copy of production, 2026-12-02: a discount sent with a new order is checked like the discount route
// (a number from 0 to the bill), and a non-numeric order id answers 400, not 500. PGlite + the real app.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import type { AddressInfo } from "node:net";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});

import { usersTable, menuCategoriesTable, menuItemsTable, cafeTablesTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "", token = "", latte = 0, tableId = 0;
const call = async (method: string, path: string, body?: unknown) => {
  const r = await fetch(`${base}${path}`, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
};

beforeAll(async () => {
  ctx = await freshDb();
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  const [u] = await ctx.db.insert(usersTable).values({ username: "admin", passwordHash: "x", role: "admin" }).returning();
  token = signToken({ id: u.id, username: "admin", role: "admin", tokenVersion: 0 });
  const [cat] = await ctx.db.insert(menuCategoriesTable).values({ name: "Coffee" }).returning();
  [{ id: latte }] = await ctx.db.insert(menuItemsTable).values({ name: "Latte", price: "250", categoryId: cat.id }).returning();
  [{ id: tableId }] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 7, token: "t7", isOccupied: true }).returning();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 120000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); });

describe("discount sent with a new order", () => {
  it.each([[-50], ["abc"], [251]])("refuses %s", async (discountAmount) => {
    const r = await call("POST", "/orders", { tableId, discountAmount, items: [{ menuItemId: latte, quantity: 1 }] });
    expect(r.status).toBe(400);
  });
  it("refuses a discount with a new order (item-discounts: given at payment, with a reason)", async () => {
    const r = await call("POST", "/orders", { tableId, discountAmount: 50, items: [{ menuItemId: latte, quantity: 1 }] });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/Give discounts when the bill is paid/);
  });
});

describe("an id in the path that is not a number", () => {
  it.each([["GET", "/orders/abc"], ["PATCH", "/orders/abc/payment"], ["POST", "/orders/1x/print-log"], ["GET", "/stays/abc"], ["PATCH", "/expenses/abc"], ["PATCH", "/inventory/abc"], ["GET", "/receivables/customers/abc"]])("%s %s answers 400", async (method, path) => {
    expect((await call(method, path, method === "GET" ? undefined : {})).status).toBe(400);
  });
});

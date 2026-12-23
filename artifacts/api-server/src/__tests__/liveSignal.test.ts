// fix-speed-2 (owner, 2026-12-23): the Orders page reloads its list only when GET /live-signal?orders=1 says the list
// changed (plus a 30 s safety refresh). Every kind of order change must move that fingerprint, whoever makes it, and
// the old /orders-signal and /table-requests stay as they were for devices on an older build. PGlite + the real app.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import type { AddressInfo } from "node:net";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});

// the menu items here have no recipe; the KOT cancel reads recipes outside its transaction, which PGlite (one connection) cannot serve (as accessStage3.test.ts)
vi.mock("../lib/ingredientUsage", async (importOriginal) => ({ ...(await importOriginal<any>()), expandRecipeLines: async () => [] }));

import { usersTable, menuCategoriesTable, menuItemsTable, cafeTablesTable, ordersTable, tableRequestsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { freshDb } from "./pgliteDb";

let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
let latte = 0, tea = 0, t5 = 0, t6 = 0;

const api = async (role: string, method: string, path: string, body?: unknown) => {
  const r = await fetch(`${base}${path}`, { method, headers: { Authorization: `Bearer ${tokens[role]}`, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
};
const ok = async (role: string, method: string, path: string, body?: unknown) => {
  const r = await api(role, method, path, body);
  if (r.status >= 300) throw new Error(`${method} ${path} -> ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};
// what the Orders page on the admin's device sees
const signal = async () => (await ok("admin", "GET", "/live-signal?orders=1")).activeOrders as string;
// a change moves the fingerprint; a second read with nothing changed does not
const moves = async (change: () => Promise<unknown>) => {
  const before = await signal();
  expect(await signal()).toBe(before);
  await change();
  const after = await signal();
  expect(after).not.toBe(before);
};

beforeAll(async () => {
  ctx = await freshDb();
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const role of ["admin", "supervisor", "staff", "reception"]) {
    const [u] = await ctx.db.insert(usersTable).values({ username: role, passwordHash: "x", role }).returning();
    tokens[role] = signToken({ id: u.id, username: role, role, tokenVersion: 0 });
  }
  const [cat] = await ctx.db.insert(menuCategoriesTable).values({ name: "Coffee" }).returning();
  const items = await ctx.db.insert(menuItemsTable).values([{ name: "Latte", price: "250", categoryId: cat.id }, { name: "Tea", price: "100", categoryId: cat.id }]).returning();
  [latte, tea] = items.map((i: any) => i.id);
  const tables = await ctx.db.insert(cafeTablesTable).values([{ tableNumber: 5, token: "t5", isOccupied: true }, { tableNumber: 6, token: "t6" }]).returning();
  [t5, t6] = tables.map((t: any) => t.id);
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 120000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); });

describe("GET /live-signal", () => {
  let orderId = 0;

  it("answers both chimes in one call, the same as the old routes, and the fingerprint only when asked", async () => {
    const o = await ok("staff", "POST", "/orders", { tableId: t5, items: [{ menuItemId: latte, quantity: 1 }] });
    orderId = o.id;
    await ctx.db.insert(tableRequestsTable).values({ tableId: t5, requestType: "waiter", status: "pending" });
    const live = await ok("staff", "GET", "/live-signal");
    expect(live.kots).toEqual(await ok("staff", "GET", "/orders-signal"));
    expect(live.tableRequests).toEqual(await ok("staff", "GET", "/table-requests"));
    expect(live.kots).toEqual([{ id: orderId, kot: 1 }]);
    expect(live).not.toHaveProperty("activeOrders");
    expect(typeof (await signal())).toBe("string");
  });

  it("has the same access as the routes it replaces (reception is refused)", async () => {
    expect((await api("reception", "GET", "/live-signal")).status).toBe(403);
    expect((await api("reception", "GET", "/orders-signal")).status).toBe(403);
  });

  it("moves on a new order and on a new KOT", async () => {
    await moves(() => ok("staff", "POST", "/orders", { tableId: t6, items: [{ menuItemId: tea, quantity: 2 }] }));
    await moves(() => ok("staff", "POST", "/orders", { tableId: t5, items: [{ menuItemId: tea, quantity: 1 }] })); // a second KOT on order 1
  });

  it("moves on a status change", async () => {
    await moves(() => ok("staff", "PATCH", `/orders/${orderId}/status`, { status: "preparing" }));
    await moves(() => ok("staff", "PATCH", `/orders/${orderId}/status`, { status: "ready" }));
  });

  it("moves on an edit: notes, the table, an item taken off, a KOT cancelled, a discount", async () => {
    await moves(() => ok("staff", "PATCH", `/orders/${orderId}/notes`, { notes: "less sugar" }));
    const [t7] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 7, token: "t7", isOccupied: true }).returning();
    await moves(() => ok("staff", "PATCH", `/orders/${orderId}/table`, { tableId: t7.id }));
    const full = await ok("admin", "GET", `/orders/${orderId}`);
    const teaLine = full.items.find((i: any) => i.menuItemId === tea);
    await moves(() => ok("admin", "POST", `/orders/${orderId}/items/${teaLine.id}/remove`, { quantity: 1, reason: "guest changed mind", wasMade: false }));
    const o2 = await ok("staff", "POST", "/orders", { tableId: t7.id, items: [{ menuItemId: tea, quantity: 1 }] });
    expect(o2.id).toBe(orderId);
    await moves(() => ok("admin", "POST", `/orders/${orderId}/kots/${o2.kotNumber}/cancel`, { reason: "entered twice" }));
    // a discount last: items cannot come off a discounted bill
    await moves(() => ok("supervisor", "PATCH", `/orders/${orderId}/discount`, { discountPercent: 10, comment: "regular" }));
  });

  it("moves on a payment, and on cancelling (voiding) a bill", async () => {
    const o = await ok("staff", "POST", "/orders", { tableId: t6, items: [{ menuItemId: latte, quantity: 1 }] });
    await moves(() => ok("staff", "PATCH", `/orders/${o.id}/payment`, { paymentStatus: "paid", payments: [{ mode: "nabil_qr", amount: Number(o.totalAmount) }] }));
    const c = await ok("staff", "POST", "/orders", { tableId: t6, items: [{ menuItemId: tea, quantity: 1 }] });
    await moves(() => ok("admin", "PATCH", `/orders/${c.id}/cancel`, { reason: "duplicate entered by mistake" }));
  });

  it("moves when another device changes an order, and when an order is changed outside the order routes", async () => {
    // the admin's Orders page is the watcher; the supervisor's till makes the change
    await moves(() => ok("supervisor", "PATCH", `/orders/${orderId}/status`, { status: "served" }));
    // a stay, a QR order, receivables or a job write the table directly: the fingerprint follows the data, not the route
    await moves(() => ctx.db.update(ordersTable).set({ notes: "changed by another part of the app" }).where(eq(ordersTable.id, orderId)));
  });

  it("does not move when nothing on the list changed", async () => {
    const a = await signal();
    await ok("staff", "GET", "/orders?active=1");
    await ctx.db.insert(tableRequestsTable).values({ tableId: t6, requestType: "bill", status: "pending" }); // a chime, not an order
    expect(await signal()).toBe(a);
  });
});

// Owner, 2026-11-30 (migration 031): a sold menu item is retired with a replacement (admin only) and old bills keep it;
// single items come off an unpaid order (admin, supervisor, head barista; only the admin empties a KOT), with
// "was it already made?" deciding stock back or waste. PGlite + the real app.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import type { AddressInfo } from "node:net";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});

import { usersTable, menuCategoriesTable, menuItemsTable, inventoryItemsTable, recipesTable, cafeTablesTable, wasteLogsTable, ordersTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { freshDb } from "./pgliteDb";

let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
let latte = 0, tea = 0, cake = 0, beans = 0, tableId = 0;

const call = async (role: string, method: string, path: string, body?: unknown) => {
  const r = await fetch(`${base}${path}`, { method, headers: { Authorization: `Bearer ${tokens[role]}`, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
};
const stock = async () => parseFloat(String((await ctx.db.select().from(inventoryItemsTable).where(eq(inventoryItemsTable.id, beans)))[0].currentStock));
const order = (lines: [number, number][]) => call("staff", "POST", "/orders", { tableId, items: lines.map(([menuItemId, quantity]) => ({ menuItemId, quantity })) });

beforeAll(async () => {
  ctx = await freshDb();
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const role of ["admin", "supervisor", "head_barista", "staff", "accountant"]) {
    const [u] = await ctx.db.insert(usersTable).values({ username: role, passwordHash: "x", role }).returning();
    tokens[role] = signToken({ id: u.id, username: role, role, tokenVersion: 0 });
  }
  const [cat] = await ctx.db.insert(menuCategoriesTable).values({ name: "Coffee" }).returning();
  const [b] = await ctx.db.insert(inventoryItemsTable).values({ name: "Beans", unit: "kg", currentStock: "10", costPerUnit: "2000", department: "drink" }).returning();
  beans = b.id;
  const items = await ctx.db.insert(menuItemsTable).values([
    { name: "Latte", price: "250", categoryId: cat.id }, { name: "Tea", price: "100", categoryId: cat.id }, { name: "Cake", price: "300", categoryId: cat.id },
  ]).returning();
  [latte, tea, cake] = items.map((i: any) => i.id);
  await ctx.db.insert(recipesTable).values({ menuItemId: latte, inventoryItemId: beans, quantityRequired: "0.018", wasteQuantity: "0.002" });
  const [t] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 5, token: "t5", isOccupied: true }).returning();
  tableId = t.id;
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 120000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); });

describe("removing items from an unpaid order", () => {
  let orderId = 0, kot1Latte = 0, kot1Tea = 0, kot2Cake = 0;

  it("places two KOTs on one bill", async () => {
    const a = await order([[latte, 3], [tea, 1]]);
    expect(a.status).toBe(201);
    orderId = a.body.id;
    const b = await order([[cake, 1]]);
    expect([b.body.id, b.body.kotNumber]).toEqual([orderId, 2]);
    const items = b.body.items as any[];
    kot1Latte = items.find(i => i.menuItemId === latte).id; kot1Tea = items.find(i => i.menuItemId === tea).id; kot2Cake = items.find(i => i.menuItemId === cake).id;
    expect(await stock()).toBeCloseTo(10 - 3 * 0.02, 6); // 0.018 used + 0.002 prep waste per latte
  });

  it("refuses staff, a missing reason and a missing 'was it made'", async () => {
    expect((await call("staff", "POST", `/orders/${orderId}/items/${kot1Latte}/remove`, { quantity: 1, reason: "x", wasMade: false })).status).toBe(403);
    expect((await call("accountant", "POST", `/orders/${orderId}/items/${kot1Latte}/remove`, { quantity: 1, reason: "x", wasMade: false })).status).toBe(403);
    expect((await call("supervisor", "POST", `/orders/${orderId}/items/${kot1Latte}/remove`, { quantity: 1, wasMade: false })).status).toBe(400);
    expect((await call("supervisor", "POST", `/orders/${orderId}/items/${kot1Latte}/remove`, { quantity: 1, reason: "x" })).status).toBe(400);
    expect((await call("supervisor", "POST", `/orders/${orderId}/items/${kot1Latte}/remove`, { quantity: 4, reason: "x", wasMade: false })).status).toBe(400);
  });

  it("not made: one latte of three comes off, the stock and its prep waste go back", async () => {
    const r = await call("supervisor", "POST", `/orders/${orderId}/items/${kot1Latte}/remove`, { quantity: 1, reason: "Customer changed their mind", wasMade: false });
    expect(r.status).toBe(200);
    expect(r.body.items.find((i: any) => i.id === kot1Latte).quantity).toBe(2);
    expect(parseFloat(r.body.totalAmount)).toBe(2 * 250 + 100 + 300);
    expect(await stock()).toBeCloseTo(10 - 2 * 0.02, 6);
    const prep = await ctx.db.select().from(wasteLogsTable).where(eq(wasteLogsTable.orderId, orderId));
    expect(prep.reduce((t: number, w: any) => t + parseFloat(w.quantity), 0)).toBeCloseTo(2 * 0.002, 6);
    const c = r.body.kotCancellations.find((x: any) => x.kind === "item");
    expect([c.itemsText, parseFloat(c.amount), c.wasMade, c.cancelledBy, c.kotNumber]).toEqual(["1× Latte", 250, false, "supervisor", 1]);
  });

  it("made: the stock stays used and becomes a Waste Log entry the day's posting takes (no order on it)", async () => {
    const r = await call("head_barista", "POST", `/orders/${orderId}/items/${kot1Latte}/remove`, { quantity: 1, reason: "Wrong item entered", wasMade: true });
    expect(r.status).toBe(200);
    expect(await stock()).toBeCloseTo(10 - 2 * 0.02, 6); // unchanged
    const free = (await ctx.db.select().from(wasteLogsTable)).filter((w: any) => w.orderId == null);
    expect(free.length).toBe(1);
    expect([free[0].inventoryItemId, parseFloat(free[0].quantity), free[0].changedBy]).toEqual([beans, 0.02, "head_barista"]);
    expect(free[0].reason).toContain("Wrong item entered");
    const prep = await ctx.db.select().from(wasteLogsTable).where(eq(wasteLogsTable.orderId, orderId));
    expect(prep.reduce((t: number, w: any) => t + parseFloat(w.quantity), 0)).toBeCloseTo(0.002, 6); // the last latte's
    expect(parseFloat(r.body.totalAmount)).toBe(250 + 100 + 300);
  });

  it("only the admin takes the last item off a KOT; nobody empties the bill this way", async () => {
    const sup = await call("supervisor", "POST", `/orders/${orderId}/items/${kot2Cake}/remove`, { quantity: 1, reason: "Out of stock", wasMade: false });
    expect(sup.status).toBe(403);
    expect(sup.body.error).toContain("Ask the admin to cancel the KOT");
    const adm = await call("admin", "POST", `/orders/${orderId}/items/${kot2Cake}/remove`, { quantity: 1, reason: "Out of stock", wasMade: false });
    expect(adm.status).toBe(200);
    expect(parseFloat(adm.body.totalAmount)).toBe(250 + 100);
    await call("admin", "POST", `/orders/${orderId}/items/${kot1Tea}/remove`, { quantity: 1, reason: "x", wasMade: false });
    const last = await call("admin", "POST", `/orders/${orderId}/items/${kot1Latte}/remove`, { quantity: 1, reason: "x", wasMade: false });
    expect(last.status).toBe(400);
    expect(last.body.error).toContain("Cancel the whole order");
  });

  it("refuses a bill with a discount, and a paid bill", async () => {
    const [t2] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 6, token: "t6", isOccupied: true }).returning();
    const o = await call("staff", "POST", "/orders", { tableId: t2.id, items: [{ menuItemId: tea, quantity: 2 }] });
    const line = o.body.items.find((i: any) => i.menuItemId === tea && i.kotNumber === o.body.kotNumber);
    await ctx.db.update(ordersTable).set({ discountAmount: "20" }).where(eq(ordersTable.id, o.body.id));
    expect((await call("admin", "POST", `/orders/${o.body.id}/items/${line.id}/remove`, { quantity: 1, reason: "x", wasMade: false })).body.error).toContain("discount");
    await ctx.db.update(ordersTable).set({ discountAmount: "0", paymentStatus: "paid" }).where(eq(ordersTable.id, o.body.id));
    expect((await call("admin", "POST", `/orders/${o.body.id}/items/${line.id}/remove`, { quantity: 1, reason: "x", wasMade: false })).body.error).toContain("unpaid");
  });

  it("the admin's Owner page counts today's removals per person; other roles never get them", async () => {
    const a = await call("admin", "GET", "/owner/summary");
    expect(a.status).toBe(200);
    const sup = a.body.removals.byPerson.find((p: any) => p.by === "supervisor");
    expect([sup.items, sup.itemsAmount]).toEqual([1, 250]);
    const adm = a.body.removals.byPerson.find((p: any) => p.by === "admin");
    expect([adm.items, adm.itemsAmount]).toEqual([2, 400]);
    expect((await call("supervisor", "GET", "/owner/summary")).body.removals).toBeUndefined();
    expect((await call("accountant", "GET", "/owner/summary")).body.removals).toBeUndefined();
  });
});

describe("retiring a sold menu item", () => {
  it("an unsold item is still deleted for real", async () => {
    const [x] = await ctx.db.insert(menuItemsTable).values({ name: "Never sold", price: "50" }).returning();
    expect((await call("supervisor", "DELETE", `/menu-items/${x.id}`)).status).toBe(204);
  });

  it("a sold item asks to be retired, and only the admin may", async () => {
    const d = await call("supervisor", "DELETE", `/menu-items/${tea}`);
    expect([d.status, d.body.needsRetire]).toEqual([409, true]);
    expect(d.body.error).toContain("only the admin");
    expect((await call("supervisor", "POST", `/menu-items/${tea}/retire`, { replacementId: latte, reason: "new recipe" })).status).toBe(403);
  });

  it("needs a replacement on the menu and a reason, and waits for open bills", async () => {
    expect((await call("admin", "POST", `/menu-items/${latte}/retire`, { reason: "x" })).body.error).toContain("replaces");
    expect((await call("admin", "POST", `/menu-items/${latte}/retire`, { replacementId: latte, reason: "x" })).body.error).toContain("itself");
    expect((await call("admin", "POST", `/menu-items/${latte}/retire`, { replacementId: cake })).body.error).toContain("reason");
    const open = await call("admin", "POST", `/menu-items/${latte}/retire`, { replacementId: cake, reason: "x" });
    expect(open.body.error).toContain("unpaid order");
  });

  it("retires: gone from the POS and QR lists, kept on old bills, refused on new orders, with the replacement shown", async () => {
    const r = await call("admin", "POST", `/menu-items/${tea}/retire`, { replacementId: cake, reason: "Seasonal item ended" });
    expect(r.status).toBe(200);
    const pos = await call("staff", "GET", "/menu-items?available=true");
    expect(pos.body.map((i: any) => i.id)).not.toContain(tea);
    const all = await call("admin", "GET", "/menu-items");
    const t = all.body.find((i: any) => i.id === tea);
    expect([t.retiredBy, t.replacedByName, t.isAvailable]).toEqual(["admin", "Cake", false]);
    expect((await order([[tea, 1]])).body.error).toContain("no longer on the menu");
    const history = await call("admin", "GET", "/orders");
    expect(history.body.some((o: any) => o.items.some((i: any) => i.menuItemId === tea && i.menuItemName === "Tea"))).toBe(true);
    expect((await call("staff", "PATCH", `/menu-items/${tea}`, { isAvailable: true })).body.error).toContain("retired");
    const top = await call("admin", "GET", "/dashboard/top-items");
    expect(top.body.find((i: any) => i.menuItemId === tea).name).toBe("Tea (retired, now Cake)");
  });

  it("the admin can bring it back", async () => {
    expect((await call("supervisor", "POST", `/menu-items/${tea}/restore`)).status).toBe(403);
    expect((await call("admin", "POST", `/menu-items/${tea}/restore`)).status).toBe(200);
    const pos = await call("staff", "GET", "/menu-items?available=true");
    expect(pos.body.map((i: any) => i.id)).toContain(tea);
  });
});

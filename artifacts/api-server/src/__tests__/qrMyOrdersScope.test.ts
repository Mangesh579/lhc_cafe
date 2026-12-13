// Privacy (owner, 2026-12-13): GET /public/my-orders returned every order ever placed on the table. A QR session now sees
// only its visit: orders created at or after the session started, or unpaid (not cancelled) and created in the last 12
// hours. The loyalty redeem's "this table's open bill" uses the same scope.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import type { AddressInfo } from "node:net";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});
vi.mock("resend", () => ({ Resend: class { emails = { send: async () => ({ id: "test" }) }; } }));

import { cafeTablesTable, ordersTable, orderItemsTable, menuItemsTable, menuCategoriesTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const NOW = new Date("2026-12-13T08:00:00Z").getTime();
const at = (ms: number) => new Date(NOW + ms);
const H = 3600_000;
const ids: Record<string, number> = {};
let token = "";
const myOrders = async () => { const r = await fetch(`${base}/public/my-orders?sessionToken=${encodeURIComponent(token)}`); return { status: r.status, headers: r.headers, body: await r.json() as any[] }; };

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
  ctx = await freshDb();
  holder.db = ctx.db;
  const [t5] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 5, name: "T5", token: "qr-t5", isOccupied: true } as any).returning();
  const [t6] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 6, name: "T6", token: "qr-t6", isOccupied: true } as any).returning();
  const [cat] = await ctx.db.insert(menuCategoriesTable).values({ name: "Coffee" }).returning();
  const [latte] = await ctx.db.insert(menuItemsTable).values({ name: "Latte", price: "200", categoryId: cat.id }).returning();
  const order = async (key: string, tableId: number, createdAt: Date, paymentStatus: string, orderStatus: string) => {
    const [o] = await ctx.db.insert(ordersTable).values({ tableId, totalAmount: "200", paymentStatus, orderStatus, createdAt, paymentMethod: "cash" } as any).returning();
    await ctx.db.insert(orderItemsTable).values({ orderId: o.id, menuItemId: latte.id, quantity: 1, unitPrice: "200", subtotal: "200" } as any);
    ids[key] = o.id;
  };
  // before this guest's session (the session starts at NOW)
  await order("oldPaid", t5.id, at(-2 * 24 * H), "paid", "completed");
  await order("paid3h", t5.id, at(-3 * H), "paid", "completed");
  await order("unpaid3h", t5.id, at(-3 * H), "pending", "pending");
  await order("unpaid20h", t5.id, at(-20 * H), "pending", "pending");
  await order("cancelledUnpaid3h", t5.id, at(-3 * H), "pending", "cancelled");
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const s = await (await fetch(`${base}/public/session/start`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tableToken: "qr-t5" }) })).json() as any;
  token = s.sessionToken;
  // during the session
  vi.setSystemTime(at(5 * 60_000));
  await order("thisSession", t5.id, at(60_000), "paid", "completed");
  await order("cancelledThisSession", t5.id, at(2 * 60_000), "pending", "cancelled");
  await order("otherTable", t6.id, at(3 * 60_000), "pending", "pending");
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("GET /public/my-orders: this visit only", () => {
  it("returns this session's orders (a cancelled one too) and the table's open bill from the last 12 hours; nothing else", async () => {
    const r = await myOrders();
    expect(r.status).toBe(200);
    const got = r.body.map(o => o.id);
    expect(got).toEqual([ids.unpaid3h, ids.thisSession, ids.cancelledThisSession]); // sorted by creation, as before
    expect(got).not.toContain(ids.oldPaid);            // an earlier guest's paid order
    expect(got).not.toContain(ids.paid3h);             // paid, before this session
    expect(got).not.toContain(ids.unpaid20h);          // unpaid but 20 hours old
    expect(got).not.toContain(ids.cancelledUnpaid3h);  // cancelled before this session
    expect(got).not.toContain(ids.otherTable);
  });
  it("keeps the response shape and the no-store headers", async () => {
    const r = await myOrders();
    expect(Object.keys(r.body[0]).sort()).toEqual(["createdAt", "id", "items", "orderStatus", "paymentStatus", "totalAmount"]);
    expect(Object.keys(r.body[0].items[0]).sort()).toEqual(["id", "menuItemId", "menuItemName", "notes", "quantity", "subtotal"]);
    expect(r.headers.get("cache-control")).toMatch(/no-store/);
  });
});

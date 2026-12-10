// Owner, 2026-12-10: the POS warns about an order placed twice (same table or take-away customer, same items and quantities,
// within 10 minutes) with a 409 the till confirms with confirmDuplicate: true.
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

import { usersTable, menuItemsTable, menuCategoriesTable, cafeTablesTable, loyaltyCustomersTable } from "@workspace/db";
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
const order = (who: string, extra: Record<string, unknown>, items = [{ menuItemId: ids.latte, quantity: 2 }, { menuItemId: ids.cake, quantity: 1 }]) =>
  api(who, "POST", "/orders", { items, ...extra });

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
  [{ id: ids.latte }] = await ctx.db.insert(menuItemsTable).values({ name: "Latte", price: "100", categoryId: coffee.id }).returning();
  [{ id: ids.cake }] = await ctx.db.insert(menuItemsTable).values({ name: "Cake", price: "150", categoryId: coffee.id }).returning();
  [{ id: ids.t1 }] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 1, name: "Table 1", token: "tok1" }).returning();
  [{ id: ids.t2 }] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 2, name: "Table 2", token: "tok2" }).returning();
  [{ id: ids.ram }] = await ctx.db.insert(loyaltyCustomersTable).values({ name: "Ram", phone: "9800000001" }).returning();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 120_000);
afterAll(async () => { server?.close(); vi.useRealTimers(); });

describe("POS duplicate warning", () => {
  it("the same items on the same table within 10 minutes: 409 with who and when; confirmed, it is placed (a new KOT)", async () => {
    const first = await order("sita", { tableId: ids.t1 });
    expect(first.status).toBe(201);
    setNow("2026-12-16", "04:03");
    const again = await order("staff", { tableId: ids.t1, requestId: "req-dup-0001" });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ possibleDuplicate: true, orderId: first.body.id, kotNumber: 1, placedBy: "sita", minutesAgo: 3 });
    expect(again.body.error).toBe(`Possible duplicate: sita placed the same items 3 minutes ago (order #${first.body.id}, KOT 1).`);
    // the refused request freed its id: the confirmed resend with the same id is placed, on the table's open bill
    const ok = await order("staff", { tableId: ids.t1, requestId: "req-dup-0001", confirmDuplicate: true });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body).toMatchObject({ id: first.body.id, kotNumber: 2, merged: true });
    expect(Number(ok.body.totalAmount)).toBe(700);
  });
  it("not a duplicate: other quantities, another table, or more than 10 minutes later", async () => {
    setNow("2026-12-16", "04:05");
    expect((await order("staff", { tableId: ids.t1 }, [{ menuItemId: ids.latte, quantity: 3 }, { menuItemId: ids.cake, quantity: 1 }])).status).toBe(201);
    expect((await order("staff", { tableId: ids.t2 })).status).toBe(201);
    setNow("2026-12-16", "04:16"); // the last same-items KOT on table 1 was at 04:03
    expect((await order("staff", { tableId: ids.t1 })).status).toBe(201);
  });
  it("take-away: the same customer is checked; take-away with no customer never is; a missed (backdated) order is not", async () => {
    setNow("2026-12-16", "05:00");
    expect((await order("staff", { loyaltyCustomerId: ids.ram })).status).toBe(201);
    const dup = await order("staff", { loyaltyCustomerId: ids.ram });
    expect(dup.status).toBe(409);
    expect(dup.body.error).toMatch(/less than a minute ago/);
    expect((await order("staff", { loyaltyCustomerId: ids.ram, confirmDuplicate: true })).status).toBe(201);
    expect((await order("staff", {})).status).toBe(201);
    expect((await order("staff", {})).status).toBe(201);
    expect((await order("admin", { loyaltyCustomerId: ids.ram, backdatedAt: "2026-12-16T04:58:00Z" })).status).toBe(201);
  });
  it("a cancelled order does not count", async () => {
    setNow("2026-12-16", "06:00");
    const o = await order("staff", { tableId: ids.t2 }, [{ menuItemId: ids.cake, quantity: 4 }]);
    expect((await api("admin", "PATCH", `/orders/${o.body.id}/cancel`, {})).status).toBe(200);
    expect((await order("staff", { tableId: ids.t2 }, [{ menuItemId: ids.cake, quantity: 4 }])).status).toBe(201);
  });
});

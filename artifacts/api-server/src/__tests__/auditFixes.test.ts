// Audit 2026-11-29: one test for each confirmed finding fixed in the whole-system audit (docs/CHANGELOG.md, entry (o)).
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});
vi.mock("resend", () => ({ Resend: class { emails = { send: async () => ({ id: "test" }) }; } }));

import { usersTable, menuItemsTable, menuCategoriesTable, loyaltyCustomersTable, cafeTablesTable, ordersTable, orderItemsTable, attendancePunchesTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";
import { checkOrderItems } from "../lib/orderItems";

const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {}, ids: Record<string, number> = {};
let sign: (u: string) => string = () => "";

async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", ...(who ? { Authorization: `Bearer ${tokens[who]}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json: any = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, body: json, text };
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-20T06:00:00Z"));
  ctx = await freshDb();
  for (const f of readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f) && f >= "013").sort()) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  const { signToken, hashPassword } = await import("../lib/auth");
  for (const [username, role] of [["admin", "admin"], ["boss2", "admin"], ["staff", "staff"], ["super", "supervisor"], ["chef", "head_chef"]]) {
    const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: hashPassword("secret123"), role }).returning();
    ids[username] = u.id;
  }
  sign = (u: string) => { const t = signToken({ id: ids[u], username: u, role: "admin", tokenVersion: 0 }); return t; };
  for (const [u, role] of [["admin", "admin"], ["boss2", "admin"], ["staff", "staff"], ["super", "supervisor"], ["chef", "head_chef"]]) tokens[u] = signToken({ id: ids[u], username: u, role, tokenVersion: 0 });
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const [cat] = await ctx.db.insert(menuCategoriesTable).values({ name: "Coffee" }).returning();
  const [m] = await ctx.db.insert(menuItemsTable).values({ name: "Latte", price: "250", categoryId: cat.id } as any).returning();
  ids.latte = m.id; ids.cat = cat.id;
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });
beforeEach(() => { vi.setSystemTime(new Date(Date.now() + 61000)); });

describe("access", () => {
  it("the role comes from the database: a token that says admin does not make a staff login an admin", async () => {
    tokens.forged = sign("staff"); // a token whose payload says admin, for the staff login
    expect((await api("forged", "GET", "/auth/users")).status).toBe(403);
  });

  it("a demoted user loses the old role at once (their token is logged out)", async () => {
    expect((await api("admin", "PATCH", `/auth/users/${ids.boss2}`, { role: "staff" })).status).toBe(200);
    expect((await api("boss2", "GET", "/auth/users")).status).toBe(401);
  });

  it("only the admin or a supervisor changes the menu; anyone may mark an item sold out", async () => {
    expect((await api("staff", "PATCH", `/menu-items/${ids.latte}`, { price: 1 })).status).toBe(403);
    expect((await api("chef", "POST", "/menu-items", { name: "Free", price: 0 })).status).toBe(403);
    expect((await api("staff", "DELETE", `/menu-items/${ids.latte}`)).status).toBe(403);
    expect((await api("staff", "PATCH", `/menu-items/${ids.latte}`, { isAvailable: false })).status).toBe(200);
    expect((await api("super", "PATCH", `/menu-items/${ids.latte}`, { price: 260, isAvailable: true })).body.price).toBe("260.00");
    // an emptied field in the edit dialog is sent as null and clears (it used to keep the old image URL)
    await api("super", "PATCH", `/menu-items/${ids.latte}`, { imageUrl: "https://x.test/a.jpg", videoUrl: "https://x.test/a.mp4", description: "d", calories: 90 });
    const cleared = (await api("super", "PATCH", `/menu-items/${ids.latte}`, { imageUrl: null, videoUrl: null, description: null, calories: null })).body;
    expect([cleared.imageUrl, cleared.videoUrl, cleared.description, cleared.calories]).toEqual([null, null, null, null]);
    expect((await api("staff", "POST", "/tables", { tableNumber: 99 })).status).toBe(403);
  });

  it("the cron routes need CRON_SECRET to be set: an unset secret no longer lets anyone in", async () => {
    delete process.env.CRON_SECRET;
    expect((await api("", "GET", "/alerts/low-stock-check")).status).toBe(403);
    expect((await api("", "GET", "/alerts/daily-summary")).status).toBe(403);
  });
});

describe("users", () => {
  it("passwords need 8 characters (fix-pack 2026-12-01); roles must be real; the last admin and yourself cannot be removed", async () => {
    expect((await api("admin", "POST", "/auth/change-password", { currentPassword: "secret123", newPassword: "" })).status).toBe(400);
    expect((await api("admin", "POST", "/auth/change-password", { currentPassword: "secret123", newPassword: "1234567" })).body.error).toMatch(/at least 8/);
    expect((await api("admin", "POST", "/auth/users", { username: "x", password: "123", role: "staff" })).status).toBe(400);
    expect((await api("admin", "POST", "/auth/users", { username: "x", password: "1234567", role: "staff" })).body.error).toMatch(/at least 8/);
    expect((await api("admin", "POST", "/auth/users", { username: "x", password: "12345678", role: "superadmin" })).status).toBe(400);
    const temp = await api("admin", "POST", "/auth/users", { username: "temp8", password: "12345678", role: "staff" });
    expect(temp.status, JSON.stringify(temp.body)).toBe(201);
    const reset7 = await api("admin", "POST", `/auth/users/${temp.body.id}/reset-password`, { newPassword: "1234567" });
    expect([reset7.status, reset7.body.error]).toEqual([400, "The new password needs at least 8 characters."]);
    expect((await api("admin", "POST", `/auth/users/${temp.body.id}/reset-password`, { newPassword: "abcdefgh" })).status).toBe(200);
    expect((await api("admin", "PATCH", `/auth/users/${ids.staff}`, {})).status).toBe(400);
    expect((await api("admin", "DELETE", `/auth/users/${ids.admin}`)).status).toBe(400); // yourself
    expect((await api("admin", "PATCH", `/auth/users/${ids.admin}`, { role: "staff" })).body.error).toMatch(/last admin/); // boss2 is staff now
  });

  it("a login with attendance history is disabled, not deleted (its punches stay)", async () => {
    await ctx.db.insert(attendancePunchesTable).values({ userId: ids.chef, punchType: "in" });
    const r = await api("admin", "DELETE", `/auth/users/${ids.chef}`);
    expect(r.body).toMatchObject({ disabled: true });
    expect((await ctx.db.select().from(attendancePunchesTable).where(eq(attendancePunchesTable.userId, ids.chef))).length).toBe(1);
    expect((await ctx.db.select().from(usersTable).where(eq(usersTable.id, ids.chef)))[0]).toMatchObject({ role: "head_chef", disabledBy: "admin" }); // delete-uses-disable: the role stays
    expect((await api("", "POST", "/auth/login", { username: "chef", password: "secret123" })).status).toBe(401);
    expect((await api("chef", "GET", "/auth/me")).status).toBe(401);
  });
});

describe("money and data", () => {
  it("order lines: whole quantities from 1 to 100 only", () => {
    expect(checkOrderItems([{ menuItemId: 1, quantity: -5 }])).toMatchObject({ error: expect.stringMatching(/whole number/) });
    expect(checkOrderItems([{ menuItemId: 1, quantity: 1.5 }])).toMatchObject({ error: expect.any(String) });
    expect(checkOrderItems("x")).toMatchObject({ error: expect.any(String) });
    expect(checkOrderItems([{ menuItemId: 1, quantity: 2, notes: " no sugar " }])).toEqual({ items: [{ menuItemId: 1, quantity: 2, notes: "no sugar" }] });
  });

  it("a negative quantity cannot take money off a till order", async () => {
    const r = await api("staff", "POST", "/orders", { items: [{ menuItemId: ids.latte, quantity: 2 }, { menuItemId: ids.latte, quantity: -3 }] });
    expect(r.status).toBe(400);
  });

  it("manual points must be a whole number: '50' as text adds 50, not makes 10050", async () => {
    const [c] = await ctx.db.insert(loyaltyCustomersTable).values({ name: "Asha", phone: "9800000123", totalPoints: 100 } as any).returning();
    expect((await api("admin", "POST", `/loyalty/customers/${c.id}/points`, { points: "50", reason: "goodwill" })).body.totalPoints).toBe(150);
    expect((await api("admin", "POST", `/loyalty/customers/${c.id}/points`, { points: "abc" })).status).toBe(400);
    expect((await api("admin", "POST", `/loyalty/customers/${c.id}/points`, { points: -500 })).status).toBe(400);
  });

  it("a sold menu item, a used category and a table with orders keep their history", async () => {
    const [t] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 7, token: "t7" } as any).returning();
    const [o] = await ctx.db.insert(ordersTable).values({ tableId: t.id, totalAmount: "250", orderStatus: "completed", paymentStatus: "paid", paymentMethod: "cash" } as any).returning();
    await ctx.db.insert(orderItemsTable).values({ orderId: o.id, menuItemId: ids.latte, quantity: 1, unitPrice: "250", subtotal: "250" } as any);
    expect((await api("admin", "DELETE", `/menu-items/${ids.latte}`)).body.error).toMatch(/retired instead/); // 031: a sold item is retired with a replacement
    expect((await api("admin", "DELETE", `/menu-categories/${ids.cat}`)).body.error).toMatch(/still has menu items/);
    expect((await api("admin", "DELETE", `/tables/${t.id}`)).body).toMatchObject({ deactivated: true });
    expect((await ctx.db.select().from(cafeTablesTable).where(eq(cafeTablesTable.id, t.id))).length).toBe(1);
  });

  it("the body check refuses HTML event handlers but not everyday text like 'Phone = 9841'", async () => {
    expect((await api("super", "POST", "/menu-categories", { name: "Phone = 9841, Bonus = 500" })).status).toBe(201);
    expect((await api("super", "POST", "/menu-categories", { name: "<img src=x onerror=alert(1)>" })).status).toBe(400);
    expect((await api("super", "POST", "/menu-categories", { name: "<svg/onload=alert(1)>" })).status).toBe(400);
    expect((await api("super", "POST", "/menu-categories", { name: "<script>x</script>" })).status).toBe(400);
  });

  it("security headers on every answer; no X-Powered-By", async () => {
    const r = await fetch(base + "/healthz");
    expect(r.headers.get("x-powered-by")).toBeNull();
    expect([r.headers.get("x-content-type-options"), r.headers.get("x-frame-options"), r.headers.get("referrer-policy")]).toEqual(["nosniff", "DENY", "no-referrer"]);
    expect(r.headers.get("content-security-policy")).toMatch(/frame-ancestors 'none'/);
  });

  it("the café shares one IP: each login has its own request allowance, and a lockout is per username", async () => {
    // 130 quick requests from one till no longer exhaust a café-wide 120; another login is unaffected
    const many = await Promise.all(Array.from({ length: 130 }, () => fetch(base + "/auth/me", { headers: { Authorization: `Bearer ${tokens.staff}` } })));
    expect(many.filter(r => r.status === 429).length).toBe(0);
    expect((await api("super", "GET", "/auth/me")).status).toBe(200);
    // five wrong passwords for one name lock that name only
    for (let i = 0; i < 5; i++) expect((await api("", "POST", "/auth/login", { username: "super", password: "wrong" })).status).toBe(401);
    expect((await api("", "POST", "/auth/login", { username: "super", password: "wrong" })).status).toBe(429);
    expect((await api("", "POST", "/auth/login", { username: "staff", password: "secret123" })).status).toBe(200);
  });

  it("the Dashboard counts a bill paid at the till while its order is still open", async () => {
    vi.setSystemTime(new Date(Date.now() + 16 * 60000)); // past the login lockout window above
    const o = await api("staff", "POST", "/orders", { items: [{ menuItemId: ids.latte, quantity: 2 }] });
    expect((await api("staff", "PATCH", `/orders/${o.body.id}/payment`, { paymentStatus: "paid", payments: [{ mode: "cash", amount: Number(o.body.totalAmount) }] })).status).toBe(200);
    const d = (await api("admin", "GET", "/dashboard/stats")).body;
    expect(d.todayOrders).toBeGreaterThanOrEqual(1);
    expect(d.todaySales).toBeGreaterThanOrEqual(Number(o.body.totalAmount));
  });

  it("an unexpected error answers JSON with no stack trace", async () => {
    const r = await api("admin", "GET", "/gl/months/1/99");
    expect(r.status).toBe(400);
    const bad = await fetch(base + "/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: "{not json" });
    expect(bad.status).toBe(400);
    expect(await bad.text()).not.toMatch(/at .*\.(js|ts):\d+|<pre>/);
  });
});

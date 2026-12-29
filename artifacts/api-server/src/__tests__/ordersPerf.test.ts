// Speed (2026-11-30): Active Orders polls GET /orders every 5 seconds on every device. It used to send the café's whole
// order history, with 3 more queries per order. Six months of history (30,000 orders, 90,000 lines) on PGlite: the open
// orders come alone and fast with ?active=1, the same as the screen's own filter; the full list runs a fixed number of
// queries; and ?date= is the Nepal day (an order at 12:35 am belongs to that day, not the day before).
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import type { AddressInfo } from "node:net";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});

import { usersTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

const ORDERS = 30000;
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "", token = "";

async function get(path: string) {
  const t = performance.now();
  const r = await fetch(base + path, { headers: { Authorization: `Bearer ${token}`, "accept-encoding": "gzip" } });
  const body = await r.json();
  return { status: r.status, body: body as any[], ms: performance.now() - t, encoding: r.headers.get("content-encoding") };
}
// the best of up to 5 tries: a loaded machine slows some tries, slow code slows every one
async function fastEnough(path: string, limit: number) {
  let best = Infinity;
  for (let i = 0; i < 5 && best >= limit; i++) best = Math.min(best, (await get(path)).ms);
  console.log(`[speed] GET ${path}: best ${Math.round(best)} ms`);
  expect(best, path).toBeLessThan(limit);
}
// how many database queries one request runs (on PGlite the routes use the test's client, on a real PostgreSQL their pool)
async function queriesOf(path: string) {
  const spy = vi.spyOn(((ctx as any).pool ?? ctx.client) as any, "query");
  try { const r = await get(path); return { ...r, queries: spy.mock.calls.length }; } finally { spy.mockRestore(); }
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-05T06:00:00Z"));
  ctx = await freshDb();
  holder.db = ctx.db;
  // a table, a menu item, 6 months of paid and completed orders with 3 lines each, then 8 open ones
  await ctx.client.exec(`
    INSERT INTO cafe_tables (table_number, name, token) VALUES (1, 'Table 1', 'tok1');
    INSERT INTO menu_items (name, price) VALUES ('Latte', 280);
    BEGIN;
    INSERT INTO orders (table_id, total_amount, payment_method, payment_status, order_status, created_by, created_at, paid_at)
      SELECT 1, 840, 'cash', 'paid', 'completed', 'perf', TIMESTAMP '2026-06-01' + (g * INTERVAL '8 minutes'), TIMESTAMP '2026-06-01' + (g * INTERVAL '8 minutes')
      FROM generate_series(1, ${ORDERS}) g;
    INSERT INTO order_items (order_id, menu_item_id, quantity, unit_price, subtotal, kot_number)
      SELECT o.id, 1, 1, 280, 280, l.n FROM orders o CROSS JOIN generate_series(1, 3) AS l(n);
    COMMIT;
    INSERT INTO orders (table_id, total_amount, payment_method, payment_status, order_status, created_by, created_at)
      SELECT 1, 280, 'cash', 'pending', CASE WHEN g % 2 = 0 THEN 'preparing' ELSE 'pending' END, 'perf', TIMESTAMP '2026-12-05 05:00' + (g * INTERVAL '1 minute') FROM generate_series(1, 8) g;
    INSERT INTO order_items (order_id, menu_item_id, quantity, unit_price, subtotal, kot_number) SELECT id, 1, 1, 280, 280, 1 FROM orders WHERE order_status <> 'completed';
    -- 12:35 am Nepal time on 5 Dec is 18:50 UTC on 4 Dec
    INSERT INTO orders (table_id, total_amount, payment_method, payment_status, order_status, created_by, created_at, notes)
      VALUES (1, 280, 'cash', 'paid', 'completed', 'perf', TIMESTAMPTZ '2026-12-04 18:50:00+00', 'just after midnight');
  `);
  const { signToken } = await import("../lib/auth");
  const [u] = await ctx.db.insert(usersTable).values({ username: "staff", passwordHash: "x", role: "staff" }).returning();
  token = signToken({ id: u.id, username: "staff", role: "staff", tokenVersion: 0 });
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 600000);

afterAll(async () => {
  await new Promise(r => server?.close(r));
  await ctx?.client.close();
  vi.useRealTimers();
});

describe("GET /orders on six months of history", { timeout: 300000 }, () => {
  it("?active=1 sends only the open orders, the same ones the Active Orders screen kept, quickly", async () => {
    const active = await get("/orders?active=1");
    expect(active.status).toBe(200);
    expect(active.body).toHaveLength(8);
    expect(active.body.every(o => !["completed", "cancelled"].includes(o.orderStatus))).toBe(true);
    expect(active.body[0].items).toHaveLength(1);
    await fastEnough("/orders?active=1", 1500);
  });

  it("the full list runs a fixed number of queries per 5,000 orders (no query per order) and is compressed", async () => {
    const page = await queriesOf("/orders?limit=100");
    const all = await queriesOf("/orders");
    expect(all.body.length).toBe(ORDERS + 9);
    expect(all.body.find(o => o.id === 1).items.map((i: any) => i.kotNumber)).toEqual([1, 2, 3]);
    console.log(`[speed] GET /orders (all ${all.body.length}): ${all.queries} queries (a page of 100: ${page.queries}), ${Math.round(all.ms)} ms, encoding ${all.encoding}`);
    expect(all.encoding).toBe("gzip");
    // the list is read in parts of 5,000 (7 here), each with the queries of one page: 30,000 orders or 100, the same per part
    expect(page.queries).toBeGreaterThan(0);
    expect(all.queries).toBeLessThanOrEqual(page.queries * Math.ceil(all.body.length / 5000));
  });

  it("?date= is the Nepal day: 12:35 am on 5 Dec is on the 5th, not the 4th", async () => {
    const d5 = await get("/orders?date=2026-12-05");
    const d4 = await get("/orders?date=2026-12-04");
    expect(d5.body.some(o => o.notes === "just after midnight")).toBe(true);
    expect(d4.body.some(o => o.notes === "just after midnight")).toBe(false);
  });

  // small-hardening-2: the Order Log's All history asks for pages of 100 (Load more); the pages put together are the whole list
  it("?limit=&offset= gives one page, newest first; the pages add up to the full list with no gap or repeat", async () => {
    const all = (await get("/orders")).body.map(o => o.id);
    const p1 = await get("/orders?limit=100");
    expect(p1.status).toBe(200);
    expect(p1.body.map(o => o.id)).toEqual(all.slice(0, 100));
    expect(p1.body[0].items.length).toBeGreaterThan(0);
    const p2 = await get("/orders?limit=100&offset=100");
    expect(p2.body.map(o => o.id)).toEqual(all.slice(100, 200));
    const last = await get(`/orders?limit=100&offset=${all.length - 9}`);
    expect(last.body.map(o => o.id)).toEqual(all.slice(-9)); // a short page: Load more goes away
    expect((await get(`/orders?limit=100&offset=${all.length}`)).body).toEqual([]);
    await fastEnough("/orders?limit=100", 3000);
    for (const bad of ["limit=0", "limit=1001", "limit=abc", "limit=10&offset=-1", "limit=10&offset=1.5"]) expect((await get(`/orders?${bad}`)).status).toBe(400);
  });
});

// small-hardening-2: the top items have a limit (50 by default, ?limit= 1 to 200), and the inventory export is one fixed set
// of queries whatever the number of ingredients or sales, with the usage summed in the database. PGlite.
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

let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "", token = "";
const get = async (path: string) => { const r = await fetch(base + path, { headers: { Authorization: `Bearer ${token}` } }); return { status: r.status, body: await r.json() as any }; };
const NOW = new Date("2026-12-28T06:00:00Z");

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  ctx = await freshDb();
  holder.db = ctx.db;
  // 60 menu items; item g sold g times (one order, one line each); 40 ingredients, each used by every order of its item
  await ctx.client.exec(`
    INSERT INTO menu_items (name, price) SELECT 'Item ' || g, 100 FROM generate_series(1, 60) g;
    INSERT INTO orders (total_amount, payment_method, payment_status, order_status, created_at) SELECT 100, 'cash', 'paid', 'completed', NOW() FROM generate_series(1, 60) g;
    INSERT INTO order_items (order_id, menu_item_id, quantity, unit_price, subtotal) SELECT g, g, g, 100, 100 * g FROM generate_series(1, 60) g;
    INSERT INTO inventory_items (name, unit, department, current_stock, cost_per_unit) SELECT 'Ing ' || g, 'kg', 'kitchen', 100, 2 FROM generate_series(1, 40) g;
    -- ingredient 1: 3 kg used 40 days ago and 2 kg today, 0.5 kg given back by a cancel; a hand change (no order) never counts
    INSERT INTO inventory_logs (inventory_item_id, order_id, change_amount, stock_before, stock_after, reason, created_at) VALUES
      (1, 1, -3, 10, 7, 'sale', TIMESTAMPTZ '2026-11-18 06:00+00'), (1, 2, -2, 7, 5, 'sale', TIMESTAMPTZ '2026-12-28 05:00+00'),
      (1, 2, 0.5, 5, 5.5, 'cancel', TIMESTAMPTZ '2026-12-28 05:30+00'), (1, NULL, -9, 5.5, -3.5, 'hand', TIMESTAMPTZ '2026-12-28 05:40+00');
    INSERT INTO inventory_logs (inventory_item_id, order_id, change_amount, stock_before, stock_after, reason, created_at)
      SELECT 2 + (g % 39), 1 + (g % 60), -1, 100, 99, 'sale', NOW() FROM generate_series(1, 2000) g;`);
  const { signToken } = await import("../lib/auth");
  const [u] = await ctx.db.insert(usersTable).values({ username: "boss", passwordHash: "x", role: "admin" }).returning();
  token = signToken({ id: u.id, username: "boss", role: "admin", tokenVersion: 0 });
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 180000);

afterAll(async () => {
  await new Promise(r => server?.close(r));
  await ctx?.client.close();
  vi.useRealTimers();
});

describe("top items", () => {
  it("50 by default (was 10), ?limit= chooses, best sellers first; a bad limit is refused", async () => {
    const def = await get("/dashboard/top-items");
    expect(def.status).toBe(200);
    expect(def.body).toHaveLength(50);
    expect(def.body[0]).toMatchObject({ name: "Item 60", totalSold: 60 });
    expect((await get("/dashboard/top-items?limit=3")).body.map((i: any) => i.name)).toEqual(["Item 60", "Item 59", "Item 58"]);
    expect((await get("/dashboard/top-items?limit=200")).body).toHaveLength(60);
    for (const bad of ["0", "201", "x", "2.5"]) expect((await get(`/dashboard/top-items?limit=${bad}`)).status).toBe(400);
  });
});

describe("the inventory export", () => {
  it("sums the usage in the database: all time and the last 30 days, sales only, cancels given back", async () => {
    const r = await get("/inventory/export-data");
    expect(r.status).toBe(200);
    expect(r.body.rows).toHaveLength(40);
    const one = r.body.rows.find((x: any) => x.name === "Ing 1");
    expect(one).toMatchObject({ usedAll: 4.5, used30: 1.5, usageCost30: 3, inventoryValue: 200 });
    const total = r.body.rows.filter((x: any) => x.name !== "Ing 1").reduce((s: number, x: any) => s + x.usedAll, 0);
    expect(total).toBe(2000);
  });

  it("is a fixed number of queries: 40 more ingredients and 2,000 more sales add none", async () => {
    const count = async () => {
      const spy = vi.spyOn(ctx.client, "query");
      const t = performance.now();
      expect((await get("/inventory/export-data")).status).toBe(200);
      const ms = performance.now() - t;
      const n = spy.mock.calls.filter(c => !/^\s*(SET|BEGIN|COMMIT|SELECT\s+set_config)/i.test(String(c[0]))).length;
      spy.mockRestore();
      return { n, ms };
    };
    const before = await count();
    await ctx.client.exec(`
      INSERT INTO inventory_items (name, unit, department, current_stock, cost_per_unit) SELECT 'More ' || g, 'kg', 'drink', 5, 1 FROM generate_series(1, 40) g;
      INSERT INTO inventory_logs (inventory_item_id, order_id, change_amount, stock_before, stock_after, reason, created_at)
        SELECT 41 + (g % 40), 1, -1, 5, 4, 'sale', NOW() FROM generate_series(1, 2000) g;`);
    const after = await count();
    console.log(`[speed] /inventory/export-data on PGlite: ${before.n} queries, ${Math.round(before.ms)} ms (40 items); ${after.n} queries, ${Math.round(after.ms)} ms (80 items, 4,000 sale rows)`);
    expect(after.n).toBe(before.n);
    expect(before.n).toBeLessThan(15);
  });
});

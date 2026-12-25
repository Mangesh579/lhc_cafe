// fix-loyalty-lock (2026-12-25): the staff-side point changes lock the member's row. The manual points change
// (POST /loyalty/customers/:id/points) and the points a cancelled order gives back (PATCH /orders/:id/cancel, a cycle-ending
// redemption) each run in one transaction: changes made at the same time all count, and a failure part-way changes nothing.
// The real clock, so on a real PostgreSQL (TEST_PG_URL, pnpm test:pg) the requests run on separate pooled connections at
// the same time; on PGlite (one connection) they still interleave between queries.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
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

import { usersTable, loyaltyCustomersTable, loyaltyPointLogsTable, loyaltyRedemptionsTable, ordersTable, cafeTablesTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "", token = "", tableId = 0;

async function api(method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
const member = async (id: number) => (await ctx.db.select().from(loyaltyCustomersTable).where(eq(loyaltyCustomersTable.id, id)))[0];
const logsOf = async (id: number) => ctx.db.select().from(loyaltyPointLogsTable).where(eq(loyaltyPointLogsTable.loyaltyCustomerId, id));
const redemptionsOf = async (orderId: number) => ctx.db.select().from(loyaltyRedemptionsTable).where(eq(loyaltyRedemptionsTable.orderId, orderId));
let n = 0;
async function newMember(points: number, loop = 1) {
  n++;
  const [c] = await ctx.db.insert(loyaltyCustomersTable).values({ name: `Member ${n}`, phone: `+97798000001${String(n).padStart(2, "0")}`, email: `m${n}@example.com`, totalPoints: points, loopNumber: loop }).returning();
  return c.id as number;
}
// an open order on which the member redeemed the cycle-ending level (1000 points taken off, cycle 1 -> 2) and level 1
async function redeemedOrder(memberId: number) {
  const [o] = await ctx.db.insert(ordersTable).values({ tableId, totalAmount: "0", paymentStatus: "pending", orderStatus: "pending" } as any).returning();
  await ctx.db.insert(loyaltyRedemptionsTable).values([
    { loyaltyCustomerId: memberId, level: 1, loopNumber: 2, orderId: o.id, pointsDeducted: null },
    { loyaltyCustomerId: memberId, level: 5, loopNumber: 1, orderId: o.id, pointsDeducted: 1000 },
  ]);
  return o.id as number;
}
const failOn = (table: string, op: string) => ctx.client.exec(`
  CREATE OR REPLACE FUNCTION t_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test failure'; END $$;
  CREATE TRIGGER t_fail BEFORE ${op} ON ${table} FOR EACH ROW EXECUTE FUNCTION t_fail();`);
const stopFailing = (table: string) => ctx.client.exec(`DROP TRIGGER IF EXISTS t_fail ON ${table};`);

beforeAll(async () => {
  ctx = await freshDb();
  for (const f of readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f) && f >= "013").sort()) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  const { signToken, hashPassword } = await import("../lib/auth");
  const [u] = await ctx.db.insert(usersTable).values({ username: "admin", passwordHash: hashPassword("secret123"), role: "admin" }).returning();
  token = signToken({ id: u.id, username: "admin", role: "admin", tokenVersion: 0 });
  [{ id: tableId }] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 9, name: "T9", token: "t9" } as any).returning();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); }, 120000);

describe("the manual points change", () => {
  it("changes made at the same time all count (10 x +10 and 5 x -4 on 100 points: 180, 15 log lines)", async () => {
    const id = await newMember(100);
    const rs = await Promise.all([
      ...Array.from({ length: 10 }, () => api("POST", `/loyalty/customers/${id}/points`, { points: 10, reason: "goodwill" })),
      ...Array.from({ length: 5 }, () => api("POST", `/loyalty/customers/${id}/points`, { points: -4, reason: "correction" })),
    ]);
    expect(rs.map(r => r.status)).toEqual(Array(15).fill(200));
    expect((await member(id)).totalPoints).toBe(180);
    expect((await logsOf(id)).length).toBe(15);
  });

  it("the check runs on the locked row: two -60 on 100 points, one passes, the other gets the old message", async () => {
    const id = await newMember(100);
    const rs = await Promise.all([1, 2].map(() => api("POST", `/loyalty/customers/${id}/points`, { points: -60 })));
    expect(rs.map(r => r.status).sort()).toEqual([200, 400]);
    expect(rs.find(r => r.status === 400)!.body).toEqual({ error: "That would leave -20 points." });
    expect((await member(id)).totalPoints).toBe(40);
  });

  it("the response is unchanged: the updated member", async () => {
    const id = await newMember(5);
    const r = await api("POST", `/loyalty/customers/${id}/points`, { points: 7, reason: "test" });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ id, totalPoints: 12 });
    expect((await api("POST", `/loyalty/customers/999999/points`, { points: 1 }))).toEqual({ status: 404, body: { error: "Customer not found" } });
  });

  it("a failure at the log line leaves the points as they were", async () => {
    const id = await newMember(100);
    await failOn("loyalty_point_logs", "INSERT");
    try {
      expect((await api("POST", `/loyalty/customers/${id}/points`, { points: 50 })).status).toBe(500);
    } finally { await stopFailing("loyalty_point_logs"); }
    expect((await member(id)).totalPoints).toBe(100);
    expect(await logsOf(id)).toEqual([]);
  });
});

describe("the points a cancelled order gives back", () => {
  it("a cancel and manual changes at the same time all count (20 + 1000 back + 3 x 10 = 1050, cycle back to 1)", async () => {
    const id = await newMember(20, 2);
    const orderId = await redeemedOrder(id);
    const rs = await Promise.all([
      api("PATCH", `/orders/${orderId}/cancel`, {}),
      ...Array.from({ length: 3 }, () => api("POST", `/loyalty/customers/${id}/points`, { points: 10 })),
    ]);
    expect(rs.map(r => r.status), JSON.stringify(rs[0].body)).toEqual([200, 200, 200, 200]);
    expect(await member(id)).toMatchObject({ totalPoints: 1050, loopNumber: 1 });
    expect(await redemptionsOf(orderId)).toEqual([]);
  });

  it("two cancels of the same order at the same time give the points back once", async () => {
    const id = await newMember(0, 2);
    const orderId = await redeemedOrder(id);
    await Promise.all([1, 2].map(() => api("PATCH", `/orders/${orderId}/cancel`, {})));
    expect(await member(id)).toMatchObject({ totalPoints: 1000, loopNumber: 1 });
    expect(await redemptionsOf(orderId)).toEqual([]);
  });

  it("a failure at the redemptions' delete gives nothing back and keeps the redemptions", async () => {
    const id = await newMember(20, 2);
    const orderId = await redeemedOrder(id);
    await failOn("loyalty_redemptions", "DELETE");
    try {
      expect((await api("PATCH", `/orders/${orderId}/cancel`, {})).status).toBe(500);
    } finally { await stopFailing("loyalty_redemptions"); }
    expect(await member(id)).toMatchObject({ totalPoints: 20, loopNumber: 2 });
    expect((await redemptionsOf(orderId)).length).toBe(2);
    // once it works, the retry gives the points back once
    expect((await api("PATCH", `/orders/${orderId}/cancel`, {})).status).toBe(200);
    expect(await member(id)).toMatchObject({ totalPoints: 1020, loopNumber: 1 });
  });
});

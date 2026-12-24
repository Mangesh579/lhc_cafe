// fix-qr-redeem-transaction (2026-12-24): one QR reward redemption is one transaction with the member's row locked.
// A failure after the first write leaves the bill, the redemptions and the points as they were; a double tap or a retry
// (8 requests at once) redeems once. The real clock, so on a real PostgreSQL (TEST_PG_URL, pnpm test:pg) the requests run
// on separate pooled connections at the same time; on PGlite (one connection) they still interleave between queries.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});
vi.mock("resend", () => ({ Resend: class { emails = { send: async () => ({ id: "test" }) }; } }));

import { eq } from "drizzle-orm";
import { cafeTablesTable, loyaltyCustomersTable, loyaltyEmailVerificationsTable, ordersTable, loyaltyRedemptionsTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
let tableId = 0, asha = 0, session = "", loyaltyToken = "";
const PHONE = "+9779800000011", EMAIL = "asha.tx@example.com";
const FAILED = "The reward could not be redeemed just now. Please ask a staff member to check your points before trying again.";

async function call(method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
const redeem = (level: number) => call("POST", "/public/loyalty/redeem", { sessionToken: session, loyaltyCustomerId: asha, level, loyaltyToken });
const member = async () => (await ctx.db.select().from(loyaltyCustomersTable).where(eq(loyaltyCustomersTable.id, asha)))[0];
const redemptionsOf = async (orderId: number) => ctx.db.select().from(loyaltyRedemptionsTable).where(eq(loyaltyRedemptionsTable.orderId, orderId));
const notesOf = async (orderId: number) => (await ctx.db.select().from(ordersTable).where(eq(ordersTable.id, orderId)))[0].notes;
async function freshBill(points: number, loop = 1) {
  await ctx.db.update(ordersTable).set({ paymentStatus: "paid" } as any).where(eq(ordersTable.tableId, tableId)); // earlier bills out of the way
  await ctx.db.update(loyaltyCustomersTable).set({ totalPoints: points, loopNumber: loop }).where(eq(loyaltyCustomersTable.id, asha));
  const [order] = await ctx.db.insert(ordersTable).values({ tableId, totalAmount: "0", paymentStatus: "pending", orderStatus: "pending", notes: "no sugar" } as any).returning();
  return order.id as number;
}
const failOn = (table: string, op: string) => ctx.client.exec(`
  CREATE OR REPLACE FUNCTION t_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test failure'; END $$;
  CREATE TRIGGER t_fail BEFORE ${op} ON ${table} FOR EACH ROW EXECUTE FUNCTION t_fail();`);
const stopFailing = (table: string) => ctx.client.exec(`DROP TRIGGER IF EXISTS t_fail ON ${table};`);

beforeAll(async () => {
  ctx = await freshDb();
  holder.db = ctx.db;
  await ctx.client.exec(readFileSync(fileURLToPath(new URL("../../../../db/migrations/041_loyalty_rewards.sql", import.meta.url)), "utf8")); // the five levels
  [{ id: tableId }] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 7, name: "T7", token: "qr-t7", isOccupied: true, openedAt: new Date(Date.now() - 5 * 60_000).toISOString() } as any).returning();
  [{ id: asha }] = await ctx.db.insert(loyaltyCustomersTable).values({ name: "Asha", phone: PHONE, email: EMAIL }).returning();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  session = (await call("POST", "/public/session/start", { tableToken: "qr-t7" })).body.sessionToken;
  expect((await call("POST", "/public/loyalty/request-otp", { phone: PHONE, email: EMAIL })).status).toBe(200);
  const otp = (await ctx.db.select().from(loyaltyEmailVerificationsTable).where(eq(loyaltyEmailVerificationsTable.phone, PHONE)))[0].otp;
  const v = await call("POST", "/public/loyalty/verify-otp", { phone: PHONE, email: EMAIL, otp, sessionToken: session });
  expect(v.status, JSON.stringify(v.body)).toBe(200);
  loyaltyToken = v.body.loyaltyToken;
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); }, 120000);

describe("a failure part-way leaves nothing changed", () => {
  it("the redemption row fails after the bill's note was written: note, redemptions and points as before", async () => {
    const orderId = await freshBill(1000);
    await failOn("loyalty_redemptions", "INSERT");
    try {
      const r = await redeem(5);
      expect([r.status, r.body.error]).toEqual([500, FAILED]);
    } finally { await stopFailing("loyalty_redemptions"); }
    expect(await notesOf(orderId)).toBe("no sugar");
    expect(await redemptionsOf(orderId)).toEqual([]);
    expect(await member()).toMatchObject({ totalPoints: 1000, loopNumber: 1 });
  });

  it("the points fail last (after the note and the redemption): both are undone; once fixed, the retry redeems once", async () => {
    const orderId = await freshBill(1000);
    await failOn("loyalty_customers", "UPDATE");
    try {
      const r = await redeem(5);
      expect([r.status, r.body.error]).toEqual([500, FAILED]);
    } finally { await stopFailing("loyalty_customers"); }
    expect(await notesOf(orderId)).toBe("no sugar");
    expect(await redemptionsOf(orderId)).toEqual([]);
    expect(await member()).toMatchObject({ totalPoints: 1000, loopNumber: 1 });
    const again = await redeem(5);
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(again.body).toMatchObject({ success: true, orderId, level: 5, remainingPoints: 0, loopNumber: 2, cycleComplete: true });
    expect(await redemptionsOf(orderId)).toHaveLength(1);
  });
});

describe("a double tap or a retry redeems once", () => {
  it("8 taps at once on a level of the cycle: one redeems, the rest hear it was already redeemed", async () => {
    const orderId = await freshBill(150);
    const rs = await Promise.all(Array.from({ length: 8 }, () => redeem(1)));
    const ok = rs.filter(r => r.status === 200);
    expect(ok).toHaveLength(1);
    for (const r of rs.filter(r => r.status !== 200)) expect([r.status, r.body.error]).toEqual([400, "You have already redeemed this reward in the current cycle."]);
    expect(await redemptionsOf(orderId)).toHaveLength(1);
    expect((await notesOf(orderId))!.split(ok[0].body.reward).length - 1).toBe(1);
    expect(await member()).toMatchObject({ totalPoints: 150, loopNumber: 1 });
  });

  it("8 taps at once on the cycle-ending level: points taken once, one new cycle, the rest told they have too few points", async () => {
    const orderId = await freshBill(1200, 3); // cycle 3: level 5 of cycle 1 was redeemed above
    const rs = await Promise.all(Array.from({ length: 8 }, () => redeem(5)));
    const ok = rs.filter(r => r.status === 200);
    expect(ok).toHaveLength(1);
    expect(ok[0].body).toMatchObject({ orderId, remainingPoints: 200, loopNumber: 4, cycleComplete: true });
    for (const r of rs.filter(r => r.status !== 200)) expect([r.status, r.body.error]).toEqual([400, "You need 1000 points to unlock this reward. You have 200."]);
    expect(await redemptionsOf(orderId)).toHaveLength(1);
    expect((await notesOf(orderId))!.split(ok[0].body.reward).length - 1).toBe(1);
    expect(await member()).toMatchObject({ totalPoints: 200, loopNumber: 4 });
  });
});

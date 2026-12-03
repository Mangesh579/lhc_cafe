// Loyalty rewards as editable rows (migration 041; owner, 2026-12-03): the five levels exactly as the code had them, the
// "takes off its points and starts a new cycle" flag on level 5, only the admin adds or edits, every change audited with what
// it was and what it became, and the ladder rules. The QR redeem with an edited level is in qrSession.test.ts.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});

import { usersTable, loyaltyCustomersTable, loyaltyRedemptionsTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

const SQL = readFileSync(fileURLToPath(new URL("../../../../db/migrations/041_loyalty_rewards.sql", import.meta.url)), "utf8");
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}

beforeAll(async () => {
  ctx = await freshDb();
  // a level 5 redemption from before the migration: it took off 1000
  const [c] = await ctx.db.insert(loyaltyCustomersTable).values({ name: "Sample Member", phone: "+9779800000099" }).returning();
  await ctx.db.insert(loyaltyRedemptionsTable).values({ loyaltyCustomerId: c.id, level: 5, loopNumber: 1, orderId: null } as any);
  await ctx.client.exec(SQL);
  await ctx.client.exec(SQL); // idempotent
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const [username, role] of [["admin", "admin"], ["sup", "supervisor"], ["staff", "staff"], ["acct", "accountant"]]) {
    const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
    tokens[username] = signToken({ id: u.id, username, role, tokenVersion: 0 });
  }
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); });

describe("the migration", () => {
  it("the five levels as the code had them, level 5 ends the cycle; old level 5 redemptions took off 1000", async () => {
    const r = (await api("staff", "GET", "/loyalty/rewards")).body;
    expect(r.map((x: any) => [x.level, x.pointsRequired, x.resetsCycle, x.active])).toEqual([[1, 100, false, true], [2, 250, false, true], [3, 450, false, true], [4, 700, false, true], [5, 1000, true, true]]);
    expect(r[0].reward).toMatch(/^Free Classic Coffee/);
    expect(r[4].repeatReward).toMatch(/Free Coffee for a Month/);
    expect(await q("SELECT points_deducted FROM loyalty_redemptions")).toEqual([{ points_deducted: 1000 }]);
  });
});

describe("editing (admin only, audited)", () => {
  it("staff and the supervisor read but cannot add or edit; the accountant has no Loyalty", async () => {
    const l1 = (await api("admin", "GET", "/loyalty/rewards")).body[0];
    expect((await api("sup", "PATCH", `/loyalty/rewards/${l1.id}`, { name: "x" })).status).toBe(403);
    expect((await api("staff", "POST", "/loyalty/rewards", { name: "x", pointsRequired: 2000, reward: "y" })).status).toBe(403);
    expect((await api("acct", "GET", "/loyalty/rewards")).status).toBe(403);
  });
  it("an edit saves only what changed, with was and now in the audit log", async () => {
    const l2 = (await api("admin", "GET", "/loyalty/rewards")).body[1];
    const r = await api("admin", "PATCH", `/loyalty/rewards/${l2.id}`, { name: "Silver", pointsRequired: 300, reward: l2.reward });
    expect(r.body).toMatchObject({ level: 2, name: "Silver", pointsRequired: 300, updatedBy: "admin" });
    const [a] = await q("SELECT action, ref, detail FROM audit_log WHERE action = 'loyalty reward changed'");
    expect(a.ref).toBe(`loyalty_rewards#${l2.id}`);
    expect(JSON.parse(a.detail)).toEqual({ level: 2, name: { was: "Level 2", now: "Silver" }, pointsRequired: { was: 250, now: 300 } });
  });
  it("the ladder: more points with each level, one cycle-ending level and it is the highest", async () => {
    const all = (await api("admin", "GET", "/loyalty/rewards")).body;
    expect((await api("admin", "PATCH", `/loyalty/rewards/${all[2].id}`, { pointsRequired: 200 })).body.error).toMatch(/Level 3 needs more points than level 2 \(300\)/);
    expect((await api("admin", "PATCH", `/loyalty/rewards/${all[3].id}`, { resetsCycle: true })).body.error).toMatch(/Only one active level/);
    expect((await api("admin", "POST", "/loyalty/rewards", { name: "Platinum", pointsRequired: 1500, reward: "Dinner for two" })).body.error).toMatch(/must be the highest/);
    expect((await api("admin", "PATCH", `/loyalty/rewards/${all[1].id}`, { pointsRequired: "abc" })).body.error).toMatch(/whole number/);
    expect((await api("admin", "PATCH", `/loyalty/rewards/${all[1].id}`, { name: "  " })).body.error).toMatch(/Name the reward/);
  });
  it("a new level at the top that ends the cycle, once level 5 no longer does; inactive levels leave the ladder", async () => {
    const all = (await api("admin", "GET", "/loyalty/rewards")).body;
    expect((await api("admin", "PATCH", `/loyalty/rewards/${all[4].id}`, { resetsCycle: false })).status).toBe(200);
    const n = await api("admin", "POST", "/loyalty/rewards", { name: "Platinum", pointsRequired: 1500, reward: "Dinner for two", resetsCycle: true });
    expect(n.status, JSON.stringify(n.body)).toBe(201);
    expect(n.body).toMatchObject({ level: 6, resetsCycle: true, active: true });
    expect((await api("admin", "POST", "/loyalty/rewards", { level: 6, name: "x", pointsRequired: 9000, reward: "y" })).status).toBe(409);
    expect((await api("admin", "PATCH", `/loyalty/rewards/${all[3].id}`, { active: false })).status).toBe(200);
    expect((await api("admin", "PATCH", `/loyalty/rewards/${all[2].id}`, { pointsRequired: 800 })).status).toBe(200); // level 4 is inactive: 3 now sits under 5
    expect((await q("SELECT action FROM audit_log WHERE action LIKE 'loyalty reward%' ORDER BY id")).map(x => x.action)).toEqual(["loyalty reward changed", "loyalty reward changed", "loyalty reward added", "loyalty reward changed", "loyalty reward changed"]);
  });
});

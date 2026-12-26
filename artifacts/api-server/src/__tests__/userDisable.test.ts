// user-disable (owner's brief 2026-12-26; migration 078): Users > Disable and Enable. A disabled login cannot sign in and an
// existing session stops at its next request; Enable lets it sign in again with the same password; nothing else about the
// account changes (only disabled_at / disabled_by, and token_version so an old session never comes back); who disabled whom
// and when is in audit_log and Users > Activity. PGlite + the real routes (also in pnpm test:pg).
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

import { usersTable, attendancePunchesTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";
import { ROUTE_ACCESS } from "../lib/access";

const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
const MIGS = [...readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f) && f >= "013").sort(), "078_user_disable.sql"]; // 078 twice: idempotent
const PW = "secret123";
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {}, ids: Record<string, number> = {};
async function api(token: string | null, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
const as = (who: string, method: string, path: string, body?: unknown) => api(tokens[who], method, path, body);
const login = (username: string, password = PW) => api(null, "POST", "/auth/login", { username, password });
const row = async (id: number) => (await ctx.db.select().from(usersTable).where(eq(usersTable.id, id)))[0];

beforeAll(async () => {
  ctx = await freshDb();
  for (const f of MIGS) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  const { signToken, hashPassword } = await import("../lib/auth");
  for (const [username, role] of [["admin", "admin"], ["boss2", "admin"], ["ram", "staff"], ["sita", "accountant"], ["desk", "reception"]]) {
    const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: hashPassword(PW), role }).returning();
    ids[username] = u.id;
    tokens[username] = signToken({ id: u.id, username, role, tokenVersion: 0 });
  }
  await ctx.db.insert(attendancePunchesTable).values({ userId: ids.ram, punchType: "in" }); // history that must stay
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 240000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); });

describe("Disable and Enable a login", () => {
  it("the routes are the admin's (fixed in code) and refuse anyone else", async () => {
    expect(ROUTE_ACCESS["POST /auth/users/:id/disable"]).toBe("fixed");
    expect(ROUTE_ACCESS["POST /auth/users/:id/enable"]).toBe("fixed");
    expect((await as("sita", "POST", `/auth/users/${ids.ram}/disable`)).status).toBe(403);
    expect((await row(ids.ram)).disabledAt).toBeNull();
  });

  it("a disabled login cannot sign in, its session stops at the next request, and nothing else changes", async () => {
    expect((await login("ram")).status).toBe(200);
    expect((await as("ram", "GET", "/auth/me")).status).toBe(200); // the session works before
    const before = await row(ids.ram);
    const punches = (await ctx.client.query(`SELECT count(*)::int AS n FROM attendance_punches WHERE user_id = ${ids.ram}`) as any).rows[0].n;
    const r = await as("admin", "POST", `/auth/users/${ids.ram}/disable`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ username: "ram", role: "staff", disabledBy: "admin" });
    // the session stops at its next request
    const me = await as("ram", "GET", "/auth/me");
    expect(me.status).toBe(401);
    // the right password is refused with a plain message (never a token)
    const l = await login("ram");
    expect(l.status).toBe(401);
    expect(l.body).toEqual({ error: "This login is disabled. Ask the admin to enable it.", disabled: true });
    expect((await login("ram", "wrong-password")).body).toEqual({ error: "Invalid credentials" }); // a wrong password says nothing more
    // nothing else about the account changed: name, role, password, created; its history stays
    const after = await row(ids.ram);
    const { disabledAt, disabledBy, tokenVersion, ...rest } = after;
    const { disabledAt: _a, disabledBy: _b, tokenVersion: tv0, ...rest0 } = before;
    expect(rest).toEqual(rest0);
    expect(disabledAt).toBeInstanceOf(Date);
    expect(disabledBy).toBe("admin");
    expect(tokenVersion).toBe(tv0 + 1);
    expect((await ctx.client.query(`SELECT count(*)::int AS n FROM attendance_punches WHERE user_id = ${ids.ram}`) as any).rows[0].n).toBe(punches);
    // the Users list shows it
    const list = (await as("admin", "GET", "/auth/users")).body as any[];
    expect(list.find(u => u.id === ids.ram)).toMatchObject({ role: "staff", disabledBy: "admin", disabledAt: expect.any(String) });
    expect(list.find(u => u.id === ids.sita)).toMatchObject({ disabledAt: null });
  });

  it("the activity log records who disabled whom and when, and the refused sign-in", async () => {
    const rows = (await ctx.client.query(`SELECT username, action, ref, at FROM audit_log WHERE ref = 'ram' OR (username = 'ram' AND action = 'login refused') ORDER BY id`) as any).rows;
    expect(rows.find((x: any) => x.action === "user_disabled")).toMatchObject({ username: "admin", ref: "ram", at: expect.anything() });
    expect(rows.some((x: any) => x.action === "login refused")).toBe(true);
    const act = await as("admin", "GET", "/activity/lines?kind=access");
    expect(act.status).toBe(200);
    expect(JSON.stringify(act.body)).toContain("Turned off user ram");
  });

  it("Enable lets it sign in again with the same password; the old session stays stopped", async () => {
    const oldToken = tokens.ram;
    const r = await as("admin", "POST", `/auth/users/${ids.ram}/enable`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ disabledAt: null, disabledBy: null, role: "staff" });
    expect((await api(oldToken, "GET", "/auth/me")).status).toBe(401); // the session from before Disable never comes back
    const l = await login("ram");
    expect(l.status).toBe(200);
    expect((await api(l.body.token, "GET", "/auth/me")).status).toBe(200);
    expect((await ctx.client.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'user_enabled' AND username = 'admin' AND ref = 'ram'`) as any).rows[0].n).toBe(1);
    expect(JSON.stringify((await as("admin", "GET", "/activity/lines?kind=access")).body)).toContain("Turned on user ram again");
  });

  it("refusals: your own login, the last enabled admin, twice, not disabled, not found", async () => {
    expect((await as("admin", "POST", `/auth/users/${ids.admin}/disable`)).body.error).toBe("You cannot disable your own login.");
    expect((await as("admin", "POST", `/auth/users/${ids.boss2}/disable`)).status).toBe(200);
    // boss2 is disabled, so admin is the last admin who can sign in: Delete and a role change count only enabled admins
    expect((await as("admin", "POST", `/auth/users/${ids.sita}/disable`)).status).toBe(200);
    expect((await as("admin", "POST", `/auth/users/${ids.sita}/disable`)).body.error).toBe("sita is already disabled.");
    expect((await as("admin", "POST", `/auth/users/${ids.desk}/enable`)).body.error).toBe("desk is not disabled.");
    expect((await as("admin", "POST", `/auth/users/99999/disable`)).status).toBe(404);
    expect((await as("admin", "PATCH", `/auth/users/${ids.admin}`, { role: "staff" })).body.error).toBe("This is the last admin: make someone else admin first.");
    expect((await as("admin", "POST", `/auth/users/${ids.boss2}/enable`)).status).toBe(200);
    expect((await as("boss2", "GET", "/auth/me")).status).toBe(401); // boss2's old session stays stopped after Enable
  });

  it("a disabled reception login is stopped too (before its hotel confinement)", async () => {
    expect((await as("desk", "GET", "/auth/me")).status).toBe(200);
    expect((await as("admin", "POST", `/auth/users/${ids.desk}/disable`)).status).toBe(200);
    expect((await as("desk", "GET", "/hotel/setup")).status).toBe(401);
    expect((await login("desk")).status).toBe(401);
  });

  it("Delete still says what it does: for good only without history", () => {
    const page = readFileSync(fileURLToPath(new URL("../../../lhc-cafe/src/pages/users.tsx", import.meta.url)), "utf8");
    expect(page).toContain("This deletes the login for good if it has no history.");
    expect(page).toContain("Disable ${u.username}");
  });
});

// delete-uses-disable (owner, 2026-12-26): Delete on a login with attendance history uses Disable (role and password kept, so
// Enable works); a login without history is still deleted for good
describe("Delete uses Disable for a login with history", () => {
  it("with attendance history: disabled, the role and password survive, Enable lets it sign in again", async () => {
    const { hashPassword } = await import("../lib/auth");
    const [u] = await ctx.db.insert(usersTable).values({ username: "hari", passwordHash: hashPassword(PW), role: "head_barista" }).returning();
    await ctx.db.insert(attendancePunchesTable).values({ userId: u.id, punchType: "in" });
    const before = await row(u.id);
    const r = await as("admin", "DELETE", `/auth/users/${u.id}`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ success: true, disabled: true, message: expect.stringMatching(/disabled \(kept\) instead of deleted/) });
    const after = await row(u.id);
    expect(after).toMatchObject({ role: "head_barista", passwordHash: before.passwordHash, username: "hari", disabledBy: "admin", tokenVersion: before.tokenVersion + 1 });
    expect(after.disabledAt).toBeInstanceOf(Date);
    expect((await ctx.client.query(`SELECT count(*)::int AS n FROM attendance_punches WHERE user_id = ${u.id}`) as any).rows[0].n).toBe(1);
    expect((await login("hari")).body).toEqual({ error: "This login is disabled. Ask the admin to enable it.", disabled: true });
    expect((await ctx.client.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'user_disabled' AND ref = 'hari' AND username = 'admin'`) as any).rows[0].n).toBe(1);
    // pressing Delete again changes nothing (the first who and when stay)
    expect((await as("admin", "DELETE", `/auth/users/${u.id}`)).body).toMatchObject({ disabled: true });
    expect((await row(u.id)).disabledAt).toEqual(after.disabledAt);
    // Enable works, with the same password and the same role
    expect((await as("admin", "POST", `/auth/users/${u.id}/enable`)).status).toBe(200);
    const l = await login("hari");
    expect(l.status).toBe(200);
    expect(l.body.user.role).toBe("head_barista");
    expect((await row(u.id)).role).toBe("head_barista");
  });

  it("without history: deleted for good, as before", async () => {
    const { hashPassword } = await import("../lib/auth");
    const [u] = await ctx.db.insert(usersTable).values({ username: "gita", passwordHash: hashPassword(PW), role: "staff" }).returning();
    expect((await as("admin", "DELETE", `/auth/users/${u.id}`)).status).toBe(204);
    expect(await row(u.id)).toBeUndefined();
    expect((await login("gita")).body).toEqual({ error: "Invalid credentials" });
    expect((await ctx.client.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'user_deleted' AND ref = 'gita'`) as any).rows[0].n).toBe(1);
  });

  it("the route no longer writes role \"disabled\" or a random password", () => {
    const src = readFileSync(fileURLToPath(new URL("../routes/auth.ts", import.meta.url)), "utf8");
    expect(src).not.toMatch(/role: "disabled"/);
    expect(src).not.toMatch(/randomUUID/);
  });
});

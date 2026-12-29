// Build 14 (Part B of the Build 13 brief; migration 066): roles with the café's own names. A custom role ("custom:<id>")
// has exactly what its bundles give and nothing from the locked list; its name is 2 to 40 characters, unique whatever
// the capitals and spaces, and never a built-in role's name; a switched-off role's logins are refused with a clear
// message; a role with logins cannot be deleted. Every change is in audit_log. PGlite + every migration + the real routes.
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

import { usersTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
const MIGS = readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f) && f >= "013").sort();
// These tests check results, not speed: many real requests each, slow only when the machine is loaded. 20 s (10 s for a hook)
// failed them under a full run; a real hang still fails, after two or three minutes.
vi.setConfig({ testTimeout: 120000, hookTimeout: 180000 });
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
const PW = ["cr", "test", "words", "long"].join("-"); // a test-only password, made here, never a real one

async function call(token: string | null, method: string, path: string, body?: unknown) {
  vi.setSystemTime(new Date(Date.now() + 2100));
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
const api = (who: string, method: string, path: string, body?: unknown) => call(tokens[who], method, path, body);
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
const std = async (role: string) => (await q(`SELECT id FROM access_bundles WHERE builtin_key = 'std:${role}'`))[0].id as number;
const bundle = async (name: string, grants: Record<string, string[]>) => {
  const r = await api("admin", "POST", "/auth/bundles", { name, grants });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.id as number;
};
const newRole = async (body: Record<string, unknown>) => {
  const r = await api("admin", "POST", "/auth/roles", body);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as { id: number; key: string; name: string; note: string | null };
};
// a login on a role, signed in through the real route (the token carries the role as it is in the database)
async function loginAs(username: string, role: string) {
  const made = await api("admin", "POST", "/auth/users", { username, password: PW, role });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  const r = await call(null, "POST", "/auth/login", { username, password: PW });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  tokens[username] = r.body.token;
  return made.body.id as number;
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-12T06:00:00Z"));
  ctx = await freshDb();
  for (const f of MIGS) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  const [u] = await ctx.db.insert(usersTable).values({ username: "cr_admin", passwordHash: "x", role: "admin" }).returning();
  tokens.admin = signToken({ id: u.id, username: u.username, role: "admin", tokenVersion: 0 });
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("names", () => {
  it("2 to 40 characters, never a built-in role's name, unique whatever the capitals and spaces", async () => {
    for (const name of ["x", "y".repeat(41), "Supervisor", "head chef", "Head_Chef", "ADMIN", "Administrator", "IRD officer", "disabled", "Reception"]) {
      const r = await api("admin", "POST", "/auth/roles", { name });
      expect(r.status, name).toBe(400);
    }
    const r1 = await newRole({ name: "  Front   desk  ", description: "Takes bookings" });
    expect(r1.name).toBe("Front desk");
    const twin = await api("admin", "POST", "/auth/roles", { name: "FRONT DESK" });
    expect(twin.status).toBe(400);
    expect(twin.body.error).toBe('There is a role called "Front desk" already.');
    const r2 = await newRole({ name: "Night manager" });
    const rename = await api("admin", "PATCH", `/auth/roles/${r2.id}`, { name: "front desk" });
    expect(rename.status).toBe(400);
    expect((await api("admin", "PATCH", `/auth/roles/${r2.id}`, { name: "Night lead" })).status).toBe(200);
    // the database refuses a twin too (migration 066's index), whatever the route checked
    await expect(ctx.client.query(`INSERT INTO roles (name) VALUES ('night   LEAD')`)).rejects.toThrow();
    await expect(ctx.client.query(`INSERT INTO roles (name) VALUES ('z')`)).rejects.toThrow();
  });

  // the schema push (lib/db) makes the same index as 066: '\s+' folds spaces; a lost backslash made it fold runs of "s"
  it("on a database made by the schema push alone: Boss and Bos are two names; other capitals or extra spaces are the same name", async () => {
    const pushed = await freshDb();
    try {
      const def = ((await pushed.client.query(`SELECT indexdef FROM pg_indexes WHERE indexname = 'roles_name_key'`)) as any).rows[0].indexdef as string;
      expect(def).toContain(String.raw`'\s+'`);
      const add = (name: string) => pushed.client.query(`INSERT INTO roles (name, created_by) VALUES ($1, 'test')`, [name]);
      for (const name of ["Boss", "Bos", "Bo ss"]) await add(name);
      for (const twin of ["boss ", " BOSS", "bo  ss", "Bo\tss", "BOS"]) await expect(add(twin), twin).rejects.toThrow();
    } finally { await pushed.client.close(); }
  });
});

describe("copy a built-in role", () => {
  it("gets the built-in role's bundles; the admin and the IRD login cannot be copied; reception's confinement is not copied", async () => {
    const c = await newRole({ name: "Barista two", copyFrom: "staff" });
    expect((await q(`SELECT bundle_id FROM role_bundles WHERE role = '${c.key}'`)).map(r => r.bundle_id)).toEqual([await std("staff")]);
    const staffAccess = (await api("admin", "GET", "/auth/access")).body.roles;
    expect(staffAccess[c.key].label).toBe("Barista two");
    expect(staffAccess[c.key].custom).toBe(true);
    expect(staffAccess[c.key].access).toEqual(staffAccess.staff.access);
    for (const from of ["admin", "ird"]) expect((await api("admin", "POST", "/auth/roles", { name: `Copy of ${from}`, copyFrom: from })).status).toBe(400);
    const rc = await newRole({ name: "Desk helper", copyFrom: "reception" });
    expect(rc.note).toContain("not kept to them");
    expect(staffAccess[c.key].confined ?? null).toBeNull();
  });
});

describe("a custom role has exactly its bundles", () => {
  it("opens the pages its bundles give, nothing else, and nothing from the locked list", async () => {
    const r = await newRole({ name: "Expense clerk" });
    const b = await bundle("Expenses only", { expenses: ["view", "add", "change"], pos: ["view"] });
    expect((await api("admin", "PUT", `/auth/roles/${r.key}/bundles`, { bundleIds: [b] })).status).toBe(200);
    await loginAs("cr_clerk", r.key);
    const me = await api("cr_clerk", "GET", "/auth/me");
    expect(me.body.roleLabel).toBe("Expense clerk");
    expect(me.body.access.expenses.edit).toBe(true);
    expect(me.body.access.suppliers?.view ?? false).toBe(false);
    expect((await api("cr_clerk", "GET", "/expenses")).status).toBe(200);
    expect((await api("cr_clerk", "GET", "/suppliers")).status).toBe(403);
    // the locked list: users, roles, bundles, the activity log, the IRD login
    for (const [m, p] of [["GET", "/auth/users"], ["GET", "/auth/roles"], ["GET", "/auth/access"], ["POST", "/auth/roles"], ["GET", "/activity/people"]] as const)
      expect((await api("cr_clerk", m, p, m === "POST" ? { name: "Mine" } : undefined)).status, p).toBe(403);
    // the customer search follows a page that picks a customer (the till here)
    expect((await api("cr_clerk", "GET", "/accounts/customers?search=a")).status).toBe(200);
    const none = await newRole({ name: "Nothing yet" });
    await loginAs("cr_none", none.key);
    expect((await api("cr_none", "GET", "/accounts/customers?search=a")).status).toBe(403);
    expect((await api("cr_none", "GET", "/expenses")).status).toBe(403);
  });

  it("separation of duties: a warning to confirm, in the role's own name", async () => {
    const r = await newRole({ name: "Cash and cards" });
    const b = await bundle("Drawer and settlements", { cash_drawer: ["view", "add"], settlements: ["view", "add", "change"] });
    const ask = await api("admin", "PUT", `/auth/roles/${r.key}/bundles`, { bundleIds: [b] });
    expect(ask.status).toBe(409);
    expect(ask.body.warnings.join(" ")).toContain("Cash and cards: ");
    expect((await api("admin", "PUT", `/auth/roles/${r.key}/bundles`, { bundleIds: [b], confirmWarnings: true })).status).toBe(200);
  });
});

describe("switch off and delete", () => {
  it("a switched-off role's login is refused with its own message, at sign-in and on the next request", async () => {
    const r = await newRole({ name: "Weekend help", copyFrom: "staff" });
    await loginAs("cr_weekend", r.key);
    expect((await api("cr_weekend", "GET", "/auth/me")).status).toBe(200);
    const off = await api("admin", "PATCH", `/auth/roles/${r.id}`, { active: false });
    expect(off.status).toBe(200);
    const msg = 'Your role "Weekend help" is switched off, so this login cannot be used now. Ask the admin.';
    const me = await api("cr_weekend", "GET", "/auth/me");
    expect(me.status).toBe(401);
    expect(me.body.error).toBe(msg);
    const login = await call(null, "POST", "/auth/login", { username: "cr_weekend", password: PW });
    expect(login.status).toBe(401);
    expect(login.body.error).toBe(msg);
    // a login cannot be put on a switched-off role
    const other = await api("admin", "POST", "/auth/users", { username: "cr_late", password: PW, role: r.key });
    expect(other.status).toBe(400);
    expect(other.body.error).toContain("switched off");
    expect((await api("admin", "PATCH", `/auth/roles/${r.id}`, { active: true })).status).toBe(200);
    expect((await api("cr_weekend", "GET", "/auth/me")).status).toBe(200);
  });

  it("a role with logins cannot be deleted; without, it goes with its bundle links (the bundles stay)", async () => {
    const r = await newRole({ name: "Temporary", copyFrom: "staff" });
    const uid = await loginAs("cr_temp", r.key);
    const refused = await api("admin", "DELETE", `/auth/roles/${r.id}`);
    expect(refused.status).toBe(409);
    expect(refused.body.error).toContain('1 login has the role "Temporary"');
    expect((await api("admin", "PATCH", `/auth/users/${uid}`, { role: "staff" })).status).toBe(200);
    expect((await api("admin", "DELETE", `/auth/roles/${r.id}`)).status).toBe(200);
    expect(await q(`SELECT * FROM role_bundles WHERE role = '${r.key}'`)).toEqual([]);
    expect(await q(`SELECT * FROM access_bundles WHERE id = ${await std("staff")}`)).toHaveLength(1);
    expect((await api("admin", "PATCH", `/auth/users/${uid}`, { role: r.key })).status).toBe(400);
  });

  it("an unknown role is refused for a login", async () => {
    expect((await api("admin", "POST", "/auth/users", { username: "cr_x", password: PW, role: "custom:9999" })).status).toBe(400);
    expect((await api("admin", "POST", "/auth/users", { username: "cr_y", password: PW, role: "owner" })).status).toBe(400);
  });
});

describe("the record", () => {
  it("audit_log has every change in words; the Activity screen shows a custom role by its name", async () => {
    const lines = (await q(`SELECT detail FROM audit_log WHERE action = 'page access changed' AND detail LIKE 'role "%' ORDER BY id`)).map(r => r.detail);
    expect(lines).toContain('role "Front desk" created with no bundle');
    expect(lines).toContain('role "Night manager" renamed to "Night lead"');
    expect(lines.some(l => l.startsWith('role "Barista two" created as a copy of Staff ('))).toBe(true);
    expect(lines).toContain('role "Weekend help" switched off (1 login cannot sign in while it is off)');
    expect(lines).toContain('role "Weekend help" switched on (1 login can sign in again)');
    expect(lines).toContain('role "Temporary" deleted');
    const changed = (await q(`SELECT detail FROM audit_log WHERE action = 'user_changed' AND ref = 'cr_temp'`)).map(r => r.detail);
    expect(changed).toContain('role "Temporary" to staff');
    // row_history keeps the old version of each changed or deleted role (migration 066's trigger): a rename, off, on, a delete
    expect((await q(`SELECT operation FROM row_history WHERE table_name = 'roles' ORDER BY id`)).map(r => r.operation)).toEqual(["UPDATE", "UPDATE", "UPDATE", "DELETE"]);
    const people = (await api("admin", "GET", "/activity/people")).body.people;
    expect(people.find((p: any) => p.username === "cr_clerk").role).toBe("Expense clerk");
    const list = (await api("admin", "GET", "/auth/roles")).body;
    expect(list.roles.find((r: any) => r.name === "Expense clerk").users).toBe(1);
    expect(list.builtIn.map((r: any) => r.key)).toContain("head_chef");
  });
});

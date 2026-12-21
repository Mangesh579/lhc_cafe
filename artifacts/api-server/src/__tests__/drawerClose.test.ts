// Build 13 A3 (owner's brief 2026-12-21): closing the cash drawer is its own action, "Close the drawer at the end of the day"
// (drawer_close), held by default by the roles that could close before (the Cash drawer's Edit roles: accountant, supervisor,
// head barista). A bundle with View + Close closes and does nothing else; Edit without Close no longer closes; reopening stays
// the admin's. Migration 064 gives the new actions to custom bundles that did the same work before (and is idempotent).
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
import { usersTable, accessBundlesTable, accessBundleAreasTable, accessBundleActionsTable, roleBundlesTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

const MIG = readFileSync(fileURLToPath(new URL("../../../../db/migrations/064_count_cycle_cash_voucher.sql", import.meta.url)), "utf8");
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
async function bundle(name: string, areas: Record<string, string>, actions: [string, string][] = []) {
  const [b] = await ctx.db.insert(accessBundlesTable).values({ name, createdBy: "test" }).returning();
  for (const [area, level] of Object.entries(areas)) await ctx.db.insert(accessBundleAreasTable).values({ bundleId: b.id, area, level });
  for (const [area, action] of actions) await ctx.db.insert(accessBundleActionsTable).values({ bundleId: b.id, area, action });
  return b.id as number;
}
const give = async (role: string, ...ids: number[]) => {
  await q(`DELETE FROM role_bundles WHERE role = '${role}'`);
  for (const id of ids) await ctx.db.insert(roleBundlesTable).values({ role, bundleId: id, assignedBy: "test" });
  (await import("../lib/access")).clearAccessCache();
};
let day = 0;
const nextDay = () => `2026-12-${String(10 + ++day).padStart(2, "0")}`;
async function openDay(d: string) { expect((await api("admin", "POST", "/cash/open", { date: d, openingBalance: 1000 })).status).toBe(201); }

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-21T06:00:00Z"));
  ctx = await freshDb();
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const [username, role] of [["admin", "admin"], ["acct", "accountant"], ["sup", "supervisor"], ["hb", "head_barista"], ["staff", "staff"], ["chef", "head_chef"]]) {
    const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
    tokens[username] = signToken({ id: u.id, username, role, tokenVersion: 0 });
  }
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("closing the drawer", () => {
  it("the built-in roles behave as before: the accountant, a supervisor and the head barista close; staff and the head chef do not", async () => {
    for (const who of ["acct", "sup", "hb"]) { const d = nextDay(); await openDay(d); expect((await api(who, "POST", "/cash/close", { date: d, counted: 1000 })).status).toBe(200); }
    const d = nextDay(); await openDay(d);
    for (const who of ["staff", "chef"]) expect((await api(who, "POST", "/cash/close", { date: d, counted: 1000 })).status).toBe(403);
    const { can } = await import("../lib/access");
    for (const r of ["accountant", "supervisor", "head_barista"]) expect(await can(r, "cash_drawer", "drawer_close")).toBe(true);
    for (const r of ["staff", "head_chef", "reception", "housekeeping"]) expect(await can(r, "cash_drawer", "drawer_close")).toBe(false);
  });

  it("a bundle with View + Close: closes the day, and nothing else on the drawer (no opening, no payout, no movement)", async () => {
    await give("staff", await bundle("View and close (test)", { cash_drawer: "view" }, [["cash_drawer", "drawer_close"]]));
    const d = nextDay();
    expect((await api("staff", "POST", "/cash/open", { date: d, openingBalance: 500 })).status).toBe(403);
    await openDay(d);
    expect((await api("staff", "POST", "/cash/payout", { date: d, amount: 10, category: "Water", vendor: "jar" })).status).toBe(403);
    expect((await api("staff", "POST", "/cash/movements", { date: d, kind: "other_out", amount: 10, accountCode: "7100" })).status).toBe(403);
    expect((await api("staff", "GET", `/cash/day?date=${d}`)).status).toBe(200);
    expect((await api("staff", "POST", "/cash/close", { date: d, counted: 990 })).status).toBe(400); // the difference needs a note, as before
    const r = await api("staff", "POST", "/cash/close", { date: d, counted: 990, note: "Rs 10 short, a coin missing" });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ expected: 1000, counted: 990, difference: -10 });
    expect((await api("staff", "POST", "/cash/reopen", { date: d, reason: "x" })).status).toBe(403); // reopening stays the admin's
  });

  it("Edit on the drawer without Close: opens, pays out and records movements, but does not close", async () => {
    await give("staff", await bundle("Drawer edit, no close (test)", { cash_drawer: "edit" }));
    const d = nextDay();
    expect((await api("staff", "POST", "/cash/open", { date: d, openingBalance: 1000 })).status).toBe(201);
    expect((await api("staff", "POST", "/cash/close", { date: d, counted: 1000 })).status).toBe(403);
    await give("staff");
  });

  it("migration 064 gives drawer_close, cash_voucher_add and cash_voucher_review to the custom bundles that did that work, twice = once", async () => {
    const edit = await bundle("old drawer edit (test)", { cash_drawer: "edit", purchases: "edit" });
    const change = await bundle("old drawer change (test)", { cash_drawer: "view" }, [["cash_drawer", "change"], ["purchases", "add"]]);
    const viewOnly = await bundle("old drawer view (test)", { cash_drawer: "view", purchases: "view" });
    await give("accountant", viewOnly);
    await ctx.client.exec(MIG); await ctx.client.exec(MIG);
    const rows = await q(`SELECT bundle_id, area, action FROM access_bundle_actions WHERE action IN ('drawer_close', 'cash_voucher_add', 'cash_voucher_review') ORDER BY bundle_id, action`);
    const of = (id: number) => rows.filter(r => r.bundle_id === id).map(r => r.action);
    expect(of(edit)).toEqual(["cash_voucher_add", "drawer_close"]);
    expect(of(change)).toEqual(["cash_voucher_add", "drawer_close"]);
    expect(of(viewOnly)).toEqual(["cash_voucher_review"]); // the accountant's own custom bundle that sees Purchase bills
    expect(await q("SELECT count(*)::int AS n FROM access_bundle_actions WHERE bundle_id IN (SELECT id FROM access_bundles WHERE builtin_key IS NOT NULL)")).toEqual([{ n: 0 }]);
    await give("accountant");
  });
});

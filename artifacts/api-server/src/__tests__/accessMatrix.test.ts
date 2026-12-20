// Page access (owner, 2026-12-02): who is refused (403) on every route, for every role. fixtures/access-baseline.json was
// recorded on the code before the access grid existed (commit 7d0e44e); the grid reproduced it exactly (fea920f). It was
// then re-recorded once for the owner's answer 1b (17 routes no longer open to the accountant: creating or changing orders,
// table requests and occupied tables, loyalty customers, the Staff page). With no grid rows, the matrix must match it.
// Writes are sent with an empty body, so a role that gets past the access check usually stops at validation (400).
// ACCESS_BASELINE_WRITE=1 records the file instead of comparing (only on purpose, when the access rules change).
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});
vi.mock("resend", () => ({ Resend: class { emails = { send: async () => ({ id: "test" }) }; } }));

import { usersTable, accessBundlesTable, accessBundleAreasTable, accessBundleActionsTable, roleBundlesTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
const MIGS = readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f) && f >= "013").sort();
const BASELINE = fileURLToPath(new URL("./fixtures/access-baseline.json", import.meta.url));
export const ROLES = ["admin", "accountant", "supervisor", "staff", "head_chef", "head_barista", "reception", "housekeeping", "ird"]; // ird: Build 5 Part D (lib/ird.ts), refused everywhere but its fixed list
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
let spareUser = 0;

export function routesOf(router: any, prefix: string, publicRouter: any, out: { method: string; path: string }[] = []) {
  for (const layer of router.stack ?? []) {
    if (layer.route) for (const m of Object.keys(layer.route.methods)) out.push({ method: m.toUpperCase(), path: prefix + layer.route.path });
    else if (layer.handle?.stack) routesOf(layer.handle, layer.handle === publicRouter ? `${prefix}/public` : prefix, publicRouter, out);
  }
  return out;
}
const PARAMS: Record<string, string> = { y: "2083", m: "9", kot: "1", id: "1", day: "2027-01-10", date: "2027-01-10", code: "1200", type: "order", year: "2083", month: "9", report: "trial-balance", userId: "1", customerId: "1", token: "x", machine: "qr", runId: "1", enrolmentId: "1", tableId: "1" };
const fill = (p: string) => p.startsWith("/auth/users/:id") ? p.replace(":id", String(spareUser)) : p.replace(/:(\w+)/g, (_, k) => PARAMS[k] ?? "1");
const QUERY = "?month=2083-09&from=2026-12-16&to=2027-01-10&at=2027-01-10&date=2027-01-10&day=2027-01-10&format=xlsx&batchId=1&customerId=1";
// these change the session or the caller's own login: not part of the matrix
const SKIP = (r: { method: string; path: string }) => r.path.startsWith("/public") || /logout|change-password|\/auth\/login/.test(r.path);

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-12T06:00:00Z"));
  ctx = await freshDb();
  for (const f of MIGS) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const role of ROLES) {
    const [u] = await ctx.db.insert(usersTable).values({ username: `acc_${role}`, passwordHash: "x", role }).returning();
    tokens[role] = signToken({ id: u.id, username: u.username, role, tokenVersion: 0 });
  }
  [{ id: spareUser }] = await ctx.db.insert(usersTable).values({ username: "acc_spare", passwordHash: "x", role: "staff" }).returning();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

// "METHOD path" -> the roles refused with 403
export async function accessMatrix(roles = ROLES, tok = tokens) {
  const { default: router } = await import("../routes/index");
  const { default: publicRouter } = await import("../routes/public");
  const routes = routesOf(router, "", publicRouter).filter(r => !SKIP(r));
  const m: Record<string, string[]> = {};
  for (const role of roles) for (const r of routes) {
    vi.setSystemTime(new Date(Date.now() + 2100)); // stay inside the rate limits
    const url = base + fill(r.path) + (r.method === "GET" && !r.path.includes("?") ? QUERY : "");
    const res = await fetch(url, { method: r.method, headers: { "content-type": "application/json", Authorization: `Bearer ${tok[role]}` }, body: r.method === "GET" ? undefined : "{}" });
    await res.arrayBuffer();
    const key = `${r.method} ${r.path}`;
    m[key] ??= [];
    if (res.status === 403) m[key].push(role);
  }
  return Object.fromEntries(Object.entries(m).sort(([a], [b]) => a.localeCompare(b)));
}

describe("the access matrix", () => {
  it("every route refuses exactly the roles it refused before the grid (the defaults change nothing)", async () => {
    const now = await accessMatrix();
    expect(Object.keys(now).length).toBeGreaterThan(350);
    if (process.env.ACCESS_BASELINE_WRITE) { writeFileSync(BASELINE, JSON.stringify(now, null, 1) + "\n"); return; }
    expect(existsSync(BASELINE)).toBe(true);
    const before = JSON.parse(readFileSync(BASELINE, "utf8"));
    const diff: string[] = [];
    for (const k of Object.keys(before)) {
      const a = before[k].join(","), b = (now[k] ?? ["(gone)"]).join(",");
      if (a !== b) diff.push(`${k}: before [${a}] now [${b}]`);
    }
    expect(diff).toEqual([]);
    // routes added after the baseline (the grid's own) are the admin's only
    for (const k of Object.keys(now).filter(k => !before[k])) expect([k, now[k]]).toEqual([k, ROLES.filter(r => r !== "admin")]);
  }, 900000);

  it("every route is on the access list (a new route must be given its area or marked fixed)", async () => {
    const { specOf } = await import("../lib/access");
    const { default: router } = await import("../routes/index");
    const { default: publicRouter } = await import("../routes/public");
    const missing = routesOf(router, "", publicRouter).filter(r => !SKIP(r)).map(r => `${r.method} ${r.path}`).filter(k => !specOf(k));
    expect(missing).toEqual([]);
  });

  it("the bundles really decide: one bundle with every area opens every area route; an empty bundle closes them all", async () => {
    const { AREAS, GRID_ROLES, specOf, clearAccessCache, actionsOf } = await import("../lib/access");
    const CAFE = ["accountant", "supervisor", "staff", "head_chef", "head_barista"]; // reception and housekeeping stay confined to their screens
    const saved = ((await ctx.client.query("SELECT role, bundle_id FROM role_bundles")) as any).rows as any[];
    const give = async (areas: Record<string, string>, everyAction = false) => {
      await ctx.client.exec("DELETE FROM role_bundles");
      const [b] = await ctx.db.insert(accessBundlesTable).values({ name: `test ${Object.keys(areas).length} ${Date.now()}`, createdBy: "test" }).returning();
      const rows = Object.entries(areas).map(([area, level]) => ({ bundleId: b.id, area, level }));
      if (rows.length) await ctx.db.insert(accessBundleAreasTable).values(rows);
      // Build 11: every action of every page as well (delete, print...)
      const acts = everyAction ? AREAS.flatMap(a => actionsOf(a).filter(x => !["view", "add", "change"].includes(x)).map(action => ({ bundleId: b.id, area: a.key, action }))) : [];
      if (acts.length) await ctx.db.insert(accessBundleActionsTable).values(acts);
      for (const role of GRID_ROLES) await ctx.db.insert(roleBundlesTable).values({ role, bundleId: b.id, assignedBy: "test" });
      clearAccessCache();
    };
    const areaRoutes = (m: Record<string, string[]>) => Object.entries(m).filter(([k]) => { const s = specOf(k); return s && typeof s === "object"; });
    await give(Object.fromEntries(AREAS.map(a => [a.key, a.levels.includes("edit") ? "edit" : "view"])), true);
    const open = await accessMatrix(CAFE);
    const stillRefused = areaRoutes(open).filter(([, refused]) => refused.length).map(([k, r]) => `${k} [${r.join(",")}]`);
    await give({});
    const closed = await accessMatrix(CAFE);
    const stillOpen = areaRoutes(closed).filter(([, refused]) => refused.length < CAFE.length).map(([k, r]) => `${k} [${CAFE.filter(x => !r.includes(x)).join(",")} pass]`);
    await ctx.client.exec("DELETE FROM role_bundles");
    for (const r of saved) await ctx.db.insert(roleBundlesTable).values({ role: r.role, bundleId: r.bundle_id, assignedBy: "test" });
    clearAccessCache();
    expect(stillRefused).toEqual([]);
    expect(stillOpen).toEqual([]);
  }, 900000);
});

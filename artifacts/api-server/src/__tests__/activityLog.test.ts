// Build 12 (owner's brief 2026-12-20, migration 063): the activity log engine. A line is written only after the action
// succeeded; a request that fails its checks writes nothing; a failing log write neither stops nor rolls back the action;
// a refusal by access writes one 'refused' line per person, page and action per minute with a count; a page with costs or
// payroll writes "Opened <page>" once per person, page and Nepal day; the table is insert-only and cannot be truncated
// (also as the app role with TEST_PG_APP=1). PGlite + every migration (and real PostgreSQL in pnpm test:pg).
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import express from "express";

const holder = vi.hoisted(() => ({ db: null as any, failActivity: false }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => {
    if (k === "insert") return (t: any) => { if (holder.failActivity && t === actual.activityLogTable) throw new Error("log down"); return holder.db.insert(t); };
    const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v;
  } });
  return { ...actual, db };
});
vi.mock("resend", () => ({ Resend: class { emails = { send: async () => ({ id: "test" }) }; } }));

import { usersTable, cafeTablesTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";
import { logActivity, watchActivity, flushRefusals, activityStats, __resetActivityForTests } from "../lib/activity";

const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
const MIGS = readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f) && f >= "013").sort();
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "", mini: any, miniBase = "";
const tokens: Record<string, string> = {};
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
const lines = () => q(`SELECT username, role, page, action, outcome, what, ref_type, ref_id, count FROM activity_log ORDER BY id`);
const settle = () => new Promise(r => setTimeout(r, 150)); // the line is written after the response has gone out
async function api(who: string, method: string, path: string, body?: unknown) {
  vi.setSystemTime(new Date(Date.now() + 2100));
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-12T06:00:00Z"));
  ctx = await freshDb();
  for (const f of MIGS) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const role of ["admin", "accountant", "staff", "reception", "housekeeping"]) {
    const [u] = await ctx.db.insert(usersTable).values({ username: `al_${role}`, passwordHash: "x", role }).returning();
    tokens[role] = signToken({ id: u.id, username: u.username, role, tokenVersion: 0 });
  }
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  // a route of its own: the engine without any page's sentences (they are tested page by page)
  const m = express();
  m.use(express.json());
  m.post("/tables", (req: any, res, next) => { req.user = { id: 1, username: "al_admin", role: "admin" }; watchActivity(req, res); next(); }, async (req: any, res) => {
    if (!req.body?.name) { res.status(400).json({ error: "name is required" }); return; }
    const [t] = await ctx.db.insert(cafeTablesTable).values({ name: req.body.name, tableNumber: 9000 + Number(String(req.body.name).slice(-1)), token: `act-${req.body.name}` }).returning();
    logActivity(req, { page: "tables", action: "add", what: `Added table ${t.name}`, refType: "table", refId: t.id });
    res.json(t);
  });
  await new Promise<void>(resolve => { mini = m.listen(0, "127.0.0.1", () => resolve()); });
  miniBase = `http://127.0.0.1:${(mini.address() as AddressInfo).port}`;
}, 300000);
afterAll(async () => { __resetActivityForTests(); await new Promise(r => mini?.close(r)); await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); }, 120000);

const post = (body: unknown) => fetch(miniBase + "/tables", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("migration 063", () => {
  it("runs twice without error and makes the table, its indexes and both guards", async () => {
    await ctx.client.exec(readFileSync(dir + "063_activity_log.sql", "utf8"));
    expect((await q(`SELECT indexname FROM pg_indexes WHERE tablename = 'activity_log' ORDER BY 1`)).map(r => r.indexname))
      .toEqual(["activity_log_at", "activity_log_page_at", "activity_log_pkey", "activity_log_user_at"]);
    expect((await q(`SELECT tgname FROM pg_trigger WHERE tgrelid = 'activity_log'::regclass AND NOT tgisinternal ORDER BY 1`)).map(r => r.tgname))
      .toEqual(["activity_log_no_change", "activity_log_no_truncate"]);
  });
});

describe("the write", () => {
  it("success writes one 'done' line with the route's sentence; a failed check writes nothing", async () => {
    const before = (await lines()).length;
    expect((await post({})).status).toBe(400);
    expect((await post({ name: "T-act-1" })).status).toBe(200);
    await settle();
    const l = (await lines()).slice(before);
    expect(l).toEqual([expect.objectContaining({ username: "al_admin", role: "admin", page: "tables", action: "add", outcome: "done", what: "Added table T-act-1", ref_type: "table", count: 1 })]);
  });
  it("a failing log write neither stops nor rolls back the action, and is counted", async () => {
    const failed = activityStats.failed, before = (await lines()).length;
    holder.failActivity = true;
    const r = await post({ name: "T-act-2" });
    await settle();
    holder.failActivity = false;
    expect(r.status).toBe(200);
    expect(await q(`SELECT name FROM cafe_tables WHERE name = 'T-act-2'`)).toHaveLength(1);
    expect((await lines()).length).toBe(before);
    expect(activityStats.failed).toBe(failed + 1);
    const h: any = await fetch(base + "/healthz").then(x => x.json());
    expect(h.activityLogFailed).toBe(failed + 1);
  });
});

describe("refused attempts", () => {
  it("one line per person, page and action per minute, with the count", async () => {
    const before = (await lines()).length;
    for (let i = 0; i < 3; i++) expect((await api("staff", "POST", "/menu-items", { name: "x" })).status).toBe(403);
    expect((await api("staff", "DELETE", "/menu-items/1")).status).toBe(403);
    await flushRefusals(); await settle();
    const l = (await lines()).slice(before);
    expect(l).toEqual([
      expect.objectContaining({ username: "al_staff", role: "staff", page: "menu", action: "add", outcome: "refused", count: 3, what: "Tried to add to Menu but was not allowed (3 times in a minute)" }),
      expect.objectContaining({ page: "menu", action: "delete", outcome: "refused", count: 1, what: "Tried to delete from Menu but was not allowed" }),
    ]);
  });
  it("a refused plain view writes nothing", async () => {
    const before = (await lines()).length;
    expect((await api("staff", "GET", "/payroll/employees")).status).toBe(403);
    await flushRefusals(); await settle();
    expect((await lines()).length).toBe(before);
  });
});

describe("reception and housekeeping turned away by their page limits", () => {
  it("the same 403 and words as before; one capped refusal line each", async () => {
    const before = (await lines()).length;
    for (let i = 0; i < 2; i++) {
      const r = await api("reception", "GET", "/orders");
      expect(r).toEqual({ status: 403, body: { error: "Reception can use the Hotel page only." } });
    }
    expect(await api("reception", "POST", "/orders", { items: [] })).toEqual({ status: 403, body: { error: "Reception can use the Hotel page only." } });
    expect(await api("housekeeping", "GET", "/hotel/reservations")).toEqual({ status: 403, body: { error: "Housekeeping can use the Housekeeping screen only." } });
    expect((await api("reception", "GET", "/stays")).status).toBe(200); // still let through
    await flushRefusals(); await settle();
    expect((await lines()).slice(before)).toEqual([
      expect.objectContaining({ username: "al_reception", role: "reception", page: "pos", action: "view", outcome: "refused", count: 2, what: "Tried to open POS but was not allowed (2 times in a minute)" }),
      expect.objectContaining({ username: "al_reception", page: "pos", action: "add", outcome: "refused", count: 1, what: "Tried to add to POS but was not allowed" }),
      expect.objectContaining({ username: "al_housekeeping", role: "housekeeping", outcome: "refused", count: 1 }),
    ]);
  });
});

describe("Opened <page>", () => {
  it("payroll: once per person, page and Nepal day; other views write nothing", async () => {
    const before = (await lines()).length;
    for (let i = 0; i < 3; i++) expect((await api("accountant", "GET", "/payroll/employees")).status).toBe(200);
    expect((await api("accountant", "GET", "/tables")).status).toBe(200);
    await settle();
    expect((await lines()).slice(before)).toEqual([expect.objectContaining({ username: "al_accountant", page: "payroll", action: "view", outcome: "done", what: "Opened Payroll" })]);
    vi.setSystemTime(new Date(Date.now() + 24 * 3600_000)); // the next Nepal day (a fresh token: they last 8 hours)
    const { signToken } = await import("../lib/auth");
    const [u] = await q(`SELECT id, username FROM users WHERE username = 'al_accountant'`);
    tokens.accountant = signToken({ id: u.id, username: u.username, role: "accountant", tokenVersion: 0 });
    expect((await api("accountant", "GET", "/payroll/employees")).status).toBe(200);
    await settle();
    expect((await lines()).slice(before)).toHaveLength(2);
  });
});

describe("the table is insert-only (as the routes' own connection: the app role with TEST_PG_APP=1)", () => {
  const refused = async (s: string) => { try { await ((ctx as any).pool ?? ctx.client).query(s); return "allowed"; } catch { return "refused"; } };
  it("no UPDATE, DELETE or TRUNCATE; INSERT and SELECT work", async () => {
    expect(await refused(`UPDATE activity_log SET what = 'x'`)).toBe("refused");
    expect(await refused(`DELETE FROM activity_log`)).toBe("refused");
    expect(await refused(`TRUNCATE activity_log`)).toBe("refused");
    expect(await refused(`INSERT INTO activity_log (action, what) VALUES ('add', 'probe')`)).toBe("allowed");
    expect(await refused(`SELECT count(*) FROM activity_log`)).toBe("allowed");
    expect(await refused(`INSERT INTO activity_log (action, what) VALUES ('add', '')`)).toBe("refused"); // an empty sentence
  });
});

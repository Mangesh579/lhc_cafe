// Build 12 (owner's brief 2026-12-20): Users > Activity stays quick on a year of data. Run on purpose only (it fills
// 300,000 activity lines and 20,000 sign-ins, a year of a busy café), on the local test PostgreSQL:
//   ACTIVITY_SPEED=1 TEST_PG_URL=postgres://postgres@localhost:15546/postgres npx vitest run src/__tests__/activitySpeed.test.ts
// It prints the time of each screen request and fails if one takes more than 1.5 s.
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
const ROWS = 300_000, LOGINS = 20_000;
let ctx: Awaited<ReturnType<typeof freshDb>>, server: any, base = "", token = "";
const run = process.env.ACTIVITY_SPEED ? describe : describe.skip;

run("Users > Activity on a year of data", () => {
  beforeAll(async () => {
    ctx = await freshDb();
    for (const f of MIGS) await ctx.client.exec(readFileSync(dir + f, "utf8"));
    holder.db = ctx.db;
    const names = ["sp_admin", "sp_acct", "sp_sup", "sp_cash1", "sp_cash2", "sp_chef", "sp_barista", "sp_rec"];
    for (const [i, n] of names.entries()) await ctx.db.insert(usersTable).values({ username: n, passwordHash: "x", role: i ? "staff" : "admin" });
    const t0 = Date.now();
    // a year back from 2027-01-12, evenly spread; 8 people, 12 pages, every 50th line refused
    await ctx.client.exec(`INSERT INTO activity_log (at, user_id, username, role, page, action, outcome, what)
      SELECT timestamptz '2027-01-12T12:00:00Z' - ((g * 105.12) || ' seconds')::interval, u.id, u.username, u.role,
        (ARRAY['pos','menu','order_log','stock_kitchen','stock_drinks','purchases','expenses','hotel_desk','hotel_money','school','payroll','accounts'])[1 + g % 12],
        (ARRAY['add','change','change','delete','print','export'])[1 + g % 6], CASE WHEN g % 50 = 0 THEN 'refused' ELSE 'done' END,
        'Changed the price of item ' || g || ' from Rs ' || (g % 900) || ' to Rs ' || (g % 900 + 20)
      FROM generate_series(1, ${ROWS}) g JOIN users u ON u.username = (ARRAY[${names.map(n => `'${n}'`).join(",")}])[1 + g % 8]`);
    await ctx.client.exec(`INSERT INTO audit_log (at, username, action, detail) SELECT timestamptz '2027-01-12T12:00:00Z' - ((g * 1576.8) || ' seconds')::interval,
      (ARRAY[${names.map(n => `'${n}'`).join(",")}])[1 + g % 8], 'login', 'role staff' FROM generate_series(1, ${LOGINS}) g; ANALYZE activity_log; ANALYZE audit_log;`);
    const [size] = (await ctx.client.query(`SELECT pg_size_pretty(pg_total_relation_size('activity_log')) AS s`) as any).rows;
    console.log(`filled ${ROWS} lines and ${LOGINS} sign-ins in ${Date.now() - t0} ms; activity_log with its indexes: ${size.s}`);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-12T12:30:00Z"));
    const { signToken } = await import("../lib/auth");
    const [admin] = (await ctx.client.query(`SELECT id FROM users WHERE username = 'sp_admin'`) as any).rows;
    token = signToken({ id: admin.id, username: "sp_admin", role: "admin", tokenVersion: 0 });
    const { default: app } = await import("../app");
    await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  }, 900000);
  afterAll(async () => { server?.close(); vi.useRealTimers(); });

  it("every screen request answers within 1.5 s", async () => {
    const times: [string, number, number][] = [];
    for (const [label, path] of [
      ["By person", "/activity/people"], ["By page", "/activity/pages"], ["Today", "/activity/lines"],
      ["This month, one person", "/activity/lines?from=2026-12-16&to=2027-01-12&user=sp_cash1"], ["A year, one page", "/activity/lines?from=2026-01-12&to=2027-01-12&page=payroll"],
      ["A year, Not allowed", "/activity/lines?from=2026-01-12&to=2027-01-12&kind=refused"], ["A year, search", "/activity/lines?from=2026-01-12&to=2027-01-12&q=item%2012345"],
      ["A year, page 100", "/activity/lines?from=2026-01-12&to=2027-01-12&p=100"], ["A line's panel", "/activity/lines/a150000"],
      ["CSV, one month", "/activity/download?from=2026-12-16&to=2027-01-12&user=sp_cash1"],
    ] as const) {
      await fetch(base + path, { headers: { Authorization: `Bearer ${token}` } }); // warm
      const t = performance.now();
      const r = await fetch(base + path, { headers: { Authorization: `Bearer ${token}` } });
      const body = await r.text();
      const ms = Math.round(performance.now() - t);
      expect(r.status, label).toBe(200);
      times.push([label, ms, path.startsWith("/activity/lines?") ? JSON.parse(body).total : body.length]);
    }
    console.log(times.map(([l, ms, n]) => `${l}: ${ms} ms (${n})`).join("\n"));
    for (const [l, ms] of times) expect(ms, l).toBeLessThan(1500);
  }, 300000);
});

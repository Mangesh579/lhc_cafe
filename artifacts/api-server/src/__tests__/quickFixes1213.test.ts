// Quick fixes of 2026-12-13 on the real routes (PGlite, every migration): (1) the admin changes a drawer day's opening cash
// with a note, open or closed, and the expected cash and the close difference follow; staff roles cannot; posted, locked
// and closed-month days are refused; the history is on the day. (2) The QR page's points rule comes from the server.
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

import { usersTable, menuItemsTable, menuCategoriesTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
let sign: () => void = () => {};
const setNow = (day: string, hh = "06:00") => { vi.setSystemTime(new Date(`${day}T${hh}:00Z`)); sign(); };
const ids: Record<string, number> = {};
async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
const ok = async (who: string, method: string, path: string, body?: unknown) => { const r = await api(who, method, path, body); expect(r.status, `${method} ${path}: ${JSON.stringify(r.body)}`).toBeLessThan(300); return r.body; };
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  ctx = await freshDb();
  const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
  for (const f of readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f)).sort()) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  const users: [string, number][] = [];
  for (const role of ["admin", "accountant", "supervisor", "staff"]) { const [u] = await ctx.db.insert(usersTable).values({ username: role, passwordHash: "x", role }).returning(); users.push([role, u.id]); }
  sign = () => { for (const [role, id] of users) tokens[role] = signToken({ id, username: role, role, tokenVersion: 0 }); };
  setNow("2026-12-16", "02:00");
  const [coffee] = await ctx.db.insert(menuCategoriesTable).values({ name: "Coffee", revenueKind: "beverage" }).returning();
  [{ id: ids.latte }] = await ctx.db.insert(menuItemsTable).values({ name: "Latte", price: "100", categoryId: coffee.id }).returning();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  await ok("supervisor", "POST", "/cash/open", { date: "2026-12-16", openingBalance: 5000 });
}, 300000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("1. Opening cash: the admin changes it with a note, kept as history", () => {
  it("staff roles see it but cannot change it; a note is required", async () => {
    for (const who of ["supervisor", "accountant", "staff"]) expect((await api(who, "POST", "/cash/opening", { date: "2026-12-16", openingBalance: 4000, note: "x" })).status).toBe(403);
    expect((await ok("supervisor", "GET", "/cash/day?date=2026-12-16")).opening).toBe(5000);
    expect((await api("admin", "POST", "/cash/opening", { date: "2026-12-16", openingBalance: 4000, note: "  " })).body.error).toMatch(/note/);
    expect((await api("admin", "POST", "/cash/opening", { date: "2026-12-16", openingBalance: -1, note: "x" })).status).toBe(400);
    expect((await api("admin", "POST", "/cash/opening", { date: "2026-12-17", openingBalance: 1, note: "x" })).body.error).toMatch(/Open the day first/);
  });

  it("an open day: the expected cash follows, the change is in the audit log and on the day", async () => {
    const o = await ok("staff", "POST", "/orders", { items: [{ menuItemId: ids.latte, quantity: 3 }], confirmDuplicate: true });
    await ok("staff", "PATCH", `/orders/${o.id}/payment`, { paymentStatus: "paid", payments: [{ mode: "cash", amount: Number(o.totalAmount) }] });
    expect((await ok("admin", "GET", "/cash/day?date=2026-12-16")).expected).toBe(5300);
    expect(await ok("admin", "POST", "/cash/opening", { date: "2026-12-16", openingBalance: 4500, note: "Counted wrong in the morning" })).toMatchObject({ from: 5000, to: 4500, expected: 4800 });
    const d = await ok("supervisor", "GET", "/cash/day?date=2026-12-16");
    expect(d).toMatchObject({ opening: 4500, expected: 4800, openingLocked: false });
    expect(d.openingChanges).toEqual([expect.objectContaining({ by: "admin", from: 5000, to: 4500, note: "Counted wrong in the morning" })]);
    expect((await q("SELECT username, ref FROM audit_log WHERE action = 'cash_opening_changed'"))).toEqual([{ username: "admin", ref: "2026-12-16" }]);
    expect((await api("admin", "POST", "/cash/opening", { date: "2026-12-16", openingBalance: 4500, note: "again" })).body.error).toMatch(/already/);
  });

  it("a closed day: the expected cash and the close difference are worked out again", async () => {
    await ok("supervisor", "POST", "/cash/close", { date: "2026-12-16", counted: 4800 });
    await ok("admin", "POST", "/cash/opening", { date: "2026-12-16", openingBalance: 4600, note: "Float was 4,600" });
    const [row] = await q("SELECT opening_balance, expected_closing, counted_closing, difference, status FROM cash_days WHERE day = '2026-12-16'");
    expect(row).toMatchObject({ opening_balance: "4600.00", expected_closing: "4900.00", counted_closing: "4800.00", difference: "-100.00", status: "closed" });
    expect((await ok("admin", "GET", "/cash/day?date=2026-12-16")).openingChanges.map((c: any) => c.to)).toEqual([4600, 4500]);
  });

  it("refused once the day is posted (also while still open), locked or in a closed month", async () => {
    await ctx.client.query(`INSERT INTO posting_days (book, day, status, entries, posted_by) VALUES ('lhc', '2026-12-16', 'posted', 1, 'test')`);
    const r = await api("admin", "POST", "/cash/opening", { date: "2026-12-16", openingBalance: 4000, note: "late" });
    expect(r.status).toBe(400); expect(r.body.error).toMatch(/posted/);
    expect((await ok("admin", "GET", "/cash/day?date=2026-12-16")).openingLocked).toBe(true);
    await ok("supervisor", "POST", "/cash/open", { date: "2026-12-17", openingBalance: 100 });
    await ctx.client.query(`INSERT INTO period_closes (book, bs_year, bs_month, from_day, to_day, status, closed_by) VALUES ('lhc', 2083, 9, '2026-12-16', '2027-01-14', 'closed', 'test')`);
    expect((await api("admin", "POST", "/cash/opening", { date: "2026-12-17", openingBalance: 200, note: "x" })).body.error).toMatch(/closed month/);
  });
});

describe("2. The QR page's points rule comes from the server", () => {
  it("GET /public/loyalty/points-rule gives the rule pointsFor uses", async () => {
    const { RS_PER_POINT, pointsFor } = await import("../lib/receivableRules");
    expect(pointsFor(RS_PER_POINT * 10)).toBe(10);
    const r = await fetch(base + "/public/loyalty/points-rule");
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ rsPerPoint: RS_PER_POINT });
  });
});

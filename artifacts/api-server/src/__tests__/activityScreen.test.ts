// Build 12 (owner's brief 2026-12-20): Users > Activity. The admin's only (every other role gets 403; a bundle with every
// action ticked is in accessStage3.test.ts). By person and by page count today's lines; the lines merge activity_log with
// audit_log's sign-ins and access changes by time; the filters, the search and the paging (50) return the right counts;
// the role at the time stays after the role changes and a deleted user's lines keep the name; the line panel shows
// row_history's old -> new; the CSV and the printable page carry the filter and log themselves.
// PGlite + every migration (and real PostgreSQL in pnpm test:pg).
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
import { __resetActivityForTests } from "../lib/activity";

const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
const MIGS = readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f) && f >= "013").sort();
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {}, ids: Record<string, number> = {};
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
const settle = () => new Promise(r => setTimeout(r, 150));
async function api(who: string, path: string) {
  const r = await fetch(base + path, { headers: { Authorization: `Bearer ${tokens[who]}` } });
  const text = await r.text();
  let body: any = text; try { body = JSON.parse(text); } catch { /* CSV or HTML */ }
  return { status: r.status, body, type: r.headers.get("content-type") ?? "" };
}
// 2027-01-12 is 28 Poush 2083; 06:00 UTC is 11:45 Nepal time
const at = (day: string, hhmm: string) => `'${day}T${hhmm}:00Z'`;
const line = (user: string, role: string, page: string, action: string, what: string, when: string, outcome = "done", extra = "") =>
  `INSERT INTO activity_log (at, user_id, username, role, page, action, outcome, what${extra ? ", ref_type, ref_id" : ""}) VALUES (${when}, ${ids[user] ?? "NULL"}, '${user}', '${role}', '${page}', '${action}', '${outcome}', '${what}'${extra})`;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-12T09:00:00Z"));
  ctx = await freshDb();
  for (const f of MIGS) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const [name, role] of [["as_admin", "admin"], ["as_acct", "accountant"], ["as_sup", "supervisor"], ["as_staff", "staff"], ["as_rec", "reception"], ["as_barista", "head_barista"]]) {
    const [u] = await ctx.db.insert(usersTable).values({ username: name, passwordHash: "x", role }).returning();
    ids[name] = u.id;
    tokens[name] = signToken({ id: u.id, username: u.username, role, tokenVersion: 0 });
  }
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  __resetActivityForTests();
  const [ch] = await q(`INSERT INTO hotel_channels (code, name, kind) VALUES ('as_ota', 'Sky Rooms', 'ota') RETURNING id`);
  ids.channel = ch.id;
  await ctx.client.exec([
    // today: the barista (head barista then, staff now), the accountant, one refused attempt; yesterday: one line
    line("as_barista", "head_barista", "stock_drinks", "add", "Added ingredient Oat milk", at("2027-01-12", "03:10")),
    line("as_barista", "head_barista", "menu", "change", "Changed the price of Cappuccino from Rs 220 to Rs 240", at("2027-01-12", "03:20")),
    line("as_acct", "accountant", "hotel_setup", "change", "Changed channel Sky Rooms: commission none to 15%", at("2027-01-12", "04:00"), "done", `, 'channel', '${ch.id}'`),
    line("as_staff", "staff", "purchases", "delete", "Tried to delete from Purchase bills but was not allowed", at("2027-01-12", "04:30"), "refused"),
    line("as_acct", "accountant", "purchases", "delete", "Deleted purchase bill PB-0042", at("2027-01-11", "10:00")),
    // a person whose login was deleted later: the line keeps the name
    `INSERT INTO activity_log (at, user_id, username, role, page, action, what) VALUES (${at("2027-01-12", "02:00")}, 9999, 'gone_waiter', 'staff', 'pos', 'add', 'Placed an order on table 4')`,
    `INSERT INTO audit_log (at, username, action, detail) VALUES (${at("2027-01-12", "02:30")}, 'as_barista', 'login', 'role head_barista')`,
    `INSERT INTO audit_log (at, username, action) VALUES (${at("2027-01-12", "02:40")}, 'as_staff', 'login_failed')`,
    `INSERT INTO audit_log (at, username, action, ref, detail) VALUES (${at("2027-01-12", "05:00")}, 'as_admin', 'user_changed', 'as_barista', 'role to staff')`,
    `UPDATE users SET role = 'staff' WHERE username = 'as_barista'`,
    // what row_history kept for the accountant's change (written in the request, a moment before its line)
    `INSERT INTO row_history (table_name, row_key, operation, old_row, new_row, changed_at, changed_by) VALUES ('hotel_channels', '${ch.id}', 'UPDATE',
      '{"id": ${ch.id}, "name": "Sky Rooms", "commission_pct": null, "updated_at": "x"}', '{"id": ${ch.id}, "name": "Sky Rooms", "commission_pct": "15.00", "updated_at": "y"}', '2027-01-12 03:59:59', 'as_acct')`,
  ].join(";\n"));
}, 300000);
afterAll(async () => { server?.close(); vi.useRealTimers(); });

describe("Users > Activity", () => {
  it("is the admin's only: every other role gets 403 on every Activity route", async () => {
    for (const who of ["as_acct", "as_sup", "as_staff", "as_rec", "as_barista"])
      for (const p of ["/activity/people", "/activity/pages", "/activity/lines", "/activity/lines/a1", "/activity/download"])
        expect((await api(who, p)).status, `${who} ${p}`).toBe(403);
  });

  it("by person: each login with today's actions and when it was last seen", async () => {
    const r = (await api("as_admin", "/activity/people")).body;
    const by = Object.fromEntries(r.people.map((p: any) => [p.username, p]));
    expect(by.as_barista).toMatchObject({ role: "staff", today: 2, refusedToday: 0, lastSeen: "2027-01-12T03:20:00.000Z" });
    expect(by.as_acct).toMatchObject({ today: 1 });
    expect(by.as_staff).toMatchObject({ today: 0, refusedToday: 1 });
    expect(r.people[0].username).toBe("as_staff"); // the most recently seen first (a refused attempt counts as seen)
  });

  it("by page: today's changes per page (Users counts the access changes)", async () => {
    const r = (await api("as_admin", "/activity/pages")).body;
    const by = Object.fromEntries(r.pages.map((p: any) => [p.page, p]));
    expect(by.menu).toMatchObject({ name: "Menu", changes: 1, people: 1 });
    expect(by.purchases).toMatchObject({ changes: 0, refused: 1 });
    expect(by.users.changes).toBe(1);
    expect(by.payroll.changes).toBe(0);
  });

  it("the lines merge both logs by time, keep the role at that time and a deleted user's name", async () => {
    const r = (await api("as_admin", "/activity/lines")).body;
    expect(r.total).toBe(8);
    expect(r.days).toEqual([{ day: "2027-01-12", bs: "28 Poush 2083", n: 8 }]);
    expect(r.lines.map((l: any) => `${l.username} (${l.role ?? "-"}) · ${l.pageName} · ${l.kind} · ${l.what}`)).toEqual([
      "as_admin (-) · Users · access · Changed user as_barista: role to staff",
      "as_staff (staff) · Purchase bills · refused · Tried to delete from Purchase bills but was not allowed",
      "as_acct (accountant) · Hotel settings · changed · Changed channel Sky Rooms: commission none to 15%",
      "as_barista (head_barista) · Menu · changed · Changed the price of Cappuccino from Rs 220 to Rs 240",
      "as_barista (head_barista) · Drinks stock · added · Added ingredient Oat milk",
      "as_staff (-) · Users · refused · Tried to sign in with a wrong password",
      "as_barista (head_barista) · Users · signins · Signed in",
      "gone_waiter (staff) · POS · added · Placed an order on table 4",
    ]);
  });

  it("filters: person, page, kind, search and dates", async () => {
    const n = async (qs: string) => (await api("as_admin", `/activity/lines?${qs}`)).body.total;
    expect(await n("user=as_barista")).toBe(3);
    expect(await n("page=purchases")).toBe(1);
    expect(await n("page=purchases&from=2027-01-11&to=2027-01-12")).toBe(2);
    expect(await n("kind=refused")).toBe(2);
    expect(await n("kind=signins")).toBe(1);
    expect(await n("kind=access")).toBe(1);
    expect(await n("kind=deleted&from=2027-01-11")).toBe(1);
    expect(await n("q=cappuccino")).toBe(1);
    expect(await n("q=50%25")).toBe(0); // % is a letter here, not a wildcard
    expect(await n("from=2027-01-11&to=2027-01-11")).toBe(1);
    const y = (await api("as_admin", "/activity/lines?from=2027-01-11&to=2027-01-12")).body;
    expect(y.days).toEqual([{ day: "2027-01-12", bs: "28 Poush 2083", n: 8 }, { day: "2027-01-11", bs: "27 Poush 2083", n: 1 }]);
  });

  it("paging: 50 a page, in order, nothing twice", async () => {
    await ctx.client.exec(`INSERT INTO activity_log (at, user_id, username, role, page, action, what)
      SELECT timestamptz '2027-01-10T04:00:00Z' + (g || ' seconds')::interval, ${ids.as_sup}, 'as_sup', 'supervisor', 'tables', 'change', 'Moved table ' || g FROM generate_series(1, 120) g`);
    const all: string[] = [];
    for (let p = 1; p <= 3; p++) {
      const r = (await api("as_admin", `/activity/lines?from=2027-01-10&to=2027-01-10&p=${p}`)).body;
      expect(r).toMatchObject({ total: 120, pages: 3, page: p });
      expect(r.lines).toHaveLength(p < 3 ? 50 : 20);
      all.push(...r.lines.map((l: any) => l.what));
    }
    expect(new Set(all).size).toBe(120);
    expect(all[0]).toBe("Moved table 120");
    expect(all[119]).toBe("Moved table 1");
  });

  it("a line's panel: the record and what changed, from row_history", async () => {
    const [l] = await q(`SELECT id FROM activity_log WHERE ref_type = 'channel'`);
    const r = (await api("as_admin", `/activity/lines/a${l.id}`)).body;
    expect(r).toMatchObject({ username: "as_acct", role: "accountant", pageName: "Hotel settings", actionName: expect.any(String), record: { type: "channel", id: String(ids.channel), exists: true } });
    expect(r.changed).toEqual([{ field: "commission pct", from: "none", to: "15.00" }]);
    const [s] = await q(`SELECT id FROM audit_log WHERE action = 'login'`);
    expect((await api("as_admin", `/activity/lines/u${s.id}`)).body).toMatchObject({ what: "Signed in", role: "head_barista", changed: [] });
    expect((await api("as_admin", "/activity/lines/a99999999")).status).toBe(404);
  });

  it("the CSV and the printable page carry the filter and log themselves", async () => {
    const csv = await api("as_admin", "/activity/download?user=as_barista");
    expect(csv.type).toContain("text/csv");
    const rowsOf = String(csv.body).replace(/^\uFEFF/, "").split("\r\n");
    expect(rowsOf[0]).toBe("Activity log: 28 Poush 2083, person as_barista");
    expect(rowsOf[1]).toBe("Date,Time,Person,Role,Page,What,Outcome");
    expect(rowsOf[2]).toBe("28 Poush 2083,09:05,as_barista,head_barista,Menu,Changed the price of Cappuccino from Rs 220 to Rs 240,Done");
    expect(rowsOf).toHaveLength(5);
    const page = await api("as_admin", "/activity/download?format=print&kind=refused");
    expect(page.type).toContain("text/html");
    expect(page.body).toContain("28 Poush 2083, kind Not allowed · 2 lines");
    expect(page.body).toContain('class="r">Not allowed');
    await settle();
    expect(await q(`SELECT username, page, action, what FROM activity_log WHERE username = 'as_admin' ORDER BY id`)).toEqual([
      { username: "as_admin", page: "users", action: "export", what: "Downloaded the activity log (28 Poush 2083, person as_barista): 3 lines" },
      { username: "as_admin", page: "users", action: "print", what: "Printed the activity log (28 Poush 2083, kind Not allowed): 2 lines" },
    ]);
  });
});

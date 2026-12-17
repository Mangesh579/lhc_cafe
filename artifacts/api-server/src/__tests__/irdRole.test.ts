// Build 5 / B5 Part D (procedure 7 क (2), 9 क): the IRD officer's read-only login (lib/ird.ts, migration 060). It reaches
// exactly the fixed list (all reads: Sulimha's registers, its audit trail, the Data export); every other route, every write
// and every café, LHC, staff or payroll route is refused; the admin sets an optional last day, after which the sign-in (and a
// live session) is refused; sign-ins, refused sign-ins and exports are in Sulimha's audit trail; a guest's ID number is hidden.
// The full who-is-refused matrix (with this role) is accessMatrix.test.ts and its baseline.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import type { AddressInfo } from "node:net";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});

import { usersTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";
import { mig } from "./b4Fixtures";
import { IRD_ROUTES, IRD_EXPORTS, irdRefusal } from "../lib/ird";

let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "", admin = "";
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
async function call(tok: string | null, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const type = r.headers.get("content-type") ?? "";
  return { status: r.status, body: type.includes("json") ? await r.json() : await r.arrayBuffer() } as { status: number; body: any };
}
const login = async (username: string, password: string) => call(null, "POST", "/auth/login", { username, password });
const now = (iso: string) => vi.setSystemTime(new Date(iso));
function routesOf(router: any, prefix: string, publicRouter: any, out: string[] = []) {
  for (const layer of router.stack ?? []) {
    if (layer.route) for (const m of Object.keys(layer.route.methods)) out.push(`${m.toUpperCase()} ${prefix}${layer.route.path}`);
    else if (layer.handle?.stack) routesOf(layer.handle, layer.handle === publicRouter ? `${prefix}/public` : prefix, publicRouter, out);
  }
  return out;
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  now("2027-01-20T06:00:00Z"); // 11:45 Nepal time, 20 Jan 2027
  ctx = await freshDb();
  const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
  for (const f of readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f)).sort()) await ctx.client.exec(mig(f));
  holder.db = ctx.db;
  const bcrypt = (await import("bcryptjs")).default;
  await ctx.db.insert(usersTable).values({ username: "boss", passwordHash: bcrypt.hashSync("boss-password-1", 4), role: "admin" });
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  admin = (await login("boss", "boss-password-1")).body.token;
}, 300000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); }, 120000);

describe("the fixed list", () => {
  it("is exactly these reads", () => {
    expect([...IRD_ROUTES]).toEqual(["GET /auth/me", "GET /reports/hotel-sales-register", "GET /reports/hotel-master-bill", "GET /reports/hotel-corrections",
      "GET /hotel/books/audit-trail", "GET /reports/export/:report", "GET /data-export/sets", "GET /data-export/:set"]);
    expect([...IRD_EXPORTS]).toEqual(["hotel-sales-register", "hotel-master-bill", "hotel-corrections", "sulimha-audit-trail"]);
    for (const k of IRD_ROUTES) expect(k.startsWith("GET "), k).toBe(true);
  });
  it("every other API route is refused: no write, nothing of the café, LHC's books, staff, payroll, users, settings or backups", async () => {
    const { default: router } = await import("../routes/index");
    const { default: publicRouter } = await import("../routes/public");
    const all = routesOf(router, "", publicRouter).filter(k => !k.includes(" /public"));
    expect(all.length).toBeGreaterThan(350);
    const open = all.filter(k => !irdRefusal(k));
    expect(open.sort()).toEqual([...IRD_ROUTES].sort());
    const forbidden = /^(GET|POST|PATCH|PUT|DELETE) \/(orders|order-|cash|menu|inventory|tables|loyalty|events|staff|payroll|gl\/|expenses|suppliers|purchases|receivables|settlements|school|owner|dashboard|auth\/users|auth\/access|auth\/bundles|backups|system|stays|hotel\/(?!books\/audit-trail))/;
    expect(open.filter(k => forbidden.test(k))).toEqual([]);
  });
});

describe("the admin makes an IRD login", () => {
  it("role ird with an optional last day; the list shows the role and the day; a past or broken day is refused", async () => {
    expect((await call(admin, "POST", "/auth/users", { username: "ird_late", password: "officer-pass-1", role: "ird", expiresOn: "2027-01-19" })).status).toBe(400);
    expect((await call(admin, "POST", "/auth/users", { username: "ird_late", password: "officer-pass-1", role: "ird", expiresOn: "20 Jan" })).status).toBe(400);
    const made = await call(admin, "POST", "/auth/users", { username: "ird_officer", password: "officer-pass-1", role: "ird", expiresOn: "2027-01-31" });
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ role: "ird", expiresOn: "2027-01-31" });
    expect((await call(admin, "POST", "/auth/users", { username: "ird_noend", password: "officer-pass-2", role: "ird" })).body).toMatchObject({ role: "ird", expiresOn: null });
    const list = (await call(admin, "GET", "/auth/users")).body;
    expect(list.find((u: any) => u.username === "ird_officer")).toMatchObject({ role: "ird", expiresOn: "2027-01-31" });
    expect(list.find((u: any) => u.username === "boss")).not.toHaveProperty("expiresOn"); // other logins as before
    expect((await q(`SELECT detail FROM audit_log WHERE action = 'user_created' AND ref = 'ird_officer'`))[0].detail).toBe("role ird, last day 2027-01-31");
  });
});

let ird = "";
describe("signing in", () => {
  it("a sign-in and a failed one are in the audit log as Sulimha's", async () => {
    expect((await login("ird_officer", "wrong-password")).status).toBe(401);
    const ok = await login("ird_officer", "officer-pass-1");
    expect(ok.status).toBe(200);
    ird = ok.body.token;
    expect((await call(ird, "GET", "/auth/me")).body).toMatchObject({ username: "ird_officer", role: "ird" });
    const acts = (await q(`SELECT action FROM audit_log WHERE username = 'ird_officer' ORDER BY id`)).map(r => r.action);
    expect(acts).toEqual(["sulimha ird login failed", "sulimha ird login"]);
  });
  it("five wrong passwords lock the login for 15 minutes, as for everyone", async () => {
    for (let i = 0; i < 5; i++) expect((await login("ird_noend", "wrong-password")).status).toBe(401);
    const locked = await login("ird_noend", "officer-pass-2");
    expect(locked.status).toBe(429);
    expect(locked.body.error).toMatch(/Too many login attempts/);
  });
});

describe("what an IRD login reaches", () => {
  const range = "from=2027-01-01&to=2027-01-20";
  it("the three registers and Sulimha's audit trail", async () => {
    for (const p of ["/reports/hotel-sales-register", "/reports/hotel-master-bill", "/reports/hotel-corrections", "/hotel/books/audit-trail"]) {
      const r = await call(ird, "GET", `${p}?${range}`);
      expect(r.status, p).toBe(200);
      expect(Array.isArray(r.body.lines), p).toBe(true);
    }
  });
  it("downloads only its four reports, each written to the audit log", async () => {
    expect((await call(ird, "GET", `/reports/export/hotel-sales-register?${range}&format=xlsx`)).status).toBe(200);
    expect((await call(ird, "GET", `/reports/export/sulimha-audit-trail?${range}&format=pdf`)).status).toBe(200);
    for (const rep of ["trial-balance", "sales-register", "hotel-payments", "sulimha-trial-balance", "audit-trail"]) expect((await call(ird, "GET", `/reports/export/${rep}?${range}&format=xlsx`)).status, rep).toBe(403);
    const lines = await q(`SELECT ref FROM audit_log WHERE action = 'sulimha ird report exported' ORDER BY id`);
    expect(lines.map(r => r.ref)).toEqual(["hotel-sales-register", "sulimha-audit-trail"]);
  });
  it("the Data export: the list of sets and an export, written to the audit log", async () => {
    const sets = await call(ird, "GET", "/data-export/sets");
    expect(sets.status).toBe(200);
    expect(sets.body.sets.length).toBeGreaterThan(5);
    expect((await call(ird, "GET", `/data-export/hotel-invoices?${range}&format=xml`)).status).toBe(200);
    expect((await q(`SELECT ref, detail FROM audit_log WHERE action = 'sulimha ird data exported'`))[0]).toMatchObject({ ref: "hotel-invoices" });
  });
  it("refuses writes and everything else, also routes the grid would open", async () => {
    const refused: [string, string, unknown?][] = [
      ["GET", "/orders"], ["GET", "/gl/accounts"], ["GET", "/staff/punches"], ["GET", "/payroll/runs"], ["GET", "/auth/users"], ["GET", "/backups/status"],
      ["GET", "/hotel/reservations"], ["GET", "/hotel/invoices/1"], ["GET", "/reports/hotel-payments?from=2027-01-01&to=2027-01-20"], ["GET", "/reports/sales-register?from=2027-01-01&to=2027-01-20"],
      ["GET", "/hotel/books/trial-balance"], ["POST", "/hotel/invoices/1/print", {}], ["POST", "/hotel/invoices/1/credit-notes", {}], ["POST", "/staff/punch", { punchType: "in" }],
      ["POST", "/auth/change-password", { currentPassword: "officer-pass-1", newPassword: "officer-pass-9" }], ["POST", "/hotel/books/accounts", {}], ["PATCH", "/hotel/settings", {}],
    ];
    for (const [m, p, b] of refused) expect((await call(ird, m, p, b)).status, `${m} ${p}`).toBe(403);
    expect((await q(`SELECT count(*)::int AS n FROM attendance_punches`))[0].n).toBe(0);
  });
});

describe("Sulimha's audit trail", () => {
  it("shows the IRD login's sign-ins and exports", async () => {
    const t = (await call(admin, "GET", "/hotel/books/audit-trail?from=2027-01-20&to=2027-01-20&user=ird_officer")).body;
    const acts = new Set(t.lines.map((l: any) => l.action));
    for (const a of ["sulimha ird login", "sulimha ird login failed", "sulimha ird report exported", "sulimha ird data exported"]) expect(acts.has(a), a).toBe(true);
  });
  it("never shows a guest's ID number to an IRD login (the admin still sees it)", async () => {
    const [t] = await q(`INSERT INTO cafe_tables (table_number, name, token, is_room) VALUES (901, '901', 'tok-901', true) RETURNING id`);
    const [c] = await q(`INSERT INTO loyalty_customers (name, kind) VALUES ('Demo Guest', 'hotel_guest') RETURNING id`);
    const [ch] = await q(`SELECT id FROM hotel_channels ORDER BY id LIMIT 1`);
    const [r] = await q(`INSERT INTO hotel_reservations (table_id, customer_id, channel_id, arrival, departure, created_by) VALUES (${t.id}, ${c.id}, ${ch.id}, '2027-01-20', '2027-01-21', 'rec') RETURNING id`);
    await q(`INSERT INTO hotel_reservation_events (reservation_id, event, detail, user_name) VALUES (${r.id}, 'edited', '{"field":"idNo","old":"P1234567","new":"P7654321"}', 'rec')`);
    const pick = (b: any) => b.lines.find((l: any) => l.document === `booking #${r.id}`)?.detail;
    expect(pick((await call(ird, "GET", "/hotel/books/audit-trail?from=2027-01-20&to=2027-01-20")).body)).toBe("(guest ID details hidden)");
    expect(pick((await call(admin, "GET", "/hotel/books/audit-trail?from=2027-01-20&to=2027-01-20")).body)).toContain("P7654321");
    const xlsx = await call(ird, "GET", "/reports/export/sulimha-audit-trail?from=2027-01-20&to=2027-01-20&format=xlsx");
    expect(xlsx.status).toBe(200);
    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(xlsx.body);
    let text = ""; wb.worksheets[0].eachRow(row => { text += JSON.stringify(row.values); });
    expect(text).toContain("(guest ID details hidden)");
    expect(text).not.toContain("P7654321");
  });
});

describe("the last day", () => {
  it("the admin changes it (audited); after it the sign-in is refused and a live session ends", async () => {
    const id = (await call(admin, "GET", "/auth/users")).body.find((u: any) => u.username === "ird_officer").id;
    const p = await call(admin, "PATCH", `/auth/users/${id}`, { expiresOn: "2027-01-20" });
    expect(p.body, JSON.stringify(p.body)).toMatchObject({ role: "ird", expiresOn: "2027-01-20" });
    expect((await q(`SELECT detail FROM audit_log WHERE action = 'user_changed' AND ref = 'ird_officer'`))[0].detail).toBe("last day 2027-01-31 to 2027-01-20");
    expect((await call(ird, "GET", "/auth/me")).status).toBe(200); // still its last day
    now("2027-01-20T18:20:00Z"); // 00:05 Nepal time, 21 Jan: the day after
    expect((await call(ird, "GET", "/auth/me")).status).toBe(401);
    const refused = await login("ird_officer", "officer-pass-1");
    expect(refused.status).toBe(401);
    expect(refused.body.error).toBe("This IRD login has expired.");
    expect((await q(`SELECT detail FROM audit_log WHERE action = 'sulimha ird login refused'`))[0].detail).toBe("the login's last day was 2027-01-20");
    // made a café role again: the expiry row goes, the login is an ordinary one (the admin signs in again: 8-hour sessions)
    admin = (await login("boss", "boss-password-1")).body.token;
    expect((await call(admin, "PATCH", `/auth/users/${id}`, { role: "staff" })).body).toMatchObject({ role: "staff" });
    expect(await q(`SELECT * FROM ird_logins WHERE user_id = ${id}`)).toEqual([]);
  });
});

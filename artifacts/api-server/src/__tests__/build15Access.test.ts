// Build 15 (owner's brief 2026-12-21; migration 067): the last role-name rules become page actions, the role delete cannot race
// a login given the role, and the admin prints an access list.
//   E1 Housekeeping "Start, finish and mark rooms ready"; the Room Stays folio amounts follow View on Receivables and its history
//      View on Hotel bookings; closing with service requests open is Hotel bookings "Check out with service requests open".
//   E2 the Owner page's drawer and stock reminders (Owner "Drawer and stock reminders" + View on the page) and the calendar
//      sync (Override on Hotel bookings).
//   E3 deleting a custom role locks its row; a login cannot be put on a deleted or switched-off role (also two at once on
//      real PostgreSQL: scripts/test-pg.mjs runs this file).
//   E4 GET /auth/access-list (print and CSV), the admin's, logged.
// For each: a built-in role keeps exactly what it could do before; a custom role with only the action gets that and no more.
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
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
const PW = ["b15", "test", "words", "only"].join("-"); // a test-only password, made here, never a real one
const BUILTIN = ["admin", "accountant", "supervisor", "staff", "head_chef", "head_barista", "reception", "housekeeping"];
let room301 = 0, stayId = 0;

async function call(token: string | null, method: string, path: string, body?: unknown) {
  vi.setSystemTime(new Date(Date.now() + 2100));
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json: any = null; try { json = JSON.parse(text); } catch { /* html or csv */ }
  return { status: r.status, body: json, text };
}
const api = (who: string, method: string, path: string, body?: unknown) => call(tokens[who], method, path, body);
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
const bundle = async (name: string, grants: Record<string, string[]>) => {
  const r = await api("admin", "POST", "/auth/bundles", { name, grants });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.id as number;
};
const newRole = async (body: Record<string, unknown>) => {
  const r = await api("admin", "POST", "/auth/roles", body);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as { id: number; key: string; name: string };
};
// a custom role whose only bundle is `grants`, with one login signed in through the real route
async function roleWith(name: string, grants: Record<string, string[]>) {
  const r = await newRole({ name });
  const b = await bundle(`${name} bundle`, grants);
  expect((await api("admin", "PUT", `/auth/roles/${r.key}/bundles`, { bundleIds: [b], confirmWarnings: true })).status).toBe(200);
  const username = name.toLowerCase().replace(/\s+/g, "_");
  const made = await api("admin", "POST", "/auth/users", { username, password: PW, role: r.key });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  const login = await call(null, "POST", "/auth/login", { username, password: PW });
  expect(login.status, JSON.stringify(login.body)).toBe(200);
  tokens[username] = login.body.token;
  return { ...r, username };
}
const setRoom = (status: string) => q(`UPDATE hotel_rooms SET status = '${status}' WHERE table_id = ${room301}`);
async function activityLine(like: string): Promise<string | null> {
  for (let i = 0; i < 60; i++) {
    const [r] = await q(`SELECT what FROM activity_log WHERE what LIKE '${like}' ORDER BY id DESC LIMIT 1`);
    if (r) return r.what;
    await new Promise(res => setTimeout(res, 50));
  }
  return null;
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-12T06:00:00Z"));
  ctx = await freshDb();
  for (const f of MIGS) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const role of BUILTIN) {
    const [u] = await ctx.db.insert(usersTable).values({ username: `b15_${role}`, passwordHash: "x", role }).returning();
    tokens[role] = signToken({ id: u.id, username: u.username, role, tokenVersion: 0 });
  }
  [{ id: room301 }] = await q(`INSERT INTO cafe_tables (table_number, name, token, is_room) VALUES (301, '301', 't301', true) RETURNING id`);
  await q(`INSERT INTO hotel_rooms (table_id, status) VALUES (${room301}, 'dirty')`);
  const [g] = await q(`INSERT INTO loyalty_customers (name, kind) VALUES ('Stay Guest', 'hotel_guest') RETURNING id`);
  [{ id: stayId }] = await q(`INSERT INTO room_stays (table_id, customer_id, adults, check_in, check_out, created_by) VALUES (${room301}, ${g.id}, 1, '2027-01-11', '2027-01-13', 'b15') RETURNING id`);
  await q(`INSERT INTO cash_days (day, status) VALUES ('2027-01-10', 'open')`); // a drawer day before today not closed (A13)
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("E1 housekeeping: Start, Done and Ready", () => {
  const OLD_HK = ["admin", "supervisor", "reception", "housekeeping"]; // lib/hotel.ts HK_ROLES before Build 15
  it("the built-in roles that could press Start still can (the same 403 for the others); nothing else imports the old list", async () => {
    const { can } = await import("../lib/access");
    for (const role of BUILTIN) {
      expect(await can(role, "housekeeping", "housekeeping_update"), role).toBe(OLD_HK.includes(role));
      await setRoom("dirty");
      const r = await api(role, "POST", `/hotel/rooms/${room301}/status`, { to: "cleaning" });
      expect(r.status, `${role} ${JSON.stringify(r.body)}`).toBe(OLD_HK.includes(role) ? 200 : 403);
    }
    for (const f of ["lib/hotel.ts", "routes/hotel.ts", "routes/stays.ts"]) {
      const src = readFileSync(fileURLToPath(new URL(`../${f}`, import.meta.url)), "utf8");
      expect(src, f).not.toMatch(/HK_ROLES|MONEY_ROLES|HISTORY_ROLES/);
    }
    expect(readFileSync(fileURLToPath(new URL("../../../lhc-cafe/src/lib/hotelNav.ts", import.meta.url)), "utf8")).not.toMatch(/\["admin", "supervisor", "reception", "housekeeping"\]/);
  });
  it("a custom role with only the action presses Start, Done and Ready, and nothing more", async () => {
    const r = await roleWith("Room cleaner", { housekeeping: ["view", "housekeeping_update"] });
    await setRoom("dirty");
    for (const to of ["cleaning", "cleaned", "ready"]) expect((await api(r.username, "POST", `/hotel/rooms/${room301}/status`, { to })).status, to).toBe(200);
    expect((await api(r.username, "POST", `/hotel/rooms/${room301}/status`, { to: "out_of_order", reason: "leak" })).status).toBe(400); // Out of order is not its
    expect((await api(r.username, "GET", "/hotel/housekeeping")).status).toBe(200);
    for (const path of ["/hotel/reservations", "/stays/rooms", `/stays/${stayId}`, "/owner/summary"]) expect((await api(r.username, "GET", path)).status, path).toBe(403);
    const none = await roleWith("Room looker", { housekeeping: ["view"] });
    await setRoom("dirty");
    expect((await api(none.username, "POST", `/hotel/rooms/${room301}/status`, { to: "cleaning" })).status).toBe(403);
  });
  it("a copy of Housekeeping gets the action through the built-in Housekeeping bundle (its defaults), with no bundle edited", async () => {
    const r = await newRole({ name: "Night housekeeping", copyFrom: "housekeeping" });
    const [{ id: std }] = await q(`SELECT id FROM access_bundles WHERE builtin_key = 'std:housekeeping'`);
    expect((await q(`SELECT bundle_id FROM role_bundles WHERE role = '${r.key}'`)).map(x => x.bundle_id)).toEqual([std]);
    const made = await api("admin", "POST", "/auth/users", { username: "night_hk", password: PW, role: r.key });
    expect(made.status).toBe(201);
    tokens.night_hk = (await call(null, "POST", "/auth/login", { username: "night_hk", password: PW })).body.token;
    await setRoom("dirty");
    expect((await api("night_hk", "POST", `/hotel/rooms/${room301}/status`, { to: "cleaning" })).status).toBe(200);
  });
});

describe("E1 Room Stays: the folio's amounts and the stay history", () => {
  const OLD_MONEY = ["admin", "accountant", "supervisor", "head_barista"], OLD_HISTORY = ["admin", "accountant", "reception", "supervisor"];
  it("each built-in role sees the amounts and the history exactly as before", async () => {
    for (const role of BUILTIN) {
      const r = await api(role, "GET", `/stays/${stayId}`);
      if (role === "housekeeping") { expect(r.status).toBe(403); continue; }
      expect(r.status, `${role} ${JSON.stringify(r.body)}`).toBe(200);
      expect(r.body.bills !== null, `${role} amounts`).toBe(OLD_MONEY.includes(role));
      expect(r.body.history !== null, `${role} history`).toBe(OLD_HISTORY.includes(role));
    }
  });
  it("a custom role with View on Receivables sees the amounts, with View on Hotel bookings the history; neither gives the other", async () => {
    const money = await roleWith("Stay money", { hotel_rooms: ["view"], receivables: ["view"] });
    const hist = await roleWith("Stay history", { hotel_rooms: ["view"], hotel_desk: ["view"] });
    const m = await api(money.username, "GET", `/stays/${stayId}`), h = await api(hist.username, "GET", `/stays/${stayId}`);
    expect([m.body.bills !== null, m.body.history !== null]).toEqual([true, false]);
    expect([h.body.bills !== null, h.body.history !== null]).toEqual([false, true]);
  });
  it("closing with service requests open: the admin's by default; the action alone lets a role past the check with a reason", async () => {
    const { can } = await import("../lib/access");
    const { openRequestsProblem } = await import("../lib/hotelService");
    for (const role of BUILTIN.filter(r => r !== "admin")) expect(await can(role, "hotel_desk", "checkout_open_requests"), role).toBe(false);
    const open = { rows: [{ id: 1 }], text: "Laundry (requested)" };
    expect(openRequestsProblem(open, false, "guest left")).toMatch(/ask the admin/);
    expect(openRequestsProblem(open, true, "guest left")).toBeNull();
    expect(openRequestsProblem(open, true, null)).toMatch(/reason/i);
  });
});

describe("E2 the Owner page's reminders follow page access", () => {
  it("each built-in role on the page gets the same reminders as before (the head barista no drawer or stock, the calendar the supervisor's)", async () => {
    const { accessOf } = await import("../lib/access");
    const { ownerSee } = await import("../routes/owner");
    const before: Record<string, [boolean, boolean, boolean]> = { admin: [true, true, true], accountant: [true, true, false], supervisor: [true, true, true], head_barista: [false, false, false] };
    for (const [role, want] of Object.entries(before)) {
      const s = ownerSee({ user: { role }, access: role === "admin" ? undefined : await accessOf(role) });
      expect([s.drawer, s.stock, s.calendar], role).toEqual(want);
    }
    for (const role of ["admin", "accountant", "supervisor", "head_barista"]) {
      const r = await api(role, "GET", "/owner/summary");
      expect(r.status, role).toBe(200);
      expect(r.body.attention.some((a: any) => a.code === "A13"), role).toBe(role !== "head_barista");
    }
  });
  it("a custom role: the reminder action plus View on the Cash Drawer shows the drawer reminder; without the action, none", async () => {
    const { accessOf } = await import("../lib/access");
    const { ownerSee } = await import("../routes/owner");
    const yes = await roleWith("Owner helper", { owner: ["view", "owner_reminders"], cash_drawer: ["view"] });
    const no = await roleWith("Owner reader", { owner: ["view"], cash_drawer: ["view"], stock_kitchen: ["view"] });
    expect((await api(yes.username, "GET", "/owner/summary")).body.attention.some((a: any) => a.code === "A13")).toBe(true);
    expect((await api(no.username, "GET", "/owner/summary")).body.attention.some((a: any) => a.code === "A13")).toBe(false);
    const sy = ownerSee({ user: { role: yes.key }, access: await accessOf(yes.key) });
    expect([sy.drawer, sy.stock, sy.calendar, sy.money]).toEqual([true, false, false, false]);
  });
});

describe("E3 a custom role being deleted or switched off", () => {
  it("the Users page refuses a deleted or a switched-off role with a plain message, on a new login and on a role change", async () => {
    const gone = await newRole({ name: "Gone soon" }), off = await newRole({ name: "Resting" });
    expect((await api("admin", "DELETE", `/auth/roles/${gone.id}`)).status).toBe(200);
    expect((await api("admin", "PATCH", `/auth/roles/${off.id}`, { active: false })).status).toBe(200);
    const a = await api("admin", "POST", "/auth/users", { username: "to_gone", password: PW, role: gone.key });
    expect(a.status).toBe(400);
    expect(a.body.error).toMatch(/not found|no longer exists/);
    const b = await api("admin", "POST", "/auth/users", { username: "to_off", password: PW, role: off.key });
    expect([b.status, b.body.error]).toEqual([400, 'The role "Resting" is switched off. Switch it on first (Users > Roles), or choose another role.']);
    const [u] = await q(`SELECT id FROM users WHERE username = 'b15_staff'`);
    expect((await api("admin", "PATCH", `/auth/users/${u.id}`, { role: gone.key })).status).toBe(400);
    expect((await api("admin", "PATCH", `/auth/users/${u.id}`, { role: off.key })).body.error).toContain("switched off");
    expect((await q(`SELECT role FROM users WHERE id = ${u.id}`))[0].role).toBe("staff");
  });
  it("a delete and a new login on the same role at the same moment: exactly one wins, and no login is left on a deleted role", async () => {
    for (let i = 0; i < 6; i++) {
      const r = await newRole({ name: `Race ${i}` });
      const [del, made] = await Promise.all([
        api("admin", "DELETE", `/auth/roles/${r.id}`),
        api("admin", "POST", "/auth/users", { username: `race_${i}`, password: PW, role: r.key }),
      ]);
      const won = [del.status === 200, made.status === 201];
      expect(won.filter(Boolean).length, `round ${i}: delete ${del.status} ${JSON.stringify(del.body)}, login ${made.status} ${JSON.stringify(made.body)}`).toBe(1);
      expect(won[0] ? made.status : del.status, `round ${i}`).toBe(won[0] ? 400 : 409);
    }
    expect((await q(`SELECT count(*)::int AS n FROM users u WHERE u.role LIKE 'custom:%' AND NOT EXISTS (SELECT 1 FROM roles r WHERE 'custom:' || r.id = u.role)`))[0].n).toBe(0);
  });
});

describe("E4 the access list", () => {
  it("the admin's only; print and CSV show a built-in role, a custom role and the admin; each is logged", async () => {
    expect((await api("supervisor", "GET", "/auth/access-list?format=print")).status).toBe(403);
    const night = await roleWith("Night desk", { hotel_desk: ["view", "override"], cash_drawer: ["view", "add"], settlements: ["view", "add", "change"] });
    const n = (await q(`SELECT count(*)::int AS n FROM users`))[0].n;
    const p = await api("admin", "GET", "/auth/access-list?format=print");
    expect(p.status).toBe(200);
    const html = p.text;
    expect(html).toContain("<h1>Access list</h1>");
    expect(html).toContain("<h3>b15_admin <span>Admin</span></h3>");
    expect(html).toContain("Every page and every action, and everything on the locked list.");
    // the supervisor (built in): its bundle, Start/Done/Ready on housekeeping and the sensitive Override on bookings
    const sup = html.slice(html.indexOf("<h3>b15_supervisor"), html.indexOf("</section>", html.indexOf("<h3>b15_supervisor")));
    expect(sup).toContain("Supervisor (standard)");
    expect(sup).toMatch(/Hotel: housekeeping<\/td><td>Start, finish and mark rooms ready/);
    expect(sup).toMatch(/Override <em class="s">sensitive<\/em>/);
    // the custom role: marked, its own bundle, No access listed, and the separation-of-duties warning
    const nd = html.slice(html.indexOf(`<h3>${night.username}`), html.indexOf("</section>", html.indexOf(`<h3>${night.username}`)));
    expect(nd).toContain("Night desk (your role)");
    expect(nd).toContain("Night desk bundle");
    expect(nd).toContain("<b>No access:</b>");
    expect(nd).toContain("Separation of duties");
    expect(html).toContain("<h2>Always the admin's</h2>");
    expect(html).toMatch(/Printed \d{4}-\d{2}-\d{2} BS|Printed .+ \(Nepal time\) by b15_admin/);
    expect(await activityLine("Printed the access list%")).toBe(`Printed the access list (${n} logins)`);
    const c = await api("admin", "GET", "/auth/access-list");
    expect(c.status).toBe(200);
    const lines = c.text.replace(/^\uFEFF/, "").split("\r\n");
    expect(lines[1]).toBe("Login,Role,Bundles,Page,Access,Sensitive actions,Separation-of-duties warnings");
    expect(lines.some(l => l.startsWith("b15_reception,Reception,Reception (standard),Hotel: housekeeping,Start, finish and mark rooms ready") || l.startsWith('b15_reception,Reception,Reception (standard),Hotel: housekeeping,"Start'))).toBe(true);
    expect(lines.some(l => l.startsWith(`${night.username},Night desk (your role),Night desk bundle,"Hotel: bookings, check-in and check-out",Override (sensitive),Override`))).toBe(true);
    expect(lines).toContain("Always the admin's (never in a bundle)");
    expect(await activityLine("Downloaded the access list%")).toBe(`Downloaded the access list (${n} logins)`);
  });
  it("the sensitive actions are one list for the API and the Page access screen", async () => {
    const { SENSITIVE_ACTIONS, ACTIONS } = await import("../lib/access");
    const web = readFileSync(fileURLToPath(new URL("../../../lhc-cafe/src/components/PageAccess.tsx", import.meta.url)), "utf8");
    const m = /const SENSITIVE = new Set\((\[[^\]]*\])\)/.exec(web);
    expect(JSON.parse(m![1])).toEqual(SENSITIVE_ACTIONS);
    for (const x of SENSITIVE_ACTIONS) expect(ACTIONS[x], x).toBeTruthy();
  });
});

describe("migration 067: roles moved to custom bundles keep what they could do", () => {
  it("twice: the supervisor, reception and a custom role get a kept bundle only where they see the page; the head barista none", async () => {
    const { accessOf, clearAccessCache } = await import("../lib/access");
    const sup = await bundle("Old supervisor", { housekeeping: ["view"], owner: ["view"], hotel_rooms: ["view"] });
    const rec = await bundle("Old desk", { hotel_desk: ["view"], hotel_rooms: ["view"] }); // no housekeeping: nothing kept
    const hb = await bundle("Old barista", { owner: ["view"], pos: ["view"] });
    const mine = await newRole({ name: "Old manager" });
    const mb = await bundle("Old manager bundle", { owner: ["view"], cash_drawer: ["view"] });
    for (const [role, id] of [["supervisor", sup], ["reception", rec], ["head_barista", hb], [mine.key, mb]] as const)
      expect((await api("admin", "PUT", `/auth/roles/${role}/bundles`, { bundleIds: [id], confirmWarnings: true })).status, role).toBe(200);
    clearAccessCache();
    expect((await accessOf("supervisor")).housekeeping.acts).not.toContain("housekeeping_update"); // lost by moving off the standard bundle
    const sql067 = readFileSync(dir + "067_build15_kept_actions.sql", "utf8");
    for (let run = 0; run < 2; run++) await ctx.client.exec(sql067);
    clearAccessCache();
    const kept = (await q(`SELECT b.name, rb.role FROM access_bundles b JOIN role_bundles rb ON rb.bundle_id = b.id WHERE b.name LIKE '%kept from before Build 15' AND rb.role IN ('supervisor', 'reception', 'head_barista', '${mine.key}') ORDER BY 1`));
    expect(kept).toEqual([{ name: "Old manager: kept from before Build 15", role: mine.key }, { name: "Supervisor: kept from before Build 15", role: "supervisor" }]);
    const s = await accessOf("supervisor"), m = await accessOf(mine.key), h = await accessOf("head_barista"), r = await accessOf("reception");
    expect(s.housekeeping.acts).toContain("housekeeping_update");
    expect(s.owner.acts).toContain("owner_reminders");
    expect(m.owner.acts).toContain("owner_reminders");
    expect(h.owner.acts).not.toContain("owner_reminders");
    expect(r.housekeeping?.view ?? false).toBe(false);
    // view only where already seen: the supervisor's housekeeping and owner, the manager's owner
    expect((await q(`SELECT b.name, a.area, a.level FROM access_bundle_areas a JOIN access_bundles b ON b.id = a.bundle_id WHERE b.name IN ('Supervisor: kept from before Build 15', 'Old manager: kept from before Build 15') ORDER BY 1, 2`)))
      .toEqual([{ name: "Old manager: kept from before Build 15", area: "owner", level: "view" }, { name: "Supervisor: kept from before Build 15", area: "housekeeping", level: "view" }, { name: "Supervisor: kept from before Build 15", area: "owner", level: "view" }]);
    // the earlier tests' custom roles on the Owner page (on custom bundles) got theirs too; the room-only roles none
    expect((await q(`SELECT count(*)::int AS n FROM access_bundles WHERE name IN ('Owner helper: kept from before Build 15', 'Owner reader: kept from before Build 15')`))[0].n).toBe(2);
    expect((await q(`SELECT count(*)::int AS n FROM access_bundles WHERE name = 'Room cleaner: kept from before Build 15'`))[0].n).toBe(0);
  });
});

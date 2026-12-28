// Build 11 (owner, 2026-12-20): actions per page in bundles. Stage 1, the engine.
// 1. Every route in the table x every built-in role: the decision from the actions is the recorded baseline's
//    (fixtures/access-baseline.json; the HTTP run of the same is accessMatrix.test.ts).
// 2. The route table names an action for every area route, each listed area has that action, and every action an area
//    lists is used by a route or by a handler (HANDLER_ACTIONS).
// 3. Migration 062 gives exactly the actions Edit included (the code's `same` lists); run twice on a database in the
//    061 state with custom bundles, every role's access is unchanged and the second run adds nothing.
// 4. The bundle API: grants are stored as the level plus the actions; the old body (areas) keeps its old meaning; a
//    version saved before Build 11 restores with what its Edit included.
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
const BASELINE = JSON.parse(readFileSync(fileURLToPath(new URL("./fixtures/access-baseline.json", import.meta.url)), "utf8")) as Record<string, string[]>;
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};

async function api(who: string, method: string, path: string, body?: unknown) {
  vi.setSystemTime(new Date(Date.now() + 2100));
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-12T06:00:00Z"));
  ctx = await freshDb();
  for (const f of MIGS) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const role of ["admin", "supervisor", "staff"]) {
    const [u] = await ctx.db.insert(usersTable).values({ username: `aa_${role}`, passwordHash: "x", role }).returning();
    tokens[role] = signToken({ id: u.id, username: u.username, role, tokenVersion: 0 });
  }
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("the engine", () => {
  it("every route x every built-in role: refused by the actions only where the baseline refused", async () => {
    const { specOf, decideFor, effectiveOf, builtinAreas, builtinActions, GRID_ROLES, CONFINED } = await import("../lib/access");
    const wrong: string[] = [];
    let checked = 0;
    for (const role of GRID_ROLES) {
      const e = effectiveOf([builtinAreas(`std:${role}`)], [builtinActions(`std:${role}`)]);
      for (const [key, refused] of Object.entries(BASELINE)) {
        const spec = specOf(key);
        if (!spec || typeof spec !== "object") continue;
        checked++;
        const confinedOut = !!CONFINED[role] && !spec.areas.some(a => CONFINED[role].includes(a));
        const no = decideFor(role, e, spec) !== null || confinedOut;
        // the baseline also has the handlers' own refusals (a department, a rule in the route), so: refused here => refused there,
        // and allowed there => allowed here
        if (no && !refused.includes(role)) wrong.push(`${role} ${key}: refused now, allowed in the baseline`);
      }
    }
    expect(checked).toBeGreaterThan(1500);
    expect(wrong).toEqual([]);
  });

  it("every area route names an action its areas have; every action an area lists is used", async () => {
    const { ROUTE_ACCESS, specOf, AREA, AREAS, ACTIONS, actionsOf, HANDLER_ACTIONS } = await import("../lib/access");
    const { routesOf } = await import("./accessMatrix.test");
    const { default: router } = await import("../routes/index");
    const { default: publicRouter } = await import("../routes/public");
    const keys = new Set([...Object.keys(ROUTE_ACCESS), ...routesOf(router, "", publicRouter).map(r => `${r.method} ${r.path}`)]);
    const used = new Set<string>(HANDLER_ACTIONS);
    const bad: string[] = [];
    for (const key of keys) {
      const spec = specOf(key);
      if (!spec || typeof spec !== "object") continue;
      if (!spec.action) bad.push(`${key}: no action`);
      for (const area of spec.areas) {
        if (!AREA.get(area)) bad.push(`${key}: unknown area ${area}`);
        else if (!actionsOf(AREA.get(area)!).includes(spec.action)) bad.push(`${key}: ${area} has no action ${spec.action}`);
        used.add(`${area}.${spec.action}`);
      }
    }
    for (const a of AREAS) for (const x of actionsOf(a)) {
      if (!ACTIONS[x]) bad.push(`${a.key}: action ${x} has no label`);
      if (x !== "view" && !used.has(`${a.key}.${x}`)) bad.push(`${a.key}: action ${x} is used by no route and no handler`);
    }
    expect(bad).toEqual([]);
  });

  it("Edit is Add and Change; the other actions need their own tick and bring View with them", async () => {
    const { effectiveOf, holds } = await import("../lib/access");
    const e = effectiveOf([{ menu: "edit" }]);
    expect(e.menu).toEqual({ view: true, edit: true, acts: ["view", "add", "change"] });
    expect(holds(e.menu, "delete")).toBe(false);
    const d = effectiveOf([{}], [{ menu: ["delete"] }]);
    expect(d.menu).toEqual({ view: true, edit: false, acts: ["view", "delete"] });
    expect(effectiveOf([{}], [{ menu: ["approve"] }]).menu.acts).toEqual([]); // not an action of the menu: ignored
  });
});

describe("migration 062", () => {
  it("gives exactly the actions Edit included (the code's same lists)", async () => {
    const { AREAS } = await import("../lib/access");
    const sql = readFileSync(dir + "062_access_actions.sql", "utf8");
    const values = sql.slice(sql.indexOf("INSERT INTO same062 VALUES"), sql.indexOf(";", sql.indexOf("INSERT INTO same062 VALUES")));
    const inSql = [...values.matchAll(/\('([a-z_]+)', '([a-z_]+)'\)/g)].map(m => `${m[1]}.${m[2]}`).sort();
    const inCode = AREAS.flatMap(a => (a.same ?? []).map(x => `${a.key}.${x}`)).sort();
    expect(inSql).toEqual(inCode);
    // the role-name rules that became page actions: the same (role, page, action) list as the code's defaults
    const kept = sql.slice(sql.indexOf("INSERT INTO kept062 VALUES"), sql.indexOf(";", sql.indexOf("INSERT INTO kept062 VALUES")));
    const keptSql = [...kept.matchAll(/\('([a-z_]+)', '([a-z_]+)', '([a-z_]+)'\)/g)].map(m => `${m[1]}.${m[2]}.${m[3]}`).sort();
    const keptCode = AREAS.flatMap(a => Object.entries(a.acts ?? {}).filter(([x]) => (a.since?.[x] ?? "") <= "2026-12-20").flatMap(([x, roles]) => roles.map(r => `${r}.${a.key}.${x}`))).sort(); // actions of later builds come in their own migration (064)
    expect(keptSql).toEqual(keptCode);
    // pages Build 11 made from a role list: each role keeps the level it had by default
    const na = sql.slice(sql.indexOf("INSERT INTO newarea062 VALUES"), sql.indexOf(";", sql.indexOf("INSERT INTO newarea062 VALUES")));
    const naSql = [...na.matchAll(/\('([a-z_]+)', '([a-z_]+)', '([a-z]+)'\)/g)].map(m => `${m[1]}.${m[2]}.${m[3]}`).sort();
    const naCode = AREAS.filter(a => a.fromRoles).flatMap(a => [...new Set([...a.view, ...a.edit])].map(r => `${r}.${a.key}.${a.edit.includes(r) ? "edit" : "view"}`)).sort();
    expect(naSql).toEqual(naCode);
    expect(naCode.length).toBeGreaterThan(0);
  });

  it("twice, on a database in the 061 state with custom bundles: every role's access unchanged", async () => {
    const { loadState, effectiveFrom, effectiveOf, legacyActions, splitLevels, GRID_ROLES } = await import("../lib/access");
    const db = await freshDb();
    try {
      for (const f of MIGS.filter(f => f < "062")) await db.client.exec(readFileSync(dir + f, "utf8"));
      await db.client.exec("DROP TABLE access_bundle_actions; ALTER TABLE access_bundle_versions DROP COLUMN actions;"); // the 061 state
      const mk = async (name: string, rows: [string, string][], roles: string[]) => {
        const { rows: [b] } = await db.client.query<any>(`INSERT INTO access_bundles (name, created_by) VALUES ($1, 'test') RETURNING id`, [name]);
        for (const [area, level] of rows) await db.client.query(`INSERT INTO access_bundle_areas VALUES ($1, $2, $3)`, [b.id, area, level]);
        for (const r of roles) await db.client.query(`INSERT INTO role_bundles (role, bundle_id, assigned_by) VALUES ($1, $2, 'test')`, [r, b.id]);
      };
      await mk("Menu and tables", [["menu", "edit"], ["tables", "edit"], ["hotel_money", "view"]], ["staff"]);
      await mk("Front office", [["hotel_money", "edit"], ["expenses", "edit"], ["suppliers", "view"]], ["supervisor"]);
      await mk("Not given", [["accounts", "edit"]], []);
      // the head barista moved off its standard bundle onto a custom one: it removed items by the role rule before Build 11
      await db.client.exec(`DELETE FROM role_bundles WHERE role = 'head_barista' AND bundle_id = (SELECT id FROM access_bundles WHERE builtin_key = 'std:head_barista')`);
      await mk("Till", [["pos", "edit"], ["menu", "view"]], ["head_barista"]);
      // the accountant on a custom bundle: Payroll was its by the role list before Build 11
      await db.client.exec(`DELETE FROM role_bundles WHERE role = 'accountant'`);
      await mk("Books only", [["accounts", "view"]], ["accountant"]);
      // before 062: what each role had (the old meaning: Edit with its same actions)
      const raw = (await db.client.query<any>(`SELECT b.id, b.builtin_key, a.area, a.level FROM access_bundles b LEFT JOIN access_bundle_areas a ON a.bundle_id = b.id`)).rows;
      const rb = (await db.client.query<any>(`SELECT role, bundle_id FROM role_bundles`)).rows;
      const { builtinAreas, builtinActions, roleActs, AREAS } = await import("../lib/access");
      const before: Record<string, unknown> = {};
      for (const role of GRID_ROLES) {
        const ids = rb.filter(r => r.role === role).map(r => r.bundle_id);
        const ls = ids.map(id => { const rows = raw.filter(r => r.id === id); const k = rows[0]?.builtin_key; return k ? builtinAreas(k) : splitLevels(Object.fromEntries(rows.filter(r => r.area).map(r => [r.area, r.level]))); });
        const xs = ids.map((id, i) => { const k = raw.find(r => r.id === id)?.builtin_key; return k ? builtinActions(k) : legacyActions(ls[i]); });
        // the role-name rules of the code (now page actions), where the role sees the page
        const own: Record<string, string[]> = {};
        for (const a of AREAS) { const x = roleActs(role, a); if (x.length && ls.some(l => l[a.key])) own[a.key] = x; }
        // pages made from a role list (Payroll): the role had them whatever its bundles said
        const custom = ids.length && !ids.some(id => raw.find(r => r.id === id)?.builtin_key === `std:${role}`);
        const listed = custom ? Object.fromEntries(AREAS.filter(a => a.fromRoles && (a.view.includes(role) || a.edit.includes(role))).map(a => [a.key, a.edit.includes(role) ? "edit" : "view"])) : {};
        before[role] = effectiveOf([...ls, Object.fromEntries(Object.keys(own).map(k => [k, "view"])), listed as any], [...xs, own]);
      }
      const sql = readFileSync(dir + "062_access_actions.sql", "utf8");
      await db.client.exec(sql);
      const n1 = (await db.client.query<any>(`SELECT count(*)::int AS n FROM access_bundle_actions`)).rows[0].n;
      await db.client.exec(sql);
      const n2 = (await db.client.query<any>(`SELECT count(*)::int AS n FROM access_bundle_actions`)).rows[0].n;
      // menu, tables (staff's); hotel_money print, expenses delete (supervisor's); accounts delete and gl_reverse (not given); and the ready
      // bundles of migration 037 that have Edit on such a page
      const ready = (await db.client.query<any>(`SELECT count(*)::int AS n FROM access_bundle_actions t JOIN access_bundles b ON b.id = t.bundle_id WHERE b.created_by NOT IN ('test', 'migration 062')`)).rows[0].n;
      expect(n1 - ready).toBe(7); // ... and the head barista's Remove items, in a bundle of its own
      const kept = (await db.client.query<any>(`SELECT b.name, rb.role, t.area, t.action FROM access_bundles b JOIN role_bundles rb ON rb.bundle_id = b.id JOIN access_bundle_actions t ON t.bundle_id = b.id WHERE b.name LIKE '%kept from before Build 11'`)).rows;
      expect(kept).toEqual([{ name: "Head barista: kept from before Build 11", role: "head_barista", area: "pos", action: "pos_remove_item" }]);
      expect(n2).toBe(n1);
      expect((await db.client.query<any>(`SELECT a.area, a.level FROM access_bundles b JOIN access_bundle_areas a ON a.bundle_id = b.id WHERE b.name = 'Accountant: kept from before Build 11' ORDER BY a.area`)).rows).toEqual([{ area: "customer_phones", level: "view" }, { area: "payroll", level: "edit" }]);
      // item-discounts (079): "Give bill discounts" left Edit on the POS; a custom bundle that could change orders keeps it
      await db.client.exec(readFileSync(dir + "079_item_discounts.sql", "utf8"));
      const state = await loadState(db.db);
      for (const role of GRID_ROLES) expect([role, effectiveFrom(state, role)]).toEqual([role, before[role]]);
      const trg = (await db.client.query<any>(`SELECT tgname FROM pg_trigger WHERE tgrelid = 'access_bundle_actions'::regclass AND NOT tgisinternal ORDER BY 1`)).rows.map(r => r.tgname);
      expect(trg).toEqual(["access_bundle_actions_no_truncate", "access_bundle_actions_row_history"]);
    } finally { await db.client.close(); }
  }, 240000);
});

describe("the bundle API", () => {
  it("grants store the level and the actions; the old body keeps its old meaning; an old version restores with it", async () => {
    const save = await api("admin", "POST", "/auth/bundles", { name: "Menu: change and delete only", grants: { menu: ["view", "change", "delete"], tables: ["view", "add", "change"] } });
    expect(save.status, JSON.stringify(save.body)).toBe(200);
    const id = save.body.id;
    expect(await q(`SELECT area, level FROM access_bundle_areas WHERE bundle_id = ${id} ORDER BY area`)).toEqual([{ area: "menu", level: "view" }, { area: "tables", level: "edit" }]);
    expect(await q(`SELECT area, action FROM access_bundle_actions WHERE bundle_id = ${id} ORDER BY area, action`)).toEqual([{ area: "menu", action: "change" }, { area: "menu", action: "delete" }]);
    const acc = await api("admin", "GET", "/auth/access");
    expect(acc.body.bundles.find((b: any) => b.id === id).actions).toEqual({ menu: ["change", "delete"] });
    expect(acc.body.areas.find((a: any) => a.key === "menu").actions).toEqual(["view", "add", "change", "delete", "see_costs", "menu_retire"]);
    expect(acc.body.locked.length).toBeGreaterThan(5);
    expect((await api("admin", "POST", "/auth/bundles", { name: "x", grants: { menu: ["approve"] } })).status).toBe(400);
    // the old body: Edit with what it included before Build 11
    const old = await api("admin", "POST", "/auth/bundles", { name: "Old style", areas: { menu: "edit" } });
    expect(await q(`SELECT action FROM access_bundle_actions WHERE bundle_id = ${old.body.id}`)).toEqual([{ action: "delete" }]);
    // a version saved before Build 11 (actions null) restores with Edit's delete
    await ctx.client.query(`INSERT INTO access_bundle_versions (bundle_id, version, name, areas, saved_by) VALUES (${id}, 99, 'Menu: change and delete only', '{"menu":"edit"}', 'before build 11')`);
    const r = await api("admin", "POST", `/auth/bundles/${id}/restore`, { version: 99 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await q(`SELECT area, level FROM access_bundle_areas WHERE bundle_id = ${id}`)).toEqual([{ area: "menu", level: "edit" }]);
    expect(await q(`SELECT action FROM access_bundle_actions WHERE bundle_id = ${id}`)).toEqual([{ action: "delete" }]);
    const v = await q(`SELECT actions FROM access_bundle_versions WHERE bundle_id = ${id} ORDER BY id DESC LIMIT 1`);
    expect(v[0].actions).toEqual({ menu: ["delete"] });
  });

  it("Everything on this page stores the actions one by one: an action added later is not given, and is shown as new", async () => {
    const { AREA, actionsOf, clearAccessCache } = await import("../lib/access");
    const menu = AREA.get("menu")!;
    const all = actionsOf(menu);
    const b = await api("admin", "POST", "/auth/bundles", { name: "Everything on Menu", grants: { menu: all } });
    expect(b.status).toBe(200);
    const saved = menu.acts, since = menu.since;
    try {
      // a later build adds "approve" to the Menu page (dated after the bundle was saved)
      menu.acts = { ...(menu.acts ?? {}), approve: [] };
      menu.since = { ...(menu.since ?? {}), approve: "2099-01-01" };
      clearAccessCache();
      const acc = await api("admin", "GET", "/auth/access");
      const mine = acc.body.bundles.find((x: any) => x.id === b.body.id);
      expect(mine.newSince).toEqual({ menu: ["approve"] });
      expect(mine.access.menu.acts).toEqual(all); // not given
      expect(acc.body.areas.find((x: any) => x.key === "menu").actions).toEqual(actionsOf(menu)); // approve sits in the vocabulary order, before page-specific actions
      expect(actionsOf(menu)).toEqual(expect.arrayContaining([...all, "approve"]));
      // a bundle that did not have every older action is not told about it (nothing to catch up with)
      const part = await api("admin", "POST", "/auth/bundles", { name: "Part of Menu", grants: { menu: ["view", "add"] } });
      const acc2 = await api("admin", "GET", "/auth/access");
      expect(acc2.body.bundles.find((x: any) => x.id === part.body.id).newSince).toEqual({});
    } finally { menu.acts = saved; menu.since = since; clearAccessCache(); }
  });

  it("a role given Change without Delete is refused the delete (and only the delete)", async () => {
    const b = await api("admin", "POST", "/auth/bundles", { name: "Staff menu without delete", grants: { menu: ["view", "add", "change"] } });
    const std = (await q(`SELECT id FROM access_bundles WHERE builtin_key = 'std:staff'`))[0].id;
    expect((await api("admin", "PUT", "/auth/roles/staff/bundles", { bundleIds: [std, b.body.id], confirmWarnings: true })).status).toBe(200);
    const del = await api("staff", "DELETE", "/menu-categories/999999");
    expect(del.status).toBe(403);
    expect(del.body.error).toMatch(/cannot delete in Menu/);
    expect((await api("staff", "POST", "/menu-categories", {})).status).not.toBe(403);
  });
});

// Page access with bundles (owner, 2026-12-02; research: docs/research/access-bundles.md). Roles get named bundles of area
// permissions, like AWS managed policies; a role has the highest level any of its bundles gives. Built-in bundles follow
// the code and cannot be edited (copy them); every edit is versioned, previewed per role, audited and applies on the next
// request; separation-of-duty pairs need a confirmation; recommendations come from what the pages call. PGlite + every
// migration + the real routes.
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

import { usersTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
const MIGS = readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f) && f >= "013").sort();
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};

async function api(who: string, method: string, path: string, body?: unknown) {
  vi.setSystemTime(new Date(Date.now() + 2100));
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
const access = () => api("admin", "GET", "/auth/access").then(r => r.body);
const bundleId = async (name: string) => (await access()).bundles.find((b: any) => b.name === name).id;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-12T06:00:00Z"));
  ctx = await freshDb();
  for (const f of MIGS) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const role of ["admin", "accountant", "supervisor", "staff", "reception", "housekeeping"]) {
    const [u] = await ctx.db.insert(usersTable).values({ username: `pa_${role}`, passwordHash: "x", role }).returning();
    tokens[role] = signToken({ id: u.id, username: u.username, role, tokenVersion: 0 });
  }
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("built-in bundles", () => {
  it("migration 036 gives each role its standard bundle; the built-ins cannot be edited or deleted", async () => {
    expect((await q("SELECT role, b.name FROM role_bundles rb JOIN access_bundles b ON b.id = rb.bundle_id ORDER BY role")).map(r => `${r.role}:${r.name}`)).toEqual([
      "accountant:Accountant (standard)", "head_barista:Head barista (standard)", "head_chef:Head chef (standard)", "housekeeping:Housekeeping (standard)",
      "reception:Reception (standard)", "staff:Staff (standard)", "supervisor:Supervisor (standard)"]);
    const sup = await bundleId("Supervisor (standard)");
    expect((await api("admin", "PATCH", `/auth/bundles/${sup}`, { areas: {} })).body.error).toMatch(/built-in/);
    expect((await api("admin", "DELETE", `/auth/bundles/${sup}`)).status).toBe(400);
    expect((await access()).bundles.find((b: any) => b.id === sup)).toMatchObject({ builtIn: true, roles: ["supervisor"], areas: { receivables: "edit", ledgers: "view" } });
  });
});

describe("ready-made bundles (migration 037)", () => {
  it("six editable job bundles, given to no role, each area valid, none alone a separation-of-duty pair", async () => {
    const { AREA, effectiveOf, sodWarnings } = await import("../lib/access");
    const a = await access();
    const ready = a.bundles.filter((b: any) => ["Cashier", "Kitchen and stock", "Hotel front desk", "Hotel manager", "Bookkeeping", "Owner view (read only)"].includes(b.name));
    expect(ready.map((b: any) => b.name).sort()).toEqual(["Bookkeeping", "Cashier", "Hotel front desk", "Hotel manager", "Kitchen and stock", "Owner view (read only)"]);
    for (const b of ready) {
      expect([b.name, b.builtIn, b.roles]).toEqual([b.name, false, []]);
      for (const [area, level] of Object.entries(b.areas)) expect([b.name, area, AREA.get(area)?.levels.includes(level as any)]).toEqual([b.name, area, true]);
      expect([b.name, sodWarnings(effectiveOf([b.areas]))]).toEqual([b.name, []]);
    }
    // editable like any bundle
    const cashier = ready.find((b: any) => b.name === "Cashier");
    expect((await api("admin", "PATCH", `/auth/bundles/${cashier.id}`, { areas: { ...cashier.areas, menu: "view" } })).status).toBe(200);
  });
});

describe("a page taken away and given back with bundles", () => {
  let copy = 0;
  it("a copy of the standard bundle without Receivables: the preview names the change; the API refuses on the next request", async () => {
    const sup = await bundleId("Supervisor (standard)");
    const c = await api("admin", "POST", "/auth/bundles", { name: "Supervisor, no receivables", copyFrom: sup });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    copy = c.body.id;
    const areas = { ...(await access()).bundles.find((b: any) => b.id === copy).areas };
    delete areas.receivables;
    expect((await api("admin", "PATCH", `/auth/bundles/${copy}`, { areas })).status).toBe(200); // nobody uses it yet
    const prev = await api("admin", "PUT", "/auth/roles/supervisor/bundles", { bundleIds: [copy], preview: true });
    expect(prev.body.lines).toEqual(["Supervisor: Receivables and receipts edit → none"]);
    expect((await api("supervisor", "GET", "/receivables/customers")).status).toBe(200);
    expect((await api("admin", "PUT", "/auth/roles/supervisor/bundles", { bundleIds: [copy] })).status).toBe(200);
    const r = await api("supervisor", "GET", "/receivables/customers");
    expect(r.status).toBe(403);
    expect(r.body.error).toMatch(/supervisor.*Receivables and receipts.*Ask the admin/);
    expect((await api("supervisor", "GET", "/auth/me")).body.access.receivables).toEqual({ view: false, edit: false, acts: [] });
    expect((await api("accountant", "GET", "/receivables/customers")).status).toBe(200);
  });
  it("editing a bundle changes every role that uses it, and is versioned; restore brings an old version back as a new one", async () => {
    const areas = { ...(await access()).bundles.find((b: any) => b.id === copy).areas, receivables: "view" };
    const prev = await api("admin", "PATCH", `/auth/bundles/${copy}`, { areas, preview: true });
    expect(prev.body.lines).toEqual(["Supervisor: Receivables and receipts none → view"]);
    expect((await api("admin", "PATCH", `/auth/bundles/${copy}`, { areas })).status).toBe(200);
    expect((await api("supervisor", "GET", "/receivables/customers")).status).toBe(200);
    expect((await api("supervisor", "POST", "/receipts", {})).status).toBe(403); // view only
    const vs = (await api("admin", "GET", `/auth/bundles/${copy}/versions`)).body;
    expect(vs.map((v: any) => v.version)).toEqual([3, 2, 1]);
    expect((await api("admin", "POST", `/auth/bundles/${copy}/restore`, { version: 2 })).status).toBe(200);
    expect((await api("supervisor", "GET", "/receivables/customers")).status).toBe(403);
    expect((await api("admin", "GET", `/auth/bundles/${copy}/versions`)).body[0].version).toBe(4);
  });
  it("a bundle in use cannot be deleted; back to the standard bundle; then it can", async () => {
    expect((await api("admin", "DELETE", `/auth/bundles/${copy}`)).body.error).toMatch(/Still given to Supervisor/);
    await api("admin", "PUT", "/auth/roles/supervisor/bundles", { bundleIds: [await bundleId("Supervisor (standard)")] });
    expect((await api("supervisor", "GET", "/receivables/customers")).status).toBe(200);
    expect((await api("admin", "DELETE", `/auth/bundles/${copy}`)).status).toBe(200);
  });
  it("two bundles add up: staff with their standard bundle and an Expenses (view) bundle open Expenses but cannot add one", async () => {
    expect((await api("staff", "GET", "/expenses")).status).toBe(403);
    const b = await api("admin", "POST", "/auth/bundles", { name: "Expenses (read)", areas: { expenses: "view" } });
    await api("admin", "PUT", "/auth/roles/staff/bundles", { bundleIds: [await bundleId("Staff (standard)"), b.body.id] });
    expect((await api("staff", "GET", "/expenses")).status).toBe(200);
    expect((await api("staff", "POST", "/expenses", {})).status).toBe(403);
    expect((await api("staff", "GET", "/inventory")).status).toBe(200); // still from the standard bundle
    await api("admin", "PUT", "/auth/roles/staff/bundles", { bundleIds: [await bundleId("Staff (standard)")] });
  });
});

// Owner, 2026-12-08: adding and editing ingredients, waste and equipment follows the grid. Build 10: one area per department
// (ingredients_kitchen, ingredients_drinks, edit only); by default the head chef has the kitchen's and the head barista the
// drinks' (the old fixed rule); removing stays the admin's.
describe("ingredients, waste and equipment follow the grid", () => {
  it("defaults are as before; a role given the area adds and edits in both departments; removing stays the admin's", async () => {
    const { signToken } = await import("../lib/auth");
    for (const role of ["head_chef", "head_barista"]) {
      const [u] = await ctx.db.insert(usersTable).values({ username: `pa_${role}`, passwordHash: "x", role }).returning();
      tokens[role] = signToken({ id: u.id, username: u.username, role, tokenVersion: 0 });
    }
    const add = (who: string, department: string, name = `Item ${who} ${department}`) => api(who, "POST", "/inventory", { name, unit: "kg", department, currentStock: 0 });
    // the defaults: staff and the accountant only view and count; supervisors both departments; heads their own
    expect((await add("staff", "kitchen")).status).toBe(403);
    expect((await add("accountant", "drink")).status).toBe(403);
    expect((await add("supervisor", "drink")).status).toBe(201);
    expect((await add("head_chef", "kitchen")).status).toBe(201);
    const hc = await add("head_chef", "drink");
    expect(hc.status).toBe(403);
    expect(hc.body.error).toBe("Your role cannot change drinks ingredients, waste or equipment. Ask the admin.");
    expect((await add("head_barista", "kitchen")).status).toBe(403);
    // staff given the area through a bundle
    const b = await api("admin", "POST", "/auth/bundles", { name: "Ingredients (edit)", areas: { ingredients_kitchen: "edit", ingredients_drinks: "edit" } });
    expect(b.status, JSON.stringify(b.body)).toBe(200);
    await api("admin", "PUT", "/auth/roles/staff/bundles", { bundleIds: [await bundleId("Staff (standard)"), b.body.id] });
    const k = await add("staff", "kitchen", "Rice"), d = await add("staff", "drink", "Milk");
    expect([k.status, d.status]).toEqual([201, 201]);
    expect((await api("staff", "PATCH", `/inventory/${d.body.id}`, { unit: "L" })).status).toBe(200);
    expect((await api("staff", "POST", "/equipment", { name: "Blender", department: "drink", quantity: 1 })).status).toBe(201);
    expect((await api("staff", "DELETE", `/inventory/${k.body.id}`)).status).toBe(403); // removing stays the admin's
    await api("admin", "PUT", "/auth/roles/staff/bundles", { bundleIds: [await bundleId("Staff (standard)")] });
    expect((await add("staff", "kitchen")).status).toBe(403);
  });
  it("the admin moves an ingredient to the other department (Black tea filed under kitchen by mistake); no one else can", async () => {
    const t = await api("admin", "POST", "/inventory", { name: "Black tea", unit: "grams", department: "kitchen", category: "Tea", currentStock: 50 });
    expect(t.body).toMatchObject({ name: "K Black tea", department: "kitchen" });
    const sup = await api("supervisor", "PATCH", `/inventory/${t.body.id}`, { name: "Black tea", department: "drink" });
    expect(sup.status).toBe(403);
    expect(sup.body.error).toMatch(/cannot move an ingredient to the other department/);
    expect((await api("supervisor", "PATCH", `/inventory/${t.body.id}`, { name: "K Black tea", unit: "grams", department: "kitchen" })).status).toBe(200); // same department: an ordinary edit
    const mv = await api("admin", "PATCH", `/inventory/${t.body.id}`, { name: "K Black tea", department: "drink" });
    expect(mv.status, JSON.stringify(mv.body)).toBe(200);
    expect(mv.body).toMatchObject({ name: "D Black tea", department: "drink", category: "Tea", currentStock: "50.0000" });
    expect((await api("admin", "PATCH", `/inventory/${t.body.id}`, { department: "bar" })).status).toBe(400);
    expect((await api("head_chef", "PATCH", `/inventory/${t.body.id}`, { minStockLevel: 10 })).status).toBe(403); // now the head barista's
    expect((await api("head_barista", "PATCH", `/inventory/${t.body.id}`, { minStockLevel: 10 })).status).toBe(200);
    const logs = await q(`SELECT count(*)::int AS n FROM inventory_logs WHERE inventory_item_id = ${t.body.id}`);
    expect(logs[0].n).toBe(1); // the move is not a stock movement
  });
  it("once LHC has a posted day, the move is refused with a pointer to a stock adjustment (a Sulimha posted day does not count)", async () => {
    const t = await api("admin", "POST", "/inventory", { name: "Caramel syrup", unit: "ml", department: "kitchen", currentStock: 10 });
    await q(`INSERT INTO posting_days (book, day, posted_by) VALUES ('sulimha', '2026-12-01', 'test')`);
    expect((await api("admin", "PATCH", `/inventory/${t.body.id}`, { department: "drink" })).body).toMatchObject({ name: "D Caramel syrup", department: "drink" });
    await q(`INSERT INTO posting_days (book, day, posted_by) VALUES ('lhc', '2026-12-01', 'test')`);
    const back = await api("admin", "PATCH", `/inventory/${t.body.id}`, { department: "kitchen" });
    expect(back.status).toBe(400);
    expect(back.body.error).toMatch(/already have posted days.*Use a stock adjustment instead/);
    expect((await api("admin", "PATCH", `/inventory/${t.body.id}`, { minStockLevel: 2 })).status).toBe(200); // other edits still go through
    await q(`DELETE FROM posting_days`);
  });
});

describe("recommendations and separation of duties", () => {
  it("a page's reference lists come with it: staff given Expenses load the TDS types without Chart of Accounts", async () => {
    const b = await api("admin", "POST", "/auth/bundles", { name: "Expenses (full)", areas: { expenses: "edit" } });
    await api("admin", "PUT", "/auth/roles/staff/bundles", { bundleIds: [await bundleId("Staff (standard)"), b.body.id] });
    expect((await api("staff", "GET", "/gl/tds-types")).status).toBe(200);
    expect((await api("staff", "GET", "/gl/accounts")).status).toBe(403); // the rest of Chart of Accounts stays closed
    expect((await access()).roles.staff.recommendations.some((r: any) => r.forArea === "expenses")).toBe(false);
    expect((await api("staff", "GET", "/suppliers")).status).toBe(200); // Inventory shows supplier names
    expect((await api("staff", "POST", "/suppliers", {})).status).toBe(403);
  });
  it("a feature of another page is suggested; one click adds it to the role's extra bundle", async () => {
    const b = await api("admin", "POST", "/auth/bundles", { name: "Receivables (full)", areas: { receivables: "edit" } });
    await api("admin", "PUT", "/auth/roles/staff/bundles", { bundleIds: [await bundleId("Staff (standard)"), b.body.id] });
    const recs = (await access()).roles.staff.recommendations;
    expect(recs).toContainEqual(expect.objectContaining({ area: "credit_control", level: "edit", forArea: "receivables", page: "/receivables" }));
    expect((await api("staff", "PATCH", "/receivables/settings", {})).status).toBe(403);
    // receipts and credit terms together are a separation-of-duty pair: counted even though "Staff (extra)" is new
    const first = await api("admin", "POST", "/auth/roles/staff/add-area", { area: "credit_control", level: "edit" });
    expect(first.status).toBe(409);
    expect(first.body.warnings[0]).toMatch(/Staff: Receivables and receipts and Receivables: PAN, terms and settings/);
    expect((await api("admin", "POST", "/auth/roles/staff/add-area", { area: "credit_control", level: "edit", confirmWarnings: true })).status).toBe(200);
    expect((await api("staff", "PATCH", "/receivables/settings", {})).status).not.toBe(403);
    expect((await access()).bundles.find((x: any) => x.name === "Staff (extra)")).toMatchObject({ roles: ["staff"], areas: { credit_control: "edit" } });
  });
  it("reception is never recommended a page its fixed confinement would block; adding one is refused", async () => {
    expect((await access()).roles.reception.recommendations.every((r: any) => r.area.startsWith("hotel_") || ["housekeeping", "usd_rate", "sulimha_registers"].includes(r.area))).toBe(true);
    expect((await api("admin", "POST", "/auth/roles/reception/add-area", { area: "receivables", level: "view" })).body.error).toMatch(/only on its own screens/);
  });
  it("a separation-of-duty pair needs a confirmation, which is written to the audit log", async () => {
    const b = await api("admin", "POST", "/auth/bundles", { name: "Buyer", areas: { purchases: "edit", suppliers: "edit" } });
    const ids = [await bundleId("Supervisor (standard)"), b.body.id];
    const r = await api("admin", "PUT", "/auth/roles/supervisor/bundles", { bundleIds: ids });
    expect(r.status).toBe(409);
    expect(r.body.warnings[0]).toMatch(/Supervisor: Purchase bills.*Suppliers.*add a supplier and enter/);
    expect((await api("admin", "PUT", "/auth/roles/supervisor/bundles", { bundleIds: ids, confirmWarnings: true })).status).toBe(200);
    expect((await q("SELECT detail FROM audit_log WHERE detail LIKE 'confirmed despite separation of duties: Supervisor%'")).length).toBe(1);
    await api("admin", "PUT", "/auth/roles/supervisor/bundles", { bundleIds: [ids[0]] });
  });
});

describe("the rules", () => {
  it("only the admin reads or changes bundles; the admin row and the fixed rules are not in them", async () => {
    expect((await api("accountant", "GET", "/auth/access")).status).toBe(403);
    expect((await api("supervisor", "POST", "/auth/bundles", { name: "x" })).status).toBe(403);
    expect((await api("supervisor", "PUT", "/auth/roles/staff/bundles", { bundleIds: [] })).status).toBe(403);
    expect((await api("admin", "PUT", "/auth/roles/admin/bundles", { bundleIds: [] })).status).toBe(400);
    expect((await api("admin", "POST", "/auth/bundles", { name: "VAT switch", areas: { vat_switch: "view" } })).body.error).toMatch(/fixed rules are not in bundles/);
    const all = await api("admin", "POST", "/auth/bundles", { name: "Everything in the grid", areas: Object.fromEntries((await access()).areas.map((a: any) => [a.key, a.levels.includes("edit") ? "edit" : "view"])) });
    await api("admin", "PUT", "/auth/roles/staff/bundles", { bundleIds: [all.body.id], confirmWarnings: true });
    expect((await api("staff", "POST", "/payroll/runs/999999/approve", {})).status).toBe(403); // Build 11: Payroll is a page, but approving is an action Edit never includes
    expect((await api("staff", "POST", "/gl/months/2083/9/reopen", {})).status).toBe(403); // month reopen is fixed
    await api("admin", "PUT", "/auth/roles/staff/bundles", { bundleIds: [await bundleId("Staff (standard)")] });
  });
  it("at most 10 bundles per role; housekeeping stays on its screen whatever its bundles say", async () => {
    const ids: number[] = [];
    for (let i = 0; i < 11; i++) ids.push((await api("admin", "POST", "/auth/bundles", { name: `small ${i}`, areas: { dashboard: "view" } })).body.id);
    expect((await api("admin", "PUT", "/auth/roles/staff/bundles", { bundleIds: ids })).body.error).toMatch(/at most 10/);
    await api("admin", "PUT", "/auth/roles/housekeeping/bundles", { bundleIds: [ids[0], await bundleId("Housekeeping (standard)")] });
    expect((await api("housekeeping", "GET", "/dashboard/stats")).status).toBe(403);
    expect((await api("housekeeping", "GET", "/hotel/housekeeping")).status).toBe(200);
  });
  it("every change is in the audit log", async () => {
    const lines = (await q("SELECT detail FROM audit_log WHERE action = 'page access changed' ORDER BY id")).map(r => r.detail);
    expect(lines).toContain('bundle "Supervisor, no receivables" created as a copy of "Supervisor (standard)"');
    expect(lines).toContain("Supervisor: Receivables and receipts edit → none");
    expect(lines).toContain('Staff (extra): Receivables: PAN, terms and settings edit added (suggested)');
  });
});

describe("previews say what changes, or why nothing does (fix 2026-12-03)", () => {
  it("bundle edit: a bundle given to no role says so; one whose roles have the access already says that", async () => {
    const b = (await api("admin", "POST", "/auth/bundles", { name: "Loose bundle", areas: { dashboard: "view" } })).body.id;
    const p1 = (await api("admin", "PATCH", `/auth/bundles/${b}`, { areas: { dashboard: "view", expenses: "view" }, preview: true })).body;
    expect(p1.lines).toEqual([]);
    expect(p1.reason).toMatch(/not given to any role/);
    await api("admin", "PUT", "/auth/roles/supervisor/bundles", { bundleIds: [await bundleId("Supervisor (standard)"), b] });
    const p2 = (await api("admin", "PATCH", `/auth/bundles/${b}`, { areas: { dashboard: "view", ledgers: "view" }, preview: true })).body;
    expect(p2.lines).toEqual([]); // the supervisor has both from the standard bundle
    expect(p2.reason).toMatch(/already have this access/);
    const p3 = (await api("admin", "PATCH", `/auth/bundles/${b}`, { areas: { dashboard: "view", expenses: "view" }, preview: true })).body;
    expect(p3.lines).toEqual(["Supervisor: Expenses none → view"]);
    expect(p3.reason).toBeNull();
    await api("admin", "PUT", "/auth/roles/supervisor/bundles", { bundleIds: [await bundleId("Supervisor (standard)")] });
  });
  it("role bundle change: the role's whole access before and after, changed and unchanged areas", async () => {
    const b = (await api("admin", "POST", "/auth/bundles", { name: "Expenses (look)", areas: { expenses: "view" } })).body.id;
    const p = (await api("admin", "PUT", "/auth/roles/head_chef/bundles", { bundleIds: [await bundleId("Head chef (standard)"), b], preview: true })).body;
    expect(p.lines).toEqual(["Head chef: Expenses none → view"]);
    expect(p.roleAccess.label).toBe("Head chef");
    expect(p.roleAccess.areas).toContainEqual({ area: "expenses", label: "Expenses", before: "none", after: "view" });
    expect(p.roleAccess.areas).toContainEqual(expect.objectContaining({ area: "pos", before: "edit + pos_bill_discount", after: "edit + pos_bill_discount" })); // item-discounts: staff give bill discounts (079)
    expect(p.roleAccess.areas.some((x: any) => x.area === "accounts")).toBe(false); // none before and after: left out
    const same = (await api("admin", "PUT", "/auth/roles/head_chef/bundles", { bundleIds: [await bundleId("Head chef (standard)")], preview: true })).body;
    expect(same.lines).toEqual([]);
    expect(same.reason).toMatch(/Head chef already has this access/);
    expect(same.roleAccess.areas.length).toBeGreaterThan(0);
  });
  it("add-area with no '(extra)' bundle yet: the preview counts the new bundle, its lines and warnings; nothing is saved", async () => {
    const p = await api("admin", "POST", "/auth/roles/head_barista/add-area", { area: "settlements", level: "edit", preview: true });
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    expect(p.body.lines).toEqual(["Head barista: Settlements none → edit"]);
    expect(p.body.warnings[0]).toMatch(/Head barista: Cash Drawer and Settlements/);
    expect(p.body.roleAccess.areas).toContainEqual({ area: "settlements", label: "Settlements", before: "none", after: "edit" });
    expect((await access()).bundles.find((x: any) => x.name === "Head barista (extra)")).toBeUndefined();
    expect((await api("admin", "POST", "/auth/roles/head_barista/add-area", { area: "settlements", level: "edit" })).status).toBe(409);
    const ok = await api("admin", "POST", "/auth/roles/head_barista/add-area", { area: "settlements", level: "edit", confirmWarnings: true });
    expect(ok.body).toMatchObject({ saved: true, lines: ["Head barista: Settlements none → edit"] });
    expect((await access()).bundles.find((x: any) => x.name === "Head barista (extra)")).toMatchObject({ roles: ["head_barista"], areas: { settlements: "edit" } });
  });
  it("add-area for access the role has already: nothing changes, and the preview says why", async () => {
    const p = (await api("admin", "POST", "/auth/roles/head_barista/add-area", { area: "receivables", level: "view", preview: true })).body;
    expect(p.lines).toEqual([]);
    expect(p.reason).toMatch(/Head barista already has this access/);
  });
});

describe("a role adjusted in the old grid (before bundles)", () => {
  it("gets a '<Role> (custom)' bundle with exactly its access then, on start-up", async () => {
    const { clearAccessCache } = await import("../lib/access");
    await ctx.client.exec("DELETE FROM role_bundles WHERE role = 'accountant'");
    await ctx.client.exec("INSERT INTO role_area_access (role, area, can_view, can_edit, updated_by) VALUES ('accountant', 'reports', false, false, 'old grid')");
    const mod: any = await import("../lib/access");
    mod.__resetConversionForTests?.();
    clearAccessCache();
    expect((await api("accountant", "GET", "/reports/day-book?month=2083-09")).status).toBe(403);
    expect((await api("accountant", "GET", "/expenses")).status).toBe(200);
    expect((await q("SELECT b.name FROM role_bundles rb JOIN access_bundles b ON b.id = rb.bundle_id WHERE role = 'accountant'"))).toEqual([{ name: "Accountant (custom)" }]);
  });
});

describe("migration 045: the hotel bundles get the platform receivables and commissions", () => {
  it("Hotel front desk views, Hotel manager edits; a new version and an audit row each; adding a commission by hand stays the admin's and the accountant's", async () => {
    const a = await access();
    const desk = a.bundles.find((b: any) => b.name === "Hotel front desk"), mgr = a.bundles.find((b: any) => b.name === "Hotel manager");
    expect([desk.areas.hotel_platform, mgr.areas.hotel_platform]).toEqual(["view", "edit"]);
    expect(await q("SELECT b.name, v.version FROM access_bundle_versions v JOIN access_bundles b ON b.id = v.bundle_id WHERE v.saved_by = 'migration 045' ORDER BY 1")).toEqual([
      { name: "Hotel front desk", version: 2 }, { name: "Hotel manager", version: 2 }]);
    expect((await q("SELECT detail FROM audit_log WHERE username = 'migration 045' ORDER BY 1")).map(r => r.detail)).toEqual(["Hotel front desk: hotel_platform view", "Hotel manager: hotel_platform edit"]);
    // a role given Hotel manager may record a settlement (a 400 for the empty form, not a 403) but not type a commission
    expect((await api("admin", "PUT", "/auth/roles/supervisor/bundles", { bundleIds: [mgr.id] })).status).toBe(200);
    expect((await api("supervisor", "POST", "/hotel/platform-settlements", {})).status).toBe(400);
    expect((await api("supervisor", "POST", "/hotel/commissions", { reservationId: 1, amount: 1, overrideReason: "x" })).status).toBe(403);
  });
});

describe("counter sales (owner, 2026-12-11; migration 051): reception sells; the admin and the accountant view", () => {
  it("reception and the admin may record one (a 400 for the empty form); the accountant views but is refused; café roles see nothing", async () => {
    for (const who of ["reception", "admin"]) expect([who, (await api(who, "POST", "/hotel/counter-sales", {})).status]).toEqual([who, 400]);
    for (const who of ["accountant", "staff", "housekeeping"]) expect([who, (await api(who, "POST", "/hotel/counter-sales", {})).status]).toEqual([who, 403]);
    for (const who of ["reception", "accountant", "admin"]) expect([who, (await api(who, "GET", "/hotel/counter-sales")).status]).toEqual([who, 200]);
    for (const who of ["staff", "housekeeping"]) expect([who, (await api(who, "GET", "/hotel/counter-sales")).status]).toEqual([who, 403]);
  });
});

describe("the Bills panel (owner, 2026-12-13): the same routes as before, no new access", () => {
  it("the stay's bills and the guest statement: the hotel money roles; café roles and housekeeping are refused", async () => {
    for (const who of ["reception", "accountant", "admin"]) {
      expect([who, (await api(who, "GET", "/hotel/reservations/999999/folio")).status]).not.toEqual([who, 403]);
      expect([who, (await api(who, "POST", "/hotel/reservations/999999/statement", {})).status]).not.toEqual([who, 403]);
    }
    for (const who of ["staff", "housekeeping"]) {
      expect([who, (await api(who, "GET", "/hotel/reservations/999999/folio")).status]).toEqual([who, 403]);
      expect([who, (await api(who, "POST", "/hotel/reservations/999999/statement", {})).status]).toEqual([who, 403]);
    }
  });
  it("a café bill on the room is reprinted by the admin only (logged as in the Order log)", async () => {
    for (const who of ["reception", "accountant", "supervisor", "staff"]) expect([who, (await api(who, "POST", "/orders/999999/print-log", { billType: "pan", reason: "x" })).status]).toEqual([who, 403]);
    expect((await api("admin", "POST", "/orders/999999/print-log", { billType: "pan", reason: "x" })).body.error).toMatch(/Only a paid bill/);
  });
});

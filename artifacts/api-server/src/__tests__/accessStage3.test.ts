// Build 11 stage 3: the admin-only checks that became actions, page by page (docs/access-roadmap.md 2.4 "Becomes").
// Per page: a built-in non-admin role is refused, the admin passes, and a bundle with only that action (plus View) does
// exactly that and nothing more. The locked list refuses even with every action on every page ticked, and a role
// with no View gets 403, never a 500.
// PGlite + every migration + the real routes.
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
// Cancel KOT reads the recipes on the shared connection inside its transaction: fine on PostgreSQL's pool, a deadlock on
// PGlite's single connection. The dishes here have no recipes, so an empty list is what the read would return.
vi.mock("../lib/ingredientUsage", async (importOriginal) => ({ ...(await importOriginal<any>()), expandRecipeLines: async () => [] }));

import { usersTable, inventoryItemsTable, wasteLogsTable, equipmentItemsTable, menuItemsTable, cafeTablesTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
const MIGS = readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f) && f >= "013").sort();
const ROLES = ["admin", "accountant", "supervisor", "staff", "head_chef", "head_barista", "reception"];
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};

async function api(who: string, method: string, path: string, body?: unknown) {
  vi.setSystemTime(new Date(Date.now() + 2100));
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
const std = async (role: string) => (await q(`SELECT id FROM access_bundles WHERE builtin_key = 'std:${role}'`))[0].id as number;
const bundle = async (name: string, grants: Record<string, string[]>) => {
  const r = await api("admin", "POST", "/auth/bundles", { name, grants });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.id as number;
};
const give = async (role: string, bundleIds: number[]) => {
  const r = await api("admin", "PUT", `/auth/roles/${role}/bundles`, { bundleIds, confirmWarnings: true });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
};
const ingredient = async (name: string, department: string) =>
  (await ctx.db.insert(inventoryItemsTable).values({ name, unit: "kg", department, currentStock: "50" }).returning())[0].id as number;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-12T06:00:00Z"));
  ctx = await freshDb();
  for (const f of MIGS) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const role of ROLES) {
    const [u] = await ctx.db.insert(usersTable).values({ username: `s3_${role}`, passwordHash: "x", role }).returning();
    tokens[role] = signToken({ id: u.id, username: u.username, role, tokenVersion: 0 });
  }
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("Inventory and stock", () => {
  it("delete: only the admin by default; a bundle with Delete on drinks ingredients deletes drinks ingredients, waste and equipment only", async () => {
    const d1 = await ingredient("D Syrup", "drink"), k1 = await ingredient("K Salt", "kitchen");
    for (const role of ["supervisor", "head_barista", "head_chef", "accountant", "staff"]) {
      const r = await api(role, "DELETE", `/inventory/${d1}`);
      expect(r.status, role).toBe(403);
    }
    expect((await api("admin", "DELETE", `/inventory/${k1}`)).status).toBeLessThan(300);

    await give("head_barista", [await std("head_barista"), await bundle("Drinks delete", { ingredients_drinks: ["view", "delete"] })]);
    const k2 = await ingredient("K Pepper", "kitchen");
    const refused = await api("head_barista", "DELETE", `/inventory/${k2}`);
    expect(refused.status).toBe(403);
    expect(refused.body.error).toContain("kitchen");
    expect((await api("head_barista", "DELETE", `/inventory/${d1}`)).status).toBeLessThan(300);
    const [w] = await ctx.db.insert(wasteLogsTable).values({ itemName: "D Milk", quantity: "1", unit: "L", reason: "spilt", department: "drink" } as any).returning();
    const [wk] = await ctx.db.insert(wasteLogsTable).values({ itemName: "K Rice", quantity: "1", unit: "kg", reason: "spilt", department: "kitchen" } as any).returning();
    expect((await api("head_barista", "DELETE", `/waste/${w.id}`)).status).toBeLessThan(300);
    expect((await api("head_barista", "DELETE", `/waste/${wk.id}`)).status).toBe(403);
    const [e] = await ctx.db.insert(equipmentItemsTable).values({ name: "Grinder", department: "drink" } as any).returning();
    expect((await api("head_barista", "DELETE", `/equipment/${e.id}`)).status).toBeLessThan(300);
    // nothing else came with it: still no approve, no direct change, no move
    const d2 = await ingredient("D Tea", "drink");
    expect((await api("head_barista", "POST", `/inventory/${d2}/adjust`, { quantity: 1, reason: "found" })).status).toBe(202);
    expect((await api("head_barista", "PATCH", `/inventory/${d2}`, { department: "kitchen" })).status).toBe(403);
    await give("head_barista", [await std("head_barista")]);
  });

  it("approve stock requests and counts: refused by default, the admin passes, a bundle with Approve on drinks stock approves drinks only", async () => {
    const d = await ingredient("D Beans", "drink"), k = await ingredient("K Flour", "kitchen");
    const ask = async (id: number) => (await api("supervisor", "POST", `/inventory/${id}/adjust`, { quantity: 2, reason: "delivery" })).body.request.id as number;
    const rd = await ask(d), rk = await ask(k), rd2 = await ask(d);
    expect((await api("supervisor", "POST", `/inventory/requests/${rd}/approve`, {})).status).toBe(403);
    expect((await api("head_barista", "POST", `/inventory/requests/${rd}/reject`, {})).status).toBe(403);
    expect((await api("admin", "POST", `/inventory/requests/${rd2}/approve`, {})).status).toBe(200);

    await give("supervisor", [await std("supervisor"), await bundle("Drinks approver", { stock_drinks: ["view", "approve"] })]);
    const a = await api("supervisor", "POST", `/inventory/requests/${rd}/approve`, {});
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    const no = await api("supervisor", "POST", `/inventory/requests/${rk}/approve`, {});
    expect(no.status).toBe(403);
    expect(no.body.error).toBe("Your role cannot approve kitchen stock requests and counts. Ask the admin.");

    // counts and their settings follow the same action
    const count = async (id: number) => (await api("staff", "POST", `/inventory/${id}/count`, { counted: 40 })).body;
    const cd = await count(d), ck = await count(k);
    const cid = (c: any) => c?.count?.id ?? c?.id;
    expect((await api("supervisor", "POST", `/inventory/counts/${cid(cd)}/approve`, {})).status).not.toBe(403);
    expect((await api("supervisor", "POST", `/inventory/counts/${cid(ck)}/approve`, {})).status).toBe(403);
    expect((await api("supervisor", "PATCH", `/inventory/${d}/count-settings`, { countWeekly: true })).status).toBe(200);
    expect((await api("supervisor", "PATCH", `/inventory/${k}/count-settings`, { countWeekly: true })).status).toBe(403);
    // and nothing else: no direct change, no delete
    expect((await api("supervisor", "POST", `/inventory/${d}/adjust`, { quantity: 1, reason: "x" })).status).toBe(202);
    expect((await api("supervisor", "DELETE", `/inventory/${d}`)).status).toBe(403);
    await give("supervisor", [await std("supervisor")]);
  });

  it("change stock directly: a request by default, the admin's applies; a bundle with the action applies it for that department only", async () => {
    const d = await ingredient("D Cocoa", "drink"), k = await ingredient("K Oil", "kitchen");
    expect((await api("supervisor", "POST", `/inventory/${d}/adjust`, { quantity: 5, reason: "found" })).status).toBe(202);
    expect((await api("supervisor", "PATCH", `/inventory/${d}`, { currentStock: 60 })).status).toBe(400);
    expect((await api("admin", "POST", `/inventory/${d}/adjust`, { quantity: 5, reason: "found" })).status).toBe(200);

    await give("supervisor", [await std("supervisor"), await bundle("Drinks direct", { stock_drinks: ["view", "stock_direct_adjust"] })]);
    const r = await api("supervisor", "POST", `/inventory/${d}/adjust`, { quantity: 5, reason: "found" });
    expect(r.status).toBe(200);
    expect(Number(r.body.currentStock)).toBe(60);
    expect((await api("supervisor", "POST", `/inventory/${k}/adjust`, { quantity: 5, reason: "found" })).status).toBe(202);
    await give("supervisor", [await std("supervisor")]);
  });

  it("move to the other department: the admin only; a bundle needs the action on both departments' ingredients", async () => {
    const d = await ingredient("Black tea", "kitchen");
    expect((await api("supervisor", "PATCH", `/inventory/${d}`, { department: "drink" })).status).toBe(403);
    await give("supervisor", [await std("supervisor"), await bundle("Move kitchen only", { ingredients_kitchen: ["view", "add", "change", "ingredients_move"] })]);
    expect((await api("supervisor", "PATCH", `/inventory/${d}`, { department: "drink" })).status).toBe(403);
    await give("supervisor", [await std("supervisor"), await bundle("Move both", { ingredients_kitchen: ["view", "add", "change", "ingredients_move"], ingredients_drinks: ["view", "add", "change", "ingredients_move"] })]);
    const r = await api("supervisor", "PATCH", `/inventory/${d}`, { department: "drink" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.department).toBe("drink");
    await give("supervisor", [await std("supervisor")]);
  });
});

describe("Menu", () => {
  it("retire and bring back: only the admin by default; a bundle with the action retires and nothing more", async () => {
    const dish = async (name: string) => (await ctx.db.insert(menuItemsTable).values({ name, price: "100" } as any).returning())[0].id as number;
    const a = await dish("Old latte"), b = await dish("New latte"), c = await dish("Old mocha");
    const body = { replacementId: b, reason: "new recipe" };
    for (const role of ["supervisor", "head_barista", "staff", "accountant"]) expect((await api(role, "POST", `/menu-items/${a}/retire`, body)).status, role).toBe(403);
    expect((await api("admin", "POST", `/menu-items/${a}/retire`, body)).status).toBe(200);
    expect((await api("supervisor", "POST", `/menu-items/${a}/restore`, {})).status).toBe(403);
    expect((await api("admin", "POST", `/menu-items/${a}/restore`, {})).status).toBe(200);

    await give("staff", [await std("staff"), await bundle("Menu retire", { menu: ["view", "menu_retire"] })]);
    expect((await api("staff", "POST", `/menu-items/${c}/retire`, body)).status).toBe(200);
    expect((await api("staff", "POST", `/menu-items/${c}/restore`, {})).status).toBe(200);
    expect((await api("staff", "POST", "/menu-items", { name: "x", price: 1 })).status).toBe(403);
    expect((await api("staff", "DELETE", `/menu-items/${c}`)).status).toBe(403);
    await give("staff", [await std("staff")]);
  });
});

describe("Orders and POS", () => {
  it("remove items (supervisor, head barista), the last item of a KOT and Cancel KOT (admin): each its own action", async () => {
    const [m1, m2] = await ctx.db.insert(menuItemsTable).values([{ name: "Espresso", price: "150" }, { name: "Scone", price: "200" }] as any).returning();
    let tno = 900;
    const bill = async () => {
      const [t] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: ++tno, token: `s3-${tno}`, isOccupied: true } as any).returning();
      const a = await api("staff", "POST", "/orders", { tableId: t.id, items: [{ menuItemId: m1.id, quantity: 2 }] });
      expect(a.status, JSON.stringify(a.body)).toBe(201);
      const b = await api("staff", "POST", "/orders", { tableId: t.id, items: [{ menuItemId: m2.id, quantity: 1 }] });
      const items = b.body.items as any[];
      return { id: a.body.id as number, espresso: items.find(i => i.menuItemId === m1.id).id as number, scone: items.find(i => i.menuItemId === m2.id).id as number };
    };
    const remove = (who: string, o: any, line: number, quantity = 1) => api(who, "POST", `/orders/${o.id}/items/${line}/remove`, { quantity, reason: "changed mind", wasMade: false });
    const o = await bill();
    expect((await remove("staff", o, o.espresso)).status).toBe(403);
    expect((await remove("supervisor", o, o.espresso)).status).toBe(200);
    expect((await remove("head_barista", o, o.scone)).status).toBe(403); // the last item of KOT 2
    expect((await api("supervisor", "POST", `/orders/${o.id}/kots/2/cancel`, {})).status).toBe(403);
    expect((await api("admin", "POST", `/orders/${o.id}/kots/2/cancel`, {})).status).toBe(200);
    const o2 = await bill();
    expect((await remove("admin", o2, o2.scone)).status).toBe(200);

    // staff with only Cancel a KOT: cancels a KOT, still cannot remove an item
    await give("staff", [await std("staff"), await bundle("KOT cancel", { pos: ["view", "pos_cancel_kot"] })]);
    const o3 = await bill();
    expect((await api("staff", "POST", `/orders/${o3.id}/kots/2/cancel`, {})).status).toBe(200);
    expect((await remove("staff", o3, o3.espresso)).status).toBe(403);
    await give("staff", [await std("staff")]);
    // the supervisor with the last item too
    await give("supervisor", [await std("supervisor"), await bundle("Last item", { pos: ["view", "pos_last_item"] })]);
    const o4 = await bill();
    expect((await remove("supervisor", o4, o4.scone)).status).toBe(200);
    expect((await api("supervisor", "POST", `/orders/${o4.id}/kots/1/cancel`, {})).status).toBe(403);
    await give("supervisor", [await std("supervisor")]);
  });
});

describe("Purchase bills", () => {
  it("approving a purchase-bill request: the old approvers by default, per department; a bundle with the action approves its department only", async () => {
    const sup = (await api("accountant", "POST", "/suppliers", { name: "S3 Traders", pan: "223456789", creditDays: 15 })).body.id;
    const k = await ingredient("K Lentils", "kitchen"), d = await ingredient("D Oat milk", "drink");
    let no = 0;
    const send = async (who: string, item: number) => {
      const r = await api(who, "POST", "/purchase-bills/requests", { supplierId: sup, pan: "223456789", billNumber: `S3-${++no}`, billDate: "2027-01-10", addsToStock: true, terms: "credit", creditDays: 15, lines: [{ inventoryItemId: item, quantity: 1, amount: 100 }] });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      return r.body.id as number;
    };
    const k1 = await send("head_chef", k), d1 = await send("head_barista", d), k2 = await send("head_chef", k), d2 = await send("head_barista", d);
    for (const role of ["staff", "head_chef", "head_barista"]) expect((await api(role, "POST", `/purchase-bills/requests/${k1}/approve`, {})).status, role).toBe(403);
    expect((await api("accountant", "POST", `/purchase-bills/requests/${k1}/approve`, {})).status).toBe(200);
    expect((await api("supervisor", "POST", `/purchase-bills/requests/${d1}/reject`, { reason: "wrong price" })).status).toBe(200);
    expect((await api("supervisor", "GET", "/purchase-bills")).status).toBe(403); // no Purchase bills page through it

    await give("staff", [await std("staff"), await bundle("Drinks bill approver", { stock_drinks: ["view", "purchase_approve"] })]);
    const list = await api("staff", "GET", "/purchase-bills/requests");
    expect(list.status).toBe(200);
    expect(list.body.map((r: any) => r.id)).toEqual([d2]);
    const no1 = await api("staff", "POST", `/purchase-bills/requests/${k2}/approve`, {});
    expect(no1.status).toBe(403);
    expect(no1.body.error).toBe("Your role cannot approve kitchen purchase-bill requests. Ask the admin.");
    expect((await api("staff", "POST", `/purchase-bills/requests/${d2}/approve`, {})).status).toBe(200);
    // nothing else: no stock-request Approve, no Purchase bills page
    const [rq] = await q(`INSERT INTO inventory_adjustment_requests (inventory_item_id, quantity, reason, requested_by) VALUES (${d}, 1, 'x', 't') RETURNING id`);
    expect((await api("staff", "POST", `/inventory/requests/${rq.id}/approve`, {})).status).toBe(403);
    expect((await api("staff", "GET", "/purchase-bills")).status).toBe(403);
    await give("staff", [await std("staff")]);
  });
});

describe("Accounting", () => {
  it("reverse a journal entry: its own action, held by Accounting's Edit roles; Edit without it cannot reverse", async () => {
    const rev = (who: string) => api(who, "POST", "/gl/journals/999999/reverse", { reason: "test" });
    expect((await rev("accountant")).status).not.toBe(403); // the accountant, as before (no such entry here)
    expect((await rev("supervisor")).status).toBe(403);
    await give("accountant", [await std("accountant"), await bundle("Books without reversal", { accounts: ["view", "add", "change"] })]);
    expect((await rev("accountant")).status).not.toBe(403); // the standard bundle still has it
    await give("accountant", [await bundle("Books only, no reversal", { accounts: ["view", "add", "change"] })]);
    const r = await rev("accountant");
    expect(r.status).toBe(403);
    expect(r.body.error).toContain("Reverse a journal entry");
    await give("supervisor", [await std("supervisor"), await bundle("Reversal only", { accounts: ["view", "gl_reverse"] })]);
    expect((await rev("supervisor")).status).not.toBe(403);
    expect((await api("supervisor", "POST", "/gl/journals", { entryDate: "2027-01-10", narration: "x", lines: [] })).status).toBe(403);
    await give("accountant", [await std("accountant")]);
    await give("supervisor", [await std("supervisor")]);
  });
});

describe("Payroll", () => {
  it("a page now: the accountant views and prepares; approving, employees and salaries are the admin's by default and grantable; voids stay the admin's", async () => {
    expect((await api("accountant", "GET", "/payroll/employees")).status).toBe(200);
    expect((await api("staff", "GET", "/payroll/employees")).status).toBe(403);
    expect((await api("supervisor", "GET", "/payroll/runs")).status).toBe(403);
    const approve = (who: string) => api(who, "POST", "/payroll/runs/999999/approve", {});
    const a = await approve("accountant");
    expect(a.status).toBe(403);
    expect(a.body.error).toContain("Approve the payroll");
    expect((await approve("admin")).status).not.toBe(403);
    const emp = await api("accountant", "POST", "/payroll/employees", { name: "x" });
    expect(emp.status).toBe(403);
    expect(emp.body.error).toContain("Employees and salaries");
    expect((await api("accountant", "POST", "/payroll/runs", { month: "2083-09" })).status).not.toBe(403); // prepares a draft, as before
    // a bundle with only "Approve the payroll" (and View): the supervisor approves, prepares nothing
    await give("supervisor", [await std("supervisor"), await bundle("Payroll approver", { payroll: ["view", "payroll_approve"] })]);
    expect((await approve("supervisor")).status).not.toBe(403);
    expect((await api("supervisor", "GET", "/payroll/register?month=2083-09")).status).not.toBe(403);
    expect((await api("supervisor", "POST", "/payroll/runs", { month: "2083-09" })).status).toBe(403);
    expect((await api("supervisor", "POST", "/payroll/payments/999999/void", { reason: "x" })).status).toBe(403); // locked
    await give("supervisor", [await std("supervisor")]);
    // the accountant on a custom bundle without Payroll has no Payroll
    await give("accountant", [await bundle("Books only (payroll test)", { accounts: ["view"] })]);
    expect((await api("accountant", "GET", "/payroll/employees")).status).toBe(403);
    await give("accountant", [await std("accountant")]);
  });
});

describe("School", () => {
  it("a discount at admission and a started batch's dates: the admin's by default, each grantable; corrections stay locked", async () => {
    const c = await api("head_barista", "POST", "/school/courses", { code: "AC-1", name: "Access course", fee: 10000, lengthDays: 10 });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    const b = await api("head_barista", "POST", "/school/batches", { courseId: c.body.id, name: "Started", startDate: "2027-01-04" });
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    const dates = (who: string) => api(who, "PATCH", `/school/batches/${b.body.id}`, { startDate: "2027-01-05", reason: "test" });
    const d = await dates("head_barista");
    expect(d.status).toBe(403);
    expect(d.body.error).toContain("Change a started batch's dates");
    await give("head_barista", [await std("head_barista"), await bundle("Batch dates", { school_setup: ["change", "school_batch_dates"] })]);
    expect((await dates("head_barista")).status).toBe(200);
    await give("head_barista", [await std("head_barista")]);
    const b2 = await api("head_barista", "POST", "/school/batches", { courseId: c.body.id, name: "Later", startDate: "2027-06-01" });
    const admit = (who: string, name: string) => api(who, "POST", "/school/enrolments", { batchId: b2.body.id, newStudent: { name }, discount: { percent: 10, reason: "merit" } });
    const s = await admit("supervisor", "Student A");
    expect(s.status).toBe(403);
    expect(s.body.error).toContain("Discount or scholarship at admission");
    await give("supervisor", [await std("supervisor"), await bundle("School discounts", { school: ["view", "add", "school_discount"] })]);
    expect((await admit("supervisor", "Student B")).status).toBe(201);
    await give("supervisor", [await std("supervisor")]);
    expect((await api("supervisor", "POST", "/school/enrolments/999999/adjust", { fee: 1, reason: "x" })).status).toBe(403); // a credit note: locked
  });
});

describe("School fee reports: Export", () => {
  it("the Excel and PDF of the fee reports follow Export (the accountant and the head barista, as the API allowed); View alone reads but does not download", async () => {
    const dl = (who: string) => api(who, "GET", "/reports/export/fees-due?format=xlsx");
    for (const who of ["admin", "accountant", "head_barista"]) expect((await dl(who)).status, who).not.toBe(403);
    expect((await dl("supervisor")).status).toBe(403);
    await give("supervisor", [await std("supervisor"), await bundle("Fee reports read", { school_reports: ["view"] })]);
    const no = await dl("supervisor");
    expect(no.status).toBe(403);
    expect(no.body.error).toContain("(Export)");
    await give("supervisor", [await std("supervisor"), await bundle("Fee reports export", { school_reports: ["view", "export"] })]);
    expect((await dl("supervisor")).status).not.toBe(403);
    await give("supervisor", [await std("supervisor")]);
  });
});

describe("Hotel", () => {
  it("each role list or admin-only rule is a Hotel action with the same holders; a bundle grants one alone", async () => {
    const { can } = await import("../lib/access");
    // defaults = the old lists: override (admin, supervisor), discounts and reversing (admin, supervisor, accountant), counter sales
    // (admin, reception), a commission by hand (admin, accountant); an extra bed, a direct rate, late charges, owed-by, the + VAT
    // marking and the sheet import: the admin only
    const holders = async (area: string, action: string) => (await Promise.all(ROLES.map(async r => [r, await can(r, area, action)] as const))).filter(x => x[1]).map(x => x[0]);
    expect(await holders("hotel_desk", "override")).toEqual(["admin", "supervisor"]);
    expect(await holders("hotel_money", "hotel_discount")).toEqual(["admin", "accountant", "supervisor"]);
    expect(await holders("hotel_money", "counter_sale")).toEqual(["admin", "reception"]);
    expect(await holders("hotel_platform", "commission_manual")).toEqual(["admin", "accountant"]);
    for (const [area, x] of [["hotel_desk", "extra_bed"], ["hotel_desk", "rate_override"], ["hotel_money", "late_charge"], ["hotel_money", "owed_by"], ["hotel_setup", "charge_vat_mark"], ["hotel_setup", "sheet_import"]])
      expect(await holders(area, x), x).toEqual(["admin"]);
    // the routes
    const cs = (who: string) => api(who, "POST", "/hotel/counter-sales", {});
    expect((await cs("accountant")).status).toBe(403);
    expect((await cs("reception")).status).not.toBe(403);
    const cm = (who: string) => api(who, "POST", "/hotel/commissions", {});
    expect((await cm("supervisor")).status).toBe(403);
    expect((await cm("accountant")).status).not.toBe(403);
    const owed = await api("supervisor", "POST", "/hotel/reservations/999999/owed-by", {});
    expect(owed.status).toBe(403);
    expect(owed.body.error).toContain("Record who owes the balance");
    const rev = await api("reception", "POST", "/hotel/folio-lines/999999/reverse", { reason: "x" });
    expect(rev.status).toBe(403);
    expect(rev.body.error).toContain("Discounts and reversing a folio line");
    expect((await api("supervisor", "POST", "/hotel/folio-lines/999999/reverse", { reason: "x" })).status).not.toBe(403);
    expect((await api("supervisor", "GET", "/hotel/import")).status).toBe(403);
    expect((await api("admin", "GET", "/hotel/import")).status).toBe(200);
    // a bundle with one action: the supervisor imports the sheet and marks + VAT, and records who owes, nothing else new
    await give("supervisor", [await std("supervisor"), await bundle("Hotel setup tools", { hotel_setup: ["change", "sheet_import", "charge_vat_mark"], hotel_money: ["view", "owed_by"] })]);
    expect((await api("supervisor", "GET", "/hotel/import")).status).toBe(200);
    expect((await api("supervisor", "GET", "/hotel/charge-items-plus-vat")).status).toBe(200);
    expect((await api("supervisor", "POST", "/hotel/reservations/999999/owed-by", {})).status).not.toBe(403);
    expect((await cm("supervisor")).status).toBe(403);
    await give("supervisor", [await std("supervisor")]);
    expect((await api("supervisor", "POST", "/hotel/payments/999999/void", { reason: "x" })).status).toBe(403); // locked
  });
});

describe("Hotel: the rules left from round 2", () => {
  it("who collects after check-out, removing a rate for good and out of order: the admin's by default, each grantable", async () => {
    const { can } = await import("../lib/access");
    const { statusChange } = await import("../lib/hotel");
    for (const [area, x] of [["hotel_desk", "collect_after_checkout"], ["hotel_setup", "setup_remove"], ["hotel_setup", "room_out_of_order"]])
      for (const r of ROLES) expect(await can(r, area, x), `${r} ${x}`).toBe(r === "admin");
    expect(statusChange("ready", "out_of_order", { clean: true, outOfOrder: false }, "leak")).toMatch(/Only the admin/);
    expect(statusChange("ready", "out_of_order", { clean: true, outOfOrder: true }, "leak")).toBeNull();
    const rm = (who: string) => api(who, "DELETE", "/hotel/rates/999999?remove=1", { reason: "typo" });
    expect((await rm("admin")).status).toBe(404);
    await give("supervisor", [await std("supervisor"), await bundle("Hotel setup", { hotel_setup: ["change", "delete"] })]);
    const no = await rm("supervisor");
    expect(no.status).toBe(403);
    expect(no.body.error).toContain("Remove a rate or mapping for good");
    await give("supervisor", [await std("supervisor"), await bundle("Hotel setup and remove", { hotel_setup: ["change", "delete", "setup_remove"] })]);
    expect((await rm("supervisor")).status).toBe(404);
    await give("supervisor", [await std("supervisor")]);
  });
});

describe("Costs and profit, the customer list for Sulimha", () => {
  it("daily profit, recalculating costs, a menu item's costing and the cost per unit: the admin's by default, each grantable", async () => {
    const k = await ingredient("K Saffron rice", "kitchen");
    const [m] = await q(`SELECT id FROM menu_items LIMIT 1`);
    const cpu = async () => (await q(`SELECT cost_per_unit FROM inventory_items WHERE id = ${k}`))[0].cost_per_unit;
    expect((await api("supervisor", "GET", "/profit/daily?from=2027-01-11T00:00:00Z&to=2027-01-12T00:00:00Z")).status).toBe(403);
    expect((await api("supervisor", "POST", "/profit/recalculate")).status).toBe(403);
    expect((await api("accountant", "GET", "/profit/daily?from=2027-01-11T00:00:00Z&to=2027-01-12T00:00:00Z")).status).toBe(403); // See costs alone does not open it
    expect((await api("admin", "GET", "/profit/daily?from=2027-01-11T00:00:00Z&to=2027-01-12T00:00:00Z")).status).toBe(200);
    if (m) expect((await api("supervisor", "GET", `/menu-items/${m.id}/costing`)).status).toBe(403);
    expect((await api("supervisor", "PATCH", `/inventory/${k}`, { unit: "kg", costPerUnit: 7 })).status).toBe(200);
    expect(await cpu()).toBeNull(); // ignored without the action, as before
    await give("supervisor", [await std("supervisor"), await bundle("Costs tools", { order_log: ["view", "profit_daily", "profit_recalc"], menu: ["view", "see_costs"], ingredients_kitchen: ["change", "cost_set"] })]);
    expect((await api("supervisor", "GET", "/profit/daily?from=2027-01-11T00:00:00Z&to=2027-01-12T00:00:00Z")).status).toBe(200);
    expect((await api("supervisor", "POST", "/profit/recalculate")).status).not.toBe(403);
    if (m) expect((await api("supervisor", "GET", `/menu-items/${m.id}/costing`)).status).not.toBe(403);
    await api("supervisor", "PATCH", `/inventory/${k}`, { unit: "kg", costPerUnit: 7 });
    expect(Number(await cpu())).toBe(7);
    await give("supervisor", [await std("supervisor")]);
  });

  it("the full customer list (scope=all) follows Hotel settings Change (the admin's by default)", async () => {
    await q(`INSERT INTO loyalty_customers (name, kind) VALUES ('S3 Guest only', 'hotel_guest')`);
    const all = async (who: string) => ((await api(who, "GET", "/loyalty/customers?scope=all")).body as any[]).some(c => c.name === "S3 Guest only");
    expect(await all("admin")).toBe(true);
    expect(await all("supervisor")).toBe(false);
    await give("supervisor", [await std("supervisor"), await bundle("Hotel settings", { hotel_setup: ["change"] })]);
    expect(await all("supervisor")).toBe(true);
    await give("supervisor", [await std("supervisor")]);
  });
});

describe("Events and Loyalty", () => {
  it("points by hand, reward levels, events rewards and rules: the admin's by default, each grantable; voiding a claim stays locked", async () => {
    const pts = (who: string) => api(who, "POST", "/loyalty/customers/999999/points", { points: 1, reason: "x" });
    const lr = (who: string) => api(who, "POST", "/loyalty/rewards", {});
    const ev = (who: string) => api(who, "PUT", "/events/rules", { rules: "x" });
    for (const f of [pts, lr, ev]) { expect((await f("supervisor")).status).toBe(403); expect((await f("admin")).status).not.toBe(403); }
    expect((await ev("supervisor")).body.error).toContain("Rewards and rules");
    await give("supervisor", [await std("supervisor"), await bundle("Loyalty and events setup", { loyalty: ["view", "loyalty_points", "loyalty_rewards"], events: ["view", "events_setup"] })]);
    for (const f of [pts, lr, ev]) expect((await f("supervisor")).status).not.toBe(403);
    expect((await api("supervisor", "POST", "/events/claims/999999/void", { reason: "x" })).status).toBe(403);
    await give("supervisor", [await std("supervisor")]);
  });
});

describe("Receivables", () => {
  it("TDS a customer withheld: the accountant's by default, grantable; credit terms follow the credit-terms page; credit notes stay locked", async () => {
    const [c] = await q(`INSERT INTO loyalty_customers (name) VALUES ('S3 TDS customer') RETURNING id`);
    const rv = (who: string) => api(who, "POST", "/receipts", { customerId: c.id, amount: 100, mode: "bank", bankAccount: "nabil", tdsAmount: 2, date: "2027-01-12" });
    const no = await rv("supervisor");
    expect(no.status).toBe(403);
    expect(no.body.error).toContain("Record TDS a customer withheld");
    expect((await rv("accountant")).status).not.toBe(403);
    await give("supervisor", [await std("supervisor"), await bundle("Receipts with TDS", { receivables: ["view", "add", "receipt_tds"] })]);
    expect((await rv("supervisor")).status).not.toBe(403);
    expect((await api("supervisor", "PATCH", `/receivables/customers/${c.id}/terms`, { creditDays: 10 })).status).toBe(403);
    expect((await api("supervisor", "POST", "/credit-notes", {})).status).toBe(403);
    await give("supervisor", [await std("supervisor")]);
  });
});

describe("Owner page", () => {
  it("money and school sections follow the page's actions: the same holders as before; a bundle adds one; the backup stays the admin's", async () => {
    const sum = async (who: string) => { const r = await api(who, "GET", "/owner/summary"); expect(r.status).toBe(200); return r.body; };
    const a = await sum("accountant"), s = await sum("supervisor"), hb = await sum("head_barista"), ad = await sum("admin");
    expect("banks" in a && "school" in a).toBe(true);
    expect("banks" in s || "school" in s).toBe(false);
    expect("school" in hb && !("banks" in hb)).toBe(true);
    expect("banks" in ad && "backup" in ad).toBe(true);
    await give("supervisor", [await std("supervisor"), await bundle("Owner money", { owner: ["view", "owner_money"] })]);
    const s2 = await sum("supervisor");
    expect("banks" in s2 && !("school" in s2) && !("backup" in s2)).toBe(true);
    await give("supervisor", [await std("supervisor")]);
    await give("accountant", [await bundle("Owner page only", { owner: ["view"] })]);
    const a2 = await sum("accountant");
    expect("banks" in a2 || "school" in a2).toBe(false);
    await give("accountant", [await std("accountant")]);
  });
});

describe("Staff", () => {
  it("everyone's records follow View on the members list; comments for others and shift schedules are the admin's by default, each grantable", async () => {
    const [st] = await q(`SELECT id FROM users WHERE username = 's3_staff'`);
    const [sv] = await q(`SELECT id FROM users WHERE username = 's3_supervisor'`);
    const shifts = (who: string) => api(who, "PUT", `/staff/shifts/${st.id}`, { shifts: [] });
    expect((await shifts("supervisor")).status).toBe(403);
    expect((await shifts("admin")).status).not.toBe(403);
    // the supervisor writes a comment with a target: it lands on the supervisor's own record, as before
    const c1 = await api("supervisor", "POST", "/staff/comments", { date: "2027-01-10", comment: "x", targetUserId: st.id });
    expect(c1.body.userId).toBe(sv.id);
    // the staff member sees only their own comments; the supervisor sees the staff member's
    expect(((await api("staff", "GET", `/staff/comments?userId=${sv.id}`)).body as any[]).every(c => c.userId === st.id)).toBe(true);
    await give("supervisor", [await std("supervisor"), await bundle("Staff admin", { shifts: ["view", "staff_others", "staff_shifts"] })]);
    expect((await shifts("supervisor")).status).not.toBe(403);
    const c2 = await api("supervisor", "POST", "/staff/comments", { date: "2027-01-11", comment: "y", targetUserId: st.id });
    expect(c2.body.userId).toBe(st.id);
    await give("supervisor", [await std("supervisor")]);
  });
});

describe("Customer phone numbers", () => {
  it("the customer search shows phones to the same roles as before (not staff); a bundle with the page shows them, a custom bundle without it hides them", async () => {
    await q(`INSERT INTO loyalty_customers (name, phone) VALUES ('S3 Phone person', '9800000001')`);
    const phone = async (who: string) => { const r = await api(who, "GET", "/accounts/customers?search=S3%20Phone"); expect(r.status).toBe(200); return r.body[0]?.phone; };
    for (const who of ["admin", "accountant", "supervisor", "head_barista"]) expect(await phone(who), who).toBe("9800000001");
    expect(await phone("staff")).toBeUndefined();
    expect((await api("head_chef", "GET", "/accounts/customers?search=x")).status).toBe(403); // who may search stays fixed
    await give("staff", [await std("staff"), await bundle("Phones", { customer_phones: ["view"] })]);
    expect(await phone("staff")).toBe("9800000001");
    await give("staff", [await std("staff")]);
    await give("supervisor", [await bundle("POS only", { pos: ["view", "add", "change"] })]);
    expect(await phone("supervisor")).toBeUndefined();
    await give("supervisor", [await std("supervisor")]);
  });
});

describe("Expenses and costing: See costs", () => {
  it("cost figures follow See costs on the page (the accountant by default); a bundle with it shows them, without it they are stripped", async () => {
    const id = (await ctx.db.insert(inventoryItemsTable).values({ name: "D Saffron", unit: "g", department: "drink", currentStock: "5", costPerUnit: "40" }).returning())[0].id;
    const cost = async (who: string) => ((await api(who, "GET", "/inventory")).body as any[]).find(i => i.id === id)?.costPerUnit;
    expect(await cost("accountant")).not.toBeUndefined();
    expect(await cost("admin")).not.toBeUndefined();
    expect(await cost("staff")).toBeUndefined();
    expect(await cost("supervisor")).toBeUndefined();
    await give("staff", [await std("staff"), await bundle("Drinks costs", { stock_drinks: ["view", "see_costs"] })]);
    expect(await cost("staff")).not.toBeUndefined();
    const sum = await api("staff", "GET", "/inventory/count-status");
    expect(sum.status).toBe(200);
    await give("staff", [await std("staff")]);
    expect(await cost("staff")).toBeUndefined();
    // the accountant on a custom bundle without it loses the figures
    await give("accountant", [await bundle("Stock without costs", { stock_kitchen: ["view"], stock_drinks: ["view"] })]);
    expect(await cost("accountant")).toBeUndefined();
    await give("accountant", [await std("accountant")]);
  });

  it("the Costing routes: See costs reads, Set up costing changes (the accountant by default)", async () => {
    expect((await api("accountant", "GET", "/costing/config")).status).toBe(200);
    expect((await api("supervisor", "GET", "/costing/config")).status).toBe(403);
    expect((await api("accountant", "GET", "/profit/net-daily")).status).not.toBe(403);
    await give("supervisor", [await std("supervisor"), await bundle("Costs read", { expenses: ["view", "see_costs"] })]);
    expect((await api("supervisor", "GET", "/costing/config")).status).toBe(200);
    const no = await api("supervisor", "POST", "/costing/resources", { name: "Gas", unit: "kg" });
    expect(no.status).toBe(403);
    expect(no.body.error).toContain("Set up costing");
    expect((await api("supervisor", "POST", "/expenses", {})).status).toBe(403); // no Expenses Add with it
    await give("supervisor", [await std("supervisor"), await bundle("Costs set-up", { expenses: ["view", "costing_setup"] })]);
    expect((await api("supervisor", "POST", "/costing/resources", { name: "Gas", unit: "kg" })).status).not.toBe(403);
    await give("supervisor", [await std("supervisor")]);
  });
});

describe("the locked list and roles with no view", () => {
  it("every action on every page ticked still opens nothing on the locked list", async () => {
    const { AREAS, actionsOf } = await import("../lib/access");
    const all = Object.fromEntries(AREAS.map(a => [a.key, actionsOf(a)]));
    await give("supervisor", [await bundle("Everything", all)]);
    for (const [m, p] of [["GET", "/auth/users"], ["GET", "/auth/access"], ["POST", "/auth/bundles"], ["POST", "/backups/request"], ["GET", "/data-export/sets"], ["GET", "/system/server-stats"],
      ["GET", "/activity/people"], ["GET", "/activity/pages"], ["GET", "/activity/lines"], ["GET", "/activity/lines/a1"], ["GET", "/activity/download"]] as const) {
      const r = await api("supervisor", m, p, m === "POST" ? {} : undefined);
      expect(r.status, `${m} ${p}`).toBe(403);
    }
    await give("supervisor", [await std("supervisor")]);
  });

  it("a role with no view of stock gets 403 on every converted route, never a 500", async () => {
    const d = await ingredient("D Honey", "drink");
    const [rq] = await q(`INSERT INTO inventory_adjustment_requests (inventory_item_id, quantity, reason, requested_by) VALUES (${d}, 1, 'x', 't') RETURNING id`);
    await give("staff", [await bundle("Menu only", { menu: ["view"] })]);
    for (const [m, p] of [["DELETE", `/inventory/${d}`], ["POST", `/inventory/requests/${rq.id}/approve`], ["POST", `/inventory/requests/${rq.id}/reject`],
      ["PATCH", `/inventory/${d}/count-settings`], ["POST", `/inventory/${d}/adjust`], ["PATCH", `/inventory/${d}`]] as const) {
      const r = await api("staff", m, p, m === "DELETE" ? undefined : { quantity: 1, reason: "x", countWeekly: true, department: "kitchen" });
      expect(r.status, `${m} ${p}`).toBe(403);
    }
    await give("staff", [await std("staff")]);
  });
});

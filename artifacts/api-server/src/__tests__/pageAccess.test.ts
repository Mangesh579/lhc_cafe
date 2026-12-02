// Page access (owner, 2026-12-02): the admin's grid in Users > Page access. A page hidden from a role is refused by the API
// (and missing from /auth/me, which builds the menu) on the user's next request; the admin row and the fixed rules cannot
// be changed; only the admin reads or changes the grid; every change is in audit_log. PGlite + migrations + the real routes.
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

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-12T06:00:00Z"));
  ctx = await freshDb();
  for (const f of MIGS) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const role of ["admin", "accountant", "supervisor", "staff", "housekeeping"]) {
    const [u] = await ctx.db.insert(usersTable).values({ username: `pa_${role}`, passwordHash: "x", role }).returning();
    tokens[role] = signToken({ id: u.id, username: u.username, role, tokenVersion: 0 });
  }
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("a page hidden from a role", () => {
  it("is refused by the API and gone from /auth/me on the very next request; reset brings it back", async () => {
    expect((await api("supervisor", "GET", "/receivables/customers")).status).toBe(200);
    expect((await api("supervisor", "GET", "/auth/me")).body.access.receivables).toEqual({ view: true, edit: true });
    const ch = await api("admin", "PATCH", "/auth/access", { changes: [{ role: "supervisor", area: "receivables", view: false, edit: false }] });
    expect(ch.status, JSON.stringify(ch.body)).toBe(200);
    const r = await api("supervisor", "GET", "/receivables/customers");
    expect(r.status).toBe(403);
    expect(r.body.error).toMatch(/supervisor.*Receivables and receipts.*Ask the admin/);
    expect((await api("supervisor", "POST", "/receipts", {})).status).toBe(403);
    expect((await api("supervisor", "GET", "/auth/me")).body.access.receivables).toEqual({ view: false, edit: false });
    // the accountant is not affected
    expect((await api("accountant", "GET", "/receivables/customers")).status).toBe(200);
    expect((await api("admin", "PATCH", "/auth/access", { changes: [{ role: "supervisor", area: "receivables", reset: true }] })).status).toBe(200);
    expect((await api("supervisor", "GET", "/receivables/customers")).status).toBe(200);
    expect(await q("SELECT * FROM role_area_access")).toEqual([]);
  });

  it("a page given to a role opens for it (staff get Expenses); view only refuses changes", async () => {
    expect((await api("staff", "GET", "/expenses")).status).toBe(403);
    await api("admin", "PATCH", "/auth/access", { changes: [{ role: "staff", area: "expenses", view: true, edit: false }] });
    expect((await api("staff", "GET", "/expenses")).status).toBe(200);
    expect((await api("staff", "POST", "/expenses", {})).status).toBe(403);
    await api("admin", "PATCH", "/auth/access", { changes: [{ role: "staff", area: "expenses", reset: true }] });
    expect((await api("staff", "GET", "/expenses")).status).toBe(403);
  });
});

describe("the rules of the grid", () => {
  it("only the admin reads or changes it", async () => {
    expect((await api("accountant", "GET", "/auth/access")).status).toBe(403);
    expect((await api("supervisor", "PATCH", "/auth/access", { changes: [{ role: "staff", area: "expenses", view: true }] })).status).toBe(403);
    const g = await api("admin", "GET", "/auth/access");
    expect(g.status).toBe(200);
    expect(g.body.roles.admin).toBeUndefined();
    expect(g.body.roles.supervisor.pos).toMatchObject({ view: true, edit: true, changed: false });
    expect(g.body.fixed.join(" ")).toMatch(/Salaries/);
  });
  it("the admin row and the fixed rules cannot be changed", async () => {
    expect((await api("admin", "PATCH", "/auth/access", { changes: [{ role: "admin", area: "pos", view: false }] })).status).toBe(400);
    const pay = await api("admin", "PATCH", "/auth/access", { changes: [{ role: "staff", area: "payroll", view: true }] });
    expect(pay.status).toBe(400);
    expect(pay.body.error).toMatch(/fixed rules are not in the grid/);
    await expect(ctx.client.exec("INSERT INTO role_area_access (role, area, can_view, can_edit, updated_by) VALUES ('admin', 'pos', false, false, 'x')")).rejects.toThrow();
    // payroll stays the admin's and the accountant's, whatever the grid says about other areas
    await api("admin", "PATCH", "/auth/access", { changes: [{ role: "supervisor", area: "accounts", view: true, edit: true }] });
    expect((await api("supervisor", "GET", "/payroll/employees")).status).toBe(403);
    expect((await api("supervisor", "POST", "/gl/months/2083/9/reopen", {})).status).toBe(403); // month reopen is fixed
    await api("admin", "PATCH", "/auth/access", { changes: [{ role: "supervisor", area: "accounts", reset: true }] });
  });
  it("edit includes view; a view-only area cannot be given edit", async () => {
    const r = await api("admin", "PATCH", "/auth/access", { changes: [{ role: "staff", area: "settlements", view: false, edit: true }, { role: "staff", area: "reports", view: true, edit: true }] });
    expect(r.status).toBe(200);
    expect(await q("SELECT role, area, can_view, can_edit FROM role_area_access ORDER BY area")).toEqual([
      { role: "staff", area: "reports", can_view: true, can_edit: false }, { role: "staff", area: "settlements", can_view: true, can_edit: true }]);
    await expect(ctx.client.exec("UPDATE role_area_access SET can_view = false WHERE area = 'settlements'")).rejects.toThrow();
    await api("admin", "PATCH", "/auth/access", { changes: [{ role: "staff", area: "settlements", reset: true }, { role: "staff", area: "reports", reset: true }] });
  });
  it("every change is a line in audit_log", async () => {
    const lines = (await q("SELECT username, action, detail FROM audit_log WHERE action = 'page access changed' ORDER BY id")).map(r => r.detail);
    expect(lines[0]).toBe("supervisor: Receivables and receipts edit -> none");
    expect(lines).toContain("staff: Expenses none -> view");
  });
  it("housekeeping stays on its screen even if the grid gives it more", async () => {
    await api("admin", "PATCH", "/auth/access", { changes: [{ role: "housekeeping", area: "dashboard", view: true }] });
    expect((await api("housekeeping", "GET", "/dashboard/stats")).status).toBe(403);
    expect((await api("housekeeping", "GET", "/hotel/housekeeping")).status).toBe(200);
  });
});

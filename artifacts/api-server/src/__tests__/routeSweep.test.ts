// Whole-system sweep (audit, 2026-11-29): a prod-like copy (PGlite + every migration + seeded data), every GET route
// called as the admin and as each other role. No route may answer 5xx; the report lists what each role can read.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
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
const ROLES = ["admin", "accountant", "supervisor", "staff", "head_chef", "head_barista", "reception"];

// Every route in the Express tree (Express 5 hides mount paths; the one prefixed mount is /public)
function routesOf(router: any, prefix: string, publicRouter: any, out: { method: string; path: string }[] = []) {
  for (const layer of router.stack ?? []) {
    if (layer.route) for (const m of Object.keys(layer.route.methods)) out.push({ method: m.toUpperCase(), path: prefix + layer.route.path });
    else if (layer.handle?.stack) routesOf(layer.handle, layer.handle === publicRouter ? `${prefix}/public` : prefix, publicRouter, out);
  }
  return out;
}
const PARAMS: Record<string, string> = { y: "2083", m: "9", kot: "1", id: "1", day: "2027-01-10", date: "2027-01-10", code: "1200", type: "order", year: "2083", month: "9", report: "trial-balance", userId: "1", customerId: "1", token: "x", machine: "qr", runId: "1", enrolmentId: "1" };
let spareUser = 0; // the write sweep edits and removes this login, never the sweep's own admin
const fill = (p: string) => p.startsWith("/auth/users/:id") ? p.replace(":id", String(spareUser)) : p.replace(/:(\w+)/g, (_, k) => PARAMS[k] ?? "1");
const QUERY = "?month=2083-09&from=2026-12-16&to=2027-01-10&at=2027-01-10&date=2027-01-10&day=2027-01-10&format=xlsx&batchId=1&customerId=1";

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-12T06:00:00Z"));
  ctx = await freshDb();
  for (const f of MIGS) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const role of ROLES) {
    const [u] = await ctx.db.insert(usersTable).values({ username: `audit_${role}`, passwordHash: "x", role }).returning();
    tokens[role] = signToken({ id: u.id, username: u.username, role, tokenVersion: 0 });
  }
  [{ id: spareUser }] = await ctx.db.insert(usersTable).values({ username: "audit_spare", passwordHash: "x", role: "staff" }).returning();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  // a little of everything, through the real routes
  const api = (method: string, path: string, body?: unknown) => fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens.admin}` }, body: body ? JSON.stringify(body) : undefined });
  await api("POST", "/gl/opening/lines", { accountCode: "1200", debit: 50000, memo: "Nabil" });
  await api("POST", "/gl/opening/confirm");
  const c: any = await (await api("POST", "/school/courses", { code: "BB-1", name: "Barista Basic", fee: 30000, lengthDays: 20 })).json();
  const b: any = await (await api("POST", "/school/batches", { courseId: c.id, name: "Magh", startDate: "2027-01-04" })).json();
  await api("POST", "/school/enrolments", { batchId: b.id, newStudent: { name: "Ram" } });
  const e: any = await (await api("POST", "/payroll/employees", { name: "Hari", joinDate: "2026-01-01", department: "kitchen" })).json();
  await api("POST", `/payroll/employees/${e.id}/structures`, { effectiveFrom: "2026-01-01", basic: 20000 });
  await api("POST", "/payroll/runs", { month: "2083-09" });
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("every GET route", () => {
  it("never answers 5xx for any role; the readable routes per role are recorded", async () => {
    const { default: router } = await import("../routes/index");
    const { default: publicRouter } = await import("../routes/public");
    const gets = routesOf(router, "", publicRouter).filter(r => r.method === "GET");
    expect(gets.length).toBeGreaterThan(150);
    const errors: string[] = [], readable: Record<string, string[]> = {};
    for (const role of ROLES) {
      readable[role] = [];
      for (const r of gets) {
        vi.setSystemTime(new Date(Date.now() + 2100)); // stay inside the rate limits
        const path = fill(r.path) + (r.path.includes("?") ? "" : QUERY);
        const res = await fetch(base + path, { headers: { Authorization: `Bearer ${tokens[role]}` } });
        if (res.status >= 500) errors.push(`${role} GET ${r.path} -> ${res.status} ${(await res.text()).slice(0, 160)}`);
        else if (res.status < 300) readable[role].push(r.path);
      }
    }
    if (process.env.ROUTE_SWEEP_REPORT) writeFileSync(fileURLToPath(new URL("../../route-sweep.json", import.meta.url)), JSON.stringify({ errors, readable }, null, 1)); // what each role can read
    expect(errors).toEqual([]);
  }, 600000);
});

describe("every write route, given nothing or junk", () => {
  it("answers 4xx, never 5xx (as the admin, on this throwaway copy)", async () => {
    const { default: router } = await import("../routes/index");
    const { default: publicRouter } = await import("../routes/public");
    const writes = routesOf(router, "", publicRouter).filter(r => r.method !== "GET" && !r.path.includes("logout") && r.path !== "/auth/change-password");
    const junk = { id: "x", amount: "abc", date: "not-a-day", items: "x", allocations: 5, lines: {}, month: "9999-99", reason: 12, name: ["a"], quantity: -1, tableId: "x", menuItemId: "x", customerId: -1 };
    const errors: string[] = [];
    for (const r of writes) for (const body of [{}, junk]) {
      vi.setSystemTime(new Date(Date.now() + 2100));
      const res = await fetch(base + fill(r.path), { method: r.method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens.admin}` }, body: JSON.stringify(body) });
      if (res.status >= 500) errors.push(`${r.method} ${r.path} ${body === junk ? "(junk)" : "(empty)"} -> ${res.status} ${(await res.text()).slice(0, 140)}`);
    }
    if (process.env.ROUTE_SWEEP_REPORT) writeFileSync(fileURLToPath(new URL("../../route-sweep-writes.json", import.meta.url)), JSON.stringify(errors, null, 1));
    expect(errors).toEqual([]);
  }, 600000);
});

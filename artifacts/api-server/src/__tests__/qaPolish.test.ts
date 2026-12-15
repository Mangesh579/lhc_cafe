// QA polish (2026-12-15, the decisions on docs/qa/2026-12-3.md): A finding 13, B finding 15, C finding 16.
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

let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
let sign: () => void = () => {};
const setNow = (day: string, hh = "06:00") => { vi.setSystemTime(new Date(`${day}T${hh}:00Z`)); sign(); };
async function api(method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens.admin}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
const ids: Record<string, number> = {};

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  ctx = await freshDb();
  const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
  for (const f of readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f)).sort()) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  const [u] = await ctx.db.insert(usersTable).values({ username: "admin", passwordHash: "x", role: "admin" }).returning();
  sign = () => { tokens.admin = signToken({ id: u.id, username: "admin", role: "admin", tokenVersion: 0 }); };
  setNow("2026-12-15", "02:00");
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  expect((await api("POST", "/gl/opening/lines", { accountCode: "1600", debit: 5000, credit: 0 })).status).toBe(201);
  expect((await api("POST", "/gl/opening/confirm")).status).toBe(200);
  const e = await api("POST", "/payroll/employees", { name: "Ram Bahadur Karki", joinDate: "2025-04-14", department: "kitchen" });
  ids.ram = e.body.id;
  const st = await api("POST", `/payroll/employees/${ids.ram}/structures`, { basic: 2500, effectiveFrom: "2026-12-16" }); // typo: 25,000 meant
  expect(st.status).toBe(201); ids.st = st.body.id;
}, 300000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("QA polish", () => {
  it("A: the admin corrects a salary row no approved payroll used, with a reason; drafts follow; then it is fixed", async () => {
    setNow("2027-01-14");
    expect((await api("POST", "/payroll/runs", { month: "2083-09" })).status).toBe(201);
    expect((await api("PATCH", `/payroll/structures/${ids.st}`, { basic: 25000 })).status).toBe(400); // no reason
    const ok = await api("PATCH", `/payroll/structures/${ids.st}`, { basic: 25000, allowances: [{ name: "Dearness", amount: 3000 }], reason: "Typed 2,500 for 25,000" });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const slip = (await api("GET", "/payroll/register?month=2083-09")).body.list[0];
    expect([slip.earnedBasic, slip.allowances]).toEqual([25000, 3000]); // the draft was refreshed
    const log = (await ctx.client.query<any>("SELECT detail FROM audit_log WHERE action = 'salary_corrected'")).rows;
    expect(log[0].detail).toMatch(/basic 2500 -> 25000.*reason: Typed 2,500 for 25,000/);
    const rules = (await api("GET", "/payroll/rules")).body;
    for (const r of rules.rules) await api("POST", `/payroll/rules/${r.code}/confirm`);
    for (const s of rules.slabs) await api("POST", `/payroll/slabs/${s.id}/confirm`);
    await api("POST", `/payroll/runs/${slip.runId ?? (await api("GET", "/payroll/runs")).body[0].id}/refresh`);
    const runId = (await api("GET", "/payroll/runs")).body[0].id;
    const ap = await api("POST", `/payroll/runs/${runId}/approve`);
    expect(ap.status, JSON.stringify(ap.body)).toBe(200);
    const late = await api("PATCH", `/payroll/structures/${ids.st}`, { basic: 26000, reason: "x" });
    expect(late.status).toBe(400);
    expect(late.body.error).toMatch(/approved payroll of 2083-09 used this salary/);
  });

  it("B: course fees are not on the café credit limit; café credit still is", async () => {
    const c = await api("POST", "/school/courses", { code: "BB-1", name: "Basic Barista", fee: 25000, lengthDays: 15 });
    const b = await api("POST", "/school/batches", { courseId: c.body.id, name: "Magh", startDate: "2027-01-25" });
    const en = await api("POST", "/school/enrolments", { batchId: b.body.id, newStudent: { name: "Sita Maharjan", phone: "9841000000" } });
    expect(en.status, JSON.stringify(en.body)).toBe(201);
    ids.cn = en.body.id;
    const row = (await api("GET", "/receivables/customers")).body.customers.find((x: any) => x.customerId === en.body.customerId);
    expect(row.balance).toBe(25000);
    expect(row.cafeOutstanding).toBe(0); // the screen and the till check the limit against this
    const sum = (await api("GET", `/receivables/customers/${en.body.customerId}/summary`)).body;
    expect([sum.balance, sum.cafeOutstanding]).toEqual([25000, 0]);
  });

  it("C: voiding a fee credit note in a closed period says to ask the admin, not to use today's date", async () => {
    expect((await api("POST", `/school/enrolments/${ids.cn}/cancel`, { reason: "Changed plans" })).status).toBe(200);
    const note = (await api("GET", "/school/credit-notes")).body[0];
    await ctx.client.exec(`INSERT INTO period_closes (book, bs_year, bs_month, from_day, to_day, status, closed_by) VALUES ('lhc', 2083, 9, '2026-12-16', '2027-01-14', 'closed', 'test')`);
    await ctx.client.exec(`UPDATE fee_credit_notes SET note_date = '2027-01-10' WHERE id = ${note.id}`);
    const v = await api("POST", `/school/credit-notes/${note.id}/void`, { reason: "x" });
    expect(v.status).toBe(400);
    expect(v.body.error).toMatch(/Ask the admin to reopen the month\./);
    expect(v.body.error).not.toMatch(/today's date/);
  });
});

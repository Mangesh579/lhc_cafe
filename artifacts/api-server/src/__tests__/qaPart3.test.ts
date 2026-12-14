// QA Part 3 (2026-12-14, docs/qa/2026-12-3.md), run on a copy of production. Each test is one finding that was fixed:
// 1 MED  a payroll for a month not begun yet (Falgun, on 4 Magh) was made and approved; one before the ledger start was made;
// 2 MED  40 unpaid days were cut to the month without a word, and 10,000 overtime hours (Rs 15 lakh) were accepted;
// 3 MED  a second employee with the same PAN was accepted (the salary TDS return is per PAN);
// 4 LOW  a course fee too large for its column answered 500, not a clear 400;
// 5 LOW  allowances sent as a number were dropped without a word;
// 6 LOW  an opening advance after the opening was confirmed was told to "enter it on today's date";
// 7 LOW  money with paisa showed one digit ("Rs. 12,000.5").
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
// the web app's money format, loaded by path (it is outside this package's TypeScript project)
const PAYMENTS = "../../../lhc-cafe/src/lib/payments";
let rs: (n: number) => string;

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
  ({ rs } = await import(/* @vite-ignore */ PAYMENTS));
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
  const e = await api("POST", "/payroll/employees", { name: "Ram Bahadur Karki", joinDate: "2025-04-14", department: "kitchen", pan: "301245678" });
  expect(e.status, JSON.stringify(e.body)).toBe(201); ids.ram = e.body.id;
  expect((await api("POST", `/payroll/employees/${ids.ram}/structures`, { basic: 25000, allowances: [{ name: "Dearness", amount: 3000 }], effectiveFrom: "2026-12-16" })).status).toBe(201);
  setNow("2027-01-18"); // 4 Magh 2083
}, 300000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("QA Part 3 fixes", () => {
  it("1: no payroll for a month not begun yet, or one that ends before the ledger start; the current month is fine", async () => {
    const future = await api("POST", "/payroll/runs", { month: "2083-11" });
    expect(future.status).toBe(400);
    expect(future.body.error).toMatch(/has not started yet/);
    const before = await api("POST", "/payroll/runs", { month: "2083-08" });
    expect(before.status).toBe(400);
    expect(before.body.error).toMatch(/before the ledger start/);
    expect((await api("POST", "/payroll/no-payroll", { month: "2083-12", reason: "x" })).status).toBe(400);
    const poush = await api("POST", "/payroll/runs", { month: "2083-09" });
    expect(poush.status, JSON.stringify(poush.body)).toBe(201);
  });

  it("2: unpaid days are at most the month's days, overtime at most 24 hours a day", async () => {
    const slip = (await api("GET", "/payroll/register?month=2083-09")).body.list[0];
    expect(slip.allowances).toBe(3000);
    const days = await api("PATCH", `/payroll/payslips/${slip.payslipId}`, { unpaidDays: 40 });
    expect(days.status).toBe(400);
    expect(days.body.error).toMatch(/at most the 30 days/);
    const ot = await api("PATCH", `/payroll/payslips/${slip.payslipId}`, { otHours: 10000 });
    expect(ot.status).toBe(400);
    expect((await api("PATCH", `/payroll/payslips/${slip.payslipId}`, { unpaidDays: 2.5, otHours: 6 })).status).toBe(200);
  });

  it("3: one PAN belongs to one employee, on add and on edit", async () => {
    const dup = await api("POST", "/payroll/employees", { name: "Ram B. Karki", joinDate: "2027-01-01", department: "kitchen", pan: "301245678" });
    expect(dup.status).toBe(409);
    expect(dup.body.error).toMatch(/already on E-001/);
    const other = await api("POST", "/payroll/employees", { name: "Sabina Shakya", joinDate: "2025-08-01", department: "beverage", pan: "602118844" });
    expect(other.status).toBe(201);
    expect((await api("PATCH", `/payroll/employees/${other.body.id}`, { pan: "301245678" })).status).toBe(409);
    expect((await api("PATCH", `/payroll/employees/${ids.ram}`, { pan: "301245678", designation: "Cook" })).status).toBe(200); // its own PAN is fine
  });

  it("4: a number too large for its column is a 400 with a clear message", async () => {
    const r = await api("POST", "/school/courses", { code: "BIG-1", name: "Huge", fee: 99999999999999, lengthDays: 5 });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/too large/);
  });

  it("5: allowances that are not a list are refused", async () => {
    expect((await api("POST", `/payroll/employees/${ids.ram}/structures`, { basic: 26000, allowances: 3000, effectiveFrom: "2027-01-15" })).status).toBe(400);
  });

  it("6: an opening advance after the opening is confirmed points to the opening balances", async () => {
    const r = await api("POST", "/payroll/advances", { employeeId: ids.ram, kind: "opening", date: "2026-12-10", amount: 3000, instalment: 1000, reason: "Before the ledger start" });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/reopens them \(Ledger > Opening balances\)/);
  });

  it("7: money shows whole rupees bare and paisa always with two digits", () => {
    expect(rs(12000.5)).toBe("Rs. 12,000.50");
    expect(rs(118410.07)).toBe("Rs. 1,18,410.07"); // lakh grouping, as the reports
    expect(rs(120)).toBe("Rs. 120");
    expect(rs(8333.333)).toMatch(/8,333\.33$/);
  });
});

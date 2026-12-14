// QA Part 2 (2026-12-14, docs/qa/2026-12-2.md), run on a copy of production. Each test is one finding that was fixed:
// 1 MED  an account the posting rules use, or one with a balance, could be deactivated (1100: every later posting failed);
// 2 MED  an expense category could be mapped to a bank account (1200);
// 3 MED  a journal voucher dated in the future was accepted;
// 4 LOW  filing the VAT return twice at once (double click) gave a 500, not "already filed".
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

import { usersTable, taxPaymentsTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";
import { uniqueViolation } from "../lib/hotel";

let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
let sign: () => void = () => {};
const setNow = (day: string, hh = "06:00") => { vi.setSystemTime(new Date(`${day}T${hh}:00Z`)); sign(); };
async function api(method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens.admin}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
const jv = (entryDate: string, dr: string, cr: string, amount: number) => api("POST", "/gl/journals", { entryDate, narration: "QA test", lines: [{ accountCode: dr, debit: amount, credit: 0 }, { accountCode: cr, debit: 0, credit: amount }] });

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
  const c = await api("POST", "/gl/opening/confirm");
  expect(c.status, JSON.stringify(c.body)).toBe(200);
  setNow("2026-12-17");
}, 300000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("QA Part 2 fixes", () => {
  it("3: a journal voucher dated after today is refused; today is fine", async () => {
    const f = await jv("2027-02-20", "6400", "3000", 100);
    expect(f.status).toBe(400);
    expect(f.body.error).toMatch(/future/);
    expect((await jv("2026-12-17", "6400", "3000", 250)).status).toBe(201);
  });

  it("1: a posting-rule account or one with a balance is not deactivated; an empty, unused one is", async () => {
    const cash = await api("PATCH", "/gl/accounts/1100", { active: false });
    expect(cash.status).toBe(400);
    expect(cash.body.error).toMatch(/posting rules/);
    const held = await api("PATCH", "/gl/accounts/6400", { active: false }); // Rs 250 from test 3
    expect(held.status).toBe(400);
    expect(held.body.error).toMatch(/balance of Rs 250\.00/);
    const free = await api("PATCH", "/gl/accounts/6800", { active: false });
    expect(free.status, JSON.stringify(free.body)).toBe(200);
    expect(free.body.active).toBe(false);
    expect((await api("PATCH", "/gl/accounts/6800", { active: true })).status).toBe(200);
  });

  it("2: an expense category maps to an expense, inventory or equipment account only", async () => {
    const cat = "Equipment maintenance and repairs";
    for (const code of ["1200", "1100", "1300", "2100", "2200", "3050", "4000"]) {
      const r = await api("PATCH", "/gl/expense-map", { category: cat, accountCode: code });
      expect(r.status, code).toBe(400);
    }
    for (const code of ["6700", "1400", "1600"]) expect((await api("PATCH", "/gl/expense-map", { category: cat, accountCode: code })).status, code).toBe(200);
    expect((await api("GET", "/gl/expense-map")).body.map.find((m: any) => m.category === cat).accountCode).toBe("1600");
  });

  it("4: a second VAT filing of the same month is recognised as a unique violation (drizzle wraps it)", async () => {
    const row = { voucherNo: "TX-T-1", kind: "vat_payment", bsYear: 2083, bsMonth: 9, paymentDate: "2026-12-17", amount: "0", bankAccount: "nabil", createdBy: "t" } as any;
    await ctx.db.insert(taxPaymentsTable).values(row);
    const e = await ctx.db.insert(taxPaymentsTable).values({ ...row, voucherNo: "TX-T-2" }).then(() => null, (x: any) => x);
    expect(e).not.toBeNull();
    expect(e.code).not.toBe("23505"); // the old check read only e.code and the message
    expect(uniqueViolation(e)).toBe(true);
  });
});

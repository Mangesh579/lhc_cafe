// 6a-fix: a student and a sponsor are "billed" (never archived) as soon as they are admitted; a student who signs up
// with the same phone (the QR page or the Loyalty page) becomes a member and keeps the enrolment and the balance; a
// student is never on the members list until then. PGlite + migrations 013 to 027, the real routes.
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});

import { eq } from "drizzle-orm";
import { usersTable, loyaltyCustomersTable, enrolmentsTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

const mig = (f: string) => readFileSync(fileURLToPath(new URL(`../../../../db/migrations/${f}`, import.meta.url)), "utf8");
const MIGS = ["013_ledger_accounts_journal.sql", "014_ledger_posting.sql", "015_period_lock.sql", "016_stock_adjustments.sql", "017_report_indexes.sql", "018_report_settings.sql",
  "019_hotel_guests.sql", "020_vat_tds_ready.sql", "021_tds_payable.sql", "022_tds_receivable.sql", "023_input_vat.sql", "024_tds_receivable_rate.sql", "025_output_vat.sql", "026_vat_return.sql", "027_school_fees.sql"];
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
const ids: Record<string, any> = {};

async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
const customer = async (id: number) => (await ctx.db.select().from(loyaltyCustomersTable).where(eq(loyaltyCustomersTable.id, id)))[0];
const members = async () => ((await api("super", "GET", "/loyalty/customers")).body as any[]).map(c => c.id);

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-30T06:00:00Z"));
  ctx = await freshDb();
  for (const f of MIGS) await ctx.client.exec(mig(f));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const [username, role] of [["admin", "admin"], ["super", "supervisor"], ["barista", "head_barista"]]) {
    const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
    tokens[username] = signToken({ id: u.id, username, role, tokenVersion: 0 });
  }
  [{ id: ids.sponsor }] = await ctx.db.insert(loyaltyCustomersTable).values({ name: "Hotel Everest Pvt Ltd", phone: "014400000", email: "hr@everest.example" }).returning();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const c = await api("admin", "POST", "/school/courses", { code: "BB-1", name: "Barista Basic", fee: 30000, lengthDays: 20 });
  const b = await api("admin", "POST", "/school/batches", { courseId: c.body.id, name: "Magh", startDate: "2027-01-04" });
  ids.batch = b.body.id;
  // admitted, unpaid and not posted: only the admission and the fee invoice point at them
  ids.ram = (await api("barista", "POST", "/school/enrolments", { batchId: ids.batch, newStudent: { name: "Ram Thapa", phone: "9811111111" } })).body;
  ids.hari = (await api("barista", "POST", "/school/enrolments", { batchId: ids.batch, newStudent: { name: "Hari KC", phone: "9833333333" }, billToId: ids.sponsor })).body;
  ids.sita = (await api("barista", "POST", "/school/enrolments", { batchId: ids.batch, newStudent: { name: "Sita Rai", phone: "9822222222" } })).body;
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });
beforeEach(() => { vi.setSystemTime(new Date(Date.now() + 61000)); });

describe("archiving", () => {
  it("an admitted, unpaid, unposted student and a sponsor cannot be archived", async () => {
    const s = await api("admin", "POST", `/loyalty/customers/${ids.ram.customerId}/archive`);
    expect(s.status).toBe(400);
    expect(s.body.error).toBe("Ram Thapa has 1 fee invoice(s), 1 admission(s): a billed student cannot be archived or deleted.");
    const p = await api("admin", "POST", `/loyalty/customers/${ids.sponsor}/archive`);
    expect(p.status).toBe(400);
    expect(p.body.error).toMatch(/1 fee invoice\(s\), 1 admission\(s\)/);
    // the student Hari is billed through the admission (the invoice is the sponsor's)
    expect((await api("admin", "DELETE", `/loyalty/customers/${ids.hari.customerId}`)).body.error).toMatch(/^Hari KC has 1 admission\(s\)/);
    expect((await customer(ids.ram.customerId)).archived).toBe(false);
  });
});

describe("a student with the same phone becomes a member", () => {
  it("a student is not on the members list until promoted", async () => {
    const list = await members();
    expect(list).toContain(ids.sponsor);
    expect(list).not.toContain(ids.ram.customerId);
    expect(list).not.toContain(ids.sita.customerId);
  });

  it("the QR sign-up with Ram's phone promotes him, keeping the admission's name, the enrolment and the balance", async () => {
    const r = await fetch(`${base}/public/loyalty/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Ramu (typed on the phone)", phone: "9811111111", email: "ram@example.com" }) });
    expect(r.status).toBe(201);
    const body: any = await r.json();
    expect(body.customer).toMatchObject({ id: ids.ram.customerId, name: "Ram Thapa" });
    expect(await customer(ids.ram.customerId)).toMatchObject({ kind: "member", email: "ram@example.com", promotedBy: "QR sign-up", name: "Ram Thapa" });
    const [e] = await ctx.db.select().from(enrolmentsTable).where(eq(enrolmentsTable.customerId, ids.ram.customerId));
    expect(e).toMatchObject({ id: ids.ram.id, status: "admitted" });
    const bal = (await api("admin", "GET", "/receivables/customers")).body.customers.find((c: any) => c.customerId === ids.ram.customerId);
    expect(bal).toMatchObject({ kind: "member", invoiced: 30000, balance: 30000 });
    expect(await members()).toContain(ids.ram.customerId);
  });

  it("adding a member on the Loyalty page with Sita's phone promotes her the same way", async () => {
    const r = await api("super", "POST", "/loyalty/customers", { name: "Sita", phone: "9822222222", email: "sita@example.com" });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ id: ids.sita.customerId, kind: "member", name: "Sita Rai", promotedFrom: "student" });
    expect((await api("admin", "GET", `/school/enrolments?customerId=${ids.sita.customerId}`)).body).toEqual([expect.objectContaining({ id: ids.sita.id, owed: 30000 })]);
    expect(await members()).toContain(ids.sita.customerId);
    // a member already: the phone is taken as before
    expect((await api("super", "POST", "/loyalty/customers", { name: "Again", phone: "9822222222", email: "x@example.com" })).body.error).toMatch(/already exists/);
  });
});

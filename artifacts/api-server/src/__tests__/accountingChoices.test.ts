// The accountant's answers (owner's brief 2026-12-22; docs/ird/accountant-answers.md; migration 074): the choices are settings
// kept as a history (a change applies from today, so a locked day or a filed month keeps its value); the admin changes them,
// the accountant sees them; non-claimable VAT can only go to cost; the cash voucher limit is read from them by the voucher's
// day; the VAT return's due day follows them (Mangsir 2083 is due on 25 Poush 2083 = 9 January 2027). PGlite + the real routes.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import { choicesFrom, validateChoices, dueMonthOf, ordinal, NONCLAIMABLE_ONLY_COST } from "../lib/accountingChoices";
import { returnSummary } from "../lib/reports/vatReturn";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});
import { usersTable, inventoryItemsTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

const mig = (f: string) => readFileSync(fileURLToPath(new URL(`../../../../db/migrations/${f}`, import.meta.url)), "utf8");
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
let rice = 0;
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-20T06:00:00Z")); // Nepal day 2026-12-20
  ctx = await freshDb();
  for (const f of ["007_supplier_payments.sql", "013_ledger_accounts_journal.sql", "014_ledger_posting.sql", "043_purchase_bill_requests.sql", "064_count_cycle_cash_voucher.sql", "065_purchase_supplier_guard.sql"]) await ctx.client.exec(mig(f));
  // the schema push made the table; the migration seeds it (from the admin's limit as set before 074) and runs twice
  await ctx.client.exec("INSERT INTO payables_settings (id, cv_warn_amount, cv_cost_limit, updated_by) VALUES (1, 5000, 20000, 'admin') ON CONFLICT (id) DO UPDATE SET cv_cost_limit = 20000");
  await ctx.client.exec(mig("074_accounting_choices.sql"));
  await ctx.client.exec(mig("074_accounting_choices.sql"));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const [username, role] of [["admin", "admin"], ["acct", "accountant"], ["sup", "supervisor"]]) {
    const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
    tokens[username] = signToken({ id: u.id, username, role, tokenVersion: 0 });
  }
  [{ id: rice }] = await ctx.db.insert(inventoryItemsTable).values({ name: "Rice", unit: "kg", department: "kitchen", currentStock: "0" }).returning();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("the rules (no database)", () => {
  it("the value in force on a day is the newest row from on or before it; the defaults when there is none", () => {
    const rows = [
      { id: 1, key: "cv_cost_limit", value: "25000.00", fromDay: "2000-01-01" },
      { id: 2, key: "cv_cost_limit", value: "30000.00", fromDay: "2026-12-10" },
      { id: 3, key: "cv_cost_limit", value: "28000.00", fromDay: "2026-12-10" }, // the same day, later: wins
      { id: 4, key: "vat_due_day", value: "20", fromDay: "2026-12-15" },
    ];
    expect(choicesFrom(rows, "2026-12-09")).toMatchObject({ cvCostLimit: 25000, vatDueDay: 25, vatRetentionYears: 6, incomeTaxRetentionYears: 5, vatDueMonthsAfter: 1, nonclaimableVat: "cost" });
    expect(choicesFrom(rows, "2026-12-10")).toMatchObject({ cvCostLimit: 28000, vatDueDay: 25 });
    expect(choicesFrom(rows, "2026-12-20")).toMatchObject({ cvCostLimit: 28000, vatDueDay: 20 });
    expect(choicesFrom([], "2026-12-20")).toMatchObject({ cvCostLimit: 25000, vatDueDay: 25 });
  });
  it("checks each value; non-claimable VAT only to cost", () => {
    expect(validateChoices({ vatRetentionYears: 6.5 })).toEqual({ error: expect.stringMatching(/whole number from 1 to 50/) });
    expect(validateChoices({ cvCostLimit: 0 })).toHaveProperty("error");
    expect(validateChoices({ vatDueDay: 33 })).toHaveProperty("error");
    expect(validateChoices({ nonclaimableVat: "expense" })).toEqual({ error: NONCLAIMABLE_ONLY_COST });
    expect(validateChoices({ cvCostLimit: 30000, vatDueDay: "", nonclaimableVat: "cost" })).toEqual({ changes: [{ key: "cv_cost_limit", value: "30000.00" }, { key: "nonclaimable_vat", value: "cost" }] });
  });
  it("the due day: the 25th of the next BS month by default, a later month or day when chosen, the month's last day at most", () => {
    expect(dueMonthOf(2083, 8, 1)).toEqual({ y: 2083, m: 9 });
    expect(dueMonthOf(2083, 12, 1)).toEqual({ y: 2084, m: 1 });
    expect(dueMonthOf(2083, 11, 3)).toEqual({ y: 2084, m: 2 });
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 25].map(ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "25th"]);
    // Mangsir 2083 (month 8): due 25 Poush 2083 = 2027-01-09, the date the owner gave
    const s = returnSummary(2083, 8, 0, 0, [], { y: 2083, m: 8 });
    expect(s.due).toMatchObject({ day: "2027-01-09" });
    expect(s.due.text).toMatch(/^Due by the 25th of Poush 2083 .*2027-01-09/);
    expect(returnSummary(2083, 8, 0, 0, [], { y: 2083, m: 8 }, { day: 32, monthsAfter: 1 }).due.day).toBe("2027-01-14"); // Poush 2083 has 30 days
  });
});

describe("Settings > Accountant's choices", () => {
  it("074 seeds the six choices once, the cash voucher limit from the admin's setting", async () => {
    expect(await q("SELECT key, value, from_day::text AS d, set_by FROM accounting_choices ORDER BY key")).toEqual([
      { key: "cv_cost_limit", value: "20000.00", d: "2000-01-01", set_by: "migration 074" },
      { key: "income_tax_retention_years", value: "5", d: "2000-01-01", set_by: "migration 074" },
      { key: "nonclaimable_vat", value: "cost", d: "2000-01-01", set_by: "migration 074" },
      { key: "vat_due_day", value: "25", d: "2000-01-01", set_by: "migration 074" },
      { key: "vat_due_months_after", value: "1", d: "2000-01-01", set_by: "migration 074" },
      { key: "vat_retention_years", value: "6", d: "2000-01-01", set_by: "migration 074" },
    ]);
  });
  it("the admin and the accountant see them; others are refused; only the admin changes them", async () => {
    const a = await api("acct", "GET", "/accounting-choices");
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({ canChange: false, values: { cvCostLimit: 20000, vatRetentionYears: 6, nonclaimableVat: "cost" } });
    expect(a.body.choices).toHaveLength(6);
    expect((await api("sup", "GET", "/accounting-choices")).status).toBe(403);
    expect((await api("acct", "PUT", "/accounting-choices", { vatRetentionYears: 7 })).status).toBe(403);
    expect((await api("admin", "GET", "/accounting-choices")).body.canChange).toBe(true);
  });
  it("a change is a new row from today; an unchanged value adds none; the old rows stay; refusals change nothing", async () => {
    expect((await api("admin", "PUT", "/accounting-choices", { nonclaimableVat: "expense" })).status).toBe(400);
    expect((await api("admin", "PUT", "/accounting-choices", { vatDueDay: 40 })).status).toBe(400);
    const r = await api("admin", "PUT", "/accounting-choices", { vatRetentionYears: 6, cvCostLimit: 25000, note: "the accountant's answer 9" });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ changed: 1, values: { cvCostLimit: 25000, vatRetentionYears: 6 } });
    expect(await q("SELECT key, value, from_day::text AS d, set_by, note FROM accounting_choices WHERE id > 6")).toEqual([{ key: "cv_cost_limit", value: "25000.00", d: "2026-12-20", set_by: "admin", note: "the accountant's answer 9" }]);
    expect(r.body.history[0]).toMatchObject({ value: "Rs 25,000", fromDay: "2026-12-20", setBy: "admin" });
    expect((await q("SELECT count(*)::int AS n FROM accounting_choices WHERE key = 'cv_cost_limit'"))[0].n).toBe(2);
    expect((await q("SELECT action FROM audit_log WHERE action = 'accountant''s choices'")).length).toBe(1);
  });
  it("the cash voucher limit is the one in force on the voucher's day (an earlier day keeps 20,000)", async () => {
    const { cvSettings } = await import("../lib/cashVoucher");
    expect((await cvSettings(ctx.db, "2026-12-19")).costLimit).toBe(20000);
    expect((await cvSettings(ctx.db, "2026-12-20")).costLimit).toBe(25000);
    expect((await cvSettings(ctx.db)).costLimit).toBe(25000);
    // Cash vouchers > limits writes the limit as a choice from today too
    expect((await api("admin", "PATCH", "/cash-vouchers/settings", { warnAmount: 5000, costLimit: 30000 })).body).toEqual({ warnAmount: 5000, costLimit: 30000 });
    expect((await cvSettings(ctx.db, "2026-12-20")).costLimit).toBe(30000);
    expect((await cvSettings(ctx.db, "2026-12-19")).costLimit).toBe(20000);
    expect(rice).toBeGreaterThan(0);
  });
});

// Fix pack 2026-12-02: the audit log never stops what it records; the Audit Trail puts every source on the right Nepal day and
// time; an expense entered through the Expenses screen splits correctly in the Purchase Register (its amount includes the VAT).
// PGlite + migrations 013 to 025 and 033, the real routes.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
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

const mig = (f: string) => readFileSync(fileURLToPath(new URL(`../../../../db/migrations/${f}`, import.meta.url)), "utf8");
const MIGS = ["013_ledger_accounts_journal.sql", "014_ledger_posting.sql", "015_period_lock.sql", "016_stock_adjustments.sql", "017_report_indexes.sql", "018_report_settings.sql",
  "019_hotel_guests.sql", "020_vat_tds_ready.sql", "021_tds_payable.sql", "022_tds_receivable.sql", "023_input_vat.sql", "024_tds_receivable_rate.sql", "025_output_vat.sql", "033_ird_pack.sql"];
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};

async function api(who: string | null, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", ...(who ? { Authorization: `Bearer ${tokens[who]}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-22T06:00:00Z"));
  ctx = await freshDb();
  for (const f of MIGS) await ctx.client.exec(mig(f));
  holder.db = ctx.db;
  const { signToken, hashPassword } = await import("../lib/auth");
  for (const [username, role] of [["admin", "admin"], ["acct", "accountant"]]) {
    const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: hashPassword("Password#1"), role }).returning();
    tokens[username] = signToken({ id: u.id, username, role, tokenVersion: 0 });
  }
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("the audit log never breaks what it records", () => {
  it("login still works when the audit insert fails", async () => {
    await ctx.client.exec(`CREATE OR REPLACE FUNCTION test_audit_fail() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'audit down'; END $$ LANGUAGE plpgsql;
      CREATE TRIGGER test_audit_fail BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION test_audit_fail();`);
    try {
      const ok = await api(null, "POST", "/auth/login", { username: "acct", password: "Password#1" });
      expect(ok.status).toBe(200);
      expect(ok.body.token).toBeTruthy();
      expect((await api(null, "POST", "/auth/login", { username: "acct", password: "wrong-one" })).status).toBe(401);
    } finally { await ctx.client.exec("DROP TRIGGER test_audit_fail ON audit_log"); }
    expect(Number(((await ctx.client.query("SELECT count(*) AS n FROM audit_log")) as any).rows[0].n)).toBe(0);
  });
});

describe("the Audit Trail: every source on the right Nepal day and time", () => {
  // 18:20 UTC on 21 Dec is 00:05 on 22 Dec in Nepal (UTC+5:45): a wrong conversion lands on the wrong day
  const T = "2026-12-21 18:20:00", TZ = "2026-12-21 18:20:00+00";
  const EXPECTED = ["login", "invoice issued", "bill reprinted: Copy of Original (1)", "bill corrected (refund)", "KOT cancelled", "credit note issued", "credit note voided",
    "receipt issued", "receipt voided", "fee invoice issued", "fee invoice voided", "fee credit note issued", "fee credit note voided", "refund paid",
    "purchase bill entered", "purchase bill voided", "debit note issued", "debit note voided", "supplier payment", "supplier payment voided", "expense voided",
    "posted day reopened", "month closed", "month reopened", "cash drawer closed"];
  beforeAll(async () => {
    // one row per source table at a known time (foreign keys off: each row only needs to exist)
    await ctx.client.exec(`SET session_replication_role = replica;
      INSERT INTO audit_log (at, username, action) VALUES ('${TZ}', 'u', 'login');
      INSERT INTO orders (id, total_amount, payment_status, payment_method, invoice_number, paid_at, paid_by) VALUES (9001, 100, 'paid', 'cash', '2083/84-09001', '${T}', 'u');
      INSERT INTO bill_print_logs (order_id, bill_type, reason, printed_by, copy_no, created_at) VALUES (9001, 'pan', 'copy', 'u', 1, '${T}');
      INSERT INTO order_corrections (original_order_id, correction_type, amount, reason, created_by, created_at) VALUES (9001, 'refund', 10, 'r', 'u', '${T}');
      INSERT INTO order_kot_cancellations (order_id, kot_number, items_text, amount, reason, cancelled_by, cancelled_at, kind) VALUES (9001, 1, '1x Latte', 250, 'r', 'u', '${T}', 'kot');
      INSERT INTO credit_notes (note_no, order_id, customer_id, note_date, reason, subtotal, total, created_by, created_at, status, voided_by, voided_at, void_reason) VALUES ('CN-1', 9001, 1, '2026-12-22', 'r', 10, 10, 'u', '${TZ}', 'void', 'u', '${TZ}', 'v');
      INSERT INTO customer_receipts (voucher_no, customer_id, receipt_date, mode, amount, created_by, created_at, status, voided_by, voided_at, void_reason) VALUES ('RV-1', 1, '2026-12-22', 'cash', 10, 'u', '${TZ}', 'void', 'u', '${TZ}', 'v');
      INSERT INTO fee_invoices (invoice_no, enrolment_id, customer_id, invoice_date, vat_treatment, net, total, created_by, created_at, status, voided_by, voided_at, void_reason) VALUES ('FI-1', 1, 1, '2026-12-22', 'none', 10, 10, 'u', '${T}', 'void', 'u', '${T}', 'v');
      INSERT INTO fee_credit_notes (note_no, invoice_id, enrolment_id, customer_id, note_date, kind, fee, total, reason, created_by, created_at, status, voided_by, voided_at, void_reason) VALUES ('FC-1', 1, 1, 1, '2026-12-22', 'withdrawal', 10, 10, 'r', 'u', '${T}', 'void', 'u', '${T}', 'v');
      INSERT INTO fee_refunds (voucher_no, receipt_id, customer_id, refund_date, amount, paid_via, reason, created_by, created_at) VALUES ('RF-1', 1, 1, '2026-12-22', 10, 'cash', 'r', 'u', '${T}');
      INSERT INTO purchase_bills (pj_number, supplier_id, supplier_name, supplier_pan, bill_number, bill_number_key, bill_date, terms, due_date, subtotal, total, created_by, created_at, status, voided_by, voided_at, void_reason) VALUES ('PJ-1', 1, 'S', '600000001', 'B1', 'b1', '2026-12-22', 'credit', '2026-12-22', 10, 10, 'u', '${TZ}', 'void', 'u', '${TZ}', 'v');
      INSERT INTO debit_notes (note_no, supplier_id, bill_id, note_date, reason, subtotal, total, created_by, created_at, status, voided_by, voided_at, void_reason) VALUES ('DN-1', 1, 1, '2026-12-22', 'r', 10, 10, 'u', '${TZ}', 'void', 'u', '${TZ}', 'v');
      INSERT INTO supplier_payments (voucher_no, voucher_type, supplier_id, payment_date, paid_via, amount, created_by, created_at, status, voided_by, voided_at, void_reason) VALUES ('PV-1', 'PV', 1, '2026-12-22', 'cash', 10, 'u', '${TZ}', 'void', 'u', '${TZ}', 'v');
      INSERT INTO expenses (expense_date, type, category, amount, created_by, status, voided_by, voided_at, void_reason) VALUES ('2026-12-22', 'variable', 'Other', 10, 'u', 'void', 'u', '${T}', 'v');
      INSERT INTO day_reopens (day, reason, reopened_by, reopened_at) VALUES ('2026-12-20', 'r', 'u', '${T}');
      INSERT INTO period_closes (bs_year, bs_month, from_day, to_day, closed_by, closed_at, reopened_by, reopened_at, reopen_reason) VALUES (2083, 8, '2026-11-17', '2026-12-15', 'u', '${T}', 'u', '${T}', 'r');
      INSERT INTO cash_days (day, closed_by, closed_at, difference) VALUES ('2026-12-21', 'u', '${T}', 0);
      SET session_replication_role = origin;`);
  });

  it("lists each source once, on 22 Dec at 00:05:00 Nepal time", async () => {
    const r = await api("acct", "GET", "/reports/audit-trail?from=2026-12-22&to=2026-12-22&user=u");
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.lines.map((l: any) => l.action).sort()).toEqual([...EXPECTED].sort());
    for (const l of r.body.lines) expect([l.action, l.day, l.time, l.at], l.action).toEqual([l.action, "2026-12-22", "00:05:00", "2026-12-21T18:20:00.000Z"]);
  });

  it("none of them falls on the UTC day (21 Dec)", async () => {
    const r = await api("acct", "GET", "/reports/audit-trail?from=2026-12-21&to=2026-12-21&user=u");
    expect(r.body.lines).toEqual([]);
  });
});

describe("Purchase Register: an expense's amount includes its VAT", () => {
  it("an expense entered on the Expenses screen splits into taxable and VAT", async () => {
    const e = await api("acct", "POST", "/expenses", { expenseDate: "2026-12-22", type: "indirect", category: "Dishwashing and cleaning supplies", vendor: "Clean Co", amount: 1130, paymentMethod: "bank_transfer", bankAccount: "nabil",
      billNumber: "B-88", billType: "vat", vatAmount: 130, supplierPan: "609876543" });
    expect(e.status, JSON.stringify(e.body)).toBeLessThan(300);
    const r = await api("acct", "GET", "/reports/purchase-register?from=2026-12-22&to=2026-12-22");
    expect(r.body.lines.find((l: any) => l.billNo === "B-88")).toMatchObject({ total: 1130, taxable: 1000, vat: 130, nonTaxable: 0 });
  });
});

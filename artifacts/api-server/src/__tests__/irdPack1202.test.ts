// IRD registration pack (owner, 2026-12-02; migration 033): the abbreviated tax invoice (Rule 17), "Copy of Original (n)"
// reprint numbering, the Sales and Purchase Registers and the Audit Trail. PGlite + migrations 013 to 025 and 033, the real
// routes. VAT is switched on from 21 Dec 2026 as in 5e.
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

import { eq } from "drizzle-orm";
import { usersTable, ordersTable, orderItemsTable, menuItemsTable, menuCategoriesTable, loyaltyCustomersTable, expensesTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";
import { taxInvoiceKind } from "../lib/salesVat";

const mig = (f: string) => readFileSync(fileURLToPath(new URL(`../../../../db/migrations/${f}`, import.meta.url)), "utf8");
const MIGS = ["013_ledger_accounts_journal.sql", "014_ledger_posting.sql", "015_period_lock.sql", "016_stock_adjustments.sql", "017_report_indexes.sql", "018_report_settings.sql",
  "019_hotel_guests.sql", "020_vat_tds_ready.sql", "021_tds_payable.sql", "022_tds_receivable.sql", "023_input_vat.sql", "024_tds_receivable_rate.sql", "025_output_vat.sql", "033_ird_pack.sql"];
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
let latte = 0, member = 0;
let sign: () => void = () => {};
const ids: Record<string, number> = {};

async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", ...(tokens[who] ? { Authorization: `Bearer ${tokens[who]}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const type = r.headers.get("content-type") ?? "";
  return { status: r.status, type, body: type.includes("json") ? await r.json() as any : null };
}
async function bill(qty: number, o: Record<string, unknown> = {}) {
  const [r] = await ctx.db.insert(ordersTable).values({ totalAmount: String(qty * 250), paymentMethod: "cash", paymentStatus: "pending", orderStatus: "served", createdBy: "waiter", ...o } as any).returning();
  await ctx.db.insert(orderItemsTable).values({ orderId: r.id, menuItemId: latte, quantity: qty, unitPrice: "250", subtotal: String(qty * 250), kotNumber: 1, unitCost: "50", costComplete: true });
  return r.id as number;
}
const payCash = async (id: number, extra: Record<string, unknown> = {}) => {
  const o = (await ctx.db.select().from(ordersTable).where(eq(ordersTable.id, id)))[0];
  const total = Math.round(Number(o.totalAmount) * 113) / 100;
  const r = await api("staff", "PATCH", `/orders/${id}/payment`, { paymentStatus: "paid", payments: [{ mode: "cash", amount: total }], ...extra });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body;
};

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-20T06:00:00Z"));
  ctx = await freshDb();
  for (const f of MIGS) await ctx.client.exec(mig(f));
  holder.db = ctx.db;
  const { signToken, hashPassword } = await import("../lib/auth");
  const users: [string, string, number][] = [];
  for (const [username, role] of [["admin", "admin"], ["acct", "accountant"], ["staff", "staff"]]) {
    const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: hashPassword("Password#1"), role }).returning();
    users.push([username, role, u.id]);
  }
  sign = () => { for (const [username, role, id] of users) tokens[username] = signToken({ id, username, role, tokenVersion: 0 }); };
  sign();
  const [coffee] = await ctx.db.insert(menuCategoriesTable).values({ name: "Coffee", revenueKind: "beverage" }).returning();
  [{ id: latte }] = await ctx.db.insert(menuItemsTable).values({ name: "Latte", price: "250", categoryId: coffee.id }).returning();
  [{ id: member }] = await ctx.db.insert(loyaltyCustomersTable).values({ name: "Sita Member", phone: "9800000001", email: "sita@example.com" } as any).returning();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  // a PAN bill before VAT, then VAT on from the 21st (as in 5e)
  ids.panBill = await bill(2);
  expect((await api("staff", "PATCH", `/orders/${ids.panBill}/payment`, { paymentStatus: "paid", payments: [{ mode: "cash", amount: 500 }] })).status).toBe(200);
  expect((await api("admin", "PATCH", "/gl/settings", { vatNumber: "194139113", vatRegistration: { number: "194139113", registeredOn: "2026-12-01" }, vatStartDate: "2026-12-21" })).status).toBe(200);
  const rate = (await api("acct", "GET", "/gl/tax-rates")).body.find((r: any) => r.tax === "vat");
  expect((await api("acct", "POST", `/gl/tax-rates/${rate.id}/confirm`)).status).toBe(200);
  expect((await api("admin", "PATCH", "/gl/settings", { vatEnabled: true, confirmText: "SWITCH ON VAT" })).status).toBe(200);
  vi.setSystemTime(new Date("2026-12-21T06:00:00Z"));
  sign();
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("the abbreviated tax invoice rule", () => {
  it("up to the limit with no named buyer is abbreviated; a named buyer or a larger sale is full", () => {
    expect(taxInvoiceKind(10000, 10000, {})).toBe("abbreviated");
    expect(taxInvoiceKind(10000.01, 10000, {})).toBe("full");
    expect(taxInvoiceKind(500, 10000, { customerId: 4 })).toBe("full");
    expect(taxInvoiceKind(500, 10000, { name: "  " })).toBe("abbreviated");
    expect(taxInvoiceKind(500, 10000, { pan: "123456789" })).toBe("full");
  });

  it("is frozen at payment with the tax invoice number", async () => {
    ids.small = await bill(1);
    expect(await payCash(ids.small)).toMatchObject({ taxInvoiceNo: "TI-2083/84-00001", taxInvoiceKind: "abbreviated", totalAmount: "282.50" });
    ids.named = await bill(1);
    expect(await payCash(ids.named, { otherPartyName: "Hari Traders", otherPartyPan: "601234567" })).toMatchObject({ taxInvoiceKind: "full" });
    ids.member = await bill(1);
    expect(await payCash(ids.member, { loyaltyCustomerId: member })).toMatchObject({ taxInvoiceKind: "full" });
    ids.big = await bill(36); // Rs 9,000 + 13% = Rs 10,170: above the limit
    expect(await payCash(ids.big)).toMatchObject({ taxInvoiceKind: "full", totalAmount: "10170.00" });
  });

  it("the limit is an admin setting, audited", async () => {
    expect((await api("acct", "PATCH", "/gl/settings", { abbreviatedInvoiceLimit: 5000 })).status).toBe(403);
    expect((await api("admin", "PATCH", "/gl/settings", { abbreviatedInvoiceLimit: -1 })).status).toBe(400);
    expect((await api("admin", "PATCH", "/gl/settings", { abbreviatedInvoiceLimit: 12000 })).status).toBe(200);
    ids.under = await bill(40); // Rs 10,000 + 13% = Rs 11,300: under 12,000
    expect(await payCash(ids.under)).toMatchObject({ taxInvoiceKind: "abbreviated" });
    expect((await api("admin", "PATCH", "/gl/settings", { abbreviatedInvoiceLimit: 10000 })).status).toBe(200);
  });
});

describe("reprints: Copy of Original (n)", () => {
  const reprint = (id: number) => api("admin", "POST", `/orders/${id}/print-log`, { billType: "vat", reason: "guest asked for a copy" });
  it("numbers each bill's reprints 1, 2, ... and never twice, even at the same moment", async () => {
    expect((await reprint(ids.small)).body.copyNo).toBe(1);
    expect((await reprint(ids.small)).body.copyNo).toBe(2);
    const both = await Promise.all([reprint(ids.small), reprint(ids.small)]);
    expect(both.map(r => r.body.copyNo).sort()).toEqual([3, 4]);
    expect((await reprint(ids.named)).body.copyNo).toBe(1);
  });
  it("is refused for an unpaid bill and for anyone but the admin", async () => {
    const open = await bill(1);
    expect((await reprint(open)).status).toBe(400);
    expect((await api("acct", "POST", `/orders/${ids.small}/print-log`, { billType: "vat", reason: "x" })).status).toBe(403);
  });
  it("the reprint log and the audit log cannot be changed or deleted", async () => {
    await expect(ctx.client.exec("UPDATE bill_print_logs SET reason = 'edited'")).rejects.toThrow(/insert-only/);
    await expect(ctx.client.exec("DELETE FROM bill_print_logs")).rejects.toThrow(/insert-only/);
    await expect(ctx.client.exec("INSERT INTO audit_log (action) VALUES ('x'); DELETE FROM audit_log")).rejects.toThrow(/insert-only/);
  });
});

describe("the audit log", () => {
  it("records logins and failed logins", async () => {
    expect((await api("nobody", "POST", "/auth/login", { username: "staff", password: "Password#1" })).status).toBe(200);
    expect((await api("nobody", "POST", "/auth/login", { username: "staff", password: "wrong-one" })).status).toBe(401);
    const r = await api("acct", "GET", "/reports/audit-trail?from=2026-12-21&to=2026-12-21&user=staff");
    expect(r.body.lines.map((l: any) => l.action)).toEqual(expect.arrayContaining(["login", "login_failed", "abbreviated tax invoice issued", "tax invoice issued"]));
  });
  it("lists reprints with their copy number and the VAT switch", async () => {
    const r = await api("acct", "GET", "/reports/audit-trail?from=2026-12-20&to=2026-12-21");
    expect(r.status).toBe(200);
    const acts = r.body.lines.map((l: any) => l.action);
    expect(acts).toEqual(expect.arrayContaining(["bill reprinted: Copy of Original (4)", "vat_switched_on", "setting_changed", "invoice issued"]));
    expect(r.body.lines[0].at >= r.body.lines.at(-1).at).toBe(true); // newest first
  });
});

describe("the registers", () => {
  it("the Sales Register lists every invoice by date, an abbreviated one with no buyer, and adds up", async () => {
    const r = await api("acct", "GET", "/reports/sales-register?from=2026-12-20&to=2026-12-21");
    expect(r.status).toBe(200);
    const by = (no: string) => r.body.lines.find((l: any) => l.billNo === no);
    expect(r.body.lines[0]).toMatchObject({ day: "2026-12-20", total: 500, nonTaxable: 500, taxable: 0, vat: 0, status: "invoice" });
    expect(by("TI-2083/84-00001")).toMatchObject({ party: null, total: 282.5, taxable: 250, vat: 32.5, nonTaxable: 0, status: "abbreviated tax invoice" });
    expect(by("TI-2083/84-00002")).toMatchObject({ party: "Hari Traders", pan: "601234567", status: "tax invoice" });
    const t = r.body.lines.reduce((s: number, l: any) => s + l.total, 0);
    expect(r.body.totals.total).toBeCloseTo(t, 2);
    expect(r.body.totals.total).toBeCloseTo(r.body.totals.nonTaxable + r.body.totals.taxable + r.body.totals.vat, 2);
  });
  it("the Purchase Register lists expenses with a supplier's bill (not petty cash without one)", async () => {
    await ctx.db.insert(expensesTable).values([
      { expenseDate: "2026-12-21", type: "variable", category: "Cleaning supplies", vendor: "Clean Co", amount: "1130", billNumber: "B-77", billType: "vat", vatAmount: "130", supplierPan: "609876543", createdBy: "acct" },
      { expenseDate: "2026-12-21", type: "variable", category: "Other", vendor: "Tea stall", amount: "50", createdBy: "acct" },
    ] as any);
    const r = await api("acct", "GET", "/reports/purchase-register?from=2026-12-21&to=2026-12-21");
    expect(r.body.lines).toHaveLength(1);
    expect(r.body.lines[0]).toMatchObject({ billNo: "B-77", party: "Clean Co", pan: "609876543", total: 1130, taxable: 1000, vat: 130 });
  });
  it("download as Excel and PDF; bad dates and other roles are refused", async () => {
    for (const rep of ["sales-register", "purchase-register", "audit-trail"]) for (const f of ["xlsx", "pdf"]) {
      const r = await api("acct", "GET", `/reports/export/${rep}?from=2026-12-20&to=2026-12-21&format=${f}`);
      expect(r.status, `${rep} ${f}`).toBe(200);
    }
    expect((await api("acct", "GET", "/reports/sales-register?from=2026-12-22&to=2026-12-21")).status).toBe(400);
    expect((await api("acct", "GET", "/reports/sales-register?from=2026-01-01&to=2027-12-31")).status).toBe(400);
    expect((await api("acct", "GET", "/reports/audit-trail?from=x&to=2026-12-21")).status).toBe(400);
    expect((await api("staff", "GET", "/reports/sales-register?from=2026-12-20&to=2026-12-21")).status).toBe(403);
  });
});

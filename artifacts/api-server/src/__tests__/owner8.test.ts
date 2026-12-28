// Step 8: the owner live view (docs/specs/step8-owner-live-view.md, approved as recommended), the Dashboard's Nepal day,
// and the hardening of 7.1 and 7.3. PGlite + migrations 013 to 029.
// Now: 20 Jan 2027 23:55 Nepal time (18:10 UTC). Today's bills (Nepal day 20 Jan):
//   00:10 am (19 Jan 18:25 UTC) card Nabil 1,000 · 11:50 am split cash 300 + QR 200 · credit 400 · 11:50 pm cash 500
//   = 2,400 in 4 orders; an NC bill and 19 Jan 11:55 pm (18:10 UTC) 9,999 do not count.
// The same weekday last week (13 Jan): 1,200 by this time.
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});
vi.mock("resend", () => ({ Resend: class { emails = { send: async () => ({ id: "test" }) }; } }));

import { usersTable, ordersTable, orderPaymentsTable, loyaltyCustomersTable, inventoryItemsTable, menuItemsTable, cashDaysTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";
import { dailySummaryHtml, clearOwnerCache } from "../lib/owner";

const mig = (f: string) => readFileSync(fileURLToPath(new URL(`../../../../db/migrations/${f}`, import.meta.url)), "utf8");
const MIGS = ["013_ledger_accounts_journal.sql", "014_ledger_posting.sql", "015_period_lock.sql", "016_stock_adjustments.sql", "017_report_indexes.sql", "018_report_settings.sql",
  "019_hotel_guests.sql", "020_vat_tds_ready.sql", "021_tds_payable.sql", "022_tds_receivable.sql", "023_input_vat.sql", "024_tds_receivable_rate.sql", "025_output_vat.sql", "026_vat_return.sql",
  "027_school_fees.sql", "028_school_corrections.sql", "029_payroll.sql"];
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
let sign: () => void = () => {};
const NOW = "2027-01-20T18:10:00Z";
let custId = 0, n = 0;

async function api(who: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}`, ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, etag: r.headers.get("etag"), body: await r.json().catch(() => null) as any };
}
async function order(atIso: string, parts: [string, number][], o: Record<string, unknown> = {}) {
  const at = new Date(atIso);
  const total = parts.reduce((t, [, a]) => t + a, 0);
  const [r] = await ctx.db.insert(ordersTable).values({ totalAmount: String(total), paymentMethod: parts.length > 1 ? "split" : parts[0]?.[0] ?? "none", paymentStatus: "paid", orderStatus: "completed",
    invoiceNumber: `2083/84-9${String(++n).padStart(4, "0")}`, paidAt: at, createdAt: at, ...o } as any).returning();
  for (const [mode, amount] of parts) await ctx.db.insert(orderPaymentsTable).values({ orderId: r.id, mode, amount: String(amount), paidAt: at } as any);
  return r.id as number;
}
const summary = async (who: string) => (await api(who, "GET", "/owner/summary")).body;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
  ctx = await freshDb();
  for (const f of MIGS) await ctx.client.exec(mig(f));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  const users: [string, string, number][] = [];
  for (const [username, role] of [["admin", "admin"], ["acct", "accountant"], ["super", "supervisor"], ["barista", "head_barista"], ["staff", "staff"], ["chef", "head_chef"], ["rec", "reception"]]) {
    const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
    users.push([username, role, u.id]);
  }
  sign = () => { for (const [username, role, id] of users) tokens[username] = signToken({ id, username, role, tokenVersion: 0 }); };
  sign();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  [{ id: custId }] = await ctx.db.insert(loyaltyCustomersTable).values({ name: "Asha Credit", phone: "9800000099" }).returning();
  await order("2027-01-19T18:25:00Z", [["card_nabil", 1000]]);             // 00:10 am Nepal, today
  await order("2027-01-20T06:05:00Z", [["cash", 300], ["nabil_qr", 200]]); // split
  await order("2027-01-20T08:00:00Z", [["credit", 400]], { loyaltyCustomerId: custId });
  await order("2027-01-20T18:05:00Z", [["cash", 500]]);                    // 11:50 pm Nepal, today
  await order("2027-01-20T09:00:00Z", [], { isNc: true, totalAmount: "0", paymentMethod: "none" });
  await order("2027-01-19T18:10:00Z", [["cash", 9999]]);                   // 11:55 pm yesterday
  await order("2027-01-13T10:00:00Z", [["cash", 1200]]);                   // last week, same weekday
  await ctx.db.insert(inventoryItemsTable).values({ name: "Milk", currentStock: "2", minStockLevel: "10", unit: "l" } as any);
  await ctx.db.insert(menuItemsTable).values({ name: "Forgotten Tart", price: "300", category: "Bakery", isAvailable: true } as any);
  await ctx.db.insert(cashDaysTable).values({ day: "2027-01-19", openingBalance: "0", status: "open", openedBy: "super" } as any);
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });
beforeEach(() => { vi.setSystemTime(new Date(Date.now() + 61000)); sign(); });

describe("today so far", () => {
  it("the Nepal day (00:10 am and 11:50 pm in, yesterday 11:55 pm out), payment modes, credit apart, last week compared", async () => {
    const s = await summary("admin");
    expect(s.today).toMatchObject({ day: "2027-01-20", sales: 2400, orders: 4, avgBill: 600,
      modes: { cash: 800, qr: 200, cardNabil: 1000, cardHbl: 0, credit: 400 }, lastWeek: { day: "2027-01-13", sales: 1200, change: 1200, changePct: 100 } });
    // the Dashboard now uses the same Nepal day
    const d = (await api("admin", "GET", "/dashboard/stats")).body;
    expect([d.todaySales, d.todayOrders]).toEqual([2400, 4]);
    const days = (await api("admin", "GET", "/dashboard/sales-by-day?days=2")).body;
    expect(days.map((x: any) => [x.date, x.sales])).toEqual([["2027-01-19", 9999], ["2027-01-20", 2400]]); // 11:55 pm on the 19th is the 19th
  });
});

describe("roles: the server sends each role only its own sections", () => {
  it("admin, accountant, supervisor and head barista get their keys; other roles 403", async () => {
    const keys = async (who: string) => Object.keys(await summary(who)).sort();
    const base_ = ["role", "asOf", "day", "dayBs", "today", "drawer", "stock", "attention"];
    expect(await keys("admin")).toEqual([...base_, "banks", "owedToLhc", "lhcOwes", "rooms", "profit", "ledger", "school", "backup", "removals"].sort()); // 031: removals, admin only
    expect(await keys("acct")).toEqual([...base_, "banks", "owedToLhc", "lhcOwes", "rooms", "profit", "ledger", "school"].sort());
    expect(await keys("super")).toEqual([...base_].sort());
    expect(await keys("barista")).toEqual([...base_, "school"].sort());
    for (const who of ["staff", "chef", "rec"]) expect((await api(who, "GET", "/owner/summary")).status, who).toBe(403);
    // nothing about pay, profit or money owed reaches the supervisor
    expect(JSON.stringify(await summary("super"))).not.toMatch(/profit|owedToLhc|salary|payroll|Asha Credit/i);
  });

  it("needs attention: each role sees its own items; the backup is the owner's only", async () => {
    const codes = async (who: string) => [...new Set((await summary(who)).attention.map((a: any) => a.code))].sort();
    expect(await codes("admin")).toEqual(expect.arrayContaining(["A1", "A12", "A13", "A14", "A15"]));
    expect(await codes("acct")).toEqual(expect.arrayContaining(["A1", "A12", "A13", "A14"]));
    expect(await codes("acct")).not.toContain("A15");
    expect(await codes("super")).toEqual(["A13", "A14"]);
    expect(await codes("barista")).toEqual([]);
    const s = await summary("admin");
    expect(s.attention.find((a: any) => a.code === "A13")).toMatchObject({ level: "red", link: "/cash-drawer" });
    expect(s.attention.find((a: any) => a.code === "A1").text).toMatch(/not posted, from 2026-12-16/);
  });
});

describe("the sections", () => {
  it("owed to LHC (the credit bill), stock below minimum and items not selling, the drawer total only", async () => {
    const s = await summary("admin");
    expect(s.owedToLhc).toMatchObject({ total: 400, biggest: [expect.objectContaining({ name: "Asha Credit", balance: 400 })] });
    expect(s.stock).toMatchObject({ low: 1, lowItems: [{ name: "Milk", current: 2, min: 10, unit: "l" }], notSellingDays: 14 });
    expect(s.stock.notSellingItems).toContain("Forgotten Tart");
    expect(s.drawer).toMatchObject({ status: "not opened", salariesAndAdvances: 0 });
    expect(s.drawer.staffCash).toBeUndefined();
    expect(s.banks).toMatchObject({ nabil: 0, hbl: 0, postedUpTo: null });
    expect(s.profit).toHaveProperty("profit");
  });

  it("the backup stamp: fresh hides A15, old turns it red", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lhc-backup-"));
    const p = join(dir, "last_backup.txt");
    process.env.BACKUP_STAMP_PATH = p;
    writeFileSync(p, new Date(Date.now() - 3600000).toISOString());
    clearOwnerCache(true);
    expect((await summary("admin")).attention.map((a: any) => a.code)).not.toContain("A15");
    writeFileSync(p, new Date(Date.now() - 30 * 3600000).toISOString());
    clearOwnerCache(true);
    expect((await summary("admin")).attention.find((a: any) => a.code === "A15")).toMatchObject({ level: "red", text: expect.stringMatching(/30 hours ago/) });
    delete process.env.BACKUP_STAMP_PATH;
  });
});

describe("the cache and the ETag", () => {
  it("a second call within 45 s is the same summary; an unchanged one answers 304; it is rebuilt after 45 s", async () => {
    clearOwnerCache(true);
    const a = await api("acct", "GET", "/owner/summary");
    const b = await api("acct", "GET", "/owner/summary");
    expect(b.body.asOf).toBe(a.body.asOf);
    expect((await api("acct", "GET", "/owner/summary", undefined, { "If-None-Match": a.etag! })).status).toBe(304);
    vi.setSystemTime(new Date(Date.now() + 46000)); sign();
    expect((await api("acct", "GET", "/owner/summary")).body.asOf).not.toBe(a.body.asOf);
  });
});

describe("8-fix: one broken part never breaks the view", () => {
  it("a section that throws comes back { error: true }; the rest loads; only the admin sees the notice", async () => {
    await ctx.client.exec(`ALTER TABLE inventory_items RENAME TO inventory_items_off`);
    try {
      clearOwnerCache(true);
      const a = await api("admin", "GET", "/owner/summary");
      expect(a.status).toBe(200);
      expect(a.body.stock).toEqual({ error: true });
      expect(a.body.today.orders).toBeGreaterThanOrEqual(0);
      expect(a.body.owedToLhc).toHaveProperty("total");
      expect(a.body.drawer).toHaveProperty("expected");
      expect(a.body.attention[0]).toMatchObject({ code: "A0", level: "red", text: expect.stringMatching(/^Part of this view could not be loaded: stock, low stock$/) });
      expect(a.body.attention.map((x: any) => x.code)).toContain("A1"); // the other items still come
      const sup = await api("super", "GET", "/owner/summary");
      expect(sup.status).toBe(200);
      expect(sup.body.stock).toEqual({ error: true });
      expect(sup.body.today).toHaveProperty("sales");
      expect(sup.body.attention.map((x: any) => x.code)).not.toContain("A0");
    } finally {
      await ctx.client.exec(`ALTER TABLE inventory_items_off RENAME TO inventory_items`);
      clearOwnerCache(true);
    }
    expect((await summary("admin")).attention.map((x: any) => x.code)).not.toContain("A0");
  });
});

describe("A5 to A8 and A10 against a real database: VAT on, a payroll, a school batch running", () => {
  it("payroll not approved (A8), then approved: TDS (A5), VAT return (A6) and SSF (A7) due; fees overdue (A10)", async () => {
    clearOwnerCache(true);
    await ctx.client.query(`UPDATE ledger_settings SET vat_enabled = true, vat_start_date = '2026-12-16' WHERE id = 1`);
    const ram = (await api("admin", "POST", "/payroll/employees", { name: "Ram", joinDate: "2026-01-01", department: "kitchen", pan: "123456789" })).body;
    const sita = (await api("admin", "POST", "/payroll/employees", { name: "Sita", joinDate: "2026-01-01", department: "service", ssfRegistered: true, ssfNo: "SSF-1" })).body;
    for (const e of [ram, sita]) expect((await api("admin", "POST", `/payroll/employees/${e.id}/structures`, { effectiveFrom: "2026-01-01", basic: 20000 })).status).toBe(201);
    const codes = async (who: string) => (await summary(who)).attention.map((a: any) => a.code);
    expect((await summary("admin")).attention.find((a: any) => a.code === "A8")).toMatchObject({ level: "red", text: "The payroll for Poush 2083 is not approved" });
    // the Poush payroll, with the accountant's confirmations, approved by the admin
    const run = await api("acct", "POST", "/payroll/runs", { month: "2083-09" });
    expect(run.status, JSON.stringify(run.body)).toBe(201);
    const rules = (await api("acct", "GET", "/payroll/rules")).body;
    for (const r of rules.rules.filter((x: any) => x.value != null)) await api("acct", "POST", `/payroll/rules/${r.code}/confirm`);
    for (const sl of rules.slabs) await api("acct", "POST", `/payroll/slabs/${sl.id}/confirm`);
    const ok = await api("admin", "POST", `/payroll/runs/${run.body.id}/approve`);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    // a school batch that started on 10 Jan, its fee due on the start day and unpaid
    const c = (await api("admin", "POST", "/school/courses", { code: "BB-9", name: "Barista Basic", fee: 10000, lengthDays: 20 })).body;
    const b = (await api("admin", "POST", "/school/batches", { courseId: c.id, name: "Magh", startDate: "2027-01-10" })).body;
    const adm = await api("barista", "POST", "/school/enrolments", { batchId: b.id, newStudent: { name: "Kiran" } });
    expect(adm.status, JSON.stringify(adm.body)).toBe(201);
    clearOwnerCache(true);
    const s = await summary("admin");
    const by = (code: string) => s.attention.find((a: any) => a.code === code);
    expect(by("A5")?.text).toMatch(/TDS for Poush 2083 to deposit: Rs\. 200\.00/); // Ram: 20,000 x 7 = 1,40,000 a year, 1% / 7; Sita in SSF: first slab waived
    expect(by("A6")?.text).toMatch(/VAT return for Poush 2083 not filed/);
    expect(by("A7")?.text).toMatch(/SSF for Poush 2083 to deposit/);
    expect(by("A8")).toBeUndefined();
    expect(by("A10")?.text).toMatch(/Course fees overdue/);
    expect(s.school).toMatchObject({ batchesRunning: 1 });
    expect(s.school.overdue).toBeGreaterThan(0);
    expect(await codes("acct")).toEqual(expect.arrayContaining(["A5", "A6", "A7", "A10"]));
    expect(await codes("barista")).toEqual(["A10"]);
    const sup = await codes("super");
    for (const code of ["A5", "A6", "A7", "A8", "A10"]) expect(sup).not.toContain(code);
    expect(JSON.stringify(await summary("super"))).not.toMatch(/Ram|Sita|SSF|payroll/i);
  }, 120000);
});

describe("the daily summary email", () => {
  it("the secret is required; without an address it is skipped; the body has the figures and no salary detail", async () => {
    process.env.CRON_SECRET = "s3cret";
    expect((await fetch(`${base}/alerts/daily-summary?secret=wrong`)).status).toBe(403);
    delete process.env.ADMIN_ALERT_EMAIL;
    expect(await (await fetch(`${base}/alerts/daily-summary?secret=s3cret`)).json()).toMatchObject({ skipped: true });
    process.env.ADMIN_ALERT_EMAIL = "owner@example.com";
    expect(await (await fetch(`${base}/alerts/daily-summary?secret=s3cret`)).json()).toMatchObject({ sent: true });
    // small-hardening-2: Resend refusing it is "not sent" (502), and the answer names neither the address nor the key
    const { mailDeps } = await import("../lib/mail");
    const spy = vi.spyOn(mailDeps, "send").mockResolvedValue({ error: { name: "validation_error", statusCode: 403, message: "You can only send testing emails to owner@example.com" } } as any);
    const refused = await fetch(`${base}/alerts/daily-summary?secret=s3cret`);
    const rb = await refused.text();
    expect(refused.status).toBe(502);
    expect(JSON.parse(rb)).toMatchObject({ sent: false, reason: "refused", error: "The daily summary email was not sent: the email service refused it." });
    expect(rb).not.toContain("owner@example.com");
    spy.mockRestore();
    const html = dailySummaryHtml(await summary("admin"));
    const sum = await summary("admin");
    expect(html).toContain(`Rs. ${sum.owedToLhc.total.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`); // today's sales are a new day by now
    expect(html).toMatch(/Needs attention.*not posted/s);
    expect(html).not.toMatch(/salary|payslip/i);
    expect(html).toContain("Sent by SulimhaDesk");
  });
});

describe("hardening", () => {
  it("7.1: /accounts/customers refuses the head chef; the till (staff) gets no phone numbers", async () => {
    expect((await api("chef", "GET", "/accounts/customers?search=Asha")).status).toBe(403);
    const staff = (await api("staff", "GET", "/accounts/customers?search=Asha")).body;
    expect(staff[0]).toMatchObject({ name: "Asha Credit" });
    expect(staff[0].phone).toBeUndefined();
    expect((await api("acct", "GET", "/accounts/customers?search=Asha")).body[0].phone).toBe("9800000099");
  });

  it("7.3: TDS above the default rate asks to confirm, then saves as typed", async () => {
    const orderId = (await ctx.db.select().from(ordersTable)).find((o: any) => o.paymentMethod === "credit")!.id;
    const body = { customerId: custId, mode: "bank", bankAccount: "nabil", amount: 300, tdsAmount: 100, tdsReference: "eTDS-9", allocations: [{ orderId, amount: 400 }] };
    const warn = await api("acct", "POST", "/receipts", body);
    expect(warn.status).toBe(409);
    expect(warn.body.error).toMatch(/more than the default 15(\.00)?% .*Save it as typed/);
    expect((await api("acct", "POST", "/receipts", { ...body, confirmTdsAbove: true })).status).toBe(201);
  });
});

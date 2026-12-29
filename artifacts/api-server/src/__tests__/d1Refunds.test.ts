// D1 (owner, rehearsal 1, 2026-12-07): cancelling or crediting a paid cash bill asks where the refund came from (today's
// drawer, or the owner's pocket) and records it on the drawer, so the drawer and the cash account (1100) stay equal; the
// month close checks the cash against the drawer and blocks unless the admin closes with a reason.
// Rehearsal 1 found: a cancelled cash bill took Rs 620 off 1100 while the drawer still counted it, and the month closed.
// (orders here repeat on one table on purpose: confirmDuplicate skips the POS duplicate warning, orderDuplicates.test.ts)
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

import { usersTable, menuItemsTable, menuCategoriesTable, cafeTablesTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

// These tests check results, not speed: many real requests each, slow only when the machine is loaded. 20 s (10 s for a hook)
// failed them under a full run; a real hang still fails, after two or three minutes.
vi.setConfig({ testTimeout: 120000, hookTimeout: 180000 });
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
let sign: () => void = () => {};
const setNow = (day: string, hh = "06:00") => { vi.setSystemTime(new Date(`${day}T${hh}:00Z`)); sign(); };
const r2 = (n: number) => Math.round(n * 100) / 100;
const ids: Record<string, number> = {};
async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
async function sale(qty: number, pay: [string, number][] | "cash") {
  const o = (await api("staff", "POST", "/orders", { tableId: ids.t1, confirmDuplicate: true, items: [{ menuItemId: ids.latte, quantity: qty }] })).body;
  const total = Number(o.totalAmount);
  const payments = pay === "cash" ? [{ mode: "cash", amount: total }] : pay.map(([m, a]) => ({ mode: m, amount: a === 0 ? r2(total - pay.reduce((t, [, x]) => t + x, 0)) : a }));
  const p = await api("staff", "PATCH", `/orders/${o.id}/payment`, { paymentStatus: "paid", payments });
  expect(p.status, JSON.stringify(p.body)).toBe(200);
  return o.id as number;
}
const drawer = async (day: string) => (await api("supervisor", "GET", `/cash/day?date=${day}`)).body;
const cash1100 = async (to: string) => Number(((await ctx.client.query(`SELECT COALESCE(SUM(l.debit - l.credit), 0) AS n FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE l.account_code = '1100' AND e.entry_date <= '${to}'`)).rows[0] as any).n);
async function post(day: string) { const r = await api("accountant", "POST", `/gl/days/${day}/post`, { note: "test" }); expect(r.status, JSON.stringify(r.body)).toBe(201); return r.body; }

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  ctx = await freshDb();
  const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
  for (const f of readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f)).sort()) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  const users: [string, number][] = [];
  for (const role of ["admin", "accountant", "supervisor", "staff"]) { const [u] = await ctx.db.insert(usersTable).values({ username: role, passwordHash: "x", role }).returning(); users.push([role, u.id]); }
  sign = () => { for (const [role, id] of users) tokens[role] = signToken({ id, username: role, role, tokenVersion: 0 }); };
  setNow("2026-12-16", "02:00");
  const [coffee] = await ctx.db.insert(menuCategoriesTable).values({ name: "Coffee", revenueKind: "beverage" }).returning();
  [{ id: ids.latte }] = await ctx.db.insert(menuItemsTable).values({ name: "Latte", price: "100", categoryId: coffee.id }).returning();
  [{ id: ids.t1 }] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 1, name: "Table 1", token: "tok1" }).returning();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  // the opening (typed, on the start day before any sale): the drawer float
  await api("admin", "POST", "/gl/opening/lines", { accountCode: "1100", debit: 5000, memo: "Float" });
  expect((await api("admin", "POST", "/gl/opening/confirm")).status).toBe(200);
}, 300000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("D1: a refund of a paid cash bill says where it came from, and the drawer and 1100 stay equal", () => {
  it("16 Dec: four bills paid in cash (one split with QR); the drawer closes as counted; the day posts", async () => {
    setNow("2026-12-16", "04:00");
    await api("supervisor", "POST", "/cash/open", { date: "2026-12-16", openingBalance: 5000 });
    ids.A = await sale(5, "cash"); ids.B = await sale(3, "cash"); ids.C = await sale(4, "cash"); ids.D = await sale(3, [["cash", 200], ["nabil_qr", 0]]);
    const d = await drawer("2026-12-16");
    expect(d.expected).toBe(6400); // 5000 + 500 + 300 + 400 + 200
    await api("supervisor", "POST", "/cash/close", { date: "2026-12-16", counted: 6400 });
    setNow("2026-12-17", "03:00");
    await post("2026-12-16");
    expect(await cash1100("2026-12-16")).toBe(6400);
  });

  it("17 Dec: every refund asks where it came from; each kind moves the drawer as it should; guards hold", async () => {
    setNow("2026-12-17", "04:00");
    // the drawer must be open to record a refund on it
    expect((await api("admin", "PATCH", `/orders/${ids.A}/cancel`, { reason: "test", refundFrom: "drawer" })).body.error).toMatch(/Open today's cash drawer \(2026-12-17\) first/);
    await api("supervisor", "POST", "/cash/open", { date: "2026-12-17", openingBalance: 6400 });
    // Owner, 2026-12-10: a paid bill needs a reason; a blank one is refused before anything else
    expect((await api("admin", "PATCH", `/orders/${ids.A}/cancel`, { refundFrom: "drawer", reason: "  " })).body).toMatchObject({ needsReason: true, error: "Say why this paid bill is cancelled." })
    const ask = await api("admin", "PATCH", `/orders/${ids.A}/cancel`, { reason: "test" });
    expect(ask.status).toBe(400);
    expect(ask.body).toMatchObject({ needsRefundFrom: true, cash: 500 });
    expect(ask.body.error).toMatch(/paid Rs\. 500\.00 in cash\. Say where the refund came from: today's drawer or the owner's pocket/);
    expect((await api("admin", "PATCH", `/orders/${ids.A}/cancel`, { refundFrom: "drawer", reason: "guest complained" })).status).toBe(200); // drawer -500
    // the reason follows the VAT book's prefix on the correction, and lands on the drawer refund and the audit log
    const q1 = async (q: string) => (await ctx.client.query(q)).rows[0] as any;
    expect((await q1(`SELECT reason FROM order_corrections WHERE original_order_id = ${ids.A}`)).reason).toBe("Order cancelled after payment — full refund — guest complained");
    expect((await q1(`SELECT detail FROM audit_log WHERE action = 'order_cancelled' AND ref LIKE 'order #${ids.A}%'`)).detail).toBe("paid Rs. 500.00: guest complained");
    expect((await api("admin", "PATCH", `/orders/${ids.B}/cancel`, { reason: "test", refundFrom: "owner" })).status).toBe(200);                         // drawer 0
    ids.E = await sale(2, "cash"); ids.F = await sale(1, "cash");                                                                           // paid today
    expect((await api("admin", "PATCH", `/orders/${ids.E}/cancel`, { reason: "test", refundFrom: "drawer" })).status).toBe(200);                         // its sale is gone: 0
    expect((await api("admin", "PATCH", `/orders/${ids.F}/cancel`, { reason: "test", refundFrom: "owner" })).status).toBe(200);                          // the cash stays: +100
    // credits: part refunds of a bill that stays paid
    expect((await api("admin", "POST", `/orders/${ids.C}/corrections`, { correctionType: "credit", amount: 100, reason: "one cold latte" })).body.needsRefundFrom).toBe(true);
    expect((await api("admin", "POST", `/orders/${ids.C}/corrections`, { correctionType: "credit", amount: 100, reason: "one cold latte", refundFrom: "drawer" })).status).toBe(201); // -100
    expect((await api("admin", "POST", `/orders/${ids.C}/corrections`, { correctionType: "credit", amount: 301, reason: "too much", refundFrom: "drawer" })).body.error).toMatch(/Only Rs\. 300\.00 of this bill's cash is left to refund/);
    expect((await api("admin", "POST", `/orders/${ids.D}/corrections`, { correctionType: "credit", amount: 50, reason: "wrong milk", refundFrom: "owner" })).status).toBe(201); // 0
    const d = await drawer("2026-12-17");
    expect(d.refunds).toBe(-500); // -500 (A) + 0 (B) + 0 (E) + 100 (F) - 100 (C) + 0 (D)
    expect(d.expected).toBe(5900);
    const refundIds = d.movements.map((m: any) => [m.kind, Number(m.amount), m.accountCode]);
    expect(refundIds).toEqual([["refund", 500, null], ["refund_owner", 300, null], ["refund_noted", 200, null], ["refund_owner_in", 100, null], ["refund", 100, "4900"], ["refund_owner", 50, "4900"]]);
    expect((await api("supervisor", "POST", `/cash/movements/${d.movements[0].id}/void`, { reason: "x" })).body.error).toMatch(/cannot be voided on its own/);
    await api("supervisor", "POST", "/cash/close", { date: "2026-12-17", counted: 5900 });
  });

  it("18 Dec: 17 Dec posts; 1100 equals the drawer's count; each refund posts as it should", async () => {
    setNow("2026-12-18", "03:00");
    const rv = (await api("accountant", "GET", "/gl/days/2026-12-17")).body;
    const cashCheck = rv.reconciliation.find((c: any) => c.check === "Cash at the close (1100)");
    expect(cashCheck).toMatchObject({ ledger: 5900, operational: 5900, ok: true });
    // rehearsal 1C: the day's own cash movement agrees too (the cancels' reversals are late items, their refunds today's)
    expect(rv.reconciliation.find((c: any) => c.check === "Cash movement for the day (1100)")).toMatchObject({ ledger: -500, operational: -500, ok: true });
    await post("2026-12-17");
    expect(await cash1100("2026-12-17")).toBe(5900);
    const lines = (await ctx.client.query(`SELECT e.kind, e.source_type, string_agg(l.account_code || ':' || (l.debit - l.credit), ' ' ORDER BY l.account_code) AS ls FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id
      WHERE e.entry_date = '2026-12-17' AND e.source_type IN ('order', 'cash_movement') GROUP BY e.id ORDER BY e.id`)).rows.map((r: any) => `${r.kind} ${r.source_type} ${r.ls}`);
    expect(lines).toEqual([
      "reverse order 1100:-500.00 4010:500.00",       // A's sale reversed (the refund came from the drawer)
      "reverse order 1100:-300.00 4010:300.00",       // B's sale reversed ...
      "post cash_movement 1100:300.00 3000:-300.00",  // ... and the owner's money put back in
      "post cash_movement 1100:100.00 3000:-100.00",  // F (paid and cancelled today): its cash stays, paid by the owner
      "post cash_movement 1100:-100.00 4900:100.00",  // C credited 100 from the drawer
      "post cash_movement 3000:-50.00 4900:50.00",    // D credited 50 by the owner
    ]);
  });

  it("the month close: cash agrees and it closes; with a difference only the admin closes it, with a reason", async () => {
    const { reviewMonth, closeMonth } = await import("../lib/monthClose");
    setNow("2027-01-20", "03:00");
    const days = (await api("accountant", "GET", "/gl/days")).body.days.filter((d: any) => d.status === "not posted" && d.day <= "2027-01-14").map((d: any) => d.day).sort();
    for (const d of days) await post(d);
    let rv = await reviewMonth(2083, 9);
    expect(rv.blockers).toEqual([]);
    expect(rv.checks.find((c: any) => c.check === "Cash at the month end (1100)")).toMatchObject({ ledger: 5900, operational: 5900, ok: true });
    // the drawer's last count is changed by Rs 20 (as if counted wrong): the books and the drawer now differ
    await ctx.client.exec(`UPDATE cash_days SET counted_closing = 5920 WHERE day = '2026-12-17'`);
    rv = await reviewMonth(2083, 9);
    expect(rv.checks.find((c: any) => c.check === "Cash at the month end (1100)")).toMatchObject({ ledger: 5900, operational: 5920, difference: -20, ok: false });
    const acc = await api("accountant", "POST", "/gl/months/2083/9/close", { note: "recount later" });
    expect(acc.status).toBe(400);
    expect(acc.body.error).toMatch(/Only the admin can close the month with this difference, with a reason/);
    expect((await api("admin", "POST", "/gl/months/2083/9/close", {})).body.error).toMatch(/Add the reason it is all right to close/);
    const ok = await api("admin", "POST", "/gl/months/2083/9/close", { note: "Rs 20 counted twice on 17 Dec; the cash is right" });
    expect(ok.status).toBe(201);
    expect(JSON.parse(ok.body.totals).cashAcknowledged).toMatchObject({ by: "admin", reason: "Rs 20 counted twice on 17 Dec; the cash is right", difference: -20 });
    const a = (await ctx.client.query(`SELECT action, detail FROM audit_log WHERE action = 'month_closed_with_cash_difference'`)).rows as any[];
    expect(a).toHaveLength(1);
    expect(a[0].detail).toMatch(/ledger 5900\.00, drawer 5920\.00: Rs 20 counted twice/);
    void closeMonth;
  });
});

// Rehearsal 1B (blocker): two KOTs on one table at the same moment lost one amount (the bill showed Rs 800 for Rs 1,200 of
// items) and repeated KOT numbers. PGlite (one connection) cannot reproduce that race: this test keeps the behaviour (every
// amount counts, every KOT is new); the race itself is proven on PostgreSQL (docs/golive/rehearsal-1b: before and after).
describe("KOTs on one table at the same moment", () => {
  it("five pairs of simultaneous KOTs on an open bill: its total equals its items, and the KOT numbers are 1 to 11", async () => {
    setNow("2027-01-21", "04:00");
    const first = (await api("staff", "POST", "/orders", { tableId: ids.t1, confirmDuplicate: true, items: [{ menuItemId: ids.latte, quantity: 1 }] })).body;
    for (let i = 0; i < 5; i++) {
      const pair = await Promise.all([1, 2].map(q => api(q === 1 ? "staff" : "supervisor", "POST", "/orders", { tableId: ids.t1, confirmDuplicate: true, items: [{ menuItemId: ids.latte, quantity: q }] })));
      for (const r of pair) { expect(r.status).toBe(201); expect(r.body.id).toBe(first.id); }
    }
    const row = (await ctx.client.query(`SELECT o.total_amount AS total, (SELECT SUM(subtotal) FROM order_items i WHERE i.order_id = o.id) AS items,
      (SELECT array_agg(DISTINCT kot_number ORDER BY kot_number) FROM order_items i WHERE i.order_id = o.id) AS kots FROM orders o WHERE o.id = ${first.id}`)).rows[0] as any;
    expect(Number(row.items)).toBe(1600); // 1 + 5 x (1 + 2) lattes at Rs 100
    expect(Number(row.total)).toBe(1600);
    expect(row.kots).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });
});

// Rehearsal 1C (blocker): with VAT on, a paid tax invoice cancelled from Orders (and a part refund with its VAT share) left the
// VAT sales book above the 2200 movement, so the month could not close and its VAT return could not be filed.
describe("VAT on: cancels and part refunds in the VAT sales book", () => {
  it("a same-day cancel is a nil line, a part refund a negative line; the book's VAT equals the 2200 movement", async () => {
    setNow("2027-01-21", "05:00");
    await api("admin", "PATCH", "/gl/settings", { vatNumber: "194139113", vatRegistration: { number: "194139113", registeredOn: "2026-12-01" }, vatStartDate: "2027-01-22" });
    const rate = (await api("accountant", "GET", "/gl/tax-rates")).body.find((r: any) => r.tax === "vat");
    await api("accountant", "POST", `/gl/tax-rates/${rate.id}/confirm`);
    expect((await api("admin", "PATCH", "/gl/settings", { vatEnabled: true, confirmText: "SWITCH ON VAT" })).status).toBe(200);
    setNow("2027-01-22", "04:00");
    // the bill paid on the 21st is still open on table 1 (the KOT test): it is paid in full first
    const open = (await ctx.client.query(`SELECT id FROM orders WHERE payment_status = 'pending'`)).rows as any[];
    for (const o of open) await api("admin", "PATCH", `/orders/${o.id}/cancel`, { reason: "test bill" });
    await api("supervisor", "POST", "/cash/open", { date: "2027-01-22", openingBalance: 5900 });
    const vatSale = async (qty: number) => {
      const o = (await api("staff", "POST", "/orders", { tableId: ids.t1, confirmDuplicate: true, items: [{ menuItemId: ids.latte, quantity: qty }] })).body;
      const total = Math.round(qty * 100 * 1.13 * 100) / 100;
      const p = await api("staff", "PATCH", `/orders/${o.id}/payment`, { paymentStatus: "paid", payments: [{ mode: "cash", amount: total }] });
      expect(p.status, JSON.stringify(p.body)).toBe(200);
      return o.id as number;
    };
    const keep = await vatSale(2), cancel = await vatSale(3), part = await vatSale(4);
    expect((await api("admin", "PATCH", `/orders/${cancel}/cancel`, { reason: "test", refundFrom: "drawer" })).status).toBe(200);
    expect((await api("admin", "POST", `/orders/${part}/corrections`, { correctionType: "credit", amount: 113, reason: "one latte", refundFrom: "drawer" })).status).toBe(201);
    const d = (await api("supervisor", "GET", "/cash/day?date=2027-01-22")).body;
    await api("supervisor", "POST", "/cash/close", { date: "2027-01-22", counted: d.expected });
    setNow("2027-01-23", "03:00");
    for (const d of (await api("accountant", "GET", "/gl/days")).body.days.filter((x: any) => x.status === "not posted" && x.day <= "2027-01-22").map((x: any) => x.day).sort()) await post(d);
    const { salesBook } = await import("../lib/reports/vatReturn");
    const book = await salesBook("2027-01-15", "2027-02-12");
    const bookVat = Math.round(book.reduce((t, l) => t + l.vat, 0) * 100) / 100;
    const led = Number(((await ctx.client.query(`SELECT COALESCE(SUM(l.credit - l.debit), 0) AS n FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE l.account_code = '2200' AND e.entry_date BETWEEN '2027-01-15' AND '2027-02-12'`)).rows[0] as any).n);
    expect(book.find(l => l.note === "cancelled")?.vat).toBe(0);       // the cancelled invoice: nil
    expect(book.find(l => l.kind === "refund")).toMatchObject({ vat: -13, taxable: -100, total: -113 });
    expect(bookVat).toBe(26 + 52 - 13);                                 // the kept bill, the part-refunded bill less its refund
    expect(bookVat).toBe(led);
    void keep;
  });
});

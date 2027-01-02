// fix-refund-twice (2026-12-29, migration 083): the same money request arriving twice counts once. For every action: two at
// once, a later retry, a second real one (a new number), and an older till that sends no number (works as before). Also the
// refund of a bill already refunded in full, which is refused.
// The real clock, so on a real PostgreSQL (pnpm test:pg) the requests run on separate connections at the same time.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});
// some 600 requests in half a minute: the general limit per login is not what is tested here
vi.mock("../middlewares/rateLimit", async (importOriginal) => ({ ...await importOriginal<object>(), generalRateLimiter: (_q: unknown, _s: unknown, next: () => void) => next() }));
vi.mock("resend", () => ({ Resend: class { emails = { send: async () => ({ id: "test" }) }; } }));

import { usersTable, ordersTable, orderItemsTable, orderPaymentsTable, loyaltyCustomersTable, cafeTablesTable, menuItemsTable, inventoryItemsTable, cashDaysTable, employeesTable, payrollRunsTable, payslipsTable } from "@workspace/db";
import { nepalDay } from "../lib/ledgerData";
import { bsYearMonthOf } from "../lib/fiscal";
import { freshDb } from "./pgliteDb";

const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
const TODAY = nepalDay(new Date());
const dayAfter = (n: number) => new Date(Date.parse(`${TODAY}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const ym = bsYearMonthOf(TODAY), MONTH = `${ym.year}-${ym.month}`;
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "", latte = 0, rice = 0, dairy = 0, ram = 0;
const tokens: Record<string, string> = {}, T: number[] = [], rooms: number[] = [];

async function api(method: string, path: string, body?: unknown, who = "admin") {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
const ok = async (method: string, path: string, body?: unknown) => { const r = await api(method, path, body); expect(r.status, `${path}: ${JSON.stringify(r.body)}`).toBeLessThan(300); return r.body; };
const num = async (q: string) => Number(((await ctx.client.query<any>(q)) as any).rows[0].n);
const rows = (table: string, where = "true") => num(`SELECT count(*) AS n FROM ${table} WHERE ${where}`);

type Pay = [string, number][];
async function bill(tableId: number | null, qty: number, pay: Pay = [], customerId: number | null = null) {
  const paid = pay.length > 0, total = String(250 * qty);
  const [o] = await ctx.db.insert(ordersTable).values({ tableId, totalAmount: total, paymentMethod: pay.length > 1 ? "split" : pay[0]?.[0] ?? "cash", paymentStatus: paid ? "paid" : "pending", orderStatus: paid ? "completed" : "pending",
    loyaltyCustomerId: customerId, paidAt: paid ? new Date() : null, invoiceNumber: paid ? `T-${randomUUID().slice(0, 8)}` : null, createdBy: "staff" } as any).returning();
  const [i] = await ctx.db.insert(orderItemsTable).values({ orderId: o.id, menuItemId: latte, quantity: qty, unitPrice: "250", subtotal: total, kotNumber: 1 } as any).returning();
  for (const [mode, amount] of pay) await ctx.db.insert(orderPaymentsTable).values({ orderId: o.id, mode, amount: String(amount), paidAt: new Date() } as any);
  return { id: o.id as number, itemId: i.id as number };
}
const booking = async (room: number) => (await ok("POST", "/hotel/reservations", { tableId: rooms[room], guestName: `Guest ${room}`, arrival: TODAY, departure: dayAfter(1), adults: 1, rate: 5000 })).id as number;

beforeAll(async () => {
  ctx = await freshDb();
  for (const f of readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f) && f >= "013" && f < "019").sort()) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  for (const [i, name] of ["103", "104", "105"].entries()) rooms.push((await ctx.db.insert(cafeTablesTable).values({ tableNumber: 100 + i, name, token: `r${name}`, isRoom: true } as any).returning())[0].id);
  for (const f of readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f) && f >= "019").sort()) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const role of ["admin", "accountant"]) {
    const [u] = await ctx.db.insert(usersTable).values({ username: role, passwordHash: "x", role }).returning();
    tokens[role] = signToken({ id: u.id, username: role, role, tokenVersion: 0 });
  }
  for (const n of [1, 2]) T.push((await ctx.db.insert(cafeTablesTable).values({ tableNumber: n, name: `T${n}`, token: `t${n}`, isOccupied: true } as any).returning())[0].id);
  [{ id: latte }] = await ctx.db.insert(menuItemsTable).values({ name: "Latte", price: "250" } as any).returning();
  [{ id: rice }] = await ctx.db.insert(inventoryItemsTable).values({ name: "Rice", unit: "kg", department: "kitchen", currentStock: "0" } as any).returning();
  [{ id: ram }] = await ctx.db.insert(loyaltyCustomersTable).values({ name: "Ram", phone: "9800000001", email: "ram@example.com" } as any).returning();
  await ctx.db.insert(cashDaysTable).values({ day: TODAY, openingBalance: "500000", status: "open", openedBy: "admin" } as any);
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  dairy = (await ok("POST", "/suppliers", { name: "Dairy Co", pan: "123456789", creditDays: 15 })).id;
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); }, 120000);

// One action: its request (the payload an older till sends; the number is added by the test) and how many times it counted.
type Action = { name: string; prepare: () => Promise<{ method?: string; path: string; body: Record<string, unknown>; count: () => Promise<number>; before?: () => Promise<unknown> }> };
const purchase = async (lines = 20) => { const b = await ok("POST", "/purchase-bills", { supplierId: dairy, pan: "123456789", billNumber: `B-${randomUUID().slice(0, 6)}`, billDate: TODAY, terms: "credit", creditDays: 15, lines: [{ inventoryItemId: rice, quantity: lines, amount: 100 * lines, priceConfirmed: true }] }); return b.id as number; };
let student: any;
const admission = async () => {
  if (student) return student;
  const c = await ok("POST", "/school/courses", { code: "BB-1", name: "Barista Basic", fee: 30000, lengthDays: 20 });
  const b = await ok("POST", "/school/batches", { courseId: c.id, name: "Next", startDate: dayAfter(10) });
  return student = await ok("POST", "/school/enrolments", { batchId: b.id, newStudent: { name: "Sita" } });
};

const ACTIONS: Action[] = [
  { name: "a part refund of a paid cash bill", prepare: async () => { const b = await bill(null, 10, [["cash", 2500]]);
    return { path: `/orders/${b.id}/corrections`, body: { correctionType: "credit", amount: 100, reason: "cold", refundFrom: "drawer" }, count: async () => { const n = await rows("order_corrections", `original_order_id = ${b.id}`); expect(await rows("cash_movements", `reference = 'order:${b.id}'`)).toBe(n); return n; } }; } },
  { name: "a part refund to a card", prepare: async () => { const b = await bill(null, 10, [["card_nabil", 2500]]);
    return { path: `/orders/${b.id}/corrections`, body: { correctionType: "credit", amount: 100, reason: "cold", refundMethod: "machine" }, count: async () => { const n = await rows("order_corrections", `original_order_id = ${b.id}`); expect(await rows("card_refunds", `order_id = ${b.id}`)).toBe(n); return n; } }; } },
  { name: "a part credit note", prepare: async () => { const b = await bill(null, 10, [["credit", 2500]], ram);
    return { path: "/credit-notes", body: { orderId: b.id, reason: "one was cold", lines: [{ orderItemId: b.itemId, quantity: 1 }] }, count: () => rows("credit_notes", `order_id = ${b.id}`) }; } },
  // the count is real changes: the payment is put back to cash before each real change, so a second real one has something to change
  { name: "a payment method change", prepare: async () => { const b = await bill(null, 10, [["cash", 2500]]), pay = await num(`SELECT id AS n FROM order_payments WHERE order_id = ${b.id}`);
    return { path: `/orders/${b.id}/payment-method`, body: { paymentId: pay, from: "cash", to: "nabil_qr", reason: "wrong button" }, count: () => rows("payment_method_changes", `order_id = ${b.id}`), before: () => ctx.client.exec(`UPDATE order_payments SET mode = 'cash' WHERE id = ${pay}`) }; } },
  { name: "an advance receipt", prepare: async () => ({ path: "/receipts", body: { customerId: ram, amount: 700, mode: "cash", allocations: [] }, count: () => rows("customer_receipts", "amount = 700") }) },
  { name: "a part debit note", prepare: async () => { const id = await purchase(); const line = (await ok("GET", `/purchase-bills/${id}`)).items[0].id;
    return { path: "/debit-notes", body: { billId: id, noteDate: TODAY, reason: "damp", lines: [{ billItemId: line, quantity: 1 }] }, count: () => rows("debit_notes", `bill_id = ${id}`) }; } },
  { name: "a supplier advance", prepare: async () => ({ path: "/supplier-payments", body: { supplierId: dairy, paymentDate: TODAY, amount: 300, paidVia: "drawer", allocations: [] }, count: () => rows("supplier_payments", "amount = 300") }) },
  { name: "a petty cash payout", prepare: async () => ({ path: "/cash/payout", body: { date: TODAY, amount: 111, category: "Dishwashing and cleaning supplies", description: "soap" }, count: () => rows("expenses", "amount = 111") }) },
  { name: "a cash movement", prepare: async () => ({ path: "/cash/movements", body: { date: TODAY, kind: "owner_draw", amount: 222, description: "owner" }, count: () => rows("cash_movements", "amount = 222") }) },
  { name: "an expense", prepare: async () => ({ path: "/expenses", body: { type: "indirect", category: "Other administrative and operational", paymentMethod: "cheque", bankAccount: "hbl", amount: 333, expenseDate: TODAY, billNumber: "X-1" }, count: () => rows("expenses", "amount = 333") }) },
  { name: "a TDS deposit", prepare: async () => {
    await ctx.db.insert(employeesTable).values({ code: "E1", name: "Asha", joinDate: "2026-01-01", department: "service", createdBy: "x" } as any).onConflictDoNothing();
    await ctx.client.query(`INSERT INTO expenses (expense_date, type, category, amount, payment_method, bank_account, bill_type, supplier_pan, tds_type, tds_rate, tds_amount, created_by) VALUES ('${TODAY}', 'indirect', 'Other administrative and operational', 10000, 'cheque', 'hbl', 'pan', '600000013', 'service_pan', 15, 1500, 'x')`);
    return { path: "/tax-payments", body: { kind: "tds_deposit", month: MONTH, paymentDate: TODAY, bankAccount: "nabil", amount: 10 }, count: () => rows("tax_payments", "kind = 'tds_deposit'") }; } },
  { name: "an SSF deposit", prepare: async () => {
    const [r] = await ctx.db.insert(payrollRunsTable).values({ bsYear: ym.year, bsMonth: ym.month, fromDay: TODAY, toDay: TODAY, status: "approved", approvedBy: "x", createdBy: "x" } as any).returning();
    await ctx.db.insert(payslipsTable).values({ runId: r.id, employeeId: 1, department: "service", daysInMonth: 30, daysEmployed: "30", ssfEmployee: "1100", ssfEmployer: "2000" } as any);
    return { path: "/tax-payments", body: { kind: "ssf_deposit", month: MONTH, paymentDate: TODAY, bankAccount: "nabil", amount: 10 }, count: () => rows("tax_payments", "kind = 'ssf_deposit'") }; } },
  { name: "a hotel deposit", prepare: async () => { const id = await booking(0);
    return { path: `/hotel/reservations/${id}/payments`, body: { kind: "deposit", mode: "cash", amount: 500 }, count: () => rows("hotel_payments", `reservation_id = ${id}`) }; } },
  { name: "a part refund of a hotel deposit", prepare: async () => { const id = await booking(1); await ok("POST", `/hotel/reservations/${id}/payments`, { kind: "deposit", mode: "cash", amount: 5000 });
    return { path: `/hotel/reservations/${id}/refund`, body: { mode: "cash", amount: 100, reason: "shorter stay" }, count: () => rows("hotel_payments", `reservation_id = ${id} AND kind = 'refund'`) }; } },
  { name: "part of a hotel deposit kept", prepare: async () => { const id = await booking(2); await ok("POST", `/hotel/reservations/${id}/payments`, { kind: "deposit", mode: "cash", amount: 5000 }); await ok("POST", `/hotel/reservations/${id}/cancel`, { reason: "plans changed" });
    return { path: `/hotel/reservations/${id}/forfeit`, body: { amount: 100, reason: "late cancel" }, count: () => rows("hotel_payments", `reservation_id = ${id} AND kind = 'forfeit'`) }; } },
  { name: "a part hotel credit note", prepare: async () => { await ctx.client.exec(`UPDATE hotel_settings SET sulimha_go_live_date = '${TODAY}' WHERE id = 1`); // before it an invoice is a test and takes no credit note
    const id = await booking(2); const inv = await ok("POST", `/hotel/reservations/${id}/invoice`, {});
    const line = await num(`SELECT min(id) AS n FROM hotel_invoice_lines WHERE invoice_id = ${inv.id}`);
    return { path: `/hotel/invoices/${inv.id}/credit-notes`, body: { reason: "noise", lines: [{ lineId: line, amount: 100 }] }, count: () => rows("hotel_credit_notes", `invoice_id = ${inv.id}`) }; } },
  { name: "a part fee discount", prepare: async () => { const e = await admission();
    return { path: `/school/enrolments/${e.id}/adjust`, body: { fee: 100, reason: "friend" }, count: () => rows("fee_credit_notes") }; } },
  { name: "a school part refund", prepare: async () => { const e = await admission(); const r = await ok("POST", "/receipts", { customerId: e.customerId, amount: 9000, mode: "bank", bankAccount: "nabil", allocations: [] });
    return { path: "/school/refunds", body: { receiptId: r.id, amount: 100, paidVia: "drawer", reason: "overpaid" }, count: () => rows("fee_refunds") }; } },
];

describe("migration 083", () => {
  it("runs again without a change, on a database that has it", async () => {
    const sql = readFileSync(dir + readdirSync(dir).find(f => f.startsWith("083_")), "utf8");
    await ctx.client.exec(sql); await ctx.client.exec(sql);
    expect(await rows("pg_indexes", "tablename = 'action_requests' AND indexdef LIKE 'CREATE UNIQUE INDEX%(action, request_id)'")).toBe(1);
  });
});

describe.each(ACTIONS)("$name", ({ prepare }) => {
  let a: Awaited<ReturnType<Action["prepare"]>>;
  const send = (requestId?: string, extra: object = {}) => api(a.method ?? "POST", a.path, { ...a.body, ...extra, ...(requestId ? { requestId } : {}) });
  const fresh = async () => { await a.before?.(); }; // before each real change, never between a request and its repeat
  beforeAll(async () => { a = await prepare(); });

  it("two at once with one number count once, and both get the same answer (5 rounds)", async () => {
    for (let round = 0; round < 5; round++) {
      const n = await a.count(), id = randomUUID();
      await fresh();
      const [x, y] = await Promise.all([send(id), send(id)]);
      expect(await a.count(), `round ${round}: ${JSON.stringify([x, y])}`).toBe(n + 1);
      expect(x.status).toBeLessThan(300);
      expect(y.status).toBe(x.status);
      expect(y.body).toEqual(x.body);
    }
  });
  it("a retry gets the first answer and changes nothing; a second real one with a new number counts", async () => {
    const n = await a.count(), id = randomUUID();
    await fresh();
    const first = await send(id);
    expect(first.status, JSON.stringify(first.body)).toBeLessThan(300);
    expect(await send(id)).toEqual(first);
    expect(await a.count()).toBe(n + 1);
    await fresh();
    const second = await send(randomUUID());
    expect(second.status, JSON.stringify(second.body)).toBeLessThan(300);
    expect(second.body).not.toEqual(first.body);
    expect(await a.count()).toBe(n + 2);
  });
  it("an older till sends no number: each request counts, as before, and nothing is kept about it", async () => {
    const n = await a.count(), kept = await rows("action_requests");
    for (const _ of [1, 2]) { await fresh(); const r = await send(); expect(r.status, JSON.stringify(r.body)).toBeLessThan(300); }
    expect(await a.count()).toBe(n + 2);
    expect(await rows("action_requests")).toBe(kept);
  });
  it("the same number with other details is refused, and changes nothing", async () => {
    const n = await a.count(), id = randomUUID();
    await fresh();
    await send(id);
    const field = "reason" in a.body ? "reason" : "reference" in a.body ? "reference" : "amount";
    const r = await send(id, { [field]: field === "amount" ? 5 : "another" });
    expect(r).toMatchObject({ status: 409, body: { alreadySaved: true } });
    expect(await a.count()).toBe(n + 1);
  });
});

describe("moving a bill to another table", () => {
  const total = (id: number) => num(`SELECT total_amount AS n FROM orders WHERE id = ${id}`);
  const clear = () => ctx.client.exec("UPDATE orders SET order_status = 'cancelled', payment_status = 'cancelled' WHERE payment_status = 'pending'");
  const answered = (r: any) => ({ status: r.status, body: r.body });
  for (const withNumber of [true, false]) it(`a merge asked for twice at once adds the bill once (${withNumber ? "one number: the same answer" : "an older till: the second is refused"}; 10 rounds)`, async () => {
    for (let round = 0; round < 10; round++) {
      await clear();
      const from = await bill(T[0], 1), to = await bill(T[1], 2);
      const body = { tableId: T[1], ...(withNumber ? { requestId: randomUUID() } : {}) };
      const move = () => api("PATCH", `/orders/${from.id}/table`, body);
      const [x, y] = await Promise.all([move(), move()]);
      const said = JSON.stringify([x, y]);
      expect((await total(from.id)) + (await total(to.id)), said).toBe(750);
      expect(await num(`SELECT sum(oi.quantity) AS n FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.payment_status = 'pending'`), said).toBe(3);
      if (withNumber) { expect([x.status, y.status], said).toEqual([200, 200]); expect(answered(y)).toEqual(answered(x)); expect(answered(await move())).toEqual(answered(x)); }
      else expect([x.status, y.status].filter(s => s === 200).length, said).toBe(1);
    }
  });
  it("there and back again are two real moves", async () => {
    await clear();
    const o = await bill(T[0], 1);
    for (const t of [T[1], T[0], T[1]]) expect((await api("PATCH", `/orders/${o.id}/table`, { tableId: t, requestId: randomUUID() })).status).toBe(200);
    expect(await num(`SELECT table_id AS n FROM orders WHERE id = ${o.id}`)).toBe(T[1]);
  });
});

describe("a bill already refunded in full", () => {
  const refund = (id: number, body: object, requestId?: string) => api("POST", `/orders/${id}/corrections`, { correctionType: "credit", reason: "x", ...body, ...(requestId ? { requestId } : {}) });
  const recorded = async (id: number) => [await rows("order_corrections", `original_order_id = ${id}`), await rows("cash_movements", `reference = 'order:${id}'`), await rows("card_refunds", `order_id = ${id}`)];

  it("cash: the second full refund is refused, at once or later, from an older till or with a new number", async () => {
    const b = await bill(null, 2, [["cash", 500]]);
    const rs = await Promise.all([1, 2].map(() => refund(b.id, { amount: 500, refundFrom: "drawer" })));
    expect(rs.map(r => r.status).sort(), JSON.stringify(rs)).toEqual([201, 400]);
    expect(rs.find(r => r.status === 400)!.body).toMatchObject({ alreadyRefunded: true, error: "This bill is already refunded in full (Rs. 500.00). Nothing was recorded." });
    expect(await refund(b.id, { amount: 1, refundFrom: "drawer" }, randomUUID())).toMatchObject({ status: 400, body: { alreadyRefunded: true } });
    expect(await recorded(b.id)).toEqual([1, 1, 0]);
  });
  it("two part refunds reach the total, and the third is refused", async () => {
    const b = await bill(null, 2, [["cash", 500]]);
    for (const amount of [200, 300]) expect((await refund(b.id, { amount, refundFrom: "owner" }, randomUUID())).status).toBe(201);
    expect((await refund(b.id, { amount: 1, refundFrom: "owner" }, randomUUID())).body.alreadyRefunded).toBe(true);
    expect((await recorded(b.id))[0]).toBe(2);
  });
  it("card, and cash with card", async () => {
    const c = await bill(null, 2, [["card_hbl", 500]]);
    expect((await refund(c.id, { amount: 500, refundMethod: "machine" })).status).toBe(201);
    expect((await refund(c.id, { amount: 500, refundMethod: "machine" })).body.alreadyRefunded).toBe(true);
    const m = await bill(null, 2, [["cash", 200], ["card_hbl", 300]]);
    expect((await refund(m.id, { amount: 200, refundFrom: "drawer" })).status).toBe(201);
    expect((await refund(m.id, { amount: 300, refundMethod: "machine" })).status).toBe(201);
    expect((await refund(m.id, { amount: 1, refundMethod: "machine" })).body.alreadyRefunded).toBe(true);
    expect(await recorded(m.id)).toEqual([2, 1, 1]);
  });
  it("a cancelled bill", async () => {
    const b = await bill(null, 2, [["cash", 500]]);
    await ok("PATCH", `/orders/${b.id}/cancel`, { reason: "duplicate", refundFrom: "drawer" });
    const before = await recorded(b.id);
    expect((await refund(b.id, { amount: 500, refundFrom: "drawer" })).body).toMatchObject({ alreadyRefunded: true });
    expect(await recorded(b.id)).toEqual(before);
  });
});

describe("the request number", () => {
  const move = (body: object, who = "admin") => api("POST", "/cash/movements", { date: TODAY, kind: "owner_draw", description: "n", ...body }, who);
  it("a refused request leaves its number free: the corrected form is saved with it", async () => {
    const requestId = randomUUID();
    expect((await move({ amount: 0, requestId })).status).toBe(400);
    expect((await move({ amount: 31, requestId })).status).toBe(201);
    expect(await rows("cash_movements", "amount = 31")).toBe(1);
  });
  it("a failure part-way keeps neither the money nor the number", async () => {
    const requestId = randomUUID();
    await ctx.client.exec(`CREATE OR REPLACE FUNCTION t_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test failure'; END $$;
      CREATE TRIGGER t_fail BEFORE INSERT ON cash_movements FOR EACH ROW EXECUTE FUNCTION t_fail();`);
    try { expect((await move({ amount: 32, requestId })).status).toBe(500); } finally { await ctx.client.exec("DROP TRIGGER IF EXISTS t_fail ON cash_movements;"); }
    expect(await rows("action_requests", `request_id = '${requestId}'`)).toBe(0);
    expect((await move({ amount: 32, requestId })).status).toBe(201);
  });
  it("another person never gets the first one's answer", async () => {
    const requestId = randomUUID();
    expect((await move({ amount: 33, requestId })).status).toBe(201);
    const r = await move({ amount: 33, requestId }, "accountant");
    expect(r.status).toBe(409);
    expect(r.body.id).toBeUndefined();
  });
  it("a number that is not one (too short, not text) is ignored, as an older till's request", async () => {
    for (const requestId of ["", "abc", 12345678, null, { a: 1 }]) expect((await move({ amount: 34, requestId })).status).toBe(201);
    expect(await rows("cash_movements", "amount = 34")).toBe(5);
  });
  it("two older tills depositing the whole month's TDS or SSF at once: one is refused", async () => {
    for (const kind of ["tds_deposit", "ssf_deposit"]) {
      const rs = await Promise.all([1, 2].map(() => api("POST", "/tax-payments", { kind, month: MONTH, paymentDate: TODAY, bankAccount: "nabil" })));
      expect(rs.map(r => r.status).sort(), JSON.stringify(rs)).toEqual([201, 400]);
      expect(await num(`SELECT sum(amount) AS n FROM tax_payments WHERE kind = '${kind}'`)).toBe(kind === "tds_deposit" ? 1500 : 3100);
    }
  });
});

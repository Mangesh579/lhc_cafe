// Migration 086: a paid bill's payment method corrected from the Order Log. Who may, what may be changed, every refusal, the
// history, drawer, settlements, collections, prints and the report; two taps, two admins, and a change racing a settlement or
// a drawer close (the real clock: on a real PostgreSQL, pnpm test:pg, the requests run on separate connections).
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
vi.mock("../middlewares/rateLimit", async (importOriginal) => ({ ...await importOriginal<object>(), generalRateLimiter: (_q: unknown, _s: unknown, next: () => void) => next() }));
vi.mock("resend", () => ({ Resend: class { emails = { send: async () => ({ id: "test" }) }; } }));

import { usersTable, ordersTable, orderItemsTable, orderPaymentsTable, loyaltyCustomersTable, menuItemsTable, cashDaysTable, accessBundlesTable, accessBundleAreasTable, accessBundleActionsTable, roleBundlesTable } from "@workspace/db";
import { nepalDay, addDays } from "../lib/ledgerData";
import { bsYearMonthOf } from "../lib/fiscal";
import { ACTIONS, AREAS, SENSITIVE_ACTIONS } from "../lib/access";
import { freshDb } from "./pgliteDb";

const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
const FILE = "086_payment_method_changes.sql";
const TODAY = nepalDay(new Date()), YDAY = addDays(TODAY, -1);
const NOON = new Date(`${YDAY}T06:00:00Z`); // yesterday, 11:45 Nepal time
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "", latte = 0, ram = 0;
const tokens: Record<string, string> = {};

async function api(method: string, path: string, body?: unknown, who = "admin") {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
const q = async (s: string) => ((await ctx.client.query<any>(s)) as any).rows as any[];
const n = async (table: string, where = "true") => Number((await q(`SELECT count(*) AS n FROM ${table} WHERE ${where}`))[0].n);

type Bill = { id: number; pay: number[] };
async function bill(pay: [string, number][], more: Record<string, unknown> = {}, rows = true): Promise<Bill> {
  const total = pay.reduce((s, p) => s + p[1], 0);
  const [o] = await ctx.db.insert(ordersTable).values({ totalAmount: String(total), paymentMethod: pay.length > 1 ? "split" : pay[0][0], paymentStatus: "paid", orderStatus: "completed",
    paidAt: NOON, createdAt: NOON, invoiceNumber: `T-${randomUUID().slice(0, 8)}`, createdBy: "staff", ...more } as any).returning();
  await ctx.db.insert(orderItemsTable).values({ orderId: o.id, menuItemId: latte, quantity: 1, unitPrice: String(total), subtotal: String(total), kotNumber: 1 } as any);
  const ids: number[] = [];
  if (rows) for (const [mode, amount] of pay) ids.push((await ctx.db.insert(orderPaymentsTable).values({ orderId: o.id, mode, amount: String(amount), paidAt: NOON } as any).returning())[0].id);
  return { id: o.id, pay: ids };
}
const change = (b: Bill, from: string, to: string, more: Record<string, unknown> = {}, who = "admin") =>
  api("POST", `/orders/${b.id}/payment-method`, { paymentId: b.pay[0] ?? null, from, to, reason: "Wrong button pressed", ...more }, who);
const modes = async (b: Bill) => (await q(`SELECT mode FROM order_payments WHERE order_id = ${b.id} ORDER BY id`)).map(r => r.mode);
const summary = async (b: Bill) => (await q(`SELECT payment_method AS m FROM orders WHERE id = ${b.id}`))[0].m;
// refused: nothing changed, nothing kept
async function refused(b: Bill, from: string, to: string, why: RegExp, more: Record<string, unknown> = {}, status = 400) {
  const before = [await modes(b), await summary(b), await n("payment_method_changes")];
  const r = await change(b, from, to, { requestId: randomUUID(), ...more });
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  expect(r.body.error).toMatch(why);
  expect([await modes(b), await summary(b), await n("payment_method_changes")]).toEqual(before);
}
const settle = (machine: string, gross: number) => ctx.client.exec(`INSERT INTO settlements (machine, sales_day, bank_account, bills, gross, received, charge, charge_pct, settled_on, reference, created_by) VALUES ('${machine}', '${YDAY}', 'nabil', 1, ${gross}, ${gross}, 0, 0, '${TODAY}', 'R', 'x')`);
const drawer = (status: string) => ctx.client.exec(`UPDATE cash_days SET status = '${status}' WHERE day = '${YDAY}'`);
const unsettle = () => ctx.client.exec("UPDATE settlements SET status = 'void'");
const clearBills = () => ctx.client.exec("UPDATE orders SET payment_status = 'cancelled', order_status = 'cancelled' WHERE payment_status = 'paid'");

beforeAll(async () => {
  ctx = await freshDb();
  for (const f of readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f) && f >= "013").sort()) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const role of ["admin", "admin2", "accountant", "supervisor", "staff"]) {
    const [u] = await ctx.db.insert(usersTable).values({ username: role, passwordHash: "x", role: role === "admin2" ? "admin" : role }).returning();
    tokens[role] = signToken({ id: u.id, username: role, role: u.role, tokenVersion: 0 });
  }
  [{ id: latte }] = await ctx.db.insert(menuItemsTable).values({ name: "Latte", price: "250" } as any).returning();
  [{ id: ram }] = await ctx.db.insert(loyaltyCustomersTable).values({ name: "Ram", phone: "9800000001", email: "ram@example.com" } as any).returning();
  await ctx.db.insert(cashDaysTable).values([{ day: YDAY, openingBalance: "1000", status: "open", openedBy: "admin" }, { day: TODAY, openingBalance: "1000", status: "open", openedBy: "admin" }] as any);
  await ctx.client.exec(`UPDATE settlement_settings SET start_date = '2026-01-01'`);
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); }, 120000);

describe("migration 086", () => {
  it("runs again without a change; history and TRUNCATE are guarded, wrong rows are refused", async () => {
    await ctx.client.exec(readFileSync(dir + FILE, "utf8"));
    expect((await q("SELECT tgname FROM pg_trigger WHERE tgrelid = 'payment_method_changes'::regclass AND NOT tgisinternal ORDER BY 1")).map(r => r.tgname)).toEqual(["payment_method_changes_no_truncate", "payment_method_changes_row_history"]);
    const b = await bill([["cash", 100]]);
    for (const v of ["'cash', 'credit', 1, 'x'", "'credit', 'cash', 1, 'x'", "'cash', 'cash', 1, 'x'", "'cash', 'nabil_qr', 0, 'x'", "'cash', 'nabil_qr', 1, ' '"])
      await expect(ctx.client.query(`INSERT INTO payment_method_changes (order_id, payment_id, old_method, new_method, amount, reason, changed_by) VALUES (${b.id}, ${b.pay[0]}, ${v}, 'x')`), v).rejects.toThrow();
    await expect(ctx.client.query("TRUNCATE payment_method_changes")).rejects.toThrow();
    expect((await change(b, "cash", "nabil_qr")).status).toBe(200);
    await ctx.client.exec(`UPDATE payment_method_changes SET reason = 'x' WHERE order_id = ${b.id}`); // the owner's hand, never the app's
    expect(await n("row_history", "table_name = 'payment_method_changes' AND operation = 'UPDATE'")).toBe(1);
  });
  it("is insert-only for the app's database role", () => {
    const role = readFileSync(fileURLToPath(new URL("../../../../db/roles/app_role.sql", import.meta.url)), "utf8");
    expect(/insert_only text\[\] := ARRAY\[([\s\S]*?)\];/.exec(role)![1]).toContain("'payment_method_changes'");
  });
});

describe("who may", () => {
  it("the admin by default; a role the admin gives it to", async () => {
    expect(ACTIONS.payment_method_change.label).toBe("Change a payment method");
    expect(AREAS.find(a => a.key === "order_log")!.acts!.payment_method_change).toEqual([]);
    expect(SENSITIVE_ACTIONS).toContain("payment_method_change");
    const b = await bill([["cash", 100]]);
    for (const who of ["accountant", "supervisor", "staff"]) {
      expect((await change(b, "cash", "nabil_qr", {}, who)).status, who).toBe(403);
      expect((await api("GET", `/orders/${b.id}/payment-method`, undefined, who)).status, who).toBe(403);
    }
    const [x] = await ctx.db.insert(accessBundlesTable).values({ name: "Fix payments", createdBy: "admin" } as any).returning();
    await ctx.db.insert(accessBundleAreasTable).values({ bundleId: x.id, area: "order_log", level: "view" } as any);
    await ctx.db.insert(accessBundleActionsTable).values({ bundleId: x.id, area: "order_log", action: "payment_method_change" } as any);
    await ctx.db.insert(roleBundlesTable).values({ role: "supervisor", bundleId: x.id, assignedBy: "admin" } as any);
    (await import("../lib/access")).clearAccessCache();
    expect((await change(b, "cash", "nabil_qr", {}, "supervisor")).status).toBe(200);
    expect((await q(`SELECT changed_by FROM payment_method_changes WHERE order_id = ${b.id}`))[0].changed_by).toBe("supervisor");
  });
});

describe("a change", () => {
  it("one payment: the bill, its history, the activity line, the audit trail and the report; the amount stays", async () => {
    const b = await bill([["cash", 250]]), requestId = randomUUID();
    const r = await change(b, "cash", "card_nabil", { reason: "Guest paid another way", requestId, amount: 1 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ paymentMethod: "card_nabil", totalAmount: "250.00", payments: [{ mode: "card_nabil", amount: 250 }], paymentMethodChanges: [{ paymentId: b.pay[0], oldMethod: "cash", newMethod: "card_nabil", amount: 250, reason: "Guest paid another way", changedBy: "admin" }] });
    expect(await q(`SELECT request_id, amount FROM payment_method_changes WHERE order_id = ${b.id}`)).toEqual([{ request_id: requestId, amount: "250.00" }]);
    const inv = (await q(`SELECT invoice_number AS i FROM orders WHERE id = ${b.id}`))[0].i;
    await vi.waitFor(async () => expect((await q(`SELECT what FROM activity_log WHERE ref_id = '${b.id}' AND action = 'payment_method_change'`)).map(x => x.what)).toEqual([`Changed the payment method of Rs 250 on bill ${inv} from Cash to Card - LHC Nabil POS: Guest paid another way`]));
    const trail = (await api("GET", `/reports/audit-trail?from=${YDAY}&to=${TODAY}`)).body;
    const lines = JSON.stringify(trail);
    expect(lines).toContain(`Order #${b.id}, Rs 250.00, cash`); // issued: as it was paid then
    expect(lines).toContain("Rs 250.00 from cash to card_nabil: Guest paid another way");
    const rep = (await api("GET", `/reports/payment-method-changes?from=${TODAY}&to=${TODAY}`)).body;
    expect(rep.changes.find((c: any) => c.orderId === b.id)).toMatchObject({ bill: inv, billDay: YDAY, from: "Cash", to: "Card - LHC Nabil POS", amount: 250, by: "admin" });
    for (const format of ["xlsx", "pdf"]) {
      const f = await fetch(`${base}/reports/export/payment-method-changes?from=${TODAY}&to=${TODAY}&format=${format}`, { headers: { Authorization: `Bearer ${tokens.admin}` } });
      expect([f.status, (await f.arrayBuffer()).byteLength > 1000], format).toEqual([200, true]);
    }
  });
  it("one part of a split: the other part stays, and the bill stays a split even when both are then the same method", async () => {
    const b = await bill([["cash", 300], ["nabil_qr", 200]]);
    expect((await change(b, "cash", "card_hbl")).status).toBe(200);
    expect([await modes(b), await summary(b)]).toEqual([["card_hbl", "nabil_qr"], "split"]);
    expect((await change(b, "card_hbl", "nabil_qr")).status).toBe(200);
    expect([await modes(b), await summary(b)]).toEqual([["nabil_qr", "nabil_qr"], "split"]);
    expect((await api("GET", `/orders?paymentMethod=split&dateFrom=${YDAY}&dateTo=${TODAY}&all=true`)).body.find((o: any) => o.id === b.id).paymentMethodChanges).toHaveLength(2);
  });
  it("the money part of a bill partly on credit, never the credit part", async () => {
    const b = await bill([["cash", 300], ["credit", 200]], { loyaltyCustomerId: ram });
    const owed = (await api("GET", `/orders/${b.id}`)).body.creditOutstanding;
    expect((await change(b, "cash", "nabil_qr")).status).toBe(200);
    expect((await api("GET", `/orders/${b.id}`)).body.creditOutstanding).toBe(owed);
    await refused(b, "credit", "cash", /money owed/, { paymentId: b.pay[1] });
  });
  it("an old bill with no payment rows gets its one row", async () => {
    const b = await bill([["card", 150]], {}, false);
    expect((await change(b, "card", "card_sulimha_hbl")).status).toBe(200);
    expect([await modes(b), await summary(b)]).toEqual([["card_sulimha_hbl"], "card_sulimha_hbl"]);
  });
  it("the drawer, the settlements and the money by method follow", async () => {
    await clearBills();
    const b = await bill([["cash", 400]]); await bill([["card_nabil", 100]]);
    const look = async () => ({ cash: (await api("GET", `/cash/day?date=${YDAY}`)).body.expected, qr: (await api("GET", `/settlements?from=${YDAY}&to=${YDAY}`)).body.rows.find((r: any) => r.machine === "qr")?.gross ?? 0 });
    expect(await look()).toEqual({ cash: 1400, qr: 0 });
    expect((await change(b, "cash", "nabil_qr")).status).toBe(200);
    expect(await look()).toEqual({ cash: 1000, qr: 400 });
  });
});

describe("refused, with the reason", () => {
  it("a wrong request: credit, no method, no reason, the same method, another bill's payment", async () => {
    const b = await bill([["cash", 100]]), other = await bill([["cash", 100]]);
    await refused(b, "cash", "credit", /cannot be moved to credit/);
    for (const to of ["nc", "split", "none", "card", "", "room"]) await refused(b, "cash", to, /Choose the right payment method/);
    await refused(b, "cash", "nabil_qr", /reason/, { reason: "  " });
    await refused(b, "cash", "cash", /already Cash/);
    await refused(b, "cash", "nabil_qr", /not on this bill/, { paymentId: other.pay[0] }, 404);
    await refused(b, "nabil_qr", "card_nabil", /now Cash/, {}, 409);
    expect((await api("POST", "/orders/999999/payment-method", { from: "cash", to: "nabil_qr", reason: "x" })).status).toBe(404);
  });
  it("cancelled, not paid, complimentary, room charge, tax invoice, refunded", async () => {
    await refused(await bill([["cash", 100]], { paymentStatus: "cancelled", orderStatus: "cancelled" }), "cash", "nabil_qr", /cancelled/);
    await refused(await bill([["cash", 100]], { paymentStatus: "pending" }), "cash", "nabil_qr", /not paid yet/);
    await refused(await bill([["nc", 100]], { isNc: true }, false), "nc", "cash", /complimentary/);
    await refused(await bill([["credit", 100]], { stayCharge: "extra", loyaltyCustomerId: ram }), "credit", "cash", /hotel room/);
    for (const no of ["SD-TI-2083/84-00001", "TI-2083/84-00001"]) await refused(await bill([["cash", 113]], { taxInvoiceNo: no, vatAmount: "13" }), "cash", "nabil_qr", /tax invoice.*Use a credit note/);
    const b = await bill([["cash", 100]]);
    expect((await api("POST", `/orders/${b.id}/corrections`, { correctionType: "credit", amount: 10, reason: "cold", refundFrom: "drawer" })).status).toBe(201);
    await refused(b, "cash", "nabil_qr", /already refunded/);
  });
  it("the drawer is counted: nothing to or from cash; card, QR and Sulimha's machines still change among themselves (release-3)", async () => {
    const cash = await bill([["cash", 100]]), split = await bill([["cash", 60], ["card_nabil", 40]]);
    await drawer("closed");
    try {
      await refused(cash, "cash", "nabil_qr", /cash drawer .* counted and closed/);
      const o = (await api("GET", `/orders/${split.id}/payment-method`)).body;
      expect([o.blocked, o.payments[0].blocked, o.payments[1].blocked, o.methods.filter((m: any) => m.blocked).map((m: any) => m.mode)]).toEqual([null, expect.stringMatching(/counted and closed/), null, ["cash"]]);
      for (const [from, to] of [["card_nabil", "nabil_qr"], ["nabil_qr", "card_hbl"], ["card_sulimha_nabil", "card_sulimha_hbl"], ["card_sulimha_hbl", "card_sulimha_nabil"]]) {
        const b = await bill([[from, 100]]);
        await refused(b, from, "cash", /cash drawer .* counted and closed/);
        expect((await change(b, from, to)).status, `${from} to ${to}`).toBe(200);
        expect([await modes(b), await summary(b)]).toEqual([[to], to]);
      }
      // the card part of a split too; its cash part stays shut
      expect((await change(split, "card_nabil", "nabil_qr", { paymentId: split.pay[1] })).status).toBe(200);
      await refused(split, "cash", "nabil_qr", /counted and closed/);
      // the cash counted that day is untouched
      expect((await q(`SELECT status FROM cash_days WHERE day = '${YDAY}'`))[0].status).toBe("closed");
    } finally { await drawer("open"); }
    expect((await change(cash, "cash", "nabil_qr")).status).toBe(200);
  });
  it("the drawer is counted and the card or QR settlement is recorded: refused from it and to it", async () => {
    const card = await bill([["card_nabil", 100]]), qr = await bill([["nabil_qr", 100]]), sd = await bill([["card_sulimha_nabil", 100]]);
    await drawer("closed"); await settle("nabil_pos", 100); await settle("sulimha_nabil_pos", 100);
    try {
      await refused(card, "card_nabil", "nabil_qr", /Card - LHC Nabil POS is already settled/);
      await refused(qr, "nabil_qr", "card_nabil", /Card - LHC Nabil POS is already settled/);
      await refused(sd, "card_sulimha_nabil", "card_sulimha_hbl", /already settled/);
      expect((await change(qr, "nabil_qr", "card_hbl")).status).toBe(200); // neither of these two is settled
    } finally { await unsettle(); await drawer("open"); }
  });
  it("the drawer is counted: every other refusal stands for card to QR too", async () => {
    await drawer("closed");
    try {
      await refused(await bill([["card_nabil", 100]], { paymentStatus: "cancelled", orderStatus: "cancelled" }), "card_nabil", "nabil_qr", /cancelled/);
      await refused(await bill([["nc", 100]], { isNc: true }, false), "nc", "nabil_qr", /complimentary/);
      await refused(await bill([["credit", 100]], { stayCharge: "extra", loyaltyCustomerId: ram }), "credit", "nabil_qr", /hotel room/);
      await refused(await bill([["credit", 100]], { loyaltyCustomerId: ram }), "credit", "nabil_qr", /money owed/);
      await refused(await bill([["card_nabil", 113]], { taxInvoiceNo: "TI-2083/84-00009", vatAmount: "13" }), "card_nabil", "nabil_qr", /tax invoice.*Use a credit note/);
      for (const amount of [10, 100]) { // partly and fully refunded on the machine
        const b = await bill([["card_nabil", 100]]);
        await ctx.client.exec(`INSERT INTO card_refunds (order_id, day, kind, mode, method, amount, reason, created_by) VALUES (${b.id}, '${TODAY}', 'credit', 'card_nabil', 'machine', ${amount}, 'x', 'x')`);
        await refused(b, "card_nabil", "nabil_qr", /already refunded/);
      }
      const old = await bill([["card_nabil", 100]], { paidAt: new Date(NOON.getTime() - 20 * 86400000) }), day = addDays(YDAY, -20);
      await ctx.client.exec(`INSERT INTO posting_days (book, day, status, entries, posted_by) VALUES ('lhc', '${day}', 'posted', 0, 'x')`);
      await refused(old, "card_nabil", "nabil_qr", /is locked/);
      await ctx.client.exec(`DELETE FROM posting_days WHERE day = '${day}'`);
      const { year, month } = bsYearMonthOf(day);
      await ctx.client.exec(`INSERT INTO period_closes (book, bs_year, bs_month, from_day, to_day, status, closed_by) VALUES ('lhc', ${year}, ${month}, '${day}', '${day}', 'closed', 'x')`);
      await refused(old, "card_nabil", "nabil_qr", /month is closed/);
      await ctx.client.exec("DELETE FROM period_closes");
    } finally { await drawer("open"); }
  });
  it("the day is locked; the month is closed", async () => {
    const old = await bill([["cash", 100]], { paidAt: new Date(NOON.getTime() - 20 * 86400000) }), day = addDays(YDAY, -20);
    await ctx.client.exec(`INSERT INTO posting_days (book, day, status, entries, posted_by) VALUES ('lhc', '${day}', 'posted', 0, 'x')`);
    await refused(old, "cash", "nabil_qr", /is locked\. Ask the admin to reopen the day/);
    await ctx.client.exec(`DELETE FROM posting_days WHERE day = '${day}'`);
    expect((await change(old, "cash", "nabil_qr")).status).toBe(200);
  });
  it("settled: from or to a settled machine, and Sulimha's own device settlement; another machine still goes", async () => {
    const b = await bill([["card_nabil", 100]]);
    await settle("nabil_pos", 100);
    await refused(b, "card_nabil", "cash", /Card - LHC Nabil POS is already settled/);
    const c = await bill([["cash", 100]]);
    await refused(c, "cash", "card_nabil", /already settled/);
    const o = (await api("GET", `/orders/${c.id}/payment-method`)).body;
    expect([o.blocked, o.payments[0].blocked, o.methods.filter((m: any) => m.blocked).map((m: any) => m.mode), o.methods.map((m: any) => m.mode).includes("credit")]).toEqual([null, null, ["card_nabil"], false]);
    expect((await change(c, "cash", "card_hbl")).status).toBe(200);
    await unsettle();
    const d = await bill([["card_sulimha_nabil", 100]]);
    await ctx.client.exec(`INSERT INTO hotel_device_settlements (device, sales_day, gross, fee, net_received, bank, received_day, created_by) VALUES ('nabil_pos', '${YDAY}', 100, 0, 100, 'nabil', '${TODAY}', 'x')`);
    await refused(d, "card_sulimha_nabil", "card_sulimha_hbl", /settled in Sulimha's books/);
    await ctx.client.exec("UPDATE hotel_device_settlements SET status = 'void', void_reason = 'x', voided_by = 'x', voided_at = now()");
    expect((await change(d, "card_sulimha_nabil", "card_sulimha_hbl")).status).toBe(200);
  });
});

// release-3 (owner, 2027-01-02, option B): Settings > Accountant's choices > "Allow payment method correction on tax invoices"
describe("a tax invoice", () => {
  const setting = (v: string, who = "admin") => api("PUT", "/accounting-choices", { taxInvoiceMethodCorrection: v }, who);
  let no = 0;
  const invoice = (pay: [string, number][] = [["nabil_qr", 113]], more: Record<string, unknown> = {}, rows = true) => bill(pay, { taxInvoiceNo: `TI-2083/84-${1000 + ++no}`, taxInvoiceAt: more.paidAt ?? NOON, vatAmount: "13", taxableAmount: "100", vatRate: "13", billType: "vat", ...more }, rows);
  // the whole bill and its lines, without the one column that says how it was paid
  const frozen = async (b: Bill) => (await q(`SELECT (to_jsonb(o) - 'payment_method' - 'updated_at')::text AS o, (SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id)::text FROM order_items i WHERE i.order_id = o.id) AS i, (SELECT sum(amount)::text FROM order_payments p WHERE p.order_id = o.id) AS paid FROM orders o WHERE o.id = ${b.id}`))[0];

  it("the setting is off by default, the admin's only, and its change is in the audit log", async () => {
    expect((await api("GET", "/accounting-choices")).body.values.taxInvoiceMethodCorrection).toBe("off");
    for (const who of ["accountant", "supervisor", "staff"]) expect((await setting("on", who)).status, who).toBe(403);
    expect((await setting("maybe")).status).toBe(400);
    await refused(await invoice(), "nabil_qr", "card_nabil", /tax invoice \(TI-.*Use a credit note/);
    await refused(await invoice([["nabil_qr", 113]], { taxInvoiceNo: null }), "nabil_qr", "card_nabil", /tax invoice, so/); // VAT, no TI- number
    expect((await setting("on")).body).toMatchObject({ changed: 1, values: { taxInvoiceMethodCorrection: "on" } });
    const [a] = await q(`SELECT username, detail FROM audit_log WHERE action = 'accountant''s choices' ORDER BY id DESC LIMIT 1`);
    expect([a.username, JSON.parse(a.detail).changes]).toEqual(["admin", [["Allow payment method correction on tax invoices", "off", "on"]]]);
  });
  it("on: the admin corrects the payment record, with a reason; the invoice itself does not change; every list marks it", async () => {
    const b = await invoice(), before = await frozen(b);
    expect((await api("GET", `/orders/${b.id}/payment-method`)).body).toMatchObject({ blocked: null, taxInvoice: true });
    await refused(b, "nabil_qr", "card_nabil", /reason/, { reason: " " });
    const r = await change(b, "nabil_qr", "card_nabil");
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.paymentMethodChanges).toMatchObject([{ oldMethod: "nabil_qr", newMethod: "card_nabil", taxInvoice: true }]);
    expect([await frozen(b), await modes(b), await summary(b)]).toEqual([before, ["card_nabil"], "card_nabil"]);
    await vi.waitFor(async () => expect((await q(`SELECT what FROM activity_log WHERE ref_id = '${b.id}' AND action = 'payment_method_change'`))[0]?.what).toMatch(/ \(tax invoice\) from QR Payment to Card - LHC Nabil POS: Wrong button pressed$/));
    const plain = await bill([["nabil_qr", 100]]);
    expect((await change(plain, "nabil_qr", "card_nabil")).status).toBe(200);
    const rep = (await api("GET", `/reports/payment-method-changes?from=${TODAY}&to=${TODAY}`)).body.changes;
    expect([b, plain].map(x => rep.find((c: any) => c.orderId === x.id).taxInvoice)).toEqual([true, false]);
    const { EXPORTS } = await import("../lib/reports/exportDocs");
    const rows = JSON.stringify((await EXPORTS["payment-method-changes"]({ from: TODAY, to: TODAY })).sections);
    expect(rows.match(/\(tax invoice\)/g)).toHaveLength(1);
    const trail = JSON.stringify((await api("GET", `/reports/audit-trail?from=${YDAY}&to=${TODAY}`)).body);
    expect(trail).toMatch(/T-[0-9a-f]{8} \(tax invoice\)/);
  });
  it("on: the permission alone is not enough, only the admin; without the permission nobody", async () => {
    const b = await invoice();
    expect((await change(b, "nabil_qr", "card_nabil", {}, "staff")).status).toBe(403);
    const r = await change(b, "nabil_qr", "card_nabil", {}, "supervisor"); // has "Change a payment method" since the test above
    expect([r.status, r.body.error]).toEqual([400, expect.stringMatching(/Only the admin/)]);
    expect(await modes(b)).toEqual(["nabil_qr"]);
  });
  it("on: every other lock still applies", async () => {
    await drawer("closed");
    await refused(await invoice([["cash", 113]]), "cash", "nabil_qr", /counted and closed/);
    await refused(await invoice(), "nabil_qr", "cash", /counted and closed/);
    expect((await change(await invoice(), "nabil_qr", "card_hbl")).status).toBe(200);
    await drawer("open");
    await settle("qr", 113); await refused(await invoice(), "nabil_qr", "card_nabil", /already settled/); await unsettle();
    await refused(await invoice([["nabil_qr", 113]], { paymentStatus: "cancelled", orderStatus: "cancelled" }), "nabil_qr", "card_nabil", /cancelled/);
    await refused(await invoice([["credit", 113]], { loyaltyCustomerId: ram }), "credit", "cash", /money owed/);
    await refused(await invoice([["credit", 113]], { stayCharge: "extra", loyaltyCustomerId: ram }), "credit", "cash", /hotel room/);
    await refused(await invoice([["nc", 113]], { isNc: true }, false), "nc", "cash", /complimentary/);
    for (const amount of [13, 113]) {
      const b = await invoice([["card_nabil", 113]]);
      await ctx.client.exec(`INSERT INTO card_refunds (order_id, day, kind, mode, method, amount, reason, created_by) VALUES (${b.id}, '${TODAY}', 'credit', 'card_nabil', 'machine', ${amount}, 'x', 'x')`);
      await refused(b, "card_nabil", "nabil_qr", /already refunded/);
    }
    const old = await invoice([["nabil_qr", 113]], { paidAt: new Date(NOON.getTime() - 20 * 86400000) }), day = addDays(YDAY, -20);
    await ctx.client.exec(`INSERT INTO posting_days (book, day, status, entries, posted_by) VALUES ('lhc', '${day}', 'posted', 0, 'x')`);
    await refused(old, "nabil_qr", "card_nabil", /is locked/);
    await ctx.client.exec(`DELETE FROM posting_days WHERE day = '${day}'`);
  });
  it("on: refused once the VAT return of the invoice's own day is filed, also when the month was reopened; a voided filing frees it", async () => {
    const b = await invoice([["nabil_qr", 113]], { paidAt: new Date(NOON.getTime() - 45 * 86400000), taxInvoiceAt: NOON }), plain = await bill([["nabil_qr", 100]]), { year, month } = bsYearMonthOf(YDAY);
    await ctx.client.exec(`INSERT INTO tax_payments (voucher_no, kind, bs_year, bs_month, payment_date, amount, bank_account, created_by) VALUES ('TX-T-1', 'vat_payment', ${year}, ${month}, '${TODAY}', 0, 'nabil', 'x')`);
    await refused(b, "nabil_qr", "card_nabil", /is in the VAT return of .*already filed with IRD/);
    expect((await api("GET", `/orders/${b.id}/payment-method`)).body.blocked).toMatch(/already filed with IRD/);
    expect((await change(plain, "nabil_qr", "card_nabil")).status).toBe(200); // a PAN bill has no VAT in it
    await ctx.client.exec("UPDATE tax_payments SET status = 'void' WHERE voucher_no = 'TX-T-1'");
    expect((await change(b, "nabil_qr", "card_nabil")).status).toBe(200);
  });
  it("off again: refused again, and what was corrected stays in the history", async () => {
    expect((await setting("off")).body.changed).toBe(1);
    await refused(await invoice(), "nabil_qr", "card_nabil", /Use a credit note/);
    expect(await n("payment_method_changes", "tax_invoice")).toBe(3);
    expect(await n("accounting_choices", "key = 'tax_invoice_method_correction'")).toBe(3); // off, on, off: a history
  });
});

describe("at the same time", () => {
  it("two taps with one number change it once and get the same answer; two admins: one is told (8 rounds)", async () => {
    for (let i = 0; i < 8; i++) {
      const a = await bill([["cash", 100]]), requestId = randomUUID();
      const [x, y] = await Promise.all([1, 2].map(() => change(a, "cash", "nabil_qr", { requestId })));
      expect([x.status, y.status], JSON.stringify([x.body, y.body])).toEqual([200, 200]);
      expect(y.body).toEqual(x.body);
      expect(await change(a, "cash", "nabil_qr", { requestId })).toEqual(x);
      expect(await n("payment_method_changes", `order_id = ${a.id}`)).toBe(1);
      const b = await bill([["cash", 100]]);
      const rs = await Promise.all([change(b, "cash", "nabil_qr", { requestId: randomUUID() }), change(b, "cash", "card_hbl", { requestId: randomUUID() }, "admin2")]);
      expect(rs.map(r => r.status).sort()).toEqual([200, 409]);
      expect(await n("payment_method_changes", `order_id = ${b.id}`)).toBe(1);
    }
  });
  it("against a settlement and a drawer close: what was settled or counted is always what the bills say (8 rounds)", async () => {
    for (let i = 0; i < 8; i++) {
      await clearBills(); await unsettle();
      await ctx.client.exec(`UPDATE cash_days SET status = 'open' WHERE day = '${YDAY}'`);
      const a = await bill([["nabil_qr", 300]]), keep = await bill([["nabil_qr", 50]]);
      const [c1, s] = await Promise.all([change(a, "nabil_qr", "card_hbl"), api("POST", "/settlements", { machine: "qr", day: YDAY, received: 350, settledOn: TODAY, reference: "R" })]);
      const qr = Number((await q(`SELECT COALESCE(SUM(p.amount), 0) AS n FROM order_payments p WHERE p.mode = 'nabil_qr' AND p.order_id IN (${a.id}, ${keep.id})`))[0].n);
      const said = JSON.stringify([c1, s]);
      if (s.status === 201) expect(Number(s.body.gross), said).toBe(qr); else expect([400, 409], said).toContain(s.status);
      const b = await bill([["cash", 200]]);
      const [c2, d] = await Promise.all([change(b, "cash", "card_hbl"), api("POST", "/cash/close", { date: YDAY, counted: 1200, note: "count" })]);
      const cash = Number((await q(`SELECT COALESCE(SUM(amount), 0) AS n FROM order_payments WHERE mode = 'cash' AND order_id = ${b.id}`))[0].n);
      if (d.status === 200) expect(d.body.expected, JSON.stringify([c2, d])).toBe(1000 + cash); else expect(d.status).toBe(409);
    }
    await unsettle(); await ctx.client.exec(`UPDATE cash_days SET status = 'open' WHERE day = '${YDAY}'`);
  });
  it("against a refund: never both", async () => {
    for (let i = 0; i < 6; i++) {
      const b = await bill([["cash", 100]]);
      const [c, r] = await Promise.all([change(b, "cash", "nabil_qr"), api("POST", `/orders/${b.id}/corrections`, { correctionType: "credit", amount: 100, reason: "x", refundFrom: "drawer" })]);
      expect([c.status === 200, r.status === 201].filter(Boolean), JSON.stringify([c.body, r.body])).toHaveLength(1);
    }
  });
});

describe("older tills", () => {
  it("the payment sent as before (single, split, no number) is unchanged, and an unchanged bill carries an empty list only", async () => {
    for (const [pay, method] of [[{ paymentMethod: "cash" }, "cash"], [{ payments: [{ mode: "cash", amount: 100 }, { mode: "nabil_qr", amount: 150 }] }, "split"]] as const) {
      const [o] = await ctx.db.insert(ordersTable).values({ totalAmount: "250", paymentStatus: "pending", orderStatus: "pending", createdBy: "staff" } as any).returning();
      await ctx.db.insert(orderItemsTable).values({ orderId: o.id, menuItemId: latte, quantity: 1, unitPrice: "250", subtotal: "250", kotNumber: 1 } as any);
      const r = await api("PATCH", `/orders/${o.id}/payment`, { paymentStatus: "paid", ...pay }, "staff");
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect([r.body.paymentMethod, r.body.paymentMethodChanges]).toEqual([method, []]);
      expect(Object.keys(r.body.payments[0]).sort()).toEqual(["amount", "label", "mode", "reference"]);
    }
  });
  it("a change sent without a request number still works once", async () => {
    const b = await bill([["cash", 100]]);
    expect((await change(b, "cash", "nabil_qr")).status).toBe(200);
    expect((await change(b, "cash", "nabil_qr")).status).toBe(409);
  });
});

describe("the reprint", () => {
  it("only a corrected bill gets the payment line and the date", async () => {
    const src = readFileSync(fileURLToPath(new URL("../../../lhc-cafe/src/lib/cafeReprint.ts", import.meta.url)), "utf8");
    expect(src).toContain("Payment method corrected on ${bsDay(last.changedAt)}");
    expect(src).toMatch(/return last \? .* : "";/);
    expect(src.match(/methodCorrectedLines\(order\)/g)).toHaveLength(1); // the PAN bill only; what really prints: reprintMethodInterplay.test.ts
  });
});

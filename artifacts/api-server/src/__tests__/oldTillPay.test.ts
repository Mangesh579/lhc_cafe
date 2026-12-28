// item-discounts: the PREVIOUS web build's Pay flow against the new API (owner, 2026-12-28). That till saves the discount with
// PATCH /orders/:id/discount ({discountPercent, comment (optional, often ""), rewardItemId}) and then pays with a second call
// (PATCH /orders/:id/payment, no `discounts`, no reasons). Every case must still work and the server's own total must be the
// one the API worked out before item discounts: round2((base - reward) x (1 - pct/100)), VAT 13% once on it while VAT is on,
// NC at the ingredient cost, the hotel breakfast at the fixed price. VAT off first, then on (also in pnpm test:pg).
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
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
import { usersTable, ordersTable, orderItemsTable, orderDiscountsTable, menuItemsTable, menuCategoriesTable, loyaltyCustomersTable, cafeTablesTable, orderPaymentsTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

const mig = (f: string) => readFileSync(fileURLToPath(new URL(`../../../../db/migrations/${f}`, import.meta.url)), "utf8");
const MIGS = ["013_ledger_accounts_journal.sql", "014_ledger_posting.sql", "015_period_lock.sql", "016_stock_adjustments.sql", "017_report_indexes.sql", "018_report_settings.sql",
  "019_hotel_guests.sql", "020_vat_tds_ready.sql", "021_tds_payable.sql", "022_tds_receivable.sql", "023_input_vat.sql", "024_tds_receivable_rate.sql", "025_output_vat.sql"];
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
let sign: () => void = () => {};
let latte = 0, cake = 0, breakfastItem = 0, priya = 0, sulimha = 0, room = 0, stayId = 0;

async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
// an open bill: 2 lattes at 150 and a cake at 200 (Rs 500), ingredient cost Rs 40 a unit
async function bill(o: Record<string, unknown> = {}, items: [number, number, number][] = [[latte, 2, 150], [cake, 1, 200]]) {
  const total = items.reduce((t, [, q, p]) => t + q * p, 0);
  const [r] = await ctx.db.insert(ordersTable).values({ totalAmount: String(total), paymentMethod: "cash", paymentStatus: "pending", orderStatus: "served", createdBy: "waiter", ...o } as any).returning();
  const ids: number[] = [];
  for (const [m, q, p] of items) ids.push((await ctx.db.insert(orderItemsTable).values({ orderId: r.id, menuItemId: m, quantity: q, unitPrice: String(p), subtotal: String(q * p), kotNumber: 1, unitCost: "40", costComplete: true }).returning())[0].id);
  return { id: r.id as number, items: ids, base: total };
}
const order = async (id: number) => (await ctx.db.select().from(ordersTable).where(eq(ordersTable.id, id)))[0];
const parts = async (id: number) => (await ctx.db.select().from(orderPaymentsTable).where(eq(orderPaymentsTable.orderId, id)).orderBy(orderPaymentsTable.id)).map((p: any) => [p.mode, Number(p.amount)]);
const rows = async (id: number) => ctx.db.select().from(orderDiscountsTable).where(eq(orderDiscountsTable.orderId, id)).orderBy(orderDiscountsTable.id);
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const money = (n: number) => n.toFixed(2);

// the previous build's dialog, step by step (pages/orders.tsx before item-discounts)
type Old = { pct?: number; reward?: number; parts?: (t: number) => { mode: string; amount: number }[]; customer?: number; vat?: boolean };
function oldClientTotal(b: { base: number }, o: Old, unitPrice = 150) {
  const reward = o.reward !== undefined ? Math.min(unitPrice, b.base) : 0;
  return r2((b.base - reward) * (1 - (o.pct ?? 0) / 100));
}
async function oldPay(who: string, b: { id: number; items: number[]; base: number }, o: Old) {
  const rewardItemId = o.reward !== undefined ? b.items[o.reward] : undefined;
  if ((o.pct ?? 0) > 0 || rewardItemId) {
    const d = await api(who, "PATCH", `/orders/${b.id}/discount`, { discountPercent: o.pct ?? 0, comment: "", rewardItemId });
    expect(d.status, JSON.stringify(d.body)).toBe(200);
  }
  const total = oldClientTotal(b, o);
  const vat = o.vat ? r2(total * 13 / 100) : 0, grand = r2(total + vat);
  const body: Record<string, unknown> = { paymentStatus: "paid", payments: (o.parts ?? (t => [{ mode: "cash", amount: t }]))(grand), loyaltyCustomerId: o.customer,
    billType: o.vat ? "vat" : "pan", vatAmount: vat, otherPartyName: "", otherPartyPan: "", nonTaxableAmount: 0 };
  if (o.vat) body.finalTotal = grand;
  return api(who, "PATCH", `/orders/${b.id}/payment`, body);
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-27T06:00:00Z"));
  ctx = await freshDb();
  for (const f of MIGS) await ctx.client.exec(mig(f));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  const users: [string, string, number][] = [];
  for (const [username, role] of [["admin", "admin"], ["acct", "accountant"], ["cashier", "staff"], ["super", "supervisor"], ["rec", "reception"]]) {
    const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
    users.push([username, role, u.id]);
  }
  sign = () => { for (const [username, role, id] of users) tokens[username] = signToken({ id, username, role, tokenVersion: 0 }); };
  sign();
  const [coffee] = await ctx.db.insert(menuCategoriesTable).values({ name: "Coffee", revenueKind: "beverage" }).returning();
  const [food] = await ctx.db.insert(menuCategoriesTable).values({ name: "Food", revenueKind: "food" }).returning();
  [{ id: latte }] = await ctx.db.insert(menuItemsTable).values({ name: "Latte", price: "150", categoryId: coffee.id }).returning();
  [{ id: cake }] = await ctx.db.insert(menuItemsTable).values({ name: "Cake", price: "200", categoryId: food.id }).returning();
  [{ id: breakfastItem }] = await ctx.db.insert(menuItemsTable).values({ name: "Breakfast set", price: "800", categoryId: food.id, isBreakfast: true }).returning();
  [{ id: priya }] = await ctx.db.insert(loyaltyCustomersTable).values({ name: "Priya", phone: "9800000001", email: "priya@example.com" } as any).returning();
  [{ id: sulimha }] = await ctx.db.insert(loyaltyCustomersTable).values({ name: "Sulimha Durbar", phone: "015500000", email: "accounts@sulimha.example", pan: "300000001" } as any).returning();
  [{ id: room }] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 301, name: "301", token: "t301", isRoom: true }).returning();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  expect((await api("admin", "PATCH", "/stays-settings", { sulimhaCustomerId: sulimha })).status).toBe(200);
  const st = await api("rec", "POST", "/stays", { idType: "citizenship", idNo: "CZ-9", tableId: room, guestName: "Mr Guest", adults: 2, children: 0, breakfastIncluded: true, checkIn: "2026-12-27", checkOut: "2026-12-30" });
  expect(st.status, JSON.stringify(st.body)).toBe(201);
  stayId = st.body.id;
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });
beforeEach(() => { vi.setSystemTime(new Date(Date.now() + 61000)); });

// the same cases with VAT off and on; `vat` says which
function cases(vat: boolean) {
  const tax = (t: number) => vat ? { taxableAmount: money(t), vatAmount: money(r2(t * 0.13)), totalAmount: money(r2(t * 1.13)) } : { vatAmount: "0.00", totalAmount: money(t) };
  const grand = (t: number) => vat ? r2(t * 1.13) : t;

  it("cash: 10% with no reason (the older till's empty box), then the payment: the server's total as before, the row says no reason was given", async () => {
    const b = await bill();
    const r = await oldPay("cashier", b, { pct: 10, vat });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await order(b.id)).toMatchObject({ paymentStatus: "paid", discountAmount: "50.00", ...tax(450) });
    expect(await parts(b.id)).toEqual([["cash", grand(450)]]);
    expect((await rows(b.id)).map((x: any) => [x.scope, x.source, x.amount, x.reason, x.createdBy])).toEqual([["bill", "staff", "50.00", "No reason given (older till)", "cashier"]]);
  });

  it("cash: no discount, and a loyalty reward with 12.5% on the rest", async () => {
    const plain = await bill();
    expect((await oldPay("cashier", plain, { vat })).status).toBe(200);
    expect(await order(plain.id)).toMatchObject({ discountAmount: "0.00", ...tax(500) });
    expect(await rows(plain.id)).toEqual([]);
    const b = await bill();
    const r = await oldPay("cashier", b, { reward: 0, pct: 12.5, vat });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(oldClientTotal(b, { reward: 0, pct: 12.5 })).toBe(306.25);
    expect(await order(b.id)).toMatchObject({ discountAmount: "193.75", ...tax(306.25) });
    expect((await rows(b.id)).map((x: any) => [x.source, x.amount])).toEqual([["loyalty_reward", "150.00"], ["staff", "43.75"]]);
  });

  it("split payment: 15% off, half cash, the rest by QR", async () => {
    const b = await bill();
    const r = await oldPay("cashier", b, { pct: 15, vat, parts: t => [{ mode: "cash", amount: 200 }, { mode: "nabil_qr", amount: r2(t - 200) }] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await order(b.id)).toMatchObject({ discountAmount: "75.00", ...tax(425) });
    expect(await parts(b.id)).toEqual([["cash", 200], ["nabil_qr", r2(grand(425) - 200)]]);
  });

  it("credit: 10% off, on Priya's account", async () => {
    const b = await bill();
    const r = await oldPay("super", b, { pct: 10, vat, customer: priya, parts: t => [{ mode: "credit", amount: t }] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await order(b.id)).toMatchObject({ loyaltyCustomerId: priya, discountAmount: "50.00", ...tax(450) });
    expect(await parts(b.id)).toEqual([["credit", grand(450)]]);
  });

  it("NC: the older till sends no discount; a discount it saved earlier comes off; the bill is at ingredient cost, no VAT", async () => {
    for (const earlier of [false, true]) {
      const b = await bill();
      if (earlier) expect((await api("cashier", "PATCH", `/orders/${b.id}/discount`, { discountPercent: 10, comment: "" })).status).toBe(200);
      const r = await api("super", "PATCH", `/orders/${b.id}/payment`, { paymentStatus: "paid", isNc: true, ncPersonName: "Owner's guest", ncReason: "" });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(await order(b.id)).toMatchObject({ isNc: true, paymentMethod: "nc", totalAmount: "120.00", discountAmount: "0.00", vatAmount: "0.00" });
      expect((await rows(b.id)).length).toBe(earlier ? 2 : 0); // the row and its reversal
    }
  });

  it("hotel room charge: extras on the guest's credit (with or without an earlier discount), the included breakfast at the fixed price", async () => {
    for (const pct of [0, 10]) {
      const b = await bill({ tableId: room });
      if (pct) expect((await api("cashier", "PATCH", `/orders/${b.id}/discount`, { discountPercent: pct, comment: "" })).status).toBe(200);
      const r = await api("super", "PATCH", `/orders/${b.id}/payment`, { paymentStatus: "paid", roomCharge: { stayId, kind: "extra" } });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const t = r2(500 * (1 - pct / 100));
      expect(await order(b.id)).toMatchObject({ stayCharge: "extra", roomStayId: stayId, discountAmount: money(500 - t), ...tax(t) });
      expect(await parts(b.id)).toEqual([["credit", grand(t)]]);
    }
    const bf = await bill({ tableId: room }, [[breakfastItem, 2, 800]]);
    const r = await api("super", "PATCH", `/orders/${bf.id}/payment`, { paymentStatus: "paid", roomCharge: { stayId, kind: "breakfast", breakfasts: 2 } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await order(bf.id)).toMatchObject({ stayCharge: "breakfast", breakfastCount: 2, loyaltyCustomerId: sulimha, discountAmount: "0.00", ...tax(1600) });
  });
}

describe("the previous Pay flow, VAT off", () => {
  cases(false);

  it("Q1 default: Give bill discounts is on for every role that could give one before, so their older tills keep working", async () => {
    const { can } = await import("../lib/access");
    for (const role of ["admin", "supervisor", "staff", "head_chef", "head_barista"]) expect(await can(role, "pos", "pos_bill_discount"), role).toBe(true);
    for (const role of ["accountant", "reception"]) expect(await can(role, "pos", "pos_bill_discount"), role).toBe(false);
  });
});

describe("the previous Pay flow, VAT on", () => {
  beforeAll(async () => {
    expect((await api("admin", "PATCH", "/gl/settings", { vatNumber: "194139113", vatRegistration: { number: "194139113", registeredOn: "2026-12-01" }, vatStartDate: "2026-12-28" })).status).toBe(200);
    const rate = (await api("acct", "GET", "/gl/tax-rates")).body.find((r: any) => r.tax === "vat");
    expect((await api("acct", "POST", `/gl/tax-rates/${rate.id}/confirm`)).status).toBe(200);
    expect((await api("admin", "PATCH", "/gl/settings", { vatEnabled: true, confirmText: "SWITCH ON VAT" })).status).toBe(200);
    vi.setSystemTime(new Date("2026-12-28T05:00:00Z")); sign();
  });
  cases(true);
});

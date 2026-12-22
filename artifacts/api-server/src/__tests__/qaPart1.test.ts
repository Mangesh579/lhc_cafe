// QA Part 1 (2026-12-14, docs/qa/2026-12-1.md), run on a copy of production. Each test is one finding that was fixed:
// 1 HIGH  cash could leave the drawer beyond what it held (a Rs 99,99,999 payout was accepted);
// 2 MED   a purchase bill could carry another supplier's PAN;
// 3 MED   "Fill from the app" left out card and QR sales made before the ledger start and not settled yet;
// 4 MED   a day opened from an earlier count that later changed (reopen and reclose) showed no warning;
// 5 LOW   an expense with an unknown payment method was saved as cash.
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

import { usersTable, menuItemsTable, menuCategoriesTable, inventoryItemsTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";
import { drawerShortError } from "../lib/cashRules";

let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
let sign: () => void = () => {};
const setNow = (day: string, hh = "06:00") => { vi.setSystemTime(new Date(`${day}T${hh}:00Z`)); sign(); };
const ids: Record<string, number> = {};
async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
async function sale(qty: number, mode: string) {
  const o = (await api("admin", "POST", "/orders", { tableId: null, confirmDuplicate: true, items: [{ menuItemId: ids.latte, quantity: qty }] })).body;
  const p = await api("admin", "PATCH", `/orders/${o.id}/payment`, { paymentStatus: "paid", payments: [{ mode, amount: Number(o.totalAmount) }] });
  expect(p.status, JSON.stringify(p.body)).toBe(200);
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  ctx = await freshDb();
  const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
  for (const f of readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f)).sort()) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  const users: [string, number][] = [];
  for (const role of ["admin", "accountant"]) { const [u] = await ctx.db.insert(usersTable).values({ username: role, passwordHash: "x", role }).returning(); users.push([role, u.id]); }
  sign = () => { for (const [role, id] of users) tokens[role] = signToken({ id, username: role, role, tokenVersion: 0 }); };
  setNow("2026-12-15", "02:00");
  const [coffee] = await ctx.db.insert(menuCategoriesTable).values({ name: "Coffee", revenueKind: "beverage" }).returning();
  [{ id: ids.latte }] = await ctx.db.insert(menuItemsTable).values({ name: "Latte", price: "100", categoryId: coffee.id }).returning();
  [{ id: ids.beans }] = await ctx.db.insert(inventoryItemsTable).values({ name: "Beans", unit: "kg", department: "drink", currentStock: "0" }).returning();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 300000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("QA Part 1 fixes", () => {
  it("3: the opening fill counts card and QR sales before the start that are not settled yet (16 Dec start)", async () => {
    setNow("2026-12-15", "04:00");
    await api("admin", "POST", "/cash/open", { date: "2026-12-15", openingBalance: 1000 });
    await sale(3, "card_nabil"); await sale(2, "nabil_qr"); await sale(1, "cash");
    expect((await api("admin", "POST", "/cash/close", { date: "2026-12-15", counted: 1100 })).status).toBe(200);
    const f = await api("admin", "POST", "/gl/opening/fill");
    expect(f.status, JSON.stringify(f.body)).toBe(200);
    const lines = (await api("admin", "GET", "/gl/opening")).body.lines as any[];
    const at = (code: string) => lines.filter(l => l.accountCode === code).reduce((s, l) => s + Number(l.debit) - Number(l.credit), 0);
    expect(at("1100")).toBe(1100);
    expect(at("1250")).toBe(300); // was missing: the first Nabil settlement after the start then credited money never debited
    expect(at("1270")).toBe(200);
    expect((await api("admin", "POST", "/gl/opening/confirm")).status).toBe(200);
  });

  it("1: cash out of the drawer is refused beyond what the drawer should hold, on every route that pays from it", async () => {
    expect(drawerShortError(500, 500, "d")).toBeNull();
    expect(drawerShortError(500, 500.01, "d")).toMatch(/should hold only Rs. 500.00/);
    expect(drawerShortError(-20, 10, "d")).toMatch(/only Rs. 0.00/);
    setNow("2026-12-16", "04:00");
    await api("admin", "POST", "/cash/open", { date: "2026-12-16", openingBalance: 1100 });
    const payout = await api("admin", "POST", "/cash/payout", { date: "2026-12-16", amount: 9999999, category: "Other administrative and operational", vendor: "Shop" });
    expect(payout.status).toBe(400); expect(payout.body.error).toMatch(/should hold only Rs. 1100.00/);
    expect((await api("admin", "POST", "/cash/movements", { date: "2026-12-16", kind: "owner_draw", amount: 1100.01 })).status).toBe(400);
    expect((await api("admin", "POST", "/cash/movements", { date: "2026-12-16", kind: "deposit", amount: 2000, bankAccount: "nabil" })).status).toBe(400);
    expect((await api("admin", "POST", "/expenses", { type: "indirect", category: "Other administrative and operational", amount: 5000, expenseDate: "2026-12-16", paymentMethod: "cash", paidFromDrawer: true, billNumber: "B1", vendor: "Shop" })).status).toBe(400);
    ids.java = (await api("admin", "POST", "/suppliers", { name: "Java Traders", pan: "601234567", creditDays: 30 })).body.id;
    const bill = await api("admin", "POST", "/purchase-bills", { supplierId: ids.java, pan: "601234567", billNumber: "J-1", billDate: "2026-12-16", addsToStock: true, terms: "cash", paidVia: "drawer", lines: [{ inventoryItemId: ids.beans, quantity: 100, amount: 250000 }] });
    expect(bill.status).toBe(400); expect(bill.body.error).toMatch(/should hold only/);
    const pay = await api("admin", "POST", "/supplier-payments", { supplierId: ids.java, paymentDate: "2026-12-16", amount: 999999, paidVia: "drawer", allocations: [] });
    expect(pay.status).toBe(400); expect(pay.body.error).toMatch(/should hold only/);
    // money in first, then the same cash out is fine
    expect((await api("admin", "POST", "/cash/movements", { date: "2026-12-16", kind: "other_in", amount: 5000, accountCode: "3000" })).status).toBe(201);
    expect((await api("admin", "POST", "/cash/movements", { date: "2026-12-16", kind: "owner_draw", amount: 1100.01 })).status).toBe(201);
    expect((await api("admin", "GET", "/cash/day?date=2026-12-16")).body.expected).toBe(4999.99);
  });

  it("2: a purchase bill cannot carry the PAN of another supplier", async () => {
    ids.dairy = (await api("admin", "POST", "/suppliers", { name: "Patan Dairy", pan: "302345678", creditDays: 15 })).body.id;
    const r = await api("admin", "POST", "/purchase-bills", { supplierId: ids.dairy, pan: "601234567", billNumber: "PD-1", billDate: "2026-12-16", addsToStock: true, terms: "credit", creditDays: 15, lines: [{ inventoryItemId: ids.beans, quantity: 1, amount: 100 }] });
    expect(r.status).toBe(400); expect(r.body.error).toMatch(/601234567 belongs to Java Traders/);
    expect((await api("admin", "POST", "/purchase-bills", { supplierId: ids.dairy, pan: "302345678", billNumber: "PD-1", billDate: "2026-12-16", addsToStock: true, terms: "credit", creditDays: 15, lines: [{ inventoryItemId: ids.beans, quantity: 1, amount: 100 }] })).status).toBe(201);
  });

  it("5: an expense with an unknown payment method is refused, not saved as cash", async () => {
    const r = await api("admin", "POST", "/expenses", { type: "indirect", category: "Other administrative and operational", amount: 10, expenseDate: "2026-12-16", paymentMethod: "bitcoin", billNumber: "B2", vendor: "Shop" });
    expect(r.status).toBe(400); expect(r.body.error).toMatch(/Choose how it was paid/);
  });

  it("4: a day opened from an earlier count that later changed says so", async () => {
    expect((await api("admin", "POST", "/cash/close", { date: "2026-12-16", counted: 4999.99 })).status).toBe(200);
    setNow("2026-12-17", "04:00");
    await api("admin", "POST", "/cash/open", { date: "2026-12-17", openingBalance: 4999.99 });
    expect((await api("admin", "GET", "/cash/day?date=2026-12-17")).body.openingMismatch).toBeNull();
    expect((await api("admin", "POST", "/cash/reopen", { date: "2026-12-16", reason: "recount" })).status).toBe(200);
    expect((await api("admin", "POST", "/cash/close", { date: "2026-12-16", counted: 4949.99, note: "Rs 50 short on recount" })).status).toBe(200);
    expect((await api("admin", "GET", "/cash/day?date=2026-12-17")).body.openingMismatch).toEqual({ previousDay: "2026-12-16", previousCount: 4949.99, opening: 4999.99 });
  });
});

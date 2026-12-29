// fix-cancel-twice (2026-12-28): two taps, two tabs or a retry cancel an order once. The status check, the stock return, the
// refund and the status change are one transaction holding the order's row (SELECT ... FOR UPDATE), so the second request
// waits, then gets "already cancelled" and changes nothing.
// The real clock, so on a real PostgreSQL (TEST_PG_URL, pnpm test:pg) the requests run on separate pooled connections at
// the same time; on PGlite (one connection) they still interleave between queries.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});
vi.mock("resend", () => ({ Resend: class { emails = { send: async () => ({ id: "test" }) }; } }));

import { usersTable, ordersTable, orderItemsTable, orderPaymentsTable, orderCorrectionsTable, loyaltyCustomersTable, cafeTablesTable, menuCategoriesTable, menuItemsTable, recipesTable, inventoryItemsTable, inventoryLogsTable, cashDaysTable, cashMovementsTable, auditLogTable } from "@workspace/db";
import { nepalDay } from "../lib/ledgerData";
import { freshDb } from "./pgliteDb";

const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "", tableId = 0, latte = 0, milk = 0;
const tokens: Record<string, string> = {};

async function api(method: string, path: string, body?: unknown, who = "admin") {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
const stock = async () => Number((await ctx.db.select().from(inventoryItemsTable).where(eq(inventoryItemsTable.id, milk)))[0].currentStock);
const setStock = (n: number) => ctx.db.update(inventoryItemsTable).set({ currentStock: String(n) }).where(eq(inventoryItemsTable.id, milk));
const returns = async (id: number) => (await ctx.db.select().from(inventoryLogsTable).where(eq(inventoryLogsTable.orderId, id))).filter((l: any) => Number(l.changeAmount) > 0);
const orderRow = async (id: number) => (await ctx.db.select().from(ordersTable).where(eq(ordersTable.id, id)))[0];
// lattes per KOT; each latte takes 200 ml of milk
async function newOrder(kots: number[], paid = false) {
  const total = String(250 * kots.reduce((a, b) => a + b, 0));
  const [o] = await ctx.db.insert(ordersTable).values({ tableId, totalAmount: total, paymentMethod: "cash", paymentStatus: paid ? "paid" : "pending", orderStatus: "pending", paidAt: paid ? new Date() : null, invoiceNumber: paid ? `T-${Math.random().toString(36).slice(2, 8)}` : null } as any).returning();
  for (const [i, q] of kots.entries()) await ctx.db.insert(orderItemsTable).values({ orderId: o.id, menuItemId: latte, quantity: q, unitPrice: "250", subtotal: String(250 * q), kotNumber: i + 1 } as any);
  if (paid) await ctx.db.insert(orderPaymentsTable).values({ orderId: o.id, mode: "cash", amount: total, paidAt: new Date() } as any);
  return o.id as number;
}

beforeAll(async () => {
  ctx = await freshDb();
  for (const f of readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f) && f >= "013").sort()) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  const { signToken, hashPassword } = await import("../lib/auth");
  for (const role of ["admin", "supervisor"]) {
    const [u] = await ctx.db.insert(usersTable).values({ username: role, passwordHash: hashPassword("secret123"), role }).returning();
    tokens[role] = signToken({ id: u.id, username: role, role, tokenVersion: 0 });
  }
  [{ id: tableId }] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 9, name: "T9", token: "t9" } as any).returning();
  const [cat] = await ctx.db.insert(menuCategoriesTable).values({ name: "Coffee" } as any).returning();
  [{ id: latte }] = await ctx.db.insert(menuItemsTable).values({ name: "Latte", price: "250", categoryId: cat.id } as any).returning();
  [{ id: milk }] = await ctx.db.insert(inventoryItemsTable).values({ name: "Milk", unit: "ml", department: "bar", currentStock: "1000", minimumStock: "0" } as any).returning();
  await ctx.db.insert(recipesTable).values({ menuItemId: latte, inventoryItemId: milk, quantityRequired: "200" } as any);
  await ctx.db.insert(cashDaysTable).values({ day: nepalDay(new Date()), openingBalance: "0", status: "open", openedBy: "admin" } as any);
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); }, 120000);

const ALREADY = { status: 400, body: { error: "This order is already cancelled." } };

describe("cancelling the same order twice", () => {
  it("two requests at the same time: the stock comes back once, the second is told it is already cancelled (10 rounds)", async () => {
    for (let round = 0; round < 10; round++) {
      await setStock(1000);
      const id = await newOrder([2]);
      const rs = await Promise.all([1, 2].map(() => api("PATCH", `/orders/${id}/cancel`, {})));
      expect(await stock(), `round ${round}: ${rs.map(r => r.status)}`).toBe(1400);
      expect((await returns(id)).length).toBe(1);
      expect(rs.map(r => r.status).sort()).toEqual([200, 400]);
      expect(rs.find(r => r.status === 400)).toEqual(ALREADY);
    }
  });

  it("a later retry gets the same answer and changes nothing", async () => {
    await setStock(1000);
    const id = await newOrder([1]);
    expect((await api("PATCH", `/orders/${id}/cancel`, {})).status).toBe(200);
    expect(await api("PATCH", `/orders/${id}/cancel`, {})).toEqual(ALREADY);
    expect(await stock()).toBe(1200);
  });

  for (const who of ["admin", "supervisor"]) it(`a paid cash bill (${who}): one correction, one drawer refund, one audit line`, async () => {
    await setStock(1000);
    const id = await newOrder([2], true);
    const rs = await Promise.all([1, 2].map(() => api("PATCH", `/orders/${id}/cancel`, { reason: "duplicate", refundFrom: "drawer" }, who)));
    expect(rs.map(r => r.status).sort(), JSON.stringify(rs.map(r => r.body?.error))).toEqual([200, 400]);
    expect(rs.find(r => r.status === 400)).toEqual(ALREADY);
    expect(await stock()).toBe(1400);
    expect((await ctx.db.select().from(orderCorrectionsTable).where(eq(orderCorrectionsTable.originalOrderId, id))).length).toBe(1);
    expect((await ctx.db.select().from(cashMovementsTable).where(eq(cashMovementsTable.reference, `order:${id}`))).length).toBe(1);
    expect((await ctx.db.select().from(auditLogTable).where(eq(auditLogTable.action, "order_cancelled"))).filter((a: any) => a.ref.startsWith(`order #${id} `)).length).toBe(1);
  });
});

describe("a cancel against another change of the same order", () => {
  it("cancels of different orders at the same time all count on the shared ingredient", async () => {
    await setStock(1000);
    const ids = [await newOrder([1]), await newOrder([1]), await newOrder([1]), await newOrder([1])];
    const rs = await Promise.all(ids.map(id => api("PATCH", `/orders/${id}/cancel`, {})));
    expect(rs.map(r => r.status)).toEqual([200, 200, 200, 200]);
    expect(await stock()).toBe(1800);
  });

  it("a failure part-way changes nothing: the order stays open and no stock comes back", async () => {
    await setStock(1000);
    const id = await newOrder([1], true);
    await ctx.client.exec(`CREATE OR REPLACE FUNCTION t_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test failure'; END $$;
      CREATE TRIGGER t_fail BEFORE INSERT ON cash_movements FOR EACH ROW EXECUTE FUNCTION t_fail();`);
    try { expect((await api("PATCH", `/orders/${id}/cancel`, { reason: "x", refundFrom: "drawer" })).status).toBe(500); }
    finally { await ctx.client.exec(`DROP TRIGGER IF EXISTS t_fail ON cash_movements;`); }
    expect(await stock()).toBe(1000);
    expect((await orderRow(id)).paymentStatus).toBe("paid");
    expect((await ctx.db.select().from(orderCorrectionsTable).where(eq(orderCorrectionsTable.originalOrderId, id))).length).toBe(0);
  });

  it("one KOT cancelled twice comes off the bill and goes back in stock once (10 rounds)", async () => {
    for (let round = 0; round < 10; round++) {
      await setStock(1000);
      const id = await newOrder([1, 2]);
      const rs = await Promise.all([1, 2].map(() => api("POST", `/orders/${id}/kots/2/cancel`, { reason: "x" })));
      expect(await stock(), `round ${round}: ${rs.map(r => r.status)}`).toBe(1400);
      expect(rs.map(r => r.status).sort()).toEqual([200, 404]);
      expect(Number((await orderRow(id)).totalAmount)).toBe(250);
    }
  });

  it("the whole order and one of its KOTs at the same time: the stock comes back once for each item (10 rounds)", async () => {
    for (let round = 0; round < 10; round++) {
      await setStock(1000);
      const id = await newOrder([1, 2]);
      const rs = await Promise.all([api("PATCH", `/orders/${id}/cancel`, {}), api("POST", `/orders/${id}/kots/2/cancel`, { reason: "x" })]);
      expect(await stock(), `round ${round}: ${rs.map(r => r.status)}`).toBe(1600);
      expect((await orderRow(id)).orderStatus).toBe("cancelled");
      expect((await api("POST", `/orders/${id}/kots/1/cancel`, { reason: "x" })).status, "a KOT of a cancelled order").toBe(400);
      expect(await stock()).toBe(1600);
    }
  });

  it("a payment and a cancel at the same time: a cancelled order is never turned back into a paid one (10 rounds)", async () => {
    for (let round = 0; round < 10; round++) {
      await setStock(1000);
      const id = await newOrder([1]);
      const [cancel, pay] = await Promise.all([api("PATCH", `/orders/${id}/cancel`, {}), api("PATCH", `/orders/${id}/payment`, { paymentStatus: "paid", paymentMethod: "nabil_qr" })]);
      const o = await orderRow(id);
      const at = `round ${round}: ${cancel.status} ${pay.status} ${JSON.stringify(pay.body?.error ?? cancel.body?.error)}`;
      // either the cancel won (stock back, not paid) or the payment did (then the cancel asks for a reason): never both
      if (cancel.status === 200) { expect([o.orderStatus, o.paymentStatus === "paid", await stock()], at).toEqual(["cancelled", false, 1200]); expect(pay.status, at).toBe(400); }
      else { expect(pay.status, at).toBe(200); expect([o.paymentStatus, await stock()], at).toEqual(["paid", 1000]); }
    }
  });
});

// Found by the double-submit audit: the note's status was read before the wait for the customer's lock
describe("voiding a customer credit note twice", () => {
  it("two requests at the same time take the returned stock out again once (10 rounds)", async () => {
    const [c] = await ctx.db.insert(loyaltyCustomersTable).values({ name: "Ram", phone: "9800000001", email: "ram@example.com" } as any).returning();
    for (let round = 0; round < 10; round++) {
      await setStock(1000);
      const id = await newOrder([2], true);
      await ctx.db.update(ordersTable).set({ paymentMethod: "credit", orderStatus: "completed", loyaltyCustomerId: c.id }).where(eq(ordersTable.id, id));
      await ctx.db.update(orderPaymentsTable).set({ mode: "credit" }).where(eq(orderPaymentsTable.orderId, id));
      const note = await api("POST", `/receivables/invoices/${id}/cancel`, { reason: "not served", restoreStock: true });
      expect(note.status, JSON.stringify(note.body)).toBe(201);
      expect(await stock()).toBe(1400);
      const rs = await Promise.all([1, 2].map(() => api("POST", `/credit-notes/${note.body.id}/void`, { reason: "x" })));
      expect(await stock(), `round ${round}: ${rs.map(r => r.status)}`).toBe(1000);
      expect(rs.map(r => r.status).sort()).toEqual([200, 404]);
    }
  });
});

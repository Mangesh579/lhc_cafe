// item-discounts (docs/design/item-discounts.md; the accountant's answers (a), (b), Q6, Q7 of 2026-12-27): a discount on one
// item and/or on the whole bill, given with the payment. The pure rule, then the real routes on PGlite (also in pnpm test:pg):
// the server's own total, one transaction, the permissions and the staff limit, and the bill in every other state (part-paid,
// split, on credit, NC, corrected, cancelled, moved to another table, hotel breakfast, a loyalty reward undone, credit notes,
// reprint, VAT on the discounted amount).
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
import { usersTable, ordersTable, orderItemsTable, orderDiscountsTable, menuItemsTable, menuCategoriesTable, loyaltyCustomersTable, cafeTablesTable, ledgerSettingsTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";
import { applyDiscounts, largestRemainder, parseDiscount } from "../lib/discounts";
// the web app's files, loaded by path (outside this package's TypeScript project, as helpGuides.test.ts does)
const WEB_DISC = "../../../lhc-cafe/src/lib/billDiscounts", WEB_TI = "../../../lhc-cafe/src/lib/taxInvoice";
let web: any, buildTaxInvoiceHtml: (o: any) => string;
beforeAll(async () => {
  web = await import(/* @vite-ignore */ WEB_DISC);
  ({ buildTaxInvoiceHtml } = await import(/* @vite-ignore */ WEB_TI));
});
import { billDiscount } from "../lib/payments";
import { saleVat } from "../lib/salesVat";
import { saleEntry } from "../lib/postingRules";
import { buildCreditNote, fullCreditNote } from "../lib/receivableRules";

const d = (method: "amount" | "percent", value: number) => ({ method, value, reason: "Regular guest" });
const ok = (a: ReturnType<typeof applyDiscounts>) => { if ("error" in a) throw new Error(a.error); return a; };

describe("the rule (pure)", () => {
  it("a bill with no item discount comes to today's total to the paisa", () => {
    const cases: [number[], number, number][] = [[[300], 10, 0], [[250, 250, 400], 10, 0], [[333.33, 100], 33.33, 0], [[99.99], 100, 0], [[150, 150], 0, 150], [[250, 400], 12.5, 250], [[0.05, 0.05], 50, 0]];
    for (const [subs, pct, reward] of cases) {
      const lines = subs.map((s, i) => ({ id: i + 1, subtotal: s }));
      const existingItem = reward ? new Map([[1, reward]]) : undefined;
      const a = ok(applyDiscounts({ lines, existingItem, newBill: pct ? d("percent", pct) : null }));
      const today = billDiscount(subs.reduce((t, s) => t + s, 0), pct, reward);
      if ("error" in today) throw new Error(today.error);
      expect([a.total, a.discount], JSON.stringify([subs, pct, reward])).toEqual([today.total, today.discount]);
    }
  });

  it("item discounts first, then the bill discount on the rest (answer b)", () => {
    const a = ok(applyDiscounts({ lines: [{ id: 1, subtotal: 300 }, { id: 2, subtotal: 200 }], newItems: [{ orderItemId: 1, d: d("amount", 50) }], newBill: d("percent", 10) }));
    expect(a.lines.map(l => [l.gross, l.itemDiscount, l.billShare, l.net])).toEqual([[300, 50, 25, 225], [200, 0, 20, 180]]);
    expect([a.itemTotal, a.billTotal, a.discount, a.total]).toEqual([50, 45, 95, 405]);
  });

  it("an item percent rounds half away from zero; a bill amount; both Rs and % on items", () => {
    const a = ok(applyDiscounts({ lines: [{ id: 1, subtotal: 125.25 }, { id: 2, subtotal: 80 }], newItems: [{ orderItemId: 1, d: d("percent", 10) }, { orderItemId: 2, d: d("amount", 0.5) }], newBill: d("amount", 20) }));
    expect(a.lines[0].itemDiscount).toBe(12.53); // 12.525 -> 12.53
    expect(a.lines[1].itemDiscount).toBe(0.5);
    expect(a.billTotal).toBe(20);
    expect(a.total).toBe(172.22);
  });

  it("largest remainder: three equal lines share 10 paisa 4/3/3, lower line first; a line at Rs 0 gets nothing", () => {
    expect(largestRemainder(10, [100, 100, 100])).toEqual([4, 3, 3]);
    expect(largestRemainder(7, [0, 50, 50])).toEqual([0, 4, 3]);
    const a = ok(applyDiscounts({ lines: [{ id: 1, subtotal: 100 }, { id: 2, subtotal: 50 }], newItems: [{ orderItemId: 2, d: d("percent", 100) }], newBill: d("amount", 10) }));
    expect(a.lines.map(l => l.billShare)).toEqual([10, 0]);
  });

  it("10,000 random bills: every net >= 0, the nets add up to the total, the same bill splits the same way", () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let n = 0; n < 10000; n++) {
      const lines = Array.from({ length: 1 + Math.floor(rnd() * 6) }, (_, i) => ({ id: i + 1, subtotal: Math.round(rnd() * 200000) / 100 }));
      const newItems = lines.filter(() => rnd() < 0.4).filter(l => l.subtotal > 0).map(l => ({ orderItemId: l.id, d: rnd() < 0.5 ? d("percent", 1 + Math.floor(rnd() * 100)) : d("amount", Math.max(0.01, Math.round(rnd() * l.subtotal * 100) / 100)) }));
      const input = { lines, newItems, newBill: rnd() < 0.7 ? d("percent", Math.round(rnd() * 10000) / 100 || 1) : null };
      const a = applyDiscounts(input);
      if ("error" in a) continue;
      expect(a.lines.every(l => l.net >= 0)).toBe(true);
      expect(Math.round(a.lines.reduce((s, l) => s + l.net, 0) * 100)).toBe(Math.round(a.total * 100));
      expect(Math.round(a.lines.reduce((s, l) => s + l.itemDiscount + l.billShare, 0) * 100)).toBe(Math.round(a.discount * 100));
      expect(applyDiscounts(input)).toEqual(a);
    }
  });

  it("the Pay dialog's preview (lhc-cafe lib/billDiscounts.ts) works every bill out as the server does", () => {
    let seed = 11;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let n = 0; n < 5000; n++) {
      const lines = Array.from({ length: 1 + Math.floor(rnd() * 6) }, (_, i) => ({ id: i + 1, subtotal: Math.round(rnd() * 200000) / 100 }));
      const existingItem = new Map(lines.filter(() => rnd() < 0.2).map(l => [l.id, Math.round(rnd() * l.subtotal * 50) / 100] as [number, number]));
      const newItems = lines.filter(() => rnd() < 0.4).map(l => ({ orderItemId: l.id, d: rnd() < 0.5 ? d("percent", 1 + Math.floor(rnd() * 100)) : d("amount", Math.max(0.01, Math.round(rnd() * l.subtotal * 100) / 100)) }));
      const newBill = rnd() < 0.7 ? (rnd() < 0.5 ? d("percent", Math.round(rnd() * 10000) / 100 || 1) : d("amount", Math.round(rnd() * 50000) / 100 || 1)) : null;
      const input = { lines, existingItem, existingBill: rnd() < 0.2 ? Math.round(rnd() * 5000) / 100 : 0, newItems, newBill };
      const a = applyDiscounts(input), b = web.applyDiscounts(input);
      if ("error" in a) { expect("error" in b).toBe(true); continue; }
      expect(b).toEqual(a);
    }
    expect(web.DISCOUNT_REASONS).toEqual(["Regular guest", "Complaint", "Promotion", "Manager approved"]);
    expect(web.largestRemainder(100, [1, 1, 1])).toEqual(largestRemainder(100, [1, 1, 1]));
  });

  it("prints: a line's discount and net on the tax invoice with the bill discount total (Q7); 'Discount -Rs. X' under an item on the bill (Q4)", () => {
    const paid = { taxInvoiceNo: "TI-1", totalAmount: "457.65", taxableAmount: "405", vatRate: 13, vatAmount: "52.65", discountAmount: "95",
      items: [{ id: 1, quantity: 1, menuItemName: "Latte", subtotal: "300", itemDiscount: "50", billDiscountShare: "25", netAmount: "225" },
              { id: 2, quantity: 1, menuItemName: "Cake", subtotal: "200", itemDiscount: "0", billDiscountShare: "20", netAmount: "180" }] };
    const html = buildTaxInvoiceHtml(paid);
    expect(html).toContain("Discount −Rs. 75.00"); expect(html).toContain("Net Rs. 225.00");
    expect(html).toContain("Discount −Rs. 20.00"); expect(html).toContain("Net Rs. 180.00");
    expect(html).toContain("Item discounts"); expect(html).toContain("Bill discount</span><span>−Rs. 45.00");
    // a bill paid before item discounts keeps its one Discount line
    const old = buildTaxInvoiceHtml({ ...paid, items: paid.items.map(({ itemDiscount, billDiscountShare, netAmount, ...i }) => i) });
    expect(old).toContain("<span>Discount</span><span>−Rs. 95.00"); expect(old).not.toContain("Net Rs.");
    const bill = web.billItemsHtml(paid.items, new Map([[1, 50], [2, 0]]));
    expect(bill.match(/Discount/g)?.length).toBe(1); expect(bill).toContain("−Rs. 50");
    expect(web.billDiscountTotalsHtml(500, 50, 45)).toContain("Item discounts");
    expect(web.discountSplit(paid)).toEqual({ item: 50, bill: 45 });
    expect(web.discountSplit({ discountAmount: "30", items: [{ id: 1, subtotal: "100" }] })).toEqual({ item: 0, bill: 30 });
  });

  it("a 100% bill discount comes to Rs 0 with Rs 0 VAT; VAT is on the discounted amount, once per invoice (answer a)", () => {
    const a = ok(applyDiscounts({ lines: [{ id: 1, subtotal: 250 }], newBill: d("percent", 100) }));
    expect([a.total, saleVat(a.total, 13).vat]).toEqual([0, 0]);
    const b = ok(applyDiscounts({ lines: [{ id: 1, subtotal: 300 }, { id: 2, subtotal: 200 }], newItems: [{ orderItemId: 1, d: d("amount", 50) }], newBill: d("percent", 10) }));
    expect(saleVat(b.total, 13)).toEqual({ taxable: 405, vat: 52.65, total: 457.65 });
  });

  it("refuses: an amount above the item, a percent above 100, no reason, two discounts on one item, a bill amount above the bill", () => {
    const lines = [{ id: 1, subtotal: 100 }];
    expect(applyDiscounts({ lines, newItems: [{ orderItemId: 1, d: d("amount", 100.01) }] })).toHaveProperty("error");
    expect(parseDiscount({ method: "percent", value: 101, reason: "x" }, "item discount")).toHaveProperty("error");
    expect(parseDiscount({ method: "amount", value: 5, reason: "  " }, "item discount")).toEqual({ error: "Give a reason for the item discount." });
    expect(applyDiscounts({ lines, newItems: [{ orderItemId: 1, d: d("amount", 1) }, { orderItemId: 1, d: d("amount", 1) }] })).toEqual({ error: "One discount per item." });
    expect(applyDiscounts({ lines, existingItem: new Map([[1, 60]]), newItems: [{ orderItemId: 1, d: d("amount", 50) }] })).toHaveProperty("error");
    expect(applyDiscounts({ lines, newBill: d("amount", 101) })).toHaveProperty("error");
  });

  it("the posting is unchanged: sales at gross, one 4950 line with item + bill discounts (Q6), balanced", () => {
    const b = saleEntry({ orderId: 1, invoiceNumber: "2083/84-00001", day: "2026-12-27", total: 405, vat: 0, breakfast: false, customerId: null,
      items: [{ name: "Latte", subtotal: 300, kind: "beverage", category: "Coffee" }, { name: "Cake", subtotal: 200, kind: "food", category: "Food" }],
      parts: [{ mode: "cash", amount: 405 }] }, { vatEnabled: false });
    const l = (b as any).entry.lines.map((x: any) => [x.accountCode, x.debit, x.credit]);
    expect(l.filter((x: any) => x[0] === "4950")).toEqual([["4950", 95, 0]]);
    expect(l.reduce((s: number, x: any) => s + x[1] - x[2], 0)).toBeCloseTo(0, 6);
  });

  it("credit notes credit each line at its own net, not the bill's average; older lines keep the factor", () => {
    const inv = { items: [{ id: 1, name: "Latte", quantity: 2, unitPrice: 150, creditedQty: 0, netAmount: 225 }, { id: 2, name: "Cake", quantity: 1, unitPrice: 200, creditedQty: 0, netAmount: 180 }],
      netPreVat: 405, itemsSubtotal: 500, vatAmount: 0, maxCredit: 405 };
    const one = buildCreditNote([{ orderItemId: 2, quantity: 1 }], inv);
    expect(one).toMatchObject({ subtotal: 180 }); // the average factor would give 162
    const half = buildCreditNote([{ orderItemId: 1, quantity: 1 }], inv);
    expect(half).toMatchObject({ subtotal: 112.5 });
    const old = buildCreditNote([{ orderItemId: 2, quantity: 1 }], { ...inv, items: inv.items.map(i => ({ ...i, netAmount: null })) });
    expect(old).toMatchObject({ subtotal: 162 });
    expect(fullCreditNote(inv)).toMatchObject({ total: 405, lines: [{ amount: 225 }, { amount: 180 }] });
  });
});

// ── the real routes ──
const mig = (f: string) => readFileSync(fileURLToPath(new URL(`../../../../db/migrations/${f}`, import.meta.url)), "utf8");
const MIGS = ["013_ledger_accounts_journal.sql", "014_ledger_posting.sql", "015_period_lock.sql", "016_stock_adjustments.sql", "017_report_indexes.sql", "018_report_settings.sql",
  "019_hotel_guests.sql", "020_vat_tds_ready.sql", "021_tds_payable.sql", "022_tds_receivable.sql", "023_input_vat.sql", "024_tds_receivable_rate.sql", "025_output_vat.sql"];
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
let sign: () => void = () => {};
let latte = 0, cake = 0, breakfastItem = 0, priya = 0, sulimha = 0, t1 = 0, t2 = 0, room = 0;

async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
// an open bill: 2 lattes at 150 and a cake at 200 (Rs 500)
async function bill(o: Record<string, unknown> = {}, items: [number, number, number][] = [[latte, 2, 150], [cake, 1, 200]]) {
  const total = items.reduce((t, [, q, p]) => t + q * p, 0);
  const [r] = await ctx.db.insert(ordersTable).values({ totalAmount: String(total), paymentMethod: "cash", paymentStatus: "pending", orderStatus: "served", createdBy: "waiter", ...o } as any).returning();
  const ids: number[] = [];
  for (const [m, q, p] of items) ids.push((await ctx.db.insert(orderItemsTable).values({ orderId: r.id, menuItemId: m, quantity: q, unitPrice: String(p), subtotal: String(q * p), kotNumber: 1, unitCost: "40", costComplete: true }).returning())[0].id);
  return { id: r.id as number, items: ids };
}
const order = async (id: number) => (await ctx.db.select().from(ordersTable).where(eq(ordersTable.id, id)))[0];
const lines = async (id: number): Promise<(number | null)[][]> => (await ctx.db.select().from(orderItemsTable).where(eq(orderItemsTable.orderId, id)).orderBy(orderItemsTable.id))
  .map((l: any) => [Number(l.subtotal), Number(l.itemDiscount), l.billDiscountShare == null ? null : Number(l.billDiscountShare), l.netAmount == null ? null : Number(l.netAmount)]);
const rows = async (id: number) => ctx.db.select().from(orderDiscountsTable).where(eq(orderDiscountsTable.orderId, id)).orderBy(orderDiscountsTable.id);
const latte50 = (itemId: number) => ({ orderItemId: itemId, method: "amount", value: 50, reason: "Complaint" });
const pay = (who: string, id: number, body: Record<string, unknown>) => api(who, "PATCH", `/orders/${id}/payment`, { paymentStatus: "paid", ...body });
const setLimit = (v: string | null) => ctx.db.update(ledgerSettingsTable).set({ discountStaffLimitPct: v } as any);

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
  [{ id: t1 }] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 1, token: "tok1", isOccupied: true }).returning();
  [{ id: t2 }] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 2, token: "tok2", isOccupied: true }).returning();
  [{ id: room }] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 301, name: "301", token: "t301", isRoom: true }).returning();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  expect((await api("admin", "PATCH", "/stays-settings", { sulimhaCustomerId: sulimha })).status).toBe(200);
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });
beforeEach(() => { vi.setSystemTime(new Date(Date.now() + 61000)); });

describe("what the Pay dialog asks first", () => {
  it("GET /order-discount-settings says item discounts exist, the permissions and the limit", async () => {
    expect((await api("cashier", "GET", "/order-discount-settings")).body).toMatchObject({ itemDiscounts: true, canItem: false, canBill: true, staffLimitPct: null, reasons: ["Regular guest", "Complaint", "Promotion", "Manager approved"] });
    expect((await api("super", "GET", "/order-discount-settings")).body).toMatchObject({ canItem: true, canBill: true });
  });
});

describe("paying with discounts", () => {
  it("a supervisor: Rs 50 off a latte line, then 10% off the bill; saved with the payment, lines frozen, who and why kept", async () => {
    const b = await bill();
    const r = await pay("super", b.id, { discounts: { items: [latte50(b.items[0])], bill: { method: "percent", value: 10, reason: "Regular guest" } }, payments: [{ mode: "cash", amount: 405 }] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await order(b.id)).toMatchObject({ paymentStatus: "paid", totalAmount: "405.00", discountAmount: "95.00" });
    expect(await lines(b.id)).toEqual([[300, 50, 25, 225], [200, 0, 20, 180]]);
    expect((await rows(b.id)).map((x: any) => [x.scope, x.source, x.method, x.value, x.amount, x.reason, x.createdBy])).toEqual([
      ["item", "staff", "amount", "50.00", "50.00", "Complaint", "super"], ["bill", "staff", "percent", "10.00", "45.00", "Regular guest", "super"]]);
    // reprint: the bill read again (as the reprint does) carries the same lines and discounts
    const again = (await api("admin", "GET", `/orders/${b.id}`)).body;
    expect(again.items.map((i: any) => [Number(i.subtotal), Number(i.itemDiscount), Number(i.billDiscountShare), Number(i.netAmount)])).toEqual([[300, 50, 25, 225], [200, 0, 20, 180]]);
    expect(again.discounts).toHaveLength(2);
    expect((await api("admin", "POST", `/orders/${b.id}/print-log`, { billType: "tax_invoice", reason: "Customer asked for a copy" })).status).toBeLessThan(300);
    expect((await api("admin", "GET", `/orders/${b.id}`)).body.items.map((i: any) => Number(i.netAmount))).toEqual([225, 180]);
  });

  it("a bill with no discount: the same total as before, lines frozen at gross", async () => {
    const b = await bill();
    expect((await pay("cashier", b.id, { payments: [{ mode: "cash", amount: 500 }] })).status).toBe(200);
    expect(await lines(b.id)).toEqual([[300, 0, 0, 300], [200, 0, 0, 200]]);
    expect(await rows(b.id)).toEqual([]);
  });

  it("the server works out the total: a wrong till total is refused (409); payment parts must equal the discounted total", async () => {
    const b = await bill();
    const r = await pay("super", b.id, { finalTotal: 500, discounts: { items: [latte50(b.items[0])] }, payments: [{ mode: "cash", amount: 450 }] });
    expect(r.status).toBe(409);
    expect((await pay("super", b.id, { discounts: { items: [latte50(b.items[0])] }, payments: [{ mode: "cash", amount: 500 }] })).status).toBe(400);
    expect([(await order(b.id)).paymentStatus, (await rows(b.id)).length]).toEqual(["pending", 0]);
  });

  it("one transaction: a payment that fails leaves no discount and the bill as it was", async () => {
    const b = await bill();
    // credit without a customer is refused before anything is saved
    expect((await pay("super", b.id, { discounts: { items: [latte50(b.items[0])] }, payments: [{ mode: "credit", amount: 450 }] })).status).toBe(400);
    // a failure inside the transaction (a payment row the database refuses)
    await ctx.client.exec(`CREATE OR REPLACE FUNCTION test_fail_discount_pay() RETURNS trigger AS $$ BEGIN IF NEW.amount = 449.99 THEN RAISE EXCEPTION 'test failure'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql;
      DROP TRIGGER IF EXISTS test_fail_discount_pay ON order_payments; CREATE TRIGGER test_fail_discount_pay BEFORE INSERT ON order_payments FOR EACH ROW EXECUTE FUNCTION test_fail_discount_pay();`);
    const r = await pay("super", b.id, { discounts: { items: [{ ...latte50(b.items[0]), value: 50.01 }] }, payments: [{ mode: "cash", amount: 449.99 }] });
    expect(r.status).toBe(500);
    expect(await order(b.id)).toMatchObject({ paymentStatus: "pending", totalAmount: "500.00", discountAmount: "0.00" });
    expect([await rows(b.id), (await lines(b.id)).map(l => l[3])]).toEqual([[], [null, null]]);
    // and a double press writes the rows once
    const ok1 = await pay("super", b.id, { discounts: { items: [latte50(b.items[0])] }, payments: [{ mode: "cash", amount: 450 }] });
    const ok2 = await pay("super", b.id, { discounts: { items: [latte50(b.items[0])] }, payments: [{ mode: "cash", amount: 450 }] });
    expect([ok1.status, ok2.status, (await rows(b.id)).length]).toEqual([200, 200, 1]);
  });

  it("a reason is required for both kinds", async () => {
    const b = await bill();
    expect((await pay("super", b.id, { discounts: { bill: { method: "percent", value: 10, reason: "" } }, payments: [{ mode: "cash", amount: 450 }] })).body.error).toBe("Give a reason for the bill discount.");
    expect((await pay("super", b.id, { discounts: { items: [{ ...latte50(b.items[0]), reason: " " }] }, payments: [{ mode: "cash", amount: 450 }] })).body.error).toBe("Give a reason for the item discount.");
    expect((await api("super", "PATCH", `/orders/${b.id}/discount`, { discountPercent: 10 })).body.error).toBe("Give a reason for the bill discount.");
  });
});

describe("the permissions and the staff limit", () => {
  it("a cashier (staff) is refused an item discount; a bill discount is allowed (today's holders)", async () => {
    const b = await bill();
    const r = await pay("cashier", b.id, { discounts: { items: [latte50(b.items[0])] }, payments: [{ mode: "cash", amount: 450 }] });
    expect(r.status).toBe(403);
    expect(r.body.error).toBe("Needs permission: Give item discounts. Ask a supervisor or the admin.");
    expect((await pay("cashier", b.id, { discounts: { bill: { method: "amount", value: 25, reason: "Promotion" } }, payments: [{ mode: "cash", amount: 475 }] })).status).toBe(200);
  });

  it("with the staff limit on (10%), a cashier gives up to 10% of the line; more is refused", async () => {
    expect((await api("cashier", "PATCH", "/gl/settings", { discountStaffLimitPct: 10 })).status).toBe(403);
    expect((await api("admin", "PATCH", "/gl/settings", { discountStaffLimitPct: 150 })).status).toBe(400);
    expect((await api("admin", "PATCH", "/gl/settings", { discountStaffLimitPct: 10 })).status).toBe(200);
    expect((await api("cashier", "GET", "/order-discount-settings")).body.staffLimitPct).toBe(10);
    const b = await bill();
    const over = await pay("cashier", b.id, { discounts: { items: [{ orderItemId: b.items[0], method: "amount", value: 31, reason: "Regular guest" }] }, payments: [{ mode: "cash", amount: 469 }] });
    expect(over.status).toBe(403);
    expect(over.body.error).toMatch(/^Up to 10% of the item without the permission "Give item discounts" \(this is 10\.3%\)/);
    expect((await pay("cashier", b.id, { discounts: { items: [{ orderItemId: b.items[0], method: "percent", value: 10, reason: "Regular guest" }] }, payments: [{ mode: "cash", amount: 470 }] })).status).toBe(200);
    expect((await api("admin", "PATCH", "/gl/settings", { discountStaffLimitPct: null })).status).toBe(200);
  });

  it("the bill discount's limit applies once the owner takes the permission away (here: no permission in the code for reception)", async () => {
    await setLimit("5.00");
    const { can } = await import("../lib/access");
    expect(await can("staff", "pos", "pos_bill_discount")).toBe(true);
    expect(await can("staff", "pos", "pos_item_discount")).toBe(false);
    expect(await can("supervisor", "pos", "pos_item_discount")).toBe(true);
    await setLimit(null);
  });
});

describe("the bill in other states", () => {
  it("split payment: the parts add up to the discounted total", async () => {
    const b = await bill();
    const r = await pay("super", b.id, { discounts: { items: [latte50(b.items[0])] }, payments: [{ mode: "cash", amount: 200 }, { mode: "nabil_qr", amount: 250 }] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(Number((await order(b.id)).totalAmount)).toBe(450);
  });

  it("on credit, part-paid by a receipt, then an item-wise credit note credits the discounted line's own net", async () => {
    const b = await bill({ loyaltyCustomerId: priya });
    expect((await pay("super", b.id, { loyaltyCustomerId: priya, discounts: { items: [{ orderItemId: b.items[1], method: "percent", value: 50, reason: "Complaint" }] }, payments: [{ mode: "credit", amount: 400 }] })).status).toBe(200);
    expect(await lines(b.id)).toEqual([[300, 0, 0, 300], [200, 100, 0, 100]]);
    const rc = await api("acct", "POST", "/receipts", { customerId: priya, amount: 150, mode: "cash", allocations: [{ orderId: b.id, amount: 150 }] });
    expect(rc.status, JSON.stringify(rc.body)).toBe(201);
    const inv = (await api("acct", "GET", `/receivables/invoices/${b.id}`)).body;
    expect(inv.items.map((i: any) => i.netUnitPrice)).toEqual([150, 100]); // the average would be 120 and 160
    const cn = await api("acct", "POST", "/credit-notes", { orderId: b.id, reason: "Cake returned", lines: [{ orderItemId: b.items[1], quantity: 1 }] });
    expect(cn.status, JSON.stringify(cn.body)).toBe(201);
    expect(Number(cn.body.subtotal ?? cn.body.note?.subtotal)).toBe(100);
  });

  it("Wrong customer: the re-issued invoice carries the same lines and discounts", async () => {
    const b = await bill({ loyaltyCustomerId: priya });
    expect((await pay("super", b.id, { loyaltyCustomerId: priya, discounts: { items: [latte50(b.items[0])] }, payments: [{ mode: "credit", amount: 450 }] })).status).toBe(200);
    const mv = await api("admin", "POST", `/receivables/invoices/${b.id}/move`, { customerId: sulimha, reason: "Billed to the wrong guest" });
    expect(mv.status, JSON.stringify(mv.body)).toBe(201);
    const n = mv.body.newInvoice.orderId;
    expect(await lines(n)).toEqual([[300, 50, 0, 250], [200, 0, 0, 200]]);
    expect((await rows(n)).map((x: any) => [x.scope, x.amount, x.reason])).toEqual([["item", "50.00", `Complaint (re-issued from ${(await order(b.id)).invoiceNumber})`]]);
  });

  it("NC: discounts cannot be sent with it; a reward already on the bill is taken off", async () => {
    const b = await bill();
    expect((await pay("super", b.id, { isNc: true, ncPersonName: "Owner", discounts: { items: [latte50(b.items[0])] } })).status).toBe(400);
    expect((await api("cashier", "PATCH", `/orders/${b.id}/discount`, { discountPercent: 0, rewardItemId: b.items[0] })).status).toBe(200);
    expect((await pay("super", b.id, { isNc: true, ncPersonName: "Owner" })).status).toBe(200);
    expect(await order(b.id)).toMatchObject({ isNc: true, discountAmount: "0.00" });
    expect((await rows(b.id)).map((x: any) => [x.source, x.reversesId != null, x.reason.startsWith(x.reversesId != null ? "Bill made complimentary" : "Loyalty reward")])).toEqual([["loyalty_reward", false, true], ["loyalty_reward", true, true]]);
  });

  it("a hotel breakfast bill takes no discount", async () => {
    const st = await api("rec", "POST", "/stays", { idType: "citizenship", idNo: "CZ-9", tableId: room, guestName: "Mr Guest", adults: 1, children: 0, breakfastIncluded: true, checkIn: "2026-12-27", checkOut: "2026-12-29" });
    expect(st.status, JSON.stringify(st.body)).toBe(201);
    const b = await bill({ tableId: room }, [[breakfastItem, 1, 800]]);
    const r = await pay("super", b.id, { roomCharge: { stayId: st.body.id, kind: "breakfast", breakfasts: 1 }, discounts: { bill: { method: "percent", value: 10, reason: "Promotion" } } });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/fixed price/);
    expect((await pay("super", b.id, { roomCharge: { stayId: st.body.id, kind: "breakfast", breakfasts: 1 } })).status).toBe(200);
    expect(await lines(b.id)).toEqual([[800, 0, 0, 800]]);
  });

  it("a loyalty reward undone on an open bill: a reversing row, the price back on the bill, then paid without it", async () => {
    const b = await bill();
    const g = await api("cashier", "PATCH", `/orders/${b.id}/discount`, { discountPercent: 0, rewardItemId: b.items[0], comment: "Level 2" });
    expect(Number(g.body.totalAmount)).toBe(350);
    const row = (await rows(b.id))[0];
    expect((await api("cashier", "POST", `/orders/${b.id}/discounts/${row.id}/reverse`, { reason: "" })).status).toBe(400);
    const u = await api("cashier", "POST", `/orders/${b.id}/discounts/${row.id}/reverse`, { reason: "Wrong guest" });
    expect(u.status, JSON.stringify(u.body)).toBe(200);
    expect(await order(b.id)).toMatchObject({ totalAmount: "500.00", discountAmount: "0.00" });
    expect((await api("cashier", "POST", `/orders/${b.id}/discounts/${row.id}/reverse`, { reason: "again" })).status).toBe(400);
    expect((await pay("cashier", b.id, { payments: [{ mode: "cash", amount: 500 }] })).status).toBe(200);
    expect(await lines(b.id)).toEqual([[300, 0, 0, 300], [200, 0, 0, 200]]);
  });

  it("a reward given on the old route then a staff discount with the payment: reward first, then the bill %", async () => {
    const b = await bill();
    expect((await api("cashier", "PATCH", `/orders/${b.id}/discount`, { discountPercent: 0, rewardItemId: b.items[0], comment: "Level 2" })).status).toBe(200);
    const r = await pay("super", b.id, { discounts: { bill: { method: "percent", value: 10, reason: "Regular guest" } }, payments: [{ mode: "cash", amount: 315 }] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await lines(b.id)).toEqual([[300, 150, 15, 135], [200, 0, 20, 180]]);
  });

  it("moved to another table: the discount rows go with the items (a reversal and a copy)", async () => {
    const a = await bill({ tableId: t1 });
    const target = await bill({ tableId: t2 }, [[cake, 1, 200]]);
    expect((await api("cashier", "PATCH", `/orders/${a.id}/discount`, { discountPercent: 0, rewardItemId: a.items[0], comment: "Level 1" })).status).toBe(200);
    expect((await api("cashier", "PATCH", `/orders/${a.id}/table`, { tableId: t2 })).status).toBe(200);
    expect(await order(target.id)).toMatchObject({ discountAmount: "150.00" });
    expect((await rows(a.id)).length).toBe(2);
    const moved = await rows(target.id);
    expect(moved.map((x: any) => [x.orderItemId, x.amount])).toEqual([[a.items[0], "150.00"]]);
    expect((await pay("super", target.id, { payments: [{ mode: "cash", amount: 550 }] })).status).toBe(200);
    expect((await lines(target.id)).map(l => l[3])).toEqual([150, 200, 200]); // the moved latte (Rs 300 less one free), both cakes
  });

  it("corrected and cancelled after payment: the discounts stay as history, the refund is the discounted total", async () => {
    const b = await bill();
    expect((await pay("super", b.id, { discounts: { items: [latte50(b.items[0])] }, payments: [{ mode: "cash", amount: 450 }] })).status).toBe(200);
    expect((await api("admin", "PATCH", `/orders/${b.id}/discount`, { discountPercent: 5, comment: "late" })).status).toBe(400); // paid: a correction instead
    const c = await api("admin", "POST", `/orders/${b.id}/corrections`, { correctionType: "credit", amount: 451, reason: "Overcharged" });
    expect(c.status).toBeGreaterThanOrEqual(400); // more than the discounted bill
    expect((await api("super", "POST", "/cash/open", { date: "2026-12-27", openingBalance: 1000 })).status).toBeLessThan(300);
    const x = await api("super", "PATCH", `/orders/${b.id}/cancel`, { reason: "Customer changed mind", refundFrom: "owner" });
    expect(x.status, JSON.stringify(x.body)).toBeLessThan(300);
    expect((await rows(b.id)).length).toBe(1);
    const corr = (await api("admin", "GET", `/orders/${b.id}/corrections`)).body;
    expect(corr.map((c: any) => Number(c.amount))).toEqual([450]);
  });

  it("the POS no longer takes a discount with a new order", async () => {
    const r = await api("cashier", "POST", "/orders", { tableId: t1, discountAmount: 50, items: [{ menuItemId: latte, quantity: 1 }] });
    expect(r.status).toBe(400);
  });
});

describe("the Discounts report", () => {
  it("lists every discount with who and why, sums by person and reason, and item sales with gross, discount and net", async () => {
    const r = (await api("acct", "GET", "/reports/discounts?from=2026-12-27&to=2026-12-28")).body;
    expect(r.discounts.length).toBeGreaterThan(5);
    expect(r.discounts.find((x: any) => x.reason === "Complaint" && x.by === "super")).toMatchObject({ item: "Latte", given: "Rs 50.00", amount: 50 });
    expect(r.byPerson.map((p: any) => p.name)).toContain("super");
    const lat = r.items.find((i: any) => i.item === "Latte");
    expect(Math.round((lat.gross - lat.discount - lat.net) * 100)).toBe(0);
    expect(r.itemTotals.gross).toBeGreaterThan(r.itemTotals.net);
    for (const format of ["xlsx", "pdf"]) {
      const f = await fetch(`${base}/reports/export/discounts?from=2026-12-27&to=2026-12-28&format=${format}`, { headers: { Authorization: `Bearer ${tokens.acct}` } });
      expect(f.status, format).toBe(200);
      expect(f.headers.get("content-disposition")).toMatch(/Discounts/);
    }
    expect((await api("cashier", "GET", "/reports/discounts?from=2026-12-27&to=2026-12-28")).status).toBe(403);
  });
});

describe("VAT on the discounted amount (answer a)", () => {
  it("while VAT is in force: taxable = the lines' nets, VAT once on it", async () => {
    expect((await api("admin", "PATCH", "/gl/settings", { vatNumber: "194139113", vatStartDate: "2026-12-28" })).status).toBe(200);
    const rate = (await api("acct", "GET", "/gl/tax-rates")).body.find((r: any) => r.tax === "vat");
    expect((await api("acct", "POST", `/gl/tax-rates/${rate.id}/confirm`)).status).toBe(200);
    expect((await api("admin", "PATCH", "/gl/settings", { vatEnabled: true, confirmText: "SWITCH ON VAT" })).status).toBe(200);
    vi.setSystemTime(new Date("2026-12-28T05:00:00Z")); sign();
    const b = await bill();
    const r = await pay("super", b.id, { discounts: { items: [latte50(b.items[0])], bill: { method: "percent", value: 10, reason: "Regular guest" } }, payments: [{ mode: "cash", amount: 457.65 }] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await order(b.id)).toMatchObject({ taxableAmount: "405.00", vatAmount: "52.65", totalAmount: "457.65", discountAmount: "95.00" });
    expect((await lines(b.id)).reduce((s, l) => s + (l[3] ?? 0), 0)).toBe(405);
  });
});

describe("migration 079", () => {
  it("runs on a database built by every migration, twice; the table refuses a bad row and TRUNCATE, keeps history", async () => {
    const { readdirSync } = await import("node:fs");
    const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
    const db = await freshDb();
    try {
      for (const f of readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f)).sort()) await db.client.exec(readFileSync(dir + f, "utf8"));
      await db.client.exec(readFileSync(dir + "079_item_discounts.sql", "utf8"));
      const trg = (await db.client.query<any>(`SELECT tgname FROM pg_trigger WHERE tgrelid = 'order_discounts'::regclass AND NOT tgisinternal ORDER BY 1`)).rows.map((r: any) => r.tgname);
      expect(trg).toEqual(["order_discounts_no_truncate", "order_discounts_row_history"]);
      const { rows: [o] } = await db.client.query<any>(`INSERT INTO orders (total_amount) VALUES (100) RETURNING id`);
      const bad = [`(${o.id}, NULL, 'item', 'staff', 'amount', 5, 5, 'x', 'me')`, `(${o.id}, NULL, 'bill', 'staff', 'percent', 101, 5, 'x', 'me')`, `(${o.id}, NULL, 'bill', 'staff', 'amount', 5, 5, '  ', 'me')`, `(${o.id}, NULL, 'bill', 'someone', 'amount', 5, 5, 'x', 'me')`];
      for (const v of bad) await expect(db.client.query(`INSERT INTO order_discounts (order_id, order_item_id, scope, source, method, value, amount, reason, created_by) VALUES ${v}`)).rejects.toThrow();
      const { rows: [r] } = await db.client.query<any>(`INSERT INTO order_discounts (order_id, scope, source, method, value, amount, reason, created_by) VALUES (${o.id}, 'bill', 'staff', 'percent', 10, 10, 'Promotion', 'me') RETURNING id`);
      await db.client.query(`UPDATE order_discounts SET reason = 'changed' WHERE id = ${r.id}`);
      expect((await db.client.query<any>(`SELECT count(*)::int AS n FROM row_history WHERE table_name = 'order_discounts'`)).rows[0].n).toBe(1);
      await expect(db.client.query(`TRUNCATE order_discounts`)).rejects.toThrow();
      await expect(db.client.query(`UPDATE ledger_settings SET discount_staff_limit_pct = 0`)).rejects.toThrow();
    } finally { await db.client.close(); }
  }, 300000);
});

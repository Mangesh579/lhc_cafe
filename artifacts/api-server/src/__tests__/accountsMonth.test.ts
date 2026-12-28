// A whole month of the café's books on the real routes (2026-11-30): Poush 2083, the first ledger month, with realistic
// dummy data for every money function: opening balances; sales in each mode (split, credit, NC, a Rs 0 reward bill, a
// Sulimha machine); the drawer with a short; petty cash; card, QR and Sulimha settlements; receipts with TDS; credit notes;
// purchases (credit, cash, VAT), a supplier payment and a debit note; expenses with TDS; waste and a stock count; room
// stays (breakfast to Sulimha, extras paid at check-out); a school admission, fee receipt and earning; payroll approved,
// posted and paid; VAT switched on mid-month; every day posted, the month closed, then the VAT and TDS paid in Magh.
// Then the books are checked against each other: the trial balance and balance sheet balance, profit agrees, and every
// control account equals its own register (customers, suppliers, drawer, card machines, Sulimha, TDS, VAT, course fees,
// salaries). PGlite + every migration.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});
vi.mock("resend", () => ({ Resend: class { emails = { send: async () => ({ id: "test" }) }; } }));

import { usersTable, menuItemsTable, menuCategoriesTable, inventoryItemsTable, recipesTable, cafeTablesTable, loyaltyCustomersTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";
import { bsMonthRange } from "../lib/fiscal";
import { addDays } from "../lib/ledgerData";

const POUSH = bsMonthRange(2083, 9);
const D = (n: number) => addDays(POUSH.fromDay, n - 1); // Poush n
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
let sign: () => void = () => {};
const setNow = (day: string, hhmmUtc = "06:00") => { vi.setSystemTime(new Date(`${day}T${hhmmUtc}:00Z`)); sign(); };
const refusals: string[] = [];
const r2 = (n: number) => Math.round(n * 100) / 100;

async function call(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
// every money step must be accepted; a refusal is kept and fails the test at the end with its message
async function ok(who: string, method: string, path: string, body?: unknown) {
  const r = await call(who, method, path, body);
  if (r.status >= 400) refusals.push(`${method} ${path} (${who}) -> ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
  return r.body;
}

const ids: Record<string, number> = {};
const menu: Record<string, number> = {};
const inv: Record<string, number> = {};
const orders: Record<string, any> = {};

async function sale(key: string, table: number, lines: [string, number][], pay: [string, number][] | "credit" | { nc: string } | Record<string, unknown>, customer?: number) {
  const o = await ok("staff", "POST", "/orders", { tableId: ids[`t${table}`], items: lines.map(([n, q]) => ({ menuItemId: menu[n], quantity: q })), loyaltyCustomerId: customer });
  if (!o?.id) return;
  const vat = (await call("staff", "GET", `/orders/${o.id}/vat-preview`)).body;
  const total = vat?.active ? r2(Number(vat.total ?? Number(o.totalAmount) * 1.13)) : Number(o.totalAmount);
  let body: any;
  if (pay === "credit") body = { paymentStatus: "paid", payments: [{ mode: "credit", amount: total }] };
  else if (Array.isArray(pay)) body = { paymentStatus: "paid", payments: pay.map(([m, a]) => ({ mode: m, amount: a === 0 ? r2(total - pay.reduce((t, [, x]) => t + x, 0)) : a })) };
  else if ("nc" in pay) body = { paymentStatus: "paid", isNc: true, ncPersonName: pay.nc, ncReason: "owner's guest" };
  else {
    const { discountPercent, ...rest } = pay as any;
    if (discountPercent) await ok("supervisor", "PATCH", `/orders/${o.id}/discount`, { discountPercent, comment: "Loyalty reward level 2" });
    body = { paymentStatus: "paid", ...rest };
  }
  const p = await ok("staff", "PATCH", `/orders/${o.id}/payment`, body);
  orders[key] = { id: o.id, ...(p?.order ?? p ?? {}) };
}
async function drawerClose(day: string, short = 0) {
  const d = (await call("supervisor", "GET", `/cash/day?date=${day}`)).body;
  return ok("supervisor", "POST", "/cash/close", { date: day, counted: r2(d.expected - short), note: short ? "Rs 20 short, counted twice" : undefined });
}
async function postUpTo(last: string) {
  const days = (await call("accountant", "GET", "/gl/days")).body.days.filter((x: any) => x.status === "not posted" && x.day <= last).map((x: any) => x.day).sort();
  for (const d of days) await ok("accountant", "POST", `/gl/days/${d}/post`, { note: "quiet day" });
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  ctx = await freshDb();
  const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
  for (const f of readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f) && true).sort()) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  const users: [string, number][] = [];
  for (const role of ["admin", "accountant", "supervisor", "staff", "head_barista", "reception"]) {
    const [u] = await ctx.db.insert(usersTable).values({ username: role, passwordHash: "x", role }).returning();
    users.push([role, u.id]);
  }
  sign = () => { for (const [role, id] of users) tokens[role] = signToken({ id, username: role, role, tokenVersion: 0 }); };
  setNow(D(1), "02:00");
  // the menu, stock and recipes (set-up, not money)
  const [coffee] = await ctx.db.insert(menuCategoriesTable).values({ name: "Coffee", revenueKind: "beverage" }).returning();
  const [kitchen] = await ctx.db.insert(menuCategoriesTable).values({ name: "Kitchen", revenueKind: "food" }).returning();
  for (const [name, price, cat, extra] of [["Cafe Latte", 280, coffee.id, {}], ["Americano", 220, coffee.id, {}], ["Club Sandwich", 480, kitchen.id, {}], ["Chicken Momo", 350, kitchen.id, {}],
    ["Continental Breakfast", 650, kitchen.id, { isBreakfast: true }]] as const)
    [{ id: menu[name] }] = await ctx.db.insert(menuItemsTable).values({ name, price: String(price), categoryId: cat, ...extra }).returning();
  for (const [name, unit, department, stock, cost] of [["Whole Milk", "l", "drink", 40, 110], ["Espresso Beans", "kg", "drink", 5, 2400], ["Bread", "pc", "kitchen", 60, 25], ["Chicken", "kg", "kitchen", 10, 620]] as const)
    [{ id: inv[name] }] = await ctx.db.insert(inventoryItemsTable).values({ name, unit, department, currentStock: String(stock), costPerUnit: String(cost) }).returning();
  await ctx.db.insert(recipesTable).values([
    { menuItemId: menu["Cafe Latte"], inventoryItemId: inv["Whole Milk"], quantityRequired: "0.22" }, { menuItemId: menu["Cafe Latte"], inventoryItemId: inv["Espresso Beans"], quantityRequired: "0.018" },
    { menuItemId: menu["Americano"], inventoryItemId: inv["Espresso Beans"], quantityRequired: "0.018" }, { menuItemId: menu["Club Sandwich"], inventoryItemId: inv["Bread"], quantityRequired: "3" },
    { menuItemId: menu["Chicken Momo"], inventoryItemId: inv["Chicken"], quantityRequired: "0.15" }, { menuItemId: menu["Continental Breakfast"], inventoryItemId: inv["Bread"], quantityRequired: "2" },
  ]);
  for (let t = 1; t <= 6; t++) [{ id: ids[`t${t}`] }] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: t, name: `Table ${t}`, token: `tok${t}` }).returning();
  [{ id: ids.room }] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 21, name: "103", token: "tok103", isRoom: true }).returning();
  [{ id: ids.sulimha }] = await ctx.db.insert(loyaltyCustomersTable).values({ name: "Sulimha Durbar", phone: "015550101", email: "accounts@sulimha.example", pan: "300000001" } as any).returning();
  [{ id: ids.club }] = await ctx.db.insert(loyaltyCustomersTable).values({ name: "Kathmandu Coffee Club", phone: "9801000004", email: "club@example.com", pan: "609876543" } as any).returning();
  [{ id: ids.priya }] = await ctx.db.insert(loyaltyCustomersTable).values({ name: "Priya Shrestha", phone: "9841000001", email: "priya@example.com", totalPoints: 500 } as any).returning();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(process.env.DEV_SERVER ? 3999 : 0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 300000);

afterAll(async () => {
  await new Promise(r => server?.close(r));
  await ctx?.client.close();
  vi.useRealTimers();
});

describe("Poush 2083 on the real routes", { timeout: 600000 }, () => {
  it("opening balances: the system's stock, the banks typed in, confirmed by the admin", async () => {
    await ok("admin", "PATCH", "/stays-settings", { sulimhaCustomerId: ids.sulimha, breakfastPrice: 800 });
    await ok("admin", "POST", "/gl/opening/fill");
    await ok("admin", "POST", "/gl/opening/lines", { accountCode: "1100", debit: 5000, memo: "Drawer float" });
    await ok("admin", "POST", "/gl/opening/lines", { accountCode: "1200", debit: 300000, memo: "Nabil statement 15 Dec" });
    await ok("admin", "POST", "/gl/opening/lines", { accountCode: "1210", debit: 100000, memo: "HBL statement 15 Dec" });
    await ok("admin", "POST", "/gl/opening/lines", { accountCode: "1600", debit: 800000, memo: "Espresso machine, grinders, furniture" });
    await ok("admin", "POST", "/gl/opening/lines", { accountCode: "3000", credit: 1000000, memo: "Owner's capital" });
    await ok("admin", "POST", "/gl/opening/confirm");
    // suppliers and employees
    ids.dairy = (await ok("admin", "POST", "/suppliers", { name: "Himalayan Dairy Pvt Ltd", pan: "601234567", creditDays: 15 }))?.id;
    ids.roaster = (await ok("admin", "POST", "/suppliers", { name: "Everest Roasters", pan: "602345678", creditDays: 30, vatRegistered: true }))?.id;
    ids.plumber = (await ok("admin", "POST", "/suppliers", { name: "Ram Plumbing Works", pan: "603456789", supplierType: "service" }))?.id;
    for (const [name, dept, basic, pan] of [["Anita Tamang", "service", 22000, "111222333"], ["Ramesh Bista", "kitchen", 32000, "111222334"], ["Sagar Lama", "school", 35000, "111222335"]] as const) {
      const e = await ok("admin", "POST", "/payroll/employees", { name, joinDate: "2025-06-01", department: dept, pan, otRate: 200 });
      if (e?.id) { ids[name] = e.id; await ok("admin", "POST", `/payroll/employees/${e.id}/structures`, { effectiveFrom: "2025-06-01", basic, allowances: [{ name: "Dearness", amount: 3000, taxable: true }] }); }
    }
  });

  it("Poush 1: a busy day of sales, petty cash, a purchase on credit; the drawer is Rs 20 short", async () => {
    setNow(D(1), "03:00");
    await ok("supervisor", "POST", "/cash/open", { date: D(1), openingBalance: 5000 });
    await sale("cash1", 1, [["Cafe Latte", 2], ["Club Sandwich", 1]], [["cash", 0]]);
    await sale("qr1", 2, [["Americano", 2]], [["nabil_qr", 0]], ids.priya);
    await sale("split1", 3, [["Chicken Momo", 3], ["Cafe Latte", 1]], [["cash", 500], ["card_nabil", 0]]);
    await sale("hbl1", 4, [["Club Sandwich", 2]], [["card_hbl", 0]]);
    await sale("credit1", 5, [["Chicken Momo", 4], ["Americano", 4]], "credit", ids.club);
    await sale("sulimhaCard1", 6, [["Cafe Latte", 3]], [["card_sulimha_nabil", 0]]);
    await sale("nc1", 1, [["Cafe Latte", 1]], { nc: "Owner's guest Mr. Joshi" });
    await sale("reward1", 2, [["Americano", 1]], { discountPercent: 100, finalTotal: 0, payments: [] }, ids.priya);
    await ok("supervisor", "POST", "/cash/payout", { date: D(1), category: "Dishwashing and cleaning supplies", amount: 450, description: "Phenyl and mop", vendor: "Local shop" });
    await ok("accountant", "POST", "/purchase-bills", { supplierId: ids.dairy, pan: "601234567", billNumber: "HD-2231", billDate: D(1), addsToStock: true, terms: "credit", creditDays: 15, lines: [{ inventoryItemId: inv["Whole Milk"], quantity: 40, amount: 4400 }] });
    await ok("accountant", "POST", "/purchase-bills", { supplierId: ids.dairy, pan: "601234567", billNumber: "HD-2232", billDate: D(1), addsToStock: true, terms: "cash", paidVia: "drawer", lines: [{ inventoryItemId: inv["Bread"], quantity: 40, amount: 1000 }] });
    await drawerClose(D(1), 20);
  });

  it("Poush 2: settlements of Poush 1, a receipt with TDS, a credit note, a room stay, waste and a stock count", async () => {
    setNow(D(2), "03:00");
    await postUpTo(D(1)); // the accountant posts yesterday each morning
    await ok("supervisor", "POST", "/cash/open", { date: D(2), openingBalance: (await call("supervisor", "GET", `/cash/day?date=${D(1)}`)).body.record?.countedClosing ?? 0 });
    // card machines settle the next day less their fee; QR in full
    const amt = (o: string, mode: string) => Number((orders[o]?.payments ?? []).find((p: any) => p.mode === mode)?.amount ?? 0);
    const nabil = amt("split1", "card_nabil"), hbl = amt("hbl1", "card_hbl"), qr = amt("qr1", "nabil_qr"), sul = amt("sulimhaCard1", "card_sulimha_nabil");
    await ok("accountant", "POST", "/settlements", { machine: "nabil_pos", day: D(1), received: r2(nabil * (1 - 0.0275)), settledOn: D(2), reference: "NABIL-SET-1", expectedGross: nabil, bankAccount: "nabil" });
    await ok("accountant", "POST", "/settlements", { machine: "hbl_pos", day: D(1), received: r2(hbl * 0.97), settledOn: D(2), reference: "HBL-SET-1", expectedGross: hbl, bankAccount: "hbl" });
    await ok("accountant", "POST", "/settlements", { machine: "qr", day: D(1), received: qr, settledOn: D(2), reference: "QR-SET-1", expectedGross: qr, bankAccount: "nabil" });
    await ok("accountant", "POST", "/settlements", { machine: "sulimha_nabil_pos", day: D(1), received: r2(sul * (1 - 0.0275)), settledOn: D(2), reference: "SUL-TRF-1", expectedGross: sul, bankAccount: "nabil" });
    // the club pays part of its invoice by bank, withholding 1.5% TDS
    const c1 = Number(orders.credit1?.totalAmount ?? 0);
    await ok("accountant", "POST", "/receipts", { customerId: ids.club, mode: "bank", bankAccount: "nabil", reference: "CLUB-TT-1", amount: r2(1000 - 15), tdsAmount: 15, tdsReference: "eTDS-CLUB-1", allocations: [{ orderId: orders.credit1?.id, amount: 1000 }] });
    // one momo was cold: an item-wise credit note
    const inv1 = (await call("accountant", "GET", `/receivables/invoices/${orders.credit1?.id}`)).body;
    const momo = (inv1?.items ?? []).find((i: any) => /Momo/.test(i.name ?? ""));
    await ok("accountant", "POST", "/credit-notes", { orderId: orders.credit1?.id, reason: "one plate was cold", lines: [{ orderItemId: momo?.orderItemId ?? momo?.id, quantity: 1 }] });
    expect(c1).toBeGreaterThan(1000);
    // a room stay: breakfast billed to Sulimha, an extra on the guest, paid at check-out in cash
    const stay = await ok("reception", "POST", "/stays", { idType: "citizenship", idNo: "CZ-1", tableId: ids.room, guestName: "Emma Clarke", phone: "9812345678", adults: 2, children: 0, breakfastIncluded: true, checkIn: D(1), checkOut: D(2) });
    const bo = await ok("staff", "POST", "/orders", { tableId: ids.room, items: [{ menuItemId: menu["Continental Breakfast"], quantity: 2 }] });
    await ok("staff", "PATCH", `/orders/${bo?.id}/payment`, { paymentStatus: "paid", roomCharge: { stayId: stay?.id, kind: "breakfast", breakfasts: 2 } });
    const eo = await ok("staff", "POST", "/orders", { tableId: ids.room, items: [{ menuItemId: menu["Club Sandwich"], quantity: 1 }] });
    await ok("staff", "PATCH", `/orders/${eo?.id}/payment`, { paymentStatus: "paid", roomCharge: { stayId: stay?.id, kind: "extra" } });
    const guest = stay?.customerId;
    await ok("supervisor", "POST", "/receipts", { customerId: guest, mode: "cash", amount: 480, allocations: [{ orderId: eo?.id, amount: 480 }] });
    await ok("reception", "POST", `/stays/${stay?.id}/close`, {});
    // waste and a stock count
    await ok("supervisor", "POST", "/waste", { inventoryItemId: inv["Whole Milk"], itemName: "Whole Milk", quantity: 2, unit: "l", reason: "spoiled", department: "drink" });
    await ok("admin", "POST", `/inventory/${inv["Chicken"]}/adjust`, { quantity: -0.5, reason: "monthly count" });
    // a return of 5 l of milk to the dairy: a debit note
    const bills = (await call("accountant", "GET", "/purchase-bills")).body;
    const hd = bills.bills.find((b: any) => b.billNumber === "HD-2231");
    ids.hd = hd?.id;
    const line = (await call("accountant", "GET", `/purchase-bills/${hd?.id}`)).body.items.find((i: any) => i.inventoryItemId === inv["Whole Milk"]);
    await ok("accountant", "POST", "/debit-notes", { noteDate: D(2), reason: "Returned sour milk", billId: hd?.id, lines: [{ billItemId: line?.id, quantity: 5 }] });
    await drawerClose(D(2));
  });

  it("Poush 3-5: rent and a plumber with TDS, the dairy paid, a school admission and its fee, a deposit to the bank", async () => {
    setNow(D(3), "03:00");
    await postUpTo(D(2));
    ids.phone = (await ok("accountant", "POST", "/expenses", { expenseDate: D(3), type: "indirect", category: "Internet and telephone", amount: 3000, paymentMethod: "bank_transfer", bankAccount: "hbl", billNumber: "WL-88", billType: "pan", supplierPan: "304455667" }))?.id;
    await ok("accountant", "POST", "/expenses", { expenseDate: D(3), type: "indirect", category: "Rent and property maintenance", amount: 85000, paymentMethod: "bank_transfer", bankAccount: "nabil", billNumber: "R-11", billType: "pan", supplierPan: "302211445" });
    await ok("accountant", "POST", "/expenses", { expenseDate: D(3), type: "indirect", category: "Equipment maintenance and repairs", amount: 4000, paymentMethod: "cheque", bankAccount: "hbl", billNumber: "RPW-7", billType: "pan", supplierPan: "603456789", tdsType: "service_pan" });
    await ok("accountant", "POST", "/supplier-payments", { supplierId: ids.dairy, paymentDate: D(3), amount: 3850, paidVia: "online", reference: "NABIL-ONL-9", paidFromAccount: "nabil", allocations: [{ billId: ids.hd, amount: 3850 }] });
    const course = await ok("admin", "POST", "/school/courses", { code: "BB-1", name: "Barista Basics", fee: 25000, lengthDays: 15 });
    const batch = await ok("admin", "POST", "/school/batches", { courseId: course?.id, name: "Poush morning", startDate: D(4), capacity: 8, trainer: "Sagar" });
    const en = await ok("head_barista", "POST", "/school/enrolments", { batchId: batch?.id, newStudent: { name: "Nisha Karki", phone: "9860000011" } });
    ids.student = en?.customerId; ids.feeInvoice = en?.invoice?.id; ids.batch = batch?.id;
    setNow(D(4), "03:00");
    await postUpTo(D(3));
    await ok("supervisor", "POST", "/cash/open", { date: D(4), openingBalance: (await call("supervisor", "GET", `/cash/day?date=${D(2)}`)).body.record?.countedClosing ?? 0 });
    await ok("head_barista", "POST", "/receipts", { customerId: ids.student, mode: "cash", amount: 15000, allocations: [{ feeInvoiceId: ids.feeInvoice, amount: 15000 }] });
    await sale("cash4", 1, [["Cafe Latte", 4], ["Chicken Momo", 2]], [["cash", 0]]);
    await ok("accountant", "POST", "/cash/movements", { date: D(4), kind: "deposit", amount: 10000, bankAccount: "nabil", reference: "DEP-1" });
    await drawerClose(D(4));
  });

  it("Poush 6: VAT switched on from today: a VAT sale and a VAT purchase bill", async () => {
    setNow(D(5), "03:00");
    await postUpTo(D(4));
    // a late change: the internet bill of Poush 3 (already posted) was entered twice; voided today, reversed today
    await ok("accountant", "POST", `/expenses/${ids.phone}/void`, { reason: "entered twice" });
    await ok("admin", "PATCH", "/gl/settings", { vatNumber: "194139113", vatRegistration: { number: "194139113", registeredOn: "2026-12-01" }, vatStartDate: D(6) });
    const rate = (await call("accountant", "GET", "/gl/tax-rates")).body.find((r: any) => r.tax === "vat");
    await ok("accountant", "POST", `/gl/tax-rates/${rate?.id}/confirm`);
    await ok("admin", "PATCH", "/gl/settings", { vatEnabled: true, confirmText: "SWITCH ON VAT" });
    setNow(D(6), "03:00");
    await postUpTo(D(5));
    await ok("supervisor", "POST", "/cash/open", { date: D(6), openingBalance: (await call("supervisor", "GET", `/cash/day?date=${D(4)}`)).body.record?.countedClosing ?? 0 });
    await sale("vat6", 2, [["Club Sandwich", 2], ["Americano", 2]], [["cash", 0]]);
    await sale("vatCredit6", 3, [["Chicken Momo", 2]], "credit", ids.club);
    await ok("accountant", "POST", "/purchase-bills", { supplierId: ids.roaster, pan: "602345678", billNumber: "ER-501", billDate: D(6), addsToStock: true, billType: "vat", terms: "credit", creditDays: 30, lines: [{ inventoryItemId: inv["Espresso Beans"], quantity: 5, amount: 12000, vatAmount: 1560 }] });
    await drawerClose(D(6));
  });

  it("Poush 10-15: a second student (VAT now on) pays in full by bank, withdraws after 5 of 15 days, and is refunded the rest", async () => {
    setNow(D(10), "03:00");
    await postUpTo(D(9));
    const batch = await ok("admin", "POST", "/school/batches", { courseId: (await call("admin", "GET", "/school/courses")).body?.[0]?.id ?? (await call("admin", "GET", "/school/courses")).body?.courses?.[0]?.id, name: "Poush evening", startDate: D(10), capacity: 8, trainer: "Sagar" });
    const en = await ok("head_barista", "POST", "/school/enrolments", { batchId: batch?.id, newStudent: { name: "Aayush Thapa", phone: "9860000012" } });
    ids.student2 = en?.customerId;
    const rc = await ok("accountant", "POST", "/receipts", { customerId: en?.customerId, mode: "bank", bankAccount: "hbl", reference: "HBL-TT-77", amount: 28250, allocations: [{ feeInvoiceId: en?.invoice?.id, amount: 28250 }] }); // VAT is on: 25000 + 13%
    setNow(D(15), "03:00");
    await postUpTo(D(14));
    await ok("accountant", "POST", `/school/enrolments/${en?.enrolment?.id ?? en?.id}/withdraw`, { lastDay: D(14), reason: "moved to Pokhara" });
    const left = (await call("accountant", "GET", `/receipts/${rc?.id}`)).body;
    await ok("accountant", "POST", "/school/refunds", { receiptId: rc?.id, amount: left?.unallocated, paidVia: "online", bankAccount: "hbl", reference: "HBL-RF-1", reason: "withdrawn" });
    expect(left?.unallocated).toBe(18833.34); // 10 of 15 days not given: 16666.67 + 13% VAT on it (2166.67)
  });

  it("every day of Poush is posted, payroll approved and posted at the month end, the month closed", async () => {
    setNow(addDays(POUSH.toDay, 0), "03:00");
    await postUpTo(addDays(POUSH.toDay, -1));
    await ok("accountant", "POST", "/payroll/runs", { month: "2083-09" });
    const run = (await call("accountant", "GET", "/payroll/runs")).body.find?.((r: any) => r.month === "2083-09") ?? (await call("accountant", "GET", "/payroll/runs")).body?.runs?.[0];
    const rules = (await call("accountant", "GET", "/payroll/rules")).body;
    for (const r of rules?.rules ?? []) if (!r.confirmedAt) await call("accountant", "POST", `/payroll/rules/${r.code}/confirm`);
    for (const s of (rules?.slabs ?? []).filter((x: any) => x.fiscalYear === "2083/84" && !x.confirmedAt)) await ok("accountant", "POST", `/payroll/slabs/${s.id}/confirm`);
    await ok("admin", "POST", `/payroll/runs/${run?.id}/approve`);
    setNow(addDays(POUSH.toDay, 1), "03:00");
    await postUpTo(POUSH.toDay);
    // salaries paid on Magh 1 by bank; the month locks after 3 days and is closed
    for (const name of ["Anita Tamang", "Ramesh Bista", "Sagar Lama"]) await ok("accountant", "POST", "/payroll/payments", { runId: run?.id, employeeId: ids[name], paidVia: "bank", bankAccount: "nabil" });
    setNow(addDays(POUSH.toDay, 5), "03:00");
    await postUpTo(addDays(POUSH.toDay, 4));
    await ok("accountant", "POST", "/gl/months/2083/9/close", { note: "first month" });
  });

  it("no money step was refused", () => {
    expect(refusals, refusals.join("\n")).toEqual([]);
  });

  it("the books agree", async () => {
    const to = POUSH.toDay;
    const q = `from=${POUSH.fromDay}&to=${to}`;
    const dump: Record<string, unknown> = {
      tb: (await call("accountant", "GET", `/reports/trial-balance?to=${to}&hideZero=true`)).body,
      bs: (await call("accountant", "GET", `/reports/balance-sheet?at=${to}&compare=none`)).body,
      pl: (await call("accountant", "GET", `/reports/profit-loss?${q}&compare=none`)).body,
      customers: (await call("accountant", "GET", "/receivables/customers")).body,
      suppliers: (await call("accountant", "GET", "/suppliers")).body,
      tdsPayable: (await call("accountant", "GET", "/reports/tds-payable?month=2083-09")).body,
      vat: (await call("accountant", "GET", "/reports/vat-return?month=2083-09")).body,
      fees: (await call("accountant", "GET", `/reports/advance-course-fees?to=${to}`)).body,
      drawer: (await call("accountant", "GET", "/cash/history")).body,
      payroll: (await call("accountant", "GET", "/payroll/register?month=2083-09")).body,
    };
    const tb: any = dump.tb, bs: any = dump.bs, pl: any = dump.pl;
    const bal = (code: string) => r2(tb.rows.find((r: any) => r.code === code)?.balance ?? 0);
    // the statements balance and agree with each other
    expect(tb.balanced).toBe(true);
    expect(r2(tb.totalDebit)).toBe(r2(tb.totalCredit));
    expect(bs.balanced).toBe(true);
    expect(r2(bs.totalAssets)).toBe(r2(bs.totalLiabilitiesEquity));
    expect(pl.check.ok).toBe(true);
    expect(r2(bs.rows.find((r: any) => /current fiscal year/.test(r.label)).values.current)).toBe(r2(pl.netProfit));
    // income and costs, worked out by hand from the bills above (independent of the code)
    expect([bal("4000"), bal("4010"), bal("4020"), bal("4100"), bal("4900"), bal("4950")]).toEqual([6730, 4780, 1600, 33333.33, 350, 220]); // fees: 25000 + 5/15 of 25000
    expect(bal("6300")).toBe(0); // the voided internet bill: posted on Poush 3, reversed on Poush 5
    expect([bal("5000"), bal("5010"), bal("5200"), bal("5100"), bal("5150"), bal("5300")]).toEqual([1573, 1062.8, 67.4, 220, 310, 450]);
    expect([bal("6000"), bal("6010"), bal("6060"), bal("6100"), bal("6700"), bal("7050")]).toEqual([60000, 38000, 7413.7, 85000, 4000, 20]);
    // the drawer: the cash account is the last counted closing (Rs 20 short on Poush 1 went to 7050)
    const drawer: any[] = dump.drawer as any[];
    expect(bal("1100")).toBe(r2(Number(drawer.sort((a, b) => b.day.localeCompare(a.day))[0].countedClosing)));
    // every machine and QR day settled, Sulimha's included: nothing left in 1250/1260/1270/1280
    expect([bal("1250"), bal("1260"), bal("1270"), bal("1280")]).toEqual([0, 0, 0, 0]);
    // control accounts equal their registers
    const customers = (dump.customers as any).customers;
    expect(bal("1300")).toBe(r2(customers.reduce((t: number, c: any) => t + c.balance, 0)));
    expect(customers.find((c: any) => c.customerId === ids.club).balance).toBe(1721);   // 2280 + 791 - 350 note - (985 + 15 TDS)
    expect(customers.find((c: any) => c.customerId === ids.sulimha).balance).toBe(1600); // 2 breakfasts x Rs 800
    expect(bal("2100")).toBe(r2((dump.suppliers as any[]).reduce((t, s) => t + s.balance, 0)));
    expect(bal("2100")).toBe(13560); // the dairy fully settled (4400 - 550 debit note - 3850 paid); the roaster's VAT bill open
    const tds: any = dump.tdsPayable, vat: any = dump.vat, fees: any = dump.fees, pay: any = dump.payroll;
    expect([bal("2250"), tds.toDeposit, tds.check.agrees]).toEqual([1580, 1580, true]); // 600 plumber + 980 salaries
    expect([bal("2200"), bal("1450"), vat.check.output.agrees, vat.check.input.agrees, vat.summary.carryOut]).toEqual([1356.33, 1560, true, true, 203.67]); // sales 273 + the fee 3250 less its note 2166.67
    expect([bal("2350"), fees.totals.toEarn, fees.check.agrees]).toEqual([0, 0, true]); // the batch ended on Poush 18
    expect([bal("2300"), pay.totals.net, bal("2330"), pay.totals.gratuity]).toEqual([97020, 97020, 7413.7, 7413.7]); // paid on Magh 1
    expect(bal("1460")).toBe(15);
    // stock in the ledger equals the stock on hand at its cost
    const { rows: stock } = await ctx.client.query<any>(`SELECT department, sum(current_stock * cost_per_unit)::float AS v FROM inventory_items GROUP BY department`);
    const val = (d: string) => r2(stock.find((s: any) => s.department === d)?.v ?? 0);
    expect([bal("1400"), bal("1410")]).toEqual([val("kitchen"), val("drink")]);
  });

  // H2b slice 1 (owner, 2026-12-07): LHC's figures are provably unchanged by Sulimha's book. Sulimha's accounts, entries,
  // posting days, a closed month, a reopen and opening lines are written into the same tables, on the same Poush days and
  // with the same document references (source types and ids); every LHC figure the screens show must be identical.
  it("Sulimha's book in the same tables changes none of LHC's figures (trial balance, P&L, Balance Sheet, VAT return, day close)", async () => {
    const to = POUSH.toDay, q = `from=${POUSH.fromDay}&to=${to}`;
    const snapshot = async () => ({
      tb: (await call("accountant", "GET", `/reports/trial-balance?to=${to}&hideZero=false`)).body,
      tbPeriod: (await call("accountant", "GET", `/reports/trial-balance?${q}&hideZero=false`)).body,
      glTb: (await call("accountant", "GET", `/gl/trial-balance?to=${to}`)).body,
      pl: (await call("accountant", "GET", `/reports/profit-loss?${q}&compare=none`)).body,
      bs: (await call("accountant", "GET", `/reports/balance-sheet?at=${to}&compare=none`)).body,
      vat: (await call("accountant", "GET", "/reports/vat-return?month=2083-09")).body,
      tds: (await call("accountant", "GET", "/reports/tds-payable?month=2083-09")).body,
      fees: (await call("accountant", "GET", `/reports/advance-course-fees?to=${to}`)).body,
      payroll: (await call("accountant", "GET", "/payroll/register?month=2083-09")).body,
      days: (await call("accountant", "GET", "/gl/days")).body,
      day1: (await call("accountant", "GET", `/gl/days/${POUSH.fromDay}`)).body,
      months: (await call("accountant", "GET", "/gl/months")).body,
      dayBook: (await call("accountant", "GET", `/reports/day-book?${q}`)).body,
      cashBook: (await call("accountant", "GET", `/reports/book/1100?${q}`)).body,
      ledger1300: (await call("accountant", "GET", `/reports/ledger/1300?${q}`)).body,
      journals: (await call("accountant", "GET", `/gl/journals?${q}`)).body,
      accounts: (await call("accountant", "GET", "/gl/accounts")).body,
      settings: (await call("accountant", "GET", "/gl/settings")).body,
      opening: (await call("accountant", "GET", "/gl/opening")).body,
    });
    const before = await snapshot();
    expect(before.tb.rows.length).toBeGreaterThan(10);
    const { rows: [lhc] } = await ctx.client.query<any>(`SELECT source_type, source_id FROM journal_entries WHERE book = 'lhc' AND source_type IS NOT NULL AND kind = 'post' ORDER BY id LIMIT 1`);
    await ctx.client.exec(`BEGIN;
      INSERT INTO ledger_settings (id, book, start_date, lock_after_days, opening_status) VALUES (2, 'sulimha', '${POUSH.fromDay}', 3, 'draft') ON CONFLICT (id) DO UPDATE SET start_date = EXCLUDED.start_date;
      INSERT INTO accounts (code, book, name, type, normal_side) VALUES ('S1100', 'sulimha', 'Cash - front desk', 'asset', 'debit'), ('S1300', 'sulimha', 'Guests receivable', 'asset', 'debit'),
        ('S4000', 'sulimha', 'Room revenue', 'income', 'credit'), ('S2200', 'sulimha', 'Output VAT payable', 'liability', 'credit'), ('S6900', 'sulimha', 'OTA and agency commission', 'expense', 'debit') ON CONFLICT (code) DO NOTHING; -- 047 may have made Sulimha's chart already
      INSERT INTO journal_entries (book, entry_no, voucher_type, entry_date, fiscal_year, narration, source_type, source_id, kind, created_by) VALUES
        ('sulimha', 'S-T-1', 'SSJ', '${POUSH.fromDay}', '2083/84', 'Sulimha: same document reference as LHC', '${lhc.source_type}', ${lhc.source_id}, 'post', 'test'),
        ('sulimha', 'S-T-2', 'SSJ', '${to}', '2083/84', 'Sulimha: month end', 'hotel_invoice', 1, 'post', 'test'),
        ('sulimha', 'S-T-3', 'OPEN', '${POUSH.fromDay}', '2083/84', 'Sulimha opening', 'opening', 1, 'opening', 'test');
      INSERT INTO journal_lines (entry_id, line_no, account_code, debit, credit, customer_id) SELECT id, 1, 'S1300', 999999, 0, ${ids.club} FROM journal_entries WHERE entry_no = 'S-T-1';
      INSERT INTO journal_lines (entry_id, line_no, account_code, debit, credit) SELECT id, 2, 'S4000', 0, 884954.65 FROM journal_entries WHERE entry_no = 'S-T-1';
      INSERT INTO journal_lines (entry_id, line_no, account_code, debit, credit) SELECT id, 3, 'S2200', 0, 115044.35 FROM journal_entries WHERE entry_no = 'S-T-1';
      INSERT INTO journal_lines (entry_id, line_no, account_code, debit, credit) SELECT id, 1, 'S1100', 777777, 0 FROM journal_entries WHERE entry_no = 'S-T-2';
      INSERT INTO journal_lines (entry_id, line_no, account_code, debit, credit) SELECT id, 2, 'S1300', 0, 777777 FROM journal_entries WHERE entry_no = 'S-T-2';
      INSERT INTO journal_lines (entry_id, line_no, account_code, debit, credit) SELECT id, 1, 'S1100', 5000, 0 FROM journal_entries WHERE entry_no = 'S-T-3';
      INSERT INTO journal_lines (entry_id, line_no, account_code, debit, credit) SELECT id, 2, 'S6900', 0, 5000 FROM journal_entries WHERE entry_no = 'S-T-3';
      INSERT INTO posting_days (book, day, status, entries, posted_by) SELECT 'sulimha', day, 'locked', 1, 'test' FROM posting_days WHERE book = 'lhc';
      INSERT INTO posting_days (book, day, status, entries, posted_by) VALUES ('sulimha', '${addDays(to, 30)}', 'posted', 1, 'test');
      INSERT INTO period_closes (book, bs_year, bs_month, from_day, to_day, status, closed_by) VALUES ('sulimha', 2083, 10, '${addDays(to, 1)}', '${addDays(to, 30)}', 'closed', 'test');
      INSERT INTO day_reopens (book, day, reason, reopened_by) VALUES ('sulimha', '${POUSH.fromDay}', 'test', 'test');
      INSERT INTO opening_balance_lines (book, account_code, debit, credit, source) VALUES ('sulimha', 'S1100', 5000, 0, 'typed');
      INSERT INTO opening_balance_log (book, action, changed_by) VALUES ('sulimha', 'test', 'test');
      COMMIT;`);
    const after = await snapshot();
    for (const k of Object.keys(before) as (keyof typeof before)[]) expect([k, after[k]]).toEqual([k, before[k]]);
    // an LHC route never opens or reverses a Sulimha entry, nor posts to a Sulimha account
    const { rows: [s] } = await ctx.client.query<any>(`SELECT id FROM journal_entries WHERE entry_no = 'S-T-2'`);
    expect((await call("accountant", "GET", `/gl/journals/${s.id}`)).status).toBe(404);
    expect((await call("accountant", "GET", `/reports/entries/${s.id}`)).status).toBe(404);
    for (const date of [to, addDays(to, 40)]) // Poush is closed (the lock refuses first); a later open day: the entry is "not found"
      expect([400, 404]).toContain((await call("accountant", "POST", `/gl/journals/${s.id}/reverse`, { date, reason: "test" })).status);
    expect((await ctx.client.query<any>(`SELECT count(*)::int AS n FROM journal_entries WHERE reverses_entry_id = ${s.id}`)).rows[0].n).toBe(0);
    expect((await call("accountant", "GET", "/reports/ledger/S1100?" + q)).status).toBe(404);
    const jv = await call("accountant", "POST", "/gl/journals", { entryDate: addDays(to, 5), narration: "cross-book", lines: [{ accountCode: "S1100", debit: 1 }, { accountCode: "1100", credit: 1 }] });
    expect([jv.status, jv.body.error]).toEqual([400, "Line 1: choose an account."]); // S1100 is not in LHC's chart
    // and the books are never added together: LHC's totals are the same as the lhc rows alone
    const { rows: [sum] } = await ctx.client.query<any>(`SELECT sum(jl.debit)::float AS d FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id WHERE je.book = 'lhc' AND je.entry_date <= '${to}'`);
    expect(r2(after.tb.totalDebit)).toBe(r2(sum.d));
  });

  it("Magh: TDS deposited, the VAT return filed, a Poush VAT invoice cancelled; the books still agree", async () => {
    const day = addDays(POUSH.toDay, 5);
    setNow(day, "03:00");
    await ok("accountant", "POST", "/tax-payments", { kind: "tds_deposit", month: "2083-09", paymentDate: day, bankAccount: "nabil" });
    await ok("accountant", "POST", "/tax-payments", { kind: "vat_payment", month: "2083-09", paymentDate: day, bankAccount: "nabil" });
    await ok("accountant", "POST", `/receivables/invoices/${orders.vatCredit6?.id}/cancel`, { reason: "billed to the club by mistake" });
    setNow(addDays(day, 1), "03:00");
    await postUpTo(day);
    expect(refusals, refusals.join("\n")).toEqual([]);
    const tb = (await call("accountant", "GET", `/reports/trial-balance?to=${day}&hideZero=false`)).body;
    const bal = (code: string) => r2(tb.rows.find((r: any) => r.code === code)?.balance ?? 0);
    expect(tb.balanced).toBe(true);
    expect([bal("2250"), bal("2300")]).toEqual([0, 0]);                 // TDS deposited, salaries paid
    expect([bal("2200"), bal("1450")]).toEqual([-91, 203.67]);          // Poush cleared; the Magh cancel gives back 91; the credit carries
    const customers = (await call("accountant", "GET", "/receivables/customers")).body.customers;
    expect(bal("1300")).toBe(r2(customers.reduce((t: number, c: any) => t + c.balance, 0)));
    expect(customers.find((c: any) => c.customerId === ids.club).balance).toBe(930);
    const magh = (await call("accountant", "GET", "/reports/vat-return?month=2083-10")).body;
    expect([magh.summary.output, magh.check.output.agrees]).toEqual([-91, true]);
    const bs = (await call("accountant", "GET", `/reports/balance-sheet?at=${day}&compare=none`)).body;
    expect(bs.balanced).toBe(true);
  });

  // DEV_SERVER=1: keep this month's books up on port 3999 for a person (and the screenshot tool) to click through
  it.skipIf(!process.env.DEV_SERVER)("serves the month for clicking through", async () => {
    writeFileSync(fileURLToPath(new URL("../../dev-tokens.json", import.meta.url)), JSON.stringify({ tokens }, null, 1));
    console.log("MONTH SERVER READY on " + base);
    await new Promise(() => {});
  }, 24 * 3600 * 1000);
});

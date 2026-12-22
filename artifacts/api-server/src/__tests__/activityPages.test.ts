// Build 12: the sentences each page writes to activity_log, page by page (PGlite + every migration + the real routes).
// One request = at most one line; a request refused by its checks (400, 404, 409) writes none.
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
vi.mock("../lib/ingredientUsage", async (importOriginal) => ({ ...(await importOriginal<any>()), expandRecipeLines: async () => [] }));

import { usersTable, cafeTablesTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
const MIGS = readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f) && f >= "013").sort();
const ROLES = ["admin", "accountant", "supervisor", "staff", "head_chef", "head_barista", "reception"];
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
export const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
let mark = 0;
async function api(who: string, method: string, path: string, body?: unknown) {
  vi.setSystemTime(new Date(Date.now() + 2100));
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
// the lines written since the last call (written after each response: wait a moment)
async function since() {
  await new Promise(r => setTimeout(r, 120));
  const rows = await q(`SELECT id, username, page, action, outcome, what FROM activity_log WHERE id > ${mark} ORDER BY id`);
  if (rows.length) mark = Number(rows[rows.length - 1].id);
  return rows.map(r => `${r.username} · ${r.page} · ${r.action} · ${r.what}`);
}
const ok = (r: { status: number; body: any }) => { expect(r.status, JSON.stringify(r.body)).toBeLessThan(300); return r.body; };

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-12T06:00:00Z"));
  ctx = await freshDb();
  for (const f of MIGS) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const role of ROLES) {
    const [u] = await ctx.db.insert(usersTable).values({ username: `ap_${role}`, passwordHash: "x", role }).returning();
    tokens[role] = signToken({ id: u.id, username: u.username, role, tokenVersion: 0 });
  }
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  await since();
}, 300000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); }, 120000);

describe("Hotel", () => {
  const room: Record<string, number> = {};
  beforeAll(async () => {
    // the rooms are café tables named 103 ... 402; migration 032 makes them hotel rooms (a second run only adds what is missing)
    for (const [i, n] of ["203", "301"].entries()) [{ id: room[n] }] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 900 + i, name: n, token: `ap${n}`, isRoom: true }).returning();
    await ctx.client.exec(readFileSync(dir + "032_hotel_reservations.sql", "utf8"));
    await since();
  }, 120000);
  it("bookings: book, change, new dates, move, cancel; a room's status", async () => {
    const b = ok(await api("reception", "POST", "/hotel/reservations", { tableId: room["203"], guestName: "Asha Rai", arrival: "2027-01-14", departure: "2027-01-16", adults: 1 }));
    const id = b.id ?? b.reservation?.id;
    ok(await api("reception", "PATCH", `/hotel/reservations/${id}`, { adults: 2, notes: "late arrival" }));
    ok(await api("reception", "POST", `/hotel/reservations/${id}/dates`, { departure: "2027-01-17" }));
    ok(await api("supervisor", "POST", `/hotel/reservations/${id}/move`, { tableId: room["301"] }));
    ok(await api("reception", "POST", `/hotel/reservations/${id}/cancel`, { reason: "guest changed plans" }));
    const l = await since();
    expect(l[0]).toMatch(/^ap_reception · hotel_desk · add · Booked Asha Rai, room 203, 30 Poush 2083 to 2 Magh 2083 \(Direct\)$/);
    expect(l[1]).toMatch(/^ap_reception · hotel_desk · change · Changed the booking of Asha Rai, room 203, .*: adults, notes$/);
    expect(l[2]).toMatch(/^ap_reception · hotel_desk · change · Changed the dates of Asha Rai, room 203, 30 Poush 2083 to 2 Magh 2083 .*: now 30 Poush 2083 to 3 Magh 2083$/);
    expect(l[3]).toMatch(/^ap_supervisor · hotel_desk · change · Moved Asha Rai, room 203, .* to room 301$/);
    expect(l[4]).toMatch(/^ap_reception · hotel_desk · change · Cancelled the booking of Asha Rai, room 301, .*: guest changed plans$/);
    expect(l).toHaveLength(5);
  });
  it("folio: a charge, a deposit, a new charge item", async () => {
    const b = ok(await api("reception", "POST", "/hotel/reservations", { tableId: room["203"], guestName: "Bina Shah", arrival: "2027-01-14", departure: "2027-01-16", adults: 1 }));
    const id = b.id ?? b.reservation?.id;
    await since();
    ok(await api("reception", "POST", `/hotel/reservations/${id}/folio-lines`, { description: "Laundry", unitAmount: 450, quantity: 2 }));
    ok(await api("reception", "POST", `/hotel/reservations/${id}/payments`, { kind: "deposit", amount: 2000, mode: "cash" }));
    ok(await api("admin", "POST", "/hotel/charge-items", { name: "Airport pickup", amount: 1500 }));
    const l = await since();
    expect(l[0]).toBe("ap_reception · hotel_money · add · Added a charge on the bill of Bina Shah, room 203, 30 Poush 2083 to 2 Magh 2083 (Direct): 2 x Laundry Rs 900");
    expect(l[1]).toMatch(/^ap_reception · hotel_money · add · Took a deposit of Rs 2,000 by Cash \(Sulimha.s cash box\) for Bina Shah, room 203, 30 Poush 2083 to 2 Magh 2083 \(Direct\), receipt SD-RC-\S+$/);
    expect(l[2]).toBe("ap_admin · hotel_setup · add · Added hotel charge Airport pickup: Rs 1,500 + VAT");
    expect(l).toHaveLength(3);
  });
  it("setup: a room type, a season, its rate, the check-in time", async () => {
    const t = ok(await api("admin", "POST", "/hotel/room-types", { name: "Garden Room", pax: 2 }));
    const s = ok(await api("admin", "POST", "/hotel/seasons", { name: "Winter", from: "2027-01-14", to: "2027-01-17" }));
    ok(await api("admin", "POST", "/hotel/rates", { roomTypeId: t.id, seasonId: s.id, rate: 6500 }));
    ok(await api("admin", "POST", "/hotel/rates", { roomTypeId: t.id, seasonId: s.id, rate: 7000 }));
    ok(await api("admin", "PATCH", "/hotel/settings", { checkInTime: "14:00" }));
    expect(await since()).toEqual([
      "ap_admin · hotel_setup · add · Added room type Garden Room for 2 guests",
      "ap_admin · hotel_setup · add · Added season Winter: 30 Poush 2083 to 3 Magh 2083",
      "ap_admin · hotel_setup · add · Set the rate for Garden Room, Winter season, NPR: Rs 6,500 a night, includes VAT",
      "ap_admin · hotel_setup · change · Changed the rate for Garden Room, Winter season, NPR: rate Rs 6,500 to Rs 7,000",
      "ap_admin · hotel_setup · change · Changed the hotel settings: check-in time 13:00 to 14:00",
    ]);
  });
  it("Sulimha books: an account, its rename, an opening line", async () => {
    ok(await api("accountant", "POST", "/hotel/books/accounts", { code: "S6991", name: "Garden upkeep", type: "expense", parentCode: "S5999" }));
    ok(await api("accountant", "PATCH", "/hotel/books/accounts/S6991", { name: "Garden and courtyard" }));
    ok(await api("accountant", "POST", "/hotel/books/opening/lines", { accountCode: "S6991", debit: 1200 }));
    const l = await since();
    expect(l[0]).toMatch(/^ap_accountant · hotel_books · add · Added Sulimha account S6991 Garden upkeep \(expense, under S5999 .+\)$/);
    expect(l.slice(1)).toEqual([
      "ap_accountant · hotel_books · change · Changed Sulimha account S6991 Garden and courtyard: name Garden upkeep to Garden and courtyard",
      "ap_accountant · hotel_books · add · Added an opening line to Sulimha's books: S6991 Garden and courtyard debit Rs 1,200",
    ]);
  });
  it("import: a remembered choice for the sheet's text", async () => {
    const [t] = await q("SELECT id, name FROM hotel_room_types ORDER BY id LIMIT 1");
    ok(await api("admin", "PUT", "/hotel/import/mappings", { kind: "room", sourceText: "Deluxe Dbl", roomTypeId: t.id }));
    expect(await since()).toEqual([`ap_admin · hotel_setup · sheet_import · Set the sheet import to read "deluxe dbl" as room type ${t.name}`]);
  });
  it("settlements: a cash box count and its void", async () => {
    const c = ok(await api("reception", "POST", "/hotel/cash-counts", { day: "2027-01-12", counted: 500, note: "float left in" }));
    ok(await api("accountant", "POST", `/hotel/cash-counts/${c.id}/void`, { reason: "counted the wrong day" }));
    expect(await since()).toEqual([
      `ap_reception · hotel_money · add · Counted the hotel cash box for 28 Poush 2083: Rs 500 against Rs ${c.expected} expected, Rs ${500 - c.expected} over (float left in)`,
      "ap_accountant · hotel_money · change · Voided the hotel cash count of 28 Poush 2083 (Rs 500): counted the wrong day",
    ]);
  });
});

describe("Staff", () => {
  it("clock in, a note for someone else, shifts", async () => {
    const [sup] = await q("SELECT id FROM users WHERE username = 'ap_staff'");
    ok(await api("staff", "POST", "/staff/punch", { punchType: "in" }));
    ok(await api("admin", "POST", "/staff/comments", { date: "2027-01-12", comment: "late, bus strike", targetUserId: String(sup.id) }));
    ok(await api("admin", "PUT", `/staff/shifts/${sup.id}`, { shifts: [{ dayOfWeek: 1, startTime: "07:00", endTime: "15:00" }] }));
    expect(await since()).toEqual([
      "ap_staff · staff · add · Clocked in",
      "ap_admin · staff · add · Wrote an attendance note for ap_staff on 28 Poush 2083",
      "ap_admin · shifts · staff_shifts · Set ap_staff's shifts: Monday 07:00 to 15:00",
    ]);
  });
});

describe("Accounting", () => {
  it("an account, a journal voucher, the lock days, the settlement allowance", async () => {
    ok(await api("accountant", "POST", "/gl/accounts", { code: "6450", name: "Music licence", type: "expense" }));
    ok(await api("accountant", "POST", "/gl/journals", { entryDate: "2027-01-12", narration: "Rent for Poush", lines: [{ accountCode: "6100", debit: 5000, credit: 0 }, { accountCode: "1100", debit: 0, credit: 5000 }] }));
    ok(await api("accountant", "PATCH", "/gl/settings", { lockAfterDays: 2 }));
    ok(await api("admin", "PATCH", "/settlements/settings", { toleranceAmount: 5 }));
    const l = await since();
    expect(l[0]).toBe("ap_accountant · accounts · add · Added account 6450 Music licence (expense)");
    expect(l[1]).toMatch(/^ap_accountant · accounts · add · Posted journal voucher JV-\S+ of Rs 5,000 on 28 Poush 2083: Rent for Poush$/);
    expect(l[2]).toBe("ap_accountant · accounts · change · Changed the ledger settings: days before a posted day locks 3 to 2");
    expect(l[3]).toBe("ap_admin · settlements · change · Changed the settlement settings: rounding allowance Rs 5");
    expect(l).toHaveLength(4);
  });
});

describe("Receivables", () => {
  it("terms, PAN, an advance receipt and its void", async () => {
    const m = ok(await api("admin", "POST", "/loyalty/customers", { name: "Hari Karki", phone: "9800000101", email: "hari@example.com" }));
    await since();
    ok(await api("accountant", "PATCH", `/receivables/customers/${m.id}/terms`, { creditLimit: 5000, creditDays: 30 }));
    ok(await api("accountant", "PATCH", `/receivables/customers/${m.id}/pan`, { pan: "123456789" }));
    ok(await api("accountant", "PATCH", "/receivables/settings", { defaultCreditDays: 15, defaultCreditLimit: "" }));
    const r = ok(await api("supervisor", "POST", "/receipts", { customerId: m.id, amount: 2000, mode: "bank", bankAccount: "nabil" }));
    ok(await api("accountant", "POST", `/receipts/${r.id}/void`, { reason: "typed twice" }));
    const l = await since();
    expect(l.slice(0, 3)).toEqual([
      "ap_accountant · credit_control · change · Set Hari Karki's credit terms: limit Rs 5,000, 30 days",
      "ap_accountant · credit_control · change · Set Hari Karki's PAN to 123456789",
      "ap_accountant · credit_control · change · Set the default credit terms: 15 days, no limit",
    ]);
    expect(l[3]).toMatch(/^ap_supervisor · receivables · add · Received Rs 2,000 from Hari Karki by Bank \(Nabil\) on 28 Poush 2083, RV-\S+, not yet allocated$/);
    expect(l[4]).toMatch(/^ap_accountant · receivables · change · Voided receipt RV-\S+ of Rs 2,000 from Hari Karki \(28 Poush 2083\): typed twice$/);
  });
});

describe("Events and Loyalty", () => {
  it("member, points, a reward level, an event reward; no phone in the log", async () => {
    const m = ok(await api("supervisor", "POST", "/loyalty/customers", { name: "Bina Shrestha", phone: "9800000001", email: "bina@example.com" }));
    ok(await api("supervisor", "PATCH", `/loyalty/customers/${m.id}`, { phone: "9800000002" }));
    ok(await api("admin", "POST", `/loyalty/customers/${m.id}/points`, { points: 50, reason: "birthday" }));
    const [lv] = (await api("admin", "GET", "/loyalty/rewards")).body;
    ok(await api("admin", "PATCH", `/loyalty/rewards/${lv.id}`, { name: "Bronze cup" }));
    ok(await api("admin", "POST", "/events/rewards", { kind: "reel", threshold: 5000, name: "Free latte" }));
    const l = await since();
    expect(l).toEqual([
      "ap_supervisor · loyalty · add · Added loyalty member Bina Shrestha",
      "ap_supervisor · loyalty · change · Changed member Bina Shrestha: phone",
      "ap_admin · loyalty · loyalty_points · Added 50 loyalty points to Bina Shrestha (now 50): birthday",
      `ap_admin · loyalty · loyalty_rewards · Changed loyalty reward level ${lv.level}, Bronze cup: name ${lv.name} to Bronze cup`,
      "ap_admin · events · events_setup · Added event reward Free latte: a Reel with 5,000 views",
    ]);
    expect(l.join(" ")).not.toMatch(/98000/);
  });
});

describe("School", () => {
  it("course, batch, admission and a withdrawal", async () => {
    const c = ok(await api("head_barista", "POST", "/school/courses", { code: "BB1", name: "Barista basics", fee: 30000, lengthDays: 30, vatTreatment: "taxable" }));
    const b = ok(await api("head_barista", "POST", "/school/batches", { courseId: c.id, name: "Batch 3", startDate: "2027-01-10", capacity: 6 }));
    const e = ok(await api("supervisor", "POST", "/school/enrolments", { batchId: b.id, newStudent: { name: "Asha Rai" } }));
    ok(await api("accountant", "POST", `/school/enrolments/${e.id}/withdraw`, { lastDay: "2027-01-12", reason: "moved abroad" }));
    const l = await since();
    expect(l[0]).toBe("ap_head_barista · school_setup · add · Added course Barista basics (BB1): fee Rs 30,000, 30 days");
    expect(l[1]).toMatch(/^ap_head_barista · school_setup · add · Added batch Batch 3 of Barista basics: 26 Poush 2083 to .*, 6 places$/);
    expect(l[2]).toMatch(/^ap_supervisor · school · add · Admitted Asha Rai, Barista basics \(Batch 3\): fee invoice FI-\S+ of Rs 30,000$/);
    expect(l[3]).toMatch(/^ap_accountant · school · change · Withdrew Asha Rai, Barista basics \(Batch 3\), last day 28 Poush 2083, credit note FC-\S+ of Rs [\d,.]+: moved abroad$/);
    expect(l).toHaveLength(4);
  });
});

describe("Payroll", () => {
  it("employee, salary, the month's payroll, an advance", async () => {
    const e = ok(await api("admin", "POST", "/payroll/employees", { name: "Ram Thapa", code: "E-101", joinDate: "2026-12-16", department: "kitchen" }));
    ok(await api("admin", "POST", `/payroll/employees/${e.id}/structures`, { effectiveFrom: "2026-12-16", basic: 20000, allowances: [{ name: "Food", amount: 2000 }] }));
    ok(await api("accountant", "POST", "/payroll/runs", { month: "2083-09" }));
    ok(await api("accountant", "POST", "/payroll/advances", { employeeId: e.id, amount: 5000, instalment: 1000, paidVia: "bank", bankAccount: "hbl", reason: "family" }));
    const l = await since();
    expect(l.slice(0, 3)).toEqual([
      "ap_admin · payroll · payroll_staff · Added employee Ram Thapa (E-101, kitchen), joining 1 Poush 2083",
      "ap_admin · payroll · payroll_staff · Set Ram Thapa's salary from 1 Poush 2083: basic Rs 20,000, allowances Food Rs 2,000",
      "ap_accountant · payroll · add · Started the payroll of Poush 2083",
    ]);
    expect(l[3]).toMatch(/^ap_accountant · payroll · add · Gave Ram Thapa an advance of Rs 5,000 by bank transfer \(HBL\) on 28 Poush 2083, Rs 1,000 a month back/);
  });
});

describe("Expenses and costing", () => {
  it("add, change and void an expense; a costing resource", async () => {
    const e = ok(await api("accountant", "POST", "/expenses", { expenseDate: "2027-01-12", type: "indirect", category: "Internet and telephone", vendor: "WorldLink", amount: 1500, paymentMethod: "bank_transfer", bankAccount: "nabil", billNumber: "WL-9" }));
    ok(await api("accountant", "PATCH", `/expenses/${e.id}`, { amount: 1600 }));
    ok(await api("accountant", "POST", `/expenses/${e.id}/void`, { reason: "wrong month" }));
    ok(await api("admin", "POST", "/costing/resources", { name: "Gas (LPG)", unit: "kg", unitCost: 150 }));
    const l = await since();
    expect(l[0]).toBe("ap_accountant · expenses · add · Added expense Internet and telephone (WorldLink): Rs 1,500 on 28 Poush 2083, bill WL-9");
    expect(l[1]).toMatch(/^ap_accountant · expenses · change · Changed expense Internet and telephone \(WorldLink\) of 28 Poush 2083: amount .*1500.* to .*1600/);
    expect(l.slice(2)).toEqual([
      "ap_accountant · expenses · change · Voided expense Internet and telephone (WorldLink) of Rs 1,600 (28 Poush 2083): wrong month",
      "ap_admin · expenses · costing_setup · Added costing resource Gas (LPG) (kg, Rs 150 a kg)",
    ]);
  });
});

describe("Purchase bills", () => {
  it("supplier, link, bill on credit, payment, debit-free void", async () => {
    const sup = ok(await api("accountant", "POST", "/suppliers", { name: "Himalayan Dairy", pan: "301234567", creditDays: 15 }));
    ok(await api("accountant", "PATCH", `/suppliers/${sup.id}`, { name: "Himalayan Dairy", pan: "301234567", creditDays: 30 }));
    const [ghee] = await q(`INSERT INTO inventory_items (name, unit, department, current_stock) VALUES ('K Ghee', 'kg', 'kitchen', 0) RETURNING id`);
    ok(await api("accountant", "POST", "/ingredient-suppliers", { inventoryItemId: ghee.id, supplierId: sup.id, preferred: true }));
    const b = ok(await api("accountant", "POST", "/purchase-bills", { supplierId: sup.id, pan: "301234567", billNumber: "HD-42", billDate: "2027-01-12", addsToStock: true, terms: "credit", creditDays: 30, lines: [{ inventoryItemId: ghee.id, quantity: 2, amount: 1800 }] }));
    ok(await api("accountant", "POST", `/purchase-bills/${b.id}/void`, { reason: "entered twice" }));
    expect(await since()).toEqual([
      "ap_accountant · suppliers · add · Added supplier Himalayan Dairy (PAN 301234567)",
      "ap_accountant · suppliers · change · Changed supplier Himalayan Dairy: credit days 15 to 30",
      "ap_accountant · suppliers · add · Linked Ghee to supplier Himalayan Dairy (preferred)",
      `ap_accountant · purchases · add · Entered purchase bill ${b.pjNumber} from Himalayan Dairy: bill no. HD-42, 28 Poush 2083, Rs 1,800, on credit`,
      `ap_accountant · purchases · change · Voided purchase bill ${b.pjNumber}: entered twice`,
    ]);
  });
});

describe("Orders, POS, tables and the cash drawer", () => {
  it("place, add a KOT, discount, pay, cancel; tables; drawer open, movement, close", async () => {
    const today = "2027-01-12";
    ok(await api("admin", "POST", "/cash/open", { date: today, openingBalance: 5000 }));
    const t = ok(await api("admin", "POST", "/tables", { tableNumber: 77 }));
    ok(await api("admin", "PATCH", `/tables/${t.id}/rename`, { name: "Garden 1" }));
    ok(await api("staff", "PATCH", `/tables/${t.id}/occupy`, { isOccupied: true }));
    const [m] = await q(`INSERT INTO menu_items (name, price) VALUES ('Americano', 200) RETURNING id`);
    const o = ok(await api("staff", "POST", "/orders", { tableId: t.id, items: [{ menuItemId: m.id, quantity: 2 }] }));
    ok(await api("staff", "POST", "/orders", { tableId: t.id, items: [{ menuItemId: m.id, quantity: 1 }], confirmDuplicate: true }));
    ok(await api("admin", "PATCH", `/orders/${o.id}/discount`, { discountPercent: 10, comment: "regular" }));
    const paid = ok(await api("staff", "PATCH", `/orders/${o.id}/payment`, { paymentStatus: "paid", payments: [{ mode: "cash", amount: 340 }, { mode: "nabil_qr", amount: 200 }] }));
    ok(await api("staff", "PATCH", `/orders/${o.id}/payment`, { paymentStatus: "paid", payments: [{ mode: "cash", amount: 340 }, { mode: "nabil_qr", amount: 200 }] })); // a double press: no second line
    ok(await api("admin", "PATCH", `/orders/${o.id}/cancel`, { reason: "duplicate entered by mistake", refundFrom: "drawer", refundMethod: "machine" }));
    ok(await api("admin", "POST", "/cash/movements", { date: today, kind: "owner_draw", amount: 1000, description: "lunch money" }));
    const day = ok(await api("admin", "GET", `/cash/day?date=${today}`));
    ok(await api("admin", "POST", "/cash/close", { date: today, counted: day.expected - 50, note: "coins missing" }));
    const lines = await since();
    expect(lines).toEqual([
      "ap_admin · cash_drawer · add · Opened the cash drawer for 28 Poush 2083 with Rs 5,000",
      "ap_admin · tables · add · Added table 77",
      "ap_admin · tables · change · Renamed table 77 to Garden 1",
      "ap_staff · pos · change · Opened table Garden 1 for guests",
      `ap_staff · pos · add · Placed order #${o.id} at table Garden 1: 2 x Americano`,
      `ap_staff · pos · add · Added KOT 2 to order #${o.id} at table Garden 1: 1 x Americano`,
      `ap_admin · pos · change · Gave a discount on order #${o.id} at table Garden 1: 10% staff discount, Rs 60 off (regular)`,
      `ap_staff · pos · change · Took payment for bill ${paid.invoiceNumber} at table Garden 1: Cash Rs 340 + QR Payment Rs 200`,
      `ap_admin · order_log · change · Cancelled paid bill ${paid.invoiceNumber} at table Garden 1 (Rs 540, full refund): duplicate entered by mistake`,
      "ap_admin · cash_drawer · add · Recorded money the owner took of Rs 1,000 on the drawer of 28 Poush 2083: lunch money",
      expect.stringMatching(/^ap_admin · cash_drawer · drawer_close · Closed the cash drawer of 28 Poush 2083: counted Rs 3,950, expected Rs 4,000, short by Rs 50 \(coins missing\)$/),
    ]);
  });
});

describe("Menu", () => {
  it("categories, items, price, sold out, recipes, retire and bring back", async () => {
    const cat = ok(await api("admin", "POST", "/menu-categories", { name: "Coffee" }));
    ok(await api("admin", "PATCH", `/menu-categories/${cat.id}`, { name: "Hot coffee" }));
    const cap = ok(await api("admin", "POST", "/menu-items", { name: "Cappuccino", price: 220, categoryId: cat.id }));
    const lat = ok(await api("admin", "POST", "/menu-items", { name: "Latte", price: 250, categoryId: cat.id }));
    ok(await api("admin", "PATCH", `/menu-items/${cap.id}`, { price: 240 }));
    ok(await api("staff", "PATCH", `/menu-items/${cap.id}`, { isAvailable: false }));
    const [beans] = await q(`INSERT INTO inventory_items (name, unit, department, current_stock) VALUES ('D Coffee beans', 'g', 'drink', 1000) RETURNING id`);
    ok(await api("admin", "POST", `/menu-items/${cap.id}/recipes`, { inventoryItemId: beans.id, quantityRequired: 18 }));
    ok(await api("admin", "PATCH", `/menu-items/${cap.id}/recipes/${beans.id}`, { quantityRequired: 20 }));
    ok(await api("admin", "DELETE", `/menu-items/${cap.id}/recipes/${beans.id}`));
    ok(await api("admin", "POST", `/menu-items/${lat.id}/retire`, { replacementId: cap.id, reason: "seasonal" }));
    ok(await api("admin", "POST", `/menu-items/${lat.id}/restore`));
    ok(await api("admin", "DELETE", `/menu-items/${lat.id}`));
    expect((await api("admin", "PATCH", `/menu-items/${cap.id}`, {})).status).toBe(400);
    expect(await since()).toEqual([
      "ap_admin · menu · add · Added menu category Coffee",
      "ap_admin · menu · change · Changed menu category Hot coffee: name Coffee to Hot coffee",
      "ap_admin · menu · add · Added menu item Cappuccino at Rs 220 in Hot coffee",
      "ap_admin · menu · add · Added menu item Latte at Rs 250 in Hot coffee",
      "ap_admin · menu · change · Changed the price of Cappuccino from Rs 220 to Rs 240",
      "ap_staff · menu · change · Marked Cappuccino sold out",
      "ap_admin · menu · add · Set Coffee beans in the recipe of Cappuccino: 18 g",
      "ap_admin · menu · change · Changed Coffee beans in the recipe of Cappuccino: quantity 18 g to 20 g",
      "ap_admin · menu · delete · Removed Coffee beans from the recipe of Cappuccino",
      "ap_admin · menu · menu_retire · Retired Latte, replaced by Cappuccino (seasonal)",
      "ap_admin · menu · menu_retire · Brought back Latte to the menu",
      "ap_admin · menu · delete · Deleted menu item Latte (never sold)",
    ]);
  });
});

describe("Inventory and stock", () => {
  it("ingredients, stock changes, requests, counts, waste and equipment", async () => {
    const milk = ok(await api("admin", "POST", "/inventory", { name: "Full-cream milk", unit: "l", department: "kitchen", currentStock: 10, costPerUnit: 120 }));
    expect((await api("admin", "POST", "/inventory", { name: "x" })).status).toBe(400);
    ok(await api("admin", "PATCH", `/inventory/${milk.id}`, { costPerUnit: 130, minStockLevel: 2 }));
    ok(await api("admin", "POST", `/inventory/${milk.id}/adjust`, { quantity: -2, reason: "spilt" }));
    const rq = ok(await api("head_chef", "POST", `/inventory/${milk.id}/adjust`, { quantity: 3, reason: "found a crate" }));
    ok(await api("admin", "POST", `/inventory/requests/${rq.request.id}/approve`));
    ok(await api("head_chef", "POST", `/inventory/${milk.id}/count`, { counted: 11 }));
    ok(await api("head_chef", "POST", "/waste", { inventoryItemId: milk.id, itemName: milk.name, quantity: 1, unit: "l", reason: "sour", department: "kitchen" }));
    const pot = ok(await api("head_chef", "POST", "/equipment", { name: "Stock pot", department: "kitchen", quantity: 2 }));
    ok(await api("head_chef", "PATCH", `/equipment/${pot.id}`, { quantity: 3 }));
    ok(await api("admin", "DELETE", `/equipment/${pot.id}`));
    expect(await since()).toEqual([
      "ap_admin · ingredients_kitchen · add · Added ingredient Full-cream milk (kitchen) with 10 l in stock",
      "ap_admin · ingredients_kitchen · change · Changed ingredient Full-cream milk: cost per unit Rs 120 to Rs 130, minimum stock none to 2 l",
      "ap_admin · stock_kitchen · stock_direct_adjust · Changed the stock of Full-cream milk by -2 l to 8 l (spilt)",
      `ap_head_chef · stock_kitchen · change · Asked to change the stock of Full-cream milk by +3 l (stock request #${rq.request.id}: found a crate)`,
      `ap_admin · stock_kitchen · approve · Approved stock request #${rq.request.id}: Full-cream milk +3 l to 11 l, asked by ap_head_chef`,
      "ap_head_chef · stock_kitchen · add · Counted Full-cream milk: 11 l (no difference)",
      "ap_head_chef · ingredients_kitchen · add · Logged waste: 1 l of Full-cream milk (sour)",
      "ap_head_chef · ingredients_kitchen · add · Added equipment Stock pot (quantity 2)",
      "ap_head_chef · ingredients_kitchen · change · Changed equipment Stock pot: quantity 2 to 3",
      "ap_admin · ingredients_kitchen · delete · Deleted equipment Stock pot",
    ]);
  });
});

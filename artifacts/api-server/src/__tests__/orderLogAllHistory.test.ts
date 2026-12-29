// small-hardening-2 fix round: the Order Log's All history filters and searches on the server over every bill. Each filter
// must give exactly the bills the page's own check (pages/order-log.tsx, lib/payments.ts orderHasMode) keeps from the whole
// list; pages add up to it with X-Total-Count; and "possible duplicate" is worked out across pages. PGlite.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import type { AddressInfo } from "node:net";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});

import { usersTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";
import { nepalDay } from "../lib/ledgerData";

const WEB_PAYMENTS = "../../../lhc-cafe/src/lib/payments"; // a variable, so the API's typecheck does not pull in the web file
let orderHasMode: (o: any, f: string) => boolean;
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "", token = "";
const ids = { coffee: 0, food: 0, latte: 0, momo: 0, t1: 0, t2: 0, room: 0, asha: 0, bina: 0 };
const get = async (path: string) => {
  const r = await fetch(base + path, { headers: { Authorization: `Bearer ${token}` } });
  return { status: r.status, total: r.headers.get("x-total-count"), body: await r.json() as any };
};

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-28T06:00:00Z"));
  ({ orderHasMode } = await import(/* @vite-ignore */ WEB_PAYMENTS));
  ctx = await freshDb();
  holder.db = ctx.db;
  const one = async (s: string) => ((await ctx.client.query(s)) as any).rows[0].id as number;
  ids.coffee = await one(`INSERT INTO menu_categories (name) VALUES ('Coffee') RETURNING id`);
  ids.food = await one(`INSERT INTO menu_categories (name) VALUES ('Food') RETURNING id`);
  ids.latte = await one(`INSERT INTO menu_items (name, price, category_id) VALUES ('Latte', 280, ${ids.coffee}) RETURNING id`);
  ids.momo = await one(`INSERT INTO menu_items (name, price, category_id) VALUES ('Momo', 350, ${ids.food}) RETURNING id`);
  ids.t1 = await one(`INSERT INTO cafe_tables (table_number, name, token) VALUES (1, 'Garden', 'tk1') RETURNING id`);
  ids.t2 = await one(`INSERT INTO cafe_tables (table_number, name, token) VALUES (12, 'Window', 'tk12') RETURNING id`);
  ids.room = await one(`INSERT INTO cafe_tables (table_number, name, token, is_room) VALUES (301, '301', 'tk301', true) RETURNING id`);
  ids.asha = await one(`INSERT INTO loyalty_customers (name, phone) VALUES ('Asha', '9800000001') RETURNING id`);
  ids.bina = await one(`INSERT INTO loyalty_customers (name, phone) VALUES ('Bina', '9800000002') RETURNING id`);
  // 240 bills, 3 hours apart from 1 Oct: every table kind, status, payment kind, staff, a few NC and backdated ones
  await ctx.client.exec(`
    INSERT INTO orders (table_id, loyalty_customer_id, total_amount, payment_method, payment_status, order_status, created_by, is_nc, invoice_number, tax_invoice_no, created_at, backdated_at)
      SELECT CASE g % 4 WHEN 1 THEN ${ids.t1} WHEN 2 THEN ${ids.t2} WHEN 3 THEN ${ids.room} END,
        CASE WHEN g % 4 = 0 AND g % 8 = 0 THEN ${ids.asha} WHEN g % 5 = 0 THEN ${ids.bina} END,
        500,
        (ARRAY['cash', 'nabil_qr', 'card_nabil', 'card', 'esewa', 'credit', 'split', 'card_sulimha_hbl'])[1 + g % 8],
        CASE WHEN g % 11 = 0 THEN 'pending' WHEN g % 17 = 0 THEN 'cancelled' ELSE 'paid' END,
        CASE WHEN g % 11 = 0 THEN 'preparing' WHEN g % 17 = 0 THEN 'cancelled' ELSE 'completed' END,
        (ARRAY['asha_staff', 'bina_staff', 'chet'])[1 + g % 3],
        g % 23 = 0,
        CASE WHEN g % 11 <> 0 THEN '2082/83-' || lpad(g::text, 5, '0') END,
        CASE WHEN g % 6 = 0 THEN 'TI-2083/84-' || lpad(g::text, 5, '0') END,
        TIMESTAMPTZ '2026-10-01 00:00+00' + g * INTERVAL '3 hours',
        CASE WHEN g % 19 = 0 THEN (TIMESTAMPTZ '2026-10-01 00:00+00' + g * INTERVAL '3 hours' - INTERVAL '2 days')::timestamp END
      FROM generate_series(1, 240) g;
    INSERT INTO order_items (order_id, menu_item_id, quantity, unit_price, subtotal) SELECT id, CASE WHEN id % 2 = 0 THEN ${ids.latte} ELSE ${ids.momo} END, 1, 500, 500 FROM orders;
    -- payment rows: a split is cash + HBL card; every third card_nabil bill has its row, the rest use payment_method
    INSERT INTO order_payments (order_id, mode, amount) SELECT id, 'cash', 200 FROM orders WHERE payment_method = 'split';
    INSERT INTO order_payments (order_id, mode, amount) SELECT id, 'card_hbl', 300 FROM orders WHERE payment_method = 'split';
    INSERT INTO order_payments (order_id, mode, amount) SELECT id, 'card_nabil', 500 FROM orders WHERE payment_method = 'card_nabil' AND id % 3 = 0;
    INSERT INTO order_payments (order_id, mode, amount) SELECT id, 'credit', 500 FROM orders WHERE payment_method = 'credit';`);
  // two credit bills no longer owed: one by a credit note for the whole bill, one by a receipt
  const credit = ((await ctx.client.query(`SELECT id FROM orders WHERE payment_method = 'credit' AND payment_status = 'paid' AND NOT is_nc ORDER BY id LIMIT 2`)) as any).rows.map((r: any) => r.id);
  await ctx.client.exec(`
    INSERT INTO credit_notes (note_no, order_id, customer_id, note_date, reason, kind, subtotal, total, status, created_by) VALUES ('CN-1', ${credit[0]}, ${ids.bina}, '2026-10-20', 'test', 'cancel', 500, 500, 'active', 'x');
    INSERT INTO customer_receipts (voucher_no, customer_id, receipt_date, mode, amount, created_by) VALUES ('RV-1', ${ids.bina}, '2026-10-20', 'cash', 500, 'x');
    INSERT INTO receipt_allocations (receipt_id, order_id, amount) SELECT id, ${credit[1]}, 500 FROM customer_receipts WHERE voucher_no = 'RV-1';`);
  const { signToken } = await import("../lib/auth");
  const [u] = await ctx.db.insert(usersTable).values({ username: "boss", passwordHash: "x", role: "admin" }).returning();
  token = signToken({ id: u.id, username: "boss", role: "admin", tokenVersion: 0 });
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 180000);

afterAll(async () => {
  await new Promise(r => server?.close(r));
  await ctx?.client.close();
  vi.useRealTimers();
});

// the page's own check, as pages/order-log.tsx applyFilters has it
type F = Partial<Record<"status" | "payment" | "paymentStatus" | "categoryId" | "table" | "staff" | "customerId" | "bill" | "dayFrom" | "dayTo", string>>;
function pageKeeps(o: any, f: F) {
  const cat = new Map([[ids.latte, ids.coffee], [ids.momo, ids.food]]);
  if (f.status && o.orderStatus !== f.status) return false;
  if (f.payment === "credit_open") { if (!(o.creditOutstanding > 0)) return false; } else if (f.payment && !orderHasMode(o, f.payment)) return false;
  if (f.paymentStatus && o.paymentStatus !== f.paymentStatus) return false;
  if (f.categoryId && !o.items.some((i: any) => cat.get(i.menuItemId) === Number(f.categoryId))) return false;
  if (f.table) {
    const q = f.table.toLowerCase();
    if (!((o.tableNumber && String(o.tableNumber) === q) || (o.tableName && o.tableName.toLowerCase() === q) || (o.tableNumber && `table ${o.tableNumber}`.includes(q)))) return false;
  }
  if (f.staff && o.createdBy !== f.staff) return false;
  if (f.customerId && o.loyaltyCustomerId !== Number(f.customerId)) return false;
  if (f.bill) {
    const q = f.bill.toLowerCase(), n = /^#?\d{1,9}$/.test(q) ? Number(q.replace("#", "")) : null;
    if (!(n === o.id || String(o.invoiceNumber ?? "").toLowerCase().includes(q) || String(o.taxInvoiceNo ?? "").toLowerCase().includes(q))) return false;
  }
  const d = nepalDay(new Date(o.backdatedAt ?? o.createdAt));
  if ((f.dayFrom && d < f.dayFrom) || (f.dayTo && d > f.dayTo)) return false;
  return true;
}
const qs = (f: F) => new URLSearchParams(f as Record<string, string>).toString();

describe("All history: the filters run on the server over every bill", () => {
  it("each filter, alone and combined, gives exactly the bills the page's own check keeps from the whole list", async () => {
    const all = (await get("/orders")).body;
    expect(all.length).toBe(240);
    const cases: F[] = [
      ...["cash", "nabil_qr", "card", "card_nabil", "card_hbl", "card_sulimha_hbl", "card_legacy", "credit", "credit_open", "split"].map(payment => ({ payment })),
      { status: "completed" }, { status: "cancelled" }, { status: "preparing" }, { paymentStatus: "paid" }, { paymentStatus: "pending" },
      { categoryId: String(ids.coffee) }, { categoryId: String(ids.food) },
      { table: "1" }, { table: "garden" }, { table: "Window" }, { table: "table 1" }, { table: "12" }, { table: "301" },
      { staff: "chet" }, { customerId: String(ids.asha) }, { customerId: String(ids.bina) },
      { bill: "00012" }, { bill: "#57" }, { bill: "57" }, { bill: "ti-2083/84-0006" }, { bill: "2082/83" },
      { dayFrom: "2026-10-10" }, { dayTo: "2026-10-05" }, { dayFrom: "2026-10-10", dayTo: "2026-10-20" },
      { payment: "card", paymentStatus: "paid", staff: "bina_staff" }, { table: "1", categoryId: String(ids.coffee), dayFrom: "2026-10-15" },
    ];
    for (const f of cases) {
      const want = all.filter((o: any) => pageKeeps(o, f)).map((o: any) => o.id);
      const got = (await get(`/orders?${qs(f)}`)).body.map((o: any) => o.id);
      expect(got, JSON.stringify(f)).toEqual(want);
    }
    // the cases are not empty by accident: the credit notes and the receipt take two bills off "still owed"
    expect(all.filter((o: any) => pageKeeps(o, { payment: "credit_open" })).length).toBe(all.filter((o: any) => pageKeeps(o, { payment: "credit" }) && o.paymentStatus === "paid" && !o.isNc).length - 2);
    expect(all.filter((o: any) => pageKeeps(o, { bill: "#57" })).map((o: any) => o.id)).toEqual([57]);
  });

  it("a page of the filtered bills, the total that match, and Load more's pages add up to the export's list", async () => {
    const f: F = { payment: "card", paymentStatus: "paid" };
    const everything = (await get(`/orders?${qs(f)}`)).body.map((o: any) => o.id);
    const p1 = await get(`/orders?${qs(f)}&limit=10`);
    expect(p1.total).toBe(String(everything.length));
    const pages = [...p1.body];
    for (let off = 10; off < everything.length; off += 10) pages.push(...(await get(`/orders?${qs(f)}&limit=10&offset=${off}`)).body);
    expect(pages.map((o: any) => o.id)).toEqual(everything);
    expect((await get(`/orders?payment=bitcoin`)).status).toBe(400);
    expect((await get(`/orders?dayFrom=2026-02-31`)).status).toBe(400);
    expect((await get(`/orders?categoryId=abc`)).status).toBe(400);
  });

  it("every staff name that entered a bill, for the Staff filter", async () => {
    expect((await get("/orders-staff")).body).toEqual(["asha_staff", "bina_staff", "chet"]);
  });
});

describe("possible duplicate across pages", () => {
  it("two near-identical bills on different pages still point at each other, whatever the filter", async () => {
    // on table 12, 4 minutes apart, the same items; the newest bills of all, with one bill on another table in between in
    // the list so the page boundary falls between the twins
    const one = async (s: string) => ((await ctx.client.query(s)) as any).rows[0].id as number;
    const older = await one(`INSERT INTO orders (table_id, total_amount, payment_method, payment_status, order_status, created_by, created_at) VALUES (${ids.t2}, 280, 'nabil_qr', 'paid', 'completed', 'chet', TIMESTAMPTZ '2026-12-27 10:00+00') RETURNING id`);
    const newer = await one(`INSERT INTO orders (table_id, total_amount, payment_method, payment_status, order_status, created_by, created_at) VALUES (${ids.t2}, 280, 'cash', 'paid', 'completed', 'chet', TIMESTAMPTZ '2026-12-27 10:04+00') RETURNING id`);
    const latest = await one(`INSERT INTO orders (table_id, total_amount, payment_method, payment_status, order_status, created_by, created_at) VALUES (${ids.t1}, 350, 'cash', 'paid', 'completed', 'chet', TIMESTAMPTZ '2026-12-27 11:00+00') RETURNING id`);
    await ctx.client.exec(`INSERT INTO order_items (order_id, menu_item_id, quantity, unit_price, subtotal) VALUES (${older}, ${ids.latte}, 1, 280, 280), (${newer}, ${ids.latte}, 1, 280, 280), (${latest}, ${ids.momo}, 1, 350, 350)`);
    const p1 = (await get("/orders?limit=2")).body, p2 = (await get("/orders?limit=2&offset=2")).body;
    expect(p1.map((o: any) => o.id)).toEqual([latest, newer]);
    expect(p2[0].id).toBe(older);
    expect(p1[1].possibleDuplicateOf).toBe(older); // its twin is on the next page
    expect(p2[0].possibleDuplicateOf).toBe(newer); // and back
    expect(p1[0].possibleDuplicateOf).toBeNull();
    // filtered to cash, the QR twin is not in the list, and the cash bill is still flagged (as in the day view)
    const cash = (await get("/orders?payment=cash&limit=5")).body;
    expect(cash.find((o: any) => o.id === newer).possibleDuplicateOf).toBe(older);
    // the whole list agrees
    const all = (await get("/orders")).body;
    expect(all.find((o: any) => o.id === newer).possibleDuplicateOf).toBe(older);
    expect(all.find((o: any) => o.id === older).possibleDuplicateOf).toBe(newer);
  });
});

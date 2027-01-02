// Migration 086 and the two ledgers: a payment method changed after its day was posted. The posted entry stays; the next day
// posted reverses it and enters the corrected one (LHC), and Sulimha's book mirrors both on the right machine. By hand:
//   11 Jan: bill A 300 cash; B 200 Sulimha Nabil; C 100 Sulimha Nabil. Posted in both books.
//   12 Jan: A cash -> QR; B Sulimha Nabil -> Sulimha HBL; C Sulimha Nabil -> cash.
//   LHC after 12 Jan: 1100 5,000 + 100, 1270 300, 1280 200. Sulimha: S1250 0, S1260 200, S2410 -200.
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

vi.setConfig({ testTimeout: 120000, hookTimeout: 180000 });
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "", latte = 0, table = 0;
const tokens: Record<string, string> = {}, users: [string, number][] = [], bills: Record<string, number> = {};
async function ok(method: string, path: string, body?: unknown, who = "admin") {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  const b = await r.json().catch(() => null) as any;
  expect(r.status, `${method} ${path}: ${JSON.stringify(b)}`).toBeLessThan(300);
  return b;
}
async function at(day: string, time = "03:00") {
  vi.setSystemTime(new Date(`${day}T${time}:00Z`));
  const { signToken } = await import("../lib/auth");
  for (const [name, id] of users) tokens[name] = signToken({ id, username: name, role: name, tokenVersion: 0 });
}
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
const bal = async (book: string, code: string) => Math.round(Number((await q(`SELECT COALESCE(SUM(l.debit - l.credit), 0) AS n FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.book = '${book}' AND l.account_code = '${code}'`))[0].n) * 100) / 100;
const entries = async (id: number) => (await q(`SELECT e.entry_date::text AS d, e.kind, e.revision AS r, string_agg(l.account_code || ':' || (l.debit - l.credit), ' ' ORDER BY l.account_code) AS ls FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id
  LEFT JOIN journal_entries x ON x.id = e.reverses_entry_id WHERE e.book = 'lhc' AND COALESCE(x.source_type, e.source_type) = 'order' AND COALESCE(x.source_id, e.source_id) = ${id} GROUP BY e.id ORDER BY e.id`)).map(e => `${e.d} ${e.kind} ${e.ls}`);
const print = async (book: string, day: string) => (await q(`SELECT md5(string_agg(e.entry_no || l.account_code || l.debit || l.credit, ',' ORDER BY e.id, l.id)) AS f FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id WHERE e.book = '${book}' AND e.entry_date = '${day}'`))[0].f;
async function post(to: string) {
  for (const d of (await ok("GET", "/gl/days")).days.filter((x: any) => x.status === "not posted" && x.day <= to).map((x: any) => x.day).sort()) await ok("POST", `/gl/days/${d}/post`, { note: "test" });
}
async function pay(name: string, qty: number, mode: string) {
  const o = await ok("POST", "/orders", { tableId: table, items: [{ menuItemId: latte, quantity: qty }], confirmDuplicate: true });
  await ok("PATCH", `/orders/${o.id}/payment`, { paymentStatus: "paid", payments: [{ mode, amount: qty * 100 }] });
  bills[name] = o.id;
}
async function change(name: string, from: string, to: string) {
  const o = await ok("GET", `/orders/${bills[name]}/payment-method`);
  expect(o).toMatchObject({ blocked: null, posted: true, payments: [{ mode: from, blocked: null }] });
  await ok("POST", `/orders/${bills[name]}/payment-method`, { paymentId: o.payments[0].id, from, to, reason: "Wrong button pressed" });
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  ctx = await freshDb();
  const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
  for (const f of readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f)).sort()) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  const [u] = await ctx.db.insert(usersTable).values({ username: "admin", passwordHash: "x", role: "admin" }).returning();
  users.push(["admin", u.id]);
  await at("2026-12-15", "02:00");
  const [cat] = await ctx.db.insert(menuCategoriesTable).values({ name: "Coffee", revenueKind: "beverage" }).returning();
  [{ id: latte }] = await ctx.db.insert(menuItemsTable).values({ name: "Latte", price: "100", categoryId: cat.id }).returning();
  [{ id: table }] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 1, name: "Table 1", token: "tok1" }).returning();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  await ok("PATCH", "/hotel/settings", { sulimhaBooksStart: "2027-01-11" });
  await ok("PATCH", "/settlements/settings", { startDate: "2026-12-16" });
  await ok("POST", "/gl/opening/lines", { accountCode: "1100", debit: 5000, memo: "Float" });
  await ok("POST", "/gl/opening/confirm");
  await ok("POST", "/hotel/books/chart/approve", {});
  await at("2027-01-11");
  await post("2027-01-10");
  await ok("POST", "/hotel/books/opening/fill", {});
  await ok("POST", "/hotel/books/opening/confirm", {});
}, 300000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("a payment method changed after its day was posted", () => {
  it("the posted entry stays; the next posted day reverses it and enters the corrected one, in both books", async () => {
    await at("2027-01-11", "04:00");
    await pay("A", 3, "cash"); await pay("B", 2, "card_sulimha_nabil"); await pay("C", 1, "card_sulimha_nabil");
    await at("2027-01-12");
    await post("2027-01-11");
    await ok("POST", "/hotel/books/days/2027-01-11/post", { note: "test" });
    expect([await bal("lhc", "1100"), await bal("lhc", "1280"), await bal("sulimha", "S1250"), await bal("sulimha", "S2410")]).toEqual([5300, 300, 300, -300]);
    const before = [await print("lhc", "2027-01-11"), await print("sulimha", "2027-01-11")];

    await at("2027-01-12", "04:00");
    await change("A", "cash", "nabil_qr"); await change("B", "card_sulimha_nabil", "card_sulimha_hbl"); await change("C", "card_sulimha_nabil", "cash");
    await at("2027-01-13");
    await post("2027-01-12");
    await ok("POST", "/hotel/books/days/2027-01-12/post", { note: "test" });

    expect([await print("lhc", "2027-01-11"), await print("sulimha", "2027-01-11")]).toEqual(before);
    expect(await entries(bills.A)).toEqual(["2027-01-11 post 1100:300.00 4010:-300.00", "2027-01-12 reverse 1100:-300.00 4010:300.00", "2027-01-12 post 1270:300.00 4010:-300.00"]);
    expect(await entries(bills.B)).toEqual(["2027-01-11 post 1280:200.00 4010:-200.00", "2027-01-12 reverse 1280:-200.00 4010:200.00", "2027-01-12 post 1280:200.00 4010:-200.00"]);
    expect([await bal("lhc", "1100"), await bal("lhc", "1270"), await bal("lhc", "1280")]).toEqual([5100, 300, 200]);
    expect([await bal("sulimha", "S1250"), await bal("sulimha", "S1260"), await bal("sulimha", "S2410")]).toEqual([0, 200, -200]);
    const { checksAt } = await import("../lib/sulimhaBooks");
    for (const c of await checksAt(ctx.db, "2027-01-12") as any[]) if (["S1250", "S1260", "S2400+S2410"].includes(c.code)) expect(c.agrees, JSON.stringify(c)).toBe(true);
  });
  it("only once: the next day has nothing more to correct", async () => {
    await at("2027-01-14");
    await post("2027-01-13");
    await ok("POST", "/hotel/books/days/2027-01-13/post", { note: "test" });
    for (const b of ["A", "B", "C"]) expect(await entries(bills[b])).toHaveLength(3);
  });
  // release-3: a tax invoice whose payment record was corrected after posting: the money moves, the VAT and the sale do not
  it("a tax invoice: the cash moves to the QR receivable, and 2200, the sale and the VAT sales book stay as they were", async () => {
    await at("2027-01-14", "04:00");
    await pay("T", 1, "cash");
    await q(`UPDATE orders SET total_amount = 113, vat_amount = 13, vat_rate = 13, taxable_amount = 100, tax_invoice_no = 'TI-2083/84-00001', tax_invoice_at = paid_at, bill_type = 'vat' WHERE id = ${bills.T}`);
    await q(`UPDATE order_payments SET amount = 113 WHERE order_id = ${bills.T}`);
    await at("2027-01-15");
    await post("2027-01-14");
    const { salesBook } = await import("../lib/reports/vatReturn");
    const look = async () => ({ vat: await bal("lhc", "2200"), sale: await bal("lhc", "4010"), book: await salesBook("2027-01-14", "2027-01-15") });
    const before = await look(), cash = await bal("lhc", "1100"), qr = await bal("lhc", "1270");
    expect([before.vat, before.book.length]).toEqual([-13, 1]);
    await ok("PUT", "/accounting-choices", { taxInvoiceMethodCorrection: "on" });
    await at("2027-01-15", "04:00");
    await change("T", "cash", "nabil_qr");
    await at("2027-01-16");
    await post("2027-01-15");
    expect(await entries(bills.T)).toHaveLength(3);
    expect(await look()).toEqual(before);
    expect([await bal("lhc", "1100") - cash, await bal("lhc", "1270") - qr]).toEqual([-113, 113]);
  });
});

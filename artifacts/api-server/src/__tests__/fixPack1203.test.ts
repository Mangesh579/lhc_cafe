// Fix pack 2026-12-03 (hotel H2a): money held never counts a platform's share; the payments register's two totals; a print
// whose PDF fails leaves no print log; two first prints at once; the USD rate fetched before the invoice's transaction;
// "Nepalese" and "NP" are Nepali. PGlite + migrations 019, 032, 033, 034 + the real routes. Today is 2026-12-06 (Nepal).
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";

const holder = vi.hoisted(() => ({ db: null as any, failPdf: false }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});
vi.mock("../lib/hotelDocs", async (importOriginal) => {
  const actual: any = await importOriginal();
  return { ...actual, invoicePdf: (...a: any[]) => (holder.failPdf ? Promise.reject(new Error("the PDF could not be built")) : actual.invoicePdf(...a)) };
});

import { usersTable, cafeTablesTable, hotelChannelsTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";
import { isForeign, heldOf, logPrint } from "../lib/hotelFolio";
import { HotelError } from "../lib/hotel";
import { fxDeps } from "../lib/fx";

const mig = (f: string) => readFileSync(fileURLToPath(new URL(`../../../../db/migrations/${f}`, import.meta.url)), "utf8");
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
const room: Record<string, number> = {};
async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  const type = r.headers.get("content-type") ?? "";
  return { status: r.status, body: type.includes("json") ? await r.json() : null as any };
}
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
let ota = 0;
const book = async (name: string, extra: Record<string, unknown> = {}) => {
  const r = await api("admin", "POST", "/hotel/reservations", { tableId: room[name], guestName: `Guest ${name}`, arrival: "2026-12-06", departure: "2026-12-07", adults: 1, ...extra });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.id as number;
};

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-06T03:00:00Z"));
  ctx = await freshDb();
  await ctx.client.exec(mig("019_hotel_guests.sql"));
  for (const [i, n] of ["103", "104", "105", "106"].entries())
    [{ id: room[n] }] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 100 + i, name: n, token: `t${n}`, isRoom: true }).returning();
  for (const f of ["032_hotel_reservations.sql", "033_ird_pack.sql", "034_hotel_folio.sql"]) await ctx.client.exec(mig(f));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const [username, role] of [["admin", "admin"], ["sup", "supervisor"], ["rec", "reception"], ["acct", "accountant"]]) {
    const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
    tokens[username] = signToken({ id: u.id, username, role, tokenVersion: 0 });
  }
  [{ id: ota }] = await ctx.db.insert(hotelChannelsTable).values({ code: "ota_test", name: "Booking.com (test)", kind: "ota", collectModel: "ota_collects" }).returning();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("money held never counts a platform's share", () => {
  it("the rule: received less refunds and kept deposits, less the open invoices the platform's share does not cover", () => {
    expect(heldOf(0, 10000, 8000)).toBe(0);        // all from the platform: nothing in hand
    expect(heldOf(3000, 0, 0)).toBe(3000);         // a deposit before the invoice
    expect(heldOf(3000, 5000, 6000)).toBe(2000);   // the guest paid 3,000 of the 1,000 the platform does not cover
    expect(heldOf(500, 0, 2000)).toBe(0);
  });
  it("OTA collect 10,000, the invoice credited down to 8,000: a refund of 2,000 is refused", async () => {
    await ctx.client.exec("UPDATE hotel_settings SET sulimha_go_live_date = '2026-12-06'"); // a test invoice takes no credit note
    const id = await book("103", { rate: 10000, channelId: ota, bookingRef: "BC-1" });
    expect((await api("rec", "POST", `/hotel/reservations/${id}/payments`, { kind: "payment", mode: "ota_collect", amount: 10000 })).status).toBe(201);
    const inv = await api("rec", "POST", `/hotel/reservations/${id}/invoice`, {});
    expect(inv.status, JSON.stringify(inv.body)).toBe(200);
    const cn = await api("acct", "POST", `/hotel/invoices/${inv.body.id}/credit-notes`, { reason: "Goodwill", lines: [{ lineId: inv.body.lines[0].id, amount: 2000 }] });
    expect(cn.status, JSON.stringify(cn.body)).toBe(201);
    const f = (await api("rec", "GET", `/hotel/reservations/${id}/folio`)).body;
    // owner, 2026-12-08: the credit note lowers the OTA's share with it (its line is replaced by one of 8,000): nothing over-paid
    expect(f).toMatchObject({ invoiced: 8000, received: 0, platformOwes: 8000, due: 0, held: 0 });
    const r = await api("sup", "POST", `/hotel/reservations/${id}/refund`, { amount: 2000, mode: "cash", reason: "overpaid?" });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/Only Rs\. 0\.00 is held/);
    expect((await api("acct", "GET", "/reports/hotel-deposits")).body.lines.find((l: any) => l.reservationId === id)).toBeUndefined();
  });
  it("money the guest really paid is still held and refundable", async () => {
    const id = await book("104", { rate: 3000 });
    await api("rec", "POST", `/hotel/reservations/${id}/payments`, { kind: "deposit", mode: "cash", amount: 3000 });
    expect((await api("acct", "GET", "/reports/hotel-deposits")).body.lines.find((l: any) => l.reservationId === id)).toMatchObject({ paid: 3000, platform: 0, held: 3000 });
    expect((await api("sup", "POST", `/hotel/reservations/${id}/refund`, { amount: 500, mode: "cash", reason: "Paid twice for the pickup" })).status).toBe(201);
    expect((await api("rec", "GET", `/hotel/reservations/${id}/folio`)).body.held).toBe(2500);
  });
});

describe("payments by mode: two totals", () => {
  it("Received by Sulimha (receipts less refunds) and Owed by platforms, each mode in its group", async () => {
    const r = await api("acct", "GET", "/reports/hotel-payments?from=2026-12-01&to=2026-12-31");
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ receivedTotal: 2500, platformTotal: 8000 });
    expect(r.body.byMode).toEqual([
      { mode: "Cash (Sulimha's cash box)", amount: 2500, platform: false },
      { mode: "OTA collect (owed by the platform): Booking.com (test)", amount: 8000, platform: true }]);
    expect(r.body.total).toBeUndefined();
    const x = await fetch(`${base}/reports/export/hotel-payments?from=2026-12-01&to=2026-12-31&format=xlsx`, { headers: { Authorization: `Bearer ${tokens.acct}` } });
    expect(x.status).toBe(200);
  });
});

describe("prints", () => {
  let invoiceId = 0, receiptId = 0;
  it("a PDF that fails to build leaves no print log row (the copy number is not used up)", async () => {
    const id = await book("105", { rate: 2500 });
    invoiceId = (await api("rec", "POST", `/hotel/reservations/${id}/invoice`, {})).body.id;
    holder.failPdf = true;
    const bad = await api("rec", "POST", `/hotel/invoices/${invoiceId}/print`, {});
    holder.failPdf = false;
    expect(bad.status).toBe(500);
    expect(await q(`SELECT * FROM hotel_print_log WHERE doc_type = 'invoice' AND doc_id = ${invoiceId}`)).toEqual([]);
    const ok = await fetch(`${base}/hotel/invoices/${invoiceId}/print`, { method: "POST", headers: { "content-type": "application/json", Authorization: `Bearer ${tokens.rec}` }, body: "{}" });
    expect(ok.status).toBe(200);
    expect((await q(`SELECT copy_no FROM hotel_print_log WHERE doc_type = 'invoice' AND doc_id = ${invoiceId}`)).map(r => r.copy_no)).toEqual([0]);
  });
  it("two first prints at once: one original, the other refused (never two originals, never a 500)", async () => {
    const id = await book("106", { rate: 1000 });
    receiptId = (await api("rec", "POST", `/hotel/reservations/${id}/payments`, { kind: "deposit", mode: "cash", amount: 1000 })).body.id;
    const [a, b] = await Promise.all([api("rec", "POST", `/hotel/payments/${receiptId}/print`, {}), api("rec", "POST", `/hotel/payments/${receiptId}/print`, {})]);
    expect([a.status, b.status].sort()).toEqual([200, expect.any(Number)].sort());
    expect([a.status, b.status].filter(s => s === 200)).toHaveLength(1);
    expect([a.status, b.status].every(s => [200, 403, 409].includes(s))).toBe(true);
    expect((await q(`SELECT copy_no FROM hotel_print_log WHERE doc_type = 'receipt' AND doc_id = ${receiptId}`)).map(r => r.copy_no)).toEqual([0]);
  });
  it("logPrint turns the unique index's refusal into a 409 'try again'", async () => {
    const tx = { select: () => ({ from: () => ({ where: async () => [{ n: null }] }) }), insert: () => ({ values: async () => { throw Object.assign(new Error("duplicate key"), { code: "23505" }); } }) };
    const e = await logPrint(tx, { user: { id: 1, username: "rec", role: "reception" } } as any, "invoice", 1, null).catch(x => x);
    expect(e).toBeInstanceOf(HotelError);
    expect([e.status, e.message]).toEqual([409, "Someone printed this at the same moment. Try again."]);
  });
});

describe("the USD rate is fetched before the invoice's transaction", () => {
  it("one NRB call for a USD stay with no stored rate, then the invoice uses the stored rate", async () => {
    const saved = fxDeps.fetch;
    let calls = 0;
    fxDeps.fetch = (async () => { calls++; return new Response(JSON.stringify({ data: { payload: [{ date: "2026-12-06", rates: [{ currency: { iso3: "USD", unit: 1 }, buy: "141.10", sell: "141.70" }] }] } }), { status: 200 }); }) as any;
    try {
      const r = await api("admin", "POST", "/hotel/reservations", { tableId: room["103"], guestName: "USD guest", arrival: "2026-12-07", departure: "2026-12-08", adults: 1, rate: 50, currency: "USD" });
      const inv = await api("rec", "POST", `/hotel/reservations/${r.body.id}/invoice`, {});
      expect(inv.status, JSON.stringify(inv.body)).toBe(200);
      expect(inv.body).toMatchObject({ usdRate: 141.7, total: 7085 });
      expect(calls).toBe(1);
    } finally { fxDeps.fetch = saved; }
  });
});

describe("nationality", () => {
  it("Nepal, Nepali, Nepalese and NP are Nepali; anything else given is foreign", () => {
    for (const n of ["Nepal", "nepali", " Nepalese ", "NP", "np"]) expect([n, isForeign(n)]).toEqual([n, false]);
    for (const n of ["India", "Nepalese-American"]) expect([n, isForeign(n)]).toEqual([n, true]);
  });
});

// Owner, 2026-12-11: every room price includes 13% VAT; only extras (laundry, shuttle, any charge item or typed charge) get
// VAT on top, on their own invoice in the same series. Commission and the OTA's share are on the room invoice only. Check-out
// needs the extras invoiced. PGlite + migrations 019, 032-034, 044-047 + the real routes. Sulimha's VAT is on from 2026-12-15.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});

import { usersTable, cafeTablesTable, hotelChannelsTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

const mig = (f: string) => readFileSync(fileURLToPath(new URL(`../../../../db/migrations/${f}`, import.meta.url)), "utf8");
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
const ids: Record<string, number> = {};
const room: Record<string, number> = {};
const ch: Record<string, number> = {};
const USERS = [["admin", "admin"], ["acct", "accountant"], ["rec", "reception"]];

async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  const type = r.headers.get("content-type") ?? "";
  return { status: r.status, body: type.includes("json") ? await r.json() : null as any };
}
const ok = async (who: string, method: string, path: string, body?: unknown) => { const r = await api(who, method, path, body); expect(r.status, `${method} ${path}: ${JSON.stringify(r.body)}`).toBeLessThan(300); return r.body; };
async function at(day: string) {
  vi.setSystemTime(new Date(`${day}T03:00:00Z`));
  const { signToken } = await import("../lib/auth");
  for (const [username, role] of USERS) tokens[username] = signToken({ id: ids[username], username, role, tokenVersion: 0 });
}
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
const book = async (roomNo: string, arrival: string, departure: string, rate: number, extra: Record<string, unknown> = {}) =>
  (await ok("admin", "POST", "/hotel/reservations", { tableId: room[roomNo], guestName: `Guest ${roomNo}`, arrival, departure, adults: 1, nationality: "Nepal", rate, ...extra })).id as number;
const charge = (id: number, description: string, unitAmount: number) => ok("rec", "POST", `/hotel/reservations/${id}/folio-lines`, { description, unitAmount, quantity: 1 });
const invoice = (id: number, b: Record<string, unknown> = {}) => ok("rec", "POST", `/hotel/reservations/${id}/invoice`, b);
const checkIn = async (id: number) => (await ok("rec", "POST", `/hotel/reservations/${id}/check-in`, { idType: "citizenship", idNo: "CZ-1" })).stayId as number;
const close = (stayId: number) => api("rec", "POST", `/stays/${stayId}/close`, {});
const folio = (id: number) => ok("rec", "GET", `/hotel/reservations/${id}/folio`);
const lines = (inv: any) => inv.lines.map((l: any) => [l.kind, l.amount, l.net, l.vat]);

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  ctx = await freshDb();
  await ctx.client.exec(mig("019_hotel_guests.sql"));
  for (const [i, n] of ["101", "102", "103", "104", "105"].entries())
    [{ id: room[n] }] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 100 + i, name: n, token: `t${n}`, isRoom: true }).returning();
  for (const f of ["032_hotel_reservations.sql", "033_ird_pack.sql", "034_hotel_folio.sql", "044_hotel_platform_settlements.sql", "045_hotel_usd_numbers_bundles.sql", "046_ledger_books.sql", "047_sulimha_chart.sql"]) await ctx.client.exec(mig(f));
  holder.db = ctx.db;
  for (const [username, role] of USERS) [{ id: ids[username] }] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
  [{ id: ch.ota }] = await ctx.db.insert(hotelChannelsTable).values({ code: "ota_t", name: "OTA Test", kind: "ota", collectModel: "ota_collects", commissionPct: "15" }).returning();
  [{ id: ch.hc }] = await ctx.db.insert(hotelChannelsTable).values({ code: "ota_h", name: "Hotel-collect OTA", kind: "ota", collectModel: "hotel_collects", commissionPct: "12" }).returning();
  [{ id: ids.type }] = await q(`SELECT id FROM hotel_room_types WHERE id NOT IN (SELECT room_type_id FROM hotel_rooms WHERE room_type_id IS NOT NULL) ORDER BY id DESC LIMIT 1`);
  await at("2026-12-14");
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 240000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("defaults and the admin's switch", () => {
  it("charge items and typed charges are + VAT unless ticked; room rates, typed booking rates and nights keep VAT inside", async () => {
    expect((await ok("admin", "POST", "/hotel/charge-items", { name: "Laundry", amount: 400 })).includesVat).toBe(false);
    await ok("admin", "POST", "/hotel/rates", { roomTypeId: ids.type, currency: "NPR", rate: 5000 });
    expect((await q(`SELECT includes_vat FROM hotel_rates`))[0].includes_vat).toBe(true);
    ids.direct0 = await book("101", "2026-12-14", "2026-12-15", 3000);
    expect((await q(`SELECT includes_vat FROM hotel_room_nights WHERE reservation_id = ${ids.direct0}`)).map(r => r.includes_vat)).toEqual([true]);
    expect((await charge(ids.direct0, "Laundry", 500)).includesVat).toBe(false);
  });
  it("Mark all charge items as + VAT: counts first, the admin only, audited", async () => {
    await ok("admin", "POST", "/hotel/charge-items", { name: "Souvenir mug", amount: 800, includesVat: true });
    expect((await api("rec", "GET", "/hotel/charge-items-plus-vat")).status).toBe(403);
    expect((await api("acct", "POST", "/hotel/charge-items-plus-vat", {})).status).toBe(403);
    expect(await ok("admin", "GET", "/hotel/charge-items-plus-vat")).toEqual({ chargeItems: 1, taxInvoice: null });
    expect(await ok("admin", "POST", "/hotel/charge-items-plus-vat", {})).toEqual({ chargeItems: 1 });
    expect((await q(`SELECT count(*)::int AS n FROM hotel_charge_items WHERE includes_vat`))[0].n).toBe(0);
    expect((await q(`SELECT includes_vat FROM hotel_rates`))[0].includes_vat).toBe(true); // rates untouched
    expect(await q(`SELECT username, detail FROM audit_log WHERE action = 'hotel charge items set to + VAT'`)).toEqual([{ username: "admin", detail: "1 charge item(s)" }]);
  });
});

describe("VAT off: nothing is added to the extras", () => {
  it("the room invoice holds the night; the extras invoice holds the laundry at its amount, in the same SD- series", async () => {
    const r = await invoice(ids.direct0);
    expect(r).toMatchObject({ invoiceNo: "SD-2083/84-00001", kind: "invoice", total: 3000, vat: 0 });
    expect(lines(r)).toEqual([["night", 3000, 3000, 0]]);
    expect((await api("rec", "POST", `/hotel/reservations/${ids.direct0}/invoice`, {})).body.error).toMatch(/Every room night is already invoiced\. The charges go on their own invoice: use Invoice extras/);
    const x = await invoice(ids.direct0, { extras: true, addVat: true }); // VAT off: the choice adds nothing
    expect(x).toMatchObject({ invoiceNo: "SD-2083/84-00002", kind: "invoice", total: 500, vat: 0 });
    expect((await folio(ids.direct0)).invoices.map((i: any) => i.extras)).toEqual([false, true]);
    expect((await api("rec", "POST", `/hotel/reservations/${ids.direct0}/invoice`, { extras: true })).body.error).toMatch(/No extras to invoice/);
  });
});

describe("VAT on: room prices include VAT, extras get it on top", () => {
  it("switch on from 15 Dec; the folio expects 13% on the + VAT extras", async () => {
    await ok("admin", "PATCH", "/hotel/settings", { sulimhaVatEnabled: true, sulimhaVatStartDate: "2026-12-15", confirm: "SWITCH ON VAT" });
    await at("2026-12-15");
    ids.ota = await book("102", "2026-12-15", "2026-12-16", 5650, { channelId: ch.ota, bookingRef: "OTA-1" });
    ids.hc = await book("103", "2026-12-15", "2026-12-16", 5650, { channelId: ch.hc, bookingRef: "HC-1" });
    ids.direct = await book("104", "2026-12-15", "2026-12-16", 4000);
    for (const id of [ids.ota, ids.hc]) await charge(id, "Laundry", 400);
    expect(await folio(ids.ota)).toMatchObject({ pending: 6102, pendingVat: 52, vatOn: true }); // 5,650 + 400 + 52
    ids.otaStay = await checkIn(ids.ota); ids.hcStay = await checkIn(ids.hc); ids.directStay = await checkIn(ids.direct);
  });
  it("an OTA booking: room invoice with VAT inside = the OTA's share; laundry on its own invoice, paid by the guest with a receipt", async () => {
    await at("2026-12-16");
    expect((await close(ids.otaStay)).body.error).toMatch(/^Issue the room invoice before check-out: 1 night is not invoiced yet/);
    const room = await invoice(ids.ota);
    expect(room).toMatchObject({ kind: "tax_invoice", total: 5650, net: 5000, vat: 650, channelName: "OTA Test" });
    ids.otaRoomInv = room.id;
    expect(await folio(ids.ota)).toMatchObject({ platformOwes: 5650, due: 0 }); // the OTA owes the room invoice
    expect((await close(ids.otaStay)).body.error).toMatch(/^Invoice the extras first: 1 charge is not invoiced yet/);
    expect((await api("rec", "POST", `/hotel/reservations/${ids.ota}/invoice`, { extras: true })).body.error).toMatch(/Say whether 13% VAT is added on top/);
    const x = await invoice(ids.ota, { extras: true, addVat: true });
    expect(x).toMatchObject({ kind: "tax_invoice", total: 452, net: 400, vat: 52, channelName: null, buyerName: "Guest 102" });
    expect(lines(x)).toEqual([["charge", 452, 400, 52]]);
    ids.otaExtrasInv = x.id;
    expect((await close(ids.otaStay)).body.error).toMatch(/owes Rs\. 452\.00 on the invoices/);
    const pay = await ok("rec", "POST", `/hotel/reservations/${ids.ota}/payments`, { kind: "payment", mode: "cash", amount: 452 });
    expect(pay.receiptNo).toMatch(/^SD-RC-2083\/84-\d{5}$/);
    expect((await close(ids.otaStay)).status).toBe(200);
    const otaLines = (await ok("acct", "GET", "/hotel/platform-receivables")).groups.find((g: any) => g.payerName === "OTA Test").lines;
    expect(otaLines.find((l: any) => l.reservationId === ids.ota)).toMatchObject({ owed: 5650 }); // never the laundry
    expect((await q(`SELECT count(*)::int AS n FROM hotel_commissions WHERE reservation_id = ${ids.ota}`))[0].n).toBe(0); // the OTA collected
  });
  it("after check-out only the admin adds a charge, with a reason (audited); it is invoiced as extras and recorded as owed", async () => {
    const no = await api("rec", "POST", `/hotel/reservations/${ids.ota}/folio-lines`, { description: "Minibar", unitAmount: 300, quantity: 1 });
    expect(no.status).toBe(403);
    expect(no.body.error).toBe("The guest has checked out. Only the admin can add a charge now, with a reason.");
    expect((await api("admin", "POST", `/hotel/reservations/${ids.ota}/folio-lines`, { description: "Minibar", unitAmount: 300, quantity: 1 })).body.error).toMatch(/give the reason/);
    await ok("admin", "POST", `/hotel/reservations/${ids.ota}/folio-lines`, { description: "Minibar", unitAmount: 300, quantity: 1, reason: "Found by housekeeping after check-out" });
    expect(await q(`SELECT username, ref, detail FROM audit_log WHERE action = 'hotel charge after check-out'`)).toEqual([{ username: "admin", ref: `booking #${ids.ota}`, detail: "Minibar: Rs. 300. Found by housekeeping after check-out" }]);
    expect(await invoice(ids.ota, { extras: true, addVat: true })).toMatchObject({ total: 339, vat: 39 });
    expect(await folio(ids.ota)).toMatchObject({ due: 339 });
    await ok("admin", "POST", `/hotel/reservations/${ids.ota}/owed-by`, { payerKind: "company", payerName: "Guest's employer", dueDay: "2026-12-23", reason: "The company pays the minibar" });
    expect(await folio(ids.ota)).toMatchObject({ due: 0 });
  });
  it("a hotel-collect OTA booking: the commission is the channel's % of the room invoice (VAT inside), never the extras", async () => {
    await invoice(ids.hc);
    await invoice(ids.hc, { extras: true, addVat: true });
    await ok("rec", "POST", `/hotel/reservations/${ids.hc}/payments`, { kind: "payment", mode: "cash", amount: 6102 });
    expect((await close(ids.hcStay)).status).toBe(200);
    expect((await q(`SELECT pct, amount FROM hotel_commissions WHERE reservation_id = ${ids.hc}`)).map(c => [Number(c.pct), Number(c.amount)])).toEqual([[12, 678]]); // 12% of 5,650, not of 6,102
  });
  it("a direct booking: an airport shuttle with VAT added, another with VAT inside", async () => {
    await invoice(ids.direct);
    await charge(ids.direct, "Airport shuttle", 1500);
    const add = await invoice(ids.direct, { extras: true, addVat: true });
    expect(lines(add)).toEqual([["charge", 1695, 1500, 195]]);
    ids.shuttleInv = add.id;
    await charge(ids.direct, "Airport shuttle (return)", 1500);
    const inside = await invoice(ids.direct, { extras: true, addVat: false });
    expect(lines(inside)).toEqual([["charge", 1500, 1327.43, 172.57]]);
    expect(await folio(ids.direct)).toMatchObject({ invoiced: 7195, due: 7195 }); // 4,000 + 1,695 + 1,500
  });
  it("the estimate counts 13% on every pending extra while VAT is on, even an old line marked includes VAT", async () => {
    const id = await book("105", "2026-12-16", "2026-12-17", 2000);
    await ok("rec", "POST", `/hotel/reservations/${id}/folio-lines`, { description: "Old souvenir line", unitAmount: 1000, quantity: 1, includesVat: true });
    expect(await folio(id)).toMatchObject({ pending: 3130, pendingVat: 130, pendingExtras: 1 }); // 2,000 room (VAT inside) + 1,000 + 130
  });
  it("a discount billed on the extras invoice stays billed: the balance is what the invoices ask for", async () => {
    const id = await book("105", "2026-12-18", "2026-12-19", 2000);
    await charge(id, "Dinner", 3000);
    await ok("admin", "POST", `/hotel/reservations/${id}/folio-lines`, { kind: "discount", description: "Discount on dinner", unitAmount: 300, reason: "Regular guest" });
    await invoice(id);
    const ext = await invoice(id, { extras: true, addVat: true });
    expect(Number(ext.total)).toBe(3051); // (3,000 - 300) + 13%
    expect(await folio(id)).toMatchObject({ invoiced: 5051, due: 5051, pending: 0, balance: 5051 });
  });
  it("a credit note on an extras invoice takes back its VAT", async () => {
    const inv = await ok("acct", "GET", `/hotel/invoices/${ids.shuttleInv}`);
    const cn = await ok("acct", "POST", `/hotel/invoices/${ids.shuttleInv}/credit-notes`, { reason: "Shuttle not used", lines: [{ lineId: inv.lines[0].id, amount: 1695 }] });
    expect(cn).toMatchObject({ total: 1695, net: 1500, vat: 195 });
  });
  it("the PDF of an extras invoice prints", async () => {
    const r = await fetch(`${base}/hotel/invoices/${ids.otaExtrasInv}/print`, { method: "POST", headers: { "content-type": "application/json", Authorization: `Bearer ${tokens.rec}` }, body: "{}" });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toMatch(/pdf/);
  });
  it("Sulimha's books: each invoice's VAT to S2200; room nights to S4000, extras to S4100", async () => {
    const { draftsFor } = await import("../lib/sulimhaBooks");
    const { drafts } = await draftsFor(ctx.db, "2026-12-16");
    const of = (id: number) => { const d = drafts.find((x: any) => x.action === "post" && x.sourceType === "hotel_invoice" && x.sourceId === id) as any;
      return Object.fromEntries(d.lines.map((l: any) => [l.accountCode, (l.credit ?? 0) - (l.debit ?? 0)])); };
    expect(of(ids.otaRoomInv)).toEqual({ S1300: -5650, S4000: 5000, S2200: 650 });
    expect(of(ids.otaExtrasInv)).toEqual({ S1300: -452, S4100: 400, S2200: 52 });
  });
  it("once a tax invoice exists, the charge-item switch is refused", async () => {
    const r = await api("admin", "POST", "/hotel/charge-items-plus-vat", {});
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/has issued a tax invoice \(SD-TI-2083\/84-00001\)/);
  });
});

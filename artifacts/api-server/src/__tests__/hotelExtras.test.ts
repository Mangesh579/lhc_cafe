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
import ExcelJS from "exceljs";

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
  for (const f of ["032_hotel_reservations.sql", "033_ird_pack.sql", "034_hotel_folio.sql", "044_hotel_platform_settlements.sql", "045_hotel_usd_numbers_bundles.sql", "046_ledger_books.sql", "047_sulimha_chart.sql", "054_ird_master_bill.sql", "055_ird_master_bill_payment.sql"]) await ctx.client.exec(mig(f));
  holder.db = ctx.db;
  for (const [username, role] of USERS) [{ id: ids[username] }] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
  [{ id: ch.ota }] = await ctx.db.insert(hotelChannelsTable).values({ code: "ota_t", name: "OTA Test", kind: "ota", collectModel: "ota_collects", commissionPct: "15" }).returning();
  [{ id: ch.hc }] = await ctx.db.insert(hotelChannelsTable).values({ code: "ota_h", name: "Hotel-collect OTA", kind: "ota", collectModel: "hotel_collects", commissionPct: "12" }).returning();
  [{ id: ids.type }] = await q(`SELECT id FROM hotel_room_types WHERE id NOT IN (SELECT room_type_id FROM hotel_rooms WHERE room_type_id IS NOT NULL) ORDER BY id DESC LIMIT 1`);
  await at("2026-12-14");
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  await ok("admin", "PATCH", "/hotel/settings", { sulimhaGoLiveDate: "2026-12-14" }); // before it an app invoice is a test and never posts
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
    expect(no.body.error).toBe("The guest has checked out. Your role cannot add a charge now (Hotel: Charges after check-out). Ask the admin.");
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

// Build 2 Part A (found 2026-12-15): a credit note never credits more than is left on the invoice, after its discounts.
// Since 2026-12-11 the room nights and the extras are on two invoices, so the stay has a room invoice (nights, VAT inside)
// and an extras invoice (dinner + 13% and a discount): Rs 3,390 - 339 = 3,051, of which VAT 390 - 39 = 351.
describe("credit notes on an invoice with a discount", () => {
  const stay = async (roomNo: string) => {
    const id = await book(roomNo, "2026-12-20", "2026-12-21", 2000);
    await charge(id, "Dinner", 3000);
    await ok("admin", "POST", `/hotel/reservations/${id}/folio-lines`, { kind: "discount", description: "Discount on dinner", unitAmount: 300, reason: "Regular guest" });
    const room = await invoice(id);
    const ext = await invoice(id, { extras: true, addVat: true });
    return { id, room: await ok("acct", "GET", `/hotel/invoices/${room.id}`), ext: await ok("acct", "GET", `/hotel/invoices/${ext.id}`) };
  };
  const credit = (invId: number, b: Record<string, unknown>) => api("acct", "POST", `/hotel/invoices/${invId}/credit-notes`, { reason: "Test", ...b });
  const dinner = (inv: any) => inv.lines.find((l: any) => l.kind === "charge").id;
  let s: any;

  it("a full credit note equals the invoice to the paisa: total, taxable amount and VAT (13/113 split kept)", async () => {
    s = await stay("101");
    expect(s.ext).toMatchObject({ total: 3051, net: 2700, vat: 351 });
    const cn = await credit(s.ext.id, { all: true });
    expect(cn.status).toBe(201);
    expect(cn.body).toMatchObject({ total: 3051, net: 2700, vat: 351, kind: "cancel" });
    ids.cnExt = s.ext.id; (ids as any).cnExtNote = cn.body.noteNo; (ids as any).cnExtNo = s.ext.invoiceNo;
    const rn = await credit(s.room.id, { all: true });
    expect(rn.body).toMatchObject({ total: s.room.total, net: s.room.net, vat: s.room.vat, kind: "cancel" });
    expect(rn.body.vat).toBe(Math.round(2000 * 13 / 113 * 100) / 100);
    expect(await ok("acct", "GET", `/hotel/invoices/${s.ext.id}`)).toMatchObject({ credited: 3051, open: 0 });
  });
  it("nothing left: another credit note on that invoice is refused", async () => {
    const r = await credit(s.ext.id, { all: true });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/nothing is left to credit/i);
  });
  it("after a full credit the dinner and its discount are unbilled again, together", async () => {
    const f = await folio(s.id);
    expect(f.invoiced).toBe(0);
    expect(f.pendingLines.map((l: any) => l.amount).sort((a: number, b: number) => a - b)).toEqual([-300, 3000]);
  });
  it("a part credit beyond what is left after the discount is refused with a clear message", async () => {
    const t = await stay("102");
    const r = await credit(t.ext.id, { lines: [{ lineId: dinner(t.ext), amount: 3390 }] });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/Rs\. 3,051\.00 is left to credit on SD-TI-/);
    s = t;
  });
  it("a part credit, then the rest: the two notes add up to the invoice, VAT included", async () => {
    const a = await credit(s.ext.id, { lines: [{ lineId: dinner(s.ext), amount: 1000 }] });
    expect(a.body).toMatchObject({ total: 1000, vat: 115.04, kind: "part" });
    const b = await credit(s.ext.id, { all: true });
    expect(b.body).toMatchObject({ total: 2051, vat: 235.96, net: 1815.04, kind: "cancel" });
  });
  it("two part credits that together equal the invoice: the second closes it, VAT exact", async () => {
    const t = await stay("103");
    const a = await credit(t.ext.id, { lines: [{ lineId: dinner(t.ext), amount: 1500.01 }] });
    const b = await credit(t.ext.id, { lines: [{ lineId: dinner(t.ext), amount: 1550.99 }] });
    expect(a.body.kind).toBe("part");
    expect(b.body.kind).toBe("cancel");
    expect(Math.round((a.body.total + b.body.total) * 100)).toBe(305100);
    expect(Math.round((a.body.vat + b.body.vat) * 100)).toBe(35100);
    expect(Math.round((a.body.net + b.body.net) * 100)).toBe(270000);
  });
  it("a discount added after the room invoice: the extras invoice credits in full to its own total", async () => {
    const id = await book("104", "2026-12-22", "2026-12-23", 2000);
    await invoice(id);
    await charge(id, "Lunch", 1000);
    await ok("admin", "POST", `/hotel/reservations/${id}/folio-lines`, { kind: "discount", description: "Late discount", unitAmount: 100, reason: "Complaint" });
    const ext = await invoice(id, { extras: true, addVat: true });
    expect(ext).toMatchObject({ total: 1017, vat: 117 });
    const cn = await credit(ext.id, { all: true });
    expect(cn.body).toMatchObject({ total: 1017, net: 900, vat: 117, kind: "cancel" });
  });
  it("a discount line is still never credited on its own", async () => {
    const t = await stay("105");
    ids.ext105 = t.ext.id;
    const r = await credit(t.ext.id, { lines: [{ lineId: t.ext.lines.find((l: any) => l.kind === "discount").id, amount: 339 }] });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/discount line cannot be credited/);
  });
  it("Sulimha's books: the full credit note reverses the invoice's revenue and VAT to zero", async () => {
    const { draftsFor } = await import("../lib/sulimhaBooks");
    const { drafts } = await draftsFor(ctx.db, "2026-12-16");
    const sum = (d: any) => Object.fromEntries(d.lines.map((l: any) => [l.accountCode, (l.credit ?? 0) - (l.debit ?? 0)]));
    const inv = sum(drafts.find((x: any) => x.sourceType === "hotel_invoice" && x.sourceId === ids.cnExt));
    const cn = sum(drafts.find((x: any) => x.sourceType === "hotel_credit_note" && x.sourceRef === ids.cnExtNote as any));
    const revenue = (inv.S4000 ?? 0) + (inv.S4100 ?? 0) + (inv.S4950 ?? 0);
    expect(Math.round((revenue + cn.S4900) * 100)).toBe(0);
    expect(Math.round((inv.S2200 + cn.S2200) * 100)).toBe(0);
    expect(Math.round((inv.S1300 + cn.S1300) * 100)).toBe(0);
  });
});

// Build 2 Part C (B3): migration 054's view ird_master_bill, IRD Schedule 5's 20 attributes, on the fixtures above
describe("the master bill (Schedule 5)", () => {
  const COLS = ["Fiscal Year", "Bill_no", "Customer_name", "Customer_Pan", "Bill_Date", "Amount", "Discount", "Taxable_Amount", "Tax_Amount", "Total_Amount", "Sync with IRD",
    "IS_Bill_Printed", "Is_bill_Active", "Printed_Time", "Entered_By", "Printed_by", "Is_realtime", "Payment_Method", "VAT_Refund_Amount", "Transaction Id"];
  const row = async (billNo: string) => (await ctx.client.query(`SELECT * FROM ird_master_bill WHERE "Bill_no" = $1`, [billNo]) as any).rows[0];
  it("has the 20 attributes in Schedule 5's order, then Document and Against invoice", async () => {
    const r = await ctx.client.query(`SELECT * FROM ird_master_bill LIMIT 0`) as any;
    expect(r.fields.map((f: any) => f.name)).toEqual([...COLS, "Document", "Against invoice"]);
  });
  it("a discounted invoice credited in full: amount before discount, the discount, taxable, VAT; not active", async () => {
    const i = await row((ids as any).cnExtNo);
    expect(i).toMatchObject({ "Fiscal Year": "2083/84", Document: "Tax invoice", "Is_bill_Active": false, "Sync with IRD": "Not sent", "Is_realtime": false, "Entered_By": "rec", "Payment_Method": "Credit" });
    expect([i.Amount, i.Discount, i.Taxable_Amount, i.Tax_Amount, i.Total_Amount, i.VAT_Refund_Amount].map(Number)).toEqual([3000, 300, 2700, 351, 3051, 0]);
    const n = await row((ids as any).cnExtNote);
    expect(n).toMatchObject({ Document: "Credit note", "Against invoice": (ids as any).cnExtNo, "Is_bill_Active": true, "Entered_By": "acct" });
    expect([n.Amount, n.Discount, n.Taxable_Amount, n.Tax_Amount, n.Total_Amount].map(Number)).toEqual([3000, 300, 2700, 351, 3051]);
  });
  it("a part-credited invoice stays active; a printed one has its first print's user and time; a paid one its modes", async () => {
    const inv = await ok("acct", "GET", `/hotel/invoices/${ids.ext105}`);
    await ok("acct", "POST", `/hotel/invoices/${ids.ext105}/credit-notes`, { reason: "Part", lines: [{ lineId: inv.lines.find((l: any) => l.kind === "charge").id, amount: 1000 }] });
    expect((await row(inv.invoiceNo))["Is_bill_Active"]).toBe(true);
    const [sh] = (await ctx.client.query(`SELECT invoice_no FROM hotel_invoices WHERE id = $1`, [ids.shuttleInv]) as any).rows;
    expect((await row(sh.invoice_no))["Is_bill_Active"]).toBe(false); // its one line credited in full
    const [ox] = (await ctx.client.query(`SELECT invoice_no FROM hotel_invoices WHERE id = $1`, [ids.otaExtrasInv]) as any).rows;
    const o = await row(ox.invoice_no);
    expect(o).toMatchObject({ "IS_Bill_Printed": true, "Printed_by": "rec" });
    expect(o.Printed_Time).not.toBeNull();
    expect(o.Payment_Method).not.toBe("Credit");
  });
  it("Build 3 A2: the invoice print's Method of payment is the view's Payment_Method, for every booking invoice", async () => {
    const { invoicePay } = await import("../routes/hotelFolio");
    const { invoiceView } = await import("../lib/hotelFolio");
    const { paymentMethod } = await import("../lib/hotelDocs");
    const all = await q(`SELECT i.id, m."Payment_Method" AS pm, i.reservation_id FROM hotel_invoices i JOIN ird_master_bill m ON m."Bill_no" = i.invoice_no`);
    expect(all.length).toBeGreaterThan(5);
    for (const r of all) {
      const v = await invoiceView(ctx.db, r.id);
      expect(paymentMethod(await invoicePay(ctx.db, v), r.reservation_id == null), `invoice ${r.id}`).toBe(r.pm);
      if (r.reservation_id != null && r.pm !== "Credit") expect(r.pm).toMatch(/ \(paid on the booking\)$/);
    }
    const notes = await q(`SELECT m."Payment_Method" AS n, (SELECT "Payment_Method" FROM ird_master_bill x WHERE x."Bill_no" = m."Against invoice") AS i FROM ird_master_bill m WHERE m."Document" = 'Credit note'`);
    for (const r of notes) expect(r.n).toBe(r.i);
  });
  it("Build 3 A3: master bill and sales book in date and number order, each credit note directly after its invoice", async () => {
    const { billOrder } = await import("../lib/reports/hotelRegisters");
    const k = (r: any) => ({ day: r.d, no: r.n, against: r.a ?? null });
    expect(billOrder([{ d: "2026-12-16", n: "SD-CN-2", a: "SD-TI-1" }, { d: "2026-12-17", n: "SD-TI-3" }, { d: "2026-12-15", n: "SD-TI-1" }, { d: "2026-12-15", n: "SD-TI-2" },
      { d: "2026-12-15", n: "SD-CN-1", a: "SD-TI-1" }, { d: "2026-12-14", n: "SD-CN-3", a: "SD-TI-0" }], k).map((r: any) => r.n))
      .toEqual(["SD-CN-3", "SD-TI-1", "SD-CN-1", "SD-CN-2", "SD-TI-2", "SD-TI-3"]);
    const check = (ls: { no: string; against: string | null }[]) => {
      const pos = new Map(ls.map((l, i) => [l.no, i]));
      for (const [i, l] of ls.entries()) if (l.against && pos.has(l.against)) {
        const prev = ls[i - 1];
        expect(prev.no === l.against || prev.against === l.against, `${l.no} after ${l.against}`).toBe(true);
      }
      expect(ls.some(l => l.against && pos.has(l.against))).toBe(true);
    };
    const m = await ok("acct", "GET", "/reports/hotel-master-bill?from=2026-12-01&to=2026-12-31");
    check(m.lines.map((l: any) => ({ no: l.Bill_no, against: l.againstInvoice })));
    expect(m.lines[0].document).not.toBe("Credit note");
    const sr = await ok("acct", "GET", "/reports/hotel-sales-register?from=2026-12-01&to=2026-12-31");
    check(sr.lines.map((l: any) => ({ no: l.billNo, against: /credit note/.test(l.status) ? l.ref : null })));
    expect(sr.lines[0].status).not.toMatch(/credit note/);
  });
  it("the Excel export keeps the 20 column names exactly", async () => {
    const r = await fetch(`${base}/reports/export/hotel-master-bill?from=2026-12-01&to=2026-12-31&format=xlsx`, { headers: { Authorization: `Bearer ${tokens.acct}` } });
    expect(r.status).toBe(200);
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(Buffer.from(await r.arrayBuffer()) as any);
    const ws = wb.worksheets[0];
    let head: string[] = [];
    ws.eachRow(rw => { const v = (rw.values as any[]).slice(1).map(x => String(x ?? "")); if (v[0] === "Fiscal Year") head = v; });
    expect(head).toEqual([...COLS, "Document", "Against invoice"]);
  });
  it("the PDF prints, and the corrected-and-cancelled report lists the credit notes with who and why", async () => {
    const p = await fetch(`${base}/reports/export/hotel-master-bill?from=2026-12-01&to=2026-12-31&format=pdf`, { headers: { Authorization: `Bearer ${tokens.acct}` } });
    expect(p.status).toBe(200);
    const c = await ok("acct", "GET", "/reports/hotel-corrections?from=2026-12-01&to=2026-12-31");
    const note = c.lines.find((l: any) => l.document === (ids as any).cnExtNote);
    expect(note).toMatchObject({ action: "credit note issued", user: "acct" });
    expect(note.detail).toMatch(/Test/);
    expect(c.lines.every((l: any) => ["credit note issued", "payment voided", "guest renamed", "booking channel changed"].includes(l.action))).toBe(true);
    const x = await fetch(`${base}/reports/export/hotel-corrections?from=2026-12-01&to=2026-12-31&format=xlsx`, { headers: { Authorization: `Bearer ${tokens.acct}` } });
    expect(x.status).toBe(200);
  });
  it("reception cannot open the master bill (Sulimha registers area)", async () => {
    expect((await api("rec", "GET", "/reports/hotel-master-bill?from=2026-12-01&to=2026-12-31")).status).toBe(403);
  });
});

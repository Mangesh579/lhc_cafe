// Step 10 H2a (docs/specs/step10-hotel.md v3): Sulimha's folio, deposits and payments, invoices (SD- / SD-TI-), credit notes
// by line (SD-CN-), receipts (SD-RC-), the reprint log, check-out refused while the folio is not invoiced and paid, the guest's
// ID at check-in, the roles and the no-edit triggers. PGlite + migrations 019, 032, 033, 034 + the real routes.
// Today is 2026-12-05 (Nepal), fiscal year 2083/84.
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

import { usersTable, cafeTablesTable, fxRatesTable, hotelChannelsTable, loyaltyCustomersTable, ordersTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";
import { vatSplit, isForeign } from "../lib/hotelFolio";

const mig = (f: string) => readFileSync(fileURLToPath(new URL(`../../../../db/migrations/${f}`, import.meta.url)), "utf8");
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
const ids: Record<string, number> = {};
const room: Record<string, number> = {};
const USERS = [["admin", "admin"], ["sup", "supervisor"], ["rec", "reception"], ["acct", "accountant"], ["staff", "staff"]];

async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  const type = r.headers.get("content-type") ?? "";
  return { status: r.status, type, body: type.includes("json") ? await r.json() : Buffer.from(await r.arrayBuffer()) as any };
}
async function sign() {
  const { signToken } = await import("../lib/auth");
  for (const [username, role] of USERS) tokens[username] = signToken({ id: ids[username], username, role, tokenVersion: 0 });
}
const book = async (name: string, arrival: string, departure: string, extra: Record<string, unknown> = {}) => {
  const r = await api("admin", "POST", "/hotel/reservations", { tableId: room[name], guestName: `Guest ${name}`, arrival, departure, adults: 1, ...extra });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.id as number;
};
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
const folio = async (id: number, who = "rec") => (await api(who, "GET", `/hotel/reservations/${id}/folio`)).body;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-05T03:00:00Z"));
  ctx = await freshDb();
  await ctx.client.exec(mig("019_hotel_guests.sql"));
  for (const [i, n] of ["103", "104", "105", "106", "201", "202", "203", "301", "302", "303", "401", "402"].entries())
    [{ id: room[n] }] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 100 + i, name: n, token: `t${n}`, isRoom: true }).returning();
  for (const f of ["032_hotel_reservations.sql", "033_ird_pack.sql", "034_hotel_folio.sql"]) await ctx.client.exec(mig(f));
  holder.db = ctx.db;
  for (const [username, role] of USERS) [{ id: ids[username] }] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
  await sign();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("pure rules", () => {
  it("VAT inside the final rate is amount x 13/113, to the paisa; a rate without VAT gets 13% on top; none before the VAT date", () => {
    expect(vatSplit(1130, true, true)).toEqual({ amount: 1130, net: 1000, vat: 130 });
    expect(vatSplit(4500, true, true)).toEqual({ amount: 4500, net: 3982.3, vat: 517.7 });   // 517.699...
    expect(vatSplit(2999, true, true)).toEqual({ amount: 2999, net: 2653.98, vat: 345.02 }); // 345.0177...
    expect(vatSplit(1000, false, true)).toEqual({ amount: 1130, net: 1000, vat: 130 });
    expect(vatSplit(-1130, true, true)).toEqual({ amount: -1130, net: -1000, vat: -130 });
    expect(vatSplit(4500, true, false)).toEqual({ amount: 4500, net: 4500, vat: 0 });
    expect(vatSplit(1000, false, false)).toEqual({ amount: 1000, net: 1000, vat: 0 });
  });
  it("a foreigner is anyone whose nationality is given and is not Nepal", () => {
    expect(isForeign(null)).toBe(false);
    expect(isForeign(" Nepal ")).toBe(false);
    expect(isForeign("nepali")).toBe(false);
    expect(isForeign("India")).toBe(true);
  });
});

describe("migration 034", () => {
  it("sets Sulimha's PAN, leaves VAT off, and runs twice without change", async () => {
    await ctx.client.exec(mig("034_hotel_folio.sql"));
    expect((await q("SELECT sulimha_pan, sulimha_vat_enabled FROM hotel_settings WHERE id = 1"))[0]).toEqual({ sulimha_pan: "108826304", sulimha_vat_enabled: false });
    expect((await q("SELECT count(*)::int AS n FROM pg_trigger WHERE tgname LIKE 'hotel_%no_change' OR tgname = 'hotel_payments_void_only'"))[0].n).toBe(9);
  });
});

describe("invoices: numbering, VAT and the frozen USD rate", () => {
  let a = 0, b = 0;
  it("a night without a rate cannot be invoiced, and the refusal takes no number", async () => {
    const id = await book("103", "2026-12-05", "2026-12-07");
    const r = await api("rec", "POST", `/hotel/reservations/${id}/invoice`, {});
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/rate/i);
    expect(await q("SELECT * FROM voucher_sequences WHERE voucher_type LIKE 'SD%'")).toEqual([]);
    expect((await api("rec", "POST", `/hotel/reservations/${id}/rate`, { rate: 3000 })).status).toBe(200);
    ids.res103 = id;
  });

  it("two invoices at the same moment get SD-2083/84-00001 and -00002; LHC's series is untouched", async () => {
    a = await book("104", "2026-12-05", "2026-12-07", { rate: 4500 });
    b = await book("105", "2026-12-05", "2026-12-06", { rate: 2999 });
    const [x, y] = await Promise.all([api("rec", "POST", `/hotel/reservations/${a}/invoice`, {}), api("rec", "POST", `/hotel/reservations/${b}/invoice`, {})]);
    expect([x.status, y.status], JSON.stringify([x.body, y.body])).toEqual([200, 200]);
    expect([x.body.invoiceNo, y.body.invoiceNo].sort()).toEqual(["SD-2083/84-00001", "SD-2083/84-00002"]);
    // before Sulimha's VAT date: a plain invoice, nothing taken out of the rate
    expect(x.body).toMatchObject({ kind: "invoice", total: 9000, net: 9000, vat: 0, sellerPan: "108826304", buyerName: "Guest 104" });
    expect(await q("SELECT * FROM invoice_sequences")).toEqual([]);
    // the same nights are never invoiced twice
    const again = await api("rec", "POST", `/hotel/reservations/${a}/invoice`, {});
    expect(again.status).toBe(400);
    expect(again.body.error).toMatch(/nothing/i);
  });

  it("only the admin switches Sulimha's VAT on, from today or later, typing SWITCH ON VAT", async () => {
    expect((await api("acct", "PATCH", "/hotel/settings", { sulimhaVatEnabled: true, sulimhaVatStartDate: "2026-12-06", confirm: "SWITCH ON VAT" })).status).toBe(403);
    expect((await api("admin", "PATCH", "/hotel/settings", { sulimhaVatEnabled: true, sulimhaVatStartDate: "2026-12-04", confirm: "SWITCH ON VAT" })).status).toBe(400);
    expect((await api("admin", "PATCH", "/hotel/settings", { sulimhaVatEnabled: true, sulimhaVatStartDate: "2026-12-06" })).status).toBe(400);
    const ok = await api("admin", "PATCH", "/hotel/settings", { sulimhaVatEnabled: true, sulimhaVatStartDate: "2026-12-06", confirm: "SWITCH ON VAT" });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({ sulimhaVatEnabled: true, sulimhaVatStartDate: "2026-12-06" });
    // still before the VAT date today: the next invoice is plain
    const r = await api("rec", "POST", `/hotel/reservations/${ids.res103}/invoice`, {});
    expect(r.body).toMatchObject({ invoiceNo: "SD-2083/84-00003", kind: "invoice", total: 6000, vat: 0 });
  });

  it("from the VAT date: SD-TI-2083/84-00001, VAT taken out of the rate (x 13/113), 13% on top of a rate without VAT", async () => {
    vi.setSystemTime(new Date("2026-12-06T03:00:00Z"));
    await sign();
    const id = await book("106", "2026-12-06", "2026-12-08", { rate: 4500 });
    const charge = await api("rec", "POST", `/hotel/reservations/${id}/folio-lines`, { description: "Airport pickup", unitAmount: 1000, quantity: 1, includesVat: false });
    expect(charge.status, JSON.stringify(charge.body)).toBe(201);
    const r = await api("rec", "POST", `/hotel/reservations/${id}/invoice`, {});
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    // owner, 2026-12-11: the room invoice holds the nights only; the charge goes on its own extras invoice, VAT added on top
    expect(r.body).toMatchObject({ invoiceNo: "SD-TI-2083/84-00001", kind: "tax_invoice", total: 9000, vat: 1035.4, net: 7964.6 });
    expect(r.body.lines.map((l: any) => [l.kind, l.amount, l.net, l.vat])).toEqual([["night", 4500, 3982.3, 517.7], ["night", 4500, 3982.3, 517.7]]);
    const x = await api("rec", "POST", `/hotel/reservations/${id}/invoice`, { extras: true, addVat: true });
    expect(x.body).toMatchObject({ invoiceNo: "SD-TI-2083/84-00002", kind: "tax_invoice", total: 1130, vat: 130, net: 1000, channelName: null });
    expect(x.body.lines.map((l: any) => [l.kind, l.amount, l.net, l.vat])).toEqual([["charge", 1130, 1000, 130]]);
    ids.ti = r.body.id; ids.res106 = id;
    // the plain series keeps its own count
    const p = await q("SELECT voucher_type, last_number FROM voucher_sequences WHERE voucher_type LIKE 'SD%' ORDER BY 1");
    expect(p).toEqual([{ voucher_type: "SD", last_number: 3 }, { voucher_type: "SDTI", last_number: 2 }]);
  });

  it("a USD stay: NPR at NRB's selling rate of the invoice date (carried from the day before when that day has none), frozen", async () => {
    await ctx.db.insert(fxRatesTable).values({ currency: "USD", day: "2026-12-05", sell: "135.5", buy: "134.9", source: "nrb" });
    const id = await book("201", "2026-12-06", "2026-12-08", { rate: 50, currency: "USD" });
    const r = await api("rec", "POST", `/hotel/reservations/${id}/invoice`, {});
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ total: 13550, usdRate: 135.5, usdRateDay: "2026-12-05", usdCarriedFrom: "2026-12-05", usdTotal: 100 });
    expect(r.body.lines[0]).toMatchObject({ currency: "USD", foreignAmount: 50, amount: 6775 });
    // a rate stored later for the invoice date does not change the invoice
    await ctx.db.insert(fxRatesTable).values({ currency: "USD", day: "2026-12-06", sell: "140", buy: "139", source: "manual", reason: "test" });
    expect((await api("rec", "GET", `/hotel/invoices/${r.body.id}`)).body).toMatchObject({ total: 13550, usdRate: 135.5 });
  });

  it("a USD stay with no rate stored at all is refused (the network is off in tests)", async () => {
    await ctx.client.exec("DELETE FROM fx_rates");
    const id = await book("202", "2026-12-06", "2026-12-07", { rate: 60, currency: "USD" });
    const r = await api("rec", "POST", `/hotel/reservations/${id}/invoice`, {});
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/USD rate/);
    await ctx.db.insert(fxRatesTable).values({ currency: "USD", day: "2026-12-06", sell: "140", source: "manual", reason: "test" });
  });
});

describe("an invoice is never edited", () => {
  it("the database refuses changing or deleting invoices, lines, credit notes, folio lines and the print log", async () => {
    for (const s of ["UPDATE hotel_invoices SET total = 1", "DELETE FROM hotel_invoices", "UPDATE hotel_invoice_lines SET amount = 1", "DELETE FROM hotel_folio_lines"])
      await expect(ctx.client.exec(s)).rejects.toThrow(/insert-only/);
  });
  it("a payment only ever changes by being voided", async () => {
    const p = await api("rec", "POST", `/hotel/reservations/${ids.res106}/payments`, { kind: "payment", mode: "cash", amount: 100 });
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    await expect(ctx.client.exec(`UPDATE hotel_payments SET amount = 1 WHERE id = ${p.body.id}`)).rejects.toThrow(/only be voided/);
    await expect(ctx.client.exec(`DELETE FROM hotel_payments WHERE id = ${p.body.id}`)).rejects.toThrow(/never deleted/);
    expect((await api("sup", "POST", `/hotel/payments/${p.body.id}/void`, { reason: "typed twice" })).status).toBe(403);
    expect((await api("admin", "POST", `/hotel/payments/${p.body.id}/void`, {})).status).toBe(400);
    const v = await api("admin", "POST", `/hotel/payments/${p.body.id}/void`, { reason: "typed twice" });
    expect(v.status, JSON.stringify(v.body)).toBe(200);
    // F5: the void is also in the insert-only audit_log (the booking event stays)
    const a = await q(`SELECT username, action, detail FROM audit_log WHERE action = 'hotel_payment_voided'`);
    expect(a).toHaveLength(1); expect(a[0]).toMatchObject({ username: "admin" }); expect(a[0].detail).toMatch(/typed twice$/);
    await expect(ctx.client.exec(`UPDATE hotel_payments SET status = 'active' WHERE id = ${p.body.id}`)).rejects.toThrow(/only be voided/);
  });
});

describe("credit notes by line", () => {
  it("only the admin or the accountant; a part credit of one night; never more than is left", async () => {
    await ctx.client.exec("UPDATE hotel_settings SET sulimha_go_live_date = '2026-12-05'"); // a test invoice takes no credit note
    const inv = (await api("acct", "GET", `/hotel/invoices/${ids.ti}`)).body;
    const night = inv.lines[0];
    expect((await api("rec", "POST", `/hotel/invoices/${ids.ti}/credit-notes`, { reason: "x", lines: [{ lineId: night.id, amount: 1130 }] })).status).toBe(403);
    expect((await api("sup", "POST", `/hotel/invoices/${ids.ti}/credit-notes`, { reason: "x", lines: [{ lineId: night.id, amount: 1130 }] })).status).toBe(403);
    expect((await api("acct", "POST", `/hotel/invoices/${ids.ti}/credit-notes`, { lines: [{ lineId: night.id, amount: 1130 }] })).status).toBe(400);
    const cn = await api("acct", "POST", `/hotel/invoices/${ids.ti}/credit-notes`, { reason: "Goodwill discount on the first night", lines: [{ lineId: night.id, amount: 1130 }] });
    expect(cn.status, JSON.stringify(cn.body)).toBe(201);
    expect(cn.body).toMatchObject({ noteNo: "SD-CN-2083/84-00001", kind: "part", total: 1130, net: 1000, vat: 130 });
    const over = await api("acct", "POST", `/hotel/invoices/${ids.ti}/credit-notes`, { reason: "too much", lines: [{ lineId: night.id, amount: 3370.01 }] });
    expect(over.status).toBe(400);
    // the rest of the night, exactly: its VAT is what the line had left
    const rest = await api("acct", "POST", `/hotel/invoices/${ids.ti}/credit-notes`, { reason: "Night not used", lines: [{ lineId: night.id, amount: 3370 }] });
    expect(rest.body).toMatchObject({ noteNo: "SD-CN-2083/84-00002", total: 3370, vat: 387.7, net: 2982.3 });
    const after = (await api("acct", "GET", `/hotel/invoices/${ids.ti}`)).body;
    expect(after).toMatchObject({ credited: 4500, open: 4500 }); // the room invoice: 9,000 (the pickup is on its own invoice)
  });
});

describe("reprints", () => {
  it("the first print is the original (anyone at the desk); a reprint is the admin's, with a reason, numbered 1, 2, ... even at the same moment", async () => {
    const first = await api("rec", "POST", `/hotel/invoices/${ids.ti}/print`, {});
    expect(first.status).toBe(200);
    expect(first.type).toMatch(/pdf/);
    expect(first.body.subarray(0, 5).toString()).toBe("%PDF-");
    expect((await api("rec", "POST", `/hotel/invoices/${ids.ti}/print`, { reason: "guest lost it" })).status).toBe(403);
    expect((await api("sup", "POST", `/hotel/invoices/${ids.ti}/print`, { reason: "guest lost it" })).status).toBe(403);
    expect((await api("admin", "POST", `/hotel/invoices/${ids.ti}/print`, {})).status).toBe(400);
    const [x, y] = await Promise.all([api("admin", "POST", `/hotel/invoices/${ids.ti}/print`, { reason: "guest lost it" }), api("admin", "POST", `/hotel/invoices/${ids.ti}/print`, { reason: "for the agent" })]);
    expect([x.status, y.status]).toEqual([200, 200]);
    expect((await q(`SELECT copy_no FROM hotel_print_log WHERE doc_type = 'invoice' AND doc_id = ${ids.ti} ORDER BY copy_no`)).map(r => r.copy_no)).toEqual([0, 1, 2]);
    await expect(ctx.client.exec("DELETE FROM hotel_print_log")).rejects.toThrow(/insert-only/);
  });
  it("credit notes, receipts and the statement print as A4 PDFs", async () => {
    const cn = (await q("SELECT id FROM hotel_credit_notes ORDER BY id LIMIT 1"))[0].id;
    expect((await api("acct", "POST", `/hotel/credit-notes/${cn}/print`, {})).type).toMatch(/pdf/);
    const st = await api("rec", "POST", `/hotel/reservations/${ids.res106}/statement`, {});
    expect(st.type).toMatch(/pdf/);
    expect((await q(`SELECT count(*)::int AS n FROM hotel_print_log WHERE doc_type = 'statement'`))[0].n).toBe(1);
  });
});

describe("deposits, payments and the platform's share", () => {
  it("a deposit gets SD-RC-2083/84-00001; a cancelled booking's deposit is kept or refunded by the admin or a supervisor, with a reason", async () => {
    const id = await book("203", "2026-12-10", "2026-12-12", { rate: 3000 });
    const d = await api("rec", "POST", `/hotel/reservations/${id}/payments`, { kind: "deposit", mode: "bank_transfer", bank: "hbl", amount: 3000, reference: "TXN 1" });
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    expect(d.body.receiptNo).toBe("SD-RC-2083/84-00002"); // 00001 went to the cash payment voided above
    expect((await api("rec", "POST", `/hotel/reservations/${id}/payments`, { kind: "deposit", mode: "bank_transfer", amount: 100 })).status).toBe(400); // which bank?
    expect((await api("rec", "POST", `/hotel/reservations/${id}/cancel`, { reason: "Guest changed plans" })).status).toBe(200);
    expect((await folio(id)).held).toBe(3000);
    expect((await api("rec", "POST", `/hotel/reservations/${id}/forfeit`, { amount: 1000, reason: "late cancel" })).status).toBe(403);
    expect((await api("sup", "POST", `/hotel/reservations/${id}/forfeit`, { amount: 1000 })).status).toBe(400);
    expect((await api("sup", "POST", `/hotel/reservations/${id}/forfeit`, { amount: 1000, reason: "Cancelled 1 day before arrival" })).status).toBe(201);
    expect((await api("rec", "POST", `/hotel/reservations/${id}/refund`, { amount: 2000, mode: "cash", reason: "rest of deposit" })).status).toBe(403);
    expect((await api("sup", "POST", `/hotel/reservations/${id}/refund`, { amount: 2000.01, mode: "cash", reason: "rest" })).status).toBe(400);
    expect((await api("sup", "POST", `/hotel/reservations/${id}/refund`, { amount: 2000, mode: "cash", reason: "Rest of the deposit" })).status).toBe(201);
    expect((await folio(id)).held).toBe(0);
  });

  it("an OTA-collected booking: the invoice names the guest; the platform's share is an OTA collect payment with no receipt number", async () => {
    const [ota] = await ctx.db.insert(hotelChannelsTable).values({ code: "bcom_test", name: "Booking.com (test)", kind: "ota", collectModel: "ota_collects" }).returning();
    const id = await book("301", "2026-12-06", "2026-12-07", { rate: 5000, channelId: ota.id, bookingRef: "BC-778" });
    const inv = await api("rec", "POST", `/hotel/reservations/${id}/invoice`, {});
    expect(inv.body).toMatchObject({ buyerName: "Guest 301", channelName: "Booking.com (test)", bookingRef: "BC-778", total: 5000 });
    expect((await api("rec", "POST", `/hotel/reservations/${id}/payments`, { kind: "payment", mode: "agency_credit", amount: 5000 })).status).toBe(400); // an OTA, not an agency
    // owner, 2026-12-08: the invoice records the OTA's share itself; typing it again would be more than is owed
    expect((await api("rec", "POST", `/hotel/reservations/${id}/payments`, { kind: "payment", mode: "ota_collect", amount: 5000 })).status).toBe(400);
    expect((await folio(id)).payments.filter((p: any) => p.status === "active")).toMatchObject([{ kind: "payment", mode: "ota_collect", receiptNo: null, channelId: ota.id, payerName: "Booking.com (test)", amount: 5000 }]);
    expect(await folio(id)).toMatchObject({ due: 0, platformOwes: 5000 });
  });
});

describe("check-out", () => {
  let id = 0, stayId = 0;
  it("is refused while the folio is not invoiced, then while the guest owes; it goes through once paid", async () => {
    id = await book("302", "2026-12-06", "2026-12-08", { rate: 2000, nationality: "Nepal" });
    const ci = await api("rec", "POST", `/hotel/reservations/${id}/check-in`, { idType: "citizenship", idNo: "CZ-1" });
    expect(ci.status, JSON.stringify(ci.body)).toBe(200);
    stayId = ci.body.stayId;
    vi.setSystemTime(new Date("2026-12-08T03:00:00Z"));
    await sign();
    const c1 = await api("rec", "POST", `/stays/${stayId}/close`, {});
    expect(c1.status).toBe(400);
    expect(c1.body.error).toMatch(/invoice/i);
    expect((await api("rec", "POST", `/hotel/reservations/${id}/payments`, { kind: "payment", mode: "nabil_qr", amount: 1000 })).status).toBe(201);
    const inv = await api("rec", "POST", `/hotel/reservations/${id}/invoice`, {});
    expect(inv.body.total).toBe(4000);
    const c2 = await api("rec", "POST", `/stays/${stayId}/close`, {});
    expect(c2.status).toBe(400);
    expect(c2.body.error).toMatch(/owes Rs\. 3,?000/);
    expect((await api("rec", "POST", `/hotel/reservations/${id}/payments`, { kind: "payment", mode: "cash", amount: 3000.5 })).status).toBe(400); // more than due
    expect((await api("rec", "POST", `/hotel/reservations/${id}/payments`, { kind: "payment", mode: "nabil_pos", amount: 3000 })).status).toBe(201);
    const c3 = await api("rec", "POST", `/stays/${stayId}/close`, {});
    expect(c3.status, JSON.stringify(c3.body)).toBe(200);
    expect((await q(`SELECT status FROM hotel_reservations WHERE id = ${id}`))[0].status).toBe("checked_out");
  });
  it("no one closes with an unpaid balance, the admin included (owner, 2026-12-08); never without the invoice", async () => {
    const r = await book("303", "2026-12-08", "2026-12-09", { rate: 2500 });
    const ci = await api("admin", "POST", `/hotel/reservations/${r}/check-in`, { idType: "citizenship", idNo: "CZ-1" });
    expect(ci.status, JSON.stringify(ci.body)).toBe(200);
    vi.setSystemTime(new Date("2026-12-09T03:00:00Z")); // the morning after: one night slept
    await sign();
    expect((await api("admin", "POST", `/stays/${ci.body.stayId}/close`, { reason: "guest left" })).body.error).toMatch(/invoice/i);
    await api("rec", "POST", `/hotel/reservations/${r}/invoice`, {});
    expect((await api("sup", "POST", `/stays/${ci.body.stayId}/close`, { reason: "guest left" })).status).toBe(400);
    const no = await api("admin", "POST", `/stays/${ci.body.stayId}/close`, { reason: "Guest left early in the morning without paying", payerKind: "guest", payerName: "Guest 303", dueDay: "2026-12-16" });
    expect(no.status).toBe(400);
    expect(no.body.error).toMatch(/owes Rs\. 2,500\.00 on the invoice\. Take the payment, or record who owes it/);
    expect((await api("rec", "POST", `/hotel/reservations/${r}/payments`, { kind: "payment", mode: "cash", amount: 2500 })).status).toBe(201);
    const ok = await api("rec", "POST", `/stays/${ci.body.stayId}/close`, {});
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    vi.setSystemTime(new Date("2026-12-08T03:00:00Z"));
    await sign();
  });
  it("a stay with nothing on its folio (no rates, no charges, no money) checks out as before", async () => {
    const r = await book("401", "2026-12-08", "2026-12-09");
    const ci = await api("rec", "POST", `/hotel/reservations/${r}/check-in`, { idType: "citizenship", idNo: "CZ-1" });
    expect((await api("rec", "POST", `/stays/${ci.body.stayId}/close`, {})).status).toBe(200);
  });
  it("an invoiced night cannot be released by shortening, cancelling or checking out early: credit it first", async () => {
    const r = await book("402", "2026-12-08", "2026-12-11", { rate: 1500 });
    await api("rec", "POST", `/hotel/reservations/${r}/invoice`, {});
    const d = await api("rec", "POST", `/hotel/reservations/${r}/dates`, { arrival: "2026-12-08", departure: "2026-12-09" });
    expect(d.status).toBe(409);
    expect(d.body.error).toMatch(/credit note/i);
    expect((await api("rec", "POST", `/hotel/reservations/${r}/cancel`, { reason: "x" })).status).toBe(409);
  });
});

describe("the guest's ID at check-in", () => {
  it("every main guest needs an ID type and number, Nepali or foreign (owner, 2026-12-07)", async () => {
    const id = await book("104", "2026-12-08", "2026-12-09", { nationality: "Nepal" });
    await ctx.client.exec(`UPDATE hotel_rooms SET status = 'ready' WHERE table_id = ${room["104"]}`);
    const r = await api("rec", "POST", `/hotel/reservations/${id}/check-in`, {});
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ needsId: true });
    expect(r.body.error).toMatch(/main guest's ID is needed to check in/);
    expect((await api("rec", "PATCH", `/hotel/reservations/${id}`, { idType: "citizenship", idNo: "IN-55" })).status).toBe(200);
    expect((await api("rec", "POST", `/hotel/reservations/${id}/check-in`, {})).status).toBe(200);
    await ctx.client.exec(`UPDATE hotel_rooms SET status = 'ready' WHERE table_id = ${room["105"]}`);
    const w2 = await api("rec", "POST", "/stays", { tableId: room["105"], guestName: "Walk-in Visitor", adults: 1, children: 0, breakfastIncluded: true, checkIn: "2026-12-08", checkOut: "2026-12-09", nationality: "Germany" });
    expect(w2.status).toBe(400);
    expect(w2.body.error).toMatch(/ID/);
    const w3 = await api("rec", "POST", "/stays", { tableId: room["105"], guestName: "Walk-in Visitor", adults: 1, children: 0, breakfastIncluded: true, checkIn: "2026-12-08", checkOut: "2026-12-09", nationality: "Germany", idType: "passport", idNo: "C01X00T47" });
    expect(w3.status, JSON.stringify(w3.body)).toBe(201);
  });
});

describe("café extras are shown on the folio, never in its balance", () => {
  it("an extras bill charged to the stay appears as display only", async () => {
    const id = await book("106", "2026-12-08", "2026-12-09", { rate: 1000 });
    await ctx.client.exec(`UPDATE hotel_rooms SET status = 'ready' WHERE table_id = ${room["106"]}`);
    const ci = await api("rec", "POST", `/hotel/reservations/${id}/check-in`, { idType: "citizenship", idNo: "CZ-1" });
    expect(ci.status, JSON.stringify(ci.body)).toBe(200);
    const [g] = await ctx.db.select().from(loyaltyCustomersTable).where((await import("drizzle-orm")).eq(loyaltyCustomersTable.name, "Guest 106"));
    await ctx.db.insert(ordersTable).values({ tableId: room["106"], totalAmount: "450", orderStatus: "completed", paymentStatus: "paid", paymentMethod: "credit", invoiceNumber: "2083/84-00077", roomStayId: ci.body.stayId, stayCharge: "extra", loyaltyCustomerId: g.id } as any);
    const f = await folio(id);
    expect(f.cafeExtras).toEqual([expect.objectContaining({ invoiceNumber: "2083/84-00077", total: 450 })]);
    expect(f.pending).toBe(1000);
  });
});

describe("roles", () => {
  it("staff see nothing; reception cannot discount, reverse, keep a deposit, credit, reprint, void, switch VAT or edit the charge list", async () => {
    expect((await api("staff", "GET", `/hotel/reservations/${ids.res106}/folio`)).status).toBe(403);
    expect((await api("staff", "POST", `/hotel/reservations/${ids.res106}/payments`, { kind: "payment", mode: "cash", amount: 1 })).status).toBe(403);
    expect((await api("rec", "POST", `/hotel/reservations/${ids.res106}/folio-lines`, { kind: "discount", description: "x", unitAmount: 100 })).status).toBe(403);
    expect((await api("sup", "POST", "/hotel/charge-items", { name: "Laundry", amount: 300 })).status).toBe(403);
    const item = await api("admin", "POST", "/hotel/charge-items", { name: "Laundry", amount: 300 });
    expect(item.status, JSON.stringify(item.body)).toBe(201);
    const line = await api("rec", "POST", `/hotel/reservations/${ids.res103}/folio-lines`, { chargeItemId: item.body.id, quantity: 2 });
    expect(line.body).toMatchObject({ amount: 600, description: "Laundry" });
    expect((await api("rec", "POST", `/hotel/folio-lines/${line.body.id}/reverse`, { reason: "wrong room" })).status).toBe(403);
    expect((await api("sup", "POST", `/hotel/folio-lines/${line.body.id}/reverse`, {})).status).toBe(400);
    expect((await api("sup", "POST", `/hotel/folio-lines/${line.body.id}/reverse`, { reason: "wrong room" })).status).toBe(201);
    expect((await api("sup", "POST", `/hotel/folio-lines/${line.body.id}/reverse`, { reason: "again" })).status).toBe(400);
    expect((await api("acct", "PATCH", "/hotel/settings", { sulimhaVatEnabled: false })).status).toBe(403);
  });
});

describe("the hotel sales register", () => {
  it("lists every Sulimha invoice and credit note, separate from LHC's, with an Excel and a PDF", async () => {
    expect((await api("rec", "GET", "/reports/hotel-sales-register?from=2026-12-01&to=2026-12-31")).status).toBe(403);
    const r = await api("acct", "GET", "/reports/hotel-sales-register?from=2026-12-01&to=2026-12-31");
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const ti = r.body.lines.find((l: any) => l.billNo === "SD-TI-2083/84-00001");
    expect(ti).toMatchObject({ total: 9000, taxable: 7964.6, vat: 1035.4, nonTaxable: 0, party: "Guest 106" });
    expect(r.body.lines.find((l: any) => l.billNo === "SD-TI-2083/84-00002")).toMatchObject({ total: 1130, taxable: 1000, vat: 130, party: "Guest 106" }); // its extras invoice
    expect(r.body.lines.find((l: any) => l.billNo === "SD-2083/84-00001")).toMatchObject({ nonTaxable: expect.any(Number), vat: 0 });
    expect(r.body.lines.find((l: any) => l.billNo === "SD-CN-2083/84-00001")).toMatchObject({ total: -1130, vat: -130 });
    expect((await api("acct", "GET", "/reports/sales-register?from=2026-12-01&to=2026-12-31")).body.lines.some((l: any) => String(l.billNo).startsWith("SD-"))).toBe(false);
    const pdf = await api("acct", "GET", "/reports/export/hotel-sales-register?from=2026-12-01&to=2026-12-31&format=pdf");
    expect(pdf.status).toBe(200);
    const xl = await api("acct", "GET", "/reports/export/hotel-payments?from=2026-12-01&to=2026-12-31&format=xlsx");
    expect(xl.status).toBe(200);
  });
});

describe("F2 (owner, 2026-12-15): Sulimha's audit trail lists the hotel's documents", () => {
  it("invoices, credit notes, payments, the void, prints and reprints and booking events; admin and accountant only; PDF and Excel", async () => {
    const r = await api("acct", "GET", "/hotel/books/audit-trail?from=2026-12-01&to=2026-12-31");
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const actions = new Set(r.body.lines.map((l: any) => l.action));
    for (const a of ["tax invoice issued", "credit note issued", "payment voided", "invoice printed"]) expect(actions, a).toContain(a);
    expect([...actions].some((a: any) => /^invoice reprinted: Copy of Original \(1\)$/.test(a))).toBe(true);
    expect([...actions].some((a: any) => a.startsWith("booking: "))).toBe(true);
    expect(r.body.lines.filter((l: any) => l.action === "payment voided")).toHaveLength(1); // not twice (audit_log has it too)
    const mine = await api("acct", "GET", "/hotel/books/audit-trail?from=2026-12-01&to=2026-12-31&user=admin");
    expect(mine.body.lines.length).toBeGreaterThan(0); expect(mine.body.lines.every((l: any) => l.user === "admin")).toBe(true);
    expect((await api("rec", "GET", "/hotel/books/audit-trail?from=2026-12-01&to=2026-12-31")).status).toBe(403);
    // LHC's trail stays without the hotel's documents and the new void line
    const lhc = await api("admin", "GET", "/reports/audit-trail?from=2026-12-01&to=2026-12-31");
    expect(lhc.body.lines.some((l: any) => /payment voided|hotel_payment_voided|tax invoice issued/.test(l.action) && /^SD-/.test(l.document ?? ""))).toBe(false);
    const pdf = await api("acct", "GET", "/reports/export/sulimha-audit-trail?from=2026-12-01&to=2026-12-31&format=pdf");
    expect(pdf.status).toBe(200); expect(pdf.type).toContain("pdf");
    expect((await api("acct", "GET", "/reports/export/sulimha-audit-trail?from=2026-12-01&to=2026-12-31&format=xlsx")).status).toBe(200);
    expect((await api("rec", "GET", "/reports/export/sulimha-audit-trail?from=2026-12-01&to=2026-12-31&format=pdf")).status).toBe(403);
  });
});

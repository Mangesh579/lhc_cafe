// Owner, 2026-12-10: Sulimha's room rates and charges do NOT include VAT: 13% is added at invoice once its VAT is on.
// New rates, charge items and bookings default to "+ VAT"; the admin's one-time "Mark all as + VAT"; the folio and booking
// show the total with VAT; invoices, a USD stay, a credit note, check-out, deposits and Sulimha's S2200.
// PGlite + migrations 019, 032-034, 044-047 + the real routes. Today starts at 2026-12-14 (Nepal).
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

import { usersTable, cafeTablesTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

const mig = (f: string) => readFileSync(fileURLToPath(new URL(`../../../../db/migrations/${f}`, import.meta.url)), "utf8");
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
const ids: Record<string, number> = {};
const room: Record<string, number> = {};
const res: Record<string, number> = {};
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
const book = async (name: string, roomNo: string, arrival: string, departure: string, extra: Record<string, unknown>) => {
  const b = await ok("admin", "POST", "/hotel/reservations", { tableId: room[roomNo], guestName: `Guest ${name}`, arrival, departure, adults: 1, nationality: "Nepal", ...extra });
  res[name] = b.id; return b.id as number;
};
const nightsVat = async (id: number) => (await q(`SELECT includes_vat FROM hotel_room_nights WHERE reservation_id = ${id} ORDER BY night`)).map(r => r.includes_vat);

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  ctx = await freshDb();
  await ctx.client.exec(mig("019_hotel_guests.sql"));
  for (const [i, n] of ["101", "102", "103", "104", "105"].entries())
    [{ id: room[n] }] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 100 + i, name: n, token: `t${n}`, isRoom: true }).returning();
  for (const f of ["032_hotel_reservations.sql", "033_ird_pack.sql", "034_hotel_folio.sql", "044_hotel_platform_settlements.sql", "045_hotel_usd_numbers_bundles.sql", "046_ledger_books.sql", "047_sulimha_chart.sql"]) await ctx.client.exec(mig(f));
  holder.db = ctx.db;
  for (const [username, role] of USERS) [{ id: ids[username] }] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
  // a room type no test room uses, so its rates never price the bookings below
  [{ id: ids.type }] = await q(`SELECT id FROM hotel_room_types WHERE id NOT IN (SELECT room_type_id FROM hotel_rooms WHERE room_type_id IS NOT NULL) ORDER BY id DESC LIMIT 1`);
  await ctx.client.exec(`INSERT INTO fx_rates (currency, day, sell, source) VALUES ('USD', '2026-12-13', 135.50, 'manual')`);
  await at("2026-12-14");
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 240000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("VAT off: + VAT is the default and nothing is added", () => {
  it("a new rate, charge item, booking and folio charge are + VAT unless ticked", async () => {
    await ok("admin", "POST", "/hotel/rates", { roomTypeId: ids.type, currency: "NPR", rate: 3500 });
    expect((await q(`SELECT includes_vat FROM hotel_rates`))[0].includes_vat).toBe(false);
    expect((await ok("admin", "POST", "/hotel/charge-items", { name: "Airport pickup", amount: 1500 })).includesVat).toBe(false);
    const a = await book("A", "101", "2026-12-14", "2026-12-15", { rate: 4000 });
    expect(await nightsVat(a)).toEqual([false]);
    const line = await ok("rec", "POST", `/hotel/reservations/${a}/folio-lines`, { description: "Laundry", unitAmount: 200, quantity: 1 });
    expect(line.includesVat).toBe(false);
    expect((await ok("rec", "GET", `/hotel/reservations/${a}`))).toMatchObject({ total: 4000, plusVat: true, vatOn: false, withVat: 4000 });
    expect(await ok("rec", "GET", `/hotel/reservations/${a}/folio`)).toMatchObject({ pending: 4200, pendingVat: 0, vatOn: false });
  });
  it("the invoice equals the rate: no VAT", async () => {
    const inv = await ok("rec", "POST", `/hotel/reservations/${res.A}/invoice`, {});
    expect(inv).toMatchObject({ kind: "invoice", total: 4200, net: 4200, vat: 0 });
  });
});

describe("Mark all rates and charges as + VAT (admin, once)", () => {
  it("shows what it will change; only the admin; changes rates, charge items and nights not invoiced; audited", async () => {
    await ok("admin", "POST", "/hotel/rates", { roomTypeId: ids.type, currency: "USD", rate: 40, includesVat: true });
    await ok("admin", "POST", "/hotel/charge-items", { name: "Extra bed", amount: 1000, includesVat: true });
    const b = await book("B", "102", "2026-12-16", "2026-12-18", { rate: 5000, includesVat: true });
    const c = await book("C", "103", "2026-12-14", "2026-12-15", { rate: 3000, includesVat: true });
    await ok("rec", "POST", `/hotel/reservations/${c}/invoice`, {}); // C's night is invoiced: it keeps its VAT-inclusive rate
    expect((await api("rec", "GET", "/hotel/vat-on-top")).status).toBe(403);
    expect((await api("acct", "POST", "/hotel/vat-on-top", {})).status).toBe(403);
    expect(await ok("admin", "GET", "/hotel/vat-on-top")).toEqual({ rates: 1, chargeItems: 1, nights: 2, taxInvoice: null });
    expect(await ok("admin", "POST", "/hotel/vat-on-top", {})).toEqual({ rates: 1, chargeItems: 1, nights: 2 });
    expect(await nightsVat(b)).toEqual([false, false]);
    expect(await nightsVat(c)).toEqual([true]);
    expect((await q(`SELECT count(*)::int AS n FROM hotel_rates WHERE includes_vat`))[0].n).toBe(0);
    expect((await q(`SELECT count(*)::int AS n FROM hotel_charge_items WHERE includes_vat`))[0].n).toBe(0);
    const log = await q(`SELECT username, detail FROM audit_log WHERE action = 'hotel rates set to + VAT'`);
    expect(log).toEqual([{ username: "admin", detail: JSON.stringify({ rates: 1, chargeItems: 1, nights: 2 }) }]);
    expect(await ok("admin", "GET", "/hotel/vat-on-top")).toEqual({ rates: 0, chargeItems: 0, nights: 0, taxInvoice: null });
  });
});

describe("VAT on: 13% on top", () => {
  it("the booking and folio show the total with VAT; a deposit is the amount received", async () => {
    await ok("admin", "PATCH", "/hotel/settings", { sulimhaVatEnabled: true, sulimhaVatStartDate: "2026-12-15", confirm: "SWITCH ON VAT" });
    await at("2026-12-15");
    const d = await book("D", "104", "2026-12-15", "2026-12-16", { rate: 4000 });
    expect(await ok("rec", "GET", `/hotel/reservations/${d}`)).toMatchObject({ total: 4000, plusVat: true, vatOn: true, withVat: 4520 });
    const dep = await ok("rec", "POST", `/hotel/reservations/${d}/payments`, { kind: "deposit", mode: "cash", amount: 1000 });
    expect(Number(dep.amount)).toBe(1000);
    expect(await ok("rec", "GET", `/hotel/reservations/${d}/folio`)).toMatchObject({ pending: 4520, pendingVat: 520, paid: 1000, balance: 3520 });
  });
  it("invoice = rate x 1.13 (VAT 13%); check-out asks for the VAT-inclusive balance", async () => {
    const ci = await ok("rec", "POST", `/hotel/reservations/${res.D}/check-in`, { idType: "citizenship", idNo: "CZ-9" });
    await at("2026-12-16");
    const inv = await ok("rec", "POST", `/hotel/reservations/${res.D}/invoice`, {});
    expect(inv).toMatchObject({ kind: "tax_invoice", total: 4520, net: 4000, vat: 520 });
    ids.invD = inv.id;
    const no = await api("rec", "POST", `/stays/${ci.stayId}/close`, {});
    expect(no.status).toBe(400);
    expect(no.body.error).toMatch(/owes Rs\. 3,520\.00 on the invoice/);
    await ok("rec", "POST", `/hotel/reservations/${res.D}/payments`, { kind: "payment", mode: "cash", amount: 3520 });
    await ok("rec", "POST", `/stays/${ci.stayId}/close`, {});
    expect((await q(`SELECT status FROM hotel_reservations WHERE id = ${res.D}`))[0].status).toBe("checked_out");
    // receipts are the money received, unchanged by VAT
    expect((await q(`SELECT amount FROM hotel_payments WHERE reservation_id = ${res.D} ORDER BY id`)).map(p => Number(p.amount))).toEqual([1000, 3520]);
  });
  it("a USD stay: NPR at NRB's selling rate, then 13% on top", async () => {
    const e = await book("E", "105", "2026-12-16", "2026-12-17", { rate: 30, currency: "USD" });
    const inv = await ok("rec", "POST", `/hotel/reservations/${e}/invoice`, {});
    expect(inv).toMatchObject({ kind: "tax_invoice", net: 4065, vat: 528.45, total: 4593.45 }); // 30 x 135.50 = 4,065
    ids.invE = inv.id;
  });
  it("a credit note on a + VAT invoice takes back its VAT", async () => {
    const night = (await ok("acct", "GET", `/hotel/invoices/${ids.invE}`)).lines[0];
    const cn = await ok("acct", "POST", `/hotel/invoices/${ids.invE}/credit-notes`, { reason: "Night not used", lines: [{ lineId: night.id, amount: 4593.45 }] });
    expect(cn).toMatchObject({ total: 4593.45, net: 4065, vat: 528.45 });
  });
  it("Sulimha's books: the invoice's VAT goes to S2200, the rate to S4000", async () => {
    const { draftsFor } = await import("../lib/sulimhaBooks");
    const { drafts } = await draftsFor(ctx.db, "2026-12-16");
    const d = drafts.find((x: any) => x.action === "post" && x.sourceType === "hotel_invoice" && x.sourceId === ids.invD) as any;
    const amt = (code: string) => d.lines.filter((l: any) => l.accountCode === code).map((l: any) => [l.debit ?? 0, l.credit ?? 0]);
    expect(amt("S1300")).toEqual([[4520, 0]]);
    expect(amt("S4000")).toEqual([[0, 4000]]);
    expect(amt("S2200")).toEqual([[0, 520]]);
  });
  it("once a tax invoice exists, the switch is refused", async () => {
    expect((await ok("admin", "GET", "/hotel/vat-on-top")).taxInvoice).toMatch(/^SD-TI-/);
    const r = await api("admin", "POST", "/hotel/vat-on-top", {});
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/has issued a tax invoice \(SD-TI-.*\): the rates can no longer be switched all at once/);
  });
});

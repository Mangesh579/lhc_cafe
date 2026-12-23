// Hotel: paying later, platform settlements and commissions (owner, 2026-12-06; migration 044). PGlite + migrations 019, 032,
// 033, 034, 044 + the real routes. Bookings check out on 2026-11-30 (Nepal), so November's commission is due 15 December.
// Reconciliation after every case (owner): what a payer owes = its deferred payments less its active settlements, worked out
// in plain SQL and compared with the screen's figures; commission totals = the sum of the commission lines.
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
import { commissionDue, paymentState, payerKey } from "../lib/hotelSettle";

const mig = (f: string) => readFileSync(fileURLToPath(new URL(`../../../../db/migrations/${f}`, import.meta.url)), "utf8");
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
const ids: Record<string, number> = {};
const room: Record<string, number> = {};
const ch: Record<string, number> = {};
const res: Record<string, number> = {};
const USERS = [["admin", "admin"], ["sup", "supervisor"], ["rec", "reception"], ["acct", "accountant"]];

async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  const type = r.headers.get("content-type") ?? "";
  return { status: r.status, body: type.includes("json") ? await r.json() : Buffer.from(await r.arrayBuffer()) as any };
}
async function at(iso: string) {
  vi.setSystemTime(new Date(iso));
  const { signToken } = await import("../lib/auth");
  for (const [username, role] of USERS) tokens[username] = signToken({ id: ids[username], username, role, tokenVersion: 0 });
}
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];

// A one-night stay from 29 to 30 November: booked, invoiced, (paid), checked in on the 29th; checked out on the 30th later
async function stay(name: string, roomNo: string, channelId: number, rate: number, pay?: { mode: string; amount: number }) {
  const b = await api("admin", "POST", "/hotel/reservations", { tableId: room[roomNo], guestName: `Guest ${name}`, arrival: "2026-11-29", departure: "2026-11-30", adults: 1, rate, channelId, bookingRef: `REF-${name}` });
  expect(b.status, JSON.stringify(b.body)).toBe(201);
  const id = b.body.id as number;
  expect((await api("rec", "POST", `/hotel/reservations/${id}/invoice`, {})).status).toBe(200);
  if (pay?.mode === "ota_collect") { // owner, 2026-12-08: the OTA's share is recorded by the invoice itself, owed by the channel
    expect(await q(`SELECT amount::float AS amount, payer_kind, channel_id FROM hotel_payments WHERE reservation_id = ${id} AND mode = 'ota_collect' AND status = 'active'`)).toEqual([{ amount: pay.amount, payer_kind: "ota", channel_id: channelId }]);
  } else if (pay) { const p = await api("rec", "POST", `/hotel/reservations/${id}/payments`, { kind: "payment", ...pay }); expect(p.status, JSON.stringify(p.body)).toBe(201); }
  const ci = await api("rec", "POST", `/hotel/reservations/${id}/check-in`, { idType: "citizenship", idNo: "CZ-1" });
  expect(ci.status, JSON.stringify(ci.body)).toBe(200);
  res[name] = id; ids[`stay_${name}`] = ci.body.stayId;
  return id;
}

// The independent reconciliation (plain SQL): per payer, deferred less active settlements; commission sums
async function reconcile() {
  // a typed payer is matched without case or extra spaces, as the app does
  const deferred = await q(`SELECT lower(COALESCE(ch.name, regexp_replace(trim(p.payer_name), '[[:space:]]+', ' ', 'g'))) AS payer, SUM(p.amount)::numeric AS amt FROM hotel_payments p LEFT JOIN hotel_channels ch ON ch.id = p.channel_id
    WHERE p.status = 'active' AND p.kind IN ('deposit','payment') AND p.mode IN ('ota_collect','agency_credit','on_account') GROUP BY 1`);
  const settled = await q(`SELECT lower(COALESCE(ch.name, regexp_replace(trim(s.payer_name), '[[:space:]]+', ' ', 'g'))) AS payer, SUM(l.booking_amount)::numeric AS amt FROM hotel_platform_settlement_lines l
    JOIN hotel_platform_settlements s ON s.id = l.settlement_id LEFT JOIN hotel_channels ch ON ch.id = s.channel_id WHERE s.status = 'active' GROUP BY 1`);
  const expected: Record<string, number> = {};
  for (const d of deferred) expected[d.payer] = Number(d.amt);
  for (const s of settled) expected[s.payer] = Math.round(((expected[s.payer] ?? 0) - Number(s.amt)) * 100) / 100;
  for (const k of Object.keys(expected)) if (Math.abs(expected[k]) < 0.005) delete expected[k];
  const screen = (await api("acct", "GET", "/hotel/platform-receivables")).body;
  const shown: Record<string, number> = {};
  for (const g of screen.groups) shown[g.payerName.toLowerCase()] = g.owed;
  expect(shown).toEqual(expected);
  expect(screen.total).toBeCloseTo(Object.values(expected).reduce((t, n) => t + n, 0), 2);
  // every line of a group adds up to the group
  for (const g of screen.groups) expect(g.lines.reduce((t: number, l: any) => t + l.owed, 0)).toBeCloseTo(g.owed, 2);

  const [k] = await q(`SELECT COALESCE(SUM(amount) FILTER (WHERE status = 'open'), 0)::numeric AS open, COALESCE(SUM(amount) FILTER (WHERE status = 'paid'), 0)::numeric AS paid FROM hotel_commissions`);
  const c = (await api("acct", "GET", "/hotel/commissions")).body;
  expect(c.totals.open).toBeCloseTo(Number(k.open), 2);
  expect(c.totals.paid).toBeCloseTo(Number(k.paid), 2);
  expect(c.lines.filter((l: any) => l.status !== "void").reduce((t: number, l: any) => t + l.amount, 0)).toBeCloseTo(c.totals.all, 2);
  return { owed: shown, commissions: c };
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  ctx = await freshDb();
  await ctx.client.exec(mig("019_hotel_guests.sql"));
  for (const [i, n] of ["101", "102", "103", "104", "105", "106", "107", "108", "109", "110", "111", "112"].entries())
    [{ id: room[n] }] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 100 + i, name: n, token: `t${n}`, isRoom: true }).returning();
  for (const f of ["032_hotel_reservations.sql", "033_ird_pack.sql", "034_hotel_folio.sql", "044_hotel_platform_settlements.sql", "045_hotel_usd_numbers_bundles.sql"]) await ctx.client.exec(mig(f));
  holder.db = ctx.db;
  for (const [username, role] of USERS) [{ id: ids[username] }] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
  [{ id: ch.ota }] = await ctx.db.insert(hotelChannelsTable).values({ code: "ota_t", name: "OTA Test", kind: "ota", collectModel: "ota_collects", commissionPct: "15" }).returning();
  [{ id: ch.other }] = await ctx.db.insert(hotelChannelsTable).values({ code: "ota_u", name: "Other OTA", kind: "ota", collectModel: "ota_collects", commissionPct: "18" }).returning();
  [{ id: ch.hc }] = await ctx.db.insert(hotelChannelsTable).values({ code: "ota_h", name: "Hotel-collect OTA", kind: "ota", collectModel: "hotel_collects", commissionPct: "12" }).returning();
  [{ id: ch.direct }] = await q("SELECT id FROM hotel_channels WHERE code = 'direct'");
  await at("2026-11-29T03:00:00Z");
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;

  await stay("A", "101", ch.ota, 5000, { mode: "ota_collect", amount: 5000 });
  await stay("B", "102", ch.ota, 4000, { mode: "ota_collect", amount: 4000 });
  await stay("C", "103", ch.ota, 6000, { mode: "ota_collect", amount: 6000 });
  await stay("D", "104", ch.other, 3000, { mode: "ota_collect", amount: 3000 });
  await stay("E", "105", ch.direct, 3000, { mode: "cash", amount: 1000 });
  await stay("H", "106", ch.hc, 5000, { mode: "cash", amount: 5000 });
  await stay("F", "107", ch.ota, 6000, { mode: "ota_collect", amount: 6000 }); // slice 0: paid out in US dollars
  await stay("G", "108", ch.ota, 8000, { mode: "ota_collect", amount: 8000 }); // slice 0: commission paid in US dollars
  await at("2026-11-30T03:00:00Z"); // check-out day
  for (const n of ["A", "B", "C", "D", "H", "F", "G"]) { const c = await api("rec", "POST", `/stays/${ids[`stay_${n}`]}/close`, {}); expect(c.status, JSON.stringify(c.body)).toBe(200); }
}, 240000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("pure rules", () => {
  it("a month's commission is due on the 15th of the next month (AD calendar months by default), December to January too", () => {
    expect(commissionDue("2026-11-30")).toEqual({ month: "2026-11", dueDay: "2026-12-15" });
    expect(commissionDue("2026-11-01")).toEqual({ month: "2026-11", dueDay: "2026-12-15" });
    expect(commissionDue("2026-12-31")).toEqual({ month: "2026-12", dueDay: "2027-01-15" });
    expect(commissionDue("2026-12-01", "ad", 10)).toEqual({ month: "2026-12", dueDay: "2027-01-10" });
    // BS months (a setting): 30 Nov 2026 is 14 Mangsir 2083, so it is due 15 Poush 2083 = 30 Dec 2026; Chaitra rolls to Baisakh
    expect(commissionDue("2026-11-30", "bs")).toEqual({ month: "2083-08", dueDay: "2026-12-30" });
    expect(commissionDue("2027-04-13", "bs").month).toBe("2083-12");
    expect(commissionDue("2027-04-13", "bs").dueDay).toBe("2027-04-28"); // 15 Baisakh 2084
  });
  it("the payment state badge", () => {
    const f = (balance: number, paid: number) => ({ billable: true, balance, paid });
    expect(paymentState(f(0, 5000), []).label).toBe("Paid");
    expect(paymentState(f(2000, 1000), []).label).toBe("Part paid");
    expect(paymentState(f(3000, 0), []).label).toBe("Unpaid");
    expect(paymentState(f(0, 5000), [{ payerName: "OTA Test", owed: 5000, onAccount: false }])).toMatchObject({ state: "owed", label: "Owed by OTA Test", unpaidAtCheckout: false });
    expect(paymentState(f(0, 3000), [{ payerName: "Himal Treks", owed: 2000, onAccount: true }])).toMatchObject({ label: "Owed by Himal Treks", unpaidAtCheckout: true });
    expect(paymentState({ billable: false, balance: 0, paid: 0 }, []).state).toBe("none");
    expect(payerKey(null, "  Himal   Treks ")).toBe(payerKey(null, "himal treks"));
  });
});

describe("before any settlement", () => {
  it("each platform owes its bookings; the hotel-collect OTA's commission was recorded at check-out (12% of 5000, due 15 Dec)", async () => {
    const r = await reconcile();
    expect(r.owed).toEqual({ "ota test": 29000, "other ota": 3000 });
    const h = r.commissions.lines.filter((l: any) => l.reservationId === res.H);
    expect(h).toHaveLength(1);
    expect(h[0]).toMatchObject({ amount: 600, mode: "full_pay_bill_later", status: "open", month: "2026-11", dueDay: "2026-12-15", pct: 12 });
    // the folio says who owes, and the badge
    const f = (await api("rec", "GET", `/hotel/reservations/${res.A}/folio`)).body;
    expect(f.payState).toMatchObject({ state: "owed", label: "Owed by OTA Test" });
    expect(f.owedBy[0]).toMatchObject({ owed: 5000, dueDay: "2026-11-30" }); // no due date: due on the check-out day
  });
  it("front desk views; it cannot record a settlement or void", async () => {
    expect((await api("rec", "GET", "/hotel/platform-receivables")).status).toBe(200);
    expect((await api("rec", "GET", "/hotel/commissions")).status).toBe(200);
    expect((await api("rec", "POST", "/hotel/platform-settlements", {})).status).toBe(403);
    expect((await api("sup", "POST", "/hotel/platform-settlements", {})).status).toBe(403);
  });
});

describe("settlements", () => {
  it("received in full, then the commission bill: open 15% (750), due 15 Dec; paid by a third party needs a reference", async () => {
    await at("2026-12-10T03:00:00Z");
    const s = await api("acct", "POST", "/hotel/platform-settlements", { channelId: ch.ota, receivedAs: "full", bank: "nabil", day: "2026-12-10", amountReceived: 5000, reference: "PAYOUT-1",
      lines: [{ reservationId: res.A, bookingAmount: 5000 }] });
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    ids.sA = s.body.id;
    const r = await reconcile();
    expect(r.owed["ota test"]).toBe(24000);
    const k = r.commissions.lines.find((l: any) => l.reservationId === res.A);
    expect(k).toMatchObject({ amount: 750, mode: "full_pay_bill_later", status: "open", dueDay: "2026-12-15", overdue: false });
    expect((await api("rec", "POST", `/hotel/commissions/${k.id}/pay`, { bank: "nabil" })).status).toBe(403);
    expect((await api("acct", "POST", `/hotel/commissions/${k.id}/pay`, { bank: "third_party" })).body.error).toMatch(/third party/i);
    expect((await api("acct", "POST", `/hotel/commissions/${k.id}/pay`, { bank: "third_party", reference: "Paid by card of a relative, invoice OTA-INV-9" })).status).toBe(200);
    expect((await api("acct", "POST", `/hotel/commissions/${k.id}/pay`, { bank: "nabil" })).body.error).toMatch(/already paid/);
    const after = await reconcile();
    expect(after.commissions.totals.paid).toBe(750);
    ids.kA = k.id;
  });

  it("received net of commission: the bank gets 3400 of 4000, the 600 deducted is recorded and settled; a wrong total is refused", async () => {
    const bad = await api("acct", "POST", "/hotel/platform-settlements", { channelId: ch.ota, receivedAs: "net", bank: "hbl", day: "2026-12-10", amountReceived: 4000, lines: [{ reservationId: res.B, bookingAmount: 4000 }] });
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({ expected: 3400 });
    const s = await api("acct", "POST", "/hotel/platform-settlements", { channelId: ch.ota, receivedAs: "net", bank: "hbl", day: "2026-12-10", amountReceived: 3400, lines: [{ reservationId: res.B, bookingAmount: 4000 }] });
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    ids.sB = s.body.id;
    const r = await reconcile();
    expect(r.owed["ota test"]).toBe(20000);
    expect(r.commissions.lines.find((l: any) => l.reservationId === res.B)).toMatchObject({ amount: 600, mode: "deducted", status: "paid", paidDay: "2026-12-10", settlementId: ids.sB });
    // a typed commission other than the % needs a reason
    const typed = await api("acct", "POST", "/hotel/platform-settlements", { channelId: ch.other, receivedAs: "net", bank: "nabil", amountReceived: 2600, lines: [{ reservationId: res.D, bookingAmount: 3000, commission: 400 }] });
    expect(typed.body.error).toMatch(/reason/);
  });

  it("partial settlement: 2500 of 6000, then the rest; the commission is recorded once, on the whole booking (900)", async () => {
    const p1 = await api("acct", "POST", "/hotel/platform-settlements", { channelId: ch.ota, receivedAs: "full", bank: "nabil", amountReceived: 2500, lines: [{ reservationId: res.C, bookingAmount: 2500 }] });
    expect(p1.status, JSON.stringify(p1.body)).toBe(201);
    let r = await reconcile();
    expect(r.owed["ota test"]).toBe(17500);
    expect(r.commissions.lines.filter((l: any) => l.reservationId === res.C && l.status !== "void").map((l: any) => l.amount)).toEqual([900]);
    // over-settlement is refused: 3500 is still owed, not 4000
    const over = await api("acct", "POST", "/hotel/platform-settlements", { channelId: ch.ota, receivedAs: "full", bank: "nabil", amountReceived: 4000, lines: [{ reservationId: res.C, bookingAmount: 4000 }] });
    expect(over.status).toBe(400);
    expect(over.body).toMatchObject({ owed: 3500 });
    // another platform cannot settle this booking, and a booking it already settled is refused
    expect((await api("acct", "POST", "/hotel/platform-settlements", { channelId: ch.other, receivedAs: "full", bank: "nabil", amountReceived: 100, lines: [{ reservationId: res.C, bookingAmount: 100 }] })).body.error).toMatch(/nothing is owed/);
    expect((await api("acct", "POST", "/hotel/platform-settlements", { channelId: ch.ota, receivedAs: "full", bank: "nabil", amountReceived: 100, lines: [{ reservationId: res.A, bookingAmount: 100 }] })).body.error).toMatch(/nothing is owed/);
    const p2 = await api("acct", "POST", "/hotel/platform-settlements", { channelId: ch.ota, receivedAs: "full", bank: "nabil", amountReceived: 3500, lines: [{ reservationId: res.C, bookingAmount: 3500 }] });
    expect(p2.status, JSON.stringify(p2.body)).toBe(201);
    r = await reconcile();
    expect(r.owed["ota test"]).toBe(14000);
    expect(r.commissions.lines.filter((l: any) => l.reservationId === res.C && l.status !== "void")).toHaveLength(1);
    expect((await api("rec", "GET", `/hotel/reservations/${res.C}/folio`)).body.payState.label).toBe("Paid");
  });

  it("two settlements of the same booking at the same moment: only one is saved", async () => {
    const body = { channelId: ch.other, receivedAs: "full", bank: "nabil", amountReceived: 3000, lines: [{ reservationId: res.D, bookingAmount: 3000 }] };
    const [x, y] = await Promise.all([api("acct", "POST", "/hotel/platform-settlements", body), api("admin", "POST", "/hotel/platform-settlements", body)]);
    expect([x.status, y.status].sort()).toEqual([201, 400]);
    ids.sD = (x.status === 201 ? x : y).body.id;
    const r = await reconcile();
    expect(r.owed["other ota"]).toBeUndefined();
  });
});

describe("void", () => {
  it("voiding a net settlement voids its deducted commission in the same transaction; what the platform owes comes back", async () => {
    expect((await api("rec", "POST", `/hotel/platform-settlements/${ids.sB}/void`, { reason: "x" })).status).toBe(403);
    expect((await api("acct", "POST", `/hotel/platform-settlements/${ids.sB}/void`, {})).body.error).toMatch(/reason/);
    const v = await api("acct", "POST", `/hotel/platform-settlements/${ids.sB}/void`, { reason: "Entered on the wrong platform statement" });
    expect(v.status, JSON.stringify(v.body)).toBe(200);
    expect(v.body.commissionsVoided).toBe(1);
    const r = await reconcile();
    expect(r.owed["ota test"]).toBe(18000);
    expect(r.commissions.lines.find((l: any) => l.reservationId === res.B)).toMatchObject({ status: "void", voidReason: "Settlement #" + ids.sB + " voided: Entered on the wrong platform statement" });
    expect((await api("acct", "POST", `/hotel/platform-settlements/${ids.sB}/void`, { reason: "again" })).body.error).toMatch(/already void/);
    // the booking can be settled again, and its commission recorded again
    const again = await api("acct", "POST", "/hotel/platform-settlements", { channelId: ch.ota, receivedAs: "net", bank: "hbl", amountReceived: 3400, lines: [{ reservationId: res.B, bookingAmount: 4000 }] });
    expect(again.status, JSON.stringify(again.body)).toBe(201);
    expect((await reconcile()).owed["ota test"]).toBe(14000);
  });
  it("a deducted commission is voided only with its settlement; a settlement whose billed commission is paid cannot be voided", async () => {
    const live = (await api("acct", "GET", "/hotel/commissions?status=paid")).body.lines.find((l: any) => l.reservationId === res.B);
    // the totals cover every line whatever the filter shows
    const all = (await api("acct", "GET", "/hotel/commissions")).body.totals, paidOnly = (await api("acct", "GET", "/hotel/commissions?status=paid")).body;
    expect(paidOnly.totals).toEqual(all);
    expect(paidOnly.lines.every((l: any) => l.status === "paid")).toBe(true);
    expect((await api("acct", "POST", `/hotel/commissions/${live.id}/void`, { reason: "x" })).body.error).toMatch(/Void the settlement/);
    const v = await api("acct", "POST", `/hotel/platform-settlements/${ids.sA}/void`, { reason: "test" });
    expect(v.status).toBe(409);
    expect(v.body.error).toMatch(/already paid/);
    await reconcile();
  });
  it("an OTA collect payment a settlement covers cannot be voided", async () => {
    const [p] = await q(`SELECT id FROM hotel_payments WHERE reservation_id = ${res.D} AND mode = 'ota_collect'`);
    const v = await api("admin", "POST", `/hotel/payments/${p.id}/void`, { reason: "test" });
    expect(v.status).toBe(409);
    expect(v.body.error).toMatch(/Void the settlement first/);
    expect((await api("acct", "POST", `/hotel/platform-settlements/${ids.sD}/void`, { reason: "bank returned it" })).status).toBe(200);
    expect((await api("admin", "POST", `/hotel/payments/${p.id}/void`, { reason: "booking was paid at the desk" })).status).toBe(200);
    await reconcile();
  });
  it("the database keeps settlements and lines as they were (044's triggers)", async () => {
    await expect(ctx.client.exec(`UPDATE hotel_platform_settlements SET amount_received = 1 WHERE id = ${ids.sA}`)).rejects.toThrow(/only be voided/);
    await expect(ctx.client.exec(`DELETE FROM hotel_platform_settlement_lines`)).rejects.toThrow(/insert-only/);
    await expect(ctx.client.exec(`UPDATE hotel_commissions SET amount = 1 WHERE id = ${ids.kA}`)).rejects.toThrow(/only be marked paid or voided/);
  });
});

describe("check-out with a balance: paid, or recorded as owed by a named payer (owner, 2026-12-08)", () => {
  it("no one checks out with a balance; the admin records who owes it, then check-out passes and the line is in Receivables", async () => {
    await at("2026-11-30T05:00:00Z");
    const sid = ids.stay_E, owe = (who: string, b: any) => api(who, "POST", `/hotel/reservations/${res.E}/owed-by`, b);
    const good = { payerKind: "company", payerName: "Himal Treks", dueDay: "2026-12-05", reason: "Company pays the balance" };
    expect((await api("rec", "POST", `/stays/${sid}/close`, {})).body.error).toMatch(/owes Rs\. 2,000\.00/); // the receptionist is blocked
    // the admin is blocked too: a reason, or the old payer fields on the check-out itself, no longer leave a balance
    expect((await api("admin", "POST", `/stays/${sid}/close`, { reason: "Company pays the balance" })).body.error).toMatch(/owes Rs\. 2,000\.00/);
    expect((await api("admin", "POST", `/stays/${sid}/close`, { ...good })).body.error).toMatch(/owes Rs\. 2,000\.00/);
    expect((await owe("rec", good)).status).toBe(403);
    expect((await owe("admin", { ...good, payerName: "  " })).body.error).toMatch(/Enter the name/); // an empty payer name is refused
    expect((await owe("admin", { ...good, payerKind: "guest" })).body.error).toMatch(/a company, an agency or other/);
    expect((await owe("admin", { ...good, dueDay: "" })).body.error).toMatch(/day the balance is due/);
    expect((await owe("admin", { ...good, reason: " " })).body.error).toMatch(/reason/);
    expect((await api("admin", "POST", `/stays/${sid}/close`, {})).status).toBe(400); // nothing recorded by the refusals
    const o = await owe("admin", good);
    expect(o.status, JSON.stringify(o.body)).toBe(201);
    expect(o.body).toMatchObject({ mode: "on_account", payerKind: "company", payerName: "Himal Treks", dueDay: "2026-12-05", amount: 2000, channelId: null });
    expect((await owe("admin", good)).body.error).toMatch(/Nothing is owed/);
    // fix-speed-2: Today carries the in-house badges, the same as GET /hotel/payment-states for those bookings
    const td = (await api("rec", "GET", "/hotel/today")).body;
    const inIds = td.inHouse.map((r: any) => r.id);
    expect(inIds.length).toBeGreaterThan(0);
    expect(td.payStates).toEqual((await api("rec", "GET", `/hotel/payment-states?ids=${inIds.join(",")}`)).body);
    const ok = await api("rec", "POST", `/stays/${sid}/close`, {});
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((await owe("admin", good)).body.error).toBe("Nothing is owed on the invoices."); // checked out and paid; a charge added after check-out can be owed (2026-12-11)
    await at("2026-12-10T03:00:00Z");
    const r = await reconcile();
    expect(r.owed["himal treks"]).toBe(2000);
    const g = (await api("acct", "GET", "/hotel/platform-receivables")).body.groups.find((x: any) => x.payerName === "Himal Treks");
    expect(g.lines[0]).toMatchObject({ reservationId: res.E, owed: 2000, dueDay: "2026-12-05", daysOverdue: 5, onAccount: true });
    const f = (await api("rec", "GET", `/hotel/reservations/${res.E}/folio`)).body;
    expect(f.payState).toMatchObject({ state: "owed", label: "Owed by Himal Treks", unpaidAtCheckout: true });
    const states = (await api("rec", "GET", `/hotel/payment-states?ids=${res.E},${res.C}`)).body;
    expect(states[res.E].unpaidAtCheckout).toBe(true);
    expect(states[res.C].label).toBe("Paid");
  });
  it("the payer's settlement clears it (a name, not a platform; never net of commission)", async () => {
    expect((await api("acct", "POST", "/hotel/platform-settlements", { payerName: "himal treks", receivedAs: "net", bank: "cash", amountReceived: 2000, lines: [{ reservationId: res.E, bookingAmount: 2000 }] })).body.error).toMatch(/Only an OTA/);
    const s = await api("acct", "POST", "/hotel/platform-settlements", { payerName: "himal treks", receivedAs: "full", bank: "cash", amountReceived: 2000, lines: [{ reservationId: res.E, bookingAmount: 2000 }] });
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    const r = await reconcile();
    expect(r.owed["himal treks"]).toBeUndefined();
    expect((await q(`SELECT payer_name FROM hotel_platform_settlements WHERE id = ${s.body.id}`))[0].payer_name).toBe("Himal Treks"); // as the receivable spells it
    expect((await api("rec", "GET", `/hotel/reservations/${res.E}/folio`)).body.payState).toMatchObject({ label: "Paid", unpaidAtCheckout: false });
  });
});

describe("registers and exports", () => {
  it("the payments register lists settlements with their bank and commission paid apart; receivables and commissions export to Excel and PDF", async () => {
    const p = (await api("acct", "GET", "/reports/hotel-payments?from=2026-12-01&to=2026-12-10")).body;
    expect(p.lines.some((l: any) => l.kind === "settlement" && /OTA Test \(HBL, net of commission\)/.test(l.mode))).toBe(true);
    expect(p.commissionPaidTotal).toBe(750);
    for (const rep of ["hotel-receivables", "hotel-commissions"]) {
      for (const format of ["xlsx", "pdf"]) {
        const r = await api("acct", "GET", `/reports/export/${rep}?format=${format}`);
        expect(r.status, `${rep} ${format}`).toBe(200);
        expect(r.body.length).toBeGreaterThan(500);
      }
      expect((await api("rec", "GET", `/reports/export/${rep}?format=xlsx`)).status).toBe(403);
    }
    const c = (await api("acct", "GET", "/reports/hotel-commissions")).body;
    expect(c.lines.find((l: any) => l.id === ids.kA).dueBs).toBe("29 Mangsir 2083");
  });
});

// ── H2b slice 0 (migration 045): US dollars, numbers, vouchers ──
describe("slice 0: a payout in US dollars", () => {
  it("at NRB's selling rate of the day; the NPR less what the bookings cover is the exchange difference", async () => {
    await at("2026-12-12T03:00:00Z");
    await ctx.client.exec(`INSERT INTO fx_rates (currency, day, sell, source) VALUES ('USD', '2026-12-11', 135.50, 'nrb')`);
    const base = { channelId: ch.ota, receivedAs: "net", bank: "nabil", currency: "USD", lines: [{ reservationId: res.F, bookingAmount: 6000 }] }; // 6000 less 15% = 5100
    // a typed rate other than NRB's needs a reason; more than 10% away is a typing mistake
    expect((await api("acct", "POST", "/hotel/platform-settlements", { ...base, usdAmount: 38, usdRate: 136 })).body.error).toMatch(/not NRB's selling rate \(Rs. 135.5\)/);
    expect((await api("acct", "POST", "/hotel/platform-settlements", { ...base, usdAmount: 45 })).body.error).toMatch(/more than 10%/);
    const s = await api("acct", "POST", "/hotel/platform-settlements", { ...base, usdAmount: 38 }); // 38 x 135.50 = 5149, carried from the 11th
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    const [row] = await q(`SELECT settlement_no, currency, usd_amount, usd_rate, usd_rate_day::text AS d, amount_received, fx_difference FROM hotel_platform_settlements WHERE id = ${s.body.id}`);
    expect(row).toMatchObject({ currency: "USD", d: "2026-12-11", amount_received: "5149.00", fx_difference: "49.00" });
    expect(Number(row.usd_rate)).toBe(135.5);
    expect(s.body.settlementNo).toBe(row.settlement_no);
    ids.sF = s.body.id;
    const r = await reconcile();
    expect(r.owed["ota test"]).toBe(8000); // F is settled in full (its commission deducted); G is still owed
    const list = (await api("rec", "GET", "/hotel/platform-settlements?from=2026-12-01&to=2026-12-12")).body.settlements.find((x: any) => x.id === ids.sF);
    expect(list).toMatchObject({ currency: "USD", usdAmount: 38, usdRate: 135.5, usdRateDay: "2026-12-11", fxDifference: 49 });
    const reg = (await api("acct", "GET", "/reports/hotel-payments?from=2026-12-12&to=2026-12-12")).body;
    expect(reg.lines.find((l: any) => l.kind === "settlement").mode).toMatch(/US\$ 38 at 135.5, exchange difference Rs. 49.00/);
  });
  it("a typed rate with a reason is kept with its reason", async () => {
    const s = await api("acct", "POST", "/hotel/platform-settlements", { channelId: ch.ota, receivedAs: "full", bank: "hbl", currency: "USD", usdAmount: 59, usdRate: 136, usdRateReason: "Bank credited at 136", lines: [{ reservationId: res.G, bookingAmount: 8000 }] });
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    expect((await q(`SELECT usd_rate_day, usd_rate_reason, fx_difference FROM hotel_platform_settlements WHERE id = ${s.body.id}`))[0]).toEqual({ usd_rate_day: null, usd_rate_reason: "Bank credited at 136", fx_difference: "24.00" }); // 59 x 136 = 8024
    await reconcile();
  });
});

describe("slice 0: numbers and vouchers", () => {
  it("settlements are SD-ST-2083/84-nnnnn, gap-free (a refusal takes none, a void keeps its own)", async () => {
    const nos = (await q(`SELECT settlement_no, status FROM hotel_platform_settlements WHERE settlement_no IS NOT NULL ORDER BY id`));
    expect(nos.map(n => n.settlement_no)).toEqual(nos.map((_, i) => `SD-ST-2083/84-${String(i + 1).padStart(5, "0")}`));
    expect(nos.some(n => n.status === "void")).toBe(true);
  });
  it("a commission paid in US dollars gets SD-CP-, its NPR and its exchange difference; the voucher prints once, then a COPY by the admin", async () => {
    const k = (await api("acct", "GET", "/hotel/commissions?status=open")).body.lines.find((l: any) => l.reservationId === res.G); // 15% of 8000
    expect(k.amount).toBe(1200);
    const p = await api("acct", "POST", `/hotel/commissions/${k.id}/pay`, { bank: "nabil", currency: "USD", usdAmount: 9 }); // 9 x 135.50 = 1219.50
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    expect(p.body.paymentNo).toBe("SD-CP-2083/84-00002"); // the first was A's, paid in rupees earlier
    const paid = (await api("acct", "GET", "/hotel/commissions?status=paid")).body.lines.find((l: any) => l.id === k.id);
    expect(paid).toMatchObject({ paidCurrency: "USD", paidUsdAmount: 9, paidUsdRate: 135.5, paidNpr: 1219.5, paidFxDifference: 19.5 });
    expect((await q(`SELECT payment_no, paid_currency, paid_npr FROM hotel_commissions WHERE id = ${ids.kA}`))[0]).toEqual({ payment_no: "SD-CP-2083/84-00001", paid_currency: "NPR", paid_npr: "750.00" });
    const first = await api("acct", "POST", `/hotel/commissions/${k.id}/print`, {});
    expect(first.status).toBe(200);
    expect(first.body.length).toBeGreaterThan(1000);
    expect((await api("acct", "POST", `/hotel/commissions/${k.id}/print`, {})).status).toBe(403);
    expect((await api("admin", "POST", `/hotel/commissions/${k.id}/print`, {})).status).toBe(400);
    expect((await api("admin", "POST", `/hotel/commissions/${k.id}/print`, { reason: "torn" })).status).toBe(200);
    expect(await q(`SELECT copy_no FROM hotel_print_log WHERE doc_type = 'commission_payment' AND doc_id = ${k.id} ORDER BY copy_no`)).toEqual([{ copy_no: 0 }, { copy_no: 1 }]);
    expect((await api("acct", "POST", `/hotel/platform-settlements/${ids.sF}/print`, {})).status).toBe(200);
    expect((await api("rec", "POST", `/hotel/platform-settlements/${ids.sF}/print`, {})).status).toBe(403); // front desk views only
    // the payments register shows the number, the dollars and the difference
    const reg = (await api("acct", "GET", "/reports/hotel-payments?from=2026-12-12&to=2026-12-12")).body;
    expect(reg.lines.find((l: any) => l.kind === "commission")).toMatchObject({ receiptNo: "SD-CP-2083/84-00002", amount: -1219.5 });
    expect(reg.lines.find((l: any) => l.kind === "commission").mode).toMatch(/US\$ 9 at 135.5, exchange difference Rs. 19.50/);
    for (const format of ["xlsx", "pdf"]) expect((await api("acct", "GET", `/reports/export/hotel-commissions?format=${format}`)).status).toBe(200);
    await reconcile();
  });
  it("a commission typed by hand stays the admin's and the accountant's, whoever edits the area", async () => {
    expect((await api("sup", "POST", "/hotel/commissions", { reservationId: res.D, amount: 100, overrideReason: "x" })).status).toBe(403);
  });
});

// Owner, 2026-12-08: when the OTA collects, its share (the invoiced nights) is owed by it from the invoice on and never blocks
// check-out; only what the guest owes beyond it does. Who collects can change under rules that never show both as collecting.
describe("the OTA collects: its share at check-out, and changing who collects", () => {
  const book = async (roomNo: string, channelId: number, rate: number, arrival = "2026-12-20", departure = "2026-12-21") => {
    const b = await api("admin", "POST", "/hotel/reservations", { tableId: room[roomNo], guestName: `Guest ${roomNo}`, arrival, departure, adults: 1, rate, channelId, bookingRef: `X-${roomNo}` });
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    return b.body.id as number;
  };
  const checkIn = async (id: number) => { const c = await api("rec", "POST", `/hotel/reservations/${id}/check-in`, { idType: "citizenship", idNo: "CZ-1" }); expect(c.status, JSON.stringify(c.body)).toBe(200); return c.body.stayId as number; };
  const folio = async (id: number) => (await api("rec", "GET", `/hotel/reservations/${id}/folio`)).body;
  const patch = (who: string, id: number, b: any) => api(who, "PATCH", `/hotel/reservations/${id}`, b);
  const otaLine = async (id: number) => (await api("acct", "GET", "/hotel/platform-receivables")).body.groups.find((g: any) => g.payerName === "OTA Test")?.lines.find((l: any) => l.reservationId === id);
  let plain = 0, extras = 0, plainStay = 0, extrasStay = 0;

  it("no extras: the invoice records the OTA's share, the receptionist checks out, and Receivables shows it under the OTA", async () => {
    await at("2026-12-20T03:00:00Z");
    plain = await book("109", ch.ota, 5000);
    expect((await api("rec", "POST", `/hotel/reservations/${plain}/invoice`, {})).status).toBe(200);
    expect(await folio(plain)).toMatchObject({ invoiced: 5000, platformOwes: 5000, received: 0, due: 0 });
    plainStay = await checkIn(plain);
    extras = await book("110", ch.ota, 4000);
    extrasStay = await checkIn(extras);
    expect((await api("rec", "POST", `/hotel/reservations/${extras}/folio-lines`, { description: "Airport pickup", unitAmount: 1200, quantity: 1 })).status).toBe(201);
    await at("2026-12-21T03:00:00Z");
    const c = await api("rec", "POST", `/stays/${plainStay}/close`, {});
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    expect(await otaLine(plain)).toMatchObject({ owed: 5000, payerKind: "ota", onAccount: false });
  });
  it("with extras: only what the guest owes beyond the OTA's share blocks check-out", async () => {
    const inv = await api("rec", "POST", `/hotel/reservations/${extras}/invoice`, {});
    expect(inv.body.total).toBe(4000); // owner, 2026-12-11: the room invoice holds the nights only
    expect((await api("rec", "POST", `/stays/${extrasStay}/close`, {})).body.error).toMatch(/^Invoice the extras first: 1 charge is not invoiced yet/);
    expect((await api("rec", "POST", `/hotel/reservations/${extras}/invoice`, { extras: true })).body).toMatchObject({ total: 1200, vat: 0, channelName: null }); // VAT off: nothing added
    expect(await folio(extras)).toMatchObject({ invoiced: 5200, platformOwes: 4000, due: 1200 });
    const c = await api("rec", "POST", `/stays/${extrasStay}/close`, {});
    expect(c.status).toBe(400);
    expect(c.body.error).toMatch(/owes Rs\. 1,200\.00/);
    expect((await api("rec", "POST", `/hotel/reservations/${extras}/payments`, { kind: "payment", mode: "cash", amount: 1200 })).status).toBe(201);
    expect((await api("rec", "POST", `/stays/${extrasStay}/close`, {})).status).toBe(200);
    expect(await otaLine(extras)).toMatchObject({ owed: 4000 });
  });
  it("a hotel-collects booking takes no OTA collect line by hand", async () => {
    const id = await book("111", ch.hc, 3000, "2026-12-22", "2026-12-23");
    expect((await api("rec", "POST", `/hotel/reservations/${id}/payments`, { kind: "deposit", mode: "ota_collect", amount: 1000 })).body.error).toMatch(/hotel collects/);
  });
  it("confirmed, the guest has paid Sulimha: switching to the OTA collects is refused (the hotel collected)", async () => {
    const id = await book("112", ch.hc, 3000, "2026-12-22", "2026-12-23");
    expect((await api("rec", "POST", `/hotel/reservations/${id}/payments`, { kind: "deposit", mode: "cash", amount: 1000 })).status).toBe(201);
    const p = await patch("rec", id, { collectModel: "ota_collects" });
    expect(p.status).toBe(409);
    expect(p.body.error).toMatch(/paid Sulimha Rs\. 1,000\.00/);
    expect((await q(`SELECT collect_model FROM hotel_reservations WHERE id = ${id}`))[0].collect_model).toBe("hotel_collects");
  });
  it("checked in and invoiced: to the hotel collects voids the OTA's line; back to the OTA records it again", async () => {
    await at("2026-12-21T05:00:00Z");
    const b = await api("admin", "POST", "/hotel/reservations", { tableId: room["111"], guestName: "Guest X", arrival: "2026-12-21", departure: "2026-12-22", adults: 1, rate: 2000, channelId: ch.ota });
    const id = b.body.id as number;
    await checkIn(id);
    await api("rec", "POST", `/hotel/reservations/${id}/invoice`, {});
    expect(await folio(id)).toMatchObject({ platformOwes: 2000, due: 0 });
    expect((await patch("rec", id, { collectModel: "hotel_collects" })).status).toBe(200);
    expect(await folio(id)).toMatchObject({ collectModel: "hotel_collects", platformOwes: 0, received: 0, due: 2000 });
    expect((await q(`SELECT detail FROM hotel_reservation_events WHERE reservation_id = ${id} AND event = 'collect_model_changed'`))[0].detail).toMatchObject({ from: "ota_collects", to: "hotel_collects" });
    expect((await patch("rec", id, { collectModel: "ota_collects" })).status).toBe(200);
    expect(await folio(id)).toMatchObject({ collectModel: "ota_collects", platformOwes: 2000, received: 0, due: 0 });
  });
  it("only an OTA or agency booking can be collected by the OTA: refused on a direct booking, at booking and on a change", async () => {
    const make = await api("admin", "POST", "/hotel/reservations", { tableId: room["112"], guestName: "Guest D2", arrival: "2026-12-24", departure: "2026-12-25", adults: 1, rate: 2000, channelId: ch.direct, collectModel: "ota_collects" });
    expect(make.status).toBe(400);
    expect(make.body.error).toMatch(/Only a booking made through an OTA or an agency/);
    const id = await book("112", ch.direct, 2000, "2026-12-24", "2026-12-25");
    const p = await patch("rec", id, { collectModel: "ota_collects" });
    expect(p.status).toBe(400);
    expect(p.body.error).toMatch(/Only a booking made through an OTA or an agency/);
    expect((await q(`SELECT collect_model FROM hotel_reservations WHERE id = ${id}`))[0].collect_model).toBe("hotel_collects");
  });
  it("checked out: the admin only, with a reason, and never once a settlement or a commission is recorded", async () => {
    expect((await patch("rec", plain, { collectModel: "hotel_collects" })).status).toBe(403);
    expect((await patch("admin", plain, { collectModel: "hotel_collects" })).body.error).toMatch(/reason/);
    expect((await patch("admin", res.A, { collectModel: "hotel_collects", reason: "Booked as pay at hotel" })).body.error).toMatch(/settlement is already recorded/);
    expect((await patch("admin", res.H, { collectModel: "ota_collects", reason: "The OTA took the money" })).body.error).toMatch(/commission line is already recorded/);
    const ok = await patch("admin", plain, { collectModel: "hotel_collects", reason: "The guest was to pay at the hotel" });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(await folio(plain)).toMatchObject({ collectModel: "hotel_collects", platformOwes: 0, due: 5000 });
    expect(await otaLine(plain)).toBeUndefined();
    expect(await q(`SELECT amount::float AS amount, mode FROM hotel_commissions WHERE reservation_id = ${plain} AND status <> 'void'`)).toEqual([{ amount: 750, mode: "full_pay_bill_later" }]);
    await reconcile();
  });
});

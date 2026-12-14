// Editing a booking's guest name and channel (owner, 2026-12-14; lib/hotelBookingEdit.ts, PATCH /hotel/reservations/:id).
// PGlite + migrations 019, 032-034, 044-045 + the real routes.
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

import { usersTable, cafeTablesTable, hotelChannelsTable, loyaltyCustomersTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

const mig = (f: string) => readFileSync(fileURLToPath(new URL(`../../../../db/migrations/${f}`, import.meta.url)), "utf8");
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
const ids: Record<string, number> = {};
const room: Record<string, number> = {};
const ch: Record<string, number> = {};
const USERS = [["admin", "admin"], ["rec", "reception"], ["acct", "accountant"]];

async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  const type = r.headers.get("content-type") ?? "";
  return { status: r.status, body: type.includes("json") ? await r.json() : null as any };
}
const ok = async (who: string, method: string, path: string, body?: unknown) => { const r = await api(who, method, path, body); expect(r.status, `${method} ${path}: ${JSON.stringify(r.body)}`).toBeLessThan(300); return r.body; };
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
let n = 0;
const book = async (extra: Record<string, unknown> = {}) => {
  const roomNo = String(101 + (n++ % 11)); // 112 is kept for the in-house case
  const wave = Math.floor((n - 1) / 11) * 2;
  const arrival = `2026-12-${String(16 + wave).padStart(2, "0")}`, departure = `2026-12-${String(17 + wave).padStart(2, "0")}`;
  return (await ok("admin", "POST", "/hotel/reservations", { tableId: room[roomNo], guestName: `Guest ${n}`, arrival, departure, adults: 1, rate: 5000, channelId: ch.ota, ...extra })).id as number;
};
const patch = (who: string, id: number, body: Record<string, unknown>) => api(who, "PATCH", `/hotel/reservations/${id}`, body);
const view = (id: number) => ok("rec", "GET", `/hotel/reservations/${id}`);
const events = (id: number, event: string) => q(`SELECT detail, user_name FROM hotel_reservation_events WHERE reservation_id = ${id} AND event = '${event}' ORDER BY id`);
const audits = (action: string, id: number) => q(`SELECT username, detail FROM audit_log WHERE action = '${action}' AND ref = 'reservation:${id}' ORDER BY id`);

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  ctx = await freshDb();
  await ctx.client.exec(mig("019_hotel_guests.sql"));
  for (const [i, r] of ["101", "102", "103", "104", "105", "106", "107", "108", "109", "110", "111", "112"].entries())
    [{ id: room[r] }] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 100 + i, name: r, token: `t${r}`, isRoom: true }).returning();
  for (const f of ["032_hotel_reservations.sql", "033_ird_pack.sql", "034_hotel_folio.sql", "044_hotel_platform_settlements.sql", "045_hotel_usd_numbers_bundles.sql"]) await ctx.client.exec(mig(f));
  holder.db = ctx.db;
  for (const [username, role] of USERS) [{ id: ids[username] }] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
  [{ id: ch.ota }] = await ctx.db.insert(hotelChannelsTable).values({ code: "ota_t", name: "OTA Test", kind: "ota", collectModel: "hotel_collects", commissionPct: "15" }).returning();
  [{ id: ch.otaC }] = await ctx.db.insert(hotelChannelsTable).values({ code: "ota_c", name: "Collecting OTA", kind: "ota", collectModel: "ota_collects", commissionPct: "18" }).returning();
  [{ id: ch.agency }] = await ctx.db.insert(hotelChannelsTable).values({ code: "ag_t", name: "Agency Test", kind: "agency", collectModel: "hotel_collects", commissionPct: "10" }).returning();
  [{ id: ch.direct }] = await q("SELECT id FROM hotel_channels WHERE code = 'direct'");
  vi.setSystemTime(new Date("2026-12-15T03:00:00Z"));
  const { signToken } = await import("../lib/auth");
  for (const [username, role] of USERS) tokens[username] = signToken({ id: ids[username], username, role, tokenVersion: 0 });
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 240000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("the guest's name", () => {
  it("before any bill reception renames the guest: the booking, the event (old, new, who) and the audit log follow", async () => {
    const id = await book();
    expect((await patch("rec", id, { guestName: "  Ram Bahadur " })).status).toBe(200);
    expect((await view(id)).guestName).toBe("Ram Bahadur");
    expect((await events(id, "guest_renamed"))[0]).toMatchObject({ user_name: "rec", detail: { old: `Guest ${n}`, new: "Ram Bahadur" } });
    expect((await audits("hotel_guest_renamed", id))[0].username).toBe("rec");
    expect((await patch("rec", id, { guestName: "Ram Bahadur" })).status).toBe(200); // unchanged: nothing written
    expect(await events(id, "guest_renamed")).toHaveLength(1);
    expect((await patch("acct", id, { guestName: "Someone" })).status).toBe(403);
    expect((await patch("rec", id, { guestName: "  " })).status).toBe(400);
  });

  it("a guest record shared with another booking is not renamed: this booking moves to a new guest, the other keeps its name", async () => {
    const a = await book({ guestName: "Sita", phone: "9800000001" });
    const b = await book({ guestName: "Sita", phone: "9800000001" });
    expect((await view(a)).customerId).toBe((await view(b)).customerId);
    await ok("rec", "PATCH", `/hotel/reservations/${b}`, { guestName: "Gita" });
    expect((await view(a)).guestName).toBe("Sita");
    const vb = await view(b);
    expect(vb.guestName).toBe("Gita");
    expect(vb.customerId).not.toBe((await view(a)).customerId);
    expect((await events(b, "guest_renamed"))[0].detail).toMatchObject({ old: "Sita", new: "Gita", oldCustomerId: (await view(a)).customerId, newCustomerId: vb.customerId });
  });

  it("a loyalty member is renamed on the Loyalty page only", async () => {
    const [m] = await ctx.db.insert(loyaltyCustomersTable).values({ name: "Member Hari", phone: "9811111111", email: "h@x.np", kind: "member" }).returning();
    const id = await book({ customerId: m.id });
    const r = await patch("rec", id, { guestName: "Hari K" });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/Loyalty page/);
  });

  it("after a bill: reception is refused, the admin needs a reason; the issued invoice keeps the old name, the next bill and the Bills panel take the new one", async () => {
    const id = await book({ guestName: "Old Name" });
    await ok("rec", "POST", `/hotel/reservations/${id}/invoice`, {});
    expect((await view(id)).invoiceCount).toBe(1);
    const r1 = await patch("rec", id, { guestName: "New Name" });
    expect(r1.status).toBe(403);
    expect(r1.body.error).toMatch(/issued invoices keep the old name/);
    expect((await patch("admin", id, { guestName: "New Name" })).status).toBe(400);
    expect((await patch("admin", id, { guestName: "New Name", reason: "passport spelling" })).status).toBe(200);
    expect((await q(`SELECT buyer_name FROM hotel_invoices WHERE reservation_id = ${id}`)).map(x => x.buyer_name)).toEqual(["Old Name"]);
    expect((await ok("rec", "GET", `/hotel/reservations/${id}/folio`)).guestName).toBe("New Name");
    await ok("rec", "POST", `/hotel/reservations/${id}/folio-lines`, { description: "Laundry", unitAmount: 300, quantity: 1 });
    await ok("rec", "POST", `/hotel/reservations/${id}/invoice`, { extras: true });
    expect((await q(`SELECT buyer_name FROM hotel_invoices WHERE reservation_id = ${id} ORDER BY id`)).map(x => x.buyer_name)).toEqual(["Old Name", "New Name"]);
    expect((await events(id, "guest_renamed"))[0]).toMatchObject({ user_name: "admin", detail: { old: "Old Name", new: "New Name", reason: "passport spelling" } });
    expect((await audits("hotel_guest_renamed", id))[0].detail).toMatch(/passport spelling/);
  });

  it("a checked-in guest's stay follows; a checked-out booking cannot be renamed", async () => {
    vi.setSystemTime(new Date("2026-12-15T03:00:00Z"));
    const id = (await ok("admin", "POST", "/hotel/reservations", { tableId: room["112"], guestName: "In House", arrival: "2026-12-15", departure: "2026-12-16", adults: 1, rate: 5000, channelId: ch.ota })).id;
    const { stayId } = await ok("rec", "POST", `/hotel/reservations/${id}/check-in`, { idType: "citizenship", idNo: "CZ-9" });
    await ok("rec", "PATCH", `/hotel/reservations/${id}`, { guestName: "In House Fixed" });
    expect((await q(`SELECT c.name FROM room_stays s JOIN loyalty_customers c ON c.id = s.customer_id WHERE s.id = ${stayId}`))[0].name).toBe("In House Fixed");
    expect((await q(`SELECT count(*)::int AS n FROM stay_events WHERE stay_id = ${stayId} AND detail->>'field' = 'guestName'`))[0].n).toBe(1);
    await ctx.client.query(`UPDATE hotel_reservations SET status = 'checked_out' WHERE id = ${id}`);
    expect((await patch("admin", id, { guestName: "Too Late" })).status).toBe(400);
  });
});

describe("the channel", () => {
  it("reception moves a booking to another OTA: its who-collects and commission %; event and audit log; the currency stays", async () => {
    const id = await book({ currency: "USD", rate: 50 });
    const r = await patch("rec", id, { channelId: ch.otaC, collectModel: "hotel_collects", commissionPct: "15" }); // the form's old values are ignored
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ channelId: ch.otaC, channelName: "Collecting OTA", collectModel: "ota_collects", commissionPct: "18.00", currency: "USD" });
    expect((await events(id, "channel_changed"))[0]).toMatchObject({ user_name: "rec", detail: { old: "OTA Test", new: "Collecting OTA", collectModel: { old: "hotel_collects", new: "ota_collects" } } });
    expect((await audits("hotel_channel_changed", id))[0].detail).toMatch(/OTA Test -> Collecting OTA/);
  });

  it("a commission % typed on the booking stays; a direct channel is always the hotel collects", async () => {
    const id = await book({ commissionPct: 20 });
    const r = await ok("rec", "PATCH", `/hotel/reservations/${id}`, { channelId: ch.agency });
    expect(r).toMatchObject({ commissionPct: "20.00", collectModel: "hotel_collects" });
    const id2 = await book({ channelId: ch.otaC });
    expect((await ok("admin", "PATCH", `/hotel/reservations/${id2}`, { channelId: ch.direct })).collectModel).toBe("hotel_collects");
  });

  it("refused with what blocks it: a bill, an amount owed by a payer, a commission, a settlement", async () => {
    const block = async (setup: (id: number) => Promise<unknown>, words: RegExp) => {
      const id = await book();
      await setup(id);
      const r = await patch("rec", id, { channelId: ch.agency });
      expect(r.status).toBe(409);
      expect(r.body.error).toMatch(words);
      expect((await view(id)).channelId).toBe(ch.ota);
    };
    await block(id => ok("rec", "POST", `/hotel/reservations/${id}/invoice`, {}), /a bill is issued/);
    await block(id => q(`INSERT INTO hotel_payments (reservation_id, kind, mode, day, amount, payer_kind, payer_name, due_day, reason, created_by) VALUES (${id}, 'payment', 'on_account', '2026-12-15', 100, 'company', 'Acme', '2026-12-30', 'test', 'admin')`), /owed by a payer/);
    await block(id => q(`INSERT INTO hotel_commissions (reservation_id, channel_id, month, amount, mode, due_day, created_by) VALUES (${id}, ${ch.ota}, '2026-12', 750, 'full_pay_bill_later', '2027-01-15', 'admin')`), /a commission is recorded/);
    await block(async id => {
      const [s] = await q(`INSERT INTO hotel_platform_settlements (channel_id, received_as, bank, day, amount_received, created_by) VALUES (${ch.ota}, 'full', 'nabil', '2026-12-15', 100, 'admin') RETURNING id`);
      await q(`INSERT INTO hotel_platform_settlement_lines (settlement_id, reservation_id, booking_amount) VALUES (${s.id}, ${id}, 100)`);
    }, /a settlement is recorded/);
  });

  it("a booking imported from the platform's calendar keeps its channel", async () => {
    const id = await book();
    await q(`UPDATE hotel_reservations SET source = 'ical' WHERE id = ${id}`);
    const r = await patch("rec", id, { channelId: ch.agency });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/platform's calendar/);
  });

  it("the new channel's reference must not already be entered (same duplicate check)", async () => {
    await book({ channelId: ch.agency, bookingRef: "AG-1" });
    const id = await book({ bookingRef: "AG-1" });
    const r = await patch("rec", id, { channelId: ch.agency });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/AG-1 is already entered/);
  });

  it("to a channel where the OTA collects, refused while the guest has paid Sulimha", async () => {
    const id = await book();
    await ok("rec", "POST", `/hotel/reservations/${id}/payments`, { kind: "deposit", mode: "cash", amount: 1000 });
    const r = await patch("rec", id, { channelId: ch.otaC });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/has paid Sulimha/);
  });

  it("to direct with a rate that differs from the rate table: the admin only (the H1 rate rule)", async () => {
    const id = await book();
    expect((await patch("rec", id, { channelId: ch.direct })).status).toBe(403);
    expect((await patch("admin", id, { channelId: ch.direct })).status).toBe(200);
  });
});

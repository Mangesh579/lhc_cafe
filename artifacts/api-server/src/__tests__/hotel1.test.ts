// Step 10 H1 (docs/specs/step10-hotel.md v2): reservations, double booking, the open-stay backfill and overstays, check-in and
// check-out through the existing stay, housekeeping by reception, blocks, walk-ins, the pax cap, rates, roles and the NRB USD
// rate. PGlite + migrations 019 and 032 + the real routes. Today is 2026-12-05 (Nepal).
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

import { eq, sql } from "drizzle-orm";
import { usersTable, cafeTablesTable, loyaltyCustomersTable, roomStaysTable, hotelReservationsTable, hotelRoomNightsTable, hotelRoomsTable, hotelRoomStatusLogTable, stayEventsTable, fxRatesTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";
import { statusChange, paxProblem, pickRate, nightsOf, addDays } from "../lib/hotel";
import { parseNrb, rateOn, usdToNpr, fxDeps } from "../lib/fx";

const mig = (f: string) => readFileSync(fileURLToPath(new URL(`../../../../db/migrations/${f}`, import.meta.url)), "utf8");
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
const room: Record<string, number> = {};
let stay201 = 0, stay202 = 0;

async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
const book = (who: string, name: string, arrival: string, departure: string, extra: Record<string, unknown> = {}) =>
  api(who, "POST", "/hotel/reservations", { tableId: room[name], guestName: `Guest ${name} ${arrival}`, arrival, departure, adults: 1, ...extra });
const walkIn = (who: string, name: string, extra: Record<string, unknown> = {}) =>
  api(who, "POST", "/stays", { idType: "citizenship", idNo: "CZ-1", tableId: room[name], guestName: `Walk-in ${name}`, adults: 1, children: 0, breakfastIncluded: true, checkIn: "2026-12-05", checkOut: "2026-12-07", ...extra });
const nightsOfRes = async (id: number) => (await ctx.db.select().from(hotelRoomNightsTable).where(eq(hotelRoomNightsTable.reservationId, id)).orderBy(hotelRoomNightsTable.night)) as any[];
const status = async (name: string) => (await ctx.db.select().from(hotelRoomsTable).where(eq(hotelRoomsTable.tableId, room[name])))[0]?.status;
const count = async (q: any) => Number(((await ctx.db.execute(q)) as any).rows[0].n);

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-05T03:00:00Z"));
  ctx = await freshDb();
  await ctx.client.exec(mig("019_hotel_guests.sql"));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const [username, role] of [["admin", "admin"], ["sup", "supervisor"], ["rec", "reception"], ["acct", "accountant"], ["staff", "staff"]]) {
    const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
    tokens[username] = signToken({ id: u.id, username, role, tokenVersion: 0 });
  }
  for (const [i, n] of ["103", "104", "105", "106", "201", "202", "203", "301", "302", "303", "401", "402"].entries())
    [{ id: room[n] }] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 100 + i, name: n, token: `t${n}`, isRoom: true }).returning();
  await ctx.db.insert(cafeTablesTable).values({ tableNumber: 1, name: "Hall", token: "thall" });
  // two stays open before step 10: 201 in house until 12-08, 202 overstaying (expected out 12-04)
  const [g1] = await ctx.db.insert(loyaltyCustomersTable).values({ name: "Old Guest", phone: null, email: null, kind: "hotel_guest" }).returning();
  const [g2] = await ctx.db.insert(loyaltyCustomersTable).values({ name: "Late Guest", phone: null, email: null, kind: "hotel_guest" }).returning();
  [{ id: stay201 }] = await ctx.db.insert(roomStaysTable).values({ tableId: room["201"], customerId: g1.id, adults: 2, checkIn: "2026-12-03", checkOut: "2026-12-08", createdBy: "rec" }).returning();
  [{ id: stay202 }] = await ctx.db.insert(roomStaysTable).values({ tableId: room["202"], customerId: g2.id, adults: 1, checkIn: "2026-12-01", checkOut: "2026-12-04", createdBy: "rec" }).returning();
  await ctx.client.exec(mig("032_hotel_reservations.sql"));
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 180000);

afterAll(async () => {
  await new Promise(r => server?.close(r));
  await ctx?.client.close();
  vi.useRealTimers();
});

describe("pure rules", () => {
  it("housekeeping: Dirty → Start → Done → Ready; never Ready straight from Dirty; Occupied only by check-in/out; out of order is the admin's", () => {
    // Build 15: what the person may do (Housekeeping "Start, finish and mark rooms ready"; Hotel settings "Out of order")
    const desk = { clean: true, outOfOrder: false }, admin = { clean: true, outOfOrder: true }, none = { clean: false, outOfOrder: false };
    expect(statusChange("dirty", "cleaning", desk, null)).toBeNull();
    expect(statusChange("cleaning", "cleaned", desk, null)).toBeNull();
    expect(statusChange("cleaned", "ready", desk, null)).toBeNull();
    expect(statusChange("dirty", "ready", desk, null)).toMatch(/cannot go straight/);
    expect(statusChange("ready", "occupied", admin, null)).toMatch(/check-in/);
    expect(statusChange("occupied", "dirty", admin, null)).toMatch(/check-out/);
    expect(statusChange("ready", "out_of_order", desk, "leak")).toMatch(/Only the admin/);
    expect(statusChange("ready", "out_of_order", admin, null)).toMatch(/reason/);
    expect(statusChange("out_of_order", "ready", admin, null)).toMatch(/Dirty first/);
    expect(statusChange("dirty", "cleaning", none, null)).toMatch(/Start, finish and mark rooms ready/);
  });
  it("pax cap with the admin's extra bed; a season wins over the base rate; nights are [arrival, departure)", () => {
    expect(paxProblem(2, 1, 2, false)).toMatch(/takes 2 guests/);
    expect(paxProblem(2, 1, 2, true)).toBeNull();
    expect(paxProblem(9, 0, null, false)).toBeNull();
    const rates = [{ seasonId: null, currency: "NPR", rate: "5000", includesVat: true }, { seasonId: 7, currency: "NPR", rate: "6500.5", includesVat: true }, { seasonId: null, currency: "USD", rate: "45", includesVat: false }];
    const seasons = [{ id: 7, fromDate: "2026-12-20", toDate: "2027-01-05" }];
    expect(pickRate(rates, seasons, "2026-12-19", "NPR")).toEqual({ rate: 5000, includesVat: true });
    expect(pickRate(rates, seasons, "2026-12-20", "NPR")).toEqual({ rate: 6500.5, includesVat: true });
    expect(pickRate(rates, seasons, "2026-12-20", "USD")).toEqual({ rate: 45, includesVat: false });
    expect(nightsOf("2026-12-30", "2027-01-02")).toEqual(["2026-12-30", "2026-12-31", "2027-01-01"]);
    expect(addDays("2027-02-28", 1)).toBe("2027-03-01");
  });
  it("USD: NRB's answer per unit, the selling rate converts, a missing day carries the latest earlier rate", () => {
    const json = { data: { payload: [
      { date: "2026-12-04", rates: [{ currency: { iso3: "INR", unit: 100 }, buy: "160.00", sell: "160.15" }, { currency: { iso3: "USD", unit: 1 }, buy: "135.90", sell: "136.50" }] },
      { date: "2026-12-05", rates: [{ currency: { iso3: "JPY", unit: 10 }, buy: "9.1", sell: "9.2" }] },
      { date: "bad", rates: [{ currency: { iso3: "USD", unit: 1 }, buy: "1", sell: "1" }] },
    ] } };
    expect(parseNrb(json)).toEqual([{ day: "2026-12-04", buy: 135.9, sell: 136.5 }]);
    expect(parseNrb({ data: { payload: [{ date: "2026-12-04", rates: [{ currency: { iso3: "USD", unit: 10 }, buy: "1359", sell: "1365" }] }] } })[0].sell).toBe(136.5);
    expect(parseNrb(null)).toEqual([]);
    const rows = [{ day: "2026-12-02", sell: "136.10" }, { day: "2026-12-04", sell: "136.50" }];
    expect(rateOn(rows, "2026-12-04")).toEqual({ sell: 136.5, day: "2026-12-04", carriedFrom: null });
    expect(rateOn(rows, "2026-12-06")).toEqual({ sell: 136.5, day: "2026-12-06", carriedFrom: "2026-12-04" }); // weekend: carried
    expect(rateOn(rows, "2026-12-01")).toBeNull();
    expect(usdToNpr(120, 136.5)).toBe(16380);
    expect(usdToNpr(33.33, 136.5)).toBe(4549.55);
  });
});

describe("migration 032", () => {
  it("seeds the six types on the 12 rooms, starts rooms Occupied or Ready, seeds 7 channels and the settings; a second run changes nothing", async () => {
    const before = await count(sql`SELECT (SELECT count(*) FROM hotel_room_types) + (SELECT count(*) FROM hotel_rooms) * 100 + (SELECT count(*) FROM hotel_reservations) * 10000 + (SELECT count(*) FROM hotel_room_nights) * 1000000 + (SELECT count(*) FROM hotel_channels) * 100000000 + (SELECT count(*) FROM hotel_room_status_log) * 10000000000 AS n`);
    await ctx.client.exec(mig("032_hotel_reservations.sql"));
    const after = await count(sql`SELECT (SELECT count(*) FROM hotel_room_types) + (SELECT count(*) FROM hotel_rooms) * 100 + (SELECT count(*) FROM hotel_reservations) * 10000 + (SELECT count(*) FROM hotel_room_nights) * 1000000 + (SELECT count(*) FROM hotel_channels) * 100000000 + (SELECT count(*) FROM hotel_room_status_log) * 10000000000 AS n`);
    expect(after).toBe(before);
    const setup = await api("rec", "GET", "/hotel/setup");
    expect(setup.status).toBe(200);
    expect(setup.body.types.map((t: any) => `${t.name}:${t.pax}`)).toEqual(["Heritage Twin:2", "Heritage Queen Deluxe:2", "Heritage Family Room:3", "Heritage Deluxe Room (king):2", "Durbar Suite:2", "Legendary Suite:2"]);
    const typeOf = (n: string) => setup.body.types.find((t: any) => t.id === setup.body.rooms.find((r: any) => r.name === n).roomTypeId)?.name;
    expect([typeOf("103"), typeOf("104"), typeOf("303"), typeOf("302"), typeOf("401"), typeOf("402")]).toEqual(["Heritage Twin", "Heritage Queen Deluxe", "Heritage Family Room", "Heritage Deluxe Room (king)", "Durbar Suite", "Legendary Suite"]);
    expect(setup.body.rooms.every((r: any) => r.roomTypeId)).toBe(true);
    expect(await status("201")).toBe("occupied");
    expect(await status("202")).toBe("occupied");
    expect(await status("103")).toBe("ready");
    expect(setup.body.channels.map((c: any) => c.code)).toEqual(["direct", "walk_in", "booking", "agoda", "expedia", "trip", "airbnb"]);
    expect(setup.body.settings).toMatchObject({ checkInTime: "13:00", checkOutTime: "12:00", cleanBeforeCheckIn: true, sulimhaAddress: "Sulimha-16, Pimbahal, Patan, Nepal", sulimhaPan: null, sulimhaBooksStart: "2027-01-15" });
  });

  it("every stay open before step 10 gets a checked-in reservation with its nights (at least one), linked both ways", async () => {
    const [s1] = await ctx.db.select().from(roomStaysTable).where(eq(roomStaysTable.id, stay201));
    const [s2] = await ctx.db.select().from(roomStaysTable).where(eq(roomStaysTable.id, stay202));
    expect(s1.reservationId).toBeTruthy();
    const [r1] = await ctx.db.select().from(hotelReservationsTable).where(eq(hotelReservationsTable.id, s1.reservationId));
    expect(r1).toMatchObject({ status: "checked_in", stayId: stay201, backfilled: true, arrival: "2026-12-03", departure: "2026-12-08", adults: 2 });
    expect((await nightsOfRes(r1.id)).map(n => n.night)).toEqual(["2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07"]);
    expect((await nightsOfRes(s2.reservationId)).map(n => n.night)).toEqual(["2026-12-01", "2026-12-02", "2026-12-03"]);
  });
});

describe("the backfill and overstays keep rooms blocked", () => {
  it("an in-house guest's room (201) is not available and cannot be booked on their nights", async () => {
    const av = await api("rec", "GET", "/hotel/availability?from=2026-12-06&to=2026-12-07");
    expect(av.body.rooms.find((r: any) => r.name === "201").free).toBe(false);
    const r = await book("rec", "201", "2026-12-06", "2026-12-07");
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/Room 201 still has Old Guest in house/);
  });

  it("an overstay (202, expected out yesterday) still blocks tonight and shows on the calendar; next week is bookable", async () => {
    const av = await api("rec", "GET", "/hotel/availability?from=2026-12-05&to=2026-12-06");
    const r202 = av.body.rooms.find((r: any) => r.name === "202");
    expect(r202.free).toBe(false);
    expect(r202.inHouse).toMatchObject({ guest: "Late Guest", overstay: true });
    const tonight = await book("rec", "202", "2026-12-05", "2026-12-06");
    expect(tonight.status).toBe(409);
    expect(tonight.body.error).toMatch(/overstaying/);
    const cal = await api("rec", "GET", "/hotel/calendar?from=2026-12-01&days=14");
    expect(cal.body.overstays).toEqual([expect.objectContaining({ stayId: stay202, guest: "Late Guest", since: "2026-12-04" })]);
    const today = await api("rec", "GET", "/hotel/today");
    expect(today.body.overstays.map((r: any) => r.room)).toEqual(["202"]);
    expect((await book("rec", "202", "2026-12-10", "2026-12-12")).status).toBe(201);
  });
});

describe("double booking is refused by the database", () => {
  it("a second booking on a booked night gets 409 naming the first; two at the same moment: one wins", async () => {
    const a = await book("rec", "103", "2026-12-10", "2026-12-12");
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect(a.body).toMatchObject({ status: "confirmed", room: "103", channelName: "Direct" });
    expect(a.body.nights.map((n: any) => n.night)).toEqual(["2026-12-10", "2026-12-11"]);
    const b = await book("rec", "103", "2026-12-11", "2026-12-13");
    expect(b.status).toBe(409);
    expect(b.body).toMatchObject({ reservationId: a.body.id, conflictNight: "2026-12-11" });
    expect((await book("rec", "103", "2026-12-12", "2026-12-13")).status).toBe(201); // departure day is free
    const both = await Promise.all([book("rec", "105", "2026-12-20", "2026-12-22"), book("sup", "105", "2026-12-21", "2026-12-23")]);
    expect(both.map(x => x.status).sort()).toEqual([201, 409]);
    expect(await count(sql`SELECT count(*)::int AS n FROM hotel_room_nights WHERE table_id = ${room["105"]} AND night BETWEEN '2026-12-20' AND '2026-12-22'`)).toBe(2);
  });

  it("the unique index itself refuses a second row for a room and night", async () => {
    const [n] = await ctx.db.select().from(hotelRoomNightsTable).where(eq(hotelRoomNightsTable.tableId, room["103"])).limit(1);
    await expect(ctx.db.insert(hotelRoomNightsTable).values({ tableId: n.tableId, night: n.night, kind: "block", blockId: 999 })).rejects.toThrow();
  });

  it("a block cannot overlap a booking, and a booking cannot take a blocked night (admin only)", async () => {
    expect((await api("rec", "POST", "/hotel/blocks", { tableId: room["103"], from: "2026-12-11", to: "2026-12-12", reason: "paint" })).status).toBe(403);
    const clash = await api("admin", "POST", "/hotel/blocks", { tableId: room["103"], from: "2026-12-11", to: "2026-12-12", reason: "paint" });
    expect(clash.status).toBe(409);
    const blk = await api("admin", "POST", "/hotel/blocks", { tableId: room["104"], from: "2026-12-15", to: "2026-12-17", reason: "bathroom repair" });
    expect(blk.status, JSON.stringify(blk.body)).toBe(201);
    const r = await book("rec", "104", "2026-12-16", "2026-12-18");
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/blocked/);
    expect((await api("admin", "POST", `/hotel/blocks/${blk.body.id}/release`)).status).toBe(200);
    expect((await book("rec", "104", "2026-12-16", "2026-12-18")).status).toBe(201);
  });

  it("new dates and a move keep the index: a clash is refused and nothing changes; a free room takes every night", async () => {
    const x = await book("rec", "106", "2026-12-10", "2026-12-12");
    const d = await api("rec", "POST", `/hotel/reservations/${x.body.id}/dates`, { arrival: "2026-12-11", departure: "2026-12-14" });
    expect(d.status, JSON.stringify(d.body)).toBe(200);
    expect(d.body.nights.map((n: any) => n.night)).toEqual(["2026-12-11", "2026-12-12", "2026-12-13"]);
    const clash = await api("rec", "POST", `/hotel/reservations/${x.body.id}/move`, { tableId: room["103"] }); // 103 is booked 12-11
    expect(clash.status).toBe(409);
    expect((await nightsOfRes(x.body.id)).every(n => n.tableId === room["106"])).toBe(true);
    const ok = await api("rec", "POST", `/hotel/reservations/${x.body.id}/move`, { tableId: room["105"] });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.room).toBe("105");
    expect((await nightsOfRes(x.body.id)).map(n => `${n.tableId === room["105"]}:${n.night}`)).toEqual(["true:2026-12-11", "true:2026-12-12", "true:2026-12-13"]);
    expect(ok.body.events.map((e: any) => e.event)).toEqual(["created", "dates_changed", "moved"]);
  });
});

describe("check-in and check-out through the existing stay; housekeeping by reception", () => {
  let resId = 0, stayId = 0;
  it("check-in opens the stay with the reservation id, writes 'opened', and the room is Occupied", async () => {
    const r = await book("rec", "301", "2026-12-05", "2026-12-07", { adults: 2, breakfastIncluded: true, phone: "9812345678" });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    resId = r.body.id;
    const c = await api("rec", "POST", `/hotel/reservations/${resId}/check-in`, { idType: "citizenship", idNo: "CZ-1" });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    stayId = c.body.stayId;
    expect(c.body.status).toBe("checked_in");
    const [s] = await ctx.db.select().from(roomStaysTable).where(eq(roomStaysTable.id, stayId));
    expect(s).toMatchObject({ reservationId: resId, tableId: room["301"], adults: 2, checkIn: "2026-12-05", checkOut: "2026-12-07", status: "open" });
    const [ev] = await ctx.db.select().from(stayEventsTable).where(eq(stayEventsTable.stayId, stayId));
    expect(ev).toMatchObject({ event: "opened" });
    expect((ev.detail as any).reservationId).toBe(resId);
    expect(await status("301")).toBe("occupied");
    expect((await api("rec", "GET", "/stays/rooms")).body.rooms.find((x: any) => x.name === "301")).toMatchObject({ stay: { id: stayId }, housekeeping: { status: "occupied", typeName: "Durbar Suite" } });
  });

  it("extending from the Rooms view moves the reservation's nights too", async () => {
    const p = await api("rec", "PATCH", `/stays/${stayId}`, { checkOut: "2026-12-09" });
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    expect((await nightsOfRes(resId)).map(n => n.night)).toEqual(["2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08"]);
    await book("rec", "302", "2026-12-09", "2026-12-11"); // unrelated
    const blocker = await book("rec", "301", "2026-12-10", "2026-12-11");
    expect(blocker.status).toBe(201);
    const clash = await api("rec", "PATCH", `/stays/${stayId}`, { checkOut: "2026-12-11" });
    expect(clash.status).toBe(409);
    expect((await ctx.db.select().from(roomStaysTable).where(eq(roomStaysTable.id, stayId)))[0].checkOut).toBe("2026-12-09"); // nothing saved
  });

  it("check-out: the reservation is checked out, tonight onwards is released, and the room is Dirty (never Ready by itself)", async () => {
    const c = await api("rec", "POST", `/stays/${stayId}/close`, {});
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    const [r] = await ctx.db.select().from(hotelReservationsTable).where(eq(hotelReservationsTable.id, resId));
    expect(r).toMatchObject({ status: "checked_out", departure: "2026-12-06" });
    expect(await nightsOfRes(resId)).toEqual([]); // arrived today, left today: no night kept
    expect(await status("301")).toBe("dirty");
    expect((await api("rec", "GET", "/hotel/today")).body.roomsToClean.map((x: any) => x.name)).toContain("301");
  });

  it("a Dirty room refuses reception's check-in; reception cleans it Start → Done → Ready, each logged with who and when", async () => {
    const w = await walkIn("rec", "301");
    expect(w.status).toBe(400);
    expect(w.body).toMatchObject({ needsOverride: true, roomStatus: "dirty" });
    expect((await api("rec", "POST", `/hotel/rooms/${room["301"]}/status`, { to: "ready" })).status).toBe(400);
    for (const to of ["cleaning", "cleaned", "ready"]) {
      const s = await api("rec", "POST", `/hotel/rooms/${room["301"]}/status`, { to });
      expect(s.status, JSON.stringify(s.body)).toBe(200);
    }
    const log = await ctx.db.select().from(hotelRoomStatusLogTable).where(eq(hotelRoomStatusLogTable.tableId, room["301"])).orderBy(hotelRoomStatusLogTable.id);
    expect(log.map((l: any) => `${l.fromStatus ?? "-"}>${l.toStatus}:${l.userName}`)).toEqual(["->ready:migration 032", "ready>occupied:rec", "occupied>dirty:rec", "dirty>cleaning:rec", "cleaning>cleaned:rec", "cleaned>ready:rec"]);
    expect(log.every((l: any) => l.createdAt)).toBe(true);
    expect((await walkIn("rec", "301", { checkOut: "2026-12-06" })).status).toBe(201);
  });

  it("check-in to a Dirty room: reception never; a supervisor needs a reason, which is logged", async () => {
    const s = (await api("rec", "GET", "/stays/rooms")).body.rooms.find((x: any) => x.name === "301").stay;
    expect((await api("rec", "POST", `/stays/${s.id}/close`, {})).status).toBe(200);
    expect(await status("301")).toBe("dirty");
    expect((await walkIn("sup", "301")).body).toMatchObject({ needsOverride: true });
    const ok = await walkIn("sup", "301", { overrideReason: "guest waiting, room inspected by me" });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    const [last] = await ctx.db.select().from(hotelRoomStatusLogTable).where(eq(hotelRoomStatusLogTable.tableId, room["301"])).orderBy(sql`id DESC`).limit(1);
    expect(last).toMatchObject({ fromStatus: "dirty", toStatus: "occupied", userName: "sup" });
    expect(last.reason).toMatch(/override: guest waiting/);
  });

  it("a stay cancelled as a mistake: the walk-in is cancelled with its nights and the room goes back to its status before check-in", async () => {
    const s = (await api("rec", "GET", "/stays/rooms")).body.rooms.find((x: any) => x.name === "301").stay;
    const c = await api("rec", "POST", `/stays/${s.id}/cancel`, { reason: "wrong room" });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    expect(await status("301")).toBe("dirty"); // it was Dirty when the supervisor checked in
    const [r] = await ctx.db.select().from(hotelReservationsTable).where(eq(hotelReservationsTable.id, s.reservationId));
    expect(r.status).toBe("cancelled");
    expect(await nightsOfRes(r.id)).toEqual([]);
  });

  it("a booking checked in by mistake goes back to Confirmed with its nights", async () => {
    const r = await book("rec", "401", "2026-12-05", "2026-12-07");
    const c = await api("rec", "POST", `/hotel/reservations/${r.body.id}/check-in`, { idType: "citizenship", idNo: "CZ-1" });
    expect(c.status).toBe(200);
    expect((await api("rec", "POST", `/stays/${c.body.stayId}/cancel`, { reason: "guest is in 402 actually" })).status).toBe(200);
    const after = await api("rec", "GET", `/hotel/reservations/${r.body.id}`);
    expect(after.body).toMatchObject({ status: "confirmed", stayId: null });
    expect(after.body.nights).toHaveLength(2);
    expect(await status("401")).toBe("ready");
  });
});

describe("walk-ins", () => {
  it("a walk-in is one transaction: a refused one leaves no stay, reservation, nights or guest", async () => {
    await book("rec", "303", "2026-12-06", "2026-12-07"); // tomorrow is booked
    const counts = async () => count(sql`SELECT (SELECT count(*) FROM room_stays) * 1000000 + (SELECT count(*) FROM hotel_reservations) * 1000 + (SELECT count(*) FROM loyalty_customers) AS n`);
    const before = await counts();
    const clash = await walkIn("rec", "303", { guestName: "Nobody Saved" });
    expect(clash.status).toBe(409);
    const tooMany = await walkIn("rec", "203", { guestName: "Big Family", adults: 4 });
    expect(tooMany.status).toBe(400);
    expect(tooMany.body.error).toMatch(/takes 3 guests/);
    expect(await counts()).toBe(before);
    expect((await ctx.db.select().from(roomStaysTable).where(eq(roomStaysTable.tableId, room["303"]))).length).toBe(0);
  });

  it("a walk-in writes a checked-in Walk-in reservation and its nights; the admin may allow an extra bed", async () => {
    const w = await walkIn("admin", "203", { guestName: "Big Family", adults: 4, extraBed: true });
    expect(w.status, JSON.stringify(w.body)).toBe(201);
    const r = await api("rec", "GET", `/hotel/reservations/${w.body.reservationId}`);
    expect(r.body).toMatchObject({ status: "checked_in", stayId: w.body.id, channelName: "Walk-in", extraBed: true, arrival: "2026-12-05", departure: "2026-12-07" });
    expect(r.body.nights.map((n: any) => n.night)).toEqual(["2026-12-05", "2026-12-06"]);
    expect(await status("203")).toBe("occupied");
  });

  it("the pax cap applies to bookings too", async () => {
    const r = await book("rec", "106", "2026-12-25", "2026-12-26", { adults: 2, children: 1 });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/takes 2 guests/);
    expect((await book("rec", "106", "2026-12-25", "2026-12-26", { adults: 2, children: 1, extraBed: true })).status).toBe(403);
    expect((await book("admin", "106", "2026-12-25", "2026-12-26", { adults: 2, children: 1, extraBed: true })).status).toBe(201);
  });
});

describe("channels, rates, cancel and no-show", () => {
  it("an OTA booking's reference is optional (owner, 2026-12-07); one that is entered is unique per channel", async () => {
    const setup = (await api("rec", "GET", "/hotel/setup")).body;
    const agoda = setup.channels.find((c: any) => c.code === "agoda").id, booking = setup.channels.find((c: any) => c.code === "booking").id;
    const none = await book("rec", "402", "2026-12-28", "2026-12-29", { channelId: agoda });
    expect(none.status, JSON.stringify(none.body)).toBe(201);
    expect(none.body.bookingRef).toBeNull();
    const a = await book("rec", "402", "2026-12-20", "2026-12-21", { channelId: agoda, bookingRef: "AG-1001", rate: 4200 });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect(a.body).toMatchObject({ channelName: "Agoda", bookingRef: "AG-1001", collectModel: "hotel_collects" });
    expect(a.body.nights[0].rate).toBe(4200);
    const dup = await book("rec", "402", "2026-12-24", "2026-12-25", { channelId: agoda, bookingRef: "AG-1001" });
    expect(dup.status).toBe(409);
    expect(dup.body.error).toMatch(/AG-1001 is already entered/);
    expect((await book("rec", "402", "2026-12-24", "2026-12-25", { channelId: booking, bookingRef: "AG-1001" })).status).toBe(201);
  });

  it("the rate table fills each night; a different rate on a direct booking needs the admin", async () => {
    const setup = (await api("admin", "GET", "/hotel/setup")).body;
    const twin = setup.types.find((t: any) => t.name === "Heritage Twin").id;
    expect((await api("rec", "POST", "/hotel/rates", { roomTypeId: twin, currency: "NPR", rate: 5000 })).status).toBe(403);
    expect((await api("admin", "POST", "/hotel/rates", { roomTypeId: twin, currency: "NPR", rate: 5000 })).status).toBe(201);
    const r = await book("rec", "106", "2026-12-27", "2026-12-29");
    expect(r.body.nights.map((n: any) => `${n.rate}:${n.includesVat}`)).toEqual(["5000:true", "5000:true"]);
    expect((await book("rec", "106", "2026-12-29", "2026-12-30", { rate: 4500 })).status).toBe(403);
    const adm = await book("admin", "106", "2026-12-29", "2026-12-30", { rate: 4500 });
    expect(adm.status).toBe(201);
    expect(adm.body.events[0].detail).toMatchObject({ typedRate: 4500 });
  });

  it("cancel releases every night (reason required); no-show only after the arrival's cut-off (noon the next day; owner 2026-12-08), and releases too", async () => {
    const r = await book("rec", "302", "2026-12-15", "2026-12-18");
    expect((await api("rec", "POST", `/hotel/reservations/${r.body.id}/cancel`, {})).status).toBe(400);
    const c = await api("rec", "POST", `/hotel/reservations/${r.body.id}/cancel`, { reason: "guest changed plans" });
    expect(c.body).toMatchObject({ status: "cancelled", cancelReason: "guest changed plans" });
    expect(c.body.nights).toEqual([]);
    const n = await book("rec", "106", "2026-12-05", "2026-12-07");
    expect((await api("rec", "POST", `/hotel/reservations/${n.body.id}/no-show`)).body.error).toMatch(/may still arrive: a no-show can be marked after 2026-12-06 12:00/); // arrival is today
    // a booking due two days ago that never came, past its cut-off (written directly: a booking cannot be made in the past)
    const [late] = await ctx.db.insert(hotelReservationsTable).values({ tableId: room["104"], customerId: n.body.customerId, channelId: n.body.channelId, arrival: "2026-12-03", departure: "2026-12-05", createdBy: "rec" }).returning();
    await ctx.db.insert(hotelRoomNightsTable).values([{ tableId: room["104"], night: "2026-12-03", kind: "reservation", reservationId: late.id }, { tableId: room["104"], night: "2026-12-04", kind: "reservation", reservationId: late.id }]);
    const td = await api("rec", "GET", "/hotel/today");
    expect(td.body.overdueArrivals.map((x: any) => x.id)).toEqual([late.id]);
    const ns = await api("rec", "POST", `/hotel/reservations/${late.id}/no-show`);
    expect(ns.status, JSON.stringify(ns.body)).toBe(200);
    expect(ns.body).toMatchObject({ status: "no_show", nights: [] });
  });
});

describe("histories and roles", () => {
  it("the room status log and the reservation history are insert-only", async () => {
    await expect(ctx.client.exec(`UPDATE hotel_room_status_log SET reason = 'x'`)).rejects.toThrow(/cannot be changed/);
    await expect(ctx.client.exec(`DELETE FROM hotel_reservation_events`)).rejects.toThrow(/cannot be changed/);
  });

  it("who may do what", async () => {
    expect((await book("staff", "106", "2027-01-02", "2027-01-03")).status).toBe(403);
    expect((await book("acct", "106", "2027-01-02", "2027-01-03")).status).toBe(403);
    expect((await api("acct", "GET", "/hotel/calendar")).status).toBe(200);
    expect((await api("staff", "GET", "/hotel/calendar")).status).toBe(403);
    expect((await api("staff", "POST", `/hotel/rooms/${room["301"]}/status`, { to: "cleaning" })).status).toBe(403);
    expect((await api("rec", "POST", `/hotel/rooms/${room["402"]}/status`, { to: "out_of_order", reason: "leak" })).body.error).toMatch(/Only the admin/);
    expect((await api("rec", "PATCH", "/hotel/settings", { cleanBeforeCheckIn: false })).status).toBe(403);
    expect((await api("admin", "PATCH", "/hotel/settings", { sulimhaPan: "12345" })).status).toBe(400);
  });
});

describe("the USD rate", () => {
  it("manual entry by the accountant (with a reason) for a day NRB cannot give; today carries it, flagged", async () => {
    expect((await api("rec", "POST", "/hotel/fx", { day: "2026-12-04", sell: 136.5, reason: "NRB down" })).status).toBe(403);
    expect((await api("acct", "POST", "/hotel/fx", { day: "2026-12-04", sell: 136.5 })).status).toBe(400);
    const m = await api("acct", "POST", "/hotel/fx", { day: "2026-12-04", sell: 136.5, reason: "NRB site down" });
    expect(m.status, JSON.stringify(m.body)).toBe(200);
    expect(m.body.inForce).toEqual({ sell: 136.5, day: "2026-12-05", carriedFrom: "2026-12-04" });
  });

  it("a USD booking shows its NPR estimate at the rate in force (estimate until invoiced)", async () => {
    const r = await book("rec", "402", "2026-12-26", "2026-12-28", { currency: "USD", rate: 80, channelId: (await api("rec", "GET", "/hotel/setup")).body.channels.find((c: any) => c.code === "expedia").id, bookingRef: "EX-77" });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ currency: "USD", total: 160, estimate: { npr: 21840, sell: 136.5, carriedFrom: "2026-12-04", note: "estimate until invoiced" } });
  });

  it("fetch now stores NRB's days (never overwriting); a manual rate cannot replace an NRB one", async () => {
    const calls: string[] = [];
    fxDeps.fetch = async (url: string) => { calls.push(url); return new Response(JSON.stringify({ data: { payload: [
      { date: "2026-12-04", rates: [{ currency: { iso3: "USD", unit: 1 }, buy: "135.00", sell: "135.60" }] },
      { date: "2026-12-05", rates: [{ currency: { iso3: "USD", unit: 1 }, buy: "136.10", sell: "136.70" }] },
    ] } }), { status: 200 }); };
    const f = await api("admin", "POST", "/hotel/fx/fetch", {});
    expect(f.status, JSON.stringify(f.body)).toBe(200);
    expect(calls[0]).toContain("https://www.nrb.org.np/api/forex/v1/rates?page=1&per_page=40&from=2026-11-28&to=2026-12-05");
    expect(f.body.stored).toEqual(["2026-12-05"]); // 12-04 already has the accountant's rate
    expect(f.body.inForce).toEqual({ sell: 136.7, day: "2026-12-05", carriedFrom: null });
    const over = await api("acct", "POST", "/hotel/fx", { day: "2026-12-05", sell: 140, reason: "typo test" });
    expect(over.status).toBe(409);
    const [row] = await ctx.db.select().from(fxRatesTable).where(eq(fxRatesTable.day, "2026-12-04"));
    expect(row).toMatchObject({ source: "manual", enteredBy: "acct", reason: "NRB site down" });
    fxDeps.fetch = async () => { throw new Error("offline"); };
    expect((await api("admin", "POST", "/hotel/fx/fetch", {})).status).toBe(424);
  });
});

describe("fix-pack 2026-12-02: an extension is priced like the last night", () => {
  it("a typed rate carries to the extension nights; with no nights, the rate table is used", async () => {
    const { setDeparture, releaseNights } = await import("../lib/hotel");
    // the rate table says Rs 5,000 for this type (set above); the admin typed Rs 4,500 on this booking
    const r = await book("admin", "106", "2027-01-10", "2027-01-12", { rate: 4500 });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const res = (await ctx.db.select().from(hotelReservationsTable).where(eq(hotelReservationsTable.id, r.body.id)))[0];
    await ctx.db.transaction((tx: any) => setDeparture(tx, { ...res, roomTypeId: null }, "2027-01-14", "2026-12-05", "106"));
    expect((await nightsOfRes(res.id)).map(n => `${n.night}:${n.rate}:${n.currency}:${n.includesVat}`)).toEqual(
      ["2027-01-10:4500.00:NPR:true", "2027-01-11:4500.00:NPR:true", "2027-01-12:4500.00:NPR:true", "2027-01-13:4500.00:NPR:true"]);
    // a reservation with no nights left: the extension falls back to the rate table
    await ctx.db.transaction((tx: any) => releaseNights(tx, res.id));
    const now = (await ctx.db.select().from(hotelReservationsTable).where(eq(hotelReservationsTable.id, res.id)))[0];
    await ctx.db.transaction((tx: any) => setDeparture(tx, { ...now, roomTypeId: null }, "2027-01-15", "2026-12-05", "106"));
    expect((await nightsOfRes(res.id)).map(n => `${n.night}:${n.rate}`)).toEqual(["2027-01-14:5000.00"]);
  });
});

// Late check-in (owner, 2026-12-08; migration 050): guests arrive at 12, 1, 2 AM. A booking stays "Arriving tonight" with Check in
// until the cut-off (Hotel settings, default 12:00 the next day, Nepal time); after it, "Did not arrive", where it can still be
// checked in late or marked a no-show (which releases its nights). A no-show can be reinstated within 24 hours while its
// nights are free. Nights are charged from the booked arrival date. Nepal time is UTC+5:45.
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
  for (const f of ["032_hotel_reservations.sql", "033_ird_pack.sql", "034_hotel_folio.sql", "050_late_arrival.sql"]) await ctx.client.exec(mig(f));
  holder.db = ctx.db;
  for (const [username, role] of USERS) [{ id: ids[username] }] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
  await sign();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

const at = async (iso: string) => { vi.setSystemTime(new Date(iso)); await sign(); };
const ID = { idType: "citizenship", idNo: "27-01-71-04512" };
const ready = (n: string) => ctx.client.exec(`UPDATE hotel_rooms SET status = 'ready' WHERE table_id = ${room[n]}`);

describe("late check-in, the cut-off, no-shows and reinstating (owner, 2026-12-08)", () => {
  let one = 0, two = 0;
  it("a booking for yesterday checks in at 01:30: it is still Arriving tonight, the ID is asked, and the night of its arrival is on it", async () => {
    one = await book("103", "2026-12-05", "2026-12-06", { rate: 3000 });
    two = await book("104", "2026-12-05", "2026-12-08", { rate: 2500 }); // three nights
    await at("2026-12-05T19:45:00Z"); // 01:30 on 6 Dec in Nepal
    const t = await api("rec", "GET", "/hotel/today");
    expect(t.body.today).toBe("2026-12-06");
    expect(t.body.arrivals.map((r: any) => [r.id, r.late, r.dueUntil])).toEqual(expect.arrayContaining([[one, true, "2026-12-06 12:00"], [two, true, "2026-12-06 12:00"]]));
    expect(t.body.overdueArrivals).toEqual([]);
    await ready("103");
    expect((await api("rec", "POST", `/hotel/reservations/${one}/check-in`, {})).body.needsId).toBe(true);
    const ci = await api("rec", "POST", `/hotel/reservations/${one}/check-in`, ID);
    expect(ci.status, JSON.stringify(ci.body)).toBe(200);
    expect(ci.body.nights.map((n: any) => [n.night, n.rate])).toEqual([["2026-12-05", 3000]]); // charged from the booked arrival
    expect((await api("rec", "POST", `/hotel/reservations/${two}/no-show`, {})).body.error).toMatch(/may still arrive: a no-show can be marked after 2026-12-06 12:00/);
  });
  it("after the cut-off: Did not arrive; a one-night booking can no longer check in; the no-show releases the nights, with a clear refusal before", async () => {
    const late1 = await book("105", "2026-12-06", "2026-12-07", { rate: 2000 }); // arrives 6 Dec, due until 12:00 on 7 Dec
    await at("2026-12-07T06:20:00Z"); // 12:05 on 7 Dec
    const t = await api("rec", "GET", "/hotel/today");
    expect(t.body.overdueArrivals.map((r: any) => r.id)).toEqual(expect.arrayContaining([late1, two]));
    expect(t.body.arrivals.map((r: any) => r.id)).not.toContain(late1);
    await ready("105");
    expect((await api("rec", "POST", `/hotel/reservations/${late1}/check-in`, ID)).body.error).toMatch(/departure has passed/);
    const ns = await api("rec", "POST", `/hotel/reservations/${two}/no-show`, {});
    expect(ns.status, JSON.stringify(ns.body)).toBe(200);
    expect(await q(`SELECT count(*)::int AS n FROM hotel_room_nights WHERE reservation_id = ${two}`)).toEqual([{ n: 0 }]);
    const ev = (await q(`SELECT detail FROM hotel_reservation_events WHERE reservation_id = ${two} AND event = 'no_show'`))[0].detail;
    expect(ev.nights.map((n: any) => [n.night, Number(n.rate)])).toEqual([["2026-12-05", 2500], ["2026-12-06", 2500], ["2026-12-07", 2500]]);
  });
  it("reinstated within 24 hours (nights and rates back, an event logged), then checked in late", async () => {
    await at("2026-12-07T08:00:00Z"); // 13:45 on 7 Dec: the guest phones, the flight was delayed a day
    const r = await api("rec", "POST", `/hotel/reservations/${two}/reinstate`, { reason: "guest called: flight delayed" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.status).toBe("confirmed");
    expect(r.body.nights.map((n: any) => [n.night, n.rate])).toEqual([["2026-12-05", 2500], ["2026-12-06", 2500], ["2026-12-07", 2500]]);
    expect(r.body.events.at(-1)).toMatchObject({ event: "reinstated", detail: { nights: 3, reason: "guest called: flight delayed" } });
    expect((await api("rec", "POST", `/hotel/reservations/${two}/reinstate`, {})).body.error).toMatch(/Only a no-show can be reinstated/);
    await ready("104");
    const ci = await api("rec", "POST", `/hotel/reservations/${two}/check-in`, ID); // late, after its cut-off: still allowed (departure 8 Dec)
    expect(ci.status, JSON.stringify(ci.body)).toBe(200);
    expect(ci.body.nights.map((n: any) => n.night)).toEqual(["2026-12-05", "2026-12-06", "2026-12-07"]); // charged from the booked arrival
  });
  it("a reinstatement is refused when another booking has taken one of its nights, and after 24 hours", async () => {
    const a = await book("201", "2026-12-07", "2026-12-08", { rate: 1800 });
    const c = await book("202", "2026-12-07", "2026-12-09", { rate: 1800 });
    await at("2026-12-08T06:30:00Z"); // 12:15 on 8 Dec: after both cut-offs
    await ok("rec", `/hotel/reservations/${a}/no-show`, {});
    await ok("rec", `/hotel/reservations/${c}/no-show`, {});
    const other = await book("202", "2026-12-08", "2026-12-09", { rate: 1800 }); // room 202 sold again for tonight
    const taken = await api("rec", "POST", `/hotel/reservations/${c}/reinstate`, {});
    expect(taken.status).toBe(409);
    expect(taken.body.error).toBe(`The room is booked (reservation #${other}) on 2026-12-08: the no-show cannot be reinstated in it. Move it to another room as a new booking.`);
    expect(await q(`SELECT status FROM hotel_reservations WHERE id = ${c}`)).toEqual([{ status: "no_show" }]); // nothing changed
    await at("2026-12-09T07:00:00Z"); // more than 24 hours after the no-show
    expect((await api("rec", "POST", `/hotel/reservations/${a}/reinstate`, {})).body.error).toMatch(/within 24 hours/);
  });
  it("the cut-off is a setting (HH:MM), checked on save", async () => {
    expect((await api("admin", "PATCH", "/hotel/settings", { arrivalsDueUntil: "25:00" })).status).toBe(400);
    expect((await api("admin", "PATCH", "/hotel/settings", { arrivalsDueUntil: "09:30" })).body.arrivalsDueUntil).toBe("09:30");
    const d = await book("203", "2026-12-09", "2026-12-11");
    await at("2026-12-10T03:30:00Z"); // 09:15 on 10 Dec: still due under 09:30
    expect((await api("rec", "GET", "/hotel/today")).body.arrivals.find((r: any) => r.id === d)).toMatchObject({ late: true, dueUntil: "2026-12-10 09:30" });
    await at("2026-12-10T04:00:00Z"); // 09:45: did not arrive
    expect((await api("rec", "GET", "/hotel/today")).body.overdueArrivals.map((r: any) => r.id)).toContain(d);
  });
});
const ok = async (who: string, path: string, body: unknown) => { const r = await api(who, "POST", path, body); expect(r.status, `${path}: ${JSON.stringify(r.body)}`).toBeLessThan(300); return r.body; };

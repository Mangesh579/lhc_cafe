// Room service and amenities for an in-house stay (migration 039; owner's approval, 2026-12-03). A request's life
// (requested, delivered, cancelled), an amenity making the room Dirty and back to Occupied after cleaning, a Sulimha charge
// item posting its folio line on delivery, room service staying an LHC café order (information only on the folio), the room
// note on Today and Housekeeping, the roles, and the audit. PGlite + migrations 019, 032-034, 038, 039 + the real routes.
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

import { usersTable, cafeTablesTable, ordersTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

const mig = (f: string) => readFileSync(fileURLToPath(new URL(`../../../../db/migrations/${f}`, import.meta.url)), "utf8");
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
const room: Record<string, number> = {};
const USERS = [["admin", "admin"], ["sup", "supervisor"], ["rec", "reception"], ["acct", "accountant"], ["hk", "housekeeping"], ["staff", "staff"]];

async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  const type = r.headers.get("content-type") ?? "";
  return { status: r.status, body: type.includes("json") ? await r.json() : null as any };
}
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
const status = async (n: string) => (await q(`SELECT status FROM hotel_rooms WHERE table_id = ${room[n]}`))[0]?.status;
let resIn = 0, stayIn = 0, resFuture = 0;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-05T03:00:00Z"));
  ctx = await freshDb();
  await ctx.client.exec(mig("019_hotel_guests.sql"));
  for (const [i, n] of ["103", "104", "105"].entries())
    [{ id: room[n] }] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 100 + i, name: n, token: `t${n}`, isRoom: true }).returning();
  for (const f of ["032_hotel_reservations.sql", "033_ird_pack.sql", "034_hotel_folio.sql", "038_hotel_ical.sql", "039_hotel_service_requests.sql"]) await ctx.client.exec(mig(f));
  await ctx.client.exec(mig("039_hotel_service_requests.sql")); // idempotent
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const [username, role] of USERS) {
    const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
    tokens[username] = signToken({ id: u.id, username, role, tokenVersion: 0 });
  }
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const book = async (n: string, arrival: string, departure: string) => {
    const r = await api("admin", "POST", "/hotel/reservations", { tableId: room[n], guestName: `Guest ${n}`, arrival, departure, adults: 1, rate: 3000 });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.id as number;
  };
  resIn = await book("103", "2026-12-05", "2026-12-07");
  await ctx.client.exec(`UPDATE hotel_rooms SET status = 'ready' WHERE table_id = ${room["103"]}`);
  const ci = await api("rec", "POST", `/hotel/reservations/${resIn}/check-in`, { idType: "citizenship", idNo: "CZ-1" });
  expect(ci.status, JSON.stringify(ci.body)).toBe(200);
  stayIn = ci.body.stayId;
  resFuture = await book("104", "2026-12-10", "2026-12-12");
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("amenities", () => {
  it("an amenity makes the in-house room Dirty and is on Today and the housekeeping list; cleaned, it goes back to Occupied", async () => {
    expect(await status("103")).toBe("occupied");
    const r = await api("rec", "POST", `/hotel/reservations/${resIn}/requests`, { kind: "amenity", item: "Fresh towels", quantity: 2, requestedBy: "Guest 103", note: "after 3 pm" });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ kind: "amenity", item: "Fresh towels", quantity: 2, status: "requested", tableId: room["103"] });
    expect(await status("103")).toBe("dirty");
    const hk = (await api("hk", "GET", "/hotel/housekeeping")).body;
    expect(hk.amenities).toEqual([expect.objectContaining({ item: "Fresh towels", room: "103", note: "after 3 pm" })]);
    expect((await api("rec", "GET", "/hotel/today")).body.service.requests).toHaveLength(1);
    for (const to of ["cleaning", "cleaned", "ready"]) expect((await api("hk", "POST", `/hotel/rooms/${room["103"]}/status`, { to })).status).toBe(200);
    expect(await status("103")).toBe("occupied");
    const d = await api("hk", "POST", `/hotel/requests/${r.body.id}/deliver`, {});
    expect(d.status).toBe(403); // housekeeping works the room, reception closes the request
    expect((await api("rec", "POST", `/hotel/requests/${r.body.id}/deliver`, {})).body).toMatchObject({ status: "delivered", doneBy: "rec", folioLineId: null });
    expect((await api("rec", "POST", `/hotel/requests/${r.body.id}/deliver`, {})).status).toBe(409);
  });
  it("only a guest in house; the kind, the item and who asked are required", async () => {
    expect((await api("rec", "POST", `/hotel/reservations/${resFuture}/requests`, { kind: "amenity", item: "Extra bed", requestedBy: "Guest 104" })).body.error).toMatch(/in house/);
    expect((await api("rec", "POST", `/hotel/reservations/${resIn}/requests`, { kind: "spa", item: "x", requestedBy: "g" })).status).toBe(400);
    expect((await api("rec", "POST", `/hotel/reservations/${resIn}/requests`, { kind: "amenity", requestedBy: "g" })).status).toBe(400);
    expect((await api("rec", "POST", `/hotel/reservations/${resIn}/requests`, { kind: "amenity", item: "Pillow" })).status).toBe(400);
  });
});

describe("charges and room service", () => {
  it("a Sulimha charge item posts its folio line when delivered, not before", async () => {
    const item = await api("admin", "POST", "/hotel/charge-items", { name: "Laundry", amount: 300 });
    const r = await api("rec", "POST", `/hotel/reservations/${resIn}/requests`, { kind: "charge", chargeItemId: item.body.id, quantity: 2, requestedBy: "Guest 103" });
    expect(r.body).toMatchObject({ item: "Laundry", chargeItemId: item.body.id });
    const before = (await api("rec", "GET", `/hotel/reservations/${resIn}/folio`)).body;
    expect(before.lines ?? []).toHaveLength(0);
    const d = await api("rec", "POST", `/hotel/requests/${r.body.id}/deliver`, {});
    expect(d.status, JSON.stringify(d.body)).toBe(200);
    const lines = await q(`SELECT description, amount::text, quantity::text FROM hotel_folio_lines WHERE id = ${d.body.folioLineId}`);
    expect(lines).toEqual([{ description: "Laundry", amount: "600.00", quantity: "2.00" }]);
  });
  it("room service stays an LHC café order: linked on delivery, information only on the folio; an order of another stay is refused", async () => {
    const r = await api("rec", "POST", `/hotel/reservations/${resIn}/requests`, { kind: "room_service", item: "2 x Cappuccino", requestedBy: "Guest 103" });
    const [mine] = await ctx.db.insert(ordersTable).values({ tableId: room["103"], totalAmount: "400", orderStatus: "completed", paymentStatus: "paid", paymentMethod: "credit", roomStayId: stayIn, stayCharge: "extra" } as any).returning();
    const [other] = await ctx.db.insert(ordersTable).values({ tableId: room["105"], totalAmount: "100", orderStatus: "completed", paymentStatus: "paid", paymentMethod: "cash" } as any).returning();
    expect((await api("rec", "POST", `/hotel/requests/${r.body.id}/deliver`, { orderId: other.id })).body.error).toMatch(/not charged to this stay/);
    const d = await api("rec", "POST", `/hotel/requests/${r.body.id}/deliver`, { orderId: mine.id });
    expect(d.body).toMatchObject({ status: "delivered", orderId: mine.id, folioLineId: null });
    const f = (await api("rec", "GET", `/hotel/reservations/${resIn}/folio`)).body;
    expect(f.cafeExtras).toEqual([expect.objectContaining({ orderId: mine.id, total: 400 })]);
    expect((await q(`SELECT count(*)::int AS n FROM hotel_folio_lines WHERE reservation_id = ${resIn}`))[0].n).toBe(1); // only the laundry
  });
  it("a cancel needs a reason and is final", async () => {
    const r = await api("rec", "POST", `/hotel/reservations/${resIn}/requests`, { kind: "amenity", item: "Extra bed", requestedBy: "Guest 103" });
    expect((await api("rec", "POST", `/hotel/requests/${r.body.id}/cancel`, {})).status).toBe(400);
    expect((await api("rec", "POST", `/hotel/requests/${r.body.id}/cancel`, { reason: "guest changed their mind" })).body).toMatchObject({ status: "cancelled", cancelReason: "guest changed their mind" });
    expect((await api("rec", "POST", `/hotel/requests/${r.body.id}/deliver`, {})).status).toBe(409);
  });
});

describe("room note, roles and audit", () => {
  it("the room note shows on Today and Housekeeping; clearing it removes it", async () => {
    expect((await api("rec", "PATCH", `/hotel/reservations/${resIn}/room-note`, { note: "Allergic to feather pillows" })).status).toBe(200);
    expect((await api("rec", "GET", "/hotel/today")).body.service.roomNotes).toEqual([expect.objectContaining({ room: "103", note: "Allergic to feather pillows", by: "rec" })]);
    expect((await api("hk", "GET", "/hotel/housekeeping")).body.roomNotes).toHaveLength(1);
    const g = (await api("rec", "GET", `/hotel/reservations/${resIn}/requests`)).body;
    expect(g.roomNote).toBe("Allergic to feather pillows");
    expect(g.requests.map((x: any) => x.status)).toEqual(["delivered", "delivered", "delivered", "cancelled"]);
    await api("rec", "PATCH", `/hotel/reservations/${resIn}/room-note`, { note: "" });
    expect((await api("rec", "GET", "/hotel/today")).body.service.roomNotes).toEqual([]);
  });
  it("the accountant reads but cannot add; staff and housekeeping cannot add", async () => {
    expect((await api("acct", "GET", `/hotel/reservations/${resIn}/requests`)).status).toBe(200);
    for (const who of ["acct", "staff", "hk"]) expect((await api(who, "POST", `/hotel/reservations/${resIn}/requests`, { kind: "amenity", item: "x", requestedBy: "g" })).status).toBe(403);
    expect((await api("sup", "POST", `/hotel/reservations/${resIn}/requests`, { kind: "amenity", item: "Iron", requestedBy: "Guest 103" })).status).toBe(201);
  });
  it("every step is in the booking's history and the audit log", async () => {
    const ev = (await q(`SELECT event FROM hotel_reservation_events WHERE reservation_id = ${resIn} AND event LIKE 'service_%' OR event = 'room_note' ORDER BY id`)).map(r => r.event);
    expect(ev.filter(e => e === "service_requested")).toHaveLength(5);
    expect(ev).toContain("service_delivered"); expect(ev).toContain("service_cancelled"); expect(ev).toContain("room_note");
    const au = (await q(`SELECT action FROM audit_log WHERE action LIKE 'hotel service%' OR action = 'hotel room note'`)).map(r => r.action);
    expect(au.filter(a => a === "hotel service requested")).toHaveLength(5);
    expect(au).toContain("hotel service cancelled"); expect(au).toContain("hotel room note");
  });
});

// Check-out guard (owner, 2026-12-03): a hotel charge or room service still "requested" stops the check-out; the message names
// it; the admin may check out anyway with a reason, which is audited. An open amenity does not stop it.
describe("check-out with open requests", () => {
  it("refused for reception (named), the admin needs a reason, the override is audited; amenities do not count", async () => {
    const b = await api("admin", "POST", "/hotel/reservations", { tableId: room["105"], guestName: "Guest 105", arrival: "2026-12-05", departure: "2026-12-06", adults: 1 });
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    await ctx.client.exec(`UPDATE hotel_rooms SET status = 'ready' WHERE table_id = ${room["105"]}`);
    const ci = await api("rec", "POST", `/hotel/reservations/${b.body.id}/check-in`, { idType: "citizenship", idNo: "CZ-1" });
    expect(ci.status, JSON.stringify(ci.body)).toBe(200);
    const rs = await api("rec", "POST", `/hotel/reservations/${b.body.id}/requests`, { kind: "room_service", item: "Club sandwich", quantity: 2, requestedBy: "Guest 105" });
    await api("rec", "POST", `/hotel/reservations/${b.body.id}/requests`, { kind: "amenity", item: "Extra pillow", requestedBy: "Guest 105" });
    const r1 = await api("rec", "POST", `/stays/${ci.body.stayId}/close`, {});
    expect(r1.status).toBe(400);
    expect(r1.body.error).toBe(`Still open: request #${rs.body.id} "2 × Club sandwich" (room service, asked by Guest 105). Mark it Delivered or Cancelled on the booking first, or ask the admin.`);
    expect(r1.body.error).not.toMatch(/pillow/);
    const r2 = await api("admin", "POST", `/stays/${ci.body.stayId}/close`, {});
    expect(r2.body.error).toMatch(/Give a reason to check out with it still open/);
    const ok = await api("admin", "POST", `/stays/${ci.body.stayId}/close`, { reason: "Guest left; the café bills the sandwiches to the room" });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const [a] = await q(`SELECT action, ref, detail FROM audit_log WHERE action = 'hotel check-out with open requests'`);
    expect(a.ref).toBe(`room_stays#${ci.body.stayId}`);
    expect(JSON.parse(a.detail)).toEqual({ requests: `request #${rs.body.id} "2 × Club sandwich" (room service, asked by Guest 105)`, reason: "Guest left; the café bills the sandwiches to the room" });
    expect((await q(`SELECT event FROM hotel_reservation_events WHERE reservation_id = ${b.body.id} AND event = 'checkout_with_open_requests'`))).toHaveLength(1);
  });
  it("once the request is delivered or cancelled, reception checks out as before", async () => {
    const b = await api("admin", "POST", "/hotel/reservations", { tableId: room["105"], guestName: "Guest 105b", arrival: "2026-12-06", departure: "2026-12-07", adults: 1 });
    vi.setSystemTime(new Date("2026-12-06T03:00:00Z"));
    const { signToken } = await import("../lib/auth");
    for (const [username, role] of USERS) { const [u] = await q(`SELECT id FROM users WHERE username = '${username}'`); tokens[username] = signToken({ id: u.id, username, role, tokenVersion: 0 }); }
    await ctx.client.exec(`UPDATE hotel_rooms SET status = 'ready' WHERE table_id = ${room["105"]}`);
    const ci = await api("rec", "POST", `/hotel/reservations/${b.body.id}/check-in`, { idType: "citizenship", idNo: "CZ-1" });
    expect(ci.status, JSON.stringify(ci.body)).toBe(200);
    const item = (await q(`SELECT id FROM hotel_charge_items WHERE name = 'Laundry'`))[0].id;
    const ch = await api("rec", "POST", `/hotel/reservations/${b.body.id}/requests`, { kind: "charge", chargeItemId: item, requestedBy: "Guest 105b" });
    expect((await api("rec", "POST", `/stays/${ci.body.stayId}/close`, {})).body.error).toMatch(/Still open: request #\d+ "Laundry" \(hotel charge/);
    expect((await api("rec", "POST", `/hotel/requests/${ch.body.id}/cancel`, { reason: "guest changed their mind" })).status).toBe(200);
    expect((await api("rec", "POST", `/stays/${ci.body.stayId}/close`, {})).status).toBe(200);
  });
});

// Cleaning (owner, 2026-12-04): its own choice, kept as an amenity with the item "Cleaning" (no migration)
describe("a cleaning request", () => {
  it("marks the occupied room Dirty with the reason and note, is on the housekeeping list, and cleaned goes back to Occupied", async () => {
    await ctx.client.exec(`UPDATE hotel_rooms SET status = 'occupied' WHERE table_id = ${room["103"]}`);
    const r = await api("rec", "POST", `/hotel/reservations/${resIn}/requests`, { kind: "cleaning", requestedBy: "rec", note: "after breakfast" });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ kind: "amenity", item: "Cleaning", note: "after breakfast", status: "requested" });
    expect(await status("103")).toBe("dirty");
    const [log] = await q(`SELECT from_status, to_status, reason, user_name FROM hotel_room_status_log WHERE table_id = ${room["103"]} ORDER BY id DESC LIMIT 1`);
    expect(log).toEqual({ from_status: "occupied", to_status: "dirty", reason: `cleaning request #${r.body.id} (after breakfast)`, user_name: "rec" });
    expect((await api("hk", "GET", "/hotel/housekeeping")).body.amenities).toContainEqual(expect.objectContaining({ id: r.body.id, item: "Cleaning", note: "after breakfast", room: "103" }));
    for (const to of ["cleaning", "cleaned", "ready"]) expect((await api("hk", "POST", `/hotel/rooms/${room["103"]}/status`, { to })).status).toBe(200);
    expect(await status("103")).toBe("occupied");
    expect((await q(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'hotel service requested' AND ref = 'hotel_service_requests#${r.body.id}'`))[0].n).toBe(1);
  });
  it("reception, the supervisor and the admin may ask; the accountant and housekeeping may not", async () => {
    await ctx.client.exec(`UPDATE hotel_rooms SET status = 'occupied' WHERE table_id = ${room["103"]}`);
    for (const who of ["sup", "admin"]) expect((await api(who, "POST", `/hotel/reservations/${resIn}/requests`, { kind: "cleaning", requestedBy: who })).status).toBe(201);
    for (const who of ["acct", "hk"]) expect((await api(who, "POST", `/hotel/reservations/${resIn}/requests`, { kind: "cleaning", requestedBy: who })).status).toBe(403);
  });
});

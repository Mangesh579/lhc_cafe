// Owner, 2026-12-07: the booking reference is optional for every channel (unique per channel when given; an OTA or agency
// booking without one is flagged, never refused); the guest's ID is optional at booking; at check-in the main guest's ID
// (type and number) is required for every guest, Nepali or foreign; the screen asks for it in a dialog and sends it with
// the check-in, which saves it in the same transaction; the API refuses a check-in without it.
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
  for (const f of ["032_hotel_reservations.sql", "033_ird_pack.sql", "034_hotel_folio.sql"]) await ctx.client.exec(mig(f));
  holder.db = ctx.db;
  for (const [username, role] of USERS) [{ id: ids[username] }] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
  await sign();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("booking references and the guest's ID (owner, 2026-12-07)", () => {
  let nep = 0;
  it("a Nepali guest with no ID cannot check in through the API: a clear message and needsId", async () => {
    nep = await book("103", "2026-12-05", "2026-12-07", { nationality: "Nepal" });
    await ctx.client.exec(`UPDATE hotel_rooms SET status = 'ready' WHERE table_id = ${room["103"]}`);
    const r = await api("rec", "POST", `/hotel/reservations/${nep}/check-in`, {});
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ needsId: true });
    expect(r.body.error).toBe("The main guest's ID is needed to check in: choose the ID type (passport, citizenship, driving licence, voter ID or other) and enter its number.");
    expect((await api("rec", "POST", `/hotel/reservations/${nep}/check-in`, { idType: "citizenship" })).body.needsId).toBe(true); // a type without a number
    expect(await q(`SELECT count(*)::int AS n FROM room_stays`)).toEqual([{ n: 0 }]);
  });
  it("the dialog's path: the ID sent with the check-in is saved and the guest checked in, in one step", async () => {
    const r = await api("rec", "POST", `/hotel/reservations/${nep}/check-in`, { nationality: "Nepal", idType: "citizenship", idNo: "27-01-71-04512" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await q(`SELECT status, nationality, id_type, id_no FROM hotel_reservations WHERE id = ${nep}`)).toEqual([{ status: "checked_in", nationality: "Nepal", id_type: "citizenship", id_no: "27-01-71-04512" }]);
    expect(await q(`SELECT status FROM room_stays WHERE id = ${r.body.stayId}`)).toEqual([{ status: "open" }]);
  });
  it("one transaction: a check-in refused for another reason does not keep the ID it carried", async () => {
    const busy = await book("103", "2026-12-07", "2026-12-08"); // room 103 still has the open stay above
    vi.setSystemTime(new Date("2026-12-07T03:00:00Z")); await sign();
    try {
      const r = await api("rec", "POST", `/hotel/reservations/${busy}/check-in`, { idType: "passport", idNo: "P1234567" });
      expect(r.status).toBe(409);
      expect(await q(`SELECT id_type, id_no FROM hotel_reservations WHERE id = ${busy}`)).toEqual([{ id_type: null, id_no: null }]);
    } finally { vi.setSystemTime(new Date("2026-12-05T03:00:00Z")); await sign(); }
  });
  it("an OTA booking with no reference and no ID is created and edited; the reference stays unique per channel when given", async () => {
    const setup = (await api("rec", "GET", "/hotel/setup")).body;
    const agoda = setup.channels.find((c: any) => c.code === "agoda").id, booking = setup.channels.find((c: any) => c.code === "booking").id;
    const a = await api("rec", "POST", "/hotel/reservations", { tableId: room["201"], guestName: "No Ref Guest", arrival: "2026-12-10", departure: "2026-12-12", adults: 2, channelId: agoda });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect(a.body).toMatchObject({ bookingRef: null, idType: null, idNo: null, channelName: "Agoda" });
    expect((await api("rec", "PATCH", `/hotel/reservations/${a.body.id}`, { notes: "late arrival", adults: 1 })).status).toBe(200);
    expect((await api("rec", "PATCH", `/hotel/reservations/${a.body.id}`, { bookingRef: "" })).status).toBe(200); // clearing is allowed
    const b = await api("rec", "POST", "/hotel/reservations", { tableId: room["202"], guestName: "Ref Guest", arrival: "2026-12-10", departure: "2026-12-11", adults: 1, channelId: agoda, bookingRef: "AG-77" });
    expect(b.status).toBe(201);
    const dup = await api("rec", "POST", "/hotel/reservations", { tableId: room["203"], guestName: "Dup Guest", arrival: "2026-12-10", departure: "2026-12-11", adults: 1, channelId: agoda, bookingRef: "AG-77" });
    expect(dup.status).toBe(409);
    expect(dup.body.error).toMatch(/AG-77 is already entered/);
    expect((await api("rec", "PATCH", `/hotel/reservations/${a.body.id}`, { bookingRef: "AG-77" })).status).toBe(409); // on edit too
    expect((await api("rec", "POST", "/hotel/reservations", { tableId: room["203"], guestName: "Other Platform", arrival: "2026-12-10", departure: "2026-12-11", adults: 1, channelId: booking, bookingRef: "AG-77" })).status).toBe(201);
  });
  it("a walk-in (the Rooms tab) needs the ID too; with it, it checks in", async () => {
    await ctx.client.exec(`UPDATE hotel_rooms SET status = 'ready' WHERE table_id = ${room["104"]}`);
    const w = { tableId: room["104"], guestName: "Walk-in Ram", adults: 1, children: 1, breakfastIncluded: true, checkIn: "2026-12-05", checkOut: "2026-12-06", nationality: "Nepal" };
    const r1 = await api("rec", "POST", "/stays", w);
    expect(r1.status).toBe(400);
    expect(r1.body.needsId).toBe(true);
    const r2 = await api("rec", "POST", "/stays", { ...w, idType: "driving_licence", idNo: "01-06-00012345" }); // the child needs none
    expect(r2.status, JSON.stringify(r2.body)).toBe(201);
  });
});

// Import reservations from the owner's sheet (migration 040; owner's approval, 2026-12-03). The text dates and the year
// roll-over, the nights check, rooms (type, numbers, BB, groups), platforms, payment terms, amounts, guest names, the red
// cancelled rows, rows already past, duplicates and clashes; the dry run writes no booking; remembered choices; per-row fixes;
// confirm (once, admin only, no money). The workbook is made here with invented names (the owner's file is not used).
// PGlite + migrations 019, 032-034, 038-040 + the real routes. Today is 2026-12-05 (Nepal).
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import ExcelJS from "exceljs";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});

import { usersTable, cafeTablesTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";
import { sheetDay, datesFor, parseRoom, parsePayment, parseAmount, nameProblem, platformCode } from "../lib/sheetImport";

const mig = (f: string) => readFileSync(fileURLToPath(new URL(`../../../../db/migrations/${f}`, import.meta.url)), "utf8");
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
const room: Record<string, number> = {};
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
async function api(who: string, method: string, path: string, body?: unknown, raw?: Buffer) {
  const r = await fetch(base + path, { method, headers: { "content-type": raw ? "application/octet-stream" : "application/json", Authorization: `Bearer ${tokens[who]}` }, body: raw ?? (body ? JSON.stringify(body) : undefined) });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}

// The sheet: title rows 1-2, the header on row 3, junk rows, the data from row 167
type R = [string, string, string, number | string | null, string, string, string, number | string | null, number | null, string | null, boolean?];
const ROWS: R[] = [
  ["Asha Sample", "1st Dec", "3rd Dec", 2, "Heritage Twin BB", "Booking.com", "Already paid to Booking.com", 120, 2, "BK100"],              // 167 past
  ["Bina Sample", "7th December", "9th December", 2, "Heritage Twin BB", "booking", "Already paid to Booking.com", 130, 2, "BK111"],      // 168 ready (103)
  ["Bina Sample", "7th Dec", "9th Dec", 2, "Heritage Twin BB", "Booking.com", "Already paid to Booking.com", 130, 2, "BK111"],            // 169 duplicate
  ["Hari Sample", "8th Dec", "10th Dec", 2, "103", "Expedia", "Pay at the property", 140, 1, "EX1"],                                     // 170 clash with 168
  ["Chandra Sample", "20th Dec", "22nd Dec", 2, "201, 203 Family Room", "Royal Mountain Travel", "Pay from Royal Mountain Travel", 400, 6, null], // 171 group
  ["Deepa Sample", "22nd Dec", "24th Dec", 3, "Heritage Twin", "Agoda", "Already paid to Agoda", 100, 1, "AG1"],                          // 172 nights wrong
  ["Ivan Sample", "23rd Dec", "25th Dec", 2, "Heritage Twin", "Hotelbeds", "Already paid to Hotelbeds", 90, 1, "HB1"],                   // 173 unknown platform
  ["Eva/Sample", "10th Jan", "12th Jan", 2, "Heritage Twin", "Expedia", "Pay at the property", "$65*2 = $130", 2, "EX2"],               // 174 2027; name, amount
  ["Gita Sample", "15th Jan", "16th Jan", 1, "Heritage Twin", "agoda", "Already paid to Agoda", 50, 1, "AG2", true],                     // 175 red: cancelled
  ["Farid Sample", "11th March 2027", "14th March", 3, "Garden Cottage", "WhatsApp", "Pay at the property", 90, 2, null],               // 176 unknown room
];
async function workbook(rows = ROWS) {
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet("Pending");
  const ws = wb.addWorksheet("Confirmed");
  ws.getCell("A1").value = "Sulimha Durbar bookings (sample)";
  ws.getRow(3).values = ["Guest Name", "Check In", "Check Out", "Nights", "Room Type", "Platform", "Payment", "Amount (USD)", "Pax", "Booking Ref"];
  ws.getRow(100).values = ["Old row before 167", "1st June", "2nd June", 1, "Heritage Twin", "Booking.com", "", 10, 1, "OLD"];
  rows.forEach((r, i) => {
    const row = ws.getRow(167 + i);
    row.values = r.slice(0, 10) as any[];
    if (r[10]) row.eachCell(c => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFF0000" } }; });
    else if (i === 1) row.getCell(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFFF00" } }; // another fill: booked
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-05T03:00:00Z"));
  ctx = await freshDb();
  await ctx.client.exec(mig("019_hotel_guests.sql"));
  for (const [i, n] of ["103", "105", "106", "201", "203", "202", "302", "301"].entries())
    [{ id: room[n] }] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 100 + i, name: n, token: `t${n}`, isRoom: true }).returning();
  for (const f of ["032_hotel_reservations.sql", "033_ird_pack.sql", "034_hotel_folio.sql", "038_hotel_ical.sql", "039_hotel_service_requests.sql", "040_hotel_sheet_import.sql", "040_hotel_sheet_import.sql"]) await ctx.client.exec(mig(f));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const [username, role] of [["admin", "admin"], ["sup", "supervisor"], ["rec", "reception"]]) {
    const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
    tokens[username] = signToken({ id: u.id, username, role, tokenVersion: 0 });
  }
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("reading the sheet's text", () => {
  it("text dates in the owner's forms; not a date is null", () => {
    expect(sheetDay("7th December")).toEqual({ day: 7, month: 12, year: null });
    expect(sheetDay("20th Dec")).toEqual({ day: 20, month: 12, year: null });
    expect(sheetDay("22nd Dec.")).toEqual({ day: 22, month: 12, year: null });
    expect(sheetDay("11th March 2027")).toEqual({ day: 11, month: 3, year: 2027 });
    expect(sheetDay("March 3rd")).toEqual({ day: 3, month: 3, year: null });
    expect(sheetDay({ date: "2027-02-01" })).toEqual({ day: 1, month: 2, year: 2027 });
    expect(sheetDay("tbc")).toBeNull();
    expect(sheetDay("7th Decembre")).toBeNull();
  });
  it("the year starts at 2026 and goes up when the month goes backwards; check-out across the new year; nights checked", () => {
    const row = (n: number, a: string, b: string, nights: number | null = null) => ({ row: n, red: false, cells: { checkIn: a, checkOut: b, nights } as any });
    const d = datesFor([row(1, "30th Nov", "2nd Dec", 2), row(2, "28th Dec", "3rd Jan", 6), row(3, "5th Jan", "6th Jan"), row(4, "2nd Feb", "1st Feb"), row(5, "1st March 2028", "2nd March", 2), row(6, "9th Jan", "10th Jan")]);
    expect(d.map((x: any) => [x.arrival, x.departure, x.problem])).toEqual([
      ["2026-11-30", "2026-12-02", null], ["2026-12-28", "2027-01-03", null], ["2027-01-05", "2027-01-06", null],
      ["2027-02-02", "2027-02-01", "Check-out is not after check-in."],
      ["2028-03-01", "2028-03-02", "Nights say 2, but 2028-03-01 to 2028-03-02 is 1 night."], ["2029-01-09", "2029-01-10", null],
    ]);
  });
  it("rooms, platforms, payment terms, amounts and names", () => {
    expect(parseRoom("201, 202, 301, 302 Heritage Deluxe BB")).toMatchObject({ numbers: ["201", "202", "301", "302"], breakfast: true, key: "heritage deluxe" });
    expect(parseRoom("Heritage Twin")).toMatchObject({ numbers: [], breakfast: false, key: "heritage twin" });
    expect(["Booking.com", "booking", "Expedia", "agoda", "Trip.com", "trip", "Website", "whatsapp", "Royal Mountain Travel", "Nepalimmersive Travel", "Hotelbeds"].map(platformCode))
      .toEqual(["booking", "booking", "expedia", "agoda", "trip", "trip", "website", "whatsapp", "royal_mountain", "nepalimmersive", null]);
    expect(parsePayment("Already paid to Expedia")).toMatchObject({ collectModel: "ota_collects" });
    expect(parsePayment("Pay at the property")).toMatchObject({ collectModel: "hotel_collects" });
    expect(parsePayment("Pay from Nepalimmersive Travel")).toMatchObject({ collectModel: "ota_collects", agency: "Nepalimmersive Travel" });
    expect(parseAmount(195)).toEqual({ usd: 195, problem: null });
    expect(parseAmount("$1,250.50")).toEqual({ usd: 1250.5, problem: null });
    expect(parseAmount("$65*3 = $195").problem).toMatch(/text/);
    expect(nameProblem("Bhattarai/Raj K")).toMatch(/two people/);
    expect(nameProblem("Anna and Tom Sample")).toMatch(/two people/);
    expect(nameProblem("Raj K Bhattarai")).toBeNull();
  });
});

describe("dry run, review and confirm", () => {
  let batch = 0;
  it("only the admin; a file without the tab or the columns is refused with what was found", async () => {
    expect((await api("sup", "POST", "/hotel/import/dry-run", undefined, await workbook())).status).toBe(403);
    expect((await api("rec", "GET", "/hotel/import")).status).toBe(403);
    expect((await api("admin", "POST", "/hotel/import/dry-run?sheet=Nope", undefined, await workbook())).body.error).toMatch(/No tab called "Nope".*Pending, Confirmed/);
    expect((await api("admin", "POST", "/hotel/import/dry-run?headerRow=1", undefined, await workbook())).body.error).toMatch(/no column for: guest, checkIn, checkOut, roomType/);
    expect((await api("admin", "POST", "/hotel/import/dry-run", undefined, Buffer.from("not a workbook"))).body.error).toMatch(/could not be read/);
  });
  it("the report: counts, review reasons, duplicates, clashes and past rows; nothing is written to the bookings", async () => {
    const r = await api("admin", "POST", "/hotel/import/dry-run?name=reservation_sheet.xlsx", undefined, await workbook());
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    batch = r.body.batchId;
    expect(r.body.columns.guest.header).toBe("Guest Name");
    expect(r.body.counts).toEqual({ rows: 10, ready: 2, reservations: 3, review: 5, cancelled: 1, duplicates: 1, past: 1, skipped: 0 });
    const by = Object.fromEntries(r.body.rows.map((x: any) => [x.row, x]));
    expect(by[168]).toMatchObject({ status: "ready", arrival: "2026-12-07", departure: "2026-12-09", channel: "Booking.com", collectModel: "ota_collects", breakfast: true, amountUsd: 130,
      reservations: [{ room: "103", ratePerNightUsd: 65 }] });
    expect(by[169].status).toBe("duplicate");
    expect(by[170].reasons.join()).toMatch(/Room 103 is already held on 2026-12-08/);
    expect(by[171]).toMatchObject({ status: "ready", channel: "Royal Mountain Travel", collectModel: "ota_collects", terms: "Agency credit (Royal Mountain Travel)", adults: 3 });
    expect(by[171].reservations.map((x: any) => [x.room, x.ratePerNightUsd])).toEqual([["201", 100], ["203", 100]]);
    expect(by[172].reasons.join()).toMatch(/Nights say 3/);
    expect(by[173].reasons.join()).toMatch(/Unknown platform "Hotelbeds"/);
    expect(by[174]).toMatchObject({ status: "review", arrival: "2027-01-10" });
    expect(by[174].reasons.join()).toMatch(/two people.*amount "\$65\*2 = \$130" is text/);
    expect(by[175]).toMatchObject({ status: "cancelled", arrival: "2027-01-15" });
    expect(by[176].reasons.join()).toMatch(/Unknown room type "Garden Cottage"/);
    expect(by[167].status).toBe("past");
    expect(r.body.unknownRooms).toEqual([{ text: "garden cottage", rows: [176] }]);
    expect(r.body.unknownPlatforms).toEqual([{ text: "hotelbeds", rows: [173] }]);
    expect((await q("SELECT count(*)::int AS n FROM hotel_reservations"))[0].n).toBe(0);
    expect((await q("SELECT count(*)::int AS n FROM hotel_room_nights"))[0].n).toBe(0);
  });
  it("a remembered room type, a typed name and amount, and a skipped row move rows to ready", async () => {
    const types = (await q("SELECT id, name FROM hotel_room_types")) as any[];
    const king = types.find(t => t.name.startsWith("Heritage Deluxe Room")).id;
    expect((await api("admin", "PUT", "/hotel/import/mappings", { kind: "room", sourceText: "Garden Cottage", roomTypeId: king })).status).toBe(200);
    expect((await api("admin", "PUT", "/hotel/import/mappings", { kind: "platform", sourceText: "Hotelbeds", code: "nope" })).status).toBe(400);
    expect((await api("admin", "PUT", "/hotel/import/mappings", { kind: "platform", sourceText: "Hotelbeds", code: "expedia" })).status).toBe(200);
    expect((await api("admin", "PATCH", `/hotel/import/${batch}/rows/174`, { guestName: "Eva Sample", amountUsd: 130 })).status).toBe(200);
    expect((await api("admin", "PATCH", `/hotel/import/${batch}/rows/999`, { skip: true })).status).toBe(404);
    const r = await api("admin", "PATCH", `/hotel/import/${batch}/rows/172`, { skip: true });
    expect(r.body.counts).toMatchObject({ ready: 5, review: 1, skipped: 1, cancelled: 1 }); // 170 (the clash) stays in review
    const by = Object.fromEntries(r.body.rows.map((x: any) => [x.row, x]));
    expect(by[176].reservations).toEqual([expect.objectContaining({ room: "202", arrival: "2027-03-11", departure: "2027-03-14", ratePerNightUsd: 30 })]);
    expect(by[173]).toMatchObject({ status: "ready", channel: "Expedia" });
    expect(by[174]).toMatchObject({ guest: "Eva Sample", amountUsd: 130, status: "ready" });
  });
  it("confirm: bookings marked imported, a group for several rooms, cancelled history without nights, no money; once only", async () => {
    expect((await api("sup", "POST", `/hotel/import/${batch}/confirm`)).status).toBe(403);
    const c = await api("admin", "POST", `/hotel/import/${batch}/confirm`);
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    expect(c.body).toMatchObject({ created: 6, cancelledHistory: 1, failed: [], review: 1, duplicates: 1, past: 1, skipped: 1 });
    const res = await q(`SELECT r.import_row, r.status, r.source, r.group_ref, r.currency, r.collect_model, r.breakfast_included, r.booking_ref, c.name AS guest, t.name AS room
      FROM hotel_reservations r JOIN loyalty_customers c ON c.id = r.customer_id JOIN cafe_tables t ON t.id = r.table_id ORDER BY r.import_row, t.name`);
    expect(res.every(x => x.source === "import")).toBe(true);
    expect(res.find(x => x.import_row === 168)).toMatchObject({ status: "confirmed", room: "103", currency: "USD", collect_model: "ota_collects", breakfast_included: true, booking_ref: "BK111", guest: "Bina Sample" });
    expect(res.filter(x => x.import_row === 171).map(x => [x.room, x.group_ref, x.booking_ref])).toEqual([["201", `IMP${batch}-R171`, "sheet row 171/201"], ["203", `IMP${batch}-R171`, "sheet row 171/203"]]);
    expect(res.find(x => x.import_row === 175)).toMatchObject({ status: "cancelled", booking_ref: "AG2 (cancelled)" });
    const nights = await q(`SELECT r.import_row, count(*)::int AS n, min(n.rate)::text AS rate FROM hotel_room_nights n JOIN hotel_reservations r ON r.id = n.reservation_id GROUP BY r.import_row ORDER BY 1`);
    expect(nights).toEqual([{ import_row: 168, n: 2, rate: "65.00" }, { import_row: 171, n: 4, rate: "100.00" }, { import_row: 173, n: 2, rate: "45.00" }, { import_row: 174, n: 2, rate: "65.00" }, { import_row: 176, n: 3, rate: "30.00" }]);
    for (const t of ["hotel_payments", "hotel_invoices", "hotel_folio_lines"]) expect((await q(`SELECT count(*)::int AS n FROM ${t}`))[0].n).toBe(0);
    expect((await q(`SELECT count(*)::int AS n FROM hotel_reservation_events WHERE event = 'imported'`))[0].n).toBe(7);
    expect((await q(`SELECT action FROM audit_log WHERE action LIKE 'hotel import%' ORDER BY id`)).map(x => x.action)).toEqual(expect.arrayContaining(["hotel import dry run", "hotel import mapping", "hotel import row fixed", "hotel import confirmed"]));
    expect((await api("admin", "POST", `/hotel/import/${batch}/confirm`)).status).toBe(409);
    expect((await api("admin", "PATCH", `/hotel/import/${batch}/rows/170`, { skip: true })).status).toBe(409);
  });
  it("the same file again: what went in is now a duplicate; the remembered choices still apply", async () => {
    const r = await api("admin", "POST", "/hotel/import/dry-run", undefined, await workbook());
    const by = Object.fromEntries(r.body.rows.map((x: any) => [x.row, x]));
    for (const n of [168, 171, 175]) expect(by[n].status).toBe("duplicate");
    expect(by[176].reasons.join()).not.toMatch(/Unknown room type/);
    expect(by[173].channel).toBe("Expedia");
  });
});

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
import { sheetDay, datesFor, parseRoom, parsePayment, parseAmount, nameProblem, platformCode, readSheet, parseOccupancy, splitAdults, transferLine } from "../lib/sheetImport";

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
    expect(sheetDay("7th Decembre")).toEqual({ day: 7, month: 12, year: null }); // a typo still reads, by the first three letters
    expect(sheetDay("2nd Janurary 2027")).toEqual({ day: 2, month: 1, year: 2027 }); // from the real sheet (row 178)
    expect(sheetDay("3rd Febuary")).toEqual({ day: 3, month: 2, year: null });
    expect(sheetDay("5th Xyz")).toBeNull();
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
    expect(res.filter(x => x.import_row === 171).map(x => [x.room, x.group_ref, x.booking_ref])).toEqual([["201", `IMP${batch}-R171`, null], ["203", `IMP${batch}-R171`, null]]); // no reference in the sheet: none invented (owner, 2026-12-07);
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

// The owner's exact row 3 (24 columns, 2026-12-03). Columns B to H are TRUE/FALSE tick boxes; the platform is "Reservation
// platform". Rows shaped like the real data (platforms "Royal Mountain Travel", "expedia.com", "Website"; payment "Pay from Royal
// Mountain"; an amount typed "$65*3 = $195"; the red row 191). Names invented.
const REAL_HEADER = ["S", "Booking.com", "Agoda", "Expedia", "cTRIP", "Airbnb", "NEW SYS", "System", "Check-in", "Check-out", "Guest Name", "Room Type",
  "Reservation platform", "Country", "Total nights", "Occupancy", "Special Requests", "Payment", "Amount", "Payment Nabil/HBL", "Airport Pickup", "Arrival Time", "Shuttel Price", "Flight Details"];
const LONG_REQUEST = "Late arrival around 11 pm, please keep the room. Celebrating our 10th anniversary: a cake and flowers in the room if possible (we pay). One guest is allergic to nuts and feathers: no feather pillows. Quiet room away from the street, ground floor or lift please. We would like breakfast at 6:30 on the 2nd for an early trek start. Thank you!";
const ticks = (on: number) => [1, 2, 3, 4, 5, 6, 7].map(i => i === on); // B..H: Booking.com, Agoda, Expedia, cTRIP, Airbnb, NEW SYS, System
async function realSheet() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Confirmed");
  ws.getRow(3).values = REAL_HEADER;
  const put = (n: number, v: any[], red = false) => { const row = ws.getRow(n); row.values = v; if (red) row.eachCell(c => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFF0000" } }; }); };
  put(167, [1, ...ticks(1), "1st April 2027", "4th April", "Lena Sample", "201, 203 Family Room", "Booking.com", "Germany", 3, 5, LONG_REQUEST, "Already paid to Booking.com", 600, "Nabil", "Yes", new Date(Date.UTC(1899, 11, 30, 14, 30)), 15, "QR 652"]);
  // as in the real sheet: the payment typed as a hyperlink whose text is rich text
  ws.getRow(167).getCell(18).value = { text: { richText: [{ text: "Already paid to " }, { font: { underline: true }, text: "Booking.com" }] }, hyperlink: "https://www.booking.com" } as any;
  put(168, [2, ...ticks(3), "5th April", "7th April", "Ravi Sample", "Heritage Twin", "expedia.com", "India", "2 nights", 2, "", "Pay at the property", 130, "HBL", "No", "", "", ""]);
  put(169, [3, ...ticks(7), "8th April", "10th April", "Nora Sample", "Heritage Twin BB", "Website", "Nepal", 2, 2, "Ground floor please", "Pay at the property", "$65*3 = $195", "", "", "", "", ""]);
  put(170, [4, ...ticks(0), "11th April", "13th April", "Pierre Sample", "Heritage Family Room", "Royal Mountain Travel", "France", 2, 3, "", "Pay from Royal Mountain", 300, "", "Yes", 0.4375, "USD 12", "6E 1153"]);
  put(191, [25, ...ticks(2), "20th April", "21st April", "Tara Sample", "Heritage Twin", "Agoda", "Australia", "1 night", 1, "", "Already paid to Agoda", 50, "", "", "", "", ""], true);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe("the owner's real row 3 and rows like the real data", () => {
  it("each field lands on its column; the platform is 'Reservation platform', never the 'Booking.com' tick box", async () => {
    const s = await readSheet(await realSheet());
    expect(Object.fromEntries(Object.entries(s.columns).map(([k, v]: any) => [k, `${v.col}:${v.header}`]))).toEqual({
      checkIn: "9:Check-in", checkOut: "10:Check-out", guest: "11:Guest Name", roomType: "12:Room Type", platform: "13:Reservation platform", nationality: "14:Country",
      nights: "15:Total nights", pax: "16:Occupancy", notes: "17:Special Requests", payment: "18:Payment", amount: "19:Amount",
      pickup: "21:Airport Pickup", arrivalTime: "22:Arrival Time", shuttlePrice: "23:Shuttel Price", flight: "24:Flight Details",
    });
    expect(Object.values(s.columns).some((v: any) => v.col >= 2 && v.col <= 8)).toBe(false); // the tick boxes B..H
    expect(s.rows.map(r => [r.row, r.red])).toEqual([[167, false], [168, false], [169, false], [170, false], [191, true]]);
    expect(s.rows[0].cells.arrivalTime).toBe("14:30");
    expect(s.rows[0].cells.payment).toBe("Already paid to Booking.com"); // the hyperlink's rich text, read as text
  });
  it("'Total nights' as text ('2 nights', '1 night') is checked by its number", () => {
    const row = (nights: any) => ({ row: 1, red: false, cells: { checkIn: "7th December", checkOut: "9th December", nights } as any });
    expect(datesFor([row("2 nights")])[0].problem).toBeNull();
    expect(datesFor([row("2 night")])[0].problem).toBeNull();
    expect(datesFor([row(2)])[0].problem).toBeNull();
    expect(datesFor([row("3 nights")])[0].problem).toBe("Nights say 3 nights, but 2026-12-07 to 2026-12-09 is 2 nights.");
  });
  it("occupancy and the transfer line", () => {
    expect(parseOccupancy(5)).toEqual({ adults: 5, text: null });
    expect(parseOccupancy("2 Adults 1 Child")).toEqual({ adults: 2, text: "2 Adults 1 Child" });
    expect(splitAdults(5, 2)).toEqual([3, 2]);
    expect(splitAdults(1, 3)).toEqual([1, 1, 1]);
    expect(transferLine({ pickup: "Yes", arrivalTime: 0.4375, shuttlePrice: "USD 12", flight: "6E 1153" } as any)).toBe("Airport pickup: Yes · arrives 10:30 · shuttle USD 12 · flight 6E 1153");
    expect(transferLine({} as any)).toBeNull();
  });
  let batch = 0, plan: Record<number, any> = {};
  it("the dry run, row by row", async () => {
    const r = await api("admin", "POST", "/hotel/import/dry-run?name=reservation_sheet.xlsx", undefined, await realSheet());
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    batch = r.body.batchId;
    plan = Object.fromEntries(r.body.rows.map((x: any) => [x.row, x]));
    expect(r.body.counts).toMatchObject({ rows: 5, ready: 3, reservations: 4, review: 1, cancelled: 1, duplicates: 0, past: 0 });
    expect(plan[167]).toMatchObject({ status: "ready", channel: "Booking.com", collectModel: "ota_collects", nationality: "Germany", occupancy: "5", specialRequests: LONG_REQUEST,
      transfer: "Airport pickup: Yes · arrives 14:30 · shuttle 15 · flight QR 652", arrival: "2027-04-01", departure: "2027-04-04" });
    expect(plan[167].reservations.map((x: any) => [x.room, x.adults, x.ratePerNightUsd])).toEqual([["201", 3, 100], ["203", 2, 100]]);
    expect(plan[168]).toMatchObject({ status: "ready", platformText: "expedia.com", channel: "Expedia", collectModel: "hotel_collects", terms: "Due at the property", nationality: "India", transfer: "Airport pickup: No" });
    expect(plan[169]).toMatchObject({ status: "review", platformText: "Website", channel: "Website", breakfast: true });
    expect(plan[169].reasons).toEqual(['The amount "$65*3 = $195" is text: type the total in USD.']);
    expect(plan[170]).toMatchObject({ status: "ready", platformText: "Royal Mountain Travel", channel: "Royal Mountain Travel", collectModel: "ota_collects", terms: "Agency credit (Royal Mountain)",
      transfer: "Airport pickup: Yes · arrives 10:30 · shuttle USD 12 · flight 6E 1153" });
    expect(plan[170].reservations).toEqual([expect.objectContaining({ room: "201", adults: 3 })]);
    expect(plan[191]).toMatchObject({ status: "cancelled", channel: "Agoda", arrival: "2027-04-20" });
  });
  it("after confirm, the saved bookings hold the full requests, the nationality, the adults and the transfer line", async () => {
    const c = await api("admin", "POST", `/hotel/import/${batch}/confirm`);
    expect(c.body).toMatchObject({ created: 4, cancelledHistory: 1, failed: [], review: 1 });
    const res = await q(`SELECT r.import_row, t.name AS room, r.adults, r.nationality, r.notes, r.status, r.collect_model, ch.name AS channel FROM hotel_reservations r
      JOIN cafe_tables t ON t.id = r.table_id JOIN hotel_channels ch ON ch.id = r.channel_id WHERE r.import_batch_id = ${batch} ORDER BY r.import_row, t.name`);
    expect(res.map(x => [x.import_row, x.room, x.adults, x.nationality, x.status, x.channel])).toEqual([
      [167, "201", 3, "Germany", "confirmed", "Booking.com"], [167, "203", 2, "Germany", "confirmed", "Booking.com"], [168, "103", 2, "India", "confirmed", "Expedia"],
      [170, "201", 3, "France", "confirmed", "Royal Mountain Travel"], [191, "103", 1, "Australia", "cancelled", "Agoda"]]);
    const lena = res[0].notes as string;
    expect(lena.length).toBeGreaterThan(300);
    expect(lena.startsWith(LONG_REQUEST)).toBe(true); // in full, first
    expect(lena.split("\n")).toEqual([LONG_REQUEST, "Airport pickup: Yes · arrives 14:30 · shuttle 15 · flight QR 652", "OTA collect (already paid to the platform)", "Sheet amount USD 600", "Imported from the sheet, row 167"]);
    expect(lena).toBe(plan[167].notes); // exactly what the dry run showed
    expect(res[3].notes).toContain("Airport pickup: Yes · arrives 10:30 · shuttle USD 12 · flight 6E 1153");
    expect(res[3].notes).toContain("Agency credit (Royal Mountain)");
  });
});

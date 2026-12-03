// The reservation sheet import (migration 040; owner's approval, 2026-12-03). Admin only.
// The owner's .xlsx, Confirmed tab: the header on row 3, the data from row 167. Columns are found by their header text.
// Dates are text ("7th December", "20th Dec", "11th March 2027"): the year starts at 2026 and goes up by one whenever the
// month goes backwards down the sheet. A row filled exactly FFFF0000 is a cancelled booking (kept as history); any other fill
// means booked and changes nothing. Nothing here touches money: no payment, deposit or invoice is ever made.
import ExcelJS from "exceljs";
import { and, eq, gte, lt } from "drizzle-orm";
import { hotelReservationsTable, hotelRoomNightsTable, hotelRoomTypesTable, hotelRoomsTable, hotelChannelsTable, hotelImportMappingsTable, cafeTablesTable, loyaltyCustomersTable } from "@workspace/db";
import { nightsOf } from "./hotel";

export type Cell = string | number | { date: string } | null;
export type SheetRow = { row: number; red: boolean; cells: Record<string, Cell> };
export const FIELDS = ["guest", "checkIn", "checkOut", "nights", "roomType", "platform", "payment", "amount", "pax", "ref", "notes"] as const;
export type Field = typeof FIELDS[number];
const REQUIRED: Field[] = ["guest", "checkIn", "checkOut", "roomType"];
// Which header text means which field (checked in this order; the first unused column that matches wins)
const HEADERS: [Field, RegExp][] = [
  ["checkIn", /check\s*-?\s*in|arrival|^from\b|date\s+in/i], ["checkOut", /check\s*-?\s*out|departure|^to\b|date\s+out/i], ["nights", /night/i],
  ["guest", /guest\s*name|^name|client|^guest$/i], ["roomType", /room/i], ["platform", /platform|source|channel|booked|via|\bota\b|agent/i],
  ["payment", /payment|pay\b|paid/i], ["amount", /amount|price|total|usd|rate|\$/i], ["pax", /pax|adults|persons|people|no\.?\s*of\s*guests|guests$/i],
  ["ref", /ref|confirmation|booking\s*(no|id|#|number)/i], ["notes", /remark|note|comment/i],
];
export const RED = "FFFF0000";
export class ImportError extends Error { constructor(message: string, public status = 400) { super(message); } }

const text = (c: Cell): string => (c == null ? "" : typeof c === "object" ? c.date : String(c)).trim();
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const realIso = (y: number, m: number, d: number) => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d; };

// ── reading the workbook ──
function cellValue(v: any): Cell {
  if (v == null) return null;
  if (v instanceof Date) return { date: v.toISOString().slice(0, 10) };
  if (typeof v === "object") {
    if ("result" in v) return cellValue(v.result);            // a formula: its last value
    if ("richText" in v) return v.richText.map((t: any) => t.text).join("");
    if ("text" in v) return String(v.text);
    return null;
  }
  return typeof v === "number" ? v : String(v);
}
export async function readSheet(buf: Buffer, opts: { sheet?: string; headerRow?: number; startRow?: number } = {}) {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buf as any); } catch { throw new ImportError("That file could not be read as an Excel .xlsx workbook."); }
  const want = (opts.sheet ?? "Confirmed").toLowerCase();
  const ws = wb.worksheets.find(w => w.name.trim().toLowerCase() === want);
  if (!ws) throw new ImportError(`No tab called "${opts.sheet ?? "Confirmed"}". The tabs are: ${wb.worksheets.map(w => w.name).join(", ")}.`);
  const headerRow = opts.headerRow ?? 3, startRow = opts.startRow ?? 167;
  const headers: string[] = [];
  ws.getRow(headerRow).eachCell({ includeEmpty: true }, (c, col) => { headers[col] = text(cellValue(c.value)); });
  const columns: Partial<Record<Field, { col: number; header: string }>> = {};
  const used = new Set<number>();
  for (const [f, re] of HEADERS) {
    const col = headers.findIndex((h, i) => i > 0 && !used.has(i) && h && re.test(h));
    if (col > 0) { columns[f] = { col, header: headers[col] }; used.add(col); }
  }
  const missing = REQUIRED.filter(f => !columns[f]);
  if (missing.length) throw new ImportError(`Row ${headerRow} has no column for: ${missing.join(", ")}. The headers found are: ${headers.filter(Boolean).join(" | ") || "none"}.`);
  const rows: SheetRow[] = [];
  for (let r = startRow; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const cells: Record<string, Cell> = {};
    for (const f of FIELDS) cells[f] = columns[f] ? cellValue(row.getCell(columns[f]!.col).value) : null;
    if (!text(cells.guest) && !text(cells.checkIn) && !text(cells.roomType)) continue; // an empty row
    let red = false;
    row.eachCell({ includeEmpty: false }, c => { const f: any = c.fill; if (f?.type === "pattern" && String(f.fgColor?.argb ?? "").toUpperCase() === RED) red = true; });
    rows.push({ row: r, red, cells });
  }
  return { sheet: ws.name, headerRow, startRow, columns, headers: headers.filter(Boolean), rows };
}

// ── dates ──
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const monthOf = (w: string) => { const x = w.toLowerCase(); if (x === "sept") return 9; return x.length >= 3 ? MONTHS.findIndex(n => n.startsWith(x)) + 1 : 0; };
// "7th December", "20th Dec", "22nd Dec.", "11th March 2027", "December 7", a real date cell; null when not a date
export function sheetDay(c: Cell): { day: number; month: number; year: number | null } | null {
  if (c && typeof c === "object") { const [y, m, d] = c.date.split("-").map(Number); return { day: d, month: m, year: y }; }
  const s = text(c).replace(/\s+/g, " ").replace(/,/g, "");
  let m = /^(\d{1,2})(?:st|nd|rd|th)? (?:of )?([A-Za-z]{3,9})\.?(?: (\d{4}))?$/.exec(s);
  if (m) { const mo = monthOf(m[2]); return mo ? { day: +m[1], month: mo, year: m[3] ? +m[3] : null } : null; }
  m = /^([A-Za-z]{3,9})\.? (\d{1,2})(?:st|nd|rd|th)?(?: (\d{4}))?$/.exec(s);
  if (m) { const mo = monthOf(m[1]); return mo ? { day: +m[2], month: mo, year: m[3] ? +m[3] : null } : null; }
  return null;
}
// Gives each row its arrival and departure. The year starts at 2026 and goes up by one when the check-in month goes backwards
// (down the sheet); a year written on a row resets it. A check-out month before its check-in month is the next year.
export function datesFor(rows: SheetRow[], startYear = 2026) {
  let year = startYear, lastMonth = 0;
  return rows.map(r => {
    const a = sheetDay(r.cells.checkIn), b = sheetDay(r.cells.checkOut);
    if (!a) return { row: r.row, problem: `Check-in "${text(r.cells.checkIn)}" is not a date this import reads.` };
    if (a.year != null) year = a.year; else if (lastMonth && a.month < lastMonth) year += 1;
    lastMonth = a.month;
    if (!realIso(year, a.month, a.day)) return { row: r.row, problem: `Check-in "${text(r.cells.checkIn)}" is not a real day.` };
    const arrival = iso(year, a.month, a.day);
    if (!b) return { row: r.row, arrival, problem: `Check-out "${text(r.cells.checkOut)}" is not a date this import reads.` };
    const outYear = b.year ?? (b.month < a.month ? year + 1 : year);
    if (!realIso(outYear, b.month, b.day)) return { row: r.row, arrival, problem: `Check-out "${text(r.cells.checkOut)}" is not a real day.` };
    const departure = iso(outYear, b.month, b.day);
    if (departure <= arrival) return { row: r.row, arrival, departure, problem: "Check-out is not after check-in." };
    const n = nightsOf(arrival, departure).length;
    const typed = text(r.cells.nights);
    if (typed && Number(typed) !== n) return { row: r.row, arrival, departure, problem: `Nights say ${typed}, but ${arrival} to ${departure} is ${n} night${n === 1 ? "" : "s"}.` };
    return { row: r.row, arrival, departure, problem: null as string | null };
  });
}

// ── rooms, platforms, payment, amount, guests ──
export function parseRoom(c: Cell) {
  const s = text(c);
  const numbers = [...new Set(s.match(/\b[1-9]\d{2}\b/g) ?? [])];
  const breakfast = /\bB\s*&?\s*B\b|breakfast/i.test(s);
  const typeText = s.replace(/\b[1-9]\d{2}\b/g, " ").replace(/\bB\s*&?\s*B\b|\bRO\b|\bEP\b|breakfast|room only/gi, " ").replace(/[(),;:+\-/&#]+|\band\b/gi, " ").replace(/\s+/g, " ").trim();
  return { numbers, breakfast, typeText, key: typeText.toLowerCase() };
}
export const PLATFORMS: [RegExp, string][] = [
  [/royal\s*mountain/i, "royal_mountain"], [/nepal\s*immersive/i, "nepalimmersive"],
  [/booking/i, "booking"], [/expedia/i, "expedia"], [/agoda/i, "agoda"], [/\btrip\b|trip\.com|ctrip/i, "trip"],
  [/whats\s*app|\bwa\b/i, "whatsapp"], [/web\s*site|\bweb\b|online/i, "website"], [/airbnb/i, "airbnb"], [/walk\s*-?\s*in/i, "walk_in"], [/direct/i, "direct"],
];
export const platformCode = (s: string) => PLATFORMS.find(([re]) => re.test(s))?.[1] ?? null;
// "Already paid to X" = the platform collected; "Pay at the property" = due at the property; "Pay from <agency>" = agency credit
export function parsePayment(c: Cell): { collectModel: "ota_collects" | "hotel_collects"; terms: string; agency: string | null } | null {
  const s = text(c);
  if (!s) return null;
  if (/already\s+paid/i.test(s)) return { collectModel: "ota_collects", terms: "OTA collect (already paid to the platform)", agency: null };
  if (/pay(able)?\s+at\s+(the\s+)?(property|hotel)/i.test(s)) return { collectModel: "hotel_collects", terms: "Due at the property", agency: null };
  const m = /pay\s+from\s+(.+)$/i.exec(s);
  if (m) return { collectModel: "ota_collects", terms: `Agency credit (${m[1].trim()})`, agency: m[1].trim() };
  return null;
}
// A plain number (USD); "$65*3 = $195" and the like go to review
export function parseAmount(c: Cell): { usd: number | null; problem: string | null } {
  if (c == null || text(c) === "") return { usd: null, problem: null };
  if (typeof c === "number") return c >= 0 ? { usd: Math.round(c * 100) / 100, problem: null } : { usd: null, problem: "The amount is negative." };
  const s = text(c);
  const m = /^(?:US\s*)?\$?\s*([\d,]+(?:\.\d{1,2})?)\s*(?:USD)?$/i.exec(s);
  if (m) return { usd: Number(m[1].replace(/,/g, "")), problem: null };
  return { usd: null, problem: `The amount "${s}" is text: type the total in USD.` };
}
export function nameProblem(c: Cell): string | null {
  const s = text(c);
  if (!s) return "No guest name.";
  if (/\/|&|\band\b|,|\+/i.test(s)) return `"${s}" looks like two people or a "surname/name" form: type the guest's name as it should be.`;
  return null;
}
export const guestKey = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

// ── the plan: what each row would become, against the database now ──
export type Override = { guestName?: string; amountUsd?: number; skip?: boolean };
export type PlannedRes = { tableId: number; room: string; arrival: string; departure: string; ratePerNightUsd: number | null };
export type PlanRow = {
  row: number; status: "ready" | "review" | "duplicate" | "past" | "cancelled" | "skipped"; reasons: string[];
  guest: string; arrival?: string; departure?: string; channelId?: number; channel?: string; collectModel?: string; terms?: string | null; breakfast?: boolean; adults?: number;
  ref?: string | null; amountUsd?: number | null; roomText: string; platformText: string; reservations: PlannedRes[]; notes?: string | null;
};

export async function buildPlan(ex: any, batch: { id: number; rows: SheetRow[]; overrides: Record<string, Override> }, today: string) {
  const [types, rooms, channels, maps] = await Promise.all([
    ex.select().from(hotelRoomTypesTable),
    ex.select({ id: cafeTablesTable.id, name: cafeTablesTable.name, roomTypeId: hotelRoomsTable.roomTypeId }).from(cafeTablesTable).leftJoin(hotelRoomsTable, eq(hotelRoomsTable.tableId, cafeTablesTable.id))
      .where(and(eq(cafeTablesTable.isRoom, true), eq(cafeTablesTable.isActive, true))),
    ex.select().from(hotelChannelsTable),
    ex.select().from(hotelImportMappingsTable),
  ]);
  const roomMap = new Map<string, any>(maps.filter((m: any) => m.kind === "room").map((m: any) => [m.sourceText, m.target]));
  const platMap = new Map<string, any>(maps.filter((m: any) => m.kind === "platform").map((m: any) => [m.sourceText, m.target]));
  const roomByName = new Map<string, any>(rooms.map((r: any) => [String(r.name ?? "").trim(), r]));
  const chByCode = new Map<string, any>(channels.map((c: any) => [c.code, c]));
  const dates = datesFor(batch.rows);
  // the nights already held, and every reservation's key, over the sheet's whole span
  const spans = dates.filter((d: any) => d.arrival && d.departure);
  const from = spans.reduce((m: string, d: any) => (d.arrival < m ? d.arrival : m), "9999-12-31"), to = spans.reduce((m: string, d: any) => (d.departure > m ? d.departure : m), "0000-01-01");
  const held = new Set<string>(spans.length ? (await ex.select({ t: hotelRoomNightsTable.tableId, n: hotelRoomNightsTable.night }).from(hotelRoomNightsTable)
    .where(and(gte(hotelRoomNightsTable.night, from), lt(hotelRoomNightsTable.night, to)))).map((x: any) => `${x.t}:${x.n}`) : []);
  // guest and dates → the rooms and room types already booked (a duplicate is the same guest, dates and room; for a row with
  // no room number, the same room type)
  const existing = new Map<string, Set<string>>();
  const mark = (m: Map<string, Set<string>>, k: string, v: string[]) => { const set = m.get(k) ?? new Set<string>(); v.forEach(x => set.add(x)); m.set(k, set); };
  if (spans.length) for (const x of await ex.select({ g: loyaltyCustomersTable.name, a: hotelReservationsTable.arrival, d: hotelReservationsTable.departure, t: hotelReservationsTable.tableId, ty: hotelRoomsTable.roomTypeId })
    .from(hotelReservationsTable).innerJoin(loyaltyCustomersTable, eq(loyaltyCustomersTable.id, hotelReservationsTable.customerId)).leftJoin(hotelRoomsTable, eq(hotelRoomsTable.tableId, hotelReservationsTable.tableId))
    .where(and(gte(hotelReservationsTable.departure, from), lt(hotelReservationsTable.arrival, to)))) mark(existing, `${guestKey(x.g)}|${x.a}|${x.d}`, [`t${x.t}`, `y${x.ty}`]);
  const taken = new Set<string>(); // nights planned by earlier rows of this file
  const seen = new Map<string, Set<string>>();
  const unknownRooms = new Map<string, number[]>(), unknownPlatforms = new Map<string, number[]>();
  const out: PlanRow[] = [];
  for (const [i, r] of batch.rows.entries()) {
    const o = batch.overrides[String(r.row)] ?? {};
    const d: any = dates[i];
    const reasons: string[] = [];
    const guest = (o.guestName ?? text(r.cells.guest)).trim();
    const roomText = text(r.cells.roomType), platformText = text(r.cells.platform);
    const p: PlanRow = { row: r.row, status: "ready", reasons, guest, arrival: d.arrival, departure: d.departure, roomText, platformText, reservations: [], ref: text(r.cells.ref) || null, notes: text(r.cells.notes) || null };
    out.push(p);
    if (o.skip) { p.status = "skipped"; reasons.push("Skipped by the admin."); continue; }
    if (d.departure && d.departure < today) { p.status = "past"; continue; }
    if (d.problem) reasons.push(d.problem);
    if (!o.guestName) { const np = nameProblem(r.cells.guest); if (np) reasons.push(np); }
    // the channel: a remembered choice, the lookup table, or an agency named in "Pay from …"
    const pay = parsePayment(r.cells.payment);
    let code = platMap.get(platformText.toLowerCase())?.code ?? platformCode(platformText) ?? (pay?.agency ? platformCode(pay.agency) : null);
    if (!code && !platformText && !pay?.agency) code = "direct";
    const ch = code ? chByCode.get(code) : null;
    if (!ch) { reasons.push(`Unknown platform "${platformText || pay?.agency}": choose its channel.`); const k = (platformText || pay?.agency || "").toLowerCase(); unknownPlatforms.set(k, [...(unknownPlatforms.get(k) ?? []), r.row]); }
    else { p.channelId = ch.id; p.channel = ch.name; p.collectModel = ch.kind === "agency" ? "ota_collects" : pay?.collectModel ?? ch.collectModel; }
    p.terms = pay?.terms ?? (ch?.kind === "agency" ? "Agency credit" : null);
    if (text(r.cells.payment) && !pay) p.terms = `Payment as typed: ${text(r.cells.payment)}`;
    // rooms
    const rp = parseRoom(r.cells.roomType);
    p.breakfast = rp.breakfast;
    const remembered = roomMap.get(rp.key);
    const type = remembered?.roomTypeId ? types.find((t: any) => t.id === remembered.roomTypeId)
      : rp.key ? (() => { const hits = types.filter((t: any) => { const n = t.name.toLowerCase(); return n === rp.key || n.includes(rp.key) || rp.key.includes(n); }); return hits.length === 1 ? hits[0] : null; })() : null;
    let picks: any[] = [];
    if (rp.numbers.length) {
      for (const n of rp.numbers) { const rm = roomByName.get(n); if (rm) picks.push(rm); else reasons.push(`Room ${n} is not a hotel room.`); }
    } else if (!type) {
      reasons.push(rp.key ? `Unknown room type "${roomText}": choose the room type.` : "No room type on this row.");
      if (rp.key) unknownRooms.set(rp.key, [...(unknownRooms.get(rp.key) ?? []), r.row]);
    }
    const nights = d.arrival && d.departure ? nightsOf(d.arrival, d.departure) : [];
    // duplicates: already entered, or on an earlier row of this file
    const gk = `${guestKey(guest)}|${d.arrival}|${d.departure}`;
    const want = rp.numbers.length ? picks.map((x: any) => `t${x.id}`) : type ? [`y${type.id}`] : [];
    const isIn = (m: Map<string, Set<string>>) => want.length > 0 && want.every(w => m.get(gk)?.has(w));
    if (d.arrival && d.departure && isIn(existing)) { p.status = "duplicate"; reasons.push("Already entered (same guest, dates and room)."); continue; }
    if (d.arrival && d.departure && isIn(seen)) { p.status = "duplicate"; reasons.push("The same booking is on an earlier row of this file."); continue; }
    if (!rp.numbers.length && type && nights.length && !r.red) {
      const free = rooms.filter((x: any) => x.roomTypeId === type.id && nights.every(n => !held.has(`${x.id}:${n}`) && !taken.has(`${x.id}:${n}`)));
      if (free.length) picks = [free.sort((a: any, b: any) => String(a.name).localeCompare(String(b.name)))[0]];
      else reasons.push(`No ${type.name} room is free for all ${nights.length} night${nights.length === 1 ? "" : "s"}.`);
    }
    // amount (USD total for the row, shared between its rooms)
    const am = o.amountUsd != null ? { usd: Number(o.amountUsd), problem: null } : parseAmount(r.cells.amount);
    if (am.problem) reasons.push(am.problem);
    p.amountUsd = am.usd;
    const perNight = am.usd != null && nights.length && picks.length ? Math.round((am.usd / nights.length / picks.length) * 100) / 100 : null;
    const pax = Number(text(r.cells.pax));
    p.adults = Number.isInteger(pax) && pax >= 1 ? Math.max(1, Math.ceil(pax / Math.max(1, picks.length))) : 1;
    p.reservations = picks.map(x => ({ tableId: x.id, room: String(x.name), arrival: d.arrival, departure: d.departure, ratePerNightUsd: perNight }));
    if (d.arrival && d.departure) mark(seen, gk, [...p.reservations.map(x => `t${x.tableId}`), ...(type ? [`y${type.id}`] : []), ...picks.map((x: any) => `y${x.roomTypeId}`)]);
    // clashes with what is held
    if (r.red) { // cancelled history: no nights are held, so any room of the type will do
      if (!p.reservations.length && type) { const first = rooms.filter((x: any) => x.roomTypeId === type.id).sort((a: any, b: any) => String(a.name).localeCompare(String(b.name)))[0];
        if (first) p.reservations = [{ tableId: first.id, room: String(first.name), arrival: d.arrival, departure: d.departure, ratePerNightUsd: perNight }]; }
      p.status = reasons.length || !p.reservations.length ? "review" : "cancelled"; continue;
    }
    if (d.arrival && d.arrival < today) reasons.push("Arrived before today: check this guest in by hand (Rooms tab), it is not imported.");
    for (const x of p.reservations) {
      const clash = nights.filter(n => held.has(`${x.tableId}:${n}`) || taken.has(`${x.tableId}:${n}`));
      if (clash.length) reasons.push(`Room ${x.room} is already held on ${clash.length === 1 ? clash[0] : `${clash[0]} and ${clash.length - 1} more night${clash.length === 2 ? "" : "s"}`} (a booking, a block or a platform hold).`);
    }
    if (reasons.length || !p.reservations.length) { p.status = "review"; if (!reasons.length) reasons.push("No room could be chosen."); continue; }
    for (const x of p.reservations) for (const n of nights) taken.add(`${x.tableId}:${n}`);
  }
  const count = (s: PlanRow["status"]) => out.filter(x => x.status === s).length;
  return {
    rows: out,
    counts: { rows: out.length, ready: count("ready"), reservations: out.filter(x => x.status === "ready").reduce((t, x) => t + x.reservations.length, 0), review: count("review"),
      cancelled: count("cancelled"), duplicates: count("duplicate"), past: count("past"), skipped: count("skipped") },
    unknownRooms: [...unknownRooms].map(([text, rows]) => ({ text, rows })), unknownPlatforms: [...unknownPlatforms].map(([text, rows]) => ({ text, rows })),
    roomTypes: types.map((t: any) => ({ id: t.id, name: t.name })), channels: channels.filter((c: any) => c.active).map((c: any) => ({ id: c.id, code: c.code, name: c.name, kind: c.kind })),
  };
}

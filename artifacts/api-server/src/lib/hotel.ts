// Step 10 H1 (docs/specs/step10-hotel.md v2): reservations, room nights, housekeeping. Pure rules first (unit tested), then the
// helpers that run inside a route's transaction. Nothing here touches the ledger, invoices or VAT.
import { cafeTablesTable, hotelRoomsTable, hotelRoomStatusLogTable, hotelRoomNightsTable, hotelReservationsTable, hotelReservationEventsTable,
  hotelRoomTypesTable, hotelRatesTable, hotelSeasonsTable, hotelChannelsTable, roomStaysTable, loyaltyCustomersTable } from "@workspace/db";
import { and, eq, gte, lt, inArray, sql, isNull, desc } from "drizzle-orm";

export class HotelError extends Error { constructor(public status: number, message: string, public extra: Record<string, unknown> = {}) { super(message); } }

// ── dates (YYYY-MM-DD, calendar days, no time zone) ──
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function nightsOf(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d < to && out.length < 400; d = addDays(d, 1)) out.push(d);
  return out;
}
export const realDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

// ── guests per room (spec 4.5) ──
export function paxProblem(adults: number, children: number, pax: number | null, extraBed: boolean): string | null {
  if (pax == null) return null;
  const allowed = pax + (extraBed ? 1 : 0);
  return adults + children > allowed ? `This room type takes ${pax} guest${pax === 1 ? "" : "s"}${extraBed ? " plus an extra bed" : ""}. ${adults + children} is too many${extraBed ? "" : " (the admin can allow an extra bed)"}.` : null;
}

// ── housekeeping (spec 4.8) ──
export type RoomStatus = "ready" | "occupied" | "dirty" | "cleaning" | "cleaned" | "out_of_order";
export const STATUS_LABEL: Record<RoomStatus, string> = { ready: "Ready", occupied: "Occupied", dirty: "Dirty", cleaning: "Cleaning", cleaned: "Cleaned", out_of_order: "Out of order" };
// A manual change: who may move a room from one status to another. Occupied is never set or cleared by hand.
// may.outOfOrder: the Hotel settings action "Out of order" (Build 11; before: the admin). may.clean: the Housekeeping action
// "Start, finish and mark rooms ready" (Build 15; before: the admin, supervisors, reception and housekeeping by name)
export type StatusRights = { clean: boolean; outOfOrder: boolean };
export function statusChange(from: RoomStatus, to: RoomStatus, may: StatusRights, reason: string | null): string | null {
  if (from === to) return `The room is already ${STATUS_LABEL[to]}.`;
  if (from === "occupied" || to === "occupied") return "Occupied is set by check-in and cleared by check-out.";
  if (to === "out_of_order" || from === "out_of_order") {
    if (!may.outOfOrder) return "Only the admin puts a room out of order or back in use (Hotel: Out of order).";
    if (to === "out_of_order" && !reason) return "Give a reason for putting the room out of order.";
    if (from === "out_of_order" && to !== "dirty") return "A room back in use goes to Dirty first, then it is cleaned.";
    return null;
  }
  if (!may.clean) return "Your role cannot change a room's cleaning status (Housekeeping: Start, finish and mark rooms ready).";
  const ok: Record<string, RoomStatus[]> = { dirty: ["cleaning"], cleaning: ["cleaned", "dirty"], cleaned: ["ready", "dirty"], ready: ["dirty"] };
  if (!(ok[from] ?? []).includes(to)) return `${STATUS_LABEL[from]} cannot go straight to ${STATUS_LABEL[to]}. Dirty → Start (Cleaning) → Done (Cleaned) → Ready.`;
  return null;
}

// ── rates ──
// The night's rate: a season covering the night wins over the base rate (no season), in the reservation's currency
export function pickRate(rates: { seasonId: number | null; currency: string; rate: string; includesVat: boolean }[], seasons: { id: number; fromDate: string; toDate: string }[], night: string, currency: string) {
  const inSeason = seasons.filter(s => s.fromDate <= night && night <= s.toDate).map(s => s.id);
  const mine = rates.filter(r => r.currency === currency);
  const r = mine.find(x => x.seasonId != null && inSeason.includes(x.seasonId)) ?? mine.find(x => x.seasonId == null);
  return r ? { rate: Math.round(parseFloat(r.rate) * 100) / 100, includesVat: r.includesVat } : null;
}

// ── transaction helpers ──
export const uniqueViolation = (e: any) => e?.code === "23505" || e?.cause?.code === "23505";

// Late check-in (owner, 2026-12-08; migration 050): a booking stays due until arrivalsDueUntil (HH:MM, Nepal) on the day after
// its arrival. Before that it is "Arriving tonight" and can be checked in; after it, "Did not arrive" and a no-show may be marked.
export function arrivalCutoff(arrival: string, dueUntil: string): Date {
  const next = new Date(`${arrival}T00:00:00Z`); next.setUTCDate(next.getUTCDate() + 1);
  return new Date(Date.parse(`${next.toISOString().slice(0, 10)}T${dueUntil}:00Z`) - 345 * 60000); // Nepal is UTC+5:45
}
export const stillDue = (arrival: string, dueUntil: string, now = new Date()) => now.getTime() < arrivalCutoff(arrival, dueUntil).getTime();
export const cutoffText = (arrival: string, dueUntil: string) => { const c = new Date(arrivalCutoff(arrival, dueUntil).getTime() + 345 * 60000).toISOString(); return `${c.slice(0, 10)} ${c.slice(11, 16)}`; };

export async function resEvent(tx: any, reservationId: number, event: string, detail: Record<string, unknown>, user: string) {
  await tx.insert(hotelReservationEventsTable).values({ reservationId, event, detail, userName: user || "user" });
}

export async function roomRow(tx: any, tableId: number) {
  const [r] = await tx.select({ status: hotelRoomsTable.status, prevStatus: hotelRoomsTable.prevStatus, roomTypeId: hotelRoomsTable.roomTypeId, pax: hotelRoomTypesTable.pax, typeName: hotelRoomTypesTable.name })
    .from(hotelRoomsTable).leftJoin(hotelRoomTypesTable, eq(hotelRoomTypesTable.id, hotelRoomsTable.roomTypeId)).where(eq(hotelRoomsTable.tableId, tableId));
  return { status: (r?.status ?? "ready") as RoomStatus, prevStatus: (r?.prevStatus ?? null) as RoomStatus | null, roomTypeId: r?.roomTypeId ?? null, pax: r?.pax ?? null, typeName: r?.typeName ?? null };
}

// Sets a room's status and logs it. savePrev keeps the status before check-in.
// Housekeeping tracks the rooms that have a hotel_rooms row: migration 032 gives one to every room, and the admin's room type
// gives one to a room added later. An automatic change (check-in, check-out, a cancelled stay, a move) leaves an untracked room
// alone; a change by hand creates its row.
export async function setRoomStatus(tx: any, tableId: number, to: RoomStatus, user: string, reason: string | null, savePrev = false, auto = true) {
  if (auto && !(await tx.select({ id: hotelRoomsTable.tableId }).from(hotelRoomsTable).where(eq(hotelRoomsTable.tableId, tableId)))[0]) return;
  const cur = await roomRow(tx, tableId);
  if (cur.status === to) return;
  const set: Record<string, unknown> = { status: to, statusBy: user, statusAt: new Date(), ...(savePrev ? { prevStatus: cur.status } : {}) };
  await tx.insert(hotelRoomsTable).values({ tableId, ...set } as any).onConflictDoUpdate({ target: hotelRoomsTable.tableId, set });
  await tx.insert(hotelRoomStatusLogTable).values({ tableId, fromStatus: cur.status, toStatus: to, reason, userName: user || "user" });
}

// The room as a hotel room (is_room), with its name
export async function hotelRoom(tx: any, tableId: number) {
  if (!Number.isInteger(tableId) || tableId <= 0) throw new HotelError(400, "Choose the room.");
  const [room] = await tx.select({ id: cafeTablesTable.id, name: cafeTablesTable.name, isRoom: cafeTablesTable.isRoom, isActive: cafeTablesTable.isActive }).from(cafeTablesTable).where(eq(cafeTablesTable.id, tableId));
  if (!room?.isRoom) throw new HotelError(400, "That table is not a hotel room.");
  return room as { id: number; name: string | null };
}

// An open stay blocks its room from today to the later of its expected check-out and tomorrow (an overstay keeps it blocked)
export async function openStayConflict(tx: any, tableId: number, from: string, to: string, today: string, exceptStayId?: number) {
  const [s] = await tx.select({ id: roomStaysTable.id, checkOut: roomStaysTable.checkOut, guest: loyaltyCustomersTable.name })
    .from(roomStaysTable).leftJoin(loyaltyCustomersTable, eq(loyaltyCustomersTable.id, roomStaysTable.customerId))
    .where(and(eq(roomStaysTable.tableId, tableId), eq(roomStaysTable.status, "open")));
  if (!s || s.id === exceptStayId) return null;
  const until = s.checkOut > addDays(today, 1) ? s.checkOut : addDays(today, 1);
  return from < until && to > today ? { stayId: s.id, guest: s.guest ?? "a guest", until, overstay: s.checkOut <= today } : null;
}

// Claims the nights [from, to) of a room for a reservation or a block. Past nights (before today) are facts: one already held
// is skipped. From tonight on every night must be free; the unique index refuses a booking saved at the same moment.
export async function claimNights(tx: any, a: { tableId: number; from: string; to: string; today: string; kind: "reservation" | "block"; reservationId?: number; blockId?: number;
  rates?: Map<string, { rate: number; includesVat: boolean } | null>; currency?: string | null; roomName?: string | null }) {
  const nights = nightsOf(a.from, a.to);
  const future = nights.filter(n => n >= a.today);
  if (future.length) {
    const taken = await tx.select({ night: hotelRoomNightsTable.night, kind: hotelRoomNightsTable.kind, reservationId: hotelRoomNightsTable.reservationId, blockId: hotelRoomNightsTable.blockId, guest: loyaltyCustomersTable.name })
      .from(hotelRoomNightsTable).leftJoin(hotelReservationsTable, eq(hotelReservationsTable.id, hotelRoomNightsTable.reservationId))
      .leftJoin(loyaltyCustomersTable, eq(loyaltyCustomersTable.id, hotelReservationsTable.customerId))
      .where(and(eq(hotelRoomNightsTable.tableId, a.tableId), inArray(hotelRoomNightsTable.night, future))).orderBy(hotelRoomNightsTable.night).limit(1);
    if (taken.length) {
      const t = taken[0];
      const who = t.kind === "block" ? `blocked (block #${t.blockId})` : `booked (reservation #${t.reservationId}, ${t.guest ?? "guest"})`;
      throw new HotelError(409, `Room ${a.roomName ?? ""} is ${who} on ${t.night}. Move that booking or choose another room or dates.`.replace("Room  ", "Room "), { conflictNight: t.night, reservationId: t.reservationId ?? null });
    }
  }
  const row = (night: string) => {
    const r = a.rates?.get(night) ?? null;
    return { tableId: a.tableId, night, kind: a.kind, reservationId: a.reservationId ?? null, blockId: a.blockId ?? null, rate: r ? String(r.rate) : null, currency: r ? a.currency ?? null : null, includesVat: r ? r.includesVat : null };
  };
  const past = nights.filter(n => n < a.today);
  if (past.length) await tx.insert(hotelRoomNightsTable).values(past.map(row)).onConflictDoNothing();
  if (future.length) await tx.insert(hotelRoomNightsTable).values(future.map(row));
  return nights.length;
}

// The rate of every night in [from, to) for a room type and currency (null when none is set)
export async function tableRates(tx: any, roomTypeId: number | null, currency: string, from: string, to: string) {
  const out = new Map<string, { rate: number; includesVat: boolean } | null>();
  const nights = nightsOf(from, to);
  if (roomTypeId == null) { for (const n of nights) out.set(n, null); return out; }
  const rates = await tx.select().from(hotelRatesTable).where(and(eq(hotelRatesTable.roomTypeId, roomTypeId), eq(hotelRatesTable.active, true))); // a deactivated rate is not offered
  const seasons = await tx.select().from(hotelSeasonsTable);
  for (const n of nights) out.set(n, pickRate(rates, seasons, n, currency));
  return out;
}

export async function channelByCode(tx: any, code: string) {
  const [c] = await tx.select().from(hotelChannelsTable).where(eq(hotelChannelsTable.code, code));
  if (c) return c;
  // the walk-in and direct channels exist from migration 032; a database without them (tests) gets them on first use
  const names: Record<string, [string, string]> = { walk_in: ["Walk-in", "walk_in"], direct: ["Direct", "direct"] };
  if (!names[code]) return null;
  await tx.insert(hotelChannelsTable).values({ code, name: names[code][0], kind: names[code][1] }).onConflictDoNothing();
  const [again] = await tx.select().from(hotelChannelsTable).where(eq(hotelChannelsTable.code, code));
  return again;
}

// H2a: the nights of a reservation still on an invoice (a line with an amount left after credit notes), from a day on
export async function invoicedNightsFrom(tx: any, reservationId: number, fromDay?: string): Promise<string[]> {
  const r = await tx.execute(sql`SELECT DISTINCT l.night::text AS night FROM hotel_invoice_lines l JOIN hotel_invoices i ON i.id = l.invoice_id
    WHERE i.reservation_id = ${reservationId} AND l.kind = 'night' ${fromDay ? sql`AND l.night >= ${fromDay}` : sql``}
      AND l.amount - COALESCE((SELECT SUM(c.amount) FROM hotel_credit_note_lines c WHERE c.invoice_line_id = l.id), 0) > 0.005 ORDER BY 1`);
  return ((r as any).rows ?? r).map((x: any) => String(x.night));
}
export function invoicedNightsError(nights: string[], what: string) {
  return new HotelError(409, `${what}: the night${nights.length === 1 ? "" : "s"} ${nights.join(", ")} ${nights.length === 1 ? "is" : "are"} already invoiced. Ask the accountant or the admin for a credit note for ${nights.length === 1 ? "it" : "them"} first.`, { invoicedNights: nights });
}

// Frees the nights of a reservation from a day on (all of them without a day). An invoiced night is never dropped (H2a):
// it needs a credit note first. A room move keeps the same nights in another room (keepInvoiced).
export async function releaseNights(tx: any, reservationId: number, fromDay?: string, opts: { keepInvoiced?: boolean } = {}) {
  if (!opts.keepInvoiced) {
    const hit = await invoicedNightsFrom(tx, reservationId, fromDay);
    if (hit.length) throw invoicedNightsError(hit, "These nights cannot be released");
  }
  await tx.delete(hotelRoomNightsTable).where(and(eq(hotelRoomNightsTable.reservationId, reservationId), fromDay ? gte(hotelRoomNightsTable.night, fromDay) : sql`true`));
}

// A checked-in or confirmed reservation's departure changes: nights after it go, new ones are claimed
export async function setDeparture(tx: any, res: { id: number; tableId: number; arrival: string; departure: string; currency: string; roomTypeId?: number | null }, departure: string, today: string, roomName: string | null) {
  if (departure <= res.arrival) throw new HotelError(400, "Departure must be after arrival.");
  if (departure === res.departure) return false;
  if (departure < res.departure) await releaseNights(tx, res.id, departure);
  else {
    // fix-pack 2026-12-02: an extension is priced like the reservation's last night (a typed or channel rate carries on, in its
    // currency and with its includes-VAT flag); the rate table only when the reservation has no priced night
    const [last] = await tx.select().from(hotelRoomNightsTable).where(eq(hotelRoomNightsTable.reservationId, res.id)).orderBy(desc(hotelRoomNightsTable.night)).limit(1);
    let rates: Map<string, { rate: number; includesVat: boolean } | null>, currency = res.currency;
    if (last?.rate != null) {
      rates = new Map(nightsOf(res.departure, departure).map(n => [n, { rate: Number(last.rate), includesVat: !!last.includesVat }]));
      currency = last.currency ?? res.currency;
    } else rates = await tableRates(tx, res.roomTypeId ?? (await roomRow(tx, res.tableId)).roomTypeId, res.currency, res.departure, departure);
    await claimNights(tx, { tableId: res.tableId, from: res.departure, to: departure, today, kind: "reservation", reservationId: res.id, rates, currency, roomName });
  }
  await tx.update(hotelReservationsTable).set({ departure, updatedAt: new Date() }).where(eq(hotelReservationsTable.id, res.id));
  return true;
}

void lt; void isNull;

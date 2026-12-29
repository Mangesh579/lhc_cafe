// Step 10 H1 (docs/specs/step10-hotel.md v2, sections 4.1-4.11): Sulimha Durbar reservations, the room calendar, housekeeping
// by reception, out-of-order blocks, the hotel settings and the NRB USD rate. No ledger, invoice or VAT row is touched.
// Check-in through a reservation opens the existing room stay (routes/stays.ts keeps check-out, the folio and the bills).
import { txAs } from "../lib/actor";
import { Router } from "express";
import type { Response } from "express";
import { db, cafeTablesTable, loyaltyCustomersTable, roomStaysTable, hotelSettingsTable, hotelRoomTypesTable, hotelRoomsTable, hotelRoomStatusLogTable,
  hotelSeasonsTable, hotelRatesTable, hotelChannelsTable, hotelChannelRoomMapTable, hotelReservationsTable, hotelReservationEventsTable,
  hotelRoomBlocksTable, hotelRoomNightsTable, fxRatesTable, hotelInvoicesTable, hotelPaymentsTable } from "@workspace/db";
import { and, eq, ne, gte, lt, lte, inArray, asc, desc, sql, or, ilike } from "drizzle-orm";
import { authenticate, type AuthRequest } from "../middlewares/auth";
import { can as canDo, mayReq } from "../lib/access";
import { nepalDay } from "../lib/ledgerData";
import { stayEvent } from "../lib/stayEvents";
import { changeCollectModel, NOT_PLATFORM, paymentStates } from "../lib/hotelSettle";
import { HotelError, addDays, nightsOf, realDay, paxProblem, statusChange, STATUS_LABEL, uniqueViolation, resEvent, roomRow, setRoomStatus,
  hotelRoom, openStayConflict, claimNights, tableRates, channelByCode, releaseNights, setDeparture, invoicedNightsFrom, invoicedNightsError, stillDue, cutoffText, type RoomStatus } from "../lib/hotel";
import { readGuestId, idProblem, folioOf } from "../lib/hotelFolio";
import { audit } from "../lib/audit";
import { logActivity, rs, num as fmtNum, bsDay, changes, type ChangeRow } from "../lib/activity";
const yesNo = (v: unknown) => (v == null ? null : v ? "yes" : "no");
const COLLECT_WORD: Record<string, string> = { ota_collects: "the platform collects", hotel_collects: "the hotel collects" };
async function rateName(ex: any, roomTypeId: number, seasonId: number | null, currency: string) {
  const [t] = await ex.select({ name: hotelRoomTypesTable.name }).from(hotelRoomTypesTable).where(eq(hotelRoomTypesTable.id, roomTypeId));
  const [s] = seasonId == null ? [] : await ex.select({ name: hotelSeasonsTable.name }).from(hotelSeasonsTable).where(eq(hotelSeasonsTable.id, seasonId));
  return `${t?.name ?? "a room type"}, ${s ? `${s.name} season` : "base rate"}, ${currency}`;
}
const money2 = (cur: string, v: unknown) => (cur === "USD" ? `USD ${fmtNum(v)}` : rs(v));
import { bookingName, roomName } from "../lib/activityHotel";
const BOOKING_FIELD: Record<string, string> = { guestName: "guest name", channelId: "channel", bookingRef: "booking reference", collectModel: "who collects", adults: "adults", children: "children",
  extraBed: "extra bed", breakfastIncluded: "breakfast", notes: "notes", platformRoomName: "platform room name", commissionPct: "commission", nationality: "nationality", idType: "ID", idNo: "ID" };
const fieldsOf = (b: Record<string, unknown>) => [...new Set(Object.keys(b ?? {}).filter(k => k !== "reason").map(k => BOOKING_FIELD[k] ?? k.replace(/[A-Z]/g, c => ` ${c.toLowerCase()}`)))].join(", ");
const money = (cur: unknown, v: unknown) => (cur === "USD" ? `USD ${fmtNum(v)}` : rs(v));
import { storedRate, fetchNrb, recentRates, usdToNpr } from "../lib/fx";
import { serviceView } from "../lib/hotelService";
import { icalAttention } from "../lib/icalSync";
import { renameGuest, changeChannel, invoiceCount } from "../lib/hotelBookingEdit";

const router = Router();
const roleOf = (req: AuthRequest) => (req.user?.role as string | undefined) ?? "";
const userOf = (req: AuthRequest) => req.user?.username ?? "user";
const idOf = (raw: string | string[]) => parseInt(Array.isArray(raw) ? raw[0] : raw, 10);
const clean = (v: unknown, max: number): string | null => { const s = String(v ?? "").trim().slice(0, max); return s || null; };
const today = () => nepalDay(new Date());
const num = (v: unknown) => (v == null ? null : parseFloat(String(v)));

function can(req: AuthRequest, res: Response, roles: string[], msg = "Not allowed"): boolean {
  if (!roles.includes(roleOf(req))) { res.status(403).json({ error: msg }); return false; }
  return true;
}
// Runs a handler; a HotelError or a unique-index refusal (two saves at the same moment) answers with its message
async function run(res: Response, fn: () => Promise<unknown>) {
  try { const out = await fn(); if (!res.headersSent) res.json(out); }
  catch (e: any) {
    if (e instanceof HotelError) { res.status(e.status).json({ error: e.message, ...e.extra }); return; }
    if (uniqueViolation(e)) { res.status(409).json({ error: "Someone else just booked this room or used this reference. Refresh and try again." }); return; }
    throw e;
  }
}

export async function hotelSettingsFull(ex: any = db) {
  const [s] = await ex.select().from(hotelSettingsTable).where(eq(hotelSettingsTable.id, 1));
  return {
    checkInTime: s?.checkInTime ?? "13:00", checkOutTime: s?.checkOutTime ?? "12:00", cleanBeforeCheckIn: s?.cleanBeforeCheckIn ?? true,
    sulimhaName: s?.sulimhaName ?? "Sulimha Durbar", sulimhaAddress: s?.sulimhaAddress ?? "Sulimha-16, Pimbahal, Patan, Nepal", sulimhaPan: s?.sulimhaPan ?? null,
    sulimhaBooksStart: s?.sulimhaBooksStart ?? "2027-01-15", roomChargeWarnDays: s?.roomChargeWarnDays ?? 7,
    sulimhaVatEnabled: !!s?.sulimhaVatEnabled, sulimhaVatStartDate: s?.sulimhaVatStartDate ?? null, sulimhaVatBy: s?.sulimhaVatBy ?? null,
    commissionDueDay: s?.commissionDueDay ?? 15, commissionMonthBasis: s?.commissionMonthBasis ?? "ad",
    arrivalsDueUntil: s?.arrivalsDueUntil ?? "12:00",
    sulimhaGoLiveDate: (s?.sulimhaGoLiveDate ?? null) as string | null, // Build 17: app invoices count from this day; empty = all test
    sulimhaVatRegisteredOn: ((s as any)?.sulimhaVatRegisteredOn ?? null) as string | null, // Build 17 (070): Sulimha's first VAT return starts on it
  };
}

// ── the guest: an existing customer, a phone match (3f rules), or a new hotel guest ──
export async function resolveGuest(tx: any, b: any) {
  if (b?.customerId) {
    const [c] = await tx.select().from(loyaltyCustomersTable).where(eq(loyaltyCustomersTable.id, Number(b.customerId)));
    if (!c) throw new HotelError(400, "That guest was not found.");
    return c;
  }
  const name = clean(b?.guestName, 120);
  if (!name) throw new HotelError(400, "Enter the guest's name.");
  const phone = clean(b?.phone, 30), email = clean(b?.email, 120);
  if (phone && phone.replace(/\D/g, "").length < 7) throw new HotelError(400, "That phone number looks too short. Leave it empty if the guest has none.");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HotelError(400, "That email does not look right. Leave it empty if the guest has none.");
  let [guest] = phone ? await tx.select().from(loyaltyCustomersTable).where(eq(loyaltyCustomersTable.phone, phone)) : [];
  if (guest?.archived) await tx.update(loyaltyCustomersTable).set({ archived: false, archivedBy: null, archivedAt: null }).where(eq(loyaltyCustomersTable.id, guest.id));
  if (!guest) [guest] = await tx.insert(loyaltyCustomersTable).values({ name, phone, email, kind: "hotel_guest" }).returning();
  return guest;
}

export type NewReservation = {
  tableId: number; customerId: number; channelId: number; bookingRef: string | null; platformRoomName: string | null; collectModel: string; commissionPct: string | null;
  arrival: string; departure: string; adults: number; children: number; extraBed: boolean; breakfastIncluded: boolean; currency: string; rate: number | null; includesVat: boolean | null; notes: string | null;
  nationality?: string | null; idType?: string | null; idNo?: string | null; // H2a
};

// Validates a booking's fields (not the guest). The walk-in (POST /stays) builds its own from the check-in form.
async function readBooking(tx: any, b: any, role: string, forToday: string, guestId: number): Promise<NewReservation> {
  const tableId = Number(b?.tableId);
  if (!Number.isInteger(tableId) || tableId <= 0) throw new HotelError(400, "Choose the room.");
  if (!realDay(b?.arrival) || !realDay(b?.departure)) throw new HotelError(400, "Enter the arrival and departure dates.");
  if (b.departure <= b.arrival) throw new HotelError(400, "Departure must be at least one night after arrival.");
  if (b.arrival < forToday) throw new HotelError(400, "Arrival cannot be in the past. For a guest already here, use Check in on the Rooms tab.");
  if (nightsOf(b.arrival, b.departure).length > 120) throw new HotelError(400, "A booking can be at most 120 nights.");
  const adults = Number(b?.adults ?? 1), children = Number(b?.children ?? 0);
  if (!Number.isInteger(adults) || adults < 1 || adults > 20) throw new HotelError(400, "Enter the number of adults (at least 1).");
  if (!Number.isInteger(children) || children < 0 || children > 20) throw new HotelError(400, "Enter the number of children (0 or more).");
  const extraBed = b?.extraBed === true;
  if (extraBed && !(await canDo(role, "hotel_desk", "extra_bed"))) throw new HotelError(403, "Your role cannot allow an extra bed (Hotel: Allow an extra bed). Ask the admin.");
  const channel = b?.channelId ? (await tx.select().from(hotelChannelsTable).where(eq(hotelChannelsTable.id, Number(b.channelId))))[0] : await channelByCode(tx, "direct");
  if (!channel || !channel.active) throw new HotelError(400, "Choose the channel (where the booking came from).");
  const bookingRef = clean(b?.bookingRef, 60);
  // owner, 2026-12-07: the reference is optional for every channel (an OTA or agency booking without one is flagged, not refused)
  const currency = b?.currency === "USD" ? "USD" : "NPR";
  // owner, 2026-12-08: only an OTA or an agency can collect; a direct or walk-in booking is always collected by the hotel
  const platform = ["ota", "agency"].includes(channel.kind);
  if (b?.collectModel === "ota_collects" && !platform) throw new HotelError(400, NOT_PLATFORM);
  const collectModel = ["ota_collects", "hotel_collects"].includes(b?.collectModel) ? b.collectModel : platform ? channel.collectModel : "hotel_collects";
  const pct = b?.commissionPct === undefined || b?.commissionPct === null || b?.commissionPct === "" ? channel.commissionPct : Number(b.commissionPct);
  if (pct != null && !(Number(pct) >= 0 && Number(pct) <= 100)) throw new HotelError(400, "The commission is a % from 0 to 100.");
  const rate = b?.rate === undefined || b?.rate === null || b?.rate === "" ? null : Number(b.rate);
  if (rate != null && !(rate >= 0 && rate <= 10000000)) throw new HotelError(400, "Enter the rate per night (0 or more).");
  return { tableId, customerId: guestId, channelId: channel.id, bookingRef, platformRoomName: clean(b?.platformRoomName, 80), collectModel, commissionPct: pct == null ? null : String(pct),
    arrival: b.arrival, departure: b.departure, adults, children, extraBed, breakfastIncluded: b?.breakfastIncluded !== false, currency, rate, includesVat: typeof b?.includesVat === "boolean" ? b.includesVat : null, notes: clean(b?.notes, 300),
    ...readGuestId(b) };
}

// Saves a reservation and claims its nights in the caller's transaction (also used by the walk-in in routes/stays.ts)
export async function saveReservation(tx: any, r: NewReservation, opts: { user: string; role: string; today: string; status: "confirmed" | "checked_in"; stayId?: number; skipOpenStay?: boolean }) {
  const room = await hotelRoom(tx, r.tableId);
  const info = await roomRow(tx, r.tableId);
  const pax = paxProblem(r.adults, r.children, info.pax, r.extraBed);
  if (pax) throw new HotelError(400, pax);
  const [channel] = await tx.select().from(hotelChannelsTable).where(eq(hotelChannelsTable.id, r.channelId));
  if (r.bookingRef) {
    const [dup] = await tx.select({ id: hotelReservationsTable.id }).from(hotelReservationsTable).where(and(eq(hotelReservationsTable.channelId, r.channelId), eq(hotelReservationsTable.bookingRef, r.bookingRef)));
    if (dup) throw new HotelError(409, `${channel?.name ?? "This channel"}'s reference ${r.bookingRef} is already entered (reservation #${dup.id}).`, { reservationId: dup.id });
  }
  if (!opts.skipOpenStay) {
    const busy = await openStayConflict(tx, r.tableId, r.arrival, r.departure, opts.today);
    if (busy) throw new HotelError(409, `Room ${room.name} still has ${busy.guest} in house${busy.overstay ? " (overstaying)" : ""} until at least ${busy.until}. Check them out first, or choose another room or dates.`);
  }
  // the rate: the table's, or typed. A typed rate that differs from the table on a direct or walk-in booking needs the admin.
  const table = await tableRates(tx, info.roomTypeId, r.currency, r.arrival, r.departure);
  let rates = table, typed = false;
  if (r.rate != null) {
    typed = true;
    const differs = [...table.values()].some(t => t && t.rate !== r.rate);
    if (differs && (channel?.kind === "direct" || channel?.kind === "walk_in") && !(await canDo(opts.role, "hotel_desk", "rate_override"))) throw new HotelError(403, "This rate differs from the rate table. Your role cannot change the rate of a direct or walk-in booking (Hotel: Change a direct or walk-in rate). Ask the admin.");
    rates = new Map([...table.keys()].map(n => [n, { rate: r.rate!, includesVat: r.includesVat ?? table.get(n)?.includesVat ?? true }]));
  }
  const [row] = await tx.insert(hotelReservationsTable).values({
    tableId: r.tableId, customerId: r.customerId, channelId: r.channelId, bookingRef: r.bookingRef, platformRoomName: r.platformRoomName, collectModel: r.collectModel, commissionPct: r.commissionPct,
    arrival: r.arrival, departure: r.departure, adults: r.adults, children: r.children, extraBed: r.extraBed, breakfastIncluded: r.breakfastIncluded, currency: r.currency,
    status: opts.status, stayId: opts.stayId ?? null, notes: r.notes, createdBy: opts.user, nationality: r.nationality ?? null, idType: r.idType ?? null, idNo: r.idNo ?? null,
  }).returning();
  await claimNights(tx, { tableId: r.tableId, from: r.arrival, to: r.departure, today: opts.today, kind: "reservation", reservationId: row.id, rates, currency: r.currency, roomName: room.name });
  const missing = [...rates.values()].filter(x => !x).length;
  await resEvent(tx, row.id, "created", { room: room.name, arrival: r.arrival, departure: r.departure, channel: channel?.name, status: opts.status, adults: r.adults, children: r.children,
    ...(typed ? { typedRate: r.rate, currency: r.currency } : {}), ...(missing ? { nightsWithoutRate: missing } : {}), ...(r.extraBed ? { extraBed: true } : {}) }, opts.user);
  return row;
}

// ── reads ──
async function reservationRows(where: any, limit = 300) {
  return db.select({ r: hotelReservationsTable, room: cafeTablesTable.name, guest: loyaltyCustomersTable.name, phone: loyaltyCustomersTable.phone, channel: hotelChannelsTable.name, channelKind: hotelChannelsTable.kind })
    .from(hotelReservationsTable)
    .leftJoin(cafeTablesTable, eq(cafeTablesTable.id, hotelReservationsTable.tableId))
    .leftJoin(loyaltyCustomersTable, eq(loyaltyCustomersTable.id, hotelReservationsTable.customerId))
    .leftJoin(hotelChannelsTable, eq(hotelChannelsTable.id, hotelReservationsTable.channelId))
    .where(where).orderBy(asc(hotelReservationsTable.arrival), asc(hotelReservationsTable.id)).limit(limit);
}
const flat = (x: any) => ({ ...x.r, room: x.room, guestName: x.guest, guestPhone: x.phone, channelName: x.channel, channelKind: x.channelKind });

// late check-in (owner, 2026-12-08): whether a confirmed booking is still due, until when, and whether a no-show can still be
// reinstated (within 24 hours of marking it)
async function arrivalState(r: any) {
  const due = (await hotelSettingsFull()).arrivalsDueUntil;
  const out: Record<string, unknown> = { late: r.status === "confirmed" && r.arrival < today(), stillDue: stillDue(r.arrival, due), dueUntil: cutoffText(r.arrival, due) };
  if (r.status === "no_show") {
    const [ev] = await db.select({ at: hotelReservationEventsTable.createdAt }).from(hotelReservationEventsTable).where(and(eq(hotelReservationEventsTable.reservationId, r.id), eq(hotelReservationEventsTable.event, "no_show"))).orderBy(desc(hotelReservationEventsTable.id)).limit(1);
    out.canReinstate = !!ev?.at && Date.now() - new Date(ev.at as any).getTime() <= 24 * 3600 * 1000;
  }
  return out;
}

export async function reservationView(id: number) {
  if (!Number.isInteger(id)) throw new HotelError(404, "Reservation not found.");
  const [x] = await reservationRows(eq(hotelReservationsTable.id, id), 1);
  if (!x) throw new HotelError(404, "Reservation not found.");
  const nights = await db.select().from(hotelRoomNightsTable).where(eq(hotelRoomNightsTable.reservationId, id)).orderBy(asc(hotelRoomNightsTable.night));
  const events = (await db.select().from(hotelReservationEventsTable).where(eq(hotelReservationEventsTable.reservationId, id)).orderBy(asc(hotelReservationEventsTable.id)))
    .map(e => ({ id: e.id, event: e.event, detail: e.detail, user: e.userName, at: e.createdAt }));
  const priced = nights.filter(n => n.rate != null);
  const total = Math.round(priced.reduce((t, n) => t + parseFloat(String(n.rate)), 0) * 100) / 100;
  let estimate: any = null;
  if (x.r.currency === "USD" && priced.length) {
    const fx = await storedRate(today());
    estimate = fx ? { npr: usdToNpr(total, fx.sell), sell: fx.sell, rateDay: fx.carriedFrom ?? fx.day, carriedFrom: fx.carriedFrom, note: "estimate until invoiced" } : { npr: null, note: "no USD rate stored yet" };
  }
  return { ...flat(x), invoiceCount: await invoiceCount(db, id), nights: nights.map(n => ({ night: n.night, rate: num(n.rate), currency: n.currency, includesVat: n.includesVat })), nightsWithoutRate: nights.length - priced.length, total, estimate, events,
    ...(await arrivalState(x.r)) };
}

router.get("/hotel/setup", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const [types, rooms, seasons, rates, channels, map] = await Promise.all([
    db.select().from(hotelRoomTypesTable).orderBy(asc(hotelRoomTypesTable.sortOrder), asc(hotelRoomTypesTable.id)),
    db.select({ id: cafeTablesTable.id, name: cafeTablesTable.name, roomTypeId: hotelRoomsTable.roomTypeId, status: hotelRoomsTable.status })
      .from(cafeTablesTable).leftJoin(hotelRoomsTable, eq(hotelRoomsTable.tableId, cafeTablesTable.id)).where(and(eq(cafeTablesTable.isRoom, true), eq(cafeTablesTable.isActive, true))).orderBy(sql`trim(${cafeTablesTable.name})`),
    db.select().from(hotelSeasonsTable).orderBy(asc(hotelSeasonsTable.fromDate)),
    db.select().from(hotelRatesTable).orderBy(asc(hotelRatesTable.roomTypeId)),
    db.select().from(hotelChannelsTable).orderBy(asc(hotelChannelsTable.id)),
    db.select().from(hotelChannelRoomMapTable).orderBy(asc(hotelChannelRoomMapTable.channelId)),
  ]);
  res.json({ types, rooms: rooms.map(r => ({ ...r, status: r.status ?? "ready" })), seasons, rates, channels, map, settings: await hotelSettingsFull(), today: today() });
});

// Today: arrivals, overdue arrivals, departures, overstays, in house, rooms to clean, breakfasts expected
router.get("/hotel/today", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const d = today();
  const [arrivals0, past, inHouse] = await Promise.all([
    reservationRows(and(eq(hotelReservationsTable.status, "confirmed"), eq(hotelReservationsTable.arrival, d))),
    reservationRows(and(eq(hotelReservationsTable.status, "confirmed"), lt(hotelReservationsTable.arrival, d))),
    reservationRows(eq(hotelReservationsTable.status, "checked_in")),
  ]);
  // late check-in (owner, 2026-12-08): a booking stays "arriving" until the cut-off after its arrival, then "did not arrive"
  const due = (await hotelSettingsFull()).arrivalsDueUntil;
  const arrivals = [...past.filter(x => stillDue(x.r.arrival, due)), ...arrivals0];
  const overdue = past.filter(x => !stillDue(x.r.arrival, due));
  const rooms = await db.select({ id: cafeTablesTable.id, name: cafeTablesTable.name, status: hotelRoomsTable.status }).from(hotelRoomsTable)
    .innerJoin(cafeTablesTable, eq(cafeTablesTable.id, hotelRoomsTable.tableId)).where(inArray(hotelRoomsTable.status, ["dirty", "cleaning", "cleaned", "out_of_order"])).orderBy(sql`trim(${cafeTablesTable.name})`);
  // breakfast (spec 8): guests who sleep tonight with breakfast eat tomorrow morning; last night's eat this morning
  const count = async (night: string) => Number(((await db.execute(sql`
    SELECT coalesce(sum(r.adults + r.children), 0)::int AS n FROM hotel_room_nights n JOIN hotel_reservations r ON r.id = n.reservation_id
    WHERE n.night = ${night} AND r.breakfast_included AND r.status IN ('confirmed', 'checked_in', 'checked_out')`)) as any).rows[0]?.n ?? 0);
  const ih = inHouse.map(flat);
  // Hotel UX (owner, 2026-12-13): "Bills to issue" on Today = in house, leaving today or overdue, with nights or extras not
  // billed yet (read only; the Bills panel issues them)
  const billsToIssue: number[] = [];
  for (const r of ih.filter(r => r.departure <= d)) if ((await folioOf(db, r.id, { today: d })).pendingCount > 0) billsToIssue.push(r.id);
  res.json({ billsToIssue,
    today: d, arrivalsDueUntil: due,
    arrivals: arrivals.map(x => ({ ...flat(x), late: x.r.arrival < d, dueUntil: cutoffText(x.r.arrival, due) })), overdueArrivals: overdue.map(x => ({ ...flat(x), late: true, dueUntil: cutoffText(x.r.arrival, due) })),
    departures: ih.filter(r => r.departure === d), overstays: ih.filter(r => r.departure < d), inHouse: ih,
    roomsToClean: rooms.filter(r => r.status !== "out_of_order"), outOfOrder: rooms.filter(r => r.status === "out_of_order"),
    breakfast: { thisMorning: await count(addDays(d, -1)), tomorrow: await count(d) },
    service: await serviceView(db), // migration 039: open room-service and amenity requests, room notes
    payStates: await paymentStates(db, d, ih.map(r => r.id)), // fix-speed-2: the in-house badges in the same answer (GET /hotel/payment-states stays for older builds and other lists)
    sync: await icalAttention(db, d), // H4: double bookings, failing feeds, bookings to complete, holds to check, platform alerts
  });
});

router.get("/hotel/calendar", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const d = today();
  const from = realDay(req.query.from) ? String(req.query.from) : d;
  const days = Math.min(62, Math.max(1, parseInt(String(req.query.days ?? "14"), 10) || 14));
  const to = addDays(from, days);
  const rooms = await db.select({ id: cafeTablesTable.id, name: cafeTablesTable.name, status: hotelRoomsTable.status, typeName: hotelRoomTypesTable.name, pax: hotelRoomTypesTable.pax })
    .from(cafeTablesTable).leftJoin(hotelRoomsTable, eq(hotelRoomsTable.tableId, cafeTablesTable.id)).leftJoin(hotelRoomTypesTable, eq(hotelRoomTypesTable.id, hotelRoomsTable.roomTypeId))
    .where(and(eq(cafeTablesTable.isRoom, true), eq(cafeTablesTable.isActive, true))).orderBy(sql`trim(${cafeTablesTable.name})`);
  const nights = await db.select({ tableId: hotelRoomNightsTable.tableId, night: hotelRoomNightsTable.night, reservationId: hotelRoomNightsTable.reservationId, blockId: hotelRoomNightsTable.blockId })
    .from(hotelRoomNightsTable).where(and(gte(hotelRoomNightsTable.night, from), lt(hotelRoomNightsTable.night, to)));
  const resIds = [...new Set(nights.map(n => n.reservationId).filter((x): x is number => x != null))];
  const reservations = resIds.length ? (await reservationRows(inArray(hotelReservationsTable.id, resIds), 2000)).map(flat) : [];
  const blockIds = [...new Set(nights.map(n => n.blockId).filter((x): x is number => x != null))];
  const blocks = blockIds.length ? await db.select().from(hotelRoomBlocksTable).where(inArray(hotelRoomBlocksTable.id, blockIds)) : [];
  // an overstay: an open stay past its expected check-out keeps the room blocked tonight (spec 4.2)
  const open = await db.select({ stayId: roomStaysTable.id, tableId: roomStaysTable.tableId, checkOut: roomStaysTable.checkOut, guest: loyaltyCustomersTable.name, reservationId: roomStaysTable.reservationId })
    .from(roomStaysTable).leftJoin(loyaltyCustomersTable, eq(loyaltyCustomersTable.id, roomStaysTable.customerId)).where(eq(roomStaysTable.status, "open"));
  const overstays = open.filter(s => s.checkOut <= d && d >= from && d < to).map(s => ({ ...s, since: s.checkOut }));
  res.json({ from, days, today: d, rooms: rooms.map(r => ({ ...r, status: r.status ?? "ready" })), nights, reservations, blocks, overstays });
});

// Which rooms are free for every night in [from, to)
router.get("/hotel/availability", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const from = String(req.query.from ?? ""), to = String(req.query.to ?? "");
  if (!realDay(from) || !realDay(to) || to <= from) { res.status(400).json({ error: "Enter the arrival and departure dates." }); return; }
  const d = today();
  const rooms = await db.select({ id: cafeTablesTable.id, name: cafeTablesTable.name, status: hotelRoomsTable.status, roomTypeId: hotelRoomsTable.roomTypeId, typeName: hotelRoomTypesTable.name, pax: hotelRoomTypesTable.pax })
    .from(cafeTablesTable).leftJoin(hotelRoomsTable, eq(hotelRoomsTable.tableId, cafeTablesTable.id)).leftJoin(hotelRoomTypesTable, eq(hotelRoomTypesTable.id, hotelRoomsTable.roomTypeId))
    .where(and(eq(cafeTablesTable.isRoom, true), eq(cafeTablesTable.isActive, true))).orderBy(sql`trim(${cafeTablesTable.name})`);
  const taken = await db.select({ tableId: hotelRoomNightsTable.tableId, night: hotelRoomNightsTable.night }).from(hotelRoomNightsTable)
    .where(and(gte(hotelRoomNightsTable.night, from), lt(hotelRoomNightsTable.night, to)));
  const except = Number(req.query.except) || null; // a reservation being moved does not block itself
  const mineNights = except ? new Set((await db.select({ tableId: hotelRoomNightsTable.tableId, night: hotelRoomNightsTable.night }).from(hotelRoomNightsTable).where(eq(hotelRoomNightsTable.reservationId, except))).map(n => `${n.tableId}:${n.night}`)) : new Set<string>();
  const out = [];
  for (const r of rooms) {
    const busy = taken.filter(t => t.tableId === r.id && !mineNights.has(`${t.tableId}:${t.night}`)).map(t => t.night).sort();
    const stay = await openStayConflict(db, r.id, from, to, d);
    const mineStay = stay && except ? (await db.select({ id: hotelReservationsTable.id }).from(hotelReservationsTable).where(and(eq(hotelReservationsTable.id, except), eq(hotelReservationsTable.stayId, stay.stayId))))[0] : null;
    out.push({ ...r, status: r.status ?? "ready", free: !busy.length && (!stay || !!mineStay), takenNights: busy, inHouse: stay && !mineStay ? stay : null });
  }
  res.json({ from, to, rooms: out });
});

router.get("/hotel/reservations", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const d = today();
  const view = String(req.query.view ?? "upcoming");
  const conds: any[] = [];
  if (view === "upcoming") conds.push(eq(hotelReservationsTable.status, "confirmed"));
  else if (view === "in_house") conds.push(eq(hotelReservationsTable.status, "checked_in"));
  else if (view === "past") conds.push(eq(hotelReservationsTable.status, "checked_out"));
  else if (view === "cancelled") conds.push(inArray(hotelReservationsTable.status, ["cancelled", "no_show"]));
  const q = String(req.query.q ?? "").trim().slice(0, 60);
  if (q) { const like = `%${q.replace(/[%_\\]/g, m => `\\${m}`)}%`; conds.push(or(ilike(loyaltyCustomersTable.name, like), ilike(loyaltyCustomersTable.phone, like), ilike(hotelReservationsTable.bookingRef, like), ilike(cafeTablesTable.name, like))); }
  const rows = (await reservationRows(conds.length ? and(...conds) : undefined, 500)).map(flat);
  res.json({ today: d, reservations: view === "past" || view === "cancelled" ? rows.reverse() : rows });
});

router.get("/hotel/reservations/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, () => reservationView(idOf(req.params.id)));
});

router.post("/hotel/reservations", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const id = await txAs(async (tx) => {
      const guest = await resolveGuest(tx, req.body);
      const r = await readBooking(tx, req.body, roleOf(req), today(), guest.id);
      return (await saveReservation(tx, r, { user: userOf(req), role: roleOf(req), today: today(), status: "confirmed" })).id;
    });
    logActivity(req, { what: `Booked ${await bookingName(id)}`, refType: "booking", refId: id });
    res.status(201);
    return reservationView(id);
  });
});

export async function lockReservation(tx: any, id: number) {
  if (!Number.isInteger(id)) throw new HotelError(404, "Reservation not found.");
  const rows = await tx.select().from(hotelReservationsTable).where(eq(hotelReservationsTable.id, id)).for("update");
  if (!rows[0]) throw new HotelError(404, "Reservation not found.");
  return rows[0] as typeof hotelReservationsTable.$inferSelect;
}

// Guests, breakfast, notes, reference, commission, collect model (a checked-in guest's stay follows)
router.patch("/hotel/reservations/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = idOf(req.params.id), b = req.body ?? {}, user = userOf(req);
  const audits: { action: string; detail: string }[] = [];
  await run(res, async () => {
    await txAs(async (tx) => {
      let r = await lockReservation(tx, id);
      // the guest's name and the channel (owner, 2026-12-14; lib/hotelBookingEdit.ts): their own rules, audited after commit
      const editable = ["confirmed", "checked_in"].includes(r.status);
      if (b.guestName !== undefined && editable) { const a = await renameGuest(tx, r, b.guestName, roleOf(req), clean(b.reason, 300), user); if (a) audits.push(a); }
      let channelChanged = false;
      if (b.channelId !== undefined && editable) {
        const a = await changeChannel(tx, r, b.channelId, roleOf(req), user, today(), b.bookingRef !== undefined ? clean(b.bookingRef, 60) : r.bookingRef);
        if (a) { audits.push(a); channelChanged = true; r = await lockReservation(tx, id); }
      }
      // who collects has its own rules (owner, 2026-12-08); after check-out it is the only thing that can change. A new channel
      // brings its own who-collects and commission %, so the form's old values are ignored in the same save.
      if (b.collectModel !== undefined && !channelChanged) await changeCollectModel(tx, id, b.collectModel, mayReq(req, "hotel_desk", "collect_after_checkout"), clean(b.reason, 300), user, today());
      if (r.status === "checked_out" && b.collectModel !== undefined && Object.keys(b).every(k => k === "collectModel" || k === "reason")) return;
      if (!["confirmed", "checked_in"].includes(r.status)) throw new HotelError(400, "Only a confirmed or checked-in reservation can be changed.");
      const set: Record<string, unknown> = {};
      if (b.adults !== undefined) { const n = Number(b.adults); if (!Number.isInteger(n) || n < 1 || n > 20) throw new HotelError(400, "Enter the number of adults (at least 1)."); set.adults = n; }
      if (b.children !== undefined) { const n = Number(b.children); if (!Number.isInteger(n) || n < 0 || n > 20) throw new HotelError(400, "Enter the number of children (0 or more)."); set.children = n; }
      if (b.extraBed !== undefined) { if ((b.extraBed === true) !== r.extraBed && !mayReq(req, "hotel_desk", "extra_bed")) throw new HotelError(403, "Your role cannot allow an extra bed (Hotel: Allow an extra bed). Ask the admin."); set.extraBed = b.extraBed === true; }
      if (b.breakfastIncluded !== undefined) set.breakfastIncluded = b.breakfastIncluded !== false;
      if (b.notes !== undefined) set.notes = clean(b.notes, 300);
      if (b.bookingRef !== undefined) set.bookingRef = clean(b.bookingRef, 60);
      if (b.platformRoomName !== undefined) set.platformRoomName = clean(b.platformRoomName, 80);
      if (b.commissionPct !== undefined && !channelChanged) { const p = b.commissionPct === null || b.commissionPct === "" ? null : Number(b.commissionPct); if (p != null && !(p >= 0 && p <= 100)) throw new HotelError(400, "The commission is a % from 0 to 100."); set.commissionPct = p == null ? null : String(p); }
      Object.assign(set, readGuestId(b)); // H2a: nationality and ID (optional on the folio; checked at check-in)
      const next = { ...r, ...set } as any;
      const pax = paxProblem(next.adults, next.children, (await roomRow(tx, r.tableId)).pax, next.extraBed);
      if (pax) throw new HotelError(400, pax);
      const [ch] = await tx.select().from(hotelChannelsTable).where(eq(hotelChannelsTable.id, r.channelId));
      if (next.bookingRef && next.bookingRef !== r.bookingRef) {
        const [dup] = await tx.select({ id: hotelReservationsTable.id }).from(hotelReservationsTable).where(and(eq(hotelReservationsTable.channelId, r.channelId), eq(hotelReservationsTable.bookingRef, next.bookingRef), ne(hotelReservationsTable.id, id)));
        if (dup) throw new HotelError(409, `${ch?.name ?? "This channel"}'s reference ${next.bookingRef} is already entered (reservation #${dup.id}).`);
      }
      const changed = Object.entries(set).filter(([k, v]) => String((r as any)[k] ?? "") !== String(v ?? ""));
      if (!changed.length) return;
      await tx.update(hotelReservationsTable).set({ ...Object.fromEntries(changed), updatedBy: user, updatedAt: new Date() }).where(eq(hotelReservationsTable.id, id));
      for (const [field, value] of changed) await resEvent(tx, id, "edited", { field, old: (r as any)[field], new: value }, user);
      // a checked-in guest's stay keeps the same guests and breakfast
      if (r.status === "checked_in" && r.stayId) {
        const staySet = Object.fromEntries(changed.filter(([k]) => ["adults", "children", "breakfastIncluded"].includes(k)));
        if (Object.keys(staySet).length) {
          await tx.update(roomStaysTable).set(staySet).where(eq(roomStaysTable.id, r.stayId));
          for (const [field, value] of Object.entries(staySet)) await stayEvent(tx, r.stayId, "edited", { field, old: (r as any)[field], new: value, from: "reservation" }, user);
        }
      }
    });
    for (const a of audits) await audit({ username: user, action: a.action, ref: `reservation:${id}`, detail: a.detail, ip: req.ip });
    logActivity(req, { what: `Changed the booking of ${await bookingName(id)}: ${fieldsOf(b) || "nothing"}${b.reason ? ` (${clean(b.reason, 300)})` : ""}`, refType: "booking", refId: id });
    return reservationView(id);
  });
});

// New dates: a confirmed booking moves all its nights; a checked-in guest changes only the departure (extend or shorten)
router.post("/hotel/reservations/:id/dates", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = idOf(req.params.id), b = req.body ?? {}, user = userOf(req), d = today();
  await run(res, async () => {
    const before = await bookingName(id);
    await txAs(async (tx) => {
      const r = await lockReservation(tx, id);
      const room = await hotelRoom(tx, r.tableId);
      const arrival = b.arrival === undefined ? r.arrival : b.arrival, departure = b.departure === undefined ? r.departure : b.departure;
      if (!realDay(arrival) || !realDay(departure)) throw new HotelError(400, "Enter the arrival and departure dates.");
      if (departure <= arrival) throw new HotelError(400, "Departure must be at least one night after arrival.");
      if (r.status === "checked_in") {
        if (arrival !== r.arrival) throw new HotelError(400, "The guest is already in: only the departure can change.");
        if (departure < d) throw new HotelError(400, "The new departure cannot be in the past.");
        if (!(await setDeparture(tx, { ...r, roomTypeId: null }, departure, d, room.name))) return;
        if (r.stayId) {
          const [s] = await tx.select({ checkOut: roomStaysTable.checkOut }).from(roomStaysTable).where(eq(roomStaysTable.id, r.stayId));
          await tx.update(roomStaysTable).set({ checkOut: departure }).where(eq(roomStaysTable.id, r.stayId));
          await stayEvent(tx, r.stayId, "edited", { field: "checkOut", old: s?.checkOut, new: departure, from: "reservation" }, user);
        }
        await resEvent(tx, id, "dates_changed", { oldDeparture: r.departure, departure }, user);
        return;
      }
      if (r.status !== "confirmed") throw new HotelError(400, "Only a confirmed or checked-in reservation can change dates.");
      if (arrival < d) throw new HotelError(400, "Arrival cannot be in the past.");
      if (arrival === r.arrival && departure === r.departure) return;
      const busy = await openStayConflict(tx, r.tableId, arrival, departure, d);
      if (busy) throw new HotelError(409, `Room ${room.name} still has ${busy.guest} in house until at least ${busy.until}.`);
      // keep a typed rate: every new night gets the rate the booking had (the first priced night), otherwise the table's
      const old = await tx.select().from(hotelRoomNightsTable).where(eq(hotelRoomNightsTable.reservationId, id)).orderBy(asc(hotelRoomNightsTable.night));
      const kept = old.find((n: any) => n.rate != null);
      const rates = kept ? new Map(nightsOf(arrival, departure).map(n => [n, { rate: parseFloat(String(kept.rate)), includesVat: kept.includesVat ?? true }])) : await tableRates(tx, (await roomRow(tx, r.tableId)).roomTypeId, r.currency, arrival, departure);
      const lost = (await invoicedNightsFrom(tx, id)).filter(n => n < arrival || n >= departure);
      if (lost.length) throw invoicedNightsError(lost, "The new dates leave out invoiced nights");
      await releaseNights(tx, id, undefined, { keepInvoiced: true });
      await claimNights(tx, { tableId: r.tableId, from: arrival, to: departure, today: d, kind: "reservation", reservationId: id, rates, currency: r.currency, roomName: room.name });
      await tx.update(hotelReservationsTable).set({ arrival, departure, updatedBy: user, updatedAt: new Date() }).where(eq(hotelReservationsTable.id, id));
      await resEvent(tx, id, "dates_changed", { oldArrival: r.arrival, oldDeparture: r.departure, arrival, departure }, user);
    });
    const [now] = await db.select({ a: hotelReservationsTable.arrival, d: hotelReservationsTable.departure }).from(hotelReservationsTable).where(eq(hotelReservationsTable.id, id));
    logActivity(req, { what: `Changed the dates of ${before}: now ${bsDay(now?.a)} to ${bsDay(now?.d)}`, refType: "booking", refId: id });
    return reservationView(id);
  });
});

// H2a: the rate of every night not invoiced yet (from a night on). The H1 rule stands: on a direct or walk-in booking, a rate
// that differs from the rate table needs the admin. Every change is in the reservation's history.
router.post("/hotel/reservations/:id/rate", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = idOf(req.params.id), b = req.body ?? {}, user = userOf(req);
  await run(res, async () => {
    await txAs(async (tx) => {
      const r = await lockReservation(tx, id);
      if (!["confirmed", "checked_in", "checked_out"].includes(r.status)) throw new HotelError(400, "Only a confirmed, in-house or checked-out booking has nights to price.");
      const rate = Number(b.rate);
      if (!(rate > 0 && rate <= 10000000)) throw new HotelError(400, "Enter the rate per night (more than 0).");
      const from = b.fromNight === undefined || b.fromNight === null || b.fromNight === "" ? null : b.fromNight;
      if (from != null && !realDay(from)) throw new HotelError(400, "Enter the first night to change, or leave it empty for every night.");
      const invoiced = new Set(await invoicedNightsFrom(tx, id));
      const nights = (await tx.select().from(hotelRoomNightsTable).where(eq(hotelRoomNightsTable.reservationId, id)).orderBy(asc(hotelRoomNightsTable.night)))
        .filter((n: any) => !invoiced.has(n.night) && (!from || n.night >= from));
      if (!nights.length) throw new HotelError(400, "Every night is invoiced already: nothing to price.");
      const [ch] = await tx.select().from(hotelChannelsTable).where(eq(hotelChannelsTable.id, r.channelId));
      if ((ch?.kind === "direct" || ch?.kind === "walk_in") && !mayReq(req, "hotel_desk", "rate_override")) {
        const table = await tableRates(tx, (await roomRow(tx, r.tableId)).roomTypeId, r.currency, nights[0].night, addDays(nights[nights.length - 1].night, 1));
        if ([...table.values()].some(t => t && t.rate !== rate)) throw new HotelError(403, "This rate differs from the rate table. Your role cannot change the rate of a direct or walk-in booking (Hotel: Change a direct or walk-in rate). Ask the admin.");
      }
      const includesVat = typeof b.includesVat === "boolean" ? b.includesVat : null;
      for (const n of nights) await tx.update(hotelRoomNightsTable).set({ rate: String(rate), currency: r.currency, includesVat: includesVat ?? n.includesVat ?? true }).where(eq(hotelRoomNightsTable.id, n.id));
      await resEvent(tx, id, "rate_set", { rate, currency: r.currency, nights: nights.length, from: nights[0].night, ...(includesVat != null ? { includesVat } : {}) }, user);
      logActivity(req, { what: `Set the rate of ${await bookingName(id, tx)} to ${money(r.currency, rate)} a night for ${nights.length} night${nights.length === 1 ? "" : "s"} from ${bsDay(nights[0].night)}`, refType: "booking", refId: id });
    });
    return reservationView(id);
  });
});

// Move to another room. A checked-in guest moves from tonight: the stay follows, the old room is Dirty, the new one must be Ready.
router.post("/hotel/reservations/:id/move", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = idOf(req.params.id), b = req.body ?? {}, user = userOf(req), d = today();
  const tableId = Number(b.tableId), override = clean(b.overrideReason, 300);
  await run(res, async () => {
    const before = await bookingName(id);
    await txAs(async (tx) => {
      const r = await lockReservation(tx, id);
      if (!["confirmed", "checked_in"].includes(r.status)) throw new HotelError(400, "Only a confirmed or checked-in reservation can move.");
      if (tableId === r.tableId) throw new HotelError(400, "That is already the reservation's room.");
      const oldRoom = await hotelRoom(tx, r.tableId), room = await hotelRoom(tx, tableId);
      const info = await roomRow(tx, tableId);
      const pax = paxProblem(r.adults, r.children, info.pax, r.extraBed);
      if (pax) throw new HotelError(400, `Room ${room.name}: ${pax}`);
      const from = r.status === "checked_in" ? (d > r.arrival ? d : r.arrival) : r.arrival;
      const busy = await openStayConflict(tx, tableId, from, r.departure, d);
      if (busy) throw new HotelError(409, `Room ${room.name} still has ${busy.guest} in house until at least ${busy.until}.`);
      if (r.status === "checked_in") await readyOrOverride(tx, tableId, room.name, roleOf(req), override, info.status);
      const moving = await tx.select().from(hotelRoomNightsTable).where(and(eq(hotelRoomNightsTable.reservationId, id), gte(hotelRoomNightsTable.night, from)));
      const rates = new Map(nightsOf(from, r.departure).map(n => { const m = moving.find((x: any) => x.night === n); return [n, m?.rate != null ? { rate: parseFloat(String(m.rate)), includesVat: m.includesVat ?? true } : null]; }));
      await releaseNights(tx, id, from, { keepInvoiced: true });
      await claimNights(tx, { tableId, from, to: r.departure, today: d, kind: "reservation", reservationId: id, rates, currency: r.currency, roomName: room.name });
      await tx.update(hotelReservationsTable).set({ tableId, updatedBy: user, updatedAt: new Date() }).where(eq(hotelReservationsTable.id, id));
      await resEvent(tx, id, "moved", { from: oldRoom.name, to: room.name, fromNight: from, ...(override ? { override } : {}) }, user);
      if (r.status === "checked_in" && r.stayId) {
        await tx.update(roomStaysTable).set({ tableId }).where(eq(roomStaysTable.id, r.stayId));
        await stayEvent(tx, r.stayId, "edited", { field: "room", old: oldRoom.name, new: room.name, from: "reservation" }, user);
        await setRoomStatus(tx, r.tableId, "dirty", user, `guest moved to ${room.name}`);
        await setRoomStatus(tx, tableId, "occupied", user, `guest moved in from ${oldRoom.name}${override ? ` (override: ${override})` : ""}`, true);
      }
    });
    logActivity(req, { what: `Moved ${before} to ${await roomName(tableId)}${override ? ` (room not ready: ${override})` : ""}`, refType: "booking", refId: id });
    return reservationView(id);
  });
});

// Clean before check-in (spec 4.1): a room that is not Ready needs the admin or a supervisor, with a reason
async function readyOrOverride(tx: any, tableId: number, roomName: string | null, role: string, override: string | null, status?: RoomStatus) {
  const st = status ?? (await roomRow(tx, tableId)).status;
  if (st === "ready") return;
  if (st === "out_of_order") throw new HotelError(400, `Room ${roomName} is out of order. The admin must bring it back into use first.`);
  if (!(await hotelSettingsFull(tx)).cleanBeforeCheckIn) return;
  if (!(await canDo(role, "hotel_desk", "override"))) throw new HotelError(400, `Room ${roomName} is ${STATUS_LABEL[st]}, not Ready. Clean it first (Housekeeping), or ask a supervisor or the admin to override.`, { needsOverride: true, roomStatus: st });
  if (!override) throw new HotelError(400, `Room ${roomName} is ${STATUS_LABEL[st]}, not Ready. Give a reason to check in anyway.`, { needsOverride: true, roomStatus: st });
}
export { readyOrOverride };

// Check-in opens the existing room stay with the reservation's guest (spec 4.1)
router.post("/hotel/reservations/:id/check-in", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = idOf(req.params.id), user = userOf(req), d = today(), override = clean(req.body?.overrideReason, 300);
  await run(res, async () => {
    const stayId = await txAs(async (tx) => {
      const r = await lockReservation(tx, id);
      if (r.status !== "confirmed") throw new HotelError(400, "Only a confirmed reservation can be checked in.");
      if (r.arrival > d) throw new HotelError(400, `This booking arrives on ${r.arrival}. To check in early, change the dates first.`);
      // late check-in (owner, 2026-12-08): a booking whose departure is today can still check in before its arrival's cut-off
      // (e.g. a one-night booking for yesterday, the guest arriving at 01:30)
      const dueUntil = (await hotelSettingsFull(tx)).arrivalsDueUntil;
      if (r.departure < d || (r.departure === d && !stillDue(r.arrival, dueUntil))) throw new HotelError(400, "This booking's departure has passed. Change the dates first.");
      // H4 (owner, 2026-12-03): a booking imported from a platform's calendar is completed first (the guest's name)
      if (r.toComplete) throw new HotelError(400, "Complete this booking first: it came from the platform's calendar without the guest's details.", { needsComplete: true });
      // owner, 2026-12-07: the main guest's ID is required at check-in for every guest (lib/hotelFolio.ts idProblem)
      const gid = readGuestId(req.body ?? {});
      const who = { nationality: gid.nationality !== undefined ? gid.nationality : r.nationality, idType: gid.idType !== undefined ? gid.idType : r.idType, idNo: gid.idNo !== undefined ? gid.idNo : r.idNo };
      const idErr = idProblem(who);
      if (idErr) throw new HotelError(400, idErr, { needsId: true });
      if (Object.keys(gid).length) await tx.update(hotelReservationsTable).set(gid).where(eq(hotelReservationsTable.id, id));
      const room = await hotelRoom(tx, r.tableId);
      const [busy] = await tx.select({ id: roomStaysTable.id }).from(roomStaysTable).where(and(eq(roomStaysTable.tableId, r.tableId), eq(roomStaysTable.status, "open")));
      if (busy) throw new HotelError(409, `Room ${room.name} still has an open stay. Check that guest out first, or move this booking.`);
      await readyOrOverride(tx, r.tableId, room.name, roleOf(req), override);
      const [guest] = await tx.select().from(loyaltyCustomersTable).where(eq(loyaltyCustomersTable.id, r.customerId));
      // Stays-fix: the same guest already on another open room is asked about once
      if (guest?.phone && req.body?.confirmShared !== true) {
        const [other] = await tx.select({ room: cafeTablesTable.name }).from(roomStaysTable).leftJoin(cafeTablesTable, eq(cafeTablesTable.id, roomStaysTable.tableId))
          .where(and(eq(roomStaysTable.customerId, guest.id), eq(roomStaysTable.status, "open"))).limit(1);
        if (other) throw new HotelError(409, `This guest's phone is already on Room ${other.room ?? "?"} (open). Same guest in two rooms? Check in anyway?`, { needsConfirm: "confirmShared" });
      }
      const [stay] = await tx.insert(roomStaysTable).values({ tableId: r.tableId, customerId: r.customerId, adults: r.adults, children: r.children, breakfastIncluded: r.breakfastIncluded,
        checkIn: d, checkOut: r.departure, notes: r.notes, reservationId: id, createdBy: user }).returning();
      await stayEvent(tx, stay.id, "opened", { room: room.name, guest: guest?.name, customerId: r.customerId, kind: guest?.kind, checkIn: d, checkOut: r.departure, adults: r.adults, children: r.children, breakfastIncluded: r.breakfastIncluded, reservationId: id, ...(override ? { override } : {}) }, user);
      await tx.update(hotelReservationsTable).set({ status: "checked_in", stayId: stay.id, updatedBy: user, updatedAt: new Date() }).where(eq(hotelReservationsTable.id, id));
      await resEvent(tx, id, "checked_in", { stayId: stay.id, room: room.name, ...(override ? { override } : {}) }, user);
      await setRoomStatus(tx, r.tableId, "occupied", user, `check-in, reservation #${id}${override ? ` (override: ${override})` : ""}`, true);
      return stay.id;
    });
    logActivity(req, { what: `Checked in ${await bookingName(id)}${override ? ` (room not ready: ${override})` : ""}`, refType: "booking", refId: id });
    return { ...(await reservationView(id)), stayId };
  });
});

router.post("/hotel/reservations/:id/cancel", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = idOf(req.params.id), user = userOf(req), reason = clean(req.body?.reason, 300);
  await run(res, async () => {
    if (!reason) throw new HotelError(400, "Give a reason for the cancellation.");
    await txAs(tx => cancelReservation(tx, id, reason, user));
    logActivity(req, { what: `Cancelled the booking of ${await bookingName(id)}: ${reason}`, refType: "booking", refId: id });
    return reservationView(id);
  });
});

export async function cancelReservation(tx: any, id: number, reason: string, user: string) {
  const r = await lockReservation(tx, id);
  if (r.status !== "confirmed") throw new HotelError(400, r.status === "checked_in" ? "The guest is in: check them out, or cancel the stay on the Rooms tab if it was opened by mistake." : "Only a confirmed reservation can be cancelled.");
  await releaseNights(tx, id);
  await tx.update(hotelReservationsTable).set({ status: "cancelled", cancelReason: reason, platformAlert: null, updatedBy: user, updatedAt: new Date() }).where(eq(hotelReservationsTable.id, id));
  await resEvent(tx, id, "cancelled", { reason }, user);
}

router.post("/hotel/reservations/:id/no-show", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = idOf(req.params.id), user = userOf(req), d = today();
  await run(res, async () => {
    await txAs(async (tx) => {
      const r = await lockReservation(tx, id);
      if (r.status !== "confirmed") throw new HotelError(400, "Only a confirmed reservation can be a no-show.");
      const dueUntil = (await hotelSettingsFull(tx)).arrivalsDueUntil;
      if (stillDue(r.arrival, dueUntil)) throw new HotelError(400, `The guest may still arrive: a no-show can be marked after ${cutoffText(r.arrival, dueUntil)} (Hotel > Settings: arrivals stay due until ${dueUntil} the next day).`);
      const released = (await tx.select().from(hotelRoomNightsTable).where(eq(hotelRoomNightsTable.reservationId, id)).orderBy(hotelRoomNightsTable.night))
        .map((n: any) => ({ night: n.night, rate: n.rate, currency: n.currency, includesVat: n.includesVat }));
      await releaseNights(tx, id);
      await tx.update(hotelReservationsTable).set({ status: "no_show", cancelReason: clean(req.body?.reason, 300), updatedBy: user, updatedAt: new Date() }).where(eq(hotelReservationsTable.id, id));
      await resEvent(tx, id, "no_show", { reason: clean(req.body?.reason, 300), nights: released }, user);
    });
    logActivity(req, { what: `Marked ${await bookingName(id)} as a no-show${clean(req.body?.reason, 300) ? `: ${clean(req.body?.reason, 300)}` : ""}`, refType: "booking", refId: id });
    return reservationView(id);
  });
});

// ── housekeeping ──
// Reinstate a no-show (owner, 2026-12-08): within 24 hours of marking it, only if every night it released is still free.
// The nights and their rates come back exactly as the no-show kept them; the booking is confirmed again (and can be checked
// in late, with the same ID and cleanliness rules). Refused once a deposit was kept or refunded after the no-show.
router.post("/hotel/reservations/:id/reinstate", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = idOf(req.params.id), user = userOf(req);
  await run(res, async () => {
    await txAs(async (tx) => {
      const r = await lockReservation(tx, id);
      if (r.status !== "no_show") throw new HotelError(400, "Only a no-show can be reinstated.");
      const [ev] = await tx.select().from(hotelReservationEventsTable).where(and(eq(hotelReservationEventsTable.reservationId, id), eq(hotelReservationEventsTable.event, "no_show"))).orderBy(desc(hotelReservationEventsTable.id)).limit(1);
      const at = ev?.createdAt ? new Date(ev.createdAt as any) : null;
      if (!at || Date.now() - at.getTime() > 24 * 3600 * 1000) throw new HotelError(400, "A no-show can be reinstated within 24 hours of marking it. Make a new booking instead.");
      const nights: { night: string; rate: string | null; currency: string | null; includesVat: boolean | null }[] = (ev.detail as any)?.nights ?? [];
      if (!nights.length) throw new HotelError(400, "This no-show was marked before reinstating was possible (its nights were not kept). Make a new booking instead.");
      const [moved] = await tx.select({ id: hotelPaymentsTable.id }).from(hotelPaymentsTable).where(and(eq(hotelPaymentsTable.reservationId, id), inArray(hotelPaymentsTable.kind, ["forfeit", "refund"]), eq(hotelPaymentsTable.status, "active"), sql`${hotelPaymentsTable.createdAt} > ${at}`)).limit(1);
      if (moved) throw new HotelError(400, "Its deposit was kept or refunded after the no-show. Make a new booking instead.");
      const taken = await tx.select({ night: hotelRoomNightsTable.night, reservationId: hotelRoomNightsTable.reservationId, kind: hotelRoomNightsTable.kind }).from(hotelRoomNightsTable)
        .where(and(eq(hotelRoomNightsTable.tableId, r.tableId), inArray(hotelRoomNightsTable.night, nights.map(n => n.night)))).orderBy(hotelRoomNightsTable.night).limit(1);
      if (taken.length) throw new HotelError(409, `The room is ${taken[0].kind === "block" ? "blocked" : `booked (reservation #${taken[0].reservationId})`} on ${taken[0].night}: the no-show cannot be reinstated in it. Move it to another room as a new booking.`);
      await tx.insert(hotelRoomNightsTable).values(nights.map(n => ({ tableId: r.tableId, night: n.night, kind: "reservation", reservationId: id, blockId: null, rate: n.rate, currency: n.currency, includesVat: n.includesVat })));
      await tx.update(hotelReservationsTable).set({ status: "confirmed", cancelReason: null, updatedBy: user, updatedAt: new Date() }).where(eq(hotelReservationsTable.id, id));
      await resEvent(tx, id, "reinstated", { nights: nights.length, noShowAt: at.toISOString(), reason: clean(req.body?.reason, 300) }, user);
    });
    logActivity(req, { what: `Reinstated the no-show ${await bookingName(id)}${clean(req.body?.reason, 300) ? `: ${clean(req.body?.reason, 300)}` : ""}`, refType: "booking", refId: id });
    return reservationView(id);
  });
});

router.get("/hotel/housekeeping", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const rooms = await db.select({ id: cafeTablesTable.id, name: cafeTablesTable.name, status: hotelRoomsTable.status, statusBy: hotelRoomsTable.statusBy, statusAt: hotelRoomsTable.statusAt, typeName: hotelRoomTypesTable.name })
    .from(cafeTablesTable).leftJoin(hotelRoomsTable, eq(hotelRoomsTable.tableId, cafeTablesTable.id)).leftJoin(hotelRoomTypesTable, eq(hotelRoomTypesTable.id, hotelRoomsTable.roomTypeId))
    .where(and(eq(cafeTablesTable.isRoom, true), eq(cafeTablesTable.isActive, true))).orderBy(sql`trim(${cafeTablesTable.name})`);
  const log = await db.select({ l: hotelRoomStatusLogTable, room: cafeTablesTable.name }).from(hotelRoomStatusLogTable)
    .leftJoin(cafeTablesTable, eq(cafeTablesTable.id, hotelRoomStatusLogTable.tableId)).orderBy(desc(hotelRoomStatusLogTable.id)).limit(60);
  const sv = await serviceView(db); // migration 039: amenity requests and room notes for the housekeeping list
  res.json({ rooms: rooms.map(r => ({ ...r, status: r.status ?? "ready" })), log: log.map(x => ({ ...x.l, room: x.room })), amenities: sv.requests.filter((x: any) => x.kind === "amenity"), roomNotes: sv.roomNotes });
});

router.post("/hotel/rooms/:tableId/status", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const tableId = idOf(req.params.tableId), to = String(req.body?.to ?? "") as RoomStatus, reason = clean(req.body?.reason, 300), user = userOf(req);
  await run(res, async () => {
    if (!(to in STATUS_LABEL)) throw new HotelError(400, "Choose the new status.");
    await txAs(async (tx) => {
      const room = await hotelRoom(tx, tableId);
      await tx.execute(sql`SELECT 1 FROM cafe_tables WHERE id = ${tableId} FOR UPDATE`);
      const cur = await roomRow(tx, tableId);
      const may = { clean: mayReq(req, "housekeeping", "housekeeping_update"), outOfOrder: mayReq(req, "hotel_setup", "room_out_of_order") };
      const why = statusChange(cur.status, to, may, reason);
      // as before: 403 for someone who may not touch cleaning at all, 400 for a move that is not allowed
      if (why) throw new HotelError(may.clean ? 400 : 403, why);
      if (to === "out_of_order") {
        const [open] = await tx.select({ id: roomStaysTable.id }).from(roomStaysTable).where(and(eq(roomStaysTable.tableId, tableId), eq(roomStaysTable.status, "open")));
        if (open) throw new HotelError(400, `Room ${room.name} has a guest in.`);
      }
      // migration 039: a room cleaned after an amenity request while the guest is still in goes back to Occupied, not Ready
      const [inHouse] = to === "ready" ? await tx.select({ id: hotelReservationsTable.id }).from(hotelReservationsTable).where(and(eq(hotelReservationsTable.tableId, tableId), eq(hotelReservationsTable.status, "checked_in"))) : [];
      await setRoomStatus(tx, tableId, inHouse ? "occupied" : to, user, inHouse ? `${reason ? reason + "; " : ""}cleaned with the guest in house (reservation #${inHouse.id})` : reason, false, false);
    });
    const r = await roomRow(db, tableId);
    logActivity(req, { page: "hotel_rooms", action: "change", what: `Set ${await roomName(tableId)} to ${STATUS_LABEL[r.status as RoomStatus] ?? r.status}${reason ? `: ${reason}` : ""}`, refType: "room", refId: tableId });
    return { tableId, status: r.status };
  });
});

// ── out-of-order blocks (admin): dates no booking can take ──
router.post("/hotel/blocks", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const b = req.body ?? {}, user = userOf(req), d = today();
  await run(res, async () => {
    const tableId = Number(b.tableId), reason = clean(b.reason, 300);
    if (!realDay(b.from) || !realDay(b.to) || b.to <= b.from) throw new HotelError(400, "Enter the first blocked night and the first free night.");
    if (b.from < d) throw new HotelError(400, "A block cannot start in the past.");
    if (!reason) throw new HotelError(400, "Give a reason for the block.");
    const id = await txAs(async (tx) => {
      const room = await hotelRoom(tx, tableId);
      const busy = await openStayConflict(tx, tableId, b.from, b.to, d);
      if (busy) throw new HotelError(409, `Room ${room.name} has ${busy.guest} in house until at least ${busy.until}.`);
      const [blk] = await tx.insert(hotelRoomBlocksTable).values({ tableId, fromDate: b.from, toDate: b.to, reason, createdBy: user }).returning();
      await claimNights(tx, { tableId, from: b.from, to: b.to, today: d, kind: "block", blockId: blk.id, roomName: room.name });
      return blk.id;
    });
    res.status(201);
    logActivity(req, { what: `Blocked ${await roomName(tableId)} from ${bsDay(b.from)} to ${bsDay(b.to)} (first free night): ${reason}`, refType: "room", refId: tableId });
    return (await db.select().from(hotelRoomBlocksTable).where(eq(hotelRoomBlocksTable.id, id)))[0];
  });
});

router.post("/hotel/blocks/:id/release", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = idOf(req.params.id), user = userOf(req), d = today();
  await run(res, async () => {
    await txAs(async (tx) => {
      const [blk] = await tx.select().from(hotelRoomBlocksTable).where(eq(hotelRoomBlocksTable.id, id));
      if (!blk || blk.releasedAt) throw new HotelError(400, "That block is not active.");
      await tx.delete(hotelRoomNightsTable).where(and(eq(hotelRoomNightsTable.blockId, id), gte(hotelRoomNightsTable.night, d)));
      await tx.update(hotelRoomBlocksTable).set({ releasedBy: user, releasedAt: new Date() }).where(eq(hotelRoomBlocksTable.id, id));
      logActivity(req, { what: `Released the block on ${await roomName(blk.tableId, tx)} (${bsDay(blk.fromDate)} to ${bsDay(blk.toDate)}: ${blk.reason})`, refType: "room", refId: blk.tableId });
    });
    return { success: true };
  });
});

// ── settings (admin) ──

router.post("/hotel/room-types", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const name = clean(req.body?.name, 80), pax = Number(req.body?.pax);
    if (!name) throw new HotelError(400, "Enter the room type's name.");
    if (!Number.isInteger(pax) || pax < 1 || pax > 20) throw new HotelError(400, "Enter the number of guests (1 to 20).");
    const [t] = await db.insert(hotelRoomTypesTable).values({ name, pax, sortOrder: Number(req.body?.sortOrder) || 99 }).returning();
    logActivity(req, { what: `Added room type ${name} for ${pax} guest${pax === 1 ? "" : "s"}`, refType: "room_type", refId: t.id });
    res.status(201); return t;
  });
});
router.patch("/hotel/room-types/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const b = req.body ?? {}, set: Record<string, unknown> = {};
    if (b.name !== undefined) { const n = clean(b.name, 80); if (!n) throw new HotelError(400, "Enter the room type's name."); set.name = n; }
    if (b.pax !== undefined) { const p = Number(b.pax); if (!Number.isInteger(p) || p < 1 || p > 20) throw new HotelError(400, "Enter the number of guests (1 to 20)."); set.pax = p; }
    if (b.active !== undefined) set.active = b.active !== false;
    if (b.sortOrder !== undefined) set.sortOrder = Number(b.sortOrder) || 0;
    if (!Object.keys(set).length) throw new HotelError(400, "Nothing to change.");
    const [was] = await db.select().from(hotelRoomTypesTable).where(eq(hotelRoomTypesTable.id, idOf(req.params.id)));
    const [t] = await txAs(tx => tx.update(hotelRoomTypesTable).set(set).where(eq(hotelRoomTypesTable.id, idOf(req.params.id))).returning());
    if (!t) throw new HotelError(404, "Room type not found.");
    const ch = changes([["name", was?.name, t.name], ["guests", was?.pax, t.pax], ["active", yesNo(was?.active), yesNo(t.active)], ["order", was?.sortOrder, t.sortOrder]] as ChangeRow[]);
    logActivity(req, { what: `Changed room type ${t.name}${ch ? `: ${ch}` : ""}`, refType: "room_type", refId: t.id });
    return t;
  });
});
router.patch("/hotel/rooms/:tableId", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const tableId = idOf(req.params.tableId);
    await hotelRoom(db, tableId);
    const typeId = req.body?.roomTypeId == null || req.body?.roomTypeId === "" ? null : Number(req.body.roomTypeId);
    if (typeId != null && !(await db.select({ id: hotelRoomTypesTable.id }).from(hotelRoomTypesTable).where(eq(hotelRoomTypesTable.id, typeId)))[0]) throw new HotelError(400, "Choose a room type.");
    const [wasRoom] = await db.select({ name: hotelRoomTypesTable.name }).from(hotelRoomsTable).leftJoin(hotelRoomTypesTable, eq(hotelRoomTypesTable.id, hotelRoomsTable.roomTypeId)).where(eq(hotelRoomsTable.tableId, tableId));
    await txAs(tx => tx.insert(hotelRoomsTable).values({ tableId, roomTypeId: typeId }).onConflictDoUpdate({ target: hotelRoomsTable.tableId, set: { roomTypeId: typeId } }));
    const [nowType] = typeId == null ? [] : await db.select({ name: hotelRoomTypesTable.name }).from(hotelRoomTypesTable).where(eq(hotelRoomTypesTable.id, typeId));
    logActivity(req, { what: `Set the room type of ${await roomName(tableId)}: ${wasRoom?.name ?? "none"} to ${nowType?.name ?? "none"}`, refType: "room", refId: tableId });
    return { tableId, roomTypeId: typeId };
  });
});

async function seasonOverlap(from: string, to: string, except?: number) {
  const [o] = await db.select({ name: hotelSeasonsTable.name }).from(hotelSeasonsTable)
    .where(and(lte(hotelSeasonsTable.fromDate, to), gte(hotelSeasonsTable.toDate, from), except ? ne(hotelSeasonsTable.id, except) : sql`true`));
  if (o) throw new HotelError(400, `These dates overlap the season "${o.name}".`);
}
router.post("/hotel/seasons", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const name = clean(req.body?.name, 60), from = req.body?.from, to = req.body?.to;
    if (!name || !realDay(from) || !realDay(to) || to < from) throw new HotelError(400, "Enter the season's name, first day and last day.");
    await seasonOverlap(from, to);
    const [s] = await db.insert(hotelSeasonsTable).values({ name, fromDate: from, toDate: to }).returning();
    logActivity(req, { what: `Added season ${name}: ${bsDay(from)} to ${bsDay(to)}`, refType: "season", refId: s.id });
    res.status(201); return s;
  });
});
router.patch("/hotel/seasons/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const id = idOf(req.params.id);
    const [s] = await db.select().from(hotelSeasonsTable).where(eq(hotelSeasonsTable.id, id));
    if (!s) throw new HotelError(404, "Season not found.");
    const name = req.body?.name === undefined ? s.name : clean(req.body.name, 60), from = req.body?.from ?? s.fromDate, to = req.body?.to ?? s.toDate;
    if (!name || !realDay(from) || !realDay(to) || to < from) throw new HotelError(400, "Enter the season's name, first day and last day.");
    await seasonOverlap(from, to, id);
    const [u] = await txAs(tx => tx.update(hotelSeasonsTable).set({ name, fromDate: from, toDate: to }).where(eq(hotelSeasonsTable.id, id)).returning());
    const ch = changes([["name", s.name, name], ["first day", s.fromDate, from, bsDay], ["last day", s.toDate, to, bsDay]] as ChangeRow[]);
    logActivity(req, { what: `Changed season ${name}${ch ? `: ${ch}` : ""}`, refType: "season", refId: id });
    return u;
  });
});

// One rate per room type, season (or base) and currency: saving again replaces it
router.post("/hotel/rates", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const b = req.body ?? {};
    const roomTypeId = Number(b.roomTypeId), seasonId = b.seasonId == null || b.seasonId === "" ? null : Number(b.seasonId);
    const currency = b.currency === "USD" ? "USD" : "NPR", rate = Number(b.rate), extra = b.extraBedRate == null || b.extraBedRate === "" ? null : Number(b.extraBedRate);
    if (!Number.isInteger(roomTypeId) || (seasonId != null && !Number.isInteger(seasonId))) throw new HotelError(400, "Choose the room type (and the season, or none for the base rate).");
    if (!(await db.select({ id: hotelRoomTypesTable.id }).from(hotelRoomTypesTable).where(eq(hotelRoomTypesTable.id, roomTypeId)))[0]) throw new HotelError(400, "Choose the room type.");
    if (seasonId != null && !(await db.select({ id: hotelSeasonsTable.id }).from(hotelSeasonsTable).where(eq(hotelSeasonsTable.id, seasonId)))[0]) throw new HotelError(400, "Choose the season, or none for the base rate.");
    if (!(rate >= 0 && rate <= 10000000)) throw new HotelError(400, "Enter the rate per night.");
    if (extra != null && !(extra >= 0)) throw new HotelError(400, "Enter the extra bed rate (0 or more), or leave it empty.");
    const vals = { roomTypeId, seasonId, currency, rate: String(rate), extraBedRate: extra == null ? null : String(extra), includesVat: b.includesVat !== false, updatedBy: userOf(req), updatedAt: new Date(),
      active: true, deactivatedBy: null, deactivatedAt: null }; // saving a deactivated rate again turns it back on
    const [cur] = await db.select().from(hotelRatesTable).where(and(eq(hotelRatesTable.roomTypeId, roomTypeId), seasonId == null ? sql`${hotelRatesTable.seasonId} IS NULL` : eq(hotelRatesTable.seasonId, seasonId), eq(hotelRatesTable.currency, currency)));
    const label = await rateName(db, roomTypeId, seasonId, currency), extraText = extra == null ? "" : `, extra bed ${money2(currency, extra)}`;
    if (cur) {
      const ch = changes([["rate", cur.rate, rate, (v: unknown) => money2(currency, v)], ["extra bed", cur.extraBedRate, extra, (v: unknown) => money2(currency, v)], ["includes VAT", yesNo(cur.includesVat), yesNo(vals.includesVat)], ["active", yesNo(cur.active), "yes"]] as ChangeRow[]);
      logActivity(req, { action: "change", what: `Changed the rate for ${label}${ch ? `: ${ch}` : ""}`, refType: "rate", refId: cur.id });
      return (await txAs(tx => tx.update(hotelRatesTable).set(vals).where(eq(hotelRatesTable.id, cur.id)).returning()))[0];
    }
    const [n] = await db.insert(hotelRatesTable).values(vals).returning();
    logActivity(req, { what: `Set the rate for ${label}: ${money2(currency, rate)} a night${extraText}${vals.includesVat ? ", includes VAT" : ", + VAT"}`, refType: "rate", refId: n.id });
    res.status(201); return n;
  });
});
// Build 4 (migration 056): a rate is deactivated, never deleted (booked nights keep the rate they were booked at). Saving it
// again turns it back on. Only the admin removes one for good (a mistake), with a reason: row_history keeps the row.
router.delete("/hotel/rates/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, () => deactivateOrRemove(req, hotelRatesTable, "rate"));
});

router.post("/hotel/channels", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const b = req.body ?? {};
    const name = clean(b.name, 80), kind = String(b.kind ?? "");
    if (!name) throw new HotelError(400, "Enter the channel's name.");
    if (!["ota", "agency", "direct"].includes(kind)) throw new HotelError(400, "Choose the kind: OTA, agency or direct.");
    const code = (clean(b.code, 30) ?? name).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
    const pct = b.commissionPct == null || b.commissionPct === "" ? null : Number(b.commissionPct);
    if (pct != null && !(pct >= 0 && pct <= 100)) throw new HotelError(400, "The commission is a % from 0 to 100.");
    if ((await db.select({ id: hotelChannelsTable.id }).from(hotelChannelsTable).where(eq(hotelChannelsTable.code, code)))[0]) throw new HotelError(409, "A channel with that name already exists.");
    const [c] = await db.insert(hotelChannelsTable).values({ code, name, kind, collectModel: b.collectModel === "ota_collects" ? "ota_collects" : "hotel_collects", commissionPct: pct == null ? null : String(pct) }).returning();
    logActivity(req, { what: `Added channel ${name} (${kind === "ota" ? "OTA" : kind}), ${COLLECT_WORD[c.collectModel]}${pct == null ? "" : `, commission ${pct}%`}`, refType: "channel", refId: c.id });
    res.status(201); return c;
  });
});
router.patch("/hotel/channels/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const b = req.body ?? {}, set: Record<string, unknown> = {};
    if (b.name !== undefined) { const n = clean(b.name, 80); if (!n) throw new HotelError(400, "Enter the channel's name."); set.name = n; }
    if (b.collectModel !== undefined) { if (!["ota_collects", "hotel_collects"].includes(b.collectModel)) throw new HotelError(400, "Choose who collects the money."); set.collectModel = b.collectModel; }
    if (b.commissionPct !== undefined) { const p = b.commissionPct === null || b.commissionPct === "" ? null : Number(b.commissionPct); if (p != null && !(p >= 0 && p <= 100)) throw new HotelError(400, "The commission is a % from 0 to 100."); set.commissionPct = p == null ? null : String(p); }
    if (b.active !== undefined) set.active = b.active !== false;
    if (!Object.keys(set).length) throw new HotelError(400, "Nothing to change.");
    const [was] = await db.select().from(hotelChannelsTable).where(eq(hotelChannelsTable.id, idOf(req.params.id)));
    const [c] = await txAs(tx => tx.update(hotelChannelsTable).set(set).where(eq(hotelChannelsTable.id, idOf(req.params.id))).returning());
    if (!c) throw new HotelError(404, "Channel not found.");
    const pctOf = (v: unknown) => (v == null ? null : `${fmtNum(v)}%`);
    const ch = changes([["name", was?.name, c.name], ["who collects", COLLECT_WORD[String(was?.collectModel)], COLLECT_WORD[c.collectModel]], ["commission", pctOf(was?.commissionPct), pctOf(c.commissionPct)], ["active", yesNo(was?.active), yesNo(c.active)]] as ChangeRow[]);
    logActivity(req, { what: `Changed channel ${c.name}${ch ? `: ${ch}` : ""}`, refType: "channel", refId: c.id });
    return c;
  });
});
router.post("/hotel/channel-room-map", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const channelId = Number(req.body?.channelId), roomTypeId = Number(req.body?.roomTypeId), name = clean(req.body?.platformRoomName, 80);
    if (!name) throw new HotelError(400, "Enter the platform's room name.");
    if (!(await db.select({ id: hotelChannelsTable.id }).from(hotelChannelsTable).where(eq(hotelChannelsTable.id, channelId)))[0]) throw new HotelError(400, "Choose the channel.");
    if (!(await db.select({ id: hotelRoomTypesTable.id }).from(hotelRoomTypesTable).where(eq(hotelRoomTypesTable.id, roomTypeId)))[0]) throw new HotelError(400, "Choose our room type.");
    const [dup] = await db.select({ id: hotelChannelRoomMapTable.id, active: hotelChannelRoomMapTable.active }).from(hotelChannelRoomMapTable).where(and(eq(hotelChannelRoomMapTable.channelId, channelId), sql`lower(${hotelChannelRoomMapTable.platformRoomName}) = lower(${name})`));
    if (dup?.active) throw new HotelError(409, "That platform room name is already mapped for this channel.");
    const [chn] = await db.select({ name: hotelChannelsTable.name }).from(hotelChannelsTable).where(eq(hotelChannelsTable.id, channelId));
    const [rt] = await db.select({ name: hotelRoomTypesTable.name }).from(hotelRoomTypesTable).where(eq(hotelRoomTypesTable.id, roomTypeId));
    logActivity(req, { what: `Mapped ${chn?.name}'s room "${name}" to ${rt?.name}`, refType: "channel", refId: channelId });
    if (dup) return (await txAs(tx => tx.update(hotelChannelRoomMapTable).set({ roomTypeId, platformRoomName: name, active: true, deactivatedBy: null, deactivatedAt: null }).where(eq(hotelChannelRoomMapTable.id, dup.id)).returning()))[0]; // turned back on
    const [m] = await db.insert(hotelChannelRoomMapTable).values({ channelId, roomTypeId, platformRoomName: name }).returning();
    res.status(201); return m;
  });
});
router.delete("/hotel/channel-room-map/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, () => deactivateOrRemove(req, hotelChannelRoomMapTable, "channel room mapping"));
});

// DELETE = deactivate (keeps the row; the lists show it as inactive). ?remove=1 with { reason } = the admin removes a
// mistaken row for good: row_history keeps the old row and audit_log the reason.
async function deactivateOrRemove(req: AuthRequest, table: typeof hotelRatesTable | typeof hotelChannelRoomMapTable, what: string) {
  const id = idOf(req.params.id), user = userOf(req);
  const [old]: any[] = await db.select().from(table as any).where(eq((table as any).id, id));
  const label = !old ? `a ${what}` : what === "rate" ? `the rate for ${await rateName(db, old.roomTypeId, old.seasonId, old.currency)}`
    : `${(await db.select({ name: hotelChannelsTable.name }).from(hotelChannelsTable).where(eq(hotelChannelsTable.id, old.channelId)))[0]?.name ?? "a channel"}'s room "${old.platformRoomName}"`;
  if (req.query.remove === "1") {
    if (!mayReq(req, "hotel_setup", "setup_remove")) throw new HotelError(403, `Your role cannot remove a ${what} for good (Hotel: Remove a rate or mapping for good). Deactivate it instead.`);
    const reason = clean(req.body?.reason, 300);
    if (!reason) throw new HotelError(400, `Give the reason for removing this ${what} for good.`);
    const [gone] = await txAs(tx => tx.delete(table).where(eq(table.id, id)).returning());
    if (!gone) throw new HotelError(404, `That ${what} was not found.`);
    await audit({ username: user, action: `hotel ${what} removed`, ref: `${what.replace(/ /g, "_")}:${id}`, detail: reason, ip: req.ip ?? null });
    logActivity(req, { what: `Removed ${label} for good: ${reason}` });
    return { success: true, removed: true };
  }
  const [row] = await txAs(tx => tx.update(table).set({ active: false, deactivatedBy: user, deactivatedAt: new Date() }).where(eq(table.id, id)).returning());
  if (!row) throw new HotelError(404, `That ${what} was not found.`);
  logActivity(req, { action: "change", what: `Turned off ${label}` });
  return { success: true, deactivated: true };
}

router.patch("/hotel/settings", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const b = req.body ?? {}, set: Record<string, unknown> = {};
    const time = (v: unknown, label: string) => { if (typeof v !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw new HotelError(400, `Enter the ${label} as HH:MM (24-hour).`); return v; };
    if (b.checkInTime !== undefined) set.checkInTime = time(b.checkInTime, "check-in time");
    if (b.checkOutTime !== undefined) set.checkOutTime = time(b.checkOutTime, "check-out time");
    if (b.arrivalsDueUntil !== undefined) set.arrivalsDueUntil = time(b.arrivalsDueUntil, "time arrivals stay due until (the next day)");
    if (b.cleanBeforeCheckIn !== undefined) set.cleanBeforeCheckIn = b.cleanBeforeCheckIn !== false;
    if (b.sulimhaName !== undefined) { const n = clean(b.sulimhaName, 120); if (!n) throw new HotelError(400, "Enter Sulimha's name."); set.sulimhaName = n; }
    if (b.sulimhaAddress !== undefined) { const a = clean(b.sulimhaAddress, 200); if (!a) throw new HotelError(400, "Enter Sulimha's address."); set.sulimhaAddress = a; }
    if (b.sulimhaPan !== undefined) { const p = clean(b.sulimhaPan, 20); if (p && !/^\d{9}$/.test(p)) throw new HotelError(400, "A PAN has 9 digits."); set.sulimhaPan = p; }
    if (b.sulimhaBooksStart !== undefined) { if (!realDay(b.sulimhaBooksStart)) throw new HotelError(400, "Enter the books' start date."); set.sulimhaBooksStart = b.sulimhaBooksStart; } // not enforced until H2b
    // migration 044: a month's OTA commission is due on this day of the next month, AD (default) or BS months
    if (b.commissionDueDay !== undefined) { const n = Number(b.commissionDueDay); if (!Number.isInteger(n) || n < 1 || n > 28) throw new HotelError(400, "Enter the commission due day (1 to 28)."); set.commissionDueDay = n; }
    if (b.commissionMonthBasis !== undefined) { if (!["ad", "bs"].includes(b.commissionMonthBasis)) throw new HotelError(400, "Choose AD or BS months for commission."); set.commissionMonthBasis = b.commissionMonthBasis; }
    if (b.roomChargeWarnDays !== undefined) { const n = Number(b.roomChargeWarnDays); if (!Number.isInteger(n) || n < 1 || n > 90) throw new HotelError(400, "Enter the warning days (1 to 90)."); set.roomChargeWarnDays = n; }
    // H2a: Sulimha's VAT switch, like the café's: a start date today or later, the PAN set, "SWITCH ON VAT" typed. Fixed once
    // a Sulimha tax invoice exists.
    let vatAudit: string | null = null;
    const cur = await hotelSettingsFull();
    if ((b.sulimhaVatEnabled !== undefined && (b.sulimhaVatEnabled === true) !== cur.sulimhaVatEnabled) || (b.sulimhaVatStartDate !== undefined && (b.sulimhaVatStartDate || null) !== cur.sulimhaVatStartDate)) {
      // fixed in code (page access): the VAT switch is the admin's, whoever the grid lets edit the hotel settings
      if (roleOf(req) !== "admin") throw new HotelError(403, "Only the admin switches Sulimha's VAT.");
      const on = b.sulimhaVatEnabled === undefined ? cur.sulimhaVatEnabled : b.sulimhaVatEnabled === true;
      const start = b.sulimhaVatStartDate === undefined ? cur.sulimhaVatStartDate : b.sulimhaVatStartDate;
      const [ti] = await db.select({ id: hotelInvoicesTable.id }).from(hotelInvoicesTable).where(eq(hotelInvoicesTable.kind, "tax_invoice")).limit(1);
      if (ti) throw new HotelError(400, "Sulimha has issued tax invoices: its VAT switch and start date can no longer change.");
      if (on) {
        if (b.confirm !== "SWITCH ON VAT") throw new HotelError(400, 'Type SWITCH ON VAT to confirm.');
        if (!realDay(start) || start < today()) throw new HotelError(400, "The VAT start date must be today or later.");
        const pan = (set.sulimhaPan as string | null | undefined) ?? cur.sulimhaPan;
        if (!pan || !/^\d{9}$/.test(pan)) throw new HotelError(400, "Enter Sulimha's PAN (its VAT number) first.");
      }
      set.sulimhaVatEnabled = on; set.sulimhaVatStartDate = on ? start : null; set.sulimhaVatBy = userOf(req); set.sulimhaVatAt = new Date();
      vatAudit = on ? `Sulimha VAT on from ${start}` : "Sulimha VAT off";
    }
    // Build 17 (migration 069): the go-live date, from which Sulimha's app invoices count (before it they are test and its sales
    // are the paper invoices). Locked: the admin's alone, like the VAT switch. Refused while a paper invoice is dated on or after it.
    let goLiveAudit: string | null = null;
    if (b.sulimhaGoLiveDate !== undefined && (b.sulimhaGoLiveDate || null) !== cur.sulimhaGoLiveDate) {
      if (roleOf(req) !== "admin") throw new HotelError(403, "Only the admin sets Sulimha's go-live date.");
      const d = b.sulimhaGoLiveDate || null;
      if (d !== null && !realDay(d)) throw new HotelError(400, "Enter the go-live date.");
      if (d !== null) {
        const r = await db.execute(sql`SELECT paper_no, to_char(invoice_date, 'YYYY-MM-DD') AS day FROM sulimha_paper_invoices WHERE status = 'active' AND invoice_date >= ${d} ORDER BY invoice_date LIMIT 1`);
        const x: any = ((r as any).rows ?? r)[0];
        if (x) throw new HotelError(400, `Paper invoice ${x.paper_no} is dated ${bsDay(x.day)}, on or after that day. The go-live date must come after every paper invoice; void it first if it was entered by mistake.`);
      }
      // a filed VAT return is final: the go-live date may not move into or before a filed month (from either side)
      const [f]: any[] = ((await db.execute(sql`SELECT bs_year, bs_month FROM sulimha_vat_filings WHERE status = 'active' ORDER BY bs_year DESC, bs_month DESC LIMIT 1`)) as any).rows ?? [];
      if (f) {
        const { bsMonthRange } = await import("../lib/fiscal");
        const end = bsMonthRange(Number(f.bs_year), Number(f.bs_month));
        if ((cur.sulimhaGoLiveDate ?? "9999") <= end.toDay || (d ?? "9999") <= end.toDay)
          throw new HotelError(400, `Sulimha's VAT return for ${end.label} is filed: the go-live date cannot move into a filed month.`);
      }
      const { goLiveMoveError } = await import("../lib/sulimhaBooks");
      const moved = await goLiveMoveError(db, cur.sulimhaGoLiveDate, d); // app invoices before it are tests and never post
      if (moved) throw new HotelError(400, moved);
      set.sulimhaGoLiveDate = d;
      goLiveAudit = d ? `Sulimha go-live date ${d}` : "Sulimha go-live date cleared";
    }
    // Build 17 (migration 070): Sulimha's VAT registration day (its first return starts on it). Locked like the go-live date;
    // refused once a return is filed, or with a purchase or paper invoice dated before the new day.
    if (b.sulimhaVatRegisteredOn !== undefined && b.sulimhaVatRegisteredOn !== cur.sulimhaVatRegisteredOn) {
      if (roleOf(req) !== "admin") throw new HotelError(403, "Only the admin sets Sulimha's VAT registration day.");
      const d = b.sulimhaVatRegisteredOn;
      if (!realDay(d)) throw new HotelError(400, "Enter Sulimha's VAT registration day.");
      const r = await db.execute(sql`SELECT (SELECT count(*)::int FROM sulimha_vat_filings WHERE status = 'active') AS f,
        (SELECT min(bill_date)::text FROM sulimha_purchase_bills WHERE status = 'active') AS p, (SELECT min(invoice_date)::text FROM sulimha_paper_invoices WHERE status = 'active') AS q`);
      const x: any = ((r as any).rows ?? r)[0];
      if (Number(x?.f)) throw new HotelError(400, "A Sulimha VAT return is filed: the registration day can no longer change.");
      const first = [x?.p, x?.q].filter(Boolean).sort()[0];
      if (first && first < d) throw new HotelError(400, `A purchase or paper invoice is dated ${bsDay(first)}, before that day.`);
      (set as any).sulimhaVatRegisteredOn = d;
      goLiveAudit = [goLiveAudit, `Sulimha VAT registration day ${d}`].filter(Boolean).join("; ");
    }
    if (!Object.keys(set).length) throw new HotelError(400, "Nothing to change.");
    // H2b slice 2: the start of Sulimha's books lives in its ledger settings too; it moves only while nothing is posted there
    if (set.sulimhaBooksStart) {
      const r = await db.execute(sql`SELECT (SELECT count(*)::int FROM journal_entries WHERE book = 'sulimha') AS e, (SELECT count(*)::int FROM period_closes WHERE book = 'sulimha' AND status = 'closed') AS m`);
      const x: any = ((r as any).rows ?? r)[0];
      if (Number(x?.e) || Number(x?.m)) throw new HotelError(400, "Sulimha's books have entries: their start date can no longer change here.");
      await db.execute(sql`UPDATE ledger_settings SET start_date = ${set.sulimhaBooksStart as string}, updated_by = ${userOf(req)}, updated_at = now() WHERE book = 'sulimha'`);
    }
    const full = { ...set, updatedBy: userOf(req), updatedAt: new Date() };
    await txAs(tx => tx.insert(hotelSettingsTable).values({ id: 1, ...full } as any).onConflictDoUpdate({ target: hotelSettingsTable.id, set: full }));
    if (vatAudit) await audit({ username: userOf(req), action: "Sulimha VAT switch", detail: vatAudit, ip: req.ip ?? null });
    if (goLiveAudit) await audit({ username: userOf(req), action: "Sulimha go-live date", detail: goLiveAudit, ip: req.ip ?? null });
    const now = await hotelSettingsFull();
    const ch = changes([["check-in time", cur.checkInTime, now.checkInTime], ["check-out time", cur.checkOutTime, now.checkOutTime], ["arrivals due until", cur.arrivalsDueUntil, now.arrivalsDueUntil],
      ["clean before check-in", yesNo(cur.cleanBeforeCheckIn), yesNo(now.cleanBeforeCheckIn)], ["Sulimha's name", cur.sulimhaName, now.sulimhaName], ["Sulimha's address", cur.sulimhaAddress, now.sulimhaAddress],
      ["Sulimha's PAN", cur.sulimhaPan, now.sulimhaPan], ["books start", cur.sulimhaBooksStart, now.sulimhaBooksStart, bsDay], ["commission due day", cur.commissionDueDay, now.commissionDueDay],
      ["commission months", cur.commissionMonthBasis.toUpperCase(), now.commissionMonthBasis.toUpperCase()], ["warning days for room charges", cur.roomChargeWarnDays, now.roomChargeWarnDays],
      ["Sulimha's VAT", cur.sulimhaVatEnabled ? "on" : "off", now.sulimhaVatEnabled ? "on" : "off"], ["VAT start", cur.sulimhaVatStartDate, now.sulimhaVatStartDate, bsDay],
      ["Sulimha's go-live date", cur.sulimhaGoLiveDate, now.sulimhaGoLiveDate, bsDay], ["Sulimha's VAT registration day", cur.sulimhaVatRegisteredOn, now.sulimhaVatRegisteredOn, bsDay]] as ChangeRow[]);
    logActivity(req, { what: `Changed the hotel settings${ch ? `: ${ch}` : ""}` });
    return now;
  });
});

// ── USD rate (spec 4.11) ──
router.get("/hotel/fx", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const d = today();
  res.json({ today: d, inForce: await storedRate(d), rates: await recentRates(30) });
});
// A day NRB cannot give: the accountant (or admin) types the selling rate, with a reason. An NRB rate is never overwritten.
router.post("/hotel/fx", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const b = req.body ?? {}, reason = clean(b.reason, 300);
    const sell = Number(b.sell), buy = b.buy == null || b.buy === "" ? null : Number(b.buy);
    if (!realDay(b.day) || b.day > today()) throw new HotelError(400, "Enter the day (today or earlier).");
    if (!(sell > 0 && sell < 100000)) throw new HotelError(400, "Enter NRB's selling rate for 1 USD in NPR.");
    if (buy != null && !(buy > 0 && buy < 100000)) throw new HotelError(400, "Enter the buying rate, or leave it empty.");
    if (!reason) throw new HotelError(400, "Give a reason (e.g. NRB's site could not be reached).");
    const [cur] = await db.select().from(fxRatesTable).where(and(eq(fxRatesTable.currency, "USD"), eq(fxRatesTable.day, b.day)));
    if (cur?.source === "nrb") throw new HotelError(409, `NRB's rate for ${b.day} is already stored (${cur.sell}). It cannot be overwritten.`);
    const vals = { currency: "USD", day: b.day, sell: String(sell), buy: buy == null ? null : String(buy), source: "manual", reason, enteredBy: userOf(req) };
    if (cur) await txAs(tx => tx.update(fxRatesTable).set(vals).where(eq(fxRatesTable.id, cur.id)));
    else await db.insert(fxRatesTable).values(vals);
    logActivity(req, { what: `Entered the USD rate for ${bsDay(b.day)} by hand: selling Rs ${fmtNum(sell)}${buy == null ? "" : `, buying Rs ${fmtNum(buy)}`}${cur ? ` (was Rs ${fmtNum(cur.sell)})` : ""}: ${reason}` });
    return { success: true, inForce: await storedRate(today()) };
  });
});
router.post("/hotel/fx/fetch", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const d = today();
  const from = realDay(req.body?.from) ? req.body.from : addDays(d, -7), to = realDay(req.body?.to) ? req.body.to : d;
  const r = await fetchNrb(from, to);
  // 424: the request depended on NRB, which failed (a 4xx, so it is not counted as a server fault)
  if (r.error) { res.status(424).json({ error: `NRB could not be reached: ${r.error}. Try again later, or enter the rate by hand.` }); return; }
  logActivity(req, { what: `Fetched NRB's USD rates for ${bsDay(from)} to ${bsDay(to)} (${r.stored} new)` });
  res.json({ stored: r.stored, inForce: await storedRate(d) });
});

export default router;

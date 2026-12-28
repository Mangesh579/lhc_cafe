// Step 10 H4 (docs/specs/step10-hotel.md v4, section 10a): applying the platforms' calendars to the hotel, the poller, the
// alerts and the export feed's content. Owner, 2026-12-03:
//   - a booking becomes a reservation "to complete" (placeholder guest); an unrecognised event is held for reception (or
//     only logged, per feed); Airbnb's rule blocks are logged; our own events coming back are ignored (change A);
//   - an event is released only after 2 missed successful fetches, only when it starts after today and inside the feed's
//     visible window (change B); a completed, paid or invoiced booking is only flagged "Cancelled on the platform?";
//   - a night already held is never taken: the double booking is recorded and shown loudly until resolved with a note.
import { txAs } from "./actor";
import { isDemo } from "./demo";
import { db, cafeTablesTable, hotelChannelsTable, hotelReservationsTable, hotelRoomBlocksTable, hotelRoomNightsTable, hotelSettingsTable, loyaltyCustomersTable,
  hotelIcalFeedsTable, hotelIcalEventsTable, hotelIcalConflictsTable, hotelIcalExportsTable, hotelPaymentsTable, hotelInvoicesTable, hotelReservationEventsTable } from "@workspace/db";
import { and, eq, gte, lt, lte, inArray, isNull, asc, sql, count } from "drizzle-orm";
import { nightsOf, addDays, resEvent, releaseNights } from "./hotel";
import { parseIcs, classify, buildIcs, icalDeps, IcalFetchError, OUR_UID, type IcsEvent, type ExportEvent } from "./ical";
import { nepalDay } from "./ledgerData";
import { logger } from "./logger";

const SYNC_USER = "calendar sync";
const MAX_NIGHTS = 90; // a longer event is a platform's closed period, logged only
export const backoffMinutes = (failures: number) => [15, 30, 60][Math.min(failures, 3) - 1] ?? 60;
const DEAD_MS = 3 * 3600000;

// ── the placeholder guest of an imported booking (archived: never in a list, never billed) ──
async function placeholderGuest(tx: any): Promise<number> {
  const [s] = await tx.select({ id: hotelSettingsTable.icalGuestId }).from(hotelSettingsTable).where(eq(hotelSettingsTable.id, 1));
  if (s?.id) {
    const [c] = await tx.select({ id: loyaltyCustomersTable.id }).from(loyaltyCustomersTable).where(eq(loyaltyCustomersTable.id, s.id));
    if (c) return c.id;
  }
  const [c] = await tx.insert(loyaltyCustomersTable).values({ name: "Platform guest (to complete)", kind: "hotel_guest", archived: true, archivedBy: SYNC_USER, archivedAt: new Date() } as any).returning();
  await tx.insert(hotelSettingsTable).values({ id: 1, icalGuestId: c.id } as any).onConflictDoUpdate({ target: hotelSettingsTable.id, set: { icalGuestId: c.id } });
  return c.id;
}

// What holds a night, in words, for a conflict
async function holderOf(tx: any, tableId: number, night: string) {
  const [n] = await tx.select({ kind: hotelRoomNightsTable.kind, reservationId: hotelRoomNightsTable.reservationId, blockId: hotelRoomNightsTable.blockId, guest: loyaltyCustomersTable.name, channel: hotelChannelsTable.name })
    .from(hotelRoomNightsTable).leftJoin(hotelReservationsTable, eq(hotelReservationsTable.id, hotelRoomNightsTable.reservationId))
    .leftJoin(loyaltyCustomersTable, eq(loyaltyCustomersTable.id, hotelReservationsTable.customerId)).leftJoin(hotelChannelsTable, eq(hotelChannelsTable.id, hotelReservationsTable.channelId))
    .where(and(eq(hotelRoomNightsTable.tableId, tableId), eq(hotelRoomNightsTable.night, night)));
  if (!n) return null;
  const heldBy = n.kind === "block" ? `block #${n.blockId}` : `reservation #${n.reservationId} (${n.guest ?? "guest"}, ${n.channel ?? "?"})`;
  return { heldBy, reservationId: n.reservationId ?? null, blockId: n.blockId ?? null };
}

// Claims the free nights of an imported booking or hold. A night already held is never taken: a conflict row is written
// (once per event and night). Nights before today are facts and are claimed quietly when free.
async function claimSoft(tx: any, a: { tableId: number; from: string; to: string; today: string; eventId: number; reservationId?: number; blockId?: number }) {
  const conflicts: number[] = [];
  for (const night of nightsOf(a.from, a.to)) {
    const got = await tx.insert(hotelRoomNightsTable).values({ tableId: a.tableId, night, kind: a.reservationId ? "reservation" : "block", reservationId: a.reservationId ?? null, blockId: a.blockId ?? null })
      .onConflictDoNothing().returning({ id: hotelRoomNightsTable.id });
    if (got.length || night < a.today) continue;
    const h = await holderOf(tx, a.tableId, night);
    if (!h || (a.reservationId && h.reservationId === a.reservationId) || (a.blockId && h.blockId === a.blockId)) continue;
    const [c] = await tx.insert(hotelIcalConflictsTable).values({ tableId: a.tableId, night, eventId: a.eventId, heldBy: h.heldBy, heldReservationId: h.reservationId, heldBlockId: h.blockId })
      .onConflictDoNothing().returning({ id: hotelIcalConflictsTable.id });
    if (c) conflicts.push(c.id);
  }
  return conflicts;
}

type Feed = typeof hotelIcalFeedsTable.$inferSelect;
type Ctx = { feed: Feed; channel: { id: number; name: string; collectModel: string; commissionPct: string | null }; room: string; today: string; conflicts: number[] };

// A booking: link a reservation already typed (same reference, or same room, platform and dates), else a new one to complete
async function importBooking(tx: any, c: Ctx, eventId: number, e: { start: string; end: string; summary: string }, ref: string | null) {
  const [same] = ref
    ? await tx.select().from(hotelReservationsTable).where(and(eq(hotelReservationsTable.channelId, c.channel.id), eq(hotelReservationsTable.bookingRef, ref)))
    : await tx.select().from(hotelReservationsTable).where(and(eq(hotelReservationsTable.tableId, c.feed.tableId), eq(hotelReservationsTable.channelId, c.channel.id),
        eq(hotelReservationsTable.arrival, e.start), eq(hotelReservationsTable.departure, e.end), inArray(hotelReservationsTable.status, ["confirmed", "checked_in"]), isNull(hotelReservationsTable.icalEventId)));
  if (same) {
    if (!same.icalEventId) await tx.update(hotelReservationsTable).set({ icalEventId: eventId }).where(eq(hotelReservationsTable.id, same.id));
    await tx.update(hotelIcalEventsTable).set({ reservationId: same.id, kind: "booking" }).where(eq(hotelIcalEventsTable.id, eventId));
    return same.id as number;
  }
  const [r] = await tx.insert(hotelReservationsTable).values({
    tableId: c.feed.tableId, customerId: await placeholderGuest(tx), channelId: c.channel.id, bookingRef: ref, collectModel: c.channel.collectModel, commissionPct: c.channel.commissionPct,
    arrival: e.start, departure: e.end, adults: 1, children: 0, currency: "NPR", status: "confirmed", source: "ical", toComplete: true, icalEventId: eventId,
    notes: `From ${c.channel.name}'s calendar: ${e.summary || "(no text)"}`.slice(0, 300), createdBy: SYNC_USER,
  } as any).returning();
  await tx.update(hotelIcalEventsTable).set({ reservationId: r.id, kind: "booking" }).where(eq(hotelIcalEventsTable.id, eventId));
  const conflicts = await claimSoft(tx, { tableId: c.feed.tableId, from: e.start, to: e.end, today: c.today, eventId, reservationId: r.id });
  c.conflicts.push(...conflicts);
  await resEvent(tx, r.id, "imported", { channel: c.channel.name, room: c.room, arrival: e.start, departure: e.end, ref, summary: e.summary, ...(conflicts.length ? { doubleBooked: conflicts.length } : {}) }, SYNC_USER);
  return r.id as number;
}

// An unrecognised event on a "hold" feed: the nights are held for reception to check
async function holdEvent(tx: any, c: Ctx, eventId: number, e: { start: string; end: string; summary: string }) {
  const [b] = await tx.insert(hotelRoomBlocksTable).values({ tableId: c.feed.tableId, fromDate: e.start, toDate: e.end, reason: `${c.channel.name} calendar: ${e.summary || "busy"} (to check)`.slice(0, 300),
    createdBy: SYNC_USER, icalEventId: eventId } as any).returning();
  await tx.update(hotelIcalEventsTable).set({ blockId: b.id }).where(eq(hotelIcalEventsTable.id, eventId));
  c.conflicts.push(...await claimSoft(tx, { tableId: c.feed.tableId, from: e.start, to: e.end, today: c.today, eventId, blockId: b.id }));
  return b.id as number;
}
export async function releaseHold(tx: any, blockId: number, today: string, user: string) {
  await tx.delete(hotelRoomNightsTable).where(and(eq(hotelRoomNightsTable.blockId, blockId), gte(hotelRoomNightsTable.night, today)));
  await tx.update(hotelRoomBlocksTable).set({ releasedBy: user, releasedAt: new Date() }).where(and(eq(hotelRoomBlocksTable.id, blockId), isNull(hotelRoomBlocksTable.releasedAt)));
}

const moneyOrInvoice = async (tx: any, reservationId: number) =>
  !!(await tx.select({ id: hotelPaymentsTable.id }).from(hotelPaymentsTable).where(and(eq(hotelPaymentsTable.reservationId, reservationId), eq(hotelPaymentsTable.status, "active"))).limit(1))[0] ||
  !!(await tx.select({ id: hotelInvoicesTable.id }).from(hotelInvoicesTable).where(eq(hotelInvoicesTable.reservationId, reservationId)).limit(1))[0];

async function flag(tx: any, reservationId: number, text: string) {
  const [r] = await tx.select().from(hotelReservationsTable).where(eq(hotelReservationsTable.id, reservationId)).for("update");
  if (!r || !["confirmed", "checked_in"].includes(r.status) || r.platformAlert === text) return;
  await tx.update(hotelReservationsTable).set({ platformAlert: text, platformAlertAt: new Date() }).where(eq(hotelReservationsTable.id, reservationId));
  await resEvent(tx, reservationId, "platform_alert", { alert: text }, SYNC_USER);
}

// The event is gone from the platform (2 missed fetches, future, inside the window)
async function gone(tx: any, c: Ctx, row: typeof hotelIcalEventsTable.$inferSelect) {
  if (row.reservationId) {
    const [r] = await tx.select().from(hotelReservationsTable).where(eq(hotelReservationsTable.id, row.reservationId)).for("update");
    if (r?.status === "confirmed" && r.toComplete && !(await moneyOrInvoice(tx, r.id))) {
      await releaseNights(tx, r.id);
      const reason = `Cancelled on ${c.channel.name} (gone from its calendar)`;
      await tx.update(hotelReservationsTable).set({ status: "cancelled", cancelReason: reason, updatedBy: SYNC_USER, updatedAt: new Date() }).where(eq(hotelReservationsTable.id, r.id));
      await resEvent(tx, r.id, "cancelled", { reason }, SYNC_USER);
    } else if (r) await flag(tx, r.id, `Cancelled on the platform? ${c.channel.name}'s calendar no longer shows this booking.`);
  }
  if (row.blockId) await releaseHold(tx, row.blockId, c.today, SYNC_USER);
  await tx.update(hotelIcalEventsTable).set({ status: "gone", goneAt: new Date() }).where(eq(hotelIcalEventsTable.id, row.id));
}

// The platform shows other dates for an event we know
async function datesChanged(tx: any, c: Ctx, row: typeof hotelIcalEventsTable.$inferSelect, e: IcsEvent) {
  await tx.update(hotelIcalEventsTable).set({ startDate: e.start, endDate: e.end }).where(eq(hotelIcalEventsTable.id, row.id));
  if (row.reservationId) {
    const [r] = await tx.select().from(hotelReservationsTable).where(eq(hotelReservationsTable.id, row.reservationId)).for("update");
    if (!r) return;
    if (r.status === "confirmed" && r.toComplete && r.arrival > c.today && e.start >= c.today && !(await moneyOrInvoice(tx, r.id))) {
      await releaseNights(tx, r.id);
      await tx.update(hotelReservationsTable).set({ arrival: e.start, departure: e.end, updatedBy: SYNC_USER, updatedAt: new Date() }).where(eq(hotelReservationsTable.id, r.id));
      c.conflicts.push(...await claimSoft(tx, { tableId: r.tableId, from: e.start, to: e.end, today: c.today, eventId: row.id, reservationId: r.id }));
      await resEvent(tx, r.id, "dates", { from: { arrival: r.arrival, departure: r.departure }, to: { arrival: e.start, departure: e.end }, by: c.channel.name }, SYNC_USER);
    } else await flag(tx, r.id, `${c.channel.name} now shows ${e.start} to ${e.end} for this booking. Change the dates, or Keep.`);
  } else if (row.blockId) {
    await releaseHold(tx, row.blockId, c.today, SYNC_USER);
    if (e.end > c.today) await holdEvent(tx, c, row.id, e);
  }
}

// Fix pack H4 (owner, 2026-12-03), the echo rule: an unrecognised event is our own export coming back when every night it
// covers is already held by something that is not this platform's: a reservation of another channel, or a block that did
// not come from this feed's own events. (A platform merges back-to-back bookings into one "closed" range, so the dates of
// one booking cannot be matched exactly.)
async function heldByOthers(tx: any, feed: Feed, start: string, end: string) {
  const want = nightsOf(start, end);
  const rows = await tx.select({ kind: hotelRoomNightsTable.kind, resChannel: hotelReservationsTable.channelId, eventFeed: hotelIcalEventsTable.feedId })
    .from(hotelRoomNightsTable).leftJoin(hotelReservationsTable, eq(hotelReservationsTable.id, hotelRoomNightsTable.reservationId))
    .leftJoin(hotelRoomBlocksTable, eq(hotelRoomBlocksTable.id, hotelRoomNightsTable.blockId)).leftJoin(hotelIcalEventsTable, eq(hotelIcalEventsTable.id, hotelRoomBlocksTable.icalEventId))
    .where(and(eq(hotelRoomNightsTable.tableId, feed.tableId), inArray(hotelRoomNightsTable.night, want)));
  const others = rows.filter((r: any) => (r.kind === "reservation" ? r.resChannel != null && r.resChannel !== feed.channelId : r.eventFeed !== feed.id));
  return others.length === want.length;
}
// A booking typed by hand on this platform with exactly these dates: the "closed" event is that booking (linked, not held)
async function ownBookingSameDates(tx: any, feed: Feed, start: string, end: string) {
  const [r] = await tx.select({ id: hotelReservationsTable.id }).from(hotelReservationsTable).where(and(eq(hotelReservationsTable.tableId, feed.tableId), eq(hotelReservationsTable.channelId, feed.channelId),
    eq(hotelReservationsTable.arrival, start), eq(hotelReservationsTable.departure, end), inArray(hotelReservationsTable.status, ["confirmed", "checked_in"]), isNull(hotelReservationsTable.icalEventId)));
  return !!r;
}

// Applies one successful fetch of a feed. reply null = 304 Not Modified (only the missing events move on).
async function applyFeed(tx: any, feed: Feed, events: IcsEvent[] | null, today: string) {
  const [channel] = await tx.select().from(hotelChannelsTable).where(eq(hotelChannelsTable.id, feed.channelId));
  const [table] = await tx.select({ name: cafeTablesTable.name }).from(cafeTablesTable).where(eq(cafeTablesTable.id, feed.tableId));
  const c: Ctx = { feed, channel, room: table?.name ?? String(feed.tableId), today, conflicts: [] };
  const stored = await tx.select().from(hotelIcalEventsTable).where(eq(hotelIcalEventsTable.feedId, feed.id));
  const byUid = new Map(stored.map((r: any) => [r.uid, r]));
  let windowTo: string | null = feed.windowTo ?? null;
  const seen = new Set<string>();
  if (events) {
    const live = events.filter(e => !e.cancelled && !e.recurring && !OUR_UID.test(e.uid));
    // the empty-feed guard: a feed that showed 3 or more future events and suddenly shows none releases nothing
    const tracked = stored.filter((r: any) => ["active", "missing"].includes(r.status) && r.startDate > today && (r.reservationId || r.blockId)).length;
    if (!live.length && tracked >= 3) throw new IcalFetchError(`The calendar came back empty although it showed ${tracked} future bookings or holds. Nothing was released; if this continues, check the link on ${channel.name}.`);
    windowTo = live.reduce<string | null>((m, e) => (!m || e.end > m ? e.end : m), null);
    const liveUids = new Set(live.map(e => e.uid)), adopted = new Set<number>();
    for (const e of live) {
      seen.add(e.uid);
      let row: any = byUid.get(e.uid);
      if (!row) {
        // fix pack H4: a platform that re-issues an event's UID keeps the same dates: the new UID is adopted by the event
        // it replaces (absent from this fetch), so its hold or booking stays and is never released as "missing"
        const twin: any = stored.find((r: any) => !liveUids.has(r.uid) && !adopted.has(r.id) && ["active", "missing"].includes(r.status) && r.startDate === e.start && r.endDate === e.end);
        if (twin) {
          adopted.add(twin.id);
          await tx.update(hotelIcalEventsTable).set({ uid: e.uid }).where(eq(hotelIcalEventsTable.id, twin.id));
          byUid.delete(twin.uid);
          twin.uid = e.uid;
          byUid.set(e.uid, twin);
          row = twin;
        }
      }
      if (row) {
        const back = row.status === "missing";
        await tx.update(hotelIcalEventsTable).set({ lastSeenAt: new Date(), missed: 0, summary: e.summary, description: e.description, ...(back ? { status: "active" } : {}) }).where(eq(hotelIcalEventsTable.id, row.id));
        if (row.status === "gone" && e.end > today) { // back after it was released: treated as new
          await tx.update(hotelIcalEventsTable).set({ status: "active", goneAt: null, reservationId: null, blockId: null, startDate: e.start, endDate: e.end }).where(eq(hotelIcalEventsTable.id, row.id));
          await actNew(tx, c, row.id, e, row.kind, row.platformRef);
        } else if (row.status !== "gone" && row.status !== "ignored" && (row.startDate !== e.start || row.endDate !== e.end)) await datesChanged(tx, c, row, e);
        continue;
      }
      if (e.end <= today) continue; // the past is not imported
      let { kind, ref } = classify(e);
      if (kind === "block") {
        if (await ownBookingSameDates(tx, feed, e.start, e.end)) kind = "booking";
        else if (await heldByOthers(tx, feed, e.start, e.end)) kind = "echo";
      }
      if (kind !== "rule" && kind !== "echo" && nightsOf(e.start, e.end).length > MAX_NIGHTS) kind = "rule";
      const [ins] = await tx.insert(hotelIcalEventsTable).values({ feedId: feed.id, uid: e.uid, summary: e.summary, description: e.description, startDate: e.start, endDate: e.end, kind, platformRef: ref })
        .onConflictDoNothing().returning({ id: hotelIcalEventsTable.id });
      if (ins) await actNew(tx, c, ins.id, e, kind, ref);
    }
  }
  // events we know that the platform no longer shows
  for (const row of stored as any[]) {
    if (seen.has(row.uid) || !["active", "missing"].includes(row.status)) continue;
    if (row.startDate <= today) continue;                       // B: arrived or arriving today: never released by itself
    if (!events && row.status !== "missing") continue;          // 304: only an event already missing moves on
    const inside = windowTo != null && row.startDate < windowTo;
    if (!inside) {                                              // B: beyond what the feed shows: kept, flagged for reception
      await tx.update(hotelIcalEventsTable).set({ status: "missing" }).where(eq(hotelIcalEventsTable.id, row.id));
      if (row.reservationId) await flag(tx, row.reservationId, `Cancelled on the platform? ${channel.name}'s calendar no longer shows this booking.`);
      continue;
    }
    const missed = row.missed + 1;
    if (missed >= 2) await gone(tx, c, row);
    else await tx.update(hotelIcalEventsTable).set({ status: "missing", missed }).where(eq(hotelIcalEventsTable.id, row.id));
  }
  return { conflicts: c.conflicts, windowTo, events: events?.length ?? null };
}

async function actNew(tx: any, c: Ctx, eventId: number, e: { start: string; end: string; summary: string }, kind: string, ref: string | null) {
  if (kind === "booking") await importBooking(tx, c, eventId, e, ref);
  else if (kind === "block" && c.feed.unrecognised === "hold") await holdEvent(tx, c, eventId, e);
}

// Reception's "It is a booking": the hold is released and the event becomes a booking to complete
export async function holdToBooking(tx: any, e: typeof hotelIcalEventsTable.$inferSelect, today: string, user: string): Promise<number> {
  const [feed] = await tx.select().from(hotelIcalFeedsTable).where(eq(hotelIcalFeedsTable.id, e.feedId));
  const [channel] = await tx.select().from(hotelChannelsTable).where(eq(hotelChannelsTable.id, feed.channelId));
  const [table] = await tx.select({ name: cafeTablesTable.name }).from(cafeTablesTable).where(eq(cafeTablesTable.id, feed.tableId));
  await releaseHold(tx, e.blockId!, today, user);
  await tx.update(hotelIcalEventsTable).set({ blockId: null, kind: "booking" }).where(eq(hotelIcalEventsTable.id, e.id));
  const c: Ctx = { feed, channel, room: table?.name ?? "", today, conflicts: [] };
  const id = await importBooking(tx, c, e.id, { start: e.startDate, end: e.endDate, summary: e.summary ?? "" }, e.platformRef);
  await resEvent(tx, id, "made_from_hold", { by: user }, user);
  return id;
}

// ── alerts by email (the owner and the supervisor: ADMIN_ALERT_EMAIL plus the hotel's list) ──
const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export async function alertRecipients(ex: any = db): Promise<string[]> {
  const [s] = await ex.select({ list: hotelSettingsTable.icalAlertEmails }).from(hotelSettingsTable).where(eq(hotelSettingsTable.id, 1));
  const all = [process.env.ADMIN_ALERT_EMAIL ?? "", ...String(s?.list ?? "").split(/[,;\s]+/)].map(x => x.trim()).filter(x => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x));
  return [...new Set(all)];
}
// true only when the email went (small-hardening-2: a refused or unsent alert no longer marks the conflict as emailed)
async function alert(subject: string, lines: string[]): Promise<boolean> {
  try {
    const to = await alertRecipients();
    if (!to.length) return false;
    const sent = await icalDeps.mail(to, subject, `<div style="font-family:sans-serif;max-width:560px;padding:20px;"><h3 style="margin:0 0 8px;">${esc(subject)}</h3><ul>${lines.map(l => `<li>${esc(l)}</li>`).join("")}</ul><p style="color:#666;font-size:13px;">Sulimha Durbar · Hotel → Today in the app.</p></div>`);
    if (sent === false) logger.warn("calendar sync: the alert email was not sent");
    return sent !== false;
  } catch (err) { logger.warn({ err }, "calendar sync: the alert email could not be sent"); return false; }
}
async function emailConflicts(ids: number[]) {
  if (!ids.length) return;
  const rows = await db.select({ c: hotelIcalConflictsTable, room: cafeTablesTable.name, channel: hotelChannelsTable.name }).from(hotelIcalConflictsTable)
    .leftJoin(cafeTablesTable, eq(cafeTablesTable.id, hotelIcalConflictsTable.tableId)).leftJoin(hotelIcalEventsTable, eq(hotelIcalEventsTable.id, hotelIcalConflictsTable.eventId))
    .leftJoin(hotelIcalFeedsTable, eq(hotelIcalFeedsTable.id, hotelIcalEventsTable.feedId)).leftJoin(hotelChannelsTable, eq(hotelChannelsTable.id, hotelIcalFeedsTable.channelId))
    .where(inArray(hotelIcalConflictsTable.id, ids)).orderBy(asc(hotelIcalConflictsTable.night));
  if (!(await alert(`Double booking: ${rows.length} night(s) sold twice`, rows.map(r => `Room ${r.room}, night of ${r.c.night}: ${r.channel} sold it, but it is already held by ${r.c.heldBy}.`)))) return;
  await db.update(hotelIcalConflictsTable).set({ emailedAt: new Date() }).where(inArray(hotelIcalConflictsTable.id, ids));
}

// ── one feed: fetch outside the transaction, apply inside it, then the fetch state and the alerts ──
export async function syncFeed(feedId: number): Promise<{ ok: boolean; error?: string; conflicts?: number }> {
  const now = new Date(), today = nepalDay(now);
  const [feed] = await db.select().from(hotelIcalFeedsTable).where(eq(hotelIcalFeedsTable.id, feedId));
  if (!feed) return { ok: false, error: "Feed not found." };
  if (isDemo()) return { ok: false, error: "The calendar sync is off in the demo (DEMO_MODE)." };
  try {
    const got = await icalDeps.fetchFeed(feed.url, { etag: feed.etag, lastModified: feed.lastModified });
    let parsed: ReturnType<typeof parseIcs> | null = null;
    if (got.status === 200) {
      parsed = parseIcs(got.body);
      if (!parsed.calendar) throw new IcalFetchError("The link did not return a calendar (no BEGIN:VCALENDAR). Check it on the platform.");
      if (parsed.skipped.length || parsed.events.some(e => e.recurring)) logger.info({ feedId, skipped: parsed.skipped.length, recurring: parsed.events.filter(e => e.recurring).length }, "calendar sync: events skipped");
    }
    const out = await txAs(tx => applyFeed(tx, feed, parsed?.events ?? null, today), SYNC_USER);
    await db.update(hotelIcalFeedsTable).set({
      lastFetchAt: now, lastOkAt: now, lastError: null, failures: 0, failingSince: null, alertedAt: null, windowTo: out.windowTo,
      nextFetchAt: new Date(now.getTime() + 15 * 60000 + Math.floor(Math.random() * 60000)),
      ...(got.status === 200 ? { etag: got.etag, lastModified: got.lastModified, eventCount: parsed!.events.length } : {}),
    }).where(eq(hotelIcalFeedsTable.id, feed.id));
    await emailConflicts(out.conflicts);
    return { ok: true, conflicts: out.conflicts.length };
  } catch (e: any) {
    const known = e instanceof IcalFetchError;
    if (!known) logger.error({ err: e, feedId }, "calendar sync: the feed could not be applied");
    const error = known ? e.message : "The calendar could not be read (an unexpected error; it is in the server log).";
    const failures = feed.failures + 1, failingSince = feed.failingSince ?? now;
    const dead = !feed.alertedAt && now.getTime() - failingSince.getTime() >= DEAD_MS;
    await db.update(hotelIcalFeedsTable).set({ lastFetchAt: now, lastError: error.slice(0, 500), failures, failingSince, nextFetchAt: new Date(now.getTime() + backoffMinutes(failures) * 60000),
      ...(dead ? { alertedAt: now } : {}) }).where(eq(hotelIcalFeedsTable.id, feed.id));
    if (dead) {
      const [x] = await db.select({ room: cafeTablesTable.name, channel: hotelChannelsTable.name }).from(cafeTablesTable).leftJoin(hotelChannelsTable, eq(hotelChannelsTable.id, feed.channelId)).where(eq(cafeTablesTable.id, feed.tableId));
      await alert(`Calendar sync: ${x?.channel ?? "a platform"}'s calendar for room ${x?.room ?? "?"} has not been read for 3 hours`,
        [`Last error: ${error}`, `Failing since ${failingSince.toISOString()} (${feed.urlHost}). Until it works, bookings on that platform are not seen here: double bookings are possible.`]);
    }
    return { ok: false, error };
  }
}

// ── the poller: every minute, the due feeds (each claimed by one process with SKIP LOCKED) ──
export async function pollDue(limit = 20): Promise<number[]> {
  const now = new Date();
  const ids: number[] = await txAs(async (tx) => {
    const due = await tx.select({ id: hotelIcalFeedsTable.id }).from(hotelIcalFeedsTable).where(and(eq(hotelIcalFeedsTable.active, true), lte(hotelIcalFeedsTable.nextFetchAt, now)))
      .orderBy(asc(hotelIcalFeedsTable.nextFetchAt)).limit(limit).for("update", { skipLocked: true });
    if (due.length) await tx.update(hotelIcalFeedsTable).set({ nextFetchAt: new Date(now.getTime() + 10 * 60000) }).where(inArray(hotelIcalFeedsTable.id, due.map(d => d.id)));
    return due.map(d => d.id);
  }, SYNC_USER);
  for (const id of ids) await syncFeed(id);
  return ids;
}
let timer: NodeJS.Timeout | null = null;
export function startIcalJob() {
  if (timer || process.env.VITEST || process.env.NODE_ENV === "test" || process.env.ICAL_JOB === "off" || isDemo()) return;
  let busy = false;
  timer = setInterval(() => {
    if (busy) return;
    busy = true;
    pollDue().catch(err => logger.error({ err }, "calendar sync: the poller failed")).finally(() => { busy = false; });
  }, 60000);
  timer.unref();
}

// ── what reception, the Today page, the Owner page and the daily email show ──
export async function icalAttention(ex: any = db, today = nepalDay(new Date())) {
  const now = Date.now();
  const room = cafeTablesTable.name;
  const conflicts = (await ex.select({ c: hotelIcalConflictsTable, room, channel: hotelChannelsTable.name, reservationId: hotelIcalEventsTable.reservationId }).from(hotelIcalConflictsTable)
    .leftJoin(cafeTablesTable, eq(cafeTablesTable.id, hotelIcalConflictsTable.tableId)).leftJoin(hotelIcalEventsTable, eq(hotelIcalEventsTable.id, hotelIcalConflictsTable.eventId))
    .leftJoin(hotelIcalFeedsTable, eq(hotelIcalFeedsTable.id, hotelIcalEventsTable.feedId)).leftJoin(hotelChannelsTable, eq(hotelChannelsTable.id, hotelIcalFeedsTable.channelId))
    .where(isNull(hotelIcalConflictsTable.resolvedAt)).orderBy(asc(hotelIcalConflictsTable.night)).limit(200))
    .map((x: any) => ({ id: x.c.id, room: x.room, night: x.c.night, platform: x.channel, heldBy: x.c.heldBy, heldReservationId: x.c.heldReservationId, importedReservationId: x.reservationId, foundAt: x.c.foundAt }));
  const failingFeeds = (await ex.select({ f: hotelIcalFeedsTable, room, channel: hotelChannelsTable.name }).from(hotelIcalFeedsTable)
    .leftJoin(cafeTablesTable, eq(cafeTablesTable.id, hotelIcalFeedsTable.tableId)).leftJoin(hotelChannelsTable, eq(hotelChannelsTable.id, hotelIcalFeedsTable.channelId))
    .where(and(eq(hotelIcalFeedsTable.active, true), sql`${hotelIcalFeedsTable.failures} > 0`)).orderBy(asc(room)))
    .map((x: any) => ({ id: x.f.id, room: x.room, platform: x.channel, host: x.f.urlHost, lastError: x.f.lastError, failingSince: x.f.failingSince, lastOkAt: x.f.lastOkAt,
      dead: !!x.f.failingSince && now - new Date(x.f.failingSince).getTime() >= DEAD_MS }));
  const resCols = { id: hotelReservationsTable.id, room, platform: hotelChannelsTable.name, arrival: hotelReservationsTable.arrival, departure: hotelReservationsTable.departure,
    bookingRef: hotelReservationsTable.bookingRef, status: hotelReservationsTable.status, platformAlert: hotelReservationsTable.platformAlert };
  const resFrom = (where: any) => ex.select(resCols).from(hotelReservationsTable).leftJoin(cafeTablesTable, eq(cafeTablesTable.id, hotelReservationsTable.tableId))
    .leftJoin(hotelChannelsTable, eq(hotelChannelsTable.id, hotelReservationsTable.channelId)).where(where).orderBy(asc(hotelReservationsTable.arrival)).limit(200);
  const toComplete = await resFrom(and(eq(hotelReservationsTable.toComplete, true), eq(hotelReservationsTable.status, "confirmed")));
  const platformAlerts = await resFrom(and(sql`${hotelReservationsTable.platformAlert} IS NOT NULL`, inArray(hotelReservationsTable.status, ["confirmed", "checked_in"])));
  const holds = (await ex.select({ e: hotelIcalEventsTable, room, channel: hotelChannelsTable.name }).from(hotelIcalEventsTable)
    .innerJoin(hotelRoomBlocksTable, eq(hotelRoomBlocksTable.id, hotelIcalEventsTable.blockId)).leftJoin(hotelIcalFeedsTable, eq(hotelIcalFeedsTable.id, hotelIcalEventsTable.feedId))
    .leftJoin(cafeTablesTable, eq(cafeTablesTable.id, hotelIcalFeedsTable.tableId)).leftJoin(hotelChannelsTable, eq(hotelChannelsTable.id, hotelIcalFeedsTable.channelId))
    .where(and(isNull(hotelRoomBlocksTable.releasedAt), gte(hotelIcalEventsTable.endDate, addDays(today, 1)))).orderBy(asc(hotelIcalEventsTable.startDate)).limit(200))
    .map((x: any) => ({ eventId: x.e.id, room: x.room, platform: x.channel, start: x.e.startDate, end: x.e.endDate, summary: x.e.summary, missing: x.e.status === "missing" }));
  return { conflicts, failingFeeds, toComplete, arrivalsToComplete: toComplete.filter((r: any) => r.arrival <= today), holds, platformAlerts, manualClose: await manualCloseList(ex, today) };
}

// Fix pack H4 (owner, 2026-12-03): Expedia (hotels) and Trip.com have no calendar link, so every booking made elsewhere must
// be closed there by hand. Listed until reception ticks it done; the tick (a "manual_close_done" reservation event, no
// migration) counts only for the room and dates it was given for, so a move or new dates asks again.
export const MANUAL_CLOSE_CODES = ["expedia", "trip"];
export async function manualCloseList(ex: any = db, today = nepalDay(new Date())) {
  const platforms = (await ex.select({ name: hotelChannelsTable.name }).from(hotelChannelsTable)
    .where(and(inArray(hotelChannelsTable.code, MANUAL_CLOSE_CODES), eq(hotelChannelsTable.active, true))).orderBy(asc(hotelChannelsTable.id))).map((c: any) => c.name);
  if (!platforms.length) return { platforms, bookings: [] };
  const r = await ex.execute(sql`SELECT r.id, r.table_id, t.name AS room, c.name AS platform, r.arrival::text AS arrival, r.departure::text AS departure, r.booking_ref,
      (SELECT e.detail FROM hotel_reservation_events e WHERE e.reservation_id = r.id AND e.event = 'manual_close_done' ORDER BY e.id DESC LIMIT 1) AS done
    FROM hotel_reservations r JOIN hotel_channels c ON c.id = r.channel_id LEFT JOIN cafe_tables t ON t.id = r.table_id
    WHERE r.status IN ('confirmed', 'checked_in') AND r.departure > ${today} AND c.code NOT IN ('expedia', 'trip')
    ORDER BY r.arrival, r.id LIMIT 300`);
  const bookings = ((r as any).rows ?? r).filter((x: any) => {
    const d = typeof x.done === "string" ? JSON.parse(x.done) : x.done;
    return !d || d.tableId !== x.table_id || d.arrival !== x.arrival || d.departure !== x.departure;
  }).map((x: any) => ({ id: x.id, room: x.room, platform: x.platform, arrival: x.arrival, departure: x.departure, bookingRef: x.booking_ref }));
  return { platforms, bookings };
}

// ── the export feed's content: every held night of the room except that platform's own ──
export async function exportBody(exp: { tableId: number; channelId: number }) {
  const today = nepalDay(new Date());
  const [t] = await db.select({ name: cafeTablesTable.name }).from(cafeTablesTable).where(eq(cafeTablesTable.id, exp.tableId));
  const nights = await db.select({ night: hotelRoomNightsTable.night, reservationId: hotelRoomNightsTable.reservationId, blockId: hotelRoomNightsTable.blockId,
    resChannel: hotelReservationsTable.channelId, resCreated: hotelReservationsTable.createdAt, blockCreated: hotelRoomBlocksTable.createdAt, holdChannel: hotelIcalFeedsTable.channelId })
    .from(hotelRoomNightsTable).leftJoin(hotelReservationsTable, eq(hotelReservationsTable.id, hotelRoomNightsTable.reservationId))
    .leftJoin(hotelRoomBlocksTable, eq(hotelRoomBlocksTable.id, hotelRoomNightsTable.blockId)).leftJoin(hotelIcalEventsTable, eq(hotelIcalEventsTable.id, hotelRoomBlocksTable.icalEventId))
    .leftJoin(hotelIcalFeedsTable, eq(hotelIcalFeedsTable.id, hotelIcalEventsTable.feedId))
    .where(and(eq(hotelRoomNightsTable.tableId, exp.tableId), gte(hotelRoomNightsTable.night, addDays(today, -7)), lt(hotelRoomNightsTable.night, addDays(today, 731))))
    .orderBy(asc(hotelRoomNightsTable.night));
  const resIds = [...new Set(nights.map(n => n.reservationId).filter((x): x is number => x != null))];
  const seq = new Map<number, number>(resIds.length ? (await db.select({ id: hotelReservationEventsTable.reservationId, n: count() }).from(hotelReservationEventsTable)
    .where(inArray(hotelReservationEventsTable.reservationId, resIds)).groupBy(hotelReservationEventsTable.reservationId)).map(r => [r.id, Number(r.n)] as [number, number]) : []);
  const events: ExportEvent[] = [];
  const parts = new Map<string, number>();
  let cur: ExportEvent | null = null, curKey = "";
  for (const n of nights) {
    if (n.reservationId ? n.resChannel === exp.channelId : n.holdChannel === exp.channelId) continue; // the platform's own nights never go back to it
    const key = n.reservationId ? `res-${n.reservationId}` : `blk-${n.blockId}`;
    if (cur && curKey === key && cur.end === n.night) { cur.end = addDays(n.night, 1); continue; }
    const k = (parts.get(key) ?? 0) + 1;
    parts.set(key, k);
    cur = { uid: `${key}${k > 1 ? `-${k}` : ""}@sulimhadurbar.com`, start: n.night, end: addDays(n.night, 1), sequence: n.reservationId ? Math.max(0, (seq.get(n.reservationId) ?? 1) - 1) : 0,
      stamp: new Date((n.reservationId ? n.resCreated : n.blockCreated) ?? 0) };
    curKey = key;
    events.push(cur);
  }
  return buildIcs(`Sulimha Durbar room ${t?.name ?? exp.tableId}`, events);
}

void hotelIcalExportsTable;

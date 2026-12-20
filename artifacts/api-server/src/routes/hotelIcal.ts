// Step 10 H4 (docs/specs/step10-hotel.md v4, section 10a): calendar sync with the booking platforms. The admin manages the
// export links and import feeds (hotel_setup); reception completes imported bookings, resolves double bookings, checks the
// platform holds and answers "Cancelled on the platform?" (hotel_desk edit). The export feed itself is public, by secret link.
import { txAs } from "../lib/actor";
import { Router } from "express";
import type { Request, Response } from "express";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { db, cafeTablesTable, hotelChannelsTable, hotelSettingsTable, hotelRoomBlocksTable, hotelIcalExportsTable, hotelIcalFeedsTable, hotelIcalEventsTable, hotelIcalConflictsTable,
  hotelReservationsTable } from "@workspace/db";
import { and, eq, isNull, asc, desc, inArray, ne } from "drizzle-orm";
import { authenticate, type AuthRequest } from "../middlewares/auth";
import { nepalDay } from "../lib/ledgerData";
import { HotelError, uniqueViolation, resEvent } from "../lib/hotel";
import { readGuestId } from "../lib/hotelFolio";
import { linkProblem } from "../lib/ical";
import { syncFeed, exportBody, icalAttention, alertRecipients, releaseHold, holdToBooking, manualCloseList } from "../lib/icalSync";
import { reservationView, resolveGuest, lockReservation, cancelReservation } from "./hotel";
import { audit } from "../lib/audit";
import { logActivity, bsDay } from "../lib/activity";
import { bookingName, roomName } from "../lib/activityHotel";
// "room 203 on Booking.com" (never the link: it is a secret)
async function feedName(ex: any, tableId: number, channelId: number) {
  const [ch] = await ex.select({ name: hotelChannelsTable.name }).from(hotelChannelsTable).where(eq(hotelChannelsTable.id, channelId));
  return `${await roomName(tableId, ex)} on ${ch?.name ?? "a platform"}`;
}
const HOLD_WORD: Record<string, string> = { hold: "held for reception", log: "logged only" };

const router = Router();
const userOf = (req: AuthRequest) => req.user?.username ?? "user";
const idOf = (raw: string | string[]) => parseInt(Array.isArray(raw) ? raw[0] : raw, 10);
const clean = (v: unknown, max: number): string | null => { const s = String(v ?? "").trim().slice(0, max); return s || null; };
const today = () => nepalDay(new Date());
// every change to the links and feeds, and every resolved double booking, goes to the insert-only audit log (never the link)
const log = (req: AuthRequest, action: string, table: string, id: number, detail: Record<string, unknown>) =>
  audit({ username: userOf(req), action, ref: `${table}#${id}`, detail: JSON.stringify(detail), ip: req.ip ?? null });
const sha = (v: string) => createHash("sha256").update(v).digest("hex");
async function run(res: Response, fn: () => Promise<unknown>) {
  try { const out = await fn(); if (!res.headersSent) res.json(out); }
  catch (e: any) {
    if (e instanceof HotelError) { res.status(e.status).json({ error: e.message, ...e.extra }); return; }
    if (uniqueViolation(e)) { res.status(409).json({ error: "This was just saved by someone else. Refresh and try again." }); return; }
    throw e;
  }
}

async function roomAndChannel(tableId: number, channelId: number, ex: any = db) {
  const [room] = await ex.select({ id: cafeTablesTable.id, name: cafeTablesTable.name, isRoom: cafeTablesTable.isRoom }).from(cafeTablesTable).where(eq(cafeTablesTable.id, tableId));
  if (!room?.isRoom) throw new HotelError(400, "Choose the room.");
  const [channel] = await ex.select().from(hotelChannelsTable).where(eq(hotelChannelsTable.id, channelId));
  if (!channel || !["ota", "agency"].includes(channel.kind)) throw new HotelError(400, "Choose the platform (a channel of kind OTA or agency, in Settings → Channels).");
  return { room, channel };
}
const slug = (name: string | null) => String(name ?? "room").trim().replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "") || "room";
const baseUrl = (req: Request) => (process.env.PUBLIC_API_URL ?? `${req.protocol}://${req.get("host")}`).replace(/\/$/, "");
const feedView = (f: typeof hotelIcalFeedsTable.$inferSelect) => {
  const { url: _secret, etag: _e, lastModified: _l, ...rest } = f;
  void _secret; void _e; void _l;
  return rest;
};

// ── the settings screen and the status ──
router.get("/hotel/ical", authenticate, async (_req: AuthRequest, res: Response): Promise<void> => {
  const [rooms, channels, exportsLive, feeds, settings] = await Promise.all([
    db.select({ id: cafeTablesTable.id, name: cafeTablesTable.name }).from(cafeTablesTable).where(and(eq(cafeTablesTable.isRoom, true), eq(cafeTablesTable.isActive, true))).orderBy(asc(cafeTablesTable.name)),
    db.select({ id: hotelChannelsTable.id, name: hotelChannelsTable.name, kind: hotelChannelsTable.kind }).from(hotelChannelsTable)
      .where(and(eq(hotelChannelsTable.active, true), inArray(hotelChannelsTable.kind, ["ota", "agency"]))).orderBy(asc(hotelChannelsTable.id)),
    db.select({ id: hotelIcalExportsTable.id, tableId: hotelIcalExportsTable.tableId, channelId: hotelIcalExportsTable.channelId, tokenHint: hotelIcalExportsTable.tokenHint,
      createdBy: hotelIcalExportsTable.createdBy, createdAt: hotelIcalExportsTable.createdAt, lastReadAt: hotelIcalExportsTable.lastReadAt, readCount: hotelIcalExportsTable.readCount })
      .from(hotelIcalExportsTable).where(isNull(hotelIcalExportsTable.revokedAt)),
    db.select().from(hotelIcalFeedsTable).orderBy(asc(hotelIcalFeedsTable.id)),
    db.select({ alertEmails: hotelSettingsTable.icalAlertEmails }).from(hotelSettingsTable).where(eq(hotelSettingsTable.id, 1)),
  ]);
  res.json({ rooms, channels, exports: exportsLive, feeds: feeds.map(feedView), alertEmails: settings[0]?.alertEmails ?? "", alertTo: await alertRecipients(), status: await icalAttention(db, today()) });
});

router.patch("/hotel/ical/settings", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const list = String(req.body?.alertEmails ?? "").split(/[,;\s]+/).map(x => x.trim()).filter(Boolean);
    const bad = list.find(x => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x));
    if (bad) throw new HotelError(400, `"${bad}" does not look like an email address.`);
    const value = list.join(", ").slice(0, 500) || null;
    await txAs(tx => tx.insert(hotelSettingsTable).values({ id: 1, icalAlertEmails: value } as any).onConflictDoUpdate({ target: hotelSettingsTable.id, set: { icalAlertEmails: value } }));
    await log(req, "hotel_ical_alert_emails", "hotel_settings", 1, { alertEmails: value });
    logActivity(req, { what: list.length ? `Set the calendar sync alert emails (${list.length} address${list.length === 1 ? "" : "es"})` : "Cleared the calendar sync alert emails" });
    return { alertEmails: value ?? "" };
  });
});

// ── export links: the token is shown once; only its hash is kept ──
async function newExport(req: AuthRequest, tableId: number, channelId: number, tx: any = db) {
  const { room } = await roomAndChannel(tableId, channelId, tx);
  const token = randomBytes(32).toString("base64url");
  const [row] = await tx.insert(hotelIcalExportsTable).values({ tableId, channelId, tokenHash: sha(token), tokenHint: token.slice(-4), createdBy: userOf(req) }).returning();
  return { id: row.id, tableId, channelId, tokenHint: row.tokenHint, url: `${baseUrl(req)}/api/public/ical/${token}/room-${slug(room.name)}.ics`, note: "Copy this link now: it is shown only once." };
}
router.post("/hotel/ical/exports", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const tableId = Number(req.body?.tableId), channelId = Number(req.body?.channelId);
    const [live] = await db.select({ id: hotelIcalExportsTable.id }).from(hotelIcalExportsTable).where(and(eq(hotelIcalExportsTable.tableId, tableId), eq(hotelIcalExportsTable.channelId, channelId), isNull(hotelIcalExportsTable.revokedAt)));
    if (live) throw new HotelError(409, "This room already has a link for this platform. Rotate it to get a new one.");
    const out = await newExport(req, tableId, channelId);
    await log(req, "hotel_ical_export_created", "hotel_ical_exports", out.id, { tableId, channelId });
    logActivity(req, { what: `Made the calendar export link for ${await feedName(db, tableId, channelId)}`, refType: "room", refId: tableId });
    res.status(201);
    return out;
  });
});
router.post("/hotel/ical/exports/:id/rotate", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const id = idOf(req.params.id);
    const out = await txAs(async (tx) => {
      const [old] = await tx.select().from(hotelIcalExportsTable).where(eq(hotelIcalExportsTable.id, id)).for("update");
      if (!old || old.revokedAt) throw new HotelError(404, "That link is not active.");
      await tx.update(hotelIcalExportsTable).set({ revokedAt: new Date(), revokedBy: userOf(req) }).where(eq(hotelIcalExportsTable.id, id));
      return newExport(req, old.tableId, old.channelId, tx);
    });
    await log(req, "hotel_ical_export_rotated", "hotel_ical_exports", out.id, { replaces: id });
    logActivity(req, { what: `Rotated the calendar export link for ${await feedName(db, out.tableId, out.channelId)} (the old link stops working)`, refType: "room", refId: out.tableId });
    res.status(201);
    return out;
  });
});
router.post("/hotel/ical/exports/:id/revoke", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const id = idOf(req.params.id);
    const [row] = await db.update(hotelIcalExportsTable).set({ revokedAt: new Date(), revokedBy: userOf(req) }).where(and(eq(hotelIcalExportsTable.id, id), isNull(hotelIcalExportsTable.revokedAt))).returning();
    if (!row) throw new HotelError(404, "That link is not active.");
    await log(req, "hotel_ical_export_revoked", "hotel_ical_exports", id, {});
    logActivity(req, { what: `Revoked the calendar export link for ${await feedName(db, row.tableId, row.channelId)}`, refType: "room", refId: row.tableId });
    return { success: true };
  });
});

// The public feed: GET /api/public/ical/<token>/room-<name>.ics (routes/public.ts, rate-limited per IP)
export async function icalExport(req: Request, res: Response): Promise<void> {
  const token = String(req.params.token ?? "");
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token) || !String(req.params.file ?? "").endsWith(".ics")) { res.status(404).type("text/plain").send("Not found"); return; }
  const hash = sha(token);
  const [row] = await db.select().from(hotelIcalExportsTable).where(and(eq(hotelIcalExportsTable.tokenHash, hash), isNull(hotelIcalExportsTable.revokedAt)));
  if (!row || !timingSafeEqual(Buffer.from(row.tokenHash), Buffer.from(hash))) { res.status(404).type("text/plain").send("Not found"); return; }
  const body = await exportBody(row);
  const etag = `"${sha(body).slice(0, 32)}"`;
  await db.update(hotelIcalExportsTable).set({ lastReadAt: new Date(), readCount: row.readCount + 1 }).where(eq(hotelIcalExportsTable.id, row.id));
  res.set({ "Cache-Control": "private, max-age=300", ETag: etag, "Content-Type": "text/calendar; charset=utf-8", "X-Robots-Tag": "noindex" });
  if (req.headers["if-none-match"] === etag) { res.status(304).end(); return; }
  res.send(body);
}

// ── import feeds ──
router.post("/hotel/ical/feeds", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const tableId = Number(req.body?.tableId), channelId = Number(req.body?.channelId), url = String(req.body?.url ?? "").trim();
    await roomAndChannel(tableId, channelId);
    const bad = linkProblem(url);
    if (bad) throw new HotelError(400, bad);
    const unrecognised = req.body?.unrecognised === "log" ? "log" : "hold";
    const [dup] = await db.select({ id: hotelIcalFeedsTable.id }).from(hotelIcalFeedsTable).where(and(eq(hotelIcalFeedsTable.tableId, tableId), eq(hotelIcalFeedsTable.channelId, channelId)));
    if (dup) throw new HotelError(409, "This room already has an import link for this platform. Change that one.");
    const [f] = await db.insert(hotelIcalFeedsTable).values({ tableId, channelId, url, urlHost: new URL(url).hostname, unrecognised, createdBy: userOf(req) }).returning();
    await log(req, "hotel_ical_feed_added", "hotel_ical_feeds", f.id, { tableId, channelId, host: f.urlHost, unrecognised });
    logActivity(req, { what: `Added the calendar import link for ${await feedName(db, tableId, channelId)} from ${f.urlHost}, unknown events ${HOLD_WORD[unrecognised]}`, refType: "room", refId: tableId });
    await syncFeed(f.id);
    res.status(201);
    return feedView((await db.select().from(hotelIcalFeedsTable).where(eq(hotelIcalFeedsTable.id, f.id)))[0]);
  });
});
router.patch("/hotel/ical/feeds/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const id = idOf(req.params.id), b = req.body ?? {}, set: Record<string, unknown> = { updatedBy: userOf(req), updatedAt: new Date() };
    if (b.url !== undefined) {
      const url = String(b.url).trim(), bad = linkProblem(url);
      if (bad) throw new HotelError(400, bad);
      Object.assign(set, { url, urlHost: new URL(url).hostname, etag: null, lastModified: null, failures: 0, failingSince: null, alertedAt: null, lastError: null, nextFetchAt: new Date() });
    }
    if (b.unrecognised !== undefined) set.unrecognised = b.unrecognised === "log" ? "log" : "hold";
    if (b.active !== undefined) set.active = b.active !== false;
    const [was] = await db.select().from(hotelIcalFeedsTable).where(eq(hotelIcalFeedsTable.id, id));
    const [f] = await db.update(hotelIcalFeedsTable).set(set).where(eq(hotelIcalFeedsTable.id, id)).returning();
    if (!f) throw new HotelError(404, "Feed not found.");
    const what = [b.url !== undefined ? `a new link from ${f.urlHost}` : null, was && was.unrecognised !== f.unrecognised ? `unknown events ${HOLD_WORD[was.unrecognised]} to ${HOLD_WORD[f.unrecognised]}` : null,
      was && was.active !== f.active ? (f.active ? "turned on" : "turned off") : null].filter(Boolean).join(", ");
    logActivity(req, { what: `Changed the calendar import link for ${await feedName(db, f.tableId, f.channelId)}${what ? `: ${what}` : ""}`, refType: "room", refId: f.tableId });
    await log(req, "hotel_ical_feed_changed", "hotel_ical_feeds", id, { fields: Object.keys(b).filter(k => k !== "url").concat(b.url !== undefined ? ["link"] : []), host: f.urlHost });
    if (b.url !== undefined && f.active) await syncFeed(id);
    return feedView((await db.select().from(hotelIcalFeedsTable).where(eq(hotelIcalFeedsTable.id, id)))[0]);
  });
});
router.post("/hotel/ical/feeds/:id/fetch", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const id = idOf(req.params.id);
    const out = await syncFeed(id);
    if (out.error === "Feed not found.") throw new HotelError(404, out.error);
    const [fd] = await db.select().from(hotelIcalFeedsTable).where(eq(hotelIcalFeedsTable.id, id));
    if (fd) logActivity(req, { what: `Read the calendar of ${await feedName(db, fd.tableId, fd.channelId)} now${out.error ? ` (it failed: ${out.error})` : ""}`, refType: "room", refId: fd.tableId });
    return { ...out, feed: feedView((await db.select().from(hotelIcalFeedsTable).where(eq(hotelIcalFeedsTable.id, id)))[0]) };
  });
});
router.get("/hotel/ical/feeds/:id/events", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = idOf(req.params.id);
  const rows = await db.select().from(hotelIcalEventsTable).where(eq(hotelIcalEventsTable.feedId, id)).orderBy(desc(hotelIcalEventsTable.startDate)).limit(200);
  res.json({ events: rows });
});

// ── reception: conflicts, holds, completing, platform alerts ──
router.post("/hotel/ical/conflicts/:id/resolve", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const note = clean(req.body?.note, 300);
    if (!note) throw new HotelError(400, "Write what was done (moved, cancelled on the platform, called the guest...).");
    const [c] = await db.update(hotelIcalConflictsTable).set({ resolvedAt: new Date(), resolvedBy: userOf(req), note })
      .where(and(eq(hotelIcalConflictsTable.id, idOf(req.params.id)), isNull(hotelIcalConflictsTable.resolvedAt))).returning();
    if (!c) throw new HotelError(404, "That double booking is already resolved.");
    await log(req, "hotel_ical_conflict_resolved", "hotel_ical_conflicts", c.id, { night: c.night, tableId: c.tableId, note });
    logActivity(req, { what: `Resolved the double booking of ${await roomName(c.tableId)} on ${bsDay(String(c.night).slice(0, 10))}: ${note}`, refType: "room", refId: c.tableId });
    return c;
  });
});

async function activeHold(tx: any, eventId: number) {
  const [e] = await tx.select().from(hotelIcalEventsTable).where(eq(hotelIcalEventsTable.id, eventId)).for("update");
  if (!e?.blockId) throw new HotelError(404, "That platform hold was not found.");
  const [b] = await tx.select().from(hotelRoomBlocksTable).where(eq(hotelRoomBlocksTable.id, e.blockId));
  if (!b || b.releasedAt) throw new HotelError(400, "That hold is already released.");
  return e;
}
// One tap: "Not a booking, ignore"
router.post("/hotel/ical/events/:id/ignore", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const d = today(), user = userOf(req);
    await txAs(async (tx) => {
      const e = await activeHold(tx, idOf(req.params.id));
      await releaseHold(tx, e.blockId, d, user);
      await tx.update(hotelIcalEventsTable).set({ status: "ignored", ignoredBy: user, ignoredAt: new Date() }).where(eq(hotelIcalEventsTable.id, e.id));
      const [fd] = await tx.select().from(hotelIcalFeedsTable).where(eq(hotelIcalFeedsTable.id, e.feedId));
      logActivity(req, { what: `Marked a platform hold on ${fd ? await feedName(tx, fd.tableId, fd.channelId) : "a room"} as not a booking: ${bsDay(String(e.startDate).slice(0, 10))} to ${bsDay(String(e.endDate).slice(0, 10))}`, refType: "room", refId: fd?.tableId ?? null });
    });
    return { success: true };
  });
});
// "It is a booking": the hold becomes a reservation to complete
router.post("/hotel/ical/events/:id/booking", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const d = today(), user = userOf(req);
    const id = await txAs(async (tx) => {
      const e = await activeHold(tx, idOf(req.params.id));
      const rid = await holdToBooking(tx, e, d, user);
      logActivity(req, { what: `Turned a platform hold into a booking to complete: ${await bookingName(rid, tx)}`, refType: "booking", refId: rid });
      return rid;
    });
    return reservationView(id);
  });
});

// Complete an imported booking: the guest (a phone match uses that customer, as at every booking), the reference, the ID
router.post("/hotel/reservations/:id/complete", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = idOf(req.params.id), b = req.body ?? {}, user = userOf(req);
  await run(res, async () => {
    await txAs(async (tx) => {
      const r = await lockReservation(tx, id);
      if (!r.toComplete) throw new HotelError(400, "This booking is already complete.");
      if (!["confirmed", "checked_in"].includes(r.status)) throw new HotelError(400, "Only a confirmed booking can be completed.");
      if (!clean(b.guestName, 120) || /^platform guest/i.test(String(b.guestName))) throw new HotelError(400, "Enter the guest's name.");
      const guest = await resolveGuest(tx, { guestName: b.guestName, phone: b.phone, email: b.email });
      const ref = b.bookingRef !== undefined ? clean(b.bookingRef, 60) : r.bookingRef;
      const [ch] = await tx.select().from(hotelChannelsTable).where(eq(hotelChannelsTable.id, r.channelId));
      // owner, 2026-12-07: the reference is optional; one that is entered is still unique per channel
      if (ref && ref !== r.bookingRef) {
        const [dup] = await tx.select({ id: hotelReservationsTable.id }).from(hotelReservationsTable).where(and(eq(hotelReservationsTable.channelId, r.channelId), eq(hotelReservationsTable.bookingRef, ref), ne(hotelReservationsTable.id, id)));
        if (dup) throw new HotelError(409, `${ch?.name ?? "This channel"}'s reference ${ref} is already entered (reservation #${dup.id}).`);
      }
      const set: Record<string, unknown> = { customerId: guest.id, toComplete: false, bookingRef: ref, ...readGuestId(b), updatedBy: user, updatedAt: new Date() };
      for (const k of ["adults", "children"]) if (b[k] !== undefined) { const n = Number(b[k]); if (!Number.isInteger(n) || n < (k === "adults" ? 1 : 0) || n > 20) throw new HotelError(400, `Enter the number of ${k}.`); set[k] = n; }
      await tx.update(hotelReservationsTable).set(set).where(eq(hotelReservationsTable.id, id));
      await resEvent(tx, id, "completed", { guest: guest.name, customerId: guest.id, ...(ref !== r.bookingRef ? { bookingRef: ref } : {}) }, user);
      logActivity(req, { what: `Completed the imported booking ${await bookingName(id, tx)}${ref ? `, reference ${ref}` : ""}`, refType: "booking", refId: id });
    });
    return reservationView(id);
  });
});

// Fix pack H4: reception ticks "closed on Expedia / Trip.com by hand" for the booking's current room and dates
router.post("/hotel/reservations/:id/manual-close", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = idOf(req.params.id), user = userOf(req);
  await run(res, async () => {
    await txAs(async (tx) => {
      const r = await lockReservation(tx, id);
      if (!["confirmed", "checked_in"].includes(r.status)) throw new HotelError(400, "Only a confirmed or checked-in booking needs closing on the other platforms.");
      const { platforms } = await manualCloseList(tx);
      await resEvent(tx, id, "manual_close_done", { tableId: r.tableId, arrival: r.arrival, departure: r.departure, platforms }, user);
      logActivity(req, { what: `Closed ${await bookingName(id, tx)} by hand on ${platforms.length ? platforms.join(", ") : "the other platforms"}`, refType: "booking", refId: id });
    });
    return { success: true };
  });
});

// "Cancelled on the platform?" (or other dates): Keep (with a reason) or Cancel the booking
router.post("/hotel/reservations/:id/platform-alert", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = idOf(req.params.id), user = userOf(req), reason = clean(req.body?.reason, 300), action = String(req.body?.action ?? "");
  await run(res, async () => {
    if (!["keep", "cancel"].includes(action)) throw new HotelError(400, "Choose Keep or Cancel.");
    if (!reason) throw new HotelError(400, "Give a reason (what the platform or the guest said).");
    await txAs(async (tx) => {
      const r = await lockReservation(tx, id);
      if (!r.platformAlert) throw new HotelError(400, "There is nothing to answer on this booking.");
      if (action === "cancel") await cancelReservation(tx, id, reason, user);
      else {
        await tx.update(hotelReservationsTable).set({ platformAlert: null, platformAlertAt: null, updatedBy: user, updatedAt: new Date() }).where(eq(hotelReservationsTable.id, id));
        await resEvent(tx, id, "platform_alert_kept", { alert: r.platformAlert, reason }, user);
      }
      logActivity(req, { what: `${action === "cancel" ? "Cancelled" : "Kept"} ${await bookingName(id, tx)} after the platform's alert: ${reason}`, refType: "booking", refId: id });
    });
    return reservationView(id);
  });
});

export default router;

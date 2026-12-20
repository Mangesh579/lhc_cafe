// Room service and amenities for an in-house stay (migration 039; owner's approval, 2026-12-03).
// - room_service: from the café menu. The café makes the order as an LHC sale charged to the room (POS, as today); here the
//   request is tracked, and the order can be linked when delivered. It stays LHC's: on the folio it is information only.
// - charge: one of Sulimha's charge items. On delivery it posts a folio line (needs Hotel: folio, payments and invoices, edit).
// - amenity (towels, extra bed): the room goes Dirty at once and the request shows on the housekeeping list.
// - cleaning (owner, 2026-12-04): its own choice on screen, kept as an amenity whose item is "Cleaning" (migration 039's kinds
//   are fixed; no migration), so it follows the amenity rule: Dirty with the reason and note, on the housekeeping list, and back to
//   Occupied once housekeeping marks it clean.
// A free-text room note is shown on Today and Housekeeping. Every step is in the booking's history and the audit log.
import { txAs } from "../lib/actor";
import { Router } from "express";
import type { Response } from "express";
import { db, hotelServiceRequestsTable, hotelReservationsTable, hotelChargeItemsTable, hotelFolioLinesTable, ordersTable } from "@workspace/db";
import { and, eq, asc } from "drizzle-orm";
import { authenticate, type AuthRequest } from "../middlewares/auth";
import { nepalDay } from "../lib/ledgerData";
import { HotelError, uniqueViolation, resEvent, setRoomStatus } from "../lib/hotel";
import { lockRes, r2 } from "../lib/hotelFolio";
import { serviceView } from "../lib/hotelService";
import { can as canAccess } from "../lib/access";
import { audit } from "../lib/audit";
import { logActivity, qty } from "../lib/activity";
import { bookingName } from "../lib/activityHotel";
const KIND_WORD: Record<string, string> = { room_service: "room service", charge: "a charge", amenity: "an amenity" };

const router = Router();
const KINDS = ["room_service", "charge", "amenity"] as const;
export const CLEANING = "Cleaning"; // a cleaning request: an amenity with this item
const roleOf = (req: AuthRequest) => (req.user?.role as string | undefined) ?? "";
const userOf = (req: AuthRequest) => req.user?.username ?? "user";
const idOf = (raw: string | string[]) => parseInt(Array.isArray(raw) ? raw[0] : raw, 10);
const clean = (v: unknown, max: number): string | null => { const s = String(v ?? "").trim().slice(0, max); return s || null; };
const today = () => nepalDay(new Date());
const log = (req: AuthRequest, action: string, id: number, detail: Record<string, unknown>) =>
  audit({ username: userOf(req), action, ref: `hotel_service_requests#${id}`, detail: JSON.stringify(detail), ip: req.ip ?? null });
async function run(res: Response, fn: () => Promise<unknown>, status = 200) {
  try { const out = await fn(); if (!res.headersSent) res.status(status).json(out); }
  catch (e: any) {
    if (e instanceof HotelError) { res.status(e.status).json({ error: e.message, ...e.extra }); return; }
    if (uniqueViolation(e)) { res.status(409).json({ error: "Someone else saved this at the same moment. Refresh and try again." }); return; }
    throw e;
  }
}
const view = (r: any) => ({ ...r, quantity: Number(r.quantity) });
async function lockRequest(tx: any, id: number) {
  const [r] = await tx.select().from(hotelServiceRequestsTable).where(eq(hotelServiceRequestsTable.id, id)).for("update");
  if (!r) throw new HotelError(404, "Request not found.");
  if (r.status !== "requested") throw new HotelError(409, `This request is already ${r.status}.`);
  return r;
}

// A booking's requests and its room note
router.get("/hotel/reservations/:id/requests", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const id = idOf(req.params.id);
    const [r] = await db.select({ note: hotelReservationsTable.roomNote, by: hotelReservationsTable.roomNoteBy, at: hotelReservationsTable.roomNoteAt }).from(hotelReservationsTable).where(eq(hotelReservationsTable.id, id));
    if (!r) throw new HotelError(404, "Booking not found.");
    const rows = await db.select().from(hotelServiceRequestsTable).where(eq(hotelServiceRequestsTable.reservationId, id)).orderBy(asc(hotelServiceRequestsTable.id));
    return { roomNote: r.note, roomNoteBy: r.by, roomNoteAt: r.at, requests: rows.map(view) };
  });
});

// A new request, for a guest in house
router.post("/hotel/reservations/:id/requests", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const b = req.body ?? {}, user = userOf(req);
  await run(res, async () => {
    const asked = String(b.kind ?? "");
    const kind = (asked === "cleaning" ? "amenity" : asked) as typeof KINDS[number];
    if (!KINDS.includes(kind)) throw new HotelError(400, "Choose room service, a charge, an amenity or cleaning.");
    const quantity = b.quantity === undefined || b.quantity === "" ? 1 : r2(Number(b.quantity));
    if (!(quantity > 0 && quantity <= 100)) throw new HotelError(400, "Enter the quantity (1 to 100).");
    const requestedBy = clean(b.requestedBy, 80);
    if (!requestedBy) throw new HotelError(400, "Who asked for it? (the guest's name, or the staff member)");
    const note = clean(b.note, 300);
    const out = await txAs(async (tx) => {
      const r = await lockRes(tx, idOf(req.params.id));
      if (r.status !== "checked_in") throw new HotelError(400, "Requests are for a guest in house (checked in).");
      let item = asked === "cleaning" ? CLEANING : clean(b.item, 120), chargeItemId: number | null = null;
      if (kind === "charge") {
        const [ci] = await tx.select().from(hotelChargeItemsTable).where(eq(hotelChargeItemsTable.id, Number(b.chargeItemId)));
        if (!ci?.active) throw new HotelError(400, "Choose a charge from Sulimha's list.");
        chargeItemId = ci.id; item = item ?? ci.name;
      }
      if (!item) throw new HotelError(400, kind === "room_service" ? "What did the guest order from the café menu?" : "What does the guest need?");
      const [row] = await tx.insert(hotelServiceRequestsTable).values({ reservationId: r.id, tableId: r.tableId, kind, item, quantity: String(quantity), chargeItemId, note, requestedBy, createdBy: user }).returning();
      if (kind === "amenity") await setRoomStatus(tx, r.tableId, "dirty", user, `${item === CLEANING ? "cleaning" : "amenity"} request #${row.id}${item === CLEANING ? "" : `: ${item}`}${note ? ` (${note})` : ""}`, false, false);
      await resEvent(tx, r.id, "service_requested", { requestId: row.id, kind, item, quantity, requestedBy, note }, user);
      return row;
    });
    await log(req, "hotel service requested", out.id, { reservationId: out.reservationId, kind: out.kind, item: out.item, quantity, requestedBy });
    logActivity(req, { what: `Took a request for ${KIND_WORD[out.kind] ?? out.kind}, ${qty(quantity)} x ${out.item}, for ${await bookingName(out.reservationId)} (asked by ${requestedBy})`, refType: "booking", refId: out.reservationId });
    return view(out);
  }, 201);
});

// Delivered: a charge item posts its folio line; room service may link the café order charged to the room
router.post("/hotel/requests/:id/deliver", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const user = userOf(req), orderId = req.body?.orderId == null || req.body?.orderId === "" ? null : Number(req.body.orderId);
  await run(res, async () => {
    const out = await txAs(async (tx) => {
      const s = await lockRequest(tx, idOf(req.params.id));
      const r = await lockRes(tx, s.reservationId);
      let folioLineId: number | null = null;
      if (s.kind === "charge") {
        if (!(await canAccess(roleOf(req), "hotel_money", "edit"))) throw new HotelError(403, "Posting a charge to the folio needs Hotel: folio, payments and invoices (edit). Ask the supervisor.");
        if (!["confirmed", "checked_in", "checked_out"].includes(r.status)) throw new HotelError(400, "Charges go on a confirmed, in-house or checked-out booking.");
        const [ci] = await tx.select().from(hotelChargeItemsTable).where(eq(hotelChargeItemsTable.id, s.chargeItemId));
        if (!ci) throw new HotelError(400, "That charge is no longer on the list.");
        const qty = Number(s.quantity), unit = Number(ci.amount);
        const [line] = await tx.insert(hotelFolioLinesTable).values({ reservationId: r.id, day: today(), kind: "charge", chargeItemId: ci.id, description: s.item, quantity: String(qty), unitAmount: String(unit),
          amount: String(r2(unit * qty)), includesVat: ci.includesVat, createdBy: user }).returning();
        folioLineId = line.id;
        await resEvent(tx, r.id, "charge", { description: s.item, amount: r2(unit * qty), requestId: s.id }, user);
      }
      if (orderId != null) {
        if (s.kind !== "room_service") throw new HotelError(400, "Only a room-service request is linked to a café order.");
        const [o] = await tx.select({ id: ordersTable.id, stayId: ordersTable.roomStayId }).from(ordersTable).where(eq(ordersTable.id, orderId));
        if (!o || !r.stayId || o.stayId !== r.stayId) throw new HotelError(400, "That café order is not charged to this stay.");
      }
      const [row] = await tx.update(hotelServiceRequestsTable).set({ status: "delivered", doneBy: user, doneAt: new Date(), folioLineId, orderId })
        .where(and(eq(hotelServiceRequestsTable.id, s.id), eq(hotelServiceRequestsTable.status, "requested"))).returning();
      await resEvent(tx, r.id, "service_delivered", { requestId: s.id, kind: s.kind, item: s.item, folioLineId, orderId }, user);
      return row;
    });
    await log(req, "hotel service delivered", out.id, { reservationId: out.reservationId, kind: out.kind, item: out.item, folioLineId: out.folioLineId, orderId: out.orderId });
    logActivity(req, { what: `Delivered ${out.item} to ${await bookingName(out.reservationId)}${out.folioLineId ? " (added to the bill)" : ""}`, refType: "booking", refId: out.reservationId });
    return view(out);
  });
});

router.post("/hotel/requests/:id/cancel", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const user = userOf(req), reason = clean(req.body?.reason, 300);
  await run(res, async () => {
    if (!reason) throw new HotelError(400, "Give the reason for cancelling the request.");
    const out = await txAs(async (tx) => {
      const s = await lockRequest(tx, idOf(req.params.id));
      const [row] = await tx.update(hotelServiceRequestsTable).set({ status: "cancelled", doneBy: user, doneAt: new Date(), cancelReason: reason })
        .where(and(eq(hotelServiceRequestsTable.id, s.id), eq(hotelServiceRequestsTable.status, "requested"))).returning();
      await resEvent(tx, s.reservationId, "service_cancelled", { requestId: s.id, kind: s.kind, item: s.item, reason }, user);
      return row;
    });
    await log(req, "hotel service cancelled", out.id, { reservationId: out.reservationId, item: out.item, reason });
    logActivity(req, { what: `Cancelled the request for ${out.item} of ${await bookingName(out.reservationId)}: ${reason}`, refType: "booking", refId: out.reservationId });
    return view(out);
  });
});

// The room note (empty clears it)
router.patch("/hotel/reservations/:id/room-note", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const user = userOf(req), note = clean(req.body?.note, 500);
  await run(res, async () => {
    const id = idOf(req.params.id);
    await txAs(async (tx) => {
      const r = await lockRes(tx, id);
      if (!["confirmed", "checked_in"].includes(r.status)) throw new HotelError(400, "A room note is for a coming or in-house booking.");
      await tx.update(hotelReservationsTable).set({ roomNote: note, roomNoteBy: note ? user : null, roomNoteAt: note ? new Date() : null }).where(eq(hotelReservationsTable.id, id));
      await resEvent(tx, id, "room_note", { note }, user);
    });
    await audit({ username: user, action: "hotel room note", ref: `hotel_reservations#${id}`, detail: JSON.stringify({ note }), ip: req.ip ?? null });
    logActivity(req, { what: note ? `Wrote the room note for ${await bookingName(id)}: ${note}` : `Cleared the room note of ${await bookingName(id)}`, refType: "booking", refId: id });
    return { roomNote: note };
  });
});

// Open requests and room notes for Today (everything) and Housekeeping (amenities and notes)
router.get("/hotel/requests/open", authenticate, async (_req: AuthRequest, res: Response): Promise<void> => {
  res.json(await serviceView(db));
});

export default router;

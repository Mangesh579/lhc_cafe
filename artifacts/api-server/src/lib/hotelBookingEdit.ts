// Editing a booking's guest name and channel (owner, 2026-12-14; PATCH /hotel/reservations/:id). Both run in the caller's
// transaction with the reservation row locked, write a reservation event (old, new, who), and return what the route audits.
import { can } from "./access";
import { hotelChannelsTable, hotelReservationsTable, loyaltyCustomersTable, roomStaysTable, ordersTable } from "@workspace/db";
import { and, eq, ne, sql } from "drizzle-orm";
import { HotelError, resEvent, roomRow, tableRates } from "./hotel";
import { stayEvent } from "./stayEvents";
import { folioOf } from "./hotelFolio";

type Res = typeof hotelReservationsTable.$inferSelect;
async function rows(ex: any, q: any): Promise<any[]> { const r = await ex.execute(q); return ((r as any).rows ?? r) as any[]; }
const count = async (ex: any, q: any) => Number((await rows(ex, q))[0]?.n ?? 0);
const NAME_ROLES = ["admin", "supervisor", "reception"];
export const RENAMED_NOTE = "issued invoices keep the old name; use a credit note and re-issue if the invoice must change";

export async function invoiceCount(ex: any, reservationId: number) {
  return count(ex, sql`SELECT count(*)::int AS n FROM hotel_invoices WHERE reservation_id = ${reservationId}`);
}

// The guest's name. Before any invoice: reception, a supervisor or the admin. After: the admin only, with a reason; the issued
// invoices keep their frozen buyer name. A member is renamed on the Loyalty page. A guest record also used elsewhere (another
// booking or stay, or an LHC tax invoice) is never renamed: this booking (and its stay and unpaid café orders) moves to a new
// hotel guest with the new name, as the stay rename does (Stays-fix).
export async function renameGuest(tx: any, r: Res, rawName: unknown, role: string, reason: string | null, user: string) {
  const name = String(rawName ?? "").trim().slice(0, 120);
  if (!name) throw new HotelError(400, "Enter the guest's name.");
  const [g] = await tx.select().from(loyaltyCustomersTable).where(eq(loyaltyCustomersTable.id, r.customerId));
  if (!g || g.name === name) return null;
  if (!NAME_ROLES.includes(role)) throw new HotelError(403, "Only reception, a supervisor or the admin can change the guest's name.");
  if (g.kind !== "hotel_guest") throw new HotelError(400, `This booking is on the loyalty member ${g.name}: change a member's name on the Loyalty page.`);
  const invoices = await invoiceCount(tx, r.id);
  if (invoices) {
    if (role !== "admin") throw new HotelError(403, `A bill is already issued for this booking: only the admin can change the guest's name (${RENAMED_NOTE}).`);
    if (!reason) throw new HotelError(400, `Give the reason for changing the name after a bill is issued (${RENAMED_NOTE}).`);
  }
  const shared = await count(tx, sql`SELECT (
      (SELECT count(*) FROM hotel_reservations WHERE customer_id = ${g.id} AND id <> ${r.id})
    + (SELECT count(*) FROM room_stays WHERE customer_id = ${g.id} AND id IS DISTINCT FROM ${r.stayId})
    + (SELECT count(*) FROM orders WHERE loyalty_customer_id = ${g.id} AND tax_invoice_no IS NOT NULL))::int AS n`);
  let newCustomerId: number | null = null;
  if (!shared) await tx.update(loyaltyCustomersTable).set({ name }).where(eq(loyaltyCustomersTable.id, g.id));
  else {
    const [fresh] = await tx.insert(loyaltyCustomersTable).values({ name, phone: null, email: null, kind: "hotel_guest" }).returning();
    newCustomerId = fresh.id;
    await tx.update(hotelReservationsTable).set({ customerId: fresh.id }).where(eq(hotelReservationsTable.id, r.id));
    if (r.stayId) {
      await tx.update(roomStaysTable).set({ customerId: fresh.id }).where(and(eq(roomStaysTable.id, r.stayId), eq(roomStaysTable.customerId, g.id)));
      await tx.update(ordersTable).set({ loyaltyCustomerId: fresh.id })
        .where(and(eq(ordersTable.roomStayId, r.stayId), ne(ordersTable.paymentStatus, "paid"), eq(ordersTable.loyaltyCustomerId, g.id)));
    }
  }
  await tx.update(hotelReservationsTable).set({ updatedBy: user, updatedAt: new Date() }).where(eq(hotelReservationsTable.id, r.id));
  const detail = { old: g.name, new: name, ...(reason ? { reason } : {}), ...(invoices ? { note: RENAMED_NOTE } : {}),
    ...(newCustomerId ? { oldCustomerId: g.id, newCustomerId, split: "the old guest record is used elsewhere" } : {}) };
  await resEvent(tx, r.id, "guest_renamed", detail, user);
  if (r.stayId) await stayEvent(tx, r.stayId, "edited", { field: "guestName", ...detail, from: "reservation" }, user);
  return { action: "hotel_guest_renamed", detail: `booking #${r.id}: "${g.name}" -> "${name}"${reason ? ` (${reason})` : ""}${newCustomerId ? ` (new guest #${newCustomerId})` : ""}` };
}

// The channel (OTA, agency, direct, walk-in). Only on a confirmed or in-house booking with no money trail yet: no invoice, no
// payment owed by a payer, no commission and no settlement. An iCal booking keeps its platform. The new channel takes its own
// who-collects and commission % (unless the booking had its own %). The currency is the booking's and never changes.
export async function changeChannel(tx: any, r: Res, rawId: unknown, role: string, user: string, today: string, bookingRef: string | null) {
  const channelId = Number(rawId);
  if (!Number.isInteger(channelId) || channelId <= 0) throw new HotelError(400, "Choose the channel.");
  if (channelId === r.channelId) return null;
  if (!NAME_ROLES.includes(role)) throw new HotelError(403, "Only reception, a supervisor or the admin can change the channel.");
  if (r.source === "ical") throw new HotelError(400, "This booking was imported from the platform's calendar: its channel cannot change.");
  const [[from], [to]] = await Promise.all([
    tx.select().from(hotelChannelsTable).where(eq(hotelChannelsTable.id, r.channelId)),
    tx.select().from(hotelChannelsTable).where(eq(hotelChannelsTable.id, channelId)),
  ]);
  if (!to || !to.active) throw new HotelError(400, "That channel was not found or is not active.");
  const blocks: string[] = [];
  if (await invoiceCount(tx, r.id)) blocks.push("a bill is issued");
  if (await count(tx, sql`SELECT count(*)::int AS n FROM hotel_payments WHERE reservation_id = ${r.id} AND status = 'active' AND mode IN ('ota_collect', 'agency_credit', 'on_account')`)) blocks.push("a payment is recorded as owed by a payer");
  if (await count(tx, sql`SELECT count(*)::int AS n FROM hotel_commissions WHERE reservation_id = ${r.id} AND status <> 'void'`)) blocks.push("a commission is recorded");
  if (await count(tx, sql`SELECT count(*)::int AS n FROM hotel_platform_settlement_lines l JOIN hotel_platform_settlements s ON s.id = l.settlement_id WHERE s.status = 'active' AND l.reservation_id = ${r.id}`)) blocks.push("a settlement is recorded");
  if (blocks.length) throw new HotelError(409, `The channel cannot change: ${blocks.join(", ")}.`);
  const platform = ["ota", "agency"].includes(to.kind);
  const collectModel = platform ? to.collectModel : "hotel_collects";
  if (collectModel === "ota_collects" && r.collectModel !== "ota_collects") {
    const f = await folioOf(tx, r.id, { today });
    const net = Math.round((f.received - f.refunded - f.forfeited) * 100) / 100;
    if (net > 0.005) throw new HotelError(409, `${to.name} collects the money, but the guest has paid Sulimha Rs. ${net.toFixed(2)} on this booking. Refund it first, or choose a channel where the hotel collects.`);
  }
  // a % typed on the booking (differs from the old channel's default) is the booking's own and stays
  const own = r.commissionPct != null && Number(r.commissionPct) !== Number(from?.commissionPct ?? NaN);
  const commissionPct = own ? r.commissionPct : to.commissionPct;
  // the H1 rule: a direct or walk-in booking's rate that differs from the rate table needs the admin
  if ((to.kind === "direct" || to.kind === "walk_in") && !(await can(role, "hotel_desk", "rate_override"))) {
    const nights = await rows(tx, sql`SELECT night::text AS night, rate::float AS rate FROM hotel_room_nights WHERE reservation_id = ${r.id} AND rate IS NOT NULL ORDER BY night`);
    if (nights.length) {
      const table = await tableRates(tx, (await roomRow(tx, r.tableId)).roomTypeId, r.currency, r.arrival, r.departure);
      if (nights.some(n => table.get(n.night)?.rate !== n.rate)) throw new HotelError(403, `This booking's rate differs from the rate table. Only the admin can move it to ${to.name} (a ${to.kind === "direct" ? "direct" : "walk-in"} booking).`);
    }
  }
  if (bookingRef) {
    const [dup] = await tx.select({ id: hotelReservationsTable.id }).from(hotelReservationsTable).where(and(eq(hotelReservationsTable.channelId, channelId), eq(hotelReservationsTable.bookingRef, bookingRef), ne(hotelReservationsTable.id, r.id)));
    if (dup) throw new HotelError(409, `${to.name}'s reference ${bookingRef} is already entered (reservation #${dup.id}).`, { reservationId: dup.id });
  }
  await tx.update(hotelReservationsTable).set({ channelId, collectModel, commissionPct, updatedBy: user, updatedAt: new Date() }).where(eq(hotelReservationsTable.id, r.id));
  const detail = { old: from?.name ?? null, new: to.name, collectModel: { old: r.collectModel, new: collectModel }, commissionPct: { old: r.commissionPct, new: commissionPct, ...(own ? { kept: "the booking's own %" } : {}) } };
  await resEvent(tx, r.id, "channel_changed", detail, user);
  return { action: "hotel_channel_changed", detail: `booking #${r.id}: ${from?.name ?? "?"} -> ${to.name}; collects ${r.collectModel} -> ${collectModel}; commission ${r.commissionPct ?? "-"} -> ${commissionPct ?? "-"}` };
}

// Room service and amenities (migration 039): what Today and Housekeeping show.
import { hotelServiceRequestsTable, hotelReservationsTable, cafeTablesTable, loyaltyCustomersTable } from "@workspace/db";
import { and, eq, asc, isNotNull, inArray } from "drizzle-orm";

export async function serviceView(ex: any) {
  const open = await ex.select({ s: hotelServiceRequestsTable, room: cafeTablesTable.name, guest: loyaltyCustomersTable.name })
    .from(hotelServiceRequestsTable)
    .innerJoin(hotelReservationsTable, eq(hotelReservationsTable.id, hotelServiceRequestsTable.reservationId))
    .leftJoin(cafeTablesTable, eq(cafeTablesTable.id, hotelServiceRequestsTable.tableId))
    .leftJoin(loyaltyCustomersTable, eq(loyaltyCustomersTable.id, hotelReservationsTable.customerId))
    .where(eq(hotelServiceRequestsTable.status, "requested")).orderBy(asc(hotelServiceRequestsTable.id));
  const notes = await ex.select({ reservationId: hotelReservationsTable.id, tableId: hotelReservationsTable.tableId, room: cafeTablesTable.name, guest: loyaltyCustomersTable.name,
    note: hotelReservationsTable.roomNote, by: hotelReservationsTable.roomNoteBy, at: hotelReservationsTable.roomNoteAt })
    .from(hotelReservationsTable)
    .leftJoin(cafeTablesTable, eq(cafeTablesTable.id, hotelReservationsTable.tableId))
    .leftJoin(loyaltyCustomersTable, eq(loyaltyCustomersTable.id, hotelReservationsTable.customerId))
    .where(and(eq(hotelReservationsTable.status, "checked_in"), isNotNull(hotelReservationsTable.roomNote))).orderBy(asc(hotelReservationsTable.id));
  return {
    requests: open.map((x: any) => ({ ...x.s, quantity: Number(x.s.quantity), room: x.room, guest: x.guest })),
    roomNotes: notes,
  };
}

// Check-out guard (owner, 2026-12-03): a hotel charge or a room-service request still "requested" stops the check-out, so a
// charge is never forgotten. Amenities do not stop it. The admin may check out anyway with a reason (audited by the caller).
const KIND = { charge: "hotel charge", room_service: "room service" } as Record<string, string>;
export async function openBillableRequests(ex: any, reservationId: number) {
  const rows = await ex.select().from(hotelServiceRequestsTable).where(and(eq(hotelServiceRequestsTable.reservationId, reservationId), eq(hotelServiceRequestsTable.status, "requested"),
    inArray(hotelServiceRequestsTable.kind, ["charge", "room_service"]))).orderBy(asc(hotelServiceRequestsTable.id));
  const label = (r: any) => `request #${r.id} "${Number(r.quantity) === 1 ? "" : `${Number(r.quantity)} × `}${r.item}" (${KIND[r.kind]}, asked by ${r.requestedBy})`;
  return { rows, text: rows.map(label).join("; ") };
}
// mayOverride: Hotel bookings "Check out with service requests open" (Build 15; before: the admin by name, still the default)
export function openRequestsProblem(open: { rows: any[]; text: string }, mayOverride: boolean, reason: string | null): string | null {
  if (!open.rows.length) return null;
  const head = `Still open: ${open.text}. Mark ${open.rows.length === 1 ? "it" : "them"} Delivered or Cancelled on the booking first`;
  if (!mayOverride) return `${head}, or ask the admin.`;
  if (!reason) return `${head}. Give a reason to check out with ${open.rows.length === 1 ? "it" : "them"} still open.`;
  return null;
}

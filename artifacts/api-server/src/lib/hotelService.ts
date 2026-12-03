// Room service and amenities (migration 039): what Today and Housekeeping show.
import { hotelServiceRequestsTable, hotelReservationsTable, cafeTablesTable, loyaltyCustomersTable } from "@workspace/db";
import { and, eq, asc, isNotNull } from "drizzle-orm";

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

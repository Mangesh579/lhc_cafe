// Build 12: how the hotel pages name a booking in an activity sentence: "Asha Rai, room 203, 26 Poush 2083 to 28 Poush 2083
// (Booking.com)". One query, used by every hotel route file.
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { bsDay } from "./activity";

export async function bookingName(id: unknown, ex: any = db): Promise<string> {
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) return "a booking";
  const [r] = (await ex.execute(sql`SELECT g.name AS guest, t.name AS room, to_char(r.arrival, 'YYYY-MM-DD') AS arrival, to_char(r.departure, 'YYYY-MM-DD') AS departure, c.name AS channel FROM hotel_reservations r
    LEFT JOIN loyalty_customers g ON g.id = r.customer_id LEFT JOIN cafe_tables t ON t.id = r.table_id LEFT JOIN hotel_channels c ON c.id = r.channel_id
    WHERE r.id = ${n}`) as any).rows;
  if (!r) return "a booking";
  return `${r.guest ?? "a guest"}, room ${r.room ?? "?"}, ${bsDay(String(r.arrival).slice(0, 10))} to ${bsDay(String(r.departure).slice(0, 10))}${r.channel ? ` (${r.channel})` : ""}`;
}

export async function roomName(tableId: unknown, ex: any = db): Promise<string> {
  const [r] = (await ex.execute(sql`SELECT name FROM cafe_tables WHERE id = ${Number(tableId) || 0}`) as any).rows;
  return r?.name ? `room ${r.name}` : "a room";
}

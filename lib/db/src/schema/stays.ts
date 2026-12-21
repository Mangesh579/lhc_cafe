// Hotel room stays (plan: docs/specs/room-stays.md, owner's answers 2026-11-26). Sulimha Durbar's reception opens a stay on a room
// (a cafe table marked is_room). Included breakfasts are billed to Sulimha Durbar at a fixed price per breakfast; the guest's
// extras are credit invoices on the guest, paid at check-out with one receipt.
import { pgTable, serial, integer, text, boolean, date, timestamp, numeric, uniqueIndex, jsonb, index } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const roomStaysTable = pgTable("room_stays", {
  id: serial("id").primaryKey(),
  tableId: integer("table_id").notNull(), // the room (cafe_tables.is_room)
  customerId: integer("customer_id").notNull(), // the guest, on the customer list (extras are billed here)
  adults: integer("adults").notNull().default(1),
  children: integer("children").notNull().default(0),
  breakfastIncluded: boolean("breakfast_included").notNull().default(true),
  checkIn: date("check_in").notNull(),
  checkOut: date("check_out").notNull(), // expected check-out
  status: text("status").notNull().default("open"), // open | checked_out | cancelled
  reservationId: integer("reservation_id"), // step 10 H1 (migration 032): the reservation this stay belongs to
  notes: text("notes"),
  closeReason: text("close_reason"),
  closedBy: text("closed_by"),
  closedAt: timestamp("closed_at"),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({
  oneOpenPerRoom: uniqueIndex("room_stays_one_open_idx").on(t.tableId).where(sql`status = 'open'`),
}));

// One row (id = 1): the price of an included breakfast and the customer that is Sulimha Durbar
export const hotelSettingsTable = pgTable("hotel_settings", {
  id: integer("id").primaryKey(),
  breakfastPrice: numeric("breakfast_price", { precision: 10, scale: 2 }).notNull().default("800"),
  sulimhaCustomerId: integer("sulimha_customer_id"),
  // step 10 H1 (migration 032)
  checkInTime: text("check_in_time").notNull().default("13:00"),
  checkOutTime: text("check_out_time").notNull().default("12:00"),
  cleanBeforeCheckIn: boolean("clean_before_check_in").notNull().default(true),
  sulimhaName: text("sulimha_name").notNull().default("Sulimha Durbar"),
  sulimhaAddress: text("sulimha_address").notNull().default("Sulimha-16, Pimbahal, Patan, Nepal"),
  sulimhaPan: text("sulimha_pan"),
  sulimhaBooksStart: date("sulimha_books_start").notNull().default("2027-01-15"),
  roomChargeWarnDays: integer("room_charge_warn_days").notNull().default(7),
  // step 10 H2a (migration 034): Sulimha's own VAT switch (the VAT number is its PAN); frozen on each Sulimha invoice
  sulimhaVatEnabled: boolean("sulimha_vat_enabled").notNull().default(false),
  sulimhaVatStartDate: date("sulimha_vat_start_date"),
  sulimhaVatBy: text("sulimha_vat_by"),
  sulimhaVatAt: timestamp("sulimha_vat_at"),
  // step 10 H4 (migration 038): who is emailed about double bookings and dead feeds (with ADMIN_ALERT_EMAIL); the shared
  // placeholder guest of an imported booking until reception completes it
  icalAlertEmails: text("ical_alert_emails"),
  icalGuestId: integer("ical_guest_id"),
  // migration 044: a month's OTA commission is due on this day of the next month; the month is AD ('ad') or BS ('bs')
  commissionDueDay: integer("commission_due_day").notNull().default(15),
  commissionMonthBasis: text("commission_month_basis").notNull().default("ad"),
  // migration 050 (owner, 2026-12-08): a booking stays due for check-in until this time (Nepal) on the day after its arrival
  arrivalsDueUntil: text("arrivals_due_until").notNull().default("12:00"),
  // Build 17 (migration 069): Sulimha's app invoices count from this day (IRD's permission); before it they are test and
  // Sulimha's sales are its paper invoices. The admin's; empty until set.
  sulimhaGoLiveDate: date("sulimha_go_live_date"),
  sulimhaVatRegisteredOn: date("sulimha_vat_registered_on"), // 070: the first VAT return starts on it
  updatedBy: text("updated_by"),
  updatedAt: timestamp("updated_at"),
});

// 3f (migration 019): the history of a stay. Insert-only: a trigger refuses UPDATE and DELETE. Each row is written in the
// same transaction as the change it records.
export const STAY_EVENTS = ["opened", "edited", "closed", "cancelled", "order_charged", "order_moved_out", "order_moved_in", "order_cancelled", "order_credited", "bill_printed", "guest_unarchived"] as const;
export const stayEventsTable = pgTable("stay_events", {
  id: serial("id").primaryKey(),
  stayId: integer("stay_id").notNull(),
  event: text("event").notNull(),
  detail: jsonb("detail").notNull().default({}),
  userName: text("user_name").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({
  byStay: index("stay_events_stay_idx").on(t.stayId, t.id),
}));

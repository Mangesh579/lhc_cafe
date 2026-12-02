// Step 10 H1 (docs/specs/step10-hotel.md v2, migration 032): Sulimha Durbar reservations, the room calendar, housekeeping
// and the USD rate. Nothing here touches the ledger, invoices or VAT.
import { pgTable, serial, integer, text, boolean, date, timestamp, numeric, uniqueIndex, jsonb, index } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const hotelRoomTypesTable = pgTable("hotel_room_types", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  pax: integer("pax").notNull().default(2),
  sortOrder: integer("sort_order").notNull().default(0),
  active: boolean("active").notNull().default(true),
}, (t) => ({ byName: uniqueIndex("hotel_room_types_name_idx").on(t.name) }));

// One row per room table. status: ready | occupied | dirty | cleaning | cleaned | out_of_order. No row = Ready.
export const HOTEL_ROOM_STATUSES = ["ready", "occupied", "dirty", "cleaning", "cleaned", "out_of_order"] as const;
export const hotelRoomsTable = pgTable("hotel_rooms", {
  tableId: integer("table_id").primaryKey(),
  roomTypeId: integer("room_type_id"),
  status: text("status").notNull().default("ready"),
  prevStatus: text("prev_status"),
  statusBy: text("status_by"),
  statusAt: timestamp("status_at"),
});

// Insert-only (a trigger refuses UPDATE and DELETE)
export const hotelRoomStatusLogTable = pgTable("hotel_room_status_log", {
  id: serial("id").primaryKey(),
  tableId: integer("table_id").notNull(),
  fromStatus: text("from_status"),
  toStatus: text("to_status").notNull(),
  reason: text("reason"),
  userName: text("user_name").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({ byRoom: index("hotel_room_status_log_room_idx").on(t.tableId, t.id) }));

export const hotelSeasonsTable = pgTable("hotel_seasons", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  fromDate: date("from_date").notNull(),
  toDate: date("to_date").notNull(),
});

export const hotelRatesTable = pgTable("hotel_rates", {
  id: serial("id").primaryKey(),
  roomTypeId: integer("room_type_id").notNull(),
  seasonId: integer("season_id"), // null = the base rate
  currency: text("currency").notNull().default("NPR"), // NPR | USD
  rate: numeric("rate", { precision: 12, scale: 2 }).notNull(),
  extraBedRate: numeric("extra_bed_rate", { precision: 12, scale: 2 }),
  includesVat: boolean("includes_vat").notNull().default(true),
  updatedBy: text("updated_by"),
  updatedAt: timestamp("updated_at"),
}, (t) => ({ one: uniqueIndex("hotel_rates_one_idx").on(t.roomTypeId, sql`coalesce(${t.seasonId}, 0)`, t.currency) }));

// An OTA or an agency is a channel row, never an LHC customer (spec 4.4)
export const hotelChannelsTable = pgTable("hotel_channels", {
  id: serial("id").primaryKey(),
  code: text("code").notNull(),
  name: text("name").notNull(),
  kind: text("kind").notNull(), // direct | walk_in | ota | agency
  collectModel: text("collect_model").notNull().default("hotel_collects"), // ota_collects | hotel_collects
  commissionPct: numeric("commission_pct", { precision: 5, scale: 2 }),
  active: boolean("active").notNull().default(true),
}, (t) => ({ byCode: uniqueIndex("hotel_channels_code_idx").on(t.code) }));

export const hotelChannelRoomMapTable = pgTable("hotel_channel_room_map", {
  id: serial("id").primaryKey(),
  channelId: integer("channel_id").notNull(),
  platformRoomName: text("platform_room_name").notNull(),
  roomTypeId: integer("room_type_id").notNull(),
}, (t) => ({ one: uniqueIndex("hotel_channel_room_map_one_idx").on(t.channelId, sql`lower(${t.platformRoomName})`) }));

// status: confirmed | checked_in | checked_out | cancelled | no_show
export const hotelReservationsTable = pgTable("hotel_reservations", {
  id: serial("id").primaryKey(),
  tableId: integer("table_id").notNull(),
  customerId: integer("customer_id").notNull(), // the guest (loyalty_customers, kind hotel_guest or member)
  channelId: integer("channel_id").notNull(),
  bookingRef: text("booking_ref"),
  platformRoomName: text("platform_room_name"),
  collectModel: text("collect_model").notNull().default("hotel_collects"),
  commissionPct: numeric("commission_pct", { precision: 5, scale: 2 }),
  arrival: date("arrival").notNull(),
  departure: date("departure").notNull(),
  adults: integer("adults").notNull().default(1),
  children: integer("children").notNull().default(0),
  extraBed: boolean("extra_bed").notNull().default(false),
  breakfastIncluded: boolean("breakfast_included").notNull().default(true),
  currency: text("currency").notNull().default("NPR"),
  status: text("status").notNull().default("confirmed"),
  stayId: integer("stay_id"),
  notes: text("notes"),
  cancelReason: text("cancel_reason"),
  backfilled: boolean("backfilled").notNull().default(false),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedBy: text("updated_by"),
  updatedAt: timestamp("updated_at"),
}, (t) => ({
  ref: uniqueIndex("hotel_reservations_ref_idx").on(t.channelId, t.bookingRef).where(sql`booking_ref IS NOT NULL`),
  byDates: index("hotel_reservations_dates_idx").on(t.arrival, t.departure),
  byStay: index("hotel_reservations_stay_idx").on(t.stayId),
}));

// Insert-only (a trigger refuses UPDATE and DELETE)
export const hotelReservationEventsTable = pgTable("hotel_reservation_events", {
  id: serial("id").primaryKey(),
  reservationId: integer("reservation_id").notNull(),
  event: text("event").notNull(),
  detail: jsonb("detail").notNull().default({}),
  userName: text("user_name").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({ byRes: index("hotel_reservation_events_res_idx").on(t.reservationId, t.id) }));

export const hotelRoomBlocksTable = pgTable("hotel_room_blocks", {
  id: serial("id").primaryKey(),
  tableId: integer("table_id").notNull(),
  fromDate: date("from_date").notNull(),
  toDate: date("to_date").notNull(), // the first free night (exclusive)
  reason: text("reason").notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  releasedBy: text("released_by"),
  releasedAt: timestamp("released_at"),
});

// One row per room per night: the unique index refuses a double booking (spec 4.2)
export const hotelRoomNightsTable = pgTable("hotel_room_nights", {
  id: serial("id").primaryKey(),
  tableId: integer("table_id").notNull(),
  night: date("night").notNull(),
  kind: text("kind").notNull(), // reservation | block
  reservationId: integer("reservation_id"),
  blockId: integer("block_id"),
  rate: numeric("rate", { precision: 12, scale: 2 }),
  currency: text("currency"),
  includesVat: boolean("includes_vat"),
}, (t) => ({
  one: uniqueIndex("hotel_room_nights_one_idx").on(t.tableId, t.night),
  byRes: index("hotel_room_nights_res_idx").on(t.reservationId),
}));

// The NRB rate per day (per 1 unit of the currency). source: nrb | manual
export const fxRatesTable = pgTable("fx_rates", {
  id: serial("id").primaryKey(),
  currency: text("currency").notNull(),
  day: date("day").notNull(),
  buy: numeric("buy", { precision: 12, scale: 4 }),
  sell: numeric("sell", { precision: 12, scale: 4 }).notNull(),
  source: text("source").notNull(),
  reason: text("reason"),
  enteredBy: text("entered_by"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({ one: uniqueIndex("fx_rates_one_idx").on(t.currency, t.day) }));

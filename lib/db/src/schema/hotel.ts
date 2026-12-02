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
  // step 10 H2a (migration 034): optional on the folio; at check-in a foreign guest needs an ID type and number
  nationality: text("nationality"),
  idType: text("id_type"), // passport | citizenship | driving_licence | voter_id | other
  idNo: text("id_no"),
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

// ── Step 10 H2a (spec v3, migration 034): Sulimha's folio, payments, invoices and credit notes. No ledger row. ──
// The admin's list of extra charges (pickup, laundry, extra bed, late check-out...): amounts in NPR, final prices
export const hotelChargeItemsTable = pgTable("hotel_charge_items", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  includesVat: boolean("includes_vat").notNull().default(true),
  active: boolean("active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
}, (t) => ({ byName: uniqueIndex("hotel_charge_items_name_idx").on(t.name) }));

// Charges, discounts and corrections on a reservation's folio (room nights are read from hotel_room_nights). Insert-only: a
// mistake is reversed by a new line (reverses_id) with a reason. kind: charge | discount | correction
export const hotelFolioLinesTable = pgTable("hotel_folio_lines", {
  id: serial("id").primaryKey(),
  reservationId: integer("reservation_id").notNull(),
  day: date("day").notNull(),
  kind: text("kind").notNull(),
  chargeItemId: integer("charge_item_id"),
  description: text("description").notNull(),
  quantity: numeric("quantity", { precision: 10, scale: 2 }).notNull().default("1"),
  unitAmount: numeric("unit_amount", { precision: 12, scale: 2 }).notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(), // NPR, negative for a discount or a reversal
  includesVat: boolean("includes_vat").notNull().default(true),
  reversesId: integer("reverses_id"),
  reason: text("reason"),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({ byRes: index("hotel_folio_lines_res_idx").on(t.reservationId), oneReversal: uniqueIndex("hotel_folio_lines_reverses_idx").on(t.reversesId).where(sql`reverses_id IS NOT NULL`) }));

// Money in and out of Sulimha for a reservation (never LHC's drawer). kind: deposit | payment | refund | forfeit.
// mode: cash | nabil_pos | hbl_pos | nabil_qr | hbl_qr | bank_transfer (+ bank nabil | hbl) | ota_collect | agency_credit
// (the last two are owed by the platform, channel_id). Only the void fields may ever change (a trigger).
export const HOTEL_PAY_MODES = ["cash", "nabil_pos", "hbl_pos", "nabil_qr", "hbl_qr", "bank_transfer", "ota_collect", "agency_credit"] as const;
export const hotelPaymentsTable = pgTable("hotel_payments", {
  id: serial("id").primaryKey(),
  receiptNo: text("receipt_no"),
  reservationId: integer("reservation_id").notNull(),
  kind: text("kind").notNull(),
  mode: text("mode"),
  bank: text("bank"),
  channelId: integer("channel_id"),
  day: date("day").notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(), // NPR, always positive; the kind gives the direction
  usdAmount: numeric("usd_amount", { precision: 12, scale: 2 }),
  reference: text("reference"),
  reason: text("reason"),
  status: text("status").notNull().default("active"), // active | void
  voidReason: text("void_reason"),
  voidedBy: text("voided_by"),
  voidedAt: timestamp("voided_at"),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({ byRes: index("hotel_payments_res_idx").on(t.reservationId), receipt: uniqueIndex("hotel_payments_receipt_idx").on(t.receiptNo).where(sql`receipt_no IS NOT NULL`) }));

// Sulimha's invoice: kind invoice (before Sulimha's VAT date, SD-) | tax_invoice (from it, SD-TI-). Insert-only: a mistake is a
// credit note. Amounts in NPR; the USD rate (NRB selling, invoice date) is frozen for information.
export const hotelInvoicesTable = pgTable("hotel_invoices", {
  id: serial("id").primaryKey(),
  invoiceNo: text("invoice_no").notNull(),
  kind: text("kind").notNull(),
  reservationId: integer("reservation_id").notNull(),
  stayId: integer("stay_id"),
  invoiceDate: date("invoice_date").notNull(),
  buyerName: text("buyer_name").notNull(),
  buyerPan: text("buyer_pan"),
  buyerAddress: text("buyer_address"),
  sellerName: text("seller_name").notNull(),
  sellerAddress: text("seller_address").notNull(),
  sellerPan: text("seller_pan").notNull(),
  channelName: text("channel_name"),
  bookingRef: text("booking_ref"),
  room: text("room"),
  arrival: date("arrival"),
  departure: date("departure"),
  net: numeric("net", { precision: 12, scale: 2 }).notNull(),
  vat: numeric("vat", { precision: 12, scale: 2 }).notNull(),
  total: numeric("total", { precision: 12, scale: 2 }).notNull(),
  usdRate: numeric("usd_rate", { precision: 12, scale: 4 }),
  usdRateDay: date("usd_rate_day"),
  usdTotal: numeric("usd_total", { precision: 12, scale: 2 }),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({ no: uniqueIndex("hotel_invoices_no_idx").on(t.invoiceNo), byRes: index("hotel_invoices_res_idx").on(t.reservationId), byDate: index("hotel_invoices_date_idx").on(t.invoiceDate) }));

// kind: night | charge | discount. amount = the final line total in NPR (with VAT); net + vat = amount
export const hotelInvoiceLinesTable = pgTable("hotel_invoice_lines", {
  id: serial("id").primaryKey(),
  invoiceId: integer("invoice_id").notNull(),
  kind: text("kind").notNull(),
  night: date("night"),
  folioLineId: integer("folio_line_id"),
  description: text("description").notNull(),
  quantity: numeric("quantity", { precision: 10, scale: 2 }).notNull().default("1"),
  currency: text("currency").notNull().default("NPR"),
  foreignAmount: numeric("foreign_amount", { precision: 12, scale: 2 }), // the USD rate of a USD night
  includesVat: boolean("includes_vat").notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  net: numeric("net", { precision: 12, scale: 2 }).notNull(),
  vat: numeric("vat", { precision: 12, scale: 2 }).notNull(),
}, (t) => ({ byInv: index("hotel_invoice_lines_inv_idx").on(t.invoiceId) }));

// SD-CN-: a credit (part or whole) of an invoice's lines. Insert-only. kind: part | cancel (everything left is credited)
export const hotelCreditNotesTable = pgTable("hotel_credit_notes", {
  id: serial("id").primaryKey(),
  noteNo: text("note_no").notNull(),
  invoiceId: integer("invoice_id").notNull(),
  noteDate: date("note_date").notNull(),
  kind: text("kind").notNull(),
  reason: text("reason").notNull(),
  net: numeric("net", { precision: 12, scale: 2 }).notNull(),
  vat: numeric("vat", { precision: 12, scale: 2 }).notNull(),
  total: numeric("total", { precision: 12, scale: 2 }).notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({ no: uniqueIndex("hotel_credit_notes_no_idx").on(t.noteNo), byInv: index("hotel_credit_notes_inv_idx").on(t.invoiceId) }));

export const hotelCreditNoteLinesTable = pgTable("hotel_credit_note_lines", {
  id: serial("id").primaryKey(),
  noteId: integer("note_id").notNull(),
  invoiceLineId: integer("invoice_line_id").notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  net: numeric("net", { precision: 12, scale: 2 }).notNull(),
  vat: numeric("vat", { precision: 12, scale: 2 }).notNull(),
}, (t) => ({ byLine: index("hotel_credit_note_lines_line_idx").on(t.invoiceLineId) }));

// Every print of a Sulimha document. copy_no 0 = the original; 1, 2... = "COPY OF ORIGINAL - n". Insert-only.
// doc_type: invoice | credit_note | receipt | statement
export const hotelPrintLogTable = pgTable("hotel_print_log", {
  id: serial("id").primaryKey(),
  docType: text("doc_type").notNull(),
  docId: integer("doc_id").notNull(),
  copyNo: integer("copy_no").notNull(),
  reason: text("reason"),
  printedBy: text("printed_by").notNull(),
  printedAt: timestamp("printed_at").notNull().defaultNow(),
}, (t) => ({ one: uniqueIndex("hotel_print_log_copy_idx").on(t.docType, t.docId, t.copyNo) }));

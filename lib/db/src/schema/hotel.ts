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
  active: boolean("active").notNull().default(true), // migration 056: a rate is deactivated, not deleted
  deactivatedBy: text("deactivated_by"),
  deactivatedAt: timestamp("deactivated_at"),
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
  active: boolean("active").notNull().default(true), // migration 056: deactivated, not deleted
  deactivatedBy: text("deactivated_by"),
  deactivatedAt: timestamp("deactivated_at"),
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
  // step 10 H4 (migration 038): a booking imported from a platform's calendar is "to complete" until reception gives the guest
  source: text("source").notNull().default("app"), // app | ical
  toComplete: boolean("to_complete").notNull().default(false),
  icalEventId: integer("ical_event_id"),
  platformAlert: text("platform_alert"), // "Cancelled on the platform?" or the platform's new dates, until Keep or Cancel
  platformAlertAt: timestamp("platform_alert_at"),
  // migration 039: a free-text note on the room, shown on Today and Housekeeping
  roomNote: text("room_note"),
  roomNoteBy: text("room_note_by"),
  roomNoteAt: timestamp("room_note_at"),
  // migration 040: a booking imported from the owner's sheet (source 'import')
  importBatchId: integer("import_batch_id"),
  importRow: integer("import_row"),
  groupRef: text("group_ref"),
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
  icalEventId: integer("ical_event_id"), // H4: a platform hold (an unrecognised calendar event)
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
  reservationId: integer("reservation_id"), // migration 051: NULL for a counter sale's payment (invoice_id set instead)
  invoiceId: integer("invoice_id"),
  kind: text("kind").notNull(),
  mode: text("mode"),
  bank: text("bank"),
  channelId: integer("channel_id"),
  day: date("day").notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(), // NPR, always positive; the kind gives the direction
  usdAmount: numeric("usd_amount", { precision: 12, scale: 2 }),
  reference: text("reference"),
  reason: text("reason"),
  // migration 044: who owes a deferred payment (OTA collect, agency credit, on account) and when it is due
  payerKind: text("payer_kind"), // guest | ota | agency | company | other
  payerName: text("payer_name"),
  dueDay: date("due_day"),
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
  reservationId: integer("reservation_id"), // migration 051: NULL for a counter sale (no booking)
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

// Every print of a Sulimha document. copy_no 0 = the original; 1, 2... = "Copy of Original (n)". Insert-only.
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

// ── Step 10 H4 (spec v4 section 10a, migration 038): iCal calendar sync per room and platform ──
// One secret export link per room and platform: only the token's SHA-256 and its last 4 characters are kept
export const hotelIcalExportsTable = pgTable("hotel_ical_exports", {
  id: serial("id").primaryKey(),
  tableId: integer("table_id").notNull(),
  channelId: integer("channel_id").notNull(),
  tokenHash: text("token_hash").notNull(),
  tokenHint: text("token_hint").notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  revokedBy: text("revoked_by"),
  revokedAt: timestamp("revoked_at"),
  lastReadAt: timestamp("last_read_at"),
  readCount: integer("read_count").notNull().default(0),
}, (t) => ({ token: uniqueIndex("hotel_ical_exports_token_idx").on(t.tokenHash), live: uniqueIndex("hotel_ical_exports_live_idx").on(t.tableId, t.channelId).where(sql`revoked_at IS NULL`) }));

// One import link per room and platform. The URL is a secret (never logged; the screen shows the host).
// unrecognised: hold (default: the nights are held for reception to check) | log
export const hotelIcalFeedsTable = pgTable("hotel_ical_feeds", {
  id: serial("id").primaryKey(),
  tableId: integer("table_id").notNull(),
  channelId: integer("channel_id").notNull(),
  url: text("url").notNull(),
  urlHost: text("url_host").notNull(),
  unrecognised: text("unrecognised").notNull().default("hold"),
  active: boolean("active").notNull().default(true),
  etag: text("etag"),
  lastModified: text("last_modified"),
  lastFetchAt: timestamp("last_fetch_at"),
  lastOkAt: timestamp("last_ok_at"),
  lastError: text("last_error"),
  failures: integer("failures").notNull().default(0),
  failingSince: timestamp("failing_since"),
  alertedAt: timestamp("alerted_at"),
  nextFetchAt: timestamp("next_fetch_at").notNull().defaultNow(),
  eventCount: integer("event_count"),
  windowTo: date("window_to"),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedBy: text("updated_by"),
  updatedAt: timestamp("updated_at"),
}, (t) => ({ one: uniqueIndex("hotel_ical_feeds_one_idx").on(t.tableId, t.channelId), due: index("hotel_ical_feeds_due_idx").on(t.nextFetchAt).where(sql`active`) }));

// kind: booking | block | rule | echo. status: active | missing | gone | ignored
export const hotelIcalEventsTable = pgTable("hotel_ical_events", {
  id: serial("id").primaryKey(),
  feedId: integer("feed_id").notNull(),
  uid: text("uid").notNull(),
  summary: text("summary"),
  description: text("description"),
  startDate: date("start_date").notNull(),
  endDate: date("end_date").notNull(), // the first free night (exclusive), as in iCal
  kind: text("kind").notNull(),
  platformRef: text("platform_ref"),
  status: text("status").notNull().default("active"),
  missed: integer("missed").notNull().default(0),
  reservationId: integer("reservation_id"),
  blockId: integer("block_id"),
  firstSeenAt: timestamp("first_seen_at").notNull().defaultNow(),
  lastSeenAt: timestamp("last_seen_at").notNull().defaultNow(),
  goneAt: timestamp("gone_at"),
  ignoredBy: text("ignored_by"),
  ignoredAt: timestamp("ignored_at"),
}, (t) => ({ uid: uniqueIndex("hotel_ical_events_uid_idx").on(t.feedId, t.uid) }));

// A night a platform sold that something else already held (a double booking): never dropped, until resolved with a note
export const hotelIcalConflictsTable = pgTable("hotel_ical_conflicts", {
  id: serial("id").primaryKey(),
  tableId: integer("table_id").notNull(),
  night: date("night").notNull(),
  eventId: integer("event_id").notNull(),
  heldBy: text("held_by").notNull(),
  heldReservationId: integer("held_reservation_id"),
  heldBlockId: integer("held_block_id"),
  foundAt: timestamp("found_at").notNull().defaultNow(),
  emailedAt: timestamp("emailed_at"),
  resolvedBy: text("resolved_by"),
  resolvedAt: timestamp("resolved_at"),
  note: text("note"),
}, (t) => ({ one: uniqueIndex("hotel_ical_conflicts_one_idx").on(t.eventId, t.night), open: index("hotel_ical_conflicts_open_idx").on(t.foundAt).where(sql`resolved_at IS NULL`) }));

// Migration 039: room service and amenities for an in-house stay. kind: room_service (café menu: an LHC order charged to the
// room, information only on the folio) | charge (a Sulimha charge item: a folio line when delivered) | amenity (the room goes
// Dirty; the note is on the housekeeping list). status: requested | delivered | cancelled
export const hotelServiceRequestsTable = pgTable("hotel_service_requests", {
  id: serial("id").primaryKey(),
  reservationId: integer("reservation_id").notNull(),
  tableId: integer("table_id").notNull(),
  kind: text("kind").notNull(),
  item: text("item").notNull(),
  quantity: numeric("quantity", { precision: 10, scale: 2 }).notNull().default("1"),
  chargeItemId: integer("charge_item_id"),
  note: text("note"),
  requestedBy: text("requested_by").notNull(),
  status: text("status").notNull().default("requested"),
  orderId: integer("order_id"),
  folioLineId: integer("folio_line_id"),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  doneBy: text("done_by"),
  doneAt: timestamp("done_at"),
  cancelReason: text("cancel_reason"),
}, (t) => ({ byRes: index("hotel_service_requests_res_idx").on(t.reservationId, t.id), open: index("hotel_service_requests_open_idx").on(t.createdAt).where(sql`status = 'requested'`) }));

// Migration 040: the reservation sheet import (admin). A batch keeps the parsed rows as a draft until confirmed.
export const hotelImportBatchesTable = pgTable("hotel_import_batches", {
  id: serial("id").primaryKey(),
  fileName: text("file_name").notNull(),
  fileSha256: text("file_sha256").notNull(),
  sheet: text("sheet").notNull(),
  startRow: integer("start_row").notNull(),
  columns: jsonb("columns").notNull(),
  rows: jsonb("rows").notNull(),
  overrides: jsonb("overrides").notNull().default({}),
  status: text("status").notNull().default("draft"), // draft | confirmed
  result: jsonb("result"),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  confirmedBy: text("confirmed_by"),
  confirmedAt: timestamp("confirmed_at"),
});
export const hotelImportMappingsTable = pgTable("hotel_import_mappings", {
  id: serial("id").primaryKey(),
  kind: text("kind").notNull(), // room | platform
  sourceText: text("source_text").notNull(),
  target: jsonb("target").notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedBy: text("updated_by"),
  updatedAt: timestamp("updated_at"),
}, (t) => ({ one: uniqueIndex("hotel_import_mappings_one_idx").on(t.kind, t.sourceText) }));

// Migration 044 (owner, 2026-12-06): money a platform or payer really paid, one line per booking, received in full or net of
// commission. Void only, with a reason. Nothing is posted until Sulimha's book (H2b).
export const hotelPlatformSettlementsTable = pgTable("hotel_platform_settlements", {
  id: serial("id").primaryKey(),
  channelId: integer("channel_id"),
  payerName: text("payer_name"),
  receivedAs: text("received_as").notNull(), // full | net
  bank: text("bank").notNull(), // nabil | hbl | cash
  day: date("day").notNull(),
  amountReceived: numeric("amount_received", { precision: 12, scale: 2 }).notNull(), // the NPR the bank received
  reference: text("reference"),
  // migration 045: the number (SD-ST-), and a payout in US dollars at NRB's selling rate of its day (another rate needs a reason);
  // fx_difference = amount_received less (booking amounts covered less commission deducted)
  settlementNo: text("settlement_no"),
  currency: text("currency").notNull().default("NPR"), // NPR | USD
  usdAmount: numeric("usd_amount", { precision: 12, scale: 2 }),
  usdRate: numeric("usd_rate", { precision: 10, scale: 4 }),
  usdRateDay: date("usd_rate_day"),
  usdRateReason: text("usd_rate_reason"),
  fxDifference: numeric("fx_difference", { precision: 12, scale: 2 }).notNull().default("0"),
  status: text("status").notNull().default("active"), // active | void
  voidReason: text("void_reason"),
  voidedBy: text("voided_by"),
  voidedAt: timestamp("voided_at"),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({ byChannel: index("hotel_platform_settlements_channel_idx").on(t.channelId, t.day) }));

export const hotelPlatformSettlementLinesTable = pgTable("hotel_platform_settlement_lines", {
  id: serial("id").primaryKey(),
  settlementId: integer("settlement_id").notNull(),
  reservationId: integer("reservation_id").notNull(),
  bookingAmount: numeric("booking_amount", { precision: 12, scale: 2 }).notNull(),
  commissionDeducted: numeric("commission_deducted", { precision: 12, scale: 2 }).notNull().default("0"),
}, (t) => ({ one: uniqueIndex("hotel_platform_settlement_lines_one").on(t.settlementId, t.reservationId), byRes: index("hotel_platform_settlement_lines_res_idx").on(t.reservationId) }));

// One commission line per booking: due on the 15th of the month after check-out. open -> paid, or void with a reason.
export const hotelCommissionsTable = pgTable("hotel_commissions", {
  id: serial("id").primaryKey(),
  reservationId: integer("reservation_id").notNull(),
  channelId: integer("channel_id").notNull(),
  settlementId: integer("settlement_id"),
  month: text("month").notNull(), // YYYY-MM of check-out (AD by default)
  pct: numeric("pct", { precision: 5, scale: 2 }),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  overrideReason: text("override_reason"),
  mode: text("mode").notNull(), // full_pay_bill_later | deducted
  dueDay: date("due_day").notNull(),
  status: text("status").notNull().default("open"), // open | paid | void
  paidDay: date("paid_day"),
  paidBank: text("paid_bank"), // nabil | hbl | cash | third_party
  paidReference: text("paid_reference"),
  paidBy: text("paid_by"),
  paidAt: timestamp("paid_at"),
  // migration 045: the payment's number (SD-CP-), and a payment in US dollars (paid_npr = what left the bank)
  paymentNo: text("payment_no"),
  paidCurrency: text("paid_currency"),
  paidUsdAmount: numeric("paid_usd_amount", { precision: 12, scale: 2 }),
  paidUsdRate: numeric("paid_usd_rate", { precision: 10, scale: 4 }),
  paidUsdRateDay: date("paid_usd_rate_day"),
  paidUsdRateReason: text("paid_usd_rate_reason"),
  paidNpr: numeric("paid_npr", { precision: 12, scale: 2 }),
  paidFxDifference: numeric("paid_fx_difference", { precision: 12, scale: 2 }),
  voidReason: text("void_reason"),
  voidedBy: text("voided_by"),
  voidedAt: timestamp("voided_at"),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({ one: uniqueIndex("hotel_commissions_one_idx").on(t.reservationId).where(sql`status <> 'void'`), due: index("hotel_commissions_due_idx").on(t.status, t.dueDay) }));

// Migration 047: Sulimha's four devices settled to its bank (Dr bank + S7000 fee / Cr S125x or S127x); void only, with a reason
export const hotelDeviceSettlementsTable = pgTable("hotel_device_settlements", {
  id: serial("id").primaryKey(),
  settlementNo: text("settlement_no"),
  device: text("device").notNull(), // nabil_pos | hbl_pos | nabil_qr | hbl_qr
  salesDay: date("sales_day").notNull(),
  gross: numeric("gross", { precision: 12, scale: 2 }).notNull(),
  fee: numeric("fee", { precision: 12, scale: 2 }).notNull().default("0"),
  netReceived: numeric("net_received", { precision: 12, scale: 2 }).notNull(),
  bank: text("bank").notNull(), // nabil | hbl
  receivedDay: date("received_day").notNull(),
  reference: text("reference"),
  status: text("status").notNull().default("active"),
  voidReason: text("void_reason"),
  voidedBy: text("voided_by"),
  voidedAt: timestamp("voided_at"),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({ one: uniqueIndex("hotel_device_settlements_one_idx").on(t.device, t.salesDay).where(sql`status = 'active'`) }));

// Migration 047: the front-desk cash box counted at the end of a day; the difference posts to S7050
export const hotelCashCountsTable = pgTable("hotel_cash_counts", {
  id: serial("id").primaryKey(),
  day: date("day").notNull(),
  expected: numeric("expected", { precision: 12, scale: 2 }).notNull(),
  counted: numeric("counted", { precision: 12, scale: 2 }).notNull(),
  difference: numeric("difference", { precision: 12, scale: 2 }).notNull(),
  note: text("note"),
  status: text("status").notNull().default("active"),
  voidReason: text("void_reason"),
  voidedBy: text("voided_by"),
  voidedAt: timestamp("voided_at"),
  countedBy: text("counted_by").notNull(),
  countedAt: timestamp("counted_at").notNull().defaultNow(),
}, (t) => ({ one: uniqueIndex("hotel_cash_counts_one_idx").on(t.day).where(sql`status = 'active'`) }));

// Build 17 part 3 (migration 069): Sulimha's tax invoices and credit notes written on paper before the go-live date, one line
// each, in its sales register and VAT return with source "paper"; never in the SD-TI series, the IRD export or the series checks.
// Only a void may change a line (trigger); row history; no TRUNCATE.
export const sulimhaPaperInvoicesTable = pgTable("sulimha_paper_invoices", {
  id: serial("id").primaryKey(),
  kind: text("kind").notNull().default("invoice"), // invoice | credit_note
  paperNo: text("paper_no").notNull(),
  paperNoKey: text("paper_no_key").notNull(),
  invoiceDate: date("invoice_date").notNull(),
  againstNo: text("against_no"),
  buyerName: text("buyer_name").notNull(),
  buyerPan: text("buyer_pan"),
  taxable: numeric("taxable", { precision: 12, scale: 2 }).notNull().default("0"),
  nonTaxable: numeric("non_taxable", { precision: 12, scale: 2 }).notNull().default("0"),
  vat: numeric("vat", { precision: 12, scale: 2 }).notNull().default("0"),
  total: numeric("total", { precision: 12, scale: 2 }).notNull(),
  note: text("note"),
  status: text("status").notNull().default("active"),
  voidReason: text("void_reason"),
  voidedBy: text("voided_by"),
  voidedAt: timestamp("voided_at"),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  paymentMethod: text("payment_method"), // 084: how it was paid (lib/sulimhaPaper.ts PAPER_METHODS); empty before 084
}, (t) => ({
  oneNo: uniqueIndex("sulimha_paper_invoices_no_idx").on(t.kind, t.paperNoKey).where(sql`status = 'active'`),
  byDate: index("sulimha_paper_invoices_date_idx").on(t.invoiceDate),
}));

// Build 17 (migration 070): Sulimha's purchase book (VAT books only, never posted in this build) and its VAT return
export const sulimhaPurchaseBillsTable = pgTable("sulimha_purchase_bills", {
  id: serial("id").primaryKey(),
  kind: text("kind").notNull().default("bill"), // bill | debit_note
  againstId: integer("against_id"),
  replacesId: integer("replaces_id"), // 082: a corrected bill names the voided bill it replaces
  origin: text("origin").notNull().default("local"), // local | import
  supplierName: text("supplier_name").notNull(),
  supplierPan: text("supplier_pan"),
  billNo: text("bill_no").notNull(),
  billNoKey: text("bill_no_key").notNull(),
  customsNoticeNo: text("customs_notice_no"),
  billDate: date("bill_date").notNull(),
  claimYear: integer("claim_year").notNull(),
  claimMonth: integer("claim_month").notNull(),
  claimLate: boolean("claim_late").notNull().default(false),
  note: text("note"),
  status: text("status").notNull().default("active"),
  voidReason: text("void_reason"),
  voidedBy: text("voided_by"),
  voidedAt: timestamp("voided_at"),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({
  oneNo: uniqueIndex("sulimha_purchase_bills_no_idx").on(t.kind, sql`COALESCE(supplier_pan, lower(btrim(supplier_name)))`, t.billNoKey).where(sql`status = 'active'`),
  byDate: index("sulimha_purchase_bills_date_idx").on(t.billDate),
  byClaim: index("sulimha_purchase_bills_claim_idx").on(t.claimYear, t.claimMonth),
  oneReplacement: uniqueIndex("sulimha_purchase_bills_replaces_idx").on(t.replacesId).where(sql`replaces_id IS NOT NULL`),
}));
export const sulimhaPurchaseLinesTable = pgTable("sulimha_purchase_lines", {
  id: serial("id").primaryKey(),
  billId: integer("bill_id").notNull(),
  lineNo: integer("line_no").notNull(),
  description: text("description").notNull(),
  quantity: numeric("quantity", { precision: 12, scale: 3 }),
  unit: text("unit"),
  kind: text("kind").notNull(), // goods | services | capital | exempt | non_claimable
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  vat: numeric("vat", { precision: 12, scale: 2 }).notNull().default("0"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({ no: uniqueIndex("sulimha_purchase_lines_no").on(t.billId, t.lineNo) }));
export const sulimhaVatFilingsTable = pgTable("sulimha_vat_filings", {
  id: serial("id").primaryKey(),
  bsYear: integer("bs_year").notNull(),
  bsMonth: integer("bs_month").notNull(),
  filedOn: date("filed_on").notNull(),
  ackNo: text("ack_no").notNull(),
  amountPaid: numeric("amount_paid", { precision: 12, scale: 2 }).notNull(),
  outputVat: numeric("output_vat", { precision: 12, scale: 2 }).notNull(),
  inputVat: numeric("input_vat", { precision: 12, scale: 2 }).notNull(),
  creditIn: numeric("credit_in", { precision: 12, scale: 2 }).notNull(),
  payable: numeric("payable", { precision: 12, scale: 2 }).notNull(),
  carryOut: numeric("carry_out", { precision: 12, scale: 2 }).notNull(),
  filedBy: text("filed_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  // Build 21 (075): what the IRD portal adds to a late return, typed as shown (never calculated); amount paid = payable + these
  lateFee: numeric("late_fee", { precision: 14, scale: 2 }).default("0"),
  interest: numeric("interest", { precision: 14, scale: 2 }).default("0"),
  penalty: numeric("penalty", { precision: 14, scale: 2 }).default("0"),
  datePaid: date("date_paid"),
  paymentReference: text("payment_reference"),
  note: text("note"),
  paidFromNote: text("paid_from_note"), // a free-text note beside paidFrom; nothing posts
  // 080: void-only (active -> void once, with a reason); a corrected record is a new row that names the one it replaces
  status: text("status").notNull().default("active"), // active | void
  voidReason: text("void_reason"),
  voidedBy: text("voided_by"),
  voidedAt: timestamp("voided_at"),
  replacesId: integer("replaces_id"),
  replaceKind: text("replace_kind"), // record | amended (amended: a later build)
  paidFrom: text("paid_from"), // nabil | hbl | cash
  totals: jsonb("totals"), // by kind and rate, frozen at filing; null on filings made before 080
}, (t) => ({ month: uniqueIndex("sulimha_vat_filings_active_month").on(t.bsYear, t.bsMonth).where(sql`status = 'active'`),
  replaces: uniqueIndex("sulimha_vat_filings_replaces").on(t.replacesId).where(sql`replaces_id IS NOT NULL`) }));
export const sulimhaVatChecklistTable = pgTable("sulimha_vat_checklist", {
  id: serial("id").primaryKey(),
  bsYear: integer("bs_year").notNull(),
  bsMonth: integer("bs_month").notNull(),
  item: text("item").notNull(), // sales_uploaded | purchase_uploaded
  doneOn: date("done_on").notNull(),
  tickedBy: text("ticked_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({ item: uniqueIndex("sulimha_vat_checklist_item").on(t.bsYear, t.bsMonth, t.item) }));

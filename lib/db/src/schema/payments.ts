import { pgTable, serial, integer, text, numeric, timestamp, date, primaryKey, index, boolean } from "drizzle-orm/pg-core";

// One row per part of a settled bill. A bill paid half cash, half QR has two rows.
// mode: cash | nabil_qr | card_nabil | card_hbl | card_sulimha_nabil | card_sulimha_hbl | credit   (amounts always > 0)
// Orders settled before this table existed have no rows; readers fall back to orders.payment_method.
export const orderPaymentsTable = pgTable("order_payments", {
  id: serial("id").primaryKey(),
  orderId: integer("order_id").notNull(),
  mode: text("mode").notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  reference: text("reference"),
  paidAt: timestamp("paid_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy: text("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  byOrder: index("order_payments_order_idx").on(t.orderId),
  byPaidAt: index("order_payments_paid_at_idx").on(t.paidAt),
}));

// Migration 086: a payment's method corrected after the payment (Order Log), the amount never. Insert-only for the app role.
export const paymentMethodChangesTable = pgTable("payment_method_changes", {
  id: serial("id").primaryKey(),
  orderId: integer("order_id").notNull(),
  paymentId: integer("payment_id").notNull(), // order_payments.id; a bill from before that table gets its row with the change
  oldMethod: text("old_method").notNull(),
  newMethod: text("new_method").notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  taxInvoice: boolean("tax_invoice").notNull().default(false), // corrected while the admin's setting allowed it on tax invoices
  reason: text("reason").notNull(),
  requestId: text("request_id"),
  changedBy: text("changed_by").notNull(),
  changedAt: timestamp("changed_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  byOrder: index("payment_method_changes_order_idx").on(t.orderId),
  byChangedAt: index("payment_method_changes_changed_idx").on(t.changedAt),
}));

// G1 (migration 049): a card or QR part of a bill refunded on the machine (nets that machine's settlement of the refund
// day) or by bank transfer from LHC's bank. Insert-only. Cash parts stay with D1 (cash_movements).
export const cardRefundsTable = pgTable("card_refunds", {
  id: serial("id").primaryKey(),
  orderId: integer("order_id").notNull(),
  day: date("day").notNull(),
  kind: text("kind").notNull(), // cancel | credit
  mode: text("mode").notNull(), // card_nabil | card_hbl | nabil_qr | card_sulimha_nabil | card_sulimha_hbl
  method: text("method").notNull(), // machine | bank
  bankAccount: text("bank_account"), // nabil | hbl (method bank only)
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  reason: text("reason"),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({
  byOrder: index("card_refunds_order_idx").on(t.orderId),
  byDay: index("card_refunds_day_idx").on(t.day),
}));

// Receipt voucher (RV): money a credit customer pays against their receivable.
// mode: cash | nabil_qr | bank. Never deleted; voided with a reason.
export const customerReceiptsTable = pgTable("customer_receipts", {
  id: serial("id").primaryKey(),
  voucherNo: text("voucher_no").notNull().unique(),
  customerId: integer("customer_id").notNull(),
  receiptDate: date("receipt_date").notNull(),
  mode: text("mode").notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  reference: text("reference"),
  bankAccount: text("bank_account"), // a receipt "by bank": the bank it reached (nabil | hbl), step 3b
  notes: text("notes"),
  status: text("status").notNull().default("active"),
  voidReason: text("void_reason"),
  voidedBy: text("voided_by"),
  voidedAt: timestamp("voided_at", { withTimezone: true }),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  tdsAmount: numeric("tds_amount", { precision: 12, scale: 2 }).notNull().default("0"), // 5a: TDS the customer withheld (used from 5c)
  tdsReference: text("tds_reference"),
  tdsReferenceBy: text("tds_reference_by"), // 5c: who entered the certificate reference, and when (migration 022)
  tdsReferenceAt: timestamp("tds_reference_at", { withTimezone: true }),
  sulimhaAccount: text("sulimha_account"), // H2b slice 3 (migration 048): a receipt from Sulimha Durbar: which of its accounts paid

}, (t) => ({
  byCustomer: index("customer_receipts_customer_idx").on(t.customerId),
  byDate: index("customer_receipts_date_idx").on(t.receiptDate),
}));

// How much of a receipt settles which credit invoice. Part of a receipt may stay unallocated (an advance).
export const receiptAllocationsTable = pgTable("receipt_allocations", {
  id: serial("id").primaryKey(),
  receiptId: integer("receipt_id").notNull(),
  orderId: integer("order_id").notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  createdBy: text("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  byReceipt: index("receipt_allocations_receipt_idx").on(t.receiptId),
  byOrder: index("receipt_allocations_order_idx").on(t.orderId),
}));

// Voucher numbering per type and Nepali fiscal year: RV-2082/83-00001. Prefix is editable.
export const voucherSequencesTable = pgTable("voucher_sequences", {
  voucherType: text("voucher_type").notNull(),
  fiscalYear: text("fiscal_year").notNull(),
  prefix: text("prefix").notNull(),
  lastNumber: integer("last_number").notNull().default(0),
}, (t) => ({
  pk: primaryKey({ columns: [t.voucherType, t.fiscalYear] }),
}));

// One row (id = 1): credit terms for every customer unless the customer has their own.
// default_credit_limit is blank (no limit warning) until the owner sets it; the limit only ever warns.
export const creditSettingsTable = pgTable("credit_settings", {
  id: integer("id").primaryKey(),
  defaultCreditDays: integer("default_credit_days").notNull().default(15),
  defaultCreditLimit: numeric("default_credit_limit", { precision: 12, scale: 2 }),
  updatedBy: text("updated_by"),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
});

// Customer credit note (CN) against a credit invoice: item-wise, lowers what the customer owes.
// Never deleted; voided with a reason. (Debit notes are supplier-side and come with purchases.)
export const creditNotesTable = pgTable("credit_notes", {
  id: serial("id").primaryKey(),
  noteNo: text("note_no").notNull().unique(),
  orderId: integer("order_id").notNull(),
  customerId: integer("customer_id").notNull(),
  noteDate: date("note_date").notNull(),
  reason: text("reason").notNull(),
  subtotal: numeric("subtotal", { precision: 12, scale: 2 }).notNull(),
  vatAmount: numeric("vat_amount", { precision: 12, scale: 2 }).notNull().default("0"),
  total: numeric("total", { precision: 12, scale: 2 }).notNull(),
  status: text("status").notNull().default("active"),
  voidReason: text("void_reason"),
  voidedBy: text("voided_by"),
  voidedAt: timestamp("voided_at", { withTimezone: true }),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  // note = item-wise; cancel = the whole invoice cancelled; reissue = moved to the right customer (reissuedOrderId is the new invoice)
  kind: text("kind").notNull().default("note"),
  stockRestored: boolean("stock_restored").notNull().default(false),
  reissuedOrderId: integer("reissued_order_id"),
}, (t) => ({
  byOrder: index("credit_notes_order_idx").on(t.orderId),
  byCustomer: index("credit_notes_customer_idx").on(t.customerId),
}));

export const creditNoteItemsTable = pgTable("credit_note_items", {
  id: serial("id").primaryKey(),
  noteId: integer("note_id").notNull(),
  orderItemId: integer("order_item_id").notNull(),
  description: text("description").notNull(),
  quantity: integer("quantity").notNull(),
  unitPrice: numeric("unit_price", { precision: 12, scale: 2 }).notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
}, (t) => ({
  byNote: index("credit_note_items_note_idx").on(t.noteId),
}));

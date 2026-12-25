import { pgTable, serial, integer, text, numeric, timestamp, date, boolean, index, uniqueIndex, jsonb } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

// Supplier master. PAN (the PAN/VAT number on their bills) is mandatory and unique: one supplier record per PAN.
// type: goods | service (service providers will drive TDS later; only stored for now).
export const suppliersTable = pgTable("suppliers", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  pan: text("pan").notNull(),
  address: text("address"),
  phone: text("phone"),
  contactPerson: text("contact_person"),
  creditDays: integer("credit_days").notNull().default(0),
  notes: text("notes"),
  supplierType: text("supplier_type").notNull().default("goods"),
  active: boolean("active").notNull().default(true),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedBy: text("updated_by"),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
  vatRegistered: boolean("vat_registered").notNull().default(false), // 5a: issues VAT bills (input VAT; the TDS rate)
  defaultTdsType: text("default_tds_type"),
}, (t) => ({
  onePan: uniqueIndex("suppliers_pan_idx").on(t.pan),
}));

// Which suppliers sell which ingredient; at most one preferred supplier per ingredient
export const ingredientSuppliersTable = pgTable("ingredient_suppliers", {
  id: serial("id").primaryKey(),
  inventoryItemId: integer("inventory_item_id").notNull(),
  supplierId: integer("supplier_id").notNull(),
  isPreferred: boolean("is_preferred").notNull().default(false),
  createdBy: text("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  onePair: uniqueIndex("ingredient_suppliers_pair_idx").on(t.inventoryItemId, t.supplierId),
  onePreferred: uniqueIndex("ingredient_suppliers_preferred_idx").on(t.inventoryItemId).where(sql`is_preferred = true`),
  bySupplier: index("ingredient_suppliers_supplier_idx").on(t.supplierId),
}));

// Purchase bill (GRN). Immutable once saved; corrected by void (or a debit note, part C). Never deleted.
// terms: cash (paid at purchase, via drawer | cheque | online) or credit (payable until paid, due = bill date + credit days).
export const purchaseBillsTable = pgTable("purchase_bills", {
  id: serial("id").primaryKey(),
  pjNumber: text("pj_number").notNull(), // PJ-… for purchase bills, OB-… for opening bills, the CV number for a cash voucher
  // purchase: a GRN with stock lines | opening: an unpaid bill from before the opening-balance date (no lines, no stock, no expense)
  kind: text("kind").notNull().default("purchase"), // purchase | opening | cash_voucher (Build 13: no bill, paid from petty cash)
  supplierId: integer("supplier_id"), // empty only on a cash voucher bought from someone who is not a supplier (migration 064)
  supplierName: text("supplier_name").notNull(),
  supplierPan: text("supplier_pan").notNull(),
  billNumber: text("bill_number").notNull(),
  billNumberKey: text("bill_number_key").notNull(), // trimmed, lower case: for the duplicate check
  billDate: date("bill_date").notNull(),
  terms: text("terms").notNull(),
  paidVia: text("paid_via"),
  paymentReference: text("payment_reference"),
  paidFromAccount: text("paid_from_account"), // nabil | hbl: the bank account that paid a cheque or online bill (migration 006)
  creditDays: integer("credit_days").notNull().default(0),
  dueDate: date("due_date").notNull(),
  costMethod: text("cost_method").notNull().default("average"),
  subtotal: numeric("subtotal", { precision: 12, scale: 2 }).notNull(),
  vatAmount: numeric("vat_amount", { precision: 12, scale: 2 }).notNull().default("0"),
  total: numeric("total", { precision: 12, scale: 2 }).notNull(),
  notes: text("notes"),
  status: text("status").notNull().default("active"),
  voidReason: text("void_reason"),
  voidedBy: text("voided_by"),
  voidedAt: timestamp("voided_at", { withTimezone: true }),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  billType: text("bill_type").notNull().default("pan"), // 5a: pan | vat (a VAT bill's VAT goes to 1450 from the switch-on date, 5d)
  inputVatClaimed: boolean("input_vat_claimed").notNull().default(false), // 5d (migration 023): frozen when the bill is made
  // Build 13 (migration 064): a cash voucher (no bill). Where or from whom, who bought it, why there is no bill, the reason
  // required above the warning amount, and the accountant's monthly review
  cvFrom: text("cv_from"),
  cvBoughtBy: text("cv_bought_by"),
  cvReason: text("cv_reason"),
  cvReasonNote: text("cv_reason_note"),
  cvBigReason: text("cv_big_reason"),
  cvReviewedBy: text("cv_reviewed_by"),
  cvReviewedAt: timestamp("cv_reviewed_at", { withTimezone: true }),
  // Build 19 (migration 072): false = an old bill only recorded (stock was already counted): it posts the payable, expense,
  // VAT and registers as any bill but changes no stock, no cost per unit and no last-purchase fields, and writes no stock log
  addsToStock: boolean("adds_to_stock").notNull().default(true),
  // migration 076 (bill-corrections): items missing from a saved bill, added later ("Add missing items"): their own row, same
  // supplier bill number, linked to the bill; dated the bill's day while it is open and its VAT month not filed, else the day
  // they were added (accountant, 2026-12-24 (b): their VAT goes to that month's return). Left out of the duplicate check.
  parentBillId: integer("parent_bill_id"),
}, (t) => ({
  onePj: uniqueIndex("purchase_bills_pj_idx").on(t.pjNumber),
  noDuplicate: uniqueIndex("purchase_bills_no_duplicate_idx").on(t.supplierPan, t.billNumberKey).where(sql`status = 'active' AND parent_bill_id IS NULL`),
  bySupplier: index("purchase_bills_supplier_idx").on(t.supplierId),
  byDate: index("purchase_bills_date_idx").on(t.billDate),
}));

// One line per ingredient. The *_before / *_after values let a void undo the costing safely.
export const purchaseBillItemsTable = pgTable("purchase_bill_items", {
  id: serial("id").primaryKey(),
  billId: integer("bill_id").notNull(),
  inventoryItemId: integer("inventory_item_id").notNull(),
  itemName: text("item_name").notNull(),
  department: text("department").notNull(),
  quantity: numeric("quantity", { precision: 12, scale: 4 }).notNull(),
  unit: text("unit").notNull(),
  rate: numeric("rate", { precision: 12, scale: 4 }).notNull(), // per unit, before VAT
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(), // quantity x rate
  vatAmount: numeric("vat_amount", { precision: 12, scale: 2 }).notNull().default("0"),
  lineTotal: numeric("line_total", { precision: 12, scale: 2 }).notNull(), // amount + VAT (VAT is part of cost while not VAT registered)
  stockBefore: numeric("stock_before", { precision: 12, scale: 4 }).notNull(),
  stockAfter: numeric("stock_after", { precision: 12, scale: 4 }).notNull(),
  costBefore: numeric("cost_before", { precision: 12, scale: 4 }),
  costAfter: numeric("cost_after", { precision: 12, scale: 4 }).notNull(),
  setLastPurchase: boolean("set_last_purchase").notNull().default(true),
  lastPriceBefore: numeric("last_price_before", { precision: 12, scale: 2 }),
  lastQtyBefore: numeric("last_qty_before", { precision: 12, scale: 4 }),
  lastDateBefore: text("last_date_before"),
  lastSupplierBefore: text("last_supplier_before"),
  expenseId: integer("expense_id"),
  // migration 071: what was typed when the line was entered in packs (display only; quantity = pack_qty x pack_size)
  packQty: numeric("pack_qty", { precision: 12, scale: 4 }),
  packSize: numeric("pack_size", { precision: 12, scale: 4 }),
  packName: text("pack_name"),
  // migration 073 (Build 20): trimming waste when received. quantity and amount stay as billed; stock got quantity - waste_qty
  wasteQty: numeric("waste_qty", { precision: 12, scale: 4 }).notNull().default("0"),
  piecesCounted: integer("pieces_counted"),
  // migration 076: a line taken off by a correction keeps its row (price history, expenses and received waste point at it)
  // and names the correction; every reader of a bill's lines leaves replaced lines out
  replacedBy: integer("replaced_by"),
}, (t) => ({
  byBill: index("purchase_bill_items_bill_idx").on(t.billId),
  byItem: index("purchase_bill_items_item_idx").on(t.inventoryItemId),
}));

// migration 076 (owner's brief 2026-12-25, bill-corrections): every correction of a purchase bill or cash voucher and every
// "Add missing items", with the reason, who and when, and the bill as it was and as it became. Insert-only (app_role.sql),
// row history and the TRUNCATE guard; shown on the bill.
export const purchaseBillCorrectionsTable = pgTable("purchase_bill_corrections", {
  id: serial("id").primaryKey(),
  billId: integer("bill_id").notNull(),
  kind: text("kind").notNull(), // correction | addition
  additionBillId: integer("addition_bill_id"), // the addition's own row (kind addition)
  reason: text("reason").notNull(),
  before: jsonb("before"),
  after: jsonb("after").notNull(),
  paperTotal: numeric("paper_total", { precision: 12, scale: 2 }), // addition: the supplier's paper total, typed
  note: text("note"), // e.g. "dated 2026-12-25 because the bill's VAT return is filed; its VAT goes to Poush's return"
  madeBy: text("made_by").notNull(),
  madeAt: timestamp("made_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  byBill: index("purchase_bill_corrections_bill_idx").on(t.billId),
}));

// Price history: one row per bill line (ingredient and supplier). A voided bill's rows are marked void.
export const ingredientPriceHistoryTable = pgTable("ingredient_price_history", {
  id: serial("id").primaryKey(),
  inventoryItemId: integer("inventory_item_id").notNull(),
  supplierId: integer("supplier_id").notNull(),
  billId: integer("bill_id").notNull(),
  billItemId: integer("bill_item_id").notNull(),
  billDate: date("bill_date").notNull(),
  quantity: numeric("quantity", { precision: 12, scale: 4 }).notNull(),
  unit: text("unit").notNull(),
  rate: numeric("rate", { precision: 12, scale: 4 }).notNull(),
  landedUnitCost: numeric("landed_unit_cost", { precision: 12, scale: 4 }).notNull(), // (amount + VAT) / quantity
  returnedQuantity: numeric("returned_quantity", { precision: 12, scale: 4 }).notNull().default("0"), // by debit notes (part C)
  status: text("status").notNull().default("active"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  byItem: index("ingredient_price_history_item_idx").on(t.inventoryItemId, t.billDate),
}));

// One row (id = 1): the date supplier ledgers start from. Opening bills are dated on or before it.
export const payablesSettingsTable = pgTable("payables_settings", {
  id: integer("id").primaryKey(),
  openingDate: date("opening_date"),
  // Build 13 (migration 064): a cash voucher above cv_warn_amount warns and needs a reason; above cv_cost_limit a second warning
  cvWarnAmount: numeric("cv_warn_amount", { precision: 12, scale: 2 }).notNull().default("5000"),
  cvCostLimit: numeric("cv_cost_limit", { precision: 12, scale: 2 }).notNull().default("25000"),
  updatedBy: text("updated_by"),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
});

// Payment to a supplier: CV (cash from the drawer) or PV (cheque or online, from Nabil or HBL).
// Immutable; corrected by void with a reason. Never creates an expense: the bill's expense is the cost record.
// Money not allocated to bills is an advance to the supplier, allocatable later.
export const supplierPaymentsTable = pgTable("supplier_payments", {
  id: serial("id").primaryKey(),
  voucherNo: text("voucher_no").notNull(),
  voucherType: text("voucher_type").notNull(), // CV | PV
  supplierId: integer("supplier_id").notNull(),
  paymentDate: date("payment_date").notNull(),
  paidVia: text("paid_via").notNull(), // drawer | cheque | online
  paidFromAccount: text("paid_from_account"), // nabil | hbl for cheque and online
  reference: text("reference"),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  notes: text("notes"),
  status: text("status").notNull().default("active"),
  voidReason: text("void_reason"),
  voidedBy: text("voided_by"),
  voidedAt: timestamp("voided_at", { withTimezone: true }),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  tdsType: text("tds_type"), // 5a: TDS LHC withholds (used from 5b)
  tdsRate: numeric("tds_rate", { precision: 6, scale: 3 }),
  tdsAmount: numeric("tds_amount", { precision: 12, scale: 2 }).notNull().default("0"),
}, (t) => ({
  oneVoucher: uniqueIndex("supplier_payments_voucher_idx").on(t.voucherNo),
  bySupplier: index("supplier_payments_supplier_idx").on(t.supplierId),
  byDate: index("supplier_payments_date_idx").on(t.paymentDate),
}));

export const supplierPaymentAllocationsTable = pgTable("supplier_payment_allocations", {
  id: serial("id").primaryKey(),
  paymentId: integer("payment_id").notNull(),
  billId: integer("bill_id").notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  createdBy: text("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  byPayment: index("supplier_payment_allocations_payment_idx").on(t.paymentId),
  byBill: index("supplier_payment_allocations_bill_idx").on(t.billId),
}));

// Debit note (DN): an item-wise purchase return against one purchase bill. Lowers stock and what we owe the supplier.
// Applied first to its own bill; anything beyond what that bill still owes is a credit (advance) with the supplier.
// Immutable; corrected by void with a reason. Never deleted.
export const debitNotesTable = pgTable("debit_notes", {
  id: serial("id").primaryKey(),
  noteNo: text("note_no").notNull(),
  supplierId: integer("supplier_id").notNull(),
  billId: integer("bill_id").notNull(),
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
}, (t) => ({
  oneNo: uniqueIndex("debit_notes_no_idx").on(t.noteNo),
  bySupplier: index("debit_notes_supplier_idx").on(t.supplierId),
  byBill: index("debit_notes_bill_idx").on(t.billId),
}));

export const debitNoteItemsTable = pgTable("debit_note_items", {
  id: serial("id").primaryKey(),
  debitNoteId: integer("debit_note_id").notNull(),
  billItemId: integer("bill_item_id").notNull(),
  inventoryItemId: integer("inventory_item_id").notNull(),
  itemName: text("item_name").notNull(),
  department: text("department").notNull(),
  quantity: numeric("quantity", { precision: 12, scale: 4 }).notNull(),
  unit: text("unit").notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(), // before VAT
  vatAmount: numeric("vat_amount", { precision: 12, scale: 2 }).notNull().default("0"),
  lineTotal: numeric("line_total", { precision: 12, scale: 2 }).notNull(),
  reason: text("reason"),
  stockBefore: numeric("stock_before", { precision: 12, scale: 4 }).notNull(),
  stockAfter: numeric("stock_after", { precision: 12, scale: 4 }).notNull(),
  expenseId: integer("expense_id"),
}, (t) => ({
  byNote: index("debit_note_items_note_idx").on(t.debitNoteId),
  byBillItem: index("debit_note_items_bill_item_idx").on(t.billItemId),
}));

// How a debit note's value is set against bills (first its own bill; any rest is an advance, allocatable later)
export const debitNoteAllocationsTable = pgTable("debit_note_allocations", {
  id: serial("id").primaryKey(),
  debitNoteId: integer("debit_note_id").notNull(),
  billId: integer("bill_id").notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  createdBy: text("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  byNote: index("debit_note_allocations_note_idx").on(t.debitNoteId),
  byBill: index("debit_note_allocations_bill_idx").on(t.billId),
}));

// Migration 043: a purchase bill entered by the head chef or head barista, waiting for the admin, the accountant or a supervisor.
// Nothing is posted until it is approved; then the bill is made from body exactly as an ordinary purchase bill.
export const purchaseBillRequestsTable = pgTable("purchase_bill_requests", {
  id: serial("id").primaryKey(),
  body: jsonb("body").notNull(),
  supplierId: integer("supplier_id"), // empty on a cash voucher request with no supplier (migration 064)
  pan: text("pan").notNull(),
  billNumber: text("bill_number").notNull(),
  billNumberKey: text("bill_number_key").notNull(),
  billDate: date("bill_date").notNull(),
  total: numeric("total", { precision: 12, scale: 2 }).notNull(),
  department: text("department").notNull(),
  status: text("status").notNull().default("pending"), // pending | approved | rejected | cancelled
  submittedBy: text("submitted_by").notNull(),
  submittedAt: timestamp("submitted_at").notNull().defaultNow(),
  decidedBy: text("decided_by"),
  decidedAt: timestamp("decided_at"),
  decisionReason: text("decision_reason"),
  billId: integer("bill_id"),
});

// Step 6: the barista school (docs/specs/step6-course-fees.md, owner's answers 2026-11-28). Courses run in batches; a
// student (a customer of kind 'student', or any customer) is admitted to a batch with one fee invoice for the whole fee
// (FI-, plus TI- when taxable with VAT on) and instalments as due dates. Receipts are the existing customer receipts,
// set against fee invoices through fee_allocations. The income waits in 2350 and is earned into 4100 over the course (6b).
import { pgTable, serial, integer, text, boolean, date, timestamp, numeric, index, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const coursesTable = pgTable("courses", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  fee: numeric("fee", { precision: 12, scale: 2 }).notNull(),
  lengthDays: integer("length_days").notNull(),
  hours: integer("hours"),
  vatTreatment: text("vat_treatment").notNull().default("taxable"), // taxable | exempt (UNVERIFIED: the accountant confirms)
  active: boolean("active").notNull().default(true),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// Extra charges of a course (exam, certificate, kit): earned over the course, or at its end
export const courseChargesTable = pgTable("course_charges", {
  id: serial("id").primaryKey(),
  courseId: integer("course_id").notNull(),
  name: text("name").notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  earned: text("earned").notNull().default("end"), // course | end
  active: boolean("active").notNull().default(true),
});

export const courseBatchesTable = pgTable("course_batches", {
  id: serial("id").primaryKey(),
  courseId: integer("course_id").notNull(),
  name: text("name").notNull(),
  startDate: date("start_date").notNull(),
  endDate: date("end_date").notNull(),
  capacity: integer("capacity"),
  trainer: text("trainer"),
  status: text("status").notNull().default("planned"), // planned | running | finished | cancelled
  datesNote: text("dates_note"), // the admin's reason when the dates changed after the start
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({ byCourse: index("course_batches_course_idx").on(t.courseId) }));

export const enrolmentsTable = pgTable("enrolments", {
  id: serial("id").primaryKey(),
  customerId: integer("customer_id").notNull(), // the student
  billToId: integer("bill_to_id").notNull(),     // who is invoiced: the student, or a sponsor
  batchId: integer("batch_id").notNull(),
  admittedOn: date("admitted_on").notNull(),
  standardFee: numeric("standard_fee", { precision: 12, scale: 2 }).notNull(),
  chargesTotal: numeric("charges_total", { precision: 12, scale: 2 }).notNull().default("0"),
  discount: numeric("discount", { precision: 12, scale: 2 }).notNull().default("0"),
  discountReason: text("discount_reason"),
  discountBy: text("discount_by"),
  netFee: numeric("net_fee", { precision: 12, scale: 2 }).notNull(), // before VAT
  status: text("status").notNull().default("admitted"), // admitted | withdrawn | completed | cancelled
  certificateNo: text("certificate_no"),
  certificateDate: date("certificate_date"),
  withdrawnOn: date("withdrawn_on"), // 6c (migration 028): the last day taught
  withdrawReason: text("withdraw_reason"),
  withdrawnBy: text("withdrawn_by"),
  completedBy: text("completed_by"),
  completedAt: timestamp("completed_at"),
  notes: text("notes"),
  admittedBy: text("admitted_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({ byCustomer: index("enrolments_customer_idx").on(t.customerId), byBatch: index("enrolments_batch_idx").on(t.batchId) }));

// The instalments: due dates only (they do not post); together they equal the invoice total
export const feeScheduleTable = pgTable("fee_schedule", {
  id: serial("id").primaryKey(),
  enrolmentId: integer("enrolment_id").notNull(),
  instalmentNo: integer("instalment_no").notNull(),
  dueDate: date("due_date").notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
}, (t) => ({ byEnrolment: index("fee_schedule_enrolment_idx").on(t.enrolmentId) }));

// The fee invoice: frozen when made (VAT, numbers), never recomputed from the settings
export const feeInvoicesTable = pgTable("fee_invoices", {
  id: serial("id").primaryKey(),
  invoiceNo: text("invoice_no").notNull().unique(),
  enrolmentId: integer("enrolment_id").notNull(),
  customerId: integer("customer_id").notNull(), // billed to
  invoiceDate: date("invoice_date").notNull(),
  vatTreatment: text("vat_treatment").notNull(),
  net: numeric("net", { precision: 12, scale: 2 }).notNull(),            // after the discount, before VAT
  taxable: numeric("taxable", { precision: 12, scale: 2 }).notNull().default("0"),
  nonTaxable: numeric("non_taxable", { precision: 12, scale: 2 }).notNull().default("0"),
  vatRate: numeric("vat_rate", { precision: 5, scale: 2 }),
  vatAmount: numeric("vat_amount", { precision: 12, scale: 2 }).notNull().default("0"),
  total: numeric("total", { precision: 12, scale: 2 }).notNull(),
  taxInvoiceNo: text("tax_invoice_no"),
  taxInvoiceAt: timestamp("tax_invoice_at"),
  status: text("status").notNull().default("active"),
  voidReason: text("void_reason"), // 6c: a void keeps its numbers (listed as cancelled)
  voidedBy: text("voided_by"),
  voidedAt: timestamp("voided_at"),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({
  byCustomer: index("fee_invoices_customer_idx").on(t.customerId),
  byTaxNo: uniqueIndex("fee_invoices_tax_invoice_no_key").on(t.taxInvoiceNo).where(sql`tax_invoice_no IS NOT NULL`),
}));

export const feeInvoiceLinesTable = pgTable("fee_invoice_lines", {
  id: serial("id").primaryKey(),
  invoiceId: integer("invoice_id").notNull(),
  kind: text("kind").notNull(), // course | charge | discount
  name: text("name").notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(), // a discount is negative
  earned: text("earned").notNull().default("course"), // course | end (6b)
});

// A receipt (customer_receipts) set against a fee invoice; the cafe's receipt_allocations is unchanged
export const feeAllocationsTable = pgTable("fee_allocations", {
  id: serial("id").primaryKey(),
  receiptId: integer("receipt_id").notNull(),
  feeInvoiceId: integer("fee_invoice_id").notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(), // 6c: negative = released by a credit note
  releasedByNoteId: integer("released_by_note_id"),
  createdBy: text("created_by"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({ byReceipt: index("fee_allocations_receipt_idx").on(t.receiptId), byInvoice: index("fee_allocations_invoice_idx").on(t.feeInvoiceId) }));

// 6c: a fee credit note (FC-): a withdrawal (the days not given), a cancel before the start (everything) or an adjustment
// (a discount after admission). part2350 is the unearned fee credited; part4100 earned days credited too.
export const feeCreditNotesTable = pgTable("fee_credit_notes", {
  id: serial("id").primaryKey(),
  noteNo: text("note_no").notNull().unique(),
  invoiceId: integer("invoice_id").notNull(),
  enrolmentId: integer("enrolment_id").notNull(),
  customerId: integer("customer_id").notNull(),
  noteDate: date("note_date").notNull(),
  kind: text("kind").notNull(), // withdrawal | cancel | adjustment
  fee: numeric("fee", { precision: 12, scale: 2 }).notNull(),
  vatAmount: numeric("vat_amount", { precision: 12, scale: 2 }).notNull().default("0"),
  total: numeric("total", { precision: 12, scale: 2 }).notNull(),
  part2350: numeric("part_2350", { precision: 12, scale: 2 }).notNull().default("0"),
  part4100: numeric("part_4100", { precision: 12, scale: 2 }).notNull().default("0"),
  defaultFee: numeric("default_fee", { precision: 12, scale: 2 }),
  reason: text("reason").notNull(),
  status: text("status").notNull().default("active"),
  voidReason: text("void_reason"),
  voidedBy: text("voided_by"),
  voidedAt: timestamp("voided_at"),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({ byInvoice: index("fee_credit_notes_invoice_idx").on(t.invoiceId), byCustomer: index("fee_credit_notes_customer_idx").on(t.customerId) }));

// 6c: a refund (RF-) of one receipt's unallocated money: from the drawer (with a CV number) or by cheque or bank
export const feeRefundsTable = pgTable("fee_refunds", {
  id: serial("id").primaryKey(),
  voucherNo: text("voucher_no").notNull().unique(),
  receiptId: integer("receipt_id").notNull(),
  customerId: integer("customer_id").notNull(),
  refundDate: date("refund_date").notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  paidVia: text("paid_via").notNull(), // drawer | cheque | online
  bankAccount: text("bank_account"),
  reference: text("reference"),
  cvNo: text("cv_no"),
  reason: text("reason").notNull(),
  status: text("status").notNull().default("active"),
  voidReason: text("void_reason"),
  voidedBy: text("voided_by"),
  voidedAt: timestamp("voided_at"),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({ byReceipt: index("fee_refunds_receipt_idx").on(t.receiptId), byCustomer: index("fee_refunds_customer_idx").on(t.customerId) }));

// Step 3a: chart of accounts and the double-entry journal (docs/specs/step3-ledger.md). Migration 013.
// Journal entries and lines are immutable (database triggers refuse UPDATE and DELETE) and every entry balances (a deferred
// constraint trigger checks it at commit). A mistake is put right by a reversing entry.
import { pgTable, serial, integer, text, boolean, date, timestamp, numeric, uniqueIndex, index, primaryKey } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

// Migration 046 (H2b slice 1): two businesses, two books in one ledger. Every ledger row has a book: 'lhc' (Legendary House
// Cafe) or 'sulimha' (Sulimha Durbar). The two are never added together; LHC's code hard-sets 'lhc', Sulimha's 'sulimha'.
export const ledgerBooksTable = pgTable("ledger_books", {
  code: text("code").primaryKey(), // lhc | sulimha
  name: text("name").notNull(),
});

export const accountsTable = pgTable("accounts", {
  code: text("code").primaryKey(), // e.g. "1100"; Sulimha's start with S ("S1100")
  book: text("book").notNull().default("lhc"),
  name: text("name").notNull(),
  type: text("type").notNull(), // asset | liability | equity | income | expense
  normalSide: text("normal_side").notNull(), // debit | credit
  parentCode: text("parent_code"),
  isHeader: boolean("is_header").notNull().default(false),
  isPostable: boolean("is_postable").notNull().default(true),
  active: boolean("active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  createdBy: text("created_by"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedBy: text("updated_by"),
  updatedAt: timestamp("updated_at"),
});

// Which account an Expenses-page category posts to (accountant confirms each; an unmapped category blocks posting)
export const expenseAccountMapTable = pgTable("expense_account_map", {
  category: text("category").primaryKey(),
  accountCode: text("account_code").notNull(),
  confirmedBy: text("confirmed_by"),
  confirmedAt: timestamp("confirmed_at"),
  updatedBy: text("updated_by"),
  updatedAt: timestamp("updated_at"),
});

export const journalEntriesTable = pgTable("journal_entries", {
  id: serial("id").primaryKey(),
  entryNo: text("entry_no").notNull(),
  voucherType: text("voucher_type").notNull(), // JV | OPEN (later RV, CV, PV, SJ, PJ ...)
  entryDate: date("entry_date").notNull(), // Nepal day
  fiscalYear: text("fiscal_year").notNull(),
  narration: text("narration").notNull(),
  sourceType: text("source_type"), // the document it was made from (null for an accountant JV)
  sourceId: integer("source_id"),
  sourceRef: text("source_ref"),
  kind: text("kind").notNull(), // post | reverse | opening | manual
  // A source posts as revision 1; after a late change it is reversed and re-posted as revision 2, and so on (principle 5)
  revision: integer("revision").notNull().default(1),
  reversesEntryId: integer("reverses_entry_id"),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  book: text("book").notNull().default("lhc"), // a line's account is always in its entry's book (trigger)
}, (t) => ({
  entryNo: uniqueIndex("journal_entries_no_idx").on(t.entryNo),
  onePostPerRevision: uniqueIndex("journal_entries_source_idx").on(t.book, t.sourceType, t.sourceId, t.revision).where(sql`source_type IS NOT NULL AND kind IN ('post', 'opening')`),
  reversedOnce: uniqueIndex("journal_entries_reverses_idx").on(t.reversesEntryId).where(sql`reverses_entry_id IS NOT NULL`),
  byDate: index("journal_entries_date_idx").on(t.entryDate),
  byBookDate: index("journal_entries_book_date_idx").on(t.book, t.entryDate),
}));

export const journalLinesTable = pgTable("journal_lines", {
  id: serial("id").primaryKey(),
  entryId: integer("entry_id").notNull(),
  lineNo: integer("line_no").notNull(),
  accountCode: text("account_code").notNull(),
  debit: numeric("debit", { precision: 14, scale: 2 }).notNull().default("0"),
  credit: numeric("credit", { precision: 14, scale: 2 }).notNull().default("0"),
  customerId: integer("customer_id"), // the receivables sub-ledger (1300)
  supplierId: integer("supplier_id"), // the payables sub-ledger (2100)
  employeeId: integer("employee_id"), // step 7: the staff sub-ledger (2300, 1350, 2250, 2330)
  channelId: integer("channel_id"), // migration 047: Sulimha's OTA / agency sub-ledger (S1310, S2150)
  memo: text("memo"),
}, (t) => ({
  byEntry: index("journal_lines_entry_idx").on(t.entryId),
  byAccount: index("journal_lines_account_idx").on(t.accountCode),
}));

// One row per book: id 1 = lhc (start Poush 1, 2083 BS = 2026-12-16, owner and accountant 2026-11-27; nothing before it
// posts), id 2 = sulimha (migration 046; start 1 Magh 2083 = 2027-01-15). The VAT and TDS columns are LHC's only.
export const ledgerSettingsTable = pgTable("ledger_settings", {
  id: integer("id").primaryKey(),
  book: text("book").notNull().default("lhc"),
  startDate: date("start_date").notNull(),
  lockAfterDays: integer("lock_after_days").notNull().default(3),
  openingStatus: text("opening_status").notNull().default("draft"), // draft (dummy) | confirmed
  openingEntryId: integer("opening_entry_id"),
  openingConfirmedBy: text("opening_confirmed_by"),
  openingConfirmedAt: timestamp("opening_confirmed_at"),
  // migration 014 added vat_enabled; 5a (migration 020) puts it in the schema with the switch-on date and the VAT number
  vatEnabled: boolean("vat_enabled").notNull().default(false),
  vatStartDate: date("vat_start_date"),
  vatNumber: text("vat_number"),
  tdsBase: text("tds_base").notNull().default("excl_vat"), // 5b (migration 021): excl_vat | incl_vat; the accountant confirms
  // migration 024: the default TDS rate customers withhold (a pre-fill on Record receipt only); null confirmation = UNVERIFIED
  tdsReceivableRate: numeric("tds_receivable_rate", { precision: 5, scale: 2 }).notNull().default("15.00"),
  tdsReceivableRateConfirmedBy: text("tds_receivable_rate_confirmed_by"),
  tdsReceivableRateConfirmedAt: timestamp("tds_receivable_rate_confirmed_at"),
  chartApprovedBy: text("chart_approved_by"), // migration 047: the accountant approved this book's chart (Sulimha's posting waits)
  chartApprovedAt: timestamp("chart_approved_at"),
  abbreviatedInvoiceLimit: numeric("abbreviated_invoice_limit", { precision: 12, scale: 2 }).notNull().default("10000"), // IRD (migration 033)
  // item-discounts (migration 079): a login without "Give item discounts" / "Give bill discounts" may give up to this % of the
  // line / of the bill; NULL = off (only holders discount)
  discountStaffLimitPct: numeric("discount_staff_limit_pct", { precision: 5, scale: 2 }),
  updatedBy: text("updated_by"),
  updatedAt: timestamp("updated_at"),
});

// Opening balances: a draft, editable with an audit trail until the owner confirms it (then one opening journal entry)
export const openingBalanceLinesTable = pgTable("opening_balance_lines", {
  id: serial("id").primaryKey(),
  book: text("book").notNull().default("lhc"),
  accountCode: text("account_code").notNull(),
  customerId: integer("customer_id"),
  supplierId: integer("supplier_id"),
  channelId: integer("channel_id"), // migration 047
  debit: numeric("debit", { precision: 14, scale: 2 }).notNull().default("0"),
  credit: numeric("credit", { precision: 14, scale: 2 }).notNull().default("0"),
  source: text("source").notNull().default("typed"), // system (filled from the app's figures) | typed
  memo: text("memo"),
  updatedBy: text("updated_by"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const openingBalanceLogTable = pgTable("opening_balance_log", {
  id: serial("id").primaryKey(),
  book: text("book").notNull().default("lhc"),
  action: text("action").notNull(),
  details: text("details"),
  changedBy: text("changed_by").notNull(),
  changedAt: timestamp("changed_at").notNull().defaultNow(),
});

// A Nepal day whose sales, credit notes, receipts and settlements were posted (step 3b; locking comes in 3d)
export const postingDaysTable = pgTable("posting_days", {
  book: text("book").notNull().default("lhc"),
  day: date("day").notNull(),
  status: text("status").notNull().default("posted"), // posted | locked
  entries: integer("entries").notNull().default(0),
  totals: text("totals"),        // JSON: debit and credit per account for the day's entries
  problems: text("problems"),    // JSON: the problems acknowledged when posting
  note: text("note"),            // the accountant's note acknowledging them
  postedBy: text("posted_by").notNull(),
  postedAt: timestamp("posted_at").notNull().defaultNow(),
  reopenedOn: date("reopened_on"), // step 3d: an admin reopen; the day locks again lock_after_days after this date
}, (t) => ({ pk: primaryKey({ name: "posting_days_book_day_pkey", columns: [t.book, t.day] }) }));

// Step 3d: every admin reopen of a locked day (who, when, why)
export const dayReopensTable = pgTable("day_reopens", {
  id: serial("id").primaryKey(),
  book: text("book").notNull().default("lhc"),
  day: date("day").notNull(),
  reason: text("reason").notNull(),
  reopenedBy: text("reopened_by").notNull(),
  reopenedAt: timestamp("reopened_at").notNull().defaultNow(),
});

// Step 3d: a Nepali (BS) month closed by the accountant; a reopen (admin, with a reason) is recorded on the same row.
// A month is closed while its latest row has no reopened_at.
export const periodClosesTable = pgTable("period_closes", {
  id: serial("id").primaryKey(),
  book: text("book").notNull().default("lhc"),
  bsYear: integer("bs_year").notNull(),
  bsMonth: integer("bs_month").notNull(), // 1 = Baisakh ... 9 = Poush ... 12 = Chaitra
  fromDay: date("from_day").notNull(),
  toDay: date("to_day").notNull(),
  status: text("status").notNull().default("closed"), // closed | reopened
  note: text("note"),              // the accountant's note acknowledging any failing check
  totals: text("totals"),          // JSON: the month's trial balance when it was closed
  closedBy: text("closed_by").notNull(),
  closedAt: timestamp("closed_at").notNull().defaultNow(),
  reopenedBy: text("reopened_by"),
  reopenedAt: timestamp("reopened_at"),
  reopenReason: text("reopen_reason"),
}, (t) => ({
  byMonth: index("period_closes_book_month_idx").on(t.book, t.bsYear, t.bsMonth),
  oneClosed: uniqueIndex("period_closes_one_closed_idx").on(t.book, t.bsYear, t.bsMonth).where(sql`status = 'closed'`),
}));

// Step 4b (migration 018): the comparison's highlight rule (a change above highlight_pct % AND above highlight_min rupees)
export const reportSettingsTable = pgTable("report_settings", {
  id: integer("id").primaryKey(),
  highlightPct: numeric("highlight_pct", { precision: 6, scale: 2 }).notNull().default("20"),
  highlightMin: numeric("highlight_min", { precision: 14, scale: 2 }).notNull().default("1000"),
  updatedBy: text("updated_by").notNull(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// Step 5a (migration 020): the VAT rate and the TDS types, as editable rows (owner, 2026-11-28: researched values to start,
// the accountant enters the confirmed ones); the tax payment vouchers (VAT payment, TDS deposit)
export const taxRatesTable = pgTable("tax_rates", {
  id: serial("id").primaryKey(),
  tax: text("tax").notNull(),
  rate: numeric("rate", { precision: 6, scale: 3 }).notNull(),
  effectiveFrom: date("effective_from"),
  effectiveTo: date("effective_to"),
  note: text("note"),
  setBy: text("set_by").notNull(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  confirmedBy: text("confirmed_by"), // 5b: the accountant's confirmation of a researched rate
  confirmedAt: timestamp("confirmed_at"),
});
export const tdsTypesTable = pgTable("tds_types", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  label: text("label").notNull(),
  rate: numeric("rate", { precision: 6, scale: 3 }).notNull(),
  threshold: numeric("threshold", { precision: 14, scale: 2 }),
  actSection: text("act_section"),
  payeeKind: text("payee_kind").notNull().default("supplier"),
  effectiveFrom: date("effective_from"),
  effectiveTo: date("effective_to"),
  active: boolean("active").notNull().default(true),
  note: text("note"),
  setBy: text("set_by").notNull(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  confirmedBy: text("confirmed_by"), // 5b: empty until confirmed; documents using it show a warning
  confirmedAt: timestamp("confirmed_at"),
});
export const taxPaymentsTable = pgTable("tax_payments", {
  id: serial("id").primaryKey(),
  voucherNo: text("voucher_no").notNull().unique(),
  kind: text("kind").notNull(), // vat_payment | tds_deposit
  bsYear: integer("bs_year").notNull(),
  bsMonth: integer("bs_month").notNull(),
  paymentDate: date("payment_date").notNull(),
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
  vatOutput: numeric("vat_output", { precision: 14, scale: 2 }),
  vatInput: numeric("vat_input", { precision: 14, scale: 2 }),
  bankAccount: text("bank_account").notNull(),
  reference: text("reference"),
  notes: text("notes"),
  status: text("status").notNull().default("active"),
  voidReason: text("void_reason"),
  voidedBy: text("voided_by"),
  voidedAt: timestamp("voided_at"),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Migration 047: chart changes that need the accountant's approval (a move to another group, a deactivation); decided once,
// never by the person who asked
export const accountChangeRequestsTable = pgTable("account_change_requests", {
  id: serial("id").primaryKey(),
  book: text("book").notNull(),
  accountCode: text("account_code").notNull(),
  kind: text("kind").notNull(), // move | deactivate
  oldParent: text("old_parent"),
  newParent: text("new_parent"),
  reason: text("reason").notNull(),
  status: text("status").notNull().default("pending"), // pending | approved | rejected | cancelled
  requestedBy: text("requested_by").notNull(),
  requestedAt: timestamp("requested_at").notNull().defaultNow(),
  decidedBy: text("decided_by"),
  decidedAt: timestamp("decided_at"),
  decisionNote: text("decision_note"),
}, (t) => ({ onePending: uniqueIndex("account_change_requests_one_pending_idx").on(t.accountCode).where(sql`status = 'pending'`) }));

// The accountant's choices (migration 074; docs/ird/accountant-answers.md): a history, never changed; the value in force on a
// day is the newest row (highest id) of its key with from_day on or before the day. Read through lib/accountingChoices.ts.
export const accountingChoicesTable = pgTable("accounting_choices", {
  id: serial("id").primaryKey(),
  key: text("key").notNull(),
  value: text("value").notNull(),
  fromDay: date("from_day").notNull(),
  setBy: text("set_by").notNull(),
  setAt: timestamp("set_at", { withTimezone: true }).notNull().defaultNow(),
  note: text("note"),
}, (t) => ({ keyDay: index("accounting_choices_key_day").on(t.key, t.fromDay, t.id) }));

// Reprint requests (reprint-approval, owner's brief 2027-01-02; migration 085): one row per event, insert-only. The request
// itself has requestId null; approved, rejected, cancelled and printed are rows that name it. lib/reprints.ts works the status out.
import { pgTable, serial, integer, text, timestamp, index, uniqueIndex, type AnyPgColumn } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const reprintRequestsTable = pgTable("reprint_requests", {
  id: serial("id").primaryKey(),
  requestId: integer("request_id").references((): AnyPgColumn => reprintRequestsTable.id),
  event: text("event").notNull(),                 // requested | approved | rejected | cancelled | printed
  docType: text("doc_type"),                      // on the request: cafe_bill, or a hotel_print_log doc_type
  docId: integer("doc_id"),
  docNo: text("doc_no"),                          // the bill's number as the person saw it
  reasonCode: text("reason_code"),
  reason: text("reason"),
  note: text("note"),                             // the approver's optional note
  validUntil: timestamp("valid_until", { withTimezone: true }), // on the approval, from the settings of that moment
  printsAllowed: integer("prints_allowed"),
  printNo: integer("print_no"),                   // on a print: 1 to printsAllowed
  copyNo: integer("copy_no"),                     // the copy number in bill_print_logs or hotel_print_log
  madeById: integer("made_by_id").notNull(),
  madeBy: text("made_by").notNull(),
  madeRole: text("made_role").notNull(),
  madeAt: timestamp("made_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  byDoc: index("reprint_requests_doc_idx").on(t.docType, t.docId, t.madeById).where(sql`request_id IS NULL`),
  byAsker: index("reprint_requests_asker_idx").on(t.madeById, t.id).where(sql`request_id IS NULL`),
  oneDecision: uniqueIndex("reprint_requests_one_decision_idx").on(t.requestId).where(sql`event IN ('approved', 'rejected', 'cancelled')`),
  onePrint: uniqueIndex("reprint_requests_one_print_idx").on(t.requestId, t.printNo).where(sql`event = 'printed'`),
}));

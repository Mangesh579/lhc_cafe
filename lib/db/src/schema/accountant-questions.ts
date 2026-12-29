// Accountant questions (owner's brief 2026-12-29; migration 081): the board of questions for the accountant (and the owner's
// own decisions), printed on a one-page sheet. A row is never deleted (retired instead); every edit keeps the old row in
// row_history (056's trigger). Not a tax record.
import { pgTable, serial, integer, text, boolean, date, timestamp, index, unique } from "drizzle-orm/pg-core";

export const accountantQuestionsTable = pgTable("accountant_questions", {
  id: serial("id").primaryKey(),
  code: text("code").notNull(),                 // e.g. VAT-Q19; never reused
  area: text("area").notNull(),                 // vat_return | cafe_move | purchases_posting | journal | pack | other | owner
  questionEn: text("question_en").notNull(),
  questionNe: text("question_ne").notNull().default(""),
  whyEn: text("why_en").notNull().default(""),
  whyNe: text("why_ne").notNull().default(""),
  answerOptions: text("answer_options").array().notNull(), // any of yes_no, number, date, account, text
  neededBy: date("needed_by"),
  grp: text("grp").notNull(),                   // before_2_jan | before_15_jan | before_13_feb | later
  sortOrder: integer("sort_order").notNull(),   // the admin's order, on the board and on the sheet
  nextSheet: boolean("next_sheet").notNull().default(false),
  status: text("status").notNull().default("open"), // open | asked | answered | not_needed | owner_decision
  askedOn: date("asked_on"),
  answeredOn: date("answered_on"),
  answer: text("answer"),
  answerBy: text("answer_by"),                  // the login that entered the answer
  ifNoAnswer: text("if_no_answer").notNull().default(""),
  sourceDoc: text("source_doc").notNull().default(""),
  sourceSection: text("source_section").notNull().default(""),
  retiredAt: timestamp("retired_at", { withTimezone: true }),
  retiredBy: text("retired_by"),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedBy: text("updated_by").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  codeUnique: unique("accountant_questions_code_key").on(t.code),
  byOrder: index("accountant_questions_order_idx").on(t.sortOrder, t.id),
}));

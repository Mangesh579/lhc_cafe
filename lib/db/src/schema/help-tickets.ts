// Ask admin (help-tickets, owner's brief 2026-12-25; migration 077): a person's question to the admin and its history.
// help_tickets keeps the current state; help_ticket_events every change (insert-only for the app role). A ticket never
// changes access. No customer or guest data belongs in one.
import { pgTable, serial, integer, text, timestamp, index } from "drizzle-orm/pg-core";

export const helpTicketsTable = pgTable("help_tickets", {
  id: serial("id").primaryKey(),
  askedById: integer("asked_by_id").notNull(),
  askedBy: text("asked_by").notNull(),
  askedRole: text("asked_role").notNull(),
  page: text("page").notNull(),          // the address, e.g. /suppliers?tab=bills
  pageTitle: text("page_title"),         // the page's name on screen when asked
  text: text("text").notNull(),
  status: text("status").notNull().default("open"), // open | answered | closed
  answer: text("answer"),
  answeredBy: text("answered_by"),
  answeredAt: timestamp("answered_at", { withTimezone: true }),
  closedBy: text("closed_by"),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  askerSeenAt: timestamp("asker_seen_at", { withTimezone: true }), // the asker last opened their questions
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  byStatus: index("help_tickets_status_idx").on(t.status, t.id),
  byAsker: index("help_tickets_asker_idx").on(t.askedById, t.id),
}));

export const helpTicketEventsTable = pgTable("help_ticket_events", {
  id: serial("id").primaryKey(),
  ticketId: integer("ticket_id").notNull(),
  kind: text("kind").notNull(), // asked | answered | answer_changed | closed
  text: text("text"),
  statusBefore: text("status_before"),
  statusAfter: text("status_after").notNull(),
  answerBefore: text("answer_before"),
  madeBy: text("made_by").notNull(),
  madeRole: text("made_role").notNull(),
  madeAt: timestamp("made_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({ byTicket: index("help_ticket_events_ticket_idx").on(t.ticketId, t.id) }));

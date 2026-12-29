import { pgTable, serial, text, integer, jsonb, timestamp, uniqueIndex, index } from "drizzle-orm/pg-core";

// Migration 083: the request number the web sends with a money action, so the same request arriving twice counts once
export const actionRequestsTable = pgTable("action_requests", {
  id: serial("id").primaryKey(),
  action: text("action").notNull(),
  requestId: text("request_id").notNull(),
  fingerprint: text("fingerprint").notNull(), // who sent what: the same number with other details is not a repeat
  username: text("username").notNull(),
  status: integer("status"),
  response: jsonb("response"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  uniqueIndex("action_requests_action_request_idx").on(t.action, t.requestId),
  index("action_requests_created_idx").on(t.createdAt),
]);

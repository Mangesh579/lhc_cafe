import { pgTable, bigserial, integer, text, timestamp, index } from "drizzle-orm/pg-core";

// Build 12 (migration 063): who did what, by person and by page. Insert-only (audit_log's trigger, a TRUNCATE guard).
export const activityLogTable = pgTable("activity_log", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  userId: integer("user_id"),
  username: text("username"),
  role: text("role"),
  page: text("page"),
  action: text("action").notNull(),
  outcome: text("outcome").notNull().default("done"),
  what: text("what").notNull(),
  refType: text("ref_type"),
  refId: text("ref_id"),
  count: integer("count").notNull().default(1),
  ip: text("ip"),
}, t => ({ byAt: index("activity_log_at").on(t.at), byUser: index("activity_log_user_at").on(t.userId, t.at), byPage: index("activity_log_page_at").on(t.page, t.at) }));

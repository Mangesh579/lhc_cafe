import { pgTable, serial, text, timestamp, index } from "drizzle-orm/pg-core";

// IRD (migration 033): logins, failed logins, user changes and VAT switches. Insert-only (a trigger refuses UPDATE/DELETE).
export const auditLogTable = pgTable("audit_log", {
  id: serial("id").primaryKey(),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  username: text("username"),
  action: text("action").notNull(),
  ref: text("ref"),
  detail: text("detail"),
  ip: text("ip"),
}, t => ({ byAt: index("audit_log_at").on(t.at) }));

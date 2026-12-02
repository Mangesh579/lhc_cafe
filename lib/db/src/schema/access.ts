// Page access (owner, 2026-12-02; migration 035): the admin's changes to the defaults, per role and area. No row = the
// default in code (artifacts/api-server/src/lib/access.ts). The admin has no rows: the admin always has everything.
import { pgTable, text, boolean, timestamp, primaryKey } from "drizzle-orm/pg-core";

export const roleAreaAccessTable = pgTable("role_area_access", {
  role: text("role").notNull(),
  area: text("area").notNull(),
  canView: boolean("can_view").notNull(),
  canEdit: boolean("can_edit").notNull(),
  updatedBy: text("updated_by").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({ pk: primaryKey({ columns: [t.role, t.area] }) }));

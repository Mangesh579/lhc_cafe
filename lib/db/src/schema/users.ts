import { pgTable, text, serial, timestamp, integer, date } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const usersTable = pgTable("users", {
  id: serial("id").primaryKey(),
  username: text("username").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  role: text("role").notNull().default("staff"),
  tokenVersion: integer("token_version").notNull().default(0),
  // user-disable (owner, 2026-12-26; migration 078): a login switched off by the admin (Users > Disable). It cannot sign in and
  // its sessions stop at their next request; its role, password and every record of it stay. Enable clears both.
  disabledAt: timestamp("disabled_at", { withTimezone: true }),
  disabledBy: text("disabled_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// Build 5 / B5 Part D (migration 060): an IRD officer's login (role "ird") and its optional last day (a Nepal day). Kept apart from
// users so the café's logins never depend on this table.
export const irdLoginsTable = pgTable("ird_logins", {
  userId: integer("user_id").primaryKey().references(() => usersTable.id),
  expiresOn: date("expires_on"),
  updatedBy: text("updated_by"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insertUserSchema = createInsertSchema(usersTable).omit({ id: true, createdAt: true });
export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof usersTable.$inferSelect;

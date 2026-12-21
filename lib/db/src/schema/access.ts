// Page access (owner, 2026-12-02; migration 035): the admin's changes to the defaults, per role and area. No row = the
// default in code (artifacts/api-server/src/lib/access.ts). The admin has no rows: the admin always has everything.
import { pgTable, text, boolean, timestamp, primaryKey, serial, integer, jsonb, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const roleAreaAccessTable = pgTable("role_area_access", {
  role: text("role").notNull(),
  area: text("area").notNull(),
  canView: boolean("can_view").notNull(),
  canEdit: boolean("can_edit").notNull(),
  updatedBy: text("updated_by").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({ pk: primaryKey({ columns: [t.role, t.area] }) }));

// Bundles (owner, 2026-12-02; migration 036): named sets of area permissions, like AWS managed policies. A role gets the
// highest level any of its bundles gives. Built-in bundles (builtin_key "std:<role>") take their areas from the code
// defaults and cannot be edited; "Make a copy" gives an editable one. Every save is kept as a version.

export const accessBundlesTable = pgTable("access_bundles", {
  id: serial("id").primaryKey(),
  builtinKey: text("builtin_key"),
  name: text("name").notNull(),
  description: text("description"),
  basedOn: text("based_on"),          // the built-in it was copied from
  basedOnHash: text("based_on_hash"), // that built-in's content when copied (the screen flags a later change)
  version: integer("version").notNull().default(1),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedBy: text("updated_by"),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
}, (t) => ({ name: uniqueIndex("access_bundles_name_idx").on(t.name), builtin: uniqueIndex("access_bundles_builtin_idx").on(t.builtinKey) }));

export const accessBundleAreasTable = pgTable("access_bundle_areas", {
  bundleId: integer("bundle_id").notNull(),
  area: text("area").notNull(),
  level: text("level").notNull(), // view | edit
}, (t) => ({ pk: primaryKey({ columns: [t.bundleId, t.area] }) }));

// Build 11 (migration 062): the actions a bundle gives beyond its level (delete, approve, print...). Edit = add + change.
export const accessBundleActionsTable = pgTable("access_bundle_actions", {
  bundleId: integer("bundle_id").notNull(),
  area: text("area").notNull(),
  action: text("action").notNull(),
}, (t) => ({ pk: primaryKey({ columns: [t.bundleId, t.area, t.action] }) }));

export const accessBundleVersionsTable = pgTable("access_bundle_versions", {
  id: serial("id").primaryKey(),
  bundleId: integer("bundle_id").notNull(),
  version: integer("version").notNull(),
  name: text("name").notNull(),
  description: text("description"),
  areas: jsonb("areas").notNull(), // { area: "view" | "edit" }
  actions: jsonb("actions"),         // Build 11: { area: [action] }; null = saved before Build 11 (Edit then included delete and print)
  savedBy: text("saved_by").notNull(),
  savedAt: timestamp("saved_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({ one: uniqueIndex("access_bundle_versions_one_idx").on(t.bundleId, t.version) }));

export const roleBundlesTable = pgTable("role_bundles", {
  role: text("role").notNull(),
  bundleId: integer("bundle_id").notNull(),
  assignedBy: text("assigned_by").notNull(),
  assignedAt: timestamp("assigned_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({ pk: primaryKey({ columns: [t.role, t.bundleId] }) }));

// Build 14 (migration 066): roles with the café's own names. A login with one stores users.role = "custom:<id>"; the role's
// access is only its bundles (role_bundles.role = "custom:<id>"). Switched off (active false): its logins cannot sign in.
export const rolesTable = pgTable("roles", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  active: boolean("active").notNull().default(true),
  basedOn: text("based_on"),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedBy: text("updated_by"),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
// '\\s+': a template literal drops a lone backslash, so '\s+' here became 's+' (the same index as migration 066)
}, (t) => ({ nameKey: uniqueIndex("roles_name_key").on(sql`lower(regexp_replace(btrim(${t.name}), '\\s+', ' ', 'g'))`) }));

import { pgTable, text, serial, numeric, timestamp, integer, boolean } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const inventoryItemsTable = pgTable("inventory_items", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  currentStock: numeric("current_stock", { precision: 12, scale: 4 }).notNull().default("0"),
  unit: text("unit").notNull(),
  minStockLevel: numeric("min_stock_level", { precision: 12, scale: 4 }),
  caloriesPerUnit: numeric("calories_per_unit", { precision: 10, scale: 2 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
  department: text("department").notNull().default("kitchen"),
  batchYield: numeric("batch_yield", { precision: 10, scale: 4 }).notNull().default("1"),
  category: text("category"),
  costPerUnit: numeric("cost_per_unit", { precision: 12, scale: 4 }),
  lastPurchasePrice: numeric("last_purchase_price", { precision: 12, scale: 2 }),
  lastPurchaseQty: numeric("last_purchase_qty", { precision: 12, scale: 4 }),
  lastPurchaseDate: text("last_purchase_date"),
  lastSupplier: text("last_supplier"),
  // migration 042: stock counts. Empty tolerance = the default (15 for grams and ml, 0 otherwise); count_weekly = on the weekly list
  countTolerance: numeric("count_tolerance", { precision: 12, scale: 4 }),
  countWeekly: boolean("count_weekly").notNull().default(false),
  // migration 068: made from other ingredients here, so it needs no supplier (set by saving a recipe or by hand)
  madeInHouse: boolean("made_in_house").notNull().default(false),
  // migration 071: the pack it is usually bought in ("packet" of 4 pcs); both set or both empty. Stock stays in unit.
  packName: text("pack_name"),
  packSize: numeric("pack_size", { precision: 12, scale: 4 }),
  // migration 073 (Build 20): hidden from every pick-list, count and the unmapped-supplier list; history keeps the name
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  archivedBy: text("archived_by"),
  // migration 073: bought at the market or with petty cash, so it needs no supplier (never also made in-house)
  boughtWithoutBill: boolean("bought_without_bill").notNull().default(false),
  // migration 073: trimming waste when received: 'none' | 'percent' (waste_percent of the quantity) | 'per_piece' (waste_per_piece, in the unit, x pieces counted)
  wasteMode: text("waste_mode").notNull().default("none"),
  wastePercent: numeric("waste_percent", { precision: 5, scale: 2 }),
  wastePerPiece: numeric("waste_per_piece", { precision: 12, scale: 4 }),
});

// Build 13 (migration 064): the count cycle per department ("kitchen" | "drink"): everything is counted every cycle_days, and a
// counted item is offered again after gap_days (the admin's settings on the Counts tab)
export const stockCountSettingsTable = pgTable("stock_count_settings", {
  department: text("department").primaryKey(),
  cycleDays: integer("cycle_days").notNull().default(15),
  gapDays: integer("gap_days").notNull().default(12),
  updatedBy: text("updated_by"),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
});

export const inventoryLogsTable = pgTable("inventory_logs", {
  id: serial("id").primaryKey(),
  inventoryItemId: integer("inventory_item_id").notNull(),
  changeAmount: numeric("change_amount", { precision: 12, scale: 4 }).notNull(),
  stockBefore: numeric("stock_before", { precision: 12, scale: 4 }).notNull(),
  stockAfter: numeric("stock_after", { precision: 12, scale: 4 }).notNull(),
  reason: text("reason").notNull(),
  orderId: integer("order_id"),
  menuItemId: integer("menu_item_id"),
  changedBy: text("changed_by"),
  // step 3e (migration 016): 'adjustment' for a change made by hand (posts to 5150), with the cost per unit at that time
  kind: text("kind"),
  unitCost: numeric("unit_cost", { precision: 12, scale: 4 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  // migration 042: what kind of movement (MOVEMENT_TYPES); every writer sets it (a test checks), the database defaults to 'other'
  movementType: text("movement_type").notNull().default("other"),
  countId: integer("count_id"),
});
export const MOVEMENT_TYPES = ["opening", "sale", "recipe_component", "sale_reversal", "purchase", "purchase_return", "waste", "adjustment", "count", "other"] as const;
export type MovementType = typeof MOVEMENT_TYPES[number];

// Migration 042: one row per stock count (blind: the counter types the amount without seeing the system figure).
// status: applied (stock set at once) | pending (held for the admin: a difference over 50% of the system amount or over Rs 5,000)
// | approved | rejected. outside = the difference is beyond the ingredient's tolerance (red until the admin reviews it).
export const stockCountsTable = pgTable("stock_counts", {
  id: serial("id").primaryKey(),
  inventoryItemId: integer("inventory_item_id").notNull(),
  counted: numeric("counted", { precision: 12, scale: 4 }).notNull(),
  systemStock: numeric("system_stock", { precision: 12, scale: 4 }).notNull(),
  difference: numeric("difference", { precision: 12, scale: 4 }).notNull(),
  unitCost: numeric("unit_cost", { precision: 12, scale: 4 }),
  value: numeric("value", { precision: 12, scale: 2 }),
  tolerance: numeric("tolerance", { precision: 12, scale: 4 }).notNull(),
  outside: boolean("outside").notNull(),
  status: text("status").notNull(),
  holdReason: text("hold_reason"),
  note: text("note"),
  countedBy: text("counted_by").notNull(),
  countedAt: timestamp("counted_at").notNull().defaultNow(),
  logId: integer("log_id"),
  decidedBy: text("decided_by"),
  decidedAt: timestamp("decided_at"),
  decisionReason: text("decision_reason"),
  reviewedBy: text("reviewed_by"),
  reviewedAt: timestamp("reviewed_at"),
  reviewReason: text("review_reason"),
});

export const insertInventoryItemSchema = createInsertSchema(inventoryItemsTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertInventoryItem = z.infer<typeof insertInventoryItemSchema>;
export type InventoryItem = typeof inventoryItemsTable.$inferSelect;
export type InventoryLog = typeof inventoryLogsTable.$inferSelect;

import { pgTable, text, serial, integer, numeric, timestamp, boolean } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const ordersTable = pgTable("orders", {
  id: serial("id").primaryKey(),
  tableId: integer("table_id"),
  totalAmount: numeric("total_amount", { precision: 10, scale: 2 }).notNull(),
  paymentMethod: text("payment_method").notNull().default("cash"),
  paymentStatus: text("payment_status").notNull().default("pending"),
  orderStatus: text("order_status").notNull().default("pending"),
  loyaltyCustomerId: integer("loyalty_customer_id"),
  loyaltyPointsEarned: integer("loyalty_points_earned"),
  notes: text("notes"),
  discountAmount: numeric("discount_amount", { precision: 10, scale: 2 }).notNull().default("0"),
  createdBy: text("created_by"),
  paidBy: text("paid_by"), // 3f (migration 019): who settled the bill; empty on older orders ("not recorded")
  backdatedAt: timestamp("backdated_at"),
  vatAmount: numeric("vat_amount", { precision: 10, scale: 2 }).default("0"),
  billType: text("bill_type"),
  otherPartyName: text("other_party_name"),
  otherPartyPan: text("other_party_pan"),
  nonTaxableAmount: numeric("non_taxable_amount", { precision: 10, scale: 2 }).default("0"),
  invoiceNumber: text("invoice_number"),
  // 5e (migration 025): frozen at payment while VAT is in force; tax invoices have their own series (TI-2083/84-00001)
  vatRate: numeric("vat_rate", { precision: 5, scale: 2 }),
  taxableAmount: numeric("taxable_amount", { precision: 12, scale: 2 }),
  taxInvoiceNo: text("tax_invoice_no"),
  taxInvoiceKind: text("tax_invoice_kind"), // IRD (migration 033): full | abbreviated, frozen at payment
  taxInvoiceAt: timestamp("tax_invoice_at"),
  isNc: boolean("is_nc").notNull().default(false),
  ncPersonName: text("nc_person_name"),
  ncReason: text("nc_reason"),
  paidAt: timestamp("paid_at"),
  // Pre-VAT amount already counted towards loyalty points and total spent (points follow money paid)
  loyaltyPaidBasis: numeric("loyalty_paid_basis", { precision: 12, scale: 2 }),
  // On a credit invoice made by converting a monthly-account bill: that bill's id
  convertedFromOrderId: integer("converted_from_order_id"),
  accountBill: boolean("account_bill").notNull().default(false),
  // Hotel room stays (2026-11-26): the stay this bill was charged to; 'breakfast' = included breakfast billed to Sulimha Durbar
  // at the fixed price x breakfast_count, 'extra' = the guest's own extras, paid at check-out
  roomStayId: integer("room_stay_id"),
  stayCharge: text("stay_charge"),
  breakfastCount: integer("breakfast_count"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
  // kotNumber: integer("kot_number").notNull().default(1),
  // kotAt: timestamp("kot_at"),
  // kotNote: text("kot_note"),
  // kotBy: text("kot_by"),
});

export const orderItemsTable = pgTable("order_items", {
  id: serial("id").primaryKey(),
  orderId: integer("order_id").notNull(),
  menuItemId: integer("menu_item_id").notNull(),
  quantity: integer("quantity").notNull(),
  unitPrice: numeric("unit_price", { precision: 10, scale: 2 }).notNull(),
  subtotal: numeric("subtotal", { precision: 10, scale: 2 }).notNull(),
  notes: text("notes"),
  kotNumber: integer("kot_number").notNull().default(1),
  kotAt: timestamp("kot_at"),
  kotNote: text("kot_note"),
  kotBy: text("kot_by"),
  kotTable: text("kot_table"),
  unitCost: numeric("unit_cost", { precision: 12, scale: 4 }),
  costComplete: boolean("cost_complete").notNull().default(false),
  costEstimated: boolean("cost_estimated").notNull().default(false),
  // item-discounts (migration 079): frozen when the bill is paid (NULL on bills paid before): the item discounts of the line,
  // its share of the bill discounts, and net = subtotal - item_discount - bill_discount_share (pre-VAT)
  itemDiscount: numeric("item_discount", { precision: 12, scale: 2 }).notNull().default("0"),
  billDiscountShare: numeric("bill_discount_share", { precision: 12, scale: 2 }),
  netAmount: numeric("net_amount", { precision: 12, scale: 2 }),
});

// item-discounts (migration 079): every discount given on a bill, insert-only (a mistake or a move is a reversing row,
// reverses_id). scope item (order_item_id set) or bill; source staff | loyalty_reward | event_reward | legacy;
// method amount | percent with the value typed; amount = the rupees taken off
export const orderDiscountsTable = pgTable("order_discounts", {
  id: serial("id").primaryKey(),
  orderId: integer("order_id").notNull(),
  orderItemId: integer("order_item_id"),
  scope: text("scope").notNull(),
  source: text("source").notNull(),
  method: text("method").notNull(),
  value: numeric("value", { precision: 12, scale: 2 }).notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  reason: text("reason").notNull(),
  reversesId: integer("reverses_id"),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insertOrderSchema = createInsertSchema(ordersTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertOrder = z.infer<typeof insertOrderSchema>;
export type Order = typeof ordersTable.$inferSelect;
export type OrderItem = typeof orderItemsTable.$inferSelect;
export type OrderDiscount = typeof orderDiscountsTable.$inferSelect;

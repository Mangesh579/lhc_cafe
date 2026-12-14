// Events rewards (owner, 2026-12-13; migration 052): social posts that earn a free combo. See db/migrations/052_event_rewards.sql.
import { pgTable, serial, text, integer, numeric, boolean, timestamp, date, jsonb } from "drizzle-orm/pg-core";

export const eventRewardsTable = pgTable("event_rewards", {
  id: serial("id").primaryKey(),
  kind: text("kind").notNull(), // reel | post
  threshold: integer("threshold").notNull(),
  name: text("name").notNull(),
  menuItemId: integer("menu_item_id"),
  drinkMaxPrice: numeric("drink_max_price", { precision: 10, scale: 2 }),
  active: boolean("active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedBy: text("updated_by"),
  updatedAt: timestamp("updated_at"),
});

export const eventSettingsTable = pgTable("event_settings", {
  id: integer("id").primaryKey().default(1),
  rules: text("rules").notNull(),
  howSteps: jsonb("how_steps").$type<string[]>().notNull().default([]), // migration 053: the QR page's "How it works", in order
  updatedBy: text("updated_by"),
  updatedAt: timestamp("updated_at"),
});

export const eventClaimsTable = pgTable("event_claims", {
  id: serial("id").primaryKey(),
  customerId: integer("customer_id").notNull(),
  kind: text("kind").notNull(),
  total: integer("total").notNull(),
  rewardId: integer("reward_id").notNull(),
  postDate: date("post_date").notNull(),
  tagsUs: boolean("tags_us").notNull(),
  mentionsUs: boolean("mentions_us").notNull(),
  withinWindow: boolean("within_window").notNull(),
  proofName: text("proof_name").notNull(),
  proofStored: text("proof_stored").notNull(),
  proofMime: text("proof_mime").notNull(),
  verifiedBy: text("verified_by").notNull(),
  verifiedAt: timestamp("verified_at").notNull().defaultNow(),
  orderId: integer("order_id"),
  rewardAmount: numeric("reward_amount", { precision: 12, scale: 2 }),
  givenBy: text("given_by"),
  givenAt: timestamp("given_at"),
  status: text("status").notNull().default("active"),
  voidReason: text("void_reason"),
  voidedBy: text("voided_by"),
  voidedAt: timestamp("voided_at"),
});

export const eventClaimEntriesTable = pgTable("event_claim_entries", {
  id: serial("id").primaryKey(),
  claimId: integer("claim_id").notNull(),
  platform: text("platform").notNull(), // facebook | tiktok | instagram
  link: text("link").notNull(),
  linkKey: text("link_key").notNull(),
  count: integer("count").notNull(),
  active: boolean("active").notNull().default(true),
});

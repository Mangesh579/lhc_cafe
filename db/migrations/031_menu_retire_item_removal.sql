-- 031_menu_retire_item_removal.sql
-- Owner, 2026-11-30 (approved as recommended, with: retiring a sold item is admin only; Cancel KOT always puts the
-- stock back; removals shown on the Owner page).
-- 1. A sold menu item is retired, never erased: it leaves the POS, QR menu and Menu page, but old bills, reports, costs
--    and the ledger keep pointing at it. A replacement item is required.
-- 2. Single items can be removed from an unpaid order. Each removal is kept in order_kot_cancellations (kind 'item'),
--    next to the whole-KOT cancels (kind 'kot').
-- Only adds columns: nothing existing changes. Idempotent: safe to run twice.
-- Run on the server AFTER a backup, BEFORE deploy.sh and before pushing to main (root: feed the file with <):
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < db/migrations/031_menu_retire_item_removal.sql

BEGIN;

ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS retired_at timestamptz;
ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS retired_by text;
ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS retire_reason text;
ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS replaced_by_id integer;

ALTER TABLE order_kot_cancellations ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'kot';
ALTER TABLE order_kot_cancellations ADD COLUMN IF NOT EXISTS order_item_id integer;
ALTER TABLE order_kot_cancellations ADD COLUMN IF NOT EXISTS quantity integer;
ALTER TABLE order_kot_cancellations ADD COLUMN IF NOT EXISTS was_made boolean;

COMMIT;

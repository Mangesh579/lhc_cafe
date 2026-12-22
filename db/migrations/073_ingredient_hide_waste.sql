-- 073_ingredient_hide_waste.sql (Build 20, owner's brief 2026-12-22)
-- A. Hide an ingredient instead of deleting it: inventory_items.archived_at / archived_by. A hidden ingredient leaves every
--    pick-list, the counts and the unmapped-supplier list; history, reports and old bills still show its name.
-- B. Bought without a bill (market / petty cash): inventory_items.bought_without_bill, like made_in_house (never both).
-- C. Waste when received: inventory_items.waste_mode ('none' | 'percent' | 'per_piece'), waste_percent, waste_per_piece (in the
--    ingredient's own unit). purchase_bill_items keeps the BILLED quantity and amount and gains waste_qty and pieces_counted;
--    stock got quantity - waste_qty. waste_logs gains kind ('waste' | 'received'), purchase_bill_item_id and voided_at: a
--    'received' row records the trimming; it never reduces stock again and never posts to 5100.
-- No data is changed (every existing ingredient: not hidden, not bought without a bill, no waste; every existing bill line:
-- waste 0; every existing waste row: kind 'waste'). No table is added; app_role.sql does not change (24 protected tables).
--
-- Run (after a backup, BEFORE ./deploy.sh; the new API reads the columns):
--   sudo -u postgres psql cafenexus -X -v ON_ERROR_STOP=1 < /tmp/073.sql
--   sudo -u postgres psql cafenexus -XAtc "SELECT sulimhadesk_app_grants();"     -- when the app role is in use (docs/ird/db-role.md)
-- Idempotent: a second run changes nothing.
-- Proof (read-only). Expected: 8 rows (the columns below), then "0|0|0|0", then 3 (the checks), then "0|0":
--   SELECT table_name, column_name, data_type, is_nullable, column_default FROM information_schema.columns
--     WHERE (table_name = 'inventory_items' AND column_name IN ('archived_at','bought_without_bill','waste_mode','waste_percent','waste_per_piece'))
--        OR (table_name = 'purchase_bill_items' AND column_name IN ('waste_qty','pieces_counted'))
--        OR (table_name = 'waste_logs' AND column_name = 'kind') ORDER BY 1, 2;
--   SELECT count(*) FILTER (WHERE archived_at IS NOT NULL), count(*) FILTER (WHERE bought_without_bill),
--          count(*) FILTER (WHERE waste_mode <> 'none'), (SELECT count(*) FROM purchase_bill_items WHERE waste_qty <> 0) FROM inventory_items;
--   SELECT count(*) FROM pg_constraint WHERE conname IN ('inventory_items_one_source', 'inventory_items_waste_ok', 'waste_logs_kind_ok');
--   SELECT count(*) FILTER (WHERE kind <> 'waste'), count(*) FILTER (WHERE voided_at IS NOT NULL) FROM waste_logs;
-- Undo (only while nothing is hidden, bought without a bill or has waste):
--   ALTER TABLE inventory_items DROP CONSTRAINT IF EXISTS inventory_items_one_source, DROP CONSTRAINT IF EXISTS inventory_items_waste_ok,
--     DROP COLUMN IF EXISTS archived_at, DROP COLUMN IF EXISTS archived_by, DROP COLUMN IF EXISTS bought_without_bill,
--     DROP COLUMN IF EXISTS waste_mode, DROP COLUMN IF EXISTS waste_percent, DROP COLUMN IF EXISTS waste_per_piece;
--   ALTER TABLE purchase_bill_items DROP COLUMN IF EXISTS waste_qty, DROP COLUMN IF EXISTS pieces_counted;
--   ALTER TABLE waste_logs DROP CONSTRAINT IF EXISTS waste_logs_kind_ok, DROP COLUMN IF EXISTS kind,
--     DROP COLUMN IF EXISTS purchase_bill_item_id, DROP COLUMN IF EXISTS voided_at;

SET lock_timeout = '5s';

BEGIN;
-- constant defaults: PostgreSQL 11+ adds them without rewriting the tables
ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS archived_at timestamptz;
ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS archived_by text;
ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS bought_without_bill boolean NOT NULL DEFAULT false;
ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS waste_mode text NOT NULL DEFAULT 'none';
ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS waste_percent numeric(5,2);
ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS waste_per_piece numeric(12,4);
ALTER TABLE purchase_bill_items ADD COLUMN IF NOT EXISTS waste_qty numeric(12,4) NOT NULL DEFAULT 0;
ALTER TABLE purchase_bill_items ADD COLUMN IF NOT EXISTS pieces_counted integer;
ALTER TABLE waste_logs ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'waste';
ALTER TABLE waste_logs ADD COLUMN IF NOT EXISTS purchase_bill_item_id integer;
ALTER TABLE waste_logs ADD COLUMN IF NOT EXISTS voided_at timestamptz;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inventory_items_one_source') THEN
    -- an ingredient is made in-house, or bought without a bill, or neither; never both
    ALTER TABLE inventory_items ADD CONSTRAINT inventory_items_one_source CHECK (NOT (made_in_house AND bought_without_bill));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inventory_items_waste_ok') THEN
    -- IS NOT NULL is spelled out: a comparison with NULL is unknown, and a CHECK that is unknown passes
    ALTER TABLE inventory_items ADD CONSTRAINT inventory_items_waste_ok CHECK (
      (waste_mode = 'none') OR
      (waste_mode = 'percent' AND waste_percent IS NOT NULL AND waste_percent > 0 AND waste_percent < 100) OR
      (waste_mode = 'per_piece' AND waste_per_piece IS NOT NULL AND waste_per_piece > 0));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'waste_logs_kind_ok') THEN
    ALTER TABLE waste_logs ADD CONSTRAINT waste_logs_kind_ok CHECK (kind IN ('waste', 'received'));
  END IF;
END $$;
COMMIT;

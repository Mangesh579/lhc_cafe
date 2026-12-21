-- 071_buying_packs.sql (Build 18, owner's brief 2026-12-21)
-- Buying packs. An ingredient keeps one unit (inventory_items.unit, e.g. pcs); it may also have the pack it is usually bought
-- in (pack_name "packet", pack_size 4 = 4 pcs a packet). Both are set or both are empty. A purchase line typed in packs keeps
-- what was typed (pack_qty, pack_size, pack_name on purchase_bill_items) for display only: quantity, rate, amount, stock,
-- costing, price history, void and every report stay in the ingredient's own unit, exactly as before. No table is added.
--
-- Run (after a backup, BEFORE ./deploy.sh; the new API reads the columns):
--   sudo -u postgres psql cafenexus -X -v ON_ERROR_STOP=1 < /tmp/071.sql
--   sudo -u postgres psql cafenexus -XAtc "SELECT sulimhadesk_app_grants();"     -- when the app role is in use (docs/ird/db-role.md)
-- Idempotent: a second run changes nothing.
-- Proof (read-only; expected: 5 rows, then 2 rows, then 0):
--   SELECT table_name, column_name FROM information_schema.columns
--     WHERE (table_name = 'inventory_items' AND column_name IN ('pack_name','pack_size'))
--        OR (table_name = 'purchase_bill_items' AND column_name IN ('pack_qty','pack_size','pack_name')) ORDER BY 1, 2;
--   SELECT conname FROM pg_constraint WHERE conname IN ('inventory_items_pack_chk','purchase_bill_items_pack_chk') ORDER BY 1;
--   SELECT count(*) FROM inventory_items WHERE pack_name IS NOT NULL OR pack_size IS NOT NULL;
-- Undo:
--   ALTER TABLE purchase_bill_items DROP CONSTRAINT IF EXISTS purchase_bill_items_pack_chk,
--     DROP COLUMN IF EXISTS pack_qty, DROP COLUMN IF EXISTS pack_size, DROP COLUMN IF EXISTS pack_name;
--   ALTER TABLE inventory_items DROP CONSTRAINT IF EXISTS inventory_items_pack_chk, DROP COLUMN IF EXISTS pack_name, DROP COLUMN IF EXISTS pack_size;

SET lock_timeout = '5s';

BEGIN;
ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS pack_name text;
ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS pack_size numeric(12,4);
ALTER TABLE purchase_bill_items ADD COLUMN IF NOT EXISTS pack_qty numeric(12,4);
ALTER TABLE purchase_bill_items ADD COLUMN IF NOT EXISTS pack_size numeric(12,4);
ALTER TABLE purchase_bill_items ADD COLUMN IF NOT EXISTS pack_name text;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inventory_items_pack_chk') THEN
    ALTER TABLE inventory_items ADD CONSTRAINT inventory_items_pack_chk CHECK (
      (pack_name IS NULL AND pack_size IS NULL) OR (pack_name IS NOT NULL AND pack_size IS NOT NULL AND btrim(pack_name) <> '' AND pack_size > 0));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_bill_items_pack_chk') THEN
    ALTER TABLE purchase_bill_items ADD CONSTRAINT purchase_bill_items_pack_chk CHECK (
      (pack_qty IS NULL AND pack_size IS NULL AND pack_name IS NULL)
      OR (pack_qty IS NOT NULL AND pack_size IS NOT NULL AND pack_name IS NOT NULL AND pack_qty > 0 AND pack_size > 0 AND btrim(pack_name) <> ''));
  END IF;
END $$;
COMMIT;

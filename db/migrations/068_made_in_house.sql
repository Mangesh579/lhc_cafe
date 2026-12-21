-- 068_made_in_house.sql (Build 16, owner's brief 2026-12-21)
-- An ingredient made here from other ingredients (cold brew, sugar syrup) needs no supplier. inventory_items.made_in_house
-- marks it: saving a recipe with components sets it, and Suppliers > Ingredients can set or clear it by hand. Suppliers'
-- "No supplier linked" leaves out an item that is made in-house or has a recipe. This file adds the column and marks every
-- item that already has a recipe (is a parent in ingredient_components). No table is added.
--
-- Run (after a backup, BEFORE ./deploy.sh; the new API reads the column):
--   sudo -u postgres psql cafenexus -X -v ON_ERROR_STOP=1 < /tmp/068.sql
--   sudo -u postgres psql cafenexus -XAtc "SELECT sulimhadesk_app_grants();"     -- when the app role is in use (docs/ird/db-role.md)
-- Idempotent: a second run adds nothing and marks nothing new.
-- Proof (read-only; the first two must match, the third must be 0):
--   SELECT count(*) FROM inventory_items WHERE made_in_house;
--   SELECT count(DISTINCT parent_item_id) FROM ingredient_components;
--   SELECT count(*) FROM inventory_items i WHERE NOT i.made_in_house AND EXISTS (SELECT 1 FROM ingredient_components c WHERE c.parent_item_id = i.id);
-- Undo:
--   ALTER TABLE inventory_items DROP COLUMN IF EXISTS made_in_house;

SET lock_timeout = '5s';

BEGIN;
ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS made_in_house boolean NOT NULL DEFAULT false;
UPDATE inventory_items i SET made_in_house = true
  WHERE NOT i.made_in_house AND EXISTS (SELECT 1 FROM ingredient_components c WHERE c.parent_item_id = i.id);
COMMIT;

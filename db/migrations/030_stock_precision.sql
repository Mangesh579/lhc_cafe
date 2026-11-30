-- 030_stock_precision.sql
-- Stock kept to 4 decimals, like the recipes and the purchase bills (accounts check, 2026-11-30).
--   inventory_items.current_stock and min_stock_level, inventory_logs.change_amount, stock_before and stock_after:
--   numeric(10,2) -> numeric(12,4).
-- Why: a recipe uses 0.018 kg of beans, but stock kept to 2 decimals took 0.02 kg off for every coffee (11% too much),
-- while the ledger posts the exact cost. Stock and the 1400/1410 inventory accounts drifted apart on every sale, and the
-- monthly count would have shown the difference as stock missing.
-- Only widens the columns: every existing value and default stays the same. Idempotent: safe to run twice.
-- Run on the server AFTER a backup, BEFORE deploy.sh and before pushing to main (best before the ledger starts on
-- Poush 1, 2083 = 16 Dec 2026):
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 -f db/migrations/030_stock_precision.sql

BEGIN;

ALTER TABLE inventory_items ALTER COLUMN current_stock TYPE numeric(12,4);
ALTER TABLE inventory_items ALTER COLUMN min_stock_level TYPE numeric(12,4);
ALTER TABLE inventory_logs ALTER COLUMN change_amount TYPE numeric(12,4);
ALTER TABLE inventory_logs ALTER COLUMN stock_before TYPE numeric(12,4);
ALTER TABLE inventory_logs ALTER COLUMN stock_after TYPE numeric(12,4);

COMMIT;

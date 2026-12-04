-- 042_stock_counts.sql
-- Inventory (owner's approval, 2026-12-04): the Stock Log by date with opening and closing, filters, a per-ingredient summary,
-- blind stock counts with a tolerance, the weekly count list and the repeated-shortage hint.
--   inventory_logs    + movement_type (NOT NULL, default 'other'): opening | sale | recipe_component | sale_reversal |
--                       purchase | purchase_return | waste | adjustment | count | other; + count_id; an index by ingredient and id
--                       The old rows are typed from their reason text (the mapping below); the app sets it on every new row.
--   inventory_items   + count_tolerance (empty: the default, 15 for grams and ml, 0 for anything else), + count_weekly
--   stock_counts      one row per count: counted, system, difference, cost, tolerance, outside or not, applied / pending /
--                     approved / rejected, and the admin's review
-- Nothing in the ledger changes: a count posts to 5150 like any stock adjustment, through the existing posting.
-- Only adds (and fills the new column). Idempotent: safe to run twice.
-- Run on the server AFTER a backup, BEFORE deploy.sh (root: feed the file with <):
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < /tmp/042.sql

BEGIN;

ALTER TABLE inventory_logs ADD COLUMN IF NOT EXISTS movement_type text;
ALTER TABLE inventory_logs ADD COLUMN IF NOT EXISTS count_id integer;

-- the old rows, from their reason text; the first rule that matches wins (the order matters)
UPDATE inventory_logs SET movement_type = CASE
  WHEN reason = 'Initial stock' THEN 'opening'
  WHEN reason ~ '^Purchase .* voided' OR reason LIKE 'Purchase voided%' OR reason LIKE 'Returned to %' OR reason ~ '^Return .* voided' THEN 'purchase_return'
  WHEN reason LIKE 'Purchase %' THEN 'purchase'
  WHEN reason LIKE '% — prep waste' OR reason LIKE 'Waste%' THEN 'waste'
  WHEN reason LIKE '%stock restored%' OR reason LIKE '%(not made)%' THEN 'sale_reversal'
  WHEN reason ~ '^(QR )?Order #' OR (reason ~* '^Table order #' AND order_id IS NOT NULL) THEN 'sale'
  WHEN kind = 'adjustment' OR reason = 'Stock edited directly by admin' THEN 'adjustment'
  -- a reason typed on the stock-adjust form before the kind existed ("Restock", "test order"): no order, no menu item, a user
  WHEN order_id IS NULL AND menu_item_id IS NULL AND changed_by IS NOT NULL THEN 'adjustment'
  ELSE 'other' END
WHERE movement_type IS NULL;

-- a sale row whose ingredient is not in the menu item's own recipe came through a prepared item (a sauce or syrup made from
-- other ingredients): a recipe component (by today's recipes)
UPDATE inventory_logs l SET movement_type = 'recipe_component'
WHERE l.movement_type = 'sale' AND l.menu_item_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM recipes r WHERE r.menu_item_id = l.menu_item_id AND r.inventory_item_id = l.inventory_item_id);

ALTER TABLE inventory_logs ALTER COLUMN movement_type SET DEFAULT 'other';
ALTER TABLE inventory_logs ALTER COLUMN movement_type SET NOT NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inventory_logs_movement_type_check') THEN
    ALTER TABLE inventory_logs ADD CONSTRAINT inventory_logs_movement_type_check CHECK (movement_type IN
      ('opening', 'sale', 'recipe_component', 'sale_reversal', 'purchase', 'purchase_return', 'waste', 'adjustment', 'count', 'other'));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS inventory_logs_item_id_idx ON inventory_logs (inventory_item_id, id);
CREATE INDEX IF NOT EXISTS inventory_logs_created_idx ON inventory_logs (created_at);

ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS count_tolerance numeric(12, 4);
ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS count_weekly boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS stock_counts (
  id serial PRIMARY KEY,
  inventory_item_id integer NOT NULL,
  counted numeric(12, 4) NOT NULL,
  system_stock numeric(12, 4) NOT NULL,
  difference numeric(12, 4) NOT NULL,
  unit_cost numeric(12, 4),
  value numeric(12, 2),
  tolerance numeric(12, 4) NOT NULL,
  outside boolean NOT NULL,
  status text NOT NULL CHECK (status IN ('applied', 'pending', 'approved', 'rejected')),
  hold_reason text,
  note text,
  counted_by text NOT NULL,
  counted_at timestamp NOT NULL DEFAULT now(),
  log_id integer,
  decided_by text,
  decided_at timestamp,
  decision_reason text,
  reviewed_by text,
  reviewed_at timestamp,
  review_reason text
);
CREATE INDEX IF NOT EXISTS stock_counts_item_idx ON stock_counts (inventory_item_id, counted_at);
CREATE INDEX IF NOT EXISTS stock_counts_open_idx ON stock_counts (counted_at) WHERE status = 'pending' OR (outside AND reviewed_at IS NULL AND status IN ('applied', 'approved'));

COMMIT;

-- The backfill report (read-only): how many rows in each type, and every reason text that became "other"
SELECT movement_type, count(*) AS rows FROM inventory_logs GROUP BY 1 ORDER BY 2 DESC;
SELECT reason, count(*) AS rows FROM inventory_logs WHERE movement_type = 'other' GROUP BY 1 ORDER BY 2 DESC;

-- Checks (read-only):
--   SELECT count(*) FROM inventory_logs WHERE movement_type IS NULL;   -- 0
--   SELECT is_nullable, column_default FROM information_schema.columns WHERE table_name = 'inventory_logs' AND column_name = 'movement_type';  -- NO | 'other'::text
--   SELECT count(*) FROM stock_counts;                                 -- 0

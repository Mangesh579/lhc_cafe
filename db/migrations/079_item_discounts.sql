-- 079_item_discounts.sql (owner's brief 2026-12-27, branch item-discounts; docs/design/item-discounts.md; the accountant's
-- answers (a), (b), Q6 and Q7 of 2026-12-27, docs/ird/accountant-answers.md)
-- A discount on one item of a bill and/or on the whole bill, given when the bill is paid, by amount or percent, with a reason.
--   order_discounts: one row per discount given (who, when, why, the line or the whole bill, Rs or %, the rupees taken off).
--     Insert-only for the app role (db/roles/app_role.sql insert_only: 29 protected tables, so re-run app_role.sql), row
--     history and the TRUNCATE guard (056's and 057's functions); a discount that comes off an open bill (a reward undone, a
--     move to another table, a bill made complimentary) is a reversing row (reverses_id). A tax record (the discount on a
--     sales invoice), so the IRD pack counts it: 29 tables keep history, 32 refuse TRUNCATE.
--   order_items.item_discount, bill_discount_share, net_amount: frozen when the bill is paid (net = subtotal - item_discount
--     - bill_discount_share, before VAT). NULL / 0 on every bill paid before: stored values of existing rows are not changed.
--   ledger_settings.discount_staff_limit_pct: a login without "Give item discounts" / "Give bill discounts" may give up to
--     this % of the line / of the bill; NULL = off (the default).
--   access: "Give bill discounts" is a new page action; every custom bundle that could change orders on the POS keeps it.
--
-- Run (after a backup, BEFORE ./deploy.sh; the new API reads the new columns):
--   sudo -u postgres psql cafenexus -X -v ON_ERROR_STOP=1 < /mnt/e/lhc_cafe/db/migrations/079_item_discounts.sql
--   sudo -u postgres psql cafenexus -X -v ON_ERROR_STOP=1 < /mnt/e/lhc_cafe/db/roles/app_role.sql   -- the file changed: 29 tables
-- Needs 056/057 (row_history_write, no_truncate) and 062 (access_bundle_actions); stops with a clear error without them.
-- Idempotent: a second run changes nothing.
-- Proof (read-only). Expected: 0; then 2 (the triggers); then 0|0; then t|f (the setting exists, off); then f|f|t (when
-- the app role exists):
--   SELECT count(*) FROM order_discounts;
--   SELECT count(*) FROM pg_trigger WHERE tgrelid = 'order_discounts'::regclass AND NOT tgisinternal
--     AND tgname IN ('order_discounts_row_history', 'order_discounts_no_truncate');
--   SELECT (SELECT count(*) FROM order_items WHERE net_amount IS NOT NULL), (SELECT count(*) FROM order_items WHERE item_discount <> 0);
--   SELECT discount_staff_limit_pct IS NULL, false FROM ledger_settings LIMIT 1;
--   SELECT has_table_privilege('sulimhadesk_app', 'order_discounts', 'UPDATE'), has_table_privilege('sulimhadesk_app', 'order_discounts', 'DELETE'),
--          has_table_privilege('sulimhadesk_app', 'order_discounts', 'INSERT');
-- Undo (only while no bill has been paid on the new build; the first two counts of the third query answer 0|0 and the
-- first query 0):
--   DROP TABLE IF EXISTS order_discounts;
--   ALTER TABLE order_items DROP CONSTRAINT IF EXISTS order_items_net_check, DROP COLUMN IF EXISTS item_discount,
--     DROP COLUMN IF EXISTS bill_discount_share, DROP COLUMN IF EXISTS net_amount;
--   ALTER TABLE ledger_settings DROP COLUMN IF EXISTS discount_staff_limit_pct;
--   DELETE FROM access_bundle_actions WHERE area = 'pos' AND action = 'pos_bill_discount';

SET lock_timeout = '5s';

BEGIN;

DO $$ BEGIN
  IF to_regproc('row_history_write') IS NULL OR to_regproc('no_truncate') IS NULL THEN
    RAISE EXCEPTION '079 needs migrations 056 and 057 first (row_history_write, no_truncate)';
  END IF;
  IF to_regclass('access_bundle_actions') IS NULL THEN
    RAISE EXCEPTION '079 needs migration 062 first (access_bundle_actions)';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS order_discounts (
  id             serial PRIMARY KEY,
  order_id       integer NOT NULL REFERENCES orders(id),
  order_item_id  integer REFERENCES order_items(id),
  scope          text NOT NULL,
  source         text NOT NULL,
  method         text NOT NULL,
  value          numeric(12,2) NOT NULL,
  amount         numeric(12,2) NOT NULL,
  reason         text NOT NULL,
  reverses_id    integer REFERENCES order_discounts(id),
  created_by     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_discounts_order_idx ON order_discounts(order_id);
CREATE INDEX IF NOT EXISTS order_discounts_created_idx ON order_discounts(created_at);
-- one reversal per row
CREATE UNIQUE INDEX IF NOT EXISTS order_discounts_one_reversal_idx ON order_discounts(reverses_id) WHERE reverses_id IS NOT NULL;

DO $$ BEGIN
  ALTER TABLE order_discounts DROP CONSTRAINT IF EXISTS order_discounts_scope_check;
  ALTER TABLE order_discounts ADD CONSTRAINT order_discounts_scope_check CHECK ((scope = 'item' AND order_item_id IS NOT NULL) OR (scope = 'bill' AND order_item_id IS NULL));
  ALTER TABLE order_discounts DROP CONSTRAINT IF EXISTS order_discounts_source_check;
  ALTER TABLE order_discounts ADD CONSTRAINT order_discounts_source_check CHECK (source IN ('staff', 'loyalty_reward', 'event_reward', 'legacy'));
  ALTER TABLE order_discounts DROP CONSTRAINT IF EXISTS order_discounts_method_check;
  ALTER TABLE order_discounts ADD CONSTRAINT order_discounts_method_check CHECK (method IN ('amount', 'percent') AND (method <> 'percent' OR (value > 0 AND value <= 100)));
  ALTER TABLE order_discounts DROP CONSTRAINT IF EXISTS order_discounts_amount_check;
  ALTER TABLE order_discounts ADD CONSTRAINT order_discounts_amount_check CHECK (amount >= 0 AND value > 0);
  ALTER TABLE order_discounts DROP CONSTRAINT IF EXISTS order_discounts_reason_check;
  ALTER TABLE order_discounts ADD CONSTRAINT order_discounts_reason_check CHECK (length(btrim(reason)) > 0);
END $$;

ALTER TABLE order_items ADD COLUMN IF NOT EXISTS item_discount numeric(12,2) NOT NULL DEFAULT 0;
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS bill_discount_share numeric(12,2);
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS net_amount numeric(12,2);
DO $$ BEGIN
  ALTER TABLE order_items DROP CONSTRAINT IF EXISTS order_items_net_check;
  ALTER TABLE order_items ADD CONSTRAINT order_items_net_check CHECK (net_amount IS NULL OR (net_amount >= 0 AND net_amount = subtotal - item_discount - COALESCE(bill_discount_share, 0)));
END $$;

ALTER TABLE ledger_settings ADD COLUMN IF NOT EXISTS discount_staff_limit_pct numeric(5,2);
DO $$ BEGIN
  ALTER TABLE ledger_settings DROP CONSTRAINT IF EXISTS ledger_settings_discount_limit_check;
  ALTER TABLE ledger_settings ADD CONSTRAINT ledger_settings_discount_limit_check CHECK (discount_staff_limit_pct IS NULL OR (discount_staff_limit_pct > 0 AND discount_staff_limit_pct <= 100));
END $$;

DROP TRIGGER IF EXISTS order_discounts_row_history ON order_discounts;
CREATE TRIGGER order_discounts_row_history AFTER UPDATE OR DELETE ON order_discounts FOR EACH ROW EXECUTE FUNCTION row_history_write('id');
DROP TRIGGER IF EXISTS order_discounts_no_truncate ON order_discounts;
CREATE TRIGGER order_discounts_no_truncate BEFORE TRUNCATE ON order_discounts FOR EACH STATEMENT EXECUTE FUNCTION no_truncate();

-- "Give bill discounts" was part of changing orders on the POS: a custom bundle that could do that keeps it (built-in bundles
-- follow the code: the supervisor, staff, head chef and head barista)
INSERT INTO access_bundle_actions (bundle_id, area, action)
SELECT DISTINCT a.bundle_id, 'pos', 'pos_bill_discount'
FROM access_bundle_areas a JOIN access_bundles b ON b.id = a.bundle_id AND b.builtin_key IS NULL
WHERE a.area = 'pos' AND a.level = 'edit'
ON CONFLICT DO NOTHING;
INSERT INTO access_bundle_actions (bundle_id, area, action)
SELECT DISTINCT x.bundle_id, 'pos', 'pos_bill_discount'
FROM access_bundle_actions x JOIN access_bundles b ON b.id = x.bundle_id AND b.builtin_key IS NULL
WHERE x.area = 'pos' AND x.action = 'change'
ON CONFLICT DO NOTHING;

COMMIT;

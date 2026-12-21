-- 064_count_cycle_cash_voucher.sql (Build 13 Part A, owner's brief 2026-12-21 with addendum 1)
-- A1 the stock count cycle: stock_count_settings holds, per department, how often everything is counted (cycle_days,
--    default 15) and how soon a counted item is offered again (gap_days, default 12). The admin changes them on the
--    Counts tab. Nothing about how a count is posted, approved or valued changes.
-- A2 a purchase without a bill (the cash voucher): a purchase bill with kind 'cash_voucher', paid from the cash drawer
--    (the petty cash the app already uses), numbered in the drawer's CV series, with no PAN, no VAT and no TDS. The seller
--    may be an existing supplier or free text, so supplier_id may be empty on such a row (a bill keeps its supplier: the
--    app refuses a bill without one). New columns say where it was bought, who bought it, why there is no bill and when the
--    accountant reviewed it. payables_settings gets the two warning amounts (Rs 5,000 and Rs 25,000, editable).
--    A request sent by a kitchen or drinks role waits like a bill request, so its supplier may be empty too.
-- A3 closing the cash drawer is its own action (drawer_close). The access rows below keep every bundle's meaning:
--    a custom bundle that could close the drawer (Edit, or Change, on the Cash drawer) gets drawer_close; one that could
--    enter purchase bills (Edit, or Add, on Purchase bills) gets cash_voucher_add; a custom bundle of the accountant that
--    sees Purchase bills gets cash_voucher_review (built-in bundles follow the code, which gives the same roles). Each
--    bundle that gets an action is listed by a NOTICE.
--
-- Run (after a backup, BEFORE ./deploy.sh: the new API reads these columns; the old API ignores them):
--   sudo -u postgres psql cafenexus -X -v ON_ERROR_STOP=1 < /mnt/e/lhc_cafe/db/migrations/064_count_cycle_cash_voucher.sql
--   sudo -u postgres psql cafenexus -XAtc "SELECT sulimhadesk_app_grants();"     -- when the app role is in use (docs/ird/db-role.md)
-- Idempotent: a second run changes nothing.
-- Checks (read-only):
--   SELECT department, cycle_days, gap_days FROM stock_count_settings ORDER BY 1;                -- drink 15 12, kitchen 15 12
--   SELECT is_nullable FROM information_schema.columns WHERE table_name = 'purchase_bills' AND column_name = 'supplier_id';  -- YES
--   SELECT cv_warn_amount, cv_cost_limit FROM payables_settings;                                  -- 5000.00 25000.00 (or no row yet)
--   SELECT count(*) FROM purchase_bills WHERE kind = 'cash_voucher';                              -- 0 before deploy.sh
--   SELECT conname FROM pg_constraint WHERE conname IN ('purchase_bills_kind_chk', 'purchase_bills_pan_chk') ORDER BY 1;  -- both rows
-- Undo (only with the previous API deployed again and no cash voucher entered; it is tidying only):
--   BEGIN; DROP TABLE stock_count_settings;
--     ALTER TABLE purchase_bills DROP COLUMN cv_from, DROP COLUMN cv_bought_by, DROP COLUMN cv_reason, DROP COLUMN cv_reason_note,
--       DROP COLUMN cv_big_reason, DROP COLUMN cv_reviewed_by, DROP COLUMN cv_reviewed_at;
--     ALTER TABLE payables_settings DROP COLUMN cv_warn_amount, DROP COLUMN cv_cost_limit;
--     DELETE FROM access_bundle_actions WHERE action IN ('drawer_close', 'cash_voucher_add', 'cash_voucher_review');
--     ALTER TABLE purchase_bills DROP CONSTRAINT purchase_bills_kind_chk, ADD CONSTRAINT purchase_bills_kind_chk
--       CHECK (kind IN ('purchase','opening') AND (kind = 'purchase' OR (terms = 'credit' AND vat_amount = 0)));
--     ALTER TABLE purchase_bills DROP CONSTRAINT purchase_bills_pan_chk, ADD CONSTRAINT purchase_bills_pan_chk CHECK (supplier_pan ~ '^[0-9]{9}$');
--   COMMIT;   (supplier_id stays nullable: setting NOT NULL again fails once a cash voucher without a supplier exists)
BEGIN;

CREATE TABLE IF NOT EXISTS stock_count_settings (
  department text PRIMARY KEY CHECK (department IN ('kitchen', 'drink')),
  cycle_days integer NOT NULL DEFAULT 15 CHECK (cycle_days BETWEEN 1 AND 90),
  gap_days integer NOT NULL DEFAULT 12 CHECK (gap_days BETWEEN 1 AND 90),
  updated_by text,
  updated_at timestamptz,
  CHECK (gap_days <= cycle_days)
);
INSERT INTO stock_count_settings (department) VALUES ('kitchen'), ('drink') ON CONFLICT DO NOTHING;

ALTER TABLE purchase_bills ALTER COLUMN supplier_id DROP NOT NULL;
ALTER TABLE purchase_bills ADD COLUMN IF NOT EXISTS cv_from text;           -- where or from whom (free text, or the supplier's name)
ALTER TABLE purchase_bills ADD COLUMN IF NOT EXISTS cv_bought_by text;      -- who bought it (the login that entered it by default)
ALTER TABLE purchase_bills ADD COLUMN IF NOT EXISTS cv_reason text;         -- why there is no bill (the pick-list)
ALTER TABLE purchase_bills ADD COLUMN IF NOT EXISTS cv_reason_note text;    -- its words ("Other", or more detail)
ALTER TABLE purchase_bills ADD COLUMN IF NOT EXISTS cv_big_reason text;     -- required above the warning amount
ALTER TABLE purchase_bills ADD COLUMN IF NOT EXISTS cv_reviewed_by text;    -- the accountant's monthly sign-off
ALTER TABLE purchase_bills ADD COLUMN IF NOT EXISTS cv_reviewed_at timestamptz;
CREATE INDEX IF NOT EXISTS purchase_bills_cash_voucher_idx ON purchase_bills (bill_date) WHERE kind = 'cash_voucher';
-- The kind check of 007 allows only 'purchase' and 'opening', and 005's PAN check needs nine digits. A cash voucher is paid
-- from the drawer, in cash, with no VAT and no PAN; every other row keeps exactly the old rules. (Dropped and added again,
-- so a second run gives the same definition.)
ALTER TABLE purchase_bills DROP CONSTRAINT IF EXISTS purchase_bills_kind_chk;
ALTER TABLE purchase_bills ADD CONSTRAINT purchase_bills_kind_chk CHECK (
  (kind = 'purchase')
  OR (kind = 'opening' AND terms = 'credit' AND vat_amount = 0)
  OR (kind = 'cash_voucher' AND terms = 'cash' AND paid_via = 'drawer' AND vat_amount = 0));
ALTER TABLE purchase_bills DROP CONSTRAINT IF EXISTS purchase_bills_pan_chk;
ALTER TABLE purchase_bills ADD CONSTRAINT purchase_bills_pan_chk CHECK (
  (kind = 'cash_voucher' AND supplier_pan = '') OR supplier_pan ~ '^[0-9]{9}$');

ALTER TABLE purchase_bill_requests ALTER COLUMN supplier_id DROP NOT NULL;

ALTER TABLE payables_settings ADD COLUMN IF NOT EXISTS cv_warn_amount numeric(12,2) NOT NULL DEFAULT 5000;
ALTER TABLE payables_settings ADD COLUMN IF NOT EXISTS cv_cost_limit numeric(12,2) NOT NULL DEFAULT 25000;

-- the new actions, for custom bundles that did the same work before
DO $$
DECLARE r record;
BEGIN
  IF to_regclass('access_bundle_actions') IS NULL THEN RAISE NOTICE 'access_bundle_actions is missing (migration 062 not run): no bundle rows added'; RETURN; END IF;
  FOR r IN
    WITH want AS (
      SELECT a.bundle_id, 'cash_drawer' AS area, 'drawer_close' AS action FROM access_bundle_areas a WHERE a.area = 'cash_drawer' AND a.level = 'edit'
      UNION SELECT x.bundle_id, 'cash_drawer', 'drawer_close' FROM access_bundle_actions x WHERE x.area = 'cash_drawer' AND x.action = 'change'
      UNION SELECT a.bundle_id, 'purchases', 'cash_voucher_add' FROM access_bundle_areas a WHERE a.area = 'purchases' AND a.level = 'edit'
      UNION SELECT x.bundle_id, 'purchases', 'cash_voucher_add' FROM access_bundle_actions x WHERE x.area = 'purchases' AND x.action = 'add'
      UNION SELECT a.bundle_id, 'purchases', 'cash_voucher_review' FROM access_bundle_areas a JOIN role_bundles rb ON rb.bundle_id = a.bundle_id AND rb.role = 'accountant'
        WHERE a.area = 'purchases' AND a.level IN ('view', 'edit')
    ), ins AS (
      INSERT INTO access_bundle_actions (bundle_id, area, action)
      SELECT w.bundle_id, w.area, w.action FROM want w JOIN access_bundles b ON b.id = w.bundle_id AND b.builtin_key IS NULL
      ON CONFLICT DO NOTHING RETURNING bundle_id, area, action
    )
    SELECT b.name, ins.area, ins.action FROM ins JOIN access_bundles b ON b.id = ins.bundle_id ORDER BY 1, 3
  LOOP
    RAISE NOTICE 'bundle "%" now has % on %', r.name, r.action, r.area;
  END LOOP;
END $$;

COMMIT;

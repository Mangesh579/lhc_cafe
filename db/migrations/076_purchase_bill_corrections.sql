-- 076_purchase_bill_corrections.sql (owner's brief 2026-12-25, branch bill-corrections; the accountant's answers of 2026-12-24)
-- A purchase bill or cash voucher may be corrected (items, quantities, prices, supplier, date) with a reason, by the new page
-- action "Correct purchase bills" (the admin by default), while its day is not locked and its VAT month is not filed; items
-- missing from a saved bill are added later to the same bill number ("Add missing items").
--   purchase_bill_corrections: one row per correction or addition: the reason, who, when, the bill as it was and as it became
--     (JSON), the supplier's paper total for an addition. Insert-only for the app role (db/roles/app_role.sql insert_only:
--     26 protected tables, so re-run app_role.sql), row history and the TRUNCATE guard (056's and 057's functions). A tax
--     record (purchases), so the IRD pack counts it: 28 tables keep history, 31 refuse TRUNCATE.
--   purchase_bill_items.replaced_by: a line a correction took off keeps its row (price history, expenses and received waste
--     point at it) and names the correction.
--   purchase_bills.parent_bill_id: an addition is its own row with the same supplier bill number, linked to its bill, so the
--     duplicate index leaves additions out (a second bill with the same PAN and number is still refused).
-- Stored values of existing rows are not changed: every existing line has replaced_by NULL, every bill parent_bill_id NULL.
--
-- Run (after a backup, BEFORE ./deploy.sh; the new API reads the new columns):
--   sudo -u postgres psql cafenexus -X -v ON_ERROR_STOP=1 < /mnt/e/lhc_cafe/db/migrations/076_purchase_bill_corrections.sql
--   sudo -u postgres psql cafenexus -X -v ON_ERROR_STOP=1 < /mnt/e/lhc_cafe/db/roles/app_role.sql   -- the file changed: 26 tables
-- Needs 056/057 (row_history_write, no_truncate); stops with a clear error without them. Idempotent: a second run changes nothing.
-- Proof (read-only). Expected: 0; then 2 (the triggers); then 0|0; then the index definition ending in
-- "WHERE ((status = 'active'::text) AND (parent_bill_id IS NULL))"; then f|f|t (when the app role exists):
--   SELECT count(*) FROM purchase_bill_corrections;
--   SELECT count(*) FROM pg_trigger WHERE tgrelid = 'purchase_bill_corrections'::regclass AND NOT tgisinternal
--     AND tgname IN ('purchase_bill_corrections_row_history', 'purchase_bill_corrections_no_truncate');
--   SELECT (SELECT count(*) FROM purchase_bill_items WHERE replaced_by IS NOT NULL), (SELECT count(*) FROM purchase_bills WHERE parent_bill_id IS NOT NULL);
--   SELECT indexdef FROM pg_indexes WHERE indexname = 'purchase_bills_no_duplicate_idx';
--   SELECT has_table_privilege('sulimhadesk_app', 'purchase_bill_corrections', 'UPDATE'), has_table_privilege('sulimhadesk_app', 'purchase_bill_corrections', 'DELETE'),
--          has_table_privilege('sulimhadesk_app', 'purchase_bill_corrections', 'INSERT');
-- Undo (only while no bill has been corrected or added to in the app; the first proof query answers 0):
--   DROP TABLE IF EXISTS purchase_bill_corrections;
--   ALTER TABLE purchase_bill_items DROP COLUMN IF EXISTS replaced_by;
--   DROP INDEX IF EXISTS purchase_bills_no_duplicate_idx;
--   CREATE UNIQUE INDEX purchase_bills_no_duplicate_idx ON purchase_bills(supplier_pan, bill_number_key) WHERE status = 'active';
--   ALTER TABLE purchase_bills DROP COLUMN IF EXISTS parent_bill_id;

SET lock_timeout = '5s';

BEGIN;

DO $$ BEGIN
  IF to_regproc('row_history_write') IS NULL OR to_regproc('no_truncate') IS NULL THEN
    RAISE EXCEPTION '076 needs migrations 056 and 057 first (row_history_write, no_truncate)';
  END IF;
END $$;

ALTER TABLE purchase_bills ADD COLUMN IF NOT EXISTS parent_bill_id integer REFERENCES purchase_bills(id);
ALTER TABLE purchase_bill_items ADD COLUMN IF NOT EXISTS replaced_by integer;

-- an addition carries its bill's PAN and number: the duplicate check is for bills, not for their additions
DROP INDEX IF EXISTS purchase_bills_no_duplicate_idx;
CREATE UNIQUE INDEX purchase_bills_no_duplicate_idx ON purchase_bills(supplier_pan, bill_number_key) WHERE status = 'active' AND parent_bill_id IS NULL;
CREATE INDEX IF NOT EXISTS purchase_bills_parent_idx ON purchase_bills(parent_bill_id) WHERE parent_bill_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS purchase_bill_corrections (
  id serial PRIMARY KEY,
  bill_id integer NOT NULL REFERENCES purchase_bills(id),
  kind text NOT NULL CHECK (kind IN ('correction', 'addition')),
  addition_bill_id integer REFERENCES purchase_bills(id),
  reason text NOT NULL CHECK (length(btrim(reason)) > 0),
  before jsonb,
  after jsonb NOT NULL,
  paper_total numeric(12,2),
  note text,
  made_by text NOT NULL,
  made_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS purchase_bill_corrections_bill_idx ON purchase_bill_corrections(bill_id);
-- a database built by drizzle push has the table without its checks and keys: give it the same
DO $$ BEGIN
  ALTER TABLE purchase_bill_corrections DROP CONSTRAINT IF EXISTS purchase_bill_corrections_kind_check;
  ALTER TABLE purchase_bill_corrections ADD CONSTRAINT purchase_bill_corrections_kind_check CHECK (kind IN ('correction', 'addition'));
  ALTER TABLE purchase_bill_corrections DROP CONSTRAINT IF EXISTS purchase_bill_corrections_reason_check;
  ALTER TABLE purchase_bill_corrections ADD CONSTRAINT purchase_bill_corrections_reason_check CHECK (length(btrim(reason)) > 0);
END $$;

DROP TRIGGER IF EXISTS purchase_bill_corrections_row_history ON purchase_bill_corrections;
CREATE TRIGGER purchase_bill_corrections_row_history AFTER UPDATE OR DELETE ON purchase_bill_corrections FOR EACH ROW EXECUTE FUNCTION row_history_write('id');
DROP TRIGGER IF EXISTS purchase_bill_corrections_no_truncate ON purchase_bill_corrections;
CREATE TRIGGER purchase_bill_corrections_no_truncate BEFORE TRUNCATE ON purchase_bill_corrections FOR EACH STATEMENT EXECUTE FUNCTION no_truncate();

COMMIT;

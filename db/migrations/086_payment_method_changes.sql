-- 086_payment_method_changes.sql (owner's brief 2027-01-02, branch change-payment-method)
-- After a payment is recorded, its payment method can be corrected from the Order Log (cash, QR, card machine; never credit),
-- with a reason, by the page action "Change a payment method" (the admin by default). The amount never changes.
--   payment_method_changes: one row per correction: the bill, the payment part, the old and the new method, the reason, who,
--     when and the request number (083). Insert-only for the app role (db/roles/app_role.sql insert_only: 32 protected tables with 085's,
--     so re-run app_role.sql), row history and the TRUNCATE guard (056's and 057's functions). A tax record (how a bill was
--     paid), so the IRD pack counts it: 30 tables keep history, 33 refuse TRUNCATE.
-- Stored values of existing rows are not changed, and no existing table is altered.
--
-- Run (after a backup, BEFORE ./deploy.sh; the new API reads the new table on every order list):
--   sudo -u postgres psql cafenexus -X -v ON_ERROR_STOP=1 < /mnt/e/lhc_cafe/db/migrations/086_payment_method_changes.sql
--   sudo -u postgres psql cafenexus -X -v ON_ERROR_STOP=1 < /mnt/e/lhc_cafe/db/roles/app_role.sql   -- the file changed: 32 protected tables
-- Needs 056/057 (row_history_write, no_truncate) and 083 (action_requests); stops with a clear error without them.
-- Independent of 085. Idempotent: a second run changes nothing.
-- Proof (read-only). Expected: 0; then 2 (the triggers); then f|f|t (when the app role exists):
--   SELECT count(*) FROM payment_method_changes;
--   SELECT count(*) FROM pg_trigger WHERE tgrelid = 'payment_method_changes'::regclass AND NOT tgisinternal
--     AND tgname IN ('payment_method_changes_row_history', 'payment_method_changes_no_truncate');
--   SELECT has_table_privilege('sulimhadesk_app', 'payment_method_changes', 'UPDATE'), has_table_privilege('sulimhadesk_app', 'payment_method_changes', 'DELETE'),
--          has_table_privilege('sulimhadesk_app', 'payment_method_changes', 'INSERT');
-- Undo (only while the first proof query answers 0, and with the older API running):
--   DROP TABLE IF EXISTS payment_method_changes;

SET lock_timeout = '5s';

BEGIN;

DO $$ BEGIN
  IF to_regproc('row_history_write') IS NULL OR to_regproc('no_truncate') IS NULL THEN
    RAISE EXCEPTION '086 needs migrations 056 and 057 first (row_history_write, no_truncate)';
  END IF;
  IF to_regclass('action_requests') IS NULL THEN
    RAISE EXCEPTION '086 needs migration 083 first (action_requests)';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS payment_method_changes (
  id          serial PRIMARY KEY,
  order_id    integer NOT NULL REFERENCES orders(id),
  payment_id  integer NOT NULL REFERENCES order_payments(id),
  old_method  text NOT NULL,
  new_method  text NOT NULL,
  amount      numeric(12,2) NOT NULL,
  reason      text NOT NULL,
  request_id  text,
  changed_by  text NOT NULL,
  changed_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS payment_method_changes_order_idx ON payment_method_changes(order_id);
CREATE INDEX IF NOT EXISTS payment_method_changes_changed_idx ON payment_method_changes(changed_at);

-- a database built by drizzle push has the table without its checks: give it the same
DO $$ BEGIN
  ALTER TABLE payment_method_changes DROP CONSTRAINT IF EXISTS payment_method_changes_methods_check;
  ALTER TABLE payment_method_changes ADD CONSTRAINT payment_method_changes_methods_check CHECK (
    old_method IN ('cash', 'nabil_qr', 'card_nabil', 'card_hbl', 'card_sulimha_nabil', 'card_sulimha_hbl', 'card', 'esewa', 'qr')
    AND new_method IN ('cash', 'nabil_qr', 'card_nabil', 'card_hbl', 'card_sulimha_nabil', 'card_sulimha_hbl')
    AND old_method <> new_method);
  ALTER TABLE payment_method_changes DROP CONSTRAINT IF EXISTS payment_method_changes_amount_check;
  ALTER TABLE payment_method_changes ADD CONSTRAINT payment_method_changes_amount_check CHECK (amount > 0);
  ALTER TABLE payment_method_changes DROP CONSTRAINT IF EXISTS payment_method_changes_reason_check;
  ALTER TABLE payment_method_changes ADD CONSTRAINT payment_method_changes_reason_check CHECK (length(btrim(reason)) > 0);
END $$;

DROP TRIGGER IF EXISTS payment_method_changes_row_history ON payment_method_changes;
CREATE TRIGGER payment_method_changes_row_history AFTER UPDATE OR DELETE ON payment_method_changes FOR EACH ROW EXECUTE FUNCTION row_history_write('id');
DROP TRIGGER IF EXISTS payment_method_changes_no_truncate ON payment_method_changes;
CREATE TRIGGER payment_method_changes_no_truncate BEFORE TRUNCATE ON payment_method_changes FOR EACH STATEMENT EXECUTE FUNCTION no_truncate();

COMMIT;

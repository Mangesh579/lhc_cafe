-- 074_accounting_choices.sql (the accountant's answers, owner's brief 2026-12-22; branch ird-accountant-answers)
-- The choices that follow the accountant's answers (docs/ird/accountant-answers.md) become settings the admin changes on
-- Settings > Accountant's choices instead of numbers in the code: how long VAT and income-tax records are kept, the single
-- cash payment limit for cash vouchers, the VAT return's due day (the 25th of the next BS month), where VAT that cannot
-- be claimed goes (the cost of the purchase) and, answer 8 (owner, 2026-12-22), the account an old bill recorded only
-- (stock already counted) is debited to: 5150 Stock adjustment, so a stock count's gain for the same goods is cancelled.
-- accounting_choices is a history: a change is a new row that applies from the day it is made (Nepal day); no row is ever
-- changed or deleted by the app, so a day or month already locked or filed keeps the value it had. The value in force on a
-- day is the newest row (highest id) of that key whose from_day is on or before the day.
-- Protection (owner, 2026-12-22): insert-only for the app role (db/roles/app_role.sql lists it under insert_only: 25 protected
-- tables, so re-run app_role.sql, not only the function), row history and the TRUNCATE guard (056's and 057's functions).
-- Numbered 074 because Build 20 (073) came first; the two touch different tables.
--
-- Run (after a backup, AFTER 073, BEFORE ./deploy.sh; the new API reads the table):
--   sudo -u postgres psql cafenexus -X -v ON_ERROR_STOP=1 < /tmp/074.sql
--   sudo -u postgres psql cafenexus -X -v ON_ERROR_STOP=1 < /mnt/e/lhc_cafe/db/roles/app_role.sql   -- the file changed: 25 tables
-- Needs 056/057 (row_history_write, no_truncate); stops with a clear error without them. Idempotent: a second run changes nothing.
-- Proof (read-only). Expected: the 7 keys (cost, 5, 25000.00 unless the admin changed the limit, 5150, 6, 25, 1 in key order:
-- cv_cost_limit, income_tax_retention_years, nonclaimable_vat, recorded_only_account, vat_due_day, vat_due_months_after,
-- vat_retention_years); then 0; then 2 (the triggers); then f|f|t (when the app role exists):
--   SELECT key, value FROM accounting_choices ORDER BY key;
--   SELECT count(*) FROM accounting_choices a JOIN payables_settings p ON p.id = 1
--     WHERE a.key = 'cv_cost_limit' AND a.value::numeric <> p.cv_cost_limit;
--   SELECT count(*) FROM pg_trigger WHERE tgrelid = 'accounting_choices'::regclass AND NOT tgisinternal
--     AND tgname IN ('accounting_choices_row_history', 'accounting_choices_no_truncate');
--   SELECT has_table_privilege('sulimhadesk_app', 'accounting_choices', 'UPDATE'), has_table_privilege('sulimhadesk_app', 'accounting_choices', 'DELETE'),
--          has_table_privilege('sulimhadesk_app', 'accounting_choices', 'INSERT');
-- Undo (only while no one has changed a choice in the app):
--   DROP TABLE IF EXISTS accounting_choices;

SET lock_timeout = '5s';

BEGIN;

DO $$ BEGIN
  IF to_regproc('row_history_write') IS NULL OR to_regproc('no_truncate') IS NULL THEN
    RAISE EXCEPTION '074 needs migrations 056 and 057 first (row_history_write, no_truncate)';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS accounting_choices (
  id serial PRIMARY KEY,
  key text NOT NULL CHECK (key IN ('vat_retention_years', 'income_tax_retention_years', 'cv_cost_limit', 'vat_due_day', 'vat_due_months_after', 'nonclaimable_vat', 'recorded_only_account')),
  value text NOT NULL,
  from_day date NOT NULL,
  set_by text NOT NULL,
  set_at timestamptz NOT NULL DEFAULT now(),
  note text
);
CREATE INDEX IF NOT EXISTS accounting_choices_key_day ON accounting_choices (key, from_day, id);

-- the values in force today, from the start of time; the cash voucher limit as the admin last set it
INSERT INTO accounting_choices (key, value, from_day, set_by, note)
SELECT k, v, DATE '2000-01-01', 'migration 074', 'the accountant''s answer (2026-12-22)'
FROM (VALUES
  ('vat_retention_years', '6'),
  ('income_tax_retention_years', '5'),
  ('cv_cost_limit', COALESCE((SELECT cv_cost_limit::numeric(14,2)::text FROM payables_settings WHERE id = 1), '25000.00')),
  ('vat_due_day', '25'),
  ('vat_due_months_after', '1'),
  ('nonclaimable_vat', 'cost'),
  ('recorded_only_account', '5150')
) AS s(k, v)
WHERE NOT EXISTS (SELECT 1 FROM accounting_choices a WHERE a.key = s.k);
-- a database built by drizzle push has the table without the key list: give it the same check (the 7 keys)
DO $$ BEGIN
  ALTER TABLE accounting_choices DROP CONSTRAINT IF EXISTS accounting_choices_key_check;
  ALTER TABLE accounting_choices ADD CONSTRAINT accounting_choices_key_check CHECK (key IN ('vat_retention_years', 'income_tax_retention_years',
    'cv_cost_limit', 'vat_due_day', 'vat_due_months_after', 'nonclaimable_vat', 'recorded_only_account'));
END $$;

DROP TRIGGER IF EXISTS accounting_choices_row_history ON accounting_choices;
CREATE TRIGGER accounting_choices_row_history AFTER UPDATE OR DELETE ON accounting_choices FOR EACH ROW EXECUTE FUNCTION row_history_write('id');
DROP TRIGGER IF EXISTS accounting_choices_no_truncate ON accounting_choices;
CREATE TRIGGER accounting_choices_no_truncate BEFORE TRUNCATE ON accounting_choices FOR EACH STATEMENT EXECUTE FUNCTION no_truncate();

COMMIT;

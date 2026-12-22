-- 074_accounting_choices.sql (the accountant's answers, owner's brief 2026-12-22; branch ird-accountant-answers)
-- The choices that follow the accountant's answers (docs/ird/accountant-answers.md) become settings the admin changes on
-- Settings > Accountant's choices instead of numbers in the code: how long VAT and income-tax records are kept, the single
-- cash payment limit for cash vouchers, the VAT return's due day (the 25th of the next BS month) and where VAT that cannot
-- be claimed goes (the cost of the purchase).
-- accounting_choices is a history: a change is a new row that applies from the day it is made (Nepal day); no row is ever
-- changed or deleted by the app, so a day or month already locked or filed keeps the value it had. The value in force on a
-- day is the newest row (highest id) of that key whose from_day is on or before the day.
-- Numbered 074 because Build 20 (ird-build-20) takes 073; the two touch different tables and run in either order.
-- app_role.sql does not change: an ordinary table (24 protected tables).
--
-- Run (after a backup, BEFORE ./deploy.sh; the new API reads the table):
--   sudo -u postgres psql cafenexus -X -v ON_ERROR_STOP=1 < /tmp/074.sql
--   sudo -u postgres psql cafenexus -XAtc "SELECT sulimhadesk_app_grants();"     -- the app role's rights on the new table
-- Idempotent: a second run changes nothing.
-- Proof (read-only; expected: the 6 keys with 6, 5, the cash voucher limit now in force (25000.00 unless the admin changed it), 25,
-- 1 and cost; then 0):
--   SELECT key, value FROM accounting_choices ORDER BY key;
--   SELECT count(*) FROM accounting_choices a JOIN payables_settings p ON p.id = 1
--     WHERE a.key = 'cv_cost_limit' AND a.value::numeric <> p.cv_cost_limit;
-- Undo (only while no one has changed a choice in the app):
--   DROP TABLE IF EXISTS accounting_choices;

SET lock_timeout = '5s';

BEGIN;
CREATE TABLE IF NOT EXISTS accounting_choices (
  id serial PRIMARY KEY,
  key text NOT NULL CHECK (key IN ('vat_retention_years', 'income_tax_retention_years', 'cv_cost_limit', 'vat_due_day', 'vat_due_months_after', 'nonclaimable_vat')),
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
  ('nonclaimable_vat', 'cost')
) AS s(k, v)
WHERE NOT EXISTS (SELECT 1 FROM accounting_choices a WHERE a.key = s.k);
COMMIT;

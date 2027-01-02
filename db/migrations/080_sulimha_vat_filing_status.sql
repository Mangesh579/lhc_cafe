-- 080_sulimha_vat_filing_status.sql (branch vat-filing-step1; docs/design/vat-return-and-fees.md section 8, steps 1 and 2)
-- A Sulimha VAT filing gets a status, so a mistyped filing can be put right and a filing that never happened can be voided.
-- The old row always stays, with who, when and why. Nothing here posts to any ledger.
--
--   sulimha_vat_filings  from insert-only (070) to void-only: a row goes from active to void once, with a reason, and
--                        nothing else on it ever changes (044's function hotel_settlement_void_only). Never deleted, never
--                        emptied; row history as before.
--     status                            active | void; every filing there is today stays active
--     void_reason, voided_by, voided_at all three required on a voided row
--     replaces_id, replace_kind         the voided filing this row replaces: 'record' = its record was corrected (the VAT
--                                       figures are the same); 'amended' is kept for a later build (the accountant's Q1)
--     paid_from                         nabil | hbl | cash: the account the money left (paid_from_note, free text, stays)
--     totals                            the return's totals by kind and rate, frozen at filing; NULL on earlier filings
--   One ACTIVE filing a month (it was one filing a month): the constraint sulimha_vat_filings_month becomes the partial
--   unique index sulimha_vat_filings_active_month.
--   accounting_choices  one more key, vat_reminder_days (25): how many days before the due day the Owner page starts to
--                       remind of Sulimha's return. The admin changes it on Settings > Accountant's choices.
-- db/roles/app_role.sql changed: sulimha_vat_filings moves from insert_only to no_delete, so re-run the whole file, once,
-- after 080 to 084 (release-2: 30 protected tables, the 30th is 081's). This migration alone adds none, and the owner check stays 29|32 (no table and no history or TRUNCATE trigger is added).
-- Page access: "Void a VAT filing" (the admin) and "Correct a VAT filing's record" (the admin and the accountant) are page
-- actions in the code; the built-in bundles follow it and no bundle row is written here. A role on a custom bundle gets
-- them when the admin ticks them.
--
-- Run (after a backup, BEFORE ./deploy.sh; the new API reads the new columns; the old API keeps working after it):
--   sudo -u postgres psql cafenexus -X -v ON_ERROR_STOP=1 < /mnt/e/lhc_cafe/db/migrations/080_sulimha_vat_filing_status.sql
--   sudo -u postgres psql cafenexus -X -v ON_ERROR_STOP=1 < /mnt/e/lhc_cafe/db/roles/app_role.sql   -- once, after 080 to 084: 30 tables
-- Needs 044, 070, 074 and 075 first; stops with a clear error without them. Idempotent: a second run changes nothing.
-- Proof (read-only). Expected: 8; then 0; then 1|0|1; then void_only, no_truncate, row_history (3 rows); then 25; then
-- t|f|t (when the app role exists):
--   SELECT count(*) FROM information_schema.columns WHERE table_name = 'sulimha_vat_filings'
--     AND column_name IN ('status','void_reason','voided_by','voided_at','replaces_id','replace_kind','paid_from','totals');
--   SELECT count(*) FROM sulimha_vat_filings WHERE status <> 'active';                                     -- before the first void
--   SELECT (SELECT count(*) FROM pg_indexes WHERE indexname = 'sulimha_vat_filings_active_month'),
--          (SELECT count(*) FROM pg_class WHERE relname = 'sulimha_vat_filings_month'),
--          (SELECT count(*) FROM pg_indexes WHERE indexname = 'sulimha_vat_filings_replaces');
--   SELECT replace(tgname, 'sulimha_vat_filings_', '') FROM pg_trigger WHERE tgrelid = 'sulimha_vat_filings'::regclass
--     AND NOT tgisinternal ORDER BY tgname = 'sulimha_vat_filings_void_only' DESC, tgname;
--   SELECT value FROM accounting_choices WHERE key = 'vat_reminder_days' ORDER BY id DESC LIMIT 1;
--   SELECT has_table_privilege('sulimhadesk_app', 'sulimha_vat_filings', 'UPDATE'), has_table_privilege('sulimhadesk_app', 'sulimha_vat_filings', 'DELETE'),
--          has_table_privilege('sulimhadesk_app', 'sulimha_vat_filings', 'INSERT');
-- Undo (only with the previous API deployed again, and only while no filing has been voided or corrected: the second proof
-- query answers 0; the previous API would count a voided filing as filed):
--   BEGIN; DROP TRIGGER sulimha_vat_filings_void_only ON sulimha_vat_filings;
--   CREATE TRIGGER sulimha_vat_filings_insert_only BEFORE UPDATE OR DELETE ON sulimha_vat_filings FOR EACH ROW EXECUTE FUNCTION ird_insert_only();
--   DROP INDEX sulimha_vat_filings_active_month, sulimha_vat_filings_replaces;
--   ALTER TABLE sulimha_vat_filings DROP COLUMN status, DROP COLUMN void_reason, DROP COLUMN voided_by, DROP COLUMN voided_at,
--     DROP COLUMN replaces_id, DROP COLUMN replace_kind, DROP COLUMN paid_from, DROP COLUMN totals,
--     ADD CONSTRAINT sulimha_vat_filings_month UNIQUE (bs_year, bs_month); COMMIT;
--   then the previous db/roles/app_role.sql. The accounting_choices row may stay: the previous API ignores a key it does not know.

SET lock_timeout = '5s';

BEGIN;

DO $$ BEGIN
  IF to_regclass('sulimha_vat_filings') IS NULL OR to_regproc('hotel_settlement_void_only') IS NULL OR to_regclass('accounting_choices') IS NULL
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'sulimha_vat_filings' AND column_name = 'late_fee') THEN
    RAISE EXCEPTION '080 needs migrations 044, 070, 074 and 075 first (hotel_settlement_void_only, sulimha_vat_filings with its late fee, accounting_choices)';
  END IF;
END $$;

-- a constant default: no row is rewritten and no UPDATE trigger fires
ALTER TABLE sulimha_vat_filings
  ADD COLUMN IF NOT EXISTS status       text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS void_reason  text,
  ADD COLUMN IF NOT EXISTS voided_by    text,
  ADD COLUMN IF NOT EXISTS voided_at    timestamp,
  ADD COLUMN IF NOT EXISTS replaces_id  integer,
  ADD COLUMN IF NOT EXISTS replace_kind text,
  ADD COLUMN IF NOT EXISTS paid_from    text,
  ADD COLUMN IF NOT EXISTS totals       jsonb;

ALTER TABLE sulimha_vat_filings DROP CONSTRAINT IF EXISTS sulimha_vat_filings_status_chk;
ALTER TABLE sulimha_vat_filings ADD CONSTRAINT sulimha_vat_filings_status_chk CHECK (status IN ('active','void'));
ALTER TABLE sulimha_vat_filings DROP CONSTRAINT IF EXISTS sulimha_vat_filings_void_chk;
ALTER TABLE sulimha_vat_filings ADD CONSTRAINT sulimha_vat_filings_void_chk CHECK (
  (status = 'active' AND void_reason IS NULL AND voided_by IS NULL AND voided_at IS NULL)
  OR (status = 'void' AND void_reason IS NOT NULL AND length(btrim(void_reason)) > 0 AND voided_by IS NOT NULL AND voided_at IS NOT NULL));
ALTER TABLE sulimha_vat_filings DROP CONSTRAINT IF EXISTS sulimha_vat_filings_replace_chk;
ALTER TABLE sulimha_vat_filings ADD CONSTRAINT sulimha_vat_filings_replace_chk CHECK (
  (replaces_id IS NULL) = (replace_kind IS NULL) AND (replace_kind IS NULL OR replace_kind IN ('record','amended')));
ALTER TABLE sulimha_vat_filings DROP CONSTRAINT IF EXISTS sulimha_vat_filings_paid_from_chk;
ALTER TABLE sulimha_vat_filings ADD CONSTRAINT sulimha_vat_filings_paid_from_chk CHECK (paid_from IS NULL OR paid_from IN ('nabil','hbl','cash'));
ALTER TABLE sulimha_vat_filings DROP CONSTRAINT IF EXISTS sulimha_vat_filings_replaces_fk;
ALTER TABLE sulimha_vat_filings ADD CONSTRAINT sulimha_vat_filings_replaces_fk FOREIGN KEY (replaces_id) REFERENCES sulimha_vat_filings(id);

-- one active filing a month, any number of voided ones; a voided filing is replaced once. A database made by drizzle push
-- has the old rule as an index, one made by 070 as a constraint: drop either.
ALTER TABLE sulimha_vat_filings DROP CONSTRAINT IF EXISTS sulimha_vat_filings_month;
DROP INDEX IF EXISTS sulimha_vat_filings_month;
CREATE UNIQUE INDEX IF NOT EXISTS sulimha_vat_filings_active_month ON sulimha_vat_filings (bs_year, bs_month) WHERE status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS sulimha_vat_filings_replaces ON sulimha_vat_filings (replaces_id) WHERE replaces_id IS NOT NULL;

DROP TRIGGER IF EXISTS sulimha_vat_filings_insert_only ON sulimha_vat_filings;
DROP TRIGGER IF EXISTS sulimha_vat_filings_void_only ON sulimha_vat_filings;
CREATE TRIGGER sulimha_vat_filings_void_only BEFORE UPDATE OR DELETE ON sulimha_vat_filings
  FOR EACH ROW EXECUTE FUNCTION hotel_settlement_void_only();

-- the two reprint keys are 085's and the last one is 086's: named here too, so that running this file again after them is not refused
ALTER TABLE accounting_choices DROP CONSTRAINT IF EXISTS accounting_choices_key_check;
ALTER TABLE accounting_choices ADD CONSTRAINT accounting_choices_key_check CHECK (key IN ('vat_retention_years', 'income_tax_retention_years',
  'cv_cost_limit', 'vat_due_day', 'vat_due_months_after', 'vat_reminder_days', 'nonclaimable_vat', 'recorded_only_account',
  'reprint_valid_hours', 'reprint_prints_allowed', 'tax_invoice_method_correction'));
INSERT INTO accounting_choices (key, value, from_day, set_by, note)
SELECT 'vat_reminder_days', '25', DATE '2000-01-01', 'migration 080', 'as LHC''s reminder: from the end of the month'
WHERE NOT EXISTS (SELECT 1 FROM accounting_choices WHERE key = 'vat_reminder_days');

COMMIT;

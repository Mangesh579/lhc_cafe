-- 084_paper_invoice_payment.sql (branch sulimha-journal, owner's brief 2026-12-29)
-- How a Sulimha paper invoice was paid, so the monthly paper-invoice summary (Hotel > Accounts > Journal) can show the taxable
-- amount, the VAT and the total by payment method. Paper invoices never kept it, and nothing else in the app knows it.
--   sulimha_paper_invoices.payment_method   cash, nabil_pos, hbl_pos, nabil_qr, hbl_qr, bank_nabil, bank_hbl, platform, unpaid,
--                                           mixed; empty on every line entered before this (shown as "Not recorded").
-- The general journal itself needs no table: it uses journal_entries and journal_lines.
-- No existing row is changed, and none can be: 069's trigger lets only a void change a line, so a line entered before this is
-- voided and entered again when its method matters. This migration changes no trigger, no grant and no protected-table
-- count, and needs nothing in db/roles/app_role.sql.
--
-- Run (after a backup, BEFORE ./deploy.sh; the new API reads the new column):
--   sudo -u postgres psql cafenexus -X -v ON_ERROR_STOP=1 < /mnt/e/lhc_cafe/db/migrations/084_paper_invoice_payment.sql
-- Needs 069; stops with a clear error without it. Does not need 080 to 083. Idempotent: a second run changes nothing.
-- Proof (read-only). Expected: payment_method|text|YES; then 1; then 0 (before the first new paper invoice); then 3:
--   SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name = 'sulimha_paper_invoices' AND column_name = 'payment_method';
--   SELECT count(*) FROM pg_constraint WHERE conrelid = 'sulimha_paper_invoices'::regclass AND conname = 'sulimha_paper_invoices_payment_chk';
--   SELECT count(*) FROM sulimha_paper_invoices WHERE payment_method IS NOT NULL;
--   SELECT count(*) FROM pg_trigger WHERE tgrelid = 'sulimha_paper_invoices'::regclass AND NOT tgisinternal;   -- void only, history, truncate guard
-- Undo (only with the previous API deployed again; the methods typed so far are lost):
--   ALTER TABLE sulimha_paper_invoices DROP COLUMN IF EXISTS payment_method;

SET lock_timeout = '5s';

BEGIN;

DO $$ BEGIN
  IF to_regclass('sulimha_paper_invoices') IS NULL THEN
    RAISE EXCEPTION '084 needs migration 069 first (sulimha_paper_invoices)';
  END IF;
END $$;

ALTER TABLE sulimha_paper_invoices ADD COLUMN IF NOT EXISTS payment_method text;
ALTER TABLE sulimha_paper_invoices DROP CONSTRAINT IF EXISTS sulimha_paper_invoices_payment_chk;
ALTER TABLE sulimha_paper_invoices ADD CONSTRAINT sulimha_paper_invoices_payment_chk CHECK (payment_method IS NULL OR payment_method IN
  ('cash', 'nabil_pos', 'hbl_pos', 'nabil_qr', 'hbl_qr', 'bank_nabil', 'bank_hbl', 'platform', 'unpaid', 'mixed'));

COMMIT;

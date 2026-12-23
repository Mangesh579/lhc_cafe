-- 075_sulimha_vat_late_fees.sql (Build 21, owner's brief 2026-12-23; branch ird-build-21)
-- A Sulimha VAT return filed after its due day also carries what the IRD portal shows on top of the VAT: a late fee,
-- interest and sometimes a penalty. IRD needs "amount paid" to equal what it asks, so the filing records them, and the
-- amount paid must equal VAT payable + late fee + interest + penalty. The app does not calculate them; they are typed as
-- the portal shows them. With all three 0 the filing is exactly as before (the stored figures, the return, its exports).
-- The owner's choice (2026-12-23, option A): record now, post nothing. Filing still posts nothing to Sulimha's ledger;
-- the VAT payment and these amounts post together in the later posting build, from the account the free-text
-- "Paid from (for the books later)" note names. A filing is never voided or corrected in the app (insert-only).
--
--   sulimha_vat_filings  (insert-only, 070; no table change but these columns)
--     late_fee, interest, penalty  numeric(14,2), nullable, default 0, never negative
--     date_paid                    the day the money was paid (optional; after the month, never in the future: the API)
--     payment_reference            the bank's or the portal's reference (optional)
--     note                         a note on the filing (optional; how a wrong filing was put right goes here, with the accountant)
--     paid_from_note               "Paid from (for the books later)", free text (optional; not an account)
--     sulimha_vat_filings_paid_chk amount_paid = payable + late fee + interest + penalty (NOT VALID: the rows before 075
--                                  are checked by the proof query below, not by the ALTER)
--   accounts (Sulimha's chart, under S5999 Expenses; not deductible; named like 2380/2390):
--     S7300 VAT late fee (to confirm with the accountant)
--     S7310 VAT interest (to confirm with the accountant)
--     S7320 VAT penalty (to confirm with the accountant)
--     No posting rule uses them yet.
-- db/roles/app_role.sql is unchanged (sulimha_vat_filings is already insert_only): 25 protected tables. ALTER TABLE ...
-- ADD COLUMN with a default fires no UPDATE trigger, so the insert-only trigger and row history are not touched.
--
-- Run (after a backup, BEFORE ./deploy.sh; the new API writes the columns):
--   sudo -u postgres psql cafenexus -X -v ON_ERROR_STOP=1 < /tmp/075.sql
-- Needs 047 and 070 first; stops with a clear error without them. Idempotent: a second run changes nothing.
-- Proof (read-only). Expected: 7; 0; 3 rows, each t|t; 0:
--   SELECT count(*) FROM information_schema.columns WHERE table_name = 'sulimha_vat_filings'
--     AND column_name IN ('late_fee','interest','penalty','date_paid','payment_reference','note','paid_from_note');   -- 7
--   SELECT count(*) FROM sulimha_vat_filings WHERE COALESCE(late_fee,0) + COALESCE(interest,0) + COALESCE(penalty,0) <> 0
--     OR abs(amount_paid - payable) >= 0.005;                                                              -- 0 (before any late filing)
--   SELECT code, name, is_postable, active FROM accounts WHERE code IN ('S7300','S7310','S7320') ORDER BY 1;   -- 3 rows, t|t
--   SELECT count(*) FROM journal_entries WHERE book = 'sulimha' AND source_type LIKE 'sulimha_vat%';      -- 0 (nothing posts)
-- Undo (only with the previous API deployed again and before any filing with a fee is entered):
--   BEGIN; ALTER TABLE sulimha_vat_filings DROP CONSTRAINT IF EXISTS sulimha_vat_filings_paid_chk,
--     DROP COLUMN late_fee, DROP COLUMN interest, DROP COLUMN penalty, DROP COLUMN date_paid, DROP COLUMN payment_reference,
--     DROP COLUMN note, DROP COLUMN paid_from_note;
--   DELETE FROM accounts WHERE code IN ('S7300','S7310','S7320'); COMMIT;

SET lock_timeout = '5s';

BEGIN;

DO $$ BEGIN
  IF to_regclass('sulimha_vat_filings') IS NULL OR NOT EXISTS (SELECT 1 FROM accounts WHERE code = 'S5999') THEN
    RAISE EXCEPTION '075 needs migrations 047 and 070 first (Sulimha''s chart, sulimha_vat_filings)';
  END IF;
END $$;

ALTER TABLE sulimha_vat_filings
  ADD COLUMN IF NOT EXISTS late_fee          numeric(14,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS interest          numeric(14,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS penalty           numeric(14,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS date_paid         date,
  ADD COLUMN IF NOT EXISTS payment_reference text,
  ADD COLUMN IF NOT EXISTS note              text,
  ADD COLUMN IF NOT EXISTS paid_from_note    text;

ALTER TABLE sulimha_vat_filings DROP CONSTRAINT IF EXISTS sulimha_vat_filings_fees_chk;
ALTER TABLE sulimha_vat_filings ADD CONSTRAINT sulimha_vat_filings_fees_chk CHECK (late_fee >= 0 AND interest >= 0 AND penalty >= 0);
ALTER TABLE sulimha_vat_filings DROP CONSTRAINT IF EXISTS sulimha_vat_filings_text_chk;
ALTER TABLE sulimha_vat_filings ADD CONSTRAINT sulimha_vat_filings_text_chk CHECK (
  (payment_reference IS NULL OR length(btrim(payment_reference)) BETWEEN 1 AND 60)
  AND (note IS NULL OR length(btrim(note)) BETWEEN 1 AND 300)
  AND (paid_from_note IS NULL OR length(btrim(paid_from_note)) BETWEEN 1 AND 120));
ALTER TABLE sulimha_vat_filings DROP CONSTRAINT IF EXISTS sulimha_vat_filings_paid_chk;
ALTER TABLE sulimha_vat_filings ADD CONSTRAINT sulimha_vat_filings_paid_chk
  CHECK (abs(amount_paid - (payable + COALESCE(late_fee,0) + COALESCE(interest,0) + COALESCE(penalty,0))) < 0.005) NOT VALID;

INSERT INTO accounts (code, book, name, type, normal_side, parent_code, is_header, is_postable, active, sort_order, created_by) VALUES
  ('S7300','sulimha','VAT late fee (to confirm with the accountant)','expense','debit','S5999',false,true,true,7300,'migration 075'),
  ('S7310','sulimha','VAT interest (to confirm with the accountant)','expense','debit','S5999',false,true,true,7310,'migration 075'),
  ('S7320','sulimha','VAT penalty (to confirm with the accountant)','expense','debit','S5999',false,true,true,7320,'migration 075')
ON CONFLICT (code) DO NOTHING;

COMMIT;

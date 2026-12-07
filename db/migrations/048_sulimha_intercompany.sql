-- 048_sulimha_intercompany.sql: Hotel H2b slice 3 (owner, 2026-12-07; docs/specs/step10-hotel.md 5.2)
-- Depends on 046 and 047. Run after them, after a backup. Idempotent.
--
-- 1. Sulimha's books start on 1 Magh 2083 = 2027-01-15 (2027-01-14 is 30 Poush); the opening is as at 2027-01-14.
--    The default and the stored setting move from 2027-01-14 to 2027-01-15, and so does the sulimha ledger's start date,
--    only while Sulimha's book is still empty (the same rule as Hotel > Settings). A date someone already changed is kept.
-- 2. Which of Sulimha's accounts paid LHC, so Sulimha's book can mirror LHC's documents:
--    customer_receipts.sulimha_account   an LHC receipt from Sulimha Durbar: S1100 (front desk cash), S1200 or S1210 (its banks)
--    settlements.sulimha_account         Sulimha's transfer of the café card money (Sulimha's machines): S1200 or S1210;
--                                        empty means the machine's own bank (Nabil POS: S1200, HBL POS: S1210)
--    LHC's own postings never read these columns: LHC's ledger is unchanged.
-- The mirror entries themselves need no new table: each is a sulimha journal entry with source_type 'lhc_entry' and
-- source_id = the LHC entry it mirrors (the unique index of 046 allows one per LHC entry).

BEGIN;

ALTER TABLE hotel_settings ALTER COLUMN sulimha_books_start SET DEFAULT DATE '2027-01-15';
UPDATE hotel_settings SET sulimha_books_start = DATE '2027-01-15' WHERE id = 1 AND sulimha_books_start = DATE '2027-01-14';
UPDATE ledger_settings SET start_date = DATE '2027-01-15', updated_by = 'migration 048', updated_at = now()
  WHERE book = 'sulimha' AND start_date = DATE '2027-01-14' AND opening_status = 'draft'
    AND NOT EXISTS (SELECT 1 FROM journal_entries WHERE book = 'sulimha');

ALTER TABLE customer_receipts ADD COLUMN IF NOT EXISTS sulimha_account text;
ALTER TABLE settlements ADD COLUMN IF NOT EXISTS sulimha_account text;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_receipts_sulimha_account_check') THEN
    ALTER TABLE customer_receipts ADD CONSTRAINT customer_receipts_sulimha_account_check
      CHECK (sulimha_account IS NULL OR sulimha_account IN ('S1100', 'S1200', 'S1210'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'settlements_sulimha_account_check') THEN
    ALTER TABLE settlements ADD CONSTRAINT settlements_sulimha_account_check
      CHECK (sulimha_account IS NULL OR (sulimha_account IN ('S1200', 'S1210') AND machine IN ('sulimha_nabil_pos', 'sulimha_hbl_pos')));
  END IF;
END $$;

COMMIT;

-- Checks after the run (read-only):
--   SELECT sulimha_books_start FROM hotel_settings WHERE id = 1;                                  -- 2027-01-15
--   SELECT book, start_date, opening_status FROM ledger_settings ORDER BY id;                     -- lhc 2026-12-16 ... | sulimha 2027-01-15 draft
--   SELECT column_default FROM information_schema.columns WHERE table_name = 'hotel_settings' AND column_name = 'sulimha_books_start';  -- '2027-01-15'::date
--   SELECT conname FROM pg_constraint WHERE conname LIKE '%sulimha_account_check' ORDER BY 1;     -- 2 rows
--   SELECT count(*) FROM customer_receipts WHERE sulimha_account IS NOT NULL;                     -- 0

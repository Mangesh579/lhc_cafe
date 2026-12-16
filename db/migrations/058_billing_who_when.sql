-- 058_billing_who_when.sql
-- Build 4 / B4 Part D, 2026-12-16 (procedure 6 घ: each record carries its entry time, its validity and the user). Hotel
-- tables only. Adds the entry time and the user where a hotel billing table had neither:
--   hotel_invoice_lines, hotel_credit_note_lines, hotel_room_nights, hotel_platform_settlement_lines: created_at (default
--   now()) and created_by (default the API's app.user of the transaction, lib/actor.ts; NULL when not set).
-- Existing rows keep NULL in both (the column is added first, the default set after, so no row gets the migration's time
-- as if it were its own); their time and user are those of their invoice, credit note, booking or settlement.
-- Not here: journal_lines (shared with LHC's book; its entry, journal_entries, has the time and user).
-- Nothing else changes: the insert-only triggers stay; no row is updated.
-- Idempotent. Run on the server AFTER a backup, after 057, BEFORE deploy.sh (root: feed it with <):
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < /mnt/e/lhc_cafe/db/migrations/058_billing_who_when.sql
-- Undo (the times and users of rows written since are lost):
--   ALTER TABLE hotel_invoice_lines DROP COLUMN created_at, DROP COLUMN created_by;   -- and the same on the other three
BEGIN;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['hotel_invoice_lines','hotel_credit_note_lines','hotel_room_nights','hotel_platform_settlement_lines'] LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS created_at timestamp', t);
    EXECUTE format('ALTER TABLE %I ALTER COLUMN created_at SET DEFAULT now()', t);
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS created_by text', t);
    EXECUTE format($f$ALTER TABLE %I ALTER COLUMN created_by SET DEFAULT NULLIF(current_setting('app.user', true), '')$f$, t);
  END LOOP;
END $$;

COMMIT;

-- Checks (read-only):
--   SELECT table_name, column_name, column_default FROM information_schema.columns
--    WHERE table_name IN ('hotel_invoice_lines','hotel_credit_note_lines','hotel_room_nights','hotel_platform_settlement_lines')
--      AND column_name IN ('created_at','created_by');   -- 8 rows

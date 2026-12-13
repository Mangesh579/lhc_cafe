-- 051_hotel_counter_sales.sql
-- Counter sales (owner, 2026-12-11): Sulimha sells souvenirs and other items to people who are not guests. A counter sale is
-- an ordinary Sulimha invoice (same SD- / SD-TI- series, lines, credit notes, print log, sales register) with no booking,
-- paid in full at the sale by one or more hotel_payments rows that point at the invoice instead of a booking.
--   hotel_invoices.reservation_id   may be NULL (a counter sale)
--   hotel_payments.reservation_id   may be NULL when invoice_id is set (a counter sale's payment or refund)
--   hotel_payments.invoice_id       new: the counter sale the payment or refund belongs to
-- No new table. Only relaxes two NOT NULLs and adds one column, one index and one check. Idempotent: safe to run twice.
-- Run on the server AFTER a backup, BEFORE deploy.sh (root: feed the file with <):
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < /tmp/051.sql

BEGIN;

ALTER TABLE hotel_invoices ALTER COLUMN reservation_id DROP NOT NULL;
ALTER TABLE hotel_payments ALTER COLUMN reservation_id DROP NOT NULL;
ALTER TABLE hotel_payments ADD COLUMN IF NOT EXISTS invoice_id integer REFERENCES hotel_invoices(id);
CREATE INDEX IF NOT EXISTS hotel_payments_invoice_idx ON hotel_payments(invoice_id) WHERE invoice_id IS NOT NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hotel_payments_owner_chk') THEN
    -- every payment belongs to a booking or to a counter sale (exactly one of them)
    ALTER TABLE hotel_payments ADD CONSTRAINT hotel_payments_owner_chk CHECK ((reservation_id IS NULL) <> (invoice_id IS NULL));
  END IF;
END $$;

COMMIT;

-- Checks (read-only):
--   SELECT is_nullable FROM information_schema.columns WHERE table_name IN ('hotel_invoices','hotel_payments') AND column_name = 'reservation_id';  -- YES, YES
--   SELECT count(*) FROM hotel_payments WHERE invoice_id IS NOT NULL;                                                  -- 0 (before the first counter sale)
--   SELECT conname FROM pg_constraint WHERE conname = 'hotel_payments_owner_chk';                                      -- 1 row

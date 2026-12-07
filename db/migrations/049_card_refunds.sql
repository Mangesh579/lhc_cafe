-- 049_card_refunds.sql
-- G1 (owner, 2026-12-07): a card or QR bill cancelled or credited is refunded either on the card machine (or QR) or by
-- bank transfer from LHC's Nabil or HBL account. The cash drawer is never touched (cash parts stay with D1's
-- cash_movements). One row per bill, payment mode and refund:
--   method 'machine'   the refund went back through the machine: it nets the machine's settlement of the refund day
--                      ("refunds to net"), so the fee is worked out on what the bank really pays.
--                      cancel: no entry (the sale's reversal credits the machine's receivable)
--                      credit: Dr 4900 + its VAT share (2200) / Cr the machine's receivable
--   method 'bank'      LHC paid the guest from its bank; the machine still pays the bill in full.
--                      cancel: Dr the machine's receivable / Cr the bank    credit: Dr 4900 + 2200 / Cr the bank
-- Insert-only, like D1's refunds: a refund is never voided or edited (a trigger refuses it).
-- Numbered 049 so it never clashes with H2b's 045 to 048; it does not depend on them and they do not depend on it.
-- Only adds. Idempotent: safe to run twice.
-- Run on the server AFTER a backup, BEFORE deploy.sh (root: feed the file with <):
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < /tmp/049.sql

BEGIN;

CREATE TABLE IF NOT EXISTS card_refunds (
  id            serial PRIMARY KEY,
  order_id      integer NOT NULL REFERENCES orders(id),
  day           date NOT NULL,                       -- the Nepal day of the refund
  kind          text NOT NULL CHECK (kind IN ('cancel','credit')),
  mode          text NOT NULL CHECK (mode IN ('card_nabil','card_hbl','nabil_qr','card_sulimha_nabil','card_sulimha_hbl')),
  method        text NOT NULL CHECK (method IN ('machine','bank')),
  bank_account  text CHECK (bank_account IN ('nabil','hbl')),
  amount        numeric(12,2) NOT NULL CHECK (amount > 0),
  reason        text,
  created_by    text NOT NULL,
  created_at    timestamp NOT NULL DEFAULT now(),
  CONSTRAINT card_refunds_bank_chk CHECK ((method = 'bank') = (bank_account IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS card_refunds_order_idx ON card_refunds(order_id);
CREATE INDEX IF NOT EXISTS card_refunds_day_idx ON card_refunds(day);

CREATE OR REPLACE FUNCTION card_refunds_insert_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'card_refunds is insert-only: a refund is never edited or deleted';
END $$;
DROP TRIGGER IF EXISTS card_refunds_guard ON card_refunds;
CREATE TRIGGER card_refunds_guard BEFORE UPDATE OR DELETE ON card_refunds
  FOR EACH ROW EXECUTE FUNCTION card_refunds_insert_only();

COMMIT;

-- Checks (read-only):
--   SELECT count(*) FROM card_refunds;                                                    -- 0
--   SELECT tgname FROM pg_trigger WHERE tgname = 'card_refunds_guard';                   -- 1 row
--   SELECT conname FROM pg_constraint WHERE conrelid = 'card_refunds'::regclass ORDER BY 1;   -- includes card_refunds_bank_chk

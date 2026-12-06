-- 044_hotel_platform_settlements.sql
-- Hotel: paying later, platform settlements and commissions (owner, 2026-12-06).
-- Sulimha Durbar's documents only. Nothing is posted: the owner chose "record now, post in H2b" (2026-12-06), so each
-- settlement and commission keeps what its journal entry needs, and Sulimha's book (H2b, from 1 Magh 2083) posts them.
-- LHC's ledger, accounts and series are not touched.
--   hotel_payments.payer_kind, payer_name, due_day   who owes a deferred payment and when; new mode 'on_account'
--                                                    (an admin check-out with a balance: an open receivable)
--   hotel_platform_settlements + _lines              money a platform or payer really paid, one line per booking,
--                                                    received in full or net of commission; void only, with a reason
--   hotel_commissions                                one line per booking: the platform's commission, due on the
--                                                    15th of the next month; open -> paid, or void with a reason
--   hotel_settings.commission_due_day, commission_month_basis   15 and 'ad' (the AD calendar month); 'bs' for BS months
-- Only adds (the payment mode list is widened). Idempotent: safe to run twice.
-- Run on the server AFTER a backup, BEFORE deploy.sh and before pushing to main (root: feed the file with <):
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < /tmp/044.sql

BEGIN;

-- ── who owes a deferred payment ──
ALTER TABLE hotel_payments ADD COLUMN IF NOT EXISTS payer_kind text;
ALTER TABLE hotel_payments ADD COLUMN IF NOT EXISTS payer_name text;
ALTER TABLE hotel_payments ADD COLUMN IF NOT EXISTS due_day date;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hotel_payments_payer_kind_chk') THEN
    ALTER TABLE hotel_payments ADD CONSTRAINT hotel_payments_payer_kind_chk
      CHECK (payer_kind IS NULL OR payer_kind IN ('guest','ota','agency','company','other'));
  END IF;
END $$;
-- 'on_account': the balance left at an admin check-out, owed by payer_name (an open receivable)
ALTER TABLE hotel_payments DROP CONSTRAINT IF EXISTS hotel_payments_mode_check;
ALTER TABLE hotel_payments ADD CONSTRAINT hotel_payments_mode_check
  CHECK (mode IS NULL OR mode IN ('cash','nabil_pos','hbl_pos','nabil_qr','hbl_qr','bank_transfer','ota_collect','agency_credit','on_account'));
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hotel_payments_on_account_chk') THEN
    ALTER TABLE hotel_payments ADD CONSTRAINT hotel_payments_on_account_chk
      CHECK (mode IS DISTINCT FROM 'on_account' OR (payer_kind IS NOT NULL AND payer_name IS NOT NULL AND due_day IS NOT NULL AND reason IS NOT NULL));
  END IF;
END $$;

-- ── settlements: what a platform or payer really paid ──
CREATE TABLE IF NOT EXISTS hotel_platform_settlements (
  id               serial PRIMARY KEY,
  channel_id       integer REFERENCES hotel_channels(id),
  payer_name       text,
  received_as      text NOT NULL CHECK (received_as IN ('full','net')),
  bank             text NOT NULL CHECK (bank IN ('nabil','hbl','cash')),
  day              date NOT NULL,
  amount_received  numeric(12,2) NOT NULL CHECK (amount_received > 0),
  reference        text,
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active','void')),
  void_reason      text,
  voided_by        text,
  voided_at        timestamp,
  created_by       text NOT NULL,
  created_at       timestamp NOT NULL DEFAULT now(),
  CONSTRAINT hotel_platform_settlements_payer_chk CHECK (channel_id IS NOT NULL OR payer_name IS NOT NULL),
  CONSTRAINT hotel_platform_settlements_void_chk CHECK (status = 'active' OR void_reason IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS hotel_platform_settlements_channel_idx ON hotel_platform_settlements(channel_id, day);

CREATE TABLE IF NOT EXISTS hotel_platform_settlement_lines (
  id                   serial PRIMARY KEY,
  settlement_id        integer NOT NULL REFERENCES hotel_platform_settlements(id),
  reservation_id       integer NOT NULL REFERENCES hotel_reservations(id),
  booking_amount       numeric(12,2) NOT NULL CHECK (booking_amount > 0),
  commission_deducted  numeric(12,2) NOT NULL DEFAULT 0 CHECK (commission_deducted >= 0 AND commission_deducted <= booking_amount),
  CONSTRAINT hotel_platform_settlement_lines_one UNIQUE (settlement_id, reservation_id)
);
CREATE INDEX IF NOT EXISTS hotel_platform_settlement_lines_res_idx ON hotel_platform_settlement_lines(reservation_id);

-- ── commissions: one line per booking ──
CREATE TABLE IF NOT EXISTS hotel_commissions (
  id               serial PRIMARY KEY,
  reservation_id   integer NOT NULL REFERENCES hotel_reservations(id),
  channel_id       integer NOT NULL REFERENCES hotel_channels(id),
  settlement_id    integer REFERENCES hotel_platform_settlements(id),   -- the settlement that recorded it, if any
  month            text NOT NULL CHECK (month ~ '^\d{4}-\d{2}$'),        -- the check-out month (AD, or BS by the setting)
  pct              numeric(5,2) CHECK (pct BETWEEN 0 AND 100),           -- the channel's % used
  amount           numeric(12,2) NOT NULL CHECK (amount > 0),
  override_reason  text,                                                 -- an amount typed instead of the %
  mode             text NOT NULL CHECK (mode IN ('full_pay_bill_later','deducted')),
  due_day          date NOT NULL,
  status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open','paid','void')),
  paid_day         date,
  paid_bank        text CHECK (paid_bank IS NULL OR paid_bank IN ('nabil','hbl','cash','third_party')),
  paid_reference   text,
  paid_by          text,
  paid_at          timestamp,
  void_reason      text,
  voided_by        text,
  voided_at        timestamp,
  created_by       text NOT NULL,
  created_at       timestamp NOT NULL DEFAULT now(),
  CONSTRAINT hotel_commissions_paid_chk CHECK (status <> 'paid' OR (paid_day IS NOT NULL AND (mode = 'deducted' OR paid_bank IS NOT NULL))),
  CONSTRAINT hotel_commissions_third_party_chk CHECK (paid_bank IS DISTINCT FROM 'third_party' OR paid_reference IS NOT NULL),
  CONSTRAINT hotel_commissions_void_chk CHECK (status <> 'void' OR void_reason IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS hotel_commissions_one_idx ON hotel_commissions(reservation_id) WHERE status <> 'void';
CREATE INDEX IF NOT EXISTS hotel_commissions_due_idx ON hotel_commissions(status, due_day);

-- ── when commission falls due ──
ALTER TABLE hotel_settings ADD COLUMN IF NOT EXISTS commission_due_day integer NOT NULL DEFAULT 15 CHECK (commission_due_day BETWEEN 1 AND 28);
ALTER TABLE hotel_settings ADD COLUMN IF NOT EXISTS commission_month_basis text NOT NULL DEFAULT 'ad' CHECK (commission_month_basis IN ('ad','bs'));

-- ── no edits: lines are insert-only; a settlement may only be voided; a commission only goes open -> paid -> void ──
DROP TRIGGER IF EXISTS hotel_platform_settlement_lines_no_change ON hotel_platform_settlement_lines;
CREATE TRIGGER hotel_platform_settlement_lines_no_change BEFORE UPDATE OR DELETE ON hotel_platform_settlement_lines
  FOR EACH ROW EXECUTE FUNCTION hotel_doc_insert_only();

CREATE OR REPLACE FUNCTION hotel_settlement_void_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'settlements are never deleted: void it with a reason'; END IF;
  IF OLD.status <> 'active' OR NEW.status <> 'void'
     OR (to_jsonb(NEW) - ARRAY['status','void_reason','voided_by','voided_at']) <> (to_jsonb(OLD) - ARRAY['status','void_reason','voided_by','voided_at']) THEN
    RAISE EXCEPTION 'a settlement can only be voided (with a reason); nothing else changes';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS hotel_platform_settlements_void_only ON hotel_platform_settlements;
CREATE TRIGGER hotel_platform_settlements_void_only BEFORE UPDATE OR DELETE ON hotel_platform_settlements
  FOR EACH ROW EXECUTE FUNCTION hotel_settlement_void_only();

CREATE OR REPLACE FUNCTION hotel_commission_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE fixed text[] := ARRAY['status','paid_day','paid_bank','paid_reference','paid_by','paid_at','void_reason','voided_by','voided_at'];
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'commissions are never deleted: void it with a reason'; END IF;
  IF NOT ((OLD.status = 'open' AND NEW.status IN ('paid','void')) OR (OLD.status = 'paid' AND NEW.status = 'void'))
     OR (to_jsonb(NEW) - fixed) <> (to_jsonb(OLD) - fixed)
     OR (OLD.status = 'paid' AND (NEW.paid_day, NEW.paid_bank, NEW.paid_reference) IS DISTINCT FROM (OLD.paid_day, OLD.paid_bank, OLD.paid_reference)) THEN
    RAISE EXCEPTION 'a commission can only be marked paid or voided; nothing else changes';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS hotel_commissions_guard ON hotel_commissions;
CREATE TRIGGER hotel_commissions_guard BEFORE UPDATE OR DELETE ON hotel_commissions
  FOR EACH ROW EXECUTE FUNCTION hotel_commission_guard();

COMMIT;

-- Checks (read-only):
--   SELECT commission_due_day, commission_month_basis FROM hotel_settings;                        -- 15 | ad
--   SELECT count(*) FROM hotel_platform_settlements;                                              -- 0
--   SELECT count(*) FROM hotel_commissions;                                                       -- 0
--   SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'hotel_payments_mode_check';   -- includes on_account
--   SELECT tgname FROM pg_trigger WHERE tgname LIKE 'hotel_%' AND NOT tgisinternal ORDER BY 1;    -- the 3 new triggers listed

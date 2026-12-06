-- 045_hotel_usd_numbers_bundles.sql
-- Hotel H2b slice 0 (owner, 2026-12-06): the three gaps left by 044. Nothing is posted (posting comes with slice 2).
--   a) USD: a settlement or a commission payment may be in US dollars, at NRB's selling rate of its day (another rate
--      needs a reason). amount_received stays the NPR the bank received (the "npr_received"); fx_difference = that NPR
--      less what the settlement covers (booking amounts less commission deducted). A commission payment keeps its NPR
--      paid and its difference from the commission the same way.
--   b) Number series: settlements SD-ST-<fiscal year>-00001, commission payments SD-CP-<fiscal year>-00001 (voucher_sequences,
--      gap-free; a void keeps its number). Both print (hotel_print_log doc types 'settlement' and 'commission_payment').
--      Settlements and payments made before 045 keep no number.
--   c) Bundles: the ready-made "Hotel front desk" gets hotel_platform view; "Hotel manager" gets hotel_platform edit.
--      Only adds (a level already there is never lowered); a new bundle version and an audit_log row record it.
-- Only adds (two CHECKs and the commission guard are replaced to allow the new columns). Idempotent: safe to run twice.
-- Run on the server AFTER a backup, BEFORE deploy.sh and before pushing to main (root: feed the file with <):
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < /tmp/045.sql

BEGIN;

-- ── a) USD and b) the number on a settlement ──
ALTER TABLE hotel_platform_settlements ADD COLUMN IF NOT EXISTS settlement_no text;
ALTER TABLE hotel_platform_settlements ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'NPR';
ALTER TABLE hotel_platform_settlements ADD COLUMN IF NOT EXISTS usd_amount numeric(12,2);
ALTER TABLE hotel_platform_settlements ADD COLUMN IF NOT EXISTS usd_rate numeric(10,4);
ALTER TABLE hotel_platform_settlements ADD COLUMN IF NOT EXISTS usd_rate_day date;          -- the NRB day the rate is from
ALTER TABLE hotel_platform_settlements ADD COLUMN IF NOT EXISTS usd_rate_reason text;       -- a rate other than NRB's
ALTER TABLE hotel_platform_settlements ADD COLUMN IF NOT EXISTS fx_difference numeric(12,2) NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX IF NOT EXISTS hotel_platform_settlements_no_idx ON hotel_platform_settlements(settlement_no) WHERE settlement_no IS NOT NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hotel_platform_settlements_usd_chk') THEN
    ALTER TABLE hotel_platform_settlements ADD CONSTRAINT hotel_platform_settlements_usd_chk CHECK (
      (currency = 'NPR' AND usd_amount IS NULL AND usd_rate IS NULL AND fx_difference = 0)
      OR (currency = 'USD' AND usd_amount > 0 AND usd_rate > 0 AND amount_received = round(usd_amount * usd_rate, 2)));
  END IF;
END $$;

-- ── a) USD and b) the number on a commission payment (only a commission billed separately is paid) ──
ALTER TABLE hotel_commissions ADD COLUMN IF NOT EXISTS payment_no text;
ALTER TABLE hotel_commissions ADD COLUMN IF NOT EXISTS paid_currency text;
ALTER TABLE hotel_commissions ADD COLUMN IF NOT EXISTS paid_usd_amount numeric(12,2);
ALTER TABLE hotel_commissions ADD COLUMN IF NOT EXISTS paid_usd_rate numeric(10,4);
ALTER TABLE hotel_commissions ADD COLUMN IF NOT EXISTS paid_usd_rate_day date;
ALTER TABLE hotel_commissions ADD COLUMN IF NOT EXISTS paid_usd_rate_reason text;
ALTER TABLE hotel_commissions ADD COLUMN IF NOT EXISTS paid_npr numeric(12,2);              -- NPR that left the bank
ALTER TABLE hotel_commissions ADD COLUMN IF NOT EXISTS paid_fx_difference numeric(12,2);    -- paid_npr less amount
CREATE UNIQUE INDEX IF NOT EXISTS hotel_commissions_payment_no_idx ON hotel_commissions(payment_no) WHERE payment_no IS NOT NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hotel_commissions_paid_usd_chk') THEN
    ALTER TABLE hotel_commissions ADD CONSTRAINT hotel_commissions_paid_usd_chk CHECK (
      paid_currency IS NULL
      OR (paid_currency = 'NPR' AND paid_usd_amount IS NULL AND paid_usd_rate IS NULL AND paid_npr = amount AND paid_fx_difference = 0)
      OR (paid_currency = 'USD' AND paid_usd_amount > 0 AND paid_usd_rate > 0 AND paid_npr = round(paid_usd_amount * paid_usd_rate, 2) AND paid_fx_difference = paid_npr - amount));
  END IF;
END $$;

-- the guard of 044, with the new payment columns among those that may change when a line is paid (and never after)
CREATE OR REPLACE FUNCTION hotel_commission_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE fixed text[] := ARRAY['status','paid_day','paid_bank','paid_reference','paid_by','paid_at','void_reason','voided_by','voided_at',
  'payment_no','paid_currency','paid_usd_amount','paid_usd_rate','paid_usd_rate_day','paid_usd_rate_reason','paid_npr','paid_fx_difference'];
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'commissions are never deleted: void it with a reason'; END IF;
  IF NOT ((OLD.status = 'open' AND NEW.status IN ('paid','void')) OR (OLD.status = 'paid' AND NEW.status = 'void'))
     OR (to_jsonb(NEW) - fixed) <> (to_jsonb(OLD) - fixed)
     OR (OLD.status = 'paid' AND (to_jsonb(NEW) - ARRAY['status','void_reason','voided_by','voided_at']) <> (to_jsonb(OLD) - ARRAY['status','void_reason','voided_by','voided_at'])) THEN
    RAISE EXCEPTION 'a commission can only be marked paid or voided; nothing else changes';
  END IF;
  RETURN NEW;
END $$;

-- ── b) prints of the two new vouchers ──
ALTER TABLE hotel_print_log DROP CONSTRAINT IF EXISTS hotel_print_log_doc_type_check;
ALTER TABLE hotel_print_log ADD CONSTRAINT hotel_print_log_doc_type_check
  CHECK (doc_type IN ('invoice','credit_note','receipt','statement','settlement','commission_payment'));

-- ── c) the ready-made hotel bundles ──
CREATE TEMP TABLE add045 (name text, area text, level text) ON COMMIT DROP;
INSERT INTO add045 VALUES ('Hotel front desk', 'hotel_platform', 'view'), ('Hotel manager', 'hotel_platform', 'edit');
CREATE TEMP TABLE changed045 ON COMMIT DROP AS
  SELECT b.id, b.name, x.area, x.level FROM add045 x JOIN access_bundles b ON b.name = x.name AND b.created_by = 'migration 037'
  WHERE NOT EXISTS (SELECT 1 FROM access_bundle_areas a WHERE a.bundle_id = b.id AND a.area = x.area
                    AND (a.level = x.level OR a.level = 'edit'));
INSERT INTO access_bundle_areas (bundle_id, area, level) SELECT id, area, level FROM changed045
  ON CONFLICT (bundle_id, area) DO UPDATE SET level = EXCLUDED.level;   -- view -> edit only (the filter above never lowers)
UPDATE access_bundles b SET version = b.version + 1, updated_by = 'migration 045', updated_at = now() WHERE b.id IN (SELECT id FROM changed045);
INSERT INTO access_bundle_versions (bundle_id, version, name, description, areas, saved_by)
  SELECT b.id, b.version, b.name, b.description, (SELECT jsonb_object_agg(a.area, a.level) FROM access_bundle_areas a WHERE a.bundle_id = b.id), 'migration 045'
  FROM access_bundles b WHERE b.id IN (SELECT id FROM changed045)
  ON CONFLICT (bundle_id, version) DO NOTHING;
INSERT INTO audit_log (username, action, ref, detail)
  SELECT 'migration 045', 'access bundle changed', 'access_bundles#' || id, name || ': ' || area || ' ' || level FROM changed045;

COMMIT;

-- Checks (read-only):
--   SELECT count(*) FROM hotel_platform_settlements WHERE currency <> 'NPR' OR settlement_no IS NOT NULL;   -- 0
--   SELECT b.name, a.level FROM access_bundles b JOIN access_bundle_areas a ON a.bundle_id = b.id
--     WHERE a.area = 'hotel_platform' ORDER BY 1;                                   -- Hotel front desk view, Hotel manager edit
--   SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'hotel_print_log_doc_type_check';  -- includes settlement

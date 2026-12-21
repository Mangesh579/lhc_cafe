-- 069_paid_from_paper_invoices.sql (Build 17, owner's brief 2026-12-21: parts 8 and 3)
-- Part 8, LHC: a purchase without a bill (cash voucher) says who paid. purchase_bills.paid_via keeps it: 'drawer' (petty cash,
--   as every voucher so far, so nothing is updated), 'online' with paid_from_account (an LHC bank, as a bill paid online),
--   'sulimha' (Sulimha Durbar paid for LHC) or 'owner' (the owner paid from his own pocket). The last two are allowed on a cash
--   voucher only (064's kind check and 005's paid check are widened for that). They post Cr 2390 Due to Sulimha Durbar or Cr 2380 Due to owner: no account of that meaning existed (1280 is
--   what Sulimha owes LHC for card collections; 3000 is capital), so both are added, their names marked "to confirm with the
--   accountant" (the chart has no confirmed flag). Repaying them is a later build.
-- Part 3, Sulimha: sulimha_paper_invoices, one line per tax invoice (or credit note) Sulimha wrote on paper before the app's
--   invoices count (hotel_settings.sulimha_go_live_date, the admin's, empty until IRD permits the software). Only a void may
--   change a line (the trigger of 044); row history; no TRUNCATE; no DELETE for the app role.
--
-- Run (after a backup, BEFORE ./deploy.sh; the new API reads these columns):
--   sudo -u postgres psql cafenexus -X -v ON_ERROR_STOP=1 < /tmp/069.sql
--   sudo -u postgres psql cafenexus -XAtc "SELECT sulimhadesk_app_grants();"     -- when the app role is in use (docs/ird/db-role.md)
-- Needs 044 (hotel_settlement_void_only), 056 (row_history_write) and 057 (no_truncate); stops with a clear error without them.
-- Idempotent: a second run changes nothing.
-- Checks (read-only):
--   SELECT code, name, active FROM accounts WHERE code IN ('2380','2390') ORDER BY 1;          -- 2 rows, both active
--   SELECT count(*) FROM purchase_bills WHERE kind = 'cash_voucher' AND paid_via <> 'drawer';  -- 0 (every voucher so far is petty cash)
--   SELECT tgname FROM pg_trigger WHERE tgrelid = 'sulimha_paper_invoices'::regclass AND NOT tgisinternal ORDER BY 1;
--                                                    -- sulimha_paper_invoices_no_truncate, _row_history, _void_only
--   SELECT sulimha_go_live_date FROM hotel_settings;                                           -- empty
-- Undo (only with the previous API deployed again, before any voucher is paid by Sulimha, the owner or a bank, and before any
-- paper invoice is entered):
--   BEGIN; DROP TABLE sulimha_paper_invoices; ALTER TABLE hotel_settings DROP COLUMN sulimha_go_live_date;
--   ALTER TABLE purchase_bills DROP CONSTRAINT purchase_bills_paid_chk, ADD CONSTRAINT purchase_bills_paid_chk
--     CHECK ((terms = 'cash' AND paid_via IN ('drawer','cheque','online')) OR (terms = 'credit' AND paid_via IS NULL));
--   ALTER TABLE purchase_bills DROP CONSTRAINT purchase_bills_kind_chk, ADD CONSTRAINT purchase_bills_kind_chk CHECK ((kind = 'purchase')
--     OR (kind = 'opening' AND terms = 'credit' AND vat_amount = 0) OR (kind = 'cash_voucher' AND terms = 'cash' AND paid_via = 'drawer' AND vat_amount = 0));
--   DELETE FROM accounts WHERE code IN ('2380','2390'); COMMIT;

SET lock_timeout = '5s';

BEGIN;

DO $$ BEGIN
  IF to_regproc('hotel_settlement_void_only') IS NULL OR to_regproc('row_history_write') IS NULL OR to_regproc('no_truncate') IS NULL THEN
    RAISE EXCEPTION '069 needs migrations 044, 056 and 057 first (hotel_settlement_void_only, row_history_write, no_truncate)';
  END IF;
END $$;

-- ── part 8: who paid a cash voucher ──
-- 064's kind check held a cash voucher to the drawer; now the drawer, a bank (online, with 006's bank check), Sulimha or the
-- owner. Every other row keeps exactly 064's rules. (Dropped and added again, so a second run gives the same definition.)
ALTER TABLE purchase_bills DROP CONSTRAINT IF EXISTS purchase_bills_kind_chk;
ALTER TABLE purchase_bills ADD CONSTRAINT purchase_bills_kind_chk CHECK (
  (kind = 'purchase')
  OR (kind = 'opening' AND terms = 'credit' AND vat_amount = 0)
  OR (kind = 'cash_voucher' AND terms = 'cash' AND paid_via IN ('drawer','online','sulimha','owner') AND vat_amount = 0));
ALTER TABLE purchase_bills DROP CONSTRAINT IF EXISTS purchase_bills_paid_chk;
ALTER TABLE purchase_bills ADD CONSTRAINT purchase_bills_paid_chk CHECK (
  (terms = 'cash' AND (paid_via IN ('drawer','cheque','online') OR (kind = 'cash_voucher' AND paid_via IN ('sulimha','owner'))))
  OR (terms = 'credit' AND paid_via IS NULL));

INSERT INTO accounts (code, name, type, normal_side, parent_code, active, sort_order, created_by) VALUES
  ('2380', 'Due to owner (to confirm with the accountant)', 'liability', 'credit', '2000', true, 2380, 'migration 069'),
  ('2390', 'Due to Sulimha Durbar (to confirm with the accountant)', 'liability', 'credit', '2000', true, 2390, 'migration 069')
ON CONFLICT (code) DO NOTHING;

-- ── part 3: Sulimha's paper tax invoices before the go-live date ──
ALTER TABLE hotel_settings ADD COLUMN IF NOT EXISTS sulimha_go_live_date date;

CREATE TABLE IF NOT EXISTS sulimha_paper_invoices (
  id           serial PRIMARY KEY,
  kind         text NOT NULL DEFAULT 'invoice' CHECK (kind IN ('invoice','credit_note')),
  paper_no     text NOT NULL CHECK (length(btrim(paper_no)) BETWEEN 1 AND 40),
  paper_no_key text NOT NULL,                          -- lower case, spaces removed: one active line per number and kind
  invoice_date date NOT NULL,
  against_no   text,                                   -- a credit note: the paper invoice it corrects
  buyer_name   text NOT NULL CHECK (length(btrim(buyer_name)) > 0),
  buyer_pan    text CHECK (buyer_pan IS NULL OR buyer_pan ~ '^[0-9]{9}$'),
  taxable      numeric(12,2) NOT NULL DEFAULT 0 CHECK (taxable >= 0),
  non_taxable  numeric(12,2) NOT NULL DEFAULT 0 CHECK (non_taxable >= 0),
  vat          numeric(12,2) NOT NULL DEFAULT 0 CHECK (vat >= 0),
  total        numeric(12,2) NOT NULL CHECK (total > 0),
  note         text,
  status       text NOT NULL DEFAULT 'active' CHECK (status IN ('active','void')),
  void_reason  text,
  voided_by    text,
  voided_at    timestamp,
  created_by   text NOT NULL,
  created_at   timestamp NOT NULL DEFAULT now(),
  CONSTRAINT sulimha_paper_invoices_total_chk CHECK (total = taxable + non_taxable + vat),
  CONSTRAINT sulimha_paper_invoices_note_chk CHECK (kind = 'invoice' OR against_no IS NOT NULL),
  CONSTRAINT sulimha_paper_invoices_void_chk CHECK (status = 'active' OR void_reason IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS sulimha_paper_invoices_no_idx ON sulimha_paper_invoices(kind, paper_no_key) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS sulimha_paper_invoices_date_idx ON sulimha_paper_invoices(invoice_date);

DROP TRIGGER IF EXISTS sulimha_paper_invoices_void_only ON sulimha_paper_invoices;
CREATE TRIGGER sulimha_paper_invoices_void_only BEFORE UPDATE OR DELETE ON sulimha_paper_invoices
  FOR EACH ROW EXECUTE FUNCTION hotel_settlement_void_only();   -- from 044: only active -> void, nothing else changes
DROP TRIGGER IF EXISTS sulimha_paper_invoices_row_history ON sulimha_paper_invoices;
CREATE TRIGGER sulimha_paper_invoices_row_history AFTER UPDATE OR DELETE ON sulimha_paper_invoices
  FOR EACH ROW EXECUTE FUNCTION row_history_write('id');
DROP TRIGGER IF EXISTS sulimha_paper_invoices_no_truncate ON sulimha_paper_invoices;
CREATE TRIGGER sulimha_paper_invoices_no_truncate BEFORE TRUNCATE ON sulimha_paper_invoices
  FOR EACH STATEMENT EXECUTE FUNCTION no_truncate();

COMMIT;

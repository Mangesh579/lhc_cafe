-- 070_sulimha_purchases_vat_return.sql (Build 17, owner's brief 2026-12-21: parts 1, 2 and 4)
-- Sulimha Durbar's purchase book and VAT return, kept apart from LHC's (purchase_bills has no book column, so Sulimha's
-- purchases get their own tables and nothing of LHC's changes). Nothing here posts to any ledger: Sulimha's purchases are
-- VAT books only in this build (posting is a later build).
--   sulimha_purchase_bills   one row per purchase bill or debit note (purchase return); void only, with a reason. Its lines
--                            hold what IRD's purchase book needs (docs/ird/upload-templates.md): local or import (the
--                            customs notice number for an import), and per line the kind (goods, services, capital asset,
--                            exempt, non-claimable), the value before VAT, the VAT, and an optional quantity with its unit.
--   sulimha_purchase_lines   the lines; insert-only.
--   sulimha_vat_filings      a filed VAT return of one BS month: the day, IRD's acknowledgement number, the amount paid and the
--                            figures as filed; insert-only (a filed month is never rewritten). Filing posts nothing.
--   sulimha_vat_checklist    "Sales book uploaded", "Purchase book uploaded" with the day ticked; insert-only.
--   hotel_settings.sulimha_vat_registered_on  Sulimha's VAT registration day (23 Mangsir 2083, 2026-12-09; the owner's fact):
--                            the first return starts on it and no purchase bill is dated before it.
-- Each table: row history, the TRUNCATE guard; db/roles/app_role.sql lists them (bills under no_delete, the other three under
-- insert_only), so running the grants protects them.
--
-- Run (after a backup, BEFORE ./deploy.sh; the new API reads these tables):
--   sudo -u postgres psql cafenexus -X -v ON_ERROR_STOP=1 < /tmp/070.sql
--   sudo -u postgres psql cafenexus -XAtc "SELECT sulimhadesk_app_grants();"     -- when the app role is in use (docs/ird/db-role.md)
-- Needs 069 first (and through it 044, 056, 057); stops with a clear error without them. Idempotent: a second run changes nothing.
-- Checks (read-only):
--   SELECT sulimha_vat_registered_on FROM hotel_settings;                                   -- 2026-12-09
--   SELECT relname FROM pg_class WHERE relkind = 'r' AND (relname LIKE 'sulimha_purchase%' OR relname LIKE 'sulimha_vat_%') ORDER BY 1;   -- 4 tables
--   SELECT count(*) FILTER (WHERE tgfoid = 'row_history_write'::regproc) AS history, count(*) FILTER (WHERE tgfoid = 'no_truncate'::regproc) AS truncate_guards
--     FROM pg_trigger WHERE NOT tgisinternal AND tgrelid::regclass::text NOT IN ('access_bundle_actions', 'activity_log', 'roles', 'accounting_choices', 'help_tickets', 'help_ticket_events', 'accountant_questions', 'reprint_requests');   -- 27|30
-- Undo (only with the previous API deployed again and before any Sulimha purchase or filing is entered):
--   BEGIN; DROP TABLE sulimha_vat_checklist, sulimha_vat_filings, sulimha_purchase_lines, sulimha_purchase_bills;
--   ALTER TABLE hotel_settings DROP COLUMN sulimha_vat_registered_on; COMMIT;

SET lock_timeout = '5s';

BEGIN;

DO $$ BEGIN
  IF to_regclass('sulimha_paper_invoices') IS NULL OR to_regproc('ird_insert_only') IS NULL THEN
    RAISE EXCEPTION '070 needs migrations 033 and 069 first (ird_insert_only, sulimha_paper_invoices)';
  END IF;
END $$;

ALTER TABLE hotel_settings ADD COLUMN IF NOT EXISTS sulimha_vat_registered_on date;
UPDATE hotel_settings SET sulimha_vat_registered_on = DATE '2026-12-09' WHERE sulimha_vat_registered_on IS NULL;

CREATE TABLE IF NOT EXISTS sulimha_purchase_bills (
  id                serial PRIMARY KEY,
  kind              text NOT NULL DEFAULT 'bill' CHECK (kind IN ('bill','debit_note')),
  against_id        integer REFERENCES sulimha_purchase_bills(id),    -- a debit note: the bill it returns against
  origin            text NOT NULL DEFAULT 'local' CHECK (origin IN ('local','import')),
  supplier_name     text NOT NULL CHECK (length(btrim(supplier_name)) BETWEEN 1 AND 120),
  supplier_pan      text CHECK (supplier_pan IS NULL OR supplier_pan ~ '^[0-9]{9}$'),
  bill_no           text NOT NULL CHECK (length(btrim(bill_no)) BETWEEN 1 AND 40),
  bill_no_key       text NOT NULL,                     -- lower case, spaces removed
  customs_notice_no text CHECK (customs_notice_no IS NULL OR length(btrim(customs_notice_no)) BETWEEN 1 AND 40),
  bill_date         date NOT NULL,
  claim_year        integer NOT NULL,                  -- the BS month whose return claims it: the bill's own month, or the
  claim_month       integer NOT NULL CHECK (claim_month BETWEEN 1 AND 12),   -- next open one when that month was filed
  claim_late        boolean NOT NULL DEFAULT false,
  note              text,
  status            text NOT NULL DEFAULT 'active' CHECK (status IN ('active','void')),
  void_reason       text,
  voided_by         text,
  voided_at         timestamp,
  created_by        text NOT NULL,
  created_at        timestamp NOT NULL DEFAULT now(),
  CONSTRAINT sulimha_purchase_bills_note_chk CHECK ((kind = 'debit_note') = (against_id IS NOT NULL)),
  CONSTRAINT sulimha_purchase_bills_import_chk CHECK (kind = 'debit_note' OR (origin = 'import') = (customs_notice_no IS NOT NULL)),
  CONSTRAINT sulimha_purchase_bills_void_chk CHECK (status = 'active' OR (void_reason IS NOT NULL AND voided_at IS NOT NULL))
);
-- the duplicate guard: one active bill per supplier (its PAN, or its name when it has none) and bill number
CREATE UNIQUE INDEX IF NOT EXISTS sulimha_purchase_bills_no_idx ON sulimha_purchase_bills(kind, COALESCE(supplier_pan, lower(btrim(supplier_name))), bill_no_key) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS sulimha_purchase_bills_date_idx ON sulimha_purchase_bills(bill_date);
CREATE INDEX IF NOT EXISTS sulimha_purchase_bills_claim_idx ON sulimha_purchase_bills(claim_year, claim_month);

CREATE TABLE IF NOT EXISTS sulimha_purchase_lines (
  id          serial PRIMARY KEY,
  bill_id     integer NOT NULL REFERENCES sulimha_purchase_bills(id),
  line_no     integer NOT NULL,
  description text NOT NULL CHECK (length(btrim(description)) BETWEEN 1 AND 200),
  quantity    numeric(12,3) CHECK (quantity IS NULL OR quantity > 0),
  unit        text CHECK (unit IS NULL OR length(btrim(unit)) BETWEEN 1 AND 20),
  kind        text NOT NULL CHECK (kind IN ('goods','services','capital','exempt','non_claimable')),
  amount      numeric(12,2) NOT NULL CHECK (amount > 0),          -- the value before VAT
  vat         numeric(12,2) NOT NULL DEFAULT 0 CHECK (vat >= 0),
  created_at  timestamp NOT NULL DEFAULT now(),
  CONSTRAINT sulimha_purchase_lines_exempt_chk CHECK (kind <> 'exempt' OR vat = 0),
  CONSTRAINT sulimha_purchase_lines_unit_chk CHECK ((quantity IS NULL) = (unit IS NULL)),
  CONSTRAINT sulimha_purchase_lines_no UNIQUE (bill_id, line_no)
);

CREATE TABLE IF NOT EXISTS sulimha_vat_filings (
  id          serial PRIMARY KEY,
  bs_year     integer NOT NULL,
  bs_month    integer NOT NULL CHECK (bs_month BETWEEN 1 AND 12),
  filed_on    date NOT NULL,
  ack_no      text NOT NULL CHECK (length(btrim(ack_no)) BETWEEN 1 AND 60),
  amount_paid numeric(12,2) NOT NULL CHECK (amount_paid >= 0),
  output_vat  numeric(12,2) NOT NULL,
  input_vat   numeric(12,2) NOT NULL,
  credit_in   numeric(12,2) NOT NULL,
  payable     numeric(12,2) NOT NULL,
  carry_out   numeric(12,2) NOT NULL,
  filed_by    text NOT NULL,
  created_at  timestamp NOT NULL DEFAULT now(),
  CONSTRAINT sulimha_vat_filings_month UNIQUE (bs_year, bs_month)
);

CREATE TABLE IF NOT EXISTS sulimha_vat_checklist (
  id         serial PRIMARY KEY,
  bs_year    integer NOT NULL,
  bs_month   integer NOT NULL CHECK (bs_month BETWEEN 1 AND 12),
  item       text NOT NULL CHECK (item IN ('sales_uploaded','purchase_uploaded')),
  done_on    date NOT NULL,
  ticked_by  text NOT NULL,
  created_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT sulimha_vat_checklist_item UNIQUE (bs_year, bs_month, item)
);

-- the bills: only a void changes them (044's function: active -> void, nothing else); the rest insert-only (033's function)
DROP TRIGGER IF EXISTS sulimha_purchase_bills_void_only ON sulimha_purchase_bills;
CREATE TRIGGER sulimha_purchase_bills_void_only BEFORE UPDATE OR DELETE ON sulimha_purchase_bills
  FOR EACH ROW EXECUTE FUNCTION hotel_settlement_void_only();
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['sulimha_purchase_lines','sulimha_vat_filings','sulimha_vat_checklist'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_insert_only', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION ird_insert_only()', t || '_insert_only', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['sulimha_purchase_bills','sulimha_purchase_lines','sulimha_vat_filings','sulimha_vat_checklist'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_row_history', t);
    EXECUTE format('CREATE TRIGGER %I AFTER UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION row_history_write(''id'')', t || '_row_history', t);
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_no_truncate', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION no_truncate()', t || '_no_truncate', t);
  END LOOP;
END $$;

COMMIT;

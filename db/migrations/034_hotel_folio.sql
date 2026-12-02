-- 034_hotel_folio.sql
-- Step 10 H2a (docs/specs/step10-hotel.md version 3, owner's decisions of 2026-12-02): Sulimha Durbar's guest folio,
-- deposits and payments, invoices and credit notes, and the reprint log. No ledger row is written (that is H2b).
--   hotel_settings.sulimha_vat_*        Sulimha's own VAT switch (off; the VAT number is its PAN); sulimha_pan = 108826304
--   hotel_reservations.nationality, id_type, id_no   optional; at check-in a foreign guest needs an ID type and number
--   hotel_charge_items                  the admin's list of extra charges (none seeded)
--   hotel_folio_lines                   charges, discounts, corrections; insert-only (a mistake is reversed by a new line)
--   hotel_payments                      deposits, payments, refunds, forfeits (SD-RC- receipts); only the void fields change
--   hotel_invoices, hotel_invoice_lines SD- before Sulimha's VAT date, SD-TI- from it; insert-only
--   hotel_credit_notes, hotel_credit_note_lines   SD-CN-, part credits by line; insert-only
--   hotel_print_log                     every print; copy 0 is the original, 1, 2... "COPY OF ORIGINAL - n"; insert-only
-- The series use voucher_sequences (types SD, SDTI, SDCN, SDRC, per fiscal year), gap-free like LHC's. LHC's own series,
-- invoices, VAT and ledger are not touched.
-- Only adds (plus Sulimha's PAN where it is empty). Idempotent: safe to run twice.
-- Run on the server AFTER a backup, BEFORE deploy.sh and before pushing to main (root: feed the file with <):
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < /tmp/034.sql

BEGIN;

-- ── Sulimha's VAT switch and PAN ──
ALTER TABLE hotel_settings ADD COLUMN IF NOT EXISTS sulimha_vat_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE hotel_settings ADD COLUMN IF NOT EXISTS sulimha_vat_start_date date;
ALTER TABLE hotel_settings ADD COLUMN IF NOT EXISTS sulimha_vat_by text;
ALTER TABLE hotel_settings ADD COLUMN IF NOT EXISTS sulimha_vat_at timestamp;
INSERT INTO hotel_settings (id, sulimha_pan) VALUES (1, '108826304') ON CONFLICT (id) DO NOTHING;
UPDATE hotel_settings SET sulimha_pan = '108826304' WHERE id = 1 AND (sulimha_pan IS NULL OR sulimha_pan = '');

-- ── the guest's nationality and ID on the reservation ──
ALTER TABLE hotel_reservations ADD COLUMN IF NOT EXISTS nationality text;
ALTER TABLE hotel_reservations ADD COLUMN IF NOT EXISTS id_type text;
ALTER TABLE hotel_reservations ADD COLUMN IF NOT EXISTS id_no text;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hotel_reservations_id_type_check') THEN
    ALTER TABLE hotel_reservations ADD CONSTRAINT hotel_reservations_id_type_check
      CHECK (id_type IS NULL OR id_type IN ('passport','citizenship','driving_licence','voter_id','other'));
  END IF;
END $$;

-- ── the charge list ──
CREATE TABLE IF NOT EXISTS hotel_charge_items (
  id            serial PRIMARY KEY,
  name          text NOT NULL,
  amount        numeric(12,2) NOT NULL CHECK (amount >= 0),
  includes_vat  boolean NOT NULL DEFAULT true,
  active        boolean NOT NULL DEFAULT true,
  sort_order    integer NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS hotel_charge_items_name_idx ON hotel_charge_items(name);

-- ── the folio ──
CREATE TABLE IF NOT EXISTS hotel_folio_lines (
  id              serial PRIMARY KEY,
  reservation_id  integer NOT NULL REFERENCES hotel_reservations(id),
  day             date NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('charge','discount','correction')),
  charge_item_id  integer REFERENCES hotel_charge_items(id),
  description     text NOT NULL,
  quantity        numeric(10,2) NOT NULL DEFAULT 1,
  unit_amount     numeric(12,2) NOT NULL,
  amount          numeric(12,2) NOT NULL,
  includes_vat    boolean NOT NULL DEFAULT true,
  reverses_id     integer REFERENCES hotel_folio_lines(id),
  reason          text,
  created_by      text NOT NULL,
  created_at      timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hotel_folio_lines_res_idx ON hotel_folio_lines(reservation_id);
CREATE UNIQUE INDEX IF NOT EXISTS hotel_folio_lines_reverses_idx ON hotel_folio_lines(reverses_id) WHERE reverses_id IS NOT NULL;

-- ── money ──
CREATE TABLE IF NOT EXISTS hotel_payments (
  id              serial PRIMARY KEY,
  receipt_no      text,
  reservation_id  integer NOT NULL REFERENCES hotel_reservations(id),
  kind            text NOT NULL CHECK (kind IN ('deposit','payment','refund','forfeit')),
  mode            text CHECK (mode IS NULL OR mode IN ('cash','nabil_pos','hbl_pos','nabil_qr','hbl_qr','bank_transfer','ota_collect','agency_credit')),
  bank            text CHECK (bank IS NULL OR bank IN ('nabil','hbl')),
  channel_id      integer REFERENCES hotel_channels(id),
  day             date NOT NULL,
  amount          numeric(12,2) NOT NULL CHECK (amount > 0),
  usd_amount      numeric(12,2),
  reference       text,
  reason          text,
  status          text NOT NULL DEFAULT 'active' CHECK (status IN ('active','void')),
  void_reason     text,
  voided_by       text,
  voided_at       timestamp,
  created_by      text NOT NULL,
  created_at      timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hotel_payments_res_idx ON hotel_payments(reservation_id);
CREATE UNIQUE INDEX IF NOT EXISTS hotel_payments_receipt_idx ON hotel_payments(receipt_no) WHERE receipt_no IS NOT NULL;

-- ── invoices and credit notes ──
CREATE TABLE IF NOT EXISTS hotel_invoices (
  id              serial PRIMARY KEY,
  invoice_no      text NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('invoice','tax_invoice')),
  reservation_id  integer NOT NULL REFERENCES hotel_reservations(id),
  stay_id         integer,
  invoice_date    date NOT NULL,
  buyer_name      text NOT NULL,
  buyer_pan       text,
  buyer_address   text,
  seller_name     text NOT NULL,
  seller_address  text NOT NULL,
  seller_pan      text NOT NULL,
  channel_name    text,
  booking_ref     text,
  room            text,
  arrival         date,
  departure       date,
  net             numeric(12,2) NOT NULL,
  vat             numeric(12,2) NOT NULL,
  total           numeric(12,2) NOT NULL,
  usd_rate        numeric(12,4),
  usd_rate_day    date,
  usd_total       numeric(12,2),
  created_by      text NOT NULL,
  created_at      timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS hotel_invoices_no_idx ON hotel_invoices(invoice_no);
CREATE INDEX IF NOT EXISTS hotel_invoices_res_idx ON hotel_invoices(reservation_id);
CREATE INDEX IF NOT EXISTS hotel_invoices_date_idx ON hotel_invoices(invoice_date);

CREATE TABLE IF NOT EXISTS hotel_invoice_lines (
  id              serial PRIMARY KEY,
  invoice_id      integer NOT NULL REFERENCES hotel_invoices(id),
  kind            text NOT NULL CHECK (kind IN ('night','charge','discount')),
  night           date,
  folio_line_id   integer REFERENCES hotel_folio_lines(id),
  description     text NOT NULL,
  quantity        numeric(10,2) NOT NULL DEFAULT 1,
  currency        text NOT NULL DEFAULT 'NPR',
  foreign_amount  numeric(12,2),
  includes_vat    boolean NOT NULL,
  amount          numeric(12,2) NOT NULL,
  net             numeric(12,2) NOT NULL,
  vat             numeric(12,2) NOT NULL
);
CREATE INDEX IF NOT EXISTS hotel_invoice_lines_inv_idx ON hotel_invoice_lines(invoice_id);

CREATE TABLE IF NOT EXISTS hotel_credit_notes (
  id          serial PRIMARY KEY,
  note_no     text NOT NULL,
  invoice_id  integer NOT NULL REFERENCES hotel_invoices(id),
  note_date   date NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('part','cancel')),
  reason      text NOT NULL,
  net         numeric(12,2) NOT NULL,
  vat         numeric(12,2) NOT NULL,
  total       numeric(12,2) NOT NULL,
  created_by  text NOT NULL,
  created_at  timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS hotel_credit_notes_no_idx ON hotel_credit_notes(note_no);
CREATE INDEX IF NOT EXISTS hotel_credit_notes_inv_idx ON hotel_credit_notes(invoice_id);

CREATE TABLE IF NOT EXISTS hotel_credit_note_lines (
  id               serial PRIMARY KEY,
  note_id          integer NOT NULL REFERENCES hotel_credit_notes(id),
  invoice_line_id  integer NOT NULL REFERENCES hotel_invoice_lines(id),
  amount           numeric(12,2) NOT NULL CHECK (amount > 0),
  net              numeric(12,2) NOT NULL,
  vat              numeric(12,2) NOT NULL
);
CREATE INDEX IF NOT EXISTS hotel_credit_note_lines_line_idx ON hotel_credit_note_lines(invoice_line_id);

-- ── the print log ──
CREATE TABLE IF NOT EXISTS hotel_print_log (
  id          serial PRIMARY KEY,
  doc_type    text NOT NULL CHECK (doc_type IN ('invoice','credit_note','receipt','statement')),
  doc_id      integer NOT NULL,
  copy_no     integer NOT NULL CHECK (copy_no >= 0),
  reason      text,
  printed_by  text NOT NULL,
  printed_at  timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS hotel_print_log_copy_idx ON hotel_print_log(doc_type, doc_id, copy_no);

-- ── no edits: documents, lines and logs are insert-only; a payment may only be voided ──
CREATE OR REPLACE FUNCTION hotel_doc_insert_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is insert-only: rows are never changed or deleted', TG_TABLE_NAME;
END $$;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['hotel_folio_lines','hotel_invoices','hotel_invoice_lines','hotel_credit_notes','hotel_credit_note_lines','hotel_print_log'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_no_change', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION hotel_doc_insert_only()', t || '_no_change', t);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION hotel_payment_void_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'hotel_payments rows are never deleted: void the payment with a reason'; END IF;
  IF OLD.status <> 'active' OR NEW.status <> 'void'
     OR (to_jsonb(NEW) - ARRAY['status','void_reason','voided_by','voided_at']) <> (to_jsonb(OLD) - ARRAY['status','void_reason','voided_by','voided_at']) THEN
    RAISE EXCEPTION 'a hotel payment can only be voided (with a reason); nothing else changes';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS hotel_payments_void_only ON hotel_payments;
CREATE TRIGGER hotel_payments_void_only BEFORE UPDATE OR DELETE ON hotel_payments FOR EACH ROW EXECUTE FUNCTION hotel_payment_void_only();

COMMIT;

-- Checks (read-only):
--   SELECT sulimha_pan, sulimha_vat_enabled, sulimha_vat_start_date FROM hotel_settings;        -- 108826304 | f | (empty)
--   SELECT count(*) FROM hotel_invoices;                                                       -- 0
--   SELECT tgname FROM pg_trigger WHERE tgname LIKE 'hotel_%no_change' OR tgname = 'hotel_payments_void_only' ORDER BY 1;  -- 7 rows (with 032's two: 9)
--   SELECT voucher_type, fiscal_year, last_number FROM voucher_sequences WHERE voucher_type LIKE 'SD%';               -- none yet

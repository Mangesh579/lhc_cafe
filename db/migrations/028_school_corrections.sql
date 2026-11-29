-- 028_school_corrections.sql
-- Step 6c (docs/specs/step6-course-fees.md section 14, approved 2026-11-29): withdrawal, fee credit notes, refunds, voids
-- and completion.
--   enrolments: withdrawn_on (the last day taught), withdraw_reason, withdrawn_by, completed_by, completed_at
--   fee_invoices: void_reason, voided_by, voided_at (a void keeps its FI and TI numbers, listed as cancelled)
--   fee_credit_notes (FC-): withdrawal, cancel or adjustment; the 2350 part (unearned) and the 4100 part (earned days)
--   fee_refunds (RF-): money paid back from one receipt's unallocated part, from the drawer (with a CV number) or a bank
--   fee_allocations: a negative row records money released from an invoice by a credit note (released_by_note_id)
-- Idempotent: safe to run twice. No existing row changes.
-- Run on the server AFTER a backup, BEFORE deploy.sh and before pushing to main:
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 -f db/migrations/028_school_corrections.sql

BEGIN;

ALTER TABLE enrolments ADD COLUMN IF NOT EXISTS withdrawn_on date;
ALTER TABLE enrolments ADD COLUMN IF NOT EXISTS withdraw_reason text;
ALTER TABLE enrolments ADD COLUMN IF NOT EXISTS withdrawn_by text;
ALTER TABLE enrolments ADD COLUMN IF NOT EXISTS completed_by text;
ALTER TABLE enrolments ADD COLUMN IF NOT EXISTS completed_at timestamp;

ALTER TABLE fee_invoices ADD COLUMN IF NOT EXISTS void_reason text;
ALTER TABLE fee_invoices ADD COLUMN IF NOT EXISTS voided_by text;
ALTER TABLE fee_invoices ADD COLUMN IF NOT EXISTS voided_at timestamp;

CREATE TABLE IF NOT EXISTS fee_credit_notes (
  id             serial PRIMARY KEY,
  note_no        text NOT NULL UNIQUE,
  invoice_id     integer NOT NULL REFERENCES fee_invoices(id),
  enrolment_id   integer NOT NULL REFERENCES enrolments(id),
  customer_id    integer NOT NULL REFERENCES loyalty_customers(id),
  note_date      date NOT NULL,
  kind           text NOT NULL CHECK (kind IN ('withdrawal', 'cancel', 'adjustment')),
  fee            numeric(12,2) NOT NULL CHECK (fee >= 0),   -- before VAT
  vat_amount     numeric(12,2) NOT NULL DEFAULT 0,
  total          numeric(12,2) NOT NULL CHECK (total >= 0),
  part_2350      numeric(12,2) NOT NULL DEFAULT 0,          -- the unearned part credited
  part_4100      numeric(12,2) NOT NULL DEFAULT 0,          -- earned days credited too
  default_fee    numeric(12,2),
  reason         text NOT NULL,
  status         text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'void')),
  void_reason    text,
  voided_by      text,
  voided_at      timestamp,
  created_by     text NOT NULL,
  created_at     timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fee_credit_notes_invoice_idx ON fee_credit_notes(invoice_id);
CREATE INDEX IF NOT EXISTS fee_credit_notes_customer_idx ON fee_credit_notes(customer_id);

CREATE TABLE IF NOT EXISTS fee_refunds (
  id           serial PRIMARY KEY,
  voucher_no   text NOT NULL UNIQUE,
  receipt_id   integer NOT NULL REFERENCES customer_receipts(id),
  customer_id  integer NOT NULL REFERENCES loyalty_customers(id),
  refund_date  date NOT NULL,
  amount       numeric(12,2) NOT NULL CHECK (amount > 0),
  paid_via     text NOT NULL CHECK (paid_via IN ('drawer', 'cheque', 'online')),
  bank_account text CHECK (bank_account IN ('nabil', 'hbl')),
  reference    text,
  cv_no        text,
  reason       text NOT NULL,
  status       text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'void')),
  void_reason  text,
  voided_by    text,
  voided_at    timestamp,
  created_by   text NOT NULL,
  created_at   timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fee_refunds_receipt_idx ON fee_refunds(receipt_id);
CREATE INDEX IF NOT EXISTS fee_refunds_customer_idx ON fee_refunds(customer_id);

-- a credit note releases money from an invoice with a negative allocation row (the history stays)
ALTER TABLE fee_allocations ADD COLUMN IF NOT EXISTS released_by_note_id integer;
DO $$ DECLARE c text; BEGIN
  SELECT conname INTO c FROM pg_constraint WHERE conrelid = 'fee_allocations'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%amount > %';
  IF c IS NOT NULL THEN EXECUTE format('ALTER TABLE fee_allocations DROP CONSTRAINT %I', c); END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fee_allocations_amount_chk') THEN
    ALTER TABLE fee_allocations ADD CONSTRAINT fee_allocations_amount_chk CHECK (amount <> 0);
  END IF;
END $$;

COMMIT;

-- Check afterwards:
--   SELECT table_name FROM information_schema.tables WHERE table_name IN ('fee_credit_notes', 'fee_refunds') ORDER BY 1;   -- 2 rows
--   SELECT column_name FROM information_schema.columns WHERE table_name = 'enrolments' AND column_name IN ('withdrawn_on', 'completed_by') ORDER BY 1;   -- 2 rows
--   SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'fee_allocations_amount_chk';   -- CHECK ((amount <> (0)::numeric))

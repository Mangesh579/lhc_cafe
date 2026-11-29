-- 027_school_fees.sql
-- Step 6a (docs/specs/step6-course-fees.md, owner's answers 2026-11-28): the barista school.
--   courses, course_charges, course_batches, enrolments, fee_schedule (instalments: due dates only),
--   fee_invoices (FI-; frozen VAT; a TI- number when taxable with VAT on), fee_invoice_lines,
--   fee_allocations (a customer receipt set against a fee invoice; receipt_allocations is unchanged).
--   loyalty_customers.kind may now also be 'student'.
-- Idempotent: safe to run twice. No existing row changes.
-- Run on the server AFTER a backup, BEFORE deploy.sh and before pushing to main:
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 -f db/migrations/027_school_fees.sql

BEGIN;

-- a student is a customer of kind 'student'
ALTER TABLE loyalty_customers DROP CONSTRAINT IF EXISTS loyalty_customers_kind_chk;
ALTER TABLE loyalty_customers ADD CONSTRAINT loyalty_customers_kind_chk CHECK (kind IN ('member', 'hotel_guest', 'student'));

CREATE TABLE IF NOT EXISTS courses (
  id            serial PRIMARY KEY,
  code          text NOT NULL UNIQUE,
  name          text NOT NULL,
  fee           numeric(12,2) NOT NULL CHECK (fee >= 0),
  length_days   integer NOT NULL CHECK (length_days BETWEEN 1 AND 366),
  hours         integer,
  vat_treatment text NOT NULL DEFAULT 'taxable' CHECK (vat_treatment IN ('taxable', 'exempt')),
  active        boolean NOT NULL DEFAULT true,
  created_by    text NOT NULL,
  created_at    timestamp NOT NULL DEFAULT now(),
  updated_at    timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS course_charges (
  id        serial PRIMARY KEY,
  course_id integer NOT NULL REFERENCES courses(id),
  name      text NOT NULL,
  amount    numeric(12,2) NOT NULL CHECK (amount >= 0),
  earned    text NOT NULL DEFAULT 'end' CHECK (earned IN ('course', 'end')),
  active    boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS course_batches (
  id         serial PRIMARY KEY,
  course_id  integer NOT NULL REFERENCES courses(id),
  name       text NOT NULL,
  start_date date NOT NULL,
  end_date   date NOT NULL,
  capacity   integer,
  trainer    text,
  status     text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'running', 'finished', 'cancelled')),
  dates_note text,
  created_by text NOT NULL,
  created_at timestamp NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date)
);
CREATE INDEX IF NOT EXISTS course_batches_course_idx ON course_batches(course_id);

CREATE TABLE IF NOT EXISTS enrolments (
  id               serial PRIMARY KEY,
  customer_id      integer NOT NULL REFERENCES loyalty_customers(id),
  bill_to_id       integer NOT NULL REFERENCES loyalty_customers(id),
  batch_id         integer NOT NULL REFERENCES course_batches(id),
  admitted_on      date NOT NULL,
  standard_fee     numeric(12,2) NOT NULL,
  charges_total    numeric(12,2) NOT NULL DEFAULT 0,
  discount         numeric(12,2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
  discount_reason  text,
  discount_by      text,
  net_fee          numeric(12,2) NOT NULL CHECK (net_fee >= 0),
  status           text NOT NULL DEFAULT 'admitted' CHECK (status IN ('admitted', 'withdrawn', 'completed', 'cancelled')),
  certificate_no   text,
  certificate_date date,
  notes            text,
  admitted_by      text NOT NULL,
  created_at       timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS enrolments_customer_idx ON enrolments(customer_id);
CREATE INDEX IF NOT EXISTS enrolments_batch_idx ON enrolments(batch_id);

CREATE TABLE IF NOT EXISTS fee_schedule (
  id            serial PRIMARY KEY,
  enrolment_id  integer NOT NULL REFERENCES enrolments(id),
  instalment_no integer NOT NULL,
  due_date      date NOT NULL,
  amount        numeric(12,2) NOT NULL CHECK (amount > 0)
);
CREATE INDEX IF NOT EXISTS fee_schedule_enrolment_idx ON fee_schedule(enrolment_id);

CREATE TABLE IF NOT EXISTS fee_invoices (
  id             serial PRIMARY KEY,
  invoice_no     text NOT NULL UNIQUE,
  enrolment_id   integer NOT NULL REFERENCES enrolments(id),
  customer_id    integer NOT NULL REFERENCES loyalty_customers(id),
  invoice_date   date NOT NULL,
  vat_treatment  text NOT NULL CHECK (vat_treatment IN ('taxable', 'exempt')),
  net            numeric(12,2) NOT NULL CHECK (net >= 0),
  taxable        numeric(12,2) NOT NULL DEFAULT 0,
  non_taxable    numeric(12,2) NOT NULL DEFAULT 0,
  vat_rate       numeric(5,2),
  vat_amount     numeric(12,2) NOT NULL DEFAULT 0,
  total          numeric(12,2) NOT NULL CHECK (total >= 0),
  tax_invoice_no text,
  tax_invoice_at timestamp,
  status         text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'void')),
  created_by     text NOT NULL,
  created_at     timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fee_invoices_customer_idx ON fee_invoices(customer_id);
CREATE UNIQUE INDEX IF NOT EXISTS fee_invoices_tax_invoice_no_key ON fee_invoices(tax_invoice_no) WHERE tax_invoice_no IS NOT NULL;

CREATE TABLE IF NOT EXISTS fee_invoice_lines (
  id         serial PRIMARY KEY,
  invoice_id integer NOT NULL REFERENCES fee_invoices(id),
  kind       text NOT NULL CHECK (kind IN ('course', 'charge', 'discount')),
  name       text NOT NULL,
  amount     numeric(12,2) NOT NULL,
  earned     text NOT NULL DEFAULT 'course' CHECK (earned IN ('course', 'end'))
);

CREATE TABLE IF NOT EXISTS fee_allocations (
  id             serial PRIMARY KEY,
  receipt_id     integer NOT NULL REFERENCES customer_receipts(id),
  fee_invoice_id integer NOT NULL REFERENCES fee_invoices(id),
  amount         numeric(12,2) NOT NULL CHECK (amount > 0),
  created_by     text,
  created_at     timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fee_allocations_receipt_idx ON fee_allocations(receipt_id);
CREATE INDEX IF NOT EXISTS fee_allocations_invoice_idx ON fee_allocations(fee_invoice_id);

COMMIT;

-- Check afterwards:
--   SELECT table_name FROM information_schema.tables WHERE table_name IN ('courses','course_charges','course_batches','enrolments','fee_schedule','fee_invoices','fee_invoice_lines','fee_allocations') ORDER BY 1;   -- 8 rows
--   SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'loyalty_customers_kind_chk';   -- includes 'student'

-- 029_payroll.sql
-- Step 7 (docs/specs/step7-payroll.md, approved 2026-11-29 with the owner's answers in section 10): payroll.
--   employees              staff apart from app logins (PAN, department, SSF switch, how paid, default OT rate)
--   salary_structures      basic and allowances, effective dated (a raise is a new row)
--   payroll_runs           one per BS month: draft, approved or no_payroll; the journal frozen at approval
--   payslips               one per employee per run, every figure and rate frozen
--   staff_advances         advances and loans (and opening advances), recovered on the payslips
--   salary_payments        net pay paid by bank, cheque or the drawer
--   payroll_rules          SSF, gratuity, festival and deduction rules (UNVERIFIED until the accountant confirms)
--   income_tax_slabs       the salary tax slabs per fiscal year and status (UNVERIFIED until confirmed)
--   journal_lines          + employee_id (the 2300, 1350, 2250 and 2330 sub-ledger)
--   tax_payments           kind may be ssf_deposit
--   accounts               6010, 6050, 6060, 6070, 2310, 2330
-- Idempotent: safe to run twice. No existing row changes.
-- Run on the server AFTER a backup, BEFORE deploy.sh and before pushing to main:
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 -f db/migrations/029_payroll.sql

BEGIN;

CREATE TABLE IF NOT EXISTS employees (
  id               serial PRIMARY KEY,
  code             text NOT NULL UNIQUE,
  name             text NOT NULL,
  phone            text,
  address          text,
  pan              text,
  citizenship_no   text,
  join_date        date NOT NULL,
  leave_date       date,
  leave_reason     text,
  department       text NOT NULL CHECK (department IN ('kitchen', 'beverage', 'service', 'school', 'admin')),
  designation      text,
  tax_status       text NOT NULL DEFAULT 'single' CHECK (tax_status IN ('single', 'couple')),
  ssf_registered   boolean NOT NULL DEFAULT false,
  ssf_no           text,
  pay_via          text NOT NULL DEFAULT 'bank' CHECK (pay_via IN ('bank', 'cash')),
  bank_name        text,
  bank_account_no  text,
  ot_rate          numeric(12,2) CHECK (ot_rate IS NULL OR ot_rate >= 0),
  user_id          integer,
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'left')),
  created_by       text NOT NULL,
  created_at       timestamp NOT NULL DEFAULT now(),
  updated_at       timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS salary_structures (
  id              serial PRIMARY KEY,
  employee_id     integer NOT NULL REFERENCES employees(id),
  effective_from  date NOT NULL,
  basic           numeric(12,2) NOT NULL CHECK (basic >= 0),
  allowances      jsonb NOT NULL DEFAULT '[]'::jsonb,   -- [{ name, amount, taxable }]
  note            text,
  created_by      text NOT NULL,
  created_at      timestamp NOT NULL DEFAULT now(),
  CONSTRAINT salary_structures_from_key UNIQUE (employee_id, effective_from)
);

CREATE TABLE IF NOT EXISTS payroll_runs (
  id           serial PRIMARY KEY,
  bs_year      integer NOT NULL,
  bs_month     integer NOT NULL CHECK (bs_month BETWEEN 1 AND 12),
  from_day     date NOT NULL,
  to_day       date NOT NULL,
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'no_payroll')),
  festival     boolean NOT NULL DEFAULT false,
  journal      jsonb,               -- the lines frozen at the last approval (what posts)
  approved_by  text,
  approved_at  timestamp,
  note         text,
  created_by   text NOT NULL,
  created_at   timestamp NOT NULL DEFAULT now(),
  CONSTRAINT payroll_runs_month_key UNIQUE (bs_year, bs_month)
);

CREATE TABLE IF NOT EXISTS payslips (
  id                serial PRIMARY KEY,
  run_id            integer NOT NULL REFERENCES payroll_runs(id),
  employee_id       integer NOT NULL REFERENCES employees(id),
  department        text NOT NULL,
  days_in_month     integer NOT NULL,
  days_employed     numeric(5,1) NOT NULL,
  unpaid_days       numeric(5,1) NOT NULL DEFAULT 0,
  basic             numeric(12,2) NOT NULL DEFAULT 0,   -- the monthly basic in force
  earned_basic      numeric(12,2) NOT NULL DEFAULT 0,
  allowances        numeric(12,2) NOT NULL DEFAULT 0,
  ot_hours          numeric(7,2) NOT NULL DEFAULT 0,
  ot_rate           numeric(12,2) NOT NULL DEFAULT 0,
  ot_amount         numeric(12,2) NOT NULL DEFAULT 0,
  festival          numeric(12,2) NOT NULL DEFAULT 0,
  bonus             numeric(12,2) NOT NULL DEFAULT 0,
  bonus_reason      text,
  arrears           numeric(12,2) NOT NULL DEFAULT 0,   -- + arrears, - recovery of an earlier month (after its lock)
  arrears_reason    text,
  gross             numeric(12,2) NOT NULL DEFAULT 0,
  taxable           numeric(12,2) NOT NULL DEFAULT 0,
  ssf_employee      numeric(12,2) NOT NULL DEFAULT 0,
  ssf_employer      numeric(12,2) NOT NULL DEFAULT 0,
  gratuity          numeric(12,2) NOT NULL DEFAULT 0,
  tds               numeric(12,2) NOT NULL DEFAULT 0,
  advance_recovery  numeric(12,2) NOT NULL DEFAULT 0,
  fine              numeric(12,2) NOT NULL DEFAULT 0,
  fine_reason       text,
  other_deduction   numeric(12,2) NOT NULL DEFAULT 0,
  other_reason      text,
  net               numeric(12,2) NOT NULL DEFAULT 0,
  detail            jsonb NOT NULL DEFAULT '{}'::jsonb,  -- the rates and the TDS working, frozen
  CONSTRAINT payslips_run_employee_key UNIQUE (run_id, employee_id)
);
CREATE INDEX IF NOT EXISTS payslips_employee_idx ON payslips(employee_id);

CREATE TABLE IF NOT EXISTS staff_advances (
  id            serial PRIMARY KEY,
  voucher_no    text UNIQUE,
  employee_id   integer NOT NULL REFERENCES employees(id),
  advance_date  date NOT NULL,
  amount        numeric(12,2) NOT NULL CHECK (amount > 0),
  kind          text NOT NULL DEFAULT 'advance' CHECK (kind IN ('advance', 'opening')),
  paid_via      text CHECK (paid_via IN ('drawer', 'bank', 'cheque')),
  bank_account  text CHECK (bank_account IN ('nabil', 'hbl')),
  reference     text,
  instalment    numeric(12,2) NOT NULL DEFAULT 0 CHECK (instalment >= 0),
  reason        text NOT NULL,
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'void')),
  void_reason   text,
  voided_by     text,
  voided_at     timestamp,
  created_by    text NOT NULL,
  created_at    timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS staff_advances_employee_idx ON staff_advances(employee_id);

CREATE TABLE IF NOT EXISTS salary_payments (
  id            serial PRIMARY KEY,
  voucher_no    text NOT NULL UNIQUE,
  run_id        integer NOT NULL REFERENCES payroll_runs(id),
  employee_id   integer NOT NULL REFERENCES employees(id),
  payment_date  date NOT NULL,
  amount        numeric(12,2) NOT NULL CHECK (amount > 0),
  paid_via      text NOT NULL CHECK (paid_via IN ('drawer', 'bank', 'cheque')),
  bank_account  text CHECK (bank_account IN ('nabil', 'hbl')),
  reference     text,
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'void')),
  void_reason   text,
  voided_by     text,
  voided_at     timestamp,
  created_by    text NOT NULL,
  created_at    timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS salary_payments_employee_idx ON salary_payments(employee_id);
CREATE INDEX IF NOT EXISTS salary_payments_run_idx ON salary_payments(run_id);

CREATE TABLE IF NOT EXISTS payroll_rules (
  code          text PRIMARY KEY,
  label         text NOT NULL,
  value         numeric(14,3),
  note          text,
  set_by        text NOT NULL,
  updated_at    timestamp NOT NULL DEFAULT now(),
  confirmed_by  text,
  confirmed_at  timestamp
);
INSERT INTO payroll_rules (code, label, value, note, set_by) VALUES
  ('ssf_employee',            'SSF employee share, % of the basic',                       11,      'N1 (UNVERIFIED)', 'migration 029'),
  ('ssf_employer',            'SSF employer share, % of the basic',                       20,      'N1 (UNVERIFIED)', 'migration 029'),
  ('gratuity_rate',           'Gratuity provision (not in SSF), % of the basic',          8.33,    'N12 (UNVERIFIED)', 'migration 029'),
  ('festival_months',         'Festival allowance, months of basic a year',               1,       'N11 (UNVERIFIED)', 'migration 029'),
  ('retirement_cap_amount',   'Retirement contribution deduction, at most (Rs a year)',   500000,  'N9 (UNVERIFIED)', 'migration 029'),
  ('retirement_cap_fraction', 'Retirement contribution deduction, at most (% of income)', 33.333,  'N9 (UNVERIFIED)', 'migration 029'),
  ('sst_waived_for_ssf',      'First-slab 1% (SST) waived for SSF contributors (1 yes, 0 no)', 1,  'N8 (UNVERIFIED)', 'migration 029'),
  ('minimum_wage',            'Minimum monthly wage for the warning (Rs; empty: no warning)', NULL, 'N14 (UNVERIFIED, enter the amount)', 'migration 029')
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS income_tax_slabs (
  id            serial PRIMARY KEY,
  fiscal_year   text NOT NULL,                   -- e.g. 2083/84
  tax_status    text NOT NULL CHECK (tax_status IN ('single', 'couple')),
  seq           integer NOT NULL,
  upto          numeric(14,2),                   -- the slab's top (annual taxable income); empty: no top
  rate          numeric(6,3) NOT NULL CHECK (rate >= 0 AND rate <= 100),
  note          text,
  set_by        text NOT NULL,
  updated_at    timestamp NOT NULL DEFAULT now(),
  confirmed_by  text,
  confirmed_at  timestamp,
  CONSTRAINT income_tax_slabs_key UNIQUE (fiscal_year, tax_status, seq)
);
-- Only the first slab is seeded (step 5 research R12): the accountant adds the higher slabs from the Finance Act
INSERT INTO income_tax_slabs (fiscal_year, tax_status, seq, upto, rate, note, set_by) VALUES
  ('2083/84', 'single', 1, 1000000, 1, 'R12/N6 (UNVERIFIED): add the higher slabs', 'migration 029'),
  ('2083/84', 'couple', 1, 1000000, 1, 'N7 (UNVERIFIED): copied from single, check the couple first slab', 'migration 029')
ON CONFLICT (fiscal_year, tax_status, seq) DO NOTHING;

ALTER TABLE journal_lines ADD COLUMN IF NOT EXISTS employee_id integer;
CREATE INDEX IF NOT EXISTS journal_lines_employee_idx ON journal_lines(employee_id) WHERE employee_id IS NOT NULL;

-- tax_payments: an SSF deposit is a third kind
DO $$ DECLARE c text; BEGIN
  SELECT conname INTO c FROM pg_constraint WHERE conrelid = 'tax_payments'::regclass AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%kind%' AND pg_get_constraintdef(oid) NOT LIKE '%ssf_deposit%';
  IF c IS NOT NULL THEN EXECUTE format('ALTER TABLE tax_payments DROP CONSTRAINT %I', c); END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tax_payments_kind_chk') THEN
    ALTER TABLE tax_payments ADD CONSTRAINT tax_payments_kind_chk CHECK (kind IN ('vat_payment', 'tds_deposit', 'ssf_deposit'));
  END IF;
END $$;

INSERT INTO accounts (code, name, type, normal_side, parent_code, active, sort_order, created_by) VALUES
  ('2310', 'SSF payable',                           'liability', 'credit', '2000', true, 2310, 'migration 029'),
  ('2330', 'Gratuity payable',                      'liability', 'credit', '2000', true, 2330, 'migration 029'),
  ('6010', 'Trainer salaries (school)',             'expense',   'debit',  NULL,   true, 6010, 'migration 029'),
  ('6050', 'Employer SSF contribution',             'expense',   'debit',  NULL,   true, 6050, 'migration 029'),
  ('6060', 'Gratuity',                              'expense',   'debit',  NULL,   true, 6060, 'migration 029'),
  ('6070', 'Staff bonus and festival allowance',    'expense',   'debit',  NULL,   true, 6070, 'migration 029')
ON CONFLICT (code) DO NOTHING;

COMMIT;

-- Check afterwards:
--   SELECT count(*) FROM information_schema.tables WHERE table_name IN ('employees','salary_structures','payroll_runs','payslips','staff_advances','salary_payments','payroll_rules','income_tax_slabs');   -- 8
--   SELECT code FROM accounts WHERE code IN ('2310','2330','6010','6050','6060','6070') ORDER BY 1;   -- 6 rows
--   SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'tax_payments_kind_chk';   -- includes ssf_deposit
--   SELECT count(*) FROM payroll_rules;   -- 8
--   SELECT count(*) FROM income_tax_slabs;   -- 2

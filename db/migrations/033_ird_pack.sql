-- 033_ird_pack.sql
-- IRD software registration pack (owner, 2026-12-02): the four features IRD's sample prints need.
--   bill_print_logs.copy_no          every reprint is numbered per bill: "COPY OF ORIGINAL - 1", "- 2" ... (old rows are
--                                    numbered in the order they were printed); the table becomes insert-only
--   orders.tax_invoice_kind          'full' or 'abbreviated' (VAT Rules, Rule 17: a sale up to the limit with no named
--                                    buyer), frozen at payment with the tax invoice number; every existing tax invoice is 'full'
--   ledger_settings.abbreviated_invoice_limit   the limit, Rs 10,000 (a setting, UNVERIFIED until the accountant confirms)
--   audit_log                        logins (and failed logins), user changes and VAT switches; insert-only
-- Only adds: no invoice amount, ledger or customer row changes. Idempotent: safe to run twice.
-- Run on the server AFTER a backup, BEFORE deploy.sh and before pushing to main (root: feed the file with <):
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < /tmp/033.sql

BEGIN;

-- the same "insert-only" guard the hotel history tables use (032)
CREATE OR REPLACE FUNCTION ird_insert_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is insert-only: rows are never changed or deleted', TG_TABLE_NAME;
END $$;

-- ── reprint numbering ──
ALTER TABLE bill_print_logs ADD COLUMN IF NOT EXISTS copy_no integer;
DROP TRIGGER IF EXISTS bill_print_logs_no_change ON bill_print_logs;
UPDATE bill_print_logs l SET copy_no = x.n
  FROM (SELECT id, row_number() OVER (PARTITION BY order_id ORDER BY created_at, id) AS n FROM bill_print_logs) x
  WHERE x.id = l.id AND l.copy_no IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS bill_print_logs_order_copy ON bill_print_logs (order_id, copy_no);
CREATE TRIGGER bill_print_logs_no_change BEFORE UPDATE OR DELETE ON bill_print_logs FOR EACH ROW EXECUTE FUNCTION ird_insert_only();

-- ── abbreviated tax invoice ──
ALTER TABLE orders ADD COLUMN IF NOT EXISTS tax_invoice_kind text;
UPDATE orders SET tax_invoice_kind = 'full' WHERE tax_invoice_no IS NOT NULL AND tax_invoice_kind IS NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_tax_invoice_kind_check') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_tax_invoice_kind_check CHECK (tax_invoice_kind IS NULL OR tax_invoice_kind IN ('full', 'abbreviated'));
  END IF;
END $$;
ALTER TABLE ledger_settings ADD COLUMN IF NOT EXISTS abbreviated_invoice_limit numeric(12,2) NOT NULL DEFAULT 10000;

-- ── audit log ──
CREATE TABLE IF NOT EXISTS audit_log (
  id serial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  username text,
  action text NOT NULL,
  ref text,
  detail text,
  ip text
);
CREATE INDEX IF NOT EXISTS audit_log_at ON audit_log (at);
DROP TRIGGER IF EXISTS audit_log_no_change ON audit_log;
CREATE TRIGGER audit_log_no_change BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION ird_insert_only();

COMMIT;

-- Checks (read-only):
--   SELECT count(*) AS reprints, count(*) FILTER (WHERE copy_no IS NULL) AS unnumbered FROM bill_print_logs;   -- unnumbered 0
--   SELECT tax_invoice_kind, count(*) FROM orders WHERE tax_invoice_no IS NOT NULL GROUP BY 1;                -- only 'full' (or none)
--   SELECT abbreviated_invoice_limit FROM ledger_settings;                                                    -- 10000.00
--   SELECT count(*) FROM audit_log;                                                                           -- 0

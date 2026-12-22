-- 072_purchase_adds_to_stock.sql (Build 19, owner's brief 2026-12-22)
-- A purchase bill (or cash voucher) dated before today says whether it adds to current stock or is only recorded because the
-- stock was already counted. purchase_bills.adds_to_stock: true = adds to stock (every existing bill, and every bill dated
-- today); false = recorded only: the payable or payment, expense, input VAT, purchase register, supplier ledger and TDS are
-- posted as before, but no stock, no cost per unit, no last-purchase fields and no stock log row. Its void and its debit
-- notes move no stock either. No data is changed and no table is added (app_role.sql does not change: 24 protected tables).
--
-- Run (after a backup, BEFORE ./deploy.sh; the new API reads the column):
--   sudo -u postgres psql cafenexus -X -v ON_ERROR_STOP=1 < /tmp/072.sql
--   sudo -u postgres psql cafenexus -XAtc "SELECT sulimhadesk_app_grants();"     -- when the app role is in use (docs/ird/db-role.md)
-- Idempotent: a second run changes nothing.
-- Proof (read-only; expected: "adds_to_stock|boolean|NO|true", then 0, then the number of bills = the first count):
--   SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns
--     WHERE table_name = 'purchase_bills' AND column_name = 'adds_to_stock';
--   SELECT count(*) FROM purchase_bills WHERE adds_to_stock IS DISTINCT FROM true;
--   SELECT count(*) FROM purchase_bills;
-- Undo (only while no bill is recorded only):
--   ALTER TABLE purchase_bills DROP COLUMN IF EXISTS adds_to_stock;

SET lock_timeout = '5s';

BEGIN;
-- a constant default: PostgreSQL 11+ adds it without rewriting the table; every existing row reads true
ALTER TABLE purchase_bills ADD COLUMN IF NOT EXISTS adds_to_stock boolean NOT NULL DEFAULT true;
COMMIT;

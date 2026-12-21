-- 065_purchase_supplier_guard.sql (Build 13b H1, owner's brief 2026-12-21)
-- 064 made purchase_bills.supplier_id (and purchase_bill_requests.supplier_id) nullable for the cash voucher, which may name
-- a seller in free text. This puts the old rule back in the database for everything else: a purchase bill or an opening bill
-- always has a supplier. A request is a cash voucher request when its body says kind = cash_voucher (the app writes that).
-- Each check is added NOT VALID in a short transaction (no scan, a brief lock), and then validated on its own, which reads
-- the table under a lock that lets reads and writes go on. Before anything changes, the file refuses with a plain message if
-- a row would break the rule.
--
-- Proof that the existing rows satisfy it (read-only, run it first; both must be 0):
--   sudo -u postgres psql cafenexus -XAtc "SELECT count(*) FROM purchase_bills WHERE kind <> 'cash_voucher' AND supplier_id IS NULL"
--   sudo -u postgres psql cafenexus -XAtc "SELECT count(*) FROM purchase_bill_requests WHERE coalesce(body->>'kind', '') <> 'cash_voucher' AND supplier_id IS NULL"
-- Run (after a backup, BEFORE ./deploy.sh; the API does not depend on it, but run it while nothing new is being entered):
--   sudo -u postgres psql cafenexus -X -v ON_ERROR_STOP=1 < /tmp/065.sql
-- Idempotent: a second run adds nothing and validates again (both checks stay).
-- Checks (read-only):
--   SELECT conname, convalidated FROM pg_constraint WHERE conname IN ('purchase_bills_supplier_chk', 'purchase_bill_requests_supplier_chk') ORDER BY 1;
--     -- purchase_bill_requests_supplier_chk|t  and  purchase_bills_supplier_chk|t
-- Undo:
--   ALTER TABLE purchase_bills DROP CONSTRAINT IF EXISTS purchase_bills_supplier_chk;
--   ALTER TABLE purchase_bill_requests DROP CONSTRAINT IF EXISTS purchase_bill_requests_supplier_chk;

SET lock_timeout = '5s';

DO $$
DECLARE b int; r int;
BEGIN
  SELECT count(*) INTO b FROM purchase_bills WHERE kind <> 'cash_voucher' AND supplier_id IS NULL;
  SELECT count(*) INTO r FROM purchase_bill_requests WHERE coalesce(body->>'kind', '') <> 'cash_voucher' AND supplier_id IS NULL;
  IF b > 0 OR r > 0 THEN
    RAISE EXCEPTION 'Nothing changed: % purchase bill(s) and % bill request(s) have no supplier and are not cash vouchers. Send this message to the developer.', b, r;
  END IF;
END $$;

BEGIN;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_bills_supplier_chk') THEN
    ALTER TABLE purchase_bills ADD CONSTRAINT purchase_bills_supplier_chk
      CHECK (kind = 'cash_voucher' OR supplier_id IS NOT NULL) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_bill_requests_supplier_chk') THEN
    ALTER TABLE purchase_bill_requests ADD CONSTRAINT purchase_bill_requests_supplier_chk
      CHECK (coalesce(body->>'kind', '') = 'cash_voucher' OR supplier_id IS NOT NULL) NOT VALID;  -- coalesce: a NULL would pass a CHECK
  END IF;
END $$;
COMMIT;

ALTER TABLE purchase_bills VALIDATE CONSTRAINT purchase_bills_supplier_chk;
ALTER TABLE purchase_bill_requests VALIDATE CONSTRAINT purchase_bill_requests_supplier_chk;

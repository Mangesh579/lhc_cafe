-- 082_sulimha_purchase_correct.sql (branch sulimha-purchase-correct, owner's brief 2026-12-29; docs/design/sulimha-purchases-posting.md 6.2)
-- "Correct this bill" for Sulimha's purchase bills. A correction voids the old bill (with the reason) and saves the corrected
-- bill as a NEW row that names the old one, in one transaction. Both rows stay. The purchase book, the Purchase Register and the
-- VAT return leave the replaced bill out completely.
--   sulimha_purchase_bills.replaces_id   on the corrected bill: the id of the bill it replaces; empty on every other bill.
-- The old row changes only by its void (status, void_reason, voided_by, voided_at), which 070's trigger already allows and
-- nothing else; so this migration changes no trigger, no grant and no protected-table count, and needs nothing in db/roles/app_role.sql.
-- No existing row is changed.
--
-- Run (after a backup, BEFORE ./deploy.sh; the new API reads the new column):
--   sudo -u postgres psql cafenexus -X -v ON_ERROR_STOP=1 < /mnt/e/lhc_cafe/db/migrations/082_sulimha_purchase_correct.sql
-- Needs 070; stops with a clear error without it. Does not need 080 or 081. Idempotent: a second run changes nothing.
-- Proof (read-only). Expected: replaces_id|integer|YES; then 3; then 0 (before the first correction); then 3:
--   SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name = 'sulimha_purchase_bills' AND column_name = 'replaces_id';
--   SELECT (SELECT count(*) FROM pg_constraint WHERE conrelid = 'sulimha_purchase_bills'::regclass AND conname IN ('sulimha_purchase_bills_replaces_fk', 'sulimha_purchase_bills_replaces_chk'))
--        + (SELECT count(*) FROM pg_indexes WHERE indexname = 'sulimha_purchase_bills_replaces_idx');
--   SELECT count(*) FROM sulimha_purchase_bills WHERE replaces_id IS NOT NULL;
--   SELECT count(*) FROM pg_trigger WHERE tgrelid = 'sulimha_purchase_bills'::regclass AND NOT tgisinternal;   -- void only, history, truncate guard
-- Undo (only with the previous API deployed again and while the third proof query answers 0):
--   ALTER TABLE sulimha_purchase_bills DROP COLUMN IF EXISTS replaces_id;

SET lock_timeout = '5s';

BEGIN;

DO $$ BEGIN
  IF to_regclass('sulimha_purchase_bills') IS NULL THEN
    RAISE EXCEPTION '082 needs migration 070 first (sulimha_purchase_bills)';
  END IF;
END $$;

ALTER TABLE sulimha_purchase_bills ADD COLUMN IF NOT EXISTS replaces_id integer;

-- only a bill replaces a bill, and never itself
ALTER TABLE sulimha_purchase_bills DROP CONSTRAINT IF EXISTS sulimha_purchase_bills_replaces_fk;
ALTER TABLE sulimha_purchase_bills ADD CONSTRAINT sulimha_purchase_bills_replaces_fk FOREIGN KEY (replaces_id) REFERENCES sulimha_purchase_bills(id);
ALTER TABLE sulimha_purchase_bills DROP CONSTRAINT IF EXISTS sulimha_purchase_bills_replaces_chk;
ALTER TABLE sulimha_purchase_bills ADD CONSTRAINT sulimha_purchase_bills_replaces_chk CHECK (replaces_id IS NULL OR (kind = 'bill' AND replaces_id <> id));
-- a bill is replaced once (a second correction corrects the newer bill)
CREATE UNIQUE INDEX IF NOT EXISTS sulimha_purchase_bills_replaces_idx ON sulimha_purchase_bills(replaces_id) WHERE replaces_id IS NOT NULL;

COMMIT;

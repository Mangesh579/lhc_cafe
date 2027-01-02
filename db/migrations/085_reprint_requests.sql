-- 085_reprint_requests.sql (branch reprint-approval, owner's brief 2027-01-02): ask for a reprint, the admin approves it.
-- reprint_requests: one row per event. The request itself is the row with request_id NULL (document, who, reason, when); every
--   later step is its own row naming it: approved (valid until, prints allowed, note), rejected, cancelled, printed (which
--   print of the approval, and the copy number in the print log). Nothing is ever updated, so the table is insert-only for
--   the app role. The status (pending, approved, used, rejected, expired, cancelled) is worked out from the rows
--   (lib/reprints.ts). Row history (056) and the TRUNCATE guard (057) as on the other protected tables.
--   The indexes let a request be decided once and each print of an approval be used once, whatever the API does.
-- accounting_choices: two more keys, reprint_valid_hours (24) and reprint_prints_allowed (1), on Settings > Accountant's choices.
-- Page access: the new area "Bill reprints" with "Request a bill reprint" (every role), "Reprint without approval" and
--   "Approve bill reprints" (the admin). The built-in bundles follow the code; the admin's own bundles get View and the
--   request here, once: a second run adds nothing when any of them has the area already.
-- It is a request and not a tax record (docs/ird/non-tax-tables.json): each copy is still a row of bill_print_logs or
-- hotel_print_log, so the owner check stays 29|32. No existing row is changed.
--
-- Run (after a backup, BEFORE ./deploy.sh: the new API reads the table; the old API keeps working after it,
--   except Settings > Accountant's choices, which it cannot load until the new API runs: it does not know the new keys):
--   sudo -u postgres psql cafenexus -X -v ON_ERROR_STOP=1 < /mnt/e/lhc_cafe/db/migrations/085_reprint_requests.sql
--   sudo -u postgres psql cafenexus -X -v ON_ERROR_STOP=1 < /mnt/e/lhc_cafe/db/roles/app_role.sql   -- the file changed: 32 protected tables (it lists 086's table too; run it once, after 086)
-- Needs 056, 057, 062 and 080; stops with a clear error without them. Idempotent: a second run changes nothing.
-- Proof (read-only). Expected: 0; then the 2 triggers; then reprint_prints_allowed 1 and reprint_valid_hours 24; then t|t|f|f:
--   SELECT count(*) FROM reprint_requests;
--   SELECT tgname FROM pg_trigger WHERE tgrelid = 'reprint_requests'::regclass AND NOT tgisinternal ORDER BY 1;
--   SELECT key, value FROM accounting_choices WHERE key LIKE 'reprint%' ORDER BY key;
--   SELECT has_table_privilege('sulimhadesk_app', 'reprint_requests', 'SELECT'), has_table_privilege('sulimhadesk_app', 'reprint_requests', 'INSERT'),
--          has_table_privilege('sulimhadesk_app', 'reprint_requests', 'UPDATE'), has_table_privilege('sulimhadesk_app', 'reprint_requests', 'DELETE');
-- Undo (only with the previous API deployed again, and only while no one has asked for a reprint):
--   DROP TABLE IF EXISTS reprint_requests; the bundle rows may stay: the previous API ignores them. The
--   accounting_choices rows stay too; the previous API's Accountant's choices screen cannot load beside them (nothing else is affected).

SET lock_timeout = '5s';

BEGIN;

DO $$ BEGIN
  IF to_regproc('row_history_write') IS NULL OR to_regproc('no_truncate') IS NULL THEN
    RAISE EXCEPTION '085 needs migrations 056 and 057 first (row_history_write, no_truncate)';
  END IF;
  IF to_regclass('access_bundle_actions') IS NULL THEN
    RAISE EXCEPTION '085 needs migration 062 first (access_bundle_actions)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM accounting_choices WHERE key = 'vat_reminder_days') THEN
    RAISE EXCEPTION '085 needs migration 080 first (accounting_choices, vat_reminder_days)';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS reprint_requests (
  id              serial PRIMARY KEY,
  request_id      integer REFERENCES reprint_requests(id),
  event           text NOT NULL,
  doc_type        text,
  doc_id          integer,
  doc_no          text,
  reason_code     text,
  reason          text,
  note            text,
  valid_until     timestamptz,
  prints_allowed  integer,
  print_no        integer,
  copy_no         integer,
  made_by_id      integer NOT NULL,
  made_by         text NOT NULL,
  made_role       text NOT NULL,
  made_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS reprint_requests_doc_idx ON reprint_requests (doc_type, doc_id, made_by_id) WHERE request_id IS NULL;
CREATE INDEX IF NOT EXISTS reprint_requests_asker_idx ON reprint_requests (made_by_id, id) WHERE request_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS reprint_requests_one_decision_idx ON reprint_requests (request_id) WHERE event IN ('approved', 'rejected', 'cancelled');
CREATE UNIQUE INDEX IF NOT EXISTS reprint_requests_one_print_idx ON reprint_requests (request_id, print_no) WHERE event = 'printed';

-- the checks, also on a database built by drizzle push (which has the table without them)
DO $$ BEGIN
  ALTER TABLE reprint_requests DROP CONSTRAINT IF EXISTS reprint_requests_event_chk;
  ALTER TABLE reprint_requests ADD CONSTRAINT reprint_requests_event_chk CHECK (event IN ('requested', 'approved', 'rejected', 'cancelled', 'printed')
    AND (event = 'requested') = (request_id IS NULL));
  ALTER TABLE reprint_requests DROP CONSTRAINT IF EXISTS reprint_requests_asked_chk;
  ALTER TABLE reprint_requests ADD CONSTRAINT reprint_requests_asked_chk CHECK (event <> 'requested' OR (doc_id IS NOT NULL AND doc_no IS NOT NULL
    AND doc_type IS NOT NULL AND doc_type IN ('cafe_bill', 'invoice', 'credit_note', 'receipt', 'settlement', 'commission_payment', 'device_settlement')
    AND reason_code IS NOT NULL AND length(btrim(coalesce(reason, ''))) > 0));
  ALTER TABLE reprint_requests DROP CONSTRAINT IF EXISTS reprint_requests_approved_chk;
  ALTER TABLE reprint_requests ADD CONSTRAINT reprint_requests_approved_chk CHECK (event <> 'approved' OR (valid_until IS NOT NULL
    AND prints_allowed IS NOT NULL AND prints_allowed BETWEEN 1 AND 5));
  ALTER TABLE reprint_requests DROP CONSTRAINT IF EXISTS reprint_requests_printed_chk;
  ALTER TABLE reprint_requests ADD CONSTRAINT reprint_requests_printed_chk CHECK (event <> 'printed' OR (print_no IS NOT NULL AND print_no BETWEEN 1 AND 5 AND copy_no IS NOT NULL));
END $$;

DROP TRIGGER IF EXISTS reprint_requests_row_history ON reprint_requests;
CREATE TRIGGER reprint_requests_row_history AFTER UPDATE OR DELETE ON reprint_requests FOR EACH ROW EXECUTE FUNCTION row_history_write('id');
DROP TRIGGER IF EXISTS reprint_requests_no_truncate ON reprint_requests;
CREATE TRIGGER reprint_requests_no_truncate BEFORE TRUNCATE ON reprint_requests FOR EACH STATEMENT EXECUTE FUNCTION no_truncate();

-- the last key is 086's: named here too, so that running this file again after 086 is not refused
ALTER TABLE accounting_choices DROP CONSTRAINT IF EXISTS accounting_choices_key_check;
ALTER TABLE accounting_choices ADD CONSTRAINT accounting_choices_key_check CHECK (key IN ('vat_retention_years', 'income_tax_retention_years',
  'cv_cost_limit', 'vat_due_day', 'vat_due_months_after', 'vat_reminder_days', 'nonclaimable_vat', 'recorded_only_account',
  'reprint_valid_hours', 'reprint_prints_allowed', 'tax_invoice_method_correction'));
-- the admin's own bundles: View and the request, once (the new settings key marks the first run: a box the
-- admin unticks later stays unticked on a second run)
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM accounting_choices WHERE key = 'reprint_valid_hours') THEN
    INSERT INTO access_bundle_areas (bundle_id, area, level) SELECT id, 'reprints', 'view' FROM access_bundles WHERE builtin_key IS NULL ON CONFLICT DO NOTHING;
    INSERT INTO access_bundle_actions (bundle_id, area, action) SELECT id, 'reprints', 'reprint_request' FROM access_bundles WHERE builtin_key IS NULL ON CONFLICT DO NOTHING;
  END IF;
END $$;

INSERT INTO accounting_choices (key, value, from_day, set_by, note)
SELECT k, v, DATE '2000-01-01', 'migration 085', 'one reprint within 24 hours of the approval'
FROM (VALUES ('reprint_valid_hours', '24'), ('reprint_prints_allowed', '1')) AS s(k, v)
WHERE NOT EXISTS (SELECT 1 FROM accounting_choices a WHERE a.key = s.k);

COMMIT;

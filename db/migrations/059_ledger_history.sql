-- 059_ledger_history.sql
-- Build 5 / B5 Part C, 2026-12-17 (procedure 6 ख, 6 ट). History and a TRUNCATE guard on the three ledger tables Sulimha's
-- book shares with LHC's: accounts, opening_balance_lines, ledger_settings. Owner's decision (Build 5): history only.
--
-- What it does:
--   1. Attaches the row_history_write trigger of migration 056 (AFTER UPDATE OR DELETE, per row) to the three tables, so every
--      change keeps the old row (and the new one for an update), for both books. changed_by is current_setting('app.user', true):
--      the user where the route sets it with txAs (lib/actor.ts), NULL where it does not (the route's audit_log line names the
--      user). The key column: accounts -> code, the other two -> id.
--   2. Attaches the no_truncate guard of migration 057 (BEFORE TRUNCATE) to the same three.
--   Nothing is blocked: every UPDATE and DELETE the app makes on these tables (LHC's and Sulimha's) works exactly as before;
--   the trigger only writes a row_history line after it. A no-op update writes nothing.
--   To add a table later: one line in the array below, run this file again.
--
-- Needs 056 and 057 (row_history_write and no_truncate); it stops with a clear error if they are missing.
-- Idempotent (DROP TRIGGER IF EXISTS, then CREATE). Run on the server AFTER a backup, after 058, BEFORE deploy.sh
-- (root: feed it with <):
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < /mnt/e/lhc_cafe/db/migrations/059_ledger_history.sql
-- Undo (the history rows already written stay in row_history, which is insert-only):
--   DROP TRIGGER IF EXISTS accounts_row_history ON accounts; DROP TRIGGER IF EXISTS accounts_no_truncate ON accounts;
--   DROP TRIGGER IF EXISTS opening_balance_lines_row_history ON opening_balance_lines; DROP TRIGGER IF EXISTS opening_balance_lines_no_truncate ON opening_balance_lines;
--   DROP TRIGGER IF EXISTS ledger_settings_row_history ON ledger_settings; DROP TRIGGER IF EXISTS ledger_settings_no_truncate ON ledger_settings;
BEGIN;

DO $$
DECLARE t text; k text;
BEGIN
  IF to_regproc('row_history_write') IS NULL OR to_regproc('no_truncate') IS NULL THEN
    RAISE EXCEPTION '059 needs migrations 056 and 057 first (row_history_write, no_truncate)';
  END IF;
  FOREACH t IN ARRAY ARRAY['accounts','opening_balance_lines','ledger_settings'] LOOP
    IF to_regclass(t) IS NULL THEN RAISE NOTICE 'ledger history: % does not exist here, skipped', t; CONTINUE; END IF;
    k := CASE t WHEN 'accounts' THEN 'code' ELSE 'id' END;
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_row_history', t);
    EXECUTE format('CREATE TRIGGER %I AFTER UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION row_history_write(%L)', t || '_row_history', t, k);
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_no_truncate', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION no_truncate()', t || '_no_truncate', t);
  END LOOP;
END $$;

COMMIT;

-- Checks (read-only):
--   SELECT count(DISTINCT tgrelid) FROM pg_trigger WHERE tgfoid = 'row_history_write'::regproc AND tgrelid::regclass::text NOT IN ('access_bundle_actions', 'activity_log', 'roles', 'accounting_choices', 'help_tickets', 'help_ticket_events', 'accountant_questions', 'reprint_requests');   -- 30 (29 before 086, 19 + 3, + 069's paper invoices, + 070's four tables, + 076's purchase_bill_corrections, + 079's order_discounts; docs/ird/non-tax-tables.json left out)
--   SELECT count(*) FROM pg_trigger WHERE tgfoid = 'no_truncate'::regproc AND tgrelid::regclass::text NOT IN ('access_bundle_actions', 'activity_log', 'roles', 'accounting_choices', 'help_tickets', 'help_ticket_events', 'accountant_questions', 'reprint_requests');   -- 33 (32 before 086, 22 + 3, + 069's paper invoices, + 070's four tables, + 076's purchase_bill_corrections, + 079's order_discounts; docs/ird/non-tax-tables.json left out)
--   SELECT tgrelid::regclass, tgname FROM pg_trigger WHERE tgrelid IN ('accounts'::regclass, 'opening_balance_lines'::regclass, 'ledger_settings'::regclass) AND (tgname LIKE '%_row_history' OR tgname LIKE '%_no_truncate') ORDER BY 1, 2;   -- 6 rows

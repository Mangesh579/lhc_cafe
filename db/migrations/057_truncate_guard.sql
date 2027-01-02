-- 057_truncate_guard.sql
-- Build 4 / B4 Part B, 2026-12-16 (procedure 6 ख, claims audit F4). A TRUNCATE skips row triggers, so the insert-only and
-- void-only guards did not stop it. This adds one BEFORE TRUNCATE statement trigger, from one function, on every protected
-- hotel and Sulimha table, on the shared audit log, journal and number counters (the app never truncates any table; billing,
-- posting and numbering are not changed by this), and on row_history (migration 056).
-- What it does not stop: a superuser or the table's owner can still DISABLE or DROP the trigger (see
-- docs/ird/procedure-compliance.md, row 6 ख); the real fix is the app role of db/roles/app_role.sql.
-- To protect one more table: add one line to the array and run this file again.
-- Idempotent. Run on the server AFTER a backup, after 056, BEFORE deploy.sh (root: feed it with <):
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < /mnt/e/lhc_cafe/db/migrations/057_truncate_guard.sql
-- Undo:
--   DO $$ DECLARE r record; BEGIN FOR r IN SELECT tgrelid::regclass AS t, tgname FROM pg_trigger WHERE tgname LIKE '%\_no\_truncate' LOOP
--     EXECUTE format('DROP TRIGGER %I ON %s', r.tgname, r.t); END LOOP; END $$;
--   DROP FUNCTION no_truncate();
-- A restore of a dump is not affected: pg_restore loads rows with COPY into new tables, never with TRUNCATE.
BEGIN;

CREATE OR REPLACE FUNCTION no_truncate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is protected: TRUNCATE is refused (rows are never removed)', TG_TABLE_NAME;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    -- hotel documents and their logs
    'hotel_invoices','hotel_invoice_lines','hotel_credit_notes','hotel_credit_note_lines','hotel_folio_lines','hotel_print_log',
    'hotel_payments','hotel_reservations','hotel_reservation_events','hotel_room_nights','hotel_room_status_log',
    -- Sulimha's money
    'hotel_platform_settlements','hotel_platform_settlement_lines','hotel_commissions','hotel_device_settlements','hotel_cash_counts',
    'account_change_requests',
    -- shared: the audit log, the journal (both books), the number counters
    'audit_log','journal_entries','journal_lines','voucher_sequences',
    -- migration 056
    'row_history'] LOOP
    IF to_regclass(t) IS NULL THEN RAISE NOTICE 'no_truncate: % does not exist here, skipped', t; CONTINUE; END IF;
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_no_truncate', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION no_truncate()', t || '_no_truncate', t);
  END LOOP;
END $$;

COMMIT;

-- Checks (read-only):
--   SELECT count(*) FROM pg_trigger WHERE tgname LIKE '%\_no\_truncate' AND tgrelid::regclass::text NOT IN ('access_bundle_actions', 'activity_log', 'roles', 'accounting_choices', 'help_tickets', 'help_ticket_events', 'accountant_questions', 'reprint_requests');   -- 22 (the tables of docs/ird/non-tax-tables.json are left out)

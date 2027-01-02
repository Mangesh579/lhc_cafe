-- db/roles/app_role.sql
-- Build 4 / B4 Part C, 2026-12-16 (procedure 6 ख, claims audit F4). Written and tested on a local copy only; NOT applied
-- anywhere. The rollout (demo first) is docs/ird/db-role.md.
--
-- What it does: a login role sulimhadesk_app for the API, with no superuser, no createdb, no createrole, no replication, no
-- bypass of row security, and owning nothing. The tables stay owned by postgres, so this role cannot ALTER, DISABLE or DROP a
-- trigger, DROP or TRUNCATE a table, or SET session_replication_role. It gets only what the API uses:
--   * CONNECT on this database, USAGE on schema public;
--   * SELECT, INSERT, UPDATE, DELETE on the ordinary tables; never TRUNCATE, REFERENCES or TRIGGER;
--   * on the protected hotel and Sulimha tables only the rights they have in practice today (their triggers refuse the rest):
--       insert-only: SELECT and INSERT. Two exceptions, because PostgreSQL ties locks to the UPDATE right: hotel_invoices
--         keeps UPDATE (the API takes LOCK TABLE ... SHARE ROW EXCLUSIVE on it), and hotel_credit_notes and
--         hotel_platform_settlement_lines keep UPDATE of their id column (SELECT ... FOR UPDATE). Their insert-only trigger
--         still refuses every update, and this role cannot disable or drop that trigger;
--       void-only or decided once: SELECT, INSERT, UPDATE, no DELETE;
--       row_history: SELECT only (the history trigger writes it as its owner);
--   * USAGE and SELECT on the sequences; EXECUTE on the functions stays as PostgreSQL's default;
--   * default privileges, so a table a later migration adds (as postgres) is usable at once; after each migration the owner runs
--       sudo -u postgres psql cafenexus -XAtc "SELECT sulimhadesk_app_grants()"
--     which applies the protected-table rules above to the new tables too. The function is stored in the database as this
--     file was when it last ran: when this file changed in a build, re-run the whole file first (without -v app_password),
--     or the old lists stay (docs/ird/db-role.md, "After every later migration"). appRoleList.test.ts keeps the lists
--     in step with docs/ird/schema-overview.md.
-- The café's and LHC's tables get the ordinary rights: their own triggers stay as they are (F3 is a later build).
--
-- Run as postgres, on the database the API uses. Re-runnable. The password is never in this file:
--   read -rs -p "App role password: " APP_PW; echo
--   sudo -u postgres psql cafenexus -X -v ON_ERROR_STOP=1 -v app_password="$APP_PW" < /mnt/e/lhc_cafe/db/roles/app_role.sql
--   unset APP_PW
-- Without -v app_password it only (re)applies the grants and leaves the password as it is.
-- Undo: point DATABASE_URL back at postgres and restart the API; then, if wanted:
--   REASSIGN OWNED BY sulimhadesk_app TO postgres; DROP OWNED BY sulimhadesk_app; DROP ROLE sulimhadesk_app;   (once per database)
\set ON_ERROR_STOP on

-- ==== plain SQL (the test harness runs this part) ====
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sulimhadesk_app') THEN
    CREATE ROLE sulimhadesk_app LOGIN;
  END IF;
  ALTER ROLE sulimhadesk_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
END $$;

CREATE OR REPLACE FUNCTION sulimhadesk_app_grants() RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  t text; n int := 0;
  insert_only text[] := ARRAY['hotel_invoices','hotel_invoice_lines','hotel_credit_notes','hotel_credit_note_lines','hotel_folio_lines','hotel_print_log',
    'hotel_reservation_events','hotel_room_status_log','hotel_platform_settlement_lines','audit_log','activity_log',
    'sulimha_purchase_lines','sulimha_vat_checklist',  -- 070
    'accounting_choices',  -- 074: the accountant's choices are a dated history, never changed
    'purchase_bill_corrections',  -- 076: the history of purchase bill corrections and additions
    'help_ticket_events',  -- 077: the history of every question to the admin and its answers
    'order_discounts',  -- 079: every discount given on a bill (who, when, why); a reversal is a new row
    'reprint_requests',  -- 085: every step of a reprint request (asked, approved, rejected, cancelled, printed) is a new row
    'payment_method_changes'];  -- 086: every correction of a payment's method (who, when, why)
  locked text[] := ARRAY['hotel_credit_notes','hotel_platform_settlement_lines'];  -- SELECT ... FOR UPDATE in the API
  no_delete text[] := ARRAY['hotel_payments','hotel_platform_settlements','hotel_commissions','hotel_device_settlements','hotel_cash_counts',
    'account_change_requests','hotel_reservations','sulimha_paper_invoices',  -- 069: paper invoices are voided, never deleted
    'sulimha_purchase_bills',  -- 070: Sulimha's purchase bills are voided, never deleted
    'sulimha_vat_filings',  -- 080: a VAT filing is voided (or replaced when its record is corrected), never deleted
    'help_tickets',  -- 077: a question to the admin is closed, never deleted
    'accountant_questions'];  -- 081: a question for the accountant is retired, never deleted
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_roles r ON r.oid = c.relowner WHERE r.rolname = 'sulimhadesk_app') THEN
    RAISE EXCEPTION 'sulimhadesk_app owns a table or sequence here: it must own nothing (REASSIGN OWNED BY sulimhadesk_app TO postgres)';
  END IF;
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO sulimhadesk_app', current_database());
  GRANT USAGE ON SCHEMA public TO sulimhadesk_app;
  REVOKE CREATE ON SCHEMA public FROM sulimhadesk_app;
  REVOKE TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public FROM sulimhadesk_app;
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO sulimhadesk_app;
  GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO sulimhadesk_app;
  FOREACH t IN ARRAY insert_only LOOP
    IF to_regclass(t) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('REVOKE UPDATE, DELETE ON %I FROM sulimhadesk_app', t);
    IF t = ANY (locked) THEN EXECUTE format('GRANT UPDATE (id) ON %I TO sulimhadesk_app', t); END IF;
    IF t = 'hotel_invoices' THEN GRANT UPDATE ON hotel_invoices TO sulimhadesk_app; END IF;  -- LOCK TABLE ... SHARE ROW EXCLUSIVE (charge items + VAT)
    n := n + 1;
  END LOOP;
  FOREACH t IN ARRAY no_delete LOOP
    IF to_regclass(t) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('REVOKE DELETE ON %I FROM sulimhadesk_app', t);
    n := n + 1;
  END LOOP;
  IF to_regclass('row_history') IS NOT NULL THEN
    REVOKE INSERT, UPDATE, DELETE ON row_history FROM sulimhadesk_app;
    n := n + 1;
  END IF;
  -- a later migration's tables and sequences (created by postgres) are usable at once; this function, run again, protects them
  ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO sulimhadesk_app;
  ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO sulimhadesk_app;
  RETURN format('sulimhadesk_app: grants applied in %s, %s protected tables', current_database(), n);
END $$;
REVOKE ALL ON FUNCTION sulimhadesk_app_grants() FROM PUBLIC;

SELECT sulimhadesk_app_grants();
-- ==== psql only ====

\if :{?app_password}
ALTER ROLE sulimhadesk_app PASSWORD :'app_password';
\echo 'sulimhadesk_app: password set'
\endif

-- Checks (read-only):
--   SELECT rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls FROM pg_roles WHERE rolname = 'sulimhadesk_app';   -- f|f|f|f|f
--   SELECT count(*) FROM pg_tables WHERE tableowner = 'sulimhadesk_app';                                                            -- 0
--   SELECT has_table_privilege('sulimhadesk_app', 'audit_log', 'UPDATE'), has_table_privilege('sulimhadesk_app', 'hotel_invoices', 'TRUNCATE');  -- f|f

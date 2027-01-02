-- 056_row_history.sql
-- Build 4 / B4 Part A, 2026-12-16 (procedure 6 ख, 6 ग (2), 6 ट). Hotel and Sulimha tables only; no café or LHC table is touched.
--
-- What it does:
--   1. row_history: one insert-only table that keeps the old row (and the new row for an update) of every UPDATE or DELETE on
--      the hotel and Sulimha tables that change in place. changed_by is current_setting('app.user', true), which the API sets
--      at the start of each hotel transaction (lib/actor.ts); NULL when not set (the route's audit_log line names the user).
--      The trigger function is SECURITY DEFINER: the app writes history only through the trigger, never directly, and a
--      no-op update (nothing changed) writes nothing.
--   2. The tables (19): hotel_reservations, hotel_room_nights, hotel_rates, hotel_settings, hotel_charge_items, hotel_rooms,
--      hotel_room_types, hotel_seasons, hotel_channels, hotel_channel_room_map, hotel_room_blocks, fx_rates, hotel_payments,
--      hotel_platform_settlements, hotel_commissions, hotel_device_settlements, hotel_cash_counts, hotel_service_requests,
--      account_change_requests. To add one later: one line in the array below, run this file again.
--   3. hotel_rates and hotel_channel_room_map get active / deactivated_by / deactivated_at (default active = true, so every
--      existing row stays as it is): the DELETE routes now deactivate.
--   4. hotel_reservations: a booking with a folio line, an invoice or a payment can never be deleted (it is cancelled by status).
--
-- Not here (and why): the ledger tables Sulimha shares with LHC (accounts, opening_balance_lines, ledger_settings,
-- journal_entries, journal_lines) are shared by book, so a trigger on them would run on LHC's rows too: held for the owner's
-- decision. The iCal feed/event/conflict/export rows and the sheet-import rows are sync bookkeeping that changes every few
-- minutes; the bookings they change are in hotel_reservations' history.
--
-- Idempotent (IF NOT EXISTS, CREATE OR REPLACE, DROP TRIGGER IF EXISTS). Run on the server AFTER a backup, after 055, BEFORE
-- deploy.sh (root: feed it with <):
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < /mnt/e/lhc_cafe/db/migrations/056_row_history.sql
-- Undo (the history rows are lost; take a backup first):
--   DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY[<the 19 tables>] LOOP EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_row_history', t); END LOOP; END $$;
--   DROP TRIGGER IF EXISTS hotel_reservations_no_delete ON hotel_reservations; DROP FUNCTION IF EXISTS hotel_reservation_no_delete();
--   DROP TABLE row_history; DROP FUNCTION row_history_write(); DROP FUNCTION row_history_insert_only();
--   The active columns may stay (they default to true); the old API (before Build 4) ignores them.
BEGIN;

CREATE TABLE IF NOT EXISTS row_history (
  id          bigserial PRIMARY KEY,
  table_name  text NOT NULL,
  row_key     text NOT NULL,
  operation   text NOT NULL CHECK (operation IN ('UPDATE', 'DELETE')),
  old_row     jsonb NOT NULL,
  new_row     jsonb,
  changed_at  timestamp NOT NULL DEFAULT now(),
  changed_by  text
);
CREATE INDEX IF NOT EXISTS row_history_row_idx ON row_history (table_name, row_key, changed_at);
CREATE INDEX IF NOT EXISTS row_history_at_idx ON row_history (changed_at);

CREATE OR REPLACE FUNCTION row_history_insert_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'row_history is insert-only: rows are never changed or deleted';
END $$;
DROP TRIGGER IF EXISTS row_history_no_change ON row_history;
CREATE TRIGGER row_history_no_change BEFORE UPDATE OR DELETE ON row_history FOR EACH ROW EXECUTE FUNCTION row_history_insert_only();

-- AFTER UPDATE OR DELETE, per row. TG_ARGV[0] is the key column (default id).
CREATE OR REPLACE FUNCTION row_history_write() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE o jsonb := to_jsonb(OLD); n jsonb; k text := COALESCE(TG_ARGV[0], 'id');
BEGIN
  IF TG_OP = 'UPDATE' THEN
    n := to_jsonb(NEW);
    IF n = o THEN RETURN NULL; END IF;
  END IF;
  INSERT INTO row_history (table_name, row_key, operation, old_row, new_row, changed_by)
  VALUES (TG_TABLE_NAME, COALESCE(o ->> k, '?'), TG_OP, o, n, NULLIF(current_setting('app.user', true), ''));
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION row_history_write() FROM PUBLIC;

DO $$
DECLARE t text; k text;
BEGIN
  FOREACH t IN ARRAY ARRAY['hotel_reservations','hotel_room_nights','hotel_rates','hotel_settings','hotel_charge_items','hotel_rooms',
    'hotel_room_types','hotel_seasons','hotel_channels','hotel_channel_room_map','hotel_room_blocks','fx_rates','hotel_payments',
    'hotel_platform_settlements','hotel_commissions','hotel_device_settlements','hotel_cash_counts','hotel_service_requests',
    'account_change_requests'] LOOP
    IF to_regclass(t) IS NULL THEN RAISE NOTICE 'row_history: % does not exist here, skipped', t; CONTINUE; END IF;
    k := CASE t WHEN 'hotel_rooms' THEN 'table_id' ELSE 'id' END;
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_row_history', t);
    EXECUTE format('CREATE TRIGGER %I AFTER UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION row_history_write(%L)', t || '_row_history', t, k);
  END LOOP;
END $$;

-- ── deactivate instead of delete ──
ALTER TABLE hotel_rates ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true;
ALTER TABLE hotel_rates ADD COLUMN IF NOT EXISTS deactivated_by text;
ALTER TABLE hotel_rates ADD COLUMN IF NOT EXISTS deactivated_at timestamp;
ALTER TABLE hotel_channel_room_map ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true;
ALTER TABLE hotel_channel_room_map ADD COLUMN IF NOT EXISTS deactivated_by text;
ALTER TABLE hotel_channel_room_map ADD COLUMN IF NOT EXISTS deactivated_at timestamp;

-- ── a booking with money or documents is never deleted ──
CREATE OR REPLACE FUNCTION hotel_reservation_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM hotel_folio_lines WHERE reservation_id = OLD.id)
     OR EXISTS (SELECT 1 FROM hotel_invoices WHERE reservation_id = OLD.id)
     OR EXISTS (SELECT 1 FROM hotel_payments WHERE reservation_id = OLD.id) THEN
    RAISE EXCEPTION 'booking % has folio lines, an invoice or a payment: it is never deleted (cancel it instead)', OLD.id;
  END IF;
  RETURN OLD;
END $$;
DROP TRIGGER IF EXISTS hotel_reservations_no_delete ON hotel_reservations;
CREATE TRIGGER hotel_reservations_no_delete BEFORE DELETE ON hotel_reservations FOR EACH ROW EXECUTE FUNCTION hotel_reservation_no_delete();

COMMIT;

-- Checks (read-only):
--   SELECT count(*) FROM pg_trigger WHERE tgname LIKE '%\_row\_history' AND NOT tgisinternal AND tgrelid::regclass::text NOT IN ('access_bundle_actions', 'activity_log', 'roles', 'accounting_choices', 'help_tickets', 'help_ticket_events', 'accountant_questions', 'reprint_requests');   -- 19 (the tables of docs/ird/non-tax-tables.json are left out)
--   SELECT count(*) FROM row_history;                                                                          -- 0 right after; grows with each change
--   SELECT count(*) FILTER (WHERE active) , count(*) FROM hotel_rates;                                          -- all active

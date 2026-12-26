-- 077_help_tickets.sql (help-tickets, owner's brief 2026-12-25; branch help-tickets): "Ask admin", stage 1, no AI.
-- A person asks the admin from any page (what they are trying to do); the ticket keeps who asked, their role, the page they
-- were on, the text, the time and a status (open, answered, closed). The admin (Help requests on the page-access grid, no
-- built-in role) answers and closes. A ticket never changes access: the answer is words only.
-- help_tickets: the current state (status, the latest answer); never deleted (the app role cannot DELETE; a ticket is closed).
-- help_ticket_events: every change (asked, answered, answer changed, closed), insert-only for the app role; it keeps the
-- old answer and status when an answer is changed, so the history of edits is complete.
-- Both have row history (056's row_history_write) and the TRUNCATE guard (057's no_truncate). They are not tax records
-- (docs/ird/non-tax-tables.json), so the IRD pack's counts stay 28 tables with history and 31 TRUNCATE guards.
-- No customer or guest data belongs in a ticket: the popup says so and the API refuses text that looks like a phone number.
--
-- Run (after a backup, BEFORE ./deploy.sh; the new API reads the tables):
--   sudo -u postgres psql cafenexus -X -v ON_ERROR_STOP=1 < /mnt/e/lhc_cafe/db/migrations/077_help_tickets.sql
--   sudo -u postgres psql cafenexus -X -v ON_ERROR_STOP=1 < /mnt/e/lhc_cafe/db/roles/app_role.sql   -- the file changed: 28 tables
-- Needs 056/057 (row_history_write, no_truncate); stops with a clear error without them. Idempotent: a second run changes nothing.
-- Proof (read-only). Expected: 0; 0; then the 4 triggers; then f|f|t and t|f|t (when the app role exists):
--   SELECT count(*) FROM help_tickets;
--   SELECT count(*) FROM help_ticket_events;
--   SELECT tgname FROM pg_trigger WHERE tgrelid IN ('help_tickets'::regclass, 'help_ticket_events'::regclass) AND NOT tgisinternal ORDER BY 1;
--   SELECT has_table_privilege('sulimhadesk_app', 'help_ticket_events', 'UPDATE'), has_table_privilege('sulimhadesk_app', 'help_ticket_events', 'DELETE'),
--          has_table_privilege('sulimhadesk_app', 'help_ticket_events', 'INSERT');
--   SELECT has_table_privilege('sulimhadesk_app', 'help_tickets', 'UPDATE'), has_table_privilege('sulimhadesk_app', 'help_tickets', 'DELETE'),
--          has_table_privilege('sulimhadesk_app', 'help_tickets', 'INSERT');
-- Undo (only while no one has asked a question):
--   DROP TABLE IF EXISTS help_ticket_events; DROP TABLE IF EXISTS help_tickets;

SET lock_timeout = '5s';

BEGIN;

DO $$ BEGIN
  IF to_regproc('row_history_write') IS NULL OR to_regproc('no_truncate') IS NULL THEN
    RAISE EXCEPTION '077 needs migrations 056 and 057 first (row_history_write, no_truncate)';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS help_tickets (
  id serial PRIMARY KEY,
  asked_by_id integer NOT NULL,
  asked_by text NOT NULL,
  asked_role text NOT NULL,
  page text NOT NULL,
  page_title text,
  text text NOT NULL,
  status text NOT NULL DEFAULT 'open',
  answer text,
  answered_by text,
  answered_at timestamptz,
  closed_by text,
  closed_at timestamptz,
  asker_seen_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS help_tickets_status_idx ON help_tickets (status, id);
CREATE INDEX IF NOT EXISTS help_tickets_asker_idx ON help_tickets (asked_by_id, id);

CREATE TABLE IF NOT EXISTS help_ticket_events (
  id serial PRIMARY KEY,
  ticket_id integer NOT NULL REFERENCES help_tickets(id),
  kind text NOT NULL,
  text text,
  status_before text,
  status_after text NOT NULL,
  answer_before text,
  made_by text NOT NULL,
  made_role text NOT NULL,
  made_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS help_ticket_events_ticket_idx ON help_ticket_events (ticket_id, id);

-- the checks, also on a database built by drizzle push (which has the tables without them)
DO $$ BEGIN
  ALTER TABLE help_tickets DROP CONSTRAINT IF EXISTS help_tickets_status_chk;
  ALTER TABLE help_tickets ADD CONSTRAINT help_tickets_status_chk CHECK (status IN ('open', 'answered', 'closed'));
  ALTER TABLE help_tickets DROP CONSTRAINT IF EXISTS help_tickets_text_chk;
  ALTER TABLE help_tickets ADD CONSTRAINT help_tickets_text_chk CHECK (length(btrim(text)) BETWEEN 1 AND 1000 AND length(page) <= 200);
  ALTER TABLE help_ticket_events DROP CONSTRAINT IF EXISTS help_ticket_events_kind_chk;
  ALTER TABLE help_ticket_events ADD CONSTRAINT help_ticket_events_kind_chk CHECK (kind IN ('asked', 'answered', 'answer_changed', 'closed'));
END $$;

DROP TRIGGER IF EXISTS help_tickets_row_history ON help_tickets;
CREATE TRIGGER help_tickets_row_history AFTER UPDATE OR DELETE ON help_tickets FOR EACH ROW EXECUTE FUNCTION row_history_write('id');
DROP TRIGGER IF EXISTS help_tickets_no_truncate ON help_tickets;
CREATE TRIGGER help_tickets_no_truncate BEFORE TRUNCATE ON help_tickets FOR EACH STATEMENT EXECUTE FUNCTION no_truncate();
DROP TRIGGER IF EXISTS help_ticket_events_row_history ON help_ticket_events;
CREATE TRIGGER help_ticket_events_row_history AFTER UPDATE OR DELETE ON help_ticket_events FOR EACH ROW EXECUTE FUNCTION row_history_write('id');
DROP TRIGGER IF EXISTS help_ticket_events_no_truncate ON help_ticket_events;
CREATE TRIGGER help_ticket_events_no_truncate BEFORE TRUNCATE ON help_ticket_events FOR EACH STATEMENT EXECUTE FUNCTION no_truncate();

COMMIT;

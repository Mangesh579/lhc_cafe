-- 063_activity_log.sql (Build 12, owner's brief 2026-12-20): the activity log, who did what, by person and by page.
-- One line for every action that changes something (written by the route after it succeeded), a refused attempt
-- (outcome 'refused', repeats of the same person, page and action within a minute as one line with a count), every export
-- and print, and "Opened <page>" once a day for pages with costs or payroll. Plain views write nothing. Sign-ins and
-- changes to users, roles and bundles stay in audit_log (migration 033); the Activity screen reads both tables.
-- audit_log is not changed. The activity log is not a tax record (it records how the app was used, not a bill, a book
-- entry or a document IRD asks for), so it is not one of the pack's counted tables (docs/ird/procedure-compliance.md).
--
-- Run (after a backup, BEFORE ./deploy.sh):
--   sudo -u postgres psql cafenexus -X -v ON_ERROR_STOP=1 < db/migrations/063_activity_log.sql
--   sudo -u postgres psql cafenexus -XAtc "SELECT sulimhadesk_app_grants();"     -- when the app role is in use (docs/ird/db-role.md)
-- Idempotent: running it again changes nothing.
-- Checks (read-only):
--   SELECT count(*) FROM activity_log;                                                                  -- 0 before deploy.sh
--   SELECT tgname FROM pg_trigger WHERE tgrelid = 'activity_log'::regclass AND NOT tgisinternal ORDER BY 1;  -- activity_log_no_change, activity_log_no_truncate
--   SELECT has_table_privilege('sulimhadesk_app', 'activity_log', 'UPDATE');                            -- f (app role only)
-- Undo (only before the app writes to it; the lines are then lost):
--   BEGIN; DROP TABLE activity_log; COMMIT;
BEGIN;

CREATE TABLE IF NOT EXISTS activity_log (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  user_id integer,                -- no foreign key: a deleted user's lines keep their name
  username text,
  role text,                      -- the role at that time
  page text,                      -- the area key (lib/access.ts), null when the route has none
  action text NOT NULL,           -- the action key
  outcome text NOT NULL DEFAULT 'done',
  what text NOT NULL,
  ref_type text,
  ref_id text,
  count integer NOT NULL DEFAULT 1,
  ip text
);
-- the checks by name, so a table made earlier (a test database built from the Drizzle schema) gets them too
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'activity_log_outcome_check') THEN
    ALTER TABLE activity_log ADD CONSTRAINT activity_log_outcome_check CHECK (outcome IN ('done', 'refused')); END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'activity_log_what_check') THEN
    ALTER TABLE activity_log ADD CONSTRAINT activity_log_what_check CHECK (length(what) > 0); END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'activity_log_count_check') THEN
    ALTER TABLE activity_log ADD CONSTRAINT activity_log_count_check CHECK (count >= 1); END IF;
END $$;
CREATE INDEX IF NOT EXISTS activity_log_at ON activity_log (at);
CREATE INDEX IF NOT EXISTS activity_log_user_at ON activity_log (user_id, at);
CREATE INDEX IF NOT EXISTS activity_log_page_at ON activity_log (page, at);

-- insert-only (audit_log's trigger, migration 033) and the TRUNCATE guard (migration 057)
DO $$
BEGIN
  IF to_regproc('ird_insert_only') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS activity_log_no_change ON activity_log;
    CREATE TRIGGER activity_log_no_change BEFORE UPDATE OR DELETE ON activity_log FOR EACH ROW EXECUTE FUNCTION ird_insert_only();
  ELSE RAISE NOTICE 'ird_insert_only() is missing (migration 033 not run): activity_log is not insert-only yet'; END IF;
  IF to_regproc('no_truncate') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS activity_log_no_truncate ON activity_log;
    CREATE TRIGGER activity_log_no_truncate BEFORE TRUNCATE ON activity_log FOR EACH STATEMENT EXECUTE FUNCTION no_truncate();
  ELSE RAISE NOTICE 'no_truncate() is missing (migration 057 not run): no TRUNCATE guard on activity_log'; END IF;
  IF to_regproc('sulimhadesk_app_grants') IS NOT NULL THEN
    RAISE NOTICE 'The app role is set up here: run SELECT sulimhadesk_app_grants(); now, so it gets INSERT and SELECT only on activity_log';
  END IF;
END $$;

COMMIT;

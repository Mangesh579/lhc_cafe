-- 035_page_access.sql
-- Page access (owner, 2026-12-02): the admin sets, per role, which areas (pages and features) each role may view and edit,
-- in Users > Page access. This table holds only the admin's changes to the defaults; with no rows, every role has exactly
-- the access it had before (proven by the access matrix test). The admin is never in it: the admin always has everything.
-- Every change is also written to audit_log. Only adds. Idempotent: safe to run twice.
-- Run on the server AFTER a backup, BEFORE deploy.sh and before pushing to main (root: feed the file with <):
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < /tmp/035.sql

BEGIN;

CREATE TABLE IF NOT EXISTS role_area_access (
  role        text NOT NULL,
  area        text NOT NULL,
  can_view    boolean NOT NULL,
  can_edit    boolean NOT NULL,
  updated_by  text NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (role, area)
);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'role_area_access_not_admin') THEN
    ALTER TABLE role_area_access ADD CONSTRAINT role_area_access_not_admin CHECK (role <> 'admin');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'role_area_access_edit_needs_view') THEN
    ALTER TABLE role_area_access ADD CONSTRAINT role_area_access_edit_needs_view CHECK (can_view OR NOT can_edit);
  END IF;
END $$;

COMMIT;

-- Checks (read-only):
--   SELECT count(*) FROM role_area_access;   -- 0 (everyone keeps today's access until the admin changes it)

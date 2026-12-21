-- 066_custom_roles.sql (Build 14, the owner's Build 13 brief Part B: roles with your own names; numbered 066 because 064 and 065
-- shipped first)
-- The admin makes roles with the café's own names ("Night cashier"), gives them bundles like any role, switches them off or
-- deletes them. A login with such a role stores users.role = 'custom:<id>'. The built-in roles stay in the code and keep
-- exactly their access. A custom role holds only what its bundles give: never the admin's locked work, never the users,
-- roles and bundles, never the IRD login, and it is never kept to the hotel screens like reception and housekeeping.
-- Names: 2 to 40 characters, unique whatever the capitals and spaces (the app also refuses a built-in role's name).
-- Changes are written to audit_log ("page access changed") and kept in row_history.
--
-- Run (after a backup, BEFORE ./deploy.sh: the new API reads this table on every request):
--   sudo -u postgres psql cafenexus -X -v ON_ERROR_STOP=1 < /tmp/066.sql
--   sudo -u postgres psql cafenexus -XAtc "SELECT sulimhadesk_app_grants();"     -- when the app role is in use (docs/ird/db-role.md)
-- Idempotent: a second run changes nothing.
-- Checks (read-only):
--   SELECT count(*) FROM roles;                                                                     -- 0 (none made yet)
--   SELECT indexname FROM pg_indexes WHERE tablename = 'roles' ORDER BY 1;                         -- roles_name_key, roles_pkey
--   SELECT count(*) FROM pg_trigger WHERE tgname IN ('roles_row_history', 'roles_no_truncate');   -- 2
--   SELECT count(*) FROM users WHERE role LIKE 'custom:%';                                         -- 0
-- Undo (only with the previous API deployed again and no login on a custom role):
--   BEGIN; DELETE FROM role_bundles WHERE role LIKE 'custom:%'; DROP TABLE roles; COMMIT;

BEGIN;

CREATE TABLE IF NOT EXISTS roles (
  id serial PRIMARY KEY,
  name text NOT NULL,
  description text,
  active boolean NOT NULL DEFAULT true,
  based_on text,                       -- the built-in role it was copied from (its bundles at that moment), or empty
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by text,
  updated_at timestamptz,
  CONSTRAINT roles_name_len CHECK (char_length(btrim(name)) BETWEEN 2 AND 40),
  CONSTRAINT roles_description_len CHECK (description IS NULL OR char_length(description) <= 300)
);
CREATE UNIQUE INDEX IF NOT EXISTS roles_name_key ON roles (lower(regexp_replace(btrim(name), '\s+', ' ', 'g')));

DO $$
BEGIN
  IF to_regproc('row_history_write') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS roles_row_history ON roles;
    CREATE TRIGGER roles_row_history AFTER UPDATE OR DELETE ON roles FOR EACH ROW EXECUTE FUNCTION row_history_write('id');
  ELSE RAISE NOTICE 'row_history_write() is missing (migration 056 not run): no row history on roles'; END IF;
  IF to_regproc('no_truncate') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS roles_no_truncate ON roles;
    CREATE TRIGGER roles_no_truncate BEFORE TRUNCATE ON roles FOR EACH STATEMENT EXECUTE FUNCTION no_truncate();
  ELSE RAISE NOTICE 'no_truncate() is missing: no TRUNCATE guard on roles'; END IF;
END $$;

COMMIT;

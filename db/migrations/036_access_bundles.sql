-- 036_access_bundles.sql
-- Page access bundles (owner, 2026-12-02; research: docs/research/access-bundles.md): the admin builds named bundles of
-- area permissions and gives roles one or more of them, like AWS managed policies. A role gets the highest level any of its
-- bundles gives; there is no "deny" (the fixed rules stay in code). Today's access becomes one built-in bundle per role
-- ("Supervisor (standard)", ...): read-only, its areas come from the code. Each role is given its built-in bundle here,
-- so nobody's access changes. A role the admin had already adjusted in Users > Page access (rows in role_area_access) is
-- given a "<Role> (custom)" bundle with exactly its current access by the API on start-up.
-- Only adds. Idempotent: safe to run twice.
-- Run on the server AFTER a backup, BEFORE deploy.sh and before pushing to main (root: feed the file with <):
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < /tmp/036.sql

BEGIN;

CREATE TABLE IF NOT EXISTS access_bundles (
  id             serial PRIMARY KEY,
  builtin_key    text,
  name           text NOT NULL,
  description    text,
  based_on       text,
  based_on_hash  text,
  version        integer NOT NULL DEFAULT 1,
  created_by     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_by     text,
  updated_at     timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS access_bundles_name_idx ON access_bundles(name);
CREATE UNIQUE INDEX IF NOT EXISTS access_bundles_builtin_idx ON access_bundles(builtin_key);

CREATE TABLE IF NOT EXISTS access_bundle_areas (
  bundle_id  integer NOT NULL REFERENCES access_bundles(id) ON DELETE CASCADE,
  area       text NOT NULL,
  level      text NOT NULL,
  PRIMARY KEY (bundle_id, area)
);
CREATE TABLE IF NOT EXISTS access_bundle_versions (
  id           serial PRIMARY KEY,
  bundle_id    integer NOT NULL REFERENCES access_bundles(id) ON DELETE CASCADE,
  version      integer NOT NULL,
  name         text NOT NULL,
  description  text,
  areas        jsonb NOT NULL,
  saved_by     text NOT NULL,
  saved_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS access_bundle_versions_one_idx ON access_bundle_versions(bundle_id, version);
CREATE TABLE IF NOT EXISTS role_bundles (
  role         text NOT NULL,
  bundle_id    integer NOT NULL REFERENCES access_bundles(id),
  assigned_by  text NOT NULL,
  assigned_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (role, bundle_id)
);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'access_bundle_areas_level_check') THEN
    ALTER TABLE access_bundle_areas ADD CONSTRAINT access_bundle_areas_level_check CHECK (level IN ('view','edit'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'role_bundles_not_admin') THEN
    ALTER TABLE role_bundles ADD CONSTRAINT role_bundles_not_admin CHECK (role <> 'admin');
  END IF;
END $$;

-- one read-only built-in bundle per role (its areas come from the code), given to that role
INSERT INTO access_bundles (builtin_key, name, description, created_by)
SELECT 'std:' || r.role, r.label || ' (standard)', 'The access ' || lower(r.label) || ' had before bundles. Built in: it follows the app; make a copy to change it.', 'migration 036'
FROM (VALUES ('accountant','Accountant'), ('supervisor','Supervisor'), ('staff','Staff'), ('head_chef','Head chef'),
             ('head_barista','Head barista'), ('reception','Reception'), ('housekeeping','Housekeeping')) AS r(role, label)
ON CONFLICT (builtin_key) DO NOTHING;
INSERT INTO role_bundles (role, bundle_id, assigned_by)
SELECT substr(b.builtin_key, 5), b.id, 'migration 036' FROM access_bundles b
WHERE b.builtin_key LIKE 'std:%'
  AND NOT EXISTS (SELECT 1 FROM role_area_access x WHERE x.role = substr(b.builtin_key, 5))
  AND NOT EXISTS (SELECT 1 FROM role_bundles rb WHERE rb.role = substr(b.builtin_key, 5))
ON CONFLICT DO NOTHING;

COMMIT;

-- Checks (read-only):
--   SELECT name FROM access_bundles ORDER BY id;                              -- the 7 "(standard)" bundles
--   SELECT role, bundle_id FROM role_bundles ORDER BY role;                   -- 7 rows (fewer if a role was already adjusted)

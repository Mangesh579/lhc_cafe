-- 062_access_actions.sql
-- Build 11, 2026-12-20 (owner: "for every page I should be able to select which type of access: read, write, delete and
-- many more actions, to be bundled in a bundle and given to a role"). Users > Page access gets actions per page:
--   access_bundle_areas (view / edit) is NOT changed: Edit keeps meaning the everyday work (add and change);
--   access_bundle_actions (new) holds the other actions a bundle gives (delete, approve, print, ...);
--   access_bundle_versions.actions (new, nullable) keeps them in each saved version; an older version has none (null).
-- Before Build 11, Edit on some pages also allowed deleting or printing there. Those are separate actions now, so that a
-- bundle can give Edit without Delete. To keep every bundle's meaning, each custom bundle that has Edit on such a page gets
-- that action here (the same list as `same` in artifacts/api-server/src/lib/access.ts; a test compares them). Built-in
-- bundles (std:<role>) have no rows: they follow the code defaults, which give the same actions to the same roles.
-- Every bundle that gets an action is listed by a NOTICE, so the owner can untick what that bundle should no longer do.
-- The new table gets the row history (migration 056) and the TRUNCATE guard (057), like the other protected tables.
--
-- Idempotent (IF NOT EXISTS, ON CONFLICT DO NOTHING; a second run adds nothing). Run on the server AFTER a backup and
-- BEFORE deploy.sh (the new API reads the new table; the old API ignores it). Root: feed it with <:
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < /mnt/e/lhc_cafe/db/migrations/062_access_actions.sql
-- With the app role (db/roles/app_role.sql) in use, give it the new table afterwards:
--   sudo -u postgres psql cafenexus -XAtc "SELECT sulimhadesk_app_grants();"
-- Checks (read only):
--   SELECT count(*) FROM access_bundle_actions;                                  -- the rows this migration added (0 with no custom bundle)
--   SELECT count(*) FROM pg_trigger WHERE tgname IN ('access_bundle_actions_row_history', 'access_bundle_actions_no_truncate');  -- 2
-- Undo (only with the previous API deployed again; it ignores both, so this is tidying only):
--   BEGIN; DROP TABLE access_bundle_actions; ALTER TABLE access_bundle_versions DROP COLUMN actions; COMMIT;
BEGIN;

CREATE TABLE IF NOT EXISTS access_bundle_actions (
  bundle_id integer NOT NULL REFERENCES access_bundles(id) ON DELETE CASCADE,
  area      text NOT NULL,
  action    text NOT NULL,
  PRIMARY KEY (bundle_id, area, action)
);
ALTER TABLE access_bundle_versions ADD COLUMN IF NOT EXISTS actions jsonb;

-- what Edit included before Build 11 (area, action)
CREATE TEMP TABLE same062 (area text, action text) ON COMMIT DROP;
INSERT INTO same062 VALUES
  ('hotel_money', 'print'), ('hotel_platform', 'print'), ('hotel_books', 'delete'), ('hotel_setup', 'delete'), ('menu', 'delete'),
  ('tables', 'delete'), ('suppliers', 'delete'), ('customer_records', 'delete'), ('staff', 'delete'), ('expenses', 'delete'),
  ('accounts', 'delete');

DO $$
DECLARE x record;
BEGIN
  FOR x IN
    SELECT b.name, string_agg(s.area || ' ' || s.action, ', ' ORDER BY s.area) AS what
    FROM access_bundle_areas a JOIN access_bundles b ON b.id = a.bundle_id AND b.builtin_key IS NULL JOIN same062 s ON s.area = a.area
    WHERE a.level = 'edit' AND NOT EXISTS (SELECT 1 FROM access_bundle_actions t WHERE t.bundle_id = a.bundle_id AND t.area = s.area AND t.action = s.action)
    GROUP BY b.name ORDER BY b.name
  LOOP
    RAISE NOTICE 'Bundle "%" keeps what its Edit allowed before: % (untick in Users > Page access if it should not)', x.name, x.what;
  END LOOP;
END $$;

INSERT INTO access_bundle_actions (bundle_id, area, action)
SELECT a.bundle_id, s.area, s.action
FROM access_bundle_areas a JOIN access_bundles b ON b.id = a.bundle_id AND b.builtin_key IS NULL JOIN same062 s ON s.area = a.area
WHERE a.level = 'edit'
ON CONFLICT DO NOTHING;

-- row history and the TRUNCATE guard (056, 057), when they exist here
DO $$
BEGIN
  IF to_regproc('row_history_write') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS access_bundle_actions_row_history ON access_bundle_actions;
    CREATE TRIGGER access_bundle_actions_row_history AFTER UPDATE OR DELETE ON access_bundle_actions FOR EACH ROW EXECUTE FUNCTION row_history_write('bundle_id');
  ELSE RAISE NOTICE 'row_history_write() is missing (migration 056 not run): no row history on access_bundle_actions'; END IF;
  IF to_regproc('no_truncate') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS access_bundle_actions_no_truncate ON access_bundle_actions;
    CREATE TRIGGER access_bundle_actions_no_truncate BEFORE TRUNCATE ON access_bundle_actions FOR EACH STATEMENT EXECUTE FUNCTION no_truncate();
  ELSE RAISE NOTICE 'no_truncate() is missing (migration 057 not run): no TRUNCATE guard on access_bundle_actions'; END IF;
END $$;

COMMIT;

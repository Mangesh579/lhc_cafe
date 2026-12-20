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
-- Some checks were a list of role names in the code, outside the grid (for example "the admin, a supervisor or the head
-- barista remove items from a bill"). They are page actions now, held by those roles by default (`acts` in access.ts; a
-- test compares the list below). A role on its built-in bundle keeps them from the code. A role the admin moved to custom
-- bundles gets them in a bundle of its own, "<Role>: kept from before Build 11" (View on the page, which the role has
-- already, plus the action), so no bundle shared with another role gains anything. Only where the role sees that page;
-- each such bundle is listed by a NOTICE.
-- The new table gets the row history (migration 056) and the TRUNCATE guard (057), like the other protected tables.
--
-- Idempotent (IF NOT EXISTS, ON CONFLICT DO NOTHING; a second run adds nothing). Run on the server AFTER a backup and
-- BEFORE deploy.sh (the new API reads the new table; the old API ignores it). Root: feed it with <:
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < /mnt/e/lhc_cafe/db/migrations/062_access_actions.sql
-- With the app role (db/roles/app_role.sql) in use, give it the new table afterwards:
--   sudo -u postgres psql cafenexus -XAtc "SELECT sulimhadesk_app_grants();"
-- Checks (read only):
--   SELECT count(*) FROM access_bundle_actions;                                  -- the rows this migration added (0 with no custom bundle)
--   SELECT name FROM access_bundles WHERE name LIKE '%kept from before Build 11';  -- one per role on custom bundles that sees such a page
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
  ('accounts', 'delete'), ('accounts', 'gl_reverse');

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

-- what a list of role names allowed before Build 11 (role, area, action): the code's acts with their default roles
CREATE TEMP TABLE kept062 (role text, area text, action text) ON COMMIT DROP;
INSERT INTO kept062 VALUES
  ('supervisor', 'pos', 'pos_remove_item'), ('head_barista', 'pos', 'pos_remove_item'),
  ('accountant', 'stock_kitchen', 'purchase_approve'), ('accountant', 'stock_drinks', 'purchase_approve'),
  ('supervisor', 'stock_kitchen', 'purchase_approve'), ('supervisor', 'stock_drinks', 'purchase_approve'),
  ('accountant', 'stock_kitchen', 'see_costs'), ('accountant', 'stock_drinks', 'see_costs'), ('accountant', 'order_log', 'see_costs'),
  ('accountant', 'hotel_rooms', 'see_costs'), ('accountant', 'expenses', 'see_costs'), ('accountant', 'expenses', 'costing_setup'),
  ('supervisor', 'hotel_desk', 'override'), ('accountant', 'hotel_money', 'hotel_discount'), ('supervisor', 'hotel_money', 'hotel_discount'),
  ('reception', 'hotel_money', 'counter_sale'), ('accountant', 'hotel_platform', 'commission_manual'),
  ('accountant', 'receivables', 'receipt_tds'),
  ('accountant', 'owner', 'owner_money'), ('accountant', 'owner', 'owner_school'), ('head_barista', 'owner', 'owner_school'),
  ('accountant', 'school_reports', 'export'), ('head_barista', 'school_reports', 'export');

-- pages Build 11 made from a list of role names (role, area, level): no "role sees the page" condition, the page is new
CREATE TEMP TABLE newarea062 (role text, area text, level text) ON COMMIT DROP;
INSERT INTO newarea062 VALUES
  ('accountant', 'payroll', 'edit'),
  ('accountant', 'customer_phones', 'view'), ('supervisor', 'customer_phones', 'view'), ('head_barista', 'customer_phones', 'view');

DO $$
DECLARE x record; bid integer; nm text; lv jsonb;
BEGIN
  FOR x IN
    WITH custom AS ( -- roles on custom bundles only (with their standard bundle they follow the code)
      SELECT DISTINCT rb.role FROM role_bundles rb
      WHERE NOT EXISTS (SELECT 1 FROM role_bundles r2 JOIN access_bundles b ON b.id = r2.bundle_id WHERE r2.role = rb.role AND b.builtin_key = 'std:' || rb.role)),
    acts AS (
      SELECT k.role, k.area, jsonb_agg(k.action ORDER BY k.action) AS a FROM kept062 k JOIN custom c ON c.role = k.role
      WHERE EXISTS (SELECT 1 FROM role_bundles rb JOIN access_bundle_areas a ON a.bundle_id = rb.bundle_id WHERE rb.role = k.role AND a.area = k.area)
      GROUP BY k.role, k.area),
    lv AS (
      SELECT role, area, 'view' AS level FROM acts
      UNION ALL SELECT n.role, n.area, n.level FROM newarea062 n JOIN custom c ON c.role = n.role)
    SELECT r.role,
           COALESCE((SELECT jsonb_object_agg(acts.area, acts.a) FROM acts WHERE acts.role = r.role), '{}'::jsonb) AS actions,
           (SELECT jsonb_object_agg(q.area, q.level) FROM (SELECT area, CASE WHEN bool_or(level = 'edit') THEN 'edit' ELSE 'view' END AS level
              FROM lv WHERE lv.role = r.role GROUP BY area) q) AS levels
    FROM (SELECT DISTINCT role FROM lv) r ORDER BY r.role
  LOOP
    nm := CASE x.role WHEN 'head_barista' THEN 'Head barista' WHEN 'head_chef' THEN 'Head chef' ELSE initcap(x.role) END || ': kept from before Build 11';
    lv := x.levels;
    SELECT id INTO bid FROM access_bundles WHERE name = nm;
    IF bid IS NULL THEN
      INSERT INTO access_bundles (name, description, created_by)
        VALUES (nm, 'Made by migration 062: what this role could do before Build 11 by a rule in the code, now page actions.', 'migration 062')
        RETURNING id INTO bid;
      INSERT INTO access_bundle_versions (bundle_id, version, name, description, areas, actions, saved_by)
        VALUES (bid, 1, nm, 'Made by migration 062: what this role could do before Build 11 by a rule in the code, now page actions.', lv, x.actions, 'migration 062');
      RAISE NOTICE 'Role % is on custom bundles: it gets "%" with pages % and actions %, which it could do before (untick in Users > Page access if it should not)', x.role, nm, lv, x.actions;
    END IF;
    INSERT INTO access_bundle_areas (bundle_id, area, level) SELECT bid, e.key, e.value FROM jsonb_each_text(lv) e ON CONFLICT DO NOTHING;
    INSERT INTO access_bundle_actions (bundle_id, area, action)
      SELECT bid, e.key, jsonb_array_elements_text(e.value) FROM jsonb_each(x.actions) e ON CONFLICT DO NOTHING;
    INSERT INTO role_bundles (role, bundle_id, assigned_by) VALUES (x.role, bid, 'migration 062') ON CONFLICT DO NOTHING;
  END LOOP;
END $$;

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

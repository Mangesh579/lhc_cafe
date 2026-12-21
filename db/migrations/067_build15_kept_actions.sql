-- 067_build15_kept_actions.sql
-- Build 15, 2026-12-21 (owner's brief E1 and E2): the last rules that tested a role's name become page actions.
--   Housekeeping "Start, finish and mark rooms ready" (housekeeping_update): before, the admin, supervisors, reception and
--     housekeeping by name (lib/hotel.ts HK_ROLES); now held by default by the supervisor, reception and housekeeping.
--   Owner page "Drawer and stock reminders" (owner_reminders): before, every role on the Owner page but the head barista
--     (the role class); now held by default by the accountant and the supervisor, and each reminder also needs View on its
--     page (the Cash Drawer; a stock page).
--   Hotel bookings "Check out with service requests open" (checkout_open_requests): before the admin's; held by no built-in
--     role, so nothing to keep.
--   The hotel calendar-sync reminders on the Owner page now follow Override on Hotel bookings (an existing action, the
--     supervisor's by default); no row is added for them, see the NOTICE below.
-- No table or column changes. A role on its built-in bundle (std:<role>) follows the code defaults, which give the same
-- actions to the same roles. A role the admin moved to custom bundles only (a built-in role, or a role of the café's own
-- from migration 066) gets a bundle of its own, "<Role>: kept from before Build 15" (View on the page, which it already
-- has, plus the action), only where it already sees that page, so no bundle shared with another role gains anything.
-- Each such bundle is listed by a NOTICE, and so is each role whose calendar-sync reminders stop.
--
-- Needs 066 (the roles table). Idempotent (ON CONFLICT DO NOTHING; a second run adds nothing). Run on the server AFTER a
-- backup and BEFORE deploy.sh (until the new API runs, the rows are unused). Root: feed it with <:
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < /tmp/067_build15_kept_actions.sql
-- Checks (read only):
--   SELECT name FROM access_bundles WHERE name LIKE '%kept from before Build 15';  -- one per role on custom bundles that sees such a page (0 rows is normal)
--   SELECT count(*) FROM access_bundle_actions WHERE action IN ('housekeeping_update', 'owner_reminders');  -- the rows this migration added (0 with no such role)
-- Undo (only with the previous API deployed again; it ignores these rows, so this is tidying only):
--   BEGIN; DELETE FROM role_bundles WHERE assigned_by = 'migration 067';
--   DELETE FROM access_bundles WHERE created_by = 'migration 067'; COMMIT;
BEGIN;

DO $$ BEGIN
  IF to_regclass('roles') IS NULL THEN RAISE EXCEPTION 'Run 066_custom_roles.sql first (067 reads the roles table).'; END IF;
END $$;

-- (role, area, action) kept: a role listed here could do it before by a rule in the code. '*' = any role on custom bundles
-- except those in the exception list of the rule (the Owner reminders went to every role on the page but the head barista)
CREATE TEMP TABLE kept067 (role text, area text, action text) ON COMMIT DROP;
INSERT INTO kept067 VALUES
  ('supervisor', 'housekeeping', 'housekeeping_update'), ('reception', 'housekeeping', 'housekeeping_update'),
  ('housekeeping', 'housekeeping', 'housekeeping_update'),
  ('*', 'owner', 'owner_reminders');

DO $$
DECLARE x record; bid integer; nm text;
BEGIN
  FOR x IN
    WITH custom AS ( -- roles on custom bundles only (with their standard bundle they follow the code)
      SELECT DISTINCT rb.role FROM role_bundles rb
      WHERE NOT EXISTS (SELECT 1 FROM role_bundles r2 JOIN access_bundles b ON b.id = r2.bundle_id WHERE r2.role = rb.role AND b.builtin_key = 'std:' || rb.role)),
    acts AS (
      SELECT c.role, k.area, jsonb_agg(k.action ORDER BY k.action) AS a FROM kept067 k
      JOIN custom c ON c.role = k.role OR (k.role = '*' AND c.role <> 'head_barista')
      WHERE EXISTS (SELECT 1 FROM role_bundles rb JOIN access_bundle_areas a ON a.bundle_id = rb.bundle_id WHERE rb.role = c.role AND a.area = k.area)
      GROUP BY c.role, k.area)
    SELECT acts.role, jsonb_object_agg(acts.area, acts.a) AS actions, jsonb_object_agg(acts.area, 'view') AS levels,
           COALESCE((SELECT r.name FROM roles r WHERE 'custom:' || r.id = acts.role),
                    CASE acts.role WHEN 'head_barista' THEN 'Head barista' WHEN 'head_chef' THEN 'Head chef' ELSE initcap(acts.role) END) AS label
    FROM acts GROUP BY acts.role ORDER BY acts.role
  LOOP
    nm := left(x.label, 40) || ': kept from before Build 15';
    SELECT id INTO bid FROM access_bundles WHERE name = nm;
    IF bid IS NULL THEN
      INSERT INTO access_bundles (name, description, created_by)
        VALUES (nm, 'Made by migration 067: what this role could do before Build 15 by a rule in the code, now page actions.', 'migration 067')
        RETURNING id INTO bid;
      INSERT INTO access_bundle_versions (bundle_id, version, name, description, areas, actions, saved_by)
        VALUES (bid, 1, nm, 'Made by migration 067: what this role could do before Build 15 by a rule in the code, now page actions.', x.levels, x.actions, 'migration 067');
      RAISE NOTICE 'Role % is on custom bundles: it gets "%" with pages % and actions %, which it could do before (untick in Users > Page access if it should not)', x.label, nm, x.levels, x.actions;
    END IF;
    INSERT INTO access_bundle_areas (bundle_id, area, level) SELECT bid, e.key, e.value FROM jsonb_each_text(x.levels) e ON CONFLICT DO NOTHING;
    INSERT INTO access_bundle_actions (bundle_id, area, action)
      SELECT bid, e.key, jsonb_array_elements_text(e.value) FROM jsonb_each(x.actions) e ON CONFLICT DO NOTHING;
    INSERT INTO role_bundles (role, bundle_id, assigned_by) VALUES (x.role, bid, 'migration 067') ON CONFLICT DO NOTHING;
  END LOOP;

  -- the calendar-sync reminders: before, every role on the Owner page but the accountant and the head barista; now Override
  -- on Hotel bookings. Not granted here (Override also lets a booking check in to a room not cleaned): listed for the owner.
  FOR x IN
    SELECT DISTINCT rb.role, COALESCE((SELECT r.name FROM roles r WHERE 'custom:' || r.id = rb.role), rb.role) AS label FROM role_bundles rb
    JOIN access_bundle_areas a ON a.bundle_id = rb.bundle_id AND a.area = 'owner'
    WHERE rb.role NOT IN ('accountant', 'head_barista')
      AND NOT EXISTS (SELECT 1 FROM role_bundles r2 JOIN access_bundles b ON b.id = r2.bundle_id WHERE r2.role = rb.role AND b.builtin_key = 'std:' || rb.role)
      AND NOT EXISTS (SELECT 1 FROM role_bundles r3 JOIN access_bundle_actions t ON t.bundle_id = r3.bundle_id WHERE r3.role = rb.role AND t.area = 'hotel_desk' AND t.action = 'override')
    ORDER BY 1
  LOOP
    RAISE NOTICE 'Role % sees the Owner page but has no Override on Hotel bookings: its hotel calendar-sync reminders stop (tick Override in Users > Page access if it should keep them)', x.label;
  END LOOP;
END $$;

COMMIT;

-- 061_stock_areas.sql
-- Build 10, 2026-12-19 (phase 1 of finer access: docs/access-roadmap.md). Kitchen and drinks stock become separate areas in
-- Users > Page access, so any role can be given either department:
--   inventory        (view, counts, stock requests)  -> stock_kitchen + stock_drinks, the same level
--   inventory_items  (ingredients, waste, equipment) -> ingredients_kitchen + ingredients_drinks, the same level
-- Before this, the code kept the head chef on kitchen stock and the head barista on drinks whatever the bundle said, so an
-- inventory_items row that only they use gives their own department only:
--   a custom bundle given only to head chefs -> ingredients_kitchen; only to head baristas -> ingredients_drinks; any other
--   bundle (given to other roles, to several, or to none) -> both. A bundle given to a head chef or head barista AND another
--   role gives both (the head's role would gain the other department): it is listed by a NOTICE, for the admin to check.
--   role_area_access (the grid before bundles, migration 035): the same, by the row's role.
-- Built-in bundles (builtin_key std:<role>) have no rows: they follow the code defaults, which are the old access.
-- access_bundle_versions.areas (the saved history) is not changed: the screen shows an old key as "(before the stock split)",
-- and a restore gives its level on both departments.
-- The API works with the old rows as well (lib/access.ts splits them the same way when it reads them), so the order of this
-- migration and deploy.sh does not change anyone's access; run it right after the deploy.
--
-- Idempotent (a second run finds no old rows). Run on the server AFTER a backup (root: feed it with <):
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < /mnt/e/lhc_cafe/db/migrations/061_stock_areas.sql
-- Undo (only with the previous API deployed again; puts the old keys back, the highest level of the two departments):
--   BEGIN;
--   INSERT INTO access_bundle_areas (bundle_id, area, level) SELECT bundle_id, CASE WHEN area LIKE 'stock_%' THEN 'inventory' ELSE 'inventory_items' END,
--     CASE WHEN bool_or(level = 'edit') THEN 'edit' ELSE 'view' END FROM access_bundle_areas WHERE area IN ('stock_kitchen','stock_drinks','ingredients_kitchen','ingredients_drinks') GROUP BY 1, 2 ON CONFLICT DO NOTHING;
--   DELETE FROM access_bundle_areas WHERE area IN ('stock_kitchen','stock_drinks','ingredients_kitchen','ingredients_drinks');
--   INSERT INTO role_area_access (role, area, can_view, can_edit, updated_by) SELECT role, CASE WHEN area LIKE 'stock_%' THEN 'inventory' ELSE 'inventory_items' END,
--     bool_or(can_view), bool_or(can_edit), 'undo 061' FROM role_area_access WHERE area IN ('stock_kitchen','stock_drinks','ingredients_kitchen','ingredients_drinks') GROUP BY 1, 2 ON CONFLICT DO NOTHING;
--   DELETE FROM role_area_access WHERE area IN ('stock_kitchen','stock_drinks','ingredients_kitchen','ingredients_drinks');
--   COMMIT;
BEGIN;

-- bundles: which departments an inventory_items row becomes
CREATE TEMP TABLE b061 ON COMMIT DROP AS
SELECT a.bundle_id, a.area, a.level,
       CASE WHEN a.area = 'inventory' THEN ARRAY['stock_kitchen', 'stock_drinks']
            WHEN r.roles = ARRAY['head_chef'] THEN ARRAY['ingredients_kitchen']
            WHEN r.roles = ARRAY['head_barista'] THEN ARRAY['ingredients_drinks']
            ELSE ARRAY['ingredients_kitchen', 'ingredients_drinks'] END AS new_areas,
       r.roles
FROM access_bundle_areas a
LEFT JOIN (SELECT bundle_id, array_agg(DISTINCT role ORDER BY role) AS roles FROM role_bundles GROUP BY bundle_id) r ON r.bundle_id = a.bundle_id
WHERE a.area IN ('inventory', 'inventory_items');

DO $$
DECLARE x record;
BEGIN
  FOR x IN SELECT b.bundle_id, ab.name, b.roles FROM b061 b JOIN access_bundles ab ON ab.id = b.bundle_id
           WHERE b.area = 'inventory_items' AND b.level = 'edit' AND array_length(b.roles, 1) > 1 AND b.roles && ARRAY['head_chef', 'head_barista'] LOOP
    RAISE NOTICE '061: bundle % (%) is given to %: it now gives both departments'' ingredients to each of them. Check it in Users > Page access.', x.bundle_id, x.name, x.roles;
  END LOOP;
END $$;

-- the higher level wins where a bundle already has the new area
INSERT INTO access_bundle_areas (bundle_id, area, level)
SELECT bundle_id, unnest(new_areas), level FROM b061
ON CONFLICT (bundle_id, area) DO UPDATE SET level = 'edit' WHERE EXCLUDED.level = 'edit';
DELETE FROM access_bundle_areas WHERE area IN ('inventory', 'inventory_items');

-- the grid before bundles (a role with no bundle uses these rows)
INSERT INTO role_area_access (role, area, can_view, can_edit, updated_by, updated_at)
SELECT role, unnest(CASE WHEN area = 'inventory' THEN ARRAY['stock_kitchen', 'stock_drinks']
                         WHEN role = 'head_chef' THEN ARRAY['ingredients_kitchen']
                         WHEN role = 'head_barista' THEN ARRAY['ingredients_drinks']
                         ELSE ARRAY['ingredients_kitchen', 'ingredients_drinks'] END),
       can_view, can_edit, updated_by, updated_at
FROM role_area_access WHERE area IN ('inventory', 'inventory_items')
ON CONFLICT (role, area) DO NOTHING;
DELETE FROM role_area_access WHERE area IN ('inventory', 'inventory_items');

COMMIT;

-- Checks (read-only):
--   SELECT count(*) FROM access_bundle_areas WHERE area IN ('inventory', 'inventory_items');   -- 0
--   SELECT count(*) FROM role_area_access WHERE area IN ('inventory', 'inventory_items');      -- 0
--   SELECT b.name, a.area, a.level FROM access_bundle_areas a JOIN access_bundles b ON b.id = a.bundle_id
--     WHERE a.area LIKE 'stock_%' OR a.area LIKE 'ingredients_%' ORDER BY 1, 2;               -- e.g. Kitchen and stock: stock_drinks edit, stock_kitchen edit

-- 037_ready_bundles.sql
-- Ready-made bundles (owner, 2026-12-03): starting points by job, like AWS job-function policies
-- (docs/research/access-bundles.md). They are ordinary bundles: the admin edits, copies or deletes them in
-- Users > Page access; they are given to no role, so nobody's access changes. None of them alone trips a
-- separation-of-duty warning. A bundle the admin has already saved (it has a version) is never touched again.
-- Only adds. Idempotent: safe to run twice.
-- Run on the server AFTER a backup, BEFORE deploy.sh and before pushing to main (root: feed the file with <):
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < /tmp/037.sql

BEGIN;

CREATE TEMP TABLE ready (name text, description text, area text, level text) ON COMMIT DROP;
INSERT INTO ready VALUES
  ('Cashier', 'Takes orders and payments at the counter: POS, Active Orders, Order Log, the cash drawer, loyalty customers.', 'pos', 'edit'),
  ('Cashier', NULL, 'order_log', 'view'), ('Cashier', NULL, 'cash_drawer', 'edit'), ('Cashier', NULL, 'loyalty', 'edit'),
  ('Cashier', NULL, 'dashboard', 'view'), ('Cashier', NULL, 'hotel_rooms', 'view'),
  ('Kitchen and stock', 'Prepares orders and keeps the stock: Active Orders, Inventory (waste, equipment), the menu and suppliers to read.', 'pos', 'edit'),
  ('Kitchen and stock', NULL, 'inventory', 'edit'), ('Kitchen and stock', NULL, 'menu', 'view'), ('Kitchen and stock', NULL, 'suppliers', 'view'),
  ('Kitchen and stock', NULL, 'dashboard', 'view'),
  ('Hotel front desk', 'Bookings, check-in and check-out, the folio, deposits and invoices, cleaning status, the USD rate.', 'hotel_desk', 'edit'),
  ('Hotel front desk', NULL, 'hotel_rooms', 'view'), ('Hotel front desk', NULL, 'housekeeping', 'view'), ('Hotel front desk', NULL, 'hotel_money', 'edit'),
  ('Hotel front desk', NULL, 'usd_rate', 'view'),
  ('Hotel manager', 'The front desk plus refunds and kept deposits, Sulimha''s registers and its USD rate.', 'hotel_desk', 'edit'),
  ('Hotel manager', NULL, 'hotel_rooms', 'view'), ('Hotel manager', NULL, 'housekeeping', 'view'), ('Hotel manager', NULL, 'hotel_refunds', 'edit'),
  ('Hotel manager', NULL, 'sulimha_registers', 'view'), ('Hotel manager', NULL, 'usd_rate', 'edit'), ('Hotel manager', NULL, 'hotel_money', 'view'),
  ('Bookkeeping', 'Day-to-day money: expenses, purchase bills and supplier payments, receivables and receipts, settlements, taxes, the books to read.', 'expenses', 'edit'),
  ('Bookkeeping', NULL, 'purchases', 'edit'), ('Bookkeeping', NULL, 'suppliers', 'view'), ('Bookkeeping', NULL, 'inventory', 'view'),
  ('Bookkeeping', NULL, 'receivables', 'edit'), ('Bookkeeping', NULL, 'settlements', 'edit'), ('Bookkeeping', NULL, 'taxes', 'edit'),
  ('Bookkeeping', NULL, 'ledgers', 'view'), ('Bookkeeping', NULL, 'reports', 'view'), ('Bookkeeping', NULL, 'accounts', 'view'),
  ('Owner view (read only)', 'Sees everything important without changing anything: Owner page, dashboard, Order Log, ledgers, reports, the hotel.', 'owner', 'view'),
  ('Owner view (read only)', NULL, 'dashboard', 'view'), ('Owner view (read only)', NULL, 'order_log', 'view'), ('Owner view (read only)', NULL, 'ledgers', 'view'),
  ('Owner view (read only)', NULL, 'reports', 'view'), ('Owner view (read only)', NULL, 'sulimha_registers', 'view'), ('Owner view (read only)', NULL, 'hotel_rooms', 'view'),
  ('Owner view (read only)', NULL, 'hotel_desk', 'view'), ('Owner view (read only)', NULL, 'inventory', 'view'), ('Owner view (read only)', NULL, 'receivables', 'view'),
  ('Owner view (read only)', NULL, 'cash_drawer', 'view');

INSERT INTO access_bundles (name, description, created_by)
SELECT DISTINCT ON (name) name, description, 'migration 037' FROM ready WHERE description IS NOT NULL
ON CONFLICT (name) DO NOTHING;

-- areas and version 1 only for a ready-made bundle never saved yet (an admin's bundle with the same name is left alone)
INSERT INTO access_bundle_areas (bundle_id, area, level)
SELECT b.id, r.area, r.level FROM ready r JOIN access_bundles b ON b.name = r.name
WHERE b.created_by = 'migration 037' AND NOT EXISTS (SELECT 1 FROM access_bundle_versions v WHERE v.bundle_id = b.id)
ON CONFLICT DO NOTHING;
INSERT INTO access_bundle_versions (bundle_id, version, name, description, areas, saved_by)
SELECT b.id, 1, b.name, b.description, jsonb_object_agg(a.area, a.level), 'migration 037'
FROM access_bundles b JOIN access_bundle_areas a ON a.bundle_id = b.id
WHERE b.created_by = 'migration 037' AND NOT EXISTS (SELECT 1 FROM access_bundle_versions v WHERE v.bundle_id = b.id)
GROUP BY b.id, b.name, b.description;

COMMIT;

-- Checks (read-only):
--   SELECT b.name, count(a.*) AS pages FROM access_bundles b JOIN access_bundle_areas a ON a.bundle_id = b.id
--     WHERE b.created_by = 'migration 037' GROUP BY 1 ORDER BY 1;   -- 6 bundles
--   SELECT count(*) FROM role_bundles WHERE bundle_id IN (SELECT id FROM access_bundles WHERE created_by = 'migration 037');  -- 0

-- 041_loyalty_rewards.sql
-- Loyalty rewards as editable rows (owner's decision, 2026-12-03). The five levels that were fixed in the code become rows:
-- name, points needed, reward text, active. "Level 5 takes off its points and starts a new cycle" becomes a flag on a level
-- (resets_cycle), with an optional reward text for the second cycle on (repeat_reward). Only the admin edits; every change is
-- in the audit log. Staff redeem from the POS as today; guests redeem on the QR page as today.
--   loyalty_rewards       one row per level
--   loyalty_redemptions   + points_deducted (what a cycle-ending redemption took off, so a cancelled order gives back exactly that)
-- Nothing in the ledger changes. Only adds. Idempotent: safe to run twice.
-- Run on the server AFTER a backup and AFTER 040, BEFORE deploy.sh (root: feed the file with <):
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < /tmp/041.sql

BEGIN;

CREATE TABLE IF NOT EXISTS loyalty_rewards (
  id serial PRIMARY KEY,
  level integer NOT NULL CHECK (level BETWEEN 1 AND 50),
  name text NOT NULL,
  points_required integer NOT NULL CHECK (points_required > 0),
  reward text NOT NULL,
  repeat_reward text,
  resets_cycle boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  created_by text NOT NULL,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_by text,
  updated_at timestamp
);
CREATE UNIQUE INDEX IF NOT EXISTS loyalty_rewards_level_idx ON loyalty_rewards (level);

-- the five levels exactly as the code had them
INSERT INTO loyalty_rewards (level, name, points_required, reward, repeat_reward, resets_cycle, created_by) VALUES
  (1, 'Level 1', 100, 'Free Classic Coffee (Espresso/Americano) or Bakery Item (Cookie/Croissant)', NULL, false, 'migration 041'),
  (2, 'Level 2', 250, 'Free Premium Drink (Latte, Frappé, or Mocktail) + Free Extra Syrup/Topping', NULL, false, 'migration 041'),
  (3, 'Level 3', 450, 'Café Break Combo — Any standard beverage + any pastry or slice of cake', NULL, false, 'migration 041'),
  (4, 'Level 4', 700, 'Free Heavy Main Item — Sandwich, Burger, or Pasta (available when food menu launches)', NULL, false, 'migration 041'),
  (5, 'Level 5', 1000, 'VIP Platter + Customized LHC Café Mug to take home (Loop 2+: Free Coffee for a Month or Secret Tasting Session)',
     'Free Coffee for a Month (1/day) OR Secret Off-Menu Tasting Session for 2', true, 'migration 041')
ON CONFLICT (level) DO NOTHING;

ALTER TABLE loyalty_redemptions ADD COLUMN IF NOT EXISTS points_deducted integer;
-- the level 5 redemptions made before this migration took off 1000
UPDATE loyalty_redemptions SET points_deducted = 1000 WHERE level = 5 AND points_deducted IS NULL;

COMMIT;

-- Checks (read-only):
--   SELECT level, name, points_required, resets_cycle, active FROM loyalty_rewards ORDER BY level;   -- 5 rows, only level 5 resets
--   SELECT count(*) FROM loyalty_redemptions WHERE level = 5 AND points_deducted IS DISTINCT FROM 1000;  -- 0

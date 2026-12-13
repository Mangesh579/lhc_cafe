-- 052_event_rewards.sql
-- Events rewards (owner, 2026-12-13): a guest posts a Reel (views) or a Post (likes) on Facebook, TikTok or Instagram that
-- tags LHC and mentions "Legendary House Cafe at Pimbahal"; within 3 weeks of posting, the totals (added up across the
-- platforms of the same post) earn a free combo. Mirrors loyalty rewards (041): editable rows (admin), a public list, the
-- reward given at the POS as a free item on the bill (a discount, like the loyalty reward item).
--   event_rewards        one row per reward: kind (reel | post), threshold, name, the free menu item, the extra drink's max price
--   event_settings       one row: the rules text shown on the QR page
--   event_claims         one verified claim per post: guest, kind, total, the reward, the checks, the proof, who and when;
--                        the bill it was given on; voided by the admin with a reason (frees the reward and the links)
--   event_claim_entries  the post on each platform: link (normalised key), views or likes
-- One-time rule: a guest claims each reward once (unique on customer + reward while the claim is active). A post link is
-- used once by anyone (unique on the link key while active). Nothing in the ledger changes: the reward is a discount on the
-- bill, posted like the loyalty reward. Only adds. Idempotent: safe to run twice.
-- Run on the server AFTER a backup and AFTER 051, BEFORE deploy.sh (root: feed the file with <):
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < /mnt/e/lhc_cafe/db/migrations/052_event_rewards.sql

BEGIN;

CREATE TABLE IF NOT EXISTS event_rewards (
  id serial PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('reel', 'post')),
  threshold integer NOT NULL CHECK (threshold > 0),
  name text NOT NULL,
  menu_item_id integer REFERENCES menu_items(id),
  drink_max_price numeric(10, 2) CHECK (drink_max_price IS NULL OR drink_max_price > 0),
  active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_by text NOT NULL,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_by text,
  updated_at timestamp
);
CREATE UNIQUE INDEX IF NOT EXISTS event_rewards_kind_threshold_idx ON event_rewards (kind, threshold);

CREATE TABLE IF NOT EXISTS event_settings (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  rules text NOT NULL,
  updated_by text,
  updated_at timestamp
);

CREATE TABLE IF NOT EXISTS event_claims (
  id serial PRIMARY KEY,
  customer_id integer NOT NULL REFERENCES loyalty_customers(id),
  kind text NOT NULL CHECK (kind IN ('reel', 'post')),
  total integer NOT NULL CHECK (total >= 0),
  reward_id integer NOT NULL REFERENCES event_rewards(id),
  post_date date NOT NULL,
  tags_us boolean NOT NULL,
  mentions_us boolean NOT NULL,
  within_window boolean NOT NULL,
  proof_name text NOT NULL,
  proof_stored text NOT NULL,
  proof_mime text NOT NULL,
  verified_by text NOT NULL,
  verified_at timestamp NOT NULL DEFAULT now(),
  order_id integer REFERENCES orders(id),
  reward_amount numeric(12, 2),
  given_by text,
  given_at timestamp,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'void')),
  void_reason text,
  voided_by text,
  voided_at timestamp
);
-- each reward once per guest (a voided claim frees it)
CREATE UNIQUE INDEX IF NOT EXISTS event_claims_once_idx ON event_claims (customer_id, reward_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS event_claims_customer_idx ON event_claims (customer_id);
CREATE INDEX IF NOT EXISTS event_claims_order_idx ON event_claims (order_id) WHERE order_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS event_claim_entries (
  id serial PRIMARY KEY,
  claim_id integer NOT NULL REFERENCES event_claims(id),
  platform text NOT NULL CHECK (platform IN ('facebook', 'tiktok', 'instagram')),
  link text NOT NULL,
  link_key text NOT NULL,
  count integer NOT NULL CHECK (count >= 0),
  active boolean NOT NULL DEFAULT true
);
-- a post link is used once by anyone (a voided claim frees its links)
CREATE UNIQUE INDEX IF NOT EXISTS event_claim_entries_link_idx ON event_claim_entries (link_key) WHERE active;
CREATE INDEX IF NOT EXISTS event_claim_entries_claim_idx ON event_claim_entries (claim_id);

-- the owner's rewards; the free item is linked to the menu item of the same name when there is one (else set it on Events)
INSERT INTO event_rewards (kind, threshold, name, menu_item_id, drink_max_price, sort_order, created_by)
SELECT v.kind, v.threshold, v.name, (SELECT m.id FROM menu_items m WHERE lower(trim(m.name)) = lower(v.item) ORDER BY m.id LIMIT 1), v.drink, v.ord, 'migration 052'
FROM (VALUES
  ('reel', 7000, 'The Big Bite Combo', 'The Big Bite Combo', NULL::numeric, 1),
  ('reel', 10000, 'Double Trouble Combo', 'Double Trouble Combo', NULL, 2),
  ('reel', 15000, 'Timmure Tango Combo', 'Timmure Tango Combo', NULL, 3),
  ('reel', 20000, 'Double Crunch Combo + 1 drink under Rs. 200', 'Double Crunch Combo', 200, 4),
  ('post', 300, 'The Big Bite Combo', 'The Big Bite Combo', NULL, 5),
  ('post', 400, 'Double Trouble Combo', 'Double Trouble Combo', NULL, 6),
  ('post', 500, 'Timmure Tango Combo', 'Timmure Tango Combo', NULL, 7),
  ('post', 600, 'Double Crunch Combo + 1 drink under Rs. 200', 'Double Crunch Combo', 200, 8)
) AS v(kind, threshold, name, item, drink, ord)
ON CONFLICT (kind, threshold) DO NOTHING;

INSERT INTO event_settings (id, rules) VALUES (1,
'Post a Reel (video) or a Post (image or carousel) on Facebook, TikTok or Instagram. Tag our account and clearly mention "Legendary House Cafe at Pimbahal". Reach the goal within 3 weeks of posting. You may post on several platforms: the views or likes add up. Each reward can be claimed once per person, one claim per post (you get the highest reward your totals reach), and a post link can be used only once. Show your post to our staff to claim.')
ON CONFLICT (id) DO NOTHING;

COMMIT;

-- Checks (read-only):
--   SELECT kind, threshold, name, menu_item_id, drink_max_price, active FROM event_rewards ORDER BY sort_order;  -- 8 rows
--   SELECT count(*) FROM event_rewards WHERE menu_item_id IS NULL;   -- rewards whose free item is still to be set on Events
--   SELECT length(rules) > 0 FROM event_settings;                     -- t

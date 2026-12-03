-- 040_hotel_sheet_import.sql
-- Import reservations from the owner's sheet (.xlsx, Confirmed tab), admin only (owner's approval, 2026-12-03).
--   hotel_import_batches   one per uploaded file: the parsed rows (a draft), the admin's per-row fixes, and the result once confirmed
--   hotel_import_mappings  a choice made for unknown text (room type or platform), remembered for the next import
--   hotel_reservations     + import_batch_id, import_row, group_ref (several rooms on one sheet row = one group)
--   hotel_channels         + Website, WhatsApp (direct), Royal Mountain Travel, Nepalimmersive Travel (agency credit), if missing
-- No money: never a payment, deposit or invoice. Nothing in LHC's ledger. Only adds. Idempotent: safe to run twice.
-- Run on the server AFTER a backup and AFTER 039, BEFORE deploy.sh (root: feed the file with <):
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < /tmp/040.sql

BEGIN;

CREATE TABLE IF NOT EXISTS hotel_import_batches (
  id serial PRIMARY KEY,
  file_name text NOT NULL,
  file_sha256 text NOT NULL,
  sheet text NOT NULL,
  start_row integer NOT NULL,
  columns jsonb NOT NULL,
  rows jsonb NOT NULL,
  overrides jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'confirmed')),
  result jsonb,
  created_by text NOT NULL,
  created_at timestamp NOT NULL DEFAULT now(),
  confirmed_by text,
  confirmed_at timestamp
);

CREATE TABLE IF NOT EXISTS hotel_import_mappings (
  id serial PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('room', 'platform')),
  source_text text NOT NULL,
  target jsonb NOT NULL,
  created_by text NOT NULL,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_by text,
  updated_at timestamp
);
CREATE UNIQUE INDEX IF NOT EXISTS hotel_import_mappings_one_idx ON hotel_import_mappings (kind, source_text);

ALTER TABLE hotel_reservations ADD COLUMN IF NOT EXISTS import_batch_id integer;
ALTER TABLE hotel_reservations ADD COLUMN IF NOT EXISTS import_row integer;
ALTER TABLE hotel_reservations ADD COLUMN IF NOT EXISTS group_ref text;
CREATE INDEX IF NOT EXISTS hotel_reservations_import_idx ON hotel_reservations (import_batch_id) WHERE import_batch_id IS NOT NULL;

INSERT INTO hotel_channels (code, name, kind, collect_model) VALUES
  ('website', 'Website', 'direct', 'hotel_collects'), ('whatsapp', 'WhatsApp', 'direct', 'hotel_collects'),
  ('royal_mountain', 'Royal Mountain Travel', 'agency', 'ota_collects'), ('nepalimmersive', 'Nepalimmersive Travel', 'agency', 'ota_collects')
ON CONFLICT (code) DO NOTHING;

COMMIT;

-- Checks (read-only):
--   SELECT count(*) FROM hotel_import_batches;    -- 0
--   SELECT count(*) FROM hotel_import_mappings;   -- 0
--   SELECT code, kind FROM hotel_channels WHERE code IN ('website', 'whatsapp', 'royal_mountain', 'nepalimmersive') ORDER BY code;  -- 4 rows
--   SELECT column_name FROM information_schema.columns WHERE table_name = 'hotel_reservations' AND column_name IN ('import_batch_id', 'import_row', 'group_ref');  -- 3 rows

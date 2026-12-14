-- 053_event_steps.sql
-- Events "How it works" (owner, 2026-12-14): the steps on the QR page's Events tab become the admin's to edit on the staff
-- Events page (an ordered list, at most 8 steps of up to 140 characters), next to the rewards and the rules.
--   event_settings.how_steps   jsonb array of strings, in order; [] means "not set" and the QR page shows its built-in three
-- Seeded with today's three steps. Only adds. Idempotent: safe to run twice (the seed fills an empty list only).
-- Run on the server AFTER a backup and AFTER 052, BEFORE deploy.sh (root: feed the file with <):
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < /mnt/e/lhc_cafe/db/migrations/053_event_steps.sql

BEGIN;

ALTER TABLE event_settings ADD COLUMN IF NOT EXISTS how_steps jsonb NOT NULL DEFAULT '[]'::jsonb;

UPDATE event_settings
   SET how_steps = '["Post a Reel or a Post on Facebook, TikTok or Instagram", "Tag us and mention \"Legendary House Cafe at Pimbahal\"", "Show our staff within 3 weeks"]'::jsonb
 WHERE id = 1 AND how_steps = '[]'::jsonb;

COMMIT;

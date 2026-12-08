-- 050_late_arrival.sql
-- Late check-in (owner, 2026-12-08): guests arrive at 12, 1, 2 AM. A booking stays "Arriving tonight" (with Check in) until
-- this time on the day after its arrival (Nepal time); after it, it is "Did not arrive" and a no-show may be marked.
--   hotel_settings.arrivals_due_until   'HH:MM', default '12:00' (noon the next day)
-- Reinstating a no-show needs no new column: the nights released by the no-show are kept in its reservation event.
-- Only adds. Idempotent: safe to run twice. Independent of 045 to 049.
-- Run on the server AFTER a backup, BEFORE deploy.sh (root: feed the file with <):
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < /tmp/050.sql

BEGIN;

ALTER TABLE hotel_settings ADD COLUMN IF NOT EXISTS arrivals_due_until text NOT NULL DEFAULT '12:00';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hotel_settings_arrivals_due_chk') THEN
    ALTER TABLE hotel_settings ADD CONSTRAINT hotel_settings_arrivals_due_chk CHECK (arrivals_due_until ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
  END IF;
END $$;

COMMIT;

-- Checks (read-only):
--   SELECT arrivals_due_until FROM hotel_settings WHERE id = 1;                                        -- 12:00
--   SELECT conname FROM pg_constraint WHERE conname = 'hotel_settings_arrivals_due_chk';              -- 1 row

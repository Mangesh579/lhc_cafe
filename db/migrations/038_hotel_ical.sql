-- 038_hotel_ical.sql
-- Step 10 H4 (docs/specs/step10-hotel.md version 4, section 10a; owner's approval and changes of 2026-12-03): free iCal
-- calendar sync with the booking platforms, per room and platform. No paid service, no scraping.
--   hotel_ical_exports     one secret export link per room and platform: only the token's SHA-256 and last 4 characters
--   hotel_ical_feeds       one import link per room and platform (the URL is a secret), its fetch state and back-off
--   hotel_ical_events      one row per (feed, UID): what the platform's calendar showed, and what we made of it
--   hotel_ical_conflicts   a night a platform sold that something else already held (double booking), until resolved
--   hotel_reservations     + source, to_complete, ical_event_id, platform_alert, platform_alert_at
--   hotel_room_blocks      + ical_event_id (a platform hold)
--   hotel_settings         + ical_alert_emails, ical_guest_id (the placeholder guest "Platform guest (to complete)")
-- Nothing in the ledger, the invoices or VAT changes. Only adds. Idempotent: safe to run twice.
-- Run on the server AFTER a backup, BEFORE deploy.sh and before pushing to main (root: feed the file with <):
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < /tmp/038.sql

BEGIN;

CREATE TABLE IF NOT EXISTS hotel_ical_exports (
  id serial PRIMARY KEY,
  table_id integer NOT NULL,
  channel_id integer NOT NULL,
  token_hash text NOT NULL,
  token_hint text NOT NULL,
  created_by text NOT NULL,
  created_at timestamp NOT NULL DEFAULT now(),
  revoked_by text,
  revoked_at timestamp,
  last_read_at timestamp,
  read_count integer NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS hotel_ical_exports_token_idx ON hotel_ical_exports (token_hash);
CREATE UNIQUE INDEX IF NOT EXISTS hotel_ical_exports_live_idx ON hotel_ical_exports (table_id, channel_id) WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS hotel_ical_feeds (
  id serial PRIMARY KEY,
  table_id integer NOT NULL,
  channel_id integer NOT NULL,
  url text NOT NULL,
  url_host text NOT NULL,
  unrecognised text NOT NULL DEFAULT 'hold' CHECK (unrecognised IN ('hold', 'log')),
  active boolean NOT NULL DEFAULT true,
  etag text,
  last_modified text,
  last_fetch_at timestamp,
  last_ok_at timestamp,
  last_error text,
  failures integer NOT NULL DEFAULT 0,
  failing_since timestamp,
  alerted_at timestamp,
  next_fetch_at timestamp NOT NULL DEFAULT now(),
  event_count integer,
  window_to date,
  created_by text NOT NULL,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_by text,
  updated_at timestamp
);
CREATE UNIQUE INDEX IF NOT EXISTS hotel_ical_feeds_one_idx ON hotel_ical_feeds (table_id, channel_id);
CREATE INDEX IF NOT EXISTS hotel_ical_feeds_due_idx ON hotel_ical_feeds (next_fetch_at) WHERE active;

CREATE TABLE IF NOT EXISTS hotel_ical_events (
  id serial PRIMARY KEY,
  feed_id integer NOT NULL,
  uid text NOT NULL,
  summary text,
  description text,
  start_date date NOT NULL,
  end_date date NOT NULL,
  kind text NOT NULL,               -- booking | block | rule | echo
  platform_ref text,
  status text NOT NULL DEFAULT 'active', -- active | missing | gone | ignored
  missed integer NOT NULL DEFAULT 0,
  reservation_id integer,
  block_id integer,
  first_seen_at timestamp NOT NULL DEFAULT now(),
  last_seen_at timestamp NOT NULL DEFAULT now(),
  gone_at timestamp,
  ignored_by text,
  ignored_at timestamp
);
CREATE UNIQUE INDEX IF NOT EXISTS hotel_ical_events_uid_idx ON hotel_ical_events (feed_id, uid);

CREATE TABLE IF NOT EXISTS hotel_ical_conflicts (
  id serial PRIMARY KEY,
  table_id integer NOT NULL,
  night date NOT NULL,
  event_id integer NOT NULL,
  held_by text NOT NULL,
  held_reservation_id integer,
  held_block_id integer,
  found_at timestamp NOT NULL DEFAULT now(),
  emailed_at timestamp,
  resolved_by text,
  resolved_at timestamp,
  note text
);
CREATE UNIQUE INDEX IF NOT EXISTS hotel_ical_conflicts_one_idx ON hotel_ical_conflicts (event_id, night);
CREATE INDEX IF NOT EXISTS hotel_ical_conflicts_open_idx ON hotel_ical_conflicts (found_at) WHERE resolved_at IS NULL;

ALTER TABLE hotel_reservations ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'app';
ALTER TABLE hotel_reservations ADD COLUMN IF NOT EXISTS to_complete boolean NOT NULL DEFAULT false;
ALTER TABLE hotel_reservations ADD COLUMN IF NOT EXISTS ical_event_id integer;
ALTER TABLE hotel_reservations ADD COLUMN IF NOT EXISTS platform_alert text;
ALTER TABLE hotel_reservations ADD COLUMN IF NOT EXISTS platform_alert_at timestamp;
CREATE INDEX IF NOT EXISTS hotel_reservations_to_complete_idx ON hotel_reservations (arrival) WHERE to_complete;

ALTER TABLE hotel_room_blocks ADD COLUMN IF NOT EXISTS ical_event_id integer;

ALTER TABLE hotel_settings ADD COLUMN IF NOT EXISTS ical_alert_emails text;
ALTER TABLE hotel_settings ADD COLUMN IF NOT EXISTS ical_guest_id integer;

COMMIT;

-- Checks (read-only):
--   SELECT count(*) FROM hotel_ical_exports;   -- 0
--   SELECT count(*) FROM hotel_ical_feeds;     -- 0
--   SELECT count(*) FROM hotel_reservations WHERE source <> 'app' OR to_complete;   -- 0
--   SELECT column_name FROM information_schema.columns WHERE table_name = 'hotel_settings' AND column_name LIKE 'ical%';  -- 2 rows

-- 039_hotel_service_requests.sql
-- Room service and amenities for an in-house stay (owner's approval, 2026-12-03).
--   hotel_service_requests  one row per request: room service (café menu, an LHC order charged to the room, shown on the
--                           folio for information only), a Sulimha charge item (a folio line when delivered), or an amenity
--                           (towels, extra bed, cleaning: the room goes Dirty and the note is on the housekeeping list)
--   hotel_reservations      + room_note, room_note_by, room_note_at (a free-text note shown on Today and Housekeeping)
-- Nothing in LHC's ledger, invoices or VAT changes. Only adds. Idempotent: safe to run twice.
-- Run on the server AFTER a backup, BEFORE deploy.sh (root: feed the file with <):
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < /tmp/039.sql

BEGIN;

CREATE TABLE IF NOT EXISTS hotel_service_requests (
  id serial PRIMARY KEY,
  reservation_id integer NOT NULL,
  table_id integer NOT NULL,
  kind text NOT NULL CHECK (kind IN ('room_service', 'charge', 'amenity')),
  item text NOT NULL,
  quantity numeric(10, 2) NOT NULL DEFAULT 1,
  charge_item_id integer,
  note text,
  requested_by text NOT NULL,
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'delivered', 'cancelled')),
  order_id integer,
  folio_line_id integer,
  created_by text NOT NULL,
  created_at timestamp NOT NULL DEFAULT now(),
  done_by text,
  done_at timestamp,
  cancel_reason text
);
CREATE INDEX IF NOT EXISTS hotel_service_requests_res_idx ON hotel_service_requests (reservation_id, id);
CREATE INDEX IF NOT EXISTS hotel_service_requests_open_idx ON hotel_service_requests (created_at) WHERE status = 'requested';

ALTER TABLE hotel_reservations ADD COLUMN IF NOT EXISTS room_note text;
ALTER TABLE hotel_reservations ADD COLUMN IF NOT EXISTS room_note_by text;
ALTER TABLE hotel_reservations ADD COLUMN IF NOT EXISTS room_note_at timestamp;

COMMIT;

-- Checks (read-only):
--   SELECT count(*) FROM hotel_service_requests;   -- 0
--   SELECT column_name FROM information_schema.columns WHERE table_name = 'hotel_reservations' AND column_name LIKE 'room_note%';  -- 3 rows

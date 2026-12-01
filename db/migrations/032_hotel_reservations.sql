-- 032_hotel_reservations.sql
-- Step 10 H1 (docs/specs/step10-hotel.md version 2, owner's decisions of 2026-12-01): Sulimha Durbar reservations, the room
-- calendar, housekeeping by reception, walk-ins as reservations, and the NRB USD rate.
--   hotel_room_types, hotel_rooms          the six room types (names editable) and each room's type and housekeeping status
--   hotel_room_status_log                  every status change; insert-only (a trigger refuses UPDATE and DELETE)
--   hotel_seasons, hotel_rates             rates per type and season, NPR or USD, each with "includes VAT" (none seeded)
--   hotel_channels, hotel_channel_room_map Direct, Walk-in and the five platforms (an OTA or agency is never an LHC customer)
--   hotel_reservations, hotel_reservation_events (insert-only), hotel_room_blocks
--   hotel_room_nights                      one row per room per night; a unique index refuses double bookings
--   fx_rates                               the NRB buy and sell rate per day
--   room_stays.reservation_id; hotel_settings: times, clean before check-in (on), Sulimha's details, books start 2027-01-14
-- Every stay open when this runs gets a reservation (checked in, walk-in, "backfilled") and its nights, so its room is never
-- offered to another booking. Rooms start Occupied (open stay) or Ready.
-- Only adds: no ledger, invoice, VAT or customer row is changed. Idempotent: safe to run twice.
-- Run on the server AFTER a backup, BEFORE deploy.sh and before pushing to main (root: feed the file with <):
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < db/migrations/032_hotel_reservations.sql

BEGIN;

-- ── types and rooms ──
CREATE TABLE IF NOT EXISTS hotel_room_types (
  id          serial PRIMARY KEY,
  name        text NOT NULL,
  pax         integer NOT NULL DEFAULT 2 CHECK (pax BETWEEN 1 AND 20),
  sort_order  integer NOT NULL DEFAULT 0,
  active      boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX IF NOT EXISTS hotel_room_types_name_idx ON hotel_room_types(name);

CREATE TABLE IF NOT EXISTS hotel_rooms (
  table_id      integer PRIMARY KEY REFERENCES cafe_tables(id),
  room_type_id  integer REFERENCES hotel_room_types(id),
  status        text NOT NULL DEFAULT 'ready' CHECK (status IN ('ready','occupied','dirty','cleaning','cleaned','out_of_order')),
  prev_status   text,
  status_by     text,
  status_at     timestamp
);

CREATE TABLE IF NOT EXISTS hotel_room_status_log (
  id           serial PRIMARY KEY,
  table_id     integer NOT NULL REFERENCES cafe_tables(id),
  from_status  text,
  to_status    text NOT NULL,
  reason       text,
  user_name    text NOT NULL,
  created_at   timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hotel_room_status_log_room_idx ON hotel_room_status_log(table_id, id);

-- ── rates and channels ──
CREATE TABLE IF NOT EXISTS hotel_seasons (
  id         serial PRIMARY KEY,
  name       text NOT NULL,
  from_date  date NOT NULL,
  to_date    date NOT NULL,
  CONSTRAINT hotel_seasons_dates_chk CHECK (to_date >= from_date)
);

CREATE TABLE IF NOT EXISTS hotel_rates (
  id              serial PRIMARY KEY,
  room_type_id    integer NOT NULL REFERENCES hotel_room_types(id),
  season_id       integer REFERENCES hotel_seasons(id),
  currency        text NOT NULL DEFAULT 'NPR' CHECK (currency IN ('NPR','USD')),
  rate            numeric(12,2) NOT NULL CHECK (rate >= 0),
  extra_bed_rate  numeric(12,2) CHECK (extra_bed_rate >= 0),
  includes_vat    boolean NOT NULL DEFAULT true,
  updated_by      text,
  updated_at      timestamp
);
CREATE UNIQUE INDEX IF NOT EXISTS hotel_rates_one_idx ON hotel_rates(room_type_id, coalesce(season_id, 0), currency);

CREATE TABLE IF NOT EXISTS hotel_channels (
  id              serial PRIMARY KEY,
  code            text NOT NULL,
  name            text NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('direct','walk_in','ota','agency')),
  collect_model   text NOT NULL DEFAULT 'hotel_collects' CHECK (collect_model IN ('ota_collects','hotel_collects')),
  commission_pct  numeric(5,2) CHECK (commission_pct BETWEEN 0 AND 100),
  active          boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX IF NOT EXISTS hotel_channels_code_idx ON hotel_channels(code);

CREATE TABLE IF NOT EXISTS hotel_channel_room_map (
  id                  serial PRIMARY KEY,
  channel_id          integer NOT NULL REFERENCES hotel_channels(id),
  platform_room_name  text NOT NULL,
  room_type_id        integer NOT NULL REFERENCES hotel_room_types(id)
);
CREATE UNIQUE INDEX IF NOT EXISTS hotel_channel_room_map_one_idx ON hotel_channel_room_map(channel_id, lower(platform_room_name));

-- ── reservations, blocks, nights ──
CREATE TABLE IF NOT EXISTS hotel_reservations (
  id                  serial PRIMARY KEY,
  table_id            integer NOT NULL REFERENCES cafe_tables(id),
  customer_id         integer NOT NULL REFERENCES loyalty_customers(id),
  channel_id          integer NOT NULL REFERENCES hotel_channels(id),
  booking_ref         text,
  platform_room_name  text,
  collect_model       text NOT NULL DEFAULT 'hotel_collects' CHECK (collect_model IN ('ota_collects','hotel_collects')),
  commission_pct      numeric(5,2) CHECK (commission_pct BETWEEN 0 AND 100),
  arrival             date NOT NULL,
  departure           date NOT NULL,
  adults              integer NOT NULL DEFAULT 1 CHECK (adults >= 1),
  children            integer NOT NULL DEFAULT 0 CHECK (children >= 0),
  extra_bed           boolean NOT NULL DEFAULT false,
  breakfast_included  boolean NOT NULL DEFAULT true,
  currency            text NOT NULL DEFAULT 'NPR' CHECK (currency IN ('NPR','USD')),
  status              text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','checked_in','checked_out','cancelled','no_show')),
  stay_id             integer REFERENCES room_stays(id),
  notes               text,
  cancel_reason       text,
  backfilled          boolean NOT NULL DEFAULT false,
  created_by          text NOT NULL,
  created_at          timestamp NOT NULL DEFAULT now(),
  updated_by          text,
  updated_at          timestamp,
  CONSTRAINT hotel_reservations_dates_chk CHECK (departure > arrival)
);
CREATE UNIQUE INDEX IF NOT EXISTS hotel_reservations_ref_idx ON hotel_reservations(channel_id, booking_ref) WHERE booking_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS hotel_reservations_dates_idx ON hotel_reservations(arrival, departure);
CREATE INDEX IF NOT EXISTS hotel_reservations_stay_idx ON hotel_reservations(stay_id);

CREATE TABLE IF NOT EXISTS hotel_reservation_events (
  id              serial PRIMARY KEY,
  reservation_id  integer NOT NULL REFERENCES hotel_reservations(id),
  event           text NOT NULL,
  detail          jsonb NOT NULL DEFAULT '{}'::jsonb,
  user_name       text NOT NULL,
  created_at      timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hotel_reservation_events_res_idx ON hotel_reservation_events(reservation_id, id);

CREATE TABLE IF NOT EXISTS hotel_room_blocks (
  id           serial PRIMARY KEY,
  table_id     integer NOT NULL REFERENCES cafe_tables(id),
  from_date    date NOT NULL,
  to_date      date NOT NULL,
  reason       text NOT NULL,
  created_by   text NOT NULL,
  created_at   timestamp NOT NULL DEFAULT now(),
  released_by  text,
  released_at  timestamp,
  CONSTRAINT hotel_room_blocks_dates_chk CHECK (to_date > from_date)
);

CREATE TABLE IF NOT EXISTS hotel_room_nights (
  id              serial PRIMARY KEY,
  table_id        integer NOT NULL REFERENCES cafe_tables(id),
  night           date NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('reservation','block')),
  reservation_id  integer REFERENCES hotel_reservations(id),
  block_id        integer REFERENCES hotel_room_blocks(id),
  rate            numeric(12,2),
  currency        text,
  includes_vat    boolean,
  CONSTRAINT hotel_room_nights_owner_chk CHECK ((kind = 'reservation' AND reservation_id IS NOT NULL AND block_id IS NULL) OR (kind = 'block' AND block_id IS NOT NULL AND reservation_id IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS hotel_room_nights_one_idx ON hotel_room_nights(table_id, night);
CREATE INDEX IF NOT EXISTS hotel_room_nights_res_idx ON hotel_room_nights(reservation_id);

-- ── the USD rate ──
CREATE TABLE IF NOT EXISTS fx_rates (
  id          serial PRIMARY KEY,
  currency    text NOT NULL,
  day         date NOT NULL,
  buy         numeric(12,4),
  sell        numeric(12,4) NOT NULL CHECK (sell > 0),
  source      text NOT NULL CHECK (source IN ('nrb','manual')),
  reason      text,
  entered_by  text,
  created_at  timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS fx_rates_one_idx ON fx_rates(currency, day);

-- ── insert-only histories ──
CREATE OR REPLACE FUNCTION hotel_history_insert_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'This history cannot be changed or deleted';
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS hotel_room_status_log_no_change ON hotel_room_status_log;
CREATE TRIGGER hotel_room_status_log_no_change BEFORE UPDATE OR DELETE ON hotel_room_status_log FOR EACH ROW EXECUTE FUNCTION hotel_history_insert_only();
DROP TRIGGER IF EXISTS hotel_reservation_events_no_change ON hotel_reservation_events;
CREATE TRIGGER hotel_reservation_events_no_change BEFORE UPDATE OR DELETE ON hotel_reservation_events FOR EACH ROW EXECUTE FUNCTION hotel_history_insert_only();

-- ── existing tables ──
ALTER TABLE room_stays ADD COLUMN IF NOT EXISTS reservation_id integer REFERENCES hotel_reservations(id);
ALTER TABLE hotel_settings ADD COLUMN IF NOT EXISTS check_in_time text NOT NULL DEFAULT '13:00';
ALTER TABLE hotel_settings ADD COLUMN IF NOT EXISTS check_out_time text NOT NULL DEFAULT '12:00';
ALTER TABLE hotel_settings ADD COLUMN IF NOT EXISTS clean_before_check_in boolean NOT NULL DEFAULT true;
ALTER TABLE hotel_settings ADD COLUMN IF NOT EXISTS sulimha_name text NOT NULL DEFAULT 'Sulimha Durbar';
ALTER TABLE hotel_settings ADD COLUMN IF NOT EXISTS sulimha_address text NOT NULL DEFAULT 'Sulimha-16, Pimbahal, Patan, Nepal';
ALTER TABLE hotel_settings ADD COLUMN IF NOT EXISTS sulimha_pan text;
ALTER TABLE hotel_settings ADD COLUMN IF NOT EXISTS sulimha_books_start date NOT NULL DEFAULT '2027-01-14';
ALTER TABLE hotel_settings ADD COLUMN IF NOT EXISTS room_charge_warn_days integer NOT NULL DEFAULT 7;
INSERT INTO hotel_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- ── seeds (owner, 2026-12-01) ──
INSERT INTO hotel_room_types (name, pax, sort_order) VALUES
  ('Heritage Twin', 2, 1), ('Heritage Queen Deluxe', 2, 2), ('Heritage Family Room', 3, 3),
  ('Heritage Deluxe Room (king)', 2, 4), ('Durbar Suite', 2, 5), ('Legendary Suite', 2, 6)
ON CONFLICT (name) DO NOTHING;

INSERT INTO hotel_rooms (table_id, room_type_id, status, status_by, status_at)
SELECT t.id, ty.id,
       CASE WHEN EXISTS (SELECT 1 FROM room_stays s WHERE s.table_id = t.id AND s.status = 'open') THEN 'occupied' ELSE 'ready' END,
       'migration 032', now()
FROM cafe_tables t
LEFT JOIN (VALUES ('103','Heritage Twin'), ('105','Heritage Twin'), ('106','Heritage Twin'), ('104','Heritage Queen Deluxe'),
                  ('201','Heritage Family Room'), ('203','Heritage Family Room'), ('303','Heritage Family Room'),
                  ('202','Heritage Deluxe Room (king)'), ('302','Heritage Deluxe Room (king)'),
                  ('301','Durbar Suite'), ('401','Durbar Suite'), ('402','Legendary Suite')) m(room, type) ON m.room = trim(t.name)
LEFT JOIN hotel_room_types ty ON ty.name = m.type
WHERE t.is_room
ON CONFLICT (table_id) DO NOTHING;

INSERT INTO hotel_room_status_log (table_id, from_status, to_status, reason, user_name)
SELECT r.table_id, NULL, r.status, 'starting status (migration 032)', 'migration 032'
FROM hotel_rooms r WHERE NOT EXISTS (SELECT 1 FROM hotel_room_status_log l WHERE l.table_id = r.table_id);

INSERT INTO hotel_channels (code, name, kind, collect_model) VALUES
  ('direct', 'Direct', 'direct', 'hotel_collects'), ('walk_in', 'Walk-in', 'walk_in', 'hotel_collects'),
  ('booking', 'Booking.com', 'ota', 'hotel_collects'), ('agoda', 'Agoda', 'ota', 'hotel_collects'),
  ('expedia', 'Expedia', 'ota', 'hotel_collects'), ('trip', 'Trip.com', 'ota', 'hotel_collects'),
  ('airbnb', 'Airbnb', 'ota', 'ota_collects')
ON CONFLICT (code) DO NOTHING;

-- ── the open-stay backfill (spec 4.2): a reservation and nights for every open stay that has none ──
INSERT INTO hotel_reservations (table_id, customer_id, channel_id, collect_model, arrival, departure, adults, children, breakfast_included, status, stay_id, notes, backfilled, created_by, created_at)
SELECT s.table_id, s.customer_id, (SELECT id FROM hotel_channels WHERE code = 'walk_in'), 'hotel_collects',
       s.check_in, GREATEST(s.check_out, s.check_in + 1), s.adults, s.children, s.breakfast_included, 'checked_in', s.id,
       'Opened before reservations existed (migration 032)', true, s.created_by, s.created_at
FROM room_stays s
WHERE s.status = 'open' AND s.reservation_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM hotel_reservations r WHERE r.stay_id = s.id);
UPDATE room_stays s SET reservation_id = r.id
FROM hotel_reservations r WHERE r.stay_id = s.id AND s.reservation_id IS NULL;
INSERT INTO hotel_room_nights (table_id, night, kind, reservation_id)
SELECT r.table_id, g.night::date, 'reservation', r.id
FROM hotel_reservations r
CROSS JOIN LATERAL generate_series(r.arrival, r.departure - 1, interval '1 day') AS g(night)
WHERE r.backfilled AND NOT EXISTS (SELECT 1 FROM hotel_room_nights n WHERE n.reservation_id = r.id)
ON CONFLICT (table_id, night) DO NOTHING;
INSERT INTO hotel_reservation_events (reservation_id, event, detail, user_name)
SELECT r.id, 'backfilled', jsonb_build_object('stayId', r.stay_id, 'arrival', r.arrival, 'departure', r.departure), 'migration 032'
FROM hotel_reservations r WHERE r.backfilled AND NOT EXISTS (SELECT 1 FROM hotel_reservation_events e WHERE e.reservation_id = r.id);

COMMIT;

-- Check afterwards:
--   SELECT ty.name, string_agg(trim(t.name), ', ' ORDER BY t.name) FROM hotel_rooms r JOIN cafe_tables t ON t.id = r.table_id
--     LEFT JOIN hotel_room_types ty ON ty.id = r.room_type_id GROUP BY ty.name ORDER BY ty.name;     -- 6 types, 12 rooms, no NULL type
--   SELECT status, count(*) FROM hotel_rooms GROUP BY status;                                       -- occupied = open stays; the rest ready
--   SELECT count(*) FROM room_stays WHERE status = 'open' AND reservation_id IS NULL;               -- 0
--   SELECT count(*) FROM hotel_reservations WHERE backfilled;                                       -- = the open stays
--   SELECT code, name, kind FROM hotel_channels ORDER BY id;                                        -- 7 rows
--   SELECT check_in_time, check_out_time, clean_before_check_in, sulimha_books_start FROM hotel_settings;   -- 13:00, 12:00, t, 2027-01-14
--   SELECT count(*) AS lines, sum(debit) AS dr, sum(credit) AS cr FROM journal_lines;               -- the same as before

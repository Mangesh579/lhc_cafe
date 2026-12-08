-- 046_ledger_books.sql
-- Hotel H2b slice 1 (owner, 2026-12-07; docs/specs/step10-hotel.md section 5): two businesses, two sets of books in one ledger.
-- Every ledger row gets a book: 'lhc' (Legendary House Cafe, all existing rows) or 'sulimha' (Sulimha Durbar, from slice 2).
--   ledger_books                         the two books (code, name); the business details stay where they are today
--   accounts.book                        Sulimha's accounts have S-prefixed codes (S1100, S4000...), LHC's never do
--   journal_entries.book                 every line's account belongs to its entry's book (checked by trigger)
--   posting_days, day_reopens            the day is per book: (book, day)
--   period_closes                        one closed month per book
--   ledger_settings.book                 one settings row per book: id 1 = lhc (as today), id 2 = sulimha (start date from
--                                        hotel_settings.sulimha_books_start, 2027-01-14; lock after 3 days; opening draft).
--                                        LHC's VAT and TDS columns are unused on the Sulimha row (its VAT switch is in hotel_settings).
--   opening_balance_lines, _log          per book
-- No Sulimha account, entry or day is created here (slice 2). Every existing row becomes 'lhc'; LHC's figures do not change.
-- The live database may lack the CHECK (id = 1) on ledger_settings and the day_reopens -> posting_days key (they are dropped
-- if present). Idempotent: safe to run twice.
-- Run on the server AFTER a backup, BEFORE deploy.sh and before pushing to main (root: feed the file with <):
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < /tmp/046.sql

BEGIN;

-- ── the books ──
CREATE TABLE IF NOT EXISTS ledger_books (
  code  text PRIMARY KEY CHECK (code IN ('lhc','sulimha')),
  name  text NOT NULL
);
INSERT INTO ledger_books (code, name) VALUES ('lhc', 'Legendary House Cafe & Barista Coffee School'), ('sulimha', 'Sulimha Durbar')
  ON CONFLICT (code) DO NOTHING;

-- ── accounts ──
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS book text NOT NULL DEFAULT 'lhc' REFERENCES ledger_books(code);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'accounts_book_code_chk') THEN
    ALTER TABLE accounts ADD CONSTRAINT accounts_book_code_chk CHECK ((book = 'sulimha') = (code LIKE 'S%'));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS accounts_book_idx ON accounts(book, code);
-- a header and its accounts are in the same book
CREATE OR REPLACE FUNCTION gl_account_parent_book() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.parent_code IS NOT NULL AND NOT EXISTS (SELECT 1 FROM accounts WHERE code = NEW.parent_code AND book = NEW.book) THEN
    RAISE EXCEPTION 'Account % (book %) cannot sit under % from another book.', NEW.code, NEW.book, NEW.parent_code;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS accounts_parent_book ON accounts;
CREATE TRIGGER accounts_parent_book BEFORE INSERT OR UPDATE OF parent_code, book ON accounts FOR EACH ROW EXECUTE FUNCTION gl_account_parent_book();

-- ── journal entries ──
ALTER TABLE journal_entries ADD COLUMN IF NOT EXISTS book text NOT NULL DEFAULT 'lhc' REFERENCES ledger_books(code);
-- one posting per document per book (slice 3 posts the same document in both books: the intercompany mirror)
DROP INDEX IF EXISTS journal_entries_source_idx;
CREATE UNIQUE INDEX journal_entries_source_idx ON journal_entries(book, source_type, source_id, revision) WHERE source_type IS NOT NULL AND kind IN ('post', 'opening');
CREATE INDEX IF NOT EXISTS journal_entries_book_date_idx ON journal_entries(book, entry_date);
-- a line may only use an account of its entry's book (and, as before, a postable and active one)
CREATE OR REPLACE FUNCTION gl_line_account() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE eb text; ab text;
BEGIN
  SELECT book INTO ab FROM accounts WHERE code = NEW.account_code AND is_postable AND active;
  IF ab IS NULL THEN
    RAISE EXCEPTION 'Account % cannot be posted to (a header, inactive or unknown account).', NEW.account_code;
  END IF;
  SELECT book INTO eb FROM journal_entries WHERE id = NEW.entry_id;
  IF eb IS DISTINCT FROM ab THEN
    RAISE EXCEPTION 'Account % is in the % book; journal entry % is in the % book.', NEW.account_code, ab, NEW.entry_id, eb;
  END IF;
  RETURN NEW;
END $$;

-- ── posting days and reopens: per book ──
ALTER TABLE posting_days ADD COLUMN IF NOT EXISTS book text NOT NULL DEFAULT 'lhc' REFERENCES ledger_books(code);
ALTER TABLE day_reopens ADD COLUMN IF NOT EXISTS book text NOT NULL DEFAULT 'lhc' REFERENCES ledger_books(code);
ALTER TABLE day_reopens DROP CONSTRAINT IF EXISTS day_reopens_day_fkey;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'posting_days_book_day_pkey') THEN
    ALTER TABLE posting_days DROP CONSTRAINT IF EXISTS posting_days_pkey;
    ALTER TABLE posting_days ADD CONSTRAINT posting_days_book_day_pkey PRIMARY KEY (book, day);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'day_reopens_book_day_fkey') THEN
    ALTER TABLE day_reopens ADD CONSTRAINT day_reopens_book_day_fkey FOREIGN KEY (book, day) REFERENCES posting_days(book, day);
  END IF;
END $$;
DROP INDEX IF EXISTS day_reopens_day_idx;
CREATE INDEX IF NOT EXISTS day_reopens_book_day_idx ON day_reopens(book, day);

-- ── month close: one closed month per book ──
ALTER TABLE period_closes ADD COLUMN IF NOT EXISTS book text NOT NULL DEFAULT 'lhc' REFERENCES ledger_books(code);
DROP INDEX IF EXISTS period_closes_one_closed_idx;
CREATE UNIQUE INDEX period_closes_one_closed_idx ON period_closes(book, bs_year, bs_month) WHERE status = 'closed';
DROP INDEX IF EXISTS period_closes_month_idx;
CREATE INDEX IF NOT EXISTS period_closes_book_month_idx ON period_closes(book, bs_year, bs_month);

-- ── settings: one row per book ──
ALTER TABLE ledger_settings ADD COLUMN IF NOT EXISTS book text NOT NULL DEFAULT 'lhc' REFERENCES ledger_books(code);
ALTER TABLE ledger_settings DROP CONSTRAINT IF EXISTS ledger_settings_id_check;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ledger_settings_book_row_chk') THEN
    ALTER TABLE ledger_settings ADD CONSTRAINT ledger_settings_book_row_chk CHECK ((id = 1 AND book = 'lhc') OR (id = 2 AND book = 'sulimha'));
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS ledger_settings_book_idx ON ledger_settings(book);
INSERT INTO ledger_settings (id, book, start_date, lock_after_days, opening_status, updated_by, updated_at)
  SELECT 2, 'sulimha', COALESCE((SELECT sulimha_books_start FROM hotel_settings WHERE id = 1), DATE '2027-01-14'), 3, 'draft', 'migration 046', now()
  ON CONFLICT (id) DO NOTHING;

-- ── opening balances: per book ──
ALTER TABLE opening_balance_lines ADD COLUMN IF NOT EXISTS book text NOT NULL DEFAULT 'lhc' REFERENCES ledger_books(code);
ALTER TABLE opening_balance_log ADD COLUMN IF NOT EXISTS book text NOT NULL DEFAULT 'lhc' REFERENCES ledger_books(code);
CREATE INDEX IF NOT EXISTS opening_balance_lines_book_idx ON opening_balance_lines(book);

COMMIT;

-- Checks (read-only):
--   SELECT book, count(*) FROM accounts GROUP BY 1;                       -- lhc only (Sulimha's chart comes with slice 2)
--   SELECT book, count(*) FROM journal_entries GROUP BY 1;                -- lhc only (or no row yet)
--   SELECT id, book, start_date, lock_after_days, opening_status FROM ledger_settings ORDER BY id;   -- 1 lhc ... | 2 sulimha 2027-01-14 3 draft
--   SELECT conname FROM pg_constraint WHERE conname IN ('posting_days_book_day_pkey','day_reopens_book_day_fkey','accounts_book_code_chk');  -- 3 rows

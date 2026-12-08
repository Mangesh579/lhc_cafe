-- 047_sulimha_chart.sql
-- Hotel H2b slice 2 (owner, 2026-12-07; docs/specs/step10-hotel.md 5.2, 6.1, 6.4; the chart for the accountant's review is
-- docs/specs/sulimha-chart.md). Sulimha Durbar's chart of accounts in its own book, and what its posting needs. Nothing posts
-- until the accountant approves the chart (ledger_settings.chart_approved_*) and the books start (2027-01-14).
--   accounts (book sulimha)            the S-chart: headers (groups) and postable accounts; Sulimha's chart only
--   journal_lines.channel_id           the OTA / agency sub-ledger (S1310 receivable, S2150 commission payable)
--   opening_balance_lines.channel_id   the same for the opening balances (as at 2027-01-13)
--   ledger_settings.chart_approved_*   the accountant's approval of a book's chart; Sulimha's posting refuses until it is set
--   hotel_device_settlements           Sulimha's four devices (Nabil / HBL POS, Nabil / HBL QR): a day's takings settled to its
--                                      bank, less the fee (Dr bank + S7000 / Cr S125x or S127x); void only, with a reason
--   hotel_cash_counts                  the front-desk cash box counted at the end of a day; a difference posts to S7050
--   account_change_requests            the chart is editable (Hotel > Accounts): adding or renaming applies at once (audit log);
--                                      moving an account to another group or deactivating it waits here for the accountant's
--                                      approval (never by the person who asked); insert, then decided once
-- LHC's chart, entries and settings are not touched. Only adds. Idempotent: safe to run twice.
-- Run on the server AFTER a backup, AFTER 046, BEFORE deploy.sh (root: feed the file with <):
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < /tmp/047.sql

BEGIN;

-- ── Sulimha's chart: headers are groups (not postable); every postable account sits under one ──
INSERT INTO accounts (code, book, name, type, normal_side, parent_code, is_header, is_postable, active, sort_order, created_by) VALUES
  ('S1000','sulimha','Assets','asset','debit',NULL,true,false,true,1000,'migration 047'),
  ('S2000','sulimha','Liabilities','liability','credit',NULL,true,false,true,2000,'migration 047'),
  ('S3999','sulimha','Equity','equity','credit',NULL,true,false,true,2999,'migration 047'),
  ('S4999','sulimha','Income','income','credit',NULL,true,false,true,3999,'migration 047'),
  ('S5999','sulimha','Expenses','expense','debit',NULL,true,false,true,4999,'migration 047')
ON CONFLICT (code) DO NOTHING;
INSERT INTO accounts (code, book, name, type, normal_side, parent_code, is_header, is_postable, active, sort_order, created_by) VALUES
  -- groups under Assets and Liabilities (Tally style)
  ('S1050','sulimha','Cash and bank','asset','debit','S1000',true,false,true,1050,'migration 047'),
  ('S1240','sulimha','Card and QR receivables','asset','debit','S1000',true,false,true,1240,'migration 047'),
  ('S1290','sulimha','Receivables','asset','debit','S1000',true,false,true,1290,'migration 047'),
  ('S1440','sulimha','Taxes recoverable','asset','debit','S1000',true,false,true,1440,'migration 047'),
  ('S1590','sulimha','Fixed assets','asset','debit','S1000',true,false,true,1590,'migration 047'),
  ('S2090','sulimha','Payables','liability','credit','S2000',true,false,true,2090,'migration 047'),
  ('S2190','sulimha','Duties and taxes','liability','credit','S2000',true,false,true,2190,'migration 047'),
  ('S2290','sulimha','Staff','liability','credit','S2000',true,false,true,2290,'migration 047'),
  ('S2350','sulimha','Advances received','liability','credit','S2000',true,false,true,2350,'migration 047'),
  ('S2390','sulimha','Due to LHC (intercompany)','liability','credit','S2000',true,false,true,2390,'migration 047')
ON CONFLICT (code) DO NOTHING;
INSERT INTO accounts (code, book, name, type, normal_side, parent_code, is_header, is_postable, active, sort_order, created_by) VALUES
  ('S1100','sulimha','Cash - front desk','asset','debit','S1050',false,true,true,1100,'migration 047'),
  ('S1200','sulimha','Bank - Sulimha Nabil','asset','debit','S1050',false,true,true,1200,'migration 047'),
  ('S1210','sulimha','Bank - Sulimha HBL','asset','debit','S1050',false,true,true,1210,'migration 047'),
  ('S1250','sulimha','Card receivable - Sulimha Nabil POS','asset','debit','S1240',false,true,true,1250,'migration 047'),
  ('S1260','sulimha','Card receivable - Sulimha HBL POS','asset','debit','S1240',false,true,true,1260,'migration 047'),
  ('S1270','sulimha','QR receivable - Sulimha Nabil QR','asset','debit','S1240',false,true,true,1270,'migration 047'),
  ('S1275','sulimha','QR receivable - Sulimha HBL QR','asset','debit','S1240',false,true,true,1275,'migration 047'),
  ('S1300','sulimha','Guests receivable','asset','debit','S1290',false,true,true,1300,'migration 047'),
  ('S1310','sulimha','OTA and agency receivable','asset','debit','S1290',false,true,true,1310,'migration 047'),
  ('S1320','sulimha','Accrued room revenue (nights slept, not invoiced)','asset','debit','S1290',false,true,true,1320,'migration 047'),
  ('S1450','sulimha','Input VAT','asset','debit','S1440',false,true,true,1450,'migration 047'),
  ('S1600','sulimha','Fixed assets','asset','debit','S1590',false,true,true,1600,'migration 047'),
  ('S2100','sulimha','Payables (suppliers)','liability','credit','S2090',false,true,true,2100,'migration 047'),
  ('S2150','sulimha','Commission payable (OTAs and agencies)','liability','credit','S2090',false,true,true,2150,'migration 047'),
  ('S2160','sulimha','Due to a third party (commission paid on their card)','liability','credit','S2090',false,true,true,2160,'migration 047'),
  ('S2200','sulimha','Output VAT payable','liability','credit','S2190',false,true,true,2200,'migration 047'),
  ('S2250','sulimha','TDS payable','liability','credit','S2190',false,true,true,2250,'migration 047'),
  ('S2300','sulimha','Salary payable','liability','credit','S2290',false,true,true,2300,'migration 047'),
  ('S2360','sulimha','Advance deposits','liability','credit','S2350',false,true,true,2360,'migration 047'),
  ('S2400','sulimha','Payable to LHC','liability','credit','S2390',false,true,true,2400,'migration 047'),
  ('S2410','sulimha','Collected for LHC (cafe card money)','liability','credit','S2390',false,true,true,2410,'migration 047'),
  ('S3000','sulimha','Owner''s capital','equity','credit','S3999',false,true,true,3000,'migration 047'),
  ('S3050','sulimha','Opening balance equity','equity','credit','S3999',false,true,true,3050,'migration 047'),
  ('S3100','sulimha','Drawings (owner''s)','equity','debit','S3999',false,true,true,3100,'migration 047'),
  ('S3200','sulimha','Retained earnings','equity','credit','S3999',false,true,true,3200,'migration 047'),
  ('S4000','sulimha','Room revenue','income','credit','S4999',false,true,true,4000,'migration 047'),
  ('S4100','sulimha','Other hotel income (pickup, laundry, extra bed, late check-out)','income','credit','S4999',false,true,true,4100,'migration 047'),
  ('S4150','sulimha','Deposits kept (cancellations and no-shows)','income','credit','S4999',false,true,true,4150,'migration 047'),
  ('S4200','sulimha','Damages recovered','income','credit','S4999',false,true,true,4200,'migration 047'),
  ('S4300','sulimha','Cafe charges recovered (re-billed to guests)','income','credit','S4999',false,true,true,4300,'migration 047'),
  ('S4900','sulimha','Room returns (credit notes)','income','debit','S4999',false,true,true,4900,'migration 047'),
  ('S4950','sulimha','Discounts allowed','income','debit','S4999',false,true,true,4950,'migration 047'),
  ('S5100','sulimha','Breakfast cost (from LHC)','expense','debit','S5999',false,true,true,5100,'migration 047'),
  ('S5110','sulimha','Cafe charges re-billed (from LHC)','expense','debit','S5999',false,true,true,5110,'migration 047'),
  ('S6000','sulimha','Salaries','expense','debit','S5999',false,true,true,6000,'migration 047'),
  ('S6900','sulimha','OTA and agency commission','expense','debit','S5999',false,true,true,6900,'migration 047'),
  ('S7000','sulimha','Bank and card charges','expense','debit','S5999',false,true,true,7000,'migration 047'),
  ('S7050','sulimha','Cash short/over','expense','debit','S5999',false,true,true,7050,'migration 047'),
  ('S7200','sulimha','Exchange difference (gain or loss)','expense','debit','S5999',false,true,true,7200,'migration 047')
ON CONFLICT (code) DO NOTHING;

-- ── the OTA / agency sub-ledger ──
ALTER TABLE journal_lines ADD COLUMN IF NOT EXISTS channel_id integer REFERENCES hotel_channels(id);
ALTER TABLE opening_balance_lines ADD COLUMN IF NOT EXISTS channel_id integer REFERENCES hotel_channels(id);
CREATE INDEX IF NOT EXISTS journal_lines_channel_idx ON journal_lines(channel_id) WHERE channel_id IS NOT NULL;

-- ── the accountant approves a book's chart before its posting starts ──
ALTER TABLE ledger_settings ADD COLUMN IF NOT EXISTS chart_approved_by text;
ALTER TABLE ledger_settings ADD COLUMN IF NOT EXISTS chart_approved_at timestamp;

-- ── Sulimha's four devices settled to its bank ──
CREATE TABLE IF NOT EXISTS hotel_device_settlements (
  id             serial PRIMARY KEY,
  settlement_no  text,
  device         text NOT NULL CHECK (device IN ('nabil_pos','hbl_pos','nabil_qr','hbl_qr')),
  sales_day      date NOT NULL,                        -- the day the money was taken on the device
  gross          numeric(12,2) NOT NULL CHECK (gross > 0),   -- the day's takings on the device, as recorded
  fee            numeric(12,2) NOT NULL DEFAULT 0 CHECK (fee >= 0 AND fee < gross),
  net_received   numeric(12,2) NOT NULL CHECK (net_received > 0),
  bank           text NOT NULL CHECK (bank IN ('nabil','hbl')),
  received_day   date NOT NULL,
  reference      text,
  status         text NOT NULL DEFAULT 'active' CHECK (status IN ('active','void')),
  void_reason    text,
  voided_by      text,
  voided_at      timestamp,
  created_by     text NOT NULL,
  created_at     timestamp NOT NULL DEFAULT now(),
  CONSTRAINT hotel_device_settlements_sum_chk CHECK (net_received + fee = gross),
  CONSTRAINT hotel_device_settlements_void_chk CHECK (status = 'active' OR void_reason IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS hotel_device_settlements_one_idx ON hotel_device_settlements(device, sales_day) WHERE status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS hotel_device_settlements_no_idx ON hotel_device_settlements(settlement_no) WHERE settlement_no IS NOT NULL;
DROP TRIGGER IF EXISTS hotel_device_settlements_void_only ON hotel_device_settlements;
CREATE TRIGGER hotel_device_settlements_void_only BEFORE UPDATE OR DELETE ON hotel_device_settlements
  FOR EACH ROW EXECUTE FUNCTION hotel_settlement_void_only();   -- from 045: only active -> void, nothing else changes

-- ── the front-desk cash box counted at the end of a day ──
CREATE TABLE IF NOT EXISTS hotel_cash_counts (
  id          serial PRIMARY KEY,
  day         date NOT NULL,
  expected    numeric(12,2) NOT NULL,                  -- the book's S1100 at the end of the day, when counted
  counted     numeric(12,2) NOT NULL CHECK (counted >= 0),
  difference  numeric(12,2) NOT NULL,                  -- counted less expected: short (negative) or over; posts to S7050
  note        text,
  status      text NOT NULL DEFAULT 'active' CHECK (status IN ('active','void')),
  void_reason text,
  voided_by   text,
  voided_at   timestamp,
  counted_by  text NOT NULL,
  counted_at  timestamp NOT NULL DEFAULT now(),
  CONSTRAINT hotel_cash_counts_diff_chk CHECK (difference = counted - expected),
  CONSTRAINT hotel_cash_counts_void_chk CHECK (status = 'active' OR void_reason IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS hotel_cash_counts_one_idx ON hotel_cash_counts(day) WHERE status = 'active';
DROP TRIGGER IF EXISTS hotel_cash_counts_void_only ON hotel_cash_counts;
CREATE TRIGGER hotel_cash_counts_void_only BEFORE UPDATE OR DELETE ON hotel_cash_counts
  FOR EACH ROW EXECUTE FUNCTION hotel_settlement_void_only();

-- ── chart changes that need the accountant's approval (owner, 2026-12-07): a move to another group, a deactivation ──
CREATE TABLE IF NOT EXISTS account_change_requests (
  id            serial PRIMARY KEY,
  book          text NOT NULL REFERENCES ledger_books(code),
  account_code  text NOT NULL REFERENCES accounts(code),
  kind          text NOT NULL CHECK (kind IN ('move','deactivate')),
  old_parent    text,
  new_parent    text,
  reason        text NOT NULL CHECK (length(trim(reason)) > 0),
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  requested_by  text NOT NULL,
  requested_at  timestamp NOT NULL DEFAULT now(),
  decided_by    text,
  decided_at    timestamp,
  decision_note text,
  CONSTRAINT account_change_requests_move_chk CHECK (kind <> 'move' OR new_parent IS NOT NULL),
  CONSTRAINT account_change_requests_decided_chk CHECK (status = 'pending' OR (decided_by IS NOT NULL AND decided_at IS NOT NULL)),
  CONSTRAINT account_change_requests_not_self_chk CHECK (decided_by IS NULL OR decided_by <> requested_by)
);
CREATE UNIQUE INDEX IF NOT EXISTS account_change_requests_one_pending_idx ON account_change_requests(account_code) WHERE status = 'pending';
-- decided once: only pending -> approved / rejected / cancelled, and only the decision fields change
CREATE OR REPLACE FUNCTION account_change_request_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE d text[] := ARRAY['status','decided_by','decided_at','decision_note'];
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'chart change requests are never deleted'; END IF;
  IF OLD.status <> 'pending' OR NEW.status = 'pending' OR (to_jsonb(NEW) - d) <> (to_jsonb(OLD) - d) THEN
    RAISE EXCEPTION 'a chart change request is decided once; nothing else changes';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS account_change_requests_guard ON account_change_requests;
CREATE TRIGGER account_change_requests_guard BEFORE UPDATE OR DELETE ON account_change_requests FOR EACH ROW EXECUTE FUNCTION account_change_request_guard();

-- ── prints of a device settlement ──
ALTER TABLE hotel_print_log DROP CONSTRAINT IF EXISTS hotel_print_log_doc_type_check;
ALTER TABLE hotel_print_log ADD CONSTRAINT hotel_print_log_doc_type_check
  CHECK (doc_type IN ('invoice','credit_note','receipt','statement','settlement','commission_payment','device_settlement'));

COMMIT;

-- Checks (read-only):
--   SELECT count(*) FILTER (WHERE is_header) AS groups, count(*) FILTER (WHERE NOT is_header) AS accounts FROM accounts WHERE book = 'sulimha';  -- 15 | 39
--   SELECT count(*) FROM accounts WHERE book = 'lhc' AND created_by = 'migration 047';   -- 0
--   SELECT book, chart_approved_by FROM ledger_settings ORDER BY id;                     -- lhc | (empty), sulimha | (empty)
--   SELECT count(*) FROM hotel_device_settlements;  SELECT count(*) FROM hotel_cash_counts;  SELECT count(*) FROM account_change_requests;   -- 0, 0, 0

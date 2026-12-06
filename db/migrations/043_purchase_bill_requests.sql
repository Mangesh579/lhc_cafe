-- 043_purchase_bill_requests.sql
-- The head chef and the head barista may enter a purchase bill (owner, 2026-12-06), but nothing changes until the admin, the
-- accountant or a supervisor approves it: no stock, no supplier balance, no expense, no drawer, no ledger.
--   purchase_bill_requests   one row per bill entered for approval: the form as typed (body), its supplier, bill number and
--                            total for the list, and the decision (approved with the purchase bill made, rejected or
--                            cancelled with a reason). On approval the bill is posted exactly as it is posted today.
-- Only adds. Idempotent: safe to run twice.
-- Run on the server AFTER a backup and AFTER 042, BEFORE deploy.sh (root: feed the file with <):
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < /tmp/043.sql

BEGIN;

CREATE TABLE IF NOT EXISTS purchase_bill_requests (
  id serial PRIMARY KEY,
  body jsonb NOT NULL,
  supplier_id integer NOT NULL,
  pan text NOT NULL,
  bill_number text NOT NULL,
  bill_number_key text NOT NULL,
  bill_date date NOT NULL,
  total numeric(12, 2) NOT NULL,
  department text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  submitted_by text NOT NULL,
  submitted_at timestamp NOT NULL DEFAULT now(),
  decided_by text,
  decided_at timestamp,
  decision_reason text,
  bill_id integer
);
CREATE INDEX IF NOT EXISTS purchase_bill_requests_pending_idx ON purchase_bill_requests (submitted_at) WHERE status = 'pending';
-- the same bill cannot wait twice
CREATE UNIQUE INDEX IF NOT EXISTS purchase_bill_requests_one_pending_idx ON purchase_bill_requests (pan, bill_number_key) WHERE status = 'pending';

COMMIT;

-- Checks (read-only):
--   SELECT count(*) FROM purchase_bill_requests;   -- 0

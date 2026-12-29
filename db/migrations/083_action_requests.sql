-- 083_action_requests.sql (fix-refund-twice, owner's brief 2026-12-29): a money action that arrives twice counts once.
-- action_requests: one row per request number the web sends with a refund, credit note, debit note, receipt, supplier payment,
-- TDS or SSF deposit, petty cash payout, cash movement, expense, hotel deposit or refund, school refund or table move.
--   (action, request_id) is unique, so a number counts once per action. The row is written in the action's own transaction:
--   it exists only when the money moved. response keeps the first answer, which a repeat gets back (lib/requestOnce.ts).
-- An older till sends no number and writes no row here.
-- A technical table like order_requests, not a tax record: no row history and no TRUNCATE guard, so the IRD pack's counts stay
-- 29 / 32, and it needs nothing in db/roles/app_role.sql (not a protected table): a table made by postgres is usable by the
-- app role at once through its default privileges. Rows older than 30 days are cleared by the API.
-- Stored values of existing rows are not changed.
--
-- Run (after a backup, BEFORE ./deploy.sh: the new API writes this table):
--   sudo -u postgres psql cafenexus -X -v ON_ERROR_STOP=1 < /mnt/e/lhc_cafe/db/migrations/083_action_requests.sql
-- Independent of 080, 081 and 082. Idempotent: a second run changes nothing.
-- Proof (read-only). Expected: 0 on the first run; then 1; then t|t|t|t (when the app role exists):
--   SELECT count(*) FROM action_requests;
--   SELECT count(*) FROM pg_indexes WHERE tablename = 'action_requests' AND indexname = 'action_requests_action_request_idx';
--   SELECT has_table_privilege('sulimhadesk_app', 'action_requests', 'SELECT'), has_table_privilege('sulimhadesk_app', 'action_requests', 'INSERT'),
--          has_table_privilege('sulimhadesk_app', 'action_requests', 'UPDATE'), has_table_privilege('sulimhadesk_app', 'action_requests', 'DELETE');
-- Undo (only after going back to the API before this build):
--   DROP TABLE IF EXISTS action_requests;

SET lock_timeout = '5s';

BEGIN;
CREATE TABLE IF NOT EXISTS action_requests (
  id           serial PRIMARY KEY,
  action       text NOT NULL,
  request_id   text NOT NULL,
  fingerprint  text NOT NULL,
  username     text NOT NULL,
  status       integer,
  response     jsonb,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS action_requests_action_request_idx ON action_requests(action, request_id);
CREATE INDEX IF NOT EXISTS action_requests_created_idx ON action_requests(created_at);
COMMIT;

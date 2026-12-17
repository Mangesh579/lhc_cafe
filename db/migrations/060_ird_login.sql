-- 060_ird_login.sql
-- Build 5 / B5 Part D, 2026-12-17 (procedure 7 क (2), 9 क). A read-only login for an IRD officer: the role "ird" (fixed in the
-- API, lib/ird.ts: Sulimha's registers, its audit trail, the Data export and Help, nothing else, no writes) and this table with
-- the login's optional last day (a Nepal day; after it the sign-in is refused; NULL = no end). Every change of it is in
-- audit_log (user_created / user_changed). The users table is not changed: the café's logins never read this table.
--
-- Idempotent. Run on the server AFTER a backup, after 059, BEFORE deploy.sh (root: feed it with <):
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < /mnt/e/lhc_cafe/db/migrations/060_ird_login.sql
-- If the API is deployed before this runs, only an IRD login fails (it cannot be created or sign in); every other login works.
-- Undo (remove the IRD logins in Users first):
--   DROP TABLE ird_logins;
BEGIN;

CREATE TABLE IF NOT EXISTS ird_logins (
  user_id     integer PRIMARY KEY REFERENCES users(id),
  expires_on  date,
  updated_by  text,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

COMMIT;

-- Checks (read-only):
--   SELECT to_regclass('ird_logins');           -- ird_logins
--   SELECT count(*) FROM ird_logins;            -- 0 until the admin adds an IRD login

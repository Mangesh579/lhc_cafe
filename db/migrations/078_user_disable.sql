-- 078_user_disable.sql (user-disable, owner's brief 2026-12-26; branch user-disable): a real Disable and Enable for a login.
-- users.disabled_at / users.disabled_by: set by Users > Disable (the admin), cleared by Enable. A disabled login cannot sign
-- in and its sessions stop at their next request; its role, password, shifts, attendance and every record of it stay.
-- Who disabled or enabled whom and when is in audit_log (user_disabled, user_enabled; insert-only already), shown in
-- Users > Activity. No new table, so db/roles/app_role.sql does not change (still 28 protected tables) and the IRD pack's
-- counts stay 28 / 31. users gets no row history on purpose: it would copy the password hashes into row_history.
-- Stored values of existing rows are not changed: every login has disabled_at NULL (an old "disabled" role from Delete stays).
--
-- Run (after a backup, BEFORE ./deploy.sh: the new API reads users.disabled_at on every sign-in and every request, so
-- deploying first would refuse every login until this runs):
--   sudo -u postgres psql cafenexus -X -v ON_ERROR_STOP=1 < /mnt/e/lhc_cafe/db/migrations/078_user_disable.sql
-- Independent of 077. Idempotent: a second run changes nothing.
-- Proof (read-only). Expected: 2; then 0:
--   SELECT count(*) FROM information_schema.columns WHERE table_name = 'users' AND column_name IN ('disabled_at', 'disabled_by');
--   SELECT count(*) FROM users WHERE disabled_at IS NOT NULL;
-- Undo (only while no login is disabled with Disable):
--   ALTER TABLE users DROP COLUMN IF EXISTS disabled_by, DROP COLUMN IF EXISTS disabled_at;

SET lock_timeout = '5s';

BEGIN;
ALTER TABLE users ADD COLUMN IF NOT EXISTS disabled_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS disabled_by text;
COMMIT;

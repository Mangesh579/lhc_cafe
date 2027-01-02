# The API's own database role (Build 4, procedure 6 ख)

Today the API connects as `postgres`, the superuser. A superuser, or a table's owner, can switch off every protection the database has:
- `ALTER TABLE … DISABLE TRIGGER`;
- `DROP TRIGGER`;
- `SET session_replication_role = replica`.

The tested table is in [procedure-compliance.md](procedure-compliance.md), row 6 ख.

The fix is a role for the API that owns nothing and is not a superuser: `sulimhadesk_app`, made by [db/roles/app_role.sql](../../db/roles/app_role.sql). It can read and write what the app needs. It cannot TRUNCATE, change or drop a trigger, drop a table, or change an insert-only row.

**Who keeps using `postgres`:**
- backups (`backups.sh`, `backup-requests.sh`);
- migrations (`sudo -u postgres psql … < file`);
- restore tests (`rehearsal.sh`);
- `reset.sh` when it builds the demo's tables.

Nothing in those scripts changes, apart from the `DEMO_OWNER_URL` step for `reset.sh` below.

**Order:** the demo first. Production follows only after the demo has worked for a few days.

Never print, paste or log the password. The steps below read it with `read -rs`, and it goes only into the env file (`chmod 600`).

## 0. Before you start (WSL, as root)

```bash
cd /mnt/e/lhc_cafe
git status                                   # clean
git branch --show-current                    # main (with Build 4 merged and its migrations 056-058 run)
sudo -u postgres psql -XAtc "SHOW log_statement"   # none   (so the password line below is never written to the server log)
sudo -u postgres psql -XAtc "SHOW password_encryption"   # scram-sha-256
```

If `log_statement` is `ddl` or `all`, stop. Set it back to `none` first, because the role's password would otherwise go into the PostgreSQL log.

## 1. Create the role and its password (once for the whole server)

The role is shared by every database on the server. Its grants are given per database.

```bash
APP_PW="$(openssl rand -hex 24)"             # 48 hex characters: nothing to escape in a URL
sudo -u postgres psql sulimhadesk_demo -X -q -v ON_ERROR_STOP=1 -v app_password="$APP_PW" < db/roles/app_role.sql
#   sulimhadesk_app: grants applied in sulimhadesk_demo, 32 protected tables
#   sulimhadesk_app: password set
sudo -u postgres psql -XAtc "SELECT rolsuper, rolcreatedb, rolcreaterole FROM pg_roles WHERE rolname = 'sulimhadesk_app'"   # f|f|f
sudo -u postgres psql sulimhadesk_demo -XAtc "SELECT count(*) FROM pg_tables WHERE tableowner = 'sulimhadesk_app'"   # 0
```

## 2. The demo uses the role

Keep the demo's old URL (the `postgres` one), because `reset.sh` needs it. Then put the new URL in the demo's env file. Write the URL from the variable, so the password is never typed or shown:

```bash
cp /mnt/e/sulimhadesk_demo/.env /root/sulimhadesk_demo.env.before_app_role      # the way back
chmod 600 /root/sulimhadesk_demo.env.before_app_role
sed -i "s#^DATABASE_URL=.*#DATABASE_URL=postgres://sulimhadesk_app:${APP_PW}@localhost:5432/sulimhadesk_demo#" /mnt/e/sulimhadesk_demo/.env
unset APP_PW
grep -c '^DATABASE_URL=postgres://sulimhadesk_app:' /mnt/e/sulimhadesk_demo/.env  # 1
chmod 600 /mnt/e/sulimhadesk_demo/.env
```

Restart the demo cleanly. A restart with `--update-env` would keep old variables:

```bash
cd /mnt/e/lhc_cafe/artifacts/api-server
pm2 delete sulimhadesk-demo-api
env -i PATH="$PATH" HOME="$HOME" bash -c 'set -a; . /mnt/e/sulimhadesk_demo/.env; set +a; exec pm2 start dist/index.mjs --name sulimhadesk-demo-api --node-args="--enable-source-maps"'
pm2 save
curl -s localhost:3100/api/healthz           # {"status":"ok","demo":true}
sudo -u postgres psql -XAtc "SELECT usename, count(*) FROM pg_stat_activity WHERE datname = 'sulimhadesk_demo' GROUP BY 1"   # sulimhadesk_app|n (no postgres line from the API)
```

## 3. Test the demo

1. **Sign in.** Sign in to the demo as the admin. Open Hotel > Today, make a booking, issue its bill and print it.
2. **The button test.** On the Owner page, open the Backups card and press **Back up now**. Within a minute it should say "Done". The backup itself runs as root and `postgres`, not as the app.
3. **Fill it again with `reset.sh`.** It now needs the owner's URL in the shell, never in the env file:

   ```bash
   cd /mnt/e/lhc_cafe
   read -rs -p "postgres URL of sulimhadesk_demo (the old DATABASE_URL): " DEMO_OWNER_URL; echo; export DEMO_OWNER_URL
   read -rs -p "Demo admin password: " DEMO_ADMIN_PASSWORD; echo; export DEMO_ADMIN_PASSWORD
   DEMO_ENV=/mnt/e/sulimhadesk_demo/.env bash scripts/demo/reset.sh
   #   … "grants for sulimhadesk_app (db/roles/app_role.sql, the password untouched)" … "done: sign in as demo_admin"
   unset DEMO_OWNER_URL DEMO_ADMIN_PASSWORD
   sudo -u postgres psql sulimhadesk_demo -XAtc "SELECT count(*) FROM pg_tables WHERE tableowner <> 'postgres' AND schemaname = 'public'"   # 0
   ```

4. **Check the protection.** As the app role, a change to an invoice must be refused. This reads the password from the env file and never shows it:

   ```bash
   psql "$(grep '^DATABASE_URL=' /mnt/e/sulimhadesk_demo/.env | cut -d= -f2-)" -XAtc "TRUNCATE hotel_invoices"          # ERROR: permission denied for table hotel_invoices
   psql "$(grep '^DATABASE_URL=' /mnt/e/sulimhadesk_demo/.env | cut -d= -f2-)" -XAtc "ALTER TABLE hotel_invoices DISABLE TRIGGER ALL"   # ERROR: must be owner of table hotel_invoices
   ```

5. **Watch the log.** Look in `pm2 logs sulimhadesk-demo-api --lines 200` for "permission denied" for a few days. There should be none.

## 4. Production (only after the demo has run cleanly for a few days)

Same steps, against `cafenexus`, at a quiet hour, after a backup:

```bash
cd /mnt/e/lhc_cafe
sudo -u postgres pg_dump -Fc cafenexus > /root/cafenexus_before_app_role_$(date +%Y%m%d_%H%M).dump
ls -lh /root/cafenexus_before_app_role_*.dump                   # not 0 bytes
sudo -u postgres psql cafenexus -X -q -v ON_ERROR_STOP=1 < db/roles/app_role.sql
#   sulimhadesk_app: grants applied in cafenexus, 32 protected tables   (the password from step 1 is kept)
cp artifacts/api-server/.env /root/cafenexus.env.before_app_role && chmod 600 /root/cafenexus.env.before_app_role
read -rs -p "sulimhadesk_app password (the one in the demo's .env): " APP_PW; echo
sed -i "s#^DATABASE_URL=.*#DATABASE_URL=postgres://sulimhadesk_app:${APP_PW}@localhost:5432/cafenexus#" artifacts/api-server/.env
unset APP_PW
(set -a; . artifacts/api-server/.env; set +a; pm2 restart cafe-nexus-api --update-env)   # only DATABASE_URL changes
curl -s localhost:3000/api/healthz                               # "demo":false
sudo -u postgres psql -XAtc "SELECT usename, count(*) FROM pg_stat_activity WHERE datname = 'cafenexus' GROUP BY 1"    # sulimhadesk_app|n
```

Then take one café bill and one hotel bill, and press Back up now once.

## After every later migration

A migration adds tables as `postgres`. The default privileges let the app use them at once. The protected-table rules come from the lists inside `sulimhadesk_app_grants()`, and that function is **stored in the database as it was the last time db/roles/app_role.sql was run**. Running only the function keeps the old lists: in Build 17 production printed 19 protected tables instead of 24, because 069 and 070 had added names to the file but the database still held the older function.

So, once per database, after the migration:

1. **When db/roles/app_role.sql changed in this build** (the build's server steps say so, with the new count): re-run the file itself, **without** `-v app_password` (the password stays as it is). That replaces the function with the new lists and applies them.
2. **Then the function** (when the file did not change, this is the only step). It prints the count, which must equal the one the build gives.

```bash
cd /mnt/e/lhc_cafe        # after git pull, so the file is this build's
# 1. only when app_role.sql changed in this build:
sudo -u postgres psql cafenexus -X -q -v ON_ERROR_STOP=1 < db/roles/app_role.sql          # sulimhadesk_app: grants applied in cafenexus, <n> protected tables
sudo -u postgres psql sulimhadesk_demo -X -q -v ON_ERROR_STOP=1 < db/roles/app_role.sql   # the demo, the same <n>
# 2. always:
sudo -u postgres psql cafenexus -XAtc "SELECT sulimhadesk_app_grants()"          # sulimhadesk_app: grants applied in cafenexus, <n> protected tables
sudo -u postgres psql sulimhadesk_demo -XAtc "SELECT sulimhadesk_app_grants()"   # the demo (reset.sh does it by itself)
```

The count today is **32** (19 insert-only, 12 never deleted, row_history; since 080 sulimha_vat_filings is void-only, so it moved from the first group to the second; 074 added accounting_choices, 076 purchase_bill_corrections, 077 help_ticket_events (insert-only) and help_tickets (never deleted), 079 order_discounts (insert-only), 081 accountant_questions (never deleted), 085 reprint_requests and 086 payment_method_changes (insert-only)). A lower number means the database holds an older function: re-run the file.

Each build's server steps list app_role.sql explicitly when it changed, with the expected count; when they do not list it, it did not change. The test `appRoleList.test.ts` fails when a table the schema overview marks insert-only, void-only, status-only or never deleted is missing from the file's lists (LHC's own protected tables, bill_print_logs, card_refunds, journal_entries, journal_lines and stay_events, keep ordinary rights on purpose: F3 is a later build), so a new protected table cannot be forgotten in the file.

## The way back

Put the old URL back and restart. Nothing in the database has to change.

```bash
cp /root/cafenexus.env.before_app_role /mnt/e/lhc_cafe/artifacts/api-server/.env
(cd /mnt/e/lhc_cafe && set -a && . artifacts/api-server/.env && set +a && pm2 restart cafe-nexus-api --update-env)
cp /root/sulimhadesk_demo.env.before_app_role /mnt/e/sulimhadesk_demo/.env       # then the clean demo restart of step 2
```

The role can stay. To remove it: `REASSIGN OWNED BY sulimhadesk_app TO postgres; DROP OWNED BY sulimhadesk_app;`, run in each database, then `DROP ROLE sulimhadesk_app;`.

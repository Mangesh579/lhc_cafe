# The SulimhaDesk demo: setting it up on the server

The demo is a second copy of the same SulimhaDesk release. It has its own empty database `sulimhadesk_demo`, its own API process, its own web address and its own backups. You use it to show IRD officers the software, and later to test the CBMS sync against IRD's test server. It never touches production.

What the code does in demo mode (`DEMO_MODE=true`):

- **Banner:** every page shows a red band, "SAMPLE – TEST DATA", including the login page.
- **Watermark:** every PDF and printed bill carries "SAMPLE – NOT A TAX DOCUMENT" diagonally. Every Excel file has it as its first line.
- **Email:** every email goes only to `DEMO_EMAIL_TO`, with "[DEMO]" before the subject and a first line "Would have gone to: …". If `DEMO_EMAIL_TO` is empty, nothing is sent and the API logs a warning.
- **iCal:** the platform calendar sync is off.
- **Safety at start-up:** the API refuses to start in demo mode on any database other than `sulimhadesk_demo`. It also refuses to start on `sulimhadesk_demo` unless demo mode is on. The log says which check failed.
- **Backups** stay on, but only to the demo's own folder and its own Google account (step 7).

I ran nothing on the server. I tested every step below on my local test copy: the reset, the 20 invoices of the seed, the sample export, and both start-up refusals.

Commands are for the server's WSL Ubuntu, as root (the server's user), from the repository folder `/mnt/e/lhc_cafe`.

## 1. Deploy the code first

Deploy as usual (`/mnt/e/lhc_cafe/deploy.sh`), after any migration the build brings (Build 2 brings 054; see step 9). The production API keeps running as before, because `DEMO_MODE` is not set in its `.env`.

## 2. The database

```bash
sudo -u postgres createdb -O "$(grep -E '^DATABASE_URL=' /mnt/e/lhc_cafe/artifacts/api-server/.env | sed -E 's#.*//([^:@]+).*#\1#')" sulimhadesk_demo
sudo -u postgres psql -XAtc "ALTER DATABASE sulimhadesk_demo SET timezone TO 'UTC'"
```

- The first line makes the database owned by the same PostgreSQL role the API already uses. The password stays in `.env`; nothing is copied.
- `reset.sh` (step 6) drops and recreates this database each time it runs. Creating it here only proves the role can reach it.

## 3. The demo's env file

Make a folder for the demo's own files. Write its env file there. It is not the production `.env`.

```bash
mkdir -p /mnt/e/sulimhadesk_demo/uploads
nano /mnt/e/sulimhadesk_demo/.env
```

Put these lines in the file, with your own values:

```
DEMO_MODE=true
DATABASE_URL=postgres://<the same role>:<its password>@localhost:5432/sulimhadesk_demo
PORT=3100
SESSION_SECRET=<a new one: node -e "console.log(require('crypto').randomBytes(48).toString('hex'))">
NODE_ENV=production
ALLOWED_ORIGINS=https://<the demo's Vercel address, step 5>
PUBLIC_API_URL=https://demo-api.sulimhadurbar.com
UPLOAD_DIR=/mnt/e/sulimhadesk_demo/uploads
ICAL_JOB=off
RESEND_API_KEY=<the same key as production, or a second one>
RESEND_FROM_EMAIL=<the same sender>
DEMO_EMAIL_TO=<an inbox you control, e.g. a new Gmail address for the demo>
ADMIN_ALERT_EMAIL=<the same demo inbox>
BACKUP_STAMP_PATH=/mnt/e/sulimhadesk_demo/last_backup.txt
```

- **Never copy production's `SESSION_SECRET`.** Production logins must not work on the demo.
- Leave `CRON_SECRET` out. Nothing calls the demo's daily summary.
- `chmod 600 /mnt/e/sulimhadesk_demo/.env`

## 4. The second pm2 process

The demo runs the same build as production, from the same folder, with its own env file. Start it with that env file loaded, so `DEMO_MODE` and the demo's `DATABASE_URL` are what it sees:

```bash
cd /mnt/e/lhc_cafe/artifacts/api-server
set -a; . /mnt/e/sulimhadesk_demo/.env; set +a
pm2 start dist/index.mjs --name sulimhadesk-demo-api --node-args="--enable-source-maps"
pm2 save
```

- **Check it first.** Run `pm2 logs sulimhadesk-demo-api --lines 20`. It must say "DEMO_MODE: sample data only…", not "refusing to start". Its database is still empty until step 6. After step 6, `curl -s localhost:3100/api/healthz` must answer `{"status":"ok","demo":true}`.
- **Its env stays its own.** pm2 keeps the environment it was started with. Never restart the demo from a shell holding production's settings.
- **`pm2 restart --update-env` keeps old variables.** It adds and changes variables from the shell, but a variable you **removed** from the env file stays in the process. So after changing or removing a variable, do not restart: `pm2 delete sulimhadesk-demo-api`, then start it fresh as above (step 9 has the exact lines). `reset.sh` does the same clean delete and start itself.
- **deploy.sh restarts only `cafe-nexus-api`.** After a deploy, restart the demo cleanly as in step 9.

## 5. Web address: Cloudflare tunnel and Vercel

1. **Cloudflare.** Add a second public hostname to the existing tunnel: `demo-api.sulimhadurbar.com` → `http://localhost:3100`. Use the Zero Trust dashboard (Networks > Tunnels > your tunnel > Public hostnames > Add), or add an `ingress` entry to the tunnel's config file and restart cloudflared. Production's `api.sulimhadurbar.com` stays as it is.
2. **Vercel.** Add a second project from the same GitHub repository: Add New > Project > the same repository. Use the same root directory and build settings as the production project. Set two environment variables:
   - `VITE_API_BASE=https://demo-api.sulimhadurbar.com`
   - `VITE_DEMO_MODE=true` (shows the banner even before the API answers)

   Then deploy. Copy its address into `ALLOWED_ORIGINS` in the demo's env file, and restart the demo API as in step 4.

## 6. Fill it: reset.sh

`reset.sh` stops the demo API and drops and recreates **only** the database named `sulimhadesk_demo`. That name is written in the script; it never comes from a setting. It then creates the tables, runs every numbered migration, starts the demo API again and seeds it. It refuses to run unless the env file says `DEMO_MODE=true` and its `DATABASE_URL` names `sulimhadesk_demo`.

```bash
cd /mnt/e/lhc_cafe
read -rs -p "Demo admin password: " DEMO_ADMIN_PASSWORD; echo; export DEMO_ADMIN_PASSWORD
set -a; . /mnt/e/sulimhadesk_demo/.env; set +a   # the demo's DATABASE_URL, for the export below
DEMO_ENV=/mnt/e/sulimhadesk_demo/.env bash scripts/demo/reset.sh
```

The last lines must say "20 tax invoices: SD-TI-2083/84-00001 to SD-TI-2083/84-00020", name the two credit notes and the reprint, then "done".

- **What the seed makes:**
  - the 12 rooms and their rates;
  - Sulimha's settings (its real name, address and PAN), with VAT on from today;
  - 8 stays: card, cash, QR, credit (nothing paid), a discount, an invoice credited in full, a part credit and a bank transfer;
  - 10 counter sales;
  - 2 credit notes and one reprint.

  Every buyer is "Demo Buyer nn (fictional)", with PAN 9000000nn.
- **Logins:** you sign in as `demo_admin`, with the password you typed. The password is not stored anywhere else. The seed also makes `demo_reception` and `demo_accountant` with random passwords. To use them, reset their passwords in Users.

**The sample set for IRD.** Run this right after a reset. An original prints only once, so to make the set again, reset first.

```bash
DATABASE_URL="$DATABASE_URL" DEMO_API=http://localhost:3100/api DEMO_ADMIN_PASSWORD="$DEMO_ADMIN_PASSWORD" pnpm --dir scripts exec tsx demo/export-samples.ts
```

It writes the PDFs and Excel files to `docs/ird/samples/demo/`: the print set (01 to 08), the Sales Book (09), the audit trail (10), the master bill, Schedule 5 (11), the corrected and cancelled records (12), and `sample-invoices.xlsx` (the master bill, for the pen drive). Copy them out of the repository folder and put the repository back, as in step 9.

## 7. The demo's backups (a second Google account)

1. **The remote.** Run `rclone config`, then: `n` (new remote) > name `gdrive-demo` > `drive`. Sign in with the **other** Google account, not production's. Check it with `rclone lsd gdrive-demo:`.
2. **The env file.** Write `/home/lhc_cafe/backups-demo.env`:

   ```
   DEMO=true
   DB=sulimhadesk_demo
   BACKUP_DIR=/home/lhc_cafe/backups-demo
   REMOTE=gdrive-demo:SulimhaDeskDemoBackups
   UPLOAD_DIR=/mnt/e/sulimhadesk_demo/uploads
   APP_ENV=/mnt/e/sulimhadesk_demo/.env
   STAMP=/mnt/e/sulimhadesk_demo/last_backup.txt
   BACKUP_REQUEST_DIR=/mnt/e/sulimhadesk_demo/backup_requests
   NODE=<the output of: command -v node>
   ```

   The last two are for "Back up now" (Build 3, [backup-now.md](backup-now.md)). The watcher refuses a demo settings file without its own `BACKUP_REQUEST_DIR`, and refuses production's folder.

   The script refuses to run in demo mode if:
   - `DB` is not `sulimhadesk_demo`;
   - the folder is production's;
   - the remote is `gdrive:` or `CafeNexusBackups` (production's);
   - the uploads, the app env or the stamp are production's.

   Its failure email says "SulimhaDesk DEMO backup FAILED" and goes to the demo's `ADMIN_ALERT_EMAIL`.
3. **Run it once by hand.** It must end with "OK sulimhadesk_demo_…":

   ```bash
   BACKUPS_ENV=/home/lhc_cafe/backups-demo.env bash /mnt/e/lhc_cafe/scripts/server/backups.sh
   ```

   Then copy the new `backups.sh` over the installed one, as in GO-LIVE part 6. Production's run uses the same file. It behaves as before, because its `backups.env` does not set `DEMO`.
4. **The cron lines.** Add them to root's crontab (`sudo crontab -e`) at a different minute from production's 08:15 and 16:15 UTC:

   ```
   45 8 * * *  BACKUPS_ENV=/home/lhc_cafe/backups-demo.env bash /home/lhc_cafe/backups.sh >> /home/lhc_cafe/backups-demo.log 2>&1
   45 16 * * * BACKUPS_ENV=/home/lhc_cafe/backups-demo.env bash /home/lhc_cafe/backups.sh >> /home/lhc_cafe/backups-demo.log 2>&1
   ```

5. **The "Back up now" watcher (Build 3).** Make the demo's request folder, then add its watcher line next to production's:

   ```bash
   mkdir -p /mnt/e/sulimhadesk_demo/backup_requests && chmod 770 /mnt/e/sulimhadesk_demo/backup_requests
   ```

   ```
   * * * * * bash /home/lhc_cafe/backup-requests.sh /home/lhc_cafe/backups-demo.env >> /home/lhc_cafe/backup-requests-demo.log 2>&1
   ```

   The demo API finds the folder next to its `BACKUP_STAMP_PATH` (step 3). **Restart the demo after any change to its env file** (`pm2 delete` and `pm2 start`, as in step 9), or its Backups card keeps the old setting. Test: sign in to the demo as its admin, Owner page > Backups > Back up now; within a minute it says "Done", and `tail -3 /home/lhc_cafe/backup-requests-demo.log` ends with "done: sulimhadesk_demo_….dump".

## 8. Check the email redirect

Trigger one email from the demo. The simplest is the QR loyalty code: open the demo's QR page for a table and ask for a code with any address, for example `someone@example.com`.

- The message must arrive in the `DEMO_EMAIL_TO` inbox, not at `someone@example.com`.
- Its subject must start with "[DEMO]".
- Its first line must be "Would have gone to: someone@example.com".

If nothing arrives, check `pm2 logs sulimhadesk-demo-api` for "DEMO_EMAIL_TO is not set".

## 9. After every update (Build 2 and later)

Production first, then the demo. `pnpm install` and the build are shared: `deploy.sh` builds once for both.

**Production** (Build 2 brings migration 054, a read-only view; no table changes):

```bash
cd /mnt/e/lhc_cafe
git status
git branch --show-current                      # must say: main
sudo -u postgres pg_dump -Fc cafenexus > /root/cafenexus_before_054_$(date +%Y%m%d_%H%M).dump
ls -lh /root/cafenexus_before_054_*.dump        # not 0 bytes
git pull                                        # brings db/migrations/054_ird_master_bill.sql
sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < db/migrations/054_ird_master_bill.sql
sudo -u postgres psql cafenexus -XAtc "SELECT count(*) FROM ird_master_bill"      # the number of hotel invoices plus credit notes
sudo -u postgres psql cafenexus -XAtc "SELECT viewowner = (SELECT tableowner FROM pg_tables WHERE tablename = 'hotel_invoices') FROM pg_views WHERE viewname = 'ird_master_bill'"   # t
./deploy.sh
curl -s localhost:3000/api/healthz              # "demo":false
```

**The demo**, from a **new terminal** (so no production setting is in the shell):

```bash
cd /mnt/e/lhc_cafe/artifacts/api-server
pm2 delete sulimhadesk-demo-api                 # a clean start: --update-env would keep removed variables
set -a; . /mnt/e/sulimhadesk_demo/.env; set +a
pm2 start dist/index.mjs --name sulimhadesk-demo-api --node-args="--enable-source-maps"
pm2 save
curl -s localhost:3100/api/healthz              # {"status":"ok","demo":true}
```

Then fill it again. `reset.sh` runs every numbered migration, 054 included, and restarts the demo cleanly itself:

```bash
cd /mnt/e/lhc_cafe
read -rs -p "Demo admin password: " DEMO_ADMIN_PASSWORD; echo; export DEMO_ADMIN_PASSWORD
DEMO_ENV=/mnt/e/sulimhadesk_demo/.env bash scripts/demo/reset.sh
DATABASE_URL="$DATABASE_URL" DEMO_API=http://localhost:3100/api DEMO_ADMIN_PASSWORD="$DEMO_ADMIN_PASSWORD" pnpm --dir scripts exec tsx demo/export-samples.ts
```

The export writes into the repository folder. Copy the samples out, then put the repository back, so the next `git pull` and `deploy.sh` are not blocked by changed files:

```bash
mkdir -p /mnt/e/sulimhadesk_demo/samples_$(date +%Y%m%d)
cp docs/ird/samples/demo/* /mnt/e/sulimhadesk_demo/samples_$(date +%Y%m%d)/
git checkout -- docs/ird/samples/demo
git status                                      # nothing changed
```

The demo website updates by itself: Vercel builds the demo project from the same push.

**Build 3** brings migration 055 (it replaces the view `ird_master_bill`; no table changes). Production runs it after 054 with the same backup first (see the Build 3 report); `reset.sh` runs it for the demo. Then do step 7.5 once (the demo's watcher), restart the demo as above, and run `export-samples.ts` again: it now also writes the 13-* data-export samples.

**Build 4** brings migrations 056, 057 and 058 (row history, the TRUNCATE guard, entry time and user). Production runs them in order after 054 and 055, each after the same backup, and **before** `deploy.sh`, because the new code writes the columns 056 adds:

```bash
cd /mnt/e/lhc_cafe
git status
git branch --show-current                      # must say: main
sudo -u postgres pg_dump -Fc cafenexus > /root/cafenexus_before_056_$(date +%Y%m%d_%H%M).dump
ls -lh /root/cafenexus_before_056_*.dump        # not 0 bytes
git pull
for f in 054_ird_master_bill 055_ird_master_bill_payment 056_row_history 057_truncate_guard 058_billing_who_when; do
  sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < db/migrations/$f.sql || break
done                                            # 054 and 055 only if not run yet; each is safe to run again
sudo -u postgres psql cafenexus -XAtc "SELECT count(DISTINCT tgrelid) FROM pg_trigger WHERE tgfoid = 'row_history_write'::regproc AND tgrelid::regclass::text NOT IN ('access_bundle_actions', 'activity_log', 'roles', 'accounting_choices', 'help_tickets', 'help_ticket_events', 'accountant_questions', 'reprint_requests')"   # 19
sudo -u postgres psql cafenexus -XAtc "SELECT count(*) FROM pg_trigger WHERE tgfoid = 'no_truncate'::regproc AND tgrelid::regclass::text NOT IN ('access_bundle_actions', 'activity_log', 'roles', 'accounting_choices', 'help_tickets', 'help_ticket_events', 'accountant_questions', 'reprint_requests')"         # 22
sudo -u postgres psql cafenexus -XAtc "SELECT count(*) FROM row_history"                                                 # 0
./deploy.sh
curl -s localhost:3000/api/healthz              # "demo":false
```

The trigger counts above and below leave out three later tables that have the same guards but are not tax records (access_bundle_actions, activity_log, roles; the list is [non-tax-tables.json](non-tax-tables.json)), so the numbers stay right after any later migration. The demo gets them from `reset.sh` (it runs every migration). The app's own role (`db/roles/app_role.sql`) is a separate step, demo first: [db-role.md](db-role.md). Once the demo runs on it, `reset.sh` needs `DEMO_OWNER_URL` in the shell (db-role.md section 3).

**Build 5** brings migrations 059 (row history on the three shared ledger tables) and 060 (the table `ird_logins`, the IRD officer's last day). Production runs them after 056 to 058, after the same backup, **before** `deploy.sh` (the new sign-in reads `ird_logins` for an IRD user):

```bash
cd /mnt/e/lhc_cafe
git status
git branch --show-current                      # must say: main
sudo -u postgres pg_dump -Fc cafenexus > /root/cafenexus_before_059_$(date +%Y%m%d_%H%M).dump
ls -lh /root/cafenexus_before_059_*.dump        # not 0 bytes
git pull
sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < db/migrations/059_ledger_history.sql
sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < db/migrations/060_ird_login.sql
sudo -u postgres psql cafenexus -XAtc "SELECT count(DISTINCT tgrelid) FROM pg_trigger WHERE tgfoid = 'row_history_write'::regproc AND tgrelid::regclass::text NOT IN ('access_bundle_actions', 'activity_log', 'roles', 'accounting_choices', 'help_tickets', 'help_ticket_events', 'accountant_questions', 'reprint_requests')"   # 30 (29 before 086, 28 before 079, 27 before 076, 23 before 070)
sudo -u postgres psql cafenexus -XAtc "SELECT count(*) FROM pg_trigger WHERE tgfoid = 'no_truncate'::regproc AND tgrelid::regclass::text NOT IN ('access_bundle_actions', 'activity_log', 'roles', 'accounting_choices', 'help_tickets', 'help_ticket_events', 'accountant_questions', 'reprint_requests')"         # 33 (32 before 086, 31 before 079, 30 before 076, 26 before 070)
sudo -u postgres psql cafenexus -XAtc "SELECT count(*) FROM pg_trigger WHERE tgrelid IN ('accounts'::regclass, 'opening_balance_lines'::regclass, 'ledger_settings'::regclass) AND (tgname LIKE '%_row_history' OR tgname LIKE '%_no_truncate')"   # 6
sudo -u postgres psql cafenexus -XAtc "SELECT to_regclass('ird_logins') IS NOT NULL, (SELECT count(*) FROM ird_logins)"   # t|0
./deploy.sh
curl -s localhost:3000/api/healthz              # "demo":false
```

If the API already runs on `sulimhadesk_app`: after 060 (and after every later migration), re-run db/roles/app_role.sql when the file changed in that build (without `-v app_password`), then run `SELECT sulimhadesk_app_grants();` (db-role.md, "After every later migration"), so the app may read and write `ird_logins`. The function prints the protected-table count, 24 today.

For the demo, `reset.sh` runs 059 and 060 and the seed now also makes the login `ird_officer` (role IRD officer, no last day). Its password comes from `DEMO_IRD_PASSWORD` in the shell (at least 8 characters); without it the seed sets a random one and says so, and the admin sets a new one on the Users screen:

```bash
cd /mnt/e/lhc_cafe
read -rs -p "Demo admin password: " DEMO_ADMIN_PASSWORD; echo; export DEMO_ADMIN_PASSWORD
read -rs -p "Demo IRD officer password (Enter for a random one): " DEMO_IRD_PASSWORD; echo; export DEMO_IRD_PASSWORD
DEMO_ENV=/mnt/e/sulimhadesk_demo/.env bash scripts/demo/reset.sh
```

## Never shared between the demo and production

| | Production | Demo |
|---|---|---|
| Database | `cafenexus` | `sulimhadesk_demo` |
| API process | `cafe-nexus-api`, port 3000 | `sulimhadesk-demo-api`, port 3100 |
| Env file | `/mnt/e/lhc_cafe/artifacts/api-server/.env` | `/mnt/e/sulimhadesk_demo/.env` |
| Uploads folder | production's `UPLOAD_DIR` | `/mnt/e/sulimhadesk_demo/uploads` |
| Web | the production Vercel project, `api.sulimhadurbar.com` | the second Vercel project, `demo-api.sulimhadurbar.com` |
| Backups | `backups.env`, `gdrive:CafeNexusBackups`, crontab minute 15 | `backups-demo.env`, `gdrive-demo:` (other account), minute 45 |
| Back up now | `/mnt/e/lhc_cafe/backup_requests`, `backup-requests.log` | `/mnt/e/sulimhadesk_demo/backup_requests`, `backup-requests-demo.log` |
| `SESSION_SECRET` | its own | a different one |

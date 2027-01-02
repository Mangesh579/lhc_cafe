# Server runbook: release-3 (migrations 085 and 086)

For the one person at the server, as root in WSL. It brings two things: a reprint asked for by anyone and approved by the admin (085), and correcting how a paid bill was paid, with a setting for tax invoices that stays off (086).

- **release-2 must be live first.** Step 0 checks it. If it is not, stop: do docs/server/release-2.md to its end, then come back.
- Run the steps in order. Compare each answer with **Expected**. If one differs, stop there and send me the output.
- Choose a quiet hour. Keep away from the backups at **14:00, 14:30, 22:00 and 22:30 Nepal time**: do not start in the 30 minutes before one of them. It takes about 20 minutes. The API is only away for some seconds in step 7.
- Every SQL block was tried on a local PostgreSQL 18, on a copy of the 14 December server backup and on a database built like the demo, both first brought to 084. The lines that need the server (git, deploy.sh, pm2) were not.
- Run all of it in one terminal, so `STAMP` from step 2 stays set. Step 9 uses its own clean environment.

## Step 0. Is release-2 live? Then put release-3 into main

### 0a. On the server: release-2 is running and its migrations are there

```bash
export PAGER=cat
cd /mnt/e/lhc_cafe
git fetch origin
git merge-base --is-ancestor origin/release-2 origin/main && echo "release-2 is in main"
git merge-base --is-ancestor origin/release-2 HEAD && echo "release-2 is on this server"
```

**Expected:**

```
release-2 is in main
release-2 is on this server
```

```bash
for DB in cafenexus sulimhadesk_demo; do
sudo -u postgres psql $DB -XAt -v ON_ERROR_STOP=1 <<'SQL'
SELECT current_database(),
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'sulimha_vat_filings' AND column_name = 'status') AS m080,
  to_regclass('accountant_questions') IS NOT NULL AS m081,
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'sulimha_purchase_bills' AND column_name = 'replaces_id') AS m082,
  to_regclass('action_requests') IS NOT NULL AS m083,
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'sulimha_paper_invoices' AND column_name = 'payment_method') AS m084;
SQL
done
```

**Expected:** (080, 081, 082, 083 and 084 are there)

```
cafenexus|t|t|t|t|t
sulimhadesk_demo|t|t|t|t|t
```

A missing line or an `f`: stop here. Do not merge release-3.

### 0b. On your PC: merge and push

PowerShell. Pushing main also publishes the new web on Vercel, so go on with step 1 straight after. Until step 7 the new buttons (Request reprint, Change payment method) cannot load or save. The rest works as before, the admin's own reprint too.

```powershell
cd C:\Users\user\Downloads\Cafe-Nexus\Cafe-Nexus
git status
git fetch origin
git checkout main
git pull
git merge --no-ff origin/release-3 -m "Merge branch 'release-3' (migrations 085 and 086)"
git push origin main
git --no-pager log --oneline -1
```

**Expected:** `git status` says `nothing to commit, working tree clean`; the merge ends with a list of files and no `CONFLICT`; the last line is `<id> Merge branch 'release-3' (migrations 085 and 086)`. Write the id down.

## Step 1. Look before you touch anything

```bash
cd /mnt/e/lhc_cafe
git status --short --untracked-files=no
git branch --show-current
git log --oneline -1
```

**Expected:** nothing from `git status`; `main`; the version running now (write it down).

```bash
for DB in cafenexus sulimhadesk_demo; do
sudo -u postgres psql $DB -XAt -v ON_ERROR_STOP=1 <<'SQL'
SELECT current_database(),
  (SELECT count(*) FROM pg_tables WHERE schemaname = 'public') AS tables,
  to_regclass('reprint_requests') IS NULL AND to_regclass('payment_method_changes') IS NULL AS new_ones_absent;
SQL
done
```

**Expected:**

```
cafenexus|164|t
sulimhadesk_demo|164|t
```

## Step 2. Back up both databases

```bash
STAMP=$(date +%F_%H%M)
sudo -u postgres pg_dump -Fc cafenexus > /home/lhc_cafe/cafenexus_${STAMP}_before_release3.dump && echo "cafenexus saved"
sudo -u postgres pg_dump -Fc sulimhadesk_demo > /home/lhc_cafe/sulimhadesk_demo_${STAMP}_before_release3.dump && echo "demo saved"
ls -lh /home/lhc_cafe/*_${STAMP}_before_release3.dump
for f in /home/lhc_cafe/*_${STAMP}_before_release3.dump; do pg_restore --list "$f" | grep -c "TABLE DATA"; done
```

**Expected:** `cafenexus saved`, `demo saved`, two files of about 1 MB or more (never 0), then `164` twice.

## Step 3. Remember the version to go back to

The pull below happens before deploy.sh, so deploy.sh would not write this file itself.

```bash
git rev-parse HEAD > .git/cafe-deploy-previous
cat .git/cafe-deploy-previous
```

**Expected:** the long form of the id from step 1.

## Step 4. Get the new code

```bash
git pull
git log --oneline -1
ls db/migrations/08[56]*.sql
```

**Expected:** the id from step 0b, then:

```
db/migrations/085_reprint_requests.sql
db/migrations/086_payment_method_changes.sql
```

The pull also changes the file of 080. Do **not** run 080 again: the change only matters for a new database.

## Step 5. The migrations, production first, then the demo

Do 5a to 5d for production, then the same for the demo by changing only the first line. From 5a until step 7, **Settings > Accountant's choices** does not open on production (the API running now does not know the new settings). Nothing else is affected.

```bash
DB=cafenexus            # the second time: DB=sulimhadesk_demo
```

**If a migration fails:** "NOTICE" lines are normal. "ERROR" means that migration changed nothing at all. If it says `canceling statement due to lock timeout`, a till was busy: wait a minute and run the same block again. Any other ERROR: stop, do not go on to the next one, and send me the output. The café keeps working on the old version.

### 5a. 085, the reprint requests

```bash
sudo -u postgres psql $DB -X -v ON_ERROR_STOP=1 < db/migrations/085_reprint_requests.sql
sudo -u postgres psql $DB -XAt -v ON_ERROR_STOP=1 <<'SQL'
SELECT count(*) FROM reprint_requests;
SELECT tgname FROM pg_trigger WHERE tgrelid = 'reprint_requests'::regclass AND NOT tgisinternal ORDER BY 1;
SELECT key, value FROM accounting_choices WHERE key LIKE 'reprint%' ORDER BY key;
SQL
```

**Expected:** the migration ends with `INSERT 0 2` and `COMMIT`; then

```
0
reprint_requests_no_truncate
reprint_requests_row_history
reprint_prints_allowed|1
reprint_valid_hours|24
```

### 5b. 086, the payment method changes

```bash
sudo -u postgres psql $DB -X -v ON_ERROR_STOP=1 < db/migrations/086_payment_method_changes.sql
sudo -u postgres psql $DB -XAt -v ON_ERROR_STOP=1 <<'SQL'
SELECT count(*) FROM payment_method_changes;
SELECT tgname FROM pg_trigger WHERE tgrelid = 'payment_method_changes'::regclass AND NOT tgisinternal ORDER BY 1;
SELECT value FROM accounting_choices WHERE key = 'tax_invoice_method_correction' ORDER BY id DESC LIMIT 1;
SQL
```

**Expected:** the migration ends with `INSERT 0 1` and `COMMIT`; then

```
0
payment_method_changes_no_truncate
payment_method_changes_row_history
off
```

### 5c. The app's role, once (the file changed)

```bash
sudo -u postgres psql $DB -X -q -v ON_ERROR_STOP=1 < db/roles/app_role.sql
sudo -u postgres psql $DB -XAt -v ON_ERROR_STOP=1 <<'SQL'
SELECT sulimhadesk_app_grants();
SELECT has_table_privilege('sulimhadesk_app', t, 'UPDATE'), has_table_privilege('sulimhadesk_app', t, 'DELETE'), has_table_privilege('sulimhadesk_app', t, 'INSERT')
FROM unnest(ARRAY['reprint_requests', 'payment_method_changes']) AS t;
SQL
```

**Expected** (on the demo the name is `sulimhadesk_demo`; the first command prints the same first line in a small table):

```
sulimhadesk_app: grants applied in cafenexus, 32 protected tables
f|f|t
f|f|t
```

### 5d. The owner check and the number of tables

```bash
sudo -u postgres psql $DB -XAt -v ON_ERROR_STOP=1 <<'SQL'
SELECT count(*) FILTER (WHERE tgfoid = 'row_history_write'::regproc) AS history,
       count(*) FILTER (WHERE tgfoid = 'no_truncate'::regproc)       AS truncate_guards
FROM pg_trigger
WHERE NOT tgisinternal AND tgrelid::regclass::text NOT IN ('access_bundle_actions', 'activity_log', 'roles', 'accounting_choices', 'help_tickets', 'help_ticket_events', 'accountant_questions', 'reprint_requests');
SELECT count(*) FROM pg_tables WHERE schemaname = 'public';
SQL
```

**Expected:**

```
30|33
166
```

The list of tables left out has one new name, `reprint_requests`: it holds requests, not tax records (every copy is in the print logs, which are counted). `payment_method_changes` is **not** left out: how a bill was paid is a tax record, so the numbers go from 29|32 to 30|33. With the old list of seven names the same database answers 31|34.

## Step 6. The same for the demo

```bash
DB=sulimhadesk_demo
```

Run 5a to 5d again. **Expected:** the same numbers, with `sulimhadesk_demo` in the line of 5c.

## Step 7. Deploy the API

```bash
bash /mnt/e/lhc_cafe/deploy.sh
cat /mnt/e/lhc_cafe/.git/cafe-deploy-previous
```

**Expected:** `Already up to date.`, the build's `Done in ...`, then `✅ Deploy complete. Checking health...` and `✅ healthy after N s` (N under 60). The last line is still the id from step 3.

## Step 8. Is production healthy?

```bash
curl -s localhost:3000/api/healthz; echo
curl -s https://api.sulimhadurbar.com/api/healthz; echo
pm2 logs cafe-nexus-api --lines 30 --nostream
```

**Expected:** `{"status":"ok","demo":false,"activityLogFailed":0}` twice, and no new error in the log (no "does not exist", no "permission denied").

## Step 9. Restart the demo with a clean environment

deploy.sh does not restart the demo. Use this whole block, not a plain `pm2 restart` and not `pm2 restart --update-env`: the demo must never see production's settings.

```bash
pm2 delete sulimhadesk-demo-api
env -i PATH="$PATH" HOME="$HOME" bash -c 'set -a; . "$1"; set +a; cd "$2/artifacts/api-server" && exec pm2 start dist/index.mjs --name "$3" --node-args="--enable-source-maps"' _ /mnt/e/sulimhadesk_demo/.env /mnt/e/lhc_cafe sulimhadesk-demo-api
pm2 save
sleep 15
curl -s localhost:3100/api/healthz; echo
curl -s localhost:3000/api/healthz; echo
```

**Expected:** pm2 lists `sulimhadesk-demo-api` as `online`; then `{"status":"ok","demo":true,"activityLogFailed":0}` and, for production, the same with `"demo":false`.

## Step 10. Try it on the demo first

Look for the red line **SAMPLE – TEST DATA** at the top of the page. Without it you are on production: stop.

### 10a. Get ready (the demo has no café bills of its own)

As `demo_admin`:

1. **Users** > **Add User**: username `demo_staff`, a password, role Staff.
2. **Menu** > **Add Category**: `Test`. Then **Add Item**: `Test tea`, price 100, category Test.
3. **POS**: tap Test tea, choose **Takeaway (no table)**, press **Place Order**. Do it twice, with one tea, then with two.
4. **Active Orders** > **Pay** > **Cash** > **Mark Paid**, for both.

**Expected:** two paid bills in **Order Log**, Rs. 100 and Rs. 200.

### 10b. A reprint needs an approval, and prints once

| | Who | Do | Expected |
|---|---|---|---|
| 1 | demo_staff (a second browser or a private window) | Order Log, the Rs. 100 bill: **Request reprint**, "The guest lost the bill", **Send request** | The button says **Waiting for approval** |
| 2 | demo_admin | **Reprint requests** in the menu: **Approve** | The request is **Approved** |
| 3 | demo_staff | Order Log, the same bill: **Reprint (approved)** | The bill prints with "Copy of Original (1)" |
| 4 | demo_staff | Look at the same bill again | The button is **Request reprint** again: a second print is refused without a new approval |

```bash
sudo -u postgres psql sulimhadesk_demo -XAtc "SELECT string_agg(event, ',' ORDER BY id) FROM reprint_requests"
```

**Expected:** `requested,approved,printed`

### 10c. Change a payment method

As demo_admin: Order Log, tap the Rs. 200 bill, **Change payment method**, **QR Payment**, "Wrong button pressed", **Save payment method**.

**Expected:** the bill says **Paid by: QR Payment** and "Payment method changed on ... from Cash to QR Payment by demo_admin (Wrong button pressed)".

### 10d. The tax invoice setting: off refuses, on allows, then off again

The demo's café has no VAT, so this marks the Rs. 100 bill as a tax invoice, **on the demo only**:

```bash
sudo -u postgres psql sulimhadesk_demo -XAt -v ON_ERROR_STOP=1 <<'SQL'
UPDATE orders SET tax_invoice_no = 'TI-TEST-1'
WHERE id = (SELECT max(id) FROM orders WHERE payment_status = 'paid' AND payment_method = 'cash' AND tax_invoice_no IS NULL) RETURNING total_amount, tax_invoice_no;
SQL
```

**Expected:** `100.00|TI-TEST-1`, then `UPDATE 1`.

1. Order Log, refresh, the Rs. 100 bill, **Change payment method**. **Expected:** "This bill is a tax invoice (TI-TEST-1), so its payment method cannot be changed. Use a credit note."
2. **Settings** > **Accountant's choices** > **Allow payment method correction on tax invoices**: choose **On: the admin may correct the payment record**, press **Save accountant's choices**.
3. Change the same bill to QR Payment with a reason. **Expected:** it is saved, and the line under the bill ends with "· tax invoice".
4. Set it back to **Off: use a credit note** and save. Open the same bill's **Change payment method** again. **Expected:** the message of point 1.

```bash
sudo -u postgres psql sulimhadesk_demo -XAt -v ON_ERROR_STOP=1 <<'SQL'
UPDATE orders SET tax_invoice_no = NULL WHERE tax_invoice_no = 'TI-TEST-1';
SELECT value FROM accounting_choices WHERE key = 'tax_invoice_method_correction' ORDER BY id DESC LIMIT 1;
SQL
```

**Expected:** `UPDATE 1`, then `off`.

## Step 11. Production: look only, and tell the cashiers

- **Tell every cashier to refresh their till once:** "A new version of the app is ready" > **Refresh**, or reload the page. A till that is not refreshed still sells and takes payment as before; it only lacks the new buttons.
- **Tell them the new rule:** to print a bill again, press **Request reprint** and wait for the approval. The admin approves under **Reprint requests**.
- As the admin, only look: **Reprint requests** opens and is empty; **Order Log** opens; **Settings > Accountant's choices** opens, with **Allow payment method correction on tax invoices** on **Off: use a credit note**. Leave it off until the accountant agrees.

```bash
sudo -u postgres psql cafenexus -XAt -v ON_ERROR_STOP=1 <<'SQL'
SELECT value FROM accounting_choices WHERE key = 'tax_invoice_method_correction' ORDER BY id DESC LIMIT 1;
SQL
```

**Expected:**

```
off
```

## If something is wrong: going back

First this check:

```bash
sudo -u postgres psql cafenexus -XAt -v ON_ERROR_STOP=1 <<'SQL'
SELECT count(*) FROM payment_method_changes WHERE old_method LIKE 'card_sulimha%' OR new_method LIKE 'card_sulimha%';
SQL
```

**Expected:** `0`: you may roll back. Anything else: do not; send me the problem. The older API would reverse that bill's entry on the wrong machine in Sulimha's book.

```bash
bash /mnt/e/lhc_cafe/scripts/server/rollback.sh
```

- **It restores only the API**, to the version in step 3 (release-2), and asks first. **Expected:** `Rolled back to ... Health check ok.`
- **The migrations stay.** Do not undo them. It lists 056, 057, 059, 070, 080, 085, 086 and app_role.sql as "differ": that is right (the first four changed only in their comments).
- **What happens to the new data:** nothing is lost. The older API ignores both tables and never writes to them. This was tried: it ran on a copy with both tables in use.
  - A corrected payment stays corrected in the drawer, settlements and reports. Only its history line is not shown.
  - Requests and approvals wait. Only the admin can reprint, as before. An approval works again after the next deploy, if its 24 hours are not over.
  - **Settings > Accountant's choices does not open** under the older API. The choices themselves still work.
- **The web does not have to go back.** The newer web works with the older API, but **Request reprint** and **Change payment method** do not work. If it is for more than an hour, put it back too: Vercel > the project > Deployments > the one before > Instant Rollback.
- The demo keeps the new version until you do step 9 again.
- **If release-2 itself must go back**, read the rollback part of docs/server/release-2.md first: it has its own conditions.
- **The backups of step 2 are for a disaster only.** Restoring one loses every bill made after it.

## When it is done

Tell me "release-3 is deployed", with the answers of 5c and 5d for both databases, so the migrations can be recorded as run.

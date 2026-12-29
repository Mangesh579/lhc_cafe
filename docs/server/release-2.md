# Server runbook: release-2 (migrations 080 to 084)

For the owner, on the server, as root in WSL. It brings five things: voiding and correcting Sulimha's VAT filings (080), the Accountant questions board (081), "Correct this bill" for Sulimha's purchases (082), a money request that arrives twice counts once (083), and Sulimha's Journal with the payment method on paper invoices (084).

- Run the steps in order. Compare each answer with **Expected**. If one differs, stop there and send me the output.
- Choose a quiet hour, not between 14:00 and 14:10 or 22:00 and 22:10 (the backups). It takes about 20 minutes. The API is only away for some seconds in step 7.
- Every block was tried on a local PostgreSQL 18, on a copy of the 14 December server backup and on a copy of the demo, except the lines that need the server (git, deploy.sh, pm2).
- Run all of it in one terminal, so `STAMP` from step 2 stays set. Step 9 uses its own clean environment.

## Step 0. On your PC: put release-2 into main

PowerShell. Pushing main also publishes the new web on Vercel, so go on with step 1 straight after. Until step 7 the new screens (Sulimha's VAT return and Journal, Accountant questions, Correct this bill) cannot load or save; the rest works as before.

```powershell
cd C:\Users\user\Downloads\Cafe-Nexus\Cafe-Nexus
git status
git branch --show-current
git fetch origin
git checkout main
git pull
git merge --no-ff origin/release-2 -m "Merge branch 'release-2' (migrations 080 to 084)"
git push origin main
git --no-pager log --oneline -1
```

**Expected:** `git status` says `nothing to commit, working tree clean`; the merge ends with a list of files and no `CONFLICT`; the last line is `<id> Merge branch 'release-2' (migrations 080 to 084)`. Write the id down.

## Step 1. Look before you touch anything

```bash
export PAGER=cat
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
  to_regclass('help_tickets') IS NOT NULL AS m077,
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'disabled_at') AS m078,
  to_regclass('order_discounts') IS NOT NULL AS m079,
  to_regclass('accountant_questions') IS NULL AND to_regclass('action_requests') IS NULL AS new_ones_absent;
SQL
done
```

**Expected:** (077, 078 and 079 are there; the new tables are not)

```
cafenexus|162|t|t|t|t
sulimhadesk_demo|162|t|t|t|t
```

## Step 2. Back up both databases

```bash
STAMP=$(date +%F_%H%M)
sudo -u postgres pg_dump -Fc cafenexus > /home/lhc_cafe/cafenexus_${STAMP}_before_release2.dump && echo "cafenexus saved"
sudo -u postgres pg_dump -Fc sulimhadesk_demo > /home/lhc_cafe/sulimhadesk_demo_${STAMP}_before_release2.dump && echo "demo saved"
ls -lh /home/lhc_cafe/*_${STAMP}_before_release2.dump
for f in /home/lhc_cafe/*_${STAMP}_before_release2.dump; do pg_restore --list "$f" | grep -c "TABLE DATA"; done
```

**Expected:** `cafenexus saved`, `demo saved`, two files of about 1 MB or more (never 0), then `162` twice.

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
ls db/migrations/08*.sql
```

**Expected:** the id from step 0, then:

```
db/migrations/080_sulimha_vat_filing_status.sql
db/migrations/081_accountant_questions.sql
db/migrations/082_sulimha_purchase_correct.sql
db/migrations/083_action_requests.sql
db/migrations/084_paper_invoice_payment.sql
```

## Step 5. The migrations, production first, then the demo

Do 5a to 5g for production, then the same for the demo by changing only the first line. The API running now keeps working in between.

```bash
DB=cafenexus            # the second time: DB=sulimhadesk_demo
```

"NOTICE: ... does not exist, skipping" and "already exists, skipping" are normal. "ERROR" is not: that migration changed nothing. Stop.

### 5a. 080, the VAT filing's status

```bash
sudo -u postgres psql $DB -X -v ON_ERROR_STOP=1 < db/migrations/080_sulimha_vat_filing_status.sql
sudo -u postgres psql $DB -XAt -v ON_ERROR_STOP=1 <<'SQL'
SELECT count(*) FROM information_schema.columns WHERE table_name = 'sulimha_vat_filings'
  AND column_name IN ('status','void_reason','voided_by','voided_at','replaces_id','replace_kind','paid_from','totals');
SELECT count(*) FROM sulimha_vat_filings WHERE status <> 'active';
SELECT (SELECT count(*) FROM pg_indexes WHERE indexname = 'sulimha_vat_filings_active_month'),
       (SELECT count(*) FROM pg_class WHERE relname = 'sulimha_vat_filings_month'),
       (SELECT count(*) FROM pg_indexes WHERE indexname = 'sulimha_vat_filings_replaces');
SELECT replace(tgname, 'sulimha_vat_filings_', '') FROM pg_trigger WHERE tgrelid = 'sulimha_vat_filings'::regclass
  AND NOT tgisinternal ORDER BY tgname = 'sulimha_vat_filings_void_only' DESC, tgname;
SELECT value FROM accounting_choices WHERE key = 'vat_reminder_days' ORDER BY id DESC LIMIT 1;
SQL
```

**Expected:** the migration ends with `INSERT 0 1` and `COMMIT`; then

```
8
0
1|0|1
void_only
no_truncate
row_history
25
```

### 5b. 081, the accountant's questions

```bash
sudo -u postgres psql $DB -X -v ON_ERROR_STOP=1 < db/migrations/081_accountant_questions.sql
sudo -u postgres psql $DB -XAt -v ON_ERROR_STOP=1 <<'SQL'
SELECT count(*), count(*) FILTER (WHERE status = 'owner_decision'), count(*) FILTER (WHERE status = 'open'), count(*) FILTER (WHERE next_sheet) FROM accountant_questions;
SELECT tgname FROM pg_trigger WHERE tgrelid = 'accountant_questions'::regclass AND NOT tgisinternal ORDER BY 1;
SELECT string_agg(code || ' ' || status || ' ' || next_sheet, ', ' ORDER BY sort_order) FROM accountant_questions WHERE code LIKE 'JNL-%' OR code = 'CAFE-Q31';
SQL
```

**Expected:** `INSERT 0 81` and `COMMIT`; then

```
81|22|59|7
accountant_questions_no_truncate
accountant_questions_row_history
JNL-Q1 open false, JNL-Q2 open false, JNL-Q3 open false, CAFE-Q31 open false
```

### 5c. 082, correcting a Sulimha purchase bill

```bash
sudo -u postgres psql $DB -X -v ON_ERROR_STOP=1 < db/migrations/082_sulimha_purchase_correct.sql
sudo -u postgres psql $DB -XAt -v ON_ERROR_STOP=1 <<'SQL'
SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name = 'sulimha_purchase_bills' AND column_name = 'replaces_id';
SELECT (SELECT count(*) FROM pg_constraint WHERE conrelid = 'sulimha_purchase_bills'::regclass AND conname IN ('sulimha_purchase_bills_replaces_fk', 'sulimha_purchase_bills_replaces_chk'))
     + (SELECT count(*) FROM pg_indexes WHERE indexname = 'sulimha_purchase_bills_replaces_idx');
SELECT count(*) FROM sulimha_purchase_bills WHERE replaces_id IS NOT NULL;
SELECT count(*) FROM pg_trigger WHERE tgrelid = 'sulimha_purchase_bills'::regclass AND NOT tgisinternal;
SQL
```

**Expected:** `COMMIT`; then

```
replaces_id|integer|YES
3
0
3
```

### 5d. 083, the request numbers

```bash
sudo -u postgres psql $DB -X -v ON_ERROR_STOP=1 < db/migrations/083_action_requests.sql
sudo -u postgres psql $DB -XAt -v ON_ERROR_STOP=1 <<'SQL'
SELECT count(*) FROM action_requests;
SELECT count(*) FROM pg_indexes WHERE tablename = 'action_requests' AND indexname = 'action_requests_action_request_idx';
SQL
```

**Expected:** `COMMIT`; then

```
0
1
```

### 5e. 084, how a paper invoice was paid

```bash
sudo -u postgres psql $DB -X -v ON_ERROR_STOP=1 < db/migrations/084_paper_invoice_payment.sql
sudo -u postgres psql $DB -XAt -v ON_ERROR_STOP=1 <<'SQL'
SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name = 'sulimha_paper_invoices' AND column_name = 'payment_method';
SELECT count(*) FROM pg_constraint WHERE conrelid = 'sulimha_paper_invoices'::regclass AND conname = 'sulimha_paper_invoices_payment_chk';
SELECT count(*) FROM sulimha_paper_invoices WHERE payment_method IS NOT NULL;
SELECT count(*) FROM pg_trigger WHERE tgrelid = 'sulimha_paper_invoices'::regclass AND NOT tgisinternal;
SQL
```

**Expected:** `COMMIT`; then

```
payment_method|text|YES
1
0
3
```

### 5f. The app's role, once (the file changed)

```bash
sudo -u postgres psql $DB -X -q -v ON_ERROR_STOP=1 < db/roles/app_role.sql
sudo -u postgres psql $DB -XAt -v ON_ERROR_STOP=1 <<'SQL'
SELECT sulimhadesk_app_grants();
SELECT has_table_privilege('sulimhadesk_app', t, 'UPDATE'), has_table_privilege('sulimhadesk_app', t, 'DELETE'), has_table_privilege('sulimhadesk_app', t, 'INSERT')
FROM unnest(ARRAY['sulimha_vat_filings', 'accountant_questions', 'action_requests']) AS t;
SQL
```

**Expected** (on the demo the name is `sulimhadesk_demo`; the first command prints the same first line in a small table):

```
sulimhadesk_app: grants applied in cafenexus, 30 protected tables
t|f|t
t|f|t
t|t|t
```

### 5g. The owner check and the number of tables

```bash
sudo -u postgres psql $DB -XAt -v ON_ERROR_STOP=1 <<'SQL'
SELECT count(*) FILTER (WHERE tgfoid = 'row_history_write'::regproc) AS history,
       count(*) FILTER (WHERE tgfoid = 'no_truncate'::regproc)       AS truncate_guards
FROM pg_trigger
WHERE NOT tgisinternal AND tgrelid::regclass::text NOT IN ('access_bundle_actions', 'activity_log', 'roles', 'accounting_choices', 'help_tickets', 'help_ticket_events', 'accountant_questions');
SELECT count(*) FROM pg_tables WHERE schemaname = 'public';
SQL
```

**Expected:**

```
29|32
164
```

## Step 6. The same for the demo

```bash
DB=sulimhadesk_demo
```

Run 5a to 5g again. **Expected:** the same numbers, with `sulimhadesk_demo` in the line of 5f.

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

deploy.sh does not restart the demo. Use this whole block, not a plain `pm2 restart`: the demo must never see production's settings.

```bash
pm2 delete sulimhadesk-demo-api
env -i PATH="$PATH" HOME="$HOME" bash -c 'set -a; . "$1"; set +a; cd "$2/artifacts/api-server" && exec pm2 start dist/index.mjs --name "$3" --node-args="--enable-source-maps"' _ /mnt/e/sulimhadesk_demo/.env /mnt/e/lhc_cafe sulimhadesk-demo-api
pm2 save
sleep 15
curl -s localhost:3100/api/healthz; echo
curl -s localhost:3000/api/healthz; echo
```

**Expected:** pm2 lists `sulimhadesk-demo-api` as `online`; then `{"status":"ok","demo":true,"activityLogFailed":0}` and, for production, the same with `"demo":false`.

## Step 10. The VAT return's dry run, on the demo only

It enters sample papers, files Mangsir 2083, corrects the filing, voids it and files again. It refuses any API that is not the demo. First, is the demo's Mangsir free?

```bash
sudo -u postgres psql sulimhadesk_demo -XAt -v ON_ERROR_STOP=1 <<'SQL'
SELECT (SELECT count(*) FROM sulimha_vat_filings WHERE status = 'active'),
       (SELECT count(*) FROM sulimha_paper_invoices WHERE invoice_date BETWEEN '2026-12-09' AND '2026-12-15'),
       (SELECT count(*) FROM sulimha_purchase_bills WHERE bill_date BETWEEN '2026-12-09' AND '2026-12-15'),
       (SELECT sulimha_vat_registered_on FROM hotel_settings);
SQL
```

**Expected:** `0|0|0|2026-12-09`. Anything else: do the reset at the end of this step first.

```bash
cd /mnt/e/lhc_cafe
read -rs -p "Demo admin password: " DEMO_PW; echo
DEMO_API=http://localhost:3100/api DEMO_ADMIN_PASSWORD="$DEMO_PW" node scripts/demo/vat-return-dry-run.mjs
unset DEMO_PW
```

**Expected:** 12 lines that start with `ok`, and at the end `DRY RUN PART A PASSED`. It works once: its sample papers stay in the demo.

**Only if** the check was not `0|0|0|2026-12-09`, or you want to run it again: rebuild the demo. This deletes everything typed in the demo, never production's data. If the demo's `.env` uses `sulimhadesk_app`, it asks for `DEMO_OWNER_URL` (docs/ird/db-role.md).

```bash
cd /mnt/e/lhc_cafe
read -rs -p "Demo admin password: " DEMO_ADMIN_PASSWORD; echo; export DEMO_ADMIN_PASSWORD
DEMO_ENV=/mnt/e/sulimhadesk_demo/.env bash scripts/demo/reset.sh
unset DEMO_ADMIN_PASSWORD
```

**Expected:** `84 migrations run`, then `done: sign in as demo_admin with DEMO_ADMIN_PASSWORD`. Then run the dry run.

## Step 11. Look at the five features

Refresh each till and PC once ("A new version of the app is ready" > **Refresh**). On production only look; save nothing for a test. Try the saving on the demo.

| | Where | On production, look | On the demo, try |
|---|---|---|---|
| 1. VAT filing (080) | Hotel > Accounts > VAT return | The months are listed first, Mangsir 2083 is not filed and due 9 Jan 2027. The Owner page reminds of it. Settings > Accountant's choices shows 25 days for the reminder | After the dry run: Mangsir is filed, and **History** shows two voided filings with their reasons |
| 2. Accountant questions (081) | Accountant questions, in the menu | 81 questions, 7 ticked "On the next sheet". JNL-Q1 to JNL-Q3 are under "Before 15 Jan 2027", area Journal; CAFE-Q31 is under "Before 13 Feb 2027" | **Download sheet (PDF)**: one page, English and Nepali |
| 3. Correct a purchase bill (082) | Hotel > Accounts > Purchases | **Correct this bill** is next to each active bill of a month not filed | Add a bill dated today, press **Correct this bill**, type a reason, change the VAT, **Save correction**: the old one says "Replaced by bill" |
| 4. Counted once (083) | Cash Drawer, Expenses, Receivables | The pages open. After the next real petty cash or receipt, the query below is no longer 0 | Record a petty cash payout and press the save button twice quickly: one CV number |
| 5. Journal (084) | Hotel > Accounts > Journal, then Paper invoices | **Paper invoices of the month** adds up; older lines say "Not recorded"; the paper invoice form asks how it was paid | Look only: Sulimha's books start on 15 Jan 2027, so no journal can be posted before that day |

```bash
sudo -u postgres psql cafenexus -XAtc "SELECT count(*) FROM action_requests"
```

**Expected:** `0` right after the deploy, more after the first payment, receipt or expense from a refreshed till.

## If something is wrong: going back

```bash
bash /mnt/e/lhc_cafe/scripts/server/rollback.sh
```

- **It restores only the API**, to the version in step 3, and asks first. **Expected:** `Rolled back to ... Health check ok.`
- **The migrations stay.** They only add, and the older API works beside them. Do not undo them. It lists 080 to 084 and app_role.sql as "differ": that is right.
- **The web is separate:** Vercel > the project > Deployments > the one before > Instant Rollback. The demo keeps the new version until you do step 9 again.
- **Do not roll the API back once a VAT filing has been voided or corrected**, or once a Sulimha purchase bill has been corrected. The older API counts a voided filing as filed, and takes a corrected bill's old version into the VAT figures as a negative line. Check first:

```bash
sudo -u postgres psql cafenexus -XAt -v ON_ERROR_STOP=1 <<'SQL'
SELECT (SELECT count(*) FROM sulimha_vat_filings WHERE status <> 'active'), (SELECT count(*) FROM sulimha_purchase_bills WHERE replaces_id IS NOT NULL);
SQL
```

**Expected:** `0|0`: you may roll back. Anything else: do not; send me the problem and we fix it forward.

- **The backups of step 2 are for a disaster only.** Restoring one loses every bill made after it.

## When it is done

Tell me "release-2 is deployed", with the answers of 5f and 5g for both databases, so the migrations can be recorded as run.

# H2b into main: server plan, pre-flight, rollback (for Dec 9 evening)

For the owner. Written 2026-12-07 with Rehearsal 1D. Nothing here has been run on the server.

What goes in: **one branch, `release-dec9-layout`**. It contains everything: main-1d (G1, D6, migration 049), hotel-h2b
(H2b slices 0 to 3, the reports piece, G1 on Sulimha's machines; migrations 045 to 048), hotel-ids (booking reference
optional, the main guest's ID at check-in), R2, R3, R4, the new hotel PDF layout, late check-in (migration 050) and
Sulimha's chart rules (admin approval, where used). Migrations: 045, 046, 047, 048, 049, 050, in that order. Nothing else.
(`release-dec9`, without the layout, late check-in and the chart rules, is no longer the candidate.)

## 1. Why the old code cannot run on the new schema

A rollback means **restoring the backup**, not deploying the old code on the migrated database. 045 alone is safe for the
old code; 046 is not. Each change, and what the old code (main today) would do with it:

| Migration | Change | What the old code does with it |
|---|---|---|
| 045 | hotel_platform_settlements, hotel_commissions: new columns (all with defaults or nullable), two CHECKs on them, two unique partial indexes on the new numbers | Nothing breaks: the old code never writes the new columns, and the defaults satisfy the CHECKs. |
| 045 | hotel_commission_guard() replaced (more columns allowed to change when paid) | Nothing breaks: it allows everything the old guard allowed. |
| 045 | hotel_print_log_doc_type_check dropped and re-added with more types | Nothing breaks: wider. |
| 045 | access bundles "Hotel front desk" / "Hotel manager" get hotel_platform | The old code reads them as ordinary bundles. |
| 046 | **posting_days: primary key (day) dropped, new primary key (book, day)** | The old code reads every row as LHC's: once Sulimha posts a day, LHC's Days screen and lock see it as posted/locked by LHC. The old double-post guard looks for the constraint name `posting_days_pkey`, so a double click on Post becomes a 500 instead of the friendly 409. |
| 046 | **day_reopens: FK (day) → (book, day)**; index replaced | The old "reopen a day" updates `posting_days WHERE day = X` with no book, so it would also reopen Sulimha's day. |
| 046 | **period_closes: unique (bs_year, bs_month) → (book, bs_year, bs_month)**; index replaced | The old month close and lock read every row: a Sulimha close (when built) would lock LHC's month. |
| 046 | **journal_entries.book; unique source index now includes book** | The old reports (Trial Balance, Day Book, ledgers, P&L, Balance Sheet, the owner's view) read every journal line with no book: the moment Sulimha posts, LHC's statements would add Sulimha's S-accounts. This is the main reason. |
| 046 | **accounts.book, accounts_book_code_chk (S-codes only in Sulimha's book), parent-book trigger** | The old Chart of Accounts lists Sulimha's S-accounts (added by 047) as LHC's. Choosing one on an LHC journal is refused by the new line trigger, with a database error. |
| 046 | **gl_line_account() trigger: a line's account must be in the entry's book** | The old code only posts LHC accounts, so its own postings pass. |
| 046 | **ledger_settings: second row (id 2, sulimha); CHECK ((id 1, lhc) or (id 2, sulimha)); unique book** | The old code reads id 1 only: fine. |
| 046 | **opening_balance_lines.book, opening_balance_log.book** | The old opening screen shows Sulimha's opening lines with LHC's. |
| 047 | Sulimha's chart (S-accounts), journal_lines.channel_id, new tables (device settlements, cash counts, chart requests) with triggers, hotel_print_log types widened | S-accounts appear in the old chart (above); the rest is new tables the old code never reads. |
| 048 | customer_receipts.sulimha_account, settlements.sulimha_account (nullable, CHECKs); Sulimha's start moves to 2027-01-15 | The old code never writes them: fine. |
| 049 | card_refunds (new table, insert-only trigger) | The old code never reads it. But a card bill cancelled with a machine refund would then look, to the old Settlements, like a bill that was never taken: the machine's settlement would show the wrong gross. |
| 050 | hotel_settings.arrivals_due_until (text, default '12:00', a CHECK on its format) | Nothing breaks: the old code never reads or writes it, and the default satisfies the CHECK. |

**So:** if anything goes wrong after 046 has run, restore the backup. Until Sulimha's book posts its first day (not before
15 Jan 2027) the old code would mostly work, but there is no reason to take that risk: the LHC ledger is empty until
Dec 16, so a restore loses nothing.

## 2. Local steps (PowerShell, your PC)

```powershell
$env:ESBUILD_BINARY_PATH = 'C:\tools\esbuild-0.27.3\package\esbuild.exe'
cd C:\Users\user\Downloads\Cafe-Nexus\Cafe-Nexus
git status
git branch --show-current
git fetch origin
git log --oneline -1 release-dec9-layout
# check before merging: it contains main-1d, hotel-h2b and hotel-ids, and merges into main without conflicts
foreach ($b in "main-1d", "hotel-h2b", "hotel-ids", "hotel-invoice-layout") { git merge-base --is-ancestor $b release-dec9-layout; if ($?) { "contains $b" } else { "MISSING $b: stop" } }
git merge-tree --write-tree --name-only main release-dec9-layout    # one line (a tree id) = no conflicts
git checkout main
git pull origin main
git merge --no-ff release-dec9-layout
cd artifacts\api-server; npx vitest run; cd ..\..
git log --oneline -5                  # check, then (after the server's migrations, step 3.6) push:
# git push origin main
```

Do **not** push until the server's migrations (3.5) have run: pushing deploys the web app on Vercel at once.

## 3. Server steps (bash, as root, in /mnt/e/lhc_cafe)

### 3.1 Where you are, and stop the API

```bash
cd /mnt/e/lhc_cafe
git status
git branch --show-current            # main
git log --oneline -1                 # write this commit down: it is the code to go back to
pm2 stop cafe-nexus-api              # nothing writes while the migrations run
```

### 3.2 Backup (first, always)

```bash
sudo -u postgres pg_dump -Fc cafenexus > /root/cafenexus-before-h2b-$(date +%F-%H%M).dump
ls -lh /root/cafenexus-before-h2b-*.dump                       # well above 0 bytes
sudo -u postgres pg_restore --list /root/cafenexus-before-h2b-*.dump | head -5   # the dump is readable
```

### 3.3 Pre-flight (read-only)

Save as `/root/preflight-h2b.sql`, run with `sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < /root/preflight-h2b.sql`:

```sql
-- nothing is written; every query only reads
SELECT count(*) AS other_sessions FROM pg_stat_activity WHERE datname = 'cafenexus' AND pid <> pg_backend_pid();  -- 0 (API stopped)
SELECT count(*) AS journal_entries FROM journal_entries;                       -- 0 before Dec 16 (the ledger is empty)
SELECT count(*) AS posted_days FROM posting_days;                              -- 0
SELECT count(*) AS month_closes FROM period_closes;                            -- 0
SELECT id, start_date, opening_status FROM ledger_settings ORDER BY id;        -- one row: 1 | 2026-12-16 | draft (or confirmed)
SELECT to_regclass('hotel_platform_settlements') AS t044;                      -- hotel_platform_settlements (044 is in)
SELECT count(*) AS has_045 FROM information_schema.columns WHERE table_name = 'hotel_platform_settlements' AND column_name = 'settlement_no';   -- 0
SELECT count(*) AS has_046 FROM information_schema.columns WHERE table_name = 'journal_entries' AND column_name = 'book';                     -- 0
SELECT to_regclass('card_refunds') AS has_049;                                 -- empty (null)
SELECT count(*) AS has_050 FROM information_schema.columns WHERE table_name = 'hotel_settings' AND column_name = 'arrivals_due_until';   -- 0
SELECT count(*) AS s_accounts FROM accounts WHERE code LIKE 'S%';              -- 0
SELECT conname FROM pg_constraint WHERE conname IN ('posting_days_pkey', 'day_reopens_day_fkey', 'hotel_print_log_doc_type_check') ORDER BY 1;  -- hotel_print_log_doc_type_check and posting_days_pkey (day_reopens_day_fkey may be missing: the production copy has none; 046 copes either way)
SELECT indexname FROM pg_indexes WHERE indexname IN ('journal_entries_source_idx', 'period_closes_one_closed_idx', 'day_reopens_day_idx') ORDER BY 1;  -- 3 rows
SELECT sulimha_books_start FROM hotel_settings WHERE id = 1;                   -- 2027-01-14 (048 moves it to 2027-01-15)
SELECT name FROM access_bundles WHERE name IN ('Hotel front desk', 'Hotel manager') ORDER BY 1;   -- 2 rows
```

If any answer differs, stop and send it to me before going on.

### 3.4 Copy the migration files

Main is pushed only after the migrations have run (3.7), so take the files from the reviewed branch, already on GitHub:
`release-dec9-layout`. The server's checkout stays on main; `git show` only reads the files.

```bash
cd /mnt/e/lhc_cafe && git fetch origin release-dec9-layout
for f in 045_hotel_usd_numbers_bundles 046_ledger_books 047_sulimha_chart 048_sulimha_intercompany 049_card_refunds 050_late_arrival; do git show origin/release-dec9-layout:db/migrations/$f.sql > /tmp/${f%%_*}.sql; done
ls -l /tmp/04[5-9].sql /tmp/050.sql   # six files, none empty
head -3 /tmp/046.sql               # starts with "-- 046_ledger_books.sql"
```

### 3.5 Run 045 to 050, in order, each in its own transaction

```bash
for n in 045 046 047 048 049 050; do
  echo "== $n"; sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < /tmp/$n.sql || { echo "STOPPED at $n"; break; }
done
```

Each file is one BEGIN ... COMMIT: a failure rolls that file back and the loop stops. Then restore (section 4) or send
me the message.

### 3.6 Read-only checks after the migrations

```sql
SELECT code, name FROM ledger_books ORDER BY 1;                                 -- lhc, sulimha
SELECT id, book, start_date, opening_status FROM ledger_settings ORDER BY id;   -- 1 lhc 2026-12-16 ... | 2 sulimha 2027-01-15 draft
SELECT book, count(*) FROM accounts GROUP BY 1 ORDER BY 1;                      -- lhc (unchanged count) | sulimha (the S-chart)
SELECT count(*) FROM journal_entries WHERE book <> 'lhc';                       -- 0
SELECT conname FROM pg_constraint WHERE conname IN ('posting_days_book_day_pkey', 'day_reopens_book_day_fkey', 'accounts_book_code_chk', 'ledger_settings_book_row_chk') ORDER BY 1;  -- 4 rows
SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'hotel_print_log_doc_type_check';   -- includes device_settlement
SELECT count(*) FROM card_refunds;                                              -- 0
SELECT sulimha_books_start, arrivals_due_until FROM hotel_settings WHERE id = 1;   -- 2027-01-15 | 12:00
```

### 3.7 Deploy

Push main from your PC now (Vercel builds the web app), then on the server:

```bash
cd /mnt/e/lhc_cafe
./deploy.sh
pm2 status cafe-nexus-api
pm2 logs cafe-nexus-api --lines 30 --nostream
curl -s https://api.sulimhadurbar.com/api/healthz
```

### 3.8 Checks in the app (read-only, nothing filled or confirmed)

- Chart of Accounts: no S-account in LHC's chart; the opening balances unchanged.
- Hotel > Accounts (admin): Sulimha's chart, "not approved yet"; Days empty.
- Settlements: opens; Orders: cancelling a card bill asks how it was refunded (do not complete it).

## 4. If something fails: restore

Restore into a new database and swap the names, so nothing created by 045 to 050 is left behind:

```bash
pm2 stop cafe-nexus-api
sudo -u postgres createdb cafenexus_restore
sudo -u postgres pg_restore -d cafenexus_restore /root/cafenexus-before-h2b-<date-time>.dump
sudo -u postgres psql -c "ALTER DATABASE cafenexus RENAME TO cafenexus_failed_h2b;"
sudo -u postgres psql -c "ALTER DATABASE cafenexus_restore RENAME TO cafenexus;"
cd /mnt/e/lhc_cafe && git checkout <the commit written down in 3.1> && cd artifacts/api-server && pnpm run build && cd ../.. && pm2 restart cafe-nexus-api
```

Then put main back on GitHub (`git revert -m 1 <merge commit>` on your PC and push, or Vercel's Instant Rollback to the
previous deployment) so the web app matches the old API, and run the 3.3 pre-flight again: every answer as before.
Keep `cafenexus_failed_h2b` until we have looked at it; drop it later with `sudo -u postgres dropdb cafenexus_failed_h2b`.

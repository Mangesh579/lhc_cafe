# Cafe Nexus go-live plan (LHC), version 2

For the owner (admin), the accountant and the supervisors. Version 2, written 2026-12-03 from the owner's answers of the same day; it replaces version 1 (2026-11-29).

The ledger starts on **Poush 1, 2083 (2026-12-16)**. The opening balances are **as at the close of 2026-12-15**.

Tick each box ☐ → ☑ as it is done, and write the date beside it.

**Companion files:**
- [golive/opening-balances.md](golive/opening-balances.md): the sheet the accountant fills in;
- [golive/training-cafe.md](golive/training-cafe.md), [golive/training-reception.md](golive/training-reception.md) and [golive/training-accountant.md](golive/training-accountant.md): one page each;
- the server scripts [rehearsal.sh](../scripts/server/rehearsal.sh), [backups.sh](../scripts/server/backups.sh) and [healthcheck.sh](../scripts/server/healthcheck.sh).

"CoA" means the Chart of Accounts page.

## 1. Timeline

| Date | What | Owner | ☐ |
|---|---|---|---|
| Thu Dec 3 | This plan. Send the opening-balance sheet to the accountant | Owner | ☐ |
| Mon Dec 7 | **Rehearsal 1** on a copy of production (part 3) | Owner runs it; accountant does steps 4 to 9 | ☐ |
| Tue Dec 8 | Fix what rehearsal 1 found: code only for blockers | Developer | ☐ |
| Wed Dec 9 | Logins and role bundles on production (part 4) | Owner | ☐ |
| Wed Dec 9 | Server: the new backups.sh and its two cron lines, the old broken cron line deleted, health check, uptime checker, daily email (part 6) | Owner | ☐ |
| **Thu Dec 10** | **Freeze.** Last deploy, tagged `golive-freeze` (part 7) | Owner, developer | ☐ |
| Fri Dec 11, 10:00 | **Rehearsal 2** on the frozen build, with the accountant's draft opening figures and the timed restore drill | Owner, accountant | ☐ |
| Fri Dec 11, 15:00–16:00 | Training: café staff and supervisors | Supervisor | ☐ |
| Sun Dec 13, 11:00–12:30 | Training: reception | Reception lead | ☐ |
| Mon Dec 14, 10:00–12:00 | Training: accountant. Then the accountant confirms the 21 expense mappings and every rate in part 5 | Accountant | ☐ |
| **Tue Dec 15** | The café **closes early**. Drawer counted and signed by two people. Physical stock count. Bank statements at close. An extra backup after closing | Supervisor, head chef, head barista; owner | ☐ |
| **Wed Dec 16, before the first bill** | The ledger starts. Opening balances entered as at the close of Dec 15 (Fill from the app, then the typed rows) and **confirmed before the first bill**. If a bill has already been made, use only typed figures as at 2026-12-15: a fill after the first sale is refused | Owner enters and confirms (admin); accountant beside him | ☐ |
| Thu Dec 17 | Dec 16 posted | Accountant | ☐ |
| Dec 16–23 | First-week monitoring (part 8) | Owner daily; developer on call | ☐ |
| Sat Dec 19 | Dec 16 locks: check the lock and that no day is waiting to be posted | Accountant | ☐ |
| about Jan 18 | First month close (Poush ends 2027-01-14) | Accountant | ☐ |

## 2. Before the start: settings checklist

| ☐ | What | Where | Who | By |
|---|---|---|---|---|
| ☐ | The accountant's **final** opening figures (sheet: [golive/opening-balances.md](golive/opening-balances.md)) | Paper | Accountant | **Dec 15** |
| ☐ | Opening balances entered and confirmed before the first bill | CoA > Opening balances | Owner (admin), accountant beside him | Dec 16, before opening |
| ☐ | Opening supplier bills still owed, one by one | Suppliers > Opening bill | Accountant | Dec 16 |
| ☐ | Opening staff advances | Payroll > Advances > Opening advance | Accountant | Dec 16 |
| ☐ | Menu categories: each one Food or Beverage | CoA > Menu categories | Accountant | Dec 14 |
| ☐ | The 21 expense mappings (part 5a) | CoA > Expense categories | Accountant | Dec 14 |
| ☐ | Every unverified rate (part 5b) | CoA > Taxes; Payroll > Rules | Accountant | Dec 14 |
| ☐ | VAT stays **off** (not registered) | CoA > Taxes | Owner | always |
| ☐ | Default credit limit | Receivables > Change defaults | Owner | Dec 14 |
| ☐ | Sulimha Durbar: customer record, PAN, breakfast price Rs 800 | Hotel > Settings; Receivables | Owner | Dec 14 |
| ☐ | Card fees: Nabil 2.75%, HBL 3%; settlement start date Dec 16 | Settlements > Settings | Accountant | Dec 14 |
| ☐ | The accountant's PC region is **English (India)** (Windows Settings > Time & language > Language & region > Regional format), not only the digit grouping: Excel's lakh commas need the whole India format (rehearsal 1C). Open one Excel download and check 1,00,000 | Windows on the accountant's PC | Accountant (owner checks) | Dec 14 |
| ☐ | Employees and salaries before the Poush payroll | Payroll > Employees | Owner | Dec 31 |
| ☐ | Migrations 001 to 038 recorded as run (HANDOFF.md). No new migration before go-live | — | Owner | done |

## 3. Dress rehearsal (Dec 7, again on Dec 11)

**Where:** on the server, in a copy database called `cafenexus_rehearsal`.

**What it never touches:** production. The script's SQL refuses to run on any other database, and it has no option to name one.

**Setup (as root, in /mnt/e/lhc_cafe):**
```bash
git pull
bash scripts/server/rehearsal.sh setup        # dump of cafenexus (read-only) → cafenexus_rehearsal; times are logged
bash scripts/server/rehearsal.sh start-date   # on the copy only: ledger start 2026-11-17 (Mangsir 1), opening = draft
bash scripts/server/rehearsal.sh api          # second API on port 3001, no emails, no calendar sync
```
- **The frontend on a laptop:** `VITE_API_BASE=http://<server>:3001/api pnpm --filter @workspace/lhc-cafe dev`.
- **Log:** the times and results go to `/mnt/e/lhc_cafe_rehearsal/rehearsal-log.txt`.

| # | Do | Expect | Who | ☐ |
|---|---|---|---|---|
| 1 | Type the accountant's draft opening balances as at 2026-11-16, then confirm. Do not use **Fill from the app** once sales, receipts or bills dated on or after the start are in the app: they would count twice, and the confirm refuses it (rehearsal 1) | Balanced; the 3050 figure explained | Owner, accountant | ☐ |
| 2 | Post every real day from Mangsir 1 (Nov 17) to yesterday, one by one. Write down the time per day and each problem | Every problem fixed or decided | Accountant | ☐ |
| 3 | One scripted day on the copy:<br>- a cash sale;<br>- a split QR + card bill;<br>- a credit sale;<br>- an NC bill;<br>- a loyalty reward;<br>- the breakfast invoice to Sulimha;<br>- a receipt with TDS;<br>- a purchase bill;<br>- an expense with TDS;<br>- petty cash;<br>- a card settlement;<br>- drawer close with a Rs 50 difference | Each posts. The entries match part 3 of [golive/training-accountant.md](golive/training-accountant.md) | Supervisor, accountant | ☐ |
| 4 | **Day-post check:** `bash scripts/server/rehearsal.sh check` | Trial balance 0.00. No unbalanced entry. No 1300/2100 line without a party. Each control account equals its screen: 1300 Receivables, 2100 Suppliers, 2250 TDS payable, 1460 TDS receivable, 2350 Advance fees, 1100 drawer count | Accountant | ☐ |
| 5 | **VAT off** | `vat_enabled` false; 2200 is 0; no bill numbered TI- | Accountant | ☐ |
| 6 | **Month lock:** try to change a sale on a locked day; then the admin reopens the day with a reason, changes it, and it locks again | Refused while locked (the accountant cannot reopen); the reopen is in the audit log and Day reopens; the change is reversed on the day it is made (the reopened day's entries stay as posted); the day locks again 4 days after the reopen | Owner, accountant | ☐ |
| 7 | **Reversal:** void a receipt and make a credit note for a sale on a posted day that is not locked yet (a locked day refuses both until the admin reopens it) | The reversal and the corrected entry land on today; the posted day's entries are unchanged | Accountant | ☐ |
| 8 | **Month close** of Mangsir (after its days lock) | No blockers; trial balance, P&L and Balance Sheet balance | Accountant | ☐ |
| 9 | Download every report as Excel and PDF | Same totals as the screen | Accountant | ☐ |
| 10 | **Backup and restore drill, timed:** `bash scripts/server/rehearsal.sh restore-drill` (a fresh dump restored), then `bash scripts/server/rehearsal.sh restore-drive` (the latest file on Google Drive downloaded and restored) | Each under **30 minutes**; row counts match. Write both times here: local ____ min, from Drive: **4 s to download and 9 s to restore** (one rehearsal, 28 Dec 2026, the owner's word: the encrypted Drive copy of the live database, a 2.5 MB dump; the counts of orders, the audit log, bill prints and reservations matched live) | Owner | ☐ |
| 11 | `bash scripts/server/rehearsal.sh cleanup` | Both copies dropped; port 3001 free | Owner | ☐ |

**After each rehearsal:** send the developer the log file and the list of problems. Each problem must be **fixed**, or **decided**, before Dec 10.

## 4. People, logins and role bundles (Dec 9)

One login per person; no shared logins. Remove anyone who has left. Each role gets the bundles below in Users > Page access.

| Person | Job | Role | Bundles | ☐ |
|---|---|---|---|---|
| Owner | Admin | admin | (everything, fixed) | ☐ |
| Usha | Head barista | head_barista | Head barista (standard) | ☐ |
| Anupama | Head barista | head_barista | Head barista (standard) | ☐ |
| Sangam | Head chef | head_chef | Head chef (standard) + Kitchen and stock | ☐ |
| Kumar | Head chef | head_chef | Head chef (standard) + Kitchen and stock | ☐ |
| (accountant) | Accountant | accountant | Accountant (standard) + Bookkeeping | ☐ |
| (supervisors) | Supervisor | supervisor | Supervisor (standard) | ☐ |
| (café staff) | Staff | staff | Staff (standard) | ☐ |
| (receptionists) | Reception | reception | Reception (standard) + Hotel front desk | ☐ |
| (housekeeping) | Housekeeping | housekeeping | Housekeeping (standard) | ☐ |

**Check each person's access before Dec 10:**
- log in as them and open their pages;
- no café staff login shows costs, salaries or the ledger;
- reception sees only the hotel screens;
- the separation-of-duty box on each role in Page access is empty, or each warning is accepted in writing.

## 5. Rates and mappings the accountant confirms (by Dec 14)

### 5a. The 21 expense mappings (CoA > Expense categories, "Confirm" on each)
Check query, read-only: `SELECT count(*), count(confirmed_by) FROM expense_account_map;`. It must give **21, 21**.

| ☐ | Category | Account | ☐ | Category | Account |
|---|---|---|---|---|---|
| ☐ | Food ingredients | 1400 Inventory - Kitchen | ☐ | Electricity | 6200 Electricity and water |
| ☐ | Coffee beans and tea | 1410 Inventory - Drinks | ☐ | Water | 6200 Electricity and water |
| ☐ | Milk and dairy | 1400 Inventory - Kitchen | ☐ | Salaries | 6000 Salaries (refused from Poush: payroll only) |
| ☐ | Beverages and drink ingredients | 1410 Inventory - Drinks | ☐ | Rent | 6100 Rent |
| ☐ | Bakery and confectionery | 1400 Inventory - Kitchen | ☐ | Internet and telephone | 6300 Telephone and internet |
| ☐ | Sauces and spices | 1400 Inventory - Kitchen | ☐ | Equipment repairs | 6700 Repairs and maintenance |
| ☐ | Packaging | 5300 Operating consumables | ☐ | Laundry | 7100 Other expenses |
| ☐ | Other kitchen consumables | 5300 Operating consumables | ☐ | Pest control | 7100 Other expenses |
| ☐ | Cooking gas | 5300 Operating consumables | ☐ | Other administrative | 7100 Other expenses |
| ☐ | Cooking oil | 5300 Operating consumables | ☐ | Bank and card charges | 7000 |
| ☐ | Cleaning supplies | 5300 Operating consumables | | | |

### 5b. Unverified rates (each says "not confirmed" until the accountant confirms it)
| ☐ | Rate | Set now | Source to check | Where |
|---|---|---|---|---|
| ☐ | VAT | 13% | VAT Act 2052 | CoA > Taxes |
| ☐ | TDS: service, VAT bill | 1.5% | Income Tax Act 2058, s.88 and the Finance Act 2083 | CoA > Taxes |
| ☐ | TDS: service, PAN bill | 15% | same | CoA > Taxes |
| ☐ | TDS: contract above Rs 50,000 | 1.5% | same, s.89 | CoA > Taxes |
| ☐ | TDS: salary (first slab) | 1% | Finance Act 2083 | CoA > Taxes |
| ☐ | TDS: rent | inactive (TDS or local rent tax?) | Income Tax Act; ward office | CoA > Taxes |
| ☐ | TDS base | before VAT | accountant's practice | CoA > Taxes |
| ☐ | Receipt TDS default | 15% now; 1.5% after VAT registration | same | CoA > Taxes |
| ☐ | SSF employee / employer | 11% / 20% | Social Security Act 2074 and its rules | Payroll > Rules |
| ☐ | Gratuity | 8.33% | Labour Act 2074 | Payroll > Rules |
| ☐ | Festival allowance | 1 month | Labour Act 2074 | Payroll > Rules |
| ☐ | Retirement deduction cap | Rs 5,00,000 or one third | Income Tax Act | Payroll > Rules |
| ☐ | Social security tax waived for SSF members | yes | Finance Act 2083 | Payroll > Rules |
| ☐ | Minimum wage | (empty) | the latest Minimum Wage Notice | Payroll > Rules |
| ☐ | Tax slabs 2083/84, single and couple | only the first slab is entered | Finance Act 2083: add every higher slab | Payroll > Rules > Income tax slabs |
| ☐ | Abbreviated invoice limit | Rs 10,000 | VAT Rules 2053, rule 17; IRD | CoA > Taxes |
| ☐ | Course VAT (each course) | taxable 13% | VAT Act schedule 1 (education) | School > Courses |
| ☐ | Fines and pay deductions go to 4200 Other income | (decision) | accountant | — |

## 6. Server: backups, health, email (Dec 9)
Claude Code cannot change the server's crontab. The owner does these steps on Dec 9, as root.

**What runs today (owner, 2026-12-03):**
- `/home/lhc_cafe/backups.sh` at 10:00 UTC daily: `sudo -u postgres pg_dump` to a plain .sql, `rclone copy` to `gdrive:CafeNexusBackups`, 14 days kept locally.
- A second line, `0 3 * * * pg_dump -U cafeadmin …`, writes to a folder that does not exist and has never run. **It is deleted, and no third job is added.**

**The new backups.sh** ([scripts/server/backups.sh](../scripts/server/backups.sh)) replaces the old one in the same place. Each run:
1. Makes a compressed dump (`pg_dump -Fc`) named `cafenexus_YYYYMMDD_HHMM.dump` in Nepal time, so the two daily runs never overwrite each other.
2. Checks the dump is not empty and that `pg_restore` can read it.
3. Copies it to Drive with `rclone copy` and checks the file is there with the same size. Drive keeps everything: it copies, never syncs.
4. Keeps the last **28** dumps locally. The old plain .sql files keep the 14-day rule until they are gone.
5. Writes the backup stamp the Owner page reads, only when all of the above worked.
6. On any failure, writes `FAILED` to the log and emails the owner (the app's Resend key and ADMIN_ALERT_EMAIL).
7. **Optional rclone crypt:** set `CRYPT_REMOTE=` in `/home/lhc_cafe/backups.env` (a crypt remote made with `rclone config`) and the copy goes there encrypted. Without it, the copy goes to gdrive:CafeNexusBackups as now.

**Steps (Dec 9):**
```bash
cd /mnt/e/lhc_cafe && git pull                                   # the script arrives with the code
crontab -l > /home/lhc_cafe/crontab.before-2026-12-09            # keep a copy of the current crontab
grep -nE 'pg_dump|rclone|/home|/mnt|DIR=|BACKUP' /home/lhc_cafe/backups.sh   # read-only: the folder the old script writes to
nano scripts/server/backups.sh                                   # only if that folder is not /home/lhc_cafe/backups: set BACKUP_DIR (or put BACKUP_DIR=… in /home/lhc_cafe/backups.env)
cp /home/lhc_cafe/backups.sh /home/lhc_cafe/backups.sh.old       # the old script, kept
cp scripts/server/backups.sh /home/lhc_cafe/backups.sh
bash /home/lhc_cafe/backups.sh                                   # one run by hand: it must end with "OK cafenexus_…"
ls -lh /home/lhc_cafe/backups | tail -3
rclone lsl gdrive:CafeNexusBackups | tail -3
cat /mnt/e/lhc_cafe/last_backup.txt                              # the stamp; the Owner page shows the backup as fresh
crontab -e
```
In `crontab -e`:
- **delete** the old 10:00 UTC line (`0 10 * * * … backups.sh`);
- **delete** the broken `0 3 * * * pg_dump -U cafeadmin …` line;
- **add exactly these two lines** (UTC: 14:00 and 22:00 Nepal time):
```
15 8 * * *  bash /home/lhc_cafe/backups.sh >> /home/lhc_cafe/backups.log 2>&1
15 16 * * * bash /home/lhc_cafe/backups.sh >> /home/lhc_cafe/backups.log 2>&1
```
Then check the next morning: `grep -E 'OK|FAILED' /home/lhc_cafe/backups.log | tail -4`.

**Also on Dec 9:**
```bash
pm2 startup     # prints a command if pm2 would not come back after a reboot; run what it prints, then: pm2 save
grep -E 'BACKUP_STAMP_PATH|ADMIN_ALERT_EMAIL|CRON_SECRET|RESEND' .env | sed 's/=.*/=…/'
```
- BACKUP_STAMP_PATH in `.env` must be `/mnt/e/lhc_cafe/last_backup.txt`, the path backups.sh writes.

**Health:**
- Free external uptime checker: watch `https://api.sulimhadurbar.com/api/healthz` only, every 5 minutes, alerts to the owner's email. It sees nothing else.
- Server cron, in the same `crontab -e`: `*/5 * * * * bash /mnt/e/lhc_cafe/scripts/server/healthcheck.sh >> /home/lhc_cafe/health.log 2>&1`. After two failures in a row it restarts the API once and logs it. This is a health check, not a backup job.

**Daily email (to the owner, at the same time as the stock email):**
- In the external cron service, the low-stock job calls `/api/alerts/low-stock-check?secret=…`.
- Add a second job at **the same time**, calling `https://api.sulimhadurbar.com/api/alerts/daily-summary?secret=<CRON_SECRET>`.
- ADMIN_ALERT_EMAIL is the owner's address.
- Check: run the job once from the cron service and the email arrives.

## 7. Freeze from Thu Dec 10

**Frozen:** no deploy touches these, except a fix for a blocker that the owner approves, with the full test suite green:
- posting, the ledger, VAT, TDS, payroll;
- the cash drawer, orders and POS;
- invoice and voucher series, reports, the access defaults.

No new migration and no dependency update before Dec 23.

**Allowed:** settings, users and bundles, calendar-sync links and documentation.

**The hotel must not touch** LHC's:
- journal, posting days, ledger settings, accounts, expense map or period lock;
- invoice and voucher series, orders, drawer or settlements;
- VAT switch or rates.

Reception keeps using the hotel folio and payments, and **Sulimha's money stays outside LHC's books**. The breakfast invoice to Sulimha is the only hotel item that posts to LHC.

**Deploy (blockers only, during the freeze):**
1. Local:
   - tests green;
   - merge from the terminal;
   - push main.
2. Server:
   - backup: `sudo -u postgres pg_dump -Fc cafenexus > /mnt/e/lhc_cafe_backup_before_<what>_$(date +%Y%m%d_%H%M).dump`;
   - `bash deploy.sh`;
   - `curl -s https://api.sulimhadurbar.com/api/healthz`.

**Rollback:**
- **Code:**
  - locally, `git revert -m 1 <merge commit>` and push main;
  - on the server, `bash deploy.sh`;
  - Vercel follows main by itself.
- **Database:**
  - migrations only add, and are never undone;
  - restore from the backup taken before the deploy only if data is damaged, and only on the owner's decision. It takes about the time measured in rehearsal step 10: from Drive, 4 s to download and 9 s to restore a 2.5 MB dump (one rehearsal, 28 Dec 2026, the owner's word).

## 8. First week (Dec 16–23)

| When | What | Who |
|---|---|---|
| 9 am daily | Owner page: backup age, posting lines (A1, A2, A12, A13), hotel lines | Owner |
| Daily | Post yesterday; clear its problems the same day | Accountant |
| Daily | `pm2 logs cafe-nexus-api --err --lines 100` and `tail /home/lhc_cafe/health.log` and `grep -E 'OK\|FAILED' /home/lhc_cafe/backups.log \| tail -2` | Owner |
| Every 5 min | The external uptime checker emails the owner when `/api/healthz` fails (it sees nothing else). The server health check restarts the API after two failed checks and writes that to `health.log` only (no email). From the backup-watch deploy on, it also emails ADMIN_ALERT_EMAIL (through Resend, as backups.sh does) once when a log-archive-copy, archiver or restore-rehearsal warning starts and once when it clears (docs/server/backup-watch.md) | automatic |
| Daily, stock email time | Daily summary email arrives | Owner checks |
| Daily | Errors and screenshots sent to the developer the same day; blockers only | Owner, developer |

## 9. When the server stops
Work on the server, in this order:
1. `pm2 status`, then `pm2 logs cafe-nexus-api --lines 50`, then `pm2 restart cafe-nexus-api`.
2. `sudo service postgresql status`.
3. `sudo systemctl status cloudflared`. The tunnel is what serves https://api.sulimhadurbar.com.
4. Check power and internet.

Meanwhile, write paper bills and enter them later; a backdated order uses the paid date.

**Who to call:**
- developer: ____________
- internet provider: ____________
- electrician / UPS: ____________
- accountant: ____________

## 10. Routine after go-live

| | Supervisor | Accountant | Admin (owner) |
|---|---|---|---|
| **Daily** | Open the drawer with the opening cash. Bills and payments by the right mode. Close and count the drawer at night, with a note for any difference. | Post yesterday and fix problems. Receipts and supplier payments. Card and QR settlements. | Owner page and "needs attention". Daily email. |
| **Weekly** | Low stock and orders. Count key items. | Overdue receivables and payables. Missing TDS certificates. Sulimha transfers. Overdue course fees. | Backup stamp fresh. Margins (Reports > P&L). |
| **Monthly** | Drawer differences reviewed. | Payroll draft before month end. Month close after the last day locks. TDS deposit by the 25th. VAT return by the 25th (once VAT is on). SSF by the 15th (once registered). | Approve the payroll. P&L and Balance Sheet. Restore drill (`rehearsal.sh restore-drill` and `restore-drive`, then `cleanup`). |

## 11. Questions for IRD before VAT registration
These are unchanged from version 1.
1. Turnover threshold for a café and barista school, and from when.
2. Are course fees taxable or exempt?
3. Breakfasts to Sulimha: goods or service? Does Sulimha withhold TDS on them, and at what rate?
4. Abbreviated invoices for walk-in sales: allowed? What must every invoice show?
5. VAT returns monthly or quarterly? Is the deadline the 25th?
6. CBMS: must LHC connect? From when? Test credentials?
7. Must the billing software be approved before VAT invoices are issued? The pack in [ird/](ird/) prepares this.
8. Record retention: how many years, and in what form?

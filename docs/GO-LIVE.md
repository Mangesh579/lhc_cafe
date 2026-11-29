# Cafe Nexus go-live checklist (LHC)

For the owner (admin) and the accountant. Work top to bottom. Tick each box. Written 2026-11-29; the ledger starts on **Poush 1, 2083 (2026-12-16)**.

"CoA" means the Chart of Accounts page.

## 1. Before the ledger start (by 2026-12-16)

| ☐ | What | Where in the app | Who | If skipped |
|---|---|---|---|---|
| ☐ | **Opening balances:** type banks, equipment and equity; check receivables, payables, inventory and cash (filled from the system); then confirm | CoA > Opening balances | Owner types; accountant confirms | No day can be posted (a "fix" problem). Owner view A12 stays red. |
| ☐ | **Opening supplier bills** still owed | Suppliers > Opening bill | Accountant | Payables and 2100 start too low. |
| ☐ | **Opening staff advances** | Payroll > Advances > "Opening advance" | Accountant | Advances are never recovered on payslips. |
| ☐ | **Menu categories:** each one is Food or Beverage | CoA > Menu categories | Accountant | A sale in an unmarked category blocks posting that day. |
| ☐ | **Expense categories:** check each account and confirm | CoA > Expense categories | Accountant | An unmapped category blocks posting. An unconfirmed one shows a warning. |
| ☐ | **VAT rate** 13% (UNVERIFIED): confirm. Keep VAT **off** until registered | CoA > Taxes | Accountant | VAT cannot be switched on later until the rate is confirmed. |
| ☐ | **TDS types** (UNVERIFIED): service with VAT bill 1.5%, PAN bill 15%, contract 1.5% above Rs 50,000, salary 1%. Rent stays inactive (TDS or local rent tax?). Confirm or correct each | CoA > Taxes | Accountant | Every TDS line shows "rate not confirmed". Owner view A11 stays on. |
| ☐ | **TDS base:** before VAT on a VAT bill (default) or the whole amount | CoA > Taxes (TDS base) | Accountant | The default "excluding VAT" is used. |
| ☐ | **Receipt TDS default rate:** 15% before VAT registration, 1.5% after (UNVERIFIED). Confirm | CoA > Taxes (TDS receivable rate) | Accountant | It is only a pre-fill. The warning (TDS above the default) uses it. |
| ☐ | **Payroll rules:** gratuity 8.33%, festival allowance, SSF 11% + 20%, deduction caps, minimum wage (UNVERIFIED). Confirm | Payroll > Rules | Accountant | The first payroll cannot be approved. |
| ☐ | **Tax slabs 2083/84:** only the first slab is in (1% up to Rs 10 lakh). Add the higher slabs from the Finance Act, check the couple slab, confirm | Payroll > Rules > Income tax slabs | Accountant | Approval is refused for anyone above Rs 10 lakh a year, and unconfirmed slabs block approval. |
| ☐ | **Fines and other pay deductions:** they go to 4200 Other income. Keep that, or ask for a change to the salary expense | (decision; a change is a code change) | Accountant | They stay in 4200. |
| ☐ | **Each course's VAT treatment:** taxable 13% by default, exempt only if confirmed | School > Courses | Accountant | Fees carry VAT once VAT is switched on. |
| ☐ | **Default credit limit** for customers | Receivables > Change defaults | Owner | No credit-limit warning at all. |
| ☐ | **Sulimha Durbar:** choose its customer record; enter its PAN; breakfast price Rs 800 | Room Stays > Settings; Receivables > Sulimha > PAN | Owner | Breakfasts cannot be billed. Tax invoices print without its PAN. |
| ☐ | **Sulimha's TDS:** the rate it withholds (and whether TDS applies to breakfast, which may count as goods), and when its certificates come | (agree with Sulimha; record on each receipt) | Accountant | Receipts show "waiting for certificate" (A4). The TDS receivable register is incomplete. |
| ☐ | **Card fees:** Nabil 2.75%, HBL 3%; the settlement start date | Settlements > Settings | Accountant | Fee warnings are wrong. Settlements start from the wrong day. |
| ☐ | **Users and roles:** one login per person; reception logins; remove leavers; check that each person's role is right | Users | Owner | Wrong people see money or salaries. |
| ☐ | **Employees and salaries** before the Poush payroll (Poush ends 2027-01-14) | Payroll > Employees | Owner | 14 Jan cannot be posted until the payroll is approved or marked "no payroll". |
| ☐ | **First payroll month** is Poush 2083: from then, no salary as an Expense | (rule) | Accountant | Salary expenses are refused from the first payroll month. |
| ☐ | **Backup stamp:** BACKUP_STAMP_PATH in the server .env, plus `date -Is > /mnt/e/lhc_cafe/last_backup.txt` at the end of the nightly backup | Server | Owner | Owner view shows only a reminder, never a missed backup. |
| ☐ | **Daily email:** a cron call at 16:15 UTC to `/api/alerts/daily-summary?secret=<CRON_SECRET>`; ADMIN_ALERT_EMAIL set | Cron service; server .env | Owner | No 10 pm summary email. |
| ☐ | **Migrations** 001 to 029 recorded as run | HANDOFF.md "Applied on the server" | Owner | The app fails where a table is missing. |

## 2. Rehearsal on a copy of the database
- **Set up (server):**
  - restore last night's dump into **cafenexus_rehearsal** (see 3);
  - run a second API on port 3001 against it: `DATABASE_URL=postgres://…/cafenexus_rehearsal PORT=3001 node artifacts/api-server/dist/index.mjs`;
  - point a local frontend at it (VITE_API_BASE).
- **The start date:** on the copy only, set the ledger start to 7 days ago so the days can be posted:
  ```sql
  UPDATE ledger_settings SET start_date = current_date - 7;
  ```
  Never run this on cafenexus.
- **Posting:** after each step, post the day (CoA > Post a day) and check the entry.

| # | Do | Expect |
|---|---|---|
| 1 | Cash sale Rs 1,000 (food) | Dr 1100 1,000 / Cr 4000 1,000. The drawer expects +1,000. |
| 2 | Hotel breakfast: 2 guests to Sulimha | Dr 1300 (Sulimha) 1,600 / Cr 4020 1,600 |
| 3 | Receipt from Sulimha by bank: Rs 1,360 + TDS 240 (15%) on that invoice | Dr 1200 1,360, Dr 1460 240 / Cr 1300 1,600. The TDS receivable register shows it "waiting for certificate". |
| 4 | Purchase bill on credit: milk Rs 5,000 | Dr 1400 5,000 / Cr 2100 5,000 |
| 5 | Expense Rs 10,000, PAN bill, TDS 15%, paid by bank (Nabil) | Dr expense 10,000 / Cr 1200 8,500, Cr 2250 1,500. The TDS payable report lists 1,500. |
| 6 | Course Rs 30,000 (20 days); admit; receipt Rs 15,000 | Dr 1300 30,000 / Cr 2350 30,000, then the receipt |
| 7 | Withdraw after 5 days taught, then refund the money released | Earned 7,500. FC 22,500 (Dr 2350 / Cr 1300). Rs 7,500 released. RF 7,500 (Dr 1300 / Cr bank). |
| 8 | Payroll: one employee, basic 20,000, approved (in Poush) | Dr 6000 20,000, Dr 6060 1,666 / Cr 2300 19,800, Cr 2250 200, Cr 2330 1,666 |
| 9 | Month close of the rehearsal month (after its days lock) | No blockers. TB balanced. P&L check ok. BS balanced. |
| 10 | On the copy, switch VAT on from tomorrow; next day sell Rs 1,000 | Total 1,130. A TI- number. Next month's VAT return shows output 130. Filing: Dr 2200 / Cr bank. |
| 11 | Download every report as Excel and PDF | Opens. Same totals as the screen. Lakh commas. |

- **Compare:**
  - Receivables total = 1300;
  - Suppliers total = 2100;
  - TDS payable report = 2250, and the TDS receivable register = 1460;
  - the Advance course fees report = 2350;
  - the payroll register net less paid = 2300;
  - the drawer count = 1100.
- **Clean up:** drop cafenexus_rehearsal afterwards.

## 3. Backup, restore, and when the server stops
- **Drill (monthly):**
  - `sudo -u postgres pg_dump cafenexus > ~/backups/drill.sql`
  - `sudo -u postgres createdb cafenexus_restore_test`
  - `sudo -u postgres psql cafenexus_restore_test -f ~/backups/drill.sql`
  - compare `SELECT count(*) FROM orders;` and `SELECT count(*) FROM journal_lines;` in both databases;
  - then `sudo -u postgres dropdb cafenexus_restore_test`.
- **Google Drive:** once a month, download one backup from Drive and restore it the same way.
- **If the app stops** (on the server, in order):
  1. `pm2 status`, then `pm2 logs cafe-nexus-api --lines 50`, then `pm2 restart cafe-nexus-api`.
  2. `sudo service postgresql status`.
  3. `sudo systemctl status cloudflared`. The tunnel is what serves https://api.sulimhadurbar.com.
  4. Check power and internet.
- **Who to call:**
  - developer: ____________
  - internet provider: ____________
  - electrician / UPS: ____________
  - accountant: ____________
- **Meanwhile:** keep handwritten bills and enter them later. Backdated orders use the paid date.

## 4. Questions for IRD before registering for VAT
1. Which turnover threshold applies to a café and barista school (mixed goods and services), and from which date must we register?
2. Are barista course fees taxable or exempt (education)?
3. Are Sulimha Durbar's breakfasts a supply of goods or a service, and must Sulimha withhold TDS on them? At what rate?
4. Is an abbreviated tax invoice allowed for walk-in sales? What must every invoice show?
5. Monthly or quarterly VAT returns for us? Is the deadline the 25th?
6. **CBMS:** must LHC connect its billing to CBMS (real-time invoice sync)? From what turnover or date? How do we get test credentials and approval of the billing software?
7. Must the billing software be registered or certified with IRD before we issue VAT invoices?
8. How long must records be kept, and in what form (paper or electronic)?

**If CBMS applies, step 9 builds:**
- an outbox of every tax invoice and credit note, sent to CBMS in real time with retries;
- a sync status on each invoice ("sent", "failed", "pending"), shown on reprints;
- a daily "not synced" check in the owner view;
- the IRD field set (PAN, fiscal year, bill numbers, amounts, buyer PAN);
- IRD's test mode first, then live with the issued credentials.

## 5. Routine

| | Supervisor | Accountant | Admin (owner) |
|---|---|---|---|
| **Daily** | Open the drawer with the opening cash. Bills and payments by the right mode. Close and count the drawer at night, with a note for any difference. | Post yesterday (CoA > Post a day) and fix problems. Record receipts and supplier payments. Record card and QR settlements. | Read the Owner page and "needs attention". Read the 10 pm email. |
| **Weekly** | Low stock and orders. A stock count of key items. | Overdue receivables and payables. TDS certificates still missing. Sulimha transfers. Course fees overdue. | Check the backup stamp is fresh. Review margins (Reports > P&L). |
| **Monthly** | Drawer differences reviewed. | Before the month end: the payroll draft (Payroll). After the last day locks: Month close (CoA > Month close). TDS deposit by the 25th. VAT return by the 25th (when VAT is on). SSF by the 15th (when registered). | Approve the payroll before the month ends. Read the P&L and Balance Sheet. Do the restore drill. Check UNVERIFIED rates with the accountant. |

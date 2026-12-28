# The VAT return, its fees, and correcting a filing (design, branch design-vat-return)

Status: **design only, nothing built.** Written 2026-12-28 from main at 0bbce8e. No code, no migration, nothing on the
server. Not tax advice: the accountant or IRD confirms every tax rule here.

How to read it:

- **[Fact]** is read from the code, a migration or a decision recorded in this repository.
- **[Proposal]** is what this design adds.
- **[Assumption]** is a guess that a question in section 7 settles (Q = the accountant, O = the owner).
- **With no tag:** section 1, rows marked "Built" or "Yes", and text saying "as today" are facts. Everything else is a proposal.
  "If no answer" in section 7 lists the assumptions.

---

## 0. Summary

1. **The held items are about Sulimha Durbar's return, not the café's.** Accounts S7300 to S7320 are in Sulimha's book. The
   café's own return (LHC, step 5f) already posts to the ledger and can already be voided. LHC is not VAT registered, so
   its return is not in use. [Fact]
2. **Recording a filing works today; three things are missing:** posting it, correcting it, and entering a sale that was
   missed. [Fact]
3. **Posting the return cannot come first.** Sulimha's ledger has no input VAT (its purchases do not post) and its output
   VAT comes only from invoices made in the app (paper invoices do not post). Clearing S2200 and S1450 now would clear
   figures that are not there. Section 4.2 lists what must come before. [Fact]
4. **The design extends `sulimha_vat_filings`.** It does not add a second return model.
5. **The app never works out a late fee.** The amounts are typed as IRD's portal shows them (the owner's choice A,
   2026-12-23). No rate for a fee, interest or penalty is in this repository.

Dates that matter (from the app's own BS calendar): [Fact]

| Return | Days it covers | Due | In the ledger? |
|---|---|---|---|
| Mangsir 2083 (the first) | 9 to 15 Dec 2026, from registration on 23 Mangsir | 25 Poush = **9 Jan 2027** | No if filed and paid by 14 Jan: before the books start |
| Poush 2083 | 16 Dec 2026 to 14 Jan 2027 | 25 Magh = **8 Feb 2027** | Its sales and purchases are before the start (opening balances), its payment after it |
| Magh 2083 | 15 Jan to 12 Feb 2027 | 25 Falgun = 9 Mar 2027 | The first month wholly inside Sulimha's books (start 1 Magh 2083 = 15 Jan 2027) |

---

## 1. What exists today and what is missing

### 1.1 The two returns [Fact]

| | LHC (the café and school) | Sulimha Durbar (the hotel) |
|---|---|---|
| In use | No: VAT switch off, not registered | Yes: registered from 2026-12-09 |
| Screen | Reports > VAT return; filed in Chart of Accounts > Tax payments | Hotel > Accounts > VAT return |
| Code | lib/reports/vatReturn.ts, routes/taxes.ts | lib/reports/sulimhaVatReturn.ts, routes/sulimhaPurchases.ts |
| A filing is stored in | `tax_payments`, kind `vat_payment` (020, 026) | `sulimha_vat_filings` (070, 075) |
| Before filing | Month closed, books agree with 2200 and 1450, months in order | Month ended, months in order |
| Amount | The full payable, to the paisa | The full payable + late fee + interest + penalty, to the paisa |
| IRD's number | One optional reference | Acknowledgement number, required; payment reference, optional |
| Fees | Not on the return; "a fine or interest is an expense" | late_fee, interest, penalty |
| Posting | Dr 2200, Cr 1450, Cr bank | **None** |
| Void | Yes: with a reason, only the latest filing, while its day is not locked | **None** (insert-only by trigger) |
| Who files | Add on "VAT and TDS payments" (the page-access grid) | The admin and the accountant (locked list) |

The arithmetic is shared (`carryChain`, `returnSummary`):

- payable = max(0, output - input - credit brought in)
- credit carried out = max(0, credit brought in + input - output)

### 1.2 How a VAT period is modelled today [Fact]

- **A period is a BS year and month.** There is no period table. A month's state is worked out: not ended, open, or filed.
- **A draft is not stored.** The return of an unfiled month is calculated each time it is opened.
- **Filing freezes six figures:** output, input, credit in, payable, credit out, amount paid. The totals behind them (taxable,
  exempt, import, capital) are not frozen.
- **Filing locks the VAT documents, not the ledger.** Paper invoices dated in the month can be neither added nor voided. A
  purchase dated in it is claimed in the next unfiled month (`claim_year`, `claim_month`, `claim_late`). The go-live date
  cannot move into a filed month, and the registration day is fixed after the first filing.
- **The due day is a setting** with history (25, one month after). A filed month keeps the rule of its filing day.
- **Sulimha's book has no month close.** closeMonth is LHC's only.

### 1.3 What is missing

| # | Gap | Kind |
|---|---|---|
| G1 | Sulimha's return posts nothing: neither the VAT nor the fees | Held item |
| G2 | A Sulimha filing cannot be voided or corrected, even for a mistyped acknowledgement number | Held item |
| G3 | "Paid from" is free text, so no bank account can be credited | Needed for G1 |
| G4 | Sulimha's purchases post nothing: S1450 is never used. Purchase lines hold no expense account and bills no payment. Its chart has no accounts for everyday costs (rent, electricity, repairs, supplies) | Blocks G1 |
| G5 | Paper invoices do not post. App invoices do, from the books' start, **also before the go-live date, when they count as tests** | Blocks G1 |
| G6 | "Fill" for the opening balances leaves out S2200 and S1450 | Blocks G1 for Poush |
| G7 | A paper invoice or credit note dated in a filed month is refused and has nowhere to go | Missed sales |
| G8 | Totals by rate are not kept with the filing | Asked for here |
| G9 | No list of periods, and no reminder for Sulimha's return on the Owner page (LHC has one) | Screens |

### 1.4 Problems found in the existing code while reading

None is fixed here. The first four touch LHC's return, so they matter only once LHC is registered.

1. **LHC: a month whose VAT nets below zero would block posting.** When credit notes exceed sales, or returns exceed
   purchases, `taxPaymentEntry` answers "a VAT filing below zero" as a must-fix problem. I ran that function with output -100
   and input 50, and with output 100 and input -50: both are refused. Section 4.3 has the formula that handles both.
2. **LHC: a promise the code does not keep.** After a filed month changes, the return says "The difference goes into the next
   return". Nothing adds it (docs/specs/step5-vat-tds.md 18.8 says the accountant enters it).
3. **LHC: filing is not on the locked list.** `POST /tax-payments` needs only Add on "VAT and TDS payments", so a custom role
   given that could file. Sulimha's filing is fixed to the admin and the accountant.
4. **LHC: the Owner page's reminder has the 25th in the code** and does not read the setting.
5. **Sulimha: voiding a paper invoice can race a filing.** Adding one takes the lock a filing waits for; voiding checks "is
   the month filed?" without it. A void at the same moment as a filing could change a filed month. Small, fixed in step 1.

---

## 2. The data model

### 2.1 Choice: extend the filing table [Proposal]

| Option | Verdict |
|---|---|
| **Extend `sulimha_vat_filings`** | **Chosen.** Every reader, export and test already uses it. |
| A new `vat_periods` table with a draft row | Rejected. A stored draft goes stale when a bill is entered; a calculated one cannot. |
| One table for LHC and Sulimha | Rejected for now. LHC files nothing, and the café may move under Sulimha's PAN (docs/ird/lhc-under-sulimha.md), which would leave one return anyway (O4). |

### 2.2 Status

| Shown as | Stored as |
|---|---|
| Not ended / **Draft** / Overdue | No active filing for the month. Calculated live |
| **Filed** | A filing with status `active` |
| **Voided** | A filing with status `void`. The row stays for good |

A month has at most one active filing and any number of voided ones.

### 2.3 New columns on `sulimha_vat_filings` [Proposal]

What is already there covers the period, who filed (`filed_by`), when (`filed_on`, `created_at`), IRD's reference (`ack_no`,
`payment_reference`), the input VAT credit carried (`credit_in`, `carry_out`) and the fees.

| Column | Type | Why |
|---|---|---|
| `status` | text, `active` / `void`, default `active` | The void flag |
| `void_reason`, `voided_by`, `voided_at` | text, text, timestamp | Required together when void |
| `replaces_id` | the filing this one replaces | Links a correction to what it corrects |
| `replace_kind` | `record` / `amended` | Section 3.3 |
| `paid_from` | `nabil` / `hbl` / `cash`, nullable | The account to credit (G3). `paid_from_note` stays |
| `totals` | jsonb, nullable | Totals by kind and rate, frozen at filing (G8) |

`totals` holds one row per side, kind and rate (example figures):

```json
{ "sales":     [{ "kind": "taxable", "rate": 13, "value": 100000, "vat": 13000 },
                { "kind": "exempt",  "rate": 0,  "value": 0,      "vat": 0 }],
  "purchases": [{ "kind": "local",   "rate": 13, "value": 30000,  "vat": 3900 },
                { "kind": "import",  "rate": 13, "value": 0,      "vat": 0 },
                { "kind": "capital", "rate": 13, "value": 0,      "vat": 0 },
                { "kind": "exempt",  "rate": 0,  "value": 0,      "vat": 0 },
                { "kind": "non_claimable", "rate": 13, "value": 0, "vat": 0 }],
  "adjustments": [] }
```

- The kinds are those the books already use. The rate is the one in force on the document's day (`tax_rates`). Paper invoices
  and purchase lines store VAT but no rate. [Fact] So VAT is always the sum of what was typed, never value x rate.
- The API refuses a filing whose totals do not add up to `output_vat` and `input_vat`.
- JSON, not a child table: it is written once and read whole, like `purchase_bill_corrections.before` and `after`.
- Filings made before this have `totals` NULL and show "not kept for this filing".

### 2.4 Adjustments [Proposal, built only after Q1 to Q3]

Most late items need no adjustment row: a document carries its own month (section 3.2). Two things do.

**(a) A missed paper sale.** Add nullable `report_year` and `report_month` to `sulimha_paper_invoices`, the twin of the
purchase's claim month. NULL means its own month. It cannot be backfilled: the void-only trigger refuses the update.

**(b) A correction with no document.** A new table, `sulimha_vat_adjustments`:

| Column | Meaning |
|---|---|
| `bs_year`, `bs_month` | The return it goes into: the next unfiled month |
| `about_year`, `about_month` | The filed month it corrects |
| `side` | `output` or `input` |
| `taxable`, `vat` | Signed amounts |
| `reason`, `document_ref` | Reason required; the related bill or invoice number |
| `contra_account` | The account on the other side of the entry (section 4.5) |
| `status`, `void_*`, `created_by`, `created_at` | Void only, and only until its return is filed |

### 2.5 History rules (the ones already in use)

- **Filings** go from insert-only to **void-only**, with the existing function `hotel_settlement_void_only()`: only active to
  void, nothing else changes, no DELETE. Row history and the TRUNCATE guard stay.
- **One active filing per month:** the unique constraint `sulimha_vat_filings_month` becomes a unique index
  `WHERE status = 'active'`. A database made by drizzle push has it as an index, so the migration drops either.
- **The app role** (db/roles/app_role.sql): filings move from `insert_only` to `no_delete`, so the count stays 29.
  `sulimha_vat_adjustments` would make it 30, and the IRD pack's counts 30 / 33 (29 / 32 today).
- **Every reader must ignore voided filings.** There are four: `sulimhaFilings`, `filedKeys`, and the go-live and
  registration-day checks in routes/hotel.ts (lines 924 and 940). Missing one keeps a voided month locked.
- **Existing filings are not rewritten.** Adding columns with a constant default fires no update trigger.
- **Migration number:** the next free one (080 today). Another branch may take it first.

---

## 3. Filing, locking and correcting

### 3.1 Filing [mostly Fact]

Kept: after the month ends, in order, once, the exact amount, admin or accountant. Added: "Paid from" is chosen, and is
required when money was paid on or after the books' start; the totals are frozen.

**The ledger never stops a filing from being recorded.** [Proposal] The return was filed on IRD's portal; the app writes that
down. If the books are not ready, only the posting waits (section 4.4).

### 3.2 What happens to a change after filing

A filed return's figures never change. "Next return" means the next month not filed yet.

**Sulimha**

| Change, after its month is filed | What happens | Status |
|---|---|---|
| Purchase bill entered late | Claimed in the next return, marked "claimed late" | Built. Accountant's answer (b) |
| Wrong purchase bill | Voided: a negative line in the month of the void. Re-entered: claimed in the next return | Built |
| Supplier's debit note | A negative line in its own month, or the next return if that month is filed | Built |
| App invoice wrong or cancelled | Credit note dated today: a negative line in this month's return | Built |
| Discount after the invoice | Not possible on an issued invoice. A credit note by line | Built |
| Paper invoice wrong | A paper credit note dated in an open month | Built |
| **Paper invoice or credit note missed** | Refused today. Proposed: reported in the next return, marked "reported late" | **Needs Q2** |
| **Wrong VAT with no document to correct** | Nothing today. Proposed: an adjustment row | **Needs Q3** |

**LHC** (when registered)

| Change, after its month is filed | What happens | Status |
|---|---|---|
| Purchase bill correction | Refused. The screen offers a debit note or Add missing items, dated today | Built (076) |
| Missing items on a bill | Dated today, so in this month's return | Built. Answer (b) |
| Discount | Given only with the payment; a paid bill never changes. Afterwards, a credit note | Built (079) |
| Paid bill cancelled | A negative line on the day of the cancellation | Built |
| Credit note | A negative line on its own date | Built |

Sulimha's purchases have no "correct in place". The accountant's answer (a) allows it until filing, but void and re-enter does
the same job in an open month, so this design does not add it.

### 3.3 Correcting or voiding a filing [Proposal]

Three different things get called "a wrong filing". They need different treatment.

| | **Correct the record** | **Amended return** | **Void** |
|---|---|---|---|
| What happened | IRD has the right return; the app has a wrong day, number, fee or bank | The return itself was wrong and IRD accepted a new one | Nothing was filed, or the wrong month was marked |
| VAT figures | Must equal the filed ones | Recalculated; old and new shown side by side | None |
| Which month | Any | Only the latest filed | Only the latest filed |
| Does the month open? | No: void and replacement are one transaction | Yes, from the void until the new filing | Yes |
| Later returns | Untouched: same figures, same credit | None exist | None exist |
| Who (O2) | Admin, accountant | Admin only | Admin only |
| Depends on | Nothing | **Q1** | Nothing |

Rules for all three:

- A reason is required. The old row stays, marked void, and the new one names it (`replaces_id`).
- **A replacement needs its own acknowledgement number** when it is an amended return. A corrected record may keep the old one.
- **Only the latest filing opens a month**, because every later return used its credit. For an older month the way is the next
  return, not an amendment.
- **A purchase already claimed late stays where it was claimed.** Reopening Poush does not pull a bill back from Magh.
- **An amended return needs its month open for a while.** The amendment is therefore two steps: void with the reason, fix the
  documents, file again. The screen shows "Reopened: file it again" until that is done.
- **If Q1 is "no"**, "Amended return" is not built. Void then stays only for a filing that never happened.

---

## 4. Posting the VAT, the late fee, interest and penalty

### 4.1 The accounts [Fact]

| Account | Use |
|---|---|
| S2200 Output VAT payable | VAT on app invoices and credit notes posts here today |
| S1450 Input VAT | In the chart, never used |
| S7300, S7310, S7320 | VAT late fee, interest, penalty. Expenses, named "(to confirm with the accountant)" |
| S1200, S1210, S1100 | Nabil, HBL, the front-desk cash |

"Not deductible" is a note in migration 075. No column marks it, so no report can add the fees back for income tax.

### 4.2 What must be true first

| # | Before the return can post | How |
|---|---|---|
| P1 | The chart is approved and the opening balances confirmed | Existing gates |
| P2 | Opening S2200 and S1450 hold the VAT of the months before the start | "Fill" adds them from the returns: for a month not paid by 14 Jan 2027, its output to S2200 and its input to S1450; for the credit carried out of the last filed month, S1450. Small |
| P3 | **Sulimha's purchases post** | Dr the line's account and S1450 the claimable VAT, Cr S2100 or the bank. Needs an account per line, how each bill was paid, and new expense accounts. **Its own build with its own design (O3).** VAT that cannot be claimed goes to the cost of the line (accountant's answer 3) |
| P4 | **Sales before the go-live date are right in the ledger** | Depends on O1 |

P2 example: Poush is filed and paid in Magh, so on 14 Jan 2027 its VAT is still owed and belongs in the opening balances. The
filing's own entry then clears it. A Poush bill entered after the opening is confirmed makes a difference; the check in 4.4
shows it, and the admin's existing "reopen the opening balances" fixes it.

### 4.3 The entry [Proposal]

One entry per filing: source `sulimha_vat_filing`, dated the day paid, or the filing day when nothing was paid. Voucher S-PV
when money was paid, S-JV when not.

| Line | Amount |
|---|---|
| Dr S2200 | output VAT |
| Cr S1450 | **output VAT - VAT payable** (the input VAT and credit used) |
| Dr S7300 / S7310 / S7320 | late fee / interest / penalty |
| Cr S1200, S1210 or S1100 | amount paid |

A negative amount goes to the other side (the book's `dr` and `cr` helpers already do this). "Output - payable" is used instead
of LHC's "the smaller of output and input + credit" because it also balances when a month nets below zero.

| Example | Output | Input | Credit in | Payable | Fees | Entry |
|---|---|---|---|---|---|---|
| Late, with fees | 13,000 | 4,000 | 1,000 | 8,000 | 500 + 120.50 | Dr S2200 13,000, S7300 500, S7310 120.50; Cr S1450 5,000, bank 8,620.50 |
| Credit month | 1,000 | 4,000 | 0 | 0 | 0 | Dr S2200 1,000; Cr S1450 1,000. Carried: 3,000, left on S1450 |
| Nil month, late | 0 | 0 | 0 | 0 | 500 | Dr S7300 500; Cr bank 500 |
| Credit notes above sales | -100 | 50 | 0 | 0 | 0 | Dr S1450 100; Cr S2200 100. Carried: 150 |
| Returns above purchases | 100 | -50 | 0 | 150 | 0 | Dr S2200 100, S1450 50; Cr bank 150 |

After each entry S2200 holds nothing for that month and S1450 holds exactly the credit carried. That is the test.

### 4.4 When it posts [Proposal]

- **With the day, like every other document.** Sulimha's days post in order, so a filing typed after its day was posted goes
  into the next day posted, and its text names the real day. The mirror of LHC's entries already works this way.
- **Only when the books hold the return's VAT.** The check adds up the S2200 and S1450 lines of the entries of the return's own
  documents (or their opening balance) and compares them with the filed figures. It compares documents, not the month's
  movement, because a bill entered late posts on a later day.
- **If they differ, the filing waits.** The Days screen shows a lasting warning with the difference. It does not stop the day.
- **A payment before 15 Jan 2027 never posts.** It is part of the opening balances.
- **A voided filing** is reversed on the day of the void. If it had not been posted, nothing posts. A replacement posts as a
  new entry.

### 4.5 Fees and penalties: what is known and what is not

| Point | Known? |
|---|---|
| Typed as the portal shows them, never calculated | Yes: owner, 2026-12-23 |
| Kept out of the VAT figures, the books, the upload files and the credit | Yes: built |
| Paid with the return, in one amount | Yes: built |
| The accounts S7300 to S7320 | Proposed, to confirm: **Q8** |
| Deductible for income tax or not | To confirm: **Q9** |
| The late fee's amount or rate | **Not in the repository: Q4** |
| The interest rate, and how days or months count | **Not in the repository: Q5** |
| The penalty's rate, and when it applies | **Not in the repository: Q6** |
| A fee on a late nil or credit return | **Not in the repository: Q7** |
| A charge IRD raises after the return is filed | **No place for it today: Q10** |
| Expense on the day paid, or in the month it is about | Assumed the day paid: **Q11** |
| VAT paid by the owner or on a third party's card | No account agreed: **Q12** |

Even when Q4 to Q6 are answered, the recommendation is **not** to calculate the fees. The portal's figure is the one that has to
be paid. The answers serve to check what the portal shows.

An adjustment (2.4 b) posts on the last day of its return's month: S2200 or S1450 against the contra account the accountant
chooses.

---

## 5. Screens, permissions and reports

### 5.1 Screens (Hotel > Accounts > VAT return)

| Screen | What it shows and does |
|---|---|
| **Periods** (new, opens first) | One row per month from Mangsir 2083, newest first: status, VAT payable or credit, due day, days late, filed on, acknowledgement, amount paid, posted or waiting. Opens on the oldest month not filed |
| **Review** (today's screen) | Adds totals by kind and rate; what came from an earlier month; the ledger check. The checklist stays |
| **File** | Today's form, with "Paid from" as a choice (Sulimha Nabil, Sulimha HBL, front-desk cash) and the free-text note kept |
| **Adjustments** (after Q3) | The rows of this return, "Add adjustment" with its reason, "Void this adjustment" while the return is a draft |
| **Filed return** | "Correct this record", and on the latest month "Void this filing" (or "File an amended return"). History below: every voided filing with who, when and why |

- The void dialog says: "This opens Poush 2083 again. The filing stays in the history as voided. It does not change anything on
  IRD's portal." The button is "Void this filing".
- Two texts become wrong and must change: "A filing cannot be changed in the app", and "Nothing here posts to Sulimha's ledger".
- Shared Dialog, `askConfirm`, `Why`, `LoadError`, theme tokens and 40 px touch targets, as CLAUDE.md asks.
- A new guide, `docs/guides/hotel-vat-return.md`. There is none for the VAT return today.
- The Owner page gets a reminder for Sulimha's return, reading the due-day setting.

### 5.2 Permissions

| Action | Who | How |
|---|---|---|
| See periods, returns, history | View on Sulimha's accounts (admin, accountant) | Grid, as today |
| Excel and PDF | Export and Print on Sulimha's accounts | Grid, as today |
| File, tick the checklist | Admin, accountant | Locked list, as today |
| Correct the record | Admin, accountant | Locked list, new line |
| Void a filing, amended return | **Admin only** (O2) | Locked list, new line |
| Add or void an adjustment | Admin, accountant | Locked list, new line |

Voiding opens a closed tax month, and in LHC only the admin reopens a closed month. Everything is written to the activity log.
Every new route goes into lib/access.ts. The IRD officer login does not see Sulimha's purchases or its return today; this design
does not change that.

### 5.3 Reports

| Report | Change |
|---|---|
| VAT return (Excel, PDF) | Adds status, totals by rate, adjustments. A voided filing prints "VOIDED" with its reason |
| VAT filing register | New: the Periods list for a fiscal year, voided filings included |
| Late fees, interest and penalties | New: by fiscal year, for the income-tax add-back (Q9) |
| VAT accounts check | New, on screen: S2200 and S1450 against the unfiled returns and the credit carried |
| IRD upload files | No change. Whether an adjustment belongs in them is Q3 |

**The IRD pack must be updated with this build.** Three of its claims become untrue (docs/ird/pack-claims-audit.md 90, 112 and
113: nothing posts, a filing is not corrected). If the pack is already with IRD, the owner decides how to tell them.

---

## 6. Tests and the demo dry run

### 6.1 Tests

| Area | Must prove |
|---|---|
| Nothing changed | A filing on time with no new field gives the same figures, exports and upload files as `sulimha-vat-on-time.json`; LHC's fixture is identical |
| Migration | Runs twice; works on a drizzle-push database; existing filings stay `active`; two active filings for a month are refused |
| Database | UPDATE of a figure, DELETE and TRUNCATE refused; only active to void allowed; also as the app role |
| Correct the record | Any month; different VAT figures refused; the month never opens; later months byte-identical |
| Void | Only the latest; reason required; the month opens for paper invoices; all four readers ignore it; the accountant gets 403 |
| Amended | Old and new figures kept; a bill claimed late in the next month stays there |
| Races | Two filings at once give one; a paper void against a filing never changes a filed month (real PostgreSQL) |
| Posting | The five examples in 4.3, balanced to the paisa; S2200 at nil for the month and S1450 equal to the credit carried |
| Timing | A payment before the start never posts; a filing typed late goes into the next day; a void reverses once; the filing waits when the books differ, and the day still posts |
| Opening | Poush unpaid at the start: the opening holds its VAT, and its filing clears it |
| Books apart | No LHC entry, total or report changes; ledgerBookLint passes |
| Access and guides | accessMatrix, routeSweep, activityCoverage, appRoleList and helpGuides pass with the new routes and guide |

Run `pnpm test`, `pnpm test:pg`, both typechecks and builds, then the popup check and page audit in both themes.

### 6.2 The demo dry run

Only on the demo copy, never production. The demo's seed dates its paper invoices and purchases on the day it runs, so an ended
month with data needs backdated entries (allowed from 23 Mangsir).

**Part A, recording (after build step 2):**

1. Reset the demo. Enter two paper invoices and one VAT bill dated in Mangsir 2083.
2. File Mangsir with a wrong acknowledgement number. Correct the record. The figures and the credit do not move.
3. Enter a missed Mangsir bill: it is claimed in Poush, marked late.
4. Void Mangsir as the accountant (refused), then as the admin. Enter a paper invoice for Mangsir. File again.
5. Check Periods: one filed, two voided, each with its reason.

**Part B, posting (after build step 5):**

1. On a fresh demo, before anything posts, set the start of Sulimha's books to the first day of an ended BS month. Approve the
   chart; fill and confirm the opening balances.
2. Post every day of that month, file it with a late fee of 500 and interest of 120.50, and post the day of payment.
3. Compare the entry with the first example in 4.3, and S2200 and S1450 with the return.
4. Void the filing, post the day, and check that the reversal brings every balance back.
5. Read the Trial Balance, P&L and Balance Sheet. LHC's must be unchanged.

**Part C, by hand:** the accountant works out one month on paper, without the app, and compares it to the paisa.

---

## 7. Questions

**These questions are kept on the board now** (Accountant questions in the app, migration 081, 2026-12-29), with the same numbers (VAT-Q1 to VAT-Q19, VAT-O1 to VAT-O4).
Answer, change and print them there; this list is the wording they started from.

### 7.1 For the accountant (yes / no, or a number)

"If no answer" is what the build does meanwhile.

| # | Question | Answer | Blocks | If no answer |
|---|---|---|---|---|
| **Q1** | Does IRD accept a corrected (amended) return for a month already filed? If yes, within how many days? | yes / no; days | Amended return | Not built |
| **Q2** | A **sale** was missed and its month is filed. May its VAT go into the next month's return, as you answered for purchases? | yes / no | Missed sales | Stays refused |
| Q3 | Should a correction with no bill behind it be shown as a separate adjustment in the return, and not in the sales or purchase book? | yes / no | Adjustments | Not built |
| **Q4** | What is the late fee? Rs per day, or % per day of the VAT due; is there a minimum? | Rs; %; Rs | Nothing | Typed from the portal |
| **Q5** | What yearly interest rate applies to VAT paid late? Does a part of a month count as a full month? | %; yes / no | Nothing | Typed from the portal |
| Q6 | What % penalty can be added? Is it charged on every late return? | %; yes / no | Nothing | Typed from the portal |
| Q7 | Is there a late fee when the late return is nil or a credit? | yes / no | Nothing | Allowed, typed |
| **Q8** | Are S7300 VAT late fee, S7310 VAT interest and S7320 VAT penalty the right accounts? | yes / no | Posting | Names keep "(to confirm)" |
| Q9 | Are all three **not** deductible for income tax? | yes / no for each | Fees report | Shown as not deductible |
| Q10 | Can IRD charge a fee or penalty after the return is filed, paid separately? | yes / no | A place for it | No place for it |
| Q11 | Is the fee an expense of the day it is paid (not of the month it is about)? | yes / no | Posting | The day paid |
| Q12 | If the owner pays Sulimha's VAT from their own money, is it a debt to the owner (a new liability account)? | yes / no | That case | Not offered under "Paid from" |
| Q13 | Can a return be filed on the portal on one day and paid later, or in parts? | yes / no; yes / no | Filing form | Full payment, its own day |
| Q14 | If the 25th is a Saturday or public holiday, does the due day move to the next working day? | yes / no | Due day | It stays the 25th |
| Q15 | A credit note for a sale in a filed month goes into the month of the credit note. Right? | yes / no | Nothing (built) | As built |
| Q16 | For how many months after a bill's date can its VAT still be claimed? | months | A warning | No limit |
| Q17 | May the return's VAT be the sum of the VAT on the bills, even if it differs by a few paisa from 13% of the total? Does the portal want whole rupees? | yes / no; yes / no | Totals | The sum, to the paisa |
| Q18 | Is VAT due on a deposit Sulimha keeps after a cancellation? | yes / no | Output VAT | None, as today |
| Q19 | Does Sulimha's first return cover only 23 to the last day of Mangsir 2083? | yes / no | **The return due 9 Jan 2027** | As built |

Q19 affects a return due in 12 days, so it is worth asking first even though the rest of the design does not depend on it.

### 7.2 For the owner

| # | Question | Why |
|---|---|---|
| **O1** | Until IRD permits the software, is every paper invoice **also** made in the app for the same amount? | If yes, the ledger's sales are right and only need checking. If no, the ledger holds test sales and lacks real ones from 15 Jan 2027, and posting the return needs a design for that first |
| O2 | Only the admin may void a filing; the accountant may correct its record. Agreed? | Section 5.2 |
| **O3** | May posting Sulimha's purchases be designed and built first, as its own build? | Without it no return with input VAT can post |
| O4 | When does the café move under Sulimha's PAN? | From that day one return covers both, so this design must then include the café's books |

---

## 8. Build plan

Each step is its own branch, tested and released alone. The owner runs each migration after a backup.

| Step | What | Needs | Migration | Size |
|---|---|---|---|---|
| **1** | Status and history on filings, frozen totals, structured "Paid from", correct the record, void the latest; the paper-void race fixed | O2 | Yes | Medium |
| **2** | Periods list, filing register, Owner page reminder, the guide; demo part A | Step 1 | No | Small |
| **3** | Late sales: `report_year`, `report_month` on paper invoices | Q2 = yes | Yes | Small |
| **4** | Sulimha's purchases post (P3), **with its own design first** | O3, the accountant's expense accounts | Yes | Large |
| **5** | The return and its fees post: opening S2200 and S1450 (P2), the entry, the check, the void's reversal; demo parts B and C | Steps 1 and 4, O1, Q8, Q11 | No | Medium |
| **6** | Amended returns | Q1 = yes, step 1 | No (column in step 1) | Small |
| **7** | Adjustments without a document | Q3 = yes | Yes | Medium |
| **8** | LHC's return: negative months, the "goes into the next return" text, filing on the locked list, the reminder's due day | Before LHC registers, or never if O4 comes first | No | Small |

- **Start with steps 1 and 2.** They need no tax answer, and they let a typing mistake in the first returns be put right.
- **Until step 1 is live, a mistyped filing cannot be corrected.** Check the Mangsir filing (due 9 Jan 2027) twice before saving.
- **Every step's release** includes the IRD pack wording for what it changes, docs/CHANGELOG.md, docs/HANDOFF.md, CLAUDE.md's
  decisions, and docs/ird/schema-overview.md when a table changes.

### Left out on purpose

- Sending anything to IRD: the app records what was done on the portal.
- Calculating a fee, interest or penalty (4.5).
- A VAT refund claim from IRD: a credit only carries forward, as decided in step 5f.
- A month close for Sulimha's book. Its return does not need one; it is a separate H2 item.
- Input VAT on LHC's breakfast invoices to Sulimha: it arises only when LHC charges VAT (noted in lib/sulimhaMirror.ts).

---

## 9. Sources

- **Code:** lib/reports/vatReturn.ts, lib/reports/sulimhaVatReturn.ts, lib/reports/irdUpload.ts, lib/sulimhaPurchases.ts,
  lib/sulimhaPaper.ts, lib/sulimhaBooks.ts, lib/sulimhaMirror.ts, lib/billCorrections.ts, lib/postingRules.ts, lib/glPosting.ts,
  lib/monthClose.ts, lib/periodLock.ts, lib/access.ts, lib/owner.ts; routes/taxes.ts, routes/sulimhaPurchases.ts,
  routes/sulimhaPaper.ts, routes/hotel.ts; the web's SulimhaVatReturn.tsx; scripts/demo/seed.ts.
- **Migrations:** 026, 044, 046, 047, 069, 070, 074, 075, 076. **Role:** db/roles/app_role.sql.
- **Decisions:** CLAUDE.md, docs/ird/accountant-answers.md, docs/specs/step5-vat-tds.md section 18, docs/specs/step10-hotel.md,
  docs/specs/sulimha-chart.md, docs/ird/lhc-under-sulimha.md.
- **Not consulted:** IRD's site, the VAT Act or the VAT Rules. Every tax rule not in the files above is a question, not a claim.

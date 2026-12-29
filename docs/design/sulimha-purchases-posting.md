# Posting Sulimha's purchases to its ledger (design, branch design-sulimha-purchases)

Status: **design only, nothing built.** Written 2026-12-29 from main at df4f7e5. No code, no migration, nothing on the
server. This is step 4 of [vat-return-and-fees.md](vat-return-and-fees.md) (its P3). Not tax advice: the accountant confirms
every tax and accounting rule here.

How to read it:

- **[Fact]** is read from the code, a migration or a decision recorded in this repository. Nothing was run to check it.
- **[Proposal]** is what this design adds.
- **[Assumption]** is a guess that a question in section 11 settles (Q = the accountant, O = the owner).
- A heading's tag covers everything under it, unless a line has its own.

---

## 0. Summary

1. **The VAT side is built; the accounting side is not.** A purchase bill is kept with its VAT and claimed in a month. It has
   no expense account, no supplier record, no payment, and posts nothing. [Fact]
2. **Every bill posts the same way:** debit the account chosen for each line, debit S1450 for VAT that can be claimed, credit
   S2100 for the supplier. A payment is its own entry: debit S2100, credit the bank or the cash box. [Proposal]
3. **The accountant must first give the expense accounts.** Sulimha's chart has none for rent, electricity, repairs, laundry
   or supplies. [Fact]
4. **A bill may be corrected until its VAT month is filed.** Sulimha has no Correct button, and "void and enter again" gives
   a wrong return when it is done in a later month (section 6.1). **This matters now:** the Mangsir return is due
   9 January 2027. [Fact]
5. **Purchases are often entered late, and Sulimha's posting never looks back.** Without a rule for late bills, a bill entered
   after its day is posted would never reach the ledger. [Fact; the rule is in 3.4]
6. **Do not confirm the opening balances too early.** Once the start day is locked they cannot be changed in the app, and
   late Poush bills belong in them (section 7). [Fact]

| Date | What |
|---|---|
| 9 Dec 2026 (23 Mangsir 2083) | Sulimha is VAT registered; the first purchase bill can have this date |
| 9 Jan 2027 (25 Poush) | Mangsir return due |
| 14 Jan 2027 (30 Poush) | Opening balances are as at this day |
| **15 Jan 2027 (1 Magh)** | **Sulimha's ledger starts** |
| 8 Feb 2027 (25 Magh) | Poush return due; its VAT is in the opening balances |
| 9 Mar 2027 (25 Falgun) | Magh return due: **the first return whose purchases post** |

---

## 1. What exists and what is missing

### 1.1 What exists [Fact]

| Part | What it does today | Where |
|---|---|---|
| Bill | Supplier name, PAN, bill number, date, local or import, customs notice number, note | `sulimha_purchase_bills` (070) |
| Line | Description, optional quantity and unit, kind, value before VAT, VAT | `sulimha_purchase_lines` (070) |
| Kinds | goods, services, capital, exempt, non_claimable | lib/sulimhaPurchases.ts `LINE_KINDS` |
| Debit note | Names its bill; its total cannot be more than is left on the bill | `addPurchase` |
| Claim month | The bill's BS month, or the next month not filed ("claimed late"); fixed when the bill is entered | `claimMonthOf` |
| Void | Admin or accountant, with a reason; a negative line in the month of the void | `voidPurchase`, `purchaseBookMonth` |
| Protection | A bill can only be voided; a line never changes | Triggers in 070 |
| Filing against entry | A filing waits for a bill being saved, and the other way round | The lock on `hotel_settings` |
| Accounts | S1450 Input VAT, S2100 Payables (suppliers), S1600 Fixed assets, S2250 TDS payable, S1100, S1200, S1210 | 047 |
| Posting | One entry per document, days in order, a posted day locks after 3 days | lib/sulimhaBooks.ts `draftsFor`, `postDay` |
| Ledger rule | A line on S2100 needs a supplier; the supplier is a row in LHC's `suppliers` table | lib/glRules.ts; foreign key in 013 |

### 1.2 What is missing [Fact]

| # | Gap | Effect |
|---|---|---|
| M1 | A line has no account | The debit is unknown |
| M2 | The chart has no everyday expense accounts and no stock account | Nothing to choose from |
| M3 | A bill has a typed supplier name, not a supplier record | S2100 refuses the line |
| M4 | Nothing says whether, when or from which account a bill was paid | Payables, bank and cash would be wrong |
| M5 | `draftsFor` takes only documents dated on the day being posted | A late bill would never post |
| M6 | No correction. Lines cannot be updated and only a void changes a bill | Section 6 |
| M7 | "Fill" for the opening balances leaves out S2100, S1450 and S2200 | Section 7 |
| M8 | A typed opening line cannot name a supplier. A line typed on S2100 is accepted, then **confirming fails** ("choose the supplier for S2100") | Unpaid supplier bills cannot be opened |
| M9 | The cash box count does not know about purchases paid in cash | Every cash purchase would look like missing cash |
| M10 | The start date is a fixed text in lib/sulimhaPurchases.ts (`LEDGER_START`), while the books read it from the settings | Wrong label if the start moves, as in the dry run |
| M11 | Sulimha has no general journal voucher. The only one is tied to an LHC entry | The accountant cannot correct by journal |
| M12 | S2250 refuses a supplier in Sulimha's book, and only the LHC mirror uses it | TDS on suppliers has no place |
| M13 | A debit note's line does not say which bill line it returns, and only the total is checked | It could take back VAT that was never claimed |

### 1.3 What can be copied from LHC, and what cannot [Fact]

| LHC has | For Sulimha |
|---|---|
| `purchaseBillEntry`, `supplierPaymentEntry`, `debitNoteEntry` | The same shape. The code cannot be shared as it is: accounts 1400, 1410, 2100 and 1450 are fixed in it |
| Late and changed documents are found on every posting (glPosting.ts `reviewDay`) | The pattern to copy for M5 |
| Correction in place, `purchase_bill_corrections` (076) | The rule is copied, the method is not (section 6.2) |
| Goods go to stock, and only use is a cost | Not copied: Sulimha's books have no stock (owner, 2026-12-07) |

---

## 2. Which account each purchase posts to

### 2.1 The account is chosen per line [Proposal]

The kind is for IRD's purchase book. The account is for the ledger. One cannot be worked out from the other: "services" may be
laundry, rent or repairs.

| Kind | Account | VAT |
|---|---|---|
| goods | An expense account (or stock, Q3) | S1450 |
| services | An expense account | S1450 |
| capital | S1600, or an account under the S1590 group | S1450 |
| exempt | An expense account, or a fixed asset account | None |
| non_claimable | An expense account, or a fixed asset account | **Added to the cost**, not S1450 (accountant's answer 3) |

Rules:

- A capital line must use a fixed asset account. A goods or services line may not: the screen says "Choose Capital asset for
  this line". Otherwise the ledger and IRD's capital columns would disagree.
- Only accounts in Sulimha's book that are active and can be posted to are offered. Control accounts (S2100, S1450, S2200,
  S1300 and so on) are never offered.
- The last account used for the same supplier and kind is filled in; the person can change it.
- **A line with no account stops its day** with a clear message naming the bill. It is never guessed.

### 2.2 The accounts to add [Assumption, Q2]

The codes follow LHC's numbers, so S6200 means the same as 6200. None is in Sulimha's chart today. [Fact]

| Code | Name | For |
|---|---|---|
| S5200 | Goods bought to sell again | Souvenirs sold at the counter |
| S5300 | Guest supplies and cleaning | Soap, tea, flowers, cleaning goods |
| S5310 | Linen, crockery and small items | Things that last but are not fixed assets |
| S5320 | Laundry (outside) | Laundry service bills |
| S6100 | Rent | |
| S6200 | Electricity and water | |
| S6300 | Telephone and internet | |
| S6400 | Stationery and printing | |
| S6500 | Fuel and gas | |
| S6600 | Insurance | |
| S6650 | Professional and licence fees | Accountant, lawyer, licences, software |
| S6700 | Repairs and maintenance | |
| S6800 | Advertising | |
| S7100 | Other expenses | |

They can be added in Hotel > Accounts > Chart today, without a build. [Fact] A migration is still better, so production and
the demo have the same codes.

### 2.3 What the accountant must choose

- The accounts in 2.2 (Q2).
- Whether goods bought are an expense at once or stock (Q3).
- From what amount an item is a fixed asset (Q4), and whether S1600 is enough (Q5).
- How the VAT and customs duty of an import are recorded (Q6).

---

## 3. The entries

### 3.1 One table of entries [Proposal]

| Document | Entry | Voucher |
|---|---|---|
| Bill | Dr each line's account: the value, plus the VAT when it cannot be claimed<br>Dr S1450: the VAT that can be claimed<br>Cr S2100 (supplier): the bill's total | S-PJ (new) |
| Debit note | Dr S2100 (supplier): its total<br>Cr each line's account, Cr S1450: the same way round | S-DN (new) |
| Payment | Dr S2100 (supplier) · Cr S1100, S1200 or S1210 | S-PV (exists) |
| Payment with TDS (after Q8) | Dr S2100 the whole amount · Cr the bank what was paid · Cr S2250 the TDS | S-PV |
| Void | The entry is reversed on the day of the void | S-JV (exists) |
| Correction | The old entry is reversed and the corrected bill posts, on the same posting day | S-JV and S-PJ |

**Every bill goes through S2100, also one paid at once.** Paying at once makes a payment in the same step. The supplier's
ledger is then complete, and a correction never has to touch the money.

A line's own VAT is posted as typed. The ledger never calculates 13%, so it always equals the return. [Proposal; the return
already adds up the typed VAT: Fact]

### 3.2 Bills with VAT and without

| Bill | Example | Entry |
|---|---|---|
| VAT bill, can be claimed | Linen 30,000 + 3,900 | Dr S5310 30,000 · Dr S1450 3,900 · Cr S2100 33,900 |
| VAT bill, cannot be claimed | Repairs 2,000 + 260 | Dr S6700 2,260 · Cr S2100 2,260 |
| PAN bill, no VAT | Flowers 1,500 | Dr S5300 1,500 · Cr S2100 1,500 |
| Mixed: one line of each | Soap 1,000 + 130 and tea 500 exempt | Dr S5300 1,500 · Dr S1450 130 · Cr S2100 1,630 |
| Capital asset | Machine 80,000 + 10,400 | Dr S1600 80,000 · Dr S1450 10,400 · Cr S2100 90,400 |
| Import | Section 3.3 | Waits for Q6 |

- A PAN bill never gives input VAT (accountant's answer 2). [Fact] The code does not enforce it fully: a goods line with VAT
  and a 9-digit number is accepted, because the bill does not say whether the supplier is VAT registered. [Fact]
- The build adds "VAT registered" from the supplier record, and warns when VAT is claimed from a supplier not ticked. It does
  not stop the bill, because the bill in hand is the proof. [Proposal]

### 3.3 Imports

An import bill is one document with a value and its VAT. [Fact] Import VAT is normally paid to customs, not to the foreign
supplier, so crediting the whole total to the supplier would show a debt that does not exist. [Assumption, Q6]

If Q6 is "yes, paid to customs": the value is credited to the supplier, and the VAT to a supplier record named "Customs
Office", which is then paid like any other. Customs duty would be its own line on the import. [Proposal]

Until Q6 is answered **an import does not post**. The Days screen keeps a lasting warning, and the day itself still posts.

### 3.4 Late bills [Proposal]

- On each posting, Sulimha looks for every active bill, debit note and payment dated from the start up to that day that has
  no entry in force, and posts it on that day. The text names the bill's own date.
- It also looks for entries in force whose document was voided on or before that day, and reverses them.
- A corrected bill (section 6) posts together with the reversal of the old one, never before it, so the cost is not counted
  twice while earlier days are still being posted.
- An entry already posted is never changed. This is the rule LHC's posting and the LHC mirror already follow. [Fact]
- A bill voided before it was posted never posts at all (owner's rule R2). [Fact for the other documents]

### 3.5 Bills from LHC [Proposal]

LHC's breakfasts and café charges already reach Sulimha's ledger through the mirror (S5100 and S5110 against S2400). [Fact]
If the same LHC bill is typed as a purchase, it would be counted twice. So a purchase with LHC's PAN stays in the VAT books
and **does not post**; the screen says "Posted through LHC's books".

Once LHC charges VAT, the mirror puts that VAT into S5100 as cost. The code says so and leaves it for later. [Fact] It is not
part of this build.

---

## 4. Suppliers, credit and payments

### 4.1 The supplier record [Proposal]

**Use the existing `suppliers` table, with a mark for who buys from them.** The ledger's foreign key already points there,
the hotel plan said suppliers would be shared (docs/specs/step10-hotel.md), and one PAN is one supplier for both businesses.
Guests already work this way: Sulimha's S1300 uses the shared customer table. [Fact]

| Option | Verdict |
|---|---|
| **Shared table, plus "used by Sulimha" and "used by LHC"** | **Chosen.** LHC's lists show only LHC's suppliers |
| A separate Sulimha table | Rejected: a second supplier column on every journal line, its rules, the opening lines and the reports |

- The PAN is required and unique there today. [Fact] Foreign suppliers and small shops have none, so an empty PAN must be
  allowed. LHC's own form keeps asking for it.
- Saving a bill finds the supplier by PAN, or by name when there is no PAN, and creates the record if needed.
- The bill keeps the name and PAN as typed. They are the tax record; the link is only for the ledger.

### 4.2 Buying on credit [Proposal]

- The bill form asks "Paid now or later?". Later needs credit days (from the supplier); the due day is the bill's date plus
  those days.
- **Hotel > Accounts > Suppliers** (new): what is owed to each supplier, the oldest first, with the supplier's statement.
- S2100 by supplier must equal bills less debit notes less payments. This joins the checks shown with each posted day.

### 4.3 Payments [Proposal]

- A payment has the supplier, day, amount, account (front-desk cash, Sulimha Nabil, Sulimha HBL), a reference, and the bills
  it covers. A bank payment needs its reference.
- It may be more than is owed: the rest is an advance and shows as the supplier's debit balance, as at LHC.
- It is never edited. The admin or the accountant voids it with a reason.
- **The cash box count must subtract cash payments** (M9), in the same release.
- "The owner paid" is offered only after Q9. "LHC paid" is not offered: it would need an entry in LHC's book too.

---

## 5. The data model [Proposal]

| Change | Why |
|---|---|
| `sulimha_purchase_bills.supplier_id`, `credit_days`, `replaces_id` (all nullable) | Supplier link, due day, the bill a correction replaces |
| New `sulimha_purchase_line_accounts`: line, account, who, when, why | The account for the ledger. A new row replaces the old one; no row is changed |
| New `sulimha_supplier_payments` | Void only |
| New `sulimha_supplier_payment_bills`: payment, bill, amount | Insert only |
| `suppliers`: the two marks, and an empty PAN allowed | Section 4.1 |

- **Why the account has its own table:** lines can never be updated, and bills dated from 15 January may be entered before this
  build is live. Their accounts must be added afterwards. It also lets the accountant move a cost to another account after the
  return is filed, without touching the tax record.
- Existing bills keep empty new columns. A bill dated before the start never needs them, except when it is unpaid (section 7).
- Every new table gets row history, the TRUNCATE guard and its line in db/roles/app_role.sql. The protected-table count and
  the IRD pack's counts change; the numbers depend on which branch merges first.
- Migration number: the next free one. Branch vat-filing-step1 already uses 080.

---

## 6. Corrections: a bill may be corrected until its VAT period is filed

The accountant's answer (a), 2026-12-24: yes, with a history and a reason, until its VAT period is filed. [Fact] It is built
for LHC only (076). [Fact]

### 6.1 Why "void and enter again" is not enough [Fact]

vat-return-and-fees.md section 3.2 says void and re-enter does the same job in an open month. That holds only when the void
is done **in the same BS month the bill is claimed in**. `purchaseBookMonth` keeps a voided bill in its claim month and puts
the negative line in the month of the void.

Example: a Mangsir bill has VAT of 130, typed as 1,300. It is found in Poush, before Mangsir is filed, then voided and entered
again.

| Return | Should claim | Claims today |
|---|---|---|
| Mangsir | 130 | 1,300 + 130 = **1,430** |
| Poush | 0 | **-1,300** |

The total comes right a month later, but the Mangsir return and its purchase book file are wrong. A bill entered twice does
the same. The tests cover a void after filing, not this case.

**Before filing Mangsir (due 9 January 2027),** look at the purchase list of 23 to 29 Mangsir. If any bill there was voided on
or after 1 Poush, ask the accountant before filing. This read-only query lists them:

```sql
SELECT bill_no, supplier_name, bill_date, voided_at, void_reason FROM sulimha_purchase_bills
WHERE status = 'void' AND claim_year = 2083 AND claim_month = 8
  AND (voided_at + interval '345 minutes')::date >= DATE '2026-12-16';
```

### 6.2 The Correct action [Built 2026-12-29, migration 082, branch sulimha-purchase-correct]

"Correct this bill" opens the bill filled in. Saving does three things in one transaction:

1. The old bill is voided, with the reason.
2. The corrected bill is saved as a new row that names the old one (`replaces_id`).
3. Both stay in the history, side by side.

**The purchase book then leaves the replaced bill out completely:** no positive line, no negative line. Only the corrected
bill is claimed, in its own month or the next one not filed.

This is not LHC's method (changing the row). Sulimha's database refuses any change to a line, and the IRD pack says so. [Fact]
Replacing keeps that true.

| Rule | Reason |
|---|---|
| Allowed only while the bill's **claim month is not filed** | The accountant's rule |
| A **locked ledger day does not stop it** | The lock comes after 3 days, the filing up to about 55 days after the bill. Nothing is rewritten in the locked day: the reversal goes into the next posting |
| A reason is required | The accountant's rule |
| Refused while a debit note is active | As at LHC: void the debit note first |
| Payments stay and follow the bill | If the total changes, the difference is owed, or becomes an advance |
| Admin and accountant only | The same people who void today (O2) |

LHC's correction also needs the day to be unlocked (the owner's reading, 2026-12-25). Sulimha's rule is wider on purpose.

### 6.3 A plain void before filing [Assumption, Q1]

A bill entered twice, or belonging to LHC, is voided and not replaced. The same reasoning says it should leave its unfiled
month too. That changes the owner's rule of 2026-12-21 ("a void is a negative line in the month it is done"), so it waits for
Q1.

### 6.4 After the month is filed

| Case | What to do | Status |
|---|---|---|
| Goods returned or overcharged | Supplier's debit note, in its own month | Built [Fact] |
| Wrong figures | Void and enter again on the same day. The next return carries only the difference, **if every earlier month is filed**. If one is not, the new bill is claimed there and the negative line comes a month later (6.1) | Works today, with that limit [Fact] |
| Items missing from the bill | The same. A second bill with the same number is refused | Works today [Fact] |
| Wrong expense account only | Change the account: the entry is reversed and posted again, the VAT does not move | [Proposal] |

### 6.5 What a correction does in the ledger [Proposal]

| When | Ledger |
|---|---|
| Before the bill's day is posted | Only the corrected bill posts |
| After it is posted | The old entry is reversed and the corrected one posted, both on the next day posted |
| The corrected date is before 15 January 2027 | The old entry is reversed; the corrected bill belongs to the opening balances (section 7) |

---

## 7. The start on 15 January 2027 and the opening balances

### 7.1 What is fixed [Fact]

- Nothing dated before the start posts.
- The opening balances are as at 14 January 2027 and post on the start day.
- The admin can reopen them until the start day is locked. The start day, once posted, locks from **19 January 2027**, even if
  it was posted later than that. Sulimha has no "reopen a day".
- After that the app says "Correct them with a journal voucher", and Sulimha has none (M11).

### 7.2 What the opening must hold from purchases [Proposal]

| Account | Amount | Filled by |
|---|---|---|
| S2100, per supplier | Bills before the start, not paid by 14 January | The app, from bills and payments entered; older debts typed |
| S1450 | Input VAT of the months whose return was not settled by 14 January, plus any credit carried forward | The app, from the returns (P2 of the VAT design) |
| S1600 | Fixed assets owned at the start | Typed |

- **The app does not know which bills are unpaid.** Before the opening is filled, payments made for Mangsir and Poush bills
  must be entered. They never post; they only show what is left.
- The input VAT of an unpaid bill belongs in S1450 all the same: the claim follows the bill, not the payment. [Assumption, Q10]
- The cost of bills before the start is not in the ledger. It falls into S3050 Opening balance equity. [Assumption, Q11]

### 7.3 A Poush bill that arrives late

| When it is entered | What happens |
|---|---|
| Before the opening is confirmed | Fill again: it is included |
| After, while the start day is not locked | The admin reopens the opening, fills and confirms |
| After the start day is locked | It is in the VAT books and never posts by itself. The accountant makes a journal linked to it (Q11) |

**Recommendation: keep the opening as a draft until the Poush return is ready (due 8 February 2027).** The cost: Sulimha's
days wait, because posting needs a confirmed opening. They are then posted one after another. The day-to-day hotel work and
the VAT return do not wait. (O3)

### 7.4 If this build is late

The ledger start does not depend on this build. Bills dated from 15 January are entered as today. When the build goes live,
their accounts and suppliers are filled in, and the rule for late bills (3.4) posts them on the next day posted. The Magh
return's posting waits until then; filing it on IRD's portal does not. [Proposal]

---

## 8. How this feeds the VAT return's posting [Proposal]

The return's posting (step 5 of the VAT design) compares S1450 with the return, document by document. For each return:

> S1450 of the bills and debit notes claimed in it, plus its part of the opening balance = the return's input VAT

- A bill claimed late is in the ledger on the day it posted and in the return of its claim month. Comparing by document, not by
  month, makes both right.
- A replaced bill (6.2) is in neither.
- **Without Q1, a bill voided in a later month still breaks this check:** the return claims it, the ledger does not.
- An import waiting for Q6, or a line without an account, shows as the difference, by name.

New check with each posted day: S1450 = the claimable VAT of the bills in force + the opening - what filings cleared.

---

## 9. The demo dry run

Only on the demo copy, never production. **Run it on or after 15 January 2027**, so that Poush 2083 has ended.

### 9.1 Prepare

1. Reset the demo **without the seed's purchases** (its step 6). They are dated on the day it runs [Fact], so with the earlier
   start below they would post and change the totals. The seed needs a switch for this (build step 2).
2. Before anything posts, set the start of Sulimha's books to **1 Poush 2083 (16 December 2026)**. The app allows this only
   while the book has no entries. [Fact] M10 must be fixed first.
3. Add the accounts of 2.2 and approve the chart.
4. Enter an unpaid Mangsir bill of 5,000 + 650 from supplier Old Bills. Fill and confirm the opening: S2100 owes that
   supplier 5,650, and S1450 holds 650. File Mangsir, which must come before Poush.

### 9.2 Enter bills dated in Poush, then post

The bills are dated in Poush, but **a void or a correction always carries the day it is really done** [Fact], and a day can
be posted only after it has ended. [Fact] So the run takes two days: on the first, enter everything, post up to the day
before, then correct and void; on the second, post the first day and compare.

| # | Do | Expect |
|---|---|---|
| 1 | Bill, supplier A, on credit: linen 30,000 + 3,900 and laundry 5,000 + 650 | S5310 30,000 · S5320 5,000 · S1450 4,550 · S2100 39,550 |
| 2 | PAN bill, supplier B: flowers 1,500, paid in cash | S5300 1,500 · S1100 -1,500 · nothing owed |
| 3 | Bill, supplier C, VAT not claimable: repairs 2,000 + 260, paid from Nabil | S6700 2,260 · S1200 -2,260 · S1450 nothing |
| 4 | Bill, supplier D, capital: 80,000 + 10,400, on credit | S1600 80,000 · S1450 10,400 · S2100 90,400 |
| 5 | Debit note on 1: linen 3,000 + 390 | S5310 -3,000 · S1450 -390 · S2100 -3,390 |
| 6 | Bill, supplier E: soap typed 1,000 + 130. Post its day. Correct it to 100 + 13 | Reversed and posted again: S5300 100 · S1450 13 · S2100 113 |
| 7 | Bill, supplier E: 1,000 + 130. Post its day. Void it | Everything back to nil |
| 8 | Pay supplier A 20,000 from Nabil | S2100 -20,000 · S1200 -20,000 |
| 9 | Enter a PAN bill of 700, supplier F, dated on a day already posted, and leave it | It posts on the next day posted, naming its own date: S5300 700 · S2100 700 |

### 9.3 Compare

The purchase and payment entries only, up to the first day of the run, without the opening and without the hotel's own
entries:

| Debit | Rs | Credit | Rs |
|---|---|---|---|
| S5310 Linen | 27,000 | S2100 supplier A | 16,160 |
| S5320 Laundry | 5,000 | S2100 supplier D | 90,400 |
| S5300 Supplies | 2,300 | S2100 supplier E | 113 |
| S6700 Repairs | 2,260 | S2100 supplier F | 700 |
| S1600 Fixed assets | 80,000 | S1100 Cash | 1,500 |
| S1450 Input VAT | 14,573 | S1200 Nabil | 22,260 |
| **Total** | **131,133** | **Total** | **131,133** |

Then check:

- The Poush return's input VAT is 14,573 if Q1 is yes. With today's rule for voids it is 14,703, and the month of the run has
  -130 for bill 7.
- The cash box count expects 1,500 less than without bill 2.
- The Balance Sheet balances, and **LHC's Trial Balance has not changed by a paisa**.
- After Poush is filed, "Correct this bill" on bill 6 is refused and says why.
- The accountant works out the same month on paper and compares.

---

## 10. Build plan

Each step is its own branch, tested and released alone. The owner runs each migration after a backup.

| Step | What | Needs | Migration | Size |
|---|---|---|---|---|
| **1** | Correct a bill until its month is filed (6.2); the purchase book leaves out a replaced bill; a plain void before filing, if Q1 is yes | Q1 for the plain void; O1 and O2 | Yes, `replaces_id` | Small |
| **2** | Accounts of 2.2; the account per line; supplier records and the link; the start date read from the settings; entry form and guide. **Posts nothing yet** | Q2, Q3 | Yes | Medium |
| **3** | Payments, what is owed, supplier statement, the cash count. Posts nothing yet | Step 2 | Yes | Medium |
| **4** | A general journal voucher for Sulimha, also linked to a bill. **Built 2026-12-29** (branch sulimha-journal); 084 is only for the paper-invoice summary beside it | None | 084 | Small |
| **5** | Opening: S2100 per supplier and S1450; a supplier on a typed opening line (M8) | Step 3, Q10, Q11 | No | Small |
| **6** | **Posting:** bills, debit notes, payments, voids, corrections, late documents, the checks; then the demo dry run | Steps 1 to 5 | No | Medium |
| **7** | Imports; TDS on suppliers; paid by the owner | Q6; Q8; Q9 | Perhaps | Small each |

- **Start with step 1.** It has no posting in it and makes the returns right. It cannot be relied on for Mangsir: check that
  return by hand (6.1).
- **Step 4 can go at any time,** and the accountant needs it for more than purchases.
- **The VAT return posts only after step 6** (step 5 of the VAT design, with S2200 of the opening).
- Every release updates docs/CHANGELOG.md, docs/HANDOFF.md, docs/specs/sulimha-chart.md, the IRD pack's sentence that Sulimha's
  purchases do not post (claim 90), and the "Not posted" texts on the screen when step 6 goes live.

Tests each step must add:

| Area | Must prove |
|---|---|
| Entries | Every row of 3.2 to the paisa; a line without an account stops its day; LHC's PAN does not post |
| Corrections | Found in a later month before filing: the return is right (the example in 6.1); refused after filing; a race with a filing changes nothing (real PostgreSQL) |
| Late | A bill entered after its day posts once; voided before posting never posts; voided after reverses once |
| Suppliers | S2100 equals bills less notes less payments; LHC's supplier list and aging unchanged |
| Opening | An unpaid Poush bill opens on S2100; confirming with a supplier line works |
| Database | The new tables refuse changes, deletes and TRUNCATE, also as the app role |
| Books apart | No LHC entry, total or report changes; ledgerBookLint passes |

### Left out on purpose

- Stock quantities, depreciation, a fixed asset register, payroll and Sulimha's month close: separate items of the hotel plan.
- TDS deposits to the tax office: the general journal covers them until that is designed.
- The café's purchases after it moves under Sulimha's PAN: see [cafe-under-sulimha.md](cafe-under-sulimha.md).

---

## 11. Questions

**These questions are kept on the board now** (Accountant questions in the app, migration 081, 2026-12-29) as PUR-Q1 to PUR-Q19 and PUR-O1 to PUR-O5.
Answer, change and print them there; this list is the wording they started from.

### 11.1 For the accountant (yes / no, or an account code)

| # | Question | Answer | If no answer, the build |
|---|---|---|---|
| **Q1** | A bill was entered by mistake and voided **before** its VAT month is filed. Should it be left out of that month's return completely, with no negative line later? | yes / no | Keeps today's rule: claimed in its month, negative in the month of the void. A corrected bill is still left out, as you answered on 24 December |
| **Q2** | Are the 14 expense accounts in section 2.2 right? For a wrong one, give the code to use. | yes / code | Adds them with "(to confirm with the accountant)" in the name |
| **Q3** | Are goods bought (soap, linen, souvenirs) an expense on the day of the bill, with no stock account? | yes / code of a stock account | Expense at once |
| Q4 | Is there an amount below which a lasting item is an expense, not a fixed asset? | no / amount | No limit: the person entering chooses "Capital asset" or not |
| Q5 | Is one account, S1600, enough for all fixed assets now? | yes / codes | S1600 only |
| **Q6** | For an import: is the VAT paid to customs, not to the supplier? | yes / no | Imports stay in the VAT books and do not post |
| Q7 | Is customs duty part of the cost of the goods? | yes / code | Same as Q6: imports wait |
| **Q8** | Must Sulimha withhold TDS when it pays suppliers of services (laundry, repairs, rent)? | yes / no | No TDS field. The full amount is paid, and the screen says TDS is not worked out |
| Q9 | If the owner pays a bill from their own money, is it a debt to the owner? | code (proposed: S2380) / no | "The owner paid" is not offered |
| Q10 | Does input VAT count from the bill's date, even when the bill is not paid yet? | yes / no | Yes, as the return already does |
| **Q11** | A bill dated before 15 January 2027 arrives after the opening balances are locked. Is its cost posted to S3050 Opening balance equity? | yes / code | Nothing posts by itself; you make the journal, and that return's posting waits |
| Q12 | Rent, insurance and similar bills covering several months: may the whole bill be an expense on its date? | yes / code of a prepaid account | Whole bill on its date |
| Q13 | Does VAT that cannot be claimed on a fixed asset go into the asset's cost? | yes / code | Yes, the same as your answer 3 |
| Q14 | A debit note's VAT reduces input VAT in the month of the debit note. Right? | yes / no | Yes, as built |
| Q15 | May a bill be corrected after its ledger day is locked, if its VAT month is not filed? The change posts on a new day. | yes / no | Yes |
| Q16 | After filing, may a cost be moved to another expense account, with no change to the VAT? | yes / no | Yes, with a reason and history |
| Q17 | Is there a limit on paying one supplier bill in cash? | no / amount | No limit and no warning |
| Q18 | Should a bill with no PAN and no VAT (small shop) be accepted as an expense? | yes / no | Accepted, as today |
| Q19 | Do LHC's bills to Sulimha belong in Sulimha's purchase book? | yes / no | Allowed there, but never posted twice |

### 11.2 For the owner

| # | Question | If no answer |
|---|---|---|
| O1 | May step 1 (correct a bill) be built first, before the rest? | It waits with the others |
| O2 | The admin and the accountant may correct a bill, the same as voiding. Agreed? | Admin and accountant |
| **O3** | May the opening balances stay a draft until the Poush return is ready (due 8 February 2027)? | The recommendation in 7.3 is on the screen; you decide when to confirm |
| O4 | May Sulimha and LHC share one supplier list, each seeing only its own? | Shared, as in 4.1 |
| O5 | Are payments for Mangsir and Poush bills written down anywhere? They are needed for the opening. | Each unpaid bill is typed by hand in the opening |

---

## 12. Sources

- **Code:** lib/sulimhaPurchases.ts, lib/sulimhaBooks.ts, lib/sulimhaMirror.ts, lib/sulimhaChart.ts, lib/postingRules.ts,
  lib/glPosting.ts, lib/glRules.ts, lib/ledger.ts, lib/periodLock.ts, lib/openingReopen.ts, lib/billCorrections.ts,
  lib/reports/sulimhaVatReturn.ts, lib/access.ts; routes/sulimhaPurchases.ts, routes/sulimhaBooks.ts, routes/hotel.ts,
  routes/purchases.ts; the web's SulimhaPurchases.tsx; __tests__/sulimhaVat.test.ts; scripts/demo/seed.ts and reset.sh.
- **Migrations:** 013, 044, 045, 047, 048, 070, 072, 075, 076.
- **Decisions:** CLAUDE.md, docs/ird/accountant-answers.md, docs/specs/sulimha-chart.md, docs/specs/step10-hotel.md,
  docs/design/vat-return-and-fees.md, docs/design/cafe-under-sulimha.md.
- **Not consulted:** IRD's site, the VAT Act, customs or income-tax rules. Every such rule here is a question, not a claim.

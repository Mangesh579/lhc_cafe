# The café under Sulimha Durbar's PAN and VAT (design)

Status: **design only, nothing built.** Written 2026-12-28 (13 Poush 2083) for the owner and the accountant, from the code
at 0bbce8e and the documents in this repository. It builds on the shorter plan in
[docs/ird/lhc-under-sulimha.md](../ird/lhc-under-sulimha.md). It is not tax or legal advice: the accountant and the tax
office confirm every tax point.

**How to read the marks**

- **[CODE]** read in the program; the file is named.
- **[DOC]** written in one of this repository's documents, or given in the owner's brief.
- **[ASSUMPTION]** not proved by either. Somebody must confirm it.

**The two businesses**

| | Sulimha Durbar (hotel) | LHC (café and barista school) |
|---|---|---|
| PAN | 108826304 | 194139113 |
| VAT | Registered 9 Dec 2026 (23 Mangsir 2083) | Not registered |
| Bills today | VAT invoices since 11 Dec, all test until IRD gives permission; real sales are on paper | Bills without VAT |
| Ledger in the app starts | 15 Jan 2027 (1 Magh 2083) | 16 Dec 2026 (1 Poush 2083) |

## Summary

- **Recommended:** the café becomes a **second outlet of Sulimha**, with its own invoice series and its own café accounts,
  and one VAT return for the whole business (option B, section 3).
- **The date:** 15 Jan 2027 is right for the hotel's ledger. It is too early for the café. We recommend the first day of a
  Nepali month after IRD's permission and the accountant's answers: **13 Feb 2027 (1 Falgun 2083) at the earliest**.
- **Do not turn on the café's existing VAT switch to make this move.** It would print tax invoices with LHC's PAN, and
  LHC is not VAT registered.
- **The answer that changes the work most** is whether the barista school moves too, or stays with LHC.

---

## 1. What changes on the day

### 1.1 How the app separates the two businesses today

- There is one database, one list of users and one customer list. No table describes a "company", "outlet" or "branch".
  [CODE: lib/db/src/schema]
- The ledger has two books, `lhc` and `sulimha`, which are never added together. [CODE: lib/books.ts]
- Everything the café and school do posts to the `lhc` book. Everything the hotel does posts to `sulimha`.
  [CODE: lib/glPosting.ts, lib/sulimhaBooks.ts]
- Sulimha's name and PAN are settings, and each hotel invoice keeps the seller it was issued with.
  [CODE: lib/hotelFolio.ts, lib/hotelCounter.ts]
- LHC's PAN is typed into **17 program files**, and a café bill does not record its seller.
  [CODE: for example lib/reportExport.ts, lib/kot.ts, lib/taxInvoice.ts, pages/orders.tsx]

### 1.2 Point by point

| Area | Today | On the day |
|---|---|---|
| **Seller on printed bills** | LHC's name and PAN come from the program, not from the bill. [CODE] | New bills name Sulimha Durbar, PAN 108826304. Old bills must still reprint with LHC's PAN, so each bill must first record its seller. Simply replacing the number would reprint old bills with the wrong PAN. |
| **Invoice series** | Every settled café bill gets `2083/84-00001`. A VAT bill would also get `TI-2083/84-00001`, a series shared with school fees. The hotel uses `SD-TI-`, `SD-CN-`, `SD-RC-`. [CODE: lib/fiscal.ts, lib/salesVat.ts] | LHC's series stop at the last LHC bill. The café starts a new series at 00001, for example `SD-C-TI-` and `SD-C-CN-`. The prefix is only a suggestion. |
| **VAT on café bills** | Off. If on, 13% is added **on top of** menu prices, after discounts, by the day the bill is **paid**. [CODE: routes/orders.ts, lib/salesVat.ts] | 13% on every taxable sale. A Rs 200 item costs the guest Rs 226 unless prices are changed. A table opened before midnight and paid after it follows the new rules. |
| **Complimentary (NC) bills** | They take an invoice number and carry no VAT. [CODE] | The accountant decides whether VAT is due on them. |
| **Abbreviated invoices** | The café can issue them up to Rs 10,000 with no named buyer. [CODE] The IRD pack says none are requested, for the hotel. [DOC: build_pack.py] | The café needs them for walk-in guests, so the pack must ask for them. |
| **VAT on school fees** | Uses the **same VAT switch as the café**. A course is taxable (the default, not confirmed) or exempt. VAT is fixed when the fee invoice is made. [CODE: routes/school.ts] | If the school moves, new fee invoices follow the accountant's ruling. If it stays with LHC, the school and café need separate switches, because LHC has no VAT. |
| **Fees already invoiced** | The whole fee is invoiced at admission, held as advance fees (2350) and earned over the course (4100). [CODE] | Invoices before the date have no VAT, though part of the course is taught after it. The accountant decides if anything is due. |
| **Café ledger** | Book `lhc`, open since 1 Poush. The start date cannot be changed once entries exist. [CODE: routes/gl.ts] | LHC's figures stop at the cut and the café's figures under Sulimha begin. How this is done differs by option (section 2). |
| **Opening balances** | Sulimha's opening is as at 14 Jan 2027 and must be confirmed before it can post. "Fill from the app" takes the figures of that moment, not of a past day. [CODE: lib/openingBalances.ts] | The café needs its own closing and opening figures: cash, banks, stock, equipment, receivables, payables, advances, staff balances and owner's equity. Counting must happen that night. |
| **Sulimha's chart** | It has no accounts for food and drink sales, stock, stock used, school or complimentary cost. [CODE: migration 047] | Needed only if the café's accounts move into Sulimha's book (option A). |
| **Stock and cost** | Stock has no owner recorded. VAT paid on purchases is inside the cost, because LHC cannot claim it. [CODE; DOC: accountant-answers.md] | Count and value stock at the close. Later VAT bills in Sulimha's name can be claimed, so new stock costs less than old stock. VAT inside old stock probably cannot be claimed [ASSUMPTION]. |
| **Purchases and suppliers** | LHC and Sulimha keep separate purchase records, and the duplicate-bill check does not look across the two. [CODE] | Suppliers must bill Sulimha, PAN 108826304. The duplicate check must cover both. |
| **Hotel breakfast** | LHC bills Sulimha Rs 800 per breakfast on credit. [CODE: routes/orders.ts] | A business cannot bill itself. It becomes an internal transfer with no invoice and no VAT [ASSUMPTION: accountant confirms]. Left as it is, the app would add 13%. |
| **Café extras for hotel guests** | A credit bill from LHC to the guest, paid at check-out. [CODE] | A Sulimha bill on the café's series. It can stay a separate bill. |
| **Money between the two** | LHC records 1280 (card money Sulimha holds) and 2390 (owed to Sulimha). Sulimha mirrors with S2400 and S2410. [CODE: lib/sulimhaMirror.ts] | These become amounts inside one business. Settle them in money before the date, or clear them by a journal. |
| **Receivables** | Customer balances (1300), receipts `RV`. [CODE] | Old LHC bills are still LHC's. Either LHC collects them, or Sulimha takes them over. A later credit note must follow the original bill: no VAT, LHC's PAN. |
| **Payables, TDS, payroll** | Suppliers, staff and TDS are under LHC. Payroll for Sulimha is not built. [CODE] | Old supplier bills are paid as LHC's or taken over. From the date TDS and salaries belong to the employer, Sulimha, if staff transfer. |
| **Vouchers** | `RV`, `CV`, `PV`, `JV`, `DN` and others are numbered per type and fiscal year. [CODE] | Use new prefixes from the date, so LHC's and Sulimha's vouchers cannot be confused. No gift-voucher feature was found. |
| **Loyalty** | One customer list. One point per Rs 10 paid before VAT. The points are not in the ledger as a debt. [CODE: lib/receivableRules.ts] | Points and rewards can carry on unchanged. The owner decides whether Sulimha honours them; the accountant decides whether to record a liability. |
| **QR menu** | Already shows "VAT 13% extra" when café VAT is on. Shows the café's brand name. [CODE: routes/public.ts, NewQrPage.tsx] | The VAT note appears by itself. QR codes need no reprinting, because the addresses stay the same. The brand can stay if the legal seller is on the bill. |
| **Cancelled paid bills** | A cancellation records a reason but makes **no numbered credit note**. Only credit bills get `CN-`. [CODE: routes/orders.ts] The IRD pack now says so, and that the credit note is a requirement before the move. [DOC: build_pack.py 3.4, corrected 2026-12-29] | Every cancelled tax invoice needs a numbered credit note. **Must be built before the move** (section 6, part 3). |
| **Card machines and QR** | Separate LHC and Sulimha machines. [CODE: lib/postingRules.ts] | Money for Sulimha's sales should reach Sulimha's bank. In whose name each machine is held is unknown [ASSUMPTION: LHC's are in LHC's name]. |
| **Staff access** | Set by role and page, not by business. Sulimha's accounts are for the admin and accountant. [CODE: lib/access.ts] | Logins stay the same. The IRD officer login, which sees only the hotel today, must also see the café's registers. |
| **Reports** | Headed with LHC's name and PAN. [CODE: lib/reportExport.ts] | Headed by the date they cover. A report that crosses the date must be split or show both sellers. |
| **VAT return** | One return per business, separate code. Sulimha's reads only hotel and paper invoices. [CODE: lib/reports/sulimhaVatReturn.ts] | One Sulimha return with hotel and café sales and purchases. LHC never registered, so it has no VAT return to finish. |
| **IRD registers** | The master bill, corrections register, data export and upload file cover the hotel only. [CODE: migrations 054 and 055, lib/dataExport.ts, lib/reports/irdUpload.ts] | All must include café bills, one row per invoice and per credit note. |
| **Protection against deletion** | Hotel bills are protected inside the database. Café bills are protected only by the program. [DOC: procedure-compliance.md 6 ख, 6 ट] | The same database protection on café bills, before the move. The pack already promises it. |

### 1.3 Why 15 January is right for the hotel and early for the café

15 Jan 2027 is 1 Magh, a clean first day of a VAT month. The accountant's wish to line up the two ledgers is sound. These
facts stand against it for the café:

1. It is 18 days away, and the café parts in section 6 are not built.
2. Electronic bills may be issued only after the tax office's permission, and Sulimha has none yet.
   [DOC: procedure-compliance.md 4 क]
3. The pack plans a notice of change **with café samples** before the move. Those samples do not exist yet. [DOC]
4. The café's Poush cannot be closed until about 18 Jan, because a day locks four days later. Closing figures on 15 Jan
   would be provisional. [CODE: lib/periodLock.ts; DOC: GO-LIVE.md]
5. The hotel's ledger starts the same day. Two first days at once make mistakes harder to trace.

| Possible date | Nepali date | View |
|---|---|---|
| 15 Jan 2027 (Fri) | 1 Magh 2083 | Only on paper VAT invoices, with the tax office's approval |
| **13 Feb 2027 (Sat)** | **1 Falgun 2083** | **Earliest sensible date**, if permission and answers arrive in time |
| 15 Mar 2027 (Mon) | 1 Chaitra 2083 | The next choice if they do not |
| 17 Jul 2027 (Sat) | 1 Shrawan 2084 | Cleanest for accounts (new fiscal year), but five months later |

Is there a legal reason the café must move by a certain day? None was found in the repository. If there is one, it
outweighs this table (question 2).

---

## 2. Options

Effort is relative (small, medium, large). It is a judgement from reading the code, not a measured estimate.

### Option A: the café as a department of one company

All café entries post into Sulimha's book, beside the hotel's. Bills may share the hotel's series or have their own.

- **Effort: large.** The café's posting rules, reports, stock, payroll, purchases and opening are all fixed to LHC's
  accounts [CODE: lib/glPosting.ts, lib/postingRules.ts]. All would need rebuilding on Sulimha's chart, with a department
  mark on each entry.
- **Risk: high.** It changes the hotel's new ledger in its first weeks and every café posting at once.
- **From the accountant:** one combined chart, department rules, one opening for everything, how shared costs are split.
- **IRD pack:** simplest to explain at the end (one book, one set of registers). The largest rewrite: schema, screenshots,
  samples and claims all change.

### Option B: the café as a second outlet with its own series under one PAN (recommended)

Bills carry Sulimha's PAN and a café series. The café keeps its own accounts as a division. VAT return, sales and purchase
books, IRD registers and the yearly statements combine hotel and café, with amounts between them removed.

- **Effort: medium** if the school moves too, because LHC's existing café book can continue as the café division after a
  dated cut. **Medium to large** if the school stays, because LHC then still needs its book and the café needs a new,
  third one.
- **Risk: medium.** Daily café work and the hotel's ledger hardly change. The risks are the cut in the accounts and the
  combined return, and both can be checked against the separate figures.
- **From the accountant:** approval of the cut and transfer entries, a mapping of café accounts to the combined
  statement, the treatment of internal amounts.
- **IRD pack:** adds an outlet, a second series, café samples and abbreviated invoices, and widens the registers. The
  hotel sections stay largely as they are. Two series under one PAN needs the tax office's acceptance.

### Option C: keep two ledgers and consolidate by hand

Only the identity, series and VAT on café bills change. The accountant combines the two sets of figures outside the app.

- **Effort: small to medium.** The seller, series, credit notes and protection are still needed.
- **Risk: low to build, high every month.** One VAT return would be typed together from two sources, and a missed bill or
  double-counted breakfast would not be caught by the app.
- **From the accountant:** a monthly consolidation sheet, and responsibility for it.
- **IRD pack:** weakest. The registers and upload file would not show all of the taxpayer's sales in one place.

### Option D: wait for the new fiscal year

The café stays with LHC until 17 Jul 2027 (1 Shrawan 2084), then moves by option A or B.

- **Effort:** the same as A or B, with more time.
- **Risk: lowest for the accounts:** no mid-year split, new series start naturally. The two PANs stay for five more
  months, and LHC may have to register for VAT itself if its sales pass the legal limit [ASSUMPTION: accountant checks].
- **From the accountant:** confirmation that waiting is allowed.
- **IRD pack:** no change now. The hotel's application goes ahead alone and the café follows as a change.

| | A: department | **B: outlet** | C: by hand | D: wait |
|---|---|---|---|---|
| Effort | Large | **Medium (more if the school stays)** | Small to medium | As A or B, later |
| Risk on the day | High | **Medium** | Low | Low |
| Risk every month | Low | **Low** | High | Low |
| One VAT return from the app | Yes | **Yes** | No | Yes, from July |
| Café and hotel profit seen separately | With department marks | **Yes** | Yes | Yes |

---

## 3. Recommendation: option B

1. **It gives the tax office one taxpayer** (one PAN, one return, one set of registers) without rebuilding the café's
   accounts.
2. **It leaves the hotel's ledger alone** while that ledger is new.
3. **Its own series keeps problems apart.** A café numbering problem cannot touch hotel invoices, and it is always clear
   which counter issued a bill.
4. **It does not block option A.** The two can become one book at a new fiscal year if the accountant prefers.

Three conditions:

- **A clean cut.** LHC's book already holds another taxpayer's entries. No report under Sulimha's PAN may include figures
  from before the date.
- **The school is decided first.** The simplest case is that the school moves on the same day. The brief says the school
  is part of LHC and asks about VAT on its fees. The IRD pack says LHC "keeps only the barista school" and that it is
  "not running". Both cannot be the plan (questions 4 and 5).
- **Tax invoices only after permission.** Until then café VAT invoices would be on paper, and only with the tax office's
  prior approval. [DOC: procedure-compliance.md 8 ख]

---

## 4. Cut-over plan

"D" is the chosen date, the first day of a Nepali month. If a step is not finished, D moves by one month.

### 4.1 Before the day

| When | Step | Who |
|---|---|---|
| Now | Answer section 5. Ask the tax office about the second series and the notice of change | Owner, accountant |
| Then | Build the parts in section 6, switched off | Claude Code |
| After building | Dry-run on the demo (4.2). Print the café samples for the notice | Claude Code, owner |
| D minus 3 weeks | File the notice of change with the samples. Permission must be in hand before D | Owner, accountant |
| D minus 2 weeks | Tell suppliers to bill Sulimha, PAN 108826304, from D. Ask the banks about the card machines and QR | Owner |
| D minus 1 week | Rehearse on a copy of the real data (4.3). Decide prices and print menus | Owner, Claude Code |
| D minus 3 days | **Go or no-go:** the credit note on a cancelled paid bill is live (section 6, part 3), permission, answers, rehearsal and backup all done, otherwise move D | Owner |

### 4.2 Dry-run on the demo

The demo is a separate database and prints "SAMPLE – NOT A TAX DOCUMENT". Its sample data covers the hotel, so café
samples must be added first. [CODE: scripts/demo/seed.ts; DOC: demo-setup.md]

1. Make LHC bills: cash, card, credit, split, complimentary, and one paid and then cancelled.
2. Leave one table open. Set the demo's café date and pass midnight, or simulate it.
3. Pay the open table. It must carry Sulimha's PAN, the café series number 00001 and 13% VAT.
4. Make a full and an abbreviated invoice, a credit note, a breakfast, a room extra and, if it moves, a school fee.
5. Reprint an old bill. It must still show LHC's PAN and no VAT.
6. Credit an old LHC bill. The note must carry no VAT.
7. Check that the combined sales book equals hotel plus café to the paisa, and that breakfast is not in it.
8. Check that the master bill shows every invoice once, with no gap in either series.
9. Run the rollback (4.5) and repeat.

**It passes only if all checks hold.** The accountant signs the printed samples and the combined VAT return.

### 4.3 Rehearsal on a copy of the real data

The existing rehearsal script copies the real database and runs a second app beside it, without changing the real one.
[CODE: scripts/server/rehearsal.sh] Use it to try the closing figures, the transfer entry and the opening with real
balances. The owner runs it.

### 4.4 The day: what the owner does

**The evening before (D minus 1)**

1. Close every table. Take payment or make the bill credit. Leave none open past midnight.
2. Close the cash drawer and count the cash. Settle the card machines.
3. Count kitchen and drinks stock and enter the count.
4. Write down the last LHC number of every series.
5. Take a backup and check that it finished.

**The morning of D, before opening**

1. Confirm the café's date in the app, as admin.
2. Make a first small real sale. Check the name, PAN 108826304, series number 00001, VAT and total **before serving
   others**.
3. Check that the QR menu shows VAT or the new prices.
4. Check that an old bill still reprints with LHC's PAN.
5. Tell staff: one invoice for every sale, no cancelling without a reason, call the owner if a bill looks wrong.

**That evening and the following days**

1. Compare the café's sales, VAT and money with the drawer and card machines.
2. When LHC's last day has locked (about four days later), close LHC's month. The accountant then approves the closing
   figures, the transfer entry and the opening.
3. Before the 25th of the next month, compare the first combined VAT return with the two separate totals. For Falgun
   this is 25 Chaitra.

### 4.5 Rollback

| When the problem is found | What to do |
|---|---|
| Before D | Clear or move the date. Nothing has been issued. |
| On D, before the first real invoice | The same. The café goes on with LHC's bills that day. |
| **After the first real invoice** | **No going back.** Issued invoices are never deleted or renumbered. Fix forward: credit note and new invoice, or restore the earlier version of the app (`scripts/server/rollback.sh`) if that version already understands the move. |
| The app cannot bill | Paper invoices from an approved book, entered later. Get the approval **before** D. |

Do not restore the database backup after D's first invoice: it would erase issued invoices. The backup is for a disaster,
and any bills after it must be entered again from the printed copies.

---

## 5. Questions

Please answer yes, no or a date. Where a choice is needed, each part is a yes/no.

### For the owner

1. May the café's move wait until 13 Feb 2027 (1 Falgun 2083) or later, instead of 15 Jan 2027?
2. Is there a date by which the café must have moved? If yes, which date?
3. Has the tax office been told that the café will be part of Sulimha Durbar? If yes, on what date?
4. Does the barista school move to Sulimha on the same day as the café?
5. Is the barista school running now, with students who have paid fees?
6. Will LHC's PAN 194139113 be closed after the move? If yes, on what date?
7. May café bills be headed "Sulimha Durbar", with "Legendary House Cafe" below as the outlet's name?
8. Should the café have its own invoice series, separate from the hotel's?
9. Should 13% be added on top of today's menu prices, so that a Rs 200 item becomes Rs 226? ("No" means the menu price
   already includes VAT, which needs building.)
10. Will all café staff become employees of Sulimha on the same day?
11. Are the café's Nabil and HBL card machines and QR in LHC's name? If yes, can the banks change them before the date?
12. Will loyalty members keep all their points and rewards?
13. Was LHC's opening balance as at 15 Dec 2026 confirmed in the app, and are days being posted since 16 Dec?

### For the accountant

14. Has IRD's permission for Sulimha's software been given? If not, on what date is it expected?
15. If the café moves before permission, may it issue paper VAT invoices, with the tax office's written approval?
16. Does the tax office accept two invoice series (hotel and café) under one PAN?
17. May the café issue abbreviated tax invoices up to Rs 10,000 to guests who give no name?
18. May the café keep separate accounts as a division, combined for the VAT return and yearly statements?
19. May the move happen in the middle of a fiscal year, with LHC's accounts ending the day before?
20. Must LHC file a final income-tax return for the part-year? If yes, by what date?
21. Is VAT due when LHC's stock and equipment pass to Sulimha?
22. May Sulimha claim any VAT that LHC paid on stock still on the shelf?
23. Are barista course fees subject to 13% VAT?
24. If yes, is VAT due on the part of a course taught after the date, when the fee was invoiced before it?
25. Do LHC's unpaid customer bills and supplier bills move to Sulimha? ("No" means LHC settles them itself.)
26. Should the balances between the two (1280, 2390, S2400, S2410) be settled in money before the date? ("No" means one
    clearing journal.)
27. Is it right that hotel breakfast becomes an internal transfer, with no invoice and no VAT?
28. Is VAT due on complimentary (NC) items?
29. Must unused loyalty points be shown as a liability?
30. Is LHC below the sales limit for compulsory VAT registration until the date?

---

## 6. What Claude Code can build without further input

These are needed under options A, B and C. Each would be built **switched off**, so that nothing changes until a date is
set.

| # | Part | Why no answer is needed |
|---|---|---|
| 1 | Record the seller (name, address, PAN) on every café bill, fee invoice, credit note and voucher, and fill LHC's details into the old ones | Old bills are LHC's whatever is decided |
| 2 | Read the seller from one dated setting instead of the 17 files, with LHC as today's value | Prints exactly what it prints now |
| 3 | **MUST BUILD before the move:** a numbered credit note when a paid café bill is cancelled, saved in one step (details below) | Needed for any tax invoice; the IRD pack states it as a requirement |
| 4 | Database protection on café bills, items, payments, credit notes and print records | Already promised in the IRD pack |
| 5 | A master bill, corrections register and data export for the café, in the hotel's format | The format is set by IRD's procedure |
| 6 | A block on the café's VAT switch while the seller on café bills is not VAT registered | Prevents the mistake named in the summary |
| 7 | A read-only preview of a combined sales book, purchase book and VAT return | Files nothing; helps the accountant decide |
| 8 | A readiness page listing what is done and missing before the date | Read-only |
| 9 | Café samples for the demo, and automatic tests of the steps in 4.2, including midnight | Demo and tests only |

Filling in the old bills (part 1) and the protection (part 4) need a database change, which the owner runs as usual.

**Part 3 is a must-build (owner, 2026-12-29).** The café does not move under Sulimha's PAN and VAT until it is built, tested and
on the server. Today (docs/cancellation-report.md):

- A paid bill cancelled from the Order Log makes a correction, the refund and an audit line, but **no credit note**.
- A credit invoice cancelled from Receivables already gets one (`CN-`). That code is the one to reuse.

Done means:

1. Cancelling a paid café bill, by any route, makes one credit note in the same transaction: the next number of its series with no
   gap, the original invoice's number and date, the reason, who and when, and the invoice's own VAT.
2. The cancelled bill can be reprinted and shows it is cancelled, with the credit note's number. Today a cancelled bill cannot be
   reprinted.
3. The sales register, the VAT return and the ledger all take the credit note on its own day. Today a bill cancelled in a later
   month shows at zero on its original day in the register, and as a negative in the later month in the return.
4. Two cancels at the same moment make one credit note.

A part refund on a paid bill (Order Log correction) also makes no credit note and is not in the Sales register. The accountant
should confirm that it needs one too.

**Must wait for answers**

| Part | Waits for question |
|---|---|
| The café date and the switch to Sulimha's PAN | 1, 2, 14, 15 |
| The new prefixes and the wording on the bill | 7, 8, 16, 17 |
| Prices that include VAT | 9 |
| Café accounts: continue LHC's book or start a new one, and the transfer entry | 4, 6, 18, 19, 21, 22, 25, 26 |
| School fees | 4, 5, 23, 24 |
| Breakfast as an internal transfer; VAT on NC items | 27, 28 |
| Payroll and TDS under Sulimha | 10 |
| The IRD pack's text on the café | 3, 14, 16, 17 and the date |

**One point to check for the hotel, whatever the café does:** Sulimha's ledger, as written, posts every hotel invoice in
the app from 15 Jan and does not check IRD's go-live date. If hotel test invoices are still being made then, they would
enter the real ledger, while the paper invoices would not. [CODE: lib/sulimhaBooks.ts, lib/sulimhaPaper.ts] This should be
settled before 15 Jan.

---

## 7. What was not checked

- No program was run and no real data was opened. All [CODE] points come from reading.
- Tax rules were taken from this repository's documents, not from the Acts. Points about the transfer of stock, input VAT
  on stock, registration limits and part-year returns are open questions, not findings.
- What the tax office has already been told, and in whose name the bank machines are held, is not recorded here.

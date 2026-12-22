# Plan: the café moves under Sulimha Durbar's PAN and VAT

Status: **plan only, nothing built** (owner's brief 2026-12-22). The café (Legendary House Cafe & Barista Coffee School,
PAN 194139113) is to trade under Sulimha Durbar's PAN and VAT registration (PAN 108826304, VAT registered from 23 Mangsir
2083 = 2026-12-09), same owner. This lists what must change on the day it happens and the questions to answer first. It
is not legal or tax advice; the accountant and IRD confirm each point.

## What the app does today

- Two businesses in one app: LHC's books (book `lhc`) and Sulimha's (book `sulimha`, from 1 Magh 2083), never added
  together (docs/specs/step10-hotel.md, CLAUDE.md "Sulimha's books").
- LHC is not VAT registered: café bills carry no VAT, VAT is behind a switch that is off; its invoice numbers are
  2082/83-00001 style, tax invoices would be TI-<FY>-00001, receipts RV, cash vouchers CV, and so on.
- Sulimha issues its own SD- / SD-TI- / SD-CN- / SD-RC- numbers, has its own VAT return (Hotel > Accounts > VAT return)
  and bills on paper until IRD permits the software (go-live date).
- LHC's PAN 194139113 is printed from code in 17 files (API: lib/reportExport.ts BUSINESS, lib/hotelDocs.ts LHC_SELLER,
  routes/stays.ts BUSINESS_HEADER; web: lib/kot.ts PAN_NUMBER, lib/taxInvoice.ts, lib/cafeReprint.ts, lib/pettyCash.ts,
  CreditNoteDialog, DebitNotes, SupplierPayables, school/Corrections, and the pos, orders, receivables, school, payroll
  and chart-of-accounts pages). Sulimha's PAN is a setting (hotel_settings).
- Between the two: 1280 Receivable - Sulimha Durbar (card money Sulimha collects for LHC), Sulimha's breakfast invoices
  from LHC, café extras on guests, and 2390 Due to Sulimha Durbar (cash vouchers Sulimha paid for LHC; 2380 Due to owner
  for the owner's).

## What must change on the date

1. **Seller on café bills.** From the date every café bill, tax invoice, credit note, receipt, KOT and printed voucher
   names Sulimha Durbar and PAN/VAT 108826304 (with the café's name as a trading name, if IRD allows). The PAN must stop
   being written in code: one setting for "the business on café documents", read by all 17 places, with the date it
   changes. Bills before the date keep LHC's PAN (reprints print what was issued).
2. **VAT on café sales.** Sulimha is VAT registered, so from the date café sales carry 13% VAT (the café's VAT switch,
   or the café reading Sulimha's registration), tax invoices for every sale, abbreviated invoices up to the limit;
   course fees too (taxable unless the accountant says exempt). Input VAT on café purchases is claimable from the date
   (the café's suppliers' bills must then name Sulimha as the buyer).
3. **Invoice series.** A business has one gap-free series per document type. Either the café continues in Sulimha's
   SD-TI- series, or Sulimha registers a second series for the café (for example a "C" prefix); LHC's own series stop on
   the day before. Both need IRD's acceptance of the software (Sulimha's go-live date) or paper invoices until then.
4. **One VAT return.** Sulimha's return then covers the café's sales and purchases too: the Sales Book and the upload
   file add the café's tax invoices, the Purchase Book the café's VAT bills; LHC's own VAT return stops (its last month
   is the month before; LHC's input VAT credit, if any, is settled with the accountant). The due date and filing rules
   stay as they are (accountant's answer 5).
5. **Ledgers.** Decide whether the café keeps its own book (as a branch or department of Sulimha, consolidated for
   tax) or its accounts move into Sulimha's book. Either way: opening balances on the date (stock, receivables,
   payables, cash, banks, equipment, the café's equity), the chart (Sulimha's S-accounts gain the café's sales,
   consumption and stock accounts), the period lock and month close of one business, payroll under one employer.
6. **2380 and 2390 net out.** What LHC owes Sulimha (2390) and Sulimha's receivable for LHC's card money (1280 on LHC's
   side, the matching account on Sulimha's) become amounts inside one business: they are settled or cleared by a
   journal on the date (the accountant decides), and Sulimha's breakfast invoices from the café stop (inside one
   business there is no sale to itself). 2380 Due to owner stays a liability of the one business.
7. **TDS.** Sulimha's TDS on payments to LHC stops; TDS LHC withholds is deposited under Sulimha's PAN from the date.
8. **The IRD pack.** docs/ird and the pack describe one taxpayer with the café as part of it: the business details,
   the invoice series, the VAT return, the IRD officer login's scope (IRD_ROUTES gains the café's registers), the
   schema overview, the screenshots and the claims (pack-claims.json); build_pack.py and check_pack.py rerun.
9. **People and access.** Logins, roles and bundles stay; the café's pages read the new business name; reports' header
   block ("Legendary House Cafe & Barista Coffee School", "Sulimha Durbar, Patan · PAN 194139113") changes from the date.

## Questions for the owner (before anything is built)

1. **The date.** From which day does the café trade under Sulimha's PAN (best on the first day of a BS month, after a
   closed month on both sides)?
2. **The numbering.** Does the café continue in Sulimha's series (SD-TI-...) or get its own series under Sulimha
   (which prefix)? Has IRD been told about the café as part of Sulimha?
3. **The name on the bill.** "Sulimha Durbar" alone, or "Legendary House Cafe (Sulimha Durbar)"? Is LHC's PAN 194139113
   closed or kept (for the school, for example)?
4. **The books.** One book for both, or the café as a separate book (branch) consolidated for the VAT return?
5. **The barista school.** Does it move too, and are its fees taxable?
6. **What is open on the day.** Unpaid credit invoices, supplier bills, advance course fees, staff advances: do they stay
   under LHC's PAN until settled, or move?
7. **2390 / 1280.** How the accountant wants them cleared (one journal on the date, or settled in money first).
8. **The software permission.** Does IRD's permission for the software (Sulimha's go-live) come first, or do café bills
   go on paper under Sulimha until then?

# IRD upload templates (Build 17, DRAFT)

IRD's circular (ref 12, 2078/05/05) asks VAT-registered e-invoice taxpayers to upload the sales book and the purchase book every tax period. The upload must be Excel only, with BS dates as yyyy.mm.dd. Each month goes up whole, with sales and purchases as two separate files, and a month with nothing still needs both files.

## The saved templates (docs/ird/source)

These are public copies and are **not verified**. They stay unverified until the owner compares them with the owner's own download from the Taxpayer Portal. The pack says the same.

Go by the sheet, never by the file name. The original file names were the wrong way round. `irdUpload.test.ts` checks each file's sheet, title, rule and headings against its name, so a swapped pair fails the test.

| File | Sheet | Title | Rule | Columns |
|---|---|---|---|---|
| ird-sales-book-template-DRAFT.xlsx | Nepali SB | बिक्री खाता | 23(1)(ज) | 15, A to O |
| ird-purchase-book-template-DRAFT.xlsx | Nepali PB | खरिद खाता | 23(1)(छ) | 16, A to P |

The two files have the same layout:
- they hold headings only, in rows 1 to 6, and every cell is in General format;
- row 3 is blank;
- row 4 is the taxpayer line (PAN, name, year, tax period);
- rows 5 and 6 are the merged heading groups.

A press report says IRD's model has 14 columns, so this copy may be a different version.

The repository is public, so the files' creator and last-modified-by fields (Excel's document properties) were cleared on 2026-12-21; nothing else in the files was changed, and irdUpload.test.ts checks that both fields stay empty. Clear them again in any newer copy before committing it.

## Sales upload file (built, DRAFT)

The file is downloaded from Hotel > Accounts > Paper invoices, one BS month per file. It has one sheet, "Nepali SB", and copies the template's rows 1, 2, 5 and 6 cell for cell, with the same merged cells and General format. The data starts on row 7.

While the templates are unverified:
- row 3 carries the DRAFT note;
- the file name ends in _DRAFT;
- the file is not upload-ready. `UPLOAD_DRAFT` in lib/reports/irdTemplates.ts turns this off once the copy is confirmed.

Row 4 is filled in as Sulimha's PAN, its name, the fiscal year and the tax period (yyyy.mm). A month with no sales gives rows 1 to 6 and no data.

The file holds:
- the month's paper invoices and credit notes;
- the app's invoices and credit notes dated on or after Sulimha's go-live date (while that date is not set, every app invoice is a test).

Voided lines are left out, and credit notes are negative.

| Column | Template heading | What we put there |
|---|---|---|
| A | मिति | the BS date as text, yyyy.mm.dd |
| B | बीजक नम्बर | the invoice or credit note number (SD-TI-…, SD-CN-…, or the paper number) |
| C | खरिदकर्ताको नाम | the buyer's name |
| D | खरिदकर्ताको स्थायी लेखा नम्बर | the buyer's PAN, as text (empty when not given) |
| E | वस्तु वा सेवाको नाम | an app invoice with one item: that item's description; more than one item: "विविध सामान"; credit notes and paper lines: empty |
| F | वस्तु वा सेवाको परिमाण | the quantity, for a one-item app invoice only |
| G | … मापन गर्ने इकाइ | where F is filled: "night" on a room-night line, "nos" on any other (the owner's rule, 2026-12-21); otherwise empty |
| H | जम्मा बिक्री / निकासी (रु) | the total, VAT included (to confirm: does IRD's total include the tax?) |
| I | स्थानीय कर छुटको बिक्री मूल्य (रु) | the non-taxable amount (invoices before Sulimha's VAT date, the paper non-taxable part) |
| J, K | करयोग्य बिक्री: मूल्य, कर | the taxable value and the VAT |
| L | निकासी गरेको वस्तु वा सेवाको मूल्य (रु) | 0 (Sulimha has no export sales) |
| M, N, O | निकासी: देश, प्रज्ञापनपत्र नम्बर, मिति | **empty: no exports, no customs notices** |

The circular says description and quantity are optional for e-invoice taxpayers.

## Purchase upload file (built, DRAFT)

The file is downloaded from Hotel > Accounts > Purchases, one BS month per file (GET /hotel/books/ird-upload/purchases, Export on Sulimha's accounts). It has one sheet, "Nepali PB", and copies the template's rows 1, 2, 5 and 6 cell for cell, with the same merged cells and General format; rows 3 and 4 and the file name are as in the sales file (Sulimha_PurchaseBook_yyyy.mm_DRAFT.xlsx). A month with no purchases gives rows 1 to 6 only.

The month holds what its VAT return claims: the bills and debit notes whose claim month it is (a bill dated in a filed month is claimed in the next open month, "claimed late"), and a negative line for each void done in the month. Debit notes are negative.

Each bill (Build 17, migration 070) is entered with the supplier, PAN, bill number and date, local or import (an import needs its customs notice number), and lines with a description, an optional quantity and unit (both or neither), a kind and the value and VAT. The kinds follow IRD's purchase book: goods, services, capital asset, exempt (no VAT) and VAT not claimable.

| Column | Template heading | What we put there |
|---|---|---|
| A | मिति | the bill's BS date as text, yyyy.mm.dd (a void: the day it was voided) |
| B | बीजक नं. | the bill or debit note number |
| C | प्रज्ञापनपत्र नं. | the customs notice number of an import; otherwise empty |
| D, E | आपूर्तिकर्ताको नाम, आपूर्तिकर्ताको स्थायी लेखा नम्बर | the supplier's name and PAN (as text; empty when the bill has none) |
| F, G, H | खरिद/पैठारी गरिएका वस्तु वा सेवाको विवरण, … परिमाण, … मापन गर्ने इकाइ | a bill of one line: its description, quantity and unit; more than one line: "विविध सामान" and no quantity or unit |
| I | जम्मा खरिद मूल्य (रु) | the bill's total, VAT included (the owner's decision for the sales file, applied here too) |
| J | कर छुट हुने वस्तु वा सेवाको खरिद / पैठारी मूल्य (रु) | the exempt lines |
| K, L | करयोग्य खरिद (पूंजीगत बाहेक): मूल्य, कर | local goods and services: value and VAT |
| M, N | करयोग्य पैठारी (पूंजीगत बाहेक): मूल्य, कर | imported goods and services: value and VAT |
| O, P | पूंजीगत करयोग्य खरिद / पैठारी: मूल्य, कर | capital assets, local or imported: value and VAT |

### What the purchase file cannot fill

- VAT that cannot be claimed (a line of kind "VAT not claimable", e.g. not for the business): the template has no column for it, so it is in I (the total) only, and J to P do not add up to I for such a bill.
- A PAN bill (a supplier without VAT) has no VAT column of its own: its lines are exempt (J) or not claimable (I only). The accountant to confirm which.
- Quantity and unit are optional on a bill line, so F to H are often empty; a bill of more than one line never fills G and H.
- A capital asset bought from abroad and one bought here go in the same O and P (the template does not split them).
- The template is the unverified public copy, as for the sales file.
## Template vs our Sales Book (Schedule 6), reported, not changed

| | Our Sales Book (Hotel > Accounts > Registers) | IRD's Nepali SB |
|---|---|---|
| Date | BS date in words (e.g. 24 Mangsir 2083) and the AD date | one BS date, yyyy.mm.dd |
| Reference (booking, counter sale) | yes | no |
| Item, quantity, unit | no | yes (E to G) |
| Discount | its own column (already taken off the taxable amount) | no column |
| Export | one "Export sales" column | value, country, notice number, notice date |
| Status (tax invoice, credit note, paper, void) | yes | no |
| Taxpayer line | the header block names Sulimha and its PAN | row 4: PAN, name, year, tax period |
| Certification | the printed book ends with the taxpayer's certification and signature lines | none in the file (the circular asks for it on the print) |

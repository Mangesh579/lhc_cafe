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
| G | … मापन गर्ने इकाइ | **empty: we store no units** |
| H | जम्मा बिक्री / निकासी (रु) | the total, VAT included (to confirm: does IRD's total include the tax?) |
| I | स्थानीय कर छुटको बिक्री मूल्य (रु) | the non-taxable amount (invoices before Sulimha's VAT date, the paper non-taxable part) |
| J, K | करयोग्य बिक्री: मूल्य, कर | the taxable value and the VAT |
| L | निकासी गरेको वस्तु वा सेवाको मूल्य (रु) | 0 (Sulimha has no export sales) |
| M, N, O | निकासी: देश, प्रज्ञापनपत्र नम्बर, मिति | **empty: no exports, no customs notices** |

The circular says description and quantity are optional for e-invoice taxpayers.

## Purchase upload file (not built)

Sulimha has no purchase entry in the app yet (Build 17 part 1), so there is nothing to put in "Nepali PB". An empty file would wrongly say "no purchases", so none is made.

Once purchase entry exists:
- A to H come from the bill: date, invoice number, customs notice (प्रज्ञापनपत्र) number for imports, supplier name, supplier PAN, description, quantity and unit;
- I is the total;
- J is exempt purchases or imports;
- K and L are taxable purchases excluding capital goods (value, tax);
- M and N are taxable imports excluding capital goods (value, tax);
- O and P are capital purchases or imports (value, tax).

The purchase entry would need fields that no bill holds today: the customs notice number, whether the purchase is an import, whether it is a capital purchase, the exempt part, and the unit.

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

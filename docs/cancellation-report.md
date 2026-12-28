# What happens when a bill is cancelled, returned or corrected (2026-12-29, branch ird-guards)

Report only: neither the pack nor the app's cancellation behaviour was changed. Read from the code on main at 0bbce8e. "Reference" means the credit note names the original invoice.

## What the app does today

| | Credit note issued? | Reference to the original | Gap-free number | VAT registers |
|---|---|---|---|---|
| **Sulimha: booking invoice** | Yes, always; it is the only way. Whole or by line, with a reason, by the accountant or the admin | Yes: stored, and printed as "Against: Invoice no." with its date | Yes, SD-CN-, taken in the same transaction | Yes: negative line in the Sales Book, own row in the Master bill, Corrected and cancelled. VAT return and upload file only from the go-live date. Giving the guest's money back is a separate step |
| **Sulimha: counter sale** | Yes, as above, and the money is refunded at once | Yes | Yes, SD-CN- | Yes, as above |
| **Sulimha: paper invoice** | Typed from the paper credit note; the original number is required. A typing mistake is voided with a reason | Yes, typed | The app refuses a repeated number but does not check for gaps | Yes: negative line; a void stays at zero |
| **Café: paid bill, Order Log > Cancel bill** | **No.** It saves a correction ("Order cancelled after payment — full refund — reason"), the refund and an audit line, and marks the bill cancelled | The correction is linked to the bill; there is no document | None. The bill keeps its own number | Sales register: the bill shows at zero on its **original** day. VAT return: nothing if cancelled in the same month, a negative line in a later month. **The two differ when the cancel is in a later month** |
| **Café: part refund on a paid bill (Order Log correction)** | **No.** A correction row and the refund | Linked to the bill | None ("Refund #id") | VAT return: a negative line. **Sales register: not shown** |
| **Café: credit invoice (Receivables), cancel, move or by item** | Yes, CN-, with a reason | Yes | Yes, in the same transaction | Yes, both |
| **School: fee invoice** | Yes, FC- | Yes | Yes | Yes |

Two more facts about a paid café bill cancelled from the Order Log:
- It cannot be reprinted afterwards ("Only a paid bill can be reprinted"), so no copy marked CANCELLED can be made.
- The steps are not one transaction, so a failure part-way could leave a correction on a bill that is still paid.

The café is not VAT registered, so today these are ordinary PAN invoices. The gap matters before the café charges VAT or moves under Sulimha's PAN.

One finding for Sulimha: the VAT return and the sales upload file go by each line's own day. A credit note made after the go-live date on a **test** invoice would be counted (it lowers sales and VAT) although its invoice is not. Credit any test invoices before the go-live date, or have this fixed.

## Sentences in scripts/ird/build_pack.py

Line numbers as on main at 0bbce8e. The same sentences are copied into docs/ird/pack-claims.json and docs/ird/pack-claims-audit.md; the numbers in brackets are the audit's, and the marks apply there too.

| Line | Sentence (short) | Mark | Why |
|---|---|---|---|
| 272 | The submission covers ... credit notes | true | |
| 403 | The IRD login opens ... the Corrected and cancelled report; it cannot issue, change, print or void (20) | true | |
| 426 | No screen edits or deletes an issued hotel invoice, credit note or receipt, or a journal entry (25) | true | |
| 429 | A hotel invoice is corrected only by a credit note with its own number; a payment only by a void with a reason (26) | true | |
| 437 | From 1 Magh 2083 each document posts one journal entry, and a correction is a reversing entry plus a new entry (29) | **unclear** | The correction half is true. "Each document" is not: test and paper invoices, purchases and VAT filings post nothing. A hotel invoice's correction posts the credit note's own entry, not a reversal |
| 442 | Invoice, credit note and receipt numbers are unique and gap-free, taken in the same transaction (31) | true | App documents; paper numbers are not checked for gaps |
| 448 | An invoice credited in full prints "CANCELLED BY CREDIT NOTE" (33) | true | Hotel |
| 450 | Voids and reprints are written to the insert-only audit log (34) | **unclear** | True for hotel payment voids. Not checked for every kind of void in the app |
| 508 | A journal correction is a reversal plus a new entry (50) | true | |
| 510 | On these tables only the void fields may change, once (51) | true | |
| 532 | Credit note numbers are gap-free, with a unique index (57) | true | |
| 535 | A hotel invoice is never edited, cancelled or deleted; corrected by a credit note, never above what is left; a full credit prints CANCELLED BY CREDIT NOTE; a counter sale's note refunds at once (58) | true | |
| 540 | After issue only the admin corrects the guest's name or channel; the invoice keeps its name (59) | true | |
| 552 | The café's bills and credit notes are protected by the application, not by triggers (65) | true | |
| 618 | VAT_Refund_Amount is 0 (89, 105) | true | About Schedule 8, not cancellations |
| 644 | Fixed and cannot be switched: voids and reversals, credit notes ... (95) | **unclear** | Voids and credit notes are fixed. Reversing a journal entry has been a page action that can be granted since Build 11 |
| 657 | Bookings are created, moved, re-dated and cancelled here | true | A booking, not an invoice |
| 659 | A name or channel is corrected with a reason; the issued invoice keeps its name (98) | true | |
| 677 | Only the admin voids a payment, with a reason; SD-CN- corrects in whole or by line; a counter sale's note refunds at once (102) | true | |
| 684 | Credit notes SD-CN- ... each series without gaps | true | |
| 687 | Registers has ... Corrected and cancelled (103) | true | |
| 691 | The Master bill has one row per credit note, directly after its invoice (104) | true | |
| 697 | Corrected and cancelled lists **every** correction: credit notes, payment voids, names, channels (106) | **unclear** | True for the four kinds named. It leaves out cancelled bookings, reversed charges, and voided paper invoices, purchases and settlements |
| 710 | A wrong purchase bill is voided, never edited; a void is a negative line in its month; a return is a debit note (109) | true | |
| 734 | The Audit trail lists every credit note, payment void ... (114) | true | |
| 749 | A posted entry cannot be changed; a mistake is reversed and posted again | true | |
| 750 | Receivables: credit invoices, credit notes and credit terms | true | |
| 774 | Removing an item after it was sent needs a reason (admin, supervisor or head barista); cancelling a kitchen ticket is the admin's | true | By default; both can now be granted to other roles |
| 775 | **Cancelling a paid bill needs a reason and makes a credit note** | **FALSE** | The reason is true. No credit note is made (Order Log cancel); only a credit invoice cancelled from Receivables gets one |
| 777 | Order Log: open a bill to see its corrections | true | |
| 790 | Help has a credit notes topic (115) | true | |
| 798 | Data export has credit notes with lines, and Corrected and cancelled (118) | true | |
| 805, 815 | The officer sees Corrected and cancelled; cannot void anything (121, 123) | true | |
| 847-849, 856, 860, 864, 866 | Sample list: reprint listing the credit note, CANCELLED BY CREDIT NOTE, credit notes, Corrected and cancelled, a debit note and a void | true | The samples were not opened again |

## Sentences in docs/ird/

| Where | Sentence (short) | Mark | Why |
|---|---|---|---|
| README.md 31-32, 39-40, 47, 51, 54 | Sample list (credit notes, a fully credited invoice, cancelled records, a debit note and a void) | true | The samples were not opened again |
| accountant-answers.md 15 | Each paper credit note is typed with its number, and is in the Sales Book and the upload file | true | "Numbered" is not checked for gaps |
| accountant-answers.md 62-63 | Correcting purchase bills, adding missing items, debit notes | true | LHC's purchases |
| claims-audit.md 15 (2.1) | Hotel invoices and credit notes cannot be changed; café cancels change a status, and nothing in the database stops an update | true | |
| claims-audit.md 16 (2.2) | A mistake is corrected by a reversing entry and a new entry; hotel corrections are credit notes and voids | true | |
| claims-audit.md 18 (3.1) | Every invoice, credit note and debit note has a gap-free number | true | But a café paid-bill cancel has no credit note to number |
| claims-audit.md 20 (3.3) | "A cancelled bill prints CANCELLED" (marked TRUE there; "Café bills: as before") | **FALSE** for the café, true for the hotel | A bill cancelled from the Order Log cannot be reprinted. Only one cancelled by a CN- note prints CANCELLED |
| claims-audit.md 21 (3.4) | Every print and every sensitive action is logged; hotel voids are in the audit log | true | As reworded there |
| claims-audit.md 22 (4.1) | No route deletes an invoice, credit note or receipt | true | |
| claims-audit.md 32-33 (B1, B2) | A journal correction is a reversal plus a new entry; only the void flag may change | true | |
| claims-audit.md 45, 48, 51 (K3, K6, K9) | Voids are audited; the trail lists credit notes and voids; a hotel correction is a credit note | true | |
| claims-audit.md 58-62 (F1, F2, F3, F5) | The CANCELLED BY CREDIT NOTE print, the trail and the void log are built; the café's triggers are held | true | |
| procedure-compliance.md 80 (6 kha) | Hotel documents are insert-only or void-only; café: no trigger | true | "Not on the server yet" is out of date |
| procedure-compliance.md 86 (6 ja) | Hotel: never cancelled, corrected by a credit note, Master bill turned inactive, a report. Café: cancel with a reason; no master bill | true | It does not say that the café makes no credit note |
| procedure-compliance.md 88-89 (6 nya, 6 ta) | Audit trail; folio lines reversed, invoices by credit notes, payments by a void, with a separate report | true | |
| procedure-compliance.md 90, 129, 131 | Exports and samples have credit notes and corrections; the Master bill's attributes | true | |
| procedure-compliance.md 225, 241, 271 | Ended only by a credit note; a journal corrected by a reversing entry; void-only tables | true | |
| procedure-compliance.md 278-279 | Unpaid items and KOTs, waste rows and redemptions of a cancelled order are deleted | true | |
| procedure-compliance.md 367, 410, 423-428 | The credit note's contents; an invoice credited in full becomes inactive | true | |
| procedure-compliance.md 536 | How a credit note and a full cancel are sent to CBMS | **unclear** | An open question for IRD, not a claim |
| procedure-compliance.md 588, 628, 633 | The corrections report; the correction method is credit notes and voids; the cancelled-bill sample | true for the hotel, **unclear** for the café | A café paid-bill cancel uses neither a credit note nor a void |
| schema-overview.md 24, 31-32, 52, 55, 65-66, 77, 118, 154-155 | What the credit note, refund, correction and void tables hold | true | |
| upload-templates.md 38-41 | The file has the credit notes dated on or after go-live, as negatives; voids left out | true | As built, this includes a credit note on a test invoice (see the finding above) |
| upload-templates.md 46, 49, 64, 70 | Credit note number, empty item; a negative line for each purchase void, and debit notes | true | |
| lhc-under-sulimha.md 18, 26 | The seller on the café's credit notes changes with the move | true | A plan |
| demo-setup.md 100, 107, 118, 196 | The seed makes two credit notes; the Master bill counts invoices plus credit notes | true | |

Outside the files asked about, CLAUDE.md ("Cancelling a paid bill creates a credit note") says the same false thing as line 775.

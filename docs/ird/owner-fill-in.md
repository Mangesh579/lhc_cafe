# SulimhaDesk IRD pack: what the owner fills in

Every [square bracket] in SulimhaDesk_IRD_Submission_Pack.docx is listed here. Fill in each one, or strike the line, before printing. Nothing here could be proved from the code; each needs the owner's knowledge or a look at the server.

## Part 0 and Part 1 (the letters)

| Where | Fill in |
|---|---|
| Part 0, Part 1 | Date, in BS and AD |
| Part 0, Part 1 | Signer's full name and designation (proprietor, partner or director of Sulimha Durbar) |
| Part 1, clause 1 | Confirm the related-business wording: LHC (PAN 194139113, not VAT registered) uses the same software for its café and school, under the same owner [owner to confirm the ownership sentence exactly] |
| Part 0 scope, Part 3, Part 4 | The date the café and the school move under Sulimha's PAN and VAT ("to be moved on [date]"). Before that date, send IRD a notice of change with the café samples in `docs/ird/samples/cafe-after-transfer/` |
| Part 1, clause 4 | Retention: 6 years (VAT), 5 years (income tax). Confirm, and confirm the month-end archive is kept 6 years |
| Part 0, Part 1 | Office stamp and signature on every page (the footer has the lines) |
| Part 0, enclosures | Attach a copy of the PAN/VAT registration certificate (dated 9 December 2026) |

## 2.1 Architecture

| Where | Fill in |
|---|---|
| Server location | The room and address of the server PC |

## 2.4 Backups

| Item | Fill in |
|---|---|
| Crontab | Confirm root's crontab on the server has exactly the two lines in `scripts/server/backups.sh` (08:15 and 16:15 UTC): `sudo crontab -l` |
| Server restore timing | Run the rehearsal (`scripts/server/rehearsal.sh`, step 10) and copy the dump and restore seconds |
| Weekly restore check | The name of the person who restores a backup on a spare copy every week |
| Uploaded files | Receipt pictures and event screenshots (`UPLOAD_DIR`) are **not** in the backup. Decide: add them to the backup (fix F6 in claims-audit.md), or leave the pack saying they are not backed up |
| Drive encryption | Part 2.1's cloud table says "[encrypted: yes or no]": yes only if `CRYPT_REMOTE` is set in `/home/lhc_cafe/backups.env` |
| Month-end archive | Which dump is kept as the month-end archive, where, and for 6 years [owner to confirm] |

## 2.5 Server and devices (run these on the server and copy the answers)

| Item | How to find it |
|---|---|
| Node.js version | `node -v` |
| PostgreSQL version | `sudo -u postgres psql -XAtc 'select version()'` |
| Machine | Make, model, RAM, disk: Windows Settings > System > About, or `systeminfo` in Windows |
| Power | UPS make and model, and how long it lasts |
| Internet | Provider and any backup line |
| Devices | Number of PCs, tablets and phones at the hotel desk (and at the café) |
| Printers | Make, model and connection of each bill printer |
| Administrator | Name and phone of the person who looks after the server |
| Database role | Which PostgreSQL role the API logs in as, and whether it owns the tables: `sudo -u postgres psql cafenexus -XAtc "select tableowner, count(*) from pg_tables where schemaname='public' group by 1"` and the user in `DATABASE_URL` (do not copy the password). A role that owns the tables can switch off the triggers (claims-audit 2.3, fix F4) |

## 2.7 What the software does not do

| Item | Fill in |
|---|---|
| CBMS | Check Sulimha's turnover against the CBMS threshold: "Sulimha's turnover is below the CBMS threshold [verify]". Change the line if IRD requires a connection |

## Part 3 and Part 4

| Item | Fill in |
|---|---|
| Part 3, "If unreachable" | Administrator's name and phone |
| Part 4 | Print each sample file and attach it behind the list |

## Decisions the claims audit is waiting for (claims-audit.md, end)

F1 CANCELLED on a fully credited hotel invoice · F2 a Sulimha audit trail with hotel documents and exports · F3 café triggers before the transfer · F4 TRUNCATE and the table owner · F5 payment voids and month reopens in the audit log · F6 uploaded files in the backup · F7 Sulimha VAT books · F8 the register date column.

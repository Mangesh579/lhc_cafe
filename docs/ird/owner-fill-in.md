# SulimhaDesk IRD pack: what the owner fills in

Every [square bracket] in SulimhaDesk_IRD_Submission_Pack.docx is listed here. Fill in each one, or strike the line, before printing. Nothing here could be proved from the code; each needs the owner's knowledge or a look at the server.

## Part 0 and Part 1 (the letters)

Part 0 is three letters since build 1 (2026-12-15): 0a the Schedule 1 listing letter (the producer to the Director General), 0b the Schedule 3 permission letter (Sulimha Durbar to its own tax office) and 0c the Schedule 2 consent (the producer to Sulimha's tax office, a template).

| Where | Fill in |
|---|---|
| Cover, 0a, 0c, Part 1 clause 1 | **New:** `[producer's full name]`: the owner personally, who owns SulimhaDesk and its source code |
| Cover, 0a, 0c | **New:** `[producer's PAN]` and `[producer's address]` (the producer's own PAN, not Sulimha's) |
| 0a, enclosures | **New:** copies of the producer's PAN certificate and tax clearance certificate |
| 0b, 0c | **New:** `[name and address of Sulimha Durbar's tax office]` (the office Sulimha's VAT registration is with) |
| 0b | **New:** `[and listed by the Inland Revenue Department on [listing date and reference]]`: fill in after the listing (0a) is granted, or strike until then |
| Cover, 0a, 0b, Part 1, Part 3.1 | **New:** `[release tag and commit: filled when the release is tagged]`. No IRD release is tagged yet; fill it in from the About screen once the owner tags it after all builds |
| Part 1, clause 5 | **New:** `[date set up]`: the date the read-only IRD user and the read-only bundle are created (not set up yet) |
| 0a, 0b, 0c, Part 1 | Date, in BS and AD |
| Part 0, Part 1 | Signer's full name and designation (proprietor, partner or director of Sulimha Durbar) |
| Part 1, clause 1 | Confirm the related-business wording: LHC (PAN 194139113, not VAT registered) uses the same software for its café and school, under the same owner [owner to confirm the ownership sentence exactly] |
| Part 0 scope, Part 3, Part 4 | The date the café and the school move under Sulimha's PAN and VAT ("to be moved on [date]"). Before that date, send IRD a notice of change with the café samples in `docs/ird/samples/cafe-after-transfer/` |
| Part 1, clause 4 | Retention: 6 years (VAT), 5 years (income tax). Confirm, and confirm the month-end archive is kept 6 years |
| Part 0, Part 1 | Office stamp and signature on every page (the footer has the lines) |
| Part 0, enclosures | Attach a copy of the PAN/VAT registration certificate (dated 9 December 2026) |

## 2.1 Architecture

| Where | Fill in |
|---|---|
| Server location | **Renamed:** `[server address]` (was `[location]`): the room and address of the server PC. Part 2.1 also says IRD is told before the server moves |
| Drive outside Nepal | Part 2.1 now says the backup copies on Google Drive are stored outside Nepal: confirm, and fill in `[encrypted: yes or no]` |

## 2.4 Backups

| Item | Fill in |
|---|---|
| Crontab | Confirm root's crontab on the server has exactly the two lines in `scripts/server/backups.sh` (08:15 and 16:15 UTC): `sudo crontab -l` |
| Server restore timing | Run the rehearsal (`scripts/server/rehearsal.sh`, step 10) and copy the dump and restore seconds |
| Weekly restore check | The name of the person who restores a backup on a spare copy every week |
| Uploaded files (F6, built) | `backups.sh` now copies receipt pictures and event screenshots to `gdrive:CafeNexusBackups/uploads` (rclone copy, never sync). Install it once: (1) find the folder: `grep UPLOAD_DIR /mnt/e/lhc_cafe/artifacts/api-server/.env`; if it is not set, it is `uploads/receipts` under the API's folder (`pm2 info cafe-nexus-api \| grep "exec cwd"`, normally `/mnt/e/lhc_cafe/artifacts/api-server/uploads/receipts`); (2) add the line `UPLOAD_DIR=<that folder>` to `/home/lhc_cafe/backups.env`; (3) after the deploy, `cp /home/lhc_cafe/backups.sh /home/lhc_cafe/backups.sh.old && cp /mnt/e/lhc_cafe/scripts/server/backups.sh /home/lhc_cafe/backups.sh` (as in GO-LIVE.md part 6); (4) run it once by hand, `sudo bash /home/lhc_cafe/backups.sh`: it must print "uploads copied to …/uploads (n files)" and end with "OK cafenexus_…"; (5) check Drive: `rclone ls gdrive:CafeNexusBackups/uploads \| head`. Fill in: the date it was installed and the file count it printed |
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
| CBMS | Nothing to fill in. The "[verify]" threshold line is gone (build 1): the pack now says CBMS is not connected yet and will be, through IRD's web API, once IRD gives the API document and test credentials |

## Part 3 and Part 4

| Item | Fill in |
|---|---|
| Part 3.5, "If the software is unreachable" | Administrator's name and phone. The paper-bill sentence is gone: other ways of billing only with the tax office's prior approval (8 ख) |
| Part 4 | Print each sample file and attach it behind the list |

## Decisions the claims audit is still waiting for (claims-audit.md, end)

Built on 15 Dec 2026 (branch `ird-fixes`): F1, F2, F5, F6 (installed by the owner, 2.4 above) and F8. Still to decide: F3 café triggers before the transfer · F4 TRUNCATE and the table owner · F7 Sulimha VAT books.

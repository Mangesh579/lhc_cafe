"""Builds SulimhaDesk_IRD_Submission_Pack.docx (IRD pack for Sulimha Durbar) from the old pack's .docx as its template.

The old file gives the look: styles, page size and margins, and the footer with the signature and stamp lines. Its body is
replaced; the footer's software name is changed. Every statement here was checked in docs/ird/claims-audit.md.
Usage: python scripts/ird/build_pack.py <old pack.docx> <new pack.docx> <commit> <release BS date>
"""
import json, sys
from pathlib import Path
import docx
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_BREAK
from docx.shared import Inches, Pt

OLD, NEW, COMMIT, RELEASE = sys.argv[1:5]
ROOT = Path(__file__).resolve().parents[2]
IRD = ROOT / "docs" / "ird"
# IRD build 1 (owner, 2026-12-15): no release is tagged for IRD yet, so the release is a bracket the owner fills in when it is
# tagged; COMMIT and RELEASE stay as arguments for that day.
ABOUT = "SulimhaDesk 1.0 · [release tag and commit: filled when the release is tagged] · database migration 053"
RELREF = ("Release reference: [release tag and commit: filled when the release is tagged]. The About screen of a later build shows "
          "the newest commit; changes after the release are listed in docs/CHANGELOG.md, and any change to billing, numbering, the "
          "audit trail or backups will be notified to IRD.")
PRODUCER = "[producer's full name]"
OFFICE = "[name and address of Sulimha Durbar's tax office]"
TEST = ("Until IRD's permission, every document made in SulimhaDesk (including the SD- and SD-TI- numbers issued since "
        "December 2026) is a test document, not an official tax invoice, and Sulimha Durbar issues its bills on its paper bill "
        "books. Electronic tax invoices start only from the date of IRD's permission.")
CBMS = ("CBMS is not connected yet. The software will send each bill to IRD's Central Billing Monitoring System (CBMS) through "
        "IRD's web API once IRD provides the API document and test credentials; the connection is tested on IRD's test server "
        "before it is used.")
CAPTIONS = json.loads((IRD / "screenshots" / "_captions.json").read_text(encoding="utf-8"))["captions"]

d = docx.Document(OLD)
body = d.element.body
for el in list(body):
    if not el.tag.endswith("}sectPr"): body.remove(el)
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
for t in d.sections[0].footer._element.iter(qn("w:t")): t.text = t.text.replace("Cafe Nexus", "SulimhaDesk")  # text nodes only: run.text= drops the field codes
# the old footer's PAGE and NUMPAGES fields have no result part, so a PDF export printed "page  of "; give each a separate + result
for end in list(d.sections[0].footer._element.iter(qn("w:fldChar"))):
    if end.get(qn("w:fldCharType")) == "end":
        run = end.getparent()
        sep = OxmlElement("w:fldChar"); sep.set(qn("w:fldCharType"), "separate"); run.insert(list(run).index(end), sep)
        t = OxmlElement("w:t"); t.text = "1"; run.insert(list(run).index(end), t)

def P(text="", bold=False, italic=False, style=None, center=False):
    p = d.add_paragraph(style=style)
    if text: r = p.add_run(text); r.bold = bold; r.italic = italic
    if center: p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    return p

def rich(*parts):  # P with a bold lead: rich(("Bookings. ", True), ("text", False))
    p = d.add_paragraph()
    for t, b in parts: p.add_run(t).bold = b
    return p

def H1(text):
    d.add_paragraph().add_run().add_break(WD_BREAK.PAGE)
    d.add_heading(text, 1)

def H2(text): d.add_heading(text, 2)

def bullets(items):
    for t in items: P(t, style="List Bullet")

def numbered(items):
    for i, t in enumerate(items, 1): P(f"{i}.  {t}")

def table(header, rows, widths=None):
    t = d.add_table(rows=1, cols=len(header)); t.style = "Table Grid"
    for cell, h in zip(t.rows[0].cells, header):
        r = cell.paragraphs[0].add_run(h); r.bold = True; r.font.size = Pt(9.5)
    for row in rows:
        cells = t.add_row().cells
        for cell, v in zip(cells, row):
            cell.paragraphs[0].add_run(str(v)).font.size = Pt(9.5)
    if widths:
        for row in t.rows:
            for cell, w in zip(row.cells, widths): cell.width = Inches(w)
    d.add_paragraph()
    return t

def shot(name, title):
    pic = d.add_paragraph(); pic.paragraph_format.keep_with_next = True
    pic.add_run().add_picture(str(IRD / "screenshots" / f"{name}.png"), width=Inches(5.2))
    P(f"{name.split('-')[0]}: {title} (screen as the {CAPTIONS[name]})" if CAPTIONS[name] != "signed out" else f"{name.split('-')[0]}: {title} (before signing in)", italic=True, center=True)

SULIMHA_HEAD = "[Letterhead: Sulimha Durbar, Sulimha-16, Pimbahal, Patan, Nepal. PAN/VAT 108826304]"
DG = "To,\nThe Director General\nInland Revenue Department\nLazimpat, Kathmandu"
def letter_head(subject, head=SULIMHA_HEAD, to=DG):
    P(head)
    P("Date: [date, BS and AD]")
    P(to)
    P(f"Subject: {subject}")
    P("Dear Sir/Madam,")

def sign_block():
    P("Yours faithfully,\n\n______________________  [Signature]\nName: [full name]     Designation: [designation]\nPAN/VAT: 108826304     Date: [date]     [Office stamp]")

def producer_sign():
    P(f"Yours faithfully,\n\n______________________  [Signature]\nName: {PRODUCER} (producer of SulimhaDesk)\nPAN: [producer's PAN]     Date: [date]")

SCOPE = ("This submission covers Sulimha Durbar's hotel billing and books: room and extras tax invoices, counter sales, credit notes, "
         "payment receipts, guest statements and the hotel registers. The café and the barista school in the same building are "
         "currently billed under Legendary House Cafe & Barista Coffee School (LHC, PAN 194139113, not VAT registered) with the same "
         "software; they are to be moved under Sulimha's PAN and VAT on [date]. Before that date IRD will receive a notice of change "
         "with the café samples.")
NO_ABBR = "No abbreviated tax invoice is requested for the hotel: every hotel invoice is a full tax invoice with the buyer's name."

# ── cover ──
P(); d.add_heading("SulimhaDesk", 0)
P("Software submission pack for the Inland Revenue Department", bold=True)
P(f"Producer (Schedule 1): {PRODUCER}, PAN [producer's PAN], who owns SulimhaDesk and its source code")
P("User and applicant for permission (Schedule 3): Sulimha Durbar, Sulimha-16, Pimbahal, Patan. PAN/VAT 108826304 (VAT registration certificate dated 9 December 2026)")
P(TEST, italic=True)
P("Related business (not the applicant): Legendary House Cafe & Barista Coffee School (LHC), Sulimha Durbar, Patan. PAN 194139113, not VAT registered")
P("Prepared 29 Mangsir 2083 (15 December 2026). Items in [square brackets] are to be filled in before printing.", italic=True)
P()
table(["Part", "Contents", "Owner action"], [
    ["0a", "Schedule 1: listing letter, from the producer to the Director General", "The producer signs"],
    ["0b", "Schedule 3: permission letter, from Sulimha Durbar to its own tax office", "Print on Sulimha's letterhead, sign and stamp"],
    ["0c", "Schedule 2: the producer's consent letter to Sulimha's tax office (template)", "The producer signs"],
    ["1", "Self-declaration and guarantee letter", "Print on Sulimha's letterhead, sign and stamp"],
    ["2", "Technical and system documentation", "Fill in the bracketed server and device details"],
    ["3", "User manual (English)", "Sign and stamp every page"],
    ["4", "Sample bills and reports (hotel)", "Print the sample files and attach"],
    ["A", "Appendix A: database table list", "None"]], [0.6, 3.6, 2.6])

# ── Part 0 ── (IRD build 1: two filings, procedure 4 क and 4 ख; plus the producer's consent, Schedule 2)
H1("Part 0a: Listing letter (Schedule 1)")
letter_head('Application for listing of the billing software "SulimhaDesk 1.0" (Schedule 1)', head=f"[{PRODUCER}, [producer's address]. PAN [producer's PAN]]")
P(f"I, {PRODUCER} (PAN [producer's PAN]), am the producer of the billing and accounting software \"SulimhaDesk\" and own it and its "
  "source code. I apply for the listing of SulimhaDesk 1.0 under the Electronic Billing Procedure, with the details of Schedule 1 "
  "in the attached technical documentation (Part 2), user manual (Part 3) and samples (Part 4).")
P(f"Software release: {ABOUT}. {RELREF}")
P("The software is made for its first user, Sulimha Durbar (PAN/VAT 108826304), which applies separately to its own tax office "
  "for permission to issue bills from it (Schedule 3, Part 0b). It is not offered for sale.")
P(CBMS)
P("Enclosures:")
numbered(["Technical and system documentation (Part 2)", "User manual (Part 3)", "Sample bills and reports of the hotel (Part 4)",
          "Copy of the producer's PAN certificate [attach]", "Copy of the producer's tax clearance certificate [attach]"])
producer_sign()

H1("Part 0b: Permission letter (Schedule 3)")
letter_head('Application for permission to issue bills from the listed software "SulimhaDesk" (Schedule 3)', to=f"To,\nThe Chief Tax Administrator\n{OFFICE}")
P('Sulimha Durbar (PAN/VAT 108826304) applies for permission to issue its bills from the billing software "SulimhaDesk", produced by '
  f"{PRODUCER} [and listed by the Inland Revenue Department on [listing date and reference]].")
P(f"Software release: {ABOUT}. {RELREF}")
P(TEST)
P(SCOPE)
P(NO_ABBR)
P(CBMS)
P("Enclosures:")
numbered(["Self-declaration and guarantee (Part 1)", "Technical and system documentation (Part 2)", "User manual (Part 3)",
          "Sample bills and reports of the hotel (Part 4), with the sample invoices in Excel on a pen drive",
          "The producer's consent (Part 0c)", "Copy of the PAN/VAT registration certificate dated 9 December 2026 [attach]"])
sign_block()

H1("Part 0c: Producer's consent (Schedule 2), template")
letter_head('Consent for Sulimha Durbar to use the billing software "SulimhaDesk" (Schedule 2)', head=f"[{PRODUCER}, [producer's address]. PAN [producer's PAN]]",
            to=f"To,\nThe Chief Tax Administrator\n{OFFICE}")
P(f'I, {PRODUCER}, the producer of the billing software "SulimhaDesk 1.0", consent to Sulimha Durbar (PAN/VAT 108826304) using it to '
  "issue its bills. I will not change how it numbers, stores or prints bills without notifying the Inland Revenue Department first, "
  "and I will give IRD access to it for inspection.")
producer_sign()

# ── Part 1 ──
H1("Part 1: Self-declaration and guarantee letter")
letter_head('Self-declaration and guarantee for the billing and accounting software "SulimhaDesk"')
P(f'I, [full name], [designation] of Sulimha Durbar (PAN/VAT 108826304), declare and guarantee the following about the billing and '
  f'accounting software "SulimhaDesk" (release as shown on its login page and in Settings > About: {ABOUT}). {RELREF} I declare:')
numbered([
    f"SulimhaDesk and its source code are owned by {PRODUCER}, who developed it and is its producer (Schedule 1); the producer is that "
    "person, not Sulimha Durbar. Sulimha Durbar is its user, with the related business Legendary House Cafe & Barista Coffee School "
    "(PAN 194139113) [which has the same owner] [owner to confirm]. It is not licensed, sold, rented or offered to any other person or "
    "business.",
    "No screen or function of the software edits or deletes an issued hotel invoice, credit note or receipt, or a journal entry. A hotel "
    "invoice is corrected only by a credit note with its own number; a payment only by a void with a reason, which keeps the original "
    "record. Both stay visible with the user, date and reason. The database itself refuses UPDATE and DELETE on these records, on the "
    "journal, the audit log and the print logs (database triggers, listed in Part 2.3). Sulimha's books in the software start on 1 Magh "
    "2083 (15 January 2027): from then each document posts one journal entry, and a correction is a reversing entry plus a new entry. "
    "Master data is changed only with a record of it: a guest's name or booking channel after an invoice is issued, opening balances "
    "and the opening cash of a drawer day are changed by the admin only, with a required reason, and written to the audit log; an "
    "issued invoice keeps the name it was issued in.",
    "Every hotel tax invoice, credit note and receipt carries a unique, gap-free number from its own series (SD-TI-, SD-CN-, SD-RC-; "
    "invoices before 11 December 2026 are SD-), taken inside the same database transaction as the document, so a refused or failed bill "
    "uses no number. A reprint is made by the admin only, with a reason, and is marked \"COPY OF ORIGINAL - n\" with a running copy "
    "number. A hotel invoice is never cancelled or changed: it is corrected by a credit note, and a reprint of the invoice lists the "
    "credit notes against it; an invoice credited in full prints \"CANCELLED BY CREDIT NOTE\" with the note numbers. Every print and "
    "reprint is written to an insert-only print log; logins, voids, reprints, renames, channel changes, month reopens, setting and "
    "access changes are written to the insert-only audit log.",
    "All database records are kept for at least 6 years (VAT; 5 years for income tax) [owner to confirm], are backed up twice a day, "
    "and will be produced to the IRD on request in readable (PDF) and Excel form.",
    "IRD access (procedure 7 क). Offered: a read-only IRD user login, which sees the registers, the audit trail and the documents but "
    "cannot issue, change or void anything, and a read-only bundle of the data (the sales book, audit trail and sample invoices in "
    "Excel and PDF). Not yet set up: they will be created and their details given to the tax office [date set up].",
    TEST,
    "The statements in the attached technical documentation, user manual and samples are true of the software at the commit named above.",
])
P("If any of this is found to be untrue, I accept the consequences under the prevailing law.")
sign_block()

# ── Part 2 ──
H1("Part 2: Technical and system documentation")
H2("2.1 System architecture")
P("This is a cloud-based system under section 7 of the procedure: staff open the software in a browser, and bills are issued and "
  "kept on one central server. The screens are static files served by Vercel (outside Nepal; they hold no business data). Every "
  "rule and every record is on the owner's own server at [server address], in one PostgreSQL database. Requests reach it through "
  "a Cloudflare tunnel, and Cloudflare ends the https connection, so requests and answers pass through its network decrypted. "
  "Backup copies are kept on the owner's Google Drive, stored outside Nepal [encrypted: yes or no]. IRD will be told before the "
  "server moves.")
d.add_paragraph().add_run().add_picture(str(IRD / "architecture.png"), width=Inches(6.5))
P("Figure 1: System architecture", italic=True, center=True)
table(["Layer", "What it is", "Where it runs"], [
    ["Screens", "SulimhaDesk web app in React (TypeScript), opened in a browser; static files only, no data", "Vercel"],
    ["Server (API)", "Express 5 (Node.js, TypeScript): all rules, numbering, posting and printing", "Owner's server [location], under pm2"],
    ["Public link", "api.sulimhadurbar.com, a Cloudflare tunnel, https only", "Cloudflare"],
    ["Database", "PostgreSQL through Drizzle; schema changes are numbered migrations (001 to 053)", "Same server"],
    ["Email", "Daily summary and alerts", "Resend"],
    ["Outside reads", "NRB exchange rates daily; booking platforms' room calendars (iCal) every 15 minutes", "Server, outgoing https only"]],
    [1.2, 3.6, 2.0])
P("Every request carries a signed login token. The server checks the user's role against a list of pages and actions on every call, "
  "so hiding a button is never the only protection.")
P("Cloud services and what data each sees", bold=True).paragraph_format.keep_with_next = True
table(["Service", "Used for", "What it sees", "What it keeps"], [
    ["Vercel", "Serving the screens", "Requests for the app's files from staff browsers; no business data", "The app's code only"],
    ["Cloudflare", "The https tunnel to the server", "All API traffic: Cloudflare ends the https connection, so every request and answer passes through its network decrypted", "No records"],
    ["Resend", "Sending emails", "The daily summary (sales totals) and alerts sent to the owner", "The sent emails"],
    ["Google Drive (owner's account)", "Off-site backup copy", "The database dumps [encrypted: yes or no]", "Every dump"],
    ["Nepal Rastra Bank", "USD exchange rate", "Nothing is sent; the rate is read", "Nothing"],
    ["Booking platforms", "Room calendars (iCal)", "Each room's link shows its booked nights as \"Not available\", no guest data", "The calendar they read"]],
    [1.4, 1.5, 2.4, 1.5])
P("No data-centre (hosting or co-location) agreement is needed: the API and the database run on the owner's own server at [server address]. "
  "No cloud service above keeps accounting records apart from the backup copies on the owner's Google Drive, which are outside Nepal.")

H2("2.2 Database overview")
P("146 tables, generated from a test copy of the production schema with all migrations 001 to 053. Schema changes are numbered SQL "
  "migrations that the owner runs on the server after a backup; they never run by themselves. The complete list with every column, "
  "key and purpose is the attached file schema-overview; Appendix A gives each table, its purpose and its database protection.")

H2("2.3 How financial data is protected")
bullets([
    "The journal is append-only, enforced by a database trigger; a second trigger refuses an unbalanced entry. A correction is a reversal plus a new entry.",
    "These 15 tables refuse UPDATE and DELETE in the database itself: journal_entries, journal_lines, audit_log, bill_print_logs, "
    "hotel_invoices, hotel_invoice_lines, hotel_credit_notes, hotel_credit_note_lines, hotel_folio_lines, hotel_print_log, "
    "hotel_platform_settlement_lines, hotel_reservation_events, hotel_room_status_log, stay_events, card_refunds. On 4 tables only the "
    "void fields may change, once, from active to void: hotel_payments, hotel_cash_counts, hotel_device_settlements, "
    "hotel_platform_settlements. On 2 a status may only move forward: hotel_commissions (open to paid or void) and "
    "account_change_requests (decided once). These are 25 triggers on 21 tables. They do not cover TRUNCATE, nor a database owner "
    "switching triggers off; the database role the API uses is [owner to confirm].",
    "Invoice, credit note and receipt numbers come from gap-free series, taken in the same transaction as the document, and each number "
    "has a unique index. Reprints are admin only, with a reason, and numbered \"COPY OF ORIGINAL - n\".",
    "A hotel invoice is never edited, cancelled or deleted; a mistake is corrected by a credit note (whole or by line), and a reprint of an "
    "invoice credited in full prints \"CANCELLED BY CREDIT NOTE\" with the note numbers. After an invoice "
    "is issued, only the admin corrects a guest's name or the booking channel, with a reason; the change is written to the audit log and "
    "the booking history, and the invoice keeps the name it was issued in.",
    "A closed month cannot take new postings until the admin reopens it, with a reason; every reopening is written to the audit log.",
    "Salary data is seen only by the admin and the accountant.",
    "The admin sets which pages each role may open or change (Users > Page access); every change is written to the audit log.",
    "Not in this submission: the café's own tables (bills, café credit notes and receipts) are protected by the application, not yet by "
    "database triggers; the triggers are to be added before the café moves under Sulimha's PAN.",
])

H2("2.4 Backup and recovery")
table(["Item", "Setting"], [
    ["Database backup", "Twice a day, at 14:00 and 22:00 Nepal time (08:15 and 16:15 UTC), a compressed pg_dump of the whole database, checked readable by pg_restore before it counts"],
    ["Kept on the server", "The newest 28 dumps (14 days)"],
    ["Copy kept elsewhere", "Google Drive, copied after every run (copy, never sync: every dump stays), checked by size"],
    ["If a backup fails", "An email to the owner at once; the Owner page shows the backup as old after 26 hours"],
    ["Month-end archive", "The last dump of each Nepali month, kept 6 years [owner to confirm]"],
    ["Uploaded files", "Receipt pictures and event screenshots are copied to Google Drive with each backup (copy, never sync) and checked; installed on [date] [owner to fill in]"],
    ["Backup checked by", "[name], weekly restore test on a spare copy"],
    ["Recovery target", "Back in service within 30 minutes; at most the time since the last backup is lost (up to 16 hours)"],
    ["Restore test on record", "Test copy (3 Dec 2026): dump 0.3 s, restore 1.7 s, all triggers restored. Server timing: [from rehearsal step 10]"]],
    [1.8, 5.0])
numbered(["Stop the server (pm2 stop).", "Restore the latest good backup into a fresh PostgreSQL database.",
          "Start the server against it and check the health page.",
          "Compare the day's totals with the printed day-end reports. Bills are issued any other way (for example on paper) only "
          "with the tax office's prior approval (procedure section 8 ख), and are then entered as the office approved.",
          "Record the incident with the time lost."])

H2("2.5 Server and devices")
table(["Item", "Detail"], [
    ["Server machine", "[make, model, RAM, disk], Windows with WSL (Linux)"],
    ["Versions", "Node.js [server: node -v]; PostgreSQL [server: sudo -u postgres psql -XAtc 'select version()']; Express 5, React, Vite, Drizzle ORM, pdfmake 0.2.20, exceljs 4.4.0"],
    ["Location", "[room, address]"],
    ["Power and internet", "[UPS model, internet provider, backup line]"],
    ["Staff devices", "[number] PCs or tablets at the hotel desk, [number] at the café, [number] phones; any current browser"],
    ["Printers", "[make and model, connection]"],
    ["Administrator", "[name, phone]"]], [1.8, 5.0])

H2("2.6 Configuration summary")
P("Settings are kept in the server's environment file; only their names are listed here, never their values. The full list is the "
  "attached file configuration.")
table(["Part", "Runs on", "Settings (names)"], [
    ["Screens", "Vercel, built from the GitHub main branch", "VITE_API_BASE (the API address), VITE_LAN_API_BASE (optional)"],
    ["API", "Owner's server, pm2 process cafe-nexus-api, port 3000",
     "DATABASE_URL, PORT, SESSION_SECRET, NODE_ENV, LOG_LEVEL, ALLOWED_ORIGINS, PUBLIC_API_URL, CAFE_WIFI_IPS, UPLOAD_DIR, RESEND_API_KEY, "
     "RESEND_FROM_EMAIL, ADMIN_ALERT_EMAIL, BACKUP_STAMP_PATH, OWNER_STALE_DAYS, FX_JOB, ICAL_JOB, CLOUDINARY_* (optional)"],
    ["Database", "The same server", "Database cafenexus"],
    ["Backups and health", "The same server, cron", "backups.sh at 08:15 and 16:15 UTC; healthcheck.sh every 5 minutes"]], [1.2, 2.2, 3.4])
numbered(["The tested commit is pushed to GitHub.",
          "Database changes first: the owner takes a backup and runs each new numbered migration on the server by hand.",
          "On the server, deploy.sh pulls the code, installs the locked packages, builds the API, restarts it under pm2 and waits for the health check.",
          "Vercel builds and publishes the screens from the main branch."])
P("Health check: https://api.sulimhadurbar.com/api/healthz answers only when the API runs and reaches the database. The server calls it "
  "every 5 minutes; after two failures in a row it restarts the API once and logs it.")

H2("2.7 What this software does not do (today)")
bullets([
    CBMS,
    "No abbreviated tax invoice for the hotel: every hotel invoice is a full tax invoice with the buyer's name.",
    "No VAT return report and no purchase register for Sulimha yet: Sulimha's purchases are not entered in the software, and the hotel "
    "sales register carries the VAT columns.",
])

# ── Part 3 ──
H1("Part 3: User manual")
P("Sign and stamp the bottom of every page by hand (the footer has the lines). Screenshots were taken on a test copy, each with the "
  "role named under it; real customer details are masked.")
H2("3.1 Signing in and roles")
P("Each person has their own username and password (at least 8 characters). The admin creates logins in Users and gives each a role: "
  "admin, accountant, supervisor, staff, head chef, head barista, reception or housekeeping. What a role may open or change is set by "
  "the admin in Users > Page access, as bundles of pages with View or Edit level. Some rules are fixed in the software and cannot be "
  "switched: voids and reversals, credit notes, month close and reopen, salaries, the VAT switches, reprints, and cost and profit "
  "figures. Changing or resetting a password signs the person out of every device.")
P(f"The login page and Settings > About show the release: {ABOUT}.")
for n, t in [("3.1-login", "Login, with the release line"), ("3.1-users", "Users"), ("3.1-page-access", "Page access"), ("3.1-settings-about", "Settings, About")]: shot(n, t)

H2("3.2 Hotel (Sulimha Durbar)")
rich(("Layout. ", True), ("The Hotel page has four sections with their tabs underneath: Front desk (Today, Rooms, Bookings, Housekeeping, "
     "Guests), Money (Cash & counter sales, Receivables, Commissions), Books (Accounts, Registers) and Setup (Settings, Exchange rate). "
     "Each person sees only the tabs their role may open. Today is the home screen: Arrivals, In house, Departures, Bills to issue and Unpaid.", False))
rich(("Bookings and Guests. ", True), ("Bookings has a Calendar and a List; Guests has In house, Past stays and All guests. Bookings and "
     "walk-ins are created, moved, re-dated and cancelled here. Check-in needs the room Ready and the main guest's ID (type and number) "
     "for every guest; children need none. A guest's name typed wrong, or the booking channel, is corrected on the booking; once an "
     "invoice is issued only the admin may do it, with a reason, and the change is written to the audit log and the booking history. "
     "The issued invoice keeps the name it was issued in.", False))
rich(("The Bills panel. ", True), ("Each stay has one Bills panel (from Rooms, Bookings or the stay): the Room bill, the Extras bill and "
     "the Café bills, each with its number and state, Issue and Print or Reprint. One main button names the next step (Add extras, Issue "
     "room bill, Issue extras bill, Take payment, Check out). Print all prints the issued bills one after another, each in its own print "
     "window: the panel shows \"Print all: 1 of 3\" and a Print button for the next bill, and every print is logged on its own bill. Café "
     "bills are LHC's, shown here for the guest, and never on Sulimha's invoice.", False))
rich(("Room and extras invoices. ", True), ("The room invoice holds the room nights only; room prices include 13% VAT (VAT = amount × "
     "13/113). Extras (any charge item or typed charge) go on their own extras invoice in the same series; the desk chooses \"Add 13% VAT "
     "on top\" (the default) or \"These amounts already include 13% VAT\". Check-out needs every night and extra invoiced and nothing "
     "owed; no one checks out with a balance: it is paid, or the admin first records it as owed by a named company, agency or payer.", False))
rich(("Guest statement. ", True), ("Lists the room, extras and café bills with their sellers and totals, and prints \"NOT A TAX INVOICE\".", False))
rich(("Counter sales. ", True), ("Money > Cash & counter sales: a tax invoice without a booking, for people who are not guests. It is "
     "paid in full at the sale (cash, Sulimha's card machines or QR), and the invoice is the receipt.", False))
rich(("Payments, receipts and credit notes. ", True), ("Payments are cash, Sulimha Nabil or HBL card machine, Nabil or HBL QR, bank "
     "transfer (with the receiving bank), OTA collect or agency credit; each gets a receipt SD-RC-. Only the admin voids a payment, with "
     "a reason. Credit notes SD-CN- (the accountant or the admin) correct an invoice in whole or by line; a counter sale's credit note "
     "refunds the money at once.", False))
rich(("USD. ", True), ("A foreign guest can be quoted in USD at the Nepal Rastra Bank selling rate of the invoice date (Setup > Exchange "
     "rate, read daily; the accountant enters a missing day with a reason). Invoices always show NPR, with the USD amount and rate as information.", False))
rich(("VAT and numbers. ", True), ("Until IRD's permission every number below is a test document, not an official tax invoice. "
     "Sulimha's VAT is on from 11 December 2026 (Hotel > Settings, admin only). Invoices before that day "
     "are SD-2083/84-00001 onward; from it, tax invoices are SD-TI-2083/84-00001 onward, credit notes SD-CN-, receipts SD-RC-, each series "
     "without gaps. Reprints are the admin's, with a reason, and print \"COPY OF ORIGINAL - n\".", False))
rich(("Housekeeping, Receivables, Registers and Accounts. ", True), ("After check-out a room is Dirty; Start, Done and Ready move it through "
     "Cleaning and Cleaned to Ready, with who and when logged. Receivables lists what OTAs, agencies and named payers owe. Registers: the sales register, payments by mode and deposits "
     "held, in Excel and PDF. Accounts: Sulimha's own books, which start on 1 Magh 2083. Accounts > Audit trail (the admin and the "
     "accountant) lists, for a range of days and optionally one user, every hotel invoice, credit note, receipt, print and reprint, "
     "payment void, booking event, guest rename and channel change, day reopen and month close, with who and when; it cannot be edited, "
     "and downloads as PDF and Excel under Sulimha's name and PAN/VAT number.", False))
for n, t in [("3.2-hotel-today", "Hotel, Today"), ("3.2-hotel-rooms", "Rooms"), ("3.2-hotel-bookings-calendar", "Bookings, Calendar"),
             ("3.2-hotel-bookings-list", "Bookings, List"), ("3.2-hotel-guests", "Guests"), ("3.2-hotel-bills-panel", "The Bills panel of a stay"),
             ("3.2-hotel-counter-sales", "Cash & counter sales"), ("3.2-hotel-housekeeping", "Housekeeping"), ("3.2-hotel-receivables", "Receivables"),
             ("3.2-hotel-registers", "Registers"), ("3.2-hotel-accounts", "Accounts (Sulimha's books)"), ("3.2-hotel-audit-trail", "Accounts, Audit trail"), ("3.2-hotel-settings", "Settings"),
             ("3.2-hotel-exchange-rate", "Exchange rate")]: shot(n, t)

H2("3.3 Money and accounts")
P("These pages keep LHC's books (the café and the school) today; Sulimha's own books are under Hotel > Books > Accounts.")
rich(("Accounting. ", True), ("Tabs: Post a day (first: the accountant posts each day's documents to the ledger; a posted entry cannot "
     "be changed, a mistake is reversed and posted again), Month close (closing a month locks it; only the admin reopens it, with a "
     "reason), Accounts, Expense categories, Journals, Trial balance, Opening balances, Menu categories, Taxes (with the VAT switch: start "
     "date, VAT number, and \"SWITCH ON VAT\" typed to confirm) and Tax payments.", False))
rich(("Receivables. ", True), ("Customers' credit invoices, receipts with tax deducted at source, credit notes and credit terms. \"Receive "
     "payment\" on an open invoice opens the receipt set to it. Each customer has a \"Settled\" folder with the invoices, credit notes "
     "and receipts already settled.", False))
rich(("Reports. ", True), ("Four sections with their tabs: Books (Day Book, General Ledger, Cash and Bank Books, Trial Balance, Audit "
     "trail), Statements (Profit and Loss, Balance Sheet, Statements, Compare), Tax (VAT return, Tax invoices, Sales register, Purchase "
     "register, TDS payable, TDS receivable) and School (advance course fees, fees due, fees collected, fees by batch). Each report "
     "downloads as Excel and PDF.", False))
rich(("Cash drawer. ", True), ("Open the day with the starting cash, record cash in and out, count and close. The admin may change a "
     "day's opening cash (\"Change\" beside it) with a required note, never once the day is posted or locked; the old and new amounts, "
     "who and the note go to the audit log.", False))
rich(("Expenses and payroll. ", True), ("Expenses with category, payment and bill. Payroll (admin and accountant): employees, salary "
     "rows, monthly runs, payslips, advances and payments. A mistyped salary row is corrected by the admin (\"Correct\", with a reason, "
     "written to the audit log) only while no approved payroll used it; otherwise a new salary is set from a later date and the difference "
     "paid as arrears.", False))
rich(("School. ", True), ("Students can be searched by name, phone or invoice number; the student's detail has \"Record payment\", which opens the receipt "
     "for that fee invoice.", False))
for n, t in [("3.3-accounting-post-a-day", "Accounting, Post a day"), ("3.3-accounting-month-close", "Accounting, Month close"),
             ("3.3-accounting-taxes-vat", "Accounting, Taxes and the VAT switch"), ("3.3-accounting-journals", "Accounting, Journals"),
             ("3.3-receivables", "Receivables"), ("3.3-receivables-settled", "Receivables, the Settled folder"), ("3.3-reports", "Reports"),
             ("3.3-reports-audit-trail", "Reports, Audit trail"), ("3.3-cash-drawer", "Cash drawer"), ("3.3-expenses", "Expenses"),
             ("3.3-payroll-employees", "Payroll, Employees")]: shot(n, t)

H2("3.4 Other modules (currently under LHC; to move under Sulimha)")
rich(("POS and Active Orders. ", True), ("Pick a table or take-away, add items, send to the kitchen or bar, add a customer, discount, "
     "note or payment, and close the bill. Each bill gets the next invoice number. Removing an item after it was sent needs a reason "
     "(admin, supervisor or head barista); cancelling a whole kitchen ticket is the admin's. Cancelling a paid bill needs a reason and "
     "makes a credit note.", False))
rich(("Order Log. ", True), ("All past bills with filters; open one to see its items, corrections and print history.", False))
rich(("Menu, Inventory, Suppliers and Settlements. ", True), ("Menu items, categories and recipes; stock, waste and equipment; suppliers "
     "with purchase bills, payments, returns (debit notes) and aging; card and QR money matched to the bank.", False))
rich(("School, Staff, Loyalty and the Owner page. ", True), ("Courses, batches, admissions and fees; attendance and shifts; loyalty "
     "members and points; the Owner page with each role's sections.", False))
P("Guests can also order from the table QR page on the café Wi-Fi, members earn loyalty rewards, and events rewards give a free item for a tagged post.")
for n, t in [("3.4-pos", "POS"), ("3.4-active-orders", "Active orders"), ("3.4-order-log", "Order log"), ("3.4-menu", "Menu"),
             ("3.4-inventory", "Inventory"), ("3.4-suppliers", "Suppliers"), ("3.4-purchase-bills", "Purchase bills"),
             ("3.4-settlements", "Settlements"), ("3.4-school", "School"), ("3.4-staff", "Staff"), ("3.4-loyalty", "Loyalty"),
             ("3.4-owner", "Owner page")]: shot(n, t)

H2("3.5 If the software is unreachable")
P("If IRD's CBMS cannot be reached, billing continues: each bill waits in the software's outbox (once the CBMS connection is built) "
  "and is sent when the link is back. Nothing is renumbered; the outbox only records what was sent.")
P("If the SulimhaDesk server cannot be reached, no bill is issued until it is back (Part 2.4). Numbers are given only by the server, "
  "so nothing is renumbered. Issuing bills any other way needs the tax office's prior approval (procedure section 8 ख). Report "
  "problems to [administrator, phone].")

# ── Part 4 ──
H1("Part 4: Sample bills and reports")
P("All samples were made on a test copy of the database (the server's backup of 14 December 2026, all migrations to 053) with test "
  "data: buyers and guests are named \"Sample ...\". Print each file and attach it behind this page. Each file's source is in "
  "samples-log.")
table(["#", "Sample", "File"], [
    ["1", "Room tax invoice", "1-hotel-room-tax-invoice-SD-TI-2083-84-00008.pdf"],
    ["2a", "Extras tax invoice, 13% VAT added on top", "2a-hotel-extras-tax-invoice-vat-on-top-SD-TI-2083-84-00009.pdf"],
    ["2b", "Extras tax invoice, amounts already include 13% VAT", "2b-hotel-extras-tax-invoice-vat-included-SD-TI-2083-84-00011.pdf"],
    ["3", "Counter sale tax invoice (no booking)", "3-counter-sale-tax-invoice-SD-TI-2083-84-00012.pdf"],
    ["4", "Reprint, COPY OF ORIGINAL - 1 (lists the credit note)", "4-reprint-SD-TI-2083-84-00008-copy-1.pdf"],
    ["4b", "Reprint of an invoice credited in full: CANCELLED BY CREDIT NOTE SD-CN-2083/84-00003", "4b-reprint-fully-credited-SD-TI-2083-84-00010-copy-1.pdf"],
    ["5", "Credit note", "5-hotel-credit-note-SD-CN-2083-84-00002.pdf"],
    ["6", "Payment receipt", "6-payment-receipt-SD-RC-2083-84-00009.pdf"],
    ["7", "Guest statement (NOT A TAX INVOICE)", "7-guest-statement-booking-56.pdf"],
    ["8", "Hotel sales register with VAT, PDF and Excel", "8-hotel-sales-register.pdf, 8-hotel-sales-register.xlsx"],
    ["9", "VAT sales register / VAT return", "The sales register (8) carries the VAT columns; Sulimha has no VAT return report yet"],
    ["10", "Payments by mode; deposits held", "10a-payments-by-mode.pdf, 10b-deposits-held.pdf"],
    ["11", "Sulimha audit trail (invoices, credit notes, receipts, prints and reprints, a payment void, booking events, the guest rename), PDF and Excel", "11-sulimha-audit-trail.pdf, 11-sulimha-audit-trail.xlsx"],
    ["12", "Sample invoices in Excel (20 tax invoices and 2 credit notes)", "12-sample-invoices-and-credit-notes.xlsx"],
    ["-", "Purchase register", "None: Sulimha's purchases are not entered in the software yet"],
    # IRD build 1 (2026-12-15): the Schedule 6 format, made on the demo database (scripts/demo/export-samples.ts, fictional buyers)
    ["13", "An original printed as two copies: \"Tax Invoice\" (buyer) and \"Invoice\" (seller), with S.No, method of payment, transaction and issue dates", "demo/01-tax-invoice-original-two-copies-SD-TI-2083-84-00010.pdf"],
    ["14", "Copy of Original - 1 and Copy of Original - 2", "demo/02-copy-of-original-1-SD-TI-2083-84-00010.pdf, demo/03-copy-of-original-2-SD-TI-2083-84-00010.pdf"],
    ["15", "A credit invoice (method of payment: Credit); an extras invoice with a discount line; a counter sale", "demo/04-, demo/05-, demo/06-"],
    ["16", "A cancelled bill (CANCELLED BY CREDIT NOTE) and the two credit notes", "demo/07-, demo/08a-, demo/08b-"],
    ["17", "Sales Book (Details of Sales) with Export sales and Discount columns, PDF and Excel; the audit trail", "demo/09-sales-book-details-of-sales.pdf and .xlsx, demo/10-audit-trail.pdf"],
    ["18", "The 20 sample invoices with their lines, in Excel (for the pen drive)", "demo/sample-invoices.xlsx"]], [0.4, 3.4, 3.0])
P("Samples 13 to 18 are in the Schedule 6 format and every page carries \"SAMPLE – NOT A TAX DOCUMENT\". They were made on the demo "
  "copy of the software (its own empty database, fictional buyers). Samples 1 to 12 are from before the Schedule 6 changes; where they "
  "overlap, 13 to 18 replace them.")
P(SCOPE)
P(NO_ABBR)

# ── Appendix A ──
H1("Appendix A: SulimhaDesk database: table list")
rows = []
for line in (IRD / "schema-overview.md").read_text(encoding="utf-8").splitlines():
    if line.startswith("| [") :
        cells = [c.strip() for c in line.strip("|").split("|")]
        rows.append([cells[0].split("]")[0].lstrip("["), cells[1], cells[2]])
table(["Table", "Purpose", "Database protection"], rows, [2.2, 3.6, 1.0])

d.save(NEW)
print("saved", NEW, len(rows), "tables")

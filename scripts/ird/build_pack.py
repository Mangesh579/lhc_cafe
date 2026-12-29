"""Builds SulimhaDesk_IRD_Submission_Pack.docx (IRD pack for Sulimha Durbar) from the old pack's .docx as its template.

The old file gives the look: styles, page size and margins, and the footer with the signature and stamp lines. Its body is
replaced; the footer's software name is changed.
Usage: python scripts/ird/build_pack.py <old pack.docx> <new pack.docx>

Build 6 (owner, 2026-12-18):
- docs/ird/pack-status.json holds switches (log archive, the app's own database role, Drive encryption, CBMS, the server
  schedule, the IRD login, the backup watcher). Each picks one of two honest texts; the build prints which.
- The compliance counts and each row's status come from docs/ird/procedure-compliance.md, and the table counts and the
  protection lists from docs/ird/schema-overview.md, so the pack and the audit cannot disagree.
- Every sentence that says what the software does is written with C(text, source, ...): the sources (a test file and test
  name, a migration, a doc, a screenshot, a code file) go to docs/ird/pack-claims.json, which scripts/ird/check_pack.py checks
  and turns into docs/ird/pack-claims-audit.md. An owner's declaration is D(text).
Build 7 (owner, 2026-12-18): the owner's server facts are O(text), sourced "owner:2026-12-18". Phone numbers and the second
contact's name live only in scripts/ird/private-facts.json (git-ignored); the build stops without it, and pack-claims.json gets
them redacted. Each switch's two texts go to pack-claims.json, so check_pack.py can prove its forbidden phrases catch the "done" text.
Build 8 (owner, 2026-12-18): A4 with 19 mm sides; Appendix B in its own landscape section, full text, no commit hashes; each
letter's enclosures and signature kept with its last paragraph; screenshots cropped below their content (cached in
docs/ird/screenshots/_fill.json), and four that show only an empty list dropped.
ird-two-packs (owner, 2026-12-27): two Word files from one build, so they never disagree: the PRODUCER pack (Schedule 1 listing,
Mangesh Shrestha to the Director General: Cover 1, Parts 0a, 0d, 2, 3, 4 and the appendices) and the SULIMHA pack (Schedule 3
permission, Sulimha Durbar to its tax office: Cover 2, Parts 0b, 0c, 0d, 1, 2, 3, 4 and the appendices), each with its own
title page, checklist and attachments. Every part is written once into one document (so every statement goes to
pack-claims.json once, whichever pack prints it); each pack is that document with the other pack's parts taken out.
Usage: python scripts/ird/build_pack.py <old pack.docx> <output folder> [--audience producer|sulimha|both]   (default both)
"""
import argparse, hashlib, io, json, re, sys
from collections import Counter
from pathlib import Path
import docx
from docx.enum.section import WD_ORIENT, WD_SECTION
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_BREAK
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Mm, Pt
sys.path.insert(0, str(Path(__file__).parent)); from png_fill import fill

ap = argparse.ArgumentParser(description="Build the IRD packs (docs/ird/README.md)")
ap.add_argument("old", help="the old pack .docx, used as the template (styles, footer)")
ap.add_argument("out", help="the folder the packs are written to")
ap.add_argument("--audience", choices=["producer", "sulimha", "both"], default="both")
ARGS = ap.parse_args()
OLD = ARGS.old
FILES = {"producer": "SulimhaDesk_IRD_Pack_1_Producer_Listing_Schedule1.docx",
         "sulimha": "SulimhaDesk_IRD_Pack_2_Sulimha_Permission_Schedule3.docx"}
# the parts of each pack, in the order written below; "front-*" and "check-*" are each pack's own title page and checklist
PARTS = {"producer": {"front-producer", "check-producer", "cover1", "0a", "0d", "2", "3", "4", "A", "B"},
         "sulimha": {"front-sulimha", "check-sulimha", "cover2", "0b", "0c", "0d", "1", "2", "3", "4", "A", "B"}}
ROOT = Path(__file__).resolve().parents[2]
IRD = ROOT / "docs" / "ird"
STATUS = json.loads((IRD / "pack-status.json").read_text(encoding="utf-8"))
CAPTIONS = json.loads((IRD / "screenshots" / "_captions.json").read_text(encoding="utf-8"))["captions"]
def guides():  # docs/guides/*.md, by area in Help's order (lib/guideSearch.ts AREA_ORDER)
    order = json.loads(re.search(r"AREA_ORDER = (\[[^\]]*\])", (ROOT / "artifacts/lhc-cafe/src/lib/guideSearch.ts").read_text(encoding="utf-8")).group(1))
    by = {a: [] for a in order}
    for f in sorted((ROOT / "docs" / "guides").glob("*.md")):
        g = f.read_text(encoding="utf-8")
        by[re.search(r"^area: (.+)$", g, re.M).group(1).strip()].append(re.search(r"^title: (.+)$", g, re.M).group(1).strip())
    return by
GUIDES = guides(); GUIDE_AREAS = [a for a in GUIDES if GUIDES[a]]; NGUIDES = sum(map(len, GUIDES.values()))
PRIVF = Path(__file__).with_name("private-facts.json")
if not PRIVF.exists():
    sys.exit("build_pack: scripts/ird/private-facts.json is missing. It holds the administrator's phone and the second contact "
             "(never committed): ask the owner for it, see docs/ird/owner-fill-in.md section 4.")
PRIV = json.loads(PRIVF.read_text(encoding="utf-8"))
PRIVATE = [v for k, v in PRIV.items() if not k.startswith("_")]

# ── facts read from the audit and the schema, never typed here ──
def compliance_rows():
    s = (IRD / "procedure-compliance.md").read_text(encoding="utf-8")
    a = s.index("## Task 1"); b = s.index("\n## ", a + 5)
    rows, section = [], ""
    for line in s[a:b].splitlines():
        if line.startswith("### "): section = line[4:].split(" (")[0]
        elif line.startswith("| ") and not line.startswith("| Clause") and not line.startswith("|---"):
            c = [x.strip() for x in line.strip().strip("|").split("|")]
            rows.append({"section": section, "clause": c[0], "req": c[1], "hotel": c[2], "cafe": c[3], "proof": c[4], "size": c[5], "input": c[6]})
    return rows
ROWS = compliance_rows()
COUNT = Counter(r["hotel"] for r in ROWS)
NROWS = len(ROWS)

# the tables with database guards that are not tax records (one list: docs/ird/non-tax-tables.json)
NON_TAX = {t["table"] for t in json.loads((IRD / "non-tax-tables.json").read_text(encoding="utf-8"))["tables"]}
def schema_facts():
    s = (IRD / "schema-overview.md").read_text(encoding="utf-8")
    tables = re.search(r"\. (\d+) tables\.", s).group(1)
    mig = re.search(r"\(all migrations to (\d{3})\)", s).group(1)  # the overview's own range, never the newest file name
    prot = {}
    for line in s.splitlines():
        if line.startswith("| ["):
            c = [x.strip() for x in line.strip("|").split("|")]
            t = c[0].split("]")[0].lstrip("[")
            if t not in NON_TAX: prot[t] = c[2]  # Build 14 addendum 1: guarded tables that are not tax records are not counted
    has = lambda w: sorted(t for t, p in prot.items() if w in p.split("; "))
    return int(tables), mig, has("yes"), has("void flag only"), has("status only"), has("history kept"), has("TRUNCATE refused")
NTABLES, MIG, INSERT_ONLY, VOID_ONLY, STATUS_ONLY, HISTORY, TRUNC = schema_facts()

# ── claims, declarations and switches ──
CLAIMS, SECTION, USED, SWTEXT = [], ["Front"], {}, {}
def red(text):  # private values never reach pack-claims.json (a tracked file)
    for v in PRIVATE: text = text.replace(v, "[private: private-facts.json]")
    return text
def C(text, *src):
    assert src, text
    CLAIMS.append({"part": SECTION[0], "text": red(text), "sources": list(src)}); return text
def D(text):
    CLAIMS.append({"part": SECTION[0], "text": red(text), "sources": ["owner's declaration"]}); return text
def O(text, *src): return C(text, "owner:2026-12-18", *src)
T = "test:sulimhaVat.test.ts > "  # Build 17: the sources of Sulimha's VAT books  # Build 7: a fact the owner gave on 2026-12-18
U, G, K, BC = ("test:userDisable.test.ts > ", "test:helpGuides.test.ts > ", "test:helpTickets.test.ts > ",
               "test:billCorrections.test.ts > ")  # ird-two-packs: the sources of the features added since 18 December
def sw(key, done, notyet):
    v = bool(STATUS[key]); USED[key] = "done" if v else "not yet"; SWTEXT.setdefault(key, []).append({"done": done, "not yet": notyet})
    return done if v else notyet

# ── the owner's facts (brief of 2026-12-18) and the remaining brackets (all listed in owner-fill-in.md) ──
PRODUCER, PRODUCER_PAN, PRODUCER_ADDR = "Mangesh Shrestha", "148521788", "Lalitpur-9, Chyashal Ombahal, Patan"
SULIMHA = "Sulimha Durbar (hotel), Sulimha-16, Pimbahal, Patan"
VATCERT_TEXT = "VAT registered on 23 Mangsir 2083 (9 December 2026)"  # certificate 23/08/2083 BS; nepali-date-converter: 2026-12-09
DATE, SIGNER, DESIG = "[date, BS and AD]", "[signer's full name]", "[designation]"
OFFICE = "Inland Revenue Office, Lalitpur-2, near Patan Hospital, Lagankhel"
LISTING = "[listing date and reference, once IRD lists the software]"
RELEASE = "[release day and commit, from the About screen once the release is tagged]"
SERVER_ADDR = "the ground-floor lobby reception of Sulimha Durbar, Sulimha-16, Pimbahal, Patan"
APP_ADDR = "https://lhc-cafe-lhc-cafe.vercel.app/"
IRD_LOGIN = "[the IRD login's username and last day]"
# 2026-12-27 (owner): LHC has the same owner as Sulimha Durbar (the bracket went); three decisions are brackets (owner-fill-in.md section 9)
RELATION = "[one sentence: how Mangesh Shrestha is related to Sulimha Durbar, and whether any fee passes between them]"
SERIES = "[invoice series at go-live: continue the SD-TI- series or start a new one]"
IRD_ADDR = "[a Sulimha-named sign-in address for the IRD officer login]"  # today APP_ADDR, which names LHC
def O27(text, *src): return C(text, "owner:2026-12-27", *src)  # the owner's facts of 2026-12-27
CAFE_DATE = "[date the café moves under Sulimha's PAN]"
PEN = "[owner to confirm with the office what each pen drive must hold]"
ADMIN = (f"{PRODUCER} (administrator), {PRIV['admin_phone']}; if the administrator cannot be reached, {PRIV['second_name']}, "
         f"{PRIV['second_phone']}, can restart the server")

# ── the owner's server facts (Build 7 addenda 1 to 3, 2026-12-18); stated only as given ──
MACHINE = ("A desktop PC (Intel H110 board, 8 GB RAM: 8,107 MB) with Windows 11 Home and WSL (Ubuntu Linux). Two disks: a 128 GB "
           "SSD, the system disk (C:), and a 1 TB hard disk (Seagate ST1000DM014, drive E:, 931 GB), which holds the application folder.")
VERSIONS = ("Node.js v20.20.2; PostgreSQL 18.7 (Ubuntu 18.7-0ubuntu0.26.04.1); Express 5, React, Vite, Drizzle ORM, pdfmake 0.2.20, "
            "exceljs 4.4.0")
ACCESS = "The PC is protected by a Windows password and is locked when nobody is at the desk."
INTERNET = "Nepal Telecom (NTC), corporate package, 500 Mbps; no second line."
POWER = ("The server PC, the router and the modem are plugged into an inverter: a Smarten Bravo Series pure sine wave home UPS, "
         "7.5 kVA, 96 V (read from its display), running on 8 tubular batteries (96 V). Its battery-capacity switch is set to 100 to "
         "135 Ah and its input range to 90 to 290 V; these are the display's settings, not a measured battery size. The same inverter "
         "also runs the hotel's lights; the room outlets are not on it. The longest power cut the owner remembers lasted about 2 hours, "
         "with no problem for the server; this is the owner's recollection, not a tested run time.")
DEVICES = ("Hotel desk: one PC, the server itself, used at the reception desk to bill and to print the A4 invoices. Café: one "
           "smartphone (Redmi) and the thermal receipt printer. Any current browser. More devices may be added later; the owner will "
           "notify the change.")
PRINTERS = ("Hotel desk: an A4 printer, Epson L3250 Series (USB), for the A4 invoices. Café: a thermal receipt printer, POS CP-Q1UN "
            "(network).")
SHUTDOWN = ("It is switched off with Windows \"Shut down\"; nothing is stopped first by hand. The administrator's rule: never between "
            "22:00 and 22:10 Nepal time (the evening backup), and never while the Backups card on the Owner page shows \"Running\".")

VATCERT = O(VATCERT_TEXT, "code:artifacts/lhc-cafe/src/lib/bsDate.ts > nepali-date-converter")
ABOUT = f"SulimhaDesk 1.0 · release {RELEASE} · database migration {MIG}"
RELREF = ("Changes after the release are listed in the software's change log, available on request; any change to billing, numbering, the audit trail or "
          "backups will be notified to IRD first.")
TEST = ("Until IRD's permission, every document made in SulimhaDesk (including the SD- and SD-TI- numbers issued since "
        "December 2026) is a test document, not an official tax invoice, and Sulimha Durbar issues its bills on its paper bill "
        "books. Electronic tax invoices start only from the date of IRD's permission.")
CBMS = C(sw("cbms_connected",
            "SulimhaDesk sends each bill to IRD's Central Billing Monitoring System (CBMS) through IRD's web API at the time it is "
            "issued; the link was tested on IRD's test server.",
            "CBMS is not connected yet. The software will send each bill to IRD's Central Billing Monitoring System (CBMS) through "
            "IRD's web API once IRD provides the API document and test credentials; the connection is tested on IRD's test server "
            "before it is used. Until then the Master bill's \"Sync with IRD\" column reads \"Not sent\"."),
         "switch:cbms_connected", "mig:055_ird_master_bill_payment.sql > 'Not sent'::text", "test:helpTopics.test.ts > never says CBMS is connected")
APPROLE = sw("app_role_on_production",
             "On 23 December 2026, after a server restart, the API was confirmed to connect to the database as its own role, "
             "sulimhadesk_app, which owns no table: the "
             "app's own login cannot switch a trigger off, drop it or remove rows from an insert-only table.",
             "The API's own database role, sulimhadesk_app, which owns no table and so cannot switch a trigger off, is written and "
             "tested but not in use on the server yet: today the API connects with the database owner's role. Moving it is the "
             "owner's next step.")
WAL = sw("wal_archive_on",
         "PostgreSQL's log archive (WAL archiving) is on: it started on 18 December 2026 and a base backup was taken. Since 28 "
         "December 2026 a copy of the archive is sent to Google Drive every hour, encrypted on the server (rclone crypt); each run "
         "is logged, and the server's health check emails the owner when a copy fails or none has worked for 3 hours. On 28 "
         "December the encrypted copy matched the archive, 172 of 172 files (rclone cryptcheck: 0 differences). Counted from the "
         "files, the archive holds segments 31 onward with no gap; PostgreSQL's own archive counter was reset on 25 December 2026 "
         "and shows lower numbers. The earlier hourly copy, not encrypted, failed on 22 runs between 19 and 22 December 2026 (the "
         "Drive login had stopped working; the server's own archive was not affected); the owner keeps it in the same Google account.",  # the owner, 2026-12-28 (backup-watch)
         "PostgreSQL's log archive (WAL archiving) is not switched on yet. The steps are written "
         "and the owner switches it on at a quiet hour. Until then a restore returns to the last backup.")
DRIVE = sw("drive_copies_encrypted",
           "Since 22 December 2026 each database dump and the copy of the uploaded files are encrypted on the server before they "
           "are sent (rclone crypt), so the copies on Google Drive are encrypted from that day; copies made before that date, and "
           "the hourly copies of the log archive, are not encrypted yet.",
           "The copies on Google Drive are not encrypted yet; encrypting them before they leave the server (an option of the "
           "backup script) is the owner's next step.")
WATCHER = sw("backup_watcher_on_production",
             "On the server the buttons are in use: the server checks for a request every minute. Back up now was tested on "
             "production on 16 December 2026: it wrote the dump cafenexus_20261216_2217.dump and the card said Done.",
             "The buttons need a watcher on the server; until the owner installs it, the "
             "card says backups from the app are not set up, and the twice-daily backups run as before.")
SCHED = sw("server_schedule_confirmed",
           "The shutdown at about 23:00 and the start at about 07:00 are scheduled on the server (Windows Task Scheduler and BIOS power-on).",
           "The administrator switches the server off at about 23:00 and on at about 07:00 by hand (07:00 to 23:00 Nepal time); a "
           "scheduled shutdown and start (Task Scheduler and BIOS power-on) is planned.")
DBDISK = ("The PostgreSQL database is inside WSL's Ubuntu disk file on the SSD (C:); the application folder is on the hard disk (E:). " +
          sw("wal_archive_on", "The log archive and its base backups are in the same disk file.",
             "The log archive and its base backups will be kept in the same disk file once the archive is switched on."))
IRDLOGIN = sw("ird_login_created_for_dept",
              f"A login of this kind has been created for the Department ({IRD_LOGIN}); its password is given to the office "
              "separately, never in writing with the username.",
              "No such login exists on the server yet: Sulimha's admin creates it when IRD asks, gives the office the username and "
              "last day in a letter, and the password separately.")

# ── document plumbing (as in the build-1 pack) ──
d = docx.Document(OLD)
body = d.element.body
for el in list(body):
    if not el.tag.endswith("}sectPr"): body.remove(el)
sec = d.sections[0]  # Build 8: A4 (Nepal prints A4); the old pack was US Letter
sec.page_width, sec.page_height = Mm(210), Mm(297)
sec.left_margin = sec.right_margin = Mm(19); sec.top_margin = sec.bottom_margin = Mm(18)
for t in d.sections[0].footer._element.iter(qn("w:t")): t.text = t.text.replace("Cafe Nexus", "SulimhaDesk")  # text nodes only
for end in list(d.sections[0].footer._element.iter(qn("w:fldChar"))):  # PAGE/NUMPAGES fields need a separate + result
    if end.get(qn("w:fldCharType")) == "end":
        run = end.getparent()
        if any(x.get(qn("w:fldCharType")) == "separate" for x in run.iter(qn("w:fldChar"))): continue
        sep = OxmlElement("w:fldChar"); sep.set(qn("w:fldCharType"), "separate"); run.insert(list(run).index(end), sep)
        t = OxmlElement("w:t"); t.text = "1"; run.insert(list(run).index(end), t)

MARKS = []  # (part key, index of the first body element of the part)
def part(key): MARKS.append((key, len(body) - 1))  # the body's last child is its sectPr; new elements go before it

HASH = r"(?=[0-9a-f]{7,40}\b)(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}"  # a git commit id; kept only in pack-claims.json
def nohash(s):
    s = re.sub(rf"\(\s*(?:commit )?\b{HASH}\b\s*[,;]\s*", "(", s); s = re.sub(rf"\s*[,;]\s*(?:commit )?\b{HASH}\b\s*\)", ")", s)
    s = re.sub(rf"\s*\((?:commit |merge |main |branch \S+ at )?\b{HASH}\b(?:\s*(?:,|;|and|to|\.\.)\s*\b{HASH}\b)*\)", "", s)
    s = re.sub(rf"(?:\b(?:commit|merge|main) )?\b{HASH}\b\s*", "", s)
    return re.sub(r"\(\s*[,;]?\s*\)", "", re.sub(r"\s+([,.;:)])", r"\1", s)).replace("  ", " ").strip()
def P(text="", bold=False, italic=False, style=None, center=False):
    p = d.add_paragraph(style=style)
    if text: r = p.add_run(text); r.bold = bold; r.italic = italic
    if center: p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    return p
def rich(*parts):
    p = d.add_paragraph()
    for t, b in parts: p.add_run(t).bold = b
    return p
def H1(text, landscape=False):
    SECTION[0] = text.split(":")[0]
    if landscape:  # Build 8: its own section, A4 landscape; the footer follows the previous section
        s = d.add_section(WD_SECTION.NEW_PAGE); s.orientation = WD_ORIENT.LANDSCAPE
        s.page_width, s.page_height = Mm(297), Mm(210)
        s.left_margin = s.right_margin = Mm(15); s.top_margin = s.bottom_margin = Mm(15)
    h = d.add_heading(text, 1)
    if not landscape: h.paragraph_format.page_break_before = True  # Build 8: no break paragraph that can spill onto an empty page
def H2(text): d.add_heading(text, 2)
def bullets(items):
    for t in items: P(t, style="List Bullet")
def numbered(items):
    for i, t in enumerate(items, 1): P(f"{i}.  {t}")
def table(header, rows, widths=None, size=9.5, gap=True):
    t = d.add_table(rows=1, cols=len(header)); t.style = "Table Grid"
    for cell, h in zip(t.rows[0].cells, header):
        r = cell.paragraphs[0].add_run(h); r.bold = True; r.font.size = Pt(size)
    for row in rows:
        for cell, v in zip(t.add_row().cells, row): cell.paragraphs[0].add_run(str(v)).font.size = Pt(size)
    if widths:
        sc = d.sections[-1]; room = (sc.page_width - sc.left_margin - sc.right_margin) / 914400
        widths = [w * min(1, room / sum(widths)) for w in widths]  # never wider than the page's text area
        t.autofit = False
        for col, w in zip(t.columns, widths): col.width = Inches(w)
        for row in t.rows:
            for cell, w in zip(row.cells, widths): cell.width = Inches(w)
    if gap: d.add_paragraph()
    return t
FILLF = IRD / "screenshots" / "_fill.json"
FILL = json.loads(FILLF.read_text(encoding="utf-8")) if FILLF.exists() else {}
def shot(name, title):
    f = IRD / "screenshots" / f"{name}.png"; sha = hashlib.sha1(f.read_bytes()).hexdigest()
    if FILL.get(name, {}).get("sha1") != sha: FILL[name] = {"sha1": sha, "fill": fill(f)}
    keep = min(1.0, max(0.35, FILL[name]["fill"] + 0.03))  # the empty page background below the content is cut off
    pic = d.add_paragraph(); pic.paragraph_format.keep_with_next = True
    shape = pic.add_run().add_picture(str(f), width=Inches(5.2))
    if keep < 0.97:
        shape.height = int(shape.height * keep)
        blip = shape._inline.graphic.graphicData.pic.blipFill
        rect = OxmlElement("a:srcRect"); rect.set("b", str(int((1 - keep) * 100000))); blip.insert(1, rect)
    who = CAPTIONS[name]
    P(f"{name.split('-')[0]}: {title} " + ("(before signing in)" if who == "signed out" else f"(screen as the {who})"), italic=True, center=True)

SULIMHA_HEAD = "[Letterhead: Sulimha Durbar, Sulimha-16, Pimbahal, Patan, Nepal. PAN/VAT 108826304]"
PRODUCER_HEAD = f"{PRODUCER}, {PRODUCER_ADDR}. PAN {PRODUCER_PAN}"
DG = "To,\nThe Director General\nInland Revenue Department\nLazimpat, Kathmandu"
TO_OFFICE = f"To,\nThe Chief Tax Administrator\n{OFFICE}"
def letter_head(subject, head=SULIMHA_HEAD, to=DG):
    P(head); P(f"Date: {DATE}"); P(to); P(f"Subject: {subject}"); P("Dear Sir/Madam,")
def keep_tail():  # Build 8: the enclosures (or the last paragraph) stay on the page of the signature
    ps = d.paragraphs; k = j = len(ps) - 1
    while j > 0 and re.match(r"\d+\.  ", ps[j].text): j -= 1
    for p in (ps[j:k + 1] if j < k and ps[j].text == "Enclosures:" else ps[k:]): p.paragraph_format.keep_with_next = True
def sign_block():
    keep_tail()
    P(f"Yours faithfully,\n\n______________________  [signature]\nName: {SIGNER}     Designation: {DESIG}\nPAN/VAT: 108826304     Date: {DATE}     [office stamp]")
def producer_sign():
    keep_tail()
    P(f"Yours faithfully,\n\n______________________  [signature]\nName: {PRODUCER} (producer of SulimhaDesk)\nPAN: {PRODUCER_PAN}     Date: {DATE}")

SCOPE = D("This submission covers Sulimha Durbar's hotel billing and books: room and extras tax invoices, counter sales, credit notes, "
          "payment receipts, guest statements and the hotel registers. The café and the barista school in the same building are "
          "currently billed under Legendary House Cafe & Barista Coffee School (LHC, PAN 194139113, not VAT registered) with the same "
          f"software; the café is to be moved under Sulimha's PAN and VAT on {CAFE_DATE}, and LHC keeps only the barista school, "
          "which is not running. Before that date IRD will receive a notice of change with the café samples.")
NO_ABBR = C("No abbreviated tax invoice is requested for the hotel: every hotel invoice is a full tax invoice with the buyer's name.",
            "test:hotel2a.test.ts > lists every Sulimha invoice and credit note, separate from LHC's, with an Excel and a PDF", "doc:docs/help/tax-invoice.md > buyer")
SERVER_HOURS = D("The server is switched on at about 07:00 and off at about 23:00 Nepal time: SulimhaDesk can be reached from 07:00 to "
                 "23:00. Neither the hotel nor the café bills at night; if night billing is ever needed, the server stays on.")
BACKUP_TIMES = C("The database is backed up twice a day, at 14:00 and 22:00 Nepal time (08:15 and 16:15 UTC), while the server is on.",
                 "doc:docs/help/backups.md > at 14:00 and 22:00 Nepal time", "code:scripts/server/backups.sh > 15 16 * * *")

# ════════════════════ front matter: each pack its own title page and checklist ════════════════════
PREPARED = ("Prepared 3 Poush 2083 (18 December 2026); refreshed 12 Poush 2083 (27 December 2026) from the code at database "
            f"migration {MIG}.")  # the bracket note is in owner-fill-in.md (the owner's checklist), never printed
SAME_CLAIMS = ("Both packs (the producer's listing and Sulimha Durbar's permission) are built in one run from the same statements "
               ": the parts they share are word for word the same.")
COUNTS = (f"Counts used throughout: the procedure has {NROWS} rows in Appendix B; for the hotel and Sulimha's books {COUNT['HAVE']} are met in full, "
          f"{COUNT['PARTLY']} in part, {COUNT['GAP']} not yet, and {COUNT['N/A']} do not apply. The database has {NTABLES} tables.")
SHARED_ROWS = [
    ["0d", "Notice of the server's location and hours, and IRD's access (procedure 7 क)", "Sulimha Durbar signs and stamps"],
    ["2", "Technical and system documentation", "Fill in the bracketed server details"],
    ["3", "User manual (English), with the task guides", "Sign and stamp every page"],
    ["4", "Sample bills and reports (hotel)", "Print the sample files and attach"],
    ["A", "Appendix A: database table list", "None"],
    ["B", "Appendix B: the procedure, clause by clause, with this software's status", "None"]]

part("front-producer")
P(); d.add_heading("SulimhaDesk", 0)
P("Pack 1 of 2: listing of the software (Schedule 1), for the Inland Revenue Department", bold=True)
P(f"Applicant (producer, Schedule 1): {PRODUCER}, PAN {PRODUCER_PAN}, {PRODUCER_ADDR}, who owns SulimhaDesk and its source code")
P("To: The Director General, Inland Revenue Department, Lazimpat, Kathmandu")
P(f"First user of the software: {SULIMHA}. PAN/VAT 108826304, {VATCERT}. It applies separately to its own tax office for "
  "permission to bill from the listed software (Schedule 3).")
P(TEST, italic=True)
P(f"Software release: {ABOUT}.")
P(PREPARED + " " + SAME_CLAIMS, italic=True)
table(["Part", "Contents", "Owner action"], [
    ["-", "Checklist: what to sign, attach and send", "Read first"],
    ["Cover 1", "Schedule 1 listing: the producer to the Director General", "The producer signs and sends"],
    ["0a", "Schedule 1: listing letter", "The producer signs"]] + SHARED_ROWS, [0.8, 4.0, 2.0], gap=False)

part("check-producer")
H1("Checklist: the producer's listing (Schedule 1)")
P(f"This pack is the producer's application to list SulimhaDesk. {PRODUCER} files it with the Director General first; Sulimha "
  "Durbar's own permission filing (Schedule 3) follows once the software is listed.")
table(["Step", "What to do", "Who"], [
    ["1", "Complete every item still open in square brackets", PRODUCER],
    ["2", "Sign Part 0a (listing letter)", f"{PRODUCER} (producer)"],
    ["3", "Have Part 0d (the server notice) signed and stamped on Sulimha Durbar's letterhead", "Sulimha Durbar"],
    ["4", "Sign and stamp the bottom of every page of Part 3 (user manual)", "As the footer asks"],
    ["5", "Print the sample files of Part 4 and put them behind its page", PRODUCER],
    ["6", "Attach the copies listed below", PRODUCER],
    ["7", "Send Cover 1, Part 0a, Parts 0d, 2, 3, 4 and the appendices, with the attachments, to the Director General, "
          "Inland Revenue Department, Lazimpat", PRODUCER],
    ["8", "When IRD lists the software, give its date and reference to Sulimha Durbar for its permission letter, and sign "
          "the producer's consent (Schedule 2) in Sulimha Durbar's pack", PRODUCER]], [0.5, 4.8, 1.5])
P("Attachments with this pack", bold=True).paragraph_format.keep_with_next = True
numbered(["Copy of the producer's PAN certificate [attach]", "Copy of the producer's tax clearance certificate [attach]"])
P("Part 0d is also in Sulimha Durbar's filing, because procedure 7 क (1) asks for the server's location to be notified to the "
  "Department and to the office.")
P(COUNTS, italic=True)

part("front-sulimha")
P(); d.add_heading("SulimhaDesk", 0)
P("Pack 2 of 2: permission to issue bills from the listed software (Schedule 3)", bold=True)
P(f"Applicant (user, Schedule 3): {SULIMHA}. PAN/VAT 108826304, {VATCERT}")
P(f"To: The Chief Tax Administrator, {OFFICE}")
P(f"Producer of the software: {PRODUCER}, PAN {PRODUCER_PAN}, {PRODUCER_ADDR}, who owns SulimhaDesk and its source code; the "
  f"software is listed by the Inland Revenue Department on {LISTING}.")
P(TEST, italic=True)
P("Related business (not the applicant): Legendary House Cafe & Barista Coffee School (LHC), Sulimha Durbar, Patan. PAN 194139113, not VAT registered")
P(f"Software release: {ABOUT}.")
P(PREPARED + " " + SAME_CLAIMS, italic=True)
table(["Part", "Contents", "Owner action"], [
    ["-", "Checklist: what to sign, attach and send", "Read first"],
    ["Cover 2", "Schedule 3 permission: Sulimha Durbar to its tax office", "Sign, stamp and send after the listing"],
    ["0b", "Schedule 3: permission letter", "Print on Sulimha's letterhead, sign and stamp"],
    ["0c", "Schedule 2: the producer's consent letter", "The producer signs"],
    SHARED_ROWS[0],
    ["1", "Self-declaration and guarantee letter", "Print on Sulimha's letterhead, sign and stamp"]] + SHARED_ROWS[1:], [0.8, 4.0, 2.0], gap=False)

part("check-sulimha")
H1("Checklist: Sulimha Durbar's permission (Schedule 3)")
P("This pack is Sulimha Durbar's application to its own tax office for permission to issue its bills from SulimhaDesk. It is "
  f"sent after the producer's listing (Schedule 1) is granted, so that Part 0b can name the listing.")
table(["Step", "What to do", "Who"], [
    ["1", f"Wait for the listing; complete its date and reference, {LISTING}, and every other item still open in square brackets",
          "The owner"],
    ["2", "Print Part 0b (permission letter) and Part 1 (self-declaration) on Sulimha's letterhead; sign and stamp them", "Sulimha Durbar"],
    ["3", "Have Part 0c (the producer's consent) signed", f"{PRODUCER} (producer)"],
    ["4", "Sign and stamp Part 0d (the server notice)", "Sulimha Durbar"],
    ["5", "Sign and stamp the bottom of every page of Part 3 (user manual)", "Sulimha Durbar"],
    ["6", "Prepare the attachments listed below", "Sulimha Durbar"],
    ["7", f"Send Cover 2, Parts 0b, 0c, 0d, 1, 2, 3, 4 and the appendices, with the attachments, to {OFFICE}", "Sulimha Durbar"],
    ["8", f"Before the café moves under Sulimha's PAN ({CAFE_DATE}): a notice of change with the café samples, to the tax office", "Sulimha Durbar"],
    ["9", "Before the server moves or its hours change: a new Part 0d, to the Department and the tax office", "Sulimha Durbar"]], [0.5, 4.8, 1.5])
P("Attachments with this pack", bold=True).paragraph_format.keep_with_next = True
numbered([f"Copy of the PAN/VAT registration certificate, {VATCERT} [attach]",
          f"Two pen drives, each with the sample files of Part 4 and the sample invoices in Excel {PEN}",
          "The sample bills and reports of Part 4, printed",
          "CBMS test-server report: to follow when IRD gives the test server"])
P("Part 0d is also in the producer's listing filing, because procedure 7 क (1) asks for the server's location to be notified to "
  "the Department and to the office.")
P(COUNTS, italic=True)

part("cover1")
H1("Cover 1: Schedule 1 listing")
P(f"From: {PRODUCER}, producer of SulimhaDesk. PAN {PRODUCER_PAN}. {PRODUCER_ADDR}")
P("To: The Director General, Inland Revenue Department, Lazimpat, Kathmandu")
P('Subject: Listing of the billing software "SulimhaDesk 1.0" (Schedule 1)', bold=True)
P("Contents, in this order:")
numbered(["Part 0a: listing letter (Schedule 1)", "Part 0d: notice of the server's location and hours, and IRD's access",
          "Part 2: technical and system documentation", "Part 3: user manual", "Part 4: sample bills and reports",
          "Appendices A and B", "Copy of the producer's PAN certificate [attach]", "Copy of the producer's tax clearance certificate [attach]"])

part("cover2")
H1("Cover 2: Schedule 3 permission")
P("From: Sulimha Durbar, Sulimha-16, Pimbahal, Patan. PAN/VAT 108826304")
P(f"To: The Chief Tax Administrator, {OFFICE}")
P('Subject: Permission to issue bills from the listed software "SulimhaDesk" (Schedule 3)', bold=True)
P("Contents, in this order:")
numbered(["Part 0b: permission letter (Schedule 3)", "Part 0c: the producer's consent (Schedule 2), signed by the producer",
          "Part 0d: notice of the server's location and hours, and IRD's access", "Part 1: self-declaration and guarantee",
          "Part 2: technical and system documentation", "Part 3: user manual", "Part 4: sample bills and reports (printed)",
          "Appendices A and B",
          f"Copy of the PAN/VAT registration certificate, {VATCERT} [attach]",
          f"Two pen drives, each with the sample files of Part 4 and the sample invoices in Excel {PEN}",
          "CBMS test-server report: to follow when IRD gives the test server"])

# ════════════════════ Part 0 ════════════════════
part("0a")
H1("Part 0a: Listing letter (Schedule 1)")
letter_head('Application for listing of the billing software "SulimhaDesk 1.0" (Schedule 1)', head=PRODUCER_HEAD)
P(f"I, {PRODUCER} (PAN {PRODUCER_PAN}), of {PRODUCER_ADDR}, am the producer of the billing and accounting software \"SulimhaDesk\" "
  "and own it and its source code. I apply for the listing of SulimhaDesk 1.0 under the Electronic Billing Procedure, with the "
  "details of Schedule 1 in the attached notice of the server (Part 0d), technical documentation (Part 2), user manual (Part 3) "
  "and samples (Part 4).")
P(f"Software release: {ABOUT}. {RELREF}")
P(D("The software is made for its first user, Sulimha Durbar (PAN/VAT 108826304), which applies separately to its own tax office "
    "for permission to issue bills from it (Schedule 3). It is not offered for sale.") + " " + D(RELATION))
P(f"The software meets {COUNT['HAVE']} of the procedure's {NROWS} rows in full and {COUNT['PARTLY']} in part; {COUNT['GAP']} are not met "
  f"yet and {COUNT['N/A']} do not apply. Appendix B lists every row with what is still open and who acts on it.")
P(CBMS)
P("Enclosures:")
numbered(["Notice of the server's location and hours, and IRD's access (Part 0d)", "Technical and system documentation (Part 2)",
          "User manual (Part 3)", "Sample bills and reports of the hotel (Part 4)",
          "Copy of the producer's PAN certificate [attach]", "Copy of the producer's tax clearance certificate [attach]"])
producer_sign()

part("0b")
H1("Part 0b: Permission letter (Schedule 3)")
letter_head('Application for permission to issue bills from the listed software "SulimhaDesk" (Schedule 3)', to=TO_OFFICE)
P('Sulimha Durbar (PAN/VAT 108826304) applies for permission to issue its bills from the billing software "SulimhaDesk", produced by '
  f"{PRODUCER} (PAN {PRODUCER_PAN}) and listed by the Inland Revenue Department on {LISTING}.")
P(f"Software release: {ABOUT}. {RELREF}")
P(TEST)
P(D(f"Invoice series from the date of IRD's permission: {SERIES}."))
P(SCOPE)
P(NO_ABBR)
P(CBMS)
P("Enclosures:")
numbered(["Self-declaration and guarantee (Part 1)", "Technical and system documentation (Part 2)", "User manual (Part 3)",
          "Sample bills and reports of the hotel (Part 4), printed", "The producer's consent (Part 0c)",
          "Notice of the server's location and hours, and IRD's access (Part 0d)",
          f"Copy of the PAN/VAT registration certificate, {VATCERT} [attach]",
          f"Two pen drives with the sample files and the sample invoices in Excel {PEN}",
          "CBMS test-server report: to follow when IRD gives the test server"])
sign_block()

part("0c")
H1("Part 0c: Producer's consent (Schedule 2)")
letter_head('Consent for Sulimha Durbar to use the billing software "SulimhaDesk" (Schedule 2)', head=PRODUCER_HEAD, to=TO_OFFICE)
P(D(f'I, {PRODUCER} (PAN {PRODUCER_PAN}), the producer of the billing software "SulimhaDesk 1.0", consent to Sulimha Durbar '
    "(PAN/VAT 108826304) using it to issue its bills. I will not change how it numbers, stores or prints bills without notifying "
    "the Inland Revenue Department first, and I will give IRD access to it for inspection."))
producer_sign()

part("0d")
H1("Part 0d: Notice of the server's location and hours, and IRD's access (procedure 7 क)")
letter_head('Notice of the location of the central server of "SulimhaDesk" and of the access of the Department and the office', to=DG + f"\nand\n{OFFICE}")
P(D(f"Sulimha Durbar (PAN/VAT 108826304) gives notice, under section 7 क of the Electronic Billing Procedure, of where the central "
    f"server of its billing software SulimhaDesk is kept, when it runs, and how the Department and the office reach it."))
rich(("Where. ", True), (D(f"The server is the owner's own computer at {SERVER_ADDR}, in Nepal. It holds the database and the program "
     "that issues the bills; no other server holds Sulimha's billing records. The screens are served from Vercel and the backup "
     "copies are kept on Google Drive (Part 2.1). The Department and the office will be told before the server moves.") + " " +
     O(f"It is a desktop PC at the reception desk (Part 2.5). {ACCESS}") + " " + O(DBDISK, "switch:wal_archive_on"), False))
rich(("Hours. ", True), (SERVER_HOURS + " " + O(SCHED, "switch:server_schedule_confirmed") + " " + O(SHUTDOWN), False))
rich(("Power and internet. ", True), (O(POWER) + " Internet: " + O(INTERNET), False))
rich(("Backups. ", True), (BACKUP_TIMES + " " + C("Each backup is checked and copied to Google Drive; a failed backup emails the owner at once.",
     "doc:docs/help/backups.md > is checked", "doc:docs/help/backups.md > A failed backup emails the admin") + " " + C(DRIVE, "switch:drive_copies_encrypted"), False))
rich(("Access for the Department and the office. ", True), (C(
     f"IRD officers sign in at {IRD_ADDR} with a read-only IRD officer login, which Sulimha's admin creates on the Users screen with an "
     "optional last day; after that day the sign-in is refused.",
     "test:irdRole.test.ts > role ird with an optional last day", "test:irdRole.test.ts > after it the sign-in is refused", "shot:3.6-users-ird-create") + " " + C(
     "The login opens Sulimha's Sales register, its Master bill (Schedule 5), the Corrected and cancelled report and its audit trail, "
     "with their Excel and PDF downloads, the Data export (Excel and XML) and the Help; it cannot issue, change, print or void anything, "
     "and sees nothing of the café, LHC's books, staff, payroll, stock, settings, users or backups.",
     "test:irdRole.test.ts > the three registers and Sulimha's audit trail", "test:irdRole.test.ts > downloads only its four reports",
     "test:irdRole.test.ts > the Data export: the list of sets and an export", "test:irdRole.test.ts > every other API route is refused",
     "test:irdRole.test.ts > refuses writes and everything else", "shot:3.6-ird-sales-register") + " " + C(
     "Every sign-in of the login, every refused sign-in and every export is written to the audit log and shows in Sulimha's audit trail.",
     "test:irdRole.test.ts > a sign-in and a failed one are in the audit log", "test:irdRole.test.ts > shows the IRD login's sign-ins and exports",
     "shot:3.6-audit-trail-ird-sign-in") + " " + C(IRDLOGIN, "switch:ird_login_created_for_dept"), False))
rich(("Inspection. ", True), (D("IRD may inspect the server, the software and the records at any time during those hours, and Sulimha "
     "Durbar will give the documents, equipment and technical staff the inspection needs (procedure 9 ख, 9 ग). The administrator "
     "and a second person who can restart the server are named in Part 2.5."), False))
sign_block()

# ════════════════════ Part 1 ════════════════════
part("1")
H1("Part 1: Self-declaration and guarantee letter")
letter_head('Self-declaration and guarantee for the billing and accounting software "SulimhaDesk"')
P(f'I, {SIGNER}, {DESIG} of Sulimha Durbar (PAN/VAT 108826304), declare and guarantee the following about the billing and '
  f'accounting software "SulimhaDesk" (release as shown on its login page and in Settings > About: {ABOUT}). {RELREF} I declare:')
numbered([
    D(f"SulimhaDesk and its source code are owned by {PRODUCER} (PAN {PRODUCER_PAN}), who developed it and is its producer (Schedule 1); "
      "the producer is that person, not Sulimha Durbar. Sulimha Durbar is its user, with the related business Legendary House Cafe & "
      "Barista Coffee School (PAN 194139113). It is not licensed, sold, rented or offered to any other person or business.") + " " +
    O27("Legendary House Cafe & Barista Coffee School has the same owner as Sulimha Durbar.") + " " + D(RELATION),
    C("No screen or function of the software edits or deletes an issued hotel invoice, credit note or receipt, or a journal entry.",
      "test:hotel2a.test.ts > the database refuses changing or deleting invoices, lines, credit notes, folio lines and the print log",
      "test:gl.test.ts > the database itself refuses edits, deletes, unbalanced entries and header lines") + " " +
    C("A hotel invoice is corrected only by a credit note with its own number; a payment only by a void with a reason, which keeps the "
      "original record.", "test:hotel2a.test.ts > a payment only ever changes by being voided",
      "test:hotel2a.test.ts > only the admin or the accountant; a part credit of one night") + " " +
    C(f"The database itself refuses UPDATE and DELETE on these records, the journal, the audit log and the print logs ({len(INSERT_ONLY + VOID_ONLY + STATUS_ONLY)} "
      f"tables in all, listed in Part 2.3), keeps the old row of every change on {len(HISTORY)} tables with the user and the time, and refuses "
      f"TRUNCATE on {len(TRUNC)} tables.", "doc:docs/ird/schema-overview.md > Database protection",
      "test:ledgerHistory.test.ts > 29 tables with history, 32 guards", "test:rowHistory.test.ts > every tracked table: an update keeps the old and the new row") + " " +
    C(APPROLE, "switch:app_role_on_production", "test:dbProtectionPg.test.ts > as sulimhadesk_app every way round the protection is refused") + " " +
    C("Sulimha's books in the software start on 1 Magh 2083 (15 January 2027). From then each hotel invoice and each credit note posts one "
      "journal entry, and payments and settlements post theirs. Invoices issued before the software's go-live date, and credit notes on "
      "them, are tests and are not posted; paper invoices and purchase bills are kept in the VAT books and are not posted. A posted entry "
      "is never changed: it is corrected by a reversing entry and, where needed, a new entry.",
      "test:gl.test.ts > a reversal mirrors the entry once", "doc:CLAUDE.md > They start on **1 Magh 2083 (2027-01-15)**",
      "test:sulimhaTestInvoices.test.ts > test invoices and paper invoices post nothing, the money does",
      "test:sulimhaTestInvoices.test.ts > from the go-live date invoices post; a credit note on a test invoice still does not",
      "doc:CLAUDE.md > Nothing posts to Sulimha's ledger in this build") + " " +
    C("A guest's name or booking channel after an invoice is issued, opening balances and a drawer day's opening cash are changed by "
      "the admin only, with a required reason, written to the audit log; an issued invoice keeps the name it was issued in.",
      "test:hotelBookingEdit.test.ts > after a bill: reception is refused, the admin needs a reason", "test:gl.test.ts > fill from the app, type and change with a log"),
    C("Every hotel tax invoice, credit note and receipt carries a unique, gap-free number from its own series (SD-TI-, SD-CN-, SD-RC-; "
      "invoices before 11 December 2026 are SD-), taken inside the same database transaction as the document, so a refused or failed "
      "bill uses no number.", "test:hotel2a.test.ts > a night without a rate cannot be invoiced, and the refusal takes no number",
      "test:hotel2a.test.ts > from the VAT date: SD-TI-2083/84-00001") + " " +
    C("A reprint is made by the admin only, with a reason, and is marked \"Copy of Original (n)\" with a running copy number.",
      "test:hotel2a.test.ts > a reprint is the admin's, with a reason, numbered 1, 2", "test:hotelDocs.test.ts > a credit-noted invoice reprinted as Copy of Original (2)") + " " +
    C("An invoice credited in full prints \"CANCELLED BY CREDIT NOTE\" with the note numbers.",
      "test:hotelDocs.test.ts > a partial credit is not cancelled; credit notes covering the total are") + " " +
    C("Every print and reprint is written to an insert-only print log; logins, voids of hotel payments, reprints, renames, channel changes, month reopens, "
      "setting and access changes are written to the insert-only audit log.", "test:irdPack1202.test.ts > records logins and failed logins",
      "code:artifacts/api-server/src/routes/hotelFolio.ts > hotel_payment_voided",
      "test:irdPack1202.test.ts > lists reprints with their copy number", "test:monthClose.test.ts > only the admin reopens the month, with a reason (logged)",
      "test:pageAccess.test.ts > every change is in the audit log"),
    O("Records, the yearly archive and the backups are kept for at least six years from the end of the fiscal year they belong to, "
      "longer if the Department notifies; the software deletes nothing (procedure 6 ख).",
      "law:Income Tax Act 2058 s.81(2) > five years from the end of the income year", "law:VAT Rules 2053 rule 23(7) > six years") + " " +
    D("They are backed up twice a day, and will be produced to the IRD on request in readable (PDF) and Excel or XML form."),
    D("IRD access (procedure 7 क): a read-only IRD officer login, described in Part 0d. ") + C(IRDLOGIN, "switch:ird_login_created_for_dept"),
    TEST,
    D("The statements in the attached technical documentation, user manual and samples are true of the software at the release named above."),
])
P("If any of this is found to be untrue, I accept the consequences under the prevailing law.")
sign_block()

# ════════════════════ Part 2 ════════════════════
part("2")
H1("Part 2: Technical and system documentation")
H2("2.1 System architecture")
P(C("This is a cloud-based system under section 7 of the procedure: staff open the software in a browser, and bills are issued and "
    "kept on one central server.", "doc:docs/ird/procedure-compliance.md > ### Section 7: cloud-based computing (it applies") + " " +
  C("The screens are static files served by Vercel (outside Nepal; they hold no business data).", "doc:docs/ird/configuration.md > Vercel") + " " +
  D(f"Every rule and every record is on the owner's own server at {SERVER_ADDR}, in one PostgreSQL database.") + " " +
  C("Requests reach it through a Cloudflare tunnel, and Cloudflare ends the https connection, so requests and answers pass through its "
    "network decrypted.", "doc:docs/ird/procedure-compliance.md > ### i. The real topology") + " " +
  C(f"Backup copies are kept on the owner's Google Drive, stored outside Nepal. {DRIVE}", "switch:drive_copies_encrypted", "doc:docs/help/backups.md > Google Drive") + " " +
  D("IRD will be told before the server moves (Part 0d)."))
d.add_paragraph().add_run().add_picture(str(IRD / "architecture.png"), width=Inches(6.5))
P("Figure 1: System architecture", italic=True, center=True)
table(["Layer", "What it is", "Where it runs"], [
    ["Screens", "SulimhaDesk web app in React (TypeScript), opened in a browser; static files only, no data", "Vercel"],
    ["Server (API)", "Express 5 (Node.js, TypeScript): all rules, numbering, posting and printing", f"Owner's server, {SERVER_ADDR}, under pm2"],
    ["Public link", "api.sulimhadurbar.com, a Cloudflare tunnel, https only", "Cloudflare"],
    ["Database", f"PostgreSQL through Drizzle; schema changes are numbered migrations (001 to {MIG})", "Same server"],
    ["Email", "Daily summary and alerts", "Resend"],
    ["Outside reads", "NRB exchange rates daily; booking platforms' room calendars (iCal) every 15 minutes", "Server, outgoing https only"]],
    [1.2, 3.6, 2.0])
P(C("Every request carries a signed login token. The server checks the user's role against a list of pages and actions on every call, "
    "so hiding a button is never the only protection.", "test:accessMatrix.test.ts > every route refuses exactly the roles it refused before the grid"))
P(C("The screens load each page's code when it is first opened, and the Excel and PDF libraries only when an export runs; a "
    "device still on an older build after a release reloads the page once. The server's answers did not change for this, so "
    "an older screen keeps working against a newer server.", "doc:docs/speed-audit.md > **1. Pages load on first use**",
    "doc:CLAUDE.md > A page file missing after a deploy reloads the page once", "doc:CLAUDE.md > a new web works against the older API"))
P("Cloud services and what data each sees", bold=True).paragraph_format.keep_with_next = True
table(["Service", "Used for", "What it sees", "What it keeps"], [
    ["Vercel", "Serving the screens", "Requests for the app's files from staff browsers; no business data", "The app's code only"],
    ["Cloudflare", "The https tunnel to the server", "All API traffic: Cloudflare ends the https connection, so every request and answer passes through its network decrypted", "No records"],
    ["Resend", "Sending emails", "The daily summary (sales totals) and alerts sent to the owner", "The sent emails"],
    ["Google Drive (owner's account)", "Off-site backup copy", "The database dumps and the uploaded files (" + ("encrypted since 22 December 2026; earlier copies are not" if STATUS["drive_copies_encrypted"] else "not encrypted yet") + ")" + (", and the hourly log archive copies (encrypted since 28 December 2026; an earlier unencrypted copy is kept)" if STATUS["wal_archive_on"] else ""), "Every dump"],
    ["Nepal Rastra Bank", "USD exchange rate", "Nothing is sent; the rate is read", "Nothing"],
    ["Booking platforms", "Room calendars (iCal)", "Each room's link shows its booked nights as \"Not available\", no guest data", "The calendar they read"]],
    [1.4, 1.5, 2.4, 1.5])
P(D("No data-centre (hosting or co-location) agreement is needed: the API and the database run on the owner's own server. No cloud "
    "service above keeps accounting records apart from the backup copies on the owner's Google Drive, which are outside Nepal."))

H2("2.2 Database overview")
P(C(f"{NTABLES} tables, generated from a database built from the code with all migrations 001 to {MIG}.", f"doc:docs/ird/schema-overview.md > (all migrations to {MIG})", f"doc:docs/ird/schema-overview.md > {NTABLES} tables.") + " " +
  C("Schema changes are numbered SQL migrations that the owner runs on the server after a backup; they never run by themselves.", "doc:CLAUDE.md > Migrations are NOT automatic") + " " +
  O27(f"Every migration 001 to {MIG} is run on the production server and on the demo copy (27 December 2026).") +
  " The complete list with every column, key and purpose is the attached file schema-overview; Appendix A gives each table, its purpose and its database protection.")

H2("2.3 How financial data is protected")
bullets([
    C("The journal is append-only, enforced by a database trigger; a second trigger refuses an unbalanced entry. A correction is a reversal plus a new entry.",
      "test:gl.test.ts > the database itself refuses edits, deletes, unbalanced entries and header lines", "test:gl.test.ts > a reversal mirrors the entry once"),
    C(f"These {len(INSERT_ONLY)} tables refuse UPDATE and DELETE in the database itself: {', '.join(INSERT_ONLY)}. On {len(VOID_ONLY)} only the "
      f"void fields may change, once, from active to void: {', '.join(VOID_ONLY)}. On {len(STATUS_ONLY)} a status may only move forward: "
      f"{', '.join(STATUS_ONLY)}.", "doc:docs/ird/schema-overview.md > Database protection", "test:hotel2a.test.ts > the database refuses changing or deleting invoices",
      "test:rowHistory.test.ts > row_history itself refuses update, delete and truncate"),
    C(f"History of every change: an UPDATE or DELETE on any of these {len(HISTORY)} tables writes the old row (and the new one) to "
      f"row_history, with the time and the user of the change: {', '.join(HISTORY)}. Nothing is refused by it, and row_history itself "
      "cannot be changed.", "mig:056_row_history.sql", "mig:059_ledger_history.sql",
      "test:rowHistory.test.ts > every tracked table: an update keeps the old and the new row, a delete the old row, each with the user of the transaction",
      "test:ledgerHistory.test.ts > adds history and the TRUNCATE guard to the three ledger tables") + " " +
    O27(f"On the production server and on the demo copy the check of these triggers gives {len(HISTORY)} tables with history and "
        f"{len(TRUNC)} TRUNCATE guards (27 December 2026)."),
    C(f"TRUNCATE (emptying a table at once) is refused by a trigger, for every user, on {len(TRUNC)} tables: the documents, the payments, "
      "the journal, the audit and print logs, the number series, row_history and the ledger masters.", "mig:057_truncate_guard.sql", "mig:059_ledger_history.sql",
      "test:rowHistory.test.ts > is refused on every protected table", "test:ledgerHistory.test.ts > TRUNCATE is refused on each"),
    C(f"{len(NON_TAX)} more tables carry the same guards but are not tax records (who may do what in the app, how it was used, the accountant's dated choices, and questions staff ask the admin), so "
      f"these counts leave them out; Appendix A shows their guards: {', '.join(sorted(NON_TAX))}.",
      "doc:docs/ird/non-tax-tables.json > not tax records", "test:ledgerHistory.test.ts > 29 tables with history, 32 guards"),
    C("A booking with a folio line, an invoice or a payment is never deleted (a database trigger). Rates and channel room codes are "
      "deactivated, not deleted; only the admin removes one for good, with a reason, kept in the history and the audit log.",
      "test:rowHistory.test.ts > a booking with a folio line, an invoice or a payment is never deleted",
      "test:rowHistory.test.ts > only the admin removes one for good with a reason", "test:rowHistory.test.ts > channel mapping: deactivate"),
    C(APPROLE + " A database superuser can still switch triggers off; PostgreSQL has no setting against it, so the superuser is used "
      "only by the owner for backups, migrations and restore tests.", "switch:app_role_on_production",
      "test:dbProtectionPg.test.ts > for the record: what a table owner and a superuser can still do"),
    C("The app role's grant function holds the list of protected tables it keeps to their allowed "
      "changes: 29 today, those above and the guarded tables that are not tax records. A test fails when a table the schema marks "
      "protected is missing from it.", "test:appRoleList.test.ts > the protected-table count the docs give is the one the function prints",
      "test:appRoleList.test.ts > every insert-only table is in insert_only", "doc:docs/ird/db-role.md > The count today is **29**"),
    C("Invoice, credit note and receipt numbers come from gap-free series, taken in the same transaction as the document, and each number "
      "has a unique index. Reprints are admin only, with a reason, and numbered \"Copy of Original (n)\".",
      "test:hotel2a.test.ts > the refusal takes no number", "test:hotel2a.test.ts > numbered 1, 2, ... even at the same moment"),
    C("A hotel invoice is never edited, cancelled or deleted; a mistake is corrected by a credit note, whole or by line, issued by the "
      "accountant or the admin, never for more than is left on the invoice. A reprint of an invoice credited in full prints "
      "\"CANCELLED BY CREDIT NOTE\" with the note numbers. A counter sale's credit note refunds the money at once.",
      "test:hotel2a.test.ts > only the admin or the accountant; a part credit of one night; never more than is left",
      "test:hotelDocs.test.ts > credit notes covering the total are", "test:hotelCounter.test.ts > credit notes refund at once"),
    C("After an invoice is issued, only the admin corrects a guest's name or the booking channel, with a reason; the change is written "
      "to the audit log and the booking history, and the invoice keeps the name it was issued in.",
      "test:hotelBookingEdit.test.ts > the issued invoice keeps the old name", "test:hotelBookingEdit.test.ts > reception moves a booking to another OTA"),
    C("A closed month cannot take new postings until the admin reopens it, with a reason; every reopening is written to the audit log.",
      "test:monthClose.test.ts > after the close a late edit dated in the month is refused", "test:monthClose.test.ts > only the admin reopens the month, with a reason (logged)"),
    C("Salary data is seen only by the admin and the accountant, unless the admin gives another role the Payroll page.",
      "test:payroll7.test.ts > other roles never see payroll", "code:artifacts/api-server/src/lib/access.ts > Payroll: employees, payslips, payments"),
    C("The admin sets which pages each role may open or change (Users > Page access); every change is written to the audit log.",
      "test:pageAccess.test.ts > every change is in the audit log"),
    C(WAL, "switch:wal_archive_on", "doc:docs/ird/backup-now.md > ## 5. The log archive"),
    C("These protections are tested with every change, and on a real PostgreSQL 18 database as well as the test database "
      "(pnpm test:pg): the whole test suite passed there, as the API's own role, before this release.",
      "doc:docs/ird/real-postgres-tests.md > **1241 passed, 2 skipped, 0 failed**", "test:dbProtectionPg.test.ts > as sulimhadesk_app every way round the protection is refused"),
    D("Not in this submission: the café's own tables (bills, café credit notes and receipts) are protected by the application, not yet by "
      "database triggers, and a paid café bill cancelled from the Order Log gets no credit note (Part 3.4); the triggers and that credit "
      "note are to be added before the café moves under Sulimha's PAN and VAT."),
])

H2("2.4 Backup and recovery")
table(["Item", "Setting"], [
    ["Database backup", C("Twice a day, at 14:00 and 22:00 Nepal time (08:15 and 16:15 UTC), a compressed pg_dump of the whole database, checked readable by pg_restore before it counts",
                          "code:scripts/server/backups.sh > pg_restore", "doc:docs/help/backups.md > at 14:00 and 22:00 Nepal time")],
    ["Kept on the server", C("The newest 28 dumps (14 days)", "code:scripts/server/backups.sh > 28")],
    ["Copy kept elsewhere", C("Google Drive, copied after every run (copy, never sync: every dump stays), checked by size. " + DRIVE, "code:scripts/server/backups.sh > rclone copy", "switch:drive_copies_encrypted")],
    ["If a backup fails", C("An email to the owner at once; the Owner page shows the backup as old after 26 hours", "doc:docs/help/backups.md > more than 26 hours old")],
    ["Back up now", C("The admin presses Back up now or Fiscal-year archive on the Owner page (Backups card); the accountant sees the card without the buttons. "
                      "The app only writes a request; the server's own backup runs it. A fiscal-year archive is also kept in its own folder, on the server and on Drive, and is never deleted. "
                      "Each request is written to the audit log; a second is refused while one waits or runs. ",
                      "test:backups.test.ts > access: only the admin requests; the admin and the accountant see the status",
                      "test:backups.test.ts > a fiscal-year request carries the FY label", "test:backups.test.ts > a second is refused while it waits; an audit line",
                      "shot:3.5-owner-backups", "shot:3.5-owner-backups-accountant") + C(WATCHER, "switch:backup_watcher_on_production")],
    ["Log archive", C(WAL, "switch:wal_archive_on")],
    ["Uploaded files", D("Receipt pictures and event screenshots are copied to Google Drive with each backup (copy, never sync) and checked.") + " " +
     O27("The copy was installed on 15 December 2026, with 2 files; it is encrypted since 22 December 2026, as the dumps are.")],
    ["Backup checked by", O(f"{PRODUCER}, the administrator, or {PRIV['second_name']}") + ". " +
     C("An automatic restore rehearsal was set up on 28 Dec 2026, first scheduled run 2 Jan 2027 (Saturdays, 10:15): it restores the "
       "newest encrypted Drive backup into a scratch database, times it, checks the key tables' row counts against live, drops the "
       "copy and logs the result; a failure is emailed. Run once by hand on 28 Dec 2026, it passed",  # say "every week" only after two scheduled runs pass
       "owner:2026-12-28", "code:scripts/server/rehearsal.sh > weekly)")],
    ["Recovery target", D("Back in service within 30 minutes. At most the bills since the last backup are lost: with backups at 14:00 and 22:00 and the server off from 23:00 to 07:00, that is at most 8 hours of opening time")],
    ["Restore test on record", C("Test copy: dump of the seeded demo restored into an empty database in 1.8 s, every trigger back and TRUNCATE refused in the copy", "doc:docs/ird/procedure-compliance.md > restored with `pg_restore --no-owner` into an empty database in 1.8 s") + ". " + C("Server timing, the weekly rehearsal run by hand, 28 Dec 2026, PASS: the encrypted Drive copy of the live database (cafenexus_20261228_1546.dump, 2.5 MB) took 5 s to download and 9 s to restore, 17 s in all; the six key tables restored non-empty and none above live; the scratch database dropped", "owner:2026-12-28")]],
    [1.8, 5.0])
numbered(["Stop the server (pm2 stop).", "Restore the latest good backup into a fresh PostgreSQL database.",
          "Start the server against it and check the health page.",
          "Compare the day's totals with the printed day-end reports. Bills are issued any other way (for example on paper) only "
          "with the tax office's prior approval (procedure section 8 ख), and are then entered as the office approved.",
          "Record the incident with the time lost."])

H2("2.5 Server and devices")
table(["Item", "Detail"], [
    ["Server machine", O(MACHINE) + " " + O(DBDISK, "switch:wal_archive_on")],
    ["Versions", O(VERSIONS)],
    ["Location", O(SERVER_ADDR[0].upper() + SERVER_ADDR[1:] + ". " + ACCESS)],
    ["Hours", "07:00 to 23:00 Nepal time (Part 0d). " + O(SCHED, "switch:server_schedule_confirmed") + " " + O(SHUTDOWN)],
    ["Power", O(POWER)],
    ["Internet", O(INTERNET)],
    ["Staff devices", O(DEVICES)],
    ["Printers", O(PRINTERS)],
    ["Administrator", O(ADMIN)],
    ["Database role of the API", APPROLE]], [1.8, 5.0])

H2("2.6 Configuration summary")
P("Settings are kept in the server's environment file; only their names are listed here, never their values. The full list is the "
  "attached file configuration.")
table(["Part", "Runs on", "Settings (names)"], [
    ["Screens", "Vercel, built from the GitHub main branch", "VITE_API_BASE (the API address), VITE_LAN_API_BASE (optional)"],
    ["API", "Owner's server, pm2 process cafe-nexus-api, port 3000",
     "DATABASE_URL, PORT, SESSION_SECRET, NODE_ENV, LOG_LEVEL, ALLOWED_ORIGINS, PUBLIC_API_URL, CAFE_WIFI_IPS, UPLOAD_DIR, RESEND_API_KEY, "
     "RESEND_FROM_EMAIL, ADMIN_ALERT_EMAIL, BACKUP_STAMP_PATH, BACKUP_REQUEST_DIR, OWNER_STALE_DAYS, FX_JOB, ICAL_JOB, CLOUDINARY_* (optional)"],
    ["Database", "The same server", "Database cafenexus"],
    ["Backups and health", "The same server, cron", "The backup script at 08:15 and 16:15 UTC; the Back up now request check every minute; the health check every 5 minutes"]], [1.2, 2.2, 3.4])
numbered(["The tested commit is pushed to GitHub.",
          "Database changes first: the owner takes a backup and runs each new numbered migration on the server by hand.",
          "On the server, the deploy script pulls the code, installs the locked packages, builds the API, restarts it under pm2 and waits for the health check.",
          "Vercel builds and publishes the screens from the main branch."])
P(C("Health check: https://api.sulimhadurbar.com/api/healthz answers only when the API runs and reaches the database. The server calls it "
    "every 5 minutes; after two failures in a row it restarts the API once and logs it.", "doc:docs/ird/configuration.md > after two failures in a row"))

H2("2.7 What this software does not do (today)")
bullets([
    CBMS,
    C("Schedule 8: nothing is sent to a payment operator for the VAT refund on electronic payments; the Master bill's VAT_Refund_Amount "
      "is 0 and its Transaction Id holds the payment references typed at the desk.", "mig:055_ird_master_bill_payment.sql > VAT_Refund_Amount",
      "doc:docs/ird/procedure-compliance.md > | 6 त |"),
    NO_ABBR,
    C("Sulimha's VAT books are kept, but nothing in them is posted to Sulimha's ledger yet (a later build): the purchase bills, the "
      "Purchase Register and the VAT return are VAT books only.", "code:artifacts/api-server/src/routes/sulimhaPurchases.ts > Not posted to Sulimha's ledger",
      T+"nothing posts: no journal entry for Sulimha at all"),
    C("The purchase book has no column for VAT that cannot be claimed (a purchase not for the business): such a line is in the purchase's "
      "total only. Units and quantities are filled only where the bill's line has them, and a bill of more than one line shows \"विविध सामान\" "
      "(several items) in the description, as on the sales book.", "doc:docs/ird/upload-templates.md > What the purchase file cannot fill",
      T+"the upload file of Poush: the template's headings"),
    C("The IRD officer login cannot print or reprint: a print writes the print log, and reprints are the admin's.", "test:irdRole.test.ts > refuses writes and everything else"),
])

# ════════════════════ Part 3 ════════════════════
part("3")
H1("Part 3: User manual")
P("Sign and stamp the bottom of every page by hand (the footer has the lines). The login, Users and Page access screens "
  "(3.1), 3.5 and 3.6 were taken on the demo copy, which holds only fictional data; the other screens of 3.1 to 3.4 on a test copy, "
  "with real customer details masked. Screens that showed only an empty list are left out, and each picture is cut below its content. Each shows the role named under it. "
  "The screens were taken from 3 to 18 December 2026; what was added later (Disable on Users, the task guides and Ask admin in "
  "Help, the purchase-bill corrections) is described in words and not pictured.")
P(C(f"The same manual is inside the software: Help (top right of every page) opens on {NGUIDES} task guides (3.8), and the "
    "manual of 3.5 is under Help > Technical documents.", G+"are there: one file each", "code:artifacts/lhc-cafe/src/pages/help.tsx > Technical documents",
    "test:helpTopics.test.ts > every topic file is listed once", "shot:3.5-help", "shot:3.5-help-filter"))
H2("3.1 Signing in and roles")
P(C("Each person has their own username and password (at least 8 characters). The admin creates logins in Users and gives each a role: "
    "admin, accountant, supervisor, staff, head chef, head barista, reception, housekeeping or IRD officer (read only).",
    "test:irdRole.test.ts > role ird with an optional last day", "doc:docs/help/signing-in.md > IRD officer") + " " +
  C("What a role may open or change is set by the admin in Users > Page access, as bundles of pages with View or Edit level; some rules "
    "are fixed in the software and cannot be switched: voids, credit notes, cancelling a paid bill, month close and reopen, the VAT "
    "switches, reprints, and the IRD officer's reach. Reversing a journal entry, the Payroll page and cost and profit figures are "
    "permissions the admin may give to a role.", "code:artifacts/api-server/src/lib/access.ts > Credit notes, voids and reversals, cancelling or moving an invoice, cancelling a paid bill",
    "test:accessStage3.test.ts > reverse a journal entry: its own action", "test:accessStage3.test.ts > cost figures follow See costs on the page",
    "test:accessMatrix.test.ts > every route refuses exactly the roles",
    "test:irdRole.test.ts > also routes the grid would open") + " " +
  C("Changing or resetting a password signs the person out of every device; five wrong passwords lock a login for 15 minutes.",
    "doc:docs/help/signing-in.md > signed out on every device", "test:irdRole.test.ts > five wrong passwords lock the login for 15 minutes") + " " +
  C("The admin may also make roles with the café's own names (Users > Roles): such a role opens exactly the pages its bundles give, "
    "never the fixed rules above, and a role switched off is refused at sign-in and on the next request.",
    "test:customRoles.test.ts > opens the pages its bundles give, nothing else, and nothing from the locked list",
    "test:customRoles.test.ts > a switched-off role's login is refused with its own message"))
P(C("The admin disables a login with Users > Disable when a person leaves or must not use the software for a time: it cannot sign "
    "in, and its open sessions stop at their next request; its role, password and every record of it stay. Enable lets it sign in "
    "again with the same password, and an old session never comes back. The admin cannot disable their own login or the last "
    "enabled admin. Who disabled or enabled whom, and when, is written to the audit log.",
    U+"the routes are the admin's (fixed in code)", U+"a disabled login cannot sign in, its session stops at the next request, and nothing else changes",
    U+"Enable lets it sign in again with the same password; the old session stays stopped", U+"refusals: your own login, the last enabled admin",
    U+"the activity log records who disabled whom and when", "mig:078_user_disable.sql > disabled_at") + " " +
  C("Every change made in the software also writes one line in plain words to an insert-only activity log, which the admin reads "
    "in Users > Activity (\"Who did what\").", "test:activityLog.test.ts > success writes one 'done' line with the route's sentence",
    "test:activityLog.test.ts > no UPDATE, DELETE or TRUNCATE; INSERT and SELECT work"))
P(f"The login page and Settings > About show the release: {ABOUT}.")
for n, t in [("3.1-login", "Login, with the release line"), ("3.1-users", "Users"), ("3.1-page-access", "Page access"), ("3.1-settings-about", "Settings, About")]: shot(n, t)

H2("3.2 Hotel (Sulimha Durbar)")
rich(("Layout. ", True), ("The Hotel page has four sections with their tabs underneath: Front desk (Today, Rooms, Bookings, Housekeeping, "
     "Guests), Money (Cash & counter sales, Receivables, Commissions), Books (Accounts, Registers) and Setup (Settings, Exchange rate). "
     "Each person sees only the tabs their role may open. Today is the home screen: Arrivals, In house, Departures, Bills to issue and Unpaid.", False))
rich(("Bookings and Guests. ", True), ("Bookings has a Calendar and a List; Guests has In house, Past stays and All guests. Bookings and "
     "walk-ins are created, moved, re-dated and cancelled here. " + C("Check-in needs the room Ready and the main guest's ID (type and number) "
     "for every guest; children need none.", "test:hotel2a.test.ts > every main guest needs an ID type and number") + " " +
     C("A guest's name typed wrong, or the booking channel, is corrected on the booking; once an invoice is issued only the admin may do it, "
       "with a reason, and the change is written to the audit log and the booking history. The issued invoice keeps the name it was issued in.",
       "test:hotelBookingEdit.test.ts > after a bill: reception is refused, the admin needs a reason"), False))
rich(("The Bills panel. ", True), ("Each stay has one Bills panel (from Rooms, Bookings or the stay): the Room bill, the Extras bill and "
     "the Café bills, each with its number and state, Issue and Print or Reprint. One main button names the next step (Add extras, Issue "
     "room bill, Issue extras bill, Take payment, Check out). Print all prints the issued bills one after another, each in its own print "
     "window, and every print is logged on its own bill. Café bills are LHC's, shown here for the guest, and never on Sulimha's invoice.", False))
rich(("Room and extras invoices. ", True), (C("The room invoice holds the room nights only; room prices include 13% VAT (VAT = amount × "
     "13/113). Extras go on their own extras invoice in the same series; the desk chooses \"Add 13% VAT on top\" (the default) or \"These "
     "amounts already include 13% VAT\".", "test:hotel2a.test.ts > VAT inside the final rate is amount x 13/113") + " " +
     C("Check-out needs every night and extra invoiced and nothing owed; no one checks out with a balance: it is paid, or the admin first "
       "records it as owed by a named company, agency or payer.", "test:hotelSettle.test.ts > no one checks out with a balance"), False))
rich(("Guest statement. ", True), (C("Lists the room, extras and café bills with their sellers and totals, and prints \"NOT A TAX INVOICE\".",
     "test:hotelDocs.test.ts > lists the room, extras and café bills with their sellers"), False))
rich(("Counter sales. ", True), ("Money > Cash & counter sales: a tax invoice without a booking, for people who are not guests. It is "
     "paid in full at the sale (cash, Sulimha's card machines or QR), and the invoice is the receipt.", False))
rich(("Payments, receipts and credit notes. ", True), ("Payments are cash, Sulimha Nabil or HBL card machine, Nabil or HBL QR, bank "
     "transfer (with the receiving bank), OTA collect or agency credit; each gets a receipt SD-RC-. " +
     C("Only the admin voids a payment, with a reason. Credit notes SD-CN- (the accountant or the admin) correct an invoice in whole or by "
       "line; a counter sale's credit note refunds the money at once.", "test:hotel2a.test.ts > reception cannot discount, reverse, keep a deposit, credit, reprint, void",
       "test:hotelCounter.test.ts > credit notes refund at once"), False))
rich(("USD. ", True), ("A foreign guest can be quoted in USD at the Nepal Rastra Bank selling rate of the invoice date (Setup > Exchange "
     "rate, read daily; the accountant enters a missing day with a reason). Invoices always show NPR, with the USD amount and rate as information.", False))
rich(("VAT and numbers. ", True), ("Until IRD's permission every number below is a test document, not an official tax invoice. "
     "Sulimha's VAT is on from 11 December 2026 (Hotel > Settings, admin only). Invoices before that day are SD-2083/84-00001 onward; "
     "from it, tax invoices are SD-TI-2083/84-00001 onward, credit notes SD-CN-, receipts SD-RC-, each series without gaps. Reprints are "
     "the admin's, with a reason, and print \"Copy of Original (n)\". " + D(f"Invoice series from the date of IRD's permission: {SERIES}."), False))
rich(("Registers. ", True), (C("Books > Registers has the Sales register (the Sales Book), the Master bill (IRD, Schedule 5), Corrected and "
     "cancelled, Payments by mode, Deposits held, Platform receivables and the Commission register, each for a range of dates, in Excel and PDF.",
     "doc:docs/help/registers.md > ## The other tabs", "shot:3.2-hotel-registers") + " " +
     C("The Master bill has the 20 attributes of Schedule 5 in IRD's order and names, one row per invoice and one per credit note, each credit "
       "note directly after its invoice.", "test:hotelExtras.test.ts > has the 20 attributes in Schedule 5's order",
       "test:hotelExtras.test.ts > each credit note directly after its invoice") + " " +
     C("Four of its columns stay open until CBMS and Schedule 8 are connected: Sync with IRD reads \"Not sent\", Is_realtime reads false, "
       "VAT_Refund_Amount is 0, and Transaction Id holds the payment references typed at the desk.", "mig:055_ird_master_bill_payment.sql > 'Not sent'::text",
       "mig:055_ird_master_bill_payment.sql > false                                                                AS \"Is_realtime\"",
       "mig:055_ird_master_bill_payment.sql > 0::numeric(12,2)                                                     AS \"VAT_Refund_Amount\"",
       "mig:055_ird_master_bill_payment.sql > p.refs") + " " +
     C("Corrected and cancelled lists four kinds of correction in the dates, with who, when and why: credit notes issued, payments voided, "
       "guest names corrected and a booking's channel changed.", "doc:docs/help/registers.md > ## Corrected and cancelled",
       "test:hotelExtras.test.ts > the corrected-and-cancelled report lists the credit notes with who and why"), False))
rich(("IRD upload files (DRAFT). ", True), (C("IRD's sales book and purchase book upload templates (sheets \"Nepali SB\" and \"Nepali PB\") "
     "are kept with the software's documents. They are a public copy and are not verified: they count as unverified until the owner's own download "
     "from the Taxpayer Portal has been compared with them. Until then the sales book upload file for a month is marked DRAFT and is not "
     "to be uploaded.", "test:irdUpload.test.ts > our sales upload headings are the saved sales template's, cell for cell",
     "code:artifacts/api-server/src/lib/reports/irdTemplates.ts > UPLOAD_DRAFT = true") + " " +
     C("The purchase book upload file follows the purchase template's 16 columns cell for cell, with the same DRAFT label; a month with no "
       "purchases gives the headings only.", T+"the template's headings, BS dates as text, the import's notice number, negative debit note; Magh is the headings only"), False))
rich(("Purchases and the VAT return (Sulimha). ", True), (C("Hotel > Accounts > Purchases: each purchase bill is entered as printed, from Sulimha's "
     "VAT registration (23 Mangsir 2083): the supplier, PAN (required on a VAT bill), bill number and date, and per line the description, "
     "quantity and unit, the kind (goods, services, capital asset, exempt, VAT not claimable), the value and the VAT; an import gives its "
     "customs notice number. The same bill from the same supplier is refused. A wrong bill is voided with a reason, never edited or deleted, "
     "and a void is a negative line in the month it is done; a purchase return is a debit note, a negative line.",
     T+"enters bills, an import and a debit note; refuses a duplicate", T+"a void is a negative line in the month it is done",
     T+"the database keeps them: lines never change, a bill only by its void", "mig:070_sulimha_purchases_vat_return.sql > sulimha_purchase_bills") + " " +
     C("A bill's VAT is claimed in its own BS month; when that month's return is filed, in the next open month, marked \"claimed late\". "
       "The Purchase Register lists the bills by date in IRD's purchase book columns, PDF and Excel.", T+"a filed month is read-only and a later bill of it is claimed late",
       T+"the Purchase Register lists the documents by date and the voids on their day") + " " +
     C("Accounts > VAT return shows one BS month: the sales book (paper invoices, and the app's invoices from the go-live date), the purchase "
       "book, output and input VAT, the credit carried forward and the VAT payable, and a check against both registers. The first month "
       "starts on the registration day. Until the go-live date is set it prints \"DRAFT: app invoices are test until IRD permission\".",
       T+"Mangsir starts on the registration day, is a DRAFT while the go-live date is not set") + " " +
     C("Filing records the day, IRD's acknowledgement number and the amount paid (the full payable), month by month in order, after the month "
       "has ended, by the admin or the accountant only; it posts nothing and the month becomes read-only. The IRD circular's checklist (sales "
       "book uploaded, purchase book uploaded, return filed) is ticked with the day, once each, and logged; a nil month says it still needs "
       "both books uploaded and the return filed.", T+"files in order, for the full payable", T+"the checklist: each item once, with its day, after the month; logged",
       T+"Magh is a nil month") + " " +
     C("A return filed after its due day also records the late fee, interest and penalty as the IRD portal shows them (the software "
       "does not calculate them), with the day paid and the payment reference; the amount paid must equal the VAT payable plus those, "
       "which are shown apart from the VAT and are never in the sales or purchase book or the IRD upload files, and nothing posts. A filing "
       "without them is exactly as before.", T+"refuses an amount paid that is not the sum", T+"files with the fees: shown apart from the VAT",
       T+"the return, the filings, the exports, the upload files and the stored figures", "mig:075_sulimha_vat_late_fees.sql > sulimha_vat_filings_paid_chk"), False))
rich(("Housekeeping, Receivables and Accounts. ", True), ("After check-out a room is Dirty; Start, Done and Ready move it through "
     "Cleaning and Cleaned to Ready, with who and when logged. Receivables lists what OTAs, agencies and named payers owe. Accounts: "
     "Sulimha's own books, which start on 1 Magh 2083. " + C("Accounts > Audit trail (the admin and the accountant, and the IRD officer) lists, "
     "for a range of days and optionally one user, every hotel invoice, credit note, receipt, print and reprint, payment void, booking event, "
     "guest rename and channel change, day reopen and month close, and every IRD sign-in and export, with who and when; it cannot be edited, "
     "and downloads as PDF and Excel under Sulimha's name and PAN/VAT number.", "test:hotel2a.test.ts > invoices, credit notes, payments, the void, prints and reprints and booking events",
     "test:irdRole.test.ts > shows the IRD login's sign-ins and exports", "shot:3.2-hotel-audit-trail"), False))
for n, t in [("3.2-hotel-today", "Hotel, Today"), ("3.2-hotel-rooms", "Rooms"), ("3.2-hotel-bookings-calendar", "Bookings, Calendar"),
             ("3.2-hotel-bookings-list", "Bookings, List"), ("3.2-hotel-guests", "Guests"), ("3.2-hotel-bills-panel", "The Bills panel of a stay"),
             ("3.2-hotel-counter-sales", "Cash & counter sales"), ("3.2-hotel-housekeeping", "Housekeeping"), ("3.2-hotel-receivables", "Receivables"),
             ("3.2-hotel-registers", "Registers"), ("3.2-hotel-audit-trail", "Accounts, Audit trail"), ("3.2-hotel-settings", "Settings"),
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
rich(("Accountant's choices. ", True), (C("Settings > Accountant's choices holds the accountant's dated choices: how many years "
     "records are kept for VAT and for income tax, the cash voucher limit, the VAT return's due day, where VAT that cannot be claimed "
     "goes, and the account for an old bill recorded only. The admin changes them and the accountant sees them; a change is a new "
     "row from its day and the old rows stay, so a closed day or a filed month keeps the value it had.",
     "test:accountingChoices.test.ts > 074 seeds the six choices once", "test:accountingChoices.test.ts > the admin and the accountant see them; others are refused; only the admin changes them",
     "test:accountingChoices.test.ts > a change is a new row from today; an unchanged value adds none; the old rows stay"), False))
rich(("Expenses and payroll. ", True), ("Expenses with category, payment and bill. Payroll (admin and accountant): employees, salary "
     "rows, monthly runs, payslips, advances and payments. A mistyped salary row is corrected by the admin (\"Correct\", with a reason, "
     "written to the audit log) only while no approved payroll used it; otherwise a new salary is set from a later date and the difference "
     "paid as arrears.", False))
rich(("School. ", True), ("Students can be searched by name, phone or invoice number; the student's detail has \"Record payment\", which opens the receipt "
     "for that fee invoice.", False))
for n, t in [("3.3-accounting-post-a-day", "Accounting, Post a day"), 
             ("3.3-accounting-taxes-vat", "Accounting, Taxes and the VAT switch"), ("3.3-accounting-journals", "Accounting, Journals"),
             ("3.3-receivables", "Receivables"), ("3.3-receivables-settled", "Receivables, the Settled folder"), ("3.3-reports", "Reports"),
             ("3.3-reports-audit-trail", "Reports, Audit trail"), ("3.3-cash-drawer", "Cash drawer"), ("3.3-expenses", "Expenses"),
             ("3.3-payroll-employees", "Payroll, Employees")]: shot(n, t)

H2("3.4 Other modules (currently under LHC; to move under Sulimha)")
rich(("POS and Active Orders. ", True), ("Pick a table or take-away, add items, send to the kitchen or bar, add a customer, discount, "
     "note or payment, and close the bill. Each bill gets the next invoice number. Removing an item after it was sent needs a reason "
     "(admin, supervisor or head barista); cancelling a whole kitchen ticket is the admin's. " +
     C("Cancelling a paid café bill from the Order Log needs a reason. Today it makes no credit note: the bill keeps its number and is "
       "marked cancelled, and the software records the correction, the refund and an audit line.",
       "code:artifacts/api-server/src/routes/orders.ts > Say why this paid bill is cancelled.",
       "test:ownerRequests1213.test.ts > a supervisor cancels today's paid bill (reason, refund from the drawer)",
       "doc:docs/cancellation-report.md > **Café: paid bill, Order Log > Cancel bill** | **No.**") + " " +
     C("A credit invoice cancelled from Receivables gets a credit note with its own number (CN-), a reason and a reference to the invoice.",
       "test:guests3f.test.ts > Cancel invoice and an item-wise credit note (and its void)",
       "doc:docs/cancellation-report.md > **Café: credit invoice (Receivables), cancel, move or by item** | Yes, CN-") + " " +
     D("A credit note for every cancelled paid café bill is a requirement before the café moves under Sulimha's PAN and VAT: "
       "the café does not move until it is built."), False))
rich(("Order Log. ", True), ("All past bills with filters; open one to see its items, corrections and print history.", False))
rich(("Menu, Inventory, Suppliers and Settlements. ", True), ("Menu items, categories and recipes; stock, waste and equipment; suppliers "
     "with purchase bills, payments, returns (debit notes) and aging; card and QR money matched to the bank.", False))
rich(("Purchase bills since 18 December 2026. ", True), (C("An ingredient may have a buying pack (packets, boxes, crates): a line "
     "typed in packs is stored in the ingredient's own unit, and a line whose cost per unit is twice or half the last cost is stopped "
     "until it is confirmed.", "test:buyingPacks.test.ts > 3 packets x 4 pcs: 12 pcs to stock", "test:buyingPacks.test.ts > the mismatch check: 1 packet typed as 1 pc stops the line") + " " +
     C("A bill adds to stock at once only from a role that approves purchases for that department; anyone else's becomes a request. "
       "A bill dated before today either adds to stock or is only recorded (the stock was already counted), which moves no stock.",
       "test:build19StockApproval.test.ts > a role without it posting a bill gets a request, not stock",
       "test:build19StockApproval.test.ts > changes no stock, no cost, no last purchase and writes no Stock Log row") + " " +
     C("An ingredient that anything uses is never deleted: it is hidden, and can be shown again. Waste on receiving (a percent, or "
       "per piece) is kept apart, and only the usable quantity goes to stock.", "test:build20IngredientWaste.test.ts > an ingredient with history answers 409 with what uses it, never a 500",
       "test:build20IngredientWaste.test.ts > a hidden ingredient leaves the lists", "test:build20IngredientWaste.test.ts > percent: the bill keeps 5000 g") + " " +
     C("A saved bill or cash voucher is corrected in place only by the admin (Correct bill), with a reason, while its day is open, its "
       "VAT month not filed and no payment or debit note is against it; the bill as it was and as it became is kept in an insert-only "
       "history with who, when and why. Items left off a bill are added as their own row linked to it (Add missing items), and the "
       "paper total must match.", BC+"only the admin holds Correct purchase bills; a reason is required",
       BC+"a payment allocated to the bill blocks a correction", BC+"a debit note against the bill blocks it", BC+"a filed VAT month: refused the same way",
       BC+"the history table insert-only with row history and no TRUNCATE", BC+"the paper total must match"), False))
rich(("School, Staff, Loyalty and the Owner page. ", True), ("Courses, batches, admissions and fees; attendance and shifts; loyalty "
     "members and points; the Owner page with each role's sections.", False))
P("Guests can also order from the table QR page on the café Wi-Fi, members earn loyalty rewards, and events rewards give a free item for a tagged post.")
for n, t in [("3.4-pos", "POS"), ("3.4-active-orders", "Active orders"), ("3.4-order-log", "Order log"), ("3.4-menu", "Menu"),
             ("3.4-inventory", "Inventory"), ("3.4-suppliers", "Suppliers"),
             ("3.4-settlements", "Settlements"), ("3.4-staff", "Staff"), ("3.4-loyalty", "Loyalty"),
             ("3.4-owner", "Owner page")]: shot(n, t)

H2("3.5 Help, backups and data export")
rich(("Help. ", True), (C("Help (top right) opens on the task guides (3.8); its Technical documents tab has the manual: one topic per task (signing in, bookings and check-in, the bills, "
     "charges, payments, the tax invoice and its two copies, counter sales, credit notes, reprints, day and month close, the registers, the "
     "audit trail, backups, exporting data, when the server is down, who to call). A filter finds every topic that mentions a word; "
     "Print these topics prints them.", "test:helpTopics.test.ts > covers the topics of the brief", "doc:docs/help/topics.json > \"slug\": \"contacts\"",
     "shot:3.5-help", "shot:3.5-help-topic-credit-notes", "shot:3.5-help-filter"), False))
rich(("Ask admin. ", True), (C("Every login but the IRD officer can ask the admin a question from any page (Ask admin, at the top), "
     "or from a page it may not open (Ask admin for access). The question keeps who asked, the role, the page, the words and the "
     "time; the admin answers on Questions to the admin, and the asker sees only their own questions. An answer is words only: it "
     "never changes what a role may do, and a changed answer keeps the old one in its history. A phone number is refused, so no "
     "customer or guest data goes in.", K+"every login but the IRD officer asks", K+"a person sees only their own questions",
     K+"answering with access words, or extra fields, changes no role", K+"changing the answer keeps the old one in the history",
     K+"refused without words or with a phone number"), False))
rich(("Backups. ", True), (C("The Owner page's Backups card shows the last backup's time and size and the last result. The admin has Back up "
     "now and Fiscal-year archive; the accountant sees the card without the buttons.", "test:backups.test.ts > access: only the admin requests",
     "shot:3.5-owner-backups", "shot:3.5-owner-backups-accountant") + " " + C(WATCHER, "switch:backup_watcher_on_production"), False))
rich(("Data export. ", True), (C("Data export (admin, accountant and the IRD officer) exports, for a range of dates of at most 400 days, Sulimha's "
     "hotel invoices with lines, credit notes with lines, payments, the print log, the audit log, the Master bill, Corrected and cancelled, "
     "and Sulimha's journal entries, each as Excel or XML (the Master bill and Corrected and cancelled also as PDF).",
     "test:dataExport.test.ts > has the eight sets the procedure lists", "test:dataExport.test.ts > needs both dates, in order, at most the cap",
     "test:hotelCounter.test.ts > every set exports as Excel and XML with exactly its listed columns", "shot:3.5-data-export") + " " +
     C("Passwords, tokens and guest ID numbers are never exported, and every export is written to the audit log with who, which set, "
       "the dates and the number of rows.", "test:dataExport.test.ts > no set has a column named like password, token, secret, hash or id_no",
       "test:hotelCounter.test.ts > one audit line per export: who, which set, the range, the rows"), False))
for n, t in [("3.5-help", "Help, the manual (now under Technical documents)"), ("3.5-help-topic-credit-notes", "Help, the credit notes topic"),
             ("3.5-help-filter", "Help, the manual filtered on \"reprint\""),
             ("3.5-owner-backups", "Owner page, the Backups card"), ("3.5-owner-backups-accountant", "Owner page, the Backups card without the buttons"),
             ("3.5-data-export", "Data export")]: shot(n, t)

H2("3.6 An IRD officer's access")
P(C("The admin creates the login in Users > Add User, with the role \"IRD officer\" and an optional last day; the Users list shows the role "
    "and the last day, or Expired. After the last day (Nepal time) the sign-in is refused and an open session ends.",
    "test:irdRole.test.ts > the list shows the role and the day; a past or broken day is refused",
    "test:irdRole.test.ts > after it the sign-in is refused and a live session ends", "shot:3.6-users-ird-create"))
P(C("The officer's menu has Hotel and Data export, and Help. Hotel opens on Books > Registers with four tabs: Sales register, Master bill "
    "(IRD), Corrected and cancelled, and Audit trail, each with its Excel and PDF.", "shot:3.6-ird-sales-register",
    "test:irdRole.test.ts > the three registers and Sulimha's audit trail", "test:irdRole.test.ts > downloads only its four reports") + " " +
  C("Guest ID numbers are never shown to the officer.", "test:irdRole.test.ts > never shows a guest's ID number to an IRD login") + " " +
  C("The officer cannot issue, change, print, reprint or void anything, cannot change a password, and reaches nothing of the café, LHC's "
    "books, staff, payroll, stock, settings, users or backups.", "test:irdRole.test.ts > every other API route is refused",
    "test:irdRole.test.ts > refuses writes and everything else"))
P(C("Every sign-in, refused sign-in and export of the officer is in the audit log and in Sulimha's audit trail. Five wrong passwords lock "
    "the login for 15 minutes, as for everyone.", "test:irdRole.test.ts > a sign-in and a failed one are in the audit log",
    "test:irdRole.test.ts > five wrong passwords lock the login for 15 minutes", "shot:3.6-audit-trail-ird-sign-in"))
for n, t in [("3.6-users-ird-create", "Users, adding an IRD officer with a last day (not saved)"),
             ("3.6-ird-sales-register", "The IRD officer's menu and the Sales register"),
             ("3.6-audit-trail-ird-sign-in", "Sulimha's audit trail with the officer's sign-ins")]: shot(n, t)

H2("3.7 If the software is unreachable")
P(C(sw("cbms_connected", "If IRD's CBMS cannot be reached, billing continues: each bill waits in the software's outbox and is sent when the link is back.",
       "There is no CBMS link yet (Part 2.7). Once it is built, a bill that cannot reach CBMS waits in an outbox and is sent when the link is back; nothing is renumbered."),
    "switch:cbms_connected"))
P(D("If the SulimhaDesk server cannot be reached, no bill is issued until it is back (Part 2.4). Numbers are given only by the server, "
    "so nothing is renumbered. Issuing bills any other way needs the tax office's prior approval (procedure section 8 ख). Report "
    f"problems to {ADMIN}."))

H2("3.8 Task guides")
P(C(f"Help opens on {NGUIDES} task guides, one for each task staff do, in {len(GUIDE_AREAS)} areas in the order staff use them. Each "
    "guide names who it is for and the permission it needs, gives numbered steps of one action each and says what can go wrong; "
    "at the top it tells the reader whether they can do the task, whether it goes for approval, or whom to ask. A search finds "
    "a guide from the words staff use, Nepali too. Every button, field and message a guide names is checked against the code.",
    G+"are there: one file each", G+"each has its header and its parts", G+"one step is one action", G+"Help lists the areas in the order staff use them",
    G+"the search finds each guide first from five things staff say, Nepali too", G+"every button, field and message it names is in the code",
    "code:artifacts/lhc-cafe/src/lib/guideSearch.ts > export const AREA_ORDER"))
table(["Area", "Guides"], [[a, "; ".join(GUIDES[a])] for a in GUIDE_AREAS], [1.6, 5.2], size=9)

# ════════════════════ Part 4 ════════════════════
part("4")
H1("Part 4: Sample bills and reports")
P("Samples 1 to 12 were made on a test copy of the database (the server's backup of 14 December 2026, migrations to 053) with test "
  "data: buyers and guests are named \"Sample ...\". Samples 13 to 23 were made on the demo copy (its own database, fictional buyers) "
  "in the Schedule 6 format, and every page carries \"SAMPLE – NOT A TAX DOCUMENT\"; where they overlap, 13 to 23 replace 1 to 12. "
  "Print each file and attach it behind this page. How each file was made is recorded in a log, available on request.")
table(["#", "Sample", "File"], [
    ["1", "Room tax invoice", "1-hotel-room-tax-invoice-SD-TI-2083-84-00008.pdf"],
    ["2a", "Extras tax invoice, 13% VAT added on top", "2a-hotel-extras-tax-invoice-vat-on-top-SD-TI-2083-84-00009.pdf"],
    ["2b", "Extras tax invoice, amounts already include 13% VAT", "2b-hotel-extras-tax-invoice-vat-included-SD-TI-2083-84-00011.pdf"],
    ["3", "Counter sale tax invoice (no booking)", "3-counter-sale-tax-invoice-SD-TI-2083-84-00012.pdf"],
    ["4", "Reprint (lists the credit note; made before the label became \"Copy of Original (n)\", see 14)", "4-reprint-SD-TI-2083-84-00008-copy-1.pdf"],
    ["4b", "Reprint of an invoice credited in full: CANCELLED BY CREDIT NOTE SD-CN-2083/84-00003", "4b-reprint-fully-credited-SD-TI-2083-84-00010-copy-1.pdf"],
    ["5", "Credit note", "5-hotel-credit-note-SD-CN-2083-84-00002.pdf"],
    ["6", "Payment receipt", "6-payment-receipt-SD-RC-2083-84-00009.pdf"],
    ["7", "Guest statement (NOT A TAX INVOICE)", "7-guest-statement-booking-56.pdf"],
    ["8", "Hotel sales register with VAT, PDF and Excel", "8-hotel-sales-register.pdf, 8-hotel-sales-register.xlsx"],
    ["9", "VAT sales register / VAT return", "The sales register (8, 17) carries the VAT columns; the VAT return is sample 23"],
    ["10", "Payments by mode; deposits held", "10a-payments-by-mode.pdf, 10b-deposits-held.pdf"],
    ["11", "Sulimha audit trail, PDF and Excel", "11-sulimha-audit-trail.pdf, 11-sulimha-audit-trail.xlsx"],
    ["12", "Sample invoices in Excel (20 tax invoices and 2 credit notes)", "12-sample-invoices-and-credit-notes.xlsx"],
    ["13", "An original printed as two copies: \"Tax Invoice\" (buyer) and \"Invoice\" (seller), with S.No, method of payment, transaction and issue dates", "demo/01-tax-invoice-original-two-copies-SD-TI-2083-84-00010.pdf"],
    ["14", "Copy of Original (1) and Copy of Original (2)", "demo/02-copy-of-original-1-SD-TI-2083-84-00010.pdf, demo/03-copy-of-original-2-SD-TI-2083-84-00010.pdf"],
    ["15", "A credit invoice (method of payment: Credit); an extras invoice with a discount line; a counter sale", "demo/04-, demo/05-, demo/06-"],
    ["16", "A cancelled bill (CANCELLED BY CREDIT NOTE) and the two credit notes", "demo/07-, demo/08a-, demo/08b-"],
    ["17", "Sales Book (Details of Sales) with Export sales and Discount columns, PDF and Excel; the audit trail", "demo/09-sales-book-details-of-sales.pdf and .xlsx, demo/10-audit-trail.pdf"],
    ["18", "The 20 sample invoices with their lines, in Excel (for the pen drive)", "demo/sample-invoices.xlsx"],
    ["19", "Master bill (Schedule 5), PDF and Excel", "demo/11-master-bill-schedule-5.pdf and .xlsx"],
    ["20", "Corrected and cancelled, PDF and Excel", "demo/12-corrected-and-cancelled.pdf and .xlsx"],
    ["21", "Data export: the audit log (Excel), hotel invoices with lines and the Master bill (XML)", "demo/13-data-export-audit-log.xlsx, demo/13-data-export-hotel-invoices-with-lines.xml, demo/13-data-export-master-bill.xml"],
    ["22", "Purchase Register (IRD's purchase book columns): a VAT bill, a PAN bill, an import, a debit note and a void, PDF and Excel", "demo/14-purchase-register.pdf and .xlsx"],
    ["23", "VAT return for one month (DRAFT: the go-live date is not set), PDF and Excel", "demo/15-vat-return-2083-09.pdf and .xlsx"]], [0.4, 3.4, 3.0])
P(SCOPE)
P(NO_ABBR)

# ════════════════════ Appendices ════════════════════
part("A")
H1("Appendix A: SulimhaDesk database: table list")
P(f"{NTABLES} tables. Database protection: \"yes\" refuses UPDATE and DELETE; \"void flag only\" and \"status only\" allow just that change; "
  "\"history kept\" writes every change to row_history; \"TRUNCATE refused\" refuses emptying the table.", italic=True)
rows = []
for line in (IRD / "schema-overview.md").read_text(encoding="utf-8").splitlines():
    if line.startswith("| ["):
        cells = [c.strip() for c in line.strip("|").split("|")]
        rows.append([cells[0].split("]")[0].lstrip("["), cells[1], cells[2]])
table(["Table", "Purpose", "Database protection"], rows, [2.0, 3.4, 1.4], size=8.5)

def plain(s): return nohash(re.sub(r"\*\*|`|<br>", " ", re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", s)).replace("  ", " ").strip())
def open_part(r):
    if r["hotel"] in ("HAVE", "N/A") and r["cafe"] in ("", "HAVE", "N/A"): return "-"
    m = re.search(r"(?:\*\*)?(Still PARTLY|Still open|Not met|Still GAP)[:.]?(?:\*\*)?:?\s*(.+)", r["proof"])
    text = plain(m.group(2)) if m else plain(r["proof"])
    who = plain(r["input"])
    return f"{text} Next: {who}" if who and who != "None" else text
part("B")
H1("Appendix B: The procedure, clause by clause")
# officer edition (owner, 2026-12-27): clause, requirement, status and a plain explanation (docs/ird/appendix-b-officer.json); the
# internal columns this table used to print (proof, café, what is open and who acts) go to docs/ird/appendix-b-internal.md
WORD = {"HAVE": "met", "PARTLY": "partly", "GAP": "not yet", "N/A": "not applicable"}
OFFICER = json.loads((IRD / "appendix-b-officer.json").read_text(encoding="utf-8"))["rows"]
assert [o["clause"] for o in OFFICER] == [r["clause"] for r in ROWS], "appendix-b-officer.json must list the audit's clauses in order"
FACTS = {"guarded": len(INSERT_ONLY + VOID_ONLY + STATUS_ONLY), "history": len(HISTORY), "truncate": len(TRUNC)}
P(f"The software checked against the Electronic Billing Procedure, clause by clause ({NROWS} rows). Status for the hotel and "
  f"Sulimha's books: met {COUNT['HAVE']}, partly {COUNT['PARTLY']}, not yet {COUNT['GAP']}, not applicable {COUNT['N/A']}. "
  "A row that is met in part or not yet says what is still open.", italic=True)
table(["Clause", "Requirement", "Status", "Explanation"],
      [[r["clause"], plain(r["req"]), WORD[r["hotel"]], O["explanation"].format(**FACTS)] for r, O in zip(ROWS, OFFICER)],
      [0.8, 2.3, 0.75, 3.0], size=8.5)
(IRD / "appendix-b-internal.md").write_text("\n".join([
    "# Appendix B, internal notes (not printed)", "",
    "Written by scripts/ird/build_pack.py from docs/ird/procedure-compliance.md (Task 1). These are the columns the printed "
    "Appendix B carried until 2026-12-27: the café's status, what is still open and who acts next, with the build, task and file "
    "references. The printed packs now carry the officer edition (docs/ird/appendix-b-officer.json). Nothing here is lost: the "
    "full proof of each row stays in procedure-compliance.md.", "",
    f"Counts: HAVE {COUNT['HAVE']}, PARTLY {COUNT['PARTLY']}, GAP {COUNT['GAP']}, N/A {COUNT['N/A']} ({NROWS} rows).", "",
    "| Clause | Requirement | Hotel | Café | What is open, and next |", "|---|---|---|---|---|"] +
    [f"| {r['clause']} | {plain(r['req'])} | {r['hotel']} | {r['cafe']} | {open_part(r).replace('|', '/')} |" for r in ROWS]) + "\n", encoding="utf-8")

# ── the two packs: the whole document with the other pack's parts taken out ──
buf = io.BytesIO(); d.save(buf)
assert [k for k, _ in MARKS] == ["front-producer", "check-producer", "front-sulimha", "check-sulimha", "cover1", "cover2",
                                 "0a", "0b", "0c", "0d", "1", "2", "3", "4", "A", "B"], MARKS
out = Path(ARGS.out); out.mkdir(parents=True, exist_ok=True)
for who in (["producer", "sulimha"] if ARGS.audience == "both" else [ARGS.audience]):
    doc = docx.Document(io.BytesIO(buf.getvalue())); kids = list(doc.element.body)
    for (key, start), nxt in zip(MARKS, MARKS[1:] + [(None, len(kids) - 1)]):
        if key not in PARTS[who]:
            for el in kids[start:nxt[1]]: doc.element.body.remove(el)
    doc.save(out / FILES[who]); print("saved", out / FILES[who])
FILLF.write_text(json.dumps(FILL, indent=1, sort_keys=True) + "\n", encoding="utf-8")
(IRD / "pack-claims.json").write_text(json.dumps({"switches": USED, "switch_texts": SWTEXT, "claims": CLAIMS, "counts": dict(COUNT), "rows": NROWS,
    "tables": NTABLES, "migration": MIG, "packs": FILES, "parts": {k: sorted(v) for k, v in PARTS.items()}, "history": len(HISTORY), "truncate": len(TRUNC), "guarded": len(INSERT_ONLY + VOID_ONLY + STATUS_ONLY)}, ensure_ascii=False, indent=1), encoding="utf-8")
print("built", f"{NTABLES} tables, {NROWS} rows", dict(COUNT), f"history {len(HISTORY)}, truncate {len(TRUNC)}, {len(CLAIMS)} claims")
for k, v in USED.items(): print(f"switch {k}: {v}")

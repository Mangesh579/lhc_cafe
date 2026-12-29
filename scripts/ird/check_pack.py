"""Checks the IRD pack that build_pack.py made, and writes docs/ird/pack-claims-audit.md (Build 6, Part C and D).

Usage: python scripts/ird/check_pack.py <pack.docx>
Reads docs/ird/pack-claims.json (written by build_pack.py). Exits 1 on any failure.
- every claim's sources resolve: a test name is in its test file, a migration exists (and holds the quoted text), a doc or code
  file holds the quoted text, a screenshot exists, a switch exists in pack-status.json;
- no sentence says CBMS is connected, the app role is live, WAL archiving runs, Drive copies are encrypted or IRD approved
  anything, unless its switch is true;
- no stray TODO / YOUR- / XXX, and every [bracket] is listed in docs/ird/owner-fill-in.md;
- every Part and Appendix the text refers to exists as a heading;
- the counts in the text equal the audit (procedure-compliance.md) and the schema overview;
- the schema overview was made at the newest migration file (else it is stale) and its table count is the tables it lists.
Build 7: an "owner:2026-12-18" source is the owner's statement of that day; each switch's forbidden phrases must match its own
"done" text and not its "not yet" text (so the check cannot go blind when a text is reworded); no tracked file may hold a value
of scripts/ird/private-facts.json (phone numbers, the second contact's name), and that file must stay git-ignored.
ird-two-packs (owner, 2026-12-27): build_pack.py writes two packs from the same claims. Check them with
  python scripts/ird/check_pack.py --audience both <producer pack.docx> <sulimha pack.docx>   (or --audience producer|sulimha <pack>)
Each pack gets every document check above, plus: it has exactly its own parts (the producer's: Cover 1, 0a, 0d, 2, 3, 4, A, B;
Sulimha's: Cover 2, 0b, 0c, 0d, 1, 2, 3, 4, A, B), its checklist lists only its own attachments, it never says one pack serves
both filings, it keeps the test-document sentence, and every sample file Part 4 names is in docs/ird/samples.
Officer edition (owner, 2026-12-27): a printed pack fails on a repository path or file name, a branch name (hyphenated, from git),
"Task <n>", "Build <n>", "claims audit", "Next: ", "owner's word" or the bracket note; Appendix B's statuses must be the audit's in
its words (met, partly, not yet, not applicable), its clauses those of docs/ird/appendix-b-officer.json, and its history and
TRUNCATE counts those of Part 2.
"""
import argparse, json, re, subprocess, sys
from pathlib import Path
import docx
from docx.oxml.ns import qn

ROOT = Path(__file__).resolve().parents[2]
IRD = ROOT / "docs" / "ird"
ap = argparse.ArgumentParser(description="Check the IRD packs")
ap.add_argument("packs", nargs="+", help="the pack(s): producer then sulimha with --audience both")
ap.add_argument("--audience", choices=["producer", "sulimha", "both"], default="both")
ARGS = ap.parse_args()
WHO = ["producer", "sulimha"] if ARGS.audience == "both" else [ARGS.audience]
if len(ARGS.packs) != len(WHO): sys.exit(f"check_pack: --audience {ARGS.audience} takes {len(WHO)} pack(s), got {len(ARGS.packs)}")
DATA = json.loads((IRD / "pack-claims.json").read_text(encoding="utf-8"))
STATUS = json.loads((IRD / "pack-status.json").read_text(encoding="utf-8"))
fails = []
def fail(msg): fails.append(msg)

# ── 1. sources ──
TESTS = ROOT / "artifacts" / "api-server" / "src" / "__tests__"
def resolve(src):
    if src == "owner's declaration": return True
    kind, _, rest = src.partition(":")
    path, _, needle = rest.partition(" > ")
    if kind == "owner": return bool(re.fullmatch(r"\d{4}-\d{2}-\d{2}", path))
    if kind == "law": return bool(path.strip() and needle.strip())  # a citation of the law and its words; not checkable here
    if kind == "switch": return path in STATUS
    if kind == "shot": return (IRD / "screenshots" / f"{path}.png").exists()
    f = {"test": TESTS / path, "mig": ROOT / "db" / "migrations" / path, "doc": ROOT / path, "code": ROOT / path}.get(kind)
    if f is None or not f.exists(): return False
    return not needle or needle in f.read_text(encoding="utf-8")
for c in DATA["claims"]:
    for s in c["sources"]:
        if not resolve(s): fail(f"source does not resolve: {s}  (claim: {c['text'][:70]}...)")

# ── 2. each document ──
OWN = {"producer": ["Cover 1", "Part 0a", "Part 0d", "Part 2", "Part 3", "Part 4", "Appendix A", "Appendix B"],
       "sulimha": ["Cover 2", "Part 0b", "Part 0c", "Part 0d", "Part 1", "Part 2", "Part 3", "Part 4", "Appendix A", "Appendix B"]}
ALL_PARTS = sorted(set(OWN["producer"] + OWN["sulimha"]))
ATTACH = {"producer": ["producer's PAN certificate", "producer's tax clearance certificate"],
          "sulimha": ["PAN/VAT registration certificate", "pen drives", "printed"]}
def section_text(d, start):  # the text of a Heading 1 section, its tables included, in body order
    out, on = [], False
    for el in d.element.body:
        if el.tag == qn("w:p"):
            sty = el.find(qn("w:pPr") + "/" + qn("w:pStyle"))
            t = "".join(x.text or "" for x in el.iter(qn("w:t")))
            if sty is not None and sty.get(qn("w:val")) in ("Heading1", "Heading 1"):
                if on: break
                on = t.startswith(start)
            if on: out.append(t)
        elif on and el.tag == qn("w:tbl"): out.append(" ".join(x.text or "" for x in el.iter(qn("w:t"))))
    return "\n".join(out)
REPORT = []
INTERNAL = [(r"\b(?:docs|scripts|artifacts|db|lib|samples)/[\w./<>-]*", "a repository path"),
            (r"\b[\w-]+\.(?:md|ts|tsx|js|cjs|mjs|sql|json|py|sh|svg)\b", "a repository file"),
            (r"\bTask \d", "an audit task"), (r"\bBuild \d", "a build number"), (r"(?i)claims audit", "the claims audit"),
            (r"\bNext: ", "an internal next step"), (r"(?i)owner's word", "an internal note")]
BRANCHES = sorted({r.split("/", 1)[1] for r in subprocess.run(["git", "for-each-ref", "--format=%(refname:short)", "refs/remotes/origin"],
                   cwd=ROOT, capture_output=True, text=True, check=True).stdout.split() if "-" in r} - {"HEAD", "main"})  # one-word names are ordinary words
def check_doc(PACK, who):
    global rows, want, hist, trunc, ov_mig, newest  # the same for both packs; the audit file reports them once
    d = docx.Document(PACK)
    def fail(msg): fails.append(f"[{who}] {msg}")
    paras = [p.text for p in d.paragraphs]
    cells = [cell.text for t in d.tables for row in t.rows for cell in row.cells]
    text = "\n".join(paras + cells)
    headings = [p.text for p in d.paragraphs if p.style.name.startswith("Heading") or p.style.name == "Title"]
    images = len(d.inline_shapes)
    breaks = sum(1 for br in d.element.body.iter(qn("w:br")) if br.get(qn("w:type")) == "page") + sum(1 for _ in d.element.body.iter(qn("w:pageBreakBefore"))) + len(d.sections) - 1

    # forbidden claims (each only when its switch is false)
    FORBID = {
        "cbms_connected": [r"CBMS is connected", r"\bis connected to (IRD's )?CBMS", r"sends each bill to IRD's Central Billing Monitoring System \(CBMS\) through IRD's web API at the time", r"If IRD's CBMS cannot be reached, billing continues"],
        "app_role_on_production": [r"connects? to the database as its own role", r"app role is (live|in use)"],
        "wal_archive_on": [r"log archive \(WAL archiving\) is on", r"WAL archiving (runs|is on)", r"log archive and its base backups are in"],
        "drive_copies_encrypted": [r"copies on Google Drive are encrypted", r"\(encrypted\)"],
    }
    for key, pats in FORBID.items():
        if STATUS[key]: continue
        for pat in pats:
            for m in re.finditer(pat, text): fail(f"says '{m.group(0)}' but {key} is false")
    # the phrases must catch the switch's own "done" text, and must not catch its "not yet" text
    for key, pats in FORBID.items():
        for t in DATA.get("switch_texts", {}).get(key, []):
            if not any(re.search(p, t["done"]) for p in pats): fail(f"no forbidden phrase of {key} catches its done text: {t['done'][:70]}")
            if any(re.search(p, t["not yet"]) for p in pats): fail(f"a forbidden phrase of {key} catches its not-yet text: {t['not yet'][:70]}")
        if key not in DATA.get("switch_texts", {}): fail(f"pack-claims.json has no texts for switch {key}")
    for pat in [r"IRD (has )?approved", r"approved by (the )?IRD", r"IRD's approval of"]:
        for m in re.finditer(pat, text, re.I): fail(f"implies IRD approved something: '{m.group(0)}'")

    # Build 8: no git commit id in the pack's visible text (they stay in pack-claims.json)
    for m in set(re.findall(r"\b(?=[0-9a-f]{7,40}\b)(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b", text)): fail(f"commit id in the pack: {m}")
    for marker in ["TODO", "YOUR-", "XXX"]:
        if marker in text: fail(f"stray marker {marker}")

    fill = (IRD / "owner-fill-in.md").read_text(encoding="utf-8")
    brackets = sorted(set(re.findall(r"\[[^\[\]]{3,}\]", text)))
    unlisted = [b for b in brackets if b not in fill]
    for b in unlisted: fail(f"bracket not listed in owner-fill-in.md: {b}")

    def heads(prefix): return any(h.startswith(prefix) for h in headings)
    for ref in sorted(set(re.findall(r"\bPart (0[a-d]|\d)(?:\.\d)?\b", text))):
        if not heads(f"Part {ref}"): fail(f"Part {ref} is referred to but has no heading")
    for ref in sorted(set(re.findall(r"\bParts? (\d) (?:to|and) (\d)\b", text))):
        for n in ref:
            if not heads(f"Part {n}"): fail(f"Part {n} is referred to but has no heading")
    for sub in sorted(set(re.findall(r"\bPart (\d\.\d)\b", text))):
        if not any(h.startswith(sub) for h in headings): fail(f"Part {sub} is referred to but has no heading")
    for ref in sorted(set(re.findall(r"\bAppendi(?:x|ces) ([A-Z])\b", text))):
        if not heads(f"Appendix {ref}"): fail(f"Appendix {ref} is referred to but has no heading")
    if "Cover 1" in text and not heads("Cover 1"): fail("Cover 1 has no page")
    if "Cover 2" in text and not heads("Cover 2"): fail("Cover 2 has no page")

    # numbers: from the audit and the schema, read again here
    s = (IRD / "procedure-compliance.md").read_text(encoding="utf-8")
    task1 = s[s.index("## Task 1"):s.index("\n## ", s.index("## Task 1") + 5)]
    rows = [l for l in task1.splitlines() if l.startswith("| ") and not l.startswith("| Clause")]
    statuses = [l.strip("|").split("|")[2].strip() for l in rows]
    want = {k: statuses.count(k) for k in ("HAVE", "PARTLY", "GAP", "N/A")}
    if len(rows) != DATA["rows"] or want != {k: DATA["counts"].get(k, 0) for k in want}: fail(f"counts differ: audit {len(rows)} {want}, pack {DATA['rows']} {DATA['counts']}")
    counts_line = re.search(r"met (\d+), partly (\d+), not yet (\d+), not applicable (\d+)", text)  # the officer edition's words
    if not counts_line or [int(x) for x in counts_line.groups()] != [want[k] for k in ("HAVE", "PARTLY", "GAP", "N/A")]: fail("Appendix B counts line differs from the audit")
    if f"{len(rows)} rows" not in text: fail(f"'{len(rows)} rows' not in the pack")
    sch = (IRD / "schema-overview.md").read_text(encoding="utf-8")
    # Build 14 addendum 1: guarded tables that are not tax records are not counted (one list: docs/ird/non-tax-tables.json)
    NON_TAX = {t["table"] for t in json.loads((IRD / "non-tax-tables.json").read_text(encoding="utf-8"))["tables"]}
    prot = [l.strip("|").split("|")[2] for l in sch.splitlines() if l.startswith("| [") and l.strip("|").split("|")[0].strip().split("]")[0].lstrip("[") not in NON_TAX]
    hist, trunc = sum("history kept" in p for p in prot), sum("TRUNCATE refused" in p for p in prot)
    if (hist, trunc) != (DATA["history"], DATA["truncate"]) or (hist, trunc) != (29, 32): fail(f"history/truncate {hist}/{trunc}, pack {DATA['history']}/{DATA['truncate']}")
    for needle in [f"these {hist} tables", f"on {trunc} tables", f"{DATA['tables']} tables"]:
        if needle not in text: fail(f"'{needle}' not in the pack")
    # the overview must be made at the newest migration, so a new migration cannot leave the pack's counts stale
    ov_tables = int(re.search(r"\. (\d+) tables\.", sch).group(1))
    ov_mig = re.search(r"\(all migrations to (\d{3})\)", sch).group(1)
    newest = max(p.name[:3] for p in (ROOT / "db" / "migrations").glob("[0-9][0-9][0-9]_*.sql"))
    if ov_mig != newest: fail(f"schema-overview.md was made at migration {ov_mig}, the newest migration is {newest}: regenerate it (docs/ird/README.md)")
    if ov_tables != sum(l.startswith("| [") for l in sch.splitlines()): fail(f"schema-overview.md says {ov_tables} tables but lists {sum(l.startswith('| [') for l in sch.splitlines())}")
    if (ov_tables, ov_mig) != (DATA["tables"], DATA.get("migration")): fail(f"pack-claims.json has {DATA['tables']} tables at {DATA.get('migration')}, the overview {ov_tables} at {ov_mig}: rebuild the pack")
    if f"{ov_tables} tables, generated from a database built from the code with all migrations 001 to {ov_mig}." not in text: fail(f"the pack does not say '{ov_tables} tables ... 001 to {ov_mig}'")
    appb = next(t for t in d.tables if t.rows[0].cells[0].text == "Clause")
    if len(appb.rows) - 1 != len(rows): fail(f"Appendix B has {len(appb.rows) - 1} rows, the audit {len(rows)}")
    word = {"HAVE": "met", "PARTLY": "partly", "GAP": "not yet", "N/A": "not applicable"}
    audit_rows = [[c.strip() for c in l.strip().strip("|").split("|")] for l in rows]
    for tr, c in zip(appb.rows[1:], audit_rows):
        if tr.cells[0].text != c[0] or tr.cells[2].text != word[c[2]]: fail(f"Appendix B row {tr.cells[0].text}: {tr.cells[2].text}, the audit {c[0]}: {c[2]}")
    officer = [o["clause"] for o in json.loads((IRD / "appendix-b-officer.json").read_text(encoding="utf-8"))["rows"]]
    if officer != [c[0] for c in audit_rows]: fail("docs/ird/appendix-b-officer.json does not list the audit's clauses in order")
    appb_text = " ".join(tr.cells[3].text for tr in appb.rows[1:])
    for want_n, pat in [(hist, r"old row of every change on (\d+) tables"), (trunc, r"refuses emptying (\d+) tables")]:
        m = re.search(pat, appb_text)
        if not m or int(m.group(1)) != want_n: fail(f"Appendix B's count ({pat}) differs from Part 2: {m and m.group(1)} vs {want_n}")

    # ird-two-packs: its own parts only, its own checklist and attachments
    for h in OWN[who]:
        if not heads(h): fail(f"{h} is missing")
    for h in ALL_PARTS:
        if h not in OWN[who] and heads(h): fail(f"{h} belongs to the other pack")
    if sum(p.style.name == "Title" for p in d.paragraphs) != 1: fail("not exactly one title page")
    if re.search(r"one pack serves both", text, re.I): fail("says one pack serves both filings")
    if "every document made in SulimhaDesk" not in text or "is a test document" not in text: fail("the test-document sentence is missing")
    check = section_text(d, "Checklist")
    if not check: fail("no checklist")
    other = "sulimha" if who == "producer" else "producer"
    for a in ATTACH[who]:
        if a not in check: fail(f"the checklist does not list '{a}'")
    for a in ATTACH[other]:
        if a in check.split("Attachments with this pack")[-1].split("Part 0d is also")[0]: fail(f"the checklist's attachments list the other pack's '{a}'")
    # every sample file Part 4 names exists
    p4 = section_text(d, "Part 4")
    samples = IRD / "samples"
    for m in re.finditer(r"((?:demo/)?[0-9][0-9a-z]*-[\w.\-/]*?)(\.pdf|\.xlsx|\.xml)?(?: and (\.xlsx))?(?=[,;\s)]|$)", p4):
        name, ext, ext2 = m.groups()
        if not name.endswith("-") and not ext: continue
        for e in filter(None, [ext, ext2]):
            if not (samples / (name + e)).exists(): fail(f"Part 4 names a sample file that is not in docs/ird/samples: {name + e}")
        if name.endswith("-") and not list(samples.glob(name + "*")): fail(f"Part 4 names a sample that is not in docs/ird/samples: {name}")
    # officer edition (2026-12-27): no internal notes in a printed pack
    for pat, what in INTERNAL:
        for m in sorted(set(x.group(0) for x in re.finditer(pat, text)) - {"Node.js"}): fail(f"internal text in the printed pack ({what}): {m}")
    for b in BRANCHES:
        if re.search(rf"(?<![\w-]){re.escape(b)}(?![\w-])", text): fail(f"branch name in the printed pack: {b}")
    if "Items in square brackets are filled in by the owner" in text: fail("the owner's bracket note is in the printed pack")
    REPORT.append((who, PACK, headings, len(d.tables), images, breaks, brackets))
    return d, text

for pack, who in zip(ARGS.packs, WHO): check_doc(pack, who)

# ── private data (Build 7): never in a tracked file ──
PRIVF = Path(__file__).with_name("private-facts.json")
if not PRIVF.exists():
    fail("scripts/ird/private-facts.json is missing: the tracked files cannot be checked for private data")
    private = []
else:
    priv = {k: v for k, v in json.loads(PRIVF.read_text(encoding="utf-8")).items() if not k.startswith("_")}
    private = list(priv.values()) + [v.split()[0] for k, v in priv.items() if k.endswith("_name")]
    tracked = subprocess.run(["git", "ls-files", "-z"], cwd=ROOT, capture_output=True, check=True).stdout.decode("utf-8").split("\0")
    if "scripts/ird/private-facts.json" in tracked: fail("scripts/ird/private-facts.json is tracked by git")
    if subprocess.run(["git", "check-ignore", "-q", "scripts/ird/private-facts.json"], cwd=ROOT).returncode != 0: fail("scripts/ird/private-facts.json is not git-ignored")
    for f in filter(None, tracked):
        fp = ROOT / f
        if not fp.is_file() or f == "docs/ird/pack-claims-audit.md": continue  # the audit is checked below, before it is written
        data = fp.read_bytes()
        for i, v in enumerate(private):
            if v.encode("utf-8") in data: fail(f"private value #{i + 1} of private-facts.json is in the tracked file {f}")

# ── 3. the audit file ──
def src_md(s):
    if s == "owner's declaration": return "owner's declaration"
    kind, _, rest = s.partition(":"); path, _, needle = rest.partition(" > ")
    if kind == "owner": return f"owner's statement of {path}"
    if kind == "law": return f"law: {path.strip()} > \"{needle.strip()}\""
    label = {"test": "test", "mig": "migration", "doc": "doc", "code": "code", "shot": "screenshot", "switch": "switch"}[kind]
    where = {"test": f"artifacts/api-server/src/__tests__/{path}", "mig": f"db/migrations/{path}", "shot": f"docs/ird/screenshots/{path}.png",
             "switch": f"docs/ird/pack-status.json `{path}` = {str(STATUS.get(path)).lower()}"}.get(kind, path)
    return f"{label}: {where}" + (f" > \"{needle.strip()}\"" if needle else "")
out = ["# IRD pack: claims audit", "",
       "Generated by scripts/ird/check_pack.py from docs/ird/pack-claims.json (written by scripts/ird/build_pack.py). Every sentence of the "
       "pack that says what SulimhaDesk does or guarantees is listed with its source. A test source is `file > words of the test's name`; "
       "a migration, doc or code source is `file > text the file contains`. check_pack.py fails if any source does not resolve.", "",
       f"Packs checked: {', '.join(f'{w} ({Path(p).name})' for w, p, *_ in REPORT)}, both built from these {len(DATA['claims'])} statements; "
       f"{sum(c['sources'] != ['owner' + chr(39) + 's declaration'] for c in DATA['claims'])} about the software, the rest the owner's declarations.", "",
       "## Switches used (docs/ird/pack-status.json)", "", "| Switch | Text used |", "|---|---|"]
out += [f"| {k} | {v} |" for k, v in DATA["switches"].items()]
out += ["", "## Statements and sources", ""]
part = None
for c in DATA["claims"]:
    if c["part"] != part:
        part = c["part"]; out += ["", f"### {part}", "", "| # | Statement | Source |", "|---|---|---|"]
    t = c["text"].replace("|", "/").replace("\n", " ")
    out.append(f"| {DATA['claims'].index(c) + 1} | {t} | {'<br>'.join(src_md(s) for s in c['sources'])} |")
out += ["", "## Removed or reworded (Build 6)", "",
        "These sentences of the Build 1 pack had no source in the final code, or overstated it:", "",
        "- \"No XML export\" (Part 2.7): removed; the Data export gives Excel and XML (dataExport.test.ts).",
        "- \"15 tables ... 25 triggers on 21 tables\" (Part 2.3): replaced by the counts read from the schema (22 refuse changes, 22 keep history, 25 refuse TRUNCATE).",
        "- \"146 tables, migrations 001 to 053\" (Part 2.2, Appendix A): replaced by 148 tables, migrations to 060.",
        "- \"IRD access: not yet set up\" (Part 1 clause 5): replaced by the IRD officer login (irdRole.test.ts), with its switch for whether one exists on the server.",
        "- \"COPY OF ORIGINAL - n\" (Part 3.2): reworded to the label the code prints, \"Copy of Original (n)\" (hotelDocs.test.ts).",
        "- \"[encrypted: yes or no]\" (Part 2.1): replaced by the drive_copies_encrypted switch.",
        "- \"An abbreviated tax invoice for bills up to Rs 10,000\" (hotel): not claimed; the hotel issues full tax invoices only.",
        "- The software's database role: the pack no longer says the API runs without the owner's rights; that waits for app_role_on_production.",
        "- The café's protection: the pack says plainly the café tables are protected by the application, not yet by triggers.",
        "", "## Changed in Build 7 (owner's facts of 2026-12-18)", "",
        "- Part 0d and 2.5: the server's place (ground-floor lobby reception), the machine and its two disks, where the database is "
        "(inside WSL's Ubuntu disk file on the SSD), the versions, power (the inverter, as read from its display; the longest cut as the "
        "owner remembers it, no run time claimed), internet, the devices, the printers, the Windows password, how it is switched off and "
        "the administrator's rule; the administrator and the second person (their phone numbers and the second name are in the pack, "
        "never in the repository).",
        "- server_schedule_confirmed (false): the not-yet text now says the server is switched off and on by hand; the bracket went.",
        "- backup_watcher_on_production (true): Back up now tested on production on 16 December 2026.",
        "- wal_archive_on (false): its done text, for later, names 18 December 2026, the base backup and the hourly rclone copy.",
        "- 0d: the app's web address; Appendix B row 9 ग: the technical contact is named (procedure-compliance.md).",
        "", "## Changed in ird-two-packs (2026-12-27)", "",
        "- Two packs from one build: the producer's listing (Schedule 1: Cover 1, 0a, 0d, 2, 3, 4, A, B) and Sulimha Durbar's "
        "permission (Schedule 3: Cover 2, 0b, 0c, 0d, 1, 2, 3, 4, A, B), each with its own title page, checklist and attachments; "
        "\"One pack serves both filings\" removed. Every statement is written once, so the parts both packs hold are the same words.",
        "- Refreshed from main: migration 078 and 161 tables (from the schema overview), 28 tables keep history and 31 refuse TRUNCATE; "
        "the app role's 28 protected tables (appRoleList.test.ts); Disable and Enable a login (078), custom roles and the activity log "
        "(3.1); the accountant's choices (3.3); buying packs, stock approval and old bills recorded only, hidden ingredients and waste "
        "when received, purchase-bill corrections (3.4); Ask admin and the task guides, with 3.8 listing every guide by area (3.5, 3.8); "
        "pages and export libraries loaded on use (2.1); samples 13 to 23 from the demo. 0a no longer points to Part 0b; the "
        "Appendix B rows Sch 1 to Sch 3 and 7 क (2) name each pack's letters (procedure-compliance.md).",
        "- Not changed then, because the repository cannot prove them: the switches in pack-status.json, the owner's server facts of "
        "2026-12-18, the café's move date, the real-PostgreSQL run of real-postgres-tests.md, the screenshots' dates.",
        "", "## Changed on 2026-12-27 (the owner's facts; the officer edition)", "",
        "- The owner's word of 2026-12-27 (source owner:2026-12-27): the API connects as sulimhadesk_app (the day is a bracket), "
        "every migration to 078 is run on production and the demo, the trigger check gives 28|31 on both, LHC has the same owner as "
        "Sulimha Durbar, the log archive is on since 18 December 2026 (43 segments, 0 failures at 27 December 15:48 UTC, by the archiver's count, reset on 25 December), the uploads "
        "copy was installed on 15 December 2026 (2 files), dumps and the uploads copy are encrypted since 22 December 2026 (older "
        "copies and the hourly log-archive copy are not). Switches app_role_on_production, wal_archive_on, drive_copies_encrypted true.",
        "- Appendix B is the officer edition: clause, requirement, status (met, partly, not yet, not applicable) and a plain "
        "explanation (docs/ird/appendix-b-officer.json); the internal columns are in docs/ird/appendix-b-internal.md. No repository "
        "path, branch name, build number, task number or the bracket note is printed; the change log is \"available on request\".",
        "- New brackets for the owner's decisions: the producer's relation to Sulimha Durbar and any fee, the invoice series at go-live, "
        "a Sulimha-named sign-in address for the IRD officer login, and the day the API moved to its own role.",
        "", "## Changed on 2026-12-29 (cancellations and corrections; the packs not rebuilt)", "",
        '- Every sentence about cancelling, crediting or correcting was checked against the code (docs/cancellation-report.md). For Sulimha the text was true: a credit note SD-CN- is the only way to cancel or correct an invoice. Reworded without building the packs.',
        '- "Cancelling a paid bill ... makes a credit note" (3.4) was false: a paid café bill cancelled from the Order Log gets no credit note; a credit invoice cancelled from Receivables does. The pack now says so, and that the credit note is a requirement before the café moves under Sulimha\'s PAN and VAT (3.4, 2.3).',
        '- "Each document posts one journal entry" (Part 1): now names what posts, and that tests, paper invoices and purchase bills do not.',
        '- Audit log (Part 1): "voids" now says voids of hotel payments, the ones written there.',
        '- Fixed rules (3.1): reversing a journal entry, the Payroll page and cost figures left the list; the admin may give them to a role. Salary data (2.3) says the same.',
        '- Corrected and cancelled (3.2): "every correction" now says the four kinds it lists.',
        "", "## The checks of the document (Part D)", "",
        *[f"- The {w} pack: headings {len(h)}; tables {nt}; pictures {im}; page breaks {br}; brackets left for the owner {len(bk)}, "
          "every one listed in docs/ird/owner-fill-in.md; only its own parts and its own attachments; every sample file it names exists."
          for w, _, h, nt, im, br, bk in REPORT],
        f"- Counts: {len(rows)} rows, HAVE {want['HAVE']}, PARTLY {want['PARTLY']}, GAP {want['GAP']}, N/A {want['N/A']}; "
        f"{hist} tables keep history, {trunc} refuse TRUNCATE; {DATA['tables']} tables, the schema overview made at migration "
        f"{ov_mig}, the newest migration {newest}. Equal to the audit and the schema.",
        "- No TODO, YOUR- or XXX; every Part and Appendix referred to has its heading.",
        "- Each switch's forbidden phrases catch its done text and not its not-yet text; no tracked file holds a private value.",
        f"- Result: {'PASS' if not fails else 'FAIL: ' + str(len(fails))}.", ""]
audit = "\n".join(out)
for i, v in enumerate(private):
    if v in audit: fail(f"private value #{i + 1} of private-facts.json would go into docs/ird/pack-claims-audit.md")
if fails: audit = audit.replace("- Result: PASS.", f"- Result: FAIL: {len(fails)}.")
(IRD / "pack-claims-audit.md").write_text(audit, encoding="utf-8")

for w, p, h, nt, im, br, bk in REPORT:
    print(f"{w} ({Path(p).name}): headings {len(h)}, tables {nt}, pictures {im}, page breaks {br}, brackets {len(bk)}, claims {len(DATA['claims'])}")
    for x in h: print("  ", x)
    for x in bk: print("   bracket", x)
for f in fails: print("FAIL", f)
print("PASS" if not fails else f"{len(fails)} failures")
sys.exit(1 if fails else 0)

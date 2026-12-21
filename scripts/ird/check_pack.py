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
"""
import json, re, subprocess, sys
from pathlib import Path
import docx
from docx.oxml.ns import qn

ROOT = Path(__file__).resolve().parents[2]
IRD = ROOT / "docs" / "ird"
PACK = sys.argv[1]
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

# ── 2. the document ──
d = docx.Document(PACK)
paras = [p.text for p in d.paragraphs]
cells = [cell.text for t in d.tables for row in t.rows for cell in row.cells]
text = "\n".join(paras + cells)
headings = [p.text for p in d.paragraphs if p.style.name.startswith("Heading") or p.style.name == "Title"]
images = len(d.inline_shapes)
breaks = sum(1 for br in d.element.body.iter(qn("w:br")) if br.get(qn("w:type")) == "page") + sum(1 for _ in d.element.body.iter(qn("w:pageBreakBefore"))) + len(d.sections) - 1

# forbidden claims (each only when its switch is false)
FORBID = {
    "cbms_connected": [r"CBMS is connected", r"\bis connected to (IRD's )?CBMS", r"sends each bill to IRD's Central Billing Monitoring System \(CBMS\) through IRD's web API at the time", r"If IRD's CBMS cannot be reached, billing continues"],
    "app_role_on_production": [r"connects to the database as its own role", r"app role is (live|in use)"],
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
counts_line = re.search(r"HAVE (\d+), PARTLY (\d+), GAP (\d+), N/A (\d+)", text)
if not counts_line or [int(x) for x in counts_line.groups()] != [want[k] for k in ("HAVE", "PARTLY", "GAP", "N/A")]: fail("Appendix B counts line differs from the audit")
if f"{len(rows)} rows" not in text: fail(f"'{len(rows)} rows' not in the pack")
sch = (IRD / "schema-overview.md").read_text(encoding="utf-8")
# Build 14 addendum 1: guarded tables that are not tax records are not counted (one list: docs/ird/non-tax-tables.json)
NON_TAX = {t["table"] for t in json.loads((IRD / "non-tax-tables.json").read_text(encoding="utf-8"))["tables"]}
prot = [l.strip("|").split("|")[2] for l in sch.splitlines() if l.startswith("| [") and l.strip("|").split("|")[0].strip().split("]")[0].lstrip("[") not in NON_TAX]
hist, trunc = sum("history kept" in p for p in prot), sum("TRUNCATE refused" in p for p in prot)
if (hist, trunc) != (DATA["history"], DATA["truncate"]) or (hist, trunc) != (22, 25): fail(f"history/truncate {hist}/{trunc}, pack {DATA['history']}/{DATA['truncate']}")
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
       f"Pack checked: {Path(PACK).name}. {len(DATA['claims'])} statements; "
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
        "", "## The checks of the document (Part D)", "",
        f"- Headings: {len(headings)}; tables: {len(d.tables)}; pictures: {images}; page breaks: {breaks}.",
        f"- Brackets left for the owner: {len(brackets)}, every one listed in docs/ird/owner-fill-in.md.",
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

print(f"headings {len(headings)}, tables {len(d.tables)}, pictures {images}, page breaks {breaks}, brackets {len(brackets)}, claims {len(DATA['claims'])}")
for h in headings: print("  ", h)
for b in brackets: print("   bracket", b)
for f in fails: print("FAIL", f)
print("PASS" if not fails else f"{len(fails)} failures")
sys.exit(1 if fails else 0)

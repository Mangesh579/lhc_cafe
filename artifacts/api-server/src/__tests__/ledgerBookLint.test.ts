// H2b slice 1 (owner, 2026-12-07): every ledger query names its book. The two books (LHC's and Sulimha Durbar's) live in the
// same tables, so a query that forgets the book would mix them: LHC's figures would include Sulimha's (or the other way).
// This reads the source of every API file and fails on any statement that reads or writes a ledger table without "book".
//   raw SQL:  a template or string with FROM / JOIN / INTO / UPDATE <ledger table> must mention book in the same literal
//   Drizzle:  .from( / .update( / .insert( / .delete( / Join( on a ledger table must mention book in the same statement
// Journal lines carry no book of their own (their entry's book is theirs, checked by a trigger): inserting lines is exempt,
// and a read of journal_lines must join or filter its entry's book like any other. A line carrying "// book: <why>" (or
// "-- book: <why>" inside SQL) is exempt, for a lookup that cannot mix books or that must see both (said why).
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = fileURLToPath(new URL("..", import.meta.url));
const TABLES = ["journal_entries", "journal_lines", "posting_days", "period_closes", "ledger_settings", "opening_balance_lines", "opening_balance_log", "day_reopens", "accounts"];
const DRIZZLE = ["journalEntriesTable", "journalLinesTable", "postingDaysTable", "periodClosesTable", "ledgerSettingsTable", "openingBalanceLinesTable", "openingBalanceLogTable", "dayReopensTable", "accountsTable"];
const NL = String.fromCharCode(10);
const SQL_RE = new RegExp("\\b(FROM|JOIN|INTO|UPDATE)\\s+(" + TABLES.join("|") + ")\\b", "g");
const DZ_RE = new RegExp("\\.(from|update|insert|delete|innerJoin|leftJoin|rightJoin)\\(\\s*(" + DRIZZLE.join("|") + ")\\b", "g");
const EXEMPT_RE = new RegExp("(//|--) book: \\S");
const BOOK_RE = new RegExp("\\bbook\\b|Book\\b|BOOK\\b");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap(f => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return f === "__tests__" ? [] : files(p);
    return /\.ts$/.test(f) ? [p] : [];
  });
}
const lineOf = (src: string, at: number) => src.slice(0, at).split(NL).length;
const exempt = (src: string, at: number) => { const end = src.indexOf(NL, at); return EXEMPT_RE.test(src.slice(at, end < 0 ? undefined : end)); };

// the template literal or quoted string around a position
function literalAround(src: string, at: number): string | null {
  for (const q of ["`", '"']) {
    const a = src.lastIndexOf(q, at), b = src.indexOf(q, at);
    if (a >= 0 && b > a && !(q === '"' && src.slice(a, at).includes(NL))) return src.slice(a, b + 1);
  }
  return null;
}
// the statement around a position: back to the previous ";" or a line starting a new statement, forward to the next ";"
function statementAround(src: string, at: number): string {
  let a = at;
  while (a > 0 && !(src[a] === ";" || (src[a] === NL && /^\s*(const|let|return|await|for|if|export|async|\})\b/.test(src.slice(a + 1, a + 40))))) a--;
  const b = src.indexOf(";", at);
  return src.slice(a, b < 0 ? undefined : b);
}

// one source text: the statements that touch a ledger table without naming the book
export function scan(name: string, src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(SQL_RE)) {
    if (m[1] === "INTO" && m[2] === "journal_lines") continue;
    if (exempt(src, m.index!)) continue;
    const lit = literalAround(src, m.index!);
    if (lit && !/\bbook\b/.test(lit)) out.push(`${name}:${lineOf(src, m.index!)} ${m[0]}`);
  }
  for (const m of src.matchAll(DZ_RE)) {
    if (m[1] === "insert" && m[2] === "journalLinesTable") continue;
    if (exempt(src, m.index!)) continue;
    if (!BOOK_RE.test(statementAround(src, m.index!))) out.push(`${name}:${lineOf(src, m.index!)} .${m[1]}(${m[2]})`);
  }
  return out;
}
export const bookless = () => files(SRC).flatMap(f => scan(relative(SRC, f), readFileSync(f, "utf8")));

describe("every ledger query names its book", () => {
  it("no statement in the API reads or writes a ledger table without book", () => {
    const found = bookless();
    if (found.length) console.log(["BOOKLESS " + found.length, ...found].join(NL));
    expect(found).toEqual([]);
  });
  // found by the proof on the production copy: a note put mid-line commented out the rest of the query (its order and limit)
  it("a book note ends its line: no code after it", () => {
    const after = new RegExp("// book: [^" + NL + "]*\\)\\s*\\.(orderBy|limit|where|groupBy|returning|for)\\(");
    const bad = files(SRC).flatMap(f => readFileSync(f, "utf8").split(NL).map((l, i) => [relative(SRC, f), i + 1, l] as const)).filter(([, , l]) => after.test(l)).map(([f, n]) => `${f}:${n}`);
    expect(bad).toEqual([]);
    expect(after.test("const x = await db.select().where(and(...c)) // book: in c.orderBy(desc(t.id)).limit(500);")).toBe(true);
  });
  it("the check itself catches a query without book, and passes one with it", () => {
    expect(scan("x.ts", "const r = await rows(sql`SELECT * FROM journal_entries WHERE id = ${id}`);")).toEqual(["x.ts:1 FROM journal_entries"]);
    expect(scan("x.ts", "const r = await rows(sql`SELECT * FROM journal_entries WHERE book = ${LHC} AND id = ${id}`);")).toEqual([]);
    expect(scan("x.ts", "const [a] = await db.select().from(accountsTable).where(eq(accountsTable.code, c));")).toEqual(["x.ts:1 .from(accountsTable)"]);
    expect(scan("x.ts", "const [a] = await db.select().from(accountsTable).where(and(eq(accountsTable.book, LHC), eq(accountsTable.code, c)));")).toEqual([]);
    expect(scan("x.ts", "await tx.insert(postingDaysTable).values({ day });")).toEqual(["x.ts:1 .insert(postingDaysTable)"]);
    expect(scan("x.ts", "await tx.insert(journalLinesTable).values({ entryId });")).toEqual([]); // lines carry their entry's book
    expect(scan("x.ts", "const r = await rows(sql`SELECT count(*) FROM journal_lines WHERE customer_id = ${id} -- book: both books`);")).toEqual([]);
  });
});

// H2b slice 2 (owner, 2026-12-07): the book is internal: it never appears in an export or a PDF. Excel and PDF draw only the
// columns a report declares (lib/reportExport.ts renders cells by its column keys), so no report may declare a book column,
// and the hotel PDFs (lib/hotelDocs.ts) never print one.
describe("the book never appears in an export or a PDF", () => {
  it("no report, register or hotel PDF declares or prints a book column", () => {
    const outFiles = [...files(join(SRC, "lib", "reports")), join(SRC, "lib", "reportExport.ts"), join(SRC, "lib", "hotelDocs.ts")];
    const bad = /key:\s*"book"|label:\s*"Book"|text:\s*[^,}]*\.book\b/; // a declared column, or a PDF text drawn from a book field
    const hits = outFiles.flatMap(f => readFileSync(f, "utf8").split(NL).map((l, i) => [relative(SRC, f), i + 1, l] as const))
      .filter(([f, , l]) => bad.test(l) && !(f.endsWith("books.ts") && /book\s*=|book:\s*Book|ledgerBook|opts\.book|f\.book/.test(l)))
      .map(([f, n, l]) => `${f}:${n} ${l.trim().slice(0, 100)}`);
    expect(hits).toEqual([]);
  });
});

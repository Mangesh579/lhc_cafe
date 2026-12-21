// Build 14 addendum 1: the owner's server checks for the IRD pack, taken from the docs and run on a test database, so the
// numbers the owner is told to expect can never drift from the code again.
// - docs/ird/owner-fill-in.md section 8: its SQL, run after every migration, gives the pack's numbers (pack-claims.json:
//   history 23, truncate 26) and leaves out exactly the tables of docs/ird/non-tax-tables.json, each named in its text;
// - every other check that counts the history or TRUNCATE triggers (docs/ird/*.md, migration headers) leaves out the same
//   tables, and gives the number written beside it at the point it is run (after 058, or after every migration).
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { freshDb } from "./pgliteDb";
import { mig } from "./b4Fixtures";

const root = (p: string) => fileURLToPath(new URL(`../../../../${p}`, import.meta.url));
const read = (p: string) => readFileSync(root(p), "utf8").replace(/\r\n/g, "\n");
const NON_TAX = (JSON.parse(read("docs/ird/non-tax-tables.json")).tables as { table: string }[]).map(t => t.table);
const PACK = JSON.parse(read("docs/ird/pack-claims.json"));
const MIGS = readdirSync(root("db/migrations")).filter(f => /^\d{3}_.*\.sql$/.test(f)).sort();

type Db = Awaited<ReturnType<typeof freshDb>>;
let upTo058: Db, all: Db;
const rows = async (db: Db, sql: string) => ((await db.client.query(sql)) as any).rows as any[];
// the table list of a check's NOT IN (...), in order
const excluded = (sql: string) => /tgrelid::regclass::text NOT IN \(([^)]*)\)/.exec(sql)?.[1].split(",").map(s => s.trim().replace(/^'|'$/g, "")) ?? null;
// a check counts the guard triggers of every table (not of named tables or named triggers, like 059's "6" or 066's "2")
const countsGuards = (sql: string) => /count\(/i.test(sql) && /pg_trigger/.test(sql) && /(row_history_write|no_truncate|_row\\?_history|_no\\?_truncate)/.test(sql) && !/(tgrelid|tgname) IN \(/.test(sql);

// the owner's checks with the number expected beside them: "# 22" in the shell steps, "-- 22" in a migration header
type Check = { where: string; sql: string; expected: number; stage: "058" | "all" };
function checks(): Check[] {
  const out: Check[] = [];
  const demo = read("docs/ird/demo-setup.md"), build5 = demo.indexOf("**Build 5** brings migrations 059");
  for (const m of demo.matchAll(/-XAtc "([^"]+)"\s+#\s*(\d+)/g))
    if (countsGuards(m[1])) out.push({ where: "demo-setup.md", sql: m[1], expected: Number(m[2]), stage: m.index! < build5 ? "058" : "all" });
  for (const f of ["056_row_history.sql", "057_truncate_guard.sql", "059_ledger_history.sql"])
    for (const m of read(`db/migrations/${f}`).matchAll(/^--\s+(SELECT count[^\n]*?;)\s+--\s*(\d+)/gm))
      if (countsGuards(m[1])) out.push({ where: f, sql: m[1], expected: Number(m[2]), stage: f < "059" ? "058" : "all" });
  return out;
}

beforeAll(async () => {
  upTo058 = await freshDb();
  for (const f of MIGS.filter(f => f <= "058")) await upTo058.client.exec(mig(f));
  all = await freshDb();
  for (const f of MIGS) await all.client.exec(mig(f));
}, 240000);
afterAll(async () => { await upTo058?.client.close(); await all?.client.close(); });

describe("owner-fill-in.md section 8", () => {
  const doc = read("docs/ird/owner-fill-in.md");
  const section = doc.slice(doc.indexOf("## 8. Before printing"));
  const block = /```sql\n([\s\S]*?)```/.exec(section)![1];
  const sql = block.split("\n").filter(l => !l.trim().startsWith("--")).join("\n").trim();
  const expected = /-- expected: history (\d+), truncate_guards (\d+)/.exec(block)!;

  it("leaves out exactly the non-tax tables, and its text names each one", () => {
    expect(excluded(sql)).toEqual(NON_TAX);
    for (const t of NON_TAX) expect(section, t).toContain(t);
    expect([Number(expected[1]), Number(expected[2])]).toEqual([PACK.history, PACK.truncate]);
    expect([PACK.history, PACK.truncate]).toEqual([23, 26]);
  });

  it("run after every migration (066 included) gives the pack's numbers: history 23, truncate_guards 26", async () => {
    const [r] = await rows(all, sql);
    expect({ history: Number(r.history), truncate_guards: Number(r.truncate_guards) }).toEqual({ history: PACK.history, truncate_guards: PACK.truncate });
    // and every non-tax table is really guarded, so leaving it out is what changes the count
    const guarded = (await rows(all, `SELECT DISTINCT tgrelid::regclass::text AS t FROM pg_trigger WHERE tgfoid = 'no_truncate'::regproc`)).map(x => x.t);
    expect(guarded).toEqual(expect.arrayContaining(NON_TAX));
  });
});

describe("the other owner checks that count these triggers", () => {
  it("all of them are found (4 in demo-setup.md, 4 in the migration headers)", () => {
    const c = checks();
    expect(c.filter(x => x.where === "demo-setup.md")).toHaveLength(4);
    expect(c.filter(x => x.where !== "demo-setup.md")).toHaveLength(4);
  });

  it("each leaves out the same tables and gives its number where it is run", async () => {
    for (const c of checks()) {
      expect(excluded(c.sql), `${c.where}: ${c.sql}`).toEqual(NON_TAX);
      const [r] = await rows(c.stage === "058" ? upTo058 : all, c.sql);
      expect(Number(Object.values(r)[0]), `${c.where}: ${c.sql}`).toBe(c.expected);
    }
  });

  it("no doc or migration header counts them without the list (a later table cannot move the numbers)", () => {
    const files = [...readdirSync(root("docs/ird")).filter(f => f.endsWith(".md")).map(f => `docs/ird/${f}`), ...MIGS.map(f => `db/migrations/${f}`)];
    const bad: string[] = [];
    for (const f of files) for (const line of read(f).split("\n"))
      if (countsGuards(line) && /SELECT/.test(line) && JSON.stringify(excluded(line)) !== JSON.stringify(NON_TAX)) bad.push(`${f}: ${line.trim().slice(0, 120)}`);
    expect(bad).toEqual([]);
  });
});

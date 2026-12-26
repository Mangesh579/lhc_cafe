// The app role's table lists cannot be forgotten (owner, 2026-12-21). sulimhadesk_app_grants() in db/roles/app_role.sql holds
// fixed lists of the protected tables; a migration that makes a table insert-only, void-only, status-only or never deleted must
// add it there too (then the owner re-runs the file, not only the function: docs/ird/db-role.md). The truth is
// docs/ird/schema-overview.md, generated from a database built by every migration (check_pack.py fails while it is older than
// the newest migration, and so does this test). No database needed.
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = (p: string) => fileURLToPath(new URL(`../../../../${p}`, import.meta.url));
const roleSql = readFileSync(root("db/roles/app_role.sql"), "utf8");
const overview = readFileSync(root("docs/ird/schema-overview.md"), "utf8");
const dbRoleDoc = readFileSync(root("docs/ird/db-role.md"), "utf8");

// LHC's own protected tables keep ordinary rights on purpose ("the café's and LHC's tables get the ordinary rights": F3 is a
// later build); row_history has its own rule (SELECT only). A new table here is a decision, not a default.
const ORDINARY_ON_PURPOSE = ["bill_print_logs", "card_refunds", "journal_entries", "journal_lines", "stay_events"];

const list = (name: string) => {
  const m = roleSql.match(new RegExp(`${name} text\\[\\] := ARRAY\\[([^\\]]*)\\]`));
  if (!m) throw new Error(`app_role.sql: no ${name} list`);
  return [...m[1].matchAll(/'([a-z_]+)'/g)].map(x => x[1]);
};
// the summary table: | [name](#name) | purpose | protection |
const protection = new Map([...overview.matchAll(/^\| \[([a-z_0-9]+)\]\(#[a-z_0-9]+\) \|.*\| ([^|]*) \|$/gm)].map(m => [m[1], m[2].trim()]));
const insertOnly = [...protection].filter(([, p]) => /^yes\b/.test(p)).map(([t]) => t);
const noDelete = [...protection].filter(([, p]) => /^(void flag only|status only|a billed booking is never deleted)\b/.test(p)).map(([t]) => t);

describe("db/roles/app_role.sql lists every protected table", () => {
  it("the schema overview it is checked against is made at the newest migration", () => {
    const newest = readdirSync(root("db/migrations")).filter(f => /^\d{3}_.*\.sql$/.test(f)).map(f => f.slice(0, 3)).sort().pop();
    expect(overview, "regenerate docs/ird/schema-overview.md (docs/ird/README.md) after a new migration").toContain(`(all migrations to ${newest})`);
    expect(protection.size).toBeGreaterThan(100);
  });
  it("every insert-only table is in insert_only, every void-only, status-only or never-deleted table in no_delete", () => {
    const io = list("insert_only"), nd = list("no_delete");
    expect(insertOnly.filter(t => t !== "row_history" && !ORDINARY_ON_PURPOSE.includes(t) && !io.includes(t)), "add these to insert_only in db/roles/app_role.sql").toEqual([]);
    expect(noDelete.filter(t => !ORDINARY_ON_PURPOSE.includes(t) && !nd.includes(t)), "add these to no_delete in db/roles/app_role.sql").toEqual([]);
    // and no name in the file that the database does not have (a typo is skipped silently by to_regclass)
    expect([...io, ...nd].filter(t => !protection.has(t))).toEqual([]);
    expect(ORDINARY_ON_PURPOSE.filter(t => !protection.has(t))).toEqual([]);
  });
  it("the protected-table count the docs give is the one the function prints", () => {
    const n = list("insert_only").length + list("no_delete").length + 1; // + row_history
    expect(n).toBe(28);
    expect(dbRoleDoc).toContain(`The count today is **${n}**`);
  });
});

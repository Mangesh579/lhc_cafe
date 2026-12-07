// Release review (owner, 2026-12-07): the same day posted twice at once must answer 409 "posted a moment ago", not 500.
// Migration 046 renamed posting_days' key (posting_days_pkey -> posting_days_book_day_pkey). These tests raise the real
// duplicate-key error on a database before 046 and on one after it, and check the guard recognises both. The race itself
// (two requests at the same moment) needs real PostgreSQL: it is run against copies in docs/golive/release-dec9/.
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { freshDb } from "./pgliteDb";
import { postedTwice } from "../lib/glPosting";

const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
async function duplicateError() {
  const ctx = await freshDb();
  try {
    for (const f of readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f) && true).sort()) await ctx.client.exec(readFileSync(dir + f, "utf8"));
    const cols = (await ctx.client.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'posting_days' AND column_name = 'book'`)).rows.length ? "book, " : "";
    const vals = cols ? "'lhc', " : "";
    await ctx.client.exec(`INSERT INTO posting_days (${cols}day, status, posted_by) VALUES (${vals}'2026-12-16', 'posted', 'a')`);
    try { await ctx.client.exec(`INSERT INTO posting_days (${cols}day, status, posted_by) VALUES (${vals}'2026-12-16', 'posted', 'b')`); } catch (e) { return e; }
    throw new Error("no duplicate-key error");
  } finally { await ctx.client.close(); }
}

describe("the same day posted twice at once answers 409 on both sides of migration 046", () => {
  it("before 046 (posting_days_pkey) the error is recognised", async () => {
    // the key as migration 014 made it (day alone), in its own schema: PostgreSQL names it posting_days_pkey
    const ctx = await freshDb();
    let e: any = null;
    try {
      await ctx.client.exec(`CREATE SCHEMA old; CREATE TABLE old.posting_days (day date PRIMARY KEY, status text NOT NULL, posted_by text NOT NULL);
        INSERT INTO old.posting_days VALUES ('2026-12-16', 'posted', 'a')`);
      try { await ctx.client.exec(`INSERT INTO old.posting_days VALUES ('2026-12-16', 'posted', 'b')`); } catch (x) { e = x; }
    } finally { await ctx.client.close(); }
    expect(String(e.constraint ?? e.message)).toMatch(/posting_days_pkey/);
    expect(postedTwice(e)).toBe(true);
  }, 120000);
  it("after 046 (posting_days_book_day_pkey) the error is recognised", async () => {
    const e: any = await duplicateError();
    expect(String(e.constraint ?? e.message)).toMatch(/posting_days_book_day_pkey/);
    expect(postedTwice(e)).toBe(true);
  }, 120000);
  it("other errors are not mistaken for it", () => {
    expect(postedTwice({ code: "23505", constraint: "journal_entries_source_idx" })).toBe(false);
    expect(postedTwice({ code: "23503", constraint: "posting_days_book_day_pkey" })).toBe(false);
    expect(postedTwice({ cause: { code: "23505", constraint: "posting_days_book_day_pkey" } })).toBe(true); // drizzle wraps the driver's error
  });
});

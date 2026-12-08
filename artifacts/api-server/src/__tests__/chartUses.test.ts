// Owner, 2026-12-07: Sulimha's chart. The admin may approve it while the accountant is unavailable (who and when recorded).
// "Where used" lists, for each account, the posting rules, opening lines, entries and references; an account a posting
// rule uses cannot be moved or deactivated (the rules are fixed in the app); every rename, move or deactivation's audit
// entry names the postings it touches. This file checks the list covers every code the rules post to.
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { freshDb } from "./pgliteDb";
import { RULE_USES } from "../lib/sulimhaChart";

const src = (f: string) => readFileSync(fileURLToPath(new URL(`../lib/${f}`, import.meta.url)), "utf8");

describe("Sulimha's posting rules and the where-used list", () => {
  it("every account code the rules post to is in RULE_USES", () => {
    const codes = new Set<string>();
    for (const f of ["sulimhaBooks.ts", "sulimhaMirror.ts"]) for (const m of src(f).matchAll(/"(S\d{4})"/g)) codes.add(m[1]);
    const missing = [...codes].filter(c => !RULE_USES[c]);
    expect(missing).toEqual([]);
  });
  it("the admin may approve the chart; who and when are recorded", async () => {
    const ctx = await freshDb();
    try {
      const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
      for (const f of readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f)).sort()) await ctx.client.exec(readFileSync(dir + f, "utf8"));
      const { approveChart } = await import("../lib/sulimhaChart");
      const log: any[] = [];
      await expect(approveChart(ctx.db as any, "sup1", "supervisor", null, log)).rejects.toThrow(/accountant or the admin approves/);
      const r: any = await approveChart(ctx.db as any, "owner", "admin", null, log);
      expect(r.approvedBy).toBe("owner");
      expect(r.approvedAt).toBeTruthy();
      expect(log.map(l => l.action)).toEqual(["sulimha chart approved"]);
      await expect(approveChart(ctx.db as any, "acct", "accountant", null, log)).rejects.toThrow(/approved by owner already/);
    } finally { await ctx.client.close(); }
  }, 180000);
});

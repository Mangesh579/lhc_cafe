// Build 11 round 3: the role lists the grid replaced and nothing used any more are deleted. This keeps them gone: no file
// defines them again and nothing imports them (a new check goes through can() or mayReq() in lib/access.ts).
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = fileURLToPath(new URL("..", import.meta.url));
const DEAD: Record<string, string[]> = {
  "routes/stays.ts": ["STAY_ROLES", "VIEW_ROLES", "BILL_ROLES"],
  "routes/receivables.ts": ["VIEW_ROLES", "WRITE_ROLES"],
  "routes/settlements.ts": ["VIEW_ROLES", "WRITE_ROLES"],
  "lib/school.ts": ["SCHOOL_VIEW", "SCHOOL_SETUP", "SCHOOL_ADMIT"],
  "routes/school.ts": ["FEE_COMPLETE"],
  "routes/hotel.ts": ["VIEW", "EDIT", "FX_EDIT", "OVERRIDE"],
  "routes/hotelFolio.ts": ["MONEY", "OUTCOME", "ADJUST"],
  "routes/purchases.ts": ["VIEW"],
};
const files = (d: string): string[] => readdirSync(d).flatMap(f => { const p = join(d, f); return statSync(p).isDirectory() ? (f === "__tests__" ? [] : files(p)) : /\.tsx?$/.test(f) ? [p] : []; });

describe("dead role lists", () => {
  it("are not defined again in their files", () => {
    const back = Object.entries(DEAD).flatMap(([f, names]) => { const s = readFileSync(join(SRC, f), "utf8"); return names.filter(n => new RegExp(`\\bconst ${n}\\b`).test(s)).map(n => `${f}: ${n}`); });
    expect(back).toEqual([]);
  });
  it("are imported by no file", () => {
    const names = [...new Set(Object.values(DEAD).flat())];
    const hits = files(SRC).flatMap(p => { const s = readFileSync(p, "utf8"); return [...s.matchAll(/import\s*\{([^}]*)\}/g)].flatMap(m => m[1].split(",").map(x => x.trim().split(/\s+as\s+/)[0])).filter(x => names.includes(x)).map(x => `${p}: ${x}`); });
    expect(hits).toEqual([]);
  });
});

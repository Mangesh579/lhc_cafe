// Build 3 Part B (procedure 6 ढ): the in-app Help is docs/help/*.md in the order of docs/help/topics.json. Every topic file
// is listed and loads, none is empty, every listed file exists, the manual covers the topics the procedure asks for, the
// "?" links (lhc-cafe/src/lib/helpTopics.ts HELP_FOR) name real topics, and no topic says CBMS is connected.
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL("../../../../docs/help/", import.meta.url));
const index = JSON.parse(readFileSync(dir + "topics.json", "utf8")) as { topics: { slug: string; title: string }[] };
const files = readdirSync(dir).filter(f => f.endsWith(".md"));
const body = (slug: string) => readFileSync(`${dir}${slug}.md`, "utf8");

describe("the Help topics", () => {
  it("every topic file is listed once, and every listed topic has its file", () => {
    const slugs = index.topics.map(t => t.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    expect(files.map(f => f.replace(/\.md$/, "")).sort()).toEqual([...slugs].sort());
  });
  it("each topic loads, starts with its title, and has real text", () => {
    for (const t of index.topics) {
      const md = body(t.slug);
      expect(md.split(/\r?\n/)[0], t.slug).toBe(`# ${t.title}`);
      const text = md.replace(/^# .*$/m, "").replace(/[#|*`\-\s]/g, "");
      expect(text.length, t.slug).toBeGreaterThan(200);
    }
  });
  it("covers the topics of the brief", () => {
    expect(index.topics.map(t => t.slug)).toEqual(["signing-in", "booking-check-in", "folio", "charges", "payments", "tax-invoice", "counter-sales", "credit-notes", "buying-without-a-bill", "reprint",
      "day-month-close", "registers", "audit-trail", "who-did-what", "roles-with-your-own-names", "backups", "data-export", "offline", "contacts"]);
  });
  it("the roles topic explains the kitchen and drinks split in the grid (Build 10)", () => {
    const md = body("signing-in");
    expect(md).toMatch(/Kitchen ingredients, waste and equipment/);
    expect(md).toMatch(/give the head barista a bundle with \*\*Kitchen ingredients, waste and equipment\*\*/);
    expect(md).not.toMatch(/head chef works on kitchen stock only|each department writes its own/i);
  });
  it("never says CBMS is connected", () => {
    for (const t of index.topics) {
      const md = body(t.slug);
      // every sentence that names CBMS says it is not connected
      for (const s of md.split(/(?<=[.!?])\s+/).filter(x => /CBMS/.test(x))) expect(s, t.slug).toMatch(/\bnot\*{0,2} connected/);
    }
  });
  it("has no owner fill-in in [brackets] (Build 8: IRD officers read the Help in the app)", () => {
    for (const t of index.topics) {
      const left = body(t.slug).match(/\[[^\]\n]+\](?!\()/g) ?? []; // a [link](address) is fine
      expect(left, t.slug).toEqual([]);
    }
  });
  it("the page links name real topics", () => {
    const src = readFileSync(fileURLToPath(new URL("../../../lhc-cafe/src/lib/helpTopics.ts", import.meta.url)), "utf8");
    const at = src.indexOf("export const HELP_FOR");
    const block = src.slice(at, src.indexOf("};", at));
    const named = [...block.matchAll(/:\s*"([a-z-]+)"/g)].map(m => m[1]);
    expect(named.length).toBeGreaterThan(10);
    for (const s of named) expect(index.topics.some(t => t.slug === s), s).toBe(true);
  });
});

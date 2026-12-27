// security-speed-audit: a text box never calls the server on every key. A search waits until typing pauses (setTimeout,
// 250-300 ms, as the customer searches do); before this, School > Admit called /accounts/customers once per key.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const WEB = path.resolve(__dirname, "../../../lhc-cafe/src");
const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap(d =>
  d.isDirectory() ? files(path.join(dir, d.name)) : d.name.endsWith(".tsx") ? [path.join(dir, d.name)] : []);

describe("search boxes are debounced", () => {
  it("no text field's onChange calls the server (apiJson, fetch or a search function) without a setTimeout", () => {
    const bad: string[] = [];
    for (const f of files(WEB)) fs.readFileSync(f, "utf8").split("\n").forEach((line, i) => {
      if (!/<(Input|input)\b/.test(line) || !/onChange=\{/.test(line) || /type="(checkbox|radio|file|date)"/.test(line)) return;
      const handler = line.slice(line.indexOf("onChange={"));
      if (/apiJson\(|fetch\(|[^a-zA-Z]search[A-Za-z]*\(/.test(handler) && !/setTimeout/.test(handler)) bad.push(`${path.relative(WEB, f)}:${i + 1}`);
    });
    expect(bad).toEqual([]);
  });

  it("School > Admit waits for typing to pause before it searches", () => {
    const school = fs.readFileSync(path.join(WEB, "pages/school.tsx"), "utf8");
    expect(school).toMatch(/function useCustomerSearch[\s\S]{0,400}setTimeout\([\s\S]{0,200}\/accounts\/customers[\s\S]{0,200}, 250\)/);
    expect(school).toContain("useCustomerSearch(q, setFound);");
    expect(school).toContain("useCustomerSearch(sponsorQ, setSponsors);");
  });
});

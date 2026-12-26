// Task guides (help-guides, owner's brief 2026-12-25): one Markdown file per guide in docs/guides/, with a small header
// between --- lines: id, title, area, page (its route), for (who), permissions (what lets a login do the task itself),
// approval (optional: what lets a login send it for approval instead), needs (the permission in words, the grid's label),
// before (the "Before you start" line), keywords, synonyms (other words staff use, Nepali too), related (guide ids).
// permissions and approval are keys (area:level or area:action): "a+b" or "a, b" means both, "a | b" means either.
// Parsed and searched in the browser, no server call (lib/guides.ts loads the files). Pure, so api-server's
// helpGuides.test.ts checks the keys, the routes, the button labels and the search with this same code.
export type Guide = { id: string; title: string; area: string; page: string; for: string; permissions: string[][]; approval: string[][];
  needs: string; before: string; keywords: string[]; synonyms: string[]; related: string[]; body: string };

const list = (s = "") => s.split(",").map(x => x.trim()).filter(Boolean);
// "a+b | c" -> [["a","b"],["c"]]: any one group, every key in it
const alts = (s = "") => s.split("|").map(g => g.split(/[,+]/).map(x => x.trim()).filter(Boolean)).filter(g => g.length);
export function parseGuide(src: string): Guide {
  const m = src.replace(/\r/g, "").match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) throw new Error("a guide starts with its header between --- lines");
  const h: Record<string, string> = {};
  for (const line of m[1].split("\n")) { const i = line.indexOf(":"); if (i > 0) h[line.slice(0, i).trim()] = line.slice(i + 1).trim(); }
  return { id: h.id ?? "", title: h.title ?? "", area: h.area ?? "", page: h.page ?? "", for: h.for ?? "", permissions: alts(h.permissions), approval: alts(h.approval),
    needs: h.needs ?? "", before: h.before ?? "",
    keywords: list(h.keywords), synonyms: list(h.synonyms), related: list(h.related), body: m[2].trim() };
}

// What a login can do with a guide: "do" it, send it for "approval", or it "needs" a permission. can(area, level-or-action)
// and page(route) are the login's own checks (lib/access.ts useAccess), so this stays pure.
export type GuideState = "do" | "approval" | "needs";
export function guideState(g: Guide, can: (area: string, level: string) => boolean, page: (path: string) => boolean): GuideState {
  if (!page(g.page)) return "needs";
  const any = (gs: string[][]) => gs.some(keys => keys.every(k => { const [area, level] = k.split(":"); return can(area, level || "view"); }));
  return any(g.permissions) ? "do" : any(g.approval) ? "approval" : "needs";
}

// words that say nothing about the task
const STOP = new Set("a an the i we to do does how can my our of in on for is it at and or with from this that what where when me you your want wants need please".split(" "));
const norm = (s: string) => s.toLowerCase().normalize("NFC");
const stem = (w: string) => /[a-z]/.test(w) && w.length > 4 ? w.replace(/(ing|ed|es|s)$/, "") : w;
export const words = (s: string) => norm(s).split(/[^\p{L}\p{N}\p{M}]+/u).filter(w => w && !STOP.has(w)).map(stem);

// a query word scores 3 in the title, keywords or synonyms and 1 in the steps; a word of 3 letters or more also matches
// the start of a longer word ("book" finds "booking"). Guides with no score, or under a third of the best, are left out; the best first.
export function searchGuides(guides: Guide[], query: string): Guide[] {
  const q = words(query);
  if (!q.length) return guides;
  const scored = guides.map(g => {
    const strong = words([g.title, g.area, ...g.keywords, ...g.synonyms].join(" "));
    const weak = words(g.body);
    const hit = (ws: string[], w: string) => ws.some(x => x === w || (w.length >= 3 && x.startsWith(w)));
    const score = q.reduce((n, w) => n + (hit(strong, w) ? 3 : hit(weak, w) ? 1 : 0), 0);
    return { g, score };
  }).filter(x => x.score > 0);
  const best = Math.max(0, ...scored.map(x => x.score));
  // a guide far below the best only shares a common word ("order" in its steps): left out
  return scored.filter(x => x.score * 3 >= best).sort((a, b) => b.score - a.score).map(x => x.g);
}

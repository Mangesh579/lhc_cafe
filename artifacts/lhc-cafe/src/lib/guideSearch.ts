// Task guides (help-guides, owner's brief 2026-12-25): one Markdown file per guide in docs/guides/, with a small header
// between --- lines: id, title, area, page (its route), for (who), permissions (what lets a login do the task itself),
// approval (optional: what lets a login send it for approval instead), needs (the permission in words, the grid's label),
// before (the "Before you start" line), keywords, synonyms (other words staff use, Nepali too), related (guide ids).
// Optional: approves (keys that let a login approve the task but not do it) with approvesText (what it then reads, e.g. "You can
// approve bills. To enter one, ask admin."); adminOnly: true for a task no permission key opens (fixed in the app as the admin's),
// with alsoRoles (roles the code lets do it too, e.g. a supervisor cancels today's paid bills); everyone: true for a task any
// login whose page opens can do (no key: signing in, printing, asking the admin; page /help opens for every login).
// permissions, approval and approves are keys (area:level or area:action): "a+b" or "a, b" means both, "a | b" means either.
// Parsed and searched in the browser, no server call (lib/guides.ts loads the files). Pure, so api-server's
// helpGuides.test.ts checks the keys, the routes, the button labels and the search with this same code.
export type Guide = { id: string; title: string; area: string; page: string; for: string; permissions: string[][]; approval: string[][];
  approves: string[][]; approvesText: string; adminOnly: boolean; alsoRoles: string[]; everyone: boolean; needs: string; before: string; keywords: string[]; synonyms: string[]; related: string[]; body: string };

const list = (s = "") => s.split(",").map(x => x.trim()).filter(Boolean);
// "a+b | c" -> [["a","b"],["c"]]: any one group, every key in it
const alts = (s = "") => s.split("|").map(g => g.split(/[,+]/).map(x => x.trim()).filter(Boolean)).filter(g => g.length);
export function parseGuide(src: string): Guide {
  const m = src.replace(/\r/g, "").match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) throw new Error("a guide starts with its header between --- lines");
  const h: Record<string, string> = {};
  for (const line of m[1].split("\n")) { const i = line.indexOf(":"); if (i > 0) h[line.slice(0, i).trim()] = line.slice(i + 1).trim(); }
  return { id: h.id ?? "", title: h.title ?? "", area: h.area ?? "", page: h.page ?? "", for: h.for ?? "", permissions: alts(h.permissions), approval: alts(h.approval),
    approves: alts(h.approves), approvesText: h.approvesText ?? "", adminOnly: h.adminOnly === "true", alsoRoles: list(h.alsoRoles), everyone: h.everyone === "true", needs: h.needs ?? "", before: h.before ?? "",
    keywords: list(h.keywords), synonyms: list(h.synonyms), related: list(h.related), body: m[2].trim() };
}

// What a login can do with a guide: "do" it, send it for "approval", only approve it ("approves"), "admin" (only the admin does
// it), or it "needs" a permission. can(area, level-or-action), page(route) and role are the login's own (lib/access.ts
// useAccess), so this stays pure.
// The areas in the order staff use them (owner, 2026-12-26); Help lists them so. A new area must be added here.
export const AREA_ORDER = ["For everyone", "Café", "Stock and buying", "Hotel", "Accounts and VAT", "School", "People and payroll", "Admin and settings"];

export type GuideState = "do" | "approval" | "approves" | "admin" | "needs";
export function guideState(g: Guide, can: (area: string, level: string) => boolean, page: (path: string) => boolean, role = ""): GuideState {
  if (g.adminOnly) return role === "admin" || g.alsoRoles.includes(role) ? "do" : "admin";
  if (g.everyone) return page(g.page) ? "do" : "needs";
  const any = (gs: string[][]) => gs.some(keys => keys.every(k => { const [area, level] = k.split(":"); return can(area, level || "view"); }));
  if (page(g.page)) { if (any(g.permissions)) return "do"; if (any(g.approval)) return "approval"; }
  return any(g.approves) ? "approves" : "needs";
}

// words that say nothing about the task ("in" stays: "sign in", "log in" and "check in" are phrases)
const STOP = new Set("a an the i we to do does how can my our of on for is it at and or with from this that what where when me you your want wants need please".split(" "));
const norm = (s: string) => s.toLowerCase().normalize("NFC");
const stem = (w: string) => /[a-z]/.test(w) && w.length > 4 ? w.replace(/(ing|ed|es|s)$/, "") : w;
export const words = (s: string) => norm(s).split(/[^\p{L}\p{N}\p{M}]+/u).filter(w => w && !STOP.has(w)).map(stem);

// A query word scores 3 when it is a word of the title, area, keywords or synonyms, 2 when it only starts one ("book" in
// "booking"; 3 letters or more), and 1 in the steps. A whole title, keyword or synonym of two words or more inside the query, or
// the query inside one, adds 4 ("take an order" is the POS guide's title). Guides under a third of the best score are left
// out; the best first.
export function searchGuides(guides: Guide[], query: string): Guide[] {
  const q = words(query);
  if (!q.length) return guides;
  const scored = guides.map(g => {
    const phrases = [g.title, ...g.keywords, ...g.synonyms].map(words).filter(p => p.length >= 2);
    const strong = words([g.title, g.area, ...g.keywords, ...g.synonyms].join(" "));
    const weak = words(g.body);
    const starts = (ws: string[], w: string) => w.length >= 3 && ws.some(x => x.startsWith(w));
    let score = q.reduce((n, w) => n + (strong.includes(w) ? 3 : starts(strong, w) ? 2 : weak.includes(w) || starts(weak, w) ? 1 : 0), 0);
    if (phrases.some(p => p.every(w => q.includes(w)) || (q.length >= 2 && q.every(w => p.includes(w))))) score += 4;
    return { g, score };
  }).filter(x => x.score > 0);
  const best = Math.max(0, ...scored.map(x => x.score));
  // a guide far below the best only shares a common word ("order" in its steps): left out
  return scored.filter(x => x.score * 3 >= best).sort((a, b) => b.score - a.score).map(x => x.g);
}

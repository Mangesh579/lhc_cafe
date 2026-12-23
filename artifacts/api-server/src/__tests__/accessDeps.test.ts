// Page access, recommendations (owner, 2026-12-02): which other areas each page's screens read or change. Built from the
// code itself: each page (its address in the web app's PAGE_GATE) -> its component and everything it imports -> every API
// route those files call -> that route's area (lib/access.ts). A route the page's own areas do not cover is a dependency:
// a role given the page without it gets a partly broken screen, so Users > Page access recommends it.
// The result is committed in src/lib/access-deps.json; this test fails when it is out of date
// (ACCESS_DEPS_WRITE=1 rewrites it).
import { it, expect, vi } from "vitest";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
vi.mock("@workspace/db", () => ({ db: {}, roleAreaAccessTable: {} }));

const API = fileURLToPath(new URL("../", import.meta.url));
const WEB = join(API, "../../lhc-cafe/src");
const OUT = join(API, "lib/access-deps.json");
// helper modules a page imports for a function (apiJson, amounts, download buttons), not for the screens' calls they hold
const SKIP_FILES = (rel: string) => rel.startsWith("lib/") || rel === "components/reports/common.tsx";

function resolveImport(from: string, spec: string): string | null {
  const base = spec.startsWith("@/") ? join(WEB, spec.slice(2)) : spec.startsWith(".") ? join(dirname(from), spec) : null;
  if (!base) return null;
  for (const ext of [".tsx", ".ts", "/index.tsx", "/index.ts"]) if (existsSync(base + ext)) return base + ext;
  return null;
}
function filesOf(entry: string, seen = new Set<string>()): Set<string> {
  if (seen.has(entry)) return seen;
  seen.add(entry);
  for (const m of readFileSync(entry, "utf8").matchAll(/^import [^;]*? from ["']([^"']+)["']/gm)) {
    const f = resolveImport(entry, m[1]);
    if (f && !f.includes(`${join("components", "ui")}`)) filesOf(f, seen);
  }
  return seen;
}

export async function buildDeps() {
  const { specOf, specLevel } = await import("../lib/access");
  const baseline = JSON.parse(readFileSync(join(API, "__tests__/fixtures/access-baseline.json"), "utf8"));
  const routes = Object.keys(baseline).map(k => { const [method, path] = k.split(" "); return { key: k, method, re: new RegExp("^" + path.replace(/:\w+/g, "[^/]+") + "$") }; });
  // the web app's page gates and the component of each page
  const gateSrc = readFileSync(join(WEB, "lib/access.ts"), "utf8");
  const gates = [...gateSrc.matchAll(/"(\/[^"]*)": \{ areas: \[([^\]]*)\]/g)].map(m => ({ page: m[1], areas: [...m[2].matchAll(/"(\w+)"/g)].map(x => x[1]) }));
  const app = readFileSync(join(WEB, "App.tsx"), "utf8");
  const compFile = (page: string) => {
    const comp = new RegExp(`<Route path="${page.replace(/[/]/g, "\\/")}" component=\\{(\\w+)\\}`).exec(app)?.[1];
    // a page is imported directly, or loaded on first use (fix-speed-2: const X = lazyPage(() => import("...")))
    const imp = comp && (new RegExp(`import ${comp} from "([^"]+)"`).exec(app)?.[1] ?? new RegExp(`const ${comp} = lazyPage\\(\\(\\) => import\\("([^"]+)"\\)\\)`).exec(app)?.[1]);
    return imp ? resolveImport(join(WEB, "App.tsx"), imp) : null;
  };
  const deps: Record<string, { page: string; needs: string[]; level: "view" | "edit"; routes: string[] }[]> = {};
  for (const g of gates) {
    const entry = compFile(g.page);
    if (!entry) continue;
    const found = new Map<string, { needs: string[]; level: "view" | "edit"; routes: string[] }>();
    for (const f of [...filesOf(entry)].sort()) {
      const rel = f.slice(WEB.length + 1).replace(/\\/g, "/");
      if (SKIP_FILES(rel)) continue;
      const s = readFileSync(f, "utf8");
      for (const mm of s.matchAll(/[`"'](?:\$\{API_BASE\})?(?:\/api)?(\/[a-z][a-z0-9-]*(?:\/[^`"'?\s]*)?)/g)) {
        const raw = mm[1].replace(/\$\{[^}]+\}/g, "1").replace(/\/+$/, "");
        const hits = routes.filter(r => r.re.test(raw)).sort((a, b) => a.key.split(":").length - b.key.split(":").length); // a literal path beats /:id, as Express mounts it first
        if (!hits.length) continue;
        const near = s.slice(mm.index!, mm.index! + 300);
        const meth = /method:\s*["'](POST|PATCH|PUT|DELETE)/.exec(near)?.[1] ?? /^[^)]*,\s*["'](POST|PATCH|PUT|DELETE)["']/.exec(near)?.[1] ?? "GET";
        const r = hits.find(h => h.method === meth) ?? hits.find(h => h.method === "GET") ?? hits[0];
        const sp: any = specOf(r.key);
        if (!sp || typeof sp === "string") continue; // fixed or signed in: the grid does not decide it
        if (sp.areas.some((a: string) => g.areas.includes(a))) continue; // the page's own area covers it
        const id = `${sp.areas.join("|")}.${specLevel(sp)}`;
        const d = found.get(id) ?? { needs: sp.areas as string[], level: specLevel(sp), routes: [] as string[] };
        if (!d.routes.includes(r.key)) d.routes.push(r.key);
        found.set(id, d);
      }
    }
    for (const a of g.areas) for (const d of found.values()) (deps[a] ??= []).push({ page: g.page, ...d, routes: [...d.routes].sort() });
  }
  for (const a of Object.keys(deps)) deps[a].sort((x, y) => (x.page + x.needs.join()).localeCompare(y.page + y.needs.join()));
  return Object.fromEntries(Object.entries(deps).sort(([a], [b]) => a.localeCompare(b)));
}

it("access-deps.json matches what the pages call (run with ACCESS_DEPS_WRITE=1 after changing a page or the access map)", async () => {
  const now = await buildDeps();
  if (process.env.ACCESS_DEPS_WRITE) { writeFileSync(OUT, JSON.stringify(now, null, 1) + "\n"); return; }
  expect(JSON.parse(readFileSync(OUT, "utf8"))).toEqual(now);
});

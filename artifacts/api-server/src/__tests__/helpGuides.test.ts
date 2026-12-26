// help-guides (owner's brief 2026-12-25): the task guides in docs/guides/*.md, one file per guide with a small header
// (lhc-cafe/src/lib/guideSearch.ts). Each guide parses and has its parts; its permission keys exist in the access map
// (lib/access.ts) and its words name the grid's label; its page is a route of the web app with a page gate; every label it
// puts in bold (a button, a field, a tab) and every message it quotes is found in the web or API code; its related guides
// exist; and the Help search finds each pilot guide first from five things staff say (a Nepali phrase among them).
import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { AREA, actionsOf, effectiveOf, builtinAreas, builtinActions } from "../lib/access";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const DIR = join(ROOT, "docs/guides");
const WEB = join(ROOT, "artifacts/lhc-cafe/src");
const API = join(ROOT, "artifacts/api-server/src");
type Guide = { id: string; title: string; area: string; page: string; for: string; permissions: string[][]; approval: string[][]; needs: string; before: string; keywords: string[]; synonyms: string[]; related: string[]; body: string };
type State = "do" | "approval" | "needs";
let parseGuide: (src: string) => Guide;
let searchGuides: (gs: Guide[], q: string) => Guide[];
let guideState: (g: Guide, can: (area: string, level: string) => boolean, page: (path: string) => boolean) => State;
// the web app's file, loaded by path (it is outside this package's TypeScript project)
const SEARCH = "../../../lhc-cafe/src/lib/guideSearch";
beforeAll(async () => { ({ parseGuide, searchGuides, guideState } = await import(/* @vite-ignore */ SEARCH)); });

const files = readdirSync(DIR).filter(f => f.endsWith(".md"));
const guides = () => files.map(f => ({ file: f, g: parseGuide(readFileSync(join(DIR, f), "utf8")) }));
const walk = (d: string): string[] => readdirSync(d).flatMap(f => { const p = join(d, f); return statSync(p).isDirectory() ? (f === "__tests__" ? [] : walk(p)) : /\.tsx?$/.test(f) ? [p] : []; });
// the code's text as the screen shows it (JSX writes ' and " as entities)
let code = "";
const codeText = () => code ||= [...walk(WEB), ...walk(API)].map(p => readFileSync(p, "utf8")).join("\n").replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

// the labels a guide names: **bold** in its text; a bullet that starts with a bold problem ("**Save is grey.**") is the
// problem, not a label, but a message quoted in it ("Not booked") is checked, each piece around "..." on its own
const named = (body: string) => body.split("\n").flatMap(line => {
  const out: string[] = [];
  const lead = line.match(/^-\s+\*\*(.+?)\*\*/);
  let rest = line;
  if (lead) { for (const q of lead[1].matchAll(/"([^"]+)"/g)) out.push(...q[1].split("...").map(s => s.trim()).filter(s => s.length >= 4)); rest = line.slice(lead[0].length); }
  for (const b of rest.matchAll(/\*\*(.+?)\*\*/g)) out.push(b[1]);
  return out;
});

describe("the task guides", () => {
  it("are there: the three pilot guides, one file each, named by their id", () => {
    const gs = guides();
    expect(gs.map(x => x.g.id).sort()).toEqual(["hotel-new-booking", "pos-take-order", "purchase-supplier-bill"]);
    for (const { file, g } of gs) expect(file, g.id).toBe(`${g.id}.md`);
  });
  it("each has its header and its parts: who it is for, the permission, numbered steps, what can go wrong", () => {
    for (const { g } of guides()) {
      for (const k of ["title", "area", "page", "for", "needs", "before"] as const) expect(g[k], `${g.id} ${k}`).not.toBe("");
      expect(g.permissions.length, g.id).toBeGreaterThan(0);
      expect(g.keywords.length + g.synonyms.length, g.id).toBeGreaterThan(5);
      expect(g.body, g.id).toMatch(/^## Steps\n\n1\. /m);
      expect(g.body, g.id).toMatch(/^## What can go wrong\n\n- /m);
    }
  });
  it("every permission key exists in the access map, and the words name the grid's label", () => {
    for (const { g } of guides()) {
      for (const p of [...g.permissions, ...g.approval].flat()) {
        const [area, level = "view"] = p.split(":");
        const a = AREA.get(area);
        expect(a, `${g.id}: ${area}`).toBeTruthy();
        expect([...a!.levels, ...actionsOf(a!)], `${g.id}: ${p}`).toContain(level);
      }
      // each way of doing it names at least one of its pages' labels in "needs"
      for (const keys of g.permissions) expect(keys.some(k => g.needs.includes(`"${AREA.get(k.split(":")[0])!.label}"`)), `${g.id}: ${keys}`).toBe(true);
    }
  });
  it("one step is one action; optional detail goes in an 'Only if' note", () => {
    for (const { g } of guides()) {
      const steps = g.body.split("## What can go wrong")[0];
      for (const line of steps.split("\n").filter(l => /^\d+\. /.test(l))) expect(line.length, `${g.id}: ${line}`).toBeLessThan(200);
      expect(steps, g.id).toMatch(/^\s+- Only if /m);
    }
  });
  // a role's built-in access, checked the way the web's useAccess().can does (the admin passes everything)
  const canOf = (role: string) => {
    const eff = effectiveOf([builtinAreas(`std:${role}`)], [builtinActions(`std:${role}`)]);
    return (area: string, level: string) => role === "admin" || (level === "view" || level === "edit" ? !!eff[area]?.[level] : !!eff[area]?.acts.includes(level));
  };
  const open = () => true;
  const bill = () => guides().find(x => x.g.id === "purchase-supplier-bill")!.g;
  it("state 1, You can do this: the admin and the accountant enter the bill themselves", () => {
    expect(guideState(bill(), canOf("admin"), open)).toBe("do");
    expect(guideState(bill(), canOf("accountant"), open)).toBe("do");
  });
  it("state 2, it goes for approval: the head chef and the head barista send the bill", () => {
    expect(guideState(bill(), canOf("head_chef"), open)).toBe("approval");
    expect(guideState(bill(), canOf("head_barista"), open)).toBe("approval");
    // a login that enters bills but approves neither department sends them too (purchase-bill.tsx waits)
    const entersOnly = (area: string, level: string) => area === "purchases" && level === "edit";
    expect(guideState(bill(), entersOnly, open)).toBe("approval");
  });
  it("state 3, Needs permission: reception and staff, and any login whose page does not open", () => {
    expect(guideState(bill(), canOf("reception"), open)).toBe("needs");
    expect(guideState(bill(), canOf("staff"), open)).toBe("needs");
    expect(guideState(bill(), canOf("admin"), () => false)).toBe("needs");
    const booking = guides().find(x => x.g.id === "hotel-new-booking")!.g;
    expect(guideState(booking, canOf("reception"), open)).toBe("do");
    expect(guideState(booking, canOf("head_chef"), open)).toBe("needs");
  });
  it("its page is a route of the web app, with a page gate", () => {
    const app = readFileSync(join(WEB, "App.tsx"), "utf8");
    const gates = readFileSync(join(WEB, "lib/access.ts"), "utf8");
    for (const { g } of guides()) {
      const path = g.page.split("?")[0];
      expect(app, g.id).toContain(`<Route path="${path}"`);
      expect(gates, g.id).toContain(`"${path}": {`);
    }
  });
  it("every button, field and message it names is in the code", () => {
    const text = codeText();
    for (const { g } of guides()) {
      const labels = named(g.body);
      expect(labels.length, g.id).toBeGreaterThan(10);
      for (const l of labels) expect(text.includes(l), `${g.id}: "${l}" is not in the web or API code`).toBe(true);
    }
  });
  it("related guides exist", () => {
    const ids = new Set(guides().map(x => x.g.id));
    for (const { g } of guides()) for (const r of g.related) expect(ids.has(r), `${g.id} -> ${r}`).toBe(true);
  });
  it("the search finds each guide first from five things staff say, Nepali too", () => {
    const gs = guides().map(x => x.g);
    const said: Record<string, string[]> = {
      "pos-take-order": ["take an order", "table 5 wants two coffees", "how do I send a KOT to the kitchen", "new order for takeaway", "अर्डर लिने"],
      "purchase-supplier-bill": ["enter a supplier bill", "the vegetable man gave me a bill", "add a purchase", "record what we bought from the supplier", "सप्लायरको बिल"],
      "hotel-new-booking": ["book a room", "a guest wants a room for tomorrow", "new reservation", "booking from Booking.com", "कोठा बुक गर्ने"],
    };
    for (const [id, phrases] of Object.entries(said)) for (const p of phrases) expect(searchGuides(gs, p)[0]?.id, p).toBe(id);
    expect(searchGuides(gs, "")).toHaveLength(gs.length);
    expect(searchGuides(gs, "payroll salary slip")).toEqual([]);
  });
});

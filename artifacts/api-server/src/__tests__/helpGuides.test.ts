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
type Guide = { id: string; title: string; area: string; page: string; for: string; permissions: string[][]; approval: string[][]; approves: string[][]; approvesText: string; adminOnly: boolean; alsoRoles: string[]; needs: string; before: string; keywords: string[]; synonyms: string[]; related: string[]; body: string };
type State = "do" | "approval" | "approves" | "admin" | "needs";
let parseGuide: (src: string) => Guide;
let searchGuides: (gs: Guide[], q: string) => Guide[];
let guideState: (g: Guide, can: (area: string, level: string) => boolean, page: (path: string) => boolean, role?: string) => State;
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

// five things staff say for each guide (one in Nepali); the search must find that guide first
const said: Record<string, string[]> = {
  "pos-take-order": ["take an order", "table 5 wants two coffees", "how do I send a KOT to the kitchen", "new order for takeaway", "अर्डर लिने"],
  "purchase-supplier-bill": ["enter a supplier bill", "the vegetable man gave me a bill", "add a purchase", "record what we bought from the supplier", "सप्लायरको बिल"],
  "hotel-new-booking": ["book a room", "a guest wants a room for tomorrow", "new reservation", "booking from Booking.com", "कोठा बुक गर्ने"],
  "pos-missed-order": ["I forgot to enter an order", "missed order", "enter yesterday's order", "order served earlier not punched", "बिर्सिएको अर्डर"],
  "orders-take-payment": ["guest wants to pay", "take payment", "mark the bill paid", "pay by QR", "बिल तिर्ने"],
  "orders-split-or-credit": ["split the bill", "half cash half card", "customer will pay later", "put it on credit", "उधारो"],
  "orders-remove-item": ["remove an item from the bill", "void an item", "guest changed their mind", "cancel a KOT", "गलत अर्डर"],
  "orders-nc": ["free meal for the owner's guest", "complimentary", "staff meal", "on the house", "फ्री खाना"],
  "order-log-find": ["find an old order", "order history", "what did table 3 order yesterday", "look up last week's orders", "पुरानो अर्डर"],
  "menu-add-item": ["add a new dish to the menu", "change the price of cappuccino", "new menu item", "add a recipe", "मेनु"],
  "menu-sold-out": ["the cake is sold out", "item finished", "mark not available", "take it off the menu today", "सकियो"],
  "cash-drawer-day": ["open the drawer", "close the day", "count the cash at night", "opening cash", "दराज बन्द"],
  "cash-drawer-petty-cash": ["petty cash", "paid for coriander from the drawer", "take money from the drawer", "small expense payout", "खुद्रा खर्च"],
  "tables-open-qr": ["open a table for QR", "guests cannot order on QR", "close the table", "QR not working", "टेबल खोल्ने"],
  "ingredient-add": ["add a new ingredient", "new raw material", "change the unit of an ingredient", "add milk to stock items", "कच्चा पदार्थ"],
  "buying-pack": ["milk comes in packets", "set a pack size", "bought by the box", "12 in a crate", "प्याकेट"],
  "stock-count": ["count the stock", "stocktake", "check how much is left on the shelf", "monthly count", "स्टक गन्ने"],
  "stock-request": ["the stock is wrong", "milk spoiled", "adjust stock", "dropped a bottle", "स्टक मिलाउने"],
  "purchase-cash-voucher": ["bought at the market with no bill", "seller gave no bill", "cash voucher", "lost the bill from the market", "बिल नभएको खरिद"],
  "purchase-add-missing": ["forgot a line on the bill", "add missing items", "the bill has a second page", "one item left off the bill", "छुटेको सामान"],
  "purchase-correct-bill": ["correct a bill", "typed the wrong quantity on a bill", "fix a saved bill", "wrong price on bill", "बिल सच्याउने"],
  "hotel-check-in": ["check in a guest", "the guest has arrived", "guest is here with passport", "give the room key", "चेक इन"],
  "hotel-check-out": ["check out a guest", "the guest is leaving", "final room bill", "settle the room", "चेक आउट"],
  "hotel-change-stay": ["guest wants one more night", "move to another room", "change the dates", "extend the stay", "अर्को कोठा"],
  "hotel-cancel-booking": ["cancel a booking", "guest never came", "no-show", "the guest cancelled", "बुकिङ रद्द"],
  "hotel-housekeeping": ["room is clean", "start cleaning", "mark the room ready", "housekeeping", "कोठा सफा"],
  "order-cancel-paid-bill": ["cancel a paid bill", "refund the guest", "the order was entered twice and paid", "give the money back", "बिल रद्द"],
  "order-reprint": ["reprint a bill", "guest lost the bill", "print the KOT again", "copy of the bill", "बिल फेरि छाप्ने"],
  "menu-retire-item": ["retire a menu item", "we stopped making the club sandwich", "delete a dish that was sold", "discontinued item", "मेनुबाट हटाउने"],
  "cash-drawer-reopen": ["reopen the drawer day", "closed the drawer too early", "recount the cash after closing", "open the closed day again", "दराज फेरि खोल्ने"],
};

describe("the task guides", () => {
  it("are there: one file each, named by their id, every one with its staff phrases below, at most 8 on one page", () => {
    const gs = guides();
    expect(gs.map(x => x.g.id).sort()).toEqual(Object.keys(said).sort());
    for (const { file, g } of gs) expect(file, g.id).toBe(`${g.id}.md`);
    const perPage = new Map<string, number>();
    for (const { g } of gs) perPage.set(g.page, (perPage.get(g.page) ?? 0) + 1);
    for (const [page, n] of perPage) expect(n, page).toBeLessThanOrEqual(8);
  });
  it("each has its header and its parts: who it is for, the permission, numbered steps, what can go wrong", () => {
    for (const { g } of guides()) {
      for (const k of ["title", "area", "page", "for", "needs", "before"] as const) expect(g[k], `${g.id} ${k}`).not.toBe("");
      // a task no permission key opens is adminOnly, with no keys; every other guide has its keys
      if (g.adminOnly) expect([...g.permissions, ...g.approval, ...g.approves], g.id).toEqual([]);
      else expect(g.permissions.length, g.id).toBeGreaterThan(0);
      if (g.approves.length) expect(g.approvesText, g.id).toMatch(/^You can approve .+\. To enter one, ask admin\.$/);
      expect(g.keywords.length + g.synonyms.length, g.id).toBeGreaterThan(5);
      expect(g.body, g.id).toMatch(/^## Steps\n\n(.+\n)?1\. /m); // a short lead line ("To open the day:") may come first
      expect(g.body, g.id).toMatch(/^## What can go wrong\n\n- /m);
    }
  });
  it("every permission key exists in the access map, and the words name the grid's label", () => {
    for (const { g } of guides()) {
      for (const p of [...g.permissions, ...g.approval, ...g.approves].flat()) {
        const [area, level = "view"] = p.split(":");
        const a = AREA.get(area);
        expect(a, `${g.id}: ${area}`).toBeTruthy();
        expect([...a!.levels, ...actionsOf(a!)], `${g.id}: ${p}`).toContain(level);
      }
      // each way of doing it names at least one of its pages' labels in "needs"
      for (const keys of g.permissions) expect(keys.some(k => g.needs.includes(`"${AREA.get(k.split(":")[0])!.label}"`)), `${g.id}: ${keys}`).toBe(true);
    }
  });
  it("one step is one action (a short line); optional detail goes in an 'Only if' note", () => {
    for (const { g } of guides()) {
      const steps = g.body.split("## What can go wrong")[0];
      for (const line of steps.split("\n").filter(l => /^\d+\. /.test(l))) expect(line.length, `${g.id}: ${line}`).toBeLessThan(200);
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
  it("an approver who cannot enter the bill: You can approve bills. To enter one, ask admin.", () => {
    // the supervisor approves both departments' bills, but the bill form does not open for them (web PAGE_GATE /purchases/new)
    expect(guideState(bill(), canOf("supervisor"), () => false, "supervisor")).toBe("approves");
    expect(bill().approvesText).toBe("You can approve bills. To enter one, ask admin.");
    expect(guideState(bill(), canOf("reception"), () => false, "reception")).toBe("needs");
  });
  it("state 4, Only the admin can do this: a task no permission key opens", () => {
    const g = (id: string) => guides().find(x => x.g.id === id)!.g;
    for (const id of ["order-reprint", "cash-drawer-reopen", "order-cancel-paid-bill"]) {
      expect(g(id).adminOnly, id).toBe(true);
      expect(guideState(g(id), canOf("admin"), open, "admin"), id).toBe("do");
      expect(guideState(g(id), canOf("accountant"), open, "accountant"), id).toBe("admin");
      expect(guideState(g(id), canOf("reception"), open, "reception"), id).toBe("admin");
    }
    // the code lets a supervisor cancel today's paid bills too (order-log.tsx canCancel)
    expect(guideState(g("order-cancel-paid-bill"), canOf("supervisor"), open, "supervisor")).toBe("do");
    expect(guideState(g("order-reprint"), canOf("supervisor"), open, "supervisor")).toBe("admin");
  });
  it("state 3, Needs permission: reception and staff, and any login whose page does not open", () => {
    expect(guideState(bill(), canOf("reception"), open)).toBe("needs");
    expect(guideState(bill(), canOf("staff"), open)).toBe("needs");
    expect(guideState(bill(), canOf("head_chef"), () => false, "head_chef")).toBe("needs");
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
      expect(labels.length, g.id).toBeGreaterThan(3);
      for (const l of labels) expect(text.includes(l), `${g.id}: "${l}" is not in the web or API code`).toBe(true);
    }
  });
  it("related guides exist", () => {
    const ids = new Set(guides().map(x => x.g.id));
    for (const { g } of guides()) for (const r of g.related) expect(ids.has(r), `${g.id} -> ${r}`).toBe(true);
  });
  it("the search finds each guide first from five things staff say, Nepali too", () => {
    const gs = guides().map(x => x.g);
    const wrong = Object.entries(said).flatMap(([id, phrases]) => phrases.map(p => [p, id, searchGuides(gs, p)[0]?.id]).filter(([, want, got]) => got !== want)).map(x => x.join(" -> "));
    expect(wrong, "phrase, wanted, found first").toEqual([]);
    expect(searchGuides(gs, "")).toHaveLength(gs.length);
    expect(searchGuides(gs, "payroll salary")).toEqual([]); // no guide yet: the screen offers Ask admin
  });
});

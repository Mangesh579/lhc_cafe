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
type Guide = { id: string; title: string; area: string; page: string; for: string; permissions: string[][]; approval: string[][]; approves: string[][]; approvesText: string; adminOnly: boolean; alsoRoles: string[]; everyone: boolean; needs: string; before: string; keywords: string[]; synonyms: string[]; related: string[]; body: string };
type State = "do" | "approval" | "approves" | "admin" | "needs";
let parseGuide: (src: string) => Guide;
let AREA_ORDER: string[];
let searchGuides: (gs: Guide[], q: string) => Guide[];
let guideState: (g: Guide, can: (area: string, level: string) => boolean, page: (path: string) => boolean, role?: string) => State;
// the web app's file, loaded by path (it is outside this package's TypeScript project)
const SEARCH = "../../../lhc-cafe/src/lib/guideSearch";
beforeAll(async () => { ({ parseGuide, searchGuides, guideState, AREA_ORDER } = await import(/* @vite-ignore */ SEARCH)); });

const files = readdirSync(DIR).filter(f => f.endsWith(".md"));
// read once: reading every guide again for each look-up took one test past 20 s on a loaded machine
const parse = () => files.map(f => ({ file: f, g: parseGuide(readFileSync(join(DIR, f), "utf8")) }));
let parsed: ReturnType<typeof parse> | null = null;
const guides = () => parsed ??= parse();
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
  "orders-give-discount": ["give a discount on one item", "10% off the bill", "the guest complained, take money off", "discount for a regular guest", "छुट दिने"],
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
  "order-change-payment-method": ["it was QR not cash", "marked cash by mistake", "wrong card machine", "change the payment method", "भुक्तानी गल्ती"],
  "order-reprint": ["reprint a bill", "guest lost the bill", "print the KOT again", "copy of the bill", "बिल फेरि छाप्ने"],
  "menu-retire-item": ["retire a menu item", "we stopped making the club sandwich", "delete a dish that was sold", "discontinued item", "मेनुबाट हटाउने"],
  "cash-drawer-reopen": ["reopen the drawer day", "closed the drawer too early", "recount the cash after closing", "open the closed day again", "दराज फेरि खोल्ने"],
  // batch 2 (owner's brief 2026-12-26 part 3)
  "receivable-receive-payment": ["receive a payment from a credit customer", "the customer paid their credit", "collect the dues", "record a receipt voucher", "उधारो तिरे"],
  "receivable-see-balance": ["how much does this customer owe", "check the customer balance", "who has not paid", "overdue credit bills", "बाँकी कति छ"],
  "settlement-record": ["record a card settlement", "the card money came to the bank", "POS settlement", "QR money reached the bank", "कार्डको पैसा बैंकमा"],
  "expense-add": ["record an expense", "enter the electricity bill", "pay the rent", "gas cylinder bill", "बिजुलीको बिल"],
  "supplier-pay": ["pay a supplier", "pay the milk supplier", "give a cheque to the supplier", "clear supplier dues", "सप्लायरलाई भुक्तानी"],
  "supplier-return-debit-note": ["return goods to the supplier", "debit note", "send back spoiled milk", "wrong delivery returned", "सामान फिर्ता"],
  "accounting-post-day": ["post a day to the books", "post yesterday", "daily posting", "put the day in the ledger", "पोस्ट गर्ने"],
  "accounting-close-month": ["close the month", "month end closing", "lock the month", "close Poush", "महिना बन्द"],
  "hotel-vat-return": ["file the VAT return", "wrong acknowledgement number", "void a VAT filing", "when is Sulimha VAT due", "भ्याट विवरण"],
  "report-download": ["download a report", "profit and loss in Excel", "send the accounts as PDF", "trial balance report", "रिपोर्ट"],
  "school-admit": ["admit a student", "new student for the barista course", "enrol in a batch", "register a student", "विद्यार्थी भर्ना"],
  "school-fee-payment": ["take a course fee payment", "the student paid the fee", "second instalment", "collect the course fee", "कोर्सको पैसा"],
  "school-course-batch": ["add a course", "open a new batch", "start the morning class", "new class from Magh", "नयाँ कोर्स"],
  "school-fees-due": ["which course fees are due", "pending fees", "students owing money", "unpaid course fees", "बाँकी शुल्क"],
  "school-withdraw": ["withdraw a student", "the student left the course", "cancel the admission", "student wants to stop", "विद्यार्थी छोड्यो"],
  "school-complete": ["mark the course completed", "give the certificate", "student finished the course", "course done", "प्रमाणपत्र"],
  "staff-shift-schedule": ["set the shift schedule", "duty roster", "change working hours", "morning shift timing", "सिफ्ट"],
  "payroll-add-employee": ["add an employee", "new staff joined", "put someone on salary", "add a waiter to payroll", "नयाँ कर्मचारी"],
  "payroll-prepare": ["prepare the payroll", "make the salary sheet", "monthly salary draft", "payslips for this month", "तलबको हिसाब"],
  "payroll-approve": ["approve the payroll", "approve the salaries", "sign off the salary sheet", "no payroll this month", "तलब स्वीकृत"],
  "payroll-pay": ["pay salaries", "staff wants an advance", "salary to the bank", "give salary in cash", "पेश्की"],
  "users-add-login": ["add a login for a new staff member", "create a user", "make an account for the new waiter", "new user for reception", "लगइन बनाउने"],
  "users-page-access": ["give a role access to a page", "let the supervisor see expenses", "give permission", "unlock a page for staff", "अनुमति दिने"],
  "accountant-questions": ["print the questions for the accountant", "what did the accountant say", "ask the accountant a tax question", "the accountant's question sheet", "लेखापाललाई प्रश्न"],
  "tickets-answer": ["answer a staff question", "reply to the help request", "someone asked a question", "close the question", "प्रश्नको जवाफ"],
  "loyalty-add-member": ["add a loyalty member", "the guest wants to join loyalty", "make a member", "sign up for points", "लोयल्टी सदस्य"],
  "reward-give": ["give a loyalty reward", "redeem points for a free coffee", "reward for the reel", "the guest posted on Instagram", "इनाम"],
  "data-export": ["download the data export", "export the records for IRD", "give the data to the auditor", "export as XML", "डाटा डाउनलोड"],
  "activity-log": ["read the activity log", "who changed the price", "who did what", "check what staff did yesterday", "कसले के गर्यो"],
  "sign-in-password": ["change my password", "how do I sign in", "I cannot log in", "new password for myself", "पासवर्ड फेर्ने"],
  "users-reset-password": ["reset a staff member's password", "staff forgot password", "set a new password for him", "he is locked out", "पासवर्ड बिर्सियो"],
  "sulimha-purchase-correct": ["correct a sulimha bill", "sulimha purchase bill is wrong", "wrong VAT on a sulimha bill", "hotel supplier bill typed wrong", "सुलिम्हाको बिल सच्याउने"],
  "sulimha-journal": ["post a journal for sulimha", "monthly entry for paper invoices", "reverse a sulimha journal", "journal voucher in the hotel books", "सुलिम्हा जर्नल"],
  "users-disable-login": ["disable a login", "staff left the job", "block his login", "let him sign in again", "लगइन बन्द"],
  "reprint-ask": ["ask for a reprint", "request a copy from the admin", "ask the admin to print again", "permission to reprint", "कपी माग्ने"],
  "reprint-approve": ["approve a reprint", "someone asked to print a bill again", "allow the reprint", "reject a reprint request", "बिल छाप्न स्वीकृति"],
  "print-trouble": ["the bill will not print", "KOT did not come out", "printer not working", "nothing prints", "प्रिन्ट भएन"],
  "app-slow-offline": ["the app is slow", "no internet", "page will not load", "app stuck", "एप चलेन"],
  "ask-admin-read-answer": ["how do I ask the admin", "send a question to the admin", "where is my answer", "I do not know how to do this", "एडमिनलाई सोध्ने"],
};

describe("the task guides", () => {
  it("are there: one file each, named by their id, every one with its staff phrases below, at most 9 on one page", () => {
    const gs = guides();
    expect(gs.map(x => x.g.id).sort()).toEqual(Object.keys(said).sort());
    for (const { file, g } of gs) expect(file, g.id).toBe(`${g.id}.md`);
    const perPage = new Map<string, number>();
    for (const { g } of gs) perPage.set(g.page, (perPage.get(g.page) ?? 0) + 1);
    for (const [page, n] of perPage) expect(n, page).toBeLessThanOrEqual(9); // 9: Hotel has six at the desk and three for Sulimha's books
  });
  it("each has its header and its parts: who it is for, the permission, numbered steps, what can go wrong", () => {
    for (const { g } of guides()) {
      for (const k of ["title", "area", "page", "for", "needs", "before"] as const) expect(g[k], `${g.id} ${k}`).not.toBe("");
      // a task no permission key opens is adminOnly, with no keys; every other guide has its keys
      // a task no permission key opens is the admin's (adminOnly) or anyone's (everyone), with no keys
      if (g.adminOnly || g.everyone) expect([...g.permissions, ...g.approval, ...g.approves], g.id).toEqual([]);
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
    for (const id of ["cash-drawer-reopen", "order-cancel-paid-bill"]) {
      expect(g(id).adminOnly, id).toBe(true);
      expect(guideState(g(id), canOf("admin"), open, "admin"), id).toBe("do");
      expect(guideState(g(id), canOf("accountant"), open, "accountant"), id).toBe("admin");
      expect(guideState(g(id), canOf("reception"), open, "reception"), id).toBe("admin");
    }
    // the code lets a supervisor cancel today's paid bills too (order-log.tsx canCancel)
    expect(guideState(g("order-cancel-paid-bill"), canOf("supervisor"), open, "supervisor")).toBe("do");
    // reprint-approval: the admin reprints, everyone else sends a request
    expect(guideState(g("order-reprint"), canOf("admin"), open, "admin")).toBe("do");
    expect(guideState(g("order-reprint"), canOf("supervisor"), open, "supervisor")).toBe("approval");
    expect(guideState(g("reprint-approve"), canOf("supervisor"), open, "supervisor")).toBe("needs");
  });
  it("the admin or the accountant: guides the code also lets the accountant do say so", () => {
    const g = (id: string) => guides().find(x => x.g.id === id)!.g;
    for (const id of ["accounting-close-month", "school-withdraw", "data-export"]) {
      expect(g(id).alsoRoles, id).toContain("accountant");
      expect(g(id).body, id).toMatch(/^## Steps\n\nThe admin or the accountant can do this\./m);
      expect(guideState(g(id), canOf("accountant"), open, "accountant"), id).toBe("do");
      expect(guideState(g(id), canOf("reception"), open, "reception"), id).toBe("admin");
    }
    expect(readFileSync(join(WEB, "pages/help.tsx"), "utf8")).toContain('"The admin or the accountant can do this."');
  });
  it("Help lists the areas in the order staff use them", () => {
    const order = ["For everyone", "Café", "Stock and buying", "Hotel", "Accounts and VAT", "School", "People and payroll", "Admin and settings"];
    expect(AREA_ORDER).toEqual(order);
    for (const { g } of guides()) expect(order, g.id).toContain(g.area);
    for (const { g } of guides()) if (g.everyone) expect(g.area, g.id).toBe("For everyone");
  });
  it("a task for everyone: You can do this wherever its page opens", () => {
    const g = (id: string) => guides().find(x => x.g.id === id)!.g;
    expect(guideState(g("print-trouble"), canOf("staff"), open, "staff")).toBe("do");
    expect(guideState(g("sign-in-password"), canOf("reception"), p => p !== "/settings", "reception")).toBe("needs");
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
      if (path === "/help") { expect(g.everyone, `${g.id}: only an everyone guide points at Help`).toBe(true); expect(app).toContain('<Route path="/help"'); continue; } // Help opens for every login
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
    expect(searchGuides(gs, "zebra unicorn")).toEqual([]); // no guide: the screen offers Ask admin
  });
});

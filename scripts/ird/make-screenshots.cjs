// IRD pack (SulimhaDesk, owner 2026-12-15), Part 3: one screenshot per page the user manual describes, Sulimha (hotel) first,
// each as the role that uses it, on the LOCAL TEST COPY (API :3000 on a restored dump, web :5173). Read-only apart from the logins.
// Run: PLAYWRIGHT_CORE=<path to playwright-core> STAY=<stay id of the sample booking> SHOT_USERS=<logins.json> node scripts/ird/make-screenshots.cjs <out> [names,comma,separated]
// SHOT_USERS (Build 6): a JSON file OUTSIDE the repository, {"qa_admin": {"username": "demo_admin", "password": "..."}, ...}, so no
// password is in the code; a user it does not list signs in under its own name with SHOT_PASSWORD. On the demo (Build 6) the
// logical users map to demo_admin, demo_accountant, demo_reception and ird_officer.
// scripts/ird/mask.json (names, phones, emails from the copy; made with psql, never committed) is masked on every page; the demo
// has only fictional names and runs without it.
// A step after the address: "tab:Name" (a tab), "btn:Name" (a button), "text:Words" (click a text), "row:Words" (click a table row),
// "fill:Label=words" (type into the field with that label), "fillsel:css=words" (the field the CSS selector finds), "combo" (open the
// last drop-down), "option:Words" (pick it), "scroll:Words" (bring that exact text to the top), "wait:ms".
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? "playwright-core"); const path = require("path"); const fs = require("fs");
const OUT = process.argv[2]; fs.mkdirSync(OUT, { recursive: true });
const WEB = process.env.WEB ?? "http://localhost:5173", STAY = process.env.STAY ?? "1";
const MASKF = path.join(__dirname, "mask.json"), MASK = fs.existsSync(MASKF) ? JSON.parse(fs.readFileSync(MASKF, "utf8")) : {};
const LOGINS = process.env.SHOT_USERS ? JSON.parse(fs.readFileSync(process.env.SHOT_USERS, "utf8")) : {};
const login = (user) => LOGINS[user] ?? { username: user, password: process.env.SHOT_PASSWORD };
// [file name, user, address, ...steps]; the caption (role) is written to _captions.json for the document
const SHOTS = [
  ["3.1-login", null, "/login"],
  ["3.1-users", "qa_admin", "/users"], ["3.1-page-access", "qa_admin", "/users", "tab:Page access"], ["3.1-settings-about", "qa_admin", "/settings"],
  ["3.2-hotel-today", "qa_reception", "/hotel?tab=today"], ["3.2-hotel-rooms", "qa_reception", "/hotel?tab=rooms"],
  ["3.2-hotel-bookings-calendar", "qa_reception", "/hotel?tab=bookings&view=calendar"], ["3.2-hotel-bookings-list", "qa_reception", "/hotel?tab=bookings&view=list"],
  ["3.2-hotel-guests", "qa_reception", "/hotel?tab=guests&view=inhouse"], ["3.2-hotel-bills-panel", "qa_reception", `/stays/${STAY}`, "btn:Bills"],
  ["3.2-hotel-counter-sales", "qa_reception", "/hotel?tab=desk"], ["3.2-hotel-housekeeping", "qa_reception", "/hotel?tab=housekeeping"],
  ["3.2-hotel-receivables", "qa_accountant", "/hotel?tab=receivables"], ["3.2-hotel-registers", "qa_accountant", "/hotel?tab=registers"],
  ["3.2-hotel-accounts", "qa_admin", "/hotel?tab=accounts"], ["3.2-hotel-audit-trail", "qa_accountant", "/hotel?tab=accounts", "tab:Audit trail"], ["3.2-hotel-settings", "qa_admin", "/hotel?tab=settings"], ["3.2-hotel-exchange-rate", "qa_reception", "/hotel?tab=fx"],
  ["3.3-accounting-post-a-day", "qa_accountant", "/chart-of-accounts", "tab:Post a day"], ["3.3-accounting-month-close", "qa_accountant", "/chart-of-accounts", "tab:Month close"],
  ["3.3-accounting-taxes-vat", "qa_admin", "/chart-of-accounts", "tab:Taxes"], ["3.3-accounting-journals", "qa_accountant", "/chart-of-accounts", "tab:Journals"],
  ["3.3-receivables", "qa_accountant", "/receivables"], ["3.3-receivables-settled", "qa_accountant", "/receivables", "row:default", "text:Settled"],
  ["3.3-reports", "qa_accountant", "/reports"], ["3.3-reports-audit-trail", "qa_accountant", "/reports", "btn:Books", "text:Audit trail"],
  ["3.3-cash-drawer", "qa_admin", "/cash-drawer"], ["3.3-expenses", "qa_accountant", "/expenses"],
  ["3.3-payroll-employees", "qa_admin", "/payroll", "tab:Employees"],
  ["3.4-pos", "qa_staff", "/pos"], ["3.4-active-orders", "qa_staff", "/orders"], ["3.4-order-log", "qa_admin", "/order-log"],
  ["3.4-menu", "qa_supervisor", "/menu"], ["3.4-inventory", "qa_head_chef", "/inventory"], ["3.4-suppliers", "qa_accountant", "/suppliers"],
  ["3.4-purchase-bills", "qa_accountant", "/suppliers", "tab:Purchase bills"], ["3.4-settlements", "qa_accountant", "/settlements"],
  ["3.4-school", "qa_admin", "/school"], ["3.4-staff", "qa_staff", "/staff"], ["3.4-loyalty", "qa_supervisor", "/loyalty"], ["3.4-owner", "qa_admin", "/owner"],
  // Build 3: Help (6 ढ), the Backups card (6 ड, 8 घ) and Data export (6 ठ)
  ["3.5-help", "qa_reception", "/help"], ["3.5-help-topic-credit-notes", "qa_reception", "/help?topic=credit-notes"], ["3.5-help-filter", "qa_admin", "/help", "fill:Filter the help=reprint"],
  ["3.5-owner-backups", "qa_admin", "/owner", "scroll:Backups"], ["3.5-owner-backups-accountant", "qa_accountant", "/owner", "scroll:Backups"], ["3.5-data-export", "qa_accountant", "/data-export"],
  // Build 6 (7 क (2)): the IRD officer's login. Nothing is saved: the Add User dialog is filled and photographed, never created.
  // The officer's shot comes before the audit trail's, so the trail shows that sign-in.
  ["3.6-users-ird-create", "qa_admin", "/users", "btn:Add User", "fillsel:input[placeholder=\"staff_username\"]=ird_inspector", "combo", "option:IRD officer", "fillsel:#ird-last-day=2027-03-31", "wait:1500"],
  ["3.6-ird-sales-register", "qa_ird", "/hotel?tab=registers", "btn:Open menu"],
  ["3.6-audit-trail-ird-sign-in", "qa_accountant", "/hotel?tab=accounts", "tab:Audit trail"],
];
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME ?? path.join(process.env.LOCALAPPDATA, "ms-playwright/chromium-1234/chrome-win64/chrome.exe") });
  const ctxs = {}, notes = [], captions = {};
  const pageFor = async (user) => {
    if (ctxs[user]) return ctxs[user];
    const ctx = await b.newContext({ viewport: { width: 1366, height: 1000 } }); const p = await ctx.newPage();
    if (user) {
      const { username, password } = login(user); if (!password) throw new Error(`no password for ${user}: set SHOT_USERS or SHOT_PASSWORD`);
      await p.goto(WEB + "/login"); await p.fill('input[placeholder="Enter your username"]', username); await p.fill('input[placeholder="Enter your password"]', password);
      await p.click('button[type="submit"]'); await p.waitForURL(u => !u.pathname.startsWith("/login")); await p.waitForTimeout(800);
    }
    return (ctxs[user] = p);
  };
  const only = process.argv[3] ? process.argv[3].split(",") : null;
  for (const [name, user, url, ...steps] of SHOTS.filter(s => !only || only.includes(s[0]))) {
    const p = await pageFor(user);
    await p.goto(WEB + url); await p.waitForTimeout(2000);
    for (const s of steps) {
      const [kind, ...rest] = s.split(":"); const v = rest.join(":");
      if (kind === "scroll") { try { await p.getByText(v, { exact: true }).first().evaluate(el => el.scrollIntoView({ block: "start" })); await p.evaluate(() => window.scrollBy(0, -80)); await p.waitForTimeout(500); } catch { notes.push(`${name}: could not scroll to ${s}`); } continue; }
      if (kind === "wait") { await p.waitForTimeout(Number(v)); continue; }
      if (kind === "fillsel") { const i = v.lastIndexOf("="), sel = v.slice(0, i); try { await p.locator(sel).first().fill(v.slice(i + 1)); await p.waitForTimeout(500); } catch { notes.push(`${name}: could not fill ${s}`); } continue; }
      if (kind === "combo" || kind === "option") { try { await (kind === "combo" ? p.getByRole("combobox").last() : p.getByRole("option", { name: v }).first()).click({ timeout: 4000 }); await p.waitForTimeout(800); } catch { notes.push(`${name}: could not click ${s}`); } continue; }
      if (kind === "fill") { const [label, text] = v.split("="); try { await p.getByLabel(label).first().fill(text); await p.waitForTimeout(800); } catch { notes.push(`${name}: could not fill ${s}`); } continue; }
      const loc = kind === "tab" ? p.getByRole("tab", { name: v, exact: true }) : kind === "btn" ? p.getByRole("button", { name: v, exact: true }) : kind === "row" ? p.locator("tbody tr", { hasText: v }) : p.getByText(v, { exact: false });
      try { await loc.first().click({ timeout: 4000 }); await p.waitForTimeout(1500); } catch { notes.push(`${name}: could not click ${s}`); }
    }
    // privacy: real customers', staff's and suppliers' names, phones and emails from the production copy are masked
    const masked = await p.evaluate((m) => {
      const words = [...(m.names || []).map(x => [x, "[name masked]"]), ...(m.phones || []).map(x => [x, "98XXXXXXXX"]), ...(m.emails || []).map(x => [x, "masked@example.com"])]
        .sort((a, b) => b[0].length - a[0].length).map(([w, r]) => [new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), r]);
      let n = 0; const fix = s => words.reduce((t, [re, r]) => t.replace(re, () => { n++; return r; }), s);
      const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node; (node = tw.nextNode());) { const v = fix(node.nodeValue); if (v !== node.nodeValue) node.nodeValue = v; }
      document.querySelectorAll("input, textarea").forEach(el => { const v = fix(el.value); if (v !== el.value) el.value = v; });
      return n;
    }, MASK);
    await p.screenshot({ path: path.join(OUT, name + ".png") });
    captions[name] = !user ? "signed out" : user === "qa_ird" ? "IRD officer" : user.replace(/^qa_/, "").replace("_", " ");
    console.log(name, "|", user ?? "-", "|", url, steps.join(" "), masked ? `| masked ${masked}` : "");
  }
  // a partial run adds its captions to the file instead of replacing it
  const CAPF = path.join(OUT, "_captions.json"), old = fs.existsSync(CAPF) ? JSON.parse(fs.readFileSync(CAPF, "utf8")) : { captions: {} };
  fs.writeFileSync(CAPF, JSON.stringify({ captions: { ...old.captions, ...captions }, notes }, null, 1));
  console.log(notes.join("\n"));
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });

// IRD pack (SulimhaDesk, owner 2026-12-15), Part 3: one screenshot per page the user manual describes, Sulimha (hotel) first,
// each as the role that uses it, on the LOCAL TEST COPY (API :3000 on a restored dump, web :5173). Read-only apart from the logins.
// Run: PLAYWRIGHT_CORE=<path to playwright-core> STAY=<stay id of the sample booking> node scripts/ird/make-screenshots.cjs <out> [one name]
// scripts/ird/mask.json (names, phones, emails from the copy; made with psql, never committed) is masked on every page.
// A step after the address: "tab:Name" (a tab), "btn:Name" (a button), "text:Words" (click a text), "row:Words" (click a table row),
// "fill:Label=words" (type into the field with that label).
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? "playwright-core"); const path = require("path"); const fs = require("fs");
const OUT = process.argv[2]; fs.mkdirSync(OUT, { recursive: true });
const WEB = process.env.WEB ?? "http://localhost:5173", STAY = process.env.STAY ?? "1";
const MASK = JSON.parse(fs.readFileSync(path.join(__dirname, "mask.json"), "utf8"));
const PASS = { qa_admin: "QaAdmin#2026" };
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
  ["3.5-owner-backups", "qa_admin", "/owner"], ["3.5-owner-backups-accountant", "qa_accountant", "/owner"], ["3.5-data-export", "qa_accountant", "/data-export"],
];
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME ?? path.join(process.env.LOCALAPPDATA, "ms-playwright/chromium-1234/chrome-win64/chrome.exe") });
  const ctxs = {}, notes = [], captions = {};
  const pageFor = async (user) => {
    if (ctxs[user]) return ctxs[user];
    const ctx = await b.newContext({ viewport: { width: 1366, height: 1000 } }); const p = await ctx.newPage();
    if (user) {
      await p.goto(WEB + "/login"); await p.fill('input[placeholder="Enter your username"]', user); await p.fill('input[placeholder="Enter your password"]', PASS[user] ?? "Password#1");
      await p.click('button[type="submit"]'); await p.waitForURL(u => !u.pathname.startsWith("/login")); await p.waitForTimeout(800);
    }
    return (ctxs[user] = p);
  };
  for (const [name, user, url, ...steps] of SHOTS.filter(s => !process.argv[3] || s[0] === process.argv[3])) {
    const p = await pageFor(user);
    await p.goto(WEB + url); await p.waitForTimeout(2000);
    for (const s of steps) {
      const [kind, ...rest] = s.split(":"); const v = rest.join(":");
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
    captions[name] = user ? user.replace(/^qa_/, "").replace("_", " ") : "signed out";
    console.log(name, "|", user ?? "-", "|", url, steps.join(" "), masked ? `| masked ${masked}` : "");
  }
  if (!process.argv[3]) fs.writeFileSync(path.join(OUT, "_captions.json"), JSON.stringify({ captions, notes }, null, 1));
  console.log(notes.join("\n"));
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });

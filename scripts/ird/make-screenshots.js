// Run from a folder with playwright-core installed, against the LOCAL test copy (API :3000, web :5173). mask.json: names, phones, emails to mask (made with psql; never committed).
// IRD pack, Part 3: one screenshot per module named in the user manual (3.1 to 3.6), each as the right test user,
// on the LOCAL TEST COPY. Also records each role's live menu, to compare with the page names in the doc. Read-only.
const { chromium } = require("playwright-core"); const path = require("path"); const fs = require("fs");
const OUT = process.argv[2]; fs.mkdirSync(OUT, { recursive: true });
const WEB = "http://localhost:5173";
const MASK = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'ird', 'mask.json'), 'utf8'));
const PASS = { qa_admin: "QaAdmin#2026" };
const SHOTS = [
  ["3.1-login", null, "/login"],
  ["3.1-users", "qa_admin", "/users"], ["3.1-page-access", "qa_admin", "/users", "Page access"],
  ["3.2-pos", "qa_staff", "/pos"], ["3.2-active-orders", "qa_staff", "/orders"], ["3.2-order-log", "qa_admin", "/order-log"],
  ["3.2-cash-drawer", "qa_supervisor", "/cash-drawer"], ["3.2-tables", "qa_supervisor", "/tables"], ["3.2-dashboard", "qa_supervisor", "/dashboard"], ["3.2-owner", "qa_admin", "/owner"],
  ["3.3-menu", "qa_supervisor", "/menu"], ["3.3-inventory", "qa_head_chef", "/inventory"], ["3.3-waste-log", "qa_head_chef", "/inventory", "Waste Log"], ["3.3-equipment", "qa_head_chef", "/inventory", "Equipment"],
  ["3.3-suppliers", "qa_accountant", "/suppliers"], ["3.3-purchase-bills", "qa_accountant", "/suppliers", "Purchase bills"], ["3.3-purchase-new", "qa_accountant", "/purchases/new"],
  ["3.3-supplier-payments", "qa_accountant", "/suppliers", "Payments"], ["3.3-debit-notes", "qa_accountant", "/suppliers", "Returns"], ["3.3-payables-aging", "qa_accountant", "/suppliers", "Aging"],
  ["3.4-loyalty", "qa_supervisor", "/loyalty"], ["3.4-loyalty-log", "qa_supervisor", "/loyalty", "Points & Rewards Log"],
  ["3.4-school", "qa_admin", "/school"], ["3.4-school-fees-due", "qa_admin", "/school", "Fees due"],
  ["3.4-staff", "qa_staff", "/staff"], ["3.4-payroll", "qa_admin", "/payroll"], ["3.4-payroll-tds-ssf", "qa_admin", "/payroll", "TDS and SSF"],
  ["3.5-expenses", "qa_accountant", "/expenses"], ["3.5-receivables", "qa_accountant", "/receivables"], ["3.5-settlements", "qa_accountant", "/settlements"],
  ["3.5-post-a-day", "qa_accountant", "/chart-of-accounts", "Post a day"], ["3.5-journals", "qa_accountant", "/chart-of-accounts", "Journals"],
  ["3.5-month-close", "qa_accountant", "/chart-of-accounts", "Month close"], ["3.5-tax-payments", "qa_accountant", "/chart-of-accounts", "Tax payments"],
  ["3.5-reports", "qa_accountant", "/reports"], ["3.5-reports-sales-register", "qa_accountant", "/reports", "Sales register"], ["3.5-reports-audit-trail", "qa_accountant", "/reports", "Audit trail"],
  ["3.6-hotel-today", "qa_reception", "/hotel"], ["3.6-hotel-calendar", "qa_reception", "/hotel", /^Calendar/], ["3.6-hotel-reservations", "qa_reception", "/hotel", /^Reservations/],
  ["3.6-hotel-housekeeping", "qa_housekeeping", "/hotel"], ["3.6-hotel-registers", "qa_accountant", "/hotel", "Sulimha registers"], ["3.6-hotel-settings", "qa_admin", "/hotel", /^Settings/],
  ["3.6-hotel-usd-rate", "qa_reception", "/hotel", /USD/],
];
(async () => {
  const b = await chromium.launch({ executablePath: path.join(process.env.LOCALAPPDATA, "ms-playwright/chromium-1234/chrome-win64/chrome.exe") });
  const ctxs = {}, menus = {}, notes = [];
  const pageFor = async (user) => {
    if (ctxs[user]) return ctxs[user];
    const ctx = await b.newContext({ viewport: { width: 1366, height: 900 } }); const p = await ctx.newPage();
    if (user) {
      await p.goto(WEB + "/login"); await p.fill('input[placeholder="Enter your username"]', user); await p.fill('input[placeholder="Enter your password"]', PASS[user] ?? "Password#1");
      await p.click('button[type="submit"]'); await p.waitForURL(u => !u.pathname.startsWith("/login")); await p.waitForTimeout(800);
      menus[user] = (await p.locator("nav[aria-label=Main] a").allInnerTexts()).map(s => s.trim()).filter(Boolean);
    }
    return (ctxs[user] = p);
  };
  for (const [name, user, url, tab] of SHOTS.filter(s => !process.argv[3] || s[0] === process.argv[3])) {
    const p = await pageFor(user);
    await p.goto(WEB + url); await p.waitForTimeout(1500);
    if (tab) {
      const t = p.getByRole("tab", { name: tab }).first();
      if (await t.count()) { await t.click(); await p.waitForTimeout(1500); } else { notes.push(`${name}: no tab "${tab}" on ${url} for ${user}`); }
    }
    const h1 = (await p.locator("h1").first().innerText().catch(() => "")).trim();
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
    if (masked) console.log("  masked", masked);
    await p.screenshot({ path: path.join(OUT, name + ".png"), fullPage: true });
    console.log(name, "|", user ?? "-", "|", url, "|", h1);
  }
  if (!process.argv[3]) fs.writeFileSync(path.join(OUT, "_menus.json"), JSON.stringify({ menus, notes }, null, 1));
  console.log(JSON.stringify(menus, null, 1)); console.log(notes.join("\n"));
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });

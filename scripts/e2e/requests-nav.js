// Run from a folder with playwright-core installed, against the LOCAL test copy (API :3000, web :5173); mask.json = names to mask (never committed).
// Requests where staff work + the Hotel tab in the URL, on the local copy. Reception: Rooms tab (URL), one-click "Request
// cleaning" on the in-house sample guest's card, open the folio, browser Back → Rooms, "← Hotel" → Rooms, reload keeps Rooms.
// Housekeeping: /hotel?tab=rooms falls back to its own tab and shows the cleaning with its note. Real names masked in shots.
const { chromium } = require("playwright-core"); const path = require("path"); const fs = require("fs");
const OUT = path.join(__dirname, "..", "out", "requests-nav"); fs.mkdirSync(OUT, { recursive: true });
const WEB = "http://localhost:5173";
const MASK = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "ird", "mask.json"), "utf8"));
const results = [];
const check = (name, ok, extra = "") => { results.push(`${ok ? "PASS" : "FAIL"} ${name}${extra ? ` (${extra})` : ""}`); };
async function mask(p) {
  await p.evaluate((m) => {
    const words = [...(m.names || []).map(x => [x, "[name masked]"]), ...(m.phones || []).map(x => [x, "98XXXXXXXX"]), ...(m.emails || []).map(x => [x, "masked@example.com"])]
      .sort((a, b) => b[0].length - a[0].length).map(([w, r]) => [new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), r]);
    const fix = s => words.reduce((t, [re, r]) => t.replace(re, r), s);
    const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n; (n = tw.nextNode());) { const v = fix(n.nodeValue); if (v !== n.nodeValue) n.nodeValue = v; }
    document.querySelectorAll("input").forEach(el => { const v = fix(el.value); if (v !== el.value) el.value = v; });
  }, MASK);
}
async function login(b, user, pass, w) {
  const ctx = await b.newContext({ viewport: { width: w, height: 900 }, isMobile: w < 700, hasTouch: w < 700 }); const p = await ctx.newPage(); const errs = [];
  p.on("pageerror", e => errs.push(e.message)); p.on("console", m => { if (m.type() === "error" && !/403|Forbidden/.test(m.text())) errs.push(m.text()); });
  await p.goto(WEB + "/login"); await p.fill('input[placeholder="Enter your username"]', user); await p.fill('input[placeholder="Enter your password"]', pass);
  await p.click('button[type="submit"]'); await p.waitForURL(u => !u.pathname.startsWith("/login")); return { p, errs, ctx };
}
const activeTab = p => p.locator('[role=tab][data-state=active]').first().innerText();
(async () => {
  const b = await chromium.launch({ executablePath: path.join(process.env.LOCALAPPDATA, "ms-playwright/chromium-1234/chrome-win64/chrome.exe") });
  const R = await login(b, "qa_reception", "Password#1", 1280);
  const p = R.p;
  await p.goto(WEB + "/hotel"); await p.waitForTimeout(1200);
  await p.getByRole("tab", { name: "Rooms", exact: true }).click(); await p.waitForTimeout(1500);
  check("Rooms tab puts ?tab=rooms in the address", p.url().endsWith("/hotel?tab=rooms"), p.url());
  const card = p.locator("div.rounded-xl, div[class*=card]").filter({ hasText: "Sample Guest (H2a check)" }).filter({ has: p.getByRole("button", { name: "Request cleaning" }) }).first();
  check("the in-house card has the Requests panel", await card.getByText(/^Requests/).count() > 0);
  await card.getByRole("button", { name: "Request cleaning" }).click(); await p.waitForTimeout(1500);
  check("one-click cleaning: open request on the card", await card.getByText("Room cleaning").count() > 0);
  check("the card shows the room Dirty", await card.getByText("Dirty").count() > 0);
  await mask(p); await card.scrollIntoViewIfNeeded(); await p.screenshot({ path: path.join(OUT, "rooms_tab_desktop.png") });
  await card.getByRole("button", { name: /^Folio/ }).click(); await p.waitForURL(/\/stays\/\d+/); await p.waitForTimeout(1500);
  check("the folio link carries from=rooms", /\/stays\/\d+\?from=rooms$/.test(p.url()), p.url());
  check("the folio page has the Requests panel", await p.getByText("Room note and guest requests").count() > 0 && await p.getByText("Room cleaning").count() > 0);
  await mask(p); await p.screenshot({ path: path.join(OUT, "folio_desktop.png"), fullPage: true });
  await p.goBack(); await p.waitForTimeout(1500);
  check("browser Back returns to Rooms", p.url().endsWith("/hotel?tab=rooms") && (await activeTab(p)) === "Rooms", `${p.url()} | ${await activeTab(p)}`);
  await p.goForward(); await p.waitForTimeout(1200);
  await p.getByRole("link", { name: "← Hotel" }).click(); await p.waitForTimeout(1500);
  check("'← Hotel' returns to Rooms", p.url().endsWith("/hotel?tab=rooms") && (await activeTab(p)) === "Rooms", `${p.url()} | ${await activeTab(p)}`);
  await p.getByRole("tab", { name: "Calendar", exact: true }).click(); await p.waitForTimeout(800);
  await p.goBack(); await p.waitForTimeout(1000);
  check("Back between tabs: Calendar → Rooms", (await activeTab(p)) === "Rooms", await activeTab(p));
  await p.reload(); await p.waitForTimeout(2000);
  check("a reload keeps Rooms", (await activeTab(p)) === "Rooms" && p.url().endsWith("?tab=rooms"));
  await p.goto(WEB + "/hotel?tab=nonsense"); await p.waitForTimeout(1500);
  check("an unknown tab falls back to the first tab", p.url().endsWith("/hotel?tab=today") && (await activeTab(p)) === "Today", p.url());
  // phone
  const P = await login(b, "qa_reception", "Password#1", 390);
  await P.p.goto(WEB + "/hotel?tab=rooms"); await P.p.waitForTimeout(2000);
  check("phone: opens straight on Rooms", (await activeTab(P.p)) === "Rooms");
  const pc = P.p.locator("div.rounded-xl, div[class*=card]").filter({ hasText: "Sample Guest (H2a check)" }).filter({ has: P.p.getByRole("button", { name: "Request cleaning" }) }).first();
  await pc.scrollIntoViewIfNeeded(); await mask(P.p); await P.p.screenshot({ path: path.join(OUT, "rooms_tab_phone.png") });
  check("phone: no horizontal overflow", !(await P.p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)));
  await pc.getByRole("button", { name: /^Folio/ }).click(); await P.p.waitForURL(/\/stays\/\d+/); await P.p.waitForTimeout(1500);
  await mask(P.p); await P.p.screenshot({ path: path.join(OUT, "folio_phone.png"), fullPage: true });
  check("phone folio: no horizontal overflow", !(await P.p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)));
  // housekeeping
  const H = await login(b, "qa_housekeeping", "Password#1", 390);
  await H.p.goto(WEB + "/hotel?tab=rooms"); await H.p.waitForTimeout(2000);
  check("housekeeping: ?tab=rooms falls back to its own tab", H.p.url().endsWith("/hotel?tab=housekeeping"), H.p.url());
  check("housekeeping sees the cleaning request", await H.p.getByText(/Cleaning/).count() > 0);
  await mask(H.p); await H.p.screenshot({ path: path.join(OUT, "housekeeping_phone.png") });
  console.log(results.join("\n"));
  console.log("console errors:", [...R.errs, ...P.errs, ...H.errs].join(" / ") || "none");
  await b.close();
})().catch(e => { console.log(results.join("\n")); console.error(e); process.exit(1); });

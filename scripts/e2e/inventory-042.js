// Run from a folder with playwright-core installed, against the LOCAL production copy (API :3000, web :5173): node inventory-042.js "<ingredient>" <system amount>. mask.json never committed.
// Migration 042 on the production copy: staff count blind (no system figure before saving; no Rs after), a large difference is
// held for the admin; the admin sees Rs, approves/reviews; Stock by date, Summary and the Dashboard card. Names masked in shots.
const { chromium } = require("playwright-core"); const path = require("path"); const fs = require("fs");
const OUT = path.join(__dirname, "..", "out", "inventory-042"); fs.mkdirSync(OUT, { recursive: true });
const WEB = "http://localhost:5173";
const MASK = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "ird", "mask.json"), "utf8"));
const results = []; const check = (n, ok, x = "") => results.push(`${ok ? "PASS" : "FAIL"} ${n}${x ? ` (${x})` : ""}`);
async function mask(p) { await p.evaluate((m) => { const w = [...(m.names || []).map(x => [x, "[name masked]"])].sort((a, b) => b[0].length - a[0].length).map(([s, r]) => [new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), r]);
  const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); for (let n; (n = tw.nextNode());) { const v = w.reduce((t, [re, r]) => t.replace(re, r), n.nodeValue); if (v !== n.nodeValue) n.nodeValue = v; } }, MASK); }
async function login(b, user, pass, w) {
  const ctx = await b.newContext({ viewport: { width: w, height: 900 }, isMobile: w < 700, hasTouch: w < 700 }); const p = await ctx.newPage(); const errs = [];
  p.on("pageerror", e => errs.push(e.message)); p.on("console", m => { if (m.type() === "error" && !/403|Forbidden|401/.test(m.text())) errs.push(m.text().slice(0, 160)); });
  p.on("dialog", d => d.accept(d.type() === "prompt" ? "Checked on the shelf (live test on the copy)" : undefined));
  await p.goto(WEB + "/login"); await p.fill('input[placeholder="Enter your username"]', user); await p.fill('input[placeholder="Enter your password"]', pass);
  await p.click('button[type="submit"]'); await p.waitForURL(u => !u.pathname.startsWith("/login")); return { p, errs };
}
const countRow = (p, name) => p.locator("tr").filter({ hasText: name }).filter({ has: p.getByRole("button", { name: "Count" }) }).first();
(async () => {
  const b = await chromium.launch({ executablePath: path.join(process.env.LOCALAPPDATA, "ms-playwright/chromium-1234/chrome-win64/chrome.exe") });
  const S = await login(b, "qa_head_chef", "Password#1", 1280), p = S.p;
  await p.goto(WEB + "/inventory"); await p.waitForTimeout(1500);
  await p.getByRole("tab", { name: "Counts" }).click(); await p.waitForTimeout(1500);
  const name = process.argv[2], system = Number(process.argv[3]);
  await countRow(p, name).getByRole("button", { name: "Count" }).click(); await p.waitForTimeout(500);
  const dlg = await p.locator("[role=dialog]").innerText();
  check("blind: the count dialog shows no system figure", !dlg.includes(String(system)), dlg.replace(/\s+/g, " ").slice(0, 120));
  await p.getByLabel(/Counted/).fill(String(system - 1)); await mask(p); await p.screenshot({ path: path.join(OUT, "count_dialog.png") });
  await p.getByRole("button", { name: "Save count" }).click(); await p.waitForTimeout(1200);
  const res = await p.locator("[role=dialog]").innerText();
  check("after saving: counted, system and difference shown", /Counted/.test(res) && res.includes(String(system)) && /Difference/.test(res), res.replace(/\s+/g, " ").slice(0, 160));
  check("staff see no Rs", !/Rs /.test(res));
  await p.screenshot({ path: path.join(OUT, "count_result_staff.png") });
  await p.getByRole("button", { name: "OK" }).click();
  // a typing error: a tenth of the system amount → held
  await countRow(p, name).getByRole("button", { name: "Count" }).click(); await p.getByLabel(/Counted/).fill(String(Math.round((system - 1) / 10)));
  await p.getByRole("button", { name: "Save count" }).click(); await p.waitForTimeout(1200);
  check("a large difference waits for the admin", /waiting for the admin/i.test(await p.locator("[role=dialog]").innerText()));
  await p.getByRole("button", { name: "OK" }).click();
  const A = await login(b, "qa_admin", "QaAdmin#2026", 1280), a = A.p;
  await a.goto(WEB + "/dashboard"); await a.waitForTimeout(2000);
  check("the Dashboard card shows the held count", await a.getByText(/Waiting for the admin:/).count() > 0);
  await mask(a); await a.getByText("Stock counts").first().scrollIntoViewIfNeeded(); await a.screenshot({ path: path.join(OUT, "dashboard_card.png") });
  await a.goto(WEB + "/inventory"); await a.waitForTimeout(1200); await a.getByRole("tab", { name: "Counts" }).click(); await a.waitForTimeout(1500);
  check("the admin sees Rs on the held count", await a.getByText(/Rs [\d,]+\.\d\d/).count() > 0);
  await mask(a); await a.screenshot({ path: path.join(OUT, "counts_admin.png") });
  await a.getByRole("button", { name: "Reject" }).first().click(); await a.waitForTimeout(1200);
  check("the admin rejects the held count", await a.getByRole("button", { name: "Reject" }).count() === 0);
  await a.getByRole("tab", { name: "Stock by date" }).click(); await a.waitForTimeout(1000);
  await a.getByLabel("Date", { exact: true }).fill("2026-12-04"); await a.getByRole("button", { name: "Show" }).click(); await a.waitForTimeout(1500);
  check("Stock by date lists the day's movements", await a.locator("tbody tr").count() > 1);
  await mask(a); await a.screenshot({ path: path.join(OUT, "stock_by_date.png"), fullPage: true });
  await a.getByRole("tab", { name: "Summary" }).click(); await a.waitForTimeout(800);
  await a.locator("#ss-from").fill("2026-06-01"); await a.locator("#ss-to").fill("2026-12-04"); await a.getByRole("button", { name: "Show" }).click(); await a.waitForTimeout(2500);
  const red = await a.locator("tbody tr.bg-red-50").count();
  check("Summary shows the copy's old breaks in red", red > 0, `${red} ingredients with unexplained ≠ 0`);
  await mask(a); await a.screenshot({ path: path.join(OUT, "summary.png"), fullPage: true });
  const P = await login(b, "qa_head_chef", "Password#1", 390);
  await P.p.goto(WEB + "/inventory"); await P.p.waitForTimeout(1500); await P.p.getByRole("tab", { name: "Counts" }).click(); await P.p.waitForTimeout(1200);
  check("phone: Counts tab without horizontal overflow", !(await P.p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)));
  await mask(P.p); await P.p.screenshot({ path: path.join(OUT, "counts_phone.png") });
  console.log(results.join("\n")); console.log("console errors:", [...S.errs, ...A.errs, ...P.errs].join(" / ") || "none");
  await b.close();
})().catch(e => { console.log(results.join("\n")); console.error(e); process.exit(1); });

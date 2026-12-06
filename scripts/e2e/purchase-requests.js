// Run from a folder with playwright-core installed, against the LOCAL production copy (API :3000, web :5173).
// On the production copy: (1) the Dashboard count card's "open" lands on Inventory > Counts; (2) Counts has Kitchen / Drink;
// (3) the head chef opens the purchase bill form for approval and sends a bill; the admin reviews and approves it on the Dashboard.
const { chromium } = require("playwright-core"); const path = require("path"); const fs = require("fs");
const OUT = path.join(__dirname, "..", "out", "dec06"); fs.mkdirSync(OUT, { recursive: true });
const WEB = "http://localhost:5173", API = "http://localhost:3000/api";
const results = []; const check = (n, ok, x = "") => results.push(`${ok ? "PASS" : "FAIL"} ${n}${x ? ` (${x})` : ""}`);
async function token(u, p) { return (await (await fetch(API + "/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: u, password: p }) })).json()).token; }
const call = async (t, m, p, b) => { const r = await fetch(API + p, { method: m, headers: { "content-type": "application/json", Authorization: `Bearer ${t}` }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json().catch(() => null) }; };
async function login(b, user, pass, w = 1280) {
  const ctx = await b.newContext({ viewport: { width: w, height: 900 }, isMobile: w < 700, hasTouch: w < 700 }); const p = await ctx.newPage(); const errs = [];
  p.on("pageerror", e => errs.push(e.message)); p.on("console", m => { if (m.type() === "error" && !/403|401|Forbidden/.test(m.text())) errs.push(m.text().slice(0, 160)); });
  p.on("dialog", d => d.accept(d.type() === "prompt" ? "live test on the copy" : undefined));
  await p.goto(WEB + "/login"); await p.fill('input[placeholder="Enter your username"]', user); await p.fill('input[placeholder="Enter your password"]', pass);
  await p.click('button[type="submit"]'); await p.waitForURL(u => !u.pathname.startsWith("/login")); return { p, errs };
}
(async () => {
  const chefT = await token("qa_head_chef", "Password#1");
  const items = (await call(chefT, "GET", "/inventory")).body;
  const syrup = items.find(i => i.name === "Sugar syrup");
  // a count outside the tolerance (−30 ml, tolerance 15) but under the guard → red on the Dashboard
  await call(chefT, "POST", `/inventory/${syrup.id}/count`, { counted: Number(syrup.currentStock) - 30 });
  const b = await chromium.launch({ executablePath: path.join(process.env.LOCALAPPDATA, "ms-playwright/chromium-1234/chrome-win64/chrome.exe") });
  const A = await login(b, "qa_admin", "QaAdmin#2026"), a = A.p;
  await a.goto(WEB + "/dashboard"); await a.waitForTimeout(2000);
  await a.locator("div").filter({ hasText: /^Stock counts/ }).getByRole("link", { name: "open" }).first().click(); await a.waitForTimeout(1500);
  const active = await a.locator('[role=tab][data-state=active]').first().innerText();
  check("Dashboard 'open' lands on Inventory > Counts", a.url().endsWith("/inventory?tab=counts") && active === "Counts", `${a.url()} | ${active}`);
  check("Counts has the Kitchen / Drink toggle", await a.getByRole("tab", { name: /^Kitchen/ }).count() === 1 && await a.getByRole("tab", { name: /^Drink \/ Coffee/ }).count() === 1);
  await a.screenshot({ path: path.join(OUT, "counts_kitchen.png") });
  await a.getByRole("tab", { name: /^Drink \/ Coffee/ }).click(); await a.waitForTimeout(400);
  check("Drink / Coffee shows only drinks (the copy has none)", await a.getByText("No drink / coffee ingredients.").count() === 1);
  await a.reload(); await a.waitForTimeout(1500);
  check("a reload stays on Counts", (await a.locator('[role=tab][data-state=active]').first().innerText()) === "Counts");
  // the head chef's form
  const C = await login(b, "qa_head_chef", "Password#1");
  await C.p.goto(WEB + "/purchases/new"); await C.p.waitForTimeout(1500);
  check("the head chef opens the purchase bill form", await C.p.getByText(/You enter kitchen bills for approval/).count() === 1);
  check("the button says Send for approval", await C.p.getByRole("button", { name: /Send for approval/ }).count() === 1);
  const sup = (await call(chefT, "GET", "/suppliers")).body.find(s => s.supplierType === "goods" && s.active);
  const before = Number(syrup.currentStock) - 30;
  const req = await call(chefT, "POST", "/purchase-bills/requests", { supplierId: sup.id, pan: sup.pan, billNumber: `LIVE-${Date.now() % 100000}`, billDate: new Date(Date.now() + 345 * 60000).toISOString().slice(0, 10), terms: "credit", creditDays: 7, lines: [{ inventoryItemId: syrup.id, quantity: 500, amount: 250 }] });
  check("the bill is sent and waits", req.status === 201 && req.body.status === "pending", JSON.stringify(req.body).slice(0, 120));
  const afterSend = Number((await call(chefT, "GET", "/inventory")).body.find(i => i.id === syrup.id).currentStock);
  check("nothing changes before approval", afterSend === before, `${afterSend} vs ${before}`);
  await C.p.reload(); await C.p.waitForTimeout(1500);
  check("the head chef sees it under My bills", await C.p.getByText("Waiting for approval").count() >= 1);
  await C.p.screenshot({ path: path.join(OUT, "chef_form.png"), fullPage: true });
  await a.goto(WEB + "/dashboard"); await a.waitForTimeout(2000);
  check("the admin sees it on the Dashboard", await a.getByText(/Purchase bills waiting for approval/).count() === 1);
  await a.getByRole("button", { name: "Review" }).first().click(); await a.waitForTimeout(600);
  await a.screenshot({ path: path.join(OUT, "review_dialog.png") });
  await a.locator("[role=dialog]").getByRole("button", { name: "Approve" }).click(); await a.waitForTimeout(2000);
  const afterOk = Number((await call(chefT, "GET", "/inventory")).body.find(i => i.id === syrup.id).currentStock);
  check("approved: stock goes up by the bill", afterOk === before + 500, `${afterOk}`);
  const C2 = await login(b, "qa_head_chef", "Password#1", 390);
  await C2.p.goto(WEB + "/purchases/new"); await C2.p.waitForTimeout(1500);
  check("phone: the form without horizontal overflow", !(await C2.p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)));
  console.log(results.join("\n")); console.log("console errors:", [...A.errs, ...C.errs, ...C2.errs].join(" / ") || "none");
  await b.close();
})().catch(e => { console.log(results.join("\n")); console.error(e); process.exit(1); });

// Late check-in in a real browser (reception): yesterday's booking under "Arriving tonight", "Check in (late arrival)", the ID dialog, checked in.
const { chromium } = require("playwright-core"); const path = require("path"); const fs = require("fs");
const L = require("../reh1d/lib");
const OUT = path.join(__dirname, "..", "reh1d", "out", "late"); fs.mkdirSync(OUT, { recursive: true });
const log = (...a) => console.log(a.map(x => typeof x === "string" ? x : JSON.stringify(x)).join(" ").slice(0, 300));
(async () => {
  await L.start(); await L.logins();
  const t = (await L.call("A", "GET", "/hotel/today")).b;
  log("API today:", t.today, "due until", t.arrivalsDueUntil, "| arriving:", t.arrivals.map(r => [r.guestName, r.late, r.dueUntil]), "| did not arrive:", t.overdueArrivals.length);
  const b = await chromium.launch({ executablePath: path.join(process.env.LOCALAPPDATA, "ms-playwright/chromium-1234/chrome-win64/chrome.exe") });
  const p = await b.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = []; p.on("pageerror", e => errors.push(e.message)); p.on("console", m => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await p.goto("http://localhost:5173/login"); await p.fill('input[placeholder="Enter your username"]', "qa_reception"); await p.fill('input[placeholder="Enter your password"]', process.env.QA_PASSWORD ?? "");
  await p.click('button[type="submit"]'); await p.waitForURL(u => !u.pathname.startsWith("/login"), { timeout: 15000 });
  await p.goto("http://localhost:5173/hotel"); await p.waitForTimeout(2000);
  await p.screenshot({ path: path.join(OUT, "1-arriving-tonight.png") });
  const btn = p.getByRole("button", { name: "Check in (late arrival)" });
  log("late-arrival buttons:", await btn.count());
  await btn.first().click(); await p.getByRole("dialog").waitFor({ timeout: 8000 }); await p.waitForTimeout(400);
  log("ID dialog:", await p.getByRole("dialog").getByRole("heading").innerText(), "| focused:", await p.evaluate(() => document.activeElement?.id));
  await p.selectOption("#ask-nat", "Nepal"); await p.fill("#ask-idn", "27-01-71-09876");
  await p.getByRole("button", { name: "Save and check in" }).click(); await p.waitForTimeout(1500);
  const r = (await L.call("A", "GET", "/hotel/reservations/3")).b;
  log("after:", r.status, r.idType, r.idNo, "nights:", r.nights.map(n => n.night));
  await p.screenshot({ path: path.join(OUT, "2-after-check-in.png") });
  log("page errors:", errors.length ? errors : "none");
  await b.close(); L.stop();
})().catch(e => { console.error(e); L.stop(); process.exit(1); });

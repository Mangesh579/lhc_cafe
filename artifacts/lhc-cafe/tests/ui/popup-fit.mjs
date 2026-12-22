// Popup fit check (docs/ui-audit.md "The popup check"). Not part of any normal test run.
// Opens the popups of every page, at 1366x768 (the hotel PC) and 390x844 (a phone), and fails when a popup is
// taller or wider than the screen, or its Save / button row is not on screen without scrolling the page.
// It presses the buttons of each page and tab (up to 40, never log out, print, export or download) and closes every
// popup with Esc without saving. Every request that would change data (anything but GET) is blocked in the browser, so a button
// that acts at once changes nothing. Run it against the local DEMO copy only, never production.
//
//   PLAYWRIGHT_CORE=<path to playwright-core>  UI_TOKEN=<an admin's token on the demo>   (or UI_USER and UI_PASSWORD)
//   [UI_WEB=http://localhost:5173] [UI_API=http://localhost:3100/api] [UI_SHOTS=<folder for screenshots>]
//   [UI_SIZES=1366x768,390x844] [UI_ROUTES=inventory,hotel]
//   node tests/ui/popup-fit.mjs
import { createRequire } from "node:module";
import fs from "node:fs";
import { contrast } from "./contrast.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const WEB = process.env.UI_WEB || "http://localhost:5173";
const API = process.env.UI_API || "http://localhost:3100/api";
const SHOTS = process.env.UI_SHOTS || "";
const THEME = process.env.UI_THEME || "light"; // UI_THEME=dark checks the dark theme (the switch's saved choice)
const SIZES = (process.env.UI_SIZES || "1366x768,390x844").split(",").map(s => s.split("x").map(Number));
const ROUTES = process.env.UI_ROUTES ? process.env.UI_ROUTES.split(",").map(r => "/" + r.replace(/^\/+/, "")) : [
  "/owner", "/dashboard", "/pos", "/tables", "/orders", "/order-log", "/menu", "/inventory", "/suppliers", "/purchases/new",
  "/expenses", "/cash-drawer", "/settlements", "/receivables", "/accounts", "/accounts/conversion", "/chart-of-accounts",
  "/ledgers", "/reports", "/loyalty", "/events", "/school", "/payroll", "/staff", "/stays", "/users",
  // the Hotel page's tabs live in the address (lib/hotelNav.ts)
  ...["today", "rooms", "bookings", "housekeeping", "guests", "desk", "receivables", "commissions", "accounts", "registers", "settings", "fx"].map(t => `/hotel?tab=${t}`),
  "/settings", "/data-export", "/help",
];
// Writes are blocked (below), so the check may press almost any button; never these, which leave the page or the
// sign-in, or open the print window or a download
const SKIP = /\b(log ?out|sign ?out|open menu|close menu|print|reprint|download|export|excel|pdf|csv|refresh|help|theme)\b/i; // theme: the top bar's Theme menu is not a popup, and while it is open nothing else can be pressed

async function token() {
  if (process.env.UI_TOKEN) return process.env.UI_TOKEN;
  const r = await fetch(`${API}/auth/login`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: process.env.UI_USER, password: process.env.UI_PASSWORD }) });
  const b = await r.json();
  if (!b.token) throw new Error(`sign-in failed (${r.status})`);
  return b.token;
}

// measured in the page: the open popup's box, and whether its last footer button (or last button) is on screen
const measure = () => {
  const d = [...document.querySelectorAll('[role="dialog"],[role="alertdialog"]')].filter(e => e.getBoundingClientRect().height > 0).pop();
  if (!d) return null;
  const r = d.getBoundingClientRect(), vw = innerWidth, vh = innerHeight;
  const title = (d.querySelector("h2")?.textContent || d.getAttribute("aria-label") || "").trim().slice(0, 60);
  const footer = d.querySelectorAll("[data-dialog-footer] button");
  const buttons = footer.length ? footer : d.querySelectorAll("button:not([title='Close'])");
  const last = buttons[buttons.length - 1];
  let saveVisible = true, saveName = "";
  if (last) {
    const b = last.getBoundingClientRect();
    saveName = (last.textContent || "").trim().slice(0, 40);
    saveVisible = b.top >= 0 && b.bottom <= vh + 0.5 && b.left >= 0 && b.right <= vw + 0.5 && b.height > 0;
  }
  return { title, top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height),
    vw, vh, fits: r.top >= -0.5 && r.bottom <= vh + 0.5 && r.width <= vw + 0.5, saveVisible, saveName, hasFooter: footer.length > 0,
    pageScrolls: document.documentElement.scrollHeight > vh && getComputedStyle(document.body).overflow !== "hidden" && !document.body.hasAttribute("data-scroll-locked") };
};

const settle = async page => { await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {}); await page.waitForTimeout(400); };
const slug = s => s.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase().slice(0, 40);

(async () => {
  const tok = await token();
  const browser = await chromium.launch({ channel: process.env.UI_BROWSER || "msedge", headless: true });
  const results = [];
  for (const [w, h] of SIZES) {
    const page = await browser.newPage({ viewport: { width: w, height: h }, isMobile: w < 600, hasTouch: w < 600 });
    page.on("dialog", d => d.dismiss()); // a native confirm() is never accepted
    let blocked = 0, relogins = 0; // nothing the check clicks may change data: only reads reach the API
    await page.route("**/*", r => { const m = r.request().method(); if (m === "GET" || m === "HEAD" || m === "OPTIONS") return r.continue(); blocked++; return r.abort(); });
    await page.goto(`${WEB}/login`);
    await page.evaluate(t => { localStorage.setItem("lhc_token", t.tok); localStorage.setItem("lhc_update_dismissed", "1"); localStorage.setItem("sulimhadesk-theme", t.theme); }, { tok, theme: THEME });
    for (const route of ROUTES) {
      await page.goto(WEB + route); await settle(page);
      if (page.url().includes("/login")) { // a blocked request can sign the page out: sign in again
        relogins++;
        await page.evaluate(t => { localStorage.setItem("lhc_token", t.tok); localStorage.setItem("lhc_update_dismissed", "1"); localStorage.setItem("sulimhadesk-theme", t.theme); }, { tok, theme: THEME });
        await page.goto(WEB + route); await settle(page);
      }
      const before = results.length;
      const seen = new Set();
      const tabs = await page.getByRole("tab").all().catch(() => []);
      const tabNames = [""];
      for (const t of tabs) { const n = (await t.textContent().catch(() => ""))?.trim(); if (n && !tabNames.includes(n)) tabNames.push(n); }
      for (const tab of tabNames.slice(0, 16)) {
        if (tab) { const t = page.getByRole("tab", { name: tab, exact: true }).first(); if (!(await t.isVisible().catch(() => false))) continue; await t.click().catch(() => {}); await settle(page); }
        const names = await page.evaluate(() => [...document.querySelectorAll("main button, [role=main] button, #root button")]
          .filter(b => b.offsetParent && !b.disabled && !b.closest('[role="dialog"],nav,aside,[role="tablist"]'))
          .map(b => (b.getAttribute("aria-label") || b.getAttribute("title") || b.textContent || "").trim().replace(/\s+/g, " ")));
        for (const name of [...new Set(names)].filter(n => n && !SKIP.test(n)).slice(0, 40)) {
          const kind = name.replace(/[0-9]+/g, "#"); // "Book room 103 from 2026-12-23" and the next day open the same popup
          if (seen.has(kind)) continue; seen.add(kind);
          const url = page.url();
          const btn = page.getByRole("button", { name, exact: true }).first();
          if (!(await btn.isVisible().catch(() => false))) continue;
          await btn.click({ timeout: 2000 }).catch(() => {});
          await page.waitForTimeout(500);
          const m = await page.evaluate(measure);
          if (process.env.UI_DEBUG) console.error(route, tab, name, m ? m.title : "(no popup)");
          if (m) {
            const id = `${slug(route)}${tab ? "_" + slug(tab) : ""}_${slug(name)}_${w}x${h}`;
            if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/${id}.png` }); }
            m.lowContrast = await page.evaluate(contrast, '[role="dialog"],[role="alertdialog"]'); // reported, not a failure (contrast.mjs)
            results.push({ id, route, tab, button: name, size: `${w}x${h}`, ...m });
            await page.keyboard.press("Escape"); await page.waitForTimeout(300);
            if (await page.evaluate(measure)) { await page.keyboard.press("Escape"); await page.waitForTimeout(300); }
          }
          if (page.url() !== url) { await page.goto(url); await settle(page); }
          if (tab) { const t = page.getByRole("tab", { name: tab, exact: true }).first(); if (await t.isVisible().catch(() => false) && (await t.getAttribute("aria-selected")) !== "true") { await t.click().catch(() => {}); await page.waitForTimeout(500); } }
        }
      }
      if (process.env.UI_DEBUG) console.error(`${route}: ${results.length - before} popup(s)`);
    }
    if (blocked) console.log(`${w}x${h}: ${blocked} request(s) that would change data were blocked${relogins ? `, signed in again ${relogins} time(s)` : ""}`);
    await page.close();
  }
  await browser.close();
  const bad = results.filter(r => !r.fits || !r.saveVisible);
  if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); fs.writeFileSync(`${SHOTS}/popup-fit.json`, JSON.stringify(results, null, 1)); }
  console.log(`popups checked: ${results.length} (${new Set(results.map(r => r.title + r.route)).size} different), failing: ${bad.length}; with low contrast: ${results.filter(r => r.lowContrast.length).length}`);
  for (const r of bad) console.log(`FAIL ${r.size} ${r.route}${r.tab ? " > " + r.tab : ""} > "${r.button}" -> "${r.title}": ${!r.fits ? `panel ${r.width}x${r.height} at ${r.top}..${r.bottom} on ${r.vw}x${r.vh}` : ""}${!r.saveVisible ? ` "${r.saveName}" not on screen` : ""}`);
  process.exit(bad.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });

// Page audit (docs/ui-audit.md "The page audit"). Not part of any normal test run. Run it on the local DEMO copy only.
// For each sign-in, screen size and page it saves a screenshot and measures what makes a page hard to use:
//   sideways scrolling, body text under 14 px, buttons and links under 40 px high on a touch screen, buttons with no
//   name, disabled buttons (to check each shows why), tables wider than their box, and pages with almost nothing on them.
// Every request that would change data is blocked, as in popup-fit.mjs.
//
//   PLAYWRIGHT_CORE=<path to playwright-core>  UI_TOKENS=<json file {"admin": "<token>", "reception": "<token>", ...}>
//   [UI_WEB=http://localhost:5173] [UI_SHOTS=<folder>] [UI_SIZES=1366x768,1920x1080,768x1024,390x844] [UI_ROUTES=hotel?tab=today,...] [UI_ALLOW=<regex>]
//   node tests/ui/page-audit.mjs        -> UI_SHOTS/page-audit.json and one PNG per page, size and sign-in
import { createRequire } from "node:module";
import fs from "node:fs";
import { contrast } from "./contrast.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const WEB = process.env.UI_WEB || "http://localhost:5173";
const SHOTS = process.env.UI_SHOTS || "page-audit";
const THEME = process.env.UI_THEME || "light"; // UI_THEME=dark checks the dark theme (the switch's saved choice)
const SIZES = (process.env.UI_SIZES || "1366x768,1920x1080,768x1024,390x844").split(",").map(s => s.split("x").map(Number));
const TOKENS = JSON.parse(fs.readFileSync(process.env.UI_TOKENS, "utf8"));
const ROUTES = (process.env.UI_ROUTES || "owner").split(",").map(r => "/" + r.replace(/^\/+/, ""));
// UI_ALLOW: a regular expression of write addresses let through, e.g. /api/public/session/start so the guests' QR page
// (UI_ROUTES=order/<table token>) opens a table session on the demo copy instead of showing "Reconnecting…"
const ALLOW = process.env.UI_ALLOW ? new RegExp(process.env.UI_ALLOW) : null;
const slug = s => s.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase().slice(0, 50);

// measured in the page
const audit = (touch) => {
  const vis = el => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none"; };
  const name = b => (b.getAttribute("aria-label") || b.getAttribute("title") || b.textContent || "").trim().replace(/\s+/g, " ");
  const main = document.querySelector("main") || document.body;
  const out = { sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1, smallText: [], tinyTargets: [], noName: [], disabled: [], wideTables: [], words: (main.innerText || "").trim().split(/\s+/).length };
  // body text under 14 px: an element whose own text is a sentence (5 words or more); badges, names, dates and figures are labels
  for (const el of main.querySelectorAll("p, td, li, dd, span, label")) {
    const own = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join(" ").trim();
    if (!vis(el) || own.split(/\s+/).length < 5) continue;
    const px = parseFloat(getComputedStyle(el).fontSize);
    if (px < 14) out.smallText.push({ px, tag: el.tagName.toLowerCase(), text: el.textContent.trim().slice(0, 50) });
  }
  for (const b of main.querySelectorAll("button, a[href], [role=button], select, input:not([type=hidden])")) {
    if (!vis(b)) continue;
    const r = b.getBoundingClientRect();
    if (touch && r.height < 40 && !["checkbox", "radio"].includes(b.type) && !["checkbox", "switch", "radio"].includes(b.getAttribute("role"))) out.tinyTargets.push({ h: Math.round(r.height), name: name(b).slice(0, 40) || b.tagName.toLowerCase() });
    if ((b.tagName === "BUTTON" || b.getAttribute("role") === "button") && !name(b) && !b.getAttribute("aria-labelledby")) out.noName.push(b.outerHTML.slice(0, 80));
    if (b.tagName === "BUTTON" && b.disabled) out.disabled.push(name(b).slice(0, 40));
  }
  for (const t of main.querySelectorAll("table")) {
    if (!vis(t)) continue;
    let box = t.parentElement; while (box && box !== main && getComputedStyle(box).overflowX === "visible") box = box.parentElement;
    const scrolls = box && ["auto", "scroll"].includes(getComputedStyle(box).overflowX);
    if (!scrolls && t.getBoundingClientRect().right > innerWidth + 1) out.wideTables.push(Math.round(t.getBoundingClientRect().width));
  }
  return out;
};

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch({ channel: process.env.UI_BROWSER || "msedge", headless: true });
  const results = [];
  for (const [who, tok] of Object.entries(TOKENS)) {
    for (const [w, h] of SIZES) {
      const touch = w < 1024;
      const page = await browser.newPage({ viewport: { width: w, height: h }, isMobile: w < 600, hasTouch: touch });
      // a tablet reports a coarse pointer; Playwright's hasTouch alone does not, so set it through the devtools protocol
      if (touch) await (await page.context().newCDPSession(page)).send("Emulation.setEmulatedMedia", { features: [{ name: "pointer", value: "coarse" }, { name: "hover", value: "none" }] });
      page.on("dialog", d => d.dismiss());
      await page.route("**/*", r => ["GET", "HEAD", "OPTIONS"].includes(r.request().method()) || (ALLOW && ALLOW.test(r.request().url())) ? r.continue() : r.abort());
      await page.goto(`${WEB}/login`);
      await page.evaluate(t => { localStorage.setItem("lhc_token", t.tok); localStorage.setItem("lhc_update_dismissed", "1"); localStorage.setItem("sulimhadesk-theme", t.theme); }, { tok, theme: THEME });
      for (const route of ROUTES) {
        await page.goto(WEB + route);
        await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
        await page.waitForTimeout(500);
        const id = `${slug(route)}_${who}_${w}x${h}`;
        const landed = new URL(page.url()).pathname + new URL(page.url()).search;
        const m = await page.evaluate(audit, touch);
        m.lowContrast = await page.evaluate(contrast, "body"); // text under 4.5:1 (3:1 large) and icons under 3:1 (contrast.mjs)
        await page.screenshot({ path: `${SHOTS}/${id}.png`, fullPage: true });
        results.push({ id, who, route, landed, size: `${w}x${h}`, ...m });
      }
      await page.close();
    }
  }
  await browser.close();
  fs.writeFileSync(`${SHOTS}/page-audit.json`, JSON.stringify(results, null, 1));
  const sum = k => results.filter(r => Array.isArray(r[k]) ? r[k].length : r[k]).length;
  console.log(`pages: ${results.length}; sideways scroll: ${sum("sideways")}; small body text: ${sum("smallText")}; touch targets under 40 px: ${sum("tinyTargets")}; buttons without a name: ${sum("noName")}; tables wider than the screen: ${sum("wideTables")}; with disabled buttons: ${sum("disabled")}; with low contrast: ${sum("lowContrast")} (${results.reduce((n, r) => n + r.lowContrast.length, 0)} places)`);
})().catch(e => { console.error(e); process.exit(2); });

// The guests' QR page audit (branch qr-readability, docs/ui-audit.md "The guests' QR page audit"). Not part of any normal
// test run. It needs only the web (vite or a built copy): every /api/public/* call is answered here from fixed sample data
// (fictional: a table, a menu with photos and Nepali names, a member, an event), so the same screens are measured every
// time, with no database and no real guest's data. Writes are answered too and never leave the browser.
//
// For every screen (menu, a category, the order sheet, my order, loyalty signed out and in, events, the welcome popup),
// every phone width and both staff themes (a guest always gets Light, whatever staff chose), it measures and FAILS on:
//   - text contrast under 4.5:1 (3:1 for 24 px+, or 18.66 px bold) against the WORST pixel behind it: at every scroll
//     step (the page and each scrolling panel) a screenshot is taken with all text hidden, and the darkest and lightest
//     pixel inside each line of text (its own line boxes, clipped to the screen and to any panel that clips it) are
//     compared with the text's colour, so a photo, gradient, glass or glow behind text is caught; a line covered by
//     something else on top is skipped;
//   - the same text under 3:1 in sunlight: the screen at half brightness with 5% of the light reflected off the glass
//     (each luminance L becomes 0.5 L + 0.05 before the WCAG formula), a phone outdoors at low brightness;
//   - any text under 14 px (SVG text included); body text (a sentence of 5 words or more) under 16 px;
//   - a tap target (button, link, field) under 44 x 44 px;
//   - sideways scrolling; layout shift (CLS) above 0.02; a photo below the first screen not lazy-loaded; a photo with
//     no size set before it loads;
//   - Devanagari text in capitals or with letter spacing (it breaks the conjuncts).
// It also reports the line height, the image and font bytes, and saves a screenshot of every screen.
//
//   PLAYWRIGHT_CORE=<path to playwright-core>  [UI_WEB=http://localhost:5173]  [UI_SHOTS=<folder>]
//   [UI_SIZES=360x780,390x844,430x932]  [UI_THEMES=light,dark]  [UI_HERO=stress|missing]  [UI_LOOK=new|old]
//   node tests/ui/guest-audit.mjs   -> UI_SHOTS/guest-audit.json, guest-audit.md (the table) and one PNG per screen
import { createRequire } from "node:module";
import fs from "node:fs";
import { textBoxes } from "./contrast.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const WEB = process.env.UI_WEB || "http://localhost:5173";
const SHOTS = process.env.UI_SHOTS || "guest-audit";
const SIZES = (process.env.UI_SIZES || "360x780,390x844,430x932").split(",").map(s => s.split("x").map(Number));
const THEMES = (process.env.UI_THEMES || "light,dark").split(",");
const HERO = process.env.UI_HERO || "real"; // real: the hero file in public/qr; stress: a worst case (black and white stripes); missing: none
const LOOK = process.env.UI_LOOK || "new";
const TOKEN = "audit-table-token";

// ── sample data (fictional) ──
const svgPhoto = (a, b, c) => `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500" viewBox="0 0 800 500"><defs><radialGradient id="g" cx="40%" cy="40%" r="70%"><stop offset="0" stop-color="${a}"/><stop offset=".6" stop-color="${b}"/><stop offset="1" stop-color="${c}"/></radialGradient></defs><rect width="800" height="500" fill="url(#g)"/><circle cx="420" cy="260" r="150" fill="${a}" opacity=".55"/><circle cx="420" cy="260" r="95" fill="${c}" opacity=".5"/></svg>`;
const PHOTOS = { 1: svgPhoto("#f3e2c7", "#a8703c", "#3b2416"), 2: svgPhoto("#fff4e0", "#d9a35b", "#6b3a1c"), 3: svgPhoto("#f6d9d0", "#b0503a", "#3a1712"), 4: svgPhoto("#e9f0d8", "#7f9a4a", "#26331a") };
// the worst case for a hero: hard black and white stripes, so text must sit on a solid scrim to pass
const STRESS = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 1600 900"><rect width="1600" height="900" fill="#fff"/>${Array.from({ length: 40 }, (_, i) => `<rect x="${i * 40}" width="20" height="900" fill="#000"/>`).join("")}<rect y="300" width="1600" height="60" fill="#c8873a"/></svg>`;
const img = n => `/audit-photo/${n}.svg`;
const categories = [{ id: 1, name: "Coffee", displayOrder: 1 }, { id: 2, name: "नास्ता · Snacks", displayOrder: 2 }, { id: 3, name: "Desserts", displayOrder: 3 }, { id: 4, name: "Tea and juice", displayOrder: 4 }];
const items = [
  { id: 11, categoryId: 1, name: "Flat white", price: "260", isBestseller: true, imageUrl: img(1), description: "Double ristretto with silky steamed milk, from beans roasted in Patan." },
  { id: 12, categoryId: 1, name: "Cappuccino", price: "240", isBestseller: false, imageUrl: img(2), description: "Espresso, steamed milk and a thick layer of foam." },
  { id: 13, categoryId: 1, name: "Iced latte", price: "300", isBestseller: true, imageUrl: img(1), description: null },
  { id: 21, categoryId: 2, name: "मःम (Momo), steamed", price: "260", isBestseller: true, imageUrl: img(3), description: "Ten chicken momo with tomato and sesame achar. गोलभेडा र तिलको अचारसँग।" },
  { id: 22, categoryId: 2, name: "Sel roti with aloo", price: "180", isBestseller: false, imageUrl: null, description: "Rice-flour rings with spiced potato." },
  { id: 31, categoryId: 3, name: "Lemon cake slice", price: "220", isBestseller: false, imageUrl: img(2), description: "Made in our kitchen every morning." },
  { id: 41, categoryId: 4, name: "Masala tea", price: "120", isBestseller: false, imageUrl: img(4), description: "Milk tea with ginger, cardamom and clove." },
];
const tiers = [
  { level: 1, name: "Bronze", pointsRequired: 100, reward: "A free cappuccino", repeatReward: null, resetsCycle: false },
  { level: 2, name: "Silver", pointsRequired: 250, reward: "A cake slice and a coffee", repeatReward: null, resetsCycle: false },
  { level: 3, name: "Gold", pointsRequired: 500, reward: "Breakfast for two", repeatReward: "Breakfast for one", resetsCycle: true },
];
const events = { rules: "One reward per person. The post must stay public for 3 weeks.\nपोस्ट ३ हप्तासम्म सार्वजनिक राख्नुहोस्।", steps: [],
  rewards: [{ kind: "reel", threshold: 1000, name: "A free iced latte", drinkMaxPrice: 400 }, { kind: "reel", threshold: 5000, name: "Lunch for two", drinkMaxPrice: null },
    { kind: "post", threshold: 100, name: "A free cookie", drinkMaxPrice: null }, { kind: "post", threshold: 500, name: "A free cake slice", drinkMaxPrice: null }] };
const orders = [{ id: 1042, orderStatus: "preparing", paymentStatus: "unpaid", totalAmount: "780", items: [{ id: 1, quantity: 2, menuItemName: "Flat white", subtotal: "520", notes: "less sugar" }, { id: 2, quantity: 1, menuItemName: "मःम (Momo), steamed", subtotal: "260", notes: null }] }];
const member = { id: 5, name: "Asha Shrestha", phone: "+9779800000000", totalPoints: 180, loopNumber: 1 };

const answer = (route, body, status = 200) => route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, body: JSON.stringify(body) });
async function mock(page, { withOrders, signedIn }) {
  await page.route("**/api/public/**", route => {
    const u = new URL(route.request().url()), p = u.pathname.replace(/.*\/api\/public/, "");
    if (route.request().method() === "OPTIONS") return answer(route, {});
    if (p === "/session/start" || p === "/session/validate") return answer(route, { sessionToken: "audit-session", tableNumber: 7, tableName: "Courtyard 7" });
    if (p === "/menu") return answer(route, { categories, items, vat: { active: false } });
    if (p === "/my-orders") return answer(route, withOrders ? orders : []);
    if (p === "/loyalty/rewards") return answer(route, tiers);
    if (p === "/loyalty/points-rule") return answer(route, { rsPerPoint: 10 });
    if (p === "/loyalty/me") return signedIn ? answer(route, { customer: member }) : answer(route, { error: "no" }, 401);
    if (p === "/loyalty/redemptions") return answer(route, []);
    if (p === "/events") return answer(route, events);
    return answer(route, { ok: true }); // any write: answered here, never sent
  });
  // the demo copy's own "SAMPLE – TEST DATA" banner (a running demo API) is not part of the guests' page: answer as production
  await page.route("**/api/healthz", route => route.fulfill({ contentType: "application/json", body: '{"status":"ok"}' }));
  await page.route("**/audit-photo/*", route => { const n = route.request().url().match(/(\d+)\.svg/)[1]; return route.fulfill({ contentType: "image/svg+xml", body: PHOTOS[n] }); });
  if (HERO !== "real") await page.route("**/qr/hero*", route => HERO === "missing" ? route.fulfill({ status: 404, body: "" }) : route.fulfill({ contentType: "image/svg+xml", body: STRESS }));
}

// the screens: how to reach each one from a fresh load
const SCREENS = [
  { id: "welcome", keepWelcome: true },
  { id: "menu" },
  { id: "category", go: async p => { await p.locator("section button", { hasText: "Coffee" }).first().click(); } },
  { id: "order-sheet", go: async p => { await p.getByRole("button", { name: "Add Flat white" }).first().click(); await p.getByRole("button", { name: "Add Iced latte" }).first().click(); await p.getByRole("button", { name: /View order/ }).click(); } },
  { id: "my-order", withOrders: true, go: async p => { await tab(p, "My order"); } },
  { id: "loyalty-signin", go: async p => { await tab(p, "Loyalty"); } },
  { id: "loyalty", signedIn: true, go: async p => { await tab(p, "Loyalty"); } },
  { id: "events", go: async p => { await tab(p, "Events"); } },
];
const tab = (p, name) => p.locator("nav button", { hasText: name }).first().click();

// measured in the page: tap targets, sideways scroll, images
const pageChecks = () => {
  const vis = el => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none" && !el.closest("[aria-hidden=true]"); };
  const name = b => (b.getAttribute("aria-label") || b.textContent || b.getAttribute("placeholder") || b.tagName).trim().replace(/\s+/g, " ").slice(0, 40);
  const tiny = [];
  for (const b of document.querySelectorAll("button, a[href], [role=button], select, input:not([type=hidden]), textarea")) {
    if (!vis(b)) continue;
    const r = b.getBoundingClientRect();
    if (r.height < 43.5 || r.width < 43.5) tiny.push({ w: Math.round(r.width), h: Math.round(r.height), name: name(b) });
  }
  const imgs = [...document.querySelectorAll("img")].filter(vis);
  const noLazy = imgs.filter(i => i.getBoundingClientRect().top > innerHeight && i.loading !== "lazy").map(i => i.src.slice(-40));
  const noSize = imgs.filter(i => { const cs = getComputedStyle(i); return !(i.getAttribute("width") && i.getAttribute("height")) && cs.aspectRatio === "auto" && !(cs.height.endsWith("px") && i.style.height); }).map(i => i.src.slice(-40));
  return { sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1, tiny, noLazy, noSize, dark: document.documentElement.classList.contains("dark") };
};

const lum = c => { const f = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
const ratioL = (x, y) => (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
const sun = L => 0.5 * L + 0.05;
const over = (top, under) => { const a = top[3]; return [0, 1, 2].map(i => top[i] * a + under[i] * (1 - a)); };
const DEVANAGARI = /[\u0900-\u097F]/;

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch({ channel: process.env.UI_BROWSER || "msedge", headless: true });
  const results = [];
  for (const theme of THEMES) for (const [w, h] of SIZES) for (const s of SCREENS) {
    // reduced motion: the welcome carousel stays on its first slide and nothing moves while pixels are read
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, reducedMotion: "reduce" });
    const page = await ctx.newPage();
    await mock(page, s);
    let imageBytes = 0, fontBytes = 0; const fonts = [];
    page.on("response", async r => { try { const t = r.request().resourceType(); if (t !== "image" && t !== "font") return; const b = (await r.body()).length; if (t === "image") imageBytes += b; else { fontBytes += b; fonts.push(`${r.url().split("/").pop().slice(0, 30)} ${Math.round(b / 1024)} kB`); } } catch { /* a redirect */ } });
    await page.addInitScript(({ theme, token, signedIn }) => {
      try { localStorage.setItem("sulimhadesk-theme", theme); if (signedIn) localStorage.setItem(`lhc_loyalty_${token}`, "audit-loyalty-token"); } catch { /* */ }
      window.__cls = 0;
      window.__clsSrc = [];
      new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) { window.__cls += e.value; window.__clsSrc.push({ v: Math.round(e.value * 1000) / 1000, at: Math.round(e.startTime), moved: e.sources.map(s => { const n = s.node; const what = n ? (n.nodeType === 3 ? `text "${n.textContent.slice(0, 20)}"` : `${n.nodeName.toLowerCase()}.${String(n.className || "").split(" ")[0]}`) : "?"; return `${what} y${Math.round(s.previousRect.y)}->${Math.round(s.currentRect.y)} x${Math.round(s.previousRect.x)}->${Math.round(s.currentRect.x)}`; }) }); } }).observe({ type: "layout-shift", buffered: true });
    }, { theme, token: TOKEN, signedIn: !!s.signedIn });
    await page.goto(`${WEB}/order/${TOKEN}?ui=${LOOK}`);
    await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
    const welcomeBtn = page.getByRole("button", { name: "Maybe later" });
    await welcomeBtn.waitFor({ timeout: 4000 }).catch(() => {});
    if (!s.keepWelcome) { if (await welcomeBtn.count()) await welcomeBtn.click(); await page.waitForTimeout(150); }
    if (s.go) await s.go(page);
    await page.waitForTimeout(700); // the tab fade and the sheet's slide finish
    const cls = await page.evaluate(() => window.__cls), clsSources = await page.evaluate(() => window.__clsSrc);
    const m = await page.evaluate(pageChecks);

    // text: at every scroll position of the page and of any scrolling panel (the order sheet), read the line boxes, take
    // a screenshot with all text hidden and keep the darkest and lightest pixel under each line: the worst background
    const els = new Map(); // data-ga id -> { box, extremes: [[r,g,b], ...] }
    const scrollers = await page.evaluate(() => {
      const list = [null];
      for (const e of document.querySelectorAll("*")) { const cs = getComputedStyle(e); if (/(auto|scroll)/.test(cs.overflowY) && e.scrollHeight > e.clientHeight + 8 && e.getBoundingClientRect().height > 40) { e.dataset.gaScroll = String(list.length); list.push(list.length); } }
      return list;
    });
    for (const sc of scrollers) {
      for (let step = 0; step < 12; step++) {
        const moved = await page.evaluate(({ sc, step }) => {
          const el = sc == null ? null : document.querySelector(`[data-ga-scroll="${sc}"]`);
          const view = el ? el.clientHeight : innerHeight, max = (el ? el.scrollHeight : document.documentElement.scrollHeight) - view;
          const to = Math.min(max, Math.round(step * view * 0.75));
          if (step > 0 && to <= (el ? el.scrollTop : scrollY) ) return false;
          if (el) el.scrollTop = to; else window.scrollTo(0, to);
          return true;
        }, { sc, step });
        if (!moved) break;
        await page.waitForTimeout(120);
        const boxes = (await page.evaluate(textBoxes, "body")).filter(b => !b.disabled);
        const hide = await page.addStyleTag({ content: "*{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;caret-color:transparent!important} svg text,svg tspan{fill:transparent!important}" });
        await page.waitForTimeout(60);
        const png = (await page.screenshot({ type: "png" })).toString("base64");
        await hide.evaluate(el => el.remove());
        const todo = boxes.flatMap(bx => bx.rects.filter(r => !r.covered).map(r => ({ id: bx.id, r })));
        const ext = await page.evaluate(async ({ png, rects, dpr }) => {
          const im = new Image(); im.src = "data:image/png;base64," + png; await im.decode();
          const cv = document.createElement("canvas"); cv.width = im.width; cv.height = im.height; const cx = cv.getContext("2d", { willReadFrequently: true }); cx.drawImage(im, 0, 0);
          const lum = p => { const f = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(p[0]) + 0.7152 * f(p[1]) + 0.0722 * f(p[2]); };
          return rects.map(({ r }) => {
            const x = Math.max(0, Math.floor(r.x * dpr)), y = Math.max(0, Math.floor(r.y * dpr)), ww = Math.max(1, Math.min(cv.width - x, Math.floor(r.w * dpr))), hh = Math.max(1, Math.min(cv.height - y, Math.floor(r.h * dpr)));
            const d = cx.getImageData(x, y, ww, hh).data; let lo = null, hi = null, l0 = 2, l1 = -1;
            for (let i = 0; i < d.length; i += 4) { const p = [d[i], d[i + 1], d[i + 2]]; const L = lum(p); if (L < l0) { l0 = L; lo = p; } if (L > l1) { l1 = L; hi = p; } }
            return [lo, hi];
          });
        }, { png, rects: todo, dpr: 2 });
        boxes.forEach(bx => { if (!els.has(bx.id)) els.set(bx.id, { box: bx, extremes: [] }); });
        todo.forEach((t, k) => els.get(t.id).extremes.push(...ext[k]));
      }
      await page.evaluate(sc => { const el = sc == null ? null : document.querySelector(`[data-ga-scroll="${sc}"]`); if (el) el.scrollTop = 0; else window.scrollTo(0, 0); }, sc);
    }
    const text = [...els.values()].map(({ box: b, extremes }) => {
      const big = b.px >= 24 || (b.px >= 18.66 && b.weight >= 700), need = big ? 3 : 4.5;
      if (!extremes.length) return { ...b, need, ratio: null, sunRatio: null }; // never uncovered on screen: not measured
      let ratio = 99, sunRatio = 99;
      for (const u of extremes) { const fg = over(b.fg, u); const a = lum(fg), c = lum(u); ratio = Math.min(ratio, ratioL(a, c)); sunRatio = Math.min(sunRatio, ratioL(sun(a), sun(c))); }
      return { ...b, need, ratio: Math.round(ratio * 100) / 100, sunRatio: Math.round(sunRatio * 100) / 100, pixels: true };
    });
    const id = `${s.id}_${w}_${theme}`;
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: `${SHOTS}/${id}.png`, fullPage: false });
    const sentence = t => t.text.split(/\s+/).filter(x => /\p{L}{2}/u.test(x)).length >= 5 && !["button", "label", "h1", "h2", "h3"].includes(t.tag);
    const fails = {
      lowContrast: text.filter(t => t.ratio != null && t.ratio + 0.005 < t.need).map(t => ({ text: t.text, ratio: t.ratio, need: t.need, px: t.px, pixels: t.pixels })),
      sunlight: text.filter(t => t.sunRatio != null && t.sunRatio + 0.005 < 3).map(t => ({ text: t.text, sun: t.sunRatio, px: t.px })),
      under14: text.filter(t => t.px < 13.95).map(t => ({ text: t.text, px: t.px })),
      body16: text.filter(t => sentence(t) && t.px < 15.95).map(t => ({ text: t.text, px: t.px })),
      tapTargets: m.tiny, sideways: m.sideways ? [true] : [], cls: cls > 0.02 ? [Math.round(cls * 1000) / 1000] : [],
      notLazy: m.noLazy, noSize: m.noSize, guestDark: m.dark ? [true] : [],
      devanagari: text.filter(t => DEVANAGARI.test(t.text) && (t.upper || (t.tracking !== "normal" && parseFloat(t.tracking) > 0))).map(t => ({ text: t.text, upper: t.upper, tracking: t.tracking })),
    };
    const measured = text.filter(t => t.ratio != null);
    const lh = text.filter(t => sentence(t)).map(t => (t.lineHeight === "normal" ? 1.2 : parseFloat(t.lineHeight) / t.px));
    results.push({ id, screen: s.id, width: w, theme, cls: Math.round(cls * 1000) / 1000, clsSources, imageKB: Math.round(imageBytes / 1024), fontKB: Math.round(fontBytes / 1024), fonts,
      minPx: Math.min(...text.map(t => t.px)), minRatio: Math.min(...measured.map(t => t.ratio)), minSun: Math.min(...measured.map(t => t.sunRatio)), unmeasured: text.filter(t => t.ratio == null).map(t => t.text).slice(0, 10),
      minBodyLineHeight: lh.length ? Math.round(Math.min(...lh) * 100) / 100 : null, measuredTexts: measured.length,
      smallestTarget: m.tiny.length ? Math.min(...m.tiny.map(t => Math.min(t.w, t.h))) : null, fails });
    await ctx.close();
  }
  await browser.close();
  fs.writeFileSync(`${SHOTS}/guest-audit.json`, JSON.stringify(results, null, 1));
  const count = k => results.reduce((n, r) => n + r.fails[k].length, 0);
  const keys = Object.keys(results[0].fails);
  const rows = results.filter(r => r.theme === THEMES[0]).map(r => `| ${r.screen} | ${r.width} | ${r.minPx} | ${r.minRatio} | ${r.minSun} | ${r.minBodyLineHeight ?? "-"} | ${r.fails.under14.length} | ${r.fails.lowContrast.length} | ${r.fails.sunlight.length} | ${r.fails.tapTargets.length}${r.smallestTarget != null ? ` (${r.smallestTarget} px)` : ""} | ${r.cls} |`);
  fs.writeFileSync(`${SHOTS}/guest-audit.md`, ["| Screen | Width | Smallest text px | Lowest contrast | Lowest in sunlight | Body line height | Text < 14 px | Under contrast | Under 3:1 in sun | Targets < 44 px | CLS |", "|---|---|---|---|---|---|---|---|---|---|---|", ...rows].join("\n") + "\n");
  for (const r of results) { const bad = keys.filter(k => r.fails[k].length); if (bad.length) console.log(`FAIL ${r.id}: ${bad.map(k => `${k} ${r.fails[k].length}`).join(", ")}`); }
  console.log(`${results.length} screens. ${keys.map(k => `${k} ${count(k)}`).join(", ")}. Images ${Math.max(...results.map(r => r.imageKB))} kB max, fonts ${Math.max(...results.map(r => r.fontKB))} kB max.`);
  process.exit(keys.some(k => count(k)) ? 1 : 0);
})();

// Contrast check (docs/ui-audit.md section 6), run in the page by page-audit.mjs and popup-fit.mjs.
// For every visible element with its own text: the text colour against the colour behind it (the element's and its
// parents' backgrounds, see-through ones blended), needing 4.5:1, or 3:1 for large text (24 px, or 18.66 px bold).
// Icons (lucide svgs, drawn in currentColor) need 3:1. Disabled controls are left out (WCAG exempts them). A background
// image or gradient behind the text cannot be measured, so that text is skipped. Colours are read through a canvas,
// so oklch, hsl and named colours all come out as the sRGB the screen shows.
export const contrast = (rootSel) => {
  const roots = [...document.querySelectorAll(rootSel || "body")].filter(e => e.getBoundingClientRect().height > 0);
  const root = roots.pop();
  if (!root) return [];
  const cv = document.createElement("canvas"); cv.width = cv.height = 1;
  const cx = cv.getContext("2d", { willReadFrequently: true });
  const memo = new Map();
  const rgba = c => {
    if (memo.has(c)) return memo.get(c);
    cx.clearRect(0, 0, 1, 1); cx.fillStyle = "#000"; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1);
    const d = cx.getImageData(0, 0, 1, 1).data; const v = [d[0], d[1], d[2], d[3] / 255]; memo.set(c, v); return v;
  };
  const over = (top, under) => { const a = top[3]; return [0, 1, 2].map(i => top[i] * a + under[i] * (1 - a)).concat(1); };
  const lum = c => { const f = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const page = rgba(getComputedStyle(document.body).backgroundColor)[3] > 0 ? rgba(getComputedStyle(document.body).backgroundColor)
    : rgba(getComputedStyle(document.documentElement).backgroundColor)[3] > 0 ? rgba(getComputedStyle(document.documentElement).backgroundColor) : [255, 255, 255, 1];
  // the colour behind an element, or null when an image or gradient is behind it
  const behind = el => {
    const layers = [];
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.backgroundImage && cs.backgroundImage !== "none") return null;
      const c = rgba(cs.backgroundColor);
      if (c[3] > 0) { layers.push(c); if (c[3] >= 1) break; }
    }
    let col = layers.length && layers[layers.length - 1][3] >= 1 ? layers.pop() : page;
    while (layers.length) col = over(layers.pop(), col);
    return col;
  };
  const opacity = el => { let o = 1; for (let e = el; e && e.nodeType === 1; e = e.parentElement) o *= parseFloat(getComputedStyle(e).opacity); return o; };
  const visible = el => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 1 && r.height > 1 && cs.visibility !== "hidden" && !el.closest("[aria-hidden=true]:not(svg)"); };
  const off = el => el.closest(":disabled, [aria-disabled=true], [data-disabled]");
  const hex = c => "#" + c.slice(0, 3).map(v => Math.round(v).toString(16).padStart(2, "0")).join("");
  const out = [], seen = new Set();
  const check = (el, text, need, kind) => {
    const bg = behind(el); if (!bg || opacity(el) < 0.05) return; // fully faded (e.g. a close button shown on hover) is not on screen
    const cs = getComputedStyle(el);
    let fg = rgba(cs.color); fg = [fg[0], fg[1], fg[2], fg[3] * opacity(el)];
    const r = ratio(over(fg, bg), bg);
    if (r + 0.005 >= need) return;
    const key = `${text}|${hex(fg)}|${hex(bg)}`; if (seen.has(key)) return; seen.add(key);
    out.push({ ratio: Math.round(r * 100) / 100, need, kind, text: text.slice(0, 50), fg: hex(over(fg, bg)), bg: hex(bg), px: parseFloat(cs.fontSize) });
  };
  for (const el of root.querySelectorAll("*")) {
    if (el.closest("svg, script, style, noscript") && el.tagName.toLowerCase() !== "svg") continue;
    if (el.tagName.toLowerCase() === "svg") {
      if (el.classList.contains("lucide") && visible(el) && !off(el) && el.getAttribute("stroke") === "currentColor") check(el, `(icon) ${(el.closest("button,a,[role=button]")?.textContent || el.parentElement?.textContent || "").trim()}`, 3, "icon");
      continue;
    }
    const own = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join(" ").trim();
    if (!own || !visible(el) || off(el)) continue;
    const cs = getComputedStyle(el), px = parseFloat(cs.fontSize), bold = parseInt(cs.fontWeight) >= 700;
    check(el, own, px >= 24 || (px >= 18.66 && bold) ? 3 : 4.5, "text");
  }
  return out.sort((a, b) => a.ratio - b.ratio).slice(0, 40);
};

// Every visible text on the screen now, for the guests' QR page audit (tests/ui/guest-audit.mjs): its size, weight,
// colour and the boxes of its lines (from the text itself, so a button's rounded corners are not "behind the text"). The
// audit reads the real pixels under those boxes from a screenshot with all text hidden, so photos, gradients, glows and
// see-through panels behind the text are all measured. A line hidden under something else (a sticky bar, a popup) is
// marked covered and measured at another scroll position. SVG <text> is included. Each element gets a data-ga id.
export const textBoxes = (rootSel) => {
  const root = document.querySelector(rootSel || "body");
  if (!root) return [];
  const cv = document.createElement("canvas"); cv.width = cv.height = 1;
  const cx = cv.getContext("2d", { willReadFrequently: true });
  const rgba = c => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = "#000"; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const opacity = el => { let o = 1; for (let e = el; e && e.nodeType === 1; e = e.parentElement) o *= parseFloat(getComputedStyle(e).opacity); return o; };
  window.__gaN = window.__gaN || 0;
  const out = [];
  for (const el of root.querySelectorAll("*")) {
    const tag = el.tagName.toLowerCase();
    if (["script", "style", "noscript", "title", "option"].includes(tag)) continue;
    if (el.closest("svg") && tag !== "text" && tag !== "tspan") continue;
    const nodes = [...el.childNodes].filter(n => n.nodeType === 3 && n.textContent.trim());
    if (!nodes.length) continue;
    const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
    if (r.width <= 1 || r.height <= 1 || cs.visibility === "hidden" || el.closest("[aria-hidden=true]:not(svg)")) continue;
    const op = opacity(el); if (op < 0.05) continue;
    if (!el.dataset.ga) el.dataset.ga = String(++window.__gaN);
    let fg = rgba(tag === "text" || tag === "tspan" ? (cs.fill && cs.fill !== "none" ? cs.fill : cs.color) : cs.color); fg = [fg[0], fg[1], fg[2], fg[3] * op];
    const lines = [];
    for (const n of nodes) { const rg = document.createRange(); rg.selectNodeContents(n); for (const q of rg.getClientRects()) if (q.width > 1 && q.height > 1) lines.push(q); }
    if (!lines.length) lines.push(r);
    // what of each line shows: inside the screen and inside every ancestor that clips or scrolls
    let box = { l: 0, t: 0, r: innerWidth, b: innerHeight };
    for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) {
      const ec = getComputedStyle(e);
      if (ec.overflowX !== "visible" || ec.overflowY !== "visible") { const q = e.getBoundingClientRect(); box = { l: Math.max(box.l, q.left), t: Math.max(box.t, q.top), r: Math.min(box.r, q.right), b: Math.min(box.b, q.bottom) }; }
    }
    const rects = lines.filter(q => q.bottom > box.t + 1 && q.top < box.b - 1 && q.right > box.l + 1 && q.left < box.r - 1).map(q => {
      const x = Math.max(box.l, q.left), y = Math.max(box.t, q.top), w = Math.min(box.r, q.right) - x, h = Math.min(box.b, q.bottom) - y;
      const hit = document.elementFromPoint(x + w / 2, y + h / 2);
      const covered = !hit || !(hit === el || el.contains(hit) || hit.contains(el) || hit.closest("svg") === el.closest("svg") && !!el.closest("svg"));
      return { x, y, w, h, covered };
    });
    out.push({ id: el.dataset.ga, text: nodes.map(n => n.textContent).join(" ").trim().replace(/\s+/g, " ").slice(0, 60), tag, px: parseFloat(cs.fontSize), weight: parseInt(cs.fontWeight) || 400, fg,
      disabled: !!el.closest(":disabled, [aria-disabled=true], [data-disabled]"), rects, upper: cs.textTransform === "uppercase", tracking: cs.letterSpacing, lineHeight: cs.lineHeight, font: cs.fontFamily });
  }
  return out;
};

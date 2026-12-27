// The QR page's hero image (branch qr-readability): public/qr/hero-1600.webp and hero-800.webp, 16:9, cropped to the
// centre. Encoded by the browser's own WebP encoder through playwright-core (no image library is added); the quality
// steps down until the large file is at most 150 kB and the small one at most 60 kB.
//
//   PLAYWRIGHT_CORE=<path to playwright-core>  node scripts/make-qr-hero.mjs [photo.jpg|png|webp]
//
// With no photo it draws the built-in picture (a carved Newari window lit from inside, on a Patan brick wall). To use a
// real photo of the café, pass its path: keep the bright part in the top half, as the bottom fades into the text panel.
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const OUT = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..", "public", "qr");

const diamonds = [];
for (let y = 0; y < 9; y++) for (let x = 0; x < 9; x++) diamonds.push(`M${x * 40 + 20} ${y * 40 + 4} L${x * 40 + 36} ${y * 40 + 20} L${x * 40 + 20} ${y * 40 + 36} L${x * 40 + 4} ${y * 40 + 20} Z`);
const beads = Array.from({ length: 23 }, (_, i) => `<circle cx="${590 + i * 19}" cy="0" r="5"/>`).join("");
const fringe = Array.from({ length: 15 }, (_, i) => `<path d="M${560 + i * 32} 0 q16 26 32 0" />`).join("");
const DRAWN = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 1600 900">
<defs>
  <linearGradient id="wall" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5a2e1c"/><stop offset=".55" stop-color="#3b1e12"/><stop offset="1" stop-color="#1c0f09"/></linearGradient>
  <pattern id="brick" width="96" height="36" patternUnits="userSpaceOnUse"><rect width="96" height="36" fill="none"/><path d="M0 35.5 H96 M0 17.5 H96 M48 0 V17.5 M0 18 V36 M96 18 V36" stroke="#1a0c06" stroke-opacity=".38" stroke-width="2.5"/></pattern>
  <radialGradient id="spill" cx="50%" cy="38%" r="42%"><stop offset="0" stop-color="#f6b766" stop-opacity=".55"/><stop offset=".5" stop-color="#d98c3f" stop-opacity=".18"/><stop offset="1" stop-color="#d98c3f" stop-opacity="0"/></radialGradient>
  <radialGradient id="light" cx="50%" cy="55%" r="65%"><stop offset="0" stop-color="#fff1c9"/><stop offset=".45" stop-color="#f7c072"/><stop offset="1" stop-color="#b8682a"/></radialGradient>
  <linearGradient id="wood" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a2013"/><stop offset="1" stop-color="#20110a"/></linearGradient>
  <linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset=".55" stop-color="#26170F" stop-opacity="0"/><stop offset="1" stop-color="#26170F" stop-opacity=".85"/></linearGradient>
</defs>
<rect width="1600" height="900" fill="url(#wall)"/>
<rect width="1600" height="900" fill="url(#brick)"/>
<rect width="1600" height="900" fill="url(#spill)"/>
<!-- the torana over the window: an arch with a carved fringe -->
<path d="M540 196 Q800 30 1060 196 Z" fill="url(#wood)" stroke="#c8873a" stroke-opacity=".55" stroke-width="3"/>
<path d="M600 190 Q800 76 1000 190" fill="none" stroke="#c8873a" stroke-opacity=".45" stroke-width="2"/>
<circle cx="800" cy="128" r="16" fill="#c8873a" fill-opacity=".7"/>
<!-- the frame -->
<rect x="560" y="186" width="480" height="440" rx="6" fill="url(#wood)" stroke="#120804" stroke-width="4"/>
<g fill="#c8873a" fill-opacity=".6" transform="translate(0 193)">${beads}</g>
<g fill="none" stroke="#c8873a" stroke-opacity=".5" stroke-width="2" transform="translate(0 652)">${fringe}</g>
<!-- the lit opening behind a lattice of diamonds -->
<rect x="620" y="200" width="360" height="360" fill="url(#light)"/>
<g transform="translate(620 200)"><path fill="#24130b" fill-rule="evenodd" d="M0 0 H360 V360 H0 Z ${diamonds.join(" ")}"/></g>
<rect x="620" y="200" width="360" height="360" fill="none" stroke="#120804" stroke-width="6"/>
<!-- the sill and a brass lamp -->
<rect x="530" y="626" width="540" height="26" rx="4" fill="#2c170d" stroke="#c8873a" stroke-opacity=".35" stroke-width="2"/>
<ellipse cx="800" cy="618" rx="44" ry="10" fill="#b8742c"/>
<path d="M764 616 Q800 650 836 616 Z" fill="#9a5e22"/>
<path d="M800 556 C788 580 790 600 800 608 C810 600 812 580 800 556 Z" fill="#ffd27a"/>
<ellipse cx="800" cy="596" rx="60" ry="40" fill="#ffcf7a" fill-opacity=".18"/>
<rect width="1600" height="900" fill="url(#fade)"/>
</svg>`;

(async () => {
  const src = process.argv[2];
  const dataUrl = src ? `data:image/${path.extname(src).slice(1).replace("jpg", "jpeg")};base64,${fs.readFileSync(src).toString("base64")}` : `data:image/svg+xml;base64,${Buffer.from(DRAWN).toString("base64")}`;
  const browser = await chromium.launch({ channel: process.env.UI_BROWSER || "msedge", headless: true });
  const page = await browser.newPage();
  fs.mkdirSync(OUT, { recursive: true });
  for (const [w, maxKB] of [[1600, 150], [800, 60]]) {
    const out = await page.evaluate(async ({ dataUrl, w, maxKB }) => {
      const im = new Image(); im.src = dataUrl; await im.decode();
      const h = Math.round(w * 9 / 16), cv = document.createElement("canvas"); cv.width = w; cv.height = h;
      const s = Math.max(w / im.naturalWidth, h / im.naturalHeight), dw = im.naturalWidth * s, dh = im.naturalHeight * s;
      const cx = cv.getContext("2d"); cx.imageSmoothingQuality = "high"; cx.drawImage(im, (w - dw) / 2, (h - dh) / 2, dw, dh);
      let q = 0.86, url = "";
      for (; q > 0.3; q -= 0.06) { url = cv.toDataURL("image/webp", q); if (url.length * 0.75 <= maxKB * 1024) break; }
      return { url, q };
    }, { dataUrl, w, maxKB });
    if (!out.url.startsWith("data:image/webp")) throw new Error("this browser cannot encode WebP");
    const buf = Buffer.from(out.url.split(",")[1], "base64");
    fs.writeFileSync(path.join(OUT, `hero-${w}.webp`), buf);
    console.log(`hero-${w}.webp ${Math.round(buf.length / 1024)} kB (quality ${out.q.toFixed(2)})`);
  }
  await browser.close();
})();

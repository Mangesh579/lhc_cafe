// small-hardening-2 (owner's audit list, 2026-12-28): source checks for the web side of the items
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const WEB = path.resolve(__dirname, "../../../lhc-cafe/src");
const read = (f: string) => fs.readFileSync(path.join(WEB, f), "utf8");

describe("POS item photos", () => {
  it("are lazy below the fold, async-decoded, sized, and the first two rows stay eager", () => {
    const src = read("pages/pos.tsx");
    const img = src.match(/<img src=\{item\.imageUrl\}[^>]*>/s)?.[0] ?? "";
    expect(img).toMatch(/loading=\{idx < POS_EAGER_PHOTOS \? "eager" : "lazy"\}/);
    expect(img).toMatch(/decoding="async"/);
    expect(img).toMatch(/width=\{\d+\}/);
    expect(img).toMatch(/height=\{\d+\}/);
    expect(src).toMatch(/const POS_EAGER_PHOTOS = 8;/);
    expect(src).toMatch(/<div className="h-28 w-full[^"]*">\s*\{\/\*[\s\S]*?\*\/\}\s*<img/); // the box keeps its fixed height
  });
});

describe("pictures are shrunk before upload", async () => {
  const { shrinkPlan, SHRINK_MAX_SIDE, SHRINK_QUALITY } = await import("../../../lhc-cafe/src/lib/shrinkImage");
  it("only an image larger than 1600 px, to a longest side of 1600, quality 0.8", () => {
    expect([SHRINK_MAX_SIDE, SHRINK_QUALITY]).toEqual([1600, 0.8]);
    expect(shrinkPlan("image/jpeg", 4032, 3024)).toEqual({ w: 1600, h: 1200, type: "image/jpeg" });
    expect(shrinkPlan("image/jpeg", 3024, 4032)).toEqual({ w: 1200, h: 1600, type: "image/jpeg" }); // portrait (after EXIF turning)
    expect(shrinkPlan("image/png", 2400, 1080)).toEqual({ w: 1600, h: 720, type: "image/webp" });
    expect(shrinkPlan("image/webp", 1600, 900)).toBeNull(); // already small enough
    expect(shrinkPlan("image/jpeg", 800, 600)).toBeNull();
    expect(shrinkPlan("application/pdf", 5000, 5000)).toBeNull(); // PDFs untouched
    expect(shrinkPlan("image/gif", 5000, 5000)).toBeNull();
  });
  it("both uploads go through it; a failure or a bigger result sends the original", () => {
    expect(read("lib/expenseApi.ts")).toMatch(/const file = await shrinkImage\(original\)/);
    expect(read("pages/events.tsx")).toMatch(/const pic = await shrinkImage\(file\)[\s\S]*body: pic/);
    const lib = read("lib/shrinkImage.ts");
    expect(lib).toMatch(/imageOrientation: "from-image"/);
    expect(lib).toMatch(/blob\.size >= file\.size\) return file/);
    expect(lib).toMatch(/catch \{ return file; \}/);
  });
});

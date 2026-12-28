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
  const SHRINK = "../../../lhc-cafe/src/lib/shrinkImage"; // a variable, so the API's typecheck does not pull in the web file
  const { shrinkPlan, SHRINK_MAX_SIDE, SHRINK_QUALITY } = await import(/* @vite-ignore */ SHRINK);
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

describe("Order Log All history", () => {
  it("pages of 100 with Load more and the matching count; filters and search go to the server; exports fetch every match", () => {
    const src = read("pages/order-log.tsx");
    expect(src).toMatch(/const ORDER_LOG_PAGE = 100;/);
    // the day view and the last 30 days load as before
    expect(src).toMatch(/useListOrders<Order\[\]>\(dateFilter \? \{ date: dateFilter \} : \{ from: since30 \}, \{ query: \{ enabled: !paged \}/);
    const filters = src.slice(src.indexOf("const serverFilters = new URLSearchParams("), src.indexOf(".toString();", src.indexOf("const serverFilters")));
    for (const k of ["status", "payment", "paymentStatus", "categoryId", "table", "staff", "customerId", "bill", "dayFrom", "dayTo"]) expect(filters).toMatch(new RegExp(`\\b${k}\\b`));
    expect(src).toMatch(/setTimeout\(\(\) => setTyped\(/); // the text boxes wait for a pause in typing
    expect(src).toMatch(/X-Total-Count/);
    expect(src).toMatch(/Load more \(next \$\{ORDER_LOG_PAGE\} bills\)/);
    expect(src.match(/const ordersToExport = \(await ordersForExport\(\)\)/g)).toHaveLength(3); // CSV, Excel, PDF
    expect(src).toMatch(/return applyFilters\(\(await fetchOrders\(serverFilters\)\)\.rows\)/);
    expect(src).toMatch(/const filteredOrders = orders \? applyFilters\(orders\) : \[\];/); // the page's own check still runs
  });
});

describe("Waste Log pages", () => {
  it("Load more on screen; the three exports fetch every entry of the department", () => {
    const src = read("pages/inventory.tsx");
    expect(src).toMatch(/const WASTE_PAGE = 100;/);
    expect(src).toMatch(/\/waste\?department=\$\{wasteDept\}&limit=\$\{WASTE_PAGE\}`\)/);
    expect(src).toMatch(/Load more \(next \$\{WASTE_PAGE\} entries\)/);
    expect(src).toMatch(/\/waste\?department=\$\{wasteDept\}&all=1/);
    expect(src.match(/onClick=\{\(\) => exportWaste\("(csv|excel|pdf)"\)\}/g)).toHaveLength(3);
    expect(src).not.toMatch(/exportLogRange\(filteredWasteLogs/);
  });
});

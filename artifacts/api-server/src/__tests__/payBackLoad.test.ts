// fix-pay-back-load (owner, 2026-12-28): after item-discounts, Mark Paid on Active Orders saved the payment, then the page
// showed "This page could not be loaded... check the internet connection". The Pay dialog stays on screen while it closes,
// after paymentModalOrder is set to null, and the item-discount list read paymentModalOrder!.items (null.items).
// The browser check is lhc-cafe/tests/ui/pay-close.mjs; this file keeps the two causes from coming back in the normal run.
import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const WEB_FAIL = "../../../lhc-cafe/src/lib/pageFail";
const web = (f: string) => readFileSync(fileURLToPath(new URL(`../../../lhc-cafe/src/${f}`, import.meta.url)), "utf8");

describe("the Pay dialog never reads the order it has just cleared", () => {
  it("orders.tsx reads paymentModalOrder only with ?. inside the dialog (no paymentModalOrder!.)", () => {
    const src = web("pages/orders.tsx");
    const open = src.indexOf("<Dialog open={!!paymentModalOrder}"), close = src.indexOf("</Dialog>", open);
    expect(open).toBeGreaterThan(0);
    const dialog = src.slice(open, close);
    expect(dialog.match(/paymentModalOrder!\./g) ?? []).toEqual([]);
    expect(dialog).toContain("(paymentModalOrder?.items ?? []).map");
  });
});

describe("a page that fails shows the right message", () => {
  let m: any;
  beforeAll(async () => { m = await import(/* @vite-ignore */ WEB_FAIL); });

  it("a page whose code could not be downloaded keeps the internet-connection text", () => {
    const t = m.pageFailText(new m.PageCodeLoadError(new TypeError("Failed to fetch dynamically imported module")));
    expect(t.title).toBe("This page could not be loaded.");
    expect(t.hint).toMatch(/internet connection/);
  });

  it("a fault while the page draws (this bug) never blames the connection", () => {
    for (const e of [new TypeError("Cannot read properties of null (reading 'items')"), "a string", null]) {
      const t = m.pageFailText(e);
      expect(t.title).toBe("Something went wrong on this page.");
      expect(`${t.title} ${t.hint}`).not.toMatch(/internet|connection|could not be loaded/i);
      expect(t.hint).toMatch(/Reload the page/);
    }
  });

  it("lazyPage marks a failed download as PageCodeLoadError, and the box takes its text from pageFailText", () => {
    const src = web("lib/lazyPage.tsx");
    expect(src).toContain("throw new PageCodeLoadError(e)");
    expect(src).toContain("pageFailText(this.state.error)");
    expect(src).not.toContain("Check the internet connection"); // the text lives in pageFail.ts only
  });
});

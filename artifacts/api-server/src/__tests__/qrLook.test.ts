// The QR page's new look (owner, 2026-12-13) is the default since the same day: ?ui=old shows the old look for that tab
// (remembered), and one constant (QR_NEW_LOOK_OFF) forces the old look for everyone. The page decides once, from that switch only.
import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const WEB = "../../../lhc-cafe/src/";
let qrLook: (search: string, remembered: string | null, opts?: { def: boolean; off: boolean }) => { useNew: boolean; remember: string | null };
let consts: { QR_NEW_LOOK_DEFAULT: boolean; QR_NEW_LOOK_OFF: boolean };
beforeAll(async () => { const m = await import(/* @vite-ignore */ `${WEB}lib/qrLook`); qrLook = m.qrLook; consts = m; });

describe("the new look's switch", () => {
  it("as shipped: the new look by default, the kill switch off", () => {
    expect([consts.QR_NEW_LOOK_DEFAULT, consts.QR_NEW_LOOK_OFF]).toEqual([true, false]);
  });
  it("the new look by default; ?ui=old gives the old look for the tab (remembered); ?ui=new goes back", () => {
    for (const s of ["", "?", "?ui=", "?ui=OLD", "?ui=modern", "?table=5"]) expect([s, qrLook(s, null).useNew]).toEqual([s, true]);
    expect(qrLook("?ui=old", null)).toEqual({ useNew: false, remember: "old" });
    expect(qrLook("?table=5&ui=old", null).useNew).toBe(false);
    expect(qrLook("", "old")).toEqual({ useNew: false, remember: "old" }); // the same tab after ?ui=old
    expect(qrLook("?ui=new", "old")).toEqual({ useNew: true, remember: "new" });
    expect(qrLook("", "something-else").useNew).toBe(true);
  });
  it("QR_NEW_LOOK_OFF forces the old look for everyone, whatever the address or the tab remembered", () => {
    for (const [s, m] of [["", null], ["?ui=new", null], ["", "new"], ["?ui=new", "new"]] as const) expect(qrLook(s, m, { def: true, off: true })).toEqual({ useNew: false, remember: null });
    // and with the default off again, only ?ui=new turns it on (the rule before 2026-12-13)
    expect(qrLook("", null, { def: false, off: false }).useNew).toBe(false);
    expect(qrLook("?ui=new", null, { def: false, off: false }).useNew).toBe(true);
  });
  it("the page reads the look only from the switch, once, and shows the old page otherwise", () => {
    const src = readFileSync(fileURLToPath(new URL(`${WEB}pages/public-order.tsx`, import.meta.url)), "utf8");
    expect(src.match(/readQrLook/g)?.length).toBe(2); // the import and the one useState
    expect(src).toContain("const [newLook] = useState(readQrLook);");
    expect(src.match(/<NewQrPage /g)?.length).toBe(1);
    expect(src).toContain("if (newLook) return <NewQrPage ");
  });
});

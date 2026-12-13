// The QR page's new look (owner, 2026-12-13) is behind a safe switch: only ?ui=new turns it on (remembered for that tab),
// the old look is the default, and one constant switches it off for everyone. The page decides once, from that switch only.
import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const WEB = "../../../lhc-cafe/src/";
let qrLook: (search: string, remembered: string | null, opts?: { def: boolean; off: boolean }) => { useNew: boolean; remember: string | null };
let consts: { QR_NEW_LOOK_DEFAULT: boolean; QR_NEW_LOOK_OFF: boolean };
beforeAll(async () => { const m = await import(/* @vite-ignore */ `${WEB}lib/qrLook`); qrLook = m.qrLook; consts = m; });

describe("the new look's switch", () => {
  it("as shipped: the old look by default, the kill switch off", () => {
    expect([consts.QR_NEW_LOOK_DEFAULT, consts.QR_NEW_LOOK_OFF]).toEqual([false, false]);
  });
  it("?ui=new is the only way in; it is remembered for the tab; ?ui=old leaves it", () => {
    for (const s of ["", "?", "?ui=", "?ui=NEW", "?ui=modern", "?ui=1", "?new=1", "?table=5", "?uix=new"]) expect([s, qrLook(s, null).useNew]).toEqual([s, false]);
    expect(qrLook("?ui=new", null)).toEqual({ useNew: true, remember: "new" });
    expect(qrLook("?table=5&ui=new", null).useNew).toBe(true);
    expect(qrLook("", "new")).toEqual({ useNew: true, remember: "new" }); // the same tab after ?ui=new
    expect(qrLook("?ui=old", "new")).toEqual({ useNew: false, remember: "old" });
    expect(qrLook("", "something-else").useNew).toBe(false); // only "new" written by ?ui=new counts
  });
  it("the two constants: the new look as the default, and the switch back that beats everything", () => {
    expect(qrLook("", null, { def: true, off: false }).useNew).toBe(true);
    expect(qrLook("?ui=old", null, { def: true, off: false }).useNew).toBe(false);
    for (const [s, m] of [["?ui=new", null], ["", "new"], ["", null]] as const) expect(qrLook(s, m, { def: true, off: true }).useNew).toBe(false);
  });
  it("the page reads the look only from the switch, once, and shows the old page otherwise", () => {
    const src = readFileSync(fileURLToPath(new URL(`${WEB}pages/public-order.tsx`, import.meta.url)), "utf8");
    expect(src.match(/readQrLook/g)?.length).toBe(2); // the import and the one useState
    expect(src).toContain("const [newLook] = useState(readQrLook);");
    expect(src.match(/<NewQrPage /g)?.length).toBe(1);
    expect(src).toContain("if (newLook) return <NewQrPage ");
  });
});

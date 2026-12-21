// The Hotel page's sections and tabs (owner, 2026-12-13) per role, from the default access grid (lib/access.ts): a role sees
// only what its areas allow, exactly as the old flat tabs did; old links land on the merged tab and view.
import { describe, it, expect, beforeAll } from "vitest";
import { AREA, defaultOf, roleActs } from "../lib/access";

// the web app's file, loaded by path (it is outside this package's TypeScript project)
const NAV = "../../../lhc-cafe/src/lib/hotelNav";
let hotelNav: (role: string, can: (a: string, l?: string) => boolean) => { sections: { label: string; tabs: string[] }[]; tabs: string[]; views: Record<string, string[] | undefined> };
let resolveTab: (t: string | null, v: string | null, mem: any, nav: any) => { tab: string; view: string | null };
beforeAll(async () => { ({ hotelNav, resolveTab } = await import(/* @vite-ignore */ NAV)); });

const canOf = (role: string) => (area: string, level = "view") => {
  if (role === "admin") return true;
  const a = AREA.get(area);
  if (!a) throw new Error(`unknown area ${area}`);
  // a page action (Build 15: Housekeeping "Start, finish and mark rooms ready") is held by default by its listed roles
  return level === "view" || level === "edit" ? defaultOf(role, a)[level] : defaultOf(role, a).view && roleActs(role, a).includes(level);
};
const show = (role: string) => hotelNav(role, canOf(role)).sections.map(s => `${s.label}: ${s.tabs.join(", ")}`);

describe("sections and tabs per role (the default grid)", () => {
  it("the admin sees all four sections and every tab", () => {
    expect(show("admin")).toEqual(["Front desk: today, rooms, bookings, housekeeping, guests", "Money: desk, receivables, commissions", "Books: accounts, registers", "Setup: settings, fx"]);
  });
  it("reception, the supervisor and the accountant see what their areas allow; housekeeping only its tab; staff the rooms area only", () => {
    const old = (role: string) => { // the flat tab list before 2026-12-13 (pages/hotel.tsx), mapped onto the new tabs
      const can = canOf(role), hk = ["admin", "supervisor", "reception", "housekeeping"].includes(role);
      if (role === "housekeeping") return ["housekeeping"];
      const t = [...(can("hotel_desk") ? ["today"] : []), ...(can("hotel_rooms") ? ["rooms"] : []), ...(can("hotel_desk") ? ["bookings"] : []), ...(hk && can("housekeeping") ? ["housekeeping"] : []),
        ...(can("hotel_rooms") || can("hotel_desk") ? ["guests"] : []), ...(can("hotel_money") ? ["desk"] : []), ...(can("hotel_platform") ? ["receivables", "commissions"] : []),
        ...(can("hotel_books") ? ["accounts"] : []), ...(can("sulimha_registers") ? ["registers"] : []), ...(can("hotel_setup", "edit") ? ["settings"] : []), ...(can("usd_rate") ? ["fx"] : [])];
      return t;
    };
    for (const role of ["reception", "supervisor", "accountant", "housekeeping", "staff", "head_chef", "head_barista"]) expect([role, hotelNav(role, canOf(role)).tabs]).toEqual([role, old(role)]);
    expect(show("housekeeping")).toEqual(["Front desk: housekeeping"]);
    expect(hotelNav("staff", canOf("staff")).tabs).toEqual(["rooms", "guests"]); // the rooms area, as before (Rooms, History)
    expect(hotelNav("staff", canOf("staff")).views.guests).toEqual(["past"]);
    expect(hotelNav("reception", canOf("reception")).sections[0].label).toBe("Front desk");
  });
  it("a Guests view follows its own area: Past stays needs the rooms area, In house and All guests the desk", () => {
    const only = (areas: string[]) => (a: string) => areas.includes(a);
    expect(hotelNav("supervisor", only(["hotel_rooms"])).views.guests).toEqual(["past"]);
    expect(hotelNav("supervisor", only(["hotel_desk"])).views.guests).toEqual(["inhouse", "all"]);
  });
});

describe("addresses: old links and the remembered tab", () => {
  const at = (tab: string | null, view: string | null = null, mem: any = null) => { const r = resolveTab(tab, view, mem, hotelNav("admin", canOf("admin"))); return [r.tab, r.view]; };
  it("old tab names land on the merged tab and view", () => {
    expect(at("calendar")).toEqual(["bookings", "calendar"]);
    expect(at("reservations")).toEqual(["bookings", "list"]);
    expect(at("history")).toEqual(["guests", "past"]);
    expect(at("guests")).toEqual(["guests", "all"]); // the old guest list
    expect(at("guests", "inhouse")).toEqual(["guests", "inhouse"]);
    expect(at("desk")).toEqual(["desk", null]);
  });
  it("no tab: the remembered one; an unknown or forbidden tab: the role's first", () => {
    expect(at(null, null, { tab: "bookings", view: "list" })).toEqual(["bookings", "list"]);
    expect(at(null)).toEqual(["today", null]);
    expect(at("nonsense")).toEqual(["today", null]);
    const rec = hotelNav("reception", canOf("reception"));
    expect(resolveTab("accounts", null, null, rec).tab).toBe(rec.tabs[0]);
  });
});

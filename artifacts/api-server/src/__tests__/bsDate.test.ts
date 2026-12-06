// The shared BS helper (lib/bsCore.ts, used by the API and the web app). Anchors checked by the owner against Hamro Patro
// (2026-12-06), plus the first days of Baisakh and Shrawan 2083. A moment is converted through its Nepal day (UTC+5:45).
import { describe, it, expect } from "vitest";
import { createRequire } from "node:module";
import { BS_MONTHS, makeBs, nepalDayOf, nepalWall, addDaysTo, dayCount } from "../lib/bsCore";
import { bsLabel, adOfBs, bsYearMonthOf, bsMonthRange } from "../lib/fiscal";

const lib = createRequire(import.meta.url)("nepali-date-converter");
const bs = makeBs(lib.default ?? lib);

const ANCHORS: [string, string][] = [
  ["2026-04-14", "1 Baisakh 2083"],
  ["2026-07-17", "1 Shrawan 2083"],
  ["2026-11-17", "1 Mangsir 2083"],
  ["2026-11-20", "4 Mangsir 2083"],
  ["2026-12-05", "19 Mangsir 2083"],
  ["2026-12-06", "20 Mangsir 2083"],
  ["2026-12-16", "1 Poush 2083"],
];

describe("BS dates (shared helper)", () => {
  it("one spelling of the months, Ashadh", () => {
    expect(BS_MONTHS).toHaveLength(12);
    expect(BS_MONTHS[2]).toBe("Ashadh");
  });
  it.each(ANCHORS)("%s is %s, both ways, in the shared helper and in the API's fiscal.ts", (ad, label) => {
    expect(bs.label(ad)).toBe(label);
    expect(bsLabel(ad)).toBe(label);
    const [d, month, y] = label.split(" ");
    const m = BS_MONTHS.indexOf(month as any) + 1;
    expect(bs.adOf(Number(y), m, Number(d))).toBe(ad);
    expect(adOfBs(Number(y), m, Number(d))).toBe(ad);
    expect(bsYearMonthOf(ad)).toEqual({ year: Number(y), month: m });
  });
  it("Mangsir 2083 runs 17 Nov to 15 Dec 2026; Poush starts 16 Dec", () => {
    expect(bsMonthRange(2083, 8)).toEqual({ fromDay: "2026-11-17", toDay: "2026-12-15", label: "Mangsir 2083" });
    expect(bsMonthRange(2083, 3).label).toBe("Ashadh 2083");
  });
});

describe("a moment becomes its Nepal day before conversion (UTC+5:45)", () => {
  it("11:50 pm and 12:10 am Nepal time", () => {
    // 2026-12-15 23:50 Nepal = 18:05 UTC: still 29 Mangsir (Mangsir 2083 has 29 days)
    expect(nepalDayOf("2026-12-15T18:05:00.000Z")).toBe("2026-12-15");
    expect(bs.label("2026-12-15T18:05:00.000Z")).toBe("29 Mangsir 2083");
    // 2026-12-16 00:10 Nepal = 2026-12-15 18:25 UTC: already 1 Poush (a UTC slice would say 15 Dec)
    expect(nepalDayOf("2026-12-15T18:25:00.000Z")).toBe("2026-12-16");
    expect(bs.label("2026-12-15T18:25:00.000Z")).toBe("1 Poush 2083");
    expect(bs.label(new Date("2026-12-15T18:25:00.000Z"))).toBe("1 Poush 2083");
  });
  it("a plain day stays that day (never read as UTC midnight)", () => {
    expect(nepalDayOf("2026-12-16")).toBe("2026-12-16");
    expect(nepalWall("2026-12-16").getDate()).toBe(16);
  });
  it("nepalWall shows Nepal wall time in the local fields", () => {
    const w = nepalWall("2026-12-15T18:25:00.000Z");
    expect([w.getFullYear(), w.getMonth() + 1, w.getDate(), w.getHours(), w.getMinutes()]).toEqual([2026, 12, 16, 0, 10]);
  });
  it("addDaysTo crosses months", () => {
    expect(addDaysTo("2026-11-30", 1)).toBe("2026-12-01");
    expect(addDaysTo("2026-12-01", -1)).toBe("2026-11-30");
  });
});

describe("day counts read as English", () => {
  it("1 day, not 1 days", () => {
    expect(dayCount(1)).toBe("1 day");
    expect(dayCount(0)).toBe("0 days");
    expect(dayCount(2)).toBe("2 days");
    expect(dayCount("15")).toBe("15 days");
    expect(dayCount(-1)).toBe("-1 day");
    expect(dayCount(null)).toBe("0 days");
  });
});

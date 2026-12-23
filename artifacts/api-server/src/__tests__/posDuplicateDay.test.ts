// fix-small-items (owner, 2026-12-24): the till's "Possible duplicate" check counts an earlier KOT only when it was sent
// in the last 10 minutes on the same Nepal business day (UTC+5:45), never across Nepal midnight.
import { describe, it, expect, vi } from "vitest";
vi.mock("@workspace/db", async (importOriginal) => ({ ...(await importOriginal<any>()), db: {} })); // pure: no database used
import { recentSameDay } from "../lib/orderLogFlags";

const np = (day: string, hm: string) => Date.parse(`${day}T${hm}:00+05:45`); // a Nepal wall-clock time

describe("recentSameDay (the POS duplicate check)", () => {
  it("11:58 pm and 12:05 am the next Nepal day: 7 minutes apart, but not a duplicate", () => {
    expect(recentSameDay(np("2026-12-23", "23:58"), np("2026-12-24", "00:05"))).toBe(false);
  });
  it("11:50 pm and 11:58 pm the same Nepal day: a duplicate", () => {
    expect(recentSameDay(np("2026-12-23", "23:50"), np("2026-12-23", "23:58"))).toBe(true);
  });
  it("UTC midnight is not the business day's edge: 5:40 am and 5:50 am Nepal time (23:55 and 00:05 UTC) is one Nepal day", () => {
    expect(recentSameDay(np("2026-12-24", "05:40"), np("2026-12-24", "05:50"))).toBe(true);
  });
  it("the 10-minute window stays: 10 minutes is in, 11 is out", () => {
    expect(recentSameDay(np("2026-12-24", "12:00"), np("2026-12-24", "12:10"))).toBe(true);
    expect(recentSameDay(np("2026-12-24", "12:00"), np("2026-12-24", "12:11"))).toBe(false);
  });
});

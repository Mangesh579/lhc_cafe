// BS dates and Nepal days for the web app: the same helper as the API (artifacts/api-server/src/lib/bsCore.ts), so both
// show the same day and the same month names. A moment is turned into its Nepal day (UTC+5:45) before BS conversion,
// whatever time zone the device is set to.
import NepaliDate from "nepali-date-converter";
import { BS_MONTHS, makeBs, nepalDayOf, nepalWall, addDaysTo, dayCount } from "../../../api-server/src/lib/bsCore";

const bs = makeBs(NepaliDate as any);
export { BS_MONTHS, nepalWall, dayCount };

// Today's Nepal day, YYYY-MM-DD
export const nepalToday = (): string => nepalDayOf();
// The Nepal day of a moment (a server timestamp); a YYYY-MM-DD day is returned as it is
export const nepalDay = (at: Date | string | number): string => nepalDayOf(at);
export const addDays = addDaysTo;
// BS parts (month 1 = Baisakh) of a day or a moment
export const bsParts = bs.parts;
// A BS date (month 1 = Baisakh) as its AD day
export const adOfBs = bs.adOf;

// A day or a moment as a BS date ("6 Poush 2083"); "" for nothing, the input itself if it cannot be read
// U9 (QA polish): BS first, then AD in brackets ("6 Poush 2083 (2026-12-21)")
export const bsAd = (day?: string | null): string => (day ? `${bsDay(day)} (${day})` : "");

export function bsDay(day?: string | Date | null): string {
  if (!day) return "";
  try { return bs.label(day instanceof Date ? day : String(day)); } catch { return String(day); }
}

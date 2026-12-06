// The one BS date helper for the API and the web app (owner, 2026-12-06). The web app imports this file too
// (artifacts/lhc-cafe/src/lib/bsDate.ts), so it has no imports: each side passes in nepali-date-converter's class.
// The converter was checked against Hamro Patro and is kept (see __tests__/bsDate.test.ts for the anchors).
//
// Rule: a moment (a timestamp from the server, Date.now()) is first turned into its Nepal day (Asia/Kathmandu, UTC+5:45,
// no daylight saving), and only that YYYY-MM-DD day is converted to BS. Never slice a timestamp as UTC, and never read a
// day through new Date("YYYY-MM-DD") (that is UTC midnight).

export const BS_MONTHS = ["Baisakh", "Jestha", "Ashadh", "Shrawan", "Bhadra", "Ashwin", "Kartik", "Mangsir", "Poush", "Magh", "Falgun", "Chaitra"] as const;
export const NEPAL_OFFSET_MIN = 345;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

// The Nepal day (YYYY-MM-DD) of a moment; a plain day string is already a day and is returned as it is. Default: now.
export function nepalDayOf(at: Date | string | number = Date.now()): string {
  if (typeof at === "string" && DAY_RE.test(at)) return at;
  const ms = at instanceof Date ? at.getTime() : new Date(at).getTime();
  return new Date(ms + NEPAL_OFFSET_MIN * 60000).toISOString().slice(0, 10);
}

// A Date whose local fields (getDate, getHours, date-fns format) show Nepal wall time, whatever the device's time zone.
// For display only: never compare or store it. A plain day string is read as that day (noon, so no edge).
export function nepalWall(at: Date | string | number = Date.now()): Date {
  if (typeof at === "string" && DAY_RE.test(at)) { const [y, m, d] = at.split("-").map(Number); return new Date(y, m - 1, d, 12, 0, 0); }
  const ms = at instanceof Date ? at.getTime() : new Date(at).getTime();
  const w = new Date(ms + NEPAL_OFFSET_MIN * 60000); // its UTC fields are Nepal wall time
  return new Date(w.getUTCFullYear(), w.getUTCMonth(), w.getUTCDate(), w.getUTCHours(), w.getUTCMinutes(), w.getUTCSeconds(), w.getUTCMilliseconds());
}

export function addDaysTo(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

type NepaliDateClass = new (...args: any[]) => { getYear(): number; getMonth(): number; getDate(): number; toJsDate(): Date };

export function makeBs(ND: NepaliDateClass) {
  // BS parts of a Nepal day (or of a moment, via its Nepal day). month: 1 = Baisakh
  const parts = (at: Date | string | number) => {
    const [y, m, d] = nepalDayOf(at).split("-").map(Number);
    const bs = new ND(new Date(y, m - 1, d, 12, 0, 0)); // local noon of that calendar day: the same day in any time zone
    return { year: bs.getYear(), month: bs.getMonth() + 1, date: bs.getDate() };
  };
  // "20 Mangsir 2083"
  const label = (at: Date | string | number) => { const p = parts(at); return `${p.date} ${BS_MONTHS[p.month - 1]} ${p.year}`; };
  // A BS date (month 1 = Baisakh) as its AD day, YYYY-MM-DD
  const adOf = (year: number, month: number, date: number) => {
    const j = new ND(year, month - 1, date).toJsDate();
    return `${j.getFullYear()}-${String(j.getMonth() + 1).padStart(2, "0")}-${String(j.getDate()).padStart(2, "0")}`;
  };
  const monthLabel = (year: number, month: number) => `${BS_MONTHS[month - 1]} ${year}`;
  return { parts, label, adOf, monthLabel };
}

// A day count for display: "1 day", "2 days" (also "-1 day")
export const dayCount = (n: number | string | null | undefined): string => { const v = Number(n ?? 0); return `${v} day${Math.abs(v) === 1 ? "" : "s"}`; };

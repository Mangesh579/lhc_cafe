// A YYYY-MM-DD day as a BS date ("6 Poush 2083"), for lists people read in BS (usability 2026-11-30)
import NepaliDate from "nepali-date-converter";

const MONTHS = ["Baisakh", "Jestha", "Ashadh", "Shrawan", "Bhadra", "Ashwin", "Kartik", "Mangsir", "Poush", "Magh", "Falgun", "Chaitra"];

export function bsDay(day?: string | null): string {
  if (!day) return "";
  const [y, m, d] = String(day).slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return String(day);
  try {
    const nd = new NepaliDate(new Date(y, m - 1, d)); // a local date: the day itself, whatever the time zone
    return `${nd.getDate()} ${MONTHS[nd.getMonth()]} ${nd.getYear()}`;
  } catch { return String(day); }
}

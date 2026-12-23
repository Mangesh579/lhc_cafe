// Order log (owner, 2026-12-13): which rows may be duplicates of each other, and which days are closed to "Cancel bill".
import { db, postingDaysTable, periodClosesTable } from "@workspace/db";
import { and, eq, inArray } from "drizzle-orm";
import { nepalDay } from "./ledgerData";
import { ledgerSettings } from "./ledger";

type O = { id: number; tableId: number | null; tableIsRoom?: boolean | null; loyaltyCustomerId: number | null; orderStatus: string; createdAt: Date | string; items: { menuItemId: number; quantity: number }[] };
const sig = (items: O["items"]) => { const m = new Map<number, number>(); for (const i of items) m.set(i.menuItemId, (m.get(i.menuItemId) ?? 0) + i.quantity); return [...m].sort((a, b) => a[0] - b[0]).join(";"); };

// Another order the same Nepal day, on the same table (a café table, not a room) or for the same customer when neither has a
// table, with identical items (summed per item), placed within 10 minutes; each row points at its nearest twin. Cancelled
// orders are left out. Grouped first, so a long history stays linear (the Order log can load months). Pure.
export function possibleDuplicates(orders: O[]): Map<number, number> {
  const groups = new Map<string, { id: number; at: number }[]>();
  for (const o of orders) {
    if (o.orderStatus === "cancelled" || !o.items?.length) continue;
    const who = o.tableId ? (o.tableIsRoom ? null : `t${o.tableId}`) : o.loyaltyCustomerId ? `c${o.loyaltyCustomerId}` : null;
    if (!who) continue;
    const at = new Date(o.createdAt).getTime(), k = `${who}|${nepalDay(new Date(o.createdAt))}|${sig(o.items)}`;
    const g = groups.get(k); if (g) g.push({ id: o.id, at }); else groups.set(k, [{ id: o.id, at }]);
  }
  const out = new Map<number, number>();
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    g.sort((a, b) => a.at - b.at);
    g.forEach((o, i) => {
      const prev = g[i - 1], next = g[i + 1];
      const best = [prev, next].filter(x => x && Math.abs(x.at - o.at) <= 10 * 60_000).sort((a, b) => Math.abs(a.at - o.at) - Math.abs(b.at - o.at))[0];
      if (best) out.set(o.id, best.id);
    });
  }
  return out;
}

// The till's "Possible duplicate" check (owner, 2026-12-10; same Nepal day, owner 2026-12-24, fix-small-items): an earlier
// KOT counts when it was sent within the last 10 minutes AND on the same Nepal business day, so a KOT at 11:58 pm is not
// matched at 12:05 am the next day. Pure.
export const DUPLICATE_WINDOW_MS = 10 * 60_000;
export function recentSameDay(atMs: number, nowMs: number): boolean {
  return atMs <= nowMs && nowMs - atMs <= DUPLICATE_WINDOW_MS && nepalDay(new Date(atMs)) === nepalDay(new Date(nowMs));
}

// The days (of those given) on which the Order log offers no "Cancel bill": posted to LHC's books, in a closed month, or
// before a confirmed ledger start. Three queries whatever the number of days.
export async function closedDays(days: string[]): Promise<Set<string>> {
  const uniq = [...new Set(days)];
  if (!uniq.length) return new Set();
  const s: any = await ledgerSettings(db);
  const posted = new Set((await db.select({ day: postingDaysTable.day }).from(postingDaysTable).where(and(eq(postingDaysTable.book, "lhc"), inArray(postingDaysTable.day, uniq)))).map((r: any) => String(r.day).slice(0, 10)));
  const closes = await db.select({ from: periodClosesTable.fromDay, to: periodClosesTable.toDay }).from(periodClosesTable).where(and(eq(periodClosesTable.book, "lhc"), eq(periodClosesTable.status, "closed")));
  return new Set(uniq.filter(d => posted.has(d) || closes.some((c: any) => String(c.from) <= d && d <= String(c.to)) || (s.openingStatus === "confirmed" && d < s.startDate)));
}

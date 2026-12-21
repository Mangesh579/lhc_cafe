// Build 13 A1 (owner's brief 2026-12-21): the stock count cycle on the Counts tab. Before Build 13 there was no cycle in the
// app: every ingredient could be counted any time, and only the "Weekly" tick made one due again after 7 days.
// Now, per department (stock_count_settings, migration 064): everything is counted every cycle_days (default 15), and a
// counted item is offered again only gap_days after its last count (default 12; the owner: "count again only after 12
// days"). So an item counted on day 0 is "Done" until day 12, "To count" from day 12, and "Overdue" after day 15. The gap
// can never be longer than the cycle. A rejected count does not count; a count waiting for the admin does (it was counted).
// Nothing here changes how a count is posted, approved or valued; it only says what is shown and when an item is offered.
import { addDaysTo, daysBetween } from "./receivableRules";

export type CycleSettings = { cycleDays: number; gapDays: number };
export const CYCLE_DEFAULT: CycleSettings = { cycleDays: 15, gapDays: 12 };
export const OTHER = "Other";
export type CycleItem = { id: number; name: string; unit: string; department: string; category: string | null };
export type CycleCount = { id: number; inventoryItemId: number; counted: number; countedBy: string; countedAt: Date; status: string; day: string };
export type CycleState = "never" | "overdue" | "due" | "done";
export type CycleRow = CycleItem & { category: string; state: CycleState; last: Omit<CycleCount, "inventoryItemId"> | null; nextFrom: string | null; dueBy: string | null; overdueDays: number };

// "kitchen" is the kitchen; every other department value is drinks (as everywhere in stock)
export const deptKey = (d: string) => (d === "kitchen" ? "kitchen" : "drink");

export function validCycle(cycleDays: unknown, gapDays: unknown): CycleSettings | { error: string } {
  const c = Number(cycleDays), g = Number(gapDays);
  if (!Number.isInteger(c) || c < 1 || c > 90) return { error: "The count cycle is a whole number of days from 1 to 90." };
  if (!Number.isInteger(g) || g < 1 || g > 90) return { error: "The gap before counting again is a whole number of days from 1 to 90." };
  if (g > c) return { error: `The gap (${g} days) cannot be longer than the cycle (${c} days): an item would be overdue before it may be counted again.` };
  return { cycleDays: c, gapDays: g };
}

// counts: newest first
export function cycleRows(items: CycleItem[], counts: CycleCount[], settings: Record<string, CycleSettings>, today: string): CycleRow[] {
  const last = new Map<number, CycleCount>();
  for (const c of counts) if (c.status !== "rejected" && !last.has(c.inventoryItemId)) last.set(c.inventoryItemId, c);
  const order: Record<CycleState, number> = { never: 0, overdue: 1, due: 2, done: 3 };
  return items.map(it => {
    const s = settings[deptKey(it.department)] ?? CYCLE_DEFAULT, l = last.get(it.id);
    const category = (it.category ?? "").trim() || OTHER;
    if (!l) return { ...it, category, state: "never" as const, last: null, nextFrom: null, dueBy: null, overdueDays: 0 };
    const nextFrom = addDaysTo(l.day, s.gapDays), dueBy = addDaysTo(l.day, s.cycleDays);
    const overdueDays = today > dueBy ? daysBetween(dueBy, today) : 0;
    const state: CycleState = today < nextFrom ? "done" : overdueDays > 0 ? "overdue" : "due";
    const { inventoryItemId: _i, ...shown } = l;
    return { ...it, category, state, last: shown, nextFrom, dueBy, overdueDays };
  }).sort((a, b) => order[a.state] - order[b.state] || b.overdueDays - a.overdueDays || a.name.localeCompare(b.name));
}

// "Counted 23 of 140 · 117 to go", and the same per category (categories by name, "Other" last)
export function progressOf(rows: CycleRow[]) {
  const cats = new Map<string, { category: string; total: number; done: number }>();
  for (const r of rows) {
    const c = cats.get(r.category) ?? { category: r.category, total: 0, done: 0 };
    c.total++; if (r.state === "done") c.done++;
    cats.set(r.category, c);
  }
  const done = rows.filter(r => r.state === "done").length;
  return { total: rows.length, done, toGo: rows.length - done,
    categories: [...cats.values()].sort((a, b) => Number(a.category === OTHER) - Number(b.category === OTHER) || a.category.localeCompare(b.category)) };
}

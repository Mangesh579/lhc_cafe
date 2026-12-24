// Inventory (migration 042; owner's approval, 2026-12-04): the Stock Log by Nepal day with opening and closing, the chain
// check, the per-ingredient summary, and the stock-count rules.
// Opening and closing are read from the Stock Log's stock_before and stock_after: the opening of a range is the stock_before of
// its first movement; with no movement in the range, the last closing before it carries forward; with no movement ever, the
// ingredient's current stock. A "chain break" is a row whose stock_before is not the previous row's stock_after (or whose
// stock_after is not stock_before + change). The summary's "unexplained" is closing − (opening + the movements); it is 0
// wherever the chain is intact.
import { inventoryItemsTable, inventoryLogsTable, stockCountsTable, MOVEMENT_TYPES, type MovementType } from "@workspace/db";
import { and, asc, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { inScope, type Dept } from "./access";
import { ingredientCosts } from "./ingredientUsage";

export const EPS = 0.0005;
const num = (v: unknown) => (v == null ? 0 : Number(v));
const r4 = (n: number) => Math.round(n * 10000) / 10000;
export const nepalDayOf = sql<string>`to_char((${inventoryLogsTable.createdAt} AT TIME ZONE 'Asia/Kathmandu'), 'YYYY-MM-DD')`;
export const TYPE_LABEL: Record<MovementType, string> = {
  opening: "Opening", sale: "Sale", recipe_component: "Recipe component", sale_reversal: "Sale reversed", purchase: "Purchase", purchase_return: "Purchase return",
  waste: "Waste", adjustment: "Adjustment", count: "Count", other: "Other",
};

// ── tolerance and the count guard ──
// The default tolerance by unit (owner, 2026-12-06): 15 for grams and ml, 0.015 for kilograms and litres (the same 15 g or ml),
// 0 for pieces and everything else
export const defaultTolerance = (unit: string) => {
  const u = unit.trim().toLowerCase().replace(/\.$/, "");
  if (/^(g|gm|gms|gr|gram|grams|ml|millilitre|milliliter|millilitres|milliliters)$/.test(u)) return 15;
  if (/^(kg|kgs|kilo|kilos|kilogram|kilograms|l|lt|ltr|ltrs|litre|liter|litres|liters)$/.test(u)) return 0.015;
  return 0;
};
export const toleranceOf = (item: { unit: string; countTolerance?: unknown }) => (item.countTolerance == null || item.countTolerance === "" ? defaultTolerance(item.unit) : num(item.countTolerance));
export const GUARD_SHARE = 0.5, GUARD_VALUE = 5000;
// A typing-error guard (owner, 2026-12-04): a difference over 50% of the system amount, or worth over Rs 5,000, waits for the admin
export function holdReason(system: number, diff: number, value: number | null): string | null {
  const reasons: string[] = [];
  if (Math.abs(diff) > EPS && (system <= EPS ? true : Math.abs(diff) > GUARD_SHARE * Math.abs(system))) reasons.push(system <= EPS ? "the system shows none" : `the difference is more than 50% of the system amount`);
  if (value != null && value > GUARD_VALUE) reasons.push(`the difference is worth more than Rs ${GUARD_VALUE.toLocaleString("en-IN")}`);
  return reasons.length ? reasons.join(" and ") : null;
}

// ── the Stock Log for a range ──
export type LogFilter = { itemId?: number; from: string; to: string; department?: string; category?: string; types?: string[]; user?: string; orderId?: number; manualOnly?: boolean; outsideOnly?: boolean; menuItemId?: number };

// Every log row of the ingredients concerned, in write order (id), with its Nepal day
async function chainRows(ex: any, itemIds: number[] | null, upTo: string) {
  const conds: any[] = [sql`${nepalDayOf} <= ${upTo}`];
  if (itemIds) conds.push(inArray(inventoryLogsTable.inventoryItemId, itemIds.length ? itemIds : [-1]));
  return ex.select({ id: inventoryLogsTable.id, itemId: inventoryLogsTable.inventoryItemId, change: inventoryLogsTable.changeAmount, before: inventoryLogsTable.stockBefore, after: inventoryLogsTable.stockAfter,
    type: inventoryLogsTable.movementType, day: nepalDayOf }).from(inventoryLogsTable).where(and(...conds)).orderBy(asc(inventoryLogsTable.inventoryItemId), asc(inventoryLogsTable.id));
}
// The ids of rows that break the chain (per ingredient, in write order)
export function chainBreaks(rows: { id: number; itemId: number; change: unknown; before: unknown; after: unknown }[]) {
  const broken = new Map<number, string>();
  let prev: any = null;
  for (const r of rows) {
    if (Math.abs(num(r.after) - (num(r.before) + num(r.change))) > EPS) broken.set(r.id, `stock after ${num(r.after)} is not stock before ${num(r.before)} ${num(r.change) < 0 ? "−" : "+"} ${Math.abs(num(r.change))}`);
    if (prev && prev.itemId === r.itemId && Math.abs(num(prev.after) - num(r.before)) > EPS) broken.set(r.id, `${broken.has(r.id) ? broken.get(r.id) + "; " : ""}stock before ${num(r.before)} is not the previous row's stock after ${num(prev.after)} (row ${prev.id})`);
    prev = r;
  }
  return broken;
}

// Per ingredient: opening, the movements by type, closing, computed and unexplained, chain breaks (rows in the range)
export async function summary(ex: any, f: { from: string; to: string; department?: string; category?: string; itemId?: number }) {
  const itemConds: any[] = [];
  if (f.itemId) itemConds.push(eq(inventoryItemsTable.id, f.itemId));
  if (f.department) itemConds.push(eq(inventoryItemsTable.department, f.department));
  if (f.category) itemConds.push(eq(inventoryItemsTable.category, f.category));
  const items = await ex.select().from(inventoryItemsTable).where(itemConds.length ? and(...itemConds) : undefined).orderBy(asc(inventoryItemsTable.name));
  const rows = await chainRows(ex, items.map((i: any) => i.id), "9999-12-31"); // the whole chain: rows after the range give an opening too
  const breaks = chainBreaks(rows);
  const byItem = new Map<number, any[]>();
  for (const r of rows) byItem.set(r.itemId, [...(byItem.get(r.itemId) ?? []), r]);
  const costs = await ingredientCosts(ex); // fix-made-cost: a made ingredient's calculated cost
  return items.map((it: any) => {
    const ci = costs.get(it.id);
    const all = byItem.get(it.id) ?? [];
    const before = all.filter(r => r.day < f.from), inRange = all.filter(r => r.day >= f.from && r.day <= f.to), later = all.filter(r => r.day > f.to);
    const carried = before.length ? num(before[before.length - 1].after) : null;
    // the first movement in the range; none: the last closing before carries forward; none before: the first later row's stock
    // before; no movement at all: today's stock
    const opening = inRange.length ? num(inRange[0].before) : carried ?? (later.length ? num(later[0].before) : num(it.currentStock));
    const closing = inRange.length ? num(inRange[inRange.length - 1].after) : opening;
    const by = Object.fromEntries(MOVEMENT_TYPES.map(t => [t, 0])) as Record<MovementType, number>;
    for (const r of inRange) by[(MOVEMENT_TYPES as readonly string[]).includes(r.type) ? r.type as MovementType : "other"] += num(r.change);
    const moved = Object.values(by).reduce((t, v) => t + v, 0);
    const computed = r4(opening + moved);
    const breaksHere = inRange.filter(r => breaks.has(r.id)).map(r => ({ id: r.id, why: breaks.get(r.id) }));
    return {
      inventoryItemId: it.id, name: it.name, unit: it.unit, department: it.department, category: it.category, costPerUnit: ci?.made ? ci.cost : it.costPerUnit == null ? null : num(it.costPerUnit),
      ...(ci?.made ? { costIncomplete: ci.costIncomplete, missingCostPart: ci.missingPart } : {}),
      opening: r4(opening), purchases: r4(by.purchase + by.purchase_return), sales: r4(by.sale + by.recipe_component + by.sale_reversal), waste: r4(by.waste),
      adjustments: r4(by.adjustment + by.count + by.opening), other: r4(by.other), byType: Object.fromEntries(Object.entries(by).map(([k, v]) => [k, r4(v)])),
      closing: r4(closing), computed, unexplained: r4(closing - computed), movements: inRange.length, chainBreaks: breaksHere,
    };
  });
}

// The movements in a range with every filter; with one ingredient, its opening and closing; chain-break flags on each row
export async function stockLog(ex: any, f: LogFilter, opts: { limit?: number } = {}) {
  const conds: any[] = [sql`${nepalDayOf} >= ${f.from}`, sql`${nepalDayOf} <= ${f.to}`];
  if (f.itemId) conds.push(eq(inventoryLogsTable.inventoryItemId, f.itemId));
  if (f.department) conds.push(eq(inventoryItemsTable.department, f.department));
  if (f.category) conds.push(eq(inventoryItemsTable.category, f.category));
  if (f.types?.length) conds.push(inArray(inventoryLogsTable.movementType, f.types));
  if (f.user) conds.push(sql`lower(${inventoryLogsTable.changedBy}) = lower(${f.user})`); // "Rojal" and "rojal" are one person
  if (f.orderId) conds.push(eq(inventoryLogsTable.orderId, f.orderId));
  if (f.manualOnly) conds.push(inArray(inventoryLogsTable.movementType, ["adjustment", "count"]));
  if (f.outsideOnly) conds.push(sql`EXISTS (SELECT 1 FROM stock_counts c WHERE c.id = ${inventoryLogsTable.countId} AND c.outside)`);
  // owner, 2026-12-13: the movements caused by selling one menu item (its sales, sub-recipe components and reversals)
  if (f.menuItemId) conds.push(eq(inventoryLogsTable.menuItemId, f.menuItemId), inArray(inventoryLogsTable.movementType, ["sale", "recipe_component", "sale_reversal"]));
  const rows = await ex.select({ id: inventoryLogsTable.id, inventoryItemId: inventoryLogsTable.inventoryItemId, ingredientName: inventoryItemsTable.name, unit: inventoryItemsTable.unit,
    department: inventoryItemsTable.department, category: inventoryItemsTable.category, changeAmount: inventoryLogsTable.changeAmount, stockBefore: inventoryLogsTable.stockBefore,
    stockAfter: inventoryLogsTable.stockAfter, reason: inventoryLogsTable.reason, movementType: inventoryLogsTable.movementType, orderId: inventoryLogsTable.orderId,
    changedBy: inventoryLogsTable.changedBy, countId: inventoryLogsTable.countId, createdAt: inventoryLogsTable.createdAt, day: nepalDayOf })
    .from(inventoryLogsTable).leftJoin(inventoryItemsTable, eq(inventoryItemsTable.id, inventoryLogsTable.inventoryItemId))
    .where(and(...conds)).orderBy(asc(inventoryLogsTable.id)).limit(Math.min(opts.limit ?? 5000, 20000) + 1);
  // one row past the page tells the screen (and the Excel) that the list is cut, instead of cutting it silently
  const truncated = rows.length > Math.min(opts.limit ?? 5000, 20000);
  if (truncated) rows.pop();
  const ids = [...new Set(rows.map((r: any) => r.inventoryItemId))] as number[];
  const breaks = chainBreaks(ids.length ? await chainRows(ex, ids, "9999-12-31") : []);
  const out = rows.map((r: any) => ({ ...r, changeAmount: num(r.changeAmount), stockBefore: num(r.stockBefore), stockAfter: num(r.stockAfter), typeLabel: TYPE_LABEL[r.movementType as MovementType] ?? r.movementType, chainBreak: breaks.get(r.id) ?? null }));
  const one = f.itemId ? (await summary(ex, { from: f.from, to: f.to, itemId: f.itemId }))[0] ?? null : null;
  // per ingredient over the whole period (not cut by the page): what the item's sales took out and what reversals put back
  const byIngredient = !f.menuItemId ? null : (await ex.select({ inventoryItemId: inventoryLogsTable.inventoryItemId, ingredientName: inventoryItemsTable.name, unit: inventoryItemsTable.unit,
      out: sql<string>`COALESCE(SUM(CASE WHEN ${inventoryLogsTable.changeAmount} < 0 THEN -${inventoryLogsTable.changeAmount} ELSE 0 END), 0)`,
      back: sql<string>`COALESCE(SUM(CASE WHEN ${inventoryLogsTable.changeAmount} > 0 THEN ${inventoryLogsTable.changeAmount} ELSE 0 END), 0)`,
      orders: sql<number>`COUNT(DISTINCT ${inventoryLogsTable.orderId})::int` })
    .from(inventoryLogsTable).leftJoin(inventoryItemsTable, eq(inventoryItemsTable.id, inventoryLogsTable.inventoryItemId))
    .where(and(...conds)).groupBy(inventoryLogsTable.inventoryItemId, inventoryItemsTable.name, inventoryItemsTable.unit).orderBy(asc(inventoryItemsTable.name)))
    .map((r: any) => ({ ...r, out: num(r.out), back: num(r.back), net: num(r.out) - num(r.back) }));
  return { from: f.from, to: f.to, rows: out, item: one, chainBreaks: out.filter((r: any) => r.chainBreak).length, truncated, byIngredient };
}

// ── counts: what the dashboard shows ──
// scope (Build 10): the departments the role sees; null = all
export async function countStatus(ex: any, now = new Date(), scope: Dept[] | null = null) {
  const items = (await ex.select().from(inventoryItemsTable)).filter((i: any) => inScope(scope, i.department));
  const shown = new Set(items.map((i: any) => i.id));
  const counts = (await ex.select().from(stockCountsTable).orderBy(desc(stockCountsTable.countedAt), desc(stockCountsTable.id))).filter((c: any) => !scope || shown.has(c.inventoryItemId));
  const name = new Map(items.map((i: any) => [i.id, i]));
  const view = (c: any) => ({ ...c, name: (name.get(c.inventoryItemId) as any)?.name, unit: (name.get(c.inventoryItemId) as any)?.unit, counted: num(c.counted), systemStock: num(c.systemStock), difference: num(c.difference),
    value: c.value == null ? null : num(c.value), tolerance: num(c.tolerance) });
  const red = counts.filter((c: any) => c.outside && !c.reviewedAt && ["applied", "approved"].includes(c.status)).map(view);
  const pending = counts.filter((c: any) => c.status === "pending").map(view);
  const weekAgo = new Date(now.getTime() - 7 * 86400000);
  const lastCount = new Map<number, Date>();
  for (const c of counts) if (c.status !== "rejected" && !lastCount.has(c.inventoryItemId)) lastCount.set(c.inventoryItemId, new Date(c.countedAt));
  const weeklyDue = items.filter((i: any) => i.countWeekly && !((lastCount.get(i.id) ?? new Date(0)) > weekAgo))
    .map((i: any) => ({ inventoryItemId: i.id, name: i.name, unit: i.unit, department: i.department, lastCounted: lastCount.get(i.id) ?? null })).sort((a: any, b: any) => a.name.localeCompare(b.name));
  // short beyond tolerance in the last three counts running (applied or approved)
  const done = new Map<number, any[]>();
  for (const c of counts) if (["applied", "approved"].includes(c.status)) done.set(c.inventoryItemId, [...(done.get(c.inventoryItemId) ?? []), c]);
  const repeatedShortage = [...done].filter(([, cs]) => cs.length >= 3 && cs.slice(0, 3).every(c => num(c.difference) < -num(c.tolerance) - EPS))
    .map(([id, cs]) => ({ inventoryItemId: id, name: (name.get(id) as any)?.name, unit: (name.get(id) as any)?.unit, last3: cs.slice(0, 3).map(c => num(c.difference)) }));
  return { red, pending, weeklyDue, repeatedShortage };
}

// Rs values only for a role with "See costs" on a stock page (owner, 2026-12-04: the admin and the accountant, the defaults);
// staff see the quantity difference
export function hideValues<T extends Record<string, any>>(x: T, show: boolean): T {
  if (show) return x;
  const { value: _v, unitCost: _u, ...rest } = x as any;
  return rest as T;
}
export { gte, lte };

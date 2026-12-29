import { db, recipesTable, inventoryItemsTable, ingredientComponentsTable } from "@workspace/db";
import { eq } from "drizzle-orm";

export type Leaf = { inventoryItemId: number; quantity: number };

// Breaks an ingredient quantity down into the basic ingredients it is made of.
// ex: db, or the transaction the caller is in (a query on db inside a transaction waits for a second connection)
export async function expandUsage(inventoryItemId: number, quantity: number, trail: number[] = [], ex: any = db): Promise<Leaf[]> {
  if (trail.includes(inventoryItemId) || trail.length > 6) return [{ inventoryItemId, quantity }];
  const components: (typeof ingredientComponentsTable.$inferSelect)[] = await ex.select().from(ingredientComponentsTable).where(eq(ingredientComponentsTable.parentItemId, inventoryItemId));
  if (components.length === 0) return [{ inventoryItemId, quantity }];

  const [parent] = await ex.select().from(inventoryItemsTable).where(eq(inventoryItemsTable.id, inventoryItemId));
  const batchYield = parseFloat(String((parent as any)?.batchYield ?? 1)) || 1;
  const factor = quantity / batchYield;

  const out: Leaf[] = [];
  for (const c of components) {
    out.push(...await expandUsage(c.childItemId, parseFloat(String(c.quantity)) * factor, [...trail, inventoryItemId], ex));
  }
  return out;
}

// A menu item's recipe lines, with composite ingredients replaced by their basic ingredients.
export async function expandRecipeLines(menuItemId: number, ex: any = db) {
  const lines: (typeof recipesTable.$inferSelect)[] = await ex.select().from(recipesTable).where(eq(recipesTable.menuItemId, menuItemId));
  // componentQuantity: the part of quantityRequired that comes through a prepared item (a sauce or syrup made from other
  // ingredients); the Stock Log types that part "recipe_component" (migration 042). The totals are as before.
  const merged = new Map<number, { inventoryItemId: number; quantityRequired: number; wasteQuantity: number; componentQuantity: number }>();
  const add = (id: number, qty: number, waste: number, viaComponent: boolean) => {
    const cur = merged.get(id) ?? { inventoryItemId: id, quantityRequired: 0, wasteQuantity: 0, componentQuantity: 0 };
    cur.quantityRequired += qty;
    cur.wasteQuantity += waste;
    if (viaComponent) cur.componentQuantity += qty;
    merged.set(id, cur);
  };

  for (const line of lines) {
    const qty = parseFloat(String(line.quantityRequired));
    const waste = parseFloat(String((line as any).wasteQuantity ?? 0));
    for (const leaf of await expandUsage(line.inventoryItemId, qty, [], ex)) add(leaf.inventoryItemId, leaf.quantity, 0, leaf.inventoryItemId !== line.inventoryItemId);
    if (waste > 0) for (const leaf of await expandUsage(line.inventoryItemId, waste, [], ex)) add(leaf.inventoryItemId, 0, leaf.quantity, false);
  }
  return Array.from(merged.values());
}

// fix-made-cost (owner, 2026-12-24): a made-in-house ingredient (one with components) has a calculated cost per unit, never a
// typed one: the sum of (part's cost per unit x quantity) / batch yield, through nested made parts, with expandUsage's guards
// (a loop or more than 6 levels counts the item at its own stored cost, as expandUsage counts it as a basic ingredient).
// A part with no cost at any level makes the whole cost null, costIncomplete, with the first such part's name. Computed on
// read; cost_per_unit in the database is never changed. Basic ingredients keep their stored cost (costIncomplete false).
export type CostInfo = { cost: number | null; made: boolean; costIncomplete: boolean; missingPart: string | null };
type CostItem = { id: number; name: string; costPerUnit: unknown; batchYield: unknown };
type CostLink = { parentItemId: number; childItemId: number; quantity: unknown };

export function madeCostOf(id: number, items: Map<number, CostItem>, kids: Map<number, CostLink[]>, trail: number[] = []): { cost: number | null; missing: string | null } {
  const item = items.get(id);
  const stored = () => (item?.costPerUnit == null || item.costPerUnit === "" ? { cost: null, missing: item?.name ?? `ingredient #${id}` } : { cost: parseFloat(String(item.costPerUnit)), missing: null });
  const parts = kids.get(id) ?? [];
  if (trail.includes(id) || trail.length > 6 || parts.length === 0) return stored();
  const batchYield = parseFloat(String(item?.batchYield ?? 1)) || 1;
  let total = 0;
  for (const p of parts) {
    const c = madeCostOf(p.childItemId, items, kids, [...trail, id]);
    if (c.cost == null) return { cost: null, missing: c.missing };
    total += c.cost * parseFloat(String(p.quantity));
  }
  return { cost: total / batchYield, missing: null };
}

// Every ingredient's cost (two queries; ex is db or a transaction)
export async function ingredientCosts(ex: any = db): Promise<Map<number, CostInfo>> {
  const items: CostItem[] = await ex.select({ id: inventoryItemsTable.id, name: inventoryItemsTable.name, costPerUnit: inventoryItemsTable.costPerUnit, batchYield: inventoryItemsTable.batchYield }).from(inventoryItemsTable);
  const links: CostLink[] = await ex.select().from(ingredientComponentsTable);
  const byId = new Map(items.map(i => [i.id, i]));
  const kids = new Map<number, CostLink[]>();
  for (const l of links) kids.set(l.parentItemId, [...(kids.get(l.parentItemId) ?? []), l]);
  // "the first missing part": the parts in name order, so the answer does not depend on the order rows come back in
  for (const list of kids.values()) list.sort((a, b) => String(byId.get(a.childItemId)?.name ?? "").localeCompare(String(byId.get(b.childItemId)?.name ?? "")) || a.childItemId - b.childItemId);
  const out = new Map<number, CostInfo>();
  for (const i of items) {
    const made = (kids.get(i.id) ?? []).length > 0;
    const c = madeCostOf(i.id, byId, kids);
    out.set(i.id, { cost: c.cost, made, costIncomplete: made && c.cost == null, missingPart: made ? c.missing : null });
  }
  return out;
}
export async function ingredientCost(id: number, ex: any = db): Promise<CostInfo> {
  return (await ingredientCosts(ex)).get(id) ?? { cost: null, made: false, costIncomplete: false, missingPart: null };
}
// The cost a Stock Log row stores: 4 decimals as the column, null when there is none (as a missing cost always was)
export const logCost = (c: CostInfo) => (c.cost == null ? null : String(Math.round(c.cost * 10000) / 10000));
export const incompleteWords = (c: CostInfo) => (c.costIncomplete ? `Cost incomplete: missing cost for ${c.missingPart}` : null);

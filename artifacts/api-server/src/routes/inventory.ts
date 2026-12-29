import { Router } from "express";
import { db, inventoryItemsTable, inventoryLogsTable, recipesTable, menuItemsTable, ingredientComponentsTable, inventoryAdjustmentRequestsTable, postingDaysTable, ingredientSuppliersTable } from "@workspace/db";
import { eq, desc, and, gte, lte, inArray, sql, getTableColumns } from "drizzle-orm";
import * as os from "os";
import * as fs from "fs";
import { authenticate, requireAdmin, deptAllowed, scopeOf, type AuthRequest } from "../middlewares/auth";
import { deptSql, deptOf, can, seesCosts, mayReq, STOCK_AREAS } from "../lib/access";
import { hideCosts } from "../middlewares/hideCosts";
import { PRICE_CHECK_FACTOR } from "../lib/purchasePacks";
import { parseWasteSetting, wasteSettingWords } from "../lib/purchaseWaste";
import { ingredientUsage, usageWords } from "../lib/usage";
import { ingredientCosts, ingredientCost, logCost, incompleteWords, type CostInfo } from "../lib/ingredientUsage";
import expensesRouter from "./expenses";
import opcostingRouter from "./opcosting";
import accountsRouter from "./accounts";
import cashRouter from "./cash";
import ledgersRouter from "./ledgers";
import type { Response } from "express";
import { logActivity, plain, qty, rs, signed, changes, type ChangeRow } from "../lib/activity";
const deptWord = (d: unknown) => (d === "kitchen" ? "kitchen" : "drinks");

const router = Router();
router.use(hideCosts(STOCK_AREAS));

// Keeps category spelling consistent within a department ("dairy" matches an existing "Dairy")
async function normalizeCategory(department: string, value: unknown): Promise<string | null> {
  const clean = String(value ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
  if (!clean) return null;
  const rows = await db.select({ category: inventoryItemsTable.category }).from(inventoryItemsTable).where(eq(inventoryItemsTable.department, department));
  const match = rows.map(r => r.category).find(c => c && c.toLowerCase() === clean.toLowerCase());
  return match ?? clean;
}

function withDeptPrefix(name: string, department: string): string {
  const prefix = department === "kitchen" ? "K " : "D ";
  const stripped = name.replace(/^[KD]\s+/, "");
  return prefix + stripped;
}

// Build 18 (migration 071): the buying pack ("packet" of 4 pcs). Both or neither; undefined = not sent (keep as it is)
const packText = (i: { packName: string | null; packSize: string | null; unit: string }) => (i.packName && i.packSize ? `${i.packName} of ${qty(i.packSize, i.unit)}` : null);
function parsePack(body: any): { packName: string | null; packSize: string | null } | { error: string } | undefined {
  if (body?.packName === undefined && body?.packSize === undefined) return undefined;
  const name = String(body.packName ?? "").trim().replace(/\s+/g, " ").slice(0, 30);
  const size = body.packSize == null || body.packSize === "" ? null : Math.round(parseFloat(String(body.packSize)) * 10000) / 10000;
  if (!name && size == null) return { packName: null, packSize: null };
  if (!name || size == null) return { error: "A buying pack needs both its name (e.g. packet) and how many units are in one." };
  if (!(size > 0)) return { error: "The number of units in one pack must be above 0." };
  return { packName: name, packSize: String(size) };
}

// Build 20 (migration 073): where an ingredient comes from. "suppliers" (the default), "made_in_house" or "bought_without_bill"
// (market / petty cash): one or the other or neither, never both. undefined = not sent (keep as it is).
export const SOURCE_WORDS: Record<string, string> = { suppliers: "bought from suppliers", made_in_house: "made in-house", bought_without_bill: "bought without a bill (market / petty cash)" };
async function sourceOf(body: any, itemId: number | null): Promise<{ madeInHouse: boolean; boughtWithoutBill: boolean } | { error: string } | undefined> {
  if (body?.source === undefined) return undefined;
  const s = String(body.source);
  if (!(s in SOURCE_WORDS)) return { error: "Choose where it comes from: bought from suppliers, bought without a bill, or made in-house." };
  if (s !== "made_in_house" && itemId != null) {
    const [part] = await db.select({ n: sql<number>`count(*)::int` }).from(ingredientComponentsTable).where(eq(ingredientComponentsTable.parentItemId, itemId));
    if (part.n > 0) return { error: "This ingredient is made from other ingredients (it has a recipe), so it is made in-house. Remove its recipe first." };
  }
  return { madeInHouse: s === "made_in_house", boughtWithoutBill: s === "bought_without_bill" };
}
const sourceWord = (i: { madeInHouse: boolean; boughtWithoutBill: boolean }) => SOURCE_WORDS[i.madeInHouse ? "made_in_house" : i.boughtWithoutBill ? "bought_without_bill" : "suppliers"];

// fix-made-cost: an ingredient with a recipe shows its calculated cost per unit (the stored value is left as it is)
export const MADE_COST_TYPED = "This ingredient is made in-house from its recipe, so its cost per unit is calculated from its parts and cannot be typed. Change its parts' costs or its recipe instead.";
function withCost<T extends { id: number; costPerUnit: unknown }>(i: T, c: CostInfo | undefined) {
  if (!c?.made) return i;
  return { ...i, costPerUnit: logCost(c), costCalculated: true, costIncomplete: c.costIncomplete, missingCostPart: c.missingPart };
}

// Build 20: hidden ingredients (archived_at) are left out of this list, so of every pick-list; ?hidden=1 lists only them
router.get("/inventory", authenticate, async (req: AuthRequest, res): Promise<void> => {
  const { department } = req.query;
  const conds = [department ? eq(inventoryItemsTable.department, department as string) : undefined, deptSql(inventoryItemsTable.department, await scopeOf(req)),
    req.query.hidden === "1" ? sql`${inventoryItemsTable.archivedAt} IS NOT NULL` : sql`${inventoryItemsTable.archivedAt} IS NULL`].filter(Boolean);
  const items = await db.select({ ...getTableColumns(inventoryItemsTable), hasRecipe: sql<boolean>`EXISTS (SELECT 1 FROM ingredient_components c WHERE c.parent_item_id = ${inventoryItemsTable.id})` })
    .from(inventoryItemsTable).where(conds.length ? and(...conds) : undefined).orderBy(inventoryItemsTable.name);
  const costs = await ingredientCosts();
  res.json(items.map(i => withCost(i, costs.get(i.id))));
});

// Build 18: "Set up buying packs": ingredients with no pack bought 3 or more times, most often stopped first. "Stopped" counts the
// active purchase lines whose landed cost per unit was PRICE_CHECK_FACTOR times the line before or more, or 1/factor or less:
// what the unit-mismatch check fires on, worked out from the bills (so it includes bills from before the check existed)
router.get("/inventory/pack-suggestions", authenticate, async (req: AuthRequest, res): Promise<void> => {
  const scoped = deptSql(sql`i.department`, await scopeOf(req));
  const f = PRICE_CHECK_FACTOR;
  const r: any = await db.execute(sql`
    WITH l AS (
      SELECT bi.inventory_item_id AS id, b.bill_date, bi.id AS line_id,
        (CASE WHEN b.input_vat_claimed THEN bi.amount ELSE bi.line_total END) / NULLIF(bi.quantity, 0) AS uc
      FROM purchase_bill_items bi JOIN purchase_bills b ON b.id = bi.bill_id AND b.status = 'active' AND b.adds_to_stock WHERE bi.replaced_by IS NULL),
    w AS (SELECT id, uc, LAG(uc) OVER (PARTITION BY id ORDER BY bill_date, line_id) AS prev FROM l)
    SELECT i.id, i.name, i.unit, i.department, count(*)::int AS bought,
      (count(*) FILTER (WHERE w.prev > 0 AND (w.uc >= w.prev * ${f} OR w.uc <= w.prev / ${f})))::int AS stopped
    FROM w JOIN inventory_items i ON i.id = w.id
    WHERE i.pack_name IS NULL ${scoped ? sql`AND ${scoped}` : sql``}
    GROUP BY i.id, i.name, i.unit, i.department HAVING count(*) >= 3
    ORDER BY stopped DESC, bought DESC, i.name LIMIT 10`);
  res.json((r.rows ?? r).map((x: any) => ({ id: Number(x.id), name: x.name, unit: x.unit, department: x.department, bought: Number(x.bought), stopped: Number(x.stopped) })));
});

router.post("/inventory", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const { name, currentStock, unit, minStockLevel, caloriesPerUnit, department, category, costPerUnit } = req.body;
  if (!name || !unit || !department) { res.status(400).json({ error: "Name, unit, and department required" }); return; }
  if (!(await deptAllowed(req, res, "ingredients", department))) return;
  const pack = parsePack(req.body);
  if (pack && "error" in pack) { res.status(400).json({ error: pack.error }); return; }
  const waste = parseWasteSetting(req.body);
  if (waste && "error" in waste) { res.status(400).json({ error: waste.error }); return; }
  const source = await sourceOf(req.body, null);
  if (source && "error" in source) { res.status(400).json({ error: source.error }); return; }

  const [item] = await db.insert(inventoryItemsTable).values({
    name: withDeptPrefix(name, department), currentStock: String(currentStock ?? 0), unit, department,
    category: await normalizeCategory(department, category),
    costPerUnit: mayReq(req, `ingredients_${deptOf(department)}`, "cost_set") && costPerUnit != null && costPerUnit !== "" ? String(costPerUnit) : null,
    minStockLevel: minStockLevel != null ? String(minStockLevel) : null,
    caloriesPerUnit: caloriesPerUnit != null ? String(caloriesPerUnit) : null,
    ...(pack ?? {}), ...(waste ?? {}), ...(source ?? {}),
  }).returning();
  await db.insert(inventoryLogsTable).values({
    inventoryItemId: item.id, changeAmount: String(currentStock ?? 0),
    stockBefore: "0", stockAfter: String(currentStock ?? 0),
    reason: "Initial stock", changedBy: req.user?.username ?? "system", movementType: "opening",
    // step 3e: starting stock is a hand adjustment (posts to 5150 at the cost given)
    ...(parseFloat(String(currentStock ?? 0)) > 0 ? { kind: "adjustment", unitCost: item.costPerUnit } : {}),
  });
  logActivity(req, { page: `ingredients_${deptOf(department)}`, what: `Added ingredient ${plain(item.name)} (${deptWord(department)}) with ${qty(item.currentStock, item.unit)} in stock${item.packName ? `, bought in ${plain(item.packName)}s of ${qty(item.packSize, item.unit)}` : ""}`, refType: "ingredient", refId: item.id });
  res.status(201).json(item);
});

router.patch("/inventory/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const [existing] = await db.select().from(inventoryItemsTable).where(eq(inventoryItemsTable.id, id));
  if (!existing) { res.status(404).json({ error: "Item not found" }); return; }
  if (!(await deptAllowed(req, res, "ingredients", existing.department))) return;

  const { name, currentStock, unit, minStockLevel, caloriesPerUnit, category, costPerUnit } = req.body;
  // owner, 2026-12-08: an ingredient filed under the wrong department (Black tea under kitchen) is moved by the admin; the
  // name prefix and the category follow, the stock and its history stay as they are
  const dept = req.body.department === undefined ? existing.department : String(req.body.department);
  if (!["kitchen", "drink"].includes(dept)) { res.status(400).json({ error: "Choose the department: Kitchen or Drink / Coffee." }); return; }
  // Build 11: the "Move to the other department" action, on both departments' ingredients (only the admin by default)
  const role = req.user?.role ?? "";
  if (dept !== existing.department && !((await can(role, "ingredients_kitchen", "ingredients_move")) && (await can(role, "ingredients_drinks", "ingredients_move")))) {
    res.status(403).json({ error: "Your role cannot move an ingredient to the other department. Ask the admin." }); return;
  }
  // Owner, 2026-12-10: once LHC's books hold a posted day, the department is part of posted history and stock reports; a fix then
  // goes through a stock adjustment: take it out of this item and into one in the right department
  if (dept !== existing.department) {
    const [posted] = await db.select({ day: postingDaysTable.day }).from(postingDaysTable).where(eq(postingDaysTable.book, "lhc")).limit(1);
    if (posted) { res.status(400).json({ error: "LHC's books already have posted days, so an ingredient can no longer change department. Use a stock adjustment instead: adjust this one out and add (or adjust in) the same ingredient under the other department." }); return; }
  }
  const updateData: Record<string, unknown> = {};
  if (dept !== existing.department) {
    updateData.department = dept;
    updateData.name = withDeptPrefix(name ?? existing.name, dept);
    updateData.category = await normalizeCategory(dept, category ?? existing.category);
  }
  if (name !== undefined && dept === existing.department) updateData.name = withDeptPrefix(name, existing.department);
    if (currentStock !== undefined && parseFloat(String(currentStock)) !== parseFloat(String(existing.currentStock))) {
    if (!(await can(role, `stock_${deptOf(existing.department)}`, "stock_direct_adjust"))) {
      res.status(400).json({ error: "Stock can't be edited directly. Use \"Request change\" so the admin can approve it." });
      return;
    }
    updateData.currentStock = String(currentStock);
  }
  if (unit !== undefined) updateData.unit = unit;
  if (category !== undefined && dept === existing.department) updateData.category = await normalizeCategory(existing.department, category);
  // fix-made-cost: a made-in-house ingredient's cost is calculated; the value the screen loaded (stored or calculated) is ignored,
  // so an older screen that always sends the field still saves, and any other value is refused
  const madeCost = await ingredientCost(id);
  if (costPerUnit !== undefined && madeCost.made) {
    const typed = costPerUnit === null || costPerUnit === "" ? null : Number(costPerUnit);
    const same = (v: unknown) => (v == null || v === "" ? typed == null : typed != null && Math.abs(Number(v) - typed) < 0.00005);
    if (!same(existing.costPerUnit) && !same(logCost(madeCost))) { res.status(400).json({ error: MADE_COST_TYPED }); return; }
  } else if (costPerUnit !== undefined && mayReq(req, `ingredients_${deptOf(existing.department)}`, "cost_set")) updateData.costPerUnit = costPerUnit === null || costPerUnit === "" ? null : String(costPerUnit);
  if (minStockLevel !== undefined) updateData.minStockLevel = minStockLevel != null ? String(minStockLevel) : null;
  if (caloriesPerUnit !== undefined) updateData.caloriesPerUnit = caloriesPerUnit != null ? String(caloriesPerUnit) : null;
  const pack = parsePack(req.body);
  if (pack && "error" in pack) { res.status(400).json({ error: pack.error }); return; }
  if (pack) Object.assign(updateData, pack);
  // Build 20: the waste when received (applies to new bills only: a bill line keeps the waste worked out when it was saved)
  const waste = parseWasteSetting(req.body);
  if (waste && "error" in waste) { res.status(400).json({ error: waste.error }); return; }
  if (waste) Object.assign(updateData, waste);
  const source = await sourceOf(req.body, id);
  if (source && "error" in source) { res.status(400).json({ error: source.error }); return; }
  if (source) Object.assign(updateData, source);
  if (Object.keys(updateData).length === 0) { // Build 13b H6a: was a 500 (an update with nothing to set)
    res.status(400).json({ error: costPerUnit !== undefined && !madeCost.made ? "You cannot change that field: the cost per unit is set by a role with \"Set the cost per unit\"." : "There is nothing to change." });
    return;
  }
  const [item] = await db.update(inventoryItemsTable).set(updateData).where(eq(inventoryItemsTable.id, id)).returning();
  if (updateData.currentStock !== undefined) {
    const before = parseFloat(String(existing.currentStock));
    const after = parseFloat(String(updateData.currentStock));
    await db.insert(inventoryLogsTable).values({
      inventoryItemId: id, changeAmount: String(after - before), stockBefore: String(before), stockAfter: String(after),
      reason: "Stock edited directly by admin", changedBy: req.user?.username ?? "admin",
      kind: "adjustment", unitCost: madeCost.made ? logCost(madeCost) : item.costPerUnit, movementType: "adjustment",
    });
  }
  const moved = item.department !== existing.department;
  const what = changes(([["name", plain(existing.name), plain(item.name)], ["unit", existing.unit, item.unit], ["category", existing.category, item.category],
    ["stock", existing.currentStock, item.currentStock, v => qty(v, item.unit)], ["cost per unit", existing.costPerUnit, item.costPerUnit, rs],
    ["minimum stock", existing.minStockLevel, item.minStockLevel, v => qty(v, item.unit)], ["calories per unit", existing.caloriesPerUnit, item.caloriesPerUnit],
    ["buying pack", packText(existing), packText(item)], ["waste when received", wasteSettingWords(existing) ?? "none", wasteSettingWords(item) ?? "none"],
    ["where it comes from", sourceWord(existing), sourceWord(item)]
    ] as ChangeRow[]).filter(([l]) => !(moved && (l === "name" || l === "category"))));
  logActivity(req, { page: `ingredients_${deptOf(item.department)}`, action: moved ? "ingredients_move" : undefined, refType: "ingredient", refId: id,
    what: moved ? `Moved ingredient ${plain(existing.name)} from ${deptWord(existing.department)} to ${deptWord(item.department)}${what ? `; ${what}` : ""}`
      : what ? `Changed ingredient ${plain(item.name)}: ${what}` : `Saved ingredient ${plain(item.name)} with no changes` });
  res.json({ ...withCost(item, madeCost), ...(updateData.currentStock !== undefined && incompleteWords(madeCost) ? { costNote: `${incompleteWords(madeCost)}, so this stock change has no value.` } : {}) });
});

// Build 11: the ingredients page's Delete, for the ingredient's department (only the admin by default)
router.delete("/inventory/:id", authenticate, async (req: AuthRequest, res): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const [existing] = await db.select().from(inventoryItemsTable).where(eq(inventoryItemsTable.id, id));
  if (!existing) { res.status(404).json({ error: "Item not found" }); return; }
  if (!(await deptAllowed(req, res, "ingredients", existing.department, "delete"))) return;
  // Build 20: an ingredient with history is never deleted (on production its purchases and returns point at it with a foreign
  // key, so the delete was a 500 "Something went wrong"); the answer names what uses it and offers Hide instead
  const uses = usageWords(await ingredientUsage(db, id));
  if (uses) {
    res.status(409).json({ error: `${plain(existing.name)} is used in ${uses}, so it can't be deleted. Hide it instead.`, canHide: !existing.archivedAt, usedIn: uses });
    return;
  }
  await db.transaction(async (tx) => {
    await tx.delete(ingredientSuppliersTable).where(eq(ingredientSuppliersTable.inventoryItemId, id));
    await tx.delete(inventoryLogsTable).where(and(eq(inventoryLogsTable.inventoryItemId, id), eq(inventoryLogsTable.movementType, "opening")));
    await tx.delete(inventoryItemsTable).where(eq(inventoryItemsTable.id, id));
  });
  logActivity(req, { page: `ingredients_${deptOf(existing.department)}`, what: `Deleted ingredient ${plain(existing.name)} (${deptWord(existing.department)})`, refType: "ingredient", refId: id });
  res.sendStatus(204);
});

// Build 20: Hide (and Show again) an ingredient, with the same permission as Delete. A hidden ingredient leaves every pick-list,
// the counts and the unmapped-supplier list; history, reports and old bills keep its name. Its stock is left as it is.
async function setHidden(req: AuthRequest, res: Response, hide: boolean): Promise<void> {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : String(req.params.id), 10);
  const [existing] = await db.select().from(inventoryItemsTable).where(eq(inventoryItemsTable.id, id));
  if (!existing) { res.status(404).json({ error: "Item not found" }); return; }
  if (!(await deptAllowed(req, res, "ingredients", existing.department, "delete"))) return;
  if (hide === (existing.archivedAt != null)) { res.status(400).json({ error: hide ? `${plain(existing.name)} is already hidden.` : `${plain(existing.name)} is not hidden.` }); return; }
  if (hide) {
    const [inRecipe] = await db.select({ n: sql<number>`count(*)::int` }).from(recipesTable).innerJoin(menuItemsTable, eq(menuItemsTable.id, recipesTable.menuItemId))
      .where(and(eq(recipesTable.inventoryItemId, id), sql`${menuItemsTable.retiredAt} IS NULL`));
    if (inRecipe.n > 0) { res.status(409).json({ error: `${plain(existing.name)} is still in the recipe of ${inRecipe.n} menu item${inRecipe.n === 1 ? "" : "s"} on sale. Take it out of those recipes first, so sales do not use a hidden ingredient.` }); return; }
  }
  const [item] = await db.update(inventoryItemsTable).set(hide ? { archivedAt: new Date(), archivedBy: req.user?.username ?? "admin" } : { archivedAt: null, archivedBy: null })
    .where(eq(inventoryItemsTable.id, id)).returning();
  logActivity(req, { page: `ingredients_${deptOf(existing.department)}`, action: "delete", refType: "ingredient", refId: id,
    what: hide ? `Hid ingredient ${plain(existing.name)} (${deptWord(existing.department)}), ${qty(existing.currentStock, existing.unit)} in stock` : `Showed ingredient ${plain(existing.name)} again (${deptWord(existing.department)})` });
  res.json(item);
}
router.post("/inventory/:id/hide", authenticate, (req: AuthRequest, res: Response) => setHidden(req, res, true));
router.post("/inventory/:id/show", authenticate, (req: AuthRequest, res: Response) => setHidden(req, res, false));

router.get("/inventory/logs", authenticate, async (req: AuthRequest, res): Promise<void> => {
  const { inventoryItemId, department, limit } = req.query;
  const limitNum = limit ? parseInt(limit as string, 10) : 100;

  const conditions = [];
  if (inventoryItemId) conditions.push(eq(inventoryLogsTable.inventoryItemId, parseInt(inventoryItemId as string, 10)));
  if (department) conditions.push(eq(inventoryItemsTable.department, department as string));
  const scoped = deptSql(inventoryItemsTable.department, await scopeOf(req));
  if (scoped) conditions.push(scoped);

  const items = await db
    .select({
      id: inventoryLogsTable.id,
      inventoryItemId: inventoryLogsTable.inventoryItemId,
      ingredientName: inventoryItemsTable.name,
      department: inventoryItemsTable.department,
      changeAmount: inventoryLogsTable.changeAmount,
      stockBefore: inventoryLogsTable.stockBefore,
      stockAfter: inventoryLogsTable.stockAfter,
      reason: inventoryLogsTable.reason,
      orderId: inventoryLogsTable.orderId,
      changedBy: inventoryLogsTable.changedBy,
      createdAt: inventoryLogsTable.createdAt,
    })
    .from(inventoryLogsTable)
    .leftJoin(inventoryItemsTable, eq(inventoryLogsTable.inventoryItemId, inventoryItemsTable.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(inventoryLogsTable.createdAt))
    .limit(limitNum);

  res.json(items);
});

router.post("/inventory/:id/adjust", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const { quantity, reason } = req.body;
  if (quantity === undefined || !reason) { res.status(400).json({ error: "quantity and reason required" }); return; }
  const [current] = await db.select().from(inventoryItemsTable).where(eq(inventoryItemsTable.id, id));
  if (!current) { res.status(404).json({ error: "Item not found" }); return; }
  // Build 10: checked for everyone (the old department check came after the request branch, so it never ran for a request)
  if (!(await deptAllowed(req, res, "ingredients", current.department))) return;
  // Build 11: "Change stock directly" on the item's stock page applies the change; without it the change waits for approval
  if (!(await can(req.user?.role ?? "", `stock_${deptOf(current.department)}`, "stock_direct_adjust"))) {
    const qty = parseFloat(String(quantity));
    if (!Number.isFinite(qty) || qty === 0) { res.status(400).json({ error: "Enter a quantity change other than 0." }); return; }
    const [request] = await db.insert(inventoryAdjustmentRequestsTable).values({
      inventoryItemId: id, quantity: String(qty), reason, requestedBy: req.user?.username ?? "staff",
    }).returning();
    logActivity(req, { page: `stock_${deptOf(current.department)}`, action: "change", what: `Asked to change the stock of ${plain(current.name)} by ${signed(qty, current.unit)} (stock request #${request.id}: ${reason})`, refType: "stock_request", refId: request.id });
    res.status(202).json({ pending: true, request });
    return;
  }
  const stockBefore = parseFloat(String(current.currentStock));
  const stockAfter = stockBefore + parseFloat(String(quantity));
  const cost = await ingredientCost(id); // fix-made-cost: a made ingredient's calculated cost, stored on the Stock Log row now
  const [item] = await db.update(inventoryItemsTable).set({ currentStock: String(stockAfter) }).where(eq(inventoryItemsTable.id, id)).returning();
  await db.insert(inventoryLogsTable).values({
    inventoryItemId: id, changeAmount: String(quantity),
    stockBefore: String(stockBefore), stockAfter: String(stockAfter),
    reason, changedBy: req.user?.username ?? "staff",
    kind: "adjustment", unitCost: cost.made ? logCost(cost) : current.costPerUnit, movementType: "adjustment",
  });
  logActivity(req, { page: `stock_${deptOf(current.department)}`, action: "stock_direct_adjust", what: `Changed the stock of ${plain(current.name)} by ${signed(quantity, current.unit)} to ${qty(stockAfter, current.unit)} (${reason})`, refType: "ingredient", refId: id });
  res.json({ ...withCost(item, cost), ...(incompleteWords(cost) ? { costNote: `${incompleteWords(cost)}, so this stock change has no value.` } : {}) });
});

router.get("/inventory/usage-map", authenticate, async (_req, res): Promise<void> => {
  const rows = await db
    .select({
      inventoryItemId: recipesTable.inventoryItemId,
      menuItemId: menuItemsTable.id,
      menuItemName: menuItemsTable.name,
      isAvailable: menuItemsTable.isAvailable,
    })
    .from(recipesTable)
    .innerJoin(menuItemsTable, eq(recipesTable.menuItemId, menuItemsTable.id));

  const map: Record<number, { id: number; name: string; isAvailable: boolean }[]> = {};
  for (const row of rows) {
    if (!map[row.inventoryItemId]) map[row.inventoryItemId] = [];
    map[row.inventoryItemId].push({ id: row.menuItemId, name: row.menuItemName, isAvailable: row.isAvailable });
  }
  res.json(map);
});

router.get("/inventory/unlinked", authenticate, async (req: AuthRequest, res): Promise<void> => {
  const items = await db.select({ id: inventoryItemsTable.id }).from(inventoryItemsTable).where(deptSql(inventoryItemsTable.department, await scopeOf(req)));
  const recipeRows = await db.select({ id: recipesTable.inventoryItemId }).from(recipesTable);
  const compRows = await db.select({ parent: ingredientComponentsTable.parentItemId, child: ingredientComponentsTable.childItemId }).from(ingredientComponentsTable);
  const children = new Map<number, number[]>();
  for (const c of compRows) children.set(c.parent, [...(children.get(c.parent) ?? []), c.child]);
  const used = new Set<number>();
  const visit = (id: number) => {
    if (used.has(id)) return;
    used.add(id);
    for (const ch of children.get(id) ?? []) visit(ch);
  };
  for (const r of recipeRows) visit(r.id);
  res.json({ ids: items.map(i => i.id).filter(id => !used.has(id)) });
});

router.get("/inventory/export-data", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const isAdmin = seesCosts(req, STOCK_AREAS); // Build 11: See costs on a stock page
  const items = await db.select().from(inventoryItemsTable).where(deptSql(inventoryItemsTable.department, await scopeOf(req))).orderBy(inventoryItemsTable.department, inventoryItemsTable.name);

  // Net quantity used by orders (includes prep waste, minus quantities restored by cancellations).
  // small-hardening-2: summed in the database, one row per ingredient (was every sale's Stock Log row sent to Node)
  const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
  const usageRows = await db
    .select({ id: inventoryLogsTable.inventoryItemId,
      all: sql<string>`COALESCE(SUM(-${inventoryLogsTable.changeAmount}), 0)`,
      d30: sql<string>`COALESCE(SUM(-${inventoryLogsTable.changeAmount}) FILTER (WHERE ${inventoryLogsTable.createdAt} >= ${since.toISOString()}::timestamptz), 0)` })
    .from(inventoryLogsTable)
    .where(sql`${inventoryLogsTable.orderId} IS NOT NULL AND ${inventoryLogsTable.inventoryItemId} IS NOT NULL`)
    .groupBy(inventoryLogsTable.inventoryItemId);
  const usage = new Map<number, { all: number; d30: number }>(usageRows.map(u => [u.id!, { all: parseFloat(String(u.all)), d30: parseFloat(String(u.d30)) }]));

  const recipeRows = await db
    .select({ inventoryItemId: recipesTable.inventoryItemId, menuName: menuItemsTable.name })
    .from(recipesTable)
    .innerJoin(menuItemsTable, eq(recipesTable.menuItemId, menuItemsTable.id));
  const menuUse = new Map<number, string[]>();
  for (const r of recipeRows) menuUse.set(r.inventoryItemId, [...(menuUse.get(r.inventoryItemId) ?? []), r.menuName]);

  const compRows = await db
    .select({ child: ingredientComponentsTable.childItemId, parentName: inventoryItemsTable.name })
    .from(ingredientComponentsTable)
    .innerJoin(inventoryItemsTable, eq(ingredientComponentsTable.parentItemId, inventoryItemsTable.id));
  const parentUse = new Map<number, string[]>();
  for (const c of compRows) parentUse.set(c.child, [...(parentUse.get(c.child) ?? []), c.parentName]);
  const compositeIds = new Set((await db.select({ p: ingredientComponentsTable.parentItemId }).from(ingredientComponentsTable)).map(r => r.p));
  const costs = await ingredientCosts(); // fix-made-cost: a made ingredient's value and usage cost use its calculated cost

  const rows = items.map(i => {
    const stock = parseFloat(String(i.currentStock));
    const min = i.minStockLevel != null ? parseFloat(String(i.minStockLevel)) : null;
    const status = stock <= 0 ? "Out of Stock" : (min != null && stock < min ? "Low Stock" : "In Stock");
    const ci = costs.get(i.id);
    const cost = ci?.made ? ci.cost : i.costPerUnit != null ? parseFloat(String(i.costPerUnit)) : null;
    const u = usage.get(i.id) ?? { all: 0, d30: 0 };
    return {
      id: i.id, name: i.name, department: i.department, category: i.category ?? null, unit: i.unit,
      currentStock: stock, minStockLevel: min, status,
      usedAll: Math.round(u.all * 100) / 100, used30: Math.round(u.d30 * 100) / 100,
      usedInMenu: (menuUse.get(i.id) ?? []).join(", "),
      usedInIngredients: (parentUse.get(i.id) ?? []).join(", "),
      isComposite: compositeIds.has(i.id),
      costIncomplete: !!ci?.costIncomplete, missingCostPart: ci?.missingPart ?? null,
      caloriesPerUnit: i.caloriesPerUnit != null ? parseFloat(String(i.caloriesPerUnit)) : null,
      costPerUnit: cost, // removed automatically for non-admins
      inventoryValue: isAdmin && cost != null ? Math.round(Math.max(0, stock) * cost * 100) / 100 : null,
      usageCost30: isAdmin && cost != null ? Math.round(u.d30 * cost * 100) / 100 : null,
      lastPurchasePrice: i.lastPurchasePrice != null ? parseFloat(String(i.lastPurchasePrice)) : null,
      lastPurchaseQty: i.lastPurchaseQty != null ? parseFloat(String(i.lastPurchaseQty)) : null,
      lastPurchaseDate: i.lastPurchaseDate ?? null,
      lastSupplier: i.lastSupplier ?? null,
    };
  });
  res.json({ rows, generatedAt: new Date().toISOString() });
});

router.get("/inventory/usage-report", authenticate, async (req: AuthRequest, res): Promise<void> => {
  const from = new Date(String(req.query.from ?? ""));
  const to = new Date(String(req.query.to ?? ""));
  if (isNaN(from.getTime()) || isNaN(to.getTime()) || from >= to) {
    res.status(400).json({ error: "Valid from and to times are required (from must be before to)." });
    return;
  }
  const department = req.query.department ? String(req.query.department) : undefined;

  const conditions = [gte(inventoryLogsTable.createdAt, from), lte(inventoryLogsTable.createdAt, to)];
  if (department) conditions.push(eq(inventoryItemsTable.department, department));
  const scoped = deptSql(inventoryItemsTable.department, await scopeOf(req));
  if (scoped) conditions.push(scoped);

  const logs = await db
    .select({
      id: inventoryLogsTable.id,
      inventoryItemId: inventoryLogsTable.inventoryItemId,
      ingredientName: inventoryItemsTable.name,
      unit: inventoryItemsTable.unit,
      department: inventoryItemsTable.department,
      changeAmount: inventoryLogsTable.changeAmount,
      stockBefore: inventoryLogsTable.stockBefore,
      stockAfter: inventoryLogsTable.stockAfter,
      reason: inventoryLogsTable.reason,
      orderId: inventoryLogsTable.orderId,
      menuItemName: menuItemsTable.name,
      createdAt: inventoryLogsTable.createdAt,
    })
    .from(inventoryLogsTable)
    .leftJoin(inventoryItemsTable, eq(inventoryLogsTable.inventoryItemId, inventoryItemsTable.id))
    .leftJoin(menuItemsTable, eq(inventoryLogsTable.menuItemId, menuItemsTable.id))
    .where(and(...conditions))
    .orderBy(inventoryLogsTable.createdAt, inventoryLogsTable.id);

  const byItem = new Map<number, typeof logs>();
  for (const l of logs) {
    if (l.inventoryItemId == null) continue;
    byItem.set(l.inventoryItemId, [...(byItem.get(l.inventoryItemId) ?? []), l]);
  }

  const summary: any[] = [];
  const included = new Set<number>();
  for (const [itemId, rows] of byItem) {
    if (!rows.some(r => r.orderId != null)) continue; // only ingredients used by orders
    included.add(itemId);
    let used = 0, prepWaste = 0, restored = 0, other = 0;
    for (const r of rows) {
      const ch = parseFloat(String(r.changeAmount));
      if (r.orderId != null) {
        if (ch < 0) { used += -ch; if (String(r.reason ?? "").includes("prep waste")) prepWaste += -ch; }
        else restored += ch;
      } else other += ch;
    }
    summary.push({
      name: rows[0].ingredientName ?? "",
      department: rows[0].department ?? "",
      unit: rows[0].unit ?? "",
      opening: parseFloat(String(rows[0].stockBefore)),
      used, prepWaste, restored, otherAdjustments: other,
      closing: parseFloat(String(rows[rows.length - 1].stockAfter)),
    });
  }
  summary.sort((a, b) => a.name.localeCompare(b.name));

  const details = logs
    .filter(l => l.orderId != null && l.inventoryItemId != null && included.has(l.inventoryItemId))
    .map(l => ({
      createdAt: l.createdAt,
      orderId: l.orderId,
      menuItemName: l.menuItemName,
      ingredientName: l.ingredientName,
      unit: l.unit,
      department: l.department,
      change: parseFloat(String(l.changeAmount)),
      stockBefore: parseFloat(String(l.stockBefore)),
      stockAfter: parseFloat(String(l.stockAfter)),
      reason: l.reason,
    }));

  res.json({ summary, details });
});

router.get("/system/server-stats", authenticate, requireAdmin, async (_req, res): Promise<void> => {
  let database: { bytes: number; pretty: string } | null = null;
  try {
    const r: any = await db.execute(sql`SELECT pg_database_size(current_database()) AS bytes, pg_size_pretty(pg_database_size(current_database())) AS pretty`);
    const row = (r.rows ?? r)[0];
    database = { bytes: Number(row.bytes), pretty: String(row.pretty) };
  } catch { /* leave null */ }

  // Memory: prefer MemAvailable from /proc/meminfo (counts reclaimable cache as available)
  let totalMem = os.totalmem();
  let availableMem = os.freemem();
  try {
    const info = fs.readFileSync("/proc/meminfo", "utf8");
    const t = info.match(/MemTotal:\s+(\d+) kB/);
    const a = info.match(/MemAvailable:\s+(\d+) kB/);
    if (t) totalMem = Number(t[1]) * 1024;
    if (a) availableMem = Number(a[1]) * 1024;
  } catch { /* fall back to os values */ }

  const candidates = [
    { path: "/", label: "Server disk (WSL Linux)" },
    { path: "/mnt/c", label: "Windows C: drive" },
    { path: "/mnt/e", label: "Windows E: drive" },
  ];
  const disks: { label: string; path: string; totalBytes: number; freeBytes: number }[] = [];
  for (const c of candidates) {
    try {
      const s = fs.statfsSync(c.path);
      const totalBytes = Number(s.blocks) * Number(s.bsize);
      const freeBytes = Number(s.bavail) * Number(s.bsize);
      if (totalBytes > 0) disks.push({ label: c.label, path: c.path, totalBytes, freeBytes });
    } catch { /* path not available */ }
  }

  res.json({
    database,
    memory: { totalBytes: totalMem, usedBytes: totalMem - availableMem },
    disks,
    system: { uptimeSeconds: os.uptime(), cpuCount: os.cpus().length, load1: os.loadavg()[0] },
  });
});

router.get("/inventory/requests", authenticate, async (req: AuthRequest, res): Promise<void> => {
  const statuses = String(req.query.status ?? "pending").split(",").map(s => s.trim()).filter(Boolean);
  const rows = await db
    .select({
      id: inventoryAdjustmentRequestsTable.id,
      inventoryItemId: inventoryAdjustmentRequestsTable.inventoryItemId,
      ingredientName: inventoryItemsTable.name,
      unit: inventoryItemsTable.unit,
      department: inventoryItemsTable.department,
      currentStock: inventoryItemsTable.currentStock,
      quantity: inventoryAdjustmentRequestsTable.quantity,
      reason: inventoryAdjustmentRequestsTable.reason,
      status: inventoryAdjustmentRequestsTable.status,
      requestedBy: inventoryAdjustmentRequestsTable.requestedBy,
      requestedAt: inventoryAdjustmentRequestsTable.requestedAt,
      resolvedBy: inventoryAdjustmentRequestsTable.resolvedBy,
      resolvedAt: inventoryAdjustmentRequestsTable.resolvedAt,
      resolutionNote: inventoryAdjustmentRequestsTable.resolutionNote,
    })
    .from(inventoryAdjustmentRequestsTable)
    .leftJoin(inventoryItemsTable, eq(inventoryAdjustmentRequestsTable.inventoryItemId, inventoryItemsTable.id))
    .where(and(inArray(inventoryAdjustmentRequestsTable.status, statuses), deptSql(inventoryItemsTable.department, await scopeOf(req))))
    .orderBy(desc(inventoryAdjustmentRequestsTable.requestedAt))
    .limit(200);
  res.json(rows);
});

// Build 11: the stock page's Approve, for the item's department (only the admin by default)
router.post("/inventory/requests/:id/approve", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const [request] = await db.select().from(inventoryAdjustmentRequestsTable).where(eq(inventoryAdjustmentRequestsTable.id, id));
  if (!request) { res.status(404).json({ error: "Request not found" }); return; }
  const [current] = await db.select().from(inventoryItemsTable).where(eq(inventoryItemsTable.id, request.inventoryItemId));
  if (current && !(await deptAllowed(req, res, "stock", current.department, "approve"))) return;
  if (request.status !== "pending") { res.status(400).json({ error: `This request was already ${request.status}.` }); return; }
  if (!current) { res.status(404).json({ error: "That ingredient no longer exists." }); return; }

  const change = parseFloat(String(request.quantity));
  const stockBefore = parseFloat(String(current.currentStock));
  const stockAfter = stockBefore + change;

  const admin = req.user?.username ?? "admin";
  let applied = false as boolean;
  const cost = await ingredientCost(request.inventoryItemId); // fix-made-cost
  await db.transaction(async (tx) => {
    const claimed = await tx.update(inventoryAdjustmentRequestsTable)
      .set({ status: "approved", resolvedBy: admin, resolvedAt: new Date() })
      .where(and(eq(inventoryAdjustmentRequestsTable.id, id), eq(inventoryAdjustmentRequestsTable.status, "pending")))
      .returning();
    if (claimed.length === 0) return;
    await tx.update(inventoryItemsTable).set({ currentStock: String(stockAfter) }).where(eq(inventoryItemsTable.id, request.inventoryItemId));
    await tx.insert(inventoryLogsTable).values({
      inventoryItemId: request.inventoryItemId,
      changeAmount: String(change),
      stockBefore: String(stockBefore),
      stockAfter: String(stockAfter),
      reason: `${request.reason} — requested by ${request.requestedBy}, approved by ${admin}`,
      changedBy: admin,
      kind: "adjustment", unitCost: cost.made ? logCost(cost) : current.costPerUnit, movementType: "adjustment",
    });
    applied = true;
  });
  if (!applied) { res.status(400).json({ error: "This request was already handled." }); return; }
  logActivity(req, { page: `stock_${deptOf(current.department)}`, what: `Approved stock request #${id}: ${plain(current.name)} ${signed(change, current.unit)} to ${qty(stockAfter, current.unit)}, asked by ${request.requestedBy}`, refType: "stock_request", refId: id });
  res.json({ success: true, stockBefore, stockAfter, ...(incompleteWords(cost) ? { costNote: `${incompleteWords(cost)}, so this stock change has no value.` } : {}) });
});

router.post("/inventory/requests/:id/cancel", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const [request] = await db.select().from(inventoryAdjustmentRequestsTable).where(eq(inventoryAdjustmentRequestsTable.id, id));
  if (!request) { res.status(404).json({ error: "Request not found" }); return; }
  const [reqItem] = await db.select({ department: inventoryItemsTable.department }).from(inventoryItemsTable).where(eq(inventoryItemsTable.id, request.inventoryItemId));
  if (reqItem && !(await deptAllowed(req, res, "stock", reqItem.department))) return;
  if (request.requestedBy !== req.user?.username) {
    res.status(403).json({ error: "Only the person who made this request can cancel it." });
    return;
  }
  const updated = await db.update(inventoryAdjustmentRequestsTable)
    .set({ status: "cancelled", resolvedBy: request.requestedBy, resolvedAt: new Date() })
    .where(and(eq(inventoryAdjustmentRequestsTable.id, id), eq(inventoryAdjustmentRequestsTable.status, "pending")))
    .returning();
  if (updated.length === 0) { res.status(400).json({ error: "This request was already handled." }); return; }
  logActivity(req, { page: reqItem ? `stock_${deptOf(reqItem.department)}` : undefined, what: `Cancelled their stock request #${id} (${signed(request.quantity)})`, refType: "stock_request", refId: id });
  res.json({ success: true });
});

router.post("/inventory/requests/:id/reject", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const [request] = await db.select().from(inventoryAdjustmentRequestsTable).where(eq(inventoryAdjustmentRequestsTable.id, id));
  if (!request) { res.status(404).json({ error: "Request not found" }); return; }
  const [item] = await db.select({ department: inventoryItemsTable.department }).from(inventoryItemsTable).where(eq(inventoryItemsTable.id, request.inventoryItemId));
  if (item && !(await deptAllowed(req, res, "stock", item.department, "approve"))) return;
  const note = typeof req.body?.note === "string" ? req.body.note.trim() : "";
  const updated = await db.update(inventoryAdjustmentRequestsTable)
    .set({ status: "rejected", resolvedBy: req.user?.username ?? "admin", resolvedAt: new Date(), resolutionNote: note || null })
    .where(and(eq(inventoryAdjustmentRequestsTable.id, id), eq(inventoryAdjustmentRequestsTable.status, "pending")))
    .returning();
  if (updated.length === 0) { res.status(400).json({ error: "This request was already handled." }); return; }
  logActivity(req, { page: item ? `stock_${deptOf(item.department)}` : undefined, action: "approve", what: `Rejected stock request #${id} (${signed(request.quantity)}, asked by ${request.requestedBy})${note ? `: ${note}` : ""}`, refType: "stock_request", refId: id });
  res.json({ success: true });
});

router.get("/inventory/components", authenticate, async (_req, res): Promise<void> => {
  const rows = await db
    .select({
      parentItemId: ingredientComponentsTable.parentItemId,
      childItemId: ingredientComponentsTable.childItemId,
      quantity: ingredientComponentsTable.quantity,
      childName: inventoryItemsTable.name,
      childUnit: inventoryItemsTable.unit,
    })
    .from(ingredientComponentsTable)
    .innerJoin(inventoryItemsTable, eq(ingredientComponentsTable.childItemId, inventoryItemsTable.id));
  res.json(rows);
});

router.put("/inventory/:id/components", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const [parent] = await db.select().from(inventoryItemsTable).where(eq(inventoryItemsTable.id, id));
  if (!parent) { res.status(404).json({ error: "Item not found" }); return; }
  if (!(await deptAllowed(req, res, "ingredients", parent.department))) return;

  const batchYield = parseFloat(String(req.body.batchYield ?? 1));
  const components: { childItemId: number; quantity: number }[] = Array.isArray(req.body.components) ? req.body.components : [];
  if (!(batchYield > 0)) { res.status(400).json({ error: "The amount this recipe makes must be above 0." }); return; }
  for (const c of components) {
    if (!Number.isInteger(c.childItemId) || !(Number(c.quantity) > 0)) { res.status(400).json({ error: "Each component needs an ingredient and a quantity above 0." }); return; }
    if (c.childItemId === id) { res.status(400).json({ error: "An ingredient cannot contain itself." }); return; }
  }
  if (new Set(components.map(c => c.childItemId)).size !== components.length) { res.status(400).json({ error: "The same ingredient is listed twice." }); return; }

  // Block loops: a child may not lead back to this ingredient through its own components.
  const allLinks = await db.select().from(ingredientComponentsTable);
  const graph = new Map<number, number[]>();
  for (const l of allLinks) {
    if (l.parentItemId === id) continue;
    graph.set(l.parentItemId, [...(graph.get(l.parentItemId) ?? []), l.childItemId]);
  }
  const reaches = (from: number, target: number, seen = new Set<number>()): boolean => {
    if (from === target) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    return (graph.get(from) ?? []).some(n => reaches(n, target, seen));
  };
  if (components.some(c => reaches(c.childItemId, id))) {
    res.status(400).json({ error: "That would create a loop: an ingredient cannot contain itself, even indirectly." });
    return;
  }

  // Calories per unit = sum of component calories / amount the recipe makes
  let caloriesPerUnit: string | null = parent.caloriesPerUnit;
  if (components.length > 0) {
    const everyItem = await db.select().from(inventoryItemsTable);
    const byId = new Map(everyItem.map(i => [i.id, i]));
    const total = components.reduce((s, c) => s + parseFloat(String(byId.get(c.childItemId)?.caloriesPerUnit ?? 0)) * Number(c.quantity), 0);
    if (total > 0) caloriesPerUnit = String(total / batchYield);
  }

  // Build 16: a recipe makes the item made in-house; removing the recipe leaves the mark (cleared by hand on Suppliers)
  const updated = await db.transaction(async (tx) => {
    await tx.delete(ingredientComponentsTable).where(eq(ingredientComponentsTable.parentItemId, id));
    for (const c of components) {
      await tx.insert(ingredientComponentsTable).values({ parentItemId: id, childItemId: c.childItemId, quantity: String(c.quantity) });
    }
    const [row] = await tx.update(inventoryItemsTable)
      .set({ batchYield: String(batchYield), caloriesPerUnit, ...(components.length > 0 ? { madeInHouse: true, boughtWithoutBill: false } : {}) })
      .where(eq(inventoryItemsTable.id, id))
      .returning();
    return row;
  });
  logActivity(req, { page: `ingredients_${deptOf(parent.department)}`, what: components.length ? `Set the recipe of ${plain(parent.name)}: ${components.length} component${components.length === 1 ? "" : "s"}, makes ${qty(batchYield, parent.unit)}` : `Removed the recipe of ${plain(parent.name)}`, refType: "ingredient", refId: id });
  res.json(updated);
});

// Build 16: made in-house (needs no supplier) or bought from suppliers. Same department rule and access as the recipe.
router.patch("/inventory/:id/made-in-house", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const value = req.body?.value;
  if (typeof value !== "boolean") { res.status(400).json({ error: "Say whether the item is made in-house (true or false)." }); return; }
  const [item] = await db.select().from(inventoryItemsTable).where(eq(inventoryItemsTable.id, id));
  if (!item) { res.status(404).json({ error: "Item not found" }); return; }
  if (!(await deptAllowed(req, res, "ingredients", item.department))) return;
  if (!value) {
    const [part] = await db.select({ n: sql<number>`count(*)::int` }).from(ingredientComponentsTable).where(eq(ingredientComponentsTable.parentItemId, id));
    if (part.n > 0) { res.status(400).json({ error: `${plain(item.name)} is made from other ingredients. Remove its recipe first, then mark it as bought.` }); return; }
  }
  const [updated] = await db.update(inventoryItemsTable).set({ madeInHouse: value, ...(value ? { boughtWithoutBill: false } : {}) }).where(eq(inventoryItemsTable.id, id)).returning();
  if (item.madeInHouse !== value) logActivity(req, { page: `ingredients_${deptOf(item.department)}`, what: value ? `Marked ${plain(item.name)} as made in-house` : `Marked ${plain(item.name)} as bought from suppliers`, refType: "ingredient", refId: id });
  res.json(updated);
});

// Build 20: where it comes from, for the Suppliers page (bought from suppliers / bought without a bill / made in-house). Same rule
// and access as "made in-house": never away from made in-house while it has a recipe.
router.patch("/inventory/:id/source", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const [item] = await db.select().from(inventoryItemsTable).where(eq(inventoryItemsTable.id, id));
  if (!item) { res.status(404).json({ error: "Item not found" }); return; }
  if (!(await deptAllowed(req, res, "ingredients", item.department))) return;
  const source = await sourceOf(req.body ?? {}, id);
  if (!source) { res.status(400).json({ error: "Choose where it comes from: bought from suppliers, bought without a bill, or made in-house." }); return; }
  if ("error" in source) { res.status(400).json({ error: source.error }); return; }
  const [updated] = await db.update(inventoryItemsTable).set(source).where(eq(inventoryItemsTable.id, id)).returning();
  if (sourceWord(item) !== sourceWord(updated)) logActivity(req, { page: `ingredients_${deptOf(item.department)}`, what: `Marked ${plain(item.name)} as ${sourceWord(updated)}`, refType: "ingredient", refId: id });
  res.json(updated);
});

router.use(expensesRouter);
router.use(opcostingRouter);
router.use(accountsRouter);
router.use(cashRouter);
router.use(ledgersRouter);

export default router;
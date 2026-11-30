import { Router } from "express";
import { db, menuCategoriesTable, menuItemsTable, recipesTable, inventoryItemsTable, menuChangelogsTable } from "@workspace/db";
import { eq, and, desc, sql } from "drizzle-orm";
import { authenticate, requireAdmin, type AuthRequest } from "../middlewares/auth";
import { menuItemCosting } from "../lib/costing";
import { menuItemOperating } from "../lib/opcosting";
import { menuCategoriesTable as gapCategoriesTable, recipesTable as gapRecipesTable } from "@workspace/db";
import type { Response } from "express";
// audit 2026-11-29: the Menu page is for the admin and supervisors; the API now says the same (any login could change
// prices before). Marking an item available or sold out stays open to every role (the Inventory page does it).
const MENU_ROLES = ["admin", "supervisor"];
const menuWriter = (req: AuthRequest, res: Response) => { if (MENU_ROLES.includes(req.user?.role ?? "")) return true; res.status(403).json({ error: "Only the admin or a supervisor can change the menu." }); return false; };
const money = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n >= 0 && n < 10000000 ? n : null; };
const used = async (q: any) => Number(((await db.execute(q)) as any).rows[0]?.n ?? 0) > 0;


const router = Router();

// ─── Categories ───────────────────────────────────────────────────────────────

router.get("/menu-categories", authenticate, async (_req, res): Promise<void> => {
  const cats = await db.select().from(menuCategoriesTable).orderBy(menuCategoriesTable.displayOrder);
  res.json(cats);
});

router.post("/menu-categories", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!menuWriter(req, res)) return;
  const name = typeof req.body?.name === "string" ? req.body.name.trim().slice(0, 80) : "", displayOrder = req.body?.displayOrder;
  if (!name) { res.status(400).json({ error: "Name required" }); return; }
  if (displayOrder !== undefined && !Number.isInteger(Number(displayOrder))) { res.status(400).json({ error: "The display order is a whole number." }); return; }
  const [cat] = await db.insert(menuCategoriesTable).values({ name, displayOrder: displayOrder === undefined ? 0 : Number(displayOrder) }).returning();
  await db.insert(menuChangelogsTable).values({ categoryId: cat.id, action: "category_created", newValue: name, changedBy: req.user?.username ?? "admin" });
  res.status(201).json(cat);
});

router.patch("/menu-categories/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  if (!menuWriter(req, res)) return;
  const name = typeof req.body?.name === "string" ? req.body.name.trim().slice(0, 80) : "", displayOrder = req.body?.displayOrder;
  if (!name && displayOrder === undefined) { res.status(400).json({ error: "Send a name or a display order." }); return; }
  if (displayOrder !== undefined && !Number.isInteger(Number(displayOrder))) { res.status(400).json({ error: "The display order is a whole number." }); return; }
  const [cat] = await db.update(menuCategoriesTable).set({ ...(name && { name }), ...(displayOrder !== undefined && { displayOrder: Number(displayOrder) }) }).where(eq(menuCategoriesTable.id, id)).returning();
  if (!cat) { res.status(404).json({ error: "Category not found" }); return; }
  await db.insert(menuChangelogsTable).values({ categoryId: id, action: "category_updated", newValue: name, changedBy: req.user?.username ?? "admin" });
  res.json(cat);
});

router.delete("/menu-categories/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  if (!menuWriter(req, res)) return;
  const [cat] = await db.select().from(menuCategoriesTable).where(eq(menuCategoriesTable.id, id));
  // a category with items keeps them in Food or Beverage for posting: it is not deleted while it has any
  if (await used(sql`SELECT count(*) AS n FROM menu_items WHERE category_id = ${id}`)) { res.status(400).json({ error: "This category still has menu items: move them first." }); return; }
  if (cat) await db.insert(menuChangelogsTable).values({ categoryId: id, action: "category_deleted", oldValue: cat.name, changedBy: req.user?.username ?? "admin" });
  await db.delete(menuCategoriesTable).where(eq(menuCategoriesTable.id, id));
  res.sendStatus(204);
});

// ─── Menu Items ────────────────────────────────────────────────────────────────

router.get("/menu-items", authenticate, async (req, res): Promise<void> => {
  const { categoryId, available } = req.query;
  const items = await db
    .select({
      id: menuItemsTable.id,
      name: menuItemsTable.name,
      description: menuItemsTable.description,
      price: menuItemsTable.price,
      categoryId: menuItemsTable.categoryId,
      categoryName: menuCategoriesTable.name,
      isAvailable: menuItemsTable.isAvailable,
      isBreakfast: menuItemsTable.isBreakfast,
      imageUrl: menuItemsTable.imageUrl,
      videoUrl: menuItemsTable.videoUrl,
      calories: menuItemsTable.calories,
      createdAt: menuItemsTable.createdAt,
    })
    .from(menuItemsTable)
    .leftJoin(menuCategoriesTable, eq(menuItemsTable.categoryId, menuCategoriesTable.id))
    .where(
      and(
        categoryId ? eq(menuItemsTable.categoryId, parseInt(categoryId as string, 10)) : undefined,
        available === "true" ? eq(menuItemsTable.isAvailable, true) : undefined,
      )
    )
    .orderBy(menuCategoriesTable.displayOrder, menuItemsTable.name);
  res.json(items);
});

router.post("/menu-items", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!menuWriter(req, res)) return;
  const { name, description, price, categoryId, isAvailable, imageUrl, videoUrl, calories, isBreakfast } = req.body;
  if (!name || price === undefined) { res.status(400).json({ error: "Name and price required" }); return; }
  if (typeof name !== "string" || money(price) === null) { res.status(400).json({ error: "Enter a name and a price of 0 or more." }); return; }
  const [item] = await db.insert(menuItemsTable).values({
    name, description: description ?? null, price: String(price),
    categoryId: categoryId ?? null, isAvailable: isAvailable ?? true, isBreakfast: isBreakfast === true,
    imageUrl: imageUrl ?? null, videoUrl: videoUrl ?? null, calories: calories ?? null,
  }).returning();
  await db.insert(menuChangelogsTable).values({ menuItemId: item.id, action: "item_created", newValue: `${name} @ Rs.${price}`, changedBy: req.user?.username ?? "admin" });
  const copyFrom = parseInt(String(req.body.copyRecipesFromId ?? ""), 10);
  if (!Number.isNaN(copyFrom)) {
    const sourceRecipes = await db.select().from(recipesTable).where(eq(recipesTable.menuItemId, copyFrom));
    for (const src of sourceRecipes) {
      await db.insert(recipesTable).values({ menuItemId: item.id, inventoryItemId: src.inventoryItemId, quantityRequired: src.quantityRequired, wasteQuantity: src.wasteQuantity });
    }
  }
  const [cat] = item.categoryId ? await db.select().from(menuCategoriesTable).where(eq(menuCategoriesTable.id, item.categoryId)) : [null];
  res.status(201).json({ ...item, categoryName: cat?.name ?? null });
});

router.get("/menu-items/:id", authenticate, async (req, res): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const [item] = await db
    .select({
      id: menuItemsTable.id,
      name: menuItemsTable.name,
      description: menuItemsTable.description,
      price: menuItemsTable.price,
      categoryId: menuItemsTable.categoryId,
      categoryName: menuCategoriesTable.name,
      isAvailable: menuItemsTable.isAvailable,
      isBreakfast: menuItemsTable.isBreakfast,
      imageUrl: menuItemsTable.imageUrl,
      videoUrl: menuItemsTable.videoUrl,
      calories: menuItemsTable.calories,
      createdAt: menuItemsTable.createdAt,
    })
    .from(menuItemsTable)
    .leftJoin(menuCategoriesTable, eq(menuItemsTable.categoryId, menuCategoriesTable.id))
    .where(eq(menuItemsTable.id, id));
  if (!item) { res.status(404).json({ error: "Menu item not found" }); return; }

  const recipes = await db
    .select({
      menuItemId: recipesTable.menuItemId,
      inventoryItemId: recipesTable.inventoryItemId,
      ingredientName: inventoryItemsTable.name,
      unit: inventoryItemsTable.unit,
      quantityRequired: recipesTable.quantityRequired,
      wasteQuantity: recipesTable.wasteQuantity,
      caloriesPerUnit: inventoryItemsTable.caloriesPerUnit,
    })
    .from(recipesTable)
    .leftJoin(inventoryItemsTable, eq(recipesTable.inventoryItemId, inventoryItemsTable.id))
    .where(eq(recipesTable.menuItemId, id));

  res.json({ ...item, recipes });
});

router.patch("/menu-items/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  // console.log("PATCH menu-items body:", JSON.stringify(req.body));
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const { name, description, price, categoryId, isAvailable, imageUrl, videoUrl, calories, isBreakfast } = req.body;
  const updateData: Record<string, unknown> = {};
  const keys = Object.keys(req.body ?? {});
  if (!keys.length) { res.status(400).json({ error: "Nothing to change." }); return; }
  if (keys.some(k => k !== "isAvailable") && !menuWriter(req, res)) return; // sold out / back on: any role
  if (price !== undefined && money(price) === null) { res.status(400).json({ error: "The price is 0 or more." }); return; }
  for (const [k, v] of [["name", name], ["description", description], ["imageUrl", imageUrl], ["videoUrl", videoUrl]] as const) if (v !== undefined && v !== null && typeof v !== "string") { res.status(400).json({ error: `The ${k} is text.` }); return; }
  if (name !== undefined && !String(name).trim()) { res.status(400).json({ error: "The name cannot be empty." }); return; }
  if (isAvailable !== undefined && typeof isAvailable !== "boolean") { res.status(400).json({ error: "isAvailable is true or false." }); return; }
  if (categoryId !== undefined && categoryId !== null && !Number.isInteger(Number(categoryId))) { res.status(400).json({ error: "Choose a category." }); return; }
  if (isBreakfast !== undefined) updateData.isBreakfast = isBreakfast === true; // hotel guests' included breakfast
  if (name !== undefined) updateData.name = name;
  if (description !== undefined) updateData.description = description;
  if (price !== undefined) updateData.price = String(price);
  if (categoryId !== undefined) updateData.categoryId = categoryId;
  if (isAvailable !== undefined) updateData.isAvailable = isAvailable;
  if (imageUrl !== undefined) updateData.imageUrl = imageUrl;
  if (videoUrl !== undefined) updateData.videoUrl = videoUrl;
  if (calories !== undefined) updateData.calories = calories;
  if (!Object.keys(updateData).length) { res.status(400).json({ error: "Nothing to change." }); return; }

  const [before] = await db.select().from(menuItemsTable).where(eq(menuItemsTable.id, id));
  const [item] = await db.update(menuItemsTable).set(updateData).where(eq(menuItemsTable.id, id)).returning();
  if (!item) { res.status(404).json({ error: "Menu item not found" }); return; }

  // Log the change
  if (isAvailable !== undefined && isAvailable !== before?.isAvailable) {
    await db.insert(menuChangelogsTable).values({ menuItemId: id, action: "availability_changed", fieldChanged: "isAvailable", oldValue: String(before?.isAvailable), newValue: String(isAvailable), changedBy: req.user?.username ?? "admin" });
  } else {
    const changedFields = Object.keys(updateData).join(", ");
    const fmt = (v: unknown) => (v === null || v === undefined || v === "" ? "(empty)" : String(v));
    const catName = async (cid: unknown) => {
      if (cid === null || cid === undefined) return "(none)";
      const [c] = await db.select().from(menuCategoriesTable).where(eq(menuCategoriesTable.id, Number(cid)));
      return c?.name ?? String(cid);
    };
    const labels: Record<string, string> = { categoryId: "category", imageUrl: "image URL", videoUrl: "video URL" };
    for (const [field, newVal] of Object.entries(updateData)) {
      const oldVal = (before as any)?.[field];
      const same = field === "price" ? parseFloat(String(oldVal)) === parseFloat(String(newVal)) : fmt(oldVal) === fmt(newVal);
      if (same) continue;
      let oldDisp = fmt(oldVal);
      let newDisp = fmt(newVal);
      if (field === "categoryId") { oldDisp = await catName(oldVal); newDisp = await catName(newVal); }
      await db.insert(menuChangelogsTable).values({
        menuItemId: id, action: "item_updated", fieldChanged: labels[field] ?? field,
        oldValue: oldDisp.slice(0, 300), newValue: newDisp.slice(0, 300),
        changedBy: req.user?.username ?? "admin",
      });
    }
  }

  const [cat] = item.categoryId ? await db.select().from(menuCategoriesTable).where(eq(menuCategoriesTable.id, item.categoryId)) : [null];
  res.json({ ...item, categoryName: cat?.name ?? null });
});

router.delete("/menu-items/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  if (!menuWriter(req, res)) return;
  const [before] = await db.select().from(menuItemsTable).where(eq(menuItemsTable.id, id));
  // a sold item stays (its bills, costs and Food/Beverage posting point at it): mark it unavailable instead
  if (await used(sql`SELECT count(*) AS n FROM order_items WHERE menu_item_id = ${id}`)) { res.status(400).json({ error: "This item has been sold: mark it unavailable instead of deleting it." }); return; }
  await db.delete(recipesTable).where(eq(recipesTable.menuItemId, id));
  await db.delete(menuItemsTable).where(eq(menuItemsTable.id, id));
  if (before) await db.insert(menuChangelogsTable).values({ menuItemId: id, action: "item_deleted", oldValue: before.name, changedBy: req.user?.username ?? "admin" });
  res.sendStatus(204);
});

// ─── Menu Changelog ────────────────────────────────────────────────────────────

router.get("/menu-changelog", authenticate, async (_req, res): Promise<void> => {
  const joined = await db
    .select({ log: menuChangelogsTable, itemName: menuItemsTable.name })
    .from(menuChangelogsTable)
    .leftJoin(menuItemsTable, eq(menuChangelogsTable.menuItemId, menuItemsTable.id))
    .orderBy(desc(menuChangelogsTable.createdAt))
    .limit(200);
  const logs = joined.map(r => ({ ...r.log, itemName: r.itemName }));
  res.json(logs);
});

// ─── Recipes ──────────────────────────────────────────────────────────────────

router.get("/menu-gaps/no-ingredients", authenticate, async (_req, res): Promise<void> => {
  const items = await db
    .select({ id: menuItemsTable.id, name: menuItemsTable.name, price: menuItemsTable.price, categoryName: gapCategoriesTable.name })
    .from(menuItemsTable)
    .leftJoin(gapCategoriesTable, eq(menuItemsTable.categoryId, gapCategoriesTable.id))
    .orderBy(gapCategoriesTable.displayOrder, menuItemsTable.name);
  const withRecipe = new Set((await db.select({ id: gapRecipesTable.menuItemId }).from(gapRecipesTable)).map(r => r.id));
  res.json(items.filter(i => !withRecipe.has(i.id)).map(i => ({ ...i, price: parseFloat(String(i.price)) })));
});

router.get("/menu-items/:id/costing", authenticate, requireAdmin, async (req, res): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const [item] = await db.select().from(menuItemsTable).where(eq(menuItemsTable.id, id));
  if (!item) { res.status(404).json({ error: "Menu item not found" }); return; }
  const costing = await menuItemCosting(id);
  const price = parseFloat(String(item.price));
  const operating = await menuItemOperating(id, price);
  const actualCost = costing.totalCost + operating.variable + operating.fixed;
  const netProfit = price - actualCost;
  const netMarginPct = price > 0 ? (netProfit / price) * 100 : null;
  res.json({
    price, ...costing, operating, actualCost, netProfit, netMarginPct,
    profit: price - costing.totalCost,
    marginPct: price > 0 ? ((price - costing.totalCost) / price) * 100 : null,
  });
});

router.get("/menu-items/:id/recipes", authenticate, async (req, res): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const recipes = await db
    .select({
      menuItemId: recipesTable.menuItemId,
      inventoryItemId: recipesTable.inventoryItemId,
      ingredientName: inventoryItemsTable.name,
      unit: inventoryItemsTable.unit,
      quantityRequired: recipesTable.quantityRequired,
      wasteQuantity: recipesTable.wasteQuantity,
      caloriesPerUnit: inventoryItemsTable.caloriesPerUnit,
    })
    .from(recipesTable)
    .leftJoin(inventoryItemsTable, eq(recipesTable.inventoryItemId, inventoryItemsTable.id))
    .where(eq(recipesTable.menuItemId, id));
  res.json(recipes);
});

router.post("/menu-items/:id/recipes", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const menuItemId = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  if (!menuWriter(req, res)) return;
  const { inventoryItemId, quantityRequired, wasteQuantity } = req.body;
  if (!inventoryItemId || quantityRequired == null) { res.status(400).json({ error: "inventoryItemId and quantityRequired required" }); return; }
  if (!Number.isInteger(Number(inventoryItemId)) || money(quantityRequired) === null || (wasteQuantity != null && money(wasteQuantity) === null)) { res.status(400).json({ error: "Choose the ingredient and a quantity of 0 or more." }); return; }
  const [recipe] = await db.insert(recipesTable).values({
    menuItemId, inventoryItemId, quantityRequired: String(quantityRequired), wasteQuantity: String(wasteQuantity ?? 0),
  }).onConflictDoUpdate({ target: [recipesTable.menuItemId, recipesTable.inventoryItemId], set: { quantityRequired: String(quantityRequired), wasteQuantity: String(wasteQuantity ?? 0) } }).returning();
  const [inv] = await db.select().from(inventoryItemsTable).where(eq(inventoryItemsTable.id, inventoryItemId));
  res.status(201).json({ ...recipe, ingredientName: inv?.name ?? "", unit: inv?.unit ?? "", caloriesPerUnit: inv?.caloriesPerUnit ?? null });
});

router.patch("/menu-items/:id/recipes/:ingredientId", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const menuItemId = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const ingredientId = parseInt(Array.isArray(req.params.ingredientId) ? req.params.ingredientId[0] : req.params.ingredientId, 10);
  if (!menuWriter(req, res)) return;
  const { quantityRequired } = req.body ?? {};
  if (money(quantityRequired) === null) { res.status(400).json({ error: "The quantity is 0 or more." }); return; }
  const [recipe] = await db.update(recipesTable)
    .set({ quantityRequired: String(quantityRequired) })
    .where(and(eq(recipesTable.menuItemId, menuItemId), eq(recipesTable.inventoryItemId, ingredientId)))
    .returning();
  if (!recipe) { res.status(404).json({ error: "Recipe not found" }); return; }
  const [inv] = await db.select().from(inventoryItemsTable).where(eq(inventoryItemsTable.id, ingredientId));
  res.json({ ...recipe, ingredientName: inv?.name ?? "", unit: inv?.unit ?? "", caloriesPerUnit: inv?.caloriesPerUnit ?? null });
});

router.delete("/menu-items/:id/recipes/:ingredientId", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!menuWriter(req, res)) return;
  const menuItemId = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const ingredientId = parseInt(Array.isArray(req.params.ingredientId) ? req.params.ingredientId[0] : req.params.ingredientId, 10);
  await db.delete(recipesTable).where(and(eq(recipesTable.menuItemId, menuItemId), eq(recipesTable.inventoryItemId, ingredientId)));
  res.sendStatus(204);
});

export default router;

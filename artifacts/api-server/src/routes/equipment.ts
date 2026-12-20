import { Router } from "express";
import { db, equipmentItemsTable, equipmentLogsTable } from "@workspace/db";
import { eq, desc, and, sql } from "drizzle-orm";
import { authenticate, deptAllowed, scopeOf, type AuthRequest } from "../middlewares/auth";
import { deptSql } from "../lib/access";
import type { Response } from "express";
import { logActivity, plain } from "../lib/activity";
import { deptOf } from "../lib/access";

const router = Router();

function withDeptPrefix(name: string, department: string): string {
  const prefix = department === "kitchen" ? "K " : "D ";
  const stripped = name.replace(/^[KD]\s+/, "");
  return prefix + stripped;
}

router.get("/equipment", authenticate, async (req: AuthRequest, res): Promise<void> => {
  const { department } = req.query;
  const items = await db.select().from(equipmentItemsTable).where(and(department ? eq(equipmentItemsTable.department, department as string) : undefined, deptSql(equipmentItemsTable.department, await scopeOf(req))))
    .orderBy(equipmentItemsTable.name);
  res.json(items);
});

router.post("/equipment", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const { name, description, purchaseDate, quantity, unitPrice, condition, notes, department } = req.body;
  if (!name || !department) { res.status(400).json({ error: "Name and department required" }); return; }
  if (!(await deptAllowed(req, res, "ingredients", department))) return;

  const qty = quantity != null ? parseInt(quantity, 10) : 1;
  const unitP = unitPrice != null ? parseFloat(unitPrice) : null;
  const totalPrice = unitP != null ? qty * unitP : null;

  const [item] = await db.insert(equipmentItemsTable).values({
    name: withDeptPrefix(name, department), description: description ?? null,
    purchaseDate: purchaseDate ?? null,
    quantity: qty,
    unitPrice: unitP != null ? String(unitP) : null,
    purchasePrice: totalPrice != null ? String(totalPrice) : null,
    condition: condition ?? "good",
    notes: notes ?? null,
    department,
  }).returning();

  await db.insert(equipmentLogsTable).values({
    equipmentItemId: item.id, action: "added",
    notes: `Equipment added to inventory (qty: ${qty})`,
    equipmentName: item.name, department: item.department, quantityBefore: 0, quantityAfter: qty,
    changedBy: req.user?.username ?? "admin",
  });
  logActivity(req, { page: `ingredients_${deptOf(department)}`, what: `Added equipment ${plain(item.name)} (quantity ${qty})`, refType: "equipment", refId: item.id });
  res.status(201).json(item);
});

router.patch("/equipment/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const [existing] = await db.select().from(equipmentItemsTable).where(eq(equipmentItemsTable.id, id));
  if (!existing) { res.status(404).json({ error: "Equipment not found" }); return; }
  if (!(await deptAllowed(req, res, "ingredients", existing.department))) return;

  const { name, description, purchaseDate, quantity, unitPrice, condition, notes } = req.body;
  const updateData: Record<string, unknown> = {};
  if (name !== undefined) updateData.name = withDeptPrefix(name, existing.department);
  if (description !== undefined) updateData.description = description;
  if (purchaseDate !== undefined) updateData.purchaseDate = purchaseDate;
  if (condition !== undefined) updateData.condition = condition;
  if (notes !== undefined) updateData.notes = notes;

  const newQty = quantity !== undefined ? parseInt(quantity, 10) : (existing.quantity ?? 1);
  const newUnitPrice = unitPrice !== undefined ? (unitPrice != null ? parseFloat(unitPrice) : null) : (existing.unitPrice != null ? parseFloat(String(existing.unitPrice)) : null);

  if (quantity !== undefined) updateData.quantity = newQty;
  if (unitPrice !== undefined) updateData.unitPrice = newUnitPrice != null ? String(newUnitPrice) : null;
  if (quantity !== undefined || unitPrice !== undefined) {
    updateData.purchasePrice = newUnitPrice != null ? String(newQty * newUnitPrice) : null;
  }

  const [item] = await db.update(equipmentItemsTable).set(updateData).where(eq(equipmentItemsTable.id, id)).returning();

  const beforeQty = existing.quantity ?? 1;
  const afterQty = item.quantity ?? 1;
  const changes: string[] = [];
  if (afterQty !== beforeQty) changes.push(`quantity ${beforeQty} → ${afterQty}`);
  if (item.name !== existing.name) changes.push(`name "${existing.name}" → "${item.name}"`);
  if (item.condition !== existing.condition) changes.push(`condition ${existing.condition} → ${item.condition}`);
  if (parseFloat(String(item.unitPrice ?? 0)) !== parseFloat(String(existing.unitPrice ?? 0))) changes.push(`unit price Rs. ${parseFloat(String(existing.unitPrice ?? 0))} → Rs. ${parseFloat(String(item.unitPrice ?? 0))}`);
  if ((item.purchaseDate ?? "") !== (existing.purchaseDate ?? "")) changes.push("purchase date changed");
  if ((item.notes ?? "") !== (existing.notes ?? "") || (item.description ?? "") !== (existing.description ?? "")) changes.push("notes changed");
  const changeAction = afterQty > beforeQty ? "restocked" : afterQty < beforeQty ? "reduced" : "updated";
  const changeNotes = changes.length ? changes.join("; ") : "Saved with no changes";

  await db.insert(equipmentLogsTable).values({
    equipmentItemId: id, action: changeAction,
    equipmentName: item.name, department: item.department, quantityBefore: beforeQty, quantityAfter: afterQty,
    notes: changeNotes,
    changedBy: req.user?.username ?? "admin",
  });
  logActivity(req, { page: `ingredients_${deptOf(item.department)}`, refType: "equipment", refId: id,
    what: changes.length ? `Changed equipment ${plain(item.name)}: ${changes.join(", ").replace(/ → /g, " to ").replace(/"([KD] )?/g, "")}` : `Saved equipment ${plain(item.name)} with no changes` });
  res.json(item);
});

// Build 11: the ingredients page's Delete, for the item's department (only the admin by default)
router.delete("/equipment/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const [item] = await db.select().from(equipmentItemsTable).where(eq(equipmentItemsTable.id, id));
  if (!item) { res.status(404).json({ error: "Equipment not found" }); return; }
  if (!(await deptAllowed(req, res, "ingredients", item.department, "delete"))) return;
  await db.insert(equipmentLogsTable).values({
    equipmentItemId: id, action: "removed",
    notes: `${item.name} removed from inventory`,
    equipmentName: item.name, department: item.department, quantityBefore: item.quantity ?? 1, quantityAfter: null,
    changedBy: req.user?.username ?? "admin",
  });
  await db.delete(equipmentItemsTable).where(eq(equipmentItemsTable.id, id));
  logActivity(req, { page: `ingredients_${deptOf(item.department)}`, what: `Deleted equipment ${plain(item.name)}`, refType: "equipment", refId: id });
  res.sendStatus(204);
});

router.get("/equipment/logs", authenticate, async (req: AuthRequest, res): Promise<void> => {
  const { equipmentItemId, department } = req.query;
  const conditions = [];
  if (equipmentItemId) conditions.push(eq(equipmentLogsTable.equipmentItemId, parseInt(equipmentItemId as string, 10)));
  if (department) conditions.push(sql`COALESCE(${equipmentLogsTable.department}, ${equipmentItemsTable.department}) = ${department as string}`);
  const scoped = deptSql(sql`COALESCE(${equipmentLogsTable.department}, ${equipmentItemsTable.department})`, await scopeOf(req));
  if (scoped) conditions.push(scoped);

  const logs = await db
    .select({
      id: equipmentLogsTable.id,
      equipmentItemId: equipmentLogsTable.equipmentItemId,
      equipmentName: sql<string>`COALESCE(${equipmentLogsTable.equipmentName}, ${equipmentItemsTable.name})`,
      department: sql<string>`COALESCE(${equipmentLogsTable.department}, ${equipmentItemsTable.department})`,
      quantityBefore: equipmentLogsTable.quantityBefore,
      quantityAfter: equipmentLogsTable.quantityAfter,
      action: equipmentLogsTable.action,
      notes: equipmentLogsTable.notes,
      cost: equipmentLogsTable.cost,
      changedBy: equipmentLogsTable.changedBy,
      createdAt: equipmentLogsTable.createdAt,
    })
    .from(equipmentLogsTable)
    .leftJoin(equipmentItemsTable, eq(equipmentLogsTable.equipmentItemId, equipmentItemsTable.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(equipmentLogsTable.createdAt))
    .limit(500);
  res.json(logs);
});

router.post("/equipment/:id/log", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const [existing] = await db.select().from(equipmentItemsTable).where(eq(equipmentItemsTable.id, id));
  if (!existing) { res.status(404).json({ error: "Equipment not found" }); return; }
  if (!(await deptAllowed(req, res, "ingredients", existing.department))) return;
  const { action, notes, cost } = req.body;
  if (!action) { res.status(400).json({ error: "action required" }); return; }
  const [log] = await db.insert(equipmentLogsTable).values({
    equipmentItemId: id, action, notes: notes ?? null,
    equipmentName: existing.name, department: existing.department,
    cost: cost != null ? String(cost) : null,
    changedBy: req.user?.username ?? "staff",
  }).returning();
  logActivity(req, { page: `ingredients_${deptOf(existing.department)}`, what: `Noted on equipment ${plain(existing.name)}: ${action}${notes ? ` (${notes})` : ""}`, refType: "equipment", refId: id });
  res.status(201).json(log);
});

export default router;
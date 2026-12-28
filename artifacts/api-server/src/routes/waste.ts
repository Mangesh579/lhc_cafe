import { Router } from "express";
import { lockGuard } from "../lib/periodLock";
import { nepalDay } from "../lib/ledgerData";
import { db, wasteLogsTable, inventoryItemsTable, menuItemsTable, inventoryLogsTable, equipmentItemsTable, equipmentLogsTable } from "@workspace/db";
import { eq, desc, and } from "drizzle-orm";
import { authenticate, deptAllowed, scopeOf, type AuthRequest } from "../middlewares/auth";
import { deptSql } from "../lib/access";
import type { Response } from "express";
import { logActivity, plain, qty } from "../lib/activity";
import { deptOf } from "../lib/access";

const router = Router();

router.get("/waste", authenticate, async (req: AuthRequest, res): Promise<void> => {
  const { department, limit, offset, all } = req.query;
  // small-hardening-2: ?limit=&offset= is one page of the Waste Log (Load more), ?all=1 everything (the exports); with neither,
  // the newest 200, as before, for older builds
  const l = limit === undefined ? 200 : Number(limit), o = offset === undefined ? 0 : Number(offset);
  if (!Number.isInteger(l) || l < 1 || l > 1000 || !Number.isInteger(o) || o < 0) { res.status(400).json({ error: "limit must be 1 to 1000 and offset 0 or more" }); return; }
  const q = db.select().from(wasteLogsTable).where(and(department ? eq(wasteLogsTable.department, department as string) : undefined, deptSql(wasteLogsTable.department, await scopeOf(req))))
    .orderBy(desc(wasteLogsTable.createdAt), desc(wasteLogsTable.id)).$dynamic();
  res.json(all === "1" ? await q : await q.limit(l).offset(o));
});

router.post("/waste", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const { inventoryItemId, menuItemId, equipmentItemId, itemName, quantity, unit, reason, wasteValue, department } = req.body;
  if (!itemName || !quantity || !unit || !reason || !department) {
    res.status(400).json({ error: "itemName, quantity, unit, reason, and department are required" });
    return;
  }
  if (!(await lockGuard(res, nepalDay(new Date()), "This waste entry"))) return; // dated now; only a closed month can lock today
  if (!(await deptAllowed(req, res, "ingredients", department))) return;

  let computedWasteValue = wasteValue != null ? parseFloat(String(wasteValue)) : 0;

  if (equipmentItemId) {
    const [eqItem] = await db.select().from(equipmentItemsTable).where(eq(equipmentItemsTable.id, equipmentItemId));
    if (eqItem) {
      const qtyWasted = parseFloat(String(quantity));
      const unitPrice = eqItem.unitPrice != null ? parseFloat(String(eqItem.unitPrice)) : 0;

      if (!wasteValue || parseFloat(String(wasteValue)) === 0) {
        computedWasteValue = unitPrice * qtyWasted;
      }

      const currentQty = eqItem.quantity ?? 1;
      const newQty = currentQty - qtyWasted;
      const newTotalPrice = unitPrice * newQty;

      await db.update(equipmentItemsTable)
        .set({ quantity: newQty, purchasePrice: String(newTotalPrice) })
        .where(eq(equipmentItemsTable.id, equipmentItemId));

      await db.insert(equipmentLogsTable).values({
        equipmentItemId,
        action: "damaged",
        equipmentName: eqItem.name, department: eqItem.department, quantityBefore: currentQty, quantityAfter: newQty,
        notes: `${qtyWasted} unit(s) lost to waste: ${reason}`,
        cost: String(computedWasteValue),
        changedBy: req.user?.username ?? "staff",
      });
    }
  }

  const [log] = await db.insert(wasteLogsTable).values({
    inventoryItemId: inventoryItemId ?? null,
    menuItemId: menuItemId ?? null,
    equipmentItemId: equipmentItemId ?? null,
    itemName,
    quantity: String(quantity),
    unit,
    reason,
    wasteValue: String(computedWasteValue),
    department,
    changedBy: req.user?.username ?? "staff",
  }).returning();

  if (inventoryItemId) {
    const [inv] = await db.select().from(inventoryItemsTable).where(eq(inventoryItemsTable.id, inventoryItemId));
    if (inv) {
      const stockBefore = parseFloat(String(inv.currentStock));
      const stockAfter = stockBefore - parseFloat(String(quantity));
      await db.update(inventoryItemsTable).set({ currentStock: String(stockAfter) }).where(eq(inventoryItemsTable.id, inventoryItemId));
      await db.insert(inventoryLogsTable).values({
        inventoryItemId: inventoryItemId, changeAmount: String(-parseFloat(String(quantity))),
        stockBefore: String(stockBefore), stockAfter: String(stockAfter),
        reason: `Waste: ${reason}`,
        changedBy: req.user?.username ?? "staff", movementType: "waste",
      });
    }
  }

  logActivity(req, { page: `ingredients_${deptOf(department)}`, what: `Logged waste: ${qty(quantity, unit)} of ${plain(itemName)} (${reason})`, refType: "waste", refId: log.id });
  res.status(201).json(log);
});

// Build 11: the ingredients page's Delete, for the entry's department (only the admin by default)
router.delete("/waste/:id", authenticate, async (req: AuthRequest, res): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const [existing] = await db.select().from(wasteLogsTable).where(eq(wasteLogsTable.id, id));
  if (!existing) { res.status(404).json({ error: "Waste log not found" }); return; }
  if (!(await deptAllowed(req, res, "ingredients", existing.department, "delete"))) return;
  if (!(await lockGuard(res, nepalDay(new Date(existing.createdAt)), "This waste entry"))) return;
  // Build 20: trimming waste recorded with a purchase goes with its bill (stock was never reduced for it)
  if (existing.kind === "received") {
    res.status(400).json({ error: "This is trimming waste recorded when a purchase was received. It goes with its bill: void the bill (or make a return) instead." });
    return;
  }
  if (existing.orderId != null) {
    res.status(400).json({ error: `This entry was created automatically by order #${existing.orderId}. Cancel that order to reverse it.` });
    return;
  }

  const admin = req.user?.username ?? "admin";
  let done = false as boolean;
  await db.transaction(async (tx) => {
    const removed = await tx.delete(wasteLogsTable).where(eq(wasteLogsTable.id, id)).returning();
    if (removed.length === 0) return;

    if (existing.inventoryItemId) {
      const [inv] = await tx.select().from(inventoryItemsTable).where(eq(inventoryItemsTable.id, existing.inventoryItemId));
      if (inv) {
        const qty = parseFloat(String(existing.quantity));
        const stockBefore = parseFloat(String(inv.currentStock));
        const stockAfter = stockBefore + qty;
        await tx.update(inventoryItemsTable).set({ currentStock: String(stockAfter) }).where(eq(inventoryItemsTable.id, inv.id));
        await tx.insert(inventoryLogsTable).values({
          inventoryItemId: inv.id,
          changeAmount: String(qty),
          stockBefore: String(stockBefore),
          stockAfter: String(stockAfter),
          reason: `Waste entry deleted — stock restored (${existing.itemName}: ${existing.reason})`,
          changedBy: admin, movementType: "waste",
        });
      }
    }

    if (existing.equipmentItemId) {
      const [eqItem] = await tx.select().from(equipmentItemsTable).where(eq(equipmentItemsTable.id, existing.equipmentItemId));
      if (eqItem) {
        const qty = parseFloat(String(existing.quantity));
        const unitPrice = eqItem.unitPrice != null ? parseFloat(String(eqItem.unitPrice)) : 0;
        const newQty = (eqItem.quantity ?? 0) + qty;
        await tx.update(equipmentItemsTable).set({ quantity: newQty, purchasePrice: String(unitPrice * newQty) }).where(eq(equipmentItemsTable.id, eqItem.id));
        await tx.insert(equipmentLogsTable).values({
          equipmentItemId: eqItem.id,
          action: "restored",
          equipmentName: eqItem.name, department: eqItem.department, quantityBefore: eqItem.quantity ?? 0, quantityAfter: newQty,
          notes: `${qty} unit(s) restored — waste entry deleted (${existing.reason})`,
          changedBy: admin,
        });
      }
    }
    done = true;
  });
  if (!done) { res.status(404).json({ error: "This entry was already deleted." }); return; }
  logActivity(req, { page: `ingredients_${deptOf(existing.department)}`, what: `Deleted the waste entry of ${qty(existing.quantity, existing.unit)} ${plain(existing.itemName)} (${existing.reason}); the stock went back`, refType: "waste", refId: id });
  res.sendStatus(204);
});

router.get("/waste/monthly-report", authenticate, async (req: AuthRequest, res): Promise<void> => {
  const { department } = req.query;
  const logs = await db.select().from(wasteLogsTable).where(and(department ? eq(wasteLogsTable.department, department as string) : undefined, deptSql(wasteLogsTable.department, await scopeOf(req))))
    .orderBy(desc(wasteLogsTable.createdAt));

  // Build 20: trimming waste when received is its own figure (receivedValue): it is already in the cost of the purchase, so it is
  // not added to the waste total; a voided bill's rows are left out
  const byMonth: Record<string, { totalValue: number; count: number; byReason: Record<string, number>; receivedValue: number; receivedCount: number }> = {};
  logs.forEach(log => {
    const monthKey = new Date(log.createdAt).toISOString().slice(0, 7);
    if (!byMonth[monthKey]) byMonth[monthKey] = { totalValue: 0, count: 0, byReason: {}, receivedValue: 0, receivedCount: 0 };
    const value = parseFloat(String(log.wasteValue ?? 0));
    if (log.kind === "received") {
      if (!log.voidedAt) { byMonth[monthKey].receivedValue += value; byMonth[monthKey].receivedCount += 1; }
      return;
    }
    byMonth[monthKey].totalValue += value;
    byMonth[monthKey].count += 1;
    const reason = log.reason || "Other";
    byMonth[monthKey].byReason[reason] = (byMonth[monthKey].byReason[reason] ?? 0) + value;
  });

  const report = Object.entries(byMonth)
    .map(([month, data]) => ({ month, ...data }))
    .sort((a, b) => b.month.localeCompare(a.month));

  res.json(report);
});

export default router;
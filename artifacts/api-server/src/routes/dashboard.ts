import { Router } from "express";
import { db, ordersTable, menuItemsTable, inventoryItemsTable, loyaltyCustomersTable, orderItemsTable, creditNotesTable, creditNoteItemsTable } from "@workspace/db";
import { eq, gte, lte, and, sql, desc, count, sum, notInArray } from "drizzle-orm";
import { authenticate } from "../middlewares/auth";
import { accountSalesInRange } from "../lib/accountSales";
import { creditNotesBetween, reissuedOrderIds, reducesSales, nepalDay, dayRangeUtc, addDays, paidOrdersBetween, collectionsByDay } from "../lib/ledgerData";

const router = Router();

// Credit-note aware (2026-11-27): an invoice re-issued by Wrong customer is not a second sale, and credit notes reduce sales
// on their own day. Step 8 (owner, answer 6): every day here is the Nepal day (UTC+5:45), not the server's calendar day.
const dayStr = (d: Date) => nepalDay(d);
async function notReissued() {
  const ids = [...(await reissuedOrderIds())];
  return ids.length ? notInArray(ordersTable.id, ids) : undefined;
}
async function creditNotesTotal(from: Date, to: Date) {
  return (await creditNotesBetween(dayStr(from), dayStr(to))).filter(reducesSales).reduce((s, n) => s + n.total, 0);
}

// audit 2026-11-29: today's sales, orders and the week come from the paid bills of each Nepal day (the Collections
// arithmetic, as the ledgers and the Owner page use: split bills per mode, credit notes off, re-issues once). Counting
// orders with the kitchen status "completed" left out every bill paid at the till while its order was still open.
async function salesByNepalDay(fromDay: string, toDay: string) {
  const orders = await paidOrdersBetween(dayRangeUtc(fromDay).from, dayRangeUtc(toDay).to);
  const rows = collectionsByDay(orders, [], { notes: await creditNotesBetween(fromDay, toDay), reissued: await reissuedOrderIds() });
  return new Map(rows.map(r => [r.day, r]));
}

router.get("/dashboard/stats", authenticate, async (_req, res): Promise<void> => {
  const nd = nepalDay(new Date());
  const byDay = await salesByNepalDay(addDays(nd, -7), nd);
  const t = byDay.get(nd);
  const todaySales = t?.netSales ?? 0, todayOrders = t?.orders ?? 0;
  const week = [...byDay.values()];
  const weekSales = Math.round(week.reduce((s, r) => s + r.netSales, 0) * 100) / 100;

  const [pendingCount] = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(ordersTable)
    .where(sql`${ordersTable.orderStatus} IN ('pending', 'preparing', 'ready')`);
  const [menuCount] = await db.select({ count: sql<number>`COUNT(*)` }).from(menuItemsTable).where(sql`${menuItemsTable.retiredAt} IS NULL`);
  const [loyaltyCount] = await db.select({ count: sql<number>`COUNT(*)` }).from(loyaltyCustomersTable);
  const allInventory = await db.select().from(inventoryItemsTable);
  const lowStockCount = allInventory.filter(i => !i.archivedAt && i.minStockLevel && parseFloat(String(i.currentStock)) < parseFloat(String(i.minStockLevel))).length;

  res.json({
    todaySales,
    todayOrders,
    pendingOrders: Number(pendingCount?.count ?? 0),
    lowStockCount,
    totalMenuItems: Number(menuCount?.count ?? 0),
    activeCustomers: Number(loyaltyCount?.count ?? 0),
    weekSales,
    todayCreditNotes: t?.creditNotes ?? 0, weekCreditNotes: Math.round(week.reduce((s, r) => s + r.creditNotes, 0) * 100) / 100,
    avgOrderValue: todayOrders > 0 ? todaySales / todayOrders : 0,
  });
});

router.get("/dashboard/activity", authenticate, async (req, res): Promise<void> => {
  const limitNum = req.query.limit ? parseInt(req.query.limit as string, 10) : 20;

  // Get recent orders as activity
  const recentOrders = await db
    .select({
      id: ordersTable.id,
      totalAmount: ordersTable.totalAmount,
      orderStatus: ordersTable.orderStatus,
      createdAt: ordersTable.createdAt,
    })
    .from(ordersTable)
    .orderBy(desc(ordersTable.createdAt))
    .limit(limitNum);

  const activity = recentOrders.map(o => ({
    id: o.id,
    type: "order",
    message: `Order #${o.id} — Rs. ${parseFloat(String(o.totalAmount)).toFixed(2)} — ${o.orderStatus}`,
    createdAt: o.createdAt,
  }));

  res.json(activity);
});

router.get("/dashboard/sales-by-day", authenticate, async (req, res): Promise<void> => {
  const days = Math.min(Math.max(parseInt(String(req.query.days ?? "7"), 10) || 7, 1), 92);
  const nd = nepalDay(new Date());
  const byDay = await salesByNepalDay(addDays(nd, -(days - 1)), nd);
  const results = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = addDays(nd, -i), r = byDay.get(d);
    results.push({ date: d, sales: r?.netSales ?? 0, creditNotes: r?.creditNotes ?? 0, orders: r?.orders ?? 0 });
  }
  res.json(results);
});

router.get("/dashboard/top-items", authenticate, async (req, res): Promise<void> => {
  // small-hardening-2: ?limit= 1 to 200, 50 by default (was a fixed 10)
  const limit = req.query.limit === undefined ? 50 : Number(req.query.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) { res.status(400).json({ error: "limit must be 1 to 200" }); return; }
  const reissued = [...(await reissuedOrderIds())];
  const topItems = await db
    .select({
      menuItemId: orderItemsTable.menuItemId,
      // 031: a retired item keeps its sales, labelled with the item that replaced it
      name: sql<string>`${menuItemsTable.name} || CASE WHEN ${menuItemsTable.retiredAt} IS NULL THEN '' ELSE ' (retired, now ' || COALESCE((SELECT r.name FROM menu_items r WHERE r.id = ${menuItemsTable.replacedById}), '?') || ')' END`,
      totalSold: sql<number>`SUM(${orderItemsTable.quantity})`,
      totalRevenue: sql<number>`SUM(CAST(${orderItemsTable.subtotal} AS NUMERIC))`,
    })
    .from(orderItemsTable)
    .leftJoin(menuItemsTable, eq(orderItemsTable.menuItemId, menuItemsTable.id))
    .where(reissued.length ? notInArray(orderItemsTable.orderId, reissued) : undefined)
    .groupBy(orderItemsTable.menuItemId, menuItemsTable.name, menuItemsTable.retiredAt, menuItemsTable.replacedById);
  // Credited items (item-wise and cancel notes, not reissue) come off the quantity and revenue they were sold for
  const credited = await db.select({
    menuItemId: orderItemsTable.menuItemId,
    qty: sql<number>`SUM(${creditNoteItemsTable.quantity})`,
    amount: sql<number>`SUM(CAST(${creditNoteItemsTable.amount} AS NUMERIC))`,
  }).from(creditNoteItemsTable)
    .innerJoin(creditNotesTable, eq(creditNotesTable.id, creditNoteItemsTable.noteId))
    .innerJoin(orderItemsTable, eq(orderItemsTable.id, creditNoteItemsTable.orderItemId))
    .where(and(eq(creditNotesTable.status, "active"), sql`${creditNotesTable.kind} <> 'reissue'`))
    .groupBy(orderItemsTable.menuItemId);
  const less = new Map(credited.map(c => [c.menuItemId, c]));
  const rows = topItems.map(i => {
    const c = less.get(i.menuItemId);
    return { ...i, totalSold: Number(i.totalSold) - Number(c?.qty ?? 0), totalRevenue: Math.round((Number(i.totalRevenue) - Number(c?.amount ?? 0)) * 100) / 100 };
  });
  res.json(rows.sort((a, b) => b.totalSold - a.totalSold || a.menuItemId - b.menuItemId).slice(0, limit));
});

export default router;

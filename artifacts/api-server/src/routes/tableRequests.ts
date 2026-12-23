import { Router } from "express";
import { logActivity } from "../lib/activity";
import { db, tableRequestsTable, cafeTablesTable } from "@workspace/db";
import { eq, desc, and } from "drizzle-orm";
import { authenticate } from "../middlewares/auth";

const router = Router();

// the pending calls (waiter, bill); also sent with the live signal (fix-speed-2)
export async function pendingTableRequests() {
  return db
    .select({
      id: tableRequestsTable.id,
      tableId: tableRequestsTable.tableId,
      tableNumber: cafeTablesTable.tableNumber,
      tableName: cafeTablesTable.name,
      requestType: tableRequestsTable.requestType,
      status: tableRequestsTable.status,
      createdAt: tableRequestsTable.createdAt,
    })
    .from(tableRequestsTable)
    .leftJoin(cafeTablesTable, eq(tableRequestsTable.tableId, cafeTablesTable.id))
    .where(eq(tableRequestsTable.status, "pending"))
    .orderBy(desc(tableRequestsTable.createdAt));
}

router.get("/table-requests", authenticate, async (_req, res): Promise<void> => {
  res.json(await pendingTableRequests());
});

router.patch("/table-requests/:id/resolve", authenticate, async (req, res): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const [r] = await db.update(tableRequestsTable).set({ status: "resolved", resolvedAt: new Date() }).where(eq(tableRequestsTable.id, id)).returning();
  const [t] = r ? await db.select({ name: cafeTablesTable.name, n: cafeTablesTable.tableNumber }).from(cafeTablesTable).where(eq(cafeTablesTable.id, r.tableId)) : [];
  if (r) logActivity(req, { what: `Answered a ${String(r.requestType).replace(/_/g, " ")} request from table ${t?.name || t?.n || r.tableId}`, refType: "table_request", refId: id });
  res.sendStatus(204);
});

export default router;
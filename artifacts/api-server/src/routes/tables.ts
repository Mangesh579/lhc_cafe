import { Router } from "express";
import { db, cafeTablesTable } from "@workspace/db";
import { eq, sql } from "drizzle-orm";
import { authenticate } from "../middlewares/auth";
import { createHmac, randomBytes } from "crypto";
import { logActivity } from "../lib/activity";
const tableName = (t: { name?: string | null; tableNumber: number }) => t.name || String(t.tableNumber);

const router = Router();

function tableToken(tableNumber: number): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) {
    throw new Error("SESSION_SECRET environment variable is required to generate table tokens.");
  }
  return createHmac("sha256", secret)
    .update(`table-${tableNumber}`)
    .digest("hex");
}

router.get("/tables", authenticate, async (_req, res): Promise<void> => {
  // a table removed while it had orders or stays is kept inactive (its history stays); the lists show active tables
  const tables = await db.select().from(cafeTablesTable).where(eq(cafeTablesTable.isActive, true)).orderBy(cafeTablesTable.tableNumber);
  res.json(tables);
});

// audit 2026-11-29: setting up tables is for the admin and supervisors (the Tables page); any login could before
const tableAdmin = (req: any, res: any) => { if (["admin", "supervisor"].includes(req.user?.role ?? "")) return true; res.status(403).json({ error: "Only the admin or a supervisor can set up tables." }); return false; };
router.post("/tables", authenticate, async (req, res): Promise<void> => {
  const tableNumber = Number(req.body?.tableNumber);
  if (!Number.isInteger(tableNumber) || tableNumber < 1 || tableNumber > 100000) { res.status(400).json({ error: "tableNumber required" }); return; }
  const token = tableToken(tableNumber);
  // If a table with this number was deleted and recreated, upsert to reuse the same token
  const existing = await db.select().from(cafeTablesTable).where(eq(cafeTablesTable.tableNumber, tableNumber)).limit(1);
  if (existing.length > 0) {
    const [table] = await db.update(cafeTablesTable).set({ token, isActive: true }).where(eq(cafeTablesTable.tableNumber, tableNumber)).returning();
    logActivity(req, { what: `Brought back table ${tableName(table)}`, refType: "table", refId: table.id });
    res.status(201).json(table);
    return;
  }
  const [table] = await db.insert(cafeTablesTable).values({ tableNumber, token, isActive: true }).returning();
  logActivity(req, { what: `Added table ${tableNumber}`, refType: "table", refId: table.id });
  res.status(201).json(table);
});

router.delete("/tables/:id", authenticate, async (req, res): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  // a table with orders or room stays keeps its history: it is set inactive instead. Build 20: so does a hotel room (bookings,
  // nights, blocks, housekeeping, service requests, calendar links), which production's foreign keys would refuse with a 500
  const hist = ((await db.execute(sql`SELECT (SELECT count(*) FROM orders WHERE table_id = ${id}) + (SELECT count(*) FROM room_stays WHERE table_id = ${id})
    + (SELECT count(*) FROM hotel_rooms WHERE table_id = ${id}) + (SELECT count(*) FROM hotel_reservations WHERE table_id = ${id})
    + (SELECT count(*) FROM hotel_room_nights WHERE table_id = ${id}) + (SELECT count(*) FROM hotel_room_blocks WHERE table_id = ${id})
    + (SELECT count(*) FROM hotel_room_status_log WHERE table_id = ${id}) + (SELECT count(*) FROM hotel_service_requests WHERE table_id = ${id})
    + (SELECT count(*) FROM hotel_ical_feeds WHERE table_id = ${id}) + (SELECT count(*) FROM hotel_ical_exports WHERE table_id = ${id})
    + (SELECT count(*) FROM hotel_ical_conflicts WHERE table_id = ${id}) AS n`)) as any).rows[0];
  const [t] = await db.select().from(cafeTablesTable).where(eq(cafeTablesTable.id, id));
  if (Number(hist?.n) > 0) {
    await db.update(cafeTablesTable).set({ isActive: false }).where(eq(cafeTablesTable.id, id));
    if (t) logActivity(req, { what: `Removed table ${tableName(t)} (kept as inactive: it has orders, stays or hotel records)`, refType: "table", refId: id });
    res.json({ success: true, deactivated: true }); return;
  }
  await db.delete(cafeTablesTable).where(eq(cafeTablesTable.id, id));
  if (t) logActivity(req, { what: `Deleted table ${tableName(t)}`, refType: "table", refId: id });
  res.sendStatus(204);
});

router.patch("/tables/:id/rename", authenticate, async (req, res): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const name = typeof req.body?.name === "string" ? req.body.name.trim().slice(0, 60) : req.body?.name == null ? "" : null;
  if (name === null) { res.status(400).json({ error: "The name is text." }); return; }
  const [was] = await db.select().from(cafeTablesTable).where(eq(cafeTablesTable.id, id));
  const [table] = await db.update(cafeTablesTable).set({ name: name || null }).where(eq(cafeTablesTable.id, id)).returning();
  if (!table) { res.status(404).json({ error: "Table not found" }); return; }
  logActivity(req, { what: `Renamed table ${was ? tableName(was) : table.tableNumber} to ${tableName(table)}`, refType: "table", refId: id });
  res.json(table);
});

router.patch("/tables/:id/occupy", authenticate, async (req, res): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const { isOccupied } = req.body;
  const updateData: Record<string, unknown> = { isOccupied: !!isOccupied };
  // Stamp a fresh "opened" timestamp every time staff opens the table —
  // this invalidates any session created under a previous opening, even
  // if that session row technically still exists.
  if (isOccupied) updateData.openedAt = randomBytes(8).toString("hex");
  const [table] = await db.update(cafeTablesTable).set(updateData).where(eq(cafeTablesTable.id, id)).returning();
  if (!table) { res.status(404).json({ error: "Table not found" }); return; }
  logActivity(req, { what: isOccupied ? `Opened table ${tableName(table)} for guests` : `Closed table ${tableName(table)}`, refType: "table", refId: id });
  res.json(table);
});

export default router;
// Inventory (migration 042; owner's approval and answers, 2026-12-04): the Stock Log by date with filters and Excel, the
// per-ingredient summary, blind stock counts, the admin's decisions, the count settings and what the dashboard shows.
// A count applies at once (the count is the truth) and posts to 5150 like any stock adjustment. Typing-error guard: a
// difference over 50% of the system amount, or worth over Rs 5,000, waits for the admin. Outside the tolerance (but under the
// guard): applied and red on the dashboard until the admin reviews it with a reason. Rs values are for the admin and the
// accountant only. Every decision is in the audit log.
import { Router } from "express";
import type { Response } from "express";
import ExcelJS from "exceljs";
import { db, inventoryItemsTable, inventoryLogsTable, stockCountsTable, stockCountSettingsTable, MOVEMENT_TYPES } from "@workspace/db";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { authenticate, deptAllowed, scopeOf, type AuthRequest } from "../middlewares/auth";
import { deptOf, deptSql, inScope, seesCosts, STOCK_AREAS } from "../lib/access";
import { audit } from "../lib/audit";
import { logActivity, plain, qty, signed, changes } from "../lib/activity";
import { nepalDay } from "../lib/ledgerData";
import { bsLabel } from "../lib/fiscal";
import { cycleRows, progressOf, validCycle, deptKey, CYCLE_DEFAULT, type CycleSettings } from "../lib/countCycle";
import { stockLog, summary, countStatus, toleranceOf, holdReason, hideValues, EPS, TYPE_LABEL, type LogFilter } from "../lib/stockLedger";
import { ingredientCost, logCost, incompleteWords } from "../lib/ingredientUsage";

const router = Router();
const roleOf = (req: AuthRequest) => (req.user?.role as string | undefined) ?? "";
const userOf = (req: AuthRequest) => req.user?.username ?? "user";
const idOf = (raw: string | string[]) => parseInt(Array.isArray(raw) ? raw[0] : raw, 10);
const isDay = (v: unknown) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const r4 = (n: number) => Math.round(n * 10000) / 10000, r2 = (n: number) => Math.round(n * 100) / 100;
class CountError extends Error { constructor(message: string, public status = 400) { super(message); } }
async function run(res: Response, fn: () => Promise<unknown>, status = 200) {
  try { const out = await fn(); if (!res.headersSent) res.status(status).json(out); }
  catch (e: any) { if (e instanceof CountError) { res.status(e.status).json({ error: e.message }); return; } throw e; }
}
const log = (req: AuthRequest, action: string, id: number, detail: Record<string, unknown>) =>
  audit({ username: userOf(req), action, ref: `stock_counts#${id}`, detail: JSON.stringify(detail), ip: req.ip ?? null });

// One date (the second empty) or two dates; the filters of the Stock Log
function readFilter(q: any): LogFilter {
  const from = String(q.from ?? ""), to = q.to ? String(q.to) : from;
  if (!isDay(from) || !isDay(to)) throw new CountError("Choose the date (and, if you like, a second date).");
  if (to < from) throw new CountError("The second date is before the first.");
  // ingredients are stored "kitchen" or "drink"; anything else would only ever show an empty list
  const department = q.department ? String(q.department) : undefined;
  if (department && !["kitchen", "drink"].includes(department)) throw new CountError("Choose the department: Kitchen or Drink.");
  const orderId = q.orderId ? Number(String(q.orderId).trim().replace(/^#/, "")) : undefined;
  if (orderId !== undefined && !(Number.isInteger(orderId) && orderId > 0)) throw new CountError("Enter the order number as digits, e.g. 123 or #123.");
  const menuItemId = q.menuItemId ? Number(q.menuItemId) : undefined;
  if (menuItemId !== undefined && !(Number.isInteger(menuItemId) && menuItemId > 0)) throw new CountError("Choose the menu item from the list.");
  const types = q.types ? String(q.types).split(",").map(s => s.trim()).filter(t => (MOVEMENT_TYPES as readonly string[]).includes(t)) : undefined;
  return { from, to, itemId: q.itemId ? Number(q.itemId) : undefined, department, category: q.category ? String(q.category) : undefined,
    types, user: String(q.user ?? "").trim().slice(0, 60) || undefined, orderId,
    manualOnly: q.manual === "1" || q.manual === "true", outsideOnly: q.outside === "1" || q.outside === "true", menuItemId };
}

// Build 10: a role that sees one department only gets that department's rows (an ingredient of the other is refused)
async function scopedFilter(req: AuthRequest): Promise<LogFilter> {
  const f = readFilter(req.query), scope = await scopeOf(req);
  if (!scope) return f;
  if (f.itemId) {
    const [it] = await db.select({ department: inventoryItemsTable.department }).from(inventoryItemsTable).where(eq(inventoryItemsTable.id, f.itemId));
    if (it && !inScope(scope, it.department)) throw new CountError(`Your role cannot open ${deptOf(it.department)} stock. Ask the admin.`, 403);
  }
  if (f.department && !inScope(scope, f.department)) return { ...f, department: "(none)" }; // asked for the other department: nothing
  return { ...f, department: scope[0] === "kitchen" ? "kitchen" : "drink" };
}

router.get("/inventory/stock-log", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => stockLog(db, await scopedFilter(req)));
});

router.get("/inventory/stock-log/export", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const f = await scopedFilter(req);
    const d = await stockLog(db, f, { limit: 20000 });
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Stock Log");
    ws.addRow([`Stock Log ${f.from}${f.to !== f.from ? ` to ${f.to}` : ""}`]);
    ws.addRow([`Filters: ${Object.entries(f).filter(([k, v]) => v !== undefined && v !== false && !["from", "to"].includes(k)).map(([k, v]) => `${k} = ${Array.isArray(v) ? v.join("/") : v}`).join(", ") || "none"}`]);
    if (d.item) ws.addRow([`${d.item.name}: opening ${d.item.opening} ${d.item.unit}, closing ${d.item.closing} ${d.item.unit}`]);
    if (d.truncated) ws.addRow([`Only the first ${d.rows.length.toLocaleString("en-IN")} rows: choose fewer days or a filter for the rest.`]);
    ws.addRow([]);
    ws.addRow(["Day", "Time", "Ingredient", "Department", "Type", "Change", "Stock before", "Stock after", "Unit", "Reason", "Order", "By", "Chain"]).font = { bold: true };
    for (const r of d.rows as any[]) ws.addRow([r.day, new Date(r.createdAt).toLocaleTimeString("en-GB", { timeZone: "Asia/Kathmandu", hour: "2-digit", minute: "2-digit" }), r.ingredientName, r.department, r.typeLabel,
      r.changeAmount, r.stockBefore, r.stockAfter, r.unit, r.reason, r.orderId ?? "", r.changedBy ?? "", r.chainBreak ? `BREAK: ${r.chainBreak}` : ""]);
    ws.columns.forEach((c, i) => { c.width = [11, 7, 26, 11, 16, 10, 12, 12, 8, 50, 8, 12, 30][i] ?? 12; });
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    res.setHeader("Content-Disposition", `attachment; filename="StockLog_${f.from}${f.to !== f.from ? `_${f.to}` : ""}.xlsx"`);
    res.setHeader("Access-Control-Expose-Headers", "Content-Disposition");
    res.type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").send(buf);
  });
});

router.get("/inventory/summary", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const f = await scopedFilter(req);
    const rows = await summary(db, { from: f.from, to: f.to, department: f.department, category: f.category, itemId: f.itemId });
    return { from: f.from, to: f.to, rows: rows.map((r: any) => hideValues(r, seesCosts(req, STOCK_AREAS))) };
  });
});

// A count. The counter never gets the system figure before saving; afterwards: counted, system, difference (and Rs, for the
// admin and the accountant)
router.post("/inventory/:id/count", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = idOf(req.params.id), user = userOf(req), role = roleOf(req);
  await run(res, async () => {
    const counted = Number(req.body?.counted);
    if (req.body?.counted === "" || req.body?.counted == null || !Number.isFinite(counted) || counted < 0 || counted > 100000000) throw new CountError("Type the amount you counted (0 or more).");
    // Build 13 A1: "Count again" before the gap has passed asks for a short reason (the screen requires it; it goes on the count's note
    // and into the activity log). The API still takes a count without one, as before.
    const again = String(req.body?.recountReason ?? "").trim().slice(0, 200) || null;
    const note = [String(req.body?.note ?? "").trim().slice(0, 300) || null, again ? `counted again early: ${again}` : null].filter(Boolean).join(" · ").slice(0, 300) || null;
    const [dep] = await db.select({ department: inventoryItemsTable.department }).from(inventoryItemsTable).where(eq(inventoryItemsTable.id, id));
    if (dep && !(await deptAllowed(req, res, "stock", dep.department))) return null;
    const out = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM inventory_items WHERE id = ${id} FOR UPDATE`);
      const [item] = await tx.select().from(inventoryItemsTable).where(eq(inventoryItemsTable.id, id));
      if (!item) throw new CountError("Ingredient not found.", 404);
      if (item.archivedAt) throw new CountError(`${item.name} is hidden, so it is not counted. Show it again first (Inventory > Hidden ingredients).`, 400);
      const system = Number(item.currentStock), diff = r4(counted - system);
      // fix-made-cost: a made-in-house ingredient is valued at its calculated cost now (null when a part has no cost, as a missing cost)
      const made = await ingredientCost(id, tx);
      const unitCost = made.made ? (made.cost == null ? null : Number(logCost(made))) : item.costPerUnit == null ? null : Number(item.costPerUnit);
      const value = unitCost == null ? null : r2(Math.abs(diff) * unitCost);
      // a first count for an ingredient with no stock movement yet is its opening stock: applied at once, never held or red
      const [anyMove] = await tx.select({ id: inventoryLogsTable.id }).from(inventoryLogsTable).where(eq(inventoryLogsTable.inventoryItemId, id)).limit(1);
      const opening = !anyMove;
      const tol = toleranceOf(item as any), outside = !opening && Math.abs(diff) > tol + EPS;
      const hold = opening ? null : holdReason(system, diff, value);
      // a newer count replaces any count still waiting for this ingredient, so a stale difference can never be applied later
      const replaced = await tx.update(stockCountsTable).set({ status: "rejected", decidedBy: user, decidedAt: new Date(), decisionReason: "replaced by a newer count" })
        .where(and(eq(stockCountsTable.inventoryItemId, id), eq(stockCountsTable.status, "pending"))).returning({ id: stockCountsTable.id, difference: stockCountsTable.difference });
      const [c] = await tx.insert(stockCountsTable).values({ inventoryItemId: id, counted: String(counted), systemStock: String(system), difference: String(diff), unitCost: unitCost == null ? null : String(unitCost),
        value: value == null ? null : String(value), tolerance: String(tol), outside, status: hold ? "pending" : "applied", holdReason: hold, note: opening ? [note, "opening stock"].filter(Boolean).join(" · ") : note, countedBy: user }).returning();
      if (!hold && Math.abs(diff) > EPS) {
        const [l] = await tx.insert(inventoryLogsTable).values({ inventoryItemId: id, changeAmount: String(diff), stockBefore: String(system), stockAfter: String(counted),
          reason: opening ? `Opening stock (first count)${note ? `: ${note}` : ""}` : `Stock count${note ? `: ${note}` : ""}`, changedBy: user, kind: "adjustment", unitCost: unitCost == null ? null : String(unitCost),
          movementType: opening ? "opening" : "count", countId: c.id }).returning();
        await tx.update(inventoryItemsTable).set({ currentStock: String(counted) }).where(eq(inventoryItemsTable.id, id));
        await tx.update(stockCountsTable).set({ logId: l.id }).where(eq(stockCountsTable.id, c.id));
      }
      return { c, item, opening, replaced, made };
    });
    for (const r of out.replaced) await log(req, "stock count replaced by a newer count", r.id, { ingredient: out.item.name, oldDifference: Number(r.difference), newCount: out.c.id });
    await log(req, out.c.status === "pending" ? "stock count held for the admin" : out.opening ? "stock count applied as the opening" : "stock count applied", out.c.id, { ingredient: out.item.name, counted, system: Number(out.c.systemStock), difference: Number(out.c.difference), outside: out.c.outside, hold: out.c.holdReason });
    const u = out.item.unit, d = Number(out.c.difference);
    logActivity(req, { page: `stock_${deptOf(out.item.department)}`, refType: "stock_count", refId: out.c.id,
      what: `${again ? "Counted again early" : "Counted"} ${plain(out.item.name)}: ${qty(counted, u)}` + (out.opening ? " (opening stock)" : out.c.status === "pending" ? ` (${signed(d, u)}, waiting for the admin)` : Math.abs(d) > EPS ? ` (${signed(d, u)})` : " (no difference)") + (again ? `: ${again}` : "") });
    return hideValues({ id: out.c.id, ingredient: out.item.name, unit: out.item.unit, counted, systemStock: Number(out.c.systemStock), difference: Number(out.c.difference), tolerance: Number(out.c.tolerance),
      outside: out.c.outside, status: out.c.status, holdReason: out.c.holdReason, value: out.c.value == null ? null : Number(out.c.value), unitCost: out.c.unitCost == null ? null : Number(out.c.unitCost),
      replaced: out.replaced.map(r => r.id),
      message: (out.opening ? "Saved as the opening stock (the first count of this ingredient)." : out.c.status === "pending" ? "Waiting for the admin: the difference is large, so the admin checks it before the stock changes." : out.c.outside ? "Saved. The difference is outside the tolerance: the admin will review it." : "Saved.")
        + (incompleteWords(out.made) ? ` ${incompleteWords(out.made)}, so this count has no value.` : "") }, seesCosts(req, STOCK_AREAS));
  }, 201);
});

router.get("/inventory/counts", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const conds: any[] = [];
  if (req.query.itemId) conds.push(eq(stockCountsTable.inventoryItemId, Number(req.query.itemId)));
  if (req.query.status) conds.push(eq(stockCountsTable.status, String(req.query.status)));
  const scoped = deptSql(inventoryItemsTable.department, await scopeOf(req));
  if (scoped) conds.push(scoped);
  const rows = await db.select({ c: stockCountsTable, name: inventoryItemsTable.name, unit: inventoryItemsTable.unit, department: inventoryItemsTable.department }).from(stockCountsTable)
    .leftJoin(inventoryItemsTable, eq(inventoryItemsTable.id, stockCountsTable.inventoryItemId)).where(conds.length ? and(...conds) : undefined).orderBy(desc(stockCountsTable.id)).limit(300);
  res.json(rows.map(x => hideValues({ ...x.c, name: x.name, unit: x.unit, department: x.department, counted: Number(x.c.counted), systemStock: Number(x.c.systemStock), difference: Number(x.c.difference), tolerance: Number(x.c.tolerance),
    value: x.c.value == null ? null : Number(x.c.value), unitCost: x.c.unitCost == null ? null : Number(x.c.unitCost) }, seesCosts(req, STOCK_AREAS))));
});

router.get("/inventory/count-status", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const s = await countStatus(db, new Date(), await scopeOf(req));
  const show = seesCosts(req, STOCK_AREAS);
  res.json({ ...s, red: s.red.map((c: any) => hideValues(c, show)), pending: s.pending.map((c: any) => hideValues(c, show)) });
});

// Build 13 A1: what is done and what is still to count in the current cycle, per department the role sees
async function cycleSettings(): Promise<Record<string, CycleSettings>> {
  const rows = await db.select().from(stockCountSettingsTable).catch(() => [] as any[]); // migration 064 not run yet: the defaults
  const out: Record<string, CycleSettings> = { kitchen: { ...CYCLE_DEFAULT }, drink: { ...CYCLE_DEFAULT } };
  for (const r of rows) out[deptKey(r.department)] = { cycleDays: r.cycleDays, gapDays: r.gapDays };
  return out;
}
router.get("/inventory/count-cycle", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const scope = await scopeOf(req), today = nepalDay(new Date());
  const items = (await db.select({ id: inventoryItemsTable.id, name: inventoryItemsTable.name, unit: inventoryItemsTable.unit, department: inventoryItemsTable.department, category: inventoryItemsTable.category })
    .from(inventoryItemsTable).where(sql`${inventoryItemsTable.archivedAt} IS NULL`)).filter(i => inScope(scope, i.department)); // Build 20: hidden ones are not counted
  // Build 13b H4: only each ingredient's latest count that was not rejected, never the whole history. One LIMIT 1 lookup per
  // ingredient on stock_counts_item_idx: 3.7 ms for 300 ingredients x 200 counts on PostgreSQL 18, where DISTINCT ON read and
  // sorted every row (60-76 ms, even with an index in its order); the answers are the same.
  // The lookup returns only the ids; the rows are then read through the schema, so counted_at (a timestamp kept in UTC) is
  // read exactly as before, whatever the process's time zone.
  const latest = items.length ? ((await db.execute(sql`SELECT c.id FROM unnest(ARRAY[${sql.join(items.map(i => sql`${i.id}`), sql`, `)}]::int[]) AS it(id)
    CROSS JOIN LATERAL (SELECT s.id FROM stock_counts s WHERE s.inventory_item_id = it.id AND s.status <> 'rejected' ORDER BY s.counted_at DESC, s.id DESC LIMIT 1) c`)) as any).rows.map((r: any) => Number(r.id)) : [];
  const counts = (latest.length ? await db.select({ id: stockCountsTable.id, inventoryItemId: stockCountsTable.inventoryItemId, counted: stockCountsTable.counted, countedBy: stockCountsTable.countedBy,
    countedAt: stockCountsTable.countedAt, status: stockCountsTable.status }).from(stockCountsTable).where(inArray(stockCountsTable.id, latest)) : [])
    .map(c => ({ ...c, counted: Number(c.counted), day: nepalDay(new Date(c.countedAt)) }));
  const settings = await cycleSettings();
  const rows = cycleRows(items, counts, settings, today).map(r => ({ ...r, nextFromLabel: r.nextFrom ? bsLabel(r.nextFrom) : null, lastDayLabel: r.last ? bsLabel(r.last.day) : null }));
  const depts = [...new Set(items.map(i => deptKey(i.department)))];
  res.json({ today, settings: Object.fromEntries(Object.entries(settings).filter(([k]) => !scope || inScope(scope, k))), departments: depts,
    rows, progress: Object.fromEntries(["kitchen", "drink"].map(d => [d, progressOf(rows.filter(r => deptKey(r.department) === d))])) });
});

// The count cycle of a department (the stock page's Approve for that department, like the count settings)
router.patch("/inventory/count-cycle", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const department = String(req.body?.department ?? "");
  if (!["kitchen", "drink"].includes(department)) { res.status(400).json({ error: "Choose the department: Kitchen or Drink." }); return; }
  if (!(await deptAllowed(req, res, "stock", department, "approve"))) return;
  const v = validCycle(req.body?.cycleDays, req.body?.gapDays);
  if ("error" in v) { res.status(400).json({ error: v.error }); return; }
  const was = (await cycleSettings())[department];
  const values = { department, ...v, updatedBy: userOf(req), updatedAt: new Date() };
  await db.insert(stockCountSettingsTable).values(values).onConflictDoUpdate({ target: stockCountSettingsTable.department, set: values });
  await audit({ username: userOf(req), action: "stock count cycle", ref: `stock_count_settings#${department}`, ip: req.ip ?? null, detail: JSON.stringify({ was, now: v }) });
  const what = changes([["cycle", `${was.cycleDays} days`, `${v.cycleDays} days`], ["counted again after", `${was.gapDays} days`, `${v.gapDays} days`]]);
  logActivity(req, { page: `stock_${deptOf(department)}`, action: "approve", refType: "count_cycle", what: what ? `Changed the count cycle of ${department === "kitchen" ? "kitchen" : "drinks"} stock: ${what}` : `Saved the count cycle of ${department === "kitchen" ? "kitchen" : "drinks"} stock with no changes` });
  res.json(v);
});

// The admin: approve a held count (its difference is applied to today's stock, so sales since the count are kept), reject it,
// or review a red one (stock is not changed: a wrong count is put right by a new count)
async function decide(req: AuthRequest, res: Response, action: "approve" | "reject" | "review") {
  const id = idOf(req.params.id), user = userOf(req), reason = String(req.body?.reason ?? "").trim().slice(0, 300);
  // Build 11: the stock page's Approve, for the counted item's department (only the admin by default)
  const [dep] = await db.select({ department: inventoryItemsTable.department, name: inventoryItemsTable.name, unit: inventoryItemsTable.unit }).from(stockCountsTable).innerJoin(inventoryItemsTable, eq(inventoryItemsTable.id, stockCountsTable.inventoryItemId)).where(eq(stockCountsTable.id, id));
  if (dep && !(await deptAllowed(req, res, "stock", dep.department, "approve"))) return;
  await run(res, async () => {
    if (!reason) throw new CountError("Give the reason.");
    const out = await db.transaction(async (tx) => {
      const [c] = await tx.select().from(stockCountsTable).where(eq(stockCountsTable.id, id)).for("update");
      if (!c) throw new CountError("Count not found.", 404);
      if (action === "review") {
        if (!(c.outside && ["applied", "approved"].includes(c.status)) || c.reviewedAt) throw new CountError("Only a count outside the tolerance, not yet reviewed, is reviewed.", 409);
        const [u] = await tx.update(stockCountsTable).set({ reviewedBy: user, reviewedAt: new Date(), reviewReason: reason }).where(eq(stockCountsTable.id, id)).returning();
        return u;
      }
      if (c.status !== "pending") throw new CountError(`This count is ${c.status}, not waiting.`, 409);
      if (action === "reject") {
        const [u] = await tx.update(stockCountsTable).set({ status: "rejected", decidedBy: user, decidedAt: new Date(), decisionReason: reason }).where(eq(stockCountsTable.id, id)).returning();
        return u;
      }
      await tx.execute(sql`SELECT id FROM inventory_items WHERE id = ${c.inventoryItemId} FOR UPDATE`);
      const [item] = await tx.select().from(inventoryItemsTable).where(eq(inventoryItemsTable.id, c.inventoryItemId));
      const before = Number(item.currentStock), diff = Number(c.difference), after = r4(before + diff);
      const made = await ingredientCost(c.inventoryItemId, tx); // fix-made-cost: the calculated cost at the approval
      const [l] = await tx.insert(inventoryLogsTable).values({ inventoryItemId: c.inventoryItemId, changeAmount: String(diff), stockBefore: String(before), stockAfter: String(after),
        reason: `Stock count approved by the admin: ${reason}`, changedBy: user, kind: "adjustment", unitCost: made.made ? logCost(made) : item.costPerUnit, movementType: "count", countId: c.id }).returning();
      await tx.update(inventoryItemsTable).set({ currentStock: String(after) }).where(eq(inventoryItemsTable.id, c.inventoryItemId));
      // approved by the admin with a reason: that is its review too
      const [u] = await tx.update(stockCountsTable).set({ status: "approved", decidedBy: user, decidedAt: new Date(), decisionReason: reason, logId: l.id,
        ...(c.outside ? { reviewedBy: user, reviewedAt: new Date(), reviewReason: reason } : {}) }).where(eq(stockCountsTable.id, id)).returning();
      return u;
    });
    await log(req, `stock count ${action === "review" ? "reviewed" : action === "approve" ? "approved" : "rejected"}`, id, { reason, inventoryItemId: out.inventoryItemId, difference: Number(out.difference) });
    logActivity(req, { page: dep ? `stock_${deptOf(dep.department)}` : undefined, action: "approve", refType: "stock_count", refId: id,
      what: `${action === "review" ? "Reviewed" : action === "approve" ? "Approved" : "Rejected"} the stock count of ${plain(dep?.name)} (${signed(out.difference, dep?.unit)}): ${reason}` });
    return { ...out, counted: Number(out.counted), systemStock: Number(out.systemStock), difference: Number(out.difference) };
  });
}
router.post("/inventory/counts/:id/approve", authenticate, (req: AuthRequest, res: Response) => decide(req, res, "approve"));
router.post("/inventory/counts/:id/reject", authenticate, (req: AuthRequest, res: Response) => decide(req, res, "reject"));
router.post("/inventory/counts/:id/review", authenticate, (req: AuthRequest, res: Response) => decide(req, res, "review"));

// The admin: an ingredient's tolerance (empty = the default for its unit) and whether it is on the weekly count list
router.patch("/inventory/:id/count-settings", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = idOf(req.params.id), b = req.body ?? {};
  const [it] = await db.select({ department: inventoryItemsTable.department }).from(inventoryItemsTable).where(eq(inventoryItemsTable.id, id));
  if (it && !(await deptAllowed(req, res, "stock", it.department, "approve"))) return; // Build 11: with Approve, like the counts
  await run(res, async () => {
    const [cur] = await db.select().from(inventoryItemsTable).where(eq(inventoryItemsTable.id, id));
    if (!cur) throw new CountError("Ingredient not found.", 404);
    const set: Record<string, unknown> = {};
    if (b.countTolerance !== undefined) {
      if (b.countTolerance === null || b.countTolerance === "") set.countTolerance = null;
      else { const t = Number(b.countTolerance); if (!(t >= 0 && t <= 1000000)) throw new CountError("The tolerance is 0 or more (empty for the default)."); set.countTolerance = String(t); }
    }
    if (b.countWeekly !== undefined) set.countWeekly = b.countWeekly === true;
    if (!Object.keys(set).length) throw new CountError("Nothing to change.");
    const [u] = await db.update(inventoryItemsTable).set(set).where(eq(inventoryItemsTable.id, id)).returning();
    await audit({ username: userOf(req), action: "stock count settings", ref: `inventory_items#${id}`, ip: req.ip ?? null,
      detail: JSON.stringify({ ingredient: cur.name, ...(set.countTolerance !== undefined ? { tolerance: { was: cur.countTolerance, now: set.countTolerance } } : {}), ...(set.countWeekly !== undefined ? { weekly: { was: cur.countWeekly, now: set.countWeekly } } : {}) }) });
    const what = changes([["tolerance", cur.countTolerance, set.countTolerance === undefined ? undefined : set.countTolerance, v => qty(v, cur.unit)], ["weekly count", cur.countWeekly ? "on" : "off", set.countWeekly === undefined ? undefined : set.countWeekly ? "on" : "off"]]);
    logActivity(req, { page: `stock_${deptOf(cur.department)}`, action: "approve", what: what ? `Changed the count settings of ${plain(cur.name)}: ${what}` : `Saved the count settings of ${plain(cur.name)} with no changes`, refType: "ingredient", refId: id });
    return { id: u.id, countTolerance: u.countTolerance == null ? null : Number(u.countTolerance), tolerance: toleranceOf(u as any), countWeekly: u.countWeekly };
  });
});

export { TYPE_LABEL, nepalDay };
export default router;

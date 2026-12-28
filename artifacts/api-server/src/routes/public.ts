import { QR_ACCOUNT_RETIRED_MSG } from "../lib/monthlyRetired";
import { serverError } from "../lib/serverError";
import { checkOrderItems } from "../lib/orderItems";
import { Router } from "express";
import { db, menuItemsTable, menuCategoriesTable, ordersTable, orderItemsTable, cafeTablesTable, tableSessionsTable, recipesTable, inventoryItemsTable, inventoryLogsTable, bestsellerCacheTable, loyaltyEmailVerificationsTable, loyaltyCustomersTable, loyaltyRedemptionsTable, tableRequestsTable, orderKotCancellationsTable } from "@workspace/db";
import { eq, and, or, gte, desc, sql } from "drizzle-orm";
import { randomBytes, randomInt } from "crypto";
import { publicOrderRateLimiter, icalExportRateLimiter } from "../middlewares/rateLimit";
import { icalExport } from "./hotelIcal";
import { applyPrepWaste } from "../lib/prepWaste";
import { claimOrderRequest, completeOrderRequest } from "../lib/idempotency";
import { itemCostFields } from "../lib/costing";
import { loyaltyCustomersTable as qrCustomersTable } from "@workspace/db";
import { promoteGuest, loyaltyRewards } from "./loyalty";
import { RS_PER_POINT } from "../lib/receivableRules";
import { eventRewards, eventRules, eventSteps } from "./events";
import { takeForSale, splitUse } from "../lib/stockMoves";
import { expandRecipeLines } from "../lib/ingredientUsage";
import { sendMail } from "../lib/mail";
import { signQrLoyalty, verifyQrLoyalty } from "../lib/auth";
import { saleVatOn } from "../lib/salesVat";
import { nepalDay } from "../lib/ledgerData";
import type { Request, Response, NextFunction } from "express";

// QA 2026-12-02: built at send time, so a missing RESEND_API_KEY fails only the email, not the whole API at start
const FROM_EMAIL = process.env.RESEND_FROM_EMAIL ?? "noreply@example.com";

const router = Router();

// Step 10 H4: a room's busy dates for one platform, by secret link (no names, phones or prices)
router.get("/ical/:token/:file", icalExportRateLimiter, (req, res, next) => { icalExport(req, res).catch(next); });

// Migration 041: the reward levels are rows the admin edits (loyalty_rewards, read with loyaltyRewards); they were fixed here

// Only requests originating from the cafe's own Wi-Fi (static IP) may
// start, validate, or use a table session. This is the actual physical
// presence check — far more reliable than GPS and with zero permission
// prompts for the customer.
const ALLOWED_IPS = (process.env.CAFE_WIFI_IPS ?? "")
  .split(",")
  .map(ip => ip.trim())
  .filter(Boolean);

function getClientIp(req: Request): string {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string") return forwarded.split(",")[0].trim();
  return req.socket.remoteAddress ?? "";
}

// Requests arriving on the cafe's own LAN (customers scanning the QR while
// physically on-site) have a private IP address by definition — no public
// internet routing is even involved. This is a stronger guarantee than the
// old public-IP allowlist, and lets local customers work exactly the same
// way even if the internet connection itself is down.
function isPrivateLanIp(ip: string): boolean {
  const cleaned = ip.replace("::ffff:", "");
  return (
    cleaned.startsWith("192.168.") ||
    cleaned.startsWith("10.") ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(cleaned) ||
    cleaned === "127.0.0.1" ||
    cleaned === "::1"
  );
}

function requireCafeWifi(req: Request, res: Response, next: NextFunction): void {
  const clientIp = getClientIp(req);

  // Always allow direct LAN traffic — this is the primary path once hosted locally.
  if (isPrivateLanIp(clientIp)) { next(); return; }

  // Fallback: legacy public-IP allowlist, still useful if ever hosted on a VPS again.
  if (ALLOWED_IPS.length > 0) {
    const isAllowed = ALLOWED_IPS.some(allowed => clientIp === allowed || clientIp.includes(allowed));
    if (isAllowed) { next(); return; }
  }

  res.status(403).json({ error: "Please connect to the cafe Wi-Fi to place an order." });
}

const SESSION_IDLE_MINUTES = 30;

const loyaltyView = (c: typeof loyaltyCustomersTable.$inferSelect) => ({ id: c.id, name: c.name, phone: c.phone, totalPoints: c.totalPoints, loopNumber: c.loopNumber ?? 1 });
// The member a QR loyalty sign-in stands for, if it was made at this table under the same opening and they are still a member
// The QR page's tokens: the X-Session-Token and X-Loyalty-Token headers (step 8), else the old query parameters
function tokensOf(req: any): { sessionToken?: string; loyaltyToken?: string } {
  const h = (k: string) => { const v = req.headers[k]; return typeof v === "string" && v ? v : undefined; };
  return { sessionToken: h("x-session-token") ?? (req.query.sessionToken as string | undefined), loyaltyToken: h("x-loyalty-token") ?? (req.query.loyaltyToken as string | undefined) };
}
async function signedInMember(token: unknown, session: { tableId: number; tableOpenedAt: string | null }) {
  const p = verifyQrLoyalty(token);
  if (!p || p.tid !== session.tableId || (p.op ?? null) !== (session.tableOpenedAt ?? null)) return null;
  const [c] = await db.select().from(loyaltyCustomersTable)
    .where(and(eq(loyaltyCustomersTable.id, p.cid), eq(loyaltyCustomersTable.kind, "member"), eq(loyaltyCustomersTable.archived, false))).limit(1);
  return c ?? null;
}
const BESTSELLER_CACHE_DAYS = 30;

async function resolveSession(sessionToken: string) {
  const [session] = await db
    .select()
    .from(tableSessionsTable)
    .where(eq(tableSessionsTable.sessionToken, sessionToken))
    .limit(1);

  if (!session) return null;

  if (session.expiresAt && new Date() > session.expiresAt) {
    await db.delete(tableSessionsTable).where(eq(tableSessionsTable.id, session.id));
    return null;
  }

  const idleCutoff = new Date(Date.now() - SESSION_IDLE_MINUTES * 60 * 1000);
  if (session.lastActivityAt < idleCutoff) {
    await db.delete(tableSessionsTable).where(eq(tableSessionsTable.id, session.id));
    return null;
  }

  // Check the table is still occupied AND hasn't been reopened since this session was created.
  // If staff closed and reopened the table, openedAt changes — old sessions die instantly.
  const [table] = await db.select().from(cafeTablesTable).where(eq(cafeTablesTable.id, session.tableId)).limit(1);
  // fix-pack 2026-12-01: a deleted (inactive) table's QR is dead too, even while it still shows occupied
  if (!table || !table.isActive || !table.isOccupied) {
    await db.delete(tableSessionsTable).where(eq(tableSessionsTable.id, session.id));
    return null;
  }
  if (table.openedAt !== session.tableOpenedAt) {
    await db.delete(tableSessionsTable).where(eq(tableSessionsTable.id, session.id));
    return null;
  }

  await db
    .update(tableSessionsTable)
    .set({ lastActivityAt: new Date() })
    .where(eq(tableSessionsTable.id, session.id));

  return session;
}

// POST /api/public/session/start
router.post("/session/start", requireCafeWifi, publicOrderRateLimiter, async (req, res): Promise<void> => {
  try {
    const { tableToken } = req.body;
    if (!tableToken) { res.status(400).json({ error: "tableToken required" }); return; }

    const [table] = await db
      .select()
      .from(cafeTablesTable)
      .where(eq(cafeTablesTable.token, tableToken))
      .limit(1);

    if (!table) { res.status(404).json({ error: "Invalid QR code" }); return; }
    if (!table.isActive) {
      await db.delete(tableSessionsTable).where(eq(tableSessionsTable.tableId, table.id));
      res.status(404).json({ error: "This table is no longer in use. Please ask staff." });
      return;
    }

    if (!table.isOccupied) {
      res.status(403).json({ error: "This table is not currently active. Please ask staff to seat you." });
      return;
    }

    // Only reuse an existing session if it was created under the SAME opening event.
    // A session from a previous opening (even if not yet cleaned up) is never reused.
    const [existing] = await db
      .select()
      .from(tableSessionsTable)
      .where(eq(tableSessionsTable.tableId, table.id))
      .limit(1);

    if (existing) {
      const idleCutoff = new Date(Date.now() - SESSION_IDLE_MINUTES * 60 * 1000);
      const hardExpired = existing.expiresAt && new Date() > existing.expiresAt;
      const idleExpired = existing.lastActivityAt < idleCutoff;
      const sameOpening = existing.tableOpenedAt === table.openedAt;

      if (!hardExpired && !idleExpired && sameOpening) {
        await db.update(tableSessionsTable)
          .set({ lastActivityAt: new Date() })
          .where(eq(tableSessionsTable.id, existing.id));
        res.json({ sessionToken: existing.sessionToken, tableNumber: table.tableNumber });
        return;
      }
      // Stale session from a previous opening, or expired — remove it
      await db.delete(tableSessionsTable).where(eq(tableSessionsTable.id, existing.id));
    }

    const sessionToken = randomBytes(32).toString("hex");
    await db.insert(tableSessionsTable).values({
      tableId: table.id,
      sessionToken,
      lastActivityAt: new Date(),
      tableOpenedAt: table.openedAt ?? null,
    });

    res.json({ sessionToken, tableNumber: table.tableNumber, tableName: table.name });
  } catch (err) {
    serverError(res, err, "QR table session", "This table could not be opened just now. Please scan the QR code again in a moment.");
  }
});

// GET /api/public/session/validate?sessionToken=xxx
router.get("/session/validate", requireCafeWifi, publicOrderRateLimiter, async (req, res): Promise<void> => {
  res.set("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  res.set("Pragma", "no-cache");
  res.set("Expires", "0");
  const { sessionToken } = req.query as { sessionToken: string };
  if (!sessionToken) { res.status(400).json({ valid: false }); return; }

  const [row] = await db.select().from(tableSessionsTable).where(eq(tableSessionsTable.sessionToken, String(sessionToken))).limit(1);
  const session = await resolveSession(sessionToken);
  if (!session) {
    // "idle": the table is still open under the same opening, so the page may simply start again (as a new scan would);
    // "ended": the table was closed or reopened for new guests, and the old page stays closed
    let reason = "ended";
    if (row) {
      const [t] = await db.select().from(cafeTablesTable).where(eq(cafeTablesTable.id, row.tableId)).limit(1);
      if (t?.isActive && t.isOccupied && t.openedAt === row.tableOpenedAt) reason = "idle";
    }
    res.status(401).json({ valid: false, reason }); return;
  }

  const [table] = await db.select().from(cafeTablesTable).where(eq(cafeTablesTable.id, session.tableId)).limit(1);
  res.json({ valid: true, tableNumber: table?.tableNumber, tableName: table?.name });
});

async function getBestsellerIds(): Promise<Set<number>> {
  const [latest] = await db.select().from(bestsellerCacheTable).orderBy(desc(bestsellerCacheTable.computedAt)).limit(1);
  const cacheAge = latest ? (Date.now() - new Date(latest.computedAt).getTime()) / (1000 * 60 * 60 * 24) : Infinity;

  if (latest && cacheAge < BESTSELLER_CACHE_DAYS) {
    const cached = await db.select().from(bestsellerCacheTable);
    return new Set(cached.map(c => c.menuItemId));
  }

  const twoMonthsAgo = new Date();
  twoMonthsAgo.setMonth(twoMonthsAgo.getMonth() - 2);

  const sold = await db
    .select({
      menuItemId: orderItemsTable.menuItemId,
      categoryId: menuItemsTable.categoryId,
      totalQty: sql<number>`SUM(${orderItemsTable.quantity})`.as("total_qty"),
    })
    .from(orderItemsTable)
    .innerJoin(ordersTable, eq(orderItemsTable.orderId, ordersTable.id))
    .innerJoin(menuItemsTable, eq(orderItemsTable.menuItemId, menuItemsTable.id))
    .where(and(eq(ordersTable.paymentStatus, "paid"), gte(ordersTable.createdAt, twoMonthsAgo)))
    .groupBy(orderItemsTable.menuItemId, menuItemsTable.categoryId)
    .orderBy(desc(sql`total_qty`));

  const byCategory = new Map<number, { menuItemId: number; totalQty: number }[]>();
  for (const row of sold) {
    const catId = row.categoryId ?? 0;
    if (!byCategory.has(catId)) byCategory.set(catId, []);
    byCategory.get(catId)!.push({ menuItemId: row.menuItemId, totalQty: Number(row.totalQty) });
  }

  await db.delete(bestsellerCacheTable);
  const newIds = new Set<number>();
  for (const [catId, items] of byCategory.entries()) {
    const top3 = items.slice(0, 3);
    for (let i = 0; i < top3.length; i++) {
      await db.insert(bestsellerCacheTable).values({
        menuItemId: top3[i].menuItemId,
        categoryId: catId || null,
        rank: i + 1,
        totalQuantity: top3[i].totalQty,
      });
      newIds.add(top3[i].menuItemId);
    }
  }

  return newIds;
}

// GET /api/public/menu?sessionToken=xxx
// GET /api/public/menu?sessionToken=xxx
router.get("/menu", requireCafeWifi, publicOrderRateLimiter, async (req, res): Promise<void> => {
  res.set("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  res.set("Pragma", "no-cache");
  res.set("Expires", "0");
  const { sessionToken } = req.query as { sessionToken: string };
  const session = await resolveSession(sessionToken);
  if (!session) { res.status(401).json({ error: "Session expired" }); return; }

  const categories = await db.select().from(menuCategoriesTable);
  const items = await db.select().from(menuItemsTable).where(eq(menuItemsTable.isAvailable, true));
  const bestsellerIds = await getBestsellerIds();
  const itemsWithBadge = items.map(item => ({ ...item, isBestseller: bestsellerIds.has(item.id) }));

  // 5e: prices are VAT-exclusive; once VAT is in force the menu says it is added on top
  let vat: { active: boolean; rate?: number } = { active: false };
  try { const v = await saleVatOn(nepalDay(new Date())); vat = v.active ? { active: true, rate: v.rate } : { active: false }; } catch { /* no rate yet: nothing to show */ }
  res.json({ categories, items: itemsWithBadge, vat });
});

// Privacy (owner, 2026-12-13): a QR session sees only this visit's orders of its table: those created at or after the
// session started, or still unpaid (not cancelled) and created in the last 12 hours (an open bill the guest may be adding
// to). Nothing older, and no earlier guest's paid order.
const OPEN_BILL_HOURS = 12;
export const visitOrders = (session: { tableId: number; startedAt: Date }) => and(eq(ordersTable.tableId, session.tableId), or(
  gte(ordersTable.createdAt, session.startedAt),
  and(eq(ordersTable.paymentStatus, "pending"), sql`${ordersTable.orderStatus} <> 'cancelled'`, gte(ordersTable.createdAt, new Date(Date.now() - OPEN_BILL_HOURS * 3600_000))),
));

// GET /api/public/my-orders?sessionToken=xxx
router.get("/my-orders", requireCafeWifi, publicOrderRateLimiter, async (req, res): Promise<void> => {
  res.set("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  res.set("Pragma", "no-cache");
  res.set("Expires", "0");
  const { sessionToken } = req.query as { sessionToken: string };
  const session = await resolveSession(sessionToken);
  if (!session) { res.status(401).json({ error: "Session expired" }); return; }

  const myOrders = await db
    .select({
      id: ordersTable.id,
      orderStatus: ordersTable.orderStatus,
      paymentStatus: ordersTable.paymentStatus,
      totalAmount: ordersTable.totalAmount,
      createdAt: ordersTable.createdAt,
    })
    .from(ordersTable)
    .where(visitOrders(session))
    .orderBy(ordersTable.createdAt);

  const ordersWithItems = await Promise.all(
    myOrders.map(async (order) => {
      const items = await db
        .select({
          id: orderItemsTable.id,
          menuItemId: orderItemsTable.menuItemId,
          menuItemName: menuItemsTable.name,
          quantity: orderItemsTable.quantity,
          subtotal: orderItemsTable.subtotal,
          notes: orderItemsTable.notes,
        })
        .from(orderItemsTable)
        .leftJoin(menuItemsTable, eq(orderItemsTable.menuItemId, menuItemsTable.id))
        .where(eq(orderItemsTable.orderId, order.id));
      return { ...order, items };
    })
  );

  res.json(ordersWithItems);
});

// POST /api/public/order
router.post("/order", requireCafeWifi, publicOrderRateLimiter, async (req, res): Promise<void> => {
  try {
    const { sessionToken, items, customerNote, paymentMethod } = req.body;
    // Monthly accounts were retired on 2026-11-24: "charge to my account" is refused before anything is placed
    if (req.body.chargeToAccount === true) { res.status(410).json({ error: QR_ACCOUNT_RETIRED_MSG }); return; }
    const session = await resolveSession(sessionToken);
    if (!session) { res.status(401).json({ error: "Session expired. Please scan the QR code again." }); return; }

    const [table] = await db.select().from(cafeTablesTable).where(eq(cafeTablesTable.id, session.tableId)).limit(1);
    if (!table) { res.status(404).json({ error: "Table not found" }); return; }
    if (!table.isOccupied) {
      await db.delete(tableSessionsTable).where(eq(tableSessionsTable.id, session.id));
      res.status(403).json({ error: "This table has been closed. Please ask staff for assistance." });
      return;
    }

    const checked = checkOrderItems(items);
    if ("error" in checked) { res.status(400).json({ error: checked.error }); return; }
    let totalAmount = 0;
    const resolvedItems: Array<{ menuItemId: number; quantity: number; unitPrice: number; subtotal: number; notes?: string }> = [];

    for (const item of checked.items) {
      const [menuItem] = await db.select().from(menuItemsTable).where(eq(menuItemsTable.id, item.menuItemId)).limit(1);
      if (!menuItem || !menuItem.isAvailable) continue; // a phone may still show an item taken off the menu
      const unitPrice = parseFloat(String(menuItem.price));
      const subtotal = unitPrice * item.quantity;
      totalAmount += subtotal;
      resolvedItems.push({ menuItemId: item.menuItemId, quantity: item.quantity, unitPrice, subtotal, notes: item.notes });
    }
    if (!resolvedItems.length) { res.status(400).json({ error: "None of these items is on the menu any more. Please refresh the menu." }); return; }

    // ── Place each order only once: a repeated request id returns the order already made ──
    const requestId: string | undefined = typeof req.body.requestId === "string" && req.body.requestId.length >= 8 ? req.body.requestId.slice(0, 80) : undefined;
    if (requestId) {
      const claim = await claimOrderRequest(requestId);
      if (claim.state === "done") {
        const [previous] = await db.select().from(ordersTable).where(eq(ordersTable.id, claim.orderId));
        res.json({ success: true, orderId: claim.orderId, totalAmount: previous ? parseFloat(String(previous.totalAmount)) : 0, duplicate: true });
        return;
      }
      if (claim.state === "busy") {
        res.status(409).json({ error: "Your order is already being placed. Please wait a moment." });
        return;
      }
    }

    // ── One bill per table visit: join the table's open unpaid bill as a new KOT ──
    // Rehearsal 1B (blocker): the same lock as the staff route (routes/orders.ts): a table's KOTs go one at a time, the
    // total is raised in SQL and the items are written in the same transaction, so no amount is lost and no KOT repeats.
    const costs: Record<string, unknown>[] = [];
    for (const item of resolvedItems) costs.push(await itemCostFields(item.menuItemId));
    const { order, openBill, kotNo } = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('table-bill'), ${Number(table.id)})`);
      const [openBill] = await tx.select().from(ordersTable)
        .where(and(eq(ordersTable.tableId, table.id), eq(ordersTable.paymentStatus, "pending"), eq(ordersTable.isNc, false), eq(ordersTable.accountBill, false), sql`${ordersTable.orderStatus} <> 'cancelled'`))
        .orderBy(desc(ordersTable.createdAt)).limit(1).for("update");
      let kotNo = 1;
      if (openBill) {
        const [m] = await tx.select({ maxKot: sql<number>`COALESCE(MAX(${orderItemsTable.kotNumber}), 0)` }).from(orderItemsTable).where(eq(orderItemsTable.orderId, openBill.id));
        const [c] = await tx.select({ maxKot: sql<number>`COALESCE(MAX(${orderKotCancellationsTable.kotNumber}), 0)` }).from(orderKotCancellationsTable).where(eq(orderKotCancellationsTable.orderId, openBill.id));
        kotNo = Math.max(Number(m?.maxKot ?? 0), Number(c?.maxKot ?? 0)) + 1;
      }
      const [order] = openBill ? await tx.update(ordersTable).set({
        totalAmount: sql`${ordersTable.totalAmount} + ${String(totalAmount)}::numeric`,
        notes: [openBill.notes, customerNote].filter(Boolean).join(" | ") || null,
        orderStatus: "pending",
      }).where(eq(ordersTable.id, openBill.id)).returning() : await tx.insert(ordersTable).values({
        accountBill: false,
        tableId: table.id,
        totalAmount: String(totalAmount),
        paymentMethod: paymentMethod ?? "cash",
        paymentStatus: "pending",
        orderStatus: "pending",
        notes: customerNote ?? null,
      }).returning();
      for (const [i, item] of resolvedItems.entries()) {
        await tx.insert(orderItemsTable).values({
          orderId: order.id,
          menuItemId: item.menuItemId,
          quantity: item.quantity,
          unitPrice: String(item.unitPrice),
          subtotal: String(item.subtotal),
          notes: item.notes ?? null,
          kotNumber: kotNo, kotAt: new Date(), kotNote: customerNote ?? null, kotBy: null, kotTable: null,
          ...costs[i],
        });
      }
      return { order, openBill, kotNo };
    });

    for (const item of resolvedItems) {
      const recipes = await expandRecipeLines(item.menuItemId);
      for (const recipe of recipes) {
        // migration 042: the part used through a prepared item is its own Stock Log row (recipe_component)
        const { direct, component } = splitUse(recipe, parseFloat(String(recipe.quantityRequired)) * item.quantity);
        await takeForSale(db, recipe.inventoryItemId, direct, component, { reason: `QR Order #${order.id}${kotNo > 1 ? ` · KOT ${kotNo}` : ""} (${table.name || `Table ${table.tableNumber}`})`, menuItemId: item.menuItemId, orderId: order.id });
      }
    }

    await applyPrepWaste(order.id, resolvedItems, `QR Order #${order.id} (${table.name || `Table ${table.tableNumber}`})`, "QR order", kotNo);
    if (requestId) await completeOrderRequest(requestId, order.id, kotNo, !!openBill);
    res.json({ success: true, orderId: order.id, totalAmount, onAccount: false });
  } catch (err) {
    serverError(res, err, "QR order", "Your order could not be sent. Please try again, or ask a staff member.");
  }
});

// POST /api/public/request
router.post("/request", requireCafeWifi, publicOrderRateLimiter, async (req, res): Promise<void> => {
  try {
    const { sessionToken, requestType } = req.body;
    if (!["waiter", "bill"].includes(requestType)) { res.status(400).json({ error: "Invalid request type" }); return; }
    const session = await resolveSession(sessionToken);
    if (!session) { res.status(401).json({ error: "Session expired" }); return; }

    const COOLDOWN_MS = 5 * 60 * 1000;

    // Check the most recent request of this type for this table, regardless
    // of resolved status — enforces a real cooldown, not just "no duplicates
    // while pending" (which could be bypassed once staff resolved it).
    const [lastRequest] = await db.select().from(tableRequestsTable)
      .where(and(eq(tableRequestsTable.tableId, session.tableId), eq(tableRequestsTable.requestType, requestType)))
      .orderBy(desc(tableRequestsTable.createdAt))
      .limit(1);

    if (lastRequest) {
      const elapsed = Date.now() - new Date(lastRequest.createdAt).getTime();
      if (elapsed < COOLDOWN_MS) {
        const secondsLeft = Math.ceil((COOLDOWN_MS - elapsed) / 1000);
        const minutesLeft = Math.ceil(secondsLeft / 60);
        res.status(429).json({ error: `Please wait ${minutesLeft} more minute${minutesLeft === 1 ? "" : "s"} before requesting again.` });
        return;
      }
    }

    await db.insert(tableRequestsTable).values({ tableId: session.tableId, requestType });
    res.json({ success: true });
  } catch (err) {
    serverError(res, err, "QR table request", "Your request could not be sent. Please try again, or ask a staff member.");
  }
});

// POST /api/public/loyalty/request-otp
// Sends a 6-digit OTP to the customer's email for loyalty verification.
// Rate limited to prevent spam — max 30/min by the existing publicOrderRateLimiter.
router.post("/loyalty/request-otp", requireCafeWifi, publicOrderRateLimiter, async (req, res): Promise<void> => {
  try {
    const { phone, email } = req.body;
    if (!phone || !email) { res.status(400).json({ error: "Phone and email are required" }); return; }

    const [customer] = await db
      .select()
      .from(loyaltyCustomersTable)
      .where(and(eq(loyaltyCustomersTable.phone, phone), eq(loyaltyCustomersTable.kind, "member"), eq(loyaltyCustomersTable.archived, false)))
      .limit(1);

    if (!customer) {
      res.status(404).json({ error: "No loyalty account found for this phone number. Please ask staff to register you." });
      return;
    }

    const RESET_WINDOW_MS = 60 * 60 * 1000; // 1 hour — if last request was over 1hr ago, reset count
    const RESEND_GAP_MS = 60 * 1000;
    const FREE_CODES_PER_HOUR = 3;

    // Find existing record for this phone+email pair (verified or not)
    const [existing] = await db
      .select()
      .from(loyaltyEmailVerificationsTable)
      .where(and(
        eq(loyaltyEmailVerificationsTable.phone, phone),
        eq(loyaltyEmailVerificationsTable.email, email)
      ))
      .limit(1);

    let requestCount = 1;

    if (existing) {
      const timeSinceLastRequest = Date.now() - new Date(existing.lastRequestedAt).getTime();

      // A member who signed in successfully is not abusing the codes: their count starts again (owner, 2026-11-28).
      if (timeSinceLastRequest < RESET_WINDOW_MS && !existing.verified) {
        // A new code may be asked for 1 minute after the last one (it replaces the old code)
        if (timeSinceLastRequest < RESEND_GAP_MS) {
          const secondsLeft = Math.ceil((RESEND_GAP_MS - timeSinceLastRequest) / 1000);
          res.status(429).json({ error: `A code was just sent. Check your email, or ask for a new code in ${secondsLeft} seconds.` });
          return;
        }

        // The first 3 codes in an hour need only that minute; then 10, 20, 30... minutes after the last one
        requestCount = existing.requestCount + 1;
        const cooldownMinutes = Math.max(0, requestCount - FREE_CODES_PER_HOUR) * 10;

        if (cooldownMinutes > 0) {
          const cooldownEndsAt = new Date(existing.lastRequestedAt).getTime() + cooldownMinutes * 60 * 1000;
          const msLeft = cooldownEndsAt - Date.now();
          if (msLeft > 0) {
            const minutesLeft = Math.ceil(msLeft / 60000);
            res.status(429).json({
              error: `Too many verification requests. Please wait ${minutesLeft} more minute${minutesLeft === 1 ? "" : "s"} before requesting a new code.`
            });
            return;
          }
        }
      } else {
        // Over 1 hour since last request — reset the count
        requestCount = 1;
      }

      // Delete old record before inserting fresh one
      await db.delete(loyaltyEmailVerificationsTable)
        .where(eq(loyaltyEmailVerificationsTable.id, existing.id));
    }

    // Generate new OTP
    const otp = String(randomInt(100000, 999999));
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

    await db.insert(loyaltyEmailVerificationsTable).values({
      phone,
      email,
      otp,
      expiresAt,
      verified: false,
      requestCount,
      lastRequestedAt: new Date(),
    });

    const mail = await sendMail({
      from: FROM_EMAIL,
      to: email,
      subject: "Your LHC Cafe loyalty verification code",
      html: `
        <div style="font-family:sans-serif;max-width:400px;margin:0 auto;padding:32px;background:#fdf8f0;border-radius:12px;">
          <h2 style="color:#1A0F0A;margin-bottom:8px;">LHC Cafe</h2>
          <p style="color:#5a4a3a;font-size:14px;margin-bottom:24px;">Sulimha Durbar · Patan</p>
          <p style="color:#1A0F0A;font-size:15px;margin-bottom:16px;">Your verification code for loyalty points redemption:</p>
          <div style="background:#C8873A;color:#fff;font-size:36px;font-weight:bold;letter-spacing:0.2em;text-align:center;padding:20px;border-radius:8px;margin-bottom:20px;">
            ${otp}
          </div>
          <p style="color:#7a6a5a;font-size:13px;">This code expires in <strong>10 minutes</strong>.</p>
          <p style="color:#7a6a5a;font-size:13px;">If you didn't request this, please ignore this email.</p>
        </div>
      `,
    });

    // small-hardening-2: the code row stays (it counts against the limit), but the guest is told it was not sent
    if (!mail.sent) { res.status(502).json({ sent: false, error: "The code could not be emailed just now. Please try again in a minute, or ask staff." }); return; }
    res.json({ success: true, message: "OTP sent to your email" });
  } catch (err) {
    serverError(res, err, "QR sign-in code email", "The sign-in code email could not be sent. Please try again in a minute.");
  }
});

// POST /api/public/loyalty/verify-otp
// Verifies the OTP and returns the customer's loyalty points if correct.
// Monthly accounts were retired on 2026-11-24. The QR page no longer binds a verified customer to the session
// (that existed only for "charge to my account"); old rows in qr_session_customers are kept. Old pages that still
// ask for the account get a plain "no monthly account" answer.
router.get("/loyalty/account", requireCafeWifi, publicOrderRateLimiter, async (_req, res): Promise<void> => {
  res.json({ paysMonthly: false, openBill: null, retired: true });
});

router.post("/loyalty/verify-otp", requireCafeWifi, publicOrderRateLimiter, async (req, res): Promise<void> => {
  try {
    const { phone, email, otp, sessionToken } = req.body;
    if (!phone || !email || !otp) { res.status(400).json({ error: "Phone, email and OTP are required" }); return; }

    const [verification] = await db
      .select()
      .from(loyaltyEmailVerificationsTable)
      .where(and(
        eq(loyaltyEmailVerificationsTable.phone, phone),
        eq(loyaltyEmailVerificationsTable.email, email),
        eq(loyaltyEmailVerificationsTable.verified, false)
      ))
      .limit(1);

    if (!verification) {
      res.status(400).json({ error: "No pending verification found. Please request a new code." });
      return;
    }

    if (new Date() > verification.expiresAt) {
      await db.delete(loyaltyEmailVerificationsTable).where(eq(loyaltyEmailVerificationsTable.id, verification.id));
      res.status(400).json({ error: "Verification code has expired. Please request a new one." });
      return;
    }

    if (verification.otp !== otp.trim()) {
      res.status(400).json({ error: "Incorrect verification code. Please try again." });
      return;
    }

    // Mark verified
    await db.update(loyaltyEmailVerificationsTable)
      .set({ verified: true })
      .where(eq(loyaltyEmailVerificationsTable.id, verification.id));

    // Return customer's loyalty info
    const [customer] = await db
      .select()
      .from(loyaltyCustomersTable)
      .where(and(eq(loyaltyCustomersTable.phone, phone), eq(loyaltyCustomersTable.kind, "member"), eq(loyaltyCustomersTable.archived, false)))
      .limit(1);

    if (!customer) {
      res.status(404).json({ error: "Loyalty account not found" });
      return;
    }

    // the phone stays signed in for this table opening (GET /loyalty/me), so leaving the browser does not sign them out
    const session = sessionToken ? await resolveSession(String(sessionToken)) : null;
    const loyaltyToken = session ? signQrLoyalty({ cid: customer.id, tid: session.tableId, op: session.tableOpenedAt ?? null }) : null;
    res.json({ success: true, customer: loyaltyView(customer), loyaltyToken });
  } catch (err) {
    serverError(res, err, "QR sign-in code check", "The code could not be checked just now. Please try again.");
  }
});

// GET /api/public/loyalty/me?sessionToken=..&loyaltyToken=..: the member signed in on this phone, while the table
// opening that signed them in lasts. 401 when it has ended (the page then shows the sign-in form again).
router.get("/loyalty/me", requireCafeWifi, publicOrderRateLimiter, async (req, res): Promise<void> => {
  res.set("Cache-Control", "no-store");
  // step 8 (7.2): the tokens come in headers so they stay out of URLs and logs; the query form is kept for phones that
  // still have the old page open (shortcut: drop it one release later, once no old page can be open)
  const { sessionToken, loyaltyToken } = tokensOf(req);
  const session = sessionToken ? await resolveSession(String(sessionToken)) : null;
  const customer = session ? await signedInMember(loyaltyToken, session) : null;
  if (!customer) { res.status(401).json({ error: "Please verify your loyalty account again." }); return; }
  res.json({ customer: loyaltyView(customer) });
});

// POST /api/public/loyalty/register
// New customer signs up from the QR page.
router.post("/loyalty/register", requireCafeWifi, publicOrderRateLimiter, async (req, res): Promise<void> => {
  try {
    const { name, phone, email } = req.body;
    if (!name || !phone || !email) {
      res.status(400).json({ error: "Name, phone and email are all required" });
      return;
    }

    const [existingPhone] = await db
      .select()
      .from(loyaltyCustomersTable)
      .where(eq(loyaltyCustomersTable.phone, phone))
      .limit(1);

    // 3f (owner, 2026-11-28): a hotel guest who signs up becomes a member and keeps their stays and points. The public
    // page shows only the member's name, phone and points: never stays, rooms or invoices.
    if (existingPhone?.kind === "hotel_guest" || existingPhone?.kind === "student") { // 6a-fix: a student too
      // 3f-fix: keep the name staff entered (it is on the guest's invoices and statements); take only the email
      const r = await promoteGuest(db, existingPhone.id, phone, email, null, "QR sign-up");
      if ("error" in r) { res.status(r.status).json({ error: r.error }); return; }
      res.status(201).json({ success: true, customer: { id: r.customer.id, name: r.customer.name, phone: r.customer.phone, totalPoints: r.customer.totalPoints, loopNumber: r.customer.loopNumber ?? 1 } });
      return;
    }
    if (existingPhone) {
      res.status(400).json({ error: "A loyalty account already exists for this phone number." });
      return;
    }

    const [existingEmail] = await db
      .select()
      .from(loyaltyCustomersTable)
      .where(and(eq(loyaltyCustomersTable.email, email), eq(loyaltyCustomersTable.kind, "member")))
      .limit(1);

    if (existingEmail) {
      res.status(400).json({ error: "A loyalty account already exists for this email address." });
      return;
    }

    const [customer] = await db
      .insert(loyaltyCustomersTable)
      .values({ name, phone, email })
      .returning();

    res.status(201).json({ success: true, customer: { id: customer.id, name: customer.name, phone: customer.phone, totalPoints: customer.totalPoints, loopNumber: 1 } });
  } catch (err) {
    serverError(res, err, "QR member sign-up", "Signing up did not work just now. Please try again, or ask a staff member.");
  }
});

// GET /api/public/loyalty/rewards: the active reward levels for the QR page (no customer data)
router.get("/loyalty/rewards", requireCafeWifi, publicOrderRateLimiter, async (_req, res): Promise<void> => {
  res.json((await loyaltyRewards(true)).map(r => ({ level: r.level, name: r.name, pointsRequired: r.pointsRequired, reward: r.reward, repeatReward: r.repeatReward, resetsCycle: r.resetsCycle })));
});

// GET /api/public/events: the active Events rewards and the rules for the QR page (owner, 2026-12-13; nothing hard-coded)
router.get("/events", requireCafeWifi, publicOrderRateLimiter, async (_req, res): Promise<void> => {
  res.json({ rules: await eventRules(), steps: await eventSteps(), rewards: (await eventRewards(true)).map(r => ({ kind: r.kind, threshold: r.threshold, name: r.name, drinkMaxPrice: r.drinkMaxPrice })) });
});

// GET /api/public/loyalty/points-rule: how points are earned, so the QR page never repeats the number (owner, 2026-12-13)
router.get("/loyalty/points-rule", requireCafeWifi, publicOrderRateLimiter, (_req, res): void => { res.json({ rsPerPoint: RS_PER_POINT }); });

// POST /api/public/loyalty/redeem
router.post("/loyalty/redeem", requireCafeWifi, publicOrderRateLimiter, async (req, res): Promise<void> => {
  try {
    const { sessionToken, loyaltyCustomerId, level } = req.body;
    if (!sessionToken || !loyaltyCustomerId || !level) {
      res.status(400).json({ error: "sessionToken, loyaltyCustomerId and level are required" });
      return;
    }

    const session = await resolveSession(sessionToken);
    if (!session) {
      res.status(401).json({ error: "Session expired. Please scan the QR code again." });
      return;
    }

    const tier = (await loyaltyRewards(true)).find(t => t.level === Number(level));
    if (!tier) { res.status(400).json({ error: "Invalid reward level" }); return; }

    // the points belong to the member who verified the email code on this phone (not any customer id sent in)
    const customer = await signedInMember(req.body.loyaltyToken, session);
    if (!customer || customer.id !== Number(loyaltyCustomerId)) {
      res.status(401).json({ error: "Please verify your loyalty account again before redeeming." });
      return;
    }

    // One redemption is one transaction (fix-qr-redeem-transaction): the member's row is locked first, so a double tap
    // or a retry waits and then finds the redemption made, and a failure part-way leaves nothing written.
    type Outcome = { status: number; body: Record<string, unknown> };
    const outcome: Outcome = await db.transaction(async (tx): Promise<Outcome> => {
      const [c] = await tx.select().from(loyaltyCustomersTable).where(eq(loyaltyCustomersTable.id, customer.id)).for("update");
      if (!c) return { status: 401, body: { error: "Please verify your loyalty account again before redeeming." } };

      // Check customer has enough points for this tier
      if (c.totalPoints < tier.pointsRequired) {
        return { status: 400, body: { error: `You need ${tier.pointsRequired} points to unlock this reward. You have ${c.totalPoints}.` } };
      }

      // Check this level hasn't already been redeemed in the current cycle
      const [existingRedemption] = await tx
        .select()
        .from(loyaltyRedemptionsTable)
        .where(and(
          eq(loyaltyRedemptionsTable.loyaltyCustomerId, loyaltyCustomerId),
          eq(loyaltyRedemptionsTable.level, level),
          eq(loyaltyRedemptionsTable.loopNumber, c.loopNumber)
        ))
        .limit(1);
      if (existingRedemption) return { status: 400, body: { error: "You have already redeemed this reward in the current cycle." } };

      // Find the most recent active unpaid order for this table (locked, so two notes never overwrite each other)
      const [order] = await tx
        .select()
        .from(ordersTable)
        .where(and(visitOrders(session), eq(ordersTable.paymentStatus, "pending"), sql`${ordersTable.orderStatus} <> 'cancelled'`)) // this visit's open bill only
        .orderBy(desc(ordersTable.createdAt))
        .limit(1)
        .for("update");
      if (!order) return { status: 404, body: { error: "No active order found for this table. Please place an order first." } };

      // Build the reward note
      const isLoop2Plus = c.loopNumber >= 2 && tier.resetsCycle && !!tier.repeatReward;
      const rewardNote = isLoop2Plus
        ? `🏆 LEGACY REWARD (Loop ${c.loopNumber}): ${tier.repeatReward} — ask your server to apply`
        : `🎁 Loyalty Reward ${tier.name}: ${tier.reward} — please ask your server`;

      // Append to order notes
      const updatedNotes = [order.notes, rewardNote].filter(Boolean).join(" | ");
      await tx.update(ordersTable)
        .set({ notes: updatedNotes, loyaltyCustomerId: loyaltyCustomerId })
        .where(eq(ordersTable.id, order.id));

      // Record the redemption
      await tx.insert(loyaltyRedemptionsTable).values({
        loyaltyCustomerId,
        level,
        loopNumber: c.loopNumber,
        orderId: order.id,
        pointsDeducted: tier.resetsCycle ? tier.pointsRequired : null,
      });

      // The level that ends the cycle (was level 5, 1000 points): takes off its points and starts a new cycle
      let updatedCustomer = c;
      if (tier.resetsCycle) {
        const [updated] = await tx.update(loyaltyCustomersTable)
          .set({ totalPoints: Math.max(0, c.totalPoints - tier.pointsRequired), loopNumber: c.loopNumber + 1 })
          .where(eq(loyaltyCustomersTable.id, c.id))
          .returning();
        updatedCustomer = updated;
      }

      return { status: 200, body: {
        success: true,
        orderId: order.id,
        level,
        reward: rewardNote,
        remainingPoints: updatedCustomer.totalPoints,
        loopNumber: updatedCustomer.loopNumber,
        cycleComplete: tier.resetsCycle,
      } };
    });
    res.status(outcome.status).json(outcome.body);
  } catch (err) {
    // the (customer, level, cycle) unique key, where the database has it, answers as the check above does
    if ((err as { code?: string })?.code === "23505" || (err as { cause?: { code?: string } })?.cause?.code === "23505") {
      res.status(400).json({ error: "You have already redeemed this reward in the current cycle." });
      return;
    }
    serverError(res, err, "QR reward redemption", "The reward could not be redeemed just now. Please ask a staff member to check your points before trying again.");
  }
});

// GET /api/public/loyalty/redemptions?loyaltyCustomerId=x&loopNumber=x
// Returns which levels have already been redeemed in the current cycle
router.get("/loyalty/redemptions", requireCafeWifi, publicOrderRateLimiter, async (req, res): Promise<void> => {
  try {
    // step 8 (7.2): only the member signed in on this phone (the loyalty token), never any customer id from the URL
    const { sessionToken, loyaltyToken } = tokensOf(req);
    const session = sessionToken ? await resolveSession(String(sessionToken)) : null;
    const member = session ? await signedInMember(loyaltyToken, session) : null;
    if (!member) { res.status(401).json({ error: "Please verify your loyalty account again." }); return; }
    const loyaltyCustomerId = member.id;
    const { loopNumber } = req.query;
    if (!loopNumber) { res.status(400).json({ error: "loopNumber required" }); return; }
    const redemptions = await db
      .select()
      .from(loyaltyRedemptionsTable)
      .where(and(
        eq(loyaltyRedemptionsTable.loyaltyCustomerId, loyaltyCustomerId),
        eq(loyaltyRedemptionsTable.loopNumber, parseInt(loopNumber as string))
      ));
    res.json(redemptions.map(r => r.level));
  } catch (err) {
    serverError(res, err, "QR rewards list", "Your rewards could not be loaded. Please try again.");
  }
});

export default router;
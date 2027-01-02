import { createHash } from "node:crypto";
import { Router } from "express";
import { checkOrderItems } from "../lib/orderItems";
import { db, cardRefundsTable, orderPaymentsTable, ordersTable, orderItemsTable, orderDiscountsTable, menuItemsTable, inventoryItemsTable, inventoryLogsTable, recipesTable, loyaltyCustomersTable, cafeTablesTable, tableSessionsTable, loyaltyRedemptionsTable, orderCorrectionsTable, billPrintLogsTable, invoiceSequencesTable, wasteLogsTable, orderKotCancellationsTable, roomStaysTable, creditNotesTable } from "@workspace/db";
import { eq, and, or, gte, lte, desc, sql, inArray, notInArray, isNull } from "drizzle-orm";
import { pendingTableRequests } from "./tableRequests";
import { authenticate, requireAdmin, requireAdminOrSupervisor } from "../middlewares/auth";
import { once, claimRequest } from "../lib/requestOnce";
import { mayReprintDirectly, maySeeDoc, useApproval, ReprintRefused } from "../lib/reprints";
import { can } from "../lib/access";
import { applyPrepWaste } from "../lib/prepWaste";
import { claimOrderRequest, completeOrderRequest, releaseOrderRequest } from "../lib/idempotency";
import { itemCostFields } from "../lib/costing";
import { attachOperatingCosts } from "../lib/opcosting";
import { hideCosts } from "../middlewares/hideCosts";
import { takeForSale, splitUse, recipesFor, moveStockForSold } from "../lib/stockMoves";
import { expandRecipeLines } from "../lib/ingredientUsage";
import { nextInvoiceNumber } from "../lib/fiscal";
import { MONTHLY_RETIRED_MSG } from "../lib/monthlyRetired";
import { validateSplit, partsFor, summaryMethod, creditAmountOf, round2, billDiscount, PAYMENT_MODES, MODE_LABEL } from "../lib/payments";
import { logActivity, rs } from "../lib/activity";
import { allocatedByOrder, customerBalances, creditNotesByOrder, syncLoyaltyForOrder } from "../lib/receivables";
import { orderStayEvent, sulimhaId } from "../lib/stayEvents";
import { creditLimitWarning, outstandingOf } from "../lib/receivableRules";
import { breakfastBill, breakfastCost, allocateTotal, stayText, breakfastWarning, type StayInfo } from "../lib/stayRules";
import { stayInfoByOrder } from "../lib/stayInfo";
import { ledgerSettings } from "../lib/ledger";
import { lockGuard, assertOpenPeriod, PeriodLockedError, orderDay, PAID_ORDER_ALT } from "../lib/periodLock";
import { possibleDuplicates, closedDays, recentSameDay, DUPLICATE_WINDOW_MS } from "../lib/orderLogFlags";
import { cashLeftToRefund, refundFromOf, drawerOpenError, recordRefund } from "../lib/cashRefund";
import { cardLeftToRefund, cardMethodOf, planCardRefunds, recordCardRefunds } from "../lib/cardRefund";
import { CANCEL_REASON } from "../lib/reports/vatReturn";
import { audit } from "../lib/audit";
import { creditNotesBetween, creditNoteEffect, reissuedOrderIds, nepalDay, dayRangeUtc, isDay } from "../lib/ledgerData";
import { hotelSettings } from "./stays";
import { saleVat, saleVatOn, nextTaxInvoiceNumber, SaleVatError, taxInvoiceKind } from "../lib/salesVat";
import { bsLabel } from "../lib/fiscal";
import { logger } from "../lib/logger";
import { changeMethod, changesByOrder, methodOptions, MethodRefused, type MethodChange } from "../lib/paymentMethodChange";
import { applyDiscounts, parseDiscount, activeDiscounts, allDiscounts, reverseDiscounts, sumRows, freezeLines, cleanReason, DISCOUNT_REASONS, type NewDiscount, type Applied } from "../lib/discounts";

const router = Router();
// QA 2026-12-02: /orders/abc reached the database as NaN and answered 500
router.param("id", (_req, res, next, v) => { if (/^\d+$/.test(String(v))) next(); else res.status(400).json({ error: "The order number must be a whole number." }); });
router.use(hideCosts(["order_log"]));

// Invoice numbers like 2082/83-00001 (Nepali fiscal year). Atomic: see lib/fiscal.ts.
// Build 12: the activity log's words for an order
const atOf = (o: any) => (o?.tableName ? `table ${o.tableName}` : "take-away");
const billOf = (o: any) => (o?.invoiceNumber ? `bill ${o.invoiceNumber}` : `order #${o?.id}`);
const listOf = (xs: any[]) => xs.map(i => `${i.quantity} x ${i.menuItemName ?? i.name ?? "item"}`).join(", ");
const modeName = (m: string) => MODE_LABEL[m] ?? m;

async function getNextInvoiceNumber(ex?: Parameters<typeof nextInvoiceNumber>[0]): Promise<string> {
  return nextInvoiceNumber(ex);
}

// Payment parts and credit outstanding for a list of orders (orders with no rows fall back to payment_method)
async function paymentInfo(orders: { id: number; totalAmount: unknown; paymentMethod: string | null; paymentStatus: string; isNc: boolean }[]) {
  const ids = orders.map(o => o.id);
  const rows = ids.length ? await db.select().from(orderPaymentsTable).where(inArray(orderPaymentsTable.orderId, ids)).orderBy(orderPaymentsTable.id) : [];
  const byOrder = new Map<number, typeof rows>();
  for (const r of rows) byOrder.set(r.orderId, [...(byOrder.get(r.orderId) ?? []), r]);
  const settled = orders.filter(o => o.paymentStatus === "paid" && !o.isNc);
  const creditIds = settled.filter(o => creditAmountOf(partsFor(o, byOrder.get(o.id))) > 0).map(o => o.id);
  const alloc = await allocatedByOrder(creditIds);
  const notes = await creditNotesByOrder(creditIds);
  // Credit notes for the Order Log (2026-11-27): the notes that reduce the sale (not a Wrong-customer move), their pre-VAT
  // amount for profit, and the move both ways: "movedTo" on the original invoice, "reissueOf" on the re-issued one
  const noteRows = ids.length ? await db.select({
    orderId: creditNotesTable.orderId, noteNo: creditNotesTable.noteNo, noteDate: creditNotesTable.noteDate, kind: creditNotesTable.kind,
    subtotal: creditNotesTable.subtotal, total: creditNotesTable.total, reissuedOrderId: creditNotesTable.reissuedOrderId,
  }).from(creditNotesTable).where(and(eq(creditNotesTable.status, "active"), sql`(${inArray(creditNotesTable.orderId, ids)} OR ${inArray(creditNotesTable.reissuedOrderId, ids)})`)) : [];
  const newIds = noteRows.map(n => n.reissuedOrderId).filter((x): x is number => x != null);
  const invNo = new Map<number, string | null>();
  for (const r of await (newIds.length || noteRows.length ? db.select({ id: ordersTable.id, inv: ordersTable.invoiceNumber }).from(ordersTable).where(inArray(ordersTable.id, [...newIds, ...noteRows.map(n => n.orderId)])) : Promise.resolve([]))) invNo.set(r.id, r.inv);
  const stays = await stayInfoByOrder(ids);
  const changes = await changesByOrder(ids); // 086: payment methods corrected after the payment
  const info = new Map<number, { payments: { mode: string; label: string; amount: number; reference: string | null }[]; creditAmount: number; creditPaid: number; creditNotes: number; creditOutstanding: number;
    stay: StayInfo | null; stayText: string; salesCreditNotes: number; salesCreditNotesNet: number; creditNoteList: { noteNo: string; noteDate: string; kind: string; total: number }[]; movedTo: string | null; reissueOf: string | null; paymentMethodChanges: MethodChange[] }>();
  for (const o of orders) {
    const parts = o.paymentStatus === "paid" && !o.isNc ? partsFor(o, byOrder.get(o.id)) : [];
    const creditAmount = creditAmountOf(parts);
    const creditPaid = alloc.get(o.id) ?? 0;
    const cn = notes.get(o.id) ?? 0;
    const mine = noteRows.filter(n => n.orderId === o.id);
    const counted = mine.filter(n => n.kind !== "reissue");
    const move = mine.find(n => n.kind === "reissue");
    const from = noteRows.find(n => n.kind === "reissue" && n.reissuedOrderId === o.id);
    info.set(o.id, {
      payments: parts.map(p => ({ mode: p.mode, label: MODE_LABEL[p.mode] ?? p.mode, amount: p.amount, reference: p.reference ?? null })),
      creditAmount, creditPaid, creditNotes: cn, creditOutstanding: outstandingOf(creditAmount, cn, creditPaid),
      stay: stays.get(o.id) ?? null, stayText: stayText(stays.get(o.id) ?? null),
      salesCreditNotes: round2(counted.reduce((t, n) => t + parseFloat(String(n.total)), 0)),
      salesCreditNotesNet: round2(counted.reduce((t, n) => t + parseFloat(String(n.subtotal)), 0)),
      creditNoteList: mine.map(n => ({ noteNo: n.noteNo, noteDate: n.noteDate, kind: n.kind, total: round2(parseFloat(String(n.total))) })),
      movedTo: move?.reissuedOrderId ? (invNo.get(move.reissuedOrderId) ?? `#${move.reissuedOrderId}`) : null,
      reissueOf: from ? (invNo.get(from.orderId) ?? `#${from.orderId}`) : null,
      paymentMethodChanges: changes.get(o.id) ?? [],
    });
  }
  return info;
}

const CONVERTED_MSG = "This monthly-account bill was converted into separate credit invoices and is closed. Work with those invoices instead.";

function parseId(raw: string | string[]): number {
  return parseInt(Array.isArray(raw) ? raw[0] : raw, 10);
}

async function getOrderWithItems(orderId: number) {
  const [order] = await db
    .select({
      id: ordersTable.id,
      tableId: ordersTable.tableId,
      tableNumber: cafeTablesTable.tableNumber,
      tableName: cafeTablesTable.name,
      totalAmount: ordersTable.totalAmount,
      paymentMethod: ordersTable.paymentMethod,
      paymentStatus: ordersTable.paymentStatus,
      orderStatus: ordersTable.orderStatus,
      loyaltyCustomerId: ordersTable.loyaltyCustomerId,
      loyaltyCustomerName: loyaltyCustomersTable.name,
      loyaltyCustomerPhone: loyaltyCustomersTable.phone,
      loyaltyCustomerEmail: loyaltyCustomersTable.email,
      loyaltyPointsEarned: ordersTable.loyaltyPointsEarned,
      discountAmount: ordersTable.discountAmount,
      billType: ordersTable.billType,
      vatAmount: ordersTable.vatAmount,
      otherPartyName: ordersTable.otherPartyName,
      otherPartyPan: ordersTable.otherPartyPan,
      nonTaxableAmount: ordersTable.nonTaxableAmount,
      invoiceNumber: ordersTable.invoiceNumber,
      vatRate: ordersTable.vatRate, taxableAmount: ordersTable.taxableAmount, taxInvoiceNo: ordersTable.taxInvoiceNo, taxInvoiceAt: ordersTable.taxInvoiceAt, taxInvoiceKind: ordersTable.taxInvoiceKind, // 5e, IRD
      loyaltyCustomerPan: loyaltyCustomersTable.pan,
      isNc: ordersTable.isNc,
      accountBill: ordersTable.accountBill,
      ncPersonName: ordersTable.ncPersonName,
      ncReason: ordersTable.ncReason,
      createdBy: ordersTable.createdBy,
      notes: ordersTable.notes,
      backdatedAt: ordersTable.backdatedAt,
      paidAt: ordersTable.paidAt,
      createdAt: ordersTable.createdAt,
      updatedAt: ordersTable.updatedAt,
    })
    .from(ordersTable)
    .leftJoin(cafeTablesTable, eq(ordersTable.tableId, cafeTablesTable.id))
    .leftJoin(loyaltyCustomersTable, eq(ordersTable.loyaltyCustomerId, loyaltyCustomersTable.id))
    .where(eq(ordersTable.id, orderId));
  if (order?.taxInvoiceAt) (order as any).taxInvoiceDay = nepalDay(new Date(order.taxInvoiceAt));
  if (order?.taxInvoiceAt) (order as any).taxInvoiceDayBs = bsLabel(nepalDay(new Date(order.taxInvoiceAt)));

  if (!order) return null;

  const items = await db
    .select({
      id: orderItemsTable.id,
      menuItemId: orderItemsTable.menuItemId,
      menuItemName: menuItemsTable.name,
      isBreakfast: menuItemsTable.isBreakfast,
      quantity: orderItemsTable.quantity,
      unitPrice: orderItemsTable.unitPrice,
      subtotal: orderItemsTable.subtotal,
      notes: orderItemsTable.notes,
      kotNumber: orderItemsTable.kotNumber,
      kotAt: orderItemsTable.kotAt,
      kotNote: orderItemsTable.kotNote,
      kotBy: orderItemsTable.kotBy,
      kotTable: orderItemsTable.kotTable,
      unitCost: orderItemsTable.unitCost,
      costComplete: orderItemsTable.costComplete,
      costEstimated: orderItemsTable.costEstimated,
      itemDiscount: orderItemsTable.itemDiscount, billDiscountShare: orderItemsTable.billDiscountShare, netAmount: orderItemsTable.netAmount, // item-discounts
    })
    .from(orderItemsTable)
    .leftJoin(menuItemsTable, eq(orderItemsTable.menuItemId, menuItemsTable.id))
    .where(eq(orderItemsTable.orderId, orderId));

  const corrections = await db.select().from(orderCorrectionsTable).where(eq(orderCorrectionsTable.originalOrderId, orderId)).orderBy(desc(orderCorrectionsTable.createdAt));
  const kotCancellations = await db.select().from(orderKotCancellationsTable).where(eq(orderKotCancellationsTable.orderId, orderId)).orderBy(orderKotCancellationsTable.cancelledAt);
  const pay = (await paymentInfo([order])).get(order.id);
  const discounts = await allDiscounts(db, [orderId]); // item-discounts: every discount row, reversals included
  return { ...order, ...pay, discounts, items: order.isNc ? items.map((i: any) => ({ ...i, ncCost: i.unitCost != null ? Math.round(parseFloat(String(i.unitCost)) * i.quantity * 100) / 100 : null, ncCostComplete: !!i.costComplete })) : items, corrections, kotCancellations };
}

// speed (fix-speed-2): the list GET /orders sends, built once here so the live signal can fingerprint exactly what the Orders page shows
// small-hardening-2 (fix round): a page's "possible duplicate" looks at every bill, not only the page: each bill on the page
// brings the bills on its table (or for its customer, with no table) within 10 minutes either side, whatever the filters,
// as the day view does. That is every twin possibleDuplicates could pick, so a pair split across two pages is still flagged.
async function duplicateNeighbours(pageOrders: { id: number; tableId: number | null; tableIsRoom?: boolean | null; loyaltyCustomerId: number | null; orderStatus: string; createdAt: Date | string }[]) {
  const near = pageOrders.filter(o => o.orderStatus !== "cancelled" && (o.tableId ? !o.tableIsRoom : o.loyaltyCustomerId)).map(o => {
    const at = new Date(o.createdAt).getTime();
    const who = o.tableId ? eq(ordersTable.tableId, o.tableId) : and(isNull(ordersTable.tableId), eq(ordersTable.loyaltyCustomerId, o.loyaltyCustomerId!));
    return and(who, gte(ordersTable.createdAt, new Date(at - DUPLICATE_WINDOW_MS)), lte(ordersTable.createdAt, new Date(at + DUPLICATE_WINDOW_MS)));
  });
  if (!near.length) return [];
  const rows = await db.select({ id: ordersTable.id, tableId: ordersTable.tableId, tableIsRoom: cafeTablesTable.isRoom, loyaltyCustomerId: ordersTable.loyaltyCustomerId, orderStatus: ordersTable.orderStatus, createdAt: ordersTable.createdAt })
    .from(ordersTable).leftJoin(cafeTablesTable, eq(cafeTablesTable.id, ordersTable.tableId))
    .where(and(or(...near), notInArray(ordersTable.id, pageOrders.map(o => o.id)), sql`${ordersTable.orderStatus} <> 'cancelled'`));
  if (!rows.length) return [];
  const items = await db.select({ orderId: orderItemsTable.orderId, menuItemId: orderItemsTable.menuItemId, quantity: orderItemsTable.quantity })
    .from(orderItemsTable).where(inArray(orderItemsTable.orderId, rows.map(r => r.id)));
  return rows.map(r => ({ ...r, items: items.filter(i => i.orderId === r.id) }));
}

async function buildOrderList(conditions: any[], viewerRole: string | undefined, page?: { limit: number; offset: number }) {
  const ordersQ = db
    .select({
      id: ordersTable.id,
      tableId: ordersTable.tableId,
      tableNumber: cafeTablesTable.tableNumber,
      tableName: cafeTablesTable.name,
      tableIsRoom: cafeTablesTable.isRoom,
      totalAmount: ordersTable.totalAmount,
      paymentMethod: ordersTable.paymentMethod,
      paymentStatus: ordersTable.paymentStatus,
      orderStatus: ordersTable.orderStatus,
      loyaltyCustomerId: ordersTable.loyaltyCustomerId,
      loyaltyCustomerName: loyaltyCustomersTable.name,
      loyaltyCustomerPhone: loyaltyCustomersTable.phone,
      loyaltyCustomerEmail: loyaltyCustomersTable.email,
      loyaltyPointsEarned: ordersTable.loyaltyPointsEarned,
      discountAmount: ordersTable.discountAmount,
      billType: ordersTable.billType,
      vatAmount: ordersTable.vatAmount,
      otherPartyName: ordersTable.otherPartyName,
      otherPartyPan: ordersTable.otherPartyPan,
      nonTaxableAmount: ordersTable.nonTaxableAmount,
      invoiceNumber: ordersTable.invoiceNumber,
      vatRate: ordersTable.vatRate, taxableAmount: ordersTable.taxableAmount, taxInvoiceNo: ordersTable.taxInvoiceNo, taxInvoiceAt: ordersTable.taxInvoiceAt, taxInvoiceKind: ordersTable.taxInvoiceKind, // 5e, IRD
      loyaltyCustomerPan: loyaltyCustomersTable.pan,
      isNc: ordersTable.isNc,
      accountBill: ordersTable.accountBill,
      ncPersonName: ordersTable.ncPersonName,
      ncReason: ordersTable.ncReason,
      createdBy: ordersTable.createdBy,
      notes: ordersTable.notes,
      backdatedAt: ordersTable.backdatedAt,
      paidAt: ordersTable.paidAt,
      createdAt: ordersTable.createdAt,
      updatedAt: ordersTable.updatedAt,
    })
    .from(ordersTable)
    .leftJoin(cafeTablesTable, eq(ordersTable.tableId, cafeTablesTable.id))
    .leftJoin(loyaltyCustomersTable, eq(ordersTable.loyaltyCustomerId, loyaltyCustomersTable.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(sql`COALESCE(${ordersTable.backdatedAt}, ${ordersTable.createdAt})`), desc(ordersTable.id)) // id: pages never skip or repeat a tie
    .$dynamic();
  // small-hardening-2: the Order Log's All history comes in pages (Load more); without a limit the whole list, as before
  const ordersList = page ? await ordersQ.limit(page.limit).offset(page.offset) : await ordersQ;

  // 5e: the tax invoice's Nepal day, in AD and BS, for the reprint
  for (const o of ordersList as any[]) if (o.taxInvoiceAt) { o.taxInvoiceDay = nepalDay(new Date(o.taxInvoiceAt)); o.taxInvoiceDayBs = bsLabel(o.taxInvoiceDay); }
  // speed 2026-11-30: the lines, corrections and cancelled KOTs of every order in 3 queries (was 3 per order); big lists
  // go in parts of 5,000 so no single statement carries tens of thousands of parameters
  const ids = ordersList.map(o => o.id);
  const chunks = <T,>(xs: T[], n = 5000) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
  const payInfo = new Map<number, any>();
  for (const part of chunks(ordersList)) for (const [k, v] of await paymentInfo(part)) payInfo.set(k, v);
  const group = <T extends Record<string, any>>(rows: T[], key: keyof T) => { const m = new Map<number, T[]>(); for (const r of rows) { const k = Number(r[key]); const a = m.get(k); if (a) a.push(r); else m.set(k, [r]); } return m; };
  const allItems: any[] = [], allCorrections: any[] = [], allKotCancels: any[] = [], allDiscountRows: any[] = [];
  for (const part of chunks(ids)) {
    allItems.push(...await db
        .select({
          id: orderItemsTable.id,
          orderId: orderItemsTable.orderId,
          menuItemId: orderItemsTable.menuItemId,
          menuItemName: menuItemsTable.name,
          isBreakfast: menuItemsTable.isBreakfast,
          quantity: orderItemsTable.quantity,
          unitPrice: orderItemsTable.unitPrice,
          subtotal: orderItemsTable.subtotal,
          notes: orderItemsTable.notes,
          kotNumber: orderItemsTable.kotNumber,
          kotAt: orderItemsTable.kotAt,
          kotNote: orderItemsTable.kotNote,
          kotBy: orderItemsTable.kotBy,
          kotTable: orderItemsTable.kotTable,
          unitCost: orderItemsTable.unitCost,
          costComplete: orderItemsTable.costComplete,
          costEstimated: orderItemsTable.costEstimated,
          itemDiscount: orderItemsTable.itemDiscount, billDiscountShare: orderItemsTable.billDiscountShare, netAmount: orderItemsTable.netAmount, // item-discounts
        })
        .from(orderItemsTable)
        .leftJoin(menuItemsTable, eq(orderItemsTable.menuItemId, menuItemsTable.id))
        .where(inArray(orderItemsTable.orderId, part)).orderBy(orderItemsTable.id));
    allCorrections.push(...await db.select().from(orderCorrectionsTable).where(inArray(orderCorrectionsTable.originalOrderId, part)).orderBy(desc(orderCorrectionsTable.createdAt)));
    allKotCancels.push(...await db.select().from(orderKotCancellationsTable).where(inArray(orderKotCancellationsTable.orderId, part)).orderBy(orderKotCancellationsTable.cancelledAt));
    allDiscountRows.push(...await allDiscounts(db, part));
  }
  const itemsOf = group(allItems, "orderId"), correctionsOf = group(allCorrections, "originalOrderId"), kotCancelsOf = group(allKotCancels, "orderId"), discountsOf = group(allDiscountRows, "orderId");
  const ordersWithItems = ordersList.map((order) => {
      const items = itemsOf.get(order.id) ?? [];
      const corrections = correctionsOf.get(order.id) ?? [];
      const kotCancellations = kotCancelsOf.get(order.id) ?? [];
      return { ...order, ...payInfo.get(order.id), discounts: discountsOf.get(order.id) ?? [], items: order.isNc ? items.map((i: any) => ({ ...i, ncCost: i.unitCost != null ? Math.round(parseFloat(String(i.unitCost)) * i.quantity * 100) / 100 : null, ncCostComplete: !!i.costComplete })) : items, corrections, kotCancellations };
    });

  // owner, 2026-12-13 (Order log): a possible duplicate of another order of the list, and whether the bill's day is closed to a cancel
  const dupOf = possibleDuplicates(page ? [...ordersWithItems, ...(await duplicateNeighbours(ordersWithItems as any[]))] : ordersWithItems as any[]);
  const closed = await closedDays(ordersWithItems.filter(o => o.paymentStatus === "paid").map(o => orderDay(o as any)));
  for (const o of ordersWithItems as any[]) { o.possibleDuplicateOf = dupOf.get(o.id) ?? null; o.dayClosed = o.paymentStatus === "paid" && closed.has(orderDay(o)); o.billToday = orderDay(o) === nepalDay(new Date()); }
  if (viewerRole === "admin" || viewerRole === "accountant") await attachOperatingCosts(ordersWithItems as any[]);
  return ordersWithItems;
}

// small-hardening-2 (fix round): the Order Log's filters as SQL, so All history searches every bill and not only a page.
// Each mirrors the page's own check (pages/order-log.tsx filteredOrders and lib/payments.ts orderHasMode), which still runs
// on the rows, so an older API that ignores these parameters still shows the right bills.
const PAYMENT_FILTERS = ["cash", "nabil_qr", "card", "card_nabil", "card_hbl", "card_sulimha_nabil", "card_sulimha_hbl", "card_legacy", "credit", "credit_open", "split"];
// the modes the page sees: the payment rows of a settled (paid, not NC) bill, else the bill's payment_method
const settledWithRows = sql`(${ordersTable.paymentStatus} = 'paid' AND NOT ${ordersTable.isNc} AND EXISTS (SELECT 1 FROM order_payments p WHERE p.order_id = ${ordersTable.id}))`;
function modeIs(filter: string) {
  const test = (m: any) => filter === "card" ? sql`(${m} IN ('card', 'esewa') OR left(${m}, 5) = 'card_')` : filter === "card_legacy" ? sql`${m} IN ('card', 'esewa')` : sql`${m} = ${filter}`;
  if (filter === "split") return sql`(${settledWithRows} AND (SELECT count(*) FROM order_payments p WHERE p.order_id = ${ordersTable.id}) > 1)`;
  return sql`(CASE WHEN ${settledWithRows} THEN EXISTS (SELECT 1 FROM order_payments p WHERE p.order_id = ${ordersTable.id} AND ${test(sql`p.mode`)}) ELSE COALESCE(${test(ordersTable.paymentMethod)}, false) END)`;
}
const billDay = sql`COALESCE(${ordersTable.backdatedAt}, ${ordersTable.createdAt})`;
export async function orderLogFilters(q: Record<string, unknown>): Promise<{ error: string } | { conditions: any[] }> {
  const s = (k: string) => (typeof q[k] === "string" ? (q[k] as string).trim() : "");
  const conditions: any[] = [];
  const pay = s("payment"), paid = s("paymentStatus"), cat = s("categoryId"), table = s("table").toLowerCase(), staff = s("staff"), cust = s("customerId"), bill = s("bill"), dFrom = s("dayFrom"), dTo = s("dayTo");
  if (pay && !PAYMENT_FILTERS.includes(pay)) return { error: "Unknown payment filter" };
  for (const d of [dFrom, dTo]) if (d) { const t = isDay(d) ? Date.parse(`${d}T00:00:00Z`) : NaN; if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== d) return { error: "Enter the date as YYYY-MM-DD" }; }
  if ((cat && !/^\d+$/.test(cat)) || (cust && !/^\d+$/.test(cust))) return { error: "categoryId and customerId are numbers" };
  if (paid) conditions.push(eq(ordersTable.paymentStatus, paid));
  if (pay && pay !== "credit_open") conditions.push(modeIs(pay));
  if (pay === "credit_open") {
    // "Credit, still owed": the server's own outstanding (credit part less credit notes and receipts) on the credit bills
    const credit = await db.select({ id: ordersTable.id, totalAmount: ordersTable.totalAmount, paymentMethod: ordersTable.paymentMethod, paymentStatus: ordersTable.paymentStatus, isNc: ordersTable.isNc })
      .from(ordersTable).where(and(eq(ordersTable.paymentStatus, "paid"), eq(ordersTable.isNc, false), modeIs("credit")));
    const owed: number[] = [];
    for (let i = 0; i < credit.length; i += 5000) for (const [id, v] of await paymentInfo(credit.slice(i, i + 5000))) if (v.creditOutstanding > 0) owed.push(id);
    conditions.push(owed.length ? inArray(ordersTable.id, owed) : sql`false`);
  }
  if (cat) conditions.push(sql`EXISTS (SELECT 1 FROM order_items oi JOIN menu_items mi ON mi.id = oi.menu_item_id WHERE oi.order_id = ${ordersTable.id} AND mi.category_id = ${Number(cat)})`);
  if (table) conditions.push(sql`EXISTS (SELECT 1 FROM cafe_tables t WHERE t.id = ${ordersTable.tableId} AND (t.table_number::text = ${table} OR lower(t.name) = ${table} OR strpos('table ' || t.table_number, ${table}) > 0))`);
  if (staff) conditions.push(eq(ordersTable.createdBy, staff));
  if (cust) conditions.push(eq(ordersTable.loyaltyCustomerId, Number(cust)));
  if (bill) {
    // the order number (#123 or 123), or part of the invoice number or the tax invoice number
    const n = /^#?\d{1,9}$/.test(bill) ? Number(bill.replace("#", "")) : null, low = bill.toLowerCase();
    conditions.push(sql`(${n != null ? sql`${ordersTable.id} = ${n} OR ` : sql``}strpos(lower(COALESCE(${ordersTable.invoiceNumber}, '')), ${low}) > 0 OR strpos(lower(COALESCE(${ordersTable.taxInvoiceNo}, '')), ${low}) > 0)`);
  }
  if (dFrom) conditions.push(sql`${billDay} >= ${dayRangeUtc(dFrom).from.toISOString()}::timestamptz`);
  if (dTo) conditions.push(sql`${billDay} <= ${dayRangeUtc(dTo).to.toISOString()}::timestamptz`);
  return { conditions };
}

// small-hardening-2 (fix round): every name that entered a bill, for the Order Log's Staff filter over all history
router.get("/orders-staff", authenticate, async (_req, res): Promise<void> => {
  const rows = await db.selectDistinct({ name: ordersTable.createdBy }).from(ordersTable).where(sql`${ordersTable.createdBy} IS NOT NULL AND ${ordersTable.createdBy} <> ''`).orderBy(ordersTable.createdBy);
  res.json(rows.map(r => r.name));
});

router.get("/orders", authenticate, async (req, res): Promise<void> => {
  const { status, date, paymentMethod, active, from, limit, offset } = req.query;
  // fix-pack 2026-12-01: a date that is given but is not a real YYYY-MM-DD day is refused, never silently ignored
  const realDay = (v: unknown) => { if (!isDay(v)) return false; const t = Date.parse(`${v}T00:00:00Z`); return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === v; };
  for (const v of [date, from]) if (v !== undefined && v !== "" && !realDay(v)) { res.status(400).json({ error: "Enter the date as YYYY-MM-DD" }); return; }
  const conditions = [];
  if (status) conditions.push(eq(ordersTable.orderStatus, status as string));
  // speed 2026-11-30: Active Orders polls every 5 s; it asks for the open orders only, not the whole history
  if (active === "1") conditions.push(notInArray(ordersTable.orderStatus, ["completed", "cancelled"]));
  if (paymentMethod) conditions.push(eq(ordersTable.paymentMethod, paymentMethod as string));
  // the Nepal day (was the server's UTC midnight, which put an order at 12:30 am on the day before)
  if (isDay(date)) {
    const { from, to } = dayRangeUtc(date as string);
    conditions.push(gte(ordersTable.createdAt, from));
    conditions.push(lte(ordersTable.createdAt, to));
  }
  // ?from=: from that Nepal day on (the Order Log opens on the last 30 days instead of the whole history)
  if (isDay(from) && !isDay(date)) conditions.push(gte(ordersTable.createdAt, dayRangeUtc(from as string).from));

  const f = await orderLogFilters(req.query as Record<string, unknown>);
  if ("error" in f) { res.status(400).json({ error: f.error }); return; }
  conditions.push(...f.conditions);

  // small-hardening-2: ?limit= (1 to 1000) and ?offset= give one page, newest first; no limit is the whole list, as before.
  // A page also says how many bills match in X-Total-Count (the body stays the list, for older builds)
  let page: { limit: number; offset: number } | undefined;
  if (limit !== undefined) {
    const l = Number(limit), o = offset === undefined ? 0 : Number(offset);
    if (!Number.isInteger(l) || l < 1 || l > 1000 || !Number.isInteger(o) || o < 0) { res.status(400).json({ error: "limit must be 1 to 1000 and offset 0 or more" }); return; }
    page = { limit: l, offset: o };
    const [c] = await db.select({ n: sql<number>`count(*)::int` }).from(ordersTable).where(conditions.length ? and(...conditions) : undefined);
    res.set("X-Total-Count", String(c?.n ?? 0));
    res.set("Access-Control-Expose-Headers", "X-Total-Count");
  }
  res.json(await buildOrderList(conditions, (req as any).user?.role, page));
});

async function recentDuplicate(tableId: unknown, customerId: unknown, items: { menuItemId: number; quantity: number }[]) {
  const tid = Number(tableId) || null, cid = Number(customerId) || null;
  if (!tid && !cid) return null;
  if (tid) { const [t] = await db.select({ isRoom: cafeTablesTable.isRoom }).from(cafeTablesTable).where(eq(cafeTablesTable.id, tid)); if (!t || t.isRoom) return null; }
  const sig = (rows: { menuItemId: number; quantity: number }[]) => {
    const m = new Map<number, number>();
    for (const r of rows) m.set(r.menuItemId, (m.get(r.menuItemId) ?? 0) + r.quantity);
    return [...m].sort((a, b) => a[0] - b[0]).join(";");
  };
  const want = sig(items);
  const now = Date.now(), since = new Date(now - DUPLICATE_WINDOW_MS);
  const rows = await db.select({ orderId: orderItemsTable.orderId, kot: orderItemsTable.kotNumber, menuItemId: orderItemsTable.menuItemId, quantity: orderItemsTable.quantity, at: orderItemsTable.kotAt, by: orderItemsTable.kotBy })
    .from(orderItemsTable).innerJoin(ordersTable, eq(ordersTable.id, orderItemsTable.orderId))
    .where(and(tid ? eq(ordersTable.tableId, tid) : and(isNull(ordersTable.tableId), eq(ordersTable.loyaltyCustomerId, cid!)),
      sql`${ordersTable.orderStatus} <> 'cancelled'`, isNull(ordersTable.backdatedAt), gte(orderItemsTable.kotAt, since)));
  const kots = new Map<string, typeof rows>();
  for (const r of rows) { const k = `${r.orderId}:${r.kot ?? 1}`; kots.set(k, [...(kots.get(k) ?? []), r]); }
  let best: { orderId: number; kot: number; by: string | null; mins: number; at: number } | null = null;
  for (const lines of kots.values()) {
    if (sig(lines) !== want) continue;
    const at = Math.max(...lines.map(l => new Date(l.at ?? 0).getTime()));
    if (!recentSameDay(at, now)) continue; // an earlier Nepal day is never a duplicate of today's KOT
    if (!best || at > best.at) best = { orderId: lines[0].orderId, kot: lines[0].kot ?? 1, by: lines[0].by ?? null, mins: Math.floor((now - at) / 60_000), at };
  }
  return best;
}

router.post("/orders", authenticate, async (req, res): Promise<void> => {
  const { tableId, paymentMethod, loyaltyCustomerId, notes, items, discountAmount, backdatedAt, isNc, ncPersonName, ncReason } = req.body;
  // Step 3d: a backdated order cannot land in a locked day
  if (backdatedAt && !(await lockGuard(res, nepalDay(new Date(backdatedAt)), "A backdated order"))) return;
  const checked = checkOrderItems(items);
  if ("error" in checked) { res.status(400).json({ error: checked.error }); return; }
  if (isNc && !ncPersonName?.trim()) { res.status(400).json({ error: "Person name is required for Not Chargeable orders" }); return; }

  let totalAmount = 0;
  const resolvedItems: Array<{ menuItemId: number; quantity: number; unitPrice: number; subtotal: number; notes?: string }> = [];
  for (const item of checked.items) {
    const [menuItem] = await db.select().from(menuItemsTable).where(eq(menuItemsTable.id, item.menuItemId));
    if (!menuItem) { res.status(400).json({ error: `Menu item ${item.menuItemId} not found` }); return; }
    if (menuItem.retiredAt) { res.status(400).json({ error: `${menuItem.name} is no longer on the menu. Refresh the menu and choose its replacement.` }); return; }
    const unitPrice = parseFloat(String(menuItem.price));
    const subtotal = unitPrice * item.quantity;
    totalAmount += subtotal;
    resolvedItems.push({ menuItemId: item.menuItemId, quantity: item.quantity, unitPrice, subtotal, notes: item.notes });
  }

  // ── Place each order only once: a repeated request id returns the order already made ──
  const requestId: string | undefined = typeof req.body.requestId === "string" && req.body.requestId.length >= 8 ? req.body.requestId.slice(0, 80) : undefined;
  if (requestId) {
    const claim = await claimOrderRequest(requestId);
    if (claim.state === "done") {
      const previous = await getOrderWithItems(claim.orderId);
      res.status(200).json({ ...previous, kotNumber: claim.kotNumber, merged: claim.merged, duplicate: true });
      return;
    }
    if (claim.state === "busy") {
      res.status(409).json({ error: "This order is still being placed. Wait a moment and check Active Orders before trying again." });
      return;
    }
  }

  // Owner, 2026-12-10: the same items and quantities for the same table (or the same customer, take-away) within 10 minutes
  // is probably entered twice; say who placed it and when, and place it only once the till confirms (confirmDuplicate).
  // QR orders (routes/public.ts), room tables and missed (backdated) orders are not checked.
  if (!backdatedAt && req.body.confirmDuplicate !== true) {
    const dup = await recentDuplicate(tableId, loyaltyCustomerId, resolvedItems);
    if (dup) {
      if (requestId) await releaseOrderRequest(requestId);
      res.status(409).json({ error: `Possible duplicate: ${dup.by ?? "someone"} placed the same items ${dup.mins < 1 ? "less than a minute" : `${dup.mins} minute${dup.mins === 1 ? "" : "s"}`} ago (order #${dup.orderId}, KOT ${dup.kot}).`, possibleDuplicate: true, orderId: dup.orderId, kotNumber: dup.kot, placedBy: dup.by, minutesAgo: dup.mins });
      return;
    }
  }

  // QA 2026-12-02: a negative discount raised the bill and "abc" gave NaN; same rule as PATCH /discount
  const discountValue = discountAmount ? Number(discountAmount) : 0;
  if (!Number.isFinite(discountValue) || discountValue < 0 || discountValue > totalAmount) { res.status(400).json({ error: `A discount is a number from 0 to the bill (Rs. ${totalAmount}).` }); return; }
  // item-discounts: a discount keeps who, when and why, so it is given when the bill is paid, never with a new order
  if (discountValue > 0) { res.status(400).json({ error: "Give discounts when the bill is paid (Active Orders > Pay), with a reason." }); return; }
  const finalTotal = Math.max(0, totalAmount - discountValue);

  // NC (Not Chargeable) orders are marked paid immediately — no payment is
  // ever collected — but still get a real invoice number for the audit
  // trail, since it's a legitimate bill (hotel comp / owner use), just at
  // zero collected revenue.
  // NC bills are recorded at the ACTUAL INGREDIENT COST of what was given away, not the selling price
  let ncCostTotal = 0;
  if (isNc) {
    for (const it of resolvedItems) {
      const f = await itemCostFields(it.menuItemId);
      ncCostTotal += parseFloat(f.unitCost ?? "0") * it.quantity;
    }
  }
  const ncInvoiceNumber = isNc ? await getNextInvoiceNumber() : undefined;

  // ── One bill per table visit: join the table's open unpaid bill as a new KOT ──
  // (Monthly-account bills were retired on 2026-11-24: a customer's pays_monthly flag no longer changes where an order goes.)
  // Rehearsal 1B (blocker): two KOTs on one table at the same moment both read the bill's old total, so one amount was lost
  // (a Rs 1,200 bill showed Rs 800) and KOT numbers repeated. A table's KOTs now go one at a time (lock on the table, the
  // open bill locked against a payment), the total is raised in SQL, and the items are written in the same transaction.
  const costs: Record<string, unknown>[] = [];
  for (const item of resolvedItems) costs.push(await itemCostFields(item.menuItemId)); // read before the transaction
  const { order, openBill, kotNo } = await db.transaction(async (tx) => {
    let openBill: typeof ordersTable.$inferSelect | undefined;
    if (tableId && !isNc && !backdatedAt) {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('table-bill'), ${Number(tableId)})`);
      [openBill] = await tx.select().from(ordersTable)
        .where(and(eq(ordersTable.tableId, tableId), eq(ordersTable.paymentStatus, "pending"), eq(ordersTable.isNc, false), eq(ordersTable.accountBill, false), sql`${ordersTable.orderStatus} <> 'cancelled'`))
        .orderBy(desc(ordersTable.createdAt)).limit(1).for("update");
    }
    let kotNo = 1;
    if (openBill) {
      const [m] = await tx.select({ maxKot: sql<number>`COALESCE(MAX(${orderItemsTable.kotNumber}), 0)` }).from(orderItemsTable).where(eq(orderItemsTable.orderId, openBill.id));
      const [c] = await tx.select({ maxKot: sql<number>`COALESCE(MAX(${orderKotCancellationsTable.kotNumber}), 0)` }).from(orderKotCancellationsTable).where(eq(orderKotCancellationsTable.orderId, openBill.id));
      kotNo = Math.max(Number(m?.maxKot ?? 0), Number(c?.maxKot ?? 0)) + 1;
    }

    const [order] = openBill ? await tx.update(ordersTable).set({
      totalAmount: sql`${ordersTable.totalAmount} + ${String(finalTotal)}::numeric`,
      discountAmount: sql`COALESCE(${ordersTable.discountAmount}, 0) + ${String(discountValue)}::numeric`,
      notes: [openBill.notes, notes].filter(Boolean).join(" | ") || null,
      orderStatus: "pending",
      loyaltyCustomerId: openBill.loyaltyCustomerId ?? loyaltyCustomerId ?? null,
    }).where(eq(ordersTable.id, openBill.id)).returning() : await tx.insert(ordersTable).values({
      tableId: tableId ?? null,
      totalAmount: isNc ? String(Math.round(ncCostTotal * 100) / 100) : String(finalTotal),
      accountBill: false,
      paymentMethod: isNc ? "nc" : (paymentMethod ?? "cash"),
      paymentStatus: isNc ? "paid" : "pending",
      orderStatus: "pending",
      loyaltyCustomerId: loyaltyCustomerId ?? null,
      notes: notes ?? null,
      discountAmount: String(discountValue),
      createdBy: (req as any).user?.username ?? null,
      backdatedAt: backdatedAt ? new Date(backdatedAt) : null,
      isNc: !!isNc,
      ncPersonName: isNc ? ncPersonName.trim() : null,
      ncReason: isNc ? (ncReason?.trim() || null) : null,
      invoiceNumber: ncInvoiceNumber ?? null,
    }).returning();

    for (const [i, item] of resolvedItems.entries()) {
      await tx.insert(orderItemsTable).values({ orderId: order.id, menuItemId: item.menuItemId, quantity: item.quantity, unitPrice: String(item.unitPrice), subtotal: String(item.subtotal), notes: item.notes ?? null, kotNumber: kotNo, kotAt: backdatedAt ? new Date(backdatedAt) : new Date(), kotNote: notes ?? null, kotBy: (req as any).user?.username ?? null, kotTable: null, ...costs[i] });
    }
    return { order, openBill, kotNo };
  });

  for (const item of resolvedItems) {
    const recipes = await expandRecipeLines(item.menuItemId);
    for (const recipe of recipes) {
      // migration 042: the part used through a prepared item is its own Stock Log row (recipe_component)
      const { direct, component } = splitUse(recipe, parseFloat(String(recipe.quantityRequired)) * item.quantity);
      await takeForSale(db, recipe.inventoryItemId, direct, component, { reason: kotNo > 1 ? `Order #${order.id} (KOT ${kotNo})` : `Order #${order.id}`, orderId: order.id, menuItemId: item.menuItemId });
    }
  }

  await applyPrepWaste(order.id, resolvedItems, kotNo > 1 ? `Order #${order.id} (KOT ${kotNo})` : `Order #${order.id}`, (req as any).user?.username ?? "system", kotNo);
  const result = await getOrderWithItems(order.id);
  if (requestId) await completeOrderRequest(requestId, order.id, kotNo, !!openBill);
  const kotLines = listOf((result?.items ?? []).filter((i: any) => (i.kotNumber ?? 1) === kotNo));
  logActivity(req, { refType: "order", refId: order.id, what: isNc ? `Placed a complimentary order #${order.id} for ${ncPersonName.trim()} at ${atOf(result)}: ${kotLines}`
    : `${openBill ? `Added KOT ${kotNo} to order #${order.id}` : `Placed order #${order.id}`} at ${atOf(result)}: ${kotLines}${backdatedAt ? ` (a missed order, dated ${nepalDay(new Date(backdatedAt))})` : ""}` });
  res.status(201).json(result ? { ...result, kotNumber: kotNo, merged: !!openBill } : result);
});

router.get("/orders/:id", authenticate, async (req, res): Promise<void> => {
  const id = parseId(req.params.id);
  const order = await getOrderWithItems(id);
  if (!order) { res.status(404).json({ error: "Order not found" }); return; }
  res.json(order);
});

router.patch("/orders/:id/status", authenticate, async (req, res): Promise<void> => {
  const id = parseId(req.params.id);
  const { status } = req.body;
  if (!status) { res.status(400).json({ error: "status required" }); return; }
  const [current] = await db.select({ paymentStatus: ordersTable.paymentStatus }).from(ordersTable).where(eq(ordersTable.id, id));
  if (current?.paymentStatus === "converted") { res.status(400).json({ error: CONVERTED_MSG }); return; }

  if (status === "completed") {
    const [order] = await db.select().from(ordersTable).where(eq(ordersTable.id, id));
    if (order && order.paymentStatus === "pending") {
      res.status(400).json({ error: "Cannot complete order: payment is still pending. Please process payment first." });
      return;
    }
  }

  await db.update(ordersTable).set({ orderStatus: status }).where(eq(ordersTable.id, id));
  const result = await getOrderWithItems(id);
  if (!result) { res.status(404).json({ error: "Order not found" }); return; }
  logActivity(req, { what: `Marked order #${id} at ${atOf(result)} ${String(status).replace(/_/g, " ")}`, refType: "order", refId: id });
  res.json(result);
});

// Settle a bill. Body: paymentStatus "paid" and either
//   payments: [{ mode, amount, reference? }]  (split; the parts must add up to the bill), or
//   paymentMethod: one mode for the whole bill (older screens).
// Modes: cash, nabil_qr (QR Payment), card_nabil, card_hbl (LHC POS), card_sulimha_nabil, card_sulimha_hbl (Sulimha POS), credit. Credit needs a loyalty customer;
// the bill gets its invoice number now, leaves Active Orders and goes on the customer's receivable.
// 5e: what the payment step shows: whether VAT is in force today and at what rate (the server works out the figures)
router.get("/orders/:id/vat-preview", authenticate, async (req, res): Promise<void> => {
  const day = nepalDay(new Date());
  try { const v = await saleVatOn(day); res.json(v.active ? { active: true, rate: v.rate, day } : { active: false, day }); }
  catch (e) { if (e instanceof SaleVatError) { res.json({ active: false, day, error: e.message }); return; } throw e; }
});

class PaymentRefused extends Error { constructor(public status: number, msg: string) { super(msg); } }
// item-discounts: the activity line's words for the discounts given with a payment
function discountWords(rows: { scope: string; source: string; orderItemId?: number | null; amount: string; reason: string; method: string; value: string }[], o: any): string {
  const given = rows.filter(r => r.source === "staff" || r.source === "loyalty_reward");
  if (!given.length) return "";
  const nameOf = (itemId: number | null | undefined) => (o?.items ?? []).find((i: any) => i.id === itemId)?.menuItemName ?? "item";
  return `, with discounts: ${given.map(r => `${r.scope === "item" ? nameOf(r.orderItemId) : `bill${r.method === "percent" ? ` ${Number(r.value)}%` : ""}`} -${rs(Number(r.amount))} (${r.reason})`).join(", ")}`;
}

router.patch("/orders/:id/payment", authenticate, async (req, res): Promise<void> => {
  try {
  const id = parseId(req.params.id);
  const { paymentMethod, paymentStatus, loyaltyCustomerId, vatAmount, billType, finalTotal, otherPartyName, otherPartyPan, nonTaxableAmount, isNc, ncPersonName, ncReason, roomCharge } = req.body;
  let { payments } = req.body;
  const updateData: Record<string, unknown> = {};
  if (isNc !== undefined) updateData.isNc = isNc;
  if (ncPersonName !== undefined) updateData.ncPersonName = ncPersonName || null;
  if (ncReason !== undefined) updateData.ncReason = ncReason || null;
  if (paymentMethod) updateData.paymentMethod = paymentMethod;
  if (paymentStatus) updateData.paymentStatus = paymentStatus;
  if (billType) updateData.billType = billType;
  if (vatAmount !== undefined) updateData.vatAmount = String(vatAmount);
  if (otherPartyName !== undefined) updateData.otherPartyName = otherPartyName || null;
  if (otherPartyPan !== undefined) updateData.otherPartyPan = otherPartyPan || null;
  if (nonTaxableAmount !== undefined) updateData.nonTaxableAmount = String(nonTaxableAmount);

  const [order] = await db.select().from(ordersTable).where(eq(ordersTable.id, id));
  if (!order) { res.status(404).json({ error: "Order not found" }); return; }

  // 5e: while VAT is in force on the payment day, the server works out the VAT; the screen's VAT figures are ignored
  const payDay = nepalDay(new Date());
  let vatNow: Awaited<ReturnType<typeof saleVatOn>>;
  try { vatNow = await saleVatOn(payDay); } catch (e) { if (e instanceof SaleVatError) { res.status(400).json({ error: e.message }); return; } throw e; }
  if (vatNow.active) {
    for (const k of ["billType", "vatAmount", "totalAmount", "nonTaxableAmount"]) delete updateData[k];
  } else if (billType === "vat" || (vatAmount !== undefined && Number(vatAmount) > 0)) {
    // Owner and accountant, 2026-11-27: VAT bills are stopped while LHC is not VAT registered (Chart of Accounts > settings)
    const s = await ledgerSettings(db);
    res.status(400).json({ error: (s as any).vatEnabled && (s as any).vatStartDate ? `VAT starts on ${(s as any).vatStartDate}. Until then print a PAN bill.` : "VAT bills are stopped until LHC is VAT registered. Print a PAN bill." }); return;
  }

  if (paymentStatus !== "paid") {
    if (order.paymentStatus === "paid") { res.status(400).json({ error: "This order is already paid. Use a correction instead of editing it directly." }); return; }
    await db.update(ordersTable).set(updateData).where(eq(ordersTable.id, id));
    logActivity(req, { what: `Changed the bill details of unpaid order #${id}`, refType: "order", refId: id });
    res.json(await getOrderWithItems(id));
    return;
  }

  // Already paid (double press or retry): return it as is, so points and totals are never counted twice
  if (order.paymentStatus === "paid") { res.json(await getOrderWithItems(id)); return; }
  if (order.paymentStatus === "cancelled") { res.status(400).json({ error: "This order was cancelled." }); return; }
  if (order.paymentStatus === "converted") { res.status(400).json({ error: CONVERTED_MSG }); return; }

  // item-discounts: the server works out the total itself (below); the till's finalTotal is only compared with it
  let billTotal = round2(parseFloat(String(order.totalAmount)));
  let customerId: number | null = loyaltyCustomerId ? Number(loyaltyCustomerId) : order.loyaltyCustomerId;
  const nc = isNc !== undefined ? !!isNc : order.isNc;

  // Hotel room stays (owner, 2026-11-26): "extra" = a credit invoice on the guest, paid at check-out; "breakfast" = the
  // included breakfast, a credit invoice to Sulimha Durbar at the fixed price x breakfasts (only breakfast items).
  let stayNote: string | null = null;
  let noRecipeCost: string[] = [];
  let itemPrices: { id: number; subtotal: number; unitPrice: number }[] = []; // breakfast lines re-priced to share the invoice total
  let overGuests: string | null = null;
  if (roomCharge && !nc) {
    const [stay] = await db.select().from(roomStaysTable).where(eq(roomStaysTable.id, Number(roomCharge.stayId)));
    if (!stay || stay.status !== "open") { res.status(400).json({ error: "That room has no open stay. Ask reception to open it." }); return; }
    const [room] = await db.select({ name: cafeTablesTable.name }).from(cafeTablesTable).where(eq(cafeTablesTable.id, stay.tableId));
    const [guest] = await db.select({ name: loyaltyCustomersTable.name }).from(loyaltyCustomersTable).where(eq(loyaltyCustomersTable.id, stay.customerId));
    if (roomCharge.kind === "breakfast") {
      if (!stay.breakfastIncluded) { res.status(400).json({ error: "Breakfast is not included in this stay. Charge it to the room at menu prices instead." }); return; }
      const settings = await hotelSettings();
      if (!settings.sulimhaCustomerId) { res.status(400).json({ error: "Choose which customer is Sulimha Durbar first (Stays > Settings)." }); return; }
      const items = await db.select({ id: orderItemsTable.id, name: menuItemsTable.name, isBreakfast: menuItemsTable.isBreakfast, quantity: orderItemsTable.quantity, unitCost: orderItemsTable.unitCost, unitPrice: orderItemsTable.unitPrice, subtotal: orderItemsTable.subtotal })
        .from(orderItemsTable).leftJoin(menuItemsTable, eq(menuItemsTable.id, orderItemsTable.menuItemId)).where(eq(orderItemsTable.orderId, id));
      const count = Number(roomCharge.breakfasts);
      const v = breakfastBill(items.map(i => ({ name: i.name ?? "item", isBreakfast: !!i.isBreakfast })), count, settings.breakfastPrice);
      if ("error" in v) { res.status(400).json({ error: v.error }); return; }
      noRecipeCost = breakfastCost(items.map(i => ({ name: i.name ?? "item", quantity: i.quantity, unitCost: i.unitCost, unitPrice: i.unitPrice }))).noRecipeCost;
      billTotal = v.total;
      customerId = settings.sulimhaCustomerId;
      const today = nepalDay(new Date());
      const earlier = await db.select({ n: ordersTable.breakfastCount, paidAt: ordersTable.paidAt }).from(ordersTable)
        .where(and(eq(ordersTable.roomStayId, stay.id), eq(ordersTable.stayCharge, "breakfast"), eq(ordersTable.paymentStatus, "paid")));
      overGuests = breakfastWarning(earlier.filter(e => e.paidAt && nepalDay(new Date(e.paidAt)) === today).reduce((t, e) => t + (e.n ?? 0), 0), count, stay.adults, stay.children);
      // 2026-11-27: the lines share the Rs 800 x breakfasts total in proportion to their menu value, so item and category
      // reports add up to the invoice (only new breakfast bills; old invoices are not changed)
      itemPrices = allocateTotal(items.map(i => ({ id: i.id, quantity: i.quantity, subtotal: parseFloat(String(i.subtotal)) || 0 })).sort((a, b) => a.id - b.id), v.total);
      stayNote = `Hotel breakfast x ${count} @ Rs. ${settings.breakfastPrice.toFixed(2)}, room ${room?.name ?? ""} (${guest?.name ?? "guest"}), billed to Sulimha Durbar`;
      // VAT is added on top once LHC is VAT registered (owner); until then none
      Object.assign(updateData, { totalAmount: String(v.total), discountAmount: "0", vatAmount: "0", billType: "pan", nonTaxableAmount: "0", stayCharge: "breakfast", breakfastCount: count });
    } else if (roomCharge.kind === "extra") {
      customerId = stay.customerId;
      stayNote = `Charged to room ${room?.name ?? ""} (${guest?.name ?? "guest"}), paid at check-out`;
      Object.assign(updateData, { stayCharge: "extra" });
    } else { res.status(400).json({ error: "Choose hotel breakfast or charge to room." }); return; }
    updateData.roomStayId = stay.id;
    updateData.notes = [order.notes, stayNote].filter(Boolean).join(" | ");
    payments = [{ mode: "credit", amount: billTotal }];
  }

  // Complimentary chosen at the payment step (owner, 2026-11-26): the open bill becomes NC, booked like an NC order
  // placed at the POS: at the ingredient cost of what was given, with the person's name, and no money received.
  if (nc && !order.isNc) {
    if (!String(ncPersonName ?? "").trim()) { res.status(400).json({ error: "Enter who the complimentary bill is for (name, room or reason)." }); return; }
    const items = await db.select({ quantity: orderItemsTable.quantity, unitCost: orderItemsTable.unitCost }).from(orderItemsTable).where(eq(orderItemsTable.orderId, id));
    const cost = round2(items.reduce((s, i) => s + (parseFloat(String(i.unitCost ?? 0)) || 0) * i.quantity, 0));
    Object.assign(updateData, { isNc: true, ncPersonName: String(ncPersonName).trim().slice(0, 120), ncReason: String(ncReason ?? "").trim().slice(0, 300) || null,
      paymentMethod: "nc", totalAmount: String(cost), discountAmount: "0", vatAmount: "0", billType: "pan", nonTaxableAmount: "0" });
  }

  // item-discounts (docs/design/item-discounts.md): item discounts first, then the bill discounts on the rest, shared over the
  // lines; worked out here from the lines and the discount rows, saved in the payment's transaction below
  const disc = req.body?.discounts;
  const breakfast = roomCharge?.kind === "breakfast";
  const role = String((req as any).user?.role ?? "");
  const by = (req as any).user?.username ?? "staff";
  let applied: Applied | null = null;
  const newRows: (typeof orderDiscountsTable.$inferInsert)[] = [];
  const activeNow = await activeDiscounts(db, [id]);
  if (disc != null && (nc || breakfast)) {
    res.status(400).json({ error: nc ? "A complimentary bill has no discount. Take the discounts off, or do not make it complimentary." : "A hotel breakfast bill has a fixed price, so it takes no discount." }); return;
  }
  const lineCount = (await db.select({ n: sql<number>`count(*)` }).from(orderItemsTable).where(eq(orderItemsTable.orderId, id)))[0]?.n ?? 0;
  if (disc != null && !nc && !breakfast && !Number(lineCount)) { res.status(400).json({ error: "This bill has no items to discount." }); return; }
  if (!nc && !breakfast && Number(lineCount) > 0) {
    const lines = (await db.select({ id: orderItemsTable.id, subtotal: orderItemsTable.subtotal, unitPrice: orderItemsTable.unitPrice, name: menuItemsTable.name })
      .from(orderItemsTable).leftJoin(menuItemsTable, eq(menuItemsTable.id, orderItemsTable.menuItemId)).where(eq(orderItemsTable.orderId, id)))
      .map(l => ({ id: l.id, subtotal: round2(parseFloat(String(l.subtotal))), unitPrice: round2(parseFloat(String(l.unitPrice))), name: l.name ?? "item" }));
    if (disc != null && (typeof disc !== "object" || Array.isArray(disc))) { res.status(400).json({ error: "The discounts are not in the right form." }); return; }
    const sums = sumRows(activeNow);
    // a discount given before item discounts existed has no row: kept as a bill discount
    const legacy = round2(parseFloat(String(order.discountAmount ?? 0)) - sums.total);
    const existingItem = new Map(sums.item);
    // the loyalty reward item: one unit of a line, an item discount (before any staff discount), as PATCH /discount gives it
    if (disc?.rewardItemId != null) {
      const l = lines.find(x => x.id === Number(disc.rewardItemId));
      if (!l) { res.status(400).json({ error: "The reward item must be an item on this bill." }); return; }
      existingItem.set(l.id, round2((existingItem.get(l.id) ?? 0) + l.unitPrice));
      const why = cleanReason(disc.rewardReason);
      newRows.push({ orderId: id, orderItemId: l.id, scope: "item", source: "loyalty_reward", method: "amount", value: l.unitPrice.toFixed(2), amount: l.unitPrice.toFixed(2),
        reason: `Loyalty reward: 1 x ${l.name} (Rs. ${l.unitPrice.toFixed(2)})${why ? ` — ${why}` : ""}`.slice(0, 300), createdBy: by });
    }
    const newItems: { orderItemId: number; d: NewDiscount }[] = [];
    for (const raw of Array.isArray(disc?.items) ? disc.items : []) {
      const d = parseDiscount(raw, "item discount");
      if ("error" in d) { res.status(400).json({ error: d.error }); return; }
      newItems.push({ orderItemId: Number(raw?.orderItemId), d });
    }
    let newBill: NewDiscount | null = null;
    if (disc?.bill != null) {
      const d = parseDiscount(disc.bill, "bill discount");
      if ("error" in d) { res.status(400).json({ error: d.error }); return; }
      newBill = d;
    }
    const a = applyDiscounts({ lines, existingItem, existingBill: round2(sums.bill + Math.max(0, legacy)), newItems, newBill });
    if ("error" in a) { res.status(400).json({ error: a.error }); return; }
    // the permissions, and the staff limit (a percent of the line, or of the bill) for a login without them
    const limitRaw = (await ledgerSettings(db) as any).discountStaffLimitPct;
    const limit = limitRaw == null ? null : Number(limitRaw);
    const refuse = (what: string, perm: string, pct: number) => {
      res.status(403).json({ error: limit == null
        ? `Needs permission: ${perm}. Ask a supervisor or the admin.`
        : `Up to ${limit}% of the ${what} without the permission "${perm}" (this is ${pct.toFixed(1)}%). Ask a supervisor or the admin.` });
    };
    if (newItems.length && !(await can(role, "pos", "pos_item_discount"))) {
      for (const n of newItems) {
        const l = a.lines.find(x => x.id === n.orderItemId)!;
        const pct = l.gross > 0 ? (l.newItem / l.gross) * 100 : 100;
        if (limit == null || pct > limit + 1e-9) { refuse("item", "Give item discounts", pct); return; }
      }
    }
    if (newBill && !(await can(role, "pos", "pos_bill_discount"))) {
      const base = round2(a.total + a.newBill);
      const pct = base > 0 ? (a.newBill / base) * 100 : 100;
      if (limit == null || pct > limit + 1e-9) { refuse("bill", "Give bill discounts", pct); return; }
    }
    for (const n of newItems) {
      const l = a.lines.find(x => x.id === n.orderItemId)!;
      newRows.push({ orderId: id, orderItemId: l.id, scope: "item", source: "staff", method: n.d.method, value: n.d.value.toFixed(2), amount: l.newItem.toFixed(2), reason: n.d.reason, createdBy: by });
    }
    if (newBill) newRows.push({ orderId: id, scope: "bill", source: "staff", method: newBill.method, value: newBill.value.toFixed(2), amount: a.newBill.toFixed(2), reason: newBill.reason, createdBy: by });
    if (legacy > 0.004) newRows.push({ orderId: id, scope: "bill", source: "legacy", method: "amount", value: legacy.toFixed(2), amount: legacy.toFixed(2), reason: "Given before item discounts existed", createdBy: by });
    applied = a;
    billTotal = a.total;
    Object.assign(updateData, { totalAmount: a.total.toFixed(2), discountAmount: a.discount.toFixed(2) });
    if (roomCharge?.kind === "extra") payments = [{ mode: "credit", amount: billTotal }];
  }

  // 5e: VAT on top of the bill after every discount, frozen on the order (NC never carries VAT)
  if (vatNow.active && !nc) {
    const v = saleVat(billTotal, vatNow.rate);
    billTotal = v.total;
    Object.assign(updateData, { totalAmount: String(v.total), vatAmount: String(v.vat), vatRate: String(vatNow.rate), taxableAmount: String(v.taxable), billType: "vat", nonTaxableAmount: "0" });
    if (roomCharge) payments = [{ mode: "credit", amount: billTotal }];
  }

  // item-discounts: the till's total, when sent, must be the server's (a stale screen); while VAT is in force the screen's
  // figures are ignored as before (5e), and the parts must add up to the server's total
  if (finalTotal !== undefined && !vatNow.active && !nc && !breakfast && Math.abs(round2(Number(finalTotal)) - billTotal) >= 0.005) {
    res.status(409).json({ error: `The bill changed: it is Rs. ${billTotal.toFixed(2)}, not Rs. ${round2(Number(finalTotal)).toFixed(2)}. Open it again.` }); return;
  }

  // Work out the payment parts
  let parts: { mode: string; amount: number; reference?: string | null }[] = [];
  let writeRows = true;
  if (nc) {
    writeRows = false; // NC bills are never money received
  } else if (Array.isArray(payments)) {
    const v = validateSplit(payments, billTotal, { hasCustomer: !!customerId });
    if ("error" in v) { res.status(400).json({ error: v.error }); return; }
    parts = v.parts;
  } else {
    const single = String(paymentMethod ?? order.paymentMethod ?? "cash");
    if ((PAYMENT_MODES as readonly string[]).includes(single)) {
      const v = validateSplit([{ mode: single, amount: billTotal }], billTotal, { hasCustomer: !!customerId });
      if ("error" in v) { res.status(400).json({ error: v.error }); return; }
      parts = v.parts;
    } else {
      // A legacy value from an older screen (card, esewa): keep it on the order only; readers fall back to it
      writeRows = false;
      updateData.paymentMethod = single;
    }
  }
  const creditPart = creditAmountOf(parts);

  let creditWarning: string | null = null;
  if (creditPart > 0 && !roomCharge) {
    const [cust] = await db.select().from(loyaltyCustomersTable).where(eq(loyaltyCustomersTable.id, customerId!));
    if (!cust) { res.status(400).json({ error: "Credit needs a customer from the loyalty list." }); return; }
    const [bal] = await customerBalances(cust.id); // creditLimit there is the customer's own limit, or the default for everyone
    creditWarning = creditLimitWarning(bal?.creditLimit ?? null, bal?.cafeOutstanding ?? 0, creditPart); // course fees are not on the café limit
  }

  const paidAt = new Date();
  const username = (req as any).user?.username ?? null;
  let alreadyPaid = false;
  await db.transaction(async (tx) => {
    // Lock the bill: a second press waits here, then sees it paid
    const locked = await tx.execute(sql`SELECT payment_status FROM orders WHERE id = ${id} FOR UPDATE`);
    const status = ((locked as any).rows ?? locked)[0]?.payment_status;
    if (status === "paid") { alreadyPaid = true; return; }
    if (status === "cancelled") throw new PaymentRefused(400, "This order was cancelled."); // cancelled while this waited: its stock is already back
    // item-discounts: the discounts read above are still the bill's (an event reward or a reward undone meanwhile: refuse)
    const activeTx = await activeDiscounts(tx, [id]);
    if (activeTx.map(r => r.id).join(",") !== activeNow.map(r => r.id).join(",")) throw new PaymentRefused(409, "The bill's discounts changed. Open it again.");
    if (applied) {
      for (const r of newRows) await tx.insert(orderDiscountsTable).values(r);
      await freezeLines(tx, applied);
    } else if (activeTx.length) {
      // a bill made complimentary or a hotel breakfast at the fixed price: its discounts come off
      await reverseDiscounts(tx, activeTx, nc ? "Bill made complimentary" : "Hotel breakfast at the fixed price", username ?? "staff");
    }

    const set: Record<string, unknown> = { ...updateData, paymentStatus: "paid", paidAt, paidBy: username };
    if (writeRows) set.paymentMethod = summaryMethod(parts);
    if (customerId) set.loyaltyCustomerId = customerId;
    if (creditPart > 0) set.orderStatus = "completed"; // a credit bill leaves Active Orders
    // Only assign an invoice number once — reprints/edits must never get a new one
    if (!order.invoiceNumber) set.invoiceNumber = await getNextInvoiceNumber(tx);
    // 5e: the tax invoice number (its own series), only once, in this transaction so the series has no gaps
    if (vatNow.active && !nc && !order.taxInvoiceNo) {
      set.taxInvoiceNo = await nextTaxInvoiceNumber(tx, paidAt); set.taxInvoiceAt = paidAt;
      const limit = Number((await ledgerSettings(tx) as any).abbreviatedInvoiceLimit ?? 10000);
      set.taxInvoiceKind = taxInvoiceKind(billTotal, limit, { customerId, name: (updateData.otherPartyName ?? order.otherPartyName) as string | null, pan: (updateData.otherPartyPan ?? order.otherPartyPan) as string | null });
    }

    // Loyalty: the visit counts now; points and total spent follow the money paid (none on a credit part
    // until the customer pays it). See syncLoyaltyForOrder below.
    // 3f: an included breakfast (billed to Sulimha Durbar) is not a visit of anyone's, and Sulimha never collects visits
    if (customerId && updateData.stayCharge !== "breakfast" && customerId !== (await sulimhaId(tx))) {
      await tx.update(loyaltyCustomersTable).set({ totalOrders: sql`${loyaltyCustomersTable.totalOrders} + 1` }).where(eq(loyaltyCustomersTable.id, customerId));
    }

    // Clear table session so the next guest gets a fresh start
    if (order.tableId) await tx.delete(tableSessionsTable).where(eq(tableSessionsTable.tableId, order.tableId));

    await tx.update(ordersTable).set(set).where(eq(ordersTable.id, id));
    for (const p of itemPrices) await tx.update(orderItemsTable).set({ unitPrice: String(p.unitPrice), subtotal: String(p.subtotal), itemDiscount: "0", billDiscountShare: "0", netAmount: String(p.subtotal) }).where(eq(orderItemsTable.id, p.id));
    if (writeRows) {
      for (const p of parts) {
        await tx.insert(orderPaymentsTable).values({ orderId: id, mode: p.mode, amount: String(p.amount), reference: p.reference ?? null, paidAt, createdBy: username });
      }
    }
    if (customerId && !nc) await syncLoyaltyForOrder(tx, id, "Points for the amount paid", username ?? "staff");
    // 3f: the stay's history, in this transaction
    if (updateData.roomStayId) await orderStayEvent(tx, id, "order_charged", { total: billTotal, breakfasts: updateData.breakfastCount ?? null, createdBy: order.createdBy ?? "not recorded", paidBy: username ?? "not recorded" }, username ?? "staff");
  });

  const result = await getOrderWithItems(id);
  if (!result) { res.status(404).json({ error: "Order not found" }); return; }
  if (!alreadyPaid) logActivity(req, { refType: "order", refId: id, what: nc ? `Settled order #${id} at ${atOf(result)} as complimentary${result.ncPersonName ? ` for ${result.ncPersonName}` : ""}`
    : parts.length ? `Took payment for ${billOf(result)} at ${atOf(result)}: ${parts.map(p => `${modeName(p.mode)} ${rs(p.amount)}`).join(" + ")}${discountWords(newRows, result)}`
    : `Settled ${billOf(result)} at ${atOf(result)} at Rs 0${discountWords(newRows, result)}` });
  res.json(alreadyPaid ? result : { ...result, creditWarning, noRecipeCost, breakfastWarning: overGuests });
  } catch (err: any) {
    if (err instanceof PaymentRefused) { res.status(err.status).json({ error: err.message }); return; }
    // Build 20 sweep: the database's own error text stays in the server log, never in the answer
    logger.error({ err, orderId: req.params.id }, "payment route error");
    res.status(500).json({ error: "The payment could not be finished. Check the bill in the Order log before trying again (it may already be paid), and tell the admin if it happens again." });
  }
});

const OLDER_TILL_NO_REASON = "No reason given (older till)";
router.patch("/orders/:id/discount", authenticate, async (req, res): Promise<void> => {
  // Kept for tills on an older build (item-discounts: the new Pay dialog sends its discounts with the payment). Every
  // discount it gives is now a row (who, when, why); a staff % needs "Give bill discounts" (or the staff limit). The older
  // dialog's reason box was optional, so a % without one is still taken (the row says so) and that till keeps working.
  const id = parseId(req.params.id);
  const { discountPercent, comment, rewardItemId } = req.body;
  if (discountPercent === undefined && !rewardItemId) { res.status(400).json({ error: "discountPercent required" }); return; }

  const [order] = await db.select().from(ordersTable).where(eq(ordersTable.id, id));
  if (!order) { res.status(404).json({ error: "Order not found" }); return; }
  if (order.paymentStatus === "converted") { res.status(400).json({ error: CONVERTED_MSG }); return; }
  if (order.paymentStatus === "paid") {
    res.status(400).json({ error: "This order is already paid. Use a correction instead of editing it directly." });
    return;
  }

  // Reward item (owner, 2026-11-26): one unit of an item on this bill, free as a loyalty reward
  let reward: { id: number; name: string; price: number } | null = null;
  if (rewardItemId) {
    const [it] = await db.select({ id: orderItemsTable.id, price: orderItemsTable.unitPrice, name: menuItemsTable.name }).from(orderItemsTable)
      .leftJoin(menuItemsTable, eq(menuItemsTable.id, orderItemsTable.menuItemId))
      .where(and(eq(orderItemsTable.id, Number(rewardItemId)), eq(orderItemsTable.orderId, id)));
    if (!it) { res.status(400).json({ error: "The reward item must be an item on this bill." }); return; }
    reward = { id: it.id, name: it.name ?? "item", price: round2(parseFloat(String(it.price))) };
  }
  const pct = parseFloat(String(discountPercent ?? 0)) || 0;
  const why = cleanReason(comment);
  const base = parseFloat(String(order.totalAmount));
  const d = billDiscount(base, pct, reward?.price ?? 0);
  if ("error" in d) { res.status(400).json({ error: d.error }); return; }
  const pctAmount = round2(d.discount - Math.min(reward?.price ?? 0, round2(base)));
  if (pct > 0 && !(await can(String((req as any).user?.role ?? ""), "pos", "pos_bill_discount"))) {
    const limitRaw = (await ledgerSettings(db) as any).discountStaffLimitPct;
    if (limitRaw == null || pct > Number(limitRaw) + 1e-9) {
      res.status(403).json({ error: limitRaw == null ? "Needs permission: Give bill discounts. Ask a supervisor or the admin." : `Up to ${Number(limitRaw)}% of the bill without the permission "Give bill discounts". Ask a supervisor or the admin.` }); return;
      return;
    }
  }
  const whyText = why ? ` — ${why}` : "";
  const rewardText = reward ? `Loyalty reward: 1 x ${reward.name} (Rs. ${reward.price.toFixed(2)})${whyText}` : null;
  const noteText = [rewardText, pct > 0 ? `Staff discount: ${pct}%${reward ? "" : whyText}` : null].filter(Boolean).join(" | ");
  const by = (req as any).user?.username ?? "staff";

  await db.transaction(async (tx) => {
    await tx.update(ordersTable).set({
      // add to any discount already on the bill (e.g. from the POS), so the bill's total discount stays right
      discountAmount: String(round2(parseFloat(String(order.discountAmount ?? 0)) + d.discount)),
      totalAmount: String(d.total),
      notes: [order.notes, noteText || null].filter(Boolean).join(" | "),
    }).where(eq(ordersTable.id, id));
    const rewardAmount = round2(d.discount - pctAmount);
    if (reward && rewardAmount > 0) await tx.insert(orderDiscountsTable).values({ orderId: id, orderItemId: reward.id, scope: "item", source: "loyalty_reward", method: "amount",
      value: rewardAmount.toFixed(2), amount: rewardAmount.toFixed(2), reason: rewardText!.slice(0, 300), createdBy: by });
    if (pct > 0 && pctAmount > 0) await tx.insert(orderDiscountsTable).values({ orderId: id, scope: "bill", source: "staff", method: "percent",
      value: pct.toFixed(2), amount: pctAmount.toFixed(2), reason: why || OLDER_TILL_NO_REASON, createdBy: by });
  });

  const result = await getOrderWithItems(id);
  logActivity(req, { refType: "order", refId: id, what: `Gave a discount on order #${id} at ${atOf(result)}: ${[reward ? `1 x ${reward.name} free (loyalty reward)` : "", pct > 0 ? `${pct}% staff discount` : ""].filter(Boolean).join(" and ")}, ${rs(d.discount)} off${why ? ` (${why})` : ""}` });
  res.json(result);
});

// item-discounts: what the Pay dialog needs to show item discounts. An older API has no such route (404), so a newer till
// then keeps today's dialog and never sends a discount the API would ignore.
router.get("/order-discount-settings", authenticate, async (req: any, res): Promise<void> => {
  const role = String(req.user?.role ?? "");
  const limitRaw = (await ledgerSettings(db) as any).discountStaffLimitPct;
  res.json({
    itemDiscounts: true, version: 1,
    canItem: await can(role, "pos", "pos_item_discount"), canBill: await can(role, "pos", "pos_bill_discount"),
    staffLimitPct: limitRaw == null ? null : Number(limitRaw), reasons: DISCOUNT_REASONS,
  });
});

// item-discounts: take a discount off an open bill (the loyalty reward undone, a discount an older till gave by mistake), with
// a reason. Insert-only: a reversing row. Event rewards come off by voiding their claim (Events).
router.post("/orders/:id/discounts/:did/reverse", authenticate, async (req: any, res): Promise<void> => {
  const id = parseId(req.params.id), did = Number(req.params.did);
  const reason = cleanReason(req.body?.reason);
  if (!reason) { res.status(400).json({ error: "Give a reason." }); return; }
  const role = String(req.user?.role ?? ""), by = req.user?.username ?? "staff";
  try {
    const out = await db.transaction(async (tx) => {
      const [o] = await tx.select().from(ordersTable).where(eq(ordersTable.id, id)).for("update");
      if (!o) throw new PaymentRefused(404, "Order not found");
      if (o.paymentStatus !== "pending" || o.orderStatus === "cancelled") throw new PaymentRefused(400, "Only a discount on an unpaid bill can be taken off. A paid bill is put right with a credit note.");
      const row = (await activeDiscounts(tx, [id])).find(r => r.id === did);
      if (!row) throw new PaymentRefused(400, "That discount is not on this bill any more.");
      if (row.source === "event_reward") throw new PaymentRefused(400, "An event reward comes off by voiding its claim (Events).");
      const perm = row.source === "loyalty_reward" ? null : row.scope === "item" ? "pos_item_discount" : "pos_bill_discount";
      if (perm && !(await can(role, "pos", perm))) throw new PaymentRefused(403, `Needs permission: ${perm === "pos_item_discount" ? "Give item discounts" : "Give bill discounts"}. Ask a supervisor or the admin.`);
      await reverseDiscounts(tx, [row], reason, by);
      const amt = Number(row.amount);
      await tx.update(ordersTable).set({ discountAmount: String(round2(Math.max(0, Number(o.discountAmount ?? 0) - amt))), totalAmount: String(round2(Number(o.totalAmount) + amt)),
        notes: [o.notes, `Discount taken off (${row.reason}): ${reason}`].filter(Boolean).join(" | ") }).where(eq(ordersTable.id, id));
      return row;
    });
    const result = await getOrderWithItems(id);
    logActivity(req, { refType: "order", refId: id, what: `Took a discount off order #${id} at ${atOf(result)}: ${out.reason}, ${rs(Number(out.amount))} back on the bill (${reason})` });
    res.json(result);
  } catch (e: any) {
    if (e instanceof PaymentRefused) { res.status(e.status).json({ error: e.message }); return; }
    throw e;
  }
});

// fix-cancel-twice (2026-12-28): a cancel is one transaction holding the order's row. Two taps, two tabs or a retry: the second
// waits, then reads "cancelled" and changes nothing; a failure part-way undoes everything (__tests__/cancelTwice.test.ts).
class CancelRefused extends Error { constructor(public status: number, public body: Record<string, unknown>) { super(String(body.error)); } }
router.patch("/orders/:id/cancel", authenticate, requireAdminOrSupervisor, async (req: any, res): Promise<void> => {
  const id = parseId(req.params.id);
  const user = req.user?.username ?? "admin";
  const reason = String(req.body?.reason ?? "").trim().slice(0, 200);
  let orderBeforeCancel: typeof ordersTable.$inferSelect;
  try { orderBeforeCancel = await db.transaction(async (tx) => {
  // The members' rows first, then the order: the order the QR redeem, the receipts and the credit notes lock in. A paid bill's
  // customer too, so a receipt or credit note on it at the same moment is seen by the checks below.
  const [seen] = await tx.select({ status: ordersTable.paymentStatus, customer: ordersTable.loyaltyCustomerId }).from(ordersTable).where(eq(ordersTable.id, id));
  const members = (await tx.select({ c: loyaltyRedemptionsTable.loyaltyCustomerId }).from(loyaltyRedemptionsTable).where(eq(loyaltyRedemptionsTable.orderId, id))).map(r => r.c);
  if (seen?.status === "paid" && seen.customer) members.push(seen.customer);
  if (members.length) await tx.select({ id: loyaltyCustomersTable.id }).from(loyaltyCustomersTable).where(inArray(loyaltyCustomersTable.id, members)).orderBy(loyaltyCustomersTable.id).for("update");

  // If this order was already paid, cancelling it is effectively a full
  // refund — record it as a credit correction so the audit trail shows
  // exactly what was reversed, when, and by whom. This never touches the
  // original order row itself.
  const [orderBeforeCancel] = await tx.select().from(ordersTable).where(eq(ordersTable.id, id)).for("update");
  if (!orderBeforeCancel) throw new CancelRefused(404, { error: "Order not found" });
  if (orderBeforeCancel.paymentStatus === "cancelled") throw new CancelRefused(400, { error: "This order is already cancelled." });
  // Owner, 2026-12-13: a supervisor cancels only a paid bill of today's business day; an open order stays the admin's. The
  // Order log offers no "Cancel bill" on a posted or locked day (dayClosed); here a locked day is refused as before, and the
  // admin may still cancel on a posted day inside its open window or after a reopen (the posting reverses it on the day)
  if (req.user?.role === "supervisor") {
    if (orderBeforeCancel.paymentStatus !== "paid") throw new CancelRefused(403, { error: "Only the admin cancels an open order." });
    if (orderDay(orderBeforeCancel) !== nepalDay(new Date())) throw new CancelRefused(403, { error: "A supervisor cancels only bills of today's business day. Ask the admin." });
  }
  if (orderBeforeCancel.paymentStatus === "paid") {
    const day = orderDay(orderBeforeCancel);
    await assertOpenPeriod(day, "This bill", { alt: PAID_ORDER_ALT, ex: tx });
  }
  if (orderBeforeCancel.paymentStatus === "converted") throw new CancelRefused(400, { error: CONVERTED_MSG });
  // Owner, 2026-12-10: a paid bill says why it is cancelled (a duplicate, the wrong table…); kept on the correction, the refund and the audit log
  if (orderBeforeCancel.paymentStatus === "paid" && !reason) throw new CancelRefused(400, { error: "Say why this paid bill is cancelled.", needsReason: true });
  // A credit invoice that has customer receipts allocated to it cannot be cancelled until those receipts are voided
  const allocated = (await allocatedByOrder([id], tx)).get(id) ?? 0;
  if (allocated > 0) throw new CancelRefused(400, { error: `Receipts of Rs. ${allocated.toFixed(2)} are allocated to this credit invoice. Void those receipt vouchers first.` });
  const cnTotal = (await creditNotesByOrder([id], tx)).get(id) ?? 0;
  if (cnTotal > 0) throw new CancelRefused(400, { error: "This invoice has credit notes. Void them first." });
  // D1: a bill paid in cash says where the refund came from, recorded on today's drawer (lib/cashRefund.ts)
  let refund: { from: "drawer" | "owner"; amount: number; today: string; paidToday: boolean } | null = null;
  if (orderBeforeCancel.paymentStatus === "paid") {
    const { left } = await cashLeftToRefund(tx, id);
    if (left > 0) {
      const from = refundFromOf(req.body?.refundFrom);
      if (!from) throw new CancelRefused(400, { error: `This bill was paid Rs. ${left.toFixed(2)} in cash. Say where the refund came from: today's drawer or the owner's pocket.`, needsRefundFrom: true, cash: left, cardParts: await cardLeftToRefund(tx, id) });
      const today = nepalDay(new Date());
      const closed = await drawerOpenError(tx, today);
      if (closed) throw new CancelRefused(400, { error: closed });
      refund = { from, amount: left, today, paidToday: orderDay(orderBeforeCancel) === today };
    }
  }
  // G1: the card and QR parts say how they were refunded: on the machine, or by bank transfer (lib/cardRefund.ts)
  let card: { day: string; method: NonNullable<ReturnType<typeof cardMethodOf>>; refunds: { mode: string; amount: number }[] } | null = null;
  if (orderBeforeCancel.paymentStatus === "paid") {
    const day = nepalDay(new Date()), method = cardMethodOf(req.body);
    const p = await planCardRefunds(tx, { orderId: id, kind: "cancel", day, method, paidToday: orderDay(orderBeforeCancel) === day });
    if ("error" in p) throw new CancelRefused(400, { error: p.error, needsRefundMethod: p.needsRefundMethod ?? false, cardParts: p.parts });
    if (p.refunds.length) card = { day, method: method!, refunds: p.refunds };
  }
  if (orderBeforeCancel.paymentStatus === "paid") {
    await tx.insert(orderCorrectionsTable).values({
      originalOrderId: id,
      correctionType: "credit",
      amount: orderBeforeCancel.totalAmount,
      reason: `${CANCEL_REASON} — full refund — ${reason}`, // the VAT sales book finds the cancel by this prefix (LIKE CANCEL_REASON%, lib/reports/vatReturn.ts)
      createdAt: new Date(), // the cancel day in the VAT sales book: the app's clock, like every other date it stamps
      createdBy: user,
    });
  }

  // Restore inventory before cancelling
  const items = await tx.select().from(orderItemsTable).where(eq(orderItemsTable.orderId, id));
  await moveStockForSold(tx, items, await recipesFor(items.map(i => i.menuItemId), tx), 1, `Order #${id} cancelled — stock restored`, id, user);

  // Prep-waste entries for a cancelled order never actually happened — remove them.
  // The Stock Log keeps the full trail of the deduction and the restoration.
  await tx.delete(wasteLogsTable).where(eq(wasteLogsTable.orderId, id));

  // If this order had loyalty redemptions, delete them so levels can be redeemed again. A cycle-ending redemption gives back
  // exactly the points it took off (migration 041: points_deducted; was a fixed 1000 for level 5) and the cycle goes back one.
  // fix-loyalty-lock (2026-12-25): the members' rows are locked above, so the points come back once and a change made at the
  // same time still counts
  const reds = await tx.select().from(loyaltyRedemptionsTable).where(eq(loyaltyRedemptionsTable.orderId, id)).for("update");
  const cycleEnd = reds.find(r => (r.pointsDeducted ?? 0) > 0);
  if (cycleEnd) await tx.update(loyaltyCustomersTable).set({ totalPoints: sql`${loyaltyCustomersTable.totalPoints} + ${cycleEnd.pointsDeducted ?? 0}`, loopNumber: sql`GREATEST(1, ${loyaltyCustomersTable.loopNumber} - 1)` }).where(eq(loyaltyCustomersTable.id, cycleEnd.loyaltyCustomerId));
  if (reds.length) await tx.delete(loyaltyRedemptionsTable).where(eq(loyaltyRedemptionsTable.orderId, id));

  await tx.update(ordersTable).set({ orderStatus: "cancelled", paymentStatus: "cancelled" }).where(eq(ordersTable.id, id));
  if (refund) await recordRefund(tx, { day: refund.today, orderId: id, invoice: orderBeforeCancel.invoiceNumber ?? null, mode: "cancel", from: refund.from, paidToday: refund.paidToday, amount: refund.amount, reason, user });
  if (card) await recordCardRefunds(tx, { orderId: id, kind: "cancel", day: card.day, method: card.method, refunds: card.refunds, reason, user });
  return orderBeforeCancel;
  }); } catch (e) {
    if (e instanceof CancelRefused) { res.status(e.status).json(e.body); return; }
    if (e instanceof PeriodLockedError) { res.status(400).json({ error: e.message, locked: true }); return; }
    throw e;
  }
  await audit({ username: req.user?.username ?? null, action: "order_cancelled", ref: `order #${id}${orderBeforeCancel.invoiceNumber ? ` (${orderBeforeCancel.invoiceNumber})` : ""}`, detail: `${orderBeforeCancel.paymentStatus === "paid" ? `paid Rs. ${orderBeforeCancel.totalAmount}` : "unpaid"}${reason ? `: ${reason}` : ""}`, ip: req.ip });
  const result = await getOrderWithItems(id);
  if (!result) { res.status(404).json({ error: "Order not found" }); return; }
  logActivity(req, { page: "order_log", action: "change", refType: "order", refId: id, what: orderBeforeCancel.paymentStatus === "paid"
    ? `Cancelled paid ${billOf(result)} at ${atOf(result)} (${rs(orderBeforeCancel.totalAmount)}, full refund): ${reason}`
    : `Cancelled unpaid order #${id} at ${atOf(result)}${reason ? `: ${reason}` : ""}` });
  res.json(result);
});

// ── Profit for a day (admin): paid orders only, excludes VAT and card charge ──
router.get("/profit/daily", authenticate, async (req, res): Promise<void> => {
  const from = new Date(String(req.query.from ?? ""));
  const to = new Date(String(req.query.to ?? ""));
  if (isNaN(from.getTime()) || isNaN(to.getTime()) || from >= to) { res.status(400).json({ error: "Valid from and to times are required." }); return; }

  const reissued = await reissuedOrderIds(); // a re-issued invoice is not a second sale
  const dayOrders = (await db.select().from(ordersTable).where(and(
    eq(ordersTable.paymentStatus, "paid"),
    sql`COALESCE(${ordersTable.backdatedAt}, ${ordersTable.createdAt}) >= ${from}`,
    sql`COALESCE(${ordersTable.backdatedAt}, ${ordersTable.createdAt}) <= ${to}`,
  ))).filter(o => !reissued.has(o.id));
  const ids = dayOrders.map(o => o.id);
  const items = ids.length ? await db.select().from(orderItemsTable).where(inArray(orderItemsTable.orderId, ids)) : [];
  const byOrder = new Map<number, typeof items>();
  for (const it of items) byOrder.set(it.orderId, [...(byOrder.get(it.orderId) ?? []), it]);

  let revenueAll = 0, revenue = 0, cost = 0, ncCost = 0, costedOrders = 0, uncostedOrders = 0, uncostedRevenue = 0;
  for (const o of dayOrders) {
    const its = byOrder.get(o.id) ?? [];
    const net = o.isNc ? 0 : Math.max(0, parseFloat(String(o.totalAmount)) - parseFloat(String(o.vatAmount ?? 0)));
    revenueAll += net;
    const complete = its.length > 0 && its.every(i => i.costComplete);
    if (!complete) { uncostedOrders++; uncostedRevenue += net; continue; }
    const c = its.reduce((s, i) => s + parseFloat(String(i.unitCost ?? 0)) * i.quantity, 0);
    costedOrders++; revenue += net; cost += c;
    if (o.isNc) ncCost += c;
  }
  // Credit notes of these days (on their own Nepal day) come off revenue; a "not served" cancel also takes its cost back
  const cn = creditNoteEffect(await creditNotesBetween(nepalDay(from), nepalDay(to)));
  revenueAll -= cn.subtotal; revenue -= cn.subtotal; cost -= cn.restoredCost;
  const profit = revenue - cost;
  res.json({
    orders: dayOrders.length, costedOrders, uncostedOrders,
    revenueAll, revenue, cost, profit, creditNotes: cn,
    marginPct: revenue > 0 ? (profit / revenue) * 100 : null,
    ncCost, uncostedRevenue,
  });
});

// ── Give older orders a cost using TODAY's ingredient prices (marked as estimates) ──
router.post("/profit/recalculate", authenticate, async (_req, res): Promise<void> => {
  const pending = await db.select({ id: orderItemsTable.id, menuItemId: orderItemsTable.menuItemId }).from(orderItemsTable).where(eq(orderItemsTable.costComplete, false));
  const cache = new Map<number, { unitCost: string | null; costComplete: boolean }>();
  let updated = 0, stillIncomplete = 0;
  for (const row of pending) {
    let f = cache.get(row.menuItemId);
    if (!f) { f = await itemCostFields(row.menuItemId); cache.set(row.menuItemId, f); }
    if (!f.costComplete) { stillIncomplete++; continue; }
    await db.update(orderItemsTable).set({ unitCost: f.unitCost, costComplete: true, costEstimated: true }).where(eq(orderItemsTable.id, row.id));
    updated++;
  }
  logActivity(_req, { what: `Recalculated costs: ${updated} of ${pending.length} sold items now have a cost${stillIncomplete ? `, ${stillIncomplete} still have none` : ""}` });
  res.json({ checked: pending.length, updated, stillIncomplete });
});

// ── Add or change the customer on an unpaid order. (Monthly accounts were retired on 2026-11-24: this never merges bills.) ──
router.patch("/orders/:id/customer", authenticate, async (req: any, res): Promise<void> => {
  const id = parseId(req.params.id);
  const customerId = Number(req.body?.loyaltyCustomerId);
  if (!Number.isInteger(customerId) || customerId <= 0) { res.status(400).json({ error: "Choose a customer." }); return; }
  const [order] = await db.select().from(ordersTable).where(eq(ordersTable.id, id));
  if (!order) { res.status(404).json({ error: "Order not found" }); return; }
  if (order.paymentStatus !== "pending") { res.status(400).json({ error: "Only unpaid orders can change customer." }); return; }
  if (order.accountBill) { res.status(400).json({ error: MONTHLY_RETIRED_MSG }); return; }
  const [customer] = await db.select().from(loyaltyCustomersTable).where(eq(loyaltyCustomersTable.id, customerId));
  if (!customer) { res.status(404).json({ error: "Customer not found" }); return; }
  await db.update(ordersTable).set({ loyaltyCustomerId: customer.id }).where(eq(ordersTable.id, id));
  logActivity(req, { what: `Put order #${id} on ${customer.name}'s name`, refType: "order", refId: id });
  res.json({ ...(await getOrderWithItems(id)), mergedInto: null, accountOpened: false });
});

// Tiny endpoint for the notification chime: pending orders and their latest KOT number
const pendingKots = () => db
  .select({ id: ordersTable.id, kot: sql<number>`COALESCE(MAX(${orderItemsTable.kotNumber}), 1)` })
  .from(ordersTable)
  .leftJoin(orderItemsTable, eq(orderItemsTable.orderId, ordersTable.id))
  .where(eq(ordersTable.orderStatus, "pending"))
  .groupBy(ordersTable.id);
router.get("/orders-signal", authenticate, async (_req, res): Promise<void> => {
  res.json(await pendingKots()); // kept for devices on an older build (they poll it until they reload)
});

// speed (fix-speed-2): one call for both chimes, every 5 s on every till; ?orders=1 (the Orders page is open) adds a
// fingerprint of the exact active-orders list GET /orders?active=1 sends this viewer, so the page reloads only when
// something on it changed, whoever or whatever changed it (another device, a QR order, a stay, a payment)
router.get("/live-signal", authenticate, async (req, res): Promise<void> => {
  const [kots, tableRequests] = await Promise.all([pendingKots(), pendingTableRequests()]);
  const out: Record<string, unknown> = { kots, tableRequests };
  if (req.query.orders === "1") {
    const list = await buildOrderList([notInArray(ordersTable.orderStatus, ["completed", "cancelled"])], (req as any).user?.role);
    out.activeOrders = createHash("sha1").update(JSON.stringify(list)).digest("hex");
  }
  res.json(out);
});

// ── Cancel one KOT (unpaid bills only; Build 11: the POS page's "Cancel a KOT", only the admin by default) ──
router.post("/orders/:id/kots/:kot/cancel", authenticate, async (req: any, res): Promise<void> => {
  const id = parseId(req.params.id);
  const kot = parseInt(Array.isArray(req.params.kot) ? req.params.kot[0] : req.params.kot, 10);
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
  const admin = req.user?.username ?? "admin";
  // fix-cancel-twice: the checks and the stock return are one transaction holding the order's row, so a second request (or a
  // payment or a whole-order cancel at the same moment) waits and sees what the first one did
  let kotItems: { menuItemId: number; menuItemName: string | null; quantity: number; subtotal: string; kotNumber: number | null }[] = [], kotAmount = 0;
  try { await db.transaction(async (tx) => {
  const [order] = await tx.select().from(ordersTable).where(eq(ordersTable.id, id)).for("update");
  if (!order) throw new CancelRefused(404, { error: "Order not found" });
  if (order.paymentStatus !== "pending") throw new CancelRefused(400, { error: "Only unpaid bills can have a KOT cancelled. Use a correction for paid orders." });

  const allItems = await tx
    .select({ id: orderItemsTable.id, menuItemId: orderItemsTable.menuItemId, menuItemName: menuItemsTable.name, quantity: orderItemsTable.quantity, subtotal: orderItemsTable.subtotal, kotNumber: orderItemsTable.kotNumber })
    .from(orderItemsTable)
    .leftJoin(menuItemsTable, eq(orderItemsTable.menuItemId, menuItemsTable.id))
    .where(eq(orderItemsTable.orderId, id));
  kotItems = allItems.filter(i => (i.kotNumber ?? 1) === kot);
  if (kotItems.length === 0) throw new CancelRefused(404, { error: "That KOT was not found on this bill." });
  if (!allItems.some(i => (i.kotNumber ?? 1) !== kot)) throw new CancelRefused(400, { error: "This is the only KOT on the bill. Cancel the whole order instead." });

  kotAmount = kotItems.reduce((s, i) => s + parseFloat(String(i.subtotal)), 0);

  await moveStockForSold(tx, kotItems, await recipesFor(kotItems.map(i => i.menuItemId), tx), 1, `Order #${id} · KOT ${kot} cancelled — stock restored`, id, admin);
    await tx.delete(wasteLogsTable).where(and(eq(wasteLogsTable.orderId, id), eq(wasteLogsTable.kotNumber, kot)));
    await tx.delete(orderItemsTable).where(and(eq(orderItemsTable.orderId, id), eq(orderItemsTable.kotNumber, kot)));
    await tx.insert(orderKotCancellationsTable).values({
      orderId: id, kotNumber: kot,
      itemsText: kotItems.map(i => `${i.quantity}× ${i.menuItemName}`).join(", "),
      amount: String(kotAmount), reason: reason || null, cancelledBy: admin,
    });
    await tx.update(ordersTable).set({ totalAmount: String(Math.max(0, parseFloat(String(order.totalAmount)) - kotAmount)) }).where(eq(ordersTable.id, id));
  }); } catch (e) {
    if (e instanceof CancelRefused) { res.status(e.status).json(e.body); return; }
    throw e;
  }

  const result = await getOrderWithItems(id);
  logActivity(req, { refType: "order", refId: id, what: `Cancelled KOT ${kot} on order #${id} at ${atOf(result)}: ${listOf(kotItems)} (${rs(kotAmount)})${reason ? `: ${reason}` : ""}; the stock went back` });
  res.json(result);
});

// ── Remove one item (or part of its quantity) from an unpaid order (owner, 2026-11-30, migration 031) ──
// Build 11: the POS page's "Remove items from an unpaid bill" (the supervisor and the head barista by default) and "Take
// the last item off a KOT" (only the admin by default; otherwise the KOT is cancelled whole). "Was it already made?": no puts the ingredients back in stock; yes leaves them used and books them as waste
// (a Waste Log row with no order, so the day's posting takes it to 5100). Every removal is kept in order_kot_cancellations.
router.post("/orders/:id/items/:itemId/remove", authenticate, async (req: any, res): Promise<void> => {
  const role = String(req.user?.role ?? "");
  const lastItem = await can(role, "pos", "pos_last_item");
  const id = parseId(req.params.id);
  const itemId = parseInt(Array.isArray(req.params.itemId) ? req.params.itemId[0] : req.params.itemId, 10);
  const qty = Number(req.body?.quantity);
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 300) : "";
  const wasMade = req.body?.wasMade;
  if (!reason) { res.status(400).json({ error: "Give a reason." }); return; }
  if (typeof wasMade !== "boolean") { res.status(400).json({ error: "Say whether it was already made." }); return; }

  const [order] = await db.select().from(ordersTable).where(eq(ordersTable.id, id));
  if (!order) { res.status(404).json({ error: "Order not found" }); return; }
  if (order.paymentStatus !== "pending" || order.orderStatus === "cancelled") { res.status(400).json({ error: "Only items on an unpaid bill can be removed. Use a correction for paid orders." }); return; }
  // shortcut: a discount or loyalty reward was worked out on the old items, so it is not recalculated; removals come first
  if (parseFloat(String(order.discountAmount ?? 0)) > 0) { res.status(400).json({ error: "This bill already has a discount or loyalty reward, which was worked out on these items. Remove items before giving the discount." }); return; }

  const all = await db.select({ id: orderItemsTable.id, menuItemId: orderItemsTable.menuItemId, name: menuItemsTable.name, quantity: orderItemsTable.quantity, unitPrice: orderItemsTable.unitPrice, kotNumber: orderItemsTable.kotNumber })
    .from(orderItemsTable).leftJoin(menuItemsTable, eq(menuItemsTable.id, orderItemsTable.menuItemId)).where(eq(orderItemsTable.orderId, id));
  const line = all.find(i => i.id === itemId);
  if (!line) { res.status(404).json({ error: "That item is not on this bill." }); return; }
  if (!Number.isInteger(qty) || qty < 1 || qty > line.quantity) { res.status(400).json({ error: `Remove between 1 and ${line.quantity}.` }); return; }
  const kot = line.kotNumber ?? 1;
  const leftOnKot = all.filter(i => (i.kotNumber ?? 1) === kot).reduce((t, i) => t + i.quantity, 0) - qty;
  const leftOnBill = all.reduce((t, i) => t + i.quantity, 0) - qty;
  if (leftOnBill <= 0) { res.status(400).json({ error: "This is the last item on the bill. Cancel the whole order instead (admin)." }); return; }
  if (leftOnKot <= 0 && !lastItem) { res.status(403).json({ error: `This is the last item on KOT #${kot}. Ask the admin to cancel the KOT.` }); return; }

  const by = req.user?.username ?? role;
  const unitPrice = parseFloat(String(line.unitPrice));
  const amount = round2(unitPrice * qty);
  const label = `Order #${id} · KOT ${kot}: ${qty}× ${line.name ?? "item"} removed`;
  const recipe = await expandRecipeLines(line.menuItemId); // read before the transaction (it uses its own connection)
  // fix-pack 2026-12-01: everything read above may have changed (a new KOT, a payment, another removal), so the order row
  // is locked and the rules are checked again inside the transaction; the total is lowered in SQL, never overwritten
  class Refused extends Error { constructor(public status: number, msg: string) { super(msg); } }
  try { await db.transaction(async (tx) => {
    const [locked] = await tx.select().from(ordersTable).where(eq(ordersTable.id, id)).for("update");
    if (!locked || locked.paymentStatus !== "pending" || locked.orderStatus === "cancelled") throw new Refused(400, "Only items on an unpaid bill can be removed. Use a correction for paid orders.");
    if (parseFloat(String(locked.discountAmount ?? 0)) > 0) throw new Refused(400, "This bill already has a discount or loyalty reward, which was worked out on these items. Remove items before giving the discount.");
    const now = await tx.select({ id: orderItemsTable.id, quantity: orderItemsTable.quantity, kotNumber: orderItemsTable.kotNumber }).from(orderItemsTable).where(eq(orderItemsTable.orderId, id));
    const cur = now.find(i => i.id === line.id);
    if (!cur || cur.quantity < qty) throw new Refused(409, "This item changed on the bill meanwhile. Refresh and try again.");
    if (now.reduce((t, i) => t + i.quantity, 0) - qty <= 0) throw new Refused(400, "This is the last item on the bill. Cancel the whole order instead (admin).");
    if (now.filter(i => (i.kotNumber ?? 1) === kot).reduce((t, i) => t + i.quantity, 0) - qty <= 0 && !lastItem) throw new Refused(403, `This is the last item on KOT #${kot}. Ask the admin to cancel the KOT.`);
    for (const r of recipe) {
      const used = r.quantityRequired * qty, prep = r.wasteQuantity * qty;
      // this KOT's prep-waste rows for the ingredient shrink by the removed quantity (they belong to the sale)
      let toTake = prep;
      const prepRows = await tx.select().from(wasteLogsTable).where(and(eq(wasteLogsTable.orderId, id), eq(wasteLogsTable.kotNumber, kot), eq(wasteLogsTable.menuItemId, line.menuItemId), eq(wasteLogsTable.inventoryItemId, r.inventoryItemId)));
      for (const w of prepRows) {
        if (!(toTake > 1e-9)) break;
        const q = parseFloat(String(w.quantity)), take = Math.min(q, toTake);
        toTake -= take;
        if (q - take <= 1e-9) await tx.delete(wasteLogsTable).where(eq(wasteLogsTable.id, w.id));
        else await tx.update(wasteLogsTable).set({ quantity: String(Math.round((q - take) * 1000) / 1000) }).where(eq(wasteLogsTable.id, w.id));
      }
      const [inv] = await tx.select().from(inventoryItemsTable).where(eq(inventoryItemsTable.id, r.inventoryItemId));
      if (!inv || !(used + prep > 0)) continue;
      if (wasMade) {
        await tx.insert(wasteLogsTable).values({ inventoryItemId: inv.id, menuItemId: line.menuItemId, itemName: inv.name, quantity: String(Math.round((used + prep) * 1000) / 1000), unit: inv.unit, reason: `${label} after it was made: ${reason}`.slice(0, 500), wasteValue: "0", department: inv.department, changedBy: by });
      } else {
        const before = parseFloat(String(inv.currentStock)), after = before + used + prep;
        await tx.update(inventoryItemsTable).set({ currentStock: String(after) }).where(eq(inventoryItemsTable.id, inv.id));
        await tx.insert(inventoryLogsTable).values({ inventoryItemId: inv.id, changeAmount: String(used + prep), stockBefore: String(before), stockAfter: String(after), reason: `${label} (not made): stock restored`, orderId: id, menuItemId: line.menuItemId, changedBy: by, movementType: "sale_reversal" });
      }
    }
    if (qty === cur.quantity) await tx.delete(orderItemsTable).where(eq(orderItemsTable.id, line.id));
    else await tx.update(orderItemsTable).set({ quantity: cur.quantity - qty, subtotal: String(round2(unitPrice * (cur.quantity - qty))) }).where(eq(orderItemsTable.id, line.id));
    await tx.insert(orderKotCancellationsTable).values({ orderId: id, kotNumber: kot, kind: "item", orderItemId: line.id, quantity: qty, wasMade, itemsText: `${qty}× ${line.name ?? "item"}`, amount: String(amount), reason, cancelledBy: by });
    await tx.update(ordersTable).set({ totalAmount: sql`GREATEST(0, ${ordersTable.totalAmount} - ${String(amount)}::numeric)` }).where(eq(ordersTable.id, id));
  }); } catch (err) {
    if (err instanceof Refused) { res.status(err.status).json({ error: err.message }); return; }
    throw err;
  }
  logActivity(req, { action: leftOnKot <= 0 ? "pos_last_item" : "pos_remove_item", refType: "order", refId: id,
    what: `Took ${qty} x ${line.name ?? "item"} off order #${id} (KOT ${kot}, ${rs(amount)}): ${reason}; ${wasMade ? "already made, booked as waste" : "not made, the stock went back"}` });
  res.json(await getOrderWithItems(id));
});

// ── Change an unpaid order's table (merges into the new table's open bill if it has one) ──
router.patch("/orders/:id/table", authenticate, once("table_move"), async (req: any, res): Promise<void> => {
  const id = parseId(req.params.id);
  const raw = req.body?.tableId;
  const newTableId: number | null = raw === null || raw === undefined || raw === "" ? null : parseInt(String(raw), 10);
  if (newTableId !== null && Number.isNaN(newTableId)) { res.status(400).json({ error: "Invalid table" }); return; }

  let [order] = await db.select().from(ordersTable).where(eq(ordersTable.id, id));
  if (!order) { res.status(404).json({ error: "Order not found" }); return; }
  if (order.paymentStatus !== "pending") { res.status(400).json({ error: "Only unpaid orders can be moved to another table." }); return; }
  if (order.accountBill) { res.status(400).json({ error: "This is a monthly account bill. It belongs to the customer, not to a table." }); return; }
  if ((order.tableId ?? null) === newTableId) { res.status(400).json({ error: "The order is already on that table." }); return; }
  if (newTableId !== null) {
    const [table] = await db.select().from(cafeTablesTable).where(eq(cafeTablesTable.id, newTableId));
    if (!table) { res.status(404).json({ error: "Table not found" }); return; }
    if (!table.isOccupied) { res.status(400).json({ error: "That table is not open. Open it first." }); return; }
  }

  const username = req.user?.username ?? "staff";
  let mergedInto = null as number | null;

  try { await db.transaction(async (tx) => {
    await claimRequest(tx, req);
    let target = newTableId === null ? undefined : (await tx.select().from(ordersTable)
      .where(and(eq(ordersTable.tableId, newTableId), eq(ordersTable.paymentStatus, "pending"), eq(ordersTable.isNc, false), sql`${ordersTable.orderStatus} <> 'cancelled'`, sql`${ordersTable.id} <> ${id}`))
      .orderBy(desc(ordersTable.createdAt)).limit(1))[0];
    // fix-refund-twice: both bills are held (in id order) and read again, so two moves at once never add the bill twice
    const held = await tx.select().from(ordersTable).where(inArray(ordersTable.id, target ? [id, target.id] : [id])).orderBy(ordersTable.id).for("update");
    order = held.find(o => o.id === id)!;
    if (order.paymentStatus !== "pending") throw new PaymentRefused(400, "Only unpaid orders can be moved to another table.");
    if ((order.tableId ?? null) === newTableId) throw new PaymentRefused(400, "The order is already on that table.");
    if (target) {
      target = held.find(o => o.id === target!.id)!;
      if (target.paymentStatus !== "pending" || target.orderStatus === "cancelled" || target.tableId !== newTableId) throw new PaymentRefused(409, "The bill on that table just changed. Try again.");
    }

    if (!target) {
      await tx.update(ordersTable).set({ tableId: newTableId }).where(eq(ordersTable.id, id));
      return;
    }

    mergedInto = target.id;
    const [mk] = await tx.select({ m: sql<number>`COALESCE(MAX(${orderItemsTable.kotNumber}), 0)` }).from(orderItemsTable).where(eq(orderItemsTable.orderId, target.id));
    const [ck] = await tx.select({ m: sql<number>`COALESCE(MAX(${orderKotCancellationsTable.kotNumber}), 0)` }).from(orderKotCancellationsTable).where(eq(orderKotCancellationsTable.orderId, target.id));
    const offset = Math.max(Number(mk?.m ?? 0), Number(ck?.m ?? 0));

    const srcItems = await tx.select().from(orderItemsTable).where(eq(orderItemsTable.orderId, id));
    for (const it of srcItems) {
      await tx.update(orderItemsTable).set({
        orderId: target.id,
        kotNumber: offset + (it.kotNumber ?? 1),
        kotAt: it.kotAt ?? order.createdAt,
        kotNote: it.kotNote ?? ((it.kotNumber ?? 1) === 1 ? order.notes : null),
        kotBy: it.kotBy ?? order.createdBy,
      }).where(eq(orderItemsTable.id, it.id));
    }
    const srcWaste = await tx.select().from(wasteLogsTable).where(eq(wasteLogsTable.orderId, id));
    for (const w of srcWaste) {
      await tx.update(wasteLogsTable).set({ orderId: target.id, kotNumber: offset + (w.kotNumber ?? 1) }).where(eq(wasteLogsTable.id, w.id));
    }
    const srcCancels = await tx.select().from(orderKotCancellationsTable).where(eq(orderKotCancellationsTable.orderId, id));
    for (const c of srcCancels) {
      await tx.update(orderKotCancellationsTable).set({ orderId: target.id, kotNumber: offset + c.kotNumber }).where(eq(orderKotCancellationsTable.id, c.id));
    }
    await tx.update(loyaltyRedemptionsTable).set({ orderId: target.id }).where(eq(loyaltyRedemptionsTable.orderId, id));
    // item-discounts: the rows are insert-only, so a move is a reversing row here and a copy on the target
    const moving = await activeDiscounts(tx, [id]);
    await reverseDiscounts(tx, moving, `Moved to order #${target.id}`, username);
    for (const r of moving) await tx.insert(orderDiscountsTable).values({ orderId: target.id, orderItemId: r.orderItemId, scope: r.scope, source: r.source, method: r.method,
      value: r.value, amount: r.amount, reason: `${r.reason} (moved from order #${id})`.slice(0, 300), createdBy: r.createdBy });

    await tx.update(ordersTable).set({
      totalAmount: String(parseFloat(String(target.totalAmount)) + parseFloat(String(order.totalAmount))),
      discountAmount: String(parseFloat(String(target.discountAmount ?? 0)) + parseFloat(String(order.discountAmount ?? 0))),
      notes: [target.notes, order.notes].filter(Boolean).join(" | ") || null,
      orderStatus: "pending",
      loyaltyCustomerId: target.loyaltyCustomerId ?? order.loyaltyCustomerId ?? null,
    }).where(eq(ordersTable.id, target.id));
    await tx.update(ordersTable).set({
      orderStatus: "cancelled", paymentStatus: "cancelled", totalAmount: "0", discountAmount: "0",
      notes: [order.notes, `Merged into order #${target.id} (table changed by ${username})`].filter(Boolean).join(" | "),
    }).where(eq(ordersTable.id, id));
  }); } catch (e) {
    if (e instanceof PaymentRefused) { res.status(e.status).json({ error: e.message }); return; }
    throw e;
  }

  const result = await getOrderWithItems(mergedInto ?? id);
  logActivity(req, { refType: "order", refId: mergedInto ?? id, what: mergedInto ? `Moved order #${id} to ${atOf(result)}, joined to its open order #${mergedInto}` : `Moved order #${id} to ${atOf(result)}` });
  res.json({ ...result, mergedInto });
});

router.patch("/orders/:id/notes", authenticate, async (req, res): Promise<void> => {
  const id = parseId(req.params.id);
  const { notes } = req.body;
  const [existing] = await db.select().from(ordersTable).where(eq(ordersTable.id, id));
  if (!existing) { res.status(404).json({ error: "Order not found" }); return; }
  if (existing.paymentStatus === "converted") { res.status(400).json({ error: CONVERTED_MSG }); return; }
  if (existing.paymentStatus === "paid") {
    res.status(400).json({ error: "This order is already paid. Use a correction instead of editing it directly." });
    return;
  }
  await db.update(ordersTable).set({ notes: notes ?? null }).where(eq(ordersTable.id, id));
  const result = await getOrderWithItems(id);
  if (!result) { res.status(404).json({ error: "Order not found" }); return; }
  logActivity(req, { what: notes ? `Changed the note on order #${id}: ${notes}` : `Cleared the note on order #${id}`, refType: "order", refId: id });
  res.json(result);
});

router.post("/orders/:id/corrections", authenticate, requireAdmin, once("bill_refund"), async (req: any, res): Promise<void> => {
  const id = parseId(req.params.id);
  const { correctionType, amount, reason } = req.body;
  if (!correctionType || amount === undefined || !reason) {
    res.status(400).json({ error: "correctionType, amount, and reason are required" });
    return;
  }
  const [seen] = await db.select().from(ordersTable).where(eq(ordersTable.id, id));
  if (!seen) { res.status(404).json({ error: "Order not found" }); return; }
  if (!(await lockGuard(res, orderDay(seen), "This bill", { alt: PAID_ORDER_ALT }))) return;
  // one transaction holding the bill's row: a second refund waits, then sees what is left after the first
  let done;
  try { done = await db.transaction(async (tx) => {
    await claimRequest(tx, req);
    const [order] = await tx.select().from(ordersTable).where(eq(ordersTable.id, id)).for("update");
    if (order.paymentStatus === "converted") { throw new CancelRefused(400, { error: CONVERTED_MSG }); }
    // D1: a credit on a bill paid in cash is a cash refund: where it came from, recorded on today's drawer and posted
    // (Dr 4900 and its VAT share / Cr 1100 or 3000); never more than the bill's cash not yet refunded
    let refund: { from: "drawer" | "owner"; today: string } | null = null;
    let card: { day: string; method: NonNullable<ReturnType<typeof cardMethodOf>>; refunds: { mode: string; amount: number }[] } | null = null;
    const amt = Math.round(Number(amount) * 100) / 100;
    // fix-refund-twice: nothing is left to refund on a cancelled bill, on one whose credits already come to its total, or on
    // one whose cash, card and QR money has all gone back
    const refunded = (extra: string) => new CancelRefused(400, { error: `This bill is already refunded${extra}. Nothing was recorded.`, alreadyRefunded: true });
    if (correctionType === "credit" && order.paymentStatus === "cancelled") throw refunded(" or cancelled");
    if (correctionType === "credit" && order.paymentStatus === "paid") {
      const [done] = await tx.select({ n: sql<string>`COALESCE(SUM(${orderCorrectionsTable.amount}), 0)` }).from(orderCorrectionsTable)
        .where(and(eq(orderCorrectionsTable.originalOrderId, id), eq(orderCorrectionsTable.correctionType, "credit")));
      const credited = Number(done?.n ?? 0) + ((await creditNotesByOrder([id], tx)).get(id) ?? 0), total = Number(order.totalAmount);
      if (total > 0 && credited >= total - 0.004) throw refunded(` in full (Rs. ${total.toFixed(2)})`);
      const { cash, left } = await cashLeftToRefund(tx, id);
      // G1: a credit goes back to the cash part (refundFrom) or to a card/QR part (refundMethod); only one per credit
      const cardParts = await cardLeftToRefund(tx, id);
      const paidByCard = (await tx.select({ id: cardRefundsTable.id }).from(cardRefundsTable).where(eq(cardRefundsTable.orderId, id)).limit(1)).length > 0;
      if (!(left > 0) && !cardParts.length && (cash > 0 || paidByCard)) throw refunded(" in full");
      const toCard = cardParts.length > 0 && (req.body?.refundMethod != null || req.body?.refundMode != null || !(left > 0));
      if (toCard) {
        const day = nepalDay(new Date()), method = cardMethodOf(req.body);
        const p = await planCardRefunds(tx, { orderId: id, kind: "credit", day, method, amount: amt, mode: req.body?.refundMode ?? null, paidToday: false });
        if ("error" in p) { throw new CancelRefused(400, { error: p.error, needsRefundMethod: p.needsRefundMethod ?? false, cardParts: p.parts }); }
        card = { day, method: method!, refunds: p.refunds };
      } else if (left > 0) {
        if (!(amt > 0)) { throw new CancelRefused(400, { error: "Enter the amount refunded." }); }
        if (amt > left + 0.004) { throw new CancelRefused(400, { error: `Only Rs. ${left.toFixed(2)} of this bill's cash is left to refund.` }); }
        const from = refundFromOf(req.body?.refundFrom);
        if (!from) { throw new CancelRefused(400, { error: `This bill was paid in cash${cardParts.length ? " and by card or QR" : ""}. Say where the refund of Rs. ${amt.toFixed(2)} came from: today's drawer or the owner's pocket${cardParts.length ? ", or that it went back to the card or QR" : ""}.`, needsRefundFrom: true, cash: left, cardParts }); }
        const today = nepalDay(new Date());
        const closed = await drawerOpenError(tx, today);
        if (closed) { throw new CancelRefused(400, { error: closed }); }
        refund = { from, today };
      }
    }

    const [correction] = await tx.insert(orderCorrectionsTable).values({
      originalOrderId: id,
      createdAt: new Date(),
      correctionType,
      amount: String(amount),
      reason,
      createdBy: req.user?.username ?? "admin",
    }).returning();
    const movement = refund ? await recordRefund(tx, { day: refund.today, orderId: id, invoice: order.invoiceNumber ?? null, mode: "credit", from: refund.from, paidToday: false, amount: amt, reason: String(reason).slice(0, 200), user: req.user?.username ?? "admin" }) : null;
    const cardRows = card ? await recordCardRefunds(tx, { orderId: id, kind: "credit", day: card.day, method: card.method, refunds: card.refunds, reason: String(reason), user: req.user?.username ?? "admin" }) : [];
    return { order, correction, movement, cardRows, refund, card };
  }); } catch (e) {
    if (e instanceof CancelRefused) { res.status(e.status).json(e.body); return; }
    throw e;
  }
  const { order, correction, movement, cardRows, refund, card } = done;

  logActivity(req, { page: "order_log", action: "change", refType: "order", refId: id,
    what: `Recorded a ${correctionType} correction of ${rs(amount)} on ${billOf(order)}${refund ? `, refunded from ${refund.from === "drawer" ? "today's drawer" : "the owner's pocket"}` : card ? ", refunded to the card or QR" : ""}: ${reason}` });
  res.status(201).json({ ...correction, refundMovementId: movement?.id ?? null, cardRefundIds: cardRows.map((r: any) => r.id) });
});

router.get("/orders/:id/corrections", authenticate, async (req, res): Promise<void> => {
  const id = parseId(req.params.id);
  const corrections = await db.select().from(orderCorrectionsTable).where(eq(orderCorrectionsTable.originalOrderId, id)).orderBy(desc(orderCorrectionsTable.createdAt));
  res.json(corrections);
});

router.get("/order-corrections", authenticate, requireAdmin, async (_req, res): Promise<void> => {
  const corrections = await db
    .select({
      id: orderCorrectionsTable.id,
      originalOrderId: orderCorrectionsTable.originalOrderId,
      correctionType: orderCorrectionsTable.correctionType,
      amount: orderCorrectionsTable.amount,
      reason: orderCorrectionsTable.reason,
      createdBy: orderCorrectionsTable.createdBy,
      createdAt: orderCorrectionsTable.createdAt,
      orderTotal: ordersTable.totalAmount,
      invoiceNumber: ordersTable.invoiceNumber,
      isNc: ordersTable.isNc,
      accountBill: ordersTable.accountBill,
      ncPersonName: ordersTable.ncPersonName,
      ncReason: ordersTable.ncReason,
    })
    .from(orderCorrectionsTable)
    .leftJoin(ordersTable, eq(orderCorrectionsTable.originalOrderId, ordersTable.id))
    .orderBy(desc(orderCorrectionsTable.createdAt))
    .limit(200);
  res.json(corrections);
});

// Migration 086: what may be changed on a paid bill's payments, and why not (the Order Log's dialog)
router.get("/orders/:id/payment-method", authenticate, async (req: any, res): Promise<void> => {
  const out = await methodOptions(db, parseId(req.params.id), req.user?.role === "admin");
  if (!out) { res.status(404).json({ error: "Order not found" }); return; }
  res.json(out);
});

// Correct one payment's method (never the amount): { paymentId (null on an old bill without payment rows), from, to, reason }
router.post("/orders/:id/payment-method", authenticate, once("payment_method_change"), async (req: any, res): Promise<void> => {
  const id = parseId(req.params.id);
  let c: Awaited<ReturnType<typeof changeMethod>>;
  try {
    c = await db.transaction((tx) => changeMethod(tx, id, req.body ?? {}, { user: req.user?.username ?? "user", admin: req.user?.role === "admin", requestId: req.requestOnce?.requestId ?? null, claim: () => claimRequest(tx, req) }));
  } catch (e) { if (e instanceof MethodRefused) { res.status(e.status).json({ error: e.message }); return; } throw e; }
  const [o] = await db.select({ id: ordersTable.id, invoiceNumber: ordersTable.invoiceNumber }).from(ordersTable).where(eq(ordersTable.id, id));
  logActivity(req, { page: "order_log", action: "payment_method_change", what: `Changed the payment method of ${rs(Number(c.amount))} on ${billOf(o)}${c.taxInvoice ? " (tax invoice)" : ""} from ${modeName(c.oldMethod)} to ${modeName(c.newMethod)}: ${c.reason}`, refType: "order", refId: id });
  res.json(await getOrderWithItems(id));
});

// A reprint: "Reprint without approval" (the admin by default) gives a reason; anyone else uses their approved request for this
// bill (lib/reprints.ts). withBill also answers the bill itself, for a screen that does not hold it (the hotel, Reprint requests).
router.post("/orders/:id/print-log", authenticate, once("print_cafe_bill"), async (req: any, res): Promise<void> => {
  const id = parseId(req.params.id), direct = mayReprintDirectly(req);
  const given = String(req.body?.billType ?? "").trim().slice(0, 20), typed = String(req.body?.reason ?? "").trim().slice(0, 300);
  if (direct && (!given || !typed)) { res.status(400).json({ error: "billType and reason are required" }); return; }
  // IRD (migration 033): every reprint is numbered per bill ("Copy of Original (n)"); the bill row is locked so two
  // reprints at once never get the same number
  const notApproved = () => new ReprintRefused(403, "A reprint of this bill needs the admin's approval. Press Request reprint.");
  // a refusal is thrown, so the request number goes back with everything else and the same button works once it is approved
  const log = await db.transaction(async (tx) => {
    await claimRequest(tx, req);
    const locked = await tx.execute(sql`SELECT is_nc, bill_type FROM orders WHERE id = ${id} AND payment_status = 'paid' FOR UPDATE`);
    const bill = ((locked as any).rows ?? locked)[0];
    if (!(await maySeeDoc(tx, req, "cafe_bill", id))) throw notApproved();
    if (!bill) throw direct ? new ReprintRefused(400, "Only a paid bill can be reprinted.") : notApproved();
    const [{ n }] = await tx.select({ n: sql<number>`COALESCE(MAX(${billPrintLogsTable.copyNo}), 0)` }).from(billPrintLogsTable).where(eq(billPrintLogsTable.orderId, id));
    const reason = direct ? typed : await useApproval(tx, req, "cafe_bill", id, Number(n) + 1);
    if (!reason) throw notApproved();
    const [row] = await tx.insert(billPrintLogsTable).values({ orderId: id, billType: given || (bill.is_nc ? "nc" : bill.bill_type ?? "pan"), reason, printedBy: req.user?.username ?? "admin", copyNo: Number(n) + 1 }).returning();
    return row;
  }).catch((e: any) => { if (e instanceof ReprintRefused || e?.expose) { res.status(e.status).json({ error: e.message }); return null; } throw e; });
  if (!log) return;
  const [o] = await db.select({ id: ordersTable.id, invoiceNumber: ordersTable.invoiceNumber }).from(ordersTable).where(eq(ordersTable.id, id));
  logActivity(req, { page: "order_log", action: "print", what: `Reprinted ${billOf(o)} (${log.billType}), copy ${log.copyNo}: ${log.reason}`, refType: "order", refId: id });
  res.status(201).json(req.body?.withBill === true ? { ...log, bill: (await buildOrderList([eq(ordersTable.id, id)], req.user?.role))[0] } : log);
});

router.get("/bill-print-logs", authenticate, requireAdmin, async (_req, res): Promise<void> => {
  const logs = await db
    .select({
      id: billPrintLogsTable.id,
      orderId: billPrintLogsTable.orderId,
      billType: billPrintLogsTable.billType,
      reason: billPrintLogsTable.reason,
      printedBy: billPrintLogsTable.printedBy,
      copyNo: billPrintLogsTable.copyNo,
      createdAt: billPrintLogsTable.createdAt,
      orderTotal: ordersTable.totalAmount,
    })
    .from(billPrintLogsTable)
    .leftJoin(ordersTable, eq(billPrintLogsTable.orderId, ordersTable.id))
    .orderBy(desc(billPrintLogsTable.createdAt))
    .limit(200);
  res.json(logs);
});

export default router;
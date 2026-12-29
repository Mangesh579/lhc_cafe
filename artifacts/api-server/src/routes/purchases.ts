// Suppliers, ingredient-supplier links, purchase bills (GRN), supplier ledger and price history (roadmap step 2, part A),
// supplier payments (CV/PV) with allocation and advances, opening bills and aging (part B).
// Money (bill amounts, balances, prices) is served to the admin and the accountant only.
import { Router } from "express";
import { lockGuard } from "../lib/periodLock";
import { tdsTypesTable } from "@workspace/db";
import { UNCONFIRMED } from "../lib/tds";
const tdsTypeExists = async (code: string) => (await db.select({ id: tdsTypesTable.id }).from(tdsTypesTable).where(eq(tdsTypesTable.code, code))).length > 0;
import type { Response } from "express";
import { logActivity, plain, rs, bsDay, changes } from "../lib/activity";
import { purchaseErrorJson, confirmedWords, packWords } from "../lib/purchasePacks";
import {
  db, suppliersTable, ingredientSuppliersTable, purchaseBillsTable, purchaseBillItemsTable, ingredientPriceHistoryTable,
  inventoryItemsTable, ingredientComponentsTable, supplierPaymentsTable, payablesSettingsTable, debitNotesTable,
} from "@workspace/db";
import { and, eq, gte, lte, desc, inArray, ne, sql } from "drizzle-orm";
import { authenticate, type AuthRequest } from "../middlewares/auth";
import { once, claimRequest } from "../lib/requestOnce";
import { drawerCashError } from "./cash";
import { validateBill, validateSupplier, normalizePan, billNumberKey, overdueDays } from "../lib/purchaseRules";
import { createPurchaseBill, voidPurchaseBill, findDuplicate, billPaid, PurchaseError } from "../lib/purchasePosting";
import { nepalDay, isDay } from "../lib/ledgerData";
import { safeFiscalLabel } from "../lib/accountConversionRun";
import { round2 } from "../lib/payments";
import { loadBills, loadPayments, advancesBySupplier, createSupplierPayment, allocateSupplierPayment, voidSupplierPayment, createOpeningBill, openingDate } from "../lib/payables";
import { validatePayment, validateOpeningBill, agingBySupplier, dueThisWeek, supplierLedger, BUCKETS, BUCKET_LABEL } from "../lib/payableRules";
import { createDebitNote, allocateDebitNote, voidDebitNote, loadDebitNotes, returnableLines } from "../lib/debitNotes";
import { openBillsOf } from "../lib/payables";
import { approvesLines, sendForApproval, runRequest } from "./purchaseRequests";
import { DEPTS, can as canDo } from "../lib/access";
import { correctBill, addMissingItems, historyOf, windowProblem, blockedWords, additionPlan, additionBody, enteredTotal, drawerShortOf } from "../lib/billCorrections";

const router = Router();
const FIN = ["admin", "accountant"];
const roleOf = (req: AuthRequest) => (req.user?.role as string | undefined) ?? "";
const idOf = (raw: string | string[]) => parseInt(Array.isArray(raw) ? raw[0] : raw, 10);
const num = (v: unknown) => parseFloat(String(v ?? 0)) || 0;
function can(req: AuthRequest, res: Response, roles: string[]): boolean {
  if (!roles.includes(roleOf(req))) { res.status(403).json({ error: roles === FIN ? "Only the admin or the accountant can see purchase amounts." : "Not allowed" }); return false; }
  return true;
}
function fail(res: Response, e: any, req?: AuthRequest) {
  if (e instanceof PurchaseError) { res.status(e.status).json(purchaseErrorJson(e, req ?? {})); return; }
  if (String(e?.code) === "23505" || String(e?.cause?.code) === "23505") { res.status(409).json({ error: "That would create a duplicate (same PAN, or the same bill number from the same PAN)." }); return; }
  throw e;
}

// Bills with what is paid (at purchase, plus allocated payments) and still owed
const billsWithBalances = (where: any) => loadBills(db, where);

function totalsOf(bills: { status: string; total: number; paid: number; balance: number; overdue: boolean }[]) {
  const active = bills.filter((b: any) => b.status === "active");
  return {
    bills: active.length, billed: round2(active.reduce((s, b) => s + b.total, 0)), paid: round2(active.reduce((s, b) => s + b.paid, 0)),
    balance: round2(active.reduce((s, b) => s + b.balance, 0)), overdue: round2(active.filter((b: any) => b.overdue).reduce((s, b) => s + b.balance, 0)),
  };
}

// ── Suppliers ──
router.get("/suppliers", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const rows = await db.select().from(suppliersTable).orderBy(suppliersTable.name);
  if (!FIN.includes(roleOf(req))) { res.json(rows.map(({ notes, ...r }) => r)); return; }
  const bills = await billsWithBalances(eq(purchaseBillsTable.status, "active"));
  const advances = await advancesBySupplier(db);
  res.json(rows.map(s => {
    const t = totalsOf(bills.filter((b: any) => b.supplierId === s.id));
    const advance = advances.get(s.id) ?? 0;
    return { ...s, ...t, advance, net: round2(t.balance - advance) };
  }));
});

router.post("/suppliers", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const v = validateSupplier(req.body);
  if ("error" in v) { res.status(400).json({ error: v.error }); return; }
  if (v.defaultTdsType && !(await tdsTypeExists(v.defaultTdsType))) { res.status(400).json({ error: "Choose a TDS type from the list." }); return; }
  const [dup] = await db.select({ id: suppliersTable.id, name: suppliersTable.name }).from(suppliersTable).where(eq(suppliersTable.pan, v.pan));
  if (dup) { res.status(409).json({ error: `PAN ${v.pan} is already used by ${dup.name}.` }); return; }
  try {
    const [row] = await db.insert(suppliersTable).values({ ...v, createdBy: req.user?.username ?? "user" }).returning();
    logActivity(req, { what: `Added supplier ${row.name} (PAN ${row.pan})`, refType: "supplier", refId: row.id });
    res.status(201).json(row);
  } catch (e) { fail(res, e); }
});

router.patch("/suppliers/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = idOf(req.params.id);
  const v = validateSupplier(req.body);
  if ("error" in v) { res.status(400).json({ error: v.error }); return; }
  if (v.defaultTdsType && !(await tdsTypeExists(v.defaultTdsType))) { res.status(400).json({ error: "Choose a TDS type from the list." }); return; }
  const [dup] = await db.select({ id: suppliersTable.id, name: suppliersTable.name }).from(suppliersTable).where(and(eq(suppliersTable.pan, v.pan), sql`${suppliersTable.id} <> ${id}`));
  if (dup) { res.status(409).json({ error: `PAN ${v.pan} is already used by ${dup.name}.` }); return; }
  try {
    const [was] = await db.select().from(suppliersTable).where(eq(suppliersTable.id, id));
    const [row] = await db.update(suppliersTable).set({ ...v, updatedBy: req.user?.username ?? "user", updatedAt: new Date() }).where(eq(suppliersTable.id, id)).returning();
    if (!row) { res.status(404).json({ error: "Supplier not found" }); return; }
    const w: any = was ?? {}, r: any = row;
    const what = changes([["name", w.name, r.name], ["PAN", w.pan, r.pan], ["credit days", w.creditDays, r.creditDays], ["phone", w.phone, r.phone], ["address", w.address, r.address], ["VAT registered", w.vatRegistered ? "yes" : "no", r.vatRegistered ? "yes" : "no"], ["TDS type", w.defaultTdsType, r.defaultTdsType]]);
    logActivity(req, { what: what ? `Changed supplier ${row.name}: ${what}` : `Saved supplier ${row.name} with no changes`, refType: "supplier", refId: id });
    res.json(row);
  } catch (e) { fail(res, e); }
});

// Supplier ledger: every bill (number, date, items, total, paid, balance, due, overdue) and the totals
router.get("/suppliers/:id/ledger", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = idOf(req.params.id);
  const [supplier] = await db.select().from(suppliersTable).where(eq(suppliersTable.id, id));
  if (!supplier) { res.status(404).json({ error: "Supplier not found" }); return; }
  const bills = await billsWithBalances(eq(purchaseBillsTable.supplierId, id));
  const payments = await loadPayments(db, eq(supplierPaymentsTable.supplierId, id));
  const debitNotes = await loadDebitNotes(db, eq(debitNotesTable.supplierId, id));
  const active = payments.filter((p: any) => p.status === "active");
  const activeDn = debitNotes.filter((d: any) => d.status === "active");
  const advance = round2(active.reduce((s: number, p: any) => s + p.unallocated, 0) + activeDn.reduce((s: number, d: any) => s + d.unallocated, 0));
  const t = totalsOf(bills);
  const entries = supplierLedger(
    bills.filter((b: any) => b.status === "active").map((b: any) => ({ id: b.id, kind: b.kind, pjNumber: b.pjNumber, billNumber: b.billNumber, billDate: b.billDate, total: b.total, terms: b.terms, paidVia: b.paidVia, createdAt: new Date(b.createdAt).toISOString() })),
    active.map((p: any) => ({ id: p.id, voucherNo: p.voucherNo, paymentDate: p.paymentDate, paidVia: p.paidVia, amount: p.amount, reference: p.reference, createdAt: new Date(p.createdAt).toISOString() })),
    activeDn.map((d: any) => ({ id: d.id, noteNo: d.noteNo, noteDate: d.noteDate, billNumber: d.billNumber, total: d.total, createdAt: new Date(d.createdAt).toISOString() })),
  );
  res.json({
    supplier, bills, payments, debitNotes, entries,
    totals: { ...t, paid: round2(t.paid + active.reduce((s: number, p: any) => s + p.unallocated, 0)), returned: round2(activeDn.reduce((s: number, d: any) => s + d.total, 0)), advance, net: round2(t.balance - advance) },
    unpaid: bills.filter((b: any) => b.status === "active" && b.balance > 0),
  });
});

// ── Ingredient ↔ supplier links ──
router.get("/ingredient-suppliers", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const rows = await db.select({
    id: ingredientSuppliersTable.id, inventoryItemId: ingredientSuppliersTable.inventoryItemId, supplierId: ingredientSuppliersTable.supplierId,
    isPreferred: ingredientSuppliersTable.isPreferred, itemName: inventoryItemsTable.name, department: inventoryItemsTable.department, supplierName: suppliersTable.name,
  }).from(ingredientSuppliersTable)
    .innerJoin(inventoryItemsTable, eq(ingredientSuppliersTable.inventoryItemId, inventoryItemsTable.id))
    .innerJoin(suppliersTable, eq(ingredientSuppliersTable.supplierId, suppliersTable.id))
    .orderBy(inventoryItemsTable.name, suppliersTable.name);
  res.json(rows);
});

// Ingredients bought from outside with no supplier linked: not made in-house and no recipe (Build 16); Build 20: nor bought
// without a bill (market / petty cash), nor hidden
router.get("/ingredient-suppliers/unmapped", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const rows = await db.select({ id: inventoryItemsTable.id, name: inventoryItemsTable.name, department: inventoryItemsTable.department, category: inventoryItemsTable.category })
    .from(inventoryItemsTable)
    .where(sql`${inventoryItemsTable.id} NOT IN (SELECT inventory_item_id FROM ingredient_suppliers)
      AND ${inventoryItemsTable.id} NOT IN (SELECT parent_item_id FROM ingredient_components)
      AND NOT ${inventoryItemsTable.madeInHouse} AND NOT ${inventoryItemsTable.boughtWithoutBill} AND ${inventoryItemsTable.archivedAt} IS NULL`)
    .orderBy(inventoryItemsTable.department, inventoryItemsTable.name);
  res.json(rows);
});

router.post("/ingredient-suppliers", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const inventoryItemId = Number(req.body?.inventoryItemId), supplierId = Number(req.body?.supplierId), preferred = !!req.body?.preferred;
  if (!Number.isInteger(inventoryItemId) || !Number.isInteger(supplierId)) { res.status(400).json({ error: "Choose an ingredient and a supplier." }); return; }
  const [item] = await db.select({ id: inventoryItemsTable.id, name: inventoryItemsTable.name }).from(inventoryItemsTable).where(eq(inventoryItemsTable.id, inventoryItemId));
  const [sup] = await db.select({ id: suppliersTable.id, name: suppliersTable.name }).from(suppliersTable).where(eq(suppliersTable.id, supplierId));
  if (!item || !sup) { res.status(404).json({ error: "Ingredient or supplier not found." }); return; }
  await db.transaction(async (tx) => {
    if (preferred) await tx.update(ingredientSuppliersTable).set({ isPreferred: false }).where(eq(ingredientSuppliersTable.inventoryItemId, inventoryItemId));
    await tx.insert(ingredientSuppliersTable).values({ inventoryItemId, supplierId, isPreferred: preferred, createdBy: req.user?.username ?? "user" })
      .onConflictDoUpdate({ target: [ingredientSuppliersTable.inventoryItemId, ingredientSuppliersTable.supplierId], set: { isPreferred: preferred } });
  });
  logActivity(req, { what: `Linked ${plain(item.name)} to supplier ${sup.name}${preferred ? " (preferred)" : ""}`, refType: "supplier", refId: supplierId });
  res.status(201).json({ success: true });
});

// Unlinking is a setting change (no bill or stock is affected)
router.delete("/ingredient-suppliers/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const gone = await db.delete(ingredientSuppliersTable).where(eq(ingredientSuppliersTable.id, idOf(req.params.id))).returning();
  if (gone[0]) {
    const [it] = await db.select({ name: inventoryItemsTable.name }).from(inventoryItemsTable).where(eq(inventoryItemsTable.id, gone[0].inventoryItemId));
    const [su] = await db.select({ name: suppliersTable.name }).from(suppliersTable).where(eq(suppliersTable.id, gone[0].supplierId));
    logActivity(req, { what: `Unlinked ${plain(it?.name)} from supplier ${su?.name ?? ""}`, refType: "supplier", refId: gone[0].supplierId });
  }
  res.json({ success: true });
});

// ── Purchase bills ──
router.get("/purchase-bills", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const conds = [];
  if (isDay(req.query.from)) conds.push(gte(purchaseBillsTable.billDate, req.query.from));
  if (isDay(req.query.to)) conds.push(lte(purchaseBillsTable.billDate, req.query.to));
  const supplierId = Number(req.query.supplierId);
  if (Number.isInteger(supplierId) && supplierId > 0) conds.push(eq(purchaseBillsTable.supplierId, supplierId));
  if (req.query.status === "active" || req.query.status === "void") conds.push(eq(purchaseBillsTable.status, req.query.status));
  // Build 13: purchases without a bill (cash vouchers) have their own list (GET /cash-vouchers), never among the bills
  conds.push(ne(purchaseBillsTable.kind, "cash_voucher"));
  const bills = await billsWithBalances(conds.length ? and(...conds) : undefined);
  res.json({ bills: bills.slice(0, 500), totals: totalsOf(bills) });
});

// Asked by the form before saving: is this bill number from this PAN already entered?
router.get("/purchase-bills/check", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const pan = normalizePan(req.query.pan), bill = String(req.query.billNumber ?? "").trim();
  if (!pan || !bill) { res.json({ duplicate: null }); return; }
  res.json({ duplicate: await findDuplicate(db, pan, billNumberKey(bill)) });
});

// Build 19 (owner, 2026-12-22): the admin's check on old bills recorded without stock, entered in the last 30 days
router.get("/purchase-bills/recorded-only", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (req.user?.role !== "admin") { res.status(403).json({ error: "Only the admin sees this list." }); return; }
  const rows = await db.select({ id: purchaseBillsTable.id, pjNumber: purchaseBillsTable.pjNumber, kind: purchaseBillsTable.kind, supplierName: purchaseBillsTable.supplierName,
    billNumber: purchaseBillsTable.billNumber, billDate: purchaseBillsTable.billDate, total: purchaseBillsTable.total, createdBy: purchaseBillsTable.createdBy,
    createdAt: purchaseBillsTable.createdAt, status: purchaseBillsTable.status })
    .from(purchaseBillsTable).where(and(eq(purchaseBillsTable.addsToStock, false), sql`${purchaseBillsTable.createdAt} > now() - interval '30 days'`))
    .orderBy(desc(purchaseBillsTable.createdAt)).limit(200);
  res.json(rows.map(r => ({ ...r, total: round2(Number(r.total)) })));
});

router.get("/purchase-bills/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const [bill] = await billsWithBalances(eq(purchaseBillsTable.id, idOf(req.params.id)));
  if (!bill) { res.status(404).json({ error: "Purchase bill not found" }); return; }
  // bill-corrections: its history (corrections and additions), its later additions, the bill it was added to, and whether it
  // can be corrected directly now (correctBlocked: the plain reason when not) and where items added now would be dated
  const [row] = await db.select().from(purchaseBillsTable).where(eq(purchaseBillsTable.id, bill.id));
  const open = row.status === "active" && (row.kind === "purchase" || row.kind === "cash_voucher");
  const why = open ? await windowProblem(db, row.billDate, row.paidVia === "drawer") : null;
  let addsOn: { day: string; note: string | null } | null = null;
  if (open && !row.parentBillId) { try { addsOn = await additionPlan(db, row); } catch { addsOn = null; } }
  const parent = row.parentBillId ? (await db.select({ id: purchaseBillsTable.id, pjNumber: purchaseBillsTable.pjNumber }).from(purchaseBillsTable).where(eq(purchaseBillsTable.id, row.parentBillId)))[0] ?? null : null;
  res.json({ ...bill, debitNoteList: await loadDebitNotes(db, eq(debitNotesTable.billId, bill.id)), ...(await historyOf(db, bill.id)),
    parentBill: parent, correctBlocked: open ? (why ? blockedWords(row, why) : null) : null, addsOn, enteredTotal: open ? await enteredTotal(db, row) : null,
    canCorrect: await canDo(roleOf(req), "purchases", "bill_correct") });
});

// bill-corrections (owner, 2026-12-25): correct a saved bill or cash voucher in place, with a reason ("Correct purchase bills",
// the admin by default). Refused, with what to do instead, once its day is locked or its VAT month filed.
router.post("/purchase-bills/:id/correct", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = idOf(req.params.id);
  try {
    const short = await drawerShortOf(db, id, req.body ?? {}, "correct");
    if (short) { res.status(400).json({ error: short }); return; }
    const r = await correctBill(db, id, req.body ?? {}, { user: req.user?.username ?? "user" });
    logActivity(req, { page: "purchases", action: "bill_correct", refType: "purchase_bill", refId: id,
      what: `Corrected ${r.pjNumber}: ${r.words}. Reason: ${String(req.body?.correctionReason ?? req.body?.reason ?? "").trim()}${confirmedWords(r.priceConfirmed)}` });
    const [bill] = await billsWithBalances(eq(purchaseBillsTable.id, id));
    res.json({ ...bill, costLeft: r.costLeft, words: r.words });
  } catch (e) { fail(res, e, req); }
});

// bill-corrections: items missing from a saved bill or voucher, added to the same bill number with the supplier's paper total.
// Adding to stock without "Approve purchase-bill requests" for their department sends them for approval (Build 19).
router.post("/purchase-bills/:id/additions", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = idOf(req.params.id);
  try {
    const [parent] = await db.select().from(purchaseBillsTable).where(eq(purchaseBillsTable.id, id));
    if (!parent) { res.status(404).json({ error: "Purchase bill not found." }); return; }
    const itemIds = (Array.isArray(req.body?.lines) ? req.body.lines : []).map((l: any) => Number(l?.inventoryItemId)).filter((n: number) => Number.isInteger(n) && n > 0);
    if (parent.addsToStock !== false && itemIds.length && !(await approvesLines(roleOf(req), itemIds))) {
      const plan = await additionPlan(db, parent);
      const body = { ...additionBody(parent, req.body, plan.day), parentBillId: parent.id, paperTotal: req.body?.paperTotal, additionReason: req.body?.reason };
      await runRequest(res, async () => ({ sentForApproval: true, request: await sendForApproval(req, body, [...DEPTS]),
        message: "Sent for approval: the items are added to the bill when the admin, the accountant or a supervisor approves them." }), 202, req);
      return;
    }
    const short = await drawerShortOf(db, id, req.body ?? {}, "add");
    if (short) { res.status(400).json({ error: short }); return; }
    const r = await addMissingItems(db, id, req.body ?? {}, { user: req.user?.username ?? "user" });
    logActivity(req, { page: "purchases", action: "add", refType: "purchase_bill", refId: r.billId,
      what: `Added missing items to ${parent.pjNumber} (${parent.kind === "cash_voucher" ? "cash voucher" : `bill no. ${parent.billNumber}`}) as ${r.pjNumber}: ${rs(r.total)}, paper total ${rs(Number(req.body?.paperTotal))}. Reason: ${String(req.body?.reason ?? "").trim()}${r.note ? `. ${r.note}` : ""}${confirmedWords(r.priceConfirmed)}` });
    res.status(201).json(r);
  } catch (e) { fail(res, e, req); }
});

router.post("/purchase-bills", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!(await lockGuard(res, req.body?.billDate, "This purchase bill"))) return;
  const now = new Date();
  const v = validateBill(req.body, { today: nepalDay(now), currentFiscalYear: safeFiscalLabel(now), fiscalYearOf: (d) => safeFiscalLabel(new Date(`${d}T06:00:00Z`)) });
  if ("error" in v) { res.status(400).json({ error: v.error }); return; }
  // Build 19: adding to stock needs the Approve purchase-bill requests action for every department on the bill; anyone else's
  // bill waits in the approval list (an old bill only recorded needs none)
  if (v.addsToStock && !(await approvesLines(String(req.user?.role ?? ""), v.lines.map(l => l.inventoryItemId)))) {
    await runRequest(res, async () => ({ sentForApproval: true, request: await sendForApproval(req, req.body, [...DEPTS]),
      message: "Sent for approval: the stock is added when the admin, the accountant or a supervisor approves it." }), 202, req);
    return;
  }
  if (v.paidVia === "drawer") { const short = await drawerCashError(v.billDate, v.total); if (short) { res.status(400).json({ error: short }); return; } }
  try {
    const r = await createPurchaseBill(db, v, { user: req.user?.username ?? "user" });
    const [bill] = await billsWithBalances(eq(purchaseBillsTable.id, r.billId));
    const b: any = bill ?? {};
    logActivity(req, { what: `Entered purchase bill ${b.pjNumber ?? ""} from ${b.supplierName ?? "the supplier"}: bill no. ${b.billNumber}, ${bsDay(b.billDate)}, ${rs(b.total)}${v.paidVia ? `, paid ${v.paidVia === "drawer" ? "from the drawer" : `by ${v.paidVia}`}` : ", on credit"}${v.addsToStock ? "" : "; old bill recorded only, stock not changed"}${confirmedWords(r.priceConfirmed)}`, refType: "purchase_bill", refId: r.billId });
    res.status(201).json(bill);
  } catch (e) { fail(res, e, req); }
});

router.post("/purchase-bills/:id/void", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!can(req, res, FIN)) return;
  const [pb] = await db.select({ d: purchaseBillsTable.billDate, no: purchaseBillsTable.pjNumber }).from(purchaseBillsTable).where(eq(purchaseBillsTable.id, idOf(req.params.id)));
  if (pb && !(await lockGuard(res, pb.d, `Purchase bill ${pb.no}`))) return;
  const reason = String(req.body?.reason ?? "").trim().slice(0, 300);
  if (!reason) { res.status(400).json({ error: "A reason is required." }); return; }
  try {
    const r = await voidPurchaseBill(db, idOf(req.params.id), { reason, user: req.user?.username ?? "user" });
    logActivity(req, { page: "purchases", action: "change", what: `Voided purchase bill ${pb?.no ?? `#${req.params.id}`}: ${reason}`, refType: "purchase_bill", refId: idOf(req.params.id) });
    res.json({ success: true, ...r });
  } catch (e) { fail(res, e); }
});

// Price history per ingredient (and supplier)
router.get("/price-history", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const itemId = Number(req.query.inventoryItemId);
  if (!Number.isInteger(itemId) || itemId <= 0) { res.status(400).json({ error: "Choose an ingredient." }); return; }
  const rows = await db.select({
    id: ingredientPriceHistoryTable.id, billDate: ingredientPriceHistoryTable.billDate, supplierId: ingredientPriceHistoryTable.supplierId, supplierName: suppliersTable.name,
    quantity: ingredientPriceHistoryTable.quantity, unit: ingredientPriceHistoryTable.unit, rate: ingredientPriceHistoryTable.rate,
    landedUnitCost: ingredientPriceHistoryTable.landedUnitCost, billId: ingredientPriceHistoryTable.billId, pjNumber: purchaseBillsTable.pjNumber,
    returnedQuantity: ingredientPriceHistoryTable.returnedQuantity, addsToStock: purchaseBillsTable.addsToStock, // Build 19: "old bill, recorded only"
    packQty: purchaseBillItemsTable.packQty, packSize: purchaseBillItemsTable.packSize, packName: purchaseBillItemsTable.packName,
  }).from(ingredientPriceHistoryTable)
    .innerJoin(suppliersTable, eq(ingredientPriceHistoryTable.supplierId, suppliersTable.id))
    .leftJoin(purchaseBillItemsTable, eq(ingredientPriceHistoryTable.billItemId, purchaseBillItemsTable.id))
    .innerJoin(purchaseBillsTable, eq(ingredientPriceHistoryTable.billId, purchaseBillsTable.id))
    .where(and(eq(ingredientPriceHistoryTable.inventoryItemId, itemId), eq(ingredientPriceHistoryTable.status, "active")))
    .orderBy(desc(ingredientPriceHistoryTable.billDate), desc(ingredientPriceHistoryTable.id)).limit(200);
  res.json(rows.map(r => ({ ...r, quantity: round2(num(r.quantity) - num(r.returnedQuantity)), boughtQuantity: num(r.quantity), returnedQuantity: num(r.returnedQuantity), rate: num(r.rate), landedUnitCost: num(r.landedUnitCost),
    pack: r.packQty != null && r.packName ? packWords(num(r.packQty), num(r.packSize), r.packName, r.unit) : null })));
});

// ── Part B: opening-balance date and opening bills ──
router.get("/payables/settings", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  res.json({ openingDate: await openingDate(db) });
});

router.patch("/payables/settings", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const d = req.body?.openingDate;
  if (!isDay(d)) { res.status(400).json({ error: "Enter the opening-balance date." }); return; }
  if (d > nepalDay(new Date())) { res.status(400).json({ error: "The opening-balance date cannot be in the future." }); return; }
  const [late] = await db.select({ billDate: purchaseBillsTable.billDate, billNumber: purchaseBillsTable.billNumber }).from(purchaseBillsTable)
    .where(and(eq(purchaseBillsTable.kind, "opening"), eq(purchaseBillsTable.status, "active"), sql`${purchaseBillsTable.billDate} > ${d}`)).limit(1);
  if (late) { res.status(400).json({ error: `Opening bill ${late.billNumber} is dated ${late.billDate}, after that date. Void it first.` }); return; }
  const values = { openingDate: d, updatedBy: req.user?.username ?? "user", updatedAt: new Date() };
  await db.insert(payablesSettingsTable).values({ id: 1, ...values }).onConflictDoUpdate({ target: payablesSettingsTable.id, set: values });
  logActivity(req, { what: `Set the supplier opening-balance date to ${bsDay(d)}` });
  res.json({ openingDate: d });
});

router.post("/opening-bills", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!(await lockGuard(res, req.body?.billDate, "This opening bill"))) return;
  const v = validateOpeningBill(req.body, { today: nepalDay(new Date()), openingDate: await openingDate(db) });
  if ("error" in v) { res.status(400).json({ error: v.error }); return; }
  try {
    const id = await createOpeningBill(db, v, { user: req.user?.username ?? "user" });
    const [bill] = await billsWithBalances(eq(purchaseBillsTable.id, id));
    const b: any = bill ?? {};
    logActivity(req, { what: `Entered opening bill ${b.billNumber} from ${b.supplierName ?? "the supplier"}: ${bsDay(b.billDate)}, ${rs(b.total)} still owed`, refType: "purchase_bill", refId: id });
    res.status(201).json(bill);
  } catch (e) { fail(res, e); }
});

// ── Part B: supplier payments (CV cash from the drawer, PV cheque or online) ──
router.get("/supplier-payments", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const conds = [];
  if (isDay(req.query.from)) conds.push(gte(supplierPaymentsTable.paymentDate, req.query.from));
  if (isDay(req.query.to)) conds.push(lte(supplierPaymentsTable.paymentDate, req.query.to));
  const supplierId = Number(req.query.supplierId);
  if (Number.isInteger(supplierId) && supplierId > 0) conds.push(eq(supplierPaymentsTable.supplierId, supplierId));
  res.json((await loadPayments(db, conds.length ? and(...conds) : undefined)).slice(0, 500));
});

router.get("/supplier-payments/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const [p] = await loadPayments(db, eq(supplierPaymentsTable.id, idOf(req.params.id)));
  if (!p) { res.status(404).json({ error: "Payment not found" }); return; }
  const [supplier] = await db.select().from(suppliersTable).where(eq(suppliersTable.id, p.supplierId));
  res.json({ ...p, supplierPan: supplier?.pan ?? null });
});

router.post("/supplier-payments", authenticate, once("supplier_payment"), async (req: AuthRequest, res: Response): Promise<void> => {
  if (!(await lockGuard(res, req.body?.paymentDate ?? nepalDay(new Date()), "This supplier payment"))) return;
  const now = new Date();
  const v = validatePayment(req.body, { today: nepalDay(now), currentFiscalYear: safeFiscalLabel(now), fiscalYearOf: (d) => safeFiscalLabel(new Date(`${d}T06:00:00Z`)) });
  if ("error" in v) { res.status(400).json({ error: v.error }); return; }
  if (v.paidVia === "drawer") { const short = await drawerCashError(v.paymentDate, v.amount); if (short) { res.status(400).json({ error: short }); return; } }
  try {
    const id = await db.transaction(async (tx) => { await claimRequest(tx, req); return createSupplierPayment(tx, v, req.body?.allocations, { user: req.user?.username ?? "user" }); });
    const [p] = await loadPayments(db, eq(supplierPaymentsTable.id, id));
    // 5b: a TDS type the accountant has not confirmed yet is allowed, with a warning
    const [row] = await db.select({ code: supplierPaymentsTable.tdsType }).from(supplierPaymentsTable).where(eq(supplierPaymentsTable.id, id));
    const [t] = row?.code ? await db.select().from(tdsTypesTable).where(eq(tdsTypesTable.code, row.code)) : [];
    const pp: any = p ?? {};
    logActivity(req, { what: `Paid supplier ${pp.supplierName}: ${pp.voucherNo}, ${rs(pp.amount)}${pp.paidVia ? ` ${pp.paidVia === "drawer" ? "from the drawer" : `by ${pp.paidVia}`}` : ""}${Number(pp.tdsAmount) > 0 ? `, TDS ${rs(pp.tdsAmount)} withheld` : ""}`, refType: "supplier_payment", refId: id });
    res.status(201).json({ ...p, tdsWarning: t && !t.confirmedAt ? UNCONFIRMED : null });
  } catch (e) { fail(res, e); }
});

router.post("/supplier-payments/:id/allocate", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = idOf(req.params.id);
  try {
    await allocateSupplierPayment(db, id, req.body?.allocations, { user: req.user?.username ?? "user" });
    const [p] = await loadPayments(db, eq(supplierPaymentsTable.id, id));
    const n = Array.isArray(req.body?.allocations) ? req.body.allocations.length : 0;
    logActivity(req, { what: `Set off supplier payment ${(p as any)?.voucherNo} (${(p as any)?.supplierName}) against ${n} bill${n === 1 ? "" : "s"}`, refType: "supplier_payment", refId: id });
    res.json(p);
  } catch (e) { fail(res, e); }
});

router.post("/supplier-payments/:id/void", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!can(req, res, FIN)) return;
  const [sp] = await db.select({ d: supplierPaymentsTable.paymentDate, no: supplierPaymentsTable.voucherNo }).from(supplierPaymentsTable).where(eq(supplierPaymentsTable.id, idOf(req.params.id)));
  if (sp && !(await lockGuard(res, sp.d, `Supplier payment ${sp.no}`))) return;
  const reason = String(req.body?.reason ?? "").trim().slice(0, 300);
  if (!reason) { res.status(400).json({ error: "A reason is required." }); return; }
  try {
    await voidSupplierPayment(db, idOf(req.params.id), { reason, user: req.user?.username ?? "user" });
    logActivity(req, { page: "purchases", action: "change", what: `Voided supplier payment ${sp?.no ?? `#${req.params.id}`}: ${reason}`, refType: "supplier_payment", refId: idOf(req.params.id) });
    res.json({ success: true });
  } catch (e) { fail(res, e); }
});

// ── Part C: purchase returns (debit notes) ──
router.get("/purchase-bills/:id/returnable", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = idOf(req.params.id);
  const [bill] = await db.select().from(purchaseBillsTable).where(eq(purchaseBillsTable.id, id));
  if (!bill) { res.status(404).json({ error: "Purchase bill not found" }); return; }
  res.json({ billId: id, kind: bill.kind, status: bill.status, billDate: bill.billDate, lines: bill.kind === "opening" ? [] : await returnableLines(db, id) });
});

router.get("/debit-notes", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const conds = [];
  if (isDay(req.query.from)) conds.push(gte(debitNotesTable.noteDate, req.query.from));
  if (isDay(req.query.to)) conds.push(lte(debitNotesTable.noteDate, req.query.to));
  const supplierId = Number(req.query.supplierId);
  if (Number.isInteger(supplierId) && supplierId > 0) conds.push(eq(debitNotesTable.supplierId, supplierId));
  res.json((await loadDebitNotes(db, conds.length ? and(...conds) : undefined)).slice(0, 500));
});

router.get("/debit-notes/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const [n] = await loadDebitNotes(db, eq(debitNotesTable.id, idOf(req.params.id)));
  if (!n) { res.status(404).json({ error: "Debit note not found" }); return; }
  res.json(n);
});

router.post("/debit-notes", authenticate, once("debit_note"), async (req: AuthRequest, res: Response): Promise<void> => {
  if (!(await lockGuard(res, req.body?.noteDate ?? nepalDay(new Date()), "This debit note"))) return;
  const now = new Date();
  try {
    const id = await db.transaction(async (outer) => { await claimRequest(outer, req); return createDebitNote(outer, req.body, { today: nepalDay(now), currentFiscalYear: safeFiscalLabel(now), fiscalYearOf: (d) => safeFiscalLabel(new Date(`${d}T06:00:00Z`)) }, {
      user: req.user?.username ?? "user",
      billBalance: async (tx, billId) => (await loadBills(tx, eq(purchaseBillsTable.id, billId)))[0]?.balance ?? 0,
    }); });
    const [n] = await loadDebitNotes(db, eq(debitNotesTable.id, id));
    const dn: any = n ?? {};
    logActivity(req, { what: `Returned goods to ${dn.supplierName}: debit note ${dn.noteNo} on bill ${dn.billNumber}, ${rs(dn.total)}`, refType: "debit_note", refId: id });
    res.status(201).json(n);
  } catch (e) { fail(res, e); }
});

router.post("/debit-notes/:id/allocate", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = idOf(req.params.id);
  try {
    await allocateDebitNote(db, id, req.body?.allocations, { user: req.user?.username ?? "user", openBills: openBillsOf });
    const [n] = await loadDebitNotes(db, eq(debitNotesTable.id, id));
    logActivity(req, { what: `Set off debit note ${(n as any)?.noteNo} (${(n as any)?.supplierName}) against other bills`, refType: "debit_note", refId: id });
    res.json(n);
  } catch (e) { fail(res, e); }
});

router.post("/debit-notes/:id/void", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!can(req, res, FIN)) return;
  const [dn] = await db.select({ d: debitNotesTable.noteDate, no: debitNotesTable.noteNo }).from(debitNotesTable).where(eq(debitNotesTable.id, idOf(req.params.id)));
  if (dn && !(await lockGuard(res, dn.d, `Debit note ${dn.no}`))) return;
  const reason = String(req.body?.reason ?? "").trim().slice(0, 300);
  if (!reason) { res.status(400).json({ error: "A reason is required." }); return; }
  try {
    await voidDebitNote(db, idOf(req.params.id), { reason, user: req.user?.username ?? "user" });
    logActivity(req, { page: "purchases", action: "change", what: `Voided debit note ${dn?.no ?? `#${req.params.id}`}: ${reason}`, refType: "debit_note", refId: idOf(req.params.id) });
    res.json({ success: true });
  } catch (e) { fail(res, e); }
});

// ── Part B: aging by supplier (Nepal day) and bills due this week ──
router.get("/payables/aging", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const today = nepalDay(new Date());
  const bills = await billsWithBalances(eq(purchaseBillsTable.status, "active"));
  const advances = await advancesBySupplier(db);
  const rows = agingBySupplier(bills.map((b: any) => ({ supplierId: b.supplierId, dueDate: b.dueDate, balance: b.balance })), advances, today);
  const suppliers = await db.select({ id: suppliersTable.id, name: suppliersTable.name, pan: suppliersTable.pan }).from(suppliersTable);
  const out = [...rows.entries()].map(([id, r]) => ({ supplierId: id, name: suppliers.find(x => x.id === id)?.name ?? `#${id}`, pan: suppliers.find(x => x.id === id)?.pan ?? null, ...r }))
    .sort((a, b) => b.net - a.net || a.name.localeCompare(b.name));
  const totals: Record<string, number> = {};
  for (const r of out) for (const k of [...BUCKETS, "total", "advance", "net"] as const) totals[k] = round2((totals[k] ?? 0) + (r as any)[k]);
  const open = bills.filter((b: any) => b.balance > 0.004);
  res.json({
    today, buckets: BUCKETS.map(k => ({ key: k, label: BUCKET_LABEL[k] })), suppliers: out, totals,
    dueThisWeek: dueThisWeek(open, today).map((b: any) => ({ id: b.id, supplierName: b.supplierName, billNumber: b.billNumber, kind: b.kind, billDate: b.billDate, dueDate: b.dueDate, balance: b.balance })),
    overdue: open.filter((b: any) => b.overdue).sort((a: any, b: any) => b.daysOverdue - a.daysOverdue).map((b: any) => ({ id: b.id, supplierName: b.supplierName, billNumber: b.billNumber, kind: b.kind, dueDate: b.dueDate, daysOverdue: b.daysOverdue, balance: b.balance })),
  });
});

export default router;

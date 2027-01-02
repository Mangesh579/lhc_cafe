import { Router } from "express";
import { lastMethodChange, lockMethodChanges, METHOD_CHANGED_MSG } from "../lib/paymentMethodChange";
import type { Response } from "express";
import { logActivity, rs, bsDay } from "../lib/activity";
import { db, cashDaysTable, cashMovementsTable, expensesTable, expenseChangesTable, auditLogTable } from "@workspace/db";
import { eq, and, lt, gte, lte, desc, sql } from "drizzle-orm";
import { authenticate, type AuthRequest } from "../middlewares/auth";
import { once, claimRequest } from "../lib/requestOnce";
import { validatePayout, drawerShortError } from "../lib/cashRules";
import { nextVoucherNumber } from "../lib/fiscal";
import { lockGuard, lockStatusOf } from "../lib/periodLock";
import { unknownExpenseCategory } from "./gl";
import { drawerEffect, REFUND_KINDS } from "../lib/cashRefund";
import { supplierPaymentsBetween } from "../lib/supplierPaymentsRead";
import { isDay, dayRangeUtc, paidOrdersBetween, nepalDay, cashSalesOf, receiptsBetween } from "../lib/ledgerData";

const router = Router();

const DRAWER_ROLES = ["admin", "supervisor", "head_barista", "accountant"];
const PAY_VIEW = ["admin", "accountant"]; // step 7: who may see a salary
const MOVE_KINDS = ["deposit", "owner_draw", "other_in", "other_out"];
const MOVE_WORDS: Record<string, string> = { deposit: "a bank deposit", owner_draw: "money the owner took", other_in: "other cash in", other_out: "other cash out" };
// Step 3b (accountant): other cash in / out names its account; a deposit names its bank
export const OTHER_CASH_ACCOUNTS = ["4200", "7100", "3000", "3100"];
const round2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => parseFloat(String(v));
const clean = (v: unknown, max: number): string | null => { const s = String(v ?? "").trim().slice(0, max); return s || null; };
const idOf = (raw: string | string[]) => parseInt(Array.isArray(raw) ? raw[0] : raw, 10);

function allowed(req: AuthRequest, res: Response): boolean {
  if (!DRAWER_ROLES.includes((req.user?.role as string | undefined) ?? "")) { res.status(403).json({ error: "Not allowed" }); return false; }
  return true;
}

export async function computeDay(day: string) {
  const [row] = await db.select().from(cashDaysTable).where(eq(cashDaysTable.day, day));
  const [prev] = await db.select().from(cashDaysTable)
    .where(and(lt(cashDaysTable.day, day), eq(cashDaysTable.status, "closed")))
    .orderBy(desc(cashDaysTable.day)).limit(1);
  const suggestedOpening = prev?.countedClosing != null ? num(prev.countedClosing) : 0;
  const opening = row ? num(row.openingBalance) : suggestedOpening;

  const { from, to } = dayRangeUtc(day);
  // Only the cash part of each bill (split bills count each part in its own mode); NC and credit never count
  const cashSales = cashSalesOf(await paidOrdersBetween(from, to));
  const salesTotal = cashSales.reduce((s, o) => s + o.amount, 0);

  // Credit customers paying their balance in cash (receipt vouchers) put cash in the drawer
  const cashReceipts = (await receiptsBetween(day, day, "cash")).map(r => ({ id: r.id, voucherNo: r.voucherNo, customer: r.customerName ?? `Customer #${r.customerId}`, reference: r.reference ?? null, amount: r.amount }));
  const receiptsTotal = cashReceipts.reduce((s, r) => s + r.amount, 0);

  // Suppliers paid in cash from the drawer (CV). Not expenses: the purchase bill already booked the cost.
  const supplierPayments = (await supplierPaymentsBetween(day, day, ["drawer"])).map(p => ({ id: p.id, voucherNo: p.voucherNo, supplier: p.supplierName, amount: p.amount }));
  const supplierPaymentsTotal = supplierPayments.reduce((s, p) => s + p.amount, 0);
  // 6c: fee refunds paid from the drawer (RF-, with a CV number)
  const feeRefunds = ((await db.execute(sql`SELECT f.id, f.voucher_no, f.cv_no, f.amount, c.name FROM fee_refunds f LEFT JOIN loyalty_customers c ON c.id = f.customer_id
    WHERE f.status = 'active' AND f.paid_via = 'drawer' AND f.refund_date = ${day} ORDER BY f.id`)) as any).rows.map((r: any) => ({ id: Number(r.id), voucherNo: r.voucher_no, cvNo: r.cv_no, customer: r.name ?? null, amount: round2(parseFloat(r.amount) || 0) }));
  const feeRefundsTotal = round2(feeRefunds.reduce((s: number, r: any) => s + r.amount, 0));
  // step 7: salaries and staff advances paid from the drawer (CV)
  const staffCash = ((await db.execute(sql`SELECT 'salary' AS kind, p.id, p.voucher_no, p.amount, e.name FROM salary_payments p LEFT JOIN employees e ON e.id = p.employee_id
      WHERE p.status = 'active' AND p.paid_via = 'drawer' AND p.payment_date = ${day}
    UNION ALL SELECT 'advance', a.id, a.voucher_no, a.amount, e.name FROM staff_advances a LEFT JOIN employees e ON e.id = a.employee_id
      WHERE a.status = 'active' AND a.kind = 'advance' AND a.paid_via = 'drawer' AND a.advance_date = ${day} ORDER BY 1, 2`)) as any).rows
    .map((r: any) => ({ kind: r.kind as string, id: Number(r.id), voucherNo: r.voucher_no, employee: r.name ?? null, amount: round2(parseFloat(r.amount) || 0) }));
  const staffCashTotal = round2(staffCash.reduce((s: number, r: any) => s + r.amount, 0));

  const exp = await db.select().from(expensesTable)
    .where(and(eq(expensesTable.expenseDate, day), eq(expensesTable.status, "active"), eq(expensesTable.paidFromDrawer, true)))
    .orderBy(expensesTable.id);
  const payouts = exp.map(e => ({ id: e.id, voucherNo: e.voucherNo ?? null, createdBy: e.createdBy, category: e.category, vendor: e.vendor, description: e.description, billNumber: e.billNumber ?? null, amount: round2(num(e.amount)) }));
  const payoutsTotal = payouts.reduce((s, p) => s + p.amount, 0);

  const moves = await db.select().from(cashMovementsTable)
    .where(and(eq(cashMovementsTable.day, day), eq(cashMovementsTable.status, "active")))
    .orderBy(cashMovementsTable.id);
  const sum = (kind: string) => moves.filter(m => m.kind === kind).reduce((s, m) => s + num(m.amount), 0);
  const deposits = sum("deposit"), ownerDraws = sum("owner_draw"), otherIn = sum("other_in"), otherOut = sum("other_out");
  // D1: refunds of cancelled or credited cash bills (lib/cashRefund.ts says what each kind does to the drawer)
  const refunds = round2(moves.reduce((s, m) => s + drawerEffect(m.kind, num(m.amount)), 0));

  const expected = round2(opening + salesTotal + receiptsTotal + otherIn + refunds - payoutsTotal - supplierPaymentsTotal - feeRefundsTotal - staffCashTotal - deposits - ownerDraws - otherOut);
  return {
    date: day,
    record: row ?? null,
    status: row?.status ?? "not_opened",
    opening: round2(opening), suggestedOpening: round2(suggestedOpening), suggestedFrom: prev?.day ?? null,
    cashSales, salesTotal: round2(salesTotal),
    cashReceipts, receiptsTotal: round2(receiptsTotal),
    payouts, payoutsTotal: round2(payoutsTotal),
    supplierPayments, supplierPaymentsTotal: round2(supplierPaymentsTotal), feeRefunds, feeRefundsTotal, staffCash, staffCashTotal,
    movements: moves, deposits: round2(deposits), ownerDraws: round2(ownerDraws), otherIn: round2(otherIn), otherOut: round2(otherOut), refunds,
    expected,
  };
}

// QA 2026-12: the one guard for every payment that takes cash out of the drawer (payouts, movements, expenses,
// purchase bills, supplier payments, salaries, advances, fee refunds). shortcut: checked before the write, not under a lock; two
// payouts at the same second could still both pass, acceptable for one drawer. Only an open drawer day is checked: a closed
// day is refused by its own rule, and a day never opened (old history typed in later) has no counted opening to check against.
export async function drawerCashError(day: string, amount: number): Promise<string | null> {
  if (!(amount > 0)) return null;
  const d = await computeDay(day);
  return d.status === "open" ? drawerShortError(d.expected, amount, day) : null;
}

router.get("/cash/day", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const day = isDay(req.query.date) ? req.query.date : nepalDay(new Date());
  const data = await computeDay(day);
  const open = await db.select({ day: cashDaysTable.day }).from(cashDaysTable)
    .where(and(eq(cashDaysTable.status, "open"), lt(cashDaysTable.day, day))).orderBy(cashDaysTable.day);
  const changedAfterClose = data.record?.status === "closed" && data.record.expectedClosing != null
    ? round2(data.expected - num(data.record.expectedClosing)) : 0;
  // 7-fix: salaries are for the admin and the accountant only; other drawer roles see the day's total, no names or rows
  const seesPay = PAY_VIEW.includes((req.user?.role as string | undefined) ?? "");
  const openingChanges = (await db.select().from(auditLogTable).where(and(eq(auditLogTable.action, "cash_opening_changed"), eq(auditLogTable.ref, day))).orderBy(desc(auditLogTable.id)))
    .map(a => { let d: any = {}; try { d = JSON.parse(a.detail ?? "{}"); } catch {} return { at: a.at, by: a.username, from: d.from, to: d.to, note: d.note }; });
  // QA 2026-12: an earlier day reclosed with another count leaves this day's opening behind; say so (a change by "Change opening" is on purpose)
  const openingMismatch = data.record && data.suggestedFrom && !openingChanges.length && Math.abs(data.opening - data.suggestedOpening) >= 0.005
    ? { previousDay: data.suggestedFrom, previousCount: data.suggestedOpening, opening: data.opening } : null;
  res.json({ ...data, openingMismatch, staffCash: seesPay ? data.staffCash : [], unclosedBefore: open.map(o => o.day), changedAfterClose, openingChanges, openingLocked: await lockStatusOf(day).then(l => l.posted || l.locked) });
});

router.get("/cash/history", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const rows = await db.select().from(cashDaysTable).orderBy(desc(cashDaysTable.day)).limit(31);
  res.json(rows);
});

router.post("/cash/open", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const day = req.body?.date;
  const amt = num(req.body?.openingBalance);
  if (!isDay(day)) { res.status(400).json({ error: "A valid date is required." }); return; }
  if (isNaN(amt) || amt < 0) { res.status(400).json({ error: "Enter the opening cash (0 or more)." }); return; }
  if (!(await lockGuard(res, day, "This drawer day"))) return;
  const [exists] = await db.select().from(cashDaysTable).where(eq(cashDaysTable.day, day));
  if (exists) { res.status(400).json({ error: "This day is already opened." }); return; }
  await db.insert(cashDaysTable).values({ day, openingBalance: String(round2(amt)), status: "open", openedBy: req.user?.username ?? "user" });
  logActivity(req, { what: `Opened the cash drawer for ${bsDay(day)} with ${rs(amt)}`, refType: "cash_day", refId: day });
  res.status(201).json({ success: true });
});

// Owner, 2026-12-13: the admin corrects a day's opening cash, with a note, also after the day is opened (open or closed),
// never once the day is posted or locked or its month is closed. Old and new amount, who, when and the note go to the
// insert-only audit_log in the same transaction; a closed day's expected cash and difference are worked out again.
router.post("/cash/opening", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if ((req.user?.role as string | undefined) !== "admin") { res.status(403).json({ error: "Only the admin can change the opening cash." }); return; }
  const day = req.body?.date, amt = num(req.body?.openingBalance), note = clean(req.body?.note, 300);
  if (!isDay(day)) { res.status(400).json({ error: "A valid date is required." }); return; }
  if (isNaN(amt) || amt < 0) { res.status(400).json({ error: "Enter the opening cash (0 or more)." }); return; }
  if (!note) { res.status(400).json({ error: "Add a note saying why the opening cash changes." }); return; }
  const s = await lockStatusOf(day);
  if (s.posted || s.locked) { res.status(400).json({ error: `This drawer day is ${s.monthClosed ? "in a closed month" : s.posted ? "posted to the books" : "locked"}; its opening cash can no longer change.`, locked: true }); return; }
  const [rec] = await db.select().from(cashDaysTable).where(eq(cashDaysTable.day, day));
  if (!rec) { res.status(400).json({ error: "Open the day first, with its opening cash." }); return; }
  const from = round2(num(rec.openingBalance)), to = round2(amt);
  if (from === to) { res.status(400).json({ error: "That is already the opening cash." }); return; }
  await db.transaction(async tx => {
    await tx.update(cashDaysTable).set({ openingBalance: String(to) }).where(eq(cashDaysTable.day, day));
    await tx.insert(auditLogTable).values({ username: req.user?.username ?? null, action: "cash_opening_changed", ref: day, detail: JSON.stringify({ from, to, note }), ip: req.ip ?? null });
  });
  const data = await computeDay(day);
  if (rec.status === "closed" && rec.countedClosing != null) {
    await db.update(cashDaysTable).set({ expectedClosing: String(data.expected), difference: String(round2(num(rec.countedClosing) - data.expected)) }).where(eq(cashDaysTable.day, day));
  }
  logActivity(req, { page: "cash_drawer", action: "change", what: `Changed the opening cash of ${bsDay(day)} from ${rs(from)} to ${rs(to)}: ${note}`, refType: "cash_day", refId: day });
  res.json({ from, to, expected: data.expected });
});

async function requireOpenDay(day: unknown, res: Response): Promise<string | null> {
  if (!isDay(day)) { res.status(400).json({ error: "A valid date is required." }); return null; }
  if (!(await lockGuard(res, day, "This drawer day"))) return null; // step 3d: movements, voids, payouts and the close
  const [rec] = await db.select().from(cashDaysTable).where(eq(cashDaysTable.day, day));
  if (!rec) { res.status(400).json({ error: "Open the day first, with its opening cash." }); return null; }
  if (rec.status === "closed") { res.status(400).json({ error: "This day's drawer is closed." }); return null; }
  return day;
}

router.post("/cash/movements", authenticate, once("cash_movement"), async (req: AuthRequest, res: Response): Promise<void> => {
  const day = await requireOpenDay(req.body?.date, res);
  if (!day) return;
  const amt = num(req.body?.amount);
  if (!MOVE_KINDS.includes(req.body?.kind)) { res.status(400).json({ error: "Choose the kind of movement." }); return; }
  if (!(amt > 0)) { res.status(400).json({ error: "Enter an amount above 0." }); return; }
  const kind = req.body.kind;
  if (kind !== "other_in") { const short = await drawerCashError(day, round2(amt)); if (short) { res.status(400).json({ error: short }); return; } }
  const bankAccount = kind === "deposit" ? String(req.body?.bankAccount ?? "") : null;
  if (kind === "deposit" && !["nabil", "hbl"].includes(bankAccount!)) { res.status(400).json({ error: "Choose the bank the cash was deposited into: Nabil or HBL." }); return; }
  const accountCode = kind === "other_in" || kind === "other_out" ? String(req.body?.accountCode ?? "") : null;
  if (accountCode !== null && !OTHER_CASH_ACCOUNTS.includes(accountCode)) { res.status(400).json({ error: "Choose the account: 4200 Other income, 7100 Other expenses, 3000 Owner's capital or 3100 Drawings." }); return; }
  const [row] = await db.transaction(async (tx) => {
    await claimRequest(tx, req);
    return tx.insert(cashMovementsTable).values({
      day, kind, amount: String(round2(amt)), description: clean(req.body?.description, 300), reference: clean(req.body?.reference, 80),
      bankAccount, accountCode, createdBy: req.user?.username ?? "user",
    }).returning();
  });
  logActivity(req, { what: `Recorded ${MOVE_WORDS[kind]} of ${rs(amt)} on the drawer of ${bsDay(day)}${bankAccount ? ` (to ${bankAccount === "nabil" ? "Nabil" : "HBL"})` : ""}${row.description ? `: ${row.description}` : ""}`, refType: "cash_movement", refId: row.id });
  res.status(201).json(row);
});

router.post("/cash/movements/:id/void", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!allowed(req, res)) return;
  const reason = clean(req.body?.reason, 300);
  if (!reason) { res.status(400).json({ error: "A reason is required." }); return; }
  const [m] = await db.select().from(cashMovementsTable).where(eq(cashMovementsTable.id, idOf(req.params.id)));
  if (!m || m.status === "void") { res.status(404).json({ error: "Movement not found." }); return; }
  // D1: a refund belongs to its cancelled or credited bill; voiding it alone would leave the bill refunded with no cash out
  if ((REFUND_KINDS as readonly string[]).includes(m.kind)) { res.status(400).json({ error: "This refund belongs to a cancelled or credited bill and cannot be voided on its own." }); return; }
  const day = await requireOpenDay(m.day, res);
  if (!day) return;
  await db.update(cashMovementsTable).set({ status: "void", voidReason: `${reason} (by ${req.user?.username ?? "user"})` }).where(eq(cashMovementsTable.id, m.id));
  logActivity(req, { page: "cash_drawer", action: "change", what: `Voided ${MOVE_WORDS[m.kind] ?? "a drawer movement"} of ${rs(m.amount)} on ${bsDay(m.day)}: ${reason}`, refType: "cash_movement", refId: m.id });
  res.json({ success: true });
});

// Petty cash: becomes an expense paid from the drawer, with its own CV number (same CV series as suppliers paid in cash)
router.post("/cash/payout", authenticate, once("cash_payout"), async (req: AuthRequest, res: Response): Promise<void> => {
  const day = await requireOpenDay(req.body?.date, res);
  if (!day) return;
  const v = validatePayout(req.body);
  if ("error" in v) { res.status(400).json({ error: v.error }); return; }
  { const bad = await unknownExpenseCategory(v.category); if (bad) { res.status(400).json({ error: bad }); return; } }
  { const short = await drawerCashError(day, v.amount); if (short) { res.status(400).json({ error: short }); return; } }
  const user = req.user?.username ?? "user";
  const row = await db.transaction(async (tx) => {
    await claimRequest(tx, req);
    const voucherNo = await nextVoucherNumber(tx, "CV", "CV", new Date(`${day}T06:00:00Z`));
    const [r] = await tx.insert(expensesTable).values({
      expenseDate: day, type: v.type, category: v.category, subcategory: null,
      description: v.description, vendor: v.vendor, amount: String(v.amount),
      paymentMethod: "cash", paidFromDrawer: true, billNumber: v.billNumber, voucherNo, isRecurring: false, createdBy: user,
    } as any).returning();
    await tx.insert(expenseChangesTable).values({ expenseId: r.id, action: "created", details: `Petty cash payout from the drawer, ${voucherNo}${v.billNumber ? `, bill no. ${v.billNumber}` : ", no bill"}`, changedBy: user });
    return r;
  });
  logActivity(req, { what: `Paid ${rs(v.amount)} petty cash from the drawer, ${row.voucherNo}, to ${v.vendor || v.description || "no name"}${v.billNumber ? ` (bill ${v.billNumber})` : " (no bill)"}`, refType: "expense", refId: row.id });
  res.status(201).json(row);
});

router.post("/cash/close", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const day = await requireOpenDay(req.body?.date, res);
  if (!day) return;
  const counted = num(req.body?.counted);
  if (isNaN(counted) || counted < 0) { res.status(400).json({ error: "Enter the cash you counted." }); return; }
  const methodMark = await lastMethodChange(db); // 086: a payment method changed while the cash is added up asks for a reload
  const data = await computeDay(day);
  const diff = round2(counted - data.expected);
  const note = clean(req.body?.note, 300);
  if (Math.abs(diff) >= 0.005 && !note) { res.status(400).json({ error: "The count differs from the expected cash. Add a note explaining it." }); return; }
  const closed = await db.transaction(async (tx) => {
    await lockMethodChanges(tx);
    if (await lastMethodChange(tx) !== methodMark) return false;
    await tx.update(cashDaysTable).set({
      status: "closed", expectedClosing: String(data.expected), countedClosing: String(round2(counted)), difference: String(diff),
      note, closedBy: req.user?.username ?? "user", closedAt: new Date(),
    }).where(eq(cashDaysTable.day, day));
    return true;
  });
  if (!closed) { res.status(409).json({ error: METHOD_CHANGED_MSG }); return; }
  logActivity(req, { what: `Closed the cash drawer of ${bsDay(day)}: counted ${rs(counted)}, expected ${rs(data.expected)}${Math.abs(diff) >= 0.005 ? `, ${diff > 0 ? "over" : "short"} by ${rs(Math.abs(diff))} (${note})` : ""}`, refType: "cash_day", refId: day });
  res.json({ expected: data.expected, counted: round2(counted), difference: diff });
});

router.post("/cash/reopen", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if ((req.user?.role as string | undefined) !== "admin") { res.status(403).json({ error: "Only the admin can reopen a closed day." }); return; }
  const day = req.body?.date;
  const reason = clean(req.body?.reason, 300);
  if (!isDay(day) || !reason) { res.status(400).json({ error: "A date and a reason are required." }); return; }
  if (!(await lockGuard(res, day, "This drawer day"))) return;
  const [rec] = await db.select().from(cashDaysTable).where(eq(cashDaysTable.day, day));
  if (!rec || rec.status !== "closed") { res.status(400).json({ error: "That day is not closed." }); return; }
  await db.update(cashDaysTable).set({
    status: "open", expectedClosing: null, countedClosing: null, difference: null, closedAt: null, closedBy: null,
    note: [rec.note, `Reopened by ${req.user?.username ?? "admin"}: ${reason}`].filter(Boolean).join(" | "),
  }).where(eq(cashDaysTable.day, day));
  logActivity(req, { page: "cash_drawer", action: "change", what: `Reopened the closed cash drawer of ${bsDay(day)}: ${reason}`, refType: "cash_day", refId: day });
  res.json({ success: true });
});

export default router;
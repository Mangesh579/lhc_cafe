// Build 13 A2 (owner's brief 2026-12-21, addendum 1): purchases without a bill (cash vouchers, lib/cashVoucher.ts). Recording one
// is "Record a purchase without a bill" on Purchase bills (a kitchen or drinks role sends it for approval, as a bill:
// routes/purchaseRequests.ts); the monthly list "Purchases without a bill" and its download are the page's View; the accountant
// ticks each voucher reviewed ("Review purchases without a bill"); the admin sets the two warning amounts.
import { Router } from "express";
import type { Response } from "express";
import ExcelJS from "exceljs";
import { db, purchaseBillsTable, purchaseBillItemsTable, payablesSettingsTable } from "@workspace/db";
import { and, eq, gte, inArray, lte, isNull } from "drizzle-orm";
import { authenticate, type AuthRequest } from "../middlewares/auth";
import { lockGuard } from "../lib/periodLock";
import { mayReq, DEPTS, deptOf } from "../lib/access";
import { approvesLines, sendForApproval, runRequest } from "./purchaseRequests";
const userRole = (req: AuthRequest) => String(req.user?.role ?? "");
import { purchaseErrorJson, confirmedWords, packWords } from "../lib/purchasePacks";
import { audit } from "../lib/audit";
import { logActivity, rs, bsDay, plain, changes } from "../lib/activity";
import { nepalDay } from "../lib/ledgerData";
import { setChoices } from "../lib/accountingChoices";
import { safeFiscalLabel } from "../lib/accountConversionRun";
import { bsYearMonthOf, bsMonthRange } from "../lib/fiscal";
import { vatActiveOn } from "../lib/taxes";
import { round2 } from "../lib/payments";
import { drawerCashError } from "./cash";
import { PurchaseError } from "../lib/purchasePosting";
import { validateCashVoucher, createCashVoucher, cvSettings, cvWarnings, cvReasonText, CV_REASONS, DuplicateVoucher, sameSellerDay, sellerKey, CV_PAID_FROM, cvPaidFromOf, cvPaidWords } from "../lib/cashVoucher";

const router = Router();
const userOf = (req: AuthRequest) => req.user?.username ?? "user";
const idOf = (raw: string | string[]) => parseInt(Array.isArray(raw) ? raw[0] : raw, 10);
const num = (v: unknown) => parseFloat(String(v ?? 0)) || 0;

// "tomatoes, onions and 2 more"
export const itemsSummary = (names: string[]) => names.length <= 3 ? names.join(", ") : `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`;
export const cvSentence = (no: string, names: string[], total: number, from: string, reason: string, paid: string = "from petty cash") =>
  `Recorded cash voucher ${no}: ${plain(itemsSummary(names))} ${rs(total)} ${paid}, bought from ${plain(from)}, no bill (${reason})`;

router.post("/cash-vouchers", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!(await lockGuard(res, req.body?.billDate, "This purchase"))) return;
  const now = new Date(), s = await cvSettings(db, req.body?.billDate);
  const v = validateCashVoucher(req.body, { today: nepalDay(now), currentFiscalYear: safeFiscalLabel(now), fiscalYearOf: (d) => safeFiscalLabel(new Date(`${d}T06:00:00Z`)), warnAmount: s.warnAmount });
  if ("error" in v) { res.status(400).json({ error: v.error }); return; }
  // Build 19: as a purchase bill, adding to stock without the approve action sends the voucher for approval
  if (v.addsToStock && !(await approvesLines(userRole(req), v.lines.map(l => l.inventoryItemId)))) {
    const by = v.boughtBy && mayReq(req, "purchases", "change") ? v.boughtBy : userOf(req);
    await runRequest(res, async () => ({ sentForApproval: true, request: await sendForApproval(req, { ...req.body, kind: "cash_voucher" }, [...DEPTS], by),
      message: "Sent for approval: the stock is added when the admin, the accountant or a supervisor approves it." }), 202, req);
    return;
  }
  if (v.paidFrom === "petty_cash") { const short = await drawerCashError(v.billDate, v.total); if (short) { res.status(400).json({ error: short }); return; } } // Build 17: the drawer only for petty cash
  // who bought it: the person entering it, unless their role may change purchases (the accountant enters for someone else)
  const boughtBy = v.boughtBy && mayReq(req, "purchases", "change") ? v.boughtBy : userOf(req);
  try {
    // Build 13b H3: a voucher like one this person saved a moment ago is refused once; "Save anyway" sends confirmDuplicate
    const r = await createCashVoucher(db, v, { user: userOf(req), boughtBy, duplicate: req.body?.confirmDuplicate === true ? "note" : "refuse" });
    const items = await db.select({ name: purchaseBillItemsTable.itemName }).from(purchaseBillItemsTable).where(and(eq(purchaseBillItemsTable.billId, r.billId), isNull(purchaseBillItemsTable.replacedBy)));
    logActivity(req, { what: cvSentence(r.voucherNo, items.map(i => i.name), v.total, r.sellerName, cvReasonText({ cvReason: v.reason, cvReasonNote: v.reasonNote }), cvPaidWords(v.paidFrom, v.bankAccount)) + (boughtBy !== userOf(req) ? `; bought by ${boughtBy}` : "") + (v.addsToStock ? "" : "; old bill recorded only, stock not changed") + confirmedWords(r.priceConfirmed)
      + (r.duplicateOf ? `; saved after the warning that ${r.duplicateOf} is like it` : ""), refType: "purchase_bill", refId: r.billId });
    // Build 13b H2: the same seller's vouchers of that day, added up
    const day = await sameSellerDay(db, v.billDate, sellerKey({ supplierId: v.supplierId, from: v.from }));
    const words = `${v.billDate === nepalDay(now) ? "Today's vouchers" : `The vouchers of ${bsDay(v.billDate)}`} from ${plain(r.sellerName)}`;
    res.status(201).json({ id: r.billId, voucherNo: r.voucherNo, total: v.total, warnings: cvWarnings(v.total, s, await vatActiveOn(v.billDate), { ...day, words }) });
  } catch (e: any) {
    if (e instanceof DuplicateVoucher) { res.status(409).json({ duplicate: true, voucherNo: e.voucherNo, message: e.message, error: e.message }); return; }
    if (e instanceof PurchaseError) { res.status(e.status).json(purchaseErrorJson(e, req)); return; }
    throw e;
  }
});

// The month's vouchers (a BS month; this month by default), with the totals per person
async function monthOf(q: any) {
  const cur = bsYearMonthOf(nepalDay(new Date()));
  const year = Number(q.year) || cur.year, month = Number(q.month) || cur.month;
  if (!(year >= 2080 && year <= 2100 && month >= 1 && month <= 12)) return null;
  return { year, month, ...bsMonthRange(year, month) };
}
async function load(fromDay: string, toDay: string, costLimit: number) {
  const bills = await db.select().from(purchaseBillsTable).where(and(eq(purchaseBillsTable.kind, "cash_voucher"), gte(purchaseBillsTable.billDate, fromDay), lte(purchaseBillsTable.billDate, toDay)))
    .orderBy(purchaseBillsTable.billDate, purchaseBillsTable.id);
  const items = bills.length ? await db.select().from(purchaseBillItemsTable).where(and(inArray(purchaseBillItemsTable.billId, bills.map(b => b.id)), isNull(purchaseBillItemsTable.replacedBy))).orderBy(purchaseBillItemsTable.id) : [];
  const vouchers = bills.map(b => ({
    id: b.id, voucherNo: b.pjNumber, day: b.billDate, bsDay: bsDay(b.billDate), boughtBy: b.cvBoughtBy ?? b.createdBy, enteredBy: b.createdBy, from: b.cvFrom ?? b.supplierName,
    supplierId: b.supplierId, reason: b.cvReason, reasonLabel: CV_REASONS[b.cvReason ?? ""] ?? "", reasonNote: b.cvReasonNote, bigReason: b.cvBigReason, amount: round2(num(b.total)),
    status: b.status, voidReason: b.voidReason, reviewedBy: b.cvReviewedBy, reviewedAt: b.cvReviewedAt, addsToStock: b.addsToStock,
    paidFrom: cvPaidFromOf(b.paidVia), paidFromLabel: CV_PAID_FROM[cvPaidFromOf(b.paidVia)], paidWords: cvPaidWords(cvPaidFromOf(b.paidVia), b.paidFromAccount), bankAccount: b.paidFromAccount,
    items: items.filter(i => i.billId === b.id).map(i => ({ name: i.itemName, department: deptOf(i.department), quantity: num(i.quantity), unit: i.unit, amount: num(i.amount),
      pack: i.packQty != null && i.packName ? packWords(num(i.packQty), num(i.packSize), i.packName, i.unit) : null })),
  }));
  const active = vouchers.filter(v => v.status === "active");
  // Build 13b H2: a day on which one seller's vouchers add up above the cash payment limit ("Same seller, same day: Rs X")
  const keyOf = (v: { day: string; supplierId: number | null; from: string }) => `${v.day}|${sellerKey({ supplierId: v.supplierId, from: v.from })}`;
  const days = new Map<string, { count: number; total: number }>();
  for (const v of active) { const d = days.get(keyOf(v)) ?? { count: 0, total: 0 }; d.count++; d.total = round2(d.total + v.amount); days.set(keyOf(v), d); }
  for (const v of vouchers as any[]) { const d = v.status === "active" ? days.get(keyOf(v)) : undefined; v.sameSellerDay = d && d.count > 1 && d.total > costLimit + 0.004 ? d.total : null; }
  const people = new Map<string, { person: string; count: number; total: number }>();
  for (const v of active) { const p = people.get(v.boughtBy) ?? { person: v.boughtBy, count: 0, total: 0 }; p.count++; p.total = round2(p.total + v.amount); people.set(v.boughtBy, p); }
  const owed = (who: string) => round2(active.filter(v => v.paidFrom === who).reduce((s, v) => s + v.amount, 0));
  return { vouchers, totals: { count: active.length, total: round2(active.reduce((s, v) => s + v.amount, 0)), reviewed: active.filter(v => v.reviewedAt).length,
    owedSulimha: owed("sulimha"), owedOwner: owed("owner"), // Build 17: this month's vouchers they paid (repaying them is a later build)
    byPerson: [...people.values()].sort((a, b) => b.total - a.total || a.person.localeCompare(b.person)) } };
}

router.get("/cash-vouchers", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const m = await monthOf(req.query);
  if (!m) { res.status(400).json({ error: "Choose the month." }); return; }
  const settings = await cvSettings(db);
  res.json({ month: m, ...(await load(m.fromDay, m.toDay, settings.costLimit)), settings, reasons: CV_REASONS, canReview: mayReq(req, "purchases", "cash_voucher_review") });
});

router.get("/cash-vouchers/export", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const m = await monthOf(req.query);
  if (!m) { res.status(400).json({ error: "Choose the month." }); return; }
  const d = await load(m.fromDay, m.toDay, (await cvSettings(db)).costLimit);
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet("Purchases without a bill");
  ws.addRow([`Purchases without a bill (cash vouchers), ${m.label}`]).font = { bold: true };
  ws.addRow(["A cash voucher is the café's own record of money paid for a purchase without a bill (from petty cash, an LHC bank account, or by Sulimha or the owner); it is not a tax invoice. No VAT is claimed on it; the accountant decides the tax treatment."]);
  ws.addRow([]);
  ws.addRow(["Voucher", "Date", "Bought by", "From", "Why no bill", "Items", "Amount", "Status", "Reviewed by", "Reviewed on", "Same seller, same day", "Paid from"]).font = { bold: true };
  for (const v of d.vouchers) ws.addRow([v.voucherNo, v.bsDay, v.boughtBy, v.from, [v.reasonLabel, v.reasonNote].filter(Boolean).join(": "), v.items.map(i => `${i.name} ${i.quantity} ${i.unit}`).join(", "),
    v.amount, v.status === "void" ? `void: ${v.voidReason ?? ""}` : "", v.reviewedBy ?? "", v.reviewedAt ? bsDay(nepalDay(new Date(v.reviewedAt))) : "",
    (v as any).sameSellerDay ? `Same seller, same day: ${rs((v as any).sameSellerDay)}` : "", v.paidWords]);
  ws.addRow([]);
  ws.addRow(["Total", "", "", "", "", `${d.totals.count} vouchers`, d.totals.total]).font = { bold: true };
  for (const p of d.totals.byPerson) ws.addRow([`  ${p.person}`, "", "", "", "", `${p.count} vouchers`, p.total]);
  ws.addRow(["Owed to Sulimha", "", "", "", "", "paid by Sulimha this month", d.totals.owedSulimha]);
  ws.addRow(["Owed to the owner", "", "", "", "", "paid by the owner this month", d.totals.owedOwner]);
  ws.addRow(["Repaying Sulimha or the owner is not in the app yet."]);
  ws.getColumn(7).numFmt = "#,##0.00";
  ws.columns.forEach((c, i) => { c.width = [20, 14, 14, 22, 30, 40, 12, 14, 14, 14, 30, 30][i] ?? 12; });
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  logActivity(req, { action: "export", what: `Downloaded the purchases without a bill of ${m.label} (${d.totals.count} vouchers, ${rs(d.totals.total)})` });
  res.setHeader("Content-Disposition", `attachment; filename="PurchasesWithoutBill_${m.year}-${String(m.month).padStart(2, "0")}.xlsx"`);
  res.setHeader("Access-Control-Expose-Headers", "Content-Disposition");
  res.type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").send(buf);
});

// The accountant's monthly sign-off: reviewed (tick and date), or the tick taken off again with a reason
router.post("/cash-vouchers/:id/review", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = idOf(req.params.id), reviewed = req.body?.reviewed !== false;
  const reason = String(req.body?.reason ?? "").trim().slice(0, 300);
  if (!reviewed && !reason) { res.status(400).json({ error: "Give the reason for taking the review off." }); return; }
  const [b] = await db.select().from(purchaseBillsTable).where(and(eq(purchaseBillsTable.id, id), eq(purchaseBillsTable.kind, "cash_voucher")));
  if (!b) { res.status(404).json({ error: "Cash voucher not found." }); return; }
  if (b.status === "void") { res.status(409).json({ error: "This voucher was voided." }); return; } // Build 13b H5
  if (reviewed && b.cvReviewedAt) { res.status(409).json({ error: `Already reviewed by ${b.cvReviewedBy}.` }); return; }
  if (!reviewed && !b.cvReviewedAt) { res.status(409).json({ error: "This voucher is not reviewed." }); return; }
  const [u] = await db.update(purchaseBillsTable).set(reviewed ? { cvReviewedBy: userOf(req), cvReviewedAt: new Date() } : { cvReviewedBy: null, cvReviewedAt: null })
    .where(eq(purchaseBillsTable.id, id)).returning();
  await audit({ username: userOf(req), action: reviewed ? "cash voucher reviewed" : "cash voucher review taken off", ref: `purchase_bills#${id}`, ip: req.ip ?? null,
    detail: JSON.stringify({ voucherNo: b.pjNumber, total: num(b.total), ...(reviewed ? {} : { reason, wasReviewedBy: b.cvReviewedBy }) }) });
  logActivity(req, { refType: "purchase_bill", refId: id, what: reviewed ? `Reviewed cash voucher ${b.pjNumber} (${bsDay(b.billDate)}, ${rs(b.total)}, bought from ${plain(b.cvFrom ?? b.supplierName)})`
    : `Took the review off cash voucher ${b.pjNumber} (${rs(b.total)}): ${reason}` });
  res.json({ id, reviewedBy: u.cvReviewedBy, reviewedAt: u.cvReviewedAt });
});

// The admin: the two warning amounts (a warning, never a block)
router.patch("/cash-vouchers/settings", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (req.user?.role !== "admin") { res.status(403).json({ error: "Only the admin sets the cash voucher limits." }); return; }
  const warnAmount = round2(Number(req.body?.warnAmount)), costLimit = round2(Number(req.body?.costLimit));
  if (!(warnAmount > 0 && warnAmount <= 10000000) || !(costLimit > 0 && costLimit <= 10000000)) { res.status(400).json({ error: "Enter both amounts in rupees, above 0." }); return; }
  if (warnAmount > costLimit) { res.status(400).json({ error: "The warning amount cannot be above the cash payment limit." }); return; }
  const was = await cvSettings(db);
  // the limit is the accountant's choice (migration 074): a new row from today, so a locked day keeps the limit it had
  await db.transaction(async (tx: any) => {
    const values = { cvWarnAmount: String(warnAmount), updatedBy: userOf(req), updatedAt: new Date() };
    await tx.insert(payablesSettingsTable).values({ id: 1, ...values }).onConflictDoUpdate({ target: payablesSettingsTable.id, set: values });
    await setChoices(tx, [{ key: "cv_cost_limit", value: costLimit.toFixed(2) }], userOf(req), nepalDay(new Date()), "Cash vouchers > limits");
  });
  await audit({ username: userOf(req), action: "cash voucher limits", ref: "payables_settings#1", ip: req.ip ?? null, detail: JSON.stringify({ was, now: { warnAmount, costLimit } }) });
  const what = changes([["warning above", was.warnAmount, warnAmount, rs], ["cash payment limit", was.costLimit, costLimit, rs]]);
  logActivity(req, { page: "purchases", action: "change", what: what ? `Changed the cash voucher limits: ${what}` : "Saved the cash voucher limits with no changes" });
  res.json({ warnAmount, costLimit });
});

export default router;

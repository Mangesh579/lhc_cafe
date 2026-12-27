// Purchase bills entered by the head chef or the head barista (migration 043; owner, 2026-12-06). They fill in the same form,
// for their own department's ingredients only; the bill waits. Nothing changes (stock, supplier balance, expenses, drawer, ledger)
// until the admin, the accountant or a supervisor approves it; then it is posted exactly as an ordinary purchase bill, the same
// day-lock, duplicate and drawer checks applying at that moment. A rejection or a cancel needs a reason. Everything is audited.
import { Router } from "express";
import type { Response } from "express";
import { logActivity, rs } from "../lib/activity";
import { db, purchaseBillRequestsTable, purchaseBillsTable, suppliersTable, inventoryItemsTable } from "@workspace/db";
import { and, desc, eq, inArray, ne, or } from "drizzle-orm";
import { authenticate, type AuthRequest } from "../middlewares/auth";
import { lockGuard } from "../lib/periodLock";
import { validateBill } from "../lib/purchaseRules";
import { createPurchaseBill, findDuplicate, PurchaseError, checkBillLines } from "../lib/purchasePosting";
import { purchaseErrorJson, confirmedWords, packWords } from "../lib/purchasePacks";
import { claimsInputVat } from "../lib/taxes";
import { nepalDay } from "../lib/ledgerData";
import { safeFiscalLabel } from "../lib/accountConversionRun";
import { audit } from "../lib/audit";
import { can, deptOf, DEPTS, type Dept } from "../lib/access";
import { validateCashVoucher, createCashVoucher, cvSettings, cvReasonText, cvPaidWords, sameSellerDay, sellerKey } from "../lib/cashVoucher";
import { cvSentence } from "./cashVouchers";
import { drawerCashError } from "./cash";
import { randomUUID } from "node:crypto";
import { addMissingItems, enteredTotal } from "../lib/billCorrections";

const router = Router();
// Build 11: approving is the stock page's "Approve purchase-bill requests" for the bill's department (by default the admin,
// the accountant and a supervisor: the old APPROVERS list)
const approves = (role: string, d: Dept) => can(role, `stock_${d}`, "purchase_approve");
async function approvedDepts(role: string): Promise<Dept[]> {
  const out: Dept[] = [];
  for (const d of DEPTS) if (await approves(role, d)) out.push(d);
  return out;
}
// Build 10 (replaces the fixed list head chef = kitchen, head barista = drinks): a role that does not approve a department's
// bills sends one for it when it has that department's stock and ingredients (edit) in the grid. The defaults give exactly the
// head chef (kitchen) and the head barista (drinks), as before; the approvers enter bills directly.
export async function requestDepts(role: string): Promise<Dept[]> {
  const out: Dept[] = [];
  for (const d of DEPTS) if (!(await approves(role, d)) && await can(role, `stock_${d}`, "edit") && await can(role, `ingredients_${d}`, "edit")) out.push(d);
  return out;
}
// Build 19 (owner, 2026-12-22): a purchase that adds to stock needs approval unless the person approves that department's
// bills. Anyone else's bill or cash voucher, entered on any route, is sent for approval instead (sendForApproval); an old
// bill only recorded (adds_to_stock false) needs none. True when every department on the lines is one this role approves.
export async function approvesLines(role: string, itemIds: number[]): Promise<boolean> {
  const rows = itemIds.length ? await db.select({ department: inventoryItemsTable.department }).from(inventoryItemsTable).where(inArray(inventoryItemsTable.id, itemIds)) : [];
  for (const d of new Set(rows.map(r => deptOf(r.department)))) if (!(await approves(role, d))) return false;
  return true;
}
// a role that may enter bills or cash vouchers (Purchases Add, Add a purchase without a bill) sees and cancels its own requests
const entersPurchases = async (role: string) => (await can(role, "purchases", "add")) || (await can(role, "purchases", "cash_voucher_add"));
const stockWords = (body: any) => body?.addsToStock === false ? "; old bill recorded only, stock not changed" : "";
const APPROVE_WORDS = "Your role cannot approve purchase-bill requests. Ask the admin.";
const deptRefused = (d: Dept) => `Your role cannot approve ${d} purchase-bill requests. Ask the admin.`;
// mixed-dept-bills (owner, 2026-12-27): one supplier bill may hold kitchen and drinks ingredients; its request is stored with
// department "both" (the column is free text, no migration) and needs an approver of both departments (or the admin)
const BOTH = "both";
const MIXED_REFUSED = "This bill has kitchen and drinks ingredients, so only a login that approves both kitchen and drinks purchase-bill requests (or the admin) can approve or reject it. Ask the admin.";
const deptsOf = (department: string): Dept[] => department === BOTH ? [...DEPTS] : [deptOf(department)];
const pageOf = (department: string) => `stock_${deptsOf(department)[0]}`;
async function approvesRequest(role: string, department: string) {
  for (const d of deptsOf(department)) if (!(await approves(role, d))) return false;
  return true;
}
const requestRefused = (department: string) => department === BOTH ? MIXED_REFUSED : deptRefused(deptOf(department));
const roleOf = (req: AuthRequest) => (req.user?.role as string | undefined) ?? "";
const userOf = (req: AuthRequest) => req.user?.username ?? "user";
const idOf = (raw: string | string[]) => parseInt(Array.isArray(raw) ? raw[0] : raw, 10);
class ReqError extends Error { constructor(message: string, public status = 400) { super(message); } }
const validate = (body: any) => {
  const now = new Date();
  return validateBill(body, { today: nepalDay(now), currentFiscalYear: safeFiscalLabel(now), fiscalYearOf: (d) => safeFiscalLabel(new Date(`${d}T06:00:00Z`)) });
};
// Build 13 A2: a purchase without a bill (cash voucher) is sent and approved the same way; its CV number is taken at approval
const isCv = (body: any) => body?.kind === "cash_voucher";
const validateCv = async (body: any) => {
  const now = new Date();
  return validateCashVoucher(body, { today: nepalDay(now), currentFiscalYear: safeFiscalLabel(now), fiscalYearOf: (d) => safeFiscalLabel(new Date(`${d}T06:00:00Z`)), warnAmount: (await cvSettings(db)).warnAmount });
};
const what = (r: { body: any; billNumber: string }) => isCv(r.body) ? "purchase without a bill" : `purchase bill no. ${r.billNumber}`;
async function run(res: Response, fn: () => Promise<unknown>, status = 200, req?: AuthRequest) {
  try { const out = await fn(); if (!res.headersSent) res.status(status).json(out); }
  catch (e: any) {
    if (e instanceof PurchaseError) { res.status(e.status).json(purchaseErrorJson(e, req ?? {})); return; }
    if (e instanceof ReqError) { res.status(e.status).json({ error: e.message }); return; }
    if (String(e?.cause?.code ?? e?.code) === "23505") { res.status(409).json({ error: "This bill (same PAN and bill number) is already waiting for approval." }); return; }
    throw e;
  }
}
const log = (req: AuthRequest, action: string, id: number, detail: Record<string, unknown>) =>
  audit({ username: userOf(req), action, ref: `purchase_bill_requests#${id}`, detail: JSON.stringify(detail), ip: req.ip ?? null });

// The list with what the approver needs to judge it: supplier, lines with ingredient names, totals, payment
// fix-small-items (owner, 2026-12-24): a pending cash voucher shows its approver the same seller's vouchers already saved
// that day and the total with this one (Build 13b H2's sum, which until now only its sender saw), flagged above the limit
async function sameDayOf(r: any) {
  if (r.status !== "pending" || !isCv(r.body) || !r.billDate) return null;
  const day = String(r.billDate), key = sellerKey({ supplierId: r.supplierId ?? (r.body?.supplierId != null ? Number(r.body.supplierId) : null), from: r.body?.from ?? null });
  const saved = await sameSellerDay(db, day, key);
  const withThis = Math.round((saved.total + Number(r.total)) * 100) / 100, limit = (await cvSettings(db, day)).costLimit;
  return { count: saved.count, savedTotal: saved.total, withThis, limit, over: saved.count > 0 && withThis > limit + 0.004 };
}

async function view(rows: any[]) {
  const sameDay = await Promise.all(rows.map(sameDayOf));
  const sup = new Map((await db.select({ id: suppliersTable.id, name: suppliersTable.name }).from(suppliersTable)).map(s => [s.id, s.name]));
  const itemIds = [...new Set(rows.flatMap(r => (r.body?.lines ?? []).map((l: any) => Number(l.inventoryItemId))))] as number[];
  const items = new Map(itemIds.length ? (await db.select({ id: inventoryItemsTable.id, name: inventoryItemsTable.name, unit: inventoryItemsTable.unit, department: inventoryItemsTable.department, packName: inventoryItemsTable.packName, packSize: inventoryItemsTable.packSize }).from(inventoryItemsTable).where(inArray(inventoryItemsTable.id, itemIds))).map(i => [i.id, i]) : []);
  return rows.map((r, i) => ({ ...r, sameDay: sameDay[i], total: Number(r.total), kind: isCv(r.body) ? "cash_voucher" : "bill", addsToStock: r.body?.addsToStock !== false, supplierName: isCv(r.body) ? (r.body?.from || sup.get(r.supplierId) || "") : sup.get(r.supplierId) ?? `#${r.supplierId}`,
    lines: (r.body?.lines ?? []).map((l: any) => ({ ...l, name: items.get(Number(l.inventoryItemId))?.name ?? `#${l.inventoryItemId}`, unit: items.get(Number(l.inventoryItemId))?.unit ?? "",
      department: deptOf(items.get(Number(l.inventoryItemId))?.department), // mixed-dept-bills: shown per line
      // Build 18: a line typed in packs shows "3 packets x 4 pcs"
      packWords: l.packQty != null && items.get(Number(l.inventoryItemId))?.packName ? packWords(Number(l.packQty), Number(items.get(Number(l.inventoryItemId))!.packSize), items.get(Number(l.inventoryItemId))!.packName!, items.get(Number(l.inventoryItemId))!.unit) : null })) }));
}

// Build 19: the request, from the requests form (depts = the requester's departments) or from the bill and cash voucher
// routes (every department: the role may enter any bill, it only may not add stock without approval). Throws ReqError.
// bill-corrections: body.parentBillId makes it items missing from that saved bill ("Add missing items"), with the supplier's
// paper total (paperTotal) and why they were missing (additionReason); no duplicate check (it is the same bill)
async function checkRequest(req: AuthRequest, body: any, depts: Dept[]) {
    const cv = isCv(body);
    const v: any = cv ? await validateCv(body) : validate(body);
    if ("error" in v) throw new ReqError(v.error);
    const parentId = body?.parentBillId != null ? Number(body.parentBillId) : null;
    if (parentId != null) {
      const [parent] = await db.select().from(purchaseBillsTable).where(eq(purchaseBillsTable.id, parentId));
      if (!parent || parent.status !== "active") throw new ReqError("The bill these items are added to is not found or is void.");
      if (!String(body?.additionReason ?? "").trim()) throw new ReqError("Say why these items were missing (for example \"second page of the bill\").");
      const paper = Math.round(Number(body?.paperTotal) * 100) / 100, withThese = Math.round(((await enteredTotal(db, parent)) + v.total) * 100) / 100;
      if (!(paper > 0)) throw new ReqError("Type the total printed on the supplier's paper bill.");
      if (Math.abs(withThese - paper) > 0.004) throw new ReqError(`With these items the bill comes to Rs ${withThese.toFixed(2)}, but the paper total typed is Rs ${paper.toFixed(2)}. Check the items and amounts, or the paper total.`);
    }
    const lineItems = await db.select({ id: inventoryItemsTable.id, name: inventoryItemsTable.name, department: inventoryItemsTable.department }).from(inventoryItemsTable).where(inArray(inventoryItemsTable.id, v.lines.map((l: any) => l.inventoryItemId)));
    const other = lineItems.filter(i => !depts.includes(deptOf(i.department)));
    if (other.length) throw new ReqError(`${other.map(i => i.name).join(", ")} ${other.length === 1 ? "is" : "are"} not ${depts.join(" or ")} stock. Each department enters its own bills.`, 403);
    const billDepts = [...new Set(lineItems.map(i => deptOf(i.department)))];
    // mixed-dept-bills: every line is in a department the person may enter, so one bill holds both (posted per line)
    const dept = billDepts.length > 1 ? BOTH : (billDepts[0] ?? depts[0]) === "kitchen" ? "kitchen" : "bar";
    // Build 18: the pack and unit-mismatch checks as the bill would get them (checked again at approval)
    const claimed = cv ? false : await claimsInputVat({ billType: v.billType, vatAmount: v.vatAmount, day: v.billDate }, db);
    const priceConfirmed = await checkBillLines(db, v.lines, claimed, false, v.addsToStock !== false);
    if (!cv && parentId == null) {
      const dup = await findDuplicate(db, v.pan, v.billNumberKey);
      if (dup) throw new ReqError(`Bill "${v.billNumber}" from PAN ${v.pan} is already entered (${dup.pjNumber}, ${dup.billDate}).`, 409);
    }
    // a cash voucher has no bill number until it is approved, and an addition shares its bill's: their own key keeps the
    // one-pending-bill index out of the way
    const key = parentId != null ? `addition:${randomUUID()}` : cv ? `cash-voucher:${randomUUID()}` : v.billNumberKey;
    return { cv, v, dept, priceConfirmed, key };
}

export async function sendForApproval(req: AuthRequest, body: any, depts: Dept[], boughtBy?: string) {
    const { cv, v, dept, priceConfirmed, key } = await checkRequest(req, body, depts);
    const [r] = await db.insert(purchaseBillRequestsTable).values({ body: { ...body, ...(cv ? { boughtBy: boughtBy ?? userOf(req) } : {}), addsToStock: v.addsToStock }, supplierId: v.supplierId, pan: cv ? "" : v.pan,
      billNumber: cv ? "" : v.billNumber, billNumberKey: key, billDate: v.billDate,
      total: String(v.total), department: dept, submittedBy: userOf(req) }).returning();
    await log(req, cv ? "purchase without a bill sent for approval" : "purchase bill sent for approval", r.id, { supplierId: v.supplierId, billNumber: cv ? null : v.billNumber, billDate: v.billDate, total: v.total, lines: v.lines.length });
    logActivity(req, { page: pageOf(dept), action: "add", refType: "purchase_request", refId: r.id,
      what: (cv ? `Sent a purchase without a bill (${rs(v.total)} from petty cash, bought from ${v.from ?? "a supplier"}) for approval` : `Sent purchase bill no. ${v.billNumber} (PAN ${v.pan}, ${rs(v.total)}) for approval`) + stockWords(v) + confirmedWords(priceConfirmed) });
    return (await view([r]))[0];
}
export { ReqError, run as runRequest };

// The head chef or head barista: send a bill for approval
router.post("/purchase-bills/requests", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const depts = await requestDepts(roleOf(req));
    if (!depts.length) throw new ReqError("Your role does not send purchase bills for approval (it needs a department's stock and ingredients, edit, in Users > Page access). The accountant, a supervisor or the admin enters a bill directly.", 403);
    return sendForApproval(req, req.body, depts);
  }, 201, req);
});

// Approvers see every request (?status=pending|all); a head chef or head barista sees their own
router.get("/purchase-bills/requests", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const role = roleOf(req), conds: any[] = [], mine = await approvedDepts(role);
  if (!mine.length) {
    if (!(await requestDepts(role)).length && !(await entersPurchases(role))) { res.status(403).json({ error: "Not allowed." }); return; }
    conds.push(eq(purchaseBillRequestsTable.submittedBy, userOf(req)));
  } else if (mine.length === 1) {
    // an approver of one department sees that department's bills (and its own, if it sends the other's)
    // (a bill of both departments is listed to either, so it is seen; approving it needs both)
    conds.push(or(mine[0] === "kitchen" ? inArray(purchaseBillRequestsTable.department, ["kitchen", BOTH]) : ne(purchaseBillRequestsTable.department, "kitchen"), eq(purchaseBillRequestsTable.submittedBy, userOf(req))));
  }
  if (req.query.status !== "all") conds.push(eq(purchaseBillRequestsTable.status, String(req.query.status ?? "pending")));
  const rows = await db.select().from(purchaseBillRequestsTable).where(conds.length ? and(...conds) : undefined).orderBy(desc(purchaseBillRequestsTable.id)).limit(200);
  res.json(await view(rows));
});

// Approve: the bill is posted as it was typed (all of today's checks apply); the bill's creator is the approver, the request keeps
// who entered it
router.post("/purchase-bills/requests/:id/approve", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = idOf(req.params.id), user = userOf(req);
  await run(res, async () => {
    if (!(await approvedDepts(roleOf(req))).length) throw new ReqError(APPROVE_WORDS, 403);
    const [cur] = await db.select().from(purchaseBillRequestsTable).where(eq(purchaseBillRequestsTable.id, id));
    if (!cur) throw new ReqError("Request not found.", 404);
    if (!(await approvesRequest(roleOf(req), cur.department))) throw new ReqError(requestRefused(cur.department), 403);
    if (cur.status !== "pending") throw new ReqError(`This bill is already ${cur.status}.`, 409);
    // bill-corrections: items added to a saved bill are dated at approval (the bill's day, or today once that is locked)
    if ((cur.body as any)?.parentBillId == null && !(await lockGuard(res, cur.billDate, "This purchase bill"))) return;
    const cv = isCv(cur.body);
    // Build 19: the request keeps its stock choice; one sent before Build 19, or dated the day it was sent, adds to stock
    const body = { ...(cur.body as any), addsToStock: (cur.body as any)?.addsToStock !== false };
    const v: any = cv ? await validateCv(body) : validate(body);
    if ("error" in v) throw new ReqError(`${v.error} Reject it and ask for it to be entered again.`);
    // Build 18: "Yes, this price is correct" ticked by the approver confirms every line the check stops now
    if (req.body?.confirmPrices === true) v.lines = v.lines.map((l: any) => ({ ...l, priceConfirmed: true }));
    if (cv && (v as any).paidFrom === "petty_cash") { const short = await drawerCashError(v.billDate, v.total); if (short) throw new ReqError(short); } // Build 17: only petty cash
    const out = await db.transaction(async (tx) => {
      const [r] = await tx.select().from(purchaseBillRequestsTable).where(eq(purchaseBillRequestsTable.id, id)).for("update");
      if (r.status !== "pending") throw new ReqError(`This bill is already ${r.status}.`, 409);
      const notes = [v.notes, `Entered by ${r.submittedBy}, approved by ${user}`].filter(Boolean).join(" · ").slice(0, 300);
      const parentId = (r.body as any)?.parentBillId != null ? Number((r.body as any).parentBillId) : null;
      if (parentId != null) { // bill-corrections: items missing from a saved bill, added to it now (dated as addMissingItems decides)
        const a = await addMissingItems(tx, parentId, { ...(r.body as any), lines: v.lines, reason: (r.body as any).additionReason, notes: `Entered by ${r.submittedBy}, approved by ${user}` },
          { user, boughtBy: String((r.body as any)?.boughtBy ?? r.submittedBy) });
        await tx.update(purchaseBillRequestsTable).set({ status: "approved", decidedBy: user, decidedAt: new Date(), billId: a.billId }).where(eq(purchaseBillRequestsTable.id, id));
        return { billId: a.billId, pjNumber: a.pjNumber, priceConfirmed: a.priceConfirmed };
      }
      const b = cv ? await createCashVoucher(tx, { ...v, notes }, { user, boughtBy: String((r.body as any)?.boughtBy ?? r.submittedBy) }).then(x => ({ billId: x.billId, pjNumber: x.voucherNo, priceConfirmed: x.priceConfirmed }))
        : await createPurchaseBill(tx, { ...v, notes: [v.notes, `Entered by ${r.submittedBy}, approved by ${user}`].filter(Boolean).join(" · ").slice(0, 500) }, { user });
      await tx.update(purchaseBillRequestsTable).set({ status: "approved", decidedBy: user, decidedAt: new Date(), billId: b.billId }).where(eq(purchaseBillRequestsTable.id, id));
      return b;
    });
    await log(req, cv ? "purchase without a bill approved" : "purchase bill approved", id, { billId: out.billId, pjNumber: out.pjNumber, enteredBy: cur.submittedBy });
    const itemName = new Map((await db.select({ id: inventoryItemsTable.id, name: inventoryItemsTable.name }).from(inventoryItemsTable).where(inArray(inventoryItemsTable.id, v.lines.map((l: any) => l.inventoryItemId)))).map(i => [i.id, i.name]));
    logActivity(req, { page: pageOf(cur.department), action: "purchase_approve", refType: "purchase_bill", refId: out.billId,
      what: (cv ? `Approved a purchase without a bill sent by ${cur.submittedBy}. ${cvSentence(out.pjNumber, v.lines.map((l: any) => itemName.get(l.inventoryItemId) ?? "an ingredient"), v.total, v.from ?? "a supplier", cvReasonText({ cvReason: v.reason, cvReasonNote: v.reasonNote }), cvPaidWords((v as any).paidFrom ?? "petty_cash", (v as any).bankAccount))}`
        : `Approved purchase bill no. ${cur.billNumber} (${rs(cur.total)}) sent by ${cur.submittedBy}; entered as ${out.pjNumber}`) + stockWords(v) + confirmedWords(out.priceConfirmed) });
    const [bill] = await db.select({ id: purchaseBillsTable.id, pjNumber: purchaseBillsTable.pjNumber, total: purchaseBillsTable.total }).from(purchaseBillsTable).where(eq(purchaseBillsTable.id, out.billId));
    return { status: "approved", bill: { ...bill, total: Number(bill.total) } };
  }, 200, req);
});

// bill-corrections (owner, 2026-12-25): a bill still waiting for approval is fixed by the person who sent it or by an approver of
// its department, with the same checks as sending it; nothing was posted, so nothing else changes. Logged (old and new).
router.patch("/purchase-bills/requests/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = idOf(req.params.id), user = userOf(req), role = roleOf(req);
  await run(res, async () => {
    const [cur] = await db.select().from(purchaseBillRequestsTable).where(eq(purchaseBillRequestsTable.id, id));
    if (!cur) throw new ReqError("Request not found.", 404);
    const mine = cur.submittedBy === user, approver = await approvesRequest(role, cur.department);
    if (!mine && !approver) throw new ReqError("Only the person who sent this bill, or an approver of its department, can fix it.", 403);
    if (cur.status !== "pending") throw new ReqError(`This bill is already ${cur.status}; only a bill waiting for approval is fixed here.`, 409);
    // the kind and, for items missing from a saved bill, the bill they go to stay as sent
    const old = cur.body as any;
    const body = { ...req.body, kind: old?.kind, ...(old?.parentBillId != null ? { parentBillId: old.parentBillId } : {}), ...(isCv(old) ? { boughtBy: old.boughtBy } : {}) };
    // the sender keeps the departments it may send for; an approver may move it only to a department it approves
    const depts: Dept[] = mine && !approver ? ((await requestDepts(role)).length ? await requestDepts(role) : [...DEPTS]) : await approvedDepts(role);
    const { v, dept, priceConfirmed, key } = await checkRequest(req, body, depts);
    const keepKey = old?.parentBillId != null || isCv(old) ? cur.billNumberKey : key;
    const [u] = await db.update(purchaseBillRequestsTable).set({ body: { ...body, addsToStock: v.addsToStock }, supplierId: v.supplierId, pan: isCv(body) ? "" : v.pan,
      billNumber: isCv(body) ? "" : v.billNumber, billNumberKey: keepKey, billDate: v.billDate, total: String(v.total), department: dept })
      .where(and(eq(purchaseBillRequestsTable.id, id), eq(purchaseBillRequestsTable.status, "pending"))).returning();
    if (!u) throw new ReqError("This bill was decided a moment ago.", 409);
    await log(req, "purchase bill request fixed", id, { before: { billNumber: cur.billNumber, billDate: cur.billDate, total: Number(cur.total), lines: (old?.lines ?? []).length },
      after: { billNumber: u.billNumber, billDate: u.billDate, total: Number(u.total), lines: v.lines.length } });
    logActivity(req, { page: pageOf(dept), action: "change", refType: "purchase_request", refId: id,
      what: `Fixed the ${what(cur)} waiting for approval (sent by ${cur.submittedBy}): total ${rs(cur.total)} to ${rs(v.total)}, ${(old?.lines ?? []).length} to ${v.lines.length} lines${confirmedWords(priceConfirmed)}` });
    return (await view([u]))[0];
  });
});

// Reject (an approver) or cancel (the person who entered it), with a reason; nothing was posted, so nothing is undone
async function close(req: AuthRequest, res: Response, action: "reject" | "cancel") {
  const id = idOf(req.params.id), user = userOf(req), reason = String(req.body?.reason ?? "").trim().slice(0, 300);
  await run(res, async () => {
    if (!reason) throw new ReqError("Give the reason.");
    if (action === "reject" && !(await approvedDepts(roleOf(req))).length) throw new ReqError(APPROVE_WORDS, 403);
    const [r] = await db.select().from(purchaseBillRequestsTable).where(eq(purchaseBillRequestsTable.id, id));
    if (!r) throw new ReqError("Request not found.", 404);
    if (action === "reject" && !(await approvesRequest(roleOf(req), r.department))) throw new ReqError(requestRefused(r.department), 403);
    if (action === "cancel" && r.submittedBy !== user) throw new ReqError("Only the person who entered the bill cancels it.", 403);
    const [u] = await db.update(purchaseBillRequestsTable).set({ status: action === "reject" ? "rejected" : "cancelled", decidedBy: user, decidedAt: new Date(), decisionReason: reason })
      .where(and(eq(purchaseBillRequestsTable.id, id), eq(purchaseBillRequestsTable.status, "pending"))).returning();
    if (!u) throw new ReqError(`This bill is already ${r.status}.`, 409);
    await log(req, action === "reject" ? "purchase bill rejected" : "purchase bill cancelled", id, { reason, billNumber: r.billNumber });
    logActivity(req, { page: pageOf(r.department), action: action === "reject" ? "purchase_approve" : "change", refType: "purchase_request", refId: id,
      what: action === "reject" ? `Rejected ${what(r)} sent by ${r.submittedBy}: ${reason}` : `Took back their ${what(r)}: ${reason}` });
    return (await view([u]))[0];
  });
}
router.post("/purchase-bills/requests/:id/reject", authenticate, (req: AuthRequest, res: Response) => close(req, res, "reject"));
router.post("/purchase-bills/requests/:id/cancel", authenticate, (req: AuthRequest, res: Response) => close(req, res, "cancel"));

export default router;

// bill-corrections (owner's brief 2026-12-25; the accountant's answers of 2026-12-24, docs/ird/accountant-answers.md, "The answers of 2026-12-24"):
// a saved purchase bill or cash voucher may be corrected (its items, quantities, prices, supplier and date) with a reason, by
// the page action "Correct purchase bills" (the admin by default), while its day is not locked and its VAT month is not filed
// (owner, 2026-12-25: a posted day is fine; the next posting reverses the old entry and posts the corrected one on that
// day, as for any document changed after posting). Items missing from a saved bill are added later to the same bill number
// ("Add missing items"): their own row (purchase_bills.parent_bill_id), dated the bill's day while that is allowed, else the
// day they are added, so their VAT goes to that month's return (answer (b)). A filed return's VAT never changes.
// Everything of one correction or addition (stock, cost, price history, expense rows, the bill, its history row) is one
// transaction; the ledger follows from the bill when the day is posted.
import { purchaseBillsTable, purchaseBillItemsTable, purchaseBillCorrectionsTable, suppliersTable, supplierPaymentAllocationsTable, supplierPaymentsTable, cashDaysTable } from "@workspace/db";
import { and, eq, isNull, sql, desc, ne } from "drizzle-orm";
import { PurchaseError, addBillLines, reverseBillLines, findDuplicate, createPurchaseBill, type VoidResult } from "./purchasePosting";
import { createCashVoucher, validateCashVoucher, cvSettings, cvPaidFromOf } from "./cashVoucher";
import { validateBill } from "./purchaseRules";
import { claimsInputVat } from "./taxes";
import { lockStatusOf } from "./periodLock";
import { nepalDay } from "./ledgerData";
import { bsLabel, bsYearMonthOf, bsMonthRange } from "./fiscal";
import { safeFiscalLabel } from "./accountConversionRun";
import { round2 } from "./payments";
import type { PriceFlag } from "./purchasePacks";

type Db = any;
type Bill = typeof purchaseBillsTable.$inferSelect;
const num = (v: unknown) => Number(v ?? 0) || 0;
const clean = (v: unknown, max: number) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max);
const rows = (r: any) => (r?.rows ?? r) as any[];

export const REASON_WORDS = "Say why the bill is corrected (for example \"wrong quantity typed\").";
export const ADD_REASON_WORDS = "Say why these items were missing (for example \"second page of the bill\").";
const ctxOf = () => { const now = new Date(); return { today: nepalDay(now), currentFiscalYear: safeFiscalLabel(now), fiscalYearOf: (d: string) => safeFiscalLabel(new Date(`${d}T06:00:00Z`)) }; };

// The BS month's label when LHC's VAT return for the month of this day is filed (an active vat_payment voucher), else null
export async function vatFiledMonth(ex: Db, day: string): Promise<string | null> {
  const { year, month } = bsYearMonthOf(day);
  const [r] = rows(await ex.execute(sql`SELECT voucher_no FROM tax_payments WHERE kind = 'vat_payment' AND status = 'active' AND bs_year = ${year} AND bs_month = ${month} LIMIT 1`));
  return r ? bsMonthRange(year, month).label : null;
}
const drawerClosed = async (ex: Db, day: string) => (await ex.select({ s: cashDaysTable.status }).from(cashDaysTable).where(eq(cashDaysTable.day, day)))[0]?.s === "closed";

// Why a document dated `day` cannot be changed directly (null = it can): a locked day (a closed month included), a filed VAT
// month, or, for one paid from the cash drawer, a closed drawer day
export async function windowProblem(ex: Db, day: string, drawer: boolean): Promise<string | null> {
  const s = await lockStatusOf(day, ex);
  if (s.locked) return `${bsLabel(day)} is locked${s.monthClosed ? " (its month is closed)" : ""}`;
  const filed = await vatFiledMonth(ex, day);
  if (filed) return `the VAT return for ${filed} is filed`;
  if (drawer && await drawerClosed(ex, day)) return `the cash drawer of ${bsLabel(day)} is closed`;
  return null;
}
const paidFromDrawer = (b: Bill) => b.paidVia === "drawer";
const docWord = (b: Bill) => b.kind === "cash_voucher" ? "voucher" : "bill";
// what the screen offers when a direct correction is not possible (owner's brief point 3)
export const blockedWords = (b: Bill, why: string) => `${b.kind === "cash_voucher" ? "Cash voucher" : "Purchase bill"} ${b.pjNumber} cannot be corrected directly: ${why}. ` +
  (b.kind === "cash_voucher"
    ? "For goods that were not received or a wrong amount, make a stock adjustment dated today (Inventory > Adjust) and ask the accountant for a journal voucher; for items missing from it, use Add missing items (dated today)."
    : "For goods returned, not received or overcharged, make a debit note dated today; for items missing from the bill, use Add missing items (dated today).");

// The bill as it is: what the history keeps before and after a change
export async function snapshotOf(ex: Db, billId: number) {
  const [b] = await ex.select().from(purchaseBillsTable).where(eq(purchaseBillsTable.id, billId));
  const ls = await ex.select().from(purchaseBillItemsTable).where(and(eq(purchaseBillItemsTable.billId, billId), isNull(purchaseBillItemsTable.replacedBy))).orderBy(purchaseBillItemsTable.id);
  return {
    supplierId: b.supplierId, supplierName: b.supplierName, supplierPan: b.supplierPan, billNumber: b.billNumber, billDate: b.billDate,
    subtotal: num(b.subtotal), vatAmount: num(b.vatAmount), total: num(b.total), billType: b.billType, notes: b.notes,
    ...(b.kind === "cash_voucher" ? { from: b.cvFrom, reason: b.cvReason, reasonNote: b.cvReasonNote } : {}),
    lines: ls.map((l: any) => ({ inventoryItemId: l.inventoryItemId, itemName: l.itemName, quantity: num(l.quantity), unit: l.unit, rate: num(l.rate), amount: num(l.amount),
      vatAmount: num(l.vatAmount), lineTotal: num(l.lineTotal), packQty: l.packQty == null ? null : num(l.packQty), packName: l.packName ?? null })),
  };
}
type SnapLine = { inventoryItemId: number; itemName: string; quantity: number; unit: string; rate: number; amount: number; vatAmount: number; lineTotal: number; packQty: number | null; packName: string | null };
type Snap = { supplierName: string; billNumber: string; billDate: string; total: number; lines: SnapLine[] };

// "quantity of Milk 10 l to 12 l; date ... to ...": the plain words of a correction, for the activity log and the history
export function changeWords(a: Snap, b: Snap): string {
  const out: string[] = [];
  if (a.supplierName !== b.supplierName) out.push(`supplier ${a.supplierName} to ${b.supplierName}`);
  if (a.billNumber !== b.billNumber) out.push(`bill no. ${a.billNumber} to ${b.billNumber}`);
  if (a.billDate !== b.billDate) out.push(`date ${bsLabel(a.billDate)} to ${bsLabel(b.billDate)}`);
  const key = (l: any) => l.inventoryItemId;
  const before = new Map(a.lines.map(l => [key(l), l])), after = new Map(b.lines.map(l => [key(l), l]));
  for (const [k, l] of before) {
    const n = after.get(k);
    if (!n) { out.push(`${l.itemName} taken off (${l.quantity} ${l.unit}, Rs ${l.lineTotal.toFixed(2)})`); continue; }
    if (n.quantity !== l.quantity) out.push(`${l.itemName} ${l.quantity} ${l.unit} to ${n.quantity} ${n.unit}`);
    if (n.lineTotal !== l.lineTotal) out.push(`${l.itemName} Rs ${l.lineTotal.toFixed(2)} to Rs ${n.lineTotal.toFixed(2)}`);
  }
  for (const [k, n] of after) if (!before.has(k)) out.push(`${n.itemName} added (${n.quantity} ${n.unit}, Rs ${n.lineTotal.toFixed(2)})`);
  if (a.total !== b.total) out.push(`total Rs ${a.total.toFixed(2)} to Rs ${b.total.toFixed(2)}`);
  return out.join("; ") || "no figures changed";
}

// The bill as the correction would make it, validated: body with the bill's own payment and stock choice
async function correctedEntry(ex: Db, bill: Bill, body: any) {
  const c = ctxOf();
  if (bill.kind === "cash_voucher") {
    const merged = { ...body, paidFrom: cvPaidFromOf(bill.paidVia), bankAccount: bill.paidFromAccount, reference: bill.paymentReference, addsToStock: bill.addsToStock };
    return validateCashVoucher(merged, { ...c, warnAmount: (await cvSettings(ex, merged.billDate)).warnAmount });
  }
  return validateBill({ ...body, terms: bill.terms, paidVia: bill.paidVia, paymentReference: bill.paymentReference, paidFromAccount: bill.paidFromAccount, creditDays: bill.creditDays, addsToStock: bill.addsToStock }, c);
}

// The cash drawer must hold what a correction or an addition pays out on top. Like every drawer payment's route, the route
// checks it before the transaction (the drawer's figures are read on their own connection). null = fine or not the drawer.
export async function drawerShortOf(ex: Db, billId: number, body: any, kind: "correct" | "add"): Promise<string | null> {
  const [bill] = await ex.select().from(purchaseBillsTable).where(eq(purchaseBillsTable.id, billId)) as Bill[];
  if (!bill || bill.status !== "active" || !paidFromDrawer(bill)) return null;
  const { drawerCashError } = await import("../routes/cash");
  if (kind === "correct") {
    const v: any = await correctedEntry(ex, bill, body);
    if ("error" in v || !(v.total > num(bill.total) + 0.004)) return null; // the correction itself answers a bad body
    return drawerCashError(v.billDate, round2(v.total - num(bill.total)));
  }
  const { day } = await additionPlan(ex, bill), c = ctxOf(), entry = additionBody(bill, body, day);
  const v: any = bill.kind === "cash_voucher" ? validateCashVoucher(entry, { ...c, warnAmount: Number.POSITIVE_INFINITY }) : validateBill(entry, c);
  return "error" in v ? null : drawerCashError(day, round2(v.total));
}

const nextId = async (tx: Db) => Number(rows(await tx.execute(sql`SELECT nextval(pg_get_serial_sequence('purchase_bill_corrections', 'id')) AS id`))[0].id);

export type CorrectResult = { billId: number; pjNumber: string; words: string; priceConfirmed: PriceFlag[] } & VoidResult;

// Correct a bill or cash voucher in place: the same row and number. body is the bill as it should be (the entry form's
// shape); its payment (cash or credit, how and from which account it was paid, credit days) stays as saved, and so does its
// stock choice (adds to stock or recorded only). Throws PurchaseError.
export async function correctBill(dbx: Db, billId: number, body: any, opts: { user: string }): Promise<CorrectResult> {
  // a cash voucher's own "reason" is why there is no bill, so its correction's reason comes as correctionReason (a bill may send either)
  const reason = clean(body?.correctionReason ?? body?.reason, 300);
  if (!reason) throw new PurchaseError(400, REASON_WORDS);
  return dbx.transaction(async (tx: Db) => {
    await tx.execute(sql`SELECT id FROM purchase_bills WHERE id = ${billId} FOR UPDATE`);
    const [bill] = await tx.select().from(purchaseBillsTable).where(eq(purchaseBillsTable.id, billId)) as Bill[];
    if (!bill) throw new PurchaseError(404, "Purchase bill not found.");
    if (bill.status !== "active") throw new PurchaseError(400, `This ${docWord(bill)} is void; a void ${docWord(bill)} is not corrected.`);
    if (bill.kind !== "purchase" && bill.kind !== "cash_voucher") throw new PurchaseError(400, "An opening bill is corrected on the opening balances, not here.");
    const cv = bill.kind === "cash_voucher";
    const v: any = await correctedEntry(tx, bill, body);
    if ("error" in v) throw new PurchaseError(400, v.error);
    for (const day of new Set([bill.billDate, v.billDate])) {
      const why = await windowProblem(tx, day, paidFromDrawer(bill));
      if (why) throw new PurchaseError(400, blockedWords(bill, why), { blocked: true });
    }
    const [alloc] = await tx.select({ n: sql<string>`COUNT(*)` }).from(supplierPaymentAllocationsTable)
      .innerJoin(supplierPaymentsTable, and(eq(supplierPaymentsTable.id, supplierPaymentAllocationsTable.paymentId), eq(supplierPaymentsTable.status, "active")))
      .where(eq(supplierPaymentAllocationsTable.billId, billId));
    if (Number(alloc?.n ?? 0) > 0) throw new PurchaseError(400, "Payments are allocated to this bill. Void those payments first, then correct it.");
    const [dn] = rows(await tx.execute(sql`SELECT note_no FROM debit_notes WHERE bill_id = ${billId} AND status = 'active' LIMIT 1`));
    if (dn) throw new PurchaseError(400, `Debit note ${dn.note_no} returns items from this bill. Void the debit note first, then correct the bill.`);

    let seller: { id: number | null; name: string } = { id: bill.supplierId, name: bill.supplierName };
    let claimed = false;
    if (!cv) {
      const [s] = await tx.select().from(suppliersTable).where(eq(suppliersTable.id, v.supplierId));
      if (!s) throw new PurchaseError(400, "Supplier not found.");
      if (s.supplierType === "service") throw new PurchaseError(400, `${s.name} is a service provider. Purchase bills are for goods that go into stock.`);
      if (s.id !== bill.supplierId && !s.active) throw new PurchaseError(400, `${s.name} is marked inactive.`);
      if (v.pan !== s.pan) {
        const [other] = await tx.select({ name: suppliersTable.name }).from(suppliersTable).where(and(eq(suppliersTable.pan, v.pan), ne(suppliersTable.id, s.id))).limit(1);
        if (other) throw new PurchaseError(400, `PAN ${v.pan} belongs to ${other.name}. Choose ${other.name} as the supplier, or correct the PAN.`);
      }
      const dup = await findDuplicate(tx, v.pan, v.billNumberKey);
      if (dup && dup.id !== billId) throw new PurchaseError(409, `Bill "${v.billNumber}" from PAN ${v.pan} is already entered (${dup.pjNumber}, ${dup.billDate}).`);
      claimed = await claimsInputVat({ billType: v.billType, vatAmount: v.vatAmount, day: v.billDate }, tx);
      if (claimed && !s.vatRegistered) throw new PurchaseError(400, `Tick VAT registered on the supplier first: ${s.name} is not marked VAT registered, so its VAT bill cannot claim input VAT.`);
      seller = { id: s.id, name: s.name };
    } else if (v.supplierId != null) {
      const [s] = await tx.select().from(suppliersTable).where(eq(suppliersTable.id, v.supplierId));
      if (!s) throw new PurchaseError(400, "Supplier not found.");
      seller = { id: s.id, name: v.from ?? s.name };
    } else seller = { id: null, name: v.from ?? "" };

    const before = await snapshotOf(tx, billId);
    const corrId = await nextId(tx);
    const oldLines = await tx.select().from(purchaseBillItemsTable).where(and(eq(purchaseBillItemsTable.billId, billId), isNull(purchaseBillItemsTable.replacedBy))).orderBy(purchaseBillItemsTable.id);
    const undone = await reverseBillLines(tx, bill, oldLines, { words: `Purchase ${bill.pjNumber} corrected (lines replaced): ${reason}`, user: opts.user });
    if (oldLines.length) await tx.update(purchaseBillItemsTable).set({ replacedBy: corrId }).where(and(eq(purchaseBillItemsTable.billId, billId), isNull(purchaseBillItemsTable.replacedBy)));
    await tx.update(purchaseBillsTable).set(cv ? {
      supplierId: seller.id, supplierName: seller.name, billDate: v.billDate, dueDate: v.billDate, subtotal: String(v.total), total: String(v.total), notes: v.notes,
      cvFrom: seller.name, cvReason: v.reason, cvReasonNote: v.reasonNote, cvBigReason: v.bigReason,
    } : {
      supplierId: seller.id, supplierName: seller.name, supplierPan: v.pan, billNumber: v.billNumber, billNumberKey: v.billNumberKey, billDate: v.billDate,
      dueDate: v.dueDate, costMethod: v.costMethod, subtotal: String(v.subtotal), vatAmount: String(v.vatAmount), total: String(v.total), billType: v.billType ?? "pan",
      inputVatClaimed: claimed, notes: v.notes,
    }).where(eq(purchaseBillsTable.id, billId));
    const priceConfirmed = await addBillLines(tx, { billId, pjNumber: bill.pjNumber, billNumber: cv ? bill.pjNumber : v.billNumber, billDate: v.billDate, costMethod: cv ? "average" : v.costMethod,
      lines: v.lines, claimed, seller, terms: bill.terms, paidVia: bill.paidVia, paidFromAccount: bill.paidFromAccount, paymentReference: bill.paymentReference,
      cashVoucher: cv, addsToStock: bill.addsToStock !== false }, opts.user);
    const after = await snapshotOf(tx, billId);
    const words = changeWords(before, after);
    await tx.insert(purchaseBillCorrectionsTable).values({ id: corrId, billId, kind: "correction", reason, before, after, note: words, madeBy: opts.user });
    return { billId, pjNumber: bill.pjNumber, words, priceConfirmed, ...undone };
  });
}

// The bill an addition belongs to, the day it is dated and why
export async function additionPlan(ex: Db, parent: Bill) {
  const today = nepalDay(new Date());
  const why = await windowProblem(ex, parent.billDate, paidFromDrawer(parent));
  const day = why ? today : parent.billDate;
  if (why && day === parent.billDate) throw new PurchaseError(400, `The bill is dated today and ${why}. Ask the admin.`);
  if (why) { const now = await windowProblem(ex, today, paidFromDrawer(parent)); if (now) throw new PurchaseError(400, `Items cannot be added today either: ${now}.`); }
  const vatWords = parent.kind !== "cash_voucher" && parent.billType === "vat" ? ` Its VAT goes to the return for ${bsMonthRange(bsYearMonthOf(today).year, bsYearMonthOf(today).month).label}.` : "";
  const note = why ? `Dated ${bsLabel(today)}, the day they were added, because ${why}.${vatWords}` : null;
  return { day, note };
}

// The parent's figures with its additions: what is already entered for this paper bill
export async function enteredTotal(ex: Db, parent: Bill) {
  const adds = await ex.select({ total: purchaseBillsTable.total }).from(purchaseBillsTable).where(and(eq(purchaseBillsTable.parentBillId, parent.id), eq(purchaseBillsTable.status, "active")));
  return round2(num(parent.total) + adds.reduce((s: number, a: any) => s + num(a.total), 0));
}

// The entry body of an addition: the parent's header (supplier, number, payment, stock choice) with the new lines, dated `day`
export function additionBody(parent: Bill, body: any, day: string) {
  const lines = Array.isArray(body?.lines) ? body.lines : [];
  if (parent.kind === "cash_voucher") return { kind: "cash_voucher", billDate: day, supplierId: parent.supplierId, from: parent.cvFrom ?? parent.supplierName, reason: parent.cvReason, reasonNote: parent.cvReasonNote,
    bigReason: body?.bigReason ?? parent.cvBigReason, paidFrom: cvPaidFromOf(parent.paidVia), bankAccount: parent.paidFromAccount, reference: parent.paymentReference, lines, addsToStock: parent.addsToStock, notes: body?.notes };
  return { supplierId: parent.supplierId, pan: parent.supplierPan, billNumber: parent.billNumber, billDate: day, terms: parent.terms, paidVia: parent.paidVia, paymentReference: parent.paymentReference,
    paidFromAccount: parent.paidFromAccount, creditDays: parent.creditDays, costMethod: parent.costMethod, billType: body?.billType ?? parent.billType, billVat: body?.billVat, lines, addsToStock: parent.addsToStock, notes: body?.notes };
}

export type AddResult = { billId: number; pjNumber: string; day: string; note: string | null; total: number; priceConfirmed: PriceFlag[] };

// Add items missing from a saved bill or voucher, in one transaction: a new row with the same supplier bill number (a voucher
// takes the next CV number), linked to the bill. The supplier's paper total must equal what is entered with these items.
export async function addMissingItems(dbx: Db, parentId: number, body: any, opts: { user: string; boughtBy?: string }): Promise<AddResult> {
  const reason = clean(body?.reason, 300);
  if (!reason) throw new PurchaseError(400, ADD_REASON_WORDS);
  const paper = round2(Number(body?.paperTotal));
  if (!(paper > 0)) throw new PurchaseError(400, "Type the total printed on the supplier's paper bill.");
  return dbx.transaction(async (tx: Db) => {
    await tx.execute(sql`SELECT id FROM purchase_bills WHERE id = ${parentId} FOR UPDATE`);
    const [parent] = await tx.select().from(purchaseBillsTable).where(eq(purchaseBillsTable.id, parentId)) as Bill[];
    if (!parent) throw new PurchaseError(404, "Purchase bill not found.");
    if (parent.status !== "active") throw new PurchaseError(400, `This ${docWord(parent)} is void.`);
    if (parent.parentBillId) throw new PurchaseError(400, "Add the items to the bill itself, not to an earlier addition.");
    if (parent.kind !== "purchase" && parent.kind !== "cash_voucher") throw new PurchaseError(400, "Items are added to a purchase bill or cash voucher only.");
    const { day, note } = await additionPlan(tx, parent);
    const cv = parent.kind === "cash_voucher", c = ctxOf();
    const entry = additionBody(parent, body, day);
    const v: any = cv ? validateCashVoucher(entry, { ...c, warnAmount: Number.POSITIVE_INFINITY }) : validateBill(entry, c);
    if ("error" in v) throw new PurchaseError(400, v.error);
    const already = await enteredTotal(tx, parent), withThese = round2(already + v.total);
    if (Math.abs(withThese - paper) > 0.004) throw new PurchaseError(400, `With these items the ${docWord(parent)} comes to Rs ${withThese.toFixed(2)} (Rs ${already.toFixed(2)} already entered + Rs ${round2(v.total).toFixed(2)} now), but the paper total typed is Rs ${paper.toFixed(2)}. Check the items and amounts, or the paper total.`);
    const notes = [`Added later to ${parent.pjNumber}: ${reason}`, v.notes].filter(Boolean).join(" · ").slice(0, 300);
    const made = cv
      ? await createCashVoucher(tx, { ...v, notes }, { user: opts.user, boughtBy: opts.boughtBy ?? opts.user, parentBillId: parent.id }).then(x => ({ billId: x.billId, pjNumber: x.voucherNo, priceConfirmed: x.priceConfirmed }))
      : await createPurchaseBill(tx, { ...v, notes }, { user: opts.user, parentBillId: parent.id });
    const after = await snapshotOf(tx, made.billId);
    await tx.insert(purchaseBillCorrectionsTable).values({ billId: parent.id, kind: "addition", additionBillId: made.billId, reason, after, paperTotal: String(paper), note, madeBy: opts.user });
    return { ...made, day, note, total: round2(v.total) };
  });
}

// The bill's history and additions, for the bill's view
export async function historyOf(ex: Db, billId: number) {
  const hist = await ex.select().from(purchaseBillCorrectionsTable).where(eq(purchaseBillCorrectionsTable.billId, billId)).orderBy(desc(purchaseBillCorrectionsTable.id));
  const additions = await ex.select({ id: purchaseBillsTable.id, pjNumber: purchaseBillsTable.pjNumber, billDate: purchaseBillsTable.billDate, total: purchaseBillsTable.total,
    status: purchaseBillsTable.status, createdBy: purchaseBillsTable.createdBy, createdAt: purchaseBillsTable.createdAt, notes: purchaseBillsTable.notes })
    .from(purchaseBillsTable).where(eq(purchaseBillsTable.parentBillId, billId)).orderBy(purchaseBillsTable.id);
  return {
    history: hist.map((h: any) => ({ id: h.id, kind: h.kind, reason: h.reason, note: h.note, madeBy: h.madeBy, madeAt: h.madeAt, paperTotal: h.paperTotal == null ? null : num(h.paperTotal),
      additionBillId: h.additionBillId, before: h.before, after: h.after })),
    additions: additions.map((a: any) => ({ ...a, total: num(a.total) })),
  };
}

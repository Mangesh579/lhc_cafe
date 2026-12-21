// Build 13 A2 (owner's brief 2026-12-21, addendum 1): a purchase without a bill, the cash voucher. Petty cash sometimes buys
// groceries where the seller gives no bill. The café writes its own voucher: an internal record of money really spent, NOT a
// tax invoice. So: paid from the cash drawer (the petty cash the app already uses), numbered in the drawer's own CV series
// (the same series as petty cash payouts, separate from every tax series and from the PJ purchase numbers), no PAN, no VAT,
// no TDS. Stock, costs and the expense record move exactly as for a purchase bill (lib/purchasePosting.ts addBillLines) and it
// posts like a bill paid from the drawer (Dr stock, Cr 1100). It is kept out of the purchase register, the VAT return and the
// IRD export; the accountant reviews the monthly list and decides the tax treatment.
import { purchaseBillsTable, payablesSettingsTable, suppliersTable, cashDaysTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { round2 } from "./payments";
import { nextVoucherNumber } from "./fiscal";
import { addBillLines, PurchaseError } from "./purchasePosting";

type Db = any;
const round4 = (n: number) => Math.round(n * 10000) / 10000;
const clean = (v: unknown, max: number): string | null => { const s = String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max); return s || null; };
const isDay = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);

export const CV_REASONS: Record<string, string> = {
  market: "Market seller gives no bill",
  small_seller: "Small seller, not registered",
  lost: "Bill lost",
  other: "Other",
};
export const CV_DEFAULTS = { warnAmount: 5000, costLimit: 25000 };
export const COST_LIMIT_WORDS = "A single cash payment above this amount may not be accepted as a business cost; ask your accountant.";

export type CvLine = { inventoryItemId: number; quantity: number; rate: number; amount: number; vatAmount: number; lineTotal: number };
export type CvInput = { billDate: string; supplierId: number | null; from: string | null; boughtBy: string | null; reason: string; reasonNote: string | null;
  bigReason: string | null; notes: string | null; lines: CvLine[]; total: number };

export async function cvSettings(ex: Db) {
  const [s] = await ex.select().from(payablesSettingsTable).where(eq(payablesSettingsTable.id, 1));
  return { warnAmount: s ? Number(s.cvWarnAmount) : CV_DEFAULTS.warnAmount, costLimit: s ? Number(s.cvCostLimit) : CV_DEFAULTS.costLimit };
}

// Pure checks (no database). ctx.today is the Nepal day; a voucher may be backdated within the current fiscal year, as a bill.
export function validateCashVoucher(body: any, ctx: { today: string; fiscalYearOf: (day: string) => string; currentFiscalYear: string; warnAmount: number }): CvInput | { error: string } {
  if (!isDay(body?.billDate)) return { error: "Enter the day it was bought." };
  const billDate: string = body.billDate;
  if (billDate > ctx.today) return { error: "The day cannot be in the future." };
  const fy = ctx.fiscalYearOf(billDate);
  if (fy !== ctx.currentFiscalYear) return { error: `That day falls in fiscal year ${fy}, not the current ${ctx.currentFiscalYear}. Ask the accountant.` };
  const sid = body?.supplierId == null || body.supplierId === "" ? null : Number(body.supplierId);
  if (sid !== null && !(Number.isInteger(sid) && sid > 0)) return { error: "Choose the supplier from the list, or leave it empty and type where it was bought." };
  const from = clean(body?.from, 120);
  if (!from && sid === null) return { error: "Say where it was bought or from whom (for example \"vegetable market\"), or choose a supplier." };
  const reason = String(body?.reason ?? "");
  if (!CV_REASONS[reason]) return { error: "Choose why there is no bill." };
  const reasonNote = clean(body?.reasonNote, 200);
  if (reason === "other" && !reasonNote) return { error: "Say in a few words why there is no bill." };

  if (!Array.isArray(body?.lines) || body.lines.length === 0) return { error: "Add at least one ingredient." };
  if (body.lines.length > 100) return { error: "Too many lines on one voucher." };
  const lines: CvLine[] = [];
  for (const [i, l] of (body.lines as any[]).entries()) {
    const n = i + 1;
    const inventoryItemId = Number(l?.inventoryItemId);
    if (!Number.isInteger(inventoryItemId) || inventoryItemId <= 0) return { error: `Line ${n}: choose the ingredient.` };
    const quantity = round4(parseFloat(String(l?.quantity ?? "")));
    if (!(quantity > 0)) return { error: `Line ${n}: enter a quantity above 0.` };
    const amount = round2(parseFloat(String(l?.amount ?? "")));
    if (!(Number.isFinite(amount) && amount > 0)) return { error: `Line ${n}: enter the amount paid.` };
    if (l?.vatAmount != null && l.vatAmount !== "" && Number(l.vatAmount) !== 0) return { error: "A purchase without a bill has no VAT." };
    lines.push({ inventoryItemId, quantity, rate: round4(amount / quantity), amount, vatAmount: 0, lineTotal: amount });
  }
  if (new Set(lines.map(l => l.inventoryItemId)).size !== lines.length) return { error: "Each ingredient once per voucher: add the quantities together." };
  const total = round2(lines.reduce((s, l) => s + l.amount, 0));
  const bigReason = clean(body?.bigReason, 300);
  if (total > ctx.warnAmount + 0.004 && !bigReason) return { error: `Above Rs ${ctx.warnAmount.toLocaleString("en-IN")} a voucher needs a reason: say why so much was paid in cash without a bill.` };
  return { billDate, supplierId: sid, from, boughtBy: clean(body?.boughtBy, 60), reason, reasonNote, bigReason, notes: clean(body?.notes, 300), lines, total };
}

// The warnings shown with the voucher (never blocking)
export function cvWarnings(total: number, s: { warnAmount: number; costLimit: number }, vatOn: boolean): string[] {
  return [
    ...(total > s.warnAmount + 0.004 ? [`This voucher is above Rs ${s.warnAmount.toLocaleString("en-IN")}.`] : []),
    ...(total > s.costLimit + 0.004 ? [COST_LIMIT_WORDS] : []),
    ...(vatOn ? ["No VAT can be claimed on this."] : []),
  ];
}

export const cvReasonText = (b: { cvReason?: string | null; cvReasonNote?: string | null }) =>
  [b.cvReason && b.cvReason !== "other" ? CV_REASONS[b.cvReason]?.toLowerCase() : null, b.cvReasonNote].filter(Boolean).join(": ") || "no reason given";

// Saves the voucher in ONE transaction: the CV number is taken in it, so a failure leaves no gap in the series
export async function createCashVoucher(dbx: Db, input: CvInput, opts: { user: string; boughtBy: string }): Promise<{ billId: number; voucherNo: string; sellerName: string }> {
  return dbx.transaction(async (tx: Db) => {
    let seller: { id: number | null; name: string } = { id: null, name: input.from ?? "" };
    if (input.supplierId != null) {
      const [s] = await tx.select().from(suppliersTable).where(eq(suppliersTable.id, input.supplierId));
      if (!s) throw new PurchaseError(400, "Supplier not found.");
      if (!s.active) throw new PurchaseError(400, `${s.name} is marked inactive.`);
      seller = { id: s.id, name: input.from ?? s.name };
    }
    const [day] = await tx.select({ s: cashDaysTable.status }).from(cashDaysTable).where(eq(cashDaysTable.day, input.billDate));
    if (day?.s === "closed") throw new PurchaseError(400, `The cash drawer for ${input.billDate} is closed. Ask the admin to reopen it.`);
    const voucherNo = await nextVoucherNumber(tx, "CV", "CV", new Date(`${input.billDate}T06:00:00Z`));
    const [bill] = await tx.insert(purchaseBillsTable).values({
      pjNumber: voucherNo, kind: "cash_voucher", supplierId: seller.id, supplierName: seller.name, supplierPan: "",
      billNumber: voucherNo, billNumberKey: voucherNo.toLowerCase(), billDate: input.billDate, terms: "cash", paidVia: "drawer",
      creditDays: 0, dueDate: input.billDate, costMethod: "average", subtotal: String(input.total), vatAmount: "0", total: String(input.total),
      billType: "pan", inputVatClaimed: false, notes: input.notes, createdBy: opts.user,
      cvFrom: seller.name, cvBoughtBy: opts.boughtBy, cvReason: input.reason, cvReasonNote: input.reasonNote, cvBigReason: input.bigReason,
    }).returning();
    await addBillLines(tx, { billId: bill.id, pjNumber: voucherNo, billNumber: voucherNo, billDate: input.billDate, costMethod: "average", lines: input.lines, claimed: false,
      seller, terms: "cash", paidVia: "drawer", paidFromAccount: null, paymentReference: null, cashVoucher: true }, opts.user);
    return { billId: bill.id, voucherNo, sellerName: seller.name };
  });
}

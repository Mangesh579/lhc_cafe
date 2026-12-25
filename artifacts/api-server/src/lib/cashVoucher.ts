// Build 13 A2 (owner's brief 2026-12-21, addendum 1): a purchase without a bill, the cash voucher. Petty cash sometimes buys
// groceries where the seller gives no bill. The café writes its own voucher: an internal record of money really spent, NOT a
// tax invoice. So: paid from the cash drawer (the petty cash the app already uses), numbered in the drawer's own CV series
// (the same series as petty cash payouts, separate from every tax series and from the PJ purchase numbers), no PAN, no VAT,
// no TDS. Stock, costs and the expense record move exactly as for a purchase bill (lib/purchasePosting.ts addBillLines) and it
// posts like a bill paid from the drawer (Dr stock, Cr 1100). It is kept out of the purchase register, the VAT return and the
// IRD export; the accountant reviews the monthly list and decides the tax treatment.
import { purchaseBillsTable, purchaseBillItemsTable, payablesSettingsTable, suppliersTable, cashDaysTable } from "@workspace/db";
import { and, desc, eq, sql, isNull } from "drizzle-orm";
import { round2 } from "./payments";
import { nextVoucherNumber } from "./fiscal";
import { addBillLines, PurchaseError } from "./purchasePosting";
import { packFields, stockChoiceOf } from "./purchaseRules";
import type { PriceFlag } from "./purchasePacks";
import { choicesOn } from "./accountingChoices";
import { nepalDay } from "./ledgerData";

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
// Build 17 part 8 (owner's brief 2026-12-21): who paid. Petty cash is the drawer (as before, the default); the source is kept in
// the voucher's paid_via (drawer = petty cash, online = an LHC bank, sulimha, owner; migration 069 widens its check). Only petty
// cash is a drawer payout. Sulimha's and the owner's are owed back to them (2390, 2380); repaying them is a later build.
export const CV_PAID_FROM: Record<string, string> = {
  petty_cash: "Petty cash (the cash drawer)",
  bank: "LHC bank account",
  sulimha: "Sulimha's account (Sulimha paid for LHC)",
  owner: "Owner's account (the owner paid from his own pocket)",
};
export type CvPaidFrom = "petty_cash" | "bank" | "sulimha" | "owner";
const PAID_VIA_OF: Record<CvPaidFrom, string> = { petty_cash: "drawer", bank: "online", sulimha: "sulimha", owner: "owner" };
// the source of a saved voucher, from its paid_via
export const cvPaidFromOf = (paidVia: string | null | undefined): CvPaidFrom => paidVia === "online" || paidVia === "cheque" ? "bank" : paidVia === "sulimha" ? "sulimha" : paidVia === "owner" ? "owner" : "petty_cash";
const BANK_WORDS: Record<string, string> = { nabil: "Nabil Bank", hbl: "HBL" };
// "from petty cash", "from LHC's Nabil Bank account", "paid by Sulimha Durbar", "paid by the owner"
export const cvPaidWords = (paidFrom: CvPaidFrom, bank?: string | null) => paidFrom === "petty_cash" ? "from petty cash"
  : paidFrom === "bank" ? `from LHC's ${BANK_WORDS[bank ?? ""] ?? "bank"} account` : paidFrom === "sulimha" ? "paid by Sulimha Durbar" : "paid by the owner";
export const COST_LIMIT_WORDS = "A single cash payment above this amount may not be accepted as a business cost; ask your accountant.";

export type CvLine = { inventoryItemId: number; quantity: number; rate: number; amount: number; vatAmount: number; lineTotal: number; packQty?: number | null; priceConfirmed?: boolean };
export type CvInput = { billDate: string; supplierId: number | null; from: string | null; boughtBy: string | null; reason: string; reasonNote: string | null;
  bigReason: string | null; notes: string | null; lines: CvLine[]; total: number; paidFrom: CvPaidFrom; bankAccount: string | null; reference: string | null; addsToStock: boolean };

// the cash payment limit is the accountant's choice in force on the voucher's day (migration 074, lib/accountingChoices.ts);
// payables_settings.cv_cost_limit is no longer read (074 copied it)
export async function cvSettings(ex: Db, day?: unknown) {
  const [s] = await ex.select().from(payablesSettingsTable).where(eq(payablesSettingsTable.id, 1));
  const c = await choicesOn(isDay(day) ? day : nepalDay(new Date()), ex);
  return { warnAmount: s ? Number(s.cvWarnAmount) : CV_DEFAULTS.warnAmount, costLimit: c.cvCostLimit };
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
  // Build 17: who paid; an older screen (or a request sent before Build 17) sends none: petty cash, as before
  const paidFrom = (body?.paidFrom == null || body.paidFrom === "" ? "petty_cash" : String(body.paidFrom)) as CvPaidFrom;
  if (!CV_PAID_FROM[paidFrom]) return { error: "Choose who paid: petty cash, an LHC bank account, Sulimha's account or the owner's account." };
  const bankAccount = paidFrom === "bank" ? String(body?.bankAccount ?? "") : null;
  if (paidFrom === "bank" && !BANK_WORDS[bankAccount!]) return { error: "Choose which LHC bank account paid: Nabil Bank or HBL." };
  const reference = paidFrom === "bank" ? clean(body?.reference, 60) : null;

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
    const pk = packFields(l, n);
    if ("error" in pk) return pk;
    lines.push({ inventoryItemId, quantity, rate: round4(amount / quantity), amount, vatAmount: 0, lineTotal: amount, ...pk });
  }
  if (new Set(lines.map(l => l.inventoryItemId)).size !== lines.length) return { error: "Each ingredient once per voucher: add the quantities together." };
  const total = round2(lines.reduce((s, l) => s + l.amount, 0));
  const bigReason = clean(body?.bigReason, 300);
  if (total > ctx.warnAmount + 0.004 && !bigReason) return { error: `Above Rs ${ctx.warnAmount.toLocaleString("en-IN")} a voucher needs a reason: say why so much was paid in cash without a bill.` };
  const choice = stockChoiceOf(body, billDate, ctx.today); // Build 19
  if ("error" in choice) return { error: choice.error.replace("This bill is dated", "This purchase is dated") };
  return { billDate, supplierId: sid, from, boughtBy: clean(body?.boughtBy, 60), reason, reasonNote, bigReason, notes: clean(body?.notes, 300), lines, total, paidFrom, bankAccount, reference, addsToStock: choice.addsToStock };
}

// Build 13b H2: one seller is the supplier when one is chosen, otherwise the place typed in, compared in lower case without
// punctuation or extra spaces ("Asan Market." and "asan  market" are the same seller)
export const normSeller = (s: string | null | undefined) => String(s ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
export const sellerKey = (b: { supplierId: number | null; from: string | null }) => b.supplierId != null ? `s:${b.supplierId}` : `f:${normSeller(b.from)}`;
const keyOfBill = (b: { supplierId: number | null; cvFrom: string | null; supplierName: string }) => sellerKey({ supplierId: b.supplierId, from: b.cvFrom ?? b.supplierName });

// The same seller's active vouchers of one day (a saved voucher included), added up
export async function sameSellerDay(ex: Db, day: string, key: string): Promise<{ count: number; total: number }> {
  const rows = await ex.select({ supplierId: purchaseBillsTable.supplierId, cvFrom: purchaseBillsTable.cvFrom, supplierName: purchaseBillsTable.supplierName, total: purchaseBillsTable.total })
    .from(purchaseBillsTable).where(and(eq(purchaseBillsTable.kind, "cash_voucher"), eq(purchaseBillsTable.status, "active"), eq(purchaseBillsTable.billDate, day)));
  const mine = rows.filter((r: any) => keyOfBill(r) === key);
  return { count: mine.length, total: round2(mine.reduce((t: number, r: any) => t + Number(r.total), 0)) };
}

// The warnings shown with the voucher (never blocking). sameDay: the seller's vouchers of that day, this one included, and
// the words that name them ("Today's vouchers from Asan market").
export function cvWarnings(total: number, s: { warnAmount: number; costLimit: number }, vatOn: boolean, sameDay?: { count: number; total: number; words: string }): string[] {
  const alone = total > s.costLimit + 0.004, together = !!sameDay && sameDay.count > 1 && sameDay.total > s.costLimit + 0.004;
  const sum = together ? `${sameDay!.words} add up to Rs ${sameDay!.total.toLocaleString("en-IN")}.` : "";
  return [
    ...(total > s.warnAmount + 0.004 ? [`This voucher is above Rs ${s.warnAmount.toLocaleString("en-IN")}.`] : []),
    ...(alone ? [COST_LIMIT_WORDS] : []),
    ...(together ? [alone ? sum : `${sum} ${COST_LIMIT_WORDS}`] : []),
    ...(vatOn ? ["No VAT can be claimed on this."] : []),
  ];
}

// Build 13b H3: the same person saved a voucher like this (same seller, same lines, same total) a moment ago
export const DUPLICATE_MINUTES = 3;
export class DuplicateVoucher extends Error {
  constructor(public voucherNo: string) { super(`A voucher like this was saved a moment ago (${voucherNo}). Save another one?`); }
}
const linesSig = (ls: { inventoryItemId: number; quantity: unknown; amount: unknown }[]) =>
  ls.map(l => `${l.inventoryItemId}:${Number(l.quantity)}:${Number(l.amount)}`).sort().join("|");

export const cvReasonText = (b: { cvReason?: string | null; cvReasonNote?: string | null }) =>
  [b.cvReason && b.cvReason !== "other" ? CV_REASONS[b.cvReason]?.toLowerCase() : null, b.cvReasonNote].filter(Boolean).join(": ") || "no reason given";

// Saves the voucher in ONE transaction: the CV number is taken in it, so a failure leaves no gap in the series
// duplicate: "refuse" throws DuplicateVoucher (before the number is taken, so nothing is used up), "note" only reports it,
// none skips the check (an approved kitchen request, which was checked when it was sent for approval)
export async function createCashVoucher(dbx: Db, input: CvInput, opts: { user: string; boughtBy: string; duplicate?: "refuse" | "note"; parentBillId?: number }): Promise<{ billId: number; voucherNo: string; sellerName: string; duplicateOf: string | null; priceConfirmed: PriceFlag[] }> {
  return dbx.transaction(async (tx: Db) => {
    let duplicateOf: string | null = null;
    if (opts.duplicate) {
      // one at a time per person, so two requests sent together see each other
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${"cash_voucher:" + opts.user}))`);
      const recent = await tx.select({ id: purchaseBillsTable.id, no: purchaseBillsTable.pjNumber, supplierId: purchaseBillsTable.supplierId, cvFrom: purchaseBillsTable.cvFrom, supplierName: purchaseBillsTable.supplierName })
        .from(purchaseBillsTable).where(and(eq(purchaseBillsTable.kind, "cash_voucher"), eq(purchaseBillsTable.status, "active"), eq(purchaseBillsTable.createdBy, opts.user),
          eq(purchaseBillsTable.total, String(input.total)), sql`${purchaseBillsTable.createdAt} > now() - make_interval(mins => ${DUPLICATE_MINUTES})`)).orderBy(desc(purchaseBillsTable.id));
      const key = sellerKey({ supplierId: input.supplierId, from: input.from }), want = linesSig(input.lines);
      for (const r of recent) {
        if (keyOfBill(r) !== key) continue;
        const ls = await tx.select({ inventoryItemId: purchaseBillItemsTable.inventoryItemId, quantity: purchaseBillItemsTable.quantity, amount: purchaseBillItemsTable.amount })
          .from(purchaseBillItemsTable).where(and(eq(purchaseBillItemsTable.billId, r.id), isNull(purchaseBillItemsTable.replacedBy)));
        if (linesSig(ls) === want) { duplicateOf = r.no; break; }
      }
      if (duplicateOf && opts.duplicate === "refuse") throw new DuplicateVoucher(duplicateOf);
    }
    let seller: { id: number | null; name: string } = { id: null, name: input.from ?? "" };
    if (input.supplierId != null) {
      const [s] = await tx.select().from(suppliersTable).where(eq(suppliersTable.id, input.supplierId));
      if (!s) throw new PurchaseError(400, "Supplier not found.");
      if (!s.active) throw new PurchaseError(400, `${s.name} is marked inactive.`);
      seller = { id: s.id, name: input.from ?? s.name };
    }
    const paidFrom: CvPaidFrom = input.paidFrom ?? "petty_cash", paidVia = PAID_VIA_OF[paidFrom], bank = paidFrom === "bank" ? input.bankAccount : null;
    if (paidFrom === "petty_cash") { // Build 17: only petty cash is a drawer payout, so only it waits for an open drawer day
      const [day] = await tx.select({ s: cashDaysTable.status }).from(cashDaysTable).where(eq(cashDaysTable.day, input.billDate));
      if (day?.s === "closed") throw new PurchaseError(400, `The cash drawer for ${input.billDate} is closed. Ask the admin to reopen it.`);
    }
    const voucherNo = await nextVoucherNumber(tx, "CV", "CV", new Date(`${input.billDate}T06:00:00Z`));
    const [bill] = await tx.insert(purchaseBillsTable).values({
      pjNumber: voucherNo, kind: "cash_voucher", supplierId: seller.id, supplierName: seller.name, supplierPan: "",
      billNumber: voucherNo, billNumberKey: voucherNo.toLowerCase(), billDate: input.billDate, terms: "cash", paidVia, paidFromAccount: bank, paymentReference: paidFrom === "bank" ? (input.reference ?? null) : null,
      creditDays: 0, dueDate: input.billDate, costMethod: "average", subtotal: String(input.total), vatAmount: "0", total: String(input.total),
      billType: "pan", inputVatClaimed: false, notes: input.notes, createdBy: opts.user,
      cvFrom: seller.name, cvBoughtBy: opts.boughtBy, cvReason: input.reason, cvReasonNote: input.reasonNote, cvBigReason: input.bigReason,
      addsToStock: input.addsToStock !== false, parentBillId: opts.parentBillId ?? null, // bill-corrections: items added later to that voucher
    }).returning();
    const priceConfirmed = await addBillLines(tx, { billId: bill.id, pjNumber: voucherNo, billNumber: voucherNo, billDate: input.billDate, costMethod: "average", lines: input.lines, claimed: false,
      seller, terms: "cash", paidVia, paidFromAccount: bank, paymentReference: paidFrom === "bank" ? (input.reference ?? null) : null, cashVoucher: true, addsToStock: input.addsToStock !== false }, opts.user);
    return { billId: bill.id, voucherNo, sellerName: seller.name, duplicateOf, priceConfirmed };
  });
}

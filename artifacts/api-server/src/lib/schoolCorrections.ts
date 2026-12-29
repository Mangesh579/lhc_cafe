// Step 6c: withdrawals, fee credit notes, refunds, voids and completion (docs/specs/step6-course-fees.md section 14,
// approved as recommended). Each change runs in one transaction. A credit note that takes more than is still owed on the
// invoice releases the excess from its allocations (newest receipt first) with negative rows, so the money becomes the
// customer's credit on that receipt; a refund (RF-) pays it back from one receipt, never more than its unallocated part.
import { db, feeInvoicesTable, feeCreditNotesTable, feeRefundsTable, feeAllocationsTable, enrolmentsTable, courseBatchesTable, customerReceiptsTable } from "@workspace/db";
import { and, eq, desc, sql } from "drizzle-orm";
import { nextVoucherNumber } from "./fiscal";
import { round2 } from "./payments";
import { earningRows, earnedOn, earnedFor, lastEarningDay, type EarningRow } from "./feeEarning";

const num = (v: unknown) => parseFloat(String(v ?? 0)) || 0;
const dayOf = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);
export class SchoolCorrectionError extends Error { constructor(public status: number, message: string) { super(message); } }
const fail = (status: number, msg: string): never => { throw new SchoolCorrectionError(status, msg); };

async function load(tx: any, enrolmentId: number) {
  await tx.execute(sql`SELECT id FROM enrolments WHERE id = ${enrolmentId} FOR UPDATE`);
  const [e] = await tx.select().from(enrolmentsTable).where(eq(enrolmentsTable.id, enrolmentId));
  if (!e) fail(404, "Enrolment not found");
  const [b] = await tx.select().from(courseBatchesTable).where(eq(courseBatchesTable.id, e.batchId));
  const [f] = await tx.select().from(feeInvoicesTable).where(and(eq(feeInvoicesTable.enrolmentId, enrolmentId), eq(feeInvoicesTable.status, "active")));
  if (!f) fail(400, "This admission has no active fee invoice.");
  const notes = await tx.select().from(feeCreditNotesTable).where(and(eq(feeCreditNotesTable.invoiceId, f.id), eq(feeCreditNotesTable.status, "active")));
  const credited = round2(notes.reduce((t: number, n: any) => t + num(n.fee), 0));
  const creditedVat = round2(notes.reduce((t: number, n: any) => t + num(n.vatAmount), 0));
  const [al] = await tx.select({ s: sql<string>`COALESCE(SUM(${feeAllocationsTable.amount}), 0)` }).from(feeAllocationsTable)
    .innerJoin(customerReceiptsTable, and(eq(customerReceiptsTable.id, feeAllocationsTable.receiptId), eq(customerReceiptsTable.status, "active"))).where(eq(feeAllocationsTable.feeInvoiceId, f.id));
  return { e, b, f, notes, credited, creditedVat, allocated: round2(num(al?.s)), net: round2(num(f.net)), vat: round2(num(f.vatAmount)), total: round2(num(f.total)) };
}
async function rowOf(enrolmentId: number, day: string, ex: any): Promise<EarningRow | undefined> { return (await earningRows(day, ex)).find(r => r.enrolmentId === enrolmentId); }

// The VAT share of a credit of `fee` (before VAT): pro rata to the invoice; the VAT still left when the rest is credited
function vatShare(x: { net: number; vat: number; credited: number; creditedVat: number }, fee: number) {
  if (x.vat <= 0) return 0;
  return Math.abs(fee - (x.net - x.credited)) < 0.005 ? round2(x.vat - x.creditedVat) : round2((x.vat * fee) / x.net);
}

// A credit note larger than what is still owed releases the rest from the invoice's allocations, newest receipt first
async function releaseExcess(tx: any, x: { f: any; total: number; credited: number; creditedVat: number; allocated: number }, noteTotal: number, noteId: number, user: string) {
  const owedBefore = round2(x.total - x.credited - x.creditedVat - x.allocated);
  let excess = round2(noteTotal - Math.max(0, owedBefore));
  if (excess < 0.005) return 0;
  const per = await tx.select({ receiptId: feeAllocationsTable.receiptId, s: sql<string>`SUM(${feeAllocationsTable.amount})` }).from(feeAllocationsTable)
    .innerJoin(customerReceiptsTable, and(eq(customerReceiptsTable.id, feeAllocationsTable.receiptId), eq(customerReceiptsTable.status, "active")))
    .where(eq(feeAllocationsTable.feeInvoiceId, x.f.id)).groupBy(feeAllocationsTable.receiptId).orderBy(desc(feeAllocationsTable.receiptId));
  let released = 0;
  for (const p of per) {
    if (excess < 0.005) break;
    const take = round2(Math.min(excess, num(p.s)));
    if (take < 0.005) continue;
    await tx.insert(feeAllocationsTable).values({ receiptId: p.receiptId, feeInvoiceId: x.f.id, amount: String(-take), releasedByNoteId: noteId, createdBy: user });
    excess = round2(excess - take); released = round2(released + take);
  }
  return released;
}

async function insertNote(tx: any, x: any, o: { kind: string; day: string; fee: number; part2350: number; part4100: number; defaultFee: number | null; reason: string; user: string }) {
  const vat = vatShare(x, o.fee);
  const noteNo = await nextVoucherNumber(tx, "FC", "FC", new Date(`${o.day}T06:00:00Z`));
  const [n] = await tx.insert(feeCreditNotesTable).values({ noteNo, invoiceId: x.f.id, enrolmentId: x.e.id, customerId: x.f.customerId, noteDate: o.day, kind: o.kind,
    fee: String(o.fee), vatAmount: String(vat), total: String(round2(o.fee + vat)), part2350: String(o.part2350), part4100: String(o.part4100),
    defaultFee: o.defaultFee == null ? null : String(o.defaultFee), reason: o.reason, createdBy: o.user }).returning();
  const released = await releaseExcess(tx, x, round2(o.fee + vat), n.id, o.user);
  return { note: n, released };
}

// The earned figure frozen on the last day taught (adjustment notes before it shrink the parts)
function frozenEarned(r: EarningRow, lastDay: string) {
  const adj = r.notes.filter(n => n.kind === "adjustment").reduce((t, n) => t + n.part2350, 0);
  const f = r.net > 0 ? Math.max(0, (r.net - adj) / r.net) : 0;
  return earnedOn({ course: round2(r.parts.course * f), end: round2(r.parts.end * f) }, r.start, r.batchEnd, lastDay);
}

// What a withdrawal on `lastDay` credits by default: the fee before VAT not yet credited, less the days given
export async function withdrawalDefault(enrolmentId: number, lastDay: string, today: string, ex: any = db) {
  const r = await rowOf(enrolmentId, today, ex);
  if (!r) fail(400, "This admission is not earning (cancelled or void).");
  const remaining = round2(r!.net - r!.notes.reduce((t, n) => t + n.fee, 0));
  const earned = frozenEarned(r!, lastDay);
  return { remaining, earned, fee: round2(Math.max(0, remaining - earned)) };
}

export async function withdraw(tx: any, enrolmentId: number, b: { lastDay: unknown; reason: unknown; fee?: unknown; feeReason?: unknown }, today: string, user: string) {
  const x = await load(tx, enrolmentId);
  if (x.e.status !== "admitted") fail(400, `This admission is ${x.e.status}: only an admitted student can be withdrawn.`);
  const start = dayOf(x.b.startDate), end = dayOf(x.b.endDate);
  if (today < start) fail(400, "The batch has not started: cancel the admission instead (the whole fee is credited).");
  const lastDay = typeof b.lastDay === "string" && /^\d{4}-\d{2}-\d{2}$/.test(b.lastDay) ? b.lastDay : today;
  if (lastDay < start || lastDay > today) fail(400, `The last day taught is from ${start} to today.`);
  if (lastDay >= end) fail(400, "The batch has ended: mark the admission completed instead.");
  const reason = String(b.reason ?? "").trim().slice(0, 300);
  if (!reason) fail(400, "Give the reason for the withdrawal.");
  const d = await withdrawalDefault(enrolmentId, lastDay, today, tx);
  const fee = b.fee === undefined || b.fee === null || b.fee === "" ? d.fee : round2(Number(b.fee));
  if (!Number.isFinite(fee) || fee < 0 || fee - d.remaining >= 0.005) fail(400, `The credit is from 0 to Rs. ${d.remaining.toFixed(2)} (the fee not yet credited).`);
  const feeReason = String(b.feeReason ?? "").trim().slice(0, 200);
  if (Math.abs(fee - d.fee) >= 0.005 && !feeReason) fail(400, `The credit differs from the days not given (Rs. ${d.fee.toFixed(2)}): give the reason.`);
  const part2350 = round2(Math.min(fee, d.fee)), part4100 = round2(fee - part2350); // more than the unearned part takes earned days
  await tx.update(enrolmentsTable).set({ status: "withdrawn", withdrawnOn: lastDay, withdrawReason: reason, withdrawnBy: user }).where(eq(enrolmentsTable.id, enrolmentId));
  const out = fee > 0.004 ? await insertNote(tx, x, { kind: "withdrawal", day: today, fee, part2350, part4100, defaultFee: d.fee, reason: feeReason ? `${reason} (credit changed: ${feeReason})` : reason, user }) : null;
  return { default: d, note: out?.note ?? null, released: out?.released ?? 0 };
}

export async function cancelAdmission(tx: any, enrolmentId: number, reasonRaw: unknown, today: string, user: string) {
  const x = await load(tx, enrolmentId);
  if (x.e.status !== "admitted") fail(400, `This admission is ${x.e.status}.`);
  if (today >= dayOf(x.b.startDate)) fail(400, "The batch has started: withdraw the student instead (the days not given are credited).");
  const reason = String(reasonRaw ?? "").trim().slice(0, 300);
  if (!reason) fail(400, "Give the reason for the cancel.");
  const remaining = round2(x.net - x.credited);
  await tx.update(enrolmentsTable).set({ status: "cancelled", withdrawReason: reason, withdrawnBy: user }).where(eq(enrolmentsTable.id, enrolmentId));
  const out = remaining > 0.004 ? await insertNote(tx, x, { kind: "cancel", day: today, fee: remaining, part2350: remaining, part4100: 0, defaultFee: remaining, reason, user }) : null;
  return { note: out?.note ?? null, released: out?.released ?? 0 };
}

// A discount after admission (admin): never more than the fee not yet credited and not yet earned
export async function adjustFee(tx: any, enrolmentId: number, feeRaw: unknown, reasonRaw: unknown, today: string, user: string) {
  const x = await load(tx, enrolmentId);
  if (!["admitted", "completed"].includes(x.e.status)) fail(400, `This admission is ${x.e.status}.`);
  const reason = String(reasonRaw ?? "").trim().slice(0, 300);
  if (!reason) fail(400, "Give the reason for the discount.");
  const r = await rowOf(enrolmentId, today, tx);
  const earned = r ? earnedFor(r, today) : 0;
  const room = round2(x.net - x.credited - earned);
  const fee = round2(Number(feeRaw));
  if (!(fee > 0) || fee - room >= 0.005) fail(400, `The discount is above 0 and at most Rs. ${room.toFixed(2)} (the fee not yet credited or earned).`);
  return insertNote(tx, x, { kind: "adjustment", day: today, fee, part2350: fee, part4100: 0, defaultFee: null, reason, user });
}

// A void (admin): nothing paid and nothing earned; the numbers stay, listed as cancelled
export async function voidFeeInvoice(tx: any, invoiceId: number, reasonRaw: unknown, today: string, user: string) {
  const [f] = await tx.select().from(feeInvoicesTable).where(eq(feeInvoicesTable.id, invoiceId));
  if (!f) fail(404, "Fee invoice not found");
  if (f.status !== "active") fail(400, "This fee invoice is already void.");
  const x = await load(tx, f.enrolmentId);
  const reason = String(reasonRaw ?? "").trim().slice(0, 300);
  if (!reason) fail(400, "Give the reason for the void.");
  if (Math.abs(x.allocated) >= 0.005) fail(400, "Money is set against this invoice: correct it with a credit note instead.");
  if (x.notes.length) fail(400, "This invoice has a credit note: correct it with a credit note instead.");
  const R = await lastEarningDay(today, tx);
  const r = await rowOf(f.enrolmentId, today, tx);
  if (r && R && r.invoiceDate <= R && earnedFor(r, R) > 0.004) fail(400, "Part of this fee is already earned: withdraw the student instead (a credit note).");
  await tx.update(feeInvoicesTable).set({ status: "void", voidReason: reason, voidedBy: user, voidedAt: new Date() }).where(eq(feeInvoicesTable.id, invoiceId));
  await tx.update(enrolmentsTable).set({ status: "cancelled", withdrawReason: `Fee invoice voided: ${reason}`, withdrawnBy: user }).where(eq(enrolmentsTable.id, f.enrolmentId));
}

// A credit note voided (admin): only when no refund was paid from the money it released; the allocations come back
export async function voidCreditNote(tx: any, noteId: number, reasonRaw: unknown, user: string) {
  // locked, so a second void at the same time waits and then finds it void (it must not put the allocations back twice)
  const [n] = await tx.select().from(feeCreditNotesTable).where(eq(feeCreditNotesTable.id, noteId)).for("update");
  if (!n) fail(404, "Credit note not found");
  if (n.status !== "active") fail(400, "This credit note is already void.");
  const reason = String(reasonRaw ?? "").trim().slice(0, 300);
  if (!reason) fail(400, "Give the reason for the void.");
  const rel = await tx.select().from(feeAllocationsTable).where(eq(feeAllocationsTable.releasedByNoteId, noteId));
  for (const r of rel.filter((a: any) => num(a.amount) < 0)) {
    const [rf] = await tx.select({ id: feeRefundsTable.id }).from(feeRefundsTable).where(and(eq(feeRefundsTable.receiptId, r.receiptId), eq(feeRefundsTable.status, "active")));
    if (rf) fail(400, "Money this note released has been refunded: void the refund first.");
  }
  for (const r of rel) await tx.insert(feeAllocationsTable).values({ receiptId: r.receiptId, feeInvoiceId: r.feeInvoiceId, amount: String(-num(r.amount)), releasedByNoteId: noteId, createdBy: user });
  await tx.update(feeCreditNotesTable).set({ status: "void", voidReason: reason, voidedBy: user, voidedAt: new Date() }).where(eq(feeCreditNotesTable.id, noteId));
  if (n.kind === "withdrawal" || n.kind === "cancel") {
    await tx.update(enrolmentsTable).set({ status: "admitted", withdrawnOn: null, withdrawReason: null, withdrawnBy: null }).where(eq(enrolmentsTable.id, n.enrolmentId));
  }
}

export async function completeAdmission(tx: any, enrolmentId: number, b: { certificateNo?: unknown; certificateDate?: unknown }, today: string, user: string) {
  const x = await load(tx, enrolmentId);
  if (x.e.status !== "admitted") fail(400, `This admission is ${x.e.status}.`);
  if (today < dayOf(x.b.endDate)) fail(400, `The batch ends on ${dayOf(x.b.endDate)}: mark it completed on or after that day.`);
  const cert = String(b.certificateNo ?? "").trim().slice(0, 40) || null;
  const certDate = typeof b.certificateDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(b.certificateDate) ? b.certificateDate : cert ? today : null;
  await tx.update(enrolmentsTable).set({ status: "completed", certificateNo: cert, certificateDate: certDate, completedBy: user, completedAt: new Date() }).where(eq(enrolmentsTable.id, enrolmentId));
}

// What a receipt still holds for its customer: money + TDS less every allocation (cafe and fee) less refunds
export async function receiptUnallocated(tx: any, receiptId: number) {
  const r = ((await tx.execute(sql`SELECT r.amount + r.tds_amount
      - COALESCE((SELECT sum(amount) FROM receipt_allocations WHERE receipt_id = r.id), 0)
      - COALESCE((SELECT sum(amount) FROM fee_allocations WHERE receipt_id = r.id), 0)
      - COALESCE((SELECT sum(amount) FROM fee_refunds WHERE receipt_id = r.id AND status = 'active'), 0) AS left, r.tds_amount, r.status, r.customer_id
    FROM customer_receipts r WHERE r.id = ${receiptId}`)) as any).rows[0];
  return r ? { left: round2(num(r.left)), tds: round2(num(r.tds_amount)), status: r.status as string, customerId: Number(r.customer_id) } : null;
}

// A refund (RF-) from one receipt's unallocated money (admin and accountant). Never from a receipt that carried TDS: its
// certificate counts the TDS for the whole receipt, so the accountant adjusts it with a JV.
export async function createRefund(tx: any, b: { receiptId?: unknown; amount?: unknown; paidVia?: unknown; bankAccount?: unknown; reference?: unknown; reason?: unknown }, today: string, user: string) {
  const receiptId = Number(b.receiptId);
  if (!Number.isInteger(receiptId) || receiptId <= 0) fail(400, "Choose the receipt the money is refunded from.");
  await tx.execute(sql`SELECT id FROM customer_receipts WHERE id = ${receiptId} FOR UPDATE`);
  const r = await receiptUnallocated(tx, receiptId);
  if (!r || r.status !== "active") fail(404, "Receipt not found");
  if (r!.tds > 0.004) fail(400, "This receipt carried TDS: its certificate counts the TDS for the whole receipt. The accountant adjusts it with a journal voucher.");
  const amount = round2(Number(b.amount));
  if (!(amount > 0)) fail(400, "The refund is above 0.");
  if (amount - r!.left >= 0.005) fail(400, `The refund is more than the receipt has unallocated (Rs. ${r!.left.toFixed(2)}).`);
  const paidVia = String(b.paidVia ?? "");
  if (!["drawer", "cheque", "online"].includes(paidVia)) fail(400, "Pay the refund from the drawer, by cheque or online.");
  const bankAccount = paidVia === "drawer" ? null : String(b.bankAccount ?? "");
  if (paidVia !== "drawer" && !["nabil", "hbl"].includes(bankAccount!)) fail(400, "Choose the bank that pays the refund (Nabil or HBL).");
  const reason = String(b.reason ?? "").trim().slice(0, 300);
  if (!reason) fail(400, "Give the reason for the refund.");
  const reference = String(b.reference ?? "").trim().slice(0, 80) || null;
  const when = new Date(`${today}T06:00:00Z`);
  const voucherNo = await nextVoucherNumber(tx, "RF", "RF", when);
  const cvNo = paidVia === "drawer" ? await nextVoucherNumber(tx, "CV", "CV", when) : null; // the drawer's own CV series
  const [row] = await tx.insert(feeRefundsTable).values({ voucherNo, receiptId, customerId: r!.customerId, refundDate: today, amount: String(amount), paidVia, bankAccount, reference, cvNo, reason, createdBy: user }).returning();
  return row;
}

export async function voidRefund(tx: any, id: number, reasonRaw: unknown, user: string) {
  const [f] = await tx.select().from(feeRefundsTable).where(eq(feeRefundsTable.id, id));
  if (!f) fail(404, "Refund not found");
  if (f.status !== "active") fail(400, "This refund is already void.");
  const reason = String(reasonRaw ?? "").trim().slice(0, 300);
  if (!reason) fail(400, "Give the reason for the void.");
  await tx.update(feeRefundsTable).set({ status: "void", voidReason: reason, voidedBy: user, voidedAt: new Date() }).where(eq(feeRefundsTable.id, id));
  return f;
}

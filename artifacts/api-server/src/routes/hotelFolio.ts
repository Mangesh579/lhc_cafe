// Step 10 H2a (docs/specs/step10-hotel.md v3, section 6.3): Sulimha's folio, charges, deposits and payments, refunds and kept
// deposits, invoices, credit notes by line, A4 prints with the reprint log, the guest statement and the charge list.
// No ledger row is written (H2b). LHC's drawer, invoices and VAT are never touched.
import { txAs } from "../lib/actor";
import { Router } from "express";
import type { Response } from "express";
import { db, hotelChargeItemsTable, hotelFolioLinesTable, hotelPaymentsTable, hotelInvoicesTable, hotelCreditNotesTable, hotelCreditNoteLinesTable, hotelInvoiceLinesTable,
  hotelChannelsTable, hotelReservationsTable, HOTEL_PAY_MODES } from "@workspace/db";
import { eq, asc, sql } from "drizzle-orm";
import { audit } from "../lib/audit";
import { logActivity, rs, qty as fmtQty, changes, type ChangeRow } from "../lib/activity";
import { bookingName } from "../lib/activityHotel";
const modeWords = (mode: unknown, bank?: unknown) => `${MODE_LABEL[String(mode)] ?? mode}${bank ? ` (${bank === "hbl" ? "HBL" : "Nabil"})` : ""}`;
import { authenticate, type AuthRequest } from "../middlewares/auth";
import { once, claimRequest } from "../lib/requestOnce";
import { mayReq } from "../lib/access";
import { nepalDay, addDays } from "../lib/ledgerData";
import { nextVoucherNumber } from "../lib/fiscal";
import { HotelError, uniqueViolation, resEvent } from "../lib/hotel";
import { folioOf, issueInvoice, invoiceView, prefetchInvoiceRate, createCreditNote, logPrint, lockRes, sulimha, r2, fmt, PLATFORM_MODES, vatOnDay, MODE_LABEL } from "../lib/hotelFolio";
import { owedLines, paymentState, refuseVoidOfSettled, recordOwedBy, syncOtaShare } from "../lib/hotelSettle";
import { invoicePdf, creditNotePdf, receiptPdf, statementPdf, type InvoicePay } from "../lib/hotelDocs";
import { issueCounterSale, refundCounterSale, counterPayments, counterSales } from "../lib/hotelCounter";

const router = Router();
const may = (req: AuthRequest, res: Response, action: string, msg: string) => { const ok = mayReq(req, "hotel_money", action); if (!ok) res.status(403).json({ error: msg }); return ok; };
const CREDIT = ["admin", "accountant"];                             // credit notes
const roleOf = (req: AuthRequest) => (req.user?.role as string | undefined) ?? "";
const userOf = (req: AuthRequest) => req.user?.username ?? "user";
const idOf = (raw: string | string[]) => parseInt(Array.isArray(raw) ? raw[0] : raw, 10);
const clean = (v: unknown, max: number): string | null => { const s = String(v ?? "").trim().slice(0, max); return s || null; };
const today = () => nepalDay(new Date());
const money = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? r2(n) : NaN; };

function can(req: AuthRequest, res: Response, roles: string[], msg = "Not allowed"): boolean {
  if (!roles.includes(roleOf(req))) { res.status(403).json({ error: msg }); return false; }
  return true;
}
async function run(res: Response, fn: () => Promise<unknown>, status = 200) {
  try { const out = await fn(); if (!res.headersSent) res.status(status).json(out); }
  catch (e: any) {
    if (e instanceof HotelError) { res.status(e.status).json({ error: e.message, ...e.extra }); return; }
    if (uniqueViolation(e)) { res.status(409).json({ error: "Someone else saved this at the same moment. Refresh and try again." }); return; }
    throw e;
  }
}
async function sendPdf(res: Response, fn: () => Promise<{ pdf: Buffer; name: string }>) {
  try {
    const { pdf, name } = await fn();
    res.setHeader("Content-Disposition", `inline; filename="${name.replace(/[^A-Za-z0-9._-]+/g, "_")}.pdf"`);
    res.setHeader("Access-Control-Expose-Headers", "Content-Disposition");
    res.setHeader("Cache-Control", "no-store");
    res.type("application/pdf").send(pdf);
  } catch (e: any) {
    if (e instanceof HotelError) { res.status(e.status).json({ error: e.message }); return; }
    if (uniqueViolation(e)) { res.status(409).json({ error: "Printed at the same moment by someone else. Try again." }); return; }
    throw e;
  }
}

// ── the folio ──
router.get("/hotel/reservations/:id/folio", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const f = await folioOf(db, idOf(req.params.id), { today: today() });
    // migration 044: who still owes the deferred part, and the payment state badge
    const owedBy = (await owedLines(db, today(), [f.reservationId])).map(o => ({ payerName: o.payerName, payerKind: o.payerKind, deferred: o.deferred, settled: o.settled, owed: o.owed, dueDay: o.dueDay, daysOverdue: o.daysOverdue, onAccount: o.onAccount }));
    return { ...f, owedBy, payState: paymentState(f, owedBy), settings: await sulimha(db) };
  });
});

// A charge (from the list or typed), or a discount (a supervisor, the accountant or the admin)
router.post("/hotel/reservations/:id/folio-lines", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const b = req.body ?? {}, kind = b.kind === "discount" ? "discount" : "charge";
  if (kind === "discount" && !may(req, res, "hotel_discount", "Your role cannot give a discount (Hotel: Discounts and reversing a folio line). Ask the admin.")) return;
  let lateAudit: Parameters<typeof audit>[0] | null = null; // written after the commit (audit_log is outside the transaction)
  await run(res, async () => { const out = await txAs(async (tx) => {
    const r = await lockRes(tx, idOf(req.params.id));
    if (!["confirmed", "checked_in", "checked_out"].includes(r.status)) throw new HotelError(400, "Charges go on a confirmed, in-house or checked-out booking.");
    let description = clean(b.description, 120), unit = b.unitAmount === undefined || b.unitAmount === "" ? NaN : money(b.unitAmount), includesVat = b.includesVat === true, itemId: number | null = null;
    if (b.chargeItemId) {
      const [item] = await tx.select().from(hotelChargeItemsTable).where(eq(hotelChargeItemsTable.id, Number(b.chargeItemId)));
      if (!item?.active) throw new HotelError(400, "That charge is not on the list.");
      itemId = item.id; description = description ?? item.name; includesVat = item.includesVat;
      if (!Number.isFinite(unit)) unit = Number(item.amount);
    }
    const qty = b.quantity === undefined || b.quantity === "" ? 1 : money(b.quantity);
    if (!description) throw new HotelError(400, "Describe the charge.");
    if (!(unit > 0 && unit <= 10000000)) throw new HotelError(400, "Enter the amount (more than 0).");
    if (!(qty > 0 && qty <= 1000)) throw new HotelError(400, "Enter the quantity (more than 0).");
    const amount = r2(unit * qty) * (kind === "discount" ? -1 : 1);
    // owner, 2026-12-11: after check-out only the admin adds a charge or discount, with a reason (audited below)
    const late = r.status === "checked_out";
    if (late && !mayReq(req, "hotel_money", "late_charge")) throw new HotelError(403, "The guest has checked out. Your role cannot add a charge now (Hotel: Charges after check-out). Ask the admin.");
    const reason = kind === "discount" || late ? clean(b.reason, 300) : null;
    if (kind === "discount" && !reason) throw new HotelError(400, "Give the reason for the discount.");
    if (late && !reason) throw new HotelError(400, "The guest has checked out: give the reason for adding this charge.");
    const [line] = await tx.insert(hotelFolioLinesTable).values({ reservationId: r.id, day: today(), kind, chargeItemId: itemId, description, quantity: String(qty), unitAmount: String(unit), amount: String(amount), includesVat, reason, createdBy: userOf(req) }).returning();
    await resEvent(tx, r.id, kind === "discount" ? "discount" : "charge", { description, amount, ...(late ? { afterCheckOut: true, reason } : {}) }, userOf(req));
    if (late) lateAudit = { username: userOf(req), action: "hotel charge after check-out", ref: `booking #${r.id}`, detail: `${description}: Rs. ${amount}. ${reason}`, ip: req.ip ?? null };
    logActivity(req, { what: `${kind === "discount" ? "Gave a discount" : "Added a charge"} on the bill of ${await bookingName(r.id, tx)}: ${qty === 1 ? "" : `${fmtQty(qty)} x `}${description} ${rs(Math.abs(amount))}${late ? ` after check-out (${reason})` : reason ? ` (${reason})` : ""}`, refType: "booking", refId: r.id });
    return { ...line, amount: Number(line.amount), quantity: Number(line.quantity), unitAmount: Number(line.unitAmount) };
  });
  if (lateAudit) await audit(lateAudit);
  return out; }, 201);
});

// A mistake on the folio is reversed by a new line (never edited or deleted), before it is invoiced
router.post("/hotel/folio-lines/:id/reverse", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!may(req, res, "hotel_discount", "Your role cannot reverse a charge (Hotel: Discounts and reversing a folio line). Ask the admin.")) return;
  const reason = clean(req.body?.reason, 300);
  await run(res, async () => txAs(async (tx) => {
    if (!reason) throw new HotelError(400, "Give the reason for the reversal.");
    const [line] = await tx.select().from(hotelFolioLinesTable).where(eq(hotelFolioLinesTable.id, idOf(req.params.id)));
    if (!line) throw new HotelError(404, "Charge not found.");
    await lockRes(tx, line.reservationId);
    if (line.reversesId != null) throw new HotelError(400, "That line is itself a reversal.");
    const [done] = await tx.select({ id: hotelFolioLinesTable.id }).from(hotelFolioLinesTable).where(eq(hotelFolioLinesTable.reversesId, line.id));
    if (done) throw new HotelError(400, "That charge is already reversed.");
    const f = await folioOf(tx, line.reservationId);
    if (f.lines.find((l: any) => l.id === line.id)?.invoiced) throw new HotelError(409, "That charge is invoiced. Ask the accountant or the admin for a credit note instead.");
    const amount = -Number(line.amount);
    const [rev] = await tx.insert(hotelFolioLinesTable).values({ reservationId: line.reservationId, day: today(), kind: "correction", description: `Reversal: ${line.description}`, quantity: line.quantity, unitAmount: line.unitAmount,
      amount: String(amount), includesVat: line.includesVat, reversesId: line.id, reason, createdBy: userOf(req) }).returning();
    await resEvent(tx, line.reservationId, "charge_reversed", { description: line.description, amount: Number(line.amount), reason }, userOf(req));
    logActivity(req, { page: "hotel_money", action: "change", what: `Reversed ${line.description} of ${rs(Math.abs(Number(line.amount)))} on the bill of ${await bookingName(line.reservationId, tx)}: ${reason}`, refType: "booking", refId: line.reservationId });
    return { ...rev, amount };
  }), 201);
});

// ── money in ──
// A deposit or a payment. OTA collect / agency credit: the platform's share, owed by that channel (no receipt number).
router.post("/hotel/reservations/:id/payments", authenticate, once("hotel_payment"), async (req: AuthRequest, res: Response): Promise<void> => {
  const b = req.body ?? {};
  await run(res, async () => txAs(async (tx) => {
    await claimRequest(tx, req);
    const r = await lockRes(tx, idOf(req.params.id));
    const kind = b.kind === "deposit" ? "deposit" : "payment";
    if (!["confirmed", "checked_in", "checked_out"].includes(r.status)) throw new HotelError(400, "Payments go on a confirmed, in-house or checked-out booking.");
    const mode = String(b.mode ?? "");
    if (!(HOTEL_PAY_MODES as readonly string[]).includes(mode)) throw new HotelError(400, "Choose how it was paid.");
    const bank = mode === "bank_transfer" ? (b.bank === "nabil" || b.bank === "hbl" ? b.bank : null) : null;
    if (mode === "bank_transfer" && !bank) throw new HotelError(400, "Choose the bank that received the transfer: Nabil or HBL.");
    let channelId: number | null = null;
    if (PLATFORM_MODES.includes(mode)) {
      const [ch] = await tx.select().from(hotelChannelsTable).where(eq(hotelChannelsTable.id, r.channelId));
      const want = mode === "ota_collect" ? "ota" : "agency";
      if (ch?.kind !== want) throw new HotelError(400, mode === "ota_collect" ? "OTA collect is only for a booking made through an OTA." : "Agency credit is only for a booking made through an agency.");
      // owner, 2026-12-08: never both the OTA and the hotel collecting; change who collects on the booking first
      if (r.collectModel !== "ota_collects") throw new HotelError(400, `On this booking the hotel collects. Change "Who collects" to the ${want === "ota" ? "OTA" : "agency"} first.`);
      channelId = ch.id;
    }
    const amount = money(b.amount);
    if (!(amount > 0 && amount <= 10000000)) throw new HotelError(400, "Enter the amount in rupees (more than 0).");
    if (kind === "payment") {
      const f = await folioOf(tx, r.id, { today: today() });
      if (amount > f.balance + 0.005) throw new HotelError(400, `That is more than the guest owes (Rs. ${fmt(Math.max(0, f.balance))}). Take it as a deposit, or check the amount.`);
    }
    const usd = b.usdAmount === undefined || b.usdAmount === null || b.usdAmount === "" ? null : money(b.usdAmount);
    if (usd != null && !(usd > 0)) throw new HotelError(400, "Enter the US dollars received, or leave it empty.");
    const receiptNo = PLATFORM_MODES.includes(mode) ? null : await nextVoucherNumber(tx, "SDRC", "SD-RC", new Date());
    const [p] = await tx.insert(hotelPaymentsTable).values({ receiptNo, reservationId: r.id, kind, mode, bank, channelId, day: today(), amount: String(amount), usdAmount: usd == null ? null : String(usd),
      reference: clean(b.reference, 80), createdBy: userOf(req) }).returning();
    await resEvent(tx, r.id, kind, { amount, mode, ...(bank ? { bank } : {}), ...(receiptNo ? { receiptNo } : {}) }, userOf(req));
    logActivity(req, { what: PLATFORM_MODES.includes(mode) ? `Recorded ${rs(amount)} as owed by the ${mode === "ota_collect" ? "OTA" : "agency"} for ${await bookingName(r.id, tx)}`
      : `Took a ${kind} of ${rs(amount)}${usd != null ? ` (USD ${usd})` : ""} by ${modeWords(mode, bank)} for ${await bookingName(r.id, tx)}, receipt ${receiptNo}`, refType: "booking", refId: r.id });
    return { ...p, amount };
  }), 201);
});

// Owner, 2026-12-08: the balance due at check-out recorded as owed by a company, agency or other payer (the admin)
router.post("/hotel/reservations/:id/owed-by", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!may(req, res, "owed_by", "Your role cannot record who owes the balance (Hotel: Record who owes the balance). Ask the admin.")) return;
  await run(res, async () => txAs(async (tx) => { const out = await recordOwedBy(tx, idOf(req.params.id), req.body ?? {}, userOf(req), today());
    logActivity(req, { page: "hotel_money", action: "change", what: `Recorded the balance of ${await bookingName(idOf(req.params.id), tx)} as owed by ${clean(req.body?.payerName, 120) ?? "a payer"}${req.body?.reason ? `: ${clean(req.body.reason, 300)}` : ""}`, refType: "booking", refId: idOf(req.params.id) });
    return out; }), 201);
});

// ── money out: a refund (any booking with money left over), or a deposit kept on a cancelled booking or a no-show ──
async function outflow(req: AuthRequest, res: Response, kind: "refund" | "forfeit") {
  const b = req.body ?? {}, reason = clean(b.reason, 300);
  await run(res, async () => txAs(async (tx) => {
    await claimRequest(tx, req);
    const r = await lockRes(tx, idOf(req.params.id));
    if (!reason) throw new HotelError(400, kind === "refund" ? "Give the reason for the refund." : "Give the reason for keeping the deposit.");
    if (kind === "forfeit" && !["cancelled", "no_show"].includes(r.status)) throw new HotelError(400, "A deposit is kept only on a cancelled booking or a no-show.");
    const amount = money(b.amount);
    if (!(amount > 0)) throw new HotelError(400, "Enter the amount.");
    const f = await folioOf(tx, r.id, { today: today() });
    if (amount > f.held + 0.005) throw new HotelError(400, `Only Rs. ${fmt(f.held)} is held for this booking.`);
    let mode: string | null = null, bank: string | null = null;
    if (kind === "refund") {
      mode = String(b.mode ?? "");
      if (!["cash", "bank_transfer", "nabil_pos", "hbl_pos", "nabil_qr", "hbl_qr"].includes(mode)) throw new HotelError(400, "Choose how the money goes back: cash, bank transfer, or the card or QR it came on.");
      if (mode === "bank_transfer") { bank = b.bank === "nabil" || b.bank === "hbl" ? b.bank : null; if (!bank) throw new HotelError(400, "Choose the bank the refund is paid from: Nabil or HBL."); }
    }
    const [p] = await tx.insert(hotelPaymentsTable).values({ reservationId: r.id, kind, mode, bank, day: today(), amount: String(amount), reference: clean(b.reference, 80), reason, createdBy: userOf(req) }).returning();
    await resEvent(tx, r.id, kind === "refund" ? "refund" : "deposit_kept", { amount, reason, ...(mode ? { mode } : {}) }, userOf(req));
    logActivity(req, { what: kind === "refund" ? `Refunded ${rs(amount)} by ${modeWords(mode, bank)} on ${await bookingName(r.id, tx)}: ${reason}` : `Kept the deposit of ${rs(amount)} on ${await bookingName(r.id, tx)}: ${reason}`, refType: "booking", refId: r.id });
    return { ...p, amount };
  }), 201);
}
router.post("/hotel/reservations/:id/refund", authenticate, once("hotel_refund"), async (req: AuthRequest, res: Response): Promise<void> => {
  await outflow(req, res, "refund");
});
// Owner, 2026-12-02: keeping a deposit (no-show, late cancel) is a manual choice by the admin or a supervisor, with a reason.
// It becomes income only in Sulimha's books (H2b).
router.post("/hotel/reservations/:id/forfeit", authenticate, once("hotel_forfeit"), async (req: AuthRequest, res: Response): Promise<void> => {
  await outflow(req, res, "forfeit");
});

router.post("/hotel/payments/:id/void", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!can(req, res, ["admin"], "Only the admin can void a payment.")) return;
  const reason = clean(req.body?.reason, 300);
  await run(res, async () => { const done = await txAs(async (tx) => {
    if (!reason) throw new HotelError(400, "Give the reason for voiding it.");
    const [p] = await tx.select().from(hotelPaymentsTable).where(eq(hotelPaymentsTable.id, idOf(req.params.id))).for("update");
    if (!p) throw new HotelError(404, "Payment not found.");
    if (p.status !== "active") throw new HotelError(400, "That payment is already void.");
    if (p.reservationId == null) throw new HotelError(400, "A counter sale's payment is not voided: issue a credit note on the sale (the money goes back with it).");
    await lockRes(tx, p.reservationId);
    await refuseVoidOfSettled(tx, p, today()); // migration 044: a settled platform share is voided with its settlement first
    await tx.update(hotelPaymentsTable).set({ status: "void", voidReason: reason, voidedBy: userOf(req), voidedAt: new Date() }).where(eq(hotelPaymentsTable.id, p.id));
    await resEvent(tx, p.reservationId, "payment_voided", { paymentId: p.id, receiptNo: p.receiptNo, amount: Number(p.amount), reason }, userOf(req));
    logActivity(req, { page: "hotel_money", action: "change", what: `Voided the ${p.kind} ${p.receiptNo ?? ""} of ${rs(p.amount)} on ${await bookingName(p.reservationId, tx)}: ${reason}`.replace(/  +/g, " "), refType: "booking", refId: p.reservationId });
    return p;
  });
  // F5 (owner, 2026-12-15): also in the insert-only audit_log, beside the booking event (written after the commit, as audit() is)
  await audit({ username: userOf(req), action: "hotel_payment_voided", ref: done.receiptNo ?? `payment#${done.id}`, detail: `booking #${done.reservationId}, Rs ${done.amount}: ${reason}`, ip: req.ip ?? null });
  return { success: true }; });
});

// What the invoice print shows under its total (owner, 2026-12-07): the booking's payments applied to its open invoices oldest
// first; of what is covered, the part a platform or payer still owes is "Owed by X"; the rest is "Paid".
export async function invoicePay(tx: any, inv: any): Promise<InvoicePay> {
  if (inv.reservationId == null) { // a counter sale: paid in full at the sale; the PDF is its receipt
    const ps = await counterPayments(tx, inv.id);
    const sum = (k: string) => r2(ps.filter(p => p.kind === k).reduce((t, p) => t + p.amount, 0));
    return { paid: r2(sum("payment") - sum("refund")), owedBy: [], balance: 0, received: ps.filter(p => p.kind === "payment").map(p => ({ label: p.label, amount: p.amount, reference: p.reference })), refunded: sum("refund"),
      modes: ps.filter(p => p.kind === "payment").map(p => p.mode) };
  }
  const f = await folioOf(tx, inv.reservationId, { today: today() });
  const [r] = await tx.select({ adults: hotelReservationsTable.adults, children: hotelReservationsTable.children }).from(hotelReservationsTable).where(eq(hotelReservationsTable.id, inv.reservationId));
  // a payer's owed share is spent once, on the invoices oldest first (the room invoice before the extras), never on each
  const owedPool = (await owedLines(tx, today(), [inv.reservationId])).filter(o => o.owed > 0.005).map(o => ({ payerName: o.payerName, owed: o.owed }));
  let pool = Math.max(0, f.paid), covered = 0, owedBy: { payerName: string; owed: number }[] = [];
  for (const i of [...f.invoices].sort((a: any, b: any) => a.id - b.id)) {
    const take = Math.min(Math.max(0, i.open), pool);
    pool = r2(pool - take);
    let left = take;
    const here = owedPool.map(o => { const owed = Math.min(o.owed, left); left = r2(left - owed); o.owed = r2(o.owed - owed); return { payerName: o.payerName, owed }; });
    if (i.id === inv.id) { covered = take; owedBy = here; break; }
  }
  const owedHere = r2(owedBy.reduce((t, o) => t + o.owed, 0));
  const guests = r ? `${r.adults} adult${r.adults === 1 ? "" : "s"}${r.children ? `, ${r.children} child${r.children === 1 ? "" : "ren"}` : ""}` : null;
  // Schedule 6 "Method of payment": the modes of the booking's live deposits and payments (payments are on the booking)
  const modes = (f.payments as any[]).filter(p => p.status === "active" && (p.kind === "deposit" || p.kind === "payment") && p.mode).map(p => p.mode);
  return { paid: r2(covered - owedHere), owedBy, balance: r2(Math.max(0, inv.open) - covered), guests, modes };
}

// ── invoices and credit notes ──
router.post("/hotel/reservations/:id/invoice", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    await prefetchInvoiceRate(db, idOf(req.params.id), today()); // any network call before the row lock (fix pack 2026-12-03)
    const id = await txAs(async (tx) => {
      const invId = await issueInvoice(tx, idOf(req.params.id), req.body ?? {}, userOf(req), today());
      const [inv] = await tx.select().from(hotelInvoicesTable).where(eq(hotelInvoicesTable.id, invId));
      await resEvent(tx, inv.reservationId!, "invoiced", { invoiceNo: inv.invoiceNo, total: Number(inv.total) }, userOf(req));
      await syncOtaShare(tx, inv.reservationId!, userOf(req), today()); // the OTA collects: its share of these nights is owed by it
      logActivity(req, { what: `Issued invoice ${inv.invoiceNo} of ${rs(inv.total)}${Number(inv.vat) ? ` (VAT ${rs(inv.vat)})` : ""} for ${await bookingName(inv.reservationId, tx)}`, refType: "hotel_invoice", refId: inv.id });
      return invId;
    });
    return invoiceView(db, id);
  });
});

router.get("/hotel/invoices/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, () => invoiceView(db, idOf(req.params.id)));
});

router.post("/hotel/invoices/:id/credit-notes", authenticate, once("hotel_credit_note"), async (req: AuthRequest, res: Response): Promise<void> => {
  if (!can(req, res, CREDIT, "Only the accountant or the admin can issue a credit note.")) return;
  await run(res, async () => txAs(async (tx) => {
    await claimRequest(tx, req);
    const note = await createCreditNote(tx, idOf(req.params.id), req.body ?? {}, userOf(req), today());
    const [inv] = await tx.select().from(hotelInvoicesTable).where(eq(hotelInvoicesTable.id, note.invoiceId));
    if (inv.reservationId == null) { // a counter sale: the credit is refunded at once (G1's rules for Sulimha's machines)
      const refund = await refundCounterSale(tx, inv.id, note, req.body ?? {}, userOf(req), today());
      logActivity(req, { page: "hotel_money", action: "add", what: `Issued credit note ${note.noteNo} of ${rs(note.total)} on counter sale ${inv.invoiceNo}, refunded at once: ${note.reason}`, refType: "hotel_invoice", refId: inv.id });
      return { ...note, net: Number(note.net), vat: Number(note.vat), total: Number(note.total), refund };
    }
    await resEvent(tx, inv.reservationId, "credit_note", { noteNo: note.noteNo, invoiceNo: inv.invoiceNo, total: Number(note.total), reason: note.reason }, userOf(req));
    logActivity(req, { page: "hotel_money", action: "add", what: `Issued credit note ${note.noteNo} of ${rs(note.total)} on invoice ${inv.invoiceNo} (${await bookingName(inv.reservationId, tx)}): ${note.reason}`, refType: "hotel_invoice", refId: inv.id });
    await syncOtaShare(tx, inv.reservationId, userOf(req), today(), true); // a credited night lowers the OTA's share
    return { ...note, net: Number(note.net), vat: Number(note.vat), total: Number(note.total) };
  }), 201);
});

// ── prints: the first is the original (copy 0); a reprint is the admin's, with a reason ──
// fix pack 2026-12-03: each print builds its PDF inside the transaction that logs it, so a PDF that fails to build rolls
// the print log back (the copy number is not used up)
router.post("/hotel/invoices/:id/print", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await sendPdf(res, async () => {
    const id = idOf(req.params.id);
    return txAs(async (tx) => {
      const [inv] = await tx.select({ id: hotelInvoicesTable.id }).from(hotelInvoicesTable).where(eq(hotelInvoicesTable.id, id)).for("update");
      if (!inv) throw new HotelError(404, "Invoice not found.");
      const copyNo = await logPrint(tx, "invoice", id, roleOf(req), userOf(req), clean(req.body?.reason, 300));
      const view = await invoiceView(tx, id);
      logActivity(req, { what: `${copyNo ? `Reprinted invoice ${view.invoiceNo} (copy ${copyNo}${req.body?.reason ? `: ${clean(req.body.reason, 300)}` : ""})` : `Printed invoice ${view.invoiceNo}`}`, refType: "hotel_invoice", refId: id });
      return { pdf: await invoicePdf(view, copyNo, userOf(req), await invoicePay(tx, view)), name: view.invoiceNo };
    });
  });
});

router.post("/hotel/credit-notes/:id/print", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await sendPdf(res, async () => {
    const id = idOf(req.params.id);
    return txAs(async (tx) => {
      const [n] = await tx.select({ id: hotelCreditNotesTable.id }).from(hotelCreditNotesTable).where(eq(hotelCreditNotesTable.id, id)).for("update");
      if (!n) throw new HotelError(404, "Credit note not found.");
      const copyNo = await logPrint(tx, "credit_note", id, roleOf(req), userOf(req), clean(req.body?.reason, 300));
      const [note] = await tx.select().from(hotelCreditNotesTable).where(eq(hotelCreditNotesTable.id, id));
      const inv = await invoiceView(tx, note.invoiceId);
      const lines = (await tx.select({ c: hotelCreditNoteLinesTable, description: hotelInvoiceLinesTable.description, invoiced: hotelInvoiceLinesTable.amount }).from(hotelCreditNoteLinesTable)
        .innerJoin(hotelInvoiceLinesTable, eq(hotelInvoiceLinesTable.id, hotelCreditNoteLinesTable.invoiceLineId)).where(eq(hotelCreditNoteLinesTable.noteId, id)).orderBy(asc(hotelCreditNoteLinesTable.id)))
        .map(x => ({ description: x.description, invoiced: Number(x.invoiced), amount: Number(x.c.amount) }));
      logActivity(req, { what: `${copyNo ? `Reprinted credit note ${note.noteNo} (copy ${copyNo}${req.body?.reason ? `: ${clean(req.body.reason, 300)}` : ""})` : `Printed credit note ${note.noteNo}`}`, refType: "hotel_invoice", refId: note.invoiceId });
      return { pdf: await creditNotePdf(note, inv, lines, copyNo, userOf(req)), name: note.noteNo };
    });
  });
});

router.post("/hotel/payments/:id/print", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await sendPdf(res, async () => {
    const id = idOf(req.params.id);
    return txAs(async (tx) => {
      const [p] = await tx.select().from(hotelPaymentsTable).where(eq(hotelPaymentsTable.id, id)).for("update");
      if (!p) throw new HotelError(404, "Payment not found.");
      if (!p.receiptNo || p.reservationId == null) throw new HotelError(400, "Only a deposit or a payment received by Sulimha has a receipt (a counter sale's invoice is its receipt).");
      const copyNo = await logPrint(tx, "receipt", id, roleOf(req), userOf(req), clean(req.body?.reason, 300));
      const f = await folioOf(tx, p.reservationId);
      logActivity(req, { what: `${copyNo ? `Reprinted receipt ${p.receiptNo} (copy ${copyNo}${req.body?.reason ? `: ${clean(req.body.reason, 300)}` : ""})` : `Printed receipt ${p.receiptNo}`} of ${rs(p.amount)} for ${f.guestName ?? "a guest"}`, refType: "booking", refId: p.reservationId });
      return { pdf: await receiptPdf(p, await sulimha(tx), f.guestName ?? "Guest", f.room, copyNo, userOf(req)), name: p.receiptNo! };
    });
  });
});

// The guest statement: any time, as often as needed; every print is logged
router.post("/hotel/reservations/:id/statement", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await sendPdf(res, async () => {
    const id = idOf(req.params.id);
    return txAs(async (tx) => {
      await lockRes(tx, id);
      await logPrint(tx, "statement", id, roleOf(req), userOf(req), null);
      const f = await folioOf(tx, id, { today: today() });
      logActivity(req, { what: `Printed the guest statement of ${await bookingName(id, tx)}`, refType: "booking", refId: id });
      return { pdf: await statementPdf(f, await sulimha(tx), 0, userOf(req)), name: `Statement-${id}` };
    });
  });
});

// ── counter sales (owner, 2026-12-11; migration 051): an invoice without a booking, paid in full at the sale. Reception
// sells (and the admin); the accountant views. Credit notes and prints use the invoice routes above. ──
router.get("/hotel/counter-sales", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const day = (v: unknown, d: string) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : d);
  // ?days=N: the last N days to the server's today (the screen never trusts the browser's clock); or from/to
  const days = Math.min(Math.max(parseInt(String(req.query.days ?? ""), 10) || 0, 0), 366);
  const to = day(req.query.to, today()), from = days ? addDays(to, 1 - days) : day(req.query.from, to);
  await run(res, async () => ({ from, to, vatOn: vatOnDay(await sulimha(db), today()), sales: await counterSales(db, from, to) }));
});
router.get("/hotel/counter-sales/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const view = await invoiceView(db, idOf(req.params.id));
    if (view.reservationId != null) throw new HotelError(404, "That invoice is not a counter sale.");
    return { ...view, payments: await counterPayments(db, view.id) };
  });
});
router.post("/hotel/counter-sales", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const id = await txAs(async (tx) => issueCounterSale(tx, req.body ?? {}, userOf(req), today()));
    const view = await invoiceView(db, id), payments = await counterPayments(db, id);
    logActivity(req, { what: `Sold at the hotel counter: invoice ${view.invoiceNo} of ${rs(view.total)}${view.buyerName ? ` to ${view.buyerName}` : ""}, paid by ${payments.filter((p: any) => p.kind === "payment").map((p: any) => `${p.label} ${rs(p.amount)}`).join(", ")}`, refType: "hotel_invoice", refId: id });
    return { ...view, payments };
  }, 201);
});

// ── the charge list (admin) ──
router.get("/hotel/charge-items", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  res.json((await db.select().from(hotelChargeItemsTable).orderBy(asc(hotelChargeItemsTable.sortOrder), asc(hotelChargeItemsTable.name))).map(i => ({ ...i, amount: Number(i.amount) })));
});
router.post("/hotel/charge-items", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const b = req.body ?? {};
  await run(res, async () => {
    const name = clean(b.name, 80), amount = money(b.amount);
    if (!name) throw new HotelError(400, "Name the charge.");
    if (!(amount >= 0 && amount <= 10000000)) throw new HotelError(400, "Enter the usual amount (0 or more).");
    const [i] = await db.insert(hotelChargeItemsTable).values({ name, amount: String(amount), includesVat: b.includesVat === true, sortOrder: Number.isInteger(b.sortOrder) ? b.sortOrder : 0 }).returning();
    logActivity(req, { what: `Added hotel charge ${name}: ${rs(amount)} ${b.includesVat === true ? "including VAT" : "+ VAT"}`, refType: "charge_item", refId: i.id });
    return { ...i, amount };
  }, 201);
});
// Owner, 2026-12-11: extras get VAT on top. A one-time switch of every charge item still marked "includes VAT" to "+ VAT"
// (charge items only: room rates and nights keep VAT inside). The admin's; counts first (GET); refused once a tax invoice exists.
async function chargeItemsVatCounts(ex: any) {
  const rows = (q: any) => ((ex.execute(q)) as Promise<any>).then((r: any) => r.rows ?? r);
  const [{ n }] = await rows(sql`SELECT count(*)::int AS n FROM hotel_charge_items WHERE includes_vat`);
  const [ti] = await rows(sql`SELECT invoice_no FROM hotel_invoices WHERE kind = 'tax_invoice' ORDER BY id LIMIT 1`);
  return { chargeItems: Number(n), taxInvoice: (ti?.invoice_no as string) ?? null };
}
router.get("/hotel/charge-items-plus-vat", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => { if (!mayReq(req, "hotel_setup", "charge_vat_mark")) throw new HotelError(403, "Your role cannot do this (Hotel: Mark all charge items as + VAT)."); return chargeItemsVatCounts(db); });
});
router.post("/hotel/charge-items-plus-vat", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const n = await txAs(async (tx) => {
      await tx.execute(sql`LOCK TABLE hotel_invoices IN SHARE ROW EXCLUSIVE MODE`); // no tax invoice is issued half-way through
      const c = await chargeItemsVatCounts(tx);
      if (c.taxInvoice) throw new HotelError(409, `Sulimha has issued a tax invoice (${c.taxInvoice}): the charge items can no longer be switched all at once. Change them one by one.`);
      await tx.execute(sql`UPDATE hotel_charge_items SET includes_vat = false WHERE includes_vat`);
      return c.chargeItems;
    });
    await audit({ username: userOf(req), action: "hotel charge items set to + VAT", detail: `${n} charge item(s)`, ip: req.ip ?? null });
    logActivity(req, { what: `Marked all hotel charges as + VAT (${n} changed)` });
    return { chargeItems: n };
  });
});
router.patch("/hotel/charge-items/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const b = req.body ?? {}, set: Record<string, unknown> = {};
  await run(res, async () => {
    if (b.name !== undefined) { const n = clean(b.name, 80); if (!n) throw new HotelError(400, "Name the charge."); set.name = n; }
    if (b.amount !== undefined) { const a = money(b.amount); if (!(a >= 0)) throw new HotelError(400, "Enter the usual amount (0 or more)."); set.amount = String(a); }
    if (b.includesVat !== undefined) set.includesVat = b.includesVat === true;
    if (b.active !== undefined) set.active = b.active !== false;
    if (!Object.keys(set).length) throw new HotelError(400, "Nothing to change.");
    const [was] = await db.select().from(hotelChargeItemsTable).where(eq(hotelChargeItemsTable.id, idOf(req.params.id)));
    const [i] = await txAs(tx => tx.update(hotelChargeItemsTable).set(set).where(eq(hotelChargeItemsTable.id, idOf(req.params.id))).returning());
    if (!i) throw new HotelError(404, "Charge not found.");
    const ch = changes([["name", was?.name, i.name], ["amount", was?.amount, i.amount, rs], ["VAT", was?.includesVat ? "included" : "+ VAT", i.includesVat ? "included" : "+ VAT"], ["active", was?.active ? "yes" : "no", i.active ? "yes" : "no"]] as ChangeRow[]);
    logActivity(req, { what: `Changed hotel charge ${i.name}${ch ? `: ${ch}` : ""}`, refType: "charge_item", refId: i.id });
    return { ...i, amount: Number(i.amount) };
  });
});

export default router;

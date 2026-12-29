// Step 10 H2a: Sulimha Durbar's registers, separate from LHC's (its own PAN): the hotel sales register (every SD- and SD-TI-
// invoice and SD-CN- credit note), payments by mode, and deposits held. Figures as frozen on each document; no ledger.
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { bsLabel } from "../fiscal";
import { MODE_LABEL, OWED_MODES, heldOf } from "../hotelFolio";

const r2 = (n: number) => Math.round(n * 100) / 100 || 0;
const num = (v: unknown) => (v == null ? 0 : Number(v));
async function rows(q: any, ex: any = db): Promise<any[]> { const r = await ex.execute(q); return ((r as any).rows ?? r) as any[]; }

// Build 3 A3: bills by date, then number, with each credit note directly after its own invoice (then by its own date and
// number). A note whose invoice is outside the list sits at its own date, by its invoice's number.
export function billOrder<T>(list: T[], key: (r: T) => { day: string; no: string; against: string | null }): T[] {
  const inv = new Map<string, string>();
  for (const r of list) { const k = key(r); if (!k.against) inv.set(k.no, k.day); }
  const sortKey = (r: T) => { const k = key(r); return k.against
    ? [inv.get(k.against) ?? k.day, k.against, "1", k.day, k.no] : [k.day, k.no, "0", "", ""]; };
  const cmp = (a: string[], b: string[]) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1; return 0; };
  return list.map(r => [sortKey(r), r] as const).sort((a, b) => cmp(a[0], b[0])).map(x => x[1]);
}

export async function hotelSalesRegister(from: string, to: string, ex: any = db) { // ex: a transaction reads through it (the VAT filing)
  const inv = await rows(sql`SELECT i.invoice_no, i.kind, i.reservation_id, i.invoice_date::text AS day, i.buyer_name, i.buyer_pan, i.channel_name, i.booking_ref, i.net, i.vat, i.total,
      COALESCE((SELECT -SUM(l.amount) FROM hotel_invoice_lines l WHERE l.invoice_id = i.id AND l.amount < 0), 0) AS discount
    FROM hotel_invoices i WHERE i.invoice_date BETWEEN ${from} AND ${to}`, ex);
  const notes = await rows(sql`SELECT n.note_no, n.kind, n.note_date::text AS day, n.net, n.vat, n.total, i.invoice_no, i.invoice_date::text AS inv_day, i.kind AS inv_kind, i.buyer_name, i.buyer_pan
    FROM hotel_credit_notes n JOIN hotel_invoices i ON i.id = n.invoice_id WHERE n.note_date BETWEEN ${from} AND ${to}`, ex);
  const lines: any[] = [];
  for (const i of inv) {
    const tax = i.kind === "tax_invoice";
    lines.push({ day: i.day, dayBs: bsLabel(i.day), billNo: i.invoice_no, ref: i.reservation_id == null ? "Counter sale" : i.channel_name ? `${i.channel_name}${i.booking_ref ? ` ${i.booking_ref}` : ""}` : null, party: i.buyer_name, pan: i.buyer_pan,
      total: num(i.total), nonTaxable: tax ? 0 : num(i.total), taxable: tax ? num(i.net) : 0, vat: tax ? num(i.vat) : 0, exports: 0, discount: r2(num(i.discount)), status: tax ? "tax invoice" : "invoice (before VAT)" });
  }
  for (const n of notes) {
    const tax = n.inv_kind === "tax_invoice";
    lines.push({ day: n.day, dayBs: bsLabel(n.day), billNo: n.note_no, ref: n.invoice_no, party: n.buyer_name, pan: n.buyer_pan,
      total: -num(n.total), nonTaxable: tax ? 0 : -num(n.total), taxable: tax ? -num(n.net) : 0, vat: tax ? -num(n.vat) : 0, exports: 0, discount: 0, status: n.kind === "cancel" ? "credit note (rest of the invoice)" : "credit note (part)", against: n.invoice_no, invoiceDay: n.inv_day });
  }
  // Build 17 part 3: Sulimha's paper tax invoices and credit notes (before the go-live date), source "paper"; a void stays with no amount
  const { paperLines } = await import("../sulimhaPaper");
  for (const p of await paperLines(ex, from, to)) {
    const sg = p.kind === "credit_note" ? -1 : 1, live = p.status === "active" ? sg : 0;
    lines.push({ day: p.day, dayBs: bsLabel(p.day), billNo: p.paperNo, ref: p.againstNo, party: p.buyerName, pan: p.buyerPan,
      total: r2(live * p.total), nonTaxable: r2(live * p.nonTaxable), taxable: r2(live * p.taxable), vat: r2(live * p.vat), exports: 0, discount: 0, source: "paper",
      status: `${p.kind === "credit_note" ? "paper credit note" : "paper tax invoice"}${p.status === "void" ? ` (void: ${p.voidReason ?? ""})` : ""}`, against: p.kind === "credit_note" ? p.againstNo : null });
  }
  const sorted = billOrder(lines, l => ({ day: l.day, no: l.billNo, against: l.against ?? null }));
  const totals = { total: 0, nonTaxable: 0, taxable: 0, vat: 0, exports: 0, discount: 0 };
  for (const l of lines) for (const k of Object.keys(totals) as (keyof typeof totals)[]) totals[k] = r2(totals[k] + l[k]);
  return { from, to, fromBs: bsLabel(from), toBs: bsLabel(to), count: sorted.length, lines: sorted.map(({ against, ...l }) => l), totals };
}

// Money in and out by day and mode; void lines shown, not counted. Two totals (fix pack 2026-12-03): what Sulimha received
// (receipts less refunds) and what the platforms owe (OTA collect, agency credit). Kept deposits are listed, in neither.
export async function hotelPayments(from: string, to: string) {
  const ps = await rows(sql`SELECT p.id, p.receipt_no, p.kind, p.mode, p.bank, p.day::text AS day, p.amount, p.reference, p.reason, p.status, p.void_reason, p.reservation_id, COALESCE(c.name, 'Counter sale ' || ci.invoice_no) AS guest, ch.name AS channel
    FROM hotel_payments p LEFT JOIN hotel_reservations r ON r.id = p.reservation_id LEFT JOIN hotel_invoices ci ON ci.id = p.invoice_id LEFT JOIN loyalty_customers c ON c.id = r.customer_id LEFT JOIN hotel_channels ch ON ch.id = p.channel_id
    WHERE p.day BETWEEN ${from} AND ${to} ORDER BY p.day, p.id`);
  const lines = ps.map(p => ({ day: p.day, dayBs: bsLabel(p.day), receiptNo: p.receipt_no, kind: p.kind, mode: p.mode ? `${MODE_LABEL[p.mode] ?? p.mode}${p.bank ? ` (${p.bank === "nabil" ? "Nabil" : "HBL"})` : ""}${p.channel ? `: ${p.channel}` : ""}` : "",
    guest: p.guest, reservationId: p.reservation_id, amount: (p.kind === "refund" || p.kind === "forfeit" ? -1 : 1) * num(p.amount), status: p.status === "void" ? `void: ${p.void_reason ?? ""}` : "", note: p.reason ?? p.reference ?? "",
    platform: OWED_MODES.includes(p.mode) }));
  // migration 044: money a platform or payer really paid (a settlement, into its bank) and commission paid to a platform
  const BANK: Record<string, string> = { nabil: "Nabil", hbl: "HBL", cash: "cash", third_party: "a third party's card" };
  const st = await rows(sql`SELECT s.id, s.day::text AS day, s.bank, s.received_as, s.amount_received, s.reference, s.status, s.void_reason, COALESCE(ch.name, s.payer_name) AS payer,
      s.settlement_no, s.currency, s.usd_amount, s.usd_rate, s.fx_difference
    FROM hotel_platform_settlements s LEFT JOIN hotel_channels ch ON ch.id = s.channel_id WHERE s.day BETWEEN ${from} AND ${to} ORDER BY s.day, s.id`);
  for (const x of st) lines.push({ day: x.day, dayBs: bsLabel(x.day), receiptNo: x.settlement_no ?? `Settlement #${x.id}`, kind: "settlement",
    mode: `Settlement from ${x.payer} (${BANK[x.bank] ?? x.bank}${x.received_as === "net" ? ", net of commission" : ""})${x.currency === "USD" ? `, US$ ${num(x.usd_amount)} at ${num(x.usd_rate)}` : ""}${num(x.fx_difference) ? `, exchange difference Rs. ${num(x.fx_difference).toFixed(2)}` : ""}`,
    guest: x.payer, reservationId: null as any, amount: num(x.amount_received), status: x.status === "void" ? `void: ${x.void_reason ?? ""}` : "", note: x.reference ?? "", platform: false });
  const kp = await rows(sql`SELECT k.id, k.paid_day::text AS day, k.paid_bank, k.paid_reference, COALESCE(k.paid_npr, k.amount) AS amount, k.reservation_id, k.status, ch.name AS channel,
      k.payment_no, k.paid_currency, k.paid_usd_amount, k.paid_usd_rate, k.paid_fx_difference
    FROM hotel_commissions k LEFT JOIN hotel_channels ch ON ch.id = k.channel_id WHERE k.mode = 'full_pay_bill_later' AND k.paid_day BETWEEN ${from} AND ${to} ORDER BY k.paid_day, k.id`);
  for (const k of kp) lines.push({ day: k.day, dayBs: bsLabel(k.day), receiptNo: k.payment_no ?? `Commission #${k.id}`, kind: "commission",
    mode: `Commission paid to ${k.channel} (${BANK[k.paid_bank] ?? k.paid_bank})${k.paid_currency === "USD" ? `, US$ ${num(k.paid_usd_amount)} at ${num(k.paid_usd_rate)}` : ""}${num(k.paid_fx_difference) ? `, exchange difference Rs. ${num(k.paid_fx_difference).toFixed(2)}` : ""}`,
    guest: k.channel, reservationId: k.reservation_id, amount: -num(k.amount), status: k.status === "void" ? "void" : "", note: k.paid_reference ?? "", platform: false });
  lines.sort((a, b) => a.day.localeCompare(b.day));
  const counted = lines.filter(l => !l.status && l.kind !== "forfeit" && l.kind !== "commission");
  const byMode = new Map<string, { amount: number; platform: boolean }>();
  for (const l of counted) byMode.set(l.mode, { amount: r2((byMode.get(l.mode)?.amount ?? 0) + l.amount), platform: l.platform });
  return { from, to, fromBs: bsLabel(from), toBs: bsLabel(to), count: lines.length, lines,
    byMode: [...byMode.entries()].map(([mode, x]) => ({ mode, ...x })).sort((a, b) => Number(a.platform) - Number(b.platform) || a.mode.localeCompare(b.mode)),
    receivedTotal: r2(counted.filter(l => !l.platform).reduce((t, l) => t + l.amount, 0)),
    platformTotal: r2(counted.filter(l => l.platform).reduce((t, l) => t + l.amount, 0)),
    keptTotal: r2(-lines.filter(l => !l.status && l.kind === "forfeit").reduce((t, l) => t + l.amount, 0)),
    commissionPaidTotal: r2(-lines.filter(l => !l.status && l.kind === "commission").reduce((t, l) => t + l.amount, 0)) };
}

// Deposits held today: money Sulimha received for a booking (never a platform's share) beyond what its invoices still ask
// for after the platform's share (deposits before check-in, a cancelled booking's deposit not yet refunded or kept)
export async function hotelDepositsHeld() {
  const rs = await rows(sql`SELECT r.id, r.status, r.arrival::text AS arrival, r.departure::text AS departure, c.name AS guest, t.name AS room,
      COALESCE((SELECT SUM(CASE WHEN p.kind IN ('deposit','payment') THEN p.amount ELSE -p.amount END) FROM hotel_payments p WHERE p.reservation_id = r.id AND p.status = 'active'
        AND (p.mode IS NULL OR p.mode NOT IN ('ota_collect','agency_credit','on_account'))), 0) AS paid,
      COALESCE((SELECT SUM(p.amount) FROM hotel_payments p WHERE p.reservation_id = r.id AND p.status = 'active' AND p.mode IN ('ota_collect','agency_credit','on_account')), 0) AS platform,
      COALESCE((SELECT SUM(i.total) FROM hotel_invoices i WHERE i.reservation_id = r.id), 0) - COALESCE((SELECT SUM(n.total) FROM hotel_credit_notes n JOIN hotel_invoices i ON i.id = n.invoice_id WHERE i.reservation_id = r.id), 0) AS invoiced
    FROM hotel_reservations r LEFT JOIN loyalty_customers c ON c.id = r.customer_id LEFT JOIN cafe_tables t ON t.id = r.table_id
    WHERE EXISTS (SELECT 1 FROM hotel_payments p WHERE p.reservation_id = r.id) ORDER BY r.arrival, r.id`);
  const lines = rs.map(r => ({ reservationId: r.id, status: r.status, guest: r.guest, room: r.room, arrival: r.arrival, departure: r.departure, paid: r2(num(r.paid)), platform: r2(num(r.platform)), invoiced: r2(num(r.invoiced)), held: heldOf(num(r.paid), num(r.platform), num(r.invoiced)) }))
    .filter(l => l.held > 0.005);
  return { count: lines.length, lines, total: r2(lines.reduce((t, l) => t + l.held, 0)) };
}

// Migration 044: what each platform or payer still owes, one line per booking, with days overdue (as at today)
export async function hotelReceivables() {
  const { nepalDay } = await import("../ledgerData");
  const { receivablesByPayer } = await import("../hotelSettle");
  const day = nepalDay(new Date());
  const r = await receivablesByPayer(db, day);
  return { ...r, dayBs: bsLabel(day), lines: r.groups.flatMap(g => g.lines.map(l => ({ ...l, dueBs: bsLabel(l.dueDay), departureBs: bsLabel(l.departure) }))) };
}

// Migration 044: commission lines by check-out month and platform (open, paid; void listed, not counted)
export async function hotelCommissions(status?: string) {
  const { nepalDay } = await import("../ledgerData");
  const { commissionList } = await import("../hotelSettle");
  const day = nepalDay(new Date());
  const r = await commissionList(db, day, status);
  return { ...r, dayBs: bsLabel(day), lines: r.lines.map(l => ({ ...l, dueBs: bsLabel(l.dueDay), paidBs: l.paidDay ? bsLabel(l.paidDay) : null })) };
}

// ── IRD Schedule 5: the master bill (migration 054's view ird_master_bill), Build 2 / B3 ──
// The 20 attribute names exactly as Schedule 5 has them, in its order; the view adds "Document" and "Against invoice".
export const MASTER_BILL_COLUMNS = ["Fiscal Year", "Bill_no", "Customer_name", "Customer_Pan", "Bill_Date", "Amount", "Discount", "Taxable_Amount", "Tax_Amount",
  "Total_Amount", "Sync with IRD", "IS_Bill_Printed", "Is_bill_Active", "Printed_Time", "Entered_By", "Printed_by", "Is_realtime", "Payment_Method",
  "VAT_Refund_Amount", "Transaction Id"] as const;
const MONEY_COLS = new Set(["Amount", "Discount", "Taxable_Amount", "Tax_Amount", "Total_Amount", "VAT_Refund_Amount"]);
export async function hotelMasterBill(from: string, to: string, fy?: string) {
  const raw = await rows(sql`SELECT m.*, m."Bill_Date"::text AS bill_day, to_char(m."Printed_Time", 'YYYY-MM-DD HH24:MI:SS') AS printed_text
    FROM ird_master_bill m WHERE m."Bill_Date" BETWEEN ${from} AND ${to} ${fy ? sql`AND m."Fiscal Year" = ${fy}` : sql``}
    ORDER BY m."Bill_Date", m."Bill_no"`);
  const list = billOrder(raw, r => ({ day: String(r.bill_day), no: String(r.Bill_no), against: r["Against invoice"] ?? null }));
  const years = (await rows(sql`SELECT DISTINCT "Fiscal Year" AS fy FROM ird_master_bill WHERE "Fiscal Year" IS NOT NULL ORDER BY 1 DESC`)).map(r => String(r.fy));
  const lines = list.map(r => {
    const o: Record<string, string | number | boolean | null> = {};
    for (const c of MASTER_BILL_COLUMNS) o[c] = MONEY_COLS.has(c) ? num(r[c]) : c === "Bill_Date" ? String(r.bill_day) : c === "Printed_Time" ? (r.printed_text ?? null) : (r[c] ?? null);
    return { ...o, billDateBs: bsLabel(String(r.bill_day)), document: String(r.Document), againstInvoice: r["Against invoice"] ?? null };
  });
  const sum = (doc: (d: string) => boolean) => {
    const ls = lines.filter(l => doc(l.document));
    return Object.fromEntries([...MONEY_COLS].map(c => [c, r2(ls.reduce((t, l: any) => t + l[c], 0))])) as Record<string, number>;
  };
  return { from, to, fromBs: bsLabel(from), toBs: bsLabel(to), fy: fy ?? null, years, lines, count: lines.length,
    totals: { bills: sum(d => d !== "Credit note"), creditNotes: sum(d => d === "Credit note") } };
}

// ── Procedure 6 ट: corrected and cancelled records (credit notes, payment voids, guest renames, channel changes) ──
// From Sulimha's audit trail (the insert-only logs and the documents' own who/when/why), filtered to the corrections.
export const CORRECTION_ACTIONS = ["credit note issued", "payment voided", "guest renamed", "booking channel changed"];
export async function hotelCorrections(from: string, to: string) {
  const { auditTrail } = await import("./irdRegisters");
  const t = await auditTrail(from, to, { book: "sulimha" });
  const lines = t.lines.filter(l => CORRECTION_ACTIONS.includes(l.action));
  return { ...t, lines, count: lines.length };
}

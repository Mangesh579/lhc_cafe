// Step 10 H2a: Sulimha Durbar's registers, separate from LHC's (its own PAN): the hotel sales register (every SD- and SD-TI-
// invoice and SD-CN- credit note), payments by mode, and deposits held. Figures as frozen on each document; no ledger.
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { bsLabel } from "../fiscal";
import { MODE_LABEL, PLATFORM_MODES, heldOf } from "../hotelFolio";

const r2 = (n: number) => Math.round(n * 100) / 100 || 0;
const num = (v: unknown) => (v == null ? 0 : Number(v));
async function rows(q: any): Promise<any[]> { const r = await db.execute(q); return ((r as any).rows ?? r) as any[]; }

export async function hotelSalesRegister(from: string, to: string) {
  const inv = await rows(sql`SELECT i.invoice_no, i.kind, i.invoice_date::text AS day, i.buyer_name, i.buyer_pan, i.channel_name, i.booking_ref, i.net, i.vat, i.total
    FROM hotel_invoices i WHERE i.invoice_date BETWEEN ${from} AND ${to}`);
  const notes = await rows(sql`SELECT n.note_no, n.kind, n.note_date::text AS day, n.net, n.vat, n.total, i.invoice_no, i.kind AS inv_kind, i.buyer_name, i.buyer_pan
    FROM hotel_credit_notes n JOIN hotel_invoices i ON i.id = n.invoice_id WHERE n.note_date BETWEEN ${from} AND ${to}`);
  const lines: any[] = [];
  for (const i of inv) {
    const tax = i.kind === "tax_invoice";
    lines.push({ day: i.day, dayBs: bsLabel(i.day), billNo: i.invoice_no, ref: i.channel_name ? `${i.channel_name}${i.booking_ref ? ` ${i.booking_ref}` : ""}` : null, party: i.buyer_name, pan: i.buyer_pan,
      total: num(i.total), nonTaxable: tax ? 0 : num(i.total), taxable: tax ? num(i.net) : 0, vat: tax ? num(i.vat) : 0, status: tax ? "tax invoice" : "invoice (before VAT)", order: 0 });
  }
  for (const n of notes) {
    const tax = n.inv_kind === "tax_invoice";
    lines.push({ day: n.day, dayBs: bsLabel(n.day), billNo: n.note_no, ref: n.invoice_no, party: n.buyer_name, pan: n.buyer_pan,
      total: -num(n.total), nonTaxable: tax ? 0 : -num(n.total), taxable: tax ? -num(n.net) : 0, vat: tax ? -num(n.vat) : 0, status: n.kind === "cancel" ? "credit note (rest of the invoice)" : "credit note (part)", order: 1 });
  }
  lines.sort((a, b) => a.day.localeCompare(b.day) || a.order - b.order || a.billNo.localeCompare(b.billNo));
  const totals = { total: 0, nonTaxable: 0, taxable: 0, vat: 0 };
  for (const l of lines) for (const k of Object.keys(totals) as (keyof typeof totals)[]) totals[k] = r2(totals[k] + l[k]);
  return { from, to, fromBs: bsLabel(from), toBs: bsLabel(to), count: lines.length, lines: lines.map(({ order, ...l }) => l), totals };
}

// Money in and out by day and mode; void lines shown, not counted. Two totals (fix pack 2026-12-03): what Sulimha received
// (receipts less refunds) and what the platforms owe (OTA collect, agency credit). Kept deposits are listed, in neither.
export async function hotelPayments(from: string, to: string) {
  const ps = await rows(sql`SELECT p.id, p.receipt_no, p.kind, p.mode, p.bank, p.day::text AS day, p.amount, p.reference, p.reason, p.status, p.void_reason, p.reservation_id, c.name AS guest, ch.name AS channel
    FROM hotel_payments p JOIN hotel_reservations r ON r.id = p.reservation_id LEFT JOIN loyalty_customers c ON c.id = r.customer_id LEFT JOIN hotel_channels ch ON ch.id = p.channel_id
    WHERE p.day BETWEEN ${from} AND ${to} ORDER BY p.day, p.id`);
  const lines = ps.map(p => ({ day: p.day, dayBs: bsLabel(p.day), receiptNo: p.receipt_no, kind: p.kind, mode: p.mode ? `${MODE_LABEL[p.mode] ?? p.mode}${p.bank ? ` (${p.bank === "nabil" ? "Nabil" : "HBL"})` : ""}${p.channel ? `: ${p.channel}` : ""}` : "",
    guest: p.guest, reservationId: p.reservation_id, amount: (p.kind === "refund" || p.kind === "forfeit" ? -1 : 1) * num(p.amount), status: p.status === "void" ? `void: ${p.void_reason ?? ""}` : "", note: p.reason ?? p.reference ?? "",
    platform: PLATFORM_MODES.includes(p.mode) }));
  const counted = lines.filter(l => !l.status && l.kind !== "forfeit");
  const byMode = new Map<string, { amount: number; platform: boolean }>();
  for (const l of counted) byMode.set(l.mode, { amount: r2((byMode.get(l.mode)?.amount ?? 0) + l.amount), platform: l.platform });
  return { from, to, fromBs: bsLabel(from), toBs: bsLabel(to), count: lines.length, lines,
    byMode: [...byMode.entries()].map(([mode, x]) => ({ mode, ...x })).sort((a, b) => Number(a.platform) - Number(b.platform) || a.mode.localeCompare(b.mode)),
    receivedTotal: r2(counted.filter(l => !l.platform).reduce((t, l) => t + l.amount, 0)),
    platformTotal: r2(counted.filter(l => l.platform).reduce((t, l) => t + l.amount, 0)),
    keptTotal: r2(-lines.filter(l => !l.status && l.kind === "forfeit").reduce((t, l) => t + l.amount, 0)) };
}

// Deposits held today: money Sulimha received for a booking (never a platform's share) beyond what its invoices still ask
// for after the platform's share (deposits before check-in, a cancelled booking's deposit not yet refunded or kept)
export async function hotelDepositsHeld() {
  const rs = await rows(sql`SELECT r.id, r.status, r.arrival::text AS arrival, r.departure::text AS departure, c.name AS guest, t.name AS room,
      COALESCE((SELECT SUM(CASE WHEN p.kind IN ('deposit','payment') THEN p.amount ELSE -p.amount END) FROM hotel_payments p WHERE p.reservation_id = r.id AND p.status = 'active'
        AND (p.mode IS NULL OR p.mode NOT IN ('ota_collect','agency_credit'))), 0) AS paid,
      COALESCE((SELECT SUM(p.amount) FROM hotel_payments p WHERE p.reservation_id = r.id AND p.status = 'active' AND p.mode IN ('ota_collect','agency_credit')), 0) AS platform,
      COALESCE((SELECT SUM(i.total) FROM hotel_invoices i WHERE i.reservation_id = r.id), 0) - COALESCE((SELECT SUM(n.total) FROM hotel_credit_notes n JOIN hotel_invoices i ON i.id = n.invoice_id WHERE i.reservation_id = r.id), 0) AS invoiced
    FROM hotel_reservations r LEFT JOIN loyalty_customers c ON c.id = r.customer_id LEFT JOIN cafe_tables t ON t.id = r.table_id
    WHERE EXISTS (SELECT 1 FROM hotel_payments p WHERE p.reservation_id = r.id) ORDER BY r.arrival, r.id`);
  const lines = rs.map(r => ({ reservationId: r.id, status: r.status, guest: r.guest, room: r.room, arrival: r.arrival, departure: r.departure, paid: r2(num(r.paid)), platform: r2(num(r.platform)), invoiced: r2(num(r.invoiced)), held: heldOf(num(r.paid), num(r.platform), num(r.invoiced)) }))
    .filter(l => l.held > 0.005);
  return { count: lines.length, lines, total: r2(lines.reduce((t, l) => t + l.held, 0)) };
}

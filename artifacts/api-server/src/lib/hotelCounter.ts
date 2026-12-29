// Counter sales (owner, 2026-12-11; migration 051): Sulimha sells souvenirs and other items to people who are not guests. A
// counter sale is an ordinary Sulimha invoice with no booking (reservation_id NULL): the same SD- / SD-TI- series, lines,
// credit notes, print log and sales register. It is paid in full at the sale by one or more hotel_payments rows that point at
// the invoice (invoice_id) on Sulimha's own modes; the invoice PDF is the receipt (no SD-RC- number). VAT works like the
// extras invoice: with Sulimha's VAT on, 13% is added on top (the default) or is already inside; with it off, nothing.
// A credit note refunds its total at once, G1's rules for Sulimha's machines (cash back in cash; a card or QR part on the
// machine while today's takings cover it, else by bank transfer from Nabil or HBL). Sulimha's book only; LHC is never touched.
import { sql } from "drizzle-orm";
import { hotelInvoicesTable, hotelInvoiceLinesTable, hotelPaymentsTable } from "@workspace/db";
import { HotelError } from "./hotel";
import { nextVoucherNumber } from "./fiscal";
import { sulimha, vatOnDay, vatSplit, r2, fmt, MODE_LABEL, isTestInvoice } from "./hotelFolio";
import { goLiveDate } from "./sulimhaPaper";
import { cardMethodOf, machineNetToday } from "./cardRefund";

export const COUNTER_MODES = ["cash", "nabil_pos", "hbl_pos", "nabil_qr", "hbl_qr"] as const;
const DEVICES = ["nabil_pos", "hbl_pos", "nabil_qr", "hbl_qr"];
const CAFE_MODE: Record<string, string> = { nabil_pos: "card_sulimha_nabil", hbl_pos: "card_sulimha_hbl" }; // the café's bills on the same machine
const txt = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
async function rows(ex: any, q: any): Promise<any[]> { const r = await ex.execute(q); return ((r as any).rows ?? r) as any[]; }

// The lines as the invoice stores them (amount = the line total with VAT), from what the desk typed. addVat = the sale's choice
export function counterLines(raw: unknown, addVat: boolean, vatOn: boolean) {
  const list = Array.isArray(raw) ? raw : [];
  if (!list.length) throw new HotelError(400, "Add at least one item: a description, the quantity and the price.");
  if (list.length > 50) throw new HotelError(400, "At most 50 lines on one sale.");
  return list.map((l: any, i: number) => {
    const description = txt(l?.description, 120), quantity = Number(l?.quantity), price = r2(Number(l?.unitPrice));
    if (!description) throw new HotelError(400, `Line ${i + 1}: enter what was sold.`);
    if (!(quantity > 0 && quantity <= 10000) || r2(quantity) !== quantity) throw new HotelError(400, `"${description}": enter the quantity (more than 0, at most 2 decimals).`);
    if (!(price > 0 && price <= 10000000)) throw new HotelError(400, `"${description}": enter the price in rupees (more than 0).`);
    // a quick item keeps its own + VAT mark (editable per line); a typed line follows the sale's choice
    const add = vatOn && (typeof l?.addVat === "boolean" ? l.addVat : addVat);
    return { description, quantity, includesVat: !add, ...vatSplit(r2(quantity * price), !add, vatOn) };
  });
}

// What was paid on each mode and refunded on it, for a counter sale (the left of a card or QR part is capped by what is left
// of the card and QR money as a whole, since a bank refund does not say which part it came from)
async function leftByMode(ex: any, invoiceId: number) {
  const ps = await rows(ex, sql`SELECT kind, mode, amount FROM hotel_payments WHERE invoice_id = ${invoiceId} AND status = 'active'`);
  const sum = (f: (p: any) => boolean) => r2(ps.filter(f).reduce((t, p) => t + Number(p.amount), 0));
  const cardLeft = r2(sum(p => p.kind === "payment" && DEVICES.includes(p.mode)) - sum(p => p.kind === "refund" && (DEVICES.includes(p.mode) || p.mode === "bank_transfer")));
  const left = new Map<string, number>();
  for (const m of COUNTER_MODES) {
    const own = r2(sum(p => p.kind === "payment" && p.mode === m) - sum(p => p.kind === "refund" && p.mode === m));
    if (own > 0.005) left.set(m, m === "cash" ? own : Math.min(own, cardLeft));
  }
  return left;
}

// Today's takings on one of Sulimha's machines less its machine refunds today (hotel money, and the café's bills on it)
async function sulimhaMachineToday(ex: any, mode: string, day: string) {
  const [h] = await rows(ex, sql`SELECT COALESCE(SUM(CASE WHEN kind IN ('deposit','payment') THEN amount ELSE -amount END), 0) AS n FROM hotel_payments
    WHERE mode = ${mode} AND kind IN ('deposit','payment','refund') AND status = 'active' AND day = ${day}`);
  return r2(Number(h?.n ?? 0) + (CAFE_MODE[mode] ? await machineNetToday(ex, CAFE_MODE[mode], day) : 0));
}

// ── the sale: checks first; the number is taken last, so a refusal never uses one ──
export async function issueCounterSale(tx: any, b: any, user: string, today: string) {
  const s = await sulimha(tx);
  if (!s.pan) throw new HotelError(400, "Enter Sulimha's PAN first (Hotel > Settings).");
  const vatOn = vatOnDay(s, today);
  if (vatOn && typeof b?.addVat !== "boolean") throw new HotelError(400, "Say whether 13% VAT is added on top of these prices or is already inside them.");
  const lines = counterLines(b?.lines, vatOn && b.addVat === true, vatOn);
  const total = r2(lines.reduce((t, l) => t + l.amount, 0)), vat = r2(lines.reduce((t, l) => t + l.vat, 0));
  const buyerName = txt(b?.buyerName, 120) || "Walk-in customer";
  const buyerPan = txt(b?.buyerPan, 20) || null;
  if (buyerPan && !/^\d{9}$/.test(buyerPan)) throw new HotelError(400, "The buyer's PAN has 9 digits (leave it empty for a buyer without one).");
  const buyerAddress = txt(b?.buyerAddress, 200) || null;
  const pays = (Array.isArray(b?.payments) ? b.payments : []).map((p: any) => ({ mode: String(p?.mode ?? ""), amount: r2(Number(p?.amount)), reference: txt(p?.reference, 80) || null }));
  if (!pays.length) throw new HotelError(400, "Add how it was paid: a counter sale is paid in full at the sale.");
  for (const p of pays) {
    if (!(COUNTER_MODES as readonly string[]).includes(p.mode)) throw new HotelError(400, "Choose how it was paid: cash, or Sulimha's Nabil or HBL card machine or QR.");
    if (!(p.amount > 0)) throw new HotelError(400, `Enter the amount paid by ${MODE_LABEL[p.mode]}.`);
  }
  const paid = r2(pays.reduce((t: number, p: any) => t + p.amount, 0));
  if (Math.abs(paid - total) > 0.005) throw new HotelError(400, `The payments add up to Rs. ${fmt(paid)}; the sale is Rs. ${fmt(total)}. A counter sale is paid in full at the sale.`, { total } as any);

  const invoiceNo = await nextVoucherNumber(tx, vatOn ? "SDTI" : "SD", vatOn ? "SD-TI" : "SD", new Date());
  const [inv] = await tx.insert(hotelInvoicesTable).values({
    invoiceNo, kind: vatOn ? "tax_invoice" : "invoice", reservationId: null, stayId: null, invoiceDate: today, buyerName, buyerPan, buyerAddress,
    sellerName: s.name, sellerAddress: s.address, sellerPan: s.pan, net: String(r2(total - vat)), vat: String(vat), total: String(total), createdBy: user,
  }).returning();
  await tx.insert(hotelInvoiceLinesTable).values(lines.map(l => ({ invoiceId: inv.id, kind: "charge", description: l.description, quantity: String(l.quantity), currency: "NPR",
    includesVat: l.includesVat, amount: String(l.amount), net: String(l.net), vat: String(l.vat) })));
  await tx.insert(hotelPaymentsTable).values(pays.map((p: any) => ({ reservationId: null, invoiceId: inv.id, kind: "payment", mode: p.mode, day: today, amount: String(p.amount), reference: p.reference, createdBy: user })));
  return inv.id as number;
}

// ── the refund a credit note on a counter sale makes (inside the credit note's transaction, after the note) ──
export async function refundCounterSale(tx: any, invoiceId: number, note: { noteNo: string; total: string | number; reason: string }, b: any, user: string, today: string) {
  const amount = r2(Number(note.total));
  const left = await leftByMode(tx, invoiceId);
  const mode = String(b?.refundMode ?? (left.size === 1 ? [...left.keys()][0] : ""));
  const label = MODE_LABEL[mode] ?? mode;
  if (!left.has(mode)) throw new HotelError(400, left.size ? `Choose which payment the money goes back to: ${[...left.keys()].map(m => MODE_LABEL[m]).join(" or ")}.` : "Nothing paid on this sale is left to refund.", { needsRefundMode: true, parts: [...left].map(([m, n]) => ({ mode: m, label: MODE_LABEL[m], left: n })) } as any);
  if (amount > left.get(mode)! + 0.005) throw new HotelError(400, `Only Rs. ${fmt(left.get(mode)!)} paid by ${label} is left to refund. Credit less, or refund the rest from another payment with a second credit note.`);
  let row = { mode, bank: null as string | null };
  if (mode !== "cash") {
    const how = cardMethodOf(b);
    if (!how) throw new HotelError(400, `Rs. ${fmt(amount)} goes back to ${label}. Say how: on the machine (or QR), or by bank transfer from Nabil or HBL.`, { needsRefundMethod: true } as any);
    if (how.method === "machine") {
      const net = await sulimhaMachineToday(tx, mode, today);
      if (amount > net + 0.005) throw new HotelError(400, `Today's takings on ${label} (Rs. ${fmt(net)}) do not cover the refund of Rs. ${fmt(amount)}: the machine refunds out of today's batch. Refund it by bank transfer instead.`);
    } else row = { mode: "bank_transfer", bank: how.bank };
  }
  await tx.insert(hotelPaymentsTable).values({ reservationId: null, invoiceId, kind: "refund", mode: row.mode, bank: row.bank, day: today, amount: String(amount), reference: note.noteNo, reason: note.reason, createdBy: user });
  return { mode: row.mode, bank: row.bank, amount };
}

// The payments and refunds of a counter sale, for the screen and the PDF
export async function counterPayments(ex: any, invoiceId: number) {
  return (await rows(ex, sql`SELECT id, kind, mode, bank, day::text AS day, amount, reference FROM hotel_payments WHERE invoice_id = ${invoiceId} AND status = 'active' ORDER BY id`))
    .map(p => ({ id: p.id, kind: p.kind, mode: p.mode, bank: p.bank, day: p.day, amount: Number(p.amount), reference: p.reference,
      label: `${MODE_LABEL[p.mode] ?? p.mode}${p.bank ? ` (${p.bank === "nabil" ? "Nabil" : "HBL"})` : ""}` }));
}

// The counter sales of a period, newest first
export async function counterSales(ex: any, from: string, to: string) {
  const inv = await rows(ex, sql`SELECT i.id, i.invoice_no, i.kind, i.invoice_date::text AS day, i.buyer_name, i.buyer_pan, i.net, i.vat, i.total, i.created_by,
      COALESCE((SELECT SUM(n.total) FROM hotel_credit_notes n WHERE n.invoice_id = i.id), 0) AS credited,
      (SELECT string_agg(l.description, ', ' ORDER BY l.id) FROM hotel_invoice_lines l WHERE l.invoice_id = i.id) AS items,
      (SELECT count(*)::int FROM hotel_print_log g WHERE g.doc_type = 'invoice' AND g.doc_id = i.id) AS prints
    FROM hotel_invoices i WHERE i.reservation_id IS NULL AND i.invoice_date BETWEEN ${from} AND ${to} ORDER BY i.id DESC`);
  const goLive = await goLiveDate(ex);
  return inv.map(i => ({ id: i.id, invoiceNo: i.invoice_no, kind: i.kind, day: i.day, test: isTestInvoice(i.day, goLive), buyerName: i.buyer_name, buyerPan: i.buyer_pan, items: i.items, net: Number(i.net), vat: Number(i.vat),
    total: Number(i.total), credited: Number(i.credited), prints: Number(i.prints), createdBy: i.created_by }));
}

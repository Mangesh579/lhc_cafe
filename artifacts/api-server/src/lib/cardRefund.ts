// G1 (owner, 2026-12-07; migration 049): a card or QR part of a bill that is cancelled or credited is refunded either
// on the machine (or QR) or by bank transfer from LHC's Nabil or HBL account. The drawer is never touched.
//   machine   the refund nets that machine's settlement of the refund day ("refunds to net"), so the fee is worked
//             out on what the bank really pays. Allowed only while today's takings on that machine cover it (a
//             terminal refunds out of its open batch); otherwise the refund goes by bank.
//   bank      the machine still pays the bill in full; LHC pays the guest from its bank.
// Postings (lib/postingRules.ts cardRefundEntry): cancel by machine none (the sale's reversal credits the machine's
// receivable); cancel by bank Dr receivable / Cr bank; credit Dr 4900 + its VAT share (2200) / Cr receivable or bank.
import { sql } from "drizzle-orm";
import { cardRefundsTable } from "@workspace/db";
import { machineOfMode } from "./settlementRules";
import { partsFor } from "./payments";

export const CARD_REFUND_MODES = ["card_nabil", "card_hbl", "nabil_qr", "card_sulimha_nabil", "card_sulimha_hbl"] as const;
export type CardMethod = { method: "machine" | "bank"; bank: "nabil" | "hbl" | null };
const MODE_LABEL: Record<string, string> = { card_nabil: "LHC Nabil POS", card_hbl: "LHC HBL POS", nabil_qr: "QR", card_sulimha_nabil: "Sulimha Nabil POS", card_sulimha_hbl: "Sulimha HBL POS" };
const round2 = (n: number) => Math.round(n * 100) / 100;
async function rows(ex: any, q: any): Promise<any[]> { const r = await ex.execute(q); return ((r as any).rows ?? r) as any[]; }
// when a bill was paid (as ledgerData's whenSql), and its Nepal day
const PAID_AT = sql.raw(`COALESCE(o.paid_at AT TIME ZONE 'UTC', o.backdated_at AT TIME ZONE 'UTC', o.created_at)`);
const PAID_DAY = sql.raw(`((COALESCE(o.paid_at AT TIME ZONE 'UTC', o.backdated_at AT TIME ZONE 'UTC', o.created_at)) AT TIME ZONE 'UTC' + interval '345 minutes')::date`);
const modeOf = (m: string) => (m === "qr" ? "nabil_qr" : m); // the old stored value for QR

export function cardMethodOf(body: any): CardMethod | null {
  if (body?.refundMethod === "machine") return { method: "machine", bank: null };
  if (body?.refundMethod === "bank" && (body?.refundBank === "nabil" || body?.refundBank === "hbl")) return { method: "bank", bank: body.refundBank };
  return null;
}

// Each card or QR part of a paid bill, less what was already refunded on it (by mode)
export async function cardLeftToRefund(ex: any, orderId: number): Promise<{ mode: string; label: string; paid: number; left: number }[]> {
  const [o] = await rows(ex, sql`SELECT id, payment_method, total_amount FROM orders WHERE id = ${orderId}`);
  if (!o) return [];
  const pay = await rows(ex, sql`SELECT mode, amount FROM order_payments WHERE order_id = ${orderId}`);
  const parts = partsFor({ paymentMethod: o.payment_method, totalAmount: o.total_amount } as any, pay.map(p => ({ mode: p.mode, amount: Number(p.amount) })) as any);
  const done = new Map((await rows(ex, sql`SELECT mode, SUM(amount) AS n FROM card_refunds WHERE order_id = ${orderId} GROUP BY mode`)).map(r => [r.mode, Number(r.n)]));
  const by = new Map<string, number>();
  for (const p of parts) { const m = modeOf(p.mode); if ((CARD_REFUND_MODES as readonly string[]).includes(m)) by.set(m, round2((by.get(m) ?? 0) + Number(p.amount))); }
  return [...by].map(([mode, paid]) => ({ mode, label: MODE_LABEL[mode] ?? mode, paid, left: round2(paid - (done.get(mode) ?? 0)) })).filter(x => x.left > 0.004);
}

// Today's takings on one payment mode's machine, less the machine refunds already made today
export async function machineNetToday(ex: any, mode: string, day: string): Promise<number> {
  const modes = mode === "nabil_qr" ? ["nabil_qr", "qr"] : [mode];
  const [t] = await rows(ex, sql`SELECT
      COALESCE((SELECT SUM(p.amount) FROM order_payments p JOIN orders o ON o.id = p.order_id
        WHERE p.mode IN (${sql.join(modes.map(m => sql`${m}`), sql`, `)}) AND o.payment_status IN ('paid','cancelled') AND NOT o.is_nc
          AND (o.payment_status = 'paid' OR EXISTS (SELECT 1 FROM card_refunds c WHERE c.order_id = o.id))
          AND ${PAID_DAY} = ${day}::date), 0)
    + COALESCE((SELECT SUM(r.amount) FROM customer_receipts r WHERE r.mode IN (${sql.join(modes.map(m => sql`${m}`), sql`, `)}) AND r.status = 'active' AND r.receipt_date = ${day}), 0)
    - COALESCE((SELECT SUM(c.amount) FROM card_refunds c WHERE c.mode = ${mode} AND c.method = 'machine' AND c.day = ${day}), 0) AS n`);
  return round2(Number(t?.n ?? 0));
}

// The refunds a cancel or credit makes on a bill's card and QR parts: checks first, nothing written.
// cancel: every card/QR part in full; credit: `amount` on one mode (`mode`, needed when the bill has several).
export async function planCardRefunds(ex: any, a: { orderId: number; kind: "cancel" | "credit"; day: string; method: CardMethod | null; amount?: number; mode?: string | null; paidToday: boolean }):
  Promise<{ error: string; needsRefundMethod?: boolean; parts?: any[] } | { refunds: { mode: string; amount: number }[] }> {
  const parts = await cardLeftToRefund(ex, a.orderId);
  if (!parts.length) return { refunds: [] };
  let refunds: { mode: string; amount: number }[];
  if (a.kind === "cancel") refunds = parts.map(p => ({ mode: p.mode, amount: p.left }));
  else {
    const p = a.mode ? parts.find(x => x.mode === a.mode) : parts.length === 1 ? parts[0] : null;
    if (!p) return { error: `This bill was paid on ${parts.map(x => x.label).join(" and ")}. Choose which one the refund goes back to.`, needsRefundMethod: true, parts };
    const amt = round2(Number(a.amount ?? 0));
    if (!(amt > 0)) return { error: "Enter the amount refunded." };
    if (amt > p.left + 0.004) return { error: `Only Rs. ${p.left.toFixed(2)} paid on ${p.label} is left to refund.` };
    refunds = [{ mode: p.mode, amount: amt }];
  }
  const total = round2(refunds.reduce((t, r) => t + r.amount, 0));
  if (!a.method) return { error: `Rs. ${total.toFixed(2)} of this bill was paid by card or QR. Say how it was refunded: on the card machine (or QR), or by bank transfer from Nabil or HBL.`, needsRefundMethod: true, parts };
  // a bill paid today and cancelled today on its machine is a void of the batch: always possible
  if (a.method.method === "machine" && !(a.kind === "cancel" && a.paidToday))
    for (const r of refunds) {
      const net = await machineNetToday(ex, r.mode, a.day);
      if (r.amount > net + 0.004) return { error: `Today's takings on ${MODE_LABEL[r.mode]} (Rs. ${net.toFixed(2)}) do not cover the refund of Rs. ${r.amount.toFixed(2)}: the machine refunds out of today's batch. Refund it by bank transfer instead.` };
    }
  return { refunds };
}

export async function recordCardRefunds(ex: any, a: { orderId: number; kind: "cancel" | "credit"; day: string; method: CardMethod; refunds: { mode: string; amount: number }[]; reason: string; user: string }) {
  if (!a.refunds.length) return [];
  return ex.insert(cardRefundsTable).values(a.refunds.map(r => ({ orderId: a.orderId, day: a.day, kind: a.kind, mode: r.mode, method: a.method.method, bankAccount: a.method.bank,
    amount: String(round2(r.amount)), reason: a.reason.slice(0, 300) || null, createdBy: a.user }))).returning();
}

// For Settlements and the ledger's machine check: bills paid in [from, to] that were cancelled with a card refund (the
// machine took their money that day), and the machine refunds dated in [from, to] (they net the refund day's settlement)
export async function machineAdjustments(ex: any, fromUtc: Date, toUtc: Date, fromDay: string, toDay: string) {
  const cancelled = await rows(ex, sql`SELECT o.* FROM orders o WHERE o.payment_status = 'cancelled' AND NOT o.is_nc
    AND EXISTS (SELECT 1 FROM card_refunds c WHERE c.order_id = o.id AND c.kind = 'cancel')
    AND ${PAID_AT} >= ${fromUtc} AND ${PAID_AT} <= ${toUtc}`);
  const pay = cancelled.length ? await rows(ex, sql`SELECT order_id, mode, amount FROM order_payments WHERE order_id IN (${sql.join(cancelled.map(o => sql`${o.id}`), sql`, `)})`) : [];
  const orders = cancelled.map(o => ({ ...o, paymentStatus: "paid", isNc: false, at: new Date(o.paid_at ?? o.backdated_at ?? o.created_at),
    parts: partsFor({ paymentMethod: o.payment_method, totalAmount: o.total_amount } as any, pay.filter(p => p.order_id === o.id).map(p => ({ mode: p.mode, amount: Number(p.amount) })) as any) }));
  const refunds = (await rows(ex, sql`SELECT day::text AS day, mode, amount FROM card_refunds WHERE method = 'machine' AND day BETWEEN ${fromDay} AND ${toDay}`))
    .map(r => ({ day: String(r.day).slice(0, 10), mode: r.mode, amount: Number(r.amount) }));
  return { orders, refunds };
}
export const machineOfRefund = (mode: string) => machineOfMode(mode);

// Sales per machine and Nepal day between two days, net of machine refunds: the one source for Settlements, the
// ledger's unsettled-machine check and the owner's view
export async function machineCellsBetween(fromDay: string, toDay: string) {
  const { db } = await import("@workspace/db");
  const { paidOrdersBetween, receiptsBetween, dayRangeUtc } = await import("./ledgerData");
  const { salesByMachineDay } = await import("./settlementRules");
  const from = dayRangeUtc(fromDay).from, to = dayRangeUtc(toDay).to;
  const adj = await machineAdjustments(db, from, to, fromDay, toDay);
  return salesByMachineDay([...(await paidOrdersBetween(from, to)), ...(adj.orders as any[])], await receiptsBetween(fromDay, toDay), adj.refunds);
}

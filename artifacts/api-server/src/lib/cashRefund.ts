// D1 (owner, rehearsal 1, 2026-12-07): cancelling or crediting a paid bill that was paid (partly) in cash asks where the
// refund came from: today's drawer, or the owner's pocket. It is recorded on today's drawer as a movement, so the drawer
// and the ledger's cash (1100) stay equal. Each kind says what it does to the drawer and what it posts:
//   refund           drawer -X    cancel: nothing (the sale's reversal credits 1100)   credit: Dr 4900 (+2200) / Cr 1100
//   refund_noted     drawer  0    a bill paid TODAY cancelled, refunded from the drawer: the sale already left today's
//                                 expected cash; recorded for the trail only, posts nothing
//   refund_owner     drawer  0    cancel: Dr 1100 / Cr 3000 (the reversal's cash is put back)   credit: Dr 4900 (+2200) / Cr 3000
//   refund_owner_in  drawer +X    a bill paid TODAY cancelled, the owner refunded the guest: the guest's cash stays in the
//                                 drawer though the sale is gone; Dr 1100 / Cr 3000
// A credit's movement carries account 4900; a cancel's carries none. The reference is "order:<id>".
import { sql } from "drizzle-orm";
import { cashMovementsTable } from "@workspace/db";

export type RefundFrom = "drawer" | "owner";
export const REFUND_KINDS = ["refund", "refund_noted", "refund_owner", "refund_owner_in"] as const;
const round2 = (n: number) => Math.round(n * 100) / 100;
async function rows(ex: any, q: any): Promise<any[]> { const r = await ex.execute(q); return ((r as any).rows ?? r) as any[]; }

export function refundFromOf(v: unknown): RefundFrom | null { return v === "drawer" || v === "owner" ? v : null; }

// what a refund does to the drawer (the sign of its effect on the expected cash)
export function drawerEffect(kind: string, amount: number): number {
  return kind === "refund" ? -amount : kind === "refund_owner_in" ? amount : 0;
}

export function refundKind(mode: "cancel" | "credit", from: RefundFrom, paidToday: boolean): string {
  if (mode === "credit") return from === "drawer" ? "refund" : "refund_owner";
  if (from === "drawer") return paidToday ? "refund_noted" : "refund";
  return paidToday ? "refund_owner_in" : "refund_owner";
}

// the cash part of a paid bill (its cash payment rows; an old bill with no rows: its total when it was paid in cash),
// less the cash already refunded on it by credits
export async function cashLeftToRefund(ex: any, orderId: number): Promise<{ cash: number; refunded: number; left: number }> {
  const [o] = await rows(ex, sql`SELECT o.payment_method, o.total_amount,
      (SELECT COALESCE(SUM(p.amount), 0) FROM order_payments p WHERE p.order_id = o.id AND p.mode = 'cash') AS cash_rows,
      (SELECT count(*) FROM order_payments p WHERE p.order_id = o.id) AS n_rows,
      (SELECT COALESCE(SUM(m.amount), 0) FROM cash_movements m WHERE m.status = 'active' AND m.reference = ${`order:${orderId}`} AND m.account_code = '4900') AS refunded
    FROM orders o WHERE o.id = ${orderId}`);
  if (!o) return { cash: 0, refunded: 0, left: 0 };
  const cash = Number(o.n_rows) > 0 ? round2(Number(o.cash_rows)) : o.payment_method === "cash" ? round2(Number(o.total_amount)) : 0;
  const refunded = round2(Number(o.refunded));
  return { cash, refunded, left: round2(cash - refunded) };
}

// today's drawer must be open to record a refund on it
export async function drawerOpenError(ex: any, day: string): Promise<string | null> {
  const [d] = await rows(ex, sql`SELECT status FROM cash_days WHERE day = ${day}`);
  if (!d) return `Open today's cash drawer (${day}) first: the refund is recorded on it.`;
  if (d.status !== "open") return `Today's cash drawer (${day}) is closed. Ask the admin to reopen it, or record the refund tomorrow.`;
  return null;
}

export async function recordRefund(ex: any, r: { day: string; orderId: number; invoice: string | null; mode: "cancel" | "credit"; from: RefundFrom; paidToday: boolean; amount: number; reason: string; user: string }) {
  const kind = refundKind(r.mode, r.from, r.paidToday);
  const bill = r.invoice ?? `order #${r.orderId}`;
  const [m] = await ex.insert(cashMovementsTable).values({
    day: r.day, kind, amount: String(round2(r.amount)), reference: `order:${r.orderId}`, accountCode: r.mode === "credit" ? "4900" : null,
    description: `${r.mode === "cancel" ? "Bill cancelled" : "Bill credited"}: ${bill}, refunded from ${r.from === "drawer" ? "the drawer" : "the owner's pocket"}. ${r.reason}`.slice(0, 500),
    createdBy: r.user,
  }).returning();
  return m;
}

// Migration 086 (owner's brief 2027-01-02): a payment's method corrected after the payment, from the Order Log. One payment
// (one part of a split) moves between cash, QR and the card machines; its amount never changes. Drawer, settlements, sales by
// method and the posting all read order_payments, so the row's mode is changed in place and payment_method_changes keeps what
// it was. A day already posted is put right by the next posting (reversal and a new entry: glPosting.ts, late changes).
import { sql, and, eq, inArray, type SQL } from "drizzle-orm";
import { db, ordersTable, orderPaymentsTable, paymentMethodChangesTable, settlementsTable, cashDaysTable, creditNotesTable, cardRefundsTable, orderCorrectionsTable, cashMovementsTable } from "@workspace/db";
import { PAYMENT_MODES, MODE_LABEL, modeOf, partsFor, round2 } from "./payments";
import { machineOfMode } from "./settlementRules";
import { lockStatusOf, orderDay } from "./periodLock";
import { nepalDay } from "./ledgerData";
import { bsLabel } from "./fiscal";
import { choicesOn } from "./accountingChoices";
import { vatFiledMonth } from "./billCorrections";

type Ex = any;
export const MONEY_METHODS = PAYMENT_MODES.filter(m => m !== "credit");
const nameOf = (m: string) => MODE_LABEL[m] ?? m;
const SULIMHA_DEVICE: Record<string, string> = { card_sulimha_nabil: "nabil_pos", card_sulimha_hbl: "hbl_pos" };

export class MethodRefused extends Error { constructor(public status: number, message: string) { super(message); } }

// A change, a settlement and a drawer close never overlap: each takes this lock in its transaction. A settlement and a close
// add up first, so they also compare the last change before and after.
export const METHOD_CHANGED_MSG = "A payment method was changed a moment ago, so the totals may be different. Reload and check before you save.";
export const lockMethodChanges = (tx: Ex) => tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('payment-method'))`);
export async function lastMethodChange(ex: Ex): Promise<number> {
  const [r] = await ex.select({ n: sql<number>`COALESCE(MAX(${paymentMethodChangesTable.id}), 0)` }).from(paymentMethodChangesTable);
  return Number(r.n);
}
// SQL: the mode order_payments row p had at a moment (a UTC timestamp): the first later change still names it
export const methodWhen = (at: SQL) => sql`COALESCE((SELECT c.old_method FROM payment_method_changes c WHERE c.payment_id = p.id AND c.changed_at > (${at} AT TIME ZONE 'UTC') ORDER BY c.id LIMIT 1), p.mode)`;

export type MethodChange = { id: number; paymentId: number; oldMethod: string; newMethod: string; amount: number; taxInvoice: boolean; reason: string; changedBy: string; changedAt: Date };
export async function changesByOrder(ids: number[]): Promise<Map<number, MethodChange[]>> {
  const out = new Map<number, MethodChange[]>();
  if (!ids.length) return out;
  for (const c of await db.select().from(paymentMethodChangesTable).where(inArray(paymentMethodChangesTable.orderId, ids)).orderBy(paymentMethodChangesTable.id)) {
    const { orderId, requestId: _r, ...rest } = c;
    out.set(orderId, [...(out.get(orderId) ?? []), { ...rest, amount: round2(Number(c.amount)) }]);
  }
  return out;
}

const isTaxInvoice = (o: typeof ordersTable.$inferSelect) => !!o.taxInvoiceNo || Number(o.vatAmount ?? 0) > 0;
// A tax invoice (owner, 2027-01-02, release-3): refused, unless the admin switched on "Allow payment method correction on tax
// invoices" (Settings > Accountant's choices). Then the admin, and no other role, corrects the payment record only, until the
// invoice is in a filed VAT return. Nothing of the invoice itself is ever written here.
async function taxInvoiceBlocked(ex: Ex, o: typeof ordersTable.$inferSelect, admin: boolean): Promise<string | null> {
  const no = o.taxInvoiceNo ? ` (${o.taxInvoiceNo})` : "";
  if ((await choicesOn(undefined, ex)).taxInvoiceMethodCorrection !== "on") return `This bill is a tax invoice${no}, so its payment method cannot be changed. Use a credit note.`;
  if (!admin) return `This bill is a tax invoice${no}. Only the admin corrects its payment record.`;
  const filed = await vatFiledMonth(ex, o.taxInvoiceAt ? nepalDay(o.taxInvoiceAt) : orderDay(o)); // the day the VAT return takes it on (salesBook)
  return filed ? `This tax invoice${no} is in the VAT return of ${filed}, which is already filed with IRD, so its payment record cannot be changed.` : null;
}

// Why no payment of this bill can be changed, or null
async function billBlocked(ex: Ex, o: typeof ordersTable.$inferSelect, admin: boolean): Promise<string | null> {
  if (o.paymentStatus === "cancelled" || o.orderStatus === "cancelled") return "This bill is cancelled, so its payment method cannot be changed.";
  if (o.paymentStatus === "converted") return "This monthly-account bill was converted into credit invoices and is closed.";
  if (o.paymentStatus !== "paid") return "This bill is not paid yet. Choose the payment method when it is paid.";
  if (o.isNc) return "A complimentary bill has no payment, so there is no method to change.";
  if (o.stayCharge) return "This bill was charged to a hotel room, so it is money owed. It cannot be changed here.";
  const tax = isTaxInvoice(o) ? await taxInvoiceBlocked(ex, o, admin) : null;
  if (tax) return tax;
  const any = async (t: any, where: any) => (await ex.select({ id: t.id }).from(t).where(where).limit(1)).length > 0;
  if (await any(creditNotesTable, and(eq(creditNotesTable.orderId, o.id), eq(creditNotesTable.status, "active")))
    || await any(cardRefundsTable, eq(cardRefundsTable.orderId, o.id))
    || await any(orderCorrectionsTable, and(eq(orderCorrectionsTable.originalOrderId, o.id), eq(orderCorrectionsTable.correctionType, "credit")))
    || await any(cashMovementsTable, eq(cashMovementsTable.reference, `order:${o.id}`))) return "Money was already refunded on this bill, so its payment method cannot be changed.";
  const day = orderDay(o), s = await lockStatusOf(day, ex);
  if (s.beforeStart) return `This bill's day (${bsLabel(day)}) is before the ledger start, so it cannot be changed.`;
  if (s.locked) return `This bill's day (${bsLabel(day)}) is locked${s.monthClosed ? " because its month is closed" : ""}. Ask the admin to reopen the ${s.monthClosed ? "month" : "day"} first.`;
  return null;
}

// Why money cannot leave or reach this method on that day: the cash is counted, or the machine's takings are settled. A change
// asks for both its methods, so a closed drawer stops cash only, never card to QR (owner, 2027-01-02, release-3)
async function methodBlocked(ex: Ex, mode: string, day: string): Promise<string | null> {
  if (mode === "cash") {
    const [drawer] = await ex.select({ s: cashDaysTable.status }).from(cashDaysTable).where(eq(cashDaysTable.day, day));
    return drawer?.s === "closed" ? `The cash drawer of ${bsLabel(day)} is already counted and closed. The admin reopens it first (Cash Drawer), and it is counted again after the change.` : null;
  }
  const machine = machineOfMode(mode);
  if (!machine || machine === "card_unknown") return null;
  const [s] = await ex.select({ id: settlementsTable.id }).from(settlementsTable).where(and(eq(settlementsTable.machine, machine), eq(settlementsTable.salesDay, day), eq(settlementsTable.status, "active")));
  if (s) return `${nameOf(mode)} is already settled for ${bsLabel(day)}. The admin voids that settlement first (Settlements).`;
  const device = SULIMHA_DEVICE[mode];
  if (!device) return null;
  const d: any = await ex.execute(sql`SELECT 1 FROM hotel_device_settlements WHERE device = ${device} AND sales_day = ${day} AND status = 'active' LIMIT 1`);
  return d.rows.length ? `${nameOf(mode)} is already settled in Sulimha's books for ${bsLabel(day)}. That settlement is voided first (Hotel > Accounts).` : null;
}
const partBlocked = (mode: string) => mode === "credit" ? "On credit: this is money owed, not a payment. It is settled in Receivables."
  : modeOf(mode) === "other" ? "This is not a payment in money." : null;

async function partsOf(ex: Ex, o: typeof ordersTable.$inferSelect) {
  const rows = await ex.select().from(orderPaymentsTable).where(eq(orderPaymentsTable.orderId, o.id)).orderBy(orderPaymentsTable.id);
  return partsFor(o, rows).map((p, i) => ({ id: (rows[i]?.id ?? null) as number | null, mode: p.mode, amount: p.amount })).filter(p => p.amount > 0);
}

export async function methodOptions(ex: Ex, id: number, admin: boolean) {
  const [o] = await ex.select().from(ordersTable).where(eq(ordersTable.id, id));
  if (!o) return null;
  const day = orderDay(o), parts = await partsOf(ex, o), closed = new Map<string, string | null>();
  for (const m of new Set<string>([...MONEY_METHODS, ...parts.map(p => p.mode)])) closed.set(m, await methodBlocked(ex, m, day));
  return {
    blocked: (await billBlocked(ex, o, admin)) ?? (parts.length ? null : "This bill has no payment (Rs 0), so there is no method to change."),
    day, dayBs: bsLabel(day), taxInvoice: isTaxInvoice(o), posted: (await lockStatusOf(day, ex)).posted,
    payments: parts.map(p => ({ ...p, label: nameOf(p.mode), blocked: partBlocked(p.mode) ?? closed.get(p.mode) ?? null })),
    methods: MONEY_METHODS.map(m => ({ mode: m, label: nameOf(m), blocked: closed.get(m) ?? null })),
  };
}

// In the caller's transaction: the lock, the request number, the bill's row, the checks, the change and its history row
export async function changeMethod(tx: Ex, id: number, b: any, by: { user: string; admin: boolean; requestId: string | null; claim: () => Promise<void> }) {
  const to = String(b.to ?? ""), from = String(b.from ?? ""), reason = String(b.reason ?? "").trim().slice(0, 300);
  const paymentId = b.paymentId == null ? null : Number(b.paymentId);
  if (!(MONEY_METHODS as string[]).includes(to)) throw new MethodRefused(400, to === "credit" ? "A payment cannot be moved to credit: that would change what the customer owes." : "Choose the right payment method: cash, QR or a card machine.");
  if (!reason) throw new MethodRefused(400, "Give the reason for the change.");
  await lockMethodChanges(tx);
  await by.claim();
  const [o] = await tx.select().from(ordersTable).where(eq(ordersTable.id, id)).for("update");
  if (!o) throw new MethodRefused(404, "Order not found");
  const blocked = await billBlocked(tx, o, by.admin);
  if (blocked) throw new MethodRefused(400, blocked);
  const parts = await partsOf(tx, o);
  const part = parts.find(p => p.id === paymentId) ?? (paymentId == null && parts.length === 1 ? parts[0] : undefined);
  if (!part) throw new MethodRefused(404, "That payment is not on this bill. Open it again.");
  if (part.mode !== from) throw new MethodRefused(409, `This payment is now ${nameOf(part.mode)}: someone changed it a moment ago. Open it again.`);
  if (part.mode === to) throw new MethodRefused(400, `This payment is already ${nameOf(to)}.`);
  const day = orderDay(o);
  const no = partBlocked(part.mode) ?? await methodBlocked(tx, part.mode, day) ?? await methodBlocked(tx, to, day);
  if (no) throw new MethodRefused(400, no);
  // a bill settled before order_payments existed gets its one row now: the card machines' takings read only these rows
  const payId = part.id ?? (await tx.insert(orderPaymentsTable).values({ orderId: id, mode: part.mode, amount: part.amount.toFixed(2), paidAt: o.paidAt ?? o.backdatedAt ?? o.createdAt, createdBy: o.createdBy }).returning())[0].id;
  await tx.update(orderPaymentsTable).set({ mode: to }).where(eq(orderPaymentsTable.id, payId));
  if (parts.length === 1) await tx.update(ordersTable).set({ paymentMethod: to }).where(eq(ordersTable.id, id)); // a split stays "split"
  const [row] = await tx.insert(paymentMethodChangesTable).values({ orderId: id, paymentId: payId, oldMethod: part.mode, newMethod: to, amount: part.amount.toFixed(2), taxInvoice: isTaxInvoice(o), reason, requestId: by.requestId, changedBy: by.user }).returning();
  return row as typeof paymentMethodChangesTable.$inferSelect;
}

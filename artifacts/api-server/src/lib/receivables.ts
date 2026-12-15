import { db, feeRefundsTable, ordersTable, orderPaymentsTable, customerReceiptsTable, receiptAllocationsTable, loyaltyCustomersTable, creditNotesTable, creditSettingsTable, loyaltyPointLogsTable , hotelSettingsTable } from "@workspace/db";
import { feeInvoices } from "./school";
import { and, eq, inArray, sql } from "drizzle-orm";
import { nepalDay } from "./ledgerData";
import { partsFor, creditAmountOf, round2 } from "./payments";
import { dueDateOf, daysBetween, outstandingOf, effectiveTerms, loyaltyBasis, pointsFor, DEFAULT_CREDIT_DAYS, type CreditDefaults } from "./receivableRules";
import type { Tx } from "./fiscal";
import { stayText, type StayInfo } from "./stayRules";
import { stayInfoByOrder } from "./stayInfo";

type Exec = Tx | typeof db;
const num = (v: unknown) => parseFloat(String(v ?? 0)) || 0;

// Credit terms for everyone (credit_settings row 1). Falls back to 15 days and no limit if the row is missing.
export async function creditDefaults(ex: Exec = db): Promise<CreditDefaults> {
  const [r] = await (ex as typeof db).select().from(creditSettingsTable).where(eq(creditSettingsTable.id, 1));
  return {
    defaultCreditDays: r?.defaultCreditDays ?? DEFAULT_CREDIT_DAYS,
    defaultCreditLimit: r?.defaultCreditLimit != null ? num(r.defaultCreditLimit) : null,
  };
}

export type CreditInvoice = {
  orderId: number; invoiceNumber: string | null; customerId: number | null; customerName: string | null; customerPhone: string | null;
  day: string; at: string; billTotal: number; vatAmount: number; creditAmount: number; creditNotes: number; receivable: number;
  allocated: number; outstanding: number; dueDate: string; daysOverdue: number;
  stay: StayInfo | null; stayText: string; // a hotel stay bill: room, guest and breakfasts
};

// Settled, chargeable orders that have a credit part: from order_payments, or (older rows) payment_method = 'credit'
const hasCreditSql = sql`(${ordersTable.id} IN (SELECT order_id FROM order_payments WHERE mode = 'credit')
  OR (${ordersTable.paymentMethod} = 'credit' AND NOT EXISTS (SELECT 1 FROM order_payments op WHERE op.order_id = ${ordersTable.id})))`;

export async function allocatedByOrder(orderIds: number[], ex: Exec = db): Promise<Map<number, number>> {
  const map = new Map<number, number>();
  if (orderIds.length === 0) return map;
  const rows = await (ex as typeof db).select({ orderId: receiptAllocationsTable.orderId, total: sql<string>`SUM(${receiptAllocationsTable.amount})` })
    .from(receiptAllocationsTable)
    .innerJoin(customerReceiptsTable, and(eq(customerReceiptsTable.id, receiptAllocationsTable.receiptId), eq(customerReceiptsTable.status, "active")))
    .where(inArray(receiptAllocationsTable.orderId, orderIds))
    .groupBy(receiptAllocationsTable.orderId);
  for (const r of rows) map.set(r.orderId, round2(num(r.total)));
  return map;
}

// Active credit note totals per invoice
export async function creditNotesByOrder(orderIds: number[], ex: Exec = db): Promise<Map<number, number>> {
  const map = new Map<number, number>();
  if (orderIds.length === 0) return map;
  const rows = await (ex as typeof db).select({ orderId: creditNotesTable.orderId, total: sql<string>`SUM(${creditNotesTable.total})` })
    .from(creditNotesTable)
    .where(and(inArray(creditNotesTable.orderId, orderIds), eq(creditNotesTable.status, "active")))
    .groupBy(creditNotesTable.orderId);
  for (const r of rows) map.set(r.orderId, round2(num(r.total)));
  return map;
}

export async function creditInvoices(filter: { customerId?: number; orderIds?: number[] } = {}, ex: Exec = db): Promise<CreditInvoice[]> {
  if (filter.orderIds && filter.orderIds.length === 0) return [];
  const e = ex as typeof db;
  const defaults = await creditDefaults(ex);
  const rows = await e.select({
    id: ordersTable.id, invoiceNumber: ordersTable.invoiceNumber, customerId: ordersTable.loyaltyCustomerId,
    customerName: loyaltyCustomersTable.name, customerPhone: loyaltyCustomersTable.phone,
    creditDays: loyaltyCustomersTable.creditDays, creditLimit: loyaltyCustomersTable.creditLimit,
    totalAmount: ordersTable.totalAmount, vatAmount: ordersTable.vatAmount, paymentMethod: ordersTable.paymentMethod,
    paidAt: ordersTable.paidAt, backdatedAt: ordersTable.backdatedAt, createdAt: ordersTable.createdAt,
  }).from(ordersTable)
    .leftJoin(loyaltyCustomersTable, eq(ordersTable.loyaltyCustomerId, loyaltyCustomersTable.id))
    .where(and(
      eq(ordersTable.paymentStatus, "paid"), eq(ordersTable.isNc, false), hasCreditSql,
      ...(filter.customerId ? [eq(ordersTable.loyaltyCustomerId, filter.customerId)] : []),
      ...(filter.orderIds ? [inArray(ordersTable.id, filter.orderIds)] : []),
    ));
  const ids = rows.map(r => r.id);
  const pays = ids.length ? await e.select().from(orderPaymentsTable).where(inArray(orderPaymentsTable.orderId, ids)) : [];
  const payMap = new Map<number, typeof pays>();
  for (const p of pays) payMap.set(p.orderId, [...(payMap.get(p.orderId) ?? []), p]);
  const alloc = await allocatedByOrder(ids, ex);
  const notes = await creditNotesByOrder(ids, ex);
  const stays = await stayInfoByOrder(ids, ex); // hotel stay bills: room, guest, breakfasts (statement and invoice text)
  const today = nepalDay(new Date());
  return rows.map(r => {
    const at = new Date(r.paidAt ?? r.backdatedAt ?? r.createdAt);
    const day = nepalDay(at);
    const creditAmount = creditAmountOf(partsFor(r, payMap.get(r.id)));
    const cn = notes.get(r.id) ?? 0;
    const allocated = alloc.get(r.id) ?? 0;
    const outstanding = outstandingOf(creditAmount, cn, allocated);
    const terms = effectiveTerms({ creditLimit: r.creditLimit != null ? num(r.creditLimit) : null, creditDays: r.creditDays ?? null }, defaults);
    const dueDate = dueDateOf(day, terms.creditDays);
    return {
      orderId: r.id, invoiceNumber: r.invoiceNumber, customerId: r.customerId, customerName: r.customerName ?? null, customerPhone: r.customerPhone ?? null,
      day, at: at.toISOString(), billTotal: round2(num(r.totalAmount)), vatAmount: round2(num(r.vatAmount)), creditAmount, creditNotes: cn,
      receivable: round2(creditAmount - cn), allocated, outstanding,
      dueDate, daysOverdue: outstanding > 0 ? Math.max(0, daysBetween(dueDate, today)) : 0,
      stay: stays.get(r.id) ?? null, stayText: stayText(stays.get(r.id) ?? null),
    };
  }).sort((a, b) => a.at.localeCompare(b.at));
}

export type CustomerBalance = {
  customerId: number; name: string; phone: string | null; kind: string; // kind: member or hotel_guest (3f)
  creditLimit: number | null; creditDays: number; ownCreditLimit: number | null; ownCreditDays: number | null;
  invoiced: number; creditNotes: number; received: number; balance: number; outstanding: number; unallocated: number;
  openInvoices: number; overdue: number; oldestDue: string | null;
  cafeOutstanding: number; // QA polish (finding 15): what the café's credit limit is checked against; course fees are not
};

// Balance per customer: credit sales - credit notes - receipts (unallocated receipts still lower the balance).
// creditLimit / creditDays are the effective terms: the customer's own, else the default for everyone.
export async function customerBalances(customerId?: number, ex: Exec = db): Promise<CustomerBalance[]> {
  const e = ex as typeof db;
  const defaults = await creditDefaults(ex);
  const invoices = await creditInvoices(customerId ? { customerId } : {}, ex);
  // 5c: a receipt settles the money received plus the TDS the customer withheld
  const rec = await e.select({ customerId: customerReceiptsTable.customerId, total: sql<string>`SUM(${customerReceiptsTable.amount} + ${customerReceiptsTable.tdsAmount})` })
    .from(customerReceiptsTable)
    .where(and(eq(customerReceiptsTable.status, "active"), ...(customerId ? [eq(customerReceiptsTable.customerId, customerId)] : [])))
    .groupBy(customerReceiptsTable.customerId);
  const receivedBy = new Map(rec.map(r => [r.customerId, round2(num(r.total))]));
  // 6c: money refunded (RF-) is taken off what was received
  const refs = await e.select({ customerId: feeRefundsTable.customerId, total: sql<string>`SUM(${feeRefundsTable.amount})` }).from(feeRefundsTable)
    .where(and(eq(feeRefundsTable.status, "active"), ...(customerId ? [eq(feeRefundsTable.customerId, customerId)] : []))).groupBy(feeRefundsTable.customerId);
  for (const r of refs) receivedBy.set(r.customerId, round2((receivedBy.get(r.customerId) ?? 0) - num(r.total)));
  const fees = await feeInvoices(customerId ? { customerId } : {}, ex); // 6a: course fee invoices
  const ids = new Set<number>([...invoices.map(i => i.customerId).filter((x): x is number => x != null), ...receivedBy.keys(), ...fees.map(f => f.customerId)]);
  if (customerId) ids.add(customerId);
  if (ids.size === 0) return [];
  const customers = await e.select().from(loyaltyCustomersTable).where(inArray(loyaltyCustomersTable.id, Array.from(ids)));
  return customers.map(c => {
    const mine = invoices.filter(i => i.customerId === c.id);
    const myFees = fees.filter(f => f.customerId === c.id);
    const fsum = (k: "total" | "credited" | "allocated" | "outstanding" | "overdueAmount") => round2(myFees.reduce((s, f) => s + f[k], 0));
    const sum = (f: (i: CreditInvoice) => number) => round2(mine.reduce((s, i) => s + f(i), 0));
    const invoiced = round2(sum(i => i.creditAmount) + fsum("total")), cn = round2(sum(i => i.creditNotes) + fsum("credited")), allocated = round2(sum(i => i.allocated) + fsum("allocated"));
    const received = receivedBy.get(c.id) ?? 0;
    const open = mine.filter(i => i.outstanding > 0);
    const own = { creditLimit: c.creditLimit != null ? num(c.creditLimit) : null, creditDays: c.creditDays ?? null };
    const terms = effectiveTerms(own, defaults);
    return {
      customerId: c.id, name: c.name, phone: c.phone, kind: c.kind,
      creditLimit: terms.creditLimit, creditDays: terms.creditDays, ownCreditLimit: own.creditLimit, ownCreditDays: own.creditDays,
      invoiced, creditNotes: cn, received, balance: round2(invoiced - cn - received),
      outstanding: round2(sum(i => i.outstanding) + fsum("outstanding")), unallocated: round2(received - allocated),
      openInvoices: open.length + myFees.filter(f => f.outstanding > 0.004).length,
      overdue: round2(open.filter(i => i.daysOverdue > 0).reduce((s, i) => s + i.outstanding, 0) + fsum("overdueAmount")),
      oldestDue: [...open.map(i => i.dueDate), ...myFees.filter(f => f.dueDate).map(f => f.dueDate!)].sort()[0] ?? null,
      cafeOutstanding: sum(i => i.outstanding),
    };
  }).sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name));
}

// Loyalty points follow the money paid (accountant, 2026-11-23): recompute what a bill has earned so far and
// move the customer's points and total spent by the difference. Call inside the transaction that settles a bill,
// allocates or voids a receipt, or issues or voids a credit note.
// Bills paid before this rule (points given in full at payment, loyalty_paid_basis empty) are left as they were.
export async function syncLoyaltyForOrder(tx: Tx, orderId: number, reason: string, user: string): Promise<{ deltaPoints: number } | null> {
  const [o] = await tx.select().from(ordersTable).where(eq(ordersTable.id, orderId));
  // 3f (owner, 2026-11-28; replaces "no points on stay bills"): a guest earns on the extras they pay for; nothing on an
  // included breakfast; Sulimha Durbar never earns
  if (!o || !o.loyaltyCustomerId || o.isNc || o.paymentStatus !== "paid" || o.stayCharge === "breakfast") return null;
  const [hs] = await tx.select({ id: hotelSettingsTable.sulimhaCustomerId }).from(hotelSettingsTable).where(eq(hotelSettingsTable.id, 1));
  if (hs?.id && o.loyaltyCustomerId === hs.id) return null;
  if (o.loyaltyPaidBasis == null && o.loyaltyPointsEarned != null) return null;
  const rows = await tx.select().from(orderPaymentsTable).where(eq(orderPaymentsTable.orderId, orderId));
  const total = round2(num(o.totalAmount)), vat = round2(num(o.vatAmount));
  const credit = creditAmountOf(partsFor(o, rows));
  const allocated = (await allocatedByOrder([orderId], tx)).get(orderId) ?? 0;
  const cn = (await creditNotesByOrder([orderId], tx)).get(orderId) ?? 0;
  const paid = round2(total - credit + allocated);
  const basis = loyaltyBasis(total, vat, paid, round2(total - cn));
  const prevBasis = num(o.loyaltyPaidBasis), prevPoints = o.loyaltyPointsEarned ?? 0;
  const points = pointsFor(basis);
  const deltaPoints = points - prevPoints, deltaBasis = round2(basis - prevBasis);
  await tx.update(ordersTable).set({ loyaltyPaidBasis: String(basis), loyaltyPointsEarned: points }).where(eq(ordersTable.id, orderId));
  if (deltaPoints !== 0 || deltaBasis !== 0) {
    await tx.update(loyaltyCustomersTable).set({
      totalPoints: sql`GREATEST(0, ${loyaltyCustomersTable.totalPoints} + ${deltaPoints})`,
      totalSpent: sql`${loyaltyCustomersTable.totalSpent} + ${String(deltaBasis)}`,
    }).where(eq(loyaltyCustomersTable.id, o.loyaltyCustomerId));
  }
  if (deltaPoints !== 0) {
    await tx.insert(loyaltyPointLogsTable).values({ loyaltyCustomerId: o.loyaltyCustomerId, pointsChange: deltaPoints, reason: `${reason} (${o.invoiceNumber ?? `order #${o.id}`})`, changedBy: user });
  }
  return { deltaPoints };
}

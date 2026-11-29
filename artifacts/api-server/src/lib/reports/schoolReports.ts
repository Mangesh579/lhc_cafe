// Step 6c: the school's reports (docs/specs/step6-course-fees.md 14.6). Read-only; built on the same readers as
// Receivables (feeInvoices) and the earning (earningRows), so nothing is recalculated apart from the screen.
//   fees due:       each instalment still owed, by due date, with aging (not due, 1-30, 31-60, over 60 days)
//   fees collected: receipts set against fee invoices in a period, by mode; money released by credit notes and refunds apart
//   by batch:       each admission's fee, discount, credited, paid, owed and earned
import { db } from "@workspace/db";
import { sql, type SQL } from "drizzle-orm";
import { feeInvoices } from "../school";
import { earningRows, earnedFor, lastEarningDay } from "../feeEarning";
import { paisa } from "../reportFormat";
import { bsLabel } from "../fiscal";

const rows = async (q: SQL): Promise<any[]> => ((await db.execute(q)) as any).rows;
const num = (v: unknown) => parseFloat(String(v ?? 0)) || 0;
const dayOf = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);
const sum = <T>(list: T[], f: (x: T) => number) => paisa(list.reduce((t, x) => t + f(x), 0));

export const AGING = [
  { key: "notDue", label: "Not due" }, { key: "d30", label: "1-30 days" }, { key: "d60", label: "31-60 days" }, { key: "over60", label: "Over 60 days" },
] as const;
const bucketOf = (daysOverdue: number, overdue: boolean) => !overdue ? "notDue" : daysOverdue <= 30 ? "d30" : daysOverdue <= 60 ? "d60" : "over60";

// shortcut: money paid and credited is as it stands now (not as at `at`); a past `at` only moves the due dates' aging
export async function feesDue(at: string) {
  const list = (await feeInvoices({ upTo: at }, db, at)).flatMap(f => f.instalments.filter(i => i.owed > 0.004).map(i => ({
    feeInvoiceId: f.feeInvoiceId, invoice: f.taxInvoiceNo ?? f.invoiceNumber, billedTo: f.customerName, customerId: f.customerId, student: f.studentName, batch: f.batch,
    instalmentNo: i.instalmentNo, dueDate: i.dueDate, amount: i.amount, owed: i.owed, daysOverdue: i.daysOverdue, bucket: bucketOf(i.daysOverdue, i.overdue),
  }))).sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.invoice.localeCompare(b.invoice));
  const buckets = Object.fromEntries(AGING.map(a => [a.key, sum(list.filter(l => l.bucket === a.key), l => l.owed)])) as Record<(typeof AGING)[number]["key"], number>;
  return { at, atBs: bsLabel(at), list, buckets, total: sum(list, l => l.owed), overdue: paisa(buckets.d30 + buckets.d60 + buckets.over60) };
}

export async function feesCollected(from: string, to: string) {
  const list = (await rows(sql`SELECT r.id, r.voucher_no, r.receipt_date, r.mode, r.bank_account, c.name AS customer,
      COALESCE(sum(a.amount) FILTER (WHERE a.amount > 0), 0) AS fees, COALESCE(-sum(a.amount) FILTER (WHERE a.amount < 0), 0) AS released,
      string_agg(DISTINCT COALESCE(f.tax_invoice_no, f.invoice_no), ', ') AS invoices
    FROM fee_allocations a JOIN customer_receipts r ON r.id = a.receipt_id JOIN fee_invoices f ON f.id = a.fee_invoice_id LEFT JOIN loyalty_customers c ON c.id = r.customer_id
    WHERE r.status = 'active' AND r.receipt_date BETWEEN ${from} AND ${to}
    GROUP BY r.id, c.name ORDER BY r.receipt_date, r.id`)).map(r => ({ receiptId: Number(r.id), voucherNo: r.voucher_no as string, day: dayOf(r.receipt_date), mode: r.mode as string,
      bankAccount: r.bank_account ?? null, customer: r.customer ?? null, invoices: r.invoices ?? "", fees: paisa(num(r.fees)), released: paisa(num(r.released)) }));
  const refunds = (await rows(sql`SELECT f.id, f.voucher_no, f.refund_date, f.paid_via, f.bank_account, f.cv_no, f.amount, f.reason, r.voucher_no AS receipt_no, c.name AS customer
    FROM fee_refunds f LEFT JOIN customer_receipts r ON r.id = f.receipt_id LEFT JOIN loyalty_customers c ON c.id = f.customer_id
    WHERE f.status = 'active' AND f.refund_date BETWEEN ${from} AND ${to} ORDER BY f.refund_date, f.id`)).map(r => ({ id: Number(r.id), voucherNo: r.voucher_no as string, day: dayOf(r.refund_date),
      paidVia: r.paid_via as string, bankAccount: r.bank_account ?? null, cvNo: r.cv_no ?? null, receiptNo: r.receipt_no ?? null, customer: r.customer ?? null, reason: r.reason as string, amount: paisa(num(r.amount)) }));
  const modes = [...new Set(list.map(l => l.mode))].sort().map(mode => ({ mode, fees: sum(list.filter(l => l.mode === mode), l => l.fees) }));
  return { from, to, fromBs: bsLabel(from), toBs: bsLabel(to), list, modes, refunds,
    totals: { fees: sum(list, l => l.fees), released: sum(list, l => l.released), refunds: sum(refunds, r => r.amount) } };
}

export async function batchFees(batchId: number, today: string) {
  const [b] = await rows(sql`SELECT b.*, c.name AS course FROM course_batches b LEFT JOIN courses c ON c.id = b.course_id WHERE b.id = ${batchId}`);
  if (!b) return null;
  const ens = await rows(sql`SELECT e.*, s.name AS student, f.id AS invoice_id, COALESCE(f.tax_invoice_no, f.invoice_no) AS invoice, f.status AS invoice_status
    FROM enrolments e LEFT JOIN loyalty_customers s ON s.id = e.customer_id LEFT JOIN fee_invoices f ON f.enrolment_id = e.id AND f.status = 'active'
    WHERE e.batch_id = ${batchId} ORDER BY e.id`);
  const open = new Map((await feeInvoices({ ids: ens.map(e => Number(e.invoice_id)).filter(Boolean) }, db, today)).map(f => [f.feeInvoiceId, f]));
  const R = await lastEarningDay(today);
  const earning = new Map((R ? await earningRows(R) : []).map(r => [r.enrolmentId, r]));
  const list = ens.map(e => {
    const f = e.invoice_id ? open.get(Number(e.invoice_id)) : undefined, r = earning.get(Number(e.id));
    return { enrolmentId: Number(e.id), student: e.student ?? null, status: e.status as string, invoice: e.invoice ?? null,
      fee: paisa(num(e.standard_fee) + num(e.charges_total)), discount: paisa(num(e.discount)), net: paisa(num(e.net_fee)),
      billed: f?.total ?? 0, credited: f?.credited ?? 0, paid: f?.allocated ?? 0, owed: f?.outstanding ?? 0, earned: r && R ? paisa(earnedFor(r, R)) : 0 };
  });
  const k = ["fee", "discount", "net", "billed", "credited", "paid", "owed", "earned"] as const;
  return { batch: { id: Number(b.id), name: b.name, course: b.course ?? null, startDate: dayOf(b.start_date), endDate: dayOf(b.end_date), status: b.status },
    lastEarningDay: R, list, totals: Object.fromEntries(k.map(x => [x, sum(list, l => l[x])])) as Record<(typeof k)[number], number> };
}

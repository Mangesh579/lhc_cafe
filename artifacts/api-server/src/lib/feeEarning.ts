// Step 6b: earning course fees over the course (docs/specs/step6-course-fees.md sections 3 and 13, approved as
// recommended). Each admission's fee before VAT is split into a course part (the fee, the "over the course" charges, less
// the discount), earned by the days given (calendar days, both included; exactly the whole part on the batch end day), and
// an end part (the "at the end" charges), earned on the batch end day. On each earning day (a BS month end, a batch end,
// or the day of an invoice made after its batch ended) the day posting books "earned to date less earned before" (read
// from the ledger): Dr 2350 / Cr 4100. Nothing is stored: everything is worked out from the invoices and the ledger.
import { db } from "@workspace/db";
import { sql, type SQL } from "drizzle-orm";
import { bsMonthRange, bsYearMonthOf } from "./fiscal";
import { round2 } from "./payments";

const rows = async (q: SQL): Promise<any[]> => ((await db.execute(q)) as any).rows;
const num = (v: unknown) => parseFloat(String(v ?? 0)) || 0;
const dayOf = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);
const dayNo = (d: string) => Math.round(Date.parse(`${d}T00:00:00Z`) / 86400000);

// The two parts of an invoice's fee before VAT. A discount larger than the course part comes off the end part.
export function feeParts(lines: { kind: string; amount: number; earned: string }[], net: number): { course: number; end: number } {
  let course = 0, end = 0;
  for (const l of lines) { if (l.kind === "charge" && l.earned === "end") end += l.amount; else course += l.amount; }
  course = round2(course); end = round2(end);
  if (course < 0) { end = round2(end + course); course = 0; }
  if (end < 0) end = 0;
  // the frozen net is the truth: any difference (older data) goes to the course part
  const diff = round2(net - course - end);
  if (Math.abs(diff) >= 0.005) course = round2(Math.max(0, course + diff));
  return { course, end };
}

// Days given on `day` for a batch from start to end (calendar days, both included), between 0 and the course length
export function daysGiven(start: string, end: string, day: string): { given: number; total: number } {
  const total = dayNo(end) - dayNo(start) + 1;
  return { given: Math.max(0, Math.min(total, dayNo(day) - dayNo(start) + 1)), total };
}

// Earned to date: the course part by days (exact on the last day), the end part on the end day
export function earnedOn(p: { course: number; end: number }, start: string, end: string, day: string): number {
  const { given, total } = daysGiven(start, end, day);
  const course = given >= total ? p.course : round2((p.course * given) / total);
  return round2(course + (day >= end ? p.end : 0));
}

// 6c hook: the day an admission stops earning. In 6b it is always the batch end (withdrawal and cancel come in 6c).
export function earningEnd(e: { batchEnd: string; status: string }): string { void e.status; return e.batchEnd; }

export type EarningRow = { enrolmentId: number; invoiceId: number; invoiceNo: string; invoiceDate: string; student: string | null; course: string | null; batch: string | null;
  start: string; end: string; net: number; parts: { course: number; end: number } };

// The admissions that earn (an active fee invoice; admitted or completed), with invoices dated up to `upTo`
export async function earningRows(upTo: string): Promise<EarningRow[]> {
  const r = await rows(sql`SELECT f.id AS invoice_id, f.invoice_no, f.invoice_date, f.net, e.id AS enrolment_id, e.status, b.start_date, b.end_date, b.name AS batch, c.name AS course, s.name AS student
    FROM fee_invoices f JOIN enrolments e ON e.id = f.enrolment_id JOIN course_batches b ON b.id = e.batch_id LEFT JOIN courses c ON c.id = b.course_id LEFT JOIN loyalty_customers s ON s.id = e.customer_id
    WHERE f.status = 'active' AND e.status IN ('admitted', 'completed') AND f.invoice_date <= ${upTo} ORDER BY f.id`);
  if (!r.length) return [];
  const lines = await rows(sql`SELECT invoice_id, kind, amount, earned FROM fee_invoice_lines WHERE invoice_id IN (${sql.join(r.map(x => sql`${Number(x.invoice_id)}`), sql`, `)})`);
  return r.map(x => {
    const id = Number(x.invoice_id);
    const end = earningEnd({ batchEnd: dayOf(x.end_date), status: x.status });
    return { enrolmentId: Number(x.enrolment_id), invoiceId: id, invoiceNo: x.invoice_no, invoiceDate: dayOf(x.invoice_date), student: x.student ?? null, course: x.course ?? null, batch: x.batch ?? null,
      start: dayOf(x.start_date), end, net: round2(num(x.net)),
      parts: feeParts(lines.filter(l => Number(l.invoice_id) === id).map(l => ({ kind: l.kind, amount: num(l.amount), earned: l.earned })), num(x.net)) };
  });
}

const isMonthEnd = (day: string) => { const b = bsYearMonthOf(day); return bsMonthRange(b.year, b.month).toDay === day; };

// An earning day: the last day of a BS month, a batch's end day, or the day of a fee invoice for a batch already ended
export async function isEarningDay(day: string): Promise<boolean> {
  if (isMonthEnd(day)) return true;
  const [x] = await rows(sql`SELECT 1 AS y FROM course_batches b WHERE b.end_date = ${day}
    UNION ALL SELECT 1 FROM fee_invoices f JOIN enrolments e ON e.id = f.enrolment_id JOIN course_batches b ON b.id = e.batch_id WHERE f.invoice_date = ${day} AND b.end_date < ${day} LIMIT 1`);
  return !!x;
}

// The latest earning day up to `day` (null when there is none)
export async function lastEarningDay(day: string): Promise<string | null> {
  const b = bsYearMonthOf(day);
  const r = bsMonthRange(b.year, b.month);
  const monthEnd = r.toDay === day ? day : bsMonthRange(b.month === 1 ? b.year - 1 : b.year, b.month === 1 ? 12 : b.month - 1).toDay;
  const [x] = await rows(sql`SELECT max(d) AS d FROM (SELECT max(end_date) AS d FROM course_batches WHERE end_date <= ${day}
    UNION ALL SELECT max(f.invoice_date) FROM fee_invoices f JOIN enrolments e ON e.id = f.enrolment_id JOIN course_batches b ON b.id = e.batch_id WHERE f.invoice_date <= ${day} AND b.end_date < f.invoice_date) y`);
  const other = x?.d ? dayOf(x.d) : null;
  return other && other > monthEnd ? other : monthEnd;
}

// What fee_recognition has credited to 4100 (credits less debits) on days before `day`
export async function earnedBefore(day: string): Promise<number> {
  const [x] = await rows(sql`SELECT COALESCE(sum(jl.credit - jl.debit), 0) AS n FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id
    WHERE jl.account_code = '4100' AND je.source_type = 'fee_recognition' AND je.entry_date < ${day}`);
  return round2(num(x?.n));
}

// Each admission on an earning day: earned to date (the formula) and the day's total
export async function earnedOnDay(day: string) {
  const list = (await earningRows(day)).map(r => ({ ...r, ...daysGiven(r.start, r.end, day), earned: earnedOn(r.parts, r.start, r.end, day) }));
  return { list, total: round2(list.reduce((t, r) => t + r.earned, 0)) };
}

// The 2350 figure the ledger should show at the end of `day`: fees invoiced (before VAT) up to the day, less what was
// earned up to the latest earning day (6c will take the fee credit notes off too)
export async function advanceFeesExpected(day: string, startDate: string) {
  const billed = await earningRows(day);
  const R = await lastEarningDay(day);
  const earned = R && R >= startDate ? billed.filter(r => r.invoiceDate <= R).reduce((t, r) => t + earnedOn(r.parts, r.start, r.end, R), 0) : 0;
  return { billed: round2(billed.reduce((t, r) => t + r.net, 0)), earned: round2(earned), expected: round2(billed.reduce((t, r) => t + r.net, 0) - earned), lastEarningDay: R };
}

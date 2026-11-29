// Step 6a: the barista school (docs/specs/step6-course-fees.md). The pure rules (courses, batches, the admission and its
// instalments) and the readers Receivables uses: the fee invoices of a customer with what is allocated, still owed and
// overdue (instalments paid oldest first). Admission itself is in routes/school.ts, in one transaction.
import { db, feeInvoicesTable, feeAllocationsTable, feeCreditNotesTable, feeScheduleTable, customerReceiptsTable, enrolmentsTable, courseBatchesTable, coursesTable, loyaltyCustomersTable } from "@workspace/db";
import { and, eq, inArray, sql } from "drizzle-orm";
import { round2 } from "./payments";
import { daysBetween } from "./receivableRules";

const num = (v: unknown) => parseFloat(String(v ?? 0)) || 0;
const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const clean = (v: unknown, max: number): string | null => { const s = String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max); return s || null; };
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

export const SCHOOL_VIEW = ["admin", "accountant", "supervisor", "head_barista"];
export const SCHOOL_SETUP = ["admin", "head_barista"];          // courses and batches
export const SCHOOL_ADMIT = ["admin", "supervisor", "head_barista"];

export function validateCourse(b: any, partial = false):
  { code?: string; name?: string; fee?: number; lengthDays?: number; hours?: number | null; vatTreatment?: string; active?: boolean; charges?: { name: string; amount: number; earned: string }[] } | { error: string } {
  const out: any = {};
  if (!partial || b?.code !== undefined) { const c = String(b?.code ?? "").trim().toUpperCase(); if (!/^[A-Z0-9-]{2,20}$/.test(c)) return { error: "The course code is 2 to 20 letters, digits or dashes (e.g. BB-1)." }; out.code = c; }
  if (!partial || b?.name !== undefined) { const n = clean(b?.name, 120); if (!n) return { error: "Enter the course name." }; out.name = n; }
  if (!partial || b?.fee !== undefined) { const f = Number(b?.fee); if (!Number.isFinite(f) || f < 0) return { error: "The fee is 0 or more." }; out.fee = round2(f); }
  if (!partial || b?.lengthDays !== undefined) { const l = Number(b?.lengthDays); if (!Number.isInteger(l) || l < 1 || l > 366) return { error: "The course length is 1 to 366 days." }; out.lengthDays = l; }
  if (b?.hours !== undefined) { const h = b.hours === null || b.hours === "" ? null : Number(b.hours); if (h !== null && (!Number.isInteger(h) || h < 0)) return { error: "Hours are a whole number." }; out.hours = h; }
  if (!partial || b?.vatTreatment !== undefined) { const v = b?.vatTreatment ?? "taxable"; if (v !== "taxable" && v !== "exempt") return { error: "VAT is taxable or exempt." }; out.vatTreatment = v; }
  if (b?.active !== undefined) out.active = !!b.active;
  if (b?.charges !== undefined) {
    if (!Array.isArray(b.charges)) return { error: "Charges must be a list." };
    out.charges = [];
    for (const c of b.charges) {
      const name = clean(c?.name, 80), amount = Number(c?.amount), earned = c?.earned ?? "end";
      if (!name || !Number.isFinite(amount) || amount < 0 || (earned !== "course" && earned !== "end")) return { error: "Each charge needs a name, an amount of 0 or more, and when it is earned (course or end)." };
      out.charges.push({ name, amount: round2(amount), earned });
    }
  }
  return out;
}

export function validateBatch(b: any, lengthDays: number): { name: string; startDate: string; endDate: string; capacity: number | null; trainer: string | null } | { error: string } {
  const name = clean(b?.name, 120);
  if (!name) return { error: "Enter the batch name." };
  if (!isDay(b?.startDate)) return { error: "Enter the start date." };
  const endDate = isDay(b?.endDate) ? b.endDate : addDays(b.startDate, lengthDays - 1); // calendar days, both included
  if (endDate < b.startDate) return { error: "The end date cannot be before the start date." };
  const cap = b?.capacity === undefined || b?.capacity === null || b?.capacity === "" ? null : Number(b.capacity);
  if (cap !== null && (!Number.isInteger(cap) || cap < 1)) return { error: "The capacity is a whole number above 0, or empty." };
  return { name, startDate: b.startDate, endDate, capacity: cap, trainer: clean(b?.trainer, 80) };
}

// The admission's money: the fee, the chosen charges, the discount (amount or %), the net before VAT
export function admissionFee(course: { fee: number }, charges: { amount: number }[], discount: { amount?: unknown; percent?: unknown } | null | undefined):
  { standard: number; charges: number; discount: number; net: number } | { error: string } {
  const standard = round2(course.fee), ch = round2(charges.reduce((t, c) => t + c.amount, 0));
  let d = 0;
  if (discount && (discount.amount !== undefined && discount.amount !== null && discount.amount !== "")) d = Number(discount.amount);
  else if (discount && discount.percent !== undefined && discount.percent !== null && discount.percent !== "") d = (standard * Number(discount.percent)) / 100;
  if (!Number.isFinite(d) || d < 0) return { error: "The discount is 0 or more." };
  d = round2(d);
  if (d - (standard + ch) >= 0.005) return { error: "The discount cannot be more than the fee." };
  return { standard, charges: ch, discount: d, net: round2(standard + ch - d) };
}

// The instalments: given, they must add up to the total; otherwise one instalment due on the start date
export function buildSchedule(input: unknown, total: number, startDate: string): { dueDate: string; amount: number }[] | { error: string } {
  if (input === undefined || input === null || (Array.isArray(input) && input.length === 0)) return total > 0 ? [{ dueDate: startDate, amount: round2(total) }] : [];
  if (!Array.isArray(input)) return { error: "The instalments must be a list." };
  const out: { dueDate: string; amount: number }[] = [];
  for (const r of input) {
    const amount = round2(Number(r?.amount));
    if (!isDay(r?.dueDate)) return { error: "Each instalment needs a due date." };
    if (!(amount > 0)) return { error: "Each instalment is above 0." };
    out.push({ dueDate: r.dueDate, amount });
  }
  out.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const sum = round2(out.reduce((t, r) => t + r.amount, 0));
  if (Math.abs(sum - total) >= 0.005) return { error: `The instalments add up to Rs. ${sum.toFixed(2)}; the invoice is Rs. ${total.toFixed(2)}.` };
  return out;
}

// What is still owed on each instalment when the paid amount is set against the oldest first
export function instalmentsDue(schedule: { dueDate: string; amount: number }[], paid: number, today: string) {
  let left = round2(paid);
  return schedule.map((s, i) => {
    const covered = round2(Math.min(s.amount, Math.max(0, left)));
    left = round2(left - covered);
    const owed = round2(s.amount - covered);
    return { instalmentNo: i + 1, dueDate: s.dueDate, amount: s.amount, paid: covered, owed, overdue: owed > 0.004 && s.dueDate < today, daysOverdue: owed > 0.004 ? Math.max(0, daysBetween(s.dueDate, today)) : 0 };
  });
}

export type FeeInvoiceOpen = {
  feeInvoiceId: number; invoiceNumber: string; taxInvoiceNo: string | null; customerId: number; customerName: string | null; enrolmentId: number; studentName: string | null; batch: string | null;
  day: string; billTotal: number; vatAmount: number; total: number; credited: number; allocated: number; outstanding: number; dueDate: string | null; daysOverdue: number; overdueAmount: number;
  instalments: ReturnType<typeof instalmentsDue>;
};

// Fee invoices with what is allocated (active receipts only), owed, the next due date and what is overdue
export async function feeInvoices(filter: { customerId?: number; ids?: number[]; upTo?: string } = {}, ex: any = db, today = ""): Promise<FeeInvoiceOpen[]> {
  if (filter.ids && filter.ids.length === 0) return [];
  const rows = await ex.select({ f: feeInvoicesTable, cust: loyaltyCustomersTable.name, studentId: enrolmentsTable.customerId, batch: courseBatchesTable.name, course: coursesTable.name })
    .from(feeInvoicesTable)
    .leftJoin(loyaltyCustomersTable, eq(loyaltyCustomersTable.id, feeInvoicesTable.customerId))
    .leftJoin(enrolmentsTable, eq(enrolmentsTable.id, feeInvoicesTable.enrolmentId))
    .leftJoin(courseBatchesTable, eq(courseBatchesTable.id, enrolmentsTable.batchId))
    .leftJoin(coursesTable, eq(coursesTable.id, courseBatchesTable.courseId))
    .where(and(eq(feeInvoicesTable.status, "active"),
      ...(filter.customerId ? [eq(feeInvoicesTable.customerId, filter.customerId)] : []),
      ...(filter.ids ? [inArray(feeInvoicesTable.id, filter.ids)] : []),
      ...(filter.upTo ? [sql`${feeInvoicesTable.invoiceDate} <= ${filter.upTo}`] : [])));
  const ids = rows.map((r: any) => r.f.id);
  if (!ids.length) return [];
  const alloc = await ex.select({ id: feeAllocationsTable.feeInvoiceId, s: sql<string>`SUM(${feeAllocationsTable.amount})` }).from(feeAllocationsTable)
    .innerJoin(customerReceiptsTable, and(eq(customerReceiptsTable.id, feeAllocationsTable.receiptId), eq(customerReceiptsTable.status, "active")))
    .where(inArray(feeAllocationsTable.feeInvoiceId, ids)).groupBy(feeAllocationsTable.feeInvoiceId);
  const allocBy = new Map<number, number>(alloc.map((a: any) => [a.id, round2(num(a.s))]));
  // 6c: active fee credit notes (with their VAT) lower what is owed
  const cred = await ex.select({ id: feeCreditNotesTable.invoiceId, s: sql<string>`SUM(${feeCreditNotesTable.total})` }).from(feeCreditNotesTable)
    .where(and(eq(feeCreditNotesTable.status, "active"), inArray(feeCreditNotesTable.invoiceId, ids))).groupBy(feeCreditNotesTable.invoiceId);
  const credBy = new Map<number, number>(cred.map((a: any) => [a.id, round2(num(a.s))]));
  const sched = await ex.select().from(feeScheduleTable).where(inArray(feeScheduleTable.enrolmentId, rows.map((r: any) => r.f.enrolmentId))).orderBy(feeScheduleTable.dueDate, feeScheduleTable.id);
  const studentIds = [...new Set(rows.map((r: any) => r.studentId).filter(Boolean))] as number[];
  const students = new Map<number, string>(studentIds.length ? (await ex.select({ id: loyaltyCustomersTable.id, n: loyaltyCustomersTable.name }).from(loyaltyCustomersTable).where(inArray(loyaltyCustomersTable.id, studentIds))).map((s: any) => [s.id, s.n]) : []);
  const t = today || new Date(Date.now() + 345 * 60000).toISOString().slice(0, 10);
  return rows.map((r: any) => {
    const total = round2(num(r.f.total)), allocated = allocBy.get(r.f.id) ?? 0, credited = credBy.get(r.f.id) ?? 0, outstanding = round2(total - credited - allocated);
    // a credit covers the instalments like money paid (earliest first)
    const inst = instalmentsDue(sched.filter((s: any) => s.enrolmentId === r.f.enrolmentId).map((s: any) => ({ dueDate: String(s.dueDate), amount: round2(num(s.amount)) })), round2(allocated + credited), t);
    const next = inst.find(i => i.owed > 0.004) ?? null;
    return {
      feeInvoiceId: r.f.id, invoiceNumber: r.f.invoiceNo, taxInvoiceNo: r.f.taxInvoiceNo ?? null, customerId: r.f.customerId, customerName: r.cust ?? null, enrolmentId: r.f.enrolmentId,
      studentName: students.get(r.studentId) ?? null, batch: r.batch ? `${r.course ?? ""} · ${r.batch}` : null,
      day: String(r.f.invoiceDate), billTotal: total, vatAmount: round2(num(r.f.vatAmount)), total, credited, allocated, outstanding,
      dueDate: next?.dueDate ?? null, daysOverdue: next?.daysOverdue ?? 0, overdueAmount: round2(inst.filter(i => i.overdue).reduce((s, i) => s + i.owed, 0)), instalments: inst,
    };
  });
}

// Fee allocations sent with a receipt: [{ feeInvoiceId, amount }] against the customer's open fee invoices
export function validateFeeAllocations(input: unknown, customerId: number, open: Map<number, { customerId: number; outstanding: number }>):
  { allocations: { feeInvoiceId: number; amount: number }[]; total: number } | { error: string } {
  const merged = new Map<number, number>();
  for (const raw of (Array.isArray(input) ? input : []) as any[]) {
    const id = Number(raw?.feeInvoiceId), amount = round2(parseFloat(String(raw?.amount ?? "")));
    if (!Number.isInteger(id) || id <= 0) return { error: "A fee allocation has no fee invoice." };
    if (!Number.isFinite(amount) || amount < 0) return { error: "Allocation amounts must be 0 or more." };
    if (amount === 0) continue;
    merged.set(id, round2((merged.get(id) ?? 0) + amount));
  }
  const out: { feeInvoiceId: number; amount: number }[] = [];
  for (const [id, amount] of merged) {
    const inv = open.get(id);
    if (!inv) return { error: `Fee invoice #${id} is not an open fee invoice.` };
    if (inv.customerId !== customerId) return { error: `Fee invoice #${id} is billed to another customer.` };
    if (amount - inv.outstanding >= 0.005) return { error: `Fee invoice #${id} has only Rs. ${inv.outstanding.toFixed(2)} outstanding.` };
    out.push({ feeInvoiceId: id, amount });
  }
  return { allocations: out, total: round2(out.reduce((t, a) => t + a.amount, 0)) };
}

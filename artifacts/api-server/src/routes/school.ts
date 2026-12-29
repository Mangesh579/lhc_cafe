// Step 6a: the barista school (docs/specs/step6-course-fees.md, owner's answers 2026-11-28). Courses and batches (admin
// and head barista), admission (admin, supervisor, head barista) with one fee invoice for the whole fee (FI-, plus TI-
// when the course is taxable and VAT is in force), the instalments as due dates, and the enrolments with what is owed.
// Fees are paid with the existing Record receipt (Receivables), set against the fee invoice.
import { Router } from "express";
import type { Response } from "express";
import { logActivity, rs, bsDay, changes, type ChangeRow } from "../lib/activity";
import { db, feeCreditNotesTable, feeRefundsTable, coursesTable, courseChargesTable, courseBatchesTable, enrolmentsTable, feeScheduleTable, feeInvoicesTable, feeInvoiceLinesTable, feeAllocationsTable, loyaltyCustomersTable, customerReceiptsTable } from "@workspace/db";
import { and, eq, desc, asc, inArray, ne, sql } from "drizzle-orm";
import { authenticate, type AuthRequest } from "../middlewares/auth";
import { once, claimRequest } from "../lib/requestOnce";
import { can as canDo } from "../lib/access";
import { drawerCashError } from "./cash";
import { nepalDay, isDrawerClosed } from "../lib/ledgerData";
import { SchoolCorrectionError, withdrawalDefault, withdraw, cancelAdmission, adjustFee, voidFeeInvoice, voidCreditNote, completeAdmission, receiptUnallocated, createRefund, voidRefund } from "../lib/schoolCorrections";
import { nextVoucherNumber } from "../lib/fiscal";
import { lockGuard } from "../lib/periodLock";
import { round2 } from "../lib/payments";
import { saleVat, saleVatOn, nextTaxInvoiceNumber, SaleVatError } from "../lib/salesVat";
import { validateCourse, validateBatch, admissionFee, buildSchedule, feeInvoices } from "../lib/school";

const router = Router();
const roleOf = (req: AuthRequest) => (req.user?.role as string | undefined) ?? "";
const userOf = (req: AuthRequest) => req.user?.username ?? "user";
const idOf = (raw: string | string[]) => parseInt(Array.isArray(raw) ? raw[0] : raw, 10);
const num = (v: unknown) => parseFloat(String(v ?? 0)) || 0;
// audit 2026-11-29: Number(missing) is NaN, and NaN in a query crashed the route; 0 matches nothing (a clean 400)
const idOrZero = (v: unknown) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : 0; };
function can(req: AuthRequest, res: Response, roles: string[], msg = "The school pages are for the admin, the accountant, supervisors and the head barista."): boolean {
  if (roles.includes(roleOf(req))) return true;
  res.status(403).json({ error: msg }); return false;
}
// "Asha Rai, Barista basics (Batch 3)": the student and the course of an admission
async function admissionOf(enrolmentId: unknown) {
  const [r] = (await db.execute(sql`SELECT s.name AS student, c.name AS course, b.name AS batch FROM enrolments e LEFT JOIN loyalty_customers s ON s.id = e.customer_id
    LEFT JOIN course_batches b ON b.id = e.batch_id LEFT JOIN courses c ON c.id = b.course_id WHERE e.id = ${Number(enrolmentId) || 0}`) as any).rows;
  return r ? `${r.student}, ${r.course} (${r.batch})` : "an admission";
}
const noteText = (n: any) => n ? `, credit note ${n.noteNo} of ${rs(n.total)}` : "";
const viaText = (f: any) => f.paidVia === "drawer" ? "from the cash drawer" : f.paidVia === "cheque" ? "by cheque" : f.paidVia === "receipt" ? "" : "by bank transfer";
class SchoolError extends Error { constructor(public status: number, message: string) { super(message); } }

// ── Courses ──
router.get("/school/courses", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const courses = await db.select().from(coursesTable).orderBy(asc(coursesTable.name));
  const charges = await db.select().from(courseChargesTable).where(eq(courseChargesTable.active, true));
  res.json(courses.map(c => ({ ...c, fee: num(c.fee), charges: charges.filter(x => x.courseId === c.id).map(x => ({ ...x, amount: num(x.amount) })) })));
});

router.post("/school/courses", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const v = validateCourse(req.body);
  if ("error" in v) { res.status(400).json({ error: v.error }); return; }
  const [dup] = await db.select({ id: coursesTable.id }).from(coursesTable).where(eq(coursesTable.code, v.code!));
  if (dup) { res.status(409).json({ error: `Course code ${v.code} is already used.` }); return; }
  const row = await db.transaction(async (tx) => {
    const [c] = await tx.insert(coursesTable).values({ code: v.code!, name: v.name!, fee: String(v.fee), lengthDays: v.lengthDays!, hours: v.hours ?? null, vatTreatment: v.vatTreatment!, createdBy: userOf(req) }).returning();
    for (const ch of v.charges ?? []) await tx.insert(courseChargesTable).values({ courseId: c.id, name: ch.name, amount: String(ch.amount), earned: ch.earned });
    return c;
  });
  logActivity(req, { what: `Added course ${row.name} (${row.code}): fee ${rs(row.fee)}, ${row.lengthDays} days${v.charges?.length ? `, charges ${v.charges.map(ch => `${ch.name} ${rs(ch.amount)}`).join(", ")}` : ""}`, refType: "course", refId: row.id });
  res.status(201).json(row);
});

// A change applies to admissions made after it: every fee invoice already made keeps its own figures
router.patch("/school/courses/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = idOf(req.params.id);
  const v = validateCourse(req.body, true);
  if ("error" in v) { res.status(400).json({ error: v.error }); return; }
  const [c] = await db.select().from(coursesTable).where(eq(coursesTable.id, id));
  if (!c) { res.status(404).json({ error: "Course not found" }); return; }
  if (v.code && v.code !== c.code) { res.status(400).json({ error: "The course code cannot change." }); return; }
  await db.transaction(async (tx) => {
    const set: Record<string, unknown> = { updatedAt: new Date() };
    for (const k of ["name", "lengthDays", "hours", "vatTreatment", "active"] as const) if (v[k] !== undefined) set[k] = v[k];
    if (v.fee !== undefined) set.fee = String(v.fee);
    await tx.update(coursesTable).set(set).where(eq(coursesTable.id, id));
    if (v.charges) {
      await tx.update(courseChargesTable).set({ active: false }).where(eq(courseChargesTable.courseId, id));
      for (const ch of v.charges) await tx.insert(courseChargesTable).values({ courseId: id, name: ch.name, amount: String(ch.amount), earned: ch.earned });
    }
  });
  const [row] = await db.select().from(coursesTable).where(eq(coursesTable.id, id));
  const ch = changes([["name", c.name, row.name], ["fee", c.fee, row.fee, rs], ["days", c.lengthDays, row.lengthDays], ["hours", c.hours, row.hours], ["VAT", c.vatTreatment, row.vatTreatment], ["active", c.active ? "yes" : "no", row.active ? "yes" : "no"]] as ChangeRow[]);
  logActivity(req, { what: `Changed course ${row.name}${ch ? `: ${ch}` : ""}${v.charges ? `${ch ? "," : ":"} charges now ${v.charges.map(x => `${x.name} ${rs(x.amount)}`).join(", ") || "none"}` : ""}`, refType: "course", refId: id });
  res.json(row);
});

// ── Batches ──
router.get("/school/batches", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const rows = await db.select({ b: courseBatchesTable, course: coursesTable.name, code: coursesTable.code, fee: coursesTable.fee }).from(courseBatchesTable)
    .leftJoin(coursesTable, eq(coursesTable.id, courseBatchesTable.courseId)).orderBy(desc(courseBatchesTable.startDate), desc(courseBatchesTable.id)).limit(300);
  const counts = await db.select({ batchId: enrolmentsTable.batchId, n: sql<number>`count(*)::int` }).from(enrolmentsTable)
    .where(inArray(enrolmentsTable.status, ["admitted", "completed"])).groupBy(enrolmentsTable.batchId);
  const by = new Map(counts.map(c => [c.batchId, c.n]));
  res.json(rows.map(r => ({ ...r.b, course: r.course, courseCode: r.code, courseFee: num(r.fee), students: by.get(r.b.id) ?? 0 })));
});

router.post("/school/batches", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const [c] = await db.select().from(coursesTable).where(eq(coursesTable.id, idOrZero(req.body?.courseId)));
  if (!c || !c.active) { res.status(400).json({ error: "Choose an active course." }); return; }
  const v = validateBatch(req.body, c.lengthDays);
  if ("error" in v) { res.status(400).json({ error: v.error }); return; }
  const [row] = await db.insert(courseBatchesTable).values({ courseId: c.id, ...v, createdBy: userOf(req) }).returning();
  logActivity(req, { what: `Added batch ${row.name} of ${c.name}: ${bsDay(row.startDate)} to ${bsDay(row.endDate)}${row.capacity ? `, ${row.capacity} places` : ""}${row.trainer ? `, trainer ${row.trainer}` : ""}`, refType: "batch", refId: row.id });
  res.status(201).json(row);
});

// The dates are fixed once the batch has started (the earning follows them): after that only the admin, with a reason
router.patch("/school/batches/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = idOf(req.params.id);
  const [b] = await db.select().from(courseBatchesTable).where(eq(courseBatchesTable.id, id));
  if (!b) { res.status(404).json({ error: "Batch not found" }); return; }
  const [c] = await db.select().from(coursesTable).where(eq(coursesTable.id, b.courseId));
  const body = req.body ?? {};
  const v = validateBatch({ name: body.name ?? b.name, startDate: body.startDate ?? b.startDate, endDate: body.endDate ?? (body.startDate ? undefined : b.endDate), capacity: body.capacity !== undefined ? body.capacity : b.capacity, trainer: body.trainer !== undefined ? body.trainer : b.trainer }, c?.lengthDays ?? 1);
  if ("error" in v) { res.status(400).json({ error: v.error }); return; }
  const datesChange = v.startDate !== String(b.startDate) || v.endDate !== String(b.endDate);
  const started = String(b.startDate) <= nepalDay(new Date());
  let datesNote = b.datesNote;
  if (datesChange && started) {
    if (!(await canDo(roleOf(req), "school_setup", "school_batch_dates"))) { res.status(403).json({ error: "The batch has started: your role cannot change its dates (School: Change a started batch's dates). Ask the admin." }); return; }
    const why = String(body.reason ?? "").trim();
    if (!why) { res.status(400).json({ error: "The batch has started: give the reason for changing its dates." }); return; }
    datesNote = `${why} (${userOf(req)}, ${nepalDay(new Date())})`;
  }
  const status = ["planned", "running", "finished", "cancelled"].includes(body.status) ? body.status : b.status;
  // 6c: a batch is cancelled only once each admission on it is cancelled or withdrawn (a credit note each)
  if (status === "cancelled" && b.status !== "cancelled") {
    const [n] = await db.select({ n: sql<number>`count(*)::int` }).from(enrolmentsTable).where(and(eq(enrolmentsTable.batchId, id), eq(enrolmentsTable.status, "admitted")));
    if ((n?.n ?? 0) > 0) { res.status(400).json({ error: `${n.n} student(s) are still admitted on this batch: cancel or withdraw each admission first.` }); return; }
  }
  const [row] = await db.update(courseBatchesTable).set({ ...v, status, datesNote }).where(eq(courseBatchesTable.id, id)).returning();
  const ch = changes([["name", b.name, row.name], ["start", b.startDate, row.startDate, bsDay], ["end", b.endDate, row.endDate, bsDay], ["places", b.capacity, row.capacity], ["trainer", b.trainer, row.trainer], ["status", b.status, row.status]] as ChangeRow[]);
  logActivity(req, { what: `Changed batch ${row.name} of ${c?.name ?? "a course"}${ch ? `: ${ch}` : ""}${datesChange && started ? ` (${String(body.reason ?? "").trim()})` : ""}`, refType: "batch", refId: id });
  res.json(row);
});

// ── Admission ──
async function enrolmentRows(where: any) {
  const rows = await db.select({ e: enrolmentsTable, student: loyaltyCustomersTable.name, phone: loyaltyCustomersTable.phone, batch: courseBatchesTable.name, start: courseBatchesTable.startDate, end: courseBatchesTable.endDate, course: coursesTable.name })
    .from(enrolmentsTable)
    .leftJoin(loyaltyCustomersTable, eq(loyaltyCustomersTable.id, enrolmentsTable.customerId))
    .leftJoin(courseBatchesTable, eq(courseBatchesTable.id, enrolmentsTable.batchId))
    .leftJoin(coursesTable, eq(coursesTable.id, courseBatchesTable.courseId))
    .where(where).orderBy(desc(enrolmentsTable.id)).limit(500);
  const inv = await db.select().from(feeInvoicesTable).where(and(inArray(feeInvoicesTable.enrolmentId, rows.length ? rows.map(r => r.e.id) : [0]), eq(feeInvoicesTable.status, "active")));
  const open = await feeInvoices({ ids: inv.map(i => i.id) });
  return rows.map(r => {
    const f = inv.find(i => i.enrolmentId === r.e.id);
    const o = f ? open.find(x => x.feeInvoiceId === f.id) : null;
    return { ...r.e, standardFee: num(r.e.standardFee), chargesTotal: num(r.e.chargesTotal), discount: num(r.e.discount), netFee: num(r.e.netFee),
      student: r.student, phone: r.phone, batch: r.batch, course: r.course, startDate: r.start, endDate: r.end,
      invoice: f ? { id: f.id, invoiceNo: f.invoiceNo, taxInvoiceNo: f.taxInvoiceNo, total: num(f.total), vatAmount: num(f.vatAmount) } : null,
      paid: o?.allocated ?? 0, owed: o?.outstanding ?? 0, overdue: o?.overdueAmount ?? 0, nextDue: o?.dueDate ?? null };
  });
}

router.get("/school/enrolments", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const conds = [];
  const batchId = Number(req.query.batchId), customerId = Number(req.query.customerId);
  if (Number.isInteger(batchId) && batchId > 0) conds.push(eq(enrolmentsTable.batchId, batchId));
  if (Number.isInteger(customerId) && customerId > 0) conds.push(eq(enrolmentsTable.customerId, customerId));
  res.json(await enrolmentRows(conds.length ? and(...conds) : undefined));
});

router.get("/school/enrolments/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = idOf(req.params.id);
  const [e] = await enrolmentRows(eq(enrolmentsTable.id, id));
  if (!e) { res.status(404).json({ error: "Enrolment not found" }); return; }
  const [billTo] = await db.select().from(loyaltyCustomersTable).where(eq(loyaltyCustomersTable.id, e.billToId));
  const [f] = await db.select().from(feeInvoicesTable).where(eq(feeInvoicesTable.enrolmentId, id));
  const lines = f ? await db.select().from(feeInvoiceLinesTable).where(eq(feeInvoiceLinesTable.invoiceId, f.id)).orderBy(feeInvoiceLinesTable.id) : [];
  const [open] = f ? await feeInvoices({ ids: [f.id] }) : [];
  const receipts = f ? await db.select({ id: customerReceiptsTable.id, voucherNo: customerReceiptsTable.voucherNo, date: customerReceiptsTable.receiptDate, mode: customerReceiptsTable.mode, amount: feeAllocationsTable.amount, status: customerReceiptsTable.status })
    .from(feeAllocationsTable).innerJoin(customerReceiptsTable, eq(customerReceiptsTable.id, feeAllocationsTable.receiptId)).where(eq(feeAllocationsTable.feeInvoiceId, f.id)).orderBy(feeAllocationsTable.id) : [];
  res.json({ ...e, billTo: billTo ? { id: billTo.id, name: billTo.name, pan: billTo.pan ?? null } : null,
    invoiceDetail: f ? { ...f, net: num(f.net), taxable: num(f.taxable), nonTaxable: num(f.nonTaxable), vatAmount: num(f.vatAmount), total: num(f.total), vatRate: f.vatRate == null ? null : num(f.vatRate),
      lines: lines.map(l => ({ ...l, amount: num(l.amount) })) } : null,
    instalments: open?.instalments ?? [], receipts: receipts.map(r => ({ ...r, amount: num(r.amount) })),
    credited: open?.credited ?? 0,
    creditNotes: f ? (await db.select().from(feeCreditNotesTable).where(eq(feeCreditNotesTable.invoiceId, f.id)).orderBy(feeCreditNotesTable.id)).map(n => ({ ...n, fee: num(n.fee), vatAmount: num(n.vatAmount), total: num(n.total), part2350: num(n.part2350), part4100: num(n.part4100) })) : [],
    refunds: (await db.select().from(feeRefundsTable).where(eq(feeRefundsTable.customerId, e.billToId)).orderBy(feeRefundsTable.id)).map(r => ({ ...r, amount: num(r.amount) })) });
});

router.post("/school/enrolments", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const b = req.body ?? {};
  const today = nepalDay(new Date());
  if (!(await lockGuard(res, today, "This admission"))) return;
  const user = userOf(req);
  const mayDiscount = await canDo(roleOf(req), "school", "school_discount");
  try {
    const out = await db.transaction(async (tx) => {
      const [batch] = await tx.select().from(courseBatchesTable).where(eq(courseBatchesTable.id, idOrZero(b.batchId)));
      if (!batch || batch.status === "cancelled" || batch.status === "finished") throw new SchoolError(400, "Choose a batch that is planned or running.");
      const [course] = await tx.select().from(coursesTable).where(eq(coursesTable.id, batch.courseId));
      if (!course || !course.active) throw new SchoolError(400, "The batch's course is not active.");
      // the student: an existing customer, or a new one of kind 'student' (a phone already on the list uses that customer)
      let studentId = Number(b.customerId);
      if (!(Number.isInteger(studentId) && studentId > 0)) {
        const name = String(b.newStudent?.name ?? "").trim().slice(0, 120);
        if (!name) throw new SchoolError(400, "Choose the student, or enter the new student's name.");
        const phone = String(b.newStudent?.phone ?? "").replace(/[^\d+]/g, "").slice(0, 20) || null;
        const [same] = phone ? await tx.select().from(loyaltyCustomersTable).where(eq(loyaltyCustomersTable.phone, phone)).limit(1) : [];
        if (same) studentId = same.id;
        else [{ id: studentId }] = await tx.insert(loyaltyCustomersTable).values({ name, phone, email: String(b.newStudent?.email ?? "").trim() || null, kind: "student" } as any).returning();
      }
      const [student] = await tx.select().from(loyaltyCustomersTable).where(eq(loyaltyCustomersTable.id, studentId));
      if (!student) throw new SchoolError(400, "That student is not on the customer list.");
      const billToId = Number(b.billToId) > 0 ? Number(b.billToId) : studentId;
      const [billTo] = await tx.select().from(loyaltyCustomersTable).where(eq(loyaltyCustomersTable.id, billToId));
      if (!billTo) throw new SchoolError(400, "The sponsor is not on the customer list.");
      const [dup] = await tx.select({ id: enrolmentsTable.id }).from(enrolmentsTable).where(and(eq(enrolmentsTable.customerId, studentId), eq(enrolmentsTable.batchId, batch.id), ne(enrolmentsTable.status, "cancelled")));
      if (dup) throw new SchoolError(409, `${student.name} is already admitted to this batch.`);
      // the fee: the course fee, its charges (all, or the ones chosen), the discount or scholarship (admin, with a reason)
      const all = await tx.select().from(courseChargesTable).where(and(eq(courseChargesTable.courseId, course.id), eq(courseChargesTable.active, true)));
      const chosen = Array.isArray(b.chargeIds) ? all.filter(c => (b.chargeIds as unknown[]).map(Number).includes(c.id)) : all;
      const fee = admissionFee({ fee: num(course.fee) }, chosen.map(c => ({ amount: num(c.amount) })), b.discount);
      if ("error" in fee) throw new SchoolError(400, fee.error);
      const reason = String(b.discount?.reason ?? "").trim().slice(0, 200);
      if (fee.discount > 0 && !mayDiscount) throw new SchoolError(403, "Your role cannot give a discount or scholarship (School: Discount or scholarship at admission). Ask the admin.");
      if (fee.discount > 0 && !reason) throw new SchoolError(400, "Give the reason for the discount or scholarship.");
      // VAT: frozen on the invoice by the course's treatment and the day (5e rules)
      let vat = { taxable: 0, nonTaxable: 0, rate: null as number | null, vat: 0, total: fee.net };
      const v = await saleVatOn(today, tx);
      if (v.active && course.vatTreatment === "taxable") { const s = saleVat(fee.net, v.rate); vat = { taxable: s.taxable, nonTaxable: 0, rate: v.rate, vat: s.vat, total: s.total }; }
      else if (v.active) vat = { taxable: 0, nonTaxable: fee.net, rate: null, vat: 0, total: fee.net };
      const schedule = buildSchedule(b.instalments, vat.total, String(batch.startDate));
      if ("error" in schedule) throw new SchoolError(400, schedule.error);
      const [e] = await tx.insert(enrolmentsTable).values({ customerId: studentId, billToId, batchId: batch.id, admittedOn: today, standardFee: String(fee.standard), chargesTotal: String(fee.charges),
        discount: String(fee.discount), discountReason: fee.discount > 0 ? reason : null, discountBy: fee.discount > 0 ? user : null, netFee: String(fee.net),
        notes: String(b.notes ?? "").trim().slice(0, 300) || null, admittedBy: user }).returning();
      for (const [i, s] of schedule.entries()) await tx.insert(feeScheduleTable).values({ enrolmentId: e.id, instalmentNo: i + 1, dueDate: s.dueDate, amount: String(s.amount) });
      const at = new Date();
      const invoiceNo = await nextVoucherNumber(tx, "FI", "FI", at);
      const taxInvoiceNo = vat.rate != null ? await nextTaxInvoiceNumber(tx, at) : null;
      const [f] = await tx.insert(feeInvoicesTable).values({ invoiceNo, enrolmentId: e.id, customerId: billToId, invoiceDate: today, vatTreatment: course.vatTreatment, net: String(fee.net),
        taxable: String(vat.taxable), nonTaxable: String(vat.nonTaxable), vatRate: vat.rate == null ? null : String(vat.rate), vatAmount: String(vat.vat), total: String(vat.total),
        taxInvoiceNo, taxInvoiceAt: taxInvoiceNo ? at : null, createdBy: user }).returning();
      await tx.insert(feeInvoiceLinesTable).values({ invoiceId: f.id, kind: "course", name: `${course.name} (${batch.name})`, amount: String(fee.standard), earned: "course" });
      for (const c of chosen) await tx.insert(feeInvoiceLinesTable).values({ invoiceId: f.id, kind: "charge", name: c.name, amount: String(round2(num(c.amount))), earned: c.earned });
      if (fee.discount > 0) await tx.insert(feeInvoiceLinesTable).values({ invoiceId: f.id, kind: "discount", name: `Discount: ${reason}`, amount: String(-fee.discount), earned: "course" });
      const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(enrolmentsTable).where(and(eq(enrolmentsTable.batchId, batch.id), inArray(enrolmentsTable.status, ["admitted", "completed"])));
      return { id: e.id, warning: batch.capacity && n > batch.capacity ? `${batch.name} now has ${n} students for ${batch.capacity} places.` : null };
    });
    const [row] = await enrolmentRows(eq(enrolmentsTable.id, out.id));
    const [inv] = await db.select().from(feeInvoicesTable).where(eq(feeInvoicesTable.enrolmentId, out.id));
    logActivity(req, { what: `Admitted ${await admissionOf(out.id)}: fee invoice ${inv?.invoiceNo ?? ""} of ${rs(inv?.total)}${num(row?.discount) > 0 ? `, discount ${rs(row.discount)} (${String(b.discount?.reason ?? "").trim()})` : ""}`, refType: "enrolment", refId: out.id });
    res.status(201).json({ ...row, capacityWarning: out.warning });
  } catch (e: any) {
    if (e instanceof SchoolError) { res.status(e.status).json({ error: e.message }); return; }
    if (e instanceof SaleVatError) { res.status(400).json({ error: e.message }); return; }
    throw e;
  }
});

// ── 6c: withdrawal, fee credit notes, voids, completion, refunds (docs/specs/step6-course-fees.md section 14) ──
const FEE_CORRECT = ["admin", "accountant"];          // withdraw, cancel, refund
async function corrected(res: Response, run: () => Promise<any>) {
  try { res.json(await run()); }
  catch (e: any) {
    if (e instanceof SchoolCorrectionError || e instanceof SchoolError) { res.status(e.status).json({ error: e.message }); return; }
    throw e;
  }
}

router.get("/school/enrolments/:id/withdrawal", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!can(req, res, FEE_CORRECT, "Only the admin or the accountant can withdraw a student.")) return;
  const today = nepalDay(new Date());
  const lastDay = typeof req.query.lastDay === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.query.lastDay) ? req.query.lastDay : today;
  await corrected(res, () => withdrawalDefault(idOf(req.params.id), lastDay, today));
});
router.post("/school/enrolments/:id/withdraw", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!can(req, res, FEE_CORRECT, "Only the admin or the accountant can withdraw a student.")) return;
  const today = nepalDay(new Date());
  if (!(await lockGuard(res, today, "This credit note"))) return;
  await corrected(res, async () => { const out = await db.transaction(tx => withdraw(tx, idOf(req.params.id), req.body ?? {}, today, userOf(req)));
    logActivity(req, { page: "school", action: "change", what: `Withdrew ${await admissionOf(idOf(req.params.id))}, last day ${bsDay(req.body?.lastDay)}${noteText(out.note)}: ${String(req.body?.reason ?? "").trim()}`, refType: "enrolment", refId: idOf(req.params.id) }); return out; });
});
router.post("/school/enrolments/:id/cancel", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!can(req, res, FEE_CORRECT, "Only the admin or the accountant can cancel an admission.")) return;
  const today = nepalDay(new Date());
  if (!(await lockGuard(res, today, "This credit note"))) return;
  await corrected(res, async () => { const out = await db.transaction(tx => cancelAdmission(tx, idOf(req.params.id), req.body?.reason, today, userOf(req)));
    logActivity(req, { page: "school", action: "change", what: `Cancelled the admission of ${await admissionOf(idOf(req.params.id))}${noteText(out.note)}: ${String(req.body?.reason ?? "").trim()}`, refType: "enrolment", refId: idOf(req.params.id) }); return out; });
});
router.post("/school/enrolments/:id/adjust", authenticate, once("school_discount"), async (req: AuthRequest, res: Response): Promise<void> => {
  if (!can(req, res, ["admin"], "Only the admin can give a discount after admission.")) return;
  const today = nepalDay(new Date());
  if (!(await lockGuard(res, today, "This credit note"))) return;
  await corrected(res, async () => { const out = await db.transaction(async tx => { await claimRequest(tx, req); return adjustFee(tx, idOf(req.params.id), req.body?.fee, req.body?.reason, today, userOf(req)); });
    logActivity(req, { page: "school", action: "change", what: `Gave ${await admissionOf(idOf(req.params.id))} a discount of ${rs(req.body?.fee)} after admission${noteText((out as any)?.note)}: ${String(req.body?.reason ?? "").trim()}`, refType: "enrolment", refId: idOf(req.params.id) }); return out; });
});
router.post("/school/enrolments/:id/complete", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await corrected(res, async () => { await db.transaction(tx => completeAdmission(tx, idOf(req.params.id), req.body ?? {}, nepalDay(new Date()), userOf(req)));
    logActivity(req, { what: `Marked ${await admissionOf(idOf(req.params.id))} as completed${req.body?.certificateNo ? `, certificate ${String(req.body.certificateNo).trim()}` : ""}`, refType: "enrolment", refId: idOf(req.params.id) }); return { success: true }; });
});
router.post("/school/fee-invoices/:id/void", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!can(req, res, ["admin"], "Only the admin can void a fee invoice.")) return;
  const [f] = await db.select().from(feeInvoicesTable).where(eq(feeInvoicesTable.id, idOf(req.params.id)));
  if (f && !(await lockGuard(res, f.invoiceDate, `Fee invoice ${f.invoiceNo}`, { alt: "Withdraw or cancel the admission instead (a credit note dated today), or ask the admin to reopen the day." }))) return;
  await corrected(res, async () => { await db.transaction(tx => voidFeeInvoice(tx, idOf(req.params.id), req.body?.reason, nepalDay(new Date()), userOf(req)));
    logActivity(req, { page: "school", action: "change", what: `Voided fee invoice ${f?.invoiceNo} of ${rs(f?.total)} (${await admissionOf(f?.enrolmentId)}): ${String(req.body?.reason ?? "").trim()}`, refType: "fee_invoice", refId: f?.id }); return { success: true }; });
});
router.post("/school/credit-notes/:id/void", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!can(req, res, ["admin"], "Only the admin can void a fee credit note.")) return;
  const [n] = await db.select().from(feeCreditNotesTable).where(eq(feeCreditNotesTable.id, idOf(req.params.id)));
  // QA polish (finding 16): a void cannot be "entered on today's date"
  if (n && !(await lockGuard(res, n.noteDate, `Fee credit note ${n.noteNo}`, { alt: "Ask the admin to reopen the day." }))) return;
  await corrected(res, async () => { await db.transaction(tx => voidCreditNote(tx, idOf(req.params.id), req.body?.reason, userOf(req)));
    logActivity(req, { page: "school", action: "change", what: `Voided fee credit note ${n?.noteNo} of ${rs(n?.total)} (${await admissionOf(n?.enrolmentId)}): ${String(req.body?.reason ?? "").trim()}`, refType: "fee_credit_note", refId: n?.id }); return { success: true }; });
});

router.get("/school/credit-notes", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const enrolmentId = Number(req.query.enrolmentId);
  const rows = await db.select({ n: feeCreditNotesTable, invoiceNo: feeInvoicesTable.invoiceNo, taxInvoiceNo: feeInvoicesTable.taxInvoiceNo, billed: loyaltyCustomersTable.name, billedPan: loyaltyCustomersTable.pan })
    .from(feeCreditNotesTable).innerJoin(feeInvoicesTable, eq(feeInvoicesTable.id, feeCreditNotesTable.invoiceId)).leftJoin(loyaltyCustomersTable, eq(loyaltyCustomersTable.id, feeCreditNotesTable.customerId))
    .where(Number.isInteger(enrolmentId) && enrolmentId > 0 ? eq(feeCreditNotesTable.enrolmentId, enrolmentId) : undefined).orderBy(desc(feeCreditNotesTable.id)).limit(500);
  res.json(rows.map(({ n, ...r }) => ({ ...n, ...r, fee: num(n.fee), vatAmount: num(n.vatAmount), total: num(n.total), part2350: num(n.part2350), part4100: num(n.part4100), defaultFee: n.defaultFee == null ? null : num(n.defaultFee) })));
});

// Receipts with money left for a refund, for one customer (a receipt with TDS is listed but not refundable)
router.get("/school/refundable", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!can(req, res, FEE_CORRECT, "Only the admin or the accountant can refund.")) return;
  const customerId = Number(req.query.customerId);
  if (!Number.isInteger(customerId) || customerId <= 0) { res.status(400).json({ error: "Choose the customer." }); return; }
  const list = await db.select().from(customerReceiptsTable).where(and(eq(customerReceiptsTable.customerId, customerId), eq(customerReceiptsTable.status, "active"))).orderBy(desc(customerReceiptsTable.id));
  const out = [];
  for (const r of list) { const u = await receiptUnallocated(db, r.id); if (u && u.left > 0.004) out.push({ id: r.id, voucherNo: r.voucherNo, date: r.receiptDate, mode: r.mode, amount: num(r.amount), tdsAmount: u.tds, left: u.left, refundable: u.tds < 0.005 }); }
  res.json(out);
});
router.get("/school/refunds", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const customerId = Number(req.query.customerId);
  const rows = await db.select({ f: feeRefundsTable, receiptNo: customerReceiptsTable.voucherNo, customer: loyaltyCustomersTable.name }).from(feeRefundsTable)
    .leftJoin(customerReceiptsTable, eq(customerReceiptsTable.id, feeRefundsTable.receiptId)).leftJoin(loyaltyCustomersTable, eq(loyaltyCustomersTable.id, feeRefundsTable.customerId))
    .where(Number.isInteger(customerId) && customerId > 0 ? eq(feeRefundsTable.customerId, customerId) : undefined).orderBy(desc(feeRefundsTable.id)).limit(500);
  res.json(rows.map(({ f, ...r }) => ({ ...f, ...r, amount: num(f.amount) })));
});
router.post("/school/refunds", authenticate, once("school_refund"), async (req: AuthRequest, res: Response): Promise<void> => {
  if (!can(req, res, FEE_CORRECT, "Only the admin or the accountant can refund.")) return;
  const today = nepalDay(new Date());
  if (!(await lockGuard(res, today, "This refund"))) return;
  if (req.body?.paidVia === "drawer" && await isDrawerClosed(today)) { res.status(400).json({ error: "Today's cash drawer is closed. Ask the admin to reopen it first, or pay by cheque or online." }); return; }
  if (req.body?.paidVia === "drawer") { const short = await drawerCashError(today, Number(req.body?.amount)); if (short) { res.status(400).json({ error: short }); return; } }
  await corrected(res, async () => { const f = await db.transaction(async tx => { await claimRequest(tx, req); return createRefund(tx, req.body ?? {}, today, userOf(req)); });
    const [c] = await db.select({ name: loyaltyCustomersTable.name }).from(loyaltyCustomersTable).where(eq(loyaltyCustomersTable.id, f.customerId));
    logActivity(req, { page: "school", action: "add", what: `Refunded ${rs(f.amount)} to ${c?.name ?? "a customer"} ${viaText(f)}, ${f.voucherNo}: ${f.reason ?? ""}`.replace(/  +/g, " ").replace(/: $/, ""), refType: "fee_refund", refId: f.id }); return f; });
});
router.post("/school/refunds/:id/void", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!can(req, res, ["admin"], "Only the admin can void a refund.")) return;
  const [f] = await db.select().from(feeRefundsTable).where(eq(feeRefundsTable.id, idOf(req.params.id)));
  if (f && !(await lockGuard(res, f.refundDate, `Refund ${f.voucherNo}`, { alt: "Ask the admin to reopen the day." }))) return;
  if (f?.paidVia === "drawer" && await isDrawerClosed(f.refundDate)) { res.status(400).json({ error: "That day's cash drawer is closed. Ask the admin to reopen it first." }); return; }
  await corrected(res, async () => { await db.transaction(tx => voidRefund(tx, idOf(req.params.id), req.body?.reason, userOf(req)));
    logActivity(req, { page: "school", action: "change", what: `Voided refund ${f?.voucherNo} of ${rs(f?.amount)}: ${String(req.body?.reason ?? "").trim()}`, refType: "fee_refund", refId: f?.id }); return { success: true }; });
});

export default router;


// Step 4a: drill-down (docs/specs/step4-reports.md section 3). A journal line opens its entry; an entry opens its source
// document. The document is shown read-only here (its own fields, not ledger figures) with a link to its page; only the
// purchase bill page opens one document from the URL today (/suppliers?bill=<id>). Read-only: SELECTs only.
import { earnedOnDay, earnedBefore } from "../feeEarning";
import { db } from "@workspace/db";
import { sql, type SQL } from "drizzle-orm";
import { round2 } from "../payments";
import { bsLabel } from "../fiscal";
import { kindOf } from "./books";
import { LHC, type Book } from "../books"; // H2b slice 1: an LHC route never opens a Sulimha entry (and the other way)

const num = (v: unknown) => parseFloat(String(v ?? 0)) || 0;
const dayOf = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);
const rows = async (q: SQL): Promise<any[]> => ((await db.execute(q)) as any).rows;
const keyDay = (k: number) => `${String(k).slice(0, 4)}-${String(k).slice(4, 6)}-${String(k).slice(6, 8)}`;
// a moment in Nepal time (UTC+5:45), as people read it
const at = (v: unknown) => v ? new Date(new Date(v as any).getTime() + 345 * 60000).toISOString().slice(0, 16).replace("T", " ") + " Nepal time" : null;

// Every source_type the posting rules use, and where its document lives. A test checks this covers them all.
export const SOURCE_LINKS: Record<string, { page: string; label: string; path: (id: number) => string }> = {
  order: { page: "Order Log", label: "Sale (invoice)", path: () => "/order-log" },
  credit_note: { page: "Receivables", label: "Credit note", path: () => "/receivables" },
  receipt: { page: "Receivables", label: "Receipt voucher", path: () => "/receivables" },
  settlement: { page: "Settlements", label: "Settlement", path: () => "/settlements" },
  purchase_bill: { page: "Suppliers", label: "Purchase bill", path: (id) => `/suppliers?bill=${id}` },
  supplier_payment: { page: "Suppliers", label: "Supplier payment", path: () => "/suppliers" },
  debit_note: { page: "Suppliers", label: "Debit note", path: () => "/suppliers" },
  expense: { page: "Expenses", label: "Expense", path: () => "/expenses" },
  cash_movement: { page: "Cash Drawer", label: "Drawer movement", path: () => "/cash-drawer" },
  cash_close: { page: "Cash Drawer", label: "Drawer close", path: () => "/cash-drawer" },
  card_refund: { page: "Order Log", label: "Card or QR refund", path: () => "/order-log" },
  consumption: { page: "Reports", label: "Consumption of the day", path: (id) => `/reports?consumption=${keyDay(id)}` },
  stock_adjustment: { page: "Inventory", label: "Stock adjustment (Stock Log)", path: () => "/inventory" },
  opening: { page: "Accounting", label: "Opening balances", path: () => "/chart-of-accounts" },
  tax_payment: { page: "Accounting", label: "Tax payment (TDS deposit)", path: () => "/chart-of-accounts" },
  fee_invoice: { page: "School", label: "Fee invoice", path: () => "/school" },
  fee_recognition: { page: "Reports", label: "Course fees earned", path: (id) => `/reports?tab=advance&at=${keyDay(id)}` },
  fee_credit_note: { page: "School", label: "Fee credit note", path: () => "/school" },
  fee_refund: { page: "School", label: "Fee refund", path: () => "/school" },
  payroll_run: { page: "Payroll", label: "Payroll of the month", path: (id) => `/payroll?run=${id}` },
  salary_payment: { page: "Payroll", label: "Salary payment", path: () => "/payroll" },
  staff_advance: { page: "Payroll", label: "Staff advance", path: () => "/payroll" },
};
const MANUAL_LINK = { page: "Accounting", label: "Journal voucher", path: () => "/chart-of-accounts" };
export const linkFor = (sourceType: string | null, sourceId: number | null) => {
  const l = sourceType ? SOURCE_LINKS[sourceType] : MANUAL_LINK;
  return l ? { type: sourceType, id: sourceId, page: l.page, label: l.label, path: l.path(sourceId ?? 0), viewable: !!sourceType && sourceType !== "opening" } : null;
};

async function linesWithNames(entryIds: number[]) {
  if (!entryIds.length) return new Map<number, any[]>();
  const r = await rows(sql`SELECT jl.*, a.name AS account_name, c.name AS customer_name, s.name AS supplier_name FROM journal_lines jl
    JOIN accounts a ON a.code = jl.account_code AND a.book = (SELECT je.book FROM journal_entries je WHERE je.id = jl.entry_id) LEFT JOIN loyalty_customers c ON c.id = jl.customer_id LEFT JOIN suppliers s ON s.id = jl.supplier_id
    WHERE jl.entry_id IN (${sql.join(entryIds.map(i => sql`${i}`), sql`, `)}) ORDER BY jl.entry_id, jl.line_no`);
  const m = new Map<number, any[]>();
  for (const l of r) m.set(Number(l.entry_id), [...(m.get(Number(l.entry_id)) ?? []), { accountCode: l.account_code, accountName: l.account_name, debit: num(l.debit), credit: num(l.credit), memo: l.memo, customerName: l.customer_name, supplierName: l.supplier_name }]);
  return m;
}
const entryOut = (e: any, lines: any[]) => ({ id: Number(e.id), entryNo: e.entry_no, date: dayOf(e.entry_date), dateBs: bsLabel(dayOf(e.entry_date)), voucherType: e.voucher_type, kind: kindOf(e),
  narration: e.narration, sourceType: e.source_type, sourceId: e.source_id == null ? null : Number(e.source_id), sourceRef: e.source_ref, revision: e.revision, createdBy: e.created_by, createdAt: e.created_at, lines });

// One entry: its lines, what it reverses or what reversed it, the other revisions of the same source, and the source link
export async function entryDetail(id: number, book: Book = LHC) {
  const [e] = await rows(sql`SELECT * FROM journal_entries WHERE book = ${book} AND id = ${id}`);
  if (!e) return null;
  const related = e.source_type ? await rows(sql`SELECT * FROM journal_entries WHERE book = ${book} AND source_type = ${e.source_type} AND source_id = ${e.source_id} AND id <> ${id} ORDER BY id`)
    : await rows(sql`SELECT * FROM journal_entries WHERE book = ${book} AND (id = ${e.reverses_entry_id ?? -1} OR reverses_entry_id = ${id}) ORDER BY id`);
  const lines = await linesWithNames([id]);
  return {
    entry: entryOut(e, lines.get(id) ?? []),
    reverses: e.reverses_entry_id ? related.find(r => Number(r.id) === Number(e.reverses_entry_id)) ? { id: Number(e.reverses_entry_id), entryNo: related.find(r => Number(r.id) === Number(e.reverses_entry_id))!.entry_no } : { id: Number(e.reverses_entry_id), entryNo: null } : null,
    reversedBy: (() => { const r = related.find(x => Number(x.reverses_entry_id) === id); return r ? { id: Number(r.id), entryNo: r.entry_no, date: dayOf(r.entry_date) } : null; })(),
    related: related.map(r => ({ id: Number(r.id), entryNo: r.entry_no, date: dayOf(r.entry_date), kind: kindOf(r), revision: r.revision, narration: r.narration })),
    source: linkFor(e.source_type, e.source_id == null ? null : Number(e.source_id)),
  };
}

// The source document, read-only: a title, its fields and its items
type Doc = { title: string; fields: [string, string | number | null][]; items?: { cols: string[]; rows: (string | number | null)[][] } };
const one = async (q: SQL) => (await rows(q))[0];
export async function sourceDocument(type: string, id: number): Promise<Doc | null> {
  const rs = (v: unknown) => v == null ? null : round2(num(v));
  // 5d: what happens to a document's VAT
  const vatField = (vat: unknown, claimed: boolean): [string, string][] => num(vat) > 0 ? [["VAT", claimed ? `Input VAT Rs. ${round2(num(vat)).toFixed(2)} (claimable)` : `Rs. ${round2(num(vat)).toFixed(2)}, VAT stays in cost`]] : [];
  switch (type) {
    case "order": {
      const o = await one(sql`SELECT o.*, c.name AS customer FROM orders o LEFT JOIN loyalty_customers c ON c.id = o.loyalty_customer_id WHERE o.id = ${id}`);
      if (!o) return null;
      const it = await rows(sql`SELECT oi.quantity, oi.unit_price, oi.subtotal, m.name FROM order_items oi LEFT JOIN menu_items m ON m.id = oi.menu_item_id WHERE oi.order_id = ${id} ORDER BY oi.id`);
      return { title: `Invoice ${o.invoice_number ?? `#${id}`}`, fields: [["Paid", at(o.paid_at)], ["Payment", o.payment_method], ["Customer", o.customer], ["Discount", rs(o.discount_amount)], ["VAT", rs(o.vat_amount)], ["Total", rs(o.total_amount)], ["Status", o.payment_status], ["NC for", o.nc_person_name]],
        items: { cols: ["Item", "Qty", "Price", "Amount"], rows: it.map(i => [i.name, Number(i.quantity), rs(i.unit_price), rs(i.subtotal)]) } };
    }
    case "credit_note": {
      const n = await one(sql`SELECT n.*, c.name AS customer, o.invoice_number FROM credit_notes n LEFT JOIN loyalty_customers c ON c.id = n.customer_id LEFT JOIN orders o ON o.id = n.order_id WHERE n.id = ${id}`);
      if (!n) return null;
      const it = await rows(sql`SELECT description, quantity, amount FROM credit_note_items WHERE note_id = ${id} ORDER BY id`);
      return { title: `Credit note ${n.note_no}`, fields: [["Date", dayOf(n.note_date)], ["Against invoice", n.invoice_number], ["Customer", n.customer], ["Kind", n.kind], ["Reason", n.reason], ["VAT", rs(n.vat_amount)], ["Total", rs(n.total)], ["Status", n.status], ["Void reason", n.void_reason]],
        items: { cols: ["Item", "Qty", "Amount"], rows: it.map(i => [i.description, Number(i.quantity), rs(i.amount)]) } };
    }
    case "receipt": {
      const r = await one(sql`SELECT r.*, c.name AS customer FROM customer_receipts r LEFT JOIN loyalty_customers c ON c.id = r.customer_id WHERE r.id = ${id}`);
      return r ? { title: `Receipt ${r.voucher_no}`, fields: [["Date", dayOf(r.receipt_date)], ["Customer", r.customer], ["Mode", r.mode], ["Bank", r.bank_account], ["Reference", r.reference], ["Amount", rs(r.amount)], ...(Number(r.tds_amount) > 0 ? [["TDS withheld", rs(r.tds_amount)], ["Settles", rs(Number(r.amount) + Number(r.tds_amount))], ["TDS certificate", r.tds_reference ?? "waiting for certificate"]] as [string, string][] : []), ["Status", r.status], ["Void reason", r.void_reason]] } : null;
    }
    case "settlement": {
      const s = await one(sql`SELECT * FROM settlements WHERE id = ${id}`);
      return s ? { title: `Settlement #${id}`, fields: [["Machine", s.machine], ["Sales day", dayOf(s.sales_day)], ["Settled on", dayOf(s.settled_on)], ["Bank", s.bank_account], ["Gross", rs(s.gross)], ["Received", rs(s.received)], ["Charge", rs(s.charge)], ["Reference", s.reference], ["Status", s.status]] } : null;
    }
    case "purchase_bill": {
      const b = await one(sql`SELECT * FROM purchase_bills WHERE id = ${id}`);
      if (!b) return null;
      const it = await rows(sql`SELECT item_name, quantity, unit, rate, line_total FROM purchase_bill_items WHERE bill_id = ${id} AND replaced_by IS NULL ORDER BY id`);
      if (b.kind === "cash_voucher") return { title: `Cash voucher (no bill) ${b.pj_number}`, fields: [["Bought from", b.supplier_name], ["Bought by", b.cv_bought_by], ["Why no bill", [b.cv_reason, b.cv_reason_note].filter(Boolean).join(": ")], ["Date", dayOf(b.bill_date)], ["Paid via", "petty cash (the drawer)"], ["Total", rs(b.total)], ["Reviewed by the accountant", b.cv_reviewed_by ?? "not yet"], ["Status", b.status]],
        items: { cols: ["Item", "Qty", "Rate", "Amount"], rows: it.map(i => [i.item_name, `${num(i.quantity)} ${i.unit ?? ""}`.trim(), rs(i.rate), rs(i.line_total)]) } };
      return { title: `Purchase bill ${b.pj_number}`, fields: [["Supplier", b.supplier_name], ["PAN", b.supplier_pan], ["Bill no.", b.bill_number], ["Date", dayOf(b.bill_date)], ["Terms", b.terms], ["Paid via", b.paid_via], ...vatField(b.vat_amount, !!b.input_vat_claimed), ["Total", rs(b.total)], ["Status", b.status]],
        items: { cols: ["Item", "Qty", "Rate", "Amount"], rows: it.map(i => [i.item_name, `${num(i.quantity)} ${i.unit ?? ""}`.trim(), rs(i.rate), rs(i.line_total)]) } };
    }
    case "supplier_payment": {
      const p = await one(sql`SELECT p.*, s.name AS supplier FROM supplier_payments p LEFT JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = ${id}`);
      return p ? { title: `Supplier payment ${p.voucher_no}`, fields: [["Supplier", p.supplier], ["Date", dayOf(p.payment_date)], ["Paid via", p.paid_via], ["From account", p.paid_from_account], ["Reference", p.reference], ["Amount", rs(p.amount)], ["Status", p.status]] } : null;
    }
    case "debit_note": {
      const n = await one(sql`SELECT n.*, s.name AS supplier, b.input_vat_claimed FROM debit_notes n LEFT JOIN suppliers s ON s.id = n.supplier_id LEFT JOIN purchase_bills b ON b.id = n.bill_id WHERE n.id = ${id}`);
      if (!n) return null;
      const it = await rows(sql`SELECT item_name, quantity, unit, line_total FROM debit_note_items WHERE debit_note_id = ${id} ORDER BY id`);
      return { title: `Debit note ${n.note_no}`, fields: [["Supplier", n.supplier], ["Date", dayOf(n.note_date)], ["Reason", n.reason], ...vatField(n.vat_amount, !!n.input_vat_claimed), ["Total", rs(n.total)], ["Status", n.status]],
        items: { cols: ["Item", "Qty", "Amount"], rows: it.map(i => [i.item_name, `${num(i.quantity)} ${i.unit ?? ""}`.trim(), rs(i.line_total)]) } };
    }
    case "expense": {
      const x = await one(sql`SELECT * FROM expenses WHERE id = ${id}`);
      return x ? { title: `Expense #${id}${x.voucher_no ? ` (${x.voucher_no})` : ""}`, fields: [["Date", dayOf(x.expense_date)], ["Category", x.category], ["Vendor", x.vendor], ["Description", x.description], ["Bill no.", x.bill_number], ["Paid by", x.payment_method], ["From the drawer", x.paid_from_drawer ? "yes" : "no"], ["Bank", x.bank_account], ["Amount", rs(x.amount)], ...vatField(x.vat_amount, !!x.input_vat_claimed), ["Status", x.status]] } : null;
    }
    case "cash_movement": {
      const m = await one(sql`SELECT * FROM cash_movements WHERE id = ${id}`);
      return m ? { title: `Drawer movement #${id}`, fields: [["Day", dayOf(m.day)], ["Kind", m.kind], ["Amount", rs(m.amount)], ["Bank", m.bank_account], ["Account", m.account_code], ["Description", m.description], ["Reference", m.reference], ["Status", m.status]] } : null;
    }
    case "cash_close": {
      const d = await one(sql`SELECT * FROM cash_days WHERE day = ${keyDay(id)}`);
      return d ? { title: `Drawer of ${keyDay(id)}`, fields: [["Opening", rs(d.opening_balance)], ["Expected", rs(d.expected_closing)], ["Counted", rs(d.counted_closing)], ["Difference", rs(d.difference)], ["Status", d.status], ["Note", d.note], ["Closed by", d.closed_by]] } : null;
    }
    case "stock_adjustment": {
      const l = await one(sql`SELECT l.*, i.name, i.unit, i.department FROM inventory_logs l LEFT JOIN inventory_items i ON i.id = l.inventory_item_id WHERE l.id = ${id}`);
      return l ? { title: `Stock adjustment #${id}`, fields: [["Ingredient", l.name], ["Department", l.department], ["Change", `${num(l.change_amount)} ${l.unit ?? ""}`.trim()], ["Stock before", num(l.stock_before)], ["Stock after", num(l.stock_after)], ["Cost per unit", l.unit_cost == null ? null : num(l.unit_cost)], ["Reason", l.reason], ["By", l.changed_by], ["When", at(l.created_at)]] } : null;
    }
    case "tax_payment": {
      const t = await one(sql`SELECT * FROM tax_payments WHERE id = ${id}`);
      return t ? { title: `Tax payment ${t.voucher_no}`, fields: [["Kind", t.kind === "tds_deposit" ? "TDS deposit" : "VAT payment"], ["For", `${t.bs_year}-${String(t.bs_month).padStart(2, "0")}`], ["Paid on", dayOf(t.payment_date)], ["Bank", t.bank_account], ["Reference", t.reference], ["Amount", rs(t.amount)], ["Status", t.status], ["Void reason", t.void_reason]] } : null;
    }
    case "fee_invoice": {
      const f = await one(sql`SELECT f.*, c.name AS billed, s.name AS student, b.name AS batch FROM fee_invoices f LEFT JOIN loyalty_customers c ON c.id = f.customer_id
        LEFT JOIN enrolments e ON e.id = f.enrolment_id LEFT JOIN loyalty_customers s ON s.id = e.customer_id LEFT JOIN course_batches b ON b.id = e.batch_id WHERE f.id = ${id}`);
      return f ? { title: `Fee invoice ${f.invoice_no}`, fields: [["Date", dayOf(f.invoice_date)], ["Billed to", f.billed], ["Student", f.student], ["Batch", f.batch], ["Tax invoice", f.tax_invoice_no],
        ["Fee before VAT", rs(f.net)], ["VAT", rs(f.vat_amount)], ["Total", rs(f.total)], ["VAT treatment", f.vat_treatment], ["Status", f.status]] } : null;
    }
    case "fee_credit_note": {
      const n = await one(sql`SELECT n.*, f.invoice_no, f.tax_invoice_no, c.name AS billed FROM fee_credit_notes n JOIN fee_invoices f ON f.id = n.invoice_id LEFT JOIN loyalty_customers c ON c.id = n.customer_id WHERE n.id = ${id}`);
      return n ? { title: `Fee credit note ${n.note_no}`, fields: [["Date", dayOf(n.note_date)], ["On", n.tax_invoice_no ?? n.invoice_no], ["Billed to", n.billed], ["Kind", n.kind],
        ["Fee before VAT", rs(n.fee)], ["Unearned part (2350)", rs(n.part_2350)], ["Earned days (4100)", rs(n.part_4100)], ["VAT", rs(n.vat_amount)], ["Total", rs(n.total)], ["Reason", n.reason], ["By", n.created_by], ["Status", n.status], ["Void reason", n.void_reason]] } : null;
    }
    case "fee_refund": {
      const r = await one(sql`SELECT f.*, r.voucher_no AS receipt_no, c.name AS customer FROM fee_refunds f LEFT JOIN customer_receipts r ON r.id = f.receipt_id LEFT JOIN loyalty_customers c ON c.id = f.customer_id WHERE f.id = ${id}`);
      return r ? { title: `Fee refund ${r.voucher_no}`, fields: [["Date", dayOf(r.refund_date)], ["To", r.customer], ["From receipt", r.receipt_no], ["Amount", rs(r.amount)],
        ["Paid", r.paid_via === "drawer" ? `From the drawer (${r.cv_no ?? ""})` : `${r.paid_via} (${r.bank_account ?? ""})`], ["Reference", r.reference], ["Reason", r.reason], ["By", r.created_by], ["Status", r.status], ["Void reason", r.void_reason]] } : null;
    }
    case "payroll_run": {
      const r = await one(sql`SELECT r.*, (SELECT count(*) FROM payslips p WHERE p.run_id = r.id) AS n, (SELECT COALESCE(sum(gross), 0) FROM payslips p WHERE p.run_id = r.id) AS gross,
        (SELECT COALESCE(sum(net), 0) FROM payslips p WHERE p.run_id = r.id) AS net, (SELECT COALESCE(sum(tds), 0) FROM payslips p WHERE p.run_id = r.id) AS tds FROM payroll_runs r WHERE r.id = ${id}`);
      return r ? { title: `Payroll ${r.bs_year}-${String(r.bs_month).padStart(2, "0")}`, fields: [["From", dayOf(r.from_day)], ["To", dayOf(r.to_day)], ["Status", r.status], ["Payslips", Number(r.n)],
        ["Gross pay", rs(r.gross)], ["TDS", rs(r.tds)], ["Net pay", rs(r.net)], ["Approved by", r.approved_by], ["Approved at", at(r.approved_at)], ["Note", r.note]] } : null;
    }
    case "salary_payment": {
      const p = await one(sql`SELECT p.*, e.name FROM salary_payments p LEFT JOIN employees e ON e.id = p.employee_id WHERE p.id = ${id}`);
      return p ? { title: `Salary payment ${p.voucher_no}`, fields: [["Date", dayOf(p.payment_date)], ["Employee", p.name], ["Amount", rs(p.amount)], ["Paid", p.paid_via === "drawer" ? "From the drawer" : `${p.paid_via} (${p.bank_account ?? ""})`],
        ["Reference", p.reference], ["By", p.created_by], ["Status", p.status], ["Void reason", p.void_reason]] } : null;
    }
    case "card_refund": {
      const r = await one(sql`SELECT c.*, o.invoice_number, o.tax_invoice_no FROM card_refunds c JOIN orders o ON o.id = c.order_id WHERE c.id = ${id}`);
      return r ? { title: `Card or QR refund #${id}`, fields: [["Date", dayOf(r.day)], ["Bill", r.tax_invoice_no ?? r.invoice_number ?? `order #${r.order_id}`], ["Kind", r.kind === "cancel" ? "Bill cancelled" : "Bill credited"],
        ["Paid by", r.mode], ["Refunded", r.method === "bank" ? `By bank transfer (${r.bank_account})` : "On the machine (nets that day's settlement)"], ["Amount", rs(r.amount)], ["Reason", r.reason], ["By", r.created_by]] } : null;
    }
    case "staff_advance": {
      const a = await one(sql`SELECT a.*, e.name FROM staff_advances a LEFT JOIN employees e ON e.id = a.employee_id WHERE a.id = ${id}`);
      return a ? { title: `Staff advance ${a.voucher_no ?? `#${id} (opening)`}`, fields: [["Date", dayOf(a.advance_date)], ["Employee", a.name], ["Kind", a.kind], ["Amount", rs(a.amount)], ["Monthly instalment", rs(a.instalment)],
        ["Paid", a.paid_via ? (a.paid_via === "drawer" ? "From the drawer" : `${a.paid_via} (${a.bank_account ?? ""})`) : "Opening balance"], ["Reason", a.reason], ["Status", a.status], ["Void reason", a.void_reason]] } : null;
    }
    case "fee_recognition": {
      const day = keyDay(id);
      const { list, total } = await earnedOnDay(day);
      const before = await earnedBefore(day);
      return { title: `Course fees earned to ${day}`, fields: [["Earned to date", total], ["Earned before", before], ["This entry", Math.round((total - before) * 100) / 100],
        ...list.map(r => [`${r.invoiceNo} ${r.student ?? ""} (${r.course ?? ""}, ${r.batch ?? ""})`, `${r.given}/${r.total} days: Rs. ${r.earned.toFixed(2)} of ${r.net.toFixed(2)}`] as [string, string])] };
    }
    case "consumption": {
      const c = await consumptionView(keyDay(id));
      return { title: `Consumption of ${keyDay(id)}`, fields: [["Entries", c.entries.length], ["In force", c.entries.find(e => e.inForce)?.entryNo ?? null]] };
    }
    default: return null;
  }
}

// The Consumption view: every consumption entry of a day (the posted one, any reversal and correction), from the journal
export async function consumptionView(day: string) {
  const key = Number(day.replace(/-/g, ""));
  const es = await rows(sql`SELECT * FROM journal_entries WHERE book = ${LHC} AND source_type = 'consumption' AND source_id = ${key} ORDER BY id`);
  const lines = await linesWithNames(es.map(e => Number(e.id)));
  const reversed = new Set(es.filter(e => e.reverses_entry_id).map(e => Number(e.reverses_entry_id)));
  return { day, dayBs: bsLabel(day), entries: es.map(e => ({ ...entryOut(e, lines.get(Number(e.id)) ?? []), inForce: e.kind === "post" && !reversed.has(Number(e.id)) })) };
}

// IRD registration pack (owner, 2026-12-02): the Sales Register, the Purchase Register and the Audit Trail, for any range of
// Nepal days (they do not need the ledger: IRD asks for them from the first bill). Read-only; every figure is the one frozen
// on the document. A credit or debit note is its own negative line on its own date; a cancelled or voided document stays in
// the list with no amount, so the numbering can be followed.
import { db } from "@workspace/db";
import { sql, type SQL } from "drizzle-orm";
import { bsLabel } from "../fiscal";
import { paisa } from "../reportFormat";
import { LHC } from "../books"; // H2b slice 1: LHC's figures only

const rows = async (q: SQL): Promise<any[]> => ((await db.execute(q)) as any).rows;
const num = (v: unknown) => parseFloat(String(v ?? 0)) || 0;
const NP = "Asia/Kathmandu";
// a "timestamp without time zone" column holds UTC (the server runs on Etc/UTC)
const ndayTz = (tz: SQL) => sql`to_char(${tz} AT TIME ZONE ${NP}, 'YYYY-MM-DD')`;

export type RegisterLine = {
  day: string; dayBs: string; billNo: string; ref: string | null; party: string | null; pan: string | null;
  total: number; nonTaxable: number; taxable: number; vat: number; status: string; kind: string;
  exports?: number; discount?: number; // Schedule 6 Sales Book columns (IRD build 1): no exports; the discount already taken off the taxable amount
};
const sumOf = (lines: RegisterLine[]) => {
  const t = { total: 0, nonTaxable: 0, taxable: 0, vat: 0, exports: 0, discount: 0 };
  for (const l of lines) { t.total += l.total; t.nonTaxable += l.nonTaxable; t.taxable += l.taxable; t.vat += l.vat; t.exports += l.exports ?? 0; t.discount += l.discount ?? 0; }
  return { total: paisa(t.total), nonTaxable: paisa(t.nonTaxable), taxable: paisa(t.taxable), vat: paisa(t.vat), exports: paisa(t.exports), discount: paisa(t.discount) };
};
// within a day: invoices and bills first, then credit and debit notes, each in number order
const NOTE_KINDS = new Set(["credit_note", "fee_credit_note", "debit_note"]);
const byDayThenNo = (a: RegisterLine, b: RegisterLine) => a.day.localeCompare(b.day) || Number(NOTE_KINDS.has(a.kind)) - Number(NOTE_KINDS.has(b.kind)) || a.billNo.localeCompare(b.billNo, undefined, { numeric: true });
// a document with VAT: its taxable part and VAT; without VAT: the whole amount is non-taxable
const split = (total: number, vat: number, taxable: number | null, sign = 1) => vat > 0
  ? { total: paisa(sign * total), nonTaxable: paisa(sign * Math.max(0, total - vat - (taxable ?? total - vat))), taxable: paisa(sign * (taxable ?? total - vat)), vat: paisa(sign * vat) }
  : { total: paisa(sign * total), nonTaxable: paisa(sign * total), taxable: 0, vat: 0 };
const zero = { total: 0, nonTaxable: 0, taxable: 0, vat: 0 };

// ── Sales Register (IRD Sales Book): every sales invoice, fee invoice and credit note in the range ──
export async function salesRegister(from: string, to: string) {
  const when = sql`COALESCE(o.paid_at AT TIME ZONE 'UTC', o.backdated_at AT TIME ZONE 'UTC', o.created_at)`;
  const orders = await rows(sql`SELECT o.id, o.invoice_number, o.tax_invoice_no, o.tax_invoice_kind, o.payment_status, o.is_nc, o.total_amount, o.vat_amount, o.taxable_amount, o.discount_amount,
      ${ndayTz(when)} AS day, COALESCE(o.other_party_name, c.name) AS buyer, COALESCE(o.other_party_pan, c.pan) AS pan, o.nc_person_name
    FROM orders o LEFT JOIN loyalty_customers c ON c.id = o.loyalty_customer_id
    WHERE o.invoice_number IS NOT NULL AND ${ndayTz(when)} BETWEEN ${from} AND ${to}`);
  const notes = await rows(sql`SELECT n.note_no, n.note_date, n.kind, n.subtotal, n.vat_amount, n.total, n.status, o.invoice_number, o.tax_invoice_no, c.name AS buyer, c.pan
    FROM credit_notes n JOIN orders o ON o.id = n.order_id LEFT JOIN loyalty_customers c ON c.id = n.customer_id
    WHERE n.note_date BETWEEN ${from} AND ${to}`);
  const fees = await rows(sql`SELECT f.invoice_no, f.tax_invoice_no, f.invoice_date, f.total, f.vat_amount, f.taxable, f.status, c.name AS buyer, c.pan
    FROM fee_invoices f LEFT JOIN loyalty_customers c ON c.id = f.customer_id WHERE f.invoice_date BETWEEN ${from} AND ${to}`);
  const feeNotes = await rows(sql`SELECT n.note_no, n.note_date, n.fee, n.vat_amount, n.total, n.status, f.invoice_no, f.tax_invoice_no, c.name AS buyer, c.pan
    FROM fee_credit_notes n JOIN fee_invoices f ON f.id = n.invoice_id LEFT JOIN loyalty_customers c ON c.id = n.customer_id WHERE n.note_date BETWEEN ${from} AND ${to}`);

  const lines: RegisterLine[] = [];
  for (const o of orders) {
    const day = String(o.day), paid = o.payment_status === "paid";
    const status = !paid ? String(o.payment_status) : o.is_nc ? "complimentary (NC)" : o.tax_invoice_kind === "abbreviated" ? "abbreviated tax invoice" : o.tax_invoice_no ? "tax invoice" : "invoice";
    const amounts = paid && !o.is_nc ? split(num(o.total_amount), num(o.vat_amount), o.taxable_amount == null ? null : num(o.taxable_amount)) : zero;
    lines.push({ day, dayBs: bsLabel(day), billNo: o.tax_invoice_no ?? o.invoice_number, ref: o.tax_invoice_no ? o.invoice_number : null,
      party: o.is_nc ? (o.nc_person_name ?? null) : o.tax_invoice_kind === "abbreviated" ? null : (o.buyer ?? null), pan: o.is_nc ? null : (o.pan ?? null), ...amounts, exports: 0, discount: paid && !o.is_nc ? paisa(num(o.discount_amount)) : 0, status, kind: "sale" });
  }
  for (const n of notes) {
    const active = n.status === "active";
    lines.push({ day: String(n.note_date), dayBs: bsLabel(String(n.note_date)), billNo: n.note_no, ref: n.tax_invoice_no ?? n.invoice_number, party: n.buyer ?? null, pan: n.pan ?? null,
      ...(active ? split(num(n.total), num(n.vat_amount), num(n.subtotal), -1) : zero),
      status: !active ? "credit note voided" : n.kind === "cancel" ? "credit note (invoice cancelled)" : n.kind === "reissue" ? "credit note (moved to the right customer)" : "credit note (sales return)", kind: "credit_note" });
  }
  for (const f of fees) {
    const live = f.status !== "void";
    lines.push({ day: String(f.invoice_date), dayBs: bsLabel(String(f.invoice_date)), billNo: f.tax_invoice_no ?? f.invoice_no, ref: f.tax_invoice_no ? f.invoice_no : null, party: f.buyer ?? null, pan: f.pan ?? null,
      ...(live ? split(num(f.total), num(f.vat_amount), f.taxable == null ? null : num(f.taxable)) : zero), status: live ? "course fee invoice" : "fee invoice voided", kind: "fee" });
  }
  for (const n of feeNotes) {
    const active = n.status === "active";
    lines.push({ day: String(n.note_date), dayBs: bsLabel(String(n.note_date)), billNo: n.note_no, ref: n.tax_invoice_no ?? n.invoice_no, party: n.buyer ?? null, pan: n.pan ?? null,
      ...(active ? split(num(n.total), num(n.vat_amount), num(n.fee), -1) : zero), status: active ? "fee credit note" : "fee credit note voided", kind: "fee_credit_note" });
  }
  lines.sort(byDayThenNo);
  return { from, to, fromBs: bsLabel(from), toBs: bsLabel(to), lines, count: lines.length, totals: sumOf(lines) };
}

// ── Purchase Register (IRD Purchase Book): purchase bills, debit notes, and expenses with a supplier's bill ──
export async function purchaseRegister(from: string, to: string) {
  const bills = await rows(sql`SELECT pj_number, bill_number, bill_date, supplier_name, supplier_pan, subtotal, vat_amount, total, bill_type, status
    FROM purchase_bills WHERE kind = 'purchase' AND bill_date BETWEEN ${from} AND ${to}`);
  const dns = await rows(sql`SELECT d.note_no, d.note_date, d.subtotal, d.vat_amount, d.total, d.status, b.bill_number, b.supplier_name, b.supplier_pan, b.bill_type
    FROM debit_notes d JOIN purchase_bills b ON b.id = d.bill_id WHERE d.note_date BETWEEN ${from} AND ${to}`);
  const exps = await rows(sql`SELECT id, bill_number, voucher_no, expense_date, vendor, supplier_pan, amount, vat_amount, bill_type, category, status
    FROM expenses WHERE bill_number IS NOT NULL AND btrim(bill_number) <> '' AND purchase_bill_id IS NULL AND debit_note_id IS NULL AND inventory_item_id IS NULL
      AND expense_date BETWEEN ${from} AND ${to}`);
  const lines: RegisterLine[] = [];
  for (const b of bills) {
    const live = b.status === "active", vat = b.bill_type === "vat" ? num(b.vat_amount) : 0;
    lines.push({ day: String(b.bill_date), dayBs: bsLabel(String(b.bill_date)), billNo: b.bill_number, ref: b.pj_number, party: b.supplier_name, pan: b.supplier_pan,
      ...(live ? split(num(b.total), vat, vat > 0 ? num(b.subtotal) : null) : zero), status: live ? (b.bill_type === "vat" ? "VAT bill" : "PAN bill") : "voided", kind: "purchase" });
  }
  for (const d of dns) {
    const live = d.status === "active", vat = d.bill_type === "vat" ? num(d.vat_amount) : 0;
    lines.push({ day: String(d.note_date), dayBs: bsLabel(String(d.note_date)), billNo: d.note_no, ref: d.bill_number, party: d.supplier_name, pan: d.supplier_pan,
      ...(live ? split(num(d.total), vat, vat > 0 ? num(d.subtotal) : null, -1) : zero), status: live ? "debit note (purchase return)" : "debit note voided", kind: "debit_note" });
  }
  for (const e of exps) {
    const live = e.status === "active", vat = e.bill_type === "vat" ? num(e.vat_amount) : 0;
    lines.push({ day: String(e.expense_date), dayBs: bsLabel(String(e.expense_date)), billNo: e.bill_number, ref: e.voucher_no ?? `Expense #${e.id}`, party: e.vendor ?? null, pan: e.supplier_pan ?? null,
      ...(live ? split(num(e.amount), vat, null) : zero), status: live ? `expense: ${e.category}` : "expense voided", kind: "expense" });
  }
  lines.sort(byDayThenNo);
  return { from, to, fromBs: bsLabel(from), toBs: bsLabel(to), lines, count: lines.length, totals: sumOf(lines) };
}

// ── Audit Trail: who did what to a bill or a book, and when (newest first) ──
export type AuditLine = { at: string; day: string; dayBs: string; time: string; user: string | null; action: string; document: string | null; detail: string | null };
const AUDIT_LIMIT = 20000;
// Build 4 / E1: Sulimha's and the hotel's own audit_log actions, one definition for the Sulimha audit trail and the Data
// export "Audit log": "sulimha ..." (any case, so "Sulimha VAT switch" too) and "hotel ...", and the three hotel_ actions. Never
// LHC's or the café's, and never the shared admin actions (backup_requested, data_exported, logins).
export const sulimhaAuditAction = (col: SQL) => sql`(lower(${col}) LIKE 'sulimha %' OR ${col} LIKE 'hotel %' OR ${col} IN ('hotel_guest_renamed', 'hotel_channel_changed', 'hotel_payment_voided'))`;
// R3 (owner, 2026-12-07): LHC's trail leaves out Sulimha's actions (audit actions "sulimha ..."); Sulimha's own trail (Hotel >
// Accounts) shows those, with its own day reopens and month closes. One audit log, two views, never mixed. F2 (2026-12-15) adds the
// hotel's invoices, credit notes, payments and voids, prints and reprints, booking history, guest renames and channel changes.
async function sulimhaAuditTrail(from: string, to: string, opts: { user?: string; hideGuestIds?: boolean }) {
  const u = (x: SQL) => sql`(${x} AT TIME ZONE 'UTC')`;
  const parts: SQL[] = [
    // the renames and channel changes are relabelled below, and voids come from hotel_payments
    sql`SELECT at, username AS who, action, ref AS doc, detail FROM audit_log WHERE ${sulimhaAuditAction(sql`action`)} AND action NOT IN ('hotel_guest_renamed', 'hotel_channel_changed', 'hotel_payment_voided')`,
    // F2 (owner, 2026-12-15): the hotel's documents, prints, voids and booking history, from their own insert-only rows
    sql`SELECT at, username, CASE action WHEN 'hotel_guest_renamed' THEN 'guest renamed' ELSE 'booking channel changed' END, ref, detail FROM audit_log WHERE action IN ('hotel_guest_renamed', 'hotel_channel_changed')`,
    sql`SELECT ${u(sql`i.created_at`)}, i.created_by, CASE WHEN i.kind = 'tax_invoice' THEN 'tax invoice issued' ELSE 'invoice issued' END, i.invoice_no,
        'Rs ' || i.total || ', ' || i.buyer_name || COALESCE(', booking #' || i.reservation_id, ', counter sale') FROM hotel_invoices i`,
    sql`SELECT ${u(sql`n.created_at`)}, n.created_by, 'credit note issued', n.note_no, 'on ' || i.invoice_no || ', Rs ' || n.total || ': ' || n.reason FROM hotel_credit_notes n JOIN hotel_invoices i ON i.id = n.invoice_id`,
    sql`SELECT ${u(sql`p.created_at`)}, p.created_by, 'payment recorded (' || p.kind || ')', COALESCE(p.receipt_no, 'payment #' || p.id),
        'Rs ' || p.amount || ' by ' || p.mode || COALESCE(', booking #' || p.reservation_id, '') FROM hotel_payments p`,
    sql`SELECT ${u(sql`p.voided_at`)}, p.voided_by, 'payment voided', COALESCE(p.receipt_no, 'payment #' || p.id), 'Rs ' || p.amount || ': ' || p.void_reason FROM hotel_payments p WHERE p.voided_at IS NOT NULL`,
    sql`SELECT ${u(sql`l.printed_at`)}, l.printed_by, CASE WHEN l.copy_no = 0 THEN replace(l.doc_type, '_', ' ') || ' printed' ELSE replace(l.doc_type, '_', ' ') || ' reprinted: Copy of Original (' || l.copy_no || ')' END,
        COALESCE(CASE l.doc_type WHEN 'invoice' THEN (SELECT invoice_no FROM hotel_invoices WHERE id = l.doc_id) WHEN 'credit_note' THEN (SELECT note_no FROM hotel_credit_notes WHERE id = l.doc_id)
          WHEN 'receipt' THEN (SELECT receipt_no FROM hotel_payments WHERE id = l.doc_id) END, replace(l.doc_type, '_', ' ') || ' #' || l.doc_id), l.reason FROM hotel_print_log l`,
    // the booking history; renames and channel changes come from audit_log above, voids from hotel_payments
    // Build 5 Part D: an IRD login never sees a guest's ID number (a booking edit keeps the old and new one in its detail)
    sql`SELECT ${u(sql`e.created_at`)}, e.user_name, 'booking: ' || replace(e.event, '_', ' '), 'booking #' || e.reservation_id,
        CASE WHEN ${opts.hideGuestIds === true} AND (e.detail::jsonb ? 'idNo' OR e.detail::jsonb ->> 'field' = 'idNo') THEN '(guest ID details hidden)' ELSE left(e.detail::text, 300) END
        FROM hotel_reservation_events e WHERE e.event NOT IN ('guest_renamed', 'channel_changed', 'payment_voided')`,
    sql`SELECT ${u(sql`r.reopened_at`)}, r.reopened_by, 'posted day reopened', r.day::text, r.reason FROM day_reopens r WHERE r.book = 'sulimha'`,
    sql`SELECT ${u(sql`p.closed_at`)}, p.closed_by, 'month closed', p.bs_year || '-' || lpad(p.bs_month::text, 2, '0'), p.note FROM period_closes p WHERE p.book = 'sulimha' AND p.closed_at IS NOT NULL`,
  ];
  return auditLines(from, to, opts, parts);
}
export async function auditTrail(from: string, to: string, opts: { user?: string; book?: "lhc" | "sulimha"; hideGuestIds?: boolean } = {}) {
  if (opts.book === "sulimha") return sulimhaAuditTrail(from, to, opts);
  const u = (x: SQL) => sql`(${x} AT TIME ZONE 'UTC')`; // timestamp without time zone (UTC) -> timestamptz
  const parts: SQL[] = [
    // F5: month_reopened is the period_closes line below; hotel_payment_voided belongs to Sulimha's trail (LHC's stays as it was)
    sql`SELECT at, username AS who, action, ref AS doc, detail FROM audit_log WHERE action NOT LIKE 'sulimha %' AND action NOT IN ('month_reopened', 'hotel_payment_voided')`,
    sql`SELECT ${u(sql`o.paid_at`)}, o.paid_by, CASE WHEN o.is_nc THEN 'complimentary bill issued' WHEN o.tax_invoice_kind = 'abbreviated' THEN 'abbreviated tax invoice issued' WHEN o.tax_invoice_no IS NOT NULL THEN 'tax invoice issued' ELSE 'invoice issued' END,
        COALESCE(o.tax_invoice_no || ' / ', '') || o.invoice_number, 'Order #' || o.id || ', Rs ' || o.total_amount || ', ' || CASE WHEN o.payment_method = 'split' THEN 'split' ELSE COALESCE((SELECT m.old_method FROM payment_method_changes m WHERE m.order_id = o.id ORDER BY m.id LIMIT 1), o.payment_method) END FROM orders o WHERE o.paid_at IS NOT NULL AND o.invoice_number IS NOT NULL`,
    sql`SELECT ${u(sql`l.created_at`)}, l.printed_by, 'bill reprinted: Copy of Original (' || COALESCE(l.copy_no::text, '?') || ')', COALESCE(o.tax_invoice_no, o.invoice_number, 'Order #' || l.order_id), l.reason FROM bill_print_logs l LEFT JOIN orders o ON o.id = l.order_id`,
    sql`SELECT ${u(sql`c.created_at`)}, c.created_by, 'bill corrected (' || c.correction_type || ')', COALESCE(o.invoice_number, 'Order #' || c.original_order_id), c.reason || ' (Rs ' || c.amount || ')' FROM order_corrections c LEFT JOIN orders o ON o.id = c.original_order_id`,
    // 086: the issued line above keeps the method the bill was paid with; each correction is its own line
    sql`SELECT m.changed_at, m.changed_by, 'payment method corrected', COALESCE(o.invoice_number, 'Order #' || m.order_id) || CASE WHEN m.tax_invoice THEN ' (tax invoice)' ELSE '' END, 'Rs ' || m.amount || ' from ' || m.old_method || ' to ' || m.new_method || ': ' || m.reason FROM payment_method_changes m JOIN orders o ON o.id = m.order_id`,
    sql`SELECT ${u(sql`k.cancelled_at`)}, k.cancelled_by, CASE WHEN k.kind = 'kot' THEN 'KOT cancelled' ELSE 'item removed from an open bill' END, 'Order #' || k.order_id || COALESCE(' KOT ' || k.kot_number, ''), k.items_text || ': ' || k.reason FROM order_kot_cancellations k`,
    sql`SELECT n.created_at, n.created_by, 'credit note issued', n.note_no, 'on ' || COALESCE(o.tax_invoice_no, o.invoice_number) || ', Rs ' || n.total || ': ' || n.reason FROM credit_notes n LEFT JOIN orders o ON o.id = n.order_id`,
    sql`SELECT n.voided_at, n.voided_by, 'credit note voided', n.note_no, n.void_reason FROM credit_notes n WHERE n.voided_at IS NOT NULL`,
    sql`SELECT r.created_at, r.created_by, 'receipt issued', r.voucher_no, 'Rs ' || r.amount || ' by ' || r.mode FROM customer_receipts r`,
    sql`SELECT r.voided_at, r.voided_by, 'receipt voided', r.voucher_no, r.void_reason FROM customer_receipts r WHERE r.voided_at IS NOT NULL`,
    sql`SELECT ${u(sql`f.created_at`)}, f.created_by, 'fee invoice issued', COALESCE(f.tax_invoice_no || ' / ', '') || f.invoice_no, 'Rs ' || f.total FROM fee_invoices f`,
    sql`SELECT ${u(sql`f.voided_at`)}, f.voided_by, 'fee invoice voided', f.invoice_no, f.void_reason FROM fee_invoices f WHERE f.voided_at IS NOT NULL`,
    sql`SELECT ${u(sql`n.created_at`)}, n.created_by, 'fee credit note issued', n.note_no, 'Rs ' || n.total || ': ' || n.reason FROM fee_credit_notes n`,
    sql`SELECT ${u(sql`n.voided_at`)}, n.voided_by, 'fee credit note voided', n.note_no, n.void_reason FROM fee_credit_notes n WHERE n.voided_at IS NOT NULL`,
    sql`SELECT ${u(sql`r.created_at`)}, r.created_by, 'refund paid', r.voucher_no, 'Rs ' || r.amount || ': ' || r.reason FROM fee_refunds r`,
    // Build 13: a cash voucher is the café's own record of a purchase without a bill, never shown as a purchase bill
    sql`SELECT b.created_at, b.created_by, CASE WHEN b.kind = 'cash_voucher' THEN 'cash voucher (no bill) entered' ELSE 'purchase bill entered' END, b.pj_number,
      CASE WHEN b.kind = 'cash_voucher' THEN 'bought from ' || b.supplier_name || ', no bill, Rs ' || b.total ELSE b.supplier_name || ' bill ' || b.bill_number || ', Rs ' || b.total END FROM purchase_bills b`,
    sql`SELECT b.voided_at, b.voided_by, CASE WHEN b.kind = 'cash_voucher' THEN 'cash voucher (no bill) voided' ELSE 'purchase bill voided' END, b.pj_number, b.void_reason FROM purchase_bills b WHERE b.voided_at IS NOT NULL`,
    sql`SELECT d.created_at, d.created_by, 'debit note issued', d.note_no, 'Rs ' || d.total || ': ' || d.reason FROM debit_notes d`,
    sql`SELECT d.voided_at, d.voided_by, 'debit note voided', d.note_no, d.void_reason FROM debit_notes d WHERE d.voided_at IS NOT NULL`,
    sql`SELECT p.created_at, p.created_by, 'supplier payment', p.voucher_no, 'Rs ' || p.amount FROM supplier_payments p`,
    sql`SELECT p.voided_at, p.voided_by, 'supplier payment voided', p.voucher_no, p.void_reason FROM supplier_payments p WHERE p.voided_at IS NOT NULL`,
    sql`SELECT ${u(sql`e.voided_at`)}, e.voided_by, 'expense voided', COALESCE(e.voucher_no, e.bill_number, 'Expense #' || e.id), e.void_reason FROM expenses e WHERE e.voided_at IS NOT NULL`,
    sql`SELECT ${u(sql`r.reopened_at`)}, r.reopened_by, 'posted day reopened', r.day::text, r.reason FROM day_reopens r WHERE r.book = ${LHC}`,
    sql`SELECT ${u(sql`p.closed_at`)}, p.closed_by, 'month closed', p.bs_year || '-' || lpad(p.bs_month::text, 2, '0'), p.note FROM period_closes p WHERE p.book = ${LHC} AND p.closed_at IS NOT NULL`,
    sql`SELECT ${u(sql`p.reopened_at`)}, p.reopened_by, 'month reopened', p.bs_year || '-' || lpad(p.bs_month::text, 2, '0'), p.reopen_reason FROM period_closes p WHERE p.book = ${LHC} AND p.reopened_at IS NOT NULL`,
    sql`SELECT ${u(sql`d.closed_at`)}, d.closed_by, 'cash drawer closed', d.day::text, 'difference Rs ' || COALESCE(d.difference::text, '0') FROM cash_days d WHERE d.closed_at IS NOT NULL`,
  ];
  return auditLines(from, to, opts, parts);
}
async function auditLines(from: string, to: string, opts: { user?: string }, parts: SQL[]) {
  const union = sql.join(parts.map(p => sql`(${p})`), sql` UNION ALL `);
  const list = await rows(sql`SELECT * FROM (SELECT x.at, x.who, x.action, x.doc, x.detail FROM (${union}) AS x(at, who, action, doc, detail)) y
    WHERE y.at IS NOT NULL AND ${ndayTz(sql`y.at`)} BETWEEN ${from} AND ${to} ${opts.user ? sql`AND y.who = ${opts.user}` : sql``}
    ORDER BY y.at DESC LIMIT ${AUDIT_LIMIT + 1}`);
  const lines: AuditLine[] = list.slice(0, AUDIT_LIMIT).map(r => {
    const at = new Date(r.at), local = new Date(at.getTime() + 345 * 60000).toISOString();
    const day = local.slice(0, 10);
    return { at: at.toISOString(), day, dayBs: bsLabel(day), time: local.slice(11, 19), user: r.who ?? null, action: String(r.action), document: r.doc ?? null, detail: r.detail ?? null };
  });
  return { from, to, fromBs: bsLabel(from), toBs: bsLabel(to), lines, count: lines.length, truncated: list.length > AUDIT_LIMIT, limit: AUDIT_LIMIT };
}

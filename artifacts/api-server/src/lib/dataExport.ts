// Build 3 Part D (procedure 6 ठ): Data export. A fixed allowlist of data sets, each with its own named columns and nothing
// else: never users, password hashes, tokens, sessions, API keys, guest ID numbers or any column not listed here
// (dataExport.test.ts fails on a column named like password, token, secret, hash or id_no). Excel and XML; the two report-type
// sets (master bill, corrected and cancelled) also keep their PDF (the existing /reports/export routes). Each export writes
// one audit_log line (data_exported: who, which set, the range, the rows).
import { db } from "@workspace/db";
import { sql, type SQL } from "drizzle-orm";
import ExcelJS from "exceljs";
import { isDemo, WATERMARK } from "./demo";
import { sulimhaAuditAction } from "./reports/irdRegisters";

export type Col = { name: string; type?: "text" | "number" | "date" | "datetime" | "boolean" };
export type DataSet = { key: string; label: string; columns: Col[]; pdfReport?: string; load: (from: string, to: string, limit: number) => Promise<Record<string, unknown>[]> };

export const MAX_ROWS = 50000; // shortcut: one request builds the whole file in memory; past this, export by shorter ranges
export const MAX_DAYS = 400;
export class DataExportError extends Error { constructor(public status: number, msg: string) { super(msg); } }

async function rows(q: SQL): Promise<Record<string, unknown>[]> { const r = await db.execute(q); return ((r as any).rows ?? r) as any[]; }
const npt = (c: SQL) => sql`((${c} AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kathmandu')`; // stored UTC -> Nepal time
const npDay = (c: SQL) => sql`(${npt(c)})::date`;
const nptz = (c: SQL) => sql`(${c} AT TIME ZONE 'Asia/Kathmandu')`; // timestamptz -> Nepal time
const isoTz = (c: SQL) => sql`to_char(${nptz(c)}, 'YYYY-MM-DD"T"HH24:MI:SS"+05:45"')`;
const iso = (c: SQL) => sql`to_char(${npt(c)}, 'YYYY-MM-DD"T"HH24:MI:SS"+05:45"')`;
const T = (name: string): Col => ({ name }), N = (name: string): Col => ({ name, type: "number" }), D = (name: string): Col => ({ name, type: "date" }),
  DT = (name: string): Col => ({ name, type: "datetime" }), B = (name: string): Col => ({ name, type: "boolean" });

export const DATASETS: DataSet[] = [
  { key: "hotel-invoices", label: "Hotel invoices with lines", columns: [T("invoice_no"), T("kind"), D("invoice_date"), T("buyer_name"), T("buyer_pan"), T("buyer_address"), T("seller_pan"),
      T("room"), D("arrival"), D("departure"), N("invoice_net"), N("invoice_vat"), N("invoice_total"), T("created_by"), DT("created_at"),
      N("line_no"), T("line_kind"), D("night"), T("description"), N("quantity"), N("amount"), N("net"), N("vat"), B("includes_vat")],
    load: (f, t, lim) => rows(sql`SELECT i.invoice_no, i.kind, i.invoice_date::text AS invoice_date, i.buyer_name, i.buyer_pan, i.buyer_address, i.seller_pan, i.room,
        i.arrival::text AS arrival, i.departure::text AS departure, i.net AS invoice_net, i.vat AS invoice_vat, i.total AS invoice_total, i.created_by, ${iso(sql`i.created_at`)} AS created_at,
        row_number() OVER (PARTITION BY i.id ORDER BY l.id) AS line_no, l.kind AS line_kind, l.night::text AS night, l.description, l.quantity, l.amount, l.net, l.vat, l.includes_vat
      FROM hotel_invoices i JOIN hotel_invoice_lines l ON l.invoice_id = i.id WHERE i.invoice_date BETWEEN ${f} AND ${t} ORDER BY i.invoice_date, i.invoice_no, l.id LIMIT ${lim}`) },
  { key: "hotel-credit-notes", label: "Credit notes with lines", columns: [T("note_no"), T("invoice_no"), D("note_date"), T("note_kind"), T("reason"), N("note_net"), N("note_vat"), N("note_total"),
      T("created_by"), DT("created_at"), N("line_no"), T("description"), N("amount"), N("net"), N("vat")],
    load: (f, t, lim) => rows(sql`SELECT n.note_no, i.invoice_no, n.note_date::text AS note_date, n.kind AS note_kind, n.reason, n.net AS note_net, n.vat AS note_vat, n.total AS note_total,
        n.created_by, ${iso(sql`n.created_at`)} AS created_at, row_number() OVER (PARTITION BY n.id ORDER BY c.id) AS line_no, il.description, c.amount, c.net, c.vat
      FROM hotel_credit_notes n JOIN hotel_invoices i ON i.id = n.invoice_id JOIN hotel_credit_note_lines c ON c.note_id = n.id LEFT JOIN hotel_invoice_lines il ON il.id = c.invoice_line_id
      WHERE n.note_date BETWEEN ${f} AND ${t} ORDER BY n.note_date, n.note_no, c.id LIMIT ${lim}`) },
  { key: "hotel-payments", label: "Payments", columns: [T("receipt_no"), D("day"), T("kind"), T("mode"), T("bank"), N("amount"), N("usd_amount"), T("reference"), T("reason"),
      N("booking_no"), T("counter_sale_invoice_no"), T("status"), T("void_reason"), T("voided_by"), T("created_by"), DT("created_at")],
    load: (f, t, lim) => rows(sql`SELECT p.receipt_no, p.day::text AS day, p.kind, p.mode, p.bank, p.amount, p.usd_amount, p.reference, p.reason, p.reservation_id AS booking_no,
        ci.invoice_no AS counter_sale_invoice_no, p.status, p.void_reason, p.voided_by, p.created_by, ${iso(sql`p.created_at`)} AS created_at
      FROM hotel_payments p LEFT JOIN hotel_invoices ci ON ci.id = p.invoice_id WHERE p.day BETWEEN ${f} AND ${t} ORDER BY p.day, p.id LIMIT ${lim}`) },
  { key: "hotel-print-log", label: "Print log", columns: [DT("printed_at"), T("printed_by"), T("document_type"), T("document_no"), N("copy_no"), T("reason")],
    load: (f, t, lim) => rows(sql`SELECT ${iso(sql`l.printed_at`)} AS printed_at, l.printed_by, l.doc_type AS document_type,
        COALESCE(CASE l.doc_type WHEN 'invoice' THEN (SELECT invoice_no FROM hotel_invoices WHERE id = l.doc_id) WHEN 'credit_note' THEN (SELECT note_no FROM hotel_credit_notes WHERE id = l.doc_id)
          WHEN 'receipt' THEN (SELECT receipt_no FROM hotel_payments WHERE id = l.doc_id) END, l.doc_type || ' #' || l.doc_id) AS document_no, l.copy_no, l.reason
      FROM hotel_print_log l WHERE ${npDay(sql`l.printed_at`)} BETWEEN ${f} AND ${t} ORDER BY l.printed_at, l.id LIMIT ${lim}`) },
  // the IP address is left out on purpose (not needed to read the trail)
  { key: "audit-log", label: "Audit log (Sulimha and the hotel)", columns: [DT("at"), T("user"), T("action"), T("document"), T("detail")],
    load: (f, t, lim) => rows(sql`SELECT ${isoTz(sql`a.at`)} AS at, a.username AS "user", a.action, a.ref AS document, a.detail
      FROM audit_log a WHERE ${sulimhaAuditAction(sql`a.action`)} AND (${nptz(sql`a.at`)})::date BETWEEN ${f} AND ${t} ORDER BY a.at, a.id LIMIT ${lim}`) }, // Build 4: Sulimha's actions only
  { key: "master-bill", label: "Master bill (Schedule 5)", pdfReport: "hotel-master-bill",
    columns: [T("Fiscal Year"), T("Bill_no"), T("Customer_name"), T("Customer_Pan"), D("Bill_Date"), N("Amount"), N("Discount"), N("Taxable_Amount"), N("Tax_Amount"), N("Total_Amount"),
      T("Sync with IRD"), B("IS_Bill_Printed"), B("Is_bill_Active"), T("Printed_Time"), T("Entered_By"), T("Printed_by"), B("Is_realtime"), T("Payment_Method"), N("VAT_Refund_Amount"),
      T("Transaction Id"), T("Document"), T("Against invoice")],
    load: async (f, t, lim) => {
      const { hotelMasterBill } = await import("./reports/hotelRegisters");
      return (await hotelMasterBill(f, t)).lines.slice(0, lim).map((l: any) => ({ ...l, Document: l.document, "Against invoice": l.againstInvoice }));
    } },
  { key: "corrections", label: "Corrected and cancelled", pdfReport: "hotel-corrections", columns: [DT("at"), T("user"), T("action"), T("document"), T("detail")],
    load: async (f, t, lim) => {
      const { hotelCorrections } = await import("./reports/hotelRegisters");
      return (await hotelCorrections(f, t)).lines.slice(0, lim).map((l: any) => ({ at: l.at, user: l.user, action: l.action, document: l.document, detail: l.detail }));
    } },
  { key: "sulimha-journal", label: "Sulimha's journal entries", columns: [T("entry_no"), D("entry_date"), T("voucher_type"), T("fiscal_year"), T("narration"), T("source_type"), T("source_ref"),
      N("revision"), N("line_no"), T("account_code"), T("account_name"), N("debit"), N("credit"), T("memo"), T("created_by")],
    load: (f, t, lim) => rows(sql`SELECT e.entry_no, e.entry_date::text AS entry_date, e.voucher_type, e.fiscal_year, e.narration, e.source_type, e.source_ref, e.revision,
        l.line_no, l.account_code, a.name AS account_name, l.debit, l.credit, l.memo, e.created_by
      FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id LEFT JOIN accounts a ON a.code = l.account_code
      WHERE e.book = 'sulimha' AND e.entry_date BETWEEN ${f} AND ${t} ORDER BY e.entry_date, e.entry_no, l.line_no LIMIT ${lim}`) },
];
export const datasetOf = (key: string) => DATASETS.find(d => d.key === key);

const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s));
export function exportRange(q: Record<string, unknown>) {
  const from = String(q.from ?? ""), to = String(q.to ?? "");
  if (!isDay(from) || !isDay(to)) throw new DataExportError(400, "Choose the dates: from and to, like 2026-12-01.");
  if (from > to) throw new DataExportError(400, "The start date is after the end date.");
  if ((Date.parse(to) - Date.parse(from)) / 86400000 > MAX_DAYS) throw new DataExportError(400, `Choose at most ${MAX_DAYS} days; export a longer period in parts.`);
  return { from, to };
}

// Only the listed columns, each value in its column's form (numbers as numbers, dates as ISO text, true/false)
function shape(set: DataSet, r: Record<string, unknown>) {
  const o: Record<string, string | number | boolean | null> = {};
  for (const c of set.columns) {
    const v = r[c.name];
    o[c.name] = v == null || v === "" ? null : c.type === "number" ? Number(v) : c.type === "boolean" ? v === true || v === "t" || v === "true"
      : c.type === "date" ? String(v).slice(0, 10) : c.type === "datetime" ? (v instanceof Date ? v.toISOString() : String(v)) : String(v);
  }
  return o;
}

export async function loadSet(set: DataSet, from: string, to: string) {
  const got = await set.load(from, to, MAX_ROWS + 1);
  if (got.length > MAX_ROWS) throw new DataExportError(413, `More than ${MAX_ROWS.toLocaleString("en-IN")} rows in this range. Choose a shorter period and export it in parts.`);
  return got.map(r => shape(set, r));
}

// An XML element name from a column name: letters, digits, _ . - only, never starting with a digit, "-" or "."
export const xmlName = (s: string) => { const n = s.replace(/[^A-Za-z0-9_.-]/g, "_"); return /^[A-Za-z_]/.test(n) ? n : `_${n}`; };
const xmlText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, ""); // characters XML 1.0 cannot carry

export function toXml(set: DataSet, data: Record<string, unknown>[], range: { from: string; to: string }) {
  const out = ['<?xml version="1.0" encoding="UTF-8"?>'];
  if (isDemo()) out.push(`<!-- ${WATERMARK.replace(/--/g, "-")}: demo data (DEMO_MODE) -->`);
  out.push(`<dataset name="${xmlText(set.key)}" label="${xmlText(set.label)}" from="${range.from}" to="${range.to}" rows="${data.length}">`);
  for (const r of data) {
    out.push("  <row>");
    for (const c of set.columns) { const v = r[c.name]; const n = xmlName(c.name); out.push(v == null ? `    <${n}/>` : `    <${n}>${xmlText(String(v))}</${n}>`); }
    out.push("  </row>");
  }
  out.push("</dataset>");
  return out.join("\n") + "\n";
}

export async function toXlsx(set: DataSet, data: Record<string, unknown>[], range: { from: string; to: string }) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(set.label.slice(0, 31));
  if (isDemo()) ws.addRow([`${WATERMARK}: demo data (DEMO_MODE)`]);
  ws.addRow(set.columns.map(c => c.name)).font = { bold: true };
  for (const r of data) ws.addRow(set.columns.map(c => r[c.name] ?? null));
  set.columns.forEach((c, i) => { ws.getColumn(i + 1).width = Math.min(40, Math.max(10, c.name.length + 2)); if (c.type === "number") ws.getColumn(i + 1).numFmt = "#,##0.00"; });
  wb.title = `${set.label} ${range.from} to ${range.to}`;
  return Buffer.from(await wb.xlsx.writeBuffer());
}

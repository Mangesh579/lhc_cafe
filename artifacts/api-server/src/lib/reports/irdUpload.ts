// Build 17 (owner, 2026-12-21; IRD circular ref 12, 2078/05/05, "upload the sales book and purchase book"): Sulimha's sales
// book for one BS month as the Excel file the Taxpayer Portal takes. The circular asks for Excel only, BS dates as yyyy.mm.dd,
// one month's whole data per upload with sales and purchases in separate files, and a file for a month with no sales too.
// The layout is IRD's sales book template, sheet "Nepali SB" (बिक्री खाता, Rule 23(1)(ja)), as saved in
// docs/ird/source/ird-sales-book-template-DRAFT.xlsx: one sheet, rows 1 to 6 the headings, the data from row 7, cells in
// General format. DRAFT: that file is a public copy, not yet compared with the owner's Taxpayer Portal download, so the file
// says DRAFT (row 3, blank in the template, and the file name) and is not upload-ready (irdUpload.test.ts checks the headings).
// What goes in: the month's paper invoices and credit notes (lib/sulimhaPaper.ts) and the app's invoices and credit notes
// dated on or after the go-live date (before it, and while it is not set, app invoices are tests). A void is left out.
import ExcelJS from "exceljs";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { bsMonthRange, bsDotted, fiscalLabel } from "../fiscal";
import { hotelSalesRegister } from "./hotelRegisters";
import { goLiveDate } from "../sulimhaPaper";
import { registeredOn } from "../sulimhaPurchases";

import { UPLOAD_DRAFT, UPLOAD_DRAFT_NOTE, MIXED_ITEMS, TAXPAYER, SB_SHEET, SB_HEAD, SB_MERGES, PB_SHEET, PB_HEAD, PB_MERGES } from "./irdTemplates";
export { UPLOAD_DRAFT };

const r2 = (n: number) => Math.round(n * 100) / 100;

// what counts in the sales book: a paper line, or an app document of an invoice from the go-live date (a credit note follows its
// invoice: one made after the go-live on a test invoice is a test too). A void is left out.
export const inSalesBook = (l: any, goLive: string | null) => !/void/.test(l.status) && (l.source === "paper" || (!!goLive && (l.invoiceDay ?? l.day) >= goLive));
export async function salesUploadLines(year: number, month: number, ex: any = db) {
  const m = bsMonthRange(year, month);
  const goLive = await goLiveDate(ex), regOn = await registeredOn(ex);
  const reg = await hotelSalesRegister(m.fromDay < regOn ? regOn : m.fromDay, m.toDay, ex); // the book starts at Sulimha's VAT registration
  const lines = reg.lines.filter((l: any) => inSalesBook(l, goLive));
  // an app invoice's items: one item gives its name, quantity and unit ("night" for room nights, "nos" otherwise), more than one "विविध सामान"; credit notes and paper lines
  // carry no items here (description and quantity are optional for e-invoice taxpayers)
  const nos = lines.filter((l: any) => l.source !== "paper" && !l.against).map((l: any) => l.billNo);
  const items = new Map<string, { n: number; name: string; qty: number; kind: string }>();
  if (nos.length) {
    const r: any = await ex.execute(sql`SELECT i.invoice_no, COUNT(*)::int AS n, MIN(l.description) AS name, SUM(l.quantity)::float AS qty, MIN(l.kind) AS kind
      FROM hotel_invoices i JOIN hotel_invoice_lines l ON l.invoice_id = i.id
      WHERE l.amount >= 0 AND i.invoice_no IN (${sql.join(nos.map((n: string) => sql`${n}`), sql`, `)}) GROUP BY i.invoice_no`);
    for (const x of (r.rows ?? r)) items.set(x.invoice_no, { n: x.n, name: x.name, qty: x.qty, kind: x.kind });
  }
  return { month: m, goLive, lines, items };
}

// IRD's template sheet with its headings (rows 1 to 6 as saved), the DRAFT note in row 3 while unverified, the taxpayer line
// in row 4, and the data from row 7 in General format (empty cells stay empty)
async function bookWorkbook(t: { sheet: string; head: Record<number, string[]>; merges: string[] }, year: number, month: number, rows: (string | number | null)[][]) {
  const { sulimha } = await import("../hotelFolio");
  const s = await sulimha(db);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(t.sheet);
  for (const [r, texts] of Object.entries(t.head)) texts.forEach((x, c) => { ws.getCell(Number(r), c + 1).value = x; });
  if (UPLOAD_DRAFT) ws.getCell("A3").value = UPLOAD_DRAFT_NOTE;
  const mm = String(month).padStart(2, "0");
  ws.getCell("A4").value = TAXPAYER(s.pan ?? "", s.name, fiscalLabel(new Date(`${bsMonthRange(year, month).fromDay}T12:00:00Z`)), `${year}.${mm}`);
  for (const m of t.merges) ws.mergeCells(m);
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
const fileOf = (book: string, year: number, month: number) => `Sulimha_${book}_${year}.${String(month).padStart(2, "0")}${UPLOAD_DRAFT ? "_DRAFT" : ""}.xlsx`;

// shortcut: one file per month, no split at IRD's 100 MB limit (a month of Sulimha's sales is a few hundred rows); split when a month nears it
export async function salesUploadWorkbook(year: number, month: number): Promise<{ buffer: Buffer; fileName: string; rows: number; nil: boolean; label: string }> {
  const d = await salesUploadLines(year, month);
  const rows = (d.lines as any[]).map(l => {
    const it = l.source !== "paper" && !l.against ? d.items.get(l.billNo) : undefined;
    // the BS date and the PAN are text, amounts numbers
    return [bsDotted(l.day), l.billNo, l.party || null, l.pan || null, it ? (it.n > 1 ? MIXED_ITEMS : it.name) : null, it && it.n === 1 ? it.qty : null,
      it && it.n === 1 ? (it.kind === "night" ? "night" : "nos") : null, // owner: the unit wherever a quantity is filled
      r2(l.total), r2(l.nonTaxable), r2(l.taxable), r2(l.vat), r2(l.exports ?? 0), null, null, null];
  });
  return { buffer: await bookWorkbook({ sheet: SB_SHEET, head: SB_HEAD, merges: SB_MERGES }, year, month, rows), fileName: fileOf("SalesBook", year, month), rows: rows.length, nil: !rows.length, label: d.month.label };
}

// Build 17: the purchase book of one BS month (the purchases its return claims, and the voids done in it) as IRD's "Nepali PB".
// Non-claimable purchases are in the total (I) only: the template has no column for them.
export async function purchaseUploadWorkbook(year: number, month: number): Promise<{ buffer: Buffer; fileName: string; rows: number; nil: boolean; label: string }> {
  const { purchaseBookMonth } = await import("../sulimhaPurchases");
  const b = await purchaseBookMonth(db, year, month);
  const z = (n: number) => r2(n);
  const rows = b.rows.map(r => [bsDotted(r.day), r.billNo, r.noticeNo, r.supplierName, r.supplierPan, r.description, r.quantity, r.unit,
    z(r.total), z(r.exempt), z(r.localValue), z(r.localVat), z(r.importValue), z(r.importVat), z(r.capitalValue), z(r.capitalVat)]);
  return { buffer: await bookWorkbook({ sheet: PB_SHEET, head: PB_HEAD, merges: PB_MERGES }, year, month, rows), fileName: fileOf("PurchaseBook", year, month), rows: rows.length, nil: !rows.length, label: bsMonthRange(year, month).label };
}

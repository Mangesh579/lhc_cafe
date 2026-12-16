// Step 10 H2a: Sulimha's A4 PDFs (owner, 2026-12-02): invoice / tax invoice, credit note, receipt and the guest statement.
// The original is copy 0; a reprint says "Copy of Original (n)" like LHC's bills. Built with the same pdfmake fonts as the
// report exports (Latin text only).
// Layout (owner, 2026-12-07, "less congested"): a header band (seller left; title, number, date and copy label right), two
// boxes side by side (who / what), an items table with 6pt padding and light rules whose heading repeats on a new page, a
// totals box on the right (Total on a heavier rule), "In words" on its own line, 8pt notes, and the signature 40pt below.
import PdfPrinter from "pdfmake";
import { FONTS, BUSINESS } from "./reportExport";
import { bsWithAd, nepalStamp, pdfDrawable } from "./reportFormat";
import { fmt, rupeesInWords, MODE_LABEL, ID_LABEL, type Folio } from "./hotelFolio";
import { SOFTWARE_NAME } from "./brand";
import { pdfWatermark } from "./demo";

const t = (s: unknown) => { const v = String(s ?? ""); return pdfDrawable(v) ? v : v.replace(/[^\x00-\xFF]+/g, "?"); };
const copyLabel = (copyNo: number) => (copyNo > 0 ? `Copy of Original (${copyNo})` : "");
type Seller = { name: string; address: string; pan: string | null };
const INK = "#0f172a", MUTED = "#64748b", RULE = "#e2e8f0", BAND = "#f8fafc", RED = "#b91c1c";
const rs = (n: number) => `Rs. ${fmt(n)}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// The header band. meta: the number and date lines under the title (right column).
function head(seller: Seller, title: string, copyNo: number, vatNo: boolean, meta: [string, string][] = []) {
  return [{
    table: { widths: ["*", "auto"], body: [[
      { stack: [
        { text: t(seller.name), fontSize: 18, bold: true, color: INK },
        { text: t(seller.address), fontSize: 9, color: MUTED, margin: [0, 3, 0, 0] },
        { text: `${vatNo ? "PAN / VAT No." : "PAN"} ${t(seller.pan ?? "-")}`, fontSize: 9, color: MUTED, margin: [0, 1, 0, 0] },
      ] },
      { stack: [
        { text: title, fontSize: 14, bold: true, color: INK, alignment: "right" },
        ...meta.map(([k, v]) => ({ text: k ? [{ text: `${k}  `, color: MUTED }, { text: t(v), bold: k === "No." }] : [{ text: t(v), color: MUTED, italics: true }], fontSize: 9, alignment: "right", margin: [0, 2, 0, 0] })),
        ...(copyNo > 0 ? [{ text: copyLabel(copyNo), fontSize: 10, bold: true, color: RED, alignment: "right", margin: [0, 4, 0, 0] }] : []),
      ] },
    ]] },
    layout: { fillColor: () => BAND, hLineWidth: (i: number) => (i === 1 ? 1 : 0), vLineWidth: () => 0, hLineColor: () => "#cbd5e1",
      paddingLeft: () => 12, paddingRight: () => 12, paddingTop: () => 12, paddingBottom: () => 12 },
    margin: [0, 0, 0, 14],
  }];
}

// Two boxes side by side, always the same height (one table: box, gap, box). Each line is "Label value" in one run, so a
// long value wraps under itself, never in a label column.
type Line = [string, string] | null | undefined | false;
const box = (title: string, lines: Line[]) => ({ stack: [
  { text: title.toUpperCase(), fontSize: 7.5, bold: true, color: MUTED, characterSpacing: 0.5, margin: [0, 0, 0, 5] },
  ...(lines.filter(Boolean) as [string, string][]).map(([k, v], i) => k
    ? { text: [{ text: `${k}  `, color: MUTED }, { text: t(v) }], fontSize: 9, margin: [0, i ? 3 : 0, 0, 0] }
    : { text: t(v), fontSize: 10.5, bold: true, margin: [0, i ? 3 : 0, 0, 0] }),
] });
const boxes = (a: any, b: any) => {
  const all = [true, true, true, true], none = [false, false, false, false];
  return {
    table: { widths: ["*", 12, "*"], body: [[{ ...a, border: all }, { text: "", border: none }, { ...b, border: all }]] },
    layout: { hLineWidth: () => 0.6, vLineWidth: () => 0.6, hLineColor: () => RULE, vLineColor: () => RULE,
      paddingLeft: (i: number) => (i === 1 ? 0 : 10), paddingRight: (i: number) => (i === 1 ? 0 : 10), paddingTop: () => 9, paddingBottom: () => 9 },
    margin: [0, 0, 0, 14],
  };
};

// The items table: 6pt padding, light rules, the heading row repeats on every page; `right` = right-aligned columns
const items = (widths: any[], header: string[], body: any[][], right: number[]) => ({
  table: { headerRows: 1, dontBreakRows: true, widths, body: [
    header.map((h, i) => ({ text: h, bold: true, fontSize: 8, color: MUTED, alignment: right.includes(i) ? "right" : "left" })),
    ...body.map(r => r.map((c, i) => (typeof c === "object" && c !== null ? { alignment: right.includes(i) ? "right" : "left", ...c } : { text: t(c), alignment: right.includes(i) ? "right" : "left" }))),
  ] },
  layout: { hLineWidth: (i: number, n: any) => (i === 0 ? 0 : i === 1 ? 0.8 : i === n.table.body.length ? 0.8 : 0.4), vLineWidth: () => 0,
    hLineColor: (i: number) => (i === 1 ? "#94a3b8" : RULE), paddingLeft: () => 6, paddingRight: () => 6, paddingTop: () => 6, paddingBottom: () => 6 },
  fontSize: 9, margin: [0, 0, 0, 10],
});

// The totals box on the right: rows above the total, the total on a heavier rule, rows below it (paid, balance)
const totalsBox = (above: [string, number][], total: [string, number], below: [string, string, boolean?][] = []) => ({
  columns: [{ width: "*", text: "" }, { width: 250, table: { widths: ["*", "auto"], body: [
    ...above.map(([k, v]) => [{ text: k, color: MUTED }, { text: fmt(v), alignment: "right" }]),
    [{ text: total[0], bold: true, fontSize: 11 }, { text: rs(total[1]), bold: true, fontSize: 11, alignment: "right" }],
    ...below.map(([k, v, strong]) => [{ text: k, color: strong ? INK : MUTED, bold: !!strong }, { text: v, alignment: "right", bold: !!strong }]),
  ] }, layout: { hLineWidth: (i: number) => (i === above.length ? 1.4 : i === above.length + 1 && below.length ? 0.6 : 0), vLineWidth: () => 0,
    hLineColor: (i: number) => (i === above.length ? INK : RULE), paddingLeft: () => 6, paddingRight: () => 6, paddingTop: () => 5, paddingBottom: () => 5 }, fontSize: 9.5 }],
  margin: [0, 0, 0, 12],
});
const words = (n: number) => ({ text: [{ text: "In words  ", color: MUTED, italics: false }, { text: rupeesInWords(n) }], fontSize: 9, italics: true, margin: [0, 0, 0, 10] });
const note = (text: string) => ({ text: t(text), fontSize: 8, color: "#475569", lineHeight: 1.25, margin: [0, 0, 0, 6] });
const sign = (who: string) => ({ columns: [{ text: [{ text: "Prepared by  ", color: MUTED }, { text: t(who) }], fontSize: 9 },
  { stack: [{ canvas: [{ type: "line", x1: 0, y1: 0, x2: 170, y2: 0, lineWidth: 0.6, lineColor: "#94a3b8" }] }, { text: "Authorised signature", fontSize: 8, color: MUTED, margin: [0, 3, 0, 0] }], width: 170 }],
  margin: [0, 40, 0, 0], unbreakable: true });

// kept for the vouchers built on the same header (H2b): label / value pairs and a plain grid
const pairs = (rows: [string, string][]) => box("Details", rows);
const grid = items;
void pairs; void grid;

async function render(content: any[], title: string, printedBy: string): Promise<Buffer> {
  const def: any = {
    pageSize: "A4", pageMargins: [40, 36, 40, 44], info: { title, author: SOFTWARE_NAME }, defaultStyle: { font: "Helvetica", fontSize: 9, color: INK, lineHeight: 1.2 },
    footer: (page: number, pages: number) => ({ text: `Printed ${nepalStamp(new Date())} (Nepal time) by ${t(printedBy)} · Page ${page} of ${pages}`, alignment: "right", fontSize: 7.5, margin: [40, 12, 40, 0], color: MUTED }),
    content, watermark: pdfWatermark(),
  };
  const pdf = new (PdfPrinter as any)(FONTS).createPdfKitDocument(def);
  const chunks: Buffer[] = [];
  return new Promise((resolve, reject) => { pdf.on("data", (c: Buffer) => chunks.push(c)); pdf.on("end", () => resolve(Buffer.concat(chunks))); pdf.on("error", reject); pdf.end(); });
}

const short = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const nextDay = (day: string) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };

// Room nights in a row at the same rate become one line ("3 nights, 5 Dec to 8 Dec 2026"); charges stay one line each
export function itemRows(lines: any[]) {
  const out: { description: string; dates: string | null; qty: number; rate: number; amount: number; usd: number | null }[] = [];
  let run: any = null;
  const flush = () => {
    if (!run) return;
    const n = run.nights.length;
    out.push({ description: `${run.room}, ${plural(n, "night")}`, dates: `${short(run.nights[0])} to ${short(nextDay(run.nights[n - 1]))}`, qty: n, rate: run.rate, amount: run.amount, usd: run.usd });
    run = null;
  };
  for (const l of lines) {
    if (l.kind === "night") {
      const room = String(l.description).split(",")[0];
      const usd = l.foreignAmount == null ? null : Number(l.foreignAmount);
      if (run && run.room === room && run.rate === Number(l.amount) && run.usdEach === usd && nextDay(run.nights[run.nights.length - 1]) === l.night) {
        run.nights.push(l.night); run.amount += Number(l.amount); if (usd != null) run.usd += usd;
      } else { flush(); run = { room, nights: [l.night], rate: Number(l.amount), amount: Number(l.amount), usdEach: usd, usd }; }
    } else {
      flush();
      const qty = Number(l.quantity) || 1;
      out.push({ description: l.description, dates: null, qty, rate: Number(l.amount) / qty, amount: Number(l.amount), usd: null });
    }
  }
  flush();
  return out.map(r => ({ ...r, amount: Math.round(r.amount * 100) / 100, usd: r.usd == null ? null : Math.round(r.usd * 100) / 100 }));
}

// F1 (owner, 2026-12-15): an invoice its credit notes cover in full prints "CANCELLED BY CREDIT NOTE <numbers>" under its
// heading; a partial credit only has the "Less credit notes" line. The invoice row itself never changes (insert-only).
export function cancelledBy(inv: { total: unknown; creditNotes?: { noteNo: string; total: unknown }[] }): string | null {
  const notes = inv.creditNotes ?? [];
  const credited = notes.reduce((t, n) => t + Number(n.total), 0);
  if (!notes.length || credited < Number(inv.total) - 0.005) return null;
  return `CANCELLED BY CREDIT NOTE ${notes.map(n => n.noteNo).join(", ")}`;
}

// The invoice. pay (optional, from the folio when printed): what was paid on it, what a platform still owes, the balance due.
export type InvoicePay = { paid: number; owedBy: { payerName: string; owed: number }[]; balance: number; guests?: string | null;
  modes?: string[]; // the mode codes of the live deposits and payments (the booking's, or the counter sale's), for "Method of payment"
  received?: { label: string; amount: number; reference: string | null }[]; refunded?: number }; // a counter sale (migration 051)

// Schedule 6 (IRD build 1, owner 2026-12-15): the transaction date next to the invoice issue date. A room invoice: its first
// night to the morning after its last; an extras invoice: the stay; a counter sale: the sale day.
export function transactionDate(inv: any): string {
  const nights = (inv.lines ?? []).filter((l: any) => l.kind === "night" && l.night).map((l: any) => String(l.night)).sort();
  if (nights.length) return `${short(nights[0])} to ${short(nextDay(nights[nights.length - 1]))}`;
  if (inv.reservationId != null && inv.arrival && inv.departure) return `${short(inv.arrival)} to ${short(inv.departure)}`;
  return bsWithAd(inv.invoiceDate);
}
// Schedule 6 "Method of payment" (Build 3 A2): the same words as the master bill's Payment_Method (migration 055), so the
// print and ird_master_bill always agree. A counter sale's own payments are tied to it; a booking's payments are on the
// booking only (hotel_payments CHECK, migration 051: no per-invoice allocation), so a booking invoice says so.
export const PAY_METHOD_LABEL: Record<string, string> = { cash: "Cash", nabil_pos: "Card (Nabil POS)", hbl_pos: "Card (HBL POS)",
  nabil_qr: "QR (Nabil)", hbl_qr: "QR (HBL)", bank_transfer: "Bank transfer", ota_collect: "OTA collect", agency_credit: "Agency credit", on_account: "On account" };
export const ON_BOOKING = " (paid on the booking)";
export function paymentMethod(pay: InvoicePay | undefined, counter: boolean): string | null {
  if (!pay) return null;
  // sorted by code point and distinct, as the view's string_agg(DISTINCT ...) gives them under the C collation of the labels
  const labels = [...new Set((pay.modes ?? []).map(m => PAY_METHOD_LABEL[m] ?? m))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return labels.length ? labels.join(", ") + (counter ? "" : ON_BOOKING) : "Credit";
}

// Schedule 6: the original prints as two copies in one print (and one print-log line): the first headed "TAX INVOICE"
// (the buyer's), the second "INVOICE" (the seller's). A reprint is one copy, "Copy of Original (n)".
export async function invoicePdf(inv: any, copyNo: number, printedBy: string, pay?: InvoicePay) {
  const tax = inv.kind === "tax_invoice";
  const nights = inv.arrival && inv.departure ? Math.round((Date.parse(inv.departure) - Date.parse(inv.arrival)) / 86400000) : null;
  const all = inv.lines ?? [];
  const discount = -all.filter((l: any) => Number(l.amount) < 0).reduce((t: number, l: any) => t + Number(l.amount), 0);
  const gross = all.filter((l: any) => Number(l.amount) >= 0).reduce((t: number, l: any) => t + Number(l.amount), 0);
  const rows = itemRows(all.filter((l: any) => Number(l.amount) >= 0)).map((r, i) => [String(i + 1),
    { stack: [{ text: t(r.description) }, ...(r.dates ? [{ text: r.dates, fontSize: 8, color: MUTED, margin: [0, 2, 0, 0] }] : []), ...(r.usd != null ? [{ text: `US$ ${fmt(r.usd)}`, fontSize: 8, color: MUTED }] : [])] },
    fmt(r.qty).replace(/\.00$/, ""), fmt(r.rate), fmt(r.amount)]);
  const owed = (pay?.owedBy ?? []).filter(o => o.owed > 0.005);
  const credited = (inv.creditNotes ?? []).reduce((t: number, n: any) => t + Number(n.total), 0);
  const below: [string, string, boolean?][] = [
    ...(credited > 0.005 ? [["Less credit notes", `- ${rs(credited)}`] as [string, string]] : []),
  ];
  const counter = inv.reservationId == null;
  if (pay && counter) below.push(...(pay.refunded ? [["Refunded", `- ${rs(pay.refunded)}`] as [string, string]] : []), ["Paid at the sale", rs(pay.paid), true]);
  else if (pay) below.push(
    ...(pay.paid > 0.005 ? [["Paid", rs(pay.paid)] as [string, string]] : []),
    ...owed.map(o => [`Owed by ${o.payerName}`, rs(o.owed), true] as [string, string, boolean]),
    ...(owed.length && pay.balance < 0.005 ? [] : [["Balance due", rs(Math.max(0, pay.balance)), true] as [string, string, boolean]]));
  const method = paymentMethod(pay, counter);
  const above: [string, number][] = [
    ...(discount > 0.005 ? [["Amount before discount", r2(gross)], ["Less discount", -r2(discount)]] as [string, number][] : []),
    ...(tax ? [["Taxable amount", Number(inv.net)], ["VAT 13%", Number(inv.vat)]] as [string, number][] : []),
  ];
  const copy = (title: string, copyLine: string | null, n: number) => [
    ...head({ name: inv.sellerName, address: inv.sellerAddress, pan: inv.sellerPan }, title, n, tax,
      [["No.", inv.invoiceNo], ["Invoice issue date", bsWithAd(inv.invoiceDate)], ["Transaction date", transactionDate(inv)], ...(copyLine ? [["", copyLine] as [string, string]] : [])]),
    ...(cancelledBy(inv) ? [{ text: cancelledBy(inv), fontSize: 12, bold: true, color: RED, alignment: "center", margin: [0, 0, 0, 8] }] : []),
    boxes(
      box("Billed to", [["", inv.buyerName], inv.buyerPan && ["PAN", inv.buyerPan], inv.buyerAddress && ["Address", inv.buyerAddress], method && ["Method of payment", method]]),
      counter ? box("Received (counter sale)", [...(pay?.received ?? []).map(p => [p.label, `${rs(p.amount)}${p.reference ? `, ref. ${p.reference}` : ""}`] as [string, string]), ["Date", bsWithAd(inv.invoiceDate)]])
      : box("Stay", [["Room", inv.room ?? "-"], inv.arrival && ["Arrival", bsWithAd(inv.arrival)], inv.departure && ["Departure", bsWithAd(inv.departure)],
        nights != null && ["Nights", String(nights)], pay?.guests && ["Guests", pay.guests],
        inv.channelName && ["Booked through", `${inv.channelName}${inv.bookingRef ? `, ref. ${inv.bookingRef}` : ""}`]]),
    ),
    items([24, "*", 34, 78, 84], ["S.No", "Description", "Qty", "Rate (Rs.)", "Amount (Rs.)"], rows, [2, 3, 4]),
    totalsBox(above, ["Total", Number(inv.total)], below),
    words(Number(inv.total)),
    note(!tax ? "Sulimha Durbar is not VAT-registered on this date: no VAT is charged." : counter ? "Line amounts include VAT 13%: the taxable amount and the VAT are shown above. This invoice is also the receipt." : "Prices include VAT 13% (VAT = amount x 13/113), except lines marked otherwise at booking."),
    // D5 (owner): only a booking priced in US dollars (a USD night on the invoice); also hides it on invoices issued before
    ...(inv.usdRate && all.some((l: any) => l.currency === "USD") ? [note(`For information: US$ ${fmt(inv.usdTotal)} at NRB's selling rate of Rs. ${inv.usdRate} per US$ (${inv.usdCarriedFrom ? `rate of ${inv.usdCarriedFrom}, carried to ${inv.invoiceDate}` : inv.usdRateDay}). The amount due is in Nepali rupees.`)] : []),
    ...(inv.creditNotes?.length ? [note(`Credit notes against this invoice: ${inv.creditNotes.map((n: any) => `${n.noteNo} (Rs. ${fmt(n.total)})`).join(", ")}. Open after credit notes: Rs. ${fmt(inv.open ?? inv.total)}.`)] : []),
    sign(inv.createdBy),
  ];
  const content = copyNo > 0 ? copy(tax ? "TAX INVOICE" : "INVOICE", null, copyNo)
    : [...copy(tax ? "TAX INVOICE" : "INVOICE", "First copy (buyer)", 0), { text: "", pageBreak: "before" }, ...copy("INVOICE", "Second copy (seller)", 0)];
  return render(content, `${inv.invoiceNo}`, printedBy);
}
const r2 = (n: number) => Math.round(n * 100) / 100;

export async function creditNotePdf(note_: any, inv: any, lines: any[], copyNo: number, printedBy: string) {
  const tax = inv.kind === "tax_invoice";
  const content = [
    ...head({ name: inv.sellerName, address: inv.sellerAddress, pan: inv.sellerPan }, "CREDIT NOTE", copyNo, tax, [["No.", note_.noteNo], ["Date", bsWithAd(note_.noteDate)]]),
    boxes(
      box("Credited to", [["", inv.buyerName], inv.buyerPan && ["PAN", inv.buyerPan], inv.buyerAddress && ["Address", inv.buyerAddress]]),
      box("Against", [["Invoice", inv.invoiceNo], ["Invoice date", bsWithAd(inv.invoiceDate)], ["Room", inv.room ?? "-"], ["Reason", note_.reason]]),
    ),
    items(["*", 90, 90], ["Description", "Invoiced (Rs.)", "Credited (Rs.)"], lines.map((l: any) => [l.description, fmt(l.invoiced), fmt(l.amount)]), [1, 2]),
    totalsBox(tax ? [["Taxable amount", Number(note_.net)], ["VAT 13%", Number(note_.vat)]] : [], ["Total credited", Number(note_.total)]),
    words(Number(note_.total)),
    sign(note_.createdBy),
  ];
  return render(content, note_.noteNo, printedBy);
}

export async function receiptPdf(p: any, seller: Seller, guest: string, room: string | null, copyNo: number, printedBy: string) {
  const kind = p.kind === "deposit" ? "Advance deposit" : "Payment";
  const content = [
    ...head(seller, "RECEIPT", copyNo, false, [["No.", p.receiptNo], ["Date", bsWithAd(p.day)]]),
    boxes(
      box("Received from", [["", guest]]),
      box("For", [["", `${kind}, booking #${p.reservationId}`], room && ["Room", room], ["Paid by", `${MODE_LABEL[p.mode] ?? p.mode}${p.bank ? ` (${p.bank === "nabil" ? "Nabil Bank" : "HBL"})` : ""}`], p.reference && ["Reference", p.reference],
        p.status === "void" && ["Status", `VOID: ${p.voidReason ?? ""}`]]),
    ),
    totalsBox([], ["Amount received", Number(p.amount)]),
    words(Number(p.amount)),
    note("This receipt is not a tax invoice. The invoice is issued at check-out."),
    sign(p.createdBy),
  ];
  return render(content, p.receiptNo, printedBy);
}

// R4 (owner, 2026-12-07): each amount on the statement says its own currency (a USD booking's nights in US$, the rest in Rs.)
export const stmtMoney = (currency: string | null | undefined, n: number) => `${currency === "USD" ? "US$" : "Rs."} ${fmt(n)}`;
// The guest statement (owner, 2026-12-13): one page listing the stay's bills from both sellers (Sulimha Durbar's room and
// extras bills, LHC's café bills charged to the room) with their numbers, amounts and what is still to pay. It is a list,
// never a tax invoice: no VAT breakdown and no number of its own.
const LHC_SELLER = { name: BUSINESS[0], pan: "194139113" };
export const NOT_TAX = "NOT A TAX INVOICE.";
// pure: the statement's rows (seller, bill, date, amount, state) and what is still to pay to each seller
export function statementRows(f: Folio, seller: Seller) {
  const state = (open: number, unpaid: number) => open <= 0.004 ? "credited" : unpaid <= 0.004 ? "paid" : unpaid < open - 0.004 ? `part paid, Rs. ${fmt(unpaid)} to pay` : "unpaid";
  const sul = `${t(seller.name)} (PAN ${t(seller.pan ?? "-")})`, lhc = `${LHC_SELLER.name} (PAN ${LHC_SELLER.pan})`;
  const rows: string[][] = [];
  for (const i of f.invoices as any[]) rows.push([sul, `${i.extras ? "Extras bill" : "Room bill"} ${i.invoiceNo}${i.kind === "tax_invoice" ? " (tax invoice)" : ""}`, i.invoiceDate, rs(i.open), state(i.open, i.unpaid ?? 0)]);
  if (f.pending > 0.004) rows.push([sul, `Not billed yet (${plural(f.pendingNights ?? 0, "night")}${f.pendingExtras ? `, ${plural(f.pendingExtras, "extra")}` : ""})`, "", rs(f.pending), "to be billed"]);
  if (f.paid) rows.push([sul, "Paid to Sulimha Durbar (deposits and payments, less refunds)", "", rs(-f.paid), ""]);
  const cafe = f.cafeExtras as any[];
  for (const c of cafe) rows.push([lhc, `Café bill ${c.invoiceNumber ?? `(order ${c.orderId}, not billed yet)`}`, c.at ? new Date(new Date(c.at).getTime() + 345 * 60000).toISOString().slice(0, 10) : "", rs(c.total),
    c.outstanding > 0.004 ? (c.paid === false ? "to be billed at the café" : `Rs. ${fmt(c.outstanding)} to pay at the café`) : "paid"]);
  const sulimhaOwed = Math.max(0, f.balance), cafeOwed = Math.round(cafe.reduce((s, c) => s + (c.outstanding > 0.004 ? c.outstanding : 0), 0) * 100) / 100;
  return { rows, sulimhaOwed, cafeOwed, total: Math.round((sulimhaOwed + cafeOwed) * 100) / 100 };
}
export async function statementPdf(f: Folio, seller: Seller, copyNo: number, printedBy: string) {
  const today = new Date(Date.now() + 345 * 60000).toISOString().slice(0, 10);
  const { rows, sulimhaOwed, cafeOwed, total } = statementRows(f, seller);
  const content = [
    ...head(seller, "GUEST STATEMENT", copyNo, false, [["Booking", `#${f.reservationId}`], ["Date", bsWithAd(today)]]),
    { text: `${NOT_TAX} A list of the bills for this stay; each bill is its own document with its own number.`, bold: true, fontSize: 10, color: RED, margin: [0, 0, 0, 8] },
    boxes(
      box("Guest", [["", f.guestName ?? "-"], f.idType && ["ID", `${ID_LABEL[f.idType] ?? f.idType} ${f.idNo ?? ""}`]]),
      box("Stay", [["Room", f.room ?? "-"], f.channelName && ["Booked through", f.channelName]]),
    ),
    items([110, "*", 56, 70, 84], ["Seller", "Bill", "Date", "Amount", "State"], rows, [3]),
    totalsBox([["Still to pay Sulimha Durbar", sulimhaOwed], ["Still to pay at the café (LHC)", cafeOwed]], ["Still to pay", total]),
    ...(f.usdEstimate && f.pending > 0 ? [note(`Not billed yet includes US dollar nights at an estimated rate (Rs. ${f.usdEstimate.sell}, NRB selling, ${f.usdEstimate.day}).`)] : []),
    note("Room and extras bills are Sulimha Durbar's; café bills are Legendary House Cafe's (LHC) and are paid at the café. This statement is not a tax invoice."),
  ];
  return render(content, `Statement ${f.reservationId}`, printedBy);
}

// Migration 045: the settlement voucher (SD-ST-): money a platform or payer paid Sulimha, one line per booking
const BANK_LABEL: Record<string, string> = { nabil: "Nabil Bank", hbl: "HBL", cash: "Cash", third_party: "A third party's card" };
const usdLine = (cur: string, usd: unknown, rate: unknown, day: unknown, reason: unknown): [string, string][] =>
  cur === "USD" ? [["US dollars", `US$ ${fmt(Number(usd))} at Rs. ${Number(rate)} (${reason ? `typed: ${reason}` : `NRB selling rate of ${day}`})`]] : [];
export async function settlementPdf(s: any, payer: string, lines: any[], seller: Seller, copyNo: number, printedBy: string) {
  const covered = lines.reduce((t, l) => t + Number(l.bookingAmount), 0), commission = lines.reduce((t, l) => t + Number(l.commissionDeducted), 0);
  const content = [
    ...head(seller, "SETTLEMENT VOUCHER", copyNo, false),
    pairs([["Number", s.settlementNo], ["Date", bsWithAd(s.day)], ["Received from", payer], ["Received", s.receivedAs === "net" ? "Net of commission" : "In full (commission billed separately)"],
      ["Into", BANK_LABEL[s.bank] ?? s.bank], ...(s.reference ? [["Reference", s.reference] as [string, string]] : []),
      ...usdLine(s.currency, s.usdAmount, s.usdRate, s.usdRateDay, s.usdRateReason), ["Amount received", `Rs. ${fmt(Number(s.amountReceived))}`],
      ...(s.status === "void" ? [["Status", `VOID: ${s.voidReason ?? ""}`] as [string, string]] : [])]),
    grid(["auto", "*", "auto", "auto"], ["Booking", "Guest", "Covered", "Commission deducted"],
      [...lines.map(l => [`#${l.reservationId}${l.bookingRef ? ` ${l.bookingRef}` : ""}`, l.guest ?? "", `Rs. ${fmt(Number(l.bookingAmount))}`, Number(l.commissionDeducted) ? `Rs. ${fmt(Number(l.commissionDeducted))}` : "-"]),
        [{ text: "Total", bold: true }, "", { text: `Rs. ${fmt(covered)}`, bold: true, alignment: "right" }, { text: commission ? `Rs. ${fmt(commission)}` : "-", bold: true, alignment: "right" }]], [2, 3]),
    ...(Number(s.fxDifference) ? [{ text: `Exchange difference: Rs. ${fmt(Number(s.fxDifference))} (${Number(s.fxDifference) > 0 ? "gain" : "loss"}: the NPR received less what the bookings covered after commission).`, fontSize: 9, margin: [0, 6, 0, 0] }] : []),
    { text: `In words: ${rupeesInWords(Number(s.amountReceived))}`, fontSize: 9, italics: true, margin: [0, 4, 0, 0] },
    sign(s.createdBy),
  ];
  return render(content, s.settlementNo, printedBy);
}

// Migration 045: the commission payment voucher (SD-CP-): commission Sulimha paid to a platform for one booking
export async function commissionPaymentPdf(c: any, channel: string, seller: Seller, copyNo: number, printedBy: string) {
  const content = [
    ...head(seller, "COMMISSION PAYMENT VOUCHER", copyNo, false),
    pairs([["Number", c.paymentNo], ["Date", bsWithAd(c.paidDay)], ["Paid to", channel], ["For", `Commission on booking #${c.reservationId}${c.bookingRef ? ` ${c.bookingRef}` : ""}${c.guest ? ` (${c.guest})` : ""}, ${c.month}`],
      ["Paid from", BANK_LABEL[c.paidBank] ?? c.paidBank], ...(c.paidReference ? [["Reference", c.paidReference] as [string, string]] : []),
      ["Commission", `Rs. ${fmt(Number(c.amount))}`], ...usdLine(c.paidCurrency ?? "NPR", c.paidUsdAmount, c.paidUsdRate, c.paidUsdRateDay, c.paidUsdRateReason),
      ["Paid", `Rs. ${fmt(Number(c.paidNpr ?? c.amount))}`], ...(Number(c.paidFxDifference) ? [["Exchange difference", `Rs. ${fmt(Number(c.paidFxDifference))}`] as [string, string]] : []),
      ...(c.status === "void" ? [["Status", `VOID: ${c.voidReason ?? ""}`] as [string, string]] : [])]),
    { text: `In words: ${rupeesInWords(Number(c.paidNpr ?? c.amount))}`, fontSize: 9, italics: true },
    sign(c.paidBy ?? c.createdBy),
  ];
  return render(content, c.paymentNo, printedBy);
}

// H2b reports piece: the device settlement voucher (SD-DS-): a day's takings on one of Sulimha's devices, received in its bank less the fee
const DEVICE_LABEL: Record<string, string> = { nabil_pos: "Sulimha Nabil POS", hbl_pos: "Sulimha HBL POS", nabil_qr: "Sulimha Nabil QR", hbl_qr: "Sulimha HBL QR" };
export async function deviceSettlementPdf(d: any, cafe: number, seller: Seller, copyNo: number, printedBy: string) {
  const gross = Number(d.gross), day = (v: unknown) => String(v).slice(0, 10);
  const content = [
    ...head(seller, "DEVICE SETTLEMENT VOUCHER", copyNo, false),
    pairs([["Number", d.settlement_no], ["Date received", bsWithAd(day(d.received_day))], ["Device", DEVICE_LABEL[d.device] ?? d.device], ["Takings of", bsWithAd(day(d.sales_day))],
      ["Into", BANK_LABEL[d.bank] ?? d.bank], ...(d.reference ? [["Reference", d.reference] as [string, string]] : []),
      ...(d.status === "void" ? [["Status", `VOID: ${d.void_reason ?? ""}`] as [string, string]] : [])]),
    grid(["*", "auto"], ["", "Amount"], [
      ...(cafe > 0 ? [["Hotel takings", `Rs. ${fmt(gross - cafe)}`], ["Café bills paid on this machine (owed to LHC)", `Rs. ${fmt(cafe)}`]] : []),
      [{ text: "Takings settled", bold: true }, { text: `Rs. ${fmt(gross)}`, bold: true, alignment: "right" }],
      ["Less: fee kept by the bank", `Rs. ${fmt(Number(d.fee))}`],
      [{ text: "Received in the bank", bold: true }, { text: `Rs. ${fmt(Number(d.net_received))}`, bold: true, alignment: "right" }]], [1]),
    { text: `In words: ${rupeesInWords(Number(d.net_received))}`, fontSize: 9, italics: true, margin: [0, 4, 0, 0] },
    sign(d.created_by),
  ];
  return render(content, d.settlement_no, printedBy);
}

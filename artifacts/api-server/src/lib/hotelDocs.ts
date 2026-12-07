// Step 10 H2a: Sulimha's A4 PDFs (owner, 2026-12-02): invoice / tax invoice, credit note, receipt and the guest statement.
// The original is copy 0; a reprint says "COPY OF ORIGINAL - n" like LHC's bills. Built with the same pdfmake fonts as the
// report exports (Latin text only).
import PdfPrinter from "pdfmake";
import { FONTS } from "./reportExport";
import { bsWithAd, nepalStamp, pdfDrawable } from "./reportFormat";
import { fmt, rupeesInWords, MODE_LABEL, ID_LABEL, type Folio } from "./hotelFolio";

const t = (s: unknown) => { const v = String(s ?? ""); return pdfDrawable(v) ? v : v.replace(/[^\x00-\xFF]+/g, "?"); };
const copyLabel = (copyNo: number) => (copyNo > 0 ? `COPY OF ORIGINAL - ${copyNo}` : "");
type Seller = { name: string; address: string; pan: string | null };

function head(seller: Seller, title: string, copyNo: number, vatNo: boolean) {
  return [
    { text: t(seller.name), fontSize: 16, bold: true, alignment: "center" },
    { text: t(seller.address), fontSize: 9, alignment: "center" },
    { text: `${vatNo ? "PAN / VAT No." : "PAN"}: ${t(seller.pan ?? "-")}`, fontSize: 9, alignment: "center", margin: [0, 0, 0, 6] },
    { text: title, fontSize: 13, bold: true, alignment: "center" },
    ...(copyNo > 0 ? [{ text: copyLabel(copyNo), fontSize: 10, bold: true, alignment: "center", color: "#b91c1c" }] : []),
    { text: " ", fontSize: 4 },
  ];
}
const pairs = (rows: [string, string][]) => ({ table: { widths: [110, "*"], body: rows.map(([a, b]) => [{ text: a, color: "#475569" }, { text: t(b) }]) }, layout: "noBorders", fontSize: 9, margin: [0, 0, 0, 6] });
const grid = (widths: any[], header: string[], body: any[][], right: number[]) => ({
  table: { headerRows: 1, widths, body: [header.map((h, i) => ({ text: h, bold: true, fillColor: "#f1f5f9", alignment: right.includes(i) ? "right" : "left" })), ...body.map(r => r.map((c, i) => (typeof c === "object" && c !== null ? c : { text: t(c), alignment: right.includes(i) ? "right" : "left" })))] },
  layout: { hLineWidth: (i: number, n: any) => (i <= 1 || i === n.table.body.length ? 0.6 : 0.2), vLineWidth: () => 0, hLineColor: () => "#cbd5e1", paddingTop: () => 3, paddingBottom: () => 3 }, fontSize: 9,
});
const sign = (who: string) => ({ columns: [{ text: `Prepared by: ${t(who)}`, fontSize: 9 }, { text: "Authorised signature ____________________", fontSize: 9, alignment: "right" }], margin: [0, 36, 0, 0] });

async function render(content: any[], title: string, printedBy: string): Promise<Buffer> {
  const def: any = {
    pageSize: "A4", pageMargins: [40, 36, 40, 44], info: { title, author: "Cafe Nexus" }, defaultStyle: { font: "Helvetica", fontSize: 9 },
    footer: (page: number, pages: number) => ({ text: `Printed ${nepalStamp(new Date())} (Nepal time) by ${t(printedBy)} · Page ${page} of ${pages}`, alignment: "right", fontSize: 7.5, margin: [40, 12, 40, 0], color: "#475569" }),
    content,
  };
  const pdf = new (PdfPrinter as any)(FONTS).createPdfKitDocument(def);
  const chunks: Buffer[] = [];
  return new Promise((resolve, reject) => { pdf.on("data", (c: Buffer) => chunks.push(c)); pdf.on("end", () => resolve(Buffer.concat(chunks))); pdf.on("error", reject); pdf.end(); });
}

export async function invoicePdf(inv: any, copyNo: number, printedBy: string) {
  const tax = inv.kind === "tax_invoice";
  const rows: [string, string][] = [["Invoice number", inv.invoiceNo], ["Invoice date", bsWithAd(inv.invoiceDate)], ["Buyer", inv.buyerName], ...(inv.buyerPan ? [["Buyer's PAN", inv.buyerPan] as [string, string]] : []),
    ...(inv.buyerAddress ? [["Buyer's address", inv.buyerAddress] as [string, string]] : []), ["Room", `${inv.room ?? "-"}${inv.arrival ? `, ${inv.arrival} to ${inv.departure}` : ""}`],
    ...(inv.channelName ? [["Booked through", `${inv.channelName}${inv.bookingRef ? `, reference ${inv.bookingRef}` : ""}`] as [string, string]] : [])];
  const body = inv.lines.map((l: any) => [l.description + (l.foreignAmount != null ? ` (US$ ${fmt(l.foreignAmount)})` : ""), fmt(l.quantity).replace(/\.00$/, ""), fmt(l.amount)]);
  const totals: [string, string][] = tax ? [["Taxable amount", fmt(inv.net)], ["VAT 13%", fmt(inv.vat)], ["Total (Rs.)", fmt(inv.total)]] : [["Total (Rs.)", fmt(inv.total)]];
  const content = [
    ...head({ name: inv.sellerName, address: inv.sellerAddress, pan: inv.sellerPan }, tax ? "TAX INVOICE" : "INVOICE", copyNo, tax),
    pairs(rows),
    grid(["*", 40, 90], ["Particulars", "Qty", "Amount (Rs.)"], body, [1, 2]),
    { table: { widths: ["*", 90], body: totals.map(([a, b], i) => [{ text: a, alignment: "right", bold: i === totals.length - 1 }, { text: b, alignment: "right", bold: i === totals.length - 1 }]) }, layout: "noBorders", fontSize: 9.5, margin: [0, 4, 0, 4] },
    { text: `In words: ${rupeesInWords(inv.total)}`, fontSize: 9, italics: true },
    ...(tax ? [{ text: "Prices include VAT 13% (VAT = amount x 13/113), except lines marked otherwise at booking.", fontSize: 7.5, color: "#475569" }] : [{ text: "Sulimha Durbar is not VAT-registered on this date: no VAT is charged.", fontSize: 7.5, color: "#475569" }]),
    // D5 (owner): only a booking priced in US dollars (a USD night on the invoice); also hides it on invoices issued before
    ...(inv.usdRate && (inv.lines ?? []).some((l: any) => l.currency === "USD") ? [{ text: `For information: US$ ${fmt(inv.usdTotal)} at NRB's selling rate of Rs. ${inv.usdRate} per US$ (${inv.usdCarriedFrom ? `rate of ${inv.usdCarriedFrom}, carried to ${inv.invoiceDate}` : inv.usdRateDay}). The amount due is in Nepali rupees.`, fontSize: 7.5, color: "#475569", margin: [0, 2, 0, 0] }] : []),
    ...(inv.creditNotes?.length ? [{ text: `Credit notes against this invoice: ${inv.creditNotes.map((n: any) => `${n.noteNo} (Rs. ${fmt(n.total)})`).join(", ")}.`, fontSize: 8, margin: [0, 4, 0, 0] }] : []),
    sign(inv.createdBy),
  ];
  return render(content, `${inv.invoiceNo}`, printedBy);
}

export async function creditNotePdf(note: any, inv: any, lines: any[], copyNo: number, printedBy: string) {
  const tax = inv.kind === "tax_invoice";
  const content = [
    ...head({ name: inv.sellerName, address: inv.sellerAddress, pan: inv.sellerPan }, "CREDIT NOTE", copyNo, tax),
    pairs([["Credit note number", note.noteNo], ["Date", bsWithAd(note.noteDate)], ["Against invoice", `${inv.invoiceNo} of ${bsWithAd(inv.invoiceDate)}`], ["Buyer", inv.buyerName],
      ...(inv.buyerPan ? [["Buyer's PAN", inv.buyerPan] as [string, string]] : []), ["Reason", note.reason]]),
    grid(["*", 90, 90], ["Particulars", "Invoiced (Rs.)", "Credited (Rs.)"], lines.map((l: any) => [l.description, fmt(l.invoiced), fmt(l.amount)]), [1, 2]),
    { table: { widths: ["*", 90], body: (tax ? [["Taxable amount", fmt(Number(note.net))], ["VAT 13%", fmt(Number(note.vat))], ["Total credited (Rs.)", fmt(Number(note.total))]] : [["Total credited (Rs.)", fmt(Number(note.total))]])
      .map(([a, b], i, all) => [{ text: a, alignment: "right", bold: i === all.length - 1 }, { text: b, alignment: "right", bold: i === all.length - 1 }]) }, layout: "noBorders", fontSize: 9.5, margin: [0, 4, 0, 4] },
    { text: `In words: ${rupeesInWords(Number(note.total))}`, fontSize: 9, italics: true },
    sign(note.createdBy),
  ];
  return render(content, note.noteNo, printedBy);
}

export async function receiptPdf(p: any, seller: Seller, guest: string, room: string | null, copyNo: number, printedBy: string) {
  const kind = p.kind === "deposit" ? "Advance deposit" : "Payment";
  const content = [
    ...head(seller, "RECEIPT", copyNo, false),
    pairs([["Receipt number", p.receiptNo], ["Date", bsWithAd(p.day)], ["Received from", guest], ["For", `${kind}${room ? `, Room ${room}` : ""}, booking #${p.reservationId}`],
      ["Paid by", `${MODE_LABEL[p.mode] ?? p.mode}${p.bank ? ` (${p.bank === "nabil" ? "Nabil Bank" : "HBL"})` : ""}`], ...(p.reference ? [["Reference", p.reference] as [string, string]] : []),
      ["Amount", `Rs. ${fmt(Number(p.amount))}`], ...(p.status === "void" ? [["Status", `VOID: ${p.voidReason ?? ""}`] as [string, string]] : [])]),
    { text: `In words: ${rupeesInWords(Number(p.amount))}`, fontSize: 9, italics: true },
    { text: "This receipt is not a tax invoice. The invoice is issued at check-out.", fontSize: 7.5, color: "#475569", margin: [0, 4, 0, 0] },
    sign(p.createdBy),
  ];
  return render(content, p.receiptNo, printedBy);
}

// R4 (owner, 2026-12-07): each amount on the statement says its own currency (a USD booking's nights in US$, the rest in Rs.)
export const stmtMoney = (currency: string | null | undefined, n: number) => `${currency === "USD" ? "US$" : "Rs."} ${fmt(n)}`;
export async function statementPdf(f: Folio, seller: Seller, copyNo: number, printedBy: string) {
  const rows: any[][] = [];
  for (const n of f.nights) rows.push([n.night, `Room ${f.room ?? ""}, night`, n.rate == null ? "no rate yet" : stmtMoney(n.currency, n.rate), n.invoiced ? "invoiced" : "not invoiced"]);
  for (const l of f.lines) rows.push([l.day, `${l.description}${l.reversesId ? " (reversal)" : ""}`, stmtMoney("NPR", l.amount), l.invoiced ? "invoiced" : l.reversed || l.reversesId ? "reversed" : "not invoiced"]);
  for (const i of f.invoices) rows.push([i.invoiceDate, `Invoice ${i.invoiceNo}`, stmtMoney("NPR", i.total), i.credited ? `credited Rs. ${fmt(i.credited)}` : ""]);
  for (const p of f.payments) rows.push([p.day, `${p.kind === "deposit" ? "Deposit" : p.kind === "payment" ? "Payment" : p.kind === "refund" ? "Refund" : "Deposit kept"}${p.receiptNo ? ` ${p.receiptNo}` : ""} · ${MODE_LABEL[p.mode] ?? p.mode ?? ""}${p.bank ? ` (${p.bank === "nabil" ? "Nabil" : "HBL"})` : ""}`, stmtMoney("NPR", p.kind === "refund" || p.kind === "forfeit" ? -p.amount : p.amount), p.status === "void" ? "VOID" : ""]);
  const content = [
    ...head(seller, "GUEST STATEMENT", copyNo, false),
    pairs([["Guest", f.guestName ?? "-"], ["Room", f.room ?? "-"], ["Booking", `#${f.reservationId}${f.channelName ? `, ${f.channelName}` : ""}`], ...(f.idType ? [["ID", `${ID_LABEL[f.idType] ?? f.idType} ${f.idNo ?? ""}`] as [string, string]] : []), ["Date", bsWithAd(new Date(Date.now() + 345 * 60000).toISOString().slice(0, 10))]]),
    grid([70, "*", 90, 90], ["Date", "Item", "Amount", "State"], rows, [2]),
    pairs([["Invoiced (open)", `Rs. ${fmt(f.invoiced)}`], ["Not invoiced yet", `Rs. ${fmt(f.pending)}${f.usdEstimate ? " (USD at an estimated rate)" : ""}`], ["Paid", `Rs. ${fmt(f.paid)}`], ["Balance", `Rs. ${fmt(f.balance)}`]]),
    ...(f.cafeExtras.length ? [{ text: `Café bills charged to the room (paid at the café, not part of this balance): ${f.cafeExtras.map((c: any) => `${c.invoiceNumber ?? `order ${c.orderId}`} Rs. ${fmt(c.total)}${c.outstanding > 0 ? " unpaid" : ""}`).join(", ")}.`, fontSize: 8 }] : []),
    { text: "This statement is not a tax invoice.", fontSize: 7.5, color: "#475569", margin: [0, 6, 0, 0] },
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

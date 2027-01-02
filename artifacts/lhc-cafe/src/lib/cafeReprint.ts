// A café bill's reprint (IRD: "Copy of Original (n)"), moved out of the Order log on 2026-12-13 so the hotel's Bills panel
// prints a café bill charged to a room exactly as the Order log does. The caller logs the reprint first
// (POST /orders/:id/print-log, admin) and passes the copy number it got back; this only builds and prints the HTML.
import { billItemsHtml, billDiscountTotalsHtml, paidFigures } from "@/lib/billDiscounts";
import { buildTaxInvoiceHtml, copyLabel, cancelledLine } from "@/lib/taxInvoice";
import { wrapReceipt } from "@/lib/kot";
import { bsDay } from "@/lib/bsDate";
import { paymentSummary } from "@/lib/payments";

// migration 086: a bill whose payment method was corrected says how it is paid now and when that was corrected. Every other
// bill reprints as it always did, with no payment line. Nor does a tax invoice, also an old VAT bill without a TI- number:
// its payment record can be corrected (the admin's setting), its copy always repeats the invoice as issued.
export function methodCorrectedLines(o: any): string {
  if (o?.taxInvoiceNo || Number(o?.vatAmount ?? 0) > 0) return "";
  const last = (o?.paymentMethodChanges ?? []).at(-1);
  return last ? `<p>Payment: ${escHtml(paymentSummary(o))}</p><p style="font-size:11px;">Payment method corrected on ${bsDay(last.changedAt)}</p>` : "";
}
const escHtml = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
function stayBillLines(o: any): string {
  const st = o?.stay;
  if (!st) return "";
  if (st.stayCharge === "breakfast") {
    const n = Number(st.breakfastCount ?? 0), each = n > 0 ? (parseFloat(String(o.totalAmount)) - parseFloat(String(o.vatAmount ?? 0))) / n : 0;
    return `<p style="font-weight:bold;">Billed To: ${escHtml(o.loyaltyCustomerName ?? "Sulimha Durbar")}</p>
      <p>Hotel breakfast (included): ${n} x Rs. ${each.toFixed(2)}</p><p>Room: ${escHtml(st.room)} · Guest: ${escHtml(st.guestName)}</p>`;
  }
  return `<p>Room: ${escHtml(st.room)} · Guest: ${escHtml(st.guestName)} (charged to room)</p>`;
}

// order: a row of GET /orders (items, stay, creditNoteList, tax invoice fields)
export function printCafeReprint(order: any, copyNo: number, printBillType: string) {
  const copy = copyLabel(copyNo); // IRD: "Copy of Original (n)"
  const cancelNote = ((order as any).creditNoteList ?? []).find((n: any) => n.kind === "cancel" || n.kind === "reissue") ?? null;

  // Build and print a simple receipt using the same data pattern as POS
  const billTypeToUse = (order as any).billType || printBillType;
  const vatAmt = parseFloat(String((order as any).vatAmount ?? 0));
  const nonTaxable = parseFloat(String((order as any).nonTaxableAmount ?? 0));
  const total = parseFloat(String(order.totalAmount));
  const preVatTotal = billTypeToUse === "vat" ? total - vatAmt : total;
  const taxable = preVatTotal - nonTaxable;

  const isNcOrder = (order as any).isNc;
  // item-discounts: a bill paid with the line figures frozen reprints its item discounts (a bill from before has none)
  const fig = isNcOrder ? null : paidFigures(order);

  // 5e: a bill paid while VAT was in force reprints as its tax invoice, from the frozen figures
  const receiptHtml = (order as any).taxInvoiceNo && !isNcOrder ? buildTaxInvoiceHtml(order, { reprint: true, copyNo: copyNo, cancelledBy: cancelNote }) : isNcOrder ? `
    <div style="font-family:monospace;font-size:12px;padding:20px;color:black;background:white;">
      <div style="text-align:center;margin-bottom:12px;border-bottom:2px solid #1a1a1a;padding-bottom:12px;">
        <h2 style="font-size:16px;font-weight:bold;margin:0;">Legendary House Cafe & Barista Coffee School</h2>
        <p style="font-size:11px;">Sulimha Durbar, Pimbahal, Nepal</p>
        <p style="font-size:11px;">PAN/VAT No: 194139113</p>
        <p style="font-size:11px;font-weight:bold;margin-top:4px;display:inline-block;border:2px solid #1a1a1a;padding:2px 8px;">NOT CHARGEABLE</p>
        <p style="font-size:12px;font-weight:bold;margin-top:4px;">${copy}</p>
        ${cancelledLine(cancelNote)}
      </div>
      <p style="text-align:center;margin:6px 0;"><span style="display:inline-block;border:2px solid #000;padding:2px 12px;font-weight:bold;font-size:15px;">${(order as any).accountBill ? "ACCOUNT: " + ((order as any).loyaltyCustomerName ?? "") : order.tableNumber ? (order.tableName || `Table ${order.tableNumber}`) : "TAKEAWAY"}</span></p>
      <p>Order #${order.id}</p>
      ${(order as any).invoiceNumber ? `<p style="font-weight:bold;">Invoice No: ${(order as any).invoiceNumber}</p>` : ""}
      <p>Printed ${new Date().toLocaleString("en-US", { timeZone: "Asia/Kathmandu" })} (${copy.toLowerCase()})</p>
      <p style="font-weight:bold;">Issued To: ${(order as any).ncPersonName}</p>
      ${(order as any).ncReason ? `<p>Reason: ${(order as any).ncReason}</p>` : ""}
      <div style="border-top:1px dashed #999;border-bottom:1px dashed #999;padding:8px 0;margin:8px 0;">
        ${order.items?.map((i: any) => `<div style="display:flex;justify-content:space-between;"><span>${i.quantity}× ${i.menuItemName}</span><span>${isNcOrder ? (i.ncCost != null ? "Rs. " + Number(i.ncCost).toFixed(2) : "-") : "Rs. " + parseFloat(i.subtotal).toFixed(0)}</span></div>`).join("")}
      </div>
      <div style="display:flex;justify-content:space-between;font-weight:bold;"><span>COST VALUE (NOT CHARGED)</span><span>Rs. ${total.toFixed(2)}</span></div>
      <div style="margin-top:28px;padding-top:16px;border-top:1px solid #999;display:flex;justify-content:space-between;font-size:11px;">
        <div style="width:45%;"><div style="border-bottom:1px solid #1a1a1a;height:28px;"></div><p style="margin-top:4px;">Authorized By (Staff)</p></div>
        <div style="width:45%;"><div style="border-bottom:1px solid #1a1a1a;height:28px;"></div><p style="margin-top:4px;">Received By (Signature)</p></div>
      </div>
    </div>
  ` : `
    <div style="font-family:monospace;font-size:12px;padding:20px;color:black;background:white;">
      <div style="text-align:center;margin-bottom:12px;border-bottom:2px solid #1a1a1a;padding-bottom:12px;">
        <h2 style="font-size:16px;font-weight:bold;margin:0;">Legendary House Cafe & Barista Coffee School</h2>
        <p style="font-size:11px;">Sulimha Durbar, Pimbahal, Nepal</p>
        <p style="font-size:11px;">PAN/VAT No: 194139113</p>
        ${billTypeToUse === "vat" ? '<p style="font-size:11px;font-weight:bold;">TAX INVOICE (VAT)</p>' : '<p style="font-size:11px;font-weight:bold;">INVOICE</p>'}
        <p style="font-size:12px;font-weight:bold;margin-top:4px;">${copy}</p>
        ${cancelledLine(cancelNote)}
      </div>
      <p style="text-align:center;margin:6px 0;"><span style="display:inline-block;border:2px solid #000;padding:2px 12px;font-weight:bold;font-size:15px;">${(order as any).accountBill ? "ACCOUNT: " + ((order as any).loyaltyCustomerName ?? "") : order.tableNumber ? (order.tableName || `Table ${order.tableNumber}`) : "TAKEAWAY"}</span></p>
      <p>Order #${order.id}</p>
      ${(order as any).invoiceNumber ? `<p style="font-weight:bold;">Invoice No: ${(order as any).invoiceNumber}</p>` : ""}
      <p>Printed ${new Date().toLocaleString("en-US", { timeZone: "Asia/Kathmandu" })} (${copy.toLowerCase()})</p>
      ${(order as any).otherPartyName ? `<p>Billed To: ${(order as any).otherPartyName}</p>` : ""}
      ${stayBillLines(order)}
      ${(order as any).otherPartyPan ? `<p>PAN: ${(order as any).otherPartyPan}</p>` : ""}
      <div style="border-top:1px dashed #999;border-bottom:1px dashed #999;padding:8px 0;margin:8px 0;">
        ${fig ? billItemsHtml(order.items ?? [], fig.item) : order.items?.map((i: any) => `<div style="display:flex;justify-content:space-between;"><span>${i.quantity}× ${i.menuItemName}</span><span>Rs. ${parseFloat(i.subtotal).toFixed(0)}</span></div>`).join("")}
      </div>
      ${fig ? billDiscountTotalsHtml((order.items ?? []).reduce((s: number, i: any) => s + Number(i.subtotal), 0), fig.itemTotal, fig.billTotal) : ""}
      ${billTypeToUse === "vat" ? `
        ${nonTaxable > 0 ? `<div style="display:flex;justify-content:space-between;"><span>Non-Taxable Sales</span><span>Rs. ${nonTaxable.toFixed(2)}</span></div>` : ""}
        <div style="display:flex;justify-content:space-between;"><span>Taxable Sales</span><span>Rs. ${taxable.toFixed(2)}</span></div>
        <div style="display:flex;justify-content:space-between;"><span>VAT @ 13%</span><span>Rs. ${vatAmt.toFixed(2)}</span></div>
        <div style="display:flex;justify-content:space-between;font-weight:bold;border-top:1px solid #333;padding-top:4px;margin-top:4px;"><span>GRAND TOTAL</span><span>Rs. ${total.toFixed(2)}</span></div>
      ` : `
        <div style="display:flex;justify-content:space-between;font-weight:bold;"><span>TOTAL</span><span>Rs. ${total.toFixed(0)}</span></div>
      `}
      ${billTypeToUse === "vat" ? "" : methodCorrectedLines(order)}
    </div>
  `;
  const iframe = document.createElement("iframe");
  iframe.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
  document.body.appendChild(iframe);
  const doc = iframe.contentWindow?.document;
  if (doc) {
    doc.open();
    doc.write(wrapReceipt(receiptHtml));
    doc.close();
    setTimeout(() => { iframe.contentWindow?.print(); setTimeout(() => document.body.removeChild(iframe), 1000); }, 300);
  }

}

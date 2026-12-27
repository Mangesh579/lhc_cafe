import { rupeesInWords } from "../../../api-server/src/lib/words";
import { paidFigures } from "./billDiscounts";
// Step 5e: the tax invoice print (docs/specs/step5-vat-tds.md 17.5), for a bill paid while VAT was in force. Every
// figure comes from what the server froze on the order: the tax invoice number, its date (BS and AD), the taxable
// amount, the VAT rate and amount, and the total. Used by Active Orders after payment and by the Order Log reprint.
const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const round2 = (n: number) => Math.round(n * 100) / 100;
const rs = (v: unknown) => `Rs. ${(Number(v) || 0).toFixed(2)}`;
const row = (l: string, r: string, extra = "") => `<div style="display:flex;justify-content:space-between;gap:8px;${extra}"><span>${l}</span><span>${r}</span></div>`;

// IRD (migration 033): a reprint says "Copy of Original (n)" (n from the server's print log); an abbreviated tax invoice
// (Rule 17: up to the limit, buyer not named) has its own title and no buyer lines
export const copyLabel = (n: number | null | undefined) => `Copy of Original (${n ?? 1})`;
// a cancelled bill (a cancel credit note, or moved to the right customer) reprints with this line under the title
export const cancelledLine = (note: { noteNo: string; noteDate: string } | null | undefined) => note ? `<p style="font-size:13px;font-weight:bold;margin:6px 0;border:2px solid #1a1a1a;padding:2px 8px;display:inline-block;">CANCELLED by credit note ${esc(note.noteNo)} (${esc(note.noteDate)})</p>` : "";
export function buildTaxInvoiceHtml(o: any, opts: { reprint?: boolean; copyNo?: number; payLabel?: string; cancelledBy?: { noteNo: string; noteDate: string } | null } = {}): string {
  const abbreviated = o.taxInvoiceKind === "abbreviated";
  const buyer = abbreviated ? "" : o.otherPartyName || o.loyaltyCustomerName || "";
  const pan = abbreviated ? "" : o.otherPartyPan || o.loyaltyCustomerPan || "";
  // Schedule 6 (IRD build 1, 2026-12-15): a serial number per line and the amount in words; numbering and posting unchanged
  // item-discounts (the accountant's Q7, 2026-12-27): one discount figure per line (its item discount and its share of the
  // bill discount) with the line's net, and the bill discount total in the footer; a bill from before keeps one Discount line
  const fig = paidFigures(o);
  const items = (o.items ?? []).map((i: any, n: number) => {
    const d = fig ? round2((fig.item.get(i.id) ?? 0) + (fig.share.get(i.id) ?? 0)) : 0;
    return row(`${n + 1}. ${i.quantity}× ${esc(i.menuItemName ?? "")}`, rs(i.subtotal))
      + (d > 0 ? row(`<span style="padding-left:14px;font-size:11px;">Discount −${rs(d)}</span>`, `<span style="font-size:11px;">Net ${rs(fig!.net.get(i.id))}</span>`) : "");
  }).join("");
  const discount = Number(o.discountAmount) || 0;
  const footer = fig ? (fig.itemTotal > 0 ? row("Item discounts", `−${rs(fig.itemTotal)}`) : "") + (fig.billTotal > 0 ? row("Bill discount", `−${rs(fig.billTotal)}`) : "")
    : discount > 0 ? row("Discount", `−${rs(discount)}`) : "";
  return `
    <div style="font-family:monospace;font-size:12px;padding:20px;color:black;background:white;">
      <div style="text-align:center;margin-bottom:10px;border-bottom:2px solid #1a1a1a;padding-bottom:10px;">
        <h2 style="font-size:16px;font-weight:bold;margin:0;">Legendary House Cafe & Barista Coffee School</h2>
        <p style="font-size:11px;margin:2px 0;">Sulimha Durbar, Patan</p>
        <p style="font-size:11px;margin:2px 0;">PAN/VAT No: 194139113</p>
        <p style="font-size:12px;font-weight:bold;margin-top:4px;display:inline-block;border:2px solid #1a1a1a;padding:2px 8px;">${abbreviated ? "ABBREVIATED TAX INVOICE" : "TAX INVOICE"}</p>
        ${opts.reprint ? `<p style="font-size:12px;font-weight:bold;margin-top:4px;">${copyLabel(opts.copyNo)}</p>` : ""}
        ${cancelledLine(opts.cancelledBy)}
      </div>
      <p style="margin:2px 0;font-weight:bold;">Tax Invoice No: ${esc(o.taxInvoiceNo)}</p>
      <p style="margin:2px 0;">Date: ${esc(o.taxInvoiceDayBs ?? "")} (${esc(o.taxInvoiceDay ?? "")})</p>
      ${o.invoiceNumber ? `<p style="margin:2px 0;font-size:11px;">Bill ref: ${esc(o.invoiceNumber)} · Order #${o.id}</p>` : ""}
      ${buyer ? `<p style="margin:2px 0;">Buyer: ${esc(buyer)}</p>` : ""}
      ${pan ? `<p style="margin:2px 0;">Buyer's PAN: ${esc(pan)}</p>` : ""}
      ${opts.payLabel ? `<p style="margin:2px 0;">Payment: ${esc(opts.payLabel)}</p>` : ""}
      <div style="border-top:1px dashed #999;border-bottom:1px dashed #999;padding:8px 0;margin:8px 0;">${items}</div>
      ${footer}
      ${row("Taxable amount", rs(o.taxableAmount))}
      ${row(`VAT @ ${Number(o.vatRate) || 13}%`, rs(o.vatAmount))}
      ${row(abbreviated ? "TOTAL (VAT included)" : "TOTAL", rs(o.totalAmount), "font-weight:bold;font-size:14px;border-top:2px solid #1a1a1a;margin-top:6px;padding-top:6px;")}
      <p style="margin:6px 0 0;font-size:11px;">In words: ${esc(rupeesInWords(Number(o.totalAmount) || 0))}</p>
      <p style="text-align:center;margin-top:16px;font-size:11px;">Thank you for visiting LHC!</p>
    </div>`;
}

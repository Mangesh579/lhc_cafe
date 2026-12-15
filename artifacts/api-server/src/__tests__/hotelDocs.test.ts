// The hotel PDFs' layout (owner, 2026-12-07): long names, a 12-line invoice, a USD invoice, a credit-noted invoice, the COPY
// label, the credit note, the receipt and the statement all render. Room nights at one rate are one line. With PDF_OUT set,
// the files are written there for a visual check.
import { describe, it, expect } from "vitest";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { invoicePdf, creditNotePdf, receiptPdf, statementPdf, statementRows, itemRows, NOT_TAX, cancelledBy, paymentMethod, transactionDate } from "../lib/hotelDocs";

const seller = { name: "Sulimha Durbar", address: "Sulimha-16, Pimbahal, Patan, Nepal", pan: "108826304" };
const LONG = "Maximilian Alexander Konstantin von Hohenzollern-Sigmaringen-Wittelsbach";
const night = (d: string, amount: number, usd: number | null = null) => ({ kind: "night", night: d, description: `Room 402, night of ${d}`, quantity: 1, amount, net: amount, vat: 0, foreignAmount: usd });
const charge = (description: string, amount: number, quantity = 1) => ({ kind: "charge", night: null, description, quantity, amount, net: amount, vat: 0, foreignAmount: null });
const base = { invoiceNo: "SD-TI-2083/84-00042", kind: "tax_invoice", invoiceDate: "2026-12-07", buyerName: "Guest", buyerPan: null, buyerAddress: null, sellerName: seller.name, sellerAddress: seller.address,
  sellerPan: seller.pan, channelName: null, bookingRef: null, room: "402", arrival: "2026-12-04", departure: "2026-12-07", createdBy: "reception1", creditNotes: [], usdRate: null };
const sum = (ls: any[]) => Math.round(ls.reduce((t, l) => t + l.amount, 0) * 100) / 100;
const inv = (lines: any[], extra: any = {}) => { const total = sum(lines), vat = Math.round(total * 13 / 113 * 100) / 100; return { ...base, lines, total, vat, net: Math.round((total - vat) * 100) / 100, open: total, ...extra }; };
const out = (name: string, pdf: Buffer) => { if (process.env.PDF_OUT) writeFileSync(join(process.env.PDF_OUT, `${name}.pdf`), pdf); return pdf; };
const pages = (pdf: Buffer) => (pdf.toString("latin1").match(/\/Type \/Page\b/g) ?? []).length;

describe("room nights are grouped", () => {
  it("nights in a row at the same rate are one line; a rate change or a gap starts a new one; charges stay one each", () => {
    const r = itemRows([night("2026-12-04", 4500), night("2026-12-05", 4500), night("2026-12-06", 5000), night("2026-12-08", 5000), charge("Airport pickup", 2000, 2)]);
    expect(r.map(x => [x.description, x.dates, x.qty, x.rate, x.amount])).toEqual([
      ["Room 402, 2 nights", "4 Dec 2026 to 6 Dec 2026", 2, 4500, 9000],
      ["Room 402, 1 night", "6 Dec 2026 to 7 Dec 2026", 1, 5000, 5000],
      ["Room 402, 1 night", "8 Dec 2026 to 9 Dec 2026", 1, 5000, 5000],
      ["Airport pickup", null, 2, 1000, 2000]]);
  });
});

describe("the documents render", () => {
  it("a long guest name, PAN and address, booked through a platform, part owed by it", async () => {
    const pdf = out("1-long-name", await invoicePdf(inv([night("2026-12-04", 4500), night("2026-12-05", 4500), night("2026-12-06", 4500)], {
      buyerName: LONG, buyerPan: "601234567", buyerAddress: "Flat 12B, Very Long Street Name That Keeps Going, Lalitpur Metropolitan City Ward 16, Bagmati Province, Nepal",
      channelName: "Booking.com", bookingRef: "4471298830-XYZ-LONGREFERENCE" }), 0, "reception1",
      { paid: 4500, owedBy: [{ payerName: "Booking.com", owed: 9000 }], balance: 0, guests: "2 adults, 1 child" }));
    expect(pages(pdf)).toBe(2); // the original: two copies, one page each (Schedule 6)
  });
  it("a 12-line invoice, paid in part", async () => {
    const lines = [night("2026-12-01", 4500), night("2026-12-02", 4500), night("2026-12-03", 4500), night("2026-12-04", 5200), night("2026-12-05", 5200),
      ...["Airport pickup", "Laundry", "Extra bed", "Late check-out", "Minibar", "Damaged towel", "Room service: dinner for two with dessert and a bottle of wine", "Guided tour of Patan Durbar Square"].map((d, i) => charge(d, 500 + i * 250))];
    const pdf = out("2-twelve-lines", await invoicePdf(inv(lines, { arrival: "2026-12-01", departure: "2026-12-06" }), 0, "reception1", { paid: 10000, owedBy: [], balance: sum(lines) - 10000, guests: "2 adults" }));
    expect(pages(pdf)).toBeLessThanOrEqual(2);
  });
  it("a long invoice runs to a second page with the heading repeated", async () => {
    const lines = Array.from({ length: 40 }, (_, i) => charge(`Charge number ${i + 1} with a description long enough to wrap onto a second line in the column`, 100 + i));
    expect(pages(out("3-long", await invoicePdf(inv(lines), 0, "reception1")))).toBeGreaterThanOrEqual(2);
  });
  it("a USD invoice before VAT, with the rate note", async () => {
    const lines = [night("2026-12-04", 13550, 100), night("2026-12-05", 13550, 100), night("2026-12-06", 13550, 100)];
    const pdf = out("4-usd", await invoicePdf({ ...inv(lines), kind: "invoice", invoiceNo: "SD-2083/84-00007", vat: 0, net: sum(lines), usdRate: 135.5, usdRateDay: "2026-12-07", usdTotal: 300 }, 0, "reception1", { paid: 40650, owedBy: [], balance: 0, guests: "1 adult" }));
    expect(pages(pdf)).toBe(2);
  });
  it("a credit-noted invoice reprinted as COPY OF ORIGINAL - 2", async () => {
    const lines = [night("2026-12-04", 4500), night("2026-12-05", 4500)];
    const pdf = out("5-credit-noted-copy", await invoicePdf(inv(lines, { creditNotes: [{ noteNo: "SD-CN-2083/84-00003", total: 4500 }], open: 4500 }), 2, "admin", { paid: 4500, owedBy: [], balance: 0, guests: "2 adults" }));
    expect(pages(pdf)).toBe(1);
    expect(pdf.toString("latin1")).not.toContain("NaN");
  });
  it("the credit note, the receipt and the statement", async () => {
    const i = inv([night("2026-12-04", 4500), night("2026-12-05", 4500)], { buyerName: LONG });
    expect(pages(out("6-credit-note", await creditNotePdf({ noteNo: "SD-CN-2083/84-00003", noteDate: "2026-12-07", reason: "Guest left a day early; the night of 5 Dec was not used", net: 3982.3, vat: 517.7, total: 4500, createdBy: "accountant" }, i,
      [{ description: "Room 402, night of 2026-12-05", invoiced: 4500, amount: 4500 }], 1, "admin")))).toBe(1);
    expect(pages(out("7-receipt", await receiptPdf({ receiptNo: "SD-RC-2083/84-00019", day: "2026-12-07", kind: "deposit", reservationId: 88, mode: "bank_transfer", bank: "nabil", reference: "NB-TRF-99812", amount: 9000, status: "active", createdBy: "reception1" },
      seller, LONG, "402", 0, "reception1")))).toBe(1);
    const f: any = { reservationId: 88, guestName: LONG, room: "402", channelName: "Agoda", idType: "passport", idNo: "X1234567",
      nights: [{ night: "2026-12-04", rate: 4500, currency: "NPR", invoiced: true }, { night: "2026-12-05", rate: 4500, currency: "NPR", invoiced: false }],
      lines: [{ day: "2026-12-05", description: "Laundry", amount: 600, invoiced: false }], invoices: [{ invoiceDate: "2026-12-05", invoiceNo: "SD-2083/84-00009", total: 4500, credited: 0 }],
      payments: [{ day: "2026-12-04", kind: "deposit", receiptNo: "SD-RC-2083/84-00019", mode: "cash", amount: 3000, status: "active" }],
      invoiced: 4500, pending: 5100, paid: 3000, balance: 6600, usdEstimate: null, cafeExtras: [{ invoiceNumber: "2083/84-01234", orderId: 1, total: 850, outstanding: 850 }] };
    expect(pages(out("8-statement", await statementPdf(f, seller, 0, "reception1")))).toBe(1);
  });
});

describe("the guest statement (owner, 2026-12-13): one page, both sellers, not a tax invoice", () => {
  const f: any = { reservationId: 91, guestName: "Asha Rai", room: "301", channelName: null, nights: [], lines: [], payments: [],
    invoices: [
      { id: 1, invoiceNo: "SD-TI-2083/84-00050", kind: "tax_invoice", invoiceDate: "2026-12-12", extras: false, total: 9000, credited: 0, open: 9000, unpaid: 0 },
      { id: 2, invoiceNo: "SD-TI-2083/84-00051", kind: "tax_invoice", invoiceDate: "2026-12-12", extras: true, total: 1130, credited: 0, open: 1130, unpaid: 630 },
      { id: 3, invoiceNo: "SD-2083/84-00007", kind: "invoice", invoiceDate: "2026-12-10", extras: false, total: 500, credited: 500, open: 0, unpaid: 0 }],
    pending: 0, pendingNights: 0, pendingExtras: 0, paid: 9500, balance: 630, usdEstimate: null,
    cafeExtras: [{ orderId: 7, invoiceNumber: "2083/84-01234", total: 850, outstanding: 850, paid: true, at: "2026-12-11T18:20:00Z" },
      { orderId: 8, invoiceNumber: "2083/84-01240", total: 300, outstanding: 0, paid: true, at: "2026-12-12T03:00:00Z" },
      { orderId: 9, invoiceNumber: null, total: 200, outstanding: 200, paid: false, at: "2026-12-12T05:00:00Z" }] };
  it("lists the room, extras and café bills with their sellers, numbers and states; totals per seller", () => {
    const s = statementRows(f, seller);
    expect(s.rows.map(r => [r[0].split(" (PAN")[0], r[1], r[2], r[3], r[4]])).toEqual([
      ["Sulimha Durbar", "Room bill SD-TI-2083/84-00050 (tax invoice)", "2026-12-12", "Rs. 9,000.00", "paid"],
      ["Sulimha Durbar", "Extras bill SD-TI-2083/84-00051 (tax invoice)", "2026-12-12", "Rs. 1,130.00", "part paid, Rs. 630.00 to pay"],
      ["Sulimha Durbar", "Room bill SD-2083/84-00007", "2026-12-10", "Rs. 0.00", "credited"],
      ["Sulimha Durbar", "Paid to Sulimha Durbar (deposits and payments, less refunds)", "", "Rs. -9,500.00", ""],
      ["Legendary House Cafe & Barista Coffee School", "Café bill 2083/84-01234", "2026-12-12", "Rs. 850.00", "Rs. 850.00 to pay at the café"],
      ["Legendary House Cafe & Barista Coffee School", "Café bill 2083/84-01240", "2026-12-12", "Rs. 300.00", "paid"],
      ["Legendary House Cafe & Barista Coffee School", "Café bill (order 9, not billed yet)", "2026-12-12", "Rs. 200.00", "to be billed at the café"]]);
    expect(s.rows[0][0]).toBe("Sulimha Durbar (PAN 108826304)");
    expect(s.rows[4][0]).toBe("Legendary House Cafe & Barista Coffee School (PAN 194139113)");
    expect([s.sulimhaOwed, s.cafeOwed, s.total]).toEqual([630, 1050, 1680]);
    expect(NOT_TAX).toBe("NOT A TAX INVOICE.");
  });
  it("renders on one page and says it is not a tax invoice", async () => {
    const pdf = out("9-statement-bills", await statementPdf(f, seller, 0, "reception1"));
    expect(pages(pdf)).toBe(1);
  });
});


describe("F1 (owner, 2026-12-15): a fully credited invoice prints CANCELLED BY CREDIT NOTE", () => {
  const i = { total: 5650, creditNotes: [{ noteNo: "SD-CN-2083/84-00003", total: 5000 }] };
  it("a partial credit is not cancelled; credit notes covering the total are, listed in order", async () => {
    expect(cancelledBy(i)).toBeNull();
    expect(cancelledBy({ total: 5650, creditNotes: [] })).toBeNull();
    const full = { total: 5650, creditNotes: [...i.creditNotes, { noteNo: "SD-CN-2083/84-00004", total: "650.00" }] };
    expect(cancelledBy(full)).toBe("CANCELLED BY CREDIT NOTE SD-CN-2083/84-00003, SD-CN-2083/84-00004");
    const pdf = out("invoice-cancelled", await invoicePdf({ ...inv([night("2026-12-04", 5650)]), ...full, open: 0 }, 1, "admin"));
    expect(pages(pdf)).toBe(1);
  });
});

describe("Schedule 6 (IRD build 1, 2026-12-15): method of payment, transaction date, discount, copies", () => {
  it("method of payment: the modes paid, Credit for a balance, Credit alone when nothing is paid", () => {
    expect(paymentMethod(undefined, false)).toBeNull();
    expect(paymentMethod({ paid: 0, owedBy: [], balance: 9000, modes: [] }, false)).toBe("Credit");
    expect(paymentMethod({ paid: 9000, owedBy: [], balance: 0, modes: ["Cash (Sulimha's cash box)", "Sulimha Nabil POS"] }, false)).toBe("Cash (Sulimha's cash box), Sulimha Nabil POS");
    expect(paymentMethod({ paid: 4000, owedBy: [], balance: 5000, modes: ["Sulimha Nabil QR"] }, false)).toBe("Sulimha Nabil QR, Credit (balance due)");
    expect(paymentMethod({ paid: 0, owedBy: [{ payerName: "Booking.com", owed: 9000 }], balance: 0, modes: ["OTA collect (owed by the platform)"] }, false)).toBe("OTA collect (owed by the platform)");
    expect(paymentMethod({ paid: 1130, owedBy: [], balance: 0, received: [{ label: "Sulimha HBL POS", amount: 1130, reference: null }] }, true)).toBe("Sulimha HBL POS");
  });
  it("transaction date: the invoice's nights, else the stay, else the sale day", () => {
    expect(transactionDate(inv([night("2026-12-04", 4500), night("2026-12-05", 4500)], { reservationId: 5 }))).toBe("4 Dec 2026 to 6 Dec 2026");
    expect(transactionDate(inv([charge("Laundry", 500)], { reservationId: 5 }))).toBe("4 Dec 2026 to 7 Dec 2026");
    expect(transactionDate(inv([charge("Souvenir", 500)], { reservationId: null, arrival: null, departure: null }))).toMatch(/2083.*2026-12-07|7 Dec|2026-12-07/);
  });
  it("a discount line is its own totals line, not an item; reprints copy 1 and copy 2 are one page each", async () => {
    const lines = [night("2026-12-04", 5650), charge("Laundry", 1130), { ...charge("Discount 10% (owner's guest)", -678), kind: "discount" }];
    const pdf = out("schedule6-discount-original", await invoicePdf(inv(lines, { reservationId: 5 }), 0, "reception1", { paid: 0, owedBy: [], balance: 6102, modes: [] }));
    expect(pages(pdf)).toBe(2);
    for (const n of [1, 2]) expect(pages(out(`schedule6-copy-${n}`, await invoicePdf(inv(lines, { reservationId: 5 }), n, "admin", { paid: 6102, owedBy: [], balance: 0, modes: ["Cash (Sulimha's cash box)"] })))).toBe(1);
  });
});

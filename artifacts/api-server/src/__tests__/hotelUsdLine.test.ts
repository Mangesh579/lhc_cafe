// D5 (owner, rehearsal 1B): the hotel invoice prints "For information: US$ ..." only for a booking priced in US dollars.
// A rupee invoice issued before the change still carries a stored rate; it must not print the line either.
import { describe, it, expect } from "vitest";
import { inflateSync } from "node:zlib";
import { invoicePdf } from "../lib/hotelDocs";

// the text of a PDF: inflate its streams and read the strings drawn
function pdfText(buf: Buffer): string {
  const s = buf.toString("latin1"); const out: string[] = []; let i = 0;
  while ((i = s.indexOf("stream", i)) >= 0) {
    let a = i + 6; if (s[a] === "\r") a++; if (s[a] === "\n") a++;
    const b = s.indexOf("endstream", a); if (b < 0) break;
    try {
      const t = inflateSync(Buffer.from(s.slice(a, b), "latin1")).toString("latin1");
      for (const m of t.matchAll(/\[(.*?)\]\s*TJ|<([0-9a-fA-F]+)>\s*Tj|\((.*?)\)\s*Tj/g)) {
        if (m[1] != null) out.push([...m[1].matchAll(/<([0-9a-fA-F]+)>|\((.*?)\)/g)].map(x => (x[1] ? Buffer.from(x[1], "hex").toString("latin1") : x[2])).join(""));
        else if (m[2]) out.push(Buffer.from(m[2], "hex").toString("latin1")); else out.push(m[3]);
      }
    } catch { /* not a deflated stream */ }
    i = b + 9;
  }
  return out.join(" ").replace(/\s+/g, " ");
}
const base = { invoiceNo: "SD-2083/84-00001", kind: "invoice", invoiceDate: "2026-12-18", buyerName: "Claire Dubois", room: "401", arrival: "2026-12-17", departure: "2026-12-18",
  sellerName: "Sulimha Durbar", sellerAddress: "Sulimha-16, Pimbahal, Patan, Nepal", sellerPan: "108826304", net: 6000, vat: 0, total: 6000, credited: 0, creditNotes: [],
  usdRate: 149.06, usdTotal: 40.25, usdRateDay: "2026-12-18", usdCarriedFrom: null };

describe("the USD line on a hotel invoice (D5)", () => {
  it("a booking priced in rupees: no USD line, even with a rate stored on an older invoice", async () => {
    const t = pdfText(await invoicePdf({ ...base, lines: [{ description: "Room 401, night of 2026-12-17", quantity: 1, amount: 6000, currency: "NPR", foreignAmount: null }] }, 0, "test"));
    expect(t).toMatch(/Claire Dubois/); // the text is readable
    expect(t).not.toMatch(/For information/);
  });
  it("a booking priced in US dollars: the USD line is printed", async () => {
    const t = pdfText(await invoicePdf({ ...base, lines: [{ description: "Room 401, night of 2026-12-17", quantity: 1, amount: 6000, currency: "USD", foreignAmount: 40.25 }] }, 0, "test"));
    expect(t).toMatch(/For information: US\$ 40\.25 at NRB's selling rate of Rs\. 149\.06/);
  });
});

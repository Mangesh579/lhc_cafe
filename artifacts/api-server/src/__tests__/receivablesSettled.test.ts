// Receivables > a customer: the "Settled" folder's grouping (owner, 2026-12-13), a pure function of the detail response.
import { describe, it, expect, beforeAll } from "vitest";

const WEB = "../../../lhc-cafe/src/";
let split: (d: any) => any;
beforeAll(async () => { split = (await import(/* @vite-ignore */ `${WEB}lib/receivablesSettled`)).splitSettled; });

const inv = (orderId: number, outstanding: number) => ({ orderId, invoiceNumber: `INV-${orderId}`, outstanding });
const rcp = (voucherNo: string, allocs: { orderId?: number; feeInvoiceId?: number }[], unallocated = 0, status = "active") =>
  ({ voucherNo, status, unallocated, allocations: allocs.map(a => ({ orderId: a.orderId ?? null, feeInvoiceId: a.feeInvoiceId ?? null })) });
const e = (type: string, ref: string, orderId: number | null, balance: number) => ({ type, ref, orderId, balance });
const ids = (l: any[], k = "orderId") => l.map(x => x[k]);

describe("Receivables settled folder", () => {
  it("1: credit and course fee invoices with nothing outstanding are settled", () => {
    const s = split({ invoices: [inv(1, 0), inv(2, 150), inv(3, 0.004)], feeInvoices: [{ feeInvoiceId: 7, outstanding: 0 }, { feeInvoiceId: 8, outstanding: 500 }], receipts: [], ledger: [] });
    expect(ids(s.invoices.settled)).toEqual([1, 3]); expect(ids(s.invoices.open)).toEqual([2]);
    expect(ids(s.feeInvoices.settled, "feeInvoiceId")).toEqual([7]); expect(ids(s.feeInvoices.open, "feeInvoiceId")).toEqual([8]);
  });

  it("2: credit notes on settled invoices and void notes are settled", () => {
    const s = split({ invoices: [inv(1, 0), inv(2, 100)], notes: [{ id: 1, orderId: 1, status: "active" }, { id: 2, orderId: 2, status: "active" }, { id: 3, orderId: 2, status: "void" }], receipts: [], ledger: [] });
    expect(ids(s.notes.settled, "id")).toEqual([1, 3]); expect(ids(s.notes.open, "id")).toEqual([2]);
  });

  it("3: a receipt is settled only when every invoice it paid is settled and nothing is unallocated", () => {
    const s = split({ invoices: [inv(1, 0), inv(2, 40)], feeInvoices: [{ feeInvoiceId: 9, outstanding: 0 }], receipts: [
      rcp("RV-1", [{ orderId: 1 }, { feeInvoiceId: 9 }]), // all paid
      rcp("RV-2", [{ orderId: 1 }, { orderId: 2 }]),        // part paid an open invoice
      rcp("RV-3", [{ orderId: 1 }], 25),                    // advance left
      rcp("RV-4", [], 0, "void"),
    ], ledger: [] });
    expect(ids(s.receipts.settled, "voucherNo")).toEqual(["RV-1", "RV-4"]); expect(ids(s.receipts.open, "voucherNo")).toEqual(["RV-2", "RV-3"]);
  });

  it("4: the ledger up to the last zero balance with everything settled moves; else it stays whole", () => {
    const invoices = [inv(1, 0), inv(2, 0), inv(3, 300)];
    const receipts = [rcp("RV-1", [{ orderId: 1 }]), rcp("RV-2", [{ orderId: 2 }])];
    const ledger = [e("invoice", "INV-1", 1, 100), e("receipt", "RV-1", null, 0), e("invoice", "INV-2", 2, 200), e("receipt", "RV-2", null, 0), e("invoice", "INV-3", 3, 300)];
    const s = split({ invoices, receipts, ledger });
    expect(s.ledger.settled.map((x: any) => x.ref)).toEqual(["INV-1", "RV-1", "INV-2", "RV-2"]);
    expect(s.ledger.open.map((x: any) => x.ref)).toEqual(["INV-3"]); expect(s.ledger.open[0].balance).toBe(300); expect(s.ledger.broughtForward).toBe(true);
    // never reached 0: whole
    const w = split({ invoices: [inv(3, 300)], receipts: [], ledger: [e("invoice", "INV-3", 3, 300)] });
    expect(w.ledger.settled).toEqual([]); expect(w.ledger.open).toHaveLength(1); expect(w.ledger.broughtForward).toBe(false);
    // a zero balance with an advance left on a receipt (nothing is unallocated is not true) does not cut there
    const a = split({ invoices: [inv(1, 0)], receipts: [rcp("RV-1", [{ orderId: 1 }], 50)], ledger: [e("receipt", "RV-1", null, -50), e("invoice", "INV-1", 1, 0)] });
    expect(a.ledger.settled).toEqual([]);
  });

  it("5: everything settled leaves the open lists empty", () => {
    const s = split({ invoices: [inv(1, 0)], notes: [{ id: 1, orderId: 1, status: "active" }], receipts: [rcp("RV-1", [{ orderId: 1 }])], ledger: [e("invoice", "INV-1", 1, 100), e("receipt", "RV-1", null, 0)] });
    expect([s.invoices.open, s.notes.open, s.receipts.open, s.ledger.open].every(l => l.length === 0)).toBe(true);
  });

  it("returns to the open lists when it becomes unsettled (a receipt voided)", () => {
    const before = { invoices: [inv(1, 0)], notes: [{ id: 1, orderId: 1, status: "active" }], receipts: [rcp("RV-1", [{ orderId: 1 }])], ledger: [e("invoice", "INV-1", 1, 100), e("receipt", "RV-1", null, 0)] };
    expect(split(before).invoices.open).toHaveLength(0);
    // the server's next answer after voiding RV-1: the invoice owes again, the receipt is void and out of the ledger
    const after = split({ ...before, invoices: [inv(1, 100)], receipts: [rcp("RV-1", [{ orderId: 1 }], 0, "void")], ledger: [e("invoice", "INV-1", 1, 100)] });
    expect(ids(after.invoices.open)).toEqual([1]); expect(ids(after.notes.open, "id")).toEqual([1]);
    expect(after.ledger.open).toHaveLength(1); expect(after.ledger.broughtForward).toBe(false);
  });
});

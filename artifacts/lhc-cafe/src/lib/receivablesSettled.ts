// Receivables > a customer: what is finished goes into the "Settled" folder (owner, 2026-12-13). Worked out from the
// customer detail response at load time; nothing is stored, so an item that becomes unsettled (a receipt voided, a note
// changed) is back in the open lists on the next load.
const OPEN = 0.005; // anything owed or unallocated above half a paisa is still open

type Inv = { orderId: number; outstanding: number };
type Fee = { feeInvoiceId: number; outstanding: number };
type Note = { orderId: number; status: string };
type Alloc = { orderId: number | null; feeInvoiceId?: number | null };
type Receipt = { voucherNo: string; status: string; unallocated: number; allocations: Alloc[] };
type Entry = { type: string; ref: string; orderId: number | null; balance: number };

export function splitSettled<I extends Inv, F extends Fee, N extends Note, R extends Receipt, E extends Entry>(d: { invoices: I[]; feeInvoices?: F[]; notes?: N[]; receipts: R[]; ledger: E[] }) {
  const invDone = new Map(d.invoices.map(i => [i.orderId, i.outstanding <= OPEN]));
  const feeDone = new Map((d.feeInvoices ?? []).map(f => [f.feeInvoiceId, f.outstanding <= OPEN]));
  const feeDoneByRef = new Map((d.feeInvoices ?? []).map((f: any) => [f.taxInvoiceNo ?? f.invoiceNumber, f.outstanding <= OPEN]));
  // rule 2: a credit note on a settled invoice, or a void one
  const noteDone = (n: Note) => n.status === "void" || invDone.get(n.orderId) === true;
  // rule 3: every invoice it paid is settled and nothing is left unallocated (a void receipt is finished too)
  const receiptDone = (r: Receipt) => r.status === "void" || (r.unallocated <= OPEN && r.allocations.every(a =>
    a.orderId != null ? invDone.get(a.orderId) === true : a.feeInvoiceId != null ? feeDone.get(a.feeInvoiceId) === true : true));
  const rcpDone = new Map(d.receipts.map(r => [r.voucherNo, receiptDone(r)]));
  // rule 4: the last entry after which the balance is exactly 0 and every document up to it is settled
  const entryDone = (e: Entry) =>
    e.type === "invoice" ? invDone.get(e.orderId!) === true
    : e.type === "credit_note" ? invDone.get(e.orderId!) === true
    : e.type === "receipt" ? rcpDone.get(e.ref) === true
    : e.type === "fee_invoice" ? feeDoneByRef.get(e.ref) === true
    : true; // fee credit notes and refunds follow their fee invoice; the zero balance covers them
  let cut = -1;
  for (let k = 0, ok = true; k < d.ledger.length; k++) {
    ok = ok && entryDone(d.ledger[k]);
    if (!ok) break;
    if (Math.abs(d.ledger[k].balance) < OPEN) cut = k;
  }
  const part = <T,>(list: T[], done: (x: T) => boolean) => ({ open: list.filter(x => !done(x)), settled: list.filter(done) });
  return {
    invoices: part(d.invoices, i => invDone.get(i.orderId) === true), // rule 1
    feeInvoices: part(d.feeInvoices ?? [], f => feeDone.get(f.feeInvoiceId) === true),
    notes: part(d.notes ?? [], noteDone),
    receipts: part(d.receipts, receiptDone),
    ledger: { settled: d.ledger.slice(0, cut + 1), open: d.ledger.slice(cut + 1), broughtForward: cut >= 0 },
  };
}

// Dashboard: purchase bills the head chef or head barista entered, waiting for the admin, the accountant or a supervisor
// (migration 043). Review shows the bill as typed; Approve posts it (stock, supplier, expenses) exactly like an ordinary bill;
// Reject needs a reason. Nothing changes before approval.
import { askText } from "@/components/ui/ask";
import { useState, useEffect, useCallback } from "react";
import { useLocation } from "wouter";
import { dayCount } from "@/lib/bsDate";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useAccess } from "@/lib/access";
import { apiJson } from "@/lib/expenseApi";
import { StockLabel } from "@/components/StockChoice";
import { Why } from "@/components/ui/why";

// mixed-dept-bills: a request is "kitchen", "bar" (drinks) or "both" (one supplier bill with kitchen and drinks ingredients)
const deptWords = (d: string) => d === "both" ? "kitchen and drinks" : d === "kitchen" ? "kitchen" : "drinks";

const rs = (n: number) => `Rs ${Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const PAID: Record<string, string> = { drawer: "cash from the drawer", cheque: "cheque", online: "online transfer" };

export default function PurchaseRequestsCard() {
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  const [rows, setRows] = useState<any[]>([]);
  const [open, setOpen] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  // Build 18: the price check at approval (costs may have moved since it was sent): the lines it stopped, and the approver's tick
  const [stop, setStop] = useState<string[] | null>(null);
  const [priceOk, setPriceOk] = useState(false);
  // Build 11: "Approve purchase-bill requests" on either stock page (the API lists only the departments the role approves)
  const acc = useAccess();
  const isApprover = acc.can("stock_kitchen", "purchase_approve") || acc.can("stock_drinks", "purchase_approve");
  const bothApprover = acc.can("stock_kitchen", "purchase_approve") && acc.can("stock_drinks", "purchase_approve");
  const mixedWhy = (r: any) => r?.department === "both" && !bothApprover ? "This bill has kitchen and drinks ingredients: only a login that approves both (or the admin) can approve or reject it." : null;
  const load = useCallback(() => { if (isApprover) apiJson("/purchase-bills/requests").then(setRows).catch(() => setRows([])); }, [isApprover]);
  useEffect(() => { load(); }, [load]);
  if (!isApprover || !rows.length) return null;
  const approve = async (r: any) => {
    setBusy(true);
    try { const a = await apiJson(`/purchase-bills/requests/${r.id}/approve`, "POST", stop && priceOk ? { confirmPrices: true } : {}); toast({ title: `Approved: ${a.bill.pjNumber}`, description: r.addsToStock === false ? "Recorded only: the supplier and costs are updated, the stock is not changed." : "Stock, supplier and costs are updated." }); close(); load(); }
    catch (e: any) {
      if (Array.isArray(e?.priceCheck)) { setStop(e.priceCheck.map((f: any) => f.message)); setPriceOk(false); }
      else toast({ title: "Not approved", description: e?.error, variant: "destructive" });
    }
    finally { setBusy(false); }
  };
  const reject = async (r: any) => {
    const reason = await askText({ title: `Reject bill ${r.billNumber} from ${r.supplierName}?`, label: "Reason", hint: "The person who entered it sees it.", confirm: "Reject bill", danger: true });
    if (!reason?.trim()) return;
    try { await apiJson(`/purchase-bills/requests/${r.id}/reject`, "POST", { reason }); toast({ title: "Rejected" }); close(); load(); }
    catch (e: any) { toast({ title: "Not rejected", description: e?.error, variant: "destructive" }); }
  };
  const close = () => { setOpen(null); setStop(null); setPriceOk(false); };
  const b = open?.body ?? {};
  return (
    <Card className="border-amber-300"><CardContent className="p-4 text-sm space-y-2">
      <p className="font-semibold">Purchase bills waiting for approval ({rows.length})</p>
      <ul className="divide-y">{rows.map(r => <li key={r.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
        <span><strong>{r.supplierName}</strong> · bill {r.billNumber} · {r.billDate} · {rs(r.total)} <span className="text-muted-foreground">· entered by {r.submittedBy} ({deptWords(r.department)})</span> <StockLabel addsToStock={r.addsToStock} items={r.lines?.length ?? 0} />{r.sameDay?.over && <span className="text-primary-text font-medium"> · same seller that day: {rs(r.sameDay.withThis)} with this one</span>}</span>
        <Button size="sm" onClick={() => setOpen(r)}>Review</Button>
      </li>)}</ul>
      <Dialog open={!!open} onOpenChange={o => !o && close()}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader><DialogTitle>{open?.supplierName}: bill {open?.billNumber}</DialogTitle></DialogHeader>
          {open && <div className="space-y-2 text-sm">
            <p><StockLabel addsToStock={open.addsToStock} items={open.lines?.length ?? 0} /></p>
            <p>PAN {open.pan} · dated {open.billDate} · {b.terms === "cash" ? `paid ${PAID[b.paidVia] ?? b.paidVia}${b.paymentReference ? ` (${b.paymentReference})` : ""}` : `on credit, ${dayCount(b.creditDays)}`} · {b.billType === "vat" ? "VAT bill" : "PAN bill"}</p>
            <table className="w-full text-sm"><thead className="text-xs text-muted-foreground text-left"><tr><th className="py-1">Ingredient</th><th className="py-1">Department</th><th className="py-1 text-right">Quantity</th><th className="py-1 text-right">Amount</th></tr></thead>
              <tbody className="divide-y">{open.lines.map((l: any, i: number) => <tr key={i}><td className="py-1">{l.name}</td><td className="py-1">{l.department === "kitchen" ? "Kitchen" : l.department ? "Drinks" : ""}</td><td className="py-1 text-right">{l.quantity} {l.unit}{l.packWords ? <div className="text-xs text-muted-foreground">{l.packWords}</div> : null}{l.piecesCounted ? <div className="text-xs text-muted-foreground">{l.piecesCounted} pieces counted (trimming waste is worked out again on approval)</div> : null}</td><td className="py-1 text-right">{rs(l.amount)}{l.vatAmount ? ` + VAT ${rs(l.vatAmount)}` : ""}</td></tr>)}</tbody></table>
            {b.billVat ? <p>VAT on the bill: {rs(b.billVat)}</p> : null}
            <p className="font-semibold">Total {rs(open.total)}</p>
            {open.sameDay?.count > 0 && <div role={open.sameDay.over ? "alert" : undefined} className={open.sameDay.over ? "rounded-md border border-amber-300 bg-amber-50 text-amber-900 px-3 py-2" : "text-muted-foreground"}>
              <p>Same seller, same day: {open.sameDay.count} {open.sameDay.count === 1 ? "voucher" : "vouchers"} already saved for {rs(open.sameDay.savedTotal)}; with this one {rs(open.sameDay.withThis)}.</p>
              {open.sameDay.over && <p>That is above the cash payment limit of {rs(open.sameDay.limit)} for one seller in one day. Approving is still allowed.</p>}
            </div>}
            {b.notes && <p className="text-muted-foreground">Note: {b.notes}</p>}
            {(open.lines ?? []).some((l: any) => l.priceConfirmed) && <p className="text-sm">The sender ticked "Yes, this price is correct" on {open.lines.filter((l: any) => l.priceConfirmed).map((l: any) => l.name).join(", ")}.</p>}
            {stop && <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 text-amber-900 px-3 py-2 space-y-1">
              {stop.map((m, i) => <p key={i}>{m}</p>)}
              <label className="flex items-center gap-2 font-medium"><input type="checkbox" checked={priceOk} onChange={e => setPriceOk(e.target.checked)} />Yes, this price is correct</label>
            </div>}
            <p className="text-sm text-muted-foreground">Entered by {open.submittedBy} on {new Date(open.submittedAt).toLocaleString("en-GB", { timeZone: "Asia/Kathmandu", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}. Check it against the paper bill. {open.addsToStock === false ? "Approving records it now: the supplier's balance and costs change; the stock does not (it was already counted)." : "Approving posts it now: stock, the supplier's balance and costs change."}</p>
          </div>}
          <DialogFooter><Why text={mixedWhy(open)} /><Button variant="outline" disabled={!!mixedWhy(open)} onClick={() => reject(open)}>Reject</Button>
            {/* bill-corrections: an approver fixes a mistake in the bill before approving it (logged, old and new) */}
            <Button variant="outline" onClick={() => setLocation(`/purchases/new?request=${open.id}`)}>Edit bill</Button><Button disabled={busy || (!!stop && !priceOk) || !!mixedWhy(open)} onClick={() => approve(open)}>{busy ? "Approving…" : "Approve"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </CardContent></Card>
  );
}

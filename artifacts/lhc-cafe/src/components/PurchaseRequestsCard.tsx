// Dashboard: purchase bills the head chef or head barista entered, waiting for the admin, the accountant or a supervisor
// (migration 043). Review shows the bill as typed; Approve posts it (stock, supplier, expenses) exactly like an ordinary bill;
// Reject needs a reason. Nothing changes before approval.
import { useState, useEffect, useCallback } from "react";
import { dayCount } from "@/lib/bsDate";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useAccess } from "@/lib/access";
import { apiJson } from "@/lib/expenseApi";

const rs = (n: number) => `Rs ${Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const PAID: Record<string, string> = { drawer: "cash from the drawer", cheque: "cheque", online: "online transfer" };

export default function PurchaseRequestsCard() {
  const { toast } = useToast();
  const [rows, setRows] = useState<any[]>([]);
  const [open, setOpen] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  // Build 11: "Approve purchase-bill requests" on either stock page (the API lists only the departments the role approves)
  const acc = useAccess();
  const isApprover = acc.can("stock_kitchen", "purchase_approve") || acc.can("stock_drinks", "purchase_approve");
  const load = useCallback(() => { if (isApprover) apiJson("/purchase-bills/requests").then(setRows).catch(() => setRows([])); }, [isApprover]);
  useEffect(() => { load(); }, [load]);
  if (!isApprover || !rows.length) return null;
  const approve = async (r: any) => {
    setBusy(true);
    try { const a = await apiJson(`/purchase-bills/requests/${r.id}/approve`, "POST", {}); toast({ title: `Approved: ${a.bill.pjNumber}`, description: "Stock, supplier and costs are updated." }); setOpen(null); load(); }
    catch (e: any) { toast({ title: "Not approved", description: e?.error, variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const reject = async (r: any) => {
    const reason = window.prompt(`Reject bill ${r.billNumber} from ${r.supplierName}? Reason (the person who entered it sees it):`);
    if (!reason?.trim()) return;
    try { await apiJson(`/purchase-bills/requests/${r.id}/reject`, "POST", { reason }); toast({ title: "Rejected" }); setOpen(null); load(); }
    catch (e: any) { toast({ title: "Not rejected", description: e?.error, variant: "destructive" }); }
  };
  const b = open?.body ?? {};
  return (
    <Card className="border-amber-300"><CardContent className="p-4 text-sm space-y-2">
      <p className="font-semibold">Purchase bills waiting for approval ({rows.length})</p>
      <ul className="divide-y">{rows.map(r => <li key={r.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
        <span><strong>{r.supplierName}</strong> · bill {r.billNumber} · {r.billDate} · {rs(r.total)} <span className="text-muted-foreground">· entered by {r.submittedBy} ({r.department === "kitchen" ? "kitchen" : "drinks"})</span></span>
        <Button size="sm" onClick={() => setOpen(r)}>Review</Button>
      </li>)}</ul>
      <Dialog open={!!open} onOpenChange={o => !o && setOpen(null)}>
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{open?.supplierName}: bill {open?.billNumber}</DialogTitle></DialogHeader>
          {open && <div className="space-y-2 text-sm">
            <p>PAN {open.pan} · dated {open.billDate} · {b.terms === "cash" ? `paid ${PAID[b.paidVia] ?? b.paidVia}${b.paymentReference ? ` (${b.paymentReference})` : ""}` : `on credit, ${dayCount(b.creditDays)}`} · {b.billType === "vat" ? "VAT bill" : "PAN bill"}</p>
            <table className="w-full text-sm"><thead className="text-xs text-muted-foreground text-left"><tr><th className="py-1">Ingredient</th><th className="py-1 text-right">Quantity</th><th className="py-1 text-right">Amount</th></tr></thead>
              <tbody className="divide-y">{open.lines.map((l: any, i: number) => <tr key={i}><td className="py-1">{l.name}</td><td className="py-1 text-right">{l.quantity} {l.unit}</td><td className="py-1 text-right">{rs(l.amount)}{l.vatAmount ? ` + VAT ${rs(l.vatAmount)}` : ""}</td></tr>)}</tbody></table>
            {b.billVat ? <p>VAT on the bill: {rs(b.billVat)}</p> : null}
            <p className="font-semibold">Total {rs(open.total)}</p>
            {b.notes && <p className="text-muted-foreground">Note: {b.notes}</p>}
            <p className="text-xs text-muted-foreground">Entered by {open.submittedBy} on {new Date(open.submittedAt).toLocaleString("en-GB", { timeZone: "Asia/Kathmandu", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}. Check it against the paper bill. Approving posts it now: stock, the supplier's balance and costs change.</p>
          </div>}
          <DialogFooter><Button variant="outline" onClick={() => reject(open)}>Reject</Button><Button disabled={busy} onClick={() => approve(open)}>{busy ? "Approving…" : "Approve"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </CardContent></Card>
  );
}

// Migration 086: a paid bill's payment method corrected in the Order Log (permission "Change a payment method", the admin by
// default). PaymentMethodLines: the payment, its corrections and the button, under the bill. The server decides what may be
// changed and says why not (GET and POST /orders/:id/payment-method); the amount is never sent.
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Why } from "@/components/ui/why";
import { LoadError } from "@/components/ui/load-error";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useAccess } from "@/lib/access";
import { useRequestId } from "@/lib/requestId";
import { bsDay } from "@/lib/bsDate";
import { API_BASE, authHeaders, modeLabel, paymentSummary, rs } from "@/lib/payments";

const REASONS = ["Wrong button pressed", "Guest paid another way", "Card or QR did not go through", "Other"] as const;
type Change = { id: number; oldMethod: string; newMethod: string; amount: number; taxInvoice?: boolean; reason: string; changedBy: string; changedAt: string };
type Options = { blocked: string | null; dayBs: string; posted: boolean; taxInvoice?: boolean; payments: { id: number | null; mode: string; label: string; amount: number; blocked: string | null }[]; methods: { mode: string; label: string; blocked: string | null }[] };

export function PaymentMethodLines({ order, onDone }: { order: any; onDone: () => void }) {
  const may = useAccess().can("order_log", "payment_method_change");
  const [open, setOpen] = useState(false);
  const changes: Change[] = order.paymentMethodChanges ?? [];
  if (order.isNc || order.paymentStatus !== "paid") return null;
  return (
    <div className="space-y-1 mt-1">
      <p className="text-sm text-muted-foreground">Paid by: {paymentSummary(order)}</p>
      {changes.map(c => <p key={c.id} className="text-sm text-amber-700 dark:text-amber-600 break-words">Payment method changed on {bsDay(c.changedAt)}: {rs(Number(c.amount))} from {modeLabel(c.oldMethod)} to {modeLabel(c.newMethod)} by {c.changedBy} ({c.reason}){c.taxInvoice ? " · tax invoice" : ""}</p>)}
      {may && <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Change payment method</Button>}
      {open && <ChangeDialog order={order} onClose={() => setOpen(false)} onDone={() => { setOpen(false); onDone(); }} />}
    </div>
  );
}

function ChangeDialog({ order, onClose, onDone }: { order: any; onClose: () => void; onDone: () => void }) {
  const { toast } = useToast();
  const requestId = useRequestId(order.id);
  const [o, setO] = useState<Options | null>(null);
  const [failed, setFailed] = useState(false), [again, setAgain] = useState(0);
  const [part, setPart] = useState(-1), [to, setTo] = useState(""), [pick, setPick] = useState(""), [other, setOther] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  useEffect(() => {
    setFailed(false);
    fetch(`${API_BASE}/api/orders/${order.id}/payment-method`, { headers: authHeaders(false) })
      .then(r => { if (!r.ok) throw r; return r.json(); })
      .then((d: Options) => { setO(d); const free = d.payments.map((p, i) => p.blocked ? -1 : i).filter(i => i >= 0); setPart(free.length === 1 ? free[0] : -1); })
      .catch(() => setFailed(true));
  }, [order.id, again]);

  const p = o?.payments[part];
  const reason = pick === "Other" ? other.trim() : pick;
  const allBlocked = !!o && !o.blocked && o.payments.every(x => x.blocked);
  const why = !o || o.blocked || allBlocked ? null : !p ? "Choose the payment to change." : !to ? "Choose the right method." : !reason ? "Give the reason." : null;
  const save = async () => {
    if (!p || !to || !reason) return;
    setBusy(true); setError("");
    try {
      const r = await fetch(`${API_BASE}/api/orders/${order.id}/payment-method`, { method: "POST", headers: authHeaders(), body: JSON.stringify({ paymentId: p.id, from: p.mode, to, reason, requestId }) });
      const d = await r.json().catch(() => null);
      if (!r.ok) { setError(d?.error ?? "The payment method was not changed. Try again."); return; }
      toast({ title: "Payment method changed", description: `${rs(p.amount)} is now ${modeLabel(to)}.` });
      onDone();
    } catch { setError("Could not reach the server. Press the button again: it is saved only once."); }
    finally { setBusy(false); }
  };
  const radio = "flex items-start gap-2 py-1.5 min-h-10 text-sm";
  return (
    <Dialog open onOpenChange={v => !v && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Change payment method ({order.invoiceNumber ?? `#${order.id}`})</DialogTitle>
          <DialogDescription>Corrects how the bill was paid. The amount stays the same.</DialogDescription>
        </DialogHeader>
        {failed && <LoadError onRetry={() => setAgain(n => n + 1)} />}
        {!o && !failed && <p className="text-sm text-muted-foreground">Loading…</p>}
        {o?.blocked && <p role="alert" className="text-sm font-medium">{o.blocked}</p>}
        {o && !o.blocked && <form id="pay-method" className="space-y-4" onSubmit={e => { e.preventDefault(); void save(); }}>
          {o.taxInvoice && <p className="text-sm font-medium">This is a tax invoice. Only the payment record is corrected: the invoice, its number, amounts, VAT and printed copy stay as they are.</p>}
          <fieldset>
            <legend className="text-sm font-semibold">{o.payments.length > 1 ? "Which payment is wrong?" : "Paid by"}</legend>
            {o.payments.map((x, i) => <label key={i} className={radio}>
              <input type="radio" name="pm-part" className="mt-1" disabled={!!x.blocked} checked={part === i} onChange={() => { setPart(i); setTo(""); }} />
              <span>{x.label} {rs(x.amount)}{x.blocked && <span className="block text-muted-foreground">{x.blocked}</span>}</span></label>)}
          </fieldset>
          {p && <fieldset>
            <legend className="text-sm font-semibold">It was really paid by</legend>
            {o.methods.filter(m => m.mode !== p.mode).map(m => <label key={m.mode} className={radio}>
              <input type="radio" name="pm-to" className="mt-1" disabled={!!m.blocked} checked={to === m.mode} onChange={() => setTo(m.mode)} />
              <span>{m.label}{m.blocked && <span className="block text-muted-foreground">{m.blocked}</span>}</span></label>)}
          </fieldset>}
          {p && <fieldset>
            <legend className="text-sm font-semibold">Reason</legend>
            {REASONS.map(v => <label key={v} className={radio}><input type="radio" name="pm-why" className="mt-1" checked={pick === v} onChange={() => setPick(v)} /><span>{v}</span></label>)}
            {pick === "Other" && <div className="space-y-1"><Label htmlFor="pm-other">The reason</Label><Input id="pm-other" autoFocus maxLength={300} value={other} onChange={e => setOther(e.target.value)} /></div>}
          </fieldset>}
          <p className="text-sm text-muted-foreground">Only money methods can be changed here. Credit, complimentary bills and room charges are not payments: they are money owed or no charge, so they are corrected with a credit note or in Receivables.</p>
          {o.posted && <p className="text-sm text-muted-foreground">The day {o.dayBs} is already posted to the ledger. That entry stays; the next day you post reverses it and enters the corrected one.</p>}
        </form>}
        {error && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{error}</p>}
        <DialogFooter className="sm:flex-wrap sm:gap-2">
          <Button type="button" variant="outline" onClick={onClose}>{o?.blocked || allBlocked ? "Close" : "Back"}</Button>
          {o && !o.blocked && !allBlocked && <Button type="submit" form="pay-method" disabled={busy || !!why}>{busy ? "Saving..." : "Save payment method"}</Button>}
          <Why text={why} />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

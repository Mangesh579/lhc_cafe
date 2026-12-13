// Cancelling a paid bill (owner, 2026-12-10; moved here 2026-12-13 so Active Orders and the Order log share it): first why
// (quick picks or "Other" with text), then, when the server asks, how the money went back (D1: the cash from today's drawer or
// the owner's pocket; G1: a card or QR part on the machine or by bank). PATCH /orders/:id/cancel decides everything else.
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";

const API_BASE = import.meta.env.VITE_API_BASE ?? "";
const CANCEL_PICKS = ["Duplicate entered by mistake", "Wrong table", "Customer changed mind", "Other"] as const;
type Refund = { cash: number; cardParts: { mode: string; label: string; left: number }[]; from: "" | "drawer" | "owner"; card: "" | "machine" | "bank:nabil" | "bank:hbl" };
export const refundBody = (v: string) => v === "drawer" || v === "owner" ? { refundFrom: v } : v === "machine" ? { refundMethod: "machine" } : v.startsWith("bank:") ? { refundMethod: "bank", refundBank: v.slice(5) } : {};

export function PaidBillCancel({ orderId, label, onDone, onClose }: { orderId: number; label?: string; onDone: () => void; onClose: () => void }) {
  const { toast } = useToast();
  const [ask, setAsk] = useState({ pick: "", other: "" });
  const [refund, setRefund] = useState<Refund | null>(null);
  const [busy, setBusy] = useState(false);
  const reason = ask.pick === "Other" ? ask.other.trim() : ask.pick;
  const send = async (r: Refund | null) => {
    setBusy(true);
    try {
      const body = { reason, ...(r ? { ...refundBody(r.from), ...refundBody(r.card) } : {}) };
      const res = await fetch(`${API_BASE}/api/orders/${orderId}/cancel`, { method: "PATCH", headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        if (data?.needsRefundFrom || data?.needsRefundMethod) {
          setRefund(prev => ({ cash: data.needsRefundFrom ? Number(data.cash) || 0 : prev?.cash ?? 0, cardParts: data.cardParts ?? prev?.cardParts ?? [], from: prev?.from ?? "", card: prev?.card ?? "" }));
          if (r) toast({ title: "Not cancelled", description: data?.error, variant: "destructive" });
          return;
        }
        toast({ title: "Not cancelled", description: data?.error ?? "Request failed", variant: "destructive" }); return;
      }
      toast({ title: "Bill cancelled", description: r?.from ? "The cash refund is on today's cash drawer." : r?.card ? "The card or QR refund is recorded." : undefined });
      onDone();
    } catch { toast({ title: "Failed to cancel", variant: "destructive" }); }
    finally { setBusy(false); }
  };
  if (refund) return (
    <Dialog open onOpenChange={o => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader><DialogTitle>How was the bill refunded?</DialogTitle></DialogHeader>
        {refund.cash > 0 && <fieldset className="space-y-1 text-sm">
          <legend className="font-medium">Rs. {refund.cash.toFixed(2)} paid in cash came from</legend>
          {([["drawer", "Today's cash drawer"], ["owner", "The owner's pocket"]] as const).map(([v, l]) => <label key={v} className="flex items-center gap-2"><input type="radio" name="cash-from" checked={refund.from === v} onChange={() => setRefund({ ...refund, from: v })} />{l}</label>)}
        </fieldset>}
        {refund.cardParts.length > 0 && <fieldset className="space-y-1 text-sm">
          <legend className="font-medium">{refund.cardParts.map(p => `Rs. ${p.left.toFixed(2)} on ${p.label}`).join(" and ")} went back</legend>
          {([["machine", "On the card machine (or QR)"], ["bank:nabil", "By bank transfer from Nabil"], ["bank:hbl", "By bank transfer from HBL"]] as const).map(([v, l]) => <label key={v} className="flex items-center gap-2"><input type="radio" name="card-how" checked={refund.card === v} onChange={() => setRefund({ ...refund, card: v })} />{l}</label>)}
        </fieldset>}
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={onClose}>Back</Button>
          <Button disabled={busy || (refund.cash > 0 && !refund.from) || (refund.cardParts.length > 0 && !refund.card)} onClick={() => send(refund)}>Cancel the bill</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
  return (
    <Dialog open onOpenChange={o => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader><DialogTitle>Why is this paid bill cancelled?{label ? ` (${label})` : ""}</DialogTitle></DialogHeader>
        <form className="space-y-3" onSubmit={e => { e.preventDefault(); if (reason) send(null); }}>
          <fieldset className="space-y-1 text-sm">
            <legend className="sr-only">Reason</legend>
            {CANCEL_PICKS.map(v => <label key={v} className="flex items-center gap-2 py-1"><input type="radio" name="cancel-why" checked={ask.pick === v} onChange={() => setAsk({ ...ask, pick: v })} />{v}</label>)}
          </fieldset>
          {ask.pick === "Other" && <div className="space-y-1">
            <Label htmlFor="cancel-other" className="text-xs">The reason</Label>
            <Input id="cancel-other" autoFocus maxLength={160} value={ask.other} onChange={e => setAsk({ ...ask, other: e.target.value })} />
          </div>}
          <p className="text-xs text-muted-foreground">The bill is refunded in full; the reason is kept on the refund and in the audit log.</p>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={onClose}>Back</Button>
            <Button type="submit" variant="destructive" disabled={busy || !reason}>Cancel the bill</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

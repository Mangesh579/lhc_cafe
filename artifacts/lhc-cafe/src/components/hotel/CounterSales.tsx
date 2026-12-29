// Counter sales (owner, 2026-12-11; migration 051): Sulimha sells souvenirs and other items to people who are not guests.
// Hotel > Counter sales & cash. Reception (and the admin) records a sale: lines, an optional buyer and PAN, the VAT choice
// of the extras invoice, payment in full on Sulimha's modes; the invoice PDF is the receipt. The accountant and the admin
// view, print and issue credit notes (the refund goes back at once). The server enforces every rule.
import { Why } from "@/components/ui/why";
import { askReprint } from "@/components/ui/ask";
import { useState, useEffect, useCallback } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useRequestId } from "@/lib/requestId";
import { useToast } from "@/hooks/use-toast";
import { bsDay } from "@/lib/bsDate";
import { openPdf } from "@/components/hotel/Folio";

const API_BASE = import.meta.env.VITE_API_BASE ?? "";
const SELECT = "h-9 rounded-md border border-input bg-background px-2 text-sm";
const rs = (n: number) => `Rs. ${Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const r2 = (n: number) => (Math.sign(n) * Math.round(Math.abs(n) * 100 + 1e-7)) / 100 || 0;
async function call(path: string, method = "GET", body?: unknown) {
  const r = await fetch(`${API_BASE}/api${path}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw { status: r.status, ...(data ?? {}), error: data?.error ?? "Request failed" };
  return data;
}
export const COUNTER_MODE: Record<string, string> = { cash: "Cash (Sulimha's cash box)", nabil_pos: "Sulimha Nabil POS", hbl_pos: "Sulimha HBL POS", nabil_qr: "Sulimha Nabil QR", hbl_qr: "Sulimha HBL QR" };
// as the server's vatSplit: a line's total with VAT
const lineTotal = (qty: number, price: number, add: boolean, vatOn: boolean) => { const a = r2(qty * price); return !vatOn ? { amount: a, vat: 0 } : add ? { amount: r2(a + r2(a * 0.13)), vat: r2(a * 0.13) } : { amount: a, vat: r2(a * 13 / 113) }; };

type Line = { description: string; quantity: string; unitPrice: string; addVat: boolean };
type Pay = { mode: string; amount: string; reference: string };

function NewSaleDialog({ vatOn, onDone, onCancel }: { vatOn: boolean; onDone: () => void; onCancel: () => void }) {
  const { toast } = useToast();
  const [items, setItems] = useState<any[]>([]);
  const [addVat, setAddVat] = useState(true);
  const [lines, setLines] = useState<Line[]>([{ description: "", quantity: "1", unitPrice: "", addVat: true }]);
  const [buyer, setBuyer] = useState({ name: "", pan: "", address: "" });
  const [pays, setPays] = useState<Pay[]>([{ mode: "cash", amount: "", reference: "" }]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { call("/hotel/charge-items").then(xs => setItems((xs ?? []).filter((i: any) => i.active))).catch(() => setItems([])); }, []);
  const totals = lines.map(l => lineTotal(Number(l.quantity) || 0, Number(l.unitPrice) || 0, l.addVat, vatOn));
  const total = r2(totals.reduce((t, x) => t + x.amount, 0)), vat = r2(totals.reduce((t, x) => t + x.vat, 0));
  const paid = r2(pays.reduce((t, p) => t + (Number(p.amount) || 0), 0));
  const setLine = (i: number, x: Partial<Line>) => setLines(ls => ls.map((l, j) => (j === i ? { ...l, ...x } : l)));
  const setPay = (i: number, x: Partial<Pay>) => setPays(ps => ps.map((p, j) => (j === i ? { ...p, ...x } : p)));
  // a quick item keeps its usual price and its + VAT mark; both stay editable
  const quick = (it: any) => setLines(ls => [...ls.filter(l => l.description || l.unitPrice), { description: it.name, quantity: "1", unitPrice: String(it.amount), addVat: !it.includesVat }]);
  const chooseVat = (v: boolean) => { setAddVat(v); setLines(ls => ls.map(l => ({ ...l, addVat: v }))); };
  const save = async () => {
    setBusy(true);
    try {
      const s = await call("/hotel/counter-sales", "POST", {
        lines: lines.filter(l => l.description || l.unitPrice).map(l => ({ description: l.description, quantity: Number(l.quantity), unitPrice: Number(l.unitPrice), ...(vatOn ? { addVat: l.addVat } : {}) })),
        ...(vatOn ? { addVat } : {}), buyerName: buyer.name, buyerPan: buyer.pan, buyerAddress: buyer.address,
        payments: pays.filter(p => p.amount).map(p => ({ mode: p.mode, amount: Number(p.amount), reference: p.reference })) });
      toast({ title: `Counter sale ${s.invoiceNo}`, description: rs(s.total) });
      openPdf(`/hotel/invoices/${s.id}/print`, {}).catch((e: any) => toast({ title: "Not printed", description: e.error, variant: "destructive" }));
      onDone();
    } catch (e: any) { toast({ title: "Not saved", description: e.error, variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return (
    <Dialog open onOpenChange={o => !o && onCancel()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader><DialogTitle>New counter sale</DialogTitle></DialogHeader>
        <div className="space-y-4 text-sm">
          {items.length > 0 && <div className="space-y-1"><p className="font-medium">Quick items</p>
            <div className="flex flex-wrap gap-1">{items.map(it => <Button key={it.id} type="button" size="sm" variant="outline" onClick={() => quick(it)}>{it.name} · {rs(it.amount)}{vatOn && !it.includesVat ? " + VAT" : ""}</Button>)}</div></div>}
          <div className="space-y-2">
            {lines.map((l, i) => (
              <div key={i} className="grid grid-cols-[4.5rem_1fr_auto] sm:grid-cols-[1fr_4.5rem_7rem_auto_auto] items-end gap-2">
                <div className="space-y-0.5 col-span-3 sm:col-span-1"><Label htmlFor={`cs-d${i}`} className="text-xs">Item</Label><Input id={`cs-d${i}`} value={l.description} maxLength={120} onChange={e => setLine(i, { description: e.target.value })} /></div>
                <div className="space-y-0.5"><Label htmlFor={`cs-q${i}`} className="text-xs">Qty</Label><Input id={`cs-q${i}`} type="number" inputMode="decimal" min="0" step="any" value={l.quantity} onChange={e => setLine(i, { quantity: e.target.value })} /></div>
                <div className="space-y-0.5"><Label htmlFor={`cs-p${i}`} className="text-xs">Price (Rs.)</Label><Input id={`cs-p${i}`} type="number" inputMode="decimal" min="0" step="0.01" value={l.unitPrice} onChange={e => setLine(i, { unitPrice: e.target.value })} /></div>
                {vatOn ? <label className="flex h-9 items-center gap-1 text-xs"><input type="checkbox" checked={l.addVat} onChange={e => setLine(i, { addVat: e.target.checked })} />+ VAT</label> : <span className="hidden sm:block" />}
                <Button type="button" variant="ghost" size="sm" className="h-9" aria-label={`Remove line ${i + 1}`} disabled={lines.length === 1} onClick={() => setLines(ls => ls.filter((_, j) => j !== i))}>Remove</Button>
              </div>))}
            <Button type="button" size="sm" variant="outline" onClick={() => setLines(ls => [...ls, { description: "", quantity: "1", unitPrice: "", addVat }])}>Add a line</Button>
          </div>
          {vatOn ? <fieldset className="space-y-1">
            <legend className="font-medium">VAT on these prices</legend>
            <label className="flex items-center gap-2"><input type="radio" name="csv" checked={addVat} onChange={() => chooseVat(true)} />Add 13% VAT on top of these prices</label>
            <label className="flex items-center gap-2"><input type="radio" name="csv" checked={!addVat} onChange={() => chooseVat(false)} />These prices already include 13% VAT</label>
            <p className="text-sm text-muted-foreground">Sets every line; a quick item keeps its own mark, which you can change on its line.</p>
          </fieldset> : <p className="text-sm text-muted-foreground">Sulimha is not charging VAT yet: nothing is added.</p>}
          <div className="grid gap-2 sm:grid-cols-3">
            <div className="space-y-0.5"><Label htmlFor="cs-bn" className="text-xs">Buyer (optional)</Label><Input id="cs-bn" placeholder="Walk-in customer" value={buyer.name} maxLength={120} onChange={e => setBuyer({ ...buyer, name: e.target.value })} /></div>
            <div className="space-y-0.5"><Label htmlFor="cs-bp" className="text-xs">Buyer's PAN (optional)</Label><Input id="cs-bp" inputMode="numeric" maxLength={9} value={buyer.pan} onChange={e => setBuyer({ ...buyer, pan: e.target.value.replace(/\D/g, "") })} /></div>
            <div className="space-y-0.5"><Label htmlFor="cs-ba" className="text-xs">Address (optional)</Label><Input id="cs-ba" value={buyer.address} maxLength={200} onChange={e => setBuyer({ ...buyer, address: e.target.value })} /></div>
          </div>
          <p className="tabular-nums font-medium">Total {rs(total)}{vat ? ` (VAT ${rs(vat)})` : ""}</p>
          <div className="space-y-2">
            <p className="font-medium">Paid now, in full</p>
            {pays.map((p, i) => (
              <div key={i} className="flex flex-wrap items-end gap-2">
                <select aria-label={`Payment ${i + 1}: mode`} className={SELECT} value={p.mode} onChange={e => setPay(i, { mode: e.target.value })}>{Object.entries(COUNTER_MODE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
                <Input aria-label={`Payment ${i + 1}: amount`} className="w-32" type="number" inputMode="decimal" min="0" step="0.01" placeholder="Amount" value={p.amount} onChange={e => setPay(i, { amount: e.target.value })} />
                {p.mode !== "cash" && <Input aria-label={`Payment ${i + 1}: reference`} className="w-36" placeholder="Reference" value={p.reference} maxLength={80} onChange={e => setPay(i, { reference: e.target.value })} />}
                <Button type="button" size="sm" variant="ghost" onClick={() => setPay(i, { amount: String(r2(total - paid + (Number(p.amount) || 0))) })}>The rest</Button>
                {pays.length > 1 && <Button type="button" size="sm" variant="ghost" aria-label={`Remove payment ${i + 1}`} onClick={() => setPays(ps => ps.filter((_, j) => j !== i))}>Remove</Button>}
              </div>))}
            <Button type="button" size="sm" variant="outline" onClick={() => setPays(ps => [...ps, { mode: "nabil_qr", amount: "", reference: "" }])}>Add a payment</Button>
            {Math.abs(paid - total) > 0.005 && <p className="text-xs text-amber-700" role="status">Paid {rs(paid)}: {paid < total ? `${rs(total - paid)} still to take` : `${rs(paid - total)} too much`}.</p>}
          </div>
        </div>
        <DialogFooter className="gap-2 sm:gap-0"><Button variant="ghost" onClick={onCancel}>Back</Button><Button disabled={busy || !(total > 0) || Math.abs(paid - total) > 0.005} onClick={save}>Save and print</Button>
              <Why text={!busy && (!(total > 0) ? "Add an item with its price first." : Math.abs(paid - total) > 0.005 && "The payments must add up to the total.")} /></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CreditDialog({ id, onDone, onCancel }: { id: number; onDone: () => void; onCancel: () => void }) {
  const { toast } = useToast();
  const [v, setV] = useState<any>(null);
  const [amt, setAmt] = useState<Record<number, string>>({});
  const [reason, setReason] = useState("");
  const [refund, setRefund] = useState({ mode: "", method: "machine", bank: "nabil" });
  const requestId = useRequestId(id);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    call(`/hotel/counter-sales/${id}`).then(x => {
      setV(x); setAmt(Object.fromEntries(x.lines.filter((l: any) => l.left > 0.005).map((l: any) => [l.id, String(l.left)])));
      const modes = [...new Set(x.payments.filter((p: any) => p.kind === "payment").map((p: any) => p.mode))] as string[];
      setRefund(r => ({ ...r, mode: modes[0] ?? "cash" }));
    }).catch((e: any) => { toast({ title: "Could not load the sale", description: e.error, variant: "destructive" }); onCancel(); });
  }, [id]);
  const modes = v ? [...new Set(v.payments.filter((p: any) => p.kind === "payment").map((p: any) => p.mode))] as string[] : [];
  const total = r2(Object.values(amt).reduce((t, a) => t + (Number(a) || 0), 0));
  const save = async () => {
    setBusy(true);
    try {
      const n = await call(`/hotel/invoices/${id}/credit-notes`, "POST", { requestId, reason, lines: Object.entries(amt).filter(([, a]) => Number(a) > 0).map(([lineId, a]) => ({ lineId: Number(lineId), amount: Number(a) })),
        refundMode: refund.mode, ...(refund.mode !== "cash" ? { refundMethod: refund.method, refundBank: refund.bank } : {}) });
      toast({ title: `Credit note ${n.noteNo}`, description: `${rs(n.total)} refunded` });
      openPdf(`/hotel/credit-notes/${n.id}/print`, {}).catch(() => {});
      onDone();
    } catch (e: any) { toast({ title: "Not issued", description: e.error, variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return (
    <Dialog open onOpenChange={o => !o && onCancel()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>Credit note{v ? ` on ${v.invoiceNo}` : ""}</DialogTitle></DialogHeader>
        {!v ? <p className="text-sm text-muted-foreground">Loading…</p> : <div className="space-y-3 text-sm">
          {v.lines.filter((l: any) => l.left > 0.005).map((l: any) => (
            <div key={l.id} className="flex items-end justify-between gap-2">
              <span>{l.description} <span className="text-xs text-muted-foreground">({rs(l.left)} left)</span></span>
              <Input aria-label={`Credit on ${l.description}`} className="w-32" type="number" min="0" step="0.01" value={amt[l.id] ?? ""} onChange={e => setAmt({ ...amt, [l.id]: e.target.value })} />
            </div>))}
          <div className="space-y-0.5"><Label htmlFor="cn-r" className="text-xs">Reason</Label><Input id="cn-r" value={reason} maxLength={300} onChange={e => setReason(e.target.value)} /></div>
          <fieldset className="space-y-1">
            <legend className="font-medium">The refund of {rs(total)} goes back to</legend>
            <select aria-label="Refund to" className={SELECT} value={refund.mode} onChange={e => setRefund({ ...refund, mode: e.target.value })}>{modes.map(m => <option key={m} value={m}>{COUNTER_MODE[m] ?? m}</option>)}</select>
            {refund.mode !== "cash" && <>
              <label className="flex items-center gap-2"><input type="radio" name="cnm" checked={refund.method === "machine"} onChange={() => setRefund({ ...refund, method: "machine" })} />On the machine (or QR), out of today's takings</label>
              <label className="flex items-center gap-2"><input type="radio" name="cnm" checked={refund.method === "bank"} onChange={() => setRefund({ ...refund, method: "bank" })} />By bank transfer from
                <select aria-label="Bank" className={SELECT} value={refund.bank} onChange={e => setRefund({ ...refund, bank: e.target.value, method: "bank" })}><option value="nabil">Nabil</option><option value="hbl">HBL</option></select></label>
            </>}
          </fieldset>
        </div>}
        <DialogFooter className="gap-2 sm:gap-0"><Button variant="ghost" onClick={onCancel}>Back</Button><Button disabled={busy || !(total > 0) || !reason.trim()} onClick={save}>Issue and refund</Button>
              <Why text={!busy && (!(total > 0) ? "Choose what to credit first." : !reason.trim() && "Type the reason first.")} /></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function CounterSales({ role }: { role: string }) {
  const { toast } = useToast();
  const seller = useAccess().can("hotel_money", "counter_sale"), crediter = ["admin", "accountant"].includes(role);
  const [days, setDays] = useState("7"); // counted back from the server's today, never the browser's clock
  const [data, setData] = useState<any>(null);
  const [open, setOpen] = useState<"new" | number | null>(null);
  const load = useCallback(() => { call(`/hotel/counter-sales?days=${days}`).then(setData).catch(() => setData(null)); }, [days]);
  useEffect(() => { load(); }, [load]);
  const print = async (s: any) => {
    let reason: string | null = null;
    if (s.prints > 0) {
      if (role !== "admin") { toast({ title: "Already printed", description: `Only the admin can reprint ${s.invoiceNo} (as a Copy of Original).`, variant: "destructive" }); return; }
      reason = await askReprint(s.invoiceNo);
      if (!reason) return;
    }
    try { await openPdf(`/hotel/invoices/${s.id}/print`, { reason }); load(); } catch (e: any) { toast({ title: "Not printed", description: e.error, variant: "destructive" }); }
  };
  const done = () => { setOpen(null); load(); };
  return (
    <Card className="mt-3"><CardContent className="p-3 space-y-2 text-sm">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div><p className="text-xs font-semibold uppercase text-muted-foreground">Counter sales</p><p className="text-sm text-muted-foreground">Souvenirs and other items sold to people who are not guests: Sulimha's invoice, paid at the sale.</p></div>
        <div className="flex items-end gap-2">
          <div className="space-y-0.5"><Label htmlFor="cs-days" className="text-xs">Show</Label><select id="cs-days" className={SELECT} value={days} onChange={e => setDays(e.target.value)}><option value="1">Today</option><option value="7">Last 7 days</option><option value="31">Last 31 days</option><option value="92">Last 92 days</option></select></div>
          {seller && <Button disabled={!data} onClick={() => setOpen("new")}>New counter sale</Button>}
        </div>
      </div>
      {!data ? <p className="text-muted-foreground">Loading…</p> : !data.sales.length ? <p className="text-muted-foreground">No counter sales in these days. Press New counter sale to sell an item to a visitor, or pick a longer period.</p> :
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-muted-foreground"><th className="py-1 pr-2">Invoice</th><th className="pr-2">Date</th><th className="pr-2">Buyer</th><th className="pr-2">Items</th><th className="pr-2 text-right">Total</th><th className="pr-2 text-right">Credited</th><th /></tr></thead>
          <tbody className="divide-y">{data.sales.map((s: any) => (
            <tr key={s.id}>
              <td className="py-1 pr-2 whitespace-nowrap">{s.invoiceNo}</td><td className="pr-2 whitespace-nowrap">{bsDay(s.day)}</td>
              <td className="pr-2">{s.buyerName}{s.buyerPan ? <span className="text-xs text-muted-foreground"> PAN {s.buyerPan}</span> : null}</td>
              <td className="pr-2 max-w-[16rem] truncate" title={s.items}>{s.items}</td>
              <td className="pr-2 text-right tabular-nums">{rs(s.total)}</td><td className="pr-2 text-right tabular-nums">{s.credited ? rs(s.credited) : "—"}</td>
              <td className="whitespace-nowrap text-right"><Button size="sm" variant="ghost" onClick={() => print(s)}>{s.prints ? "Reprint" : "Print"}</Button>
                {crediter && s.credited < s.total - 0.005 && <><Button size="sm" variant="ghost" disabled={s.test} onClick={() => setOpen(s.id)}>Credit note</Button><Why text={s.test && "Test invoice: no credit note"} className="whitespace-normal" /></>}</td>
            </tr>))}</tbody>
        </table></div>}
      {open === "new" && data && <NewSaleDialog vatOn={!!data.vatOn} onDone={done} onCancel={() => setOpen(null)} />}
      {typeof open === "number" && <CreditDialog id={open} onDone={done} onCancel={() => setOpen(null)} />}
    </CardContent></Card>
  );
}

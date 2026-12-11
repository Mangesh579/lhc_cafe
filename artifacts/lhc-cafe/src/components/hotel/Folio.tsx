// Step 10 H2a (spec v3, 6.3): a booking's Sulimha folio. Nights and charges, café extras (shown only: paid at the café),
// deposits and payments, invoices (SD- / SD-TI-) and credit notes, the balance, and check-out. Prints open as A4 PDFs; the
// first print is the original, a reprint is the admin's. The server enforces every rule; the buttons only follow the roles.
import { useState, useEffect, useCallback, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useAccess } from "@/lib/access";
import { PayBadge, BalanceDueDialog, BALANCE_DUE, ExtrasInvoiceDialog, EXTRAS_FIRST } from "@/components/hotel/PlatformMoney";
import { bsDay, dayCount } from "@/lib/bsDate";

const API_BASE = import.meta.env.VITE_API_BASE ?? "";
const SELECT = "h-9 rounded-md border border-input bg-background px-2 text-sm w-full";
const rs = (n: number | null | undefined) => n == null ? "—" : `Rs. ${Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const headers = () => ({ "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` });
async function call(path: string, method = "GET", body?: unknown) {
  const r = await fetch(`${API_BASE}/api${path}`, { method, headers: headers(), body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw { status: r.status, ...(data ?? {}), error: data?.error ?? "Request failed" };
  return data;
}
// Opens a printed PDF in a new tab (the tab is opened first, so a popup blocker allows it)
export async function openPdf(path: string, body: unknown) {
  const w = window.open("", "_blank");
  try {
    const r = await fetch(`${API_BASE}/api${path}`, { method: "POST", headers: headers(), body: JSON.stringify(body) });
    if (!r.ok) { const d = await r.json().catch(() => null); throw { error: d?.error ?? "The print failed" }; }
    const url = URL.createObjectURL(await r.blob());
    if (w) w.location.href = url;
    else { // the browser blocked the tab: download the PDF instead
      const a = document.createElement("a");
      a.href = url; a.download = (r.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1]) ?? "Sulimha.pdf";
      document.body.appendChild(a); a.click(); a.remove();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (e) { w?.close(); throw e; }
}

const MODES: [string, string][] = [["cash", "Cash (Sulimha's cash box)"], ["nabil_pos", "Sulimha Nabil POS"], ["hbl_pos", "Sulimha HBL POS"], ["nabil_qr", "Sulimha Nabil QR"], ["hbl_qr", "Sulimha HBL QR"],
  ["bank_transfer", "Bank transfer"], ["ota_collect", "OTA collect (the platform owes it)"], ["agency_credit", "Agency credit (the agency owes it)"]];
const MODE: Record<string, string> = { ...Object.fromEntries(MODES), on_account: "On account (left at check-out)" };
const KIND: Record<string, string> = { deposit: "Deposit", payment: "Payment", refund: "Refund", forfeit: "Deposit kept" };
const STATUS: Record<string, string> = { confirmed: "Confirmed", checked_in: "In house", checked_out: "Checked out", cancelled: "Cancelled", no_show: "No show" };

function Block({ title, children, right }: { title: string; children: ReactNode; right?: ReactNode }) {
  return <section className="space-y-1.5"><div className="flex items-center justify-between gap-2"><h3 className="text-xs font-semibold uppercase text-muted-foreground">{title}</h3>{right}</div>{children}</section>;
}

export function FolioDialog({ id, role, onClose, onChanged, onCheckIn }: { id: number; role: string; onClose: () => void; onChanged: () => void; onCheckIn?: (id: number) => Promise<boolean> }) {
  const { toast } = useToast();
  const [f, setF] = useState<any>(null);
  const [items, setItems] = useState<any[]>([]);
  const [mode, setMode] = useState<"" | "rate" | "charge" | "discount" | "pay" | "invoice" | "refund" | "forfeit" | "credit">("");
  const [form, setForm] = useState<any>({});
  const [credit, setCredit] = useState<any>(null); // the invoice being credited, with its lines
  const [extrasAsk, setExtrasAsk] = useState<{ retry?: Record<string, unknown> } | null>(null); // the Invoice extras dialog (retry = check out after)
  const [busy, setBusy] = useState(false);
  const [leave, setLeave] = useState<string | null>(null); // a balance due at check-out: pay it, or the admin records who owes it
  const { can } = useAccess(); // page access: the grid's areas; discounts, credit notes, voids and reprints stay fixed rules
  const money = can("hotel_money", "edit");
  const adjust = ["admin", "supervisor", "accountant"].includes(role);
  const outcome = can("hotel_refunds", "edit");
  const canCredit = ["admin", "accountant"].includes(role);
  const desk = can("hotel_desk", "edit");
  const load = useCallback(() => call(`/hotel/reservations/${id}/folio`).then(setF).catch((e: any) => toast({ title: "Could not load the folio", description: e.error, variant: "destructive" })), [id]);
  useEffect(() => { load(); call("/hotel/charge-items").then(setItems).catch(() => setItems([])); }, [load]);

  const act = async (fn: () => Promise<any>, ok: string) => {
    setBusy(true);
    try { const r = await fn(); toast({ title: ok }); setMode(""); setForm({}); setCredit(null); await load(); onChanged(); return r; }
    catch (e: any) { toast({ title: "Not done", description: e.error, variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const print = async (path: string, printed: number, what: string) => {
    let reason: string | null = null;
    if (printed > 0) {
      if (role !== "admin") { toast({ title: "Already printed", description: `Only the admin can reprint ${what} (as COPY OF ORIGINAL).`, variant: "destructive" }); return; }
      reason = window.prompt(`Reprint ${what} as COPY OF ORIGINAL - ${printed}. Reason:`);
      if (!reason?.trim()) return;
    }
    try { await openPdf(path, { reason }); await load(); }
    catch (e: any) { toast({ title: "Not printed", description: e.error, variant: "destructive" }); }
  };
  const close = async (body: Record<string, unknown>) => {
    try { await call(`/stays/${f.stayId}/close`, "POST", body); toast({ title: "Checked out" }); setLeave(null); await load(); onChanged(); }
    catch (e: any) {
      // owner, 2026-12-08: no one checks out with a balance; pay it, or the admin records who owes it
      if (BALANCE_DUE.test(e.error ?? "")) { setLeave(e.error); return; }
      if (EXTRAS_FIRST.test(e.error ?? "")) { setExtrasAsk({ retry: body }); return; } // owner, 2026-12-11: invoice them, then check out
      if (role === "admin" && !body.reason && /Give a reason/.test(e.error ?? "")) { const why = window.prompt(`${e.error}\n\nReason:`); if (why?.trim()) return close({ ...body, reason: why.trim() }); return; }
      toast({ title: "Not checked out", description: e.error, variant: "destructive" });
    }
  };
  const checkOut = async () => {
    if (!f.stayId) return;
    if (!confirm(`Check out ${f.guestName} from room ${f.room}? The room becomes Dirty.`)) return;
    await close({ reason: null });
  };
  const openCredit = async (invoiceId: number) => {
    try { const inv = await call(`/hotel/invoices/${invoiceId}`); setCredit({ ...inv, amounts: Object.fromEntries(inv.lines.map((l: any) => [l.id, ""])), reason: "" }); setMode("credit"); }
    catch (e: any) { toast({ title: "Could not load the invoice", description: e.error, variant: "destructive" }); }
  };

  if (!f) return null;
  const live = ["confirmed", "checked_in", "checked_out"].includes(f.status);
  const late = f.status === "checked_out"; // owner, 2026-12-11: after check-out only the admin adds a charge, with a reason
  const set = (k: string, v: any) => setForm((x: any) => ({ ...x, [k]: v }));
  const ota = f.channelKind === "ota", agency = f.channelKind === "agency";
  const payModes = MODES.filter(([m]) => (m !== "ota_collect" || ota) && (m !== "agency_credit" || agency));
  const vatOn = f.vatOn ?? (f.settings?.vatEnabled && f.settings?.vatStartDate && f.settings.vatStartDate <= new Date(Date.now() + 345 * 60000).toISOString().slice(0, 10)); // the server's day, as the invoice uses

  return (
    <Dialog open onOpenChange={o => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl max-h-[92vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Folio · booking #{f.reservationId} · {f.guestName} · room {f.room}</DialogTitle></DialogHeader>
        <div className="space-y-4 text-sm">
          <div className="flex flex-wrap gap-2 items-center">
            <Badge variant={f.status === "checked_in" ? "default" : "secondary"}>{STATUS[f.status] ?? f.status}</Badge>
            <PayBadge s={f.payState} />
            {f.channelName && <span className="text-muted-foreground">{f.channelName}{f.collectModel === "ota_collects" ? " · the OTA collects" : ""}</span>}
            <span className="text-muted-foreground">Sulimha {vatOn ? "charges VAT (SD-TI- tax invoices)" : "is not charging VAT yet (SD- invoices)"}</span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {[["Invoiced, open", f.invoiced], ["Not invoiced yet", f.pending], ["Paid", f.paid], ["Balance", f.balance]].map(([l, v], i) => (
              <div key={String(l)} className={`rounded-md border p-2 ${i === 3 && Number(v) > 0.004 ? "border-amber-400 bg-amber-50 dark:bg-amber-950/30" : ""}`}>
                <p className="text-xs text-muted-foreground">{l}</p><p className={`tabular-nums ${i === 3 ? "text-base font-semibold" : "font-medium"}`}>{rs(Number(v))}</p></div>))}
          </div>
          {late && f.due > 0.004 && f.pendingCount === 0 && <p className="text-xs text-amber-800 dark:text-amber-300">The guest has checked out and owes {rs(f.due)}. <button className="underline" onClick={() => setLeave(`The guest owes Rs. ${f.due.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} on the invoices.`)}>Take the payment or record who owes it</button></p>}
          {f.vatOn && f.pendingExtras > 0 && <p className="text-xs text-muted-foreground">13% VAT will be added when you invoice the extras (you can choose 'already included' there).</p>}
          {f.usdEstimate && f.pending > 0 && <p className="text-xs text-muted-foreground">USD nights not invoiced yet are shown at Rs. {f.usdEstimate.sell} (NRB selling, {f.usdEstimate.day}): an estimate until invoiced.</p>}
          {(f.owedBy ?? []).map((o: any) => <p key={o.payerName} className={`text-xs ${o.daysOverdue > 0 ? "text-red-700 dark:text-red-400" : ""}`}>
            {o.owed > 0.004 ? <>{o.payerName} owes Sulimha {rs(o.owed)}{o.settled > 0 ? ` (of ${rs(o.deferred)}; ${rs(o.settled)} settled)` : ""}, due {bsDay(o.dueDay)}{o.daysOverdue > 0 ? `, ${dayCount(o.daysOverdue)} late` : ""}.</> : <>{o.payerName} has settled its {rs(o.deferred)}.</>}</p>)}
          {f.held > 0 && ["cancelled", "no_show"].includes(f.status) && <p className="text-xs text-amber-800 dark:text-amber-300">Deposit held: {rs(f.held)}. A supervisor or the admin refunds it or keeps it, with a reason.</p>}
          {f.unpriced > 0 && <p className="text-xs text-amber-800 dark:text-amber-300">{f.unpriced} night{f.unpriced === 1 ? " has" : "s have"} no rate: set the rate before invoicing.</p>}

          <Block title={`Nights (${f.nights.length})`} right={desk && live && f.nights.some((n: any) => !n.invoiced) ? <Button size="sm" variant="outline" className="h-7" onClick={() => { setForm({ rate: "", includesVat: true }); setMode(mode === "rate" ? "" : "rate"); }}>Set rate</Button> : undefined}>
            {mode === "rate" && <div className="rounded-md border p-2 grid grid-cols-3 gap-2 items-end">
              <div className="space-y-1"><Label htmlFor="fo-rate">Rate per night ({f.currency})</Label><Input id="fo-rate" type="number" min="0" step="0.01" value={form.rate} onChange={e => set("rate", e.target.value)} /></div>
              <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={form.includesVat} onChange={e => set("includesVat", e.target.checked)} /> Includes VAT</label>
              <Button size="sm" disabled={busy || !(Number(form.rate) > 0)} onClick={() => act(() => call(`/hotel/reservations/${id}/rate`, "POST", { rate: Number(form.rate), includesVat: form.includesVat }), "Rate set")}>Save rate</Button>
              <p className="col-span-3 text-xs text-muted-foreground">Every night not invoiced yet gets this rate. On a direct or walk-in booking, a rate that differs from the rate table needs the admin.</p>
            </div>}
            <div className="flex flex-wrap gap-1">{f.nights.map((n: any) => <span key={n.night} className={`rounded border px-1.5 py-0.5 text-xs tabular-nums ${n.invoiced ? "bg-muted" : ""}`}>{n.night.slice(5)} · {n.rate == null ? <span className="text-amber-700">no rate</span> : `${n.currency === "USD" ? "US$" : "Rs."} ${n.rate}`}{n.invoiced ? " ✓" : ""}</span>)}</div>
            {f.nights.length > 0 && <p className="text-xs text-muted-foreground">✓ = invoiced. Nights from today are released at check-out.</p>}
          </Block>

          <Block title="Charges" right={money && live && (!late || role === "admin") ? <div className="flex gap-1.5">
            <Button size="sm" variant="outline" className="h-7" onClick={() => { setForm({ chargeItemId: "", description: "", unitAmount: "", quantity: "1", includesVat: false }); setMode(mode === "charge" ? "" : "charge"); }}>Add charge</Button>
            {adjust && <Button size="sm" variant="outline" className="h-7" onClick={() => { setForm({ description: "Discount", unitAmount: "", reason: "" }); setMode(mode === "discount" ? "" : "discount"); }}>Discount</Button>}
          </div> : undefined}>
            {mode === "charge" && <div className="rounded-md border p-2 grid grid-cols-2 gap-2">
              <div className="space-y-1 col-span-2"><Label htmlFor="fo-item">From the list</Label>
                <select id="fo-item" className={SELECT} value={form.chargeItemId} onChange={e => { const it = items.find(i => String(i.id) === e.target.value); setForm({ ...form, chargeItemId: e.target.value, description: it?.name ?? "", unitAmount: it ? String(it.amount) : "", includesVat: it?.includesVat ?? false }); }}>
                  <option value="">Typed charge…</option>{items.filter(i => i.active).map(i => <option key={i.id} value={i.id}>{i.name} · {rs(i.amount)}</option>)}
                </select></div>
              <div className="space-y-1 col-span-2"><Label htmlFor="fo-desc">Description</Label><Input id="fo-desc" value={form.description} onChange={e => set("description", e.target.value)} /></div>
              <div className="space-y-1"><Label htmlFor="fo-amt">Amount each (Rs.)</Label><Input id="fo-amt" type="number" min="0" step="0.01" value={form.unitAmount} onChange={e => set("unitAmount", e.target.value)} /></div>
              <div className="space-y-1"><Label htmlFor="fo-qty">Quantity</Label><Input id="fo-qty" type="number" min="1" step="1" value={form.quantity} onChange={e => set("quantity", e.target.value)} /></div>
              {!form.chargeItemId && <label className="flex items-center gap-2 text-xs col-span-2"><input type="checkbox" checked={form.includesVat} onChange={e => set("includesVat", e.target.checked)} /> Amount includes VAT</label>}
              {late && <div className="space-y-1 col-span-2"><Label htmlFor="fo-late">The guest has checked out: reason (kept in the audit log) *</Label><Input id="fo-late" value={form.reason ?? ""} onChange={e => set("reason", e.target.value)} placeholder="e.g. minibar found after check-out" /></div>}
              <Button size="sm" className="col-span-2" disabled={busy || !form.description?.trim() || !(Number(form.unitAmount) > 0) || (late && !form.reason?.trim())} onClick={() => act(() => call(`/hotel/reservations/${id}/folio-lines`, "POST", { ...form, chargeItemId: form.chargeItemId ? Number(form.chargeItemId) : undefined, unitAmount: Number(form.unitAmount), quantity: Number(form.quantity) }), "Charge added")}>Add</Button>
            </div>}
            {mode === "discount" && <div className="rounded-md border p-2 grid grid-cols-2 gap-2">
              <div className="space-y-1"><Label htmlFor="fo-dd">Description</Label><Input id="fo-dd" value={form.description} onChange={e => set("description", e.target.value)} /></div>
              <div className="space-y-1"><Label htmlFor="fo-da">Amount off (Rs.)</Label><Input id="fo-da" type="number" min="0" step="0.01" value={form.unitAmount} onChange={e => set("unitAmount", e.target.value)} /></div>
              <div className="space-y-1 col-span-2"><Label htmlFor="fo-dr">Reason *</Label><Input id="fo-dr" value={form.reason} onChange={e => set("reason", e.target.value)} /></div>
              <Button size="sm" className="col-span-2" disabled={busy || !(Number(form.unitAmount) > 0) || !form.reason?.trim()} onClick={() => act(() => call(`/hotel/reservations/${id}/folio-lines`, "POST", { kind: "discount", description: form.description, unitAmount: Number(form.unitAmount), reason: form.reason }), "Discount added")}>Add discount</Button>
            </div>}
            {f.lines.length === 0 ? <p className="text-xs text-muted-foreground">No charges.</p> : <table className="w-full text-sm"><tbody className="divide-y">{f.lines.map((l: any) => (
              <tr key={l.id} className={l.reversed || l.reversesId ? "text-muted-foreground" : ""}><td className="py-1 pr-2 whitespace-nowrap text-xs">{l.day}</td><td>{l.description}{l.quantity !== 1 ? ` × ${l.quantity}` : ""}{l.reason ? <span className="block text-xs text-muted-foreground">{l.reason}</span> : null}</td>
                <td className="text-right tabular-nums">{rs(l.amount)}{l.includesVat === false ? <span className="text-xs text-muted-foreground"> + VAT</span> : null}</td><td className="text-xs text-right pl-2 whitespace-nowrap">{l.invoiced ? "invoiced" : l.reversed ? "reversed" : l.reversesId ? "" : adjust ? <button className="underline" onClick={() => { const why = window.prompt(`Reverse "${l.description}". Reason:`); if (why?.trim()) act(() => call(`/hotel/folio-lines/${l.id}/reverse`, "POST", { reason: why.trim() }), "Charge reversed"); }}>Reverse</button> : ""}</td></tr>))}
            </tbody></table>}
          </Block>

          {f.cafeExtras.length > 0 && <Block title="Café bills on the room (shown only)">
            <ul className="text-xs text-muted-foreground space-y-0.5">{f.cafeExtras.map((c: any) => <li key={c.orderId}>{c.invoiceNumber ?? `Order ${c.orderId}`} · {rs(c.total)} · {c.outstanding > 0 ? <span className="text-amber-700">unpaid {rs(c.outstanding)}: paid at the café before check-out</span> : "paid at the café"}</li>)}</ul>
          </Block>}

          <Block title="Invoices" right={money && live && (f.pendingNights > 0 || f.pendingExtras > 0) ? <div className="flex gap-1.5">
            {f.pendingNights > 0 && <Button size="sm" className="h-7" onClick={() => { setForm({ buyerName: f.guestName ?? "", buyerPan: "", buyerAddress: "" }); setMode(mode === "invoice" ? "" : "invoice"); }}>Issue room invoice</Button>}
            {f.pendingExtras > 0 && <Button size="sm" variant="outline" className="h-7" onClick={() => setExtrasAsk({})}>Invoice extras</Button>}
          </div> : undefined}>
            {mode === "invoice" && <div className="rounded-md border p-2 grid grid-cols-2 gap-2">
              <div className="space-y-1 col-span-2"><Label htmlFor="fo-bn">Buyer (as printed)</Label><Input id="fo-bn" value={form.buyerName} onChange={e => set("buyerName", e.target.value)} /></div>
              <div className="space-y-1"><Label htmlFor="fo-bp">Buyer's PAN (optional)</Label><Input id="fo-bp" inputMode="numeric" value={form.buyerPan} onChange={e => set("buyerPan", e.target.value)} /></div>
              <div className="space-y-1"><Label htmlFor="fo-ba">Buyer's address (optional)</Label><Input id="fo-ba" value={form.buyerAddress} onChange={e => set("buyerAddress", e.target.value)} /></div>
              <p className="col-span-2 text-xs text-muted-foreground">Invoices {f.pendingNights} room night{f.pendingNights === 1 ? "" : "s"} (VAT inside), dated today; the charges go on their own invoice (Invoice extras). An invoice is never edited: a mistake is corrected by a credit note.{(ota || agency) ? " The invoice names the guest; the platform's share is taken as a payment (OTA collect / agency credit)." : ""}</p>
              <Button size="sm" className="col-span-2" disabled={busy || !form.buyerName?.trim()} onClick={async () => { const inv = await act(() => call(`/hotel/reservations/${id}/invoice`, "POST", form), "Invoice issued"); if (inv) print(`/hotel/invoices/${inv.id}/print`, 0, inv.invoiceNo); }}>Issue and print</Button>
            </div>}
            {f.invoices.length === 0 ? <p className="text-xs text-muted-foreground">None yet.</p> : <table className="w-full text-sm"><tbody className="divide-y">{f.invoices.map((i: any) => (
              <tr key={i.id}><td className="py-1 pr-2 font-medium whitespace-nowrap">{i.invoiceNo}<span className="block text-xs font-normal text-muted-foreground">{i.invoiceDate}{i.kind === "tax_invoice" ? " · tax invoice" : ""}{i.extras ? " · extras" : " · room"}</span></td>
                <td className="text-right tabular-nums">{rs(i.total)}{i.credited ? <span className="block text-xs text-muted-foreground">credited {rs(i.credited)}</span> : null}</td>
                <td className="text-right pl-2 space-x-2 whitespace-nowrap text-xs"><button className="underline" onClick={() => print(`/hotel/invoices/${i.id}/print`, i.prints, i.invoiceNo)}>{i.prints ? "Reprint" : "Print"}</button>
                  {canCredit && i.open > 0.004 && <button className="underline" onClick={() => openCredit(i.id)}>Credit note</button>}</td></tr>))}
            </tbody></table>}
            {f.creditNotes.length > 0 && <ul className="text-xs space-y-0.5">{f.creditNotes.map((n: any) => <li key={n.id}>{n.noteNo} · {n.noteDate} · {rs(n.total)} · {n.reason} · <button className="underline" onClick={() => print(`/hotel/credit-notes/${n.id}/print`, n.prints, n.noteNo)}>{n.prints ? "Reprint" : "Print"}</button></li>)}</ul>}
            {mode === "credit" && credit && <div className="rounded-md border p-2 space-y-2">
              <p className="text-xs font-semibold">Credit note against {credit.invoiceNo}: the amount to credit on each line (with VAT)</p>
              {credit.lines.filter((l: any) => l.left > 0.004 && l.amount > 0).map((l: any) => <div key={l.id} className="grid grid-cols-3 gap-2 items-center">
                <span className="col-span-2 text-xs">{l.description} <span className="text-muted-foreground">(left {rs(l.left)})</span></span>
                <Input aria-label={`Credit on ${l.description}`} type="number" min="0" step="0.01" className="h-8" value={credit.amounts[l.id]} onChange={e => setCredit({ ...credit, amounts: { ...credit.amounts, [l.id]: e.target.value } })} /></div>)}
              <div className="space-y-1"><Label htmlFor="fo-cr">Reason *</Label><Input id="fo-cr" value={credit.reason} onChange={e => setCredit({ ...credit, reason: e.target.value })} /></div>
              <div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => setCredit({ ...credit, amounts: Object.fromEntries(credit.lines.map((l: any) => [l.id, l.left > 0.004 && l.amount > 0 ? String(l.left) : ""])) })}>Everything left</Button>
                <Button size="sm" disabled={busy || !credit.reason.trim() || !Object.values(credit.amounts).some((v: any) => Number(v) > 0)} onClick={() => act(() => call(`/hotel/invoices/${credit.id}/credit-notes`, "POST", { reason: credit.reason, lines: Object.entries(credit.amounts).filter(([, v]: any) => Number(v) > 0).map(([k, v]: any) => ({ lineId: Number(k), amount: Number(v) })) }), "Credit note issued")}>Issue credit note</Button></div>
              <p className="text-xs text-muted-foreground">A fully credited night goes back on the folio to be invoiced again (at the right rate), or released by changing the dates.</p>
            </div>}
          </Block>

          <Block title="Deposits and payments" right={money && live ? <Button size="sm" variant="outline" className="h-7" onClick={() => { setForm({ kind: f.status === "confirmed" ? "deposit" : "payment", mode: "cash", bank: "", amount: f.status === "confirmed" ? "" : String(Math.max(0, f.balance)), reference: "" }); setMode(mode === "pay" ? "" : "pay"); }}>Take payment</Button> : undefined}>
            {mode === "pay" && <div className="rounded-md border p-2 grid grid-cols-2 gap-2">
              <div className="space-y-1"><Label htmlFor="fo-pk">Kind</Label><select id="fo-pk" className={SELECT} value={form.kind} onChange={e => set("kind", e.target.value)}><option value="deposit">Deposit (advance)</option><option value="payment">Payment</option></select></div>
              <div className="space-y-1"><Label htmlFor="fo-pm">How</Label><select id="fo-pm" className={SELECT} value={form.mode} onChange={e => set("mode", e.target.value)}>{payModes.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
              {form.mode === "bank_transfer" && <div className="space-y-1"><Label htmlFor="fo-pb">Received in</Label><select id="fo-pb" className={SELECT} value={form.bank} onChange={e => set("bank", e.target.value)}><option value="">Choose the bank…</option><option value="nabil">Sulimha's Nabil account</option><option value="hbl">Sulimha's HBL account</option></select></div>}
              <div className="space-y-1"><Label htmlFor="fo-pa">Amount (Rs.)</Label><Input id="fo-pa" type="number" min="0" step="0.01" value={form.amount} onChange={e => set("amount", e.target.value)} /></div>
              <div className="space-y-1"><Label htmlFor="fo-pr">Reference (optional)</Label><Input id="fo-pr" value={form.reference} onChange={e => set("reference", e.target.value)} placeholder="slip, transfer or approval number" /></div>
              <Button size="sm" className="col-span-2" disabled={busy || !(Number(form.amount) > 0) || (form.mode === "bank_transfer" && !form.bank)} onClick={async () => {
                const p = await act(() => call(`/hotel/reservations/${id}/payments`, "POST", { ...form, amount: Number(form.amount) }), form.kind === "deposit" ? "Deposit taken" : "Payment taken");
                if (p?.receiptNo) print(`/hotel/payments/${p.id}/print`, 0, p.receiptNo);
              }}>Save{["ota_collect", "agency_credit"].includes(form.mode) ? "" : " and print the receipt"}</Button>
            </div>}
            {mode === "refund" || mode === "forfeit" ? <div className="rounded-md border p-2 grid grid-cols-2 gap-2">
              <p className="col-span-2 text-xs font-semibold">{mode === "refund" ? "Refund to the guest" : "Keep the deposit (no-show or late cancel)"} · held {rs(f.held)}</p>
              {mode === "refund" && <div className="space-y-1"><Label htmlFor="fo-rm">Paid back by</Label><select id="fo-rm" className={SELECT} value={form.mode} onChange={e => set("mode", e.target.value)}>{MODES.filter(([m]) => !["ota_collect", "agency_credit"].includes(m)).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>}
              {mode === "refund" && form.mode === "bank_transfer" && <div className="space-y-1"><Label htmlFor="fo-rb">From</Label><select id="fo-rb" className={SELECT} value={form.bank} onChange={e => set("bank", e.target.value)}><option value="">Choose the bank…</option><option value="nabil">Nabil</option><option value="hbl">HBL</option></select></div>}
              <div className="space-y-1"><Label htmlFor="fo-ra">Amount (Rs.)</Label><Input id="fo-ra" type="number" min="0" step="0.01" value={form.amount} onChange={e => set("amount", e.target.value)} /></div>
              <div className="space-y-1 col-span-2"><Label htmlFor="fo-rr">Reason *</Label><Input id="fo-rr" value={form.reason} onChange={e => set("reason", e.target.value)} /></div>
              <Button size="sm" className="col-span-2" disabled={busy || !(Number(form.amount) > 0) || !form.reason?.trim()} onClick={() => act(() => call(`/hotel/reservations/${id}/${mode}`, "POST", { ...form, amount: Number(form.amount) }), mode === "refund" ? "Refunded" : "Deposit kept")}>{mode === "refund" ? "Refund" : "Keep the deposit"}</Button>
              {mode === "forfeit" && <p className="col-span-2 text-xs text-muted-foreground">Recorded now; it becomes Sulimha's income when its books start (H2b).</p>}
            </div> : null}
            {f.payments.length === 0 ? <p className="text-xs text-muted-foreground">None yet.</p> : <table className="w-full text-sm"><tbody className="divide-y">{f.payments.map((p: any) => (
              <tr key={p.id} className={p.status === "void" ? "text-muted-foreground line-through" : ""}><td className="py-1 pr-2 whitespace-nowrap text-xs">{p.day}<span className="block">{p.receiptNo ?? ""}</span></td>
                <td className="text-xs">{KIND[p.kind]}{p.mode ? ` · ${MODE[p.mode] ?? p.mode}` : ""}{p.bank ? ` (${p.bank === "nabil" ? "Nabil" : "HBL"})` : ""}{p.channelName ? ` · ${p.channelName}` : p.payerName ? ` · ${p.payerName}` : ""}{p.dueDay ? ` · due ${bsDay(p.dueDay)}` : ""}{p.reason ? <span className="block">{p.reason}</span> : null}{p.status === "void" ? <span className="block no-underline">void: {p.voidReason}</span> : null}</td>
                <td className="text-right tabular-nums">{p.kind === "refund" || p.kind === "forfeit" ? `− ${rs(p.amount)}` : rs(p.amount)}</td>
                <td className="text-right pl-2 space-x-2 whitespace-nowrap text-xs">{p.receiptNo && <button className="underline" onClick={() => print(`/hotel/payments/${p.id}/print`, p.prints, p.receiptNo)}>{p.prints ? "Reprint" : "Receipt"}</button>}
                  {role === "admin" && p.status === "active" && <button className="underline text-destructive" onClick={() => { const why = window.prompt("Void this payment. Reason:"); if (why?.trim()) act(() => call(`/hotel/payments/${p.id}/void`, "POST", { reason: why.trim() }), "Payment voided"); }}>Void</button>}</td></tr>))}
            </tbody></table>}
            {outcome && f.held > 0.004 && <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => { setForm({ mode: "cash", bank: "", amount: String(f.held), reason: "" }); setMode("refund"); }}>Refund…</Button>
              {["cancelled", "no_show"].includes(f.status) && <Button size="sm" variant="outline" onClick={() => { setForm({ amount: String(f.held), reason: "" }); setMode("forfeit"); }}>Keep deposit…</Button>}
            </div>}
          </Block>
        </div>
        {extrasAsk && <ExtrasInvoiceDialog reservationId={f.reservationId} onCancel={() => setExtrasAsk(null)} onDone={async () => { const retry = extrasAsk.retry; setExtrasAsk(null); await load(); onChanged(); if (retry) close(retry); }} />}
        {leave && <BalanceDueDialog reservationId={f.reservationId} message={leave} isAdmin={role === "admin"} onCancel={() => setLeave(null)} onRecorded={() => { if (late) { setLeave(null); load(); onChanged(); } else close({}); }}
          onPay={() => { setLeave(null); setForm({ kind: "payment", mode: "cash", bank: "", amount: String(Math.max(0, f.due)), reference: "" }); setMode("pay"); }} />}
        <DialogFooter className="flex-wrap gap-2 sm:justify-between">
          <div className="flex flex-wrap gap-1.5">
            {money && <Button size="sm" variant="outline" onClick={() => openPdf(`/hotel/reservations/${id}/statement`, {}).catch((e: any) => toast({ title: "Not printed", description: e.error, variant: "destructive" }))}>Guest statement</Button>}
            {desk && f.status === "confirmed" && onCheckIn && <Button size="sm" onClick={async () => { if (await onCheckIn(f.reservationId)) { await load(); onChanged(); } }}>Check in</Button>}
            {desk && f.status === "checked_in" && f.stayId && <Button size="sm" onClick={checkOut}>Check out</Button>}
          </div>
          <Button variant="outline" onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

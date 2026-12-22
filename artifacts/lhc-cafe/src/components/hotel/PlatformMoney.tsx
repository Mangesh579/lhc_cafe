// Hotel: paying later, platform settlements and commissions (owner, 2026-12-06; migration 044). Hotel > Receivables (what
// each platform or payer still owes, one line per booking, Record settlement), Hotel > Commissions (by month and platform,
// due on the 15th of the next month, Mark paid), the payment state badge, and the dialog for a balance due at check-out.
// The server enforces every rule; buttons only follow the grid (area hotel_platform) and the fixed void rule.
import { Why } from "@/components/ui/why";
import { askReprint, askText } from "@/components/ui/ask";
import { useState, useEffect, useCallback, useMemo } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useAccess } from "@/lib/access";
import { STATUS_LOOK } from "@/components/hotel/Status";
import { bsDay, dayCount, nepalToday, addDays, BS_MONTHS } from "@/lib/bsDate";
import { openPdf } from "@/components/hotel/Folio";

const API_BASE = import.meta.env.VITE_API_BASE ?? "";
const SELECT = "h-9 rounded-md border border-input bg-background px-2 text-sm w-full";
const rs = (n: number | null | undefined) => n == null ? "—" : `Rs. ${Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
async function call(path: string, method = "GET", body?: unknown) {
  const r = await fetch(`${API_BASE}/api${path}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw { status: r.status, ...(data ?? {}), error: data?.error ?? "Request failed" };
  return data;
}
const BANK: Record<string, string> = { nabil: "Nabil", hbl: "HBL", cash: "Cash", third_party: "Third party's card" };
const PAYER_KIND: Record<string, string> = { guest: "The guest", ota: "The OTA", agency: "The agency", company: "A company", other: "Other" };
const When = ({ day }: { day: string }) => <>{bsDay(day)} <span className="text-xs text-muted-foreground">{day}</span></>;
const AD_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthLabel = (ym: string, basis: string) => { const [y, m] = ym.split("-").map(Number); return basis === "bs" ? `${BS_MONTHS[m - 1]} ${y}` : `${AD_MONTHS[m - 1]} ${y}`; };

// Migration 045: an amount in US dollars. The rate is left empty for NRB's selling rate of the day; a typed rate needs a reason.
function UsdFields({ v, set, id }: { v: any; set: (x: any) => void; id: string }) {
  return <>
    <div className="space-y-1"><Label htmlFor={`${id}-cur`}>Currency</Label><select id={`${id}-cur`} className={SELECT} value={v.currency} onChange={e => set({ ...v, currency: e.target.value })}><option value="NPR">NPR</option><option value="USD">US dollars</option></select></div>
    {v.currency === "USD" && <>
      <div className="space-y-1"><Label htmlFor={`${id}-usd`}>US dollars *</Label><Input id={`${id}-usd`} type="number" min="0" step="0.01" value={v.usdAmount} onChange={e => set({ ...v, usdAmount: e.target.value })} /></div>
      <div className="space-y-1"><Label htmlFor={`${id}-rate`}>Rate (Rs. per US$)</Label><Input id={`${id}-rate`} type="number" min="0" step="0.0001" value={v.usdRate} placeholder="NRB selling rate" onChange={e => set({ ...v, usdRate: e.target.value })} /></div>
      {v.usdRate !== "" && <div className="space-y-1"><Label htmlFor={`${id}-why`}>Reason for this rate *</Label><Input id={`${id}-why`} value={v.usdRateReason} onChange={e => set({ ...v, usdRateReason: e.target.value })} /></div>}
    </>}
  </>;
}
const usdBody = (v: any) => v.currency === "USD" ? { currency: "USD", usdAmount: Number(v.usdAmount), ...(v.usdRate !== "" ? { usdRate: Number(v.usdRate), usdRateReason: v.usdRateReason } : {}) } : { currency: "NPR" };
const USD0 = { currency: "NPR", usdAmount: "", usdRate: "", usdRateReason: "" };
// a voucher print: the first is the original; a reprint is the admin's, with a reason (Copy of Original)
async function printVoucher(path: string, role: string, toast: any) {
  try { await openPdf(path, { reason: null }); }
  catch (e: any) {
    if (role === "admin" && /reprint|Give the reason/.test(e.error ?? "")) { const why = await askReprint("this voucher"); if (why) { try { await openPdf(path, { reason: why }); } catch (x: any) { toast({ title: "Not printed", description: x.error, variant: "destructive" }); } } return; }
    toast({ title: "Not printed", description: e.error, variant: "destructive" });
  }
}

// ── the payment state badge ──
export type PayState = { state: "none" | "paid" | "part_paid" | "unpaid" | "owed"; label: string; unpaidAtCheckout: boolean; owed: number };
export function PayBadge({ s }: { s?: PayState | null }) {
  if (!s || (s.state === "none" && !s.unpaidAtCheckout)) return null;
  const tone = STATUS_LOOK[s.state === "none" ? "checked_out" : s.state].pill; // the Hotel page's one status look (components/hotel/Status.tsx)
  return <span className="inline-flex flex-wrap gap-1">
    {s.state !== "none" && <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${tone}`}>{s.label}</span>}
    {s.unpaidAtCheckout && <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${STATUS_LOOK.unpaid.pill}`}>Unpaid at check-out</span>}
  </span>;
}
// Badges for a list of bookings; quietly empty for a role that may not see them
export function usePayStates(ids: (number | null | undefined)[]) {
  const key = [...new Set(ids.filter((x): x is number => !!x))].sort((a, b) => a - b).join(",");
  const [states, setStates] = useState<Record<number, PayState>>({});
  // Rehearsal 1: staff, head chef and head barista view Hotel without these areas; asking anyway was a 403 on every visit
  const { can } = useAccess();
  const allowed = can("hotel_desk") || can("hotel_money") || can("hotel_platform");
  useEffect(() => { if (!key || !allowed) { setStates({}); return; } call(`/hotel/payment-states?ids=${key}`).then(setStates).catch(() => setStates({})); }, [key, allowed]);
  return states;
}

// ── a balance due at check-out (owner, 2026-12-08): take the payment now, or the admin records who owes it ──
// No one checks out with a balance. "Record as owed by" makes an open receivable (Hotel > Receivables); then check-out passes.
export const BALANCE_DUE = /owes Rs\. [\d,.]+ on the invoice/;
export function BalanceDueDialog({ reservationId, message, isAdmin, onPay, onCancel, onRecorded }: { reservationId: number; message: string; isAdmin: boolean; onPay: () => void; onCancel: () => void; onRecorded: () => void }) {
  const { toast } = useToast();
  const [f, setF] = useState({ payerKind: "company", payerName: "", dueDay: addDays(nepalToday(), 7), reason: "" });
  const [busy, setBusy] = useState(false);
  const ok = !!f.payerName.trim() && !!f.dueDay && !!f.reason.trim();
  const record = async () => {
    setBusy(true);
    try { await call(`/hotel/reservations/${reservationId}/owed-by`, "POST", { ...f, payerName: f.payerName.trim(), reason: f.reason.trim() }); toast({ title: `Recorded as owed by ${f.payerName.trim()}` }); onRecorded(); }
    catch (e: any) { toast({ title: "Not recorded", description: e.error, variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return (
    <Dialog open onOpenChange={o => !o && onCancel()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Balance due at check-out</DialogTitle></DialogHeader>
        <div className="space-y-4 text-sm">
          <p>{message}</p>
          <Button className="w-full" onClick={onPay}>Take the payment now</Button>
          <div className="space-y-3 border-t pt-3">
            <p className="font-medium">Record as owed by</p>
            {isAdmin ? <>
              <p className="text-sm text-muted-foreground">The balance becomes an open receivable on Hotel &gt; Receivables until the payer's settlement is recorded. Then the guest can check out.</p>
              <div className="space-y-1"><Label htmlFor="ob-kind">Payer kind</Label>
                <select id="ob-kind" className={SELECT} value={f.payerKind} onChange={e => setF({ ...f, payerKind: e.target.value })}>{["company", "agency", "other"].map(k => <option key={k} value={k}>{PAYER_KIND[k]}</option>)}</select></div>
              <div className="space-y-1"><Label htmlFor="ob-name">Payer name *</Label><Input id="ob-name" value={f.payerName} onChange={e => setF({ ...f, payerName: e.target.value })} /></div>
              <div className="space-y-1"><Label htmlFor="ob-due">Due on *</Label><Input id="ob-due" type="date" min={nepalToday()} value={f.dueDay} onChange={e => setF({ ...f, dueDay: e.target.value })} /><p className="text-sm text-muted-foreground">{f.dueDay ? bsDay(f.dueDay) : ""}</p></div>
              <div className="space-y-1"><Label htmlFor="ob-why">Reason *</Label><Input id="ob-why" value={f.reason} onChange={e => setF({ ...f, reason: e.target.value })} placeholder="e.g. the company pays the balance by transfer" /></div>
              <Button variant="outline" className="w-full" disabled={!ok || busy} onClick={record}>Record and check out</Button>
            </> : <p className="text-sm text-muted-foreground">Only the admin can record who owes the balance.</p>}
          </div>
        </div>
        <DialogFooter><Button variant="ghost" onClick={onCancel}>Cancel</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── extras on their own invoice (owner, 2026-12-11) ──
// Room prices include VAT and stay on the room invoice; the folio charges (laundry, shuttle, souvenirs...) are invoiced here,
// in the same series. While Sulimha's VAT is on the desk says whether 13% goes on top (the default) or is already inside.
export const EXTRAS_FIRST = /^Invoice the extras first/;
export function ExtrasInvoiceDialog({ reservationId, onDone, onCancel }: { reservationId: number; onDone: () => void; onCancel: () => void }) {
  const { toast } = useToast();
  const [f, setF] = useState<any>(null);
  const [addVat, setAddVat] = useState(true);
  const [busy, setBusy] = useState(false);
  useEffect(() => { call(`/hotel/reservations/${reservationId}/folio`).then(setF).catch((e: any) => { toast({ title: "Could not load the folio", description: e.error, variant: "destructive" }); onCancel(); }); }, [reservationId]);
  const lines: any[] = f?.pendingLines ?? [];
  const sum = lines.reduce((t, l) => t + Number(l.amount), 0);
  const vat = f?.vatOn && addVat ? lines.reduce((t, l) => t + Math.round(Number(l.amount) * 13) / 100, 0) : 0;
  const issue = async () => {
    setBusy(true);
    try {
      const inv = await call(`/hotel/reservations/${reservationId}/invoice`, "POST", { extras: true, ...(f.vatOn ? { addVat } : {}) });
      toast({ title: `Extras invoice ${inv.invoiceNo} issued`, description: rs(inv.total) });
      openPdf(`/hotel/invoices/${inv.id}/print`, {});
      onDone();
    } catch (e: any) { toast({ title: "Not invoiced", description: e.error, variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return (
    <Dialog open onOpenChange={o => !o && onCancel()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Issue the extras bill</DialogTitle></DialogHeader>
        {!f ? <p className="text-sm text-muted-foreground">Loading…</p> : <div className="space-y-3 text-sm">
          {lines.length === 0 ? <p className="text-muted-foreground">No extras to invoice.</p> : <ul className="divide-y rounded-md border">{lines.map(l => <li key={l.id} className="flex justify-between gap-2 px-2 py-1"><span>{l.description}{Number(l.quantity) !== 1 ? ` × ${Number(l.quantity)}` : ""}</span><span className="tabular-nums">{rs(l.amount)}</span></li>)}</ul>}
          {f.vatOn ? <fieldset className="space-y-1">
            <legend className="font-medium">VAT on these amounts</legend>
            <label className="flex items-center gap-2"><input type="radio" name="xv" checked={addVat} onChange={() => setAddVat(true)} />Add 13% VAT on top of these amounts</label>
            <label className="flex items-center gap-2"><input type="radio" name="xv" checked={!addVat} onChange={() => setAddVat(false)} />These amounts already include 13% VAT</label>
          </fieldset> : <p className="text-sm text-muted-foreground">Sulimha is not charging VAT yet: nothing is added.</p>}
          {lines.length > 0 && <p className="tabular-nums">Total {rs(sum + vat)}{vat ? ` (${rs(sum)} + VAT ${rs(vat)})` : f.vatOn ? " (VAT inside)" : ""}</p>}
          <p className="text-sm text-muted-foreground">A separate invoice in the same series, dated today, to the same buyer as the room invoice. The room nights are not on it.</p>
        </div>}
        <DialogFooter className="gap-2 sm:gap-0"><Button variant="ghost" onClick={onCancel}>Back</Button><Button disabled={busy || !lines.length} onClick={issue}>Issue and print</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Hotel > Receivables ──
export function HotelReceivables({ role }: { role: string }) {
  const { toast } = useToast();
  const { can } = useAccess();
  const edit = can("hotel_platform", "edit");
  const voider = ["admin", "accountant"].includes(role);
  const [d, setD] = useState<any>(null);
  const [st, setSt] = useState<any[]>([]);
  const [settle, setSettle] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    call("/hotel/platform-receivables").then(setD).catch((e: any) => toast({ title: "Could not load receivables", description: e.error, variant: "destructive" }));
    call("/hotel/platform-settlements").then(r => setSt(r.settlements)).catch(() => setSt([]));
  }, []);
  useEffect(() => { load(); }, [load]);

  const open = (g: any) => setSettle({ group: g, receivedAs: "full", bank: "nabil", day: nepalToday(), reference: "", amountReceived: "", overrideReason: "", ...USD0,
    lines: Object.fromEntries(g.lines.map((l: any) => [l.reservationId, { on: true, amount: String(l.owed), commission: "" }])) });
  const ticked = settle ? settle.group.lines.filter((l: any) => settle.lines[l.reservationId].on) : [];
  const bookingSum = ticked.reduce((t: number, l: any) => t + (Number(settle.lines[l.reservationId].amount) || 0), 0);
  const platform = settle && ["ota", "agency"].includes(settle.group.payerKind) && settle.group.channelId;
  const save = async () => {
    setBusy(true);
    try {
      const g = settle.group;
      const r = await call("/hotel/platform-settlements", "POST", { ...(g.channelId ? { channelId: g.channelId } : { payerName: g.payerName }), receivedAs: settle.receivedAs, bank: settle.bank, day: settle.day, reference: settle.reference,
        amountReceived: Number(settle.amountReceived), overrideReason: settle.overrideReason || undefined, ...usdBody(settle),
        lines: ticked.map((l: any) => ({ reservationId: l.reservationId, bookingAmount: Number(settle.lines[l.reservationId].amount), commission: settle.lines[l.reservationId].commission === "" ? undefined : Number(settle.lines[l.reservationId].commission) })) });
      toast({ title: `Settlement ${r.settlementNo} recorded`, description: "Print its voucher from the list below." }); setSettle(null); load();
    } catch (e: any) {
      toast({ title: "Not recorded", description: e.expected != null ? `${e.error} Check the amount received or the commission.` : e.error, variant: "destructive" });
    } finally { setBusy(false); }
  };
  const voidIt = async (s: any) => {
    const why = await askText({ title: `Void settlement ${s.settlementNo ?? `#${s.id}`}?`, body: `From ${s.payer}, ${rs(s.amountReceived)}. Its deducted commission is voided with it. Both stay in the list, marked void.`, label: "Reason", confirm: "Void settlement", danger: true, undoable: false });
    if (!why) return;
    try { await call(`/hotel/platform-settlements/${s.id}/void`, "POST", { reason: why }); toast({ title: "Settlement voided" }); load(); }
    catch (e: any) { toast({ title: "Not voided", description: e.error, variant: "destructive" }); }
  };

  if (!d) return <p className="text-sm text-muted-foreground py-6">Loading…</p>;
  return (
    <div className="space-y-3 mt-3">
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        <Card><CardContent className="p-3"><p className="text-sm text-muted-foreground">Owed to Sulimha</p><p className="text-lg font-semibold tabular-nums">{rs(d.total)}</p></CardContent></Card>
        <Card className={d.overdue > 0 ? "border-red-300" : ""}><CardContent className="p-3"><p className="text-sm text-muted-foreground">Overdue</p><p className={`text-lg font-semibold tabular-nums ${d.overdue > 0 ? "text-red-700 dark:text-red-400" : ""}`}>{rs(d.overdue)}</p></CardContent></Card>
      </div>
      {d.groups.length === 0 && <p className="text-sm text-muted-foreground">Nothing is owed by a platform or a payer.</p>}
      {d.groups.map((g: any) => (
        <Card key={g.key}><CardContent className="p-0">
          <div className="flex items-center justify-between gap-2 flex-wrap px-3 py-2 border-b">
            <div><p className="font-semibold">{g.payerName} <span className="text-xs font-normal text-muted-foreground">{PAYER_KIND[g.payerKind] ?? g.payerKind}</span></p>
              <p className="text-sm text-muted-foreground">Owes {rs(g.owed)}{g.overdue > 0 ? <span className="text-red-700 dark:text-red-400"> · overdue {rs(g.overdue)}</span> : ""}</p></div>
            {edit && <Button size="sm" onClick={() => open(g)}>Record settlement</Button>}
          </div>
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground"><tr className="text-left"><th className="px-3 py-1.5">Booking</th><th className="px-3 py-1.5">Guest</th><th className="px-3 py-1.5">Check-out</th><th className="px-3 py-1.5">Due</th><th className="px-3 py-1.5 text-right">Owed</th></tr></thead>
            <tbody className="divide-y">{g.lines.map((l: any) => (
              <tr key={l.reservationId} className={l.daysOverdue > 0 ? "bg-red-50/60 dark:bg-red-950/20" : ""}>
                <td className="px-3 py-1.5 whitespace-nowrap">#{l.reservationId}{l.bookingRef ? <span className="text-xs text-muted-foreground"> {l.bookingRef}</span> : l.channelId ? <Badge variant="outline" className="ml-1 text-[10px] text-amber-800 border-amber-300 dark:text-amber-300">no booking reference</Badge> : null}{l.onAccount && <span className="block text-xs text-red-700 dark:text-red-400">Unpaid at check-out</span>}</td>
                <td className="px-3 py-1.5">{l.guest}{l.room ? <span className="text-xs text-muted-foreground"> · {l.room}</span> : null}</td>
                <td className="px-3 py-1.5 whitespace-nowrap"><When day={l.departure} /></td>
                <td className={`px-3 py-1.5 whitespace-nowrap ${l.daysOverdue > 0 ? "text-red-700 dark:text-red-400 font-medium" : ""}`}><When day={l.dueDay} />{l.daysOverdue > 0 ? ` (${dayCount(l.daysOverdue)} late)` : ""}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{rs(l.owed)}{l.settled > 0 ? <span className="block text-xs text-muted-foreground">of {rs(l.deferred)}</span> : null}</td></tr>))}
            </tbody></table></div>
        </CardContent></Card>))}

      <Card><CardContent className="p-0">
        <p className="px-3 py-2 border-b text-xs font-semibold uppercase text-muted-foreground">Settlements, last 90 days</p>
        {st.length === 0 ? <p className="px-3 py-2 text-sm text-muted-foreground">None.</p> : <div className="overflow-x-auto"><table className="w-full text-sm"><tbody className="divide-y">{st.slice().reverse().map((s: any) => (
          <tr key={s.id} className={s.status === "void" ? "text-muted-foreground" : ""}>
            <td className="px-3 py-1.5 whitespace-nowrap"><When day={s.day} /></td>
            <td className="px-3 py-1.5">{s.settlementNo ?? `#${s.id}`} · {s.payer} · {BANK[s.bank] ?? s.bank}{s.receivedAs === "net" ? " · net of commission" : ""}{s.reference ? ` · ${s.reference}` : ""}
              {s.currency === "USD" && <span className="block text-xs">US$ {s.usdAmount} at Rs. {s.usdRate}{s.usdRateReason ? ` (typed: ${s.usdRateReason})` : " (NRB)"}{s.fxDifference ? ` · exchange difference ${rs(s.fxDifference)}` : ""}</span>}
              <span className="block text-xs text-muted-foreground">{s.lines.map((l: any) => `#${l.reservationId} ${rs(l.bookingAmount)}${l.commissionDeducted > 0 ? ` (commission ${rs(l.commissionDeducted)})` : ""}`).join(" · ")}</span>
              {s.status === "void" && <span className="block text-xs">void: {s.voidReason}</span>}</td>
            <td className={`px-3 py-1.5 text-right tabular-nums ${s.status === "void" ? "line-through" : ""}`}>{rs(s.amountReceived)}</td>
            <td className="px-3 py-1.5 text-right whitespace-nowrap space-x-2 text-xs">{edit && s.settlementNo && <button className="underline" onClick={() => printVoucher(`/hotel/platform-settlements/${s.id}/print`, role, toast)}>Print</button>}
              {voider && s.status === "active" && <button className="underline text-destructive" onClick={() => voidIt(s)}>Void</button>}</td></tr>))}
        </tbody></table></div>}
      </CardContent></Card>

      {settle && <Dialog open onOpenChange={o => !o && setSettle(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader><DialogTitle>Record settlement · {settle.group.payerName}</DialogTitle></DialogHeader>
          <div className="space-y-3 text-sm">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div className="space-y-1"><Label htmlFor="se-as">Received</Label><select id="se-as" className={SELECT} value={settle.receivedAs} onChange={e => setSettle({ ...settle, receivedAs: e.target.value })}>
                <option value="full">In full</option>{platform && <option value="net">Net of commission</option>}</select></div>
              <div className="space-y-1"><Label htmlFor="se-bank">Into</Label><select id="se-bank" className={SELECT} value={settle.bank} onChange={e => setSettle({ ...settle, bank: e.target.value })}><option value="nabil">Nabil</option><option value="hbl">HBL</option><option value="cash">Cash</option></select></div>
              <div className="space-y-1"><Label htmlFor="se-day">Day</Label><Input id="se-day" type="date" max={nepalToday()} value={settle.day} onChange={e => setSettle({ ...settle, day: e.target.value })} /></div>
              <div className="space-y-1"><Label htmlFor="se-ref">Reference</Label><Input id="se-ref" value={settle.reference} onChange={e => setSettle({ ...settle, reference: e.target.value })} placeholder="payout / statement no." /></div>
            </div>
            <table className="w-full text-sm"><thead className="text-xs text-muted-foreground"><tr className="text-left"><th className="py-1 w-8"><span className="sr-only">Covered</span></th><th>Booking</th><th className="text-right">Owed</th><th className="text-right">This payment</th>{platform && <th className="text-right">{settle.receivedAs === "net" ? "Commission deducted" : "Commission to bill"}</th>}</tr></thead>
              <tbody className="divide-y">{settle.group.lines.map((l: any) => { const x = settle.lines[l.reservationId]; const setX = (k: string, v: any) => setSettle({ ...settle, lines: { ...settle.lines, [l.reservationId]: { ...x, [k]: v } } }); return (
                <tr key={l.reservationId}>
                  <td className="py-1"><input type="checkbox" aria-label={`Include booking ${l.reservationId}`} checked={x.on} onChange={e => setX("on", e.target.checked)} /></td>
                  <td>#{l.reservationId} {l.guest}<span className="block text-xs text-muted-foreground">{l.bookingRef ?? ""}</span></td>
                  <td className="text-right tabular-nums">{rs(l.owed)}</td>
                  <td className="text-right"><Input aria-label={`Amount for booking ${l.reservationId}`} className="h-8 w-28 ml-auto text-right" type="number" min="0" step="0.01" disabled={!x.on} value={x.amount} onChange={e => setX("amount", e.target.value)} /></td>
                  {platform && <td className="text-right"><Input aria-label={`Commission for booking ${l.reservationId}`} className="h-8 w-28 ml-auto text-right" type="number" min="0" step="0.01" disabled={!x.on} value={x.commission} placeholder="platform %" onChange={e => setX("commission", e.target.value)} /></td>}
                </tr>); })}</tbody></table>
            {platform && <p className="text-sm text-muted-foreground">Leave the commission empty to use the platform's %. {settle.receivedAs === "full" ? "In full: the commission becomes an open line on Commissions, due on the 15th of the month after check-out." : "Net: the bank received the booking amounts less the commission; the commission is recorded as settled."} A booking whose commission is already recorded takes none again.</p>}
            <div className="grid grid-cols-2 gap-2 items-end">
              <UsdFields v={settle} set={setSettle} id="se" />
              {settle.currency !== "USD" && <div className="space-y-1"><Label htmlFor="se-amt">Amount received (Rs.) *</Label><Input id="se-amt" type="number" min="0" step="0.01" value={settle.amountReceived} placeholder={settle.receivedAs === "full" ? String(bookingSum) : ""} onChange={e => setSettle({ ...settle, amountReceived: e.target.value })} /></div>}
              <p className="text-sm text-muted-foreground">Ticked: {ticked.length} booking{ticked.length === 1 ? "" : "s"}, {rs(bookingSum)}{settle.receivedAs === "net" ? " before commission" : ""}.</p>
              {platform && <div className="space-y-1 col-span-2"><Label htmlFor="se-why">Reason, if a commission differs from the %</Label><Input id="se-why" value={settle.overrideReason} onChange={e => setSettle({ ...settle, overrideReason: e.target.value })} /></div>}
            </div>
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setSettle(null)}>Cancel</Button><Button disabled={busy || !ticked.length || (settle.currency === "USD" ? !(Number(settle.usdAmount) > 0) || (settle.usdRate !== "" && !settle.usdRateReason.trim()) : !(Number(settle.amountReceived) > 0))} onClick={save}>Record settlement</Button>
              <Why text={!busy && (!ticked.length ? "Tick at least one booking first." : "Type the amount received (and a reason for a rate other than NRB's) first.")} /></DialogFooter>
        </DialogContent>
      </Dialog>}
    </div>
  );
}

// ── Hotel > Commissions ──
export function HotelCommissions({ role }: { role: string }) {
  const { toast } = useToast();
  const { can } = useAccess();
  const edit = can("hotel_platform", "edit");
  const voider = ["admin", "accountant"].includes(role), addsCommission = useAccess().can("hotel_platform", "commission_manual"); // voids stay locked
  const [status, setStatus] = useState("open");
  const [d, setD] = useState<any>(null);
  const [pay, setPay] = useState<any>(null);
  const [add, setAdd] = useState<any>(null);
  const load = useCallback(() => call(`/hotel/commissions${status ? `?status=${status}` : ""}`).then(setD).catch((e: any) => toast({ title: "Could not load commissions", description: e.error, variant: "destructive" })), [status]);
  useEffect(() => { load(); }, [load]);
  const groups = useMemo(() => {
    const m = new Map<string, any>();
    for (const l of d?.lines ?? []) {
      const k = `${l.month}|${l.channel}`;
      const g = m.get(k) ?? { key: k, month: l.month, channel: l.channel, dueDay: l.dueDay, lines: [], total: 0, overdue: false };
      g.lines.push(l); if (l.status !== "void") g.total = Math.round((g.total + l.amount) * 100) / 100; if (l.overdue) g.overdue = true;
      m.set(k, g);
    }
    return [...m.values()];
  }, [d]);
  const run = async (fn: () => Promise<any>, ok: string) => { try { await fn(); toast({ title: ok }); setPay(null); setAdd(null); load(); } catch (e: any) { toast({ title: "Not done", description: e.error, variant: "destructive" }); } };

  if (!d) return <p className="text-sm text-muted-foreground py-6">Loading…</p>;
  return (
    <div className="space-y-3 mt-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 flex-1 min-w-[16rem]">
          <Card><CardContent className="p-3"><p className="text-sm text-muted-foreground">Open</p><p className="font-semibold tabular-nums">{rs(d.totals.open)}</p></CardContent></Card>
          <Card className={d.totals.overdue > 0 ? "border-red-300" : ""}><CardContent className="p-3"><p className="text-sm text-muted-foreground">Overdue</p><p className={`font-semibold tabular-nums ${d.totals.overdue > 0 ? "text-red-700 dark:text-red-400" : ""}`}>{rs(d.totals.overdue)}</p></CardContent></Card>
          <Card><CardContent className="p-3"><p className="text-sm text-muted-foreground">Paid or deducted</p><p className="font-semibold tabular-nums">{rs(d.totals.paid)}</p></CardContent></Card>
        </div>
        <div className="space-y-1"><Label htmlFor="co-st">Show</Label><select id="co-st" className={SELECT} value={status} onChange={e => setStatus(e.target.value)}><option value="open">Open</option><option value="paid">Paid</option><option value="void">Void</option><option value="">All</option></select></div>
        {addsCommission && <Button variant="outline" onClick={() => setAdd({ reservationId: "", amount: "", overrideReason: "" })}>Add commission</Button>}
      </div>
      <p className="text-sm text-muted-foreground">One line per booking, by check-out month ({d.basis === "bs" ? "BS" : "AD calendar"} month). A month's commission is due on the {d.dueDom}th of the next month.</p>
      {groups.length === 0 && <p className="text-sm text-muted-foreground">No commission lines{status ? ` (${status})` : ""}. A line appears when an OTA or agency booking is invoiced; try another filter above.</p>}
      {groups.map(g => (
        <Card key={g.key} className={g.overdue ? "border-red-300" : ""}><CardContent className="p-0">
          <div className="flex items-center justify-between gap-2 flex-wrap px-3 py-2 border-b">
            <p className="font-semibold">{monthLabel(g.month, d.basis)} · {g.channel}</p>
            <p className={`text-xs ${g.overdue ? "text-red-700 dark:text-red-400 font-medium" : "text-muted-foreground"}`}>Due <When day={g.dueDay} /> · {rs(g.total)}</p>
          </div>
          <div className="overflow-x-auto"><table className="w-full text-sm"><tbody className="divide-y">{g.lines.map((l: any) => (
            <tr key={l.id} className={l.status === "void" ? "text-muted-foreground" : l.overdue ? "bg-red-50/60 dark:bg-red-950/20" : ""}>
              <td className="px-3 py-1.5 whitespace-nowrap">#{l.reservationId}{l.bookingRef ? <span className="text-xs text-muted-foreground"> {l.bookingRef}</span> : null}</td>
              <td className="px-3 py-1.5">{l.guest}<span className="block text-xs text-muted-foreground">{l.mode === "deducted" ? "deducted from the payout" : "billed separately"}{l.pct != null ? ` · ${l.pct}%` : ""}{l.overrideReason ? ` · ${l.overrideReason}` : ""}</span></td>
              <td className={`px-3 py-1.5 text-right tabular-nums ${l.status === "void" ? "line-through" : ""}`}>{rs(l.amount)}</td>
              <td className="px-3 py-1.5 text-xs whitespace-nowrap">{l.status === "paid" ? <><Badge variant="secondary">{l.mode === "deducted" ? "Deducted" : "Paid"} {l.paidDay ? bsDay(l.paidDay) : ""}{l.paidBank ? ` · ${BANK[l.paidBank]}` : ""}</Badge>{l.paymentNo && <span className="block">{l.paymentNo}{l.paidCurrency === "USD" ? ` · US$ ${l.paidUsdAmount} at ${l.paidUsdRate}` : ""}{l.paidFxDifference ? ` · exch. diff. ${rs(l.paidFxDifference)}` : ""}</span>}</> : l.status === "void" ? `void: ${l.voidReason ?? ""}` : l.overdue ? <span className="text-red-700 dark:text-red-400 font-medium">{dayCount(l.daysOverdue)} overdue</span> : "Open"}</td>
              <td className="px-3 py-1.5 text-right whitespace-nowrap space-x-2 text-xs">
                {edit && l.status === "open" && <Button size="sm" className="h-7" onClick={() => setPay({ id: l.id, what: `#${l.reservationId} ${l.channel} ${rs(l.amount)}`, bank: "nabil", day: nepalToday(), reference: "", ...USD0 })}>Mark paid</Button>}
                {edit && l.paymentNo && <button className="underline" onClick={() => printVoucher(`/hotel/commissions/${l.id}/print`, role, toast)}>Print</button>}
                {voider && l.status !== "void" && !(l.mode === "deducted" && l.settlementId) && <button className="underline text-destructive" onClick={async () => { const why = await askText({ title: `Void the commission of booking #${l.reservationId}?`, body: "It stays in the list, marked void.", label: "Reason", confirm: "Void commission", danger: true, undoable: false }); if (why) run(() => call(`/hotel/commissions/${l.id}/void`, "POST", { reason: why }), "Commission voided"); }}>Void</button>}</td></tr>))}
          </tbody></table></div>
        </CardContent></Card>))}

      {pay && <Dialog open onOpenChange={o => !o && setPay(null)}><DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Mark commission paid · {pay.what}</DialogTitle></DialogHeader>
        <div className="space-y-3 text-sm">
          <div className="space-y-1"><Label htmlFor="cp-bank">Paid from</Label><select id="cp-bank" className={SELECT} value={pay.bank} onChange={e => setPay({ ...pay, bank: e.target.value })}>{Object.entries(BANK).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          <div className="space-y-1"><Label htmlFor="cp-day">Day</Label><Input id="cp-day" type="date" max={nepalToday()} value={pay.day} onChange={e => setPay({ ...pay, day: e.target.value })} /></div>
          <UsdFields v={pay} set={setPay} id="cp" />
          <div className="space-y-1"><Label htmlFor="cp-ref">Reference{pay.bank === "third_party" ? " * (who paid, and the commission invoice no.)" : ""}</Label><Input id="cp-ref" value={pay.reference} onChange={e => setPay({ ...pay, reference: e.target.value })} /></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setPay(null)}>Cancel</Button><Button disabled={(pay.bank === "third_party" && !pay.reference.trim()) || (pay.currency === "USD" && (!(Number(pay.usdAmount) > 0) || (pay.usdRate !== "" && !pay.usdRateReason.trim())))} onClick={() => run(() => call(`/hotel/commissions/${pay.id}/pay`, "POST", { bank: pay.bank, day: pay.day, reference: pay.reference, ...usdBody(pay) }), "Commission marked paid")}>Mark paid</Button>
              <Why text={pay.bank === "third_party" && !pay.reference.trim() ? "Type the card or payment reference first." : pay.currency === "USD" && (!(Number(pay.usdAmount) > 0) ? "Type the USD amount first." : pay.usdRate !== "" && !pay.usdRateReason.trim() && "Type the reason for a rate other than NRB's first.")} /></DialogFooter>
      </DialogContent></Dialog>}

      {add && <Dialog open onOpenChange={o => !o && setAdd(null)}><DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Add commission by hand</DialogTitle></DialogHeader>
        <div className="space-y-3 text-sm">
          <p className="text-sm text-muted-foreground">For a platform with no % set, or after voiding a line. One line per booking.</p>
          <div className="space-y-1"><Label htmlFor="ca-res">Booking number</Label><Input id="ca-res" type="number" min="1" value={add.reservationId} onChange={e => setAdd({ ...add, reservationId: e.target.value })} /></div>
          <div className="space-y-1"><Label htmlFor="ca-amt">Commission (Rs.)</Label><Input id="ca-amt" type="number" min="0" step="0.01" value={add.amount} onChange={e => setAdd({ ...add, amount: e.target.value })} /></div>
          <div className="space-y-1"><Label htmlFor="ca-why">Reason *</Label><Input id="ca-why" value={add.overrideReason} onChange={e => setAdd({ ...add, overrideReason: e.target.value })} placeholder="e.g. the platform's commission invoice no." /></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setAdd(null)}>Cancel</Button><Button disabled={!(Number(add.reservationId) > 0) || !(Number(add.amount) > 0) || !add.overrideReason.trim()} onClick={() => run(() => call("/hotel/commissions", "POST", { reservationId: Number(add.reservationId), amount: Number(add.amount), overrideReason: add.overrideReason }), "Commission added")}>Add</Button>
              <Why text={!(Number(add.reservationId) > 0) ? "Type the booking number first." : !(Number(add.amount) > 0) ? "Type the amount first." : !add.overrideReason.trim() && "Type the reason first."} /></DialogFooter>
      </DialogContent></Dialog>}
    </div>
  );
}

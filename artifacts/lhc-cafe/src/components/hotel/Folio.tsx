// Bills (owner, 2026-12-13): the one panel for a stay's bills, opened from a booking in Rooms, Calendar and Reservations.
// On top: the Room bill, the Extras bill and the café bills charged to the room (LHC's, never on Sulimha's invoice), each
// with its number and state, Issue, Print or Reprint, "Print all" (one document after another, each logged as before) and
// the Guest statement (not a tax invoice); one primary button follows the stay (Add extras > Issue room bill > Issue extras
// bill > Take payment > Check out) and says what blocks check-out. Below: nights, charges and payments.
// Step 10 H2a (spec v3, 6.3): a booking's Sulimha folio. Nights and charges, café extras (shown only: paid at the café),
// deposits and payments, invoices (SD- / SD-TI-) and credit notes, the balance, and check-out. Prints open as A4 PDFs; the
// first print is the original, a reprint is the admin's. The server enforces every rule; the buttons only follow the roles.
import { Why } from "@/components/ui/why";
import { askConfirm, askReason, askReprint, askText } from "@/components/ui/ask";
import { useState, useEffect, useCallback, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { newRequestId } from "@/lib/requestId";
import { useToast } from "@/hooks/use-toast";
import { useAccess } from "@/lib/access";
import { PayBadge, BalanceDueDialog, BALANCE_DUE, ExtrasInvoiceDialog, EXTRAS_FIRST } from "@/components/hotel/PlatformMoney";
import { bsDay, dayCount, nepalDay } from "@/lib/bsDate";
import { printCafeReprint } from "@/lib/cafeReprint";
import { useLocation } from "wouter";
import { StatusPill, stayStatus } from "@/components/hotel/Status";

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

type Doc = { label: string; reprint: boolean; run: (reason: string | null) => Promise<boolean> };
const addDay = (d: string) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); };
const later = (id: string) => setTimeout(() => document.getElementById(id)?.scrollIntoView({ block: "center", behavior: "smooth" }), 50); // the form opened below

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
  const [queue, setQueue] = useState<{ docs: Doc[]; at: number; reason: string | null; skipped: string[] } | null>(null); // Print all
  const [, navigate] = useLocation();
  const { can } = useAccess(); // page access: the grid's areas and actions; credit notes, voids and reprints stay locked
  const money = can("hotel_money", "edit");
  const adjust = can("hotel_money", "hotel_discount"), mayLate = can("hotel_money", "late_charge"); // Build 11: Hotel actions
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
      if (role !== "admin") { toast({ title: "Already printed", description: `Only the admin can reprint ${what} (as a Copy of Original).`, variant: "destructive" }); return; }
      reason = await askReprint(what);
      if (!reason) return;
    }
    try { await openPdf(path, { reason }); await load(); }
    catch (e: any) { toast({ title: "Not printed", description: e.error, variant: "destructive" }); }
  };
  // a café bill charged to the room: the original printed at the café; a reprint is the admin's, logged in bill_print_logs
  // and printed exactly as the Order log reprints it
  const cafeReprint = async (c: any, given?: string | null) => {
    const reason = given ?? await askReprint(`café bill ${c.invoiceNumber}`);
    if (!reason?.trim()) return false;
    try {
      const log = await call(`/orders/${c.orderId}/print-log`, "POST", { billType: "pan", reason: reason.trim() });
      const order = (await call(`/orders?date=${nepalDay(new Date(c.at))}`)).find((o: any) => o.id === c.orderId);
      if (!order) throw { error: "The café bill could not be loaded." };
      printCafeReprint(order, log.copyNo, "pan"); await load(); return true;
    } catch (e: any) { toast({ title: "Not printed", description: e.error, variant: "destructive" }); return false; }
  };
  const statement = () => openPdf(`/hotel/reservations/${id}/statement`, {}).catch((e: any) => toast({ title: "Not printed", description: e.error, variant: "destructive" }));
  // Print all: the issued bills in order (room, extras, café), one print window per click so no popup is blocked; each is its
  // own document with its own number and print-log line. An already printed bill is reprinted by the admin only (one reason).
  const printAll = async () => {
    const docs: Doc[] = [], skipped: string[] = [];
    for (const i of [...rooms, ...extrasBills]) {
      if (i.prints && role !== "admin") { skipped.push(i.invoiceNo); continue; }
      docs.push({ label: `${i.extras ? "Extras bill" : "Room bill"} ${i.invoiceNo}`, reprint: i.prints > 0, run: (reason) => openPdf(`/hotel/invoices/${i.id}/print`, { reason: i.prints ? reason : null }).then(() => true) });
    }
    for (const c of cafe.filter((c: any) => c.paid && c.invoiceNumber)) {
      if (role !== "admin") { skipped.push(c.invoiceNumber); continue; }
      docs.push({ label: `Café bill ${c.invoiceNumber}`, reprint: true, run: (reason) => cafeReprint(c, reason) });
    }
    if (!docs.length) { toast({ title: "Nothing to print", description: skipped.length ? `Already printed: ${skipped.join(", ")}. A reprint is the admin's.` : "No bill is issued yet." }); return; }
    let reason: string | null = null;
    if (docs.some(d => d.reprint)) { reason = await askText({ title: "Reprint some bills?", body: "Some of these bills were printed before and print as a Copy of Original. Each reprint is logged.", label: "Reason for the reprints", confirm: "Print all" }); if (!reason) return; }
    setQueue({ docs, at: 0, reason, skipped });
  };
  const printNext = async () => {
    if (!queue) return;
    const d = queue.docs[queue.at];
    try { await d.run(queue.reason); } catch (e: any) { toast({ title: `${d.label} not printed`, description: e.error, variant: "destructive" }); }
    await load();
    if (queue.at + 1 >= queue.docs.length) { setQueue(null); toast({ title: "Print all done", description: queue.skipped.length ? `Not reprinted (the admin's): ${queue.skipped.join(", ")}` : undefined }); }
    else setQueue({ ...queue, at: queue.at + 1 });
  };
  const close = async (body: Record<string, unknown>) => {
    try { await call(`/stays/${f.stayId}/close`, "POST", body); toast({ title: "Checked out" }); setLeave(null); await load(); onChanged(); }
    catch (e: any) {
      // owner, 2026-12-08: no one checks out with a balance; pay it, or the admin records who owes it
      if (BALANCE_DUE.test(e.error ?? "")) { setLeave(e.error); return; }
      if (EXTRAS_FIRST.test(e.error ?? "")) { setExtrasAsk({ retry: body }); return; } // owner, 2026-12-11: invoice them, then check out
      if (role === "admin" && !body.reason && /Give a reason/.test(e.error ?? "")) { const why = await askReason(e.error, "Check out"); if (why) return close({ ...body, reason: why }); return; }
      toast({ title: "Not checked out", description: e.error, variant: "destructive" });
    }
  };
  const checkOut = async () => {
    if (!f.stayId) return;
    if (!(await askConfirm({ title: `Check out ${f.guestName}?`, body: `Room ${f.room} becomes Dirty.`, confirm: "Check out" }))) return;
    await close({ reason: null });
  };
  const openCredit = async (invoiceId: number) => {
    try { const inv = await call(`/hotel/invoices/${invoiceId}`); setCredit({ ...inv, requestId: newRequestId(), amounts: Object.fromEntries(inv.lines.map((l: any) => [l.id, ""])), reason: "" }); setMode("credit"); }
    catch (e: any) { toast({ title: "Could not load the invoice", description: e.error, variant: "destructive" }); }
  };

  if (!f) return null;
  const live = ["confirmed", "checked_in", "checked_out"].includes(f.status);
  const late = f.status === "checked_out"; // owner, 2026-12-11: after check-out only the admin adds a charge, with a reason
  const set = (k: string, v: any) => setForm((x: any) => ({ ...x, [k]: v }));
  const ota = f.channelKind === "ota", agency = f.channelKind === "agency";
  const payModes = MODES.filter(([m]) => (m !== "ota_collect" || ota) && (m !== "agency_credit" || agency));
  const vatOn = f.vatOn ?? (f.settings?.vatEnabled && f.settings?.vatStartDate && f.settings.vatStartDate <= new Date(Date.now() + 345 * 60000).toISOString().slice(0, 10)); // the server's day, as the invoice uses
  const rooms = f.invoices.filter((i: any) => !i.extras), extrasBills = f.invoices.filter((i: any) => i.extras), cafe: any[] = f.cafeExtras ?? [];
  const cafeOwed = cafe.reduce((t, c) => t + (c.outstanding > 0.004 ? c.outstanding : 0), 0);
  const startPay = (amount: number) => { setForm({ requestId: newRequestId(), kind: f.status === "confirmed" ? "deposit" : "payment", mode: "cash", bank: "", amount: amount > 0 ? String(amount) : "", reference: "" }); setMode("pay"); later("fo-pa"); };
  // what stops check-out, in the order the desk fixes it, each with the button that fixes it (the server still decides)
  const blockers: { text: string; fix?: { label: string; run: () => void } }[] = [];
  if (f.unpriced > 0) blockers.push({ text: `${f.unpriced} night${f.unpriced === 1 ? " has" : "s have"} no rate`, fix: desk ? { label: "Set rate", run: () => { setForm({ rate: "", includesVat: true }); setMode("rate"); later("fo-rate"); } } : undefined });
  if (f.pendingNights > 0) blockers.push({ text: "the room bill is not issued", fix: money ? { label: "Issue room bill", run: () => { setForm({ buyerName: f.guestName ?? "", buyerPan: "", buyerAddress: "" }); setMode("invoice"); later("fo-bn"); } } : undefined });
  if (f.pendingExtras > 0) blockers.push({ text: "the extras bill is not issued", fix: money ? { label: "Issue extras bill", run: () => setExtrasAsk({}) } : undefined });
  if (f.due > 0.004) blockers.push({ text: `${rs(f.due)} is still to pay to Sulimha`, fix: money ? { label: "Take payment", run: () => startPay(f.due) } : undefined });
  if (cafeOwed > 0.004) blockers.push({ text: `${rs(cafeOwed)} on café bills is still to pay at the café`, fix: f.stayId ? { label: "Pay café bills", run: () => navigate(`/stays/${f.stayId}?from=rooms`) } : undefined });
  const lastNight = f.nights.length ? f.nights[f.nights.length - 1].night : null;
  const staying = f.status === "checked_in" && lastNight && f.today && f.today <= lastNight; // a booked night is still today or to come (check-out is the morning after the last night)
  const primary: { label: string; run: () => void } | null =
    f.status === "confirmed" ? (desk && onCheckIn ? { label: "Check in", run: async () => { if (await onCheckIn(f.reservationId)) { await load(); onChanged(); } } } : null)
    : f.status === "checked_in" ? (staying ? (money ? { label: "Add extras", run: () => { setForm({ chargeItemId: "", description: "", unitAmount: "", quantity: "1", includesVat: false }); setMode("charge"); later("fo-item"); } } : null)
      : blockers[0] ? blockers[0].fix ?? null : desk && f.stayId ? { label: "Check out", run: checkOut } : null)
    : late && f.due > 0.004 && money ? { label: "Take payment", run: () => startPay(f.due) } : null;
  const state = (i: any) => i.open <= 0.004 ? "Credited" : i.unpaid <= 0.004 ? "Issued · paid" : i.unpaid < i.open - 0.004 ? `Issued · part paid (${rs(i.unpaid)} to pay)` : "Issued · unpaid";
  const billRow = (label: string, i: any) => <tr key={i.id}><td className="py-1.5 pr-2"><span className="font-medium">{label}</span><span className="block text-xs text-muted-foreground">{i.kind === "tax_invoice" ? "Tax invoice " : "Invoice "}{i.invoiceNo} · {i.invoiceDate}</span></td>
    <td className="text-right tabular-nums">{rs(i.total)}{i.credited ? <span className="block text-xs text-muted-foreground">credited {rs(i.credited)}</span> : null}</td>
    <td className="pl-2 text-xs">{state(i)}</td>
    <td className="text-right pl-2 whitespace-nowrap text-xs">{(money || role === "admin") && (i.prints === 0 || role === "admin") && <button className="underline inline-flex min-h-10 items-center px-1.5" onClick={() => print(`/hotel/invoices/${i.id}/print`, i.prints, i.invoiceNo)}>{i.prints ? "Reprint" : "Print"}</button>}
      {canCredit && i.open > 0.004 && <><button className="underline inline-flex min-h-10 items-center px-1.5 disabled:no-underline disabled:text-muted-foreground" disabled={i.test} onClick={() => openCredit(i.id)}>Credit note</button><Why text={i.test && "Test invoice: no credit note"} className="whitespace-normal" /></>}</td></tr>;
  const notIssued = (label: string, what: string, issue?: () => void) => <tr key={label}><td className="py-1.5 pr-2"><span className="font-medium">{label}</span><span className="block text-xs text-muted-foreground">{what}</span></td><td /><td className="pl-2 text-xs">Not issued</td>
    <td className="text-right pl-2 text-xs">{issue && money && live && <button className="underline inline-flex min-h-10 items-center px-1.5" onClick={issue}>Issue</button>}</td></tr>;

  return (
    <Dialog open onOpenChange={o => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader><DialogTitle>Bills · {f.guestName} · room {f.room} <span className="text-sm font-normal text-muted-foreground">booking #{f.reservationId}</span></DialogTitle></DialogHeader>
        <div className="space-y-4 text-sm">
          <div className="flex flex-wrap gap-2 items-center">
            <StatusPill s={stayStatus({ status: f.status, arrival: f.nights[0]?.night, departure: lastNight ? addDay(lastNight) : undefined }, f.today ?? "")} />
            <PayBadge s={f.payState} />
            {f.channelName && <span className="text-muted-foreground">{f.channelName}{f.collectModel === "ota_collects" ? " · the OTA collects" : ""}</span>}
            <span className="text-muted-foreground">Sulimha {vatOn ? "charges VAT (SD-TI- tax invoices)" : "is not charging VAT yet (SD- invoices)"}</span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {[["Invoiced, open", f.invoiced], ["Not invoiced yet", f.pending], ["Paid", f.paid], ["Balance", f.balance]].map(([l, v], i) => (
              <div key={String(l)} className={`rounded-md border p-2 ${i === 3 && Number(v) > 0.004 ? "border-amber-400 bg-amber-50" : ""}`}>
                <p className="text-sm text-muted-foreground">{l}</p><p className={`tabular-nums ${i === 3 ? "text-base font-semibold" : "font-medium"}`}>{rs(Number(v))}</p></div>))}
          </div>
          {f.status === "checked_in" && blockers.length > 0 && <div className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs" role="status">
            <p className="font-medium">Before check-out: {blockers.map(b => b.text).join("; ")}.</p>
            <div className="mt-1 flex flex-wrap gap-1.5">{blockers.filter(b => b.fix).map(b => <Button key={b.fix!.label} size="sm" variant="outline" className="h-10 sm:h-8" onClick={b.fix!.run}>{b.fix!.label}</Button>)}</div>
          </div>}
          {late && f.due > 0.004 && f.pendingCount === 0 && <p className="text-xs text-amber-800">The guest has checked out and owes {rs(f.due)}. <button className="underline inline-flex min-h-10 items-center px-1.5" onClick={() => setLeave(`The guest owes Rs. ${f.due.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} on the invoices.`)}>Take the payment or record who owes it</button></p>}
          {f.vatOn && f.pendingExtras > 0 && <p className="text-sm text-muted-foreground">13% VAT will be added when you invoice the extras (you can choose 'already included' there).</p>}
          {f.usdEstimate && f.pending > 0 && <p className="text-sm text-muted-foreground">USD nights not invoiced yet are shown at Rs. {f.usdEstimate.sell} (NRB selling, {f.usdEstimate.day}): an estimate until invoiced.</p>}
          {(f.owedBy ?? []).map((o: any) => <p key={o.payerName} className={`text-xs ${o.daysOverdue > 0 ? "text-red-700" : ""}`}>
            {o.owed > 0.004 ? <>{o.payerName} owes Sulimha {rs(o.owed)}{o.settled > 0 ? ` (of ${rs(o.deferred)}; ${rs(o.settled)} settled)` : ""}, due {bsDay(o.dueDay)}{o.daysOverdue > 0 ? `, ${dayCount(o.daysOverdue)} late` : ""}.</> : <>{o.payerName} has settled its {rs(o.deferred)}.</>}</p>)}
          {f.held > 0 && ["cancelled", "no_show"].includes(f.status) && <p className="text-xs text-amber-800">Deposit held: {rs(f.held)}. A supervisor or the admin refunds it or keeps it, with a reason.</p>}
          {f.unpriced > 0 && <p className="text-xs text-amber-800">{f.unpriced} night{f.unpriced === 1 ? " has" : "s have"} no rate: set the rate before invoicing.</p>}

          <Block title="Bills" right={<div className="flex flex-wrap gap-1.5">
            <Button size="sm" variant="outline" className="h-10 sm:h-8" onClick={printAll}>Print all</Button>
            {money && <Button size="sm" variant="outline" className="h-10 sm:h-8" onClick={statement}>Guest statement</Button>}
          </div>}>
            {queue && <div className="rounded-md border border-primary/40 p-3 space-y-2 text-sm" role="status" aria-live="polite">
              <p className="font-medium">Print all: {queue.at + 1} of {queue.docs.length} · {queue.docs[queue.at].label}{queue.docs[queue.at].reprint ? " (copy)" : ""}</p>
              <p className="text-sm text-muted-foreground">Each bill opens in its own print window, one after another; every print is logged on its own bill.</p>
              <div className="flex gap-2"><Button size="sm" onClick={printNext}>Print {queue.docs[queue.at].label}</Button><Button size="sm" variant="outline" onClick={() => setQueue(null)}>Stop</Button></div>
            </div>}
            <table className="w-full text-sm"><tbody className="divide-y">
              {rooms.map((i: any) => billRow("Room bill", i))}
              {f.pendingNights > 0 && notIssued(rooms.length ? "Room bill (more nights)" : "Room bill", `${f.pendingNights} night${f.pendingNights === 1 ? "" : "s"} not billed yet`, () => { setForm({ buyerName: f.guestName ?? "", buyerPan: "", buyerAddress: "" }); setMode(mode === "invoice" ? "" : "invoice"); })}
              {extrasBills.map((i: any) => billRow("Extras bill", i))}
              {f.pendingExtras > 0 && notIssued(extrasBills.length ? "Extras bill (more extras)" : "Extras bill", `${f.pendingExtras} extra${f.pendingExtras === 1 ? "" : "s"} not billed yet`, () => setExtrasAsk({}))}
              {!rooms.length && !f.pendingNights && !extrasBills.length && !f.pendingExtras && <tr><td className="py-1.5 text-xs text-muted-foreground" colSpan={4}>No room or extras bill yet.</td></tr>}
              {cafe.map((c: any) => <tr key={`c${c.orderId}`}><td className="py-1.5 pr-2"><span className="font-medium">Café bill</span><span className="block text-xs text-muted-foreground">{c.invoiceNumber ? `Invoice ${c.invoiceNumber}` : `Order ${c.orderId}`} · LHC, paid at the café</span></td>
                <td className="text-right tabular-nums">{rs(c.total)}</td>
                <td className="pl-2 text-xs">{!c.paid ? "Not issued (open at the café)" : c.outstanding > 0.004 ? `Issued · unpaid (${rs(c.outstanding)})` : "Issued · paid"}</td>
                <td className="text-right pl-2 text-xs whitespace-nowrap">{c.paid && c.invoiceNumber && role === "admin" && <button className="underline inline-flex min-h-10 items-center px-1.5" onClick={() => cafeReprint(c)}>Reprint</button>}</td></tr>)}
            </tbody></table>
            {cafe.length > 0 && role !== "admin" && <p className="text-sm text-muted-foreground">A café bill is printed at the café; only the admin reprints it.</p>}
            {mode === "invoice" && <div className="rounded-md border p-2 grid grid-cols-2 gap-2">
              <div className="space-y-1 col-span-2"><Label htmlFor="fo-bn">Buyer (as printed)</Label><Input id="fo-bn" value={form.buyerName} onChange={e => set("buyerName", e.target.value)} /></div>
              <div className="space-y-1"><Label htmlFor="fo-bp">Buyer's PAN (optional)</Label><Input id="fo-bp" inputMode="numeric" value={form.buyerPan} onChange={e => set("buyerPan", e.target.value)} /></div>
              <div className="space-y-1"><Label htmlFor="fo-ba">Buyer's address (optional)</Label><Input id="fo-ba" value={form.buyerAddress} onChange={e => set("buyerAddress", e.target.value)} /></div>
              <p className="col-span-2 text-xs text-muted-foreground">Invoices {f.pendingNights} room night{f.pendingNights === 1 ? "" : "s"} (VAT inside), dated today; the charges go on their own invoice (the Extras bill). An invoice is never edited: a mistake is corrected by a credit note.{(ota || agency) ? " The invoice names the guest; the platform's share is taken as a payment (OTA collect / agency credit)." : ""}</p>
              <Button size="sm" className="col-span-2" disabled={busy || !form.buyerName?.trim()} onClick={async () => { const inv = await act(() => call(`/hotel/reservations/${id}/invoice`, "POST", form), "Invoice issued"); if (inv) print(`/hotel/invoices/${inv.id}/print`, 0, inv.invoiceNo); }}>Issue and print</Button>
              <Why text={!busy && !form.buyerName?.trim() && "Type the buyer's name first."} />
            </div>}
            {f.creditNotes.length > 0 && <ul className="text-xs space-y-0.5">{f.creditNotes.map((n: any) => <li key={n.id}>{n.noteNo} · {n.noteDate} · {rs(n.total)} · {n.reason} · <button className="underline inline-flex min-h-10 items-center px-1.5" onClick={() => print(`/hotel/credit-notes/${n.id}/print`, n.prints, n.noteNo)}>{n.prints ? "Reprint" : "Print"}</button></li>)}</ul>}
            {mode === "credit" && credit && <div className="rounded-md border p-2 space-y-2">
              <p className="text-xs font-semibold">Credit note against {credit.invoiceNo}: the amount to credit on each line (with VAT)</p>
              {credit.lines.filter((l: any) => l.left > 0.004 && l.amount > 0).map((l: any) => <div key={l.id} className="grid grid-cols-3 gap-2 items-center">
                <span className="col-span-2 text-xs">{l.description} <span className="text-muted-foreground">(left {rs(l.left)})</span></span>
                <Input aria-label={`Credit on ${l.description}`} type="number" min="0" step="0.01" className="h-8" value={credit.amounts[l.id]} onChange={e => setCredit({ ...credit, amounts: { ...credit.amounts, [l.id]: e.target.value } })} /></div>)}
              <div className="space-y-1"><Label htmlFor="fo-cr">Reason *</Label><Input id="fo-cr" value={credit.reason} onChange={e => setCredit({ ...credit, reason: e.target.value })} /></div>
              <div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => setCredit({ ...credit, amounts: Object.fromEntries(credit.lines.map((l: any) => [l.id, l.left > 0.004 && l.amount > 0 ? String(l.left) : ""])) })}>Everything left</Button>
                <Button size="sm" disabled={busy || !credit.reason.trim() || !Object.values(credit.amounts).some((v: any) => Number(v) > 0)} onClick={() => act(() => call(`/hotel/invoices/${credit.id}/credit-notes`, "POST", { requestId: credit.requestId, reason: credit.reason, lines: Object.entries(credit.amounts).filter(([, v]: any) => Number(v) > 0).map(([k, v]: any) => ({ lineId: Number(k), amount: Number(v) })) }), "Credit note issued")}>Issue credit note</Button>
              <Why text={!busy && (!Object.values(credit.amounts).some((v: any) => Number(v) > 0) ? "Type an amount on at least one line first." : !credit.reason.trim() && "Type the reason first.")} /></div>
              <p className="text-sm text-muted-foreground">A fully credited night goes back on the booking to be billed again (at the right rate), or released by changing the dates.</p>
            </div>}
          </Block>

          <Block title={`Nights (${f.nights.length})`} right={desk && live && f.nights.some((n: any) => !n.invoiced) ? <Button size="sm" variant="outline" className="h-10 sm:h-8" onClick={() => { setForm({ rate: "", includesVat: true }); setMode(mode === "rate" ? "" : "rate"); }}>Set rate</Button> : undefined}>
            {mode === "rate" && <div className="rounded-md border p-2 grid grid-cols-3 gap-2 items-end">
              <div className="space-y-1"><Label htmlFor="fo-rate">Rate per night ({f.currency})</Label><Input id="fo-rate" type="number" min="0" step="0.01" value={form.rate} onChange={e => set("rate", e.target.value)} /></div>
              <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={form.includesVat} onChange={e => set("includesVat", e.target.checked)} /> Includes VAT</label>
              <Button size="sm" disabled={busy || !(Number(form.rate) > 0)} onClick={() => act(() => call(`/hotel/reservations/${id}/rate`, "POST", { rate: Number(form.rate), includesVat: form.includesVat }), "Rate set")}>Save rate</Button>
              <Why text={!busy && !(Number(form.rate) > 0) && "Type the rate first."} />
              <p className="col-span-3 text-xs text-muted-foreground">Every night not invoiced yet gets this rate. On a direct or walk-in booking, a rate that differs from the rate table needs the admin.</p>
            </div>}
            <div className="flex flex-wrap gap-1">{f.nights.map((n: any) => <span key={n.night} className={`rounded border px-1.5 py-0.5 text-xs tabular-nums ${n.invoiced ? "bg-muted" : ""}`}>{n.night.slice(5)} · {n.rate == null ? <span className="text-amber-700">no rate</span> : `${n.currency === "USD" ? "US$" : "Rs."} ${n.rate}`}{n.invoiced ? " ✓" : ""}</span>)}</div>
            {f.nights.length > 0 && <p className="text-sm text-muted-foreground">✓ = invoiced. Nights from today are released at check-out.</p>}
          </Block>

          <Block title="Charges" right={money && live && (!late || mayLate) ? <div className="flex gap-1.5">
            <Button size="sm" variant="outline" className="h-10 sm:h-8" onClick={() => { setForm({ chargeItemId: "", description: "", unitAmount: "", quantity: "1", includesVat: false }); setMode(mode === "charge" ? "" : "charge"); }}>Add charge</Button>
            {adjust && <Button size="sm" variant="outline" className="h-10 sm:h-8" onClick={() => { setForm({ description: "Discount", unitAmount: "", reason: "" }); setMode(mode === "discount" ? "" : "discount"); }}>Discount</Button>}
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
              <Button size="sm" className="col-span-2" disabled={busy || !form.description?.trim() || !(Number(form.unitAmount) > 0) || (late && !form.reason?.trim())} onClick={() => act(() => call(`/hotel/reservations/${id}/folio-lines`, "POST", { ...form, chargeItemId: form.chargeItemId ? Number(form.chargeItemId) : undefined, unitAmount: Number(form.unitAmount), quantity: Number(form.quantity) }), "Charge added")}>Save charge</Button>
              <Why text={!busy && (!form.description?.trim() ? "Type what the charge is for first." : !(Number(form.unitAmount) > 0) ? "Type the amount first." : late && !form.reason?.trim() && "Type the reason first.")} />
            </div>}
            {mode === "discount" && <div className="rounded-md border p-2 grid grid-cols-2 gap-2">
              <div className="space-y-1"><Label htmlFor="fo-dd">Description</Label><Input id="fo-dd" value={form.description} onChange={e => set("description", e.target.value)} /></div>
              <div className="space-y-1"><Label htmlFor="fo-da">Amount off (Rs.)</Label><Input id="fo-da" type="number" min="0" step="0.01" value={form.unitAmount} onChange={e => set("unitAmount", e.target.value)} /></div>
              <div className="space-y-1 col-span-2"><Label htmlFor="fo-dr">Reason *</Label><Input id="fo-dr" value={form.reason} onChange={e => set("reason", e.target.value)} /></div>
              <Button size="sm" className="col-span-2" disabled={busy || !(Number(form.unitAmount) > 0) || !form.reason?.trim()} onClick={() => act(() => call(`/hotel/reservations/${id}/folio-lines`, "POST", { kind: "discount", description: form.description, unitAmount: Number(form.unitAmount), reason: form.reason }), "Discount added")}>Add discount</Button>
              <Why text={!busy && (!(Number(form.unitAmount) > 0) ? "Type the amount first." : !form.reason?.trim() && "Type the reason first.")} />
            </div>}
            {f.lines.length === 0 ? <p className="text-sm text-muted-foreground">No charges yet. Extras such as laundry or a shuttle are added with Add charge.</p> : <table className="w-full text-sm"><tbody className="divide-y">{f.lines.map((l: any) => (
              <tr key={l.id} className={l.reversed || l.reversesId ? "text-muted-foreground" : ""}><td className="py-1 pr-2 whitespace-nowrap text-xs">{l.day}</td><td>{l.description}{l.quantity !== 1 ? ` × ${l.quantity}` : ""}{l.reason ? <span className="block text-xs text-muted-foreground">{l.reason}</span> : null}</td>
                <td className="text-right tabular-nums">{rs(l.amount)}{l.includesVat === false ? <span className="text-xs text-muted-foreground"> + VAT</span> : null}</td><td className="text-xs text-right pl-2 whitespace-nowrap">{l.invoiced ? "invoiced" : l.reversed ? "reversed" : l.reversesId ? "" : adjust ? <button className="underline inline-flex min-h-10 items-center px-1.5" onClick={async () => { const why = await askText({ title: `Reverse "${l.description}"?`, body: "The charge stays in the list with a reversing line, so it no longer counts.", label: "Reason", confirm: "Reverse charge", danger: true, undoable: false }); if (why) act(() => call(`/hotel/folio-lines/${l.id}/reverse`, "POST", { reason: why }), "Charge reversed"); }}>Reverse</button> : ""}</td></tr>))}
            </tbody></table>}
          </Block>

          <Block title="Deposits and payments" right={money && live ? <Button size="sm" variant="outline" className="h-10 sm:h-8" onClick={() => { setForm({ requestId: newRequestId(), kind: f.status === "confirmed" ? "deposit" : "payment", mode: "cash", bank: "", amount: f.status === "confirmed" ? "" : String(Math.max(0, f.balance)), reference: "" }); setMode(mode === "pay" ? "" : "pay"); }}>Take payment</Button> : undefined}>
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
              <Why text={!busy && (!(Number(form.amount) > 0) ? "Type the amount first." : form.mode === "bank_transfer" && !form.bank && "Choose the bank first.")} />
            </div>}
            {mode === "refund" || mode === "forfeit" ? <div className="rounded-md border p-2 grid grid-cols-2 gap-2">
              <p className="col-span-2 text-xs font-semibold">{mode === "refund" ? "Refund to the guest" : "Keep the deposit (no-show or late cancel)"} · held {rs(f.held)}</p>
              {mode === "refund" && <div className="space-y-1"><Label htmlFor="fo-rm">Paid back by</Label><select id="fo-rm" className={SELECT} value={form.mode} onChange={e => set("mode", e.target.value)}>{MODES.filter(([m]) => !["ota_collect", "agency_credit"].includes(m)).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>}
              {mode === "refund" && form.mode === "bank_transfer" && <div className="space-y-1"><Label htmlFor="fo-rb">From</Label><select id="fo-rb" className={SELECT} value={form.bank} onChange={e => set("bank", e.target.value)}><option value="">Choose the bank…</option><option value="nabil">Nabil</option><option value="hbl">HBL</option></select></div>}
              <div className="space-y-1"><Label htmlFor="fo-ra">Amount (Rs.)</Label><Input id="fo-ra" type="number" min="0" step="0.01" value={form.amount} onChange={e => set("amount", e.target.value)} /></div>
              <div className="space-y-1 col-span-2"><Label htmlFor="fo-rr">Reason *</Label><Input id="fo-rr" value={form.reason} onChange={e => set("reason", e.target.value)} /></div>
              <Button size="sm" className="col-span-2" disabled={busy || !(Number(form.amount) > 0) || !form.reason?.trim()} onClick={() => act(() => call(`/hotel/reservations/${id}/${mode}`, "POST", { ...form, amount: Number(form.amount) }), mode === "refund" ? "Refunded" : "Deposit kept")}>{mode === "refund" ? "Refund" : "Keep the deposit"}</Button>
              <Why text={!busy && (!(Number(form.amount) > 0) ? "Type the amount first." : !form.reason?.trim() && "Type the reason first.")} />
              {mode === "forfeit" && <p className="col-span-2 text-xs text-muted-foreground">Recorded now; it becomes Sulimha's income when its books start (H2b).</p>}
            </div> : null}
            {f.payments.length === 0 ? <p className="text-sm text-muted-foreground">None yet.</p> : <table className="w-full text-sm"><tbody className="divide-y">{f.payments.map((p: any) => (
              <tr key={p.id} className={p.status === "void" ? "text-muted-foreground line-through" : ""}><td className="py-1 pr-2 whitespace-nowrap text-xs">{p.day}<span className="block">{p.receiptNo ?? ""}</span></td>
                <td className="text-xs">{KIND[p.kind]}{p.mode ? ` · ${MODE[p.mode] ?? p.mode}` : ""}{p.bank ? ` (${p.bank === "nabil" ? "Nabil" : "HBL"})` : ""}{p.channelName ? ` · ${p.channelName}` : p.payerName ? ` · ${p.payerName}` : ""}{p.dueDay ? ` · due ${bsDay(p.dueDay)}` : ""}{p.reason ? <span className="block">{p.reason}</span> : null}{p.status === "void" ? <span className="block no-underline">void: {p.voidReason}</span> : null}</td>
                <td className="text-right tabular-nums">{p.kind === "refund" || p.kind === "forfeit" ? `− ${rs(p.amount)}` : rs(p.amount)}</td>
                <td className="text-right pl-2 space-x-2 whitespace-nowrap text-xs">{p.receiptNo && <button className="underline inline-flex min-h-10 items-center px-1.5" onClick={() => print(`/hotel/payments/${p.id}/print`, p.prints, p.receiptNo)}>{p.prints ? "Reprint" : "Receipt"}</button>}
                  {role === "admin" && p.status === "active" && <button className="underline text-destructive" onClick={async () => { const why = await askText({ title: "Void this payment?", body: "It stays in the list, marked void, and no longer counts as paid.", label: "Reason", confirm: "Void payment", danger: true, undoable: false }); if (why) act(() => call(`/hotel/payments/${p.id}/void`, "POST", { reason: why }), "Payment voided"); }}>Void</button>}</td></tr>))}
            </tbody></table>}
            {outcome && f.held > 0.004 && <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => { setForm({ requestId: newRequestId(), mode: "cash", bank: "", amount: String(f.held), reason: "" }); setMode("refund"); }}>Refund…</Button>
              {["cancelled", "no_show"].includes(f.status) && <Button size="sm" variant="outline" onClick={() => { setForm({ requestId: newRequestId(), amount: String(f.held), reason: "" }); setMode("forfeit"); }}>Keep deposit…</Button>}
            </div>}
          </Block>
        </div>
        {extrasAsk && <ExtrasInvoiceDialog reservationId={f.reservationId} onCancel={() => setExtrasAsk(null)} onDone={async () => { const retry = extrasAsk.retry; setExtrasAsk(null); await load(); onChanged(); if (retry) close(retry); }} />}
        {leave && <BalanceDueDialog reservationId={f.reservationId} message={leave} isAdmin={can("hotel_money", "owed_by")} onCancel={() => setLeave(null)} onRecorded={() => { if (late) { setLeave(null); load(); onChanged(); } else close({}); }}
          onPay={() => { setLeave(null); setForm({ requestId: newRequestId(), kind: "payment", mode: "cash", bank: "", amount: String(Math.max(0, f.due)), reference: "" }); setMode("pay"); }} />}
        <DialogFooter className="sticky bottom-0 -mx-6 -mb-6 mt-2 flex-row flex-wrap items-center justify-between gap-2 border-t bg-background px-6 py-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {primary && <Button className="min-h-10" disabled={busy} onClick={primary.run}>{primary.label}</Button>}
            {desk && f.status === "checked_in" && f.stayId && primary?.label !== "Check out" && <Button variant="outline" className="min-h-10" onClick={checkOut}>Check out</Button>}
          </div>
          <Button variant="outline" className="min-h-10" onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

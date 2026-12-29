// Hotel room stays (docs/specs/room-stays.md). Sulimha Durbar's reception opens and closes stays here and sees only whether
// the guest's extras are paid. LHC's cashiers take the check-out payment from the folio; costs show to the admin and accountant only.
import { Why } from "@/components/ui/why";
import { askConfirm, askText } from "@/components/ui/ask";
import { useState, useEffect, useCallback } from "react";
import { GuestIdFields, emptyGuestId, guestIdBody } from "@/components/hotel/GuestIdFields";
import { askGuestId, GuestIdAskHost } from "@/components/hotel/GuestIdAsk";
import { useAccess } from "@/lib/access";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { useRequestId } from "@/lib/requestId";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/auth";
import { apiJson } from "@/lib/expenseApi";
import { RECEIPT_MODES, rs, round2 } from "@/lib/payments";
import { loadXlsx } from "@/lib/exportLibs";
import { InvoiceFixButtons } from "@/components/InvoiceFix";
import { useLocation } from "wouter";
import { FolioDialog as BillsDialog } from "@/components/hotel/Folio";
import { StatusBadge } from "@/lib/hotelStatus";
import { RequestsPanel } from "@/components/hotel/RoomService";
// a step that opened a dialog or was cancelled instead of finishing: no "done" toast
const NOT_DONE = Symbol("not done");
import { PayBadge, usePayStates, BalanceDueDialog, BALANCE_DUE, ExtrasInvoiceDialog, EXTRAS_FIRST } from "@/components/hotel/PlatformMoney";

const SELECT = "h-9 rounded-md border border-input bg-background px-2 text-sm w-full";
const nepalToday = () => new Date(Date.now() + 345 * 60000).toISOString().slice(0, 10);
const EMPTY = { tableId: 0, guestName: "", phone: "", email: "", adults: "2", children: "0", breakfastIncluded: true, checkIn: "", checkOut: "", notes: "", gid: emptyGuestId() };

// Step 10 H1: shown inside the Hotel page, one view at a time (only = rooms | history | guests), without its own heading
export default function Stays({ only }: { only?: "rooms" | "history" | "guests" } = {}) {
  const { user } = useAuth();
  const { toast } = useToast();
  const role = (user?.role as string | undefined) ?? "";
  const { can } = useAccess();
  const canStay = useAccess().can("hotel_desk", "edit"); // page access: the grid's Hotel desk area
  const canMoney = useAccess().can("receivables"); // page access: amounts on the folio follow Receivables
  const isAdmin = role === "admin";
  const canFolio = canStay || canMoney || role === "accountant"; // 3f: the folio page (reception sees it without amounts)
  const [, navigate] = useLocation();
  const [data, setData] = useState<{ rooms: any[]; settings: any } | null>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [tab, setTab] = useState<string>(only ?? "rooms");
  const [form, setForm] = useState<any | null>(null); // check-in or edit
  const [folio, setFolio] = useState<any | null>(null);
  const [bills, setBills] = useState<number | null>(null); // the Bills panel of a stay's booking (owner, 2026-12-13)
  const canBills = can("hotel_money");
  const [busy, setBusy] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [leave, setLeave] = useState<{ s: any; message: string; reason: string | null } | null>(null); // a balance due at check-out (owner, 2026-12-08)
  const [extrasFor, setExtrasFor] = useState<{ s: any; reason: string | null } | null>(null); // extras to invoice before check-out (owner, 2026-12-11)
  // migration 044: payment state badges (rooms in use, and the first 100 history rows)
  const pay = usePayStates([...(data?.rooms ?? []).map((r: any) => r.stay?.reservationId), ...(tab === "history" ? history.slice(0, 100).map((h: any) => h.reservationId) : [])]);

  const fail = (e: any, title = "Not saved") => toast({ title, description: e?.error, variant: "destructive" });
  const load = useCallback(async () => {
    try { setData(await apiJson("/stays/rooms")); } catch (e: any) { fail(e, "Could not load the rooms"); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (tab === "history") apiJson("/stays").then(setHistory).catch(e => fail(e, "Could not load the history")); }, [tab]);

  const act = async (fn: () => Promise<any>, ok: string) => {
    setBusy(true);
    try { const r = await fn(); if (r !== NOT_DONE) toast({ title: ok }); await load(); return r; } catch (e: any) { fail(e); } finally { setBusy(false); }
  };

  const saveForm = () => act(async () => {
    const { gid, ...plain } = form;
    const body = { ...plain, ...(gid ? guestIdBody(gid) : {}), adults: Number(form.adults), children: Number(form.children) };
    if (form.id) await apiJson(`/stays/${form.id}`, "PATCH", { guestName: body.guestName, adults: body.adults, children: body.children, breakfastIncluded: body.breakfastIncluded, checkOut: body.checkOut, notes: body.notes });
    else {
      // Stays-fix: the same phone on another open room is asked about once, then sent again with confirmShared.
      // Step 10 H1: a room that is not Ready needs a reason from a supervisor or the admin.
      let extra: Record<string, unknown> = {};
      for (let i = 0; ; i++) {
        try { await apiJson("/stays", "POST", { ...body, ...extra }); break; }
        catch (e: any) {
          if (i < 3 && e?.status === 409 && /Same guest in two rooms/.test(e.error ?? "") && await askConfirm({ title: "Same guest in two rooms?", body: e.error, confirm: "Check in anyway" })) { extra = { ...extra, confirmShared: true }; continue; }
          // owner, 2026-12-07: the main guest's ID is asked for in a dialog, then the check-in is sent again with it
          if (i < 3 && e?.needsId) {
            const gid = await askGuestId(`Check in ${body.guestName}`, { nationality: (extra as any).nationality ?? body.nationality, idType: (extra as any).idType ?? body.idType, idNo: (extra as any).idNo ?? body.idNo });
            if (!gid) return;
            extra = { ...extra, ...gid }; setForm((f: any) => f ? { ...f, gid: { nationality: gid.nationality ?? "", idType: gid.idType ?? "citizenship", idNo: gid.idNo ?? "" } } : f); continue;
          }
          if (i < 3 && e?.status === 400 && /not Ready/.test(e.error ?? "") && ["admin", "supervisor"].includes(role)) {
            const why = await askText({ title: "Check in with a reason", body: e.error, label: "Reason", confirm: "Check in" });
            if (why) { extra = { ...extra, overrideReason: why }; continue; }
          }
          throw e;
        }
      }
    }
    setForm(null);
  }, form?.id ? "Stay updated" : "Guest checked in");

  const close = async (s: any) => {
    if (s.extrasOwed > 0 && !isAdmin) { toast({ title: `The guest owes ${rs(s.extrasOwed)}`, description: "They must pay at LHC before the stay is closed.", variant: "destructive" }); return; }
    let reason: string | null = null;
    if (s.extrasOwed > 0) {
      reason = await askText({ title: `Close the stay of ${s.guestName}?`, body: `The guest owes ${rs(s.extrasOwed)} for extras. Closing moves it to Sulimha Durbar's account.`, label: "Reason", placeholder: "e.g. guest left early", confirm: "Close stay and move to Sulimha", danger: true });
      if (!reason) return;
    } else if (!(await askConfirm({ title: `Close the stay of ${s.guestName}?`, body: `Room ${s.room}.`, confirm: "Close stay" }))) return;
    const r = await act(async () => {
      try { return await apiJson(`/stays/${s.id}/close`, "POST", { reason }); }
      catch (e: any) {
        // owner, 2026-12-08: the guest owes on Sulimha's invoice: take the payment, or the admin records who owes it
        if (BALANCE_DUE.test(e?.error ?? "")) { setLeave({ s, message: e.error, reason }); return NOT_DONE; }
        if (EXTRAS_FIRST.test(e?.error ?? "")) { setExtrasFor({ s, reason }); return NOT_DONE; }
        if (isAdmin && !reason && /Give a reason/.test(e?.error ?? "")) { const why = await askText({ title: "A reason is needed", body: e.error, label: "Reason", confirm: "Close stay" }); if (why) return apiJson(`/stays/${s.id}/close`, "POST", { reason: why }); return NOT_DONE; }
        throw e;
      }
    }, "Stay closed");
    if (r?.movedToSulimha?.length) toast({ title: "Moved to Sulimha Durbar", description: `Invoices ${r.movedToSulimha.join(", ")}` });
  };

  const cancel = async (s: any) => {
    const reason = await askText({ title: `Cancel the stay of ${s.guestName}?`, body: "Only if it was opened by mistake.", label: "Reason", confirm: "Cancel stay", cancel: "Keep stay", danger: true });
    if (reason) act(() => apiJson(`/stays/${s.id}/cancel`, "POST", { reason }), "Stay cancelled");
  };

  // the folio page knows which Hotel tab it came from, for its "← Hotel" link (the browser's Back already returns there)
  const openFolio = (s: any) => navigate(`/stays/${s.id}?from=${only ?? "rooms"}`);
  void setFolio;

  const exportHistory = async () => {
    const XLSX = await loadXlsx();
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(history.map(s => ({
      Room: s.room, Guest: s.guestName, Phone: s.guestPhone, Adults: s.adults, Children: s.children, "Breakfast included": s.breakfastIncluded ? "Yes" : "No",
      "Check-in": s.checkIn, "Check-out (expected)": s.checkOut, Status: s.status, "Closed by": s.closedBy ?? "", Reason: s.closeReason ?? "", "Extras still owed (Rs.)": s.extrasOwed, "Opened by": s.createdBy,
    }))), "Stays");
    XLSX.writeFile(wb, `room-stays-${nepalToday()}.xlsx`);
  };

  if (!data) return <p className="p-6 text-sm text-muted-foreground">Loading…</p>;

  return (
    <div className={only ? "space-y-3" : "p-4 md:p-6 max-w-6xl mx-auto space-y-5"}>
      <GuestIdAskHost />
      {extrasFor && <ExtrasInvoiceDialog reservationId={extrasFor.s.reservationId} onCancel={() => setExtrasFor(null)}
        onDone={() => { const x = extrasFor; setExtrasFor(null); act(async () => {
          try { return await apiJson(`/stays/${x.s.id}/close`, "POST", { reason: x.reason }); }
          catch (e: any) { if (BALANCE_DUE.test(e?.error ?? "")) { setLeave({ s: x.s, message: e.error, reason: x.reason }); return NOT_DONE; } throw e; }
        }, "Stay closed"); }} />}
      {leave && <BalanceDueDialog reservationId={leave.s.reservationId} message={leave.message} isAdmin={isAdmin} onCancel={() => setLeave(null)} onPay={() => { const st = leave.s; setLeave(null); openFolio(st); }}
        onRecorded={() => { const st = leave.s; setLeave(null); act(() => apiJson(`/stays/${st.id}/close`, "POST", { reason: leave.reason }), "Stay closed"); }} />}
      {!only && <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl md:text-3xl font-serif font-bold">Room Stays</h1>
          <p className="text-sm text-muted-foreground">Sulimha Durbar guests. Included breakfast is billed to Sulimha at {rs(data.settings.breakfastPrice)} per person; extras are paid by the guest at LHC before check-out.</p>
        </div>
        {isAdmin && <Button variant="outline" size="sm" onClick={() => setSettingsOpen(true)}>Settings</Button>}
      </div>}
      {only === "rooms" && <div className="flex items-center justify-between flex-wrap gap-2 mt-3">
        <p className="text-sm text-muted-foreground">Included breakfast is billed to Sulimha at {rs(data.settings.breakfastPrice)} per person; extras are paid by the guest at LHC before check-out.</p>
        {isAdmin && <Button variant="outline" size="sm" onClick={() => setSettingsOpen(true)}>Breakfast settings</Button>}
      </div>}
      {isAdmin && (!only || only === "rooms") && !data.settings.sulimhaCustomerId && <p className="text-sm bg-amber-50 text-amber-800 border border-amber-200 rounded-md px-3 py-2">Choose which customer is Sulimha Durbar (Settings) before charging a hotel breakfast.</p>}

      <Tabs value={tab} onValueChange={setTab}>
        {!only && <TabsList><TabsTrigger value="rooms">Rooms</TabsTrigger><TabsTrigger value="history">History</TabsTrigger>{(canStay || role === "accountant") && <TabsTrigger value="guests">Guests</TabsTrigger>}</TabsList>}
        <TabsContent value="rooms">
          {data.rooms.length === 0 && <p className="text-sm text-muted-foreground py-6">No rooms yet. Ask the admin to add the rooms (Setup &gt; Settings, Room types and rooms).</p>}
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 mt-3">
            {data.rooms.map(r => {
              const s = r.stay;
              return (
                <Card key={r.id} className={s ? "border-primary/40" : ""}><CardContent className="p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xl font-serif font-bold">{r.name} {r.housekeeping?.typeName && <span className="text-xs font-sans font-normal text-muted-foreground">{r.housekeeping.typeName}</span>}</p>
                    {s ? <span className="flex flex-wrap items-center justify-end gap-1"><Badge>Occupied</Badge><PayBadge s={pay[s.reservationId]} />{r.housekeeping && !["ready", "occupied"].includes(r.housekeeping.status) && <StatusBadge s={r.housekeeping.status} />}</span> : <span className="flex items-center gap-1"><Badge variant="secondary">Free</Badge>{r.housekeeping && r.housekeeping.status !== "ready" && <StatusBadge s={r.housekeeping.status} />}</span>}
                  </div>
                  {s ? (
                    <>
                      <div className="text-sm">
                        <p className="font-medium">{s.guestName} <span className="text-muted-foreground font-normal">{s.guestPhone}</span></p>
                        <p className="text-muted-foreground">{s.adults} adult{s.adults === 1 ? "" : "s"}{s.children ? `, ${s.children} child${s.children === 1 ? "" : "ren"}` : ""} · {s.checkIn} to {s.checkOut}</p>
                        <p className="text-muted-foreground">{s.breakfastIncluded ? `Breakfast included · today ${s.breakfastsToday} of ${s.adults}` : "Breakfast not included"}</p>
                        {s.notes && <p className="text-sm text-muted-foreground">Note: {s.notes}</p>}
                      </div>
                      <p className={`text-sm font-medium ${s.extrasOwed > 0 ? "text-red-600" : "text-green-700"}`}>{s.extrasOwed > 0 ? `${rs(s.extrasOwed)} to pay at LHC` : s.extrasBills ? "Extras paid" : "No extras"}</p>
                      <div className="flex flex-wrap gap-1.5">
                        {canBills && s.reservationId && <Button size="sm" onClick={() => setBills(s.reservationId)}>Bills</Button>}
                        {canFolio && <Button size="sm" variant="outline" onClick={() => openFolio(s)}>Café account{canMoney && s.extrasOwed > 0 ? " / payment" : ""}</Button>}
                        {canStay && <Button size="sm" variant="outline" onClick={() => setForm({ ...EMPTY, ...s, adults: String(s.adults), children: String(s.children), notes: s.notes ?? "" })}>Change</Button>}
                        {canStay && <Button size="sm" disabled={busy} onClick={() => close(s)}>Check out</Button>}
                        {canStay && <Button size="sm" variant="ghost" className="text-destructive" disabled={busy} onClick={() => cancel(s)}>Cancel</Button>}
                      </div>
                      {s.reservationId && can("hotel_desk") && <RequestsPanel compact r={{ id: s.reservationId, status: "checked_in", guestName: s.guestName }} canAct={can("hotel_desk", "edit")} user={user?.username} onChanged={load} />}
                    </>
                  ) : canStay && <Button size="sm" onClick={() => setForm({ ...EMPTY, tableId: r.id, checkIn: nepalToday(), checkOut: nepalToday() })}>Check in</Button>}
                </CardContent></Card>
              );
            })}
          </div>
        </TabsContent>
        <TabsContent value="history">
          <div className="flex justify-end my-2"><Button size="sm" variant="outline" disabled={!history.length} onClick={exportHistory}>Excel</Button></div>
          <Card><CardContent className="p-0 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground"><tr><th className="px-3 py-2 text-left">Room</th><th className="px-3 py-2 text-left">Guest</th><th className="px-3 py-2 text-left">Dates</th><th className="px-3 py-2 text-left">Status</th><th className="px-3 py-2 text-right">Extras owed</th><th /></tr></thead>
              <tbody className="divide-y">
                {history.map(s => (
                  <tr key={s.id}>
                    <td className="px-3 py-2">{s.room}</td><td className="px-3 py-2">{s.guestName} <PayBadge s={pay[s.reservationId]} /></td><td className="px-3 py-2">{s.checkIn} to {s.checkOut}</td>
                    <td className="px-3 py-2">{s.status === "checked_out" ? "Checked out" : s.status === "cancelled" ? "Cancelled" : "Open"}{s.closeReason ? <span className="text-xs text-muted-foreground"> · {s.closeReason}</span> : null}</td>
                    <td className="px-3 py-2 text-right">{s.extrasOwed > 0 ? rs(s.extrasOwed) : "—"}</td>
                    <td className="px-3 py-2 text-right">{canBills && s.reservationId && <Button size="sm" variant="ghost" className="h-7" onClick={() => setBills(s.reservationId)}>Bills</Button>}{canFolio && <Button size="sm" variant="ghost" className="h-7" onClick={() => openFolio(s)}>Café account</Button>}</td>
                  </tr>
                ))}
                {!history.length && <tr><td colSpan={6} className="px-3 py-4 text-muted-foreground">No past stays yet. A stay shows here after check-out.</td></tr>}
              </tbody>
            </table>
          </CardContent></Card>
        </TabsContent>
        <TabsContent value="guests"><GuestsTab role={role} onOpen={id => navigate(`/stays/${id}?from=guests`)} /></TabsContent>
      </Tabs>

      <Dialog open={!!form} onOpenChange={o => !o && setForm(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>{form?.id ? `Change stay, room ${form.room}` : `Check in, room ${data.rooms.find(r => r.id === form?.tableId)?.name ?? ""}`}</DialogTitle></DialogHeader>
          {form && (
            <div className="space-y-3 py-1">
              {form.id && <div className="space-y-1"><Label>Guest name *</Label><Input value={form.guestName} disabled={form.guestKind !== "hotel_guest"} onChange={e => setForm({ ...form, guestName: e.target.value })} />
                <p className="text-sm text-muted-foreground">{form.guestKind === "hotel_guest" ? "Correct a name typed wrong at check-in. The change is kept in the stay's history." : "This stay is on a loyalty member: change the name on the Loyalty page."}</p></div>}
              {!form.id && <>
                <div className="space-y-1"><Label>Guest name *</Label><Input value={form.guestName} onChange={e => setForm({ ...form, guestName: e.target.value })} autoFocus /></div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1"><Label>Phone (optional)</Label><Input value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} /></div>
                  <div className="space-y-1"><Label>Email (optional)</Label><Input value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} /></div>
                </div>
                <p className="text-sm text-muted-foreground">Only the name is needed. A phone that belongs to a loyalty member puts the stay on their record; with no phone the guest is added as a new hotel guest.</p>
                <GuestIdFields idPrefix="wi" value={form.gid ?? emptyGuestId()} onChange={gid => setForm({ ...form, gid })} />
              </>}
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1"><Label>Adults *</Label><Input type="number" min="1" value={form.adults} onChange={e => setForm({ ...form, adults: e.target.value })} /></div>
                <div className="space-y-1"><Label>Children</Label><Input type="number" min="0" value={form.children} onChange={e => setForm({ ...form, children: e.target.value })} /></div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1"><Label>Check-in</Label><Input type="date" value={form.checkIn} disabled={!!form.id} max={nepalToday()} onChange={e => setForm({ ...form, checkIn: e.target.value })} /></div>
                <div className="space-y-1"><Label>Check-out (expected)</Label><Input type="date" value={form.checkOut} min={form.checkIn} onChange={e => setForm({ ...form, checkOut: e.target.value })} /></div>
              </div>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.breakfastIncluded} onChange={e => setForm({ ...form, breakfastIncluded: e.target.checked })} /> Breakfast included (billed to Sulimha Durbar)</label>
              <div className="space-y-1"><Label>Notes</Label><Input value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} placeholder="e.g. late check-out, allergies" /></div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setForm(null)}>Close</Button>
            <Button disabled={busy || !form || !form.guestName.trim() || !(Number(form?.adults) >= 1)} onClick={saveForm}>{form?.id ? "Save stay" : "Check in"}</Button>
              <Why text={!!form && !busy && (!form.guestName.trim() ? "Type the guest's name first." : !(Number(form.adults) >= 1) && "At least one adult is needed.")} />
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {bills && <BillsDialog id={bills} role={role} onClose={() => setBills(null)} onChanged={load} />}
      {folio && <FolioDialog folio={folio} onClose={() => setFolio(null)} onPaid={async () => { await load(); setFolio(await apiJson(`/stays/${folio.id}`)); }} />}
      {settingsOpen && <SettingsDialog settings={data.settings} onClose={() => setSettingsOpen(false)} onSaved={load} />}
    </div>
  );
}

// The stay's bills; LHC's cashier records the guest's payment for the extras here (one receipt per mode, oldest bill first)
export function FolioDialog({ folio, onClose, onPaid }: { folio: any; onClose: () => void; onPaid: () => Promise<void> }) {
  const { toast } = useToast();
  const owed = round2(folio.extrasOwed ?? 0);
  const [mode, setMode] = useState("cash");
  const [amount, setAmount] = useState(String(owed));
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [paid, setPaid] = useState(0); // the popup stays open after a payment: the next one gets its own number
  const requestId = useRequestId(paid);
  useEffect(() => { setAmount(String(round2(folio.extrasOwed ?? 0))); }, [folio.extrasOwed]);
  const bills: any[] = folio.bills ?? [];
  const extras = bills.filter(b => b.stayCharge === "extra" && b.onGuest);
  const breakfasts = bills.filter(b => b.stayCharge === "breakfast");

  const pay = async () => {
    let left = round2(parseFloat(amount) || 0);
    const allocations: { orderId: number; amount: number }[] = [];
    for (const b of extras) { if (left <= 0) break; const take = round2(Math.min(left, b.outstanding)); if (take > 0) { allocations.push({ orderId: b.orderId, amount: take }); left = round2(left - take); } }
    setBusy(true);
    try {
      const r = await apiJson("/receipts", "POST", { requestId, customerId: folio.customerId, amount: parseFloat(amount), mode, reference: reference || undefined, allocations });
      toast({ title: `Payment recorded (${r.voucherNo})` });
      setPaid(n => n + 1); setReference(""); await onPaid();
    } catch (e: any) { toast({ title: "Not saved", description: e?.error, variant: "destructive" }); }
    finally { setBusy(false); }
  };


  return (
    <Dialog open onOpenChange={o => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>Café account, room {folio.room}: {folio.guestName}</DialogTitle></DialogHeader>
        <div className="space-y-3 max-h-[60vh] overflow-y-auto text-sm">
          <div>
            <p className="text-xs font-semibold uppercase text-muted-foreground mb-1">Extras (the guest pays)</p>
            {extras.length === 0 && <p className="text-muted-foreground">No extras.</p>}
            {extras.map(b => (
              <div key={b.orderId} className="border-b py-1.5">
                <div className="flex justify-between font-medium"><span>{b.day} · {b.invoiceNumber}</span><span>{rs(b.total)}{b.outstanding > 0 ? <span className="text-red-600 text-xs"> · {rs(b.outstanding)} due</span> : <span className="text-green-700 text-xs"> · paid</span>}</span></div>
                <p className="text-sm text-muted-foreground">{b.items.map((i: any) => `${i.quantity} x ${i.name}`).join(", ")}</p>
                {b.receivable > 0 && <div className="mt-1"><InvoiceFixButtons compact invoice={{ orderId: b.orderId, invoiceNumber: b.invoiceNumber, day: b.day, outstanding: b.outstanding, roomStayId: folio.id }} onDone={onPaid} /></div>}
              </div>
            ))}
          </div>
          {breakfasts.length > 0 && (
            <div>
              <p className="text-xs font-semibold uppercase text-muted-foreground mb-1">Breakfast (included, billed to Sulimha Durbar)</p>
              {breakfasts.map(b => (
                <div key={b.orderId} className="border-b py-1.5">
                  <div className="flex justify-between"><span>{b.day} · {b.breakfastCount} breakfast{b.breakfastCount === 1 ? "" : "s"} · {b.invoiceNumber}</span><span>{rs(b.total)}</span></div>
                  {b.receivable > 0 && <div className="mt-1"><InvoiceFixButtons compact invoice={{ orderId: b.orderId, invoiceNumber: b.invoiceNumber, day: b.day, outstanding: b.outstanding, roomStayId: folio.id }} onDone={onPaid} /></div>}
                  {b.lhcCost && <p className="text-sm text-muted-foreground">LHC cost {rs(b.lhcCost.cost)} (margin {rs(b.total - b.lhcCost.cost)}){b.lhcCost.noRecipeCost.length ? ` · menu price used for: ${b.lhcCost.noRecipeCost.join(", ")} (no recipe cost yet)` : ""}</p>}
                </div>
              ))}
            </div>
          )}
          {bills.some(b => b.stayCharge === "extra" && !b.onGuest) && <p className="text-sm text-muted-foreground">Some extras were moved to Sulimha Durbar's account when the stay was closed.</p>}
          {owed > 0 && folio.status === "open" && (
            <div className="rounded-md border p-3 space-y-2">
              <p className="font-medium">Take payment: {rs(owed)} still to pay</p>
              <div className="grid grid-cols-2 gap-2">
                <select className={SELECT} value={mode} onChange={e => setMode(e.target.value)}>{RECEIPT_MODES.filter(m => m.value !== "bank").map(m => <option key={m.value} value={m.value}>{m.label}</option>)}</select>
                <Input type="number" min="0" step="0.01" value={amount} onChange={e => setAmount(e.target.value)} />
              </div>
              {mode !== "cash" && <Input placeholder="Reference (optional): slip or transaction no." value={reference} onChange={e => setReference(e.target.value)} />}
              <p className="text-sm text-muted-foreground">Paying part by card and part in cash? Record the card part first, then the rest.</p>
              <Button size="sm" disabled={busy || !(parseFloat(amount) > 0) || parseFloat(amount) - owed >= 0.005} onClick={pay}>{busy ? "Saving…" : "Record payment"}</Button>
              <Why text={!busy && (!(parseFloat(amount) > 0) ? "Type the amount first." : parseFloat(amount) - owed >= 0.005 && "That is more than is owed.")} />
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SettingsDialog({ settings, onClose, onSaved }: { settings: any; onClose: () => void; onSaved: () => Promise<void> }) {
  const { toast } = useToast();
  const [price, setPrice] = useState(String(settings.breakfastPrice));
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<any[]>([]);
  const [sulimha, setSulimha] = useState<{ id: number; name: string } | null>(settings.sulimhaCustomerId ? { id: settings.sulimhaCustomerId, name: `Customer #${settings.sulimhaCustomerId}` } : null);
  useEffect(() => {
    if (query.trim().length < 2) { setResults([]); return; }
    const t = setTimeout(() => apiJson(`/accounts/customers?search=${encodeURIComponent(query.trim())}`).then(setResults).catch(() => setResults([])), 250);
    return () => clearTimeout(t);
  }, [query]);
  const save = async () => {
    try {
      await apiJson("/stays-settings", "PATCH", { breakfastPrice: parseFloat(price), ...(sulimha ? { sulimhaCustomerId: sulimha.id } : {}) });
      toast({ title: "Hotel settings saved" }); await onSaved(); onClose();
    } catch (e: any) { toast({ title: "Not saved", description: e?.error, variant: "destructive" }); }
  };
  return (
    <Dialog open onOpenChange={o => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader><DialogTitle>Hotel settings</DialogTitle></DialogHeader>
        <div className="space-y-3 py-1">
          <div className="space-y-1"><Label>Included breakfast price per person (Rs.)</Label><Input type="number" min="0" value={price} onChange={e => setPrice(e.target.value)} /><p className="text-sm text-muted-foreground">VAT will be added on top once LHC is VAT registered. Old bills keep their price.</p></div>
          <div className="space-y-1"><Label>Sulimha Durbar's customer account</Label>
            {sulimha ? <div className="flex items-center justify-between rounded-md border px-2 py-1.5 text-sm"><span>{sulimha.name}</span><button type="button" className="text-xs underline text-primary-text" onClick={() => setSulimha(null)}>Change</button></div> : <>
              <Input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search the customer list" />
              {results.length > 0 && <div className="border rounded-md divide-y max-h-40 overflow-y-auto">{results.map(c => <button key={c.id} type="button" className="w-full text-left px-2 py-1.5 text-sm hover:bg-muted" onClick={() => setSulimha({ id: c.id, name: c.name })}>{c.name} <span className="text-xs text-muted-foreground">{c.phone}</span></button>)}</div>}
              <p className="text-sm text-muted-foreground">Add "Sulimha Durbar" on the Loyalty page first if it is not there.</p>
            </>}
          </div>
        </div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Close</Button><Button onClick={save}>Save</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// 3f: the Guests view: one row per stay (name, phone, room, dates, guests, status), each opening the stay's folio.
// Archive (admin, supervisor) only for a guest never billed; Promote to member (admin, supervisor, reception).
function GuestsTab({ role, onOpen }: { role: string; onOpen: (stayId: number) => void }) {
  const { toast } = useToast();
  const [q, setQ] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [rows, setRows] = useState<any[] | null>(null);
  const [promote, setPromote] = useState<any | null>(null);
  const access = useAccess();
  const canArchive = access.can("customer_records", "edit");
  const canPromote = access.can("hotel_desk", "edit");
  const load = useCallback(() => {
    apiJson(`/stays/guests?q=${encodeURIComponent(q.trim())}${showArchived ? "&archived=1" : ""}`).then(setRows).catch((e: any) => toast({ title: "Could not load the guests", description: e?.error, variant: "destructive" }));
  }, [q, showArchived]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);
  const archive = async (r: any, on: boolean) => {
    if (on && !(await askConfirm({ title: `Archive ${r.name}?`, body: "They are hidden from the lists; nothing is deleted. They can be brought back.", confirm: "Archive guest" }))) return;
    try { await apiJson(`/loyalty/customers/${r.customerId}/${on ? "archive" : "unarchive"}`, "POST"); toast({ title: on ? "Guest archived" : "Guest brought back" }); load(); }
    catch (e: any) { toast({ title: "Not archived", description: e?.error, variant: "destructive" }); }
  };
  const status = (s: string) => s === "open" ? "Open" : s === "checked_out" ? "Checked out" : "Cancelled";
  return (
    <div className="space-y-3 mt-3">
      <div className="flex flex-wrap items-center gap-3">
        <Input aria-label="Search guests" className="h-9 w-72" placeholder="Search by name, phone or room" value={q} onChange={e => setQ(e.target.value)} />
        <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={showArchived} onChange={e => setShowArchived(e.target.checked)} /> Show archived</label>
      </div>
      <Card><CardContent className="p-0 overflow-x-auto">
        <table className="w-full text-sm min-w-[760px]">
          <thead className="text-xs text-muted-foreground bg-muted/40"><tr><th className="px-3 py-2 text-left">Guest</th><th className="px-3 py-2 text-left">Room</th><th className="px-3 py-2 text-left">Dates</th><th className="px-3 py-2 text-left">Guests</th><th className="px-3 py-2 text-left">Status</th><th /></tr></thead>
          <tbody className="divide-y">
            {rows === null && <tr><td colSpan={6} className="px-3 py-3 text-muted-foreground">Loading…</td></tr>}
            {rows?.length === 0 && <tr><td colSpan={6} className="px-3 py-3 text-muted-foreground">No guest found. Check the spelling or search by phone; a guest is added at check-in.</td></tr>}
            {rows?.map(r => (
              <tr key={r.stayId} className={r.archived ? "opacity-60" : ""}>
                <td className="px-3 py-1.5"><button className="font-medium hover:underline text-left" onClick={() => onOpen(r.stayId)}>{r.name}</button>
                  <span className="block text-sm text-muted-foreground">{r.phone ?? "no phone"} · {r.kind === "hotel_guest" ? "hotel guest" : "loyalty member"}{r.archived ? " · archived" : ""}</span></td>
                <td className="px-3 py-1.5">{r.room}</td>
                <td className="px-3 py-1.5">{r.checkIn} to {r.checkOut}</td>
                <td className="px-3 py-1.5">{r.adults} adult{r.adults === 1 ? "" : "s"}{r.children ? `, ${r.children} child${r.children === 1 ? "" : "ren"}` : ""}</td>
                <td className="px-3 py-1.5">{status(r.status)}</td>
                <td className="px-3 py-1.5 text-right space-x-1 whitespace-nowrap">
                  <Button size="sm" variant="ghost" className="h-7" onClick={() => onOpen(r.stayId)}>Café account</Button>
                  {canPromote && r.kind === "hotel_guest" && !r.archived && <Button size="sm" variant="outline" className="h-7" onClick={() => setPromote({ ...r, phoneIn: r.phone ?? "", emailIn: "" })}>Make member</Button>}
                  {canArchive && !r.archived && (r.billed
                    ? <span className="text-xs text-muted-foreground" title={r.archiveBlocked}>billed: cannot archive</span>
                    : <Button size="sm" variant="ghost" className="h-7 text-destructive" onClick={() => archive(r, true)}>Archive</Button>)}
                  {canArchive && r.archived && <Button size="sm" variant="ghost" className="h-7" onClick={() => archive(r, false)}>Bring back</Button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent></Card>
      <Dialog open={!!promote} onOpenChange={o => !o && setPromote(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>Make {promote?.name} a loyalty member</DialogTitle></DialogHeader>
          {promote && <div className="space-y-3 py-1">
            <p className="text-sm text-muted-foreground">A member needs a phone and an email. The guest keeps their stays, invoices and points.</p>
            <div className="space-y-1"><Label>Phone *</Label><Input value={promote.phoneIn} onChange={e => setPromote({ ...promote, phoneIn: e.target.value })} /></div>
            <div className="space-y-1"><Label>Email *</Label><Input value={promote.emailIn} onChange={e => setPromote({ ...promote, emailIn: e.target.value })} /></div>
          </div>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setPromote(null)}>Close</Button>
            <Button disabled={!promote?.phoneIn?.trim() || !promote?.emailIn?.trim()} onClick={async () => {
              try { await apiJson(`/stays/guests/${promote.customerId}/promote`, "POST", { phone: promote.phoneIn.trim(), email: promote.emailIn.trim() }); toast({ title: `${promote.name} is now a loyalty member` }); setPromote(null); load(); }
              catch (e: any) { toast({ title: "Not changed", description: e?.error, variant: "destructive" }); }
            }}>Make member</Button>
              <Why text={(!promote?.phoneIn?.trim() || !promote?.emailIn?.trim()) && "Type the phone and the email first."} />
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

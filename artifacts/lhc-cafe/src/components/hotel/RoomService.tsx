// Room service and amenities for an in-house stay (migration 039; owner's approval, 2026-12-03).
// Room service from the café menu stays an LHC order charged to the room (made in POS as today); a Sulimha charge item posts
// to the folio when delivered; an amenity makes the room Dirty and shows on the housekeeping list. A room note is shown on
// Today and Housekeeping.
import { askText } from "@/components/ui/ask";
import { useState, useEffect, useCallback } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";

const API_BASE = import.meta.env.VITE_API_BASE ?? "";
const SELECT = "h-9 rounded-md border border-input bg-background px-2 text-sm w-full";
async function call(path: string, method = "GET", body?: unknown) {
  const r = await fetch(`${API_BASE}/api${path}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw { status: r.status, ...(data ?? {}), error: data?.error ?? "Request failed" };
  return data;
}
export const KIND_LABEL: Record<string, string> = { room_service: "Room service (café)", charge: "Hotel charge", amenity: "Amenity" };
// a cleaning request is kept as an amenity whose item is "Cleaning" (owner, 2026-12-04; no migration)
const isCleaning = (s: any) => s.kind === "amenity" && s.item === "Cleaning";
export const kindLabel = (s: any) => (isCleaning(s) ? "Cleaning" : KIND_LABEL[s.kind]);
const when = (t: string | null) => (t ? new Date(t).toLocaleString("en-GB", { timeZone: "Asia/Kathmandu", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
const qty = (n: number) => (n === 1 ? "" : `${n} × `);

// Delivered / Cancel on one request; room service may link the café order charged to the room
function useRequestActions(onChanged: () => void) {
  const { toast } = useToast();
  const deliver = async (s: any) => {
    let body: any = {};
    if (s.kind === "room_service") {
      const o = await askText({ title: `Delivered: ${s.item}`, label: "Café order number charged to the room", hint: "From the bill's \"Order #\". Leave it empty if there is none.", placeholder: "e.g. 1234", optional: true, confirm: "Mark as delivered" });
      if (o === null) return;
      if (o) body = { orderId: Number(o.replace(/^#/, "")) };
    }
    try { await call(`/hotel/requests/${s.id}/deliver`, "POST", body); toast({ title: s.kind === "charge" ? "Delivered and added to the guest's charges" : "Delivered" }); onChanged(); }
    catch (e: any) { toast({ title: "Not saved", description: e.error, variant: "destructive" }); }
  };
  const cancel = async (s: any) => {
    const reason = await askText({ title: `Cancel "${s.item}"?`, label: "Reason", confirm: "Cancel request", cancel: "Keep request", danger: true });
    if (!reason) return;
    try { await call(`/hotel/requests/${s.id}/cancel`, "POST", { reason }); toast({ title: "Request cancelled" }); onChanged(); }
    catch (e: any) { toast({ title: "Not saved", description: e.error, variant: "destructive" }); }
  };
  return { deliver, cancel };
}

function RequestLine({ s, canAct, onChanged, showRoom }: { s: any; canAct: boolean; onChanged: () => void; showRoom?: boolean }) {
  const { deliver, cancel } = useRequestActions(onChanged);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 py-2 border-b last:border-0">
      <div className="min-w-0">
        <div className="font-medium">{showRoom ? `${s.room} · ` : ""}{isCleaning(s) ? "Room cleaning" : `${qty(s.quantity)}${s.item}`} <Badge variant="secondary" className="ml-1">{kindLabel(s)}</Badge>{s.status !== "requested" && <Badge variant="outline" className="ml-1">{s.status}</Badge>}</div>
        <p className="text-sm text-muted-foreground">Asked by {s.requestedBy} · {when(s.createdAt)}{s.note ? ` · ${s.note}` : ""}{s.cancelReason ? ` · cancelled: ${s.cancelReason}` : ""}{s.orderId ? ` · café order #${s.orderId}` : ""}</p>
      </div>
      {canAct && s.status === "requested" && <div className="flex gap-1.5">
        <Button size="sm" onClick={() => deliver(s)}>Delivered</Button>
        <Button size="sm" variant="ghost" onClick={() => cancel(s)}>Cancel</Button>
      </div>}
    </div>
  );
}

// Today: open requests and room notes
export function ServiceToday({ service, canAct, onOpen, onChanged }: { service: any; canAct: boolean; onOpen: (id: number) => void; onChanged: () => void }) {
  if (!service || (!service.requests.length && !service.roomNotes.length)) return null;
  return (
    <div className="grid gap-3 md:grid-cols-2 mt-3">
      {service.requests.length > 0 && <Card className="border-sky-300"><CardContent className="p-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">Guest requests <span className="text-foreground">{service.requests.length}</span></p>
        {service.requests.map((s: any) => <RequestLine key={s.id} s={s} canAct={canAct} onChanged={onChanged} showRoom />)}
      </CardContent></Card>}
      {service.roomNotes.length > 0 && <Card><CardContent className="p-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">Room notes <span className="text-foreground">{service.roomNotes.length}</span></p>
        {service.roomNotes.map((n: any) => <button key={n.reservationId} className="block text-left w-full py-2 border-b last:border-0" onClick={() => onOpen(n.reservationId)}>
          <p className="font-medium">{n.room} · {n.guest}</p><p className="text-sm">{n.note}</p><p className="text-sm text-muted-foreground">{n.by} · {when(n.at)}</p>
        </button>)}
      </CardContent></Card>}
    </div>
  );
}

// Housekeeping: amenities to bring and room notes
export function ServiceHousekeeping({ amenities, roomNotes }: { amenities: any[]; roomNotes: any[] }) {
  if (!amenities?.length && !roomNotes?.length) return null;
  return (
    <Card className="border-sky-300"><CardContent className="p-4 space-y-2">
      {amenities.length > 0 && <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">Guest requests <span className="text-foreground">{amenities.length}</span></p>
        <ul className="text-sm space-y-1">{amenities.map(a => <li key={a.id}><strong>{a.room}</strong>: {isCleaning(a) ? "Cleaning" : `${qty(a.quantity)}${a.item}`}{a.note ? ` (${a.note})` : ""} <span className="text-xs text-muted-foreground">· {when(a.createdAt)}</span></li>)}</ul>
      </div>}
      {roomNotes.length > 0 && <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">Room notes</p>
        <ul className="text-sm space-y-1">{roomNotes.map(n => <li key={n.reservationId}><strong>{n.room}</strong>: {n.note}</li>)}</ul>
      </div>}
    </CardContent></Card>
  );
}

// In the booking: the room note, the requests, and a new request (a guest in house)
// The booking's room note and requests. Used in the booking pop-up, on each in-house room card (Hotel > Rooms; compact: only open
// requests, the rest folded) and on the guest folio page. "Request cleaning" is one click on an occupied room.
export function RequestsPanel({ r, canAct, onChanged, compact = false, user }: { r: any; canAct: boolean; onChanged: () => void; compact?: boolean; user?: string }) {
  const { toast } = useToast();
  const [d, setD] = useState<any>(null);
  const [items, setItems] = useState<any[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [form, setForm] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => call(`/hotel/reservations/${r.id}/requests`).then(x => { setD(x); setNote(null); }).catch(() => setD(null)), [r.id]);
  useEffect(() => { load(); }, [load]);
  if (!d || !["confirmed", "checked_in"].includes(r.status)) return null;
  const changed = async () => { await load(); onChanged(); };
  const saveNote = async () => {
    try { await call(`/hotel/reservations/${r.id}/room-note`, "PATCH", { note }); toast({ title: note?.trim() ? "Room note saved" : "Room note cleared" }); changed(); }
    catch (e: any) { toast({ title: "Not saved", description: e.error, variant: "destructive" }); }
  };
  const openForm = async () => {
    setForm({ kind: "cleaning", item: "", chargeItemId: "", quantity: "1", requestedBy: r.guestName ?? "", note: "" });
    if (!items.length) call("/hotel/charge-items").then(x => setItems((x ?? []).filter((i: any) => i.active))).catch(() => setItems([]));
  };
  const add = async (body: any) => {
    setBusy(true);
    try { await call(`/hotel/reservations/${r.id}/requests`, "POST", { ...body, chargeItemId: body.kind === "charge" ? Number(body.chargeItemId) : undefined });
      toast({ title: ["amenity", "cleaning"].includes(body.kind) ? "Request saved; the room is now Dirty for housekeeping" : "Request saved" }); setForm(null); changed(); }
    catch (e: any) { toast({ title: "Not saved", description: e.error, variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const open = d.requests.filter((x: any) => x.status === "requested");
  const done = d.requests.filter((x: any) => x.status !== "requested");
  const inHouse = r.status === "checked_in";
  return (
    <div className={`rounded-md border ${compact ? "p-2" : "p-3"} space-y-2 text-sm`}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="font-semibold">{compact ? `Requests${open.length ? ` (${open.length} open)` : ""}` : "Room note and guest requests"}</p>
        {canAct && inHouse && <Button size="sm" variant="outline" className="h-8" disabled={busy} onClick={() => add({ kind: "cleaning", requestedBy: user ?? "reception" })}>Request cleaning</Button>}
      </div>
      <div className="space-y-1">
        <Label htmlFor={`rn-${r.id}${compact ? "-c" : ""}`} className="text-sm">Room note (shown on Today and Housekeeping)</Label>
        <div className="flex gap-2"><Input id={`rn-${r.id}${compact ? "-c" : ""}`} className="h-9" disabled={!canAct} value={note ?? d.roomNote ?? ""} onChange={e => setNote(e.target.value)} placeholder="e.g. allergic to feather pillows" />
          {canAct && note !== null && <Button size="sm" onClick={saveNote}>Save note</Button>}</div>
      </div>
      {open.map((s: any) => <RequestLine key={s.id} s={s} canAct={canAct} onChanged={changed} />)}
      {!open.length && <p className="text-sm text-muted-foreground">No open requests. A guest's request (towels, cleaning, a repair) is added with Add request while they are in house.</p>}
      {done.length > 0 && (compact
        ? <details><summary className="cursor-pointer text-xs text-muted-foreground">Earlier requests ({done.length})</summary>{done.slice().reverse().map((s: any) => <RequestLine key={s.id} s={s} canAct={false} onChanged={changed} />)}</details>
        : done.slice().reverse().map((s: any) => <RequestLine key={s.id} s={s} canAct={false} onChanged={changed} />))}
      {canAct && inHouse && !form && <Button size="sm" variant="outline" className="h-8" onClick={openForm}>Add request</Button>}
      {form && <div className="grid gap-2 rounded-md bg-muted/40 p-2">
        <select aria-label="Kind of request" className={SELECT} value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value })}>
          <option value="cleaning">Cleaning: the room goes Dirty for housekeeping</option>
          <option value="amenity">Amenity (towels, extra bed): the room goes Dirty</option>
          <option value="charge">Hotel charge (Sulimha's list): added to the guest's charges when delivered</option>
          <option value="room_service">Room service from the café menu (an LHC order charged to the room in POS)</option>
        </select>
        {form.kind === "charge"
          ? <select aria-label="Charge" className={SELECT} value={form.chargeItemId} onChange={e => setForm({ ...form, chargeItemId: e.target.value })}>
              <option value="">Choose the charge…</option>{items.map(i => <option key={i.id} value={i.id}>{i.name} · Rs {Number(i.amount).toFixed(2)}</option>)}</select>
          : form.kind !== "cleaning" && <Input aria-label="Item" value={form.item} onChange={e => setForm({ ...form, item: e.target.value })} placeholder={form.kind === "room_service" ? "e.g. 2 Cappuccino, 1 Club sandwich" : "e.g. Fresh towels"} />}
        <div className={form.kind === "cleaning" ? "" : "grid grid-cols-[6rem_1fr] gap-2"}>
          {form.kind !== "cleaning" && <Input aria-label="Quantity" inputMode="decimal" value={form.quantity} onChange={e => setForm({ ...form, quantity: e.target.value })} />}
          <Input aria-label="Asked by" value={form.requestedBy} onChange={e => setForm({ ...form, requestedBy: e.target.value })} placeholder="Asked by" />
        </div>
        <Input aria-label="Note" value={form.note} onChange={e => setForm({ ...form, note: e.target.value })} placeholder={form.kind === "cleaning" ? "Note for housekeeping (e.g. after breakfast)" : "Note (optional)"} />
        {form.kind === "room_service" && <p className="text-sm text-muted-foreground">The café takes the order in POS and charges it to the room. It is LHC's sale: it shows as a Café bill in the guest's Bills, and Sulimha settles it with LHC.</p>}
        <div className="flex gap-2"><Button size="sm" disabled={busy} onClick={() => add(form)}>Save request</Button><Button size="sm" variant="ghost" onClick={() => setForm(null)}>Cancel</Button></div>
      </div>}
    </div>
  );
}

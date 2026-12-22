// Step 10 H4 (spec v4, section 10a): calendar sync with the booking platforms.
//   SyncToday        the Today page: double bookings (red), arrivals today still to complete, bookings to complete, platform
//                    holds to check (one tap: not a booking / it is a booking), "Cancelled on the platform?", failing feeds
//   PlatformPanel    the booking dialog: complete an imported booking; Keep or Cancel after a platform alert
//   CalendarSyncSettings  Settings: per room and platform, the export link (shown once) and the import link, and alert emails
// The server enforces every rule (lib/access.ts); the buttons only follow the access grid.
import { Why } from "@/components/ui/why";
import { askConfirm, askText } from "@/components/ui/ask";
import { useState, useEffect, useCallback, type ReactNode } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { GuestIdFields, emptyGuestId, guestIdBody, type GuestId } from "@/components/hotel/GuestIdFields";

const API_BASE = import.meta.env.VITE_API_BASE ?? "";
const SELECT = "h-9 rounded-md border border-input bg-background px-2 text-sm w-full";
async function call(path: string, method = "GET", body?: unknown) {
  const r = await fetch(`${API_BASE}/api${path}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw { status: r.status, ...(data ?? {}), error: data?.error ?? "Request failed" };
  return data;
}
const shortDay = (d: string) => new Date(`${String(d).slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const when = (t: string | null) => (t ? new Date(t).toLocaleString("en-GB", { timeZone: "Asia/Kathmandu", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "never");

// ───────────────────────────── the Today page ─────────────────────────────
export function SyncToday({ sync, canAct, onOpen, onChanged }: { sync: any; canAct: boolean; onOpen: (id: number) => void; onChanged: () => void }) {
  const { toast } = useToast();
  if (!sync) return null;
  const run = async (path: string, body: any, ok: string, open?: (out: any) => void) => {
    try { const out = await call(path, "POST", body); toast({ title: ok }); onChanged(); open?.(out); }
    catch (e: any) { toast({ title: "Not saved", description: e.error, variant: "destructive" }); }
  };
  const resolve = async (c: any) => {
    const note = await askText({ title: `Double booking: room ${c.room}`, body: `Night of ${shortDay(c.night)}.`, label: "What was done?", placeholder: `moved, cancelled on ${c.platform}, called the guest…`, confirm: "Mark as resolved" });
    if (note) run(`/hotel/ical/conflicts/${c.id}/resolve`, { note }, "Marked as resolved");
  };
  const Line = ({ children, action }: { children: ReactNode; action?: ReactNode }) => (
    <div className="flex items-center justify-between gap-2 py-2 border-b last:border-0 text-sm">{children}{action && <div className="flex gap-1.5 shrink-0">{action}</div>}</div>
  );
  const ResLine = ({ r, action }: { r: any; action?: ReactNode }) => (
    <Line action={action}>
      <button className="text-left min-w-0" onClick={() => onOpen(r.id)}>
        <p className="font-medium truncate">{r.room} · {r.platform}{r.bookingRef ? ` ${r.bookingRef}` : ""}</p>
        <p className="text-sm text-muted-foreground">{shortDay(r.arrival)} → {shortDay(r.departure)}{r.platformAlert ? ` · ${r.platformAlert}` : ""}</p>
      </button>
    </Line>
  );
  const later = sync.toComplete.filter((r: any) => !sync.arrivalsToComplete.some((a: any) => a.id === r.id));
  return (
    <div className="space-y-3 mt-3">
      {sync.conflicts.length > 0 && (
        <div role="alert" className="rounded-lg border-2 border-red-500 bg-red-50 dark:bg-red-950/40 p-4">
          <p className="font-semibold text-red-800 dark:text-red-200">Double booking: {sync.conflicts.length} night{sync.conflicts.length === 1 ? "" : "s"} sold twice</p>
          <p className="text-xs text-red-800/80 dark:text-red-200/80 mb-1">A platform sold a night this room already had. Neither booking was dropped: move one, or cancel it on the platform, then mark it resolved.</p>
          {sync.conflicts.map((c: any) => (
            <Line key={c.id} action={canAct && <Button size="sm" variant="outline" onClick={() => resolve(c)}>Resolved…</Button>}>
              <div className="min-w-0">
                <p className="font-medium">Room {c.room} · night of {shortDay(c.night)} · {c.platform}</p>
                <p className="text-xs">Already held by {c.heldBy}.{" "}
                  {c.heldReservationId && <button className="underline" onClick={() => onOpen(c.heldReservationId)}>Open it</button>}
                  {c.importedReservationId && <> · <button className="underline" onClick={() => onOpen(c.importedReservationId)}>Open {c.platform}'s</button></>}</p>
              </div>
            </Line>))}
        </div>)}
      {sync.failingFeeds.length > 0 && (
        <Card className={sync.failingFeeds.some((f: any) => f.dead) ? "border-red-400" : "border-amber-300"}><CardContent className="p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">Calendar sync problem</p>
          {sync.failingFeeds.map((f: any) => <Line key={f.id}><div><p className="font-medium">{f.platform} · room {f.room}{f.dead ? " · not read for 3 hours or more" : ""}</p><p className="text-sm text-muted-foreground">{f.lastError} · last read OK {when(f.lastOkAt)}. Until it works, {f.platform}'s bookings are not seen here.</p></div></Line>)}
        </CardContent></Card>)}
      <div className="grid gap-3 md:grid-cols-2">
        {sync.arrivalsToComplete.length > 0 && <Card className="border-red-300"><CardContent className="p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">Arrivals today still to complete <span className="text-foreground">{sync.arrivalsToComplete.length}</span></p>
          {sync.arrivalsToComplete.map((r: any) => <ResLine key={r.id} r={r} action={canAct && <Button size="sm" onClick={() => onOpen(r.id)}>Complete</Button>} />)}
          <p className="text-sm text-muted-foreground mt-1">Check-in waits until the guest's name (and the ID for a foreigner) is entered.</p>
        </CardContent></Card>}
        {later.length > 0 && <Card><CardContent className="p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">Bookings to complete <span className="text-foreground">{later.length}</span></p>
          {later.map((r: any) => <ResLine key={r.id} r={r} action={canAct && <Button size="sm" variant="outline" onClick={() => onOpen(r.id)}>Complete</Button>} />)}
        </CardContent></Card>}
        {sync.holds.length > 0 && <Card className="border-amber-300"><CardContent className="p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">Platform holds to check <span className="text-foreground">{sync.holds.length}</span></p>
          {sync.holds.map((h: any) => <Line key={h.eventId} action={canAct && <>
            <Button size="sm" variant="outline" onClick={() => run(`/hotel/ical/events/${h.eventId}/ignore`, {}, "Ignored: the nights are free again")}>Not a booking</Button>
            <Button size="sm" onClick={() => run(`/hotel/ical/events/${h.eventId}/booking`, {}, "Made a booking to complete", out => onOpen(out.id))}>It is a booking</Button></>}>
            <div className="min-w-0"><p className="font-medium truncate">{h.room} · {h.platform}</p><p className="text-sm text-muted-foreground">{shortDay(h.start)} → {shortDay(h.end)} · "{h.summary || "no text"}"{h.missing ? " · no longer in the platform's calendar" : ""}</p></div>
          </Line>)}
          <p className="text-sm text-muted-foreground mt-1">The platform's calendar shows these nights busy without saying why. Booking.com, Agoda and Vrbo send their bookings this way.</p>
        </CardContent></Card>}
        {sync.manualClose?.bookings.length > 0 && <Card className="border-amber-300"><CardContent className="p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">Close by hand on {sync.manualClose.platforms.join(" / ")} <span className="text-foreground">{sync.manualClose.bookings.length}</span></p>
          {sync.manualClose.bookings.map((r: any) => <ResLine key={r.id} r={r} action={canAct && <Button size="sm" variant="outline" onClick={() => run(`/hotel/reservations/${r.id}/manual-close`, {}, "Marked as closed there")}>Mark as closed there</Button>} />)}
          <p className="text-sm text-muted-foreground mt-1">{sync.manualClose.platforms.join(" and ")} have no calendar link: close this room for these dates in their extranet, then tick Done. New dates or a new room ask again.</p>
        </CardContent></Card>}
        {sync.platformAlerts.length > 0 && <Card className="border-amber-300"><CardContent className="p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">Cancelled or changed on the platform? <span className="text-foreground">{sync.platformAlerts.length}</span></p>
          {sync.platformAlerts.map((r: any) => <ResLine key={r.id} r={r} action={canAct && <Button size="sm" variant="outline" onClick={() => onOpen(r.id)}>Check</Button>} />)}
        </CardContent></Card>}
      </div>
    </div>
  );
}

// ───────────────────────────── the booking dialog ─────────────────────────────
export function PlatformPanel({ r, canAct, onChanged }: { r: any; canAct: boolean; onChanged: () => void }) {
  const { toast } = useToast();
  const [f, setF] = useState<any>({ guestName: "", phone: "", email: "", bookingRef: r.bookingRef ?? "", adults: r.adults, children: r.children });
  const [gid, setGid] = useState<GuestId>(emptyGuestId());
  if (!r.toComplete && !r.platformAlert) return r.source === "ical" ? <p className="text-sm text-muted-foreground">Imported from {r.channelName}'s calendar.</p> : null;
  const post = async (path: string, body: any, ok: string) => {
    try { await call(`/hotel/reservations/${r.id}${path}`, "POST", body); toast({ title: ok }); onChanged(); }
    catch (e: any) { toast({ title: "Not saved", description: e.error, variant: "destructive" }); }
  };
  const answer = async (action: "keep" | "cancel") => {
    const reason = await askText(action === "keep"
      ? { title: "Keep this booking?", label: "Why?", placeholder: "what the platform or the guest said", confirm: "Keep booking" }
      : { title: "Cancel this booking?", body: "Its nights are released.", label: "Why?", confirm: "Cancel booking", cancel: "Keep booking", danger: true });
    if (reason) post("/platform-alert", { action, reason }, action === "keep" ? "Kept" : "Cancelled");
  };
  return (
    <div className="space-y-3">
      {r.platformAlert && <div role="alert" className="rounded-md border border-amber-400 bg-amber-50 dark:bg-amber-950/40 p-3 space-y-2">
        <p className="font-medium">{r.platformAlert}</p>
        {canAct && <div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => answer("keep")}>Keep</Button>{r.status === "confirmed" && <Button size="sm" variant="destructive" onClick={() => answer("cancel")}>Cancel the booking</Button>}</div>}
      </div>}
      {r.toComplete && <div className="rounded-md border border-sky-300 bg-sky-50 dark:bg-sky-950/40 p-3 space-y-2">
        <p className="font-medium">From {r.channelName} (calendar sync), to complete</p>
        <p className="text-sm text-muted-foreground">The platform's calendar gives only the dates{r.notes ? `: ${r.notes}` : ""}. Enter the guest from the platform's extranet. Check-in waits until this is done.</p>
        {canAct && <>
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="space-y-1 sm:col-span-2"><Label htmlFor="pc-name">Guest's name</Label><Input id="pc-name" value={f.guestName} onChange={e => setF({ ...f, guestName: e.target.value })} /></div>
            <div className="space-y-1"><Label htmlFor="pc-phone">Phone (optional)</Label><Input id="pc-phone" inputMode="tel" value={f.phone} onChange={e => setF({ ...f, phone: e.target.value })} /></div>
            <div className="space-y-1"><Label htmlFor="pc-email">Email (optional)</Label><Input id="pc-email" type="email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} /></div>
            <div className="space-y-1"><Label htmlFor="pc-ref">{r.channelName}'s booking reference</Label><Input id="pc-ref" value={f.bookingRef} onChange={e => setF({ ...f, bookingRef: e.target.value })} /></div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1"><Label htmlFor="pc-ad">Adults</Label><Input id="pc-ad" type="number" min="1" value={f.adults} onChange={e => setF({ ...f, adults: e.target.value })} /></div>
              <div className="space-y-1"><Label htmlFor="pc-ch">Children</Label><Input id="pc-ch" type="number" min="0" value={f.children} onChange={e => setF({ ...f, children: e.target.value })} /></div>
            </div>
          </div>
          <GuestIdFields idPrefix="pc" value={gid} onChange={setGid} />
          <Button size="sm" disabled={!f.guestName.trim()} onClick={() => post("/complete", { ...f, adults: Number(f.adults), children: Number(f.children), ...guestIdBody(gid) }, "Booking completed")}>Save the guest</Button>
              <Why text={!f.guestName.trim() && "Type the guest's name first."} />
        </>}
      </div>}
    </div>
  );
}

// ───────────────────────────── Settings ─────────────────────────────
export function CalendarSyncSettings() {
  const { toast } = useToast();
  const [d, setD] = useState<any>(null);
  const [shown, setShown] = useState<Record<string, string>>({}); // export links shown once, by room:platform
  const [links, setLinks] = useState<Record<string, string>>({});
  const [roomId, setRoomId] = useState<number | null>(null);
  const [emails, setEmails] = useState("");
  const load = useCallback(() => call("/hotel/ical").then(x => { setD(x); setEmails(x.alertEmails ?? ""); setRoomId(r => r ?? x.rooms[0]?.id ?? null); }).catch((e: any) => toast({ title: "Could not load calendar sync", description: e.error, variant: "destructive" })), []);
  useEffect(() => { load(); }, [load]);
  if (!d) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const act = async (path: string, method: string, body: any, ok: string) => {
    try { const out = await call(path, method, body); toast({ title: ok }); await load(); return out; }
    catch (e: any) { toast({ title: "Not saved", description: e.error, variant: "destructive" }); return null; }
  };
  const room = d.rooms.find((x: any) => x.id === roomId);
  const key = (c: any) => `${roomId}:${c.id}`;
  const exp = (c: any) => d.exports.find((x: any) => x.tableId === roomId && x.channelId === c.id);
  const feed = (c: any) => d.feeds.find((x: any) => x.tableId === roomId && x.channelId === c.id);
  const keepLink = (c: any, out: any) => { if (out?.url) setShown(s => ({ ...s, [key(c)]: out.url })); };
  const copy = async (url: string) => { try { await navigator.clipboard.writeText(url); toast({ title: "Link copied" }); } catch { toast({ title: "Copy it by hand", description: url }); } };
  return (
    <div className="space-y-3">
      {!d.channels.length && <p className="text-sm text-amber-700">Add the platforms first (Channels, kind OTA).</p>}
      <div className="space-y-1">
        <Label htmlFor="cs-room">Room</Label>
        <select id="cs-room" className={SELECT} value={roomId ?? ""} onChange={e => setRoomId(Number(e.target.value))}>{d.rooms.map((r: any) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
      </div>
      {room && d.channels.map((c: any) => {
        const e = exp(c), f = feed(c), link = shown[key(c)];
        return (
          <div key={c.id} className="rounded-md border p-3 space-y-2">
            <p className="font-medium">{c.name} · room {room.name}</p>
            <div className="space-y-1">
              <p className="text-xs font-semibold text-muted-foreground">Export (paste into {c.name}: its "import calendar")</p>
              {link && <div className="flex gap-2"><Input readOnly value={link} aria-label="Export link" className="h-8 text-xs" /><Button size="sm" onClick={() => copy(link)}>Copy</Button></div>}
              {link && <p className="text-xs text-amber-700">Copy it now: it is shown only once.</p>}
              {e ? <div className="flex flex-wrap items-center gap-2 text-xs">
                  <Badge variant="secondary">link …{e.tokenHint}</Badge><span className="text-muted-foreground">read {e.readCount}× · last {when(e.lastReadAt)}</span>
                  <Button size="sm" variant="outline" onClick={async () => { if (await askConfirm({ title: "Make a new link?", body: `The old link stops working at once. Paste the new one into ${c.name}.`, confirm: "Make a new link" })) keepLink(c, await act(`/hotel/ical/exports/${e.id}/rotate`, "POST", {}, "New link made")); }}>Rotate</Button>
                  <Button size="sm" variant="outline" onClick={async () => (await askConfirm({ title: "Revoke this link?", body: `${c.name} can no longer read this room's busy dates.`, confirm: "Revoke link", danger: true })) && act(`/hotel/ical/exports/${e.id}/revoke`, "POST", {}, "Link revoked")}>Revoke</Button>
                </div>
                : <Button size="sm" variant="outline" onClick={async () => keepLink(c, await act("/hotel/ical/exports", "POST", { tableId: roomId, channelId: c.id }, "Link made"))}>Make the export link</Button>}
            </div>
            <div className="space-y-1">
              <p className="text-xs font-semibold text-muted-foreground">Import ({c.name}'s "export calendar" link, https): paste it in the box, then {f ? "Replace link" : "Add link"}</p>
              {f && <div className="flex flex-wrap items-center gap-2 text-xs">
                {f.lastError ? <Badge variant="destructive">{f.lastError}</Badge> : <Badge variant="secondary">OK {when(f.lastOkAt)} · {f.eventCount ?? 0} events</Badge>}
                <span className="text-muted-foreground">{f.urlHost}{f.failingSince ? ` · failing since ${when(f.failingSince)}` : ""}{f.active ? "" : " · paused"}</span>
                <select aria-label="Unrecognised events" className="h-8 rounded-md border border-input bg-background px-1 text-xs" value={f.unrecognised} onChange={ev => act(`/hotel/ical/feeds/${f.id}`, "PATCH", { unrecognised: ev.target.value }, "Saved")}>
                  <option value="hold">Unrecognised: hold for reception</option><option value="log">Unrecognised: log only</option>
                </select>
                <Button size="sm" variant="outline" onClick={() => act(`/hotel/ical/feeds/${f.id}/fetch`, "POST", {}, "Fetched")}>Fetch now</Button>
                <Button size="sm" variant="outline" onClick={() => act(`/hotel/ical/feeds/${f.id}`, "PATCH", { active: !f.active }, f.active ? "Paused" : "Resumed")}>{f.active ? "Pause" : "Resume"}</Button>
              </div>}
              <div className="flex gap-2">
                <Input aria-label={`${c.name} import link`} className="h-8 text-xs" placeholder={f ? "Paste a new link to replace it" : "https://…"} value={links[key(c)] ?? ""} onChange={ev => setLinks(l => ({ ...l, [key(c)]: ev.target.value }))} />
                <Button size="sm" disabled={!(links[key(c)] ?? "").trim()} onClick={async () => {
                  const url = links[key(c)].trim();
                  const ok = f ? await act(`/hotel/ical/feeds/${f.id}`, "PATCH", { url }, "Link replaced and read") : await act("/hotel/ical/feeds", "POST", { tableId: roomId, channelId: c.id, url }, "Link saved and read");
                  if (ok) setLinks(l => ({ ...l, [key(c)]: "" }));
                }}>{f ? "Replace link" : "Add link"}</Button>
              </div>
            </div>
          </div>);
      })}
      <div className="space-y-1">
        <Label htmlFor="cs-emails">Who is emailed about double bookings and dead feeds</Label>
        <div className="flex gap-2"><Input id="cs-emails" value={emails} placeholder="supervisor@example.com" onChange={e => setEmails(e.target.value)} /><Button size="sm" variant="outline" onClick={() => act("/hotel/ical/settings", "PATCH", { alertEmails: emails }, "Saved")}>Save</Button></div>
        <p className="text-sm text-muted-foreground">Also the owner's alert address. Now: {d.alertTo.length ? d.alertTo.join(", ") : "nobody (no email set)"}.</p>
      </div>
      <p className="text-sm text-muted-foreground">Platforms re-read calendars slowly (Airbnb every 3 hours, Vrbo every 30 minutes; we read theirs every 15 minutes), so a night can still be sold twice in between: the Today page shows it in red. Booking.com and Agoda offer calendar sync only for a room type with one room. Expedia (hotels) and Trip.com have none: enter their bookings with New booking.</p>
    </div>
  );
}

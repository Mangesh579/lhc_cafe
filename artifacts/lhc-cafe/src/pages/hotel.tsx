// Step 10 H1 (docs/specs/step10-hotel.md v2, section 4.9): the Hotel page replaces Room Stays. Sections and tabs since
// 2026-12-13: Front desk (Today, Rooms, Bookings, Housekeeping, Guests), Money, Books, Setup. Rooms, History and Guests are the Room Stays
// views as they were (pages/stays.tsx); the rest is new. No amounts other than room rates are shown here.
import { Why } from "@/components/ui/why";
import { askConfirm, askText } from "@/components/ui/ask";
import { useState, useEffect, useCallback, useMemo, type ReactNode } from "react";
import { HelpLink } from "@/components/HelpLink";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogSection } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/auth";
import { useLocation, useSearch } from "wouter";
import Stays from "@/pages/stays";
import { STATUS, StatusBadge } from "@/lib/hotelStatus";
import { useAccess } from "@/lib/access";
import { FolioDialog } from "@/components/hotel/Folio";
import { HotelRegisters } from "@/components/hotel/HotelRegisters";
import { GuestIdFields, emptyGuestId, guestIdBody, ID_TYPES, type GuestId } from "@/components/hotel/GuestIdFields";
import { askGuestId, GuestIdAskHost } from "@/components/hotel/GuestIdAsk";
import { SyncToday, PlatformPanel, CalendarSyncSettings } from "@/components/hotel/CalendarSync";
import { ServiceToday, ServiceHousekeeping, RequestsPanel } from "@/components/hotel/RoomService";
import { SheetImport } from "@/components/hotel/SheetImport";
import { CounterSales } from "@/components/hotel/CounterSales";
import { HotelReceivables, HotelCommissions, PayBadge, usePayStates } from "@/components/hotel/PlatformMoney";
import { SulimhaAccounts, DeskMoney } from "@/components/hotel/SulimhaAccounts";
import { StatusPill, stayStatus, STATUS_LOOK } from "@/components/hotel/Status";
import { hotelNav, resolveTab, TAB_LABEL, VIEW_LABEL, type TabKey } from "@/lib/hotelNav";

const API_BASE = import.meta.env.VITE_API_BASE ?? "";
const SELECT = "h-9 rounded-md border border-input bg-background px-2 text-sm w-full";
const nepalToday = () => new Date(Date.now() + 345 * 60000).toISOString().slice(0, 10);
const addDays = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const shortDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const weekday = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });
const money = (n: number | null | undefined, cur = "NPR") => n == null ? "—" : `${cur === "USD" ? "US$" : "Rs."} ${Number(n).toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(Math.round(Number(n) * 100) / 100) ? 0 : 2, maximumFractionDigits: 2 })}`; // QA part 3: paisa always two digits

// Like apiJson, but a refusal keeps the server's extra fields (needsOverride, needsConfirm, reservationId)
async function hotelApi(path: string, method = "GET", body?: unknown) {
  const r = await fetch(`${API_BASE}/api${path}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw { status: r.status, ...(data ?? {}), error: data?.error ?? "Request failed" };
  return data;
}

const RES_STATUS: Record<string, string> = { confirmed: "Confirmed", checked_in: "In house", checked_out: "Checked out", cancelled: "Cancelled", no_show: "No show" };

// Hotel UX (owner, 2026-12-13): four sections as big buttons, each with its tabs underneath. A role sees only the sections
// and tabs its access allows (the same rules as before); a section with one tab shows no sub-row. Calendar and Reservations
// are one "Bookings" tab (Calendar | List); History and Guests are one "Guests" tab (In house | Past stays | All guests). The
// address is /hotel?tab=..&view=..; old links (tab=calendar, reservations, history, guests) still land on the right view. The
// last section and tab are remembered per user (this browser).
const NAV_BTN = "min-h-10 shrink-0 rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export default function Hotel() {
  const { user } = useAuth();
  const { toast } = useToast();
  const role = (user?.role as string | undefined) ?? "";
  // page access: each tab follows its area in the admin's grid (Users > Page access); pressing Start, Done and Ready is the
  // Housekeeping action "Start, finish and mark rooms ready" (Build 15)
  const { can, access } = useAccess();
  const mayOverride = can("hotel_desk", "override"); // Build 11: the clean-before-check-in override
  const front = can("hotel_money");
  const nav = hotelNav(role, can), { sections, tabs, views } = nav;
  const [, navigate] = useLocation();
  const params = new URLSearchParams(useSearch());
  const rawTab = params.get("tab"), rawView = params.get("view");
  const memKey = `hotel_last:${user?.id ?? role}`;
  const remembered = (() => { try { return JSON.parse(localStorage.getItem(memKey) ?? "null") as { tab: string; view?: string } | null; } catch { return null; } })();
  const { tab, view, tabViews } = resolveTab(rawTab, rawView, remembered, nav);
  const known = role === "admin" || role === "housekeeping" || !!access; // the role's access has loaded
  const q = params.get("q") ?? "";
  const go = (t: TabKey, v?: string | null, extra = "") => navigate(`/hotel?tab=${t}${v ? `&view=${v}` : ""}${extra}`);
  useEffect(() => {
    if (!known || !tab) return;
    if (rawTab !== tab || (view && rawView !== view)) navigate(`/hotel?tab=${tab}${view ? `&view=${view}` : ""}${q ? `&q=${encodeURIComponent(q)}` : ""}`, { replace: true });
    try { localStorage.setItem(memKey, JSON.stringify({ tab, view })); } catch { /* private mode: nothing remembered */ }
  }, [known, rawTab, rawView, tab, view]);
  const section = sections.find(s => tab && s.tabs.includes(tab));
  const [openRes, setOpenRes] = useState<number | null>(null);
  const [newRes, setNewRes] = useState<{ tableId?: number; arrival?: string } | null>(null);
  const [folio, setFolio] = useState<number | null>(null);
  const [bump, setBump] = useState(0); // reload the open tab after a change
  const changed = () => setBump(b => b + 1);
  const canBook = can("hotel_desk", "edit");
  const [search, setSearch] = useState(q);
  useEffect(() => setSearch(q), [q]);
  const find = (e: React.FormEvent) => { e.preventDefault(); if (search.trim()) go("bookings", "list", `&q=${encodeURIComponent(search.trim())}`); };

  return (
    // at phone width every button on the page is at least 40px tall (tap targets, owner 2026-12-13)
    <div data-hotel-page className="p-4 md:p-6 max-w-7xl mx-auto space-y-4 max-sm:[&_button]:min-h-10">
      <div>
        <div className="flex items-center gap-1"><h1 className="text-2xl md:text-3xl font-serif font-bold">Hotel</h1>{tab && <HelpLink page={`hotel:${tab}`} />}</div>
        <p className="text-sm text-muted-foreground">Sulimha Durbar. Check-in from 1 PM, check-out by noon.</p>
      </div>
      {sections.length > 1 && <nav aria-label="Hotel sections" className="-mx-4 px-4 flex gap-2 overflow-x-auto pb-1 sm:mx-0 sm:px-0 sm:grid sm:grid-cols-4 sm:overflow-visible">
        {sections.map(s => <button key={s.key} aria-current={s === section ? "page" : undefined} onClick={() => go(s.tabs[0], views[s.tabs[0]]?.[0])}
          className={`${NAV_BTN} min-h-12 border px-4 text-base ${s === section ? "border-primary bg-primary text-primary-foreground shadow-sm" : "bg-card hover:bg-muted"}`}>{s.label}</button>)}
      </nav>}
      {section && section.tabs.length > 1 && <nav aria-label={`${section.label} tabs`} className="-mx-4 px-4 flex gap-1 overflow-x-auto border-b pb-1 sm:mx-0 sm:px-0 sm:flex-wrap sm:overflow-visible">
        {section.tabs.map(t => <button key={t} aria-current={t === tab ? "page" : undefined} onClick={() => go(t, views[t]?.[0])}
          className={`${NAV_BTN} ${t === tab ? "bg-muted text-foreground underline decoration-primary decoration-2 underline-offset-8" : "text-muted-foreground hover:text-foreground"}`}>{TAB_LABEL[t]}</button>)}
      </nav>}
      {section?.key === "front" && tab !== "housekeeping" && (canBook || can("hotel_desk")) && <div className="flex flex-wrap items-center gap-2">
        {canBook && <Button className="min-h-10" onClick={() => setNewRes({})}>+ New booking</Button>}
        {can("hotel_desk") && <form role="search" onSubmit={find} className="flex flex-1 min-w-[14rem] max-w-md gap-1.5">
          <Input aria-label="Find a booking: guest, room or booking reference" className="h-10" placeholder="Find: guest, room or booking ref" value={search} onChange={e => setSearch(e.target.value)} />
          <Button type="submit" variant="outline" className="min-h-10">Find</Button>
        </form>}
      </div>}
      {tabViews.length > 1 && <div role="group" aria-label={`${tab ? TAB_LABEL[tab] : ""} view`} className="inline-flex rounded-md border p-0.5 bg-muted/40">
        {tabViews.map(v => <button key={v} aria-pressed={v === view} onClick={() => go(tab!, v)} className={`${NAV_BTN} min-h-9 ${v === view ? "bg-background shadow-sm" : "text-muted-foreground"}`}>{VIEW_LABEL[v]}</button>)}
      </div>}
      {!tabs.length && known && <p className="text-sm text-muted-foreground">Your login has no Hotel tabs. Ask the admin (Users &gt; Page access).</p>}
      <div>
        {tab === "today" && <TodayTab key={bump} role={role} onOpen={setOpenRes} onBills={front ? setFolio : setOpenRes} onChanged={changed} onGo={go} />}
        {tab === "rooms" && <Stays key={bump} only="rooms" />}
        {tab === "bookings" && view === "calendar" && <CalendarTab key={bump} canBook={canBook} onOpen={setOpenRes} onNew={(tableId, arrival) => setNewRes({ tableId, arrival })} />}
        {tab === "bookings" && view === "list" && <ReservationsTab key={`${bump}:${q}`} q0={q} onOpen={setOpenRes} canBook={canBook} onNew={() => setNewRes({})} />}
        {tab === "housekeeping" && <HousekeepingTab role={role} />}
        {tab === "guests" && view === "inhouse" && <ReservationsTab key={`ih${bump}`} fixedView="in_house" onOpen={setOpenRes} canBook={false} onNew={() => {}} />}
        {tab === "guests" && view === "past" && <Stays key={bump} only="history" />}
        {tab === "guests" && view === "all" && <Stays key={bump} only="guests" />}
        {tab === "desk" && <><CounterSales key={`cs${bump}`} role={role} /><DeskMoney key={bump} role={role} /></>}
        {tab === "accounts" && <SulimhaAccounts role={role} />}
        {tab === "receivables" && <HotelReceivables key={bump} role={role} />}
        {tab === "commissions" && <HotelCommissions key={bump} role={role} />}
        {tab === "registers" && <HotelRegisters ird={role === "ird"} />}
        {tab === "settings" && <SettingsTab />}
        {tab === "fx" && <FxTab canEdit={can("usd_rate", "edit")} />}
      </div>
      {newRes && <NewReservation preset={newRes} role={role} onClose={() => setNewRes(null)} onSaved={(id) => { setNewRes(null); changed(); setOpenRes(id); }} />}
      {openRes && <ReservationDialog id={openRes} role={role} onClose={() => setOpenRes(null)} onChanged={changed} onFolio={front ? (id) => setFolio(id) : undefined} />}
      {folio && <FolioDialog id={folio} role={role} onClose={() => setFolio(null)} onChanged={changed} onCheckIn={fid => checkInFlow(fid, mayOverride, toast)} />}
      <GuestIdAskHost />
    </div>
  );
}

// owner, 2026-12-07: an OTA or agency booking may have no reference; it is flagged, never refused
const NoRef = ({ r }: { r: any }) => (r.channelKind === "ota" || r.channelKind === "agency") && !r.bookingRef ? <span className="ml-1 inline-block rounded-full border border-amber-300 px-1.5 text-[10px] font-medium text-amber-800">no booking reference</span> : null; // a span: it sits inside text lines

// Check in a reservation: asks for a reason when the room is not Ready (admin, supervisor), once for a shared phone, and
// (owner, 2026-12-07) for the main guest's ID in a dialog when it is missing; the ID goes with the check-in (one step).
// Used by the Today tab, the booking dialog (bookings typed, from the calendar sync or the sheet import) and the folio.
export async function checkInFlow(id: number, mayOverride: boolean, toast: any) {
  let body: any = {};
  for (let i = 0; i < 4; i++) {
    try { await hotelApi(`/hotel/reservations/${id}/check-in`, "POST", body); toast({ title: "Checked in" }); return true; }
    catch (e: any) {
      if (e.needsConfirm && await askConfirm({ title: "Check in anyway?", body: e.error, confirm: "Check in anyway" })) { body = { ...body, confirmShared: true }; continue; }
      if (e.needsOverride && mayOverride) { const why = await askText({ title: "Check in with a reason", body: e.error, label: "Reason", confirm: "Check in" }); if (why) { body = { ...body, overrideReason: why }; continue; } return false; }
      if (e.needsId) {
        const r = await hotelApi(`/hotel/reservations/${id}`).catch(() => null);
        const gid = await askGuestId(`Check in ${r?.guestName ?? "the guest"}${r?.room ? `, room ${r.room}` : ""}`, { nationality: body.nationality ?? r?.nationality, idType: body.idType ?? r?.idType, idNo: body.idNo ?? r?.idNo });
        if (!gid) return false;
        body = { ...body, ...gid }; continue;
      }
      toast({ title: "Not checked in", description: e.error, variant: "destructive" }); return false;
    }
  }
  return false;
}

function TodayTab({ role, onOpen, onBills, onChanged, onGo }: { role: string; onOpen: (id: number) => void; onBills: (id: number) => void; onChanged: () => void; onGo: (t: TabKey, v?: string | null) => void }) {
  const { toast } = useToast();
  const [d, setD] = useState<any>(null);
  const canAct = useAccess().can("hotel_desk", "edit"), mayOverride = useAccess().can("hotel_desk", "override");
  // migration 044: payment state badges (every room in house); since fix-speed-2 they come with Today (an older API: asked apart)
  const asked = usePayStates(d && !d.payStates ? (d.inHouse ?? []).map((r: any) => r.id) : []);
  const pay = d?.payStates ?? asked;
  const load = useCallback(() => hotelApi("/hotel/today").then(setD).catch((e: any) => toast({ title: "Could not load today", description: e.error, variant: "destructive" })), []);
  useEffect(() => { load(); }, [load]);
  if (!d) return <p className="text-sm text-muted-foreground py-6">Loading…</p>;
  const noShow = async (r: any) => {
    if (!(await askConfirm({ title: `Mark ${r.guestName} as a no-show?`, body: `Room ${r.room}, due ${r.arrival}. Every night of this booking is released, so the room can be sold again. A no-show can be reinstated within 24 hours if the nights are still free.`, confirm: "Mark as no-show", danger: true }))) return;
    try { await hotelApi(`/hotel/reservations/${r.id}/no-show`, "POST", {}); toast({ title: "Marked as no-show" }); onChanged(); }
    catch (e: any) { toast({ title: "Not changed", description: e.error, variant: "destructive" }); }
  };
  const Row = ({ r, action, bills }: { r: any; action?: ReactNode; bills?: boolean }) => (
    <div className="flex items-center justify-between gap-2 py-2 border-b last:border-0">
      <button className="text-left min-w-0 min-h-10" onClick={() => (bills ? onBills : onOpen)(r.id)}>
        <p className="font-medium truncate">{r.room} · {r.guestName} <StatusPill s={stayStatus(r, d.today)} /> <PayBadge s={pay[r.id]} /></p>
        <p className="text-sm text-muted-foreground">{r.adults + r.children} guest{r.adults + r.children === 1 ? "" : "s"} · {shortDay(r.arrival)} → {shortDay(r.departure)} · {r.channelName}{r.bookingRef ? ` ${r.bookingRef}` : ""}{r.breakfastIncluded ? " · breakfast" : ""}<NoRef r={r} />{r.late ? <span className="block text-amber-800">Late arrival: booked from {shortDay(r.arrival)}{r.dueUntil ? `, due until ${r.dueUntil.slice(11)} on ${shortDay(r.dueUntil.slice(0, 10))}` : ""}</span> : null}</p>
      </button>
      {action}
    </div>
  );
  const Box = ({ id, title, n, children, tone, empty }: { id?: string; title: string; n: number; children: ReactNode; tone?: string; empty?: string }) => (
    <Card id={id} className={`scroll-mt-4 ${tone ?? ""}`}><CardContent className="p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">{title} <span className="text-foreground">{n}</span></p>
      {n === 0 ? <p className="text-sm text-muted-foreground">{empty ?? "None."}</p> : children}
    </CardContent></Card>
  );
  const byId = new Map<number, any>((d.inHouse ?? []).map((r: any) => [r.id, r]));
  const toIssue = (d.billsToIssue ?? []).map((id: number) => byId.get(id)).filter(Boolean);
  const unpaid = (d.inHouse ?? []).filter((r: any) => ["unpaid", "part_paid"].includes(pay[r.id]?.state ?? ""));
  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  // the home screen's cards: each opens its list (below on Today, or the Guests tab for In house)
  const cards: { label: string; n: number; run: () => void; look: keyof typeof STATUS_LOOK }[] = [
    { label: "Arrivals", n: d.arrivals.length + d.overdueArrivals.length, run: () => jump("today-arrivals"), look: "arriving" },
    { label: "In house", n: d.inHouse.length, run: () => onGo("guests", "inhouse"), look: "in_house" },
    { label: "Departures", n: d.departures.length + d.overstays.length, run: () => jump("today-departures"), look: "departing" },
    { label: "Bills to issue", n: toIssue.length, run: () => jump("today-bills"), look: "part_paid" },
    { label: "Unpaid", n: unpaid.length, run: () => jump("today-unpaid"), look: "unpaid" },
  ];
  return (<>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5 mb-3">
      {cards.map(c => <button key={c.label} onClick={c.run} className="min-h-20 rounded-lg border bg-card p-3 text-left shadow-sm transition-[box-shadow,transform] hover:shadow-md active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="flex items-center justify-between gap-2"><span className="text-sm font-medium">{c.label}</span><span className={`h-2.5 w-2.5 rounded-full ${STATUS_LOOK[c.look].bar.split(" ")[0]}`} aria-hidden /></span>
        <span className="block text-3xl font-semibold tabular-nums">{c.n}</span>
      </button>)}
    </div>
    <SyncToday sync={d.sync} canAct={canAct} onOpen={onOpen} onChanged={onChanged} />
    <ServiceToday service={d.service} canAct={canAct} onOpen={onOpen} onChanged={load} />
    <div className="grid gap-3 md:grid-cols-2 mt-3">
      <Box id="today-arrivals" title="Arriving tonight" n={d.arrivals.length} empty="No arrivals today. A new booking for tonight is made with + New booking.">{d.arrivals.map((r: any) => <Row key={r.id} r={r} action={canAct && <Button size="sm" onClick={async () => { if (await checkInFlow(r.id, mayOverride, toast)) onChanged(); }}>{r.late ? "Check in (late arrival)" : "Check in"}</Button>} />)}</Box>
      <Box id="today-departures" title="Leaving today" n={d.departures.length} empty="Nobody leaves today.">{d.departures.map((r: any) => <Row key={r.id} r={r} bills />)}<p className="text-sm text-muted-foreground mt-1">Tap a guest to open their Bills: issue the bills, take the payment and check out there.</p></Box>
      <Box id="today-bills" title="Bills to issue" n={toIssue.length} empty="No bill waiting: every guest leaving today is billed.">{toIssue.map((r: any) => <Row key={r.id} r={r} bills />)}</Box>
      <Box id="today-unpaid" title="Unpaid (in house)" n={unpaid.length} empty="Every guest in house has paid what is billed.">{unpaid.map((r: any) => <Row key={r.id} r={r} bills />)}</Box>
      {d.overstays.length > 0 && <Box title="Overstaying (room stays blocked)" n={d.overstays.length} tone="border-red-300">{d.overstays.map((r: any) => <Row key={r.id} r={r} bills />)}</Box>}
      {d.overdueArrivals.length > 0 && <Box title="Did not arrive" n={d.overdueArrivals.length} tone="border-amber-300">{d.overdueArrivals.map((r: any) => <Row key={r.id} r={r} action={canAct && <div className="flex flex-col gap-1 items-end sm:flex-row sm:items-center"><Button size="sm" onClick={async () => { if (await checkInFlow(r.id, mayOverride, toast)) onChanged(); }}>Check in (late arrival)</Button><Button size="sm" variant="outline" onClick={() => noShow(r)}>No-show</Button></div>} />)}</Box>}
      <Box title="Rooms to clean" n={d.roomsToClean.length} empty="Every room is clean."><div className="flex flex-wrap gap-2 pt-1">{d.roomsToClean.map((r: any) => <span key={r.id} className="text-sm">{r.name} <StatusBadge s={r.status} /></span>)}</div></Box>
      <Card><CardContent className="p-4 text-sm space-y-1">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Breakfast (included)</p>
        <p>This morning: <strong>{d.breakfast.thisMorning}</strong> · Tomorrow morning: <strong>{d.breakfast.tomorrow}</strong></p>
        <p className="text-sm text-muted-foreground">Guests who sleep here with breakfast included. In house now: {d.inHouse.length} room{d.inHouse.length === 1 ? "" : "s"}.</p>
        {d.outOfOrder.length > 0 && <p className="text-xs">Out of order: {d.outOfOrder.map((r: any) => r.name).join(", ")}</p>}
      </CardContent></Card>
    </div>
  </>);
}

function CalendarTab({ canBook, onOpen, onNew }: { canBook: boolean; onOpen: (id: number) => void; onNew: (tableId: number, arrival: string) => void }) {
  const { toast } = useToast();
  const [from, setFrom] = useState(addDays(nepalToday(), -1));
  const [d, setD] = useState<any>(null);
  useEffect(() => { hotelApi(`/hotel/calendar?from=${from}&days=14`).then(setD).catch((e: any) => toast({ title: "Could not load the calendar", description: e.error, variant: "destructive" })); }, [from]);
  const days = useMemo(() => Array.from({ length: 14 }, (_, i) => addDays(from, i)), [from]);
  if (!d) return <p className="text-sm text-muted-foreground py-6">Loading…</p>;
  const resById = new Map<number, any>(d.reservations.map((r: any) => [r.id, r]));
  const blockById = new Map<number, any>(d.blocks.map((b: any) => [b.id, b]));
  const cell = new Map<string, any>(d.nights.map((n: any) => [`${n.tableId}:${n.night}`, n]));
  const colour = (r: any) => STATUS_LOOK[stayStatus(r, d.today)].bar; // the same colours as every status pill
  return (
    <div className="space-y-2 mt-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" className="min-h-10" onClick={() => setFrom(addDays(from, -7))}>← Previous week</Button>
        <Button variant="outline" className="min-h-10" onClick={() => setFrom(addDays(nepalToday(), -1))}>This week</Button>
        <Button variant="outline" className="min-h-10" onClick={() => setFrom(addDays(from, 7))}>Next week →</Button>
        <div className="flex flex-wrap gap-2 text-xs ml-auto">
          {(["booked", "in_house", "departing", "checked_out"] as const).map(k => <span key={k} className="flex items-center gap-1"><i className={`w-3 h-3 rounded ${STATUS_LOOK[k].bar}`} />{STATUS_LOOK[k].label}</span>)}
          <span className="flex items-center gap-1"><i className="w-3 h-3 rounded bg-solid-zinc-700" />Blocked</span>
          <span className="flex items-center gap-1"><i className="w-3 h-3 rounded bg-solid-red-500" />Overstay</span>
        </div>
      </div>
      <Card><CardContent className="p-0 overflow-x-auto">
        <table className="text-xs border-separate border-spacing-0 min-w-max">
          <thead><tr>
            <th className="sticky left-0 z-10 bg-card px-2 py-1.5 text-left border-b">Room</th>
            {days.map(n => <th key={n} className={`px-1 py-1.5 border-b font-medium w-16 ${n === d.today ? "bg-primary/10" : ""}`}><div>{weekday(n)}</div><div className="text-muted-foreground font-normal">{shortDay(n)}</div></th>)}
          </tr></thead>
          <tbody>
            {d.rooms.map((rm: any) => (
              <tr key={rm.id}>
                <td className="sticky left-0 z-10 bg-card px-2 py-1 border-b whitespace-nowrap"><span className="font-semibold">{rm.name}</span> <span className="text-muted-foreground hidden sm:inline">{rm.typeName ?? "no type"}</span></td>
                {days.map((n, i) => {
                  const c = cell.get(`${rm.id}:${n}`);
                  const over = !c && d.overstays.find((o: any) => o.tableId === rm.id && n === d.today);
                  if (c?.reservationId) {
                    const r = resById.get(c.reservationId);
                    const first = i === 0 || cell.get(`${rm.id}:${days[i - 1]}`)?.reservationId !== c.reservationId;
                    return <td key={n} className="border-b p-0.5"><button title={`${r?.guestName} · ${RES_STATUS[r?.status] ?? ""}`} onClick={() => onOpen(c.reservationId)} className={`w-full h-8 rounded px-1 text-left truncate ${colour(r ?? {})}`}>{first ? r?.guestName : ""}</button></td>;
                  }
                  if (c?.blockId) return <td key={n} className="border-b p-0.5"><div title={blockById.get(c.blockId)?.reason} className="w-full h-8 rounded bg-solid-zinc-700 text-white px-1 truncate leading-8">{i === 0 || !cell.get(`${rm.id}:${days[i - 1]}`)?.blockId ? "Blocked" : ""}</div></td>;
                  if (over) return <td key={n} className="border-b p-0.5"><div title={`Overstay since ${over.since}`} className="w-full h-8 rounded bg-solid-red-500 text-white px-1 truncate leading-8">{over.guest}</div></td>;
                  return <td key={n} className="border-b p-0.5">{canBook && n >= d.today ? <button aria-label={`Book room ${rm.name} from ${n}`} onClick={() => onNew(rm.id, n)} className="w-full h-8 rounded hover:bg-muted" /> : <div className="h-8" />}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent></Card>
      <p className="text-sm text-muted-foreground">Tap a free night to book it, or a booking to open it. Bookings move with the Move and Change dates buttons in the booking.</p>
    </div>
  );
}

function ReservationsTab({ onOpen, q0 = "", fixedView, canBook, onNew }: { onOpen: (id: number) => void; q0?: string; fixedView?: string; canBook: boolean; onNew: () => void }) {
  const { toast } = useToast();
  const [view, setView] = useState(fixedView ?? (q0 ? "all" : "upcoming")); // a search from the top box looks in every booking
  const [q, setQ] = useState(q0);
  const [today, setToday] = useState(nepalToday()); // replaced by the server's day with the list (never the PC's clock)
  const [rows, setRows] = useState<any[] | null>(null);
  useEffect(() => {
    const t = setTimeout(() => hotelApi(`/hotel/reservations?view=${view}&q=${encodeURIComponent(q.trim())}`).then(d => { setRows(d.reservations); if (d.today) setToday(d.today); }).catch((e: any) => toast({ title: "Could not load", description: e.error, variant: "destructive" })), 250);
    return () => clearTimeout(t);
  }, [view, q]);
  return (
    <div className="space-y-3 mt-3">
      <div className="flex flex-wrap gap-2">
        {!fixedView && <select aria-label="Which bookings" className={`${SELECT} h-10 w-44`} value={view} onChange={e => setView(e.target.value)}>
          <option value="upcoming">Upcoming</option><option value="in_house">In house</option><option value="past">Checked out</option><option value="cancelled">Cancelled and no-shows</option><option value="all">All</option>
        </select>}
        <Input aria-label="Filter this list" className="h-10 w-64" placeholder="Filter: guest, phone, reference or room" value={q} onChange={e => setQ(e.target.value)} />
      </div>
      <Card><CardContent className="p-0 overflow-x-auto">
        <table className="w-full text-sm min-w-[720px]">
          <thead className="text-xs text-muted-foreground bg-muted/40"><tr><th className="px-3 py-2 text-left">#</th><th className="px-3 py-2 text-left">Guest</th><th className="px-3 py-2 text-left">Room</th><th className="px-3 py-2 text-left">Dates</th><th className="px-3 py-2 text-left">Channel</th><th className="px-3 py-2 text-left">Status</th></tr></thead>
          <tbody className="divide-y">
            {rows === null && <tr><td colSpan={6} className="px-3 py-3 text-muted-foreground">Loading…</td></tr>}
            {rows?.length === 0 && <tr><td colSpan={6} className="px-3 py-4 text-muted-foreground">{q.trim() ? <>No booking matches "{q.trim()}". Check the spelling or search by phone or room{view !== "all" && !fixedView ? <>, or <button className="underline min-h-10" onClick={() => setView("all")}>look in all bookings</button></> : null}.</>
              : fixedView === "in_house" ? "Nobody is in house. Guests appear here after check-in (Today or Rooms)." : <>No bookings here.{canBook ? <> <button className="underline min-h-10" onClick={onNew}>Make a new booking</button>.</> : null}</>}</td></tr>}
            {rows?.map(r => (
              <tr key={r.id} className="hover:bg-muted/40 cursor-pointer" onClick={() => onOpen(r.id)}>
                <td className="px-3 py-2 text-muted-foreground">{r.id}</td>
                <td className="px-3 py-2 font-medium">{r.guestName}<span className="block text-xs text-muted-foreground font-normal">{r.guestPhone ?? ""}</span></td>
                <td className="px-3 py-2">{r.room}</td>
                <td className="px-3 py-2 whitespace-nowrap">{shortDay(r.arrival)} → {shortDay(r.departure)}</td>
                <td className="px-3 py-2">{r.channelName}<NoRef r={r} />{r.bookingRef ? <span className="block text-xs text-muted-foreground">{r.bookingRef}</span> : null}</td>
                <td className="px-3 py-2"><StatusPill s={stayStatus(r, today)} />{r.backfilled ? <span className="block text-xs text-muted-foreground">from before bookings</span> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent></Card>
    </div>
  );
}

function useSetup() {
  const [s, setS] = useState<any>(null);
  const load = useCallback(() => hotelApi("/hotel/setup").then(setS).catch(() => setS(null)), []);
  useEffect(() => { load(); }, [load]);
  return { setup: s, reload: load };
}

function NewReservation({ preset, role, onClose, onSaved }: { preset: { tableId?: number; arrival?: string }; role: string; onClose: () => void; onSaved: (id: number) => void }) {
  const { toast } = useToast();
  const mayBed = useAccess().can("hotel_desk", "extra_bed"); // Build 11: Allow an extra bed
  const { setup } = useSetup();
  const arrival0 = preset.arrival ?? nepalToday();
  const [f, setF] = useState<any>({ guestName: "", phone: "", email: "", arrival: arrival0, departure: addDays(arrival0, 1), adults: "2", children: "0", channelId: "", bookingRef: "", platformRoomName: "", tableId: preset.tableId ? String(preset.tableId) : "", currency: "NPR", rate: "", breakfastIncluded: true, extraBed: false, notes: "" });
  const [avail, setAvail] = useState<any[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [gid, setGid] = useState<GuestId>(emptyGuestId());
  const set = (k: string, v: any) => setF((x: any) => ({ ...x, [k]: v }));
  useEffect(() => {
    if (!(f.departure > f.arrival)) { setAvail(null); return; }
    hotelApi(`/hotel/availability?from=${f.arrival}&to=${f.departure}`).then(d => setAvail(d.rooms)).catch(() => setAvail(null));
  }, [f.arrival, f.departure]);
  const channel = setup?.channels.find((c: any) => String(c.id) === String(f.channelId));
  const needsRef = channel && (channel.kind === "ota" || channel.kind === "agency");
  const mapped = setup?.map.filter((m: any) => m.active !== false && String(m.channelId) === String(f.channelId)) ?? [];
  const typeFilter = mapped.find((m: any) => m.platformRoomName === f.platformRoomName)?.roomTypeId;
  const rooms = (avail ?? []).filter((r: any) => !typeFilter || r.roomTypeId === typeFilter);
  const guests = Number(f.adults) + Number(f.children);
  const save = async () => {
    setBusy(true);
    try {
      const d = await hotelApi("/hotel/reservations", "POST", { ...f, ...guestIdBody(gid), tableId: Number(f.tableId), adults: Number(f.adults), children: Number(f.children), channelId: f.channelId ? Number(f.channelId) : undefined, rate: f.rate === "" ? null : Number(f.rate) });
      toast({ title: `Booking #${d.id} saved`, description: d.nightsWithoutRate ? `${d.nightsWithoutRate} night(s) have no rate yet.` : undefined });
      onSaved(d.id);
    } catch (e: any) { toast({ title: "Not booked", description: e.error, variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return (
    <Dialog open onOpenChange={o => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>New booking</DialogTitle></DialogHeader>
        <div className="space-y-3 py-1">
          <DialogSection>The stay</DialogSection>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1"><Label htmlFor="nr-arr">Arrival</Label><Input id="nr-arr" type="date" min={nepalToday()} value={f.arrival} onChange={e => { set("arrival", e.target.value); if (f.departure <= e.target.value) set("departure", addDays(e.target.value, 1)); }} /></div>
            <div className="space-y-1"><Label htmlFor="nr-dep">Departure</Label><Input id="nr-dep" type="date" min={addDays(f.arrival, 1)} value={f.departure} onChange={e => set("departure", e.target.value)} /></div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1"><Label htmlFor="nr-ch">Channel</Label>
              <select id="nr-ch" className={SELECT} value={f.channelId} onChange={e => { set("channelId", e.target.value); set("platformRoomName", ""); }}>
                <option value="">Direct</option>{setup?.channels.filter((c: any) => c.active && c.kind !== "walk_in" && c.kind !== "direct").map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select></div>
            {needsRef && <div className="space-y-1"><Label htmlFor="nr-ref">{channel.name} reference (if you have it)</Label><Input id="nr-ref" value={f.bookingRef} onChange={e => set("bookingRef", e.target.value)} /></div>}
          </div>
          {mapped.length > 0 && <div className="space-y-1"><Label htmlFor="nr-prn">{channel?.name} room name</Label>
            <select id="nr-prn" className={SELECT} value={f.platformRoomName} onChange={e => set("platformRoomName", e.target.value)}><option value="">Any room</option>{mapped.map((m: any) => <option key={m.id} value={m.platformRoomName}>{m.platformRoomName}</option>)}</select></div>}
          <div className="space-y-1"><Label htmlFor="nr-room">Room</Label>
            <select id="nr-room" className={SELECT} value={f.tableId} onChange={e => set("tableId", e.target.value)}>
              <option value="">Choose a free room…</option>
              {rooms.map((r: any) => <option key={r.id} value={r.id} disabled={!r.free || (r.pax != null && guests > r.pax + (f.extraBed ? 1 : 0))}>{r.name} · {r.typeName ?? "no type"}{r.pax ? ` (${r.pax})` : ""}{r.free ? "" : r.inHouse ? " · guest in house" : " · booked"}</option>)}
            </select>
            {avail === null && <p className="text-sm text-muted-foreground">Choose the dates to see the free rooms.</p>}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1"><Label htmlFor="nr-ad">Adults</Label><Input id="nr-ad" type="number" min="1" value={f.adults} onChange={e => set("adults", e.target.value)} /></div>
            <div className="space-y-1"><Label htmlFor="nr-ch2">Children</Label><Input id="nr-ch2" type="number" min="0" value={f.children} onChange={e => set("children", e.target.value)} /></div>
          </div>
          {mayBed && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.extraBed} onChange={e => set("extraBed", e.target.checked)} /> Extra bed (one guest above the room's limit)</label>}
          <DialogSection>The guest</DialogSection>
          <div className="space-y-1"><Label htmlFor="nr-name">Guest name *</Label><Input id="nr-name" value={f.guestName} onChange={e => set("guestName", e.target.value)} /></div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1"><Label htmlFor="nr-ph">Phone</Label><Input id="nr-ph" value={f.phone} onChange={e => set("phone", e.target.value)} /></div>
            <div className="space-y-1"><Label htmlFor="nr-em">Email</Label><Input id="nr-em" value={f.email} onChange={e => set("email", e.target.value)} /></div>
          </div>
          <p className="text-sm text-muted-foreground">A phone that belongs to a customer puts the booking on their record; otherwise the guest is added as a new hotel guest.</p>
          <GuestIdFields idPrefix="nr" value={gid} onChange={setGid} />
          <DialogSection>Price and notes</DialogSection>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div className="space-y-1"><Label htmlFor="nr-cur">Currency</Label><select id="nr-cur" className={SELECT} value={f.currency} onChange={e => set("currency", e.target.value)}><option value="NPR">NPR</option><option value="USD">USD</option></select></div>
            <div className="space-y-1 col-span-2"><Label htmlFor="nr-rate">Rate per night (optional)</Label><Input id="nr-rate" type="number" min="0" step="0.01" value={f.rate} onChange={e => set("rate", e.target.value)} placeholder="from the rate table" /></div>
          </div>
          <p className="text-sm text-muted-foreground">Rates are the final price. Leave empty to use the rate table. A different rate on a direct booking needs the admin; an OTA's contract rate can be typed.</p>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.breakfastIncluded} onChange={e => set("breakfastIncluded", e.target.checked)} /> Breakfast included</label>
          <div className="space-y-1"><Label htmlFor="nr-notes">Notes</Label><Input id="nr-notes" value={f.notes} onChange={e => set("notes", e.target.value)} placeholder="e.g. airport pickup, late arrival" /></div>
        </div>
        <DialogFooter className="items-center">
          {!busy && (!f.tableId || !f.guestName.trim()) && <p className="text-sm text-muted-foreground sm:mr-auto">{!f.tableId ? "Choose a room first." : "Type the guest's name first."}</p>}
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={busy || !f.guestName.trim() || !f.tableId} onClick={save}>{busy ? "Saving…" : "Save booking"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReservationDialog({ id, role, onClose, onChanged, onFolio }: { id: number; role: string; onClose: () => void; onChanged: () => void; onFolio?: (id: number) => void }) {
  const { toast } = useToast();
  const { user } = useAuth();
  const [r, setR] = useState<any>(null);
  const [mode, setMode] = useState<"" | "dates" | "move" | "edit">("");
  const [form, setForm] = useState<any>({});
  const [rooms, setRooms] = useState<any[]>([]);
  const canAct = useAccess().can("hotel_desk", "edit"), mayOverride = useAccess().can("hotel_desk", "override");
  const { setup } = useSetup();
  const load = useCallback(() => hotelApi(`/hotel/reservations/${id}`).then(setR).catch((e: any) => toast({ title: "Could not load the booking", description: e.error, variant: "destructive" })), [id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (mode !== "move" || !r) return;
    const from = r.status === "checked_in" && nepalToday() > r.arrival ? nepalToday() : r.arrival;
    hotelApi(`/hotel/availability?from=${from}&to=${r.departure}&except=${id}`).then(d => setRooms(d.rooms.filter((x: any) => x.id !== r.tableId))).catch(() => setRooms([]));
  }, [mode]);
  const act = async (path: string, body: any, ok: string) => {
    try { await hotelApi(`/hotel/reservations/${id}${path}`, path === "" ? "PATCH" : "POST", body); toast({ title: ok }); setMode(""); await load(); onChanged(); }
    catch (e: any) {
      if (e.needsOverride && mayOverride) { const why = await askText({ title: "A reason is needed", body: e.error, label: "Reason", confirm: "Go ahead with this reason" }); if (why) return act(path, { ...body, overrideReason: why }, ok); return; }
      toast({ title: "Not saved", description: e.error, variant: "destructive" });
    }
  };
  if (!r) return null;
  const today = nepalToday();
  return (
    <Dialog open onOpenChange={o => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>Booking #{r.id} · {r.guestName}</DialogTitle></DialogHeader>
        <div className="space-y-3 text-sm">
          <div className="flex flex-wrap gap-2 items-center"><Badge variant={r.status === "checked_in" ? "default" : "secondary"}>{RES_STATUS[r.status]}</Badge><span>Room <strong>{r.room}</strong></span><span>{shortDay(r.arrival)} → {shortDay(r.departure)} ({r.nights.length} night{r.nights.length === 1 ? "" : "s"})</span></div>
          <PlatformPanel r={r} canAct={canAct} onChanged={async () => { await load(); onChanged(); }} />
          <RequestsPanel r={r} canAct={canAct} onChanged={onChanged} user={user?.username} />
          <div className="grid grid-cols-2 gap-x-4 gap-y-1">
            <span className="text-muted-foreground">Guests</span><span>{r.adults} adult{r.adults === 1 ? "" : "s"}{r.children ? `, ${r.children} child${r.children === 1 ? "" : "ren"}` : ""}{r.extraBed ? " + extra bed" : ""}</span>
            <span className="text-muted-foreground">Phone</span><span>{r.guestPhone ?? "—"}</span>
            <span className="text-muted-foreground">Nationality, ID</span><span>{r.nationality ?? "not asked yet"}{r.idNo ? ` · ${ID_TYPES.find(([v]) => v === r.idType)?.[1] ?? r.idType} ${r.idNo}` : ""}</span>
            <span className="text-muted-foreground">Channel</span><span>{r.channelName}{r.bookingRef ? ` · ${r.bookingRef}` : ""}{r.platformRoomName ? ` · "${r.platformRoomName}"` : ""}<NoRef r={r} /></span>
            <span className="text-muted-foreground">Who collects</span><span>{r.collectModel === "ota_collects" ? "The OTA collects" : "The hotel collects"}{r.commissionPct != null ? ` · commission ${Number(r.commissionPct)}%` : ""}</span>
            <span className="text-muted-foreground">Breakfast</span><span>{r.breakfastIncluded ? "Included" : "Not included"}</span>
            <span className="text-muted-foreground">Rate</span><span>{r.nights.length && r.nightsWithoutRate < r.nights.length ? `${money(r.total, r.currency)} for ${r.nights.length - r.nightsWithoutRate} night(s)` : "not set yet"}{r.nightsWithoutRate ? <span className="text-amber-700"> · {r.nightsWithoutRate} night(s) without a rate</span> : null}</span>
            {r.estimate && <><span className="text-muted-foreground">In NPR</span><span>{r.estimate.npr != null ? <>{money(r.estimate.npr)} <span className="text-xs text-muted-foreground">at Rs. {r.estimate.sell} (NRB selling{r.estimate.carriedFrom ? `, carried from ${r.estimate.carriedFrom}` : ""}) · estimate until invoiced</span></> : r.estimate.note}</span></>}
            {r.notes && <><span className="text-muted-foreground">Notes</span><span>{r.notes}</span></>}
            {r.cancelReason && <><span className="text-muted-foreground">Reason</span><span>{r.cancelReason}</span></>}
          </div>

          {mode === "dates" && <div className="rounded-md border p-3 space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1"><Label htmlFor="rd-arr">Arrival</Label><Input id="rd-arr" type="date" disabled={r.status === "checked_in"} value={form.arrival} onChange={e => setForm({ ...form, arrival: e.target.value })} /></div>
              <div className="space-y-1"><Label htmlFor="rd-dep">Departure</Label><Input id="rd-dep" type="date" value={form.departure} onChange={e => setForm({ ...form, departure: e.target.value })} /></div>
            </div>
            <Button size="sm" onClick={() => act("/dates", r.status === "checked_in" ? { departure: form.departure } : form, "Dates changed")}>Save dates</Button>
          </div>}
          {mode === "move" && <div className="rounded-md border p-3 space-y-2">
            <Label htmlFor="rd-room">Move to</Label>
            <select id="rd-room" className={SELECT} value={form.tableId ?? ""} onChange={e => setForm({ ...form, tableId: e.target.value })}>
              <option value="">Choose a room…</option>{rooms.map(x => <option key={x.id} value={x.id} disabled={!x.free}>{x.name} · {x.typeName ?? "no type"}{x.free ? "" : " · not free"}{r.status === "checked_in" && x.free ? ` · ${x.status}` : ""}</option>)}
            </select>
            {r.status === "checked_in" && <p className="text-sm text-muted-foreground">The guest moves from tonight. The old room becomes Dirty; the new room must be Ready.</p>}
            <Button size="sm" disabled={!form.tableId} onClick={() => act("/move", { tableId: Number(form.tableId) }, "Moved")}>Move</Button>
              <Why text={!form.tableId && "Choose the new room first."} />
          </div>}
          {mode === "edit" && <div className="rounded-md border p-3 space-y-2">
            <div className="space-y-1"><Label htmlFor="rd-name">Guest's name</Label><Input id="rd-name" value={form.guestName} disabled={r.invoiceCount > 0 && role !== "admin"} onChange={e => setForm({ ...form, guestName: e.target.value })} /></div>
            {r.invoiceCount > 0 && <p className="text-sm text-muted-foreground text-pretty">{role === "admin" ? "A bill is issued: a new name needs a reason. " : "A bill is issued: only the admin can change the name. "}Issued invoices keep the old name; use a credit note and re-issue if the invoice must change.</p>}
            {r.invoiceCount > 0 && role === "admin" && form.guestName.trim() !== (r.guestName ?? "") && <div className="space-y-1"><Label htmlFor="rd-why">Reason for the new name</Label><Input id="rd-why" value={form.reason} onChange={e => setForm({ ...form, reason: e.target.value })} /></div>}
            <div className="space-y-1"><Label htmlFor="rd-ch">Channel</Label>
              <select id="rd-ch" className={SELECT} value={form.channelId} disabled={r.source === "ical"} onChange={e => setForm({ ...form, channelId: e.target.value })}>
                {(setup?.channels ?? []).filter((c: any) => c.active || c.id === r.channelId).map((c: any) => <option key={c.id} value={String(c.id)}>{c.name}</option>)}
              </select>
              {r.source === "ical" ? <p className="text-sm text-muted-foreground">Imported from the platform's calendar: the channel stays.</p>
                : form.channelId !== String(r.channelId) && <p className="text-sm text-muted-foreground text-pretty">The new channel's who-collects and commission % apply (a % typed on this booking stays). Refused once a bill, an amount owed by a payer, a commission or a settlement is recorded.</p>}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1"><Label htmlFor="rd-ad">Adults</Label><Input id="rd-ad" type="number" min="1" value={form.adults} onChange={e => setForm({ ...form, adults: e.target.value })} /></div>
              <div className="space-y-1"><Label htmlFor="rd-chn">Children</Label><Input id="rd-chn" type="number" min="0" value={form.children} onChange={e => setForm({ ...form, children: e.target.value })} /></div>
            </div>
            <div className="space-y-1"><Label htmlFor="rd-ref">Booking reference</Label><Input id="rd-ref" value={form.bookingRef} onChange={e => setForm({ ...form, bookingRef: e.target.value })} /></div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1"><Label htmlFor="rd-col">Who collects</Label><select id="rd-col" className={SELECT} value={form.collectModel} onChange={e => setForm({ ...form, collectModel: e.target.value })}><option value="hotel_collects">The hotel</option><option value="ota_collects">The OTA</option></select></div>
              <div className="space-y-1"><Label htmlFor="rd-com">Commission %</Label><Input id="rd-com" type="number" min="0" max="100" step="0.01" value={form.commissionPct} onChange={e => setForm({ ...form, commissionPct: e.target.value })} /></div>
            </div>
            <label className="flex items-center gap-2"><input type="checkbox" checked={form.breakfastIncluded} onChange={e => setForm({ ...form, breakfastIncluded: e.target.checked })} /> Breakfast included</label>
            <div className="space-y-1"><Label htmlFor="rd-notes">Notes</Label><Input id="rd-notes" value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} /></div>
            <GuestIdFields idPrefix="rd" value={form.gid} onChange={gid => setForm({ ...form, gid })} />
            <Button size="sm" onClick={() => {
              const { gid, guestName, channelId, reason, collectModel, commissionPct, ...rest } = form;
              const newChannel = channelId !== String(r.channelId);
              act("", { ...rest, ...guestIdBody(gid), adults: Number(form.adults), children: Number(form.children),
                ...(guestName.trim() !== (r.guestName ?? "") ? { guestName: guestName.trim(), ...(reason.trim() ? { reason: reason.trim() } : {}) } : {}),
                ...(newChannel ? { channelId: Number(channelId) } : { collectModel, commissionPct }) }, "Booking updated");
            }}>Save</Button>
          </div>}

          <details>
            <summary className="cursor-pointer text-xs font-semibold uppercase text-muted-foreground">History ({r.events.length})</summary>
            <ul className="mt-1 space-y-0.5 text-xs">{r.events.map((e: any) => <li key={e.id}><span className="text-muted-foreground">{new Date(e.at).toLocaleString("en-GB", { timeZone: "Asia/Kathmandu", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} · {e.user}:</span> {e.event.replace(/_/g, " ")} {Object.entries(e.detail ?? {}).filter(([k]) => !["stayId"].includes(k)).map(([k, v]) => `${k} ${typeof v === "object" ? JSON.stringify(v) : v}`).join(", ")}</li>)}</ul>
          </details>
        </div>
        <DialogFooter className="flex-wrap gap-2 sm:justify-between">
          {canAct && ["confirmed", "checked_in"].includes(r.status) ? <div className="flex flex-wrap gap-1.5">
            {r.status === "confirmed" && r.arrival <= today && !r.toComplete && <Button size="sm" onClick={async () => { if (await checkInFlow(id, mayOverride, toast)) { await load(); onChanged(); } }}>{r.arrival < today ? "Check in (late arrival)" : "Check in"}</Button>}
            {r.status === "no_show" && r.canReinstate && <Button size="sm" variant="outline" onClick={async () => (await askConfirm({ title: "Reinstate this booking?", body: "Its nights come back if the room is still free; then it can be checked in.", confirm: "Reinstate booking" })) && act("/reinstate", {}, "Booking reinstated")}>Reinstate</Button>}
            <Button size="sm" variant="outline" onClick={() => { setForm({ arrival: r.arrival, departure: r.departure }); setMode(mode === "dates" ? "" : "dates"); }}>Change dates</Button>
            <Button size="sm" variant="outline" onClick={() => { setForm({}); setMode(mode === "move" ? "" : "move"); }}>Move</Button>
            <Button size="sm" variant="outline" onClick={() => { setForm({ guestName: r.guestName ?? "", reason: "", channelId: String(r.channelId), adults: String(r.adults), children: String(r.children), bookingRef: r.bookingRef ?? "", collectModel: r.collectModel, commissionPct: r.commissionPct ?? "", breakfastIncluded: r.breakfastIncluded, notes: r.notes ?? "", gid: { nationality: r.nationality ?? "", idType: r.idType ?? "passport", idNo: r.idNo ?? "" } }); setMode(mode === "edit" ? "" : "edit"); }}>Edit</Button>
            {r.status === "confirmed" && r.arrival < today && !r.stillDue && <Button size="sm" variant="outline" onClick={async () => (await askConfirm({ title: "Mark as a no-show?", body: "Every night of this booking is released, so the room can be sold again. It can be reinstated within 24 hours if the nights are still free.", confirm: "Mark as no-show", danger: true })) && act("/no-show", {}, "Marked as no-show")}>No-show</Button>}
            {r.status === "confirmed" && <Button size="sm" variant="ghost" className="text-destructive" onClick={async () => { const why = await askText({ title: "Cancel this booking?", body: "Its nights are released. A cancelled booking stays in the list.", label: "Reason", confirm: "Cancel booking", cancel: "Keep booking", danger: true }); if (why) act("/cancel", { reason: why }, "Booking cancelled"); }}>Cancel booking</Button>}
          </div> : <span />}
          <div className="flex gap-1.5">
            {onFolio && <Button size="sm" variant="secondary" onClick={() => { onFolio(id); onClose(); }}>Bills</Button>}
            <Button variant="outline" onClick={onClose}>Close</Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// Housekeeping on a phone: one card per room with big buttons (spec 4.8)
function HousekeepingTab({ role: _role }: { role: string }) {
  const { toast } = useToast();
  const mayOoo = useAccess().can("hotel_setup", "room_out_of_order"); // Build 11 (the admin's by default)
  const [d, setD] = useState<any>(null);
  const load = useCallback(() => hotelApi("/hotel/housekeeping").then(setD).catch((e: any) => toast({ title: "Could not load", description: e.error, variant: "destructive" })), []);
  useEffect(() => { load(); }, [load]);
  const move = async (r: any, to: string, label: string) => {
    let reason: string | null = null;
    if (to === "out_of_order") { reason = await askText({ title: `Put room ${r.name} out of order?`, body: "It cannot be booked or checked into until it is back in order.", label: "Reason", placeholder: "e.g. leaking tap, broken AC", confirm: "Put out of order" }); if (!reason) return; }
    try { await hotelApi(`/hotel/rooms/${r.id}/status`, "POST", { to, reason }); toast({ title: `Room ${r.name}: ${label}` }); load(); }
    catch (e: any) { toast({ title: "Not changed", description: e.error, variant: "destructive" }); }
  };
  if (!d) return <p className="text-sm text-muted-foreground py-6">Loading…</p>;
  const next: Record<string, [string, string][]> = { dirty: [["cleaning", "Start"]], cleaning: [["cleaned", "Done"], ["dirty", "Report dirty"]], cleaned: [["ready", "Ready"], ["dirty", "Report dirty"]], ready: [["dirty", "Report dirty"]] };
  return (
    <div className="space-y-4 mt-3">
      <ServiceHousekeeping amenities={d.amenities ?? []} roomNotes={d.roomNotes ?? []} />
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
        {d.rooms.map((r: any) => (
          <Card key={r.id} className={r.status === "dirty" ? "border-red-300" : ""}><CardContent className="p-3 space-y-2">
            <div className="flex items-center justify-between"><p className="text-xl font-serif font-bold">{r.name}</p><StatusBadge s={r.status} /></div>
            <p className="text-sm text-muted-foreground truncate">{r.typeName ?? "no type"}{r.statusBy && !r.statusBy.startsWith("migration") ? ` · ${r.statusBy}, ${new Date(r.statusAt).toLocaleString("en-GB", { timeZone: "Asia/Kathmandu", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}` : ""}</p>
            <div className="grid gap-1.5">
              {(next[r.status] ?? []).map(([to, label]) => <Button key={to} className="h-11" variant={label === "Report dirty" ? "outline" : "default"} onClick={() => move(r, to, label)}>{label}</Button>)}
              {mayOoo && r.status !== "occupied" && (r.status === "out_of_order"
                ? <Button className="h-10" variant="outline" onClick={() => move(r, "dirty", "back in use (Dirty)")}>Back in use</Button>
                : <Button className="h-10" variant="outline" onClick={() => move(r, "out_of_order", "out of order")}>Put out of order</Button>)}
              {r.status === "occupied" && <p className="text-sm text-muted-foreground">A guest is in. Check-out makes the room Dirty; an amenity request does too, and after cleaning it goes back to Occupied.</p>}
            </div>
          </CardContent></Card>
        ))}
      </div>
      <details className="rounded-lg border bg-card">
        <summary className="cursor-pointer px-4 py-2 text-sm font-medium">Recent changes</summary>
        <ul className="px-4 pb-3 text-sm space-y-0.5">{d.log.map((l: any) => <li key={l.id}><span className="text-muted-foreground">{new Date(l.createdAt).toLocaleString("en-GB", { timeZone: "Asia/Kathmandu", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span> · {l.room}: {STATUS[l.fromStatus]?.label ?? "—"} → {STATUS[l.toStatus]?.label ?? l.toStatus} · {l.userName}{l.reason ? ` · ${l.reason}` : ""}</li>)}</ul>
      </details>
    </div>
  );
}

// Outside SettingsTab so its inputs keep focus while typing
const slug = (t: string) => `set-${t.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
function Section({ title, children, hint }: { title: string; children: ReactNode; hint?: string }) {
  return <Card id={slug(title)} className="scroll-mt-4"><CardContent className="p-4 space-y-3"><div><p className="font-semibold">{title}</p>{hint && <p className="text-sm text-muted-foreground">{hint}</p>}</div>{children}</CardContent></Card>;
}

// a field with its label above (UI rules) and the reason a button is greyed out, in one line next to it
function Field({ id, label, children, className = "" }: { id: string; label: string; children: ReactNode; className?: string }) {
  return <div className={`space-y-1 ${className}`}><Label htmlFor={id}>{label}</Label>{children}</div>;
}
const Sub = ({ children }: { children: ReactNode }) => <h3 className="border-t pt-3 text-sm font-semibold first:border-t-0 first:pt-0">{children}</h3>;

function SettingsTab() {
  const { toast } = useToast();
  const { role: myRole, can } = useAccess(); // Sulimha's VAT switch stays the admin's (locked)
  const { setup, reload } = useSetup();
  const [rate, setRate] = useState<any>({ roomTypeId: "", seasonId: "", currency: "NPR", rate: "", extraBedRate: "", includesVat: true });
  const [season, setSeason] = useState<any>({ name: "", from: "", to: "" });
  const [agency, setAgency] = useState<any>({ name: "", kind: "agency", commissionPct: "" });
  const [map, setMap] = useState<any>({ channelId: "", platformRoomName: "", roomTypeId: "" });
  const [hs, setHs] = useState<any>(null);
  useEffect(() => { if (setup && !hs) setHs(setup.settings); }, [setup]);
  const call = async (path: string, method: string, body: any, ok: string) => {
    try { await hotelApi(path, method, body); toast({ title: ok }); await reload(); return true; }
    catch (e: any) { toast({ title: "Not saved", description: e.error, variant: "destructive" }); return false; }
  };
  if (!setup || !hs) return <p className="text-sm text-muted-foreground py-6">Loading…</p>;
  const typeName = (id: number) => setup.types.find((t: any) => t.id === id)?.name ?? "?";
  const seasonName = (id: number | null) => id == null ? "Base" : setup.seasons.find((s: any) => s.id === id)?.name ?? "?";
  // Build 4: rates and mappings are deactivated, not deleted; only the admin removes a mistaken one for good, with a reason
  const removeForGood = async (path: string, what: string) => { const reason = await askText({ title: `Remove this ${what} for good?`, body: "Its old values stay in the history.", label: "Reason", confirm: `Remove ${what}`, danger: true, undoable: false }); if (reason) call(`${path}?remove=1`, "DELETE", { reason }, `${what[0].toUpperCase()}${what.slice(1)} removed`); };
  // a long page: a row of links to its sections (owner, 2026-12-13)
  const parts = ["Room types and rooms", "Rates", "Channels", "Hotel settings", "Calendar sync (iCal)", ...(myRole === "admin" ? ["Sulimha's VAT"] : []), "Extra charges"];
  return (
    <div className="grid gap-3 lg:grid-cols-2 mt-3">
      <nav aria-label="Settings sections" className="lg:col-span-2 flex flex-wrap gap-1.5 text-sm"><span className="self-center text-muted-foreground">Jump to:</span>
        {parts.map(t => <a key={t} href={`#${slug(t)}`} onClick={e => { e.preventDefault(); document.getElementById(slug(t))?.scrollIntoView({ behavior: "smooth" }); }} className="inline-flex min-h-10 items-center rounded-md border px-3 hover:bg-muted">{t}</a>)}
      </nav>
      <Section title="Room types and rooms" hint="Pax is the most guests a room of the type takes (the admin can allow an extra bed on a booking).">
        <Sub>Room types</Sub>
        {setup.types.length > 0 && <div className="flex gap-2 text-xs font-medium text-muted-foreground"><span className="flex-1">Name (changes when you leave the box)</span><span className="w-20">Most guests</span></div>}
        <div className="space-y-1.5">{setup.types.map((t: any) => (
          <div key={t.id} className="flex gap-2 items-center">
            <Input aria-label={`Type name: ${t.name}`} className="h-10" defaultValue={t.name} onBlur={e => e.target.value.trim() && e.target.value !== t.name && call(`/hotel/room-types/${t.id}`, "PATCH", { name: e.target.value }, "Type renamed")} />
            <Input aria-label={`Most guests in a ${t.name}`} className="h-10 w-20" type="number" min="1" defaultValue={t.pax} onBlur={e => Number(e.target.value) !== t.pax && call(`/hotel/room-types/${t.id}`, "PATCH", { pax: Number(e.target.value) }, "Pax changed")} />
          </div>))}
          {!setup.types.length && <p className="text-sm text-muted-foreground">No room types yet.</p>}
        </div>
        <Sub>Rooms and their type</Sub>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">{setup.rooms.map((r: any) => (
          <label key={r.id} className="text-sm space-y-0.5"><span className="font-semibold">Room {r.name}</span>
            <select className={`${SELECT} h-10 w-full`} value={r.roomTypeId ?? ""} onChange={e => call(`/hotel/rooms/${r.id}`, "PATCH", { roomTypeId: e.target.value || null }, `Room ${r.name} updated`)}>
              <option value="">No type</option>{setup.types.map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select></label>))}
        </div>
      </Section>

      <Section title="Rates" hint="Per room type, for the base (all year) or a season, in NPR or USD. Rates are the final price; after Sulimha's VAT registration the VAT inside is amount × 13 / 113. Booked nights keep their rate.">
        <table className="w-full text-sm"><tbody className="divide-y">{setup.rates.map((x: any) => (
          <tr key={x.id} className={x.active === false ? "text-muted-foreground" : ""}><td className="py-1">{typeName(x.roomTypeId)}{x.active === false && <span className="ml-1 rounded border px-1 text-[10px] uppercase tracking-wide">Inactive</span>}</td><td>{seasonName(x.seasonId)}</td><td className="text-right">{money(Number(x.rate), x.currency)}{x.extraBedRate ? <span className="block text-xs text-muted-foreground">extra bed {money(Number(x.extraBedRate), x.currency)}</span> : null}</td><td className="text-xs text-muted-foreground pl-2">{x.includesVat ? "incl. VAT" : "+ VAT"}</td>
            <td className="text-right whitespace-nowrap">{x.active === false
              ? <Button size="sm" variant="ghost" className="h-7" onClick={() => call("/hotel/rates", "POST", { roomTypeId: x.roomTypeId, seasonId: x.seasonId, currency: x.currency, rate: Number(x.rate), extraBedRate: x.extraBedRate, includesVat: x.includesVat }, "Rate turned on")}>Turn on</Button>
              : <Button size="sm" variant="ghost" className="h-7 text-destructive" onClick={async () => (await askConfirm({ title: "Deactivate this rate?", body: "New bookings stop using it; booked nights keep their rate. It can be turned on again.", confirm: "Deactivate rate" })) && call(`/hotel/rates/${x.id}`, "DELETE", undefined, "Rate deactivated")}>Deactivate</Button>}
              {can("hotel_setup", "setup_remove") && <Button size="sm" variant="ghost" className="h-7 text-xs text-muted-foreground" onClick={() => removeForGood(`/hotel/rates/${x.id}`, "rate")}>Remove</Button>}</td></tr>))}
          {!setup.rates.length && <tr><td className="py-1 text-muted-foreground">No rates yet. Add one below: room type, season and the price per night.</td></tr>}
        </tbody></table>
        <Sub>Add a rate</Sub>
        <div className="grid grid-cols-2 gap-2">
          <Field id="rt-type" label="Room type"><select id="rt-type" className={`${SELECT} w-full`} value={rate.roomTypeId} onChange={e => setRate({ ...rate, roomTypeId: e.target.value })}><option value="">Room type…</option>{setup.types.map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
          <Field id="rt-season" label="Season"><select id="rt-season" className={`${SELECT} w-full`} value={rate.seasonId} onChange={e => setRate({ ...rate, seasonId: e.target.value })}><option value="">Base (all year)</option>{setup.seasons.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
          <Field id="rt-cur" label="Currency"><select id="rt-cur" className={`${SELECT} w-full`} value={rate.currency} onChange={e => setRate({ ...rate, currency: e.target.value })}><option value="NPR">NPR</option><option value="USD">USD</option></select></Field>
          <Field id="rt-rate" label={`Rate per night (${rate.currency})`}><Input id="rt-rate" type="number" min="0" value={rate.rate} onChange={e => setRate({ ...rate, rate: e.target.value })} /></Field>
          <Field id="rt-bed" label={`Extra bed per night (${rate.currency}, optional)`}><Input id="rt-bed" type="number" min="0" value={rate.extraBedRate} onChange={e => setRate({ ...rate, extraBedRate: e.target.value })} /></Field>
          <label className="flex min-h-10 items-center gap-2 self-end text-sm"><input type="checkbox" checked={rate.includesVat} onChange={e => setRate({ ...rate, includesVat: e.target.checked })} /> Includes VAT</label>
        </div>
        <Button size="sm" disabled={!rate.roomTypeId || rate.rate === ""} onClick={async () => { if (await call("/hotel/rates", "POST", { ...rate, rate: Number(rate.rate) }, "Rate saved")) setRate({ ...rate, rate: "", extraBedRate: "" }); }}>Save rate</Button>
        <Why text={!rate.roomTypeId ? "Choose a room type first." : rate.rate === "" && "Type the rate per night first."} />
        <div className="border-t pt-3 space-y-2">
          <h3 className="text-sm font-semibold">Seasons</h3>
          {setup.seasons.map((s: any) => <p key={s.id} className="text-sm">{s.name}: {s.fromDate} to {s.toDate}</p>)}
          {!setup.seasons.length && <p className="text-sm text-muted-foreground">No seasons yet. A season gives a room type a different rate between two days; without one the base rate is used all year.</p>}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <Field id="se-name" label="Season name"><Input id="se-name" value={season.name} onChange={e => setSeason({ ...season, name: e.target.value })} /></Field>
            <Field id="se-from" label="First day"><Input id="se-from" type="date" value={season.from} onChange={e => setSeason({ ...season, from: e.target.value })} /></Field>
            <Field id="se-to" label="Last day"><Input id="se-to" type="date" value={season.to} onChange={e => setSeason({ ...season, to: e.target.value })} /></Field>
          </div>
          <Button size="sm" variant="outline" disabled={!season.name || !season.from || !season.to} onClick={async () => { if (await call("/hotel/seasons", "POST", season, "Season added")) setSeason({ name: "", from: "", to: "" }); }}>Add season</Button>
          <Why text={!season.name ? "Type the season's name first." : (!season.from || !season.to) && "Choose its first and last day first."} />
        </div>
      </Section>

      <Section title="Channels" hint="Where bookings come from. An OTA or agency is never a café customer. The commission and who collects are copied onto each booking and can be changed there.">
        <table className="w-full text-sm"><tbody className="divide-y">{setup.channels.map((c: any) => (
          <tr key={c.id}><td className="py-1">{c.name}<span className="block text-xs text-muted-foreground">{c.kind.replace("_", "-")}</span></td>
            <td><select aria-label={`${c.name}: who collects`} className={`${SELECT} h-8 text-xs`} value={c.collectModel} onChange={e => call(`/hotel/channels/${c.id}`, "PATCH", { collectModel: e.target.value }, `${c.name} updated`)}><option value="hotel_collects">Hotel collects</option><option value="ota_collects">OTA collects</option></select></td>
            <td className="pl-2"><Input aria-label={`${c.name}: commission %`} className="h-8 w-20" type="number" min="0" max="100" step="0.01" defaultValue={c.commissionPct ?? ""} placeholder="%" onBlur={e => String(e.target.value) !== String(c.commissionPct ?? "") && call(`/hotel/channels/${c.id}`, "PATCH", { commissionPct: e.target.value }, `${c.name} updated`)} /></td></tr>))}
        </tbody></table>
        <Sub>Add a channel</Sub>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <Field id="ch-name" label="Agency or OTA name" className="sm:col-span-2"><Input id="ch-name" value={agency.name} onChange={e => setAgency({ ...agency, name: e.target.value })} /></Field>
          <Field id="ch-kind" label="Kind"><select id="ch-kind" className={`${SELECT} w-full`} value={agency.kind} onChange={e => setAgency({ ...agency, kind: e.target.value })}><option value="agency">Agency</option><option value="ota">OTA</option></select></Field>
        </div>
        <Button size="sm" variant="outline" disabled={!agency.name.trim()} onClick={async () => { if (await call("/hotel/channels", "POST", agency, "Channel added")) setAgency({ name: "", kind: "agency", commissionPct: "" }); }}>Add channel</Button>
        <Why text={!agency.name.trim() && "Type the agency's or OTA's name first."} />
        <div className="border-t pt-3 space-y-2">
          <h3 className="text-sm font-semibold">Platform room names</h3>
          <p className="text-sm text-muted-foreground">The name an OTA uses for a room, and which of our room types it is, so imported bookings land on the right type.</p>
          {setup.map.map((m: any) => <div key={m.id} className={`flex justify-between gap-2 text-sm ${m.active === false ? "text-muted-foreground" : ""}`}><span>{setup.channels.find((c: any) => c.id === m.channelId)?.name}: "{m.platformRoomName}" → {typeName(m.roomTypeId)}{m.active === false && <span className="ml-1 rounded border px-1 text-[10px] uppercase tracking-wide">Inactive</span>}</span>
            <span className="flex gap-3 whitespace-nowrap">{m.active === false
              ? <button className="text-xs underline" onClick={() => call("/hotel/channel-room-map", "POST", { channelId: m.channelId, roomTypeId: m.roomTypeId, platformRoomName: m.platformRoomName }, "Mapping turned on")}>Turn on</button>
              : <button className="text-xs text-destructive underline" onClick={() => call(`/hotel/channel-room-map/${m.id}`, "DELETE", undefined, "Mapping deactivated")}>Deactivate</button>}
              {can("hotel_setup", "setup_remove") && <button className="text-xs text-muted-foreground underline" onClick={() => removeForGood(`/hotel/channel-room-map/${m.id}`, "mapping")}>Remove</button>}</span></div>)}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <Field id="mp-ch" label="Channel"><select id="mp-ch" className={`${SELECT} w-full`} value={map.channelId} onChange={e => setMap({ ...map, channelId: e.target.value })}><option value="">Channel…</option>{setup.channels.filter((c: any) => c.kind === "ota" || c.kind === "agency").map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
            <Field id="mp-name" label="Their room name"><Input id="mp-name" value={map.platformRoomName} onChange={e => setMap({ ...map, platformRoomName: e.target.value })} /></Field>
            <Field id="mp-type" label="Our room type"><select id="mp-type" className={`${SELECT} w-full`} value={map.roomTypeId} onChange={e => setMap({ ...map, roomTypeId: e.target.value })}><option value="">Our type…</option>{setup.types.map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
          </div>
          <Button size="sm" variant="outline" disabled={!map.channelId || !map.platformRoomName.trim() || !map.roomTypeId} onClick={async () => { if (await call("/hotel/channel-room-map", "POST", { ...map, channelId: Number(map.channelId), roomTypeId: Number(map.roomTypeId) }, "Mapped")) setMap({ ...map, platformRoomName: "" }); }}>Add mapping</Button>
          <Why text={!map.channelId ? "Choose the channel first." : !map.platformRoomName.trim() ? "Type their room name first." : !map.roomTypeId && "Choose our room type first."} />
        </div>
      </Section>

      <Section title="Hotel settings" hint="Sulimha's name, address and PAN print on its invoices, credit notes and receipts. The books' start date is stored now and used when Sulimha's books are built (H2b).">
        <Sub>Times</Sub>
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1"><Label htmlFor="hs-in">Check-in time</Label><Input id="hs-in" type="time" value={hs.checkInTime} onChange={e => setHs({ ...hs, checkInTime: e.target.value })} /></div>
          <div className="space-y-1"><Label htmlFor="hs-out">Check-out time</Label><Input id="hs-out" type="time" value={hs.checkOutTime} onChange={e => setHs({ ...hs, checkOutTime: e.target.value })} /></div>
          <div className="space-y-1 col-span-2"><Label htmlFor="hs-due">Arrivals stay due until (the next day)</Label><Input id="hs-due" type="time" className="w-40" value={hs.arrivalsDueUntil ?? "12:00"} onChange={e => setHs({ ...hs, arrivalsDueUntil: e.target.value })} />
            <p className="text-sm text-muted-foreground">Until then a booking stays under Arriving tonight with Check in (guests landing at 1 or 2 AM); after it, it shows as Did not arrive and a no-show can be marked.</p></div>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={hs.cleanBeforeCheckIn} onChange={e => setHs({ ...hs, cleanBeforeCheckIn: e.target.checked })} /> A room must be Ready before check-in (a supervisor or the admin can override with a reason)</label>
        <Sub>Sulimha Durbar (printed on its invoices)</Sub>
        <div className="space-y-1"><Label htmlFor="hs-name">Sulimha's name</Label><Input id="hs-name" value={hs.sulimhaName} onChange={e => setHs({ ...hs, sulimhaName: e.target.value })} /></div>
        <div className="space-y-1"><Label htmlFor="hs-addr">Address</Label><Input id="hs-addr" value={hs.sulimhaAddress} onChange={e => setHs({ ...hs, sulimhaAddress: e.target.value })} /></div>
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1"><Label htmlFor="hs-pan">PAN (9 digits)</Label><Input id="hs-pan" inputMode="numeric" value={hs.sulimhaPan ?? ""} onChange={e => setHs({ ...hs, sulimhaPan: e.target.value })} placeholder="to be added" /></div>
          <div className="space-y-1"><Label htmlFor="hs-start">Books start</Label><Input id="hs-start" type="date" value={hs.sulimhaBooksStart} onChange={e => setHs({ ...hs, sulimhaBooksStart: e.target.value })} /></div>
        </div>
        <Sub>Commissions and reminders</Sub>
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1"><Label htmlFor="hs-cdd">OTA commission due on day</Label><Input id="hs-cdd" type="number" min="1" max="28" value={hs.commissionDueDay ?? 15} onChange={e => setHs({ ...hs, commissionDueDay: Number(e.target.value) })} /></div>
          <div className="space-y-1"><Label htmlFor="hs-cmb">of the month after check-out, months in</Label><select id="hs-cmb" className={SELECT} value={hs.commissionMonthBasis ?? "ad"} onChange={e => setHs({ ...hs, commissionMonthBasis: e.target.value })}><option value="ad">AD (calendar months)</option><option value="bs">BS (Nepali months)</option></select></div>
        </div>
        <div className="space-y-1"><Label htmlFor="hs-warn">Warn about café charges on a room bill after (days)</Label><Input id="hs-warn" type="number" min="1" max="90" value={hs.roomChargeWarnDays} onChange={e => setHs({ ...hs, roomChargeWarnDays: Number(e.target.value) })} /></div>
        <Button size="sm" onClick={() => { const { sulimhaVatEnabled, sulimhaVatStartDate, sulimhaVatBy, ...rest } = hs; void sulimhaVatEnabled; void sulimhaVatStartDate; void sulimhaVatBy; call("/hotel/settings", "PATCH", { ...rest, sulimhaPan: hs.sulimhaPan || null }, "Settings saved"); }}>Save settings</Button>
      </Section>

      {myRole === "admin" && <SulimhaVat settings={setup.settings} onSaved={reload} />}
      {can("hotel_setup", "charge_vat_mark") && <ChargeItemsPlusVat />}
      <ChargeList />
      <Section title="Calendar sync (iCal)" hint="Per room and platform: an export link the platform reads (busy dates only, no names or prices) and the platform's link we read every 15 minutes. Free; no channel manager.">
        <CalendarSyncSettings />
      </Section>
      {can("hotel_setup", "sheet_import") && <div className="lg:col-span-2"><Section title="Import reservations from the sheet" hint="Import the bookings sheet (an action of Hotel settings). A dry run first: nothing is written until you confirm. No payment, deposit or invoice is ever made. Imported bookings are marked as imported.">
        <SheetImport />
      </Section></div>}
    </div>
  );
}

// H2a: Sulimha's own VAT switch (its VAT number is its PAN), like the café's: the admin types SWITCH ON VAT and a start date
// today or later. Invoices before the date are plain (SD-); from it they are tax invoices (SD-TI-). Fixed once a tax invoice exists.
function SulimhaVat({ settings, onSaved }: { settings: any; onSaved: () => void }) {
  const { toast } = useToast();
  const [start, setStart] = useState(settings.sulimhaVatStartDate ?? nepalToday());
  const [typed, setTyped] = useState("");
  const save = async (on: boolean) => {
    try { await hotelApi("/hotel/settings", "PATCH", on ? { sulimhaVatEnabled: true, sulimhaVatStartDate: start, confirm: typed } : { sulimhaVatEnabled: false }); toast({ title: on ? "Sulimha's VAT is switched on" : "Sulimha's VAT is off" }); setTyped(""); onSaved(); }
    catch (e: any) { toast({ title: "Not saved", description: e.error, variant: "destructive" }); }
  };
  return (
    <Section title="Sulimha's VAT" hint={`PAN / VAT number ${settings.sulimhaPan ?? "(not set)"}. Rates stay the final price; from the VAT date the VAT inside is amount × 13 / 113 and invoices become tax invoices (SD-TI-).`}>
      {settings.sulimhaVatEnabled
        ? <><p className="text-sm">On from <strong>{settings.sulimhaVatStartDate}</strong>{settings.sulimhaVatBy ? ` (by ${settings.sulimhaVatBy})` : ""}.</p>
          <Button size="sm" variant="outline" onClick={async () => (await askConfirm({ title: "Switch Sulimha's VAT off?", body: "Only possible before the first tax invoice.", confirm: "Switch VAT off", danger: true })) && save(false)}>Switch off</Button></>
        : <><p className="text-sm">Off: Sulimha's invoices carry no VAT (SD- series).</p>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1"><Label htmlFor="sv-start">VAT from (today or later)</Label><Input id="sv-start" type="date" min={nepalToday()} value={start} onChange={e => setStart(e.target.value)} /></div>
            <div className="space-y-1"><Label htmlFor="sv-typed">Type SWITCH ON VAT</Label><Input id="sv-typed" value={typed} onChange={e => setTyped(e.target.value)} autoComplete="off" /></div>
          </div>
          <Button size="sm" disabled={typed !== "SWITCH ON VAT" || !start} onClick={() => save(true)}>Switch on Sulimha's VAT</Button>
              <Why text={typed !== "SWITCH ON VAT" ? "Type SWITCH ON VAT in capitals first." : !start && "Choose the start date first."} /></>}
    </Section>
  );
}

// Owner, 2026-12-11: extras get VAT on top. A one-time switch of the charge items still marked "includes VAT" to "+ VAT" (room
// rates are not touched): the count first, then the admin confirms; refused once Sulimha has issued a tax invoice.
function ChargeItemsPlusVat() {
  const { toast } = useToast();
  const [c, setC] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => hotelApi("/hotel/charge-items-plus-vat").then(setC).catch(() => setC(null)), []);
  useEffect(() => { load(); }, [load]);
  if (!c) return null;
  const run = async () => {
    if (!(await askConfirm({ title: `Mark ${c.chargeItems} charge item(s) as "+ VAT"?`, body: "13% VAT will be added on top of them on the extras invoice once Sulimha's VAT is on. Room rates are not changed.", confirm: "Mark as + VAT" }))) return;
    setBusy(true);
    try { const r = await hotelApi("/hotel/charge-items-plus-vat", "POST", {}); toast({ title: "Marked as + VAT", description: `${r.chargeItems} charge item(s)` }); }
    catch (e: any) { toast({ title: "Not changed", description: e.error, variant: "destructive" }); }
    finally { setBusy(false); load(); }
  };
  return (
    <Section title="Charge items: + VAT" hint="Admin only, once. Extras (laundry, shuttle, souvenirs...) get 13% VAT on top; room prices keep VAT inside.">
      {c.taxInvoice ? <p className="text-sm text-muted-foreground">Not available: Sulimha has issued a tax invoice ({c.taxInvoice}). Change a charge item one by one.</p>
        : c.chargeItems === 0 ? <p className="text-sm text-muted-foreground">Every charge item is already + VAT.</p>
        : <><p className="text-sm"><strong>{c.chargeItems}</strong> charge item(s) are still marked "includes VAT".</p>
          <Button size="sm" variant="outline" disabled={busy} onClick={run}>Mark all charge items as + VAT</Button></>}
    </Section>
  );
}

// H2a: the admin's list of extra charges (pickup, laundry, extra bed, late check-out...), final prices in NPR
function ChargeList() {
  const { toast } = useToast();
  const [items, setItems] = useState<any[]>([]);
  const [n, setN] = useState({ name: "", amount: "", includesVat: false });
  const load = useCallback(() => hotelApi("/hotel/charge-items").then(setItems).catch(() => setItems([])), []);
  useEffect(() => { load(); }, [load]);
  const call = async (path: string, method: string, body: any, ok: string) => {
    try { await hotelApi(path, method, body); toast({ title: ok }); await load(); return true; }
    catch (e: any) { toast({ title: "Not saved", description: e.error, variant: "destructive" }); return false; }
  };
  return (
    <Section title="Extra charges" hint="Reception picks these when adding a charge in a guest's Bills (the amount can be changed there). Extras are invoiced on their own invoice; amounts are before VAT unless marked incl. VAT (13% is added once Sulimha charges VAT). None are set up for you.">
      <table className="w-full text-sm"><tbody className="divide-y">{items.map(i => (
        <tr key={i.id} className={i.active ? "" : "text-muted-foreground"}><td className="py-1">{i.name}</td>
          <td><Input aria-label={`${i.name}: amount`} className="h-8 w-28" type="number" min="0" step="0.01" defaultValue={i.amount} onBlur={e => Number(e.target.value) !== i.amount && call(`/hotel/charge-items/${i.id}`, "PATCH", { amount: Number(e.target.value) }, `${i.name} updated`)} /></td>
          <td className="text-xs text-muted-foreground pl-2">{i.includesVat ? "incl. VAT" : "+ VAT"}</td>
          <td className="text-right"><Button size="sm" variant="ghost" className="h-7" onClick={() => call(`/hotel/charge-items/${i.id}`, "PATCH", { active: !i.active }, i.active ? "Hidden from the list" : "Back on the list")}>{i.active ? "Hide" : "Show"}</Button></td></tr>))}
        {!items.length && <tr><td className="py-1 text-muted-foreground">No extra charges yet. Add laundry, shuttle and the like below, so reception can pick them.</td></tr>}
      </tbody></table>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-center">
        <Input aria-label="Charge name" placeholder="e.g. Airport pickup" value={n.name} onChange={e => setN({ ...n, name: e.target.value })} />
        <Input aria-label="Usual amount" type="number" min="0" step="0.01" placeholder="Amount (Rs.)" value={n.amount} onChange={e => setN({ ...n, amount: e.target.value })} />
        <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={n.includesVat} onChange={e => setN({ ...n, includesVat: e.target.checked })} /> Amount includes VAT</label>
      </div>
      <Button size="sm" variant="outline" disabled={!n.name.trim() || n.amount === ""} onClick={async () => { if (await call("/hotel/charge-items", "POST", { ...n, amount: Number(n.amount) }, "Charge added")) setN({ name: "", amount: "", includesVat: false }); }}>Add charge</Button>
              <Why text={!n.name.trim() ? "Type the charge's name first." : n.amount === "" && "Type the amount first."} />
    </Section>
  );
}

// The USD rate (spec 4.11): NRB's selling rate per day; a missing day carries the latest earlier one
function FxTab({ canEdit }: { canEdit: boolean }) {
  const { toast } = useToast();
  const [d, setD] = useState<any>(null);
  const [m, setM] = useState<any>({ day: nepalToday(), sell: "", buy: "", reason: "" });
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => hotelApi("/hotel/fx").then(setD).catch((e: any) => toast({ title: "Could not load", description: e.error, variant: "destructive" })), []);
  useEffect(() => { load(); }, [load]);
  const fetchNow = async () => {
    setBusy(true);
    try { const r = await hotelApi("/hotel/fx/fetch", "POST", {}); toast({ title: r.stored.length ? `Stored ${r.stored.length} day(s) from NRB` : "Nothing new from NRB" }); load(); }
    catch (e: any) { toast({ title: "NRB not reached", description: e.error, variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const saveManual = async () => {
    try { await hotelApi("/hotel/fx", "POST", { ...m, sell: Number(m.sell), buy: m.buy === "" ? null : Number(m.buy) }); toast({ title: "Rate saved" }); setM({ ...m, sell: "", buy: "", reason: "" }); load(); }
    catch (e: any) { toast({ title: "Not saved", description: e.error, variant: "destructive" }); }
  };
  if (!d) return <p className="text-sm text-muted-foreground py-6">Loading…</p>;
  return (
    <div className="grid gap-3 lg:grid-cols-2 mt-3">
      <Card><CardContent className="p-4 space-y-2">
        <p className="text-xs font-semibold uppercase text-muted-foreground">In force today ({d.today})</p>
        {d.inForce ? <p className="text-2xl font-semibold">1 USD = Rs. {d.inForce.sell}{d.inForce.carriedFrom && <span className="block text-sm font-normal text-amber-700">carried from {d.inForce.carriedFrom} (no rate for today yet)</span>}</p> : <p className="text-sm text-muted-foreground">No rate stored yet. Press Fetch now from NRB, or enter today's rate by hand.</p>}
        <p className="text-sm text-muted-foreground">Nepal Rastra Bank's selling rate. The app fetches it every day by itself; invoices will freeze the rate of their date.</p>
        {canEdit && <Button variant="outline" className="min-h-10" disabled={busy} onClick={fetchNow}>{busy ? "Fetching…" : "Fetch now from NRB"}</Button>}
        <table className="w-full text-sm mt-2"><thead className="text-xs text-muted-foreground"><tr><th className="text-left py-1">Day</th><th className="text-right">Buy</th><th className="text-right">Sell</th><th className="text-left pl-3">Source</th></tr></thead>
          <tbody className="divide-y">{d.rates.map((r: any) => <tr key={r.id}><td className="py-1">{r.day}</td><td className="text-right">{r.buy ?? "—"}</td><td className="text-right font-medium">{r.sell}</td><td className="pl-3 text-xs">{r.source === "nrb" ? "NRB" : <>by hand, {r.enteredBy}<span className="block text-muted-foreground">{r.reason}</span></>}</td></tr>)}</tbody></table>
      </CardContent></Card>
      {canEdit && <Card><CardContent className="p-4 space-y-2">
        <p className="font-semibold">Enter a rate by hand</p>
        <p className="text-sm text-muted-foreground">Only for a day NRB could not give. An NRB rate is never overwritten.</p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div className="space-y-1"><Label htmlFor="fx-day">Day</Label><Input id="fx-day" type="date" max={nepalToday()} value={m.day} onChange={e => setM({ ...m, day: e.target.value })} /></div>
          <div className="space-y-1"><Label htmlFor="fx-sell">Selling *</Label><Input id="fx-sell" type="number" min="0" step="0.01" value={m.sell} onChange={e => setM({ ...m, sell: e.target.value })} /></div>
          <div className="space-y-1"><Label htmlFor="fx-buy">Buying</Label><Input id="fx-buy" type="number" min="0" step="0.01" value={m.buy} onChange={e => setM({ ...m, buy: e.target.value })} /></div>
        </div>
        <div className="space-y-1"><Label htmlFor="fx-why">Reason *</Label><Input id="fx-why" value={m.reason} onChange={e => setM({ ...m, reason: e.target.value })} placeholder="e.g. NRB's site could not be reached" /></div>
        <Button className="min-h-10" disabled={!m.sell || !m.reason.trim()} onClick={saveManual}>Save rate</Button>
              <Why text={!m.sell ? "Type the selling rate first." : !m.reason.trim() && "Type the reason first."} />
      </CardContent></Card>}
    </div>
  );
}

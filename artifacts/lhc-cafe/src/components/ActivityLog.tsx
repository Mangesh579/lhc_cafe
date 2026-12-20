// Build 12 (owner's brief 2026-12-20): Users > Activity, who did what, by person and by page. The admin's only (the API
// refuses everyone else). Each line is a sentence with the time first, in Nepal time with the BS date; a refused attempt
// carries a red "Not allowed" tag. A line opens a panel with who, the role then, the page, the record and, where the
// history keeps it, what changed. On a phone the lines are cards and the filters fold into one button.
import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { Download, Printer, SlidersHorizontal, ChevronLeft, ChevronRight, X } from "lucide-react";
import { bsDay, nepalToday, addDays, bsParts, adOfBs } from "@/lib/bsDate";

const API_BASE = import.meta.env.VITE_API_BASE ?? "";
const call = (path: string) => fetch(`${API_BASE}/api${path}`, { headers: { Authorization: `Bearer ${localStorage.getItem("lhc_token")}` } });
const getJson = (path: string) => call(path).then(r => r.ok ? r.json() : r.json().then((d: any) => Promise.reject(d)));

export const ROLE_NAME: Record<string, string> = { admin: "Admin", accountant: "Accountant", supervisor: "Supervisor", staff: "Staff", head_chef: "Head chef",
  head_barista: "Head barista", reception: "Reception", housekeeping: "Housekeeping", ird: "IRD officer" };
const roleName = (r?: string | null) => (r ? ROLE_NAME[r] ?? r : "");
const KINDS: [string, string][] = [["added", "Added"], ["changed", "Changed"], ["deleted", "Deleted"], ["approved", "Approved"], ["exported", "Exported"],
  ["printed", "Printed"], ["opened", "Opened a page"], ["refused", "Not allowed"], ["signins", "Sign-ins"], ["access", "Access changes"]];
// where a record lives, for the panel's link while it still exists
const RECORD_PAGE: Record<string, [string, string]> = { booking: ["/hotel", "Hotel"], room: ["/hotel", "Hotel"], hotel_invoice: ["/hotel", "Hotel"], channel: ["/hotel", "Hotel"],
  room_type: ["/hotel", "Hotel"], season: ["/hotel", "Hotel"], rate: ["/hotel", "Hotel"], charge_item: ["/hotel", "Hotel"], menu_item: ["/menu", "Menu"],
  ingredient: ["/inventory", "Inventory"], equipment: ["/inventory", "Inventory"], supplier: ["/suppliers", "Suppliers"], purchase_bill: ["/inventory", "Inventory"],
  expense: ["/expenses", "Expenses"], customer: ["/loyalty", "Loyalty"], order: ["/order-log", "Order Log"], user: ["/users", "Users"], employee: ["/payroll", "Payroll"],
  table: ["/tables", "Tables"], journal: ["/accounts", "Accounting"] };

type Line = { key: string; at: string; day: string; username: string | null; role: string | null; page: string | null; pageName: string | null; action: string;
  actionName: string | null; outcome: "done" | "refused"; kind: string; what: string; count: number };
type Range = "today" | "yesterday" | "week" | "month" | "pick";
const time = (at: string) => new Date(new Date(at).getTime() + 345 * 60000).toISOString().slice(11, 16);
function rangeOf(r: Range, pick: { from: string; to: string }) {
  const t = nepalToday();
  if (r === "yesterday") { const y = addDays(t, -1); return { from: y, to: y }; }
  if (r === "week") return { from: addDays(t, -new Date(`${t}T12:00:00Z`).getUTCDay()), to: t }; // the week starts on Sunday
  if (r === "month") { const p = bsParts(t); return { from: adOfBs(p.year, p.month, 1), to: t }; }
  if (r === "pick") return pick.from && pick.to ? pick : { from: t, to: t };
  return { from: t, to: t };
}
const dayTitle = (day: string) => { const t = nepalToday(); return day === t ? `Today, ${bsDay(day)}` : day === addDays(t, -1) ? `Yesterday, ${bsDay(day)}` : bsDay(day); };
const shortDay = (day: string) => { const t = nepalToday(); return day === t ? "Today" : day === addDays(t, -1) ? "Yesterday" : bsDay(day); };

export function ActivityLog() {
  const { toast } = useToast();
  const [tab, setTab] = useState<"person" | "page">("person");
  const [people, setPeople] = useState<any[]>([]), [pages, setPages] = useState<any[]>([]);
  const [user, setUser] = useState(""), [page, setPage] = useState(""), [kind, setKind] = useState("");
  const [range, setRange] = useState<Range>("today"), [pick, setPick] = useState({ from: "", to: "" });
  const [search, setSearch] = useState(""), [q, setQ] = useState("");
  const [p, setP] = useState(1), [data, setData] = useState<any>(null), [loading, setLoading] = useState(true);
  const [open, setOpen] = useState<any>(null), [showFilters, setShowFilters] = useState(false);

  useEffect(() => { // the two lists, once
    getJson("/activity/people").then(d => setPeople(d.people)).catch(() => setPeople([]));
    getJson("/activity/pages").then(d => setPages(d.pages)).catch(() => setPages([]));
  }, []);
  useEffect(() => { const t = setTimeout(() => setQ(search.trim()), 300); return () => clearTimeout(t); }, [search]);
  const { from, to } = rangeOf(range, pick);
  const qs = useMemo(() => new URLSearchParams(Object.entries({ from, to, user, page, kind, q }).filter(([, v]) => v) as [string, string][]).toString(), [from, to, user, page, kind, q]);
  useEffect(() => setP(1), [qs]);
  useEffect(() => {
    let live = true; setLoading(true);
    getJson(`/activity/lines?${qs}&p=${p}`).then(d => live && setData(d)).catch(e => live && toast({ title: e?.error ?? "Could not load the activity", variant: "destructive" }))
      .finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [qs, p]);

  const groups = useMemo(() => {
    const out: { day: string; n: number; lines: Line[] }[] = [];
    for (const l of (data?.lines ?? []) as Line[]) {
      const last = out[out.length - 1];
      if (last?.day === l.day) last.lines.push(l);
      else out.push({ day: l.day, n: data.days.find((d: any) => d.day === l.day)?.n ?? 0, lines: [l] });
    }
    return out;
  }, [data]);
  const openLine = (l: Line) => getJson(`/activity/lines/${l.key}`).then(setOpen).catch(e => toast({ title: e?.error ?? "Could not open the line", variant: "destructive" }));

  const download = async (format: "csv" | "print") => {
    const w = format === "print" ? window.open("", "_blank") : null; // opened in the click, so no pop-up blocker stops it
    try {
      const r = await call(`/activity/download?${qs}${format === "print" ? "&format=print" : ""}`);
      if (!r.ok) throw await r.json().catch(() => ({}));
      if (w) { w.document.open(); w.document.write(await r.text()); w.document.close(); w.focus(); setTimeout(() => w.print(), 300); return; }
      const name = /filename="([^"]+)"/.exec(r.headers.get("Content-Disposition") ?? "")?.[1] ?? "activity.csv";
      const url = URL.createObjectURL(await r.blob()), a = document.createElement("a");
      a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e: any) { w?.close(); toast({ title: e?.error ?? "The download failed", variant: "destructive" }); }
  };
  const chosen = [user && `person ${user}`, page && pages.find(x => x.page === page)?.name, kind && KINDS.find(k => k[0] === kind)?.[1], q && `"${q}"`].filter(Boolean);
  const nFilters = [user, page, kind, q, range !== "today" ? range : ""].filter(Boolean).length;

  const filters = (
    <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
      <div className="space-y-1"><Label htmlFor="act-person">Person</Label>
        <Select value={user || "all"} onValueChange={v => setUser(v === "all" ? "" : v)}><SelectTrigger id="act-person"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">Everyone</SelectItem>{people.map(x => <SelectItem key={x.id} value={x.username}>{x.username} ({roleName(x.role)})</SelectItem>)}</SelectContent></Select></div>
      <div className="space-y-1"><Label htmlFor="act-page">Page</Label>
        <Select value={page || "all"} onValueChange={v => setPage(v === "all" ? "" : v)}><SelectTrigger id="act-page"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">Every page</SelectItem>{pages.map(x => <SelectItem key={x.page} value={x.page}>{x.name}</SelectItem>)}</SelectContent></Select></div>
      <div className="space-y-1"><Label htmlFor="act-kind">Kind</Label>
        <Select value={kind || "all"} onValueChange={v => setKind(v === "all" ? "" : v)}><SelectTrigger id="act-kind"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">Everything</SelectItem>{KINDS.map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent></Select></div>
      <div className="space-y-1"><Label htmlFor="act-range">When</Label>
        <Select value={range} onValueChange={v => setRange(v as Range)}><SelectTrigger id="act-range"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="today">Today</SelectItem><SelectItem value="yesterday">Yesterday</SelectItem><SelectItem value="week">This week</SelectItem>
            <SelectItem value="month">This month</SelectItem><SelectItem value="pick">Pick dates</SelectItem></SelectContent></Select></div>
      {range === "pick" && <div className="grid grid-cols-2 gap-2 sm:col-span-2">
        <div className="space-y-1"><Label htmlFor="act-from">From</Label><Input id="act-from" type="date" value={pick.from} max={nepalToday()} onChange={e => setPick({ ...pick, from: e.target.value })} />
          {pick.from && <p className="text-xs text-muted-foreground">{bsDay(pick.from)}</p>}</div>
        <div className="space-y-1"><Label htmlFor="act-to">To</Label><Input id="act-to" type="date" value={pick.to} max={nepalToday()} onChange={e => setPick({ ...pick, to: e.target.value })} />
          {pick.to && <p className="text-xs text-muted-foreground">{bsDay(pick.to)}</p>}</div>
      </div>}
    </div>
  );

  return (
    <div className="space-y-4">
      <Tabs value={tab} onValueChange={v => setTab(v as any)}><TabsList><TabsTrigger value="person">By person</TabsTrigger><TabsTrigger value="page">By page</TabsTrigger></TabsList></Tabs>

      {/* the people or the pages: tap one to see its day */}
      <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1 snap-x" role="list" aria-label={tab === "person" ? "People" : "Pages"}>
        {(tab === "person" ? people : pages.filter(x => x.changes || x.refused)).map(x => {
          const key = tab === "person" ? x.username : x.page, on = tab === "person" ? user === key : page === key;
          return (
            <button key={key} role="listitem" aria-pressed={on} onClick={() => { if (tab === "person") setUser(on ? "" : key); else setPage(on ? "" : key); setRange("today"); }}
              className={`snap-start shrink-0 min-w-[9.5rem] min-h-11 rounded-lg border px-3 py-2 text-left transition-colors duration-150 ${on ? "border-primary bg-primary/10" : "bg-card hover:bg-muted/60"}`}>
              <span className="block text-sm font-medium truncate">{tab === "person" ? x.username : x.name}</span>
              <span className="block text-xs text-muted-foreground tabular-nums">
                {tab === "person" ? `${roleName(x.role)} · ${x.today} today${x.refusedToday ? ` · ${x.refusedToday} not allowed` : ""}` : `${x.changes} change${x.changes === 1 ? "" : "s"} today · ${x.people} ${x.people === 1 ? "person" : "people"}`}
              </span>
              {tab === "person" && <span className="block text-xs text-muted-foreground">{x.lastSeen ? `Last seen ${shortDay(nepalDayOfIso(x.lastSeen))} ${time(x.lastSeen)}` : "Not seen yet"}</span>}
            </button>
          );
        })}
        {tab === "page" && !pages.some(x => x.changes || x.refused) && <p className="text-sm text-muted-foreground py-2">No changes on any page today.</p>}
      </div>

      <Card>
        <CardContent className="p-3 sm:p-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Input aria-label="Search the sentences" placeholder="Search, e.g. cappuccino or PB-0042" value={search} onChange={e => setSearch(e.target.value)} className="flex-1 min-w-[12rem]" />
            <Button variant="outline" className="md:hidden gap-2 min-h-10" aria-expanded={showFilters} onClick={() => setShowFilters(s => !s)}>
              <SlidersHorizontal className="w-4 h-4" /> Filters{nFilters ? ` (${nFilters})` : ""}</Button>
            <Button variant="outline" className="gap-2 min-h-10" onClick={() => download("csv")}><Download className="w-4 h-4" /> CSV</Button>
            <Button variant="outline" className="gap-2 min-h-10" onClick={() => download("print")}><Printer className="w-4 h-4" /> Print</Button>
          </div>
          <div className={showFilters ? "" : "hidden md:block"}>{filters}</div>
          {chosen.length > 0 && <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-muted-foreground">Showing</span>{chosen.map(c => <Badge key={String(c)} variant="secondary">{c}</Badge>)}
            <Button variant="ghost" size="sm" className="h-8 gap-1" onClick={() => { setUser(""); setPage(""); setKind(""); setSearch(""); }}><X className="w-3 h-3" /> Clear</Button>
          </div>}
        </CardContent>
      </Card>

      {loading && !data ? <p className="text-sm text-muted-foreground">Loading…</p>
        : !groups.length ? <Card><CardContent className="p-6 text-sm text-muted-foreground text-center text-pretty">Nothing for {bsDay(from)}{to !== from ? ` to ${bsDay(to)}` : ""}{chosen.length ? " with these filters" : ""}.</CardContent></Card>
        : <div className={`space-y-4 ${loading ? "opacity-60" : ""}`} aria-busy={loading}>
          {groups.map(g => (
            <section key={g.day} aria-labelledby={`day-${g.day}`}>
              <h3 id={`day-${g.day}`} className="text-sm font-semibold mb-2 flex items-baseline gap-2">{dayTitle(g.day)}<span className="text-xs font-normal text-muted-foreground tabular-nums">{g.n} line{g.n === 1 ? "" : "s"}</span></h3>
              <ul className="rounded-lg border divide-y bg-card overflow-hidden">
                {g.lines.map(l => (
                  <li key={l.key}>
                    <button onClick={() => openLine(l)} className="w-full text-left px-3 py-2.5 min-h-11 hover:bg-muted/50 focus-visible:bg-muted/50 transition-colors duration-150 flex flex-col md:flex-row md:items-baseline gap-0.5 md:gap-3">
                      <span className="text-xs md:text-sm text-muted-foreground tabular-nums md:w-12 shrink-0">{time(l.at)}</span>
                      <span className="text-sm md:w-56 shrink-0 truncate"><span className="font-medium">{l.username ?? "Unknown"}</span>{l.role && <span className="text-muted-foreground"> ({roleName(l.role)})</span>}</span>
                      <span className="text-xs md:text-sm text-muted-foreground md:w-40 shrink-0 truncate">{l.pageName ?? ""}</span>
                      <span className="text-sm flex-1 text-pretty">{l.outcome === "refused" && <Badge variant="destructive" className="mr-2 align-middle">Not allowed</Badge>}{l.what}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <div className="flex items-center justify-between gap-2 text-sm">
            <span className="text-muted-foreground tabular-nums">{data.total} line{data.total === 1 ? "" : "s"} · page {data.page} of {data.pages}</span>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" className="min-h-10 gap-1" disabled={p <= 1} onClick={() => setP(p - 1)}><ChevronLeft className="w-4 h-4" /> Newer</Button>
              <Button variant="outline" size="sm" className="min-h-10 gap-1" disabled={p >= data.pages} onClick={() => setP(p + 1)}>Older <ChevronRight className="w-4 h-4" /></Button>
            </div>
          </div>
        </div>}

      <Dialog open={!!open} onOpenChange={o => !o && setOpen(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader><DialogTitle className="text-balance pr-6">{open?.outcome === "refused" && <Badge variant="destructive" className="mr-2 align-middle">Not allowed</Badge>}{open?.what}</DialogTitle></DialogHeader>
          {open && <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1.5 text-sm min-w-0">
            <dt className="text-muted-foreground">When</dt><dd className="tabular-nums">{dayTitle(open.day)}, {time(open.at)}</dd>
            <dt className="text-muted-foreground">Who</dt><dd>{open.username ?? "Unknown"}</dd>
            <dt className="text-muted-foreground">Role then</dt><dd>{roleName(open.role) || "Not recorded"}</dd>
            <dt className="text-muted-foreground">Page</dt><dd>{open.pageName ?? "The app"}</dd>
            {open.actionName && <><dt className="text-muted-foreground">Action</dt><dd>{open.actionName}{open.count > 1 ? ` (${open.count} times)` : ""}</dd></>}
            {open.record && <><dt className="text-muted-foreground">Record</dt><dd>{open.record.exists === false ? "No longer there"
              : RECORD_PAGE[open.record.type] ? <Link href={RECORD_PAGE[open.record.type][0]} className="underline underline-offset-2">Open {RECORD_PAGE[open.record.type][1]}</Link> : "Kept"}</dd></>}
            {open.ip && <><dt className="text-muted-foreground">Address</dt><dd className="tabular-nums break-all">{open.ip}</dd></>}
          </dl>}
          {open?.changed?.length > 0 && <div className="space-y-1.5">
            <p className="text-sm font-semibold">What changed</p>
            <ul className="text-sm rounded-md border divide-y">{open.changed.map((c: any, i: number) => (
              <li key={i} className="px-3 py-1.5 grid grid-cols-[minmax(6rem,auto)_1fr] gap-3"><span className="text-muted-foreground first-letter:uppercase">{c.field}</span>
                <span className="break-words"><span className="line-through decoration-muted-foreground/60">{c.from}</span> <span aria-hidden>→</span><span className="sr-only">to</span> {c.to}</span></li>))}
            </ul>
          </div>}
        </DialogContent>
      </Dialog>
    </div>
  );
}
const nepalDayOfIso = (iso: string) => new Date(new Date(iso).getTime() + 345 * 60000).toISOString().slice(0, 10);

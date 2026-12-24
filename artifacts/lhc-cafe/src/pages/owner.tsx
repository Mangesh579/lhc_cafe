// Step 8: the Owner live view (docs/specs/step8-owner-live-view.md). Read-only, phone first, refreshed every 60 seconds
// while the tab is visible (with "refresh now"). The server sends each role only its own sections, so the page simply
// shows what came back; nothing is hidden here.
import { useState, useEffect, useCallback, useRef } from "react";
import { dayCount } from "@/lib/bsDate";
import { Link } from "wouter";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { rs } from "@/lib/payments";
import { useAuth } from "@/contexts/auth";
import { BackupsCard } from "@/components/BackupsCard";

const API_BASE = import.meta.env.VITE_API_BASE ?? "";
const pct = (v: number | null | undefined) => (v == null ? "" : `${v > 0 ? "+" : ""}${v.toFixed(1)}%`);
const LEVEL: Record<string, string> = { red: "border-red-300 bg-red-50 text-red-900", amber: "border-amber-300 bg-amber-50 text-amber-900", info: "border-sky-200 bg-sky-50 text-sky-900" };

function Tile({ title, children, to }: { title: string; children: React.ReactNode; to?: string }) {
  return (
    <Card><CardContent className="p-4 space-y-1.5">
      <div className="flex items-baseline justify-between gap-2"><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</p>{to && <Link href={to} data-tap className="inline-flex items-center px-1 text-xs underline text-muted-foreground">open</Link>}</div>
      {children}
    </CardContent></Card>
  );
}
const Row = ({ l, v, strong }: { l: string; v: React.ReactNode; strong?: boolean }) => <p className={`flex justify-between gap-3 text-sm ${strong ? "font-semibold" : ""}`}><span className="text-muted-foreground">{l}</span><span className="tabular-nums text-right">{v}</span></p>;

export default function Owner() {
  const role = (useAuth().user?.role as string | undefined) ?? "";
  const [s, setS] = useState<any>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const etag = useRef<string | null>(null);
  const load = useCallback(async () => {
    setBusy(true);
    try {
      const r = await fetch(`${API_BASE}/api/owner/summary`, { headers: { Authorization: `Bearer ${localStorage.getItem("lhc_token")}`, ...(etag.current ? { "If-None-Match": etag.current } : {}) }, cache: "no-store" });
      if (r.status === 304) { setErr(""); return; }
      const d = await r.json().catch(() => null);
      if (!r.ok) { setErr(d?.error ?? "Could not load the summary"); return; }
      etag.current = r.headers.get("ETag");
      setS(d); setErr("");
    } catch { setErr("Reconnecting…"); }
    finally { setBusy(false); }
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(() => { if (document.visibilityState === "visible") load(); }, 60000);
    const v = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", v);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", v); };
  }, [load]);

  if (!s) return <div className="p-4 text-sm text-muted-foreground">{err || "Loading…"}</div>;
  // 8-fix: a section the server could not build comes as { error: true }: its card says so, the rest still shows
  const ok = (x: any) => (x && !x.error ? x : null);
  const failed = (title: string) => <Tile title={title}><p className="text-sm text-amber-700">Could not load this part. It is retried on the next refresh.</p></Tile>;
  const t = ok(s.today), m = t?.modes;
  const asOf = new Date(s.asOf).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kathmandu" });
  return (
    <div className="p-4 md:p-6 space-y-4 max-w-6xl">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div><h1 className="text-3xl font-serif font-bold">Today at LHC</h1><p className="text-sm text-muted-foreground">{s.dayBs} · as of {asOf}{err ? ` · ${err}` : ""}</p></div>
        <Button size="sm" variant="outline" disabled={busy} onClick={load}>{busy ? "Refreshing…" : "Refresh now"}</Button>
      </div>

      {s.attention?.length > 0 && <div className="space-y-1.5">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Needs attention</p>
        {s.attention.map((a: any, i: number) => {
          const box = `block rounded-md border px-3 py-2 text-sm ${LEVEL[a.level] ?? LEVEL.info}`;
          // usability 2026-11-30: an arrow shows each item opens the page where it is fixed
          return a.link ? <Link key={i} href={a.link} data-tap className={`${box} flex items-center justify-between gap-2 hover:underline`}><span>{a.text}</span><span aria-hidden className="shrink-0 text-xs font-semibold">Open →</span></Link> : <p key={i} className={box}>{a.text}</p>;
        })}
      </div>}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {!t ? failed("Today so far") : <Tile title="Today so far" to="/ledgers">
          <p className="text-3xl font-bold tabular-nums">{rs(t.sales)}</p>
          <p className="text-sm text-muted-foreground">{t.orders} orders · average {rs(t.avgBill)}</p>
          <p className={`text-sm ${t.lastWeek.change >= 0 ? "text-emerald-700" : "text-red-700"}`}>{t.lastWeek.change >= 0 ? "+" : ""}{rs(t.lastWeek.change)} {pct(t.lastWeek.changePct)} vs last week ({rs(t.lastWeek.sales)} by this time)</p>
          <div className="pt-1 border-t">
            <Row l="Cash" v={rs(m.cash)} /><Row l="QR" v={rs(m.qr)} /><Row l="Card Nabil" v={rs(m.cardNabil)} /><Row l="Card HBL" v={rs(m.cardHbl)} />
            {m.cardSulimha > 0 && <Row l="Card (Sulimha machines)" v={rs(m.cardSulimha)} />}{m.cardUnknown > 0 && <Row l="Card (no machine)" v={rs(m.cardUnknown)} />}<Row l="Credit" v={rs(m.credit)} />
          </div>
        </Tile>}

        {!ok(s.drawer) ? failed("Cash drawer") : <Tile title="Cash drawer" to="/cash-drawer">
          <p className="text-2xl font-bold tabular-nums">{rs(s.drawer.expected)}</p>
          <p className="text-sm text-muted-foreground">expected now · drawer {s.drawer.status}</p>
          {s.drawer.salariesAndAdvances > 0 && <Row l="Salaries and staff advances" v={rs(s.drawer.salariesAndAdvances)} />}
          {s.drawer.lastClose && <Row l={`Last close (${s.drawer.lastClose.day})`} v={s.drawer.lastClose.difference ? <span className="text-amber-700">{rs(s.drawer.lastClose.difference)} difference</span> : "no difference"} />}
          {ok(s.banks) && <div className="pt-1 border-t">
            <Row l="Bank Nabil" v={rs(s.banks.nabil)} /><Row l="Bank HBL" v={rs(s.banks.hbl)} />
            <p className="text-xs text-muted-foreground">As posted up to {s.banks.postedUpTo ?? "no day"}. Since then: in {rs(s.banks.sincePosting.moneyIn)}, out {rs(s.banks.sincePosting.moneyOut)}.</p>
          </div>}
        </Tile>}

        {s.profit?.error ? failed("Profit estimate today") : s.profit && <Tile title="Profit estimate today">
          <p className="text-2xl font-bold tabular-nums">{rs(s.profit.profit)}</p>
          <p className="text-sm text-muted-foreground">on {rs(s.profit.revenue)} {s.profit.marginPct != null ? `(${s.profit.marginPct.toFixed(1)}%)` : ""} · {s.profit.orders} orders costed</p>
          {s.profit.excludedOrders > 0 && <p className="text-xs text-amber-700">{s.profit.excludedOrders} order(s) left out: a recipe cost is missing.</p>}
          {!s.profit.overheadAvailable && <p className="text-xs text-muted-foreground">Overheads not yet estimated for this month.</p>}
        </Tile>}

        {s.owedToLhc?.error ? failed("Owed to LHC") : s.owedToLhc && <Tile title="Owed to LHC" to="/receivables">
          <p className="text-2xl font-bold tabular-nums">{rs(s.owedToLhc.total)}</p>
          <p className={`text-sm ${s.owedToLhc.overdue > 0 ? "text-red-700" : "text-muted-foreground"}`}>overdue {rs(s.owedToLhc.overdue)}</p>
          {s.owedToLhc.biggest.map((c: any) => <Row key={`b${c.customerId}`} l={c.name} v={rs(c.balance)} />)}
          {s.owedToLhc.oldest.length > 0 && <p className="text-xs text-muted-foreground pt-1">Oldest: {s.owedToLhc.oldest.map((c: any) => `${c.name} (due ${c.oldestDue})`).join(", ")}</p>}
        </Tile>}

        {s.lhcOwes?.error ? failed("LHC owes suppliers") : s.lhcOwes && <Tile title="LHC owes suppliers" to="/suppliers">
          <p className="text-2xl font-bold tabular-nums">{rs(s.lhcOwes.dueThisWeek + s.lhcOwes.overdue)}</p>
          <p className="text-sm text-muted-foreground">due this week {rs(s.lhcOwes.dueThisWeek)} · overdue {rs(s.lhcOwes.overdue)} · all open {rs(s.lhcOwes.total)}</p>
          {s.lhcOwes.top.map((b: any) => <Row key={b.id} l={`${b.supplier} · ${b.billNumber ?? ""}`} v={`${rs(b.balance)} · ${b.dueDate}`} />)}
        </Tile>}

        {s.school?.error ? failed("School") : s.school && <Tile title="School" to="/school">
          <p className="text-2xl font-bold tabular-nums">{rs(s.school.owed)}</p>
          <p className={`text-sm ${s.school.overdue > 0 ? "text-red-700" : "text-muted-foreground"}`}>fees owed · overdue {rs(s.school.overdue)}</p>
          <Row l="Batches running" v={s.school.batchesRunning} /><Row l="Starting this week" v={s.school.batchesStarting} />
        </Tile>}

        {s.rooms?.error ? failed("Rooms") : s.rooms && <Tile title="Rooms" to="/hotel?tab=rooms">
          <p className="text-2xl font-bold tabular-nums">{s.rooms.open} <span className="text-base font-normal text-muted-foreground">stays open</span></p>
          <Row l="Check-ins today" v={s.rooms.checkIns} /><Row l="Check-outs today" v={s.rooms.checkOuts} /><Row l="Breakfasts expected" v={s.rooms.breakfastsExpected} />
        </Tile>}

        {!ok(s.stock) ? failed("Stock") : <Tile title="Stock" to="/inventory">
          <p className="text-2xl font-bold tabular-nums">{s.stock.low} <span className="text-base font-normal text-muted-foreground">below minimum</span></p>
          {s.stock.lowItems.map((x: any) => <Row key={x.name} l={x.name} v={`${x.current} / ${x.min} ${x.unit ?? ""}`} />)}
          <p className="text-sm pt-1 border-t">{s.stock.notSelling} menu item(s) not sold in {dayCount(s.stock.notSellingDays)}</p>
          {s.stock.notSellingItems.length > 0 && <p className="text-xs text-muted-foreground">{s.stock.notSellingItems.join(", ")}{s.stock.notSelling > 5 ? "…" : ""}</p>}
        </Tile>}

        {s.removals?.error ? failed("Removed today") : s.removals && <Tile title="Removed today" to="/order-log">
          <p className="text-2xl font-bold tabular-nums">{rs(s.removals.amount)} <span className="text-base font-normal text-muted-foreground">{s.removals.count} removal{s.removals.count === 1 ? "" : "s"}</span></p>
          {s.removals.byPerson.length === 0 ? <p className="text-sm text-muted-foreground">No items removed or KOTs cancelled today.</p>
            : s.removals.byPerson.map((p: any) => <Row key={p.by} l={p.by} v={[p.items ? `${p.items} item${p.items === 1 ? "" : "s"} ${rs(p.itemsAmount)}` : "", p.kots ? `${p.kots} KOT${p.kots === 1 ? "" : "s"} ${rs(p.kotsAmount)}` : ""].filter(Boolean).join(" · ")} />)}
        </Tile>}

        {(role === "admin" || role === "accountant") && <BackupsCard admin={role === "admin"} />}
      </div>
      {s.ledger && <p className="text-xs text-muted-foreground">Ledger posted up to {s.ledger.postedUpToBs ?? "no day yet"}. Today's figures are live; balances and dues refresh every few minutes.</p>}
    </div>
  );
}

// Build 13 A1 (owner, 2026-12-21): the count list in the current cycle. A sticky progress bar ("Counted 23 of 140 · 117 to go"),
// three tabs (To count, Done, All), the ingredients grouped by their category (none = "Other") with "x of y counted", category
// chips that jump to a category, and on phones a sticky "Next item". Never-counted and overdue items come first. A counted item
// is offered again only after the gap (the admin's setting); "Count again" earlier asks for a short reason.
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Check, ChevronDown } from "lucide-react";

type Row = { id: number; name: string; unit: string; department: string; category: string; state: "never" | "overdue" | "due" | "done"; overdueDays: number;
  last: { counted: number; countedBy: string; countedAt: string; status: string; day: string } | null; nextFromLabel: string | null; lastDayLabel: string | null };
type Tab = "todo" | "done" | "all";
const time = (at: string) => new Date(at).toLocaleTimeString("en-GB", { timeZone: "Asia/Kathmandu", hour: "2-digit", minute: "2-digit" });
const noYear = (label: string | null) => (label ?? "").replace(/\s\d{4}$/, "");
const fmtQty = (n: number) => Number(n).toLocaleString("en-IN", { maximumFractionDigits: 3 });
const slug = (c: string) => `cat-${c.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;

export function CountCycle({ data, dept, onCount, onCountAgain, extra, approves, onSaveCycle }: {
  data: any; dept: "kitchen" | "drink"; onCount: (row: Row) => void; onCountAgain: (row: Row) => void;
  extra?: (row: Row) => React.ReactNode; approves: boolean; onSaveCycle: (cycleDays: number, gapDays: number) => void;
}) {
  const [tab, setTab] = useState<Tab>("todo");
  const [lastCat, setLastCat] = useState<string | null>(null);
  const rows: Row[] = useMemo(() => (data?.rows ?? []).filter((r: Row) => (dept === "kitchen") === (r.department === "kitchen")), [data, dept]);
  const prog = data?.progress?.[dept] ?? { total: 0, done: 0, toGo: 0, categories: [] };
  const settings = data?.settings?.[dept] ?? { cycleDays: 15, gapDays: 12 };
  const [cyc, setCyc] = useState({ cycleDays: String(settings.cycleDays), gapDays: String(settings.gapDays) });
  useEffect(() => setCyc({ cycleDays: String(settings.cycleDays), gapDays: String(settings.gapDays) }), [settings.cycleDays, settings.gapDays]);
  const shown = rows.filter(r => tab === "all" || (tab === "done") === (r.state === "done"));
  const cats: { category: string; total: number; done: number }[] = prog.categories;
  const listRef = useRef<HTMLDivElement>(null);
  const today = data?.today;

  const count = (r: Row) => { setLastCat(r.category); onCount(r); };
  // the next item still to count in the category being counted (else the first one anywhere)
  const next = () => {
    const todo = rows.filter(r => r.state !== "done");
    const r = todo.find(x => x.category === lastCat) ?? todo[0];
    if (!r) return;
    if (tab === "done") setTab("todo");
    setTimeout(() => { const el = document.getElementById(`count-row-${r.id}`); el?.scrollIntoView({ behavior: "smooth", block: "center" }); (el?.querySelector("button") as HTMLButtonElement | null)?.focus(); }, 0);
  };
  const pct = prog.total ? Math.round((prog.done / prog.total) * 100) : 0;

  return (
    <div className="space-y-3" ref={listRef}>
      <div className="sticky top-0 z-10 -mx-1 px-1 py-2 bg-background/95 backdrop-blur border-b space-y-2">
        <div className="flex items-baseline justify-between gap-2 flex-wrap">
          <p className="font-semibold tabular-nums" aria-live="polite">Counted {prog.done} of {prog.total} · {prog.toGo} to go</p>
          <p className="text-xs text-muted-foreground">Everything every {settings.cycleDays} days; an item is counted again after {settings.gapDays} days</p>
        </div>
        <div className="h-2 rounded-full bg-muted overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={prog.total} aria-valuenow={prog.done} aria-label="Counted this cycle">
          <div className="h-full bg-emerald-600 transition-[width] duration-300" style={{ width: `${pct}%` }} />
        </div>
        <div className="flex gap-1.5 overflow-x-auto pb-0.5" aria-label="Jump to a category">
          {cats.map(c => <a key={c.category} href={`#${slug(c.category)}`} className={`shrink-0 rounded-full border px-2.5 py-1 text-xs tabular-nums ${c.done === c.total ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/30" : ""}`}>
            {c.done === c.total && <Check className="inline h-3 w-3 mr-0.5" aria-hidden />}{c.category} {c.done}/{c.total}</a>)}
        </div>
        <div className="inline-flex rounded-md border p-0.5 bg-muted/30" role="tablist" aria-label="Which items">
          {([["todo", `To count (${prog.toGo})`], ["done", `Done (${prog.done})`], ["all", `All (${prog.total})`]] as [Tab, string][]).map(([k, l]) =>
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`px-3 py-1.5 text-sm rounded transition-colors ${tab === k ? "bg-background shadow-sm font-medium" : "text-muted-foreground"}`}>{l}</button>)}
        </div>
      </div>

      {!shown.length && <p className="text-sm text-muted-foreground py-6 text-center">{tab === "todo" ? (prog.total ? "Everything is counted for this cycle." : "No ingredients here.") : tab === "done" ? "Nothing counted yet in this cycle." : "No ingredients here."}</p>}
      {cats.map(c => {
        const list = shown.filter(r => r.category === c.category);
        if (!list.length) return null;
        const complete = c.done === c.total;
        return <details key={c.category} id={slug(c.category)} open={!complete || tab !== "todo"} className="rounded-md border scroll-mt-48 group">
          <summary className="cursor-pointer list-none flex items-center justify-between gap-2 px-3 py-2 bg-muted/30">
            <span className="font-medium">{complete && <Check className="inline h-4 w-4 mr-1 text-emerald-700" aria-label="all counted" />}{c.category}</span>
            <span className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums">{c.done} of {c.total} counted<ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden /></span>
          </summary>
          <ul className="divide-y">{list.map(r => <li key={r.id} id={`count-row-${r.id}`} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 scroll-mt-48">
            <div className="min-w-0">
              <p className="font-medium">{r.name} <span className="text-xs text-muted-foreground font-normal">{r.unit}</span>
                {r.state === "never" && <span className="ml-2 rounded bg-blue-100 text-blue-900 px-1.5 py-0.5 text-xs">Never counted</span>}
                {r.state === "overdue" && <span className="ml-2 rounded bg-red-100 text-red-900 px-1.5 py-0.5 text-xs">Overdue {r.overdueDays} {r.overdueDays === 1 ? "day" : "days"}</span>}
              </p>
              {r.last && <p className={`text-xs ${r.state === "done" ? "text-emerald-800" : "text-muted-foreground"}`}>
                {r.state === "done" && <Check className="inline h-3.5 w-3.5 mr-0.5" aria-hidden />}
                Counted {r.last.day === today ? "today" : noYear(r.lastDayLabel)} {time(r.last.countedAt)} by {r.last.countedBy}: {fmtQty(r.last.counted)} {r.unit}{r.last.status === "pending" ? " (waiting for the admin)" : ""}
                {r.state === "done" && r.nextFromLabel ? ` · Next count from ${noYear(r.nextFromLabel)}` : ""}</p>}
              {extra?.(r)}
            </div>
            {r.state === "done"
              ? <Button size="sm" variant="ghost" onClick={() => { setLastCat(r.category); onCountAgain(r); }}>Count again</Button>
              : <Button size="sm" className="min-h-10 min-w-20" onClick={() => count(r)}>Count</Button>}
          </li>)}</ul>
        </details>;
      })}

      {approves && <div className="rounded-md border p-3 flex flex-wrap items-end gap-2 text-sm">
        <div className="space-y-1"><Label htmlFor={`cyc-${dept}`}>Count everything every (days)</Label><Input id={`cyc-${dept}`} className="w-24" inputMode="numeric" value={cyc.cycleDays} onChange={e => setCyc({ ...cyc, cycleDays: e.target.value })} /></div>
        <div className="space-y-1"><Label htmlFor={`gap-${dept}`}>Count an item again after (days)</Label><Input id={`gap-${dept}`} className="w-24" inputMode="numeric" value={cyc.gapDays} onChange={e => setCyc({ ...cyc, gapDays: e.target.value })} /></div>
        <Button variant="outline" onClick={() => onSaveCycle(Number(cyc.cycleDays), Number(cyc.gapDays))}>Save the cycle</Button>
        <p className="text-xs text-muted-foreground basis-full">The gap is never longer than the cycle: with 15 and 12, an item counted today is offered again from day 12 and is overdue after day 15.</p>
      </div>}

      {prog.toGo > 0 && <div className="md:hidden sticky bottom-3 flex justify-end pointer-events-none">
        <Button className="pointer-events-auto shadow-lg min-h-11" onClick={next}>Next item</Button>
      </div>}
    </div>
  );
}

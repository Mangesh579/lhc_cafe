// Inventory (migration 042; owner's approval, 2026-12-04): Stock by date (opening, movements, closing, chain breaks, filters,
// Excel), the per-ingredient Summary, Counts (blind entry, the admin's decisions, tolerances and the weekly list) and the
// dashboard card. Rs values come from the server for the admin and the accountant only.
import { askText } from "@/components/ui/ask";
import { useState, useEffect, useCallback, useMemo } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useAccess } from "@/lib/access";
import { useAuth } from "@/contexts/auth";
import { Link } from "wouter";
import { CountCycle } from "@/components/CountCycle";
import { PageHelp } from "@/components/ui/page-help";
import { LoadError } from "@/components/ui/load-error";

const API_BASE = import.meta.env.VITE_API_BASE ?? "";
const hdrs = () => ({ "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` });
async function call(path: string, method = "GET", body?: unknown) {
  const r = await fetch(`${API_BASE}/api${path}`, { method, headers: hdrs(), body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw { status: r.status, ...(data ?? {}), error: data?.error ?? "Request failed" };
  return data;
}
const SELECT = "h-9 rounded-md border border-input bg-background px-2 text-sm";
const TYPES: [string, string][] = [["sale", "Sale"], ["recipe_component", "Recipe component"], ["sale_reversal", "Sale reversed"], ["purchase", "Purchase"], ["purchase_return", "Purchase return"],
  ["waste", "Waste"], ["adjustment", "Adjustment"], ["count", "Count"], ["opening", "Opening"], ["other", "Other"]];
// the default count tolerance by unit, as on the server (lib/stockLedger.ts): 15 g or ml, 0.015 kg or litre, 0 otherwise
export function defaultTolerance(unit: string) {
  const u = String(unit ?? "").trim().toLowerCase().replace(/\.$/, "");
  if (/^(g|gm|gms|gr|gram|grams|ml|millilitre|milliliter|millilitres|milliliters)$/.test(u)) return 15;
  if (/^(kg|kgs|kilo|kilos|kilogram|kilograms|l|lt|ltr|ltrs|litre|liter|litres|liters)$/.test(u)) return 0.015;
  return 0;
}
const nepalToday = () => new Date(Date.now() + 345 * 60000).toISOString().slice(0, 10);
const fmt = (n: number | null | undefined, unit = "") => n == null ? "—" : `${Number(n).toLocaleString("en-IN", { maximumFractionDigits: 3 })}${unit ? ` ${unit}` : ""}`;
const rs = (n: number | null | undefined) => n == null ? "" : `Rs ${Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const signed = (n: number) => `${n > 0 ? "+" : ""}${fmt(n)}`;

// Build 10: the department filter offers only the department(s) the role sees (the API returns only those rows)
function DeptOptions() {
  const { sees } = useAccess();
  return <><option value="">All</option>{sees("kitchen") && <option value="kitchen">Kitchen</option>}{sees("drink") && <option value="drink">Drink</option>}</>;
}
function useItems() {
  const [items, setItems] = useState<any[]>([]);
  useEffect(() => { call("/inventory").then(x => setItems(Array.isArray(x) ? x : [])).catch(() => setItems([])); }, []);
  return items;
}

// ── Stock by date ──
export function StockByDate() {
  const { toast } = useToast();
  const items = useItems();
  const [f, setF] = useState<any>({ from: nepalToday(), to: "", itemId: "", department: "", category: "", types: [] as string[], user: "", orderId: "", manual: false, outside: false });
  // owner, 2026-12-13: a menu item (typed and picked from the list): the stock its sales took, with totals per ingredient
  const [menu, setMenu] = useState<{ id: number; name: string }[]>([]);
  const [menuText, setMenuText] = useState("");
  useEffect(() => { call("/menu-items").then((xs: any) => setMenu((Array.isArray(xs) ? xs : []).map((m: any) => ({ id: m.id, name: m.name })).sort((a: any, b: any) => a.name.localeCompare(b.name)))).catch(() => setMenu([])); }, []);
  // worked out when the list is asked for, so a name typed before the menu list arrived still counts
  const menuPicked = menu.find(x => x.name.toLowerCase() === menuText.trim().toLowerCase());
  const [d, setD] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const cats = useMemo(() => [...new Set(items.filter(i => !f.department || i.department === f.department).map(i => i.category).filter(Boolean))].sort(), [items, f.department]);
  const qs = () => new URLSearchParams(Object.entries({ ...f, types: f.types.join(","), manual: f.manual ? "1" : "", outside: f.outside ? "1" : "", menuItemId: menuPicked ? String(menuPicked.id) : "" }).filter(([, v]) => v !== "" && v != null) as any).toString();
  const load = async () => {
    setBusy(true);
    try { setD({ ...(await call(`/inventory/stock-log?${qs()}`)), menuItemName: menuPicked?.name ?? null }); } catch (e: any) { toast({ title: "Could not load", description: e.error, variant: "destructive" }); } finally { setBusy(false); }
  };
  useEffect(() => { load(); }, []);
  const excel = async () => {
    const r = await fetch(`${API_BASE}/api/inventory/stock-log/export?${qs()}`, { headers: hdrs() });
    if (!r.ok) { const e = await r.json().catch(() => ({})); toast({ title: "Excel failed", description: e.error, variant: "destructive" }); return; }
    const url = URL.createObjectURL(await r.blob()); const a = document.createElement("a"); a.href = url; a.download = `StockLog_${f.from}${f.to ? `_${f.to}` : ""}.xlsx`; a.click(); URL.revokeObjectURL(url);
  };
  const tog = (t: string) => setF({ ...f, types: f.types.includes(t) ? f.types.filter((x: string) => x !== t) : [...f.types, t] });
  const it = d?.item;
  return (
    <div className="space-y-3">
      <Card><CardContent className="p-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4 text-sm">
        <div className="space-y-1"><Label htmlFor="sd-from">Date</Label><Input id="sd-from" type="date" value={f.from} onChange={e => setF({ ...f, from: e.target.value })} /></div>
        <div className="space-y-1"><Label htmlFor="sd-to">Second date (optional)</Label><Input id="sd-to" type="date" value={f.to} onChange={e => setF({ ...f, to: e.target.value })} /></div>
        <div className="space-y-1"><Label htmlFor="sd-item">Ingredient</Label><select id="sd-item" className={`${SELECT} w-full`} value={f.itemId} onChange={e => setF({ ...f, itemId: e.target.value })}>
          <option value="">All ingredients</option>{items.filter(i => !f.department || i.department === f.department).map(i => <option key={i.id} value={i.id}>{i.name}</option>)}</select></div>
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1"><Label htmlFor="sd-dept">Department</Label><select id="sd-dept" className={`${SELECT} w-full`} value={f.department} onChange={e => { const dep = e.target.value; setF({ ...f, department: dep, category: "", itemId: !dep || items.find(i => String(i.id) === String(f.itemId))?.department === dep ? f.itemId : "" }); }}><DeptOptions /></select></div>
          <div className="space-y-1"><Label htmlFor="sd-cat">Category</Label><select id="sd-cat" className={`${SELECT} w-full`} value={f.category} onChange={e => setF({ ...f, category: e.target.value })}><option value="">All</option>{cats.map(c => <option key={c} value={c}>{c}</option>)}</select></div>
        </div>
        <div className="space-y-1"><Label htmlFor="sd-user">Staff member</Label><Input id="sd-user" value={f.user} onChange={e => setF({ ...f, user: e.target.value })} placeholder="username" /></div>
        <div className="space-y-1"><Label htmlFor="sd-menu">Menu item</Label><Input id="sd-menu" list="sd-menu-list" value={menuText} onChange={e => setMenuText(e.target.value)} placeholder="Type to search, e.g. Latte" />
          <datalist id="sd-menu-list">{menu.map(m => <option key={m.id} value={m.name} />)}</datalist>
          {menuText && menu.length > 0 && !menuPicked && <p className="text-sm text-amber-700">Pick a menu item from the list.</p>}</div>
        <div className="space-y-1"><Label htmlFor="sd-order">Order number</Label><Input id="sd-order" value={f.orderId} onChange={e => setF({ ...f, orderId: e.target.value })} placeholder="#123" /></div>
        <div className="sm:col-span-2 space-y-1"><span className="text-xs font-medium">Type</span><div className="flex flex-wrap gap-1">{TYPES.map(([k, l]) =>
          <button key={k} type="button" aria-pressed={f.types.includes(k)} onClick={() => tog(k)} className={`rounded-full border px-2.5 py-1 text-xs ${f.types.includes(k) ? "bg-primary text-primary-foreground border-primary" : "bg-background"}`}>{l}</button>)}</div></div>
        <label className="flex items-center gap-2"><input type="checkbox" checked={f.manual} onChange={e => setF({ ...f, manual: e.target.checked })} /> Only manual adjustments and counts</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={f.outside} onChange={e => setF({ ...f, outside: e.target.checked })} /> Only counts outside the tolerance</label>
        <div className="flex gap-2 items-end sm:col-span-2 lg:col-span-2 lg:justify-end"><Button disabled={busy} onClick={load}>{busy ? "Loading…" : "Show"}</Button><Button variant="outline" onClick={excel}>Excel</Button></div>
      </CardContent></Card>
      {it && <Card className="border-primary/40"><CardContent className="p-3 text-sm flex flex-wrap gap-x-6 gap-y-1">
        <span><strong>{it.name}</strong></span><span>Opening {d.from}: <strong>{fmt(it.opening, it.unit)}</strong></span>
        <span>Purchases {signed(it.purchases)}</span><span>Sales {signed(it.sales)}</span><span>Waste {signed(it.waste)}</span><span>Adjustments and counts {signed(it.adjustments)}</span>
        <span>Closing {d.to}: <strong>{fmt(it.closing, it.unit)}</strong></span>
        {Math.abs(it.unexplained) > 0.0005 && <span className="text-red-700 font-medium">Unexplained {signed(it.unexplained)} (see the red rows)</span>}
        {!d.rows.length && <span className="text-muted-foreground">No movement: the last closing carries forward.</span>}
      </CardContent></Card>}
      {d?.byIngredient && <Card className="border-primary/40"><CardContent className="p-0 overflow-x-auto">
        <p className="px-3 pt-3 text-sm font-medium">What selling {d.menuItemName ?? "this item"} took, {d.from}{d.to !== d.from ? ` to ${d.to}` : ""}</p>
        <table className="w-full text-sm"><thead className="text-xs text-muted-foreground text-right"><tr><th className="px-3 py-2 text-left">Ingredient</th><th className="px-2 py-2">Out</th><th className="px-2 py-2">Put back (cancelled)</th><th className="px-2 py-2">Net used</th><th className="px-3 py-2">Orders</th></tr></thead>
          <tbody className="divide-y">{d.byIngredient.map((r: any) => <tr key={r.inventoryItemId} className="text-right tabular-nums"><td className="px-3 py-1.5 text-left">{r.ingredientName}</td><td className="px-2 py-1.5">{fmt(r.out, r.unit)}</td><td className="px-2 py-1.5">{r.back ? fmt(r.back, r.unit) : "—"}</td><td className="px-2 py-1.5 font-medium">{fmt(r.net, r.unit)}</td><td className="px-3 py-1.5">{r.orders}</td></tr>)}
            {!d.byIngredient.length && <tr><td colSpan={5} className="px-3 py-3 text-left text-muted-foreground">No sale of this item in this view.</td></tr>}</tbody></table>
      </CardContent></Card>}
      {d?.truncated && <p className="text-sm text-amber-800">Only the first {d.rows.length.toLocaleString("en-IN")} rows are shown. Choose fewer days or a filter to see the rest.</p>}
      {d && d.chainBreaks > 0 && <p className="text-sm text-red-700">{d.chainBreaks} row{d.chainBreaks === 1 ? "" : "s"} where the stock before is not the previous row's stock after (a chain break).</p>}
      {d && <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-sm min-w-[720px]">
        <thead className="bg-muted/40 text-xs text-muted-foreground text-left"><tr><th className="px-3 py-2">Day, time</th><th className="px-2 py-2">Ingredient</th><th className="px-2 py-2">Type</th><th className="px-2 py-2 text-right">Change</th><th className="px-2 py-2 text-right">Before → after</th><th className="px-3 py-2">Reason</th></tr></thead>
        <tbody className="divide-y">{d.rows.map((r: any) => <tr key={r.id} className={r.chainBreak ? "bg-red-50" : ""}>
          <td className="px-3 py-1.5 whitespace-nowrap">{r.day} {new Date(r.createdAt).toLocaleTimeString("en-GB", { timeZone: "Asia/Kathmandu", hour: "2-digit", minute: "2-digit" })}</td>
          <td className="px-2 py-1.5">{r.ingredientName}</td><td className="px-2 py-1.5">{r.typeLabel}{r.orderId ? <span className="text-xs text-muted-foreground"> · order #{r.orderId}</span> : null}</td>
          <td className={`px-2 py-1.5 text-right tabular-nums ${r.changeAmount < 0 ? "text-red-700" : "text-green-700"}`}>{signed(r.changeAmount)}</td>
          <td className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap">{fmt(r.stockBefore)} → {fmt(r.stockAfter)} {r.unit}</td>
          <td className="px-3 py-1.5">{r.reason}{r.changedBy ? <span className="text-xs text-muted-foreground"> · {r.changedBy}</span> : null}{r.chainBreak && <span className="block text-xs text-red-700">Chain break: {r.chainBreak}</span>}</td>
        </tr>)}{!d.rows.length && <tr><td colSpan={6} className="px-3 py-4 text-muted-foreground">No movement in this view.</td></tr>}</tbody>
      </table></CardContent></Card>}
    </div>
  );
}

// ── Summary ──
export function StockSummary() {
  const { toast } = useToast();
  const [from, setFrom] = useState(nepalToday().slice(0, 8) + "01"), [to, setTo] = useState(nepalToday()), [dept, setDept] = useState("");
  const [d, setD] = useState<any>(null);
  const load = useCallback(() => call(`/inventory/summary?from=${from}&to=${to}${dept ? `&department=${dept}` : ""}`).then(setD).catch((e: any) => toast({ title: "Could not load", description: e.error, variant: "destructive" })), [from, to, dept]);
  useEffect(() => { load(); }, []);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2 items-end text-sm">
        <div className="space-y-1"><Label htmlFor="ss-from">From</Label><Input id="ss-from" type="date" value={from} onChange={e => setFrom(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="ss-to">To</Label><Input id="ss-to" type="date" value={to} onChange={e => setTo(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="ss-dept">Department</Label><select id="ss-dept" className={SELECT} value={dept} onChange={e => setDept(e.target.value)}><DeptOptions /></select></div>
        <Button onClick={load}>Show</Button>
      </div>
      <p className="text-sm text-muted-foreground">Opening + purchases − sales − waste ± adjustments and counts = closing. "Unexplained" is what the Stock Log rows do not account for: 0 wherever the chain is whole.</p>
      {d && <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-sm min-w-[820px]">
        <thead className="bg-muted/40 text-xs text-muted-foreground text-right"><tr><th className="px-3 py-2 text-left">Ingredient</th><th className="px-2 py-2">Opening</th><th className="px-2 py-2">Purchases</th><th className="px-2 py-2">Sales</th><th className="px-2 py-2">Waste</th><th className="px-2 py-2">Adjust. + counts</th><th className="px-2 py-2">Other</th><th className="px-2 py-2">Closing</th><th className="px-3 py-2">Unexplained</th></tr></thead>
        <tbody className="divide-y tabular-nums text-right">{d.rows.map((r: any) => <tr key={r.inventoryItemId} className={Math.abs(r.unexplained) > 0.0005 ? "bg-red-50" : ""}>
          <td className="px-3 py-1.5 text-left">{r.name} <span className="text-xs text-muted-foreground">{r.unit}</span>{r.chainBreaks.length > 0 && <span className="block text-xs text-red-700">{r.chainBreaks.length} chain break{r.chainBreaks.length === 1 ? "" : "s"}</span>}</td>
          <td className="px-2 py-1.5">{fmt(r.opening)}</td><td className="px-2 py-1.5">{signed(r.purchases)}</td><td className="px-2 py-1.5">{signed(r.sales)}</td><td className="px-2 py-1.5">{signed(r.waste)}</td>
          <td className="px-2 py-1.5">{signed(r.adjustments)}</td><td className="px-2 py-1.5">{signed(r.other)}</td><td className="px-2 py-1.5 font-medium">{fmt(r.closing)}</td><td className="px-3 py-1.5">{Math.abs(r.unexplained) > 0.0005 ? signed(r.unexplained) : "0"}</td>
        </tr>)}</tbody></table></CardContent></Card>}
    </div>
  );
}

// ── Counts ──
export function StockCounts() {
  const { toast } = useToast();
  const { user } = useAuth();
  const items = useItems();
  // Kitchen / Drink and coffee, as on the Ingredients tab (Build 10: the department(s) the role sees, starting on its own)
  const { sees, homeDept, can } = useAccess();
  // Build 11: approving counts and setting tolerances is the stock page's Approve, for the item's department
  const approves = (d: string) => can(d === "kitchen" ? "stock_kitchen" : "stock_drinks", "approve");
  const [dept, setDept] = useState<"kitchen" | "drink">(homeDept);
  const [status, setStatus] = useState<any>(null);
  const [counting, setCounting] = useState<any>(null);
  const [result, setResult] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [settings, setSettings] = useState<Record<number, any>>({});
  const [cycle, setCycle] = useState<any>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    setFailed(false);
    const fail = (fallback: any) => () => { setFailed(true); return fallback; };
    setStatus(await call("/inventory/count-status").catch(fail(null))); setHistory(await call("/inventory/counts").catch(fail([])));
    setCycle(await call("/inventory/count-cycle").catch(fail(null))); // Build 13: what is done and what is due in this cycle
  }, []);
  useEffect(() => { load(); }, [load]);
  const submit = async () => {
    try { const r = await call(`/inventory/${counting.item.id}/count`, "POST", { counted: counting.counted === "" ? null : Number(counting.counted), note: counting.note, ...(counting.again ? { recountReason: counting.reason } : {}) }); setResult(r); setCounting(null); load(); }
    catch (e: any) { toast({ title: "Not saved", description: e.error, variant: "destructive" }); }
  };
  const decide = async (id: number, action: "approve" | "reject" | "review") => {
    const reason = await askText(action === "review" ? { title: "Mark this count reviewed", label: "What did you find?", confirm: "Mark reviewed" } : action === "approve" ? { title: "Approve this count", label: "Why is this count right?", confirm: "Approve count" } : { title: "Reject this count", label: "Why?", confirm: "Reject count", danger: true });
    if (!reason?.trim()) return;
    try { await call(`/inventory/counts/${id}/${action}`, "POST", { reason }); toast({ title: "Saved", description: "Written to the audit log." }); load(); }
    catch (e: any) { toast({ title: "Not saved", description: e.error, variant: "destructive" }); }
  };
  const saveSetting = async (it: any, patch: any) => {
    try { const r = await call(`/inventory/${it.id}/count-settings`, "PATCH", patch); setSettings({ ...settings, [it.id]: r }); toast({ title: `${it.name}: saved` }); }
    catch (e: any) { toast({ title: "Not saved", description: e.error, variant: "destructive" }); }
  };
  const tol = (it: any) => settings[it.id]?.tolerance ?? (it.countTolerance != null ? Number(it.countTolerance) : defaultTolerance(it.unit));
  const weekly = (it: any) => settings[it.id]?.countWeekly ?? it.countWeekly;
  const itemOf = (id: number) => items.find(i => i.id === id) ?? { id };
  const saveCycle = async (cycleDays: number, gapDays: number) => {
    try { await call("/inventory/count-cycle", "PATCH", { department: dept, cycleDays, gapDays }); toast({ title: "Count cycle saved" }); load(); }
    catch (e: any) { toast({ title: "Not saved", description: e.error, variant: "destructive" }); }
  };
  const Line = ({ c }: { c: any }) => (
    <li className="py-1.5 flex flex-wrap items-center justify-between gap-2">
      <span><strong>{c.name}</strong>: counted {fmt(c.counted, c.unit)}, system {fmt(c.systemStock, c.unit)}, difference <span className={c.difference < 0 ? "text-red-700" : "text-green-700"}>{signed(c.difference)}</span>{c.value != null ? ` (${rs(c.value)})` : ""} · {c.countedBy}{c.holdReason ? ` · held: ${c.holdReason}` : ""}</span>
      {approves(c.department) && <span className="flex gap-1">{c.status === "pending" ? <><Button size="sm" onClick={() => decide(c.id, "approve")}>Approve</Button><Button size="sm" variant="outline" onClick={() => decide(c.id, "reject")}>Reject</Button></> : <Button size="sm" variant="outline" onClick={() => decide(c.id, "review")}>Reviewed</Button>}</span>}
    </li>);
  return (
    <div className="space-y-3">
      <PageHelp>
        <p>Count what is really on the shelf and type it in. A count applies at once: the stock becomes the counted amount, and the difference goes to the accounts as a stock adjustment.</p>
        <p>A very large difference (more than half the expected stock, or more than Rs 5,000) waits for the admin first, in case it was mistyped. A difference outside the item's tolerance is applied and marked for the admin to review.</p>
        <p>Each item has a count cycle: it is due again after a number of days, and counting it again too early asks for a reason.</p>
      </PageHelp>
      {failed && <LoadError text="Could not load the counts. Try again." onRetry={load} />}
      {status && (status.pending.length > 0 || status.red.length > 0) && <Card className="border-red-300"><CardContent className="p-3 text-sm space-y-2">
        {status.pending.length > 0 && <div><p className="font-semibold">Waiting for the admin ({status.pending.length})</p><ul className="divide-y">{status.pending.map((c: any) => <Line key={c.id} c={c} />)}</ul></div>}
        {status.red.length > 0 && <div><p className="font-semibold text-red-700">Outside the tolerance, to review ({status.red.length})</p><ul className="divide-y">{status.red.map((c: any) => <Line key={c.id} c={c} />)}</ul></div>}
      </CardContent></Card>}
      {status && status.weeklyDue.length > 0 && <p className="text-sm">Due this week: {status.weeklyDue.map((x: any) => x.name).join(", ")}</p>}
      {status && status.repeatedShortage.length > 0 && <p className="text-sm text-amber-800">Short in three counts running: {status.repeatedShortage.map((x: any) => `${x.name} (${x.last3.map((v: number) => signed(v)).join(", ")})`).join("; ")}</p>}
      <div className="inline-flex rounded-md border p-0.5 bg-muted/30" role="tablist" aria-label="Department">
        {([["kitchen", "Kitchen"], ["drink", "Drink / Coffee"]] as const).filter(([k]) => sees(k)).map(([k, l]) => <button key={k} role="tab" aria-selected={dept === k} onClick={() => setDept(k)}
          className={`px-3 py-1.5 text-sm rounded transition-colors ${dept === k ? "bg-background shadow-sm font-medium" : "text-muted-foreground"}`}>{l} ({items.filter(i => (k === "kitchen") === (i.department === "kitchen")).length})</button>)}
      </div>
      <CountCycle data={cycle} dept={dept} approves={approves(dept)} onSaveCycle={saveCycle}
        onCount={r => setCounting({ item: itemOf(r.id), counted: "", note: "" })}
        onCountAgain={r => setCounting({ item: itemOf(r.id), counted: "", note: "", again: true, reason: "", last: r.last, nextFrom: r.nextFromLabel })}
        extra={approves(dept) ? (r => { const it: any = itemOf(r.id); return <span className="mt-1 flex flex-wrap items-center gap-3 text-xs">
          <span className="inline-flex items-center gap-1.5"><span className="text-muted-foreground">Tolerance ±</span><Input aria-label={`Tolerance for ${it.name} in ${it.unit}`} className="h-7 w-20" inputMode="decimal" defaultValue={it.countTolerance ?? ""} placeholder={String(tol(it))} onBlur={e => { if (e.target.value !== String(it.countTolerance ?? "")) saveSetting(it, { countTolerance: e.target.value }); }} />{it.unit}</span>
          <label className="inline-flex items-center gap-1"><input type="checkbox" aria-label={`Count ${it.name} weekly`} checked={!!weekly(it)} onChange={e => saveSetting(it, { countWeekly: e.target.checked })} /> Weekly</label>
        </span>; }) : undefined} />
      {history.length > 0 && <details><summary className="cursor-pointer text-sm text-muted-foreground">Recent counts ({history.length})</summary>
        <ul className="text-sm divide-y">{history.slice(0, 50).map(c => <li key={c.id} className="py-1">{new Date(c.countedAt).toLocaleString("en-GB", { timeZone: "Asia/Kathmandu", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} · <strong>{c.name}</strong> {fmt(c.counted, c.unit)} ({signed(c.difference)}) · {c.status}{c.outside ? " · outside tolerance" : ""}{c.reviewReason ? ` · reviewed: ${c.reviewReason}` : ""}{c.decisionReason ? ` · ${c.decisionReason}` : ""}</li>)}</ul></details>}

      <Dialog open={!!counting} onOpenChange={o => !o && setCounting(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>Count: {counting?.item.name}</DialogTitle></DialogHeader>
          {counting && <div className="space-y-3 text-sm">
            <p className="text-muted-foreground">Count what is on the shelf and type it. The system amount is shown after you save.</p>
            <div className="space-y-1"><Label htmlFor="ct-amount">Counted ({counting.item.unit})</Label><Input id="ct-amount" inputMode="decimal" autoFocus value={counting.counted} onChange={e => setCounting({ ...counting, counted: e.target.value })} /></div>
            <div className="space-y-1"><Label htmlFor="ct-note">Note (optional)</Label><Input id="ct-note" value={counting.note} onChange={e => setCounting({ ...counting, note: e.target.value })} /></div>
            {counting.again && <div className="space-y-1 rounded-md border border-amber-300 bg-amber-50 p-2">
              <p className="text-sm">Already counted{counting.last ? ` by ${counting.last.countedBy}` : ""}{counting.nextFrom ? `; the next count is from ${counting.nextFrom}` : ""}. A count again goes through the same checks and approval.</p>
              <Label htmlFor="ct-again">Why count it again? *</Label><Input id="ct-again" value={counting.reason} onChange={e => setCounting({ ...counting, reason: e.target.value })} placeholder="e.g. the first count was wrong" /></div>}
          </div>}
          <DialogFooter><Button variant="outline" onClick={() => setCounting(null)}>Cancel</Button><Button disabled={counting?.counted === "" || (counting?.again && !counting.reason.trim())} onClick={submit}>Save count</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={!!result} onOpenChange={o => !o && setResult(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>{result?.ingredient}: {result?.status === "pending" ? "waiting for the admin" : "saved"}</DialogTitle></DialogHeader>
          {result && <div className="space-y-1 text-sm">
            <p>Counted: <strong>{fmt(result.counted, result.unit)}</strong></p><p>System: {fmt(result.systemStock, result.unit)}</p>
            <p>Difference: <strong className={result.difference < 0 ? "text-red-700" : "text-green-700"}>{signed(result.difference)} {result.unit}</strong>{result.value != null ? ` (${rs(result.value)})` : ""}</p>
            <p className={result.status === "pending" || result.outside ? "text-red-700" : "text-muted-foreground"}>{result.message}</p>
          </div>}
          <DialogFooter><Button onClick={() => setResult(null)}>Close</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ── the Dashboard card ──
export function CountStatusCard() {
  const [s, setS] = useState<any>(null);
  useEffect(() => { call("/inventory/count-status").then(setS).catch(() => setS(null)); }, []);
  if (!s || (!s.red.length && !s.pending.length && !s.weeklyDue.length && !s.repeatedShortage.length)) return null;
  return (
    <Card className={s.red.length || s.pending.length ? "border-red-300" : ""}><CardContent className="p-4 text-sm space-y-1">
      <div className="flex items-center justify-between"><p className="font-semibold">Stock counts</p><Link href="/inventory?tab=counts" className="text-xs underline text-muted-foreground">open</Link></div>
      {s.pending.length > 0 && <p className="text-red-700">Waiting for the admin: {s.pending.map((c: any) => c.name).join(", ")}</p>}
      {s.red.length > 0 && <p className="text-red-700">Outside the tolerance, to review: {s.red.map((c: any) => `${c.name} (${signed(c.difference)} ${c.unit})`).join(", ")}</p>}
      {s.weeklyDue.length > 0 && <p>Due this week: {s.weeklyDue.map((x: any) => x.name).join(", ")}</p>}
      {s.repeatedShortage.length > 0 && <p className="text-amber-800">Short three counts running: {s.repeatedShortage.map((x: any) => x.name).join(", ")}</p>}
    </CardContent></Card>
  );
}
export { Badge };

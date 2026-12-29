// Hotel H2b slice 2 (owner, 2026-12-07): Hotel > Accounts, Sulimha Durbar's own books (admin and accountant; area hotel_books).
// Days (post, with the checks) · Trial Balance · P&L · Balance Sheet · Chart (edit, requests, the accountant's approval) ·
// Opening. Everything here is the sulimha book only: the API routes are fixed to it, and nothing here is added to LHC's.
// Also Hotel > Cash & devices (the front desk): cash box counts and device settlements.
import { Why } from "@/components/ui/why";
import { askConfirm, askReprint, askText } from "@/components/ui/ask";
import { PageHelp } from "@/components/ui/page-help";
import { useState, useEffect, useCallback } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { useAccess } from "@/lib/access";
import { bsDay, nepalToday, addDays } from "@/lib/bsDate";
import { DownloadButtons } from "@/components/reports/common";
import { openPdf } from "@/components/hotel/Folio";
import { SulimhaPaperInvoices } from "@/components/hotel/SulimhaPaperInvoices";
import { SulimhaPurchases } from "@/components/hotel/SulimhaPurchases";
import { SulimhaVatReturn } from "@/components/hotel/SulimhaVatReturn";
import { SulimhaJournal } from "@/components/hotel/SulimhaJournal";

const API_BASE = import.meta.env.VITE_API_BASE ?? "";
const SELECT = "h-9 rounded-md border border-input bg-background px-2 text-sm";
const rs = (n: number | null | undefined) => n == null ? "—" : `Rs. ${Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
async function call(path: string, method = "GET", body?: unknown) {
  const r = await fetch(`${API_BASE}/api${path}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw { status: r.status, ...(data ?? {}), error: data?.error ?? "Request failed" };
  return data;
}
const When = ({ day }: { day: string }) => <>{bsDay(day)} <span className="text-xs text-muted-foreground">{day}</span></>;
const th = "px-3 py-1.5 text-left", thr = "px-3 py-1.5 text-right", td = "px-3 py-1.5", tdr = "px-3 py-1.5 text-right tabular-nums";

export function SulimhaAccounts({ role }: { role: string }) {
  const [view, setView] = useState<"days" | "tb" | "pl" | "bs" | "chart" | "opening" | "audit" | "paper" | "purchases" | "vat" | "journal">(new URLSearchParams(window.location.search).get("books") === "vat" ? "vat" : "days"); // the Owner page's reminder opens the VAT return
  const tabs: [typeof view, string][] = [["days", "Days"], ["journal", "Journal"], ["tb", "Trial Balance"], ["pl", "P&L"], ["bs", "Balance Sheet"], ["chart", "Chart"], ["opening", "Opening"], ["audit", "Audit trail"], ["paper", "Paper invoices"], ["purchases", "Purchases"], ["vat", "VAT return"]];
  return (
    <div className="space-y-3 mt-3">
      <p className="text-sm text-muted-foreground">Sulimha Durbar's own books (PAN 108826304), kept apart from LHC's. Nothing here is added to LHC's figures.</p>
      <PageHelp><p>Sulimha Durbar&apos;s accounts: post each day, type a journal, read the Trial Balance, P&amp;L and Balance Sheet, keep the chart of accounts and the opening balances, and keep the VAT books (paper invoices, purchases, the VAT return). Pick a tab below.</p></PageHelp>
      <div className="flex flex-wrap gap-1.5" role="tablist">{tabs.map(([v, l]) => <button key={v} role="tab" aria-selected={view === v} onClick={() => setView(v)}
        className={`rounded-md border px-3 py-1.5 text-sm ${view === v ? "bg-primary text-primary-foreground border-primary" : "bg-background"}`}>{l}</button>)}</div>
      {view === "days" && <Days />}
      {view === "journal" && <SulimhaJournal />}
      {view === "tb" && <Statement kind="tb" />}
      {view === "pl" && <Statement kind="pl" />}
      {view === "bs" && <Statement kind="bs" />}
      {view === "chart" && <Chart role={role} />}
      {view === "opening" && <Opening role={role} />}
      {view === "audit" && <AuditTrail />}
      {view === "paper" && <SulimhaPaperInvoices role={role} />}
      {view === "purchases" && <SulimhaPurchases />}
      {view === "vat" && <SulimhaVatReturn />}
    </div>
  );
}

// H2b slice 3: LHC entries on what Sulimha owes LHC that cannot be mirrored (an LHC journal by hand); each stays here until a
// Sulimha journal linked to it is posted
function LhcWarnings({ list, edit, onDone }: { list: any[]; edit: boolean; onDone: () => void }) {
  const { toast } = useToast();
  const [form, setForm] = useState<Record<number, { dr: string; cr: string; amount: string; narration: string; date: string }>>({});
  const f = (id: number) => form[id] ?? { dr: "", cr: "S2400", amount: "", narration: "", date: nepalToday() };
  const set = (id: number, patch: any) => setForm({ ...form, [id]: { ...f(id), ...patch } });
  const save = async (w: any) => {
    const v = f(w.lhcEntryId), amt = parseFloat(v.amount);
    try { await call(`/hotel/books/lhc-links/${w.lhcEntryId}/journal`, "POST", { date: v.date, narration: v.narration, lines: [{ accountCode: v.dr.trim().toUpperCase(), debit: amt }, { accountCode: v.cr.trim().toUpperCase(), credit: amt }] });
      toast({ title: `Matched LHC ${w.entryNo}` }); onDone(); }
    catch (e: any) { toast({ title: "Not posted", description: e.error, variant: "destructive" }); }
  };
  return (
    <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm space-y-2">
      <p className="font-medium">LHC entries on what Sulimha owes LHC that need a matching Sulimha journal</p>
      {list.map(w => (
        <div key={w.lhcEntryId} className="space-y-1">
          <p>LHC {w.entryNo} · <When day={w.day} /> · {w.narration} <span className="text-xs text-muted-foreground">({w.why})</span></p>
          {edit && <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            <Input aria-label="Debit account" placeholder="Debit (e.g. S5110)" value={f(w.lhcEntryId).dr} onChange={e => set(w.lhcEntryId, { dr: e.target.value })} />
            <Input aria-label="Credit account" placeholder="Credit (e.g. S2400)" value={f(w.lhcEntryId).cr} onChange={e => set(w.lhcEntryId, { cr: e.target.value })} />
            <Input aria-label="Amount" type="number" min="0" step="0.01" placeholder="Amount" value={f(w.lhcEntryId).amount} onChange={e => set(w.lhcEntryId, { amount: e.target.value })} />
            <Input aria-label="Date" type="date" value={f(w.lhcEntryId).date} onChange={e => set(w.lhcEntryId, { date: e.target.value })} />
            <Button size="sm" disabled={!(parseFloat(f(w.lhcEntryId).amount) > 0) || !f(w.lhcEntryId).dr.trim() || !f(w.lhcEntryId).cr.trim()} onClick={() => save(w)}>Post the matching journal</Button>
              <Why text={(!(parseFloat(f(w.lhcEntryId).amount) > 0) || !f(w.lhcEntryId).dr.trim() || !f(w.lhcEntryId).cr.trim()) && "Type the amount and both accounts first."} />
            <Input aria-label="Narration" className="col-span-2 sm:col-span-5" placeholder="Narration" value={f(w.lhcEntryId).narration} onChange={e => set(w.lhcEntryId, { narration: e.target.value })} />
          </div>}
        </div>))}
    </div>
  );
}

function Days() {
  const { toast } = useToast();
  const edit = useAccess().can("hotel_books", "edit");
  const [d, setD] = useState<any>(null);
  const [open, setOpen] = useState<any>(null);
  const load = useCallback(() => call("/hotel/books/days").then(setD).catch((e: any) => toast({ title: "Could not load", description: e.error, variant: "destructive" })), []);
  useEffect(() => { load(); }, [load]);
  const review = (day: string) => call(`/hotel/books/days/${day}`).then(setOpen).catch((e: any) => toast({ title: "Could not load the day", description: e.error, variant: "destructive" }));
  const post = async (day: string) => {
    try { const r = await call(`/hotel/books/days/${day}/post`, "POST", {}); const bad = r.checks.filter((c: any) => !c.agrees);
      toast({ title: `${day} posted: ${r.entries} entr${r.entries === 1 ? "y" : "ies"}`, description: bad.length ? `${bad.length} check(s) do not agree: see the day.` : "Every check agrees.", variant: bad.length ? "destructive" : undefined });
      load(); review(day); }
    catch (e: any) { toast({ title: "Not posted", description: e.error, variant: "destructive" }); }
  };
  if (!d) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const gates = [!d.chartApprovedBy && "The accountant has not approved the chart yet (Chart).", d.openingStatus !== "confirmed" && `The opening balances as at ${addDays(d.startDate, -1)} are not confirmed (Opening).`].filter(Boolean);
  return (
    <div className="space-y-3">
      <p className="text-sm">Books start on <When day={d.startDate} />.</p>
      {gates.length > 0 && <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm">{gates.map((g: any) => <p key={g}>{g}</p>)}</div>}
      {(d.lhcUnmirrored ?? []).length > 0 && <LhcWarnings list={d.lhcUnmirrored} edit={edit} onDone={load} />}
      {d.days.length === 0 && <p className="text-sm text-muted-foreground">No day to post yet: the books have not started.</p>}
      <div className="grid gap-3 md:grid-cols-2">
        {d.days.length > 0 && <Card><CardContent className="p-0"><table className="w-full text-sm"><tbody className="divide-y">{d.days.slice(0, 60).map((x: any) => (
          <tr key={x.day}><td className={td}><When day={x.day} /></td><td className={td}>{x.posted ? <Badge variant="secondary">posted · {x.entries}</Badge> : <span className="text-xs text-muted-foreground">not posted</span>}</td>
            <td className={tdr}><Button size="sm" variant="ghost" className="h-7" onClick={() => review(x.day)}>Open</Button></td></tr>))}
        </tbody></table></CardContent></Card>}
        {open && <Card><CardContent className="p-3 space-y-2 text-sm">
          <p className="font-semibold"><When day={open.day} /></p>
          {open.blockers.map((b: string) => <p key={b} className="text-amber-800 text-xs">{b}</p>)}
          {open.problems.map((p: any, i: number) => <p key={i} className="text-red-700 text-xs">{p.message}</p>)}
          {open.drafts.length > 0 && <div><p className="text-xs font-semibold uppercase text-muted-foreground">Entries to post</p>
            {open.drafts.map((x: any, i: number) => <p key={i} className="text-xs border-t py-1">{x.action === "reverse" ? `Reverse ${x.entryNo}: ${x.reason}` : `${x.narration} · ${x.lines.map((l: any) => `${l.accountCode} ${l.debit ? `Dr ${l.debit}` : `Cr ${l.credit}`}`).join(", ")}`}</p>)}</div>}
          {open.checks?.length > 0 && <div><p className="text-xs font-semibold uppercase text-muted-foreground">Checks at the end of the day</p>
            {open.checks.map((c: any) => <p key={c.code} className={`text-xs ${c.agrees ? "" : "text-red-700 font-medium"}`}>{c.agrees ? "✓" : "✗"} {c.label}: book {rs(c.ledger)}, documents {rs(c.operational)}{c.differ ? ` (${c.differ.join("; ")})` : ""}</p>)}</div>}
          {edit && open.canPost && <Button size="sm" onClick={() => post(open.day)}>Post this day</Button>}
        </CardContent></Card>}
      </div>
    </div>
  );
}

// R3 (owner, 2026-12-07): Sulimha's own audit trail; F2 (2026-12-15) adds the hotel's documents, prints, voids and booking history,
// a user filter and the PDF and Excel downloads (Sulimha's header). LHC's Audit trail (Reports) never shows them.
export function AuditTrail() {
  const { toast } = useToast();
  const [from, setFrom] = useState(nepalToday().slice(0, 8) + "01"), [to, setTo] = useState(nepalToday());
  const [user, setUser] = useState("");
  const [d, setD] = useState<any>(null);
  const q = `from=${from}&to=${to}${user.trim() ? `&user=${encodeURIComponent(user.trim())}` : ""}`;
  useEffect(() => { call(`/hotel/books/audit-trail?${q}`).then(setD).catch((e: any) => toast({ title: "Could not load", description: e.error, variant: "destructive" })); }, [q]);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">From (AD)</span><Input type="date" className="h-9 w-40" value={from} max={to} onChange={e => setFrom(e.target.value)} /></label>
        <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">To (AD)</span><Input type="date" className="h-9 w-40" value={to} onChange={e => setTo(e.target.value)} /></label>
        <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">User (exact username)</span><Input className="h-9 w-40" value={user} placeholder="everyone" onChange={e => setUser(e.target.value)} /></label>
        <div className="ml-auto"><DownloadButtons path={`/reports/export/sulimha-audit-trail?${q}`} /></div>
      </div>
      {d?.truncated && <p className="text-xs text-amber-700">Only the newest {d.limit} lines: narrow the dates.</p>}
      {!d ? <p className="text-sm text-muted-foreground">Loading…</p> : d.lines.length === 0 ? <p className="text-sm text-muted-foreground">Nothing posted in this period. Post days on the Days tab, or choose other dates.</p> : <Card><CardContent className="p-0 overflow-x-auto">
        <table className="w-full text-sm min-w-[640px]"><thead className="text-xs text-muted-foreground"><tr><th className={th}>When</th><th className={th}>Who</th><th className={th}>What</th><th className={th}>Document</th><th className={th}>Detail</th></tr></thead>
          <tbody className="divide-y">{d.lines.map((l: any, i: number) => <tr key={i}><td className={`${td} whitespace-nowrap`}><When day={l.day} /> <span className="text-xs text-muted-foreground">{l.time}</span></td>
            <td className={td}>{l.user ?? "—"}</td><td className={td}>{l.action}</td><td className={td}>{l.document ?? ""}</td><td className={`${td} text-xs break-all max-w-[22rem]`}>{l.detail ?? ""}</td></tr>)}</tbody></table>
      </CardContent></Card>}
    </div>
  );
}

function Statement({ kind }: { kind: "tb" | "pl" | "bs" }) {
  const { toast } = useToast();
  const [from, setFrom] = useState(nepalToday().slice(0, 8) + "01"), [to, setTo] = useState(nepalToday());
  const [d, setD] = useState<any>(null);
  useEffect(() => {
    const path = kind === "tb" ? `/hotel/books/trial-balance?from=${from}&to=${to}` : kind === "pl" ? `/hotel/books/profit-loss?from=${from}&to=${to}` : `/hotel/books/balance-sheet?at=${to}`;
    call(path).then(setD).catch((e: any) => toast({ title: "Could not load", description: e.error, variant: "destructive" }));
  }, [kind, from, to]);
  const Lines = ({ title, ls, total }: { title: string; ls: any[]; total?: number }) => <>
    <tr className="bg-muted/40"><td className={`${td} font-semibold`} colSpan={2}>{title}</td></tr>
    {ls.map((l: any) => <tr key={l.code}><td className={td}><span className="text-xs text-muted-foreground mr-2">{l.code}</span>{l.name}</td><td className={tdr}>{rs(l.amount)}</td></tr>)}
    {total != null && <tr className="font-medium"><td className={td}>Total {title.toLowerCase()}</td><td className={tdr}>{rs(total)}</td></tr>}
  </>;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        {kind !== "bs" && <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">From (AD)</span><Input type="date" className="h-9 w-40" value={from} max={to} onChange={e => setFrom(e.target.value)} /></label>}
        <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">{kind === "bs" ? "As at (AD)" : "To (AD)"}</span><Input type="date" className="h-9 w-40" value={to} onChange={e => setTo(e.target.value)} /></label>
        <div className="ml-auto"><DownloadButtons path={`/reports/export/sulimha-${kind === "tb" ? "trial-balance" : kind === "pl" ? "profit-loss" : "balance-sheet"}?from=${from}&to=${to}`} /></div>
      </div>
      {!d ? <p className="text-sm text-muted-foreground">Loading…</p> : <Card><CardContent className="p-0 overflow-x-auto">
        {kind === "tb" && <table className="w-full text-sm min-w-[640px]"><thead className="text-xs text-muted-foreground"><tr><th className={th}>Account</th><th className={thr}>Opening Dr</th><th className={thr}>Opening Cr</th><th className={thr}>Period Dr</th><th className={thr}>Period Cr</th><th className={thr}>Closing Dr</th><th className={thr}>Closing Cr</th></tr></thead>
          <tbody className="divide-y">{d.groups.flatMap((g: any) => g.rows).map((r: any) => <tr key={r.code}><td className={td}><span className="text-xs text-muted-foreground mr-2">{r.code}</span>{r.name}</td>
            {["openingDr", "openingCr", "periodDr", "periodCr", "closingDr", "closingCr"].map(k => <td key={k} className={tdr}>{r[k] ? rs(r[k]) : ""}</td>)}</tr>)}
            <tr className="font-semibold border-t-2"><td className={td}>Total {d.balanced ? "" : "(does not balance)"}</td>{["openingDr", "openingCr", "periodDr", "periodCr", "closingDr", "closingCr"].map(k => <td key={k} className={tdr}>{rs(d.totals[k])}</td>)}</tr>
          </tbody></table>}
        {kind === "pl" && <table className="w-full text-sm"><tbody className="divide-y">
          <Lines title="Income" ls={d.income} total={d.totalIncome} /><Lines title="Expenses" ls={d.expenses} total={d.totalExpenses} />
          <tr className="font-semibold border-t-2"><td className={td}>Net profit</td><td className={tdr}>{rs(d.netProfit)}</td></tr></tbody></table>}
        {kind === "bs" && <table className="w-full text-sm"><tbody className="divide-y">
          <Lines title="Assets" ls={d.assets} total={d.totalAssets} /><Lines title="Liabilities" ls={d.liabilities} /><Lines title="Equity" ls={d.equity} />
          <tr><td className={td}>Profit to date</td><td className={tdr}>{rs(d.profitToDate)}</td></tr>
          <tr className="font-semibold border-t-2"><td className={td}>Liabilities and equity {d.balanced ? "" : "(does not balance)"}</td><td className={tdr}>{rs(d.totalLiabilitiesEquity)}</td></tr></tbody></table>}
      </CardContent></Card>}
    </div>
  );
}

// owner, 2026-12-07: where an account is used (posting rules, opening lines, entries, devices, banks, LHC's records)
function WhereUsed({ u }: { u?: { rules: string[]; openingLines: number; entryLines: number; references: string[] } }) {
  if (!u || (!u.rules.length && !u.openingLines && !u.entryLines && !u.references.length)) return null;
  const bits = [...(u.rules.length ? [`posting rules: ${u.rules.join("; ")}`] : []), ...(u.openingLines ? [`${u.openingLines} opening line(s)`] : []),
    ...(u.entryLines ? [`${u.entryLines} journal line(s)`] : []), ...u.references];
  return <details className="text-[11px] text-muted-foreground font-normal"><summary className="cursor-pointer">Where used</summary><ul className="list-disc pl-4">{bits.map((b, i) => <li key={i}>{b}</li>)}</ul></details>;
}

function Chart({ role }: { role: string }) {
  const { toast } = useToast();
  const edit = useAccess().can("hotel_books", "edit");
  const [d, setD] = useState<any>(null);
  const [form, setForm] = useState<any>(null);
  const load = useCallback(() => call("/hotel/books/accounts").then(setD).catch((e: any) => toast({ title: "Could not load the chart", description: e.error, variant: "destructive" })), []);
  useEffect(() => { load(); }, [load]);
  const act = async (fn: () => Promise<any>, ok: string) => { try { await fn(); toast({ title: ok }); setForm(null); load(); } catch (e: any) { toast({ title: "Not done", description: e.error, variant: "destructive" }); } };
  if (!d) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const groups = d.accounts.filter((a: any) => a.isHeader && a.active);
  const pending = d.requests.filter((r: any) => r.status === "pending");
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm">{d.approvedBy ? <>Approved by <strong>{d.approvedBy}</strong>{d.approvedAt ? ` on ${String(d.approvedAt).slice(0, 10)}` : ""}. A rename shows at once everywhere the account appears; an account a posting rule uses is not moved or deactivated.</> : <span className="text-amber-800">Not approved yet: nothing posts until the chart is approved (the accountant, or the admin while the accountant is away).</span>}</p>
        <div className="flex gap-2">
          {!d.approvedBy && ["admin", "accountant"].includes(role) && <Button size="sm" onClick={async () => (await askConfirm({ title: "Approve Sulimha's chart of accounts?", body: "Posting can start once the opening balances are confirmed.", confirm: "Approve the chart" })) && act(() => call("/hotel/books/chart/approve", "POST", {}), "Chart approved")}>Approve the chart</Button>}
          {edit && <Button size="sm" variant="outline" onClick={() => setForm({ mode: "add", code: "S", name: "", type: "expense", parentCode: "S5999", isHeader: false })}>Add account</Button>}
        </div>
      </div>
      {pending.length > 0 && <Card className="border-amber-300"><CardContent className="p-3 space-y-1 text-sm">
        <p className="text-xs font-semibold uppercase text-muted-foreground">Waiting for approval</p>
        {pending.map((r: any) => <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 border-t pt-1">
          <span>{r.accountCode}: {r.kind === "move" ? `move from ${r.oldParent} to ${r.newParent}` : "deactivate"} · {r.reason} <span className="text-xs text-muted-foreground">asked by {r.requestedBy}</span></span>
          <span className="space-x-2 text-xs">
            <button className="underline" onClick={() => act(() => call(`/hotel/books/requests/${r.id}/decide`, "POST", { approve: true }), "Approved")}>Approve</button>
            <button className="underline text-destructive" onClick={async () => { const note = await askText({ title: "Refuse this request?", label: "Reason", confirm: "Refuse request", danger: true }); if (note) act(() => call(`/hotel/books/requests/${r.id}/decide`, "POST", { approve: false, note }), "Refused"); }}>Refuse</button>
            <button className="underline" onClick={() => act(() => call(`/hotel/books/requests/${r.id}/decide`, "POST", { cancel: true }), "Cancelled")}>Cancel (if yours)</button>
          </span></div>)}
      </CardContent></Card>}
      {form && <Card><CardContent className="p-3 grid gap-2 sm:grid-cols-5 items-end text-sm">
        {form.mode === "add" && <div className="space-y-1"><Label htmlFor="ch-code">Code</Label><Input id="ch-code" value={form.code} onChange={e => setForm({ ...form, code: e.target.value })} /></div>}
        <div className="space-y-1 sm:col-span-2"><Label htmlFor="ch-name">Name</Label><Input id="ch-name" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></div>
        {form.mode === "add" && <>
          <div className="space-y-1"><Label htmlFor="ch-type">Type</Label><select id="ch-type" className={`${SELECT} w-full`} value={form.type} onChange={e => setForm({ ...form, type: e.target.value })}>{["asset", "liability", "equity", "income", "expense"].map(t => <option key={t}>{t}</option>)}</select></div>
          <div className="space-y-1"><Label htmlFor="ch-grp">Group</Label><select id="ch-grp" className={`${SELECT} w-full`} value={form.parentCode} onChange={e => setForm({ ...form, parentCode: e.target.value })}>{groups.filter((g: any) => g.type === form.type).map((g: any) => <option key={g.code} value={g.code}>{g.code} {g.name}</option>)}</select></div>
          <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={form.isHeader} onChange={e => setForm({ ...form, isHeader: e.target.checked })} /> A group (heading)</label>
        </>}
        <div className="flex gap-2"><Button size="sm" onClick={() => form.mode === "add" ? act(() => call("/hotel/books/accounts", "POST", form), "Account added") : act(() => call(`/hotel/books/accounts/${form.code}`, "PATCH", { name: form.name }), "Renamed")}>Save</Button>
          <Button size="sm" variant="outline" onClick={() => setForm(null)}>Cancel</Button></div>
      </CardContent></Card>}
      <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-sm min-w-[640px]">
        <thead className="text-xs text-muted-foreground"><tr><th className={th}>Code</th><th className={th}>Account</th><th className={th}>Type</th><th className={th}>Group</th><th className={thr}>Balance</th><th className={th}></th></tr></thead>
        <tbody className="divide-y">{d.accounts.map((a: any) => (
          <tr key={a.code} className={`${a.isHeader ? "bg-muted/40 font-medium" : ""} ${a.active ? "" : "text-muted-foreground line-through"}`}>
            <td className={td}>{a.code}</td><td className={td}>{a.name}<WhereUsed u={a.uses} /></td><td className={`${td} text-xs`}>{a.type}</td><td className={`${td} text-xs`}>{a.parentCode ?? ""}</td>
            <td className={tdr}>{a.isHeader ? "" : rs(a.balance)}</td>
            <td className={`${td} text-xs space-x-2 whitespace-nowrap`}>{edit && a.active && <>
              <button className="underline" onClick={() => setForm({ mode: "rename", code: a.code, name: a.name })}>Rename</button>
              <button className="underline" onClick={async () => { const g = await askText({ title: `Move ${a.code} to another group`, label: "Group code", placeholder: `e.g. ${groups.find((x: any) => x.type === a.type && x.code !== a.parentCode)?.code ?? "S5999"}`, hint: "The accountant approves the move.", confirm: "Next" }); const why = g && await askText({ title: `Move ${a.code} to ${g.toUpperCase()}`, label: "Reason", confirm: "Ask for the move" });
                if (g && why) act(() => call(`/hotel/books/accounts/${a.code}/requests`, "POST", { kind: "move", newParent: g.trim().toUpperCase(), reason: why }), "Move asked: waits for the accountant"); }}>Move…</button>
              <button className="underline" onClick={async () => { const why = await askText({ title: `Deactivate ${a.code}?`, body: "Only at a zero balance. The accountant approves it.", label: "Reason", confirm: "Ask to deactivate" }); if (why) act(() => call(`/hotel/books/accounts/${a.code}/requests`, "POST", { kind: "deactivate", reason: why }), "Deactivation asked: waits for the accountant"); }}>Deactivate…</button>
              {a.lines === 0 && !d.accounts.some((k: any) => k.parentCode === a.code) && <button className="underline text-destructive" onClick={async () => (await askConfirm({ title: `Delete account ${a.code}?`, body: "It was never used.", confirm: "Delete account", danger: true, undoable: false })) && act(() => call(`/hotel/books/accounts/${a.code}`, "DELETE"), "Deleted")}>Delete</button>}
            </>}</td></tr>))}</tbody></table></CardContent></Card>
      <p className="text-sm text-muted-foreground">Adding and renaming apply at once. Moving to another group or deactivating waits for the accountant's approval (never by the person who asked). A code and type are fixed once posted to; a used account is never deleted. Every change is in the audit log.</p>
    </div>
  );
}

function Opening({ role }: { role: string }) {
  const { toast } = useToast();
  const edit = useAccess().can("hotel_books", "edit");
  const [d, setD] = useState<any>(null);
  const [line, setLine] = useState({ accountCode: "S1100", debit: "", credit: "", memo: "" });
  const load = useCallback(() => call("/hotel/books/opening").then(setD).catch((e: any) => toast({ title: "Could not load", description: e.error, variant: "destructive" })), []);
  useEffect(() => { load(); }, [load]);
  const act = async (fn: () => Promise<any>, ok: string) => { try { await fn(); toast({ title: ok }); load(); } catch (e: any) { toast({ title: "Not done", description: e.error, variant: "destructive" }); } };
  if (!d) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const draft = d.status !== "confirmed";
  return (
    <div className="space-y-3">
      <p className="text-sm">Opening balances as at <When day={d.asAt} /> ({draft ? "draft" : "confirmed"}). The difference goes to S3050 Opening balance equity.</p>
      {!draft && role === "admin" && <Button size="sm" variant="outline" onClick={async () => { const reason = await askText({ title: "Reopen the opening balances?", body: "Only to correct them. The opening entry is reversed now; confirm again to post the corrected figures.", label: "Reason", confirm: "Reopen to correct", danger: true }); if (reason) act(() => call("/hotel/books/opening/reopen", "POST", { reason }), "Opening balances reopened (draft)"); }}>Reopen to correct (admin)</Button>}
      {draft && edit && <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => act(() => call("/hotel/books/opening/fill", "POST", {}), "Filled from the hotel's records")}>Fill from the hotel's records</Button>
        {["admin", "accountant"].includes(role) && <Button size="sm" onClick={async () => (await askConfirm({ title: "Confirm Sulimha's opening balances?", body: "They post as the first entry and can no longer change.", confirm: "Confirm opening balances", undoable: false, danger: true })) && act(() => call("/hotel/books/opening/confirm", "POST", {}), "Opening confirmed")}>Confirm</Button>}
      </div>}
      <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-sm">
        <thead className="text-xs text-muted-foreground"><tr><th className={th}>Account</th><th className={th}>Party</th><th className={thr}>Debit</th><th className={thr}>Credit</th><th className={th}>Note</th><th /></tr></thead>
        <tbody className="divide-y">{d.lines.map((l: any) => <tr key={l.id}><td className={td}>{l.accountCode} {l.accountName}</td><td className={td}>{l.customerName ?? l.channelName ?? ""}</td><td className={tdr}>{l.debit ? rs(l.debit) : ""}</td><td className={tdr}>{l.credit ? rs(l.credit) : ""}</td>
          <td className={`${td} text-xs`}>{l.memo} · {l.source}</td><td className={td}>{draft && edit && <button className="text-xs underline text-destructive" onClick={() => act(() => call(`/hotel/books/opening/lines/${l.id}`, "DELETE"), "Removed")}>Remove</button>}</td></tr>)}
          <tr className="font-semibold border-t-2"><td className={td} colSpan={2}>Total (to S3050: {rs(d.balancer)})</td><td className={tdr}>{rs(d.totalDebit)}</td><td className={tdr}>{rs(d.totalCredit)}</td><td colSpan={2} /></tr>
        </tbody></table></CardContent></Card>
      {draft && edit && <Card><CardContent className="p-3 grid gap-2 sm:grid-cols-5 items-end text-sm">
        <div className="space-y-1"><Label htmlFor="op-acc">Account</Label><Input id="op-acc" value={line.accountCode} onChange={e => setLine({ ...line, accountCode: e.target.value.toUpperCase() })} /></div>
        <div className="space-y-1"><Label htmlFor="op-dr">Debit</Label><Input id="op-dr" type="number" min="0" step="0.01" value={line.debit} onChange={e => setLine({ ...line, debit: e.target.value })} /></div>
        <div className="space-y-1"><Label htmlFor="op-cr">Credit</Label><Input id="op-cr" type="number" min="0" step="0.01" value={line.credit} onChange={e => setLine({ ...line, credit: e.target.value })} /></div>
        <div className="space-y-1"><Label htmlFor="op-memo">Note</Label><Input id="op-memo" value={line.memo} onChange={e => setLine({ ...line, memo: e.target.value })} /></div>
        <Button size="sm" onClick={() => act(() => call("/hotel/books/opening/lines", "POST", { accountCode: line.accountCode, debit: Number(line.debit) || 0, credit: Number(line.credit) || 0, memo: line.memo }), "Line added")}>Add a typed line</Button>
      </CardContent></Card>}
    </div>
  );
}

// ── Hotel > Cash & devices (the front desk) ──
export function DeskMoney({ role }: { role: string }) {
  const { toast } = useToast();
  const { can } = useAccess();
  const edit = can("hotel_money", "edit"), voider = ["admin", "accountant"].includes(role);
  const [cash, setCash] = useState<any>(null), [dev, setDev] = useState<any>(null);
  const [count, setCount] = useState({ counted: "", note: "" });
  const [settle, setSettle] = useState<{ key: string; fee: string; bank: string } | null>(null); // a device settlement being recorded
  const load = useCallback(() => {
    call("/hotel/cash-counts").then(setCash).catch(() => setCash(null));
    call("/hotel/device-settlements").then(setDev).catch(() => setDev(null));
  }, []);
  useEffect(() => { load(); }, [load]);
  const act = async (fn: () => Promise<any>, ok: string) => { try { await fn(); toast({ title: ok }); load(); } catch (e: any) { toast({ title: "Not done", description: e.error, variant: "destructive" }); } };
  const printSettlement = async (s: any) => {
    let reason: string | null = null;
    if (s.prints > 0) {
      if (role !== "admin") { toast({ title: "Already printed", description: `Only the admin can reprint ${s.settlementNo} (as a Copy of Original).`, variant: "destructive" }); return; }
      reason = await askReprint(s.settlementNo);
      if (!reason) return;
    }
    try { await openPdf(`/hotel/device-settlements/${s.id}/print`, { reason }); load(); }
    catch (e: any) { toast({ title: "Not printed", description: e.error, variant: "destructive" }); }
  };
  const DEV: Record<string, string> = { nabil_pos: "Sulimha Nabil POS", hbl_pos: "Sulimha HBL POS", nabil_qr: "Sulimha Nabil QR", hbl_qr: "Sulimha HBL QR" };
  return (
    <div className="grid gap-3 md:grid-cols-2 mt-3">
      <Card><CardContent className="p-3 space-y-2 text-sm">
        <p className="text-xs font-semibold uppercase text-muted-foreground">Cash box count</p>
        {cash && <p>Expected in the cash box today: <strong>{rs(cash.expected)}</strong></p>}
        {edit && <div className="flex flex-col sm:flex-row sm:items-end gap-2">
          <div className="space-y-1"><Label htmlFor="cc-n">Counted (Rs.)</Label><Input id="cc-n" className="sm:w-36" type="number" min="0" step="0.01" value={count.counted} onChange={e => setCount({ ...count, counted: e.target.value })} /></div>
          <div className="space-y-1 flex-1"><Label htmlFor="cc-note">Note (needed when short or over)</Label><Input id="cc-note" value={count.note} onChange={e => setCount({ ...count, note: e.target.value })} /></div>
          <Button className="min-h-10" disabled={count.counted === ""} onClick={() => act(() => call("/hotel/cash-counts", "POST", { counted: Number(count.counted), note: count.note }), "Count saved")}>Save the count</Button>
              <Why text={count.counted === "" && "Type the cash counted first."} />
        </div>}
        <table className="w-full text-xs"><tbody className="divide-y">{(cash?.counts ?? []).map((c: any) => <tr key={c.id} className={c.status === "void" ? "text-muted-foreground line-through" : ""}>
          <td className="py-1">{bsDay(c.day)}</td><td className="text-right tabular-nums">{rs(c.counted)}</td><td className={`text-right tabular-nums ${c.difference < 0 ? "text-red-700" : ""}`}>{c.difference ? rs(c.difference) : "agrees"}</td>
          <td className="pl-2">{c.note}</td><td className="text-right">{voider && c.status === "active" && <button className="underline text-destructive" onClick={async () => { const why = await askText({ title: "Void this cash count?", body: "It stays in the list, marked void.", label: "Reason", confirm: "Void count", danger: true, undoable: false }); if (why) act(() => call(`/hotel/cash-counts/${c.id}/void`, "POST", { reason: why }), "Count voided"); }}>Void</button>}</td></tr>)}</tbody></table>
      </CardContent></Card>
      <Card><CardContent className="p-3 space-y-2 text-sm">
        <p className="text-xs font-semibold uppercase text-muted-foreground">Device takings to settle</p>
        {(dev?.toSettle ?? []).length === 0 && <p className="text-sm text-muted-foreground">Nothing waiting. A day's card and QR takings show here until the bank's payment is recorded.</p>}
        {(dev?.toSettle ?? []).map((t: any) => <div key={`${t.device}-${t.salesDay}`} className="flex flex-wrap items-center justify-between gap-2 border-t pt-1">
          <span>{DEV[t.device]} · {bsDay(t.salesDay)} · {rs(t.gross)}</span>
          {edit && (settle?.key === `${t.device}-${t.salesDay}`
            ? <form className="flex w-full flex-wrap items-end gap-2" onSubmit={e => { e.preventDefault(); act(() => call("/hotel/device-settlements", "POST", { device: t.device, salesDay: t.salesDay, fee: Number(settle.fee || 0), bank: settle.bank }), "Settlement recorded").then(() => setSettle(null)); }}>
                <div className="space-y-1"><Label htmlFor="ds-fee">Fee the bank kept (Rs.)</Label><Input id="ds-fee" className="h-10 w-32" type="number" min="0" step="0.01" value={settle.fee} onChange={e => setSettle({ ...settle, fee: e.target.value })} autoFocus /></div>
                <div className="space-y-1"><Label htmlFor="ds-bank">Received in</Label><select id="ds-bank" className="h-10 rounded-md border border-input bg-background px-2 text-sm" value={settle.bank} onChange={e => setSettle({ ...settle, bank: e.target.value })}><option value="nabil">Sulimha's Nabil account</option><option value="hbl">Sulimha's HBL account</option></select></div>
                <Button type="submit" className="min-h-10">Save</Button><Button type="button" variant="ghost" className="min-h-10" onClick={() => setSettle(null)}>Cancel</Button>
              </form>
            : <Button variant="outline" className="min-h-10" onClick={() => setSettle({ key: `${t.device}-${t.salesDay}`, fee: "0", bank: t.device.startsWith("hbl") ? "hbl" : "nabil" })}>Record settlement</Button>)}
        </div>)}
        <p className="text-xs font-semibold uppercase text-muted-foreground pt-2">Settled</p>
        <table className="w-full text-xs"><tbody className="divide-y">{(dev?.settled ?? []).map((s: any) => <tr key={s.id} className={s.status === "void" ? "text-muted-foreground line-through" : ""}>
          <td className="py-1 pr-2 whitespace-nowrap">{s.settlementNo ?? "—"}</td><td>{DEV[s.device]}</td><td>{bsDay(s.salesDay)}</td><td className="text-right tabular-nums">{rs(s.netReceived)}</td><td className="text-right tabular-nums">fee {rs(s.fee)}</td><td className="pl-2">{s.bank === "nabil" ? "Nabil" : "HBL"}</td>
          <td className="text-right space-x-2 whitespace-nowrap">{s.settlementNo && <button className="underline" onClick={() => printSettlement(s)}>{s.prints ? "Reprint" : "Print"}</button>}{voider && s.status === "active" && <button className="underline text-destructive" onClick={async () => { const why = await askText({ title: "Void this settlement?", body: "It stays in the list, marked void.", label: "Reason", confirm: "Void settlement", danger: true, undoable: false }); if (why) act(() => call(`/hotel/device-settlements/${s.id}/void`, "POST", { reason: why }), "Settlement voided"); }}>Void</button>}</td></tr>)}</tbody></table>
      </CardContent></Card>
    </div>
  );
}

// Hotel > Accounts > Journal (owner's brief 2026-12-29; docs/design/sulimha-purchases-posting.md step 4): the accountant's own
// journal in Sulimha's books, with the month's paper invoices added up beside it. The summary is only read: nothing on this
// page posts by itself. A posted journal is never edited; a wrong one is reversed with a reason.
import { Why } from "@/components/ui/why";
import { askConfirm, askText } from "@/components/ui/ask";
import { PageHelp } from "@/components/ui/page-help";
import { LoadError } from "@/components/ui/load-error";
import { useCallback, useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { useAccess } from "@/lib/access";
import { bsDay, nepalToday, nepalDay, bsParts, BS_MONTHS } from "@/lib/bsDate";

const API_BASE = import.meta.env.VITE_API_BASE ?? "";
const SELECT = "h-9 rounded-md border border-input bg-background px-2 text-sm w-full";
const rs = (n: number) => `Rs. ${Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const n = (v: string) => parseFloat(v) || 0;
const r2 = (v: number) => Math.round(v * 100) / 100;
async function call(path: string, method = "GET", body?: unknown) {
  const r = await fetch(`${API_BASE}/api${path}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw { status: r.status, error: data?.error ?? "Request failed" };
  return data;
}

// the accounts that need a name, and whose (the API's lib/glRules.ts refuses a line without it)
const PARTY: Record<string, { list: "guests" | "channels" | "suppliers"; key: string; word: string }> = {
  S1300: { list: "guests", key: "customerId", word: "guest" }, S2360: { list: "guests", key: "customerId", word: "guest" },
  S1310: { list: "channels", key: "channelId", word: "OTA or agency" }, S2150: { list: "channels", key: "channelId", word: "OTA or agency" },
  S2100: { list: "suppliers", key: "supplierId", word: "supplier" },
};
type Line = { accountCode: string; party: string; debit: string; credit: string; memo: string };
const blankLine: Line = { accountCode: "", party: "", debit: "", credit: "", memo: "" };
const th = "px-2 py-2 text-left", thr = "px-2 py-2 text-right", td = "px-2 py-2", tdr = "px-2 py-2 text-right tabular-nums whitespace-nowrap";

function PaperSummary() {
  const now = bsParts(nepalToday());
  const [y, setY] = useState(now.year), [m, setM] = useState(now.month);
  const [d, setD] = useState<any>(null), [failed, setFailed] = useState(false);
  const load = useCallback(() => { setFailed(false); if (y >= 2080 && y <= 2100) call(`/hotel/books/paper-summary?year=${y}&month=${m}`).then(setD).catch(() => setFailed(true)); }, [y, m]);
  useEffect(() => { load(); }, [load]);
  const row = (s: any, i: number) => <tr key={i} className="border-t">
    <td className={td}>{s.kind === "credit_note" ? `Credit notes, ${s.label}` : s.label}{s.account ? <span className="text-xs text-muted-foreground"> ({s.account})</span> : null}</td>
    <td className={tdr}>{s.count}</td><td className={tdr}>{rs(s.taxable)}</td><td className={tdr}>{rs(s.nonTaxable)}</td><td className={tdr}>{rs(s.vat)}</td><td className={tdr}>{rs(s.total)}</td></tr>;
  const table = (title: string, list: any[]) => <div className="overflow-x-auto rounded-md border"><table className="w-full text-sm">
    <thead className="bg-muted/40 text-xs text-muted-foreground"><tr><th className={th}>{title}</th><th className={thr}>Invoices</th><th className={thr}>Taxable</th><th className={thr}>Non-taxable</th><th className={thr}>VAT</th><th className={thr}>Total</th></tr></thead>
    <tbody>{list.map(row)}</tbody>
    <tfoot><tr className="border-t font-semibold"><td className={td}>Total</td><td className={tdr}>{d.total.count}</td><td className={tdr}>{rs(d.total.taxable)}</td><td className={tdr}>{rs(d.total.nonTaxable)}</td><td className={tdr}>{rs(d.total.vat)}</td><td className={tdr}>{rs(d.total.total)}</td></tr></tfoot>
  </table></div>;
  return (
    <Card><CardContent className="p-4 space-y-3 text-sm">
      <div className="flex flex-wrap items-end gap-3">
        <div className="max-w-xl"><h3 className="font-semibold">Paper invoices of the month</h3>
          <p className="text-muted-foreground">Added up from the Paper invoices tab, to read while you type the month&apos;s journal. Nothing here is posted.</p></div>
        <div className="space-y-1"><Label htmlFor="ps-m">Month</Label><select id="ps-m" className={SELECT} value={m} onChange={e => setM(Number(e.target.value))}>{BS_MONTHS.map((x, i) => <option key={x} value={i + 1}>{x}</option>)}</select></div>
        <div className="space-y-1"><Label htmlFor="ps-y">Year (BS)</Label><Input id="ps-y" type="number" className="w-24" value={y} onChange={e => setY(Number(e.target.value))} /></div>
      </div>
      {failed ? <LoadError onRetry={load} text="Could not load the paper invoices. Try again." /> : !d ? <p className="text-muted-foreground">Loading…</p>
        : !d.total.count ? <p className="text-muted-foreground">No paper invoices in {d.label}. Enter them in the Paper invoices tab, or choose another month.</p> : <>
          {table("By VAT rate", d.byRate)}
          {table("By payment", d.byMethod)}
          {d.byMethod.some((s: any) => !s.method) && <p>&quot;Not recorded&quot; are lines entered before the app asked how an invoice was paid. Look at the paper for those.</p>}
          {d.byMethod.some((s: any) => s.method === "mixed") && <p>&quot;More than one way&quot;: the split is on the paper invoice.</p>}
          {d.oddVat.length > 0 && <p className="font-medium">The VAT typed is not the rate of the day on: {d.oddVat.join(", ")}. Check them against the paper.</p>}
          <p className="rounded-md border bg-muted/30 px-3 py-2"><strong>Do not count money twice.</strong> A payment the desk took in the app is already posted with its day, as the guest&apos;s deposit (S2360). For those sales debit S2360 with the guest&apos;s name, not the cash, card or bank account.</p>
          {d.goLiveDate && d.goLiveDate <= d.to && <p>From {bsDay(d.goLiveDate)} the app&apos;s own invoices count and post with their day. They are not in this summary.</p>}
        </>}
    </CardContent></Card>
  );
}

function JournalForm({ o, onPosted }: { o: any; onPosted: (day: string) => void }) {
  const { toast } = useToast();
  const [date, setDate] = useState(nepalToday()), [reason, setReason] = useState(""), [billId, setBillId] = useState("");
  const [lines, setLines] = useState<Line[]>([{ ...blankLine }, { ...blankLine }]);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const set = (i: number, patch: Partial<Line>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const dr = r2(lines.reduce((t, l) => t + n(l.debit), 0)), cr = r2(lines.reduce((t, l) => t + n(l.credit), 0));
  const checked = [...new Set(lines.map(l => l.accountCode).filter(c => o.checked.includes(c)))];
  const why = !o.chartApproved ? "Sulimha's chart of accounts is not approved yet (Chart tab)." : date < o.startDate ? `Sulimha's books start on ${bsDay(o.startDate)}: nothing before it is posted.`
    : !reason.trim() ? "Say what the journal is for first." : lines.some(l => !l.accountCode) ? "Choose an account on every line first."
    : lines.some(l => PARTY[l.accountCode] && !l.party) ? `Choose the ${PARTY[lines.find(l => PARTY[l.accountCode] && !l.party)!.accountCode].word} on its line first.`
    : lines.some(l => (n(l.debit) > 0) === (n(l.credit) > 0)) ? "Type a debit or a credit on every line, not both." : dr !== cr ? `Debit and credit differ by ${rs(Math.abs(dr - cr))}.` : "";
  const post = async () => {
    if (!(await askConfirm({ title: "Post this journal?", body: `${rs(dr)} on ${bsDay(date)} in Sulimha's books. A posted journal is never edited or deleted: a mistake is reversed.`, confirm: "Post journal", undoable: false }))) return;
    setBusy(true); setError("");
    try {
      const e = await call("/hotel/books/journals", "POST", { date, reason: reason.trim(), billId: billId ? Number(billId) : null,
        lines: lines.map(l => ({ accountCode: l.accountCode, debit: n(l.debit), credit: n(l.credit), memo: l.memo.trim() || null, ...(PARTY[l.accountCode] ? { [PARTY[l.accountCode].key]: Number(l.party) } : {}) })) });
      toast({ title: `Journal ${e.entryNo} posted`, description: `${rs(e.total)} on ${bsDay(e.day)}` });
      setReason(""); setBillId(""); setLines([{ ...blankLine }, { ...blankLine }]); onPosted(e.day);
    } catch (e: any) { setError(e.error ?? "Could not reach the server. Look in the list below before you post it again."); }
    finally { setBusy(false); }
  };
  return (
    <Card><CardContent className="p-4 space-y-3">
      <h3 className="font-semibold">New journal</h3>
      <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
        <div className="space-y-1"><Label htmlFor="sj-date">Date *</Label><Input id="sj-date" type="date" min={o.startDate} max={nepalToday()} value={date} onChange={e => setDate(e.target.value)} /><p className="text-sm text-muted-foreground">{date ? bsDay(date) : ""}</p></div>
        <div className="space-y-1 md:col-span-2"><Label htmlFor="sj-reason">What is it for? *</Label><Input id="sj-reason" maxLength={300} placeholder="e.g. Paper invoices of Magh 2083" value={reason} onChange={e => setReason(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="sj-bill">About a purchase bill (optional)</Label><select id="sj-bill" className={SELECT} value={billId} onChange={e => setBillId(e.target.value)}><option value="">No</option>{o.bills.map((b: any) => <option key={b.id} value={b.id}>{b.label}</option>)}</select></div>
      </div>
      <div className="overflow-x-auto rounded-md border"><table className="w-full text-sm min-w-[760px]">
        <thead className="bg-muted/40 text-xs text-muted-foreground"><tr><th className={th}>Account *</th><th className={th}>Name (if needed)</th><th className={thr}>Debit</th><th className={thr}>Credit</th><th className={th}>Note</th><th /></tr></thead>
        <tbody>{lines.map((l, i) => { const p = PARTY[l.accountCode]; return <tr key={i} className="border-t">
          <td className="p-1"><select aria-label={`Line ${i + 1} account`} className={`${SELECT} min-w-52`} value={l.accountCode} onChange={e => set(i, { accountCode: e.target.value, party: "" })}><option value="">Choose</option>{o.accounts.map((a: any) => <option key={a.code} value={a.code}>{a.code} {a.name}</option>)}</select></td>
          <td className="p-1">{p ? <select aria-label={`Line ${i + 1} ${p.word}`} className={`${SELECT} min-w-36`} value={l.party} onChange={e => set(i, { party: e.target.value })}><option value="">Choose the {p.word}</option>{o[p.list].map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select> : null}</td>
          <td className="p-1"><Input aria-label={`Line ${i + 1} debit`} inputMode="decimal" className="text-right min-w-24" value={l.debit} onChange={e => set(i, { debit: e.target.value })} /></td>
          <td className="p-1"><Input aria-label={`Line ${i + 1} credit`} inputMode="decimal" className="text-right min-w-24" value={l.credit} onChange={e => set(i, { credit: e.target.value })} /></td>
          <td className="p-1"><Input aria-label={`Line ${i + 1} note`} className="min-w-28" value={l.memo} onChange={e => set(i, { memo: e.target.value })} /></td>
          <td className="p-1">{lines.length > 2 && <Button size="sm" variant="ghost" aria-label={`Remove line ${i + 1}`} onClick={() => setLines(lines.filter((_, j) => j !== i))}>Remove</Button>}</td></tr>; })}</tbody>
        <tfoot><tr className="border-t font-semibold"><td className={td} colSpan={2}>Total</td><td className={tdr}>{rs(dr)}</td><td className={tdr}>{rs(cr)}</td><td colSpan={2} /></tr></tfoot>
      </table></div>
      {checked.length > 0 && <p className="text-sm rounded-md border bg-muted/30 px-3 py-2">{checked.join(", ")}: the day&apos;s checks compare {checked.length > 1 ? "these accounts" : "this account"} with the app&apos;s own documents, so this journal will show there as a difference.</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" variant="outline" disabled={lines.length >= 50} onClick={() => setLines([...lines, { ...blankLine }])}>Add a line</Button>
        <Button className="ml-auto" disabled={busy || !!why} onClick={post}>{busy ? "Posting..." : "Post journal"}</Button>
        <Why text={!busy && why} />
      </div>
    </CardContent></Card>
  );
}

export function SulimhaJournal() {
  const { toast } = useToast();
  const canPost = useAccess().can("hotel_books", "sulimha_journal");
  const [o, setO] = useState<any>(null), [d, setD] = useState<any>(null), [failed, setFailed] = useState(false);
  const [from, setFrom] = useState(`${nepalToday().slice(0, 8)}01`), [to, setTo] = useState(nepalToday());
  const load = useCallback(() => { setFailed(false); call(`/hotel/books/journals?from=${from}&to=${to}`).then(setD).catch(() => setFailed(true)); }, [from, to]);
  const loadOptions = useCallback(() => { if (canPost) call("/hotel/books/journal-options").then(setO).catch(() => setFailed(true)); }, [canPost]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { loadOptions(); }, [loadOptions]);
  const reverse = async (j: any) => {
    const reason = await askText({ title: `Reverse journal ${j.entryNo}?`, body: `${rs(j.total)} of ${bsDay(j.day)}. A second journal with the sides swapped is posted today; both stay in the list.`, label: "Reason", confirm: "Reverse journal", danger: true, undoable: false });
    if (!reason) return;
    try { const e = await call(`/hotel/books/journals/${j.id}/reverse`, "POST", { reason }); toast({ title: `${j.entryNo} reversed by ${e.entryNo}` }); if (e.day > to) setTo(e.day); else load(); }
    catch (e: any) { toast({ title: "Not reversed", description: e.error, variant: "destructive" }); }
  };
  return (
    <div className="space-y-3">
      <PageHelp><p>Entries the accountant types by hand into Sulimha Durbar&apos;s own books: for example one entry a month for the paper invoices, or a correction. Everything else posts from the Days tab.</p></PageHelp>
      <PaperSummary />
      {canPost && o && <JournalForm o={o} onPosted={day => { if (day < from) setFrom(day); else if (day > to) setTo(day); else load(); }} />}
      <div className="flex flex-wrap items-end gap-2">
        <h3 className="font-semibold w-full">Journals typed by hand</h3>
        <div className="space-y-1"><Label htmlFor="sj-from">From</Label><Input id="sj-from" type="date" value={from} max={to} onChange={e => setFrom(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="sj-to">To</Label><Input id="sj-to" type="date" value={to} min={from} onChange={e => setTo(e.target.value)} /></div>
      </div>
      {failed ? <LoadError onRetry={() => { load(); loadOptions(); }} /> : !d ? <p className="text-sm text-muted-foreground">Loading…</p>
        : !d.journals.length ? <p className="text-sm text-muted-foreground">No journals in these days.{canPost ? " Type one with the form on this page, or choose other days." : " Choose other days."}</p>
        : <div className="overflow-x-auto rounded-md border"><table className="w-full text-sm min-w-[700px]">
          <thead className="bg-muted/40 text-xs text-muted-foreground"><tr><th className={th}>Journal</th><th className={th}>Date</th><th className={th}>What for</th><th className={th}>Lines</th><th className={thr}>Amount</th><th className={th}>By</th><th /></tr></thead>
          <tbody>{d.journals.map((j: any) => <tr key={j.id} className="border-t align-top">
            <td className={`${td} font-medium whitespace-nowrap`}>{j.entryNo}</td><td className={`${td} whitespace-nowrap`}>{bsDay(j.day)}</td>
            <td className={td}>{j.reason}{j.billNo && <div className="text-xs text-muted-foreground">About purchase bill {j.billNo}</div>}{j.reversedBy && <div className="text-xs">Reversed by {j.reversedBy} on {bsDay(j.reversedDay)}</div>}</td>
            <td className={`${td} text-xs`}>{j.lines.map((l: any, i: number) => <div key={i}>{l.debit ? "Dr" : "Cr"} {l.accountCode} {l.accountName}{l.party ? `, ${l.party}` : ""} {rs(l.debit || l.credit)}{l.memo ? ` (${l.memo})` : ""}</div>)}</td>
            <td className={tdr}>{rs(j.total)}</td><td className={td}>{j.createdBy}<div className="text-xs text-muted-foreground">{bsDay(nepalDay(j.createdAt))}</div></td>
            <td className={`${td} text-right`}>{canPost && j.canReverse && <Button size="sm" variant="ghost" onClick={() => reverse(j)}>Reverse</Button>}</td></tr>)}</tbody>
        </table></div>}
    </div>
  );
}

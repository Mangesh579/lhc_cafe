// Build 17 part 4 (owner's brief 2026-12-21; migration 070): Hotel > Accounts > VAT return. Sulimha's return for one BS month:
// the sales book (paper invoices, and the app's from the go-live date), the purchase book (what the month claims), the summary
// with the credit carried, a check against the registers, and the IRD circular's checklist. Filing and ticking are the
// admin's and the accountant's (locked); filing posts nothing and makes the month read-only.
import { Why } from "@/components/ui/why";
import { askConfirm } from "@/components/ui/ask";
import { PageHelp } from "@/components/ui/page-help";
import { useCallback, useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { bsDay, nepalToday, bsParts, BS_MONTHS } from "@/lib/bsDate";
import { DownloadButtons } from "@/components/reports/common";

const API_BASE = import.meta.env.VITE_API_BASE ?? "";
const SELECT = "h-9 rounded-md border border-input bg-background px-2 text-sm";
const rs = (n: number) => `Rs. ${Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
async function call(path: string, method = "GET", body?: unknown) {
  const r = await fetch(`${API_BASE}/api${path}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw { status: r.status, ...(data ?? {}), error: data?.error ?? "Request failed" };
  return data;
}
const ITEMS: [string, string][] = [["sales_uploaded", "Sales book uploaded"], ["purchase_uploaded", "Purchase book uploaded"]];

export function SulimhaVatReturn() {
  const { toast } = useToast();
  const now = bsParts(nepalToday());
  const last = now.month === 1 ? { year: now.year - 1, month: 12 } : { year: now.year, month: now.month - 1 };
  const [y, setY] = useState(last.year), [m, setM] = useState(last.month);
  const [d, setD] = useState<any>(null), [err, setErr] = useState<string | null>(null);
  const [fl, setFl] = useState({ filedOn: nepalToday(), ackNo: "", amountPaid: "" });
  const [tickDay, setTickDay] = useState(nepalToday());
  const load = useCallback(() => call(`/hotel/books/vat-return?year=${y}&month=${m}`).then(x => { setD(x); setErr(null); setFl(f => ({ ...f, amountPaid: String(x.summary.payable) })); })
    .catch((e: any) => { setD(null); setErr(e.error); }), [y, m]);
  useEffect(() => { load(); }, [load]);

  const file = async () => {
    if (!(await askConfirm({ title: `File Sulimha's VAT return for ${d.label}?`, body: "After this the month is read-only.", confirm: "File VAT return", danger: true, undoable: false }))) return;
    try { await call("/hotel/books/vat-return/file", "POST", { year: y, month: m, filedOn: fl.filedOn, ackNo: fl.ackNo, amountPaid: parseFloat(fl.amountPaid) || 0 }); toast({ title: `${d.label} filed` }); load(); }
    catch (e: any) { toast({ title: "Not filed", description: e.error, variant: "destructive" }); }
  };
  const tick = async (item: string, label: string) => {
    try { await call("/hotel/books/vat-return/checklist", "POST", { year: y, month: m, item, doneOn: tickDay }); toast({ title: `Ticked: ${label}` }); load(); }
    catch (e: any) { toast({ title: "Not ticked", description: e.error, variant: "destructive" }); }
  };
  const S = d?.summary;

  return (
    <div className="space-y-3">
      <PageHelp><p>Sulimha Durbar&apos;s VAT return for one Nepali month: the VAT on its sales, less the VAT on its purchases, is what it pays IRD (or carries forward). Check the figures against the registers, tick the uploads, then file the month. A filed month cannot be changed.</p></PageHelp>
      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-1"><Label htmlFor="vr-m">Month</Label>
          <select id="vr-m" className={SELECT} value={m} onChange={e => setM(Number(e.target.value))}>{BS_MONTHS.map((x, i) => <option key={x} value={i + 1}>{x}</option>)}</select></div>
        <div className="space-y-1"><Label htmlFor="vr-y">Year (BS)</Label><Input id="vr-y" type="number" className="w-24" value={y} onChange={e => setY(Number(e.target.value))} /></div>
        {d && <div className="ml-auto"><DownloadButtons path={`/reports/export/sulimha-vat-return?month=${y}-${String(m).padStart(2, "0")}`} /></div>}
      </div>
      {err && <p className="text-sm text-destructive">{err}</p>}
      {d && <>
        {d.draft && <p role="status" className="rounded-md border border-amber-400 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-100">{d.draft}</p>}
        {d.nil && <p role="status" className="rounded-md border px-3 py-2 text-sm">{d.nil}</p>}
        <p className="text-sm text-muted-foreground">{d.label}: {bsDay(d.from)} to {bsDay(d.to)}{d.from === d.registeredOn ? " (from Sulimha's VAT registration)" : ""}. {d.ledger}</p>

        <Card><CardContent className="p-4 grid grid-cols-2 md:grid-cols-5 gap-3 text-sm tabular-nums">
          <div><p className="text-sm text-muted-foreground">Output VAT (sales)</p><p className="font-semibold">{rs(S.output)}</p></div>
          <div><p className="text-sm text-muted-foreground">Input VAT (purchases)</p><p className="font-semibold">{rs(S.input)}</p></div>
          <div><p className="text-sm text-muted-foreground">Credit brought forward</p><p className="font-semibold">{rs(S.creditIn)}</p></div>
          <div><p className="text-sm text-muted-foreground">VAT payable</p><p className="font-semibold">{rs(S.payable)}</p></div>
          <div><p className="text-sm text-muted-foreground">Credit carried forward</p><p className="font-semibold">{rs(S.carryOut)}</p></div>
        </CardContent></Card>
        {d.due && <p className="text-sm bg-sky-50 text-sky-900 border border-sky-200 rounded-md px-3 py-2">{d.due.text}</p>}
        {d.unfiledBefore?.length > 0 && <p className="text-sm text-amber-700">Not filed yet: {d.unfiledBefore.join(", ")}. The credit brought forward counts filed months only.</p>}
        <div className="text-sm space-y-0.5">
          <p>Check, sales: Sales Book {rs(d.check.output.register)}, this return {rs(d.check.output.book)}: {d.check.output.agrees ? "agrees" : "differs"}.</p>
          <p>Check, purchases: Purchase Register {rs(d.check.input.register)}, this return {rs(d.check.input.book)}: {d.check.input.agrees ? "agrees" : "differs"}. <span className="text-xs text-muted-foreground">{d.check.input.note}</span></p>
        </div>

        <Card><CardContent className="p-4 space-y-2 text-sm">
          <p className="font-medium">IRD checklist</p>
          {d.nil && <p className="text-sm text-muted-foreground">A nil month still needs both books uploaded (the files with no rows) and the return filed.</p>}
          {ITEMS.map(([k, label]) => { const c = d.checklist[k];
            return <div key={k} className="flex flex-wrap items-center gap-2"><span aria-hidden>{c ? "✓" : "○"}</span><span>{label}</span>
              {c ? <span className="text-muted-foreground">{c.dayBs}, {c.by}</span> : d.canFile && d.ended && <Button size="sm" variant="outline" onClick={() => tick(k, label)}>Tick, done on {bsDay(tickDay)}</Button>}</div>; })}
          <div className="flex flex-wrap items-center gap-2"><span aria-hidden>{d.checklist.filed ? "✓" : "○"}</span><span>Return filed</span>
            {d.checklist.filed && <span className="text-muted-foreground">{d.checklist.filed.dayBs}, {d.checklist.filed.by}, acknowledgement {d.filed.ackNo}</span>}</div>
          {d.canFile && d.ended && (!d.checklist.sales_uploaded || !d.checklist.purchase_uploaded) && <div className="space-y-1 max-w-xs"><Label htmlFor="vr-tick">Day the upload was done</Label><Input id="vr-tick" type="date" max={nepalToday()} value={tickDay} onChange={e => setTickDay(e.target.value)} /></div>}
          {!d.ended && <p className="text-sm text-muted-foreground">The month has not ended: its books are uploaded and its return filed after {bsDay(d.to)}.</p>}
        </CardContent></Card>

        {d.canFile && !d.filed && d.ended && <Card><CardContent className="p-4 grid grid-cols-1 md:grid-cols-4 gap-3 items-end text-sm">
          <div className="space-y-1"><Label htmlFor="vr-on">Filed on IRD&apos;s portal on</Label><Input id="vr-on" type="date" max={nepalToday()} value={fl.filedOn} onChange={e => setFl({ ...fl, filedOn: e.target.value })} /></div>
          <div className="space-y-1"><Label htmlFor="vr-ack">Acknowledgement number</Label><Input id="vr-ack" value={fl.ackNo} onChange={e => setFl({ ...fl, ackNo: e.target.value })} /></div>
          <div className="space-y-1"><Label htmlFor="vr-paid">Amount paid</Label><Input id="vr-paid" inputMode="decimal" value={fl.amountPaid} onChange={e => setFl({ ...fl, amountPaid: e.target.value })} /></div>
          <Button disabled={!fl.ackNo.trim()} onClick={file}>File {d.label}</Button>
              <Why text={!fl.ackNo.trim() && "Type IRD's acknowledgement number first."} />
          <p className="text-sm text-muted-foreground md:col-span-4">Recording the filing posts nothing. After it the month is read-only: a bill dated in it is claimed in the next open month.</p>
        </CardContent></Card>}
        {d.filed && <p className="text-sm">Filed on {bsDay(d.filed.day)}, acknowledgement {d.filed.ackNo}, paid {rs(d.filed.paid)}. {d.changedAfterFiling ? "The figures have changed since filing; the return shows them as filed." : ""}</p>}

        <Book title="Sales book" nums={[3, 4, 5]} empty="No sales this month." heads={["Date", "Invoice", "Buyer", "Taxable", "VAT", "Total"]}
          rows={d.sales.map((l: any) => [l.dayBs, `${l.billNo}${l.source === "paper" ? " (paper)" : ""}`, l.party, rs(l.taxable), rs(l.vat), rs(l.total)])} />
        <Book title="Purchase book" nums={[3, 4]} empty="No purchases claimed this month." heads={["Date", "Bill", "Supplier", "Total", "VAT claimed", ""]}
          rows={d.purchases.map((r: any) => [r.dayBs, r.billNo, r.supplierName, rs(r.total), rs(r.claimableVat), r.what])} />
      </>}
    </div>
  );
}

function Book({ title, heads, rows, empty, nums }: { title: string; heads: string[]; rows: string[][]; empty: string; nums: number[] }) {
  return <div className="space-y-1"><p className="font-medium text-sm">{title}</p>
    <div className="overflow-x-auto rounded-md border"><table className="w-full text-sm">
      <thead className="bg-muted/40 text-xs text-muted-foreground text-left"><tr>{heads.map((h, i) => <th key={i} className={`px-3 py-1.5 ${nums.includes(i) ? "text-right" : ""}`}>{h}</th>)}</tr></thead>
      <tbody>{rows.length ? rows.map((r, i) => <tr key={i} className="border-t">{r.map((c, j) => <td key={j} className={`px-3 py-1.5 ${nums.includes(j) ? "text-right tabular-nums" : ""}`}>{c}</td>)}</tr>)
        : <tr><td colSpan={heads.length} className="px-3 py-3 text-muted-foreground">{empty}</td></tr>}</tbody>
    </table></div></div>;
}

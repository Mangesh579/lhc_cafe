// Build 17 part 4 (owner's brief 2026-12-21; migration 070): Hotel > Accounts > VAT return. Sulimha's return for one BS month:
// the sales book (paper invoices, and the app's from the go-live date), the purchase book (what the month claims), the summary
// with the credit carried, a check against the registers, and the IRD circular's checklist. Filing and ticking are the
// admin's and the accountant's (locked); filing posts nothing and makes the month read-only.
// Build 21 (owner's brief 2026-12-23; migration 075): the due day and "N days late", and what the IRD portal adds to a late
// return (late fee, interest, penalty) typed as shown, apart from the VAT; amount paid must be the sum, shown live. The day
// paid, the payment reference, "Paid from (for the books later)" and a note are kept. Nothing posts.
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
const LATE_NOTE = "Enter the late fee and interest exactly as the IRD portal shows them; this app does not calculate them.";
const FEES: [("lateFee" | "interest" | "penalty"), string][] = [["lateFee", "Late fee"], ["interest", "Interest"], ["penalty", "Penalty"]];
const amt = (v: string) => { const n = Number(v); return v.trim() === "" ? 0 : Number.isFinite(n) ? n : NaN; };
const r2 = (n: number) => Math.round(n * 100) / 100;
// days after the due day, by the later of the filing day and the day paid (the API's daysLate)
const daysAfter = (due: string, filedOn: string, paidOn: string) => {
  const last = paidOn && paidOn > filedOn ? paidOn : filedOn;
  return last ? Math.max(0, Math.round((Date.parse(`${last}T00:00:00Z`) - Date.parse(`${due}T00:00:00Z`)) / 86400000)) : 0;
};
const lateText = (n: number) => `${n} day${n === 1 ? "" : "s"} late`;
const EMPTY = { filedOn: nepalToday(), ackNo: "", amountPaid: "", lateFee: "", interest: "", penalty: "", datePaid: "", paymentReference: "", paidFromNote: "", note: "" };

export function SulimhaVatReturn() {
  const { toast } = useToast();
  const now = bsParts(nepalToday());
  const last = now.month === 1 ? { year: now.year - 1, month: 12 } : { year: now.year, month: now.month - 1 };
  const [y, setY] = useState(last.year), [m, setM] = useState(last.month);
  const [d, setD] = useState<any>(null), [err, setErr] = useState<string | null>(null);
  const [fl, setFl] = useState(EMPTY);
  const [paidTyped, setPaidTyped] = useState(false); // amount paid follows the total until it is typed by hand
  const [tickDay, setTickDay] = useState(nepalToday());
  const load = useCallback(() => call(`/hotel/books/vat-return?year=${y}&month=${m}`).then(x => { setD(x); setErr(null); setPaidTyped(false); setFl(f => ({ ...f, lateFee: "", interest: "", penalty: "", amountPaid: String(x.summary.payable) })); })
    .catch((e: any) => { setD(null); setErr(e.error); }), [y, m]);
  useEffect(() => { load(); }, [load]);

  const fees = FEES.map(([k]) => amt(fl[k]));
  const feeBad = FEES.find(([k], i) => Number.isNaN(fees[i]) || fees[i] < 0);
  const feeSum = r2(fees.reduce((t, v) => t + (Number.isFinite(v) ? v : 0), 0));
  const total = d ? r2(d.summary.payable + feeSum) : 0;
  const paidNow = amt(fl.amountPaid);
  const paidWrong = !Number.isFinite(paidNow) || Math.abs(paidNow - total) >= 0.005;
  const late = d?.due ? daysAfter(d.due.day, fl.filedOn, fl.datePaid) : 0;
  const setFee = (k: string, v: string) => setFl(f => {
    const next = { ...f, [k]: v };
    if (paidTyped || !d) return next;
    const sum = r2(FEES.reduce((t, [kk]) => t + (Number.isFinite(amt(next[kk])) ? Math.max(0, amt(next[kk])) : 0), 0));
    return { ...next, amountPaid: String(r2(d.summary.payable + sum)) };
  });
  const why = !fl.ackNo.trim() ? "Type IRD's acknowledgement number first."
    : feeBad ? `${feeBad[1]}: enter rupees and paisa, 0 or more.`
    : paidWrong ? `The amount paid must be ${rs(total)}: the VAT payable plus the late fee, interest and penalty.` : null;
  const file = async () => {
    const extra = feeSum > 0 ? ` It also records ${rs(feeSum)} of late fee, interest and penalty, apart from the VAT.` : "";
    if (!(await askConfirm({ title: `File Sulimha's VAT return for ${d.label}?`, body: `This records ${rs(total)} paid.${extra} After this the month is read-only, and the filing cannot be changed in the app.`, confirm: "File VAT return", danger: true, undoable: false }))) return;
    try {
      await call("/hotel/books/vat-return/file", "POST", { year: y, month: m, filedOn: fl.filedOn, ackNo: fl.ackNo, amountPaid: paidNow,
        lateFee: fl.lateFee, interest: fl.interest, penalty: fl.penalty, datePaid: fl.datePaid || null, paymentReference: fl.paymentReference, paidFromNote: fl.paidFromNote, note: fl.note });
      toast({ title: `${d.label} filed` }); setFl(EMPTY); load();
    }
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
        {d.draft && <p role="status" className="rounded-md border border-amber-400 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900">{d.draft}</p>}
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

        {d.canFile && !d.filed && d.ended && <Card><CardContent className="p-4 space-y-4 text-sm">
          <p className="font-medium">File the return</p>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div className="space-y-1"><Label htmlFor="vr-on">Filed on IRD&apos;s portal on</Label><Input id="vr-on" type="date" max={nepalToday()} value={fl.filedOn} onChange={e => setFl({ ...fl, filedOn: e.target.value })} /></div>
            <div className="space-y-1"><Label htmlFor="vr-ack">Acknowledgement number</Label><Input id="vr-ack" value={fl.ackNo} onChange={e => setFl({ ...fl, ackNo: e.target.value })} /></div>
            <div className="space-y-1"><Label htmlFor="vr-dp">Day paid (optional)</Label><Input id="vr-dp" type="date" max={nepalToday()} value={fl.datePaid} onChange={e => setFl({ ...fl, datePaid: e.target.value })} /></div>
            <div className="space-y-1"><Label htmlFor="vr-ref">Payment reference (optional)</Label><Input id="vr-ref" maxLength={60} value={fl.paymentReference} onChange={e => setFl({ ...fl, paymentReference: e.target.value })} /></div>
          </div>
          {d.due && <p role="status" className={late > 0 ? "rounded-md border border-amber-400 bg-amber-50 px-3 py-2 text-amber-900" : "text-muted-foreground"}>
            Due on {d.due.dayBs}. {late > 0 ? `Filed or paid ${lateText(late)}: IRD adds a late fee and interest. Enter them below.` : "On time."}</p>}

          <section aria-labelledby="vr-late-h" className="space-y-2">
            <p id="vr-late-h" className="font-medium">Paid with the return (not VAT)</p>
            <p className="text-muted-foreground">{LATE_NOTE}</p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {FEES.map(([k, label], i) => <div key={k} className="space-y-1"><Label htmlFor={`vr-${k}`}>{label}</Label>
                <div className="flex items-center gap-2"><span className="text-muted-foreground">Rs</span>
                  <Input id={`vr-${k}`} inputMode="decimal" placeholder="0" value={fl[k]} aria-invalid={Number.isNaN(fees[i]) || fees[i] < 0} aria-describedby={`vr-${k}-err`} onChange={e => setFee(k, e.target.value)} /></div>
                {(Number.isNaN(fees[i]) || fees[i] < 0) && <p id={`vr-${k}-err`} className="text-destructive">Enter rupees and paisa, 0 or more.</p>}</div>)}
            </div>
          </section>

          <div className="rounded-md border bg-muted/40 px-3 py-2 tabular-nums" aria-live="polite">
            VAT payable {rs(d.summary.payable)}{feeSum > 0 ? <> + late fee, interest and penalty {rs(feeSum)}</> : null} = <span className="font-semibold">{rs(total)} to pay</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="space-y-1"><Label htmlFor="vr-paid">Amount paid</Label>
              <div className="flex items-center gap-2"><span className="text-muted-foreground">Rs</span>
                <Input id="vr-paid" inputMode="decimal" value={fl.amountPaid} aria-invalid={paidWrong} aria-describedby="vr-paid-err" onChange={e => { setPaidTyped(true); setFl({ ...fl, amountPaid: e.target.value }); }} /></div>
              {paidWrong && fl.amountPaid !== "" && <p id="vr-paid-err" className="text-destructive">It must be {rs(total)}, the total above (IRD asks for the exact amount).</p>}</div>
            <div className="space-y-1"><Label htmlFor="vr-from">Paid from (for the books later)</Label>
              <Input id="vr-from" maxLength={120} placeholder="e.g. Sulimha Nabil bank" value={fl.paidFromNote} onChange={e => setFl({ ...fl, paidFromNote: e.target.value })} />
              <p className="text-muted-foreground">Kept for when Sulimha&apos;s books post; nothing posts now.</p></div>
            <div className="space-y-1"><Label htmlFor="vr-note">Note (optional)</Label><Input id="vr-note" maxLength={300} value={fl.note} onChange={e => setFl({ ...fl, note: e.target.value })} /></div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={!!why} onClick={file}>File {d.label}</Button>
            <Why text={why} />
          </div>
          <p className="text-muted-foreground">Recording the filing posts nothing. After it the month is read-only: a bill dated in it is claimed in the next open month. A filing cannot be changed in the app afterwards.</p>
        </CardContent></Card>}
        {d.filed && <div className="text-sm space-y-1">
          <p>Filed on {bsDay(d.filed.day)}, acknowledgement {d.filed.ackNo}, paid {rs(d.filed.paid)}. {d.changedAfterFiling ? "The figures have changed since filing; the return shows them as filed." : ""}</p>
          {d.filed.late && <div className="rounded-md border px-3 py-2 space-y-0.5">
            <p className="font-medium">Paid with the return (not VAT)</p>
            <p className="tabular-nums">VAT payable {rs(d.summary.payable)}, late fee {rs(d.filed.late.lateFee)}, interest {rs(d.filed.late.interest)}, penalty {rs(d.filed.late.penalty)}: paid {rs(d.filed.paid)}{d.due && daysAfter(d.due.day, d.filed.day, d.filed.late.datePaid ?? "") > 0 ? ` (${lateText(daysAfter(d.due.day, d.filed.day, d.filed.late.datePaid ?? ""))})` : ""}.</p>
            {(d.filed.late.datePaidBs || d.filed.late.paymentReference) && <p>{d.filed.late.datePaidBs ? `Paid on ${d.filed.late.datePaidBs}` : ""}{d.filed.late.datePaidBs && d.filed.late.paymentReference ? ", " : ""}{d.filed.late.paymentReference ? `reference ${d.filed.late.paymentReference}` : ""}.</p>}
            {d.filed.late.paidFromNote && <p>Paid from (for the books later): {d.filed.late.paidFromNote}</p>}
            {d.filed.late.note && <p>Note: {d.filed.late.note}</p>}
          </div>}
          <p className="text-muted-foreground">Entered something wrong? A filing cannot be changed in the app. Ask the accountant to put it right on IRD&apos;s portal, and write what was corrected in the next month&apos;s filing note.</p>
        </div>}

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

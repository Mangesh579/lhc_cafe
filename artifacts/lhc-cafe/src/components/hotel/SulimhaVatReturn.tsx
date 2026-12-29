// Build 17 part 4 (owner's brief 2026-12-21; migration 070): Hotel > Accounts > VAT return. Sulimha's return for one BS month:
// the sales book (paper invoices, and the app's from the go-live date), the purchase book (what the month claims), the summary
// with the credit carried, a check against the registers, and the IRD circular's checklist. Filing and ticking are the
// admin's and the accountant's (locked); filing posts nothing and makes the month read-only.
// Build 21 (owner's brief 2026-12-23; migration 075): the due day and "N days late", and what the IRD portal adds to a late
// return (late fee, interest, penalty) typed as shown, apart from the VAT; amount paid must be the sum, shown live. The day
// paid, the payment reference, where it was paid from and a note are kept. Nothing posts.
// Migration 080 (docs/design/vat-return-and-fees.md 5.1): the list of months comes first and opens the oldest one not filed;
// totals by kind and rate; Correct this record and Void this filing (two page actions of Sulimha's accounts), each with a
// reason; the voided filings stay in the history. Against an API from before 080 the new parts stay away.
import { Why } from "@/components/ui/why";
import { askConfirm, askText } from "@/components/ui/ask";
import { LoadError } from "@/components/ui/load-error";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PageHelp } from "@/components/ui/page-help";
import { useCallback, useEffect, useRef, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { bsDay, nepalToday, bsParts, BS_MONTHS } from "@/lib/bsDate";
import { DownloadButtons } from "@/components/reports/common";

const API_BASE = import.meta.env.VITE_API_BASE ?? "";
const SELECT = "h-10 rounded-md border border-input bg-background px-2 text-sm";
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
const EMPTY = { filedOn: nepalToday(), ackNo: "", amountPaid: "", lateFee: "", interest: "", penalty: "", datePaid: "", paymentReference: "", paidFrom: "", paidFromNote: "", note: "" };
type Form = typeof EMPTY;
const money = (n: number) => (n ? String(n) : "");
// a recorded filing, back in the form to be corrected
const formOf = (r: any): Form => ({ filedOn: r.day, ackNo: r.ackNo, amountPaid: String(r.paid), lateFee: money(r.lateFee), interest: money(r.interest), penalty: money(r.penalty), datePaid: r.datePaid ?? "",
  paymentReference: r.paymentReference ?? "", paidFrom: r.paidFrom ?? "", paidFromNote: r.paidFromNote ?? "", note: r.note ?? "" });
const body = (fl: Form) => ({ filedOn: fl.filedOn, ackNo: fl.ackNo, amountPaid: amt(fl.amountPaid), lateFee: fl.lateFee, interest: fl.interest, penalty: fl.penalty, datePaid: fl.datePaid || null,
  paymentReference: fl.paymentReference, paidFrom: fl.paidFrom || null, paidFromNote: fl.paidFromNote, note: fl.note });
const KIND: Record<string, string> = { taxable: "Taxable", exempt: "Exempt", local: "Local purchases", import: "Imports", capital: "Capital assets", non_claimable: "VAT not claimable" };
const STATUS: Record<string, string> = { filed: "border-green-300 bg-green-50 text-green-800", overdue: "border-red-300 bg-red-50 text-red-800", reopened: "border-amber-400 bg-amber-50 text-amber-900", draft: "border-border bg-muted text-foreground", not_ended: "border-border bg-background text-muted-foreground" };

// What the form says before it can be saved: the sums, what is wrong, and why its button is off
function useFiling(fl: Form, d: any) {
  const fees = FEES.map(([k]) => amt(fl[k]));
  const feeBad = FEES.find((_, i) => Number.isNaN(fees[i]) || fees[i] < 0);
  const feeSum = r2(fees.reduce((t, v) => t + (Number.isFinite(v) ? v : 0), 0));
  const total = d ? r2(d.summary.payable + feeSum) : 0;
  const paidNow = amt(fl.amountPaid);
  const paidWrong = !Number.isFinite(paidNow) || Math.abs(paidNow - total) >= 0.005;
  const needsFrom = !!d?.paidFromChoices && total > 0 && !fl.paidFrom && (fl.datePaid || fl.filedOn) >= d.booksStart;
  const why = !fl.ackNo.trim() ? "Type IRD's acknowledgement number first."
    : feeBad ? `${feeBad[1]}: enter rupees and paisa, 0 or more.`
    : paidWrong ? `The amount paid must be ${rs(total)}: the VAT payable plus the late fee, interest and penalty.`
    : needsFrom ? "Choose where the money was paid from first." : null;
  return { fees, feeSum, total, paidWrong, needsFrom, why, late: d?.due ? daysAfter(d.due.day, fl.filedOn, fl.datePaid) : 0 };
}

// The filing's own fields, the same for filing a return and for correcting its record
function FilingFields({ id, d, fl, setFl }: { id: string; d: any; fl: Form; setFl: (fn: (f: Form) => Form) => void }) {
  const [paidTyped, setPaidTyped] = useState(false); // amount paid follows the total until it is typed by hand
  const { fees, feeSum, total, paidWrong, needsFrom, late } = useFiling(fl, d);
  const set = (patch: Partial<Form>) => setFl(f => ({ ...f, ...patch }));
  const setFee = (k: string, v: string) => setFl(f => {
    const next = { ...f, [k]: v };
    if (paidTyped) return next;
    const sum = r2(FEES.reduce((t, [kk]) => t + (Number.isFinite(amt(next[kk])) ? Math.max(0, amt(next[kk])) : 0), 0));
    return { ...next, amountPaid: String(r2(d.summary.payable + sum)) };
  });
  return <>
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
      <div className="space-y-1"><Label htmlFor={`${id}-on`}>Filed on IRD&apos;s portal on</Label><Input id={`${id}-on`} type="date" max={nepalToday()} value={fl.filedOn} onChange={e => set({ filedOn: e.target.value })} /></div>
      <div className="space-y-1"><Label htmlFor={`${id}-ack`}>Acknowledgement number</Label><Input id={`${id}-ack`} maxLength={60} value={fl.ackNo} onChange={e => set({ ackNo: e.target.value })} /></div>
      <div className="space-y-1"><Label htmlFor={`${id}-dp`}>Day paid (optional)</Label><Input id={`${id}-dp`} type="date" max={nepalToday()} value={fl.datePaid} onChange={e => set({ datePaid: e.target.value })} /></div>
      <div className="space-y-1"><Label htmlFor={`${id}-ref`}>Payment reference (optional)</Label><Input id={`${id}-ref`} maxLength={60} value={fl.paymentReference} onChange={e => set({ paymentReference: e.target.value })} /></div>
    </div>
    {d.due && <p role="status" className={late > 0 ? "rounded-md border border-amber-400 bg-amber-50 px-3 py-2 text-sm text-amber-900" : "text-sm text-muted-foreground"}>
      Due on {d.due.dayBs}. {late > 0 ? `Filed or paid ${lateText(late)}: IRD adds a late fee and interest. Enter them below.` : "On time."}</p>}

    <section aria-labelledby={`${id}-late-h`} className="space-y-2 text-sm">
      <p id={`${id}-late-h`} className="font-medium">Paid with the return (not VAT)</p>
      <p className="text-muted-foreground">{LATE_NOTE}</p>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {FEES.map(([k, label], i) => { const bad = Number.isNaN(fees[i]) || fees[i] < 0;
          return <div key={k} className="space-y-1"><Label htmlFor={`${id}-${k}`}>{label}</Label>
            <div className="flex items-center gap-2"><span className="text-muted-foreground">Rs</span>
              <Input id={`${id}-${k}`} inputMode="decimal" placeholder="0" value={fl[k]} aria-invalid={bad} aria-describedby={bad ? `${id}-${k}-err` : undefined} onChange={e => setFee(k, e.target.value)} /></div>
            {bad && <p id={`${id}-${k}-err`} className="text-destructive">Enter rupees and paisa, 0 or more.</p>}</div>; })}
      </div>
    </section>

    <div className="rounded-md border bg-muted/40 px-3 py-2 text-sm tabular-nums" aria-live="polite">
      VAT payable {rs(d.summary.payable)}{feeSum > 0 ? <> + late fee, interest and penalty {rs(feeSum)}</> : null} = <span className="font-semibold">{rs(total)} to pay</span>
    </div>
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
      <div className="space-y-1"><Label htmlFor={`${id}-paid`}>Amount paid</Label>
        <div className="flex items-center gap-2"><span className="text-muted-foreground">Rs</span>
          <Input id={`${id}-paid`} inputMode="decimal" value={fl.amountPaid} aria-invalid={paidWrong} aria-describedby={paidWrong ? `${id}-paid-err` : undefined} onChange={e => { setPaidTyped(true); set({ amountPaid: e.target.value }); }} /></div>
        {paidWrong && fl.amountPaid !== "" && <p id={`${id}-paid-err`} className="text-destructive">It must be {rs(total)}, the total above (IRD asks for the exact amount).</p>}</div>
      {d.paidFromChoices && <div className="space-y-1"><Label htmlFor={`${id}-pf`}>Paid from</Label>
        <select id={`${id}-pf`} className={`${SELECT} w-full`} value={fl.paidFrom} aria-describedby={`${id}-pf-h`} onChange={e => set({ paidFrom: e.target.value })}>
          <option value="">{total > 0 ? "Choose the account" : "Nothing was paid"}</option>
          {Object.entries(d.paidFromChoices as Record<string, string>).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select>
        <p id={`${id}-pf-h`} className={needsFrom ? "text-destructive" : "text-muted-foreground"}>{needsFrom ? "Choose the account: Sulimha's books have started." : "Kept for when Sulimha's books post; nothing posts now."}</p></div>}
      <div className="space-y-1"><Label htmlFor={`${id}-from`}>{d.paidFromChoices ? "Paid-from note (optional)" : "Paid from (for the books later)"}</Label>
        <Input id={`${id}-from`} maxLength={120} placeholder="e.g. cheque number" value={fl.paidFromNote} onChange={e => set({ paidFromNote: e.target.value })} /></div>
      <div className="space-y-1"><Label htmlFor={`${id}-note`}>Note (optional)</Label><Input id={`${id}-note`} maxLength={300} value={fl.note} onChange={e => set({ note: e.target.value })} /></div>
    </div>
  </>;
}

// "Correct this record": IRD has the right return, but the day, number, fees or payment were typed wrong here
function CorrectDialog({ d, onClose, onDone }: { d: any; onClose: () => void; onDone: () => void }) {
  const { toast } = useToast();
  const [fl, setFl] = useState<Form>(() => formOf(d.record)), [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  const same = JSON.stringify(fl) === JSON.stringify(formOf(d.record));
  const why = useFiling(fl, d).why ?? (same ? "Change what was typed wrong first." : !reason.trim() ? "Say why it is corrected." : null);
  const save = async () => {
    setBusy(true); setErr(null);
    try { await call(`/hotel/books/vat-return/filings/${d.record.id}/correct`, "POST", { ...body(fl), reason }); toast({ title: `The record of ${d.label} is corrected` }); onDone(); }
    catch (e: any) { setErr(e.error ?? "Not saved. Try again."); }
    finally { setBusy(false); }
  };
  return <Dialog open onOpenChange={o => { if (!o) onClose(); }}>
    <DialogContent className="sm:max-w-2xl">
      <DialogHeader><DialogTitle>Correct the record of {d.label}</DialogTitle>
        <DialogDescription>For a day, number, fee or payment typed wrong here. The VAT figures stay as filed. The old record stays in the history. It does not change anything on IRD&apos;s portal.</DialogDescription></DialogHeader>
      <FilingFields id="vc" d={d} fl={fl} setFl={setFl} />
      <div className="space-y-1"><Label htmlFor="vc-why">Reason for the correction</Label><Input id="vc-why" maxLength={300} placeholder="e.g. acknowledgement number mistyped" value={reason} onChange={e => setReason(e.target.value)} /></div>
      {err && <p role="alert" className="text-sm text-destructive">{err}</p>}
      <DialogFooter className="items-center">
        <Why text={why} className="sm:mr-auto" />
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button disabled={!!why || busy} onClick={save}>{busy ? "Saving..." : "Save corrected record"}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

// The list of months: the first thing on the page
function Periods({ list, sel, onOpen }: { list: any[]; sel: { y: number; m: number } | null; onOpen: (y: number, m: number) => void }) {
  const years = [...new Map(list.map(p => [p.fy, p.fyLabel])).entries()] as [number, string][];
  const [fy, setFy] = useState<number>(years[0]?.[0]);
  const rows = list.filter(p => p.fy === fy);
  return <section aria-labelledby="vr-periods" className="space-y-2">
    <div className="flex flex-wrap items-end gap-2">
      <h3 id="vr-periods" className="font-medium text-sm self-center mr-2">Months</h3>
      <div className="space-y-1"><Label htmlFor="vr-fy">Fiscal year</Label>
        <select id="vr-fy" className={`${SELECT} block`} value={fy} onChange={e => setFy(Number(e.target.value))}>{years.map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select></div>
      <div className="ml-auto space-y-1"><p className="text-sm text-muted-foreground">Filing register</p><DownloadButtons path={`/reports/export/sulimha-vat-filings?fy=${fy}`} /></div>
    </div>
    <div className="overflow-x-auto rounded-md border" tabIndex={0} role="region" aria-labelledby="vr-periods"><table className="w-full text-sm">
      <thead className="bg-muted/40 text-xs text-muted-foreground text-left"><tr>{["Month", "Status", "VAT payable", "Credit", "Due", "Filed on", "Acknowledgement", "Paid"].map(h => <th key={h} scope="col" className={`px-3 py-1.5 ${["VAT payable", "Credit", "Paid"].includes(h) ? "text-right" : ""}`}>{h}</th>)}</tr></thead>
      <tbody>{rows.map(p => { const on = sel?.y === p.year && sel?.m === p.month, f = p.filing;
        return <tr key={`${p.year}-${p.month}`} className={`border-t ${on ? "bg-muted/60" : ""}`}>
          <td className="px-3 py-1"><Button variant="outline" size="sm" className="whitespace-nowrap" aria-pressed={on} onClick={() => onOpen(p.year, p.month)}>{p.label}</Button></td>
          <td className="px-3 py-1.5"><span className={`inline-block whitespace-nowrap rounded-md border px-2 py-0.5 ${STATUS[p.status]}`}>{p.statusWords}</span>
            {p.voided.length > 0 && <span className="block text-muted-foreground">{p.voided.length} voided</span>}</td>
          <td className="px-3 py-1.5 text-right tabular-nums whitespace-nowrap">{rs(p.payable)}</td>
          <td className="px-3 py-1.5 text-right tabular-nums whitespace-nowrap">{rs(p.carryOut)}</td>
          <td className="px-3 py-1.5 whitespace-nowrap">{p.dueBs}{p.daysLate > 0 && <span className="block">{lateText(p.daysLate)}</span>}</td>
          <td className="px-3 py-1.5 whitespace-nowrap">{f?.dayBs ?? "–"}</td><td className="px-3 py-1.5">{f?.ackNo ?? "–"}</td>
          <td className="px-3 py-1.5 text-right tabular-nums whitespace-nowrap">{f ? rs(f.paid) : "–"}</td></tr>; })}</tbody>
    </table></div>
  </section>;
}

export function SulimhaVatReturn() {
  const { toast } = useToast();
  const [periods, setPeriods] = useState<any[] | null>(null), [listErr, setListErr] = useState(false);
  const [sel, setSel] = useState<{ y: number; m: number } | null>(null);
  const [d, setD] = useState<any>(null), [err, setErr] = useState<string | null>(null);
  const [fl, setFl] = useState(EMPTY), [formNo, setFormNo] = useState(0); // a new form after each load
  const [tickDay, setTickDay] = useState(nepalToday());
  const [correcting, setCorrecting] = useState(false), [busy, setBusy] = useState(false);
  const month = useRef<HTMLDivElement>(null), want = useRef("");
  const loadList = useCallback(() => call("/hotel/books/vat-return/periods").then(x => {
    setPeriods(x.periods); setListErr(false);
    // the oldest ended month not filed; when all are filed, the newest filed one
    const open = [...x.periods].reverse().find((p: any) => p.status !== "filed" && p.status !== "not_ended") ?? x.periods.find((p: any) => p.status === "filed") ?? x.periods[0];
    setSel(s => s ?? (open ? { y: open.year, m: open.month } : null));
  }).catch(() => { // the list failed (or the API is from before 080): last month still opens
    const now = bsParts(nepalToday());
    setListErr(true); setSel(s => s ?? (now.month === 1 ? { y: now.year - 1, m: 12 } : { y: now.year, m: now.month - 1 }));
  }), []);
  useEffect(() => { loadList(); }, [loadList]);
  const load = useCallback(() => {
    if (!sel) return;
    const key = want.current = `${sel.y}-${sel.m}`; // an answer for a month left meanwhile is dropped
    return call(`/hotel/books/vat-return?year=${sel.y}&month=${sel.m}`).then(x => { if (want.current !== key) return; setD(x); setErr(null); setFormNo(n => n + 1); setFl({ ...EMPTY, amountPaid: String(x.summary.payable) }); })
      .catch((e: any) => { if (want.current === key) { setD(null); setErr(e.error ?? "Could not load this month. Try again."); } });
  }, [sel]);
  useEffect(() => { load(); }, [load]);
  const reload = () => { load(); loadList(); };
  const open = (y: number, m: number) => { setSel({ y, m }); month.current?.scrollIntoView({ block: "start" }); month.current?.focus({ preventScroll: true }); };

  const { feeSum, total, why } = useFiling(fl, d);
  const file = async () => {
    const extra = feeSum > 0 ? ` It also records ${rs(feeSum)} of late fee, interest and penalty, apart from the VAT.` : "";
    if (!(await askConfirm({ title: `File Sulimha's VAT return for ${d.label}?`, body: `This records ${rs(total)} paid.${extra} After this the month is read-only: a bill dated in it is claimed in the next open month.`, confirm: "File VAT return", danger: true }))) return;
    setBusy(true);
    try { await call("/hotel/books/vat-return/file", "POST", { year: sel!.y, month: sel!.m, ...body(fl) }); toast({ title: `${d.label} filed` }); reload(); }
    catch (e: any) { toast({ title: "Not filed", description: e.error, variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const voidFiling = async () => {
    const reason = await askText({ title: `Void the filing of ${d.label}?`, body: `This opens ${d.label} again. The filing stays in the history as voided. It does not change anything on IRD's portal.`, label: "Reason", placeholder: "e.g. the wrong month was marked as filed", confirm: "Void this filing", danger: true, undoable: false });
    if (!reason) return;
    try { await call(`/hotel/books/vat-return/filings/${d.record.id}/void`, "POST", { reason }); toast({ title: `The filing of ${d.label} is voided; the month is open again` }); reload(); }
    catch (e: any) { toast({ title: "Not voided", description: e.error, variant: "destructive" }); }
  };
  const tick = async (item: string, label: string) => {
    try { await call("/hotel/books/vat-return/checklist", "POST", { year: sel!.y, month: sel!.m, item, doneOn: tickDay }); toast({ title: `Ticked: ${label}` }); load(); }
    catch (e: any) { toast({ title: "Not ticked", description: e.error, variant: "destructive" }); }
  };
  const S = d?.summary;

  return (
    <div className="space-y-3">
      <PageHelp><p>Sulimha Durbar&apos;s VAT return for one Nepali month: the VAT on its sales, less the VAT on its purchases, is what it pays IRD (or carries forward). Check the figures against the registers, tick the uploads, then file the month. A filed month takes no more bills. A day, number or payment typed wrong is put right with Correct this record.</p></PageHelp>
      {listErr && <LoadError onRetry={reload} text="Could not load the list of months. Try again." />}
      {periods && <Periods list={periods} sel={sel} onOpen={open} />}
      {!periods && !listErr && <p className="text-sm text-muted-foreground">Loading…</p>}
      <div ref={month} tabIndex={-1} className="flex flex-wrap items-center gap-2 scroll-mt-20 focus:outline-none">
        {sel && <h3 className="text-lg font-semibold">{BS_MONTHS[sel.m - 1]} {sel.y}</h3>}
        {d && sel && <div className="ml-auto"><DownloadButtons path={`/reports/export/sulimha-vat-return?month=${sel.y}-${String(sel.m).padStart(2, "0")}`} /></div>}
      </div>
      {err && <LoadError onRetry={() => load()} text={err} />}
      {d && <>
        {!d.filed && d.history?.length > 0 && <p role="status" className="rounded-md border border-amber-400 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900">Reopened: file it again. Its last filing was voided ({d.history[0].voidReason}).</p>}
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
        {d.totals && <Totals t={d.totals} filed={!!d.filed} />}
        {d.filed && d.record && !d.totals && <p className="text-sm text-muted-foreground">This month was filed before the totals by kind were kept with a filing.</p>}
        <div className="text-sm space-y-0.5">
          <p>Check, sales: Sales Book {rs(d.check.output.register)}, this return {rs(d.check.output.book)}: {d.check.output.agrees ? "agrees" : "differs"}.</p>
          <p>Check, purchases: Purchase Register {rs(d.check.input.register)}, this return {rs(d.check.input.book)}: {d.check.input.agrees ? "agrees" : "differs"}. <span className="text-muted-foreground">{d.check.input.note}</span></p>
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
          <FilingFields key={formNo} id="vr" d={d} fl={fl} setFl={setFl} />
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={!!why || busy} onClick={file}>{busy ? "Saving..." : `File ${d.label}`}</Button>
            <Why text={why} />
          </div>
          <p className="text-muted-foreground">Recording the filing posts nothing. After it the month is read-only: a bill dated in it is claimed in the next open month.</p>
        </CardContent></Card>}
        {d.filed && <div className="text-sm space-y-1">
          <p>Filed on {bsDay(d.filed.day)}, acknowledgement {d.filed.ackNo}, paid {rs(d.filed.paid)}. {d.changedAfterFiling ? "The figures have changed since filing; the return shows them as filed." : ""}</p>
          {d.filed.late && <div className="rounded-md border px-3 py-2 space-y-0.5">
            <p className="font-medium">Paid with the return (not VAT)</p>
            <p className="tabular-nums">VAT payable {rs(d.summary.payable)}, late fee {rs(d.filed.late.lateFee)}, interest {rs(d.filed.late.interest)}, penalty {rs(d.filed.late.penalty)}: paid {rs(d.filed.paid)}{d.due && daysAfter(d.due.day, d.filed.day, d.filed.late.datePaid ?? "") > 0 ? ` (${lateText(daysAfter(d.due.day, d.filed.day, d.filed.late.datePaid ?? ""))})` : ""}.</p>
            {(d.filed.late.datePaidBs || d.filed.late.paymentReference) && <p>{d.filed.late.datePaidBs ? `Paid on ${d.filed.late.datePaidBs}` : ""}{d.filed.late.datePaidBs && d.filed.late.paymentReference ? ", " : ""}{d.filed.late.paymentReference ? `reference ${d.filed.late.paymentReference}` : ""}.</p>}
            {d.filed.late.paidFromNote && <p>{d.record ? "Paid-from note" : "Paid from (for the books later)"}: {d.filed.late.paidFromNote}</p>}
            {d.filed.late.note && <p>Note: {d.filed.late.note}</p>}
          </div>}
          {d.record?.paidFromLabel && <p>Paid from: {d.record.paidFromLabel}</p>}
          {d.record && <div className="flex flex-wrap items-center gap-2 pt-1">
            {d.canCorrect && <Button variant="outline" onClick={() => setCorrecting(true)}>Correct this record</Button>}
            {d.canVoid && d.latestFiled && <Button variant="outline" className="text-destructive" onClick={voidFiling}>Void this filing</Button>}
            {d.canVoid && !d.latestFiled && <Why text="Only the latest filing can be voided: the months filed after it used its credit." />}
          </div>}
          <p className="text-muted-foreground">Figures wrong on IRD&apos;s portal too? Ask the accountant to put it right with IRD, and write what was corrected in the next month&apos;s filing note.</p>
        </div>}
        {d.history?.length > 0 && <section aria-labelledby="vr-hist" className="space-y-1 text-sm">
          <h3 id="vr-hist" className="font-medium">History</h3>
          <ul className="divide-y rounded-md border">{d.history.map((h: any) => <li key={h.id} className="px-3 py-2 space-y-0.5">
            <p className="font-medium">{h.corrected ? "Voided: the record was corrected" : "Voided"}, by {h.voidedBy} on {h.voidedOnBs}</p>
            <p>Reason: {h.voidReason}</p>
            <p className="tabular-nums text-muted-foreground">It was filed on {h.dayBs} by {h.filedBy}, acknowledgement {h.ackNo}, VAT payable {rs(h.payable)}{h.fees > 0 ? `, late fee, interest and penalty ${rs(h.fees)}` : ""}, paid {rs(h.paid)}{h.paidFromLabel ? ` from ${h.paidFromLabel}` : ""}.</p></li>)}</ul>
        </section>}
        {correcting && d.record && <CorrectDialog d={d} onClose={() => setCorrecting(false)} onDone={() => { setCorrecting(false); reload(); }} />}

        <Book title="Sales book" nums={[3, 4, 5]} empty="No sales this month." heads={["Date", "Invoice", "Buyer", "Taxable", "VAT", "Total"]}
          rows={d.sales.map((l: any) => [l.dayBs, `${l.billNo}${l.source === "paper" ? " (paper)" : ""}`, l.party, rs(l.taxable), rs(l.vat), rs(l.total)])} />
        <Book title="Purchase book" nums={[3, 4]} empty="No purchases claimed this month." heads={["Date", "Bill", "Supplier", "Total", "VAT claimed", ""]}
          rows={d.purchases.map((r: any) => [r.dayBs, r.billNo, r.supplierName, rs(r.total), rs(r.claimableVat), r.what])} />
      </>}
    </div>
  );
}

// What the month holds, by kind and VAT rate; frozen with a filing
function Totals({ t, filed }: { t: any; filed: boolean }) {
  const rows = (side: string, list: any[]) => list.map(x => [side, KIND[x.kind] ?? x.kind, x.kind === "exempt" ? "–" : `${x.rate}%`, rs(x.value), rs(x.vat)]);
  return <Book title={filed ? "Totals by kind and rate, as filed" : "Totals by kind and rate"} nums={[3, 4]} empty="" heads={["", "Kind", "VAT rate", "Value", "VAT"]} rows={[...rows("Sales", t.sales), ...rows("Purchases", t.purchases)]} />;
}

function Book({ title, heads, rows, empty, nums }: { title: string; heads: string[]; rows: string[][]; empty: string; nums: number[] }) {
  return <div className="space-y-1"><p className="font-medium text-sm">{title}</p>
    <div className="overflow-x-auto rounded-md border"><table className="w-full text-sm">
      <thead className="bg-muted/40 text-xs text-muted-foreground text-left"><tr>{heads.map((h, i) => <th key={i} className={`px-3 py-1.5 ${nums.includes(i) ? "text-right" : ""}`}>{h}</th>)}</tr></thead>
      <tbody>{rows.length ? rows.map((r, i) => <tr key={i} className="border-t">{r.map((c, j) => <td key={j} className={`px-3 py-1.5 ${nums.includes(j) ? "text-right tabular-nums" : ""}`}>{c}</td>)}</tr>)
        : <tr><td colSpan={heads.length} className="px-3 py-3 text-muted-foreground">{empty}</td></tr>}</tbody>
    </table></div></div>;
}

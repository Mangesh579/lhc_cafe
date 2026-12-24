// Step 6c: the school's reports (fees due with aging, fees collected with refunds apart, fees by batch). On the School
// page (the head barista views them) and on Reports; Excel and PDF for the admin and the accountant.
import { useState, useEffect } from "react";
import { dayCount } from "@/lib/bsDate";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { apiJson } from "@/lib/expenseApi";
import { amt, DownloadButtons } from "@/components/reports/common";
import { LoadError } from "@/components/ui/load-error";

const today = () => new Date(Date.now() + 345 * 60000).toISOString().slice(0, 10);
const monthAgo = () => new Date(Date.now() + 345 * 60000 - 30 * 86400000).toISOString().slice(0, 10);
const th = "px-3 py-1.5 text-left", thr = "px-3 py-1.5 text-right", td = "px-3 py-1.5", tdr = "px-3 py-1.5 text-right tabular-nums";
const SEL = "h-9 rounded-md border border-input bg-background px-2 text-sm";
const AGING: Record<string, string> = { notDue: "Not due", d30: "1-30 days", d60: "31-60 days", over60: "Over 60 days" };

function useReport(path: string | null) {
  const [r, setR] = useState<any>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    setR(null); setErr("");
    if (path) apiJson(path).then(setR).catch((e: any) => setErr(e?.error ?? "Could not load the report"));
  }, [path]);
  return { r, err, loading: !!path && !r && !err };
}
const Status = ({ err, loading }: { err: string; loading: boolean }) => <>{err && <p className="text-sm text-red-700">{err}</p>}{loading && <p className="text-sm text-muted-foreground">Loading…</p>}</>;
const Day = ({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) =>
  <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">{label}</span><Input type="date" className="h-9" value={value} onChange={e => e.target.value && onChange(e.target.value)} /></label>;

export function FeesDueTab({ downloads = true }: { downloads?: boolean }) {
  const [at, setAt] = useState(today());
  const { r, err, loading } = useReport(`/reports/fees-due?at=${at}`);
  return (
    <div className="space-y-3 mt-3">
      <div className="flex flex-wrap items-end justify-between gap-2"><Day label="As at" value={at} onChange={setAt} />{downloads && <DownloadButtons path={`/reports/export/fees-due?at=${at}`} />}</div>
      <Status err={err} loading={loading} />
      {r && <>
        <div className="flex flex-wrap gap-2 text-sm">{Object.entries(AGING).map(([k, l]) => <span key={k} className={`rounded border px-2 py-1 ${k !== "notDue" && r.buckets[k] > 0 ? "border-red-300 text-red-700" : ""}`}>{l}: <strong>{amt(r.buckets[k])}</strong></span>)}
          <span className="rounded border px-2 py-1">Owed: <strong>{amt(r.total)}</strong> · overdue <strong>{amt(r.overdue)}</strong></span></div>
        <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-sm min-w-[820px]"><thead className="text-xs text-muted-foreground bg-muted/40"><tr><th className={th}>Due</th><th className={th}>Invoice</th><th className={th}>Billed to</th><th className={th}>Course and batch</th><th className={thr}>Owed</th><th className={th}>Aging</th></tr></thead>
          <tbody className="divide-y">{r.list.length === 0 && <tr><td colSpan={6} className="px-3 py-3 text-sm text-muted-foreground">No instalment owed.</td></tr>}
            {r.list.map((l: any) => <tr key={`${l.feeInvoiceId}-${l.instalmentNo}`}><td className={td}>{l.dueDate}<span className="block text-xs text-muted-foreground">instalment {l.instalmentNo}</span></td><td className={`${td} text-xs`}>{l.invoice}</td>
              <td className={td}>{l.billedTo}{l.student && l.student !== l.billedTo && <span className="block text-xs text-muted-foreground">student {l.student}</span>}</td><td className={`${td} text-xs`}>{l.batch}</td>
              <td className={tdr}>{amt(l.owed)}</td><td className={`${td} ${l.bucket !== "notDue" ? "text-red-700" : ""}`}>{AGING[l.bucket]}{l.daysOverdue > 0 && <span className="block text-xs">{dayCount(l.daysOverdue)}</span>}</td></tr>)}</tbody></table></CardContent></Card>
      </>}
    </div>
  );
}

export function FeesCollectedTab({ downloads = true }: { downloads?: boolean }) {
  const [from, setFrom] = useState(monthAgo()), [to, setTo] = useState(today());
  const q = `from=${from}&to=${to}`;
  const { r, err, loading } = useReport(from <= to ? `/reports/fees-collected?${q}` : null);
  return (
    <div className="space-y-3 mt-3">
      <div className="flex flex-wrap items-end justify-between gap-2"><div className="flex gap-2"><Day label="From" value={from} onChange={setFrom} /><Day label="To" value={to} onChange={setTo} /></div>{downloads && <DownloadButtons path={from <= to ? `/reports/export/fees-collected?${q}` : null} />}</div>
      {from > to && <p className="text-sm text-red-700">The start is after the end.</p>}
      <Status err={err} loading={loading} />
      {r && <>
        <p className="text-sm">Fees received <strong>{amt(r.totals.fees)}</strong>{r.modes.map((m: any) => <span key={m.mode} className="text-muted-foreground"> · {m.mode} {amt(m.fees)}</span>)} · released by credit notes {amt(r.totals.released)} · refunded {amt(r.totals.refunds)}</p>
        <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-sm min-w-[760px]"><thead className="text-xs text-muted-foreground bg-muted/40"><tr><th className={th}>Date</th><th className={th}>Receipt</th><th className={th}>Customer</th><th className={th}>Mode</th><th className={th}>Invoices</th><th className={thr}>Fees</th><th className={thr}>Released</th></tr></thead>
          <tbody className="divide-y">{r.list.length === 0 && <tr><td colSpan={7} className="px-3 py-3 text-sm text-muted-foreground">No fee received in this period.</td></tr>}
            {r.list.map((l: any) => <tr key={l.receiptId}><td className={td}>{l.day}</td><td className={`${td} text-xs`}>{l.voucherNo}</td><td className={td}>{l.customer}</td><td className={td}>{l.mode}{l.bankAccount ? ` (${l.bankAccount})` : ""}</td><td className={`${td} text-xs`}>{l.invoices}</td><td className={tdr}>{amt(l.fees)}</td><td className={tdr}>{l.released ? amt(l.released) : ""}</td></tr>)}</tbody></table></CardContent></Card>
        <p className="text-xs font-semibold uppercase text-muted-foreground">Refunds</p>
        <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-sm min-w-[640px]"><thead className="text-xs text-muted-foreground bg-muted/40"><tr><th className={th}>Date</th><th className={th}>Voucher</th><th className={th}>Paid to</th><th className={th}>Paid</th><th className={th}>From receipt</th><th className={thr}>Amount</th></tr></thead>
          <tbody className="divide-y">{r.refunds.length === 0 && <tr><td colSpan={6} className="px-3 py-3 text-sm text-muted-foreground">No refund in this period.</td></tr>}
            {r.refunds.map((f: any) => <tr key={f.id}><td className={td}>{f.day}</td><td className={`${td} text-xs`}>{f.voucherNo}</td><td className={td}>{f.customer}<span className="block text-xs text-muted-foreground">{f.reason}</span></td><td className={td}>{f.paidVia === "drawer" ? `cash ${f.cvNo ?? ""}` : `${f.paidVia} ${f.bankAccount ?? ""}`}</td><td className={`${td} text-xs`}>{f.receiptNo}</td><td className={tdr}>{amt(f.amount)}</td></tr>)}</tbody></table></CardContent></Card>
      </>}
    </div>
  );
}

export function BatchFeesTab({ downloads = true }: { downloads?: boolean }) {
  const [batches, setBatches] = useState<any[]>([]);
  const [batchId, setBatchId] = useState("");
  const [failed, setFailed] = useState(false), [again, setAgain] = useState(0);
  useEffect(() => { setFailed(false); apiJson("/school/batches").then((b: any[]) => { setBatches(b); if (b[0]) setBatchId(String(b[0].id)); }).catch(() => setFailed(true)); }, [again]);
  const { r, err, loading } = useReport(batchId ? `/reports/batch-fees?batchId=${batchId}` : null);
  const cols = ["fee", "discount", "credited", "paid", "owed", "earned"] as const;
  return (
    <div className="space-y-3 mt-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        {failed ? <LoadError onRetry={() => setAgain(n => n + 1)} /> : batches.length === 0
          ? <p className="text-sm text-muted-foreground">No batches yet. Add a course and a batch on the School page.</p>
          : <select aria-label="Batch" className={`${SEL} max-w-sm w-full`} value={batchId} onChange={e => setBatchId(e.target.value)}>{batches.map(b => <option key={b.id} value={b.id}>{b.course} · {b.name} ({b.startDate})</option>)}</select>}
        {downloads && <DownloadButtons path={batchId ? `/reports/export/batch-fees?batchId=${batchId}` : null} />}
      </div>
      <Status err={err} loading={loading} />
      {r && <>
        <p className="text-sm text-muted-foreground">{r.batch.startDate} to {r.batch.endDate} · {r.batch.status} · earned up to {r.lastEarningDay ?? "no earning day yet"}</p>
        <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-sm min-w-[780px]"><thead className="text-xs text-muted-foreground bg-muted/40"><tr><th className={th}>Student</th><th className={th}>Invoice</th>{cols.map(c => <th key={c} className={`${thr} capitalize`}>{c}</th>)}</tr></thead>
          <tbody className="divide-y">{r.list.length === 0 && <tr><td colSpan={8} className="px-3 py-3 text-sm text-muted-foreground">No admission on this batch.</td></tr>}
            {r.list.map((l: any) => <tr key={l.enrolmentId}><td className={td}>{l.student}<span className="block text-xs text-muted-foreground">{l.status}</span></td><td className={`${td} text-xs`}>{l.invoice ?? "void"}</td>{cols.map(c => <td key={c} className={tdr}>{amt(l[c])}</td>)}</tr>)}
            <tr className="font-semibold border-t-2"><td className={td} colSpan={2}>Total</td>{cols.map(c => <td key={c} className={tdr}>{amt(r.totals[c])}</td>)}</tr></tbody></table></CardContent></Card>
      </>}
    </div>
  );
}

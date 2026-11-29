// Step 6b: Advance course fees (2350) as at a day: each admission with the fee billed (before VAT), the days given, earned
// to date (up to the latest earning day: a BS month end or a batch end) and still to earn, with the check against 2350.
// On Reports (admin, accountant, with Excel and PDF) and on the School page (the head barista can view it).
// 6c: the fee credit notes (before VAT) are shown as credited; a withdrawn admission earns its days given.
import { useState, useEffect } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { apiJson } from "@/lib/expenseApi";
import { amt, DownloadButtons } from "@/components/reports/common";

const today = () => new Date(Date.now() + 345 * 60000).toISOString().slice(0, 10);
const th = "px-3 py-1.5 text-left", thr = "px-3 py-1.5 text-right", td = "px-3 py-1.5", tdr = "px-3 py-1.5 text-right tabular-nums";

export function AdvanceFeesTab({ initialAt, downloads = true }: { initialAt?: string; downloads?: boolean }) {
  const [at, setAt] = useState(initialAt || today());
  const [r, setR] = useState<any>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    setR(null); setErr("");
    apiJson(`/reports/advance-course-fees?at=${at}`).then(setR).catch((e: any) => setErr(e?.error ?? "Could not load the report"));
  }, [at]);
  return (
    <div className="space-y-3 mt-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">As at</span><Input type="date" className="h-9" value={at} onChange={e => e.target.value && setAt(e.target.value)} /></label>
        {downloads && <DownloadButtons path={`/reports/export/advance-course-fees?at=${at}`} />}
      </div>
      {err && <p className="text-sm text-red-700">{err}</p>}
      {!r && !err && <p className="text-sm text-muted-foreground">Loading…</p>}
      {r && <>
        <div className="space-y-1">
          <p className="text-sm"><strong>As at {r.atBs}</strong> <span className="text-muted-foreground">({r.at})</span> · earned up to {r.lastEarningDayBs ? `${r.lastEarningDayBs} (${r.lastEarningDay})` : "no earning day yet"}</p>
          <p className="text-xs text-muted-foreground">Fees are earned on each BS month end and each batch end (and on the day of an invoice made after its batch ended). Posted up to {r.posted?.postedUpTo ?? "no day yet"}.</p>
          <p className={`text-xs ${r.check.agrees ? "text-emerald-700" : "text-amber-700"}`}>{r.check.agrees ? `Check: 2350 in the ledger (${amt(r.check.ledger)}) equals the fees still to earn.` : `Check: 2350 in the ledger is ${amt(r.check.ledger)}, the fees still to earn ${amt(r.check.expected)}. ${r.check.note}.`}</p>
        </div>
        <Card><CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-sm min-w-[860px]"><thead className="text-xs text-muted-foreground bg-muted/40"><tr><th className={th}>Invoice</th><th className={th}>Student</th><th className={th}>Course and batch</th><th className={th}>Dates</th><th className={thr}>Days given</th><th className={thr}>Billed</th><th className={thr}>Credited</th><th className={thr}>Earned</th><th className={thr}>Still to earn</th></tr></thead>
            <tbody className="divide-y">
              {r.list.length === 0 && <tr><td colSpan={9} className="px-3 py-3 text-xs text-muted-foreground">No course fee billed yet.</td></tr>}
              {r.list.map((l: any) => <tr key={l.invoiceId}><td className={td}>{l.invoiceNo}</td><td className={td}>{l.student}</td><td className={td}>{l.course}<span className="block text-xs text-muted-foreground">{l.batch}</span></td>
                <td className={`${td} text-xs`}>{l.start} to {l.end}</td><td className={tdr}>{l.daysGiven}/{l.days}</td><td className={tdr}>{amt(l.billed)}</td><td className={tdr}>{l.credited ? amt(l.credited) : ""}</td><td className={tdr}>{amt(l.earned)}</td><td className={tdr}>{amt(l.toEarn)}</td></tr>)}
              <tr className="font-semibold border-t-2"><td className={td} colSpan={5}>Total</td><td className={tdr}>{amt(r.totals.billed)}</td><td className={tdr}>{amt(r.totals.credited ?? 0)}</td><td className={tdr}>{amt(r.totals.earned)}</td><td className={tdr}>{amt(r.totals.toEarn)}</td></tr>
            </tbody></table>
        </CardContent></Card>
      </>}
    </div>
  );
}

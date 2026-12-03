// Step 10 H2a: Sulimha Durbar's own registers (its own PAN, never mixed into LHC's Reports): the sales register (SD-, SD-TI-,
// SD-CN-), payments by mode, and deposits held. Each downloads as Excel and PDF under Sulimha's header. Admin and accountant.
import { useState, useEffect } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { apiJson } from "@/lib/expenseApi";
import { amt, DownloadButtons } from "@/components/reports/common";

const th = "px-3 py-1.5 text-left", thr = "px-3 py-1.5 text-right", td = "px-3 py-1.5", tdr = "px-3 py-1.5 text-right tabular-nums";
const today = () => new Date(Date.now() + 345 * 60000).toISOString().slice(0, 10);

// The data is kept with the address it came from: right after switching tabs, the old tab's data is never drawn with the
// new tab's table (fix 2026-12-03: "Payments by mode" drew the sales register's data, found no byMode list and blanked the page)
function useLoad(path: string | null) {
  const [got, setGot] = useState<{ path: string; data: any } | null>(null);
  const [err, setErr] = useState<{ path: string; text: string } | null>(null);
  useEffect(() => {
    if (!path) return;
    const t = setTimeout(() => apiJson(path).then(data => setGot({ path, data })).catch((e: any) => setErr({ path, text: e?.error ?? "Could not load the register" })), 250);
    return () => clearTimeout(t);
  }, [path]);
  return { r: got && got.path === path ? got.data : null, err: err && err.path === path ? err.text : "" };
}

export function HotelRegisters() {
  const [view, setView] = useState<"sales" | "payments" | "deposits">("sales");
  const [from, setFrom] = useState(today().slice(0, 8) + "01");
  const [to, setTo] = useState(today());
  const q = from && to && from <= to ? `from=${from}&to=${to}` : null;
  const api = view === "sales" ? "hotel-sales-register" : view === "payments" ? "hotel-payments" : "hotel-deposits";
  const { r, err } = useLoad(view === "deposits" ? "/reports/hotel-deposits" : q ? `/reports/${api}?${q}` : null);
  const exportPath = view === "deposits" ? "/reports/export/hotel-deposits" : q ? `/reports/export/${api}?${q}` : null;
  const tabs: [typeof view, string][] = [["sales", "Sales register"], ["payments", "Payments by mode"], ["deposits", "Deposits held"]];
  return (
    <div className="space-y-3 mt-3">
      <div className="flex flex-wrap gap-1.5" role="tablist">{tabs.map(([v, l]) => <button key={v} role="tab" aria-selected={view === v} onClick={() => setView(v)}
        className={`rounded-md border px-3 py-1.5 text-sm ${view === v ? "bg-primary text-primary-foreground border-primary" : "bg-background"}`}>{l}</button>)}</div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        {view !== "deposits" ? <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">From (AD)</span><Input type="date" className="h-9 w-40" value={from} max={to} onChange={e => setFrom(e.target.value)} /></label>
          <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">To (AD)</span><Input type="date" className="h-9 w-40" value={to} min={from} onChange={e => setTo(e.target.value)} /></label>
        </div> : <p className="text-sm text-muted-foreground">As at today.</p>}
        <DownloadButtons path={exportPath} />
      </div>
      {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
      {!r && !err && <p className="text-sm text-muted-foreground">Loading…</p>}
      {r && view === "sales" && <Card><CardContent className="p-0 overflow-x-auto">
        <table className="w-full text-sm min-w-[900px]"><thead className="text-xs text-muted-foreground bg-muted/40"><tr>
          <th className={th}>Date</th><th className={th}>Number</th><th className={th}>Buyer</th><th className={th}>PAN</th><th className={thr}>Total</th><th className={thr}>Non-taxable</th><th className={thr}>Taxable</th><th className={thr}>VAT</th><th className={th}>Type</th></tr></thead>
          <tbody className="divide-y">
            {r.lines.length === 0 && <tr><td colSpan={9} className="px-3 py-3 text-xs text-muted-foreground">No Sulimha invoice in these dates.</td></tr>}
            {r.lines.map((l: any, i: number) => <tr key={i}><td className={td}>{l.dayBs}<span className="block text-xs text-muted-foreground">{l.day}</span></td>
              <td className={`${td} font-medium`}>{l.billNo}{l.ref && <span className="block text-xs font-normal text-muted-foreground">{l.ref}</span>}</td><td className={td}>{l.party ?? "—"}</td><td className={td}>{l.pan ?? "—"}</td>
              <td className={tdr}>{amt(l.total)}</td><td className={tdr}>{amt(l.nonTaxable)}</td><td className={tdr}>{amt(l.taxable)}</td><td className={tdr}>{amt(l.vat)}</td><td className={`${td} text-xs`}>{l.status}</td></tr>)}
            <tr className="font-semibold border-t-2"><td className={td} colSpan={4}>Total</td><td className={tdr}>{amt(r.totals.total)}</td><td className={tdr}>{amt(r.totals.nonTaxable)}</td><td className={tdr}>{amt(r.totals.taxable)}</td><td className={tdr}>{amt(r.totals.vat)}</td><td /></tr>
          </tbody></table></CardContent></Card>}
      {r && view === "payments" && <Card><CardContent className="p-0 overflow-x-auto">
        <table className="w-full text-sm min-w-[820px]"><thead className="text-xs text-muted-foreground bg-muted/40"><tr>
          <th className={th}>Date</th><th className={th}>Receipt</th><th className={th}>Kind</th><th className={th}>Mode</th><th className={th}>Guest</th><th className={thr}>Amount</th><th className={th}>State / reason</th></tr></thead>
          <tbody className="divide-y">
            {r.lines.length === 0 && <tr><td colSpan={7} className="px-3 py-3 text-xs text-muted-foreground">No payment in these dates.</td></tr>}
            {r.lines.map((l: any, i: number) => <tr key={i} className={l.status ? "opacity-60" : ""}><td className={td}>{l.dayBs}<span className="block text-xs text-muted-foreground">{l.day}</span></td><td className={td}>{l.receiptNo ?? "—"}</td>
              <td className={td}>{l.kind}</td><td className={`${td} text-xs`}>{l.mode}</td><td className={td}>{l.guest} <span className="text-xs text-muted-foreground">#{l.reservationId}</span></td><td className={tdr}>{amt(l.amount)}</td><td className={`${td} text-xs`}>{l.status || l.note}</td></tr>)}
            {(r.byMode ?? []).map((m: any) => <tr key={m.mode} className="bg-muted/30"><td className={td} colSpan={3}>{m.platform ? "Owed by platform" : "Received, by mode"}</td><td className={`${td} text-xs`} colSpan={2}>{m.mode}</td><td className={tdr}>{amt(m.amount)}</td><td /></tr>)}
            <tr className="font-semibold border-t-2"><td className={td} colSpan={5}>Received by Sulimha <span className="font-normal text-xs text-muted-foreground">(receipts less refunds)</span></td><td className={tdr}>{amt(r.receivedTotal)}</td><td /></tr>
            <tr className="font-semibold"><td className={td} colSpan={5}>Owed by platforms <span className="font-normal text-xs text-muted-foreground">(OTA collect, agency credit: not money in hand)</span></td><td className={tdr}>{amt(r.platformTotal)}</td><td /></tr>
            {r.keptTotal ? <tr><td className={`${td} text-xs text-muted-foreground`} colSpan={5}>Deposits kept (listed above, in neither total)</td><td className={tdr}>{amt(r.keptTotal)}</td><td /></tr> : null}
          </tbody></table></CardContent></Card>}
      {r && view === "deposits" && <Card><CardContent className="p-0 overflow-x-auto">
        <table className="w-full text-sm min-w-[640px]"><thead className="text-xs text-muted-foreground bg-muted/40"><tr>
          <th className={th}>Booking</th><th className={th}>Guest</th><th className={th}>Room</th><th className={th}>Arrival</th><th className={th}>State</th><th className={thr}>Received</th><th className={thr}>Platform owes</th><th className={thr}>Invoiced</th><th className={thr}>Held</th></tr></thead>
          <tbody className="divide-y">
            {r.lines.length === 0 && <tr><td colSpan={9} className="px-3 py-3 text-xs text-muted-foreground">No deposit held.</td></tr>}
            {r.lines.map((l: any) => <tr key={l.reservationId}><td className={td}>#{l.reservationId}</td><td className={td}>{l.guest}</td><td className={td}>{l.room}</td><td className={td}>{l.arrival}</td><td className={`${td} text-xs`}>{l.status.replace(/_/g, " ")}</td>
              <td className={tdr}>{amt(l.paid)}</td><td className={tdr}>{amt(l.platform)}</td><td className={tdr}>{amt(l.invoiced)}</td><td className={tdr}>{amt(l.held)}</td></tr>)}
            <tr className="font-semibold border-t-2"><td className={td} colSpan={8}>Total held</td><td className={tdr}>{amt(r.total)}</td></tr>
          </tbody></table></CardContent></Card>}
      <p className="text-xs text-muted-foreground">Sulimha Durbar's own documents and money (its PAN), kept apart from LHC's registers. Nothing here is posted to a ledger yet: Sulimha's books start with H2b.</p>
    </div>
  );
}

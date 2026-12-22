// Step 10 H2a: Sulimha Durbar's own registers (its own PAN, never mixed into LHC's Reports): the sales register (SD-, SD-TI-,
// SD-CN-), payments by mode, and deposits held. Each downloads as Excel and PDF under Sulimha's header. Admin and accountant.
import { useState, useEffect } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { apiJson } from "@/lib/expenseApi";
import { amt, DownloadButtons } from "@/components/reports/common";
import { dayCount } from "@/lib/bsDate";
import { AuditTrail } from "@/components/hotel/SulimhaAccounts";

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

// Build 5 Part D: an IRD officer's read-only login (ird) sees the Sales register, the Master bill, Corrected and cancelled and
// Sulimha's audit trail (the same one as Hotel > Accounts), with their downloads; nothing else
export function HotelRegisters({ ird = false }: { ird?: boolean }) {
  const [view, setView] = useState<"sales" | "master-bill" | "corrections" | "payments" | "deposits" | "receivables" | "commissions" | "audit">("sales");
  const [fy, setFy] = useState("");
  const [from, setFrom] = useState(today().slice(0, 8) + "01");
  const [to, setTo] = useState(today());
  const q = from && to && from <= to ? `from=${from}&to=${to}${view === "master-bill" && fy ? `&fy=${encodeURIComponent(fy)}` : ""}` : null;
  const api = view === "sales" ? "hotel-sales-register" : view === "payments" ? "hotel-payments" : `hotel-${view}`;
  const asAt = view === "deposits" || view === "receivables" || view === "commissions"; // as at today, no dates
  const { r, err } = useLoad(view === "audit" ? null : asAt ? `/reports/${api}` : q ? `/reports/${api}?${q}` : null);
  const exportPath = asAt ? `/reports/export/${api}` : q ? `/reports/export/${api}?${q}` : null;
  const tabs: [typeof view, string][] = [["sales", "Sales register"], ["master-bill", "Master bill (IRD)"], ["corrections", "Corrected and cancelled"], ["payments", "Payments by mode"], ["deposits", "Deposits held"], ["receivables", "Platform receivables"], ["commissions", "Commission register"]];
  if (ird) tabs.splice(0, tabs.length, ["sales", "Sales register"], ["master-bill", "Master bill (IRD)"], ["corrections", "Corrected and cancelled"], ["audit", "Audit trail"]);
  return (
    <div className="space-y-3 mt-3">
      <div className="flex flex-wrap gap-1.5" role="tablist">{tabs.map(([v, l]) => <button key={v} role="tab" aria-selected={view === v} onClick={() => setView(v)}
        className={`rounded-md border px-3 py-1.5 text-sm ${view === v ? "bg-primary text-primary-foreground border-primary" : "bg-background"}`}>{l}</button>)}</div>
      {view === "audit" ? <AuditTrail /> : <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        {!asAt ? <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">From (AD)</span><Input type="date" className="h-9 w-40" value={from} max={to} onChange={e => setFrom(e.target.value)} /></label>
          <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">To (AD)</span><Input type="date" className="h-9 w-40" value={to} min={from} onChange={e => setTo(e.target.value)} /></label>
          {view === "master-bill" && <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Fiscal year</span>
            <select className="h-9 w-32 rounded-md border bg-background px-2 text-sm" value={fy} onChange={e => setFy(e.target.value)}>
              <option value="">All</option>{(r?.years ?? []).map((y: string) => <option key={y} value={y}>{y}</option>)}</select></label>}
        </div> : <p className="text-sm text-muted-foreground">As at today.</p>}
        <DownloadButtons path={exportPath} />
      </div>
      {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
      {!r && !err && <p className="text-sm text-muted-foreground">Loading…</p>}
      {r && view === "sales" && <Card><CardContent className="p-0 overflow-x-auto">
        <table className="w-full text-sm min-w-[900px]"><thead className="text-xs text-muted-foreground bg-muted/40"><tr>
          <th className={th}>Date</th><th className={th}>Number</th><th className={th}>Buyer</th><th className={th}>PAN</th><th className={thr}>Total</th><th className={thr}>Non-taxable</th><th className={thr}>Taxable</th><th className={thr}>VAT</th><th className={th}>Type</th></tr></thead>
          <tbody className="divide-y">
            {r.lines.length === 0 && <tr><td colSpan={9} className="px-3 py-3 text-xs text-muted-foreground">No Sulimha invoice in these dates. Try other dates above.</td></tr>}
            {r.lines.map((l: any, i: number) => <tr key={i}><td className={td}>{l.dayBs}<span className="block text-xs text-muted-foreground">{l.day}</span></td>
              <td className={`${td} font-medium`}>{l.billNo}{l.ref && <span className="block text-xs font-normal text-muted-foreground">{l.ref}</span>}</td><td className={td}>{l.party ?? "—"}</td><td className={td}>{l.pan ?? "—"}</td>
              <td className={tdr}>{amt(l.total)}</td><td className={tdr}>{amt(l.nonTaxable)}</td><td className={tdr}>{amt(l.taxable)}</td><td className={tdr}>{amt(l.vat)}</td><td className={`${td} text-xs`}>{l.status}</td></tr>)}
            <tr className="font-semibold border-t-2"><td className={td} colSpan={4}>Total</td><td className={tdr}>{amt(r.totals.total)}</td><td className={tdr}>{amt(r.totals.nonTaxable)}</td><td className={tdr}>{amt(r.totals.taxable)}</td><td className={tdr}>{amt(r.totals.vat)}</td><td /></tr>
          </tbody></table></CardContent></Card>}
      {r && view === "master-bill" && <MasterBill r={r} />}
      {r && view === "corrections" && <Card><CardContent className="p-0 overflow-x-auto">
        <table className="w-full text-sm min-w-[760px]"><thead className="text-xs text-muted-foreground bg-muted/40"><tr>
          <th className={th}>When</th><th className={th}>Who</th><th className={th}>What</th><th className={th}>Document</th><th className={th}>Why / detail</th></tr></thead>
          <tbody className="divide-y">
            {r.lines.length === 0 && <tr><td colSpan={5} className="px-3 py-3 text-xs text-muted-foreground">No credit note, void, rename or channel change in these dates.</td></tr>}
            {r.lines.map((l: any, i: number) => <tr key={i}><td className={`${td} whitespace-nowrap`}>{l.dayBs}<span className="block text-xs text-muted-foreground">{l.day} {l.time}</span></td>
              <td className={td}>{l.user ?? "—"}</td><td className={td}>{l.action}</td><td className={td}>{l.document ?? ""}</td><td className={`${td} text-xs break-words max-w-[26rem]`}>{l.detail ?? ""}</td></tr>)}
          </tbody></table></CardContent></Card>}
      {r && view === "payments" && <Card><CardContent className="p-0 overflow-x-auto">
        <table className="w-full text-sm min-w-[820px]"><thead className="text-xs text-muted-foreground bg-muted/40"><tr>
          <th className={th}>Date</th><th className={th}>Receipt</th><th className={th}>Kind</th><th className={th}>Mode</th><th className={th}>Guest</th><th className={thr}>Amount</th><th className={th}>State / reason</th></tr></thead>
          <tbody className="divide-y">
            {r.lines.length === 0 && <tr><td colSpan={7} className="px-3 py-3 text-xs text-muted-foreground">No payment in these dates. Try other dates above.</td></tr>}
            {r.lines.map((l: any, i: number) => <tr key={i} className={l.status ? "opacity-60" : ""}><td className={td}>{l.dayBs}<span className="block text-xs text-muted-foreground">{l.day}</span></td><td className={td}>{l.receiptNo ?? "—"}</td>
              <td className={td}>{l.kind}</td><td className={`${td} text-xs`}>{l.mode}</td><td className={td}>{l.guest} {l.reservationId ? <span className="text-xs text-muted-foreground">#{l.reservationId}</span> : null}</td><td className={tdr}>{amt(l.amount)}</td><td className={`${td} text-xs`}>{l.status || l.note}</td></tr>)}
            {(r.byMode ?? []).map((m: any) => <tr key={m.mode} className="bg-muted/30"><td className={td} colSpan={3}>{m.platform ? "Owed by platform" : "Received, by mode"}</td><td className={`${td} text-xs`} colSpan={2}>{m.mode}</td><td className={tdr}>{amt(m.amount)}</td><td /></tr>)}
            <tr className="font-semibold border-t-2"><td className={td} colSpan={5}>Received by Sulimha <span className="font-normal text-xs text-muted-foreground">(receipts less refunds)</span></td><td className={tdr}>{amt(r.receivedTotal)}</td><td /></tr>
            <tr className="font-semibold"><td className={td} colSpan={5}>Owed by platforms <span className="font-normal text-xs text-muted-foreground">(OTA collect, agency credit: not money in hand)</span></td><td className={tdr}>{amt(r.platformTotal)}</td><td /></tr>
            {r.commissionPaidTotal ? <tr><td className={`${td} text-xs text-muted-foreground`} colSpan={5}>Commission paid to platforms (listed above, in neither total)</td><td className={tdr}>{amt(-r.commissionPaidTotal)}</td><td /></tr> : null}
            {r.keptTotal ? <tr><td className={`${td} text-xs text-muted-foreground`} colSpan={5}>Deposits kept (listed above, in neither total)</td><td className={tdr}>{amt(r.keptTotal)}</td><td /></tr> : null}
          </tbody></table></CardContent></Card>}
      {r && view === "deposits" && <Card><CardContent className="p-0 overflow-x-auto">
        <table className="w-full text-sm min-w-[640px]"><thead className="text-xs text-muted-foreground bg-muted/40"><tr>
          <th className={th}>Booking</th><th className={th}>Guest</th><th className={th}>Room</th><th className={th}>Arrival</th><th className={th}>State</th><th className={thr}>Received</th><th className={thr}>Platform owes</th><th className={thr}>Invoiced</th><th className={thr}>Held</th></tr></thead>
          <tbody className="divide-y">
            {r.lines.length === 0 && <tr><td colSpan={9} className="px-3 py-3 text-xs text-muted-foreground">No deposit held. A deposit taken on a booking shows here until it is used or refunded.</td></tr>}
            {r.lines.map((l: any) => <tr key={l.reservationId}><td className={td}>#{l.reservationId}</td><td className={td}>{l.guest}</td><td className={td}>{l.room}</td><td className={td}>{l.arrival}</td><td className={`${td} text-xs`}>{l.status.replace(/_/g, " ")}</td>
              <td className={tdr}>{amt(l.paid)}</td><td className={tdr}>{amt(l.platform)}</td><td className={tdr}>{amt(l.invoiced)}</td><td className={tdr}>{amt(l.held)}</td></tr>)}
            <tr className="font-semibold border-t-2"><td className={td} colSpan={8}>Total held</td><td className={tdr}>{amt(r.total)}</td></tr>
          </tbody></table></CardContent></Card>}
      {r && view === "receivables" && <Card><CardContent className="p-0 overflow-x-auto">
        <table className="w-full text-sm min-w-[820px]"><thead className="text-xs text-muted-foreground bg-muted/40"><tr>
          <th className={th}>Platform / payer</th><th className={th}>Booking</th><th className={th}>Guest</th><th className={th}>Check-out</th><th className={th}>Due</th><th className={thr}>Owed at first</th><th className={thr}>Settled</th><th className={thr}>Still owed</th></tr></thead>
          <tbody className="divide-y">
            {r.lines.length === 0 && <tr><td colSpan={8} className="px-3 py-3 text-xs text-muted-foreground">Nothing is owed by a platform or a payer.</td></tr>}
            {r.lines.map((l: any) => <tr key={`${l.key}-${l.reservationId}`} className={l.daysOverdue > 0 ? "text-red-700 dark:text-red-400" : ""}><td className={td}>{l.payerName}</td><td className={td}>#{l.reservationId}{l.bookingRef ? ` ${l.bookingRef}` : ""}</td><td className={td}>{l.guest}</td>
              <td className={td}>{l.departureBs}<span className="block text-xs text-muted-foreground">{l.departure}</span></td><td className={td}>{l.dueBs}<span className="block text-xs">{l.dueDay}{l.daysOverdue > 0 ? ` · ${dayCount(l.daysOverdue)} late` : ""}</span></td>
              <td className={tdr}>{amt(l.deferred)}</td><td className={tdr}>{amt(l.settled)}</td><td className={tdr}>{amt(l.owed)}</td></tr>)}
            <tr className="font-semibold border-t-2"><td className={td} colSpan={7}>Total owed{r.overdue ? ` (overdue ${amt(r.overdue)})` : ""}</td><td className={tdr}>{amt(r.total)}</td></tr>
          </tbody></table></CardContent></Card>}
      {r && view === "commissions" && <Card><CardContent className="p-0 overflow-x-auto">
        <table className="w-full text-sm min-w-[820px]"><thead className="text-xs text-muted-foreground bg-muted/40"><tr>
          <th className={th}>Month</th><th className={th}>Platform</th><th className={th}>Booking</th><th className={th}>Guest</th><th className={th}>How</th><th className={th}>Due</th><th className={thr}>Commission</th><th className={th}>State</th></tr></thead>
          <tbody className="divide-y">
            {r.lines.length === 0 && <tr><td colSpan={8} className="px-3 py-3 text-xs text-muted-foreground">No commission lines. A line appears when an OTA or agency booking is invoiced.</td></tr>}
            {r.lines.map((l: any) => <tr key={l.id} className={l.status === "void" ? "opacity-60" : l.overdue ? "text-red-700 dark:text-red-400" : ""}><td className={td}>{l.month}</td><td className={td}>{l.channel}</td><td className={td}>#{l.reservationId}{l.bookingRef ? ` ${l.bookingRef}` : ""}</td><td className={td}>{l.guest}</td>
              <td className={`${td} text-xs`}>{l.mode === "deducted" ? "deducted from payout" : "billed separately"}</td><td className={td}>{l.dueBs}<span className="block text-xs text-muted-foreground">{l.dueDay}</span></td><td className={tdr}>{amt(l.amount)}</td>
              <td className={`${td} text-xs`}>{l.status === "paid" ? `paid ${l.paidBs ?? ""}` : l.status === "void" ? `void: ${l.voidReason ?? ""}` : l.overdue ? `${dayCount(l.daysOverdue)} overdue` : "open"}</td></tr>)}
            <tr className="font-semibold border-t-2"><td className={td} colSpan={6}>Open</td><td className={tdr}>{amt(r.totals.open)}</td><td /></tr>
            <tr className="font-semibold"><td className={td} colSpan={6}>Paid or deducted</td><td className={tdr}>{amt(r.totals.paid)}</td><td /></tr>
          </tbody></table></CardContent></Card>}
      </>}
      <p className="text-sm text-muted-foreground">Sulimha Durbar's own documents and money (its PAN), kept apart from LHC's registers. Nothing here is posted to a ledger yet: Sulimha's books start with H2b.</p>
    </div>
  );
}

// IRD Schedule 5 (Build 2 / B3): the master bill, with its 20 attribute names as headings (migration 054's view)
const MB = ["Fiscal Year", "Bill_no", "Customer_name", "Customer_Pan", "Bill_Date", "Amount", "Discount", "Taxable_Amount", "Tax_Amount", "Total_Amount", "Sync with IRD",
  "IS_Bill_Printed", "Is_bill_Active", "Printed_Time", "Entered_By", "Printed_by", "Is_realtime", "Payment_Method", "VAT_Refund_Amount", "Transaction Id"];
const MB_MONEY = new Set(["Amount", "Discount", "Taxable_Amount", "Tax_Amount", "Total_Amount", "VAT_Refund_Amount"]);
function MasterBill({ r }: { r: any }) {
  const cell = (l: any, c: string) => c === "Bill_Date" ? <>{l.billDateBs}<span className="block text-xs text-muted-foreground">{l.Bill_Date}</span></>
    : MB_MONEY.has(c) ? amt(l[c]) : typeof l[c] === "boolean" ? String(l[c]) : l[c] ?? "—";
  const total = (label: string, s: any) => <tr className="font-semibold border-t-2"><td className={td} colSpan={5}>{label}</td>
    {MB.slice(5).map(c => <td key={c} className={MB_MONEY.has(c) ? tdr : td}>{MB_MONEY.has(c) ? amt(s[c]) : ""}</td>)}<td className={td} colSpan={2} /></tr>;
  return <Card><CardContent className="p-0 overflow-x-auto">
    <table className="w-full text-sm min-w-[2200px]"><thead className="text-xs text-muted-foreground bg-muted/40"><tr>
      {MB.map(c => <th key={c} className={MB_MONEY.has(c) ? thr : th}>{c}</th>)}<th className={th}>Document</th><th className={th}>Against invoice</th></tr></thead>
      <tbody className="divide-y">
        {r.lines.length === 0 && <tr><td colSpan={22} className="px-3 py-3 text-xs text-muted-foreground">No Sulimha invoice or credit note in these dates.</td></tr>}
        {r.lines.map((l: any) => <tr key={l.Bill_no}>{MB.map(c => <td key={c} className={MB_MONEY.has(c) ? tdr : `${td} whitespace-nowrap`}>{cell(l, c)}</td>)}
          <td className={td}>{l.document}</td><td className={td}>{l.againstInvoice ?? ""}</td></tr>)}
        {total("Total bills", r.totals.bills)}
        {total("Total credit notes", r.totals.creditNotes)}
      </tbody></table>
    <p className="px-3 py-2 text-xs text-muted-foreground">Sync with IRD and Is_realtime: not sent (CBMS is not connected yet). VAT_Refund_Amount: 0 until Schedule 8. Transaction Id: the payment references entered.</p>
  </CardContent></Card>;
}

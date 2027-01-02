// IRD pack (2026-12-02): Reports > Sales register, Purchase register and Audit trail, for any range of days (they do not wait
// for the ledger: IRD asks for them from the first bill). Each downloads as Excel and PDF with a signature line.
import { useState, useEffect } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { apiJson } from "@/lib/expenseApi";
import { amt, DownloadButtons } from "@/components/reports/common";

const th = "px-3 py-1.5 text-left", thr = "px-3 py-1.5 text-right", td = "px-3 py-1.5", tdr = "px-3 py-1.5 text-right tabular-nums";
const today = () => new Date(Date.now() + 345 * 60000).toISOString().slice(0, 10);
const monthStart = () => today().slice(0, 8) + "01";

function useRange() {
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const picker = (
    <div className="flex flex-wrap items-end gap-3">
      <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">From (AD)</span><Input type="date" className="h-9 w-40" value={from} max={to} onChange={e => setFrom(e.target.value)} /></label>
      <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">To (AD)</span><Input type="date" className="h-9 w-40" value={to} min={from} onChange={e => setTo(e.target.value)} /></label>
    </div>
  );
  return { from, to, picker, ok: !!from && !!to && from <= to };
}

function useReport(path: string | null) {
  const [r, setR] = useState<any>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!path) return;
    setR(null); setErr("");
    const t = setTimeout(() => apiJson(path).then(setR).catch((e: any) => setErr(e?.error ?? "Could not load the report")), 250);
    return () => clearTimeout(t);
  }, [path]);
  return { r, err };
}

function Register({ kind }: { kind: "sales" | "purchase" }) {
  const range = useRange();
  const q = range.ok ? `from=${range.from}&to=${range.to}` : null;
  const { r, err } = useReport(q ? `/reports/${kind}-register?${q}` : null);
  const party = kind === "sales" ? "Buyer" : "Supplier";
  return (
    <div className="space-y-3 mt-3">
      <div className="flex flex-wrap items-end justify-between gap-3">{range.picker}<DownloadButtons path={q ? `/reports/export/${kind}-register?${q}` : null} /></div>
      {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
      {!r && !err && <p className="text-sm text-muted-foreground">Loading…</p>}
      {r && <>
        <p className="text-sm"><strong>{r.fromBs}</strong> to <strong>{r.toBs}</strong> · {r.count} document(s)</p>
        <Card><CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-sm min-w-[980px]"><thead className="text-xs text-muted-foreground bg-muted/40"><tr>
            <th className={th}>Date</th><th className={th}>Bill number</th><th className={th}>{party}</th><th className={th}>PAN</th>
            <th className={thr}>Total</th><th className={thr}>Non-taxable</th><th className={thr}>Taxable</th><th className={thr}>VAT</th><th className={th}>Type / state</th></tr></thead>
            <tbody className="divide-y">
              {r.lines.length === 0 && <tr><td colSpan={9} className="px-3 py-3 text-xs text-muted-foreground">No document in these dates.</td></tr>}
              {r.lines.map((l: any, i: number) => <tr key={i} className={l.total === 0 && /void|cancel/.test(l.status) ? "opacity-60" : ""}>
                <td className={td}>{l.dayBs}<span className="block text-xs text-muted-foreground">{l.day}</span></td>
                <td className={`${td} font-medium`}>{l.billNo}{l.ref && <span className="block text-xs font-normal text-muted-foreground">{l.ref}</span>}</td>
                <td className={td}>{l.party ?? "—"}</td><td className={td}>{l.pan ?? "—"}</td>
                <td className={tdr}>{amt(l.total)}</td><td className={tdr}>{amt(l.nonTaxable)}</td><td className={tdr}>{amt(l.taxable)}</td><td className={tdr}>{amt(l.vat)}</td>
                <td className={`${td} text-xs`}>{l.status}</td></tr>)}
              <tr className="font-semibold border-t-2"><td className={td} colSpan={4}>Total</td><td className={tdr}>{amt(r.totals.total)}</td><td className={tdr}>{amt(r.totals.nonTaxable)}</td><td className={tdr}>{amt(r.totals.taxable)}</td><td className={tdr}>{amt(r.totals.vat)}</td><td /></tr>
            </tbody></table>
        </CardContent></Card>
        <p className="text-sm text-muted-foreground">{kind === "sales"
          ? "Every invoice, tax invoice, abbreviated tax invoice, course fee invoice and credit note. A credit note is a negative line on its own date; a cancelled document stays with no amount. Sales without VAT are non-taxable."
          : "Purchase bills, debit notes (negative) and expenses with a supplier's bill. A PAN bill's amount is non-taxable; a VAT bill shows its taxable amount and VAT."}</p>
      </>}
    </div>
  );
}

export const SalesRegisterTab = () => <Register kind="sales" />;
export const PurchaseRegisterTab = () => <Register kind="purchase" />;

export function AuditTrailTab() {
  const range = useRange();
  const [user, setUser] = useState("");
  const q = range.ok ? `from=${range.from}&to=${range.to}${user.trim() ? `&user=${encodeURIComponent(user.trim())}` : ""}` : null;
  const { r, err } = useReport(q ? `/reports/audit-trail?${q}` : null);
  return (
    <div className="space-y-3 mt-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-3">{range.picker}
          <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">User (optional)</span><Input className="h-9 w-40" value={user} onChange={e => setUser(e.target.value)} placeholder="all users" /></label></div>
        <DownloadButtons path={q ? `/reports/export/audit-trail?${q}` : null} />
      </div>
      {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
      {!r && !err && <p className="text-sm text-muted-foreground">Loading…</p>}
      {r && <>
        <p className="text-sm"><strong>{r.fromBs}</strong> to <strong>{r.toBs}</strong> · {r.count} event(s), newest first{r.truncated ? ` (only the newest ${r.limit}: narrow the dates)` : ""}</p>
        <Card><CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-sm min-w-[900px]"><thead className="text-xs text-muted-foreground bg-muted/40"><tr>
            <th className={th}>When (Nepal time)</th><th className={th}>User</th><th className={th}>Action</th><th className={th}>Document</th><th className={th}>Detail</th></tr></thead>
            <tbody className="divide-y">
              {r.lines.length === 0 && <tr><td colSpan={5} className="px-3 py-3 text-xs text-muted-foreground">Nothing recorded in these dates.</td></tr>}
              {r.lines.map((l: any, i: number) => <tr key={i}>
                <td className={`${td} whitespace-nowrap`}>{l.dayBs} {l.time}<span className="block text-xs text-muted-foreground">{l.day}</span></td>
                <td className={td}>{l.user ?? "—"}</td><td className={td}>{l.action}</td><td className={`${td} font-medium`}>{l.document ?? "—"}</td>
                <td className={`${td} text-xs text-muted-foreground max-w-[360px] break-words`}>{l.detail ?? ""}</td></tr>)}
            </tbody></table>
        </CardContent></Card>
        <p className="text-sm text-muted-foreground">Logins, user changes, every bill issued, reprinted, corrected or cancelled, credit and debit notes, receipts, purchases, voids, reopened days and closed months. The logs are insert-only: no one can change or delete a line.</p>
      </>}
    </div>
  );
}

// item-discounts (docs/design/item-discounts.md): Reports > Discounts. Every discount given in the dates (taken-back ones
// too), who gave how much and why, and item sales with Gross, Discount and Net. Excel and PDF from the same function.
export function DiscountsTab() {
  const range = useRange();
  const q = range.ok ? `from=${range.from}&to=${range.to}` : null;
  const { r, err } = useReport(q ? `/reports/discounts?${q}` : null);
  const sums = (title: string, list: any[]) => (
    <Card><CardContent className="p-0 overflow-x-auto">
      <table className="w-full text-sm"><thead className="text-xs text-muted-foreground bg-muted/40"><tr><th className={th}>{title}</th><th className={thr}>Discounts</th><th className={thr}>Rupees</th></tr></thead>
        <tbody className="divide-y">
          {list.length === 0 && <tr><td colSpan={3} className="px-3 py-3 text-xs text-muted-foreground">No discounts on paid bills in these dates.</td></tr>}
          {list.map((x: any) => <tr key={x.name}><td className={td}>{x.name}</td><td className={tdr}>{x.count}</td><td className={tdr}>{amt(x.amount)}</td></tr>)}
        </tbody></table>
    </CardContent></Card>
  );
  return (
    <div className="space-y-3 mt-3">
      <div className="flex flex-wrap items-end justify-between gap-3">{range.picker}<DownloadButtons path={q ? `/reports/export/discounts?${q}` : null} /></div>
      {err && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{err}</p>}
      {!r && !err && <p className="text-sm text-muted-foreground">Loading…</p>}
      {r && <>
        <p className="text-sm"><strong>{r.fromBs}</strong> to <strong>{r.toBs}</strong> · {r.discounts.length} discount line(s) · on paid bills {amt(r.total)}</p>
        <h3 className="text-sm font-semibold">Discounts given</h3>
        <Card><CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-sm min-w-[980px]"><thead className="text-xs text-muted-foreground bg-muted/40"><tr>
            <th className={th}>When (Nepal time)</th><th className={th}>Bill</th><th className={th}>On</th><th className={th}>Kind</th><th className={thr}>Given</th><th className={thr}>Rupees</th><th className={th}>Reason</th><th className={th}>By</th><th className={th}>State</th></tr></thead>
            <tbody className="divide-y">
              {r.discounts.length === 0 && <tr><td colSpan={9} className="px-3 py-3 text-xs text-muted-foreground">No discount was given in these dates. Discounts are given at Active Orders &gt; Pay.</td></tr>}
              {r.discounts.map((d: any) => <tr key={d.id} className={d.amount < 0 || d.state === "taken off later" ? "text-muted-foreground" : ""}>
                <td className={`${td} whitespace-nowrap`}>{d.dayBs} {d.time}<span className="block text-xs text-muted-foreground">{d.day}</span></td>
                <td className={`${td} font-medium`}>{d.bill}</td><td className={td}>{d.item}</td><td className={td}>{d.kind}</td><td className={tdr}>{d.given}</td><td className={tdr}>{amt(d.amount)}</td>
                <td className={`${td} max-w-[260px] break-words`}>{d.reason}</td><td className={td}>{d.by}</td><td className={td}>{d.state}</td></tr>)}
            </tbody></table>
        </CardContent></Card>
        <div className="grid gap-3 md:grid-cols-2">{sums("By person", r.byPerson)}{sums("By reason", r.byReason)}</div>
        <h3 className="text-sm font-semibold">Item sales (paid bills, not complimentary)</h3>
        <Card><CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-sm min-w-[640px]"><thead className="text-xs text-muted-foreground bg-muted/40"><tr>
            <th className={th}>Item</th><th className={th}>Category</th><th className={thr}>Quantity</th><th className={thr}>Gross</th><th className={thr}>Discount</th><th className={thr}>Net</th></tr></thead>
            <tbody className="divide-y">
              {r.items.length === 0 && <tr><td colSpan={6} className="px-3 py-3 text-xs text-muted-foreground">No paid bill in these dates.</td></tr>}
              {r.items.map((i: any) => <tr key={i.item + i.category}><td className={td}>{i.item}{i.estimated ? " *" : ""}</td><td className={td}>{i.category}</td><td className={tdr}>{i.quantity}</td><td className={tdr}>{amt(i.gross)}</td><td className={tdr}>{amt(i.discount)}</td><td className={tdr}>{amt(i.net)}</td></tr>)}
              {r.items.length > 0 && <tr className="font-semibold"><td className={td} colSpan={2}>Total</td><td className={tdr}>{r.itemTotals.quantity}</td><td className={tdr}>{amt(r.itemTotals.gross)}</td><td className={tdr}>{amt(r.itemTotals.discount)}</td><td className={tdr}>{amt(r.itemTotals.net)}</td></tr>}
            </tbody></table>
        </CardContent></Card>
        <p className="text-sm text-muted-foreground">Net is before VAT. {r.estimatedLines > 0 ? `* ${r.estimatedLines} line(s) are from bills paid before item discounts: their discount is shared over the bill's items in proportion.` : ""}</p>
      </>}
    </div>
  );
}

// Migration 086: Reports > Payment method changes, by the day of the change. Excel and PDF from the same function.
export function PaymentMethodChangesTab() {
  const range = useRange();
  const q = range.ok ? `from=${range.from}&to=${range.to}` : null;
  const { r, err } = useReport(q ? `/reports/payment-method-changes?${q}` : null);
  return (
    <div className="space-y-3 mt-3">
      <div className="flex flex-wrap items-end justify-between gap-3">{range.picker}<DownloadButtons path={q ? `/reports/export/payment-method-changes?${q}` : null} /></div>
      {err && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{err}</p>}
      {!r && !err && <p className="text-sm text-muted-foreground">Loading…</p>}
      {r && <>
        <p className="text-sm"><strong>{r.fromBs}</strong> to <strong>{r.toBs}</strong> · {r.changes.length} change(s)</p>
        <Card><CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-sm min-w-[900px]"><thead className="text-xs text-muted-foreground bg-muted/40"><tr>
            <th className={th}>When (Nepal time)</th><th className={th}>Bill</th><th className={th}>From</th><th className={th}>To</th><th className={thr}>Rupees</th><th className={th}>Reason</th><th className={th}>By</th></tr></thead>
            <tbody className="divide-y">
              {r.changes.length === 0 && <tr><td colSpan={7} className="px-3 py-3 text-xs text-muted-foreground">No payment method was changed in these dates. It is changed in Order Log &gt; the bill &gt; Change payment method.</td></tr>}
              {r.changes.map((c: any) => <tr key={c.id}>
                <td className={`${td} whitespace-nowrap`}>{c.dayBs} {c.time}<span className="block text-xs text-muted-foreground">{c.day}</span></td>
                <td className={`${td} font-medium`}>{c.bill}{c.taxInvoice && <span className="block text-xs font-normal">tax invoice</span>}<span className="block text-xs font-normal text-muted-foreground">of {c.billDayBs}</span></td><td className={td}>{c.from}</td><td className={td}>{c.to}</td><td className={tdr}>{amt(c.amount)}</td>
                <td className={`${td} max-w-[260px] break-words`}>{c.reason}</td><td className={td}>{c.by}</td></tr>)}
            </tbody></table>
        </CardContent></Card>
        <p className="text-sm text-muted-foreground">Only the way the bill was paid changed, never its amount. The bill itself stays in the Order Log.</p>
      </>}
    </div>
  );
}

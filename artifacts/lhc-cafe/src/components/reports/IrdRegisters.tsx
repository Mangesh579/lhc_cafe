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
        <p className="text-xs text-muted-foreground">{kind === "sales"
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
        <p className="text-xs text-muted-foreground">Logins, user changes, every bill issued, reprinted, corrected or cancelled, credit and debit notes, receipts, purchases, voids, reopened days and closed months. The logs are insert-only: no one can change or delete a line.</p>
      </>}
    </div>
  );
}

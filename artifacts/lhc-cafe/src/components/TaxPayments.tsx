// Step 5b and 5f: the tax payment vouchers (TX) (Chart of Accounts > Tax payments). Admin and accountant only.
// A TDS deposit starts at what is still to deposit for the BS month. A VAT return (5f) is filed for a closed month, in
// order: the amount starts at the VAT payable (Rs 0 for a credit or nil month) and is never above it.
import { useState, useEffect, useCallback } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { newRequestId } from "@/lib/requestId";
import { useToast } from "@/hooks/use-toast";
import { apiJson } from "@/lib/expenseApi";
import { rs } from "@/lib/payments";
import { askConfirm, askText } from "@/components/ui/ask";
import { Why } from "@/components/ui/why";

const nepalToday = () => new Date(Date.now() + 345 * 60000).toISOString().slice(0, 10);
const key = (m: any) => `${m.year}-${String(m.month).padStart(2, "0")}`;

export function TaxPaymentsTab() {
  const { toast } = useToast();
  const [months, setMonths] = useState<any[]>([]);
  const [list, setList] = useState<any[]>([]);
  const [form, setForm] = useState<any>(null);
  const [hint, setHint] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const fail = (e: any) => toast({ title: "Not saved", description: e?.error, variant: "destructive" });
  const load = useCallback(async () => {
    try { setList(await apiJson("/tax-payments")); setMonths((await apiJson("/gl/months")).months ?? []); }
    catch (e: any) { toast({ title: "Could not load the tax payments", description: e?.error, variant: "destructive" }); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const pickMonth = async (month: string) => {
    setForm((f: any) => ({ ...f, month })); setHint(null);
    try {
      const vat = form?.kind === "vat_payment";
      const h = await apiJson(`/tax-payments/${vat ? "vat-suggest" : "suggest"}?month=${month}`); setHint(h);
      setForm((f: any) => ({ ...f, amount: String(vat ? h.payable : h.toDeposit) }));
    } catch (e: any) { fail(e); }
  };
  const save = async () => {
    setBusy(true);
    try {
      // 5f-fix: a VAT return is filed for its full payable (the server's figure), never a typed amount
      const p = await apiJson("/tax-payments", "POST", { ...form, amount: form.kind === "vat_payment" ? hint?.payable : form.amount === "" ? undefined : form.amount });
      toast({ title: `Tax payment ${p.voucherNo} recorded` }); setForm(null); setHint(null); load();
    } catch (e: any) { fail(e); } finally { setBusy(false); }
  };
  const voidIt = async (t: any) => {
    const reason = await askText({ title: `Void ${t.voucherNo}?`, body: "The tax payment is voided; it stays in the list as voided.", label: "Reason", confirm: "Void payment", cancel: "Keep payment", danger: true, undoable: false });
    if (!reason?.trim()) return;
    try { await apiJson(`/tax-payments/${t.id}/void`, "POST", { reason }); toast({ title: `${t.voucherNo} voided` }); load(); } catch (e: any) { fail(e); }
  };
  const label = (y: number, m: number) => months.find(x => x.year === y && x.month === m)?.label ?? `${y}-${String(m).padStart(2, "0")}`;
  const sel = "h-8 rounded-md border border-input bg-background px-2 text-sm w-full";
  return (
    <div className="space-y-3 mt-3">
      <Card><CardContent className="p-0 overflow-x-auto">
        <div className="flex items-center justify-between px-3 py-2 bg-muted/40"><p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">TDS deposits and VAT returns (voucher TX)</p>
          {!form && <div className="flex gap-2">
            <Button size="sm" variant="outline" className="h-7" onClick={() => setForm({ requestId: newRequestId(), kind: "tds_deposit", month: "", paymentDate: nepalToday(), bankAccount: "nabil", reference: "", amount: "", notes: "" })}>Record a TDS deposit</Button>
            <Button size="sm" variant="outline" className="h-7" onClick={() => setForm({ requestId: newRequestId(), kind: "vat_payment", month: "", paymentDate: nepalToday(), bankAccount: "nabil", reference: "", amount: "", notes: "" })}>File a VAT return</Button></div>}</div>
        {form && <div className="p-3 border-b grid sm:grid-cols-3 gap-2 items-end">
          <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">{form.kind === "vat_payment" ? "VAT return for the BS month *" : "TDS of the BS month *"}</span>
            <select className={sel} value={form.month} onChange={e => pickMonth(e.target.value)}><option value="">Choose…</option>{months.map(m => <option key={key(m)} value={key(m)}>{m.label}</option>)}</select></label>
          <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">{form.kind === "vat_payment" ? "Paid (or filed) on *" : "Deposited on *"}</span><Input className="h-8" type="date" value={form.paymentDate} onChange={e => setForm({ ...form, paymentDate: e.target.value })} /></label>
          <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Paid from *</span>
            <select className={sel} value={form.bankAccount} onChange={e => setForm({ ...form, bankAccount: e.target.value })}><option value="nabil">Nabil Bank</option><option value="hbl">HBL</option></select></label>
          <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">{form.kind === "vat_payment" ? "IRD return / payment reference" : "e-TDS / deposit reference"}</span><Input className="h-8" value={form.reference} onChange={e => setForm({ ...form, reference: e.target.value })} /></label>
          {form.kind === "vat_payment"
            ? <div className="text-xs space-y-0.5"><span className="block text-muted-foreground">VAT payable (paid in full)</span><p className="h-8 flex items-center font-semibold text-sm">{hint ? rs(Number(hint.payable)) : "—"}</p></div>
            : <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Amount (Rs.) *</span><Input className="h-8" type="number" min="0" step="0.01" value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} /></label>}
          <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Notes</span><Input className="h-8" value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} /></label>
          {hint && form.kind !== "vat_payment" && <p className="sm:col-span-3 text-sm text-muted-foreground">{hint.label}: withheld {rs(hint.withheld)}, deposited {rs(hint.deposited)}, still to deposit {rs(hint.toDeposit)}.</p>}
          {hint && form.kind === "vat_payment" && <div className="sm:col-span-3 text-xs space-y-0.5">
            <p>{hint.label}: output VAT {rs(hint.output)} − input VAT {rs(hint.input)} − credit brought forward {rs(hint.creditIn)} = {hint.payable > 0 ? <strong>VAT payable {rs(hint.payable)}</strong> : <strong>nothing payable; credit carried forward {rs(hint.carryOut)}</strong>}</p>
            <p className="text-muted-foreground">{hint.due?.text}</p>
            {hint.refusals?.map((x: string) => <p key={x} className="text-red-700">{x}</p>)}
          </div>}
          <div className="sm:col-span-3 flex gap-2"><Button size="sm" disabled={busy || !form.month || (form.kind === "vat_payment" && !hint?.canFile)} onClick={save}>{busy ? "Saving…" : form.kind === "vat_payment" ? "File the return" : "Save TDS deposit"}</Button><Button size="sm" variant="outline" onClick={() => { setForm(null); setHint(null); }}>Cancel</Button>
            <Why text={!busy && (!form.month ? "Choose the BS month first." : form.kind === "vat_payment" && !hint?.canFile && "This month cannot be filed yet (the reason is above).")} /></div>
        </div>}
        <table className="w-full text-sm min-w-[640px]"><thead className="text-xs text-muted-foreground"><tr><th className="px-3 py-1.5 text-left">Voucher</th><th className="px-3 py-1.5 text-left">For</th><th className="px-3 py-1.5 text-left">Date</th><th className="px-3 py-1.5 text-left">Bank</th><th className="px-3 py-1.5 text-left">Reference</th><th className="px-3 py-1.5 text-right">Amount</th><th /></tr></thead>
          <tbody className="divide-y">{list.length === 0 && <tr><td colSpan={7} className="px-3 py-3 text-sm text-muted-foreground">No tax payment yet. Each month's TDS deposit and VAT return is recorded here: Record a TDS deposit or File a VAT return adds the first one.</td></tr>}
            {list.map(t => (
              <tr key={t.id} className={t.status === "active" ? "" : "opacity-60"}><td className="px-3 py-1.5 font-medium">{t.voucherNo}{t.status !== "active" && <span className="block text-xs text-muted-foreground">void: {t.voidReason}</span>}</td>
                <td className="px-3 py-1.5">{t.kind === "vat_payment" ? "VAT return" : "TDS"} · {label(t.bsYear, t.bsMonth)}{t.kind === "vat_payment" && <span className="block text-xs text-muted-foreground">output {rs(Number(t.vatOutput))} · input {rs(Number(t.vatInput))}</span>}</td><td className="px-3 py-1.5">{String(t.paymentDate).slice(0, 10)}</td><td className="px-3 py-1.5">{t.bankAccount === "hbl" ? "HBL" : "Nabil"}</td>
                <td className="px-3 py-1.5 text-xs">{t.reference ?? "—"}</td><td className="px-3 py-1.5 text-right">{rs(Number(t.amount))}</td>
                <td className="px-3 py-1.5 text-right">{t.status === "active" && <Button size="sm" variant="ghost" className="h-7" onClick={() => voidIt(t)}>Void</Button>}</td></tr>))}</tbody></table>
      </CardContent></Card>
    </div>
  );
}

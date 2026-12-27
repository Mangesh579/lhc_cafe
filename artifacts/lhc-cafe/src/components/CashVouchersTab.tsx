// Build 13 A2 (owner, 2026-12-21, addendum 1): Purchases > "Without a bill": the month's cash vouchers (voucher, date, who, from
// whom, why, amount), the totals per month and per person, the accountant's "Reviewed" tick and date, the Excel download, and the
// admin's two warning amounts. A voucher is the café's own record, never a tax invoice.
import { askText } from "@/components/ui/ask";
import { useCallback, useEffect, useState } from "react";
import { StockLabel } from "@/components/StockChoice";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/auth";
import { apiJson, apiDownload } from "@/lib/expenseApi";
import { rs } from "@/lib/payments";
import { BS_MONTHS, bsParts, nepalToday } from "@/lib/bsDate";
import { printCashVoucherNoBill } from "@/lib/pettyCash";
import { Check } from "lucide-react";
import { useLocation } from "wouter";

const SELECT = "h-9 rounded-md border border-input bg-background px-2 text-sm";

export function CashVouchersTab() {
  const [, setLocation] = useLocation(); // bill-corrections: Open shows the voucher with its history, Correct and Add missing items
  const { toast } = useToast();
  const { user } = useAuth();
  const role = (user?.role as string | undefined) ?? "";
  const now = bsParts(nepalToday());
  const [ym, setYm] = useState({ year: now.year, month: now.month });
  const [d, setD] = useState<any>(null);
  const [limits, setLimits] = useState({ warnAmount: "", costLimit: "" });
  const load = useCallback(async () => {
    try { const r = await apiJson(`/cash-vouchers?year=${ym.year}&month=${ym.month}`); setD(r); setLimits({ warnAmount: String(r.settings.warnAmount), costLimit: String(r.settings.costLimit) }); }
    catch (e: any) { toast({ title: "Could not load", description: e?.error, variant: "destructive" }); }
  }, [ym]);
  useEffect(() => { load(); }, [load]);
  const act = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); toast({ title: ok }); load(); } catch (e: any) { toast({ title: "Not saved", description: e?.error, variant: "destructive" }); } };
  const review = async (v: any, reviewed: boolean) => {
    if (reviewed) { act(() => apiJson(`/cash-vouchers/${v.id}/review`, "POST", { reviewed: true }), `${v.voucherNo} reviewed`); return; }
    const reason = await askText({ title: `Take the review off ${v.voucherNo}?`, label: "Reason", confirm: "Take review off" });
    if (reason?.trim()) act(() => apiJson(`/cash-vouchers/${v.id}/review`, "POST", { reviewed: false, reason }), "Review taken off");
  };
  const voidIt = async (v: any) => {
    const reason = await askText({ title: `Void cash voucher ${v.voucherNo}?`, body: `${rs(v.amount)}. ${v.addsToStock === false ? "It was only recorded, so no stock moves" : "The stock comes back out"} and the drawer gets the money back.`, label: "Reason", confirm: "Void voucher", danger: true, undoable: false });
    if (reason?.trim()) act(() => apiJson(`/purchase-bills/${v.id}/void`, "POST", { reason }), `${v.voucherNo} voided`);
  };
  const years = [now.year - 1, now.year];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-1"><Label htmlFor="cvm-month">Month</Label>
          <select id="cvm-month" className={SELECT} value={ym.month} onChange={e => setYm({ ...ym, month: Number(e.target.value) })}>{BS_MONTHS.map((m: string, i: number) => <option key={m} value={i + 1}>{m}</option>)}</select></div>
        <div className="space-y-1"><Label htmlFor="cvm-year">Year</Label>
          <select id="cvm-year" className={SELECT} value={ym.year} onChange={e => setYm({ ...ym, year: Number(e.target.value) })}>{years.map(y => <option key={y} value={y}>{y}</option>)}</select></div>
        <Button variant="outline" onClick={() => apiDownload(`/cash-vouchers/export?year=${ym.year}&month=${ym.month}`, "PurchasesWithoutBill.xlsx").catch((e: any) => toast({ title: "Download failed", description: e?.error, variant: "destructive" }))}>Download Excel</Button>
      </div>
      <p className="text-sm text-muted-foreground">Cash vouchers are the café&apos;s own records of money paid from petty cash with no bill. They are not tax invoices and are not in the purchase register or the VAT return; the accountant decides how each is treated.</p>
      {d && <>
        <div className="flex flex-wrap gap-3 text-sm">
          <Card><CardContent className="p-3"><p className="text-xs text-muted-foreground">{d.month.label}</p><p className="text-lg font-bold tabular-nums">{rs(d.totals.total)}</p><p className="text-xs text-muted-foreground">{d.totals.count} vouchers · {d.totals.reviewed} reviewed</p></CardContent></Card>
          {/* Build 17: what this month's vouchers paid by Sulimha or the owner add up to (repaying them is a later build) */}
          {(d.totals.owedSulimha > 0 || d.totals.owedOwner > 0) && <Card><CardContent className="p-3 text-sm space-y-0.5">
            <p className="tabular-nums">Owed to Sulimha: <span className="font-semibold">{rs(d.totals.owedSulimha)}</span></p>
            <p className="tabular-nums">Owed to the owner: <span className="font-semibold">{rs(d.totals.owedOwner)}</span></p>
            <p className="text-sm text-muted-foreground">This month&apos;s vouchers they paid. Repaying them is not in the app yet.</p></CardContent></Card>}
          {d.totals.byPerson.map((p: any) => <Card key={p.person}><CardContent className="p-3"><p className="text-xs text-muted-foreground">{p.person}</p><p className="font-semibold tabular-nums">{rs(p.total)}</p><p className="text-xs text-muted-foreground">{p.count} vouchers</p></CardContent></Card>)}
        </div>
        <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-sm">
          <thead className="bg-muted/40 text-xs text-muted-foreground text-left"><tr><th className="px-3 py-2">Voucher</th><th className="px-2 py-2">Date</th><th className="px-2 py-2">Bought by</th><th className="px-2 py-2">From</th><th className="px-2 py-2">Why no bill</th><th className="px-2 py-2">Paid from</th><th className="px-2 py-2 text-right">Amount</th><th className="px-2 py-2">Reviewed by the accountant</th><th className="px-3 py-2" /></tr></thead>
          <tbody className="divide-y">
            {!d.vouchers.length && <tr><td colSpan={9} className="px-3 py-4 text-muted-foreground">No purchases without a bill in {d.month.label}.</td></tr>}
            {d.vouchers.map((v: any) => <tr key={v.id} className={v.status === "void" ? "opacity-60" : ""}>
              <td className="px-3 py-2 whitespace-nowrap"><span className="font-medium">{v.voucherNo}</span><div className="text-xs text-muted-foreground">{/* mixed-dept-bills: a voucher with kitchen and drinks lines names each line's department */}{v.items.map((i: any) => new Set(v.items.map((x: any) => x.department)).size > 1 ? `${i.name} (${i.department === "kitchen" ? "kitchen" : "drinks"})` : i.name).join(", ")}</div><div className="mt-1"><StockLabel addsToStock={v.addsToStock} items={v.items.length} /></div></td>
              <td className="px-2 py-2 whitespace-nowrap">{v.bsDay}</td>
              <td className="px-2 py-2">{v.boughtBy}</td>
              <td className="px-2 py-2">{v.from}</td>
              <td className="px-2 py-2">{[v.reasonLabel, v.reasonNote].filter(Boolean).join(": ")}{v.bigReason ? <div className="text-xs text-amber-800">Large amount: {v.bigReason}</div> : null}</td>
              <td className="px-2 py-2">{v.paidFromLabel}{v.bankAccount ? ` (${v.bankAccount === "nabil" ? "Nabil Bank" : "HBL"})` : ""}</td>
              <td className="px-2 py-2 text-right tabular-nums">{rs(v.amount)}{v.sameSellerDay ? <div className="text-xs text-amber-800 whitespace-nowrap">Same seller, same day: {rs(v.sameSellerDay)}</div> : null}</td>
              <td className="px-2 py-2">{v.status === "void" ? <span className="text-xs">Void: {v.voidReason}</span> : v.reviewedAt
                ? <span className="inline-flex items-center gap-1 text-emerald-700"><Check className="h-4 w-4" aria-hidden />{v.reviewedBy}, {new Date(v.reviewedAt).toLocaleDateString("en-GB", { timeZone: "Asia/Kathmandu", day: "numeric", month: "short" })}
                    {d.canReview && <button className="ml-1 text-xs underline text-muted-foreground" onClick={() => review(v, false)}>undo</button>}</span>
                : d.canReview ? <Button size="sm" variant="outline" onClick={() => review(v, true)}>Mark reviewed</Button> : <span className="text-xs text-muted-foreground">Not yet</span>}</td>
              <td className="px-3 py-2 text-right whitespace-nowrap">
                <Button size="sm" variant="ghost" onClick={() => setLocation(`/suppliers?bill=${v.id}`)}>Open</Button>
                <Button size="sm" variant="ghost" onClick={() => printCashVoucherNoBill({ voucherNo: v.voucherNo, date: v.bsDay, from: v.from, boughtBy: v.boughtBy, reason: [v.reasonLabel, v.reasonNote].filter(Boolean).join(": "), items: v.items, amount: v.amount, paidWords: v.paidWords })}>Print</Button>
                {v.status === "active" && ["admin", "accountant"].includes(role) && <Button size="sm" variant="ghost" className="text-destructive" onClick={() => voidIt(v)}>Void</Button>}
              </td>
            </tr>)}
          </tbody>
        </table></CardContent></Card>
        {role === "admin" && <Card><CardContent className="p-3 flex flex-wrap items-end gap-2 text-sm">
          <div className="space-y-1"><Label htmlFor="cv-warn">Warn and ask for a reason above (Rs)</Label><Input id="cv-warn" className="w-32" inputMode="decimal" value={limits.warnAmount} onChange={e => setLimits({ ...limits, warnAmount: e.target.value })} /></div>
          <div className="space-y-1"><Label htmlFor="cv-limit">Cash payment limit warning above (Rs)</Label><Input id="cv-limit" className="w-32" inputMode="decimal" value={limits.costLimit} onChange={e => setLimits({ ...limits, costLimit: e.target.value })} /></div>
          <Button variant="outline" onClick={() => act(() => apiJson("/cash-vouchers/settings", "PATCH", { warnAmount: Number(limits.warnAmount), costLimit: Number(limits.costLimit) }), "Limits saved")}>Save limits</Button>
          <p className="text-sm text-muted-foreground basis-full">Warnings only; nothing is blocked. The cash payment limit for income tax is for the accountant to confirm.</p>
        </CardContent></Card>}
      </>}
    </div>
  );
}

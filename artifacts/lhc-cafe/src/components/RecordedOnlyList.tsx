// Build 19 (owner, 2026-12-22): the admin's check on old bills (and cash vouchers) entered as "only record, stock was already
// counted" in the last 30 days: supplier, bill date, total and who entered it (GET /purchase-bills/recorded-only, admin only).
import { useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { apiJson } from "@/lib/expenseApi";
import { rs } from "@/lib/payments";

export function RecordedOnlyList({ onOpen }: { onOpen: (id: number) => void }) {
  const [rows, setRows] = useState<any[] | null>(null);
  useEffect(() => { apiJson("/purchase-bills/recorded-only").then(setRows).catch(() => setRows([])); }, []);
  return (
    <Card><CardContent className="p-4 space-y-2">
      <h2 className="font-semibold">Old bills recorded without stock (last 30 days)</h2>
      <p className="text-sm text-muted-foreground">Bills dated before the day they were entered, saved as "Only record this old bill (stock was already counted)": they changed what is owed, the costs and VAT, but not the stock. Only the admin sees this list.</p>
      {rows === null ? <p className="text-sm text-muted-foreground">Loading…</p>
        : rows.length === 0 ? <p className="text-sm text-muted-foreground">None in the last 30 days.</p>
        : <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead className="text-xs text-muted-foreground text-left"><tr><th className="py-1 pr-3">Supplier</th><th className="py-1 pr-3">Bill date</th><th className="py-1 pr-3 text-right">Total</th><th className="py-1 pr-3">Entered by</th><th className="py-1">Bill</th></tr></thead>
          <tbody className="divide-y">{rows.map(r => <tr key={r.id} className={r.status === "void" ? "opacity-50" : ""}>
            <td className="py-1.5 pr-3">{r.supplierName}</td><td className="py-1.5 pr-3 whitespace-nowrap">{r.billDate}</td>
            <td className="py-1.5 pr-3 text-right tabular-nums">{rs(r.total)}</td><td className="py-1.5 pr-3">{r.createdBy}</td>
            <td className="py-1.5">{r.kind === "cash_voucher" ? r.pjNumber : <button className="underline min-h-10" onClick={() => onOpen(r.id)}>{r.pjNumber}</button>}{r.status === "void" ? " (void)" : ""}</td>
          </tr>)}</tbody></table></div>}
    </CardContent></Card>
  );
}

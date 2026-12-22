// Build 17 parts 1 and 2 (owner's brief 2026-12-21; migration 070): Hotel > Accounts > Purchases. Sulimha's purchase bills
// (local or import), PAN bills and debit notes, typed in as printed, line by line in IRD's purchase book kinds; the Purchase
// Register (Excel and PDF) and the purchase book upload file (DRAFT). VAT books only: nothing posts to Sulimha's ledger.
// Adding: Add on Sulimha's accounts. Voiding: the admin and the accountant (locked).
import { Why } from "@/components/ui/why";
import { askText } from "@/components/ui/ask";
import { PageHelp } from "@/components/ui/page-help";
import { useCallback, useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { useAccess } from "@/lib/access";
import { bsDay, nepalToday, bsParts, BS_MONTHS } from "@/lib/bsDate";
import { DownloadButtons } from "@/components/reports/common";

const API_BASE = import.meta.env.VITE_API_BASE ?? "";
const SELECT = "h-9 rounded-md border border-input bg-background px-2 text-sm w-full";
const rs = (n: number) => `Rs. ${Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
async function call(path: string, method = "GET", body?: unknown) {
  const r = await fetch(`${API_BASE}/api${path}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw { status: r.status, ...(data ?? {}), error: data?.error ?? "Request failed" };
  return data;
}
export async function downloadFile(path: string, fallback: string) {
  const r = await fetch(`${API_BASE}/api${path}`, { headers: { Authorization: `Bearer ${localStorage.getItem("lhc_token")}` } });
  if (!r.ok) { const e = await r.json().catch(() => null); throw { error: e?.error ?? "The download failed" }; }
  const url = URL.createObjectURL(await r.blob());
  const a = document.createElement("a");
  a.href = url; a.download = r.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ?? fallback;
  document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
}
const monthStart = (d: string) => `${d.slice(0, 8)}01`;
export const KIND_LABEL: Record<string, string> = { goods: "Goods", services: "Services", capital: "Capital asset", exempt: "Exempt (no VAT)", non_claimable: "VAT not claimable" };
type Line = { description: string; quantity: string; unit: string; kind: string; amount: string; vat: string };
const blankLine: Line = { description: "", quantity: "", unit: "", kind: "goods", amount: "", vat: "" };
const blank = { kind: "bill", againstId: "", origin: "local", supplierName: "", supplierPan: "", billNo: "", customsNoticeNo: "", billDate: nepalToday(), note: "" };
const n = (v: string) => parseFloat(v) || 0;

export function SulimhaPurchases() {
  const { toast } = useToast();
  const canAdd = useAccess().can("hotel_books", "add");
  const [from, setFrom] = useState(monthStart(nepalToday())), [to, setTo] = useState(nepalToday());
  const [d, setD] = useState<any>(null);
  const [f, setF] = useState(blank);
  const [lines, setLines] = useState<Line[]>([{ ...blankLine }]);
  const [busy, setBusy] = useState(false);
  const now = bsParts(nepalToday());
  const [upY, setUpY] = useState(now.year), [upM, setUpM] = useState(now.month);
  const load = useCallback(() => call(`/hotel/books/purchases?from=${from}&to=${to}`).then(setD)
    .catch((e: any) => toast({ title: "Could not load", description: e.error, variant: "destructive" })), [from, to]);
  useEffect(() => { load(); }, [load]);
  const set = (patch: Partial<typeof blank>) => setF({ ...f, ...patch });
  const setLine = (i: number, patch: Partial<Line>) => setLines(lines.map((l, j) => j === i ? { ...l, ...patch, ...(patch.kind === "exempt" ? { vat: "" } : {}) } : l));
  const note = f.kind === "debit_note";
  const total = lines.reduce((t, l) => t + n(l.amount) + n(l.vat), 0);
  const bills = (d?.docs ?? []).filter((x: any) => x.kind === "bill" && x.status === "active");

  const save = async () => {
    setBusy(true);
    try {
      const body = { ...f, againstId: note ? Number(f.againstId) : null, supplierPan: f.supplierPan.trim() || null, customsNoticeNo: f.origin === "import" ? f.customsNoticeNo : null, note: f.note.trim() || null,
        lines: lines.map(l => ({ description: l.description, quantity: l.quantity ? n(l.quantity) : null, unit: l.unit.trim() || null, kind: l.kind, amount: n(l.amount), vat: n(l.vat) })) };
      const r = await call("/hotel/books/purchases", "POST", body);
      toast({ title: `${note ? "Debit note" : "Bill"} ${f.billNo} entered: claimed in ${r.claimMonth}${r.claimLate ? " (late: that month is filed)" : ""}`,
        description: [r.beforeLedgerStart, ...(r.warnings ?? [])].filter(Boolean).join(" ") || undefined });
      setF({ ...blank, billDate: f.billDate }); setLines([{ ...blankLine }]); load();
    } catch (e: any) { toast({ title: "Not saved", description: e.error, variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const voidIt = async (x: any) => {
    const reason = await askText({ title: `Void ${x.kind === "debit_note" ? "debit note" : "bill"} ${x.billNo}?`, body: `From ${x.supplierName}. It stays in the list; the void is a negative line in this month's purchase book.`, label: "Reason", confirm: `Void ${x.kind === "debit_note" ? "debit note" : "bill"}`, danger: true, undoable: false });
    if (!reason) return;
    try { await call(`/hotel/books/purchases/${x.id}/void`, "POST", { reason }); toast({ title: `Voided ${x.billNo}` }); load(); }
    catch (e: any) { toast({ title: "Not voided", description: e.error, variant: "destructive" }); }
  };
  const lineOk = (l: Line) => l.description.trim() && n(l.amount) > 0 && !!l.quantity === !!l.unit.trim();
  const ready = f.billNo.trim() && (note ? !!f.againstId : f.supplierName.trim()) && lines.length > 0 && lines.every(lineOk) && (f.origin !== "import" || note || f.customsNoticeNo.trim());

  return (
    <div className="space-y-3">
      <PageHelp><p>Sulimha Durbar&apos;s purchase book for VAT: every bill and debit note from a supplier, typed in as printed. Each month&apos;s VAT return claims the VAT on these bills, and the Purchase Register and the IRD upload file are made from them.</p></PageHelp>
      <p className="text-sm rounded-md border bg-muted/30 px-3 py-2">{d?.notPosted ?? "Not posted to Sulimha's ledger."} Enter each purchase bill as printed, from Sulimha&apos;s VAT registration{d?.registeredOn ? ` (${bsDay(d.registeredOn)})` : ""}. A bill dated before {d ? bsDay(d.ledgerStart) : "the ledger start"} is kept in the VAT books only. The VAT is claimed in the bill&apos;s month, or in the next open month when that one is filed.</p>

      <Card><CardContent className="p-3 text-sm flex flex-wrap items-end gap-3">
        <div className="space-y-1 max-w-md">
          <p className="font-medium">IRD upload file: purchase book (DRAFT)</p>
          <p className="text-sm text-muted-foreground">The purchases claimed in one BS month, in IRD&apos;s purchase book sheet. The template is a public copy not yet checked against the Taxpayer Portal, so do not upload it. A month with no purchases gives the headings only: IRD still needs it.</p>
        </div>
        <div className="space-y-1"><Label htmlFor="pu-m">Month</Label>
          <select id="pu-m" className={SELECT} value={upM} onChange={e => setUpM(Number(e.target.value))}>{BS_MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select></div>
        <div className="space-y-1"><Label htmlFor="pu-y">Year (BS)</Label><Input id="pu-y" type="number" className="w-24" value={upY} onChange={e => setUpY(Number(e.target.value))} /></div>
        <Button size="sm" variant="outline" onClick={() => downloadFile(`/hotel/books/ird-upload/purchases?year=${upY}&month=${upM}`, "Sulimha_PurchaseBook.xlsx").catch((e: any) => toast({ title: e.error, variant: "destructive" }))}>Download Excel</Button>
      </CardContent></Card>

      {canAdd && <Card><CardContent className="p-4 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div className="space-y-1"><Label htmlFor="sp-kind">What</Label>
            <select id="sp-kind" className={SELECT} value={f.kind} onChange={e => set({ kind: e.target.value, againstId: "" })}><option value="bill">Purchase bill</option><option value="debit_note">Debit note (purchase return)</option></select></div>
          {note ? <div className="space-y-1 md:col-span-2"><Label htmlFor="sp-against">Returns goods of bill *</Label>
            <select id="sp-against" className={SELECT} value={f.againstId} onChange={e => set({ againstId: e.target.value })}>
              <option value="">Choose a bill (from the days listed below)</option>
              {bills.map((b: any) => <option key={b.id} value={b.id}>{b.billNo}, {b.supplierName}, {bsDay(b.day)}</option>)}</select></div>
            : <>
              <div className="space-y-1"><Label htmlFor="sp-origin">Bought</Label>
                <select id="sp-origin" className={SELECT} value={f.origin} onChange={e => set({ origin: e.target.value })}><option value="local">In Nepal</option><option value="import">Imported</option></select></div>
              {f.origin === "import" ? <div className="space-y-1"><Label htmlFor="sp-notice">Customs notice (pragyapan patra) no. *</Label><Input id="sp-notice" value={f.customsNoticeNo} onChange={e => set({ customsNoticeNo: e.target.value })} /></div> : <div />}
            </>}
          <div className="space-y-1"><Label htmlFor="sp-no">{note ? "Debit note number *" : "Bill number *"}</Label><Input id="sp-no" value={f.billNo} onChange={e => set({ billNo: e.target.value })} /></div>
          {!note && <>
            <div className="space-y-1 md:col-span-2"><Label htmlFor="sp-sup">Supplier&apos;s name *</Label><Input id="sp-sup" value={f.supplierName} onChange={e => set({ supplierName: e.target.value })} /></div>
            <div className="space-y-1"><Label htmlFor="sp-pan">Supplier&apos;s PAN {f.origin === "local" ? "(9 digits; needed on a VAT bill)" : "(optional)"}</Label><Input id="sp-pan" inputMode="numeric" maxLength={9} value={f.supplierPan} onChange={e => set({ supplierPan: e.target.value })} /></div>
          </>}
          <div className="space-y-1"><Label htmlFor="sp-date">Date on the {note ? "note" : "bill"} *</Label><Input id="sp-date" type="date" max={nepalToday()} min={d?.registeredOn} value={f.billDate} onChange={e => set({ billDate: e.target.value })} />
            <p className="text-sm text-muted-foreground">{f.billDate ? bsDay(f.billDate) : ""}{d && f.billDate && f.billDate < d.ledgerStart ? " · VAT books only, before ledger start" : ""}</p></div>
        </div>

        <div className="overflow-x-auto rounded-md border"><table className="w-full text-sm">
          <thead className="bg-muted/40 text-xs text-muted-foreground text-left"><tr><th className="px-2 py-1.5">Description *</th><th className="px-2 py-1.5">Kind</th><th className="px-2 py-1.5">Quantity</th><th className="px-2 py-1.5">Unit</th>
            <th className="px-2 py-1.5 text-right">Value before VAT *</th><th className="px-2 py-1.5 text-right">VAT</th><th className="px-2 py-1.5" /></tr></thead>
          <tbody>{lines.map((l, i) => <tr key={i} className="border-t">
            <td className="px-2 py-1"><Input aria-label={`Line ${i + 1} description`} value={l.description} onChange={e => setLine(i, { description: e.target.value })} /></td>
            <td className="px-2 py-1"><select aria-label={`Line ${i + 1} kind`} className={SELECT} value={l.kind} onChange={e => setLine(i, { kind: e.target.value })}>{Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></td>
            <td className="px-2 py-1"><Input aria-label={`Line ${i + 1} quantity`} inputMode="decimal" className="w-20" value={l.quantity} onChange={e => setLine(i, { quantity: e.target.value })} /></td>
            <td className="px-2 py-1"><Input aria-label={`Line ${i + 1} unit`} className="w-20" placeholder="kg, nos" value={l.unit} onChange={e => setLine(i, { unit: e.target.value })} /></td>
            <td className="px-2 py-1"><Input aria-label={`Line ${i + 1} value`} inputMode="decimal" className="text-right" value={l.amount} onChange={e => setLine(i, { amount: e.target.value })} /></td>
            <td className="px-2 py-1"><Input aria-label={`Line ${i + 1} VAT`} inputMode="decimal" className="text-right" disabled={l.kind === "exempt"} value={l.vat} onChange={e => setLine(i, { vat: e.target.value })} /></td>
            <td className="px-2 py-1 text-right">{lines.length > 1 && <Button size="sm" variant="ghost" aria-label={`Remove line ${i + 1}`} onClick={() => setLines(lines.filter((_, j) => j !== i))}>Remove</Button>}</td>
          </tr>)}</tbody>
        </table></div>
        <p className="text-sm text-muted-foreground">Give a quantity and its unit together, or neither. A PAN bill (no VAT) is &quot;Exempt&quot; or &quot;VAT not claimable&quot;; VAT that cannot be claimed (e.g. not for the business) is &quot;VAT not claimable&quot; and is only in the bill&apos;s total.</p>
        <div className="flex flex-wrap items-center gap-3">
          {lines.length < 50 && <Button size="sm" variant="outline" onClick={() => setLines([...lines, { ...blankLine }])}>Add a line</Button>}
          <div className="space-y-1 grow min-w-48"><Label htmlFor="sp-note" className="sr-only">Note</Label><Input id="sp-note" placeholder="Note (optional)" value={f.note} onChange={e => set({ note: e.target.value })} /></div>
          <p className="font-semibold tabular-nums">Total {rs(total)}</p>
          <Button disabled={busy || !ready} onClick={save}>Enter it</Button>
              <Why text={!busy && !ready && "Fill in the supplier, the bill number and every line first (an import also needs its customs notice number)."} />
        </div>
      </CardContent></Card>}

      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-1"><Label htmlFor="sp-from">From</Label><Input id="sp-from" type="date" value={from} onChange={e => setFrom(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="sp-to">To</Label><Input id="sp-to" type="date" value={to} onChange={e => setTo(e.target.value)} /></div>
        <div className="ml-auto space-y-1"><p className="text-sm text-muted-foreground">Purchase Register of these days</p><DownloadButtons path={`/reports/export/sulimha-purchase-register?from=${from}&to=${to}`} /></div>
      </div>
      <div className="overflow-x-auto rounded-md border"><table className="w-full text-sm">
        <thead className="bg-muted/40 text-xs text-muted-foreground text-left"><tr><th className="px-3 py-2">Bill</th><th className="px-2 py-2">Date</th><th className="px-2 py-2">Supplier</th><th className="px-2 py-2">Lines</th>
          <th className="px-2 py-2 text-right">Total</th><th className="px-2 py-2 text-right">VAT claimed</th><th className="px-2 py-2">Claimed in</th><th className="px-3 py-2" /></tr></thead>
        <tbody>
          {d && !d.docs.length && <tr><td colSpan={8} className="px-3 py-4 text-muted-foreground">No purchases in these days. Enter each purchase bill as printed with the form on this page, or choose other days.</td></tr>}
          {d?.docs.map((x: any) => { const off = x.status === "void";
            return <tr key={x.id} className={`border-t align-top ${off ? "text-muted-foreground" : ""}`}>
              <td className="px-3 py-2 whitespace-nowrap"><span className="font-medium">{x.billNo}</span>
                <div className="text-xs">{x.kind === "debit_note" ? `debit note on ${x.againstNo}` : x.origin === "import" ? `import, customs notice ${x.customsNoticeNo}` : x.supplierPan ? "" : "no PAN"}</div>
                {off && <div className="text-xs">Void: {x.voidReason}</div>}{x.beforeLedgerStart && <div className="text-xs text-muted-foreground">{x.beforeLedgerStart}</div>}</td>
              <td className="px-2 py-2 whitespace-nowrap">{bsDay(x.day)}</td>
              <td className="px-2 py-2">{x.supplierName}{x.supplierPan ? <div className="text-xs text-muted-foreground">PAN {x.supplierPan}</div> : null}</td>
              <td className="px-2 py-2 text-xs">{x.lines.map((l: any) => <div key={l.lineNo}>{l.description}{l.quantity != null ? `, ${l.quantity} ${l.unit}` : ""} · {KIND_LABEL[l.kind]} · {rs(l.amount)}{l.vat ? ` + VAT ${rs(l.vat)}` : ""}</div>)}</td>
              <td className="px-2 py-2 text-right tabular-nums">{rs(x.row.total)}</td><td className="px-2 py-2 text-right tabular-nums">{rs(x.row.claimableVat)}</td>
              <td className="px-2 py-2 whitespace-nowrap">{x.claimLabel}{x.claimLate && <div className="text-xs">claimed late</div>}</td>
              <td className="px-3 py-2 text-right">{d.canVoid && !off && <Button size="sm" variant="ghost" onClick={() => voidIt(x)}>Void</Button>}</td>
            </tr>; })}
        </tbody>
      </table></div>
    </div>
  );
}

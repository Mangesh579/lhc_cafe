// Build 17 part 3 (owner's brief 2026-12-21): Hotel > Accounts > Paper invoices. Sulimha bills on paper until IRD permits the
// software; each paper tax invoice (or credit note) is typed in here as printed. They go into Sulimha's sales register with
// source "paper", never into the SD- series. Adding: Add on Sulimha's accounts. Voiding: the admin and the accountant (locked).
// The go-live date (the admin's): from it the app's invoices count and no paper invoice can be entered.
import { Why } from "@/components/ui/why";
import { askConfirm, askText } from "@/components/ui/ask";
import { useCallback, useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { useAccess } from "@/lib/access";
import { bsDay, nepalToday, bsParts, BS_MONTHS } from "@/lib/bsDate";

const API_BASE = import.meta.env.VITE_API_BASE ?? "";
const SELECT = "h-9 rounded-md border border-input bg-background px-2 text-sm w-full";
const rs = (n: number) => `Rs. ${Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
async function call(path: string, method = "GET", body?: unknown) {
  const r = await fetch(`${API_BASE}/api${path}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw { status: r.status, ...(data ?? {}), error: data?.error ?? "Request failed" };
  return data;
}
const monthStart = (d: string) => `${d.slice(0, 8)}01`;
// Build 17: one BS month of Sulimha's sales book as IRD's upload file (DRAFT until IRD's template is here)
async function downloadSalesUpload(year: number, month: number) {
  const r = await fetch(`${API_BASE}/api/hotel/books/ird-upload/sales?year=${year}&month=${month}`, { headers: { Authorization: `Bearer ${localStorage.getItem("lhc_token")}` } });
  if (!r.ok) { const e = await r.json().catch(() => null); throw { error: e?.error ?? "The download failed" }; }
  const url = URL.createObjectURL(await r.blob());
  const a = document.createElement("a");
  a.href = url; a.download = r.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "Sulimha_SalesBook.xlsx";
  document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
}
// how it was paid: the same keys as PAPER_METHODS in the API's lib/sulimhaPaper.ts (sulimhaJournal.test.ts keeps them equal)
const PAID: [string, string][] = [["cash", "Cash"], ["nabil_pos", "Nabil POS"], ["hbl_pos", "HBL POS"], ["nabil_qr", "Nabil QR"], ["hbl_qr", "HBL QR"], ["bank_nabil", "Bank transfer, Nabil"], ["bank_hbl", "Bank transfer, HBL"], ["platform", "Paid to the OTA or agency"], ["unpaid", "Not paid yet"], ["mixed", "More than one way"]];
const paidLabel = (k: string | null) => (k ? PAID.find(p => p[0] === k)?.[1] ?? k : "");
const blank = { kind: "invoice", paperNo: "", invoiceDate: nepalToday(), againstNo: "", buyerName: "", buyerPan: "", taxable: "", nonTaxable: "", vat: "", note: "", paymentMethod: "" };

export function SulimhaPaperInvoices({ role }: { role: string }) {
  const { toast } = useToast();
  const canAdd = useAccess().can("hotel_books", "add");
  const [from, setFrom] = useState(monthStart(nepalToday())), [to, setTo] = useState(nepalToday());
  const [d, setD] = useState<any>(null);
  const now = bsParts(nepalToday());
  const [upY, setUpY] = useState(now.year), [upM, setUpM] = useState(now.month);
  const [f, setF] = useState<typeof blank>(blank);
  const [busy, setBusy] = useState(false);
  const [goLive, setGoLive] = useState("");
  const load = useCallback(() => call(`/hotel/books/paper-invoices?from=${from}&to=${to}`).then(x => { setD(x); setGoLive(x.goLiveDate ?? ""); })
    .catch((e: any) => toast({ title: "Could not load", description: e.error, variant: "destructive" })), [from, to]);
  useEffect(() => { load(); }, [load]);
  const set = (patch: Partial<typeof blank>) => setF({ ...f, ...patch });
  const n = (v: string) => parseFloat(v) || 0;
  const total = n(f.taxable) + n(f.nonTaxable) + n(f.vat);
  const credit = f.kind === "credit_note";

  const save = async () => {
    setBusy(true);
    try {
      const r = await call("/hotel/books/paper-invoices", "POST", { ...f, taxable: n(f.taxable), nonTaxable: n(f.nonTaxable), vat: n(f.vat), buyerPan: f.buyerPan.trim() || null, againstNo: credit ? f.againstNo : null });
      toast({ title: `Paper ${credit ? "credit note" : "invoice"} ${f.paperNo} entered`, description: (r.warnings ?? []).join(" ") || undefined });
      setF({ ...blank, invoiceDate: f.invoiceDate }); load();
    } catch (e: any) { toast({ title: "Not saved", description: e.error, variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const voidIt = async (l: any) => {
    const reason = await askText({ title: `Void paper ${l.kind === "credit_note" ? "credit note" : "invoice"} ${l.paperNo}?`, body: "It stays in the Sales Book at zero, marked void.", label: "Reason", confirm: `Void ${l.kind === "credit_note" ? "credit note" : "invoice"}`, danger: true, undoable: false });
    if (!reason) return;
    try { await call(`/hotel/books/paper-invoices/${l.id}/void`, "POST", { reason }); toast({ title: `Voided ${l.paperNo}` }); load(); }
    catch (e: any) { toast({ title: "Not voided", description: e.error, variant: "destructive" }); }
  };
  const saveGoLive = async () => {
    if (!(await askConfirm(goLive ? { title: "Set the go-live date?", body: `From ${bsDay(goLive)} Sulimha's invoices made in the app count, and no paper invoice dated on or after it can be entered. Those made before it stay tests and are never posted to Sulimha's ledger. Once a day is posted, this date cannot move across it.`, confirm: "Set go-live date" } : { title: "Clear the go-live date?", body: "Every app invoice is then a test again.", confirm: "Clear go-live date", danger: true }))) return;
    try { await call("/hotel/settings", "PATCH", { sulimhaGoLiveDate: goLive || null }); toast({ title: "Go-live date saved" }); load(); }
    catch (e: any) { toast({ title: "Not saved", description: e.error, variant: "destructive" }); }
  };

  return (
    <div className="space-y-3">
      <p className="text-sm rounded-md border bg-muted/30 px-3 py-2">Sulimha writes its tax invoices on paper until IRD permits the software. Enter each one here exactly as printed. They go into Sulimha&apos;s sales register as <strong>paper</strong> invoices, never into the SD- series. Nothing here posts to Sulimha&apos;s ledger.</p>
      <Card><CardContent className="p-3 text-sm flex flex-wrap items-end gap-3">
        <div>
          <p className="font-medium">Go-live date</p>
          <p className="text-sm text-muted-foreground">{d?.goLiveDate ? `App invoices count from ${bsDay(d.goLiveDate)}; before it they are tests and are never posted to Sulimha's ledger.` : "Not set: every invoice made in the app is a test and is never posted to Sulimha's ledger."}</p>
        </div>
        {role === "admin" && <>
          <div className="space-y-1"><Label htmlFor="pi-golive">Set it (the admin only)</Label><Input id="pi-golive" type="date" value={goLive} onChange={e => setGoLive(e.target.value)} /></div>
          <Button size="sm" variant="outline" disabled={(goLive || null) === (d?.goLiveDate ?? null)} onClick={saveGoLive}>Save go-live date</Button>
        </>}
      </CardContent></Card>

      <Card><CardContent className="p-3 text-sm flex flex-wrap items-end gap-3">
        <div className="space-y-1 max-w-md">
          <p className="font-medium">IRD upload file: sales book (DRAFT)</p>
          <p className="text-sm text-muted-foreground">One month as an Excel file, BS dates as yyyy.mm.dd, paper invoices included. Not IRD's template yet, so do not upload it. A month with no sales gives a file with no rows: IRD still needs it.</p>
        </div>
        <div className="space-y-1"><Label htmlFor="up-m">Month</Label>
          <select id="up-m" className={SELECT} value={upM} onChange={e => setUpM(Number(e.target.value))}>{BS_MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select></div>
        <div className="space-y-1"><Label htmlFor="up-y">Year (BS)</Label><Input id="up-y" type="number" className="w-24" value={upY} onChange={e => setUpY(Number(e.target.value))} /></div>
        <Button size="sm" variant="outline" onClick={() => downloadSalesUpload(upY, upM).catch((e: any) => toast({ title: e.error, variant: "destructive" }))}>Download Excel</Button>
      </CardContent></Card>
      {canAdd && <Card><CardContent className="p-4 grid grid-cols-1 md:grid-cols-4 gap-3">
        <div className="space-y-1"><Label htmlFor="pi-kind">What</Label>
          <select id="pi-kind" className={SELECT} value={f.kind} onChange={e => set({ kind: e.target.value })}><option value="invoice">Paper tax invoice</option><option value="credit_note">Paper credit note</option></select></div>
        <div className="space-y-1"><Label htmlFor="pi-no">Number on the paper *</Label><Input id="pi-no" value={f.paperNo} onChange={e => set({ paperNo: e.target.value })} /></div>
        <div className="space-y-1"><Label htmlFor="pi-date">Date on the paper *</Label><Input id="pi-date" type="date" max={nepalToday()} value={f.invoiceDate} onChange={e => set({ invoiceDate: e.target.value })} />
          <p className="text-sm text-muted-foreground">{f.invoiceDate ? bsDay(f.invoiceDate) : ""}</p></div>
        {credit ? <div className="space-y-1"><Label htmlFor="pi-against">Corrects invoice *</Label><Input id="pi-against" value={f.againstNo} onChange={e => set({ againstNo: e.target.value })} /></div> : <div />}
        <div className="space-y-1 md:col-span-2"><Label htmlFor="pi-buyer">Buyer&apos;s name *</Label><Input id="pi-buyer" value={f.buyerName} onChange={e => set({ buyerName: e.target.value })} /></div>
        <div className="space-y-1"><Label htmlFor="pi-pan">Buyer&apos;s PAN (optional)</Label><Input id="pi-pan" inputMode="numeric" value={f.buyerPan} onChange={e => set({ buyerPan: e.target.value })} /></div>
        <div className="space-y-1"><Label htmlFor="pi-paid">{credit ? "Paid back by *" : "Paid by *"}</Label>
          <select id="pi-paid" className={SELECT} value={f.paymentMethod} onChange={e => set({ paymentMethod: e.target.value })}><option value="">Choose</option>{PAID.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
        <div className="space-y-1"><Label htmlFor="pi-tax">Taxable amount</Label><Input id="pi-tax" inputMode="decimal" value={f.taxable} onChange={e => set({ taxable: e.target.value })} /></div>
        <div className="space-y-1"><Label htmlFor="pi-non">Non-taxable amount</Label><Input id="pi-non" inputMode="decimal" value={f.nonTaxable} onChange={e => set({ nonTaxable: e.target.value })} /></div>
        <div className="space-y-1"><Label htmlFor="pi-vat">VAT</Label><Input id="pi-vat" inputMode="decimal" value={f.vat} onChange={e => set({ vat: e.target.value })} /></div>
        <div className="space-y-1"><Label>Total</Label><p className="h-9 flex items-center font-semibold tabular-nums">{rs(total)}</p></div>
        <div className="space-y-1 md:col-span-3"><Label htmlFor="pi-note">Note (optional)</Label><Input id="pi-note" value={f.note} onChange={e => set({ note: e.target.value })} /></div>
        <div className="flex items-end justify-end"><Button disabled={busy || !f.paperNo.trim() || !f.buyerName.trim() || !(total > 0) || (credit && !f.againstNo.trim()) || !f.paymentMethod} onClick={save}>Enter it</Button>
              <Why text={!busy && (!f.paperNo.trim() ? "Type the paper invoice number first." : !f.buyerName.trim() ? "Type the buyer's name first." : !(total > 0) ? "Type the amounts first." : credit && !f.againstNo.trim() ? "Type the invoice this credit note is against first." : !f.paymentMethod && "Choose how it was paid first.")} /></div>
      </CardContent></Card>}

      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-1"><Label htmlFor="pi-from">From</Label><Input id="pi-from" type="date" value={from} onChange={e => setFrom(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="pi-to">To</Label><Input id="pi-to" type="date" value={to} onChange={e => setTo(e.target.value)} /></div>
        {d && <p className="text-sm ml-auto tabular-nums">{d.totals.count} lines · taxable {rs(d.totals.taxable)} · VAT {rs(d.totals.vat)} · total {rs(d.totals.total)}</p>}
      </div>
      <div className="overflow-x-auto rounded-md border"><table className="w-full text-sm">
        <thead className="bg-muted/40 text-xs text-muted-foreground text-left"><tr><th className="px-3 py-2">Number</th><th className="px-2 py-2">Date</th><th className="px-2 py-2">Buyer</th><th className="px-2 py-2">PAN</th>
          <th className="px-2 py-2 text-right">Taxable</th><th className="px-2 py-2 text-right">Non-taxable</th><th className="px-2 py-2 text-right">VAT</th><th className="px-2 py-2 text-right">Total</th><th className="px-2 py-2">Entered by</th><th className="px-3 py-2" /></tr></thead>
        <tbody>
          {d && !d.lines.length && <tr><td colSpan={10} className="px-3 py-4 text-muted-foreground">No paper invoices in these days. Type each paper tax invoice or credit note in with the form on this page, or choose other days.</td></tr>}
          {d?.lines.map((l: any) => { const sg = l.kind === "credit_note" ? -1 : 1, off = l.status === "void";
            return <tr key={l.id} className={`border-t ${off ? "text-muted-foreground" : ""}`}>
              <td className="px-3 py-2 whitespace-nowrap"><span className="font-medium">{l.paperNo}</span>{l.kind === "credit_note" && <div className="text-xs">credit note on {l.againstNo}</div>}{off && <div className="text-xs">Void: {l.voidReason}</div>}</td>
              <td className="px-2 py-2 whitespace-nowrap">{bsDay(l.day)}</td><td className="px-2 py-2">{l.buyerName}{l.note ? <div className="text-xs text-muted-foreground">{l.note}</div> : null}{l.paymentMethod ? <div className="text-xs text-muted-foreground">{l.kind === "credit_note" ? "Paid back by" : "Paid by"}: {paidLabel(l.paymentMethod)}</div> : null}</td><td className="px-2 py-2">{l.buyerPan ?? ""}</td>
              <td className="px-2 py-2 text-right tabular-nums">{rs(sg * l.taxable)}</td><td className="px-2 py-2 text-right tabular-nums">{rs(sg * l.nonTaxable)}</td><td className="px-2 py-2 text-right tabular-nums">{rs(sg * l.vat)}</td><td className="px-2 py-2 text-right tabular-nums">{rs(sg * l.total)}</td>
              <td className="px-2 py-2">{l.createdBy}</td>
              <td className="px-3 py-2 text-right">{d.canVoid && !off && <Button size="sm" variant="ghost" onClick={() => voidIt(l)}>Void</Button>}</td>
            </tr>; })}
        </tbody>
      </table></div>
    </div>
  );
}

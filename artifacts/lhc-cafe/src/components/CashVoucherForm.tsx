// Build 13 A2 (owner, 2026-12-21): "No bill: paid from petty cash". A purchase where the seller gave no bill, recorded on the
// café's own cash voucher (CV). It adds stock like a bill and is paid from the cash drawer, but it is not a tax document: no PAN,
// no VAT. A kitchen or drinks role sends it for approval, as a bill. The accountant reviews the monthly list.
import { askConfirm } from "@/components/ui/ask";
import { useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/auth";
import { useAccess } from "@/lib/access";
import { SearchableSelect } from "@/components/SearchableSelect";
import { apiJson } from "@/lib/expenseApi";
import { round2, rs } from "@/lib/payments";
import { printCashVoucherNoBill } from "@/lib/pettyCash";
import { Plus, X } from "lucide-react";
import { Why } from "@/components/ui/why";
import { StockChoice, stockChoiceBody, approvesDepts, type StockChoiceValue } from "@/components/StockChoice";
import { PackInputs, PackLineNote, lineToSend, lineStopped, applyServerFlags, packDefaults, packWords, piecesMissing, type PackState } from "@/components/PurchaseLinePack";

const nepalToday = () => new Date(Date.now() + 345 * 60000).toISOString().slice(0, 10);
const SELECT = "h-9 rounded-md border border-input bg-background px-2 text-sm w-full";
const REASONS: [string, string][] = [["market", "Market seller gives no bill"], ["small_seller", "Small seller, not registered"], ["lost", "Bill lost"], ["other", "Other"]];
// Build 17: who paid (petty cash is the drawer, as before); Sulimha's and the owner's are owed back to them
const PAID_FROM: [string, string][] = [["petty_cash", "Petty cash (the cash drawer of that day)"], ["bank", "LHC bank account"], ["sulimha", "Sulimha's account (Sulimha paid for LHC)"], ["owner", "Owner's account (paid from his own pocket)"]];
const BANKS: Record<string, string> = { nabil: "Nabil Bank", hbl: "HBL" };
const paidWords = (p: string, bank: string) => p === "petty_cash" ? "from petty cash" : p === "bank" ? `from LHC's ${BANKS[bank] ?? "bank"} account` : p === "sulimha" ? "paid by Sulimha Durbar" : "paid by the owner";
type Line = { inventoryItemId: string; quantity: string; amount: string; pack: PackState };
const emptyLine = (id = ""): Line => ({ inventoryItemId: id, quantity: "", amount: "", pack: packDefaults });
// bill-corrections: a saved line comes back in the ingredient's unit (packs are display only)
const lineFrom = (l: any): Line => ({ inventoryItemId: String(l.inventoryItemId), quantity: String(l.quantity ?? ""), amount: String(l.amount ?? ""),
  pack: { ...packDefaults, inPcs: true, pieces: l.piecesCounted != null ? String(l.piecesCounted) : "" } });
export type CvFix = { mode: "correct" | "add" | "request"; id: number; src: any | null };

export function CashVoucherForm({ items, suppliers, requestMode, onSent, fix }: { items: any[]; suppliers: any[]; requestMode: boolean; onSent?: () => void; fix?: CvFix }) {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const { user } = useAuth();
  const acc = useAccess();
  const me = user?.username ?? "";
  const [billDate, setBillDate] = useState(nepalToday());
  const [boughtBy, setBoughtBy] = useState(me);
  const [supplierId, setSupplierId] = useState("");
  const [from, setFrom] = useState("");
  const [reason, setReason] = useState("market");
  const [reasonNote, setReasonNote] = useState("");
  const [bigReason, setBigReason] = useState("");
  const [paidFrom, setPaidFrom] = useState("petty_cash");
  const [bank, setBank] = useState("");
  const [reference, setReference] = useState("");
  const [lines, setLines] = useState<Line[]>([emptyLine()]);
  const [limits, setLimits] = useState({ warnAmount: 5000, costLimit: 25000 });
  const [saving, setSaving] = useState(false);
  const [stockChoice, setStockChoice] = useState<StockChoiceValue>("");
  // the admin's warning amounts (a role without the list keeps the defaults; the server checks again)
  useEffect(() => { if (acc.can("purchases")) apiJson("/cash-vouchers").then((d: any) => d?.settings && setLimits(d.settings)).catch(() => {}); }, []);
  // bill-corrections: correct a saved voucher, add items missing from it, or fix one waiting for approval
  const fixMode = fix?.mode ?? null, src = fix?.src ?? null;
  const [fixReason, setFixReason] = useState("");
  const [paperTotal, setPaperTotal] = useState("");
  useEffect(() => {
    if (!src) return;
    const b = fixMode === "request" ? src.body ?? {} : null;
    if (fixMode === "add") return;
    if (b) {
      setBillDate(b.billDate); setBoughtBy(b.boughtBy ?? me); setSupplierId(b.supplierId ? String(b.supplierId) : ""); setFrom(b.from ?? ""); setReason(b.reason ?? "market"); setReasonNote(b.reasonNote ?? "");
      setBigReason(b.bigReason ?? ""); setPaidFrom(b.paidFrom ?? "petty_cash"); setBank(b.bankAccount ?? ""); setReference(b.reference ?? ""); setLines((b.lines ?? []).length ? b.lines.map(lineFrom) : [emptyLine()]);
      setStockChoice(b.addsToStock === false ? "record" : b.billDate < nepalToday() ? "add" : "");
      if (b.parentBillId != null) { setFixReason(b.additionReason ?? ""); setPaperTotal(b.paperTotal != null ? String(b.paperTotal) : ""); }
    } else {
      setBillDate(src.billDate); setBoughtBy(src.cvBoughtBy ?? me); setSupplierId(src.supplierId ? String(src.supplierId) : ""); setFrom(src.cvFrom ?? ""); setReason(src.cvReason ?? "market");
      setReasonNote(src.cvReasonNote ?? ""); setBigReason(src.cvBigReason ?? ""); setLines((src.items ?? []).length ? src.items.map(lineFrom) : [emptyLine()]);
    }
  }, [src]);

  const itemById = useMemo(() => new Map(items.map(i => [String(i.id), i])), [items]);
  const itemOptions = useMemo(() => items.map(i => ({ value: String(i.id), label: `${i.name} (${i.unit}, ${i.department === "drink" ? "drink" : "kitchen"})` })), [items]);
  // Build 18: a line in packs is sent as packs x pack size at the rate per pack
  const sendOf = (l: Line) => lineToSend(itemById.get(l.inventoryItemId), l.pack, l.quantity, l.amount);
  const total = round2(lines.reduce((s, l) => s + (sendOf(l).amount || 0), 0));
  const stopped = lines.some(l => lineStopped(itemById.get(l.inventoryItemId), l.pack, l.quantity, l.amount));
  const overWarn = total > limits.warnAmount, overLimit = total > limits.costLimit;
  const setLine = (i: number, patch: Partial<Line>) => setLines(ls => ls.map((l, j) => j === i ? { ...l, ...patch } : l));
  const supplier = suppliers.find(s => String(s.id) === supplierId);
  const where = from.trim() || supplier?.name || "";
  const ready = !!where && lines.some(l => l.inventoryItemId && sendOf(l).quantity > 0 && sendOf(l).amount > 0) && !stopped && (reason !== "other" || reasonNote.trim()) && (!overWarn || bigReason.trim()) && (paidFrom !== "bank" || !!bank);
  const paid = paidWords(paidFrom, bank);
  // Build 19: dated before today it says whether it adds to stock; adding to stock without the approve action waits for approval
  const backdated = billDate < nepalToday();
  const recordOnly = backdated && stockChoice === "record";
  const waits = requestMode || (!recordOnly && !approvesDepts(acc.can, lines.map(l => itemById.get(l.inventoryItemId)?.department).filter(Boolean) as string[]));
  // Build 20: a per-piece ingredient needs its pieces counted before the voucher is saved
  const missingPieces = lines.map(l => piecesMissing(itemById.get(l.inventoryItemId), l.pack, l.quantity, recordOnly)).find(Boolean) ?? null;
  const fixAdd = fixMode === "add" || (fixMode === "request" && src?.body?.parentBillId != null);
  const needsFixReason = fixMode === "correct" || fixAdd;
  const withThese = fixMode === "add" ? round2(Number(src?.enteredTotal ?? 0) + total) : null;
  const paper = round2(parseFloat(paperTotal) || 0);
  const fixProblem = fixMode && !src ? "Loading the voucher…" : needsFixReason && !fixReason.trim() ? (fixAdd ? "Say why these items were missing (above)." : "Say why the voucher is corrected (above).")
    : fixAdd && !(paper > 0) ? "Type the total of the purchase (above)." : withThese != null && Math.abs(withThese - paper) > 0.004 ? `With these items the voucher comes to ${rs(withThese)}, not ${rs(paper)}.` : null;
  const askStock = !fixMode || fixMode === "request";
  const canSave = (fixMode === "add" ? lines.some(l => l.inventoryItemId && sendOf(l).quantity > 0 && sendOf(l).amount > 0) && !stopped : ready) && (!askStock || !backdated || !!stockChoice) && !missingPieces && !fixProblem;

  // Build 18: "3 packets x 4 pcs" on the printed voucher
  const packText = (l: { inventoryItemId: number; packQty?: number }) => { const it = itemById.get(String(l.inventoryItemId)); return l.packQty && it?.packName ? packWords(l.packQty, parseFloat(String(it.packSize)), it.packName, it.unit) : null; };
  // Build 13b H3: the server says a voucher like this was saved a moment ago; "Save anyway" sends it again with confirmDuplicate
  const [dup, setDup] = useState<string | null>(null);
  const saveFix = async () => {
    const lineBody = lines.filter(l => l.inventoryItemId).map(l => ({ inventoryItemId: Number(l.inventoryItemId), ...sendOf(l) }));
    const no = src?.pjNumber ?? "";
    const ask = fixMode === "correct"
      ? { title: `Save the correction to ${no}?`, body: `${rs(src?.total)} becomes ${rs(total)}.\n\nThe voucher keeps its number and how it was paid. Stock, the cost per unit and the price history change now; the ledger follows when the day is posted. The voucher as it was, who, when and why are kept in its history.`, confirm: "Save correction" }
      : fixMode === "add" ? { title: `Add these items to ${no}?`, body: `${rs(total)} more, ${rs(withThese ?? total)} in all. They take the next cash voucher number, linked to ${no}.\n\n${src?.addsOn?.note ?? `Dated ${src?.addsOn?.day ?? src?.billDate}, the voucher's day.`}`, confirm: "Add items to voucher" }
      : { title: "Save the changes to this voucher?", body: "It stays waiting for approval with the new details; nothing changes until it is approved.", confirm: "Save changes" };
    if (!(await askConfirm(ask))) return;
    setSaving(true);
    try {
      if (fixMode === "correct") {
        const r = await apiJson(`/purchase-bills/${fix!.id}/correct`, "POST", { kind: "cash_voucher", billDate, boughtBy, supplierId: supplierId ? Number(supplierId) : null, from: from.trim() || null, reason, reasonNote, bigReason: overWarn ? bigReason : undefined, lines: lineBody, correctionReason: fixReason });
        toast({ title: `${r.pjNumber ?? no} corrected`, description: [r.words, r.costLeft].filter(Boolean).join(" ") || undefined });
        setLocation(`/suppliers?bill=${fix!.id}`);
      } else if (fixMode === "add") {
        const r = await apiJson(`/purchase-bills/${fix!.id}/additions`, "POST", { lines: lineBody, bigReason: overWarn ? bigReason : undefined, reason: fixReason, paperTotal: paper });
        toast(r?.sentForApproval ? { title: "Sent for approval", description: "The items are added to the voucher when it is approved." } : { title: `Items added to ${no}`, description: `${r.pjNumber}, dated ${r.day}.${r.note ? ` ${r.note}` : ""}` });
        setLocation(`/suppliers?bill=${fix!.id}`);
      } else {
        await apiJson(`/purchase-bills/requests/${fix!.id}`, "PATCH", { kind: "cash_voucher", billDate, boughtBy, supplierId: supplierId ? Number(supplierId) : null, from: from.trim() || null, reason, reasonNote, bigReason: overWarn ? bigReason : undefined,
          paidFrom, ...(paidFrom === "bank" ? { bankAccount: bank, reference: reference.trim() || undefined } : {}), lines: lineBody, ...stockChoiceBody(backdated, stockChoice), ...(fixAdd ? { additionReason: fixReason, paperTotal: paper } : {}) });
        toast({ title: "Changes saved", description: "It is still waiting for approval." });
        onSent?.(); setLocation("/purchases/new?kind=cv");
      }
    } catch (e: any) {
      if (applyServerFlags(lines, e)) { setLines(applyServerFlags(lines, e)!); toast({ title: "Check the price", description: e?.error, variant: "destructive" }); }
      else toast({ title: "Not saved", description: e?.error, variant: "destructive" });
    } finally { setSaving(false); }
  };
  const save = async (confirmDuplicate = false) => {
    if (fixMode) return saveFix();
    const body = { ...(confirmDuplicate ? { confirmDuplicate: true } : {}), kind: "cash_voucher", billDate, boughtBy, supplierId: supplierId ? Number(supplierId) : null, from: from.trim() || null, reason, reasonNote, bigReason: overWarn ? bigReason : undefined,
      paidFrom, ...(paidFrom === "bank" ? { bankAccount: bank, reference: reference.trim() || undefined } : {}),
      lines: lines.filter(l => l.inventoryItemId).map(l => ({ inventoryItemId: Number(l.inventoryItemId), ...sendOf(l) })), ...stockChoiceBody(backdated, stockChoice) };
    if (!confirmDuplicate && !(await askConfirm({ title: waits ? "Send for approval?" : recordOnly ? "Record old purchase?" : "Save cash voucher?", confirm: waits ? "Send for approval" : recordOnly ? "Record old purchase" : "Save cash voucher", body: `${rs(total)} ${paid}, to ${where}, no bill.\n\nThis is the café's own cash voucher, not a tax invoice: no PAN, no VAT.${waits ? "\nNothing changes until it is approved." : recordOnly ? "\nOnly recorded: the stock, the cost per unit and the Stock Log do not change." : "\nStock is added now; a mistake is corrected by voiding it."}` }))) return;
    setSaving(true); setDup(null);
    try {
      if (requestMode) {
        await apiJson("/purchase-bills/requests", "POST", body);
        toast({ title: "Sent for approval", description: "Stock is added and the voucher number given when it is approved." });
      } else {
        const r = await apiJson("/cash-vouchers", "POST", body);
        if (r?.sentForApproval) { // Build 19: it adds to stock and this role does not approve it
          toast({ title: "Sent for approval", description: "Stock is added and the voucher number given when it is approved." });
          setLines([emptyLine()]); setFrom(""); setSupplierId(""); setReasonNote(""); setBigReason(""); setReference(""); setStockChoice(""); onSent?.();
          return;
        }
        toast({ title: `Cash voucher (no bill) ${r.voucherNo} saved`, description: [`${rs(r.total)} ${paid} · ${recordOnly ? "recorded only, stock not changed" : "stock added"}.`, ...(r.warnings ?? [])].join(" ") });
        if (await askConfirm({ title: `Print cash voucher (no bill) ${r.voucherNo}?`, body: "Print it to sign.", confirm: "Print voucher", cancel: "Not now" })) printCashVoucherNoBill({ voucherNo: r.voucherNo, date: billDate, from: where, boughtBy, reason: REASONS.find(x => x[0] === reason)?.[1] + (reasonNote ? `: ${reasonNote}` : ""),
          items: body.lines.map(l => ({ name: itemById.get(String(l.inventoryItemId))?.name ?? "", quantity: l.quantity, unit: itemById.get(String(l.inventoryItemId))?.unit ?? "", amount: l.amount, pack: packText(l) })), amount: r.total, paidWords: paid });
      }
      setLines([emptyLine()]); setFrom(""); setSupplierId(""); setReasonNote(""); setBigReason(""); setReference(""); setStockChoice(""); onSent?.();
    } catch (e: any) {
      if (e?.duplicate) setDup(e.message);
      else if (applyServerFlags(lines, e)) { setLines(applyServerFlags(lines, e)!); toast({ title: "Check the price", description: e?.error, variant: "destructive" }); }
      else toast({ title: "Not saved", description: e?.error, variant: "destructive" });
    }
    finally { setSaving(false); }
  };

  return (
    <div className="space-y-4">
      <p className="text-sm rounded-md border bg-muted/30 px-3 py-2">A cash voucher is the café&apos;s own record of money really paid when the seller gives no bill. It is <strong>not a tax invoice</strong>: no PAN, no VAT is claimed on it, and the accountant decides how it is treated for tax.</p>
      {fixMode && src && <Card><CardContent className="p-4 grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
        {fixMode === "add" && <p className="md:col-span-2">Adding to <strong>{src.pjNumber}</strong> ({src.cvFrom ?? src.supplierName}), entered so far {rs(src.enteredTotal ?? src.total)}. {src.addsOn?.note ?? `The items are dated ${src.addsOn?.day ?? src.billDate}, the voucher's day.`}</p>}
        {fixMode === "correct" && <p className="md:col-span-2">Correcting <strong>{src.pjNumber}</strong> ({rs(src.total)}). How it was paid and the stock choice stay as saved.</p>}
        {needsFixReason && <div className="space-y-1"><Label htmlFor="cv-fix-reason">{fixAdd ? "Why were these items missing? *" : "Why is the voucher corrected? *"}</Label>
          <Input id="cv-fix-reason" value={fixReason} onChange={e => setFixReason(e.target.value)} /></div>}
        {fixAdd && <div className="space-y-1"><Label htmlFor="cv-paper">Total of the whole purchase (Rs) *</Label>
          <Input id="cv-paper" type="number" min="0" step="0.01" value={paperTotal} onChange={e => setPaperTotal(e.target.value)} />
          {withThese != null && <p className="text-sm text-muted-foreground">With these items: {rs(withThese)}.</p>}</div>}
      </CardContent></Card>}
      {fixMode !== "add" && <Card><CardContent className="p-4 grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="space-y-1"><Label htmlFor="cv-date">Day bought *</Label><Input id="cv-date" type="date" value={billDate} max={nepalToday()} onChange={e => { setBillDate(e.target.value); setStockChoice(""); }} /></div>
        <div className="space-y-1"><Label htmlFor="cv-by">Who bought it</Label>
          <Input id="cv-by" value={boughtBy} onChange={e => setBoughtBy(e.target.value)} disabled={!acc.can("purchases", "change")} />
          {!acc.can("purchases", "change") && <p className="text-sm text-muted-foreground">You (the person entering it).</p>}</div>
        {fixMode !== "correct" && <><div className="space-y-1"><Label htmlFor="cv-paid">Paid from *</Label>
          <select id="cv-paid" className={SELECT} value={paidFrom} onChange={e => setPaidFrom(e.target.value)}>{PAID_FROM.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          {(paidFrom === "sulimha" || paidFrom === "owner") && <p className="text-sm text-muted-foreground">LHC owes this back to {paidFrom === "sulimha" ? "Sulimha Durbar" : "the owner"}. Repaying it is not in the app yet.</p>}</div>
        {paidFrom === "bank" && <>
          <div className="space-y-1"><Label htmlFor="cv-bank">Which LHC bank account *</Label>
            <select id="cv-bank" className={SELECT} value={bank} onChange={e => setBank(e.target.value)}><option value="">Choose…</option><option value="nabil">Nabil Bank</option><option value="hbl">HBL</option></select></div>
          <div className="space-y-1"><Label htmlFor="cv-ref">Transfer reference (optional)</Label><Input id="cv-ref" value={reference} onChange={e => setReference(e.target.value)} /></div>
        </>}</>}
        <div className="space-y-1 md:col-span-2"><Label htmlFor="cv-from">Where or from whom *</Label>
          <Input id="cv-from" value={from} onChange={e => setFrom(e.target.value)} placeholder={supplier ? supplier.name : "e.g. vegetable market"} /></div>
        <div className="space-y-1"><Label>Or an existing supplier</Label>
          <SearchableSelect options={[{ value: "", label: "(none)" }, ...suppliers.map(s => ({ value: String(s.id), label: s.name }))]} value={supplierId} onChange={setSupplierId} placeholder="Optional" /></div>
        <div className="space-y-1"><Label htmlFor="cv-reason">Why there is no bill *</Label>
          <select id="cv-reason" className={SELECT} value={reason} onChange={e => setReason(e.target.value)}>{REASONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
        <div className="space-y-1 md:col-span-2"><Label htmlFor="cv-note">{reason === "other" ? "Say why *" : "More detail (optional)"}</Label><Input id="cv-note" value={reasonNote} onChange={e => setReasonNote(e.target.value)} /></div>
        {askStock && backdated && <StockChoice value={stockChoice} onChange={setStockChoice} idPrefix="cv" needsApproval={waits && stockChoice !== "record"} />}
      </CardContent></Card>}

      <Card><CardContent className="p-4 space-y-2">
        <p className="text-sm font-semibold">Ingredients bought</p>
        {lines.map((l, i) => {
          const it = itemById.get(l.inventoryItemId);
          return <div key={i} className="grid grid-cols-[1fr_6rem_7rem_2rem] gap-2 items-end">
            <div className="space-y-1"><Label>Ingredient</Label><SearchableSelect options={itemOptions} value={l.inventoryItemId} onChange={v => setLine(i, { inventoryItemId: v, quantity: "", amount: "", pack: packDefaults })} placeholder="Type to find…" /></div>
            <PackInputs item={it} s={l.pack} quantity={l.quantity} amount={l.amount} idPrefix={`cv-${i}`} onChange={p => setLine(i, p)} />
            <Button variant="ghost" size="icon" aria-label={`Remove line ${i + 1}`} disabled={lines.length === 1} onClick={() => setLines(ls => ls.filter((_, j) => j !== i))}><X className="h-4 w-4" /></Button>
            <PackLineNote item={it} s={l.pack} quantity={l.quantity} amount={l.amount} onChange={p => setLine(i, { pack: p })} recordOnly={recordOnly} idPrefix={`cv-${i}`} />
          </div>;
        })}
        <Button variant="outline" size="sm" onClick={() => setLines(ls => [...ls, emptyLine()])}><Plus className="h-4 w-4 mr-1" />Add a line</Button>
        <p className="text-right text-lg font-bold tabular-nums">Total {rs(total)}</p>
        {overWarn && <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm space-y-2">
          <p>This voucher is above {rs(limits.warnAmount)}.{overLimit ? " A single cash payment above this amount may not be accepted as a business cost; ask your accountant." : ""}</p>
          <div className="space-y-1"><Label htmlFor="cv-big">Why so much in cash without a bill? *</Label><Input id="cv-big" value={bigReason} onChange={e => setBigReason(e.target.value)} /></div>
        </div>}
      </CardContent></Card>
      {dup && <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 flex flex-wrap items-center gap-2">
        <span className="flex-1 min-w-[12rem]">{dup}</span>
        <Button size="sm" variant="outline" onClick={() => setDup(null)}>Cancel</Button>
        <Button size="sm" disabled={saving} onClick={() => save(true)}>Save anyway</Button>
      </div>}
      <div className="flex justify-end items-center gap-2 flex-wrap">
        <Why className="text-right" text={!saving && (!where ? "Type where or from whom it was bought first." : !lines.some(l => l.inventoryItemId && sendOf(l).quantity > 0 && sendOf(l).amount > 0) ? "Add an ingredient with its quantity and amount." : stopped ? "Fix or confirm the marked line first (above)." : reason === "other" && !reasonNote.trim() ? "Say why there is no bill first." : overWarn && !bigReason.trim() ? "Say why so much was paid in cash (above)." : paidFrom === "bank" && !bank ? "Choose which LHC bank account paid." : askStock && backdated && !stockChoice ? "Choose whether this old purchase adds to the stock (above)." : missingPieces || fixProblem || null)} />
        <Button disabled={!canSave || saving} onClick={() => save()}>{saving ? "Saving…" : fixMode === "correct" ? `Save correction (${rs(total)})` : fixMode === "add" ? `Add items to voucher (${rs(total)})` : fixMode === "request" ? `Save changes (${rs(total)})` : waits ? "Send for approval" : recordOnly ? "Record old purchase" : "Save cash voucher"}</Button>
      </div>
    </div>
  );
}

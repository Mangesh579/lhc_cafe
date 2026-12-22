// New purchase bill (GRN). Admin and accountant only. Saving adds stock, updates costing, books the expense and
// the supplier payable, all at once on the server. Bills cannot be edited afterwards; void them instead.
import { Why } from "@/components/ui/why";
import { PageHelp } from "@/components/ui/page-help";
import { askConfirm, askText } from "@/components/ui/ask";
import { useAccess } from "@/lib/access";
import { useState, useEffect, useMemo } from "react";
import { useLocation, useSearch } from "wouter";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/auth";
import { SearchableSelect } from "@/components/SearchableSelect";
import { apiJson } from "@/lib/expenseApi";
import { round2, rs } from "@/lib/payments";
import { Plus, X } from "lucide-react";
import { StockChoice, StockLabel, stockChoiceBody, approvesDepts, type StockChoiceValue } from "@/components/StockChoice";
import { CashVoucherForm } from "@/components/CashVoucherForm";
import { PackInputs, PackLineNote, lineToSend, lineStopped, applyServerFlags, packDefaults, piecesMissing, type PackState } from "@/components/PurchaseLinePack";

const nepalToday = () => new Date(Date.now() + 345 * 60000).toISOString().slice(0, 10);
const SELECT = "h-9 rounded-md border border-input bg-background px-2 text-sm w-full";
type Line = { inventoryItemId: string; quantity: string; amount: string; vatAmount: string; pack: PackState };
const emptyLine = (id = ""): Line => ({ inventoryItemId: id, quantity: "", amount: "", vatAmount: "", pack: packDefaults });

export default function PurchaseBill() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  const search = useSearch();
  const role = (user?.role as string | undefined) ?? "";
  const acc = useAccess();
  const canPost = acc.can("purchases", "edit"); // page access: the role's bundles
  // migration 043: a role with a department's stock and ingredients (edit) enters a bill for that department (Build 10: from the
  // grid; by default the head chef for the kitchen, the head barista for drinks); it waits for the admin, the accountant or a
  // supervisor, and nothing changes until it is approved
  const myDepts = canPost ? [] : acc.requestDepts;
  const requestMode = myDepts.length > 0;
  // Build 13 A2: a purchase without a bill (cash voucher): "Record a purchase without a bill", or sent for approval like a bill
  const canCv = acc.can("purchases", "cash_voucher_add") || requestMode;
  const allowed = canPost || requestMode || canCv;
  const [kind, setKind] = useState<"bill" | "cv">(new URLSearchParams(search).get("kind") === "cv" || !(canPost || requestMode) ? "cv" : "bill");
  const [mine, setMine] = useState<any[]>([]);
  // Build 19: a role that enters bills but approves neither department's sends what adds to stock for approval, so it sees its own
  const approvesAll = approvesDepts(acc.can, ["kitchen", "drink"]);
  const showMine = requestMode || (canPost && !approvesAll);
  const loadMine = () => { if (showMine) apiJson("/purchase-bills/requests?status=all").then(setMine).catch(() => setMine([])); };
  useEffect(() => { loadMine(); }, [showMine]);
  const backTo = requestMode ? "/inventory" : "/suppliers";

  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [items, setItems] = useState<any[]>([]);
  const [supplierId, setSupplierId] = useState("");
  const [pan, setPan] = useState("");
  const [billNumber, setBillNumber] = useState("");
  const [billDate, setBillDate] = useState(nepalToday());
  const [terms, setTerms] = useState<"credit" | "cash">("credit");
  const [creditDays, setCreditDays] = useState("0");
  const [paidVia, setPaidVia] = useState("drawer");
  const [reference, setReference] = useState("");
  const [bankAccount, setBankAccount] = useState("");
  const [costMethod, setCostMethod] = useState("average");
  const [vatMode, setVatMode] = useState<"none" | "bill" | "line">("none");
  const [billVat, setBillVat] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<Line[]>([emptyLine()]);
  const [duplicate, setDuplicate] = useState<any | null>(null);
  const [saving, setSaving] = useState(false);
  const [stockChoice, setStockChoice] = useState<StockChoiceValue>("");

  useEffect(() => {
    if (!allowed) return;
    (async () => {
      try {
        const [s, inv] = await Promise.all([apiJson("/suppliers"), apiJson("/inventory")]);
        setSuppliers(s.filter((x: any) => x.active && x.supplierType === "goods"));
        setItems(requestMode ? inv.filter((i: any) => myDepts.includes(i.department === "kitchen" ? "kitchen" : "drink")) : inv);
        const pre = new URLSearchParams(search).get("item");
        if (pre) setLines([emptyLine(pre)]);
      } catch (e: any) { toast({ title: "Failed to load", description: e?.error, variant: "destructive" }); }
    })();
  }, [allowed]);

  const supplier = suppliers.find(s => String(s.id) === supplierId);
  const pickSupplier = (id: string) => {
    setSupplierId(id);
    const s = suppliers.find(x => String(x.id) === id);
    if (s) { setPan(s.pan); setCreditDays(String(s.creditDays ?? 0)); }
  };

  // Duplicate check as the bill number or PAN is typed
  useEffect(() => {
    if (!/^\d{9}$/.test(pan.replace(/[\s-]/g, "")) || !billNumber.trim()) { setDuplicate(null); return; }
    const t = setTimeout(async () => {
      try { setDuplicate((await apiJson(`/purchase-bills/check?pan=${encodeURIComponent(pan)}&billNumber=${encodeURIComponent(billNumber)}`)).duplicate); } catch { /* ignore */ }
    }, 300);
    return () => clearTimeout(t);
  }, [pan, billNumber]);

  const itemById = useMemo(() => new Map(items.map(i => [String(i.id), i])), [items]);
  const itemOptions = useMemo(() => items.map(i => ({ value: String(i.id), label: `${i.name} (${i.unit}, ${i.department === "drink" ? "drink" : "kitchen"})` })), [items]);
  // Build 18: a line in packs is sent as packs x pack size at the rate per pack (lineToSend)
  const sendOf = (l: Line) => lineToSend(itemById.get(l.inventoryItemId), l.pack, l.quantity, l.amount);
  const subtotal = round2(lines.reduce((s, l) => s + (sendOf(l).amount || 0), 0));
  const stopped = lines.some(l => lineStopped(itemById.get(l.inventoryItemId), l.pack, l.quantity, l.amount, vatMode === "line" ? (parseFloat(l.vatAmount) || 0) : 0));
  const vat = vatMode === "bill" ? round2(parseFloat(billVat) || 0) : vatMode === "line" ? round2(lines.reduce((s, l) => s + (parseFloat(l.vatAmount) || 0), 0)) : 0;
  const total = round2(subtotal + vat);
  const due = terms === "credit" ? new Date(new Date(`${billDate}T00:00:00Z`).getTime() + (parseInt(creditDays) || 0) * 864e5).toISOString().slice(0, 10) : billDate;
  const panDiffers = supplier && pan.replace(/[\s-]/g, "") !== supplier.pan;
  // Build 19: dated before today the bill says whether it adds to stock; adding to stock without the approve action waits
  const backdated = billDate < nepalToday();
  const recordOnly = backdated && stockChoice === "record";
  // Build 20: a per-piece ingredient needs its pieces counted before the bill is saved
  const missingPieces = lines.map(l => piecesMissing(itemById.get(l.inventoryItemId), l.pack, l.quantity, recordOnly)).find(Boolean) ?? null;
  const billDepts = lines.map(l => itemById.get(l.inventoryItemId)?.department).filter(Boolean) as string[];
  const waits = requestMode || (!recordOnly && !approvesDepts(acc.can, billDepts));

  const setLine = (i: number, patch: Partial<Line>) => setLines(ls => ls.map((l, j) => j === i ? { ...l, ...patch } : l));

  const body = () => ({
        supplierId: Number(supplierId), pan, billNumber, billDate, terms, creditDays: parseInt(creditDays) || 0,
        paidVia: terms === "cash" ? paidVia : undefined, paymentReference: terms === "cash" ? reference : undefined,
        paidFromAccount: terms === "cash" && paidVia !== "drawer" ? bankAccount : undefined,
        billType: vat > 0 ? "vat" : "pan",
        costMethod, notes, billVat: vatMode === "bill" ? (parseFloat(billVat) || 0) : undefined,
        lines: lines.filter(l => l.inventoryItemId).map(l => ({ inventoryItemId: Number(l.inventoryItemId), ...sendOf(l), vatAmount: vatMode === "line" ? (parseFloat(l.vatAmount) || 0) : undefined })),
        ...stockChoiceBody(backdated, stockChoice),
  });
  // the server's price check (it knows the cost when this screen does not): mark the lines it stopped
  const serverStopped = (e: any) => { const marked = applyServerFlags(lines, e); if (marked) setLines(marked); return !!marked; };
  const sendForApproval = async () => {
    if (!(await askConfirm({ title: `Send bill ${billNumber} for approval?`, body: `From ${supplier?.name ?? "?"} for ${rs(total)}.\n\nNothing changes (stock, supplier, expenses) until the admin, the accountant or a supervisor approves it.${recordOnly ? "\nWhen approved it is only recorded: the stock is not changed." : ""}`, confirm: "Send for approval" }))) return;
    setSaving(true);
    try {
      await apiJson("/purchase-bills/requests", "POST", body());
      toast({ title: "Sent for approval", description: "Stock is updated when it is approved." });
      setBillNumber(""); setLines([emptyLine()]); setNotes(""); setBillVat(""); setDuplicate(null); setStockChoice(""); loadMine();
    } catch (e: any) { serverStopped(e); toast({ title: "Not sent", description: e?.error, variant: "destructive" }); }
    finally { setSaving(false); }
  };
  const cancelMine = async (r: any) => {
    const reason = await askText({ title: `Cancel bill ${r.billNumber}?`, body: "The request leaves the approval list.", label: "Reason", confirm: "Cancel request", cancel: "Keep request", danger: true });
    if (!reason?.trim()) return;
    try { await apiJson(`/purchase-bills/requests/${r.id}/cancel`, "POST", { reason }); loadMine(); } catch (e: any) { toast({ title: "Not cancelled", description: e?.error, variant: "destructive" }); }
  };
  const save = async () => {
    if (requestMode) return sendForApproval();
    const from = `From ${supplier?.name ?? "?"} for ${rs(total)}.\n\n`;
    if (!(await askConfirm(waits
      ? { title: `Send purchase bill ${billNumber} for approval?`, body: from + "It adds to stock, so it waits: nothing changes (stock, supplier, expenses) until the admin, the accountant or a supervisor approves it.", confirm: "Send for approval" }
      : recordOnly
      ? { title: `Record old bill ${billNumber}?`, body: from + "What is owed or paid, the expense and VAT are recorded. The stock, the cost per unit and the Stock Log do not change (the stock was already counted). The bill cannot be edited afterwards; only voided.", confirm: "Record old bill" }
      : { title: `Save purchase bill ${billNumber}?`, body: from + "Stock and costs are updated now. The bill cannot be edited afterwards; only voided.", confirm: "Save bill" }))) return;
    setSaving(true);
    try {
      // 5a: a bill with VAT is a VAT bill (its VAT goes to Input VAT from the VAT switch-on date; until then it is part of the cost)
      const b = await apiJson("/purchase-bills", "POST", body());
      if (b?.sentForApproval) { // Build 19: the server sent it for approval (adds to stock, no approve action)
        toast({ title: "Sent for approval", description: "Stock is updated when it is approved." });
        setBillNumber(""); setLines([emptyLine()]); setNotes(""); setBillVat(""); setDuplicate(null); setStockChoice(""); loadMine();
        return;
      }
      toast({ title: `Purchase bill ${b.pjNumber} saved`, description: `${rs(b.total)} · ${b.addsToStock === false ? "recorded only, stock not changed" : "stock and costs updated"}${b.terms === "credit" ? ` · due ${b.dueDate}` : ""}.` });
      setLocation(`/suppliers?bill=${b.id}`);
    } catch (e: any) { serverStopped(e); toast({ title: "Not saved", description: e?.error, variant: "destructive" }); }
    finally { setSaving(false); }
  };

  if (!allowed) return <div className="p-8 text-center text-muted-foreground">Only the admin or the accountant can enter purchase bills (the head chef and head barista send theirs for approval).</div>;
  const title = kind === "cv" ? "New purchase without a bill" : "New purchase bill";

  return (
    <div className="p-4 md:p-6 max-w-4xl mx-auto space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <h1 className="text-2xl md:text-3xl font-serif font-bold">{title}</h1>
        <Button variant="outline" size="sm" onClick={() => setLocation(backTo)}>{requestMode ? "Back to Inventory" : "Back to Suppliers"}</Button>
      </div>
      <PageHelp>
        <p>Type a purchase of stock here, line by line, as it is on the seller's bill: the supplier, their PAN, the bill number and date. The bill goes to the supplier's account and the purchase register, and the stock goes up by what was bought (for a role that cannot approve purchases, after the bill is approved). An old bill whose goods were already counted can be only recorded.</p>
        <p>No bill (a market seller, a small shop): choose &quot;No bill: cash voucher&quot;. Bills cannot be edited later; a wrong one is voided and entered again.</p>
      </PageHelp>
      {canCv && (canPost || requestMode) && <div className="inline-flex rounded-md border p-0.5 bg-muted/30" role="tablist" aria-label="Is there a bill?">
        {([["bill", "I have the seller's bill"], ["cv", "No bill: cash voucher"]] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={kind === k} onClick={() => setKind(k)}
          className={`px-3 py-1.5 text-sm rounded transition-colors ${kind === k ? "bg-background shadow-sm font-medium" : "text-muted-foreground"}`}>{l}</button>)}
      </div>}
      {kind === "cv" ? <CashVoucherForm items={items} suppliers={suppliers} requestMode={requestMode && !canPost} onSent={loadMine} /> : <>
      {requestMode && <p className="text-sm rounded-md border border-amber-300 bg-amber-50 dark:bg-amber-950/30 px-3 py-2">You enter {myDepts.map(d => d === "kitchen" ? "kitchen" : "drinks").join(" or ")} bills for approval{myDepts.length > 1 ? " (one department per bill)" : ""}. Nothing changes (stock, supplier, expenses) until the admin, the accountant or a supervisor approves it.</p>}

      <Card><CardContent className="p-4 grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="space-y-1 md:col-span-2"><Label>Supplier *</Label>
          <SearchableSelect options={suppliers.map(s => ({ value: String(s.id), label: `${s.name} · PAN ${s.pan}` }))} value={supplierId} onChange={pickSupplier} placeholder="Type to find a supplier…" />
          {suppliers.length === 0 && <p className="text-sm text-muted-foreground">No suppliers yet. Add one on the Suppliers page first.</p>}
        </div>
        <div className="space-y-1"><Label>PAN/VAT no. *</Label><Input value={pan} onChange={e => setPan(e.target.value)} placeholder="9 digits" />
          {panDiffers && <p className="text-sm text-amber-700">Differs from {supplier.name}&apos;s PAN ({supplier.pan}). This bill will keep the number you entered.</p>}</div>
        <div className="space-y-1"><Label>Supplier&apos;s bill no. *</Label><Input value={billNumber} onChange={e => setBillNumber(e.target.value)} />
          {duplicate && <p className="text-xs text-red-600">Already entered as {duplicate.pjNumber} ({duplicate.billDate}).</p>}</div>
        <div className="space-y-1"><Label htmlFor="pb-date">Bill date (on the bill) *</Label><Input id="pb-date" type="date" value={billDate} max={nepalToday()} onChange={e => { setBillDate(e.target.value); setStockChoice(""); }} /></div>
        <div className="space-y-1"><Label>Payment</Label>
          <select className={SELECT} value={terms} onChange={e => setTerms(e.target.value as any)}><option value="credit">Credit (pay later)</option><option value="cash">Paid now</option></select></div>
        {terms === "credit" ? (
          <div className="space-y-1"><Label>Credit days</Label><Input type="number" min="0" max="365" value={creditDays} onChange={e => setCreditDays(e.target.value)} />
            <p className="text-xs text-muted-foreground">Due {due}</p></div>
        ) : (
          <>
            <div className="space-y-1"><Label>Paid from</Label>
              <select className={SELECT} value={paidVia} onChange={e => setPaidVia(e.target.value)}>
                <option value="drawer">Cash drawer</option><option value="cheque">Cheque</option><option value="online">Online transfer</option>
              </select>
              {paidVia === "drawer" && <p className="text-sm text-muted-foreground">Shows as a payout in that day&apos;s cash drawer.</p>}</div>
            {paidVia !== "drawer" && <div className="space-y-1"><Label>{paidVia === "cheque" ? "Cheque no. *" : "Transaction ref. *"}</Label><Input value={reference} onChange={e => setReference(e.target.value)} /></div>}
            {paidVia !== "drawer" && <div className="space-y-1"><Label>Paid from account *</Label>
              <select className={SELECT} value={bankAccount} onChange={e => setBankAccount(e.target.value)}>
                <option value="">Choose…</option><option value="nabil">Nabil Bank</option><option value="hbl">HBL</option>
              </select></div>}
          </>
        )}
        {backdated && <StockChoice value={stockChoice} onChange={setStockChoice} idPrefix="pb" needsApproval={requestMode || !approvesDepts(acc.can, billDepts)} />}
      </CardContent></Card>

      <Card><CardContent className="p-0">
        <div className="flex items-center justify-between px-4 py-3 bg-muted/40 flex-wrap gap-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Items</p>
          <div className="flex items-center gap-2 text-xs">
            <span>VAT on the bill:</span>
            <select className="h-8 rounded-md border border-input bg-background px-2 text-xs" value={vatMode} onChange={e => setVatMode(e.target.value as any)}>
              <option value="none">None</option><option value="bill">One amount for the bill</option><option value="line">Per line</option>
            </select>
            <span className="text-muted-foreground">{vat > 0 ? "VAT bill: Input VAT once LHC is VAT registered; until then part of the cost" : "PAN bill"}</span>
          </div>
        </div>
        <div className="divide-y">
          {lines.map((l, i) => {
            const it = itemById.get(l.inventoryItemId);
            return (
              <div key={i} className="p-3 grid grid-cols-12 gap-2 items-end">
                <div className="col-span-12 md:col-span-5 space-y-1"><Label>Ingredient</Label>
                  <SearchableSelect options={itemOptions} value={l.inventoryItemId} onChange={v => setLine(i, { inventoryItemId: v, quantity: "", amount: "", pack: packDefaults })} placeholder="Type to find…" /></div>
                <div className="col-span-8 md:col-span-4 grid grid-cols-2 gap-2 items-start">
                  <PackInputs item={it} s={l.pack} quantity={l.quantity} amount={l.amount} idPrefix={`pb-${i}`} onChange={p => setLine(i, p)} /></div>
                {vatMode === "line"
                  ? <div className="col-span-3 md:col-span-2 space-y-1"><Label>VAT (Rs.)</Label><Input type="number" min="0" step="0.01" value={l.vatAmount} onChange={e => setLine(i, { vatAmount: e.target.value })} /></div>
                  : <div className="col-span-3 md:col-span-2" />}
                <div className="col-span-1 text-right">{lines.length > 1 && <Button aria-label="Remove this line" size="icon" variant="ghost" className="h-9 w-9" onClick={() => setLines(ls => ls.filter((_, j) => j !== i))}><X className="w-4 h-4" /></Button>}</div>
                <PackLineNote item={it} s={l.pack} quantity={l.quantity} amount={l.amount} extraCost={vatMode === "line" ? (parseFloat(l.vatAmount) || 0) : 0} onChange={p => setLine(i, { pack: p })} recordOnly={recordOnly} idPrefix={`pb-${i}`} />
              </div>
            );
          })}
        </div>
        <div className="p-3 flex items-center justify-between flex-wrap gap-3 border-t">
          <Button size="sm" variant="outline" className="gap-1" onClick={() => setLines(ls => [...ls, emptyLine()])}><Plus className="w-4 h-4" /> Add item</Button>
          <div className="text-right text-sm space-y-1">
            <div>Subtotal {rs(subtotal)}</div>
            {vatMode === "bill" && <div className="flex items-center gap-2 justify-end">VAT <Input type="number" min="0" step="0.01" className="h-8 w-28" value={billVat} onChange={e => setBillVat(e.target.value)} /></div>}
            {vatMode === "line" && <div>VAT {rs(vat)}</div>}
            <div className="font-semibold text-base">Total {rs(total)}</div>
          </div>
        </div>
      </CardContent></Card>

      <Card><CardContent className="p-4 grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
        <div className="space-y-1"><Label>New cost per unit</Label>
          <select className={SELECT} value={costMethod} onChange={e => setCostMethod(e.target.value)}>
            <option value="average">Weighted average of stock and this bill (recommended)</option><option value="last">This bill&apos;s price</option>
          </select>
          <p className="text-sm text-muted-foreground">{recordOnly ? "Not used: an old bill only recorded leaves the cost per unit as it is." : "VAT is part of the cost (the cafe is not VAT registered). An older bill never replaces a newer price."}</p></div>
        <div className="space-y-1"><Label>Note</Label><Input value={notes} onChange={e => setNotes(e.target.value)} /></div>
      </CardContent></Card>

      <div className="flex justify-end items-center gap-2 flex-wrap">
        {backdated && !stockChoice && <p className="text-sm text-muted-foreground basis-full text-right">Choose whether this old bill adds to the stock (above).</p>}
        <Why className="text-right" text={!saving && (!supplierId ? "Choose the supplier first." : !pan.trim() ? "Type the supplier's PAN first." : !billNumber.trim() ? "Type the bill number first." : duplicate ? "This bill number is already entered for this supplier (see above)." : lines.some(l => l.inventoryItemId && !(parseFloat(l.quantity) > 0)) ? "Each item needs a quantity above 0." : !(total > 0) ? "Add an item and its amount first." : (terms === "cash" && paidVia !== "drawer" && (!reference.trim() || !bankAccount)) ? "Choose the bank account and type the reference first." : stopped ? "Fix or confirm the marked line first (above)." : missingPieces || null)} />
        <Button variant="outline" onClick={() => setLocation(backTo)}>Cancel</Button>
        <Button disabled={saving || !supplierId || !pan.trim() || !billNumber.trim() || !!duplicate || !(total > 0) || (terms === "cash" && paidVia !== "drawer" && (!reference.trim() || !bankAccount)) || lines.some(l => l.inventoryItemId && !(parseFloat(l.quantity) > 0)) || stopped || (backdated && !stockChoice) || !!missingPieces} onClick={save}>
          {saving ? "Saving…" : waits ? `Send for approval (${rs(total)})` : recordOnly ? `Record old bill (${rs(total)})` : `Save bill (${rs(total)})`}
        </Button>
      </div>
      </>}
      {showMine && mine.length > 0 && <Card><CardContent className="p-4 space-y-2">
        <p className="font-semibold">My bills sent for approval</p>
        <ul className="divide-y text-sm">{mine.map(r => <li key={r.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
          <span>{r.billDate} · {r.supplierName} · {r.kind === "cash_voucher" ? "no bill (cash voucher)" : `bill ${r.billNumber}`} · {rs(r.total)}{r.decisionReason ? <span className="text-muted-foreground"> · {r.decisionReason}</span> : null} <StockLabel addsToStock={r.addsToStock} items={r.lines?.length ?? 0} /></span>
          <span className="flex items-center gap-2"><span className={`rounded px-2 py-0.5 text-xs font-medium ${r.status === "pending" ? "bg-amber-100 text-amber-900" : r.status === "approved" ? "bg-emerald-100 text-emerald-900" : "bg-muted text-muted-foreground"}`}>
            {r.status === "pending" ? "Waiting for approval" : r.status === "approved" ? `Approved by ${r.decidedBy}` : r.status === "rejected" ? `Rejected by ${r.decidedBy}` : "Cancelled"}</span>
            {r.status === "pending" && <Button size="sm" variant="ghost" onClick={() => cancelMine(r)}>Cancel</Button>}</span>
        </li>)}</ul>
      </CardContent></Card>}
    </div>
  );
}

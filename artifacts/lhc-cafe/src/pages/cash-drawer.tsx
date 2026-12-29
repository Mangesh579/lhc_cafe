import { Why } from "@/components/ui/why";
import { askText } from "@/components/ui/ask";
import { useState, useEffect, useCallback } from "react";
import { rs } from "@/lib/payments";
import { useAccess } from "@/lib/access";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { newRequestId } from "@/lib/requestId";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/auth";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { format, addDays } from "date-fns";
import { DIRECT_CATEGORIES, INDIRECT_CATEGORIES, apiJson } from "@/lib/expenseApi";
import { printPettyCashVoucher } from "@/lib/pettyCash";
import { bsDay, nepalWall } from "@/lib/bsDate";

const money = rs; // QA part 3: one money format (paisa always two digits)

const SELECT = "h-9 rounded-md border border-input bg-background px-2 text-sm w-full";
// D1: refunds of cancelled or credited cash bills, recorded by the cancel or the credit (never added or voided here)
const REFUND: Record<string, { label: string; effect: -1 | 0 | 1 }> = { refund: { label: "Refund from the drawer", effect: -1 }, refund_noted: { label: "Refund (bill paid today, already out of sales)", effect: 0 },
  refund_owner: { label: "Refund paid by the owner (not from the drawer)", effect: 0 }, refund_owner_in: { label: "Refund paid by the owner (the guest's cash stays)", effect: 1 } };
const KINDS = [
  { value: "deposit", label: "Deposit to bank" },
  { value: "owner_draw", label: "Owner withdrawal" },
  { value: "other_in", label: "Other cash in" },
  { value: "other_out", label: "Other cash out" },
];

export default function CashDrawer() {
  const { user } = useAuth();
  const { toast } = useToast();
  const role = user?.role as string | undefined;
  const acc = useAccess();
  const allowed = acc.can("cash_drawer"); // page access: the role's bundles
  const closes = acc.can("cash_drawer", "drawer_close"); // Build 13: closing the day is its own action
  const [date, setDate] = useState(format(nepalWall(), "yyyy-MM-dd"));
  const [d, setD] = useState<any | null>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [openAmt, setOpenAmt] = useState("");
  const [payout, setPayout] = useState({ type: "direct", category: DIRECT_CATEGORIES[0], vendor: "", billNumber: "", amount: "", description: "", requestId: newRequestId() });
  const [move, setMove] = useState({ kind: "deposit", amount: "", description: "", reference: "", bankAccount: "", accountCode: "", requestId: newRequestId() });
  const [closeOpen, setCloseOpen] = useState(false);
  const [counted, setCounted] = useState("");
  const [closeNote, setCloseNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [openEdit, setOpenEdit] = useState<{ amount: string; note: string } | null>(null); // admin: correct the opening cash

  const fail = (e: any, title: string) => toast({ title, description: e?.error, variant: "destructive" });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [day, hist] = await Promise.all([apiJson(`/cash/day?date=${date}`), apiJson("/cash/history")]);
      setD(day); setHistory(hist);
      setOpenAmt(String(day.suggestedOpening ?? 0));
    } catch (e: any) { fail(e, "Failed to load the cash drawer"); }
    finally { setLoading(false); }
  }, [date]);

  useEffect(() => { if (allowed) load(); }, [allowed, load]);

  const shift = (n: number) => setDate(format(addDays(new Date(`${date}T00:00:00`), n), "yyyy-MM-dd"));

  const act = async (fn: () => Promise<any>, ok: string) => {
    setBusy(true);
    try { await fn(); toast({ title: ok }); await load(); }
    catch (e: any) {
      fail(e, "Couldn't save");
      // these two forms never close: once told it was already saved, the person sees the entry in the list and may enter another
      if (e?.alreadySaved) { setPayout(p => ({ ...p, requestId: newRequestId() })); setMove(m => ({ ...m, requestId: newRequestId() })); await load(); }
    }
    finally { setBusy(false); }
  };

  if (!allowed) return <div className="p-8 text-center text-muted-foreground">The cash drawer is for the admin, supervisors, the head barista and the accountant.</div>;
  if (loading && !d) return <p className="p-6 text-sm text-muted-foreground">Loading…</p>;
  if (!d) return null;

  const isOpen = d.status === "open";
  const isClosed = d.status === "closed";
  const noBillNoWhat = !payout.billNumber.trim() && !payout.vendor.trim() && !payout.description.trim();
  const diffLive = counted !== "" ? Math.round((parseFloat(counted) - d.expected) * 100) / 100 : null;

  return (
    <div className="p-4 md:p-6 max-w-5xl mx-auto space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <h1 className="text-2xl md:text-3xl font-serif font-bold">Cash Drawer</h1>
        <div className="flex items-center gap-2">
          <Button aria-label="Previous day" title="Previous day" variant="outline" size="icon" className="h-9 w-9" onClick={() => shift(-1)}><ChevronLeft className="w-4 h-4" /></Button>
          <Input type="date" aria-label="Drawer day" title="Drawer day" className="h-9 w-40" value={date} onChange={e => e.target.value && setDate(e.target.value)} />
          <Button aria-label="Next day" title="Next day" variant="outline" size="icon" className="h-9 w-9" onClick={() => shift(1)}><ChevronRight className="w-4 h-4" /></Button>
        </div>
      </div>

      {d.unclosedBefore?.length > 0 && (
        <p className="text-sm bg-amber-50 text-amber-800 border border-amber-200 rounded-md px-3 py-2">
          Earlier days were never closed: {d.unclosedBefore.slice(-5).join(", ")}. Open each one and close it with a count.
        </p>
      )}
      {d.openingMismatch && (
        <p className="text-sm bg-amber-50 text-amber-800 border border-amber-200 rounded-md px-3 py-2">
          This day opened with {money(d.openingMismatch.opening)}, but {bsDay(d.openingMismatch.previousDay)} ({d.openingMismatch.previousDay}) was counted at {money(d.openingMismatch.previousCount)}. {d.openingLocked ? "This day is already posted, so the accountant corrects the difference with a journal voucher." : <>If the earlier count changed after a reopen, {role === "admin" ? "use Change under Opening cash" : "ask the admin to change the opening cash"}, so the books follow the drawer.</>}
        </p>
      )}
      {d.changedAfterClose !== 0 && (
        <p className="text-sm bg-red-50 text-red-800 border border-red-200 rounded-md px-3 py-2">
          Cash changed by {money(d.changedAfterClose)} after this day was closed (a late cash sale, a cancelled sale or an expense). Ask the admin to reopen the day and count again.
        </p>
      )}

      {d.status === "not_opened" && (
        <Card><CardContent className="p-5 space-y-3">
          <p className="font-medium">This day is not opened yet.</p>
          <div className="flex items-end gap-3 flex-wrap">
            <div className="space-y-1">
              <Label>Opening cash in the drawer (Rs.)</Label>
              <Input type="number" className="w-48" value={openAmt} onChange={e => setOpenAmt(e.target.value)} />
              {d.suggestedFrom && <p className="text-sm text-muted-foreground">Carried from the count on {bsDay(d.suggestedFrom)} ({d.suggestedFrom}).</p>}
            </div>
            <Button disabled={busy} onClick={() => act(() => apiJson("/cash/open", "POST", { date, openingBalance: parseFloat(openAmt) || 0 }), "Day opened")}>Open day</Button>
          </div>
        </CardContent></Card>
      )}

      {d.status !== "not_opened" && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Card><CardContent className="p-4"><p className="text-sm text-muted-foreground">Opening cash</p><p className="text-lg font-bold">{money(d.opening)}</p>
              {role === "admin" && !d.openingLocked && <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => setOpenEdit({ amount: String(d.opening), note: "" })}>Change</Button>}
              {(d.openingChanges ?? []).length > 0 && <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground" aria-label="Opening cash changes">
                {d.openingChanges.map((c: any, i: number) => <li key={i}>{money(c.from)} → {money(c.to)} by {c.by} on {format(new Date(c.at), "d MMM, h:mm a")}: {c.note}</li>)}
              </ul>}
            </CardContent></Card>
            <Card><CardContent className="p-4"><p className="text-sm text-muted-foreground">Cash sales</p><p className="text-lg font-bold">{money(d.salesTotal)}</p><p className="text-xs text-muted-foreground">{d.cashSales.length} {d.cashSales.length === 1 ? "bill" : "bills"}{(d.receiptsTotal ?? 0) > 0 ? ` · + ${money(d.receiptsTotal)} from credit customers` : ""}</p></CardContent></Card>
            <Card><CardContent className="p-4"><p className="text-sm text-muted-foreground">Paid out of the drawer</p><p className="text-lg font-bold">{money(d.payoutsTotal + (d.supplierPaymentsTotal ?? 0) + (d.feeRefundsTotal ?? 0) + (d.staffCashTotal ?? 0) + d.otherOut)}</p>{(d.staffCashTotal ?? 0) > 0 && <p className="text-xs text-muted-foreground">incl. Salaries and staff advances {money(d.staffCashTotal)}{(d.staffCash ?? []).length > 0 ? ` (${d.staffCash.map((r: any) => r.voucherNo).join(", ")})` : ""}</p>}{(d.supplierPaymentsTotal ?? 0) > 0 && <p className="text-xs text-muted-foreground">incl. {money(d.supplierPaymentsTotal)} to suppliers</p>}{(d.feeRefundsTotal ?? 0) > 0 && <p className="text-xs text-muted-foreground">incl. {money(d.feeRefundsTotal)} course fee refunds ({(d.feeRefunds ?? []).map((r: any) => r.cvNo).join(", ")})</p>}</CardContent></Card>
            <Card><CardContent className="p-4"><p className="text-sm text-muted-foreground">Bank deposits and owner</p><p className="text-lg font-bold">{money(d.deposits + d.ownerDraws)}</p></CardContent></Card>
          </div>
          <Card className="bg-primary text-primary-foreground border-none"><CardContent className="p-4 flex flex-wrap items-end justify-between gap-3">
            <div><p className="text-sm opacity-80">Expected cash in the drawer</p><p className="text-2xl font-bold">{money(d.expected)}</p></div>
            {isClosed && (
              <div className="text-right"><p className="text-sm opacity-80">Counted at close</p><p className="text-xl font-bold">{money(parseFloat(d.record.countedClosing))}</p>
                <p className="text-sm">{Math.abs(parseFloat(d.record.difference)) < 0.005 ? "Matched" : `${parseFloat(d.record.difference) < 0 ? "Short" : "Over"} ${money(Math.abs(parseFloat(d.record.difference)))}`}</p></div>
            )}
          </CardContent></Card>
          {isClosed && d.record.note && <p className="text-xs text-muted-foreground">Note: {d.record.note}</p>}

          {isOpen && (
            <div className="grid md:grid-cols-2 gap-4">
              <Card><CardContent className="p-4 space-y-2">
                <p className="text-sm font-semibold">Petty cash payout</p>
                <p className="text-sm text-muted-foreground">Gets its own CV number (print it and have it signed). Also recorded as an expense.</p>
                <div className="grid grid-cols-2 gap-2">
                  <select className={SELECT} value={payout.type} onChange={e => setPayout({ ...payout, type: e.target.value, category: (e.target.value === "direct" ? DIRECT_CATEGORIES : INDIRECT_CATEGORIES)[0] })}>
                    <option value="direct">Direct</option><option value="indirect">Indirect</option>
                  </select>
                  <Input type="number" placeholder="Amount (Rs.)" value={payout.amount} onChange={e => setPayout({ ...payout, amount: e.target.value })} />
                </div>
                <select className={SELECT} value={payout.category} onChange={e => setPayout({ ...payout, category: e.target.value })}>
                  {(payout.type === "direct" ? DIRECT_CATEGORIES : INDIRECT_CATEGORIES).map(c => <option key={c} value={c}>{c}</option>)}
                </select>
                <div className="grid grid-cols-2 gap-2">
                  <Input placeholder="Paid to" value={payout.vendor} onChange={e => setPayout({ ...payout, vendor: e.target.value })} />
                  <Input placeholder="Bill number (if any)" value={payout.billNumber} onChange={e => setPayout({ ...payout, billNumber: e.target.value })} />
                </div>
                <Input placeholder="What was it for (e.g. coriander)" value={payout.description} onChange={e => setPayout({ ...payout, description: e.target.value })} />
                <Button size="sm" disabled={busy || !(parseFloat(payout.amount) > 0) || noBillNoWhat} onClick={() => act(async () => {
                  const r = await apiJson("/cash/payout", "POST", { date, ...payout, billNumber: payout.billNumber.trim(), amount: parseFloat(payout.amount) });
                  setPayout({ ...payout, amount: "", vendor: "", billNumber: "", description: "", requestId: newRequestId() });
                  printPettyCashVoucher({ voucherNo: r.voucherNo, date: r.expenseDate, category: r.category, vendor: r.vendor, description: r.description, billNumber: r.billNumber, amount: parseFloat(r.amount), createdBy: r.createdBy });
                }, "Payout recorded")}>Record payout and print CV</Button>
                {noBillNoWhat && parseFloat(payout.amount) > 0 && <p className="text-sm text-red-600">No bill: enter who was paid or what it was for.</p>}
                <Why text={!busy && !(parseFloat(payout.amount) > 0) && "Type the amount first."} />
              </CardContent></Card>

              <Card><CardContent className="p-4 space-y-2">
                <p className="text-sm font-semibold">Other cash movement</p>
                <select className={SELECT} value={move.kind} onChange={e => setMove({ ...move, kind: e.target.value })}>
                  {KINDS.map(k => <option key={k.value} value={k.value}>{k.label}</option>)}
                </select>
                {move.kind === "deposit" && <select className={SELECT} value={move.bankAccount} onChange={e => setMove({ ...move, bankAccount: e.target.value })}><option value="">Deposited into which bank? *</option><option value="nabil">Nabil Bank</option><option value="hbl">HBL</option></select>}
                {(move.kind === "other_in" || move.kind === "other_out") && <select className={SELECT} value={move.accountCode} onChange={e => setMove({ ...move, accountCode: e.target.value })}>
                  <option value="">Account *</option><option value="4200">4200 Other income</option><option value="7100">7100 Other expenses</option><option value="3000">3000 Owner's capital</option><option value="3100">3100 Drawings</option></select>}
                <Input type="number" placeholder="Amount (Rs.)" value={move.amount} onChange={e => setMove({ ...move, amount: e.target.value })} />
                <Input placeholder="Description" value={move.description} onChange={e => setMove({ ...move, description: e.target.value })} />
                <Input placeholder="Reference (deposit slip no.)" value={move.reference} onChange={e => setMove({ ...move, reference: e.target.value })} />
                <Button size="sm" disabled={busy || !(parseFloat(move.amount) > 0) || (move.kind === "deposit" && !move.bankAccount) || ((move.kind === "other_in" || move.kind === "other_out") && !move.accountCode)} onClick={() => act(async () => { await apiJson("/cash/movements", "POST", { date, ...move, amount: parseFloat(move.amount) }); setMove({ ...move, amount: "", description: "", reference: "", requestId: newRequestId() }); }, "Movement recorded")}>Record movement</Button>
                <Why text={!busy && (!(parseFloat(move.amount) > 0) ? "Type the amount first." : move.kind === "deposit" && !move.bankAccount ? "Choose the bank first." : (move.kind === "other_in" || move.kind === "other_out") && !move.accountCode ? "Choose the account first." : null)} />
              </CardContent></Card>
            </div>
          )}

          <Card><CardContent className="p-0">
            <p className="text-sm font-semibold uppercase tracking-wider text-muted-foreground px-4 py-3 bg-muted/40">Today's drawer entries</p>
            <table className="w-full text-sm">
              <tbody className="divide-y">
                {(d.cashReceipts ?? []).map((r: any) => (
                  <tr key={`r${r.id}`}><td className="px-4 py-2">Customer receipt</td><td className="px-4 py-2">{r.voucherNo} · {r.customer}{r.reference ? ` · ${r.reference}` : ""}</td><td className="px-4 py-2 text-right text-green-700">+ {money(r.amount)}</td><td /></tr>
                ))}
                {(d.supplierPayments ?? []).map((p: any) => (
                  <tr key={`s${p.id}`}><td className="px-4 py-2">Supplier payment</td><td className="px-4 py-2">{p.voucherNo} · {p.supplier}</td><td className="px-4 py-2 text-right text-red-600">- {money(p.amount)}</td><td /></tr>
                ))}
                {d.payouts.map((p: any) => (
                  <tr key={`p${p.id}`}><td className="px-4 py-2">Payout</td><td className="px-4 py-2">{p.voucherNo ? <span className="font-medium">{p.voucherNo} · </span> : null}{p.category}{p.vendor ? ` · ${p.vendor}` : ""}{p.description ? ` · ${p.description}` : ""}<span className="text-muted-foreground"> · {p.billNumber ? `Bill ${p.billNumber}` : "No bill"}</span></td><td className="px-4 py-2 text-right text-red-600">- {money(p.amount)}</td>
                    <td className="px-4 py-2 text-right">{p.voucherNo && <Button size="sm" variant="ghost" className="h-7" onClick={() => printPettyCashVoucher({ ...p, date })}>Print CV</Button>}</td></tr>
                ))}
                {d.movements.map((m: any) => (
                  <tr key={`m${m.id}`}>
                    <td className="px-4 py-2">{REFUND[m.kind]?.label ?? KINDS.find(k => k.value === m.kind)?.label ?? m.kind}</td>
                    <td className="px-4 py-2">{m.description ?? ""}{m.reference ? ` · ${m.reference}` : ""}</td>
                    {REFUND[m.kind] ? <td className={`px-4 py-2 text-right ${REFUND[m.kind].effect > 0 ? "text-green-700" : REFUND[m.kind].effect < 0 ? "text-red-600" : "text-muted-foreground"}`}>{REFUND[m.kind].effect > 0 ? "+ " : REFUND[m.kind].effect < 0 ? "- " : ""}{money(parseFloat(m.amount))}{REFUND[m.kind].effect === 0 ? " (no effect)" : ""}</td>
                      : <td className={`px-4 py-2 text-right ${m.kind === "other_in" ? "text-green-700" : "text-red-600"}`}>{m.kind === "other_in" ? "+" : "-"} {money(parseFloat(m.amount))}</td>}
                    <td className="px-4 py-2 text-right">{isOpen && !REFUND[m.kind] && <Button size="sm" variant="ghost" className="text-destructive h-7" onClick={async () => { const reason = await askText({ title: "Void this entry?", body: "The drawer total changes back.", label: "Why void it", confirm: "Void entry", danger: true, undoable: false }); if (reason) act(() => apiJson(`/cash/movements/${m.id}/void`, "POST", { reason }), "Entry voided"); }}>Void</Button>}</td>
                  </tr>
                ))}
                {d.payouts.length === 0 && d.movements.length === 0 && !(d.cashReceipts ?? []).length && <tr><td className="px-4 py-4 text-muted-foreground" colSpan={4}>No receipts, payouts or movements yet.</td></tr>}
              </tbody>
            </table>
          </CardContent></Card>

          <Card><CardContent className="p-0">
            <p className="text-sm font-semibold uppercase tracking-wider text-muted-foreground px-4 py-3 bg-muted/40">Cash sales ({d.cashSales.length})</p>
            <div className="max-h-64 overflow-y-auto">
              <table className="w-full text-sm">
                <tbody className="divide-y">
                  {d.cashSales.map((s: any) => (
                    <tr key={s.id}><td className="px-4 py-1.5">#{s.id}{s.invoice ? ` · ${s.invoice}` : ""}{s.split ? <span className="ml-1.5 text-xs text-muted-foreground">(cash part of a split bill)</span> : null}</td><td className="px-4 py-1.5 text-muted-foreground whitespace-nowrap">{format(nepalWall(s.at), "h:mm a")}</td><td className="px-4 py-1.5 text-right whitespace-nowrap">{money(s.amount)}</td></tr>
                  ))}
                  {d.cashSales.length === 0 && <tr><td className="px-4 py-4 text-muted-foreground">No cash sales yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </CardContent></Card>

          <div className="flex gap-2">
            {isOpen && closes && <Button onClick={() => { setCounted(""); setCloseNote(""); setCloseOpen(true); }}>Close day (count the cash)</Button>}
            {isOpen && !closes && <p className="text-sm text-muted-foreground self-center">Closing the day is done by someone with "Close the drawer at the end of the day".</p>}
            {isClosed && role === "admin" && <Button variant="link" size="sm" className="self-center text-muted-foreground underline" onClick={async () => { const reason = await askText({ title: "Reopen this day?", body: "The day can be changed and closed again.", label: "Why reopen it", confirm: "Reopen day" }); if (reason) act(() => apiJson("/cash/reopen", "POST", { date, reason }), "Day reopened"); }}>Reopen day</Button>}
          </div>
        </>
      )}

      <Card><CardContent className="p-0">
        <p className="text-sm font-semibold uppercase tracking-wider text-muted-foreground px-4 py-3 bg-muted/40">Recent days</p>
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead className="text-xs text-muted-foreground"><tr><th className="px-4 py-2 text-left">Day</th><th className="px-4 py-2 text-right">Opening</th><th className="px-4 py-2 text-right">Expected</th><th className="px-4 py-2 text-right">Counted</th><th className="px-4 py-2 text-right">Difference</th><th className="px-4 py-2 text-left">Status</th></tr></thead>
          <tbody className="divide-y">
            {history.map(h => (
              <tr key={h.day} className="cursor-pointer hover:bg-muted/20" onClick={() => setDate(h.day)}>
                <td className="px-4 py-1.5">{bsDay(h.day)} <span className="text-xs text-muted-foreground">{h.day}</span></td>
                <td className="px-4 py-1.5 text-right">{money(parseFloat(h.openingBalance))}</td>
                <td className="px-4 py-1.5 text-right">{h.expectedClosing != null ? money(parseFloat(h.expectedClosing)) : "—"}</td>
                <td className="px-4 py-1.5 text-right">{h.countedClosing != null ? money(parseFloat(h.countedClosing)) : "—"}</td>
                <td className={`px-4 py-1.5 text-right ${h.difference != null && Math.abs(parseFloat(h.difference)) >= 0.005 ? "text-red-600 font-medium" : ""}`}>{h.difference != null ? money(parseFloat(h.difference)) : "—"}</td>
                <td className="px-4 py-1.5">{h.status}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </CardContent></Card>

      <Dialog open={!!openEdit} onOpenChange={o => !o && setOpenEdit(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>Change the opening cash of {date}</DialogTitle></DialogHeader>
          {openEdit && <form className="space-y-3 py-2" onSubmit={e => { e.preventDefault(); act(async () => { await apiJson("/cash/opening", "POST", { date, openingBalance: parseFloat(openEdit.amount), note: openEdit.note }); setOpenEdit(null); }, "Opening cash changed"); }}>
            <p className="text-sm">Now: <strong>{money(d.opening)}</strong>. The expected cash{isClosed ? " and the difference at close" : ""} are worked out again.</p>
            <div className="space-y-1"><Label htmlFor="oc-amt">New opening cash (Rs.)</Label><Input id="oc-amt" type="number" inputMode="decimal" min="0" step="0.01" value={openEdit.amount} onChange={e => setOpenEdit({ ...openEdit, amount: e.target.value })} autoFocus /></div>
            <div className="space-y-1"><Label htmlFor="oc-note">Why it changes *</Label><Input id="oc-note" maxLength={300} value={openEdit.note} onChange={e => setOpenEdit({ ...openEdit, note: e.target.value })} /></div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpenEdit(null)}>Cancel</Button>
              <Button type="submit" disabled={busy || openEdit.amount === "" || !(parseFloat(openEdit.amount) >= 0) || !openEdit.note.trim()}>Save</Button>
            </DialogFooter>
          </form>}
        </DialogContent>
      </Dialog>

      <Dialog open={closeOpen} onOpenChange={setCloseOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>Close {date}</DialogTitle></DialogHeader>
          <div className="space-y-3 py-2">
            <p className="text-sm">Expected cash in the drawer: <strong>{money(d.expected)}</strong></p>
            <div className="space-y-1"><Label>Cash you counted (Rs.)</Label><Input type="number" value={counted} onChange={e => setCounted(e.target.value)} autoFocus /></div>
            {diffLive != null && (
              <p className={`text-sm font-medium ${Math.abs(diffLive) < 0.005 ? "text-green-700" : "text-red-600"}`}>
                {Math.abs(diffLive) < 0.005 ? "Matches exactly." : diffLive < 0 ? `Short by ${money(-diffLive)}` : `Over by ${money(diffLive)}`}
              </p>
            )}
            {diffLive != null && Math.abs(diffLive) >= 0.005 && (
              <div className="space-y-1"><Label>Explain the difference *</Label><Input value={closeNote} onChange={e => setCloseNote(e.target.value)} /></div>
            )}
            <p className="text-sm text-muted-foreground">The counted amount becomes tomorrow's suggested opening cash. Closing locks the day.</p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCloseOpen(false)}>Cancel</Button>
            <Button disabled={busy || counted === "" || (diffLive != null && Math.abs(diffLive) >= 0.005 && !closeNote.trim())}
              onClick={() => act(async () => { await apiJson("/cash/close", "POST", { date, counted: parseFloat(counted), note: closeNote }); setCloseOpen(false); }, "Day closed")}>Close day</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
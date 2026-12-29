import { useState, useEffect, useCallback } from "react";
import { useAccess } from "@/lib/access";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useRequestId } from "@/lib/requestId";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/auth";
import { Plus, Printer, ArrowLeft } from "lucide-react";
import { apiJson } from "@/lib/expenseApi";
import { RECEIPT_MODES, modeLabel, round2, rs } from "@/lib/payments";
import { printReceiptHtml } from "@/lib/kot";
import { taxableSettled, tdsPrefill, followPrefill, typeTds, tdsWarning, type TdsField } from "@/lib/tdsPrefill";
import { ConvertedMonthlyBills } from "@/components/ConvertedMonthlyBills";
import { InvoiceActionDialog } from "@/components/InvoiceActions";
import { CreditNoteDialog, printNote } from "@/components/CreditNoteDialog";
import { bsDay, dayCount } from "@/lib/bsDate";
import { splitSettled } from "@/lib/receivablesSettled";
import { askConfirm, askText } from "@/components/ui/ask";
import { Why } from "@/components/ui/why";

const SELECT = "h-9 rounded-md border border-input bg-background px-2 text-sm w-full";
const nepalToday = () => new Date(Date.now() + 345 * 60000).toISOString().slice(0, 10);
const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

type Customer = { customerId: number; name: string; phone: string | null; kind?: string; creditLimit: number | null; creditDays: number; ownCreditLimit: number | null; ownCreditDays: number | null; invoiced: number; received: number; balance: number; outstanding: number; cafeOutstanding?: number; unallocated: number; openInvoices: number; overdue: number; oldestDue: string | null };

function printVoucher(r: any) {
  const rows = (r.allocations ?? []).map((a: any) => `<div style="display:flex;justify-content:space-between;"><span>${esc(a.invoiceNumber ?? `Order #${a.orderId}`)}</span><span>Rs. ${Number(a.amount).toFixed(2)}</span></div>`).join("");
  printReceiptHtml(`
    <div style="font-family:monospace;font-size:12px;padding:20px;color:black;background:white;">
      <div style="text-align:center;margin-bottom:10px;border-bottom:2px solid #1a1a1a;padding-bottom:10px;">
        <h2 style="font-size:16px;font-weight:bold;margin:0;">Legendary House Cafe & Barista Coffee School</h2>
        <p style="font-size:11px;margin:2px 0;">Sulimha Durbar, Pimbahal, Nepal</p>
        <p style="font-size:11px;margin:2px 0;">PAN/VAT No: 194139113</p>
        <p style="font-size:11px;font-weight:bold;margin-top:4px;display:inline-block;border:2px solid #1a1a1a;padding:2px 8px;">RECEIPT VOUCHER</p>
      </div>
      <p style="margin:2px 0;font-weight:bold;">Voucher No: ${esc(r.voucherNo)}</p>
      <p style="margin:2px 0;">Date: ${esc(r.receiptDate)}</p>
      <p style="margin:2px 0;">Received from: ${esc(r.customerName)}${r.customerPhone ? ` (${esc(r.customerPhone)})` : ""}</p>
      <p style="margin:2px 0;">Mode: ${esc(modeLabel(r.mode))}${r.reference ? ` · Ref ${esc(r.reference)}` : ""}</p>
      ${r.status === "void" ? `<p style="margin:4px 0;font-weight:bold;">VOID: ${esc(r.voidReason)}</p>` : ""}
      <div style="border-top:1px dashed #999;border-bottom:1px dashed #999;padding:6px 0;margin:8px 0;">
        ${rows || "<p>Not yet set against an invoice (advance).</p>"}
        ${r.unallocated > 0 && rows ? `<div style="display:flex;justify-content:space-between;"><span>Not yet allocated</span><span>Rs. ${Number(r.unallocated).toFixed(2)}</span></div>` : ""}
      </div>
      <div style="display:flex;justify-content:space-between;font-weight:bold;font-size:14px;"><span>AMOUNT RECEIVED</span><span>Rs. ${Number(r.amount).toFixed(2)}</span></div>
      ${Number(r.tdsAmount) > 0 ? `<div style="display:flex;justify-content:space-between;"><span>TDS withheld by the customer${r.tdsReference ? ` (certificate ${esc(r.tdsReference)})` : ""}</span><span>Rs. ${Number(r.tdsAmount).toFixed(2)}</span></div>
      <div style="display:flex;justify-content:space-between;font-weight:bold;"><span>SETTLED</span><span>Rs. ${Number(r.settled).toFixed(2)}</span></div>` : ""}
      ${r.notes ? `<p style="margin-top:6px;font-size:11px;">Note: ${esc(r.notes)}</p>` : ""}
      <div style="margin-top:28px;display:flex;justify-content:space-between;font-size:11px;">
        <div style="width:45%;"><div style="border-bottom:1px solid #1a1a1a;height:24px;"></div><p>Received by (${esc(r.createdBy)})</p></div>
        <div style="width:45%;"><div style="border-bottom:1px solid #1a1a1a;height:24px;"></div><p>Customer</p></div>
      </div>
    </div>`);
}

export default function Receivables() {
  const { user } = useAuth();
  const { toast } = useToast();
  const role = (user?.role as string | undefined) ?? "";
  // page access: the role's bundles; voids, cancelled and moved invoices stay the admin's and the accountant's (fixed)
  const { can } = useAccess();
  const canView = can("receivables");
  const canWrite = can("receivables", "edit");
  const canCredit = can("credit_control", "edit"); // PAN, terms, defaults, TDS certificates
  const canAdmin = ["admin", "accountant"].includes(role);
  const canTds = can("receivables", "receipt_tds"); // TDS a customer withheld, on a receipt

  const [customers, setCustomers] = useState<Customer[]>([]);
  const [settledQ, setSettledQ] = useState(""); // search inside a customer's Settled folder
  const [defaultDays, setDefaultDays] = useState(30);
  const [overdue, setOverdue] = useState<any[]>([]);
  const [receipts, setReceipts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState("customers");
  const [search, setSearch] = useState("");
  const [detail, setDetail] = useState<any | null>(null);

  const [terms, setTerms] = useState<{ id: number; name: string; limit: string; days: string } | null>(null);
  const [defaults, setDefaults] = useState<{ defaultCreditDays: number; defaultCreditLimit: number | null }>({ defaultCreditDays: 15, defaultCreditLimit: null });
  const [defaultsEdit, setDefaultsEdit] = useState<{ days: string; limit: string } | null>(null);

  // Credit note against one invoice: quantity and optional lower amount per item
  const [noteOrderId, setNoteOrderId] = useState<number | null>(null); // the shared credit note dialog

  // New receipt voucher
  const [rvOpen, setRvOpen] = useState(false);
  const [rvCustomer, setRvCustomer] = useState<{ id: number; name: string } | null>(null);
  const [rvQuery, setRvQuery] = useState("");
  const [rvResults, setRvResults] = useState<any[]>([]);
  const [rvDate, setRvDate] = useState(nepalToday());
  const [rvMode, setRvMode] = useState("cash");
  const [rvBank, setRvBank] = useState("");
  const [rvSulimha, setRvSulimha] = useState(""); // H2b slice 3: which of Sulimha's accounts paid (a receipt from Sulimha Durbar)
  const [rvAmount, setRvAmount] = useState("");
  const [rvRef, setRvRef] = useState("");
  // 5c: TDS the customer withheld (admin and accountant; cash or bank only) and its certificate
  const [rvTdsOn, setRvTdsOn] = useState(false);
  const [rvTds, setRvTdsField] = useState<TdsField>({ value: "", typed: false });
  const [rvTdsRef, setRvTdsRef] = useState("");
  // the default TDS rate customers withhold (Settings): a pre-fill only, never applied by itself
  const [tdsRate, setTdsRate] = useState<{ rate: number; confirmed: boolean } | null>(null);
  const [rvNotes, setRvNotes] = useState("");
  const [rvInvoices, setRvInvoices] = useState<any[]>([]);
  const [rvAlloc, setRvAlloc] = useState<Record<string, string>>({});
  // 6a: an open invoice is a cafe credit invoice (orderId) or a course fee invoice (feeInvoiceId)
  const keyOf = (inv: any) => (inv.feeInvoiceId ? `f${inv.feeInvoiceId}` : String(inv.orderId));
  const [rvTarget, setRvTarget] = useState<any | null>(null); // allocating the rest of an existing receipt
  const [busy, setBusy] = useState(false);
  const [invAction, setInvAction] = useState<{ action: "cancel" | "move"; invoice: any } | null>(null);

  const fail = (e: any, title: string) => toast({ title, description: e?.error ?? e?.message, variant: "destructive" });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [c, o, r] = await Promise.all([apiJson("/receivables/customers"), apiJson("/receivables/overdue"), apiJson("/receipts")]);
      setCustomers(c.customers); setDefaultDays(c.defaultCreditDays); setDefaults({ defaultCreditDays: c.defaultCreditDays, defaultCreditLimit: c.defaultCreditLimit }); setOverdue(o.invoices); setReceipts(r);
    } catch (e: any) { fail(e, "Failed to load receivables"); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { if (canView) load(); }, [canView, load]);
  // the hint only (the customer's certificate decides the amount): the rate of a service with a VAT bill
  useEffect(() => { if (canTds || can("accounts")) apiJson("/gl/settings").then((s: any) => setTdsRate({ rate: Number(s.tdsReceivableRate ?? 15), confirmed: !!s.tdsReceivableRateConfirmedAt })).catch(() => {}); }, [canTds]); // eslint-disable-line react-hooks/exhaustive-deps

  const openDetail = async (id: number) => {
    try { setDetail(await apiJson(`/receivables/customers/${id}`)); } catch (e: any) { fail(e, "Failed to load the customer"); }
  };

  const searchCustomers = async (q: string) => {
    try { setRvResults(await apiJson(`/accounts/customers?search=${encodeURIComponent(q)}`)); } catch { setRvResults([]); }
  };

  const loadInvoices = async (customerId: number, preset: Record<string, string> = {}) => {
    try { setRvInvoices(await apiJson(`/receivables/open-invoices?customerId=${customerId}`)); } catch { setRvInvoices([]); }
    setRvAlloc(preset);
  };
  // owner, 2026-12-13: "Receive payment" on an open invoice: the same receipt, that invoice chosen, its balance filled in
  // (editable, up to the balance; the allocation follows the amount)
  const [rvFocus, setRvFocus] = useState<{ key: string; outstanding: number } | null>(null);
  const receiveFor = (cust: { id: number; name: string }, inv: any) => {
    const key = keyOf(inv), out = round2(Number(inv.outstanding));
    openNewReceipt(cust, { [key]: String(out) });
    setRvFocus({ key, outstanding: out }); setRvAmount(String(out));
  };
  const setAmountFollow = (v: string) => {
    setRvAmount(v);
    if (rvFocus) setRvAlloc(a => ({ ...a, [rvFocus.key]: String(round2(Math.min(parseFloat(v) || 0, rvFocus.outstanding))) }));
  };

  const openNewReceipt = (cust?: { id: number; name: string }, preset?: Record<string, string>) => {
    setRvTarget(null); setRvFocus(null);
    setRvCustomer(cust ?? null); setRvQuery(""); setRvResults([]); setRvDate(nepalToday()); setRvMode("cash");
    setRvAmount(""); setRvRef(""); setRvNotes(""); setRvInvoices([]); setRvAlloc({}); setRvTdsOn(false); setRvTdsField({ value: "", typed: false }); setRvTdsRef("");
    if (cust) loadInvoices(cust.id, preset); else searchCustomers("");
    setRvOpen(true);
  };

  const openAllocate = (r: any) => {
    setRvTarget(r); setRvFocus(null);
    setRvCustomer({ id: r.customerId, name: r.customerName });
    setRvAmount(String(r.unallocated)); setRvTdsOn(false); setRvTdsField({ value: "", typed: false }); setRvTdsRef("");
    loadInvoices(r.customerId);
    setRvOpen(true);
  };

  // U7 (QA polish): School's "Record payment" opens here as ?receipt=<customer>&fee=<fee invoice>: the receipt with that invoice chosen
  useEffect(() => {
    const q = new URLSearchParams(window.location.search), cid = Number(q.get("receipt")), fee = Number(q.get("fee"));
    if (!canWrite || !(cid > 0)) return;
    window.history.replaceState(null, "", window.location.pathname);
    (async () => {
      try {
        const d = await apiJson(`/receivables/customers/${cid}`), cust = { id: cid, name: d.customer.name };
        const inv = fee > 0 ? (await apiJson(`/receivables/open-invoices?customerId=${cid}`)).find((i: any) => i.feeInvoiceId === fee) : null;
        if (inv) receiveFor(cust, inv); else openNewReceipt(cust);
      } catch (e: any) { fail(e, "Could not open the receipt"); }
    })();
  }, [canWrite]); // eslint-disable-line react-hooks/exhaustive-deps

  const amountNum = round2(parseFloat(rvAmount) || 0);
  const tdsOk = canTds && !rvTarget && (rvMode === "cash" || rvMode === "bank");
  const tdsNum = tdsOk && rvTdsOn ? round2(parseFloat(rvTds.value) || 0) : 0;
  // the taxable part of the invoices being settled: the whole amount while VAT is off, the amount before VAT once on
  const taxable = taxableSettled(rvInvoices.filter(i => parseFloat(rvAlloc[keyOf(i)] ?? "") > 0)
    .map(i => ({ allocated: parseFloat(rvAlloc[keyOf(i)]) || 0, billTotal: Number(i.billTotal) || 0, vat: Number(i.vatAmount) || 0 })), true);
  const prefill = tdsRate ? tdsPrefill(tdsRate.rate, taxable) : 0;
  const tdsWarn = tdsRate && tdsNum > 0 ? tdsWarning(tdsNum, taxable, tdsRate.rate) : null;
  const settledNum = round2(amountNum + tdsNum); // the receipt settles the money plus the TDS
  const allocTotal = round2(Object.values(rvAlloc).reduce((s, v) => s + (parseFloat(v) || 0), 0));
  useEffect(() => { if (rvTdsOn) setRvTdsField(f => followPrefill(f, prefill)); }, [rvTdsOn, prefill]);
  const autoFill = () => {
    let left = settledNum;
    const next: Record<string, string> = {};
    for (const inv of rvInvoices) {
      if (left <= 0) break;
      const take = round2(Math.min(left, inv.outstanding));
      if (take > 0) { next[keyOf(inv)] = String(take); left = round2(left - take); }
    }
    setRvAlloc(next);
  };

  const rvRequestId = useRequestId(rvOpen);
  const saveReceipt = async () => {
    if (!rvCustomer) return;
    const allocations = Object.entries(rvAlloc).map(([k, v]) => ({ ...(k.startsWith("f") ? { feeInvoiceId: Number(k.slice(1)) } : { orderId: Number(k) }), amount: round2(parseFloat(v) || 0) })).filter(a => a.amount > 0);
    setBusy(true);
    try {
      let r: any;
      if (rvTarget) r = await apiJson(`/receipts/${rvTarget.id}/allocate`, "POST", { allocations });
      else {
        const body = { requestId: rvRequestId, customerId: rvCustomer.id, date: rvDate, mode: rvMode, bankAccount: rvMode === "bank" ? rvBank : undefined, amount: amountNum, reference: rvRef, notes: rvNotes, allocations,
          ...(tdsNum > 0 ? { tdsAmount: tdsNum, tdsReference: rvTdsRef } : {}), ...(rvSulimha ? { sulimhaAccount: rvSulimha } : {}) };
        // step 8: TDS above the default rate is a warning: confirm to save it as typed
        try { r = await apiJson("/receipts", "POST", body); }
        catch (e: any) { if (e?.status === 409 && await askConfirm({ title: "Save the TDS as typed?", body: e.error, confirm: "Save receipt", cancel: "Change the TDS" })) r = await apiJson("/receipts", "POST", { ...body, confirmTdsAbove: true }); else throw e; }
      }
      toast({ title: rvTarget ? "Allocated" : `Receipt ${r.voucherNo} recorded`, description: r.unallocated > 0 ? `${rs(r.unallocated)} is not yet allocated to an invoice.` : undefined });
      setRvOpen(false);
      if (!rvTarget && await askConfirm({ title: "Print the receipt voucher?", confirm: "Print voucher", cancel: "Not now" })) printVoucher(r);
      await load();
      if (detail?.customer?.id === rvCustomer.id) openDetail(rvCustomer.id);
    } catch (e: any) { fail(e, "Couldn't save the receipt"); }
    finally { setBusy(false); }
  };

  // 5c: the customer's TDS certificate, entered when it arrives (no posting changes)
  const setCertificate = async (r: any) => {
    const v = await askText({ title: `TDS certificate for ${r.voucherNo}`, body: `Rs. ${Number(r.tdsAmount).toFixed(2)} withheld. No posting changes.`, label: "Certificate or e-TDS reference", hint: "Leave it empty to remove it.", initial: r.tdsReference ?? "", optional: true, confirm: "Save certificate" });
    if (v === null) return;
    try {
      await apiJson(`/receivables/receipts/${r.id}/tds-reference`, "PATCH", { tdsReference: v });
      toast({ title: v.trim() ? "Certificate saved" : "Certificate removed" });
      await load();
      if (detail?.customer?.id === r.customerId) openDetail(r.customerId);
    } catch (e: any) { fail(e, "Certificate not saved"); }
  };

  const voidReceipt = async (r: any) => {
    const reason = await askText({ title: `Void receipt ${r.voucherNo} (${rs(r.amount)})?`, body: "The invoices it paid will be owed again.", label: "Reason", confirm: "Void receipt", cancel: "Keep receipt", danger: true, undoable: false });
    if (!reason) return;
    try { await apiJson(`/receipts/${r.id}/void`, "POST", { reason }); toast({ title: "Receipt voided" }); await load(); if (detail) openDetail(detail.customer.id); }
    catch (e: any) { fail(e, "Couldn't void"); }
  };

  const saveTerms = async () => {
    if (!terms) return;
    setBusy(true);
    try {
      await apiJson(`/receivables/customers/${terms.id}/terms`, "PATCH", { creditLimit: terms.limit === "" ? null : parseFloat(terms.limit), creditDays: terms.days === "" ? null : parseInt(terms.days) });
      toast({ title: "Credit terms saved" }); setTerms(null); await load(); if (detail) openDetail(detail.customer.id);
    } catch (e: any) { fail(e, "Couldn't save"); }
    finally { setBusy(false); }
  };

  const saveDefaults = async () => {
    if (!defaultsEdit) return;
    setBusy(true);
    try {
      await apiJson("/receivables/settings", "PATCH", { defaultCreditDays: parseInt(defaultsEdit.days), defaultCreditLimit: defaultsEdit.limit === "" ? null : parseFloat(defaultsEdit.limit) });
      toast({ title: "Default credit terms saved" }); setDefaultsEdit(null); await load(); if (detail) openDetail(detail.customer.id);
    } catch (e: any) { fail(e, "Couldn't save"); }
    finally { setBusy(false); }
  };

  const openNote = (orderId: number) => setNoteOrderId(orderId);

  const voidNote = async (n: any) => {
    const reason = await askText({ title: `Void ${n.noteNo} (${rs(n.total)})?`, body: "The amount will be owed again.", label: "Reason", confirm: "Void credit note", cancel: "Keep credit note", danger: true, undoable: false });
    if (!reason) return;
    try { await apiJson(`/credit-notes/${n.id}/void`, "POST", { reason }); toast({ title: "Credit note voided" }); await load(); if (detail) openDetail(detail.customer.id); }
    catch (e: any) { fail(e, "Couldn't void"); }
  };

  if (!canView) return <div className="p-8 text-center text-muted-foreground">Receivables are for the admin, supervisors, the head barista and the accountant.</div>;

  const shown = customers.filter(c => !search.trim() || c.name.toLowerCase().includes(search.toLowerCase()) || (c.phone ?? "").includes(search));
  const totals = customers.reduce((t, c) => ({ balance: t.balance + c.balance, overdue: t.overdue + c.overdue }), { balance: 0, overdue: 0 });

  const ReceiptRows = ({ list, empty = "No receipts yet." }: { list: any[]; empty?: string }) => (
    <table className="w-full text-sm">
      <thead className="bg-muted/50 text-xs text-muted-foreground uppercase tracking-wider"><tr>
        <th className="px-3 py-2 text-left">Voucher</th><th className="px-3 py-2 text-left">Date</th><th className="px-3 py-2 text-left">Customer</th><th className="px-3 py-2 text-left">Mode</th>
        <th className="px-3 py-2 text-right">Amount</th><th className="px-3 py-2 text-left">Allocated to</th><th className="px-3 py-2" />
      </tr></thead>
      <tbody className="divide-y">
        {list.length === 0 && <tr><td colSpan={7} className="px-3 py-6 text-center text-muted-foreground">{empty}</td></tr>}
        {list.map(r => (
          <tr key={r.id} className={r.status === "void" ? "opacity-50 line-through" : ""}>
            <td className="px-3 py-2 whitespace-nowrap font-medium">{r.voucherNo}</td>
            <td className="px-3 py-2 whitespace-nowrap">{r.receiptDate}</td>
            <td className="px-3 py-2">{r.customerName}</td>
            <td className="px-3 py-2">{modeLabel(r.mode)}{r.reference ? <span className="text-xs text-muted-foreground"> · {r.reference}</span> : null}</td>
            <td className="px-3 py-2 text-right">{rs(r.amount)}
              {r.tdsAmount > 0 && <div className="text-xs text-muted-foreground no-underline">+ TDS {rs(r.tdsAmount)} = {rs(r.settled)}</div>}
              {r.tdsAmount > 0 && r.status === "active" && (r.tdsReference
                ? <div className="text-xs text-muted-foreground">Cert. {r.tdsReference}{canCredit && <button type="button" className="ml-1 underline text-primary-text" onClick={() => setCertificate(r)}>change</button>}</div>
                : <div className="text-xs text-amber-700">Waiting for certificate{canCredit && <button type="button" className="ml-1 underline text-primary-text" onClick={() => setCertificate(r)}>add</button>}</div>)}
            </td>
            <td className="px-3 py-2 text-xs">
              {r.allocations.map((a: any) => <div key={a.id}>{a.invoiceNumber ?? `#${a.orderId}`}: {rs(a.amount)}</div>)}
              {r.status === "active" && r.unallocated > 0 && <div className="text-amber-700">{rs(r.unallocated)} not allocated</div>}
              {r.status === "void" && <div className="no-underline">Void: {r.voidReason}</div>}
            </td>
            <td className="px-3 py-2 text-right whitespace-nowrap">
              <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => printVoucher(r)}><Printer className="w-3.5 h-3.5" /></Button>
              {r.status === "active" && r.unallocated > 0 && canWrite && <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => openAllocate(r)}>Allocate</Button>}
              {r.status === "active" && canAdmin && <Button size="sm" variant="ghost" className="h-7 px-2 text-destructive" onClick={() => voidReceipt(r)}>Void</Button>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );

  return (
    <div className="p-4 md:p-6 max-w-6xl mx-auto space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <h1 className="text-2xl md:text-3xl font-serif font-bold">Receivables</h1>
        {canWrite && <Button className="gap-2" onClick={() => openNewReceipt()}><Plus className="w-4 h-4" /> New receipt</Button>}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
        <Card><CardContent className="p-4"><p className="text-sm text-muted-foreground">Owed by customers</p><p className="text-lg font-bold">{rs(totals.balance)}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-sm text-muted-foreground">Overdue</p><p className={`text-lg font-bold ${totals.overdue > 0 ? "text-red-600" : ""}`}>{rs(totals.overdue)}</p></CardContent></Card>
        <Card className="col-span-2 md:col-span-1"><CardContent className="p-4"><p className="text-sm text-muted-foreground">Credit customers</p><p className="text-lg font-bold">{customers.filter(c => c.balance > 0).length}</p></CardContent></Card>
      </div>
      <Card><CardContent className="p-3 flex flex-wrap items-center justify-between gap-2 text-sm">
        <span>Default credit terms for everyone: <strong>{dayCount(defaults.defaultCreditDays)}</strong> · limit <strong>{defaults.defaultCreditLimit != null ? rs(defaults.defaultCreditLimit) : "not set"}</strong>
          <span className="text-sm text-muted-foreground"> (a customer's own terms override these; the limit only warns)</span></span>
        {canCredit && <Button size="sm" variant="outline" onClick={() => setDefaultsEdit({ days: String(defaults.defaultCreditDays), limit: defaults.defaultCreditLimit != null ? String(defaults.defaultCreditLimit) : "" })}>Change defaults</Button>}
      </CardContent></Card>

      {detail ? (
        <div className="space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <Button variant="ghost" size="sm" className="gap-1" onClick={() => setDetail(null)}><ArrowLeft className="w-4 h-4" /> All customers</Button>
            <div className="flex gap-2">
              {canCredit && <Button variant="outline" size="sm" onClick={() => setTerms({ id: detail.customer.id, name: detail.customer.name, limit: detail.customer.creditLimit != null ? String(detail.customer.creditLimit) : "", days: detail.customer.creditDays != null ? String(detail.customer.creditDays) : "" })}>Credit terms</Button>}
              {canWrite && <Button size="sm" onClick={() => openNewReceipt({ id: detail.customer.id, name: detail.customer.name })}>Receive payment</Button>}
            </div>
          </div>
          <Card><CardContent className="p-4 flex flex-wrap gap-x-8 gap-y-2 text-sm">
            <div><p className="text-sm text-muted-foreground">Customer</p><p className="font-semibold">{detail.customer.name} {(detail.customer.kind) === "hotel_guest" && <span className="ml-1 rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-sky-800">hotel guest</span>} <span className="text-muted-foreground font-normal">{detail.customer.phone}</span></p></div>
            {/* 5a: a business customer's PAN (e.g. Sulimha Durbar), printed on its tax invoices once VAT is on */}
            <div><p className="text-sm text-muted-foreground">PAN</p><p className="font-semibold">{detail.customer.pan ?? "—"}
              {canCredit && <button type="button" className="ml-2 text-xs font-normal underline text-primary-text" onClick={async () => {
                const v = await askText({ title: `PAN of ${detail.customer.name}`, label: "PAN (9 digits)", hint: "Leave it empty to remove it.", initial: detail.customer.pan ?? "", optional: true, confirm: "Save PAN" });
                if (v === null) return;
                try { await apiJson(`/receivables/customers/${detail.customer.id}/pan`, "PATCH", { pan: v }); toast({ title: "PAN saved" }); setDetail(await apiJson(`/receivables/customers/${detail.customer.id}`)); }
                catch (e: any) { fail(e, "PAN not saved"); }
              }}>Change</button>}</p></div>
            <div><p className="text-sm text-muted-foreground">Balance</p><p className="font-semibold">{rs(detail.balance?.balance ?? 0)}</p></div>
            <div><p className="text-sm text-muted-foreground">Credit limit</p><p className="font-semibold">{detail.customer.creditLimit != null ? rs(detail.customer.creditLimit) : detail.defaultCreditLimit != null ? `${rs(detail.defaultCreditLimit)} (default)` : "None"}</p></div>
            <div><p className="text-sm text-muted-foreground">Credit days</p><p className="font-semibold">{detail.customer.creditDays ?? `${detail.defaultCreditDays} (default)`}</p></div>
            <div><p className="text-sm text-muted-foreground">Overdue</p><p className={`font-semibold ${(detail.balance?.overdue ?? 0) > 0 ? "text-red-600" : ""}`}>{rs(detail.balance?.overdue ?? 0)}</p></div>
            {(detail.balance?.unallocated ?? 0) > 0 && <div><p className="text-sm text-muted-foreground">Paid in advance (not allocated)</p><p className="font-semibold">{rs(detail.balance.unallocated)}</p></div>}
            {(detail.tds?.receipts ?? 0) > 0 && <div><p className="text-sm text-muted-foreground">TDS withheld this fiscal year</p><p className="font-semibold">{rs(detail.tds.withheld)}
              {detail.tds.waitingForCertificate > 0 ? <span className="ml-1 text-xs font-normal text-amber-700">{detail.tds.waitingForCertificate} certificate(s) missing</span> : <span className="ml-1 text-xs font-normal text-muted-foreground">all certificates in</span>}</p></div>}
          </CardContent></Card>

          {(() => {
            // owner, 2026-12-13: what is finished goes into the Settled folder at the bottom (worked out here, nothing stored)
            const sp = splitSettled(detail);
            const ALL_PAID = "Nothing open. All paid.";
            const empty = (n: number, t = ALL_PAID) => <tr><td colSpan={n} className="px-3 py-4 text-muted-foreground">{t}</td></tr>;
            const feeRow = (f: any) => <tr key={f.feeInvoiceId}><td className="px-3 py-1.5">{f.taxInvoiceNo ?? f.invoiceNumber}</td><td className="px-3 py-1.5">{f.batch}{f.studentName && f.studentName !== detail.customer.name ? <span className="block text-xs text-muted-foreground">student {f.studentName}</span> : null}</td>
                <td className={`px-3 py-1.5 ${f.overdueAmount > 0 ? "text-red-700" : ""}`}>{f.dueDate ?? "—"}{f.overdueAmount > 0 ? ` · overdue ${rs(f.overdueAmount)}` : ""}</td><td className="px-3 py-1.5 text-right">{rs(f.total)}</td><td className="px-3 py-1.5 text-right">{rs(f.allocated)}</td><td className="px-3 py-1.5 text-right font-medium">{rs(f.outstanding)}</td>
                <td className="px-3 py-1.5 text-right">{canWrite && f.outstanding > 0 && <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => receiveFor({ id: detail.customer.id, name: detail.customer.name }, f)}>Receive payment</Button>}</td></tr>;
            const feeTable = (list: any[], none = ALL_PAID) => <div className="overflow-x-auto"><table className="w-full text-sm"><thead className="text-xs text-muted-foreground"><tr><th className="px-3 py-2 text-left">Invoice</th><th className="px-3 py-2 text-left">Course</th><th className="px-3 py-2 text-left">Next due</th><th className="px-3 py-2 text-right">Total</th><th className="px-3 py-2 text-right">Received</th><th className="px-3 py-2 text-right">Outstanding</th><th className="px-3 py-2" /></tr></thead><tbody className="divide-y">{list.length === 0 && empty(7, none)}{list.map(feeRow)}</tbody></table></div>;
            const invRow = (i: any) => (
                  <tr key={i.orderId}>
                    <td className="px-3 py-1.5">{i.invoiceNumber ?? "—"} <span className="text-xs text-muted-foreground">#{i.orderId}</span>{i.stayText && <span className="block text-xs text-sky-800">{i.stayText}</span>}</td>
                    <td className="px-3 py-1.5 whitespace-nowrap">{bsDay(i.day)} <span className="text-xs text-muted-foreground">{i.day}</span></td>
                    <td className={`px-3 py-1.5 ${i.daysOverdue > 0 ? "text-red-600 font-medium" : ""}`}>{bsDay(i.dueDate)} <span className="text-xs text-muted-foreground">{i.dueDate}</span>{i.daysOverdue > 0 ? ` (${dayCount(i.daysOverdue)} late)` : ""}</td>
                    <td className="px-3 py-1.5 text-right">{rs(i.creditAmount)}{i.creditAmount < i.billTotal && <span className="text-xs text-muted-foreground"> of {rs(i.billTotal)}</span>}</td>
                    <td className="px-3 py-1.5 text-right text-green-700">{i.creditNotes > 0 ? `− ${rs(i.creditNotes)}` : ""}</td>
                    <td className="px-3 py-1.5 text-right">{rs(i.allocated)}</td>
                    <td className="px-3 py-1.5 text-right font-medium">{i.outstanding > 0 ? rs(i.outstanding) : <span className="text-green-700">Paid</span>}</td>
                    <td className="px-3 py-1.5 text-right whitespace-nowrap">{canWrite && i.outstanding > 0 && <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => receiveFor({ id: detail.customer.id, name: detail.customer.name }, i)}>Receive payment</Button>}{canAdmin && i.outstanding > 0 && <>
                      <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => openNote(i.orderId)}>Credit note</Button>
                      {i.allocated === 0 && i.creditAmount >= i.billTotal - 0.005 && <>
                        {i.creditNotes === 0 && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setInvAction({ action: "move", invoice: i })}>Wrong customer</Button>}
                        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-destructive" onClick={() => setInvAction({ action: "cancel", invoice: i })}>Cancel</Button>
                      </>}
                    </>}</td>
                  </tr>);
            const invTable = (list: any[], none: string) => <div className="overflow-x-auto"><table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground"><tr><th className="px-3 py-2 text-left">Invoice</th><th className="px-3 py-2 text-left">Date</th><th className="px-3 py-2 text-left">Due</th><th className="px-3 py-2 text-right">On credit</th><th className="px-3 py-2 text-right">Credit notes</th><th className="px-3 py-2 text-right">Received</th><th className="px-3 py-2 text-right">Outstanding</th><th className="px-3 py-2" /></tr></thead>
              <tbody className="divide-y">
                {list.length === 0 && <tr><td colSpan={8} className="px-3 py-4 text-muted-foreground">{none}</td></tr>}
                {list.map(invRow)}
              </tbody>
            </table></div>;
            const ledRow = (e: any, i: number) => (
                  <tr key={i}><td className="px-3 py-1.5 whitespace-nowrap">{e.day}</td><td className="px-3 py-1.5 whitespace-nowrap">{e.ref}</td><td className="px-3 py-1.5">{e.description}</td>
                    <td className="px-3 py-1.5 text-right">{e.debit ? rs(e.debit) : ""}</td><td className="px-3 py-1.5 text-right">{e.credit ? rs(e.credit) : ""}</td><td className="px-3 py-1.5 text-right font-medium">{rs(e.balance)}</td></tr>);
            const ledTable = (list: any[], bf: boolean, none = ALL_PAID) => <div className="overflow-x-auto"><table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground"><tr><th className="px-3 py-2 text-left">Date</th><th className="px-3 py-2 text-left">Reference</th><th className="px-3 py-2 text-left">Description</th><th className="px-3 py-2 text-right">Debit</th><th className="px-3 py-2 text-right">Credit</th><th className="px-3 py-2 text-right">Balance</th></tr></thead>
              <tbody className="divide-y">
                {bf && <tr className="text-muted-foreground"><td className="px-3 py-1.5" /><td className="px-3 py-1.5" /><td className="px-3 py-1.5">Brought forward</td><td className="px-3 py-1.5" /><td className="px-3 py-1.5" /><td className="px-3 py-1.5 text-right font-medium">0.00</td></tr>}
                {list.length === 0 && !bf && empty(6, none)}
                {list.map(ledRow)}
              </tbody>
            </table></div>;
            const noteRow = (n: any) => (
                  <tr key={n.id} className={n.status === "void" ? "opacity-50 line-through" : ""}>
                    <td className="px-3 py-1.5 whitespace-nowrap font-medium">{n.noteNo}</td><td className="px-3 py-1.5">{n.noteDate}</td>
                    <td className="px-3 py-1.5">{n.invoiceNumber ?? `#${n.orderId}`}</td>
                    <td className="px-3 py-1.5 text-xs">{n.items.map((i: any) => `${i.quantity}× ${i.description}`).join(", ")} · {n.reason}{n.status === "void" ? ` · Void: ${n.voidReason}` : ""}</td>
                    <td className="px-3 py-1.5 text-right text-green-700">− {rs(n.total)}</td>
                    <td className="px-3 py-1.5 text-right whitespace-nowrap">
                      <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => printNote(n)}><Printer className="w-3.5 h-3.5" /></Button>
                      {n.status === "active" && canAdmin && n.kind !== "reissue" && <Button size="sm" variant="ghost" className="h-7 px-2 text-destructive" onClick={() => voidNote(n)}>Void</Button>}
                    </td>
                  </tr>);
            const noteTable = (list: any[], none = ALL_PAID) => <div className="overflow-x-auto"><table className="w-full text-sm"><tbody className="divide-y">{list.length === 0 && empty(6, none)}{list.map(noteRow)}</tbody></table></div>;
            const head = (t: string) => <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground px-4 py-3 bg-muted/40">{t}</p>;
            // the folder: newest first, searched by invoice, receipt or note number
            const q = settledQ.trim().toLowerCase();
            const hit = (...v: any[]) => !q || v.some(x => String(x ?? "").toLowerCase().includes(q));
            const newest = <T,>(l: T[], k: (x: T) => string) => [...l].sort((a, b) => k(b).localeCompare(k(a)));
            const sInv = newest(sp.invoices.settled.filter((i: any) => hit(i.invoiceNumber, `#${i.orderId}`)), (i: any) => i.at ?? i.day);
            const sFee = newest(sp.feeInvoices.settled.filter((f: any) => hit(f.taxInvoiceNo, f.invoiceNumber)), (f: any) => f.day ?? "");
            const sNotes = newest(sp.notes.settled.filter((n: any) => hit(n.noteNo, n.invoiceNumber)), (n: any) => `${n.noteDate}${n.createdAt ?? ""}`);
            const sRcp = newest(sp.receipts.settled.filter((r: any) => hit(r.voucherNo, ...r.allocations.map((a: any) => a.invoiceNumber))), (r: any) => `${r.receiptDate}${r.createdAt ?? ""}`);
            const sLed = sp.ledger.settled.filter((e: any) => hit(e.ref));
            const nInv = sp.invoices.settled.length + sp.feeInvoices.settled.length, nNotes = sp.notes.settled.length, nRcp = sp.receipts.settled.length;
            const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
            return <>
              {(detail.feeInvoices ?? []).length > 0 && <Card><CardContent className="p-0">{head("Course fee invoices (School)")}{feeTable(sp.feeInvoices.open)}</CardContent></Card>}

              <Card><CardContent className="p-0">{head("Credit invoices")}{invTable(sp.invoices.open, detail.invoices.length ? ALL_PAID : "No credit invoices.")}</CardContent></Card>

              <Card><CardContent className="p-0">{head("Ledger")}{ledTable(sp.ledger.open, sp.ledger.broughtForward)}</CardContent></Card>

              {detail.notes?.length > 0 && <Card><CardContent className="p-0">{head("Credit notes")}{noteTable(sp.notes.open)}</CardContent></Card>}

              <Card><CardContent className="p-0"><div className="overflow-x-auto"><ReceiptRows list={sp.receipts.open} empty={detail.receipts.length ? ALL_PAID : "No receipts yet."} /></div></CardContent></Card>

              {(nInv + nNotes + nRcp + sp.ledger.settled.length) > 0 && <details className="group rounded-lg border bg-card">
                <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-4 py-3 text-sm font-semibold">
                  <span aria-hidden className="text-muted-foreground transition-transform group-open:rotate-90">›</span>
                  Settled ({plural(nInv, "invoice")}, {plural(nNotes, "credit note")}, {plural(nRcp, "receipt")})
                </summary>
                <div className="space-y-3 border-t p-3">
                  <Input placeholder="Search invoice, receipt or note number" aria-label="Search settled" value={settledQ} onChange={e => setSettledQ(e.target.value)} className="max-w-sm" />
                  <Tabs defaultValue="invoices">
                    <TabsList className="h-auto flex-wrap">
                      <TabsTrigger value="invoices">Invoices ({sInv.length + sFee.length})</TabsTrigger>
                      <TabsTrigger value="notes">Credit notes ({sNotes.length})</TabsTrigger>
                      <TabsTrigger value="receipts">Receipts ({sRcp.length})</TabsTrigger>
                      <TabsTrigger value="ledger">Earlier ledger ({sLed.length})</TabsTrigger>
                    </TabsList>
                    <TabsContent value="invoices" className="space-y-3">
                      <Card><CardContent className="p-0">{head("Credit invoices (settled)")}{invTable(sInv, "None.")}</CardContent></Card>
                      {sp.feeInvoices.settled.length > 0 && <Card><CardContent className="p-0">{head("Course fee invoices (settled)")}{feeTable(sFee, "None.")}</CardContent></Card>}
                    </TabsContent>
                    <TabsContent value="notes"><Card><CardContent className="p-0">{head("Credit notes (settled)")}{noteTable(sNotes, "None.")}</CardContent></Card></TabsContent>
                    <TabsContent value="receipts"><Card><CardContent className="p-0"><div className="overflow-x-auto"><ReceiptRows list={sRcp} empty="None." /></div></CardContent></Card></TabsContent>
                    <TabsContent value="ledger"><Card><CardContent className="p-0">{head("Earlier ledger (settled)")}{ledTable(sLed, false, "None.")}</CardContent></Card></TabsContent>
                  </Tabs>
                </div>
              </details>}
            </>;
          })()}
        </div>
      ) : (
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList>
            <TabsTrigger value="customers">Customers</TabsTrigger>
            <TabsTrigger value="overdue">Overdue {overdue.length > 0 && <Badge variant="destructive" className="ml-1.5 h-5 px-1.5">{overdue.length}</Badge>}</TabsTrigger>
            <TabsTrigger value="receipts">Receipts</TabsTrigger>
            {canAdmin && <TabsTrigger value="converted">Converted monthly bills</TabsTrigger>}
          </TabsList>

          <TabsContent value="customers" className="mt-4 space-y-3">
            <Input placeholder="Search customer…" value={search} onChange={e => setSearch(e.target.value)} className="max-w-xs" />
            <Card><CardContent className="p-0"><div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-xs text-muted-foreground uppercase tracking-wider"><tr>
                  <th className="px-3 py-2 text-left">Customer</th><th className="px-3 py-2 text-right">Balance</th><th className="px-3 py-2 text-right">Limit</th>
                  <th className="px-3 py-2 text-right">Open bills</th><th className="px-3 py-2 text-right">Overdue</th><th className="px-3 py-2 text-left">Oldest due</th>
                </tr></thead>
                <tbody className="divide-y">
                  {loading && <tr><td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">Loading…</td></tr>}
                  {!loading && shown.length === 0 && <tr><td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">No credit customers yet. Choose Credit in the Pay dialog to start one.</td></tr>}
                  {shown.map(c => {
                    const over = c.creditLimit != null && (c.cafeOutstanding ?? c.balance) > c.creditLimit; // QA polish: course fees are not on the café limit
                    return (
                      <tr key={c.customerId} className="cursor-pointer hover:bg-muted/20" onClick={() => openDetail(c.customerId)}>
                        <td className="px-3 py-2">{c.name} {(c.kind) === "hotel_guest" && <span className="ml-1 rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-sky-800">hotel guest</span>} <span className="text-xs text-muted-foreground">{c.phone}</span></td>
                        <td className={`px-3 py-2 text-right font-medium ${over ? "text-red-600" : ""}`}>{rs(c.balance)}</td>
                        <td className="px-3 py-2 text-right">{c.creditLimit != null ? rs(c.creditLimit) : "—"}{c.creditLimit != null && c.ownCreditLimit == null && <span className="block text-[10px] text-muted-foreground">default</span>}{over && <span className="block text-xs text-red-600">over limit</span>}</td>
                        <td className="px-3 py-2 text-right">{c.openInvoices}</td>
                        <td className={`px-3 py-2 text-right ${c.overdue > 0 ? "text-red-600 font-medium" : ""}`}>{c.overdue > 0 ? rs(c.overdue) : "—"}</td>
                        <td className="px-3 py-2">{c.oldestDue ? <>{bsDay(c.oldestDue)} <span className="text-xs text-muted-foreground">{c.oldestDue}</span></> : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div></CardContent></Card>
            <p className="text-sm text-muted-foreground">Loyalty points on credit sales are earned when the customer pays, in proportion to each receipt. Balance = credit sales minus credit notes and receipts. Due dates use each customer's credit days, or {dayCount(defaultDays)} when none are set.</p>
          </TabsContent>

          <TabsContent value="overdue" className="mt-4">
            <Card><CardContent className="p-0"><div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-xs text-muted-foreground uppercase tracking-wider"><tr>
                  <th className="px-3 py-2 text-left">Customer</th><th className="px-3 py-2 text-left">Invoice</th><th className="px-3 py-2 text-left">Date</th><th className="px-3 py-2 text-left">Due</th>
                  <th className="px-3 py-2 text-right">Days late</th><th className="px-3 py-2 text-right">Outstanding</th><th className="px-3 py-2" />
                </tr></thead>
                <tbody className="divide-y">
                  {overdue.length === 0 && <tr><td colSpan={7} className="px-3 py-6 text-center text-muted-foreground">Nothing overdue.</td></tr>}
                  {overdue.map(i => (
                    <tr key={i.orderId} className="cursor-pointer hover:bg-muted/20" onClick={() => i.customerId && openDetail(i.customerId)}>
                      <td className="px-3 py-2">{i.customerName ?? "No customer"} <span className="text-xs text-muted-foreground">{i.customerPhone}</span></td>
                      <td className="px-3 py-2">{i.invoiceNumber ?? `#${i.orderId}`}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{bsDay(i.day)} <span className="text-xs text-muted-foreground">{i.day}</span></td>
                      <td className="px-3 py-2 whitespace-nowrap">{bsDay(i.dueDate)} <span className="text-xs text-muted-foreground">{i.dueDate}</span></td>
                      <td className="px-3 py-2 text-right text-red-600 font-medium">{i.daysOverdue}</td>
                      <td className="px-3 py-2 text-right font-medium">{rs(i.outstanding)}</td>
                      <td className="px-3 py-2 text-right">{canWrite && i.customerId && <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={e => { e.stopPropagation(); receiveFor({ id: i.customerId, name: i.customerName }, i); }}>Receive payment</Button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div></CardContent></Card>
          </TabsContent>

          <TabsContent value="receipts" className="mt-4">
            <Card><CardContent className="p-0"><div className="overflow-x-auto"><ReceiptRows list={receipts} /></div></CardContent></Card>
          </TabsContent>

          {canAdmin && (
            <TabsContent value="converted" className="mt-4">
              {tab === "converted" && <ConvertedMonthlyBills isAdmin={role === "admin"} />}
            </TabsContent>
          )}
        </Tabs>
      )}

      <Dialog open={rvOpen} onOpenChange={setRvOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader><DialogTitle>{rvTarget ? `Allocate the rest of ${rvTarget.voucherNo}` : "New receipt voucher"}</DialogTitle></DialogHeader>
          <div className="space-y-3 py-1">
            {!rvCustomer ? (
              <div className="space-y-1">
                <Label>Customer</Label>
                <Input autoFocus placeholder="Search a loyalty customer by name or phone…" value={rvQuery}
                  onChange={e => { const v = e.target.value; setRvQuery(v); clearTimeout((window as any).__rvT); (window as any).__rvT = setTimeout(() => searchCustomers(v), 250); }} />
                <div className="max-h-40 overflow-y-auto border rounded-md divide-y">
                  {rvResults.length === 0 && <p className="p-2 text-sm text-muted-foreground">No customers found.</p>}
                  {rvResults.map((c: any) => (
                    <button key={c.id} type="button" className="w-full text-left px-3 py-2 text-sm hover:bg-muted" onClick={() => { setRvCustomer({ id: c.id, name: c.name }); loadInvoices(c.id); }}>
                      {c.name} {(c.kind) === "hotel_guest" && <span className="ml-1 rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-sky-800">hotel guest</span>} <span className="text-xs text-muted-foreground">{c.phone}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between text-sm">
                <span>Customer: <strong>{rvCustomer.name}</strong></span>
                {!rvTarget && <button type="button" className="text-xs text-primary-text underline" onClick={() => { setRvCustomer(null); setRvInvoices([]); searchCustomers(""); }}>Change</button>}
              </div>
            )}

            {!rvTarget && (
              <div className="grid grid-cols-2 gap-2 [&>*]:min-w-0">
                <div className="space-y-1"><Label>Date</Label><Input type="date" value={rvDate} max={nepalToday()} onChange={e => setRvDate(e.target.value)} /></div>
                <div className="space-y-1"><Label>Received by</Label>
                  <select className={SELECT} value={rvMode} onChange={e => setRvMode(e.target.value)}>{RECEIPT_MODES.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}</select>
                  {rvMode === "bank" && <select className={`${SELECT} mt-1`} value={rvBank} onChange={e => setRvBank(e.target.value)}><option value="">Which bank? *</option><option value="nabil">Nabil Bank</option><option value="hbl">HBL</option></select>}
                </div>
                {/* H2b slice 3: Sulimha's book mirrors this receipt, so it says which of Sulimha's accounts paid */}
                {!rvTarget && /sulimha durbar/i.test(rvCustomer?.name ?? "") && <div className="col-span-2 space-y-1"><Label htmlFor="rv-sul">Paid from (Sulimha Durbar's account) *</Label>
                  <select id="rv-sul" className={SELECT} value={rvSulimha} onChange={e => setRvSulimha(e.target.value)}><option value="">Which account? *</option><option value="S1100">Sulimha's cash box</option><option value="S1200">Sulimha's Nabil bank</option><option value="S1210">Sulimha's HBL bank</option></select></div>}
                <div className="space-y-1"><Label>Amount (Rs.)</Label><Input type="number" min="0" step="0.01" max={rvFocus?.outstanding} value={rvAmount} onChange={e => setAmountFollow(e.target.value)} />
                  {rvFocus && amountNum > rvFocus.outstanding + 0.004 && <p role="alert" className="text-xs text-red-600">At most the invoice's balance, {rs(rvFocus.outstanding)}.</p>}</div>
                <div className="space-y-1"><Label>Reference</Label><Input placeholder={rvMode === "bank" ? "Cheque / transfer no." : rvMode === "nabil_qr" ? "QR transaction no." : "Optional"} value={rvRef} onChange={e => setRvRef(e.target.value)} /></div>
                <div className="space-y-1 col-span-2"><Label>Note</Label><Input value={rvNotes} onChange={e => setRvNotes(e.target.value)} /></div>
                {tdsOk && <label className="col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={rvTdsOn} onChange={e => setRvTdsOn(e.target.checked)} /> TDS withheld by the customer</label>}
                {tdsOk && rvTdsOn && <>
                  <div className="space-y-1"><Label>Tax withheld by the customer (TDS)</Label><Input type="number" min="0" step="0.01" placeholder="0" value={rvTds.value} onChange={e => setRvTdsField(typeTds(e.target.value))} />
                    {tdsRate && <p className="text-sm text-muted-foreground">Default {tdsRate.rate}% - change in Settings{tdsRate.confirmed ? "" : " (UNVERIFIED)"}{taxable > 0 ? ` · ${tdsRate.rate}% of ${rs(taxable)} = ${rs(prefill)}` : " · set the invoices below first"}</p>}</div>
                  <div className="space-y-1"><Label>Certificate / e-TDS ref.</Label><Input placeholder="Can be added later" value={rvTdsRef} onChange={e => setRvTdsRef(e.target.value)} /></div>
                  {tdsWarn && <p role="status" className="col-span-2 text-xs text-amber-700">{tdsWarn}</p>}
                  {tdsNum > 0 && <p className="col-span-2 text-sm">Money {rs(amountNum)} + TDS {rs(tdsNum)} = settles {rs(settledNum)}. The TDS can only be on invoices this receipt settles.</p>}
                </>}
              </div>
            )}
            {rvMode === "cash" && !rvTarget && <p className="text-sm text-muted-foreground">Cash receipts go into that day's cash drawer.</p>}

            {rvCustomer && (
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <Label>Set against invoices</Label>
                  {rvInvoices.length > 0 && settledNum > 0 && <button type="button" className="text-xs text-primary-text underline" onClick={autoFill}>Oldest first</button>}
                </div>
                <div className="border rounded-md divide-y max-h-56 overflow-y-auto">
                  {rvInvoices.length === 0 && <p className="p-2 text-sm text-muted-foreground">No open credit invoices. The receipt will be kept as an advance.</p>}
                  {rvInvoices.map(inv => (
                    <div key={keyOf(inv)} className="flex items-center gap-2 px-2 py-1.5 text-sm">
                      <div className="flex-1 min-w-0">
                        <p className="truncate">{inv.invoiceNumber ?? `Order #${inv.orderId}`} <span className="text-xs text-muted-foreground">{bsDay(inv.day)}</span>{inv.kind === "fee" && <span className="ml-1 text-xs text-sky-800">{inv.stayText}</span>}</p>
                        <p className={`text-xs ${inv.daysOverdue > 0 ? "text-red-600" : "text-muted-foreground"}`}>Owes {rs(inv.outstanding)}{inv.daysOverdue > 0 ? ` · ${dayCount(inv.daysOverdue)} late` : ` · due ${bsDay(inv.dueDate)}`}</p>
                      </div>
                      <button type="button" className="text-xs text-primary-text underline" onClick={() => setRvAlloc(a => ({ ...a, [keyOf(inv)]: String(inv.outstanding) }))}>Full</button>
                      <Input type="number" min="0" step="0.01" className="h-8 w-24 text-sm" value={rvAlloc[keyOf(inv)] ?? ""} onChange={e => setRvAlloc(a => ({ ...a, [keyOf(inv)]: e.target.value }))} />
                    </div>
                  ))}
                </div>
                <p className={`text-xs ${allocTotal > settledNum + 0.004 ? "text-red-600 font-medium" : "text-muted-foreground"}`}>
                  Allocated {rs(allocTotal)} of {rs(settledNum)}{settledNum - allocTotal > 0.004 ? ` · ${rs(settledNum - allocTotal)} kept as an advance` : ""}
                </p>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRvOpen(false)}>Cancel</Button>
            <Button disabled={busy || !rvCustomer || !(amountNum > 0) || (!!rvFocus && amountNum > rvFocus.outstanding + 0.004) || allocTotal > settledNum + 0.004 || tdsNum > allocTotal + 0.004 || (!!rvTarget && allocTotal <= 0)} onClick={saveReceipt}>
              {busy ? "Saving…" : rvTarget ? "Allocate" : "Record receipt"}
            </Button>
            <Why text={!busy && (!rvCustomer ? "Choose the customer first." : !(amountNum > 0) ? "Type the amount received first." : !!rvFocus && amountNum > rvFocus.outstanding + 0.004 ? "The amount is more than this invoice still owes." : allocTotal > settledNum + 0.004 ? "The allocations add up to more than the receipt and its TDS." : tdsNum > allocTotal + 0.004 ? "The TDS is more than the invoices it settles." : !!rvTarget && allocTotal <= 0 && "Allocate an amount to an invoice first.")} />
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!defaultsEdit} onOpenChange={o => !o && setDefaultsEdit(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>Default credit terms</DialogTitle></DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1"><Label>Credit days</Label><Input type="number" min="0" max="365" value={defaultsEdit?.days ?? ""} onChange={e => defaultsEdit && setDefaultsEdit({ ...defaultsEdit, days: e.target.value })} /></div>
            <div className="space-y-1"><Label>Credit limit (Rs.)</Label><Input type="number" min="0" placeholder="Empty = no default limit" value={defaultsEdit?.limit ?? ""} onChange={e => defaultsEdit && setDefaultsEdit({ ...defaultsEdit, limit: e.target.value })} />
              <p className="text-sm text-muted-foreground">Applies to every customer without their own limit. Going over it shows a warning at the till; it never blocks the sale.</p></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDefaultsEdit(null)}>Cancel</Button>
            <Button disabled={busy || defaultsEdit?.days === ""} onClick={saveDefaults}>{busy ? "Saving…" : "Save credit terms"}</Button>
            <Why text={!busy && defaultsEdit?.days === "" && "Type the credit days first."} />
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <InvoiceActionDialog action={invAction?.action ?? null} invoice={invAction?.invoice ?? null} onClose={() => setInvAction(null)}
        onDone={async n => { await load(); if (detail) await openDetail(detail.customer.id); if (await askConfirm({ title: `Print credit note ${n.noteNo}?`, confirm: "Print credit note", cancel: "Not now" })) printNote(n); }} />

      <CreditNoteDialog orderId={noteOrderId} onClose={() => setNoteOrderId(null)} onDone={async () => { await load(); if (detail) await openDetail(detail.customer.id); }} />

      <Dialog open={!!terms} onOpenChange={o => !o && setTerms(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>Credit terms: {terms?.name}</DialogTitle></DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1"><Label>Credit limit (Rs.)</Label><Input type="number" min="0" placeholder={defaults.defaultCreditLimit != null ? `Empty = default (${rs(defaults.defaultCreditLimit)})` : "Empty = default (none set)"} value={terms?.limit ?? ""} onChange={e => terms && setTerms({ ...terms, limit: e.target.value })} />
              <p className="text-sm text-muted-foreground">Going over the limit shows a warning at the till; it does not block the sale.</p></div>
            <div className="space-y-1"><Label>Credit days</Label><Input type="number" min="0" max="365" placeholder={`Empty = default (${dayCount(defaultDays)})`} value={terms?.days ?? ""} onChange={e => terms && setTerms({ ...terms, days: e.target.value })} /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTerms(null)}>Cancel</Button>
            <Button disabled={busy} onClick={saveTerms}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

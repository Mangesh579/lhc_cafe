// Step 6c: correcting an admission from its detail on the School page (docs/specs/step6-course-fees.md section 14).
//   Withdraw (admin, accountant): the default credit is the days not given; another amount needs a reason
//   Cancel before the start (admin, accountant) · Discount after admission (admin) · Void an unpaid, unearned invoice (admin)
//   Complete on or after the batch end (admin, head barista) · Refund a receipt's unallocated money (admin, accountant)
//   Void a credit note or a refund (admin)
// Prints: the admission slip, the fee credit note (FC) and the refund voucher (RF).
import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useRequestId } from "@/lib/requestId";
import { useToast } from "@/hooks/use-toast";
import { apiJson } from "@/lib/expenseApi";
import { useAccess } from "@/lib/access";
import { rs } from "@/lib/payments";
import { printReceiptHtml } from "@/lib/kot";
import { askConfirm, askText } from "@/components/ui/ask";
import { Why } from "@/components/ui/why";

const SEL = "h-9 rounded-md border border-input bg-background px-2 text-sm w-full";
const today = () => new Date(Date.now() + 345 * 60000).toISOString().slice(0, 10);
const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const money = (v: number) => `Rs. ${Number(v).toFixed(2)}`;
const row = (l: string, r: string, x = "") => `<div style="display:flex;justify-content:space-between;gap:8px;${x}"><span>${l}</span><span>${r}</span></div>`;
const head = (title: string) => `
  <div style="text-align:center;margin-bottom:10px;border-bottom:2px solid #1a1a1a;padding-bottom:10px;">
    <h2 style="font-size:16px;font-weight:bold;margin:0;">Legendary House Cafe & Barista Coffee School</h2>
    <p style="font-size:11px;margin:2px 0;">Sulimha Durbar, Patan</p>
    <p style="font-size:11px;margin:2px 0;">PAN/VAT No: 194139113</p>
    <p style="font-size:12px;font-weight:bold;margin-top:4px;display:inline-block;border:2px solid #1a1a1a;padding:2px 8px;">${title}</p>
  </div>`;
const page = (body: string) => printReceiptHtml(`<div style="font-family:monospace;font-size:12px;padding:20px;color:black;background:white;">${body}</div>`);
const sign = `<div style="display:flex;justify-content:space-between;margin-top:36px;font-size:11px;"><span>Prepared by ____________</span><span>Received by ____________</span></div>`;

export function printAdmissionSlip(d: any) {
  page(`${head("ADMISSION SLIP")}
    <p style="margin:2px 0;font-weight:bold;">Student: ${esc(d.student)}${d.phone ? ` · ${esc(d.phone)}` : ""}</p>
    ${d.billTo?.id !== d.customerId ? `<p style="margin:2px 0;">Billed to: ${esc(d.billTo?.name)}</p>` : ""}
    <p style="margin:2px 0;">Course: ${esc(d.course)} · ${esc(d.batch)}</p>
    <p style="margin:2px 0;">Dates: ${esc(d.startDate)} to ${esc(d.endDate)}</p>
    <p style="margin:2px 0;">Admitted on ${esc(d.admittedOn)} · invoice ${esc(d.invoiceDetail?.taxInvoiceNo ?? d.invoiceDetail?.invoiceNo)}</p>
    <div style="border-top:1px dashed #999;padding-top:6px;margin-top:8px;">
      ${row("Fee", money(d.standardFee + d.chargesTotal))}${d.discount > 0 ? row("Discount", `- ${money(d.discount)}`) : ""}
      ${(d.invoiceDetail?.vatAmount ?? 0) > 0 ? row("VAT", money(d.invoiceDetail.vatAmount)) : ""}
      ${row("Total", money(d.invoiceDetail?.total ?? d.netFee), "font-weight:bold;border-top:1px solid #1a1a1a;margin-top:4px;padding-top:4px;")}
    </div>
    <p style="margin:10px 0 2px;font-weight:bold;">Instalments</p>
    ${(d.instalments ?? []).map((i: any) => row(`${i.instalmentNo}. due ${esc(i.dueDate)}`, money(i.amount))).join("")}
    ${sign}`);
}

export function printCreditNote(n: any, d: any) {
  page(`${head("CREDIT NOTE · COURSE FEE")}
    <p style="margin:2px 0;font-weight:bold;">Credit note No: ${esc(n.noteNo)}</p>
    <p style="margin:2px 0;">Date: ${esc(n.noteDate)}</p>
    <p style="margin:2px 0;">Against: ${esc(d.invoiceDetail?.taxInvoiceNo ?? d.invoiceDetail?.invoiceNo)} (${esc(d.invoiceDetail?.invoiceDate)})</p>
    <p style="margin:2px 0;">Billed to: ${esc(d.billTo?.name)}${d.billTo?.pan ? ` · PAN ${esc(d.billTo.pan)}` : ""}</p>
    <p style="margin:2px 0;">Student: ${esc(d.student)} · ${esc(d.course)} (${esc(d.batch)})</p>
    <p style="margin:2px 0;">${n.kind === "withdrawal" ? `Withdrawn: last day taught ${esc(d.withdrawnOn)}` : n.kind === "cancel" ? "Admission cancelled before the start" : "Discount after admission"}</p>
    <div style="border-top:1px dashed #999;border-bottom:1px dashed #999;padding:8px 0;margin:8px 0;">
      ${row("Fee credited", money(n.fee))}${n.vatAmount > 0 ? row("VAT", money(n.vatAmount)) : ""}
      ${row("TOTAL CREDITED", money(n.total), "font-weight:bold;font-size:14px;")}
    </div>
    <p style="margin:2px 0;">Reason: ${esc(n.reason)}</p>
    ${n.status === "void" ? `<p style="margin:6px 0;font-weight:bold;">VOID: ${esc(n.voidReason)}</p>` : ""}
    ${sign}`);
}

export function printRefundVoucher(f: any, name: string) {
  page(`${head("REFUND VOUCHER")}
    <p style="margin:2px 0;font-weight:bold;">Voucher No: ${esc(f.voucherNo)}${f.cvNo ? ` · ${esc(f.cvNo)}` : ""}</p>
    <p style="margin:2px 0;">Date: ${esc(f.refundDate)}</p>
    <p style="margin:2px 0;">Paid to: ${esc(name)}</p>
    <p style="margin:2px 0;">Paid ${f.paidVia === "drawer" ? "in cash from the drawer" : `by ${esc(f.paidVia)} from ${esc(String(f.bankAccount ?? "").toUpperCase())}`}${f.reference ? ` · ${esc(f.reference)}` : ""}</p>
    ${row("AMOUNT", money(f.amount), "font-weight:bold;font-size:14px;border-top:2px solid #1a1a1a;margin-top:8px;padding-top:6px;")}
    <p style="margin:6px 0 2px;">Reason: ${esc(f.reason)}</p>
    ${f.status === "void" ? `<p style="margin:6px 0;font-weight:bold;">VOID: ${esc(f.voidReason)}</p>` : ""}
    ${sign}`);
}

type Mode = null | "withdraw" | "cancel" | "adjust" | "void" | "complete" | "refund";

export function Corrections({ d, role, onChanged }: { d: any; role: string; onChanged: () => void }) {
  const { toast } = useToast();
  const [mode, setMode] = useState<Mode>(null);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState<Record<string, string>>({});
  const [dflt, setDflt] = useState<any>(null);
  const [receipts, setReceipts] = useState<any[]>([]);
  const set = (k: string) => (e: { target: { value: string } }) => setF(x => ({ ...x, [k]: e.target.value }));
  const requestId = useRequestId(`${d.id} ${mode}`); // a new one each time Discount or Refund is opened
  const acc = useAccess(); // Build 11: completing follows School courses and batches (Edit); corrections stay locked
  const isAdmin = role === "admin", corrector = isAdmin || role === "accountant";
  const started = today() >= String(d.startDate), ended = today() >= String(d.endDate);
  const admitted = d.status === "admitted";
  useEffect(() => { setMode(null); setF({}); }, [d.id]);
  useEffect(() => {
    if (mode !== "withdraw") return;
    setDflt(null);
    apiJson(`/school/enrolments/${d.id}/withdrawal?lastDay=${f.lastDay || today()}`).then(setDflt).catch((e: any) => setDflt({ error: e?.error ?? "Could not work out the credit" }));
  }, [mode, f.lastDay, d.id]);
  useEffect(() => { if (mode === "refund") apiJson(`/school/refundable?customerId=${d.billToId}`).then(setReceipts).catch(() => setReceipts([])); }, [mode, d.billToId]);

  const run = async (path: string, body: unknown, done: string) => {
    setBusy(true);
    try {
      const r = await apiJson(path, "POST", body);
      toast({ title: done });
      setMode(null); setF({}); onChanged();
      return r;
    } catch (e: any) { toast({ title: e?.error ?? "That did not work", variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const voidNote = async (n: any) => { const reason = await askText({ title: `Void ${n.noteNo}?`, body: "The credit note stays in the list as voided and the fee is owed again.", label: "Reason", confirm: "Void credit note", cancel: "Keep credit note", danger: true, undoable: false }); if (reason) await run(`/school/credit-notes/${n.id}/void`, { reason }, `${n.noteNo} voided`); };
  const voidRefund = async (r: any) => { const reason = await askText({ title: `Void ${r.voucherNo}?`, body: "The refund stays in the list as voided.", label: "Reason", confirm: "Void refund", cancel: "Keep refund", danger: true, undoable: false }); if (reason) await run(`/school/refunds/${r.id}/void`, { reason }, `${r.voucherNo} voided`); };
  const feeChanged = mode === "withdraw" && dflt && !dflt.error && f.fee !== undefined && f.fee !== "" && Math.abs(Number(f.fee) - dflt.fee) >= 0.005;

  const actions: [Mode, string, boolean][] = [
    ["withdraw", "Withdraw", corrector && admitted && started && !ended],
    ["cancel", "Cancel admission", corrector && admitted && !started],
    ["adjust", "Discount", isAdmin && ["admitted", "completed"].includes(d.status) && !!d.invoice],
    ["void", "Void the invoice", isAdmin && !!d.invoice && d.paid === 0 && (d.creditNotes ?? []).length === 0],
    ["complete", "Mark completed", acc.can("school_setup", "edit") && admitted && ended],
    ["refund", "Refund", corrector],
  ];
  return (
    <div className="space-y-2 border-t pt-2">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => printAdmissionSlip(d)}>Print the admission slip</Button>
        {actions.filter(a => a[2]).map(([m, label]) => <Button key={m} size="sm" variant={mode === m ? "default" : "outline"} onClick={() => setMode(mode === m ? null : m)}>{label}</Button>)}
      </div>
      {d.status !== "admitted" && <p className="text-sm text-muted-foreground">Status: {d.status}{d.withdrawnOn ? ` · last day taught ${d.withdrawnOn}` : ""}{d.withdrawReason ? ` · ${d.withdrawReason}` : ""}{d.certificateNo ? ` · certificate ${d.certificateNo} (${d.certificateDate})` : ""}</p>}

      {mode === "withdraw" && <div className="grid sm:grid-cols-4 gap-2 items-end rounded border p-2">
        <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Last day taught</span><Input type="date" className="h-9" value={f.lastDay ?? today()} max={today()} min={String(d.startDate)} onChange={set("lastDay")} /></label>
        <label className="text-xs space-y-0.5 sm:col-span-3"><span className="block text-muted-foreground">Reason for the withdrawal</span><Input className="h-9" value={f.reason ?? ""} onChange={set("reason")} /></label>
        <p className="text-sm sm:col-span-4">{!dflt ? "Working out the credit…" : dflt.error ? <span className="text-red-700">{dflt.error}</span> : <>Fee not yet credited {rs(dflt.remaining)} · days given {rs(dflt.earned)} · <strong>credit {rs(dflt.fee)}</strong> before VAT (its VAT share is added).</>}</p>
        <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Credit before VAT (to change it)</span><Input type="number" className="h-9" placeholder={dflt?.fee?.toFixed?.(2) ?? ""} value={f.fee ?? ""} onChange={set("fee")} /></label>
        {feeChanged && <label className="text-xs space-y-0.5 sm:col-span-2"><span className="block text-muted-foreground">Why the credit differs ({Number(f.fee) > dflt.fee ? "more takes earned days" : "less keeps part, earned at the next earning day"})</span><Input className="h-9" value={f.feeReason ?? ""} onChange={set("feeReason")} /></label>}
        <Button size="sm" disabled={busy || !f.reason?.trim() || !dflt || dflt.error} onClick={async () => {
          const r = await run(`/school/enrolments/${d.id}/withdraw`, { lastDay: f.lastDay || today(), reason: f.reason, ...(f.fee ? { fee: Number(f.fee), feeReason: f.feeReason } : {}) }, "Withdrawn");
          if (r?.released > 0) toast({ title: `${rs(r.released)} released to the receipt: refund it from Refund` });
        }}>Withdraw and credit</Button>
        <Why text={!busy && !!dflt && !dflt.error && !f.reason?.trim() && "Type the reason first."} />
      </div>}

      {mode === "cancel" && <div className="flex flex-wrap gap-2 items-end rounded border p-2">
        <label className="text-xs space-y-0.5 grow"><span className="block text-muted-foreground">Reason (the whole fee is credited)</span><Input className="h-9" value={f.reason ?? ""} onChange={set("reason")} /></label>
        <Button size="sm" disabled={busy || !f.reason?.trim()} onClick={() => run(`/school/enrolments/${d.id}/cancel`, { reason: f.reason }, "Admission cancelled")}>Cancel the admission</Button>
        <Why text={!busy && !f.reason?.trim() && "Type the reason first."} />
      </div>}

      {mode === "adjust" && <div className="flex flex-wrap gap-2 items-end rounded border p-2">
        <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Discount before VAT</span><Input type="number" className="h-9 w-36" value={f.fee ?? ""} onChange={set("fee")} /></label>
        <label className="text-xs space-y-0.5 grow"><span className="block text-muted-foreground">Reason</span><Input className="h-9" value={f.reason ?? ""} onChange={set("reason")} /></label>
        <Button size="sm" disabled={busy || !(Number(f.fee) > 0) || !f.reason?.trim()} onClick={() => run(`/school/enrolments/${d.id}/adjust`, { requestId, fee: Number(f.fee), reason: f.reason }, "Discount credited")}>Credit the discount</Button>
        <Why text={!busy && (!(Number(f.fee) > 0) ? "Type the discount first." : !f.reason?.trim() && "Type the reason first.")} />
      </div>}

      {mode === "void" && <div className="flex flex-wrap gap-2 items-end rounded border p-2">
        <label className="text-xs space-y-0.5 grow"><span className="block text-muted-foreground">Reason (only when nothing is paid or earned; the numbers stay, listed as cancelled)</span><Input className="h-9" value={f.reason ?? ""} onChange={set("reason")} /></label>
        <Button size="sm" variant="destructive" disabled={busy || !f.reason?.trim()} onClick={() => run(`/school/fee-invoices/${d.invoice.id}/void`, { reason: f.reason }, "Fee invoice voided")}>Void fee invoice</Button>
        <Why text={!busy && !f.reason?.trim() && "Type the reason first."} />
      </div>}

      {mode === "complete" && <div className="flex flex-wrap gap-2 items-end rounded border p-2">
        <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Certificate number (optional)</span><Input className="h-9" value={f.certificateNo ?? ""} onChange={set("certificateNo")} /></label>
        <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Certificate date</span><Input type="date" className="h-9" value={f.certificateDate ?? today()} onChange={set("certificateDate")} /></label>
        <Button size="sm" disabled={busy} onClick={() => run(`/school/enrolments/${d.id}/complete`, { certificateNo: f.certificateNo, certificateDate: f.certificateDate || today() }, "Marked completed")}>Mark completed</Button>
      </div>}

      {mode === "refund" && <div className="grid sm:grid-cols-4 gap-2 items-end rounded border p-2">
        <label className="text-xs space-y-0.5 sm:col-span-2"><span className="block text-muted-foreground">From the receipt of {d.billTo?.name}</span>
          <select className={SEL} value={f.receiptId ?? ""} onChange={set("receiptId")}><option value="">Choose…</option>
            {receipts.map(r => <option key={r.id} value={r.id} disabled={!r.refundable}>{r.voucherNo} · {r.date} · left {rs(r.left)}{r.refundable ? "" : " (TDS: the accountant adjusts it with a JV)"}</option>)}</select></label>
        <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Amount</span><Input type="number" className="h-9" value={f.amount ?? ""} onChange={set("amount")} /></label>
        <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Paid</span>
          <select className={SEL} value={f.paidVia ?? "drawer"} onChange={set("paidVia")}><option value="drawer">Cash from the drawer (CV)</option><option value="cheque">Cheque</option><option value="online">Online transfer</option></select></label>
        {(f.paidVia ?? "drawer") !== "drawer" && <>
          <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Bank</span><select className={SEL} value={f.bankAccount ?? ""} onChange={set("bankAccount")}><option value="">Choose…</option><option value="nabil">Nabil</option><option value="hbl">HBL</option></select></label>
          <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Cheque or transfer reference</span><Input className="h-9" value={f.reference ?? ""} onChange={set("reference")} /></label></>}
        <label className="text-xs space-y-0.5 sm:col-span-2"><span className="block text-muted-foreground">Reason</span><Input className="h-9" value={f.reason ?? ""} onChange={set("reason")} /></label>
        {receipts.length === 0 && <p className="text-sm text-muted-foreground sm:col-span-4">No receipt of this customer has money left unallocated.</p>}
        <Button size="sm" disabled={busy || !f.receiptId || !(Number(f.amount) > 0) || !f.reason?.trim()} onClick={async () => {
          const r = await run("/school/refunds", { requestId, receiptId: Number(f.receiptId), amount: Number(f.amount), paidVia: f.paidVia ?? "drawer", bankAccount: f.bankAccount, reference: f.reference, reason: f.reason }, "Refund recorded");
          if (r && await askConfirm({ title: "Print the refund voucher?", confirm: "Print refund voucher", cancel: "Not now" })) printRefundVoucher(r, d.billTo?.name ?? "");
        }}>Record the refund</Button>
        <Why text={!busy && receipts.length > 0 && (!f.receiptId ? "Choose the receipt to refund from first." : !(Number(f.amount) > 0) ? "Type the amount first." : !f.reason?.trim() && "Type the reason first.")} />
      </div>}

      {(d.creditNotes ?? []).length > 0 && <div><p className="text-xs font-semibold uppercase text-muted-foreground">Credit notes</p>
        {d.creditNotes.map((n: any) => <div key={n.id} className={`flex flex-wrap items-center justify-between gap-2 ${n.status !== "active" ? "line-through opacity-60" : ""}`}>
          <span>{n.noteNo} · {n.noteDate} · {n.kind}{n.part4100 > 0 ? ` (earned days ${rs(n.part4100)})` : ""}</span>
          <span className="flex items-center gap-2">{rs(n.total)}<Button size="sm" variant="ghost" onClick={() => printCreditNote(n, d)}>Print</Button>
            {isAdmin && n.status === "active" && <Button size="sm" variant="ghost" onClick={() => voidNote(n)}>Void</Button>}</span></div>)}</div>}
      {(d.refunds ?? []).length > 0 && <div><p className="text-xs font-semibold uppercase text-muted-foreground">Refunds to {d.billTo?.name}</p>
        {d.refunds.map((r: any) => <div key={r.id} className={`flex flex-wrap items-center justify-between gap-2 ${r.status !== "active" ? "line-through opacity-60" : ""}`}>
          <span>{r.voucherNo} · {r.refundDate} · {r.paidVia === "drawer" ? `cash ${r.cvNo ?? ""}` : `${r.paidVia} ${r.bankAccount ?? ""}`}</span>
          <span className="flex items-center gap-2">{rs(r.amount)}<Button size="sm" variant="ghost" onClick={() => printRefundVoucher(r, d.billTo?.name ?? "")}>Print</Button>
            {isAdmin && r.status === "active" && <Button size="sm" variant="ghost" onClick={() => voidRefund(r)}>Void</Button>}</span></div>)}</div>}
    </div>
  );
}

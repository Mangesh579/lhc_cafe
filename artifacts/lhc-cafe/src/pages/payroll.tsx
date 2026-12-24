// Step 7: Payroll (docs/specs/step7-payroll.md). Admin and accountant only; no other role sees a salary.
//   Payroll: one run per BS month (draft, approved), a payslip per employee, approval (admin), reopen (admin), payments
//   Employees: the staff records and their salary history (admin edits) · Advances · Reports · Rules (UNVERIFIED until confirmed)
import { useState, useEffect, useCallback } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/auth";
import { useAccess } from "@/lib/access";
import { apiJson } from "@/lib/expenseApi";
import { printReceiptHtml } from "@/lib/kot";
import { amt, select, DownloadButtons } from "@/components/reports/common";
import { bsAd } from "@/lib/bsDate";
import { WorkStatus } from "@/components/hotel/Status";
import { askConfirm, askText } from "@/components/ui/ask";
import { Why } from "@/components/ui/why";
import { PageHelp } from "@/components/ui/page-help";
import { LoadError } from "@/components/ui/load-error";

const SEL = `${select} w-full`;
const today = () => new Date(Date.now() + 345 * 60000).toISOString().slice(0, 10);
const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const th = "px-2 py-1.5 text-left", thr = "px-2 py-1.5 text-right", td = "px-2 py-1", tdr = "px-2 py-1 text-right tabular-nums";
const keyOf = (m: any) => `${m.year}-${String(m.month).padStart(2, "0")}`;
const DEPTS = ["kitchen", "beverage", "service", "school", "admin"];

function useToastRun() {
  const { toast } = useToast();
  return useCallback(async (f: () => Promise<any>, done?: string) => {
    try { const r = await f(); if (done) toast({ title: done }); return r; }
    catch (e: any) { toast({ title: e?.error ?? "That did not work", variant: "destructive" }); return null; }
  }, [toast]);
}
function useMonths() {
  const [months, setMonths] = useState<any[]>([]);
  const [month, setMonth] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false), [again, setAgain] = useState(0);
  useEffect(() => { setFailed(false); apiJson("/gl/months").then((d: any) => { const ms = d.months ?? []; setMonths(ms); setLoaded(true); const ended = ms.filter((m: any) => m.ended); if (ms[0]) setMonth(keyOf(ended[0] ?? ms[0])); }).catch(() => setFailed(true)); }, [again]);
  const none = loaded && months.length === 0;
  const picker = failed ? <LoadError text="Could not load the months. Try again." onRetry={() => setAgain(n => n + 1)} /> : none ? <p className="text-sm text-muted-foreground">No BS month yet: payrolls start with the ledger (Poush 2083). You can already add employees and their salaries.</p> : <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">BS month</span>
    <select className={select} value={month} onChange={e => setMonth(e.target.value)}>{months.map(m => <option key={keyOf(m)} value={keyOf(m)}>{m.label}</option>)}</select></label>;
  return { month, picker };
}

function printPayslips(r: any, only?: number) {
  const money = (v: number) => Number(v ?? 0).toFixed(2);
  const row = (l: string, v: number) => v ? `<div style="display:flex;justify-content:space-between;"><span>${l}</span><span>${money(v)}</span></div>` : "";
  const slips = r.list.filter((l: any) => only == null || l.payslipId === only).map((l: any) => `
    <div style="font-family:monospace;font-size:12px;padding:20px;color:black;background:white;page-break-after:always;">
      <div style="text-align:center;border-bottom:2px solid #1a1a1a;padding-bottom:8px;margin-bottom:8px;">
        <h2 style="font-size:15px;font-weight:bold;margin:0;">Legendary House Cafe & Barista Coffee School</h2>
        <p style="font-size:11px;margin:2px 0;">Sulimha Durbar, Patan · PAN 194139113</p>
        <p style="font-size:12px;font-weight:bold;margin-top:4px;display:inline-block;border:2px solid #1a1a1a;padding:2px 8px;">PAYSLIP · ${esc(r.label)}</p>
      </div>
      <p style="margin:2px 0;font-weight:bold;">${esc(l.code)} ${esc(l.name)}${l.designation ? ` · ${esc(l.designation)}` : ""}</p>
      <p style="margin:2px 0;">Department: ${esc(l.department)}${l.pan ? ` · PAN ${esc(l.pan)}` : ""}</p>
      <p style="margin:2px 0;">Days: ${l.daysEmployed - l.unpaidDays} paid of ${l.daysInMonth}${l.unpaidDays ? ` (${l.unpaidDays} unpaid)` : ""}</p>
      <p style="margin:8px 0 2px;font-weight:bold;">Earnings</p>
      ${row("Basic", l.earnedBasic)}${row("Allowances", l.allowances)}${row(`Overtime ${l.otHours} h x ${money(l.otRate)}`, l.otAmount)}${row("Festival allowance", l.festival)}${row(`Bonus${l.bonusReason ? ` (${esc(l.bonusReason)})` : ""}`, l.bonus)}${row(`Arrears${l.arrearsReason ? ` (${esc(l.arrearsReason)})` : ""}`, l.arrears)}
      <div style="display:flex;justify-content:space-between;font-weight:bold;border-top:1px solid #1a1a1a;"><span>Gross</span><span>${money(l.gross)}</span></div>
      <p style="margin:8px 0 2px;font-weight:bold;">Deductions</p>
      ${row("SSF (11%)", l.ssfEmployee)}${row("Income tax (TDS)", l.tds)}${row("Advance recovered", l.advanceRecovery)}${row(`Fine${l.fineReason ? ` (${esc(l.fineReason)})` : ""}`, l.fine)}${row(`Other${l.otherReason ? ` (${esc(l.otherReason)})` : ""}`, l.otherDeduction)}
      <div style="display:flex;justify-content:space-between;font-weight:bold;font-size:14px;border-top:2px solid #1a1a1a;margin-top:6px;padding-top:4px;"><span>NET PAY</span><span>Rs. ${money(l.net)}</span></div>
      <p style="margin:8px 0 2px;font-size:11px;">LHC also provides: ${l.ssfEmployer ? `SSF (employer) Rs. ${money(l.ssfEmployer)}` : ""}${l.gratuity ? `gratuity Rs. ${money(l.gratuity)}` : ""}</p>
      <p style="margin:2px 0;font-size:11px;">Paid so far Rs. ${money(l.paid)}${l.owed > 0 ? ` · still to pay Rs. ${money(l.owed)}` : ""}</p>
      <div style="display:flex;justify-content:space-between;margin-top:32px;font-size:11px;"><span>Prepared by ____________</span><span>Received by ____________</span></div>
    </div>`).join("");
  printReceiptHtml(slips);
}

// ── Payroll of a month ──
function PayrollTab({ role }: { role: string }) {
  const { month, picker } = useMonths();
  const run = useToastRun();
  const [r, setR] = useState<any>(null);
  const [festival, setFestival] = useState(false);
  const [pay, setPay] = useState<Record<string, string>>({});
  const load = useCallback(() => { if (month) apiJson(`/payroll/register?month=${month}`).then(setR).catch(() => setR(null)); }, [month]);
  useEffect(() => { setR(null); load(); }, [load]);
  const acc = useAccess(); // Build 11: Payroll page actions
  const approver = acc.can("payroll", "payroll_approve"), fines = acc.can("payroll", "payroll_fine");
  const draft = r?.run?.status === "draft", approved = r?.run?.status === "approved";
  const patch = async (l: any, k: string, v: string) => { if (String(l[k] ?? "") === v) return; await run(() => apiJson(`/payroll/payslips/${l.payslipId}`, "PATCH", { [k]: k.endsWith("Reason") ? v : v === "" ? 0 : Number(v) })); load(); };
  // usability 2026-11-30: an approved (or no-payroll) month shows its figures as text, not as boxes that cannot be typed in
  // QA part 3: an approved month showed raw numbers (2500, 2000 glued to its reason); money is formatted, counts are not
  const cell = (l: any, k: string, w = "w-20", disabled = false) => !draft ? <span className={`inline-block ${w} text-right tabular-nums`}>{Number(l[k] ?? 0) ? (k === "otHours" || k === "unpaidDays" ? l[k] : amt(Number(l[k]))) : "–"}</span> : <Input className={`h-7 ${w} text-right px-1`} defaultValue={l[k] ?? ""} disabled={!draft || disabled} onBlur={e => patch(l, k, e.target.value)} key={`${l.payslipId}-${k}-${l[k]}`} />;
  const reason = (l: any, k: string, disabled = false) => !draft ? <span className="block text-xs text-muted-foreground">{l[k] ?? ""}</span> : <Input className="h-7 w-28 px-1 text-xs" placeholder="reason" defaultValue={l[k] ?? ""} disabled={!draft || disabled} onBlur={e => patch(l, k, e.target.value)} key={`${l.payslipId}-${k}-${l[k]}`} />;
  return (
    <div className="space-y-3 mt-3">
      <div className="flex flex-wrap items-end justify-between gap-2">{picker}
        <div className="flex flex-wrap gap-2">{r?.list?.length > 0 && <Button size="sm" variant="outline" onClick={() => printPayslips(r)}>Print all payslips</Button>}
          {month && <DownloadButtons path={`/reports/export/payroll-register?month=${month}`} />}</div></div>
      {!r && month && <p className="text-sm text-muted-foreground">Loading…</p>}
      {r && !r.run && <Card><CardContent className="p-3 space-y-2 text-sm">
        <p>No payroll for {r.label} yet.</p>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={festival} onChange={e => setFestival(e.target.checked)} /> Add the festival (Dashain) allowance this month</label>
        <div className="flex flex-wrap gap-2"><Button size="sm" onClick={async () => { await run(() => apiJson("/payroll/runs", "POST", { month, festival }), "Draft made"); load(); }}>Make the draft</Button>
          {approver && <Button size="sm" variant="outline" onClick={async () => { const why = await askText({ title: "No payroll this month?", body: "The month is marked as having no payroll, so it can be posted without one.", label: "Reason", confirm: "Mark no payroll" }); if (why) { await run(() => apiJson("/payroll/no-payroll", "POST", { month, reason: why }), "Marked no payroll"); load(); } }}>No payroll this month</Button>}</div>
      </CardContent></Card>}
      {r?.run && <>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <WorkStatus status={r.run.status} />
          <span className="text-muted-foreground">{r.label} · {bsAd(r.from)} to {bsAd(r.to)}{r.run.approvedBy ? ` · approved by ${r.run.approvedBy}` : ""}</span>
          {r.posted && <span className="text-xs text-muted-foreground">posted as {r.posted.entryNo}</span>}
          {draft && <Button size="sm" variant="outline" onClick={async () => { await run(() => apiJson(`/payroll/runs/${r.run.id}/refresh`, "POST")); load(); }}>Recalculate</Button>}
          {draft && approver && <Button size="sm" onClick={async () => { await run(() => apiJson(`/payroll/runs/${r.run.id}/approve`, "POST"), "Payroll approved"); load(); }}>Approve</Button>}
          {!draft && approver && <Button size="sm" variant="outline" onClick={async () => { const why = await askText({ title: "Reopen this payroll?", body: "It goes back to a draft that can be changed and approved again.", label: "Reason", confirm: "Reopen payroll" }); if (why) { await run(() => apiJson(`/payroll/runs/${r.run.id}/reopen`, "POST", { reason: why }), "Reopened"); load(); } }}>Reopen</Button>}
        </div>
        {r.run.note && <p className="text-sm text-muted-foreground">{r.run.note}</p>}
        {r.list.length > 0 && <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-xs min-w-[1500px]">
          <thead className="text-muted-foreground bg-muted/40"><tr><th className={`${th} min-w-[150px]`}>Employee</th><th className={thr}>Days</th><th className={thr}>Unpaid</th><th className={thr}>Basic + allow.</th><th className={thr}>OT hours</th><th className={thr}>OT rate</th>
            <th className={thr}>Festival</th><th className={thr}>Bonus</th><th className={thr}>Arrears (+/-)</th><th className={thr}>Gross</th><th className={thr}>TDS</th><th className={thr}>Advance</th><th className={thr}>Fine</th><th className={thr}>Other</th>
            <th className={thr}>Net</th><th className={thr}>Gratuity</th><th className={`${th} sticky right-0 bg-muted`}>Pay</th></tr></thead>
          <tbody className="divide-y">{r.list.map((l: any) => <tr key={l.payslipId} className="align-top">
            <td className={td}><span className="font-medium">{l.name}</span><span className="block text-muted-foreground">{l.code} · {l.department}</span>
              {(l.detail?.errors ?? []).map((x: string) => <span key={x} className="block text-red-700">{x}</span>)}{(l.detail?.warnings ?? []).map((x: string) => <span key={x} className="block text-amber-700">{x}</span>)}
              <button className="text-xs underline text-muted-foreground" onClick={() => printPayslips(r, l.payslipId)}>Payslip</button></td>
            <td className={tdr}>{l.daysEmployed}/{l.daysInMonth}</td><td className={tdr}>{cell(l, "unpaidDays", "w-14")}</td><td className={tdr}>{amt(l.earnedBasic + l.allowances)}</td>
            <td className={tdr}>{cell(l, "otHours", "w-14")}</td><td className={tdr}>{cell(l, "otRate")}</td><td className={tdr}>{cell(l, "festival")}</td>
            <td className={tdr}>{cell(l, "bonus")}{l.bonus ? reason(l, "bonusReason") : null}</td><td className={tdr}>{cell(l, "arrears")}{l.arrears ? reason(l, "arrearsReason") : null}</td>
            <td className={`${tdr} font-medium`}>{amt(l.gross)}</td><td className={tdr}>{amt(l.tds)}</td><td className={tdr}>{cell(l, "advanceRecovery")}</td>
            <td className={tdr}>{cell(l, "fine", "w-20", !fines)}{(l.fine || fines) && draft ? reason(l, "fineReason", !fines) : null}</td>
            <td className={tdr}>{cell(l, "otherDeduction")}{l.otherDeduction ? reason(l, "otherReason") : null}</td>
            <td className={`${tdr} font-semibold`}>{amt(l.net)}</td><td className={tdr}>{amt(l.gratuity)}</td>
            <td className={`${td} sticky right-0 bg-card shadow-[-4px_0_6px_-4px_rgba(0,0,0,0.15)]`}>{approved && l.owed > 0.004 ? <div className="flex flex-wrap gap-1 items-center">
              <Input className="h-7 w-24 px-1 text-right" placeholder={l.owed.toFixed(2)} value={pay[`${l.employeeId}a`] ?? ""} onChange={e => setPay(p => ({ ...p, [`${l.employeeId}a`]: e.target.value }))} />
              <select className="h-7 rounded border px-1" value={pay[`${l.employeeId}v`] ?? "bank:nabil"} onChange={e => setPay(p => ({ ...p, [`${l.employeeId}v`]: e.target.value }))}>
                <option value="bank:nabil">Bank Nabil</option><option value="bank:hbl">Bank HBL</option><option value="cheque:nabil">Cheque Nabil</option><option value="cheque:hbl">Cheque HBL</option><option value="drawer:">Cash drawer</option></select>
              <Button size="sm" className="h-7" onClick={async () => { const [paidVia, bankAccount] = (pay[`${l.employeeId}v`] ?? "bank:nabil").split(":");
                const amount = pay[`${l.employeeId}a`]; const p = await run(() => apiJson("/payroll/payments", "POST", { runId: r.run.id, employeeId: l.employeeId, paidVia, bankAccount: bankAccount || undefined, amount: amount || undefined }), "Paid");
                if (p) { setPay(x => ({ ...x, [`${l.employeeId}a`]: "" })); load(); } }}>Pay</Button></div>
              : approved ? <span className="text-emerald-700">paid</span> : <span className="text-muted-foreground">after approval</span>}</td>
          </tr>)}
            <tr className="font-semibold border-t-2"><td className={td}>Total</td><td colSpan={8}></td><td className={tdr}>{amt(r.totals.gross)}</td><td className={tdr}>{amt(r.totals.tds)}</td><td className={tdr}>{amt(r.totals.advanceRecovery)}</td>
              <td className={tdr}>{amt(r.totals.fine)}</td><td className={tdr}>{amt(r.totals.otherDeduction)}</td><td className={tdr}>{amt(r.totals.net)}</td><td className={tdr}>{amt(r.totals.gratuity)}</td><td className={`${td} sticky right-0 bg-card`}>paid {amt(r.totals.paid)}</td></tr>
          </tbody></table></CardContent></Card>}
        <p className="text-sm text-muted-foreground">Staff cost this month (gross + employer SSF + gratuity): {amt(r.cost)}. Overtime is hours x the rate entered (LHC sets the rate). Fines are set by the admin only.</p>
      </>}
    </div>
  );
}

// QA polish A: correct a mistyped salary row (admin). The server refuses a row an approved payroll used; its words are shown as they are.
function CorrectSalary({ row, onClose, onDone }: { row: any; onClose: () => void; onDone: () => void }) {
  const { toast } = useToast();
  const [basic, setBasic] = useState(String(row.basic ?? ""));
  const [al, setAl] = useState<{ name: string; amount: string; taxable: boolean }[]>((row.allowances ?? []).map((a: any) => ({ name: a.name, amount: String(a.amount), taxable: a.taxable !== false })));
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const setA = (i: number, k: string, v: any) => setAl(xs => xs.map((a, j) => (j === i ? { ...a, [k]: v } : a)));
  const save = async () => {
    setBusy(true); setErr(null);
    try {
      await apiJson(`/payroll/structures/${row.id}`, "PATCH", { basic: Number(basic), reason, allowances: al.filter(a => a.name.trim()).map(a => ({ name: a.name.trim(), amount: Number(a.amount || 0), taxable: a.taxable })) });
      toast({ title: "Salary corrected", description: "Draft payrolls were refreshed." }); onDone();
    } catch (e: any) { setErr(e?.error ?? "The salary was not corrected."); }
    finally { setBusy(false); }
  };
  return (
    <div className="mt-1 mb-2 rounded border p-2 space-y-2 text-xs">
      <p className="font-semibold">Correct the salary from {bsAd(row.effectiveFrom)}</p>
      <p className="text-muted-foreground">For a typing mistake. A salary an approved payroll already used cannot be corrected: set the new salary from a later date instead.</p>
      <label className="block space-y-0.5"><span className="text-muted-foreground">Basic</span><Input type="number" inputMode="decimal" className="h-8 w-32" value={basic} onChange={e => setBasic(e.target.value)} /></label>
      {al.map((a, i) => <div key={i} className="flex flex-wrap items-end gap-2">
        <label className="space-y-0.5"><span className="block text-muted-foreground">Allowance</span><Input className="h-8 w-32" value={a.name} onChange={e => setA(i, "name", e.target.value)} /></label>
        <label className="space-y-0.5"><span className="block text-muted-foreground">Amount</span><Input type="number" inputMode="decimal" className="h-8 w-24" value={a.amount} onChange={e => setA(i, "amount", e.target.value)} /></label>
        <label className="flex h-8 items-center gap-1"><input type="checkbox" checked={a.taxable} onChange={e => setA(i, "taxable", e.target.checked)} /> taxable</label>
        <button type="button" className="h-8 underline" onClick={() => setAl(xs => xs.filter((_, j) => j !== i))}>remove</button></div>)}
      <button type="button" className="underline text-primary-text" onClick={() => setAl(xs => [...xs, { name: "", amount: "", taxable: true }])}>Add an allowance</button>
      <label className="block space-y-0.5"><span className="text-muted-foreground">Reason (required)</span><Input className="h-8 max-w-md" placeholder="e.g. typed 2,500 for 25,000" value={reason} onChange={e => setReason(e.target.value)} /></label>
      {err && <p role="alert" className="text-red-700">{err}</p>}
      <div className="flex gap-2"><Button size="sm" disabled={busy || !reason.trim() || basic === "" || !(Number(basic) >= 0)} onClick={save}>{busy ? "Saving…" : "Save the correction"}</Button>
        <Why text={!busy && (basic === "" || !(Number(basic) >= 0) ? "Type the corrected basic salary first." : !reason.trim() && "Type the reason first.")} />
        <Button size="sm" variant="outline" onClick={onClose}>Cancel</Button></div>
    </div>
  );
}

// ── Employees ──
function EmployeesTab({ role }: { role: string }) {
  const run = useToastRun();
  const staffEdit = useAccess().can("payroll", "payroll_staff"); // Build 11: "Employees and salaries"
  const [list, setList] = useState<any[]>([]);
  const [f, setF] = useState<Record<string, any>>({ department: "kitchen", joinDate: today() });
  const [open, setOpen] = useState<any>(null);
  const [fix, setFix] = useState<any>(null); // the salary row being corrected (item A)
  const [s, setS] = useState<Record<string, any>>({ effectiveFrom: today(), allowances: [] });
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => { setFailed(false); return apiJson("/payroll/employees").then(setList).catch(() => setFailed(true)); }, []);
  useEffect(() => { load(); }, [load]);
  const show = async (id: number) => setOpen(await apiJson(`/payroll/employees/${id}`));
  const set = (k: string) => (e: any) => setF(x => ({ ...x, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));
  return (
    <div className="space-y-3 mt-3">
      {failed && <LoadError onRetry={load} />}
      <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-sm min-w-[760px]"><thead className="text-xs text-muted-foreground bg-muted/40"><tr><th className={th}>Employee</th><th className={th}>Department</th><th className={th}>Joined</th><th className={thr}>Basic</th><th className={thr}>Allowances</th><th className={thr}>OT rate</th><th className={thr}>Advance owed</th><th className={th}>Status</th></tr></thead>
        <tbody className="divide-y">{list.length === 0 && !failed && <tr><td colSpan={8} className="px-3 py-3 text-sm text-muted-foreground">No employee yet. Everyone paid a salary is listed here: Add the employee (below) adds the first one.</td></tr>}
          {list.map(e => <tr key={e.id} className="cursor-pointer hover:bg-muted/30" onClick={() => show(e.id)}><td className={td}>{e.name}<span className="block text-xs text-muted-foreground">{e.code}{e.pan ? ` · PAN ${e.pan}` : " · no PAN"}{e.ssfRegistered ? " · SSF" : ""}</span></td>
            <td className={td}>{e.department}</td><td className={td}>{bsAd(e.joinDate)}</td>{e.salary ? <><td className={tdr}>{amt(e.salary.basic ?? 0)}</td><td className={tdr}>{amt((e.salary.allowances ?? []).reduce((t: number, a: any) => t + a.amount, 0))}</td></>
              : <td colSpan={2} className={tdr}><button type="button" className="text-xs font-medium text-amber-800 underline" onClick={ev => { ev.stopPropagation(); show(e.id); }}>No salary yet: set it</button></td>}
            <td className={tdr}>{e.otRate == null ? "—" : amt(e.otRate)}</td><td className={tdr}>{e.advance?.owed ? amt(e.advance.owed) : ""}</td><td className={td}><WorkStatus status={e.status} />{e.leaveDate ? <span className="block text-xs text-muted-foreground">{bsAd(e.leaveDate)}</span> : null}</td></tr>)}</tbody></table></CardContent></Card>

      {open && <Card><CardContent className="p-3 space-y-2 text-sm">
        <div className="flex justify-between"><p className="font-semibold">{open.code} {open.name}</p><Button size="sm" variant="ghost" onClick={() => setOpen(null)}>Close</Button></div>
        <p className="text-sm text-muted-foreground">{open.department}{open.designation ? ` · ${open.designation}` : ""} · joined {bsAd(open.joinDate)} · tax {open.taxStatus} · paid by {open.payVia}{open.bankAccountNo ? ` (${open.bankName ?? ""} ${open.bankAccountNo})` : ""} · SSF {open.ssfRegistered ? `yes (${open.ssfNo ?? "no number"})` : "no (gratuity provided)"}</p>
        <p className="text-xs font-semibold uppercase text-muted-foreground">Salary history</p>
        {open.structures.map((x: any) => <div key={x.id}><p className="text-sm">From {bsAd(x.effectiveFrom)}: basic {amt(x.basic)}{(x.allowances ?? []).map((a: any) => ` · ${a.name} ${amt(a.amount)}${a.taxable ? "" : " (not taxable)"}`).join("")}{x.note ? ` · ${x.note}` : ""}
            {staffEdit && fix?.id !== x.id && <button type="button" className="ml-2 text-primary-text underline" onClick={() => setFix(x)}>Correct</button>}</p>
          {staffEdit && fix?.id === x.id && <CorrectSalary row={x} onClose={() => setFix(null)} onDone={() => { setFix(null); show(open.id); load(); }} />}</div>)}
        {staffEdit && <div className="flex flex-wrap gap-2 items-end rounded border p-2">
          <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">From</span><Input type="date" className="h-8" value={s.effectiveFrom} onChange={e => setS(x => ({ ...x, effectiveFrom: e.target.value }))} /></label>
          <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Basic</span><Input type="number" className="h-8 w-28" value={s.basic ?? ""} onChange={e => setS(x => ({ ...x, basic: e.target.value }))} /></label>
          <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Allowance name</span><Input className="h-8 w-32" value={s.aName ?? ""} onChange={e => setS(x => ({ ...x, aName: e.target.value }))} /></label>
          <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Amount</span><Input type="number" className="h-8 w-24" value={s.aAmount ?? ""} onChange={e => setS(x => ({ ...x, aAmount: e.target.value }))} /></label>
          <label className="text-xs flex items-center gap-1"><input type="checkbox" checked={s.aTaxable !== false} onChange={e => setS(x => ({ ...x, aTaxable: e.target.checked }))} /> taxable</label>
          <Button size="sm" disabled={!(Number(s.basic) >= 0) || s.basic === undefined || s.basic === ""} onClick={async () => {
            const allowances = s.aName ? [{ name: s.aName, amount: Number(s.aAmount || 0), taxable: s.aTaxable !== false }] : [];
            if (await run(() => apiJson(`/payroll/employees/${open.id}/structures`, "POST", { effectiveFrom: s.effectiveFrom, basic: Number(s.basic), allowances }), "Salary set")) { setS({ effectiveFrom: today() }); show(open.id); load(); } }}>Set the salary</Button>
          <Why text={(s.basic === undefined || s.basic === "" || !(Number(s.basic) >= 0)) && "Type the basic salary first."} />
        </div>}
        {staffEdit && <div className="flex flex-wrap gap-2 items-end">
          <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">OT rate (per hour)</span><Input type="number" className="h-8 w-24" defaultValue={open.otRate ?? ""} onBlur={async e => { await run(() => apiJson(`/payroll/employees/${open.id}`, "PATCH", { otRate: e.target.value })); load(); }} /></label>
          <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">PAN</span><Input className="h-8 w-28" defaultValue={open.pan ?? ""} onBlur={async e => { await run(() => apiJson(`/payroll/employees/${open.id}`, "PATCH", { pan: e.target.value })); load(); }} /></label>
          <label className="text-xs flex items-center gap-1"><input type="checkbox" defaultChecked={open.ssfRegistered} onChange={async e => { await run(() => apiJson(`/payroll/employees/${open.id}`, "PATCH", { ssfRegistered: e.target.checked })); show(open.id); }} /> in SSF</label>
          {open.status === "active" && <Button size="sm" variant="outline" onClick={async () => { const d = await askText({ title: `Mark ${open.name ?? "this employee"} as left?`, label: "Last day of work", hint: "As YYYY-MM-DD, e.g. 2026-12-31.", initial: today(), confirm: "Next" }); const why = d && await askText({ title: "Why did they leave?", label: "Reason", confirm: "Mark as left" });
            if (d && why) { await run(() => apiJson(`/payroll/employees/${open.id}`, "PATCH", { leaveDate: d, leaveReason: why }), "Marked as left"); show(open.id); load(); } }}>Mark as left</Button>}
        </div>}
        <p className="text-xs font-semibold uppercase text-muted-foreground pt-1">Payslips</p>
        {open.payslips.map((p: any) => <p key={p.id} className="text-xs flex justify-between"><span className="flex items-center gap-2">{p.month} <WorkStatus status={p.status} /></span><span>gross {amt(p.gross)} · TDS {amt(p.tds)} · net {amt(p.net)}</span></p>)}
      </CardContent></Card>}

      {staffEdit && <Card><CardContent className="p-3 space-y-2"><p className="text-sm font-semibold">Add an employee</p>
        <div className="grid sm:grid-cols-4 gap-2">
          <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Name</span><Input className="h-9" value={f.name ?? ""} onChange={set("name")} /></label>
          <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Department</span><select className={SEL} value={f.department} onChange={set("department")}>{DEPTS.map(d => <option key={d}>{d}</option>)}</select></label>
          <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Joined</span><Input type="date" className="h-9" value={f.joinDate} onChange={set("joinDate")} /></label>
          <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Designation</span><Input className="h-9" value={f.designation ?? ""} onChange={set("designation")} /></label>
          <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Phone</span><Input className="h-9" value={f.phone ?? ""} onChange={set("phone")} /></label>
          <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">PAN (9 digits)</span><Input className="h-9" value={f.pan ?? ""} onChange={set("pan")} /></label>
          <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Tax status</span><select className={SEL} value={f.taxStatus ?? "single"} onChange={set("taxStatus")}><option>single</option><option>couple</option></select></label>
          <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">OT rate (per hour)</span><Input type="number" className="h-9" value={f.otRate ?? ""} onChange={set("otRate")} /></label>
          <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Paid by</span><select className={SEL} value={f.payVia ?? "bank"} onChange={set("payVia")}><option value="bank">bank</option><option value="cash">cash</option></select></label>
          <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Their bank</span><Input className="h-9" value={f.bankName ?? ""} onChange={set("bankName")} /></label>
          <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Account number</span><Input className="h-9" value={f.bankAccountNo ?? ""} onChange={set("bankAccountNo")} /></label>
          <label className="text-xs flex items-center gap-2 pt-5"><input type="checkbox" checked={!!f.ssfRegistered} onChange={set("ssfRegistered")} /> Registered with SSF</label>
        </div>
        <Button size="sm" disabled={!f.name?.trim()} onClick={async () => { if (await run(() => apiJson("/payroll/employees", "POST", { ...f, otRate: f.otRate === "" ? null : f.otRate }), "Employee added")) { setF({ department: "kitchen", joinDate: today() }); load(); } }}>Add the employee</Button>
        <Why text={!f.name?.trim() && "Type the employee's name first."} />
        <p className="text-sm text-muted-foreground">Then open the employee and set their salary (basic and allowances from a date).</p>
      </CardContent></Card>}
    </div>
  );
}

// ── Advances ──
function AdvancesTab({ role }: { role: string }) {
  const run = useToastRun();
  const [list, setList] = useState<any[]>([]);
  const [emps, setEmps] = useState<any[]>([]);
  const [f, setF] = useState<Record<string, string>>({ kind: "advance", paidVia: "drawer", date: today() });
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => { setFailed(false); apiJson("/payroll/advances").then(setList).catch(() => setFailed(true)); apiJson("/payroll/employees").then(setEmps).catch(() => setFailed(true)); }, []);
  useEffect(() => { load(); }, [load]);
  const set = (k: string) => (e: any) => setF(x => ({ ...x, [k]: e.target.value }));
  return (
    <div className="space-y-3 mt-3">
      <Card><CardContent className="p-3 space-y-2"><p className="text-sm font-semibold">Give an advance or loan</p>
        <div className="grid sm:grid-cols-4 gap-2">
          <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Employee</span><select className={SEL} value={f.employeeId ?? ""} onChange={set("employeeId")}><option value="">Choose…</option>{emps.filter(e => e.status === "active").map(e => <option key={e.id} value={e.id}>{e.code} {e.name}</option>)}</select></label>
          <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Kind</span><select className={SEL} value={f.kind} onChange={set("kind")}><option value="advance">Advance now</option><option value="opening">Opening advance (already given)</option></select></label>
          <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Date</span><Input type="date" className="h-9" value={f.date} onChange={set("date")} /></label>
          <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Amount</span><Input type="number" className="h-9" value={f.amount ?? ""} onChange={set("amount")} /></label>
          <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Monthly instalment</span><Input type="number" className="h-9" value={f.instalment ?? ""} onChange={set("instalment")} /></label>
          {f.kind === "advance" && <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Paid</span><select className={SEL} value={f.paidVia} onChange={set("paidVia")}><option value="drawer">Cash drawer (CV)</option><option value="bank">Bank transfer</option><option value="cheque">Cheque</option></select></label>}
          {f.kind === "advance" && f.paidVia !== "drawer" && <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Bank</span><select className={SEL} value={f.bankAccount ?? ""} onChange={set("bankAccount")}><option value="">Choose…</option><option value="nabil">Nabil</option><option value="hbl">HBL</option></select></label>}
          <label className="text-xs space-y-0.5 sm:col-span-2"><span className="block text-muted-foreground">Reason</span><Input className="h-9" value={f.reason ?? ""} onChange={set("reason")} /></label>
        </div>
        <Button size="sm" disabled={!f.employeeId || !(Number(f.amount) > 0) || !f.reason?.trim()} onClick={async () => { if (await run(() => apiJson("/payroll/advances", "POST", { ...f, employeeId: Number(f.employeeId), amount: Number(f.amount), instalment: Number(f.instalment || 0) }), "Advance recorded")) { setF({ kind: "advance", paidVia: "drawer", date: today() }); load(); } }}>Record advance</Button>
        <Why text={!f.employeeId ? "Choose the employee first." : !(Number(f.amount) > 0) ? "Type the amount first." : !f.reason?.trim() && "Type the reason first."} />
      </CardContent></Card>
      {failed && <LoadError onRetry={load} />}
      <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-sm min-w-[700px]"><thead className="text-xs text-muted-foreground bg-muted/40"><tr><th className={th}>Date</th><th className={th}>Voucher</th><th className={th}>Employee</th><th className={thr}>Amount</th><th className={thr}>Instalment</th><th className={th}>Reason</th><th className={th}></th></tr></thead>
        <tbody className="divide-y">{list.length === 0 && !failed && <tr><td colSpan={7} className="px-3 py-3 text-sm text-muted-foreground">No advance yet. Salary advances and staff loans are recorded with Give an advance or loan (above) and taken back from the payroll.</td></tr>}
          {list.map(a => <tr key={a.id} className={a.status !== "active" ? "line-through opacity-60" : ""}><td className={td}>{bsAd(a.advanceDate)}</td><td className={`${td} text-xs`}>{a.voucherNo ?? "opening"}</td><td className={td}>{a.employee}</td>
            <td className={tdr}>{amt(a.amount)}</td><td className={tdr}>{amt(a.instalment)}</td><td className={`${td} text-xs`}>{a.reason}</td>
            <td className={td}>{role === "admin" && a.status === "active" && <Button size="sm" variant="ghost" onClick={async () => { const why = await askText({ title: "Void this advance?", body: "The advance stays in the list as voided.", label: "Reason", confirm: "Void advance", cancel: "Keep advance", danger: true, undoable: false }); if (why) { await run(() => apiJson(`/payroll/advances/${a.id}/void`, "POST", { reason: why }), "Voided"); load(); } }}>Void</Button>}</td></tr>)}</tbody></table></CardContent></Card>
    </div>
  );
}

// ── Reports ──
function ReportsTab() {
  const { month, picker } = useMonths();
  const [t, setT] = useState<any>(null), [s, setS] = useState<any>(null), [failed, setFailed] = useState(false), [again, setAgain] = useState(0);
  useEffect(() => { if (!month) return; setT(null); setS(null); setFailed(false);
    apiJson(`/payroll/reports/salary-tds?month=${month}`).then(setT).catch(() => setFailed(true)); apiJson(`/payroll/reports/ssf?month=${month}`).then(setS).catch(() => setFailed(true)); }, [month, again]);
  return (
    <div className="space-y-3 mt-3">
      <div className="flex flex-wrap items-end gap-2">{picker}</div>
      {failed && <LoadError text="Could not load this report. Try again." onRetry={() => setAgain(n => n + 1)} />}
      {t && <Card><CardContent className="p-3 space-y-2">
        <div className="flex flex-wrap justify-between gap-2"><p className="text-sm font-semibold">TDS on salary · {t.label} (fiscal year {t.fiscalYear})</p>{month && <DownloadButtons path={`/reports/export/salary-tds?month=${month}`} />}</div>
        <table className="w-full text-sm"><thead className="text-xs text-muted-foreground"><tr><th className={th}>Employee</th><th className={th}>PAN</th><th className={thr}>Taxable</th><th className={thr}>TDS</th><th className={thr}>Taxable this year</th><th className={thr}>TDS this year</th></tr></thead>
          <tbody className="divide-y">{t.list.length === 0 && <tr><td colSpan={6} className="px-2 py-2 text-xs text-muted-foreground">No approved payroll this month.</td></tr>}
            {t.list.map((l: any) => <tr key={l.employeeId}><td className={td}>{l.name}</td><td className={`${td} ${l.noPan ? "text-amber-700" : ""}`}>{l.pan ?? "no PAN"}</td><td className={tdr}>{amt(l.taxable)}</td><td className={tdr}>{amt(l.tds)}</td><td className={tdr}>{amt(l.ytdTaxable)}</td><td className={tdr}>{amt(l.ytdTds)}</td></tr>)}
            <tr className="font-semibold border-t-2"><td className={td} colSpan={2}>Total</td><td className={tdr}>{amt(t.totals.taxable)}</td><td className={tdr}>{amt(t.totals.tds)}</td><td colSpan={2}></td></tr></tbody></table>
        <p className="text-sm text-muted-foreground">{t.deposit.note} All TDS of the month: withheld {amt(t.deposit.withheld)}, deposited {amt(t.deposit.deposited)}, still to deposit {amt(t.deposit.toDeposit)}. {t.due.text}</p>
      </CardContent></Card>}
      {s && <Card><CardContent className="p-3 space-y-2">
        <div className="flex flex-wrap justify-between gap-2"><p className="text-sm font-semibold">SSF · {s.label}</p>{month && <DownloadButtons path={`/reports/export/ssf?month=${month}`} />}</div>
        {s.note && <p className="text-sm bg-sky-50 text-sky-900 border border-sky-200 rounded-md px-3 py-2">{s.note}</p>}
        {s.list.length > 0 && <table className="w-full text-sm"><thead className="text-xs text-muted-foreground"><tr><th className={th}>Employee</th><th className={th}>SSF number</th><th className={thr}>Base</th><th className={thr}>Employee</th><th className={thr}>Employer</th><th className={thr}>Total</th></tr></thead>
          <tbody className="divide-y">{s.list.map((l: any) => <tr key={l.employeeId}><td className={td}>{l.name}</td><td className={td}>{l.ssfNo}</td><td className={tdr}>{amt(l.base)}</td><td className={tdr}>{amt(l.employee)}</td><td className={tdr}>{amt(l.employer)}</td><td className={tdr}>{amt(l.total)}</td></tr>)}</tbody></table>}
        <p className="text-sm text-muted-foreground">Owed {amt(s.owed)} · deposited {amt(s.deposited)} · still to deposit {amt(s.toDeposit)}. {s.due.text} The SSF deposit is a tax payment voucher (kind SSF deposit).</p>
      </CardContent></Card>}
    </div>
  );
}

// ── Rules and slabs ──
function RulesTab() {
  const run = useToastRun();
  const [d, setD] = useState<any>(null);
  const [slab, setSlab] = useState<Record<string, string>>({ fiscalYear: "2083/84", taxStatus: "single" });
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => { setFailed(false); return apiJson("/payroll/rules").then(setD).catch(() => setFailed(true)); }, []);
  useEffect(() => { load(); }, [load]);
  if (!d) return failed ? <LoadError className="mt-3" onRetry={load} /> : <p className="text-sm text-muted-foreground mt-3">Loading…</p>;
  return (
    <div className="space-y-3 mt-3">
      <p className="text-sm bg-amber-50 text-amber-900 border border-amber-200 rounded-md px-3 py-2">These values are UNVERIFIED researched starting points. The accountant checks each one and confirms it; a payroll cannot be approved while a rule it uses is unconfirmed. Changing a value clears its confirmation.</p>
      <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-sm min-w-[640px]"><thead className="text-xs text-muted-foreground bg-muted/40"><tr><th className={th}>Rule</th><th className={thr}>Value</th><th className={th}>Note</th><th className={th}>Confirmed</th></tr></thead>
        <tbody className="divide-y">{d.rules.map((r: any) => <tr key={r.code}><td className={td}>{r.label}<span className="block text-xs text-muted-foreground">{r.code}</span></td>
          <td className={tdr}><Input className="h-8 w-28 text-right" defaultValue={r.value ?? ""} key={`${r.code}-${r.value}`} onBlur={async e => { if (String(r.value ?? "") !== e.target.value) { await run(() => apiJson(`/payroll/rules/${r.code}`, "PATCH", { value: e.target.value })); load(); } }} /></td>
          <td className={`${td} text-xs`}>{r.note}</td>
          <td className={td}>{r.confirmedBy ? <span className="text-xs text-emerald-700">{r.confirmedBy}</span> : <Button size="sm" variant="outline" onClick={async () => { await run(() => apiJson(`/payroll/rules/${r.code}/confirm`, "POST"), "Confirmed"); load(); }}>Confirm</Button>}</td></tr>)}</tbody></table></CardContent></Card>
      <p className="text-sm font-semibold">Income tax slabs (annual taxable income)</p>
      <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-sm min-w-[600px]"><thead className="text-xs text-muted-foreground bg-muted/40"><tr><th className={th}>Fiscal year</th><th className={th}>Status</th><th className={thr}>Slab</th><th className={thr}>Up to</th><th className={thr}>Rate %</th><th className={th}>Note</th><th className={th}>Confirmed</th></tr></thead>
        <tbody className="divide-y">{d.slabs.map((s: any) => <tr key={s.id}><td className={td}>{s.fiscalYear}</td><td className={td}>{s.taxStatus}</td><td className={tdr}>{s.seq}</td><td className={tdr}>{s.upto == null ? "no limit" : amt(s.upto)}</td><td className={tdr}>{s.rate}</td><td className={`${td} text-xs`}>{s.note}</td>
          <td className={td}>{s.confirmedBy ? <span className="text-xs text-emerald-700">{s.confirmedBy}</span> : <Button size="sm" variant="outline" onClick={async () => { await run(() => apiJson(`/payroll/slabs/${s.id}/confirm`, "POST"), "Confirmed"); load(); }}>Confirm</Button>}</td></tr>)}</tbody></table></CardContent></Card>
      <div className="flex flex-wrap gap-2 items-end">
        <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Fiscal year</span><Input className="h-8 w-24" value={slab.fiscalYear} onChange={e => setSlab(x => ({ ...x, fiscalYear: e.target.value }))} /></label>
        <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Status</span><select className={select} value={slab.taxStatus} onChange={e => setSlab(x => ({ ...x, taxStatus: e.target.value }))}><option>single</option><option>couple</option></select></label>
        <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Slab no.</span><Input type="number" className="h-8 w-16" value={slab.seq ?? ""} onChange={e => setSlab(x => ({ ...x, seq: e.target.value }))} /></label>
        <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Up to (empty: no limit)</span><Input type="number" className="h-8 w-32" value={slab.upto ?? ""} onChange={e => setSlab(x => ({ ...x, upto: e.target.value }))} /></label>
        <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Rate %</span><Input type="number" className="h-8 w-20" value={slab.rate ?? ""} onChange={e => setSlab(x => ({ ...x, rate: e.target.value }))} /></label>
        <label className="text-xs space-y-0.5"><span className="block text-muted-foreground">Note (source)</span><Input className="h-8 w-48" value={slab.note ?? ""} onChange={e => setSlab(x => ({ ...x, note: e.target.value }))} /></label>
        <Button size="sm" onClick={async () => { if (await run(() => apiJson("/payroll/slabs", "POST", { ...slab, seq: Number(slab.seq), rate: Number(slab.rate) }), "Slab saved")) { setSlab(x => ({ fiscalYear: x.fiscalYear, taxStatus: x.taxStatus })); load(); } }}>Save the slab</Button>
      </div>
    </div>
  );
}

export default function Payroll() {
  const { user } = useAuth();
  const role = (user?.role as string | undefined) ?? "";
  if (!useAccess().can("payroll")) return <p className="p-6 text-sm text-muted-foreground">Your role cannot see Payroll. Ask the admin.</p>;
  return (
    <div className="p-4 md:p-6 space-y-4">
      <div><h1 className="text-3xl font-serif font-bold">Payroll</h1>
        <p className="text-sm text-muted-foreground">One payroll per BS month, posted on its last day once approved by the admin. LHC is not in SSF: gratuity is provided for everyone.</p>
        <PageHelp><p>Each Nepali month the accountant prepares a draft payroll from the employees and their salaries (Employees tab), with days worked, overtime, advances taken back and TDS. The admin approves it; it posts to the books on the month's last day, and salaries are then recorded as paid. A month with no salaries is marked No payroll this month.</p></PageHelp></div>
      <Tabs defaultValue="payroll">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="payroll">Payroll</TabsTrigger><TabsTrigger value="employees">Employees</TabsTrigger><TabsTrigger value="advances">Advances</TabsTrigger>
          <TabsTrigger value="reports">TDS and SSF</TabsTrigger><TabsTrigger value="rules">Rules</TabsTrigger>
        </TabsList>
        <TabsContent value="payroll"><PayrollTab role={role} /></TabsContent>
        <TabsContent value="employees"><EmployeesTab role={role} /></TabsContent>
        <TabsContent value="advances"><AdvancesTab role={role} /></TabsContent>
        <TabsContent value="reports"><ReportsTab /></TabsContent>
        <TabsContent value="rules"><RulesTab /></TabsContent>
      </Tabs>
    </div>
  );
}

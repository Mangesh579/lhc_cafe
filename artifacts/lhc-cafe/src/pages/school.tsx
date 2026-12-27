// Step 6a: the barista school (docs/specs/step6-course-fees.md). Courses and batches (admin, head barista), admitting a
// student (admin, supervisor, head barista) with one fee invoice for the whole fee and the instalments as due dates, and
// the students with what is paid and owed. Fees are paid in Receivables > Record receipt (set against the fee invoice).
// 6c: withdrawal, cancel, discount, void, completion and refunds from a student's detail; the school reports.
import { useAccess } from "@/lib/access";
import { dayCount, bsAd } from "@/lib/bsDate";
import { WorkStatus } from "@/components/hotel/Status";
import { useState, useEffect, useCallback } from "react";
import { useLocation } from "wouter";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/auth";
import { apiJson } from "@/lib/expenseApi";
import { rs, round2 } from "@/lib/payments";
import { printReceiptHtml } from "@/lib/kot";
import { AdvanceFeesTab } from "@/components/reports/AdvanceFees";
import { Corrections } from "@/components/school/Corrections";
import { FeesDueTab, FeesCollectedTab, BatchFeesTab } from "@/components/school/SchoolReports";
import { askConfirm, askText } from "@/components/ui/ask";
import { Why } from "@/components/ui/why";
import { PageHelp } from "@/components/ui/page-help";
import { LoadError } from "@/components/ui/load-error";

const SEL = "h-9 rounded-md border border-input bg-background px-2 text-sm w-full";
const today = () => new Date(Date.now() + 345 * 60000).toISOString().slice(0, 10);
const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function printFeeInvoice(d: any) {
  const f = d.invoiceDetail;
  if (!f) return;
  const row = (l: string, r: string, x = "") => `<div style="display:flex;justify-content:space-between;gap:8px;${x}"><span>${l}</span><span>${r}</span></div>`;
  const money = (v: number) => `Rs. ${Number(v).toFixed(2)}`;
  printReceiptHtml(`
    <div style="font-family:monospace;font-size:12px;padding:20px;color:black;background:white;">
      <div style="text-align:center;margin-bottom:10px;border-bottom:2px solid #1a1a1a;padding-bottom:10px;">
        <h2 style="font-size:16px;font-weight:bold;margin:0;">Legendary House Cafe & Barista Coffee School</h2>
        <p style="font-size:11px;margin:2px 0;">Sulimha Durbar, Patan</p>
        <p style="font-size:11px;margin:2px 0;">PAN/VAT No: 194139113</p>
        <p style="font-size:12px;font-weight:bold;margin-top:4px;display:inline-block;border:2px solid #1a1a1a;padding:2px 8px;">${f.taxInvoiceNo ? "TAX INVOICE" : "INVOICE"} · COURSE FEE</p>
      </div>
      ${f.taxInvoiceNo ? `<p style="margin:2px 0;font-weight:bold;">Tax Invoice No: ${esc(f.taxInvoiceNo)}</p>` : ""}
      <p style="margin:2px 0;${f.taxInvoiceNo ? "" : "font-weight:bold;"}">Invoice No: ${esc(f.invoiceNo)}</p>
      <p style="margin:2px 0;">Date: ${esc(f.invoiceDate)}</p>
      <p style="margin:2px 0;">Billed to: ${esc(d.billTo?.name)}${d.billTo?.pan ? ` · PAN ${esc(d.billTo.pan)}` : ""}</p>
      ${d.billTo?.id !== d.customerId ? `<p style="margin:2px 0;">Student: ${esc(d.student)}</p>` : ""}
      <p style="margin:2px 0;">Course: ${esc(d.course)} · ${esc(d.batch)} (${esc(d.startDate)} to ${esc(d.endDate)})</p>
      <div style="border-top:1px dashed #999;border-bottom:1px dashed #999;padding:8px 0;margin:8px 0;">${(f.lines ?? []).map((l: any) => row(esc(l.name), money(l.amount))).join("")}</div>
      ${f.vatAmount > 0 ? row("Taxable amount", money(f.taxable)) + row(`VAT @ ${f.vatRate}%`, money(f.vatAmount)) : f.nonTaxable > 0 ? row("Non-taxable (exempt)", money(f.nonTaxable)) : ""}
      ${row("TOTAL", money(f.total), "font-weight:bold;font-size:14px;border-top:2px solid #1a1a1a;margin-top:6px;padding-top:6px;")}
      ${(d.creditNotes ?? []).filter((n: any) => n.status === "active").map((n: any) => row(`Less credit note ${esc(n.noteNo)} (${esc(n.noteDate)})`, `- ${money(n.total)}`)).join("")}
      ${f.status === "void" ? `<p style="margin:6px 0;font-weight:bold;">CANCELLED: ${esc(f.voidReason)}</p>` : ""}
      <p style="margin:10px 0 2px;font-weight:bold;">Instalments</p>
      ${(d.instalments ?? []).map((i: any) => row(`${i.instalmentNo}. due ${esc(i.dueDate)}`, `${money(i.amount)}${i.paid > 0 ? ` (paid ${money(i.paid)})` : ""}`)).join("")}
      <p style="text-align:center;margin-top:16px;font-size:11px;">Thank you for learning with LHC!</p>
    </div>`);
}

function Courses({ canSetup }: { canSetup: boolean }) {
  const { toast } = useToast();
  const [list, setList] = useState<any[]>([]);
  const [edit, setEdit] = useState<any | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => { setFailed(false); apiJson("/school/courses").then(setList).catch(() => setFailed(true)); }, []);
  useEffect(() => { load(); }, [load]);
  const save = async () => {
    try {
      const body = { ...edit, charges: (edit.charges ?? []).filter((c: any) => c.name?.trim()) };
      await apiJson(edit.id ? `/school/courses/${edit.id}` : "/school/courses", edit.id ? "PATCH" : "POST", body);
      toast({ title: "Course saved", description: edit.id ? "Admissions made before keep their own fee and VAT." : undefined }); setEdit(null); load();
    } catch (e: any) { toast({ title: "Not saved", description: e?.error, variant: "destructive" }); }
  };
  const set = (k: string, v: any) => setEdit({ ...edit, [k]: v });
  return (
    <div className="space-y-3 mt-3">
      {canSetup && !edit && <Button size="sm" onClick={() => setEdit({ code: "", name: "", fee: "", lengthDays: "", hours: "", vatTreatment: "taxable", charges: [] })}>Add a course</Button>}
      {edit && <Card><CardContent className="p-3 grid sm:grid-cols-3 gap-2 items-end text-sm">
        {!edit.id && <div className="space-y-1"><Label className="text-xs">Code</Label><Input className="h-8" value={edit.code} placeholder="BB-1" onChange={e => set("code", e.target.value)} /></div>}
        <div className="space-y-1"><Label className="text-xs">Name</Label><Input className="h-8" value={edit.name} onChange={e => set("name", e.target.value)} /></div>
        <div className="space-y-1"><Label className="text-xs">Fee (Rs., before VAT)</Label><Input className="h-8" type="number" min="0" value={edit.fee} onChange={e => set("fee", e.target.value)} /></div>
        <div className="space-y-1"><Label className="text-xs">Length (days)</Label><Input className="h-8" type="number" min="1" value={edit.lengthDays} onChange={e => set("lengthDays", e.target.value)} /></div>
        <div className="space-y-1"><Label className="text-xs">Hours</Label><Input className="h-8" type="number" min="0" value={edit.hours ?? ""} onChange={e => set("hours", e.target.value)} /></div>
        <div className="space-y-1"><Label className="text-xs">VAT</Label><select className={SEL} value={edit.vatTreatment} onChange={e => set("vatTreatment", e.target.value)}><option value="taxable">Taxable (13% once VAT is on)</option><option value="exempt">Exempt</option></select></div>
        <div className="sm:col-span-3 space-y-1"><Label className="text-xs">Extra charges (exam, certificate, kit)</Label>
          {(edit.charges ?? []).map((c: any, i: number) => <div key={i} className="flex gap-2"><Input className="h-8" placeholder="Name" value={c.name} onChange={e => set("charges", edit.charges.map((x: any, j: number) => j === i ? { ...x, name: e.target.value } : x))} />
            <Input className="h-8 w-28" type="number" min="0" placeholder="Rs." value={c.amount} onChange={e => set("charges", edit.charges.map((x: any, j: number) => j === i ? { ...x, amount: e.target.value } : x))} />
            <select className="h-8 rounded-md border px-2 text-sm" value={c.earned} onChange={e => set("charges", edit.charges.map((x: any, j: number) => j === i ? { ...x, earned: e.target.value } : x))}><option value="end">earned at the end</option><option value="course">over the course</option></select></div>)}
          <button type="button" className="text-xs underline text-primary-text" onClick={() => set("charges", [...(edit.charges ?? []), { name: "", amount: "", earned: "end" }])}>Add a charge</button></div>
        <p className="sm:col-span-3 text-sm text-amber-700">VAT on course fees is UNVERIFIED: the accountant confirms whether the course is an exempt educational service.</p>
        <div className="sm:col-span-3 flex gap-2"><Button size="sm" onClick={save}>Save</Button><Button size="sm" variant="outline" onClick={() => setEdit(null)}>Cancel</Button></div>
      </CardContent></Card>}
      {failed && <LoadError onRetry={load} />}
      <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-sm min-w-[640px]"><thead className="text-xs text-muted-foreground bg-muted/40"><tr><th className="px-3 py-1.5 text-left">Course</th><th className="px-3 py-1.5 text-right whitespace-nowrap">Fee</th><th className="px-3 py-1.5 text-left">Length</th><th className="px-3 py-1.5 text-left">VAT</th><th className="px-3 py-1.5 text-left">Charges</th><th /></tr></thead>
        <tbody className="divide-y">{list.length === 0 && !failed && <tr><td colSpan={6} className="px-3 py-3 text-sm text-muted-foreground">No course yet. A course sets the fee and the length; Add a course (above) adds the first one.</td></tr>}
          {list.map(c => <tr key={c.id} className={c.active ? "" : "opacity-50"}><td className="px-3 py-1.5">{c.name}<span className="block text-xs text-muted-foreground">{c.code}</span></td><td className="px-3 py-1.5 text-right whitespace-nowrap">{rs(c.fee)}</td>
            <td className="px-3 py-1.5">{dayCount(c.lengthDays)}{c.hours ? ` · ${c.hours} h` : ""}</td><td className="px-3 py-1.5">{c.vatTreatment}</td>
            <td className="px-3 py-1.5 text-xs">{c.charges.map((x: any) => `${x.name} ${rs(x.amount)} (${x.earned === "end" ? "at the end" : "over the course"})`).join(", ") || "—"}</td>
            <td className="px-3 py-1.5 text-right whitespace-nowrap">{canSetup && <Button size="sm" variant="ghost" className="h-7" onClick={() => setEdit({ ...c, charges: c.charges.map((x: any) => ({ name: x.name, amount: String(x.amount), earned: x.earned })) })}>Change</Button>}</td></tr>)}</tbody></table></CardContent></Card>
    </div>
  );
}

function Batches({ canSetup, isAdmin }: { canSetup: boolean; isAdmin: boolean }) {
  const { toast } = useToast();
  const [list, setList] = useState<any[]>([]);
  const [courses, setCourses] = useState<any[]>([]);
  const [form, setForm] = useState<any | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => { setFailed(false); apiJson("/school/batches").then(setList).catch(() => setFailed(true)); apiJson("/school/courses").then((c: any[]) => setCourses(c.filter(x => x.active))).catch(() => {}); }, []);
  useEffect(() => { load(); }, [load]);
  const save = async () => {
    try { await apiJson("/school/batches", "POST", form); toast({ title: "Batch opened" }); setForm(null); load(); }
    catch (e: any) { toast({ title: "Not saved", description: e?.error, variant: "destructive" }); }
  };
  const changeDates = async (b: any) => {
    const started = b.startDate <= today();
    const startDate = await askText({ title: `Change the dates of ${b.name}`, label: "Start date", hint: "As YYYY-MM-DD.", initial: b.startDate, confirm: "Next" }); if (!startDate) return;
    const endDate = await askText({ title: `Change the dates of ${b.name}`, label: "End date", hint: "As YYYY-MM-DD.", initial: b.endDate, confirm: started ? "Next" : "Save dates" }); if (!endDate) return;
    const reason = started ? await askText({ title: "The batch has started", body: "Changing its dates after the start needs a reason; it is logged.", label: "Reason", confirm: "Save dates" }) : "";
    if (started && !reason?.trim()) return;
    try { await apiJson(`/school/batches/${b.id}`, "PATCH", { startDate, endDate, reason }); toast({ title: "Dates changed" }); load(); }
    catch (e: any) { toast({ title: "Not changed", description: e?.error, variant: "destructive" }); }
  };
  const setStatus = async (b: any, status: string) => {
    try { await apiJson(`/school/batches/${b.id}`, "PATCH", { status }); load(); } catch (e: any) { toast({ title: "Not changed", description: e?.error, variant: "destructive" }); }
  };
  return (
    <div className="space-y-3 mt-3">
      {canSetup && !form && <Button size="sm" onClick={() => setForm({ courseId: courses[0]?.id ?? "", name: "", startDate: "", endDate: "", capacity: "", trainer: "" })}>Open a batch</Button>}
      {form && <Card><CardContent className="p-3 grid sm:grid-cols-3 gap-2 items-end text-sm">
        <div className="space-y-1"><Label className="text-xs">Course</Label><select className={SEL} value={form.courseId} onChange={e => setForm({ ...form, courseId: e.target.value })}>{courses.map(c => <option key={c.id} value={c.id}>{c.name} ({dayCount(c.lengthDays)})</option>)}</select></div>
        <div className="space-y-1"><Label className="text-xs">Batch name</Label><Input className="h-8" value={form.name} placeholder="Magh morning" onChange={e => setForm({ ...form, name: e.target.value })} /></div>
        <div className="space-y-1"><Label className="text-xs">Start date</Label><Input className="h-8" type="date" value={form.startDate} onChange={e => setForm({ ...form, startDate: e.target.value })} /></div>
        <div className="space-y-1"><Label className="text-xs">End date (empty: from the course length)</Label><Input className="h-8" type="date" value={form.endDate} onChange={e => setForm({ ...form, endDate: e.target.value })} /></div>
        <div className="space-y-1"><Label className="text-xs">Places</Label><Input className="h-8" type="number" min="1" value={form.capacity} onChange={e => setForm({ ...form, capacity: e.target.value })} /></div>
        <div className="space-y-1"><Label className="text-xs">Trainer</Label><Input className="h-8" value={form.trainer} onChange={e => setForm({ ...form, trainer: e.target.value })} /></div>
        <div className="sm:col-span-3 flex gap-2"><Button size="sm" onClick={save}>Save</Button><Button size="sm" variant="outline" onClick={() => setForm(null)}>Cancel</Button></div>
      </CardContent></Card>}
      {failed && <LoadError onRetry={load} />}
      <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-sm min-w-[720px]"><thead className="text-xs text-muted-foreground bg-muted/40"><tr><th className="px-3 py-1.5 text-left">Batch</th><th className="px-3 py-1.5 text-left">Dates</th><th className="px-3 py-1.5 text-left">Students</th><th className="px-3 py-1.5 text-left">Status</th><th /></tr></thead>
        <tbody className="divide-y">{list.length === 0 && !failed && <tr><td colSpan={5} className="px-3 py-3 text-sm text-muted-foreground">No batch yet. A batch is one run of a course with its dates; Open a batch (above) adds the first one.</td></tr>}
          {list.map(b => <tr key={b.id}><td className="px-3 py-1.5">{b.name}<span className="block text-xs text-muted-foreground">{b.course}{b.trainer ? ` · ${b.trainer}` : ""}</span></td>
            <td className="px-3 py-1.5"><span className="whitespace-nowrap">{bsAd(b.startDate)}</span> to <span className="whitespace-nowrap">{bsAd(b.endDate)}</span>{b.datesNote && <span className="block text-xs text-muted-foreground">{b.datesNote}</span>}</td>
            <td className={`px-3 py-1.5 ${b.capacity && b.students > b.capacity ? "text-amber-700 font-medium" : ""}`}>{b.students}{b.capacity ? ` / ${b.capacity}` : ""}{b.capacity && b.students > b.capacity ? " (over)" : ""}</td>
            <td className="px-3 py-1.5"><WorkStatus status={b.status} />{/* QA part 3: the status is set by hand and stayed "planned" after a batch ended */}
              {(b.status === "planned" || b.status === "running") && b.endDate < today() && <span className="block text-xs text-amber-700">ended <span className="whitespace-nowrap">{bsAd(b.endDate)}</span>: set it to finished</span>}
              {b.status === "planned" && b.startDate <= today() && b.endDate >= today() && <span className="block text-xs text-amber-700">started: set it to running</span>}</td>
            <td className="px-3 py-1.5 text-right whitespace-nowrap">{canSetup && <>{(b.startDate > today() || isAdmin) && <Button size="sm" variant="ghost" className="h-7" onClick={() => changeDates(b)}>Dates</Button>}
              <select className="h-7 rounded-md border px-1 text-xs" value={b.status} onChange={e => setStatus(b, e.target.value)}>{["planned", "running", "finished", "cancelled"].map(s => <option key={s} value={s}>{s}</option>)}</select></>}</td></tr>)}</tbody></table></CardContent></Card>
    </div>
  );
}

// security-speed-audit: the search waits until typing pauses (250 ms, as the other customer searches), not one call per key;
// an answer that comes back after a newer search started is dropped
function useCustomerSearch(text: string, set: (x: any[]) => void) {
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => { if (text.trim()) apiJson(`/accounts/customers?search=${encodeURIComponent(text.trim())}`).then(r => { if (live) set(r); }).catch(() => { if (live) set([]); }); }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [text]); // eslint-disable-line react-hooks/exhaustive-deps
}

function Admit({ isAdmin, onDone }: { isAdmin: boolean; onDone: () => void }) {
  const { toast } = useToast();
  const [batches, setBatches] = useState<any[]>([]);
  const [courses, setCourses] = useState<any[]>([]);
  const [vat, setVat] = useState<{ active: boolean; rate?: number } | null>(null);
  const [q, setQ] = useState(""); const [found, setFound] = useState<any[]>([]);
  const [student, setStudent] = useState<any | null>(null);
  const [fresh, setFresh] = useState({ name: "", phone: "", email: "" });
  const [sponsorQ, setSponsorQ] = useState(""); const [sponsors, setSponsors] = useState<any[]>([]); const [sponsor, setSponsor] = useState<any | null>(null);
  const [batchId, setBatchId] = useState("");
  const [chargeIds, setChargeIds] = useState<number[]>([]);
  const [disc, setDisc] = useState({ percent: "", amount: "", reason: "" });
  const [inst, setInst] = useState<{ dueDate: string; amount: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false), [again, setAgain] = useState(0);
  useEffect(() => {
    setFailed(false);
    apiJson("/school/batches").then((b: any[]) => setBatches(b.filter(x => x.status === "planned" || x.status === "running"))).catch(() => setFailed(true));
    apiJson("/school/courses").then(setCourses).catch(() => setFailed(true));
    apiJson("/orders/0/vat-preview").then(setVat).catch(() => {}); // optional: without it the form shows no VAT line
  }, [again]);
  useCustomerSearch(q, setFound);
  useCustomerSearch(sponsorQ, setSponsors);
  const batch = batches.find(b => String(b.id) === batchId);
  const course = courses.find(c => c.id === batch?.courseId);
  useEffect(() => { setChargeIds((course?.charges ?? []).map((c: any) => c.id)); }, [course?.id]);
  const fee = Number(course?.fee ?? 0), charges = round2((course?.charges ?? []).filter((c: any) => chargeIds.includes(c.id)).reduce((t: number, c: any) => t + c.amount, 0));
  const discount = round2(disc.amount ? Number(disc.amount) : disc.percent ? fee * Number(disc.percent) / 100 : 0);
  const net = round2(fee + charges - discount);
  const vatAmt = vat?.active && course?.vatTreatment === "taxable" ? round2(net * Number(vat.rate) / 100) : 0;
  const total = round2(net + vatAmt);
  useEffect(() => { if (batch) setInst([{ dueDate: batch.startDate, amount: String(total) }]); }, [batchId, total]);
  const instSum = round2(inst.reduce((t, i) => t + (Number(i.amount) || 0), 0));
  const save = async () => {
    setBusy(true);
    try {
      const r = await apiJson("/school/enrolments", "POST", {
        batchId: Number(batchId), ...(student ? { customerId: student.id } : { newStudent: fresh }), billToId: sponsor?.id, chargeIds,
        ...(discount > 0 ? { discount: disc.amount ? { amount: disc.amount, reason: disc.reason } : { percent: disc.percent, reason: disc.reason } } : {}),
        instalments: inst.map(i => ({ dueDate: i.dueDate, amount: Number(i.amount) })),
      });
      toast({ title: `Admitted: ${r.student}`, description: [`Invoice ${r.invoice?.taxInvoiceNo ?? r.invoice?.invoiceNo} for ${rs(r.invoice?.total ?? 0)}. Fees are paid in Receivables > Record receipt.`, r.capacityWarning].filter(Boolean).join(" ") });
      if (await askConfirm({ title: "Print the fee invoice?", confirm: "Print fee invoice", cancel: "Not now" })) printFeeInvoice(await apiJson(`/school/enrolments/${r.id}`));
      setStudent(null); setFresh({ name: "", phone: "", email: "" }); setSponsor(null); setDisc({ percent: "", amount: "", reason: "" }); onDone();
    } catch (e: any) { toast({ title: "Not admitted", description: e?.error, variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return (
    <Card className="mt-3"><CardContent className="p-3 space-y-3 text-sm">
      <div className="grid sm:grid-cols-2 gap-3">
        <div className="space-y-1"><Label className="text-xs">Student</Label>
          {student ? <p>{student.name} <span className="text-muted-foreground">{student.phone}</span> <button type="button" className="text-xs underline text-primary-text" onClick={() => setStudent(null)}>change</button></p> : <>
            <Input className="h-8" placeholder="Search a customer by name or phone" value={q} onChange={e => setQ(e.target.value)} />
            {q && found.slice(0, 6).map(c => <button key={c.id} type="button" className="block text-left text-xs underline text-primary-text" onClick={() => { setStudent(c); setQ(""); }}>{c.name} {c.phone ?? ""}</button>)}
            <p className="text-sm text-muted-foreground pt-1">or a new student:</p>
            <div className="grid grid-cols-3 gap-1"><Input className="h-8" placeholder="Name *" value={fresh.name} onChange={e => setFresh({ ...fresh, name: e.target.value })} /><Input className="h-8" placeholder="Phone" value={fresh.phone} onChange={e => setFresh({ ...fresh, phone: e.target.value })} /><Input className="h-8" placeholder="Email" value={fresh.email} onChange={e => setFresh({ ...fresh, email: e.target.value })} /></div>
          </>}</div>
        {failed && <LoadError className="col-span-full" text="Could not load the batches. Try again." onRetry={() => setAgain(n => n + 1)} />}
        <div className="space-y-1"><Label className="text-xs">Batch</Label><select className={SEL} value={batchId} onChange={e => setBatchId(e.target.value)}><option value="">Choose…</option>{batches.map(b => <option key={b.id} value={b.id}>{b.course} · {b.name} ({b.startDate} to {b.endDate}){b.capacity ? ` · ${b.students}/${b.capacity}` : ""}</option>)}</select></div>
        <div className="space-y-1"><Label className="text-xs">Billed to a sponsor (optional, e.g. a hotel paying for its staff)</Label>
          {sponsor ? <p>{sponsor.name} <button type="button" className="text-xs underline text-primary-text" onClick={() => setSponsor(null)}>remove</button></p> : <>
            <Input className="h-8" placeholder="Search a customer" value={sponsorQ} onChange={e => setSponsorQ(e.target.value)} />
            {sponsorQ && sponsors.slice(0, 5).map(c => <button key={c.id} type="button" className="block text-left text-xs underline text-primary-text" onClick={() => { setSponsor(c); setSponsorQ(""); }}>{c.name}</button>)}</>}</div>
        {course && <div className="space-y-1"><Label className="text-xs">Extra charges</Label>
          {(course.charges ?? []).length === 0 && <p className="text-sm text-muted-foreground">None for this course.</p>}
          {(course.charges ?? []).map((c: any) => <label key={c.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={chargeIds.includes(c.id)} onChange={e => setChargeIds(e.target.checked ? [...chargeIds, c.id] : chargeIds.filter(x => x !== c.id))} /> {c.name} {rs(c.amount)}</label>)}</div>}
      </div>
      {course && isAdmin && <div className="grid sm:grid-cols-3 gap-2"><div className="space-y-1"><Label className="text-xs">Discount or scholarship %</Label><Input className="h-8" type="number" min="0" max="100" value={disc.percent} onChange={e => setDisc({ ...disc, percent: e.target.value, amount: "" })} /></div>
        <div className="space-y-1"><Label className="text-xs">or Rs.</Label><Input className="h-8" type="number" min="0" value={disc.amount} onChange={e => setDisc({ ...disc, amount: e.target.value, percent: "" })} /></div>
        <div className="space-y-1"><Label className="text-xs">Reason (needed for a discount)</Label><Input className="h-8" value={disc.reason} onChange={e => setDisc({ ...disc, reason: e.target.value })} /></div></div>}
      {course && <div className="rounded-md border p-2 text-sm space-y-0.5">
        <p className="flex justify-between"><span>Course fee</span><span>{rs(fee)}</span></p>
        {charges > 0 && <p className="flex justify-between"><span>Charges</span><span>{rs(charges)}</span></p>}
        {discount > 0 && <p className="flex justify-between"><span>Discount</span><span>−{rs(discount)}</span></p>}
        {vatAmt > 0 && <p className="flex justify-between"><span>VAT {vat?.rate}%</span><span>{rs(vatAmt)}</span></p>}
        <p className="flex justify-between font-semibold border-t pt-1"><span>Invoice total</span><span>{rs(total)}</span></p>
        {course.vatTreatment === "exempt" && <p className="text-sm text-muted-foreground">Exempt course: no VAT.</p>}
      </div>}
      {course && <div className="space-y-1"><Label className="text-xs">Instalments (due dates)</Label>
        {inst.map((i, k) => <div key={k} className="flex gap-2"><Input className="h-8" type="date" value={i.dueDate} onChange={e => setInst(inst.map((x, j) => j === k ? { ...x, dueDate: e.target.value } : x))} />
          <Input className="h-8 w-32" type="number" min="0" value={i.amount} onChange={e => setInst(inst.map((x, j) => j === k ? { ...x, amount: e.target.value } : x))} />
          {inst.length > 1 && <button type="button" className="text-xs underline" onClick={() => setInst(inst.filter((_, j) => j !== k))}>remove</button>}</div>)}
        <button type="button" className="text-xs underline text-primary-text" onClick={() => setInst([...inst, { dueDate: batch?.endDate ?? today(), amount: "" }])}>Add an instalment</button>
        <p className={`text-xs ${Math.abs(instSum - total) >= 0.005 ? "text-red-700" : "text-muted-foreground"}`}>Instalments {rs(instSum)} of {rs(total)}</p></div>}
      <Button disabled={busy || !batchId || (!student && !fresh.name.trim()) || Math.abs(instSum - total) >= 0.005 || (discount > 0 && !disc.reason.trim())} onClick={save}>{busy ? "Admitting…" : "Admit and make the fee invoice"}</Button>
      <Why text={!busy && (!batchId ? "Choose the batch first." : !student && !fresh.name.trim() ? "Choose the student or type a new student's name first." : Math.abs(instSum - total) >= 0.005 ? "The instalments must add up to the fee." : discount > 0 && !disc.reason.trim() && "Type the reason for the discount first.")} />
    </CardContent></Card>
  );
}

function Students({ reload, role }: { reload: number; role: string }) {
  const [list, setList] = useState<any[]>([]);
  const [batches, setBatches] = useState<any[]>([]);
  const [batchId, setBatchId] = useState("");
  const [detail, setDetail] = useState<any | null>(null);
  const [q, setQ] = useState(""); // QA part 3: the list grows every batch; search by name, phone or invoice
  const needle = q.trim().toLowerCase();
  const shown = needle ? list.filter(e => [e.student, e.phone, e.invoice?.invoiceNo, e.invoice?.taxInvoiceNo].some(v => String(v ?? "").toLowerCase().includes(needle))) : list;
  useEffect(() => { if (detail) document.getElementById("student-detail")?.scrollIntoView({ behavior: "smooth", block: "start" }); }, [detail?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [failed, setFailed] = useState(false);
  useEffect(() => { apiJson("/school/batches").then(setBatches).catch(() => setFailed(true)); }, []);
  useEffect(() => { setFailed(false); apiJson(`/school/enrolments${batchId ? `?batchId=${batchId}` : ""}`).then(setList).catch(() => setFailed(true)); }, [batchId, reload]);
  const [again, setAgain] = useState(0);
  useEffect(() => { if (again) { setFailed(false); apiJson("/school/batches").then(setBatches).catch(() => setFailed(true)); apiJson(`/school/enrolments${batchId ? `?batchId=${batchId}` : ""}`).then(setList).catch(() => setFailed(true)); } }, [again]); // eslint-disable-line react-hooks/exhaustive-deps
  const open = async (id: number) => setDetail(await apiJson(`/school/enrolments/${id}`));
  const changed = async () => { setAgain(a => a + 1); if (detail) await open(detail.id); };
  const { can } = useAccess();
  const [, go] = useLocation();
  // U7 (QA polish): what is still owed on the open fee invoice; Record payment opens the receipt set to it
  const owedNow = detail?.invoiceDetail && detail.invoiceDetail.status !== "void"
    ? round2(detail.invoiceDetail.total - (detail.credited ?? 0) - detail.receipts.filter((r: any) => r.status === "active").reduce((t: number, r: any) => t + r.amount, 0)) : 0;
  return (
    <div className="space-y-3 mt-3">
      <div className="flex flex-wrap gap-2"><select className={`${SEL} max-w-sm`} value={batchId} onChange={e => setBatchId(e.target.value)}><option value="">All batches</option>{batches.map(b => <option key={b.id} value={b.id}>{b.course} · {b.name}</option>)}</select>
        <Input className="h-9 max-w-xs" placeholder="Search name, phone or invoice" value={q} onChange={e => setQ(e.target.value)} /></div>
      {failed && <LoadError onRetry={() => setAgain(a => a + 1)} />}
      <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-sm min-w-[760px]"><thead className="text-xs text-muted-foreground bg-muted/40"><tr><th className="px-3 py-1.5 text-left">Student</th><th className="px-3 py-1.5 text-left">Batch</th><th className="px-3 py-1.5 text-left">Invoice</th><th className="px-3 py-1.5 text-right whitespace-nowrap">Total</th><th className="px-3 py-1.5 text-right whitespace-nowrap">Paid</th><th className="px-3 py-1.5 text-right whitespace-nowrap">Owed</th><th className="px-3 py-1.5 text-left">Next due</th></tr></thead>
        <tbody className="divide-y">{shown.length === 0 && !failed && <tr><td colSpan={7} className="px-3 py-3 text-sm text-muted-foreground">{list.length ? "No student matches the search." : "No student admitted yet. Admit one on the Admit a student tab."}</td></tr>}
          {shown.map(e => <tr key={e.id} className="cursor-pointer hover:bg-muted/30" onClick={() => open(e.id)}><td className="px-3 py-1.5">{e.student}<span className="block text-xs text-muted-foreground">{e.phone ?? ""}</span><WorkStatus status={e.status} />
              {e.owed > 0.004 && <span className={`sm:hidden block text-xs ${e.overdue > 0 ? "text-red-700" : ""}`}>owes {rs(e.owed)}</span>}</td>
            <td className="px-3 py-1.5">{e.course}<span className="block text-xs text-muted-foreground">{e.batch} · <span className="whitespace-nowrap">{bsAd(e.startDate)}</span> to <span className="whitespace-nowrap">{bsAd(e.endDate)}</span></span></td>
            <td className="px-3 py-1.5 text-xs whitespace-nowrap">{e.invoice?.taxInvoiceNo ?? e.invoice?.invoiceNo}</td><td className="px-3 py-1.5 text-right whitespace-nowrap">{rs(e.invoice?.total ?? 0)}</td>
            <td className="px-3 py-1.5 text-right whitespace-nowrap">{rs(e.paid)}</td><td className={`px-3 py-1.5 text-right whitespace-nowrap ${e.overdue > 0 ? "text-red-700" : ""}`}>{rs(e.owed)}{e.overdue > 0 && <span className="block text-xs">overdue {rs(e.overdue)}</span>}</td>
            <td className="px-3 py-1.5">{e.nextDue ? <span className="whitespace-nowrap">{bsAd(e.nextDue)}</span> : "—"}</td></tr>)}</tbody></table></CardContent></Card>
      {detail && <Card id="student-detail" className="scroll-mt-4"><CardContent className="p-3 space-y-2 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-semibold">{detail.student} · {detail.course} ({detail.batch})</p>
          <div className="flex flex-wrap gap-2">{can("receivables", "edit") && owedNow > 0.004 && detail.billTo && <Button size="sm" onClick={() => go(`/receivables?receipt=${detail.billTo.id}&fee=${detail.invoiceDetail.id}`)}>Record payment · {rs(owedNow)}</Button>}<Button size="sm" variant="outline" onClick={() => printFeeInvoice(detail)}>Print the fee invoice</Button><Button size="sm" variant="ghost" onClick={() => setDetail(null)}>Close</Button></div></div>
        <p className="text-sm text-muted-foreground">Billed to {detail.billTo?.name}{detail.discount > 0 ? ` · discount ${rs(detail.discount)} (${detail.discountReason}, by ${detail.discountBy})` : ""} · admitted <span className="whitespace-nowrap">{bsAd(detail.admittedOn)}</span> by {detail.admittedBy}</p>
        <div className="grid sm:grid-cols-2 gap-3">
          <div><p className="text-xs font-semibold uppercase text-muted-foreground">Invoice {detail.invoiceDetail?.taxInvoiceNo ?? detail.invoiceDetail?.invoiceNo}</p>
            {(detail.invoiceDetail?.lines ?? []).map((l: any) => <p key={l.id} className="flex justify-between"><span>{l.name}</span><span className="pl-2 whitespace-nowrap">{rs(l.amount)}</span></p>)}
            {detail.invoiceDetail?.vatAmount > 0 && <p className="flex justify-between"><span>VAT</span><span>{rs(detail.invoiceDetail.vatAmount)}</span></p>}
            <p className="flex justify-between font-semibold border-t"><span>Total</span><span>{rs(detail.invoiceDetail?.total ?? 0)}</span></p>
            {detail.credited > 0 && <p className="flex justify-between"><span>Credited</span><span>- {rs(detail.credited)}</span></p>}
            {detail.invoiceDetail?.status === "void" && <p className="text-sm text-red-700">Voided: {detail.invoiceDetail.voidReason}</p>}</div>
          <div><p className="text-xs font-semibold uppercase text-muted-foreground">Instalments</p>
            {detail.instalments.map((i: any) => <p key={i.instalmentNo} className={`flex justify-between ${i.overdue ? "text-red-700" : ""}`}><span>{i.instalmentNo}. due <span className="whitespace-nowrap">{bsAd(i.dueDate)}</span></span><span className="pl-2 text-right whitespace-nowrap">{rs(i.amount)} · paid {rs(i.paid)}</span></p>)}
            <p className="text-xs font-semibold uppercase text-muted-foreground pt-2">Receipts</p>
            {detail.receipts.length === 0 && <p className="text-sm text-muted-foreground">None yet.{owedNow > 0.004 ? " Use Record payment above." : ""}</p>}
            {detail.receipts.map((r: any) => <p key={r.id} className={`flex justify-between ${r.status !== "active" ? "line-through opacity-60" : ""}`}><span>{r.voucherNo} · <span className="whitespace-nowrap">{bsAd(r.date)}</span></span><span className="pl-2 whitespace-nowrap">{rs(r.amount)}</span></p>)}</div>
        </div>
        <Corrections d={detail} role={role} onChanged={changed} />
      </CardContent></Card>}
    </div>
  );
}

export default function School() {
  const { user } = useAuth();
  const role = (user?.role as string | undefined) ?? "";
  const [reload, setReload] = useState(0);
  const { can } = useAccess(); // page access: the role's bundles; withdrawals, refunds and voids stay fixed
  if (!(can("school") || can("school_setup", "edit") || can("school_reports"))) return <p className="p-6 text-sm text-muted-foreground">Your role cannot open the school pages. Ask the admin (Users &gt; Page access).</p>;
  const canSetup = can("school_setup", "edit");
  const canAdmit = can("school", "edit");
  return (
    <div className="p-4 md:p-6 space-y-4">
      <div><h1 className="text-3xl font-serif font-bold">Barista School</h1>
        <p className="text-sm text-muted-foreground">Courses, batches and admissions. One fee invoice per admission; the instalments are due dates. Fees are paid in Receivables (Record receipt).</p>
        <PageHelp><p>Add a course on Courses (its fee and length), open a batch of it on Batches with its dates, then admit students on Admit a student: each admission makes one fee invoice. A student who leaves is withdrawn from their admission (open it on Students), which credits the days not taught; money left on a receipt can be refunded there.</p></PageHelp></div>
      <Tabs defaultValue="students">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="students">Students</TabsTrigger>
          {canAdmit && <TabsTrigger value="admit">Admit a student</TabsTrigger>}
          <TabsTrigger value="batches">Batches</TabsTrigger>
          <TabsTrigger value="courses">Courses</TabsTrigger>
          {can("school_reports") && <TabsTrigger value="advance">Fees earned</TabsTrigger>}
          {can("school_reports") && <TabsTrigger value="due">Fees due</TabsTrigger>}
          {can("school_reports") && <TabsTrigger value="collected">Fees collected</TabsTrigger>}
          {can("school_reports") && <TabsTrigger value="bybatch">By batch</TabsTrigger>}
        </TabsList>
        <TabsContent value="students"><Students reload={reload} role={role} /></TabsContent>
        {canAdmit && <TabsContent value="admit"><Admit isAdmin={can("school", "school_discount")} onDone={() => setReload(r => r + 1)} /></TabsContent>}
        <TabsContent value="batches"><Batches canSetup={canSetup} isAdmin={can("school_setup", "school_batch_dates")} /></TabsContent>
        <TabsContent value="courses"><Courses canSetup={canSetup} /></TabsContent>
        {can("school_reports") && <TabsContent value="advance"><AdvanceFeesTab downloads={can("school_reports", "export")} /></TabsContent>}
        {can("school_reports") && <TabsContent value="due"><FeesDueTab downloads={can("school_reports", "export")} /></TabsContent>}
        {can("school_reports") && <TabsContent value="collected"><FeesCollectedTab downloads={can("school_reports", "export")} /></TabsContent>}
        {can("school_reports") && <TabsContent value="bybatch"><BatchFeesTab downloads={can("school_reports", "export")} /></TabsContent>}
      </Tabs>
    </div>
  );
}

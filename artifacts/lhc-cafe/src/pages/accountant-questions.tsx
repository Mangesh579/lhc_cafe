// Accountant questions (owner's brief 2026-12-29; migration 081): the questions for the accountant in English and Nepali, in
// the admin's order, with a tick for the next printed sheet, the status and the answer. "Accountant questions" on the
// page-access grid: View sees and downloads, Edit adds, changes, reorders, retires and answers. The server checks both.
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Why } from "@/components/ui/why";
import { LoadError } from "@/components/ui/load-error";
import { PageHelp } from "@/components/ui/page-help";
import { askConfirm } from "@/components/ui/ask";
import { useToast } from "@/hooks/use-toast";
import { bsAd } from "@/lib/bsDate";

const API_BASE = import.meta.env.VITE_API_BASE ?? "";
const headers = () => ({ "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` });
const SELECT = "h-10 w-full rounded-md border border-input bg-background px-2 text-sm";
const STATUS_TONE: Record<string, string> = { open: "bg-amber-100 text-amber-900", asked: "bg-blue-100 text-blue-900", answered: "bg-green-100 text-green-900", not_needed: "bg-muted text-muted-foreground", owner_decision: "bg-purple-100 text-purple-900" };
const today = () => new Date(Date.now() + 345 * 60000).toISOString().slice(0, 10); // Nepal day

type Item = { key: string; label: string };
type Lists = { areas: Item[]; groups: Item[]; statuses: Item[]; options: Item[] };
type Question = { id: number; code: string; area: string; grp: string; questionEn: string; questionNe: string; whyEn: string; whyNe: string; answerOptions: string[]; neededBy: string | null;
  nextSheet: boolean; status: string; askedOn: string | null; answeredOn: string | null; answer: string | null; answerBy: string | null; ifNoAnswer: string; sourceDoc: string; sourceSection: string; retiredAt: string | null };
type Data = { questions: Question[]; lists: Lists; nepaliNote: string; canEdit: boolean };
const name = (list: Item[], key: string) => list.find(i => i.key === key)?.label ?? key;

async function api(path: string, method: string, body?: unknown): Promise<string | null> {
  try {
    const r = await fetch(`${API_BASE}/api/accountant-questions${path}`, { method, headers: headers(), body: body ? JSON.stringify(body) : undefined });
    return r.ok ? null : (await r.json().catch(() => ({}))).error ?? "That was not saved. Try again.";
  } catch { return "That was not saved. Check the connection and try again."; }
}

function Pick({ id, label, value, onChange, items, all }: { id: string; label: string; value: string; onChange: (v: string) => void; items: Item[]; all?: string }) {
  return <div className="space-y-1"><Label htmlFor={id}>{label}</Label>
    <select id={id} className={SELECT} value={value} onChange={e => onChange(e.target.value)}>{all && <option value="">{all}</option>}{items.map(i => <option key={i.key} value={i.key}>{i.label}</option>)}</select></div>;
}

export default function AccountantQuestions() {
  const { toast } = useToast();
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [group, setGroup] = useState(""), [status, setStatus] = useState(""), [area, setArea] = useState(""), [show, setShow] = useState("active");
  const [edit, setEdit] = useState<Question | "new" | null>(null);
  const [answering, setAnswering] = useState<Question | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const r = await fetch(`${API_BASE}/api/accountant-questions`, { headers: headers() });
      if (!r.ok) { setFailed(true); return; }
      setData(await r.json()); setFailed(false);
    } catch { setFailed(true); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const list = useMemo(() => (data?.questions ?? []).filter(q => (!group || q.grp === group) && (!status || q.status === status) && (!area || q.area === area)
    && (show === "retired" ? !!q.retiredAt : !q.retiredAt && (show !== "sheet" || q.nextSheet))), [data, group, status, area, show]);
  const ticked = (data?.questions ?? []).filter(q => q.nextSheet && !q.retiredAt).length;

  const act = async (path: string, method: string, body: unknown, done?: string) => {
    setBusy(true);
    const error = await api(path, method, body);
    await load(); setBusy(false);
    if (error) toast({ title: "Not saved", description: error, variant: "destructive" });
    else if (done) toast({ title: done });
  };
  const retire = async (q: Question) => {
    if (await askConfirm({ title: `Retire ${q.code}?`, body: "It leaves the board and the next sheet. Its answer and history are kept, and you can bring it back under Show > Retired.", confirm: "Retire question" }))
      act(`/${q.id}/retire`, "POST", {}, `${q.code} retired`);
  };
  const download = async (what: "sheet" | "all", format: "pdf" | "xlsx") => {
    setBusy(true);
    try {
      const r = await fetch(`${API_BASE}/api/accountant-questions/export/${what}?format=${format}`, { headers: headers() });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error);
      const file = /filename="([^"]+)"/.exec(r.headers.get("Content-Disposition") ?? "")?.[1] ?? `accountant-questions.${format}`;
      const url = URL.createObjectURL(await r.blob()), a = document.createElement("a");
      a.href = url; a.download = file; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e: any) { toast({ title: "Not downloaded", description: e?.message || "Try again.", variant: "destructive" }); }
    finally { setBusy(false); }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-4 md:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-serif font-bold text-balance">Accountant questions</h1>
          <PageHelp>Keep the questions for the accountant here. Tick the ones to ask next, download the sheet, and give or send it to the accountant. Write each answer here when it comes. Every change keeps the old version under History.</PageHelp>
        </div>
        {data?.canEdit && <Button onClick={() => setEdit("new")}>Add question</Button>}
      </div>
      {failed ? <LoadError onRetry={load} /> : !data ? <p className="text-sm text-muted-foreground">Loading...</p> : <>
        <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{data.nepaliNote}</p>
        <Card><CardContent className="space-y-2 p-4">
          <h2 className="font-semibold">The next sheet: {ticked} question{ticked === 1 ? "" : "s"}</h2>
          <p className="text-sm text-muted-foreground">The sheet prints the ticked questions in this order, in English and Nepali, with room for the answer. About 10 questions fit on one page.</p>
          <div className="flex flex-wrap gap-2">
            <Button disabled={!ticked || busy} onClick={() => download("sheet", "pdf")}>Download sheet (PDF)</Button>
            <Button variant="outline" disabled={!ticked || busy} onClick={() => download("sheet", "xlsx")}>Download sheet (Excel)</Button>
            <Button variant="outline" disabled={busy} onClick={() => download("all", "xlsx")}>Download everything (Excel)</Button>
            <Why text={!ticked && "No question is ticked for the next sheet."} />
          </div>
        </CardContent></Card>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Pick id="aq-group" label="Group" value={group} onChange={setGroup} items={data.lists.groups} all="Every group" />
          <Pick id="aq-status" label="Status" value={status} onChange={setStatus} items={data.lists.statuses} all="Every status" />
          <Pick id="aq-area" label="Area" value={area} onChange={setArea} items={data.lists.areas} all="Every area" />
          <Pick id="aq-show" label="Show" value={show} onChange={setShow} items={[{ key: "active", label: "All questions" }, { key: "sheet", label: "On the next sheet" }, { key: "retired", label: "Retired" }]} />
        </div>
        <p className="text-sm text-muted-foreground" aria-live="polite">{list.length} question{list.length === 1 ? "" : "s"} shown</p>
        {!list.length ? <p className="text-sm text-muted-foreground">{data.questions.length ? "No questions match. Change the filters above." : "No questions yet. Press Add question to write the first one for the accountant."}</p>
          : <ul className="space-y-3">{list.map((q, i) => (
            <li key={q.id}><Card><CardContent className="space-y-3 p-4 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{q.code}</span>
                <Badge variant="outline" className={`border-0 ${STATUS_TONE[q.status] ?? ""}`}>{name(data.lists.statuses, q.status)}</Badge>
                <span className="text-muted-foreground">{name(data.lists.areas, q.area)} · {name(data.lists.groups, q.grp)}{q.neededBy ? ` · needed by ${bsAd(q.neededBy)}` : ""}</span>
                {data.canEdit && !q.retiredAt && <span className="ml-auto flex gap-1">
                  <Button size="icon" variant="ghost" title="Move up" aria-label={`Move ${q.code} up`} disabled={i === 0 || busy} onClick={() => act(`/${q.id}/move`, "POST", { withId: list[i - 1].id })}><ArrowUp className="h-4 w-4" /></Button>
                  <Button size="icon" variant="ghost" title="Move down" aria-label={`Move ${q.code} down`} disabled={i === list.length - 1 || busy} onClick={() => act(`/${q.id}/move`, "POST", { withId: list[i + 1].id })}><ArrowDown className="h-4 w-4" /></Button>
                </span>}
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                <div className="space-y-1"><p className="whitespace-pre-wrap text-pretty font-medium">{q.questionEn}</p>{q.whyEn && <p className="text-pretty text-muted-foreground">Why: {q.whyEn}</p>}</div>
                <div lang="ne" className="space-y-1"><p className="whitespace-pre-wrap text-pretty font-medium">{q.questionNe}</p>{q.whyNe && <p className="text-pretty text-muted-foreground">किन: {q.whyNe}</p>}</div>
              </div>
              {q.answer && <div className="rounded-md bg-muted p-3"><p className="text-muted-foreground">Answer{q.answeredOn ? `, ${bsAd(q.answeredOn)}` : ""}, entered by {q.answerBy}</p><p className="whitespace-pre-wrap font-medium">{q.answer}</p></div>}
              <p className="text-muted-foreground">Kind of answer: {q.answerOptions.map(o => name(data.lists.options, o)).join(", ")}{q.askedOn ? ` · Asked on ${bsAd(q.askedOn)}` : ""}{q.ifNoAnswer ? ` · If no answer, the build does: ${q.ifNoAnswer}` : ""}</p>
              {data.canEdit && <div className="flex flex-wrap items-center gap-2">
                {q.retiredAt ? <Button variant="outline" disabled={busy} onClick={() => act(`/${q.id}/restore`, "POST", {}, `${q.code} is back on the board`)}>Bring back</Button> : <>
                  <label className="mr-2 inline-flex min-h-10 cursor-pointer items-center gap-2"><Checkbox aria-label={`On the next sheet: ${q.code}`} checked={q.nextSheet} disabled={busy} onCheckedChange={v => act(`/${q.id}`, "PATCH", { nextSheet: v === true })} />On the next sheet</label>
                  <Button disabled={busy} onClick={() => setAnswering(q)}>{q.answer ? "Change answer" : "Answer"}</Button>
                  <Button variant="outline" disabled={busy} onClick={() => setEdit(q)}>Edit question</Button>
                  <Button variant="outline" disabled={busy} onClick={() => retire(q)}>Retire question</Button></>}
              </div>}
              <History q={q} />
            </CardContent></Card></li>))}</ul>}
        {edit && <EditDialog q={edit === "new" ? null : edit} lists={data.lists} onClose={() => setEdit(null)} onSaved={m => { setEdit(null); toast({ title: m }); load(); }} />}
        {answering && <AnswerDialog q={answering} onClose={() => setAnswering(null)} onSaved={m => { setAnswering(null); toast({ title: m }); load(); }} />}
      </>}
    </div>
  );
}

type Change = { at: string; by: string | null; changes: { field: string; from: string | null; to: string | null }[] };
function History({ q }: { q: Question }) {
  const [rows, setRows] = useState<Change[] | null>(null);
  const [failed, setFailed] = useState(false), [open, setOpen] = useState(false);
  const load = useCallback(async () => {
    setFailed(false);
    try {
      const r = await fetch(`${API_BASE}/api/accountant-questions/${q.id}/history`, { headers: headers() });
      if (!r.ok) { setFailed(true); return; }
      setRows((await r.json()).history);
    } catch { setFailed(true); }
  }, [q.id]);
  useEffect(() => { if (open) load(); }, [open, q, load]); // q: read again after a change
  return (
    <details onToggle={e => setOpen(e.currentTarget.open)}>
      <summary className="inline-flex min-h-10 cursor-pointer items-center text-muted-foreground">History and source</summary>
      <div className="mt-1 space-y-2">
        {(q.sourceDoc || q.sourceSection) && <p className="break-words text-muted-foreground">Source: {[q.sourceDoc, q.sourceSection && `section ${q.sourceSection}`].filter(Boolean).join(", ")}</p>}
        {failed ? <LoadError onRetry={load} text="Could not load the history. Try again." /> : !rows ? <p className="text-muted-foreground">Loading...</p> : !rows.length ? <p className="text-muted-foreground">Not changed since it was added.</p>
          : <ol className="space-y-2 border-l pl-3">{rows.map((h, i) => <li key={i}><p className="font-medium">{h.by ?? "Unknown"}, {new Date(h.at).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kathmandu" })}</p>
            {h.changes.map(c => <p key={c.field} className="break-words text-muted-foreground">{c.field}: {c.from ?? "none"} → {c.to ?? "none"}</p>)}</li>)}</ol>}
      </div>
    </details>
  );
}

function EditDialog({ q, lists, onClose, onSaved }: { q: Question | null; lists: Lists; onClose: () => void; onSaved: (m: string) => void }) {
  const [f, setF] = useState({ code: q?.code ?? "", area: q?.area ?? "vat_return", grp: q?.grp ?? "later", questionEn: q?.questionEn ?? "", questionNe: q?.questionNe ?? "", whyEn: q?.whyEn ?? "", whyNe: q?.whyNe ?? "",
    answerOptions: q?.answerOptions ?? ["yes_no"], neededBy: q?.neededBy ?? "", status: q?.status ?? "open", askedOn: q?.askedOn ?? "", ifNoAnswer: q?.ifNoAnswer ?? "", sourceDoc: q?.sourceDoc ?? "", sourceSection: q?.sourceSection ?? "", nextSheet: q?.nextSheet ?? false });
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const set = (k: keyof typeof f) => (v: any) => setF(x => ({ ...x, [k]: v }));
  const why = !f.code.trim() ? "Give the question a code." : !f.questionEn.trim() ? "Write the question in English." : !f.answerOptions.length ? "Tick at least one kind of answer." : "";
  const save = async () => {
    setBusy(true); setError("");
    const { code, status, ...rest } = f; // the code never changes; "answered" is set only by saving an answer
    const e = await api(q ? `/${q.id}` : "", q ? "PATCH" : "POST", { ...rest, ...(q ? {} : { code }), ...(status === "answered" ? {} : { status }) });
    setBusy(false);
    if (e) setError(e); else onSaved(q ? `${q.code} saved` : "Question added");
  };
  const area = (k: "questionEn" | "questionNe" | "whyEn" | "whyNe", label: string, rows: number) => <div className="space-y-1"><Label htmlFor={`aq-${k}`}>{label}</Label>
    <Textarea id={`aq-${k}`} lang={k.endsWith("Ne") ? "ne" : undefined} rows={rows} maxLength={1000} value={f[k]} onChange={e => set(k)(e.target.value)} /></div>;
  return (
    <Dialog open onOpenChange={o => { if (!o) onClose(); }}>
      <DialogContent className="max-w-2xl">
        <DialogHeader><DialogTitle>{q ? `Edit ${q.code}` : "Add a question"}</DialogTitle><DialogDescription>{q ? "The old version is kept under History." : "It goes to the end of the board. Move it up after saving."}</DialogDescription></DialogHeader>
        <div className="space-y-4">
          <h3 className="font-semibold">The question</h3>
          {!q && <div className="space-y-1"><Label htmlFor="aq-code">Code</Label><Input id="aq-code" maxLength={20} value={f.code} onChange={e => set("code")(e.target.value)} placeholder="VAT-Q20" /><p className="text-sm text-muted-foreground">Short and never used before. It cannot be changed later.</p></div>}
          {area("questionEn", "Question in English", 3)}
          {area("questionNe", "Question in Nepali", 3)}
          {area("whyEn", "Why it matters, in English", 2)}
          {area("whyNe", "Why it matters, in Nepali", 2)}
          <fieldset className="space-y-1"><legend className="text-sm font-medium">Kind of answer</legend>
            <div className="flex flex-wrap gap-x-4">{lists.options.map(o => <label key={o.key} className="inline-flex min-h-10 cursor-pointer items-center gap-2 text-sm">
              <Checkbox checked={f.answerOptions.includes(o.key)} onCheckedChange={v => set("answerOptions")(v === true ? [...f.answerOptions, o.key] : f.answerOptions.filter(x => x !== o.key))} />{o.label}</label>)}</div></fieldset>
          <h3 className="font-semibold">When and where</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <Pick id="aq-e-area" label="Area" value={f.area} onChange={set("area")} items={lists.areas} />
            <Pick id="aq-e-group" label="Group" value={f.grp} onChange={set("grp")} items={lists.groups} />
            <div className="space-y-1"><Label htmlFor="aq-needed">Needed by</Label><Input id="aq-needed" type="date" value={f.neededBy} onChange={e => set("neededBy")(e.target.value)} /></div>
            <Pick id="aq-e-status" label="Status" value={f.status} onChange={set("status")} items={lists.statuses.filter(s => s.key !== "answered" || q?.status === "answered")} />
            <div className="space-y-1"><Label htmlFor="aq-asked">Asked on</Label><Input id="aq-asked" type="date" value={f.askedOn} onChange={e => set("askedOn")(e.target.value)} /></div>
          </div>
          <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 text-sm"><Checkbox checked={f.nextSheet} onCheckedChange={v => set("nextSheet")(v === true)} />On the next sheet</label>
          <h3 className="font-semibold">For the build</h3>
          <div className="space-y-1"><Label htmlFor="aq-ifno">If no answer, the build does</Label><Input id="aq-ifno" maxLength={500} value={f.ifNoAnswer} onChange={e => set("ifNoAnswer")(e.target.value)} /></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1"><Label htmlFor="aq-doc">Source document</Label><Input id="aq-doc" maxLength={200} value={f.sourceDoc} onChange={e => set("sourceDoc")(e.target.value)} /></div>
            <div className="space-y-1"><Label htmlFor="aq-sec">Source section</Label><Input id="aq-sec" maxLength={100} value={f.sourceSection} onChange={e => set("sourceSection")(e.target.value)} /></div>
          </div>
        </div>
        <DialogFooter>
          {error ? <p role="alert" className="basis-full text-sm text-destructive">{error}</p> : <Why text={why} />}
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={!!why || busy}>{busy ? "Saving..." : q ? "Save question" : "Add question"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// one box per kind of answer; saved as one line of words, e.g. "Yes; 30"
function AnswerDialog({ q, onClose, onSaved }: { q: Question; onClose: () => void; onSaved: (m: string) => void }) {
  const [parts, setParts] = useState<Record<string, string>>({});
  const [day, setDay] = useState(today());
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const kinds = q.answerOptions.filter(o => o !== "yes_no");
  const answer = ["yes_no", ...kinds, "note"].map(k => (parts[k] ?? "").trim()).filter(Boolean).join("; ");
  const LABEL: Record<string, string> = { number: "Number", date: "Date", account: "Account code", text: "Answer in words" };
  const set = (k: string, v: string) => setParts(p => ({ ...p, [k]: v }));
  const save = async () => {
    setBusy(true); setError("");
    const e = await api(`/${q.id}/answer`, "POST", { answer, answeredOn: day });
    setBusy(false);
    if (e) setError(e); else onSaved(`Answer to ${q.code} saved`);
  };
  const why = !answer ? "Write the answer first." : !day ? "Choose the day it was answered." : "";
  return (
    <Dialog open onOpenChange={o => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>Answer {q.code}</DialogTitle><DialogDescription>{q.questionEn}</DialogDescription></DialogHeader>
        <div className="space-y-4">
          {q.answer && <p className="rounded-md bg-muted p-3 text-sm">The answer now: {q.answer}. It is kept under History when you save a new one.</p>}
          {q.answerOptions.includes("yes_no") && <fieldset className="space-y-1"><legend className="text-sm font-medium">Yes or no</legend>
            <div className="flex gap-2">{["Yes", "No"].map(v => <Button key={v} type="button" variant={parts.yes_no === v ? "default" : "outline"} aria-pressed={parts.yes_no === v} onClick={() => set("yes_no", parts.yes_no === v ? "" : v)}>{v}</Button>)}</div></fieldset>}
          {kinds.map(k => <div key={k} className="space-y-1"><Label htmlFor={`aq-a-${k}`}>{LABEL[k]}</Label>
            <Input id={`aq-a-${k}`} type={k === "date" ? "date" : "text"} inputMode={k === "number" ? "decimal" : undefined} maxLength={k === "text" ? 900 : 60} value={parts[k] ?? ""} onChange={e => set(k, e.target.value)} /></div>)}
          <div className="space-y-1"><Label htmlFor="aq-a-note">Anything to add (optional)</Label><Input id="aq-a-note" maxLength={900} value={parts.note ?? ""} onChange={e => set("note", e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="aq-a-day">Answered on</Label><Input id="aq-a-day" type="date" max={today()} value={day} onChange={e => setDay(e.target.value)} /></div>
          <p className="text-sm text-muted-foreground">An answered question leaves the next sheet.</p>
        </div>
        <DialogFooter>
          {error ? <p role="alert" className="basis-full text-sm text-destructive">{error}</p> : <Why text={why} />}
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={!!why || busy}>{busy ? "Saving..." : "Save answer"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

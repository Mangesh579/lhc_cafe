// Questions to the admin (help-tickets, owner's brief 2026-12-25, stage 1, no AI). Everyone: My questions, with the admin's
// answers (opening them marks the answers seen). "Help requests" on the page-access grid (the admin by default): the board,
// with filters, an answer box and Close. An answer is words only: access is changed in Users > Page access, the admin's.
import { useCallback, useEffect, useState } from "react";
import { Link, useSearch, useLocation } from "wouter";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Why } from "@/components/ui/why";
import { LoadError } from "@/components/ui/load-error";
import { PageHelp } from "@/components/ui/page-help";
import { askConfirm } from "@/components/ui/ask";
import { useToast } from "@/hooks/use-toast";
import { useAccess } from "@/lib/access";
import { refreshTickets } from "@/lib/ticketSignal";
import { askAdmin } from "@/components/AskAdmin";

const API_BASE = import.meta.env.VITE_API_BASE ?? "";
const headers = () => ({ "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` });
const STATUS_WORD: Record<string, string> = { open: "Waiting for the admin", answered: "Answered", closed: "Closed" };
const STATUS_TONE: Record<string, string> = { open: "bg-amber-100 text-amber-900", answered: "bg-green-100 text-green-900", closed: "bg-muted text-muted-foreground" };
const EVENT_WORD: Record<string, string> = { asked: "Asked", answered: "Answered", answer_changed: "Answer changed", closed: "Closed" };
const when = (d: string | null) => (d ? new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kathmandu" }) : "");

type Ticket = { id: number; askedBy: string; roleName: string; page: string; pageTitle: string | null; text: string; status: string; answer: string | null;
  answeredBy: string | null; answeredAt: string | null; closedBy: string | null; closedAt: string | null; createdAt: string; unseen: boolean;
  events?: { kind: string; text: string | null; answerBefore: string | null; madeBy: string; madeAt: string }[] };

function StatusBadge({ s }: { s: string }) {
  return <Badge variant="outline" className={`border-0 ${STATUS_TONE[s] ?? ""}`}>{STATUS_WORD[s] ?? s}</Badge>;
}

export default function Tickets() {
  const { can } = useAccess();
  const board = can("tickets");
  const params = new URLSearchParams(useSearch());
  const [, go] = useLocation();
  const tab = board && params.get("tab") !== "mine" ? "board" : "mine";
  return (
    <div className="mx-auto max-w-4xl space-y-5 p-4 md:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-serif font-bold text-balance">Questions to the admin</h1>
          <PageHelp>Anyone can ask the admin how to do something with Ask admin in the top bar. {board ? "Answer each question here; the person sees the answer under My questions. An answer never changes what a role can do: change access in Users > Page access." : "The admin's answers show here."}</PageHelp>
        </div>
        <Button onClick={() => askAdmin()}>Ask a new question</Button>
      </div>
      {board && (
        <div role="tablist" aria-label="Questions" className="flex gap-2">
          <Button role="tab" aria-selected={tab === "board"} variant={tab === "board" ? "default" : "outline"} onClick={() => go("/tickets")}>All questions</Button>
          <Button role="tab" aria-selected={tab === "mine"} variant={tab === "mine" ? "default" : "outline"} onClick={() => go("/tickets?tab=mine")}>My questions</Button>
        </div>
      )}
      {tab === "board" ? <Board /> : <Mine />}
    </div>
  );
}

function Mine() {
  const [rows, setRows] = useState<Ticket[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    setFailed(false);
    try {
      const r = await fetch(`${API_BASE}/api/help-tickets/mine`, { headers: headers() });
      if (!r.ok) { setFailed(true); return; }
      const d = await r.json();
      setRows(d.tickets);
      if (d.tickets.some((t: Ticket) => t.unseen)) { await fetch(`${API_BASE}/api/help-tickets/seen`, { method: "POST", headers: headers() }); refreshTickets(); }
    } catch { setFailed(true); }
  }, []);
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (failed) return <LoadError onRetry={load} />;
  if (!rows) return <p className="text-sm text-muted-foreground">Loading...</p>;
  if (!rows.length) return (
    <Card><CardContent className="space-y-3 p-6 text-sm">
      <p>You have not asked anything yet. When something on a screen is unclear, or a button you need is missing, ask the admin here.</p>
      <Button onClick={() => askAdmin()}>Ask the admin</Button>
    </CardContent></Card>
  );
  return (
    <ul className="space-y-3">
      {rows.map(t => (
        <li key={t.id}><Card className={t.unseen ? "border-primary" : ""}><CardContent className="space-y-2 p-4 text-sm">
          <div className="flex flex-wrap items-center gap-2"><StatusBadge s={t.status} /><span className="text-muted-foreground">{when(t.createdAt)} · from {t.pageTitle ?? t.page}</span>{t.unseen && <span className="font-semibold text-primary-text">New answer</span>}</div>
          <p className="whitespace-pre-wrap text-pretty">{t.text}</p>
          {t.answer
            ? <div className="rounded-md bg-muted p-3"><p className="text-xs font-semibold text-muted-foreground">The admin's answer ({t.answeredBy}, {when(t.answeredAt)})</p><p className="whitespace-pre-wrap text-pretty">{t.answer}</p></div>
            : t.status !== "closed" && <p className="text-muted-foreground">No answer yet.</p>}
        </CardContent></Card></li>
      ))}
    </ul>
  );
}

function Board() {
  const { toast } = useToast();
  const [status, setStatus] = useState("open");
  const [role, setRole] = useState("");
  const [q, setQ] = useState("");
  const [data, setData] = useState<{ tickets: Ticket[]; counts: Record<string, number>; roles: { key: string; name: string }[]; canChange: boolean; canChangeAccess: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    setFailed(false);
    try {
      const sp = new URLSearchParams({ status, ...(role ? { role } : {}), ...(q.trim() ? { q: q.trim() } : {}) });
      const r = await fetch(`${API_BASE}/api/help-tickets?${sp}`, { headers: headers() });
      if (!r.ok) { setFailed(true); return; }
      setData(await r.json());
    } catch { setFailed(true); }
  }, [status, role, q]);
  useEffect(() => { const t = setTimeout(load, q ? 300 : 0); return () => clearTimeout(t); }, [load]); // eslint-disable-line react-hooks/exhaustive-deps
  const done = async () => { await load(); refreshTickets(); };
  const close = async (t: Ticket) => {
    if (!(await askConfirm({ title: `Close ${t.askedBy}'s question?`, body: t.answer ? "They keep the answer. A closed question cannot be answered again; they can ask a new one." : "It has no answer. A closed question cannot be answered again; they can ask a new one.", confirm: "Close question" }))) return;
    const r = await fetch(`${API_BASE}/api/help-tickets/${t.id}/close`, { method: "POST", headers: headers() });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { toast({ title: "Not closed", description: d.error ?? "Try again.", variant: "destructive" }); return; }
    toast({ title: "Question closed" }); done();
  };
  const FILTERS: [string, string][] = [["open", "Waiting"], ["answered", "Answered"], ["closed", "Closed"], ["all", "All"]];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
          {FILTERS.map(([k, w]) => <Button key={k} variant={status === k ? "default" : "outline"} aria-pressed={status === k} onClick={() => setStatus(k)}>
            {w}{k !== "all" && data ? ` (${data.counts[k] ?? 0})` : ""}</Button>)}
        </div>
        <div className="space-y-1">
          <Label htmlFor="tickets-role">Role</Label>
          <select id="tickets-role" className="h-10 rounded-md border border-input bg-background px-2 text-sm" value={role} onChange={e => setRole(e.target.value)}>
            <option value="">Every role</option>
            {data?.roles.map(r => <option key={r.key} value={r.key}>{r.name}</option>)}
          </select>
        </div>
        <div className="min-w-48 flex-1 space-y-1">
          <Label htmlFor="tickets-q">Search</Label>
          <Input id="tickets-q" type="search" placeholder="Words, a name or a page" value={q} onChange={e => setQ(e.target.value)} />
        </div>
      </div>
      {failed ? <LoadError onRetry={load} /> : !data ? <p className="text-sm text-muted-foreground">Loading...</p> : !data.tickets.length
        ? <p className="text-sm text-muted-foreground">{status === "open" && !role && !q ? "No questions are waiting. When someone uses Ask admin, their question shows here." : "No questions match."}</p>
        : <ul className="space-y-3">{data.tickets.map(t => <li key={t.id}><BoardItem t={t} canChange={data.canChange} canChangeAccess={data.canChangeAccess} onSaved={done} onClose={() => close(t)} /></li>)}</ul>}
    </div>
  );
}

function BoardItem({ t, canChange, canChangeAccess, onSaved, onClose }: { t: Ticket; canChange: boolean; canChangeAccess: boolean; onSaved: () => void; onClose: () => void }) {
  const { toast } = useToast();
  const [answer, setAnswer] = useState(t.answer ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const changed = answer.trim() !== (t.answer ?? "").trim();
  const save = async () => {
    setBusy(true); setError("");
    try {
      const r = await fetch(`${API_BASE}/api/help-tickets/${t.id}/answer`, { method: "POST", headers: headers(), body: JSON.stringify({ answer }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setError(d.error ?? "The answer was not saved. Try again."); return; }
      toast({ title: t.answer ? "Answer changed" : "Answer sent", description: `${t.askedBy} sees it under My questions.` }); onSaved();
    } catch { setError("The answer was not saved. Check the connection and try again."); }
    finally { setBusy(false); }
  };
  const saveWhy = !answer.trim() ? "Write the answer first." : !changed ? "The answer is the same as before." : "";
  return (
    <Card><CardContent className="space-y-3 p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge s={t.status} />
        <span className="font-semibold">{t.askedBy}</span><span className="text-muted-foreground">({t.roleName})</span>
        <span className="text-muted-foreground">· {when(t.createdAt)} · from <Link href={t.page} data-tap className="inline-flex items-center underline">{t.pageTitle ?? t.page}</Link></span>
      </div>
      <p className="whitespace-pre-wrap text-pretty">{t.text}</p>
      {t.status === "closed"
        ? (t.answer && <div className="rounded-md bg-muted p-3"><p className="text-xs font-semibold text-muted-foreground">Answer ({t.answeredBy}, {when(t.answeredAt)})</p><p className="whitespace-pre-wrap">{t.answer}</p></div>)
        : canChange ? (
          <div className="space-y-2">
            <Label htmlFor={`answer-${t.id}`}>Your answer</Label>
            <Textarea id={`answer-${t.id}`} rows={3} maxLength={2000} value={answer} onChange={e => setAnswer(e.target.value)} placeholder="Plain words: where to click, or who does it" />
            <p className="text-sm text-muted-foreground">
              An answer does not change what {t.askedBy} can do. {canChangeAccess
                ? <>To give access, change it in <Link href="/users" data-tap className="inline-flex items-center underline">Users &gt; Page access</Link>.</>
                : "Only the admin changes access (Users > Page access)."}
            </p>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <div className="flex flex-wrap items-start gap-2">
              <div className="flex flex-col gap-1">
                <Button onClick={save} disabled={!!saveWhy || busy}>{busy ? "Saving..." : t.answer ? "Change answer" : "Send answer"}</Button>
                {saveWhy && !busy && <Why text={saveWhy} />}
              </div>
              <Button variant="outline" onClick={onClose}>Close question</Button>
            </div>
          </div>
        ) : (t.answer ? <div className="rounded-md bg-muted p-3"><p className="whitespace-pre-wrap">{t.answer}</p></div> : <p className="text-muted-foreground">No answer yet. Answering needs Help requests: Change.</p>)}
      {!!t.events?.length && (
        <details><summary className="inline-flex min-h-10 cursor-pointer items-center text-muted-foreground">History ({t.events.length})</summary>
          <ol className="mt-1 space-y-1 border-l pl-3">{t.events.map((e, i) => (
            <li key={i}><span className="font-medium">{EVENT_WORD[e.kind] ?? e.kind}</span> by {e.madeBy}, {when(e.madeAt)}{e.kind === "answer_changed" && e.answerBefore ? <span className="text-muted-foreground"> (was: {e.answerBefore})</span> : null}</li>
          ))}</ol>
        </details>
      )}
    </CardContent></Card>
  );
}

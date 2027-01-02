// Reprint requests (reprint-approval, owner's brief 2027-01-02). Everyone: My requests, with the approved bill printed from
// here too. "Approve bill reprints" (the admin by default): every request, the waiting ones first, approved or rejected in one tap.
import { useCallback, useEffect, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { LoadError } from "@/components/ui/load-error";
import { PageHelp } from "@/components/ui/page-help";
import { ReprintButton, cancelRequest } from "@/components/ReprintButton";
import { useToast } from "@/hooks/use-toast";
import { useAccess } from "@/lib/access";
import { useRequestId } from "@/lib/requestId";
import { useTicketSignal } from "@/lib/ticketSignal";
import { reprintCall, reprintsChanged, type ReprintRequest, type ReprintStatus } from "@/lib/myReprints";
import type { DocType } from "@/lib/printDoc";

const WORD: Record<ReprintStatus, string> = { pending: "Waiting for approval", approved: "Approved", used: "Printed", rejected: "Rejected", expired: "Expired", cancelled: "Cancelled" };
const TONE: Record<ReprintStatus, string> = { pending: "bg-amber-100 text-amber-900", approved: "bg-green-100 text-green-900", used: "bg-muted text-muted-foreground", rejected: "bg-red-100 text-red-900", expired: "bg-muted text-muted-foreground", cancelled: "bg-muted text-muted-foreground" };
const when = (d: string | null) => (d ? new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kathmandu" }) : "");
const SELECT = "block h-10 rounded-md border border-input bg-background px-2 text-sm";

export default function ReprintRequests() {
  const approver = useAccess().can("reprints", "reprint_approve");
  const params = new URLSearchParams(useSearch());
  const [, go] = useLocation();
  const tab = approver && params.get("tab") !== "mine" ? "all" : "mine";
  return (
    <div className="mx-auto max-w-4xl space-y-5 p-4 md:p-6">
      <div>
        <h1 className="text-2xl font-serif font-bold text-balance">Reprint requests</h1>
        <PageHelp>A bill that was printed before is printed again only after approval. {approver ? "Approve or reject each request here. An approval lets that person print that one bill, for a limited time; the hours and the number of copies are in Settings > Accountant's choices." : "Press Request reprint next to a bill; your requests and the answers show here."}</PageHelp>
      </div>
      {approver && (
        <div role="tablist" aria-label="Reprint requests" className="flex flex-wrap gap-2">
          <Button role="tab" aria-selected={tab === "all"} variant={tab === "all" ? "default" : "outline"} onClick={() => go("/reprint-requests")}>All requests</Button>
          <Button role="tab" aria-selected={tab === "mine"} variant={tab === "mine" ? "default" : "outline"} onClick={() => go("/reprint-requests?tab=mine")}>My requests</Button>
        </div>
      )}
      {tab === "all" ? <Board /> : <Mine />}
    </div>
  );
}

function Facts({ r }: { r: ReprintRequest }) {
  return (<>
    <div className="flex flex-wrap items-center gap-2">
      <Badge variant="outline" className={`border-0 ${TONE[r.status]}`}>{WORD[r.status]}</Badge>
      <span className="font-semibold">{r.docLabel} {r.docNo}</span>
    </div>
    <p className="text-pretty">{r.reason}</p>
    <p className="text-muted-foreground">Asked by {r.askedBy} ({r.askedRoleName}), {when(r.askedAt)}
      {r.decidedBy && <>. {r.status === "rejected" ? "Rejected" : r.status === "cancelled" ? "Cancelled" : "Approved"} by {r.decidedBy}, {when(r.decidedAt)}</>}
      {r.printsAllowed != null && <>. Printed {r.prints} of {r.printsAllowed}{r.status === "approved" ? `, until ${when(r.validUntil)}` : r.status === "expired" ? `, ended ${when(r.validUntil)}` : ""}</>}.</p>
    {r.note && <p><span className="font-medium">Note:</span> {r.note}</p>}
  </>);
}

function Mine() {
  const { toast } = useToast();
  const [data, setData] = useState<ReprintRequest[] | null>(null), [failed, setFailed] = useState(false);
  const last = useTicketSignal().reprints?.last;
  const load = useCallback(async () => { try { setData((await reprintCall("/mine")).requests); setFailed(false); } catch { setFailed(true); } }, []);
  useEffect(() => { load(); }, [load, last]);
  if (failed) return <LoadError onRetry={load} />;
  if (!data) return <p className="text-sm text-muted-foreground">Loading...</p>;
  if (!data.length) return <Card><CardContent className="p-6 text-sm">You have not asked for a reprint yet. To get a copy of a bill that was printed before, open the bill (Order Log, or the hotel's Bills) and press Request reprint.</CardContent></Card>;
  return (
    <ul className="space-y-3">{data.map(r => (
      <li key={r.id}><Card className={r.status === "approved" ? "border-primary" : ""}><CardContent className="space-y-2 p-4 text-sm">
        <Facts r={r} />
        {r.status === "approved" && <ReprintButton type={r.docType} id={r.docId} what={r.docNo} printed={1} onDone={load} className="inline-flex min-h-10 items-center rounded-md border px-3 font-medium hover:bg-muted" />}
        {r.status === "pending" && <Button variant="outline" onClick={async () => { await cancelRequest(r, toast); load(); }}>Cancel request</Button>}
      </CardContent></Card></li>))}</ul>
  );
}

type List = { requests: ReprintRequest[]; people: string[]; documents: { key: DocType; label: string }[]; limit: number };
const NONE = { status: "", docType: "", person: "", from: "", to: "" };
function Board() {
  const [f, setF] = useState(NONE);
  const [data, setData] = useState<List | null>(null), [failed, setFailed] = useState(false);
  const signal = useTicketSignal().reprints;
  const load = useCallback(async () => {
    try { setData(await reprintCall(`?${new URLSearchParams(Object.entries(f).filter(([, v]) => v))}`)); setFailed(false); } catch { setFailed(true); }
  }, [f]);
  useEffect(() => { load(); }, [load, signal?.waiting, signal?.lastAsked]);
  const set = (k: keyof typeof NONE) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const filtered = Object.values(f).some(Boolean);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1"><Label htmlFor="rr-status">Status</Label><select id="rr-status" className={SELECT} value={f.status} onChange={set("status")}><option value="">Every status</option>{Object.entries(WORD).map(([k, w]) => <option key={k} value={k}>{w}</option>)}</select></div>
        <div className="space-y-1"><Label htmlFor="rr-doc">Document</Label><select id="rr-doc" className={SELECT} value={f.docType} onChange={set("docType")}><option value="">Every document</option>{data?.documents.map(d => <option key={d.key} value={d.key}>{d.label}</option>)}</select></div>
        <div className="space-y-1"><Label htmlFor="rr-who">Asked by</Label><select id="rr-who" className={SELECT} value={f.person} onChange={set("person")}><option value="">Everyone</option>{data?.people.map(p => <option key={p}>{p}</option>)}</select></div>
        <div className="space-y-1"><Label htmlFor="rr-from">From</Label><Input id="rr-from" type="date" value={f.from} onChange={set("from")} /></div>
        <div className="space-y-1"><Label htmlFor="rr-to">To</Label><Input id="rr-to" type="date" value={f.to} onChange={set("to")} /></div>
        {filtered && <Button variant="ghost" onClick={() => setF(NONE)}>Clear filters</Button>}
      </div>
      {failed ? <LoadError onRetry={load} /> : !data ? <p className="text-sm text-muted-foreground">Loading...</p> : !data.requests.length
        ? <p className="text-sm text-muted-foreground">{filtered ? "No requests match these filters." : "No one has asked for a reprint yet. When someone presses Request reprint on a bill, it shows here."}</p>
        : <ul className="space-y-3">{data.requests.map(r => <li key={r.id}><Row r={r} onDone={load} /></li>)}</ul>}
      {data && data.requests.length >= data.limit && <p className="text-sm text-muted-foreground">Only the newest {data.limit} are shown. Choose dates to see older ones.</p>}
    </div>
  );
}

function Row({ r, onDone }: { r: ReprintRequest; onDone: () => void }) {
  const { toast } = useToast();
  const [note, setNote] = useState(""), [busy, setBusy] = useState(""), [error, setError] = useState("");
  const approveId = useRequestId(`approve${r.id}${note}`), rejectId = useRequestId(`reject${r.id}${note}`);
  const decide = async (what: "approve" | "reject") => {
    setBusy(what); setError("");
    try {
      await reprintCall(`/${r.id}/${what}`, "POST", { note, requestId: what === "approve" ? approveId : rejectId });
      toast({ title: what === "approve" ? "Approved" : "Rejected", description: what === "approve" ? `${r.askedBy} can now print ${r.docNo}.` : `${r.askedBy} sees your answer.` });
    } catch (e: any) { setError(e.error ?? "Not saved. Check the connection and try again."); }
    setBusy(""); await reprintsChanged(); onDone();
  };
  return (
    <Card className={r.status === "pending" ? "border-primary" : ""}><CardContent className="space-y-2 p-4 text-sm">
      <Facts r={r} />
      {r.status === "pending" && (r.own ? <p className="text-muted-foreground">This is your own request: someone else must decide it.</p> : (
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-48 flex-1 space-y-1"><Label htmlFor={`rr-note-${r.id}`}>Note (optional)</Label><Input id={`rr-note-${r.id}`} maxLength={300} value={note} onChange={e => setNote(e.target.value)} placeholder="The person sees it" /></div>
          <Button disabled={!!busy} onClick={() => decide("approve")}>{busy === "approve" ? "Saving..." : "Approve"}</Button>
          <Button variant="outline" disabled={!!busy} onClick={() => decide("reject")}>{busy === "reject" ? "Saving..." : "Reject"}</Button>
        </div>))}
      {error && <p role="alert" className="text-destructive">{error}</p>}
    </CardContent></Card>
  );
}

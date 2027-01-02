// The one Print / Reprint button of every numbered document (reprint-approval, 2027-01-02). The first print is free. After it:
// a login with "Reprint without approval" gives a reason and prints; anyone else asks the admin for this bill, sees that it
// waits, and prints it once it is approved. The server enforces every rule; the button only follows it.
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Why } from "@/components/ui/why";
import { LoadError } from "@/components/ui/load-error";
import { askConfirm, askReprint } from "@/components/ui/ask";
import { useToast } from "@/hooks/use-toast";
import { newRequestId, useRequestId } from "@/lib/requestId";
import { printDoc, type DocType } from "@/lib/printDoc";
import { loadMyReprints, reprintCall, reprintsChanged, useMyReprints, type ReprintRequest } from "@/lib/myReprints";

const LINK = "underline inline-flex min-h-10 items-center px-1.5";

export async function cancelRequest(r: ReprintRequest, toast: ReturnType<typeof useToast>["toast"]) {
  if (!(await askConfirm({ title: `Waiting for approval: ${r.docNo}`, body: `You asked to reprint this bill (${r.reason}). The admin has not answered yet. Cancel the request only if you no longer need the copy; you can ask again later.`, confirm: "Cancel request", cancel: "Keep waiting" }))) return;
  try { await reprintCall(`/${r.id}/cancel`, "POST", { requestId: newRequestId() }); toast({ title: "Request cancelled" }); }
  catch (e: any) { toast({ title: "Not cancelled", description: e.error ?? "Check the connection and try again.", variant: "destructive" }); }
  await reprintsChanged();
}

// printed: how many times it was printed before (a paid café bill always was). label: the first print's word.
// onDirect: a screen with its own reprint box for the admin (the Order Log's PAN or VAT choice).
export function ReprintButton({ type, id, what, printed, label = "Print", day, onDone, onDirect, className = LINK }: { type: DocType; id: number; what: string; printed: number; label?: string; day?: string;
  onDone?: () => unknown; onDirect?: () => void; className?: string }) {
  const { toast } = useToast();
  const { direct, mayAsk, openOn } = useMyReprints();
  const [asking, setAsking] = useState(false), [busy, setBusy] = useState(false);
  // a print whose answer was lost (no connection): pressing again sends the same number, so it is the same copy
  const [lost, setLost] = useState<{ reason: string | null; requestId: string } | null>(null);
  const running = useRef(false);
  const open = openOn(type, id);

  const print = async (given: { reason: string | null; requestId: string }) => {
    if (running.current) return;
    running.current = true; setBusy(true);
    try {
      try { await printDoc(type, id, { ...given, day }); }
      catch (e: any) { // printed elsewhere since this list loaded
        if (!direct || given.reason || !/Give the reason/.test(e.error ?? "")) throw e;
        const reason = await askReprint(what);
        if (reason) await printDoc(type, id, { reason, requestId: newRequestId(), day });
      }
      setLost(null);
    } catch (e: any) {
      setLost(e?.error ? null : given);
      toast({ title: "Not printed", description: e?.error ?? "The connection was lost. Press the button again: it prints the same copy.", variant: "destructive" });
    } finally { running.current = false; setBusy(false); }
    if (mayAsk && printed) await reprintsChanged();
    await onDone?.();
  };
  const press = async () => {
    if (lost) return print(lost);
    if (!printed || open?.status === "approved") return print({ reason: null, requestId: newRequestId() });
    if (direct) {
      if (onDirect) return onDirect();
      const reason = await askReprint(what);
      return reason ? print({ reason, requestId: newRequestId() }) : undefined;
    }
    if (open) return cancelRequest(open, toast);
    setAsking(true);
  };
  if (printed && !direct && !mayAsk) return null;
  const word = lost ? "Print again" : !printed ? label : direct ? "Reprint" : !open ? "Request reprint" : open.status === "approved" ? "Reprint (approved)" : "Waiting for approval";
  return (
    // the table row behind it opens on a click; the popup's clicks bubble here too
    <span onClick={e => e.stopPropagation()}>
      <button type="button" className={className} disabled={busy} onClick={press} aria-label={`${word}: ${what}`}>{busy ? "Printing..." : word}</button>
      {asking && <AskReprintDialog type={type} id={id} what={what} onClose={() => setAsking(false)} />}
    </span>
  );
}

function AskReprintDialog({ type, id, what, onClose }: { type: DocType; id: number; what: string; onClose: () => void }) {
  const { toast } = useToast();
  const { mine, failed } = useMyReprints();
  const requestId = useRequestId(id);
  const [code, setCode] = useState(""), [words, setWords] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const why = !code ? "Choose the reason first." : code === "other" && words.trim().length < 3 ? "Write the reason first." : "";
  const send = async () => {
    setBusy(true); setError("");
    try {
      await reprintCall("", "POST", { docType: type, docId: id, reasonCode: code, reason: code === "other" ? words : undefined, requestId });
      toast({ title: "Request sent", description: "The button changes to Reprint when the admin approves it." });
      onClose(); await reprintsChanged();
    } catch (e: any) { setError(e.error ?? "Not sent. Check the connection and try again."); setBusy(false); if (e.status === 409) loadMyReprints(); }
  };
  return (
    <Dialog open onOpenChange={o => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Request a reprint of {what}</DialogTitle>
          <DialogDescription>The admin approves it first. Then you can print this bill, marked as a Copy of Original.</DialogDescription>
        </DialogHeader>
        {!mine && failed ? <LoadError text="Could not load the reasons. Try again." onRetry={loadMyReprints} /> : !mine ? <p className="text-sm text-muted-foreground">Loading...</p> : (
          <form id="ask-reprint" className="space-y-3 text-sm" onSubmit={e => { e.preventDefault(); if (!why && !busy) send(); }}>
            <fieldset className="space-y-1">
              <legend className="mb-1 font-medium">Why is a copy needed?</legend>
              {mine.reasons.map(r => (
                <label key={r.code} className="flex min-h-10 cursor-pointer items-center gap-3 rounded-md border px-3 py-2 has-[:checked]:border-primary has-[:checked]:bg-muted">
                  <input type="radio" name="reprint-reason" className="h-4 w-4 shrink-0 accent-primary" value={r.code} checked={code === r.code} onChange={() => setCode(r.code)} />{r.label}
                </label>))}
            </fieldset>
            {code === "other" && <div className="space-y-1"><Label htmlFor="reprint-words">Reason</Label><Input id="reprint-words" autoFocus maxLength={300} value={words} onChange={e => setWords(e.target.value)} placeholder="e.g. the paper got wet" /></div>}
            {error && <p role="alert" className="text-destructive">{error}</p>}
          </form>)}
        <DialogFooter>
          <Why text={!busy && mine && why} className="sm:mr-auto" />
          <Button type="button" variant="outline" onClick={onClose}>Back</Button>
          <Button type="submit" form="ask-reprint" disabled={!mine || !!why || busy}>{busy ? "Sending..." : "Send request"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

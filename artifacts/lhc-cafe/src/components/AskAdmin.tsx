// Ask admin (help-tickets, owner's brief 2026-12-25, stage 1, no AI): from any page (the top bar) and from "No access to
// this page", a person writes what they are trying to do; the question goes to the admin's board (Questions to the admin)
// with who, the role, the page and the time. askAdmin(text) opens the popup from anywhere (one host, mounted in App.tsx).
import { useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import { MessageCircleQuestion } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Why } from "@/components/ui/why";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/auth";
import { useTicketSignal } from "@/lib/ticketSignal";
import { pageTitle } from "@/components/layout/Sidebar";

const API_BASE = import.meta.env.VITE_API_BASE ?? "";
export const NO_GUEST_DATA = "Do not write customers' or guests' names, phone numbers, room numbers or bill amounts. Write what you are trying to do.";
const MIN = 5, MAX = 1000;

let open: ((text: string) => void) | null = null;
// opens the popup, with words already typed (e.g. "I need to open Payroll")
export function askAdmin(text = "") { open?.(text); }
// the IRD officer's login only reads the registers: no questions from it
export const mayAsk = (role: string | undefined) => !!role && role !== "ird";

export function AskAdminHost() {
  const { user, token } = useAuth();
  const [location] = useLocation();
  const { toast } = useToast();
  const [shown, setShown] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { open = (t: string) => { setText(t); setError(""); setShown(true); }; return () => { open = null; }; }, []);
  if (!mayAsk(user?.role as string | undefined)) return null;
  const where = location === "/help" ? "Help" : pageTitle(location);
  const short = text.trim().length < MIN;
  const send = async () => {
    if (short || busy) return;
    setBusy(true); setError("");
    try {
      const page = location + window.location.search;
      const r = await fetch(`${API_BASE}/api/help-tickets`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ text, page, pageTitle: where }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setError(d.error ?? "The question could not be sent. Try again."); return; }
      setShown(false); setText("");
      toast({ title: "Question sent to the admin", description: "The answer will show in My questions (top bar: Ask admin)." });
    } catch { setError("The question could not be sent. Check the connection and try again."); }
    finally { setBusy(false); }
  };
  return (
    <Dialog open={shown} onOpenChange={setShown}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Ask the admin</DialogTitle>
          <DialogDescription>Asking from: {where}. The admin sees your name, your role and this page.</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="ask-admin-text">What are you trying to do?</Label>
          <Textarea id="ask-admin-text" autoFocus rows={5} maxLength={MAX} value={text} onChange={e => setText(e.target.value)}
            placeholder="e.g. I need to record a supplier bill but there is no button for it" aria-describedby="ask-admin-note ask-admin-error" />
          <p id="ask-admin-note" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">{NO_GUEST_DATA}</p>
          <p className="text-sm text-muted-foreground">{text.length} / {MAX}</p>
          {error && <p id="ask-admin-error" role="alert" className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter className="sm:items-center">
          <Link href="/tickets" onClick={() => setShown(false)} className="inline-flex min-h-10 items-center text-sm underline sm:mr-auto">My questions</Link>
          <Button variant="outline" onClick={() => setShown(false)}>Cancel</Button>
          <div className="flex flex-col items-stretch gap-1 sm:items-end">
            <Button onClick={send} disabled={short || busy}>{busy ? "Sending..." : "Send question"}</Button>
            {short && !busy && <Why text="Write a few words first." />}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// the top bar's button: opens the popup; a dot when an answer is waiting
export function AskAdminButton() {
  const { user } = useAuth();
  const tickets = useTicketSignal();
  const [, go] = useLocation();
  if (!mayAsk(user?.role as string | undefined)) return null;
  const waiting = tickets.answered;
  return (
    <span className="relative inline-flex">
      <Button variant="ghost" size="sm" className="gap-1.5 text-muted-foreground" title="Ask the admin how to do something" aria-label={waiting ? `Ask admin: ${waiting} new answer${waiting === 1 ? "" : "s"}` : "Ask admin"}
        onClick={() => (waiting ? go("/tickets") : askAdmin())}>
        <MessageCircleQuestion className="h-4 w-4" aria-hidden="true" /><span className="hidden sm:inline">{waiting ? "New answer" : "Ask admin"}</span>
      </Button>
      {waiting > 0 && <span aria-hidden="true" className="pointer-events-none absolute right-1 top-1 h-2 w-2 rounded-full bg-destructive" />}
    </span>
  );
}

// Build 3 Part C: the Backups card (Owner page; procedure 6 ड, 8 घ). The admin asks for a backup; the server's cron runs it
// (scripts/server/backup-requests.sh) and writes the result. "Done" shows only when the result file says ok. The accountant
// sees the card read-only. Polls every 10 s while a request waits or runs, else every minute.
import { useCallback, useEffect, useRef, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { HelpLink } from "@/components/HelpLink";
import { askConfirm, askText } from "@/components/ui/ask";
import { Why } from "@/components/ui/why";

const API_BASE = import.meta.env.VITE_API_BASE ?? "";
const call = async (path: string, init?: RequestInit) => {
  const r = await fetch(`${API_BASE}/api${path}`, { ...init, headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` } });
  const d = await r.json().catch(() => null);
  if (!r.ok) throw { error: d?.error ?? "The server did not answer." };
  return d;
};
const when = (iso: string | null | undefined) => iso ? new Date(iso).toLocaleString("en-GB", { timeZone: "Asia/Kathmandu", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
const size = (n: number | null | undefined) => n == null ? "" : n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
const kind = (r: any) => r?.type === "fiscal_year" ? `Fiscal-year archive ${r.fyLabel ?? ""}`.trim() : "Backup";

export function BackupsCard({ admin }: { admin: boolean }) {
  const { toast } = useToast();
  const [s, setS] = useState<any>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const active = !!(s?.pending || s?.running);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const load = useCallback(async () => {
    try { setS(await call("/backups/status")); setErr(""); } catch (e: any) { setErr(e.error); }
  }, []);
  useEffect(() => {
    load();
    const tick = () => { timer.current = setTimeout(async () => { if (document.visibilityState === "visible") await load(); tick(); }, active ? 10000 : 60000); };
    tick();
    return () => clearTimeout(timer.current);
  }, [load, active]);
  const ask = async (type: "regular" | "fiscal_year") => {
    if (type === "fiscal_year" && !(await askConfirm({ title: `Make the fiscal-year archive ${s?.fyLabel}?`, body: "It is kept in its own folder on the server and on Drive, and never deleted.", confirm: "Make the archive" }))) return;
    setBusy(true);
    try { await call("/backups/request", { method: "POST", body: JSON.stringify({ type }) }); toast({ title: "Backup requested", description: "The server starts it within a minute." }); await load(); }
    catch (e: any) { toast({ title: "Not requested", description: e.error, variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const last = s?.last;
  return (
    <Card><CardContent className="space-y-2 p-4">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Backups</p>
        <HelpLink page="owner:backups" className="-my-2 h-8 w-8" />
      </div>
      {!s ? <p className="text-sm text-muted-foreground">{err || "Loading…"}</p> : <>
        {s.stamp ? <>
          <p className="text-sm"><span className="text-muted-foreground">Last backup:</span> <span className="font-medium tabular-nums">{when(s.stamp.at)}</span>{s.stamp.size != null && <span className="tabular-nums text-muted-foreground"> · {size(s.stamp.size)}</span>}</p>
          {s.stamp.file && <p className="truncate text-sm text-muted-foreground" title={s.stamp.file}>{s.stamp.file}</p>}
        </> : <p className="text-sm text-muted-foreground">No backup stamp yet on this server.</p>}
        <div aria-live="polite" className="text-sm">
          {s.running ? <p className="text-sky-800 dark:text-sky-300">Running: {kind(s.running)}, asked by {s.running.user} at {when(s.running.requestedAt)}…</p>
            : s.pending ? <p className="text-sky-800 dark:text-sky-300">Waiting to start: {kind(s.pending)}, asked by {s.pending.user} at {when(s.pending.requestedAt)}. The server checks every minute.</p>
            : last ? (last.status === "ok"
              ? <p className="text-emerald-800 dark:text-emerald-300">Done: {kind(last)} at {when(last.at)}{last.size != null ? `, ${size(last.size)}` : ""}.</p>
              : <p className="text-red-700 dark:text-red-300">Failed: {kind(last)} at {when(last.at)}. {last.error}</p>) : null}
        </div>
        {!s.configured && <p className="text-sm text-amber-800 dark:text-amber-300">Backups from the app are not set up on this server yet (see docs/ird/backup-now.md).</p>}
        {admin && s.configured && <div className="flex flex-wrap gap-2 pt-1">
          <Button size="sm" disabled={busy || active} onClick={() => ask("regular")}>Back up now</Button>
          <Button size="sm" variant="outline" disabled={busy || active} onClick={() => ask("fiscal_year")}>Fiscal-year archive ({s.fyLabel})</Button>
          <Why text={!busy && active && "A backup is running; wait for it to finish."} />
        </div>}
        {err && <p className="text-sm text-amber-700">{err}</p>}
      </>}
    </CardContent></Card>
  );
}

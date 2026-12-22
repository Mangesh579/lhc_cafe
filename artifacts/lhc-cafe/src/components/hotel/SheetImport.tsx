// Import reservations from the owner's sheet (migration 040; owner's approval, 2026-12-03). Admin only.
// Dry run first (nothing is written), then fix the review items (a room type or channel for unknown text is remembered), then
// confirm. Never a payment, deposit or invoice.
import { Why } from "@/components/ui/why";
import { askConfirm, askText } from "@/components/ui/ask";
import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";

const API_BASE = import.meta.env.VITE_API_BASE ?? "";
const SELECT = "h-9 rounded-md border border-input bg-background px-2 text-sm w-full";
async function call(path: string, method = "GET", body?: unknown, raw?: Blob) {
  const r = await fetch(`${API_BASE}/api${path}`, { method, headers: { "Content-Type": raw ? "application/octet-stream" : "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` },
    body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined) });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw { status: r.status, ...(data ?? {}), error: data?.error ?? "Request failed" };
  return data;
}
const STATUS: Record<string, [string, string]> = {
  ready: ["Ready", "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"], review: ["Review", "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200"],
  cancelled: ["Cancelled (history)", "bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200"], duplicate: ["Duplicate", "bg-muted text-muted-foreground"],
  past: ["Past", "bg-muted text-muted-foreground"], skipped: ["Skipped", "bg-muted text-muted-foreground"],
};

export function SheetImport() {
  const { toast } = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [startRow, setStartRow] = useState("167");
  const [rep, setRep] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState<"review" | "all">("review");
  const [past, setPast] = useState<any[]>([]);
  useEffect(() => { call("/hotel/import").then(setPast).catch(() => setPast([])); }, [rep?.status]);
  const fail = (e: any) => toast({ title: "Not done", description: e.error, variant: "destructive" });
  const dryRun = async () => {
    if (!file) return;
    setBusy(true);
    try { setRep(await call(`/hotel/import/dry-run?name=${encodeURIComponent(file.name)}&startRow=${Number(startRow) || 167}`, "POST", undefined, file)); setShow("review"); }
    catch (e) { fail(e); } finally { setBusy(false); }
  };
  const refresh = async () => setRep(await call(`/hotel/import/${rep.batchId}`));
  const remember = async (kind: "room" | "platform", text: string, value: string) => {
    if (!value) return;
    try { await call("/hotel/import/mappings", "PUT", kind === "room" ? { kind, sourceText: text, roomTypeId: Number(value) } : { kind, sourceText: text, code: value }); toast({ title: `"${text}" remembered` }); await refresh(); }
    catch (e) { fail(e); }
  };
  const fixRow = async (row: number, fix: any) => {
    try { setRep(await call(`/hotel/import/${rep.batchId}/rows/${row}`, "PATCH", fix)); } catch (e) { fail(e); }
  };
  const confirmImport = async () => {
    const c = rep.counts;
    if (!(await askConfirm({ title: `Import ${c.reservations} booking${c.reservations === 1 ? "" : "s"} as history?`, body: `From ${c.ready} row${c.ready === 1 ? "" : "s"} and ${c.cancelled} cancelled row${c.cancelled === 1 ? "" : "s"}.\n${c.review} row${c.review === 1 ? "" : "s"} still to review will be left out. No payment, deposit or invoice is made.`, confirm: `Import ${c.reservations} booking${c.reservations === 1 ? "" : "s"}` }))) return;
    setBusy(true);
    try { const r = await call(`/hotel/import/${rep.batchId}/confirm`, "POST", {}); toast({ title: `${r.created} bookings imported`, description: r.failed.length ? `${r.failed.length} row(s) failed: ${r.failed.map((f: any) => `row ${f.row}: ${f.error}`).join("; ")}` : `${r.cancelledHistory} cancelled kept as history.` }); await refresh(); }
    catch (e) { fail(e); } finally { setBusy(false); }
  };
  const rows = rep ? rep.rows.filter((r: any) => show === "all" || r.status === "review") : [];
  return (
    <div className="space-y-3 text-sm">
      <div className="grid gap-2 sm:grid-cols-[1fr_8rem_auto] items-end">
        <div className="space-y-1"><Label htmlFor="imp-file">The sheet (.xlsx, Confirmed tab, header on row 3)</Label><Input id="imp-file" type="file" accept=".xlsx" onChange={e => { setFile(e.target.files?.[0] ?? null); setRep(null); }} /></div>
        <div className="space-y-1"><Label htmlFor="imp-start">Data from row</Label><Input id="imp-start" inputMode="numeric" value={startRow} onChange={e => setStartRow(e.target.value)} /></div>
        <Button disabled={!file || busy} onClick={dryRun}>{busy && !rep ? "Reading…" : "Dry run"}</Button>
        <Why text={!file && !busy && "Choose the sheet file first."} />
      </div>
      {rep && <div className="space-y-3">
        <p className="text-sm text-muted-foreground">Columns used: {Object.entries(rep.columns).map(([k, v]: any) => `${k} = "${v.header}"`).join(" · ")}</p>
        <div className="flex flex-wrap gap-1.5">{([["ready", `${rep.counts.ready} ready (${rep.counts.reservations} bookings)`], ["review", `${rep.counts.review} to review`], ["cancelled", `${rep.counts.cancelled} cancelled`],
          ["duplicate", `${rep.counts.duplicates} duplicates`], ["past", `${rep.counts.past} past (check-out before today, skipped)`], ["skipped", `${rep.counts.skipped} skipped by you`]] as const).map(([k, l]) =>
          <span key={k} className={`rounded-full px-2.5 py-1 text-xs font-medium ${STATUS[k][1]}`}>{l}</span>)}</div>
        {rep.status === "confirmed" && <p className="rounded-md border border-emerald-300 p-2">Imported: {rep.result.created} bookings, {rep.result.cancelledHistory} cancelled as history{rep.result.failed.length ? `; ${rep.result.failed.length} failed` : ""}.</p>}
        {rep.status === "draft" && (rep.unknownRooms.length > 0 || rep.unknownPlatforms.length > 0) && <div className="rounded-md border p-3 space-y-2">
          <p className="font-semibold">Unknown text: choose once, remembered for next time</p>
          {rep.unknownRooms.map((u: any) => <div key={`r-${u.text}`} className="grid sm:grid-cols-[1fr_16rem] gap-2 items-center"><span>Room "{u.text}" (rows {u.rows.join(", ")})</span>
            <select aria-label={`Room type for ${u.text}`} className={SELECT} defaultValue="" onChange={e => remember("room", u.text, e.target.value)}><option value="">Choose the room type…</option>{rep.roomTypes.map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>)}
          {rep.unknownPlatforms.map((u: any) => <div key={`p-${u.text}`} className="grid sm:grid-cols-[1fr_16rem] gap-2 items-center"><span>Platform "{u.text}" (rows {u.rows.join(", ")})</span>
            <select aria-label={`Channel for ${u.text}`} className={SELECT} defaultValue="" onChange={e => remember("platform", u.text, e.target.value)}><option value="">Choose the channel…</option>{rep.channels.map((c: any) => <option key={c.code} value={c.code}>{c.name}</option>)}</select></div>)}
        </div>}
        <div className="flex gap-1.5" role="tablist">{(["review", "all"] as const).map(v => <button key={v} role="tab" aria-selected={show === v} onClick={() => setShow(v)} className={`rounded-md border px-3 py-1.5 ${show === v ? "bg-primary text-primary-foreground border-primary" : "bg-background"}`}>{v === "review" ? "To review" : "Every row"}</button>)}</div>
        <div className="overflow-x-auto rounded-md border"><table className="w-full text-xs">
          <thead className="bg-muted/40 text-left"><tr><th className="px-2 py-1.5">Row</th><th className="px-2 py-1.5">State</th><th className="px-2 py-1.5">Guest</th><th className="px-2 py-1.5">Dates</th><th className="px-2 py-1.5">Rooms</th><th className="px-2 py-1.5">Channel · terms</th><th className="px-2 py-1.5">USD</th><th className="px-2 py-1.5">Guests, requests, transfer</th><th className="px-2 py-1.5">What to do</th></tr></thead>
          <tbody>{rows.map((r: any) => <tr key={r.row} className="border-t align-top">
            <td className="px-2 py-1.5">{r.row}</td>
            <td className="px-2 py-1.5"><span className={`rounded px-1.5 py-0.5 whitespace-nowrap ${STATUS[r.status][1]}`}>{STATUS[r.status][0]}</span></td>
            <td className="px-2 py-1.5">{r.guest}</td>
            <td className="px-2 py-1.5 whitespace-nowrap">{r.arrival ?? "?"} → {r.departure ?? "?"}</td>
            <td className="px-2 py-1.5">{r.reservations.map((x: any) => x.room).join(", ") || <span className="text-muted-foreground">{r.roomText}</span>}{r.breakfast ? " · BB" : ""}</td>
            <td className="px-2 py-1.5">{r.channel ?? r.platformText}{r.terms ? ` · ${r.terms}` : ""}</td>
            <td className="px-2 py-1.5">{r.amountUsd ?? ""}</td>
            <td className="px-2 py-1.5 min-w-[16rem] max-w-[28rem] space-y-0.5">
              {(r.occupancy || r.reservations.length > 0) && <p>Occupancy {r.occupancy ?? "?"}{r.reservations.length > 0 ? `: ${r.reservations.map((x: any) => `${x.room} × ${x.adults ?? 1}`).join(", ")} adult(s)` : ""}</p>}
              {r.nationality && <p>Country: {r.nationality} <span className="text-muted-foreground">(saved as the guest's nationality)</span></p>}
              {r.specialRequests && <p className="whitespace-pre-line"><span className="text-muted-foreground">Requests: </span>{r.specialRequests}</p>}
              {r.transfer && <p>{r.transfer}</p>}
              {r.notes && <details><summary className="cursor-pointer text-muted-foreground">Notes saved on the booking</summary><p className="whitespace-pre-line">{r.notes}</p></details>}
            </td>
            <td className="px-2 py-1.5 min-w-[14rem]">
              {r.reasons.length > 0 && <ul className="list-disc pl-4">{r.reasons.map((x: string) => <li key={x}>{x}</li>)}</ul>}
              {rep.status === "draft" && r.status === "review" && <div className="flex flex-wrap gap-1 mt-1">
                {r.reasons.some((x: string) => /two people|No guest/.test(x)) && <Button size="sm" variant="outline" className="h-7" onClick={async () => { const n = await askText({ title: "Correct the guest's name", label: "Guest name", initial: r.guest, confirm: "Save name" }); if (n) fixRow(r.row, { guestName: n }); }}>Name</Button>}
                {r.reasons.some((x: string) => /amount/.test(x)) && <Button size="sm" variant="outline" className="h-7" onClick={async () => { const n = await askText({ title: "Correct the amount", label: "Total (USD)", placeholder: "e.g. 120.00", confirm: "Save amount" }); if (n) fixRow(r.row, { amountUsd: n }); }}>Amount</Button>}
                <Button size="sm" variant="ghost" className="h-7" onClick={() => fixRow(r.row, { skip: true })}>Skip</Button>
              </div>}
              {rep.status === "draft" && r.status === "skipped" && <Button size="sm" variant="ghost" className="h-7" onClick={() => fixRow(r.row, {})}>Undo skip</Button>}
            </td>
          </tr>)}
          {!rows.length && <tr><td colSpan={9} className="px-2 py-3 text-muted-foreground">{show === "review" ? "Nothing to review." : "No rows."}</td></tr>}</tbody>
        </table></div>
        {rep.status === "draft" && <div className="flex flex-wrap items-center gap-2">
          <Button disabled={busy || !(rep.counts.ready + rep.counts.cancelled)} onClick={confirmImport}>Import {rep.counts.reservations} booking{rep.counts.reservations === 1 ? "" : "s"}</Button>
          <span className="text-xs text-muted-foreground">Rows still to review are left out; fix the sheet or the row and import again (duplicates are skipped).</span>
        </div>}
      </div>}
      {past.length > 0 && <details><summary className="cursor-pointer text-xs text-muted-foreground">Earlier imports</summary>
        <ul className="text-xs space-y-0.5 pt-1">{past.map(b => <li key={b.id}>#{b.id} · {b.fileName} · {b.status === "confirmed" ? `${b.result?.created ?? 0} imported` : "dry run only"} · {b.createdBy} · {new Date(b.createdAt).toLocaleString("en-GB", { timeZone: "Asia/Kathmandu", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} <Badge variant="outline">{b.status}</Badge></li>)}</ul>
      </details>}
    </div>
  );
}

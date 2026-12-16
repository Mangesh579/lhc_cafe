// Build 3 Part D (procedure 6 ठ): Data export, the admin and the accountant. The server's fixed list of data sets
// (lib/dataExport.ts), each with its date range, Excel and XML; the master bill and corrected-and-cancelled keep their PDF.
import { useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { HelpLink } from "@/components/HelpLink";
import { nepalDay } from "@/lib/bsDate";

const API_BASE = import.meta.env.VITE_API_BASE ?? "";
const auth = () => ({ Authorization: `Bearer ${localStorage.getItem("lhc_token")}` });
const firstOfMonth = (d: string) => `${d.slice(0, 8)}01`;

export default function DataExport() {
  const { toast } = useToast();
  const today = nepalDay(new Date());
  const [from, setFrom] = useState(firstOfMonth(today));
  const [to, setTo] = useState(today);
  const [info, setInfo] = useState<{ maxRows: number; maxDays: number; sets: { key: string; label: string; columns: string[]; pdfReport: string | null }[] } | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  useEffect(() => {
    fetch(`${API_BASE}/api/data-export/sets`, { headers: auth() }).then(async r => { const d = await r.json().catch(() => null); if (!r.ok) throw d; setInfo(d); })
      .catch((e: any) => setErr(e?.error ?? "Could not load the data sets."));
  }, []);
  const bad = !from || !to || from > to;
  const download = async (path: string, key: string) => {
    setBusy(key);
    try {
      const r = await fetch(`${API_BASE}/api${path}`, { headers: auth() });
      if (!r.ok) { const d = await r.json().catch(() => null); throw { error: d?.error ?? `The server answered ${r.status}.` }; }
      const name = /filename="([^"]+)"/.exec(r.headers.get("Content-Disposition") ?? "")?.[1] ?? key;
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e: any) { toast({ title: "Not exported", description: e.error, variant: "destructive" }); }
    finally { setBusy(""); }
  };
  const q = `from=${from}&to=${to}`;
  return (
    <div className="max-w-5xl space-y-4 p-4 md:p-6">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h1 className="text-2xl font-serif font-bold text-balance">Data export</h1>
          <p className="text-sm text-muted-foreground text-pretty">Sulimha Durbar's records for a range of dates, as Excel or XML. Only the columns listed are exported; at most {info?.maxDays ?? 400} days and {(info?.maxRows ?? 50000).toLocaleString("en-IN")} rows at a time. Every export is recorded in the audit log.</p>
        </div>
        <HelpLink page="data-export" />
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1"><Label htmlFor="dx-from" className="text-xs">From (AD)</Label><Input id="dx-from" type="date" className="h-9 w-44" value={from} max={to} onChange={e => setFrom(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="dx-to" className="text-xs">To (AD)</Label><Input id="dx-to" type="date" className="h-9 w-44" value={to} onChange={e => setTo(e.target.value)} /></div>
        {bad && <p className="pb-2 text-xs text-amber-700">Choose a start date on or before the end date.</p>}
      </div>
      {err && <p className="text-sm text-red-700">{err}</p>}
      <div className="grid gap-3 md:grid-cols-2">
        {info?.sets.map(s => (
          <Card key={s.key}><CardContent className="space-y-2 p-4">
            <p className="font-semibold">{s.label}</p>
            <p className="text-xs text-muted-foreground text-pretty"><span className="sr-only">Columns: </span>{s.columns.join(", ")}</p>
            <div className="flex flex-wrap gap-2 pt-1">
              <Button size="sm" variant="outline" disabled={bad || !!busy} aria-label={`${s.label}: Excel`} onClick={() => download(`/data-export/${s.key}?${q}&format=xlsx`, `${s.key}-xlsx`)}>{busy === `${s.key}-xlsx` ? "Exporting…" : "Excel"}</Button>
              <Button size="sm" variant="outline" disabled={bad || !!busy} aria-label={`${s.label}: XML`} onClick={() => download(`/data-export/${s.key}?${q}&format=xml`, `${s.key}-xml`)}>{busy === `${s.key}-xml` ? "Exporting…" : "XML"}</Button>
              {s.pdfReport && <Button size="sm" variant="outline" disabled={bad || !!busy} aria-label={`${s.label}: PDF`} onClick={() => download(`/reports/export/${s.pdfReport}?${q}&format=pdf`, `${s.key}-pdf`)}>{busy === `${s.key}-pdf` ? "Exporting…" : "PDF"}</Button>}
            </div>
          </CardContent></Card>
        ))}
      </div>
    </div>
  );
}

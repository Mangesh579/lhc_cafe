import { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { apiJson } from "@/lib/expenseApi";
import { Scale } from "lucide-react";

// The accountant's choices (docs/ird/accountant-answers.md; migration 074): the admin changes them, the accountant sees them.
// A change applies from today; days already locked and VAT months already filed keep the value they had (the history below).
export function AccountingChoices() {
  const { toast } = useToast();
  const [d, setD] = useState<any>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const fill = (x: any) => { setD(x); setForm(Object.fromEntries(x.choices.map((c: any) => [c.field, String(x.values[c.field])]))); };
  useEffect(() => { apiJson("/accounting-choices").then(fill).catch((e: any) => setErr(e?.error ?? "Couldn't load the accountant's choices.")); }, []);
  if (err) return <p className="text-sm text-destructive">{err}</p>;
  if (!d) return null;
  const changed = d.choices.some((c: any) => String(d.values[c.field]) !== form[c.field]);
  const save = async () => {
    setSaving(true);
    try {
      // numbers as numbers; a list choice (answer 8's account) as its value; "non-claimable VAT" has one value only and is not sent
      const sent = d.choices.filter((c: any) => !c.values || c.options).map((c: any) => [c.field, c.values ? form[c.field] : Number(form[c.field])]);
      const r = await apiJson("/accounting-choices", "PUT", { ...Object.fromEntries(sent), note });
      fill(r); setNote("");
      toast({ title: r.changed ? "Accountant's choices saved" : "Nothing changed", description: r.changed ? `They apply from today (${r.todayBs}).` : undefined });
    } catch (e: any) { toast({ title: "Not saved", description: e?.error, variant: "destructive" }); }
    finally { setSaving(false); }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Scale className="w-5 h-5" /> Accountant's choices</CardTitle>
        <CardDescription className="text-sm">
          Follow the accountant's answers (docs/ird/accountant-answers.md). A change applies from today ({d.todayBs}); days already
          locked and VAT months already filed keep the value they had.{d.canChange ? "" : " Only the admin changes them."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          {d.choices.map((c: any) => (
            <div key={c.key} className="space-y-1">
              <Label htmlFor={`ac-${c.key}`}>{c.label}</Label>
              {c.options ? (
                <select id={`ac-${c.key}`} className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={form[c.field]} disabled={!d.canChange}
                  onChange={e => setForm({ ...form, [c.field]: e.target.value })}>
                  {c.options.map((o: any) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              ) : c.values ? (
                <>
                  <select id={`ac-${c.key}`} className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={form[c.field]} disabled>
                    <option value="cost">The cost of the purchase</option>
                    <option value="expense" disabled>A separate expense account</option>
                  </select>
                  <p className="text-sm text-muted-foreground">{d.nonclaimableNote}</p>
                </>
              ) : (
                <Input id={`ac-${c.key}`} type="number" inputMode="decimal" min={c.min} max={c.max} value={form[c.field] ?? ""} readOnly={!d.canChange}
                  onChange={e => setForm({ ...form, [c.field]: e.target.value })} />
              )}
              <p className="text-sm text-muted-foreground">{c.answer}</p>
            </div>
          ))}
        </div>
        {d.canChange && (
          <div className="space-y-2">
            <div className="space-y-1"><Label htmlFor="ac-note">Why the change (optional)</Label><Input id="ac-note" value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. the accountant's letter of 2083-09-10" /></div>
            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={save} disabled={saving || !changed}>{saving ? "Saving..." : "Save accountant's choices"}</Button>
              {!saving && !changed && <p className="text-sm text-muted-foreground">Change a value first.</p>}
            </div>
          </div>
        )}
        <div className="space-y-1">
          <p className="text-sm font-semibold">History</p>
          <ul className="divide-y rounded-md border text-sm">
            {d.history.map((h: any) => (
              <li key={h.id} className="px-3 py-2">{h.label}: <span className="font-medium">{h.value}</span> from {h.fromBs}, by {h.setBy}{h.note ? ` (${h.note})` : ""}</li>
            ))}
          </ul>
        </div>
      </CardContent>
    </Card>
  );
}

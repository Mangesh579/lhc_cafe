// Users > Page access (owner, 2026-12-02): per role, which areas can be viewed and edited. The admin's row is fixed (the
// admin always has everything); the fixed rules are listed below the grid. A desktop sees every role at once; a phone picks
// one role at a time. Saving shows the list of changes first; each change goes to the audit log and applies on the user's
// next request.
import { useState, useEffect, useMemo, Fragment } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { apiJson } from "@/lib/expenseApi";

type Cell = { view: boolean; edit: boolean; default: { view: boolean; edit: boolean }; changed: boolean };
type Area = { key: string; label: string; group: string; levels: ("view" | "edit")[]; hint?: string };
const ROLE_LABEL: Record<string, string> = { accountant: "Accountant", supervisor: "Supervisor", staff: "Staff", head_chef: "Head chef", head_barista: "Head barista", reception: "Reception", housekeeping: "Housekeeping" };
const word = (c: { view: boolean; edit: boolean }) => (c.edit ? "edit" : c.view ? "view" : "none");

export function PageAccess() {
  const { toast } = useToast();
  const [data, setData] = useState<{ areas: Area[]; roles: Record<string, Record<string, Cell>>; fixed: string[] } | null>(null);
  const [draft, setDraft] = useState<Record<string, Record<string, { view: boolean; edit: boolean }>>>({});
  const [phoneRole, setPhoneRole] = useState("supervisor");
  const [confirm, setConfirm] = useState<{ changes: any[]; lines: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => apiJson("/auth/access").then((d: any) => {
    setData(d);
    setDraft(Object.fromEntries(Object.entries(d.roles).map(([r, cells]: any) => [r, Object.fromEntries(Object.entries(cells).map(([a, c]: any) => [a, { view: c.view, edit: c.edit }]))])));
  }).catch((e: any) => toast({ title: "Could not load page access", description: e?.error, variant: "destructive" }));
  useEffect(() => { load(); }, []);
  const roles = data ? Object.keys(data.roles) : [];
  const groups = useMemo(() => data ? [...new Set(data.areas.map(a => a.group))] : [], [data]);
  if (!data) return <p className="text-sm text-muted-foreground py-6">Loading…</p>;

  const set = (role: string, area: Area, level: "view" | "edit", on: boolean) => setDraft(d => {
    const cur = d[role][area.key];
    const next = level === "edit" ? { view: on ? true : cur.view, edit: on } : { view: on, edit: on ? cur.edit : false };
    return { ...d, [role]: { ...d[role], [area.key]: next } };
  });
  const resetCell = (role: string, area: Area) => setDraft(d => ({ ...d, [role]: { ...d[role], [area.key]: { ...data.roles[role][area.key].default } } }));
  const diff = () => {
    const changes: any[] = [], lines: string[] = [];
    for (const role of roles) for (const a of data.areas) {
      const was = data.roles[role][a.key], now = draft[role][a.key];
      if (was.view === now.view && was.edit === now.edit) continue;
      const isDefault = now.view === was.default.view && now.edit === was.default.edit;
      changes.push(isDefault ? { role, area: a.key, reset: true } : { role, area: a.key, view: now.view, edit: now.edit });
      lines.push(`${ROLE_LABEL[role] ?? role}: ${a.label}: ${word(was)} → ${word(now)}${isDefault ? " (the default)" : ""}`);
    }
    return { changes, lines };
  };
  const save = async () => {
    if (!confirm) return;
    setBusy(true);
    try { const r = await apiJson("/auth/access", "PATCH", { changes: confirm.changes }); toast({ title: `Saved ${r.changed} change${r.changed === 1 ? "" : "s"}`, description: "It applies on each user's next action." }); setConfirm(null); await load(); }
    catch (e: any) { toast({ title: "Not saved", description: e?.error, variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const pending = diff();
  const box = (role: string, a: Area, level: "view" | "edit") => {
    if (!a.levels.includes(level)) return <span className="inline-block w-5 text-center text-muted-foreground/50" aria-hidden="true">·</span>;
    const c = draft[role][a.key];
    return <input type="checkbox" className="h-5 w-5 align-middle accent-[hsl(var(--primary))]" aria-label={`${ROLE_LABEL[role] ?? role}: ${a.label}, ${level}`} checked={c[level]} onChange={e => set(role, a, level, e.target.checked)} />;
  };
  const marked = (role: string, a: Area) => { const c = draft[role][a.key], d = data.roles[role][a.key].default; return c.view !== d.view || c.edit !== d.edit; };

  return (
    <div className="space-y-4 mt-3">
      <p className="text-sm text-muted-foreground">Tick <strong>View</strong> to let a role open a page and <strong>Edit</strong> to let it change things there (Edit includes View). The admin always has everything. A shaded cell differs from the starting access. Changes apply on each user's next action and are written to the audit log.</p>

      {/* desktop: every role at once */}
      <Card className="hidden md:block"><CardContent className="p-0 overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-xs text-muted-foreground"><tr>
            <th className="px-3 py-2 text-left sticky left-0 bg-muted">Area</th><th className="px-2 py-2 text-center">Admin</th>
            {roles.map(r => <th key={r} className="px-2 py-2 text-center whitespace-nowrap">{ROLE_LABEL[r] ?? r}<span className="block font-normal">View · Edit</span></th>)}
          </tr></thead>
          <tbody>
            {groups.map(g => <Fragment key={g}>
              <tr className="bg-muted/30"><td colSpan={roles.length + 2} className="px-3 py-1.5 text-xs font-semibold uppercase text-muted-foreground">{g}</td></tr>
              {data.areas.filter(a => a.group === g).map(a => <tr key={a.key} className="border-t">
                <td className="px-3 py-1.5 sticky left-0 bg-card min-w-[14rem]">{a.label}{a.hint && <span className="block text-xs text-muted-foreground">{a.hint}</span>}</td>
                <td className="px-2 py-1.5 text-center text-muted-foreground">✓</td>
                {roles.map(r => <td key={r} className={`px-2 py-1.5 text-center whitespace-nowrap ${marked(r, a) ? "bg-amber-100 dark:bg-amber-900/40" : ""}`}>
                  {box(r, a, "view")} {box(r, a, "edit")}
                  {marked(r, a) && <button className="block mx-auto text-[11px] underline text-muted-foreground" onClick={() => resetCell(r, a)}>default</button>}
                </td>)}
              </tr>)}
            </Fragment>)}
          </tbody>
        </table>
      </CardContent></Card>

      {/* phone: one role at a time */}
      <div className="md:hidden space-y-3">
        <label className="block text-sm space-y-1"><span className="font-medium">Role</span>
          <select className="h-10 w-full rounded-md border border-input bg-background px-2" value={phoneRole} onChange={e => setPhoneRole(e.target.value)}>
            {roles.map(r => <option key={r} value={r}>{ROLE_LABEL[r] ?? r}</option>)}
          </select></label>
        {groups.map(g => <Card key={g}><CardContent className="p-0">
          <p className="px-3 pt-2 pb-1 text-xs font-semibold uppercase text-muted-foreground">{g}</p>
          <ul className="divide-y">{data.areas.filter(a => a.group === g).map(a => <li key={a.key} className={`px-3 py-2 flex items-center gap-3 ${marked(phoneRole, a) ? "bg-amber-100 dark:bg-amber-900/40" : ""}`}>
            <span className="flex-1 text-sm">{a.label}{marked(phoneRole, a) && <button className="ml-2 text-xs underline text-muted-foreground" onClick={() => resetCell(phoneRole, a)}>default</button>}</span>
            {a.levels.includes("view") && <label className="flex items-center gap-1 text-xs">{box(phoneRole, a, "view")}View</label>}
            {a.levels.includes("edit") && <label className="flex items-center gap-1 text-xs">{box(phoneRole, a, "edit")}Edit</label>}
          </li>)}</ul>
        </CardContent></Card>)}
      </div>

      <div className="sticky bottom-0 bg-background/95 py-2 flex flex-wrap items-center gap-2 border-t">
        <Button disabled={!pending.changes.length} onClick={() => setConfirm(pending)}>Save {pending.changes.length ? `${pending.changes.length} change${pending.changes.length === 1 ? "" : "s"}` : ""}</Button>
        <Button variant="outline" disabled={!pending.changes.length} onClick={load}>Undo</Button>
      </div>

      <Card><CardContent className="p-4 space-y-1.5">
        <p className="font-semibold text-sm">Fixed in the app (not in this grid)</p>
        <ul className="list-disc pl-5 text-sm text-muted-foreground space-y-0.5">{data.fixed.map(f => <li key={f}>{f}</li>)}</ul>
      </CardContent></Card>

      <Dialog open={!!confirm} onOpenChange={o => !o && setConfirm(null)}>
        <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Save these changes?</DialogTitle></DialogHeader>
          <ul className="text-sm space-y-1 list-disc pl-5">{confirm?.lines.map(l => <li key={l}>{l}</li>)}</ul>
          <DialogFooter><Button variant="outline" onClick={() => setConfirm(null)}>Cancel</Button><Button disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

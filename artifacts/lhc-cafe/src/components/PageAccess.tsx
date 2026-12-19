// Users > Page access (owner, 2026-12-02; research: docs/research/access-bundles.md). Roles are given bundles of page
// permissions, like AWS managed policies: a role has the highest level any of its bundles gives. Built-in bundles follow
// the app (copy one to change it); the admin's own bundles keep every version. Each save first shows what changes for
// each role, and asks to confirm a separation-of-duty warning. Suggestions come from what each page's screens use.
import { useState, useEffect, useMemo } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { apiJson } from "@/lib/expenseApi";

type Area = { key: string; label: string; group: string; levels: ("view" | "edit")[]; hint?: string };
type Bundle = { id: number; name: string; description: string | null; builtIn: boolean; areas: Record<string, "view" | "edit">; version: number; basedOn: string | null; basedOnChanged: boolean; roles: string[] };
type RoleInfo = { label: string; bundleIds: number[]; access: Record<string, { view: boolean; edit: boolean }>; source: Record<string, string[]>; confined: string[] | null;
  recommendations: { area: string; level: "view" | "edit"; forArea: string; page: string; routes: string[]; label: string; forLabel: string }[]; warnings: string[] };
type Data = { areas: Area[]; bundles: Bundle[]; roles: Record<string, RoleInfo>; fixed: string[]; perRole: number };
type RoleAccess = { role: string; label: string; areas: { area: string; label: string; before: string; after: string }[] };
type Preview = { title: string; lines: string[]; warnings: string[]; reason: string | null; roleAccess?: RoleAccess; run: (confirm: boolean) => Promise<unknown> };
const LEVEL: Record<string, string> = { edit: "Edit", view: "View", none: "—" };
const SELECT = "h-10 w-full rounded-md border border-input bg-background px-2 text-sm";
// Build 10: old versions keep the area names from before kitchen and drinks stock were split (a restore gives both departments)
const BEFORE_SPLIT: Record<string, string> = { inventory: "Inventory (view, stock counts, stock requests)", inventory_items: "Ingredients, waste and equipment: add and edit" };
const levelWord = (x?: { view: boolean; edit: boolean }) => (x?.edit ? "Edit" : x?.view ? "View" : "—");

export function PageAccess() {
  const { toast } = useToast();
  const [data, setData] = useState<Data | null>(null);
  const [view, setView] = useState<"roles" | "bundles">("roles");
  const [role, setRole] = useState("supervisor");
  const [draftIds, setDraftIds] = useState<number[] | null>(null); // the role's bundles being changed
  const [addId, setAddId] = useState("");
  const [editing, setEditing] = useState<{ id: number | null; name: string; description: string; areas: Record<string, string>; builtIn: boolean } | null>(null);
  const [versions, setVersions] = useState<any[] | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [confirmSod, setConfirmSod] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = () => apiJson("/auth/access").then(setData).catch((e: any) => toast({ title: "Could not load page access", description: e?.error, variant: "destructive" }));
  useEffect(() => { load(); }, []);
  useEffect(() => { setDraftIds(null); setAddId(""); }, [role]);
  const groups = useMemo(() => data ? [...new Set(data.areas.map(a => a.group))] : [], [data]);
  if (!data) return <p className="text-sm text-muted-foreground py-6">Loading…</p>;
  const r = data.roles[role];
  const ids = draftIds ?? r.bundleIds;
  const bundle = (id: number) => data.bundles.find(b => b.id === id);
  const fail = (e: any) => toast({ title: "Not saved", description: e?.error, variant: "destructive" });

  // runs a change: preview first (what changes for each role, separation-of-duty warnings), then save on confirm
  const withPreview = async (title: string, path: string, method: string, body: any) => {
    try {
      const p = await apiJson(path, method, { ...body, preview: true });
      setConfirmSod(false);
      setPreview({ title, lines: p.lines ?? [], warnings: p.warnings ?? [], reason: p.reason ?? null, roleAccess: p.roleAccess, run: (confirm: boolean) => apiJson(path, method, { ...body, confirmWarnings: confirm }) });
    } catch (e: any) { fail(e); }
  };
  const runPreview = async () => {
    if (!preview) return;
    setBusy(true);
    try { await preview.run(confirmSod); toast({ title: "Saved", description: "It applies on each user's next action." }); setPreview(null); setDraftIds(null); setEditing(null); setVersions(null); await load(); }
    catch (e: any) { fail(e); } finally { setBusy(false); }
  };
  // a suggestion goes into the role's "(extra)" bundle: the same preview as any other change
  const addRecommended = (area: string, level: string, label: string) =>
    withPreview(`Add ${label} (${level}) to ${r.label}`, `/auth/roles/${role}/add-area`, "POST", { area, level });
  const openBundle = async (b: Bundle | null) => {
    setVersions(null);
    setEditing(b ? { id: b.id, name: b.name, description: b.description ?? "", areas: { ...b.areas }, builtIn: b.builtIn } : { id: null, name: "", description: "", areas: {}, builtIn: false });
    if (b && !b.builtIn) apiJson(`/auth/bundles/${b.id}/versions`).then(setVersions).catch(() => setVersions([]));
  };
  const copyBundle = async (b: Bundle) => {
    const name = window.prompt(`Name of the copy of "${b.name}":`, `${b.name.replace(/ \(standard\)$/, "")} (our copy)`);
    if (!name?.trim()) return;
    try { const c = await apiJson("/auth/bundles", "POST", { name: name.trim(), copyFrom: b.id }); await load(); toast({ title: "Copy made", description: "Change it, then give it to the roles that need it." }); const nb = (await apiJson("/auth/access")).bundles.find((x: Bundle) => x.id === c.id); if (nb) openBundle(nb); }
    catch (e) { fail(e); }
  };
  const saveBundle = async () => {
    if (!editing) return;
    const areas = Object.fromEntries(Object.entries(editing.areas).filter(([, v]) => v === "view" || v === "edit"));
    if (editing.id == null) {
      try { await apiJson("/auth/bundles", "POST", { name: editing.name, description: editing.description, areas }); toast({ title: "Bundle made", description: "Give it to a role on the Roles view." }); setEditing(null); await load(); }
      catch (e) { fail(e); }
      return;
    }
    withPreview(`Save "${editing.name}"`, `/auth/bundles/${editing.id}`, "PATCH", { name: editing.name, description: editing.description, areas });
  };

  return (
    <div className="space-y-4 mt-3">
      <p className="text-sm text-muted-foreground">Give each role one or more <strong>bundles</strong> of pages. A role can do what any of its bundles allows (Edit includes View); the admin always has everything. Built-in bundles follow the app; make a copy to change one. Every change shows its effect first, applies on each user's next action and is written to the audit log.</p>
      <div className="flex gap-1.5" role="tablist">{([["roles", "Roles"], ["bundles", "Bundles"]] as const).map(([v, l]) =>
        <button key={v} role="tab" aria-selected={view === v} onClick={() => setView(v)} className={`rounded-md border px-3 py-1.5 text-sm ${view === v ? "bg-primary text-primary-foreground border-primary" : "bg-background"}`}>{l}</button>)}</div>

      {view === "roles" && <div className="space-y-3">
        <div className="flex flex-wrap gap-1.5" aria-label="Role">{Object.entries(data.roles).map(([k, x]) =>
          <button key={k} onClick={() => setRole(k)} aria-pressed={role === k} className={`rounded-full border px-3 py-1.5 text-sm ${role === k ? "bg-foreground text-background" : "bg-background"}`}>{x.label}</button>)}</div>

        <Card><CardContent className="p-4 space-y-3">
          <p className="font-semibold">{r.label}: bundles</p>
          {r.confined && <p className="text-xs text-muted-foreground">{r.label} works only on its hotel screens (a fixed rule): other pages would not open for it even if a bundle gives them.</p>}
          <div className="flex flex-wrap gap-2">{ids.map(id => <span key={id} className="inline-flex items-center gap-1 rounded-full border px-3 py-1 text-sm">{bundle(id)?.name}{bundle(id)?.builtIn && <Badge variant="secondary" className="ml-1">built-in</Badge>}
            <button aria-label={`Take ${bundle(id)?.name} off ${r.label}`} className="ml-1 text-muted-foreground hover:text-foreground" onClick={() => setDraftIds(ids.filter(x => x !== id))}>✕</button></span>)}
            {!ids.length && <span className="text-sm text-amber-700">No bundle: {r.label} can open nothing but Settings.</span>}</div>
          <div className="grid grid-cols-[1fr_auto] gap-2 max-w-lg">
            <select aria-label="Bundle to add" className={SELECT} value={addId} onChange={e => setAddId(e.target.value)}>
              <option value="">Add a bundle…</option>{data.bundles.filter(b => !ids.includes(b.id)).map(b => <option key={b.id} value={b.id}>{b.name}{b.builtIn ? " (built-in)" : ""}</option>)}
            </select>
            <Button variant="outline" disabled={!addId || ids.length >= data.perRole} onClick={() => { setDraftIds([...ids, Number(addId)]); setAddId(""); }}>Add</Button>
          </div>
          {draftIds && <div className="flex gap-2">
            <Button onClick={() => withPreview(`${r.label}'s bundles`, `/auth/roles/${role}/bundles`, "PUT", { bundleIds: draftIds })}>Review and save</Button>
            <Button variant="outline" onClick={() => setDraftIds(null)}>Undo</Button></div>}
        </CardContent></Card>

        {r.recommendations.length > 0 && <Card className="border-amber-300"><CardContent className="p-4 space-y-2">
          <p className="font-semibold">Suggested for {r.label}</p>
          <p className="text-xs text-muted-foreground">Screens {r.label} already has offer more with these (e.g. taking a payment, credit terms). Each screen works without them: the extra buttons stay hidden. Add one only if {r.label} should do that job.</p>
          <ul className="divide-y">{r.recommendations.map(x => <li key={`${x.area}-${x.level}-${x.forArea}`} className="py-2 flex flex-wrap items-center gap-2 text-sm">
            <span className="flex-1 min-w-[12rem]"><strong>{x.label}</strong> ({x.level}) <span className="text-muted-foreground">— unlocks more on {x.forLabel} ({x.page})</span></span>
            <Button size="sm" variant="outline" onClick={() => addRecommended(x.area, x.level, x.label)}>Add</Button></li>)}</ul>
        </CardContent></Card>}
        {r.warnings.length > 0 && <Card className="border-red-300"><CardContent className="p-4 space-y-1"><p className="font-semibold text-sm">Separation of duties</p>
          <ul className="list-disc pl-5 text-sm">{r.warnings.map(w => <li key={w}>{w}</li>)}</ul></CardContent></Card>}

        <Card><CardContent className="p-0">
          <p className="px-4 pt-3 pb-1 font-semibold">{r.label} can (from its bundles)</p>
          <table className="w-full text-sm"><tbody>{groups.map(g => [
            <tr key={g} className="bg-muted/30"><td colSpan={3} className="px-4 py-1 text-xs font-semibold uppercase text-muted-foreground">{g}</td></tr>,
            ...data.areas.filter(a => a.group === g).map(a => <tr key={a.key} className="border-t">
              <td className="px-4 py-1.5">{a.label}</td>
              <td className={`px-2 py-1.5 whitespace-nowrap ${r.access[a.key]?.view ? "font-medium" : "text-muted-foreground"}`}>{levelWord(r.access[a.key])}</td>
              <td className="px-4 py-1.5 text-xs text-muted-foreground">{(r.source[a.key] ?? []).join(", ")}</td></tr>)])}</tbody></table>
        </CardContent></Card>
      </div>}

      {view === "bundles" && <div className="space-y-3">
        <Button onClick={() => openBundle(null)}>New bundle</Button>
        <Card><CardContent className="p-0"><ul className="divide-y">{data.bundles.map(b => <li key={b.id} className="px-4 py-2.5 flex flex-wrap items-center gap-2">
          <div className="flex-1 min-w-[12rem]">
            <p className="font-medium">{b.name} {b.builtIn && <Badge variant="secondary">built-in</Badge>}</p>
            <p className="text-xs text-muted-foreground">{Object.keys(b.areas).length} page{Object.keys(b.areas).length === 1 ? "" : "s"} · {b.roles.length ? `given to ${b.roles.map(x => data.roles[x]?.label).join(", ")}` : "not given to any role"}{b.builtIn ? "" : ` · version ${b.version}`}</p>
            {b.basedOnChanged && <p className="text-xs text-amber-700">The built-in bundle it was copied from has changed since. Compare and update the copy if needed.</p>}
          </div>
          <Button size="sm" variant="outline" onClick={() => openBundle(b)}>{b.builtIn ? "View" : "Edit"}</Button>
          <Button size="sm" variant="outline" onClick={() => copyBundle(b)}>Make a copy</Button>
        </li>)}</ul></CardContent></Card>
      </div>}

      <Card><CardContent className="p-4 space-y-1.5">
        <p className="font-semibold text-sm">Fixed in the app (not in bundles)</p>
        <ul className="list-disc pl-5 text-sm text-muted-foreground space-y-0.5">{data.fixed.map(f => <li key={f}>{f}</li>)}</ul>
      </CardContent></Card>

      <Dialog open={!!editing} onOpenChange={o => !o && setEditing(null)}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{editing?.id == null ? "New bundle" : editing.builtIn ? editing.name : `Edit ${editing.name}`}</DialogTitle></DialogHeader>
          {editing && <div className="space-y-3">
            {editing.builtIn ? <p className="text-sm text-muted-foreground">Built in: it follows the app and cannot be changed. Make a copy to change it.</p> : <>
              <div className="space-y-1"><Label>Name *</Label><Input value={editing.name} onChange={e => setEditing({ ...editing, name: e.target.value })} placeholder="e.g. Cashier, Night reception, Bookkeeping" /></div>
              <div className="space-y-1"><Label>What it is for</Label><Input value={editing.description} onChange={e => setEditing({ ...editing, description: e.target.value })} /></div></>}
            {groups.map(g => <div key={g} className="rounded-md border">
              <p className="px-3 pt-2 pb-1 text-xs font-semibold uppercase text-muted-foreground">{g}</p>
              <ul className="divide-y">{data.areas.filter(a => a.group === g).map(a => <li key={a.key} className="px-3 py-1.5 flex items-center gap-2">
                <span className="flex-1 text-sm">{a.label}{a.hint && <span className="block text-xs text-muted-foreground">{a.hint}</span>}</span>
                <select aria-label={`${a.label} in this bundle`} disabled={editing.builtIn} className="h-9 rounded-md border border-input bg-background px-2 text-sm" value={editing.areas[a.key] ?? ""} onChange={e => setEditing({ ...editing, areas: { ...editing.areas, [a.key]: e.target.value } })}>
                  <option value="">—</option>{a.levels.includes("view") && <option value="view">View</option>}{a.levels.includes("edit") && <option value="edit">Edit</option>}
                </select></li>)}</ul></div>)}
            {versions && versions.length > 0 && <details className="text-sm"><summary className="cursor-pointer font-medium">Versions ({versions.length})</summary>
              <ul className="mt-1 space-y-1">{versions.map(v => <li key={v.id} className="flex flex-wrap items-center gap-2"><span>Version {v.version} · {new Date(v.savedAt).toLocaleString("en-GB", { timeZone: "Asia/Kathmandu" })} · {v.savedBy} · {Object.keys(v.areas).length} pages</span>
                {Object.keys(BEFORE_SPLIT).filter(k => v.areas[k]).map(k => <span key={k} className="text-xs text-muted-foreground">{BEFORE_SPLIT[k]}: {LEVEL[v.areas[k]]} (before the stock split)</span>)}
                {editing.id != null && v.version !== versions[0].version && <button className="underline text-xs" onClick={() => withPreview(`Restore version ${v.version}`, `/auth/bundles/${editing.id}/restore`, "POST", { version: v.version })}>Restore</button>}</li>)}</ul></details>}
          </div>}
          <DialogFooter className="flex-wrap gap-2 sm:justify-between">
            {editing && !editing.builtIn && editing.id != null ? <Button variant="ghost" className="text-destructive" onClick={async () => { if (!confirm(`Delete "${editing.name}"?`)) return; try { await apiJson(`/auth/bundles/${editing.id}`, "DELETE"); setEditing(null); await load(); } catch (e) { fail(e); } }}>Delete</Button> : <span />}
            <div className="flex gap-2"><Button variant="outline" onClick={() => setEditing(null)}>Close</Button>
              {editing && !editing.builtIn && <Button disabled={!editing.name.trim()} onClick={saveBundle}>{editing.id == null ? "Make bundle" : "Review and save"}</Button>}</div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!preview} onOpenChange={o => !o && setPreview(null)}>
        <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{preview?.title}: what changes</DialogTitle></DialogHeader>
          {preview && <div className="space-y-3 text-sm">
            {preview.lines.length ? <ul className="list-disc pl-5 space-y-0.5">{preview.lines.map(l => <li key={l}>{l}</li>)}</ul> : <p className="text-muted-foreground">No role's access changes.{preview.reason ? ` ${preview.reason}` : ""}</p>}
            {preview.roleAccess && <div className="rounded-md border">
              <p className="px-3 pt-2 pb-1 font-semibold">{preview.roleAccess.label}: all access, before and after</p>
              <table className="w-full text-sm"><thead><tr className="text-xs text-muted-foreground text-left"><th className="px-3 py-1 font-medium">Area</th><th className="px-2 py-1 font-medium">Before</th><th className="px-3 py-1 font-medium">After</th></tr></thead>
                <tbody>{preview.roleAccess.areas.map(x => <tr key={x.area} className={`border-t ${x.before !== x.after ? "bg-amber-50 dark:bg-amber-950/30 font-medium" : ""}`}>
                  <td className="px-3 py-1">{x.label}</td><td className="px-2 py-1">{LEVEL[x.before]}</td><td className="px-3 py-1">{LEVEL[x.after]}{x.before !== x.after && <span className="sr-only"> (changed)</span>}</td></tr>)}
                  {!preview.roleAccess.areas.length && <tr><td colSpan={3} className="px-3 py-2 text-muted-foreground">No access before or after.</td></tr>}</tbody></table></div>}
            {preview.warnings.length > 0 && <div className="rounded-md border border-red-300 p-3 space-y-2">
              <p className="font-semibold">Separation of duties</p><ul className="list-disc pl-5">{preview.warnings.map(w => <li key={w}>{w}</li>)}</ul>
              <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={confirmSod} onChange={e => setConfirmSod(e.target.checked)} /> I understand; save anyway (written to the audit log).</label></div>}
          </div>}
          <DialogFooter><Button variant="outline" onClick={() => setPreview(null)}>Cancel</Button><Button disabled={busy || (!!preview?.warnings.length && !confirmSod)} onClick={runPreview}>{busy ? "Saving…" : "Save"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

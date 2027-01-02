// Users > Page access (owner, 2026-12-02; research: docs/research/access-bundles.md). Roles are given bundles of page
// permissions, like AWS managed policies: a role can do what any of its bundles allows. Built-in bundles follow the app
// (copy one to change it); the admin's own bundles keep every version. Each save first shows what changes for each role,
// and asks to confirm a separation-of-duty warning. Suggestions come from what each page's screens use.
// Build 11 (owner, 2026-12-20, with addendum 1): per page, one choice of three (No access, Read only, Choose what they can
// do) and the action boxes (Add, Change, Delete and the page's own); "Everything on this page" ticks every action one by
// one (an action added later is shown as new, never given by itself); a Preview tab says in words what a role or a bundle
// can do; the admin's own actions are listed as "Always the admin's" with the reason.
import { useState, useEffect, useMemo } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { apiJson } from "@/lib/expenseApi";
import { askConfirm, askText } from "@/components/ui/ask";
import { Why } from "@/components/ui/why";

type Area = { key: string; label: string; group: string; levels: ("view" | "edit")[]; hint?: string; actions: string[] };
type Acc = { view: boolean; edit: boolean; acts: string[] };
type Bundle = { id: number; name: string; description: string | null; builtIn: boolean; areas: Record<string, "view" | "edit">; actions: Record<string, string[]>;
  access: Record<string, Acc>; newSince: Record<string, string[]>; warnings: string[]; version: number; basedOn: string | null; basedOnChanged: boolean; roles: string[] };
type RoleInfo = { label: string; bundleIds: number[]; access: Record<string, Acc>; source: Record<string, string[]>; confined: string[] | null;
  recommendations: { area: string; level: "view" | "edit"; forArea: string; page: string; routes: string[]; label: string; forLabel: string }[]; warnings: string[];
  custom?: boolean; active?: boolean }; // Build 14: a role made in Users > Roles
type Locked = { what: string; why: string; pages: string[] };
type Data = { areas: Area[]; actions: Record<string, { label: string; description: string }>; bundles: Bundle[]; roles: Record<string, RoleInfo>; fixed: string[]; locked: Locked[]; perRole: number };
type RoleAccess = { role: string; label: string; areas: { area: string; label: string; before: string; after: string }[] };
type Preview = { title: string; lines: string[]; warnings: string[]; reason: string | null; roleAccess?: RoleAccess; run: (confirm: boolean) => Promise<unknown> };
type Choice = "none" | "read" | "choose";
const SELECT = "h-10 w-full rounded-md border border-input bg-background px-2 text-sm";
// Build 10: old versions keep the area names from before kitchen and drinks stock were split (a restore gives both departments)
const BEFORE_SPLIT: Record<string, string> = { inventory: "Inventory (view, stock counts, stock requests)", inventory_items: "Ingredients, waste and equipment: add and edit" };
const LEVEL: Record<string, string> = { edit: "Everyday work", view: "Read only" };
// actions worth a second look before giving them (the Preview marks them)
// the same list as SENSITIVE_ACTIONS in the API's lib/access.ts (the access list prints it; a test keeps the two equal)
const SENSITIVE = new Set(["delete", "approve", "see_costs", "override", "payroll_approve", "purchase_approve", "gl_reverse", "checkout_open_requests", "bill_correct", "vat_filing_void", "sulimha_bill_correct", "sulimha_journal", "payment_method_change", "reprint_direct", "reprint_approve"]);
const EVERYDAY = ["add", "change"];

// one page's actions in a bundle, from its stored level and actions (Edit = the page's Add and Change)
function grantOf(a: Area, level: string | undefined, extra: string[] | undefined): string[] {
  const out = new Set<string>();
  if (level === "edit") ["view", ...a.actions.filter(x => EVERYDAY.includes(x))].forEach(x => out.add(x));
  else if (level === "view") out.add("view");
  for (const x of extra ?? []) if (a.actions.includes(x)) out.add(x);
  if (out.size) out.add("view");
  return a.actions.filter(x => out.has(x));
}
const choiceOf = (list: string[]): Choice => (!list.length ? "none" : list.length === 1 && list[0] === "view" ? "read" : "choose");

export function PageAccess() {
  const { toast } = useToast();
  const [data, setData] = useState<Data | null>(null);
  const [view, setView] = useState<"roles" | "bundles" | "preview">("roles");
  const [role, setRole] = useState("supervisor");
  const [draftIds, setDraftIds] = useState<number[] | null>(null); // the role's bundles being changed
  const [addId, setAddId] = useState("");
  const [editing, setEditing] = useState<{ id: number | null; name: string; description: string; grants: Record<string, string[]>; builtIn: boolean; newSince: Record<string, string[]> } | null>(null);
  const [versions, setVersions] = useState<any[] | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [confirmSod, setConfirmSod] = useState(false);
  const [busy, setBusy] = useState(false);
  const [who, setWho] = useState("role:supervisor"); // the Preview tab: a role or a bundle
  const load = () => apiJson("/auth/access").then(setData).catch((e: any) => toast({ title: "Could not load page access", description: e?.error, variant: "destructive" }));
  useEffect(() => { load(); }, []);
  useEffect(() => { setDraftIds(null); setAddId(""); }, [role]);
  const groups = useMemo(() => data ? [...new Set(data.areas.map(a => a.group))] : [], [data]);
  if (!data) return <p className="text-sm text-muted-foreground py-6">Loading…</p>;
  const r = data.roles[role];
  const ids = draftIds ?? r.bundleIds;
  const bundle = (id: number) => data.bundles.find(b => b.id === id);
  const fail = (e: any) => toast({ title: "Not saved", description: e?.error, variant: "destructive" });
  const label = (x: string) => data.actions[x]?.label ?? x;
  // the same three words everywhere: No access, Read only, or the chosen actions
  const words = (a: Area, acts: string[]) => !acts.length ? "No access" : choiceOf(acts) === "read" ? "Read only"
    : acts.length === a.actions.length ? `Everything (${acts.filter(x => x !== "view").map(label).join(", ")})` : `Chosen: ${acts.filter(x => x !== "view").map(label).join(", ")}`;
  const lockedFor = (area: string) => data.locked.filter(l => l.pages.includes(area));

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
    withPreview(`Add ${label} (${level === "edit" ? "everyday work" : "read only"}) to ${r.label}`, `/auth/roles/${role}/add-area`, "POST", { area, level });
  const openBundle = async (b: Bundle | null) => {
    setVersions(null);
    const grants = b ? Object.fromEntries(data.areas.map(a => [a.key, grantOf(a, b.areas[a.key], b.actions?.[a.key])]).filter(([, l]) => l.length)) : {};
    setEditing(b ? { id: b.id, name: b.name, description: b.description ?? "", grants, builtIn: b.builtIn, newSince: b.newSince ?? {} } : { id: null, name: "", description: "", grants: {}, builtIn: false, newSince: {} });
    if (b && !b.builtIn) apiJson(`/auth/bundles/${b.id}/versions`).then(setVersions).catch(() => setVersions([]));
  };
  const copyBundle = async (b: Bundle) => {
    const name = await askText({ title: `Copy "${b.name}"`, body: "The copy is yours to change; the original stays as it is.", label: "Name of the copy", initial: `${b.name.replace(/ \(standard\)$/, "")} (our copy)`, confirm: "Make the copy" });
    if (!name?.trim()) return;
    try { const c = await apiJson("/auth/bundles", "POST", { name: name.trim(), copyFrom: b.id }); await load(); toast({ title: "Copy made", description: "Change it, then give it to the roles that need it." }); const nb = (await apiJson("/auth/access")).bundles.find((x: Bundle) => x.id === c.id); if (nb) openBundle(nb); }
    catch (e) { fail(e); }
  };
  const saveBundle = async () => {
    if (!editing) return;
    const grants = Object.fromEntries(Object.entries(editing.grants).filter(([, l]) => l.length));
    if (editing.id == null) {
      try { await apiJson("/auth/bundles", "POST", { name: editing.name, description: editing.description, grants }); toast({ title: "Bundle made", description: "Give it to a role on the Roles view." }); setEditing(null); await load(); }
      catch (e) { fail(e); }
      return;
    }
    withPreview(`Save "${editing.name}"`, `/auth/bundles/${editing.id}`, "PATCH", { name: editing.name, description: editing.description, grants });
  };
  const setGrant = (area: string, list: string[]) => editing && setEditing({ ...editing, grants: { ...editing.grants, [area]: list } });

  // one page in the bundle editor
  const areaRow = (a: Area) => {
    if (!editing) return null;
    const list = editing.grants[a.key] ?? [];
    const choice = choiceOf(list);
    const all = list.length === a.actions.length;
    const ro = editing.builtIn;
    const canRead = a.levels.includes("view");
    const choose = () => setGrant(a.key, list.length > 1 ? list : ["view", ...a.actions.filter(x => EVERYDAY.includes(x))]);
    const tick = (x: string, on: boolean) => setGrant(a.key, a.actions.filter(y => y === "view" || (y === x ? on : list.includes(y))));
    const fresh = (editing.newSince[a.key] ?? []).filter(x => !list.includes(x)); // the new ones not ticked yet
    const locked = lockedFor(a.key);
    const onlyView = a.actions.length === 1; // a page with nothing to choose beyond reading it
    const opts: [Choice, string][] = [["none", "No access"], ...(canRead ? [["read", "Read only"] as [Choice, string]] : []), ...(onlyView ? [] : [["choose", "Choose what they can do"] as [Choice, string]])];
    return <li key={a.key} className="px-3 py-2.5 space-y-2">
      <div className="text-sm font-medium">{a.label}{a.hint && <span className="block text-xs font-normal text-muted-foreground">{a.hint}</span>}</div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div role="radiogroup" aria-label={`${a.label}: access in this bundle`} className="grid w-full sm:w-auto sm:inline-flex rounded-md border overflow-hidden">
          {opts.map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={choice === k} disabled={ro}
            onClick={() => k === "none" ? setGrant(a.key, []) : k === "read" ? setGrant(a.key, ["view"]) : choose()}
            className={`min-h-10 px-3 text-sm text-left sm:text-center border-b last:border-b-0 sm:border-b-0 sm:border-r sm:last:border-r-0 ${choice === k ? "bg-primary text-primary-foreground" : "bg-background"} disabled:opacity-60`}>{l}</button>)}
        </div>
        {!onlyView && <label className="inline-flex min-h-10 items-center gap-2 text-sm">
          <input type="checkbox" className="size-4" disabled={ro} checked={all} onChange={e => setGrant(a.key, e.target.checked ? [...a.actions] : ["view", ...a.actions.filter(x => EVERYDAY.includes(x))])} />
          Everything on this page
        </label>}
      </div>
      {choice === "read" && <p className="text-sm text-muted-foreground">Can open and read this page, cannot change anything.</p>}
      {choice === "choose" && <div className="grid gap-1.5 sm:grid-cols-2">
        <label className="flex items-start gap-2 text-sm text-muted-foreground"><input type="checkbox" className="mt-0.5 size-4" checked disabled />
          <span>View<span className="block text-xs">Needed for every other box.</span></span></label>
        {a.actions.filter(x => x !== "view").map(x => <label key={x} className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5 size-4" disabled={ro} checked={list.includes(x)} onChange={e => tick(x, e.target.checked)} />
          <span>{label(x)}{SENSITIVE.has(x) && <Badge variant="outline" className="ml-1.5 text-[10px]">sensitive</Badge>}
            <span className="block text-xs text-muted-foreground">{data.actions[x]?.description}</span></span></label>)}
      </div>}
      {fresh.length > 0 && <p className="text-sm text-amber-700">New actions since you saved: {fresh.map(label).join(", ")}. Tick them if this bundle should have them.</p>}
      {locked.length > 0 && <p className="text-sm text-muted-foreground">Always the admin's here: {locked.map(l => l.what.split(",")[0]).join("; ")}.</p>}
    </li>;
  };

  // the Preview tab: what a role or a bundle can do, page by page
  const pv = who.startsWith("role:") ? { kind: "role" as const, info: data.roles[who.slice(5)] } : { kind: "bundle" as const, info: bundle(Number(who.slice(7))) };
  const pvAccess = pv.info?.access ?? {};
  const pvWarnings = pv.info?.warnings ?? [];

  return (
    <div className="space-y-4 mt-3">
      <p className="text-sm text-muted-foreground">Give each role one or more <strong>bundles</strong>. For each page a bundle says: no access, read only, or the actions chosen (add, change, delete and the page's own). A role can do what any of its bundles allows; the admin always has everything. Built-in bundles follow the app; make a copy to change one. Every change shows its effect first, applies on each user's next action and is written to the audit log.</p>
      <div className="flex flex-wrap gap-1.5" role="tablist">{([["roles", "Roles"], ["bundles", "Bundles"], ["preview", "Preview"]] as const).map(([v, l]) =>
        <button key={v} role="tab" aria-selected={view === v} onClick={() => setView(v)} className={`min-h-10 rounded-md border px-3 py-1.5 text-sm ${view === v ? "bg-primary text-primary-foreground border-primary" : "bg-background"}`}>{l}</button>)}</div>

      {view === "roles" && <div className="space-y-3">
        <div className="flex flex-wrap gap-1.5" aria-label="Role">{Object.entries(data.roles).map(([k, x]) =>
          <button key={k} onClick={() => setRole(k)} aria-pressed={role === k} className={`min-h-10 rounded-full border px-3 py-1.5 text-sm ${role === k ? "bg-foreground text-background" : "bg-background"} ${x.custom && x.active === false ? "opacity-60" : ""}`}>{x.label}{x.custom && <span className="ml-1 text-xs opacity-75">{x.active === false ? "(your role, off)" : "(your role)"}</span>}</button>)}</div>

        <Card><CardContent className="p-4 space-y-3">
          <p className="font-semibold">{r.label}: bundles</p>
          {r.custom && <p className="text-sm text-muted-foreground text-pretty">A role of your own (Users &gt; Roles): it has exactly what these bundles give, and never the admin's locked list.{r.active === false ? " It is switched off, so its logins cannot sign in." : ""}</p>}
          {r.confined && <p className="text-sm text-muted-foreground">{r.label} works only on its hotel screens (a fixed rule): other pages would not open for it even if a bundle gives them.</p>}
          <div className="flex flex-wrap gap-2">{ids.map(id => <span key={id} className="inline-flex items-center gap-1 rounded-full border px-3 py-1 text-sm">{bundle(id)?.name}{bundle(id)?.builtIn && <Badge variant="secondary" className="ml-1">built-in</Badge>}
            <button aria-label={`Take ${bundle(id)?.name} off ${r.label}`} className="ml-1 text-muted-foreground hover:text-foreground" onClick={() => setDraftIds(ids.filter(x => x !== id))}>✕</button></span>)}
            {!ids.length && <span className="text-sm text-amber-700">No bundle: {r.label} can open nothing but Settings.</span>}</div>
          <div className="grid grid-cols-[1fr_auto] gap-2 max-w-lg">
            <select aria-label="Bundle to add" className={SELECT} value={addId} onChange={e => setAddId(e.target.value)}>
              <option value="">Add a bundle…</option>{data.bundles.filter(b => !ids.includes(b.id)).map(b => <option key={b.id} value={b.id}>{b.name}{b.builtIn ? " (built-in)" : ""}</option>)}
            </select>
            <Button variant="outline" disabled={!addId || ids.length >= data.perRole} onClick={() => { setDraftIds([...ids, Number(addId)]); setAddId(""); }}>Add bundle</Button>
            <Why text={ids.length >= data.perRole ? `A role has at most ${data.perRole} bundles.` : !addId && "Choose a bundle first."} />
          </div>
          {draftIds && <div className="flex gap-2">
            <Button onClick={() => withPreview(`${r.label}'s bundles`, `/auth/roles/${role}/bundles`, "PUT", { bundleIds: draftIds })}>Review and save</Button>
            <Button variant="outline" onClick={() => setDraftIds(null)}>Undo</Button></div>}
        </CardContent></Card>

        {r.recommendations.length > 0 && <Card className="border-amber-300"><CardContent className="p-4 space-y-2">
          <p className="font-semibold">Suggested for {r.label}</p>
          <p className="text-sm text-muted-foreground">Screens {r.label} already has offer more with these (e.g. taking a payment, credit terms). Each screen works without them: the extra buttons stay hidden. Add one only if {r.label} should do that job.</p>
          <ul className="divide-y">{r.recommendations.map(x => <li key={`${x.area}-${x.level}-${x.forArea}`} className="py-2 flex flex-wrap items-center gap-2 text-sm">
            <span className="flex-1 min-w-[12rem]"><strong>{x.label}</strong> ({x.level === "edit" ? "everyday work" : "read only"}) <span className="text-muted-foreground">— unlocks more on {x.forLabel} ({x.page})</span></span>
            <Button size="sm" variant="outline" onClick={() => addRecommended(x.area, x.level, x.label)}>Add</Button></li>)}</ul>
        </CardContent></Card>}
        {r.warnings.length > 0 && <Card className="border-red-300"><CardContent className="p-4 space-y-1"><p className="font-semibold text-sm">Separation of duties</p>
          <ul className="list-disc pl-5 text-sm">{r.warnings.map(w => <li key={w}>{w}</li>)}</ul></CardContent></Card>}

        <Card><CardContent className="p-0">
          <p className="px-4 pt-3 pb-1 font-semibold">{r.label} can (from its bundles)</p>
          <ul className="divide-y text-sm">{groups.map(g => [
            <li key={g} className="bg-muted/30 px-4 py-1 text-xs font-semibold uppercase text-muted-foreground">{g}</li>,
            ...data.areas.filter(a => a.group === g).map(a => <li key={a.key} className="px-4 py-1.5 flex flex-wrap gap-x-3">
              <span className="flex-1 min-w-[12rem]">{a.label}</span>
              <span className={r.access[a.key]?.view ? "font-medium" : "text-muted-foreground"}>{words(a, r.access[a.key]?.acts ?? [])}</span>
              {(r.source[a.key] ?? []).length > 0 && <span className="basis-full text-xs text-muted-foreground">{r.source[a.key].join(", ")}</span>}</li>)])}</ul>
        </CardContent></Card>
      </div>}

      {view === "bundles" && <div className="space-y-3">
        <Button onClick={() => openBundle(null)}>New bundle</Button>
        <Card><CardContent className="p-0"><ul className="divide-y">{data.bundles.map(b => <li key={b.id} className="px-4 py-2.5 flex flex-wrap items-center gap-2">
          <div className="flex-1 min-w-[12rem]">
            <p className="font-medium">{b.name} {b.builtIn && <Badge variant="secondary">built-in</Badge>}</p>
            <p className="text-sm text-muted-foreground">{Object.keys(b.areas).length} page{Object.keys(b.areas).length === 1 ? "" : "s"} · {b.roles.length ? `given to ${b.roles.map(x => data.roles[x]?.label).join(", ")}` : "not given to any role"}{b.builtIn ? "" : ` · version ${b.version}`}</p>
            {b.basedOnChanged && <p className="text-sm text-amber-700">The built-in bundle it was copied from has changed since. Compare and update the copy if needed.</p>}
            {Object.keys(b.newSince ?? {}).length > 0 && <p className="text-sm text-amber-700">New actions since it was saved on {Object.keys(b.newSince).length} page{Object.keys(b.newSince).length === 1 ? "" : "s"}: open it to choose.</p>}
          </div>
          <Button size="sm" variant="outline" onClick={() => openBundle(b)}>{b.builtIn ? "View" : "Edit"}</Button>
          <Button size="sm" variant="outline" onClick={() => copyBundle(b)}>Make a copy</Button>
        </li>)}</ul></CardContent></Card>
      </div>}

      {view === "preview" && <div className="space-y-3">
        <div className="max-w-md space-y-1"><Label htmlFor="pv-who">Show what this can do</Label>
          <select id="pv-who" className={SELECT} value={who} onChange={e => setWho(e.target.value)}>
            <optgroup label="Roles (all their bundles)">{Object.entries(data.roles).map(([k, x]) => <option key={k} value={`role:${k}`}>{x.label}</option>)}</optgroup>
            <optgroup label="One bundle">{data.bundles.map(b => <option key={b.id} value={`bundle:${b.id}`}>{b.name}</option>)}</optgroup>
          </select></div>
        {pv.info && <>
          {(() => { const s = data.areas.flatMap(a => (pvAccess[a.key]?.acts ?? []).filter(x => SENSITIVE.has(x)).map(x => `${label(x)} on ${a.label}`));
            return <Card className={s.length ? "border-amber-300" : ""}><CardContent className="p-4 space-y-1">
              <p className="font-semibold text-sm">Sensitive actions</p>
              {s.length ? <ul className="list-disc pl-5 text-sm">{s.map(x => <li key={x}>{x}</li>)}</ul> : <p className="text-sm text-muted-foreground">None: no delete, approve, cost figures or override.</p>}
            </CardContent></Card>; })()}
          {pvWarnings.length > 0 && <Card className="border-red-300"><CardContent className="p-4 space-y-1"><p className="font-semibold text-sm">Separation of duties</p>
            <ul className="list-disc pl-5 text-sm">{pvWarnings.map(w => <li key={w}>{w}</li>)}</ul></CardContent></Card>}
          <Card><CardContent className="p-0"><ul className="divide-y text-sm">{groups.map(g => {
            const rows = data.areas.filter(a => a.group === g && (pvAccess[a.key]?.acts ?? []).length);
            return rows.length ? [<li key={g} className="bg-muted/30 px-4 py-1 text-xs font-semibold uppercase text-muted-foreground">{g}</li>,
              ...rows.map(a => <li key={a.key} className="px-4 py-1.5 flex flex-wrap gap-x-3"><span className="flex-1 min-w-[12rem]">{a.label}</span><span className="font-medium">{words(a, pvAccess[a.key].acts)}</span></li>)] : [];
          })}
            {!data.areas.some(a => (pvAccess[a.key]?.acts ?? []).length) && <li className="px-4 py-3 text-muted-foreground">No access to any page.</li>}</ul></CardContent></Card>
          {pv.kind === "role" && (pv.info as RoleInfo).confined && <p className="text-sm text-muted-foreground">Works only on its hotel screens (a fixed rule): any other page above would not open.</p>}
        </>}
      </div>}

      <Card><CardContent className="p-4 space-y-2">
        <p className="font-semibold text-sm">Always the admin's</p>
        <p className="text-sm text-muted-foreground">These are never in a bundle, whatever is ticked. A few are the accountant's too, as each reason says; no bundle changes that.</p>
        <ul className="space-y-1.5 text-sm">{data.locked.map(l => <li key={l.what}><span className="font-medium">{l.what}.</span> <span className="text-muted-foreground">{l.why}</span></li>)}</ul>
        <p className="font-semibold text-sm pt-2">Also fixed in the app</p>
        <ul className="list-disc pl-5 text-sm text-muted-foreground space-y-0.5">{data.fixed.map(f => <li key={f}>{f}</li>)}</ul>
      </CardContent></Card>

      <Dialog open={!!editing} onOpenChange={o => !o && setEditing(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader><DialogTitle>{editing?.id == null ? "New bundle" : editing.builtIn ? editing.name : `Edit ${editing.name}`}</DialogTitle></DialogHeader>
          {editing && <div className="space-y-3 min-w-0">
            {editing.builtIn ? <p className="text-sm text-muted-foreground">Built in: it follows the app and cannot be changed. Make a copy to change it.</p> : <>
              <div className="space-y-1"><Label>Name *</Label><Input value={editing.name} onChange={e => setEditing({ ...editing, name: e.target.value })} placeholder="e.g. Cashier, Night reception, Bookkeeping" /></div>
              <div className="space-y-1"><Label>What it is for</Label><Input value={editing.description} onChange={e => setEditing({ ...editing, description: e.target.value })} /></div></>}
            {groups.map(g => <div key={g} className="rounded-md border">
              <p className="px-3 pt-2 pb-1 text-xs font-semibold uppercase text-muted-foreground">{g}</p>
              <ul className="divide-y">{data.areas.filter(a => a.group === g).map(areaRow)}</ul></div>)}
            {versions && versions.length > 0 && <details className="text-sm"><summary className="cursor-pointer font-medium">Versions ({versions.length})</summary>
              <ul className="mt-1 space-y-1">{versions.map(v => <li key={v.id} className="flex flex-wrap items-center gap-2"><span>Version {v.version} · {new Date(v.savedAt).toLocaleString("en-GB", { timeZone: "Asia/Kathmandu" })} · {v.savedBy} · {Object.keys(v.areas).length} pages{v.actions == null ? " (before actions)" : ""}</span>
                {Object.keys(BEFORE_SPLIT).filter(k => v.areas[k]).map(k => <span key={k} className="text-xs text-muted-foreground">{BEFORE_SPLIT[k]}: {LEVEL[v.areas[k]]} (before the stock split)</span>)}
                {editing.id != null && v.version !== versions[0].version && <button className="underline text-xs" onClick={() => withPreview(`Restore version ${v.version}`, `/auth/bundles/${editing.id}/restore`, "POST", { version: v.version })}>Restore</button>}</li>)}</ul></details>}
          </div>}
          <DialogFooter className="flex-wrap gap-2 sm:justify-between">
            {editing && !editing.builtIn && editing.id != null ? <Button variant="ghost" className="text-destructive" onClick={async () => { if (!(await askConfirm({ title: `Delete "${editing.name}"?`, body: "The bundle is removed from every role that has it.", confirm: "Delete bundle", cancel: "Keep bundle", danger: true, undoable: false }))) return; try { await apiJson(`/auth/bundles/${editing.id}`, "DELETE"); setEditing(null); await load(); } catch (e) { fail(e); } }}>Delete</Button> : <span />}
            <div className="flex gap-2">
              {editing?.builtIn && <Button variant="outline" onClick={() => { const b = bundle(editing.id!); setEditing(null); if (b) copyBundle(b); }}>Make a copy</Button>}
              <Button variant="outline" onClick={() => setEditing(null)}>Close</Button>
              {editing && !editing.builtIn && <Button disabled={!editing.name.trim()} onClick={saveBundle}>{editing.id == null ? "Make bundle" : "Review and save"}</Button>}</div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!preview} onOpenChange={o => !o && setPreview(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader><DialogTitle>{preview?.title}: what changes</DialogTitle></DialogHeader>
          {preview && <div className="space-y-3 text-sm">
            {preview.lines.length ? <ul className="list-disc pl-5 space-y-0.5">{preview.lines.map(l => <li key={l}>{plain(l)}</li>)}</ul> : <p className="text-muted-foreground">No role's access changes.{preview.reason ? ` ${preview.reason}` : ""}</p>}
            {preview.roleAccess && <div className="rounded-md border">
              <p className="px-3 pt-2 pb-1 font-semibold">{preview.roleAccess.label}: all access, before and after</p>
              <table className="w-full text-sm"><thead><tr className="text-xs text-muted-foreground text-left"><th className="px-3 py-1 font-medium">Page</th><th className="px-2 py-1 font-medium">Before</th><th className="px-3 py-1 font-medium">After</th></tr></thead>
                <tbody>{preview.roleAccess.areas.map(x => <tr key={x.area} className={`border-t ${x.before !== x.after ? "bg-amber-50 font-medium" : ""}`}>
                  <td className="px-3 py-1">{x.label}</td><td className="px-2 py-1">{plainLevel(x.before)}</td><td className="px-3 py-1">{plainLevel(x.after)}{x.before !== x.after && <span className="sr-only"> (changed)</span>}</td></tr>)}
                  {!preview.roleAccess.areas.length && <tr><td colSpan={3} className="px-3 py-2 text-muted-foreground">No access before or after.</td></tr>}</tbody></table></div>}
            {preview.warnings.length > 0 && <div className="rounded-md border border-red-300 p-3 space-y-2">
              <p className="font-semibold">Separation of duties</p><ul className="list-disc pl-5">{preview.warnings.map(w => <li key={w}>{w}</li>)}</ul>
              <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={confirmSod} onChange={e => setConfirmSod(e.target.checked)} /> I understand; save anyway (written to the audit log).</label></div>}
          </div>}
          <DialogFooter><Button variant="outline" onClick={() => setPreview(null)}>Cancel</Button><Button disabled={busy || (!!preview?.warnings.length && !confirmSod)} onClick={runPreview}>{busy ? "Saving…" : "Save access"}</Button>
            <Why text={!busy && !!preview?.warnings.length && !confirmSod && "Tick \"I understand\" first."} /></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// the server's change words ("none", "view", "edit + delete") in the screen's words
const LEVEL_WORD: Record<string, string> = { none: "No access", view: "Read only", edit: "Everyday work" };
function plainLevel(w: string) {
  const [base, ...extra] = w.split(" + ");
  const b = LEVEL_WORD[base] ?? base;
  return extra.length ? `${base === "none" ? "Chosen" : b}: ${extra.map(x => x.replace(/_/g, " ")).join(", ")}` : b;
}
function plain(line: string) {
  const LV = "(?:none|view|edit)(?: \\+ [a-z_]+)*";
  const m = new RegExp(`^(.*) (${LV}) → (${LV})$`).exec(line);
  if (!m) return line;
  const [, head, before, after] = m;
  return `${head}: ${plainLevel(before)} → ${plainLevel(after)}`;
}

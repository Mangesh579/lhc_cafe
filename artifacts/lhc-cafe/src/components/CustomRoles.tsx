// Users > Roles (Build 14, Part B of the Build 13 brief; migration 066): roles with the café's own names. A role of your
// own has exactly what its bundles give (set in Page access) and never the admin's locked list. Its name is 2 to 40
// characters, unique, and not a built-in role's name. Switched off, its logins cannot sign in; it is deleted only when no
// login has it. Every change is in Users > Activity.
import { useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { Plus, Edit2, Trash2, Printer, Download } from "lucide-react";
import { PageHelp } from "@/components/ui/page-help";

const API_BASE = import.meta.env.VITE_API_BASE ?? "";
const api = (path: string, method = "GET", body?: object) =>
  fetch(`${API_BASE}/api${path}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` }, body: body ? JSON.stringify(body) : undefined })
    .then(async r => { const d = await r.json().catch(() => ({})); return r.ok ? d : Promise.reject({ status: r.status, ...d }); });

export type CustomRole = { id: number; key: string; name: string; description: string | null; active: boolean; basedOn: string | null; basedOnLabel: string | null;
  users: number; bundles: { id: number; name: string }[]; warnings: string[] };
type BuiltIn = { key: string; name: string; users: number; bundles: { id: number; name: string }[]; confined: boolean };
const NAME_MAX = 40, DESC_MAX = 300;

export function CustomRoles({ onOpenAccess }: { onOpenAccess: () => void }) {
  const [data, setData] = useState<{ roles: CustomRole[]; builtIn: BuiltIn[] } | null>(null);
  const [edit, setEdit] = useState<{ role?: CustomRole } | null>(null);
  const [del, setDel] = useState<CustomRole | null>(null);
  const { toast } = useToast();
  const load = () => api("/auth/roles").then(setData).catch((e: any) => toast({ title: e?.error ?? "Could not load the roles", variant: "destructive" }));
  useEffect(() => { load(); }, []);

  const toggle = async (r: CustomRole, active: boolean) => {
    try { await api(`/auth/roles/${r.id}`, "PATCH", { active }); toast({ title: active ? `"${r.name}" is switched on` : `"${r.name}" is switched off`, description: active ? undefined : r.users ? `${r.users} login${r.users === 1 ? "" : "s"} cannot sign in while it is off.` : undefined }); load(); }
    catch (e: any) { toast({ title: e?.error ?? "Could not change the role", variant: "destructive" }); }
  };
  const remove = async () => {
    if (!del) return;
    try { await api(`/auth/roles/${del.id}`, "DELETE"); toast({ title: `"${del.name}" deleted` }); setDel(null); load(); }
    catch (e: any) { toast({ title: e?.error ?? "Could not delete the role", variant: "destructive" }); setDel(null); }
  };

  // Build 15: the access list of every login (printable A4 page or CSV); each print or download is in Users > Activity
  const accessList = async (format: "csv" | "print") => {
    const w = format === "print" ? window.open("", "_blank") : null; // opened in the click, so no pop-up blocker stops it
    try {
      const r = await fetch(`${API_BASE}/api/auth/access-list${format === "print" ? "?format=print" : ""}`, { headers: { Authorization: `Bearer ${localStorage.getItem("lhc_token")}` } });
      if (!r.ok) throw await r.json().catch(() => ({}));
      if (w) { w.document.open(); w.document.write(await r.text()); w.document.close(); w.focus(); setTimeout(() => w.print(), 300); return; }
      const name = /filename="([^"]+)"/.exec(r.headers.get("Content-Disposition") ?? "")?.[1] ?? "access-list.csv";
      const url = URL.createObjectURL(await r.blob()), a = document.createElement("a");
      a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e: any) { w?.close(); toast({ title: e?.error ?? "The access list could not be made", variant: "destructive" }); }
  };

  if (!data) return <p className="text-sm text-muted-foreground p-4">Loading…</p>;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1"><p className="text-sm text-muted-foreground max-w-prose text-pretty">Roles with your own names, such as "Cashier" or "Night manager". A role of your own can do exactly what its bundles give (Page access), and never what is always the admin's.</p>
        <PageHelp><p>Make a role for a job (New role), give it bundles of pages on Page access, then give logins the role on the Users tab. A role switched off stops its logins at once; a role can be deleted only when no login has it. Print access list shows who can do what.</p></PageHelp></div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => accessList("print")} className="gap-2"><Printer className="w-4 h-4" /> Print access list</Button>
          <Button variant="outline" onClick={() => accessList("csv")} className="gap-2" aria-label="Download the access list as CSV"><Download className="w-4 h-4" /> CSV</Button>
          <Button onClick={() => setEdit({})} className="gap-2"><Plus className="w-4 h-4" /> New role</Button>
        </div>
      </div>

      {data.roles.length === 0 && <Card><CardContent className="p-6 text-sm text-muted-foreground text-center text-pretty">No roles of your own yet. Make one from nothing, or start from a built-in role and change its bundles.</CardContent></Card>}
      {data.roles.map(r => (
        <Card key={r.id} className={r.active ? "" : "bg-muted/40"}>
          <CardContent className="p-4 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-semibold text-balance">{r.name}</p>
              {!r.active && <Badge variant="outline">Switched off</Badge>}
              <span className="text-xs text-muted-foreground tabular-nums">{r.users} login{r.users === 1 ? "" : "s"}</span>
              <div className="ml-auto flex items-center gap-1">
                <Label htmlFor={`role-on-${r.id}`} className="text-xs text-muted-foreground mr-1">{r.active ? "On" : "Off"}</Label>
                <Switch id={`role-on-${r.id}`} checked={r.active} onCheckedChange={v => toggle(r, v)} aria-label={`${r.name}: switched ${r.active ? "on" : "off"}`} />
                <Button variant="ghost" size="icon" aria-label={`Rename or describe ${r.name}`} onClick={() => setEdit({ role: r })}><Edit2 className="w-4 h-4 text-muted-foreground" /></Button>
                <Button variant="ghost" size="icon" aria-label={`Delete ${r.name}`} onClick={() => setDel(r)}><Trash2 className="w-4 h-4 text-destructive" /></Button>
              </div>
            </div>
            {r.description && <p className="text-sm text-pretty">{r.description}</p>}
            <p className="text-sm text-muted-foreground text-pretty">
              {r.bundles.length ? `Bundles: ${r.bundles.map(b => b.name).join(", ")}` : "No bundle yet: this role opens no page."}
              {r.basedOnLabel ? ` · started as a copy of ${r.basedOnLabel}` : ""}
            </p>
            {r.warnings.map(w => <p key={w} className="text-xs text-amber-800 text-pretty">Separation of duties: {w}</p>)}
            <Button variant="outline" size="sm" onClick={onOpenAccess}>Change its bundles in Page access</Button>
          </CardContent>
        </Card>
      ))}

      <Card><CardContent className="p-4 space-y-2">
        <p className="font-semibold">Built-in roles</p>
        <p className="text-sm text-muted-foreground text-pretty">These come with the app and cannot be renamed or deleted. The admin and the IRD officer are not listed: their access is fixed.</p>
        <ul className="text-sm divide-y">{data.builtIn.map(b => <li key={b.key} className="py-1.5 flex flex-wrap gap-x-3"><span className="font-medium">{b.name}</span><span className="text-xs text-muted-foreground tabular-nums self-center">{b.users} login{b.users === 1 ? "" : "s"}{b.confined ? " · hotel screens only" : ""}</span></li>)}</ul>
      </CardContent></Card>

      {edit && <RoleDialog role={edit.role} builtIn={data.builtIn} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />}
      <Dialog open={!!del} onOpenChange={o => !o && setDel(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>Delete "{del?.name}"?</DialogTitle>
            <DialogDescription className="text-pretty">{del?.users ? `${del.users} login${del.users === 1 ? " has" : "s have"} this role. Give ${del.users === 1 ? "it" : "them"} another role first, or switch the role off instead.` : "Its bundles stay; they are only taken off this role."}</DialogDescription></DialogHeader>
          <DialogFooter><Button variant="outline" onClick={() => setDel(null)}>Cancel</Button><Button variant="destructive" onClick={remove} disabled={!!del?.users}>Delete role</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function RoleDialog({ role, builtIn, onClose, onSaved }: { role?: CustomRole; builtIn: BuiltIn[]; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(role?.name ?? "");
  const [description, setDescription] = useState(role?.description ?? "");
  const [copyFrom, setCopyFrom] = useState("");
  const [warnings, setWarnings] = useState<string[] | null>(null);
  const [saving, setSaving] = useState(false);
  const { toast } = useToast();
  const clean = name.trim().replace(/\s+/g, " ");

  const save = async (confirmWarnings = false) => {
    setSaving(true);
    try {
      if (role) {
        await api(`/auth/roles/${role.id}`, "PATCH", { name: clean, description });
        toast({ title: `"${clean}" saved` });
      } else {
        const r = await api("/auth/roles", "POST", { name: clean, description, ...(copyFrom ? { copyFrom } : {}), confirmWarnings });
        toast({ title: `"${r.name}" made`, description: r.note ?? (copyFrom ? "It has the same bundles. Change them in Page access." : "Give it bundles in Page access, then give it to a login.") });
      }
      onSaved();
    } catch (e: any) {
      if (e?.status === 409 && e.warnings?.length) setWarnings(e.warnings);
      else toast({ title: e?.error ?? "Could not save the role", variant: "destructive" });
    } finally { setSaving(false); }
  };

  return (
    <Dialog open onOpenChange={o => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{role ? `Change "${role.name}"` : "New role"}</DialogTitle></DialogHeader>
        <div className="space-y-4 py-2 min-w-0">
          <div className="space-y-1">
            <Label htmlFor="role-name">Name *</Label>
            <Input id="role-name" value={name} maxLength={NAME_MAX} onChange={e => { setName(e.target.value); setWarnings(null); }} placeholder="Cashier" aria-describedby="role-name-help" />
            <p id="role-name-help" className="text-xs text-muted-foreground">2 to {NAME_MAX} characters, not the name of a built-in role.</p>
          </div>
          <div className="space-y-1">
            <Label htmlFor="role-desc">What it is for (optional)</Label>
            <Textarea id="role-desc" value={description} maxLength={DESC_MAX} rows={2} onChange={e => setDescription(e.target.value)} placeholder="Takes payments at the counter on the evening shift" />
          </div>
          {!role && <div className="space-y-1">
            <Label htmlFor="role-from">Start from</Label>
            <select id="role-from" value={copyFrom} onChange={e => { setCopyFrom(e.target.value); setWarnings(null); }} className="w-full min-h-10 rounded-md border bg-background px-3 text-sm">
              <option value="">Nothing (no page until you give it bundles)</option>
              {builtIn.map(b => <option key={b.key} value={b.key}>A copy of {b.name}'s bundles</option>)}
            </select>
            {builtIn.find(b => b.key === copyFrom)?.confined && <p className="text-sm text-muted-foreground text-pretty">This role works only on hotel screens; the copy is not kept to them and opens every page its bundles give.</p>}
          </div>}
          {warnings && <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-3 space-y-1 text-sm text-amber-900">
            <p className="font-medium">Separation of duties</p>
            {warnings.map(w => <p key={w} className="text-pretty">{w}</p>)}
          </div>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          {warnings ? <Button onClick={() => save(true)} disabled={saving}>Make it anyway</Button>
            : <Button onClick={() => save()} disabled={saving || clean.length < 2}>{role ? "Save" : "Make the role"}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

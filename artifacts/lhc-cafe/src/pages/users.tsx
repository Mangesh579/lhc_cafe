import { nepalWall } from "@/lib/bsDate";
import { useState, useEffect } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue, SelectGroup, SelectLabel, SelectSeparator } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { Plus, Edit2, Trash2, UserCheck, UserX, KeyRound, Ban, RotateCcw } from "lucide-react";
import { askConfirm } from "@/components/ui/ask";
import { format } from "date-fns";
import { useAuth } from "@/contexts/auth";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageAccess } from "@/components/PageAccess";
import { ActivityLog } from "@/components/ActivityLog";
import { CustomRoles, type CustomRole } from "@/components/CustomRoles";

const API_BASE = import.meta.env.VITE_API_BASE ?? "";
const APIJSON = (path: string, method = "GET", body?: object) =>
  fetch(`${API_BASE}/api${path}`, {
    method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` }, body: body ? JSON.stringify(body) : undefined }).then(r => r.ok ? r.json() : r.json().then((d: any) => Promise.reject(d)));

function UserDialog({ user, open, onClose, onSaved, customRoles }: { user?: any; open: boolean; onClose: () => void; onSaved: () => void; customRoles: CustomRole[] }) {
  const [username, setUsername] = useState(user?.username ?? "");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState(user?.role ?? "staff");
  const [expiresOn, setExpiresOn] = useState<string>(user?.expiresOn ?? ""); // Build 5 Part D: an IRD login's last day
  const [loading, setLoading] = useState(false);
  const { toast } = useToast();

  useEffect(() => {
    if (open) { setUsername(user?.username ?? ""); setPassword(""); setRole(user?.role ?? "staff"); setExpiresOn(user?.expiresOn ?? ""); }
  }, [open, user]);

  const handleSave = async () => {
    if (!username) { toast({ title: "Username required", variant: "destructive" }); return; }
    if (!user && !password) { toast({ title: "Password required for new user", variant: "destructive" }); return; }
    setLoading(true);
    try {
      if (user) {
        await APIJSON(`/auth/users/${user.id}`, "PATCH", { username, role, ...(role === "ird" ? { expiresOn } : {}) });
      } else {
        await APIJSON(`/auth/users`, "POST", { username, password, role, ...(role === "ird" ? { expiresOn } : {}) });
      }
      toast({ title: user ? "User updated" : "User created" }); onSaved(); onClose();
    } catch (err: any) { toast({ title: "Error", description: err?.error ?? "Failed to save", variant: "destructive" }); }
    finally { setLoading(false); }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader><DialogTitle>{user ? "Edit User" : "Add User"}</DialogTitle></DialogHeader>
        <div className="space-y-4 py-4 min-w-0">{/* Build 7: min-w-0 lets the dialog's grid shrink to a 360 px phone */}
          <div className="space-y-1"><Label>Username *</Label><Input value={username} onChange={e => setUsername(e.target.value)} placeholder="staff_username" /></div>
          {!user && <div className="space-y-1"><Label>Password *</Label><Input type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="Minimum 8 characters" /></div>}
          <div className="space-y-1">
            <Label htmlFor="user-role">Role</Label>
            <Select value={role} onValueChange={setRole}>
              <SelectTrigger id="user-role" aria-describedby={role === "ird" ? "ird-role-help" : undefined}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="staff">Staff</SelectItem>
                <SelectItem value="head_chef">Head Chef</SelectItem>
                <SelectItem value="head_barista">Head Barista</SelectItem>
                <SelectItem value="accountant">Accountant</SelectItem>
                <SelectItem value="reception">Reception (Sulimha Durbar, Hotel page only)</SelectItem>
                <SelectItem value="housekeeping">Housekeeping (Hotel cleaning screen only)</SelectItem>
                <SelectItem value="supervisor">Supervisor</SelectItem>
                <SelectItem value="admin">Admin</SelectItem>
                <SelectItem value="ird">IRD officer (read only)</SelectItem>
                {/* Build 14: the admin's own roles (Users > Roles); a switched-off one only for the login that already has it */}
                {customRoles.some(c => c.active || c.key === user?.role) && <><SelectSeparator /><SelectGroup><SelectLabel>Your roles</SelectLabel>
                  {customRoles.filter(c => c.active || c.key === user?.role).map(c => <SelectItem key={c.key} value={c.key} disabled={!c.active}>{c.name} (your role{c.active ? "" : ", switched off"})</SelectItem>)}
                </SelectGroup></>}
              </SelectContent>
            </Select>
            {role === "ird" && <p id="ird-role-help" className="text-xs text-muted-foreground text-pretty">Read only: Sulimha's registers, its audit trail, the Data export and Help. The officer cannot issue, change, print or void anything.</p>}
          </div>
          {role === "ird" && <div className="space-y-1">
            <Label htmlFor="ird-last-day">Last day (optional)</Label>
            <Input id="ird-last-day" type="date" value={expiresOn} onChange={e => setExpiresOn(e.target.value)} />
            <p className="text-sm text-muted-foreground text-pretty">After this day (Nepal time) the sign-in is refused. Leave it empty for no end.</p>
          </div>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={handleSave} disabled={loading}>{loading ? "Saving..." : user ? "Save user" : "Add user"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ResetPasswordDialog({ user, open, onClose }: { user: any; open: boolean; onClose: () => void }) {
  const [newPassword, setNewPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const { toast } = useToast();

  const handleReset = async () => {
    if (!newPassword || newPassword.length < 8) { toast({ title: "The password needs at least 8 characters", variant: "destructive" }); return; }
    setLoading(true);
    try {
      const r = await fetch(`${import.meta.env.VITE_API_BASE ?? ""}/api/auth/users/${user.id}/reset-password`, {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` },
        body: JSON.stringify({ newPassword })
      });
      if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d?.error ?? "Failed"); }
      toast({ title: "Password reset successfully" }); setNewPassword(""); onClose();
    } catch { toast({ title: "Failed to reset password", variant: "destructive" }); }
    finally { setLoading(false); }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader><DialogTitle>Reset Password — {user?.username}</DialogTitle></DialogHeader>
        <div className="space-y-4 py-4">
          <div className="space-y-1"><Label>New Password *</Label><Input type="password" value={newPassword} onChange={e => setNewPassword(e.target.value)} placeholder="New password..." /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={handleReset} disabled={loading}>Reset Password</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function Users() {
  const [tab, setTab] = useState("users"); // page access (owner, 2026-12-02): the grid is a tab of Users
  const [users, setUsers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [userDialog, setUserDialog] = useState<{ open: boolean; user?: any }>({ open: false });
  const [resetDialog, setResetDialog] = useState<{ open: boolean; user?: any }>({ open: false });
  const [deleteUser, setDeleteUser] = useState<any>(null);
  const [customRoles, setCustomRoles] = useState<CustomRole[]>([]); // Build 14
  const { user: currentUser } = useAuth();
  const { toast } = useToast();

  const loadUsers = async () => {
    setLoading(true);
    try { const d = await APIJSON("/auth/users"); setUsers(Array.isArray(d) ? d : []); APIJSON("/auth/roles").then(r => setCustomRoles(r.roles ?? [])).catch(() => setCustomRoles([])); }
    catch { toast({ title: "Failed to load users", variant: "destructive" }); }
    finally { setLoading(false); }
  };

  useEffect(() => { loadUsers(); }, []);

  const handleDelete = async () => {
    if (!deleteUser) return;
    if (deleteUser.id === currentUser?.id) { toast({ title: "Cannot delete your own account", variant: "destructive" }); setDeleteUser(null); return; }
    try {
      const r = await fetch(`${import.meta.env.VITE_API_BASE ?? ""}/api/auth/users/${deleteUser.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${localStorage.getItem("lhc_token")}` } });
      // audit 2026-11-29: a refusal (the last admin) used to show "User deleted"; a login with attendance history is disabled
      const d = r.status === 204 ? null : await r.json().catch(() => null);
      if (!r.ok) { toast({ title: d?.error ?? "Failed to delete user", variant: "destructive" }); setDeleteUser(null); return; }
      toast({ title: d?.disabled ? "User disabled" : "User deleted", description: d?.message }); setDeleteUser(null); await loadUsers();
    } catch { toast({ title: "Failed to delete user", variant: "destructive" }); }
  };

  // user-disable (owner, 2026-12-26; migration 078): Disable keeps the login and its history; it cannot sign in until Enable
  const setDisabled = async (u: any, off: boolean) => {
    if (off && !(await askConfirm({ title: `Disable ${u.username}?`, body: `${u.username} cannot sign in, and is signed out on every device at the next tap. Their role, password and history stay. You can enable the login again at any time.`, confirm: `Disable ${u.username}` }))) return;
    try {
      await APIJSON(`/auth/users/${u.id}/${off ? "disable" : "enable"}`, "POST");
      toast({ title: off ? `${u.username} is disabled` : `${u.username} is enabled`, description: off ? "They cannot sign in until you enable the login." : "They can sign in again with their password." });
      await loadUsers();
    } catch (e: any) { toast({ title: e?.error ?? (off ? "Could not disable the login" : "Could not enable the login"), variant: "destructive" }); }
  };

  return (
    <div className="p-4 md:p-6 max-w-4xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-serif font-bold">User Management</h1>
        {tab === "users" && <Button onClick={() => setUserDialog({ open: true })} className="gap-2"><Plus className="w-4 h-4" /> Add User</Button>}
      </div>
      <Tabs value={tab} onValueChange={setTab}><TabsList><TabsTrigger value="users">Users</TabsTrigger><TabsTrigger value="roles">Roles</TabsTrigger><TabsTrigger value="access">Page access</TabsTrigger><TabsTrigger value="activity">Activity</TabsTrigger></TabsList></Tabs>
      {tab === "activity" ? <ActivityLog /> : tab === "access" ? <PageAccess /> : tab === "roles" ? <CustomRoles onOpenAccess={() => setTab("access")} /> : <>
      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-muted/50 text-muted-foreground uppercase tracking-wider text-xs">
              <tr>
                <th className="px-5 py-3">Username</th>
                <th className="px-5 py-3">Role</th>
                <th className="px-5 py-3">Created</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {loading ? (
                <tr><td colSpan={4} className="px-5 py-8 text-center text-muted-foreground">Loading...</td></tr>
              ) : users.map(user => (
                <tr key={user.id} className={`hover:bg-muted/20 ${user.id === currentUser?.id ? "bg-primary/5" : ""}`}>
                  <td className="px-5 py-3 font-medium">
                    {user.username}
                    {user.id === currentUser?.id && <span className="ml-2 text-xs text-muted-foreground">(you)</span>}
                    {user.disabledAt && <span className="block mt-1 text-sm font-normal text-destructive">Disabled{user.disabledBy ? ` by ${user.disabledBy}` : ""} on {format(nepalWall(user.disabledAt), "MMM d, yyyy")}: cannot sign in</span>}
                  </td>
                  <td className="px-5 py-3">
                    <Badge variant={user.role === "admin" ? "default" : user.role === "supervisor" ? "outline" : "secondary"} className="gap-1">
                      {user.role === "admin" ? <UserCheck className="w-3 h-3" /> : <UserX className="w-3 h-3" />}
                      {user.role === "ird" ? "IRD officer" : user.customRole ? user.roleLabel : user.role}
                    </Badge>
                    {user.customRole && <span className={`block mt-1 text-xs ${user.roleActive ? "text-muted-foreground" : "text-red-700"}`}>{user.roleActive ? "Your role" : "Your role, switched off: cannot sign in"}</span>}
                    {user.role === "ird" && <span className={`block mt-1 text-xs tabular-nums ${user.expiresOn && user.expiresOn < new Date(Date.now() + 345 * 60000).toISOString().slice(0, 10) ? "text-red-700" : "text-muted-foreground"}`}>
                      {user.expiresOn ? `${user.expiresOn < new Date(Date.now() + 345 * 60000).toISOString().slice(0, 10) ? "Expired" : "Last day"} ${user.expiresOn}` : "No last day"}</span>}
                  </td>
                  <td className="px-5 py-3 text-muted-foreground">{user.createdAt ? format(nepalWall(user.createdAt), 'MMM d, yyyy') : "—"}</td>
                  <td className="px-5 py-3 text-right">
                    <div className="flex justify-end gap-1">
                      <Button variant="outline" size="sm" className="gap-1" onClick={() => setResetDialog({ open: true, user })}>
                        <KeyRound className="w-3 h-3" /> Reset password
                      </Button>
                      {user.role !== "disabled" && user.id !== currentUser?.id && (user.disabledAt
                        ? <Button variant="outline" size="sm" className="gap-1" onClick={() => setDisabled(user, false)}><RotateCcw className="w-3 h-3" aria-hidden="true" /> Enable</Button>
                        : <Button variant="outline" size="sm" className="gap-1" onClick={() => setDisabled(user, true)}><Ban className="w-3 h-3" aria-hidden="true" /> Disable</Button>)}
                      <Button aria-label={`Edit ${user.username}`} title={`Edit ${user.username}`} variant="ghost" size="icon" onClick={() => setUserDialog({ open: true, user })}><Edit2 className="w-4 h-4 text-muted-foreground" /></Button>
                      {user.id !== currentUser?.id && <Button aria-label={`Delete ${user.username}`} title={`Delete ${user.username}`} variant="ghost" size="icon" onClick={() => setDeleteUser(user)}><Trash2 className="w-4 h-4 text-destructive" /></Button>}
                    </div>
                  </td>
                </tr>
              ))}
              {!loading && users.length === 0 && (
                <tr><td colSpan={4} className="px-5 py-8 text-center text-muted-foreground">No users found.</td></tr>
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>
      </>}

      <UserDialog user={userDialog.user} open={userDialog.open} onClose={() => setUserDialog({ open: false })} onSaved={loadUsers} customRoles={customRoles} />
      <ResetPasswordDialog user={resetDialog.user} open={resetDialog.open} onClose={() => setResetDialog({ open: false })} />

      <Dialog open={!!deleteUser} onOpenChange={(o) => !o && setDeleteUser(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader><DialogTitle>Delete {deleteUser?.username}?</DialogTitle></DialogHeader>
          <p className="text-sm">This deletes the login for good if it has no history. It cannot be undone.</p>
          <p className="text-sm text-muted-foreground">A login with attendance history is disabled and kept instead (Enable brings it back). To stop someone signing in for now, press Disable: it keeps everything and can be undone.</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteUser(null)}>Keep user</Button>
            <Button variant="destructive" onClick={handleDelete}>Delete user</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

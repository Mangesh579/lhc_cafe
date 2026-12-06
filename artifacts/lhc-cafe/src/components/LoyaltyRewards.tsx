// Loyalty > Rewards (migration 041; owner, 2026-12-03): the reward levels. Everyone with Loyalty sees them; only the admin adds
// or edits them (a level is made inactive, never deleted). Every change is in the audit log. Staff redeem at the POS as today
// (a reward item on the bill); guests on the QR page.
import { useState, useEffect } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { apiJson } from "@/lib/expenseApi";

type Reward = { id: number; level: number; name: string; pointsRequired: number; reward: string; repeatReward: string | null; resetsCycle: boolean; active: boolean; updatedBy: string; updatedAt: string };

export function LoyaltyRewards({ isAdmin }: { isAdmin: boolean }) {
  const { toast } = useToast();
  const [rows, setRows] = useState<Reward[] | null>(null);
  const [edit, setEdit] = useState<any>(null);
  const load = () => apiJson("/loyalty/rewards").then(setRows).catch((e: any) => { setRows([]); toast({ title: "Could not load the rewards", description: e?.error, variant: "destructive" }); });
  useEffect(() => { load(); }, []);
  const save = async () => {
    const body = { name: edit.name, pointsRequired: Number(edit.pointsRequired), reward: edit.reward, repeatReward: edit.repeatReward, resetsCycle: edit.resetsCycle, active: edit.active };
    try {
      if (edit.id) await apiJson(`/loyalty/rewards/${edit.id}`, "PATCH", body); else await apiJson("/loyalty/rewards", "POST", body);
      toast({ title: "Reward saved", description: "Written to the audit log." }); setEdit(null); load();
    } catch (e: any) { toast({ title: "Not saved", description: e?.error, variant: "destructive" }); }
  };
  if (!rows) return <p className="text-sm text-muted-foreground py-6">Loading…</p>;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">A member reaches a level with its points. Staff give the reward at the POS (a reward item on the bill, with the level in the reason); members can also claim it on the table's QR page. The level marked "ends the cycle" takes off its points and starts the member's next cycle.{isAdmin ? "" : " Only the admin changes this list."}</p>
      <Card><CardContent className="p-0 overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-left text-xs text-muted-foreground"><tr><th className="px-4 py-2">Level</th><th className="px-2 py-2">Name</th><th className="px-2 py-2 text-right">Points needed</th><th className="px-2 py-2">Reward</th><th className="px-2 py-2">State</th>{isAdmin && <th className="px-4 py-2" />}</tr></thead>
          <tbody>{rows.map(r => <tr key={r.id} className={`border-t align-top ${r.active ? "" : "text-muted-foreground"}`}>
            <td className="px-4 py-2">{r.level}</td>
            <td className="px-2 py-2 font-medium whitespace-nowrap">{r.name}</td>
            <td className="px-2 py-2 text-right tabular-nums">{r.pointsRequired.toLocaleString("en-IN")}</td>
            <td className="px-2 py-2 min-w-[16rem]">{r.reward}{r.repeatReward && <p className="text-xs text-muted-foreground mt-0.5">From the 2nd cycle: {r.repeatReward}</p>}</td>
            <td className="px-2 py-2 whitespace-nowrap space-x-1">{r.active ? <Badge>Active</Badge> : <Badge variant="outline">Inactive</Badge>}{r.resetsCycle && <Badge variant="secondary">Ends the cycle</Badge>}</td>
            {isAdmin && <td className="px-4 py-2 text-right"><Button size="sm" variant="outline" onClick={() => setEdit({ ...r, repeatReward: r.repeatReward ?? "" })}>Edit</Button></td>}
          </tr>)}
          {!rows.length && <tr><td colSpan={6} className="px-4 py-3 text-muted-foreground">No reward levels.</td></tr>}</tbody>
        </table>
      </CardContent></Card>
      {isAdmin && <Button variant="outline" onClick={() => setEdit({ name: "", pointsRequired: "", reward: "", repeatReward: "", resetsCycle: false, active: true })}>Add a level</Button>}

      <Dialog open={!!edit} onOpenChange={o => !o && setEdit(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader><DialogTitle>{edit?.id ? `Level ${edit.level}: ${edit.name}` : "New level (after the highest)"}</DialogTitle></DialogHeader>
          {edit && <div className="space-y-3 text-sm">
            <div className="grid grid-cols-[1fr_9rem] gap-2">
              <div className="space-y-1"><Label htmlFor="rw-name">Name</Label><Input id="rw-name" value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} /></div>
              <div className="space-y-1"><Label htmlFor="rw-pts">Points needed</Label><Input id="rw-pts" inputMode="numeric" value={edit.pointsRequired} onChange={e => setEdit({ ...edit, pointsRequired: e.target.value })} /></div>
            </div>
            <div className="space-y-1"><Label htmlFor="rw-text">Reward</Label><Input id="rw-text" value={edit.reward} onChange={e => setEdit({ ...edit, reward: e.target.value })} /></div>
            <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={edit.resetsCycle} onChange={e => setEdit({ ...edit, resetsCycle: e.target.checked })} /> Ends the cycle: claiming it takes off its points and starts the member's next cycle (only the highest active level).</label>
            {edit.resetsCycle && <div className="space-y-1"><Label htmlFor="rw-repeat">Reward from the 2nd cycle on (optional)</Label><Input id="rw-repeat" value={edit.repeatReward} onChange={e => setEdit({ ...edit, repeatReward: e.target.value })} /></div>}
            <label className="flex items-center gap-2"><input type="checkbox" checked={edit.active} onChange={e => setEdit({ ...edit, active: e.target.checked })} /> Active (members can reach and claim it)</label>
            {edit.id && <p className="text-xs text-muted-foreground">Last changed by {edit.updatedBy}, {new Date(edit.updatedAt).toLocaleString("en-GB", { timeZone: "Asia/Kathmandu", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}.</p>}
          </div>}
          <DialogFooter><Button variant="outline" onClick={() => setEdit(null)}>Cancel</Button><Button onClick={save}>Save</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

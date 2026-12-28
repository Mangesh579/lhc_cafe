// Events rewards (owner, 2026-12-13; migration 052): a guest's Reel (views) or Post (likes) on Facebook, TikTok or Instagram
// earns a free combo. Verify a claim (the guest by phone, the post on each platform, the three checks, a screenshot), then give
// the reward on a bill (the free item, and the drink up to its max price, come off like the loyalty reward item). Claims list
// (the admin voids with a reason). Rewards and rules: everyone with Events sees them; only the admin edits.
import { askText } from "@/components/ui/ask";
import { useState, useEffect, useMemo } from "react";
import { rs as money } from "@/lib/payments";
import { shrinkImage } from "@/lib/shrinkImage";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/auth";
import { useAccess } from "@/lib/access";
import { apiJson } from "@/lib/expenseApi";
import { nepalToday } from "@/lib/bsDate";
import { eventStepsOr } from "@/lib/qrStrings";
import { ArrowUp, ArrowDown, X } from "lucide-react";
import { LoadError } from "@/components/ui/load-error";

const API_BASE = import.meta.env.VITE_API_BASE ?? "";
const SELECT = "h-10 rounded-md border border-input bg-background px-2 text-sm w-full";
const rs = (n: number | null | undefined) => n == null ? "—" : money(Number(n)); // QA part 3: the shared format

const PLATFORM: Record<string, string> = { instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok" };
const KIND: Record<string, string> = { reel: "Reel (views)", post: "Post (likes)" };
const unit = (k: string) => k === "post" ? "likes" : "views";
type Reward = { id: number; kind: string; threshold: number; name: string; menuItemId: number | null; menuItemName: string | null; menuItemPrice: number | null; drinkMaxPrice: number | null; active: boolean; sortOrder: number; updatedBy: string; updatedAt: string };

export default function Events() {
  const { user } = useAuth();
  const isAdmin = (user?.role as string | undefined) === "admin";
  const { can } = useAccess();
  const [tab, setTab] = useState<"verify" | "claims" | "rewards">(can("events", "edit") ? "verify" : "rewards");
  const [data, setData] = useState<{ rewards: Reward[]; rules: string; steps?: string[] } | null>(null);
  const load = () => apiJson("/events/rewards").then(setData).catch(() => setData({ rewards: [], rules: "", steps: [] }));
  useEffect(() => { load(); }, []);
  const tabs = [...(can("events", "edit") ? [["verify", "Verify a claim"]] : []), ["claims", "Claims"], ["rewards", "Rewards and rules"]] as [typeof tab, string][];
  return (
    <div className="p-4 md:p-6 max-w-5xl mx-auto space-y-4">
      <div>
        <h1 className="text-2xl md:text-3xl font-serif font-bold">Events</h1>
        <p className="text-sm text-muted-foreground">Guests who post about us on Facebook, TikTok or Instagram earn a free combo.</p>
      </div>
      <nav aria-label="Events" className="flex gap-1 overflow-x-auto border-b pb-1">
        {tabs.map(([k, l]) => <button key={k} aria-current={k === tab ? "page" : undefined} onClick={() => setTab(k)}
          className={`min-h-10 shrink-0 rounded-md px-3 text-sm font-medium ${k === tab ? "bg-muted underline decoration-primary decoration-2 underline-offset-8" : "text-muted-foreground hover:text-foreground"}`}>{l}</button>)}
      </nav>
      {!data ? <p className="text-sm text-muted-foreground">Loading…</p>
        : tab === "verify" ? <Verify rewards={data.rewards} onDone={() => setTab("claims")} />
        : tab === "claims" ? <Claims isAdmin={isAdmin} />
        : <RewardsAndRules data={data} isAdmin={can("events", "events_setup")} onSaved={load} />}
    </div>
  );
}

// ── Verify a claim, then give the reward ──
function Verify({ rewards, onDone }: { rewards: Reward[]; onDone: () => void }) {
  const { toast } = useToast();
  const [phone, setPhone] = useState("");
  const [guests, setGuests] = useState<any[] | null>(null);
  const [guest, setGuest] = useState<any>(null);
  const [kind, setKind] = useState("reel");
  const [postDate, setPostDate] = useState("");
  const [entries, setEntries] = useState([{ platform: "instagram", link: "", count: "" }]);
  const [checks, setChecks] = useState({ tagsUs: false, mentionsUs: false, withinWindow: false });
  const [file, setFile] = useState<File | null>(null);
  const [check, setCheck] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<any>(null); // the verified claim, ready to give
  const body = () => ({ customerId: guest?.id, kind, postDate, checks, entries: entries.map(e => ({ platform: e.platform, link: e.link, count: Number(e.count) })) });
  // the total, the highest reward and every problem, worked out by the server as the form changes
  useEffect(() => {
    if (!guest) { setCheck(null); return; }
    const t = setTimeout(() => apiJson("/events/claims/check", "POST", body()).then(setCheck).catch(() => setCheck(null)), 300);
    return () => clearTimeout(t);
  }, [guest, kind, postDate, entries, checks]);
  const find = async (e: React.FormEvent) => {
    e.preventDefault();
    try { const g = await apiJson(`/events/guests?phone=${encodeURIComponent(phone)}`); setGuests(g); setGuest(g.length === 1 ? g[0] : null); }
    catch (x: any) { toast({ title: "Not found", description: x?.error, variant: "destructive" }); }
  };
  const verify = async () => {
    if (!file) return;
    setBusy(true);
    try {
      const pic = await shrinkImage(file); // small-hardening-2: a large screenshot goes at 1600 px
      const up = await fetch(`${API_BASE}/api/events/proofs?name=${encodeURIComponent(pic.name)}`, { method: "POST", headers: { Authorization: `Bearer ${localStorage.getItem("lhc_token")}`, "Content-Type": pic.type || "application/octet-stream" }, body: pic });
      const proof = await up.json().catch(() => null);
      if (!up.ok) throw proof ?? { error: "The screenshot was not uploaded." };
      const c = await apiJson("/events/claims", "POST", { ...body(), proof });
      toast({ title: "Claim verified", description: `${guest.name}: ${c.reward?.name}` });
      setDone({ ...c, guest });
    } catch (x: any) { toast({ title: "Not verified", description: x?.error, variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const setEntry = (i: number, k: string, v: string) => setEntries(entries.map((e, j) => j === i ? { ...e, [k]: v } : e));
  if (done) return <GiveReward claim={done} rewards={rewards} onDone={onDone} />;
  const claimed = new Set<number>(guest?.claimedRewardIds ?? []);
  return (
    <div className="space-y-4">
      <Card><CardContent className="p-4 space-y-3">
        <p className="font-semibold">1. The guest</p>
        <form onSubmit={find} className="flex flex-wrap gap-2 items-end">
          <div className="space-y-1"><Label htmlFor="ev-phone">Phone (the loyalty member)</Label><Input id="ev-phone" className="h-10 w-52" inputMode="tel" value={phone} onChange={e => setPhone(e.target.value)} /></div>
          <Button type="submit" variant="outline" className="min-h-10">Find</Button>
        </form>
        {guests?.length === 0 && <p className="text-sm text-muted-foreground">No member with this phone. Sign the guest up on Loyalty first (a reward is once per person, by phone).</p>}
        {guests && guests.length > 1 && <div className="flex flex-wrap gap-2">{guests.map(g => <Button key={g.id} variant={guest?.id === g.id ? "default" : "outline"} className="min-h-10" onClick={() => setGuest(g)}>{g.name}</Button>)}</div>}
        {guest && <p className="text-sm"><strong>{guest.name}</strong>{claimed.size ? <> · already claimed: {rewards.filter(r => claimed.has(r.id)).map(r => `${r.name} (${r.kind === "reel" ? "Reel" : "Post"})`).join(", ")}</> : " · no reward claimed yet"}</p>}
      </CardContent></Card>

      {guest && <Card><CardContent className="p-4 space-y-3">
        <p className="font-semibold">2. The post</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="space-y-1"><Label htmlFor="ev-kind">Type</Label><select id="ev-kind" className={SELECT} value={kind} onChange={e => setKind(e.target.value)}><option value="reel">Reel (video): views</option><option value="post">Post (image or carousel): likes</option></select></div>
          <div className="space-y-1"><Label htmlFor="ev-date">Posted on</Label><Input id="ev-date" className="h-10" type="date" max={nepalToday()} value={postDate} onChange={e => setPostDate(e.target.value)} /></div>
        </div>
        <p className="text-sm text-muted-foreground">The same post on several platforms: one line each; the {unit(kind)} add up.</p>
        {entries.map((e, i) => <div key={i} className="grid gap-2 sm:grid-cols-[9rem_1fr_8rem_auto] items-end border-t pt-2">
          <div className="space-y-1"><Label htmlFor={`ev-p${i}`}>Platform</Label><select id={`ev-p${i}`} className={SELECT} value={e.platform} onChange={x => setEntry(i, "platform", x.target.value)}>{Object.entries(PLATFORM).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
          <div className="space-y-1"><Label htmlFor={`ev-l${i}`}>Link to the post</Label><Input id={`ev-l${i}`} className="h-10" placeholder="https://…" value={e.link} onChange={x => setEntry(i, "link", x.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor={`ev-c${i}`}>{unit(kind) === "views" ? "Views" : "Likes"}</Label><Input id={`ev-c${i}`} className="h-10" inputMode="numeric" value={e.count} onChange={x => setEntry(i, "count", x.target.value.replace(/[^\d]/g, ""))} /></div>
          {entries.length > 1 ? <Button variant="ghost" className="min-h-10" aria-label={`Remove line ${i + 1}`} onClick={() => setEntries(entries.filter((_, j) => j !== i))}>Remove</Button> : <span />}
        </div>)}
        {entries.length < 3 && <Button variant="outline" className="min-h-10" onClick={() => setEntries([...entries, { platform: Object.keys(PLATFORM).find(p => !entries.some(e => e.platform === p)) ?? "facebook", link: "", count: "" }])}>Add another platform</Button>}
      </CardContent></Card>}

      {guest && <Card><CardContent className="p-4 space-y-3">
        <p className="font-semibold">3. Checks and proof</p>
        {([["tagsUs", "The post tags our account"], ["mentionsUs", 'It clearly mentions "Legendary House Cafe at Pimbahal"'], ["withinWindow", "The goal was reached within 3 weeks of posting"]] as const).map(([k, l]) =>
          <label key={k} className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" className="h-5 w-5" checked={checks[k]} onChange={e => setChecks({ ...checks, [k]: e.target.checked })} />{l}</label>)}
        <div className="space-y-1"><Label htmlFor="ev-proof">Screenshot of the post (JPG, PNG or WEBP)</Label><Input id="ev-proof" type="file" accept="image/jpeg,image/png,image/webp" onChange={e => setFile(e.target.files?.[0] ?? null)} /></div>
        {check && <div className={`rounded-md border p-3 text-sm ${check.ok ? "border-emerald-300 bg-emerald-50" : "border-amber-300 bg-amber-50"}`} role="status" aria-live="polite">
          <p>Total: <strong className="tabular-nums">{Number(check.total).toLocaleString("en-IN")} {unit(kind)}</strong>{check.reward ? <> · reward: <strong>{check.reward.name}</strong></> : null}</p>
          {check.problems.length > 0 && <ul className="mt-1 list-disc pl-5 text-xs">{check.problems.map((p: string) => <li key={p}>{p}</li>)}</ul>}
        </div>}
        <Button className="min-h-10" disabled={busy || !check?.ok || !file} onClick={verify}>{busy ? "Saving…" : "Verify the claim"}</Button>
        {check?.ok && !file && <p className="text-sm text-muted-foreground">Add the screenshot to verify.</p>}
      </CardContent></Card>}
    </div>
  );
}

// ── giving the reward on a bill: the items go on the bill (a new KOT on the chosen table's bill, or a new take-away bill),
// then their price comes off ──
function GiveReward({ claim, rewards, onDone }: { claim: any; rewards: Reward[]; onDone: () => void }) {
  const { toast } = useToast();
  const reward = rewards.find(r => r.id === claim.rewardId) ?? claim.reward;
  const [bills, setBills] = useState<any[]>([]);
  const [items, setItems] = useState<any[]>([]);
  const [cats, setCats] = useState<any[]>([]);
  const [bill, setBill] = useState("");
  const [drink, setDrink] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    apiJson("/orders?active=1").then((o: any[]) => setBills(o.filter(x => x.paymentStatus === "pending" && !x.isNc && x.orderStatus !== "cancelled"))).catch(() => setBills([]));
    apiJson("/menu-items").then(setItems).catch(() => setItems([])); apiJson("/menu-categories").then(setCats).catch(() => setCats([]));
  }, []);
  const drinks = useMemo(() => { const bev = new Set(cats.filter((c: any) => c.revenueKind === "beverage").map((c: any) => c.id));
    return reward?.drinkMaxPrice ? items.filter(i => bev.has(i.categoryId) && i.isAvailable !== false && !i.retiredAt && Number(i.price) <= reward.drinkMaxPrice) : []; }, [items, cats, reward]);
  const give = async () => {
    setBusy(true);
    try {
      const chosen = bills.find(b => String(b.id) === bill);
      const lines = [{ menuItemId: reward.menuItemId, quantity: 1 }, ...(drink ? [{ menuItemId: Number(drink), quantity: 1 }] : [])];
      // a table's open bill takes a new KOT; with no bill chosen the reward goes on a new take-away bill for the guest
      const o = await apiJson("/orders", "POST", { tableId: chosen?.tableId ?? null, loyaltyCustomerId: chosen ? undefined : claim.customerId, items: lines, confirmDuplicate: true, notes: `Event reward, claim #${claim.id}` });
      const orderId = o.id; // a table's open bill returns itself (the new KOT merged into it)
      await apiJson(`/events/claims/${claim.id}/give`, "POST", { orderId, drinkMenuItemId: drink ? Number(drink) : undefined });
      toast({ title: "Reward given", description: `${reward.name} is free on order #${orderId}. Take the payment for the rest as usual.` });
      onDone();
    } catch (x: any) { toast({ title: "Not given", description: x?.error, variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return (
    <Card><CardContent className="p-4 space-y-3">
      <p className="font-semibold">Give the reward: {reward?.name}</p>
      <p className="text-sm text-muted-foreground">{claim.guest?.name} · claim #{claim.id}. The free {reward?.menuItemName ?? "item"}{reward?.drinkMaxPrice ? " and the drink" : ""} go on the bill as a new KOT and their price comes off (like a loyalty reward).</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="space-y-1"><Label htmlFor="gv-bill">Bill</Label><select id="gv-bill" className={SELECT} value={bill} onChange={e => setBill(e.target.value)}>
          <option value="">A new take-away bill for {claim.guest?.name}</option>
          {bills.filter(b => b.tableId).map(b => <option key={b.id} value={b.id}>{b.tableName ?? `Table ${b.tableNumber}`} · order #{b.id} · {rs(Number(b.totalAmount))}</option>)}
        </select></div>
        {reward?.drinkMaxPrice ? <div className="space-y-1"><Label htmlFor="gv-drink">Drink (up to {rs(reward.drinkMaxPrice)})</Label><select id="gv-drink" className={SELECT} value={drink} onChange={e => setDrink(e.target.value)}>
          <option value="">Choose the drink…</option>{drinks.map(d => <option key={d.id} value={d.id}>{d.name} · {rs(Number(d.price))}</option>)}
        </select></div> : null}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button className="min-h-10" disabled={busy || !reward?.menuItemId || (!!reward?.drinkMaxPrice && !drink)} onClick={give}>{busy ? "Saving…" : "Add to the bill and give the reward"}</Button>
        <Button variant="outline" className="min-h-10" onClick={onDone}>Later (from Claims)</Button>
      </div>
    </CardContent></Card>
  );
}

// ── the claims: who, what, proof; give a verified reward later; the admin voids ──
function Claims({ isAdmin }: { isAdmin: boolean }) {
  const { toast } = useToast();
  const [rows, setRows] = useState<any[] | null>(null);
  const [rewards, setRewards] = useState<Reward[]>([]);
  const [give, setGive] = useState<any>(null);
  const [failed, setFailed] = useState(false);
  const load = () => { setFailed(false); apiJson("/events/claims").then(setRows).catch(() => setFailed(true)); apiJson("/events/rewards").then(d => setRewards(d.rewards)).catch(() => setFailed(true)); };
  useEffect(() => { load(); }, []);
  const proof = async (id: number) => {
    const r = await fetch(`${API_BASE}/api/events/claims/${id}/proof`, { headers: { Authorization: `Bearer ${localStorage.getItem("lhc_token")}` } });
    if (!r.ok) { toast({ title: "Could not open the screenshot", variant: "destructive" }); return; }
    window.open(URL.createObjectURL(await r.blob()), "_blank");
  };
  const voidIt = async (c: any) => {
    const reason = await askText({ title: `Void claim #${c.id}?`, body: `${c.guest}, ${c.rewardName}. The reward and the link become free again${c.orderId ? "; an unpaid bill gets the reward's price back" : ""}.`, label: "Reason", confirm: "Void claim", danger: true, undoable: false });
    if (!reason?.trim()) return;
    try { await apiJson(`/events/claims/${c.id}/void`, "POST", { reason: reason.trim() }); toast({ title: "Claim voided" }); load(); }
    catch (x: any) { toast({ title: "Not voided", description: x?.error, variant: "destructive" }); }
  };
  if (give) return <GiveReward claim={give} rewards={rewards} onDone={() => { setGive(null); load(); }} />;
  if (failed) return <LoadError onRetry={load} />;
  if (!rows) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (!rows.length) return <p className="text-sm text-muted-foreground">No claims yet. A guest shows their post at the counter; verify it on Verify a claim.</p>;
  return (
    <Card><CardContent className="p-0 overflow-x-auto">
      <table className="w-full text-sm min-w-[720px]">
        <thead className="bg-muted/40 text-left text-xs text-muted-foreground"><tr><th className="px-3 py-2">Claim</th><th className="px-3 py-2">Guest</th><th className="px-3 py-2">Post</th><th className="px-3 py-2">Reward</th><th className="px-3 py-2">Verified</th><th className="px-3 py-2" /></tr></thead>
        <tbody className="divide-y">{rows.map(c => <tr key={c.id} className={`align-top ${c.status === "void" ? "text-muted-foreground" : ""}`}>
          <td className="px-3 py-2">#{c.id}{c.status === "void" ? <Badge variant="outline" className="ml-1">Void</Badge> : null}{c.status === "void" && <span className="block text-xs">{c.voidReason} ({c.voidedBy})</span>}</td>
          <td className="px-3 py-2">{c.guest}</td>
          <td className="px-3 py-2">{KIND[c.kind]} · {Number(c.total).toLocaleString("en-IN")} · posted {c.postDate}{c.entries.map((e: any) => <span key={e.id} className="block text-xs text-muted-foreground break-all">{PLATFORM[e.platform]}: {e.count.toLocaleString("en-IN")} · {e.link}</span>)}</td>
          <td className="px-3 py-2">{c.rewardName}{c.orderId ? <span className="block text-xs text-muted-foreground">given on order #{c.orderId} ({rs(c.rewardAmount)}) by {c.givenBy}</span> : c.status === "active" ? <span className="block text-xs text-amber-700">not given yet</span> : null}</td>
          <td className="px-3 py-2 text-xs">{c.verifiedBy}<span className="block text-muted-foreground">{new Date(c.verifiedAt).toLocaleString("en-GB", { timeZone: "Asia/Kathmandu", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span></td>
          <td className="px-3 py-2 text-right whitespace-nowrap">
            <Button variant="ghost" className="min-h-10" onClick={() => proof(c.id)}>Screenshot</Button>
            {c.status === "active" && !c.orderId && <Button variant="outline" className="min-h-10" onClick={() => setGive({ ...c, guest: { name: c.guest } })}>Give</Button>}
            {isAdmin && c.status === "active" && <Button variant="ghost" className="min-h-10 text-destructive" onClick={() => voidIt(c)}>Void</Button>}
          </td></tr>)}</tbody>
      </table>
    </CardContent></Card>
  );
}

// ── rewards and rules (the admin edits; every change in the audit log) ──
function RewardsAndRules({ data, isAdmin, onSaved }: { data: { rewards: Reward[]; rules: string; steps?: string[] }; isAdmin: boolean; onSaved: () => void }) {
  const { toast } = useToast();
  const [edit, setEdit] = useState<any>(null);
  const [rules, setRules] = useState(data.rules);
  const [items, setItems] = useState<any[]>([]);
  useEffect(() => { if (isAdmin) apiJson("/menu-items").then((m: any[]) => setItems(m.filter(i => !i.retiredAt))).catch(() => setItems([])); }, [isAdmin]);
  const save = async () => {
    const body = { kind: edit.kind, threshold: Number(edit.threshold), name: edit.name, menuItemId: edit.menuItemId ? Number(edit.menuItemId) : null, drinkMaxPrice: edit.drinkMaxPrice === "" ? null : Number(edit.drinkMaxPrice), active: edit.active, sortOrder: Number(edit.sortOrder) || 0 };
    try { if (edit.id) await apiJson(`/events/rewards/${edit.id}`, "PATCH", body); else await apiJson("/events/rewards", "POST", body); toast({ title: "Reward saved", description: "Written to the audit log." }); setEdit(null); onSaved(); }
    catch (x: any) { toast({ title: "Not saved", description: x?.error, variant: "destructive" }); }
  };
  const saveRules = async () => {
    try { await apiJson("/events/rules", "PUT", { rules }); toast({ title: "Rules saved", description: "The QR page shows them now." }); onSaved(); }
    catch (x: any) { toast({ title: "Not saved", description: x?.error, variant: "destructive" }); }
  };
  return (
    <div className="space-y-4">
      <Card><CardContent className="p-0 overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-left text-xs text-muted-foreground"><tr><th className="px-3 py-2">Order</th><th className="px-3 py-2">Type</th><th className="px-3 py-2 text-right">Goal</th><th className="px-3 py-2">Reward</th><th className="px-3 py-2">Free item</th><th className="px-3 py-2">State</th>{isAdmin && <th />}</tr></thead>
          <tbody className="divide-y">{data.rewards.map(r => <tr key={r.id} className={r.active ? "" : "text-muted-foreground"}>
            <td className="px-3 py-2 tabular-nums">{r.sortOrder}</td><td className="px-3 py-2">{r.kind === "reel" ? "Reel" : "Post"}</td>
            <td className="px-3 py-2 text-right tabular-nums">{r.threshold.toLocaleString("en-IN")} {unit(r.kind)}</td>
            <td className="px-3 py-2 font-medium">{r.name}{r.drinkMaxPrice ? <span className="block text-xs font-normal text-muted-foreground">+ 1 drink up to {rs(r.drinkMaxPrice)}</span> : null}</td>
            <td className="px-3 py-2">{r.menuItemName ? `${r.menuItemName} (${rs(r.menuItemPrice)})` : <span className="text-amber-700">not set{isAdmin ? ": edit to choose it" : ""}</span>}</td>
            <td className="px-3 py-2">{r.active ? <Badge>Active</Badge> : <Badge variant="outline">Inactive</Badge>}</td>
            {isAdmin && <td className="px-3 py-2 text-right"><Button variant="outline" className="min-h-10" onClick={() => setEdit({ ...r, menuItemId: r.menuItemId ?? "", drinkMaxPrice: r.drinkMaxPrice ?? "" })}>Edit</Button></td>}
          </tr>)}
          {!data.rewards.length && <tr><td colSpan={7} className="px-3 py-3 text-muted-foreground">No rewards yet.{isAdmin ? " Add the first one below." : ""}</td></tr>}</tbody>
        </table>
      </CardContent></Card>
      {isAdmin && <Button variant="outline" className="min-h-10" onClick={() => setEdit({ kind: "reel", threshold: "", name: "", menuItemId: "", drinkMaxPrice: "", active: true, sortOrder: data.rewards.length + 1 })}>Add a reward</Button>}
      <Card><CardContent className="p-4 space-y-2">
        <Label htmlFor="ev-rules" className="font-semibold">Rules (shown on the QR page)</Label>
        {isAdmin ? <><textarea id="ev-rules" className="min-h-32 w-full rounded-md border border-input bg-background p-2 text-sm" value={rules} onChange={e => setRules(e.target.value)} />
          <Button className="min-h-10" disabled={!rules.trim() || rules === data.rules} onClick={saveRules}>Save the rules</Button></>
          : <p className="text-sm whitespace-pre-line">{data.rules}</p>}
      </CardContent></Card>
      <StepsCard saved={data.steps ?? []} isAdmin={isAdmin} onSaved={onSaved} />
      <Dialog open={!!edit} onOpenChange={o => !o && setEdit(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader><DialogTitle>{edit?.id ? `Edit: ${edit.name}` : "New reward"}</DialogTitle></DialogHeader>
          {edit && <div className="grid gap-3 text-sm sm:grid-cols-2">
            <div className="space-y-1"><Label htmlFor="er-kind">Type</Label><select id="er-kind" className={SELECT} value={edit.kind} onChange={e => setEdit({ ...edit, kind: e.target.value })}><option value="reel">Reel (views)</option><option value="post">Post (likes)</option></select></div>
            <div className="space-y-1"><Label htmlFor="er-goal">Goal ({unit(edit.kind)})</Label><Input id="er-goal" className="h-10" inputMode="numeric" value={edit.threshold} onChange={e => setEdit({ ...edit, threshold: e.target.value })} /></div>
            <div className="space-y-1 sm:col-span-2"><Label htmlFor="er-name">Name (as guests see it)</Label><Input id="er-name" className="h-10" value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} /></div>
            <div className="space-y-1 sm:col-span-2"><Label htmlFor="er-item">Free item (from the menu)</Label><select id="er-item" className={SELECT} value={edit.menuItemId} onChange={e => setEdit({ ...edit, menuItemId: e.target.value })}><option value="">Not set</option>{items.map(i => <option key={i.id} value={i.id}>{i.name} · {rs(Number(i.price))}</option>)}</select></div>
            <div className="space-y-1"><Label htmlFor="er-drink">Extra drink up to (Rs., empty = none)</Label><Input id="er-drink" className="h-10" inputMode="decimal" value={edit.drinkMaxPrice} onChange={e => setEdit({ ...edit, drinkMaxPrice: e.target.value })} /></div>
            <div className="space-y-1"><Label htmlFor="er-order">Order in the list</Label><Input id="er-order" className="h-10" inputMode="numeric" value={edit.sortOrder} onChange={e => setEdit({ ...edit, sortOrder: e.target.value })} /></div>
            <label className="flex min-h-10 items-center gap-2 sm:col-span-2"><input type="checkbox" className="h-5 w-5" checked={edit.active} onChange={e => setEdit({ ...edit, active: e.target.checked })} /> Active (guests can earn it; shown on the QR page)</label>
          </div>}
          <DialogFooter><Button variant="outline" className="min-h-10" onClick={() => setEdit(null)}>Cancel</Button><Button className="min-h-10" onClick={save}>Save</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// "How it works" on the QR page's Events tab (migration 053): an ordered list, at most 8 steps of up to 140 characters.
// None saved: the QR page shows its built-in three, so the editor starts from them.
const MAX_STEPS = 8, MAX_STEP_LEN = 140;
function StepsCard({ saved, isAdmin, onSaved }: { saved: string[]; isAdmin: boolean; onSaved: () => void }) {
  const { toast } = useToast();
  const start = eventStepsOr(saved);
  const [steps, setSteps] = useState<string[]>(start);
  useEffect(() => setSteps(eventStepsOr(saved)), [saved.join("\n")]);
  const move = (k: number, by: number) => setSteps(s => { const n = [...s]; [n[k], n[k + by]] = [n[k + by], n[k]]; return n; });
  const clean = steps.map(x => x.trim()).filter(Boolean);
  const tooLong = steps.some(x => x.trim().length > MAX_STEP_LEN);
  const unchanged = saved.length > 0 && clean.join("\n") === saved.join("\n");
  const save = async () => {
    try { await apiJson("/events/steps", "PUT", { steps: clean }); toast({ title: "Steps saved", description: "The QR page shows them now." }); onSaved(); }
    catch (x: any) { toast({ title: "Not saved", description: x?.error, variant: "destructive" }); }
  };
  return (
    <Card><CardContent className="p-4 space-y-2">
      <p className="font-semibold text-sm">How it works (the steps on the QR page)</p>
      {!saved.length && <p className="text-sm text-muted-foreground">Not saved yet: the QR page shows these built-in steps.</p>}
      {isAdmin ? <>
        <ol className="space-y-2">{steps.map((x, k) => <li key={k} className="flex items-center gap-1.5">
          <span className="w-5 text-right text-sm tabular-nums text-muted-foreground">{k + 1}.</span>
          <Input aria-label={`Step ${k + 1}`} className="h-10 flex-1" value={x} maxLength={MAX_STEP_LEN + 20} onChange={e => setSteps(s => s.map((y, i) => (i === k ? e.target.value : y)))} />
          <span className={`w-14 text-right text-xs tabular-nums ${x.trim().length > MAX_STEP_LEN ? "text-destructive" : "text-muted-foreground"}`}>{x.trim().length}/{MAX_STEP_LEN}</span>
          <Button size="icon" variant="ghost" className="h-10 w-10" aria-label={`Move step ${k + 1} up`} disabled={k === 0} onClick={() => move(k, -1)}><ArrowUp className="h-4 w-4" /></Button>
          <Button size="icon" variant="ghost" className="h-10 w-10" aria-label={`Move step ${k + 1} down`} disabled={k === steps.length - 1} onClick={() => move(k, 1)}><ArrowDown className="h-4 w-4" /></Button>
          <Button size="icon" variant="ghost" className="h-10 w-10" aria-label={`Remove step ${k + 1}`} disabled={steps.length === 1} onClick={() => setSteps(s => s.filter((_, i) => i !== k))}><X className="h-4 w-4" /></Button>
        </li>)}</ol>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" className="min-h-10" disabled={steps.length >= MAX_STEPS} onClick={() => setSteps(s => [...s, ""])}>Add a step{steps.length >= MAX_STEPS ? ` (${MAX_STEPS} at most)` : ""}</Button>
          <Button className="min-h-10" disabled={!clean.length || tooLong || unchanged} onClick={save}>Save the steps</Button>
        </div>
      </> : <ol className="list-decimal pl-5 text-sm space-y-0.5">{start.map((x, k) => <li key={k}>{x}</li>)}</ol>}
    </CardContent></Card>
  );
}

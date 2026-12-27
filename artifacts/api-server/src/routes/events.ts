// Events rewards (owner, 2026-12-13; migration 052). Mirrors loyalty rewards (041): the admin edits the rewards and the rules;
// staff verify a guest's social post (the checks, the counts across platforms, a screenshot), and give the reward on an
// unpaid bill as a free item, the same way as the loyalty reward item (its price comes off the bill as a discount, so sales,
// stock, cost and the ledger follow the bill as usual). The admin voids a claim with a reason: the reward and the links are
// free again, and an unpaid bill gets its price back.
import { Router, type Response } from "express";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { db, eventRewardsTable, eventSettingsTable, eventClaimsTable, eventClaimEntriesTable, loyaltyCustomersTable, menuItemsTable, menuCategoriesTable, ordersTable, orderItemsTable, orderDiscountsTable } from "@workspace/db";
import { and, eq, desc, inArray, sql } from "drizzle-orm";
import { authenticate, requireAdmin, type AuthRequest } from "../middlewares/auth";
import { audit } from "../lib/audit";
import { logActivity, rs, bsDay, changes, type ChangeRow } from "../lib/activity";
const goal = (kind: unknown, n: unknown) => `${Number(n).toLocaleString("en-IN")} ${kind === "reel" ? "views" : "likes"}`;
const kindName = (kind: unknown) => (kind === "reel" ? "Reel" : "Post");
async function claimOf(id: number) {
  const [r] = (await db.execute(sql`SELECT g.name AS guest, w.name AS reward, t.table_number AS table_name FROM event_claims c LEFT JOIN loyalty_customers g ON g.id = c.customer_id
    LEFT JOIN event_rewards w ON w.id = c.reward_id LEFT JOIN orders o ON o.id = c.order_id LEFT JOIN cafe_tables t ON t.id = o.table_id WHERE c.id = ${id}`) as any).rows;
  return r ?? {};
}
import { nepalDay } from "../lib/ledgerData";
import { billDiscount } from "../lib/payments";
import { activeDiscounts, reverseDiscounts } from "../lib/discounts";
import { linkKey, sumCounts, highestReward, claimProblems, type Entry, type Kind } from "../lib/eventRules";

const router = Router();
const UPLOAD_DIR = process.env.UPLOAD_DIR ?? path.resolve(process.cwd(), "uploads", "receipts"); // the expenses' upload folder
const PROOF_MIME: Record<string, string> = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp" };
const PROOF_NAME = /^event-proof-[0-9a-f-]{36}\.(jpg|png|webp)$/;
const round2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => v == null ? null : Number(v);
const userOf = (req: AuthRequest) => req.user?.username ?? "user";
class Refused extends Error { constructor(public status: number, msg: string, public extra: Record<string, unknown> = {}) { super(msg); } }
const fail = (res: Response, e: any) => e instanceof Refused ? res.status(e.status).json({ error: e.message, ...e.extra }) : (() => { throw e; })();

export async function eventRewards(activeOnly = false, ex: any = db) {
  const rows = await ex.select({ r: eventRewardsTable, item: menuItemsTable.name, price: menuItemsTable.price }).from(eventRewardsTable)
    .leftJoin(menuItemsTable, eq(menuItemsTable.id, eventRewardsTable.menuItemId)).orderBy(eventRewardsTable.sortOrder, eventRewardsTable.id);
  return (rows as any[]).filter(x => !activeOnly || x.r.active).map(x => ({ id: x.r.id, kind: x.r.kind, threshold: x.r.threshold, name: x.r.name, menuItemId: x.r.menuItemId, menuItemName: x.item ?? null,
    menuItemPrice: num(x.price), drinkMaxPrice: num(x.r.drinkMaxPrice), active: x.r.active, sortOrder: x.r.sortOrder, updatedBy: x.r.updatedBy ?? x.r.createdBy, updatedAt: x.r.updatedAt ?? x.r.createdAt }));
}
export async function eventRules() { return (await db.select().from(eventSettingsTable).where(eq(eventSettingsTable.id, 1)))[0]?.rules ?? ""; }
// migration 053: the QR page's "How it works" steps, in order ([] = not set: the QR page shows its built-in three)
export async function eventSteps(): Promise<string[]> { const s = (await db.select().from(eventSettingsTable).where(eq(eventSettingsTable.id, 1)))[0]?.howSteps; return Array.isArray(s) ? s : []; }
export const MAX_STEPS = 8, MAX_STEP_LEN = 140;
export function readSteps(raw: unknown): string[] | string {
  if (!Array.isArray(raw)) return "Send the steps as a list.";
  const steps = raw.map(x => String(x ?? "").trim()).filter(Boolean);
  if (!steps.length) return "Write at least one step.";
  if (steps.length > MAX_STEPS) return `At most ${MAX_STEPS} steps.`;
  const long = steps.findIndex(x => x.length > MAX_STEP_LEN);
  if (long >= 0) return `Step ${long + 1} is ${steps[long].length} characters; keep each step to ${MAX_STEP_LEN}.`;
  return steps;
}

// ── rewards and rules: everyone with Events reads them; the admin changes them (audited) ──
router.get("/events/rewards", authenticate, async (_req, res): Promise<void> => { res.json({ rewards: await eventRewards(), rules: await eventRules(), steps: await eventSteps() }); });

function readReward(b: any) {
  const set: Record<string, unknown> = {};
  if (b.kind !== undefined) { if (b.kind !== "reel" && b.kind !== "post") throw new Refused(400, "The type is Reel or Post."); set.kind = b.kind; }
  if (b.threshold !== undefined) { const t = Number(b.threshold); if (!Number.isInteger(t) || t <= 0) throw new Refused(400, "The goal is a whole number above 0."); set.threshold = t; }
  if (b.name !== undefined) { const n = String(b.name ?? "").trim().slice(0, 120); if (!n) throw new Refused(400, "Name the reward."); set.name = n; }
  if (b.menuItemId !== undefined) set.menuItemId = b.menuItemId === null || b.menuItemId === "" ? null : Number(b.menuItemId);
  if (b.drinkMaxPrice !== undefined) { const d = b.drinkMaxPrice === null || b.drinkMaxPrice === "" ? null : Number(b.drinkMaxPrice); if (d !== null && !(d > 0)) throw new Refused(400, "The drink's max price is above 0, or empty for no drink."); set.drinkMaxPrice = d === null ? null : String(d); }
  if (b.active !== undefined) set.active = b.active === true;
  if (b.sortOrder !== undefined) { const o = Number(b.sortOrder); if (!Number.isInteger(o)) throw new Refused(400, "The order is a whole number."); set.sortOrder = o; }
  return set;
}
async function checkItem(id: unknown) { if (id == null) return; const [m] = await db.select({ id: menuItemsTable.id }).from(menuItemsTable).where(eq(menuItemsTable.id, Number(id))); if (!m) throw new Refused(400, "Choose the free item from the menu."); }
const taken = async (kind: unknown, threshold: unknown, exceptId?: number) => (await db.select({ id: eventRewardsTable.id }).from(eventRewardsTable)
  .where(and(eq(eventRewardsTable.kind, String(kind)), eq(eventRewardsTable.threshold, Number(threshold))))).some(r => r.id !== exceptId);

router.post("/events/rewards", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const set = readReward(req.body ?? {});
    if (!set.kind || !set.threshold || !set.name) throw new Refused(400, "Give the type, the goal and the name.");
    await checkItem(set.menuItemId);
    if (await taken(set.kind, set.threshold)) throw new Refused(409, `A ${set.kind === "reel" ? "Reel" : "Post"} reward for ${set.threshold} exists already. Edit it instead.`);
    const [row] = await db.insert(eventRewardsTable).values({ ...(set as any), createdBy: userOf(req) }).returning();
    await audit({ username: userOf(req), action: "event reward added", ref: `event_rewards#${row.id}`, detail: JSON.stringify(set), ip: req.ip ?? null });
    logActivity(req, { what: `Added event reward ${row.name}: a ${kindName(row.kind)} with ${goal(row.kind, row.threshold)}`, refType: "event_reward", refId: row.id });
    res.status(201).json(row);
  } catch (e) { fail(res, e); }
});
router.patch("/events/rewards/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const id = Number(req.params.id);
    const [cur] = await db.select().from(eventRewardsTable).where(eq(eventRewardsTable.id, id));
    if (!cur) throw new Refused(404, "Reward not found.");
    const set = readReward(req.body ?? {});
    if ("menuItemId" in set) await checkItem(set.menuItemId);
    if ((set.kind ?? set.threshold) !== undefined && await taken(set.kind ?? cur.kind, set.threshold ?? cur.threshold, id)) throw new Refused(409, "Another reward of this type has that goal.");
    const changed = Object.fromEntries(Object.entries(set).filter(([k, v]) => String((cur as any)[k]) !== String(v)).map(([k, v]) => [k, { was: (cur as any)[k], now: v }]));
    if (!Object.keys(changed).length) { res.json(cur); return; }
    const [row] = await db.update(eventRewardsTable).set({ ...(set as any), updatedBy: userOf(req), updatedAt: new Date() }).where(eq(eventRewardsTable.id, id)).returning();
    await audit({ username: userOf(req), action: "event reward changed", ref: `event_rewards#${id}`, detail: JSON.stringify(changed), ip: req.ip ?? null });
    const ch = changes([["name", cur.name, row.name], ["goal", cur.threshold, row.threshold, (v: unknown) => goal(row.kind, v)], ["active", cur.active ? "yes" : "no", row.active ? "yes" : "no"],
      ["drink up to", cur.drinkMaxPrice, row.drinkMaxPrice, rs]] as ChangeRow[]);
    logActivity(req, { what: `Changed event reward ${row.name}${ch ? `: ${ch}` : ""}`, refType: "event_reward", refId: id });
    res.json(row);
  } catch (e) { fail(res, e); }
});
router.put("/events/rules", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const rules = String(req.body?.rules ?? "").trim().slice(0, 4000);
  if (!rules) { res.status(400).json({ error: "Write the rules guests see on the QR page." }); return; }
  await db.insert(eventSettingsTable).values({ id: 1, rules, updatedBy: userOf(req), updatedAt: new Date() })
    .onConflictDoUpdate({ target: eventSettingsTable.id, set: { rules, updatedBy: userOf(req), updatedAt: new Date() } });
  await audit({ username: userOf(req), action: "event rules changed", ref: "event_settings#1", detail: rules.slice(0, 400), ip: req.ip ?? null });
  logActivity(req, { what: "Changed the event rules guests see on the QR page" });
  res.json({ rules });
});

// The "How it works" steps (admin; audited like the rules). The row exists from 052; a missing one is created with empty rules
router.put("/events/steps", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const steps = readSteps(req.body?.steps);
  if (typeof steps === "string") { res.status(400).json({ error: steps }); return; }
  const before = await eventSteps();
  await db.insert(eventSettingsTable).values({ id: 1, rules: "", howSteps: steps, updatedBy: userOf(req), updatedAt: new Date() })
    .onConflictDoUpdate({ target: eventSettingsTable.id, set: { howSteps: steps, updatedBy: userOf(req), updatedAt: new Date() } });
  await audit({ username: userOf(req), action: "event steps changed", ref: "event_settings#1", detail: JSON.stringify({ old: before, new: steps }).slice(0, 500), ip: req.ip ?? null });
  logActivity(req, { what: `Changed the "How it works" steps on the QR page (${Array.isArray(steps) ? steps.length : 0} steps)` });
  res.json({ steps });
});

// ── the guest: by phone (the person is the loyalty customer), with the rewards already claimed ──
router.get("/events/guests", authenticate, async (req, res): Promise<void> => {
  const phone = String(req.query.phone ?? "").replace(/[^\d+]/g, "");
  if (phone.length < 7) { res.status(400).json({ error: "Enter the guest's phone number." }); return; }
  const guests = await db.select({ id: loyaltyCustomersTable.id, name: loyaltyCustomersTable.name, phone: loyaltyCustomersTable.phone }).from(loyaltyCustomersTable)
    .where(and(sql`regexp_replace(coalesce(${loyaltyCustomersTable.phone}, ''), '[^0-9+]', '', 'g') = ${phone}`, eq(loyaltyCustomersTable.archived, false)));
  const claims = guests.length ? await db.select({ customerId: eventClaimsTable.customerId, rewardId: eventClaimsTable.rewardId }).from(eventClaimsTable)
    .where(and(inArray(eventClaimsTable.customerId, guests.map(g => g.id)), eq(eventClaimsTable.status, "active"))) : [];
  res.json(guests.map(g => ({ ...g, claimedRewardIds: claims.filter(c => c.customerId === g.id).map(c => c.rewardId) })));
});

// ── the screenshot of the post: uploaded first (the expenses' raw upload), then named in the claim ──
router.post("/events/proofs", authenticate, express.raw({ type: () => true, limit: "10mb" }), async (req: AuthRequest, res: Response): Promise<void> => {
  const mime = String(req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
  const ext = PROOF_MIME[mime];
  if (!ext) { res.status(415).json({ error: "The screenshot must be a JPG, PNG or WEBP image." }); return; }
  const body = (req as any).body as Buffer;
  if (!Buffer.isBuffer(body) || body.length === 0) { res.status(400).json({ error: "The file is empty." }); return; }
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const stored = `event-proof-${randomUUID()}${ext}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, stored), body);
  logActivity(req, { what: `Uploaded a screenshot for an event claim (${String(req.query.name ?? `screenshot${ext}`).slice(0, 120)})` });
  res.status(201).json({ stored, name: String(req.query.name ?? `screenshot${ext}`).slice(0, 120), mime });
});

// ── checking and verifying a claim ──
type Body = { customerId: number; kind: Kind; postDate: string; entries: Entry[]; checks: { tagsUs?: boolean; mentionsUs?: boolean; withinWindow?: boolean }; proof?: { stored: string; name: string; mime: string } };
async function assess(ex: any, b: Body, today: string) {
  const entries = (b.entries ?? []).map(e => ({ platform: String(e.platform ?? ""), link: String(e.link ?? "").trim().slice(0, 500), count: Number(e.count) }));
  const problems = claimProblems({ kind: b.kind, postDate: b.postDate, entries, checks: b.checks ?? {} }, today);
  const [guest] = await ex.select({ id: loyaltyCustomersTable.id, name: loyaltyCustomersTable.name }).from(loyaltyCustomersTable).where(eq(loyaltyCustomersTable.id, Number(b.customerId)));
  if (!guest) problems.unshift("Find the guest by phone first.");
  const total = sumCounts(entries.filter(e => Number.isInteger(e.count) && e.count >= 0));
  const rewards = await eventRewards(true, ex); // inside the claim's transaction
  const reward = b.kind === "reel" || b.kind === "post" ? highestReward(rewards as any[], b.kind, total) : null;
  const keys = entries.map(e => linkKey(e.platform, e.link)).filter((k): k is string => !!k);
  const used = keys.length ? await ex.select({ key: eventClaimEntriesTable.linkKey, claimId: eventClaimEntriesTable.claimId }).from(eventClaimEntriesTable)
    .where(and(inArray(eventClaimEntriesTable.linkKey, keys), eq(eventClaimEntriesTable.active, true))) : [];
  for (const u of used) problems.push(`This link was already used (claim #${u.claimId}): ${u.key}`);
  let already = false;
  if (guest && reward) {
    already = (await ex.select({ id: eventClaimsTable.id }).from(eventClaimsTable).where(and(eq(eventClaimsTable.customerId, guest.id), eq(eventClaimsTable.rewardId, reward.id), eq(eventClaimsTable.status, "active")))).length > 0;
    if (already) problems.push(`${guest.name} has already claimed ${reward.name} (each reward once per person).`);
  }
  if (!reward && total >= 0 && (b.kind === "reel" || b.kind === "post")) {
    const lowest = rewards.filter(r => r.kind === b.kind).sort((a, c) => a.threshold - c.threshold)[0];
    problems.push(lowest ? `The total ${total.toLocaleString("en-IN")} ${b.kind === "reel" ? "views" : "likes"} does not reach the first goal (${lowest.threshold.toLocaleString("en-IN")}).` : "No active reward of this type.");
  }
  if (reward && !reward.menuItemId) problems.push(`${reward.name} has no free item set yet: the admin sets it on Events.`);
  return { guest, entries, keys, total, reward, problems };
}

router.post("/events/claims/check", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const a = await assess(db, req.body ?? {}, nepalDay(new Date()));
  res.json({ total: a.total, reward: a.reward, problems: a.problems, ok: a.problems.length === 0 });
});

router.post("/events/claims", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const b: Body = req.body ?? {};
  try {
    const today = nepalDay(new Date());
    if (!b.proof || !PROOF_NAME.test(String(b.proof.stored ?? "")) || !fs.existsSync(path.join(UPLOAD_DIR, b.proof.stored))) throw new Refused(400, "Add a screenshot of the post.");
    const claim = await db.transaction(async (tx) => {
      // one claim at a time per guest, so the one-time rule and a reused link cannot slip between two desks
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('event-claim'), ${Number(b.customerId) || 0})`);
      const a = await assess(tx, b, today);
      if (a.problems.length) throw new Refused(400, a.problems[0], { problems: a.problems });
      const [c] = await tx.insert(eventClaimsTable).values({ customerId: a.guest.id, kind: b.kind, total: a.total, rewardId: a.reward!.id, postDate: b.postDate, tagsUs: true, mentionsUs: true, withinWindow: true,
        proofName: String(b.proof!.name ?? "screenshot").slice(0, 120), proofStored: b.proof!.stored, proofMime: PROOF_MIME[b.proof!.mime] ? b.proof!.mime : "image/jpeg", verifiedBy: userOf(req) }).returning();
      await tx.insert(eventClaimEntriesTable).values(a.entries.map((e, i) => ({ claimId: c.id, platform: e.platform, link: e.link, linkKey: a.keys[i], count: e.count })));
      return { ...c, reward: a.reward };
    });
    await audit({ username: userOf(req), action: "event claim verified", ref: `event_claims#${claim.id}`, detail: JSON.stringify({ customerId: claim.customerId, kind: claim.kind, total: claim.total, reward: claim.reward?.name }), ip: req.ip ?? null });
    const cl = await claimOf(claim.id);
    logActivity(req, { what: `Verified ${cl.guest ?? "a guest"}'s ${kindName(claim.kind)} of ${bsDay(claim.postDate)} with ${goal(claim.kind, claim.total)}: reward ${claim.reward?.name}`, refType: "event_claim", refId: claim.id });
    res.status(201).json(claim);
  } catch (e: any) {
    if (e?.code === "23505") { res.status(409).json({ error: "This reward or link was just used in another claim. Check again." }); return; }
    fail(res, e);
  }
});

router.get("/events/claims", authenticate, async (req, res): Promise<void> => {
  const where = req.query.customerId ? eq(eventClaimsTable.customerId, Number(req.query.customerId)) : undefined;
  const rows = await db.select({ c: eventClaimsTable, guest: loyaltyCustomersTable.name, reward: eventRewardsTable.name }).from(eventClaimsTable)
    .leftJoin(loyaltyCustomersTable, eq(loyaltyCustomersTable.id, eventClaimsTable.customerId)).leftJoin(eventRewardsTable, eq(eventRewardsTable.id, eventClaimsTable.rewardId))
    .where(where).orderBy(desc(eventClaimsTable.id)).limit(200);
  const entries = rows.length ? await db.select().from(eventClaimEntriesTable).where(inArray(eventClaimEntriesTable.claimId, rows.map(r => r.c.id))) : [];
  res.json(rows.map(r => ({ ...r.c, rewardAmount: num(r.c.rewardAmount), guest: r.guest, rewardName: r.reward, entries: entries.filter(e => e.claimId === r.c.id) })));
});

router.get("/events/claims/:id/proof", authenticate, async (req, res): Promise<void> => {
  const [c] = await db.select().from(eventClaimsTable).where(eq(eventClaimsTable.id, Number(req.params.id)));
  if (!c || !PROOF_NAME.test(c.proofStored)) { res.status(404).json({ error: "Not found." }); return; }
  const file = path.join(UPLOAD_DIR, c.proofStored);
  if (!fs.existsSync(file)) { res.status(404).json({ error: "The file is missing on the server." }); return; }
  res.setHeader("Content-Type", c.proofMime);
  res.sendFile(file);
});

// ── giving the reward: the free item (and the drink, where the reward has one) must be on the unpaid bill; their price comes
// off as a discount, as the loyalty reward item does (notes "Event reward: ...") ──
router.post("/events/claims/:id/give", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const id = Number(req.params.id), orderId = Number(req.body?.orderId), drinkMenuItemId = req.body?.drinkMenuItemId != null ? Number(req.body.drinkMenuItemId) : null;
    const out = await db.transaction(async (tx) => {
      const [c] = await tx.select().from(eventClaimsTable).where(eq(eventClaimsTable.id, id)).for("update");
      if (!c || c.status !== "active") throw new Refused(400, "This claim is not active.");
      if (c.orderId) throw new Refused(400, `This reward was already given on order #${c.orderId}.`);
      const [r] = await tx.select().from(eventRewardsTable).where(eq(eventRewardsTable.id, c.rewardId));
      if (!r?.menuItemId) throw new Refused(400, "The reward has no free item set: the admin sets it on Events.");
      const [o] = await tx.select().from(ordersTable).where(eq(ordersTable.id, orderId)).for("update");
      if (!o) throw new Refused(404, "Order not found.");
      if (o.paymentStatus !== "pending" || o.orderStatus === "cancelled" || o.isNc) throw new Refused(400, "Give the reward on an open, unpaid bill (not a paid, cancelled or complimentary one).");
      const lines = await tx.select({ menuItemId: orderItemsTable.menuItemId, quantity: orderItemsTable.quantity, unitPrice: orderItemsTable.unitPrice, name: menuItemsTable.name, kind: menuCategoriesTable.revenueKind })
        .from(orderItemsTable).leftJoin(menuItemsTable, eq(menuItemsTable.id, orderItemsTable.menuItemId)).leftJoin(menuCategoriesTable, eq(menuCategoriesTable.id, menuItemsTable.categoryId))
        .where(eq(orderItemsTable.orderId, orderId));
      // each free unit on this bill is used once: units of the item less the rewards already given on it
      const given = await tx.select({ rewardId: eventClaimsTable.rewardId }).from(eventClaimsTable).where(and(eq(eventClaimsTable.orderId, orderId), eq(eventClaimsTable.status, "active")));
      const units = (mid: number) => lines.filter(l => l.menuItemId === mid).reduce((t, l) => t + l.quantity, 0);
      const combo = lines.find(l => l.menuItemId === r.menuItemId);
      const usedCombo = (await Promise.all(given.map(async g => (await tx.select({ m: eventRewardsTable.menuItemId }).from(eventRewardsTable).where(eq(eventRewardsTable.id, g.rewardId)))[0]?.m))).filter(m => m === r.menuItemId).length;
      if (!combo || units(r.menuItemId) <= usedCombo) throw new Refused(400, "Add the free item to this bill first (a new KOT), then give the reward.");
      let amount = round2(Number(combo.unitPrice)), text = `1 x ${combo.name}`;
      if (r.drinkMaxPrice != null) {
        if (!drinkMenuItemId) throw new Refused(400, `Pick the drink (up to Rs. ${Number(r.drinkMaxPrice).toFixed(0)}) from this bill.`);
        const drink = lines.find(l => l.menuItemId === drinkMenuItemId && l.menuItemId !== r.menuItemId);
        if (!drink) throw new Refused(400, "The drink must be an item on this bill.");
        if (drink.kind !== "beverage") throw new Refused(400, `${drink.name} is not a drink.`);
        if (Number(drink.unitPrice) > Number(r.drinkMaxPrice) + 0.004) throw new Refused(400, `${drink.name} costs Rs. ${Number(drink.unitPrice).toFixed(2)}, above the Rs. ${Number(r.drinkMaxPrice).toFixed(2)} this reward allows.`);
        amount = round2(amount + Number(drink.unitPrice)); text += ` + 1 x ${drink.name}`;
      }
      const d = billDiscount(Number(o.totalAmount), 0, amount);
      if ("error" in d) throw new Refused(400, d.error);
      const note = `Event reward (claim #${c.id}, ${r.name}): ${text} (Rs. ${d.discount.toFixed(2)})`;
      await tx.update(ordersTable).set({ discountAmount: String(round2(Number(o.discountAmount ?? 0) + d.discount)), totalAmount: String(d.total), notes: [o.notes, note].filter(Boolean).join(" | ") }).where(eq(ordersTable.id, orderId));
      // item-discounts: the reward is a bill discount row (who, when, why), shared over the lines when the bill is paid
      await tx.insert(orderDiscountsTable).values({ orderId, scope: "bill", source: "event_reward", method: "amount", value: d.discount.toFixed(2), amount: d.discount.toFixed(2), reason: note.slice(0, 300), createdBy: userOf(req) });
      await tx.update(eventClaimsTable).set({ orderId, rewardAmount: String(d.discount), givenBy: userOf(req), givenAt: new Date() }).where(eq(eventClaimsTable.id, id));
      return { claimId: id, orderId, amount: d.discount, total: d.total, note };
    });
    await audit({ username: userOf(req), action: "event reward given", ref: `event_claims#${id}`, detail: out.note, ip: req.ip ?? null });
    const cl = await claimOf(id);
    logActivity(req, { what: `Gave ${cl.guest ?? "a guest"} the event reward ${cl.reward}: ${out.note.replace(/^.*?\): /, "")} off the bill at ${cl.table_name ? `table ${cl.table_name}` : "take-away"}`, refType: "event_claim", refId: id });
    res.json(out);
  } catch (e) { fail(res, e); }
});

// ── voiding (admin, a reason): the reward and the links are free again; an unpaid bill gets the reward's price back ──
router.post("/events/claims/:id/void", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const id = Number(req.params.id), reason = String(req.body?.reason ?? "").trim().slice(0, 300);
    if (!reason) throw new Refused(400, "Give the reason.");
    const out = await db.transaction(async (tx) => {
      const [c] = await tx.select().from(eventClaimsTable).where(eq(eventClaimsTable.id, id)).for("update");
      if (!c || c.status !== "active") throw new Refused(400, "This claim is not active.");
      let reversed = false;
      if (c.orderId && c.rewardAmount != null) {
        const [o] = await tx.select().from(ordersTable).where(eq(ordersTable.id, c.orderId)).for("update");
        if (o && o.paymentStatus === "pending" && o.orderStatus !== "cancelled") {
          const amt = Number(c.rewardAmount);
          await tx.update(ordersTable).set({ discountAmount: String(round2(Math.max(0, Number(o.discountAmount ?? 0) - amt))), totalAmount: String(round2(Number(o.totalAmount) + amt)),
            notes: [o.notes, `Event reward voided (claim #${id}): ${reason}`].filter(Boolean).join(" | ") }).where(eq(ordersTable.id, o.id));
          const rows = (await activeDiscounts(tx, [o.id])).filter(r => r.source === "event_reward" && r.reason.startsWith(`Event reward (claim #${id},`));
          await reverseDiscounts(tx, rows, `Event reward voided: ${reason}`.slice(0, 300), userOf(req));
          reversed = true;
        }
      }
      await tx.update(eventClaimsTable).set({ status: "void", voidReason: reason, voidedBy: userOf(req), voidedAt: new Date() }).where(eq(eventClaimsTable.id, id));
      await tx.update(eventClaimEntriesTable).set({ active: false }).where(eq(eventClaimEntriesTable.claimId, id));
      return { reversed, orderId: c.orderId };
    });
    await audit({ username: userOf(req), action: "event claim voided", ref: `event_claims#${id}`, detail: JSON.stringify({ reason, billReversed: out.reversed, orderId: out.orderId }), ip: req.ip ?? null });
    const cl = await claimOf(id);
    logActivity(req, { page: "events", action: "change", what: `Voided ${cl.guest ?? "a guest"}'s event claim for ${cl.reward}${out.reversed ? " (the discount came off the open bill)" : ""}: ${reason}`, refType: "event_claim", refId: id });
    res.json(out);
  } catch (e) { fail(res, e); }
});

export default router;

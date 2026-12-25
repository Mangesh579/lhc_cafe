import { Router, Response } from "express";
import { db, loyaltyCustomersTable, ordersTable, orderItemsTable, menuItemsTable, loyaltyPointLogsTable, loyaltyRedemptionsTable, loyaltyRewardsTable } from "@workspace/db";
import { eq, ilike, and, desc, ne, asc } from "drizzle-orm";
import { audit } from "../lib/audit";
import { logActivity } from "../lib/activity";
const KIND_NAME: Record<string, string> = { hotel_guest: "hotel guest", student: "student", member: "member" };
import { billedCounts, isBilled, sulimhaId } from "../lib/stayEvents";
import { authenticate, AuthRequest } from "../middlewares/auth";
import { mayReq } from "../lib/access";

const router = Router();

// 3f: members only, never an archived customer or Sulimha Durbar (hotel guests have their own list on the Stays page).
// ?scope=all lists everyone, for the Stays settings picker that chooses Sulimha Durbar (Build 11: Hotel settings Change; before: the admin).
router.get("/loyalty/customers", authenticate, async (req: AuthRequest, res): Promise<void> => {
  const { phone } = req.query;
  if (req.query.scope === "all" && mayReq(req, "hotel_setup", "change")) {
    res.json(await db.select().from(loyaltyCustomersTable).orderBy(loyaltyCustomersTable.name));
    return;
  }
  const sid = await sulimhaId(db);
  // 3f-fix: ?archived=1 lists the archived members instead (admin and supervisor), for Unarchive on the Loyalty page
  const archived = req.query.archived === "1" && ["admin", "supervisor"].includes((req.user?.role as string | undefined) ?? "");
  const conds = [eq(loyaltyCustomersTable.kind, "member"), eq(loyaltyCustomersTable.archived, archived), ...(sid ? [ne(loyaltyCustomersTable.id, sid)] : []),
    ...(phone ? [ilike(loyaltyCustomersTable.phone, `%${phone}%`)] : [])];
  res.json(await db.select().from(loyaltyCustomersTable).where(and(...conds)).orderBy(loyaltyCustomersTable.name));
});

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

router.post("/loyalty/customers", authenticate, async (req, res): Promise<void> => {
  const { name, phone, email } = req.body;
  if (!name || !phone) { res.status(400).json({ error: "Name and phone required" }); return; }

  const [existingPhone] = await db.select().from(loyaltyCustomersTable).where(eq(loyaltyCustomersTable.phone, phone));
  if (existingPhone?.archived) { res.status(400).json({ error: "This customer is archived. Ask the admin or a supervisor to bring them back.", archivedCustomerId: existingPhone.id }); return; }
  if (existingPhone?.kind === "hotel_guest") { res.status(400).json({ error: `This phone belongs to hotel guest ${existingPhone.name}. Make them a member from Stays > Guests (Promote), so they keep their stays.` }); return; }
  // 6a-fix: a student with this phone becomes the member (keeping the name on their admission and fee invoice, as in 3f);
  // their enrolments and fee invoices stay with them
  if (existingPhone?.kind === "student") {
    const r = await promoteGuest(db, existingPhone.id, phone, email ?? null, null, (req as any).user?.username ?? "user");
    if ("error" in r) { res.status(r.status).json({ error: r.error }); return; }
    logActivity(req, { what: `Made student ${r.customer.name} a loyalty member`, refType: "customer", refId: r.customer.id });
    res.status(201).json({ ...r.customer, promotedFrom: "student" }); return;
  }
  if (existingPhone) { res.status(400).json({ error: "A loyalty account with this phone number already exists." }); return; }
  // the loyalty email stays required (owner, 2026-12-02); the form asked for it but the API did not (app scan 2026-12-06)
  if (!EMAIL_RE.test(String(email ?? "").trim())) { res.status(400).json({ error: "A loyalty member needs an email address." }); return; }

  if (email) {
    // 3f: an email is unique among members only (a hotel guest may share one)
    const [existingEmail] = await db.select().from(loyaltyCustomersTable).where(and(eq(loyaltyCustomersTable.email, email), eq(loyaltyCustomersTable.kind, "member")));
    if (existingEmail) { res.status(400).json({ error: "A loyalty account with this email already exists." }); return; }
  }

  const [customer] = await db.insert(loyaltyCustomersTable).values({ name, phone, email: email ?? null }).returning();
  logActivity(req, { what: `Added loyalty member ${customer.name}`, refType: "customer", refId: customer.id });
  res.status(201).json(customer);
});

router.patch("/loyalty/customers/:id", authenticate, async (req, res): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const { name, phone, email } = req.body ?? {};
  // audit 2026-11-29: an empty or junk body crashed the update
  if (name === undefined && phone === undefined && email === undefined) { res.status(400).json({ error: "Send a name, phone or email." }); return; }
  for (const [k, v] of [["name", name], ["phone", phone], ["email", email]] as const) if (v !== undefined && v !== null && typeof v !== "string") { res.status(400).json({ error: `The ${k} is text.` }); return; }
  if (name !== undefined && !String(name ?? "").trim()) { res.status(400).json({ error: "The name cannot be empty." }); return; }

  if (phone) {
    const [existingPhone] = await db.select().from(loyaltyCustomersTable).where(eq(loyaltyCustomersTable.phone, phone));
    if (existingPhone && existingPhone.id !== id) {
      res.status(400).json({ error: "A loyalty account with this phone number already exists." }); return;
    }
  }

  const [self] = await db.select({ kind: loyaltyCustomersTable.kind, name: loyaltyCustomersTable.name, phone: loyaltyCustomersTable.phone, email: loyaltyCustomersTable.email }).from(loyaltyCustomersTable).where(eq(loyaltyCustomersTable.id, id));
  if (email !== undefined && self?.kind === "member" && !EMAIL_RE.test(String(email ?? "").trim())) { res.status(400).json({ error: "A loyalty member needs an email address." }); return; }
  if (email && self?.kind === "member") {
    const [existingEmail] = await db.select().from(loyaltyCustomersTable).where(and(eq(loyaltyCustomersTable.email, email), eq(loyaltyCustomersTable.kind, "member")));
    if (existingEmail && existingEmail.id !== id) {
      res.status(400).json({ error: "A loyalty account with this email already exists." }); return;
    }
  }

  const updateData: Record<string, unknown> = {};
  if (name !== undefined) updateData.name = name;
  if (phone !== undefined) updateData.phone = phone;
  if (email !== undefined) updateData.email = email;
  const [customer] = await db.update(loyaltyCustomersTable).set(updateData).where(eq(loyaltyCustomersTable.id, id)).returning();
  if (!customer) { res.status(404).json({ error: "Customer not found" }); return; }
  // the phone and email themselves stay out of the log (private): only that they changed
  const what = [name !== undefined && name !== self?.name ? `name ${self?.name} to ${customer.name}` : null, phone !== undefined && phone !== self?.phone ? "phone" : null,
    email !== undefined && email !== self?.email ? "email" : null].filter(Boolean).join(", ");
  logActivity(req, { what: `Changed ${KIND_NAME[customer.kind] ?? "customer"} ${customer.name}${what ? `: ${what}` : " (no changes)"}`, refType: "customer", refId: id });
  res.json(customer);
});

router.post("/loyalty/customers/:id/points", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const { reason } = req.body ?? {};
  // audit 2026-11-29: points sent as text were joined as strings ("100" + "50" = 10050 points); now a whole number
  const points = Number(req.body?.points);
  if (!Number.isInteger(points) || points === 0 || Math.abs(points) > 100000) { res.status(400).json({ error: "Points are a whole number (not 0)." }); return; }
  // fix-loyalty-lock (2026-12-25): the member's row is locked, so two changes at once both count; the points and their log
  // line are one transaction, so a failure part-way changes nothing
  const out = await db.transaction(async (tx) => {
    const [customer] = await tx.select().from(loyaltyCustomersTable).where(eq(loyaltyCustomersTable.id, id)).for("update");
    if (!customer) return { status: 404, body: { error: "Customer not found" } } as const;
    if (customer.totalPoints + points < 0) return { status: 400, body: { error: `That would leave ${customer.totalPoints + points} points.` } } as const;
    const [updated] = await tx.update(loyaltyCustomersTable).set({ totalPoints: customer.totalPoints + points }).where(eq(loyaltyCustomersTable.id, id)).returning();
    await tx.insert(loyaltyPointLogsTable).values({
      loyaltyCustomerId: id,
      pointsChange: points,
      reason: reason || "Manual adjustment",
      changedBy: req.user?.username ?? "admin",
    });
    return { status: 200, customer, updated } as const;
  });
  if (out.status !== 200) { res.status(out.status).json(out.body); return; }
  const { customer, updated } = out;
  logActivity(req, { what: `${points > 0 ? "Added" : "Took off"} ${Math.abs(points)} loyalty point${Math.abs(points) === 1 ? "" : "s"} ${points > 0 ? "to" : "from"} ${customer.name} (now ${updated.totalPoints}): ${reason || "Manual adjustment"}`, refType: "customer", refId: id });

  res.json(updated);
});

// ── Rewards (migration 041; owner, 2026-12-03): the levels are rows. Everyone with Loyalty sees them; only the admin adds or
// edits (no delete: a level is made inactive). Every change is in the audit log with what it was and what it became.
// The ladder stays sane: points go up with the level among active levels, and at most one active level ends the cycle (the
// highest). Staff redeem from the POS as today (a reward item on the bill); guests on the QR page.
const rewardView = (r: typeof loyaltyRewardsTable.$inferSelect) => ({ id: r.id, level: r.level, name: r.name, pointsRequired: r.pointsRequired, reward: r.reward, repeatReward: r.repeatReward,
  resetsCycle: r.resetsCycle, active: r.active, updatedBy: r.updatedBy ?? r.createdBy, updatedAt: r.updatedAt ?? r.createdAt });
export async function loyaltyRewards(activeOnly = false) {
  const rows = await db.select().from(loyaltyRewardsTable).orderBy(asc(loyaltyRewardsTable.level));
  return (activeOnly ? rows.filter(r => r.active) : rows).map(rewardView);
}
function readReward(b: any, cur?: typeof loyaltyRewardsTable.$inferSelect) {
  const out: Record<string, unknown> = {};
  const txt = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
  if (b.name !== undefined || !cur) { const v = txt(b.name, 60); if (!v) throw new Error("Name the reward."); out.name = v; }
  if (b.pointsRequired !== undefined || !cur) { const n = Number(b.pointsRequired); if (!Number.isInteger(n) || n < 1 || n > 1000000) throw new Error("Points needed is a whole number, 1 or more."); out.pointsRequired = n; }
  if (b.reward !== undefined || !cur) { const v = txt(b.reward, 300); if (!v) throw new Error("Describe the reward."); out.reward = v; }
  if (b.repeatReward !== undefined) out.repeatReward = txt(b.repeatReward, 300) || null;
  if (b.resetsCycle !== undefined) out.resetsCycle = b.resetsCycle === true;
  if (b.active !== undefined) out.active = b.active !== false;
  return out;
}
function ladderProblem(rows: { level: number; pointsRequired: number; resetsCycle: boolean; active: boolean }[]): string | null {
  const act = rows.filter(r => r.active).sort((a, b) => a.level - b.level);
  for (let i = 1; i < act.length; i++) if (act[i].pointsRequired <= act[i - 1].pointsRequired) return `Level ${act[i].level} needs more points than level ${act[i - 1].level} (${act[i - 1].pointsRequired}).`;
  const resets = act.filter(r => r.resetsCycle);
  if (resets.length > 1) return "Only one active level can end the cycle.";
  if (resets.length && resets[0].level !== act[act.length - 1].level) return "The level that ends the cycle must be the highest active level.";
  return null;
}
router.get("/loyalty/rewards", authenticate, async (_req: AuthRequest, res: Response): Promise<void> => {
  res.json(await loyaltyRewards());
});
router.post("/loyalty/rewards", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const user = req.user?.username ?? "admin";
  try {
    const set = readReward(req.body ?? {});
    const rows = await db.select().from(loyaltyRewardsTable);
    const level = req.body?.level != null ? Number(req.body.level) : Math.max(0, ...rows.map(r => r.level)) + 1;
    if (!Number.isInteger(level) || level < 1 || level > 50) throw new Error("The level is a number from 1 to 50.");
    if (rows.some(r => r.level === level)) { res.status(409).json({ error: `Level ${level} exists already. Edit it instead.` }); return; }
    const next = { level, pointsRequired: set.pointsRequired as number, resetsCycle: set.resetsCycle === true, active: set.active !== false };
    const bad = ladderProblem([...rows, next]);
    if (bad) throw new Error(bad);
    const [row] = await db.insert(loyaltyRewardsTable).values({ ...(set as any), level, createdBy: user }).returning();
    await audit({ username: user, action: "loyalty reward added", ref: `loyalty_rewards#${row.id}`, detail: JSON.stringify(rewardView(row)), ip: req.ip ?? null });
    logActivity(req, { what: `Added loyalty reward level ${row.level}, ${row.name}: ${row.pointsRequired} points for ${row.reward}`, refType: "loyalty_reward", refId: row.id });
    res.status(201).json(rewardView(row));
  } catch (e: any) { res.status(400).json({ error: e.message }); }
});
router.patch("/loyalty/rewards/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const user = req.user?.username ?? "admin", id = Number(req.params.id);
  try {
    const rows = await db.select().from(loyaltyRewardsTable);
    const cur = rows.find(r => r.id === id);
    if (!cur) { res.status(404).json({ error: "Reward not found." }); return; }
    const set = readReward(req.body ?? {}, cur);
    const after = { ...cur, ...set } as typeof cur;
    const bad = ladderProblem(rows.map(r => (r.id === id ? after : r)));
    if (bad) throw new Error(bad);
    const changed = Object.fromEntries(Object.entries(set).filter(([k, v]) => (cur as any)[k] !== v).map(([k, v]) => [k, { was: (cur as any)[k], now: v }]));
    if (!Object.keys(changed).length) { res.json(rewardView(cur)); return; }
    const [row] = await db.update(loyaltyRewardsTable).set({ ...set, updatedBy: user, updatedAt: new Date() }).where(eq(loyaltyRewardsTable.id, id)).returning();
    await audit({ username: user, action: "loyalty reward changed", ref: `loyalty_rewards#${id}`, detail: JSON.stringify({ level: cur.level, ...changed }), ip: req.ip ?? null });
    const show = (v: unknown) => (v === true ? "yes" : v === false ? "no" : v == null || v === "" ? "none" : String(v));
    const LABEL: Record<string, string> = { name: "name", pointsRequired: "points", reward: "reward", repeatReward: "repeat reward", resetsCycle: "ends the cycle", active: "active" };
    logActivity(req, { what: `Changed loyalty reward level ${cur.level}, ${row.name}: ${Object.entries(changed).map(([k, v]: [string, any]) => `${LABEL[k] ?? k} ${show(v.was)} to ${show(v.now)}`).join(", ")}`, refType: "loyalty_reward", refId: id });
    res.json(rewardView(row));
  } catch (e: any) { res.status(400).json({ error: e.message }); }
});

// GET /api/loyalty/customers/:id/point-logs
router.get("/loyalty/customers/:id/point-logs", authenticate, async (req, res): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const logs = await db
    .select()
    .from(loyaltyPointLogsTable)
    .where(eq(loyaltyPointLogsTable.loyaltyCustomerId, id))
    .orderBy(desc(loyaltyPointLogsTable.createdAt));
  res.json(logs);
});

// GET /api/loyalty/customers/:id/orders
router.get("/loyalty/customers/:id/orders", authenticate, async (req, res): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);

  const orders = await db
    .select({
      id: ordersTable.id,
      totalAmount: ordersTable.totalAmount,
      createdAt: ordersTable.createdAt,
      orderStatus: ordersTable.orderStatus,
    })
    .from(ordersTable)
    .where(and(eq(ordersTable.loyaltyCustomerId, id), eq(ordersTable.paymentStatus, "paid")))
    .orderBy(desc(ordersTable.createdAt))
    .limit(20);

  const ordersWithItems = await Promise.all(
    orders.map(async (order) => {
      const items = await db
        .select({
          menuItemName: menuItemsTable.name,
          quantity: orderItemsTable.quantity,
        })
        .from(orderItemsTable)
        .leftJoin(menuItemsTable, eq(orderItemsTable.menuItemId, menuItemsTable.id))
        .where(eq(orderItemsTable.orderId, order.id));
      return { ...order, items };
    })
  );

  // Compute most-ordered items across all their orders
  const itemCounts: Record<string, number> = {};
  ordersWithItems.forEach(o => o.items.forEach(i => {
    if (i.menuItemName) itemCounts[i.menuItemName] = (itemCounts[i.menuItemName] ?? 0) + i.quantity;
  }));
  const favoriteItems = Object.entries(itemCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name, count]) => ({ name, count }));

  res.json({ orders: ordersWithItems, favoriteItems });
});

// GET /api/loyalty/point-logs — all point adjustments across all customers
router.get("/loyalty/point-logs", authenticate, async (_req, res): Promise<void> => {
  const logs = await db
    .select({
      id: loyaltyPointLogsTable.id,
      customerId: loyaltyPointLogsTable.loyaltyCustomerId,
      customerName: loyaltyCustomersTable.name,
      pointsChange: loyaltyPointLogsTable.pointsChange,
      reason: loyaltyPointLogsTable.reason,
      changedBy: loyaltyPointLogsTable.changedBy,
      createdAt: loyaltyPointLogsTable.createdAt,
    })
    .from(loyaltyPointLogsTable)
    .leftJoin(loyaltyCustomersTable, eq(loyaltyPointLogsTable.loyaltyCustomerId, loyaltyCustomersTable.id))
    .orderBy(desc(loyaltyPointLogsTable.createdAt))
    .limit(200);
  res.json(logs);
});

// GET /api/loyalty/redemption-logs — all reward redemptions across all customers
router.get("/loyalty/redemption-logs", authenticate, async (_req, res): Promise<void> => {
  const logs = await db
    .select({
      id: loyaltyRedemptionsTable.id,
      customerId: loyaltyRedemptionsTable.loyaltyCustomerId,
      customerName: loyaltyCustomersTable.name,
      level: loyaltyRedemptionsTable.level,
      loopNumber: loyaltyRedemptionsTable.loopNumber,
      orderId: loyaltyRedemptionsTable.orderId,
      redeemedAt: loyaltyRedemptionsTable.redeemedAt,
    })
    .from(loyaltyRedemptionsTable)
    .leftJoin(loyaltyCustomersTable, eq(loyaltyRedemptionsTable.loyaltyCustomerId, loyaltyCustomersTable.id))
    .orderBy(desc(loyaltyRedemptionsTable.redeemedAt))
    .limit(200);
  res.json(logs);
});

// 3f (owner, 2026-11-28): nothing is deleted. DELETE archives a customer who was never billed (hides them from every list)
// and refuses a billed one, members included; the receivable, the journal and the statements need them.
async function archiveCustomer(req: AuthRequest, res: Response) {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const [c] = await db.select().from(loyaltyCustomersTable).where(eq(loyaltyCustomersTable.id, id));
  if (!c) { res.status(404).json({ error: "Customer not found" }); return; }
  if (id === (await sulimhaId(db))) { res.status(400).json({ error: "Sulimha Durbar is the hotel's account and cannot be archived." }); return; }
  const b = await billedCounts(db, id);
  if (isBilled(b)) {
    const parts = [b.orders && `${b.orders} bill(s)`, b.receipts && `${b.receipts} receipt(s)`, b.creditNotes && `${b.creditNotes} credit note(s)`,
      b.feeInvoices && `${b.feeInvoices} fee invoice(s)`, b.admissions && `${b.admissions} admission(s)`].filter(Boolean).join(", ") || "ledger entries";
    res.status(400).json({ error: `${c.name} has ${parts}: a billed ${c.kind === "hotel_guest" ? "guest" : c.kind === "student" ? "student" : "customer"} cannot be archived or deleted.`, billed: b });
    return;
  }
  const [row] = await db.update(loyaltyCustomersTable).set({ archived: true, archivedBy: req.user?.username ?? "user", archivedAt: new Date() }).where(eq(loyaltyCustomersTable.id, id)).returning();
  logActivity(req, { what: `Archived ${KIND_NAME[c.kind] ?? "customer"} ${c.name} (never billed)`, refType: "customer", refId: id });
  res.json(row);
}
const roleOk = (req: AuthRequest, res: Response, roles: string[], msg: string) => { if (roles.includes((req.user?.role as string | undefined) ?? "")) return true; res.status(403).json({ error: msg }); return false; };
router.delete("/loyalty/customers/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await archiveCustomer(req, res);
});
router.post("/loyalty/customers/:id/archive", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await archiveCustomer(req, res);
});
router.post("/loyalty/customers/:id/unarchive", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const [row] = await db.update(loyaltyCustomersTable).set({ archived: false, archivedBy: null, archivedAt: null }).where(eq(loyaltyCustomersTable.id, id)).returning();
  if (!row) { res.status(404).json({ error: "Customer not found" }); return; }
  logActivity(req, { what: `Brought back archived ${KIND_NAME[row.kind] ?? "customer"} ${row.name}`, refType: "customer", refId: id });
  res.json(row);
});

// 3f: a hotel guest becomes a loyalty member. A member needs a phone and an email (the email unique among members).
// The guest keeps their stays, invoices and points. 6a-fix: a student is promoted the same way (keeping enrolments and fees).
export async function promoteGuest(ex: any, id: number, phone: string | null, email: string | null, name: string | null, by: string): Promise<{ error: string; status: number } | { customer: any }> {
  const [c] = await ex.select().from(loyaltyCustomersTable).where(eq(loyaltyCustomersTable.id, id));
  if (!c) return { status: 404, error: "Customer not found" };
  if (c.kind !== "hotel_guest" && c.kind !== "student") return { status: 400, error: `${c.name} is already a loyalty member.` };
  const ph = (phone ?? c.phone ?? "").trim(), em = (email ?? c.email ?? "").trim().toLowerCase();
  if (ph.replace(/\D/g, "").length < 7) return { status: 400, error: "A loyalty member needs a phone number." };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) return { status: 400, error: "A loyalty member needs an email address." };
  const [byPhone] = await ex.select({ id: loyaltyCustomersTable.id }).from(loyaltyCustomersTable).where(and(eq(loyaltyCustomersTable.phone, ph), ne(loyaltyCustomersTable.id, id)));
  if (byPhone) return { status: 400, error: "That phone number belongs to another customer." };
  const [byEmail] = await ex.select({ id: loyaltyCustomersTable.id }).from(loyaltyCustomersTable).where(and(eq(loyaltyCustomersTable.email, em), eq(loyaltyCustomersTable.kind, "member"), ne(loyaltyCustomersTable.id, id)));
  if (byEmail) return { status: 400, error: "That email belongs to another loyalty member." };
  const [row] = await ex.update(loyaltyCustomersTable).set({ kind: "member", phone: ph, email: em, ...(name ? { name } : {}), archived: false, archivedBy: null, archivedAt: null, promotedBy: by, promotedAt: new Date() })
    .where(eq(loyaltyCustomersTable.id, id)).returning();
  return { customer: row };
}
router.post("/loyalty/customers/:id/promote", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const [was] = await db.select({ kind: loyaltyCustomersTable.kind }).from(loyaltyCustomersTable).where(eq(loyaltyCustomersTable.id, id));
  const r = await promoteGuest(db, id, req.body?.phone ?? null, req.body?.email ?? null, null, req.user?.username ?? "user");
  if ("error" in r) { res.status(r.status).json({ error: r.error }); return; }
  logActivity(req, { what: `Made ${KIND_NAME[was?.kind ?? ""] ?? "customer"} ${r.customer.name} a loyalty member`, refType: "customer", refId: id });
  res.json(r.customer);
});

export default router;

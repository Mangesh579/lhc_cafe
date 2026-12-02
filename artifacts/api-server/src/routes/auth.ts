import { Router } from "express";
import { db, usersTable, roleAreaAccessTable } from "@workspace/db";
import { AREAS, AREA, GRID_ROLES, FIXED_RULES, accessOf, defaultOf, clearAccessCache } from "../lib/access";
import { eq, and, ne, sql } from "drizzle-orm";
import { audit } from "../lib/audit";
import { hashPassword, comparePassword, signToken } from "../lib/auth";
import { authenticate, requireAdmin, type AuthRequest } from "../middlewares/auth";
import { authRateLimiter } from "../middlewares/rateLimit";
import type { Response } from "express";
import { randomUUID } from "node:crypto";

const router = Router();
// audit 2026-11-29: the roles a login may have ("disabled" keeps a removed user's history, see DELETE below)
export const ROLES = ["admin", "accountant", "supervisor", "staff", "head_chef", "head_barista", "reception", "housekeeping"]; // housekeeping: step 10 H1, Hotel page Housekeeping tab only (not used yet)
const MIN_PASSWORD = 8; // fix-pack 2026-12-01 (was 6): only new and reset passwords; existing ones stay valid
const str = (v: unknown) => (typeof v === "string" ? v : "");
const adminsBesides = async (id: number) => Number((await db.select({ n: sql<number>`count(*)::int` }).from(usersTable).where(and(eq(usersTable.role, "admin"), ne(usersTable.id, id))))[0]?.n ?? 0);

router.post("/auth/login", authRateLimiter, async (req: AuthRequest, res: Response): Promise<void> => {
  const username = str(req.body?.username).trim(), password = str(req.body?.password);
  if (!username || !password) {
    res.status(400).json({ error: "Username and password required" });
    return;
  }
  const [user] = await db.select().from(usersTable).where(eq(usersTable.username, username));
  if (!user || user.role === "disabled" || !comparePassword(password, user.passwordHash)) {
    await audit({ username: username.slice(0, 40), action: "login_failed", ip: req.ip });
    res.status(401).json({ error: "Invalid credentials" });
    return;
  }
  const token = signToken({ id: user.id, username: user.username, role: user.role, tokenVersion: user.tokenVersion });
  await audit({ username: user.username, action: "login", detail: `role ${user.role}`, ip: req.ip });
  res.json({
    user: { id: user.id, username: user.username, role: user.role, createdAt: user.createdAt },
    token,
  });
});

router.post("/auth/logout", (_req, res): void => {
  res.json({ success: true });
});

// Page access: the menu and the page guards are built from `access` (area -> view / edit)
router.get("/auth/me", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  res.json({ id: req.user!.id, username: req.user!.username, role: req.user!.role, access: await accessOf(req.user!.role) });
});

// Users > Page access (the admin): the areas, each role's access (the default or the admin's change) and the fixed rules
router.get("/auth/access", authenticate, requireAdmin, async (_req: AuthRequest, res: Response): Promise<void> => {
  const rows = await db.select().from(roleAreaAccessTable);
  const changed = new Set(rows.map(r => `${r.role}:${r.area}`));
  const roles: Record<string, any> = {};
  for (const role of GRID_ROLES) {
    const acc = await accessOf(role);
    roles[role] = Object.fromEntries(AREAS.map(a => [a.key, { ...acc[a.key], default: defaultOf(role, a), changed: changed.has(`${role}:${a.key}`) }]));
  }
  res.json({ areas: AREAS.map(({ key, label, group, levels, hint }) => ({ key, label, group, levels, hint })), roles, fixed: FIXED_RULES });
});

// Saves changes: [{ role, area, view, edit }] (edit needs view); "reset": true puts a cell back to its default.
// Each change is one audit_log line; the cache is cleared, so it applies on the user's next request.
router.patch("/auth/access", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {
  const changes = Array.isArray(req.body?.changes) ? req.body.changes : null;
  if (!changes?.length || changes.length > 500) { res.status(400).json({ error: "Send the changes: [{ role, area, view, edit }]." }); return; }
  const lines: string[] = [];
  try {
    await db.transaction(async (tx) => {
      for (const c of changes) {
        const role = String(c?.role ?? ""), area = AREA.get(String(c?.area ?? ""));
        if (role === "admin") throw new AccessError("The admin's access is fixed: the admin always has everything.");
        if (!(GRID_ROLES as readonly string[]).includes(role)) throw new AccessError(`Unknown role: ${role}.`);
        if (!area) throw new AccessError(`Unknown area: ${c?.area}. Salaries, users, voids, the VAT switches and the other fixed rules are not in the grid.`);
        const before = (await tx.select().from(roleAreaAccessTable).where(and(eq(roleAreaAccessTable.role, role), eq(roleAreaAccessTable.area, area.key))))[0];
        const old = before ? { view: before.canView, edit: before.canEdit } : defaultOf(role, area);
        if (c.reset === true) {
          if (before) await tx.delete(roleAreaAccessTable).where(and(eq(roleAreaAccessTable.role, role), eq(roleAreaAccessTable.area, area.key)));
          const d = defaultOf(role, area);
          if (d.view !== old.view || d.edit !== old.edit) lines.push(`${role}: ${area.label} back to the default (${d.edit ? "edit" : d.view ? "view" : "none"})`);
          continue;
        }
        const edit = area.levels.includes("edit") && c.edit === true;
        const view = edit || (area.levels.includes("view") && c.view === true);
        if (view === old.view && edit === old.edit) continue;
        const d = defaultOf(role, area);
        if (view === d.view && edit === d.edit) await tx.delete(roleAreaAccessTable).where(and(eq(roleAreaAccessTable.role, role), eq(roleAreaAccessTable.area, area.key)));
        else await tx.insert(roleAreaAccessTable).values({ role, area: area.key, canView: view, canEdit: edit, updatedBy: req.user!.username })
          .onConflictDoUpdate({ target: [roleAreaAccessTable.role, roleAreaAccessTable.area], set: { canView: view, canEdit: edit, updatedBy: req.user!.username, updatedAt: new Date() } });
        const word = (x: { view: boolean; edit: boolean }) => (x.edit ? "edit" : x.view ? "view" : "none");
        lines.push(`${role}: ${area.label} ${word(old)} -> ${word({ view, edit })}`);
      }
    });
  } catch (e) {
    if (e instanceof AccessError) { res.status(400).json({ error: e.message }); return; }
    throw e;
  }
  clearAccessCache();
  for (const l of lines) await audit({ username: req.user!.username, action: "page access changed", detail: l, ip: req.ip ?? null });
  res.json({ changed: lines.length, lines });
});
class AccessError extends Error {}

router.post("/auth/change-password", authRateLimiter, authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const currentPassword = str(req.body?.currentPassword), newPassword = str(req.body?.newPassword);
  if (newPassword.length < MIN_PASSWORD) { res.status(400).json({ error: `The new password needs at least ${MIN_PASSWORD} characters.` }); return; }
  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, req.user!.id));
  if (!user || !currentPassword || !comparePassword(currentPassword, user.passwordHash)) {
    res.status(401).json({ error: "Current password is incorrect" });
    return;
  }
  // Incrementing tokenVersion invalidates every previously issued token for
  // this user immediately — including the one making this very request.
  await db.update(usersTable).set({
    passwordHash: hashPassword(newPassword),
    tokenVersion: user.tokenVersion + 1,
  }).where(eq(usersTable.id, req.user!.id));

  const [updated] = await db.select().from(usersTable).where(eq(usersTable.id, req.user!.id));
  const newToken = signToken({ id: updated.id, username: updated.username, role: updated.role, tokenVersion: updated.tokenVersion });
  await audit({ username: user.username, action: "password_changed", ip: req.ip });
  res.json({ success: true, token: newToken });
});

router.get("/auth/users", authenticate, requireAdmin, async (_req, res): Promise<void> => {
  const users = await db.select({ id: usersTable.id, username: usersTable.username, role: usersTable.role, createdAt: usersTable.createdAt }).from(usersTable);
  res.json(users);
});

router.post("/auth/users", authenticate, requireAdmin, async (req, res): Promise<void> => {
  const username = str(req.body?.username).trim(), password = str(req.body?.password), role = str(req.body?.role) || "staff";
  if (!username || !password) {
    res.status(400).json({ error: "Username and password required" });
    return;
  }
  if (username.length > 40) { res.status(400).json({ error: "A username has at most 40 characters." }); return; }
  if (password.length < MIN_PASSWORD) { res.status(400).json({ error: `The password needs at least ${MIN_PASSWORD} characters.` }); return; }
  if (!ROLES.includes(role)) { res.status(400).json({ error: `Choose a role: ${ROLES.join(", ")}.` }); return; }
  const [existing] = await db.select().from(usersTable).where(eq(usersTable.username, username));
  if (existing) {
    res.status(400).json({ error: "Username already exists" });
    return;
  }
  const [user] = await db.insert(usersTable).values({ username, passwordHash: hashPassword(password), role }).returning();
  await audit({ username: (req as any).user?.username, action: "user_created", ref: user.username, detail: `role ${role}`, ip: req.ip });
  res.status(201).json({ id: user.id, username: user.username, role: user.role, createdAt: user.createdAt });
});

router.patch("/auth/users/:id", authenticate, requireAdmin, async (req, res): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const username = str(req.body?.username).trim(), role = str(req.body?.role);
  if (!username && !role) { res.status(400).json({ error: "Nothing to change: send a username or a role." }); return; }
  if (role && !ROLES.includes(role)) { res.status(400).json({ error: `Choose a role: ${ROLES.join(", ")}.` }); return; }
  const [before] = await db.select().from(usersTable).where(eq(usersTable.id, id));
  if (!before) { res.status(404).json({ error: "User not found" }); return; }
  if (before.role === "admin" && role && role !== "admin" && (await adminsBesides(id)) === 0) { res.status(400).json({ error: "This is the last admin: make someone else admin first." }); return; }
  // a role change logs the person out (their next login carries the new role)
  const [user] = await db.update(usersTable).set({ ...(username && { username }), ...(role && { role }), ...(role && role !== before.role ? { tokenVersion: before.tokenVersion + 1 } : {}) }).where(eq(usersTable.id, id)).returning();
  await audit({ username: (req as any).user?.username, action: "user_changed", ref: before.username, detail: [username && username !== before.username ? `username to ${username}` : "", role && role !== before.role ? `role ${before.role} to ${role}` : ""].filter(Boolean).join("; ") || "no change", ip: req.ip });
  res.json({ id: user.id, username: user.username, role: user.role, createdAt: user.createdAt });
});

router.delete("/auth/users/:id", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  if (id === req.user!.id) { res.status(400).json({ error: "You cannot remove your own login." }); return; }
  const [u] = await db.select().from(usersTable).where(eq(usersTable.id, id));
  if (!u) { res.status(404).json({ error: "User not found" }); return; }
  if (u.role === "admin" && (await adminsBesides(id)) === 0) { res.status(400).json({ error: "This is the last admin." }); return; }
  // audit 2026-11-29: deleting a login cascaded away its shifts and attendance; one with history is disabled instead
  const [h] = ((await db.execute(sql`SELECT (SELECT count(*) FROM attendance_punches WHERE user_id = ${id}) + (SELECT count(*) FROM attendance_comments WHERE user_id = ${id}) AS n`)) as any).rows;
  if (Number(h?.n) > 0) {
    await db.update(usersTable).set({ role: "disabled", tokenVersion: u.tokenVersion + 1, passwordHash: hashPassword(randomUUID()) }).where(eq(usersTable.id, id));
    await audit({ username: req.user?.username, action: "user_disabled", ref: u.username, ip: req.ip });
    res.json({ success: true, disabled: true, message: "This login has attendance history, so it is disabled (kept) instead of deleted." });
    return;
  }
  await db.delete(usersTable).where(eq(usersTable.id, id));
  await audit({ username: req.user?.username, action: "user_deleted", ref: u.username, detail: `role ${u.role}`, ip: req.ip });
  res.sendStatus(204);
});

router.post("/auth/users/:id/reset-password", authRateLimiter, authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const { newPassword } = req.body;
  if (typeof newPassword !== "string" || newPassword.length < MIN_PASSWORD) {
    res.status(400).json({ error: `The new password needs at least ${MIN_PASSWORD} characters.` });
    return;
  }
  const [existing] = await db.select().from(usersTable).where(eq(usersTable.id, id));
  if (!existing) { res.status(404).json({ error: "User not found" }); return; }
  // Bump tokenVersion so any device that user is logged into gets kicked out immediately
  const [user] = await db.update(usersTable).set({
    passwordHash: hashPassword(newPassword),
    tokenVersion: existing.tokenVersion + 1,
  }).where(eq(usersTable.id, id)).returning();
  await audit({ username: req.user?.username, action: "password_reset", ref: user.username, ip: req.ip });
  res.json({ success: true });
});

export default router;

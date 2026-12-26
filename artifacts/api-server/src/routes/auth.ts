import { Router } from "express";
import { isDemo } from "../lib/demo";
import { db, usersTable, irdLoginsTable, accessBundlesTable, accessBundleAreasTable, accessBundleActionsTable, accessBundleVersionsTable, roleBundlesTable, rolesTable } from "@workspace/db";
import { AREAS, AREA, GRID_ROLES, FIXED_RULES, LOCKED, BUNDLES_PER_ROLE, CONFINED, ROLE_NAME, ACTIONS, gridRolesOf, roleLabelIn, isCustomRole, customRoleKey, customRoleId, customRoleRefusal, isBuiltinRoleName, roleNameKey, BUILTIN_ROLE_NAMES, actionsOf, everydayOf, newSince, effectiveOf, accessOf, clearAccessCache, loadState, effectiveFrom, builtinAreas, builtinActions, legacyActions, levelsHash, splitLevels, sodWarnings, recommendationsFor, type Levels, type Actions } from "../lib/access";
import { eq, and, ne, sql, desc, isNull } from "drizzle-orm";
import { audit } from "../lib/audit";
import { hashPassword, comparePassword, signToken } from "../lib/auth";
import { authenticate, requireAdmin, type AuthRequest } from "../middlewares/auth";
import { authRateLimiter } from "../middlewares/rateLimit";
import type { Response } from "express";
import { IRD_ROLE, irdExpiresOn, irdExpired } from "../lib/ird";
import { nepalDay } from "../lib/ledgerData";

const router = Router();
// audit 2026-11-29: the roles a login may have ("disabled" keeps a removed user's history, see DELETE below)
export const ROLES = ["admin", "accountant", "supervisor", "staff", "head_chef", "head_barista", "reception", "housekeeping", "ird"]; // housekeeping: step 10 H1, Hotel page Housekeeping tab only (not used yet); ird: Build 5 Part D, lib/ird.ts
const MIN_PASSWORD = 8; // fix-pack 2026-12-01 (was 6): only new and reset passwords; existing ones stay valid
const str = (v: unknown) => (typeof v === "string" ? v : "");
// Build 5 Part D: an IRD login's last day: "" / null / absent = no end; else a YYYY-MM-DD that is today (Nepal) or later; false = invalid
const LAST_DAY_ERROR = "The last day is a date (YYYY-MM-DD), today or later, or empty for no end.";
function lastDay(v: unknown): string | null | false {
  if (v === undefined || v === null || v === "") return null;
  return typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && v >= nepalDay(new Date()) ? v : false;
}
// user-disable: a disabled admin is not another admin (it cannot sign in)
const adminsBesides = async (id: number) => Number((await db.select({ n: sql<number>`count(*)::int` }).from(usersTable).where(and(eq(usersTable.role, "admin"), ne(usersTable.id, id), isNull(usersTable.disabledAt))))[0]?.n ?? 0);
export const DISABLED_LOGIN = "This login is disabled. Ask the admin to enable it.";

router.post("/auth/login", authRateLimiter, async (req: AuthRequest, res: Response): Promise<void> => {
  const username = str(req.body?.username).trim(), password = str(req.body?.password);
  if (!username || !password) {
    res.status(400).json({ error: "Username and password required" });
    return;
  }
  const [user] = await db.select().from(usersTable).where(eq(usersTable.username, username));
  const ird = user?.role === IRD_ROLE; // Build 5 Part D: an IRD login's sign-ins go to Sulimha's audit trail ("sulimha ird ...")
  if (!user || user.role === "disabled" || !comparePassword(password, user.passwordHash)) {
    await audit({ username: username.slice(0, 40), action: ird ? "sulimha ird login failed" : "login_failed", ip: req.ip });
    res.status(401).json({ error: "Invalid credentials" });
    return;
  }
  // user-disable: the right password on a disabled login is told so (and logged), never signed in
  if (user.disabledAt) {
    await audit({ username: user.username, action: "login refused", detail: "the login is disabled", ip: req.ip });
    res.status(401).json({ error: DISABLED_LOGIN, disabled: true });
    return;
  }
  if (ird) {
    const last = await irdExpiresOn(user.id);
    if (irdExpired(last)) {
      await audit({ username: user.username, action: "sulimha ird login refused", detail: `the login's last day was ${last}`, ip: req.ip });
      res.status(401).json({ error: "This IRD login has expired." });
      return;
    }
  }
  // Build 14: a login whose own role was switched off (or deleted) gets a clear message, not "Invalid credentials"
  const off = await customRoleRefusal(user.role);
  if (off) {
    await audit({ username: user.username, action: "login refused", detail: off, ip: req.ip });
    res.status(401).json({ error: off, roleOff: true });
    return;
  }
  const token = signToken({ id: user.id, username: user.username, role: user.role, tokenVersion: user.tokenVersion });
  await audit({ username: user.username, action: ird ? "sulimha ird login" : "login", detail: `role ${user.role}`, ip: req.ip });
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
  res.json({ id: req.user!.id, username: req.user!.username, role: req.user!.role, roleLabel: roleLabelIn(await loadState(), req.user!.role), access: await accessOf(req.user!.role), demo: isDemo() });
});

// ── Users > Page access (the admin): bundles of area permissions given to roles (owner, 2026-12-02) ──
// Research: docs/research/access-bundles.md. Built-in bundles follow the code (read-only, copy to change); the admin's own
// bundles are versioned. Every change shows its effect on each role first (preview: true), then is saved, written to
// audit_log and applies on the next request. Separation-of-duty pairs are warned about; the admin may go ahead.
class AccessError extends Error { constructor(message: string, public status = 400, public extra: Record<string, unknown> = {}) { super(message); } }
// a page's access in words: none, view or edit, and the other actions (Build 11): "edit + delete", "view + approve"
const word = (x: { view: boolean; edit: boolean; acts: string[] }) => {
  const base = x.edit ? "edit" : x.view ? "view" : "none";
  const extra = x.acts.filter(a => a !== "view" && !(x.edit && (a === "add" || a === "change")));
  return [base, ...extra].join(" + ");
};

// Build 11: the screen sends grants { area: [actions] }, stored as the level (edit when Add and Change are both ticked,
// else view) and the other actions. The old body (areas: { area: view | edit }) keeps its old meaning: Edit with the
// actions it included before Build 11.
type Grants = { areas: Levels; actions: Actions };
function readGrants(body: any, cur?: Grants): Grants {
  if (body.grants !== undefined) {
    if (!body.grants || typeof body.grants !== "object") throw new AccessError("Send the grants: { page: [actions] }.");
    const areas: Levels = {}, actions: Actions = {};
    for (const [k, raw] of Object.entries(body.grants as Record<string, unknown>)) {
      const a = AREA.get(k);
      if (!a) throw new AccessError(`Unknown page: ${k}. The admin's own actions (users, voids, the VAT switches...) are not in bundles.`);
      const list = Array.isArray(raw) ? [...new Set(raw.map(String))] : [];
      const bad = list.find(x => !actionsOf(a).includes(x));
      if (bad) throw new AccessError(`${a.label} has no action "${bad}".`);
      if (!list.length) continue;
      const every = everydayOf(a);
      const edit = every.length > 0 && every.every(x => list.includes(x));
      areas[k] = edit ? "edit" : "view"; // any action brings View with it
      const extra = list.filter(x => x !== "view" && !(edit && every.includes(x)));
      if (extra.length) actions[k] = extra;
    }
    return { areas, actions };
  }
  if (body.areas !== undefined) {
    // the old body (levels only): Edit with its same actions, and the page actions the bundle had on pages it keeps
    const areas = readLevels(body.areas), actions = legacyActions(areas);
    for (const [k, xs] of Object.entries(cur?.actions ?? {})) {
      const own = areas[k] ? xs.filter(x => Object.keys(AREA.get(k)?.acts ?? {}).includes(x)) : [];
      if (own.length) actions[k] = [...new Set([...(actions[k] ?? []), ...own])];
    }
    return { areas, actions };
  }
  return cur ?? { areas: {}, actions: {} };
}
function readLevels(raw: unknown): Levels {
  if (!raw || typeof raw !== "object") throw new AccessError("Send the areas: { area: \"view\" | \"edit\" }.");
  const out: Levels = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const a = AREA.get(k);
    if (!a) throw new AccessError(`Unknown area: ${k}. Users, voids, the VAT switches and the other fixed rules are not in bundles.`);
    if (v === null || v === "" || v === "none") continue;
    if (v !== "view" && v !== "edit") throw new AccessError(`${a.label}: choose view or edit.`);
    out[k] = v === "edit" && a.levels.includes("edit") ? "edit" : a.levels.includes("view") ? "view" : "edit";
  }
  return out;
}
// Each role's access before and after a change, the lines that differ, and the separation-of-duty warnings it adds.
// newBundle: a bundle not made yet (the role's "(extra)" bundle on first use), counted as given to change.role.
// For a change to one role, roleAccess lists that role's whole access before and after; reason says why nothing changes.
const NEW_ID = -1;
function impact(state: Awaited<ReturnType<typeof loadState>>, change: { bundleId?: number; grants?: Grants; role?: string; bundleIds?: number[]; newBundle?: Grants }) {
  const after = { ...state, bundles: new Map(state.bundles) };
  if (change.bundleId != null && change.grants) after.bundles.set(change.bundleId, { ...state.bundles.get(change.bundleId)!, ...change.grants, raw: undefined });
  let ids = change.bundleIds;
  if (change.newBundle && change.role) {
    after.bundles.set(NEW_ID, { id: NEW_ID, builtinKey: null, name: "new", ...change.newBundle } as any);
    ids = [...(ids ?? state.roles.get(change.role) ?? []), NEW_ID];
  }
  const lines: string[] = [], warnings: string[] = [];
  let roleAccess: { role: string; label: string; areas: { area: string; label: string; before: string; after: string }[] } | undefined;
  const label = (r: string) => roleLabelIn(state, r);
  for (const role of gridRolesOf(state)) {
    const was = effectiveFrom(state, role);
    const now = effectiveFrom(after, role, change.role === role ? ids : undefined);
    for (const a of AREAS) if (word(was[a.key]) !== word(now[a.key])) lines.push(`${label(role)}: ${a.label} ${word(was[a.key])} → ${word(now[a.key])}`);
    const before = new Set(sodWarnings(was));
    for (const w of sodWarnings(now)) if (!before.has(w)) warnings.push(`${label(role)}: ${w}`);
    if (change.role === role) roleAccess = { role, label: label(role), areas: AREAS.map(a => ({ area: a.key, label: a.label, before: word(was[a.key]), after: word(now[a.key]) })).filter(x => x.before !== "none" || x.after !== "none") };
  }
  let reason: string | null = null;
  if (!lines.length) {
    if (change.bundleId != null && !change.role && !gridRolesOf(state).some(r => state.roles.get(r)?.includes(change.bundleId!))) reason = "This bundle is not given to any role, so no one's access changes. It applies once a role is given it.";
    else if (change.role) reason = `${label(change.role)} already has this access (from its other bundles), so nothing changes for it.`;
    else reason = "The roles that have this bundle already have this access from their other bundles, so nothing changes.";
  }
  return { lines, warnings, reason, ...(roleAccess ? { roleAccess } : {}) };
}
async function runAccess(res: Response, fn: () => Promise<unknown>) {
  try { res.json(await fn()); }
  catch (e) { if (e instanceof AccessError) { res.status(e.status).json({ error: e.message, ...e.extra }); return; } throw e; }
}
async function saveVersion(tx: any, id: number, user: string) {
  const [b] = await tx.select().from(accessBundlesTable).where(eq(accessBundlesTable.id, id));
  const rows = await tx.select().from(accessBundleAreasTable).where(eq(accessBundleAreasTable.bundleId, id));
  const acts = await tx.select().from(accessBundleActionsTable).where(eq(accessBundleActionsTable.bundleId, id));
  const actions: Actions = {};
  for (const r of acts) (actions[r.area] ??= []).push(r.action);
  await tx.insert(accessBundleVersionsTable).values({ bundleId: id, version: b.version, name: b.name, description: b.description, areas: Object.fromEntries(rows.map((r: any) => [r.area, r.level])), actions, savedBy: user });
}
async function writeAreas(tx: any, id: number, g: Grants) {
  await tx.delete(accessBundleAreasTable).where(eq(accessBundleAreasTable.bundleId, id));
  await tx.delete(accessBundleActionsTable).where(eq(accessBundleActionsTable.bundleId, id));
  const rows = Object.entries(g.areas).map(([area, level]) => ({ bundleId: id, area, level }));
  if (rows.length) await tx.insert(accessBundleAreasTable).values(rows);
  const acts = Object.entries(g.actions).flatMap(([area, xs]) => xs.map(action => ({ bundleId: id, area, action })));
  if (acts.length) await tx.insert(accessBundleActionsTable).values(acts);
}
async function logAll(user: string, ip: string | null, lines: string[]) { for (const l of lines) await audit({ username: user, action: "page access changed", detail: l, ip }); }

// Everything the screen needs: areas, bundles (with who uses them), each role's bundles, access, sources and suggestions
router.get("/auth/access", authenticate, requireAdmin, async (_req: AuthRequest, res: Response): Promise<void> => {
  const state = await loadState();
  const meta = new Map((await db.select().from(accessBundlesTable)).map(b => [b.id, b]));
  const bundles = [...state.bundles.values()].map(b => {
    const m = meta.get(b.id)!;
    const baseNow = m.basedOn ? levelsHash(builtinAreas(m.basedOn), builtinActions(m.basedOn)) : null;
    // the old hash (before Build 11) had no actions: a copy made then is compared without them
    const changed = !!(m.basedOn && m.basedOnHash && baseNow !== m.basedOnHash && levelsHash(builtinAreas(m.basedOn)) !== m.basedOnHash);
    const e = effectiveOf([b.areas], [b.actions]);
    const fresh = b.builtinKey ? {} : Object.fromEntries(AREAS.map(a => [a.key, newSince(a, e[a.key].acts, new Date(m.updatedAt ?? m.createdAt))]).filter(([, x]) => x.length));
    return { id: b.id, name: b.name, description: m.description, builtIn: !!b.builtinKey, areas: b.areas, actions: b.actions, access: e, newSince: fresh, warnings: sodWarnings(e), version: m.version, basedOn: m.basedOn,
      basedOnChanged: changed, roles: gridRolesOf(state).filter(r => state.roles.get(r)?.includes(b.id)), updatedBy: m.updatedBy ?? m.createdBy, updatedAt: m.updatedAt ?? m.createdAt };
  }).sort((a, b) => Number(b.builtIn) - Number(a.builtIn) || a.name.localeCompare(b.name));
  const roles: Record<string, any> = {};
  for (const role of gridRolesOf(state)) {
    const ids = state.roles.get(role) ?? [];
    const e = effectiveFrom(state, role);
    // which bundles give each page, and what ("Cashier (view + delete)")
    const source = Object.fromEntries(AREAS.map(a => [a.key, ids.map(id => state.bundles.get(id)).filter(b => b && (b.areas[a.key] || b.actions[a.key]?.length)).map(b => `${b!.name} (${[b!.areas[a.key] ?? "view", ...(b!.actions[a.key] ?? [])].join(" + ")})`)]));
    const c = state.custom.get(role); // Build 14: a custom role, with its own name, description and switch
    roles[role] = { label: roleLabelIn(state, role), bundleIds: ids, access: e, source, confined: CONFINED[role] ?? null,
      ...(c ? { custom: true, id: c.id, description: c.description, active: c.active, basedOn: c.basedOn } : {}),
      recommendations: recommendationsFor(role, e).map(r => ({ ...r, label: AREA.get(r.area)!.label, forLabel: AREA.get(r.forArea)!.label })), warnings: sodWarnings(e) };
  }
  res.json({ areas: AREAS.map(a => ({ key: a.key, label: a.label, group: a.group, levels: a.levels, hint: a.hint, actions: actionsOf(a) })), actions: ACTIONS, bundles, roles, fixed: FIXED_RULES, locked: LOCKED, perRole: BUNDLES_PER_ROLE });
});

// A new bundle (empty, or a copy of another with copyFrom)
router.post("/auth/bundles", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {
  await runAccess(res, async () => {
    const b = req.body ?? {};
    const name = String(b.name ?? "").trim().slice(0, 80);
    if (!name) throw new AccessError("Name the bundle.");
    const state = await loadState();
    let grants = readGrants(b);
    let basedOn: string | null = null, basedOnHash: string | null = null;
    if (b.copyFrom != null) {
      const src = state.bundles.get(Number(b.copyFrom));
      if (!src) throw new AccessError("The bundle to copy was not found.", 404);
      grants = { areas: { ...src.areas }, actions: structuredClone(src.actions) };
      basedOn = src.builtinKey ?? null; basedOnHash = src.builtinKey ? levelsHash(src.areas, src.actions) : null;
    }
    const id = await db.transaction(async (tx) => {
      const [row] = await tx.insert(accessBundlesTable).values({ name, description: String(b.description ?? "").trim().slice(0, 300) || null, basedOn, basedOnHash, createdBy: req.user!.username }).onConflictDoNothing().returning();
      if (!row) throw new AccessError(`A bundle called "${name}" exists already.`, 409);
      await writeAreas(tx, row.id, grants);
      await saveVersion(tx, row.id, req.user!.username);
      return row.id;
    });
    clearAccessCache();
    await logAll(req.user!.username, req.ip ?? null, [`bundle "${name}" created${b.copyFrom != null ? ` as a copy of "${state.bundles.get(Number(b.copyFrom))?.name}"` : ""}`]);
    return { id };
  });
});

// Edit a bundle (name, description, areas). preview: true answers what changes for each role, without saving.
router.patch("/auth/bundles/:id", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {
  await runAccess(res, async () => {
    const id = Number(req.params.id), b = req.body ?? {};
    const state = await loadState();
    const cur = state.bundles.get(id);
    if (!cur) throw new AccessError("Bundle not found.", 404);
    if (cur.builtinKey) throw new AccessError("A built-in bundle follows the app and cannot be changed. Make a copy and change the copy.");
    const grants = readGrants(b, { areas: cur.areas, actions: cur.actions });
    const name = b.name !== undefined ? String(b.name).trim().slice(0, 80) : cur.name;
    if (!name) throw new AccessError("Name the bundle.");
    const effect = impact(state, { bundleId: id, grants });
    if (b.preview === true) return effect;
    if (effect.warnings.length && b.confirmWarnings !== true) throw new AccessError("Separation of duties: confirm to go ahead.", 409, { warnings: effect.warnings, lines: effect.lines });
    await db.transaction(async (tx) => {
      const [m] = await tx.select().from(accessBundlesTable).where(eq(accessBundlesTable.id, id)).for("update");
      await tx.update(accessBundlesTable).set({ name, description: b.description !== undefined ? (String(b.description).trim().slice(0, 300) || null) : m.description, version: m.version + 1, updatedBy: req.user!.username, updatedAt: new Date() }).where(eq(accessBundlesTable.id, id));
      await writeAreas(tx, id, grants);
      await saveVersion(tx, id, req.user!.username);
    }).catch(e => { if (String(e?.cause?.code ?? e?.code) === "23505") throw new AccessError(`A bundle called "${name}" exists already.`, 409); throw e; });
    clearAccessCache();
    await logAll(req.user!.username, req.ip ?? null, [`bundle "${name}" saved`, ...effect.lines, ...effect.warnings.map(w => `confirmed despite separation of duties: ${w}`)]);
    return { saved: true, ...effect };
  });
});

router.delete("/auth/bundles/:id", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {
  await runAccess(res, async () => {
    const id = Number(req.params.id);
    const state = await loadState();
    const cur = state.bundles.get(id);
    if (!cur) throw new AccessError("Bundle not found.", 404);
    if (cur.builtinKey) throw new AccessError("A built-in bundle cannot be deleted.");
    const users = gridRolesOf(state).filter(r => state.roles.get(r)?.includes(id));
    if (users.length) throw new AccessError(`Still given to ${users.map(r => roleLabelIn(state, r)).join(", ")}. Take it off those roles first.`);
    await db.delete(accessBundlesTable).where(eq(accessBundlesTable.id, id));
    clearAccessCache();
    await logAll(req.user!.username, req.ip ?? null, [`bundle "${cur.name}" deleted`]);
    return { deleted: true };
  });
});

router.get("/auth/bundles/:id/versions", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {
  res.json(await db.select().from(accessBundleVersionsTable).where(eq(accessBundleVersionsTable.bundleId, Number(req.params.id))).orderBy(desc(accessBundleVersionsTable.version)));
});
// Restore an old version: saved as a new version (nothing is lost)
router.post("/auth/bundles/:id/restore", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {
  await runAccess(res, async () => {
    const id = Number(req.params.id);
    const [v] = await db.select().from(accessBundleVersionsTable).where(and(eq(accessBundleVersionsTable.bundleId, id), eq(accessBundleVersionsTable.version, Number(req.body?.version))));
    if (!v) throw new AccessError("That version was not found.", 404);
    const state = await loadState();
    const areas = splitLevels(v.areas as Levels); // Build 10: a version from before the stock split gives its old level on both departments
    // Build 11: a version saved before the actions (actions null) keeps what its Edit included then
    const grants: Grants = { areas, actions: v.actions ? (v.actions as Actions) : legacyActions(areas) };
    const effect = impact(state, { bundleId: id, grants });
    if (req.body?.preview === true) return effect;
    if (effect.warnings.length && req.body?.confirmWarnings !== true) throw new AccessError("Separation of duties: confirm to go ahead.", 409, { warnings: effect.warnings, lines: effect.lines });
    await db.transaction(async (tx) => {
      const [m] = await tx.select().from(accessBundlesTable).where(eq(accessBundlesTable.id, id)).for("update");
      await tx.update(accessBundlesTable).set({ version: m.version + 1, updatedBy: req.user!.username, updatedAt: new Date() }).where(eq(accessBundlesTable.id, id));
      await writeAreas(tx, id, grants);
      await saveVersion(tx, id, req.user!.username);
    });
    clearAccessCache();
    await logAll(req.user!.username, req.ip ?? null, [`bundle "${state.bundles.get(id)?.name}" restored to version ${v.version}`, ...effect.lines]);
    return { saved: true, ...effect };
  });
});

// The bundles a role has (the whole list). preview: true answers the effect without saving.
router.put("/auth/roles/:role/bundles", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {
  await runAccess(res, async () => {
    const role = String(req.params.role);
    if (role === "admin") throw new AccessError("The admin's access is fixed: the admin always has everything.");
    const ids = [...new Set((Array.isArray(req.body?.bundleIds) ? req.body.bundleIds : []).map(Number))] as number[];
    const state = await loadState();
    if (!gridRolesOf(state).includes(role)) throw new AccessError(`Unknown role: ${role}.`);
    if (ids.some(id => !state.bundles.has(id))) throw new AccessError("A bundle was not found.", 404);
    if (ids.length > BUNDLES_PER_ROLE) throw new AccessError(`A role can have at most ${BUNDLES_PER_ROLE} bundles. Combine some into one.`);
    const effect = impact(state, { role, bundleIds: ids });
    if (req.body?.preview === true) return effect;
    if (effect.warnings.length && req.body?.confirmWarnings !== true) throw new AccessError("Separation of duties: confirm to go ahead.", 409, { warnings: effect.warnings, lines: effect.lines });
    await db.transaction(async (tx) => {
      await tx.delete(roleBundlesTable).where(eq(roleBundlesTable.role, role));
      if (ids.length) await tx.insert(roleBundlesTable).values(ids.map(bundleId => ({ role, bundleId, assignedBy: req.user!.username })));
    });
    clearAccessCache();
    await logAll(req.user!.username, req.ip ?? null, [`${roleLabelIn(state, role)} given: ${ids.map(id => state.bundles.get(id)!.name).join(", ") || "no bundle"}`, ...effect.lines, ...effect.warnings.map(w => `confirmed despite separation of duties: ${w}`)]);
    return { saved: true, ...effect };
  });
});

// One click on a recommendation: the area goes into the role's own "<Role> (extra)" bundle (made and given on first use)
router.post("/auth/roles/:role/add-area", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {
  await runAccess(res, async () => {
    const role = String(req.params.role), area = AREA.get(String(req.body?.area ?? "")), level = req.body?.level === "edit" ? "edit" : "view";
    const state = await loadState();
    if (!gridRolesOf(state).includes(role)) throw new AccessError(`Unknown role: ${role}.`);
    if (!area) throw new AccessError("Unknown area.");
    const roleName = roleLabelIn(state, role);
    if (CONFINED[role] && !CONFINED[role].includes(area.key)) throw new AccessError(`${roleName} works only on its own screens (a fixed rule): ${area.label} would not open for it.`);
    const name = `${roleName} (extra)`;
    let bundle = [...state.bundles.values()].find(b => b.name === name && !b.builtinKey);
    const areas: Levels = { ...(bundle?.areas ?? {}), [area.key]: level === "edit" && area.levels.includes("edit") ? "edit" : "view" };
    const grants: Grants = { areas, actions: structuredClone(bundle?.actions ?? {}) };
    const ids = [...new Set([...(state.roles.get(role) ?? []), ...(bundle ? [bundle.id] : [])])];
    if (!bundle && ids.length >= BUNDLES_PER_ROLE) throw new AccessError(`${roleName} has ${BUNDLES_PER_ROLE} bundles already.`);
    // the bundle exists: its new areas, and given to the role if it was not; no bundle yet: counted as a new one given to the role
    const effect = bundle
      ? impact(state, { bundleId: bundle.id, grants, role, bundleIds: ids })
      : impact(state, { role, bundleIds: ids, newBundle: grants });
    if (req.body?.preview === true) return effect;
    if (effect.warnings.length && req.body?.confirmWarnings !== true) throw new AccessError("Separation of duties: confirm to go ahead.", 409, { warnings: effect.warnings, lines: effect.lines });
    await db.transaction(async (tx) => {
      let id = bundle?.id;
      if (!id) [{ id }] = await tx.insert(accessBundlesTable).values({ name, description: `Pages added to ${roleName} from the suggestions.`, createdBy: req.user!.username }).returning();
      else await tx.update(accessBundlesTable).set({ version: sql`${accessBundlesTable.version} + 1`, updatedBy: req.user!.username, updatedAt: new Date() }).where(eq(accessBundlesTable.id, id));
      await writeAreas(tx, id!, grants);
      await saveVersion(tx, id!, req.user!.username);
      await tx.insert(roleBundlesTable).values({ role, bundleId: id!, assignedBy: req.user!.username }).onConflictDoNothing();
    });
    clearAccessCache();
    await logAll(req.user!.username, req.ip ?? null, [`${name}: ${area.label} ${level} added (suggested)`, ...effect.lines, ...effect.warnings.map(w => `confirmed despite separation of duties: ${w}`)]);
    return { saved: true, ...effect };
  });
});

// ── Build 14: roles with the café's own names (Users > Roles; the admin's, on the locked list with users and bundles) ──
// A custom role ("custom:<id>") has only what its bundles give: never the admin, the locked list, the IRD login or the hotel
// confinement. Its name is 2 to 40 characters, unique whatever the capitals and spaces, and not a built-in role's name.
// Every change is written to audit_log ("page access changed": Users > Activity shows it) and kept in row_history.
const ROLE_LIST_WORDS = `Choose a role: ${ROLES.join(", ")}, or one of your own roles.`;
async function roleError(role: string): Promise<string | null> {
  if (ROLES.includes(role)) return null;
  if (!isCustomRole(role)) return ROLE_LIST_WORDS;
  const c = (await loadState()).custom.get(role);
  if (!c) return "That role was not found. Choose another role.";
  return c.active ? null : `The role "${c.name}" is switched off. Switch it on first (Users > Roles), or choose another role.`;
}
// Build 15 (E3): giving a login a custom role locks the role's row (FOR SHARE) in the same transaction as the user write, so a
// delete of the role (FOR UPDATE, then counting its logins) either waits and sees the new login, or has already removed the row
// and the login is refused. Read from the table, not the access cache, so a role switched off a moment ago is refused too.
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
async function lockRoleFor(tx: Tx, role: string): Promise<string | null> {
  if (!isCustomRole(role)) return null;
  const [r] = ((await tx.execute(sql`SELECT name, active FROM roles WHERE id = ${customRoleId(role)} FOR SHARE`)) as any).rows as { name: string; active: boolean }[];
  if (!r) return "That role no longer exists (it was deleted). Choose another role.";
  return r.active ? null : `The role "${r.name}" is switched off. Switch it on first (Users > Roles), or choose another role.`;
}
class RoleRefused extends Error {}
// the role in an audit line: the built-in key as before ("staff"), a custom role by its name in quotes
async function roleWord(role: string) { return isCustomRole(role) ? `"${roleLabelIn(await loadState(), role)}"` : role; }
const cleanRoleName = (v: unknown) => String(v ?? "").trim().replace(/\s+/g, " ");
function roleNameError(name: string, state: Awaited<ReturnType<typeof loadState>>, self?: string): string | null {
  if (name.length < 2 || name.length > 40) return "A role's name has 2 to 40 characters.";
  if (isBuiltinRoleName(name)) return `"${name}" is the name of a built-in role. Choose another name.`;
  const twin = [...state.custom.values()].find(r => r.key !== self && roleNameKey(r.name) === roleNameKey(name));
  return twin ? `There is a role called "${twin.name}" already.` : null;
}
const usersOn = async (role: string) => Number((await db.select({ n: sql<number>`count(*)::int` }).from(usersTable).where(eq(usersTable.role, role)))[0]?.n ?? 0);
const dupName = (e: any) => String(e?.cause?.code ?? e?.code) === "23505";

router.get("/auth/roles", authenticate, requireAdmin, async (_req: AuthRequest, res: Response): Promise<void> => {
  const state = await loadState();
  const counts = new Map((await db.select({ role: usersTable.role, n: sql<number>`count(*)::int` }).from(usersTable).groupBy(usersTable.role)).map(r => [r.role, Number(r.n)]));
  const bundlesOf = (r: string) => (state.roles.get(r) ?? []).map(id => ({ id, name: state.bundles.get(id)?.name ?? "" }));
  res.json({
    roles: gridRolesOf(state).filter(isCustomRole).map(k => { const r = state.custom.get(k)!;
      return { ...r, users: counts.get(k) ?? 0, bundles: bundlesOf(k), warnings: sodWarnings(effectiveFrom(state, k)), basedOnLabel: r.basedOn ? roleLabelIn(state, r.basedOn) : null }; }),
    builtIn: GRID_ROLES.map(k => ({ key: k, name: ROLE_NAME[k], users: counts.get(k) ?? 0, bundles: bundlesOf(k), confined: !!CONFINED[k] })),
  });
});

// A new role, empty or a copy of a built-in role's bundles (copyFrom: "staff"); confirmWarnings for separation of duties
router.post("/auth/roles", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {
  await runAccess(res, async () => {
    const b = req.body ?? {}, name = cleanRoleName(b.name), description = String(b.description ?? "").trim().slice(0, 300) || null;
    const state = await loadState();
    { const bad = roleNameError(name, state); if (bad) throw new AccessError(bad); }
    const from = b.copyFrom ? String(b.copyFrom) : null;
    if (from && !(GRID_ROLES as readonly string[]).includes(from)) throw new AccessError(from === "admin" || from === IRD_ROLE ? "The admin and the IRD login cannot be copied: their access is fixed in the app." : `Unknown role to copy: ${from}.`);
    // the built-in role's bundles now (its standard bundle when it has none of its own)
    const std = from ? [...state.bundles.values()].find(x => x.builtinKey === `std:${from}`)?.id : undefined;
    const ids = from ? (state.roles.get(from) ?? (std ? [std] : [])) : [];
    const warnings = sodWarnings(effectiveOf(...fromIds(state, ids)));
    if (warnings.length && b.confirmWarnings !== true) throw new AccessError("Separation of duties: confirm to go ahead.", 409, { warnings: warnings.map(w => `${name}: ${w}`), lines: [] });
    const row = await db.transaction(async (tx) => {
      const [r] = await tx.insert(rolesTable).values({ name, description, basedOn: from, createdBy: req.user!.username }).returning();
      if (ids.length) await tx.insert(roleBundlesTable).values(ids.map(bundleId => ({ role: customRoleKey(r.id), bundleId, assignedBy: req.user!.username })));
      return r;
    }).catch(e => { if (dupName(e)) throw new AccessError(`There is a role called "${name}" already.`, 409); throw e; });
    clearAccessCache();
    const given = ids.map(id => state.bundles.get(id)!.name).join(", ");
    await logAll(req.user!.username, req.ip ?? null, [`role "${name}" created${from ? ` as a copy of ${ROLE_NAME[from]} (${given || "no bundle"})` : " with no bundle"}`,
      ...warnings.map(w => `confirmed despite separation of duties: ${name}: ${w}`)]);
    const note = from && CONFINED[from] ? `${ROLE_NAME[from]} works only on its hotel screens; "${name}" is not kept to them: it opens every page its bundles give.` : null;
    return { id: row.id, key: customRoleKey(row.id), name, note };
  });
});
function fromIds(state: Awaited<ReturnType<typeof loadState>>, ids: number[]): [Levels[], Actions[]] {
  const bs = ids.map(id => state.bundles.get(id));
  return [bs.map(x => x?.areas ?? {}), bs.map(x => x?.actions ?? {})];
}

// Rename, describe, switch off or on (its logins are refused at once while it is off)
router.patch("/auth/roles/:id", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {
  await runAccess(res, async () => {
    const key = customRoleKey(Number(req.params.id)), b = req.body ?? {};
    const state = await loadState(), cur = state.custom.get(key);
    if (!cur) throw new AccessError("Role not found.", 404);
    const name = b.name !== undefined ? cleanRoleName(b.name) : cur.name;
    if (name !== cur.name) { const bad = roleNameError(name, state, key); if (bad) throw new AccessError(bad); }
    const description = b.description !== undefined ? (String(b.description).trim().slice(0, 300) || null) : cur.description;
    const active = b.active !== undefined ? b.active === true : cur.active;
    if (name === cur.name && description === cur.description && active === cur.active) throw new AccessError("Nothing to change.");
    await db.update(rolesTable).set({ name, description, active, updatedBy: req.user!.username, updatedAt: new Date() }).where(eq(rolesTable.id, cur.id))
      .catch(e => { if (dupName(e)) throw new AccessError(`There is a role called "${name}" already.`, 409); throw e; });
    clearAccessCache();
    const n = await usersOn(key), logins = `${n} login${n === 1 ? "" : "s"}`;
    await logAll(req.user!.username, req.ip ?? null, [
      ...(name !== cur.name ? [`role "${cur.name}" renamed to "${name}"`] : []),
      ...(description !== cur.description ? [`role "${name}": description changed`] : []),
      ...(active !== cur.active ? [active ? `role "${name}" switched on (${logins} can sign in again)` : `role "${name}" switched off (${logins} cannot sign in while it is off)`] : []),
    ]);
    return { id: cur.id, key, name, description, active, users: n };
  });
});

// Delete: only a role no login has (its bundles stay; they are only taken off it)
router.delete("/auth/roles/:id", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {
  await runAccess(res, async () => {
    const id = Number(req.params.id), key = customRoleKey(id);
    if (!Number.isInteger(id) || id <= 0) throw new AccessError("Role not found.", 404);
    // Build 15 (E3): the check that no login has the role and the delete are one transaction holding the role's row (FOR UPDATE),
    // so a login given the role at the same moment either commits first (and is counted here) or is refused (see lockRoleFor)
    const cur = await db.transaction(async (tx) => {
      const [row] = ((await tx.execute(sql`SELECT id, name FROM roles WHERE id = ${id} FOR UPDATE`)) as any).rows as { id: number; name: string }[];
      if (!row) throw new AccessError("Role not found.", 404);
      const [c] = ((await tx.execute(sql`SELECT count(*)::int AS n FROM users WHERE role = ${key}`)) as any).rows as { n: number }[];
      const n = Number(c?.n ?? 0);
      if (n > 0) throw new AccessError(`${n} login${n === 1 ? " has" : "s have"} the role "${row.name}". Give ${n === 1 ? "it" : "them"} another role first, or switch the role off instead.`, 409);
      await tx.delete(roleBundlesTable).where(eq(roleBundlesTable.role, key));
      await tx.delete(rolesTable).where(eq(rolesTable.id, id));
      return row;
    });
    clearAccessCache();
    await logAll(req.user!.username, req.ip ?? null, [`role "${cur.name}" deleted`]);
    return { deleted: true };
  });
});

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
  const users = await db.select({ id: usersTable.id, username: usersTable.username, role: usersTable.role, createdAt: usersTable.createdAt, disabledAt: usersTable.disabledAt, disabledBy: usersTable.disabledBy }).from(usersTable);
  // Build 5 Part D: an IRD login's last day (read only when there is one, so the list never depends on migration 060)
  const last = users.some(u => u.role === IRD_ROLE) ? new Map((await db.select().from(irdLoginsTable)).map(r => [r.userId, r.expiresOn])) : new Map();
  const state = await loadState(); // Build 14: each login's role in words, custom roles marked
  res.json(users.map(u => ({ ...u, roleLabel: roleLabelIn(state, u.role), ...(isCustomRole(u.role) ? { customRole: true, roleActive: !!state.custom.get(u.role)?.active } : {}),
    ...(u.role === IRD_ROLE ? { expiresOn: last.get(u.id) ?? null } : {}) })));
});

router.post("/auth/users", authenticate, requireAdmin, async (req, res): Promise<void> => {
  const username = str(req.body?.username).trim(), password = str(req.body?.password), role = str(req.body?.role) || "staff";
  if (!username || !password) {
    res.status(400).json({ error: "Username and password required" });
    return;
  }
  if (username.length > 40) { res.status(400).json({ error: "A username has at most 40 characters." }); return; }
  if (password.length < MIN_PASSWORD) { res.status(400).json({ error: `The password needs at least ${MIN_PASSWORD} characters.` }); return; }
  { const bad = await roleError(role); if (bad) { res.status(400).json({ error: bad }); return; } }
  const [existing] = await db.select().from(usersTable).where(eq(usersTable.username, username));
  if (existing) {
    res.status(400).json({ error: "Username already exists" });
    return;
  }
  if (role !== IRD_ROLE) {
    let user: typeof usersTable.$inferSelect;
    try {
      [user] = await db.transaction(async tx => {
        const bad = await lockRoleFor(tx, role);
        if (bad) throw new RoleRefused(bad);
        return tx.insert(usersTable).values({ username, passwordHash: hashPassword(password), role }).returning();
      });
    } catch (e) { if (e instanceof RoleRefused) { res.status(400).json({ error: e.message }); return; } throw e; }
    await audit({ username: (req as any).user?.username, action: "user_created", ref: user.username, detail: `role ${await roleWord(role)}`, ip: req.ip });
    res.status(201).json({ id: user.id, username: user.username, role: user.role, createdAt: user.createdAt });
    return;
  }
  const expiresOn = lastDay(req.body?.expiresOn);
  if (expiresOn === false) { res.status(400).json({ error: LAST_DAY_ERROR }); return; }
  const by = (req as any).user?.username ?? null;
  const user = await db.transaction(async tx => {
    const [u] = await tx.insert(usersTable).values({ username, passwordHash: hashPassword(password), role }).returning();
    await tx.insert(irdLoginsTable).values({ userId: u.id, expiresOn, updatedBy: by });
    return u;
  });
  await audit({ username: by, action: "user_created", ref: user.username, detail: `role ird, last day ${expiresOn ?? "none"}`, ip: req.ip });
  res.status(201).json({ id: user.id, username: user.username, role: user.role, createdAt: user.createdAt, expiresOn });
});

router.patch("/auth/users/:id", authenticate, requireAdmin, async (req, res): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const username = str(req.body?.username).trim(), role = str(req.body?.role);
  const expiryGiven = req.body?.expiresOn !== undefined; // Build 5 Part D: an IRD login's last day ("" or null = no end)
  if (!username && !role && !expiryGiven) { res.status(400).json({ error: "Nothing to change: send a username or a role." }); return; }
  if (role) { const bad = await roleError(role); if (bad) { res.status(400).json({ error: bad }); return; } }
  const [before] = await db.select().from(usersTable).where(eq(usersTable.id, id));
  if (!before) { res.status(404).json({ error: "User not found" }); return; }
  if (before.role === "admin" && role && role !== "admin" && (await adminsBesides(id)) === 0) { res.status(400).json({ error: "This is the last admin: make someone else admin first." }); return; }
  const finalRole = role || before.role, irdTouched = finalRole === IRD_ROLE || before.role === IRD_ROLE;
  if (!irdTouched) {
    if (!username && !role) { res.status(400).json({ error: "Nothing to change: send a username or a role." }); return; }
    // a role change logs the person out (their next login carries the new role)
    let user: typeof usersTable.$inferSelect;
    try {
      [user] = await db.transaction(async tx => {
        const bad = role && role !== before.role ? await lockRoleFor(tx, role) : null;
        if (bad) throw new RoleRefused(bad);
        return tx.update(usersTable).set({ ...(username && { username }), ...(role && { role }), ...(role && role !== before.role ? { tokenVersion: before.tokenVersion + 1 } : {}) }).where(eq(usersTable.id, id)).returning();
      });
    } catch (e) { if (e instanceof RoleRefused) { res.status(400).json({ error: e.message }); return; } throw e; }
    await audit({ username: (req as any).user?.username, action: "user_changed", ref: before.username, detail: [username && username !== before.username ? `username to ${username}` : "", role && role !== before.role ? `role ${await roleWord(before.role)} to ${await roleWord(role)}` : ""].filter(Boolean).join("; ") || "no change", ip: req.ip });
    res.json({ id: user.id, username: user.username, role: user.role, createdAt: user.createdAt });
    return;
  }
  // Build 5 Part D: a login becoming, staying or leaving "ird" keeps its ird_logins row in step, in one transaction
  const expiresOn = expiryGiven ? lastDay(req.body.expiresOn) : finalRole === IRD_ROLE && before.role === IRD_ROLE ? await irdExpiresOn(id) : null;
  if (expiresOn === false) { res.status(400).json({ error: LAST_DAY_ERROR }); return; }
  const by = (req as any).user?.username ?? null, wasLast = before.role === IRD_ROLE ? await irdExpiresOn(id) : null;
  const user = await db.transaction(async tx => {
    const set = { ...(username && { username }), ...(role && { role }), ...(role && role !== before.role ? { tokenVersion: before.tokenVersion + 1 } : {}) };
    const [u] = Object.keys(set).length ? await tx.update(usersTable).set(set).where(eq(usersTable.id, id)).returning() : [before];
    if (finalRole === IRD_ROLE) await tx.insert(irdLoginsTable).values({ userId: id, expiresOn, updatedBy: by }).onConflictDoUpdate({ target: irdLoginsTable.userId, set: { expiresOn, updatedBy: by, updatedAt: new Date() } });
    else await tx.delete(irdLoginsTable).where(eq(irdLoginsTable.userId, id));
    return u;
  });
  await audit({ username: by, action: "user_changed", ref: before.username, detail: [username && username !== before.username ? `username to ${username}` : "", role && role !== before.role ? `role ${before.role} to ${role}` : "",
    finalRole === IRD_ROLE && (expiresOn ?? null) !== (wasLast ?? null) ? `last day ${wasLast ?? "none"} to ${expiresOn ?? "none"}` : ""].filter(Boolean).join("; ") || "no change", ip: req.ip });
  res.json({ id: user.id, username: user.username, role: user.role, createdAt: user.createdAt, ...(finalRole === IRD_ROLE ? { expiresOn } : {}) });
});

router.delete("/auth/users/:id", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  if (id === req.user!.id) { res.status(400).json({ error: "You cannot remove your own login." }); return; }
  const [u] = await db.select().from(usersTable).where(eq(usersTable.id, id));
  if (!u) { res.status(404).json({ error: "User not found" }); return; }
  if (u.role === "admin" && (await adminsBesides(id)) === 0) { res.status(400).json({ error: "This is the last admin." }); return; }
  // audit 2026-11-29: deleting a login cascaded away its shifts and attendance; one with history is disabled instead.
  // delete-uses-disable (owner, 2026-12-26): that is the Disable of 078 (role and password kept, so Enable brings it back),
  // no longer role "disabled" with a random password
  const [h] = ((await db.execute(sql`SELECT (SELECT count(*) FROM attendance_punches WHERE user_id = ${id}) + (SELECT count(*) FROM attendance_comments WHERE user_id = ${id}) AS n`)) as any).rows;
  if (Number(h?.n) > 0) {
    const message = "This login has attendance history, so it is disabled (kept) instead of deleted. Press Enable to let them sign in again.";
    if (u.disabledAt) { res.json({ success: true, disabled: true, message }); return; } // already disabled: the first who and when stay
    await db.update(usersTable).set({ disabledAt: new Date(), disabledBy: req.user!.username, tokenVersion: u.tokenVersion + 1 }).where(eq(usersTable.id, id));
    await audit({ username: req.user?.username, action: "user_disabled", ref: u.username, detail: "Delete: it has attendance history, so it was disabled (kept, can be enabled again)", ip: req.ip });
    res.json({ success: true, disabled: true, message });
    return;
  }
  if (u.role === IRD_ROLE) await db.delete(irdLoginsTable).where(eq(irdLoginsTable.userId, id)); // Build 5 Part D
  await db.delete(usersTable).where(eq(usersTable.id, id));
  await audit({ username: req.user?.username, action: "user_deleted", ref: u.username, detail: `role ${u.role}`, ip: req.ip });
  res.sendStatus(204);
});

// user-disable (owner, 2026-12-26; migration 078): Disable and Enable on the Users page. Disable keeps the login and everything
// it did (its role, password, shifts, attendance and every record); it cannot sign in and its sessions stop at the next request
// (tokenVersion + 1, so an old session never comes back after Enable). Who and when go to audit_log (Users > Activity).
async function setDisabled(req: AuthRequest, res: Response, off: boolean): Promise<void> {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const [u] = Number.isInteger(id) ? await db.select().from(usersTable).where(eq(usersTable.id, id)) : [];
  if (!u) { res.status(404).json({ error: "User not found" }); return; }
  if (u.role === "disabled") { res.status(400).json({ error: "This login was removed before Disable existed: give it a role with Edit, then reset its password." }); return; }
  if (off) {
    if (id === req.user!.id) { res.status(400).json({ error: "You cannot disable your own login." }); return; }
    if (u.disabledAt) { res.status(400).json({ error: `${u.username} is already disabled.` }); return; }
    if (u.role === "admin" && (await adminsBesides(id)) === 0) { res.status(400).json({ error: "This is the last admin: make someone else admin first." }); return; }
  } else if (!u.disabledAt) { res.status(400).json({ error: `${u.username} is not disabled.` }); return; }
  const by = req.user!.username;
  const [after] = await db.update(usersTable).set(off ? { disabledAt: new Date(), disabledBy: by, tokenVersion: u.tokenVersion + 1 } : { disabledAt: null, disabledBy: null })
    .where(eq(usersTable.id, id)).returning();
  await audit({ username: by, action: off ? "user_disabled" : "user_enabled", ref: u.username, detail: off ? "disabled with Disable (kept, can be enabled again)" : undefined, ip: req.ip });
  res.json({ id: after.id, username: after.username, role: after.role, disabledAt: after.disabledAt, disabledBy: after.disabledBy });
}
router.post("/auth/users/:id/disable", authenticate, requireAdmin, (req: AuthRequest, res: Response) => setDisabled(req, res, true));
router.post("/auth/users/:id/enable", authenticate, requireAdmin, (req: AuthRequest, res: Response) => setDisabled(req, res, false));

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

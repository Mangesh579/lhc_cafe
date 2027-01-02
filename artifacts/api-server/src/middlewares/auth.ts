import type { Request, Response, NextFunction } from "express";
import { verifyToken } from "../lib/auth";
import { db, usersTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { decide, deptRefusal, stockScope, accessOf, customRoleRefusal, type Effective } from "../lib/access";
import { logger } from "../lib/logger";
import { watchActivity, turnedAway } from "../lib/activity";
import { IRD_ROLE, irdRefusal, irdExpiresOn, irdExpired } from "../lib/ird";

export interface AuthRequest extends Request {
  user?: { id: number; username: string; role: string };
  access?: Effective; // Build 11: the role's access, for checks made while answering (seesCosts)
}

export async function authenticate(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith("Bearer ")) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  const token = authHeader.slice(7);
  const payload = verifyToken(token);
  if (!payload) {
    res.status(401).json({ error: "Invalid or expired token" });
    return;
  }

  // Check the token's version against the current value in the DB — this is
  // what allows the server to invalidate all previously-issued tokens for a
  // user the instant their password changes, even though JWTs are otherwise
  // stateless and would normally remain valid until they expire.
  const [dbUser] = await db.select().from(usersTable).where(eq(usersTable.id, payload.id)).limit(1);
  if (!dbUser || dbUser.tokenVersion !== payload.tokenVersion) {
    res.status(401).json({ error: "Session expired. Please log in again." });
    return;
  }
  if (dbUser.disabledAt) { res.status(401).json({ error: "This login is disabled.", disabled: true }); return; } // user-disable (078)

  // Sulimha Durbar's reception (owner, 2026-11-26) works only with room stays: every other API answer is refused,
  // so a receptionist never sees prices, costs, orders or reports. Login, logout and password change stay open.
  // Step 10 H1: the Hotel page (/api/hotel/...) replaces Room Stays for reception; the housekeeping role (not used yet) gets
  // only the housekeeping screen. help-tickets (2026-12-25): both may ask the admin (Ask admin); the board stays a grid area.
  // reprint-approval (2027-01-02): both may ask for a reprint; reception also prints an approved café bill of a guest's stay (print-log
  // refuses it without the approval, as before).
  if (dbUser.role === "reception" && !/^\/api\/(stays(\/|\?|$)|hotel(\/|\?|$)|help-tickets(\/|\?|$)|reprint-requests(\/|\?|$)|orders\/\d+\/print-log(\?|$)|auth\/(me|change-password))/.test(req.originalUrl)) {
    turnedAway(req, dbUser); // Build 12: logged only; who is refused and the answer are unchanged
    res.status(403).json({ error: "Reception can use the Hotel page only." });
    return;
  }
  if (dbUser.role === "housekeeping" && !/^\/api\/(hotel\/(housekeeping|setup|rooms\/\d+\/status)(\/|\?|$)|help-tickets(\/|\?|$)|reprint-requests(\/|\?|$)|auth\/(me|change-password))/.test(req.originalUrl)) {
    turnedAway(req, dbUser);
    res.status(403).json({ error: "Housekeeping can use the Housekeeping screen only." });
    return;
  }

  // audit 2026-11-29: the role and name come from the database, so a demoted or disabled user loses the old powers
  // at once (the token's copy could be up to 8 hours old)
  if (dbUser.role === "disabled") { res.status(401).json({ error: "This login is disabled." }); return; }
  // Build 14: a custom role that was switched off (or deleted) stops at once, with its own message
  { const off = await customRoleRefusal(dbUser.role); if (off) { res.status(401).json({ error: off, roleOff: true }); return; } }
  // Build 5 / B5 Part D: an IRD officer's login reaches only lib/ird.ts's fixed list (all reads), and only until its last day
  if (dbUser.role === IRD_ROLE) {
    const refusal = irdRefusal(req.route?.path ? `${req.method === "HEAD" ? "GET" : req.method} ${req.route.path}` : "");
    if (refusal) { res.status(403).json({ error: refusal }); return; }
    if (irdExpired(await irdExpiresOn(dbUser.id))) { res.status(401).json({ error: "This IRD login has expired." }); return; }
    req.user = { id: dbUser.id, username: dbUser.username, role: dbUser.role };
    next();
    return;
  }
  req.user = { id: dbUser.id, username: dbUser.username, role: dbUser.role };
  watchActivity(req, res); // Build 12: the activity log line (written after the response, only on success; refusals capped)
  // Page access (owner, 2026-12-02): the admin's grid decides each area's routes (lib/access.ts); fixed routes leave it to
  // the handler, as before. authenticate is always route middleware, so req.route is the matched Express route.
  if (req.route?.path) {
    const refusal = await decide(dbUser.role, `${req.method === "HEAD" ? "GET" : req.method} ${req.route.path}`);
    if (refusal) {
      logger.warn({ user: dbUser.username, role: dbUser.role, method: req.method, route: req.route.path }, "page access refused");
      res.status(403).json({ error: refusal });
      return;
    }
  }
  req.access = await accessOf(dbUser.role); // cached (10 s), already loaded by decide
  next();
}

export function requireAdmin(req: AuthRequest, res: Response, next: NextFunction): void {
  if (req.user?.role !== "admin") {
    res.status(403).json({ error: "Admin access required" });
    return;
  }
  next();
}

export function requireAdminOrSupervisor(req: AuthRequest, res: Response, next: NextFunction): void {
  if (req.user?.role !== "admin" && req.user?.role !== "supervisor") {
    res.status(403).json({ error: "Admin or supervisor access required" });
    return;
  }
  next();
}

// Expenses and purchases: admin or the accountant
export function requireAdminOrAccountant(req: AuthRequest, res: Response, next: NextFunction): void {
  const role = req.user?.role as string | undefined;
  if (role !== "admin" && role !== "accountant") {
    res.status(403).json({ error: "Admin or accountant access required" });
    return;
  }
  next();
}

// Build 10: the department is known only after reading the body or the row, so the handler checks it against the grid
// (kitchen and drinks are separate areas: lib/access.ts). This replaced the fixed rule "the head chef on kitchen stock only,
// the head barista on drinks only", which the defaults now give.
export async function deptAllowed(req: AuthRequest, res: Response, family: "stock" | "ingredients", department: unknown, action = "edit"): Promise<boolean> {
  const refusal = await deptRefusal(req.user?.role ?? "", family, department, action);
  if (refusal) res.status(403).json({ error: refusal });
  return !refusal;
}
// The departments this request's list may show (null = all)
export const scopeOf = (req: AuthRequest) => stockScope(req.user?.role ?? "");

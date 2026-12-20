// Build 3 Part C: "Back up now" and the fiscal-year archive (lib/backupRequests.ts). The API writes a request file only.
import { Router } from "express";
import type { Response } from "express";
import { authenticate, type AuthRequest } from "../middlewares/auth";
import { audit } from "../lib/audit";
import { logActivity } from "../lib/activity";
import { backupStatus, requestBackup, parseBody, BackupError } from "../lib/backupRequests";

const router = Router();
const role = (req: AuthRequest) => (req.user?.role as string | undefined) ?? "";

router.get("/backups/status", authenticate, (req: AuthRequest, res: Response): void => {
  if (!["admin", "accountant"].includes(role(req))) { res.status(403).json({ error: "Only the admin and the accountant see the backups." }); return; }
  res.set("Cache-Control", "no-store");
  res.json(backupStatus());
});

router.post("/backups/request", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (role(req) !== "admin") { res.status(403).json({ error: "Only the admin starts a backup." }); return; }
  try {
    const type = parseBody(req.body);
    const r = requestBackup(type, req.user!.username);
    await audit({ username: req.user!.username, action: "backup_requested", ref: r.id, detail: type === "fiscal_year" ? `fiscal-year archive ${r.fyLabel}` : "regular backup", ip: req.ip ?? null });
    logActivity(req, { page: "backups", action: "change", what: type === "fiscal_year" ? `Started the fiscal-year archive for ${r.fyLabel}` : "Started a backup" });
    res.status(202).json(r);
  } catch (e) {
    if (e instanceof BackupError) { res.status(e.status).json({ error: e.message }); return; }
    throw e;
  }
});

export default router;

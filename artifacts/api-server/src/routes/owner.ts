// Step 8: the owner live view and the daily summary email (docs/specs/step8-owner-live-view.md, approved as recommended).
// GET /owner/summary: the admin, accountant, supervisor and head barista, each with only their own sections (the server
// leaves the others out); 403 for every other role. An ETag lets the phone's minute refresh answer 304 when nothing changed.
import { Router } from "express";
import type { Response } from "express";
import { createHash } from "node:crypto";
import { sendMail } from "../lib/mail";
import { authenticate, type AuthRequest } from "../middlewares/auth";
import { ownerSummary, dailySummaryHtml, OWNER_ROLES, type OwnerRole } from "../lib/owner";
import { mayReq } from "../lib/access";

const router = Router();

router.get("/owner/summary", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const role = (req.user?.role as string | undefined) ?? "";
  // page access: the grid decides who opens the page; Money sections and School section are its actions (Build 11); the other
  // sections stay fixed per role class (another role gets the supervisor's)
  const see = { money: mayReq(req, "owner", "owner_money"), school: mayReq(req, "owner", "owner_school") };
  const body = await ownerSummary(((OWNER_ROLES as string[]).includes(role) ? role : "supervisor") as OwnerRole, see);
  const tag = `"${createHash("sha1").update(JSON.stringify({ ...body, asOf: undefined })).digest("base64url").slice(0, 20)}"`;
  res.set("Cache-Control", "no-store");
  res.set("ETag", tag);
  res.set("Access-Control-Expose-Headers", "ETag"); // the page sends it back as If-None-Match
  if (req.headers["if-none-match"] === tag) { res.status(304).end(); return; }
  res.json(body);
});

// The daily summary email (answer 4), called once a day by the external cron like the low-stock check (CRON_SECRET)
router.get("/alerts/daily-summary", async (req, res): Promise<void> => {
  if (!process.env.CRON_SECRET || req.query.secret !== process.env.CRON_SECRET) { res.status(403).json({ error: "Forbidden" }); return; }
  const to = process.env.ADMIN_ALERT_EMAIL;
  if (!to) { res.json({ skipped: true, reason: "No ADMIN_ALERT_EMAIL configured" }); return; }
  const s: any = await ownerSummary("admin", { money: true, school: true });
  try {
    await sendMail({ to,
      subject: `LHC daily summary · ${s.dayBs} · Rs. ${Number(s.today.sales).toFixed(2)}`, html: dailySummaryHtml(s) });
    res.json({ sent: true });
  } catch (e: any) { res.status(502).json({ error: "The email could not be sent.", detail: String(e?.message ?? e) }); }
});

export default router;

// Step 8: the owner live view and the daily summary email (docs/specs/step8-owner-live-view.md, approved as recommended).
// GET /owner/summary: the admin, accountant, supervisor and head barista, each with only their own sections (the server
// leaves the others out); 403 for every other role. An ETag lets the phone's minute refresh answer 304 when nothing changed.
import { Router } from "express";
import type { Response } from "express";
import { createHash } from "node:crypto";
import { sendMail, MAIL_FAILURE_TEXT } from "../lib/mail";
import { authenticate, type AuthRequest } from "../middlewares/auth";
import { ownerSummary, dailySummaryHtml, OWNER_ROLES, type OwnerRole, type OwnerSee } from "../lib/owner";
import { mayReq } from "../lib/access";

const router = Router();

// What a request's Owner page shows besides the fixed parts (exported for the Build 15 tests)
export function ownerSee(req: Parameters<typeof mayReq>[0]): OwnerSee {
  const reminders = mayReq(req, "owner", "owner_reminders");
  return { money: mayReq(req, "owner", "owner_money"), school: mayReq(req, "owner", "owner_school"),
    drawer: reminders && mayReq(req, "cash_drawer", "view"),
    stock: reminders && (mayReq(req, "stock_kitchen", "view") || mayReq(req, "stock_drinks", "view")),
    calendar: mayReq(req, "hotel_desk", "override"),
    sulimhaVat: mayReq(req, "hotel_books", "view") }; // 080: whoever sees Sulimha's accounts
}

router.get("/owner/summary", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const role = (req.user?.role as string | undefined) ?? "";
  // page access: the grid decides who opens the page; Money sections and School section are its actions (Build 11); the
  // reminders follow the pages they point to (Build 15); only the backup and removals stay the admin's (role class)
  const see = ownerSee(req);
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
  const s: any = await ownerSummary("admin", { money: true, school: true, drawer: true, stock: true, calendar: true, sulimhaVat: true });
  const mail = await sendMail({ to,
    subject: `LHC daily summary · ${s.dayBs} · Rs. ${Number(s.today.sales).toFixed(2)}`, html: dailySummaryHtml(s) });
  // small-hardening-2: a refused send is a failure; the answer names its class, never the address (detail was the raw error)
  if (!mail.sent) { res.status(502).json({ sent: false, reason: mail.reason, error: `The daily summary email was not sent: ${MAIL_FAILURE_TEXT[mail.reason]}.` }); return; }
  res.json({ sent: true });
});

export default router;

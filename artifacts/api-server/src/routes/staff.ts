import { Router } from "express";
import { db, staffShiftsTable, attendancePunchesTable, attendanceCommentsTable, usersTable } from "@workspace/db";
import { eq, and, gte, lte, desc, asc, sql } from "drizzle-orm";
import { nepalDay, dayRangeUtc } from "../lib/ledgerData";
import { punchProblem } from "../lib/punchRules";
import { authenticate, requireAdminOrSupervisor, type AuthRequest } from "../middlewares/auth";
import { mayReq } from "../lib/access";
// Build 11: everyone's records follow View on "Staff: members list" (before: the admin and supervisors); comments for others and
// shift schedules are its actions (before: the admin)
const seesAll = (req: AuthRequest) => mayReq(req, "shifts", "view");
import type { Response } from "express";
import { logActivity, bsDay } from "../lib/activity";
const DAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const userName = async (id: number) => { const [u] = await db.select({ name: usersTable.username }).from(usersTable).where(eq(usersTable.id, id)); return u?.name ?? "someone"; };

const router = Router();

// ── Shifts ───────────────────────────────────────────────────────────────

// GET /api/staff/shifts — staff sees own, admin sees all (optionally filtered by userId)
router.get("/staff/shifts", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const isAdmin = seesAll(req);
  const queryUserId = req.query.userId ? parseInt(req.query.userId as string, 10) : undefined;

  const targetUserId = isAdmin ? queryUserId : req.user!.id;

  const shifts = targetUserId
    ? await db.select().from(staffShiftsTable).where(eq(staffShiftsTable.userId, targetUserId)).orderBy(asc(staffShiftsTable.dayOfWeek))
    : await db.select().from(staffShiftsTable).orderBy(asc(staffShiftsTable.dayOfWeek));

  res.json(shifts);
});

// PUT /api/staff/shifts/:userId — Set shift schedules (lib/access.ts), sets the full weekly schedule for a user
router.put("/staff/shifts/:userId", authenticate, async (req, res): Promise<void> => {
  const userId = parseInt(Array.isArray(req.params.userId) ? req.params.userId[0] : req.params.userId, 10);
  const { shifts } = req.body; // array of { dayOfWeek, startTime, endTime }
  if (!Array.isArray(shifts)) { res.status(400).json({ error: "shifts array required" }); return; }

  await db.delete(staffShiftsTable).where(eq(staffShiftsTable.userId, userId));

  for (const s of shifts) {
    if (s.startTime && s.endTime) {
      await db.insert(staffShiftsTable).values({
        userId,
        dayOfWeek: s.dayOfWeek,
        startTime: s.startTime,
        endTime: s.endTime,
      });
    }
  }

  const updated = await db.select().from(staffShiftsTable).where(eq(staffShiftsTable.userId, userId)).orderBy(asc(staffShiftsTable.dayOfWeek));
  logActivity(req, { what: `Set ${await userName(userId)}'s shifts: ${updated.map(s => `${DAY[Number(s.dayOfWeek)] ?? s.dayOfWeek} ${s.startTime} to ${s.endTime}`).join(", ") || "none"}`, refType: "user", refId: userId });
  res.json(updated);
});

// ── Attendance punches ───────────────────────────────────────────────────

// POST /api/staff/punch — any authenticated staff punches in/out for themselves
router.post("/staff/punch", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const { punchType } = req.body;
  if (punchType !== "in" && punchType !== "out") { res.status(400).json({ error: "punchType must be 'in' or 'out'" }); return; }

  // app scan 2026-12-06: a double tap saved two "in" punches 8 ms apart, and the day's in/out pairs (and hours) went wrong.
  // A punch must change the state: "in" after an "out" (or after an "in" left open on an earlier Nepal day), "out" after an "in".
  const userId = req.user!.id;
  const out = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`); // one punch at a time per person
    const [last] = await tx.select().from(attendancePunchesTable).where(eq(attendancePunchesTable.userId, userId)).orderBy(desc(attendancePunchesTable.punchedAt), desc(attendancePunchesTable.id)).limit(1);
    const why = punchProblem(punchType, last ? { punchType: last.punchType as "in" | "out", day: nepalDay(last.punchedAt) } : null, nepalDay(new Date()));
    if (why) return { error: why };
    const [punch] = await tx.insert(attendancePunchesTable).values({ userId, punchType }).returning();
    return { punch };
  });
  if ("error" in out) { res.status(409).json({ error: out.error }); return; }
  logActivity(req, { what: punchType === "in" ? "Clocked in" : "Clocked out", refType: "user", refId: userId });
  res.status(201).json(out.punch);
});

// GET /api/staff/punches — staff sees own, admin sees all (optionally filtered by userId, date range)
router.get("/staff/punches", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const isAdmin = seesAll(req);
  const queryUserId = req.query.userId ? parseInt(req.query.userId as string, 10) : undefined;
  const targetUserId = isAdmin ? queryUserId : req.user!.id;

  const conditions = [];
  if (targetUserId) conditions.push(eq(attendancePunchesTable.userId, targetUserId));
  // from / to are Nepal days (the server runs on UTC; app scan 2026-12-06)
  const isDay = (v: unknown) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
  if (isDay(req.query.from)) conditions.push(gte(attendancePunchesTable.punchedAt, dayRangeUtc(String(req.query.from)).from));
  if (isDay(req.query.to)) conditions.push(lte(attendancePunchesTable.punchedAt, dayRangeUtc(String(req.query.to)).to));

  const punches = await db
    .select({
      id: attendancePunchesTable.id,
      userId: attendancePunchesTable.userId,
      username: usersTable.username,
      punchType: attendancePunchesTable.punchType,
      punchedAt: attendancePunchesTable.punchedAt,
    })
    .from(attendancePunchesTable)
    .leftJoin(usersTable, eq(attendancePunchesTable.userId, usersTable.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(attendancePunchesTable.punchedAt));

  res.json(punches);
});

// ── Comments ─────────────────────────────────────────────────────────────

// POST /api/staff/comments — staff adds/updates their own comment for a date
router.post("/staff/comments", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const { date, comment, targetUserId } = req.body;
  if (!date || !comment) { res.status(400).json({ error: "date and comment required" }); return; }

  // Comments for others can pass targetUserId to save a comment for a specific staff member; everyone else saves their own
  const isAdmin = mayReq(req, "shifts", "staff_others");
  const userId = isAdmin && targetUserId ? parseInt(targetUserId) : req.user!.id;

  const [existing] = await db.select().from(attendanceCommentsTable)
    .where(and(eq(attendanceCommentsTable.userId, userId), eq(attendanceCommentsTable.commentDate, date)));

  if (existing) {
    const [updated] = await db.update(attendanceCommentsTable)
      .set({ comment })
      .where(eq(attendanceCommentsTable.id, existing.id))
      .returning();
    logActivity(req, { what: `Changed the attendance note ${userId === req.user!.id ? "for themselves" : `for ${await userName(userId)}`} on ${bsDay(date)}`, refType: "user", refId: userId });
    res.json(updated);
    return;
  }

  const [created] = await db.insert(attendanceCommentsTable).values({
    userId,
    commentDate: date,
    comment,
  }).returning();
  logActivity(req, { what: `Wrote an attendance note ${userId === req.user!.id ? "for themselves" : `for ${await userName(userId)}`} on ${bsDay(date)}`, refType: "user", refId: userId });
  res.status(201).json(created);
});

// GET /api/staff/comments — staff sees own, admin sees all (optionally filtered by userId)
// DELETE /api/staff/comments/:id
router.delete("/staff/comments/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const isAdmin = mayReq(req, "shifts", "staff_others");

  const [existing] = await db.select().from(attendanceCommentsTable).where(eq(attendanceCommentsTable.id, id));
  if (!existing) { res.status(404).json({ error: "Comment not found" }); return; }

  // Staff can only delete their own comments
  if (!isAdmin && existing.userId !== req.user!.id) {
    res.status(403).json({ error: "Not allowed" }); return;
  }

  await db.delete(attendanceCommentsTable).where(eq(attendanceCommentsTable.id, id));
  logActivity(req, { what: `Deleted the attendance note ${existing.userId === req.user!.id ? "for themselves" : `for ${await userName(existing.userId)}`} of ${bsDay(existing.commentDate)}`, refType: "user", refId: existing.userId });
  res.sendStatus(204);
});

router.get("/staff/comments", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const isAdmin = seesAll(req);
  const queryUserId = req.query.userId ? parseInt(req.query.userId as string, 10) : undefined;
  const targetUserId = isAdmin ? queryUserId : req.user!.id;

  const comments = await db
    .select({
      id: attendanceCommentsTable.id,
      userId: attendanceCommentsTable.userId,
      username: usersTable.username,
      commentDate: attendanceCommentsTable.commentDate,
      comment: attendanceCommentsTable.comment,
    })
    .from(attendanceCommentsTable)
    .leftJoin(usersTable, eq(attendanceCommentsTable.userId, usersTable.id))
    .where(targetUserId ? eq(attendanceCommentsTable.userId, targetUserId) : undefined)
    .orderBy(desc(attendanceCommentsTable.commentDate));

  res.json(comments);
});

// GET /api/staff/members — admin only, list of all staff for the filter dropdown
router.get("/staff/members", authenticate, async (_req, res): Promise<void> => {
  const members = await db.select({ id: usersTable.id, username: usersTable.username, role: usersTable.role }).from(usersTable);
  res.json(members);
});

export default router;

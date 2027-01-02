// Ask admin (help-tickets, owner's brief 2026-12-25, stage 1, no AI; migration 077). Anyone signed in (not the IRD officer)
// asks the admin what they are trying to do, from any page; the ticket keeps who, the role, the page, the text, the time
// and a status (open, answered, closed). "Help requests" on the page-access grid (no built-in role: the admin) sees the
// board, answers and closes. Every change is a help_ticket_events row in the same transaction. A ticket never changes
// access: the answer is words only, and the board links the admin to Users > Page access.
import { Router } from "express";
import type { Response } from "express";
import { and, desc, eq, gt, inArray, isNotNull, or, sql, isNull } from "drizzle-orm";
import { db, helpTicketsTable, helpTicketEventsTable } from "@workspace/db";
import { authenticate, type AuthRequest } from "../middlewares/auth";
import { mayReq, roleLabel } from "../lib/access";
import { logActivity } from "../lib/activity";
import { serverError } from "../lib/serverError";
import { reprintSignal } from "../lib/reprints";
import { validateQuestion, validateAnswer, MAX_OPEN, ticketWords } from "../lib/helpTickets";

const router = Router();
const userOf = (req: AuthRequest) => req.user!;
const mayBoard = (req: AuthRequest, action: "view" | "change") => mayReq(req as any, "tickets", action);

type Ticket = typeof helpTicketsTable.$inferSelect;
const shape = async (t: Ticket, events?: (typeof helpTicketEventsTable.$inferSelect)[]) => ({
  id: t.id, askedBy: t.askedBy, role: t.askedRole, roleName: await roleLabel(t.askedRole), page: t.page, pageTitle: t.pageTitle, text: t.text,
  status: t.status, answer: t.answer, answeredBy: t.answeredBy, answeredAt: t.answeredAt, closedBy: t.closedBy, closedAt: t.closedAt, createdAt: t.createdAt,
  unseen: !!t.answeredAt && (!t.askerSeenAt || t.answeredAt > t.askerSeenAt),
  ...(events ? { events: events.map(e => ({ kind: e.kind, text: e.text, answerBefore: e.answerBefore, statusBefore: e.statusBefore, statusAfter: e.statusAfter, madeBy: e.madeBy, madeAt: e.madeAt })) } : {}),
});

// ── the asker ──
router.post("/help-tickets", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const v = validateQuestion(req.body);
  if ("error" in v) { res.status(400).json({ error: v.error }); return; }
  const u = userOf(req);
  try {
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(helpTicketsTable).where(and(eq(helpTicketsTable.askedById, u.id), eq(helpTicketsTable.status, "open")));
    if (n >= MAX_OPEN) { res.status(400).json({ error: `You have ${n} questions still waiting for the admin. Wait for an answer before asking more.` }); return; }
    const t = await db.transaction(async (tx) => {
      const [row] = await tx.insert(helpTicketsTable).values({ askedById: u.id, askedBy: u.username, askedRole: u.role, page: v.page, pageTitle: v.pageTitle, text: v.text }).returning();
      await tx.insert(helpTicketEventsTable).values({ ticketId: row.id, kind: "asked", text: v.text, statusAfter: "open", madeBy: u.username, madeRole: u.role });
      return row;
    });
    logActivity(req, { page: "tickets", action: "add", what: `Asked the admin (${v.pageTitle ?? v.page}): ${ticketWords(v.text)}`, refType: "help_ticket", refId: t.id });
    res.status(201).json(await shape(t));
  } catch (e) { serverError(res, e, "asking the admin", "The question could not be sent. Try again."); }
});

router.get("/help-tickets/mine", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const rows = await db.select().from(helpTicketsTable).where(eq(helpTicketsTable.askedById, userOf(req).id)).orderBy(desc(helpTicketsTable.id)).limit(200);
    res.json({ tickets: await Promise.all(rows.map(t => shape(t))) });
  } catch (e) { serverError(res, e, "loading the asker's questions", "Could not load your questions."); }
});

// the asker opened their questions: answers so far are seen
router.post("/help-tickets/seen", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const u = userOf(req);
    await db.update(helpTicketsTable).set({ askerSeenAt: new Date() }).where(and(eq(helpTicketsTable.askedById, u.id), isNotNull(helpTicketsTable.answeredAt),
      or(isNull(helpTicketsTable.askerSeenAt), gt(helpTicketsTable.answeredAt, helpTicketsTable.askerSeenAt))));
    res.json({ ok: true });
  } catch (e) { serverError(res, e, "marking answers seen", "Could not save that."); }
});

// the notification: answers the asker has not seen; for the board's holders, the open questions (polled by the web)
router.get("/help-tickets/signal", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const u = userOf(req);
    const [mine] = await db.select({ n: sql<number>`count(*)::int`, last: sql<number | null>`max(id)` }).from(helpTicketsTable)
      .where(and(eq(helpTicketsTable.askedById, u.id), isNotNull(helpTicketsTable.answeredAt), or(isNull(helpTicketsTable.askerSeenAt), gt(helpTicketsTable.answeredAt, helpTicketsTable.askerSeenAt))));
    // 085: the same poll tells of reprint requests (an older web ignores it)
    const out: { answered: number; open: number | null; lastOpenId: number | null; reprints: Awaited<ReturnType<typeof reprintSignal>> } = { answered: mine.n, open: null, lastOpenId: null, reprints: await reprintSignal(req) };
    if (mayBoard(req, "view")) {
      const [o] = await db.select({ n: sql<number>`count(*)::int`, last: sql<number | null>`max(id)` }).from(helpTicketsTable).where(eq(helpTicketsTable.status, "open"));
      out.open = o.n; out.lastOpenId = o.last == null ? null : Number(o.last);
    }
    res.json(out);
  } catch (e) { serverError(res, e, "checking help questions", "Could not check for questions."); }
});

// ── the board ("Help requests") ──
router.get("/help-tickets", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const status = String(req.query.status ?? "open");
    const conds = [];
    if (["open", "answered", "closed"].includes(status)) conds.push(eq(helpTicketsTable.status, status));
    if (typeof req.query.role === "string" && req.query.role) conds.push(eq(helpTicketsTable.askedRole, req.query.role));
    const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : "";
    if (q) conds.push(sql`(${helpTicketsTable.text} ILIKE ${"%" + q + "%"} OR ${helpTicketsTable.askedBy} ILIKE ${"%" + q + "%"} OR coalesce(${helpTicketsTable.pageTitle}, ${helpTicketsTable.page}) ILIKE ${"%" + q + "%"})`);
    const rows = await db.select().from(helpTicketsTable).where(conds.length ? and(...conds) : undefined).orderBy(desc(helpTicketsTable.id)).limit(300);
    const ids = rows.map(r => r.id);
    const events = ids.length ? await db.select().from(helpTicketEventsTable).where(inArray(helpTicketEventsTable.ticketId, ids)).orderBy(helpTicketEventsTable.id) : [];
    const [counts] = await db.select({
      open: sql<number>`count(*) FILTER (WHERE status = 'open')::int`, answered: sql<number>`count(*) FILTER (WHERE status = 'answered')::int`,
      closed: sql<number>`count(*) FILTER (WHERE status = 'closed')::int`,
    }).from(helpTicketsTable);
    const roles = await db.selectDistinct({ role: helpTicketsTable.askedRole }).from(helpTicketsTable);
    res.json({
      tickets: await Promise.all(rows.map(t => shape(t, events.filter(e => e.ticketId === t.id)))), counts,
      roles: await Promise.all(roles.map(async r => ({ key: r.role, name: await roleLabel(r.role) }))),
      canChange: mayBoard(req, "change"), canChangeAccess: req.user?.role === "admin",
    });
  } catch (e) { serverError(res, e, "loading the help questions board", "Could not load the questions."); }
});

async function change(req: AuthRequest, res: Response, kind: "answer" | "close") {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) { res.status(404).json({ error: "Question not found." }); return; }
  const v = kind === "answer" ? validateAnswer(req.body) : { answer: null as string | null };
  if ("error" in v) { res.status(400).json({ error: v.error }); return; }
  const u = userOf(req);
  try {
    const r = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM help_tickets WHERE id = ${id} FOR UPDATE`);
      const [t] = await tx.select().from(helpTicketsTable).where(eq(helpTicketsTable.id, id));
      if (!t) return { status: 404, error: "Question not found." };
      if (t.status === "closed") return { status: 409, error: "This question is closed." };
      if (kind === "answer") {
        const [row] = await tx.update(helpTicketsTable).set({ status: "answered", answer: v.answer, answeredBy: u.username, answeredAt: new Date() }).where(eq(helpTicketsTable.id, id)).returning();
        await tx.insert(helpTicketEventsTable).values({ ticketId: id, kind: t.answer ? "answer_changed" : "answered", text: v.answer, answerBefore: t.answer, statusBefore: t.status, statusAfter: "answered", madeBy: u.username, madeRole: u.role });
        return { row, was: t };
      }
      const [row] = await tx.update(helpTicketsTable).set({ status: "closed", closedBy: u.username, closedAt: new Date() }).where(eq(helpTicketsTable.id, id)).returning();
      await tx.insert(helpTicketEventsTable).values({ ticketId: id, kind: "closed", statusBefore: t.status, statusAfter: "closed", madeBy: u.username, madeRole: u.role });
      return { row, was: t };
    });
    if ("error" in r) { res.status(r.status!).json({ error: r.error }); return; }
    logActivity(req, { page: "tickets", action: "change", what: kind === "answer"
      ? `${r.was.answer ? "Changed the answer to" : "Answered"} ${r.was.askedBy}'s question: ${ticketWords(v.answer ?? "")}`
      : `Closed ${r.was.askedBy}'s question: ${ticketWords(r.was.text)}`, refType: "help_ticket", refId: id });
    res.json(await shape(r.row));
  } catch (e) { serverError(res, e, "changing a help question", "That could not be saved. Try again."); }
}
router.post("/help-tickets/:id/answer", authenticate, (req: AuthRequest, res: Response) => change(req, res, "answer"));
router.post("/help-tickets/:id/close", authenticate, (req: AuthRequest, res: Response) => change(req, res, "close"));

export default router;

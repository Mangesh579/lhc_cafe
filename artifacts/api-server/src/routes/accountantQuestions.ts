// Accountant questions (owner's brief 2026-12-29; migration 081): the board of questions for the accountant. "See accountant
// questions" is View on the area, "Edit accountant questions" its Edit (lib/access.ts). Every write names the user in
// row_history (txAs), which keeps the old row of every edit; a question is retired, never deleted.
import { Router } from "express";
import type { Response } from "express";
import { PassThrough } from "node:stream";
import { eq, inArray, sql } from "drizzle-orm";
import { db, accountantQuestionsTable as t } from "@workspace/db";
import { authenticate, type AuthRequest } from "../middlewares/auth";
import { txAs, type Tx } from "../lib/actor";
import { mayReq } from "../lib/access";
import { logActivity } from "../lib/activity";
import { nepalDay } from "../lib/ledgerData";
import { serverError } from "../lib/serverError";
import { toPdf, toXlsx } from "../lib/reportExport";
import { fileName } from "../lib/reportFormat";
import { LISTS, NEPALI_NOTE, allDoc, onSheet, sheetDoc, validateAnswer, validateQuestion, type Question } from "../lib/accountantQuestions";

const router = Router();
const who = (req: AuthRequest) => req.user!.username;
const page = "accountant_questions", refType = "accountant_question";
const all = () => db.select().from(t).orderBy(t.sortOrder, t.id);
type Refused = { status: number; error: string };
const NOT_FOUND: Refused = { status: 404, error: "Question not found." };
const idOf = (v: unknown) => { const n = Number(v); return Number.isInteger(n) && n > 0 && n < 2 ** 31 ? n : 0; };

router.get("/accountant-questions", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  try { res.json({ questions: await all(), lists: LISTS, nepaliNote: NEPALI_NOTE, canEdit: mayReq(req as any, page, "change") }); }
  catch (e) { serverError(res, e, "loading the accountant questions", "Could not load the questions."); }
});

// the sheet (the questions ticked "on the next sheet", PDF or Excel) and the Excel of everything
router.get("/accountant-questions/export/:what", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const what = req.params.what, format = String(req.query.format ?? "xlsx");
  if (what !== "sheet" && what !== "all") { res.status(404).json({ error: "No such file." }); return; }
  if (format !== "xlsx" && !(format === "pdf" && what === "sheet")) { res.status(400).json({ error: what === "sheet" ? "Choose the format: xlsx or pdf." : "Every question is downloaded as Excel." }); return; }
  try {
    const rows = await all();
    if (what === "sheet" && !onSheet(rows).length) { res.status(400).json({ error: "No question is ticked for the next sheet. Tick at least one first." }); return; }
    const doc = what === "sheet" ? sheetDoc(rows) : allDoc(rows), by = { user: who(req), at: new Date() };
    const chunks: Buffer[] = [];
    let file: Buffer;
    if (format === "pdf") file = await toPdf(doc, by);
    else {
      const pass = new PassThrough();
      pass.on("data", (c: Buffer) => chunks.push(c));
      const ended = new Promise<void>((ok, bad) => pass.on("end", ok).on("error", bad));
      await toXlsx(doc, pass, by); await ended;
      file = Buffer.concat(chunks);
    }
    res.setHeader("Content-Disposition", `attachment; filename="${fileName(doc.fileReport, doc.filePeriod, format)}"`);
    res.setHeader("Access-Control-Expose-Headers", "Content-Disposition");
    res.setHeader("Cache-Control", "no-store");
    res.type(format === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").send(file);
  } catch (e) { serverError(res, e, "making the accountant questions file", "The file could not be made. Try again."); }
});

// every earlier version, from row_history: who changed what, the old and the new value
const FIELDS: Record<string, string> = { code: "Code", area: "Area", grp: "Group", question_en: "Question (English)", question_ne: "Question (Nepali)", why_en: "Why it matters (English)", why_ne: "Why it matters (Nepali)",
  answer_options: "Kind of answer", needed_by: "Needed by", sort_order: "Order", next_sheet: "On the next sheet", status: "Status", asked_on: "Asked on", answered_on: "Answered on", answer: "Answer",
  answer_by: "Answer entered by", if_no_answer: "If no answer, the build does", source_doc: "Source document", source_section: "Source section", retired_by: "Retired by" };
const LABELS: Record<string, { key: string; label: string }[]> = { area: LISTS.areas, grp: LISTS.groups, status: LISTS.statuses, answer_options: LISTS.options };
const shown = (k: string, v: unknown): string | null => v == null || v === "" ? null : Array.isArray(v) ? v.map(x => shown(k, x)).join(", ") : typeof v === "boolean" ? (v ? "Yes" : "No") : LABELS[k]?.find(l => l.key === v)?.label ?? String(v);
router.get("/accountant-questions/:id/history", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const r: any = await db.execute(sql`SELECT to_char((changed_at AT TIME ZONE current_setting('TimeZone')) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS at, changed_by, old_row, new_row FROM row_history
      WHERE table_name = 'accountant_questions' AND row_key = ${String(idOf(req.params.id))} ORDER BY id DESC LIMIT 200`);
    res.json({ history: r.rows.map((h: any) => ({ at: h.at, by: h.changed_by, changes: Object.keys(FIELDS).filter(k => JSON.stringify(h.old_row[k]) !== JSON.stringify(h.new_row?.[k]))
      .map(k => ({ field: FIELDS[k], from: shown(k, h.old_row[k]), to: shown(k, h.new_row?.[k]) })) })) });
  } catch (e) { serverError(res, e, "loading a question's history", "Could not load the history."); }
});

const lockBoard = (tx: Tx) => tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('accountant_questions'))`); // one add or move at a time, so the order stays without ties

router.post("/accountant-questions", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const v = validateQuestion(req.body, false);
  if ("error" in v) { res.status(400).json({ error: v.error }); return; }
  try {
    const r = await txAs(async (tx): Promise<Question | Refused> => {
      await lockBoard(tx);
      if ((await tx.select({ id: t.id }).from(t).where(eq(t.code, v.values.code!))).length) return { status: 409, error: `The code ${v.values.code} is already used. Choose another.` };
      const [{ last }] = await tx.select({ last: sql<number>`coalesce(max(${t.sortOrder}), 0)::int` }).from(t);
      const [row] = await tx.insert(t).values({ ...(v.values as typeof t.$inferInsert), sortOrder: last + 10, createdBy: who(req), updatedBy: who(req) }).returning();
      return row;
    }, who(req));
    if ("error" in r) { res.status(r.status).json({ error: r.error }); return; }
    logActivity(req, { page, action: "add", what: `Added the accountant question ${r.code}`, refType, refId: r.id });
    res.status(201).json(r);
  } catch (e) { serverError(res, e, "adding an accountant question", "The question could not be saved. Try again."); }
});

// one question, locked, changed in one transaction; `set` gives the new values or a refusal
async function change(req: AuthRequest, res: Response, set: (q: Question) => Partial<Question> | Refused, what: (q: Question) => string) {
  try {
    const r = await txAs(async (tx): Promise<Question | Refused> => {
      const [q] = await tx.select().from(t).where(eq(t.id, idOf(req.params.id))).for("update");
      if (!q) return NOT_FOUND;
      const values = set(q);
      if ("error" in values) return values;
      const [row] = await tx.update(t).set({ ...values, updatedBy: who(req), updatedAt: new Date() }).where(eq(t.id, q.id)).returning();
      return row;
    }, who(req));
    if ("error" in r) { res.status(r.status).json({ error: r.error }); return; }
    logActivity(req, { page, action: "change", what: what(r), refType, refId: r.id });
    res.json(r);
  } catch (e) { serverError(res, e, "changing an accountant question", "That could not be saved. Try again."); }
}
const RETIRED: Refused = { status: 409, error: "This question is retired. Bring it back first." };

router.patch("/accountant-questions/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const v = validateQuestion(req.body, true);
  if ("error" in v) { res.status(400).json({ error: v.error }); return; }
  if (!Object.keys(v.values).length) { res.status(400).json({ error: "Nothing to change." }); return; }
  const onlyTick = Object.keys(v.values).join() === "nextSheet";
  await change(req, res, q => {
    if (q.retiredAt) return RETIRED;
    // marked asked without a day: today; not needed: off the next sheet
    return { ...v.values, ...(v.values.status === "asked" && !(v.values.askedOn ?? q.askedOn) ? { askedOn: nepalDay(new Date()) } : {}), ...(v.values.status === "not_needed" ? { nextSheet: false } : {}) };
  }, q => onlyTick ? `${q.nextSheet ? "Put" : "Took"} the accountant question ${q.code} ${q.nextSheet ? "on" : "off"} the next sheet` : `Changed the accountant question ${q.code}`);
});

// an answered question leaves the next sheet; a changed answer keeps the old one in the history
router.post("/accountant-questions/:id/answer", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const v = validateAnswer(req.body);
  if ("error" in v) { res.status(400).json({ error: v.error }); return; }
  await change(req, res, q => q.retiredAt ? RETIRED : { ...v, status: "answered", answerBy: who(req), nextSheet: false }, q => `Recorded the answer to the accountant question ${q.code}`);
});

router.post("/accountant-questions/:id/retire", authenticate, (req: AuthRequest, res: Response) =>
  change(req, res, q => q.retiredAt ? { status: 409, error: "This question is already retired." } : { retiredAt: new Date(), retiredBy: who(req), nextSheet: false }, q => `Retired the accountant question ${q.code}`));
router.post("/accountant-questions/:id/restore", authenticate, (req: AuthRequest, res: Response) =>
  change(req, res, q => q.retiredAt ? { retiredAt: null, retiredBy: null } : { status: 409, error: "This question is not retired." }, q => `Brought back the accountant question ${q.code}`));

// change places with another question (the one above or below on the screen)
router.post("/accountant-questions/:id/move", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = idOf(req.params.id), other = idOf(req.body?.withId);
  if (!id || !other || id === other) { res.status(400).json({ error: "Choose the question to change places with." }); return; }
  try {
    const r = await txAs(async (tx): Promise<{ code: string } | Refused> => {
      await lockBoard(tx);
      const rows = await tx.select().from(t).where(inArray(t.id, [id, other])).orderBy(t.id).for("update");
      const a = rows.find(q => q.id === id), b = rows.find(q => q.id === other);
      if (!a || !b) return NOT_FOUND;
      const stamp = { updatedBy: who(req), updatedAt: new Date() };
      await tx.update(t).set({ sortOrder: b.sortOrder, ...stamp }).where(eq(t.id, a.id));
      await tx.update(t).set({ sortOrder: a.sortOrder, ...stamp }).where(eq(t.id, b.id));
      return { code: a.code };
    }, who(req));
    if ("error" in r) { res.status(r.status).json({ error: r.error }); return; }
    logActivity(req, { page, action: "change", what: `Moved the accountant question ${r.code}`, refType, refId: id });
    res.json({ ok: true });
  } catch (e) { serverError(res, e, "moving an accountant question", "The order could not be saved. Try again."); }
});

export default router;

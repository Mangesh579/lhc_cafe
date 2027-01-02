// Reprint requests (reprint-approval, owner's brief 2027-01-02; migration 085): ask for a copy of a bill, cancel a waiting
// request, and the approver's list with Approve and Reject. The reprint itself stays on each document's own print route.
import { Router } from "express";
import type { Response } from "express";
import { sql, type SQL } from "drizzle-orm";
import { db } from "@workspace/db";
import { authenticate, type AuthRequest } from "../middlewares/auth";
import { roleLabel } from "../lib/access";
import { logActivity } from "../lib/activity";
import { dayRangeUtc } from "../lib/ledgerData";
import { once, claimRequest } from "../lib/requestOnce";
import { serverError } from "../lib/serverError";
import { REASONS, REPRINT_DOCS, ReprintRefused, STATUSES, askReprint, decideReprint, isReprintDoc, listRequests, type ReprintRequest } from "../lib/reprints";

const router = Router();
const LIST_LIMIT = 300;
const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const shape = async ({ askedById: _id, ...r }: ReprintRequest) => ({ ...r, askedRoleName: await roleLabel(r.askedRole) });

async function saveStep(req: AuthRequest, res: Response, status: number, fn: (tx: any) => Promise<ReprintRequest>, line: (r: ReprintRequest) => string) {
  try {
    const r = await db.transaction(async (tx) => { await claimRequest(tx, req); return fn(tx); });
    logActivity(req, { page: "reprints", action: status === 201 ? "add" : "change", what: line(r), refType: "reprint_request", refId: r.id });
    res.status(status).json(await shape(r));
  } catch (e: any) {
    if (e instanceof ReprintRefused || (e?.expose && e?.status)) { res.status(e.status).json({ error: e.message }); return; }
    if ((e?.cause?.code ?? e?.code) === "23505") { res.status(409).json({ error: "Someone decided this request at the same moment. Refresh the list." }); return; }
    serverError(res, e, "saving a reprint request", "That could not be saved. Try again.");
  }
}
const docOf = (r: ReprintRequest) => `${r.docLabel.replace(/^[A-Z]/, c => c.toLowerCase())} ${r.docNo}`;

router.post("/reprint-requests", authenticate, once("reprint_request"), (req: AuthRequest, res: Response) =>
  saveStep(req, res, 201, tx => askReprint(tx, req, req.body), r => `Asked to reprint ${docOf(r)}: ${r.reason}`));

router.post("/reprint-requests/:id/cancel", authenticate, once("reprint_cancel"), (req: AuthRequest, res: Response) =>
  saveStep(req, res, 200, tx => decideReprint(tx, req, Number(req.params.id), "cancelled", null), r => `Cancelled the request to reprint ${docOf(r)}`));

type Decision = "approved" | "rejected";
const decideTx = (req: AuthRequest, event: Decision) => (tx: any) => decideReprint(tx, req, Number(req.params.id), event, String(req.body?.note ?? "").replace(/\s+/g, " ").trim().slice(0, 300) || null);
const decideLine = (event: Decision) => (r: ReprintRequest) => `${event === "approved" ? "Approved" : "Rejected"} ${r.askedBy}'s request to reprint ${docOf(r)}${r.note ? `: ${r.note}` : ""}`;
router.post("/reprint-requests/:id/approve", authenticate, once("reprint_approve"), (req: AuthRequest, res: Response) => saveStep(req, res, 200, decideTx(req, "approved"), decideLine("approved")));
router.post("/reprint-requests/:id/reject", authenticate, once("reprint_reject"), (req: AuthRequest, res: Response) => saveStep(req, res, 200, decideTx(req, "rejected"), decideLine("rejected")));

router.get("/reprint-requests/mine", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const list = await listRequests(db, sql`r.made_by_id = ${req.user!.id}`, LIST_LIMIT);
    res.json({ requests: await Promise.all(list.map(shape)), reasons: REASONS });
  } catch (e) { serverError(res, e, "loading one's own reprint requests", "Could not load your requests."); }
});

router.get("/reprint-requests", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const { status, docType, person, from, to } = req.query;
  for (const d of [from, to]) if (d !== undefined && d !== "" && !isDay(d)) { res.status(400).json({ error: "Enter the date as YYYY-MM-DD" }); return; }
  const where: SQL[] = [sql`true`];
  if (isReprintDoc(docType)) where.push(sql`r.doc_type = ${docType}`);
  if (typeof person === "string" && person) where.push(sql`r.made_by = ${person}`);
  if (isDay(from)) where.push(sql`r.made_at >= ${dayRangeUtc(from).from.toISOString()}::timestamptz`);
  if (isDay(to)) where.push(sql`r.made_at <= ${dayRangeUtc(to).to.toISOString()}::timestamptz`);
  try {
    const list = await listRequests(db, sql.join(where, sql` AND `), LIST_LIMIT, (STATUSES as unknown[]).includes(status) ? sql`status = ${status}` : undefined);
    const people = await db.execute(sql`SELECT DISTINCT made_by FROM reprint_requests WHERE request_id IS NULL ORDER BY 1`);
    res.json({ requests: await Promise.all(list.map(async r => ({ ...await shape(r), own: r.askedById === req.user!.id }))), limit: LIST_LIMIT,
      people: ((people as any).rows ?? people).map((p: any) => p.made_by), documents: Object.entries(REPRINT_DOCS).map(([key, d]) => ({ key, label: d.label })) });
  } catch (e) { serverError(res, e, "loading the reprint requests", "Could not load the requests."); }
});

export default router;

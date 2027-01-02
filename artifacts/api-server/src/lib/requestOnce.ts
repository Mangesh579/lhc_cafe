// fix-refund-twice (migration 083): the same money request arriving twice (a double tap, a retry, two tabs) counts once.
// The web makes one number when a form opens and sends it as requestId, the same one again on a retry.
//   router.post(path, authenticate, once("cash_payout"), handler)   and, first thing in the handler's transaction,
//   await claimRequest(tx, req)
// The number is stored in that transaction, so it exists only when the money moved. A repeat waits for the first one, is
// stopped there or by the action's own checks ("more than is left"), and instead of that error gets the first answer back.
// An older till sends no number: both functions then do nothing and the request runs exactly as before.
import { createHash } from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { and, eq, lt } from "drizzle-orm";
import { db, actionRequestsTable } from "@workspace/db";
import { logger } from "./logger";

type Once = { action: string; requestId: string; fingerprint: string; username: string; claimed: boolean };
type Req = Request & { requestOnce?: Once; user?: { id: number; username: string } };
const VALID = /^[\w-]{8,80}$/;
const KEEP_DAYS = 30;
const WAIT = { tries: 25, ms: 200 };

const mine = (o: Once) => and(eq(actionRequestsTable.action, o.action), eq(actionRequestsTable.requestId, o.requestId));

export const once = (action: string) => (r: Request, res: Response, next: NextFunction): void => {
  const req = r as Req;
  const { requestId, ...body } = req.body ?? {};
  if (typeof requestId !== "string" || !VALID.test(requestId)) { next(); return; }
  req.body = body;
  const o: Once = req.requestOnce = { action, requestId, username: req.user?.username ?? "user", claimed: false,
    fingerprint: createHash("sha256").update(JSON.stringify([req.user?.id, req.params, body])).digest("hex") };
  const send = res.json.bind(res);
  res.json = (out: unknown) => {
    res.json = send;
    answer(o, res, out).catch(err => { logger.error({ err, action }, "request number: could not read or keep the answer"); return { status: res.statusCode, out }; })
      .then(a => { res.status(a.status); const f = a.out as KeptPdf | null; if (f?.pdfBase64) pdfHeaders(res, f.name).send(Buffer.from(f.pdfBase64, "base64")); else send(a.out); });
    return res;
  };
  next();
};

// A print route answers with a PDF, not JSON (reprint-approval): the same file is kept as the answer, so a retry after a lost
// connection gets the copy it already used up, with the same copy number, instead of needing another approval.
type KeptPdf = { pdfBase64?: string; name: string };
const pdfHeaders = (res: Response, name: string) => res.set({ "Content-Disposition": `inline; filename="${name.replace(/[^A-Za-z0-9._-]+/g, "_")}.pdf"`,
  "Access-Control-Expose-Headers": "Content-Disposition", "Cache-Control": "no-store" }).type("application/pdf");
export async function sendPdfOnce(res: Response, pdf: Buffer, name: string): Promise<void> {
  const o = (res.req as Req).requestOnce;
  // a failure here must not lose the print that was just logged
  if (o?.claimed) await db.update(actionRequestsTable).set({ status: 200, response: { pdfBase64: pdf.toString("base64"), name } }).where(mine(o))
    .catch(err => logger.error({ err, action: o.action }, "request number: could not keep the PDF"));
  pdfHeaders(res, name).send(pdf);
}

export async function claimRequest(tx: any, r: unknown): Promise<void> {
  const o = (r as Req).requestOnce;
  if (!o) return;
  const { action, requestId, fingerprint, username } = o;
  const made = await tx.insert(actionRequestsTable).values({ action, requestId, fingerprint, username }).onConflictDoNothing().returning({ id: actionRequestsTable.id });
  if (!made.length) throw Object.assign(new Error("This was already saved."), { status: 409, expose: true }); // answer() turns it into the first answer
  o.claimed = true;
}

async function answer(o: Once, res: Response, out: unknown): Promise<{ status: number; out: unknown }> {
  const asIs = { status: res.statusCode, out };
  if (res.statusCode < 400) {
    if (o.claimed) await db.update(actionRequestsTable).set({ status: res.statusCode, response: out }).where(mine(o));
    if (Math.random() < 0.02) await db.delete(actionRequestsTable).where(lt(actionRequestsTable.createdAt, new Date(Date.now() - KEEP_DAYS * 86400_000)));
    return asIs;
  }
  if (res.statusCode === 401 || res.statusCode === 403) return asIs;
  for (let i = 0; i < WAIT.tries; i++) {
    const [first] = await db.select().from(actionRequestsTable).where(mine(o));
    if (!first) return asIs; // nothing was saved under this number: the error stands
    if (first.fingerprint !== o.fingerprint) return { status: 409, out: { error: "This form was already saved once, with other details. Check the list before you enter it again.", alreadySaved: true } };
    if (first.status != null) return { status: first.status, out: first.response };
    await new Promise(r => setTimeout(r, WAIT.ms)); // saved, its answer is still being put together
  }
  return { status: 409, out: { error: "This was already saved. Refresh the list to see it.", alreadySaved: true } };
}

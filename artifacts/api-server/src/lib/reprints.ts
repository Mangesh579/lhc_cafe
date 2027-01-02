// Reprints (reprint-approval, owner's brief 2027-01-02; migration 085). A bill that was printed before is reprinted by a role
// with "Reprint without approval" (the admin by default), or by the person whose request for THAT bill was approved.
// reprint_requests holds one row per event and is never updated; the status is worked out here. Every step (ask, approve,
// reject, cancel, print) first locks the document's own row, so two devices wait for each other; the table's unique indexes
// (one decision a request, one row a print) refuse the second one even without the lock.
import { sql, type SQL } from "drizzle-orm";
import { db, reprintRequestsTable } from "@workspace/db";
import { mayReq, type Effective } from "./access";
import { choicesOn } from "./accountingChoices";

type Req = { user?: { id: number; username: string; role: string }; access?: Effective };
type Ex = any;
export class ReprintRefused extends Error { constructor(public status: number, message: string) { super(message); } }
const rowsOf = (r: any): any[] => r.rows ?? r;

// Every document with a numbered reprint. see: what the role needs for it, the same as its print route (a café bill: either page)
export const REPRINT_DOCS = {
  cafe_bill: { label: "Café bill", table: "orders", no: sql`COALESCE(tax_invoice_no, invoice_number, 'order #' || id)`, see: [["pos", "view"], ["order_log", "view"]] },
  invoice: { label: "Hotel invoice", table: "hotel_invoices", no: sql`invoice_no`, see: [["hotel_money", "print"]] },
  credit_note: { label: "Hotel credit note", table: "hotel_credit_notes", no: sql`note_no`, see: [["hotel_money", "print"]] },
  receipt: { label: "Hotel receipt", table: "hotel_payments", no: sql`receipt_no`, see: [["hotel_money", "print"]] },
  settlement: { label: "Platform settlement voucher", table: "hotel_platform_settlements", no: sql`settlement_no`, see: [["hotel_platform", "print"]] },
  commission_payment: { label: "Commission payment voucher", table: "hotel_commissions", no: sql`payment_no`, see: [["hotel_platform", "print"]] },
  device_settlement: { label: "Device settlement voucher", table: "hotel_device_settlements", no: sql`settlement_no`, see: [["hotel_money", "print"]] },
} as const satisfies Record<string, { label: string; table: string; no: SQL; see: [string, string][] }>;
export type ReprintDoc = keyof typeof REPRINT_DOCS;
export const isReprintDoc = (v: unknown): v is ReprintDoc => typeof v === "string" && Object.hasOwn(REPRINT_DOCS, v);

export const REASONS: { code: string; label: string }[] = [
  { code: "lost", label: "The guest lost the bill" },
  { code: "office", label: "The guest needs a copy for an office or accountant" },
  { code: "unclear", label: "The first print was unclear or the paper jammed" },
  { code: "file", label: "A copy for our own file" },
  { code: "other", label: "Other" },
];

export const mayReprintDirectly = (req: Req) => mayReq(req, "reprints", "reprint_direct");

// May this login open the document? A café bill on a guest's stay also shows on the hotel's Bills panel.
export async function maySeeDoc(ex: Ex, req: Req, type: ReprintDoc, id: number): Promise<boolean> {
  if (REPRINT_DOCS[type].see.some(([area, action]) => mayReq(req, area, action))) return true;
  if (type !== "cafe_bill" || !mayReq(req, "hotel_money", "print")) return false;
  return rowsOf(await ex.execute(sql`SELECT 1 FROM orders o JOIN hotel_reservations r ON r.stay_id = o.room_stay_id WHERE o.id = ${id} AND o.stay_charge = 'extra' LIMIT 1`)).length > 0;
}

const lockDoc = async (tx: Ex, type: ReprintDoc, id: number) =>
  rowsOf(await tx.execute(sql`SELECT ${REPRINT_DOCS[type].no} AS no${type === "cafe_bill" ? sql`, payment_status` : sql``} FROM ${sql.identifier(REPRINT_DOCS[type].table)} WHERE id = ${id} FOR UPDATE`))[0] as { no: string | null; payment_status?: string } | undefined;

export type ReprintStatus = "pending" | "approved" | "used" | "rejected" | "expired" | "cancelled";
export const STATUSES: ReprintStatus[] = ["pending", "approved", "used", "rejected", "expired", "cancelled"];
export type ReprintRequest = { id: number; docType: ReprintDoc; docLabel: string; docId: number; docNo: string; reason: string; askedById: number; askedBy: string; askedRole: string; askedAt: string;
  status: ReprintStatus; decidedBy: string | null; decidedAt: string | null; note: string | null; validUntil: string | null; printsAllowed: number | null; prints: number; printedAt: string | null };

const ms = (col: SQL) => sql`(extract(epoch FROM ${col}) * 1000)::float8`;
const iso = (n: unknown) => (n == null ? null : new Date(Number(n)).toISOString());
// the requests with their status now; pending first, then the newest
export async function listRequests(ex: Ex, where: SQL, limit: number, outer: SQL = sql`true`): Promise<ReprintRequest[]> {
  const now = new Date().toISOString();
  const rows = rowsOf(await ex.execute(sql`SELECT * FROM (
      SELECT r.id, r.doc_type, r.doc_id, r.doc_no, r.reason, r.made_by_id, r.made_by, r.made_role, ${ms(sql`r.made_at`)} AS asked_at,
        d.made_by AS decided_by, ${ms(sql`d.made_at`)} AS decided_at, d.note, ${ms(sql`d.valid_until`)} AS valid_until, d.prints_allowed, p.n AS prints, ${ms(sql`p.last`)} AS printed_at,
        CASE WHEN d.id IS NULL THEN 'pending' WHEN d.event <> 'approved' THEN d.event WHEN p.n >= d.prints_allowed THEN 'used'
          WHEN d.valid_until <= ${now}::timestamptz THEN 'expired' ELSE 'approved' END AS status
      FROM reprint_requests r
      LEFT JOIN reprint_requests d ON d.request_id = r.id AND d.event IN ('approved', 'rejected', 'cancelled')
      LEFT JOIN LATERAL (SELECT count(*)::int AS n, max(x.made_at) AS last FROM reprint_requests x WHERE x.request_id = r.id AND x.event = 'printed') p ON true
      WHERE r.request_id IS NULL AND ${where}) q
    WHERE ${outer} ORDER BY (status = 'pending') DESC, id DESC LIMIT ${limit}`));
  return rows.map(r => ({ id: r.id, docType: r.doc_type, docLabel: REPRINT_DOCS[r.doc_type as ReprintDoc].label, docId: r.doc_id, docNo: r.doc_no, reason: r.reason, askedById: r.made_by_id, askedBy: r.made_by, askedRole: r.made_role,
    askedAt: iso(r.asked_at)!, status: r.status, decidedBy: r.decided_by, decidedAt: iso(r.decided_at), note: r.note, validUntil: iso(r.valid_until), printsAllowed: r.prints_allowed, prints: r.prints, printedAt: iso(r.printed_at) }));
}
export const oneRequest = async (ex: Ex, id: number) => (await listRequests(ex, sql`r.id = ${id}`, 1))[0];
const mineOn = (tx: Ex, req: Req, type: ReprintDoc, id: number) =>
  listRequests(tx, sql`r.made_by_id = ${req.user!.id} AND r.doc_type = ${type} AND r.doc_id = ${id}`, 1, sql`status IN ('pending', 'approved')`);
const by = (req: Req) => ({ madeById: req.user!.id, madeBy: req.user!.username, madeRole: req.user!.role, madeAt: new Date() });

export async function askReprint(tx: Ex, req: Req, body: any): Promise<ReprintRequest> {
  const type = body?.docType, id = Number(body?.docId);
  if (!isReprintDoc(type) || !Number.isInteger(id) || id <= 0) throw new ReprintRefused(400, "Say which bill to reprint.");
  const code = String(body?.reasonCode ?? ""), chosen = REASONS.find(r => r.code === code);
  if (!chosen) throw new ReprintRefused(400, "Choose the reason for the reprint.");
  const words = String(body?.reason ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
  if (code === "other" && words.length < 3) throw new ReprintRefused(400, "Write the reason for the reprint.");
  if (mayReprintDirectly(req)) throw new ReprintRefused(400, "You can reprint this bill without asking. Press Reprint.");
  // no access to the page and no such bill get the same answer
  if (!(await maySeeDoc(tx, req, type, id))) throw new ReprintRefused(403, "You can ask only for a bill you can open.");
  const doc = await lockDoc(tx, type, id);
  if (!doc?.no) throw new ReprintRefused(404, "This bill was not found.");
  if (type === "cafe_bill" ? doc.payment_status !== "paid" : !rowsOf(await tx.execute(sql`SELECT 1 FROM hotel_print_log WHERE doc_type = ${type} AND doc_id = ${id} LIMIT 1`)).length)
    throw new ReprintRefused(400, type === "cafe_bill" ? "Only a paid bill can be reprinted." : "This document was not printed yet. Press Print: the first print needs no approval.");
  const [open] = await mineOn(tx, req, type, id);
  if (open) throw new ReprintRefused(409, open.status === "pending" ? "You already asked for this bill. Wait for the admin's answer, or cancel your request." : "Your request for this bill is approved. Reprint it now.");
  const [row] = await tx.insert(reprintRequestsTable).values({ event: "requested", docType: type, docId: id, docNo: doc.no, reasonCode: code, reason: code === "other" ? words : chosen.label, ...by(req) }).returning({ id: reprintRequestsTable.id });
  return oneRequest(tx, row.id);
}

export async function decideReprint(tx: Ex, req: Req, id: number, event: "approved" | "rejected" | "cancelled", note: string | null): Promise<ReprintRequest> {
  const first = Number.isInteger(id) && id > 0 ? await oneRequest(tx, id) : undefined;
  const own = first?.askedById === req.user!.id;
  if (!first || (event === "cancelled" && !own)) throw new ReprintRefused(404, "This request was not found.");
  if (event !== "cancelled" && own) throw new ReprintRefused(403, "Someone else must decide your own request.");
  await lockDoc(tx, first.docType, first.docId);
  const r = (await oneRequest(tx, id))!; // as it is now that the lock is ours
  if (r.status !== "pending") throw new ReprintRefused(409, r.decidedBy ? `This request was already ${r.status === "rejected" || r.status === "cancelled" ? r.status : "approved"} by ${r.decidedBy}.` : "This request was already decided.");
  const c = event === "approved" ? await choicesOn(undefined, tx) : null;
  await tx.insert(reprintRequestsTable).values({ requestId: id, event, note, ...by(req),
    ...(c ? { validUntil: new Date(Date.now() + c.reprintValidHours * 3600_000), printsAllowed: c.reprintPrintsAllowed } : {}) });
  return (await oneRequest(tx, id))!;
}

// A reprint by someone without the direct permission: uses one print of their approval for this bill and returns the reason
// for the print log, or null when they have none. Called in the transaction that writes the print log row, with the
// document's row locked by the caller.
export async function useApproval(tx: Ex, req: Req, type: ReprintDoc, id: number, copyNo: number): Promise<string | null> {
  const r = (await mineOn(tx, req, type, id)).find(x => x.status === "approved");
  if (!r) return null;
  await tx.insert(reprintRequestsTable).values({ requestId: r.id, event: "printed", printNo: r.prints + 1, copyNo, ...by(req) });
  return `${r.reason} (approved by ${r.decidedBy})`.slice(0, 300);
}

// For the 30 s poll (GET /help-tickets/signal): what waits for an approver, and what changed on one's own requests
export async function reprintSignal(req: Req, ex: Ex = db) {
  const [m] = rowsOf(await ex.execute(sql`SELECT max(e.id)::int AS last FROM reprint_requests r JOIN reprint_requests e ON e.id = r.id OR e.request_id = r.id WHERE r.request_id IS NULL AND r.made_by_id = ${req.user!.id}`));
  const [d] = m.last ? rowsOf(await ex.execute(sql`SELECT count(*)::int AS n FROM reprint_requests r JOIN reprint_requests e ON e.request_id = r.id AND e.event = 'rejected' WHERE r.request_id IS NULL AND r.made_by_id = ${req.user!.id}`)) : [{ n: 0 }];
  const mine = { last: m.last ?? 0, rejected: d.n as number, ready: m.last ? (await listRequests(ex, sql`r.made_by_id = ${req.user!.id}`, 100, sql`status = 'approved'`)).length : 0 };
  if (!mayReq(req, "reprints", "reprint_approve")) return { ...mine, waiting: null, lastAsked: null };
  const [w] = rowsOf(await ex.execute(sql`SELECT count(*)::int AS n, max(r.id)::int AS last FROM reprint_requests r
    WHERE r.request_id IS NULL AND NOT EXISTS (SELECT 1 FROM reprint_requests d WHERE d.request_id = r.id AND d.event IN ('approved', 'rejected', 'cancelled'))`));
  return { ...mine, waiting: w.n as number, lastAsked: (w.last ?? null) as number | null };
}

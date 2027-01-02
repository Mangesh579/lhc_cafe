// Hotel H2b slice 2 (owner, 2026-12-07): Sulimha Durbar's books, inside Hotel only. Every route here is fixed to the
// sulimha book (lib/sulimhaBooks.ts, lib/sulimhaChart.ts); LHC's routes are fixed to lhc. Area hotel_books (admin and
// accountant) for the books; device settlements and cash counts are front-desk documents (area hotel_money).
import { txAs } from "../lib/actor";
import { lockMethodChanges } from "../lib/paymentMethodChange";
import { Router } from "express";
import type { Response } from "express";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { authenticate, type AuthRequest } from "../middlewares/auth";
import { nepalDay, isDay, addDays } from "../lib/ledgerData";
import { LedgerError } from "../lib/ledger";
import { HotelError, uniqueViolation } from "../lib/hotel";
import { SULIMHA } from "../lib/books";
import { bookState, listDays, reviewDay, postDay, checksAt, fillOpening, openingDraft, addOpeningLine, removeOpeningLine, confirmOpening, sulimhaTrialBalance, sulimhaStatements, MONEY_ACCOUNT } from "../lib/sulimhaBooks";
import { chartList, addAccount, editAccount, deleteAccount, requestChange, decideChange, approveChart, type AuditRow } from "../lib/sulimhaChart";
import { audit } from "../lib/audit";
import { reopenOpening } from "../lib/openingReopen";
import { unmirrorable, postLinkedJournal } from "../lib/sulimhaMirror";
import { journalOptions, postJournal, reverseJournal, listJournals } from "../lib/sulimhaJournal";
// a chart change: the transaction first, then its audit rows (written only when the change committed)
async function audited<T>(fn: (tx: any, log: AuditRow[]) => Promise<T>): Promise<T> {
  const log: AuditRow[] = [];
  const out = await txAs(tx => fn(tx, log));
  for (const l of log) await audit(l);
  return out;
}
import { r2, logPrint, sulimha, MODE_LABEL } from "../lib/hotelFolio";
import { bsLabel, nextVoucherNumber } from "../lib/fiscal";
import { deviceSettlementPdf } from "../lib/hotelDocs";
import { logActivity, rs, bsDay, changes, type ChangeRow } from "../lib/activity";
// "S1100 Cash" (Sulimha's chart)
async function accName(ex: any, code: string) { const [a] = await rows(ex, sql`SELECT code, name FROM accounts WHERE book = ${SULIMHA} AND code = ${code}`); return a ? `${a.code} ${a.name}` : code; }
const drCr = (d: unknown, c: unknown) => (Number(d) > 0 ? `debit ${rs(d)}` : `credit ${rs(c)}`);


const router = Router();
const roleOf = (req: AuthRequest) => (req.user?.role as string | undefined) ?? "";
const userOf = (req: AuthRequest) => req.user?.username ?? "user";
const today = () => nepalDay(new Date());
const VOIDERS = ["admin", "accountant"];
async function rows(ex: any, q: any): Promise<any[]> { const r = await ex.execute(q); return ((r as any).rows ?? r) as any[]; }
async function run(res: Response, fn: () => Promise<unknown>, status = 200) {
  try { const out = await fn(); if (!res.headersSent) res.status(status).json(out); }
  catch (e: any) {
    if (e instanceof LedgerError || e instanceof HotelError) { res.status(e.status).json({ error: e.message }); return; }
    if (uniqueViolation(e)) { res.status(409).json({ error: "Someone else saved this at the same moment. Refresh and try again." }); return; }
    throw e;
  }
}
const dayParam = (req: AuthRequest) => { const d = String(req.params.day); if (!isDay(d)) throw new LedgerError(400, "A valid day is required."); return d; };

// ── settings, days, posting ──
router.get("/hotel/books/settings", authenticate, async (_req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => { const s = await bookState(db); return { ...s, book: SULIMHA, startDateBs: bsLabel(s.startDate), openingAsAt: addDays(s.startDate, -1), today: today() }; });
});
router.get("/hotel/books/days", authenticate, async (_req: AuthRequest, res: Response): Promise<void> => {
  // slice 3: the lasting warnings: LHC entries on what Sulimha owes LHC that cannot be mirrored and have no linked journal
  await run(res, async () => { const d = await listDays(db, today()); return { ...d, lhcUnmirrored: await unmirrorable(db, d.startDate, today()) }; });
});
// slice 3: the Sulimha journal matching an LHC entry that cannot be mirrored (admin, accountant); it ends that entry's warning
router.post("/hotel/books/lhc-links/:id/journal", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!["admin", "accountant"].includes(roleOf(req))) { res.status(403).json({ error: "The admin or the accountant posts Sulimha's journals." }); return; }
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) { res.status(400).json({ error: "Choose the LHC entry." }); return; }
  await run(res, async () => { const s = await bookState(db); return txAs(async tx => { const out = await postLinkedJournal(tx, id, req.body, userOf(req), s.startDate, today());
    const [e] = await rows(tx, sql`SELECT entry_no, to_char(entry_date, 'YYYY-MM-DD') AS d, narration, (SELECT SUM(debit) FROM journal_lines WHERE entry_id = ${out.id}) AS total FROM journal_entries WHERE id = ${out.id}`); // book: one entry by its id, only for the activity sentence
    const [l] = await rows(tx, sql`SELECT entry_no FROM journal_entries WHERE id = ${id}`); // book: one entry by its id, only for the activity sentence
    logActivity(req, { page: "hotel_books", action: "add", what: `Posted Sulimha journal ${e?.entry_no} of ${rs(e?.total)} on ${bsDay(e?.d)} for LHC's entry ${l?.entry_no ?? ""}: ${e?.narration}`, refType: "journal", refId: out.id });
    return out; }); }, 201);
});
router.get("/hotel/books/days/:day", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const day = dayParam(req);
    const r = await reviewDay(db, day, today());
    const [p] = await rows(db, sql`SELECT day FROM posting_days WHERE book = ${SULIMHA} AND day = ${day}`);
    return { ...r, checks: p ? await checksAt(db, day) : [] };
  });
});
router.post("/hotel/books/days/:day/post", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, () => txAs(async tx => { const out = await postDay(tx, dayParam(req), today(), userOf(req));
    logActivity(req, { what: `Posted Sulimha's day ${bsDay(out.day)} to its books (${out.entries} entr${out.entries === 1 ? "y" : "ies"})` }); return out; }), 201);
});

// ── the general journal (owner's brief 2026-12-29; lib/sulimhaJournal.ts): "Post a Sulimha journal" posts and reverses ──
router.get("/hotel/books/journal-options", authenticate, async (_req: AuthRequest, res: Response): Promise<void> => { await run(res, () => journalOptions(db)); });
router.get("/hotel/books/journals", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => { const { from, to } = range(req); return { from, to, journals: await listJournals(db, from, to) }; });
});
router.post("/hotel/books/journals", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, () => txAs(async tx => { const e = await postJournal(tx, req.body ?? {}, userOf(req), today());
    logActivity(req, { page: "hotel_books", action: "add", what: `Posted Sulimha journal ${e.entryNo} of ${rs(e.total)} on ${bsDay(e.day)}${e.billNo ? ` about purchase bill ${e.billNo}` : ""}: ${e.reason}`, refType: "journal", refId: e.id });
    return e; }), 201);
});
router.post("/hotel/books/journals/:id/reverse", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) { res.status(400).json({ error: "Choose the journal." }); return; }
  await run(res, () => txAs(async tx => { const e = await reverseJournal(tx, id, req.body ?? {}, userOf(req), today());
    logActivity(req, { page: "hotel_books", action: "change", what: `Reversed Sulimha journal ${e.of} with ${e.entryNo} on ${bsDay(e.day)}: ${String(req.body?.reason ?? "").trim().slice(0, 300)}`, refType: "journal", refId: e.id });
    return e; }), 201);
});

// ── reports: the sulimha book only ──
const range = (req: AuthRequest) => {
  const to = isDay(req.query.to) ? String(req.query.to) : today();
  const from = isDay(req.query.from) ? String(req.query.from) : to.slice(0, 8) + "01";
  if (from > to) throw new LedgerError(400, "The start is after the end.");
  return { from, to };
};
router.get("/hotel/books/trial-balance", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => { const { from, to } = range(req); return { from, to, ...(await sulimhaTrialBalance(db, from, to)) }; });
});
// R3 (owner, 2026-12-07): Sulimha's own audit trail (its chart actions, day reopens and month closes); LHC's never shows them
router.get("/hotel/books/audit-trail", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => { const { from, to } = range(req); const { auditTrail } = await import("../lib/reports/irdRegisters"); return auditTrail(from, to, { book: "sulimha", user: req.query.user ? String(req.query.user).slice(0, 40) : undefined, hideGuestIds: req.user?.role === "ird" }); });
});
router.get("/hotel/books/profit-loss", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => { const { from, to } = range(req); return (await sulimhaStatements(db, from, to)).profitLoss; });
});
router.get("/hotel/books/balance-sheet", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => { const at = isDay(req.query.at) ? String(req.query.at) : today(); return (await sulimhaStatements(db, at.slice(0, 8) + "01", at)).balanceSheet; });
});

// ── the chart ──
router.get("/hotel/books/accounts", authenticate, async (_req: AuthRequest, res: Response): Promise<void> => { await run(res, () => chartList(db)); });
router.post("/hotel/books/accounts", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, () => audited(async (tx, log) => { const a = await addAccount(tx, req.body ?? {}, userOf(req), req.ip ?? null, log);
    logActivity(req, { what: `Added Sulimha account ${a.code} ${a.name} (${a.type}${a.is_header ? ", a group" : ""}${a.parent_code ? `, under ${await accName(tx, a.parent_code)}` : ""})` }); return a; }), 201);
});
router.patch("/hotel/books/accounts/:code", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, () => audited(async (tx, log) => {
    const [was] = await rows(tx, sql`SELECT code, name, type FROM accounts WHERE book = ${SULIMHA} AND code = ${String(req.params.code)}`);
    const a = await editAccount(tx, String(req.params.code), req.body ?? {}, userOf(req), req.ip ?? null, log);
    const ch = changes([["code", was?.code, a.code], ["name", was?.name, a.name], ["type", was?.type, a.type]] as ChangeRow[]);
    if (ch) logActivity(req, { what: `Changed Sulimha account ${a.code} ${a.name}: ${ch}` });
    return a; }));
});
router.delete("/hotel/books/accounts/:code", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, () => audited(async (tx, log) => { const name = await accName(tx, String(req.params.code)); const out = await deleteAccount(tx, String(req.params.code), userOf(req), req.ip ?? null, log);
    logActivity(req, { what: `Deleted Sulimha account ${name} (never used)` }); return out; }));
});
router.post("/hotel/books/accounts/:code/requests", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, () => audited(async (tx, log) => { const out = await requestChange(tx, String(req.params.code), req.body ?? {}, userOf(req), req.ip ?? null, log); const b = req.body ?? {};
    logActivity(req, { what: `Asked to ${b.kind === "move" ? `move Sulimha account ${await accName(tx, String(req.params.code))} under ${await accName(tx, String(b.newParent))}` : `deactivate Sulimha account ${await accName(tx, String(req.params.code))}`}: ${String(b.reason ?? "").trim().slice(0, 300)}` });
    return out; }), 201);
});
router.post("/hotel/books/requests/:id/decide", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, () => audited(async (tx, log) => { const out = await decideChange(tx, Number(req.params.id), req.body ?? {}, userOf(req), roleOf(req), req.ip ?? null, log);
    const [r] = await rows(tx, sql`SELECT * FROM account_change_requests WHERE book = ${SULIMHA} AND id = ${Number(req.params.id)}`);
    const change = r.kind === "move" ? `move ${await accName(tx, r.account_code)} under ${await accName(tx, r.new_parent)}` : `deactivate ${await accName(tx, r.account_code)}`;
    const verb = out.status === "cancelled" ? "Cancelled their request to" : out.status === "approved" ? `Approved ${r.requested_by}'s request to` : `Refused ${r.requested_by}'s request to`;
    logActivity(req, { page: "hotel_books", action: "approve", what: `${verb} ${change}${r.decision_note ? `: ${r.decision_note}` : ""}` });
    return out; }));
});
router.post("/hotel/books/chart/approve", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, () => audited(async (tx, log) => { const out = await approveChart(tx, userOf(req), roleOf(req), req.ip ?? null, log);
    logActivity(req, { page: "hotel_books", action: "approve", what: "Approved Sulimha's chart of accounts" }); return out; }));
});

// ── opening balances (as at the day before the start) ──
router.get("/hotel/books/opening", authenticate, async (_req: AuthRequest, res: Response): Promise<void> => { await run(res, () => openingDraft(db)); });
router.post("/hotel/books/opening/fill", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, () => txAs(async tx => { const out = await fillOpening(tx, userOf(req));
    const [n] = await rows(tx, sql`SELECT count(*)::int AS n FROM opening_balance_lines WHERE book = ${SULIMHA} AND source = 'system'`);
    logActivity(req, { what: `Filled Sulimha's opening balances from the hotel's own figures (${n?.n ?? 0} line${n?.n === 1 ? "" : "s"})` }); return out; }));
});
router.post("/hotel/books/opening/lines", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, () => txAs(async tx => { const out = await addOpeningLine(tx, req.body ?? {}, userOf(req)); const b = req.body ?? {};
    logActivity(req, { what: `Added an opening line to Sulimha's books: ${await accName(tx, String(b.accountCode))} ${drCr(b.debit, b.credit)}` }); return out; }), 201);
});
router.delete("/hotel/books/opening/lines/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, () => txAs(async tx => { const [l] = await rows(tx, sql`SELECT account_code, debit, credit FROM opening_balance_lines WHERE book = ${SULIMHA} AND id = ${Number(req.params.id)}`);
    const out = await removeOpeningLine(tx, Number(req.params.id), userOf(req));
    logActivity(req, { what: `Removed an opening line from Sulimha's books: ${await accName(tx, l.account_code)} ${drCr(l.debit, l.credit)}` }); return out; }));
});
// Owner, 2026-12-13: the admin reopens Sulimha's confirmed opening to correct it (reverse now, confirm again to repost)
router.post("/hotel/books/opening/reopen", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!["admin"].includes(String(req.user?.role ?? ""))) { res.status(403).json({ error: "Only the admin reopens Sulimha's confirmed opening balances." }); return; }
  await run(res, async () => {
    const r = await txAs(tx => reopenOpening(tx, SULIMHA, req.body?.reason, req.user?.username ?? "user"));
    await audit({ username: req.user?.username ?? "user", action: "sulimha opening reopened", ref: "opening#sulimha", detail: JSON.stringify(r), ip: req.ip ?? null });
    logActivity(req, { page: "hotel_books", action: "change", what: `Reopened Sulimha's confirmed opening balances to correct them: ${String(req.body?.reason ?? "").trim().slice(0, 300)}` });
    return { ...r, ...(await openingDraft(db)) };
  });
});
router.post("/hotel/books/opening/confirm", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!["admin", "accountant"].includes(roleOf(req))) { res.status(403).json({ error: "The admin or the accountant confirms the opening balances." }); return; }
  await run(res, () => txAs(async tx => { const out = await confirmOpening(tx, userOf(req));
    logActivity(req, { page: "hotel_books", action: "approve", what: `Confirmed Sulimha's opening balances (journal ${out.entryNo})` }); return out; }));
});

// ── device settlements: a day's takings on one of Sulimha's four devices, settled to its bank less the fee ──
const DEVICES = Object.keys(MONEY_ACCOUNT).filter(d => d !== "cash");
// slice 3: a card machine's batch also holds the café bills paid on it from the books' start (LHC's money, owed through S2410)
const CAFE_MODE: Record<string, string> = { nabil_pos: "card_sulimha_nabil", hbl_pos: "card_sulimha_hbl" };
async function cafeTakings(ex: any, device: string, day: string) {
  const mode = CAFE_MODE[device];
  if (!mode) return 0;
  const [t] = await rows(ex, sql`SELECT
      COALESCE((SELECT SUM(p.amount) FROM order_payments p JOIN orders o ON o.id = p.order_id WHERE p.mode = ${mode} AND (o.payment_status = 'paid' OR (o.payment_status = 'cancelled' AND EXISTS (SELECT 1 FROM card_refunds c WHERE c.order_id = o.id AND c.kind = 'cancel'))) AND (o.paid_at + interval '345 minutes')::date = ${day}::date), 0)
    - COALESCE((SELECT SUM(c.amount) FROM card_refunds c WHERE c.mode = ${mode} AND c.method = 'machine' AND c.day = ${day}), 0) -- G1: refunds to net
    + COALESCE((SELECT SUM(r.amount) FROM customer_receipts r WHERE r.mode = ${mode} AND r.status = 'active' AND r.receipt_date = ${day}), 0) AS n
    WHERE ${day}::date >= (SELECT start_date FROM ledger_settings WHERE book = ${SULIMHA})`);
  return r2(Number(t?.n ?? 0));
}
async function takings(ex: any, device: string, day: string) {
  const [t] = await rows(ex, sql`SELECT COALESCE(SUM(CASE WHEN kind = 'refund' THEN -amount ELSE amount END), 0) AS n FROM hotel_payments
    WHERE mode = ${device} AND day = ${day} AND status = 'active' AND kind IN ('deposit','payment','refund')`);
  return r2(Number(t?.n ?? 0) + await cafeTakings(ex, device, day));
}
router.get("/hotel/device-settlements", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const to = isDay(req.query.to) ? String(req.query.to) : today(), from = isDay(req.query.from) ? String(req.query.from) : addDays(to, -30);
    const done = await rows(db, sql`SELECT d.*, (SELECT count(*) FROM hotel_print_log p WHERE p.doc_type = 'device_settlement' AND p.doc_id = d.id)::int AS prints FROM hotel_device_settlements d WHERE sales_day BETWEEN ${from} AND ${to} ORDER BY sales_day DESC, device`);
    // the hotel's takings plus, from the books' start, the café bills paid on Sulimha's card machines (slice 3)
    const open = await rows(db, sql`SELECT device, day::text AS day, SUM(n) AS n FROM (
        SELECT mode AS device, day, CASE WHEN kind = 'refund' THEN -amount ELSE amount END AS n FROM hotel_payments
          WHERE mode IN ('nabil_pos','hbl_pos','nabil_qr','hbl_qr') AND status = 'active' AND kind IN ('deposit','payment','refund')
        UNION ALL SELECT CASE p.mode WHEN 'card_sulimha_nabil' THEN 'nabil_pos' ELSE 'hbl_pos' END, (o.paid_at + interval '345 minutes')::date, p.amount
          FROM order_payments p JOIN orders o ON o.id = p.order_id WHERE p.mode IN ('card_sulimha_nabil','card_sulimha_hbl') AND (o.payment_status = 'paid' OR (o.payment_status = 'cancelled' AND EXISTS (SELECT 1 FROM card_refunds c WHERE c.order_id = o.id AND c.kind = 'cancel'))) AND (o.paid_at + interval '345 minutes')::date >= (SELECT start_date FROM ledger_settings WHERE book = ${SULIMHA})
        UNION ALL SELECT CASE r.mode WHEN 'card_sulimha_nabil' THEN 'nabil_pos' ELSE 'hbl_pos' END, r.receipt_date, r.amount
          FROM customer_receipts r WHERE r.mode IN ('card_sulimha_nabil','card_sulimha_hbl') AND r.status = 'active' AND r.receipt_date >= (SELECT start_date FROM ledger_settings WHERE book = ${SULIMHA})
        UNION ALL SELECT CASE c.mode WHEN 'card_sulimha_nabil' THEN 'nabil_pos' ELSE 'hbl_pos' END, c.day, -c.amount
          FROM card_refunds c WHERE c.mode IN ('card_sulimha_nabil','card_sulimha_hbl') AND c.method = 'machine' AND c.day >= (SELECT start_date FROM ledger_settings WHERE book = ${SULIMHA})
      ) t
      WHERE day BETWEEN ${from} AND ${to} AND day < ${today()}
        AND NOT EXISTS (SELECT 1 FROM hotel_device_settlements d WHERE d.device = t.device AND d.sales_day = t.day AND d.status = 'active')
      GROUP BY device, day ORDER BY day DESC`);
    return { from, to, settled: done.map(d => ({ id: d.id, settlementNo: d.settlement_no, device: d.device, salesDay: String(d.sales_day).slice(0, 10), gross: Number(d.gross), fee: Number(d.fee), netReceived: Number(d.net_received), bank: d.bank,
      receivedDay: String(d.received_day).slice(0, 10), reference: d.reference, status: d.status, voidReason: d.void_reason, createdBy: d.created_by, prints: Number(d.prints) })),
      toSettle: open.filter(o => Number(o.n) > 0.004).map(o => ({ device: o.device, salesDay: o.day, gross: r2(Number(o.n)) })) };
  });
});
router.post("/hotel/device-settlements", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const b = req.body ?? {};
  await run(res, () => txAs(async (tx) => {
    const device = String(b.device ?? ""), salesDay = String(b.salesDay ?? ""), receivedDay = isDay(b.receivedDay) ? b.receivedDay : today();
    if (!DEVICES.includes(device)) throw new HotelError(400, "Choose the device: Sulimha Nabil POS, HBL POS, Nabil QR or HBL QR.");
    if (!isDay(salesDay) || salesDay >= today()) throw new HotelError(400, "Choose a day that has ended.");
    if (receivedDay < salesDay || receivedDay > today()) throw new HotelError(400, "The money arrives on or after the sales day, and not in the future.");
    const bank = b.bank === "nabil" || b.bank === "hbl" ? b.bank : null;
    if (!bank) throw new HotelError(400, "Choose the bank that received it: Nabil or HBL.");
    await lockMethodChanges(tx); // 086: no café payment method changes while the takings are added up
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`device:${device}:${salesDay}`}))`);
    const gross = await takings(tx, device, salesDay);
    if (!(gross > 0)) throw new HotelError(400, `Nothing was taken on that device on ${salesDay}.`);
    const fee = r2(Number(b.fee ?? 0));
    if (!(fee >= 0 && fee < gross)) throw new HotelError(400, "Enter the fee the bank kept (0 or more, less than the takings).");
    // the number is taken last, after every check: a refusal never uses one (gap-free; a void keeps its number)
    const settlementNo = await nextVoucherNumber(tx, "SDDS", "SD-DS", new Date(`${receivedDay}T06:00:00Z`));
    const [s] = await rows(tx, sql`INSERT INTO hotel_device_settlements (settlement_no, device, sales_day, gross, fee, net_received, bank, received_day, reference, created_by)
      VALUES (${settlementNo}, ${device}, ${salesDay}, ${gross}, ${fee}, ${r2(gross - fee)}, ${bank}, ${receivedDay}, ${String(b.reference ?? "").slice(0, 120) || null}, ${userOf(req)}) RETURNING id`);
    logActivity(req, { what: `Recorded ${MODE_LABEL[device] ?? device} settlement ${settlementNo} for ${bsDay(salesDay)}: takings ${rs(gross)}, fee ${rs(fee)}, ${rs(r2(gross - fee))} into ${bank === "hbl" ? "HBL" : "Nabil"} bank on ${bsDay(receivedDay)}`, refType: "device_settlement", refId: s.id });
    return { id: s.id, settlementNo, gross, fee, netReceived: r2(gross - fee) };
  }), 201);
});
router.post("/hotel/device-settlements/:id/void", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!VOIDERS.includes(roleOf(req))) { res.status(403).json({ error: "Only the admin or the accountant can void a device settlement." }); return; }
  const reason = String(req.body?.reason ?? "").trim().slice(0, 300);
  await run(res, async () => {
    if (!reason) throw new HotelError(400, "Give the reason for voiding it.");
    const r = await rows(db, sql`UPDATE hotel_device_settlements SET status = 'void', void_reason = ${reason}, voided_by = ${userOf(req)}, voided_at = ${new Date()} WHERE id = ${Number(req.params.id)} AND status = 'active' RETURNING id, settlement_no, device, to_char(sales_day, 'YYYY-MM-DD') AS sales_day, net_received`);
    if (!r.length) throw new HotelError(400, "That settlement is not active.");
    logActivity(req, { page: "hotel_money", action: "change", what: `Voided ${MODE_LABEL[r[0].device] ?? r[0].device} settlement ${r[0].settlement_no ?? ""} for ${bsDay(r[0].sales_day)} of ${rs(r[0].net_received)}: ${reason}`.replace(/  +/g, " "), refType: "device_settlement", refId: r[0].id });
    return { success: true };
  });
});
// the settlement voucher (SD-DS-): the original by anyone who records settlements, a reprint by the admin with a reason (Copy of Original (n))
router.post("/hotel/device-settlements/:id/print", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const out = await txAs(async (tx) => {
      const [d] = await rows(tx, sql`SELECT * FROM hotel_device_settlements WHERE id = ${Number(req.params.id)} FOR UPDATE`);
      if (!d) throw new HotelError(404, "Settlement not found.");
      if (!d.settlement_no) throw new HotelError(400, "This settlement was recorded before settlements were numbered: it has no voucher.");
      const copyNo = await logPrint(tx, "device_settlement", d.id, roleOf(req), userOf(req), String(req.body?.reason ?? "").trim().slice(0, 300) || null);
      const cafe = await cafeTakings(tx, d.device, String(d.sales_day).slice(0, 10));
      logActivity(req, { what: copyNo ? `Reprinted settlement voucher ${d.settlement_no} (copy ${copyNo}${req.body?.reason ? `: ${String(req.body.reason).trim().slice(0, 300)}` : ""})` : `Printed settlement voucher ${d.settlement_no}`, refType: "device_settlement", refId: d.id });
      return { pdf: await deviceSettlementPdf(d, cafe, await sulimha(tx), copyNo, userOf(req)), name: String(d.settlement_no) };
    });
    res.setHeader("Content-Disposition", `inline; filename="${out.name.replace(/[^A-Za-z0-9._-]+/g, "_")}.pdf"`);
    res.setHeader("Access-Control-Expose-Headers", "Content-Disposition");
    res.setHeader("Cache-Control", "no-store");
    res.type("application/pdf").send(out.pdf);
  } catch (e: any) {
    if (e instanceof HotelError) { res.status(e.status).json({ error: e.message }); return; }
    if (uniqueViolation(e)) { res.status(409).json({ error: "Printed at the same moment by someone else. Try again." }); return; }
    throw e;
  }
});

// ── the front-desk cash box count: expected = the cash Sulimha's documents put in and took out since the book's start
// (plus the opening cash), so a count before posting can still be checked; the difference posts to S7050 ──
export async function cashExpected(ex: any, day: string) {
  const st = await bookState(ex);
  const [x] = await rows(ex, sql`SELECT
      COALESCE((SELECT SUM(debit - credit) FROM opening_balance_lines WHERE book = ${SULIMHA} AND account_code = 'S1100'), 0)
      + COALESCE((SELECT SUM(CASE WHEN kind IN ('deposit','payment') THEN amount WHEN kind = 'refund' THEN -amount ELSE 0 END) FROM hotel_payments
          WHERE mode = 'cash' AND status = 'active' AND day BETWEEN ${st.startDate} AND ${day}), 0)
      + COALESCE((SELECT SUM(amount_received) FROM hotel_platform_settlements WHERE bank = 'cash' AND status = 'active' AND day BETWEEN ${st.startDate} AND ${day}), 0)
      - COALESCE((SELECT SUM(COALESCE(paid_npr, amount)) FROM hotel_commissions WHERE paid_bank = 'cash' AND status = 'paid' AND paid_day BETWEEN ${st.startDate} AND ${day}), 0)
      + COALESCE((SELECT SUM(difference) FROM hotel_cash_counts WHERE status = 'active' AND day >= ${st.startDate} AND day < ${day}), 0) AS n`);
  return r2(Number(x?.n ?? 0));
}
router.get("/hotel/cash-counts", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const day = isDay(req.query.day) ? String(req.query.day) : today();
    const list = await rows(db, sql`SELECT * FROM hotel_cash_counts ORDER BY day DESC, id DESC LIMIT 60`);
    return { day, expected: await cashExpected(db, day), counts: list.map(c => ({ id: c.id, day: String(c.day).slice(0, 10), expected: Number(c.expected), counted: Number(c.counted), difference: Number(c.difference),
      note: c.note, status: c.status, voidReason: c.void_reason, countedBy: c.counted_by })) };
  });
});
router.post("/hotel/cash-counts", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const b = req.body ?? {};
  await run(res, () => txAs(async (tx) => {
    const day = isDay(b.day) ? b.day : today();
    if (day > today()) throw new HotelError(400, "A count cannot be for a future day.");
    const counted = r2(Number(b.counted));
    if (!(counted >= 0)) throw new HotelError(400, "Enter the cash counted.");
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`cash-count:${day}`}))`);
    const expected = await cashExpected(tx, day), difference = r2(counted - expected);
    const note = String(b.note ?? "").trim().slice(0, 300) || null;
    if (Math.abs(difference) > 0.004 && !note) throw new HotelError(400, `The count is Rs. ${Math.abs(difference).toFixed(2)} ${difference < 0 ? "short" : "over"}: add a note.`, { expected, difference } as any);
    const [c] = await rows(tx, sql`INSERT INTO hotel_cash_counts (day, expected, counted, difference, note, counted_by) VALUES (${day}, ${expected}, ${counted}, ${difference}, ${note}, ${userOf(req)}) RETURNING id`);
    logActivity(req, { what: `Counted the hotel cash box for ${bsDay(day)}: ${rs(counted)} against ${rs(expected)} expected${Math.abs(difference) > 0.004 ? `, ${rs(Math.abs(difference))} ${difference < 0 ? "short" : "over"} (${note})` : ""}`, refType: "cash_count", refId: c.id });
    return { id: c.id, expected, counted, difference };
  }), 201);
});
router.post("/hotel/cash-counts/:id/void", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!VOIDERS.includes(roleOf(req))) { res.status(403).json({ error: "Only the admin or the accountant can void a cash count." }); return; }
  const reason = String(req.body?.reason ?? "").trim().slice(0, 300);
  await run(res, async () => {
    if (!reason) throw new HotelError(400, "Give the reason for voiding it.");
    const r = await rows(db, sql`UPDATE hotel_cash_counts SET status = 'void', void_reason = ${reason}, voided_by = ${userOf(req)}, voided_at = ${new Date()} WHERE id = ${Number(req.params.id)} AND status = 'active' RETURNING id, to_char(day, 'YYYY-MM-DD') AS day, counted`);
    if (!r.length) throw new HotelError(400, "That count is not active.");
    logActivity(req, { page: "hotel_money", action: "change", what: `Voided the hotel cash count of ${bsDay(r[0].day)} (${rs(r[0].counted)}): ${reason}`, refType: "cash_count", refId: r[0].id });
    return { success: true };
  });
});

export default router;

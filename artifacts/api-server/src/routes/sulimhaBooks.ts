// Hotel H2b slice 2 (owner, 2026-12-07): Sulimha Durbar's books, inside Hotel only. Every route here is fixed to the
// sulimha book (lib/sulimhaBooks.ts, lib/sulimhaChart.ts); LHC's routes are fixed to lhc. Area hotel_books (admin and
// accountant) for the books; device settlements and cash counts are front-desk documents (area hotel_money).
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
import { unmirrorable, postLinkedJournal } from "../lib/sulimhaMirror";
// a chart change: the transaction first, then its audit rows (written only when the change committed)
async function audited<T>(fn: (tx: any, log: AuditRow[]) => Promise<T>): Promise<T> {
  const log: AuditRow[] = [];
  const out = await db.transaction(tx => fn(tx, log));
  for (const l of log) await audit(l);
  return out;
}
import { r2 } from "../lib/hotelFolio";
import { bsLabel } from "../lib/fiscal";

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
  await run(res, async () => { const s = await bookState(db); return db.transaction(tx => postLinkedJournal(tx, id, req.body, userOf(req), s.startDate, today())); }, 201);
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
  await run(res, () => db.transaction(tx => postDay(tx, dayParam(req), today(), userOf(req))), 201);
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
router.get("/hotel/books/profit-loss", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => { const { from, to } = range(req); return (await sulimhaStatements(db, from, to)).profitLoss; });
});
router.get("/hotel/books/balance-sheet", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => { const at = isDay(req.query.at) ? String(req.query.at) : today(); return (await sulimhaStatements(db, at.slice(0, 8) + "01", at)).balanceSheet; });
});

// ── the chart ──
router.get("/hotel/books/accounts", authenticate, async (_req: AuthRequest, res: Response): Promise<void> => { await run(res, () => chartList(db)); });
router.post("/hotel/books/accounts", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, () => audited((tx, log) => addAccount(tx, req.body ?? {}, userOf(req), req.ip ?? null, log)), 201);
});
router.patch("/hotel/books/accounts/:code", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, () => audited((tx, log) => editAccount(tx, String(req.params.code), req.body ?? {}, userOf(req), req.ip ?? null, log)));
});
router.delete("/hotel/books/accounts/:code", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, () => audited((tx, log) => deleteAccount(tx, String(req.params.code), userOf(req), req.ip ?? null, log)));
});
router.post("/hotel/books/accounts/:code/requests", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, () => audited((tx, log) => requestChange(tx, String(req.params.code), req.body ?? {}, userOf(req), req.ip ?? null, log)), 201);
});
router.post("/hotel/books/requests/:id/decide", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, () => audited((tx, log) => decideChange(tx, Number(req.params.id), req.body ?? {}, userOf(req), roleOf(req), req.ip ?? null, log)));
});
router.post("/hotel/books/chart/approve", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, () => audited((tx, log) => approveChart(tx, userOf(req), roleOf(req), req.ip ?? null, log)));
});

// ── opening balances (as at the day before the start) ──
router.get("/hotel/books/opening", authenticate, async (_req: AuthRequest, res: Response): Promise<void> => { await run(res, () => openingDraft(db)); });
router.post("/hotel/books/opening/fill", authenticate, async (req: AuthRequest, res: Response): Promise<void> => { await run(res, () => db.transaction(tx => fillOpening(tx, userOf(req)))); });
router.post("/hotel/books/opening/lines", authenticate, async (req: AuthRequest, res: Response): Promise<void> => { await run(res, () => db.transaction(tx => addOpeningLine(tx, req.body ?? {}, userOf(req))), 201); });
router.delete("/hotel/books/opening/lines/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => { await run(res, () => db.transaction(tx => removeOpeningLine(tx, Number(req.params.id), userOf(req)))); });
router.post("/hotel/books/opening/confirm", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!["admin", "accountant"].includes(roleOf(req))) { res.status(403).json({ error: "The admin or the accountant confirms the opening balances." }); return; }
  await run(res, () => db.transaction(tx => confirmOpening(tx, userOf(req))));
});

// ── device settlements: a day's takings on one of Sulimha's four devices, settled to its bank less the fee ──
const DEVICES = Object.keys(MONEY_ACCOUNT).filter(d => d !== "cash");
async function takings(ex: any, device: string, day: string) {
  const [t] = await rows(ex, sql`SELECT COALESCE(SUM(CASE WHEN kind = 'refund' THEN -amount ELSE amount END), 0) AS n FROM hotel_payments
    WHERE mode = ${device} AND day = ${day} AND status = 'active' AND kind IN ('deposit','payment','refund')`);
  return r2(Number(t?.n ?? 0));
}
router.get("/hotel/device-settlements", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const to = isDay(req.query.to) ? String(req.query.to) : today(), from = isDay(req.query.from) ? String(req.query.from) : addDays(to, -30);
    const done = await rows(db, sql`SELECT * FROM hotel_device_settlements WHERE sales_day BETWEEN ${from} AND ${to} ORDER BY sales_day DESC, device`);
    const open = await rows(db, sql`SELECT mode AS device, day::text AS day, SUM(CASE WHEN kind = 'refund' THEN -amount ELSE amount END) AS n FROM hotel_payments
      WHERE mode IN ('nabil_pos','hbl_pos','nabil_qr','hbl_qr') AND status = 'active' AND kind IN ('deposit','payment','refund') AND day BETWEEN ${from} AND ${to} AND day < ${today()}
        AND NOT EXISTS (SELECT 1 FROM hotel_device_settlements d WHERE d.device = hotel_payments.mode AND d.sales_day = hotel_payments.day AND d.status = 'active')
      GROUP BY mode, day ORDER BY day DESC`);
    return { from, to, settled: done.map(d => ({ id: d.id, device: d.device, salesDay: String(d.sales_day).slice(0, 10), gross: Number(d.gross), fee: Number(d.fee), netReceived: Number(d.net_received), bank: d.bank,
      receivedDay: String(d.received_day).slice(0, 10), reference: d.reference, status: d.status, voidReason: d.void_reason, createdBy: d.created_by })),
      toSettle: open.filter(o => Number(o.n) > 0.004).map(o => ({ device: o.device, salesDay: o.day, gross: r2(Number(o.n)) })) };
  });
});
router.post("/hotel/device-settlements", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const b = req.body ?? {};
  await run(res, () => db.transaction(async (tx) => {
    const device = String(b.device ?? ""), salesDay = String(b.salesDay ?? ""), receivedDay = isDay(b.receivedDay) ? b.receivedDay : today();
    if (!DEVICES.includes(device)) throw new HotelError(400, "Choose the device: Sulimha Nabil POS, HBL POS, Nabil QR or HBL QR.");
    if (!isDay(salesDay) || salesDay >= today()) throw new HotelError(400, "Choose a day that has ended.");
    if (receivedDay < salesDay || receivedDay > today()) throw new HotelError(400, "The money arrives on or after the sales day, and not in the future.");
    const bank = b.bank === "nabil" || b.bank === "hbl" ? b.bank : null;
    if (!bank) throw new HotelError(400, "Choose the bank that received it: Nabil or HBL.");
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`device:${device}:${salesDay}`}))`);
    const gross = await takings(tx, device, salesDay);
    if (!(gross > 0)) throw new HotelError(400, `Nothing was taken on that device on ${salesDay}.`);
    const fee = r2(Number(b.fee ?? 0));
    if (!(fee >= 0 && fee < gross)) throw new HotelError(400, "Enter the fee the bank kept (0 or more, less than the takings).");
    const [s] = await rows(tx, sql`INSERT INTO hotel_device_settlements (device, sales_day, gross, fee, net_received, bank, received_day, reference, created_by)
      VALUES (${device}, ${salesDay}, ${gross}, ${fee}, ${r2(gross - fee)}, ${bank}, ${receivedDay}, ${String(b.reference ?? "").slice(0, 120) || null}, ${userOf(req)}) RETURNING id`);
    return { id: s.id, gross, fee, netReceived: r2(gross - fee) };
  }), 201);
});
router.post("/hotel/device-settlements/:id/void", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!VOIDERS.includes(roleOf(req))) { res.status(403).json({ error: "Only the admin or the accountant can void a device settlement." }); return; }
  const reason = String(req.body?.reason ?? "").trim().slice(0, 300);
  await run(res, async () => {
    if (!reason) throw new HotelError(400, "Give the reason for voiding it.");
    const r = await rows(db, sql`UPDATE hotel_device_settlements SET status = 'void', void_reason = ${reason}, voided_by = ${userOf(req)}, voided_at = ${new Date()} WHERE id = ${Number(req.params.id)} AND status = 'active' RETURNING id`);
    if (!r.length) throw new HotelError(400, "That settlement is not active.");
    return { success: true };
  });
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
  await run(res, () => db.transaction(async (tx) => {
    const day = isDay(b.day) ? b.day : today();
    if (day > today()) throw new HotelError(400, "A count cannot be for a future day.");
    const counted = r2(Number(b.counted));
    if (!(counted >= 0)) throw new HotelError(400, "Enter the cash counted.");
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`cash-count:${day}`}))`);
    const expected = await cashExpected(tx, day), difference = r2(counted - expected);
    const note = String(b.note ?? "").trim().slice(0, 300) || null;
    if (Math.abs(difference) > 0.004 && !note) throw new HotelError(400, `The count is Rs. ${Math.abs(difference).toFixed(2)} ${difference < 0 ? "short" : "over"}: add a note.`, { expected, difference } as any);
    const [c] = await rows(tx, sql`INSERT INTO hotel_cash_counts (day, expected, counted, difference, note, counted_by) VALUES (${day}, ${expected}, ${counted}, ${difference}, ${note}, ${userOf(req)}) RETURNING id`);
    return { id: c.id, expected, counted, difference };
  }), 201);
});
router.post("/hotel/cash-counts/:id/void", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!VOIDERS.includes(roleOf(req))) { res.status(403).json({ error: "Only the admin or the accountant can void a cash count." }); return; }
  const reason = String(req.body?.reason ?? "").trim().slice(0, 300);
  await run(res, async () => {
    if (!reason) throw new HotelError(400, "Give the reason for voiding it.");
    const r = await rows(db, sql`UPDATE hotel_cash_counts SET status = 'void', void_reason = ${reason}, voided_by = ${userOf(req)}, voided_at = ${new Date()} WHERE id = ${Number(req.params.id)} AND status = 'active' RETURNING id`);
    if (!r.length) throw new HotelError(400, "That count is not active.");
    return { success: true };
  });
});

export default router;

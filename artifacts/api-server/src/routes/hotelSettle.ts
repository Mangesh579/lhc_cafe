// Hotel: paying later, platform settlements and commissions (owner, 2026-12-06; migration 044; lib/hotelSettle.ts).
// The grid's area "hotel_platform" decides who views (accountant, supervisor, reception) and who records (accountant);
// the admin always can. Voids are fixed in code: the admin and the accountant, with a reason. Nothing is posted (H2b).
import { Router } from "express";
import type { Response } from "express";
import { db } from "@workspace/db";
import { authenticate, type AuthRequest } from "../middlewares/auth";
import { nepalDay, isDay } from "../lib/ledgerData";
import { HotelError, uniqueViolation } from "../lib/hotel";
import { folioOf } from "../lib/hotelFolio";
import { receivablesByPayer, settlementList, createSettlement, voidSettlement, commissionList, addCommission, payCommission, voidCommission, owedLines, paymentState } from "../lib/hotelSettle";
import { addDaysTo } from "../lib/bsCore";

const router = Router();
const VOIDERS = ["admin", "accountant"];
const roleOf = (req: AuthRequest) => (req.user?.role as string | undefined) ?? "";
const userOf = (req: AuthRequest) => req.user?.username ?? "user";
const idOf = (raw: string | string[]) => parseInt(Array.isArray(raw) ? raw[0] : raw, 10);
const clean = (v: unknown, max: number): string | null => { const s = String(v ?? "").trim().slice(0, max); return s || null; };
const today = () => nepalDay(new Date());

async function run(res: Response, fn: () => Promise<unknown>, status = 200) {
  try { const out = await fn(); if (!res.headersSent) res.status(status).json(out); }
  catch (e: any) {
    if (e instanceof HotelError) { res.status(e.status).json({ error: e.message, ...e.extra }); return; }
    if (uniqueViolation(e)) { res.status(409).json({ error: "Someone else saved this at the same moment. Refresh and try again." }); return; }
    throw e;
  }
}

// ── receivables: what each platform or payer still owes, one line per booking ──
router.get("/hotel/platform-receivables", authenticate, async (_req: AuthRequest, res: Response): Promise<void> => {
  await run(res, () => receivablesByPayer(db, today()));
});

router.get("/hotel/platform-settlements", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const t = today();
  const from = isDay(req.query.from) ? String(req.query.from) : addDaysTo(t, -90), to = isDay(req.query.to) ? String(req.query.to) : t;
  await run(res, async () => ({ from, to, settlements: await settlementList(db, from, to) }));
});

router.post("/hotel/platform-settlements", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const id = await db.transaction(tx => createSettlement(tx, req.body ?? {}, userOf(req), today()));
    return { id };
  }, 201);
});

router.post("/hotel/platform-settlements/:id/void", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!VOIDERS.includes(roleOf(req))) { res.status(403).json({ error: "Only the admin or the accountant can void a settlement." }); return; }
  await run(res, () => db.transaction(tx => voidSettlement(tx, idOf(req.params.id), clean(req.body?.reason, 300), userOf(req))));
});

// ── commissions ──
router.get("/hotel/commissions", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, () => commissionList(db, today(), req.query.status ? String(req.query.status) : undefined));
});
router.post("/hotel/commissions", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, () => db.transaction(tx => addCommission(tx, req.body ?? {}, userOf(req))), 201);
});
router.post("/hotel/commissions/:id/pay", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, () => db.transaction(tx => payCommission(tx, idOf(req.params.id), req.body ?? {}, userOf(req), today())));
});
router.post("/hotel/commissions/:id/void", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!VOIDERS.includes(roleOf(req))) { res.status(403).json({ error: "Only the admin or the accountant can void a commission." }); return; }
  await run(res, () => db.transaction(tx => voidCommission(tx, idOf(req.params.id), clean(req.body?.reason, 300), userOf(req))));
});

// ── payment state badges for a list of bookings (rooms list, check-out list): ?ids=1,2,3 (at most 100) ──
router.get("/hotel/payment-states", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const ids = [...new Set(String(req.query.ids ?? "").split(",").map(Number).filter(n => Number.isInteger(n) && n > 0))].slice(0, 100);
  await run(res, async () => {
    const t = today();
    const owed = await owedLines(db, t, ids);
    const out: Record<number, unknown> = {};
    for (const id of ids) {
      const f = await folioOf(db, id, { today: t }).catch(() => null);
      if (f) out[id] = paymentState(f, owed.filter(o => o.reservationId === id));
    }
    return out;
  });
});

export default router;

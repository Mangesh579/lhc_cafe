// Hotel: paying later, platform settlements and commissions (owner, 2026-12-06; migration 044; lib/hotelSettle.ts).
// The grid's area "hotel_platform" decides who views (accountant, supervisor, reception) and who records (accountant);
// the admin always can. Voids are fixed in code: the admin and the accountant, with a reason. Nothing is posted (H2b).
import { Router } from "express";
import type { Response } from "express";
import { db } from "@workspace/db";
import { authenticate, type AuthRequest } from "../middlewares/auth";
import { nepalDay, isDay } from "../lib/ledgerData";
import { HotelError, uniqueViolation } from "../lib/hotel";
import { folioOf, invoiceRate, logPrint, sulimha } from "../lib/hotelFolio";
import { settlementPdf, commissionPaymentPdf } from "../lib/hotelDocs";
import { hotelPlatformSettlementsTable, hotelCommissionsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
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

// a payout in dollars: NRB's rate of its day is fetched before the transaction opens (never a network call under a row lock)
const prefetchUsd = async (b: any) => { if (b?.currency === "USD") await invoiceRate(db, isDay(b?.day) ? b.day : today(), true).catch(() => null); };

router.post("/hotel/platform-settlements", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    await prefetchUsd(req.body);
    return db.transaction(tx => createSettlement(tx, req.body ?? {}, userOf(req), today()));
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
// a commission typed by hand: the admin or the accountant (a fixed rule; the Hotel manager bundle edits the area but not this)
router.post("/hotel/commissions", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!VOIDERS.includes(roleOf(req))) { res.status(403).json({ error: "Only the admin or the accountant can enter a commission by hand." }); return; }
  await run(res, () => db.transaction(tx => addCommission(tx, req.body ?? {}, userOf(req))), 201);
});
router.post("/hotel/commissions/:id/pay", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => { await prefetchUsd(req.body); return db.transaction(tx => payCommission(tx, idOf(req.params.id), req.body ?? {}, userOf(req), today())); });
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

// ── migration 045: the printed vouchers. The first print is the original (anyone who may view); a reprint is the admin's,
// with a reason, and says COPY OF ORIGINAL - n (hotel_print_log, like Sulimha's invoices and receipts) ──
async function sendPdf(res: Response, fn: () => Promise<{ pdf: Buffer; name: string }>) {
  try {
    const { pdf, name } = await fn();
    res.setHeader("Content-Disposition", `inline; filename="${name.replace(/[^A-Za-z0-9._-]+/g, "_")}.pdf"`);
    res.setHeader("Access-Control-Expose-Headers", "Content-Disposition");
    res.setHeader("Cache-Control", "no-store");
    res.type("application/pdf").send(pdf);
  } catch (e: any) {
    if (e instanceof HotelError) { res.status(e.status).json({ error: e.message }); return; }
    if (uniqueViolation(e)) { res.status(409).json({ error: "Printed at the same moment by someone else. Try again." }); return; }
    throw e;
  }
}
router.post("/hotel/platform-settlements/:id/print", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await sendPdf(res, () => db.transaction(async (tx) => {
    const id = idOf(req.params.id);
    const [s] = await tx.select().from(hotelPlatformSettlementsTable).where(eq(hotelPlatformSettlementsTable.id, id)).for("update");
    if (!s) throw new HotelError(404, "Settlement not found.");
    if (!s.settlementNo) throw new HotelError(400, "This settlement was recorded before settlements were numbered: it has no voucher.");
    const copyNo = await logPrint(tx, "settlement", id, roleOf(req), userOf(req), clean(req.body?.reason, 300));
    const [x] = await settlementList(tx, s.day, s.day).then(l => l.filter(y => y.id === id));
    return { pdf: await settlementPdf(s, x.payer ?? "", x.lines, await sulimha(tx), copyNo, userOf(req)), name: s.settlementNo };
  }));
});
router.post("/hotel/commissions/:id/print", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await sendPdf(res, () => db.transaction(async (tx) => {
    const id = idOf(req.params.id);
    const [c] = await tx.select().from(hotelCommissionsTable).where(eq(hotelCommissionsTable.id, id)).for("update");
    if (!c) throw new HotelError(404, "Commission not found.");
    if (!c.paymentNo) throw new HotelError(400, "Only a commission paid with a payment number has a voucher.");
    const copyNo = await logPrint(tx, "commission_payment", id, roleOf(req), userOf(req), clean(req.body?.reason, 300));
    const x = (await commissionList(tx, today())).lines.find(l => l.id === id)!;
    return { pdf: await commissionPaymentPdf({ ...c, bookingRef: x.bookingRef, guest: x.guest }, x.channel ?? "", await sulimha(tx), copyNo, userOf(req)), name: c.paymentNo };
  }));
});

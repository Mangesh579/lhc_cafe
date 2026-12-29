// Build 17 part 3 (owner's brief 2026-12-21; migration 069): Hotel > Accounts > Paper invoices. Sulimha's tax invoices and credit
// notes written on paper before the go-live date (lib/sulimhaPaper.ts). Listing is the page's View; adding is Add on Sulimha's
// accounts (the admin and the accountant by default); voiding is on the locked list, the admin's and the accountant's (fixed).
import { Router } from "express";
import type { Response } from "express";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { authenticate, type AuthRequest } from "../middlewares/auth";
import { HotelError } from "../lib/hotel";
import { nepalDay, isDay } from "../lib/ledgerData";
import { vatRateOn } from "../lib/taxes";
import { logActivity, rs, bsDay, plain } from "../lib/activity";
import { validatePaper, addPaper, paperLines, paperSummary, goLiveDate, PAPER_METHODS } from "../lib/sulimhaPaper";

const router = Router();
const roleOf = (req: AuthRequest) => (req.user?.role as string | undefined) ?? "";
const userOf = (req: AuthRequest) => req.user?.username ?? "user";
const VOIDERS = ["admin", "accountant"];
const PAGE = "hotel_books";
const words = (kind: string) => (kind === "credit_note" ? "paper credit note" : "paper invoice");
async function run(res: Response, fn: () => Promise<unknown>) {
  try { res.json(await fn()); }
  catch (e: any) { if (e instanceof HotelError) { res.status(e.status).json({ error: e.message }); return; } throw e; }
}

router.get("/hotel/books/paper-invoices", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const from = String(req.query.from ?? ""), to = String(req.query.to ?? "");
  if (!isDay(from) || !isDay(to) || from > to) { res.status(400).json({ error: "Choose the days." }); return; }
  const lines = await paperLines(db, from, to), active = lines.filter(l => l.status === "active");
  const sign = (l: { kind: string }) => (l.kind === "credit_note" ? -1 : 1);
  const sum = (k: "taxable" | "nonTaxable" | "vat" | "total") => Math.round(active.reduce((t, l) => t + sign(l) * l[k], 0) * 100) / 100;
  res.json({ from, to, goLiveDate: await goLiveDate(db), lines, totals: { count: active.length, taxable: sum("taxable"), nonTaxable: sum("nonTaxable"), vat: sum("vat"), total: sum("total") },
    canVoid: VOIDERS.includes(roleOf(req)) });
});

// the month's paper invoices added up by VAT rate and by payment method, for the accountant's own journal; read only
router.get("/hotel/books/paper-summary", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const year = Number(req.query.year), month = Number(req.query.month);
  if (!(Number.isInteger(year) && year >= 2080 && year <= 2100 && Number.isInteger(month) && month >= 1 && month <= 12)) { res.status(400).json({ error: "Choose the BS month." }); return; }
  await run(res, () => paperSummary(db, year, month));
});

router.post("/hotel/books/paper-invoices", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const today = nepalDay(new Date());
  const { registeredOn } = await import("../lib/sulimhaPurchases");
  const v = validatePaper(req.body, { today, goLive: await goLiveDate(db), vatRate: (await vatRateOn(String(req.body?.invoiceDate ?? today))) ?? 13, registeredOn: await registeredOn(db) });
  if ("error" in v) { res.status(400).json({ error: v.error }); return; }
  await run(res, async () => {
    const id = await addPaper(db, v.input, userOf(req));
    const i = v.input;
    logActivity(req, { page: PAGE, action: "add", refType: "sulimha_paper_invoice", refId: id,
      what: `Entered ${words(i.kind)} ${i.paperNo} of ${bsDay(i.invoiceDate)} for ${plain(i.buyerName)}: ${rs(i.total)}, VAT ${rs(i.vat)}${i.paymentMethod ? `, ${PAPER_METHODS[i.paymentMethod].label.toLowerCase()}` : ""}${i.againstNo ? `, on invoice ${i.againstNo}` : ""}` });
    res.status(201);
    return { id, warnings: v.warnings };
  });
});

router.post("/hotel/books/paper-invoices/:id/void", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!VOIDERS.includes(roleOf(req))) { res.status(403).json({ error: "Only the admin or the accountant can void a paper invoice." }); return; }
  const reason = String(req.body?.reason ?? "").trim().slice(0, 300);
  if (!reason) { res.status(400).json({ error: "Give the reason for voiding it." }); return; }
  await run(res, async () => {
    const { filedMonthOf } = await import("../lib/sulimhaPurchases");
    const [p]: any[] = ((await db.execute(sql`SELECT to_char(invoice_date, 'YYYY-MM-DD') AS day FROM sulimha_paper_invoices WHERE id = ${Number(req.params.id)}`)) as any).rows ?? [];
    const filed = p ? await filedMonthOf(db, p.day) : null;
    if (filed) throw new HotelError(400, `Sulimha's VAT return for ${filed} is filed: that month is read-only (enter a paper credit note in an open month instead).`);
    const r = await db.execute(sql`UPDATE sulimha_paper_invoices SET status = 'void', void_reason = ${reason}, voided_by = ${userOf(req)}, voided_at = ${new Date()}
      WHERE id = ${Number(req.params.id)} AND status = 'active' RETURNING id, kind, paper_no, to_char(invoice_date, 'YYYY-MM-DD') AS day, total`);
    const x: any = ((r as any).rows ?? r)[0];
    if (!x) throw new HotelError(400, "That paper invoice is not active.");
    logActivity(req, { page: PAGE, action: "change", refType: "sulimha_paper_invoice", refId: x.id, what: `Voided ${words(x.kind)} ${x.paper_no} of ${bsDay(x.day)} (${rs(x.total)}): ${reason}` });
    return { success: true };
  });
});

// Build 17: the sales book of one BS month as IRD's upload file (DRAFT until IRD's template is here; lib/reports/irdUpload.ts)
router.get("/hotel/books/ird-upload/sales", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const year = Number(req.query.year), month = Number(req.query.month);
  if (!(Number.isInteger(year) && year >= 2080 && year <= 2100 && Number.isInteger(month) && month >= 1 && month <= 12)) { res.status(400).json({ error: "Choose the BS month." }); return; }
  const { salesUploadWorkbook, UPLOAD_DRAFT } = await import("../lib/reports/irdUpload");
  const f = await salesUploadWorkbook(year, month);
  logActivity(req, { page: PAGE, action: "export", what: `Downloaded Sulimha's sales book upload file${UPLOAD_DRAFT ? " (draft)" : ""} for ${f.label}: ${f.nil ? "no sales (a nil month)" : `${f.rows} lines`}` });
  res.setHeader("Content-Disposition", `attachment; filename="${f.fileName}"`);
  res.setHeader("Access-Control-Expose-Headers", "Content-Disposition");
  res.type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").send(f.buffer);
});

export default router;

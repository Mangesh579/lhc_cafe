// Step 4a: the books from the ledger (docs/specs/step4-reports.md). GET only; admin and accountant only. Every report
// carries its period (in BS and AD) and the "Posted up to" line with the unposted-days warning.
import { exportArea, can as canAccess, AREA } from "../lib/access";
import { IRD_ROLE, irdExport } from "../lib/ird";
import { audit } from "../lib/audit";
import { Router } from "express";
import type { Response, NextFunction } from "express";
import { authenticate, type AuthRequest } from "../middlewares/auth";
import { isDay } from "../lib/ledgerData";
import { trialBalance } from "../lib/ledger";
import { db } from "@workspace/db";
import { resolvePeriod, asAt, postedInfo, reportMeta } from "../lib/reports/periods";
import { dayBook, generalLedger, book, trialBalancePeriod, journalParties, BOOKS, VOUCHER_TYPES, KINDS } from "../lib/reports/books";
import { entryDetail, sourceDocument, consumptionView, SOURCE_LINKS } from "../lib/reports/drilldown";
import { bsLabel, bsMonthRange } from "../lib/fiscal";
import { EXPORTS, ExportError, irdRange } from "../lib/reports/exportDocs";
const SULIMHA_VAT_EXPORTS = new Set(["sulimha-purchase-register", "sulimha-vat-return", "sulimha-vat-filings"]);
import { salesRegister, purchaseRegister, auditTrail } from "../lib/reports/irdRegisters";
import { toXlsx, toPdf, PDF_LIMIT, PDF_TOO_BIG } from "../lib/reportExport";
import { fileName } from "../lib/reportFormat";
import { tdsPayableReport } from "../lib/reports/tdsReport";
import { tdsReceivableReport } from "../lib/reports/tdsReceivable";
import { taxInvoiceList } from "../lib/reports/taxInvoices";
import { vatReturn } from "../lib/reports/vatReturn";
import { advanceCourseFees } from "../lib/reports/advanceFees";
import { feesDue, feesCollected, batchFees } from "../lib/reports/schoolReports";
import { PassThrough } from "node:stream";
import { logger } from "../lib/logger";
import { profitLoss, balanceSheet, compareView, customerStatement, supplierStatement, partySummary, reportSettings, fyRange } from "../lib/reports/statements";

const router = Router();
const REPORT_ROLES = ["admin", "accountant"];
function only(req: AuthRequest, res: Response, next: NextFunction) {
  if (!REPORT_ROLES.includes((req.user?.role as string | undefined) ?? "")) { res.status(403).json({ error: "Reports are for the admin and the accountant." }); return; }
  next();
}
const int = (v: unknown) => { const n = parseInt(String(v ?? ""), 10); return Number.isFinite(n) && n > 0 ? n : undefined; };
const csv = (v: unknown) => String(v ?? "").split(",").map(s => s.trim()).filter(Boolean);
async function period(req: AuthRequest, res: Response) {
  const p = await resolvePeriod(req.query as any);
  if ("error" in p) { res.status(400).json({ error: p.error }); return null; }
  return { period: p, posted: await postedInfo(p.from, p.to) };
}

router.get("/reports/meta", authenticate, async (_req: AuthRequest, res: Response): Promise<void> => {
  res.json({ ...(await reportMeta()), voucherTypes: VOUCHER_TYPES, kinds: KINDS, books: BOOKS, highlight: await reportSettings() });
});

router.get("/reports/day-book", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const p = await period(req, res); if (!p) return;
  const q = req.query;
  const types = csv(q.types).filter(t => VOUCHER_TYPES[t]), kinds = csv(q.kinds).filter(k => (KINDS as readonly string[]).includes(k));
  res.json({ ...p, ...(await dayBook({ from: p.period.from, to: p.period.to, types, kinds, account: q.account ? String(q.account) : undefined,
    customerId: int(q.customerId), supplierId: int(q.supplierId), q: q.q ? String(q.q).slice(0, 100) : undefined, page: int(q.page) })) });
});

router.get("/reports/ledger/:code", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const p = await period(req, res); if (!p) return;
  const gl = await generalLedger(String(req.params.code), p.period.from, p.period.to, { customerId: int(req.query.customerId), supplierId: int(req.query.supplierId), page: int(req.query.page) });
  if (!gl) { res.status(404).json({ error: "No such account." }); return; }
  res.json({ ...p, ...gl });
});

router.get("/reports/book/:code", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const code = String(req.params.code);
  if (!BOOKS[code]) { res.status(400).json({ error: "The books are 1100 (cash), 1200 (Nabil) and 1210 (HBL)." }); return; }
  const p = await period(req, res); if (!p) return;
  res.json({ ...p, ...(await book(code, p.period.from, p.period.to, int(req.query.page) ?? 1)) });
});

// as at a date (?to=), or for a period (?from&to, ?month, ?fy, ?day): six columns
router.get("/reports/trial-balance", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const hideZero = req.query.hideZero !== "false";
  const q = req.query;
  if (q.from === undefined && q.month === undefined && q.fy === undefined && q.day === undefined) {
    const to = asAt(q as any);
    if (typeof to !== "string") { res.status(400).json(to); return; }
    const tb = await trialBalance(db, to);
    res.json({ mode: "asAt", to, toBs: bsLabel(to), posted: await postedInfo(to, to), ...tb, rows: hideZero ? tb.rows.filter((r: any) => r.debit || r.credit) : tb.rows });
    return;
  }
  const p = await period(req, res); if (!p) return;
  res.json({ mode: "period", ...p, ...(await trialBalancePeriod(p.period.from, p.period.to, { hideZero })) });
});

// ── Step 4b: the statements ──
const compareOf = (v: unknown) => v !== "none";
router.get("/reports/profit-loss", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const p = await period(req, res); if (!p) return;
  res.json({ ...p, ...(await profitLoss(p.period, compareOf(req.query.compare))) });
});
router.get("/reports/balance-sheet", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const at = req.query.at === undefined ? asAt({}) : isDay(req.query.at) ? String(req.query.at) : { error: "A valid date is required." };
  if (typeof at !== "string") { res.status(400).json(at); return; }
  res.json({ posted: await postedInfo(at, at), ...(await balanceSheet(at, compareOf(req.query.compare))) });
});
// period=month&at=2083/09 (or 2083-09), or period=fy&at=2083/84
router.get("/reports/compare", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const kind = String(req.query.period ?? "month"), at = String(req.query.at ?? "");
  let q: Record<string, string> | null = null;
  const m = at.match(/^(\d{4})[/-](\d{1,2})$/);
  if (kind === "month" && m && +m[2] >= 1 && +m[2] <= 12) q = { month: `${m[1]}-${m[2]}` };
  if (kind === "fy" && /^\d{4}(\/\d{2})?$/.test(at)) q = { fy: at };
  if (!q) { res.status(400).json({ error: "Use period=month&at=2083/09 or period=fy&at=2083/84." }); return; }
  const p = await resolvePeriod(q);
  if ("error" in p) { res.status(400).json(p); return; }
  res.json({ period: p, posted: await postedInfo(p.from, p.to), ...(await compareView(p)) });
});
router.get("/reports/customers", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const p = await period(req, res); if (!p) return;
  res.json({ ...p, ...(await partySummary("1300", p.period.from, p.period.to)) });
});
router.get("/reports/suppliers", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const p = await period(req, res); if (!p) return;
  res.json({ ...p, ...(await partySummary("2100", p.period.from, p.period.to)) });
});
router.get("/reports/customers/:id/statement", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const p = await period(req, res); if (!p) return;
  const st = await customerStatement(int(req.params.id) ?? 0, p.period.from, p.period.to, int(req.query.page) ?? 1);
  if (!st) { res.status(404).json({ error: "No such customer." }); return; }
  res.json({ ...p, ...st });
});
router.get("/reports/suppliers/:id/statement", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const p = await period(req, res); if (!p) return;
  const st = await supplierStatement(int(req.params.id) ?? 0, p.period.from, p.period.to, int(req.query.page) ?? 1);
  if (!st) { res.status(404).json({ error: "No such supplier." }); return; }
  res.json({ ...p, ...st });
});
void bsMonthRange; void fyRange;

// ── Step 4c: Excel and PDF of every report, from the same functions as the screen. GET only; nothing is written. ──
const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
router.get("/reports/export/:report", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  // page access: each export needs View on its own report's area (Reports, Sulimha registers); the school's fee reports need
  // their Export action (Build 11, owner's decision 2: the API's holders before, the accountant and the head barista)
  // Build 17: Sulimha's Purchase Register and VAT return are downloaded with Export (Excel) or Print (PDF) on Sulimha's accounts
  const area = exportArea(String(req.params.report)), sulimhaVat = SULIMHA_VAT_EXPORTS.has(String(req.params.report));
  const action = area === "school_reports" ? "export" : sulimhaVat ? (req.query.format === "pdf" ? "print" : "export") : "view";
  const ird = req.user?.role === IRD_ROLE; // Build 5 Part D: an IRD login downloads only lib/ird.ts's reports
  if (ird ? !irdExport(String(req.params.report)) : !(await canAccess(req.user?.role ?? "", area, action))) { res.status(403).json({ error: action === "export" ? `Your role cannot download ${AREA.get(area)?.label} (Export). Ask the admin.` : `Your role cannot open ${AREA.get(area)?.label ?? "this report"}. Ask the admin.` }); return; }
  const format = String(req.query.format ?? "");
  if (format !== "xlsx" && format !== "pdf") { res.status(400).json({ error: "Choose the format: xlsx or pdf." }); return; }
  const make = EXPORTS[String(req.params.report)];
  if (!make) { res.status(404).json({ error: "No such report." }); return; }
  let doc;
  try { doc = await make(ird ? { ...(req.query as Record<string, any>), hideGuestIds: "1" } : req.query as Record<string, any>); }
  catch (e) { if (e instanceof ExportError) { res.status(e.status).json({ error: e.message }); return; } throw e; }
  if (format === "pdf" && doc.pdfRows > PDF_LIMIT) { res.status(400).json({ error: PDF_TOO_BIG, count: doc.pdfRows, limit: PDF_LIMIT }); return; }
  const by = { user: req.user?.username ?? "user", at: new Date() };
  if (ird) await audit({ username: by.user, action: "sulimha ird report exported", ref: String(req.params.report), detail: `${format}, ${new URLSearchParams(req.query as Record<string, string>).toString().slice(0, 200)}`, ip: req.ip ?? null });
  res.setHeader("Content-Disposition", `attachment; filename="${fileName(doc.fileReport, doc.filePeriod, format)}"`);
  res.setHeader("Access-Control-Expose-Headers", "Content-Disposition");
  res.setHeader("Cache-Control", "no-store");
  if (format === "pdf") { res.type("application/pdf").send(await toPdf(doc, by)); return; }
  res.type(XLSX_TYPE);
  // a failure part-way must not look like a finished download: before any byte is sent, the usual JSON error; after, the
  // connection is cut so the browser reports a failed download
  const pass = new PassThrough();
  pass.pipe(res);
  try { await toXlsx(doc, pass, by); }
  catch (err) {
    logger.error({ err, report: req.params.report }, "Excel export failed");
    pass.unpipe(res);
    if (!res.headersSent) { res.removeHeader("Content-Disposition"); res.status(500).json({ error: "The Excel file could not be built. Please try again." }); }
    else res.destroy(err as Error);
  }
});

// 5b: the TDS payable report for one BS month (?month=2083-09)
// 6b: Advance course fees (2350) as at a day; the head barista may view it too (?at=2027-01-14, default today)
router.get("/reports/advance-course-fees", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const at = isDay(req.query.at) ? String(req.query.at) : new Date(Date.now() + 345 * 60000).toISOString().slice(0, 10);
  res.json(await advanceCourseFees(at));
});

// 6c: the school's reports (the head barista may view them too)
const todayNp = () => new Date(Date.now() + 345 * 60000).toISOString().slice(0, 10);
router.get("/reports/fees-due", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  res.json(await feesDue(isDay(req.query.at) ? String(req.query.at) : todayNp()));
});
router.get("/reports/fees-collected", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!isDay(req.query.from) || !isDay(req.query.to) || String(req.query.from) > String(req.query.to)) { res.status(400).json({ error: "Choose the period (?from=YYYY-MM-DD&to=YYYY-MM-DD)." }); return; }
  res.json(await feesCollected(String(req.query.from), String(req.query.to)));
});
router.get("/reports/batch-fees", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const r = await batchFees(int(req.query.batchId) ?? 0, todayNp());
  if (!r) { res.status(404).json({ error: "Batch not found" }); return; }
  res.json(r);
});

// 5f: the VAT return for one BS month (?month=2083-09)
router.get("/reports/vat-return", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const m = String(req.query.month ?? "").match(/^(\d{4})-(\d{1,2})$/);
  if (!m || +m[2] < 1 || +m[2] > 12) { res.status(400).json({ error: "Choose the BS month, like 2083-09." }); return; }
  res.json(await vatReturn(+m[1], +m[2]));
});

// 5e: the tax invoice list for one BS month, with the gap check (?month=2083-09)
router.get("/reports/tax-invoices", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const m = String(req.query.month ?? "").match(/^(\d{4})-(\d{1,2})$/);
  if (!m || +m[2] < 1 || +m[2] > 12) { res.status(400).json({ error: "Choose the BS month, like 2083-09." }); return; }
  res.json(await taxInvoiceList(+m[1], +m[2]));
});

// 5c: the TDS receivable register for one BS month (?month=2083-09)
router.get("/reports/tds-receivable", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const m = String(req.query.month ?? "").match(/^(\d{4})-(\d{1,2})$/);
  if (!m || +m[2] < 1 || +m[2] > 12) { res.status(400).json({ error: "Choose the BS month, like 2083-09." }); return; }
  res.json(await tdsReceivableReport(+m[1], +m[2]));
});

router.get("/reports/tds-payable", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const m = String(req.query.month ?? "").match(/^(\d{4})-(\d{1,2})$/);
  if (!m || +m[2] < 1 || +m[2] > 12) { res.status(400).json({ error: "Choose the BS month, like 2083-09." }); return; }
  res.json(await tdsPayableReport(+m[1], +m[2]));
});

// The customers and suppliers that appear in the journal (for the party pickers)
router.get("/reports/parties", authenticate, async (_req: AuthRequest, res: Response): Promise<void> => {
  res.json(await journalParties());
});

// ── drill-down ──
router.get("/reports/entries/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = int(req.params.id);
  const d = id ? await entryDetail(id) : null;
  if (!d) { res.status(404).json({ error: "No such journal entry." }); return; }
  res.json(d);
});
router.get("/reports/source/:type/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const type = String(req.params.type), id = int(req.params.id);
  if (!SOURCE_LINKS[type] || !id) { res.status(400).json({ error: "Unknown source document." }); return; }
  const doc = await sourceDocument(type, id);
  if (!doc) { res.status(404).json({ error: "That document no longer exists." }); return; }
  res.json(doc);
});
router.get("/reports/consumption/:day", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const day = String(req.params.day);
  if (!isDay(day)) { res.status(400).json({ error: "A valid day is required." }); return; }
  res.json(await consumptionView(day));
});

// IRD pack (2026-12-02): the Sales Register, the Purchase Register and the Audit Trail for a range of days (?from=&to=)
const irdRoute = (make: (r: { from: string; to: string }, req: AuthRequest) => Promise<unknown>) => async (req: AuthRequest, res: Response): Promise<void> => {
  let r;
  try { r = irdRange(req.query as Record<string, any>); } catch (e) { if (e instanceof ExportError) { res.status(e.status).json({ error: e.message }); return; } throw e; }
  res.json(await make(r, req));
};
router.get("/reports/sales-register", authenticate, irdRoute(r => salesRegister(r.from, r.to)));
router.get("/reports/purchase-register", authenticate, irdRoute(r => purchaseRegister(r.from, r.to)));
// step 10 H2a: Sulimha Durbar's own registers (its own PAN), never mixed into LHC's
router.get("/reports/hotel-sales-register", authenticate, irdRoute(async r => (await import("../lib/reports/hotelRegisters")).hotelSalesRegister(r.from, r.to)));
// IRD Build 2 (B3): Schedule 5's master bill (migration 054's view) and procedure 6 ta's corrected and cancelled records
router.get("/reports/hotel-master-bill", authenticate, irdRoute(async (r, req) => (await import("../lib/reports/hotelRegisters")).hotelMasterBill(r.from, r.to, req.query.fy ? String(req.query.fy).slice(0, 7) : undefined)));
router.get("/reports/hotel-corrections", authenticate, irdRoute(async r => (await import("../lib/reports/hotelRegisters")).hotelCorrections(r.from, r.to)));
router.get("/reports/hotel-payments", authenticate, irdRoute(async r => (await import("../lib/reports/hotelRegisters")).hotelPayments(r.from, r.to)));
router.get("/reports/hotel-receivables", authenticate, async (_req: AuthRequest, res: Response): Promise<void> => { res.json(await (await import("../lib/reports/hotelRegisters")).hotelReceivables()); });
router.get("/reports/hotel-commissions", authenticate, async (req: AuthRequest, res: Response): Promise<void> => { res.json(await (await import("../lib/reports/hotelRegisters")).hotelCommissions(req.query.status ? String(req.query.status) : undefined)); });
router.get("/reports/hotel-deposits", authenticate, async (_req: AuthRequest, res: Response): Promise<void> => { res.json(await (await import("../lib/reports/hotelRegisters")).hotelDepositsHeld()); });
// item-discounts: every discount given, by person and by reason, and item sales with gross, discount and net (?from=&to=)
router.get("/reports/discounts", authenticate, irdRoute(async r => (await import("../lib/reports/discounts")).discountsReport(r.from, r.to)));
// migration 086: every payment method corrected after the payment (?from=&to=, the day of the correction)
router.get("/reports/payment-method-changes", authenticate, irdRoute(async r => (await import("../lib/reports/paymentMethodChanges")).paymentMethodChangesReport(r.from, r.to)));
router.get("/reports/audit-trail", authenticate, irdRoute((r, req) => auditTrail(r.from, r.to, { user: req.query.user ? String(req.query.user).slice(0, 40) : undefined })));

export default router;

// Build 17 parts 1, 2 and 4 (owner's brief 2026-12-21; migration 070): Hotel > Accounts > Purchases and VAT return.
// Sulimha's purchase bills, imports and debit notes (lib/sulimhaPurchases.ts), the Purchase Register, the purchase book upload
// file, and the VAT return with its filing and checklist (lib/reports/sulimhaVatReturn.ts). Nothing here posts to any ledger.
// Access: viewing is View on Sulimha's accounts, entering Add, correcting a bill its own action (sulimha_bill_correct), the upload file Export; purchase voids, filing and the checklist
// are on the locked list (the admin and the accountant, fixed). 080: voiding a filing and correcting its record are the page
// actions vat_filing_void (the admin) and vat_filing_correct (the admin and the accountant), checked by lib/access.ts.
import { Router } from "express";
import type { Response } from "express";
import { db } from "@workspace/db";
import { authenticate, type AuthRequest } from "../middlewares/auth";
import { HotelError } from "../lib/hotel";
import { nepalDay, isDay } from "../lib/ledgerData";
import { vatRateOn } from "../lib/taxes";
import { logActivity, rs, bsDay, plain } from "../lib/activity";
import { validatePurchase, addPurchase, voidPurchase, correctPurchase, correctBlock, filedKeys, purchaseDocs, purchaseRegister, bookRow, registeredOn, LEDGER_START, LINE_KINDS } from "../lib/sulimhaPurchases";
import { sql } from "drizzle-orm";
import { bsMonthRange, bsYearMonthOf } from "../lib/fiscal";
import { mayReq } from "../lib/access";

const router = Router();
const roleOf = (req: AuthRequest) => (req.user?.role as string | undefined) ?? "";
const userOf = (req: AuthRequest) => req.user?.username ?? "user";
const LOCKED_ROLES = ["admin", "accountant"];
const PAGE = "hotel_books";
const NOT_POSTED = "Not posted to Sulimha's ledger: this build keeps Sulimha's VAT books only (posting is a later build).";
const BEFORE_START = "VAT books only, before ledger start";
async function run(res: Response, fn: () => Promise<unknown>) {
  try { res.json(await fn()); }
  catch (e: any) { if (e instanceof HotelError) { res.status(e.status).json({ error: e.message }); return; } throw e; }
}
const monthOf = (req: AuthRequest): { year: number; month: number } | null => {
  const year = Number(req.query.year ?? req.body?.year), month = Number(req.query.month ?? req.body?.month);
  return Number.isInteger(year) && year >= 2080 && year <= 2100 && Number.isInteger(month) && month >= 1 && month <= 12 ? { year, month } : null;
};

router.get("/hotel/books/purchases", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const from = String(req.query.from ?? ""), to = String(req.query.to ?? "");
  if (!isDay(from) || !isDay(to) || from > to) { res.status(400).json({ error: "Choose the days." }); return; }
  const now = bsYearMonthOf(nepalDay(new Date()));
  const docs = await purchaseDocs(db, sql`b.bill_date BETWEEN ${from} AND ${to}`);
  const filed = await filedKeys(db), notes = docs.length ? ((await db.execute(sql`SELECT against_id, bill_no FROM sulimha_purchase_bills WHERE kind = 'debit_note' AND status = 'active' ORDER BY id`)) as any).rows as any[] : [];
  res.json({ from, to, registeredOn: await registeredOn(db), ledgerStart: LEDGER_START, notPosted: NOT_POSTED, kinds: LINE_KINDS,
    docs: docs.map(d => ({ ...d, claimLabel: bsMonthRange(d.claimYear, d.claimMonth).label, beforeLedgerStart: d.day < LEDGER_START ? BEFORE_START : null,
      correctBlocked: correctBlock(d, filed, notes.filter(x => Number(x.against_id) === d.id).map(x => x.bill_no)),
      row: bookRow(d, { sign: d.kind === "debit_note" ? -1 : 1, day: d.day, what: "" }) })),
    canVoid: LOCKED_ROLES.includes(roleOf(req)), canCorrect: mayReq(req, PAGE, "sulimha_bill_correct"), thisMonth: bsMonthRange(now.year, now.month).label });
});

router.post("/hotel/books/purchases", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const today = nepalDay(new Date());
  const v = validatePurchase(req.body, { today, registeredOn: await registeredOn(db), vatRate: (await vatRateOn(String(req.body?.billDate ?? today))) ?? 13 });
  if ("error" in v) { res.status(400).json({ error: v.error }); return; }
  await run(res, async () => {
    const r = await addPurchase(db, v.input, userOf(req));
    const i = v.input, claim = bsMonthRange(r.claim.year, r.claim.month).label;
    const doc = i.kind === "bill" ? `${i.origin === "import" ? "import bill" : "purchase bill"} ${i.billNo}` : `debit note ${i.billNo}`;
    logActivity(req, { page: PAGE, action: "add", refType: "sulimha_purchase", refId: r.id,
      what: `Entered Sulimha's ${doc} of ${bsDay(i.billDate)} from ${plain(r.supplierName)}: ${rs(r.total)}, VAT ${rs(r.vat)}; claimed in ${claim}${r.claim.late ? " (late)" : ""}${i.billDate < LEDGER_START ? ` (${BEFORE_START})` : ""}` });
    res.status(201);
    return { id: r.id, claimMonth: claim, claimLate: r.claim.late, beforeLedgerStart: i.billDate < LEDGER_START ? BEFORE_START : null, notPosted: NOT_POSTED, warnings: v.warnings };
  });
});

// "Correct this bill": the old bill voided with the reason, the corrected one saved as a new row that replaces it
router.post("/hotel/books/purchases/:id/correct", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) { res.status(404).json({ error: "That purchase is not in Sulimha's books." }); return; }
  const reason = String(req.body?.reason ?? "").trim().replace(/\s+/g, " ").slice(0, 300);
  if (!reason) { res.status(400).json({ error: "Say why the bill is corrected (for example \"VAT typed wrong\")." }); return; }
  const today = nepalDay(new Date());
  const v = validatePurchase({ ...req.body, kind: "bill", againstId: null }, { today, registeredOn: await registeredOn(db), vatRate: (await vatRateOn(String(req.body?.billDate ?? today))) ?? 13 });
  if ("error" in v) { res.status(400).json({ error: v.error }); return; }
  await run(res, async () => {
    const r = await correctPurchase(db, id, v.input, reason, userOf(req));
    const claim = bsMonthRange(r.claim.year, r.claim.month).label, i = v.input, o = r.old;
    logActivity(req, { page: PAGE, action: "sulimha_bill_correct", refType: "sulimha_purchase", refId: r.id,
      what: `Corrected Sulimha's purchase bill ${o.billNo} of ${bsDay(o.day)} from ${plain(o.supplierName)} (${rs(o.total)}, VAT ${rs(o.vat)}): now bill ${i.billNo} of ${bsDay(i.billDate)} from ${plain(r.supplierName)}, ${rs(r.total)}, VAT ${rs(r.vat)}; claimed in ${claim}${r.claim.late ? " (late)" : ""}. Why: ${reason}` });
    res.status(201);
    return { id: r.id, replacesId: id, claimMonth: claim, claimLate: r.claim.late, warnings: v.warnings };
  });
});

router.post("/hotel/books/purchases/:id/void", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!LOCKED_ROLES.includes(roleOf(req))) { res.status(403).json({ error: "Only the admin or the accountant can void a Sulimha purchase." }); return; }
  const reason = String(req.body?.reason ?? "").trim().slice(0, 300);
  if (!reason) { res.status(400).json({ error: "Give the reason for voiding it." }); return; }
  await run(res, async () => {
    const d = await voidPurchase(db, Number(req.params.id), reason, userOf(req));
    logActivity(req, { page: PAGE, action: "change", refType: "sulimha_purchase", refId: Number(req.params.id),
      what: `Voided Sulimha's ${d.kind === "debit_note" ? "debit note" : "purchase bill"} ${d.billNo} of ${bsDay(d.day)} from ${plain(d.supplierName)}: ${reason}` });
    return { success: true };
  });
});

router.get("/hotel/books/purchase-register", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const from = String(req.query.from ?? ""), to = String(req.query.to ?? "");
  if (!isDay(from) || !isDay(to) || from > to) { res.status(400).json({ error: "Choose the days." }); return; }
  res.json({ ...(await purchaseRegister(db, from, to)), notPosted: NOT_POSTED });
});

// the purchase book of one BS month (what its return claims, and the voids done in it) as IRD's upload file (DRAFT)
router.get("/hotel/books/ird-upload/purchases", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const m = monthOf(req);
  if (!m) { res.status(400).json({ error: "Choose the BS month." }); return; }
  const { purchaseUploadWorkbook, UPLOAD_DRAFT } = await import("../lib/reports/irdUpload");
  const f = await purchaseUploadWorkbook(m.year, m.month);
  logActivity(req, { page: PAGE, action: "export", what: `Downloaded Sulimha's purchase book upload file${UPLOAD_DRAFT ? " (draft)" : ""} for ${f.label}: ${f.nil ? "no purchases (a nil month)" : `${f.rows} lines`}` });
  res.setHeader("Content-Disposition", `attachment; filename="${f.fileName}"`);
  res.setHeader("Access-Control-Expose-Headers", "Content-Disposition");
  res.type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").send(f.buffer);
});

router.get("/hotel/books/vat-return", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const m = monthOf(req);
  if (!m) { res.status(400).json({ error: "Choose the BS month." }); return; }
  const { sulimhaVatReturn, PAID_FROM, booksStart } = await import("../lib/reports/sulimhaVatReturn");
  await run(res, async () => ({ ...(await sulimhaVatReturn(m.year, m.month)), canFile: LOCKED_ROLES.includes(roleOf(req)), ...mayChange(req), paidFromChoices: PAID_FROM, booksStart: await booksStart() }));
});
const mayChange = (req: AuthRequest) => ({ canVoid: mayReq(req, "hotel_books", "vat_filing_void"), canCorrect: mayReq(req, "hotel_books", "vat_filing_correct") });

// 080: every month from the registration, newest first, with its filing and the voided ones (the filing register)
router.get("/hotel/books/vat-return/periods", authenticate, async (_req: AuthRequest, res: Response): Promise<void> => {
  const { sulimhaPeriods } = await import("../lib/reports/sulimhaVatReturn");
  await run(res, () => sulimhaPeriods());
});

// The filing form, checked: the same for filing a return and for correcting a filing's record
async function readFiling(req: AuthRequest) {
  const { readLateFees, readPaidFrom } = await import("../lib/reports/sulimhaVatReturn");
  const today = nepalDay(new Date()), b = req.body ?? {};
  const filedOn = String(b.filedOn ?? ""), ackNo = String(b.ackNo ?? "").trim().replace(/\s+/g, " ").slice(0, 60), amountPaid = b.amountPaid == null || b.amountPaid === "" ? NaN : Number(b.amountPaid);
  if (!isDay(filedOn) || filedOn > today) return { error: "Enter the day it was filed on IRD's portal (today or earlier)." };
  if (!ackNo) return { error: "Enter IRD's acknowledgement number." };
  if (!(Number.isFinite(amountPaid) && amountPaid >= 0)) return { error: "Enter the amount paid (0 for a nil or credit month)." };
  const late = readLateFees(b, today); // Build 21: late fee, interest, penalty and the payment's notes
  if ("error" in late) return late;
  const paidFrom = readPaidFrom(b.paidFrom);
  if (paidFrom && typeof paidFrom === "object") return paidFrom;
  return { filedOn, ackNo, amountPaid, late, paidFrom };
}
const reasonOf = (req: AuthRequest) => String(req.body?.reason ?? "").trim().replace(/\s+/g, " ").slice(0, 300);

router.post("/hotel/books/vat-return/filings/:id/correct", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const reason = reasonOf(req);
  if (!reason) { res.status(400).json({ error: "Say why the filing's record is corrected." }); return; }
  const b = await readFiling(req);
  if ("error" in b) { res.status(400).json({ error: b.error }); return; }
  const { correctFiling } = await import("../lib/reports/sulimhaVatReturn");
  await run(res, async () => {
    const r = await correctFiling(Number(req.params.id), b, reason, userOf(req));
    logActivity(req, { page: PAGE, action: "vat_filing_correct", refType: "sulimha_vat_filing", refId: Number(req.params.id),
      what: `Corrected the record of Sulimha's VAT filing for ${r.label}: ${plain(r.changes.join("; "))}. Reason: ${plain(reason)}` });
    return { success: true, ...r };
  });
});

router.post("/hotel/books/vat-return/filings/:id/void", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const reason = reasonOf(req);
  if (!reason) { res.status(400).json({ error: "Give the reason for voiding this filing." }); return; }
  const { voidFiling } = await import("../lib/reports/sulimhaVatReturn");
  await run(res, async () => {
    const r = await voidFiling(Number(req.params.id), reason, userOf(req));
    logActivity(req, { page: PAGE, action: "vat_filing_void", refType: "sulimha_vat_filing", refId: Number(req.params.id),
      what: `Voided Sulimha's VAT filing for ${r.label}, acknowledgement ${plain(r.ackNo)}; the month is open again. Reason: ${plain(reason)}` });
    return { success: true, label: r.label };
  });
});

router.post("/hotel/books/vat-return/file", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!LOCKED_ROLES.includes(roleOf(req))) { res.status(403).json({ error: "Only the admin or the accountant files Sulimha's VAT return." }); return; }
  const m = monthOf(req);
  if (!m) { res.status(400).json({ error: "Choose the BS month." }); return; }
  const b = await readFiling(req);
  if ("error" in b) { res.status(400).json({ error: b.error }); return; }
  const { filedOn, ackNo, amountPaid, late } = b;
  const { fileSulimhaReturn } = await import("../lib/reports/sulimhaVatReturn");
  await run(res, async () => {
    const r = await fileSulimhaReturn(m.year, m.month, b, userOf(req));
    // a filing without fees keeps the line it always had
    const fees = r.fees ? `, VAT payable ${rs(r.summary.payable)}${([["late fee", late.lateFee], ["interest", late.interest], ["penalty", late.penalty]] as const)
      .filter(([, v]) => v > 0).map(([k, v]) => `, ${k} ${rs(v)}`).join("")}${r.daysLate ? ` (${r.daysLate} day${r.daysLate === 1 ? "" : "s"} late)` : ""}` : "";
    logActivity(req, { page: PAGE, action: "change", refType: "sulimha_vat_return", refId: m.year * 100 + m.month,
      what: `Filed Sulimha's VAT return for ${r.label} on ${bsDay(filedOn)}, acknowledgement ${plain(ackNo)}: output VAT ${rs(r.summary.output)}, input VAT ${rs(r.summary.input)}${fees}, paid ${rs(amountPaid)}` });
    res.status(201);
    return { success: true, label: r.label };
  });
});

router.post("/hotel/books/vat-return/checklist", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!LOCKED_ROLES.includes(roleOf(req))) { res.status(403).json({ error: "Only the admin or the accountant ticks Sulimha's VAT checklist." }); return; }
  const m = monthOf(req);
  if (!m) { res.status(400).json({ error: "Choose the BS month." }); return; }
  const { tickChecklist, CHECK_ITEMS } = await import("../lib/reports/sulimhaVatReturn");
  const item = String(req.body?.item ?? "");
  if (!(item in CHECK_ITEMS)) { res.status(400).json({ error: "Choose Sales book uploaded or Purchase book uploaded." }); return; }
  const doneOn = String(req.body?.doneOn ?? "");
  if (!isDay(doneOn) || doneOn > nepalDay(new Date())) { res.status(400).json({ error: "Enter the day it was uploaded (today or earlier)." }); return; }
  await run(res, async () => {
    const r = await tickChecklist(m.year, m.month, item as keyof typeof CHECK_ITEMS, doneOn, userOf(req));
    logActivity(req, { page: PAGE, action: "change", refType: "sulimha_vat_return", refId: m.year * 100 + m.month,
      what: `Ticked "${CHECK_ITEMS[item as keyof typeof CHECK_ITEMS]}" for Sulimha's ${r.label} on ${bsDay(doneOn)}` });
    res.status(201);
    return { success: true };
  });
});

export default router;

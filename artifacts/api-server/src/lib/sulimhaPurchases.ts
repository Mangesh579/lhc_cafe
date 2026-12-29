// Build 17 part 1 (owner's brief 2026-12-21; migration 070): Sulimha Durbar's purchase book. Bills are entered backdated from
// its VAT registration (23 Mangsir 2083). VAT books only: nothing posts to Sulimha's ledger in this build, and a bill before the
// ledger start (2027-01-15) never will ("VAT books only, before ledger start"). Each bill is claimed in a BS month: its own, or
// the next month not filed yet when its own is filed ("claimed late"). A void is a negative line in the month it happens; a debit
// note (purchase return) is a negative line in its own month. A corrected bill (082) replaces the old one, which leaves the books. The lines carry what IRD's purchase book needs (the "Nepali PB"
// template, docs/ird/upload-templates.md): local or import (an import's customs notice number), and per line the kind, the
// value before VAT, the VAT, and an optional quantity with its unit.
import { sql } from "drizzle-orm";
import { HotelError } from "./hotel";
import { bsYearMonthOf, bsMonthRange, bsLabel } from "./fiscal";
import { paperKey } from "./sulimhaPaper";

type Ex = any;
const rowsOf = (r: any): any[] => (r as any).rows ?? r;
const r2 = (n: number) => Math.round(n * 100) / 100 || 0;
const clean = (v: unknown, max: number): string | null => { const s = String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max); return s || null; };
const isDay = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const paisaOk = (v: number) => Number.isFinite(v) && v >= 0 && v < 1e9 && Math.abs(r2(v) - v) < 1e-9;
const key = (y: number, m: number) => y * 100 + m;
const next = (p: { y: number; m: number }) => (p.m === 12 ? { y: p.y + 1, m: 1 } : { y: p.y, m: p.m + 1 });

export const LEDGER_START = "2027-01-15"; // Sulimha's ledger book starts here (owner, 2026-12-07; hotel_settings sulimha_books_start)
export const LINE_KINDS = { goods: "Goods", services: "Services", capital: "Capital asset", exempt: "Exempt (no VAT)", non_claimable: "VAT not claimable" } as const;
export type LineKind = keyof typeof LINE_KINDS;
export const CLAIMABLE: LineKind[] = ["goods", "services", "capital"];

export type PurchaseLineInput = { description: string; quantity: number | null; unit: string | null; kind: LineKind; amount: number; vat: number };
export type PurchaseInput = { kind: "bill" | "debit_note"; againstId: number | null; origin: "local" | "import"; supplierName: string; supplierPan: string | null;
  billNo: string; customsNoticeNo: string | null; billDate: string; note: string | null; lines: PurchaseLineInput[] };

// Pure checks. ctx: today (Nepal day), Sulimha's VAT registration day, the VAT rate in force on the bill's day.
export function validatePurchase(b: any, ctx: { today: string; registeredOn: string; vatRate: number }): { input: PurchaseInput; warnings: string[] } | { error: string } {
  const kind = b?.kind === "debit_note" ? "debit_note" : b?.kind == null || b.kind === "bill" ? "bill" : null;
  if (!kind) return { error: "Choose a purchase bill or a debit note." };
  const what = kind === "bill" ? "bill" : "debit note";
  const againstId = kind === "debit_note" ? Number(b?.againstId) : null;
  if (kind === "debit_note" && !(Number.isInteger(againstId) && (againstId as number) > 0)) return { error: "Choose the bill this debit note returns goods against." };
  const origin = b?.origin === "import" ? "import" : b?.origin == null || b.origin === "local" ? "local" : null;
  if (!origin) return { error: "Choose local purchase or import." };
  const supplierName = clean(b?.supplierName, 120);
  if (kind === "bill" && !supplierName) return { error: "Enter the supplier's name as on the bill." };
  const supplierPan = clean(b?.supplierPan, 20);
  if (supplierPan && !/^\d{9}$/.test(supplierPan)) return { error: "A PAN has 9 digits." };
  const billNo = clean(b?.billNo, 40);
  if (!billNo) return { error: kind === "bill" ? "Enter the bill number printed on the bill." : "Enter the debit note's number." };
  const customsNoticeNo = clean(b?.customsNoticeNo, 40);
  if (kind === "bill" && origin === "import" && !customsNoticeNo) return { error: "An import needs the customs notice (pragyapan patra) number." };
  if (kind === "bill" && origin === "local" && customsNoticeNo) return { error: "A customs notice number is only for an import." };
  if (!isDay(b?.billDate)) return { error: `Enter the ${what}'s date.` };
  const billDate: string = b.billDate;
  if (billDate > ctx.today) return { error: "The date cannot be in the future." };
  if (billDate < ctx.registeredOn) return { error: `Sulimha's purchases are entered from its VAT registration (${bsLabel(ctx.registeredOn)}); this ${what} is dated before it.` };
  const raw: any[] = Array.isArray(b?.lines) ? b.lines : [];
  if (!raw.length) return { error: "Add at least one line." };
  if (raw.length > 50) return { error: "A bill has at most 50 lines here." };
  const lines: PurchaseLineInput[] = [];
  const warnings: string[] = [];
  for (const [i, l] of raw.entries()) {
    const n = `Line ${i + 1}`;
    const description = clean(l?.description, 200);
    if (!description) return { error: `${n}: describe the goods or service.` };
    if (!(l?.kind in LINE_KINDS)) return { error: `${n}: choose goods, services, capital asset, exempt or VAT not claimable.` };
    const lk = l.kind as LineKind;
    const amount = Number(l?.amount), vat = l?.vat == null || l.vat === "" ? 0 : Number(l.vat);
    if (!(paisaOk(amount) && amount > 0)) return { error: `${n}: enter the value before VAT in rupees and paisa (more than 0).` };
    if (!paisaOk(vat)) return { error: `${n}: enter the VAT in rupees and paisa (0 or more).` };
    if (lk === "exempt" && vat > 0) return { error: `${n}: an exempt purchase carries no VAT.` };
    const hasQty = l?.quantity != null && l.quantity !== "";
    const quantity = hasQty ? Number(l.quantity) : null, unit = clean(l?.unit, 20);
    if (hasQty && !(Number.isFinite(quantity) && (quantity as number) > 0 && (quantity as number) < 1e9)) return { error: `${n}: the quantity is a number more than 0.` };
    if ((quantity == null) !== (unit == null)) return { error: `${n}: give the quantity and its unit together (or neither).` };
    const expected = r2(amount * ctx.vatRate / 100);
    if (vat > 0 && Math.abs(vat - expected) > 0.01) warnings.push(`${n}: the VAT (Rs ${vat.toFixed(2)}) is not ${ctx.vatRate}% of the value (Rs ${expected.toFixed(2)}). Check it against the bill.`);
    if (vat === 0 && CLAIMABLE.includes(lk)) warnings.push(`${n}: no VAT on a ${LINE_KINDS[lk].toLowerCase()} line, so nothing is claimed for it.`);
    lines.push({ description, quantity: quantity == null ? null : Math.round(quantity * 1000) / 1000, unit, kind: lk, amount: r2(amount), vat: r2(vat) });
  }
  const vatBill = lines.some(l => l.vat > 0);
  if (kind === "bill" && origin === "local" && vatBill && !supplierPan) return { error: "A VAT bill needs the supplier's PAN (9 digits)." };
  return { input: { kind, againstId, origin, supplierName: supplierName ?? "", supplierPan, billNo, customsNoticeNo: kind === "bill" ? customsNoticeNo : null, billDate, note: clean(b?.note, 300), lines }, warnings };
}

export async function registeredOn(ex: Ex): Promise<string> {
  const r = rowsOf(await ex.execute(sql`SELECT to_char(sulimha_vat_registered_on, 'YYYY-MM-DD') AS d FROM hotel_settings WHERE id = 1`));
  return r[0]?.d ?? "2026-12-09"; // shortcut: 070 sets it; the fallback is the owner's fact until the column exists
}

// The filed months, as y*100+m keys (a voided filing no longer files its month, 080)
export async function filedKeys(ex: Ex): Promise<Set<number>> {
  return new Set(rowsOf(await ex.execute(sql`SELECT bs_year, bs_month FROM sulimha_vat_filings WHERE status = 'active'`)).map(x => key(Number(x.bs_year), Number(x.bs_month))));
}
// "After filing the month is read-only": the filed month a day falls in, or null
export async function filedMonthOf(ex: Ex, day: string): Promise<string | null> {
  const b = bsYearMonthOf(day);
  return (await filedKeys(ex)).has(key(b.year, b.month)) ? bsMonthRange(b.year, b.month).label : null;
}
// The BS month a document dated `day` is claimed in: its own month, or the next one not filed yet
export function claimMonthOf(day: string, filed: Set<number>) {
  const b = bsYearMonthOf(day);
  let p = { y: b.year, m: b.month };
  while (filed.has(key(p.y, p.m))) p = next(p);
  return { year: p.y, month: p.m, late: p.y !== b.year || p.m !== b.month };
}

const sumLines = (ls: PurchaseLineInput[]) => r2(ls.reduce((t, l) => t + l.amount + l.vat, 0));

// The document and its lines: the duplicate check, the claim month, the rows (inside the caller's transaction, which holds the settings row)
async function insertPurchase(tx: Ex, p: PurchaseInput, user: string, replacesId: number | null = null) {
  const k = paperKey(p.billNo);
  const who = p.supplierPan ?? p.supplierName.trim().toLowerCase();
  const dup = rowsOf(await tx.execute(sql`SELECT id FROM sulimha_purchase_bills WHERE kind = ${p.kind} AND COALESCE(supplier_pan, lower(btrim(supplier_name))) = ${who} AND bill_no_key = ${k} AND status = 'active'`));
  if (dup.length) throw new HotelError(409, p.kind === "bill"
    ? `Bill ${p.billNo} from ${p.supplierPan ? `PAN ${p.supplierPan}` : p.supplierName} is already entered.` : `Debit note ${p.billNo} of ${p.supplierName} is already entered.`);
  const claim = claimMonthOf(p.billDate, await filedKeys(tx));
  const [row] = rowsOf(await tx.execute(sql`INSERT INTO sulimha_purchase_bills (kind, against_id, replaces_id, origin, supplier_name, supplier_pan, bill_no, bill_no_key, customs_notice_no, bill_date, claim_year, claim_month, claim_late, note, created_by)
    VALUES (${p.kind}, ${p.againstId}, ${replacesId}, ${p.origin}, ${p.supplierName}, ${p.supplierPan}, ${p.billNo}, ${k}, ${p.customsNoticeNo}, ${p.billDate}, ${claim.year}, ${claim.month}, ${claim.late}, ${p.note}, ${user}) RETURNING id`));
  const id = Number(row.id);
  for (const [i, l] of p.lines.entries()) await tx.execute(sql`INSERT INTO sulimha_purchase_lines (bill_id, line_no, description, quantity, unit, kind, amount, vat)
    VALUES (${id}, ${i + 1}, ${l.description}, ${l.quantity}, ${l.unit}, ${l.kind}, ${l.amount}, ${l.vat})`);
  return { id, claim, total: sumLines(p.lines), vat: r2(p.lines.reduce((t, l) => t + l.vat, 0)), supplierName: p.supplierName };
}

export async function addPurchase(ex: Ex, input: PurchaseInput, user: string) {
  return ex.transaction(async (tx: Ex) => {
    await tx.execute(sql`SELECT 1 FROM hotel_settings WHERE id = 1 FOR SHARE`); // a filing takes this row FOR UPDATE: no month is filed while a bill takes its claim month
    let p = input;
    if (input.kind === "debit_note") {
      const [bill] = rowsOf(await tx.execute(sql`SELECT id, kind, status, origin, supplier_name, supplier_pan, bill_no, to_char(bill_date, 'YYYY-MM-DD') AS day FROM sulimha_purchase_bills WHERE id = ${input.againstId} FOR UPDATE`));
      if (!bill || bill.kind !== "bill") throw new HotelError(400, "That bill is not in Sulimha's purchases.");
      if (bill.status !== "active") throw new HotelError(400, `Bill ${bill.bill_no} is voided: a debit note needs an active bill.`);
      if (input.billDate < bill.day) throw new HotelError(400, `A debit note cannot be dated before its bill (${bsLabel(bill.day)}).`);
      const [s] = rowsOf(await tx.execute(sql`SELECT
          COALESCE((SELECT SUM(amount + vat) FROM sulimha_purchase_lines WHERE bill_id = ${bill.id}), 0) AS bill_total,
          COALESCE((SELECT SUM(l.amount + l.vat) FROM sulimha_purchase_lines l JOIN sulimha_purchase_bills d ON d.id = l.bill_id
            WHERE d.against_id = ${bill.id} AND d.status = 'active'), 0) AS returned`));
      const left = r2(Number(s.bill_total) - Number(s.returned));
      if (sumLines(input.lines) > left + 0.004) throw new HotelError(400, `The debit note (Rs ${sumLines(input.lines).toFixed(2)}) is more than is left on bill ${bill.bill_no} (Rs ${left.toFixed(2)}).`);
      p = { ...input, origin: bill.origin, supplierName: bill.supplier_name, supplierPan: bill.supplier_pan };
    }
    return insertPurchase(tx, p, user);
  });
}

const activeNotes = async (tx: Ex, id: number): Promise<string[]> =>
  rowsOf(await tx.execute(sql`SELECT bill_no FROM sulimha_purchase_bills WHERE against_id = ${id} AND status = 'active' ORDER BY id`)).map(n => n.bill_no);
const notesFirst = (notes: string[]) => `Void its debit note${notes.length > 1 ? "s" : ""} first (${notes.join(", ")}).`;
// the only change a saved bill ever takes (070's trigger refuses any other)
const markVoid = (tx: Ex, id: number, reason: string, user: string) =>
  tx.execute(sql`UPDATE sulimha_purchase_bills SET status = 'void', void_reason = ${reason}, voided_by = ${user}, voided_at = ${new Date()} WHERE id = ${id}`);

export async function voidPurchase(ex: Ex, id: number, reason: string, user: string) {
  return ex.transaction(async (tx: Ex) => {
    await tx.execute(sql`SELECT 1 FROM hotel_settings WHERE id = 1 FOR SHARE`);
    const [d] = rowsOf(await tx.execute(sql`SELECT id, kind, status, bill_no, supplier_name, to_char(bill_date, 'YYYY-MM-DD') AS day FROM sulimha_purchase_bills WHERE id = ${id} FOR UPDATE`));
    if (!d) throw new HotelError(404, "That purchase is not in Sulimha's books.");
    if (d.status !== "active") throw new HotelError(400, "It is already voided.");
    if (d.kind === "bill") {
      const notes = await activeNotes(tx, id);
      if (notes.length) throw new HotelError(400, notesFirst(notes));
    }
    await markVoid(tx, id, reason, user);
    return { kind: d.kind as string, billNo: d.bill_no as string, supplierName: d.supplier_name as string, day: d.day as string };
  });
}

// "Correct this bill" (docs/design/sulimha-purchases-posting.md 6.2; migration 082). Why a bill cannot be corrected, or null.
// The list shows it next to the greyed-out button; correctPurchase checks the same inside its transaction.
export function correctBlock(d: { kind: string; status: string; claimYear: number; claimMonth: number }, filed: Set<number>, notes: string[]): string | null {
  if (d.kind !== "bill") return "Only a purchase bill can be corrected here. For a wrong debit note, ask the accountant.";
  if (d.status !== "active") return "This bill is voided: it can no longer be corrected.";
  if (filed.has(key(d.claimYear, d.claimMonth))) return `The VAT return for ${bsMonthRange(d.claimYear, d.claimMonth).label} is filed: this bill can no longer be corrected. For goods returned or overcharged, enter the supplier's debit note; otherwise ask the accountant.`;
  return notes.length ? notesFirst(notes) : null;
}
// The old bill is voided with the reason and the corrected bill saved as a new row naming it (replaces_id), in one transaction.
// Both stay; the books leave the replaced bill out (notReplaced below). Whatever later hangs on a bill follows replaces_id.
export async function correctPurchase(ex: Ex, id: number, input: PurchaseInput, reason: string, user: string) {
  return ex.transaction(async (tx: Ex) => {
    await tx.execute(sql`SELECT 1 FROM hotel_settings WHERE id = 1 FOR SHARE`); // a filing takes it FOR UPDATE: either the filing sees the corrected bill, or this sees the month filed
    const [locked] = rowsOf(await tx.execute(sql`SELECT id FROM sulimha_purchase_bills WHERE id = ${id} FOR UPDATE`));
    if (!locked) throw new HotelError(404, "That purchase is not in Sulimha's books.");
    const [old] = await purchaseDocs(tx, sql`b.id = ${id}`);
    const block = correctBlock(old, await filedKeys(tx), await activeNotes(tx, id));
    if (block) throw new HotelError(400, block);
    await markVoid(tx, id, reason, user); // first, so the corrected bill may keep the same number
    const saved = await insertPurchase(tx, input, user, id);
    return { ...saved, old: { billNo: old.billNo, supplierName: old.supplierName, day: old.day, total: sumLines(old.lines), vat: r2(old.lines.reduce((t, l) => t + l.vat, 0)) } };
  });
}

// ── the documents and their rows in IRD's purchase book layout ──
type Linked = { id: number; billNo: string; day: string };
export type PurchaseDoc = { id: number; kind: string; againstId: number | null; againstNo: string | null; replaces: Linked | null; replacedBy: Linked | null; origin: string; supplierName: string; supplierPan: string | null; billNo: string;
  customsNoticeNo: string | null; day: string; claimYear: number; claimMonth: number; claimLate: boolean; note: string | null; status: string; voidReason: string | null;
  voidedBy: string | null; voidDay: string | null; createdBy: string; lines: (PurchaseLineInput & { lineNo: number })[] };
export async function purchaseDocs(ex: Ex, where: any): Promise<PurchaseDoc[]> {
  const docs = rowsOf(await ex.execute(sql`SELECT b.*, to_char(b.bill_date, 'YYYY-MM-DD') AS day, a.bill_no AS against_no,
      to_char(b.voided_at + interval '345 minutes', 'YYYY-MM-DD') AS void_day,
      o.bill_no AS old_no, to_char(o.bill_date, 'YYYY-MM-DD') AS old_day, n.id AS new_id, n.bill_no AS new_no, to_char(n.bill_date, 'YYYY-MM-DD') AS new_day
    FROM sulimha_purchase_bills b LEFT JOIN sulimha_purchase_bills a ON a.id = b.against_id
      LEFT JOIN sulimha_purchase_bills o ON o.id = b.replaces_id LEFT JOIN sulimha_purchase_bills n ON n.replaces_id = b.id WHERE ${where} ORDER BY b.bill_date, b.id`));
  if (!docs.length) return [];
  const ls = rowsOf(await ex.execute(sql`SELECT * FROM sulimha_purchase_lines WHERE bill_id IN (${sql.join(docs.map(d => sql`${Number(d.id)}`), sql`, `)}) ORDER BY bill_id, line_no`));
  return docs.map(d => ({ id: Number(d.id), kind: d.kind, againstId: d.against_id == null ? null : Number(d.against_id), againstNo: d.against_no ?? null,
    replaces: d.replaces_id == null ? null : { id: Number(d.replaces_id), billNo: d.old_no, day: d.old_day }, replacedBy: d.new_id == null ? null : { id: Number(d.new_id), billNo: d.new_no, day: d.new_day }, origin: d.origin, supplierName: d.supplier_name,
    supplierPan: d.supplier_pan, billNo: d.bill_no, customsNoticeNo: d.customs_notice_no, day: d.day, claimYear: Number(d.claim_year), claimMonth: Number(d.claim_month), claimLate: !!d.claim_late,
    note: d.note, status: d.status, voidReason: d.void_reason, voidedBy: d.voided_by, voidDay: d.void_day, createdBy: d.created_by,
    lines: ls.filter(l => Number(l.bill_id) === Number(d.id)).map(l => ({ lineNo: Number(l.line_no), description: l.description, quantity: l.quantity == null ? null : Number(l.quantity),
      unit: l.unit, kind: l.kind, amount: Number(l.amount), vat: Number(l.vat) })) }));
}

export const MIXED_ITEMS = "विविध सामान";
// One row of the purchase book (IRD's 16 columns A to P plus what the screen and the return need). sign: -1 for a debit note
// or a void. Non-claimable lines count in the total only (IRD's book has no column for them).
export type BookRow = { id: number; day: string; dayBs: string; billNo: string; noticeNo: string | null; supplierName: string; supplierPan: string | null;
  description: string; quantity: number | null; unit: string | null; total: number; exempt: number; localValue: number; localVat: number; importValue: number;
  importVat: number; capitalValue: number; capitalVat: number; nonClaimable: number; claimableVat: number; what: string; note: string | null };
export function bookRow(d: PurchaseDoc, opts: { sign: 1 | -1; day: string; what: string }): BookRow {
  const s = opts.sign, by = (f: (l: PurchaseDoc["lines"][number]) => number) => r2(s * d.lines.reduce((t, l) => t + f(l), 0));
  const one = d.lines.length === 1 ? d.lines[0] : null;
  const imp = d.origin === "import";
  return { id: d.id, day: opts.day, dayBs: bsLabel(opts.day), billNo: d.billNo, noticeNo: d.customsNoticeNo, supplierName: d.supplierName, supplierPan: d.supplierPan,
    description: one ? one.description : MIXED_ITEMS, quantity: one?.quantity ?? null, unit: one?.unit ?? null,
    total: by(l => l.amount + l.vat), exempt: by(l => (l.kind === "exempt" ? l.amount : 0)),
    localValue: by(l => (!imp && (l.kind === "goods" || l.kind === "services") ? l.amount : 0)), localVat: by(l => (!imp && (l.kind === "goods" || l.kind === "services") ? l.vat : 0)),
    importValue: by(l => (imp && (l.kind === "goods" || l.kind === "services") ? l.amount : 0)), importVat: by(l => (imp && (l.kind === "goods" || l.kind === "services") ? l.vat : 0)),
    capitalValue: by(l => (l.kind === "capital" ? l.amount : 0)), capitalVat: by(l => (l.kind === "capital" ? l.vat : 0)),
    nonClaimable: by(l => (l.kind === "non_claimable" ? l.amount + l.vat : 0)), claimableVat: by(l => (CLAIMABLE.includes(l.kind) ? l.vat : 0)),
    what: opts.what, note: d.note };
}
const docSign = (d: PurchaseDoc): 1 | -1 => (d.kind === "debit_note" ? -1 : 1);
const docWhat = (d: PurchaseDoc) => d.kind === "debit_note" ? `debit note on bill ${d.againstNo}` : d.origin === "import" ? "import" : "bill";
const voidWhat = (d: PurchaseDoc) => `void of ${d.kind === "debit_note" ? "debit note" : "bill"} ${d.billNo} of ${bsLabel(d.day)}: ${d.voidReason}`;

// A bill replaced by its correction (082) is in no book: no positive line and no negative line. A plain void keeps its two lines.
const notReplaced = sql`NOT (b.status = 'void' AND EXISTS (SELECT 1 FROM sulimha_purchase_bills r WHERE r.replaces_id = b.id))`;
// The register (part 2): every document dated in the days, and every void done in them (a negative line on the void's day)
export async function purchaseRegister(ex: Ex, from: string, to: string) {
  const dated = await purchaseDocs(ex, sql`b.bill_date BETWEEN ${from} AND ${to} AND ${notReplaced}`);
  const voided = await purchaseDocs(ex, sql`b.status = 'void' AND ${notReplaced} AND to_char(b.voided_at + interval '345 minutes', 'YYYY-MM-DD') BETWEEN ${from} AND ${to}`);
  const rows = [...dated.map(d => bookRow(d, { sign: docSign(d), day: d.day, what: docWhat(d) + (d.status === "void" ? ` (voided ${bsLabel(d.voidDay!)})` : "") })),
    ...voided.map(d => bookRow(d, { sign: (-docSign(d)) as 1 | -1, day: d.voidDay!, what: voidWhat(d) }))]
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.id - b.id));
  return { from, to, rows, totals: totalsOf(rows) };
}
// The purchase book of one BS month's return: the documents claimed in it, and the voids done in it
export async function purchaseBookMonth(ex: Ex, year: number, month: number) {
  const m = bsMonthRange(year, month);
  const claimed = await purchaseDocs(ex, sql`b.claim_year = ${year} AND b.claim_month = ${month} AND ${notReplaced}`);
  const voided = await purchaseDocs(ex, sql`b.status = 'void' AND ${notReplaced} AND to_char(b.voided_at + interval '345 minutes', 'YYYY-MM-DD') BETWEEN ${m.fromDay} AND ${m.toDay}`);
  const late = (d: PurchaseDoc) => (d.claimLate ? `, claimed late, bill dated ${bsMonthRange(bsYearMonthOf(d.day).year, bsYearMonthOf(d.day).month).label}` : "");
  const rows = [...claimed.map(d => bookRow(d, { sign: docSign(d), day: d.day, what: docWhat(d) + late(d) })),
    ...voided.map(d => bookRow(d, { sign: (-docSign(d)) as 1 | -1, day: d.voidDay!, what: voidWhat(d) }))]
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.id - b.id));
  // the documents with their sign, for the totals by kind and rate the return keeps when it is filed (080)
  const docs = [...claimed.map(d => ({ d, sign: docSign(d) as number })), ...voided.map(d => ({ d, sign: -docSign(d) }))];
  return { rows, totals: totalsOf(rows), docs };
}
export function totalsOf(rows: BookRow[]) {
  const t = (k: keyof BookRow) => r2(rows.reduce((s, r) => s + (r[k] as number), 0));
  return { count: rows.length, total: t("total"), exempt: t("exempt"), localValue: t("localValue"), localVat: t("localVat"), importValue: t("importValue"), importVat: t("importVat"),
    capitalValue: t("capitalValue"), capitalVat: t("capitalVat"), nonClaimable: t("nonClaimable"), claimableVat: t("claimableVat") };
}

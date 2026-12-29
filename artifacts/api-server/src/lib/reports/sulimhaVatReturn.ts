// Build 17 part 4 (owner's brief 2026-12-21; migration 070): Sulimha Durbar's VAT return for one BS month. The arithmetic is
// LHC's (lib/reports/vatReturn.ts carryChain and returnSummary), fed with Sulimha's own books and filings; nothing is added
// across the two books.
//   Sales book: the lines of Sulimha's sales upload file (lib/reports/irdUpload.ts): paper invoices and credit notes, and the
//   app's invoices and credit notes from the go-live date (before it, and while it is not set, app invoices are tests and are
//   left out); credit notes negative, so a cancelled invoice comes to nil.
//   Purchase book: the purchases claimed in the month and the voids done in it (lib/sulimhaPurchases.ts).
// The first return starts on Sulimha's VAT registration day. Filing records the day, IRD's acknowledgement number and the
// amount paid, and posts nothing; a filed month is read-only. The checklist ticks "Sales book uploaded" and "Purchase book
// uploaded" with their days; nothing is sent anywhere.
// Build 21 (owner's brief 2026-12-23; migration 075): a return filed late also carries what the IRD portal adds (late fee,
// interest, sometimes a penalty), typed as the portal shows them, never calculated here; the amount paid must equal VAT
// payable + those. They are kept on the filing with the day paid, the payment reference, a note and a free-text "Paid from
// (for the books later)", and shown apart from the VAT (the return's figures, the sales and purchase books and the upload
// files never carry them). Still nothing posts (the owner's choice A).
// 080 (docs/design/vat-return-and-fees.md, steps 1 and 2): a filing is active or void. Its record (day, acknowledgement, fees,
// payment) is corrected by voiding the row and adding one that names it, with the same VAT figures, in one transaction, so the
// month never opens. Voiding the latest filing opens its month again. Both need a reason, and the old row stays. The totals by
// kind and rate are frozen when the return is filed. Below: the list of months, the filing register and the Owner reminder.
// A filing without any of them is exactly as before: its object gains no key (the return, its exports and the stored figures
// are byte-identical; __tests__/fixtures/sulimha-vat-on-time.json).
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { bsMonthRange, bsYearMonthOf, bsLabel } from "../fiscal";
import { paisa } from "../reportFormat";
import { carryChain, returnSummary } from "./vatReturn";
import { choicesOn, choicesFrom, choiceHistory } from "../accountingChoices";
import { vatRateOn } from "../taxes";
import { dayCount } from "../bsCore";
import { txAs } from "../actor";
import { salesUploadLines } from "./irdUpload";
import { hotelSalesRegister } from "./hotelRegisters";
import { purchaseBookMonth, purchaseRegister, registeredOn, type PurchaseDoc } from "../sulimhaPurchases";
import { HotelError } from "../hotel";

type Ex = any;
const rowsOf = (r: any): any[] => (r as any).rows ?? r;
const num = (v: unknown) => parseFloat(String(v ?? 0)) || 0;
const key = (y: number, m: number) => y * 100 + m;
export const DRAFT_TEXT = "DRAFT: app invoices are test until IRD permission (Sulimha's go-live date is not set).";
export const CHECK_ITEMS = { sales_uploaded: "Sales book uploaded", purchase_uploaded: "Purchase book uploaded" } as const;

export type LateFees = { lateFee: number; interest: number; penalty: number; datePaid: string | null; paymentReference: string | null; note: string | null; paidFromNote: string | null };
export const LATE_NOTE = "Enter the late fee and interest exactly as the IRD portal shows them; this app does not calculate them.";
export const feesTotal = (f: Pick<LateFees, "lateFee" | "interest" | "penalty">) => paisa(f.lateFee + f.interest + f.penalty);
const hasLate = (f: LateFees) => feesTotal(f) !== 0 || !!(f.datePaid || f.paymentReference || f.note || f.paidFromNote);
// Days after the due day, by the later of the filing day and the day paid; 0 when on time
export const daysLate = (dueDay: string, filedOn: string, datePaid?: string | null) => {
  const last = datePaid && datePaid > filedOn ? datePaid : filedOn;
  return Math.max(0, Math.round((Date.parse(`${last}T00:00:00Z`) - Date.parse(`${dueDay}T00:00:00Z`)) / 86400000));
};
const cleanText = (v: unknown, max: number): string | null => { const t = String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max); return t || null; };
const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
// The filing form's extra fields, checked (pure). Empty or missing amounts are 0; a negative amount is refused.
export function readLateFees(b: any, today: string): LateFees | { error: string } {
  const amount = (k: string, name: string): number | string => {
    const v = b?.[k];
    if (v == null || v === "") return 0;
    const n = Number(v);
    if (!Number.isFinite(n)) return `Enter the ${name} in rupees and paisa (0 when there is none).`;
    if (n < 0) return `The ${name} cannot be negative: enter it as the IRD portal shows it.`;
    if (n >= 1e9 || Math.abs(Math.round(n * 100) / 100 - n) > 1e-9) return `Enter the ${name} in rupees and paisa (0 when there is none).`;
    return Math.round(n * 100) / 100;
  };
  const lateFee = amount("lateFee", "late fee"), interest = amount("interest", "interest"), penalty = amount("penalty", "penalty");
  for (const x of [lateFee, interest, penalty]) if (typeof x === "string") return { error: x };
  const datePaid = b?.datePaid == null || b.datePaid === "" ? null : b.datePaid;
  if (datePaid !== null && (!isDay(datePaid) || datePaid > today)) return { error: "Enter the day it was paid (today or earlier), or leave it empty." };
  return { lateFee: lateFee as number, interest: interest as number, penalty: penalty as number, datePaid,
    paymentReference: cleanText(b?.paymentReference, 60), note: cleanText(b?.note, 300), paidFromNote: cleanText(b?.paidFromNote, 120) };
}

// 080: the account the money left (the chart's S1200, S1210 and S1100); the free-text note stays beside it
export const PAID_FROM = { nabil: "Sulimha Nabil bank", hbl: "Sulimha HBL bank", cash: "Front-desk cash" } as const;
export type PaidFrom = keyof typeof PAID_FROM;
export function readPaidFrom(v: unknown): PaidFrom | null | { error: string } {
  if (v == null || v === "") return null;
  return typeof v === "string" && Object.hasOwn(PAID_FROM, v) ? v as PaidFrom : { error: `Paid from: choose ${Object.values(PAID_FROM).join(", ")}.` };
}

// 080: the totals by kind and rate. VAT is the sum of what was typed on the documents, never value x rate; the rate is the one
// in force on the document's own day. Every kind has a row, also when it is nil.
export type TotalRow = { kind: string; rate: number; value: number; vat: number };
export type ReturnTotals = { sales: TotalRow[]; purchases: TotalRow[]; adjustments: never[] };
export const KIND_WORDS: Record<string, string> = { taxable: "Taxable", exempt: "Exempt", local: "Local purchases", import: "Imports", capital: "Capital assets", non_claimable: "VAT not claimable" };
const CLAIMED = ["local", "import", "capital"]; // the purchase kinds whose VAT is the return's input VAT
export async function returnTotals(sales: { day: string; taxable: number; nonTaxable: number; vat: number }[], docs: { d: PurchaseDoc; sign: number }[], lastDay: string, ex: Ex): Promise<ReturnTotals> {
  const rates = new Map<string, number>();
  const rate = async (day: string) => { if (!rates.has(day)) rates.set(day, (await vatRateOn(day, ex)) ?? 0); return rates.get(day)!; };
  const r = await rate(lastDay);
  const nil = (kind: string, rt = r): TotalRow => ({ kind, rate: rt, value: 0, vat: 0 });
  const out: ReturnTotals = { sales: [nil("taxable"), nil("exempt", 0)], purchases: [nil("local"), nil("import"), nil("capital"), nil("exempt", 0), nil("non_claimable")], adjustments: [] };
  const add = (rows: TotalRow[], kind: string, rt: number, value: number, vat: number) => {
    let x = rows.find(t => t.kind === kind && t.rate === rt);
    if (!x) { x = nil(kind, rt); rows.splice(rows.map(t => t.kind).lastIndexOf(kind) + 1, 0, x); }
    x.value = paisa(x.value + value); x.vat = paisa(x.vat + vat);
  };
  for (const l of sales) { add(out.sales, "taxable", await rate(l.day), l.taxable, l.vat); add(out.sales, "exempt", 0, l.nonTaxable, 0); }
  for (const { d, sign } of docs) for (const l of d.lines) {
    const kind = l.kind === "goods" || l.kind === "services" ? (d.origin === "import" ? "import" : "local") : l.kind;
    add(out.purchases, kind, kind === "exempt" ? 0 : await rate(d.day), sign * l.amount, sign * l.vat);
  }
  return out;
}
export const totalsAgree = (t: ReturnTotals, output: number, input: number) =>
  Math.abs(t.sales.reduce((s, x) => s + x.vat, 0) - output) < 0.005 && Math.abs(t.purchases.reduce((s, x) => s + (CLAIMED.includes(x.kind) ? x.vat : 0), 0) - input) < 0.005;

// 080: every filing, voided ones included, as the screens and the register show it (oldest first)
export type FilingRecord = { id: number; year: number; month: number; label: string; status: "active" | "void"; day: string; dayBs: string; ackNo: string; paid: number;
  output: number; input: number; creditIn: number; payable: number; carryOut: number; lateFee: number; interest: number; penalty: number; fees: number; datePaid: string | null; datePaidBs: string | null;
  paymentReference: string | null; note: string | null; paidFrom: PaidFrom | null; paidFromLabel: string | null; paidFromNote: string | null; filedBy: string; totals: ReturnTotals | null;
  voidReason: string | null; voidedBy: string | null; voidedOnBs: string | null; replacesId: number | null; corrected: boolean };
export async function filingRecords(ex: Ex = db): Promise<FilingRecord[]> {
  const rows = rowsOf(await ex.execute(sql`SELECT *, to_char(filed_on, 'YYYY-MM-DD') AS day, to_char(date_paid, 'YYYY-MM-DD') AS paid_day,
    to_char(voided_at + interval '345 minutes', 'YYYY-MM-DD') AS void_day FROM sulimha_vat_filings ORDER BY bs_year, bs_month, id`));
  const replaced = new Set(rows.map(r => Number(r.replaces_id)).filter(Boolean));
  const n = (v: unknown) => paisa(num(v));
  return rows.map(r => ({ id: Number(r.id), year: Number(r.bs_year), month: Number(r.bs_month), label: bsMonthRange(Number(r.bs_year), Number(r.bs_month)).label, status: r.status, day: r.day, dayBs: bsLabel(r.day),
    ackNo: r.ack_no, paid: n(r.amount_paid), output: n(r.output_vat), input: n(r.input_vat), creditIn: n(r.credit_in), payable: n(r.payable), carryOut: n(r.carry_out),
    lateFee: n(r.late_fee), interest: n(r.interest), penalty: n(r.penalty), fees: paisa(num(r.late_fee) + num(r.interest) + num(r.penalty)), datePaid: r.paid_day ?? null, datePaidBs: r.paid_day ? bsLabel(r.paid_day) : null,
    paymentReference: r.payment_reference ?? null, note: r.note ?? null, paidFrom: r.paid_from ?? null, paidFromLabel: r.paid_from ? PAID_FROM[r.paid_from as PaidFrom] : null, paidFromNote: r.paid_from_note ?? null,
    filedBy: r.filed_by, totals: typeof r.totals === "string" ? JSON.parse(r.totals) : r.totals ?? null, voidReason: r.void_reason ?? null, voidedBy: r.voided_by ?? null, voidedOnBs: r.void_day ? bsLabel(r.void_day) : null,
    replacesId: r.replaces_id == null ? null : Number(r.replaces_id), corrected: replaced.has(Number(r.id)) }));
}

// The active filings, oldest first, with the credit carried along them (a voided filing carries nothing)
export async function sulimhaFilings(ex: Ex = db) {
  const fl = rowsOf(await ex.execute(sql`SELECT *, to_char(filed_on, 'YYYY-MM-DD') AS day, to_char(date_paid, 'YYYY-MM-DD') AS paid_day FROM sulimha_vat_filings WHERE status = 'active' ORDER BY bs_year, bs_month`));
  const chain = carryChain(fl.map(f => ({ output: paisa(num(f.output_vat)), input: paisa(num(f.input_vat)) })));
  return fl.map((f, i) => {
    const late: LateFees = { lateFee: paisa(num(f.late_fee)), interest: paisa(num(f.interest)), penalty: paisa(num(f.penalty)), datePaid: f.paid_day ?? null,
      paymentReference: f.payment_reference ?? null, note: f.note ?? null, paidFromNote: f.paid_from_note ?? null };
    return { id: Number(f.id), year: Number(f.bs_year), month: Number(f.bs_month), day: f.day as string, ackNo: f.ack_no as string, paid: paisa(num(f.amount_paid)),
      output: paisa(num(f.output_vat)), input: paisa(num(f.input_vat)), ...chain[i], filedBy: f.filed_by as string,
      // only when something was entered: a filing without them is exactly as before 075
      ...(hasLate(late) ? { late: { ...late, fees: feesTotal(late), datePaidBs: late.datePaid ? bsLabel(late.datePaid) : null } } : {}) };
  });
}

export async function sulimhaVatReturn(year: number, month: number, ex: Ex = db) {
  const reg = await registeredOn(ex);
  const start = bsYearMonthOf(reg);
  if (key(year, month) < key(start.year, start.month)) throw new HotelError(400, `Sulimha was VAT registered on ${bsLabel(reg)}: there is no return before ${bsMonthRange(start.year, start.month).label}.`);
  const m = bsMonthRange(year, month);
  const from = m.fromDay < reg ? reg : m.fromDay; // the first month starts on the registration day
  const up = await salesUploadLines(year, month, ex);
  const sales = (up.lines as any[]).filter(l => l.day >= from).map(l => ({ day: l.day, dayBs: bsLabel(l.day), billNo: l.billNo, party: l.party, pan: l.pan, source: l.source === "paper" ? "paper" : "app",
    what: l.status, total: l.total, nonTaxable: l.nonTaxable, taxable: l.taxable, vat: l.vat }));
  const book = await purchaseBookMonth(ex, year, month);
  const purchases = book.rows;
  const output = paisa(sales.reduce((t, l) => t + l.vat, 0)), input = paisa(book.totals.claimableVat);
  const filed = await sulimhaFilings(ex);
  const c = await choicesOn(filed.find(f => f.year === year && f.month === month)?.day ?? nepalToday(), ex); // a filed month keeps the rule of its filing day
  const s = returnSummary(year, month, output, input, filed, { y: start.year, m: start.month }, { day: c.vatDueDay, monthsAfter: c.vatDueMonthsAfter });
  // the check against the registers: the Sales Book of the same days (its test invoices left out the same way), and the
  // Purchase Register of the month's days (a bill claimed late or a void sits in another month there)
  const sr = await hotelSalesRegister(from, m.toDay, ex);
  const regOutput = paisa((sr.lines as any[]).filter(l => !/void/.test(l.status) && (l.source === "paper" || (!!up.goLive && l.day >= up.goLive))).reduce((t, l) => t + l.vat, 0));
  const pr = await purchaseRegister(ex, from, m.toDay);
  const regInput = paisa(pr.totals.claimableVat);
  const checks = rowsOf(await ex.execute(sql`SELECT item, to_char(done_on, 'YYYY-MM-DD') AS day, ticked_by FROM sulimha_vat_checklist WHERE bs_year = ${year} AND bs_month = ${month}`));
  const tick = (item: string) => { const c = checks.find(x => x.item === item); return c ? { day: c.day as string, dayBs: bsLabel(c.day), by: c.ticked_by as string } : null; };
  const nil = sales.length === 0 && purchases.length === 0;
  const records = (await filingRecords(ex)).filter(x => x.year === year && x.month === month);
  const mine = records.find(x => x.status === "active") ?? null;
  return {
    year, month, label: m.label, from, to: m.toDay, registeredOn: reg, goLiveDate: up.goLive,
    draft: up.goLive ? null : DRAFT_TEXT,
    nil: nil ? "No sales and no purchases this month: a nil return. IRD still needs both books uploaded (the files with no rows) and the return filed." : null,
    sales, purchases, purchaseTotals: book.totals,
    summary: { output, input, creditIn: s.creditIn, payable: s.payable, carryOut: s.carryOut },
    check: {
      output: { register: regOutput, book: output, agrees: Math.abs(regOutput - output) < 0.005 },
      input: { register: regInput, book: input, agrees: Math.abs(regInput - input) < 0.005,
        note: "The Purchase Register lists the bills by their own date; the book claims a bill filed late in the next open month and a void in the month it was done." },
    },
    filed: s.mine, unfiledBefore: s.unfiled, changedAfterFiling: s.changed, due: s.due,
    ended: m.toDay < nepalToday(),
    checklist: { sales_uploaded: tick("sales_uploaded"), purchase_uploaded: tick("purchase_uploaded"),
      filed: s.mine ? { day: s.mine.day, dayBs: bsLabel(s.mine.day), by: s.mine.filedBy } : null },
    ledger: "Nothing here posts to Sulimha's ledger: the VAT books only (posting is a later build).",
    // 080: a filed month shows the totals frozen with it (null: filed before they were kept); an open one shows them live
    totals: mine ? mine.totals : await returnTotals(sales, book.docs, m.toDay, ex),
    record: mine, history: records.filter(x => x.status === "void").reverse(), latestFiled: !!mine && filed.at(-1)?.id === mine.id,
  };
}
const nepalToday = () => new Date(Date.now() + 345 * 60000).toISOString().slice(0, 10);

// Filing: in order, a month that has ended, once; the figures as they stand are frozen. Posts nothing.
export async function fileSulimhaReturn(year: number, month: number, b: FilingInput, user: string) {
  return txAs(async (tx: Ex) => {
    await lockFilings(tx);
    const r = await sulimhaVatReturn(year, month, tx);
    if (r.filed) throw new HotelError(409, `${r.label} is already filed (acknowledgement ${r.filed.ackNo}).`);
    if (!r.ended) throw new HotelError(400, `${r.label} has not ended yet: file it after ${bsLabel(r.to)}.`);
    if (r.unfiledBefore.length) throw new HotelError(400, `File the earlier months first: ${r.unfiledBefore.join(", ")}.`);
    const { late, fees } = await checkFiling(tx, b, { label: r.label, to: r.to, payable: r.summary.payable });
    const totals = r.totals!; // an open month's are always worked out
    if (!totalsAgree(totals, r.summary.output, r.summary.input)) throw new HotelError(409, `The totals by kind of ${r.label} do not add up to its output and input VAT, so it is not filed. Tell the admin.`);
    await tx.execute(sql`INSERT INTO sulimha_vat_filings (bs_year, bs_month, filed_on, ack_no, amount_paid, output_vat, input_vat, credit_in, payable, carry_out, filed_by,
        late_fee, interest, penalty, date_paid, payment_reference, note, paid_from_note, paid_from, totals)
      VALUES (${year}, ${month}, ${b.filedOn}, ${b.ackNo}, ${b.amountPaid}, ${r.summary.output}, ${r.summary.input}, ${r.summary.creditIn}, ${r.summary.payable}, ${r.summary.carryOut}, ${user},
        ${late.lateFee}, ${late.interest}, ${late.penalty}, ${late.datePaid}, ${late.paymentReference}, ${late.note}, ${late.paidFromNote}, ${b.amountPaid > 0 ? b.paidFrom ?? null : null}, ${JSON.stringify(totals)}::jsonb)`);
    return { ...r, fees, daysLate: daysLate(r.due.day, b.filedOn, late.datePaid) };
  }, user);
}

type FilingInput = { filedOn: string; ackNo: string; amountPaid: number; late?: LateFees; paidFrom?: PaidFrom | null };
const NO_LATE: LateFees = { lateFee: 0, interest: 0, penalty: 0, datePaid: null, paymentReference: null, note: null, paidFromNote: null };
// Filing, correcting and voiding run one at a time; bills and paper invoices wait (they take the row FOR SHARE)
const lockFilings = (tx: Ex) => tx.execute(sql`SELECT 1 FROM hotel_settings WHERE id = 1 FOR UPDATE`);
// What a filing's record must satisfy, when it is filed and when it is corrected
async function checkFiling(tx: Ex, b: FilingInput, r: { label: string; to: string; payable: number }) {
  if (b.filedOn <= r.to) throw new HotelError(400, `The filing day is after the month (${bsLabel(r.to)}).`);
  const late = b.late ?? NO_LATE;
  if (late.datePaid && late.datePaid <= r.to) throw new HotelError(400, `The day paid is after the month (${bsLabel(r.to)}).`);
  const fees = feesTotal(late), total = paisa(r.payable + fees);
  if (Math.abs(b.amountPaid - total) >= 0.005) throw new HotelError(400, fees === 0
    ? `The amount paid is the VAT payable for ${r.label} (Rs ${r.payable.toFixed(2)}).`
    : `The amount paid is the VAT payable for ${r.label} (Rs ${r.payable.toFixed(2)}) plus the late fee, interest and penalty (Rs ${fees.toFixed(2)}): Rs ${total.toFixed(2)}.`);
  const start = await booksStart(tx);
  if (b.amountPaid > 0 && !b.paidFrom && (late.datePaid ?? b.filedOn) >= start)
    throw new HotelError(400, `Choose where the money was paid from (${Object.values(PAID_FROM).join(", ")}): Sulimha's books start on ${bsLabel(start)}, and this was paid on or after that day.`);
  return { late, fees };
}
export const booksStart = async (ex: Ex = db): Promise<string> => rowsOf(await ex.execute(sql`SELECT to_char(sulimha_books_start, 'YYYY-MM-DD') AS d FROM hotel_settings WHERE id = 1`))[0].d;

async function activeFiling(tx: Ex, id: number) {
  const all = await filingRecords(tx), f = all.find(x => x.id === id);
  if (!f) throw new HotelError(404, "That VAT filing is not in Sulimha's books.");
  if (f.status !== "active") throw new HotelError(409, `That filing of ${f.label} is already voided.`);
  return { f, all };
}
const markVoid = (tx: Ex, id: number, reason: string, user: string) =>
  tx.execute(sql`UPDATE sulimha_vat_filings SET status = 'void', void_reason = ${reason}, voided_by = ${user}, voided_at = ${new Date()} WHERE id = ${id}`);

// Correct a filing's record: IRD has the right return, the app has a wrong day, number, fee or payment. Any filed month. The
// VAT figures and totals are copied, so nothing in this month or a later one moves; who filed it stays, who corrected it is
// on the voided row. Returns what changed, in words.
export async function correctFiling(id: number, b: FilingInput, reason: string, user: string) {
  return txAs(async (tx: Ex) => {
    await lockFilings(tx);
    const { f } = await activeFiling(tx, id);
    const { late } = await checkFiling(tx, b, { label: f.label, to: bsMonthRange(f.year, f.month).toDay, payable: f.payable });
    const paidFrom = b.amountPaid > 0 ? b.paidFrom ?? null : null;
    const day = (d: string | null) => (d ? bsLabel(d) : "none"), rs = (n: number) => `Rs ${n.toFixed(2)}`, from = (p: PaidFrom | null) => (p ? PAID_FROM[p] : "none");
    const changes = ([["filed on", day(f.day), day(b.filedOn)], ["acknowledgement", f.ackNo, b.ackNo], ["late fee", rs(f.lateFee), rs(late.lateFee)], ["interest", rs(f.interest), rs(late.interest)],
      ["penalty", rs(f.penalty), rs(late.penalty)], ["amount paid", rs(f.paid), rs(b.amountPaid)], ["day paid", day(f.datePaid), day(late.datePaid)], ["payment reference", f.paymentReference ?? "none", late.paymentReference ?? "none"],
      ["paid from", from(f.paidFrom), from(paidFrom)], ["paid-from note", f.paidFromNote ?? "none", late.paidFromNote ?? "none"], ["note", f.note ?? "none", late.note ?? "none"]] as const).filter(([, was, now]) => was !== now);
    if (!changes.length) throw new HotelError(400, "Nothing is different from the filing as it is recorded.");
    await markVoid(tx, id, reason, user);
    // the figures are read from the old row by the database itself, so they cannot differ
    await tx.execute(sql`INSERT INTO sulimha_vat_filings (bs_year, bs_month, filed_on, ack_no, amount_paid, output_vat, input_vat, credit_in, payable, carry_out, filed_by,
        late_fee, interest, penalty, date_paid, payment_reference, note, paid_from_note, paid_from, totals, replaces_id, replace_kind)
      SELECT bs_year, bs_month, ${b.filedOn}::date, ${b.ackNo}, ${b.amountPaid}::numeric, output_vat, input_vat, credit_in, payable, carry_out, filed_by,
        ${late.lateFee}::numeric, ${late.interest}::numeric, ${late.penalty}::numeric, ${late.datePaid}::date, ${late.paymentReference}, ${late.note}, ${late.paidFromNote}, ${paidFrom}, totals, id, 'record'
      FROM sulimha_vat_filings WHERE id = ${id}`);
    return { label: f.label, changes: changes.map(([k, was, now]) => `${k} ${was} to ${now}`) };
  }, user);
}

// Void a filing: nothing was filed, or the wrong month was marked. Only the latest one, because every later return used the
// credit of the ones before it. Its month opens again.
export async function voidFiling(id: number, reason: string, user: string) {
  return txAs(async (tx: Ex) => {
    await lockFilings(tx);
    const { f, all } = await activeFiling(tx, id);
    const later = all.filter(x => x.status === "active" && key(x.year, x.month) > key(f.year, f.month)).at(-1);
    if (later) throw new HotelError(400, `Only the latest filing can be voided: ${later.label} is filed after ${f.label} and used its credit. Correct the record of ${f.label} instead, or put the difference in the next return.`);
    await markVoid(tx, id, reason, user);
    return { label: f.label, ackNo: f.ackNo };
  }, user);
}

// ── 080 step 2: the months, the register and the Owner page's reminder ──
export type PeriodStatus = "not_ended" | "draft" | "overdue" | "reopened" | "filed";
export const STATUS_WORDS: Record<PeriodStatus, string> = { not_ended: "Not ended", draft: "Draft", overdue: "Overdue", reopened: "Reopened: file it again", filed: "Filed" };
export const fyOfMonth = (year: number, month: number) => (month >= 4 ? year : year - 1); // the fiscal year starts on 1 Shrawan
export const fyWords = (fy: number) => `${fy}/${String((fy + 1) % 100).padStart(2, "0")}`;
const monthsFrom = (reg: string, today: string) => {
  const a = bsYearMonthOf(reg), b = bsYearMonthOf(today), out: { year: number; month: number }[] = [];
  for (let y = a.year, m = a.month; key(y, m) <= key(b.year, b.month); m === 12 ? (y++, m = 1) : m++) out.push({ year: y, month: m });
  return out;
};
// Every month from the registration to this one, newest first. A filed month shows its filing; any other is worked out now.
export async function sulimhaPeriods(ex: Ex = db, fy?: number) {
  const today = nepalToday(), rules = await choiceHistory(ex), records = await filingRecords(ex);
  const periods = [];
  for (const { year, month } of monthsFrom(await registeredOn(ex), today)) {
    if (fy !== undefined && fyOfMonth(year, month) !== fy) continue;
    const mine = records.filter(x => x.year === year && x.month === month), f = mine.find(x => x.status === "active") ?? null;
    const c = choicesFrom(rules, f?.day ?? today);
    const due = returnSummary(year, month, 0, 0, [], null, { day: c.vatDueDay, monthsAfter: c.vatDueMonthsAfter }).due;
    const ended = bsMonthRange(year, month).toDay < today, voided = mine.filter(x => x.status === "void").reverse();
    const live = f ? null : (await sulimhaVatReturn(year, month, ex)).summary;
    const status: PeriodStatus = f ? "filed" : !ended ? "not_ended" : voided.length ? "reopened" : today > due.day ? "overdue" : "draft";
    periods.push({ year, month, label: bsMonthRange(year, month).label, fy: fyOfMonth(year, month), fyLabel: fyWords(fyOfMonth(year, month)), status, statusWords: STATUS_WORDS[status],
      ...(f ? { output: f.output, input: f.input, creditIn: f.creditIn, payable: f.payable, carryOut: f.carryOut } : live!),
      dueDay: due.day, dueBs: due.dayBs, daysLate: f ? daysLate(due.day, f.day, f.datePaid) : daysLate(due.day, today), filing: f, voided });
  }
  return { today, periods: periods.reverse() };
}

// The Owner page's reminder: every ended month not filed whose due day is at most `lead` days away (the admin's setting) or past
export async function vatReminders(today: string, ex: Ex = db) {
  const c = await choicesOn(today, ex), filed = await sulimhaFilings(ex);
  return monthsFrom(await registeredOn(ex), today).filter(p => bsMonthRange(p.year, p.month).toDay < today && !filed.some(f => f.year === p.year && f.month === p.month)).map(p => {
    const due = returnSummary(p.year, p.month, 0, 0, [], null, { day: c.vatDueDay, monthsAfter: c.vatDueMonthsAfter }).due;
    const left = Math.round((Date.parse(`${due.day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
    return { left, text: `Sulimha's VAT return for ${bsMonthRange(p.year, p.month).label} is not filed: due ${due.dayBs} (${left > 0 ? `${dayCount(left)} left` : left === 0 ? "today" : `${dayCount(-left)} late`})` };
  }).filter(x => x.left <= c.vatReminderDays);
}

export async function tickChecklist(year: number, month: number, item: keyof typeof CHECK_ITEMS, doneOn: string, user: string, ex: Ex = db) {
  const r = await sulimhaVatReturn(year, month, ex);
  if (!r.ended) throw new HotelError(400, `${r.label} has not ended yet: its books are uploaded after ${bsLabel(r.to)}.`);
  if (doneOn <= r.to) throw new HotelError(400, `The upload day is after the month (${bsLabel(r.to)}).`);
  if (r.checklist[item]) throw new HotelError(409, `"${CHECK_ITEMS[item]}" is already ticked for ${r.label} (${r.checklist[item]!.dayBs}).`);
  await ex.execute(sql`INSERT INTO sulimha_vat_checklist (bs_year, bs_month, item, done_on, ticked_by) VALUES (${year}, ${month}, ${item}, ${doneOn}, ${user}) ON CONFLICT DO NOTHING`);
  return r;
}

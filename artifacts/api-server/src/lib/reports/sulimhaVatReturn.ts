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
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { bsMonthRange, bsYearMonthOf, bsLabel } from "../fiscal";
import { paisa } from "../reportFormat";
import { carryChain, returnSummary } from "./vatReturn";
import { choicesOn } from "../accountingChoices";
import { salesUploadLines } from "./irdUpload";
import { hotelSalesRegister } from "./hotelRegisters";
import { purchaseBookMonth, purchaseRegister, registeredOn } from "../sulimhaPurchases";
import { HotelError } from "../hotel";

type Ex = any;
const rowsOf = (r: any): any[] => (r as any).rows ?? r;
const num = (v: unknown) => parseFloat(String(v ?? 0)) || 0;
const key = (y: number, m: number) => y * 100 + m;
export const DRAFT_TEXT = "DRAFT: app invoices are test until IRD permission (Sulimha's go-live date is not set).";
export const CHECK_ITEMS = { sales_uploaded: "Sales book uploaded", purchase_uploaded: "Purchase book uploaded" } as const;

export async function sulimhaFilings(ex: Ex = db) {
  const fl = rowsOf(await ex.execute(sql`SELECT *, to_char(filed_on, 'YYYY-MM-DD') AS day FROM sulimha_vat_filings ORDER BY bs_year, bs_month`));
  const chain = carryChain(fl.map(f => ({ output: paisa(num(f.output_vat)), input: paisa(num(f.input_vat)) })));
  return fl.map((f, i) => ({ id: Number(f.id), year: Number(f.bs_year), month: Number(f.bs_month), day: f.day as string, ackNo: f.ack_no as string, paid: paisa(num(f.amount_paid)),
    output: paisa(num(f.output_vat)), input: paisa(num(f.input_vat)), ...chain[i], filedBy: f.filed_by as string }));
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
  };
}
const nepalToday = () => new Date(Date.now() + 345 * 60000).toISOString().slice(0, 10);

// Filing: in order, a month that has ended, once; the figures as they stand are frozen. Posts nothing.
export async function fileSulimhaReturn(year: number, month: number, b: { filedOn: string; ackNo: string; amountPaid: number }, user: string, ex: Ex = db) {
  return ex.transaction(async (tx: Ex) => {
    await tx.execute(sql`SELECT 1 FROM hotel_settings WHERE id = 1 FOR UPDATE`); // bills and paper invoices wait (they take it FOR SHARE)
    const r = await sulimhaVatReturn(year, month, tx);
    if (r.filed) throw new HotelError(409, `${r.label} is already filed (acknowledgement ${r.filed.ackNo}).`);
    if (!r.ended) throw new HotelError(400, `${r.label} has not ended yet: file it after ${bsLabel(r.to)}.`);
    if (r.unfiledBefore.length) throw new HotelError(400, `File the earlier months first: ${r.unfiledBefore.join(", ")}.`);
    if (b.filedOn <= r.to) throw new HotelError(400, `The filing day is after the month (${bsLabel(r.to)}).`);
    if (Math.abs(b.amountPaid - r.summary.payable) >= 0.005) throw new HotelError(400, `The amount paid is the VAT payable for ${r.label} (Rs ${r.summary.payable.toFixed(2)}).`);
    await tx.execute(sql`INSERT INTO sulimha_vat_filings (bs_year, bs_month, filed_on, ack_no, amount_paid, output_vat, input_vat, credit_in, payable, carry_out, filed_by)
      VALUES (${year}, ${month}, ${b.filedOn}, ${b.ackNo}, ${b.amountPaid}, ${r.summary.output}, ${r.summary.input}, ${r.summary.creditIn}, ${r.summary.payable}, ${r.summary.carryOut}, ${user})`);
    return r;
  });
}

export async function tickChecklist(year: number, month: number, item: keyof typeof CHECK_ITEMS, doneOn: string, user: string, ex: Ex = db) {
  const r = await sulimhaVatReturn(year, month, ex);
  if (!r.ended) throw new HotelError(400, `${r.label} has not ended yet: its books are uploaded after ${bsLabel(r.to)}.`);
  if (doneOn <= r.to) throw new HotelError(400, `The upload day is after the month (${bsLabel(r.to)}).`);
  if (r.checklist[item]) throw new HotelError(409, `"${CHECK_ITEMS[item]}" is already ticked for ${r.label} (${r.checklist[item]!.dayBs}).`);
  await ex.execute(sql`INSERT INTO sulimha_vat_checklist (bs_year, bs_month, item, done_on, ticked_by) VALUES (${year}, ${month}, ${item}, ${doneOn}, ${user}) ON CONFLICT DO NOTHING`);
  return r;
}

// Step 5f: the VAT return for one BS month (docs/specs/step5-vat-tds.md section 18, approved as recommended).
// Sales book (tax invoices; credit notes negative; a cancel in the same month is nil; a Wrong-customer replacement is nil,
// the VAT staying with the first invoice), purchase book (bills and expenses that claimed input VAT; debit notes and
// later voids negative), the summary with the credit carried between filed returns, and the check against the 2200 and
// 1450 movements of the posted days. Read-only; filing (the VAT payment voucher) is in routes/taxes.ts.
import { db } from "@workspace/db";
import { sql, type SQL } from "drizzle-orm";
import { bsMonthRange, bsLabel, adOfBs, bsYearMonthOf } from "../fiscal";
import { paisa } from "../reportFormat";
import { postedInfo } from "./periods";
import { ledgerSettings } from "../ledger";
import { LHC } from "../books"; // H2b slice 1: LHC's figures only
import { choicesOn, dueMonthOf, ordinal } from "../accountingChoices";
import { nepalDay } from "../ledgerData";

const rows = async (q: SQL): Promise<any[]> => ((await db.execute(q)) as any).rows;
const num = (v: unknown) => parseFloat(String(v ?? 0)) || 0;
const dayOf = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);
const ndayOf = (col: SQL) => sql`to_char(${col} + interval '345 minutes', 'YYYY-MM-DD')`; // a UTC timestamp's Nepal day

export type BookLine = { kind: string; ref: string; against: string | null; day: string; dayBs: string; party: string | null; pan: string | null; billNo?: string | null;
  taxable: number; nonTaxable?: number; vat: number; total: number; note: string | null };
const line = (o: Omit<BookLine, "dayBs">): BookLine => ({ ...o, dayBs: bsLabel(o.day), taxable: paisa(o.taxable), nonTaxable: paisa(o.nonTaxable ?? 0), vat: paisa(o.vat), total: paisa(o.total) });

// the correction a cancel of a paid bill writes (routes/orders.ts)
export const CANCEL_REASON = "Order cancelled after payment";
export async function salesBook(fromDay: string, toDay: string): Promise<BookLine[]> {
  const inMonth = (d: string) => d >= fromDay && d <= toDay;
  const inv = await rows(sql`SELECT o.id, o.tax_invoice_no, ${ndayOf(sql`o.tax_invoice_at`)} AS day, o.taxable_amount, o.vat_amount, o.total_amount,
      COALESCE(o.other_party_name, c.name) AS buyer, COALESCE(o.other_party_pan, c.pan) AS pan,
      COALESCE((SELECT n.note_date::text FROM credit_notes n WHERE n.order_id = o.id AND n.status = 'active' AND n.kind = 'cancel' LIMIT 1),
        (SELECT ${ndayOf(sql`MIN(oc.created_at)`)} FROM order_corrections oc WHERE oc.original_order_id = o.id AND o.payment_status = 'cancelled' AND oc.reason LIKE ${CANCEL_REASON + "%"})) AS cancelled_on,
      (SELECT oo.tax_invoice_no FROM credit_notes n JOIN orders oo ON oo.id = n.order_id WHERE n.reissued_order_id = o.id AND n.status = 'active' LIMIT 1) AS replaces
    FROM orders o LEFT JOIN loyalty_customers c ON c.id = o.loyalty_customer_id
    WHERE o.tax_invoice_no IS NOT NULL AND ${ndayOf(sql`o.tax_invoice_at`)} BETWEEN ${fromDay} AND ${toDay}`);
  const out: BookLine[] = inv.map(r => {
    const cancelledHere = r.cancelled_on && inMonth(dayOf(r.cancelled_on));
    const nil = cancelledHere || !!r.replaces;
    return line({ kind: "invoice", ref: r.tax_invoice_no, against: r.replaces ?? null, day: String(r.day), party: r.buyer ?? null, pan: r.pan ?? null,
      taxable: nil ? 0 : num(r.taxable_amount), vat: nil ? 0 : num(r.vat_amount), total: nil ? 0 : num(r.total_amount),
      note: cancelledHere ? "cancelled" : r.replaces ? `replaces ${r.replaces} (the VAT stays there)` : null });
  });
  // 6a: course fee invoices made while VAT was in force: taxable ones with their TI- number, exempt ones as non-taxable sales
  // 6c: a void in the invoice's own month is a nil line; a void in a later month is a negative line in the void's month
  const fees = await rows(sql`SELECT f.invoice_no, f.tax_invoice_no, f.invoice_date, f.taxable, f.non_taxable, f.vat_amount, f.total, f.status, ${ndayOf(sql`f.voided_at`)} AS void_day, c.name AS buyer, c.pan
    FROM fee_invoices f LEFT JOIN loyalty_customers c ON c.id = f.customer_id
    WHERE (f.vat_rate IS NOT NULL OR f.non_taxable > 0) AND (f.invoice_date BETWEEN ${fromDay} AND ${toDay} OR (f.status = 'void' AND ${ndayOf(sql`f.voided_at`)} BETWEEN ${fromDay} AND ${toDay}))`);
  for (const f of fees) {
    const day = dayOf(f.invoice_date), voidDay = f.status === "void" ? String(f.void_day) : null;
    const base = { ref: f.tax_invoice_no ?? f.invoice_no, party: f.buyer ?? null, pan: f.pan ?? null };
    const what = f.tax_invoice_no ? `course fee ${f.invoice_no}` : `course fee ${f.invoice_no} (exempt)`;
    if (inMonth(day)) {
      const nil = !!voidDay && inMonth(voidDay);
      out.push(line({ kind: "fee_invoice", ...base, against: null, day, taxable: nil ? 0 : num(f.taxable), nonTaxable: nil ? 0 : num(f.non_taxable), vat: nil ? 0 : num(f.vat_amount), total: nil ? 0 : num(f.total),
        note: nil ? `${what}, cancelled` : voidDay ? `${what}, voided later` : what }));
    } else if (voidDay && inMonth(voidDay)) {
      out.push(line({ kind: "fee_invoice_void", ...base, against: base.ref, day: voidDay, taxable: -num(f.taxable), nonTaxable: -num(f.non_taxable), vat: -num(f.vat_amount), total: -num(f.total), note: `${what}, voided` }));
    }
  }
  // 6c: fee credit notes in the month on invoices in the VAT books (a taxable one with its VAT, an exempt one as non-taxable)
  const fns = await rows(sql`SELECT n.note_no, n.note_date, n.fee, n.vat_amount, n.total, f.invoice_no, f.tax_invoice_no, f.taxable, c.name AS buyer, c.pan
    FROM fee_credit_notes n JOIN fee_invoices f ON f.id = n.invoice_id LEFT JOIN loyalty_customers c ON c.id = f.customer_id
    WHERE n.status = 'active' AND f.status = 'active' AND (f.vat_rate IS NOT NULL OR f.non_taxable > 0) AND n.note_date BETWEEN ${fromDay} AND ${toDay}`);
  for (const n of fns) {
    const taxed = num(n.taxable) > 0, on = n.tax_invoice_no ?? n.invoice_no;
    out.push(line({ kind: "fee_credit_note", ref: n.note_no, against: on, day: dayOf(n.note_date), party: n.buyer ?? null, pan: n.pan ?? null,
      taxable: taxed ? -num(n.fee) : 0, nonTaxable: taxed ? 0 : -num(n.fee), vat: -num(n.vat_amount), total: -num(n.total), note: `on ${on}` }));
  }
  // rehearsal 1C (blocker): a paid tax invoice cancelled from Orders (a full refund, no credit note) is nil in its own month
  // (above) and a negative line on the cancel day in a later month; a part refund of a paid bill (D1: a drawer movement with
  // 4900 and the bill's VAT share) is a negative line on its day. Without them the book's VAT did not equal 2200 and the month
  // could not close.
  const cancels = await rows(sql`SELECT o.tax_invoice_no, ${ndayOf(sql`o.tax_invoice_at`)} AS inv_day, o.taxable_amount, o.vat_amount, o.total_amount,
      COALESCE(o.other_party_name, c.name) AS buyer, COALESCE(o.other_party_pan, c.pan) AS pan,
      (SELECT ${ndayOf(sql`MIN(oc.created_at)`)} FROM order_corrections oc WHERE oc.original_order_id = o.id AND oc.reason LIKE ${CANCEL_REASON + "%"}) AS cancel_day
    FROM orders o LEFT JOIN loyalty_customers c ON c.id = o.loyalty_customer_id
    WHERE o.tax_invoice_no IS NOT NULL AND o.payment_status = 'cancelled'
      AND NOT EXISTS (SELECT 1 FROM credit_notes n WHERE n.order_id = o.id AND n.status = 'active' AND n.kind = 'cancel')`);
  for (const k of cancels) {
    if (!k.cancel_day || !inMonth(String(k.cancel_day)) || inMonth(String(k.inv_day))) continue;
    out.push(line({ kind: "cancel", ref: k.tax_invoice_no, against: k.tax_invoice_no, day: String(k.cancel_day), party: k.buyer ?? null, pan: k.pan ?? null,
      taxable: -num(k.taxable_amount), vat: -num(k.vat_amount), total: -num(k.total_amount), note: `cancels ${k.tax_invoice_no} (bill cancelled)` }));
  }
  const refunds = await rows(sql`SELECT m.id, m.day, m.amount, o.tax_invoice_no, o.vat_amount, o.total_amount, COALESCE(o.other_party_name, c.name) AS buyer, COALESCE(o.other_party_pan, c.pan) AS pan
    FROM cash_movements m JOIN orders o ON m.reference = 'order:' || o.id LEFT JOIN loyalty_customers c ON c.id = o.loyalty_customer_id
    WHERE m.status = 'active' AND m.account_code = '4900' AND o.tax_invoice_no IS NOT NULL AND m.day BETWEEN ${fromDay} AND ${toDay}
    UNION ALL -- G1: a part refund on a card or QR part (card_refunds, kind credit); "Refund #c<id>" keeps the two series apart
    SELECT -r.id, r.day, r.amount, o.tax_invoice_no, o.vat_amount, o.total_amount, COALESCE(o.other_party_name, c.name), COALESCE(o.other_party_pan, c.pan)
    FROM card_refunds r JOIN orders o ON o.id = r.order_id LEFT JOIN loyalty_customers c ON c.id = o.loyalty_customer_id
    WHERE r.kind = 'credit' AND o.tax_invoice_no IS NOT NULL AND r.day BETWEEN ${fromDay} AND ${toDay}`);
  for (const f of refunds) {
    const a = num(f.amount), vat = num(f.total_amount) > 0 ? paisa(a * num(f.vat_amount) / num(f.total_amount)) : 0; // the same share as the posting
    out.push(line({ kind: "refund", ref: Number(f.id) < 0 ? `Card refund #${-Number(f.id)}` : `Refund #${f.id}`, against: f.tax_invoice_no, day: dayOf(f.day), party: f.buyer ?? null, pan: f.pan ?? null,
      taxable: -(a - vat), vat: -vat, total: -a, note: `part refund on ${f.tax_invoice_no}` }));
  }
  // credit notes in the month on tax invoices: item notes always; a cancel only when its invoice is in an earlier month
  const notes = await rows(sql`SELECT n.note_no, n.note_date, n.kind, n.subtotal, n.vat_amount, n.total, o.tax_invoice_no, ${ndayOf(sql`o.tax_invoice_at`)} AS inv_day,
      COALESCE(o.other_party_name, c.name) AS buyer, COALESCE(o.other_party_pan, c.pan) AS pan
    FROM credit_notes n JOIN orders o ON o.id = n.order_id LEFT JOIN loyalty_customers c ON c.id = o.loyalty_customer_id
    WHERE n.status = 'active' AND n.kind IN ('note', 'cancel') AND o.tax_invoice_no IS NOT NULL AND n.note_date BETWEEN ${fromDay} AND ${toDay}`);
  for (const n of notes) {
    if (n.kind === "cancel" && inMonth(String(n.inv_day))) continue; // shown as a nil invoice above
    out.push(line({ kind: "credit_note", ref: n.note_no, against: n.tax_invoice_no, day: dayOf(n.note_date), party: n.buyer ?? null, pan: n.pan ?? null,
      taxable: -num(n.subtotal), vat: -num(n.vat_amount), total: -num(n.total), note: n.kind === "cancel" ? `cancels ${n.tax_invoice_no}` : `on ${n.tax_invoice_no}` }));
  }
  return out.sort((a, b) => a.day.localeCompare(b.day) || a.ref.localeCompare(b.ref));
}

export async function purchaseBook(fromDay: string, toDay: string): Promise<BookLine[]> {
  const inMonth = (d: string | null) => !!d && d >= fromDay && d <= toDay;
  const out: BookLine[] = [];
  // purchase bills that claimed input VAT: dated in the month (left out if voided in the same month), or voided in it
  const bills = await rows(sql`SELECT b.id, b.pj_number, b.bill_number, b.bill_date, b.supplier_name, b.supplier_pan, b.subtotal, b.vat_amount, b.total, b.status,
      ${ndayOf(sql`b.voided_at`)} AS void_day FROM purchase_bills b
    WHERE b.input_vat_claimed AND b.kind = 'purchase' AND (b.bill_date BETWEEN ${fromDay} AND ${toDay} OR (b.status = 'void' AND ${ndayOf(sql`b.voided_at`)} BETWEEN ${fromDay} AND ${toDay}))`);
  for (const b of bills) {
    const billDay = dayOf(b.bill_date), voidDay = b.status === "void" ? String(b.void_day) : null;
    const base = { party: b.supplier_name, pan: b.supplier_pan, billNo: b.bill_number };
    if (inMonth(billDay) && !(voidDay && inMonth(voidDay))) out.push(line({ kind: "bill", ref: b.pj_number, against: null, day: billDay, ...base, taxable: num(b.subtotal), vat: num(b.vat_amount), total: num(b.total), note: voidDay ? "voided later" : null }));
    if (voidDay && inMonth(voidDay) && !inMonth(billDay)) out.push(line({ kind: "bill_void", ref: b.pj_number, against: b.pj_number, day: voidDay, ...base, taxable: -num(b.subtotal), vat: -num(b.vat_amount), total: -num(b.total), note: "voided" }));
  }
  const exps = await rows(sql`SELECT e.id, e.voucher_no, e.bill_number, e.expense_date, e.vendor, e.supplier_pan, e.amount, e.vat_amount, e.status, ${ndayOf(sql`e.voided_at`)} AS void_day,
      s.name AS supplier FROM expenses e LEFT JOIN suppliers s ON s.pan = e.supplier_pan
    WHERE e.input_vat_claimed AND (e.expense_date BETWEEN ${fromDay} AND ${toDay} OR (e.status = 'void' AND ${ndayOf(sql`e.voided_at`)} BETWEEN ${fromDay} AND ${toDay}))`);
  for (const e of exps) {
    const day = dayOf(e.expense_date), voidDay = e.status === "void" ? String(e.void_day) : null;
    const base = { party: e.supplier ?? e.vendor ?? null, pan: e.supplier_pan, billNo: e.bill_number };
    const ref = e.voucher_no ?? `Expense #${e.id}`, vat = num(e.vat_amount), amount = num(e.amount);
    if (inMonth(day) && !(voidDay && inMonth(voidDay))) out.push(line({ kind: "expense", ref, against: null, day, ...base, taxable: amount - vat, vat, total: amount, note: voidDay ? "voided later" : null }));
    if (voidDay && inMonth(voidDay) && !inMonth(day)) out.push(line({ kind: "expense_void", ref, against: ref, day: voidDay, ...base, taxable: -(amount - vat), vat: -vat, total: -amount, note: "voided" }));
  }
  const dns = await rows(sql`SELECT n.note_no, n.note_date, n.subtotal, n.vat_amount, n.total, b.pj_number, b.bill_number, b.supplier_name, b.supplier_pan
    FROM debit_notes n JOIN purchase_bills b ON b.id = n.bill_id
    WHERE n.status = 'active' AND b.input_vat_claimed AND n.note_date BETWEEN ${fromDay} AND ${toDay}`);
  for (const n of dns) out.push(line({ kind: "debit_note", ref: n.note_no, against: n.pj_number, day: dayOf(n.note_date), party: n.supplier_name, pan: n.supplier_pan, billNo: n.bill_number,
    taxable: -num(n.subtotal), vat: -num(n.vat_amount), total: -num(n.total), note: `on ${n.pj_number}` }));
  return out.sort((a, b) => a.day.localeCompare(b.day) || a.ref.localeCompare(b.ref));
}

const sumVat = (ls: BookLine[], upTo?: string) => paisa(ls.filter(l => !upTo || l.day <= upTo).reduce((t, l) => t + l.vat, 0));
const key = (y: number, m: number) => y * 100 + m;

// Build 17: the return's arithmetic, shared by LHC's return and Sulimha's (lib/reports/sulimhaVatReturn.ts); each book
// passes its own books and its own filed months, nothing is added across books.
// The credit carried along filed months in order: what each month brought in, used and carried out.
export function carryChain(filed: { output: number; input: number }[]) {
  let carry = 0;
  return filed.map(({ output, input }) => {
    const creditIn = carry;
    const used = paisa(Math.min(output, input + creditIn));
    carry = paisa(Math.max(0, creditIn + input - output));
    return { creditIn, used, carryOut: carry };
  });
}
const nextMonth = (p: { y: number; m: number }) => (p.m === 12 ? { y: p.y + 1, m: 1 } : { y: p.y, m: p.m + 1 });
// One month's summary against the filed chain: the credit brought in, the payable, the credit carried out, the months before
// it not filed yet (from the month VAT started), a change after filing, and the due day (the accountant's choice, answer 5:
// the 25th of the next BS month; lib/accountingChoices.ts; a day past the month's end is its last day)
export function returnSummary<F extends { year: number; month: number; output: number; input: number; creditIn: number; carryOut: number }>(
  year: number, month: number, output: number, input: number, filed: F[], start: { y: number; m: number } | null, rule: { day: number; monthsAfter: number } = { day: 25, monthsAfter: 1 }) {
  const mine = filed.find(f => f.year === year && f.month === month) ?? null;
  const before = filed.filter(f => key(f.year, f.month) < key(year, month));
  const creditIn = mine ? mine.creditIn : (before.at(-1)?.carryOut ?? 0);
  const payable = paisa(Math.max(0, output - input - creditIn));
  const carryOut = paisa(Math.max(0, creditIn + input - output));
  const unfiled: string[] = [];
  if (start) for (let p = { y: start.y, m: start.m }; key(p.y, p.m) < key(year, month); p = nextMonth(p)) {
    if (!filed.some(f => f.year === p.y && f.month === p.m)) unfiled.push(bsMonthRange(p.y, p.m).label);
  }
  const { y: ny, m: nm } = dueMonthOf(year, month, rule.monthsAfter);
  const dueRange = bsMonthRange(ny, nm), lastDate = Math.round((Date.parse(dueRange.toDay) - Date.parse(dueRange.fromDay)) / 86400000) + 1;
  const due = adOfBs(ny, nm, Math.min(rule.day, lastDate));
  const changed = mine && (Math.abs(mine.output - output) >= 0.005 || Math.abs(mine.input - input) >= 0.005)
    ? { output: paisa(output - mine.output), input: paisa(input - mine.input), text: `Changed after filing: output VAT ${paisa(output - mine.output)}, input VAT ${paisa(input - mine.input)}. The difference goes into the next return.` } : null;
  return { mine, creditIn, payable, carryOut, unfiled, changed,
    due: { day: due, dayBs: bsLabel(due), text: `Due by the ${ordinal(Math.min(rule.day, lastDate))} of ${dueRange.label} (${bsLabel(due)}, ${due}), as a reminder; file it on IRD's portal.` },
    vatMonth: !!start && key(year, month) >= key(start.y, start.m) };
}

// The filed VAT returns (active vat_payment vouchers) in order, with the credit carried along the chain
export async function filedReturns() {
  const fl = await rows(sql`SELECT * FROM tax_payments WHERE kind = 'vat_payment' AND status = 'active' ORDER BY bs_year, bs_month`);
  const chain = carryChain(fl.map(f => ({ output: paisa(num(f.vat_output)), input: paisa(num(f.vat_input)) })));
  return fl.map((f, i) => {
    const output = paisa(num(f.vat_output)), input = paisa(num(f.vat_input)), { creditIn, used, carryOut } = chain[i];
    return { id: Number(f.id), voucherNo: f.voucher_no, year: Number(f.bs_year), month: Number(f.bs_month), day: dayOf(f.payment_date), output, input, creditIn, used, paid: paisa(num(f.amount)), carryOut,
      bankAccount: f.bank_account, reference: f.reference };
  });
}

// The BS month VAT started in (null while VAT has no start date)
export async function vatStartMonth(): Promise<{ y: number; m: number } | null> {
  const s: any = await ledgerSettings(db);
  if (!s.vatStartDate) return null;
  const b = bsYearMonthOf(s.vatStartDate);
  return { y: b.year, m: b.month };
}

export async function vatReturn(year: number, month: number) {
  const range = bsMonthRange(year, month);
  const sales = await salesBook(range.fromDay, range.toDay);
  const purchases = await purchaseBook(range.fromDay, range.toDay);
  const output = sumVat(sales), input = sumVat(purchases);
  const filed = await filedReturns();
  // the months VAT was in force before this one that are not filed yet (returns are filed in order)
  const start = await vatStartMonth();
  const c = await choicesOn(filed.find(f => f.year === year && f.month === month)?.day ?? nepalDay(new Date()));
  const { mine, creditIn, payable, carryOut, unfiled, changed, due, vatMonth } = returnSummary(year, month, output, input, filed, start, { day: c.vatDueDay, monthsAfter: c.vatDueMonthsAfter });
  // the ledger: 2200 credits less debits, 1450 debits less credits, leaving out the VAT payment vouchers; posted days only
  const posted = await postedInfo(range.fromDay, range.toDay);
  const upTo = posted.postedUpTo && posted.postedUpTo < range.toDay ? posted.postedUpTo : range.toDay;
  const mv = async (code: string) => num((await rows(sql`SELECT COALESCE(sum(jl.debit - jl.credit), 0) AS n FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id
    WHERE je.book = ${LHC} AND jl.account_code = ${code} AND je.entry_date BETWEEN ${range.fromDay} AND ${range.toDay} AND COALESCE(je.source_type, '') <> 'tax_payment'`))[0]?.n);
  const bal = async (code: string) => num((await rows(sql`SELECT COALESCE(sum(jl.debit - jl.credit), 0) AS n FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id
    WHERE je.book = ${LHC} AND jl.account_code = ${code} AND je.entry_date <= ${range.toDay}`))[0]?.n);
  const ledgerOutput = paisa(-(await mv("2200"))), ledgerInput = paisa(await mv("1450"));
  const docsOutput = posted.postedUpTo ? sumVat(sales, upTo) : 0, docsInput = posted.postedUpTo ? sumVat(purchases, upTo) : 0;
  return {
    year, month, label: range.label, from: range.fromDay, to: range.toDay, posted, sales, purchases,
    summary: { output, input, creditIn, payable, carryOut },
    check: {
      output: { ledger: ledgerOutput, documents: docsOutput, agrees: Math.abs(ledgerOutput - docsOutput) < 0.005 },
      input: { ledger: ledgerInput, documents: docsInput, agrees: Math.abs(ledgerInput - docsInput) < 0.005 },
      note: `The posted days (up to ${posted.postedUpTo ?? "none"}) against the 2200 and 1450 movements of the month, leaving out the VAT payment`,
    },
    balances: { output2200: paisa(-(await bal("2200"))), input1450: paisa(await bal("1450")) },
    filed: mine, unfiledBefore: unfiled, changedAfterFiling: changed,
    due,
    vatMonth,
  };
}

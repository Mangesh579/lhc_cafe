// Hotel H2b slice 2 (owner, 2026-12-07; docs/specs/sulimha-chart.md): Sulimha Durbar's own book. Its documents (deposits and
// payments, invoices, credit notes, platform shares, settlements and commissions, device settlements, cash counts) post to
// the sulimha book only, one entry per document; a document voided later is reversed on the day of the void; nights slept but
// not invoiced are accrued at each BS month end and reversed on the 1st. Nothing dated before the book's start (1 Magh 2083 = 2027-01-15)
// posts: the opening balances (as at the day before) are filled from the same figures. Nothing posts until the accountant
// approves the chart. Never touches LHC's book.
//
// Test documents never post (owner, 2026-12-29, ird-guards): an app invoice dated before Sulimha's go-live date, and every one
// while that date is empty, is a test, and so is any credit note on it whatever its day. Money (deposits, payments, a
// platform's share, settlements) is not a test: it posts, and waits on S2360 / S1300 for the paper invoice's own entry.
//
// One model, used for the postings, the checks and the opening alike: per booking, as at the end of a day,
//   R  = money Sulimha received (deposits and payments in cash, bank, card or QR) less refunds and kept deposits
//   I  = invoices less credit notes;  CH = the platform's share (OTA collect, agency credit, on account to an OTA or agency)
//   PS = what a payer named at an admin check-out (not a platform) paid by settlement
//   A  = the deposits applied to the invoices = min(R, max(0, I - CH))
//   S1300 (guest) = I - CH - A - PS     S2360 (guest) = R - A     S1310 (channel) = CH less the platform's settlements
import { sql } from "drizzle-orm";
import { postEntry, reverseEntry, ledgerSettings, trialBalance, LedgerError } from "./ledger";
import { SULIMHA } from "./books";
import { r2, vatOnDay, sulimha } from "./hotelFolio";
import { storedRate } from "./fx";
import { addDays } from "./ledgerData";
import { bsYearMonthOf, bsMonthRange, bsLabel } from "./fiscal";
import { lockStatusOf } from "./periodLock";
import { trialBalancePeriod } from "./reports/books";
import { goLiveDate } from "./sulimhaPaper";
import { mirrorsFor, lhcLive, lhcPosted, lhcReceivableAt, lhcSplitAt } from "./sulimhaMirror";

type Ex = any;
const B = SULIMHA;
const num = (v: unknown) => (v == null ? 0 : Number(v));
async function rows(ex: Ex, q: any): Promise<any[]> { const r = await ex.execute(q); return ((r as any).rows ?? r) as any[]; }
const dayKey = (d: string) => Number(d.replace(/-/g, ""));
// "active as at the end of day D": not void, or voided on a later day (the void reverses on its own day)
// R2 (owner, 2026-12-07; LHC's rule): a document voided before its day is posted is left out of the books. So a void one
// counts as at day D only if it was voided after D and its day had been posted (it has an entry, reversed on the void day).
const postedEntry = (alias: string, src: string) => `EXISTS (SELECT 1 FROM journal_entries je WHERE je.book = 'sulimha' AND je.source_type = '${src}' AND je.source_id = ${alias}.id AND je.kind = 'post')`;
const activeAt = (alias: string, day: string, src: string) => sql.raw(`(${alias}.status = 'active' OR ((${alias}.voided_at + interval '345 minutes')::date > '${day}'::date AND ${postedEntry(alias, src)}))`);
// a commission is open, paid or void: in force as at the end of day D unless voided on or before D
const commissionAt = (alias: string, day: string) => sql.raw(`(${alias}.status <> 'void' OR ((${alias}.voided_at + interval '345 minutes')::date > '${day}'::date AND ${postedEntry(alias, "hotel_commission")}))`);
const voidedOn = (alias: string, day: string) => sql.raw(`(${alias}.status = 'void' AND (${alias}.voided_at + interval '345 minutes')::date = '${day}'::date)`);

export const MONEY_ACCOUNT: Record<string, string> = { cash: "S1100", nabil_pos: "S1250", hbl_pos: "S1260", nabil_qr: "S1270", hbl_qr: "S1275" };
export const BANK_ACCOUNT: Record<string, string> = { nabil: "S1200", hbl: "S1210", cash: "S1100", third_party: "S2160" };
const moneyOf = (mode: string, bank: string | null) => mode === "bank_transfer" ? BANK_ACCOUNT[bank ?? ""] : MONEY_ACCOUNT[mode];
const OWED_CHANNEL = sql.raw(`(p.mode IN ('ota_collect','agency_credit') OR (p.mode = 'on_account' AND p.channel_id IS NOT NULL))`);
const REAL_MONEY = sql.raw(`(p.mode IS NULL OR p.mode NOT IN ('ota_collect','agency_credit','on_account'))`);

// ── test invoices ── (an empty go-live date: every app invoice is a test)
const testBefore = async (ex: Ex) => (await goLiveDate(ex)) ?? "9999-12-31";
// moving the go-live date turns the invoices between the two dates from test to real or back: refused once that would differ
// from what is posted (a posted day between them, or a confirmed opening when one of them is before the books' start)
export async function goLiveMoveError(ex: Ex, was: string | null, to: string | null): Promise<string | null> {
  const [lo, hi] = [was ?? "9999-12-31", to ?? "9999-12-31"].sort();
  const [p] = await rows(ex, sql`SELECT max(day)::text AS day FROM posting_days WHERE book = ${B} AND day >= ${lo} AND day < ${hi}`);
  if (p?.day) return `Sulimha's books are posted up to ${bsLabel(p.day)}: the go-live date cannot change which invoices of a posted day are tests. Choose a day after it.`;
  const [o] = await rows(ex, sql`SELECT start_date::text AS d FROM ledger_settings WHERE book = ${B} AND opening_status = 'confirmed' AND start_date > ${lo}`);
  return o ? `Sulimha's opening balances are confirmed with the invoices before ${bsLabel(o.d)} as they are: reopen the opening balances first, or choose a go-live date on or after that day.` : null;
}

// ── positions as at the end of a day ──
export type Position = { reservationId: number; customerId: number; R: number; I: number; CH: number; PS: number; A: number; s1300: number; s2360: number };
async function rawAt(ex: Ex, day: string, test: string, start: string) {
  const list = await rows(ex, sql`SELECT r.id, r.customer_id,
      COALESCE((SELECT SUM(CASE WHEN p.kind IN ('deposit','payment') THEN p.amount ELSE -p.amount END) FROM hotel_payments p
        WHERE p.reservation_id = r.id AND p.day <= ${day} AND ${activeAt("p", day, "hotel_payment")} AND ${REAL_MONEY}), 0) AS r_,
      COALESCE((SELECT SUM(p.amount) FROM hotel_payments p WHERE p.reservation_id = r.id AND p.day <= ${day} AND ${activeAt("p", day, "hotel_payment")}
        AND p.kind IN ('deposit','payment') AND ${OWED_CHANNEL}), 0) AS ch,
      COALESCE((SELECT SUM(i.total) FROM hotel_invoices i WHERE i.reservation_id = r.id AND i.invoice_date <= ${day} AND i.invoice_date >= ${test}), 0)
        - COALESCE((SELECT SUM(n.total) FROM hotel_credit_notes n JOIN hotel_invoices i ON i.id = n.invoice_id WHERE i.reservation_id = r.id AND n.note_date <= ${day} AND i.invoice_date >= ${test}), 0) AS i_,
      COALESCE((SELECT SUM(i.total) FROM hotel_invoices i WHERE i.reservation_id = r.id AND i.invoice_date <= ${day} AND i.invoice_date < ${test} AND i.invoice_date < ${start}), 0)
        - COALESCE((SELECT SUM(n.total) FROM hotel_credit_notes n JOIN hotel_invoices i ON i.id = n.invoice_id WHERE i.reservation_id = r.id AND n.note_date <= ${day} AND n.note_date < ${start} AND i.invoice_date < ${test} AND i.invoice_date < ${start}), 0) AS t_,
      COALESCE((SELECT SUM(l.booking_amount) FROM hotel_platform_settlement_lines l JOIN hotel_platform_settlements s ON s.id = l.settlement_id
        WHERE l.reservation_id = r.id AND s.channel_id IS NULL AND s.day <= ${day} AND ${activeAt("s", day, "hotel_settlement")}), 0) AS ps
    FROM hotel_reservations r WHERE EXISTS (SELECT 1 FROM hotel_payments p WHERE p.reservation_id = r.id) OR EXISTS (SELECT 1 FROM hotel_invoices i WHERE i.reservation_id = r.id)`);
  return list.map(x => ({ id: Number(x.id), customerId: x.customer_id as number, R: r2(num(x.r_)), I: r2(num(x.i_)), T: r2(num(x.t_)), CH: r2(num(x.ch)), PS: r2(num(x.ps)) }));
}
export async function positionsAt(ex: Ex, day: string): Promise<Position[]> {
  const test = await testBefore(ex), { startDate } = await bookState(ex), at = addDays(startDate, -1);
  const list = await rawAt(ex, day, test, startDate);
  // a stay billed and paid before the books' start is over: its test invoice counts only as far as money covered it by then,
  // so the opening shows neither a receivable from a test invoice nor its money as a deposit still held
  const before = day <= at ? list : await rawAt(ex, at, test, startDate);
  const covered = new Map(before.map(x => [x.id, r2(Math.min(Math.max(0, x.T), Math.max(0, x.R + x.CH + x.PS)))]));
  return list.map(x => {
    const { R, CH, PS } = x, I = r2(x.I + (covered.get(x.id) ?? 0));
    const A = r2(Math.min(Math.max(R, 0), Math.max(0, I - CH)));
    return { reservationId: x.id, customerId: x.customerId, R, I, CH, PS, A, s1300: r2(I - CH - A - PS), s2360: r2(R - A) };
  });
}
// what each platform still owes (S1310), by channel, as at a day
export async function channelOwedAt(ex: Ex, day: string): Promise<Map<number, number>> {
  const xs = await rows(ex, sql`SELECT ch, SUM(n) AS n FROM (
      SELECT p.channel_id AS ch, p.amount AS n FROM hotel_payments p WHERE p.day <= ${day} AND ${activeAt("p", day, "hotel_payment")} AND p.kind IN ('deposit','payment') AND ${OWED_CHANNEL}
      UNION ALL SELECT s.channel_id, -l.booking_amount FROM hotel_platform_settlement_lines l JOIN hotel_platform_settlements s ON s.id = l.settlement_id
        WHERE s.channel_id IS NOT NULL AND s.day <= ${day} AND ${activeAt("s", day, "hotel_settlement")}) t GROUP BY ch`);
  return new Map(xs.filter(x => Math.abs(num(x.n)) > 0.004).map(x => [Number(x.ch), r2(num(x.n))]));
}
// open commission billed by each platform (S2150), as at a day
export async function commissionOpenAt(ex: Ex, day: string): Promise<Map<number, number>> {
  const xs = await rows(ex, sql`SELECT k.channel_id AS ch, SUM(k.amount) AS n FROM hotel_commissions k
    WHERE k.mode = 'full_pay_bill_later' AND (k.created_at + interval '345 minutes')::date <= ${day} AND ${commissionAt("k", day)}
      AND NOT (k.paid_day IS NOT NULL AND k.paid_day <= ${day}) GROUP BY k.channel_id`);
  return new Map(xs.filter(x => Math.abs(num(x.n)) > 0.004).map(x => [Number(x.ch), r2(num(x.n))]));
}
// takings on each device not yet settled to the bank (S1250 ... S1275), as at a day
export async function devicesOpenAt(ex: Ex, day: string): Promise<Map<string, number>> {
  const test = await testBefore(ex); // a test counter sale's money is part of its entry, which never posts
  const xs = await rows(ex, sql`SELECT dev, SUM(n) AS n FROM (
      SELECT p.mode AS dev, CASE WHEN p.kind = 'refund' THEN -p.amount ELSE p.amount END AS n FROM hotel_payments p
        WHERE p.mode IN ('nabil_pos','hbl_pos','nabil_qr','hbl_qr') AND p.kind IN ('deposit','payment','refund') AND p.day <= ${day} AND ${activeAt("p", day, "hotel_payment")}
          AND NOT EXISTS (SELECT 1 FROM hotel_invoices i WHERE i.id = p.invoice_id AND i.invoice_date < ${test})
      UNION ALL SELECT d.device, -d.gross FROM hotel_device_settlements d WHERE d.received_day <= ${day} AND ${activeAt("d", day, "hotel_device_settlement")}
      -- slice 3: café bills paid on Sulimha's machines from the books' start (the bank batch holds them too; mirrored from LHC)
      UNION ALL SELECT CASE p.mode WHEN 'card_sulimha_nabil' THEN 'nabil_pos' ELSE 'hbl_pos' END, p.amount FROM order_payments p JOIN orders o ON o.id = p.order_id
        WHERE p.mode IN ('card_sulimha_nabil', 'card_sulimha_hbl') AND (o.payment_status = 'paid' OR (o.payment_status = 'cancelled' AND EXISTS (SELECT 1 FROM card_refunds c WHERE c.order_id = o.id AND c.kind = 'cancel'))) AND (o.paid_at + interval '345 minutes')::date BETWEEN (SELECT start_date FROM ledger_settings WHERE book = ${B}) AND ${day}
      UNION ALL SELECT CASE r.mode WHEN 'card_sulimha_nabil' THEN 'nabil_pos' ELSE 'hbl_pos' END, r.amount FROM customer_receipts r
        WHERE r.mode IN ('card_sulimha_nabil', 'card_sulimha_hbl') AND r.status = 'active' AND r.receipt_date BETWEEN (SELECT start_date FROM ledger_settings WHERE book = ${B}) AND ${day}
      -- G1: a refund made on Sulimha's machine nets its takings (a bill cancelled with a card refund still counts on its paid day)
      UNION ALL SELECT CASE c.mode WHEN 'card_sulimha_nabil' THEN 'nabil_pos' ELSE 'hbl_pos' END, -c.amount FROM card_refunds c
        WHERE c.mode IN ('card_sulimha_nabil', 'card_sulimha_hbl') AND c.method = 'machine' AND c.day BETWEEN (SELECT start_date FROM ledger_settings WHERE book = ${B}) AND ${day}) t GROUP BY dev`);
  return new Map(xs.filter(x => Math.abs(num(x.n)) > 0.004).map(x => [MONEY_ACCOUNT[x.dev], r2(num(x.n))]));
}

// ── settings and gates ──
export async function bookState(ex: Ex) {
  const s: any = await ledgerSettings(ex, B);
  return { startDate: s.startDate as string, lockAfterDays: s.lockAfterDays as number, openingStatus: s.openingStatus as string, openingEntryId: s.openingEntryId ?? null,
    chartApprovedBy: s.chartApprovedBy ?? null, chartApprovedAt: s.chartApprovedAt ?? null };
}

// ── the drafts of a day ──
type Line = { accountCode: string; debit?: number; credit?: number; customerId?: number | null; channelId?: number | null; supplierId?: number | null; memo?: string | null };
export type Draft = { action: "post"; voucherType: string; narration: string; sourceType: string; sourceId: number; sourceRef: string | null; lines: Line[] }
  | { action: "reverse"; entryId: number; entryNo: string; reason: string };
const dr = (accountCode: string, n: number, x: Partial<Line> = {}): Line => (n >= 0 ? { accountCode, debit: r2(n), ...x } : { accountCode, credit: r2(-n), ...x });
const cr = (accountCode: string, n: number, x: Partial<Line> = {}): Line => dr(accountCode, -n, x);
const clean = (ls: Line[]) => ls.filter(l => (l.debit ?? 0) > 0.004 || (l.credit ?? 0) > 0.004);

async function inForce(ex: Ex): Promise<Map<string, { id: number; entryNo: string }>> {
  const es = await rows(ex, sql`SELECT e.id, e.entry_no, e.source_type, e.source_id FROM journal_entries e
    WHERE e.book = ${B} AND e.kind = 'post' AND e.source_type IS NOT NULL AND NOT EXISTS (SELECT 1 FROM journal_entries r WHERE r.book = e.book AND r.reverses_entry_id = e.id)`);
  return new Map(es.map(e => [`${e.source_type}:${e.source_id}`, { id: e.id, entryNo: e.entry_no }]));
}

export async function draftsFor(ex: Ex, day: string): Promise<{ drafts: Draft[]; problems: { level: "fix" | "ack"; message: string }[] }> {
  const drafts: Draft[] = [], problems: { level: "fix" | "ack"; message: string }[] = [];
  const posted = await inForce(ex);
  const post = (d: Omit<Extract<Draft, { action: "post" }>, "action">) => { const lines = clean(d.lines); if (lines.length >= 2) drafts.push({ action: "post", ...d, lines }); };
  const undo = (type: string, id: number, why: string) => { const e = posted.get(`${type}:${id}`); if (e) drafts.push({ action: "reverse", entryId: e.id, entryNo: e.entryNo, reason: why }); };
  const s = await sulimha(ex);

  // money in and out, and the platform's share
  for (const p of await rows(ex, sql`SELECT p.*, r.customer_id FROM hotel_payments p JOIN hotel_reservations r ON r.id = p.reservation_id
      WHERE p.day = ${day} AND p.status <> 'void' ORDER BY p.id`)) {
    const ref = p.receipt_no ?? `payment #${p.id}`, amt = num(p.amount), cust = { customerId: p.customer_id };
    if (p.kind === "deposit" || p.kind === "payment") {
      if (["ota_collect", "agency_credit"].includes(p.mode) || (p.mode === "on_account" && p.channel_id)) {
        post({ voucherType: "SJV", narration: `Platform's share of booking #${p.reservation_id} (${p.mode.replace("_", " ")})`, sourceType: "hotel_payment", sourceId: p.id, sourceRef: ref,
          lines: [dr("S1310", amt, { channelId: p.channel_id }), cr("S1300", amt, cust)] });
      } else if (p.mode === "on_account") continue; // a guest's or company's balance stays on S1300 (the guest), settled later
      else {
        const acct = moneyOf(p.mode, p.bank);
        if (!acct) { problems.push({ level: "fix", message: `${ref}: no account for the mode ${p.mode}${p.bank ? ` (${p.bank})` : ""}.` }); continue; }
        post({ voucherType: "SRV", narration: `${p.kind === "deposit" ? "Deposit" : "Payment"}, booking #${p.reservation_id}`, sourceType: "hotel_payment", sourceId: p.id, sourceRef: ref,
          lines: [dr(acct, amt), cr("S2360", amt, cust)] });
      }
    } else if (p.kind === "refund") {
      const acct = moneyOf(p.mode, p.bank);
      if (!acct) { problems.push({ level: "fix", message: `${ref}: no account for the refund mode ${p.mode}.` }); continue; }
      post({ voucherType: "SPV", narration: `Refund, booking #${p.reservation_id}: ${p.reason ?? ""}`, sourceType: "hotel_payment", sourceId: p.id, sourceRef: ref,
        lines: [dr("S2360", amt, cust), cr(acct, amt)] });
    } else if (p.kind === "forfeit") {
      post({ voucherType: "SJV", narration: `Deposit kept, booking #${p.reservation_id}: ${p.reason ?? ""}`, sourceType: "hotel_payment", sourceId: p.id, sourceRef: ref,
        lines: [dr("S2360", amt, cust), cr("S4150", amt)] });
    }
  }
  for (const p of await rows(ex, sql`SELECT p.id FROM hotel_payments p WHERE ${voidedOn("p", day)} AND p.day < ${day}`)) undo("hotel_payment", p.id, "payment voided");

  // invoices and credit notes: never a test one (before the go-live date, or while it is empty); the review names those left out
  const test = await testBefore(ex);
  const tests = await rows(ex, sql`SELECT invoice_no AS no FROM hotel_invoices WHERE invoice_date = ${day} AND invoice_date < ${test}
    UNION ALL SELECT n.note_no FROM hotel_credit_notes n JOIN hotel_invoices i ON i.id = n.invoice_id WHERE n.note_date = ${day} AND i.invoice_date < ${test} ORDER BY 1`);
  if (tests.length) problems.push({ level: "ack", message: `Not posted, test documents (${test === "9999-12-31" ? "Sulimha's go-live date is not set" : `issued before the go-live date ${test}, or a credit note on one`}): ${tests.map(t => t.no).join(", ")}. The paper invoices are not posted by the app.` });
  for (const i of await rows(ex, sql`SELECT i.*, r.customer_id FROM hotel_invoices i JOIN hotel_reservations r ON r.id = i.reservation_id WHERE i.invoice_date = ${day} AND i.invoice_date >= ${test} ORDER BY i.id`)) {
    const ls = await rows(ex, sql`SELECT kind, net, vat, amount FROM hotel_invoice_lines WHERE invoice_id = ${i.id}`);
    const nights = r2(ls.filter(l => l.kind === "night").reduce((t, l) => t + num(l.net), 0));
    const charges = r2(ls.filter(l => l.kind !== "night" && num(l.net) > 0).reduce((t, l) => t + num(l.net), 0));
    const discounts = r2(-ls.filter(l => l.kind !== "night" && num(l.net) < 0).reduce((t, l) => t + num(l.net), 0));
    post({ voucherType: "SSJ", narration: `${i.kind === "tax_invoice" ? "Tax invoice" : "Invoice"} ${i.invoice_no}, booking #${i.reservation_id}`, sourceType: "hotel_invoice", sourceId: i.id, sourceRef: i.invoice_no,
      lines: [dr("S1300", num(i.total), { customerId: i.customer_id }), cr("S4000", nights), cr("S4100", charges), dr("S4950", discounts), cr("S2200", num(i.vat))] });
  }
  for (const n of await rows(ex, sql`SELECT n.*, r.customer_id, i.invoice_no FROM hotel_credit_notes n JOIN hotel_invoices i ON i.id = n.invoice_id JOIN hotel_reservations r ON r.id = i.reservation_id
      WHERE n.note_date = ${day} AND i.invoice_date >= ${test} ORDER BY n.id`)) {
    post({ voucherType: "SCN", narration: `Credit note ${n.note_no} against ${n.invoice_no}: ${n.reason}`, sourceType: "hotel_credit_note", sourceId: n.id, sourceRef: n.note_no,
      lines: [dr("S4900", num(n.net)), dr("S2200", num(n.vat)), cr("S1300", num(n.total), { customerId: n.customer_id })] });
  }

  // counter sales (owner, 2026-12-11; migration 051): no booking, paid in full at the sale, so one entry straight to the money
  // (cash box, card machine or QR) against other hotel income (S4100) and VAT (S2200); its credit note refunds at once
  for (const i of await rows(ex, sql`SELECT i.* FROM hotel_invoices i WHERE i.reservation_id IS NULL AND i.invoice_date = ${day} AND i.invoice_date >= ${test} ORDER BY i.id`)) {
    const ps = await rows(ex, sql`SELECT mode, bank, amount FROM hotel_payments WHERE invoice_id = ${i.id} AND kind = 'payment' AND status = 'active' ORDER BY id`);
    post({ voucherType: "SSJ", narration: `Counter sale ${i.invoice_no} (${i.buyer_name})`, sourceType: "hotel_invoice", sourceId: i.id, sourceRef: i.invoice_no,
      lines: [...ps.map(p => dr(moneyOf(p.mode, p.bank), num(p.amount))), cr("S4100", num(i.net)), cr("S2200", num(i.vat))] });
  }
  for (const n of await rows(ex, sql`SELECT n.*, i.invoice_no, p.mode, p.bank FROM hotel_credit_notes n JOIN hotel_invoices i ON i.id = n.invoice_id
      LEFT JOIN hotel_payments p ON p.invoice_id = n.invoice_id AND p.kind = 'refund' AND p.reference = n.note_no
      WHERE i.reservation_id IS NULL AND n.note_date = ${day} AND i.invoice_date >= ${test} ORDER BY n.id`)) {
    const acct = n.mode ? moneyOf(n.mode, n.bank) : undefined;
    if (!acct) { problems.push({ level: "fix", message: `${n.note_no}: the counter sale's refund is missing.` }); continue; }
    post({ voucherType: "SCN", narration: `Credit note ${n.note_no} against counter sale ${n.invoice_no}: ${n.reason}`, sourceType: "hotel_credit_note", sourceId: n.id, sourceRef: n.note_no,
      lines: [dr("S4900", num(n.net)), dr("S2200", num(n.vat)), cr(acct, num(n.total))] });
  }

  // platform settlements (044, 045): the bank gets what was received; the platform's receivable falls by the bookings covered
  for (const st of await rows(ex, sql`SELECT s.* FROM hotel_platform_settlements s WHERE s.day = ${day} AND s.status <> 'void' ORDER BY s.id`)) {
    const ls = await rows(ex, sql`SELECT l.*, r.customer_id FROM hotel_platform_settlement_lines l JOIN hotel_reservations r ON r.id = l.reservation_id WHERE l.settlement_id = ${st.id}`);
    const commission = r2(ls.reduce((t, l) => t + num(l.commission_deducted), 0));
    const covered = ls.map(l => st.channel_id ? cr("S1310", num(l.booking_amount), { channelId: st.channel_id }) : cr("S1300", num(l.booking_amount), { customerId: l.customer_id }));
    post({ voucherType: "SRV", narration: `Settlement ${st.settlement_no ?? `#${st.id}`}${st.currency === "USD" ? ` (US$ ${num(st.usd_amount)} at ${num(st.usd_rate)})` : ""}`, sourceType: "hotel_settlement", sourceId: st.id, sourceRef: st.settlement_no,
      lines: [dr(BANK_ACCOUNT[st.bank], num(st.amount_received)), dr("S6900", commission), cr("S7200", num(st.fx_difference)), ...covered] });
  }
  for (const st of await rows(ex, sql`SELECT s.id FROM hotel_platform_settlements s WHERE ${voidedOn("s", day)} AND s.day < ${day}`)) undo("hotel_settlement", st.id, "settlement voided");

  // commission billed separately (recorded on its day) and its payment
  for (const k of await rows(ex, sql`SELECT k.* FROM hotel_commissions k WHERE k.mode = 'full_pay_bill_later' AND (k.created_at + interval '345 minutes')::date = ${day}::date AND k.status <> 'void' ORDER BY k.id`)) {
    post({ voucherType: "SJV", narration: `Commission billed, booking #${k.reservation_id} (${k.month})`, sourceType: "hotel_commission", sourceId: k.id, sourceRef: null,
      lines: [dr("S6900", num(k.amount)), cr("S2150", num(k.amount), { channelId: k.channel_id })] });
  }
  for (const k of await rows(ex, sql`SELECT k.* FROM hotel_commissions k WHERE k.mode = 'full_pay_bill_later' AND k.paid_day = ${day} AND k.status <> 'void' ORDER BY k.id`)) {
    const paid = num(k.paid_npr ?? k.amount);
    post({ voucherType: "SPV", narration: `Commission paid ${k.payment_no ?? ""}, booking #${k.reservation_id}${k.paid_currency === "USD" ? ` (US$ ${num(k.paid_usd_amount)} at ${num(k.paid_usd_rate)})` : ""}`, sourceType: "hotel_commission_payment", sourceId: k.id, sourceRef: k.payment_no,
      lines: [dr("S2150", num(k.amount), { channelId: k.channel_id }), dr("S7200", num(k.paid_fx_difference)), cr(BANK_ACCOUNT[k.paid_bank], paid)] });
  }
  for (const k of await rows(ex, sql`SELECT k.id FROM hotel_commissions k WHERE ${voidedOn("k", day)}`)) { undo("hotel_commission", k.id, "commission voided"); undo("hotel_commission_payment", k.id, "commission voided"); }

  // device settlements and the cash box count
  for (const d of await rows(ex, sql`SELECT d.* FROM hotel_device_settlements d WHERE d.received_day = ${day} AND d.status <> 'void' ORDER BY d.id`)) {
    post({ voucherType: "SCT", narration: `${d.device.replace("_", " ").toUpperCase()} takings of ${d.sales_day} settled`, sourceType: "hotel_device_settlement", sourceId: d.id, sourceRef: d.settlement_no ?? d.reference,
      lines: [dr(BANK_ACCOUNT[d.bank], num(d.net_received)), dr("S7000", num(d.fee)), cr(MONEY_ACCOUNT[d.device], num(d.gross))] });
  }
  for (const d of await rows(ex, sql`SELECT d.id FROM hotel_device_settlements d WHERE ${voidedOn("d", day)} AND d.received_day < ${day}`)) undo("hotel_device_settlement", d.id, "device settlement voided");
  for (const c of await rows(ex, sql`SELECT c.* FROM hotel_cash_counts c WHERE c.day = ${day} AND c.status <> 'void'`)) {
    post({ voucherType: "SJV", narration: `Cash box count: ${num(c.difference) < 0 ? "short" : "over"} Rs. ${Math.abs(num(c.difference)).toFixed(2)}`, sourceType: "hotel_cash_count", sourceId: c.id, sourceRef: null,
      lines: [dr("S1100", num(c.difference)), cr("S7050", num(c.difference))] });
  }
  for (const c of await rows(ex, sql`SELECT c.id FROM hotel_cash_counts c WHERE ${voidedOn("c", day)} AND c.day < ${day}`)) undo("hotel_cash_count", c.id, "cash count voided");

  // deposits applied to invoices: the day's change of A per booking, one entry for the day
  const [now, before] = [await positionsAt(ex, day), new Map((await positionsAt(ex, addDays(day, -1))).map(p => [p.reservationId, p]))];
  const applied: Line[] = [];
  for (const p of now) {
    const d = r2(p.A - (before.get(p.reservationId)?.A ?? 0));
    if (Math.abs(d) > 0.004) applied.push(dr("S2360", d, { customerId: p.customerId }), cr("S1300", d, { customerId: p.customerId }));
  }
  post({ voucherType: "SJV", narration: `Deposits applied to invoices on ${day}`, sourceType: "hotel_applied", sourceId: dayKey(day), sourceRef: null, lines: applied });

  // month-end accrual of nights slept, not invoiced (A2 = yes, BS months), reversed on the 1st
  const { year, month } = bsYearMonthOf(day);
  const range = bsMonthRange(year, month);
  if (range.fromDay === day) undo("hotel_accrual", dayKey(addDays(day, -1)), "month-end accrual reversed on the 1st");
  if (range.toDay === day) {
    const fx = await storedRate(day, "USD", ex);
    const vatOn = vatOnDay(s, day);
    // nights slept up to D that no invoice dated on or before D covers (as at D: posting may run days later)
    const open = await rows(ex, sql`SELECT n.rate, COALESCE(n.currency, r.currency) AS currency, COALESCE(n.includes_vat, true) AS includes_vat
      FROM hotel_room_nights n JOIN hotel_reservations r ON r.id = n.reservation_id
      WHERE n.kind = 'reservation' AND n.night <= ${day} AND n.rate IS NOT NULL AND r.status IN ('checked_in','checked_out')
        AND NOT EXISTS (SELECT 1 FROM hotel_invoice_lines l JOIN hotel_invoices i ON i.id = l.invoice_id WHERE i.reservation_id = n.reservation_id AND l.night = n.night AND i.invoice_date <= ${day})`);
    let total = 0;
    for (const n of open) {
      const npr = n.currency === "USD" ? (fx ? num(n.rate) * Number(fx.sell) : 0) : num(n.rate);
      total += vatOn && n.includes_vat ? npr * 100 / 113 : npr;
    }
    post({ voucherType: "SJV", narration: `Nights slept to ${day} (${range.label}), not invoiced yet: accrued`, sourceType: "hotel_accrual", sourceId: dayKey(day), sourceRef: null,
      lines: [dr("S1320", r2(total)), cr("S4000", r2(total))] });
  }
  // slice 3: the mirror of LHC's entries on what Sulimha owes LHC (lib/sulimhaMirror.ts)
  const st = await bookState(ex);
  const mm = await mirrorsFor(ex, st.startDate, day);
  for (const d of mm.drafts) post(d);
  problems.push(...mm.problems);
  return { drafts, problems };
}

// ── the checks (docs/specs/sulimha-chart.md section 3): the book against the documents, at the end of a day ──
export async function checksAt(ex: Ex, day: string) {
  const bal = await rows(ex, sql`SELECT jl.account_code AS code, jl.customer_id AS cust, jl.channel_id AS ch, SUM(jl.debit - jl.credit) AS n
    FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id WHERE je.book = ${B} AND je.entry_date <= ${day} GROUP BY 1, 2, 3`);
  const sumOf = (code: string, f: (x: any) => boolean = () => true) => r2(bal.filter(x => x.code === code && f(x)).reduce((t, x) => t + num(x.n), 0));
  const pos = await positionsAt(ex, day);
  const checks: { code: string; label: string; ledger: number; operational: number; agrees: boolean; differ?: string[] }[] = [];
  const add = (code: string, label: string, ledger: number, operational: number, differ: string[] = []) => checks.push({ code, label, ledger, operational, agrees: Math.abs(ledger - operational) < 0.005 && !differ.length, ...(differ.length ? { differ } : {}) });
  // S1300 by guest
  const byGuest = new Map<number, number>();
  for (const p of pos) byGuest.set(p.customerId, r2((byGuest.get(p.customerId) ?? 0) + p.s1300));
  const ledgerGuest = new Map<number, number>();
  for (const x of bal.filter(x => x.code === "S1300")) ledgerGuest.set(Number(x.cust), r2((ledgerGuest.get(Number(x.cust)) ?? 0) + num(x.n)));
  const guestDiff = [...new Set([...byGuest.keys(), ...ledgerGuest.keys()])].filter(c => Math.abs((byGuest.get(c) ?? 0) - (ledgerGuest.get(c) ?? 0)) > 0.004).map(c => `guest #${c}: book ${ledgerGuest.get(c) ?? 0}, documents ${byGuest.get(c) ?? 0}`);
  add("S1300", "Guests receivable = the guests' sub-ledger", sumOf("S1300"), r2([...byGuest.values()].reduce((t, n) => t + n, 0)), guestDiff);
  // S1310 by channel; S2150 by channel
  for (const [code, label, ops, sign] of [["S1310", "OTA and agency receivable = what each platform owes", await channelOwedAt(ex, day), 1], ["S2150", "Commission payable = the open commission lines", await commissionOpenAt(ex, day), -1]] as const) {
    const led = new Map<number, number>();
    for (const x of bal.filter(x => x.code === code)) led.set(Number(x.ch), r2((led.get(Number(x.ch)) ?? 0) + sign * num(x.n)));
    const diff = [...new Set([...ops.keys(), ...led.keys()])].filter(c => Math.abs((ops.get(c) ?? 0) - (led.get(c) ?? 0)) > 0.004).map(c => `channel #${c}: book ${led.get(c) ?? 0}, documents ${ops.get(c) ?? 0}`);
    add(code, label, sign * sumOf(code), r2([...ops.values()].reduce((t, n) => t + n, 0)), diff);
  }
  // S2360 = deposits held
  add("S2360", "Advance deposits = the deposits held", -sumOf("S2360"), r2(pos.reduce((t, p) => t + p.s2360, 0)));
  // devices
  const dev = await devicesOpenAt(ex, day);
  for (const code of ["S1250", "S1260", "S1270", "S1275"]) add(code, `${code} = the device's takings not settled yet`, sumOf(code), dev.get(code) ?? 0);
  // S1100 = the cash box count of the day (when counted)
  const [cc] = await rows(ex, sql`SELECT c.counted FROM hotel_cash_counts c WHERE c.day = ${day} AND ${activeAt("c", day, "hotel_cash_count")}`);
  if (cc) add("S1100", "Cash - front desk = the cash box count", sumOf("S1100"), r2(num(cc.counted)));
  // slice 3: what Sulimha owes LHC in its own book (S2400 + S2410) against LHC's receivable from Sulimha (1300 + 1280), as
  // posted: the only LHC figure Sulimha's screens show, never added to anything
  add("S2400+S2410", "Payable to LHC (S2400 + S2410) = LHC's receivable from Sulimha (its 1300 and 1280, as posted)", r2(-(sumOf("S2400") + sumOf("S2410"))), await lhcReceivableAt(ex, day));
  return checks;
}

// ── a day: review and post ──
export async function reviewDay(ex: Ex, day: string, today: string) {
  const st = await bookState(ex);
  const blockers: string[] = [];
  if (!st.chartApprovedBy) blockers.push("The accountant has not approved Sulimha's chart of accounts yet (Hotel > Accounts > Chart).");
  if (st.openingStatus !== "confirmed") blockers.push(`The opening balances (as at ${addDays(st.startDate, -1)}) are not confirmed yet.`);
  if (day < st.startDate) blockers.push(`Sulimha's books start on ${st.startDate} (${bsLabel(st.startDate)}). Nothing before it posts.`);
  if (day >= today) blockers.push("Only a day that has ended can be posted.");
  const [done] = await rows(ex, sql`SELECT day FROM posting_days WHERE book = ${B} AND day = ${day}`);
  if (done) blockers.push("This day is already posted.");
  if (day > st.startDate) {
    const [prev] = await rows(ex, sql`SELECT day FROM posting_days WHERE book = ${B} AND day = ${addDays(day, -1)}`);
    if (!prev) blockers.push(`Days post in date order: post ${addDays(day, -1)} first.`);
  }
  if ((await lockStatusOf(day, ex, B)).locked) blockers.push("This day is locked.");
  // slice 3: the day mirrors LHC's entries of the day, so LHC posts it first (once LHC's ledger is live)
  if (day >= st.startDate && await lhcLive(ex) && !(await lhcPosted(ex, day))) blockers.push(`LHC has not posted ${day} yet: Sulimha's day mirrors LHC's breakfasts, café card money and Sulimha's payments of that day. Post LHC's day first.`);
  const { drafts, problems } = blockers.length ? { drafts: [], problems: [] } : await draftsFor(ex, day);
  return { day, dayBs: bsLabel(day), startDate: st.startDate, blockers, problems, drafts, canPost: !blockers.length && !problems.some(p => p.level === "fix") };
}

export async function postDay(tx: Ex, day: string, today: string, user: string) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('sulimha-posting'))`); // one posting at a time
  const r = await reviewDay(tx, day, today);
  if (!r.canPost) throw new LedgerError(400, [...r.blockers, ...r.problems.filter(p => p.level === "fix").map(p => p.message)].join(" ") || "This day cannot be posted.");
  await tx.execute(sql`INSERT INTO posting_days (book, day, status, entries, posted_by) VALUES (${B}, ${day}, 'posted', ${r.drafts.length}, ${user})`);
  for (const d of r.drafts) {
    if (d.action === "reverse") await reverseEntry(tx, d.entryId, day, d.reason, user, B);
    else await postEntry(tx, { book: B, entryDate: day, voucherType: d.voucherType, narration: d.narration, kind: "post", sourceType: d.sourceType, sourceId: d.sourceId, sourceRef: d.sourceRef, lines: d.lines, user });
  }
  return { day, entries: r.drafts.length, checks: await checksAt(tx, day) };
}

export async function listDays(ex: Ex, today: string) {
  const st = await bookState(ex);
  const posted = new Map((await rows(ex, sql`SELECT day::text AS day, entries, posted_by FROM posting_days WHERE book = ${B}`)).map(p => [p.day, p]));
  const days: { day: string; dayBs: string; posted: boolean; entries: number; postedBy: string | null }[] = [];
  for (let d = st.startDate; d < today && days.length < 400; d = addDays(d, 1)) { const p = posted.get(d); days.push({ day: d, dayBs: bsLabel(d), posted: !!p, entries: p?.entries ?? 0, postedBy: p?.posted_by ?? null }); }
  return { ...st, days: days.reverse() };
}

// ── the opening balances as at the day before the start, filled from the same figures ──
export async function fillOpening(tx: Ex, user: string) {
  const st = await bookState(tx);
  if (st.openingStatus === "confirmed") throw new LedgerError(400, "Sulimha's opening balances are confirmed already.");
  const at = addDays(st.startDate, -1);
  const lines: { accountCode: string; customerId?: number; channelId?: number; debit: number; credit: number; memo: string }[] = [];
  const side = (code: string, n: number, x: any, memo: string) => { if (Math.abs(n) > 0.004) lines.push({ accountCode: code, ...x, debit: n > 0 ? r2(n) : 0, credit: n < 0 ? r2(-n) : 0, memo }); };
  const byGuest = new Map<number, { s1300: number; s2360: number }>();
  for (const p of await positionsAt(tx, at)) { const g = byGuest.get(p.customerId) ?? { s1300: 0, s2360: 0 }; g.s1300 += p.s1300; g.s2360 += p.s2360; byGuest.set(p.customerId, g); }
  for (const [c, g] of byGuest) { side("S1300", g.s1300, { customerId: c }, "guest's unpaid balance"); side("S2360", -g.s2360, { customerId: c }, "deposit held"); }
  for (const [ch, n] of await channelOwedAt(tx, at)) side("S1310", n, { channelId: ch }, "owed by the platform");
  for (const [ch, n] of await commissionOpenAt(tx, at)) side("S2150", -n, { channelId: ch }, "commission billed, not paid");
  for (const [code, n] of await devicesOpenAt(tx, at)) side(code, n, {}, "device takings not settled");
  // slice 3: what Sulimha owes LHC at the start, from LHC's ledger as posted to the day before (confirm waits for that day)
  const lhc = await lhcSplitAt(tx, at);
  side("S2400", -lhc.s2400, {}, `payable to LHC: LHC's 1300 for Sulimha as posted to ${at}`);
  side("S2410", -lhc.s2410, {}, `café card money collected for LHC: LHC's 1280 as posted to ${at}`);
  await tx.execute(sql`DELETE FROM opening_balance_lines WHERE book = ${B} AND source = 'system'`);
  for (const l of lines) await tx.execute(sql`INSERT INTO opening_balance_lines (book, account_code, customer_id, channel_id, debit, credit, source, memo, updated_by)
    VALUES (${B}, ${l.accountCode}, ${l.customerId ?? null}, ${l.channelId ?? null}, ${l.debit}, ${l.credit}, 'system', ${l.memo}, ${user})`);
  await tx.execute(sql`INSERT INTO opening_balance_log (book, action, details, changed_by) VALUES (${B}, 'fill', ${`${lines.length} line(s) from the hotel's records as at ${at}`}, ${user})`);
  return openingDraft(tx);
}
export async function openingDraft(ex: Ex) {
  const st = await bookState(ex);
  const ls = await rows(ex, sql`SELECT o.*, a.name AS account_name, c.name AS customer_name, ch.name AS channel_name FROM opening_balance_lines o
    LEFT JOIN accounts a ON a.code = o.account_code AND a.book = o.book LEFT JOIN loyalty_customers c ON c.id = o.customer_id LEFT JOIN hotel_channels ch ON ch.id = o.channel_id
    WHERE o.book = ${B} ORDER BY o.account_code, o.id`);
  const lines = ls.map(l => ({ id: l.id, accountCode: l.account_code, accountName: l.account_name, customerId: l.customer_id, customerName: l.customer_name, channelId: l.channel_id, channelName: l.channel_name,
    debit: num(l.debit), credit: num(l.credit), source: l.source, memo: l.memo }));
  const d = r2(lines.reduce((t, l) => t + l.debit, 0)), c = r2(lines.reduce((t, l) => t + l.credit, 0));
  return { status: st.openingStatus, asAt: addDays(st.startDate, -1), startDate: st.startDate, lines, totalDebit: d, totalCredit: c, balancer: r2(d - c) };
}
export async function addOpeningLine(tx: Ex, b: any, user: string) {
  const st = await bookState(tx);
  if (st.openingStatus === "confirmed") throw new LedgerError(400, "Sulimha's opening balances are confirmed already.");
  const code = String(b?.accountCode ?? "");
  const [a] = await rows(tx, sql`SELECT code, is_postable FROM accounts WHERE book = ${B} AND code = ${code} AND active`);
  if (!a?.is_postable) throw new LedgerError(400, "Choose an active Sulimha account that can be posted to.");
  const debit = r2(num(b?.debit)), credit = r2(num(b?.credit));
  if ((debit > 0) === (credit > 0)) throw new LedgerError(400, "Enter a debit or a credit.");
  await tx.execute(sql`INSERT INTO opening_balance_lines (book, account_code, debit, credit, source, memo, updated_by) VALUES (${B}, ${code}, ${debit}, ${credit}, 'typed', ${String(b?.memo ?? "").slice(0, 200) || null}, ${user})`);
  await tx.execute(sql`INSERT INTO opening_balance_log (book, action, details, changed_by) VALUES (${B}, 'add', ${`${code} Dr ${debit} Cr ${credit}`}, ${user})`);
  return openingDraft(tx);
}
export async function removeOpeningLine(tx: Ex, id: number, user: string) {
  const st = await bookState(tx);
  if (st.openingStatus === "confirmed") throw new LedgerError(400, "Sulimha's opening balances are confirmed already.");
  const [l] = await rows(tx, sql`SELECT * FROM opening_balance_lines WHERE book = ${B} AND id = ${id}`);
  if (!l) throw new LedgerError(404, "Line not found.");
  await tx.execute(sql`DELETE FROM opening_balance_lines WHERE book = ${B} AND id = ${id}`);
  await tx.execute(sql`INSERT INTO opening_balance_log (book, action, details, changed_by) VALUES (${B}, 'remove', ${`${l.account_code} Dr ${l.debit} Cr ${l.credit}`}, ${user})`);
  return openingDraft(tx);
}
export async function confirmOpening(tx: Ex, user: string) {
  const st = await bookState(tx);
  if (!st.chartApprovedBy) throw new LedgerError(400, "The accountant approves Sulimha's chart of accounts first.");
  if (st.openingStatus === "confirmed") throw new LedgerError(400, "Sulimha's opening balances are confirmed already.");
  // slice 3: S2400 and S2410 come from LHC's ledger as at the day before the start; LHC must have posted that day
  const at = addDays(st.startDate, -1);
  if (await lhcLive(tx) && !(await lhcPosted(tx, at))) throw new LedgerError(400, `LHC has not posted ${at} yet: what Sulimha owes LHC at the start (S2400, S2410) comes from LHC's ledger as at that day. Post LHC's day, fill again, then confirm.`);
  const dft = await openingDraft(tx);
  const lines: Line[] = dft.lines.map(l => ({ accountCode: l.accountCode, debit: l.debit, credit: l.credit, customerId: l.customerId, channelId: l.channelId, memo: l.memo }));
  if (Math.abs(dft.balancer) > 0.004) lines.push(dr("S3050", -dft.balancer, { memo: "opening balance equity" }));
  if (lines.length < 2) lines.push(dr("S3050", 0.01), cr("S3050", 0.01)); // shortcut: an all-zero opening still needs an entry; two cancelling lines
  const e = await postEntry(tx, { book: B, entryDate: st.startDate, voucherType: "SOPEN", narration: `Sulimha's opening balances as at ${dft.asAt}`, kind: "opening", sourceType: "opening", sourceId: 2, lines, user });
  await tx.execute(sql`UPDATE ledger_settings SET opening_status = 'confirmed', opening_entry_id = ${e.id}, opening_confirmed_by = ${user}, opening_confirmed_at = now(), updated_by = ${user}, updated_at = now() WHERE book = ${B}`);
  await tx.execute(sql`INSERT INTO opening_balance_log (book, action, details, changed_by) VALUES (${B}, 'confirm', ${e.entryNo}, ${user})`);
  return { ...(await openingDraft(tx)), entryNo: e.entryNo };
}

// ── Sulimha's own statements: the sulimha book only (book filter on accounts and entries alike) ──
export async function sulimhaTrialBalance(ex: Ex, from: string, to: string) {
  return trialBalancePeriod(from, to, { book: B, hideZero: true });
}
export async function sulimhaStatements(ex: Ex, from: string, to: string) {
  // read from the book's entries outwards: the book filter is the only thing that keeps LHC's lines out (a test removes it)
  const r = await rows(ex, sql`SELECT a.code, a.name, a.type, a.sort_order,
      COALESCE(SUM(CASE WHEN je.entry_date BETWEEN ${from} AND ${to} THEN jl.debit - jl.credit ELSE 0 END), 0) AS period,
      COALESCE(SUM(jl.debit - jl.credit), 0) AS closing
    FROM journal_entries je JOIN journal_lines jl ON jl.entry_id = je.id JOIN accounts a ON a.code = jl.account_code
    WHERE je.book = ${B} AND je.entry_date <= ${to}
    GROUP BY a.code, a.name, a.type, a.sort_order ORDER BY a.sort_order, a.code`);
  const acc = r.map(x => ({ code: x.code, name: x.name, type: x.type, period: r2(num(x.period)), closing: r2(num(x.closing)) }));
  const lines = (type: string, f: (x: any) => number) => acc.filter(a => a.type === type).map(a => ({ code: a.code, name: a.name, amount: f(a) })).filter(l => Math.abs(l.amount) > 0.004);
  const income = lines("income", a => r2(-a.period)), expenses = lines("expense", a => a.period);
  const totalIncome = r2(income.reduce((t, l) => t + l.amount, 0)), totalExpenses = r2(expenses.reduce((t, l) => t + l.amount, 0));
  const assets = lines("asset", a => a.closing), liabilities = lines("liability", a => r2(-a.closing)), equity = lines("equity", a => r2(-a.closing));
  const profitToDate = r2(-acc.filter(a => a.type === "income" || a.type === "expense").reduce((t, a) => t + a.closing, 0));
  const totalAssets = r2(assets.reduce((t, l) => t + l.amount, 0));
  const totalLE = r2(liabilities.reduce((t, l) => t + l.amount, 0) + equity.reduce((t, l) => t + l.amount, 0) + profitToDate);
  return {
    profitLoss: { from, to, income, expenses, totalIncome, totalExpenses, netProfit: r2(totalIncome - totalExpenses) },
    balanceSheet: { at: to, assets, liabilities, equity, profitToDate, totalAssets, totalLiabilitiesEquity: totalLE, balanced: Math.abs(totalAssets - totalLE) < 0.005 },
  };
}
export const sulimhaTbAt = (ex: Ex, to: string) => trialBalance(ex, to, undefined, B);

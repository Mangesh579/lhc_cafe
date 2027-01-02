// H2b slice 3 (owner, 2026-12-07; docs/specs/step10-hotel.md 5.2; migration 048): Sulimha's book mirrors LHC's posted entries
// that move what Sulimha owes LHC: LHC's 1300 for the Sulimha Durbar customer (breakfasts, café charges moved to Sulimha,
// credit notes, Sulimha's payments) and 1280 (café bills paid on Sulimha's machines, and Sulimha's transfers of that money).
// Each LHC entry gets one Sulimha entry, keyed to it (source_type 'lhc_entry', source_id = the LHC entry), dated the Sulimha
// day it is posted (LHC's own day, as a Sulimha day waits for LHC's). A reversal in LHC is mirrored the same way.
//   LHC 1300 (Sulimha) Dr, an invoice      Sulimha: Dr S5100 (breakfast) or S5110 (other café charges) / Cr S2400
//   LHC 1300 (Sulimha) Cr, a credit note   the reverse
//   LHC 1300 (Sulimha) Cr, Sulimha's receipt   Dr S2400 / Cr the account that paid (customer_receipts.sulimha_account), Cr S2250 its TDS
//   LHC 1280 Dr, café takings on Sulimha's machines   Dr S1250 / S1260 (the machine) / Cr S2410
//   LHC 1280 Cr, Sulimha's transfer        Dr S2410 / Cr the bank that sent it (settlements.sulimha_account, else the machine's own), Cr S7000 the fee
// An LHC entry that cannot be mirrored (an accountant's JV, an opening) is a lasting warning on Sulimha's Days screen until a
// Sulimha journal linked to it is posted. The only LHC figure Sulimha's screens show is the receivable from Sulimha (the check).
// shortcut: the breakfast's VAT (once LHC is VAT registered) goes to S5100 with it; Sulimha's input VAT comes with its own VAT work.
import { sql } from "drizzle-orm";
import { LHC, SULIMHA } from "./books";
import { postEntry, LedgerError } from "./ledger";
import { lockStatusOf } from "./periodLock";
import { methodWhen } from "./paymentMethodChange";

type Ex = any;
const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => (v == null ? 0 : Number(v));
async function rows(ex: Ex, q: any): Promise<any[]> { const r = await ex.execute(q); return ((r as any).rows ?? r) as any[]; }
type Line = { accountCode: string; debit?: number; credit?: number; customerId?: number | null; memo?: string | null };
const dr = (accountCode: string, n: number, x: Partial<Line> = {}): Line => (n >= 0 ? { accountCode, debit: r2(n), ...x } : { accountCode, credit: r2(-n), ...x });
const cr = (accountCode: string, n: number, x: Partial<Line> = {}): Line => dr(accountCode, -n, x);
const MACHINE_DEVICE: Record<string, string> = { card_sulimha_nabil: "S1250", card_sulimha_hbl: "S1260" };
const MACHINE_BANK: Record<string, string> = { sulimha_nabil_pos: "S1200", sulimha_hbl_pos: "S1210" };

export async function sulimhaCustomerId(ex: Ex): Promise<number | null> {
  const [h] = await rows(ex, sql`SELECT sulimha_customer_id FROM hotel_settings WHERE id = 1`);
  return h?.sulimha_customer_id ?? null;
}
// LHC's ledger is live once its opening is confirmed: from then a Sulimha day waits for LHC's day
export async function lhcLive(ex: Ex): Promise<boolean> {
  const [s] = await rows(ex, sql`SELECT opening_status FROM ledger_settings WHERE book = ${LHC}`);
  return s?.opening_status === "confirmed";
}
export async function lhcPosted(ex: Ex, day: string): Promise<boolean> {
  const [p] = await rows(ex, sql`SELECT 1 AS x FROM posting_days WHERE book = ${LHC} AND day = ${day}`);
  return !!p;
}
// what LHC's ledger says Sulimha owes it, as posted to the end of a day: 1300 for Sulimha plus 1280
export async function lhcReceivableAt(ex: Ex, day: string): Promise<number> {
  const sul = await sulimhaCustomerId(ex);
  const [r] = await rows(ex, sql`SELECT COALESCE(SUM(jl.debit - jl.credit), 0) AS n FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id
    WHERE je.book = ${LHC} AND je.entry_date <= ${day} AND ((jl.account_code = '1300' AND jl.customer_id = ${sul ?? -1}) OR jl.account_code = '1280')`);
  return r2(num(r?.n));
}
export async function lhcSplitAt(ex: Ex, day: string): Promise<{ s2400: number; s2410: number }> {
  const sul = await sulimhaCustomerId(ex);
  const [r] = await rows(ex, sql`SELECT COALESCE(SUM(CASE WHEN jl.account_code = '1300' THEN jl.debit - jl.credit END), 0) AS a, COALESCE(SUM(CASE WHEN jl.account_code = '1280' THEN jl.debit - jl.credit END), 0) AS b
    FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id
    WHERE je.book = ${LHC} AND je.entry_date <= ${day} AND ((jl.account_code = '1300' AND jl.customer_id = ${sul ?? -1}) OR jl.account_code = '1280')`);
  return { s2400: r2(num(r?.a)), s2410: r2(num(r?.b)) };
}

// LHC entries dated from the start to a day that touch Sulimha's balance and have no Sulimha entry linked to them yet
async function unlinked(ex: Ex, start: string, day: string) {
  const sul = await sulimhaCustomerId(ex);
  return rows(ex, sql`SELECT e.id, e.entry_no, e.entry_date::text AS entry_date, e.kind, e.narration, COALESCE(r.id, e.id) AS made_by_id, COALESCE(r.source_type, e.source_type) AS src_type, COALESCE(r.source_id, e.source_id) AS src_id
    FROM journal_entries e LEFT JOIN journal_entries r ON r.id = e.reverses_entry_id AND r.book = ${LHC}
    WHERE e.book = ${LHC} AND e.entry_date BETWEEN ${start} AND ${day}
      AND EXISTS (SELECT 1 FROM journal_lines l WHERE l.entry_id = e.id AND ((l.account_code = '1300' AND l.customer_id = ${sul ?? -1}) OR l.account_code = '1280')) -- book: the entry's own lines (e is LHC's)
      AND NOT EXISTS (SELECT 1 FROM journal_entries s WHERE s.book = ${SULIMHA} AND s.source_type = 'lhc_entry' AND s.source_id = e.id)
    ORDER BY e.entry_date, e.id`);
}

// the Sulimha lines that mirror one LHC entry, or why they cannot be made
async function mirrorOf(ex: Ex, e: any, sul: number | null): Promise<{ lines: Line[]; voucherType: string } | { why: string }> {
  const ls = await rows(ex, sql`SELECT jl.account_code, jl.debit, jl.credit, jl.customer_id FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id WHERE je.book = ${LHC} AND je.id = ${e.id}`);
  const a = r2(ls.filter(l => l.account_code === "1300" && sul != null && Number(l.customer_id) === sul).reduce((t, l) => t + num(l.debit) - num(l.credit), 0));
  const b = r2(ls.filter(l => l.account_code === "1280").reduce((t, l) => t + num(l.debit) - num(l.credit), 0));
  const out: Line[] = [];
  let voucherType = "SJV";
  const type = String(e.src_type ?? ""), id = Number(e.src_id);
  if (Math.abs(a) > 0.004) {
    if (type === "receipt") {
      const [rc] = await rows(ex, sql`SELECT amount, tds_amount, sulimha_account FROM customer_receipts WHERE id = ${id}`);
      if (!rc?.sulimha_account) return { why: "LHC's receipt from Sulimha does not say which of Sulimha's accounts paid" };
      const whole = r2(num(rc.amount) + num(rc.tds_amount)), f = whole ? -a / whole : 0, money = r2(num(rc.amount) * f), tds = r2(-a - money);
      out.push(dr("S2400", -a), cr(rc.sulimha_account, money), cr("S2250", tds));
      voucherType = "SPV";
    } else if (type === "order" || type === "credit_note") {
      const [o] = await rows(ex, type === "order" ? sql`SELECT stay_charge FROM orders WHERE id = ${id}` : sql`SELECT o.stay_charge FROM credit_notes n JOIN orders o ON o.id = n.order_id WHERE n.id = ${id}`);
      out.push(dr(o?.stay_charge === "breakfast" ? "S5100" : "S5110", a), cr("S2400", a));
    } else return { why: e.kind === "opening" ? "LHC's opening balance (it is in Sulimha's opening)" : "an LHC journal the accountant made by hand" };
  }
  if (Math.abs(b) > 0.004) {
    if (type === "settlement") {
      const [s] = await rows(ex, sql`SELECT machine, gross, received, charge, sulimha_account FROM settlements WHERE id = ${id}`);
      const bank = s?.sulimha_account ?? MACHINE_BANK[s?.machine];
      if (!bank) return { why: "a transfer from a machine that is not Sulimha's" };
      const f = num(s.gross) ? -b / num(s.gross) : 0, received = r2(num(s.received) * f), fee = r2(-b - received);
      out.push(dr("S2410", -b), cr(bank, received), cr("S7000", fee));
      voucherType = "SPV";
    } else if (type === "order" || type === "receipt") {
      const pays = type === "order"
        // 086: the machines as they were when the entry (or the entry it reverses) was made: a method changed later is not its
        ? await rows(ex, sql`SELECT mode, amount FROM (SELECT ${methodWhen(sql`(SELECT x.created_at FROM journal_entries x WHERE x.id = ${e.made_by_id} AND x.book = 'lhc')`)} AS mode, p.amount, p.id FROM order_payments p WHERE p.order_id = ${id}) t
            WHERE mode IN ('card_sulimha_nabil', 'card_sulimha_hbl') ORDER BY id`) // book: by the entry's own id
        : await rows(ex, sql`SELECT mode, amount FROM customer_receipts WHERE id = ${id} AND mode IN ('card_sulimha_nabil', 'card_sulimha_hbl')`);
      const total = pays.reduce((t, p) => t + num(p.amount), 0);
      if (!total) return { why: "café takings on Sulimha's machines whose machine is not known" };
      let left = b;
      pays.forEach((p, i) => { const part = i === pays.length - 1 ? r2(left) : r2(b * num(p.amount) / total); left = r2(left - part); out.push(dr(MACHINE_DEVICE[p.mode], part)); });
      out.push(cr("S2410", b));
    } else if (type === "card_refund") {
      // G1: a café bill on Sulimha's machine refunded by LHC's bank (Dr 1280: Sulimha's machine still holds the money, Sulimha
      // still owes it) mirrors as takings; credited on the machine (Cr 1280) as takings given back
      const [c] = await rows(ex, sql`SELECT mode FROM card_refunds WHERE id = ${id}`);
      if (!MACHINE_DEVICE[c?.mode]) return { why: "a card refund on a machine that is not Sulimha's" };
      out.push(dr(MACHINE_DEVICE[c.mode], b), cr("S2410", b));
    } else return { why: "an LHC journal the accountant made by hand" };
  }
  const merged = new Map<string, number>();
  for (const l of out) merged.set(l.accountCode, r2((merged.get(l.accountCode) ?? 0) + num(l.debit) - num(l.credit)));
  const lines = [...merged].filter(([, n]) => Math.abs(n) > 0.004).map(([c, n]) => dr(c, n));
  return { lines, voucherType };
}

export type MirrorDraft = { action: "post"; voucherType: string; narration: string; sourceType: string; sourceId: number; sourceRef: string | null; lines: Line[] };
// the day's mirror entries: every unlinked LHC entry from the start to the day (a late one, after an LHC reopen, comes on the
// Sulimha day it is found); one that cannot be mirrored is a warning to acknowledge (it stays on the Days screen until linked)
export async function mirrorsFor(ex: Ex, start: string, day: string): Promise<{ drafts: MirrorDraft[]; problems: { level: "fix" | "ack"; message: string }[] }> {
  const sul = await sulimhaCustomerId(ex);
  const drafts: MirrorDraft[] = [], problems: { level: "fix" | "ack"; message: string }[] = [];
  for (const e of await unlinked(ex, start, day)) {
    const m = await mirrorOf(ex, e, sul);
    if ("why" in m) { problems.push({ level: "ack", message: `LHC ${e.entry_no} (${e.entry_date}) changes what Sulimha owes LHC but cannot be mirrored: ${m.why}. Post a matching Sulimha journal linked to it.` }); continue; }
    if (m.lines.length < 2) continue;
    drafts.push({ action: "post", voucherType: m.voucherType, narration: `Mirror of LHC ${e.entry_no} (${e.entry_date}): ${e.narration}`.slice(0, 300), sourceType: "lhc_entry", sourceId: Number(e.id), sourceRef: e.entry_no, lines: m.lines });
  }
  return { drafts, problems };
}
// the lasting warnings for the Days screen: LHC entries on Sulimha's balance that cannot be mirrored and have no linked journal
export async function unmirrorable(ex: Ex, start: string, to: string) {
  const sul = await sulimhaCustomerId(ex);
  const out: { lhcEntryId: number; entryNo: string; day: string; narration: string; why: string; amount: number }[] = [];
  for (const e of await unlinked(ex, start, to)) {
    const m = await mirrorOf(ex, e, sul);
    if ("why" in m) out.push({ lhcEntryId: Number(e.id), entryNo: e.entry_no, day: e.entry_date, narration: e.narration, why: m.why, amount: 0 });
  }
  return out;
}
// a Sulimha journal the accountant posts to match an LHC entry that cannot be mirrored; it is linked to that entry
export async function postLinkedJournal(tx: Ex, lhcEntryId: number, b: any, user: string, start: string, today: string) {
  const [e] = await rows(tx, sql`SELECT id, entry_no, entry_date::text AS d FROM journal_entries WHERE book = ${LHC} AND id = ${lhcEntryId}`);
  if (!e) throw new LedgerError(404, "That LHC entry was not found.");
  const [linked] = await rows(tx, sql`SELECT entry_no FROM journal_entries WHERE book = ${SULIMHA} AND source_type = 'lhc_entry' AND source_id = ${lhcEntryId}`);
  if (linked) throw new LedgerError(409, `LHC ${e.entry_no} is already matched by ${linked.entry_no}.`);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(b?.date ?? "")) ? String(b.date) : today;
  if (day < start || day > today) throw new LedgerError(400, `The journal's date is from ${start} to today.`);
  if ((await lockStatusOf(day, tx, SULIMHA)).locked) throw new LedgerError(400, `${day} is locked in Sulimha's book.`);
  const lines: Line[] = (Array.isArray(b?.lines) ? b.lines : []).map((l: any) => ({ accountCode: String(l.accountCode ?? ""), debit: r2(num(l.debit)), credit: r2(num(l.credit)), memo: l.memo ? String(l.memo).slice(0, 200) : null }));
  if (lines.length < 2) throw new LedgerError(400, "A journal has at least two lines.");
  const narration = `Matches LHC ${e.entry_no} (${e.d}): ${String(b?.narration ?? "").slice(0, 200)}`;
  return postEntry(tx, { book: SULIMHA, entryDate: day, voucherType: "SJV", narration, kind: "manual", sourceType: "lhc_entry", sourceId: lhcEntryId, sourceRef: e.entry_no, lines, user });
}

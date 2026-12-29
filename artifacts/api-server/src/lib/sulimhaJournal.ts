// Sulimha's general journal (docs/design/sulimha-purchases-posting.md step 4; owner's brief 2026-12-29): an entry the accountant
// types by hand into the sulimha book. Entries are only ever added (013's triggers): a wrong one is reversed, with a reason.
// Nothing here posts by itself, and the paper-invoice summary beside it (lib/sulimhaPaper.ts) is only read.
import { sql } from "drizzle-orm";
import { postEntry, reverseEntry, LedgerError } from "./ledger";
import { SULIMHA } from "./books";
import { lockStatusOf } from "./periodLock";
import { bookState } from "./sulimhaBooks";
import { bsLabel } from "./fiscal";

type Ex = any;
const num = (v: unknown) => Number(v ?? 0) || 0;
async function rows(ex: Ex, q: any): Promise<any[]> { const r = await ex.execute(q); return ((r as any).rows ?? r) as any[]; }
const isDay = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
// the accounts checksAt compares with the app's own documents: a journal on one shows there as a difference
export const CHECKED_ACCOUNTS = ["S1100", "S1250", "S1260", "S1270", "S1275", "S1300", "S1310", "S2150", "S2360", "S2400", "S2410"];

// what the form offers: postable accounts, and the names for the accounts that need one
export async function journalOptions(ex: Ex) {
  const st = await bookState(ex);
  return {
    startDate: st.startDate, chartApproved: !!st.chartApprovedBy, checked: CHECKED_ACCOUNTS,
    accounts: (await rows(ex, sql`SELECT code, name FROM accounts WHERE book = ${SULIMHA} AND active AND is_postable ORDER BY sort_order, code`)),
    guests: (await rows(ex, sql`SELECT c.id, c.name, max(r.id) AS last FROM hotel_reservations r JOIN loyalty_customers c ON c.id = r.customer_id GROUP BY c.id, c.name ORDER BY last DESC LIMIT 500`)).map(g => ({ id: g.id, name: g.name })),
    channels: await rows(ex, sql`SELECT id, name FROM hotel_channels ORDER BY name`),
    suppliers: await rows(ex, sql`SELECT id, name FROM suppliers ORDER BY name`),
    bills: (await rows(ex, sql`SELECT id, bill_no, supplier_name, bill_date::text AS day FROM sulimha_purchase_bills WHERE status = 'active' ORDER BY id DESC LIMIT 200`)).map(b => ({ id: b.id, label: `${b.bill_no}, ${b.supplier_name}, ${bsLabel(b.day)}` })),
  };
}

// the rules on the day, for a journal and for a reversal
async function checkDay(tx: Ex, day: unknown, today: string): Promise<string> {
  const st = await bookState(tx);
  if (!st.chartApprovedBy) throw new LedgerError(400, "Sulimha's chart of accounts is not approved yet (Hotel > Accounts > Chart). Nothing posts before that.");
  if (!isDay(day)) throw new LedgerError(400, "Enter the journal's date.");
  if (day > today) throw new LedgerError(400, "A journal cannot be dated in the future.");
  if (day < st.startDate) throw new LedgerError(400, `Sulimha's books start on ${bsLabel(st.startDate)} (${st.startDate}). Nothing before it is posted: what came before belongs in the opening balances.`);
  if ((await lockStatusOf(day, tx, SULIMHA)).locked) throw new LedgerError(400, `${bsLabel(day)} is locked in Sulimha's books. Date the journal on an open day, and name the day or month it is for in the reason.`);
  return day;
}

export async function postJournal(tx: Ex, b: any, user: string, today: string) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('sulimha-posting'))`); // one at a time with a day's posting
  const day = await checkDay(tx, b?.date, today);
  const reason = String(b?.reason ?? "").trim().replace(/\s+/g, " ").slice(0, 300);
  if (!reason) throw new LedgerError(400, "Say what the journal is for.");
  const raw: any[] = Array.isArray(b?.lines) ? b.lines : [];
  if (raw.some(l => [l?.debit, l?.credit].some(v => v != null && v !== "" && !(Number(v) >= 0 && Number(v) < 1e10)))) throw new LedgerError(400, "Enter each amount in rupees and paisa (0 or more).");
  const total = Math.round(raw.reduce((t, l) => t + num(l?.debit), 0) * 100) / 100;
  let bill: any = null;
  if (b?.billId) {
    [bill] = await rows(tx, sql`SELECT id, bill_no FROM sulimha_purchase_bills WHERE id = ${Number(b.billId) || 0}`);
    if (!bill) throw new LedgerError(400, "That purchase bill was not found.");
  }
  // a double tap, or a retry after the connection dropped
  const [again] = await rows(tx, sql`SELECT e.entry_no FROM journal_entries e WHERE e.book = ${SULIMHA} AND e.kind = 'manual' AND e.created_by = ${user} AND e.entry_date = ${day} AND e.narration = ${reason}
    AND e.created_at > now() - interval '3 minutes' AND (SELECT SUM(debit) FROM journal_lines WHERE entry_id = e.id) = ${total}
    AND NOT EXISTS (SELECT 1 FROM journal_entries r WHERE r.book = e.book AND r.reverses_entry_id = e.id)`);
  if (again) throw new LedgerError(409, `This journal is already posted as ${again.entry_no}. If it really is a second one, change the reason.`);
  const e = await postEntry(tx, { book: SULIMHA, entryDate: day, voucherType: "SJV", narration: reason, kind: "manual", lines: raw, user,
    ...(bill ? { sourceType: "sulimha_purchase", sourceId: Number(bill.id), sourceRef: String(bill.bill_no) } : {}) });
  return { ...e, day, reason, total, billNo: bill?.bill_no ?? null };
}

// Only a journal typed here is reversed: an entry a day's posting made follows its document, a journal linked to an LHC entry stays with it
export async function reverseJournal(tx: Ex, id: number, b: any, user: string, today: string) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('sulimha-posting'))`);
  const [e] = await rows(tx, sql`SELECT id, entry_no, kind, source_type, entry_date::text AS day FROM journal_entries WHERE book = ${SULIMHA} AND id = ${id}`);
  if (!e) throw new LedgerError(404, "That journal was not found.");
  if (e.kind !== "manual" || e.source_type === "lhc_entry") throw new LedgerError(400, `${e.entry_no} is not a journal typed here, so it is not reversed here.`);
  const day = await checkDay(tx, b?.date || today, today);
  if (day < e.day) throw new LedgerError(400, `The reversal cannot be dated before the journal (${bsLabel(e.day)}).`);
  const out = await reverseEntry(tx, id, day, String(b?.reason ?? "").trim().slice(0, 300), user, SULIMHA);
  return { ...out, day, of: e.entry_no as string };
}

// The journals typed by hand and their reversals, newest first, with who and when
export async function listJournals(ex: Ex, from: string, to: string) {
  const es = await rows(ex, sql`SELECT e.id, e.entry_no, e.entry_date::text AS day, e.narration, e.kind, e.source_type, e.source_ref, e.created_by, e.created_at,
      r.entry_no AS reversed_by, r.entry_date::text AS reversed_day
    FROM journal_entries e LEFT JOIN journal_entries o ON o.id = e.reverses_entry_id LEFT JOIN journal_entries r ON r.reverses_entry_id = e.id
    WHERE e.book = ${SULIMHA} AND e.entry_date BETWEEN ${from} AND ${to} AND (e.kind = 'manual' OR (e.kind = 'reverse' AND o.kind = 'manual')) ORDER BY e.entry_date DESC, e.id DESC`);
  const ls = es.length ? await rows(ex, sql`SELECT l.entry_id, l.account_code, a.name, l.debit, l.credit, l.memo, COALESCE(c.name, ch.name, s.name) AS party
    FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN accounts a ON a.code = l.account_code
    LEFT JOIN loyalty_customers c ON c.id = l.customer_id LEFT JOIN hotel_channels ch ON ch.id = l.channel_id LEFT JOIN suppliers s ON s.id = l.supplier_id
    WHERE e.book = ${SULIMHA} AND l.entry_id IN (${sql.join(es.map(e => sql`${e.id}`), sql`, `)}) ORDER BY l.entry_id, l.line_no`) : [];
  return es.map(e => {
    const lines = ls.filter(l => l.entry_id === e.id).map(l => ({ accountCode: l.account_code, accountName: l.name, debit: num(l.debit), credit: num(l.credit), memo: l.memo, party: l.party }));
    return { id: e.id, entryNo: e.entry_no, day: e.day, reason: e.narration, reversal: e.kind === "reverse", billNo: e.source_type === "sulimha_purchase" ? e.source_ref : null,
      lines, total: Math.round(lines.reduce((t, l) => t + l.debit, 0) * 100) / 100, createdBy: e.created_by, createdAt: e.created_at instanceof Date ? e.created_at.toISOString() : String(e.created_at),
      reversedBy: e.reversed_by, reversedDay: e.reversed_day, canReverse: e.kind === "manual" && e.source_type !== "lhc_entry" && !e.reversed_by };
  });
}

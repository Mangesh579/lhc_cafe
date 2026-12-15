// Step 3d: the Nepali (BS) month close and the admin reopen of a locked day (docs/specs/step3-ledger.md sections 5 and 17).
// A month closes only when it has ended, every day in it (from the ledger start) is posted and locked, and its month-end
// checks agree or are acknowledged with a note. A closed month locks all its days; only the admin reopens it, with a reason.
import { payrollStatus } from "./payroll";
import { vatReturn } from "./reports/vatReturn";
import { taxInvoiceList } from "./reports/taxInvoices";
import { db, postingDaysTable, periodClosesTable, dayReopensTable, journalEntriesTable } from "@workspace/db";
import { and, eq, gte, lte, desc, sql } from "drizzle-orm";
import { ledgerSettings, trialBalance, LedgerError } from "./ledger";
import { nepalDay, addDays } from "./ledgerData";
import { bsLabel, bsYearMonthOf, bsMonthRange } from "./fiscal";
import { lockOnDay, closedMonthOf, lockStatusOf } from "./periodLock";
import { balanceChecksAt } from "./glPosting";
import { LHC } from "./books"; // H2b slice 1: LHC's month close (its VAT return and payroll checks); Sulimha's has its own
import { audit } from "./audit";

const clean = (v: unknown) => String(v ?? "").trim().slice(0, 500);

// The months from the ledger start to the current one, newest first
export async function listMonths() {
  const settings = await ledgerSettings(db);
  const today = nepalDay(new Date());
  const posted = new Map((await db.select().from(postingDaysTable).where(eq(postingDaysTable.book, LHC))).map(p => [p.day, p]));
  const closes = await db.select().from(periodClosesTable).where(eq(periodClosesTable.book, LHC)).orderBy(desc(periodClosesTable.id));
  const out: any[] = [];
  let { year, month } = bsYearMonthOf(settings.startDate);
  for (let n = 0; n < 60; n++) {
    const r = bsMonthRange(year, month);
    if (r.fromDay > today) break;
    const from = r.fromDay < settings.startDate ? settings.startDate : r.fromDay;
    let days = 0, postedDays = 0, lockedDays = 0;
    for (let d = from; d <= r.toDay && d < today; d = addDays(d, 1)) {
      days++;
      const p = posted.get(d);
      if (p) { postedDays++; if (today >= lockOnDay(d, p.reopenedOn ?? null, settings.lockAfterDays)) lockedDays++; }
    }
    const c = closes.find(x => x.bsYear === year && x.bsMonth === month);
    out.push({ year, month, label: r.label, fromDay: r.fromDay, toDay: r.toDay, ended: r.toDay < today, days, postedDays, lockedDays,
      status: c?.status === "closed" ? "closed" : c ? "reopened" : "open", closedBy: c?.closedBy ?? null, closedAt: c?.closedAt ?? null, reopenedBy: c?.reopenedBy ?? null, reopenedAt: c?.reopenedAt ?? null, reopenReason: c?.reopenReason ?? null });
    if (++month > 12) { month = 1; year++; }
  }
  return { months: out.reverse() };
}

function monthOf(year: number, month: number) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) throw new LedgerError(400, "A valid BS year and month are required.");
  return bsMonthRange(year, month);
}

// The month's review: blockers, its checks, the trial balance at the month end and the month's own movement
export async function reviewMonth(year: number, month: number) {
  const r = monthOf(year, month);
  const settings = await ledgerSettings(db);
  const today = nepalDay(new Date());
  const blockers: string[] = [];
  const [closed] = await db.select().from(periodClosesTable).where(and(eq(periodClosesTable.book, LHC), eq(periodClosesTable.bsYear, year), eq(periodClosesTable.bsMonth, month), eq(periodClosesTable.status, "closed")));
  if (closed) blockers.push(`${r.label} is already closed (by ${closed.closedBy}).`);
  if (r.toDay < settings.startDate) blockers.push(`${r.label} is before the ledger start (${bsLabel(settings.startDate)}).`);
  if (r.toDay >= today) blockers.push(`${r.label} has not ended yet: it ends on ${r.toDay}.`);
  // D6 (owner, 2026-12-07): months close in order; every earlier month since the ledger start must be closed first
  if (!closed && r.toDay >= settings.startDate) {
    const done = new Set((await db.select({ y: periodClosesTable.bsYear, m: periodClosesTable.bsMonth }).from(periodClosesTable).where(and(eq(periodClosesTable.book, LHC), eq(periodClosesTable.status, "closed")))).map(c => c.y * 100 + c.m));
    const open: string[] = [];
    for (let { year: y, month: m } = bsYearMonthOf(settings.startDate); y * 100 + m < year * 100 + month; m === 12 ? (y++, m = 1) : m++)
      if (!done.has(y * 100 + m)) open.push(bsMonthRange(y, m).label);
    if (open.length) blockers.push(`Close ${open[0]} first: months close in order${open.length > 1 ? ` (${open.length} earlier months are still open: ${open.slice(0, 4).join(", ")}${open.length > 4 ? "…" : ""})` : ""}.`);
  }
  const from = r.fromDay < settings.startDate ? settings.startDate : r.fromDay;
  const notPosted: string[] = [], notLocked: string[] = [];
  for (let d = from; d <= r.toDay && d < today; d = addDays(d, 1)) {
    const s = await lockStatusOf(d);
    if (!s.posted) notPosted.push(d); else if (!s.locked) notLocked.push(`${d} (locks on ${s.lockOn})`);
  }
  if (notPosted.length) blockers.push(`Not posted yet: ${notPosted.slice(0, 6).join(", ")}${notPosted.length > 6 ? ` and ${notPosted.length - 6} more` : ""}.`);
  if (notLocked.length) blockers.push(`Posted but not locked yet: ${notLocked.slice(0, 6).join(", ")}${notLocked.length > 6 ? ` and ${notLocked.length - 6} more` : ""}.`);
  // 5f: a month with VAT cannot close while its VAT books disagree with the ledger or its tax invoice numbers have gaps
  if (r.toDay < today && !notPosted.length && !closed) {
    const v = await vatReturn(year, month);
    if (v.vatMonth || v.sales.length || v.purchases.length) {
      if (!v.check.output.agrees) blockers.push(`VAT return: the sales book's VAT (Rs. ${v.check.output.documents.toFixed(2)}) does not equal the 2200 movement (Rs. ${v.check.output.ledger.toFixed(2)}).`);
      if (!v.check.input.agrees) blockers.push(`VAT return: the purchase book's VAT (Rs. ${v.check.input.documents.toFixed(2)}) does not equal the 1450 movement (Rs. ${v.check.input.ledger.toFixed(2)}).`);
      const ti = await taxInvoiceList(year, month);
      if (!ti.gapFree) blockers.push(`Tax invoice numbers are missing: ${ti.gaps.slice(0, 6).join(", ")}${ti.gaps.length > 6 ? ` and ${ti.gaps.length - 6} more` : ""}.`);
    }
  }
  // step 7: the month's payroll is approved (or marked "no payroll")
  if (!closed) { const ps = await payrollStatus(year, month); if (!ps.done) blockers.push(`The payroll for ${ps.label} is not approved (Payroll page).`); }
  const checks = r.toDay < today ? await balanceChecksAt(r.toDay) : [];
  // D1 (owner, rehearsal 1): the cash at the month end against the drawer's last count in the month. A difference blocks the
  // close unless the admin closes with a reason (closeMonth).
  if (r.toDay < today) { const c = await cashCheckAt(r.fromDay, r.toDay); if (c) checks.push(c); }
  const adv = checks.find(c => c.check.startsWith("Advance course fees"));
  if (adv && !adv.ok && !closed) blockers.push(`Advance course fees (2350): the ledger shows Rs. ${adv.ledger.toFixed(2)}, the school's fees billed less earned Rs. ${adv.operational.toFixed(2)}.`);
  const tb = await trialBalance(db, r.toDay);
  const movement = await trialBalance(db, r.toDay, r.fromDay);
  const income = movement.rows.filter((x: any) => x.type === "income").reduce((t: number, x: any) => t + x.credit - x.debit, 0);
  const expense = movement.rows.filter((x: any) => x.type === "expense").reduce((t: number, x: any) => t + x.debit - x.credit, 0);
  const [cnt] = await db.select({ n: sql<number>`count(*)::int` }).from(journalEntriesTable).where(and(eq(journalEntriesTable.book, LHC), gte(journalEntriesTable.entryDate, r.fromDay), lte(journalEntriesTable.entryDate, r.toDay)));
  const history = await db.select().from(periodClosesTable).where(and(eq(periodClosesTable.book, LHC), eq(periodClosesTable.bsYear, year), eq(periodClosesTable.bsMonth, month))).orderBy(desc(periodClosesTable.id));
  const round = (v: number) => Math.round(v * 100) / 100;
  return {
    year, month, label: r.label, fromDay: r.fromDay, toDay: r.toDay, status: closed ? "closed" : history.length ? "reopened" : "open",
    blockers: closed ? blockers.slice(0, 1) : blockers, checks, failing: checks.filter(c => !c.ok).length,
    canClose: !blockers.length, trialBalance: tb, movement,
    summary: { income: round(income), expense: round(expense), profit: round(income - expense), entries: cnt?.n ?? 0 },
    history,
  };
}

export const CASH_CHECK = "Cash at the month end (1100)";
async function cashCheckAt(fromDay: string, toDay: string) {
  const [d] = (await db.execute(sql`SELECT day::text AS day, counted_closing FROM cash_days WHERE status = 'closed' AND day BETWEEN ${fromDay} AND ${toDay} ORDER BY day DESC LIMIT 1`) as any).rows;
  if (!d) return null; // no drawer closed in the month: nothing to compare
  const [l] = (await db.execute(sql`SELECT COALESCE(SUM(jl.debit - jl.credit), 0) AS n FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id WHERE je.book = ${LHC} AND jl.account_code = '1100' AND je.entry_date <= ${toDay}`) as any).rows;
  const ledger = Math.round(Number(l.n) * 100) / 100, operational = Math.round(Number(d.counted_closing) * 100) / 100;
  return { check: CASH_CHECK, ledger, operational, difference: Math.round((ledger - operational) * 100) / 100, ok: Math.abs(ledger - operational) < 0.005, note: `Cash Drawer: counted at the close of ${d.day}` };
}

export async function closeMonth(year: number, month: number, note: unknown, user: string, role = "") {
  const rv = await reviewMonth(year, month);
  if (rv.blockers.length) throw new LedgerError(400, rv.blockers[0]);
  const note_ = clean(note);
  const cash = rv.checks.find((c: any) => c.check === CASH_CHECK && !c.ok) as any;
  if (cash && role !== "admin") throw new LedgerError(400, `${CASH_CHECK}: the ledger shows Rs. ${cash.ledger.toFixed(2)}, the drawer counted Rs. ${cash.operational.toFixed(2)}. Only the admin can close the month with this difference, with a reason.`);
  if (cash && !note_) throw new LedgerError(400, `${CASH_CHECK}: the ledger shows Rs. ${cash.ledger.toFixed(2)}, the drawer counted Rs. ${cash.operational.toFixed(2)}. Add the reason it is all right to close.`);
  if (rv.failing && !note_) throw new LedgerError(400, `${rv.failing} month-end check(s) do not agree: add a note saying why it is all right to close.`);
  if (!rv.trialBalance.balanced) throw new LedgerError(400, "The trial balance does not balance; the month cannot close.");
  const totals = JSON.stringify({ summary: rv.summary, totalDebit: rv.trialBalance.totalDebit, totalCredit: rv.trialBalance.totalCredit, checks: rv.checks, ...(cash ? { cashAcknowledged: { by: user, reason: note_, difference: cash.difference } } : {}) });
  const [row] = await db.insert(periodClosesTable).values({ book: LHC, bsYear: year, bsMonth: month, fromDay: rv.fromDay, toDay: rv.toDay, status: "closed", note: note_ || null, totals, closedBy: user }).returning();
  if (cash) await audit({ username: user, action: "month_closed_with_cash_difference", ref: rv.label, detail: `ledger ${cash.ledger.toFixed(2)}, drawer ${cash.operational.toFixed(2)}: ${note_}` });
  return row;
}

export async function reopenMonth(year: number, month: number, reason: unknown, user: string) {
  const r = monthOf(year, month);
  const reason_ = clean(reason);
  if (!reason_) throw new LedgerError(400, "A reason is required to reopen a month.");
  const [c] = await db.select().from(periodClosesTable).where(and(eq(periodClosesTable.book, LHC), eq(periodClosesTable.bsYear, year), eq(periodClosesTable.bsMonth, month), eq(periodClosesTable.status, "closed")));
  if (!c) throw new LedgerError(400, `${r.label} is not closed.`);
  const [row] = await db.update(periodClosesTable).set({ status: "reopened", reopenedBy: user, reopenedAt: new Date(), reopenReason: reason_ }).where(eq(periodClosesTable.id, c.id)).returning(); // book: the LHC row found above
  await audit({ username: user, action: "month_reopened", ref: r.label, detail: reason_ }); // F5 (owner, 2026-12-15): also in audit_log
  return row;
}

// Admin: a locked day is open again from today; it locks again lock_after_days after the reopen
export async function reopenDay(day: string, reason: unknown, user: string) {
  const reason_ = clean(reason);
  if (!reason_) throw new LedgerError(400, "A reason is required to reopen a day.");
  const m = await closedMonthOf(day);
  if (m) throw new LedgerError(400, `${day} is in ${bsMonthRange(m.bsYear, m.bsMonth).label}, which is closed. Reopen the month first.`);
  const s = await lockStatusOf(day);
  if (s.beforeStart) throw new LedgerError(400, `${day} is before the ledger start; the opening balances are confirmed, so it cannot be reopened.`);
  if (!s.posted) throw new LedgerError(400, `${day} is not posted, so it is not locked.`);
  if (!s.locked) throw new LedgerError(400, `${day} is not locked (it locks on ${s.lockOn}).`);
  const today = nepalDay(new Date());
  await db.transaction(async (tx) => {
    await tx.update(postingDaysTable).set({ reopenedOn: today }).where(and(eq(postingDaysTable.book, LHC), eq(postingDaysTable.day, day)));
    await tx.insert(dayReopensTable).values({ book: LHC, day, reason: reason_, reopenedBy: user });
  });
  return lockStatusOf(day);
}

export async function dayReopens(day?: string) {
  return db.select().from(dayReopensTable).where(and(eq(dayReopensTable.book, LHC), day ? eq(dayReopensTable.day, day) : undefined)).orderBy(desc(dayReopensTable.id)).limit(200);
}

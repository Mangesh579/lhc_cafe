// Step 8: the owner live view (docs/specs/step8-owner-live-view.md, approved as recommended). One summary per role class,
// built only from the sections that role may see (a section a role cannot see is never put in its JSON), from cheap queries.
// Kept 45 s in memory (one PM2 process); the slower parts 10 minutes, the profit estimate 2 minutes. Any successful
// change (a non-GET request) clears the slow parts (app.ts). Read-only.
import { db, ordersTable, orderItemsTable, menuItemsTable } from "@workspace/db";
import { sql, type SQL } from "drizzle-orm";
import { readFileSync, statSync } from "node:fs";
import { nepalDay, dayRangeUtc, addDays, paidOrdersBetween, receiptsBetween, creditNotesBetween, reissuedOrderIds, collectionsByDay } from "./ledgerData";
import { bsLabel, bsYearMonthOf, bsMonthRange, adOfBs } from "./fiscal";
import { round2 } from "./payments";
import { dayCount } from "./bsCore";
import { ledgerSettings } from "./ledger";
import { customerBalances } from "./receivables";
import { loadBills } from "./payables";
import { feesDue } from "./reports/schoolReports";
import { tdsToDeposit } from "./reports/tdsReport";
import { ssfToDeposit, payrollStatus } from "./payroll";
import { reviewMonth } from "./monthClose";
import { computeDay } from "../routes/cash";
import { netDaily } from "../routes/opcosting";
import { logger } from "./logger";
import { SOFTWARE_NAME } from "./brand";
import { LHC } from "./books"; // H2b slice 1: the Owner page is LHC's only

export type OwnerRole = "admin" | "accountant" | "supervisor" | "head_barista";
export const OWNER_ROLES: OwnerRole[] = ["admin", "accountant", "supervisor", "head_barista"];
// Build 11: the money and school sections follow the Owner page's actions (before: the admin and accountant; the school also the
// head barista). Build 15: the reminders follow page access too (before: the role class): drawer = Owner "Drawer and stock
// reminders" + View on the Cash Drawer, stock = that action + View on a stock page, calendar sync = Override on Hotel bookings.
// The role class decides only the backup and the removals (the admin's).
export type OwnerSee = { money: boolean; school: boolean; drawer?: boolean; stock?: boolean; calendar?: boolean; sulimhaVat?: boolean };

const rows = async (q: SQL): Promise<any[]> => ((await db.execute(q)) as any).rows;
const num = (v: unknown) => parseFloat(String(v ?? 0)) || 0;
const dayOf = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);
const STALE_DAYS = () => Math.max(1, parseInt(process.env.OWNER_STALE_DAYS ?? "14", 10) || 14); // answer 7: a setting (env), 14 by default

// ── caches ──
type Entry<T> = { at: number; value: T };
const summaryCache = new Map<string, Entry<any>>();
const slowCache = new Map<string, Entry<any>>();
export function clearOwnerCache(all = false) { slowCache.clear(); if (all) summaryCache.clear(); }
async function cached<T>(store: Map<string, Entry<any>>, key: string, ms: number, build: () => Promise<T>): Promise<T> {
  const hit = store.get(key);
  if (hit && Date.now() - hit.at < ms) return hit.value;
  const value = await build();
  store.set(key, { at: Date.now(), value });
  return value;
}

// ── today so far, and the same weekday last week up to the same time ──
async function salesBetween(day: string, upTo: Date) {
  const orders = await paidOrdersBetween(dayRangeUtc(day).from, upTo);
  const receipts = await receiptsBetween(day, day);
  const [r] = collectionsByDay(orders, receipts, { notes: await creditNotesBetween(day, day), reissued: await reissuedOrderIds() });
  return r ?? null;
}
async function todaySoFar(now: Date) {
  const day = nepalDay(now);
  const t = await salesBetween(day, now);
  const lastDay = addDays(day, -7);
  const l = await salesBetween(lastDay, new Date(now.getTime() - 7 * 86400000));
  const sales = round2(t?.netSales ?? 0), orders = t?.orders ?? 0, last = round2(l?.netSales ?? 0);
  return {
    day, dayBs: bsLabel(day), sales, orders, avgBill: orders ? round2(sales / orders) : 0,
    modes: { cash: t?.cash ?? 0, qr: t?.qr ?? 0, cardNabil: t?.cardNabil ?? 0, cardHbl: t?.cardHbl ?? 0, cardSulimha: t?.sulimhaPos ?? 0, cardUnknown: t?.cardUnknown ?? 0, credit: t?.credit ?? 0 },
    lastWeek: { day: lastDay, sales: last, orders: l?.orders ?? 0, change: round2(sales - last), changePct: last > 0 ? round2(((sales - last) / last) * 100) : null },
  };
}

async function drawerNow(day: string) {
  const d = await computeDay(day);
  const [prev] = await rows(sql`SELECT day, difference FROM cash_days WHERE day < ${day} AND status = 'closed' ORDER BY day DESC LIMIT 1`);
  return { status: d.record?.status ?? "not opened", expected: d.expected, opening: d.opening,
    salariesAndAdvances: d.staffCashTotal, // a total only (7-fix): no names or rows for anyone here
    lastClose: prev ? { day: dayOf(prev.day), difference: round2(num(prev.difference)) } : null };
}

async function banks(postedUpTo: string | null) {
  const bal = await rows(sql`SELECT jl.account_code AS code, COALESCE(sum(jl.debit - jl.credit), 0) AS n FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id AND je.book = ${LHC} WHERE jl.account_code IN ('1200', '1210') GROUP BY jl.account_code`);
  const since = postedUpTo ?? "1900-01-01";
  const [i] = await rows(sql`SELECT
      (SELECT COALESCE(sum(amount), 0) FROM customer_receipts WHERE status = 'active' AND mode = 'bank' AND receipt_date > ${since}) +
      (SELECT COALESCE(sum(received), 0) FROM settlements WHERE status = 'active' AND settled_on > ${since}) AS money_in,
      (SELECT COALESCE(sum(amount), 0) FROM supplier_payments WHERE status = 'active' AND paid_via <> 'drawer' AND payment_date > ${since}) +
      (SELECT COALESCE(sum(amount), 0) FROM salary_payments WHERE status = 'active' AND paid_via <> 'drawer' AND payment_date > ${since}) +
      (SELECT COALESCE(sum(amount), 0) FROM tax_payments WHERE status = 'active' AND payment_date > ${since}) +
      (SELECT COALESCE(sum(amount), 0) FROM fee_refunds WHERE status = 'active' AND paid_via <> 'drawer' AND refund_date > ${since}) AS money_out`);
  const b = (c: string) => round2(num(bal.find(x => x.code === c)?.n));
  return { postedUpTo, nabil: b("1200"), hbl: b("1210"), sincePosting: { moneyIn: round2(num(i?.money_in)), moneyOut: round2(num(i?.money_out)) } };
}

async function owedToLhc() {
  const list = await customerBalances();
  const owing = list.filter(c => c.balance > 0.004);
  return { total: round2(owing.reduce((t, c) => t + c.balance, 0)), overdue: round2(list.reduce((t, c) => t + c.overdue, 0)),
    unallocated: round2(list.reduce((t, c) => t + Math.max(0, c.unallocated), 0)),
    biggest: [...owing].sort((a, b) => b.balance - a.balance).slice(0, 3).map(c => ({ customerId: c.customerId, name: c.name, balance: c.balance })),
    oldest: owing.filter(c => c.oldestDue).sort((a, b) => a.oldestDue!.localeCompare(b.oldestDue!)).slice(0, 3).map(c => ({ customerId: c.customerId, name: c.name, oldestDue: c.oldestDue, balance: c.balance })),
    oldestDue: owing.map(c => c.oldestDue).filter(Boolean).sort()[0] ?? null };
}

async function lhcOwes(today: string) {
  const bills = (await loadBills(db, sql`status = 'active'`, today)).filter((b: any) => b.balance > 0.004);
  const week = addDays(today, 7);
  const due = bills.filter((b: any) => b.dueDate && dayOf(b.dueDate) <= week);
  return { total: round2(bills.reduce((t: number, b: any) => t + b.balance, 0)), dueThisWeek: round2(due.filter((b: any) => !b.overdue).reduce((t: number, b: any) => t + b.balance, 0)),
    overdue: round2(bills.filter((b: any) => b.overdue).reduce((t: number, b: any) => t + b.balance, 0)),
    top: due.sort((a: any, b: any) => b.balance - a.balance).slice(0, 3).map((b: any) => ({ id: b.id, supplier: b.supplierName, billNumber: b.billNumber, dueDate: dayOf(b.dueDate), balance: b.balance })) };
}

async function school(today: string) {
  const f = await feesDue(today);
  const weekEnd = addDays(today, 7);
  const [b] = await rows(sql`SELECT count(*) FILTER (WHERE start_date <= ${today} AND end_date >= ${today} AND status <> 'cancelled') AS running,
    count(*) FILTER (WHERE start_date > ${today} AND start_date <= ${weekEnd} AND status <> 'cancelled') AS starting FROM course_batches`);
  return { owed: f.total, overdue: f.overdue, buckets: f.buckets, batchesRunning: Number(b?.running ?? 0), batchesStarting: Number(b?.starting ?? 0) };
}

async function rooms(today: string) {
  const [r] = await rows(sql`SELECT count(*) FILTER (WHERE status = 'open') AS open,
      count(*) FILTER (WHERE check_in = ${today} AND status <> 'cancelled') AS check_ins,
      count(*) FILTER (WHERE check_out = ${today} AND status <> 'cancelled') AS check_outs,
      COALESCE(sum(adults + children) FILTER (WHERE status = 'open' AND breakfast_included AND check_in < ${today} AND check_out >= ${today}), 0) AS breakfasts
    FROM room_stays`);
  return { open: Number(r?.open ?? 0), checkIns: Number(r?.check_ins ?? 0), checkOuts: Number(r?.check_outs ?? 0), breakfastsExpected: Number(r?.breakfasts ?? 0) };
}

async function stock(today: string) {
  const low = await rows(sql`SELECT name, current_stock, min_stock_level, unit FROM inventory_items WHERE archived_at IS NULL AND min_stock_level IS NOT NULL AND current_stock < min_stock_level ORDER BY (current_stock / NULLIF(min_stock_level, 0)) NULLS FIRST, name`);
  const since = dayRangeUtc(addDays(today, -STALE_DAYS())).from;
  const stale = await rows(sql`SELECT m.id, m.name FROM ${menuItemsTable} m WHERE m.is_available
    AND NOT EXISTS (SELECT 1 FROM ${orderItemsTable} oi JOIN ${ordersTable} o ON o.id = oi.order_id WHERE oi.menu_item_id = m.id AND o.created_at >= ${since}) ORDER BY m.name`);
  return { low: low.length, lowItems: low.slice(0, 5).map(x => ({ name: x.name, current: num(x.current_stock), min: num(x.min_stock_level), unit: x.unit })),
    notSellingDays: STALE_DAYS(), notSelling: stale.length, notSellingItems: stale.slice(0, 5).map(x => x.name as string) };
}

// 031 (owner, 2026-11-30): items removed from unpaid orders today, and KOTs cancelled, per person (admin only)
async function removals(today: string) {
  const { from, to } = dayRangeUtc(today);
  const list = await rows(sql`SELECT cancelled_by, kind, count(*)::int AS n, COALESCE(sum(amount), 0) AS amount FROM order_kot_cancellations
    WHERE (cancelled_at AT TIME ZONE 'UTC') >= ${from} AND (cancelled_at AT TIME ZONE 'UTC') <= ${to} GROUP BY cancelled_by, kind ORDER BY cancelled_by`);
  const people = new Map<string, { by: string; items: number; itemsAmount: number; kots: number; kotsAmount: number }>();
  for (const r of list) {
    const p = people.get(r.cancelled_by) ?? { by: r.cancelled_by, items: 0, itemsAmount: 0, kots: 0, kotsAmount: 0 };
    if (r.kind === "item") { p.items += Number(r.n); p.itemsAmount = round2(p.itemsAmount + num(r.amount)); }
    else { p.kots += Number(r.n); p.kotsAmount = round2(p.kotsAmount + num(r.amount)); }
    people.set(r.cancelled_by, p);
  }
  const byPerson = [...people.values()].sort((a, b) => (b.itemsAmount + b.kotsAmount) - (a.itemsAmount + a.kotsAmount));
  return { count: byPerson.reduce((t, p) => t + p.items + p.kots, 0), amount: round2(byPerson.reduce((t, p) => t + p.itemsAmount + p.kotsAmount, 0)), byPerson };
}

// ── needs attention (spec section 3) ──
type Item = { code: string; level: "red" | "amber" | "info"; text: string; link: string };
const daysTo = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);

// 8-fix: each section and each attention item is built on its own. A failure is logged with its name, that section comes
// back as { error: true } (an item is skipped), and the admin sees "Part of this view could not be loaded: <name>".
async function safely<T>(failed: string[], label: string, fn: () => Promise<T>): Promise<T | { error: true }> {
  try { return await fn(); }
  catch (err) { logger.error({ err, section: label }, "owner view: a section failed"); failed.push(label); return { error: true }; }
}

async function attention(role: OwnerRole, see: OwnerSee, today: string, failed: string[]): Promise<Item[]> {
  const out: Item[] = [];
  const item = (label: string, fn: () => Promise<void>) => safely(failed, label, fn);
  const money = see.money;
  const s: any = await ledgerSettings(db);
  const bm = bsYearMonthOf(today), cur = bsMonthRange(bm.year, bm.month);
  const lm = bm.month === 1 ? { year: bm.year - 1, month: 12 } : { year: bm.year, month: bm.month - 1 }, last = bsMonthRange(lm.year, lm.month);
  const due25 = adOfBs(bm.year, bm.month, 25), due15 = adOfBs(bm.year, bm.month, 15);
  if (money) {
    await item("days not posted", async () => { // A1, from the ledger start to yesterday
      const yday = addDays(today, -1);
      if (s.startDate > yday) return;
      const [np] = await rows(sql`SELECT count(*)::int AS n, min(d)::text AS first FROM generate_series(${s.startDate}::date, ${yday}::date, '1 day') d WHERE NOT EXISTS (SELECT 1 FROM posting_days p WHERE p.book = ${LHC} AND p.day = d::date)`);
      if (Number(np?.n) > 0) out.push({ code: "A1", level: Number(np.n) > 2 ? "red" : "amber", text: `${np.n} day(s) not posted, from ${String(np.first).slice(0, 10)}`, link: "/chart-of-accounts?tab=post" });
    });
    await item("posting problems", async () => { // A2
      const [pp] = await rows(sql`SELECT count(*)::int AS n FROM posting_days WHERE book = ${LHC} AND day >= ${addDays(today, -7)} AND problems IS NOT NULL AND problems NOT IN ('[]', '')`);
      if (Number(pp?.n) > 0) out.push({ code: "A2", level: "info", text: `${pp.n} posted day(s) this week had problems to review`, link: "/chart-of-accounts?tab=post" });
    });
    await item("month close", async () => { // A3, the last ended month (its blockers, cached)
      const [closed] = await rows(sql`SELECT 1 AS y FROM period_closes WHERE book = ${LHC} AND bs_year = ${lm.year} AND bs_month = ${lm.month} AND status = 'closed' LIMIT 1`);
      if (closed || last.toDay < s.startDate) return;
      const mb = await cached(slowCache, `month:${lm.year}-${lm.month}`, 600000, async () => (await reviewMonth(lm.year, lm.month)).blockers as string[]);
      out.push({ code: "A3", level: "amber", text: `${last.label} is not closed${mb.length ? `: ${mb[0]}` : " (ready to close)"}`, link: "/chart-of-accounts?tab=month" });
    });
    await item("TDS certificates", async () => { // A4 (5c)
      const [tc] = await rows(sql`SELECT count(*)::int AS n FROM customer_receipts WHERE status = 'active' AND tds_amount > 0 AND (tds_reference IS NULL OR tds_reference = '')`);
      if (Number(tc?.n) > 0) out.push({ code: "A4", level: "info", text: `${tc.n} receipt(s) with TDS are waiting for the certificate`, link: "/reports?tab=tdsr" });
    });
    await item("TDS to deposit", async () => { // A5
      const tds = await cached(slowCache, `tds:${lm.year}-${lm.month}`, 600000, () => tdsToDeposit(lm.year, lm.month));
      if (tds.toDeposit > 0.004) out.push({ code: "A5", level: daysTo(today, due25) <= 5 ? "red" : "amber", text: `TDS for ${last.label} to deposit: Rs. ${tds.toDeposit.toFixed(2)}, due ${bsLabel(due25)} (${dayCount(daysTo(today, due25))})`, link: "/chart-of-accounts?tab=taxes" });
    });
    await item("VAT return", async () => { // A6
      if (!s.vatEnabled || last.toDay < (s.vatStartDate ?? "9999")) return;
      const [vf] = await rows(sql`SELECT 1 AS y FROM tax_payments WHERE kind = 'vat_payment' AND status = 'active' AND bs_year = ${lm.year} AND bs_month = ${lm.month} LIMIT 1`);
      if (!vf) out.push({ code: "A6", level: daysTo(today, due25) <= 5 ? "red" : "amber", text: `VAT return for ${last.label} not filed, due ${bsLabel(due25)} (${dayCount(daysTo(today, due25))})`, link: "/reports?tab=vat" });
    });
    await item("SSF to deposit", async () => { // A7
      const ssf = await cached(slowCache, `ssf:${lm.year}-${lm.month}`, 600000, () => ssfToDeposit(lm.year, lm.month));
      if (ssf.toDeposit > 0.004) out.push({ code: "A7", level: daysTo(today, due15) <= 3 ? "red" : "amber", text: `SSF for ${last.label} to deposit, due ${bsLabel(due15)}`, link: "/payroll" });
    });
    await item("payroll", async () => { // A8: a yes or no, never a person's pay
      const pl = await payrollStatus(lm.year, lm.month), pc = await payrollStatus(bm.year, bm.month);
      if (!pl.done && last.toDay >= s.startDate) out.push({ code: "A8", level: "red", text: `The payroll for ${pl.label} is not approved`, link: "/payroll" });
      else if (!pc.done && daysTo(today, cur.toDay) <= 3) out.push({ code: "A8", level: "amber", text: `The payroll for ${pc.label} is not approved yet (the month ends ${bsLabel(cur.toDay)})`, link: "/payroll" });
    });
    await item("money waiting", async () => { // A9
      const ow = await cached(slowCache, "owed", 600000, owedToLhc);
      if (ow.unallocated > 0.004) out.push({ code: "A9", level: "info", text: `Rs. ${ow.unallocated.toFixed(2)} received but not set against an invoice (advances or released fees)`, link: "/receivables" });
      if (ow.oldestDue && daysTo(ow.oldestDue, today) > 30) out.push({ code: "A9", level: "amber", text: `A credit invoice is more than 30 days past due (since ${ow.oldestDue})`, link: "/receivables" });
    });
    await item("rates not confirmed", async () => { // A11
      const [un] = await rows(sql`SELECT
        (SELECT count(*) FROM tds_types WHERE active AND confirmed_at IS NULL) +
        (SELECT count(*) FROM tax_rates WHERE confirmed_at IS NULL AND ${s.vatEnabled ? sql`true` : sql`false`}) +
        (SELECT CASE WHEN EXISTS (SELECT 1 FROM employees WHERE status = 'active') THEN (SELECT count(*) FROM payroll_rules WHERE confirmed_at IS NULL AND value IS NOT NULL) + (SELECT count(*) FROM income_tax_slabs WHERE confirmed_at IS NULL) ELSE 0 END) AS n`);
      const n = Number(un?.n) + (s.tdsReceivableRateConfirmedAt ? 0 : 1);
      if (n > 0) out.push({ code: "A11", level: "info", text: `${n} tax or payroll rate(s) are not confirmed by the accountant (UNVERIFIED)`, link: "/chart-of-accounts?tab=taxes" });
    });
    if (s.openingStatus !== "confirmed") out.push({ code: "A12", level: "red", text: "The opening balances are not confirmed", link: "/chart-of-accounts?tab=opening" });
    await item("settlements", async () => { // A16 and A17
      const st = await cached(slowCache, "settle", 600000, () => unsettled(today));
      if (st.own > 0) out.push({ code: "A16", level: "amber", text: `${st.own} card or QR day(s) not settled (older than 2 days)`, link: "/settlements" });
      if (st.sulimha > 0) out.push({ code: "A17", level: "amber", text: `Sulimha Durbar has not transferred ${st.sulimha} day(s) of card money (older than 7 days)`, link: "/settlements" });
    });
  }
  if (see.sulimhaVat) await item("Sulimha's VAT return", async () => { // H7 (080): the due day and the days before it are the admin's choices
    const { vatReminders } = await import("./reports/sulimhaVatReturn");
    for (const r of await vatReminders(today)) out.push({ code: "H7", level: r.left <= 0 ? "red" : "amber", text: r.text, link: "/hotel?tab=accounts&books=vat" });
  });
  if (see.school) await item("fees overdue", async () => { // A10
    const f = await cached(slowCache, "fees", 600000, () => feesDue(today));
    if (f.overdue > 0.004) out.push({ code: "A10", level: "amber", text: `Course fees overdue: Rs. ${f.overdue.toFixed(2)}`, link: "/school" });
  });
  if (see.drawer) {
    await item("drawer", async () => { // A13
      const [open] = await rows(sql`SELECT count(*)::int AS n, min(day)::text AS first FROM cash_days WHERE status = 'open' AND day < ${today}`);
      if (Number(open?.n) > 0) out.push({ code: "A13", level: "red", text: `${open.n} drawer day(s) before today not closed, from ${String(open.first).slice(0, 10)}`, link: "/cash-drawer" });
      const [diff] = await rows(sql`SELECT count(*)::int AS n FROM cash_days WHERE status = 'closed' AND day >= ${addDays(today, -7)} AND abs(COALESCE(difference, 0)) >= 0.005`);
      if (Number(diff?.n) > 0) out.push({ code: "A13", level: "amber", text: `${diff.n} drawer close(s) this week had a difference`, link: "/cash-drawer" });
    });
  }
  if (see.stock) {
    await item("low stock", async () => { // A14
      const [low] = await rows(sql`SELECT count(*)::int AS n FROM inventory_items WHERE archived_at IS NULL AND min_stock_level IS NOT NULL AND current_stock < min_stock_level`);
      if (Number(low?.n) > 0) out.push({ code: "A14", level: "info", text: `${low.n} ingredient(s) below their minimum stock`, link: "/inventory" });
    });
  }
  if (role === "admin") { // A15 the backup (owner only)
    const b = backupStamp();
    if (!b.at) out.push({ code: "A15", level: "info", text: "Check that last night's backup reached Google Drive (no backup stamp is set up yet)", link: "" });
    else if (Date.now() - b.at.getTime() > 26 * 3600000) out.push({ code: "A15", level: "red", text: `The last backup was ${Math.round((Date.now() - b.at.getTime()) / 3600000)} hours ago`, link: "" });
  }
  if (see.calendar) await item("hotel calendar sync", async () => { // H1-H5 (step 10 H4, owner 2026-12-03)
    const { icalAttention } = await import("./icalSync");
    const sy = await icalAttention(db, today);
    const rooms = (xs: { room: string | null }[]) => [...new Set(xs.map(x => x.room))].map(r => `room ${r}`).join(", ");
    if (sy.conflicts.length) out.push({ code: "H1", level: "red", text: `Double booking: ${sy.conflicts.length} night(s) sold twice (${rooms(sy.conflicts)})`, link: "/hotel" });
    const dead = sy.failingFeeds.filter((f: any) => f.dead);
    if (dead.length) out.push({ code: "H2", level: "red", text: `Calendar sync not working for 3 hours or more: ${dead.map((f: any) => `${f.platform}, room ${f.room}`).join("; ")}`, link: "/hotel?tab=settings" });
    if (sy.arrivalsToComplete.length) out.push({ code: "H3", level: "red", text: `${sy.arrivalsToComplete.length} platform arrival(s) today still to complete (${rooms(sy.arrivalsToComplete)})`, link: "/hotel" });
    const later = sy.toComplete.length - sy.arrivalsToComplete.length;
    if (later > 0) out.push({ code: "H4", level: "amber", text: `${later} platform booking(s) to complete`, link: "/hotel" });
    if (sy.holds.length) out.push({ code: "H5", level: "amber", text: `${sy.holds.length} platform hold(s) to check (booking or not?)`, link: "/hotel" });
    if (sy.platformAlerts.length) out.push({ code: "H6", level: "amber", text: `${sy.platformAlerts.length} booking(s) the platform may have cancelled or changed`, link: "/hotel" });
  });
  const rank = { red: 0, amber: 1, info: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

export function backupStamp(): { at: Date | null } {
  const p = process.env.BACKUP_STAMP_PATH;
  if (!p) return { at: null };
  try {
    const text = readFileSync(p, "utf8").trim().split(/\r?\n/)[0]; // Build 3: line 1 the time; then the file name and size
    const at = new Date(text);
    return { at: isNaN(at.getTime()) ? statSync(p).mtime : at };
  } catch { return { at: null }; }
}

// Card and QR sales days with no settlement yet: LHC's machines older than 2 days, Sulimha's older than 7 (last 30 days only)
async function unsettled(today: string) {
  const { machineCellsBetween } = await import("./cardRefund");
  const [set] = await rows(sql`SELECT start_date FROM settlement_settings WHERE id = 1`);
  const from = [addDays(today, -30), set?.start_date ? dayOf(set.start_date) : addDays(today, -30)].sort().at(-1)!;
  const to = addDays(today, -3);
  if (from > to) return { own: 0, sulimha: 0 };
  const cells = await machineCellsBetween(from, to); // G1: net of machine refunds
  const done = new Set((await rows(sql`SELECT machine, sales_day FROM settlements WHERE status = 'active' AND sales_day BETWEEN ${from} AND ${to}`)).map(r => `${r.machine}|${dayOf(r.sales_day)}`));
  let own = 0, sulimha = 0;
  for (const c of cells) {
    if (c.gross < 0.005 || c.machine === "card_unknown" || done.has(`${c.machine}|${c.day}`)) continue;
    if (String(c.machine).startsWith("sulimha")) { if (c.day <= addDays(today, -8)) sulimha++; } else own++;
  }
  return { own, sulimha };
}

// ── the summary of one role class ──
async function build(role: OwnerRole, see: OwnerSee) {
  const now = new Date(), today = nepalDay(now);
  const failed: string[] = [];
  const part = <T>(label: string, fn: () => Promise<T>) => safely(failed, label, fn);
  const s: any = await ledgerSettings(db);
  const [pu] = await rows(sql`SELECT max(day)::text AS d FROM posting_days WHERE book = ${LHC}`);
  const postedUpTo = pu?.d ? String(pu.d).slice(0, 10) : null;
  const money = see.money;
  const out: Record<string, unknown> = { role, asOf: now.toISOString(), day: today, dayBs: bsLabel(today) };
  out.today = await part("today so far", () => todaySoFar(now));
  out.drawer = await part("cash drawer", () => drawerNow(today));
  out.stock = await part("stock", () => cached(slowCache, `stock:${today}`, 600000, () => stock(today)));
  if (money) {
    out.banks = await part("banks", () => banks(postedUpTo));
    out.owedToLhc = await part("owed to LHC", () => cached(slowCache, "owed", 600000, owedToLhc));
    out.lhcOwes = await part("LHC owes", () => cached(slowCache, `owes:${today}`, 600000, () => lhcOwes(today)));
    out.rooms = await part("rooms", () => rooms(today));
    out.profit = await part("profit estimate", () => cached(slowCache, `profit:${today}`, 120000, async () => {
      const p = await netDaily(dayRangeUtc(today).from, now);
      return { revenue: round2(p.net.revenue), profit: round2(p.net.profit), marginPct: p.net.marginPct == null ? null : round2(p.net.marginPct), orders: p.net.orders, excludedOrders: p.net.excludedOrders, overheadAvailable: p.overhead.available };
    }));
    out.ledger = { postedUpTo, postedUpToBs: postedUpTo ? bsLabel(postedUpTo) : null, startDate: s.startDate };
  }
  if (see.school) out.school = await part("school", () => cached(slowCache, `school:${today}`, 600000, () => school(today)));
  if (role === "admin") out.backup = { at: backupStamp().at?.toISOString() ?? null };
  if (role === "admin") out.removals = await part("removals", () => removals(today));
  const att = await part("needs attention", () => attention(role, see, today, failed));
  const list: Item[] = Array.isArray(att) ? att : [];
  if (role === "admin" && failed.length) list.unshift({ code: "A0", level: "red", text: `Part of this view could not be loaded: ${failed.join(", ")}`, link: "" });
  out.attention = list;
  return out;
}

export async function ownerSummary(role: OwnerRole, see: OwnerSee) {
  return cached(summaryCache, `${role}:${+see.money}${+see.school}${+!!see.drawer}${+!!see.stock}${+!!see.calendar}${+!!see.sulimhaVat}`, 45000, () => build(role, see));
}

// The daily summary email (answer 4): the admin's figures as plain HTML, with no salary detail (none is in the summary)
export function dailySummaryHtml(s: any) {
  const rs = (v: number) => `Rs. ${Number(v ?? 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const t = s.today, m = t.modes;
  const line = (l: string, v: string) => `<tr><td style="padding:4px 10px;color:#5a4a3a;">${esc(l)}</td><td style="padding:4px 10px;text-align:right;font-weight:600;">${esc(v)}</td></tr>`;
  return `<div style="font-family:sans-serif;max-width:520px;margin:0 auto;padding:24px;background:#fdf8f0;border-radius:12px;">
    <h2 style="margin:0 0 4px;color:#1A0F0A;">LHC daily summary</h2><p style="margin:0 0 16px;color:#5a4a3a;font-size:13px;">${esc(s.dayBs)} (${esc(s.day)})</p>
    <table style="width:100%;border-collapse:collapse;background:white;border-radius:8px;">
      ${line("Net sales", rs(t.sales))}${line("Orders", String(t.orders))}${line("Average bill", rs(t.avgBill))}
      ${line("Same day last week", `${rs(t.lastWeek.sales)} (${t.lastWeek.change >= 0 ? "+" : ""}${rs(t.lastWeek.change)})`)}
      ${line("Cash", rs(m.cash))}${line("QR", rs(m.qr))}${line("Card (LHC)", rs(m.cardNabil + m.cardHbl + m.cardUnknown))}${line("Card (Sulimha)", rs(m.cardSulimha))}${line("Credit", rs(m.credit))}
      ${line("Drawer expected", rs(s.drawer.expected))}${s.profit ? line("Profit estimate", rs(s.profit.profit)) : ""}
      ${s.owedToLhc ? line("Owed to LHC", `${rs(s.owedToLhc.total)} (overdue ${rs(s.owedToLhc.overdue)})`) : ""}
    </table>
    <h3 style="margin:16px 0 6px;color:#1A0F0A;font-size:15px;">Needs attention</h3>
    ${(s.attention ?? []).length ? `<ul style="margin:0;padding-left:18px;color:#1A0F0A;font-size:13px;">${s.attention.map((a: any) => `<li>${esc(a.text)}</li>`).join("")}</ul>` : `<p style="font-size:13px;color:#5a4a3a;">Nothing.</p>`}
    <p style="margin-top:16px;font-size:11px;color:#7a6a5a;">Sent by ${SOFTWARE_NAME}</p>
  </div>`;
}

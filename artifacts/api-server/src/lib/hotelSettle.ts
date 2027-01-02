// Hotel: paying later, platform settlements and commissions (owner, 2026-12-06; migration 044).
// A deferred payment (OTA collect, agency credit, or the balance left on account at an admin check-out) is owed by its payer
// until a settlement covers it. What a payer owes on a booking = its deferred payments less the booking amounts of that
// payer's active settlements. A settlement is received in full (the commission is billed later: an open commission line) or
// net of commission (the deducted commission is recorded, already settled). One commission line per booking, due on the 15th
// (a setting) of the month after check-out, AD calendar months by default (owner, 2026-12-06).
// Nothing is posted: Sulimha's book (H2b) posts these documents later (owner's choice, 2026-12-06).
import { hotelReservationsTable, hotelPaymentsTable, hotelPlatformSettlementsTable, hotelPlatformSettlementLinesTable, hotelCommissionsTable, hotelChannelsTable, hotelSettingsTable } from "@workspace/db";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { HotelError, resEvent } from "./hotel";
import { r2, fmt, lockRes, OWED_MODES, PLATFORM_MODES, folioOf, invoiceLinesOf } from "./hotelFolio";
import { bsYearMonthOf, adOfBs } from "./fiscal";
import { isDay } from "./ledgerData";
import { nextVoucherNumber } from "./fiscal";
import { storedRate } from "./fx";

const num = (v: unknown) => (v == null ? 0 : Number(v));
const clean = (v: unknown, max: number): string | null => { const s = String(v ?? "").trim().slice(0, max); return s || null; };
const money = (v: unknown) => { const n = Number(v); return v === "" || v == null || !Number.isFinite(n) ? NaN : r2(n); };
async function rows(ex: any, q: any): Promise<any[]> { const r = await ex.execute(q); return ((r as any).rows ?? r) as any[]; }
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
// Migration 045: a payout or a payment in US dollars. The rate is NRB's selling rate of the day (the latest earlier day when
// NRB has none, "carried"); another rate needs a reason. The route fetches a missing day before the transaction opens.
export async function usdOf(ex: any, b: any, day: string, what: string) {
  const currency = b?.currency === "USD" ? "USD" : "NPR";
  if (currency === "NPR") return { currency, usdAmount: null as number | null, usdRate: null as number | null, usdRateDay: null as string | null, usdRateReason: null as string | null, npr: null as number | null };
  const usdAmount = money(b?.usdAmount);
  if (!(usdAmount > 0)) throw new HotelError(400, `Enter the US dollars ${what}.`);
  const nrb = await storedRate(day, "USD", ex);
  const typed = b?.usdRate === undefined || b?.usdRate === null || b?.usdRate === "" ? null : Number(b.usdRate);
  if (typed != null && !(typed > 0 && typed < 10000)) throw new HotelError(400, "Enter the rate in rupees per US dollar.");
  const reason = clean(b?.usdRateReason, 300);
  const rate = typed ?? (nrb ? Number(nrb.sell) : null);
  if (rate == null) throw new HotelError(400, `No NRB rate is stored for ${day} or earlier. Enter the USD rate (USD rate tab), or type the rate here with a reason.`);
  const other = typed != null && (!nrb || Math.abs(typed - Number(nrb.sell)) > 0.00005);
  if (other && !reason) throw new HotelError(400, `The rate Rs. ${typed} is not NRB's selling rate${nrb ? ` (Rs. ${nrb.sell})` : ""}. Give the reason.`);
  return { currency, usdAmount, usdRate: rate, usdRateDay: other ? null : (nrb!.carriedFrom ?? nrb!.day) as string, usdRateReason: other ? reason : null, npr: r2(usdAmount * rate) };
}
const fyDate = (day: string) => new Date(`${day}T06:00:00Z`); // the voucher's fiscal year follows its own day

export const PAYER_KINDS = ["guest", "ota", "agency", "company", "other"] as const;
export const SETTLE_BANKS = ["nabil", "hbl", "cash"] as const;
export const COMMISSION_BANKS = ["nabil", "hbl", "cash", "third_party"] as const;

// ── pure rules ──
// The payer of a deferred payment or a settlement: a channel (OTA, agency) or a typed name
export const payerKey = (channelId: number | null | undefined, payerName: string | null | undefined) =>
  channelId ? `ch:${channelId}` : `name:${String(payerName ?? "").trim().toLowerCase().replace(/\s+/g, " ")}`;

// A month's commission falls due on `dueDom` of the next month (owner: November's is due 15 December). basis 'ad' = the AD
// calendar month of the check-out day (the default); 'bs' = its BS month. Returns the month (YYYY-MM) and the due day.
export function commissionDue(checkoutDay: string, basis: string = "ad", dueDom = 15): { month: string; dueDay: string } {
  const pad = (n: number) => String(n).padStart(2, "0");
  if (basis === "bs") {
    const { year, month } = bsYearMonthOf(checkoutDay);
    const [ny, nm] = month === 12 ? [year + 1, 1] : [year, month + 1];
    return { month: `${year}-${pad(month)}`, dueDay: adOfBs(ny, nm, dueDom) };
  }
  const [y, m] = checkoutDay.split("-").map(Number);
  const [ny, nm] = m === 12 ? [y + 1, 1] : [y, m + 1];
  return { month: `${y}-${pad(m)}`, dueDay: `${ny}-${pad(nm)}-${pad(dueDom)}` };
}

// The payment state of a booking for the badge: Paid / Part paid / Unpaid / Owed by X (+ "Unpaid at check-out")
export type PayState = { state: "none" | "paid" | "part_paid" | "unpaid" | "owed"; label: string; unpaidAtCheckout: boolean; owed: number };
// the payment state badge of each booking (GET /hotel/payment-states, and with GET /hotel/today since fix-speed-2)
export async function paymentStates(db: any, today: string, ids: number[]): Promise<Record<number, PayState>> {
  const owed = await owedLines(db, today, ids);
  const out: Record<number, PayState> = {};
  for (const id of ids) {
    const f = await folioOf(db, id, { today }).catch(() => null);
    if (f) out[id] = paymentState(f, owed.filter(o => o.reservationId === id));
  }
  return out;
}

export function paymentState(f: { billable: boolean; balance: number; paid: number }, owedBy: { payerName: string; owed: number; onAccount: boolean }[]): PayState {
  const open = owedBy.filter(o => o.owed > 0.005);
  const owed = r2(open.reduce((t, o) => t + o.owed, 0));
  const unpaidAtCheckout = open.some(o => o.onAccount);
  if (!f.billable) return { state: "none", label: "", unpaidAtCheckout, owed };
  if (f.balance > 0.005) return f.paid > 0.005 ? { state: "part_paid", label: "Part paid", unpaidAtCheckout, owed } : { state: "unpaid", label: "Unpaid", unpaidAtCheckout, owed };
  if (owed > 0.005) return { state: "owed", label: `Owed by ${[...new Set(open.map(o => o.payerName))].join(", ")}`, unpaidAtCheckout, owed };
  return { state: "paid", label: "Paid", unpaidAtCheckout, owed };
}

// ── settings ──
export async function commissionSettings(ex: any) {
  const [s] = await ex.select({ d: hotelSettingsTable.commissionDueDay, b: hotelSettingsTable.commissionMonthBasis }).from(hotelSettingsTable).where(eq(hotelSettingsTable.id, 1));
  return { dueDom: s?.d ?? 15, basis: s?.b ?? "ad" };
}

// ── what each payer owes, per booking ──
export type OwedLine = { key: string; payerName: string; payerKind: string; channelId: number | null; reservationId: number; guest: string | null; room: string | null; bookingRef: string | null;
  resStatus: string; departure: string; deferred: number; settled: number; commissionDeducted: number; owed: number; dueDay: string; daysOverdue: number; onAccount: boolean };

export async function owedLines(ex: any, today: string, reservationIds?: number[]): Promise<OwedLine[]> {
  if (reservationIds && !reservationIds.length) return [];
  const only = reservationIds ? sql`AND r.id IN (${sql.join(reservationIds.map(i => sql`${i}`), sql`, `)})` : sql``;
  const pays = await rows(ex, sql`SELECT p.reservation_id, p.mode, p.channel_id, p.payer_kind, p.payer_name, p.due_day::text AS due_day, p.amount,
      r.departure::text AS departure, r.booking_ref, r.status AS res_status, c.name AS guest, t.name AS room, ch.name AS channel, ch.kind AS channel_kind
    FROM hotel_payments p JOIN hotel_reservations r ON r.id = p.reservation_id LEFT JOIN loyalty_customers c ON c.id = r.customer_id
    LEFT JOIN cafe_tables t ON t.id = r.table_id LEFT JOIN hotel_channels ch ON ch.id = p.channel_id
    WHERE p.status = 'active' AND p.kind IN ('deposit','payment') AND p.mode IN (${sql.join(OWED_MODES.map(m => sql`${m}`), sql`, `)}) ${only} ORDER BY p.id`);
  const settled = await rows(ex, sql`SELECT l.reservation_id, s.channel_id, s.payer_name, l.booking_amount, l.commission_deducted
    FROM hotel_platform_settlement_lines l JOIN hotel_platform_settlements s ON s.id = l.settlement_id JOIN hotel_reservations r ON r.id = l.reservation_id
    WHERE s.status = 'active' ${only}`);
  const out = new Map<string, OwedLine>();
  for (const p of pays) {
    const key = payerKey(p.channel_id, p.payer_name), k = `${key}|${p.reservation_id}`;
    const due = p.due_day ?? p.departure; // no due date: due on the check-out day (owner, 2026-12-06)
    const o = out.get(k) ?? { key, payerName: p.channel ?? p.payer_name ?? "Payer", payerKind: p.channel_kind ?? p.payer_kind ?? "other", channelId: p.channel_id ?? null, reservationId: p.reservation_id,
      guest: p.guest, room: p.room, bookingRef: p.booking_ref, resStatus: p.res_status, departure: p.departure, deferred: 0, settled: 0, commissionDeducted: 0, owed: 0, dueDay: due, daysOverdue: 0, onAccount: false };
    o.deferred = r2(o.deferred + num(p.amount));
    if (due < o.dueDay) o.dueDay = due;
    if (p.mode === "on_account") o.onAccount = true;
    out.set(k, o);
  }
  for (const s of settled) {
    const o = out.get(`${payerKey(s.channel_id, s.payer_name)}|${s.reservation_id}`);
    if (!o) continue; // a settlement always follows a deferred payment (checked when it is saved, and on a payment's void)
    o.settled = r2(o.settled + num(s.booking_amount));
    o.commissionDeducted = r2(o.commissionDeducted + num(s.commission_deducted));
  }
  for (const o of out.values()) { o.owed = r2(o.deferred - o.settled); o.daysOverdue = o.owed > 0.005 ? Math.max(0, daysBetween(o.dueDay, today)) : 0; }
  return [...out.values()];
}

// Receivables by payer (Hotel > Receivables): one line per booking still owed
export async function receivablesByPayer(ex: any, today: string) {
  const lines = (await owedLines(ex, today)).filter(l => l.owed > 0.005);
  const groups = new Map<string, { key: string; payerName: string; payerKind: string; channelId: number | null; owed: number; overdue: number; lines: OwedLine[] }>();
  for (const l of lines.sort((a, b) => a.dueDay.localeCompare(b.dueDay) || a.reservationId - b.reservationId)) {
    const g = groups.get(l.key) ?? { key: l.key, payerName: l.payerName, payerKind: l.payerKind, channelId: l.channelId, owed: 0, overdue: 0, lines: [] };
    g.owed = r2(g.owed + l.owed);
    if (l.daysOverdue > 0) g.overdue = r2(g.overdue + l.owed);
    g.lines.push(l);
    groups.set(l.key, g);
  }
  const list = [...groups.values()].sort((a, b) => b.owed - a.owed);
  return { today, groups: list, total: r2(list.reduce((t, g) => t + g.owed, 0)), overdue: r2(list.reduce((t, g) => t + g.overdue, 0)) };
}

// ── commissions ──
const pctOf = (resPct: unknown, chPct: unknown) => (resPct != null ? num(resPct) : chPct != null ? num(chPct) : null);

async function liveCommissions(ex: any, reservationIds: number[]) {
  if (!reservationIds.length) return [];
  return ex.select().from(hotelCommissionsTable).where(and(inArray(hotelCommissionsTable.reservationId, reservationIds), ne(hotelCommissionsTable.status, "void")));
}

// At check-out of a booking where the hotel collected (the guest paid Sulimha), the platform bills its commission later: an
// open line, the channel's % of the ROOM invoice: the room nights invoiced, VAT inside, after credit notes (owner, 2026-12-11:
// never the extras). Nothing when no % is set or a line exists already.
export const roomInvoicedOpen = async (tx: any, reservationId: number) =>
  r2((await invoiceLinesOf(tx, reservationId)).filter((l: any) => l.kind === "night").reduce((t: number, l: any) => t + Math.max(0, l.left), 0));
export async function commissionAtCheckout(tx: any, reservationId: number, checkoutDay: string, user: string) {
  const r = await lockRes(tx, reservationId);
  const invoicedOpen = await roomInvoicedOpen(tx, reservationId);
  if (r.collectModel !== "hotel_collects") return null;
  const [ch] = await tx.select().from(hotelChannelsTable).where(eq(hotelChannelsTable.id, r.channelId));
  if (!ch || !["ota", "agency"].includes(ch.kind)) return null;
  const pct = pctOf(r.commissionPct, ch.commissionPct);
  const amount = pct == null ? 0 : r2((invoicedOpen * pct) / 100);
  if (!(amount > 0) || (await liveCommissions(tx, [reservationId])).length) return null;
  const s = await commissionSettings(tx);
  const due = commissionDue(checkoutDay, s.basis, s.dueDom);
  const [c] = await tx.insert(hotelCommissionsTable).values({ reservationId, channelId: ch.id, month: due.month, pct: String(pct), amount: String(amount), mode: "full_pay_bill_later", dueDay: due.dueDay, createdBy: user, createdAt: new Date() }).returning();
  await resEvent(tx, reservationId, "commission_recorded", { amount, pct, dueDay: due.dueDay }, user);
  return c;
}

// A commission typed by hand (a channel with no %, or after a void): accountant or admin, one live line per booking
export async function addCommission(tx: any, b: any, user: string) {
  const r = await lockRes(tx, Number(b?.reservationId));
  const [ch] = await tx.select().from(hotelChannelsTable).where(eq(hotelChannelsTable.id, r.channelId));
  if (!ch || !["ota", "agency"].includes(ch.kind)) throw new HotelError(400, "Commission is only for a booking made through an OTA or an agency.");
  if ((await liveCommissions(tx, [r.id])).length) throw new HotelError(409, "This booking already has its commission line. Void it first to enter another amount.");
  const amount = money(b?.amount);
  if (!(amount > 0)) throw new HotelError(400, "Enter the commission amount.");
  const reason = clean(b?.overrideReason, 300);
  if (!reason) throw new HotelError(400, "Give the reason for entering the commission by hand (for example, the platform's commission invoice number).");
  const s = await commissionSettings(tx);
  const due = commissionDue(r.departure, s.basis, s.dueDom);
  const [c] = await tx.insert(hotelCommissionsTable).values({ reservationId: r.id, channelId: ch.id, month: due.month, pct: null, amount: String(amount), overrideReason: reason, mode: "full_pay_bill_later", dueDay: due.dueDay, createdBy: user, createdAt: new Date() }).returning();
  await resEvent(tx, r.id, "commission_recorded", { amount, reason, dueDay: due.dueDay }, user);
  return c;
}

export async function payCommission(tx: any, id: number, b: any, user: string, today: string) {
  const [c] = await tx.select().from(hotelCommissionsTable).where(eq(hotelCommissionsTable.id, id)).for("update");
  if (!c) throw new HotelError(404, "Commission not found.");
  if (c.status !== "open") throw new HotelError(400, c.status === "paid" ? "That commission is already paid." : "That commission is void.");
  const bank = String(b?.bank ?? "");
  if (!(COMMISSION_BANKS as readonly string[]).includes(bank)) throw new HotelError(400, "Choose how it was paid: Nabil, HBL, cash, or a third party's card.");
  const day = isDay(b?.day) ? b.day : today;
  if (day > today) throw new HotelError(400, "The payment day cannot be in the future.");
  const reference = clean(b?.reference, 120);
  if (bank === "third_party" && !reference) throw new HotelError(400, "Paid by a third party: enter who paid and the commission invoice number.");
  const usd = await usdOf(tx, b, day, "paid");
  const amount = num(c.amount), paidNpr = usd.npr ?? amount, paidFx = r2(paidNpr - amount);
  if (usd.currency === "USD" && Math.abs(paidFx) > amount * 0.1) throw new HotelError(400, `US$ ${fmt(usd.usdAmount!)} at Rs. ${usd.usdRate} is Rs. ${fmt(paidNpr)}, more than 10% away from the commission (Rs. ${fmt(amount)}). Check the amount and the rate.`);
  const paymentNo = await nextVoucherNumber(tx, "SDCP", "SD-CP", fyDate(day)); // last, after every check (gap-free)
  await tx.update(hotelCommissionsTable).set({ status: "paid", paidDay: day, paidBank: bank, paidReference: reference, paidBy: user, paidAt: new Date(), paymentNo,
    paidCurrency: usd.currency, paidUsdAmount: usd.usdAmount == null ? null : String(usd.usdAmount), paidUsdRate: usd.usdRate == null ? null : String(usd.usdRate), paidUsdRateDay: usd.usdRateDay,
    paidUsdRateReason: usd.usdRateReason, paidNpr: String(paidNpr), paidFxDifference: String(paidFx) }).where(eq(hotelCommissionsTable.id, id));
  await resEvent(tx, c.reservationId, "commission_paid", { commissionId: id, paymentNo, amount, paidNpr, bank, day, ...(usd.currency === "USD" ? { usd: usd.usdAmount, rate: usd.usdRate } : {}) }, user);
  return { success: true, paymentNo };
}

export async function voidCommission(tx: any, id: number, reason: string | null, user: string) {
  if (!reason) throw new HotelError(400, "Give the reason for voiding it.");
  const [c] = await tx.select().from(hotelCommissionsTable).where(eq(hotelCommissionsTable.id, id)).for("update");
  if (!c) throw new HotelError(404, "Commission not found.");
  if (c.status === "void") throw new HotelError(400, "That commission is already void.");
  if (c.mode === "deducted" && c.settlementId) {
    const [s] = await tx.select({ status: hotelPlatformSettlementsTable.status }).from(hotelPlatformSettlementsTable).where(eq(hotelPlatformSettlementsTable.id, c.settlementId));
    if (s?.status === "active") throw new HotelError(400, "This commission was deducted by a settlement. Void the settlement instead (it voids its commission too).");
  }
  await tx.update(hotelCommissionsTable).set({ status: "void", voidReason: reason, voidedBy: user, voidedAt: new Date() }).where(eq(hotelCommissionsTable.id, id));
  await resEvent(tx, c.reservationId, "commission_voided", { commissionId: id, amount: num(c.amount), reason }, user);
  return { success: true };
}

// Commission lines, newest month first (Hotel > Commissions groups them by month and platform)
export async function commissionList(ex: any, today: string, status?: string) {
  const list = await rows(ex, sql`SELECT k.id, (SELECT count(*)::int FROM hotel_print_log g WHERE g.doc_type = 'commission_payment' AND g.doc_id = k.id) AS prints, k.reservation_id, k.channel_id, ch.name AS channel, k.settlement_id, k.month, k.pct, k.amount, k.override_reason, k.mode, k.due_day::text AS due_day,
      k.status, k.paid_day::text AS paid_day, k.paid_bank, k.paid_reference, k.paid_by, k.void_reason, k.created_by, k.payment_no, k.paid_currency, k.paid_usd_amount, k.paid_usd_rate, k.paid_npr, k.paid_fx_difference, r.booking_ref, r.departure::text AS departure, c.name AS guest, t.name AS room
    FROM hotel_commissions k JOIN hotel_reservations r ON r.id = k.reservation_id LEFT JOIN hotel_channels ch ON ch.id = k.channel_id
    LEFT JOIN loyalty_customers c ON c.id = r.customer_id LEFT JOIN cafe_tables t ON t.id = r.table_id ORDER BY k.month DESC, ch.name, k.id`);
  const s = await commissionSettings(ex);
  const lines = list.map(k => ({ id: k.id, prints: k.prints, reservationId: k.reservation_id, channelId: k.channel_id, channel: k.channel, settlementId: k.settlement_id, month: k.month, pct: k.pct == null ? null : num(k.pct),
    amount: num(k.amount), overrideReason: k.override_reason, mode: k.mode, dueDay: k.due_day, status: k.status, paidDay: k.paid_day, paidBank: k.paid_bank, paidReference: k.paid_reference, paidBy: k.paid_by,
    voidReason: k.void_reason, paymentNo: k.payment_no, paidCurrency: k.paid_currency, paidUsdAmount: k.paid_usd_amount == null ? null : num(k.paid_usd_amount),
    paidUsdRate: k.paid_usd_rate == null ? null : num(k.paid_usd_rate), paidNpr: k.paid_npr == null ? null : num(k.paid_npr), paidFxDifference: k.paid_fx_difference == null ? null : num(k.paid_fx_difference),
    bookingRef: k.booking_ref, departure: k.departure, guest: k.guest, room: k.room,
    overdue: k.status === "open" && k.due_day < today, daysOverdue: k.status === "open" ? Math.max(0, daysBetween(k.due_day, today)) : 0 }));
  const live = lines.filter(l => l.status !== "void"); // the totals cover every line, whatever the filter shows
  const shown = status && ["open", "paid", "void"].includes(status) ? lines.filter(l => l.status === status) : lines;
  return { today, basis: s.basis, dueDom: s.dueDom, lines: shown,
    totals: { open: r2(live.filter(l => l.status === "open").reduce((t, l) => t + l.amount, 0)), paid: r2(live.filter(l => l.status === "paid").reduce((t, l) => t + l.amount, 0)),
      overdue: r2(live.filter(l => l.overdue).reduce((t, l) => t + l.amount, 0)), all: r2(live.reduce((t, l) => t + l.amount, 0)) } };
}

// ── settlements ──
export async function createSettlement(tx: any, b: any, user: string, today: string) {
  const receivedAs = b?.receivedAs === "net" || b?.receivedAs === "full" ? b.receivedAs : null;
  if (!receivedAs) throw new HotelError(400, "Was it received in full, or net of commission?");
  const bank = String(b?.bank ?? "");
  if (!(SETTLE_BANKS as readonly string[]).includes(bank)) throw new HotelError(400, "Choose where the money went: Nabil, HBL or cash.");
  const day = isDay(b?.day) ? b.day : today;
  if (day > today) throw new HotelError(400, "The day cannot be in the future.");
  const usd = await usdOf(tx, b, day, "received");
  const amountReceived = usd.npr ?? money(b?.amountReceived); // the NPR the bank received (USD x rate for a payout in dollars)
  if (!(amountReceived > 0)) throw new HotelError(400, "Enter the amount received.");
  const reference = clean(b?.reference, 120);
  let channelId: number | null = b?.channelId ? Number(b.channelId) : null, payerName = clean(b?.payerName, 120);
  let channelKind: string | null = null;
  if (channelId) {
    const [ch] = await tx.select().from(hotelChannelsTable).where(eq(hotelChannelsTable.id, channelId));
    if (!ch) throw new HotelError(400, "Platform not found.");
    channelKind = ch.kind; payerName = null;
  } else if (!payerName) throw new HotelError(400, "Choose the platform, or type who paid.");
  const isPlatform = channelKind === "ota" || channelKind === "agency";
  if (receivedAs === "net" && !isPlatform) throw new HotelError(400, "Only an OTA or an agency pays net of commission.");

  const asked: { reservationId: number; bookingAmount: number; commission: number | null }[] = (Array.isArray(b?.lines) ? b.lines : [])
    .map((l: any) => ({ reservationId: Number(l?.reservationId), bookingAmount: money(l?.bookingAmount), commission: l?.commission === undefined || l?.commission === null || l?.commission === "" ? null : money(l.commission) }));
  if (!asked.length) throw new HotelError(400, "Tick the bookings this payment covers.");
  if (new Set(asked.map(a => a.reservationId)).size !== asked.length) throw new HotelError(400, "Each booking once per settlement.");
  asked.sort((a, c) => a.reservationId - c.reservationId);
  const resRows = new Map<number, any>();
  for (const a of asked) resRows.set(a.reservationId, await lockRes(tx, a.reservationId)); // in id order: two settlements never deadlock

  const key = payerKey(channelId, payerName);
  const owed = new Map((await owedLines(tx, today, asked.map(a => a.reservationId))).filter(o => o.key === key).map(o => [o.reservationId, o]));
  if (!channelId && owed.size) payerName = [...owed.values()][0].payerName; // stored as the receivable spells it, not as typed
  const existing = new Set((await liveCommissions(tx, asked.map(a => a.reservationId))).map((c: any) => c.reservationId));
  const chPct = new Map<number, unknown>();
  if (isPlatform) { const [ch] = await tx.select().from(hotelChannelsTable).where(eq(hotelChannelsTable.id, channelId!)); chPct.set(channelId!, ch.commissionPct); }
  const reason = clean(b?.overrideReason, 300);
  const lines: { reservationId: number; bookingAmount: number; commission: number; billLater: number; pct: number | null; typed: boolean }[] = [];
  for (const a of asked) {
    const o = owed.get(a.reservationId);
    if (!(a.bookingAmount > 0)) throw new HotelError(400, `Booking #${a.reservationId}: enter the amount this payment covers.`);
    if (!o || o.owed < 0.005) throw new HotelError(400, `Booking #${a.reservationId}: nothing is owed by this payer on it.`);
    if (a.bookingAmount > o.owed + 0.005) throw new HotelError(400, `Booking #${a.reservationId}: the payer owes Rs. ${fmt(o.owed)}, not Rs. ${fmt(a.bookingAmount)}.`, { reservationId: a.reservationId, owed: o.owed });
    const r = resRows.get(a.reservationId);
    const pct = isPlatform ? pctOf(r.commissionPct, chPct.get(channelId!)) : null;
    let commission = 0, billLater = 0, typed = false;
    if (isPlatform && receivedAs === "net") {
      const fromPct = pct == null ? null : r2((a.bookingAmount * pct) / 100);
      commission = a.commission ?? fromPct ?? NaN;
      if (!Number.isFinite(commission) || commission < 0) throw new HotelError(400, `Booking #${a.reservationId}: enter the commission deducted (no % is set for this platform).`);
      if (commission > a.bookingAmount) throw new HotelError(400, `Booking #${a.reservationId}: the commission is more than the booking amount.`);
      if (commission > 0 && existing.has(a.reservationId)) throw new HotelError(409, `Booking #${a.reservationId}: its commission is already recorded. Enter 0 commission on this line.`);
      typed = a.commission != null && fromPct != null && Math.abs(a.commission - fromPct) > 0.005;
    } else if (isPlatform && !existing.has(a.reservationId)) {
      // received in full: the platform bills its commission later, on the whole amount it collected for the booking
      const fromPct = pct == null ? null : r2((o.deferred * pct) / 100);
      billLater = a.commission ?? fromPct ?? NaN;
      if (!Number.isFinite(billLater) || billLater < 0) throw new HotelError(400, `Booking #${a.reservationId}: enter the commission the platform will bill (no % is set for this platform), or 0.`);
      typed = a.commission != null && fromPct != null && Math.abs(a.commission - fromPct) > 0.005;
    }
    if (typed && !reason) throw new HotelError(400, `Booking #${a.reservationId}: the commission differs from the platform's ${pct}%. Give the reason.`);
    lines.push({ reservationId: a.reservationId, bookingAmount: a.bookingAmount, commission, billLater, pct, typed });
  }
  const expected = r2(lines.reduce((t, l) => t + l.bookingAmount - l.commission, 0));
  // in dollars the NPR differs from the bookings (their invoices were at other rates): the exchange difference, a gain or a loss.
  // More than 10% off is refused as a typing mistake.
  const fxDifference = usd.currency === "USD" ? r2(amountReceived - expected) : 0;
  if (usd.currency === "USD" && Math.abs(fxDifference) > expected * 0.1)
    throw new HotelError(400, `US$ ${fmt(usd.usdAmount!)} at Rs. ${usd.usdRate} is Rs. ${fmt(amountReceived)}, more than 10% away from what the ticked bookings come to (Rs. ${fmt(expected)}). Check the amount, the rate and the commission.`, { expected });
  if (usd.currency === "NPR" && Math.abs(expected - amountReceived) > 0.005)
    throw new HotelError(400, receivedAs === "net" ? `The ticked bookings less their commission come to Rs. ${fmt(expected)}, but Rs. ${fmt(amountReceived)} was received.` : `The ticked bookings come to Rs. ${fmt(expected)}, but Rs. ${fmt(amountReceived)} was received.`, { expected });

  // the number is taken last, after every check: a refusal never uses one (the series stays gap-free; a void keeps its number)
  const settlementNo = await nextVoucherNumber(tx, "SDST", "SD-ST", fyDate(day));
  const [s] = await tx.insert(hotelPlatformSettlementsTable).values({ settlementNo, channelId, payerName, receivedAs, bank, day, amountReceived: String(amountReceived), reference,
    currency: usd.currency, usdAmount: usd.usdAmount == null ? null : String(usd.usdAmount), usdRate: usd.usdRate == null ? null : String(usd.usdRate), usdRateDay: usd.usdRateDay, usdRateReason: usd.usdRateReason,
    fxDifference: String(fxDifference), createdBy: user }).returning();
  await tx.insert(hotelPlatformSettlementLinesTable).values(lines.map(l => ({ settlementId: s.id, reservationId: l.reservationId, bookingAmount: String(l.bookingAmount), commissionDeducted: String(l.commission) })));
  const cs = await commissionSettings(tx);
  for (const l of lines) {
    const r = resRows.get(l.reservationId);
    const amount = l.commission > 0 ? l.commission : l.billLater;
    if (amount > 0) {
      const due = commissionDue(r.departure, cs.basis, cs.dueDom);
      await tx.insert(hotelCommissionsTable).values({ reservationId: l.reservationId, channelId: channelId!, settlementId: s.id, month: due.month, pct: l.pct == null ? null : String(l.pct), amount: String(amount),
        overrideReason: l.typed ? reason : null, mode: l.commission > 0 ? "deducted" : "full_pay_bill_later", dueDay: due.dueDay, createdBy: user, createdAt: new Date(),
        ...(l.commission > 0 ? { status: "paid", paidDay: day, paidBy: user, paidAt: new Date() } : {}) });
    }
    await resEvent(tx, l.reservationId, "platform_settled", { settlementId: s.id, bookingAmount: l.bookingAmount, commission: l.commission || null, commissionToBill: l.billLater || null, bank, day }, user);
  }
  return { id: s.id as number, settlementNo };
}

// Void with a reason: the settlement stops counting, and in the same transaction its deducted commission lines are voided
// (paid -> void) and a commission it opened is voided; a commission already paid to the platform must be voided first.
export async function voidSettlement(tx: any, id: number, reason: string | null, user: string) {
  if (!reason) throw new HotelError(400, "Give the reason for voiding it.");
  const [s] = await tx.select().from(hotelPlatformSettlementsTable).where(eq(hotelPlatformSettlementsTable.id, id)).for("update");
  if (!s) throw new HotelError(404, "Settlement not found.");
  if (s.status !== "active") throw new HotelError(400, "That settlement is already void.");
  const lines = await tx.select().from(hotelPlatformSettlementLinesTable).where(eq(hotelPlatformSettlementLinesTable.settlementId, id));
  for (const resId of lines.map((l: any) => l.reservationId).sort((a: number, b: number) => a - b)) await lockRes(tx, resId);
  const comms = await tx.select().from(hotelCommissionsTable).where(and(eq(hotelCommissionsTable.settlementId, id), ne(hotelCommissionsTable.status, "void"))).for("update");
  const paidLater = comms.find((c: any) => c.mode === "full_pay_bill_later" && c.status === "paid");
  if (paidLater) throw new HotelError(409, `The commission of booking #${paidLater.reservationId} from this settlement is already paid to the platform. Void that commission first.`);
  const now = new Date();
  for (const c of comms) await tx.update(hotelCommissionsTable).set({ status: "void", voidReason: `Settlement #${id} voided: ${reason}`, voidedBy: user, voidedAt: now }).where(eq(hotelCommissionsTable.id, c.id));
  await tx.update(hotelPlatformSettlementsTable).set({ status: "void", voidReason: reason, voidedBy: user, voidedAt: now }).where(eq(hotelPlatformSettlementsTable.id, id));
  for (const l of lines) await resEvent(tx, l.reservationId, "platform_settlement_voided", { settlementId: id, bookingAmount: num(l.bookingAmount), reason }, user);
  return { success: true, commissionsVoided: comms.length };
}

export async function settlementList(ex: any, from: string, to: string) {
  const ss = await rows(ex, sql`SELECT s.id, s.channel_id, ch.name AS channel, s.payer_name, s.received_as, s.bank, s.day::text AS day, s.amount_received, s.reference, s.status, s.void_reason, s.created_by,
      s.settlement_no, s.currency, s.usd_amount, s.usd_rate, s.usd_rate_day::text AS usd_rate_day, s.usd_rate_reason, s.fx_difference,
      (SELECT count(*)::int FROM hotel_print_log g WHERE g.doc_type = 'settlement' AND g.doc_id = s.id) AS prints
    FROM hotel_platform_settlements s LEFT JOIN hotel_channels ch ON ch.id = s.channel_id WHERE s.day BETWEEN ${from} AND ${to} ORDER BY s.day, s.id`);
  const ls = ss.length ? await rows(ex, sql`SELECT l.settlement_id, l.reservation_id, l.booking_amount, l.commission_deducted, r.booking_ref, c.name AS guest
    FROM hotel_platform_settlement_lines l JOIN hotel_reservations r ON r.id = l.reservation_id LEFT JOIN loyalty_customers c ON c.id = r.customer_id
    WHERE l.settlement_id IN (${sql.join(ss.map(s => sql`${s.id}`), sql`, `)}) ORDER BY l.id`) : [];
  return ss.map(s => ({ id: s.id, channelId: s.channel_id, payer: s.channel ?? s.payer_name, receivedAs: s.received_as, bank: s.bank, day: s.day, amountReceived: num(s.amount_received), reference: s.reference,
    status: s.status, voidReason: s.void_reason, createdBy: s.created_by, settlementNo: s.settlement_no, currency: s.currency, usdAmount: s.usd_amount == null ? null : num(s.usd_amount),
    usdRate: s.usd_rate == null ? null : num(s.usd_rate), usdRateDay: s.usd_rate_day, usdRateReason: s.usd_rate_reason, fxDifference: num(s.fx_difference), prints: s.prints,
    lines: ls.filter(l => l.settlement_id === s.id).map(l => ({ reservationId: l.reservation_id, bookingRef: l.booking_ref, guest: l.guest, bookingAmount: num(l.booking_amount), commissionDeducted: num(l.commission_deducted) })) }));
}

// A deferred payment cannot be voided once a settlement covers it (what the payer owes would go below zero)
export async function refuseVoidOfSettled(tx: any, p: any, today: string) {
  if (!OWED_MODES.includes(p.mode)) return;
  const o = (await owedLines(tx, today, [p.reservationId])).find(x => x.key === payerKey(p.channelId, p.payerName));
  if (o && o.owed - num(p.amount) < -0.005) throw new HotelError(409, `A settlement already covers Rs. ${fmt(o.settled)} of what this payer owed on the booking. Void the settlement first.`);
}

// Owner, 2026-12-08: the balance due at check-out is either paid or recorded as owed by a named company, agency or other
// payer (the admin, with a due day and a reason). The line is an open receivable on Hotel > Receivables; check-out then passes.
export const OWED_BY_KINDS = ["company", "agency", "other"] as const;
export async function recordOwedBy(tx: any, reservationId: number, b: any, user: string, today: string) {
  const r = await lockRes(tx, reservationId);
  // checked out too (owner, 2026-12-11): a charge the admin added after check-out is paid or owed like any balance
  if (!["confirmed", "checked_in", "checked_out"].includes(r.status)) throw new HotelError(400, "Record who owes the balance on a confirmed, in-house or checked-out booking.");
  const payerKind = String(b?.payerKind ?? "");
  if (!(OWED_BY_KINDS as readonly string[]).includes(payerKind)) throw new HotelError(400, "Choose who owes the balance: a company, an agency or other.");
  const payerName = clean(b?.payerName, 120);
  if (!payerName) throw new HotelError(400, "Enter the name of who owes the balance.");
  const dueDay = b?.dueDay;
  if (!isDay(dueDay)) throw new HotelError(400, "Enter the day the balance is due.");
  if (dueDay < today) throw new HotelError(400, "The due day cannot be before today.");
  const reason = clean(b?.reason, 300);
  if (!reason) throw new HotelError(400, "Give the reason the balance is owed by them.");
  const f = await folioOf(tx, reservationId, { nightsBefore: today, today });
  if (f.pendingCount) throw new HotelError(400, "Issue the invoice first: the balance owed is what the invoices leave unpaid.");
  if (!(f.due > 0.005)) throw new HotelError(400, "Nothing is owed on the invoices.");
  const amount = r2(f.due);
  const [p] = await tx.insert(hotelPaymentsTable).values({ reservationId, kind: "payment", mode: "on_account", channelId: null, payerKind, payerName, dueDay, day: today, amount: String(amount), reason, createdBy: user }).returning();
  await resEvent(tx, reservationId, "owed_by_recorded", { amount, payerKind, payerName, dueDay, reason }, user);
  return { ...p, amount };
}

// Owner, 2026-12-08: when the OTA (or agency) collects, its share = the invoiced room nights (after credit notes). It is
// recorded as owed by that channel when the nights are invoiced, so it never blocks check-out; extras stay the guest's.
// shrink: also lower the line when the share fell (a credit note, a change of who collects), never below what is settled.
export async function syncOtaShare(tx: any, reservationId: number, user: string, today: string, shrink = false) {
  const r = await lockRes(tx, reservationId);
  if (r.collectModel !== "ota_collects") return;
  const [ch] = await tx.select().from(hotelChannelsTable).where(eq(hotelChannelsTable.id, r.channelId));
  if (!ch || !["ota", "agency"].includes(ch.kind)) return;
  const share = await roomInvoicedOpen(tx, reservationId); // the invoiced room nights only, never the extras
  const lines = (await tx.select().from(hotelPaymentsTable).where(and(eq(hotelPaymentsTable.reservationId, reservationId), eq(hotelPaymentsTable.status, "active"), inArray(hotelPaymentsTable.mode, PLATFORM_MODES))))
    .filter((p: any) => p.kind === "deposit" || p.kind === "payment");
  const recorded = r2(lines.reduce((t: number, p: any) => t + num(p.amount), 0));
  const mode = ch.kind === "ota" ? "ota_collect" : "agency_credit";
  const add = async (amount: number) => tx.insert(hotelPaymentsTable).values({ reservationId, kind: "payment", mode, channelId: ch.id, payerKind: ch.kind, payerName: ch.name, day: today,
    amount: String(amount), reason: `${ch.name}'s share: the invoiced room nights`, createdBy: user });
  if (share > recorded + 0.005) {
    await add(r2(share - recorded));
    await resEvent(tx, reservationId, "ota_share_recorded", { channel: ch.name, amount: r2(share - recorded), share }, user);
  } else if (shrink && share < recorded - 0.005) {
    const settled = r2((await owedLines(tx, today, [reservationId])).filter(o => o.channelId === ch.id).reduce((t, o) => t + o.settled, 0));
    const keep = Math.max(share, settled);
    if (keep >= recorded - 0.005) return;
    const now = new Date();
    for (const p of lines) await tx.update(hotelPaymentsTable).set({ status: "void", voidReason: `${ch.name}'s share is now Rs. ${fmt(keep)}`, voidedBy: user, voidedAt: now }).where(eq(hotelPaymentsTable.id, p.id));
    if (keep > 0.005) await add(r2(keep));
    await resEvent(tx, reservationId, "ota_share_lowered", { channel: ch.name, from: recorded, to: r2(keep), share }, user);
  }
}

// Who collects (owner, 2026-12-08). Confirmed or in-house: any time. Checked out: the admin, with a reason, and only while no
// settlement and no commission is recorded. Money already recorded under the old model is handled so the OTA and the hotel
// never both appear to have collected:
//  to "the OTA collects":   refused while the guest has paid Sulimha money (net of refunds) or a commission line is live;
//                           the OTA's share of the invoiced nights is then recorded as owed by the channel.
//  to "the hotel collects": refused while a settlement covers the OTA's share or a commission line is live; the OTA collect /
//                           agency credit lines are voided (the guest owes the nights again). A checked-out booking then gets
//                           its commission line, like any check-out where the hotel collected.
// Invoices are not touched: Sulimha invoices the guest either way.
export const NOT_PLATFORM = "Only a booking made through an OTA or an agency can be collected by the OTA. Change the channel first, or keep \"the hotel collects\".";
// mayAfter: the Hotel bookings action "Change who collects after check-out" (Build 11; before: the admin)
export async function changeCollectModel(tx: any, reservationId: number, to: string, mayAfter: boolean, reason: string | null, user: string, today: string) {
  if (!["ota_collects", "hotel_collects"].includes(to)) throw new HotelError(400, "Choose who collects the money.");
  const r = await lockRes(tx, reservationId);
  if (r.collectModel === to) return false;
  if (!["confirmed", "checked_in", "checked_out"].includes(r.status)) throw new HotelError(400, "Who collects can change on a confirmed, in-house or checked-out booking only.");
  if (r.status === "checked_out") {
    if (!mayAfter) throw new HotelError(403, "Your role cannot change who collects after check-out (Hotel: Change who collects after check-out). Ask the admin.");
    if (!reason) throw new HotelError(400, "Give the reason for changing who collects after check-out.");
    const [s] = await rows(tx, sql`SELECT count(*)::int AS n FROM hotel_platform_settlement_lines l JOIN hotel_platform_settlements s ON s.id = l.settlement_id
      WHERE s.status = 'active' AND l.reservation_id = ${reservationId}`);
    if (s.n) throw new HotelError(409, "A settlement is already recorded for this booking. Void it first.");
  }
  if ((await liveCommissions(tx, [reservationId])).length) throw new HotelError(409, "A commission line is already recorded for this booking. Void it first (Hotel > Commissions).");
  const f = await folioOf(tx, reservationId, { today });
  const [ch] = await tx.select().from(hotelChannelsTable).where(eq(hotelChannelsTable.id, r.channelId));
  let voided: number[] = [];
  if (to === "ota_collects") {
    if (!ch || !["ota", "agency"].includes(ch.kind)) throw new HotelError(400, NOT_PLATFORM);
    const realNet = r2(f.received - f.refunded - f.forfeited);
    if (realNet > 0.005) throw new HotelError(409, `The guest has paid Sulimha Rs. ${fmt(realNet)} on this booking, so the hotel collected. Refund it first, or keep "the hotel collects".`);
  } else {
    const live = f.payments.filter((p: any) => p.status === "active" && PLATFORM_MODES.includes(p.mode) && (p.kind === "deposit" || p.kind === "payment"));
    if ((await owedLines(tx, today, [reservationId])).some(o => o.channelId != null && o.settled > 0.005)) throw new HotelError(409, "A settlement already covers the OTA's share. Void the settlement first.");
    const now = new Date();
    for (const p of live) await tx.update(hotelPaymentsTable).set({ status: "void", voidReason: "Who collects changed: the hotel collects", voidedBy: user, voidedAt: now }).where(eq(hotelPaymentsTable.id, p.id));
    voided = live.map((p: any) => p.id);
  }
  await tx.update(hotelReservationsTable).set({ collectModel: to, updatedBy: user, updatedAt: new Date() }).where(eq(hotelReservationsTable.id, reservationId));
  await resEvent(tx, reservationId, "collect_model_changed", { from: r.collectModel, to, channel: ch?.name ?? null, ...(voided.length ? { voidedPayments: voided } : {}), ...(reason ? { reason } : {}) }, user);
  if (to === "ota_collects") await syncOtaShare(tx, reservationId, user, today);
  else if (r.status === "checked_out") await commissionAtCheckout(tx, reservationId, r.departure, user);
  return true;
}

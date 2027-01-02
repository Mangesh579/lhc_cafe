// Step 10 H2a (docs/specs/step10-hotel.md v3, section 6): Sulimha's folio, payments, invoices, credit notes and print log.
// Pure rules first (unit tested), then the helpers that run inside a route's transaction. No ledger row is written (H2b).
// Room nights are read from hotel_room_nights; an invoice freezes them as lines. A night or charge is "invoiced" while an
// invoice line for it still has an amount left after credit notes; a fully credited one goes back on the folio.
import { nepalDayOf } from "./bsCore";
import { hotelSettingsTable, hotelReservationsTable, hotelRoomNightsTable, hotelFolioLinesTable, hotelPaymentsTable, hotelInvoicesTable, hotelInvoiceLinesTable,
  hotelCreditNotesTable, hotelCreditNoteLinesTable, hotelPrintLogTable, hotelChannelsTable, loyaltyCustomersTable, cafeTablesTable, ordersTable, billPrintLogsTable } from "@workspace/db";
import { and, eq, asc, desc, inArray, sql } from "drizzle-orm";
import { HotelError } from "./hotel";
import { mayReprintDirectly, useApproval } from "./reprints";
import type { AuthRequest } from "../middlewares/auth";
import { nextVoucherNumber } from "./fiscal";
import { storedRate, fetchNrb, usdToNpr } from "./fx";
import { creditInvoices } from "./receivables";
import { goLiveDate } from "./sulimhaPaper";

// ── pure rules ──
// rounded to the paisa, half away from zero (never -0)
export const r2 = (n: number) => (Math.sign(n) * Math.round(Math.abs(n) * 100 + 1e-7)) / 100 || 0;

// A line's VAT (spec 6.2, A8). Sulimha's rates are final prices: VAT inside = amount x 13/113. A rate booked as "VAT not
// included" gets 13% on top. Before Sulimha's VAT date there is no VAT at all. amount = the line total with VAT.
export function vatSplit(amount: number, includesVat: boolean, vatOn: boolean) {
  if (!vatOn) return { amount: r2(amount), net: r2(amount), vat: 0 };
  if (includesVat) { const vat = r2((amount * 13) / 113); return { amount: r2(amount), net: r2(amount - vat), vat }; }
  const vat = r2(amount * 0.13);
  return { amount: r2(amount + vat), net: r2(amount), vat };
}

export const isForeign = (nationality: string | null | undefined) => !!nationality?.trim() && !["nepal", "nepali", "nepalese", "np"].includes(nationality.trim().toLowerCase());
export const ID_TYPES = ["passport", "citizenship", "driving_licence", "voter_id", "other"] as const;
export const ID_LABEL: Record<string, string> = { passport: "Passport", citizenship: "Citizenship", driving_licence: "Driving licence", voter_id: "Voter ID", other: "Other ID" };
export const MODE_LABEL: Record<string, string> = { cash: "Cash (Sulimha's cash box)", nabil_pos: "Sulimha Nabil POS", hbl_pos: "Sulimha HBL POS", nabil_qr: "Sulimha Nabil QR", hbl_qr: "Sulimha HBL QR",
  bank_transfer: "Bank transfer", ota_collect: "OTA collect (owed by the platform)", agency_credit: "Agency credit (owed by the agency)", on_account: "On account (balance left at check-out)" };
export const PLATFORM_MODES = ["ota_collect", "agency_credit"];
// money owed by someone else (a platform, or the payer named at an admin check-out with a balance): counts as paid on the
// folio, never money in hand, until a settlement covers it (lib/hotelSettle.ts, migration 044)
export const OWED_MODES = [...PLATFORM_MODES, "on_account"];

// The guest's nationality and ID from a request body (only the fields it carries)
export function readGuestId(b: any): { nationality?: string | null; idType?: string | null; idNo?: string | null } {
  const out: { nationality?: string | null; idType?: string | null; idNo?: string | null } = {};
  const txt = (v: unknown, max: number) => { const s = String(v ?? "").trim().slice(0, max); return s || null; };
  if (b?.nationality !== undefined) out.nationality = txt(b.nationality, 60);
  if (b?.idType !== undefined) {
    const t = txt(b.idType, 20);
    if (t && !(ID_TYPES as readonly string[]).includes(t)) throw new HotelError(400, "Choose the ID type: passport, citizenship, driving licence, voter ID or other.");
    out.idType = t;
  }
  if (b?.idNo !== undefined) out.idNo = txt(b.idNo, 40);
  return out;
}
// Owner, 2026-12-07 (replaces "foreigners only"): the main guest's ID (type and number) is needed at check-in for every
// guest, Nepali or foreign; children need none. Nationality stays optional. The screen asks for it in a dialog; the API refuses.
export function idProblem(g: { nationality?: string | null; idType?: string | null; idNo?: string | null }): string | null {
  return !g.idType || !g.idNo ? "The main guest's ID is needed to check in: choose the ID type (passport, citizenship, driving licence, voter ID or other) and enter its number." : null;
}

export { rupeesInWords } from "./words"; // moved to a pure file so the café print (web) uses the same words

// ── settings ──
export async function sulimha(ex: any) {
  const [s] = await ex.select().from(hotelSettingsTable).where(eq(hotelSettingsTable.id, 1));
  return {
    name: s?.sulimhaName ?? "Sulimha Durbar", address: s?.sulimhaAddress ?? "Sulimha-16, Pimbahal, Patan, Nepal", pan: s?.sulimhaPan ?? null,
    vatEnabled: !!s?.sulimhaVatEnabled, vatStartDate: (s?.sulimhaVatStartDate ?? null) as string | null,
  };
}
export const vatOnDay = (s: { vatEnabled: boolean; vatStartDate: string | null }, day: string) => s.vatEnabled && !!s.vatStartDate && s.vatStartDate <= day;

// The USD rate for an invoice dated `day` (spec 4.11, A6): NRB's selling rate of that day; a day not stored is fetched
// once; a day NRB has no rate for uses the latest earlier one (carried).
export async function invoiceRate(ex: any, day: string, fetchIfMissing: boolean) {
  let fx = await storedRate(day, "USD", ex);
  if (fetchIfMissing && (!fx || fx.carriedFrom)) {
    await fetchNrb(day, day, ex);
    fx = await storedRate(day, "USD", ex);
  }
  return fx;
}

// Before an invoice's transaction opens: a USD stay's rate for the day is fetched from NRB (a network call must never
// hold the reservation's row lock); the invoice then reads the stored rate
export async function prefetchInvoiceRate(ex: any, reservationId: number, today: string) {
  const usd = await ex.select({ n: hotelRoomNightsTable.night }).from(hotelRoomNightsTable)
    .where(and(eq(hotelRoomNightsTable.reservationId, reservationId), eq(hotelRoomNightsTable.currency, "USD"))).limit(1);
  if (usd.length) await invoiceRate(ex, today, true);
}

// ── the folio ──
const num = (v: unknown) => (v == null ? 0 : Number(v));

export async function lockRes(tx: any, id: number) {
  if (!Number.isInteger(id)) throw new HotelError(404, "Reservation not found.");
  const [r] = await tx.select().from(hotelReservationsTable).where(eq(hotelReservationsTable.id, id)).for("update");
  if (!r) throw new HotelError(404, "Reservation not found.");
  return r as typeof hotelReservationsTable.$inferSelect;
}

// Every invoice line of a reservation with what is left of it after credit notes
export async function invoiceLinesOf(ex: any, reservationId: number) {
  const rows = await ex.select({ l: hotelInvoiceLinesTable, invoiceNo: hotelInvoicesTable.invoiceNo, credited: sql<string>`COALESCE((SELECT SUM(c.amount) FROM hotel_credit_note_lines c WHERE c.invoice_line_id = hotel_invoice_lines.id), 0)` })
    .from(hotelInvoiceLinesTable).innerJoin(hotelInvoicesTable, eq(hotelInvoicesTable.id, hotelInvoiceLinesTable.invoiceId))
    .where(eq(hotelInvoicesTable.reservationId, reservationId)).orderBy(asc(hotelInvoiceLinesTable.id));
  return rows.map((x: any) => ({ ...x.l, invoiceNo: x.invoiceNo, amount: num(x.l.amount), credited: num(x.credited), left: r2(num(x.l.amount) - num(x.credited)) }));
}

// The nights of a reservation still invoiced (a line with an amount left), from a day on
export async function invoicedNights(ex: any, reservationId: number, fromDay?: string): Promise<string[]> {
  const lines = await invoiceLinesOf(ex, reservationId);
  return [...new Set(lines.filter((l: any) => l.kind === "night" && l.left > 0.005 && (!fromDay || l.night >= fromDay)).map((l: any) => String(l.night)))].sort() as string[];
}
export async function refuseInvoicedNights(ex: any, reservationId: number, nights: string[], what: string) {
  if (!nights.length) return;
  const inv = await invoicedNights(ex, reservationId);
  const hit = nights.filter(n => inv.includes(n));
  if (hit.length) throw new HotelError(409, `${what}: the night${hit.length === 1 ? "" : "s"} ${hit.join(", ")} ${hit.length === 1 ? "is" : "are"} already invoiced. Ask the accountant or the admin for a credit note for ${hit.length === 1 ? "it" : "them"} first.`, { invoicedNights: hit });
}

export type Folio = Awaited<ReturnType<typeof folioOf>>;

// The whole folio. nightsBefore: count only the nights before that day (check-out releases the rest).
export async function folioOf(ex: any, reservationId: number, opts: { nightsBefore?: string; today?: string } = {}) {
  const [x] = await ex.select({ r: hotelReservationsTable, guest: loyaltyCustomersTable.name, room: cafeTablesTable.name, channel: hotelChannelsTable.name, channelKind: hotelChannelsTable.kind })
    .from(hotelReservationsTable).leftJoin(loyaltyCustomersTable, eq(loyaltyCustomersTable.id, hotelReservationsTable.customerId))
    .leftJoin(cafeTablesTable, eq(cafeTablesTable.id, hotelReservationsTable.tableId)).leftJoin(hotelChannelsTable, eq(hotelChannelsTable.id, hotelReservationsTable.channelId))
    .where(eq(hotelReservationsTable.id, reservationId));
  if (!x) throw new HotelError(404, "Reservation not found.");
  const r = x.r;
  const invLines = await invoiceLinesOf(ex, reservationId);
  const liveNight = new Set(invLines.filter((l: any) => l.kind === "night" && l.left > 0.005).map((l: any) => String(l.night)));
  // a line stays billed while some of it is left after credit notes; a discount (a negative line) has a negative rest until a
  // full credit note takes it back with its charges (Build 2). Before 2026-12-15 a billed discount showed as "not billed yet"
  const liveLine = new Set(invLines.filter((l: any) => l.folioLineId != null && (l.amount < 0 ? l.left < -0.005 : l.left > 0.005)).map((l: any) => l.folioLineId));

  const nightRows = (await ex.select().from(hotelRoomNightsTable).where(eq(hotelRoomNightsTable.reservationId, reservationId)).orderBy(asc(hotelRoomNightsTable.night)))
    .filter((n: any) => !opts.nightsBefore || n.night < opts.nightsBefore);
  const nights = nightRows.map((n: any) => ({ night: n.night as string, rate: n.rate == null ? null : num(n.rate), currency: (n.currency ?? r.currency) as string, includesVat: n.includesVat ?? true, invoiced: liveNight.has(n.night) }));

  const lineRows = await ex.select().from(hotelFolioLinesTable).where(eq(hotelFolioLinesTable.reservationId, reservationId)).orderBy(asc(hotelFolioLinesTable.id));
  const reversed = new Set(lineRows.filter((l: any) => l.reversesId != null).map((l: any) => l.reversesId));
  const lines = lineRows.map((l: any) => ({ id: l.id, day: l.day, kind: l.kind, description: l.description, quantity: num(l.quantity), unitAmount: num(l.unitAmount), amount: num(l.amount),
    includesVat: l.includesVat, reversesId: l.reversesId, reason: l.reason, reversed: reversed.has(l.id), invoiced: liveLine.has(l.id), createdBy: l.createdBy, createdAt: l.createdAt }));
  // a reversed pair that was never invoiced cancels out and is not invoiced
  const pendingLines = lines.filter((l: any) => !l.invoiced && !(l.reversed && !liveLine.has(l.id)) && !(l.reversesId != null && !liveLine.has(l.reversesId)));

  const invoices = await ex.select().from(hotelInvoicesTable).where(eq(hotelInvoicesTable.reservationId, reservationId)).orderBy(asc(hotelInvoicesTable.id));
  const notes = invoices.length ? await ex.select().from(hotelCreditNotesTable).where(inArray(hotelCreditNotesTable.invoiceId, invoices.map((i: any) => i.id))).orderBy(asc(hotelCreditNotesTable.id)) : [];
  const goLive = invoices.length ? await goLiveDate(ex) : null;
  const invList = invoices.map((i: any) => {
    const credited = r2(notes.filter((n: any) => n.invoiceId === i.id).reduce((t: number, n: any) => t + num(n.total), 0));
    // owner, 2026-12-11: an invoice with no room night is an extras invoice (the room invoice holds the nights only)
    const extras = !invLines.some((l: any) => l.invoiceId === i.id && l.kind === "night");
    return { id: i.id, invoiceNo: i.invoiceNo, kind: i.kind, invoiceDate: i.invoiceDate, total: num(i.total), vat: num(i.vat), credited, open: r2(num(i.total) - credited), extras, test: isTestInvoice(i.invoiceDate, goLive) };
  });
  const invoicedOpen = r2(invList.reduce((t: number, i: any) => t + i.open, 0));

  const pays = await ex.select({ p: hotelPaymentsTable, channel: hotelChannelsTable.name }).from(hotelPaymentsTable).leftJoin(hotelChannelsTable, eq(hotelChannelsTable.id, hotelPaymentsTable.channelId))
    .where(eq(hotelPaymentsTable.reservationId, reservationId)).orderBy(asc(hotelPaymentsTable.id));
  const payments = pays.map((y: any) => ({ ...y.p, amount: num(y.p.amount), usdAmount: y.p.usdAmount == null ? null : num(y.p.usdAmount), channelName: y.channel }));
  const live = payments.filter((p: any) => p.status === "active");
  const sum = (f: (p: any) => boolean) => r2(live.filter(f).reduce((t: number, p: any) => t + p.amount, 0));
  const received = sum(p => (p.kind === "deposit" || p.kind === "payment") && !OWED_MODES.includes(p.mode));
  const platformOwes = sum(p => (p.kind === "deposit" || p.kind === "payment") && OWED_MODES.includes(p.mode));
  const refunded = sum(p => p.kind === "refund"), forfeited = sum(p => p.kind === "forfeit");
  const paid = r2(received + platformOwes - refunded - forfeited);

  // what is not invoiced yet, in NPR (a USD night at the latest stored rate: an estimate until invoiced)
  const pendingNights = nights.filter((n: any) => !n.invoiced);
  const unpriced = pendingNights.filter((n: any) => n.rate == null).length;
  const usdPending = r2(pendingNights.filter((n: any) => n.rate != null && n.currency === "USD").reduce((t: number, n: any) => t + n.rate, 0));
  const fx = usdPending ? await storedRate(opts.today ?? nepalDayOf(), "USD", ex) : null;
  // owner, 2026-12-11: while Sulimha's VAT is on, every pending extra is counted with 13% on top (the default choice at
  // "Invoice extras", whatever the line's own flag), line by line as the invoice does; a "+ VAT" night likewise
  const vatOn = vatOnDay(await sulimha(ex), opts.today ?? nepalDayOf());
  const nprOf = (n: any) => n.currency === "USD" ? (fx ? usdToNpr(n.rate, fx.sell) : 0) : n.rate;
  const pendingVat = !vatOn ? 0 : r2(pendingNights.filter((n: any) => n.rate != null && !n.includesVat).reduce((t: number, n: any) => t + r2(nprOf(n) * 0.13), 0)
    + pendingLines.reduce((t: number, l: any) => t + r2(l.amount * 0.13), 0));
  const pending = r2(pendingNights.filter((n: any) => n.rate != null && n.currency !== "USD").reduce((t: number, n: any) => t + n.rate, 0)
    + (fx ? usdToNpr(usdPending, fx.sell) : 0) + pendingLines.reduce((t: number, l: any) => t + l.amount, 0) + pendingVat);
  const due = r2(invoicedOpen - paid);

  // café extras: today's credit bills on the guest, paid at LHC; shown here only (owner, 2026-12-02)
  let cafeExtras: any[] = [];
  if (r.stayId) {
    const orders = await ex.select({ id: ordersTable.id, invoiceNumber: ordersTable.invoiceNumber, total: ordersTable.totalAmount, paymentStatus: ordersTable.paymentStatus, createdAt: ordersTable.createdAt })
      .from(ordersTable).where(and(eq(ordersTable.roomStayId, r.stayId), eq(ordersTable.stayCharge, "extra"))).orderBy(asc(ordersTable.id));
    const inv = new Map((await creditInvoices({ orderIds: orders.filter((o: any) => o.paymentStatus === "paid").map((o: any) => o.id) }, ex)).map(i => [i.orderId, i]));
    // Bills panel (owner, 2026-12-13): each café bill's reprints so far (bill_print_logs; a reprint is the admin's, as in the Order log)
    const reprints = new Map(orders.length ? (await ex.select({ orderId: billPrintLogsTable.orderId, n: sql<number>`count(*)::int` }).from(billPrintLogsTable)
      .where(inArray(billPrintLogsTable.orderId, orders.map((o: any) => o.id))).groupBy(billPrintLogsTable.orderId)).map((x: any) => [x.orderId, Number(x.n)]) : []);
    cafeExtras = orders.map((o: any) => ({ orderId: o.id, invoiceNumber: o.invoiceNumber, total: num(o.total), outstanding: o.paymentStatus === "paid" ? (inv.get(o.id)?.outstanding ?? 0) : num(o.total), at: o.createdAt,
      paid: o.paymentStatus === "paid", reprints: reprints.get(o.id) ?? 0 }));
  }

  // Bills panel and the guest statement (owner, 2026-12-13): Sulimha's payments are on the booking, not on an invoice, so
  // each invoice shows as paid oldest first (display only; nothing is stored or posted)
  let left = paid;
  for (const i of [...invList].sort((a: any, b: any) => a.id - b.id) as any[]) { const covered = Math.min(i.open, Math.max(left, 0)); left = r2(left - covered); i.unpaid = r2(i.open - covered); }

  // how often each document was printed (0 = the original is still to print; after that a reprint is the admin's)
  const docs = [...invList.map((i: any) => ["invoice", i.id]), ...notes.map((n: any) => ["credit_note", n.id]), ...payments.filter((p: any) => p.receiptNo).map((p: any) => ["receipt", p.id])] as [string, number][];
  const printed = new Map<string, number>();
  if (docs.length) {
    const pr = await ex.select({ docType: hotelPrintLogTable.docType, docId: hotelPrintLogTable.docId, n: sql<number>`count(*)::int` }).from(hotelPrintLogTable)
      .where(inArray(hotelPrintLogTable.docId, docs.map(d => d[1]))).groupBy(hotelPrintLogTable.docType, hotelPrintLogTable.docId);
    for (const x of pr) printed.set(`${x.docType}:${x.docId}`, Number(x.n));
  }
  const prints = (type: string, id: number) => printed.get(`${type}:${id}`) ?? 0;
  for (const i of invList as any[]) i.prints = prints("invoice", i.id);
  for (const p of payments as any[]) p.prints = p.receiptNo ? prints("receipt", p.id) : 0;

  const billable = nights.some((n: any) => n.rate != null) || lines.length > 0 || live.length > 0 || invoices.length > 0;
  return {
    reservationId, today: opts.today ?? nepalDayOf(), status: r.status, guestName: x.guest, room: x.room, channelName: x.channel, channelKind: x.channelKind, collectModel: r.collectModel, currency: r.currency,
    stayId: r.stayId, nationality: r.nationality, idType: r.idType, idNo: r.idNo,
    nights, lines, pendingLines, invoices: invList, creditNotes: notes.map((n: any) => ({ id: n.id, noteNo: n.noteNo, invoiceId: n.invoiceId, noteDate: n.noteDate, kind: n.kind, reason: n.reason, total: num(n.total), vat: num(n.vat), prints: prints("credit_note", n.id) })),
    payments, cafeExtras,
    unpriced, pendingCount: pendingNights.length + pendingLines.length, pendingNights: pendingNights.length, pendingExtras: pendingLines.length, pending, pendingVat, vatOn, usdEstimate: fx ? { sell: fx.sell, day: fx.carriedFrom ?? fx.day } : null,
    invoiced: invoicedOpen, received, platformOwes, refunded, forfeited, paid, due, balance: r2(due + pending), held: heldOf(received - refunded - forfeited, platformOwes, invoicedOpen), billable,
  };
}

// Money Sulimha holds for a booking (fix pack 2026-12-03): what it actually received (cash, POS, QR, bank) less refunds and
// kept deposits, less the part of the open invoices the platform's share (OTA collect, agency credit) does not cover. A
// platform's share is owed to Sulimha, never money in hand, so it can never be refunded or kept.
export const heldOf = (receivedNet: number, platform: number, invoicedOpen: number) => r2(Math.max(0, receivedNet - Math.max(0, invoicedOpen - platform)));

// ── check-out (spec 6.3): every night slept and every charge is invoiced, and the guest owes nothing ──
// Owner, 2026-12-08: no one, the admin included, checks out with a balance. The desk takes the payment, or the admin records
// who owes it (POST /hotel/reservations/:id/owed-by): that on_account line counts as paid here, like an OTA's share.
export async function checkoutProblem(tx: any, reservationId: number, today: string): Promise<string | null> {
  const late = await invoicedNights(tx, reservationId, today);
  if (late.length) return `The night${late.length === 1 ? "" : "s"} ${late.join(", ")} ${late.length === 1 ? "is" : "are"} invoiced but the guest leaves today. Ask the accountant or the admin for a credit note first.`;
  const f = await folioOf(tx, reservationId, { nightsBefore: today, today });
  if (!f.billable) return null;
  if (f.unpriced) return `${f.unpriced} night${f.unpriced === 1 ? " has" : "s have"} no rate. Set the rate, then issue the invoice before check-out.`;
  if (f.pendingNights) return `Issue the room invoice before check-out: ${f.pendingNights} night${f.pendingNights === 1 ? " is" : "s are"} not invoiced yet.`;
  if (f.pendingExtras) return `Invoice the extras first: ${f.pendingExtras} charge${f.pendingExtras === 1 ? " is" : "s are"} not invoiced yet.`;
  if (f.due < -0.005) return `The guest has paid Rs. ${fmt(-f.due)} more than the invoices. Refund it (the admin or a supervisor) before check-out.`;
  if (f.due > 0.005) return `The guest owes Rs. ${fmt(f.due)} on the invoice${f.invoices.length > 1 ? "s" : ""}. Take the payment, or record who owes it (the admin), before check-out.`;
  return null;
}
export const fmt = (n: number) => r2(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// ── the invoices (owner, 2026-12-11): the room invoice holds the room nights only (their rates include VAT); the extras
// invoice (b.extras) holds the folio charges only, and at issue the desk says whether 13% is added on top (b.addVat, the
// default while Sulimha's VAT is on) or is already inside. With VAT off nothing is added. Same number series for both.
export async function issueInvoice(tx: any, reservationId: number, b: any, user: string, today: string) {
  const extrasInvoice = b?.extras === true;
  const r = await lockRes(tx, reservationId);
  if (!["confirmed", "checked_in", "checked_out"].includes(r.status)) throw new HotelError(400, "A cancelled booking or a no-show is not invoiced. Keep or refund its deposit instead.");
  const s = await sulimha(tx);
  if (!s.pan) throw new HotelError(400, "Enter Sulimha's PAN first (Hotel > Settings).");
  const f = await folioOf(tx, reservationId, { today });
  const nights = extrasInvoice ? [] : f.nights.filter((n: any) => !n.invoiced);
  const extras = extrasInvoice ? f.pendingLines : [];
  const unpriced = nights.filter((n: any) => n.rate == null);
  if (unpriced.length) throw new HotelError(400, `${unpriced.length} night${unpriced.length === 1 ? " has" : "s have"} no rate (${unpriced.map((n: any) => n.night).join(", ")}). Set the rate first.`);
  if (extrasInvoice && !extras.length) throw new HotelError(400, "No extras to invoice: every charge on this folio is already invoiced.");
  if (!extrasInvoice && !nights.length) throw new HotelError(400, f.pendingLines.length ? "Every room night is already invoiced. The charges go on their own invoice: use Invoice extras." : "Nothing to invoice: every night and charge on this folio is already invoiced.");
  // buyer details: as typed, else as on the booking's last invoice (the extras follow the room invoice), else the guest
  const [last] = await tx.select().from(hotelInvoicesTable).where(eq(hotelInvoicesTable.reservationId, reservationId)).orderBy(desc(hotelInvoicesTable.id)).limit(1);
  const typedName = String(b?.buyerName ?? "").trim().slice(0, 120);
  // a guest renamed since that invoice was in the guest's old name (owner, 2026-12-14): the next bill takes the new name
  const renamed = last && !typedName ? (await tx.execute(sql`SELECT 1 FROM hotel_reservation_events WHERE reservation_id = ${reservationId} AND event = 'guest_renamed' AND detail->>'old' = ${last.buyerName} LIMIT 1`) as any) : null;
  const buyerName = typedName || ((renamed?.rows ?? renamed ?? []).length ? f.guestName : last?.buyerName) || f.guestName || "Guest";
  const buyerPan = (typedName ? String(b?.buyerPan ?? "").trim() : last?.buyerPan ?? "") || null;
  if (buyerPan && !/^\d{9}$/.test(buyerPan)) throw new HotelError(400, "The buyer's PAN has 9 digits (leave it empty for a guest without one).");
  const buyerAddress = (typedName ? String(b?.buyerAddress ?? "").trim().slice(0, 200) : last?.buyerAddress ?? "") || null;

  const vatOn = vatOnDay(s, today);
  if (extrasInvoice && vatOn && typeof b?.addVat !== "boolean") throw new HotelError(400, "Say whether 13% VAT is added on top of these amounts or is already inside them.");
  const addVat = extrasInvoice && vatOn && b.addVat === true;
  const needUsd = nights.some((n: any) => n.currency === "USD");
  const fx = await invoiceRate(tx, today, false); // stored by prefetchInvoiceRate before the transaction opened
  if (needUsd && !fx) throw new HotelError(400, `No USD rate is stored for ${today} or earlier, and NRB could not be reached. Enter the rate on the USD rate tab, then issue the invoice.`);
  const lines = [
    ...nights.map((n: any) => {
      const npr = n.currency === "USD" ? usdToNpr(n.rate, fx!.sell) : n.rate;
      return { kind: "night", night: n.night, folioLineId: null, description: `Room ${f.room ?? ""}, night of ${n.night}`, quantity: 1, currency: n.currency, foreignAmount: n.currency === "USD" ? n.rate : null, includesVat: n.includesVat, ...vatSplit(npr, n.includesVat, vatOn) };
    }),
    ...extras.map((l: any) => ({ kind: l.amount < 0 ? "discount" : "charge", night: null, folioLineId: l.id, description: l.description, quantity: l.quantity, currency: "NPR", foreignAmount: null, includesVat: !addVat, ...vatSplit(l.amount, !addVat, vatOn) })),
  ];
  const total = r2(lines.reduce((t, l) => t + l.amount, 0)), vat = r2(lines.reduce((t, l) => t + l.vat, 0));
  if (total < 0) throw new HotelError(400, "The discounts are more than the charges: the invoice would be negative.");
  // the number is taken last, inside the transaction: a refusal above never uses one (the series stays gap-free)
  const invoiceNo = await nextVoucherNumber(tx, vatOn ? "SDTI" : "SD", vatOn ? "SD-TI" : "SD", new Date());
  const [inv] = await tx.insert(hotelInvoicesTable).values({
    invoiceNo, kind: vatOn ? "tax_invoice" : "invoice", reservationId, stayId: r.stayId, invoiceDate: today, buyerName, buyerPan, buyerAddress,
    sellerName: s.name, sellerAddress: s.address, sellerPan: s.pan, channelName: !extrasInvoice && (f.channelKind === "ota" || f.channelKind === "agency") ? f.channelName : null, bookingRef: r.bookingRef,
    room: f.room, arrival: r.arrival, departure: r.departure, net: String(r2(total - vat)), vat: String(vat), total: String(total),
    // D5 (owner): the USD figure is information for a booking priced in US dollars only
    ...(!extrasInvoice && (needUsd || r.currency === "USD") ? { usdRate: fx ? String(fx.sell) : null, usdRateDay: fx ? (fx.carriedFrom ?? fx.day) : null, usdTotal: fx ? String(r2(total / fx.sell)) : null } : { usdRate: null, usdRateDay: null, usdTotal: null }), createdBy: user,
  }).returning();
  await tx.insert(hotelInvoiceLinesTable).values(lines.map(l => ({ invoiceId: inv.id, kind: l.kind, night: l.night, folioLineId: l.folioLineId, description: l.description, quantity: String(l.quantity),
    currency: l.currency, foreignAmount: l.foreignAmount == null ? null : String(l.foreignAmount), includesVat: l.includesVat, amount: String(l.amount), net: String(l.net), vat: String(l.vat) })));
  return inv.id as number;
}

export async function invoiceView(ex: any, id: number) {
  const [i] = await ex.select().from(hotelInvoicesTable).where(eq(hotelInvoicesTable.id, id));
  if (!i) throw new HotelError(404, "Invoice not found.");
  const lines = (await ex.select({ l: hotelInvoiceLinesTable, credited: sql<string>`COALESCE((SELECT SUM(c.amount) FROM hotel_credit_note_lines c WHERE c.invoice_line_id = hotel_invoice_lines.id), 0)` })
    .from(hotelInvoiceLinesTable).where(eq(hotelInvoiceLinesTable.invoiceId, id)).orderBy(asc(hotelInvoiceLinesTable.id)))
    .map((x: any) => ({ id: x.l.id, kind: x.l.kind, night: x.l.night, description: x.l.description, quantity: num(x.l.quantity), currency: x.l.currency, foreignAmount: x.l.foreignAmount == null ? null : num(x.l.foreignAmount),
      includesVat: x.l.includesVat, amount: num(x.l.amount), net: num(x.l.net), vat: num(x.l.vat), credited: num(x.credited), left: r2(num(x.l.amount) - num(x.credited)) }));
  const notes = (await ex.select().from(hotelCreditNotesTable).where(eq(hotelCreditNotesTable.invoiceId, id)).orderBy(asc(hotelCreditNotesTable.id)))
    .map((n: any) => ({ id: n.id, noteNo: n.noteNo, noteDate: n.noteDate, kind: n.kind, reason: n.reason, net: num(n.net), vat: num(n.vat), total: num(n.total), createdBy: n.createdBy }));
  const credited = r2(notes.reduce((t: number, n: any) => t + n.total, 0));
  const prints = await ex.select({ n: sql<number>`count(*)::int` }).from(hotelPrintLogTable).where(and(eq(hotelPrintLogTable.docType, "invoice"), eq(hotelPrintLogTable.docId, id)));
  return { ...i, net: num(i.net), vat: num(i.vat), total: num(i.total), usdRate: i.usdRate == null ? null : num(i.usdRate), usdTotal: i.usdTotal == null ? null : num(i.usdTotal),
    usdCarriedFrom: i.usdRateDay && i.usdRateDay < i.invoiceDate ? i.usdRateDay : null, lines, creditNotes: notes, credited, open: r2(num(i.total) - credited), prints: Number(prints[0]?.n ?? 0) };
}

// An app invoice dated before Sulimha's go-live date is a test, and every one is while that date is empty (Build 17, ird-guards)
export const isTestInvoice = (day: string, goLive: string | null) => !goLive || day < goLive;
export const TEST_CREDIT = "Invoices made in the app before Sulimha's go-live date are tests: they count in no VAT return, so they take no credit note. To correct a real paper invoice, enter a paper credit note in Hotel > Accounts > Paper invoices.";
// ── credit notes by line (spec 6.3; owner, 2026-12-02: part credits by line) ──
export async function createCreditNote(tx: any, invoiceId: number, b: any, user: string, today: string) {
  const reason = String(b?.reason ?? "").trim().slice(0, 300);
  if (!reason) throw new HotelError(400, "Give the reason for the credit note.");
  await tx.execute(sql`SELECT 1 FROM hotel_settings WHERE id = 1 FOR SHARE`); // the go-live date cannot move under us
  const [inv] = await tx.select().from(hotelInvoicesTable).where(eq(hotelInvoicesTable.id, invoiceId)).for("update");
  if (!inv) throw new HotelError(404, "Invoice not found.");
  // owner, 2026-12-29: a test invoice counts nowhere, so a credit note on it would only lower a real VAT return and upload file
  if (isTestInvoice(inv.invoiceDate, await goLiveDate(tx))) throw new HotelError(400, `${inv.invoiceNo} is a test invoice. ${TEST_CREDIT}`);
  const view = await invoiceView(tx, invoiceId);
  // the cap is what is left on the invoice after its discounts and earlier notes (Build 2: a full note used to skip the
  // discount lines, so it credited the charges in full and came to more than the invoice)
  if (view.open <= 0.005) throw new HotelError(400, `Nothing is left to credit on ${inv.invoiceNo}: its credit notes already cover it.`);
  const rest = (l: any) => (l.amount < 0 ? l.left < -0.005 : l.left > 0.005);
  // "credit everything" takes every line's rest, discounts included (a discount's rest is negative)
  const asked: { lineId: number; amount: number }[] = b?.all === true ? view.lines.filter(rest).map((l: any) => ({ lineId: l.id, amount: l.left }))
    : (Array.isArray(b?.lines) ? b.lines : []).map((l: any) => ({ lineId: Number(l?.lineId), amount: r2(Number(l?.amount)) }));
  if (!asked.length) throw new HotelError(400, "Choose the lines to credit and the amounts.");
  const out: { invoiceLineId: number; amount: number; net: number; vat: number }[] = [];
  for (const a of asked) {
    const line = view.lines.find((l: any) => l.id === a.lineId);
    if (!line) throw new HotelError(400, "That line is not on this invoice.");
    if (out.some(o => o.invoiceLineId === line.id)) throw new HotelError(400, "Each line once per credit note.");
    const vatLeft = r2(line.vat - r2(view.creditNotes.length ? await creditedVat(tx, line.id) : 0));
    if (line.amount < 0) {
      if (b?.all !== true) throw new HotelError(400, "A discount line cannot be credited on its own: credit the charges (the discount is taken into account), or credit the whole invoice.");
      out.push({ invoiceLineId: line.id, amount: line.left, net: r2(line.left - vatLeft), vat: vatLeft });
      continue;
    }
    if (!(a.amount > 0)) throw new HotelError(400, `Enter the amount to credit on "${line.description}".`);
    if (a.amount > line.left + 0.005) throw new HotelError(400, `"${line.description}" has Rs. ${fmt(line.left)} left to credit.`);
    // the whole rest of a line takes exactly its VAT left; a part takes VAT out of the amount like the line did
    const vat = Math.abs(a.amount - line.left) < 0.005 ? vatLeft : line.vat === 0 ? 0 : r2((a.amount * 13) / 113);
    out.push({ invoiceLineId: line.id, amount: a.amount, net: r2(a.amount - vat), vat });
  }
  const total = r2(out.reduce((t, o) => t + o.amount, 0));
  if (total > view.open + 0.005) throw new HotelError(400, `Only Rs. ${fmt(view.open)} is left to credit on ${inv.invoiceNo} (after its discounts and earlier credit notes). Credit less.`);
  if (!(total > 0.005)) throw new HotelError(400, "The credit note would be Rs. 0 or less.");
  const everything = view.open - total < 0.005;
  if (everything) { // the note that closes the invoice takes exactly the VAT still on it, so the notes add up to the invoice to the paisa
    const vatOpen = r2(num(inv.vat) - view.creditNotes.reduce((t: number, n: any) => t + n.vat, 0));
    const diff = r2(vatOpen - out.reduce((t, o) => t + o.vat, 0));
    const big = out.filter(o => o.vat !== 0).sort((x, y) => y.amount - x.amount)[0];
    if (big && Math.abs(diff) >= 0.005) { big.vat = r2(big.vat + diff); big.net = r2(big.amount - big.vat); }
  }
  const vat = r2(out.reduce((t, o) => t + o.vat, 0));
  const noteNo = await nextVoucherNumber(tx, "SDCN", "SD-CN", new Date());
  const [note] = await tx.insert(hotelCreditNotesTable).values({ noteNo, invoiceId, noteDate: today, kind: everything ? "cancel" : "part", reason, net: String(r2(total - vat)), vat: String(vat), total: String(total), createdBy: user }).returning();
  await tx.insert(hotelCreditNoteLinesTable).values(out.map(o => ({ noteId: note.id, invoiceLineId: o.invoiceLineId, amount: String(o.amount), net: String(o.net), vat: String(o.vat) })));
  return note;
}
async function creditedVat(ex: any, invoiceLineId: number) {
  const [r] = await ex.select({ v: sql<string>`COALESCE(SUM(${hotelCreditNoteLinesTable.vat}), 0)` }).from(hotelCreditNoteLinesTable).where(eq(hotelCreditNoteLinesTable.invoiceLineId, invoiceLineId));
  return num(r?.v);
}

// ── the print log: copy 0 is the original (anyone at the desk). A reprint needs "Reprint without approval" and a reason, or the
// person's own approved request for this document, one print of which is used here (lib/reprints.ts; the caller holds the row) ──
export async function logPrint(tx: any, req: AuthRequest, docType: "invoice" | "credit_note" | "receipt" | "statement" | "settlement" | "commission_payment" | "device_settlement", docId: number, reason: string | null): Promise<{ copyNo: number; reason: string | null }> {
  const [last] = await tx.select({ n: sql<number>`MAX(${hotelPrintLogTable.copyNo})` }).from(hotelPrintLogTable).where(and(eq(hotelPrintLogTable.docType, docType), eq(hotelPrintLogTable.docId, docId)));
  const copyNo = last?.n == null ? 0 : Number(last.n) + 1;
  if (copyNo > 0 && docType !== "statement") {
    if (!mayReprintDirectly(req)) {
      reason = await useApproval(tx, req, docType, docId, copyNo);
      if (!reason) throw new HotelError(403, "This document was printed already. A reprint (as a Copy of Original) needs the admin's approval: press Request reprint.");
    }
    if (!reason) throw new HotelError(400, "Give the reason for the reprint.");
  }
  try {
    await tx.insert(hotelPrintLogTable).values({ docType, docId, copyNo, reason, printedBy: req.user?.username ?? "user" });
  } catch (e: any) {
    if (e?.code === "23505" || e?.cause?.code === "23505") throw new HotelError(409, "Someone printed this at the same moment. Try again.");
    throw e;
  }
  return { copyNo, reason };
}

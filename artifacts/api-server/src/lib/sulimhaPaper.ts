// Build 17 part 3 (owner's brief 2026-12-21; migration 069): Sulimha Durbar bills on paper until IRD permits the software, so
// every app invoice before the go-live date is a test. Its real sales of that time are typed in here, one line per paper tax
// invoice or credit note, as printed. They go into Sulimha's sales register (and its VAT return) with source "paper"; never
// into the SD-TI series, the IRD export or the series checks. A line is voided with a reason, never edited or deleted.
import { sql } from "drizzle-orm";
import { HotelError } from "./hotel";
import { txAs } from "./actor";
import { bsMonthRange } from "./fiscal";
import { vatRateOn } from "./taxes";

// 084: how a paper invoice was paid (a credit note: how it was paid back), with the account that money sits on in Sulimha's chart
export const PAPER_METHODS: Record<string, { label: string; account: string | null }> = {
  cash: { label: "Cash", account: "S1100" }, nabil_pos: { label: "Nabil POS", account: "S1250" }, hbl_pos: { label: "HBL POS", account: "S1260" },
  nabil_qr: { label: "Nabil QR", account: "S1270" }, hbl_qr: { label: "HBL QR", account: "S1275" }, bank_nabil: { label: "Bank transfer, Nabil", account: "S1200" },
  bank_hbl: { label: "Bank transfer, HBL", account: "S1210" }, platform: { label: "Paid to the OTA or agency", account: "S1310" }, unpaid: { label: "Not paid yet", account: "S1300" },
  mixed: { label: "More than one way", account: null } };

type Ex = any;
const r2 = (n: number) => Math.round(n * 100) / 100 || 0;
const clean = (v: unknown, max: number): string | null => { const s = String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max); return s || null; };
const isDay = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const money = (v: unknown) => (v == null || v === "" ? 0 : Number(v));
// the same number whatever the capitals and spaces ("TI 12" and "ti12")
export const paperKey = (no: string) => no.toLowerCase().replace(/\s+/g, "");

export type PaperInput = { kind: "invoice" | "credit_note"; paperNo: string; invoiceDate: string; againstNo: string | null; buyerName: string; buyerPan: string | null;
  taxable: number; nonTaxable: number; vat: number; total: number; note: string | null; paymentMethod: string | null };

// Pure checks. ctx: today (Nepal day), the go-live date (null = not set: every day is before it), the VAT rate in force.
export function validatePaper(b: any, ctx: { today: string; goLive: string | null; vatRate: number; registeredOn?: string }): { input: PaperInput; warnings: string[] } | { error: string } {
  const kind = b?.kind === "credit_note" ? "credit_note" : b?.kind == null || b.kind === "invoice" ? "invoice" : null;
  if (!kind) return { error: "Choose a paper tax invoice or a paper credit note." };
  const what = kind === "invoice" ? "invoice" : "credit note";
  const paperNo = clean(b?.paperNo, 40);
  if (!paperNo) return { error: `Enter the number printed on the paper ${what}.` };
  if (!isDay(b?.invoiceDate)) return { error: `Enter the date on the paper ${what}.` };
  const invoiceDate: string = b.invoiceDate;
  if (invoiceDate > ctx.today) return { error: "The date cannot be in the future." };
  if (ctx.registeredOn && invoiceDate < ctx.registeredOn) return { error: `Sulimha's paper tax invoices start at its VAT registration (${ctx.registeredOn}); this one is dated before it.` };
  if (ctx.goLive && invoiceDate >= ctx.goLive) return { error: `From the go-live date (${ctx.goLive}) Sulimha's invoices are made in the app; a paper ${what} dated on or after it cannot be entered.` };
  const againstNo = kind === "credit_note" ? clean(b?.againstNo, 40) : null;
  if (kind === "credit_note" && !againstNo) return { error: "Enter the number of the paper invoice this credit note corrects." };
  const buyerName = clean(b?.buyerName, 120);
  if (!buyerName) return { error: "Enter the buyer's name as written on the paper." };
  const buyerPan = clean(b?.buyerPan, 20);
  if (buyerPan && !/^\d{9}$/.test(buyerPan)) return { error: "A PAN has 9 digits (or leave it empty)." };
  const taxable = money(b?.taxable), nonTaxable = money(b?.nonTaxable), vat = money(b?.vat);
  for (const [n, v] of [["taxable amount", taxable], ["non-taxable amount", nonTaxable], ["VAT", vat]] as const)
    if (!(Number.isFinite(v) && v >= 0 && v < 1e9) || Math.abs(r2(v) - v) > 1e-9) return { error: `Enter the ${n} in rupees and paisa (0 or more).` };
  const total = r2(taxable + nonTaxable + vat);
  if (!(total > 0)) return { error: "Enter the amounts on the paper: the total cannot be 0." };
  if (vat > 0 && !(taxable > 0)) return { error: "VAT is charged on a taxable amount: enter the taxable amount." };
  const paymentMethod = clean(b?.paymentMethod, 20); // a screen from before 084 sends none
  if (paymentMethod && !Object.hasOwn(PAPER_METHODS, paymentMethod)) return { error: "Choose how it was paid from the list." };
  const warnings: string[] = [];
  const expected = r2(taxable * ctx.vatRate / 100);
  if (taxable > 0 && Math.abs(vat - expected) > 0.01) warnings.push(`The VAT (Rs ${vat.toFixed(2)}) is not ${ctx.vatRate}% of the taxable amount (Rs ${expected.toFixed(2)}). Check it against the paper.`);
  return { input: { kind, paperNo, invoiceDate, againstNo, buyerName, buyerPan, taxable: r2(taxable), nonTaxable: r2(nonTaxable), vat: r2(vat), total, note: clean(b?.note, 300), paymentMethod }, warnings };
}

export async function goLiveDate(ex: Ex): Promise<string | null> {
  const r = await ex.execute(sql`SELECT to_char(sulimha_go_live_date, 'YYYY-MM-DD') AS d FROM hotel_settings WHERE id = 1`);
  return (((r as any).rows ?? r)[0]?.d as string | null) ?? null;
}

// Saves one line; the go-live date is read again inside the transaction (it may have just been set)
export async function addPaper(ex: Ex, input: PaperInput, user: string) {
  return ex.transaction(async (tx: Ex) => {
    await tx.execute(sql`SELECT 1 FROM hotel_settings WHERE id = 1 FOR SHARE`); // the go-live date cannot move under us
    const goLive = await goLiveDate(tx);
    if (goLive && input.invoiceDate >= goLive) throw new HotelError(400, `From the go-live date (${goLive}) Sulimha's invoices are made in the app; a paper one dated on or after it cannot be entered.`);
    const { filedMonthOf } = await import("./sulimhaPurchases");
    const filed = await filedMonthOf(tx, input.invoiceDate);
    if (filed) throw new HotelError(400, `Sulimha's VAT return for ${filed} is filed: that month is read-only.`);
    const key = paperKey(input.paperNo);
    const dup = ((await tx.execute(sql`SELECT id FROM sulimha_paper_invoices WHERE kind = ${input.kind} AND paper_no_key = ${key} AND status = 'active'`)) as any).rows;
    if (dup.length) throw new HotelError(409, `Paper ${input.kind === "invoice" ? "invoice" : "credit note"} ${input.paperNo} is already entered.`);
    const r = await tx.execute(sql`INSERT INTO sulimha_paper_invoices (kind, paper_no, paper_no_key, invoice_date, against_no, buyer_name, buyer_pan, taxable, non_taxable, vat, total, note, payment_method, created_by)
      VALUES (${input.kind}, ${input.paperNo}, ${key}, ${input.invoiceDate}, ${input.againstNo}, ${input.buyerName}, ${input.buyerPan}, ${input.taxable}, ${input.nonTaxable}, ${input.vat}, ${input.total}, ${input.note}, ${input.paymentMethod}, ${user})
      RETURNING id`);
    return Number(((r as any).rows ?? r)[0].id);
  });
}

// Voids one line. It takes the row a filing locks (FOR UPDATE), as adding one does: a void either comes before the filing and
// is in its figures, or waits for it and is refused, so a filed month never changes (080).
export async function voidPaper(id: number, reason: string, user: string): Promise<{ id: number; kind: string; paper_no: string; day: string; total: string }> {
  return txAs(async (tx: Ex) => {
    await tx.execute(sql`SELECT 1 FROM hotel_settings WHERE id = 1 FOR SHARE`);
    const [p] = ((await tx.execute(sql`SELECT to_char(invoice_date, 'YYYY-MM-DD') AS day FROM sulimha_paper_invoices WHERE id = ${id}`)) as any).rows;
    const { filedMonthOf } = await import("./sulimhaPurchases");
    const filed = p ? await filedMonthOf(tx, p.day) : null;
    if (filed) throw new HotelError(400, `Sulimha's VAT return for ${filed} is filed: that month is read-only (enter a paper credit note in an open month instead).`);
    const [x] = ((await tx.execute(sql`UPDATE sulimha_paper_invoices SET status = 'void', void_reason = ${reason}, voided_by = ${user}, voided_at = ${new Date()}
      WHERE id = ${id} AND status = 'active' RETURNING id, kind, paper_no, to_char(invoice_date, 'YYYY-MM-DD') AS day, total`)) as any).rows;
    if (!x) throw new HotelError(400, "That paper invoice is not active.");
    return x;
  }, user);
}

export type PaperLine = { id: number; kind: string; paperNo: string; day: string; againstNo: string | null; buyerName: string; buyerPan: string | null;
  taxable: number; nonTaxable: number; vat: number; total: number; note: string | null; status: string; voidReason: string | null; voidedBy: string | null; createdBy: string; createdAt: string; paymentMethod: string | null };
export async function paperLines(ex: Ex, from: string, to: string): Promise<PaperLine[]> {
  const r = await ex.execute(sql`SELECT id, kind, paper_no, to_char(invoice_date, 'YYYY-MM-DD') AS day, against_no, buyer_name, buyer_pan, taxable, non_taxable, vat, total, note, status, void_reason, voided_by, created_by, created_at, payment_method
    FROM sulimha_paper_invoices WHERE invoice_date BETWEEN ${from} AND ${to} ORDER BY invoice_date, id`);
  return (((r as any).rows ?? r) as any[]).map(x => ({ id: Number(x.id), kind: x.kind, paperNo: x.paper_no, day: x.day, againstNo: x.against_no, buyerName: x.buyer_name, buyerPan: x.buyer_pan,
    taxable: Number(x.taxable), nonTaxable: Number(x.non_taxable), vat: Number(x.vat), total: Number(x.total), note: x.note, status: x.status, voidReason: x.void_reason, voidedBy: x.voided_by,
    createdBy: x.created_by, createdAt: x.created_at instanceof Date ? x.created_at.toISOString() : String(x.created_at), paymentMethod: x.payment_method ?? null }));
}

// The month's paper invoices added up for the accountant's own journal (owner, 2026-12-29): by VAT rate and by how they were
// paid, credit notes on their own lines (negative), voids left out. Only read: nothing is posted from it.
export async function paperSummary(ex: Ex, year: number, month: number) {
  const m = bsMonthRange(year, month);
  const lines = (await paperLines(ex, m.fromDay, m.toDay)).filter(l => l.status === "active");
  type Sum = { kind: string; label: string; count: number; taxable: number; nonTaxable: number; vat: number; total: number };
  const add = (map: Map<string, Sum & Record<string, unknown>>, key: string, head: Record<string, unknown> & { kind: string; label: string }, n: { taxable: number; nonTaxable: number; vat: number }) => {
    const s = map.get(key) ?? { count: 0, taxable: 0, nonTaxable: 0, vat: 0, total: 0, ...head };
    s.count++; for (const k of ["taxable", "nonTaxable", "vat"] as const) s[k] = r2(s[k] + n[k]);
    s.total = r2(s.taxable + s.nonTaxable + s.vat); map.set(key, s);
  };
  const byRate = new Map<string, any>(), byMethod = new Map<string, any>(), all = new Map<string, any>(), oddVat: string[] = [];
  const order = Object.keys(PAPER_METHODS);
  for (const l of lines) {
    const sg = l.kind === "credit_note" ? -1 : 1, n = { taxable: sg * l.taxable, nonTaxable: sg * l.nonTaxable, vat: sg * l.vat };
    if (l.taxable > 0) {
      const rate = await vatRateOn(l.day, ex); // null: no rate in the table for that day
      add(byRate, `${l.kind}:${rate}`, { kind: l.kind, label: rate == null ? "VAT, no rate set for the day" : `VAT ${rate}%`, rate }, { ...n, nonTaxable: 0 });
      if (rate != null && Math.abs(l.vat - r2(l.taxable * rate / 100)) > 0.01) oddVat.push(l.paperNo);
    }
    if (l.nonTaxable > 0) add(byRate, `${l.kind}:0`, { kind: l.kind, label: "No VAT", rate: 0 }, { taxable: 0, nonTaxable: n.nonTaxable, vat: 0 });
    const p = l.paymentMethod ? PAPER_METHODS[l.paymentMethod] : null;
    add(byMethod, `${l.kind}:${l.paymentMethod}`, { kind: l.kind, method: l.paymentMethod, label: p?.label ?? "Not recorded", account: p?.account ?? null }, n);
    add(all, "all", { kind: "all", label: "Total" }, n);
  }
  const sorted = (map: Map<string, any>, by: (s: any) => number) => [...map.values()].sort((a, b) => b.kind.localeCompare(a.kind) || by(a) - by(b));
  return { year, month, label: m.label, from: m.fromDay, to: m.toDay, goLiveDate: await goLiveDate(ex), oddVat,
    byRate: sorted(byRate, s => -s.rate), byMethod: sorted(byMethod, s => (s.method ? order.indexOf(s.method) : 99)),
    total: all.get("all") ?? { kind: "all", label: "Total", count: 0, taxable: 0, nonTaxable: 0, vat: 0, total: 0 } };
}

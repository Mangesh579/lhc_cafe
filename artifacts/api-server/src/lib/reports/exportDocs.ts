// Step 4c: each report as one neutral document for the Excel and PDF builders (docs/specs/step4c-exports.md).
// Every adapter calls the same lib/reports function as the screen and only reshapes its JSON: nothing is recalculated.
// Read-only.
import { MIXED_ITEMS } from "./irdTemplates";
import { db } from "@workspace/db";
import { trialBalance } from "../ledger";
import { isDay } from "../ledgerData";
import { resolvePeriod, postedInfo, type Period } from "./periods";
import { dayBook, generalLedger, book, trialBalancePeriod, BOOKS, VOUCHER_TYPES, KINDS } from "./books";
import { profitLoss, balanceSheet, customerStatement, supplierStatement, partySummary } from "./statements";
import { periodText, bsCompact, bsWithAd, safePart, pdfDrawable, money } from "../reportFormat";
import { bsLabel as bsLabelOf } from "../fiscal";
import { dayCount } from "../bsCore";

export type ColType = "text" | "money" | "pct" | "date";
export type Col = { key: string; label: string; type: ColType; width?: number; toned?: boolean; pdfLabel?: string;
  nepali?: boolean; pdfWidth?: number }; // nepali: the PDF draws it with the embedded Devanagari font; pdfWidth: a fixed width in points
// a cell's value; { text, pdf } when the PDF must show something else (a name its font cannot draw)
// boxes and lines: the PDF draws an empty tick box before each word, then "word: ______" lines to write on
export type Cell = string | number | null | { text: string; pdf: string; boxes?: string[]; lines?: string[] };
export type XRow = { cells: Record<string, Cell>; style?: "line" | "heading" | "subtotal" | "total"; tone?: "good" | "bad" | null };
export type Section = { title: string; columns: Col[]; rows: XRow[] | (() => AsyncGenerator<XRow>); notes?: string[]; ruleText?: string | null };
export type ReportDoc = {
  title: string; fileReport: string; filePeriod: string; periodText: string; postedText: string; warning: string | null; extraLines?: string[];
  orientation: "portrait" | "landscape"; zero: "dash" | "zero";
  // the table rows the PDF would draw (headings, lines, subtotals and totals): checked against PDF_LIMIT before it is built
  pdfRows: number; sections: Section[]; signature?: boolean;
  fitPage?: boolean; // Excel prints each sheet on one A4 page
  certify?: string; // Build 17: the taxpayer's certification under the printed book (Sulimha's books for IRD)
  business?: string[]; // the header's two business lines; LHC's when not given (Sulimha's registers give Sulimha's)
  pdfSections?: Section[]; // the PDF's tables when they differ from Excel's (a table too wide for one page is split in two)
};
export class ExportError extends Error { constructor(public status: number, message: string) { super(message); } }

const int = (v: unknown) => { const n = parseInt(String(v ?? ""), 10); return Number.isFinite(n) && n > 0 ? n : undefined; };
const csv = (v: unknown) => String(v ?? "").split(",").map(s => s.trim()).filter(Boolean);
async function periodOf(q: Record<string, any>) {
  const p = await resolvePeriod(q);
  if ("error" in p) throw new ExportError(400, p.error);
  return p;
}
function filePeriodOf(p: Period) {
  if (p.kind === "month" && p.y && p.m) return `${p.y}-${String(p.m).padStart(2, "0")}`;
  if (p.kind === "fy" && p.y) return `${p.y}-${String((p.y + 1) % 100).padStart(2, "0")}`;
  if (p.kind === "day") return bsCompact(p.from);
  return `${bsCompact(p.from)}_to_${bsCompact(p.to)}`;
}
async function common(p: Period) {
  const posted = await postedInfo(p.from, p.to);
  return {
    periodText: periodText(p.label, p.from, p.to), filePeriod: filePeriodOf(p), warning: posted.warning,
    postedText: posted.postedUpTo ? `Posted up to ${bsWithAd(posted.postedUpTo)}` : "Posted up to: no day posted yet",
  };
}
// a name the PDF's standard font cannot draw shows as "(name in Excel)" with its number
const nameCell = (name: string | null | undefined, kind: string, id: number | null | undefined): Cell => {
  const n = name ?? "";
  if (!n || pdfDrawable(n)) return n;
  return { text: n, pdf: `(name in Excel) ${kind} #${id ?? "?"}` };
};
const ruleTextOf = (rule: { pct: number; min: number }) => `A change is coloured only when it is above ${rule.pct}% and above Rs ${money(rule.min)}: green when it helps profit, red when it hurts.`;

const withRows = (sections: Section[]) => ({ sections, pdfRows: rowsIn(sections) });
const rowsIn = (sections: Section[]) => sections.reduce((t, s) => t + (Array.isArray(s.rows) ? s.rows.length : 0), 0);

// ── Day Book: every voucher, page by page (a year is streamed into Excel) ──
async function dayBookDoc(q: Record<string, any>): Promise<ReportDoc> {
  const p = await periodOf(q);
  const f = { from: p.from, to: p.to, types: csv(q.types).filter(t => VOUCHER_TYPES[t]), kinds: csv(q.kinds).filter(k => (KINDS as readonly string[]).includes(k)),
    account: q.account ? String(q.account) : undefined, customerId: int(q.customerId), supplierId: int(q.supplierId), q: q.q ? String(q.q).slice(0, 100) : undefined };
  const first = await dayBook({ ...f, page: 1 });
  async function* rows(): AsyncGenerator<XRow> {
    // a day can run across two pages: its heading once, its total (for the whole day, from the server) after its last voucher
    type Open = { day: string; debit: number; credit: number };
    let open = null as Open | null;
    for (let page = 1; page <= first.pages; page++) {
      const r = page === 1 ? first : await dayBook({ ...f, page });
      for (const d of r.days) {
        if (open?.day !== d.day) {
          if (open) yield { style: "subtotal", cells: { narration: "Day total", debit: open.debit, credit: open.credit } };
          open = { day: d.day, debit: d.debit, credit: d.credit };
          yield { style: "heading", cells: { date: d.day, voucher: d.dayBs } };
        }
        for (const e of d.entries) for (const [i, l] of e.lines.entries())
          yield { cells: { date: i === 0 ? d.day : null, voucher: i === 0 ? e.entryNo : "", type: i === 0 ? `${e.voucherType}${e.kind !== "posted" ? ` (${e.kind})` : ""}` : "", narration: i === 0 ? e.narration : "",
            account: `${l.accountCode} ${l.accountName}`, party: nameCell(l.customerName ?? l.supplierName, l.customerName ? "customer" : "supplier", l.customerId ?? l.supplierId), debit: l.debit || null, credit: l.credit || null } };
      }
    }
    if (open) yield { style: "subtotal", cells: { narration: "Day total", debit: open.debit, credit: open.credit } };
    yield { style: "total", cells: { narration: `Total (${first.count} vouchers)`, debit: first.totals.debit, credit: first.totals.credit } };
  }
  return { title: "Day Book", fileReport: "DayBook", ...(await common(p)), orientation: "landscape", zero: "zero", pdfRows: first.lineCount + 2 * first.dayCount + 1,
    sections: [{ title: "Day Book", rows, columns: [{ key: "date", label: "Date", type: "date" }, { key: "voucher", label: "Voucher", type: "text", width: 16 }, { key: "type", label: "Type", type: "text", width: 9 },
      { key: "narration", label: "Narration", type: "text", width: 36 }, { key: "account", label: "Account", type: "text", width: 28 }, { key: "party", label: "Customer / supplier", type: "text", width: 20 },
      { key: "debit", label: "Debit", type: "money" }, { key: "credit", label: "Credit", type: "money" }] }] };
}

// ── General Ledger and the books ──
const drcr = (v: number, normal: string) => (v === 0 ? "" : (v >= 0) === (normal === "debit") ? "Dr" : "Cr");
async function ledgerDoc(q: Record<string, any>): Promise<ReportDoc> {
  const p = await periodOf(q);
  const code = String(q.code ?? "");
  const party = { customerId: int(q.customerId), supplierId: int(q.supplierId) };
  const first: any = await generalLedger(code, p.from, p.to, { ...party, page: 1 });
  if (!first) throw new ExportError(404, "No such account.");
  const a = first.account;
  const c = await common(p);
  const base = { title: `General Ledger: ${a.code} ${a.name}`, fileReport: `Ledger-${a.code}`, ...c, orientation: "landscape" as const, zero: "zero" as const };
  if (a.isHeader) {
    return { ...base, pdfRows: first.children.length + 1, sections: [{ title: `${a.code} ${a.name} (summary of its accounts)`,
      columns: [{ key: "account", label: "Account", type: "text", width: 36 }, { key: "opening", label: "Opening", type: "money" }, { key: "debit", label: "Debit", type: "money" }, { key: "credit", label: "Credit", type: "money" }, { key: "closing", label: "Closing", type: "money" }],
      rows: [...first.children.map((k: any) => ({ cells: { account: `${k.code} ${k.name}`, opening: k.opening, debit: k.debit, credit: k.credit, closing: k.closing } })),
        { style: "total" as const, cells: { account: "Total", opening: first.opening, debit: first.totals.debit, credit: first.totals.credit, closing: first.closing } }] }] };
  }
  async function* rows(): AsyncGenerator<XRow> {
    yield { style: "subtotal", cells: { particulars: "Opening balance", balance: Math.abs(first.opening), side: drcr(first.opening, a.normalSide) } };
    for (let page = 1; page <= first.pages; page++) {
      const r: any = page === 1 ? first : await generalLedger(code, p.from, p.to, { ...party, page });
      for (const l of r.lines) yield { cells: { date: l.date, voucher: l.entryNo, particulars: l.otherSide, narration: [l.narration, l.memo].filter(Boolean).join(" · "),
        party: nameCell(l.customerName ?? l.supplierName, l.customerName ? "customer" : "supplier", null), debit: l.debit || null, credit: l.credit || null, balance: Math.abs(l.balance), side: drcr(l.balance, a.normalSide) } };
    }
    yield { style: "total", cells: { particulars: `Totals for the period (${first.count} lines)`, debit: first.totals.debit, credit: first.totals.credit, balance: Math.abs(first.closing), side: drcr(first.closing, a.normalSide) } };
  }
  const sections: Section[] = [{ title: `${a.code} ${a.name}`, rows, columns: [{ key: "date", label: "Date", type: "date" }, { key: "voucher", label: "Voucher", type: "text", width: 16 },
    { key: "particulars", label: "Particulars", type: "text", width: 26 }, { key: "narration", label: "Narration", type: "text", width: 36 }, { key: "party", label: "Customer / supplier", type: "text", width: 18 },
    { key: "debit", label: "Debit", type: "money" }, { key: "credit", label: "Credit", type: "money" }, { key: "balance", label: "Balance", type: "money" }, { key: "side", label: "Dr/Cr", type: "text", width: 6 }] }];
  if (first.parties) sections.push(partiesSection(first.parties, code === "1300" ? "Customers in this account" : "Suppliers in this account", code === "1300" ? "customer" : "supplier"));
  return { ...base, pdfRows: first.count + 2 + rowsIn(sections), sections };
}
function partiesSection(parties: any[], title: string, kind: string, totals?: any): Section {
  return { title, columns: [{ key: "name", label: kind === "customer" ? "Customer" : "Supplier", type: "text", width: 30 }, { key: "opening", label: "Opening", type: "money" }, { key: "debit", label: "Debits", type: "money" }, { key: "credit", label: "Credits", type: "money" }, { key: "closing", label: "Closing", type: "money" }],
    rows: [...parties.map(x => ({ cells: { name: nameCell(x.name, kind, x.id), opening: x.opening, debit: x.debit, credit: x.credit, closing: x.closing } })),
      ...(totals ? [{ style: "total" as const, cells: { name: "Total", opening: totals.opening, debit: totals.debit, credit: totals.credit, closing: totals.closing } }] : [])] };
}

async function bookDoc(q: Record<string, any>): Promise<ReportDoc> {
  const code = String(q.code ?? "");
  if (!BOOKS[code]) throw new ExportError(400, "The books are 1100 (cash), 1200 (Nabil) and 1210 (HBL).");
  const p = await periodOf(q);
  const first: any = await book(code, p.from, p.to, 1);
  const cash = code === "1100";
  async function* rows(): AsyncGenerator<XRow> {
    yield { style: "subtotal", cells: { particulars: "Opening balance", balance: first.opening } };
    // a day can run across two pages: its closing line adds up both parts
    type Open = { day: string; dayBs: string; receipts: number; payments: number; closing: number; counted: number | null };
    let open = null as Open | null;
    const close = (o: Open): XRow => ({ style: "subtotal", cells: { particulars: `Closing ${o.dayBs}${cash && o.counted != null ? ` · counted in the drawer ${money(o.counted)}` : ""}`, receipt: Math.round(o.receipts * 100) / 100, payment: Math.round(o.payments * 100) / 100, balance: o.closing } });
    for (let page = 1; page <= first.pages; page++) {
      const r: any = page === 1 ? first : await book(code, p.from, p.to, page);
      for (const d of r.days) {
        if (open?.day !== d.day) {
          if (open) yield close(open);
          open = { day: d.day, dayBs: d.dayBs, receipts: 0, payments: 0, closing: 0, counted: d.counted };
          yield { style: "heading", cells: { date: d.day, voucher: d.dayBs } };
        }
        for (const l of d.lines) yield { cells: { date: d.day, voucher: l.entryNo, particulars: `${l.particulars}${l.narration ? ` · ${l.narration}` : ""}`, reference: l.reference ?? "", receipt: l.receipt || null, payment: l.payment || null, balance: l.balance } };
        const o = open!; o.receipts += d.receipts; o.payments += d.payments; o.closing = d.closing;
      }
    }
    if (open) yield close(open);
    yield { style: "total", cells: { particulars: "Totals for the period", receipt: first.totals.receipts, payment: first.totals.payments, balance: first.closing } };
  }
  const columns: Col[] = [{ key: "date", label: "Date", type: "date" }, { key: "voucher", label: "Voucher", type: "text", width: 16 }, { key: "particulars", label: "Particulars", type: "text", width: 44 },
    ...(cash ? [] : [{ key: "reference", label: "Reference", type: "text" as const, width: 16 }]), { key: "receipt", label: "Receipts", type: "money" }, { key: "payment", label: "Payments", type: "money" }, { key: "balance", label: "Balance", type: "money" }];
  return { title: `${BOOKS[code]} (${code})`, fileReport: cash ? "CashBook" : code === "1200" ? "BankBook-Nabil" : "BankBook-HBL", ...(await common(p)), orientation: "landscape", zero: "zero", pdfRows: first.count + 2 * first.dayCount + 2,
    sections: [{ title: BOOKS[code], columns, rows }] };
}

// ── Trial Balance ──
async function trialBalanceDoc(q: Record<string, any>): Promise<ReportDoc> {
  const hideZero = q.hideZero !== "false";
  if (q.from === undefined && q.month === undefined && q.fy === undefined && q.day === undefined) {
    const to = q.to === undefined ? new Date(Date.now() + 345 * 60000).toISOString().slice(0, 10) : isDay(q.to) ? String(q.to) : null;
    if (!to) throw new ExportError(400, "A valid date is required.");
    const tb = await trialBalance(db, to);
    const posted = await postedInfo(to, to);
    const rows = (hideZero ? tb.rows.filter((r: any) => r.debit || r.credit) : tb.rows);
    return { title: "Trial Balance", fileReport: "TrialBalance", filePeriod: bsCompact(to), periodText: `As at ${bsWithAd(to)}`, warning: posted.warning,
      postedText: posted.postedUpTo ? `Posted up to ${bsWithAd(posted.postedUpTo)}` : "Posted up to: no day posted yet", orientation: "portrait", zero: "dash", pdfRows: rows.length + 1,
      sections: [{ title: "Trial Balance", columns: [{ key: "account", label: "Account", type: "text", width: 36 }, { key: "debit", label: "Debit", type: "money" }, { key: "credit", label: "Credit", type: "money" }, { key: "balance", label: "Balance", type: "money" }, { key: "side", label: "Dr/Cr", type: "text", width: 6 }],
        rows: [...rows.map((r: any) => ({ cells: { account: `${r.code} ${r.name}`, debit: r.debit, credit: r.credit, balance: r.balance, side: r.normalSide === "debit" ? "Dr" : "Cr" } })),
          { style: "total" as const, cells: { account: `Total${tb.balanced ? " (balanced)" : " (NOT balanced)"}`, debit: tb.totalDebit, credit: tb.totalCredit } }] }] };
  }
  const p = await periodOf(q);
  const tb = await trialBalancePeriod(p.from, p.to, { hideZero });
  const K = ["openingDr", "openingCr", "periodDr", "periodCr", "closingDr", "closingCr"] as const;
  const L = ["Opening Dr", "Opening Cr", "Period Dr", "Period Cr", "Closing Dr", "Closing Cr"];
  const nums = (x: any) => Object.fromEntries(K.map(k => [k, x[k]]));
  const rows: XRow[] = [];
  for (const g of tb.groups) {
    rows.push({ style: "heading", cells: { account: g.label } });
    for (const r of g.rows) rows.push({ cells: { account: `${r.code} ${r.name}`, ...nums(r) } });
    rows.push({ style: "subtotal", cells: { account: `${g.label} subtotal`, ...nums(g.subtotal) } });
  }
  rows.push({ style: "total", cells: { account: `Total${tb.balanced ? " (balanced)" : " (NOT balanced)"}`, ...nums(tb.totals) } });
  return { title: "Trial Balance", fileReport: "TrialBalance", ...(await common(p)), orientation: "landscape", zero: "dash", pdfRows: rows.length,
    sections: [{ title: "Trial Balance for the period", columns: [{ key: "account", label: "Account", type: "text", width: 34 }, ...K.map((k, i) => ({ key: k, label: L[i], type: "money" as const }))], rows }] };
}

// ── Profit and Loss, Balance Sheet, Compare ──
function plSection(r: any, title: string): Section {
  const cols = r.columns.filter((c: any) => c.available);
  const columns: Col[] = [{ key: "label", label: "Profit and Loss", type: "text", width: 40 }];
  for (const c of cols) {
    const name = c.period ? `${c.label} (${c.period.label})` : c.label;
    if (c.key === "change") columns.push({ key: "change", label: c.label, type: "money", toned: true });
    else if (c.key === "changePct") columns.push({ key: "changePct", label: c.label, type: "pct", toned: true });
    else { columns.push({ key: c.key, label: name, type: "money" }); if (c.pct) columns.push({ key: `${c.key}%`, label: "% of net sales", type: "pct" }); }
  }
  const style = (k: string) => (k === "heading" ? "heading" : k === "total" ? "total" : k === "subtotal" ? "subtotal" : "line") as XRow["style"];
  const rows: XRow[] = r.rows.map((x: any) => {
    const cells: Record<string, Cell> = { label: x.kind === "line" ? `  ${x.label}` : x.label };
    if (x.kind !== "heading") for (const c of cols) {
      if (c.key === "change") cells.change = x.change ?? null;
      else if (c.key === "changePct") cells.changePct = x.changePct ?? null;
      else { cells[c.key] = x.values[c.key] ?? null; if (c.pct) cells[`${c.key}%`] = x.pcts?.[c.key] ?? null; }
    }
    return { style: style(x.kind), cells, tone: x.highlight ? x.tone : null };
  });
  rows.push({ style: "heading", cells: { label: "Key ratios" } });
  for (const x of r.ratios) { const cells: Record<string, Cell> = { label: `  ${x.label}` }; for (const c of cols) if (c.key in x.values) cells[c.key] = null, cells[`${c.key}%`] = x.values[c.key]; rows.push({ cells }); }
  const notes = [...r.columns.filter((c: any) => !c.available && c.reason).map((c: any) => `${c.label}: ${c.reason}`),
    ...(r.check.ok ? [] : [`The net profit (${money(r.netProfit)}) does not equal the Trial Balance's income less expenses (${money(r.check.trialBalance)}).`]),
    "Key ratios are shown in the % columns."];
  return { title, columns, rows, notes, ruleText: cols.some((c: any) => c.change) ? ruleTextOf(r.rule) : null };
}
function bsSection(r: any, title: string): Section {
  const cols = r.columns.filter((c: any) => c.available);
  const columns: Col[] = [{ key: "label", label: "Balance Sheet", type: "text", width: 46 }, ...cols.map((c: any) => ({ key: c.key, label: c.atLabel ? `${c.label} (${c.atLabel})` : c.label, type: "money" as const }))];
  const rows: XRow[] = r.rows.map((x: any) => ({ style: (x.kind === "heading" ? "heading" : x.kind === "total" ? "total" : x.kind === "subtotal" ? "subtotal" : "line") as XRow["style"],
    cells: { label: `${x.kind === "line" ? "  " : ""}${x.label}${x.note ? ` (${x.note})` : ""}`, ...(x.kind === "heading" ? {} : Object.fromEntries(cols.map((c: any) => [c.key, c.key === "change" ? x.change : x.values[c.key] ?? null]))) } }));
  const notes = [r.balanced ? "Total assets equal total liabilities and equity." : `Total assets (${money(r.totalAssets)}) do not equal total liabilities and equity (${money(r.totalLiabilitiesEquity)}).`,
    ...r.columns.filter((c: any) => c.available && c.reason).map((c: any) => `${c.label}: ${c.reason}`)];
  return { title, columns, rows, notes };
}
async function profitLossDoc(q: Record<string, any>): Promise<ReportDoc> {
  const p = await periodOf(q);
  const r = await profitLoss(p, q.compare !== "none");
  const wide = r.columns.filter((c: any) => c.available).length > 2;
  return { title: "Profit and Loss", fileReport: "ProfitLoss", ...(await common(p)), orientation: wide ? "landscape" : "portrait", zero: "dash", ...withRows([plSection(r, "Profit and Loss")]) };
}
async function balanceSheetDoc(q: Record<string, any>): Promise<ReportDoc> {
  const at = q.at === undefined ? new Date(Date.now() + 345 * 60000).toISOString().slice(0, 10) : isDay(q.at) ? String(q.at) : null;
  if (!at) throw new ExportError(400, "A valid date is required.");
  const r = await balanceSheet(at, q.compare !== "none");
  const posted = await postedInfo(at, at);
  return { title: "Balance Sheet", fileReport: "BalanceSheet", filePeriod: bsCompact(at), periodText: `As at ${bsWithAd(at)}`, warning: posted.warning,
    postedText: posted.postedUpTo ? `Posted up to ${bsWithAd(posted.postedUpTo)}` : "Posted up to: no day posted yet", orientation: "portrait", zero: "dash", ...withRows([bsSection(r, "Balance Sheet")]) };
}
async function compareDoc(q: Record<string, any>): Promise<ReportDoc> {
  const kind = String(q.period ?? "month"), at = String(q.at ?? "");
  const m = at.match(/^(\d{4})[/-](\d{1,2})$/);
  const pq = kind === "month" && m && +m[2] >= 1 && +m[2] <= 12 ? { month: `${m[1]}-${m[2]}` } : kind === "fy" && /^\d{4}(\/\d{2})?$/.test(at) ? { fy: at } : null;
  if (!pq) throw new ExportError(400, "Use period=month&at=2083/09 or period=fy&at=2083/84.");
  const p = await periodOf(pq);
  const pl = await profitLoss(p, true), bs = await balanceSheet(p.to, true);
  return { title: `Compare: ${p.label}`, fileReport: "Compare", ...(await common(p)), orientation: "landscape", zero: "dash",
    ...withRows([plSection(pl, "Profit and Loss"), bsSection(bs, "Balance Sheet")]) };
}

// ── Statements and summaries ──
async function statementDoc(q: Record<string, any>, who: "customer" | "supplier"): Promise<ReportDoc> {
  const p = await periodOf(q);
  const id = int(q.id);
  if (!id) throw new ExportError(400, `Choose the ${who}.`);
  const fn = who === "customer" ? customerStatement : supplierStatement;
  const first: any = await fn(id, p.from, p.to, 1);
  if (!first) throw new ExportError(404, `No such ${who}.`);
  const normal = who === "customer" ? "debit" : "credit";
  async function* rows(): AsyncGenerator<XRow> {
    yield { style: "subtotal", cells: { particulars: "Opening balance", balance: Math.abs(first.opening), side: drcr(first.opening, normal) } };
    for (let page = 1; page <= first.pages; page++) {
      const r: any = page === 1 ? first : await fn(id!, p.from, p.to, page);
      for (const l of r.lines) yield { cells: { date: l.date, voucher: l.entryNo, particulars: `${l.what}${l.sourceRef ? ` · ${l.sourceRef}` : ""}`, debit: l.debit || null, credit: l.credit || null, balance: Math.abs(l.balance), side: drcr(l.balance, normal) } };
    }
    yield { style: "total", cells: { particulars: `Closing: ${first.closingSays} ${money(Math.abs(first.closing))}`, debit: first.totals.debit, credit: first.totals.credit, balance: Math.abs(first.closing), side: drcr(first.closing, normal) } };
  }
  const pt = first.party;
  const name = pdfDrawable(pt.name) ? pt.name : null;
  const ag = first.agreement;
  const agreeLine = ag.agrees == null ? ag.note : ag.agrees ? `Agrees with the ${who === "customer" ? "Receivables" : "Suppliers"} screen at ${ag.atBs} (the last posted day): ${money(ag.operational)}.`
    : `Differs from the ${who === "customer" ? "Receivables" : "Suppliers"} screen at ${ag.atBs}: ledger ${money(ag.ledger)}, screen ${money(ag.operational)}.`;
  return { title: `Statement: ${name ?? `${who === "customer" ? "Customer" : "Supplier"} #${id}`}`, fileReport: `Statement-${safePart(pt.name, `${who === "customer" ? "Customer" : "Supplier"}-${id}`)}`, ...(await common(p)),
    extraLines: [[pt.name && !name ? `${pt.name}` : null, pt.phone, pt.pan && `PAN ${pt.pan}`, `credit days ${pt.creditDays}`].filter(Boolean).join(" · "), agreeLine],
    orientation: "portrait", zero: "zero", pdfRows: first.count + 2, signature: true,
    sections: [{ title: who === "customer" ? "Customer statement (1300)" : "Supplier statement (2100)", rows, columns: [{ key: "date", label: "Date", type: "date" }, { key: "voucher", label: "Voucher", type: "text", width: 16 },
      { key: "particulars", label: "Particulars", type: "text", width: 34 }, { key: "debit", label: "Debit", type: "money" }, { key: "credit", label: "Credit", type: "money" }, { key: "balance", label: "Balance", type: "money" }, { key: "side", label: "Dr/Cr", type: "text", width: 6 }] }] };
}
async function summaryDoc(q: Record<string, any>, code: "1300" | "2100"): Promise<ReportDoc> {
  const p = await periodOf(q);
  const r = await partySummary(code, p.from, p.to);
  const kind = code === "1300" ? "customer" : "supplier";
  const s = partiesSection(r.parties, code === "1300" ? "All customers (1300)" : "All suppliers (2100)", kind, r.totals);
  s.notes = [r.agrees ? `The total equals account ${code} (${money(r.account.closing)}).` : `The total differs from account ${code} (${money(r.account.closing)}).`];
  return { title: code === "1300" ? "All customers" : "All suppliers", fileReport: code === "1300" ? "Customers" : "Suppliers", ...(await common(p)), orientation: "portrait", zero: "dash", ...withRows([s]) };
}

// 5b: the TDS payable report
async function tdsPayableDoc(q: Record<string, any>): Promise<ReportDoc> {
  const m = String(q.month ?? "").match(/^(\d{4})-(\d{1,2})$/);
  if (!m || +m[2] < 1 || +m[2] > 12) throw new ExportError(400, "Choose the BS month, like 2083-09.");
  const { tdsPayableReport } = await import("./tdsReport");
  const r = await tdsPayableReport(+m[1], +m[2]);
  const rows: XRow[] = r.lines.map(l => ({ cells: { date: l.day, voucher: l.voucher, payee: nameCell(l.payee, "payee", l.id), pan: l.pan ?? "", type: l.typeLabel, gross: l.gross, rate: l.rate, tds: l.tds, note: l.warning ? "Rate not confirmed" : "" } }));
  rows.push({ style: "total", cells: { payee: "Total withheld", gross: r.totals.gross, tds: r.totals.tds } });
  const byType: XRow[] = [...r.byType.map(t => ({ cells: { type: t.label, count: t.count, gross: t.gross, tds: t.tds } })), { style: "total" as const, cells: { type: "Total", gross: r.totals.gross, tds: r.totals.tds } }];
  const dep: XRow[] = [...r.deposits.map(d => ({ cells: { date: d.day, voucher: d.voucherNo, reference: d.reference ?? "", amount: d.amount } })),
    { style: "subtotal" as const, cells: { voucher: "Deposited", amount: r.deposited } }, { style: "total" as const, cells: { voucher: "Still to deposit", amount: r.toDeposit } }];
  const posted = r.posted;
  return { title: "TDS payable", fileReport: "TDSPayable", filePeriod: `${r.year}-${String(r.month).padStart(2, "0")}`, periodText: periodText(r.label, r.from, r.to),
    postedText: posted.postedUpTo ? `Posted up to ${bsWithAd(posted.postedUpTo)}` : "Posted up to: no day posted yet", warning: posted.warning, orientation: "landscape", zero: "dash",
    pdfRows: rows.length + byType.length + dep.length, extraLines: [r.due.text],
    sections: [
      { title: "TDS withheld", rows, notes: [r.unconfirmed ? `${r.unconfirmed} line(s) use a rate the accountant has not confirmed yet.` : "Every rate used is confirmed.",
          r.check.agrees ? `The posted TDS (Rs. ${money(r.check.documents)}) equals the 2250 credits in the ledger.` : `The posted TDS (Rs. ${money(r.check.documents)}) differs from the 2250 credits in the ledger (Rs. ${money(r.check.ledger)}).`],
        columns: [{ key: "date", label: "Date", type: "date" }, { key: "voucher", label: "Voucher", type: "text", width: 16 }, { key: "payee", label: "Payee", type: "text", width: 28 }, { key: "pan", label: "PAN", type: "text", width: 12 },
          { key: "type", label: "TDS type", type: "text", width: 22 }, { key: "gross", label: "Gross", type: "money" }, { key: "rate", label: "Rate %", type: "text", width: 8 }, { key: "tds", label: "TDS", type: "money" }, { key: "note", label: "Note", type: "text", width: 18 }] },
      { title: "By type", rows: byType, columns: [{ key: "type", label: "TDS type", type: "text", width: 30 }, { key: "count", label: "Lines", type: "text", width: 8 }, { key: "gross", label: "Gross", type: "money" }, { key: "tds", label: "TDS", type: "money" }] },
      { title: "Deposits", rows: dep, columns: [{ key: "date", label: "Date", type: "date" }, { key: "voucher", label: "Voucher", type: "text", width: 20 }, { key: "reference", label: "Reference", type: "text", width: 20 }, { key: "amount", label: "Amount", type: "money" }] },
    ] };
}

// 5c: the TDS receivable register
async function tdsReceivableDoc(q: Record<string, any>): Promise<ReportDoc> {
  const m = String(q.month ?? "").match(/^(\d{4})-(\d{1,2})$/);
  if (!m || +m[2] < 1 || +m[2] > 12) throw new ExportError(400, "Choose the BS month, like 2083-09.");
  const { tdsReceivableReport } = await import("./tdsReceivable");
  const r = await tdsReceivableReport(+m[1], +m[2]);
  const rows: XRow[] = [];
  for (const c of r.byCustomer) {
    for (const l of r.lines.filter(x => x.customerId === c.customerId)) rows.push({ cells: { date: l.day, voucher: l.voucher, customer: nameCell(l.customer, "customer", l.customerId), invoices: l.invoices.join(", "), money: l.money, tds: l.tds, certificate: l.certificate ?? "waiting for certificate", running: l.running } });
    rows.push({ style: "subtotal", cells: { customer: `${c.customer}: ${c.receipts} receipt(s)`, money: c.money, tds: c.tds } });
  }
  rows.push({ style: "total", cells: { customer: "Total", money: r.totals.money, tds: r.totals.tds, certificate: r.totals.waiting ? `${r.totals.waiting} waiting` : "" } });
  const posted = r.posted;
  return { title: "TDS receivable", fileReport: "TDSReceivable", filePeriod: `${r.year}-${String(r.month).padStart(2, "0")}`, periodText: periodText(r.label, r.from, r.to),
    postedText: posted.postedUpTo ? `Posted up to ${bsWithAd(posted.postedUpTo)}` : "Posted up to: no day posted yet", warning: posted.warning, orientation: "landscape", zero: "dash",
    pdfRows: rows.length, extraLines: [r.yearEndNote],
    sections: [{ title: "TDS withheld by customers", rows,
      notes: [r.check.agrees ? `The posted TDS (Rs. ${money(r.check.documents)}) equals the 1460 debits from receipts in the ledger.` : `The posted TDS (Rs. ${money(r.check.documents)}) differs from the 1460 debits from receipts in the ledger (Rs. ${money(r.check.ledger)}).`],
      columns: [{ key: "date", label: "Date", type: "date" }, { key: "voucher", label: "Receipt", type: "text", width: 16 }, { key: "customer", label: "Customer", type: "text", width: 28 }, { key: "invoices", label: "Invoices settled", type: "text", width: 30 },
        { key: "money", label: "Money", type: "money" }, { key: "tds", label: "TDS", type: "money" }, { key: "certificate", label: "Certificate", type: "text", width: 22 }, { key: "running", label: "Running TDS", type: "money" }] }] };
}

// 5f: the VAT return (sales book, purchase book, summary)
async function vatReturnDoc(q: Record<string, any>): Promise<ReportDoc> {
  const m = String(q.month ?? "").match(/^(\d{4})-(\d{1,2})$/);
  if (!m || +m[2] < 1 || +m[2] > 12) throw new ExportError(400, "Choose the BS month, like 2083-09.");
  const { vatReturn } = await import("./vatReturn");
  const r = await vatReturn(+m[1], +m[2]);
  const book = (ls: any[], party: string) => [...ls.map(l => ({ cells: { date: l.day, ref: l.ref, against: l.against ?? "", party: nameCell(l.party ?? "", party, null), pan: l.pan ?? "", billNo: l.billNo ?? "",
      taxable: l.taxable, nonTaxable: l.nonTaxable ?? 0, export: 0, vat: l.vat, total: l.total, note: l.note ?? "" } })),
    { style: "total" as const, cells: { party: "Total", taxable: ls.reduce((t, l) => t + l.taxable, 0), vat: ls.reduce((t, l) => t + l.vat, 0), total: ls.reduce((t, l) => t + l.total, 0) } }];
  const cols = (party: string, bill: boolean) => [{ key: "date", label: "Date", type: "date" }, { key: "ref", label: bill ? "Voucher" : "Tax invoice / note", type: "text", width: 18 }, { key: "against", label: "Against", type: "text", width: 16 },
    { key: "party", label: party, type: "text", width: 26 }, { key: "pan", label: "PAN", type: "text", width: 12 }, ...(bill ? [{ key: "billNo", label: "Bill no.", type: "text", width: 14 }] : []),
    { key: "taxable", label: "Taxable", type: "money" }, { key: "nonTaxable", label: "Non-taxable", type: "money" }, { key: "export", label: "Export", type: "money" },
    { key: "vat", label: "VAT", type: "money" }, { key: "total", label: "Total", type: "money" }, { key: "note", label: "Note", type: "text", width: 22 }] as any;
  const sales = book(r.sales, "buyer"), purchases = book(r.purchases, "supplier");
  const S = r.summary;
  const summary = [
    { cells: { item: "Output VAT (sales book)", amount: S.output } }, { cells: { item: "Less input VAT (purchase book)", amount: -S.input } },
    { cells: { item: "Less credit brought forward", amount: -S.creditIn } },
    { style: "total" as const, cells: { item: S.payable > 0 ? "VAT payable" : "Credit carried forward", amount: S.payable > 0 ? S.payable : S.carryOut } },
  ];
  const posted = r.posted;
  return { title: "VAT return", fileReport: "VATReturn", filePeriod: `${r.year}-${String(r.month).padStart(2, "0")}`, periodText: periodText(r.label, r.from, r.to),
    postedText: posted.postedUpTo ? `Posted up to ${bsWithAd(posted.postedUpTo)}` : "Posted up to: no day posted yet", warning: posted.warning, orientation: "landscape", zero: "dash",
    pdfRows: sales.length + purchases.length + summary.length, extraLines: [r.due.text, r.filed ? `Filed: ${r.filed.voucherNo} on ${r.filed.day}` : "Not filed yet", ...(r.changedAfterFiling ? [r.changedAfterFiling.text] : [])],
    sections: [
      { title: "Sales book", rows: sales, columns: cols("Buyer", false),
        notes: [r.check.output.agrees ? `The posted output VAT (Rs. ${money(r.check.output.documents)}) equals the 2200 movement.` : `The posted output VAT (Rs. ${money(r.check.output.documents)}) differs from the 2200 movement (Rs. ${money(r.check.output.ledger)}).`] },
      { title: "Purchase book", rows: purchases, columns: cols("Supplier", true),
        notes: [r.check.input.agrees ? `The posted input VAT (Rs. ${money(r.check.input.documents)}) equals the 1450 movement.` : `The posted input VAT (Rs. ${money(r.check.input.documents)}) differs from the 1450 movement (Rs. ${money(r.check.input.ledger)}).`] },
      { title: "Summary", rows: summary, columns: [{ key: "item", label: "", type: "text", width: 40 }, { key: "amount", label: "Rs.", type: "money" }] as any },
    ] };
}

// 6b: Advance course fees (2350) as at a day
async function advanceFeesDoc(q: Record<string, any>): Promise<ReportDoc> {
  if (!isDay(q.at)) throw new ExportError(400, "Choose the day (?at=YYYY-MM-DD).");
  const { advanceCourseFees } = await import("./advanceFees");
  const r = await advanceCourseFees(String(q.at));
  const rows: XRow[] = [...r.list.map(l => ({ cells: { invoice: l.invoiceNo, student: nameCell(l.student ?? "", "student", null), course: `${l.course ?? ""} · ${l.batch ?? ""}`, dates: `${l.start} to ${l.end}`,
      days: `${l.daysGiven}/${l.days}`, billed: l.billed, earned: l.earned, toEarn: l.toEarn } })),
    { style: "total" as const, cells: { student: "Total", billed: r.totals.billed, earned: r.totals.earned, toEarn: r.totals.toEarn } }];
  const posted = r.posted;
  return { title: "Advance course fees", fileReport: "AdvanceCourseFees", filePeriod: r.at, periodText: `As at ${bsWithAd(r.at)}`,
    postedText: posted.postedUpTo ? `Posted up to ${bsWithAd(posted.postedUpTo)}` : "Posted up to: no day posted yet", warning: posted.warning, orientation: "landscape", zero: "dash", pdfRows: rows.length,
    extraLines: [r.lastEarningDay ? `Earned up to the last earning day, ${bsWithAd(r.lastEarningDay)}` : "Nothing earned yet"],
    sections: [{ title: "Fees billed, earned and still to earn", rows,
      notes: [r.check.agrees ? `2350 in the ledger (Rs. ${money(r.check.ledger)}) equals the fees still to earn.` : `2350 in the ledger (Rs. ${money(r.check.ledger)}) differs from the fees still to earn (Rs. ${money(r.check.expected)}). ${r.check.note}.`],
      columns: [{ key: "invoice", label: "Invoice", type: "text", width: 18 }, { key: "student", label: "Student", type: "text", width: 24 }, { key: "course", label: "Course and batch", type: "text", width: 30 },
        { key: "dates", label: "Dates", type: "text", width: 24 }, { key: "days", label: "Days", type: "text", width: 8 }, { key: "billed", label: "Billed", type: "money" }, { key: "earned", label: "Earned", type: "money" }, { key: "toEarn", label: "Still to earn", type: "money" }] }] };
}

// 6c: the school's reports
const docBase = (title: string, fileReport: string, filePeriod: string, periodText: string, pdfRows: number) => ({ title, fileReport, filePeriod, periodText,
  postedText: "School figures (from the school's own records, not the ledger)", warning: null, orientation: "landscape" as const, zero: "dash" as const, pdfRows });
async function feesDueDoc(q: Record<string, any>): Promise<ReportDoc> {
  if (!isDay(q.at)) throw new ExportError(400, "Choose the day (?at=YYYY-MM-DD).");
  const { feesDue, AGING } = await import("./schoolReports");
  const r = await feesDue(String(q.at));
  const label = Object.fromEntries(AGING.map(a => [a.key, a.label])) as Record<string, string>;
  const rows: XRow[] = [...r.list.map(l => ({ cells: { due: l.dueDate, invoice: l.invoice, billedTo: nameCell(l.billedTo ?? "", "customer", l.customerId), student: l.student ?? "", batch: l.batch ?? "",
      no: String(l.instalmentNo), owed: l.owed, aging: label[l.bucket], days: l.daysOverdue ? String(l.daysOverdue) : "" } })),
    ...AGING.map(a => ({ style: "subtotal" as const, cells: { billedTo: a.label, owed: r.buckets[a.key] } })),
    { style: "total" as const, cells: { billedTo: "Total owed", owed: r.total } }, { style: "total" as const, cells: { billedTo: "Overdue", owed: r.overdue } }];
  return { ...docBase("Course fees due", "FeesDue", r.at, `As at ${bsWithAd(r.at)}`, rows.length),
    sections: [{ title: "Instalments still owed", rows, columns: [{ key: "due", label: "Due", type: "date", width: 12 }, { key: "invoice", label: "Invoice", type: "text", width: 18 },
      { key: "billedTo", label: "Billed to", type: "text", width: 24 }, { key: "student", label: "Student", type: "text", width: 20 }, { key: "batch", label: "Course and batch", type: "text", width: 26 },
      { key: "no", label: "No.", type: "text", width: 5 }, { key: "owed", label: "Owed", type: "money" }, { key: "aging", label: "Aging", type: "text", width: 13 }, { key: "days", label: "Days overdue", type: "text", width: 8 }] }] };
}
async function feesCollectedDoc(q: Record<string, any>): Promise<ReportDoc> {
  if (!isDay(q.from) || !isDay(q.to) || String(q.from) > String(q.to)) throw new ExportError(400, "Choose the period (?from=YYYY-MM-DD&to=YYYY-MM-DD).");
  const { feesCollected } = await import("./schoolReports");
  const r = await feesCollected(String(q.from), String(q.to));
  const rows: XRow[] = [...r.list.map(l => ({ cells: { day: l.day, voucher: l.voucherNo, customer: l.customer ?? "", mode: l.mode + (l.bankAccount ? ` (${l.bankAccount})` : ""), invoices: l.invoices, fees: l.fees, released: l.released } })),
    ...r.modes.map(m => ({ style: "subtotal" as const, cells: { customer: `By ${m.mode}`, fees: m.fees } })),
    { style: "total" as const, cells: { customer: "Total", fees: r.totals.fees, released: r.totals.released } }];
  const refunds: XRow[] = [...r.refunds.map(f => ({ cells: { day: f.day, voucher: f.voucherNo, customer: f.customer ?? "", mode: f.paidVia === "drawer" ? `drawer (${f.cvNo ?? ""})` : `${f.paidVia} (${f.bankAccount ?? ""})`, invoices: f.receiptNo ?? "", fees: f.amount, released: null } })),
    { style: "total" as const, cells: { customer: "Total refunds", fees: r.totals.refunds } }];
  const cols = (money: string, rel: string | null, inv: string): Col[] => [{ key: "day", label: "Date", type: "date", width: 12 }, { key: "voucher", label: "Voucher", type: "text", width: 18 }, { key: "customer", label: "Customer", type: "text", width: 24 },
    { key: "mode", label: "Mode", type: "text", width: 18 }, { key: "invoices", label: inv, type: "text", width: 28 }, { key: "fees", label: money, type: "money" }, ...(rel ? [{ key: "released", label: rel, type: "money" as const }] : [])];
  return { ...docBase("Course fees collected", "FeesCollected", `${r.from}_to_${r.to}`, `${bsWithAd(r.from)} to ${bsWithAd(r.to)}`, rows.length + refunds.length + 2),
    sections: [{ title: "Receipts set against fee invoices", rows, columns: cols("Fees", "Released by credit notes", "Invoices") }, { title: "Refunds (RF)", rows: refunds, columns: cols("Refunded", null, "From receipt") }] };
}
async function batchFeesDoc(q: Record<string, any>): Promise<ReportDoc> {
  const { batchFees } = await import("./schoolReports");
  const today = new Date(Date.now() + 345 * 60000).toISOString().slice(0, 10);
  const r = await batchFees(int(q.batchId) ?? 0, today);
  if (!r) throw new ExportError(404, "Batch not found");
  const rows: XRow[] = [...r.list.map(l => ({ cells: { student: l.student ?? "", status: l.status, invoice: l.invoice ?? "", fee: l.fee, discount: l.discount, credited: l.credited, paid: l.paid, owed: l.owed, earned: l.earned } })),
    { style: "total" as const, cells: { student: "Total", ...r.totals } }];
  return { ...docBase(`Batch fees: ${r.batch.course ?? ""} · ${r.batch.name}`, "BatchFees", safePart(r.batch.name, `batch-${r.batch.id}`), `${bsWithAd(r.batch.startDate)} to ${bsWithAd(r.batch.endDate)}`, rows.length),
    extraLines: [r.lastEarningDay ? `Earned up to the last earning day, ${bsWithAd(r.lastEarningDay)}` : "Nothing earned yet"],
    sections: [{ title: "Each admission", rows, columns: [{ key: "student", label: "Student", type: "text", width: 24 }, { key: "status", label: "Status", type: "text", width: 11 }, { key: "invoice", label: "Invoice", type: "text", width: 18 },
      { key: "fee", label: "Fee", type: "money" }, { key: "discount", label: "Discount", type: "money" }, { key: "credited", label: "Credited", type: "money" }, { key: "paid", label: "Paid", type: "money" }, { key: "owed", label: "Owed", type: "money" }, { key: "earned", label: "Earned", type: "money" }] }] };
}

// Step 7: the payroll reports (admin and accountant; ?month=2083-09)
const payMonth = (q: Record<string, any>) => { const m = String(q.month ?? "").match(/^(\d{4})-(\d{1,2})$/); if (!m || +m[2] < 1 || +m[2] > 12) throw new ExportError(400, "Choose the BS month (?month=2083-09)."); return { y: +m[1], m: +m[2] }; };
const payBase = (title: string, fileReport: string, mm: { y: number; m: number }, label: string, pdfRows: number) => ({ title, fileReport, filePeriod: `${mm.y}-${String(mm.m).padStart(2, "0")}`, periodText: label,
  postedText: "Payroll figures (approved payslips)", warning: null, orientation: "landscape" as const, zero: "dash" as const, pdfRows });
async function payrollRegisterDoc(q: Record<string, any>): Promise<ReportDoc> {
  const mm = payMonth(q);
  const { payrollRegister } = await import("./payrollReports");
  const r = await payrollRegister(mm.y, mm.m);
  const cols: [string, string][] = [["gross", "Gross"], ["ssfEmployee", "SSF (staff)"], ["tds", "TDS"], ["advanceRecovery", "Advance"], ["fine", "Fine"], ["otherDeduction", "Other"], ["net", "Net"], ["ssfEmployer", "SSF (LHC)"], ["gratuity", "Gratuity"], ["paid", "Paid"]];
  const rows: XRow[] = [...r.list.map(l => ({ cells: { code: l.code, name: l.name, department: l.department, days: `${l.daysEmployed - l.unpaidDays}/${l.daysInMonth}`, ...Object.fromEntries(cols.map(([k]) => [k, l[k]])) } })),
    ...r.departments.map(d => ({ style: "subtotal" as const, cells: { name: `${d.department} (${d.count})`, gross: d.gross, net: d.net } })),
    { style: "total" as const, cells: { name: "Total", ...Object.fromEntries(cols.map(([k]) => [k, r.totals[k]])) } }];
  return { ...payBase("Payroll register", "PayrollRegister", mm, `${r.label} (${bsWithAd(r.from)} to ${bsWithAd(r.to)})`, rows.length),
    extraLines: [r.run ? `Status: ${r.run.status}${r.run.approvedBy ? `, approved by ${r.run.approvedBy}` : ""}` : "No payroll for this month", `Staff cost (gross + SSF (LHC) + gratuity): Rs. ${money(r.cost)}`],
    sections: [{ title: "Payslips", rows, columns: [{ key: "code", label: "Code", type: "text", width: 8 }, { key: "name", label: "Employee", type: "text", width: 22 }, { key: "department", label: "Department", type: "text", width: 11 },
      { key: "days", label: "Days", type: "text", width: 7 }, ...cols.map(([key, label]) => ({ key, label, type: "money" as const }))] }] };
}
async function salaryTdsDoc(q: Record<string, any>): Promise<ReportDoc> {
  const mm = payMonth(q);
  const { salaryTds } = await import("./payrollReports");
  const r = await salaryTds(mm.y, mm.m);
  const rows: XRow[] = [...r.list.map(l => ({ cells: { code: l.code, name: l.name, pan: l.pan ?? "(no PAN)", taxable: l.taxable, tds: l.tds, ytdTaxable: l.ytdTaxable, ytdTds: l.ytdTds } })),
    { style: "total" as const, cells: { name: "Total", taxable: r.totals.taxable, tds: r.totals.tds } }];
  return { ...payBase("TDS on salary", "SalaryTDS", mm, `${r.label} (fiscal year ${r.fiscalYear})`, rows.length), extraLines: [r.deposit.note, r.due.text],
    sections: [{ title: "Each employee", rows, columns: [{ key: "code", label: "Code", type: "text", width: 8 }, { key: "name", label: "Employee", type: "text", width: 24 }, { key: "pan", label: "PAN", type: "text", width: 12 },
      { key: "taxable", label: "Taxable this month", type: "money" }, { key: "tds", label: "TDS this month", type: "money" }, { key: "ytdTaxable", label: "Taxable this year", type: "money" }, { key: "ytdTds", label: "TDS this year", type: "money" }] }] };
}
async function ssfDoc(q: Record<string, any>): Promise<ReportDoc> {
  const mm = payMonth(q);
  const { ssfReport } = await import("./payrollReports");
  const r = await ssfReport(mm.y, mm.m);
  const rows: XRow[] = [...r.list.map(l => ({ cells: { code: l.code, name: l.name, ssfNo: l.ssfNo ?? "", base: l.base, employee: l.employee, employer: l.employer, total: l.total } })),
    { style: "total" as const, cells: { name: "Total", base: r.totals.base, employee: r.totals.employee, employer: r.totals.employer, total: r.totals.total } }];
  return { ...payBase("SSF contributions", "SSF", mm, r.label, rows.length),
    extraLines: [...(r.note ? [r.note] : []), `Deposited Rs. ${money(r.deposited)} · still to deposit Rs. ${money(r.toDeposit)}`, r.due.text],
    sections: [{ title: "Each employee in SSF", rows, columns: [{ key: "code", label: "Code", type: "text", width: 8 }, { key: "name", label: "Employee", type: "text", width: 24 }, { key: "ssfNo", label: "SSF number", type: "text", width: 14 },
      { key: "base", label: "Base (basic)", type: "money" }, { key: "employee", label: "Employee share", type: "money" }, { key: "employer", label: "Employer share", type: "money" }, { key: "total", label: "Total", type: "money" }] }] };
}

// ── IRD pack (2026-12-02): Sales Register, Purchase Register, Audit Trail, for a range of Nepal days (?from=&to=) ──
export function irdRange(q: Record<string, any>): { from: string; to: string } {
  const from = String(q.from ?? ""), to = String(q.to ?? "");
  if (!isDay(from) || !isDay(to)) throw new ExportError(400, "Choose the dates: from and to, like 2026-12-01.");
  if (from > to) throw new ExportError(400, "The start date is after the end date.");
  if ((Date.parse(to) - Date.parse(from)) / 86400000 > 400) throw new ExportError(400, "Choose at most one year (400 days).");
  return { from, to };
}
const irdBase = (title: string, fileReport: string, r: { from: string; to: string }, pdfRows: number) => ({ title, fileReport, filePeriod: `${bsCompact(r.from)}_to_${bsCompact(r.to)}`,
  periodText: `${bsWithAd(r.from)} to ${bsWithAd(r.to)}`, postedText: "Every document as issued (figures frozen on the document; not the ledger)", warning: null,
  orientation: "landscape" as const, zero: "dash" as const, pdfRows, signature: true });
// F8 (owner, 2026-12-15): one date column. The PDF prints a date as the BS date with the AD date under it, so it is headed
// "Date (BS) · AD"; Excel splits it into "Date (BS)" (text) and "Date (AD)" (a real date). Before, a BS text column sat beside a
// "Date (AD)" column that printed the BS date again.
const DATE_COL: Col = { key: "ad", label: "Date", pdfLabel: "Date (BS) · AD", type: "date", width: 13 };
const regCols = (party: string): Col[] => [DATE_COL,
  { key: "billNo", label: "Bill number", type: "text", width: 18 }, { key: "ref", label: "Reference", type: "text", width: 16 }, { key: "party", label: party, type: "text", width: 24 },
  { key: "pan", label: "PAN", type: "text", width: 11 }, { key: "total", label: "Total", type: "money" }, { key: "nonTaxable", label: "Non-taxable", type: "money" },
  { key: "taxable", label: "Taxable", type: "money" }, { key: "vat", label: "VAT", type: "money" }, { key: "status", label: "Type / state", type: "text", width: 22 }];
// Schedule 6 Sales Book (IRD build 1, 2026-12-15): Export sales and Discount after Non-taxable, in Schedule 6's order
const salesCols = (): Col[] => regCols("Buyer").flatMap(c => c.key === "nonTaxable" ? [c, { key: "exports", label: "Export sales", type: "money" } as Col, { key: "discount", label: "Discount", type: "money" } as Col] : [c]);
// the BS month and year of the period ("Poush 2083", or "Mangsir 2083 to Poush 2083")
const bsMonths = (r: { fromBs: string; toBs: string }) => { const m = (s: string) => s.replace(/^\d+\s+/, ""); return m(r.fromBs) === m(r.toBs) ? m(r.fromBs) : `${m(r.fromBs)} to ${m(r.toBs)}`; };
const regRows = (r: any, kind: string): XRow[] => [...r.lines.map((l: any) => ({ cells: { date: l.dayBs, ad: l.day, billNo: l.billNo, ref: l.ref ?? "", party: nameCell(l.party, kind, null), pan: l.pan ?? "",
  total: l.total, nonTaxable: l.nonTaxable, exports: l.exports ?? 0, discount: l.discount ?? 0, taxable: l.taxable, vat: l.vat, status: l.status } })),
  { style: "total" as const, cells: { date: "Total", total: r.totals.total, nonTaxable: r.totals.nonTaxable, exports: r.totals.exports ?? 0, discount: r.totals.discount ?? 0, taxable: r.totals.taxable, vat: r.totals.vat } }];
async function salesRegisterDoc(q: Record<string, any>): Promise<ReportDoc> {
  const { salesRegister } = await import("./irdRegisters");
  const range = irdRange(q);
  const r = await salesRegister(range.from, range.to);
  const rows = regRows(r, "customer");
  return { ...irdBase("Sales Book", "SalesRegister", r, rows.length),
    extraLines: [`Month: ${bsMonths(r)}`, "Every invoice, tax invoice, abbreviated tax invoice, course fee invoice and credit note in date order. A credit note is a negative line on its own date; a cancelled document stays with no amount.", "No exports: sales without VAT are shown as non-taxable."],
    sections: [{ title: "Sales", rows, columns: salesCols() }] };
}
async function purchaseRegisterDoc(q: Record<string, any>): Promise<ReportDoc> {
  const { purchaseRegister } = await import("./irdRegisters");
  const range = irdRange(q);
  const r = await purchaseRegister(range.from, range.to);
  const rows = regRows(r, "supplier");
  return { ...irdBase("Purchase Register (Purchase Book)", "PurchaseRegister", r, rows.length),
    extraLines: ["Purchase bills, debit notes (purchase returns, negative) and expenses with a supplier's bill, by bill date. No imports.", "A PAN bill's amount is non-taxable; a VAT bill shows its taxable amount and VAT."],
    sections: [{ title: "Purchases", rows, columns: regCols("Supplier") }] };
}
async function auditTrailDoc(q: Record<string, any>): Promise<ReportDoc> {
  const { auditTrail } = await import("./irdRegisters");
  const range = irdRange(q);
  const user = q.user ? String(q.user).slice(0, 40) : undefined;
  const r = await auditTrail(range.from, range.to, { user });
  const rows: XRow[] = r.lines.map(l => ({ cells: { date: l.dayBs, ad: l.day, time: l.time, user: l.user ?? "", action: l.action, document: l.document ?? "", detail: nameCell(l.detail, "detail", null) } }));
  return { ...irdBase("Audit Trail", "AuditTrail", r, rows.length),
    extraLines: [`Newest first, Nepal time.${user ? ` User: ${user}.` : ""}${r.truncated ? ` Only the newest ${r.limit} lines: narrow the dates.` : ""}`, "From the insert-only logs and the documents' own who/when fields; nothing in this list can be edited."],
    sections: [{ title: "Events", rows, columns: [DATE_COL, { key: "time", label: "Time", type: "text", width: 9 },
      { key: "user", label: "User", type: "text", width: 14 }, { key: "action", label: "Action", type: "text", width: 28 }, { key: "document", label: "Document", type: "text", width: 24 }, { key: "detail", label: "Detail", type: "text", width: 44 }] }] };
}

// F2 (owner, 2026-12-15): Sulimha's audit trail (Hotel > Books > Accounts), under Sulimha's header; LHC's stays as above
async function sulimhaAuditTrailDoc(q: Record<string, any>): Promise<ReportDoc> {
  const { auditTrail } = await import("./irdRegisters");
  const range = irdRange(q);
  const user = q.user ? String(q.user).slice(0, 40) : undefined;
  const r = await auditTrail(range.from, range.to, { user, book: "sulimha", hideGuestIds: q.hideGuestIds === "1" }); // set by the export route for an IRD login
  const rows: XRow[] = r.lines.map(l => ({ cells: { ad: l.day, time: l.time, user: l.user ?? "", action: l.action, document: l.document ?? "", detail: nameCell(l.detail, "detail", null) } }));
  return { ...irdBase("Sulimha Durbar: Audit Trail", "SulimhaAuditTrail", r, rows.length), business: await sulimhaHeader(),
    extraLines: [`Newest first, Nepal time.${user ? ` User: ${user}.` : ""}${r.truncated ? ` Only the newest ${r.limit} lines: narrow the dates.` : ""}`,
      "Hotel invoices, credit notes, payments and voids, prints and reprints, booking history, guest renames and channel changes, Sulimha's day reopens and month closes. From the insert-only logs and the documents' own who/when fields; nothing in this list can be edited."],
    sections: [{ title: "Events", rows, columns: [DATE_COL, { key: "time", label: "Time", type: "text", width: 9 },
      { key: "user", label: "User", type: "text", width: 14 }, { key: "action", label: "Action", type: "text", width: 28 }, { key: "document", label: "Document", type: "text", width: 24 }, { key: "detail", label: "Detail", type: "text", width: 44 }] }] };
}

// ── Step 10 H2a: Sulimha Durbar's registers, under Sulimha's own name and PAN ──
const SULIMHA_CERTIFY = "I certify that this book is complete and correct for the period shown.";
async function sulimhaHeader() {
  const { sulimha } = await import("../hotelFolio");
  const s = await sulimha(db);
  return [s.name, `${s.address} · ${s.vatEnabled ? "PAN/VAT" : "PAN"} ${s.pan ?? "(not set)"}`]; // PAN/VAT once Sulimha's VAT is on (2026-12-15)
}
// IRD Schedule 5 (Build 2 / B3): the master bill, the 20 attribute names exactly as Schedule 5 has them (Bill_Date prints the
// BS date with the AD date after it), then "Document" and "Against invoice"
async function hotelMasterBillDoc(q: Record<string, any>): Promise<ReportDoc> {
  const { hotelMasterBill, MASTER_BILL_COLUMNS } = await import("./hotelRegisters");
  const range = irdRange(q);
  const fy = q.fy ? String(q.fy).slice(0, 7) : undefined;
  const r = await hotelMasterBill(range.from, range.to, fy);
  const money = new Set(["Amount", "Discount", "Taxable_Amount", "Tax_Amount", "Total_Amount", "VAT_Refund_Amount"]);
  const columns: Col[] = [...MASTER_BILL_COLUMNS.map(c => ({ key: c, label: c, type: (money.has(c) ? "money" : "text") as ColType, width: c === "Customer_name" ? 20 : c === "Bill_Date" ? 18 : c === "Bill_no" ? 18 : c === "Payment_Method" ? 16 : 11 })),
    { key: "Document", label: "Document", type: "text", width: 11 }, { key: "Against invoice", label: "Against invoice", type: "text", width: 18 }];
  const text = (v: unknown) => (v == null ? "" : typeof v === "boolean" ? String(v) : String(v));
  const rows: XRow[] = r.lines.map((l: any) => ({ cells: Object.fromEntries(columns.map(c => [c.key, c.key === "Bill_Date" ? bsWithAd(l.Bill_Date) : c.key === "Customer_name" ? nameCell(l.Customer_name, "customer", null)
    : c.key === "Document" ? l.document : c.key === "Against invoice" ? text(l.againstInvoice) : money.has(c.key) ? l[c.key] : text(l[c.key])])) }));
  const tot = (label: string, s: Record<string, number>): XRow => ({ style: "total", cells: { "Bill_no": label, ...s } });
  return { ...irdBase("Master bill (IRD Schedule 5)", "SulimhaMasterBill", r, rows.length * 2 + 2), business: await sulimhaHeader(),
    extraLines: [`Fiscal year: ${fy ?? "all in these dates"}.`, "One row per invoice and per credit note (a credit note is its own row, against its invoice; its amounts are what it credits).",
      "Sync with IRD and Is_realtime: not sent, CBMS is not connected yet. VAT_Refund_Amount: 0 (no Schedule 8 refund yet). Transaction Id: the payment references entered, if any. Printed_Time: Nepal time."],
    sections: [{ title: "Master bill", columns, rows: [...rows, tot("Total bills", r.totals.bills), tot("Total credit notes", r.totals.creditNotes)] }],
    // 22 columns do not fit one A4 page: the PDF prints attributes 1-10 (the amounts), then Bill_no with 11-20 (the status)
    pdfSections: [{ title: "Master bill (1 of 2): attributes 1 to 10", columns: columns.slice(0, 10), rows: [...rows, tot("Total bills", r.totals.bills), tot("Total credit notes", r.totals.creditNotes)] },
      { title: "Master bill (2 of 2): Bill_no and attributes 11 to 20", columns: [columns[1], ...columns.slice(10)], rows }] };
}
// Procedure 6 ट: corrected and cancelled records, who, when and why
async function hotelCorrectionsDoc(q: Record<string, any>): Promise<ReportDoc> {
  const { hotelCorrections } = await import("./hotelRegisters");
  const range = irdRange(q);
  const r = await hotelCorrections(range.from, range.to);
  const rows: XRow[] = r.lines.map(l => ({ cells: { ad: l.day, time: l.time, user: l.user ?? "", action: l.action, document: l.document ?? "", detail: nameCell(l.detail, "detail", null) } }));
  return { ...irdBase("Corrected and cancelled records", "SulimhaCorrections", r, rows.length), business: await sulimhaHeader(),
    extraLines: ["Credit notes (corrections and cancellations), payment voids, guest renames and booking channel changes, newest first, Nepal time.", "Nothing is edited or deleted: each correction is its own record with who, when and why."],
    sections: [{ title: "Corrections", rows, columns: [DATE_COL, { key: "time", label: "Time", type: "text", width: 9 }, { key: "user", label: "Who", type: "text", width: 14 },
      { key: "action", label: "What", type: "text", width: 24 }, { key: "document", label: "Document", type: "text", width: 24 }, { key: "detail", label: "Why / detail", type: "text", width: 48 }] }] };
}
async function hotelSalesRegisterDoc(q: Record<string, any>): Promise<ReportDoc> {
  const { hotelSalesRegister } = await import("./hotelRegisters");
  const range = irdRange(q);
  const r = await hotelSalesRegister(range.from, range.to);
  const rows = regRows(r, "customer");
  return { ...irdBase("Sales Book", "SulimhaSalesRegister", r, rows.length), business: await sulimhaHeader(), certify: SULIMHA_CERTIFY,
    extraLines: [`Month: ${bsMonths(r)}`, "Every Sulimha invoice (SD-), tax invoice (SD-TI-) and credit note (SD-CN-) in date order. A credit note is a negative line on its own date.", "Invoices before Sulimha's VAT date carry no VAT: their amount is non-taxable.", "No export sales. Discount: the invoice's discount lines, already taken off its taxable amount.",
      ...(r.lines.some((l: any) => l.source === "paper") ? ["Paper tax invoices and credit notes: written by hand before the app's invoices count, entered here as printed (not in the SD- series)."] : [])],
    sections: [{ title: "Sales", rows, columns: salesCols() }] };
}
async function hotelPaymentsDoc(q: Record<string, any>): Promise<ReportDoc> {
  const { hotelPayments } = await import("./hotelRegisters");
  const range = irdRange(q);
  const r = await hotelPayments(range.from, range.to);
  const rows: XRow[] = [...r.lines.map(l => ({ cells: { date: l.dayBs, ad: l.day, receipt: l.receiptNo ?? "", kind: l.kind, mode: l.mode, guest: nameCell(l.guest, "customer", null), booking: l.reservationId ? `#${l.reservationId}` : "", amount: l.amount, status: l.status, note: l.note } })),
    ...r.byMode.map(m => ({ style: "subtotal" as const, cells: { date: m.platform ? "Owed by platform" : "Received, by mode", mode: m.mode, amount: m.amount } })),
    { style: "total" as const, cells: { date: "Received by Sulimha", amount: r.receivedTotal } }, { style: "total" as const, cells: { date: "Owed by platforms", amount: r.platformTotal } },
    ...(r.keptTotal ? [{ style: "subtotal" as const, cells: { date: "Deposits kept (not in the totals)", amount: r.keptTotal } }] : []),
    ...(r.commissionPaidTotal ? [{ style: "subtotal" as const, cells: { date: "Commission paid to platforms (not in the totals)", amount: -r.commissionPaidTotal } }] : [])];
  return { ...irdBase("Sulimha Durbar: Payments by mode", "SulimhaPayments", r, rows.length), business: await sulimhaHeader(),
    extraLines: ["Received by Sulimha: deposits and payments it took (SD-RC- receipts) and platform settlements, less refunds. Owed by platforms: the OTA collect and agency credit shares, money the platforms still owe Sulimha, never money in hand. Kept deposits are listed and in neither total. A void line is shown and not counted."],
    sections: [{ title: "Payments", rows, columns: [DATE_COL, { key: "receipt", label: "Receipt", type: "text", width: 18 },
      { key: "kind", label: "Kind", type: "text", width: 9 }, { key: "mode", label: "Mode", type: "text", width: 26 }, { key: "guest", label: "Guest", type: "text", width: 20 }, { key: "booking", label: "Booking", type: "text", width: 8 },
      { key: "amount", label: "Amount", type: "money" }, { key: "status", label: "State", type: "text", width: 14 }, { key: "note", label: "Reason / reference", type: "text", width: 22 }] }] };
}
async function hotelDepositsDoc(_q: Record<string, any>): Promise<ReportDoc> {
  const { hotelDepositsHeld } = await import("./hotelRegisters");
  const { nepalDay } = await import("../ledgerData");
  const day = nepalDay(new Date());
  const r = await hotelDepositsHeld();
  const rows: XRow[] = [...r.lines.map(l => ({ cells: { booking: `#${l.reservationId}`, guest: nameCell(l.guest, "customer", null), room: l.room ?? "", arrival: l.arrival, status: l.status.replace(/_/g, " "), paid: l.paid, platform: l.platform, invoiced: l.invoiced, held: l.held } })),
    { style: "total" as const, cells: { booking: "Total", held: r.total } }];
  return { title: "Sulimha Durbar: Deposits held", fileReport: "SulimhaDepositsHeld", filePeriod: bsCompact(day), periodText: `As at ${bsWithAd(day)}`, postedText: "From the payments and invoices as recorded (no ledger)", warning: null,
    orientation: "landscape", zero: "dash", pdfRows: rows.length, signature: true, business: await sulimhaHeader(),
    extraLines: ["Money received for a booking beyond what its invoices still ask for: deposits before check-in, and cancelled bookings' deposits not yet refunded or kept."],
    sections: [{ title: "Deposits held", rows, columns: [{ key: "booking", label: "Booking", type: "text", width: 9 }, { key: "guest", label: "Guest", type: "text", width: 24 }, { key: "room", label: "Room", type: "text", width: 8 },
      { key: "arrival", label: "Arrival", type: "date", width: 11 }, { key: "status", label: "State", type: "text", width: 12 }, { key: "paid", label: "Received", type: "money" }, { key: "platform", label: "Platform owes", type: "money" }, { key: "invoiced", label: "Invoiced", type: "money" }, { key: "held", label: "Held", type: "money" }] }] };
}

// Migration 044: what platforms and payers still owe, and the commission lines (as at today; no ledger)
async function hotelReceivablesDoc(_q: Record<string, any>): Promise<ReportDoc> {
  const { hotelReceivables } = await import("./hotelRegisters");
  const r = await hotelReceivables();
  const rows: XRow[] = [];
  for (const g of r.groups) {
    for (const l of g.lines) rows.push({ cells: { payer: g.payerName, booking: `#${l.reservationId}${l.bookingRef ? ` ${l.bookingRef}` : ""}`, guest: nameCell(l.guest, "customer", null), out: bsLabelOf(l.departure), due: bsLabelOf(l.dueDay), dueAd: l.dueDay,
      deferred: l.deferred, settled: l.settled, owed: l.owed, late: l.daysOverdue ? dayCount(l.daysOverdue) : "" } });
    rows.push({ style: "subtotal" as const, cells: { payer: `${g.payerName} total`, owed: g.owed, late: g.overdue ? `overdue ${money(g.overdue)}` : "" } });
  }
  rows.push({ style: "total" as const, cells: { payer: "Total owed", owed: r.total } });
  return { title: "Sulimha Durbar: Platform and payer receivables", fileReport: "SulimhaReceivables", filePeriod: bsCompact(r.today), periodText: `As at ${bsWithAd(r.today)}`, postedText: "From the payments and settlements as recorded (no ledger)", warning: null,
    orientation: "landscape", zero: "dash", pdfRows: rows.length, signature: true, business: await sulimhaHeader(),
    extraLines: ["One line per booking: what the platform or payer owes (OTA collect, agency credit, or a balance left on account at check-out) less what its settlements covered. A payment with no due date is due on the check-out day."],
    sections: [{ title: "Receivables", rows, columns: [{ key: "payer", label: "Platform / payer", type: "text", width: 20 }, { key: "booking", label: "Booking", type: "text", width: 16 }, { key: "guest", label: "Guest", type: "text", width: 20 },
      { key: "out", label: "Check-out (BS)", type: "text", width: 14 }, { key: "due", label: "Due (BS)", type: "text", width: 14 }, { key: "dueAd", label: "Due (AD)", type: "date", width: 11 },
      { key: "deferred", label: "Owed at first", type: "money" }, { key: "settled", label: "Settled", type: "money" }, { key: "owed", label: "Still owed", type: "money" }, { key: "late", label: "Late", type: "text", width: 12 }] }] };
}
async function hotelCommissionsDoc(q: Record<string, any>): Promise<ReportDoc> {
  const { hotelCommissions } = await import("./hotelRegisters");
  const r = await hotelCommissions(q.status ? String(q.status) : undefined);
  const MODE: Record<string, string> = { deducted: "deducted from payout", full_pay_bill_later: "billed separately" };
  const BANK: Record<string, string> = { nabil: "Nabil", hbl: "HBL", cash: "Cash", third_party: "Third party" };
  const rows: XRow[] = [];
  let key = "", sub = 0;
  const flush = () => { if (key) rows.push({ style: "subtotal" as const, cells: { month: `${key} total`, amount: sub } }); };
  for (const l of r.lines) {
    const k = `${l.month} ${l.channel}`;
    if (k !== key) { flush(); key = k; sub = 0; }
    if (l.status !== "void") sub = Math.round((sub + l.amount) * 100) / 100;
    rows.push({ cells: { month: l.month, channel: l.channel, booking: `#${l.reservationId}${l.bookingRef ? ` ${l.bookingRef}` : ""}`, guest: nameCell(l.guest, "customer", null), mode: MODE[l.mode] ?? l.mode,
      due: l.dueBs, dueAd: l.dueDay, amount: l.amount, state: l.status === "paid" ? `paid ${l.paidBs ?? ""}${l.paidBank ? ` (${BANK[l.paidBank] ?? l.paidBank})` : ""}${l.paymentNo ? ` ${l.paymentNo}` : ""}${l.paidCurrency === "USD" ? ` US$ ${l.paidUsdAmount} at ${l.paidUsdRate}` : ""}${l.paidFxDifference ? `, exch. diff. ${money(l.paidFxDifference)}` : ""}` : l.status === "void" ? `void: ${l.voidReason ?? ""}` : l.overdue ? `overdue ${dayCount(l.daysOverdue)}` : "open" } });
  }
  flush();
  rows.push({ style: "total" as const, cells: { month: "Open", amount: r.totals.open } }, { style: "total" as const, cells: { month: "Paid or deducted", amount: r.totals.paid } });
  return { title: "Sulimha Durbar: OTA and agency commission", fileReport: "SulimhaCommissions", filePeriod: bsCompact(r.today), periodText: `As at ${bsWithAd(r.today)}`, postedText: "From the commission lines as recorded (no ledger)", warning: null,
    orientation: "landscape", zero: "dash", pdfRows: rows.length, signature: true, business: await sulimhaHeader(),
    extraLines: [`One line per booking, by check-out month (${r.basis === "bs" ? "BS" : "AD calendar"} month). A month's commission is due on the ${r.dueDom}th of the next month. Void lines are listed and not counted.`],
    sections: [{ title: "Commission", rows, columns: [{ key: "month", label: "Month", type: "text", width: 12 }, { key: "channel", label: "Platform", type: "text", width: 16 }, { key: "booking", label: "Booking", type: "text", width: 16 },
      { key: "guest", label: "Guest", type: "text", width: 18 }, { key: "mode", label: "How", type: "text", width: 18 }, { key: "due", label: "Due (BS)", type: "text", width: 14 }, { key: "dueAd", label: "Due (AD)", type: "date", width: 11 },
      { key: "amount", label: "Commission", type: "money" }, { key: "state", label: "State", type: "text", width: 22 }] }] };
}

// ── H2b: Hotel > Accounts (Sulimha's own book), under Sulimha's header (its name, address and PAN) ──
// The same functions as the Hotel > Accounts screens (lib/sulimhaBooks.ts); Sulimha's book only, never added to LHC's.
async function sulimhaPeriod(q: Record<string, any>) {
  const { bookState } = await import("../sulimhaBooks");
  const { nepalDay } = await import("../ledgerData");
  const st = await bookState(db);
  const from = isDay(q.from) ? String(q.from) : st.startDate, to = isDay(q.to) ? String(q.to) : nepalDay(new Date());
  if (from > to) throw new ExportError(400, "The period's start is after its end.");
  const posted = ((await db.execute((await import("drizzle-orm")).sql`SELECT max(day)::text AS d FROM posting_days WHERE book = 'sulimha'`)) as any).rows?.[0]?.d ?? null;
  return { from, to, periodText: `${bsWithAd(from)} to ${bsWithAd(to)}`, postedText: posted ? `Posted up to ${bsWithAd(posted)}` : "Nothing posted yet", warning: !posted || posted < to ? `Days after ${posted ?? "the start"} are not posted yet; their figures are not included.` : null };
}
async function sulimhaTrialBalanceDoc(q: Record<string, any>): Promise<ReportDoc> {
  const { sulimhaTrialBalance } = await import("../sulimhaBooks");
  const p = await sulimhaPeriod(q);
  const tb: any = await sulimhaTrialBalance(db, p.from, p.to);
  const rows: XRow[] = [];
  for (const g of tb.groups) {
    rows.push({ style: "heading", cells: { account: g.label } });
    for (const r of g.rows) rows.push({ cells: { account: `${r.code} ${r.name}`, openingDr: r.openingDr, openingCr: r.openingCr, periodDr: r.periodDr, periodCr: r.periodCr, closingDr: r.closingDr, closingCr: r.closingCr } });
    rows.push({ style: "subtotal", cells: { account: `${g.label} subtotal`, ...g.subtotal } });
  }
  rows.push({ style: "total", cells: { account: tb.balanced ? "Total (balanced)" : "Total (NOT balanced)", ...tb.totals } });
  return { title: "Sulimha Durbar: Trial Balance", fileReport: "SulimhaTrialBalance", filePeriod: `${bsCompact(p.from)}_to_${bsCompact(p.to)}`, periodText: p.periodText, postedText: p.postedText, warning: p.warning,
    orientation: "landscape", zero: "dash", pdfRows: rows.length, business: await sulimhaHeader(),
    sections: [{ title: "Trial Balance for the period", rows, columns: [{ key: "account", label: "Account", type: "text", width: 40 },
      ...["openingDr", "openingCr", "periodDr", "periodCr", "closingDr", "closingCr"].map(k => ({ key: k, label: k.replace(/(Dr|Cr)$/, " $1").replace(/^./, c => c.toUpperCase()), type: "money" as const }))] }] };
}
async function sulimhaStatementDocs(q: Record<string, any>, which: "pl" | "bs"): Promise<ReportDoc> {
  const { sulimhaStatements } = await import("../sulimhaBooks");
  const p = await sulimhaPeriod(q);
  const s: any = await sulimhaStatements(db, p.from, p.to);
  const lines = (title: string, ls: any[], total: number, totalLabel: string): XRow[] => [{ style: "heading", cells: { line: title } },
    ...ls.map(l => ({ cells: { line: `${l.code} ${l.name}`, amount: l.amount } })), { style: "subtotal", cells: { line: totalLabel, amount: total } }];
  const sum = (ls: any[]) => Math.round(ls.reduce((t, l) => t + l.amount, 0) * 100) / 100;
  const rows: XRow[] = which === "pl"
    ? [...lines("Income", s.profitLoss.income, s.profitLoss.totalIncome, "Total income"), ...lines("Expenses", s.profitLoss.expenses, s.profitLoss.totalExpenses, "Total expenses"),
       { style: "total", cells: { line: s.profitLoss.netProfit >= 0 ? "Net profit" : "Net loss", amount: s.profitLoss.netProfit } }]
    : [...lines("Assets", s.balanceSheet.assets, s.balanceSheet.totalAssets, "Total assets"), ...lines("Liabilities", s.balanceSheet.liabilities, sum(s.balanceSheet.liabilities), "Total liabilities"),
       ...lines("Equity", s.balanceSheet.equity, sum(s.balanceSheet.equity), "Total equity"), { cells: { line: "Profit to date", amount: s.balanceSheet.profitToDate } },
       { style: "total", cells: { line: s.balanceSheet.balanced ? "Total liabilities and equity (equals total assets)" : "Total liabilities and equity (DOES NOT equal total assets)", amount: s.balanceSheet.totalLiabilitiesEquity } }];
  const pl = which === "pl";
  return { title: `Sulimha Durbar: ${pl ? "Profit and Loss" : "Balance Sheet"}`, fileReport: pl ? "SulimhaProfitLoss" : "SulimhaBalanceSheet",
    filePeriod: pl ? `${bsCompact(p.from)}_to_${bsCompact(p.to)}` : bsCompact(p.to), periodText: pl ? p.periodText : `As at ${bsWithAd(p.to)}`, postedText: p.postedText, warning: p.warning,
    orientation: "portrait", zero: "dash", pdfRows: rows.length, business: await sulimhaHeader(),
    sections: [{ title: pl ? "Profit and Loss" : "Balance Sheet", rows, columns: [{ key: "line", label: pl ? "Income and expenses" : "Assets, liabilities and equity", type: "text", width: 48 }, { key: "amount", label: "Amount (Rs.)", type: "money" }] }] };
}

// ── Build 17: Sulimha's Purchase Register (IRD's purchase book, Rule 23(1)(chha): the "Nepali PB" template's 16 columns in its
// order, in English for the PDF's font) and Sulimha's VAT return ──
const PB_COLS: Col[] = [DATE_COL, { key: "billNo", label: "Invoice no.", type: "text", width: 16 }, { key: "noticeNo", label: "Customs notice no.", type: "text", width: 14 },
  { key: "supplier", label: "Supplier", type: "text", width: 22 }, { key: "pan", label: "Supplier PAN", type: "text", width: 11 },
  { key: "description", label: "Goods or services", type: "text", width: 20 }, { key: "quantity", label: "Quantity", type: "text", width: 8 }, { key: "unit", label: "Unit", type: "text", width: 7 },
  { key: "total", label: "Total purchase", type: "money" }, { key: "exempt", label: "Exempt purchase or import", type: "money" },
  { key: "localValue", label: "Taxable purchase (not capital): value", type: "money" }, { key: "localVat", label: "Taxable purchase (not capital): tax", type: "money" },
  { key: "importValue", label: "Taxable import (not capital): value", type: "money" }, { key: "importVat", label: "Taxable import (not capital): tax", type: "money" },
  { key: "capitalValue", label: "Capital purchase or import: value", type: "money" }, { key: "capitalVat", label: "Capital purchase or import: tax", type: "money" }];
const MONEY_KEYS = ["total", "exempt", "localValue", "localVat", "importValue", "importVat", "capitalValue", "capitalVat"] as const;
const pbRows = (rows: any[], totals: any): XRow[] => [...rows.map(r => ({ cells: { date: r.dayBs, ad: r.day, billNo: r.billNo, noticeNo: r.noticeNo ?? "", supplier: nameCell(r.supplierName, "supplier", null),
  pan: r.supplierPan ?? "", description: pdfDrawable(r.description ?? "") ? r.description : { text: r.description, pdf: r.description === MIXED_ITEMS ? "Several items (see Excel)" : "(description in Excel)" }, quantity: r.quantity == null ? "" : String(r.quantity), unit: r.unit ?? "", ...Object.fromEntries(MONEY_KEYS.map(k => [k, r[k]])) } })),
  { style: "total" as const, cells: { date: "Total", ...Object.fromEntries(MONEY_KEYS.map(k => [k, totals[k]])) } }];
const PB_NOTES = ["Debit notes (purchase returns) and voids are negative lines: a void on the day it was done.",
  "A purchase whose VAT cannot be claimed is in the total only (IRD's book has no column for it).",
  "VAT books only: nothing here is posted to Sulimha's ledger yet; bills before 1 Magh 2083 never will be (before the ledger start)."];
async function sulimhaPurchaseRegisterDoc(q: Record<string, any>): Promise<ReportDoc> {
  const { purchaseRegister } = await import("../sulimhaPurchases");
  const range = irdRange(q);
  const r = await purchaseRegister(db, range.from, range.to);
  const rows = pbRows(r.rows, r.totals);
  return { ...irdBase("Purchase Book", "SulimhaPurchaseRegister", range, rows.length), business: await sulimhaHeader(), certify: SULIMHA_CERTIFY,
    extraLines: [`Month: ${bsMonths({ fromBs: bsLabelOf(range.from), toBs: bsLabelOf(range.to) })}`, "IRD's purchase book (VAT Rules 2053, rule 23(1)(chha)): every Sulimha purchase bill, import and debit note by its date."],
    sections: [{ title: "Purchases", rows, columns: PB_COLS, notes: PB_NOTES }] };
}
async function sulimhaVatReturnDoc(q: Record<string, any>): Promise<ReportDoc> {
  const { sulimhaVatReturn, daysLate, KIND_WORDS } = await import("./sulimhaVatReturn");
  const [y, m] = String(q.month ?? "").split("-").map(Number);
  if (!(Number.isInteger(y) && Number.isInteger(m) && m >= 1 && m <= 12)) throw new ExportError(400, "Choose the BS month, like 2083-09.");
  let r: Awaited<ReturnType<typeof sulimhaVatReturn>>;
  try { r = await sulimhaVatReturn(y, m); } catch (e: any) { throw new ExportError(e?.status ?? 400, e?.message ?? "No return for that month."); }
  const sum: XRow[] = [["Output VAT (sales)", r.summary.output], ["Input VAT (purchases claimed)", r.summary.input], ["Credit brought in", r.summary.creditIn],
    ["VAT payable", r.summary.payable], ["Credit carried out", r.summary.carryOut]].map(([k, v], i) => ({ style: i === 3 ? "total" as const : undefined, cells: { item: k as string, amount: v as number } }));
  const sales: XRow[] = [...r.sales.map(l => ({ cells: { date: l.dayBs, ad: l.day, billNo: l.billNo, party: nameCell(l.party, "customer", null), pan: l.pan ?? "", source: l.source === "paper" ? "paper" : "app",
    total: l.total, nonTaxable: l.nonTaxable, taxable: l.taxable, vat: l.vat } })),
    { style: "total" as const, cells: { date: "Total", total: r.sales.reduce((t, l) => t + l.total, 0), vat: r.summary.output } }];
  // Build 21: what the IRD portal added to a late return, apart from the VAT; only when the filing has any (else as before)
  const late = (r.filed as any)?.late as (import("./sulimhaVatReturn").LateFees & { fees: number; datePaidBs: string | null }) | undefined;
  const lateDays = late && r.filed ? daysLate(r.due.day, r.filed.day, late.datePaid) : 0;
  const lateSection = late ? [{ title: "Paid with the return (not VAT)", columns: [{ key: "item", label: "", type: "text" as const, width: 32 }, { key: "amount", label: "Rs", type: "money" as const }],
    rows: [["VAT payable", r.summary.payable], ["Late fee", late.lateFee], ["Interest", late.interest], ["Penalty", late.penalty], ["Amount paid", r.filed!.paid]]
      .map(([k, v], i) => ({ style: i === 4 ? "total" as const : undefined, cells: { item: k as string, amount: v as number } })),
    notes: [...(lateDays ? [`Filed or paid ${lateDays} day${lateDays === 1 ? "" : "s"} after the due day (${r.due.dayBs}).`] : []),
      ...(late.datePaidBs ? [`Paid on ${late.datePaidBs}.`] : []), ...(late.paymentReference ? [`Payment reference: ${late.paymentReference}.`] : []),
      ...(late.paidFromNote ? [`Paid from (for the books later): ${late.paidFromNote}.`] : []), ...(late.note ? [`Note: ${late.note}`] : []),
      "The late fee, interest and penalty are as the IRD portal showed them. They are not VAT: not in the sales or purchase book, the IRD upload files or the figures above, and nothing posts to the ledger."] }] : [];
  // 080: only when there is something to show, so a filing made before it downloads exactly as it did
  const kinds: XRow[] = r.totals ? (["sales", "purchases"] as const).flatMap(side => r.totals![side].map(t => ({ cells: { side: side === "sales" ? "Sales" : "Purchases", kind: KIND_WORDS[t.kind], rate: t.kind === "exempt" ? "" : `${t.rate}%`, value: t.value, vat: t.vat } }))) : [];
  const kindSection = kinds.length ? [{ title: r.filed ? "Totals by kind and rate, as filed" : "Totals by kind and rate", rows: kinds, columns: [{ key: "side", label: "", type: "text" as const, width: 11 }, { key: "kind", label: "Kind", type: "text" as const, width: 22 },
    { key: "rate", label: "VAT rate", type: "text" as const, width: 9 }, { key: "value", label: "Value", type: "money" as const }, { key: "vat", label: "VAT", type: "money" as const }],
    notes: ["VAT is the sum of the VAT on the documents. The rate is the one in force on each document's day. VAT that is not claimable is not in the input VAT."] }] : [];
  const pf = r.record?.paidFromLabel, voids = r.history.map(voidedText);
  const ticks = (Object.entries({ ...r.checklist }) as [string, any][]).map(([k, v]) => ({ cells: { item: k === "filed" ? "Return filed" : k === "sales_uploaded" ? "Sales book uploaded" : "Purchase book uploaded",
    state: v ? `${v.dayBs}, by ${v.by}` : "not yet" } }));
  return { title: "VAT return", fileReport: "SulimhaVatReturn", filePeriod: `${y}-${String(m).padStart(2, "0")}`, periodText: `${r.label} (${bsWithAd(r.from)} to ${bsWithAd(r.to)})`,
    postedText: "Sulimha's VAT books (not the ledger)", warning: r.draft, orientation: "landscape", zero: "dash", signature: true, certify: SULIMHA_CERTIFY,
    business: await sulimhaHeader(), pdfRows: sum.length + sales.length + r.purchases.length + 12 + (late ? 12 : 0) + kinds.length + voids.length,
    extraLines: [...(r.nil ? [r.nil] : []), ...(r.filed ? [`Filed on ${bsLabelOf(r.filed.day)}, acknowledgement ${r.filed.ackNo}, paid Rs ${r.filed.paid.toFixed(2)}.`] : [voids.length && !r.history[0].corrected ? "Reopened: file it again." : "Not filed yet."]), ...(pf ? [`Paid from: ${pf}.`] : []), ...voids, r.due.text, r.ledger],
    sections: [
      { title: "Summary", columns: [{ key: "item", label: "", type: "text", width: 32 }, { key: "amount", label: "Rs", type: "money" }], rows: sum },
      ...lateSection, ...kindSection,
      { title: "Sales book", columns: [DATE_COL, { key: "billNo", label: "Invoice no.", type: "text", width: 16 }, { key: "party", label: "Buyer", type: "text", width: 22 }, { key: "pan", label: "PAN", type: "text", width: 11 },
        { key: "source", label: "Made", type: "text", width: 7 }, { key: "total", label: "Total", type: "money" }, { key: "nonTaxable", label: "Non-taxable", type: "money" },
        { key: "taxable", label: "Taxable", type: "money" }, { key: "vat", label: "VAT", type: "money" }], rows: sales,
        notes: ["Paper invoices and credit notes, and the app's invoices from the go-live date; credit notes are negative."] },
      { title: "Purchase book (claimed this month)", columns: PB_COLS, rows: pbRows(r.purchases, r.purchaseTotals), notes: [...PB_NOTES.slice(0, 2), "A bill is claimed in its own month, or in the next month not filed yet when its own was filed (claimed late)."] },
      { title: "Check against the registers", columns: [{ key: "item", label: "", type: "text", width: 30 }, { key: "register", label: "Register", type: "money" }, { key: "thisReturn", label: "This return", type: "money" }, { key: "state", label: "", type: "text", width: 18 }],
        rows: [{ cells: { item: "Output VAT: the Sales Book", register: r.check.output.register, thisReturn: r.check.output.book, state: r.check.output.agrees ? "agrees" : "differs" } },
          { cells: { item: "Input VAT: the Purchase Register", register: r.check.input.register, thisReturn: r.check.input.book, state: r.check.input.agrees ? "agrees" : "differs (see the note)" } }],
        notes: [r.check.input.note] },
      { title: "Checklist", columns: [{ key: "item", label: "", type: "text", width: 26 }, { key: "state", label: "Done", type: "text", width: 30 }], rows: ticks },
    ] };
}

const voidedText = (f: import("./sulimhaVatReturn").FilingRecord) =>
  `${f.corrected ? "VOIDED, record corrected" : "VOIDED"}: the filing of ${f.dayBs}, acknowledgement ${f.ackNo}, paid Rs ${f.paid.toFixed(2)}; by ${f.voidedBy} on ${f.voidedOnBs}. Reason: ${f.voidReason}`;
// 080: the VAT filing register of one fiscal year: every month from the registration, and every voided filing under its month
async function sulimhaVatFilingsDoc(q: Record<string, any>): Promise<ReportDoc> {
  const { sulimhaPeriods, fyWords } = await import("./sulimhaVatReturn");
  const fy = Number(q.fy);
  if (!(Number.isInteger(fy) && fy >= 2080 && fy <= 2100)) throw new ExportError(400, "Choose the fiscal year, like 2083.");
  const list = (await sulimhaPeriods(undefined, fy)).periods.reverse();
  if (!list.length) throw new ExportError(400, `Sulimha has no VAT return in ${fyWords(fy)}.`);
  type Rec = import("./sulimhaVatReturn").FilingRecord;
  const filing = (f: Rec) => ({ lateFee: f.lateFee, interest: f.interest, penalty: f.penalty, paid: f.paid, filedOn: f.dayBs, ackNo: f.ackNo, from: f.paidFromLabel ?? f.paidFromNote ?? "", by: f.filedBy });
  const rows: XRow[] = list.flatMap(p => [
    { cells: { month: p.label, status: p.statusWords, output: p.output, input: p.input, creditIn: p.creditIn, payable: p.payable, carryOut: p.carryOut, due: p.dueBs, late: p.filing || p.status === "overdue" || p.status === "reopened" ? String(p.daysLate || "") : "", ...(p.filing ? filing(p.filing) : {}) } },
    ...p.voided.map(f => ({ cells: { month: p.label, status: f.corrected ? "VOIDED (corrected)" : "VOIDED", output: f.output, input: f.input, creditIn: f.creditIn, payable: f.payable, carryOut: f.carryOut, ...filing(f),
      why: `${f.voidReason} (${f.voidedBy}, ${f.voidedOnBs})` } }))]);
  const filed = list.flatMap(p => p.filing ? [p.filing] : []), sum = (k: "payable" | "lateFee" | "interest" | "penalty" | "paid") => Math.round(filed.reduce((t, f) => t + f[k], 0) * 100) / 100;
  rows.push({ style: "total", cells: { month: "Filed, in force", payable: sum("payable"), lateFee: sum("lateFee"), interest: sum("interest"), penalty: sum("penalty"), paid: sum("paid") } });
  const money = (key: string, label: string) => ({ key, label, type: "money" as const }), text = (key: string, label: string, width: number) => ({ key, label, type: "text" as const, width });
  return { title: "VAT filing register", fileReport: "SulimhaVatFilings", filePeriod: String(fy), periodText: `Fiscal year ${fyWords(fy)} (BS)`, postedText: "Sulimha's VAT books (not the ledger)", warning: null,
    orientation: "landscape", zero: "dash", signature: true, certify: SULIMHA_CERTIFY, business: await sulimhaHeader(), pdfRows: rows.length,
    extraLines: ["A month not filed shows its figures as they stand now. A voided filing stays in the register and is not in the total.", "The late fee, interest and penalty are as the IRD portal showed them. They are not VAT."],
    sections: [{ title: "Filings", rows, columns: [text("month", "Month", 13), text("status", "Status", 14), money("output", "Output VAT"), money("input", "Input VAT"), money("creditIn", "Credit in"), money("payable", "VAT payable"), money("carryOut", "Credit out"),
      text("due", "Due", 14), text("late", "Days late", 6), money("lateFee", "Late fee"), money("interest", "Interest"), money("penalty", "Penalty"), money("paid", "Paid"), text("filedOn", "Filed on", 14), text("ackNo", "Acknowledgement", 14),
      text("from", "Paid from", 13), text("by", "Filed by", 10), text("why", "Why voided", 22)] }] };
}

// item-discounts: the Discounts report (the same function as the screen)
async function discountsDoc(q: Record<string, any>): Promise<ReportDoc> {
  const { discountsReport } = await import("./discounts");
  const range = irdRange(q);
  const r = await discountsReport(range.from, range.to);
  const list: XRow[] = [...r.discounts.map(d => ({ cells: { date: d.dayBs, ad: d.day, time: d.time, bill: d.bill, item: nameCell(d.item, "item", null), kind: d.kind, given: d.given, amount: d.amount,
    reason: nameCell(d.reason, "reason", d.id), by: d.by, state: d.state } })), { style: "total" as const, cells: { date: "In force on paid bills", amount: r.total } }];
  const sums = (xs: { name: string; count: number; amount: number }[], label: string): XRow[] => [...xs.map(x => ({ cells: { name: nameCell(x.name, label, null), count: x.count, amount: x.amount } })),
    { style: "total" as const, cells: { name: "Total", amount: r.total } }];
  const byPerson = sums(r.byPerson, "person"), byReason = sums(r.byReason, "reason");
  const items: XRow[] = [...r.items.map(i => ({ cells: { item: nameCell(i.item, "item", null), category: i.category, quantity: i.quantity, gross: i.gross, discount: i.discount, net: i.net, note: i.estimated ? "estimated" : "" } })),
    { style: "total" as const, cells: { item: "Total", quantity: r.itemTotals.quantity, gross: r.itemTotals.gross, discount: r.itemTotals.discount, net: r.itemTotals.net } }];
  const sumCols: Col[] = [{ key: "name", label: "", type: "text", width: 30 }, { key: "count", label: "Discounts", type: "text", width: 10 }, { key: "amount", label: "Rs", type: "money" }];
  return { ...irdBase("Discounts", "Discounts", r, list.length + byPerson.length + byReason.length + items.length + 4), postedText: "Every discount as given (figures frozen on the bill; not the ledger)", signature: false,
    extraLines: ["Item discounts come first, then the bill discount on the rest, shared over the lines (the accountant's answers of 2026-12-27)."],
    sections: [
      { title: "Discounts given", rows: list, columns: [DATE_COL, { key: "time", label: "Time", type: "text", width: 7 }, { key: "bill", label: "Bill", type: "text", width: 18 }, { key: "item", label: "Item", type: "text", width: 22 },
        { key: "kind", label: "Kind", type: "text", width: 14 }, { key: "given", label: "Given as", type: "text", width: 11 }, { key: "amount", label: "Rs", type: "money" },
        { key: "reason", label: "Reason", type: "text", width: 26 }, { key: "by", label: "By", type: "text", width: 12 }, { key: "state", label: "State", type: "text", width: 15 }],
        notes: ["A discount taken off an open bill (a reward undone, a bill moved to another table or made complimentary) is a negative line; the bill's own line stays."] },
      { title: "By person", rows: byPerson, columns: sumCols.map(c => (c.key === "name" ? { ...c, label: "Given by" } : c)) },
      { title: "By reason", rows: byReason, columns: sumCols.map(c => (c.key === "name" ? { ...c, label: "Reason" } : c)) },
      { title: "Item sales", rows: items, columns: [{ key: "item", label: "Item", type: "text", width: 26 }, { key: "category", label: "Category", type: "text", width: 16 }, { key: "quantity", label: "Qty", type: "text", width: 7 },
        { key: "gross", label: "Gross", type: "money" }, { key: "discount", label: "Discount", type: "money" }, { key: "net", label: "Net", type: "money" }, { key: "note", label: "", type: "text", width: 10 }],
        notes: [r.estimatedLines ? `${r.estimatedLines} line(s) are from bills paid before item discounts: their net is estimated by the bill's discount spread evenly ("estimated").` : "Every line's net is the one frozen on its bill.", "Before VAT; complimentary and cancelled bills left out."] },
    ] };
}

// migration 086: the Payment method changes report (the same function as the screen)
async function paymentMethodChangesDoc(q: Record<string, any>): Promise<ReportDoc> {
  const { paymentMethodChangesReport } = await import("./paymentMethodChanges");
  const range = irdRange(q);
  const r = await paymentMethodChangesReport(range.from, range.to);
  const rows: XRow[] = r.changes.map(c => ({ cells: { date: c.dayBs, ad: c.day, time: c.time, bill: c.taxInvoice ? `${c.bill} (tax invoice)` : c.bill, billDay: c.billDayBs, from: c.from, to: c.to, amount: c.amount, reason: nameCell(c.reason, "reason", c.id), by: c.by } }));
  return { ...irdBase("Payment method changes", "PaymentMethodChanges", r, rows.length + 2), postedText: "Every correction as recorded (not the ledger)", signature: false,
    extraLines: ["Only the way a bill was paid was corrected. No amount, tax or customer balance changed."],
    sections: [{ title: "Payment method changes", rows, columns: [DATE_COL, { key: "time", label: "Time", type: "text", width: 7 }, { key: "bill", label: "Bill", type: "text", width: 22 }, { key: "billDay", label: "Bill's day", type: "text", width: 14 },
      { key: "from", label: "From", type: "text", width: 22 }, { key: "to", label: "To", type: "text", width: 22 }, { key: "amount", label: "Rs", type: "money" }, { key: "reason", label: "Reason", type: "text", width: 26 }, { key: "by", label: "By", type: "text", width: 12 }] }] };
}

export const EXPORTS: Record<string, (q: Record<string, any>) => Promise<ReportDoc>> = {
  "sulimha-purchase-register": sulimhaPurchaseRegisterDoc, "sulimha-vat-return": sulimhaVatReturnDoc, "sulimha-vat-filings": sulimhaVatFilingsDoc,
  "sulimha-trial-balance": sulimhaTrialBalanceDoc, "sulimha-audit-trail": sulimhaAuditTrailDoc, "sulimha-profit-loss": q => sulimhaStatementDocs(q, "pl"), "sulimha-balance-sheet": q => sulimhaStatementDocs(q, "bs"),
  "hotel-receivables": hotelReceivablesDoc, "hotel-commissions": hotelCommissionsDoc,
  "hotel-sales-register": hotelSalesRegisterDoc, "hotel-master-bill": hotelMasterBillDoc, "hotel-corrections": hotelCorrectionsDoc, "hotel-payments": hotelPaymentsDoc, "hotel-deposits": hotelDepositsDoc,
  "sales-register": salesRegisterDoc, "purchase-register": purchaseRegisterDoc, "audit-trail": auditTrailDoc,
  "payroll-register": payrollRegisterDoc, "salary-tds": salaryTdsDoc, ssf: ssfDoc,
  "fees-due": feesDueDoc, "fees-collected": feesCollectedDoc, "batch-fees": batchFeesDoc,
  "tds-payable": tdsPayableDoc,
  discounts: discountsDoc, "payment-method-changes": paymentMethodChangesDoc,
  "advance-course-fees": advanceFeesDoc,
  "vat-return": vatReturnDoc,
  "tds-receivable": tdsReceivableDoc,
  "day-book": dayBookDoc, ledger: ledgerDoc, book: bookDoc, "trial-balance": trialBalanceDoc, "profit-loss": profitLossDoc, "balance-sheet": balanceSheetDoc,
  compare: compareDoc, customers: q => summaryDoc(q, "1300"), suppliers: q => summaryDoc(q, "2100"),
  "customer-statement": q => statementDoc(q, "customer"), "supplier-statement": q => statementDoc(q, "supplier"),
};

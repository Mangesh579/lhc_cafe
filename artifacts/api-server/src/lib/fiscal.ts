import { db, invoiceSequencesTable, voucherSequencesTable } from "@workspace/db";
import { sql } from "drizzle-orm";
import { nepalDay } from "./ledgerData";
import { createRequire } from "node:module";
import { BS_MONTHS, makeBs } from "./bsCore";

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Exec = Tx | typeof db;

let NepaliDate: any = null;
function nepaliDateClass(): any {
  if (!NepaliDate) {
    // The production bundle provides a global require; tests (plain ESM) use createRequire.
    const lib = typeof require !== "undefined" ? require("nepali-date-converter") : createRequire(import.meta.url)("nepali-date-converter");
    NepaliDate = lib.default ?? lib;
  }
  return NepaliDate;
}

// Nepal's fiscal year runs Shrawan 1 (~mid-July) to Ashadh end. Label format: "2082/83".
// The BS date is taken from the Nepal calendar day, whatever the server's own timezone.
export function fiscalLabel(at: Date = new Date()): string {
  const [y, m, d] = nepalDay(at).split("-").map(Number);
  const bs = new (nepaliDateClass())(new Date(y, m - 1, d, 12, 0, 0));
  const bsYear = bs.getYear();
  const bsMonth = bs.getMonth() + 1; // 1 = Baisakh, 4 = Shrawan
  const start = bsMonth >= 4 ? bsYear : bsYear - 1;
  return `${start}/${String((start + 1) % 100).padStart(2, "0")}`;
}

// Next invoice number, e.g. 2082/83-00001. One atomic statement, so two tills paying at once never share a number.
// `at` picks the fiscal-year series: normally now; an invoice dated on an earlier day takes that day's fiscal year.
export async function nextInvoiceNumber(ex: Exec = db, at: Date = new Date()): Promise<string> {
  const fy = fiscalLabel(at);
  const [row] = await (ex as typeof db).insert(invoiceSequencesTable).values({ fiscalYear: fy, lastNumber: 1 })
    .onConflictDoUpdate({ target: invoiceSequencesTable.fiscalYear, set: { lastNumber: sql`${invoiceSequencesTable.lastNumber} + 1` } })
    .returning();
  return `${fy}-${String(row.lastNumber).padStart(5, "0")}`;
}

// Next voucher number for a voucher type, e.g. RV-2082/83-00001. The prefix is stored per type and year and can be edited.
// `at` picks the fiscal-year series (a backdated purchase bill takes its own date's year).
export async function nextVoucherNumber(ex: Exec, voucherType: string, defaultPrefix = voucherType, at: Date = new Date()): Promise<string> {
  const fy = fiscalLabel(at);
  const [row] = await (ex as typeof db).insert(voucherSequencesTable).values({ voucherType, fiscalYear: fy, prefix: defaultPrefix, lastNumber: 1 })
    .onConflictDoUpdate({ target: [voucherSequencesTable.voucherType, voucherSequencesTable.fiscalYear], set: { lastNumber: sql`${voucherSequencesTable.lastNumber} + 1` } })
    .returning();
  return `${row.prefix}-${fy}-${String(row.lastNumber).padStart(5, "0")}`;
}

let bsHelpers: ReturnType<typeof makeBs> | null = null;
const bs = () => (bsHelpers ??= makeBs(nepaliDateClass()));

// A Nepal calendar day (YYYY-MM-DD, AD) in BS, e.g. 2026-12-16 -> "1 Poush 2083" (lib/bsCore.ts, shared with the web app)
export function bsLabel(day: string): string { return bs().label(day); }

// A BS date (month 1 = Baisakh) as the AD day, YYYY-MM-DD
export function adOfBs(year: number, month: number, day: number): string { return bs().adOf(year, month, day); }
// IRD's upload files (circular ref 12, 2078/05/05): a Nepal day as BS yyyy.mm.dd, e.g. 2026-12-16 -> "2083.09.01"
export function bsDotted(day: string): string { const p = bs().parts(day); return `${p.year}.${String(p.month).padStart(2, "0")}.${String(p.date).padStart(2, "0")}`; }

// The BS year and month (1 = Baisakh) of a Nepal day, and a BS month's first and last AD day
export function bsYearMonthOf(day: string): { year: number; month: number } { const p = bs().parts(day); return { year: p.year, month: p.month }; }
export function bsMonthRange(year: number, month: number): { fromDay: string; toDay: string; label: string } {
  const next = month === 12 ? { y: year + 1, m: 1 } : { y: year, m: month + 1 };
  const fromDay = adOfBs(year, month, 1);
  const last = new Date(`${adOfBs(next.y, next.m, 1)}T12:00:00Z`);
  last.setUTCDate(last.getUTCDate() - 1);
  return { fromDay, toDay: last.toISOString().slice(0, 10), label: `${BS_MONTHS[month - 1]} ${year}` };
}

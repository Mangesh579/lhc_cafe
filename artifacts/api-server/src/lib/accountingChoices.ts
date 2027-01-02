// The accountant's choices (owner's brief 2026-12-22; docs/ird/accountant-answers.md; migration 074). Settings the admin
// changes on Settings > Accountant's choices, kept as a history in accounting_choices: a change is a new row from today
// (Nepal day) and no row is ever changed, so a day already locked, or a VAT month already filed, keeps the value it had.
// The value in force on a day = the newest row (highest id) of its key whose from_day is on or before that day.
import { db, accountingChoicesTable } from "@workspace/db";
import { asc } from "drizzle-orm";
import { nepalDay } from "./ledgerData";

type Ex = any;
export type ChoiceKey = "vat_retention_years" | "income_tax_retention_years" | "cv_cost_limit" | "vat_due_day" | "vat_due_months_after" | "vat_reminder_days" | "nonclaimable_vat" | "recorded_only_account" | "reprint_valid_hours" | "reprint_prints_allowed" | "tax_invoice_method_correction";
export type Choices = { vatRetentionYears: number; incomeTaxRetentionYears: number; cvCostLimit: number; vatDueDay: number; vatDueMonthsAfter: number; vatReminderDays: number; nonclaimableVat: "cost"; recordedOnlyAccount: RecordedOnlyAccount; reprintValidHours: number; reprintPrintsAllowed: number; taxInvoiceMethodCorrection: "off" | "on" };
// Answer 8 (owner, 2026-12-22): where an old bill recorded only (stock already counted) is debited
export type RecordedOnlyAccount = "5150" | "inventory";

// label, the answer it follows, and the allowed values (a number range, or a list)
export const CHOICES: Record<ChoiceKey, { field: keyof Choices; label: string; answer: string; min?: number; max?: number; values?: string[]; options?: { value: string; label: string }[]; def: string }> = {
  vat_retention_years: { field: "vatRetentionYears", label: "Keep VAT records for (years)", answer: "Answer 7: VAT records are kept 6 years.", min: 1, max: 50, def: "6" },
  income_tax_retention_years: { field: "incomeTaxRetentionYears", label: "Keep income-tax records for (years)", answer: "Answer 7: income-tax records 5 years; the longer of the two applies.", min: 1, max: 50, def: "5" },
  cv_cost_limit: { field: "cvCostLimit", label: "Single cash payment limit on a cash voucher (Rs)", answer: "Answer 9: the Rs 25,000 limit stays (a warning, never a block).", min: 1, max: 10000000, def: "25000" },
  vat_due_day: { field: "vatDueDay", label: "VAT return due on day (of the BS month)", answer: "Answer 5: due the 25th of the next Nepali month.", min: 1, max: 32, def: "25" },
  vat_due_months_after: { field: "vatDueMonthsAfter", label: "VAT return due how many BS months after the month", answer: "Answer 5: the next month.", min: 1, max: 3, def: "1" },
  // 080: Sulimha's reminder on the Owner page (lib/reports/sulimhaVatReturn.ts vatReminders)
  vat_reminder_days: { field: "vatReminderDays", label: "Remind of Sulimha's VAT return this many days before it is due", answer: "On the Owner page, until the return is filed. 25 days: as soon as the month has ended. Not from the accountant's answers.", min: 1, max: 60, def: "25" },
  nonclaimable_vat: { field: "nonclaimableVat", label: "VAT that cannot be claimed goes to", answer: "Answer 3: added to the cost of the purchase.", values: ["cost"], def: "cost" },
  recorded_only_account: { field: "recordedOnlyAccount", label: "An old bill recorded only (stock already counted) is debited to",
    answer: "Answer 8: 5150 Stock adjustment, so the stock count's gain for the same goods is cancelled and nothing is counted twice. Applies to bills entered from the day it changes.",
    values: ["5150", "inventory"], options: [{ value: "5150", label: "5150 Stock adjustment" }, { value: "inventory", label: "Inventory (1400 kitchen / 1410 drinks), as before" }], def: "5150" },
  // 085: an approved reprint request (lib/reprints.ts); frozen on the approval, so a change applies to approvals made after it
  reprint_valid_hours: { field: "reprintValidHours", label: "An approved reprint can be used for (hours)", answer: "Counted from the approval. Not from the accountant's answers.", min: 1, max: 168, def: "24" },
  reprint_prints_allowed: { field: "reprintPrintsAllowed", label: "Reprints one approval allows", answer: "1 to 5 copies of that one bill. Not from the accountant's answers.", min: 1, max: 5, def: "1" },
  // 086 (owner, 2027-01-02, release-3): lib/paymentMethodChange.ts
  tax_invoice_method_correction: { field: "taxInvoiceMethodCorrection", label: "Allow payment method correction on tax invoices",
    answer: "On: the admin may correct which money method a tax invoice was paid with, with a reason, until its VAT return is filed. The invoice, its number, amounts, VAT and printed copy never change. Turn it on only after the accountant agrees.",
    values: ["off", "on"], options: [{ value: "off", label: "Off: use a credit note" }, { value: "on", label: "On: the admin may correct the payment record" }], def: "off" },
};
export const KEYS = Object.keys(CHOICES) as ChoiceKey[];
// shown next to the greyed other choice on the screen and in the refusal
export const NONCLAIMABLE_ONLY_COST = "Only \"the cost of the purchase\" is built: posting it to an expense account instead would change the purchase posting, the stock cost, debit notes, the price history and expenses, and needs its own build.";

const toChoices = (m: Map<ChoiceKey, string>): Choices => Object.fromEntries(KEYS.map(k => {
  const v = m.get(k) ?? CHOICES[k].def;
  return [CHOICES[k].field, CHOICES[k].values ? v : Number(v)];
})) as Choices;

// Pure: the value in force on a day from the history rows (any order)
export function choicesFrom(rows: { id: number; key: string; value: string; fromDay: string }[], day: string): Choices {
  const m = new Map<ChoiceKey, { id: number; fromDay: string; value: string }>();
  for (const r of rows) {
    if (!(r.key in CHOICES) || r.fromDay > day) continue;
    const cur = m.get(r.key as ChoiceKey);
    if (!cur || r.fromDay > cur.fromDay || (r.fromDay === cur.fromDay && r.id > cur.id)) m.set(r.key as ChoiceKey, r);
  }
  return toChoices(new Map([...m].map(([k, r]) => [k, r.value])));
}

export async function choiceHistory(ex: Ex = db) {
  return (await ex.select().from(accountingChoicesTable).orderBy(asc(accountingChoicesTable.id))) as { id: number; key: string; value: string; fromDay: string; setBy: string; setAt: Date; note: string | null }[];
}
export async function choicesOn(day: string = nepalDay(new Date()), ex: Ex = db): Promise<Choices> {
  return choicesFrom(await choiceHistory(ex), day);
}

// Pure: check a change (only the keys given); the numbers as numbers
export function validateChoices(body: any): { changes: { key: ChoiceKey; value: string }[] } | { error: string } {
  const changes: { key: ChoiceKey; value: string }[] = [];
  for (const k of KEYS) {
    const c = CHOICES[k], raw = body?.[c.field];
    if (raw === undefined || raw === null || raw === "") continue;
    if (c.values) {
      if (!c.values.includes(String(raw))) return { error: k === "nonclaimable_vat" ? NONCLAIMABLE_ONLY_COST : `${c.label}: choose one of the options.` };
      changes.push({ key: k, value: String(raw) });
      continue;
    }
    const n = Number(raw);
    const whole = k !== "cv_cost_limit";
    if (!Number.isFinite(n) || (whole && !Number.isInteger(n)) || Math.round(n * 100) / 100 !== n || n < c.min! || n > c.max!)
      return { error: `${c.label}: enter ${whole ? "a whole number" : "an amount in rupees"} from ${c.min} to ${c.max!.toLocaleString("en-IN")}.` };
    changes.push({ key: k, value: whole ? String(n) : n.toFixed(2) });
  }
  return { changes };
}

// Insert the rows that differ from today's values; returns [label, was, now] for the log
export async function setChoices(ex: Ex, changes: { key: ChoiceKey; value: string }[], user: string, today: string, note: string | null) {
  const now = await choicesOn(today, ex);
  const done: [string, string, string][] = [];
  for (const ch of changes) {
    const was = String(now[CHOICES[ch.key].field]);
    if (CHOICES[ch.key].values ? was === ch.value : Number(was) === Number(ch.value)) continue;
    await ex.insert(accountingChoicesTable).values({ key: ch.key, value: ch.value, fromDay: today, setBy: user, note });
    done.push([CHOICES[ch.key].label, was, String(CHOICES[ch.key].values ? ch.value : Number(ch.value))]);
  }
  return done;
}

// The VAT return of a BS month is due on vatDueDay of the BS month vatDueMonthsAfter later (answer 5)
export function dueMonthOf(year: number, month: number, monthsAfter: number) {
  const n = year * 12 + (month - 1) + monthsAfter;
  return { y: Math.floor(n / 12), m: (n % 12) + 1 };
}
export const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;

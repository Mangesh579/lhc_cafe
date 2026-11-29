// Step 7: the payslip arithmetic (docs/specs/step7-payroll.md 2.2 to 2.6 and section 10). Pure: figures in, figures out.
// Every rate comes from payroll_rules and income_tax_slabs (UNVERIFIED until the accountant confirms them), never from here.
import { round2 } from "./payments";

export type Rules = Record<string, number | null>;
export type Slab = { upto: number | null; rate: number };
export type Allowance = { name: string; amount: number; taxable: boolean };

const day = (s: string) => Date.parse(`${s}T00:00:00Z`) / 86400000;
export const daysBetween = (a: string, b: string) => Math.round(day(b) - day(a)) + 1; // inclusive

// The BS fiscal year runs Shrawan (month 4) to Ashadh (month 3): months left including this one
export const monthsLeftInFy = (bsMonth: number) => 12 - ((bsMonth - 4 + 12) % 12);

// Days employed in the month: from the later of the month start and the join date to the earlier of the month end and the leave date
export function daysEmployed(from: string, to: string, joinDate: string, leaveDate: string | null) {
  const a = joinDate > from ? joinDate : from, b = leaveDate && leaveDate < to ? leaveDate : to;
  return a > b ? 0 : daysBetween(a, b);
}

// The festival allowance by default: months of basic (rule festival_months) prorated for less than a year of service
export function festivalDefault(basic: number, joinDate: string, toDay: string, rules: Rules) {
  const months = rules.festival_months ?? 1;
  return round2(basic * months * Math.min(1, daysBetween(joinDate, toDay) / 365));
}

// Tax on an annual taxable income by the slabs (rates in %); the first slab is skipped when waived (SST for SSF contributors)
export function taxOnSlabs(income: number, slabs: Slab[], waiveFirst: boolean): { tax: number } | { error: string } {
  let left = Math.max(0, income), lower = 0, tax = 0;
  for (const [i, s] of slabs.entries()) {
    if (left <= 0) break;
    const width = s.upto == null ? Infinity : Math.max(0, s.upto - lower);
    const part = Math.min(left, width);
    if (!(i === 0 && waiveFirst)) tax += (part * s.rate) / 100;
    left -= part; lower = s.upto ?? lower;
  }
  if (left > 0.004) return { error: `The tax slabs stop at Rs. ${lower.toFixed(2)} a year: the accountant must add the higher slabs.` };
  return { tax: round2(tax) };
}

export type PayslipInput = {
  from: string; to: string; bsMonth: number; joinDate: string; leaveDate: string | null;
  basic: number; allowances: Allowance[]; unpaidDays: number;
  otHours: number; otRate: number; festival: number; bonus: number; arrears: number; fine: number; otherDeduction: number;
  advanceRequested: number; advanceOwed: number; ssfRegistered: boolean; rules: Rules;
  tax: { slabs: Slab[] | null; fallbackRate: number; ytdTaxable: number; ytdTds: number; ytdRetirement: number };
};

export function computePayslip(p: PayslipInput) {
  const errors: string[] = [], warnings: string[] = [];
  const daysInMonth = daysBetween(p.from, p.to);
  const employed = daysEmployed(p.from, p.to, p.joinDate, p.leaveDate);
  const unpaid = Math.max(0, Math.min(employed, p.unpaidDays));
  if (p.unpaidDays > employed) warnings.push(`Unpaid days (${p.unpaidDays}) are more than the days employed (${employed}); ${employed} used.`);
  const f = daysInMonth > 0 ? (employed - unpaid) / daysInMonth : 0;
  const earnedBasic = round2(p.basic * f);
  const allow = p.allowances.map(a => ({ ...a, earned: round2(a.amount * f) }));
  const allowances = round2(allow.reduce((t, a) => t + a.earned, 0));
  const nonTaxable = round2(allow.filter(a => !a.taxable).reduce((t, a) => t + a.earned, 0));
  const otAmount = round2(p.otHours * p.otRate); // LHC prices overtime (owner, answer 7): hours x the rate entered
  const gross = round2(earnedBasic + allowances + otAmount + p.festival + p.bonus + p.arrears);
  const taxable = round2(gross - nonTaxable);
  const r = p.rules;
  const ssfEmployee = p.ssfRegistered ? round2((earnedBasic * (r.ssf_employee ?? 0)) / 100) : 0;
  const ssfEmployer = p.ssfRegistered ? round2((earnedBasic * (r.ssf_employer ?? 0)) / 100) : 0;
  const gratuity = p.ssfRegistered ? 0 : round2((earnedBasic * (r.gratuity_rate ?? 0)) / 100); // owner, answer 4: not in SSF

  // TDS on salary (2.3): project the year (one-off pay counted once), less the retirement deduction, by the slabs
  const left = monthsLeftInFy(p.bsMonth);
  const oneOff = round2(p.festival + p.bonus + p.arrears);
  let tds = 0;
  const tax: Record<string, unknown> = { monthsLeft: left };
  if (p.tax.slabs && p.tax.slabs.length) {
    const annual = round2(p.tax.ytdTaxable + taxable + (taxable - oneOff) * (left - 1));
    const retirement = round2(p.tax.ytdRetirement + (ssfEmployee + ssfEmployer) * left);
    const cap = Math.min(r.retirement_cap_amount ?? Infinity, ((r.retirement_cap_fraction ?? 100) / 100) * annual);
    const deduction = round2(Math.min(retirement, cap));
    const annualTaxable = round2(Math.max(0, annual - deduction));
    const waive = p.ssfRegistered && (r.sst_waived_for_ssf ?? 0) === 1;
    const t = taxOnSlabs(annualTaxable, p.tax.slabs, waive);
    if ("error" in t) errors.push(t.error);
    else {
      const owed = Math.max(0, t.tax - p.tax.ytdTds);
      tds = left === 1 ? round2(owed) : Math.round(owed / left); // to the rupee; the last month (Ashadh) to the paisa
      Object.assign(tax, { method: "slabs", annual, deduction, annualTaxable, annualTax: t.tax, ytdTds: p.tax.ytdTds, waivedFirstSlab: waive });
    }
  } else {
    tds = round2((taxable * p.tax.fallbackRate) / 100);
    Object.assign(tax, { method: "flat", rate: p.tax.fallbackRate });
  }
  const advanceRecovery = round2(Math.max(0, Math.min(p.advanceRequested, p.advanceOwed)));
  if (p.advanceRequested - p.advanceOwed >= 0.005) warnings.push(`The advance recovery is limited to what is owed (Rs. ${p.advanceOwed.toFixed(2)}).`);
  const net = round2(gross - ssfEmployee - tds - advanceRecovery - p.fine - p.otherDeduction);
  if (net < 0) errors.push(`The net pay would be below zero (Rs. ${net.toFixed(2)}): lower the deductions.`);
  if (r.minimum_wage != null && employed === daysInMonth && unpaid === 0 && p.basic + p.allowances.reduce((t, a) => t + a.amount, 0) < r.minimum_wage)
    warnings.push(`The monthly pay is below the minimum wage set (Rs. ${r.minimum_wage.toFixed(2)}).`);
  return {
    daysInMonth, daysEmployed: employed, unpaidDays: unpaid, earnedBasic, allowances, otAmount, gross, taxable,
    ssfEmployee, ssfEmployer, gratuity, tds, advanceRecovery, net, errors, warnings,
    detail: { factor: round2(f * 10000) / 10000, allowances: allow, nonTaxable, rules: { ssf_employee: r.ssf_employee, ssf_employer: r.ssf_employer, gratuity_rate: r.gratuity_rate }, tax },
  };
}

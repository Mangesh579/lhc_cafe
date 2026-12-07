// Double-entry rules (step 3a). Pure functions, unit tested. The database enforces the same (013 triggers) as a backstop.
import { round2 } from "./payments";

export type AccountInfo = { code: string; name: string; isPostable: boolean; active: boolean; normalSide: string };
export type EntryLine = { accountCode: string; debit: number; credit: number; customerId: number | null; supplierId: number | null; employeeId?: number | null; channelId?: number | null; memo: string | null };
// H2b slice 2: Sulimha's sub-ledgers (S-codes): the guest (customer) on S1300 and S2360, the OTA / agency (channel) on S1310
// and S2150, the supplier on S2100. LHC's rules below are unchanged.
const S_CUSTOMER = ["S1300", "S2360"], S_CHANNEL = ["S1310", "S2150"], S_SUPPLIER = ["S2100"];
// Step 7: the staff sub-ledger accounts (an employee sits only on these)
export const EMPLOYEE_ACCOUNTS = ["2300", "1350", "2250", "2330", "2310"];

export const RECEIVABLE = "1300";   // customers are its sub-ledger
export const PAYABLE = "2100";      // suppliers are its sub-ledger
export const OPENING_EQUITY = "3050";

const amt = (v: unknown) => { const n = round2(parseFloat(String(v ?? 0)) || 0); return n > 0 ? n : 0; };

// Cleans and checks an entry's lines: at least two, exactly one side each, postable active accounts, the customer on 1300
// and the supplier on 2100 (and only there), total debit = total credit to the paisa.
export function checkEntryLines(raw: unknown, accounts: Map<string, AccountInfo>): { lines: EntryLine[]; total: number } | { error: string } {
  if (!Array.isArray(raw) || raw.length < 2) return { error: "An entry needs at least two lines." };
  if (raw.length > 200) return { error: "Too many lines." };
  const lines: EntryLine[] = [];
  for (const [i, r] of (raw as any[]).entries()) {
    const n = i + 1;
    const accountCode = String(r?.accountCode ?? "").trim();
    const a = accounts.get(accountCode);
    if (!a) return { error: `Line ${n}: choose an account.` };
    if (!a.isPostable) return { error: `Line ${n}: ${a.code} ${a.name} is a header and cannot be posted to.` };
    if (!a.active) return { error: `Line ${n}: ${a.code} ${a.name} is inactive.` };
    const debit = amt(r?.debit), credit = amt(r?.credit);
    if ((debit > 0) === (credit > 0)) return { error: `Line ${n}: enter a debit or a credit (one, above 0).` };
    const customerId = r?.customerId ? Number(r.customerId) : null;
    const supplierId = r?.supplierId ? Number(r.supplierId) : null;
    const channelId = r?.channelId ? Number(r.channelId) : null;
    if (accountCode.startsWith("S")) {
      if (S_CUSTOMER.includes(accountCode) !== !!customerId) return { error: customerId ? `Line ${n}: a guest belongs only on ${S_CUSTOMER.join(" or ")}.` : `Line ${n}: choose the guest for ${accountCode}.` };
      if (S_CHANNEL.includes(accountCode) !== !!channelId) return { error: channelId ? `Line ${n}: an OTA or agency belongs only on ${S_CHANNEL.join(" or ")}.` : `Line ${n}: choose the OTA or agency for ${accountCode}.` };
      if (supplierId && !S_SUPPLIER.includes(accountCode)) return { error: `Line ${n}: a supplier belongs only on S2100.` };
      if (S_SUPPLIER.includes(accountCode) && !supplierId) return { error: `Line ${n}: choose the supplier for S2100.` };
      const memo = String(r?.memo ?? "").trim().slice(0, 200) || null;
      lines.push({ accountCode, debit, credit, customerId, supplierId, ...(channelId ? { channelId } : {}), memo });
      continue;
    }
    if (channelId) return { error: `Line ${n}: an OTA or agency belongs only on Sulimha's S1310 or S2150.` };
    if (accountCode === RECEIVABLE && !customerId) return { error: `Line ${n}: choose the customer for 1300 Accounts Receivable.` };
    if (accountCode === PAYABLE && !supplierId) return { error: `Line ${n}: choose the supplier for 2100 Accounts Payable.` };
    // 5b: the payee also sits on a TDS line (supplier on 2250); 5c: the customer on 1460 (TDS the customer withheld)
    if (customerId && accountCode !== RECEIVABLE && accountCode !== "1460") return { error: `Line ${n}: a customer belongs only on 1300 or 1460.` };
    if (supplierId && accountCode !== PAYABLE && accountCode !== "2250") return { error: `Line ${n}: a supplier belongs only on 2100 or 2250.` };
    const employeeId = r?.employeeId ? Number(r.employeeId) : null;
    if (employeeId && !EMPLOYEE_ACCOUNTS.includes(accountCode)) return { error: `Line ${n}: an employee belongs only on ${EMPLOYEE_ACCOUNTS.join(", ")}.` };
    const memo = String(r?.memo ?? "").trim().slice(0, 200) || null;
    lines.push({ accountCode, debit, credit, customerId, supplierId, ...(employeeId ? { employeeId } : {}), memo });
  }
  const d = round2(lines.reduce((s, l) => s + l.debit, 0)), c = round2(lines.reduce((s, l) => s + l.credit, 0));
  if (Math.abs(d - c) >= 0.005) return { error: `The entry does not balance: debit Rs. ${d.toFixed(2)}, credit Rs. ${c.toFixed(2)}.` };
  return { lines, total: d };
}

// Balance in the account's normal direction: a debit account shows debit - credit, a credit account credit - debit
// (a negative balance is on the unusual side, e.g. a customer who paid in advance)
export function accountBalance(normalSide: string, debit: number, credit: number): number {
  return normalSide === "credit" ? round2(credit - debit) : round2(debit - credit);
}

// A reversing entry: every line with its sides swapped, sub-ledger kept
export function mirrorLines(lines: EntryLine[]): EntryLine[] {
  return lines.map(l => ({ ...l, debit: l.credit, credit: l.debit }));
}

// The opening entry's balancing line on 3050 Opening balance equity (owner, 2026-11-27), or null when it already balances
export function openingBalancer(lines: { debit: number; credit: number }[]): { accountCode: string; debit: number; credit: number } | null {
  const diff = round2(lines.reduce((s, l) => s + l.debit - l.credit, 0));
  if (Math.abs(diff) < 0.005) return null;
  return diff > 0 ? { accountCode: OPENING_EQUITY, debit: 0, credit: diff } : { accountCode: OPENING_EQUITY, debit: -diff, credit: 0 };
}

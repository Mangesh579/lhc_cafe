// Step 3a: chart of accounts, expense-category map, journals, trial balance, ledger settings and opening balances.
// Admin and accountant only; the admin alone changes the start date and confirms the opening balances (the owner's decision).
import { Router } from "express";
import type { Response } from "express";
import { db, accountsTable, expenseAccountMapTable, expensesTable, journalEntriesTable, journalLinesTable, ledgerSettingsTable, loyaltyCustomersTable, suppliersTable, menuCategoriesTable, taxRatesTable, tdsTypesTable } from "@workspace/db";
import { validateTaxRate, validateTdsType, vatRegistration, recordVatRegistration, type VatRegistration } from "../lib/taxes";
import { BUSINESS_HEADER } from "./stays";
import { audit } from "../lib/audit";
import { logActivity, rs, bsDay, changes, type ChangeRow } from "../lib/activity";
import { BS_MONTHS } from "../lib/bsCore";
const monthName = (y: unknown, m: unknown) => `${BS_MONTHS[Number(m) - 1] ?? m} ${y}`;
const accName = async (code: unknown) => { const [a] = await db.select({ name: accountsTable.name }).from(accountsTable).where(and(eq(accountsTable.book, "lhc"), eq(accountsTable.code, String(code ?? "")))); return `${code} ${a?.name ?? ""}`.trim(); };
const linesTotal = (lines: unknown) => (Array.isArray(lines) ? lines : []).reduce((t: number, l: any) => t + (Number(l?.debit) || 0), 0);
import { reopenOpening } from "../lib/openingReopen";
import { txAs } from "../lib/actor"; // B5 Part C: names the user in row_history (migration 059); nothing else changes

// 5e: what must be true before VAT is switched on (shown as a checklist; all must pass)
export const VAT_ON_WORDS = "SWITCH ON VAT", VAT_OFF_WORDS = "SWITCH OFF VAT";
async function vatChecklist(s: any, today: string) {
  const reg = await vatRegistration(db), regOk = !!reg && reg.number === BUSINESS_HEADER.pan && reg.number === s.vatNumber; // the PAN every café bill prints
  const start = s.vatStartDate as string | null;
  const rates = start ? await db.select().from(taxRatesTable).where(eq(taxRatesTable.tax, "vat")).orderBy(asc(taxRatesTable.id)) : [];
  const rate = rates.filter(r => (!r.effectiveFrom || r.effectiveFrom <= start!) && (!r.effectiveTo || r.effectiveTo >= start!)).pop();
  return [
    { key: "registration", ok: regOk, label: regOk ? `LHC's VAT registration is recorded (number ${reg!.number}, registered on ${bsDay(reg!.registeredOn)})`
      : `LHC's VAT registration is recorded: the number and date on its VAT certificate, under LHC's PAN ${BUSINESS_HEADER.pan}. Until LHC is registered its bills must not be tax invoices` },
    { key: "number", label: "LHC's VAT number (9-digit PAN) is set", ok: /^\d{9}$/.test(String(s.vatNumber ?? "")) },
    { key: "start", label: "The VAT start date is set, today or later", ok: !!start && start >= today },
    { key: "rate", label: rate ? `A VAT rate is in force on the start date (${Number(rate.rate)}%)` : "A VAT rate is in force on the start date", ok: !!rate },
    { key: "confirmed", label: "That rate is confirmed by the accountant (Taxes tab)", ok: !!rate?.confirmedAt },
  ];
}
import { and, eq, gte, lte, desc, asc, sql, isNull, inArray } from "drizzle-orm";
import { authenticate, type AuthRequest } from "../middlewares/auth";
import { nepalDay, isDay } from "../lib/ledgerData";
import { bsLabel } from "../lib/fiscal";
import { ledgerSettings, postEntry, reverseEntry, entryWithLines, trialBalance, accountLedger, LedgerError } from "../lib/ledger";
import { openingDraft, fillFromSystem, saveLine, removeLine, confirmOpening } from "../lib/openingBalances";
import { reviewDay, postDay, listDays } from "../lib/glPosting";
import { lockGuard } from "../lib/periodLock";
import { listMonths, reviewMonth, closeMonth, reopenMonth, reopenDay, dayReopens } from "../lib/monthClose";
import { round2 } from "../lib/payments";
import { LHC } from "../lib/books"; // H2b slice 1: these are LHC's accounting routes, fixed to the lhc book
import * as PR from "../lib/postingRules";
import { EMPLOYEE_ACCOUNTS, OPENING_EQUITY } from "../lib/glRules";

// QA part 2: accounts the app posts to by itself; deactivating one stops every day's posting
export const RULE_ACCOUNTS = new Set<string>([
  ...Object.values(PR.MODE_ACCOUNT), ...Object.values(PR.MACHINE_ACCOUNT), ...Object.values(PR.BANK_ACCOUNT),
  PR.BREAKFAST_INCOME, PR.DISCOUNTS, PR.RETURNS, PR.OUTPUT_VAT, PR.BANK_CHARGES, PR.RECEIVABLE, PR.TDS_RECEIVABLE, PR.PAYABLE, PR.CASH,
  PR.DRAWINGS, PR.CASH_SHORT_OVER, PR.NC_COST, PR.WASTE, PR.STOCK_ADJUSTMENT, PR.INPUT_VAT, PR.TDS_PAYABLE, PR.ADVANCE_COURSE_FEES, PR.COURSE_FEES,
  ...EMPLOYEE_ACCOUNTS, OPENING_EQUITY,
  "4000", "4010", "5000", "5010", "1400", "1410", "3000", "4200", "7100", "6000", "6010", "6050", "6060", "6070",
]);
// QA part 2: an expense category posts as a cost, to stock or to equipment, never to money, control or tax accounts
const expenseMapOk = (a: { code: string; type: string }) => a.type === "expense" || ["1400", "1410", "1600"].includes(a.code);

const router = Router();
const GL_ROLES = ["admin", "accountant"];
const roleOf = (req: AuthRequest) => (req.user?.role as string | undefined) ?? "";
const userOf = (req: AuthRequest) => req.user?.username ?? "user";
const clean = (v: unknown, max: number): string | null => { const s = String(v ?? "").trim().slice(0, max); return s || null; };
const num = (v: unknown) => parseFloat(String(v ?? 0)) || 0;
const idOf = (raw: string | string[]) => parseInt(Array.isArray(raw) ? raw[0] : raw, 10);
const TYPES = ["asset", "liability", "equity", "income", "expense"];

function can(req: AuthRequest, res: Response, roles = GL_ROLES, msg = "The ledger is for the admin and the accountant."): boolean {
  if (!roles.includes(roleOf(req))) { res.status(403).json({ error: msg }); return false; }
  return true;
}
async function run(res: Response, fn: () => Promise<any>, status = 200) {
  try { res.status(status).json(await fn()); }
  catch (e: any) {
    if (e instanceof LedgerError) { res.status(e.status).json({ error: e.message }); return; }
    if (/cannot be changed or deleted|does not balance|cannot be posted to/.test(String(e?.message))) { res.status(400).json({ error: String(e.message) }); return; }
    throw e;
  }
}

// ── Settings: the start date (shown in BS and AD) and the lock ──
router.get("/gl/settings", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const s = await ledgerSettings(db);
  const [{ n }] = await db.select({ n: sql<number>`COUNT(*)` }).from(journalEntriesTable).where(eq(journalEntriesTable.book, LHC));
  res.json({ ...s, startDateBs: bsLabel(s.startDate), today: nepalDay(new Date()), todayBs: bsLabel(nepalDay(new Date())), entries: Number(n),
    vatChecklist: await vatChecklist(s, nepalDay(new Date())), vatOnWords: VAT_ON_WORDS, vatOffWords: VAT_OFF_WORDS, vatRegistration: await vatRegistration(db) });
});

router.patch("/gl/settings", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!can(req, res)) return;
  const b = req.body ?? {};
  const set: Record<string, unknown> = { updatedBy: userOf(req), updatedAt: new Date() };
  if (b.startDate !== undefined) {
    if (roleOf(req) !== "admin") { res.status(403).json({ error: "Only the admin can change the ledger start date." }); return; }
    if (!isDay(b.startDate)) { res.status(400).json({ error: "Enter a valid start date." }); return; }
    const [{ n }] = await db.select({ n: sql<number>`COUNT(*)` }).from(journalEntriesTable).where(eq(journalEntriesTable.book, LHC));
    if (Number(n) > 0) { res.status(400).json({ error: "Journal entries are already posted; the start date can no longer change." }); return; }
    set.startDate = b.startDate;
  }
  // ird-guards: the registration on LHC's VAT certificate, recorded before the switch (null clears one entered by mistake)
  let reg: VatRegistration | null | undefined;
  if (b.vatRegistration !== undefined) {
    if (roleOf(req) !== "admin") { res.status(403).json({ error: "Only the admin records LHC's VAT registration." }); return; }
    if (b.vatRegistration === null) {
      if ((await ledgerSettings(db) as any).vatEnabled) { res.status(400).json({ error: "VAT is on: switch it off before clearing the VAT registration." }); return; }
      reg = null;
    } else {
      const number = String(b.vatRegistration?.number ?? "").replace(/[\s-]/g, ""), registeredOn = b.vatRegistration?.registeredOn;
      if (number !== BUSINESS_HEADER.pan) { res.status(400).json({ error: `The VAT registration must be LHC's own: the number on its certificate is its PAN, ${BUSINESS_HEADER.pan}, which every café bill prints.` }); return; }
      if (!isDay(registeredOn) || registeredOn > nepalDay(new Date())) { res.status(400).json({ error: "Enter the registration date on the VAT certificate (today or earlier)." }); return; }
      reg = { number, registeredOn };
    }
  }
  if (b.vatEnabled !== undefined) {
    if (roleOf(req) !== "admin") { res.status(403).json({ error: "Only the admin switches VAT on (after VAT registration)." }); return; }
    // 5e (owner, 2026-11-28): switched on only when every check passes and the admin types the warning words.
    // Off later: only documents paid after it carry no VAT; everything paid keeps its frozen VAT.
    const cur = await ledgerSettings(db);
    const merged = { ...cur, ...(b.vatNumber !== undefined ? { vatNumber: String(b.vatNumber ?? "").replace(/[\s-]/g, "") || null } : {}), ...(b.vatStartDate !== undefined ? { vatStartDate: b.vatStartDate || null } : {}) };
    if (b.vatEnabled === true) {
      const failed = (await vatChecklist(merged, nepalDay(new Date()))).filter(c => !c.ok).map(c => c.label);
      if (String(b.confirmText ?? "").trim() !== VAT_ON_WORDS) failed.push(`Type ${VAT_ON_WORDS} to confirm`);
      if (failed.length) { res.status(400).json({ error: `VAT cannot be switched on yet: ${failed.join("; ")}.` }); return; }
      set.vatEnabled = true;
    } else {
      if ((cur as any).vatEnabled && String(b.confirmText ?? "").trim() !== VAT_OFF_WORDS) { res.status(400).json({ error: `Type ${VAT_OFF_WORDS} to switch VAT off. Bills paid after it carry no VAT; everything already paid keeps its VAT.` }); return; }
      set.vatEnabled = false;
    }
  }
  // 5a (owner, 2026-11-28): the switch-on date is today or later, never a past date; the VAT number is LHC's 9-digit PAN
  if (b.vatStartDate !== undefined) {
    if (roleOf(req) !== "admin") { res.status(403).json({ error: "Only the admin sets the VAT registration date." }); return; }
    // 5e-fix: while VAT is on, the start date does not change at all (switch VAT off first); the same date is fine
    const curVat = await ledgerSettings(db) as any;
    if (curVat.vatEnabled && (b.vatStartDate || null) !== (curVat.vatStartDate ?? null)) { res.status(400).json({ error: "VAT is on: switch it off before changing the start date." }); return; }
    if (b.vatStartDate === null || b.vatStartDate === "") {
      set.vatStartDate = null;
    }
    else {
      if (!isDay(b.vatStartDate)) { res.status(400).json({ error: "Enter the VAT registration date as a valid date." }); return; }
      if (b.vatStartDate < nepalDay(new Date())) { res.status(400).json({ error: "The VAT date must be today or later. An earlier registration date is corrected by the accountant with a JV." }); return; }
      set.vatStartDate = b.vatStartDate;
    }
  }
  if (b.vatNumber !== undefined) {
    if (roleOf(req) !== "admin") { res.status(403).json({ error: "Only the admin sets the VAT number." }); return; }
    const n = String(b.vatNumber ?? "").replace(/[\s-]/g, "");
    if (n && !/^\d{9}$/.test(n)) { res.status(400).json({ error: "The VAT number is the 9-digit PAN." }); return; }
    set.vatNumber = n || null;
  }
  // 5b: the TDS base (the accountant confirms): the amount before VAT (default) or the whole amount
  if (b.tdsBase !== undefined) {
    if (b.tdsBase !== "excl_vat" && b.tdsBase !== "incl_vat") { res.status(400).json({ error: "The TDS base is the amount before VAT (excl_vat) or the whole amount (incl_vat)." }); return; }
    set.tdsBase = b.tdsBase;
  }
  // The default TDS rate customers withhold (a pre-fill on Record receipt only): 0 to 100; a change needs confirming again
  if (b.tdsReceivableRate !== undefined) {
    const r = Number(b.tdsReceivableRate);
    if (b.tdsReceivableRate === null || b.tdsReceivableRate === "" || !Number.isFinite(r) || r < 0 || r > 100) { res.status(400).json({ error: "The default TDS rate is a percentage from 0 to 100." }); return; }
    const cur = await ledgerSettings(db);
    const rate = Math.round(r * 100) / 100;
    set.tdsReceivableRate = rate.toFixed(2);
    if (Number((cur as any).tdsReceivableRate ?? 15) !== rate) { set.tdsReceivableRateConfirmedBy = null; set.tdsReceivableRateConfirmedAt = null; }
  }
  if (b.lockAfterDays !== undefined) {
    const n = Number(b.lockAfterDays);
    if (n !== 2 && n !== 3) { res.status(400).json({ error: "A posted day locks after 2 or 3 days (accountant's rule)." }); return; }
    set.lockAfterDays = n;
  }
  // IRD (migration 033): the abbreviated tax invoice limit (Rule 17), admin only
  if (b.abbreviatedInvoiceLimit !== undefined) {
    if (roleOf(req) !== "admin") { res.status(403).json({ error: "Only the admin changes the abbreviated invoice limit." }); return; }
    const n = Number(b.abbreviatedInvoiceLimit);
    if (b.abbreviatedInvoiceLimit === null || b.abbreviatedInvoiceLimit === "" || !Number.isFinite(n) || n < 0 || n > 1000000) { res.status(400).json({ error: "The abbreviated invoice limit is an amount from 0 to 10,00,000." }); return; }
    set.abbreviatedInvoiceLimit = (Math.round(n * 100) / 100).toFixed(2);
  }
  // item-discounts (migration 079): the staff discount limit, admin only; empty = off (only "Give item / bill discounts" discount)
  if (b.discountStaffLimitPct !== undefined) {
    if (roleOf(req) !== "admin") { res.status(403).json({ error: "Only the admin changes the staff discount limit." }); return; }
    if (b.discountStaffLimitPct === null || b.discountStaffLimitPct === "") set.discountStaffLimitPct = null;
    else {
      const n = Number(b.discountStaffLimitPct);
      if (!Number.isFinite(n) || n <= 0 || n > 100) { res.status(400).json({ error: "The staff discount limit is a percentage above 0 and up to 100, or empty for off." }); return; }
      set.discountStaffLimitPct = (Math.round(n * 100) / 100).toFixed(2);
    }
  }
  const s = await ledgerSettings(db);
  const regWas = reg === undefined ? null : await vatRegistration(db);
  await db.transaction(async tx => {
    await tx.insert(ledgerSettingsTable).values({ ...s, id: 1, book: LHC, ...set } as any).onConflictDoUpdate({ target: ledgerSettingsTable.id, set });
    if (reg !== undefined) await recordVatRegistration(tx, reg, { username: userOf(req), ip: req.ip });
  });
  const after = await ledgerSettings(db);
  const sa = s as any, aa = after as any;
  const said = changes([["ledger start", sa.startDate, aa.startDate, bsDay], ["VAT", sa.vatEnabled ? "on" : "off", aa.vatEnabled ? "on" : "off"], ["VAT date", sa.vatStartDate, aa.vatStartDate, bsDay],
    ["VAT number", sa.vatNumber, aa.vatNumber],
    ...(reg === undefined ? [] : [["LHC's VAT registration date", regWas?.registeredOn ?? null, reg?.registeredOn ?? null, bsDay]]), ["TDS base", sa.tdsBase, aa.tdsBase, (v: unknown) => (v === "incl_vat" ? "the whole amount" : "the amount before VAT")],
    ["default TDS customers withhold", sa.tdsReceivableRate, aa.tdsReceivableRate, (v: unknown) => `${Number(v)}%`], ["days before a posted day locks", sa.lockAfterDays, aa.lockAfterDays],
    ["abbreviated invoice limit", sa.abbreviatedInvoiceLimit, aa.abbreviatedInvoiceLimit, rs],
    ["staff discount limit", sa.discountStaffLimitPct, aa.discountStaffLimitPct, (v: unknown) => (v == null ? "off" : `${Number(v)}%`)]] as ChangeRow[]);
  logActivity(req, { page: "accounts", action: "change", what: set.vatEnabled !== undefined && !!set.vatEnabled !== !!sa.vatEnabled
    ? `Switched VAT ${set.vatEnabled ? `on from ${bsDay(aa.vatStartDate)} (VAT number ${aa.vatNumber ?? "none"})` : "off"}` : `Changed the ledger settings${said ? `: ${said}` : " (no changes)"}` });
  if (set.vatEnabled !== undefined && !!set.vatEnabled !== !!(s as any).vatEnabled) await audit({ username: userOf(req), action: set.vatEnabled ? "vat_switched_on" : "vat_switched_off", detail: `VAT number ${(after as any).vatNumber ?? "-"}, from ${(after as any).vatStartDate ?? "-"}`, ip: req.ip });
  if (set.abbreviatedInvoiceLimit !== undefined && set.abbreviatedInvoiceLimit !== String((s as any).abbreviatedInvoiceLimit)) await audit({ username: userOf(req), action: "setting_changed", ref: "abbreviated invoice limit", detail: `${(s as any).abbreviatedInvoiceLimit ?? "10000"} to ${set.abbreviatedInvoiceLimit}`, ip: req.ip });
  res.json({ ...after, startDateBs: bsLabel(after.startDate) });
});

// ── Chart of accounts ──
router.get("/gl/accounts", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const accounts = await db.select().from(accountsTable).where(eq(accountsTable.book, LHC)).orderBy(asc(accountsTable.sortOrder), asc(accountsTable.code));
  const used = await db.select({ code: journalLinesTable.accountCode, n: sql<number>`COUNT(*)` }).from(journalLinesTable).groupBy(journalLinesTable.accountCode); // book: counted per code; codes never cross books
  const usedBy = new Map(used.map(u => [u.code, Number(u.n)]));
  res.json(accounts.map(a => ({ ...a, lines: usedBy.get(a.code) ?? 0 })));
});

router.post("/gl/accounts", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const b = req.body ?? {};
  const code = String(b.code ?? "").trim(), name = clean(b.name, 120), type = String(b.type ?? "");
  if (!/^\d{4}$/.test(code)) { res.status(400).json({ error: "The account code is 4 digits, e.g. 6450." }); return; }
  if (!name) { res.status(400).json({ error: "Enter the account name." }); return; }
  if (!TYPES.includes(type)) { res.status(400).json({ error: "Choose the type: asset, liability, equity, income or expense." }); return; }
  const [taken] = await db.select({ code: accountsTable.code }).from(accountsTable).where(eq(accountsTable.code, code)); // book: a code is unique across both books
  if (taken) { res.status(400).json({ error: `Account ${code} already exists.` }); return; }
  const normalSide = b.normalSide === "debit" || b.normalSide === "credit" ? b.normalSide : (type === "asset" || type === "expense" ? "debit" : "credit");
  const parentCode = type === "asset" ? "1000" : type === "liability" ? "2000" : null;
  const [row] = await db.insert(accountsTable).values({ book: LHC, code, name, type, normalSide, parentCode, sortOrder: Number(code), createdBy: userOf(req) }).returning();
  logActivity(req, { what: `Added account ${code} ${name} (${type})`, refType: "account", refId: code });
  res.status(201).json(row);
});

// Name and active only: an account is never deleted, and its type does not change once created
router.patch("/gl/accounts/:code", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const code = String(req.params.code);
  const [a] = await db.select().from(accountsTable).where(and(eq(accountsTable.book, LHC), eq(accountsTable.code, code)));
  if (!a) { res.status(404).json({ error: "Account not found." }); return; }
  if (a.isHeader) { res.status(400).json({ error: "Header accounts are fixed." }); return; }
  const b = req.body ?? {};
  const set: Record<string, unknown> = { updatedBy: userOf(req), updatedAt: new Date() };
  if (b.name !== undefined) { const n = clean(b.name, 120); if (!n) { res.status(400).json({ error: "Enter the account name." }); return; } set.name = n; }
  if (b.active !== undefined) {
    if (b.active === false) {
      const [m] = await db.select({ c: expenseAccountMapTable.category }).from(expenseAccountMapTable).where(eq(expenseAccountMapTable.accountCode, code)).limit(1);
      if (m) { res.status(400).json({ error: `Expense category "${m.c}" posts to ${code}. Map it to another account first.` }); return; }
      if (RULE_ACCOUNTS.has(code)) { res.status(400).json({ error: `${code} ${a.name} is used by the app's posting rules, so it cannot be deactivated.` }); return; }
      const [bal] = await db.select({ d: sql<string>`COALESCE(SUM(${journalLinesTable.debit}), 0)`, c: sql<string>`COALESCE(SUM(${journalLinesTable.credit}), 0)` })
        .from(journalLinesTable).innerJoin(journalEntriesTable, eq(journalEntriesTable.id, journalLinesTable.entryId))
        .where(and(eq(journalEntriesTable.book, LHC), eq(journalLinesTable.accountCode, code)));
      const net = round2(num(bal?.d) - num(bal?.c));
      if (net !== 0) { res.status(400).json({ error: `${code} ${a.name} still has a balance of Rs ${Math.abs(net).toFixed(2)}. Move it to another account with a journal voucher first.` }); return; }
    }
    set.active = b.active !== false;
  }
  const [row] = await db.update(accountsTable).set(set).where(and(eq(accountsTable.book, LHC), eq(accountsTable.code, code))).returning();
  const ch = changes([["name", a.name, row.name], ["active", a.active ? "yes" : "no", row.active ? "yes" : "no"]] as ChangeRow[]);
  logActivity(req, { what: `Changed account ${code} ${row.name}${ch ? `: ${ch}` : " (no changes)"}`, refType: "account", refId: code });
  res.json(row);
});

router.get("/gl/accounts/:code/ledger", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const today = nepalDay(new Date());
  const from = isDay(req.query.from) ? req.query.from : (await ledgerSettings(db)).startDate;
  const to = isDay(req.query.to) ? req.query.to : today;
  const r = await accountLedger(db, String(req.params.code), from, to);
  if (!r) { res.status(404).json({ error: "Account not found." }); return; }
  res.json({ from, to, ...r });
});

// ── Expense categories -> accounts (an unmapped category is a problem: it blocks posting) ──
const PAGE_CATEGORIES = [
  "Food ingredients (meat, vegetables, fruits)", "Coffee beans and tea", "Milk and dairy products", "Beverages and drink ingredients",
  "Bakery and confectionery supplies", "Sauces, spices and seasonings", "Packaging and takeaway containers", "Other kitchen and cafe consumables",
  "Cooking gas (LPG)", "Cooking oil", "Electricity", "Water", "Employee salaries and wages", "Dishwashing and cleaning supplies",
  "Rent and property maintenance", "Internet and telephone", "Equipment maintenance and repairs", "Laundry", "Pest control",
  "Bank and card charges", "Other administrative and operational",
];

// F5 (rehearsal 1): an expense category must be one on the page's list or one the accountant added under Expense categories
// (the map); free text would be accepted and then block posting
export async function unknownExpenseCategory(category: string, ex: any = db): Promise<string | null> {
  if (PAGE_CATEGORIES.includes(category)) return null;
  const [m] = await ex.select({ c: expenseAccountMapTable.category }).from(expenseAccountMapTable).where(eq(expenseAccountMapTable.category, category));
  return m ? null : `"${category}" is not an expense category. Choose one from the list, or ask the accountant to add it (Accounting > Expense categories).`;
}

export async function expenseMapProblems(ex: any = db) {
  const map = await ex.select().from(expenseAccountMapTable);
  const mapped = new Set(map.map((m: any) => m.category));
  // categories in use on expenses that will post (not purchase-bill, debit-note or Record-purchase rows)
  const used = await ex.selectDistinct({ c: expensesTable.category }).from(expensesTable)
    .where(and(isNull(expensesTable.purchaseBillId), isNull(expensesTable.debitNoteId), isNull(expensesTable.inventoryItemId)));
  const all = [...new Set([...PAGE_CATEGORIES, ...used.map((u: any) => u.c)])];
  return { unmapped: all.filter(c => !mapped.has(c)).sort(), unconfirmed: map.filter((m: any) => !m.confirmedBy).map((m: any) => m.category) };
}

router.get("/gl/expense-map", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const rows = await db.select({ m: expenseAccountMapTable, accountName: accountsTable.name }).from(expenseAccountMapTable)
    .leftJoin(accountsTable, and(eq(accountsTable.book, LHC), eq(accountsTable.code, expenseAccountMapTable.accountCode))).orderBy(asc(expenseAccountMapTable.category));
  res.json({ map: rows.map(r => ({ ...r.m, accountName: r.accountName })), ...(await expenseMapProblems()) });
});

router.patch("/gl/expense-map", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const category = clean(req.body?.category, 120);
  const accountCode = String(req.body?.accountCode ?? "");
  if (!category) { res.status(400).json({ error: "Choose the expense category." }); return; }
  const [a] = await db.select().from(accountsTable).where(and(eq(accountsTable.book, LHC), eq(accountsTable.code, accountCode)));
  if (!a || !a.isPostable || !a.active) { res.status(400).json({ error: "Choose an active account that can be posted to." }); return; }
  if (!expenseMapOk(a)) { res.status(400).json({ error: `An expense category posts to an expense account, inventory (1400, 1410) or equipment (1600), not to ${a.code} ${a.name}.` }); return; }
  const user = userOf(req), now = new Date();
  const values = { category, accountCode, updatedBy: user, updatedAt: now, ...(req.body?.confirm ? { confirmedBy: user, confirmedAt: now } : { confirmedBy: null, confirmedAt: null }) };
  await db.insert(expenseAccountMapTable).values(values).onConflictDoUpdate({ target: expenseAccountMapTable.category, set: values });
  logActivity(req, { what: `${req.body?.confirm ? "Confirmed" : "Set"} the expense category ${category} to post to ${a.code} ${a.name}` });
  res.json({ success: true });
});

// ── Journals: list, one entry, the accountant's JV (with a reason), reversal ──
router.get("/gl/journals", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const conds = [eq(journalEntriesTable.book, LHC), ...(isDay(req.query.from) ? [gte(journalEntriesTable.entryDate, req.query.from)] : []), ...(isDay(req.query.to) ? [lte(journalEntriesTable.entryDate, req.query.to)] : [])];
  const entries = await db.select().from(journalEntriesTable).where(and(...conds)).orderBy(desc(journalEntriesTable.entryDate), desc(journalEntriesTable.id)).limit(500); // book: in conds
  const ids = entries.map(e => e.id);
  const totals = ids.length ? await db.select({ id: journalLinesTable.entryId, d: sql<string>`SUM(${journalLinesTable.debit})` }).from(journalLinesTable).where(inArray(journalLinesTable.entryId, ids)).groupBy(journalLinesTable.entryId) : []; // book: of the LHC entries above
  const reversed = ids.length ? await db.select({ of: journalEntriesTable.reversesEntryId, no: journalEntriesTable.entryNo }).from(journalEntriesTable).where(and(eq(journalEntriesTable.book, LHC), inArray(journalEntriesTable.reversesEntryId, ids))) : [];
  const t = new Map(totals.map(x => [x.id, round2(num(x.d))])), rv = new Map(reversed.map(x => [x.of, x.no]));
  res.json(entries.map(e => ({ ...e, total: t.get(e.id) ?? 0, reversedBy: rv.get(e.id) ?? null })));
});

router.get("/gl/journals/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const e = await entryWithLines(db, idOf(req.params.id));
  if (!e) { res.status(404).json({ error: "Entry not found." }); return; }
  const cids = e.lines.map((l: any) => l.customerId).filter(Boolean), sids = e.lines.map((l: any) => l.supplierId).filter(Boolean);
  const cn = new Map((cids.length ? await db.select({ id: loyaltyCustomersTable.id, name: loyaltyCustomersTable.name }).from(loyaltyCustomersTable).where(inArray(loyaltyCustomersTable.id, cids)) : []).map(r => [r.id, r.name]));
  const sn = new Map((sids.length ? await db.select({ id: suppliersTable.id, name: suppliersTable.name }).from(suppliersTable).where(inArray(suppliersTable.id, sids)) : []).map(r => [r.id, r.name]));
  const names = new Map((await db.select({ code: accountsTable.code, name: accountsTable.name }).from(accountsTable).where(eq(accountsTable.book, LHC))).map(a => [a.code, a.name]));
  res.json({ ...e, lines: e.lines.map((l: any) => ({ ...l, accountName: names.get(l.accountCode), customerName: cn.get(l.customerId) ?? null, supplierName: sn.get(l.supplierId) ?? null })) });
});

router.post("/gl/journals", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const b = req.body ?? {};
  if (isDay(b.entryDate) && b.entryDate > nepalDay(new Date())) { res.status(400).json({ error: "A journal voucher cannot be dated in the future." }); return; }
  if (!(await lockGuard(res, b.entryDate, "This journal voucher"))) return;
  await run(res, async () => { const e = await db.transaction(tx => postEntry(tx, { entryDate: b.entryDate, voucherType: "JV", narration: b.narration, kind: "manual", lines: b.lines, user: userOf(req) }));
    logActivity(req, { what: `Posted journal voucher ${e.entryNo} of ${rs(linesTotal(b.lines))} on ${bsDay(b.entryDate)}: ${String(b.narration ?? "").trim()}`, refType: "journal", refId: e.id }); return e; }, 201);
});

router.post("/gl/journals/:id/reverse", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const date = isDay(req.body?.date) ? req.body.date : nepalDay(new Date());
  if (!(await lockGuard(res, date, "This reversal"))) return;
  await run(res, async () => { const e = await db.transaction(tx => reverseEntry(tx, idOf(req.params.id), date, req.body?.reason, userOf(req)));
    const [o] = await db.select({ no: journalEntriesTable.entryNo }).from(journalEntriesTable).where(eq(journalEntriesTable.id, idOf(req.params.id))); // book: one row by its id, only for the activity sentence
    logActivity(req, { what: `Reversed journal ${o?.no ?? ""} with ${e.entryNo} on ${bsDay(date)}: ${String(req.body?.reason ?? "").trim()}`, refType: "journal", refId: e.id }); return e; }, 201);
});

router.get("/gl/trial-balance", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const to = isDay(req.query.to) ? req.query.to : nepalDay(new Date());
  res.json({ to, ...(await trialBalance(db, to)) });
});

// ── Step 5a: the VAT rate and the TDS types (editable by the admin and accountant; researched values to start) ──
router.get("/gl/tax-rates", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  res.json(await db.select().from(taxRatesTable).orderBy(asc(taxRatesTable.id)));
});
router.post("/gl/tax-rates", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const v = validateTaxRate(req.body);
  if ("error" in v) { res.status(400).json({ error: v.error }); return; }
  const [row] = await db.insert(taxRatesTable).values({ tax: "vat", rate: String(v.rate), effectiveFrom: v.effectiveFrom, effectiveTo: v.effectiveTo, note: v.note, setBy: userOf(req) }).returning();
  logActivity(req, { what: `Added a VAT rate of ${v.rate}%${v.effectiveFrom ? ` from ${bsDay(v.effectiveFrom)}` : ""}${v.effectiveTo ? ` to ${bsDay(v.effectiveTo)}` : ""}`, refType: "tax_rate", refId: row.id });
  res.status(201).json(row);
});
router.patch("/gl/tax-rates/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const v = validateTaxRate(req.body);
  if ("error" in v) { res.status(400).json({ error: v.error }); return; }
  const [old] = await db.select().from(taxRatesTable).where(eq(taxRatesTable.id, idOf(req.params.id)));
  // 5b: a changed rate or date needs confirming again
  const changed = !old || Number(old.rate) !== v.rate || (old.effectiveFrom ?? null) !== v.effectiveFrom || (old.effectiveTo ?? null) !== v.effectiveTo;
  const [row] = await db.update(taxRatesTable).set({ rate: String(v.rate), effectiveFrom: v.effectiveFrom, effectiveTo: v.effectiveTo, note: v.note, setBy: userOf(req), updatedAt: new Date(), ...(changed ? { confirmedBy: null, confirmedAt: null } : {}) })
    .where(eq(taxRatesTable.id, idOf(req.params.id))).returning();
  if (!row) { res.status(404).json({ error: "Rate not found" }); return; }
  const ch = changes([["rate", old?.rate, row.rate, (x: unknown) => `${Number(x)}%`], ["from", old?.effectiveFrom, row.effectiveFrom, bsDay], ["to", old?.effectiveTo, row.effectiveTo, bsDay]] as ChangeRow[]);
  logActivity(req, { what: `Changed the VAT rate${ch ? `: ${ch}` : " note"}`, refType: "tax_rate", refId: row.id });
  res.json(row);
});
router.get("/gl/tds-types", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  res.json(await db.select().from(tdsTypesTable).orderBy(asc(tdsTypesTable.id)));
});
router.post("/gl/tds-types", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const v: any = validateTdsType(req.body, true);
  if ("error" in v) { res.status(400).json({ error: v.error }); return; }
  const [dup] = await db.select({ id: tdsTypesTable.id }).from(tdsTypesTable).where(eq(tdsTypesTable.code, v.code));
  if (dup) { res.status(409).json({ error: `A TDS type with the code ${v.code} already exists.` }); return; }
  const [row] = await db.insert(tdsTypesTable).values({ ...v, rate: String(v.rate), threshold: v.threshold == null ? null : String(v.threshold), setBy: userOf(req) }).returning();
  logActivity(req, { what: `Added TDS type ${row.label}: ${v.rate}%${v.threshold != null ? ` above ${rs(v.threshold)}` : ""}`, refType: "tds_type", refId: row.id });
  res.status(201).json(row);
});
router.patch("/gl/tds-types/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const v: any = validateTdsType(req.body, false);
  if ("error" in v) { res.status(400).json({ error: v.error }); return; }
  const set: Record<string, unknown> = { ...v, setBy: userOf(req), updatedAt: new Date() };
  if (v.rate !== undefined) set.rate = String(v.rate);
  if (v.threshold !== undefined) set.threshold = v.threshold == null ? null : String(v.threshold);
  // 5b: a changed rate, threshold or date needs confirming again
  const [old] = await db.select().from(tdsTypesTable).where(eq(tdsTypesTable.id, idOf(req.params.id)));
  if (old && ((v.rate !== undefined && Number(old.rate) !== v.rate) || (v.threshold !== undefined && (old.threshold == null ? null : Number(old.threshold)) !== v.threshold)
    || (v.effectiveFrom !== undefined && (old.effectiveFrom ?? null) !== v.effectiveFrom) || (v.effectiveTo !== undefined && (old.effectiveTo ?? null) !== v.effectiveTo))) { set.confirmedBy = null; set.confirmedAt = null; }
  const [row] = await db.update(tdsTypesTable).set(set).where(eq(tdsTypesTable.id, idOf(req.params.id))).returning();
  if (!row) { res.status(404).json({ error: "TDS type not found" }); return; }
  const ch = changes([["name", old?.label, row.label], ["rate", old?.rate, row.rate, (x: unknown) => `${Number(x)}%`], ["threshold", old?.threshold, row.threshold, rs], ["from", old?.effectiveFrom, row.effectiveFrom, bsDay], ["to", old?.effectiveTo, row.effectiveTo, bsDay]] as ChangeRow[]);
  logActivity(req, { what: `Changed TDS type ${row.label}${ch ? `: ${ch}` : " (no changes)"}`, refType: "tds_type", refId: row.id });
  res.json(row);
});

// The accountant (or the admin) confirms the default TDS rate customers withhold
router.post("/gl/settings/tds-receivable-rate/confirm", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await db.update(ledgerSettingsTable).set({ tdsReceivableRateConfirmedBy: userOf(req), tdsReceivableRateConfirmedAt: new Date() }).where(eq(ledgerSettingsTable.book, LHC));
  const st = await ledgerSettings(db);
  logActivity(req, { what: `Confirmed the default TDS rate customers withhold (${Number((st as any).tdsReceivableRate)}%)` });
  res.json(st);
});

// 5b: the accountant (or the admin) confirms a researched rate against IRD
router.post("/gl/tds-types/:id/confirm", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const [row] = await db.update(tdsTypesTable).set({ confirmedBy: userOf(req), confirmedAt: new Date() }).where(eq(tdsTypesTable.id, idOf(req.params.id))).returning();
  if (!row) { res.status(404).json({ error: "TDS type not found" }); return; }
  logActivity(req, { what: `Confirmed TDS type ${row.label} at ${Number(row.rate)}%`, refType: "tds_type", refId: row.id });
  res.json(row);
});
router.post("/gl/tax-rates/:id/confirm", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const [row] = await db.update(taxRatesTable).set({ confirmedBy: userOf(req), confirmedAt: new Date() }).where(eq(taxRatesTable.id, idOf(req.params.id))).returning();
  if (!row) { res.status(404).json({ error: "Rate not found" }); return; }
  logActivity(req, { what: `Confirmed the VAT rate of ${Number(row.rate)}%`, refType: "tax_rate", refId: row.id });
  res.json(row);
});

// ── Opening balances (draft until the owner confirms) ──
router.get("/gl/opening", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  res.json(await openingDraft(db));
});
router.post("/gl/opening/fill", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => { const n = await fillFromSystem(db, userOf(req)); logActivity(req, { what: `Filled the opening balances from the app's own figures (${Number(n) || 0} lines)` }); return { filled: n, ...(await openingDraft(db)) }; });
});
router.post("/gl/opening/lines", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => { await saveLine(db, null, req.body, userOf(req));
    logActivity(req, { what: `Added an opening balance on ${await accName(req.body?.accountCode)}: ${Number(req.body?.debit) ? `debit ${rs(req.body.debit)}` : `credit ${rs(req.body?.credit)}`}` }); return openingDraft(db); }, 201);
});
router.patch("/gl/opening/lines/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => { await saveLine(db, idOf(req.params.id), req.body, userOf(req));
    logActivity(req, { what: `Changed an opening balance on ${await accName(req.body?.accountCode)} to ${Number(req.body?.debit) ? `debit ${rs(req.body.debit)}` : `credit ${rs(req.body?.credit)}`}` }); return openingDraft(db); });
});
router.delete("/gl/opening/lines/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => { const [old] = await db.execute(sql`SELECT account_code, debit, credit FROM opening_balance_lines WHERE id = ${idOf(req.params.id)}`).then((r: any) => r.rows); // book: one row by its id, only for the activity sentence
    await removeLine(db, idOf(req.params.id), userOf(req));
    logActivity(req, { what: `Removed an opening balance on ${await accName(old?.account_code)} (${Number(old?.debit) ? `debit ${rs(old.debit)}` : `credit ${rs(old?.credit)}`})` }); return openingDraft(db); });
});
router.post("/gl/opening/confirm", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!can(req, res, ["admin"], "Only the admin (the owner) confirms the opening balances.")) return;
  await run(res, async () => { const e = await txAs(tx => confirmOpening(tx, userOf(req)), userOf(req));
    logActivity(req, { page: "accounts", action: "change", what: `Confirmed the opening balances${(e as any)?.entryNo ? ` (journal ${(e as any).entryNo})` : ""}` }); return { entry: e, ...(await openingDraft(db)) }; });
});

// Owner, 2026-12-13: the admin reopens confirmed opening balances to correct them (reverse now, confirm again to repost)
router.post("/gl/opening/reopen", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!can(req, res, ["admin"], "Only the admin reopens confirmed opening balances.")) return;
  await run(res, async () => {
    const r = await txAs(tx => reopenOpening(tx, LHC, req.body?.reason, userOf(req)), userOf(req));
    await audit({ username: userOf(req), action: "opening balances reopened", ref: `opening#lhc`, detail: JSON.stringify(r), ip: req.ip ?? null });
    logActivity(req, { page: "accounts", action: "change", what: `Reopened the confirmed opening balances to correct them: ${String(req.body?.reason ?? "").trim()}` });
    return { ...r, ...(await openingDraft(db)) };
  });
});

// ── VAT status for the payment screen (every signed-in role): VAT bills are refused while VAT is off ──
router.get("/gl/vat-status", authenticate, async (_req: AuthRequest, res: Response): Promise<void> => {
  res.json({ vatEnabled: !!(await ledgerSettings(db) as any).vatEnabled });
});

// ── Menu categories: Food or Beverage (sales to 4000 / 4010, consumption to 5000 / 5010) ──
router.get("/gl/menu-categories", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  res.json(await db.select().from(menuCategoriesTable).orderBy(asc(menuCategoriesTable.displayOrder), asc(menuCategoriesTable.name)));
});
router.patch("/gl/menu-categories/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const kind = req.body?.revenueKind;
  if (kind !== "food" && kind !== "beverage") { res.status(400).json({ error: "Choose Food or Beverage." }); return; }
  const [row] = await db.update(menuCategoriesTable).set({ revenueKind: kind }).where(eq(menuCategoriesTable.id, idOf(req.params.id))).returning();
  if (!row) { res.status(404).json({ error: "Category not found." }); return; }
  logActivity(req, { what: `Set menu category ${row.name} as ${kind === "food" ? "Food" : "Beverage"}`, refType: "menu_category", refId: row.id });
  res.json(row);
});

// ── Next-day posting: the days, a day's review, posting it ──
router.get("/gl/days", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  res.json(await listDays());
});
router.get("/gl/days/:day", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const day = String(req.params.day);
  if (!isDay(day)) { res.status(400).json({ error: "A valid day is required." }); return; }
  const r: any = await reviewDay(day);
  res.json({ ...r, lateLines: undefined });
});
// Read-only rehearsal on real data: any past day, even before the ledger start date. Never writes anything.
router.get("/gl/preview/:day", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const day = String(req.params.day);
  if (!isDay(day)) { res.status(400).json({ error: "A valid day is required." }); return; }
  if (day >= nepalDay(new Date())) { res.status(400).json({ error: "Preview a day that has ended." }); return; }
  const r: any = await reviewDay(day, { preview: true });
  res.json({ ...r, lateLines: undefined });
});

router.post("/gl/days/:day/post", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const day = String(req.params.day);
  if (!isDay(day)) { res.status(400).json({ error: "A valid day is required." }); return; }
  await run(res, async () => { const r = await postDay(day, req.body?.note ?? null, userOf(req));
    logActivity(req, { what: `Posted ${bsDay(day)} to the ledger (${(r as any)?.entries ?? 0} entries)${req.body?.note ? `: ${String(req.body.note).trim()}` : ""}` }); return r; }, 201);
});

// ── Step 4b: the comparison's highlight rule (Reports), admin only ──
router.patch("/gl/report-settings", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!can(req, res, ["admin"], "Only the admin can change the report settings.")) return;
  // step 4c fix A3: numbers in range only ("abc", "", null and out-of-range values are refused)
  const isNum = (v: unknown) => (typeof v === "number" || (typeof v === "string" && v.trim() !== "")) && Number.isFinite(Number(v));
  const p = Number(req.body?.highlightPct), m = Number(req.body?.highlightMin);
  if (!isNum(req.body?.highlightPct) || p < 0 || p > 1000) { res.status(400).json({ error: "The highlight percentage must be between 0 and 1,000." }); return; }
  if (!isNum(req.body?.highlightMin) || m < 0 || m > 1_000_000_000) { res.status(400).json({ error: "The highlight amount must be between 0 and 1,00,00,00,000." }); return; }
  await db.execute(sql`INSERT INTO report_settings (id, highlight_pct, highlight_min, updated_by) VALUES (1, ${p}, ${m}, ${userOf(req)})
    ON CONFLICT (id) DO UPDATE SET highlight_pct = EXCLUDED.highlight_pct, highlight_min = EXCLUDED.highlight_min, updated_by = EXCLUDED.updated_by, updated_at = now()`);
  logActivity(req, { page: "accounts", action: "change", what: `Set the report highlight rule: a change above ${p}% and above ${rs(m)}` });
  res.json({ pct: p, min: m });
});

// ── Step 3d: the admin reopen of a locked day, and the BS month close ──
router.post("/gl/days/:day/reopen", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!can(req, res, ["admin"], "Only the admin can reopen a locked day.")) return;
  const day = String(req.params.day);
  if (!isDay(day)) { res.status(400).json({ error: "A valid day is required." }); return; }
  await run(res, async () => { const r = await reopenDay(day, req.body?.reason, userOf(req));
    logActivity(req, { page: "accounts", action: "change", what: `Reopened ${bsDay(day)}: ${String(req.body?.reason ?? "").trim()}` }); return r; });
});
router.get("/gl/day-reopens", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  res.json(await dayReopens(isDay(req.query.day) ? String(req.query.day) : undefined));
});
router.get("/gl/months", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  res.json(await listMonths());
});
router.get("/gl/months/:y/:m", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const y = idOf(req.params.y), m = idOf(req.params.m);
  // audit 2026-11-29: an impossible month crashed the BS date conversion (500); the converter covers 2000 to 2090 BS
  if (!(y >= 2070 && y <= 2090 && m >= 1 && m <= 12)) { res.status(400).json({ error: "Choose a BS month, like 2083/9." }); return; }
  await run(res, () => reviewMonth(y, m));
});
// The accountant closes the month (the admin may too); only the admin reopens it
router.post("/gl/months/:y/:m/close", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!can(req, res)) return;
  await run(res, async () => { const r = await closeMonth(idOf(req.params.y), idOf(req.params.m), req.body?.note, userOf(req), req.user?.role ?? "");
    logActivity(req, { page: "accounts", action: "change", what: `Closed the month ${monthName(req.params.y, req.params.m)}${req.body?.note ? `: ${String(req.body.note).trim()}` : ""}` }); return r; }, 201);
});
router.post("/gl/months/:y/:m/reopen", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!can(req, res, ["admin"], "Only the admin can reopen a closed month.")) return;
  await run(res, async () => { const r = await reopenMonth(idOf(req.params.y), idOf(req.params.m), req.body?.reason, userOf(req));
    logActivity(req, { page: "accounts", action: "change", what: `Reopened the month ${monthName(req.params.y, req.params.m)}: ${String(req.body?.reason ?? "").trim()}` }); return r; });
});

export default router;

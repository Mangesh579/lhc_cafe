// Hotel H2b slice 2 (owner, 2026-12-07): Sulimha's chart is editable in Hotel > Accounts (admin and accountant).
//   add and rename: at once;  code and type: only while nothing is posted to the account (and no opening line uses it);
//   move to another group, deactivate: a request the accountant approves (the admin when the accountant asked), never the
//   person who asked; deactivate only at a zero balance; an account ever used is never deleted;
//   every change in the audit log with its old and new value.
// Sulimha's book only: an LHC account is "not found" here.
import { sql } from "drizzle-orm";
import { LedgerError } from "./ledger";
import { SULIMHA } from "./books";
// audit rows are collected and written by the route after the transaction commits (a rolled-back change leaves none)
export type AuditRow = { username: string; action: string; ref: string; detail: string; ip: string | null };

type Ex = any;
const B = SULIMHA;
const TYPES = ["asset", "liability", "equity", "income", "expense"];
const SIDE: Record<string, string> = { asset: "debit", expense: "debit", liability: "credit", equity: "credit", income: "credit" };
async function rows(ex: Ex, q: any): Promise<any[]> { const r = await ex.execute(q); return ((r as any).rows ?? r) as any[]; }
const num = (v: unknown) => (v == null ? 0 : Number(v));
const clean = (v: unknown, max: number) => { const s = String(v ?? "").trim().slice(0, max); return s || null; };

async function account(ex: Ex, code: string) {
  const [a] = await rows(ex, sql`SELECT a.*, (SELECT count(*)::int FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id WHERE je.book = ${B} AND jl.account_code = a.code) AS lines,
      (SELECT COALESCE(SUM(jl.debit - jl.credit), 0) FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id WHERE je.book = ${B} AND jl.account_code = a.code) AS balance,
      (SELECT count(*)::int FROM opening_balance_lines o WHERE o.book = ${B} AND o.account_code = a.code) AS opening_lines,
      (SELECT count(*)::int FROM accounts k WHERE k.book = ${B} AND k.parent_code = a.code) AS children
    FROM accounts a WHERE a.book = ${B} AND a.code = ${code}`);
  if (!a) throw new LedgerError(404, "Account not found in Sulimha's chart.");
  return a;
}
const used = (a: any) => num(a.lines) > 0 || num(a.opening_lines) > 0;

// Owner, 2026-12-07 ("interlinking"): where each account is used. The posting rules are fixed in the app (lib/sulimhaBooks.ts,
// lib/sulimhaMirror.ts): an account they post to can be renamed (the name lives in one place, so every screen and report
// shows the new name at once) but not moved to another group or deactivated, because the rules cannot be re-pointed from
// the screen. Keep this list in step with the rules; chartUses.test.ts checks every code the rules post to is listed.
export const RULE_USES: Record<string, string[]> = {
  S1100: ["cash payments, deposits and refunds at the desk", "cash count differences", "a receipt or payout in cash"],
  S1200: ["Nabil bank: transfers, settlements and device settlements received", "commissions paid from Nabil", "Sulimha paying LHC (mirror)"],
  S1210: ["HBL bank: transfers, settlements and device settlements received", "commissions paid from HBL", "Sulimha paying LHC (mirror)"],
  S1250: ["Nabil POS takings until settled (hotel and café)"], S1260: ["HBL POS takings until settled (hotel and café)"],
  S1270: ["Nabil QR takings until settled"], S1275: ["HBL QR takings until settled"],
  S1300: ["guests' invoices and what they still owe", "credit notes", "deposits applied to invoices", "settlements from a payer"],
  S1310: ["what each OTA or agency owes (platform-collected payments)", "platform settlements"],
  S1320: ["nights slept but not invoiced at a month end (accrual, reversed on the 1st)"],
  S2150: ["commission billed by a platform until paid"], S2160: ["commission paid on a third party's card"],
  S2200: ["VAT on invoices and credit notes"], S2250: ["TDS Sulimha withholds when it pays LHC (mirror)"],
  S2360: ["deposits held for a booking", "deposits kept or refunded"],
  S2400: ["payable to LHC: breakfasts and café charges billed to Sulimha, Sulimha's payments (mirror)"],
  S2410: ["café card money taken on Sulimha's machines, owed to LHC until transferred (mirror)"],
  S3050: ["the opening balance difference"], S4000: ["room nights invoiced", "the month-end accrual"],
  S4100: ["other charges on an invoice"], S4150: ["deposits kept (cancellations and no-shows)"], S4900: ["credit notes (room returns)"],
  S4950: ["discounts on an invoice"], S5100: ["breakfast billed by LHC (mirror)"], S5110: ["café charges billed by LHC (mirror)"],
  S6900: ["platform commission"], S7000: ["bank and card fees (device settlements; LHC's fee on café money, mirror)"],
  S7050: ["cash count short or over"], S7200: ["exchange difference on USD settlements and commissions"],
};
const DEVICE_LABEL: Record<string, string> = { cash: "the desk cash box", nabil_pos: "Sulimha Nabil POS", hbl_pos: "Sulimha HBL POS", nabil_qr: "Sulimha Nabil QR", hbl_qr: "Sulimha HBL QR" };

// the postings a change touches: the entries with a line on the account (for the audit entry)
async function postingsOf(ex: Ex, code: string) {
  const [t] = await rows(ex, sql`SELECT count(*)::int AS lines, count(DISTINCT je.id)::int AS entries, min(je.entry_no) AS first, max(je.entry_no) AS last
    FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id WHERE je.book = ${B} AND jl.account_code = ${code}`);
  return { lines: num(t?.lines), entries: num(t?.entries), firstEntry: t?.first ?? null, lastEntry: t?.last ?? null };
}
function ruleRefusal(code: string, what: string): string | null {
  const r = RULE_USES[code];
  return r ? `${code} is used by Sulimha's posting rules (${r.join("; ")}): it cannot be ${what}, because the rules are fixed in the app and cannot be pointed at another account here. Rename it if only the name is wrong.` : null;
}

export async function chartList(ex: Ex) {
  const accs = await rows(ex, sql`SELECT a.code, a.name, a.type, a.normal_side, a.parent_code, a.is_header, a.is_postable, a.active, a.sort_order,
      COALESCE(t.lines, 0) AS lines, COALESCE(t.balance, 0) AS balance
    FROM accounts a LEFT JOIN (SELECT jl.account_code, count(*)::int AS lines, SUM(jl.debit - jl.credit) AS balance FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id
      WHERE je.book = ${B} GROUP BY jl.account_code) t ON t.account_code = a.code
    WHERE a.book = ${B} ORDER BY a.sort_order, a.code`);
  const reqs = await rows(ex, sql`SELECT * FROM account_change_requests WHERE book = ${B} ORDER BY id DESC LIMIT 200`);
  const [st] = await rows(ex, sql`SELECT chart_approved_by, chart_approved_at FROM ledger_settings WHERE book = ${B}`);
  const opening = new Map((await rows(ex, sql`SELECT account_code AS c, count(*)::int AS n FROM opening_balance_lines WHERE book = ${B} GROUP BY 1`)).map(r => [r.c, num(r.n)]));
  // LHC's records that name one of Sulimha's accounts as the one that paid LHC (migration 048); read only, for "where used"
  const lhcRefs = new Map<string, string[]>();
  for (const r of await rows(ex, sql`SELECT sulimha_account AS c, count(*)::int AS n FROM customer_receipts WHERE sulimha_account IS NOT NULL GROUP BY 1`)) lhcRefs.set(r.c, [...(lhcRefs.get(r.c) ?? []), `${r.n} LHC receipt(s) from Sulimha paid from it`]);
  for (const r of await rows(ex, sql`SELECT sulimha_account AS c, count(*)::int AS n FROM settlements WHERE sulimha_account IS NOT NULL GROUP BY 1`)) lhcRefs.set(r.c, [...(lhcRefs.get(r.c) ?? []), `${r.n} transfer(s) of café card money to LHC sent from it`]);
  const { MONEY_ACCOUNT, BANK_ACCOUNT } = await import("./sulimhaBooks"); // lazy: sulimhaBooks imports this file
  const refs = (code: string) => [
    ...Object.entries(MONEY_ACCOUNT).filter(([, c]) => c === code).map(([d]) => `device: ${DEVICE_LABEL[d] ?? d}`),
    ...Object.entries(BANK_ACCOUNT).filter(([k, c]) => c === code && k !== "cash").map(([k]) => `bank or payer: ${k === "third_party" ? "a third party's card" : k.toUpperCase()}`),
    ...(lhcRefs.get(code) ?? []),
  ];
  return {
    approvedBy: st?.chart_approved_by ?? null, approvedAt: st?.chart_approved_at ?? null,
    accounts: accs.map(a => ({ code: a.code, name: a.name, type: a.type, normalSide: a.normal_side, parentCode: a.parent_code, isHeader: !!a.is_header, active: !!a.active,
      lines: num(a.lines), balance: Math.round(num(a.balance) * 100) / 100,
      uses: { rules: RULE_USES[a.code] ?? [], openingLines: opening.get(a.code) ?? 0, entryLines: num(a.lines), references: refs(a.code) } })),
    requests: reqs.map(r => ({ id: r.id, accountCode: r.account_code, kind: r.kind, oldParent: r.old_parent, newParent: r.new_parent, reason: r.reason, status: r.status,
      requestedBy: r.requested_by, requestedAt: r.requested_at, decidedBy: r.decided_by, decidedAt: r.decided_at, decisionNote: r.decision_note })),
  };
}

async function group(ex: Ex, code: unknown, type: string) {
  const g = clean(code, 10);
  if (!g) throw new LedgerError(400, "Choose the group.");
  const [p] = await rows(ex, sql`SELECT code, type, is_header, active FROM accounts WHERE book = ${B} AND code = ${g}`);
  if (!p?.is_header || !p.active) throw new LedgerError(400, `${g} is not an active group of Sulimha's chart.`);
  if (p.type !== type) throw new LedgerError(400, `${g} is a group of ${p.type} accounts, not ${type}.`);
  return g;
}

export async function addAccount(tx: Ex, b: any, user: string, ip: string | null, log: AuditRow[]) {
  const code = String(b?.code ?? "").trim().toUpperCase(), name = clean(b?.name, 120), type = String(b?.type ?? ""), isHeader = b?.isHeader === true;
  if (!/^S\d{4}$/.test(code)) throw new LedgerError(400, "A Sulimha account code is S and 4 digits, e.g. S6450.");
  if (!name) throw new LedgerError(400, "Enter the account name.");
  if (!TYPES.includes(type)) throw new LedgerError(400, "Choose the type: asset, liability, equity, income or expense.");
  const [taken] = await rows(tx, sql`SELECT code FROM accounts WHERE code = ${code}`); // book: a code is unique across both books
  if (taken) throw new LedgerError(400, `${code} already exists.`);
  const parent = await group(tx, b?.parentCode, type);
  const side = b?.normalSide === "debit" || b?.normalSide === "credit" ? b.normalSide : SIDE[type];
  await tx.execute(sql`INSERT INTO accounts (code, book, name, type, normal_side, parent_code, is_header, is_postable, active, sort_order, created_by)
    VALUES (${code}, ${B}, ${name}, ${type}, ${side}, ${parent}, ${isHeader}, ${!isHeader}, true, ${Number(code.slice(1))}, ${user})`);
  log.push({ username: user, action: "sulimha account added", ref: `accounts#${code}`, detail: JSON.stringify({ old: null, new: { code, name, type, normalSide: side, parent, isHeader } }), ip });
  return account(tx, code);
}

// name at once; code and type only while the account is unused
export async function editAccount(tx: Ex, code: string, b: any, user: string, ip: string | null, log: AuditRow[]) {
  const a = await account(tx, code);
  const set: Record<string, unknown> = {};
  if (b?.name !== undefined) { const n = clean(b.name, 120); if (!n) throw new LedgerError(400, "Enter the account name."); if (n !== a.name) set.name = n; }
  if (b?.type !== undefined && b.type !== a.type) {
    if (used(a)) throw new LedgerError(400, `${code} has postings or an opening line: its type is fixed.`);
    if (!TYPES.includes(b.type)) throw new LedgerError(400, "Choose the type: asset, liability, equity, income or expense.");
    if (num(a.children)) throw new LedgerError(400, `${code} has accounts under it: move them first.`);
    set.type = b.type; set.normal_side = SIDE[b.type]; set.parent_code = await group(tx, b.parentCode ?? a.parent_code, b.type);
  }
  let newCode: string | null = null;
  if (b?.code !== undefined && String(b.code).toUpperCase() !== code) {
    newCode = String(b.code).trim().toUpperCase();
    if (used(a)) throw new LedgerError(400, `${code} has postings or an opening line: its code is fixed.`);
    if (num(a.children)) throw new LedgerError(400, `${code} has accounts under it: its code is fixed.`);
    if (!/^S\d{4}$/.test(newCode)) throw new LedgerError(400, "A Sulimha account code is S and 4 digits.");
    const [taken] = await rows(tx, sql`SELECT code FROM accounts WHERE code = ${newCode}`); // book: unique across both books
    if (taken) throw new LedgerError(400, `${newCode} already exists.`);
  }
  if (!Object.keys(set).length && !newCode) return a;
  const old = { code, name: a.name, type: a.type, parent: a.parent_code };
  if (set.name) await tx.execute(sql`UPDATE accounts SET name = ${set.name as string}, updated_by = ${user}, updated_at = now() WHERE book = ${B} AND code = ${code}`);
  if (set.type) await tx.execute(sql`UPDATE accounts SET type = ${set.type as string}, normal_side = ${set.normal_side as string}, parent_code = ${set.parent_code as string}, updated_by = ${user}, updated_at = now() WHERE book = ${B} AND code = ${code}`);
  if (newCode) await tx.execute(sql`UPDATE accounts SET code = ${newCode}, sort_order = ${Number(newCode.slice(1))}, updated_by = ${user}, updated_at = now() WHERE book = ${B} AND code = ${code}`);
  const now = await account(tx, newCode ?? code);
  log.push({ username: user, action: "sulimha account changed", ref: `accounts#${code}`, detail: JSON.stringify({ old, new: { code: now.code, name: now.name, type: now.type, parent: now.parent_code }, postings: await postingsOf(tx, now.code), usedByRules: RULE_USES[now.code] ?? [] }), ip });
  return now;
}

// an account never used is deleted for real; one ever used is never deleted (deactivate it instead)
export async function deleteAccount(tx: Ex, code: string, user: string, ip: string | null, log: AuditRow[]) {
  const a = await account(tx, code);
  if (used(a)) throw new LedgerError(400, `${code} has been used: it is never deleted. Deactivate it instead (at a zero balance, with the accountant's approval).`);
  if (num(a.children)) throw new LedgerError(400, `${code} has accounts under it.`);
  const [req] = await rows(tx, sql`SELECT id FROM account_change_requests WHERE book = ${B} AND account_code = ${code} LIMIT 1`);
  if (req) throw new LedgerError(400, `${code} has a change request on record: deactivate it instead.`);
  await tx.execute(sql`DELETE FROM accounts WHERE book = ${B} AND code = ${code}`);
  log.push({ username: user, action: "sulimha account deleted (never used)", ref: `accounts#${code}`, detail: JSON.stringify({ old: { code, name: a.name, type: a.type, parent: a.parent_code }, new: null }), ip });
  return { success: true };
}

async function deactivationProblem(ex: Ex, a: any): Promise<string | null> {
  if (!a.active) return `${a.code} is already inactive.`;
  if (Math.abs(num(a.balance)) > 0.004) return `${a.code} has a balance of Rs. ${num(a.balance).toFixed(2)}: it is deactivated only at zero.`;
  if (a.is_header) { const [k] = await rows(ex, sql`SELECT count(*)::int AS n FROM accounts WHERE book = ${B} AND parent_code = ${a.code} AND active`); if (num(k?.n)) return `${a.code} still has active accounts under it.`; }
  return null;
}

// a move to another group, or a deactivation: asked by one person, decided by the accountant (the admin when the accountant asked)
export async function requestChange(tx: Ex, code: string, b: any, user: string, ip: string | null, log: AuditRow[]) {
  const a = await account(tx, code);
  const kind = b?.kind === "move" ? "move" : b?.kind === "deactivate" ? "deactivate" : null;
  if (!kind) throw new LedgerError(400, "Choose the change: move to another group, or deactivate.");
  const reason = clean(b?.reason, 300);
  if (!reason) throw new LedgerError(400, "Give the reason.");
  const ruled = ruleRefusal(code, kind === "move" ? "moved to another group" : "deactivated");
  if (ruled) throw new LedgerError(400, ruled);
  let newParent: string | null = null;
  if (kind === "move") {
    newParent = await group(tx, b?.newParent, a.type);
    if (newParent === a.parent_code) throw new LedgerError(400, `${code} is already in ${newParent}.`);
    if (newParent === code) throw new LedgerError(400, "An account cannot be its own group.");
  } else { const why = await deactivationProblem(tx, a); if (why) throw new LedgerError(400, why); }
  const [pending] = await rows(tx, sql`SELECT id FROM account_change_requests WHERE book = ${B} AND account_code = ${code} AND status = 'pending'`);
  if (pending) throw new LedgerError(409, `${code} already has a change waiting for approval.`);
  const [r] = await rows(tx, sql`INSERT INTO account_change_requests (book, account_code, kind, old_parent, new_parent, reason, requested_by)
    VALUES (${B}, ${code}, ${kind}, ${a.parent_code}, ${newParent}, ${reason}, ${user}) RETURNING id`);
  log.push({ username: user, action: `sulimha account ${kind} asked`, ref: `account_change_requests#${r.id}`, detail: JSON.stringify({ code, old: { parent: a.parent_code, active: !!a.active }, new: kind === "move" ? { parent: newParent } : { active: false }, reason }), ip });
  return { id: r.id };
}

export async function decideChange(tx: Ex, id: number, b: any, user: string, role: string, ip: string | null, log: AuditRow[]) {
  const [r] = await rows(tx, sql`SELECT * FROM account_change_requests WHERE book = ${B} AND id = ${id} FOR UPDATE`);
  if (!r) throw new LedgerError(404, "Request not found.");
  if (r.status !== "pending") throw new LedgerError(400, "This request is already decided.");
  const approve = b?.approve === true, note = clean(b?.note, 300);
  if (r.requested_by === user) {
    if (approve || b?.cancel !== true) throw new LedgerError(403, "The person who asked cannot decide the change. They may cancel it.");
    await tx.execute(sql`UPDATE account_change_requests SET status = 'cancelled', decided_by = ${user + " (cancelled)"}, decided_at = now(), decision_note = ${note} WHERE book = ${B} AND id = ${id}`);
    log.push({ username: user, action: "sulimha account change cancelled", ref: `account_change_requests#${id}`, detail: JSON.stringify({ code: r.account_code, kind: r.kind }), ip });
    return { status: "cancelled" };
  }
  const [asker] = await rows(tx, sql`SELECT role FROM users WHERE username = ${r.requested_by}`);
  const deciderOk = role === "accountant" || (role === "admin" && asker?.role === "accountant");
  if (!deciderOk) throw new LedgerError(403, asker?.role === "accountant" ? "The admin decides a change the accountant asked for." : "The accountant decides a change to Sulimha's chart.");
  if (!approve && !note) throw new LedgerError(400, "Give the reason for refusing.");
  const a = await account(tx, r.account_code);
  if (approve) {
    const ruled = ruleRefusal(r.account_code, r.kind === "move" ? "moved to another group" : "deactivated");
    if (ruled) throw new LedgerError(400, ruled);
    if (r.kind === "move") { await group(tx, r.new_parent, a.type); await tx.execute(sql`UPDATE accounts SET parent_code = ${r.new_parent}, updated_by = ${user}, updated_at = now() WHERE book = ${B} AND code = ${r.account_code}`); }
    else { const why = await deactivationProblem(tx, a); if (why) throw new LedgerError(400, why); await tx.execute(sql`UPDATE accounts SET active = false, updated_by = ${user}, updated_at = now() WHERE book = ${B} AND code = ${r.account_code}`); }
  }
  await tx.execute(sql`UPDATE account_change_requests SET status = ${approve ? "approved" : "rejected"}, decided_by = ${user}, decided_at = now(), decision_note = ${note} WHERE book = ${B} AND id = ${id}`);
  log.push({ username: user, action: `sulimha account ${r.kind} ${approve ? "approved" : "refused"}`, ref: `account_change_requests#${id}`,
    detail: JSON.stringify({ code: r.account_code, old: { parent: r.old_parent, active: !!a.active }, new: approve ? (r.kind === "move" ? { parent: r.new_parent } : { active: false }) : null, asker: r.requested_by, note, postings: await postingsOf(tx, r.account_code) }), ip });
  return { status: approve ? "approved" : "rejected" };
}

// the accountant (or the admin) approves the chart: Sulimha's posting waits for it
export async function approveChart(tx: Ex, user: string, role: string, ip: string | null, log: AuditRow[]) {
  // owner, 2026-12-07: the admin may approve it while the accountant is unavailable; who and when are recorded either way
  if (!["accountant", "admin"].includes(role)) throw new LedgerError(403, "The accountant or the admin approves Sulimha's chart.");
  const [st] = await rows(tx, sql`SELECT chart_approved_by FROM ledger_settings WHERE book = ${B}`);
  if (st?.chart_approved_by) throw new LedgerError(400, `Sulimha's chart was approved by ${st.chart_approved_by} already.`);
  await tx.execute(sql`UPDATE ledger_settings SET chart_approved_by = ${user}, chart_approved_at = now(), updated_by = ${user}, updated_at = now() WHERE book = ${B}`);
  log.push({ username: user, action: "sulimha chart approved", ref: "ledger_settings#sulimha", detail: JSON.stringify({ old: null, new: { approvedBy: user } }), ip });
  return chartList(tx);
}

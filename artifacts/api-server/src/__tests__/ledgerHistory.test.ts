// Build 5 / B5 Part C (migration 059; procedure 6 ख, 6 ट): history and a TRUNCATE guard on the ledger tables Sulimha's book
// shares with LHC's (accounts, opening_balance_lines, ledger_settings). History only: every update and delete still works and
// answers as before; row_history keeps the old row, and the user where the route runs in a txAs transaction.
// Every migration runs first (as on the server), then 059 a second time (idempotent).
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import type { AddressInfo } from "node:net";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});

import { usersTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";
import { mig } from "./b4Fixtures";

let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
// Build 14 addendum 1: the guarded tables that are not tax records, from the one list (docs/ird/non-tax-tables.json)
const NON_TAX = (JSON.parse(readFileSync(fileURLToPath(new URL("../../../../docs/ird/non-tax-tables.json", import.meta.url)), "utf8")).tables as { table: string }[]).map(t => `'${t.table}'`).join(", ");
const hist = (t: string, key: string) => q(`SELECT operation, old_row, new_row, changed_by FROM row_history WHERE table_name = '${t}' AND row_key = '${key}' ORDER BY id`);
async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
const LEDGER = ["accounts", "ledger_settings", "opening_balance_lines"];

beforeAll(async () => {
  ctx = await freshDb();
  const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
  for (const f of readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f)).sort()) await ctx.client.exec(mig(f));
  await ctx.client.exec(mig("059_ledger_history.sql")); // idempotent
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const [username, role] of [["admin", "admin"], ["acct", "accountant"]]) {
    const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
    tokens[username] = signToken({ id: u.id, username, role, tokenVersion: 0 });
  }
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 300000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); }, 120000);

describe("migration 059", () => {
  it("adds history and the TRUNCATE guard to the three ledger tables: 30 tables with history, 33 guards", async () => {
    // the pack's tables: the guarded tables that are not tax records (access_bundle_actions 062, activity_log 063, roles 066) are left out
    const h = await q(`SELECT DISTINCT c.relname AS t FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid WHERE g.tgfoid = 'row_history_write'::regproc AND c.relname NOT IN (${NON_TAX}) ORDER BY 1`);
    expect(h).toHaveLength(30); // Build 17: + sulimha_paper_invoices (069), + the four tables of 070; + purchase_bill_corrections (076); + order_discounts (079); + payment_method_changes (086)
    expect(h.map(r => r.t)).toEqual(expect.arrayContaining(LEDGER));
    expect((await q(`SELECT count(*)::int AS n FROM pg_trigger WHERE tgfoid = 'no_truncate'::regproc AND tgrelid::regclass::text NOT IN (${NON_TAX})`))[0].n).toBe(33);
    // the owner's check in 059's header and demo-setup.md
    expect((await q(`SELECT count(*)::int AS n FROM pg_trigger WHERE tgrelid IN ('accounts'::regclass, 'opening_balance_lines'::regclass, 'ledger_settings'::regclass) AND (tgname LIKE '%_row_history' OR tgname LIKE '%_no_truncate')`))[0].n).toBe(6);
    // the key column passed to the trigger: accounts by code, the others by id
    const args = await q(`SELECT c.relname AS t, encode(g.tgargs, 'escape') AS a FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid WHERE g.tgname IN ('accounts_row_history', 'ledger_settings_row_history', 'opening_balance_lines_row_history') ORDER BY 1`);
    expect(args.map(r => [r.t, r.a.replace(/\\000$/, "")])).toEqual([["accounts", "code"], ["ledger_settings", "id"], ["opening_balance_lines", "id"]]);
  });
  it("TRUNCATE is refused on each; nothing else is blocked", async () => {
    for (const t of LEDGER) await expect(ctx.client.query(`TRUNCATE ${t} CASCADE`), t).rejects.toThrow(/TRUNCATE is refused/);
  });
});

describe("accounts: Sulimha's chart edit and delete keep the old row and the user", () => {
  it("add, rename, delete through the API: same answers; an UPDATE and a DELETE line, both by the admin", async () => {
    const [g] = await q(`SELECT code FROM accounts WHERE book = 'sulimha' AND is_header AND active AND type = 'expense' ORDER BY code LIMIT 1`);
    const add = await api("admin", "POST", "/hotel/books/accounts", { code: "S6991", name: "Test expense", type: "expense", parentCode: g.code });
    expect(add.status).toBe(201);
    const before = (await q(`SELECT to_jsonb(a) AS j FROM accounts a WHERE code = 'S6991'`))[0].j;
    const ren = await api("admin", "PATCH", "/hotel/books/accounts/S6991", { name: "Test expense renamed" });
    expect(ren.status).toBe(200);
    expect(ren.body.name).toBe("Test expense renamed");
    const renamed = (await q(`SELECT to_jsonb(a) AS j FROM accounts a WHERE code = 'S6991'`))[0].j;
    expect((await api("admin", "DELETE", "/hotel/books/accounts/S6991")).body).toEqual({ success: true });
    const [u, d] = await hist("accounts", "S6991");
    expect(u).toMatchObject({ operation: "UPDATE", old_row: before, changed_by: "admin" });
    expect(u.new_row.name).toBe("Test expense renamed");
    expect(d).toEqual({ operation: "DELETE", old_row: renamed, new_row: null, changed_by: "admin" });
  });
  it("LHC's account edit (no transaction) still works; the history keeps the old row, the user is in updated_by", async () => {
    const r = await api("admin", "PATCH", "/gl/accounts/7100", { name: "Other expenses (edited)" });
    expect(r.status).toBe(200);
    const [u] = await hist("accounts", "7100");
    expect(u.operation).toBe("UPDATE");
    expect(u.old_row.name).toBe("Other expenses");
    expect(u.new_row.name).toBe("Other expenses (edited)");
  });
});

describe("opening_balance_lines", () => {
  it("Sulimha: a line added and removed through the API; the DELETE keeps the old line and the user", async () => {
    const [a] = await q(`SELECT code FROM accounts WHERE book = 'sulimha' AND is_postable AND active AND type = 'asset' ORDER BY code LIMIT 1`);
    const add = await api("acct", "POST", "/hotel/books/opening/lines", { accountCode: a.code, debit: 1234.5, memo: "cash counted" });
    expect(add.status).toBe(201);
    const line = add.body.lines.find((l: any) => l.memo === "cash counted" || l.accountCode === a.code);
    const [row] = await q(`SELECT id, to_jsonb(o) AS j FROM opening_balance_lines o WHERE book = 'sulimha' AND account_code = '${a.code}'`);
    expect(line).toBeTruthy();
    expect((await api("acct", "DELETE", `/hotel/books/opening/lines/${row.id}`)).status).toBe(200);
    expect(await hist("opening_balance_lines", String(row.id))).toEqual([{ operation: "DELETE", old_row: row.j, new_row: null, changed_by: "acct" }]);
  });
  it("LHC: a typed line changed and removed through the API: same answers; UPDATE and DELETE lines with the old values", async () => {
    await ctx.client.exec(`UPDATE ledger_settings SET start_date = '2026-12-16' WHERE book = 'lhc'`);
    const add = await api("admin", "POST", "/gl/opening/lines", { accountCode: "1100", debit: 5000, credit: 0, memo: "Float" });
    expect(add.status).toBe(201);
    const [row] = await q(`SELECT id, to_jsonb(o) AS j FROM opening_balance_lines o WHERE book = 'lhc' AND memo = 'Float'`);
    expect((await api("admin", "PATCH", `/gl/opening/lines/${row.id}`, { accountCode: "1100", debit: 5500, credit: 0, memo: "Float" })).status).toBe(200);
    const [changed] = await q(`SELECT to_jsonb(o) AS j FROM opening_balance_lines o WHERE id = ${row.id}`);
    expect((await api("admin", "DELETE", `/gl/opening/lines/${row.id}`)).status).toBe(200);
    const [u, d] = await hist("opening_balance_lines", String(row.id));
    expect(u).toMatchObject({ operation: "UPDATE", old_row: row.j });
    expect(Number(u.new_row.debit)).toBe(5500);
    expect(d).toMatchObject({ operation: "DELETE", old_row: changed.j, new_row: null });
  });
});

describe("ledger_settings: LHC's confirm and reopen keep the old row and the user", () => {
  it("confirm then reopen answer as before; two UPDATE lines by the admin, the first with the draft status", async () => {
    await api("admin", "POST", "/gl/opening/lines", { accountCode: "1100", debit: 5000, credit: 0, memo: "Float counted 15 Dec" });
    const [lhc] = await q(`SELECT id::text AS id, to_jsonb(s) AS j FROM ledger_settings s WHERE book = 'lhc'`);
    const ok = await api("admin", "POST", "/gl/opening/confirm");
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe("confirmed");
    const re = await api("admin", "POST", "/gl/opening/reopen", { reason: "typed the float wrong" });
    expect(re.status).toBe(200);
    expect(re.body.status).toBe("draft");
    const h = await hist("ledger_settings", lhc.id);
    expect(h.length).toBeGreaterThanOrEqual(2);
    expect(h[0]).toMatchObject({ operation: "UPDATE", old_row: lhc.j, changed_by: "admin" });
    expect(h[0].old_row.opening_status).toBe("draft");
    expect(h[0].new_row.opening_status).toBe("confirmed");
    expect(h.at(-1)).toMatchObject({ operation: "UPDATE", changed_by: "admin" });
    expect(h.at(-1).new_row.opening_status).toBe("draft");
  });
  it("a delete (no route does one) is kept with the user of the transaction; the row is put back from its history", async () => {
    const [r] = await q(`SELECT id::text AS id, to_jsonb(s) AS j FROM ledger_settings s WHERE book = 'sulimha'`);
    await ctx.client.exec(`BEGIN; SELECT set_config('app.user', 'tester', true); DELETE FROM ledger_settings WHERE book = 'sulimha'; COMMIT;`);
    expect((await hist("ledger_settings", r.id)).at(-1)).toEqual({ operation: "DELETE", old_row: r.j, new_row: null, changed_by: "tester" });
    await ctx.client.exec(`INSERT INTO ledger_settings SELECT (jsonb_populate_record(NULL::ledger_settings, old_row)).* FROM row_history WHERE table_name = 'ledger_settings' AND operation = 'DELETE' AND row_key = '${r.id}'`);
    expect((await q(`SELECT to_jsonb(s) AS j FROM ledger_settings s WHERE book = 'sulimha'`))[0].j).toEqual(r.j);
  });
});

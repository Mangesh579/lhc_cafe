// App scan fixes (2026-12-06), on PGlite with the real routes:
//   punches: a double tap no longer saves two "in" punches; "out" needs an "in"; an "in" left open yesterday does not block today
//   punch list: from / to are Nepal days (the server runs on UTC)
//   loyalty: a member needs an email (the owner's rule; the form asked for it, the API did not)
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import type { AddressInfo } from "node:net";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});

import { usersTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";
import { punchProblem } from "../lib/punchRules";

let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
const ids: Record<string, number> = {};
async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
async function sign(who: string) {
  const { signToken } = await import("../lib/auth");
  const [u] = await ctx.db.select().from(usersTable).where((await import("drizzle-orm")).eq(usersTable.username, who));
  tokens[who] = signToken({ id: u.id, username: who, role: u.role, tokenVersion: 0 });
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-06T03:00:00Z")); // 08:45 Nepal time
  ctx = await freshDb();
  holder.db = ctx.db;
  for (const [username, role] of [["admin", "admin"], ["staff", "staff"], ["staff2", "staff"], ["sup", "supervisor"]]) {
    const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
    ids[username] = u.id;
    await sign(username);
  }
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("punch rules", () => {
  it("a punch must change the state", () => {
    expect(punchProblem("in", null, "2026-12-06")).toBeNull();
    expect(punchProblem("in", { punchType: "in", day: "2026-12-06" }, "2026-12-06")).toMatch(/already punched in/);
    expect(punchProblem("in", { punchType: "in", day: "2026-12-05" }, "2026-12-06")).toBeNull(); // forgot to punch out yesterday
    expect(punchProblem("in", { punchType: "out", day: "2026-12-06" }, "2026-12-06")).toBeNull();
    expect(punchProblem("out", null, "2026-12-06")).toMatch(/not punched in/);
    expect(punchProblem("out", { punchType: "out", day: "2026-12-06" }, "2026-12-06")).toMatch(/not punched in/);
    expect(punchProblem("out", { punchType: "in", day: "2026-12-05" }, "2026-12-06")).toBeNull(); // a night shift
  });
});

describe("POST /staff/punch", () => {
  it("out before in is refused; in; a second in (a double tap, at once) is refused; out; in again", async () => {
    expect((await api("staff", "POST", "/staff/punch", { punchType: "out" })).status).toBe(409);
    const [a, b] = await Promise.all([api("staff", "POST", "/staff/punch", { punchType: "in" }), api("staff", "POST", "/staff/punch", { punchType: "in" })]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect([a.body, b.body].find(x => x?.error)?.error).toMatch(/already punched in/);
    expect((await api("staff", "POST", "/staff/punch", { punchType: "out" })).status).toBe(201);
    expect((await api("staff", "POST", "/staff/punch", { punchType: "out" })).status).toBe(409);
    expect((await api("staff", "POST", "/staff/punch", { punchType: "in" })).status).toBe(201);
    const rows = (await ctx.client.query(`SELECT punch_type FROM attendance_punches WHERE user_id = ${ids.staff} ORDER BY id`)) as any;
    expect(rows.rows.map((r: any) => r.punch_type)).toEqual(["in", "out", "in"]);
  });
  it("each person has their own state", async () => {
    expect((await api("staff2", "POST", "/staff/punch", { punchType: "in" })).status).toBe(201);
  });
});

describe("GET /staff/punches: from / to are Nepal days", () => {
  it("a punch at 00:10 Nepal time on 6 Dec (18:25 UTC on 5 Dec) is on 6 Dec, not 5 Dec", async () => {
    await ctx.client.exec(`INSERT INTO attendance_punches (user_id, punch_type, punched_at) VALUES (${ids.staff2}, 'out', '2026-12-05T18:25:00Z')`);
    const on6 = (await api("sup", "GET", `/staff/punches?userId=${ids.staff2}&from=2026-12-06&to=2026-12-06`)).body;
    const on5 = (await api("sup", "GET", `/staff/punches?userId=${ids.staff2}&from=2026-12-05&to=2026-12-05`)).body;
    expect(on6.some((p: any) => p.punchedAt.startsWith("2026-12-05T18:25"))).toBe(true);
    expect(on5.some((p: any) => p.punchedAt.startsWith("2026-12-05T18:25"))).toBe(false);
  });
});

describe("a loyalty member needs an email", () => {
  it("adding a member without an email, or with a broken one, is refused; with an email it is added", async () => {
    expect((await api("staff", "POST", "/loyalty/customers", { name: "No Email", phone: "9800000001" })).body.error).toMatch(/needs an email/);
    expect((await api("staff", "POST", "/loyalty/customers", { name: "Bad Email", phone: "9800000001", email: "not-an-email" })).body.error).toMatch(/needs an email/);
    const ok = await api("staff", "POST", "/loyalty/customers", { name: "With Email", phone: "9800000001", email: "member@example.com" });
    expect(ok.status).toBe(201);
    expect((await api("sup", "PATCH", `/loyalty/customers/${ok.body.id}`, { email: "" })).body.error).toMatch(/needs an email/);
    expect((await api("sup", "PATCH", `/loyalty/customers/${ok.body.id}`, { name: "With Email Renamed" })).status).toBe(200); // no email sent: unchanged
  });
});

describe("opening balances filled after the ledger start are flagged", () => {
  it("no warning when filled before the start or with nothing recorded since; a warning when sales from the start are inside", async () => {
    const { lateFillWarning } = await import("../lib/openingBalances");
    const sys = (at: string) => [{ source: "system", updatedAt: new Date(at) }];
    expect(await lateFillWarning(ctx.db, "2026-12-16", sys("2026-12-15T10:00:00Z"))).toBeNull(); // filled the day before
    expect(await lateFillWarning(ctx.db, "2026-12-16", [{ source: "typed", updatedAt: new Date("2026-12-20T10:00:00Z") }])).toBeNull(); // typed lines only
    expect(await lateFillWarning(ctx.db, "2026-12-16", sys("2026-12-20T10:00:00Z"))).toBeNull(); // nothing recorded since the start
    await ctx.client.exec(`INSERT INTO orders (total_amount, payment_status, order_status, created_at, paid_at) VALUES (500, 'paid', 'completed', '2026-12-16T04:00:00Z', '2026-12-16 04:00:00')`);
    const w = await lateFillWarning(ctx.db, "2026-12-16", sys("2026-12-20T10:00:00Z"));
    expect(w).toMatch(/Filled on 2026-12-20, after 1 sale/);
    expect(await lateFillWarning(ctx.db, "2026-12-16", sys("2026-12-16T03:00:00Z"))).toBeNull(); // filled on the start day before that sale
    // an opening bill dated before the start, typed after it, is part of the opening: not a reason to warn
    await ctx.client.exec(`DELETE FROM orders`);
    await ctx.client.exec(`INSERT INTO purchase_bills (pj_number, kind, supplier_id, supplier_pan, supplier_name, bill_number, bill_number_key, bill_date, terms, due_date, subtotal, total, status, created_by, created_at) VALUES ('OB-1', 'opening', 1, '601234567', 'Dairy', 'HD-1', 'hd1', '2026-12-10', 'credit', '2026-12-25', 4400, 4400, 'active', 'acct', '2026-12-18T05:00:00Z')`);
    expect(await lateFillWarning(ctx.db, "2026-12-16", sys("2026-12-20T10:00:00Z"))).toBeNull();
    await ctx.client.exec(`INSERT INTO orders (total_amount, payment_status, order_status, created_at, paid_at) VALUES (500, 'paid', 'completed', '2026-12-16T04:00:00Z', '2026-12-16 04:00:00')`);
  });
  // Rehearsal 1 (2026-12-07): the warning was shown but the admin could still confirm, counting the sales twice
  it("a late fill cannot be confirmed; once its lines are typed instead, it can", async () => {
    await ctx.client.exec(`INSERT INTO ledger_settings (id, start_date) VALUES (1, '2026-12-16') ON CONFLICT (id) DO UPDATE SET start_date = EXCLUDED.start_date, opening_status = 'draft', opening_entry_id = NULL`);
    await ctx.client.exec(`INSERT INTO accounts (code, name, type, normal_side, is_postable) VALUES ('1100', 'Cash on Hand', 'asset', 'debit', true), ('3050', 'Opening balance equity', 'equity', 'credit', true) ON CONFLICT (code) DO NOTHING`);
    await ctx.client.exec(`DELETE FROM opening_balance_lines`);
    await ctx.client.exec(`INSERT INTO opening_balance_lines (account_code, debit, credit, source, memo, updated_by, updated_at) VALUES ('1100', 6610, 0, 'system', 'Drawer counted at the close of 2026-12-19', 'acct', '2026-12-20T10:00:00Z')`);
    const refused = await api("admin", "POST", "/gl/opening/confirm");
    expect(refused.status).toBe(400);
    expect(refused.body.error).toMatch(/^Not confirmed\. Filled on 2026-12-20, after 1 sale.*Remove the lines filled from the app/);
    expect((await ctx.client.query(`SELECT opening_status FROM ledger_settings`)).rows[0]).toMatchObject({ opening_status: "draft" });
    await ctx.client.exec(`DELETE FROM opening_balance_lines WHERE source = 'system'`);
    await ctx.client.exec(`INSERT INTO opening_balance_lines (account_code, debit, credit, source, memo, updated_by, updated_at) VALUES ('1100', 5000, 0, 'typed', 'Float counted 15 Dec', 'acct', '2026-12-20T10:05:00Z')`);
    const ok = await api("admin", "POST", "/gl/opening/confirm");
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe("confirmed");
  });
});

// F5 (rehearsal 1): "Electricity and water" was accepted as free text and then blocked the day's posting
describe("an expense category must be on the list", () => {
  it("an unknown category is refused; a listed one, or one the accountant mapped, is accepted; a changed category is checked too", async () => {
    const e = (category: string) => ({ expenseDate: "2026-12-06", type: "indirect", category, amount: 10, paymentMethod: "cheque", bankAccount: "hbl", billNumber: "NEA-1", billType: "pan", supplierPan: "500012345" });
    await ctx.client.exec(`UPDATE ledger_settings SET opening_status = 'draft', opening_entry_id = NULL`); // an earlier test confirmed an opening
    const bad = await api("admin", "POST", "/expenses", e("Electricity and water"));
    expect(bad.status).toBe(400);
    expect(bad.body.error).toMatch(/"Electricity and water" is not an expense category\. Choose one from the list, or ask the accountant to add it/);
    const ok = await api("admin", "POST", "/expenses", e("Electricity"));
    expect(ok.status).toBe(201);
    expect((await api("admin", "PATCH", `/expenses/${ok.body.id}`, { category: "Electric bill" })).body.error).toMatch(/not an expense category/);
    await ctx.client.exec(`INSERT INTO expense_account_map (category, account_code, updated_by) VALUES ('Electricity and water', '6200', 'acct') ON CONFLICT DO NOTHING`);
    expect((await api("admin", "POST", "/expenses", e("Electricity and water"))).status).toBe(201);
    expect((await api("admin", "PATCH", `/expenses/${ok.body.id}`, { category: "Electricity and water" })).status).toBe(200);
  });
});

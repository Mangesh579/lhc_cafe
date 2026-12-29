// Hotel H2b slice 2 (owner, 2026-12-07): Sulimha Durbar's books on the real routes (PGlite + migrations 019, 032-034, 044-047).
// The book starts on 2027-01-11 (four days before the end of Poush 2083, which the BS converter ends on 2027-01-14: 1 Magh
// 2083 = 2027-01-15), so the month-end accrual and its reversal on 1 Magh both happen; the opening is as at 2027-01-10. One week of hotel documents, posted day by day; every day's checks agree;
// the figures are worked out by hand below. LHC's book is never touched, and Sulimha's statements read the sulimha book only.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});

import { usersTable, cafeTablesTable, hotelChannelsTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

const mig = (f: string) => readFileSync(fileURLToPath(new URL(`../../../../db/migrations/${f}`, import.meta.url)), "utf8");
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
const ids: Record<string, number> = {};
const room: Record<string, number> = {};
const ch: Record<string, number> = {};
const res: Record<string, number> = {};
const USERS = [["admin", "admin"], ["acct", "accountant"], ["rec", "reception"], ["sup", "supervisor"]];
const r2 = (n: number) => Math.round(n * 100) / 100;

async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  const type = r.headers.get("content-type") ?? "";
  return { status: r.status, body: type.includes("json") ? await r.json() : null as any };
}
const ok = async (who: string, method: string, path: string, body?: unknown) => { const r = await api(who, method, path, body); expect(r.status, `${method} ${path}: ${JSON.stringify(r.body)}`).toBeLessThan(300); return r.body; };
async function at(day: string, time = "03:00") {
  vi.setSystemTime(new Date(`${day}T${time}:00Z`));
  const { signToken } = await import("../lib/auth");
  for (const [username, role] of USERS) tokens[username] = signToken({ id: ids[username], username, role, tokenVersion: 0 });
}
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
const book = async (name: string, roomNo: string, channelId: number, arrival: string, departure: string, rate: number) => {
  const b = await ok("admin", "POST", "/hotel/reservations", { tableId: room[roomNo], guestName: `Guest ${name}`, arrival, departure, adults: 1, rate, channelId, bookingRef: `REF-${name}` });
  res[name] = b.id; return b.id as number;
};
const stayOf = async (id: number) => (await q(`SELECT stay_id FROM hotel_reservations WHERE id = ${id}`))[0].stay_id;
// the balance of a Sulimha account (debit positive), straight from the journal
const bal = async (code: string) => r2(Number((await q(`SELECT COALESCE(SUM(jl.debit - jl.credit), 0) AS n FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id WHERE je.book = 'sulimha' AND jl.account_code = '${code}'`))[0].n));

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  ctx = await freshDb();
  await ctx.client.exec(mig("019_hotel_guests.sql"));
  for (const [i, n] of ["101", "102", "103", "104", "105"].entries())
    [{ id: room[n] }] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 100 + i, name: n, token: `t${n}`, isRoom: true }).returning();
  for (const f of ["032_hotel_reservations.sql", "033_ird_pack.sql", "034_hotel_folio.sql", "044_hotel_platform_settlements.sql", "045_hotel_usd_numbers_bundles.sql", "046_ledger_books.sql", "047_sulimha_chart.sql"]) await ctx.client.exec(mig(f));
  holder.db = ctx.db;
  for (const [username, role] of USERS) [{ id: ids[username] }] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
  [{ id: ch.ota }] = await ctx.db.insert(hotelChannelsTable).values({ code: "ota_t", name: "OTA Test", kind: "ota", collectModel: "ota_collects", commissionPct: "15" }).returning();
  [{ id: ch.hc }] = await ctx.db.insert(hotelChannelsTable).values({ code: "ota_h", name: "Hotel-collect OTA", kind: "ota", collectModel: "hotel_collects", commissionPct: "12" }).returning();
  [{ id: ch.direct }] = await q("SELECT id FROM hotel_channels WHERE code = 'direct'");
  await ctx.client.exec(`INSERT INTO fx_rates (currency, day, sell, source) VALUES ('USD', '2027-01-09', 135.50, 'manual')`);
  await at("2027-01-09");
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 240000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("the chart: approval gate and editing", () => {
  it("Sulimha's chart is in its own book; the start date moves with Hotel > Settings while nothing is posted", async () => {
    const c = (await ok("acct", "GET", "/hotel/books/accounts"));
    expect(c.accounts.filter((a: any) => !a.isHeader)).toHaveLength(39);
    expect(c.accounts.every((a: any) => a.code.startsWith("S"))).toBe(true);
    expect(c.approvedBy).toBeNull();
    await ok("admin", "PATCH", "/hotel/settings", { sulimhaBooksStart: "2027-01-11", sulimhaGoLiveDate: "2027-01-11" });
    expect((await ok("acct", "GET", "/hotel/books/settings")).startDate).toBe("2027-01-11");
    expect((await api("rec", "GET", "/hotel/books/accounts")).status).toBe(403); // the front desk does not see the books
  });
  it("adding and renaming apply at once; a move and a deactivation wait for the accountant; nobody decides their own; every change is audited", async () => {
    await ok("admin", "POST", "/hotel/books/accounts", { code: "S6100", name: "Rent", type: "expense", parentCode: "S5999" });
    expect((await api("admin", "POST", "/hotel/books/accounts", { code: "6100", name: "x", type: "expense", parentCode: "S5999" })).body.error).toMatch(/S and 4 digits/);
    expect((await api("admin", "POST", "/hotel/books/accounts", { code: "S6110", name: "x", type: "expense", parentCode: "S1050" })).body.error).toMatch(/group of asset/);
    await ok("admin", "PATCH", "/hotel/books/accounts/S6100", { name: "Rent of the building" });
    await ok("admin", "PATCH", "/hotel/books/accounts/S6100", { code: "S6150" }); // unused: its code may still change
    const r = await ok("admin", "POST", "/hotel/books/accounts/S6150/requests", { kind: "deactivate", reason: "not needed" });
    expect((await api("admin", "POST", `/hotel/books/requests/${r.id}/decide`, { approve: true })).status).toBe(403); // the person who asked
    expect((await api("sup", "POST", `/hotel/books/requests/${r.id}/decide`, { approve: true })).status).toBe(403);
    await ok("acct", "POST", `/hotel/books/requests/${r.id}/decide`, { approve: true });
    expect((await ok("acct", "GET", "/hotel/books/accounts")).accounts.find((a: any) => a.code === "S6150").active).toBe(false);
    // the accountant asks, the admin decides
    const m = await ok("acct", "POST", "/hotel/books/accounts/S1600/requests", { kind: "move", newParent: "S1050", reason: "test" });
    await ok("admin", "POST", `/hotel/books/requests/${m.id}/decide`, { approve: false, note: "keep it under fixed assets" });
    const log = await q(`SELECT action, detail FROM audit_log WHERE action LIKE 'sulimha account%' ORDER BY id`);
    expect(log.map(l => l.action)).toEqual(["sulimha account added", "sulimha account changed", "sulimha account changed", "sulimha account deactivate asked", "sulimha account deactivate approved", "sulimha account move asked", "sulimha account move refused"]);
    expect(JSON.parse(log[1].detail)).toMatchObject({ old: { name: "Rent" }, new: { name: "Rent of the building" } });
    // LHC's accounts are not Sulimha's to edit
    expect((await api("admin", "PATCH", "/hotel/books/accounts/1100", { name: "x" })).status).toBe(404);
  });
  it("nothing posts before the accountant approves the chart", async () => {
    await at("2027-01-12");
    const d = await ok("acct", "GET", "/hotel/books/days/2027-01-11");
    expect(d.blockers.join(" ")).toMatch(/not approved Sulimha's chart/);
    expect((await api("acct", "POST", "/hotel/books/opening/confirm", {})).body.error).toMatch(/approves Sulimha's chart of accounts first/);
    expect((await api("rec", "POST", "/hotel/books/chart/approve", {})).status).toBe(403);
    await ok("acct", "POST", "/hotel/books/chart/approve", {});
    expect((await api("acct", "POST", "/hotel/books/chart/approve", {})).body.error).toMatch(/approved by acct already/);
  });
});

describe("a week of Sulimha's documents", () => {
  it("before the start: a deposit (it goes into the opening balances)", async () => {
    await at("2027-01-09");
    await book("G0", "101", ch.direct, "2027-01-12", "2027-01-13", 3000);
    await ok("rec", "POST", `/hotel/reservations/${res.G0}/payments`, { kind: "deposit", mode: "cash", amount: 2000 });
    await book("A", "102", ch.ota, "2027-01-11", "2027-01-14", 5000);
    await book("G1", "103", ch.direct, "2027-01-20", "2027-01-21", 4000);
    await book("H", "104", ch.hc, "2027-01-14", "2027-01-15", 5000);
    await book("K", "105", ch.direct, "2027-01-25", "2027-01-26", 2000);
  });
  it("the opening as at 2027-01-10: filled from the hotel's records, the cash typed in, confirmed", async () => {
    await at("2027-01-10");
    const o = await ok("acct", "POST", "/hotel/books/opening/fill", {});
    expect(o.lines.map((l: any) => [l.accountCode, l.debit, l.credit])).toEqual([["S2360", 0, 2000]]);
    await ok("acct", "POST", "/hotel/books/opening/lines", { accountCode: "S1100", debit: 2000, memo: "cash box counted" });
    expect((await api("rec", "POST", "/hotel/books/opening/confirm", {})).status).toBe(403);
    const c = await ok("acct", "POST", "/hotel/books/opening/confirm", {});
    expect([c.status, c.balancer, c.entryNo]).toEqual(["confirmed", 0, "S-OP-2083/84-00001"]);
  });
  it("11-17 January: stays, money, a USD payout, commission, a device settlement, a cash count, a kept deposit, a credit note, a void", async () => {
    await at("2027-01-11"); await ok("rec", "POST", `/hotel/reservations/${res.A}/check-in`, { idType: "citizenship", idNo: "CZ-1" });
    await at("2027-01-12");
    await ok("rec", "POST", `/hotel/reservations/${res.G0}/check-in`, { idType: "citizenship", idNo: "CZ-1" });
    const inv = await ok("rec", "POST", `/hotel/reservations/${res.G0}/invoice`, {}); ids.invG0 = inv.id;
    await ok("rec", "POST", `/hotel/reservations/${res.G0}/payments`, { kind: "payment", mode: "cash", amount: 1000 });
    await ok("rec", "POST", `/hotel/reservations/${res.G1}/payments`, { kind: "deposit", mode: "nabil_pos", amount: 4000 });
    await at("2027-01-13"); await ok("rec", "POST", `/stays/${await stayOf(res.G0)}/close`, {});
    await at("2027-01-14");
    await ok("rec", "POST", `/hotel/reservations/${res.A}/invoice`, {});
    // owner, 2026-12-08: the invoice records the OTA's share (15,000) itself
    await ok("rec", "POST", `/stays/${await stayOf(res.A)}/close`, {});
    await ok("rec", "POST", `/hotel/reservations/${res.H}/check-in`, { idType: "citizenship", idNo: "CZ-1" });
    await at("2027-01-15");
    await ok("rec", "POST", `/hotel/reservations/${res.H}/invoice`, {});
    await ok("rec", "POST", `/hotel/reservations/${res.H}/payments`, { kind: "payment", mode: "cash", amount: 5000 });
    await ok("rec", "POST", `/stays/${await stayOf(res.H)}/close`, {}); // the hotel collected: commission 12% of 5000 billed
    // the OTA pays net, in US dollars: 15000 less 15% = 12750; US$ 94.30 x 135.50 = 12777.65 (a gain of 27.65)
    await ok("acct", "POST", "/hotel/platform-settlements", { channelId: ch.ota, receivedAs: "net", bank: "nabil", currency: "USD", usdAmount: 94.3, lines: [{ reservationId: res.A, bookingAmount: 15000 }] });
    const ds = await ok("rec", "POST", "/hotel/device-settlements", { device: "nabil_pos", salesDay: "2027-01-12", fee: 110, bank: "nabil", receivedDay: "2027-01-15" });
    expect(ds).toMatchObject({ gross: 4000, fee: 110, netReceived: 3890 }); ids.ds = ds.id;
    const cc0 = await api("rec", "POST", "/hotel/cash-counts", { day: "2027-01-15", counted: 7980 });
    expect(cc0.body.error).toMatch(/Rs. 20.00 short: add a note/); // expected 2000 opening + 1000 + 5000 = 8000
    await ok("rec", "POST", "/hotel/cash-counts", { day: "2027-01-15", counted: 7980, note: "a 20 note missing" });
    await at("2027-01-16");
    const k = (await ok("acct", "GET", "/hotel/commissions?status=open")).lines.find((l: any) => l.reservationId === res.H);
    expect(k.amount).toBe(600);
    await ok("acct", "POST", `/hotel/commissions/${k.id}/pay`, { bank: "nabil", currency: "USD", usdAmount: 4.5 }); // 609.75: a loss of 9.75
    await ok("rec", "POST", `/hotel/reservations/${res.K}/payments`, { kind: "deposit", mode: "cash", amount: 1000 });
    // R2 (rehearsal 1D): a deposit typed wrong today, voided tomorrow before today is posted, never reaches the books
    ids.wrong = (await ok("rec", "POST", `/hotel/reservations/${res.G1}/payments`, { kind: "deposit", mode: "cash", amount: 9999 })).id;
    await ok("rec", "POST", `/hotel/reservations/${res.K}/cancel`, { reason: "guest cancelled" });
    await at("2027-01-17");
    await ok("admin", "POST", `/hotel/payments/${ids.wrong}/void`, { reason: "typed 9,999 by mistake" });
    const exp16 = (await ok("rec", "GET", "/hotel/cash-counts?day=2027-01-16")).expected;
    await ok("rec", "POST", "/hotel/cash-counts", { day: "2027-01-16", counted: exp16 }); // the box as counted: no 9,999 in it
    await ok("sup", "POST", `/hotel/reservations/${res.K}/forfeit`, { amount: 1000, reason: "late cancellation" });
    const invLine = (await ok("acct", "GET", `/hotel/invoices/${ids.invG0}`)).lines[0];
    await ok("acct", "POST", `/hotel/invoices/${ids.invG0}/credit-notes`, { lines: [{ lineId: invLine.id, amount: 1000 }], reason: "noisy room" });
    expect((await api("rec", "POST", `/hotel/device-settlements/${ids.ds}/void`, { reason: "x" })).status).toBe(403);
    await ok("acct", "POST", `/hotel/device-settlements/${ids.ds}/void`, { reason: "the bank returned it" });
  });
  it("each day posts in order; every check agrees at the end of every day", async () => {
    await at("2027-01-18");
    expect((await api("acct", "POST", "/hotel/books/days/2027-01-12/post", {})).body.error).toMatch(/post 2027-01-11 first/);
    for (const day of ["2027-01-11", "2027-01-12", "2027-01-13", "2027-01-14", "2027-01-15", "2027-01-16", "2027-01-17"]) {
      const p = await ok("acct", "POST", `/hotel/books/days/${day}/post`, {});
      const bad = p.checks.filter((c: any) => !c.agrees);
      expect(bad, `${day}: ${JSON.stringify(bad)}`).toEqual([]);
    }
    expect((await api("acct", "POST", "/hotel/books/days/2027-01-17/post", {})).body.error).toMatch(/already posted/);
    expect(await q(`SELECT count(*)::int AS n FROM journal_entries WHERE book = 'sulimha' AND source_type = 'hotel_payment' AND source_id = ${ids.wrong}`)).toEqual([{ n: 0 }]); // R2: never posted
    expect((await api("rec", "POST", "/hotel/books/days/2027-01-18/post", {})).status).toBe(403);
  });
  it("the month end: nights slept but not invoiced were accrued on 14 January (30 Poush) and reversed on 1 Magh", async () => {
    const acc = await q(`SELECT entry_date::text AS d, kind, (SELECT SUM(debit) FROM journal_lines WHERE entry_id = e.id) AS n FROM journal_entries e WHERE book = 'sulimha' AND (source_type = 'hotel_accrual' OR narration LIKE 'Reversal of%accru%' OR reverses_entry_id IN (SELECT id FROM journal_entries WHERE source_type = 'hotel_accrual')) ORDER BY id`);
    // on 14 January: A's nights (11-13) are invoiced that day, H's night of the 14th is slept and invoiced on the 15th
    expect(acc.map(a => [a.d, a.kind, Number(a.n)])).toEqual([["2027-01-14", "post", 5000], ["2027-01-15", "reverse", 5000]]);
    expect(await bal("S1320")).toBe(0);
  });
  it("the balances, worked out by hand", async () => {
    expect(await bal("S1100")).toBe(8980);      // 2000 opening + 1000 + 5000 - 20 short + 1000 K's deposit
    expect(await bal("S1200")).toBe(12167.9);   // 12777.65 payout - 609.75 commission paid (the device's 3890 voided)
    expect(await bal("S1250")).toBe(4000);      // G1's card deposit: its settlement was voided
    expect(await bal("S1300")).toBe(0);         // every guest's invoice paid or applied
    expect(await bal("S1310")).toBe(0);         // the OTA paid A's 15000
    expect(await bal("S2150")).toBe(0);         // H's commission billed and paid
    expect(await bal("S2360")).toBe(-5000);     // held: G0 1000 (after its credit note) + G1 4000
    expect([await bal("S4000"), await bal("S4150"), await bal("S4900")]).toEqual([-23000, -1000, 1000]); // 3000 + 15000 + 5000; kept; credit note
    expect([await bal("S6900"), await bal("S7000"), await bal("S7050"), await bal("S7200")]).toEqual([2850, 0, 20, -17.9]); // 2250 + 600; fee reversed; short; 27.65 gain - 9.75 loss
    expect(await bal("S3050")).toBe(0);
  });
  it("Sulimha's Trial Balance, P&L and Balance Sheet balance and agree", async () => {
    const tb = await ok("acct", "GET", "/hotel/books/trial-balance?from=2027-01-11&to=2027-01-17");
    expect(tb.balanced).toBe(true);
    const pl = await ok("acct", "GET", "/hotel/books/profit-loss?from=2027-01-11&to=2027-01-17");
    expect([pl.totalIncome, pl.totalExpenses, pl.netProfit]).toEqual([23000, 2852.1, 20147.9]);
    const bs = await ok("acct", "GET", "/hotel/books/balance-sheet?at=2027-01-17");
    expect([bs.balanced, bs.profitToDate]).toEqual([true, 20147.9]);
  });
  it("Sulimha's statements read the sulimha book only, even when LHC has entries; LHC's never show Sulimha's", async () => {
    await ctx.client.exec(`INSERT INTO ledger_settings (id, book, start_date) VALUES (1, 'lhc', '2027-01-01') ON CONFLICT (id) DO NOTHING;
      INSERT INTO accounts (code, book, name, type, normal_side) VALUES ('1100', 'lhc', 'Cash on Hand', 'asset', 'debit'), ('4000', 'lhc', 'Food sales', 'income', 'credit') ON CONFLICT (code) DO NOTHING;
      BEGIN; INSERT INTO journal_entries (book, entry_no, voucher_type, entry_date, fiscal_year, narration, kind, created_by) VALUES ('lhc', 'JV-T-1', 'JV', '2027-01-12', '2083/84', 'LHC', 'manual', 't');
      INSERT INTO journal_lines (entry_id, line_no, account_code, debit, credit) SELECT id, 1, '4000', 0, 99999 FROM journal_entries WHERE entry_no = 'JV-T-1';
      INSERT INTO journal_lines (entry_id, line_no, account_code, debit, credit) SELECT id, 2, '1100', 99999, 0 FROM journal_entries WHERE entry_no = 'JV-T-1'; COMMIT;`);
    const pl = await ok("acct", "GET", "/hotel/books/profit-loss?from=2027-01-11&to=2027-01-17");
    expect([pl.totalIncome, pl.netProfit]).toEqual([23000, 20147.9]);
    expect([...pl.income, ...pl.expenses].every((l: any) => l.code.startsWith("S"))).toBe(true);
    const tb = await ok("acct", "GET", "/hotel/books/trial-balance?from=2027-01-11&to=2027-01-17");
    expect(tb.groups.flatMap((g: any) => g.rows).every((r: any) => r.code.startsWith("S"))).toBe(true);
    const bs = await ok("acct", "GET", "/hotel/books/balance-sheet?at=2027-01-17");
    expect([...bs.assets, ...bs.liabilities, ...bs.equity].every((l: any) => l.code.startsWith("S"))).toBe(true);
    expect(bs.balanced).toBe(true);
    const lhc = await ok("acct", "GET", "/gl/trial-balance?to=2027-01-17");
    expect(lhc.rows.map((r: any) => r.code).sort()).toEqual(["1100", "4000"]);
  });
  it("an LHC route never opens or reverses a Sulimha entry", async () => {
    const [e] = await q(`SELECT id FROM journal_entries WHERE book = 'sulimha' AND kind = 'post' ORDER BY id LIMIT 1`);
    expect((await api("acct", "GET", `/gl/journals/${e.id}`)).status).toBe(404);
    expect((await api("acct", "POST", `/gl/journals/${e.id}/reverse`, { reason: "x" })).status).toBe(404);
  });
  it("Sulimha's own numbering: LHC's JV series has no gaps from Sulimha's reversals", async () => {
    const nos = (await q(`SELECT entry_no FROM journal_entries WHERE book = 'sulimha' ORDER BY id`)).map(r => r.entry_no);
    expect(nos.every(n => n.startsWith("S-"))).toBe(true);
    expect((await q(`SELECT count(*)::int AS n FROM voucher_sequences WHERE voucher_type = 'JV'`))[0].n).toBe(0);
  });
});


describe("R3: one audit log, two trails (owner, 2026-12-07)", () => {
  it("LHC's Audit trail never lists Sulimha's actions; Hotel > Accounts > Audit trail lists Sulimha's", async () => {
    const all = await q(`SELECT action FROM audit_log WHERE action LIKE 'sulimha %'`);
    expect(all.length).toBeGreaterThan(0); // the chart was approved and edited above
    const lhc = await ok("acct", "GET", "/reports/audit-trail?from=2026-12-01&to=2027-02-28");
    expect(lhc.lines.filter((l: any) => /^sulimha /.test(l.action))).toEqual([]);
    const sul = await ok("acct", "GET", "/hotel/books/audit-trail?from=2026-12-01&to=2027-02-28");
    expect(sul.lines.map((l: any) => l.action)).toContain("sulimha chart approved");
    // F2 (owner, 2026-12-15): the trail also lists the hotel's documents, prints, voids and booking events
    for (const l of sul.lines) expect(l.action, l.action).toMatch(/^(sulimha |Sulimha go-live date|posted day reopened|month closed|(tax )?invoice issued|credit note issued|payment (recorded|voided)|.* (re)?printed|booking: |guest renamed|booking channel changed)/);
    expect(sul.lines.filter((l: any) => /^sulimha /.test(l.action)).length).toBe(all.length);
    expect((await api("rec", "GET", "/hotel/books/audit-trail")).status).toBe(403); // reception: no hotel_books
  });
});


describe("the chart's where-used and the posting rules (owner, 2026-12-07)", () => {
  it("each account says where it is used; a rule account is not moved or deactivated; a rename names the postings it touches", async () => {
    const c = await ok("acct", "GET", "/hotel/books/accounts");
    const s1100 = c.accounts.find((a: any) => a.code === "S1100");
    expect(s1100.uses.rules.length).toBeGreaterThan(0);
    expect(s1100.uses.openingLines).toBe(1);
    expect(s1100.uses.entryLines).toBeGreaterThan(0);
    expect(s1100.uses.references).toContain("device: the desk cash box");
    expect(c.accounts.find((a: any) => a.code === "S1250").uses.references).toContain("device: Sulimha Nabil POS");
    const mv = await api("acct", "POST", "/hotel/books/accounts/S1100/requests", { kind: "move", newParent: "S1000", reason: "tidy" });
    expect(mv.status).toBe(400);
    expect(mv.body.error).toMatch(/S1100 is used by Sulimha's posting rules .*cannot be moved to another group/);
    expect((await api("acct", "POST", "/hotel/books/accounts/S7050/requests", { kind: "deactivate", reason: "x" })).body.error).toMatch(/cannot be deactivated/);
    await ok("admin", "PATCH", "/hotel/books/accounts/S1250", { name: "Card receivable - Sulimha Nabil POS (terminal 1)" });
    const a = (await q(`SELECT detail FROM audit_log WHERE action = 'sulimha account changed' AND ref = 'accounts#S1250' ORDER BY id DESC LIMIT 1`))[0];
    const d = JSON.parse(a.detail);
    expect(d.new.name).toBe("Card receivable - Sulimha Nabil POS (terminal 1)");
    expect(d.postings.lines).toBeGreaterThan(0);
    expect(d.postings.firstEntry).toMatch(/^S-/);
    expect(d.usedByRules.length).toBeGreaterThan(0);
    // the new name shows wherever the account shows: the trial balance reads it from the one place it is kept
    const tb = await ok("acct", "GET", "/hotel/books/trial-balance?from=2027-01-11&to=2027-01-17");
    expect(tb.groups.flatMap((g: any) => g.rows).find((r: any) => r.code === "S1250")?.name).toBe("Card receivable - Sulimha Nabil POS (terminal 1)");
  });
});

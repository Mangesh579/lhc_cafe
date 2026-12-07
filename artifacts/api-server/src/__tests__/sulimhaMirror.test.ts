// H2b slice 3 (owner, 2026-12-07; migration 048): Sulimha's book mirrors LHC's entries on what Sulimha owes LHC, on the real
// routes with both ledgers posting (PGlite + every migration). LHC's ledger starts on 16 Dec (Poush 1); Sulimha's on
// 11 Jan (opening as at 10 Jan). Worked by hand:
//   before Sulimha's start (9 Jan): breakfast for 2 to Sulimha 1,600 (LHC 1300 Sulimha) and a café bill of 300 on Sulimha's
//   Nabil machine (LHC 1280): Sulimha's opening S2400 1,600 Cr, S2410 300 Cr (from LHC's ledger as posted to 10 Jan)
//   11 Jan: breakfast 1,600; a café bill 400 on Sulimha's HBL machine; Sulimha pays the 9 Jan breakfast (1,600, its Nabil
//   bank); Sulimha transfers 9 Jan's card money (300 less 2.75% = 291.75; fee 8.25) from its Nabil bank
//   LHC's receivable at the end of 11 Jan: 1,900 + 1,600 + 400 - 1,600 - 300 = 2,000 = Sulimha's S2400 1,600 + S2410 400
// The four extra tests: (1) an LHC reopen after both books locked the day: the mirror follows on the reversal's day and the
// check still agrees; (2) Sulimha's opening refuses to confirm until LHC has posted the day before Sulimha's start; (3) no
// screen, export or total adds the two books (the LHC figure is only the check on Sulimha's Days screen); (4) an LHC journal by
// hand on Sulimha's balance is a lasting warning on the Days screen until a matching Sulimha journal is posted and linked.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});
vi.mock("resend", () => ({ Resend: class { emails = { send: async () => ({ id: "test" }) }; } }));

import { usersTable, menuItemsTable, menuCategoriesTable, cafeTablesTable, loyaltyCustomersTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
const ids: Record<string, number> = {};
const users: [string, number, string][] = [];
const r2 = (n: number) => Math.round(n * 100) / 100;
async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
const ok = async (who: string, method: string, path: string, body?: unknown) => { const r = await api(who, method, path, body); expect(r.status, `${method} ${path}: ${JSON.stringify(r.body)}`).toBeLessThan(300); return r.body; };
async function at(day: string, time = "03:00") {
  vi.setSystemTime(new Date(`${day}T${time}:00Z`));
  const { signToken } = await import("../lib/auth");
  for (const [name, id, role] of users) tokens[name] = signToken({ id, username: name, role, tokenVersion: 0 });
}
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
const bal = async (book: string, code: string) => r2(Number((await q(`SELECT COALESCE(SUM(jl.debit - jl.credit), 0) AS n FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id WHERE je.book = '${book}' AND jl.account_code = '${code}'`))[0].n));
async function postLhc(to: string) {
  for (const d of (await api("acct", "GET", "/gl/days")).body.days.filter((x: any) => x.status === "not posted" && x.day <= to).map((x: any) => x.day).sort()) await ok("acct", "POST", `/gl/days/${d}/post`, { note: "test" });
}
async function postSulimha(to: string) {
  const st = (await api("acct", "GET", "/hotel/books/days")).body;
  for (const d of st.days.filter((x: any) => !x.posted && x.day <= to).map((x: any) => x.day).sort()) await ok("acct", "POST", `/hotel/books/days/${d}/post`, {});
}
async function cafe(table: string, items: [number, number][], payments: any[] | "credit", customer?: number) {
  const o = await ok("staff", "POST", "/orders", { tableId: ids[table], items: items.map(([menuItemId, quantity]) => ({ menuItemId, quantity })), loyaltyCustomerId: customer });
  await ok("staff", "PATCH", `/orders/${o.id}/payment`, { paymentStatus: "paid", payments: payments === "credit" ? [{ mode: "credit", amount: Number(o.totalAmount) }] : payments });
  return o.id as number;
}
async function breakfastForTwo(day: string) {
  const stay = await ok("rec", "POST", "/stays", { tableId: ids.room, guestName: `Guest ${day}`, phone: `98${day.replace(/-/g, "").slice(-8)}`, adults: 2, children: 0, breakfastIncluded: true, checkIn: day, checkOut: day });
  const o = await ok("staff", "POST", "/orders", { tableId: ids.room, items: [{ menuItemId: ids.breakfast, quantity: 2 }] });
  await ok("staff", "PATCH", `/orders/${o.id}/payment`, { paymentStatus: "paid", roomCharge: { stayId: stay.id, kind: "breakfast", breakfasts: 2 } });
  await ok("rec", "POST", `/stays/${stay.id}/close`, {});
  return o.id as number;
}
const checkOf = async (day: string) => {
  const { checksAt } = await import("../lib/sulimhaBooks");
  return (await checksAt(ctx.db, day)).find((c: any) => c.code === "S2400+S2410");
};

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  ctx = await freshDb();
  const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
  for (const f of readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f)).sort()) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  for (const role of ["admin", "accountant", "supervisor", "staff", "reception"]) {
    const name = role === "accountant" ? "acct" : role === "reception" ? "rec" : role;
    const [u] = await ctx.db.insert(usersTable).values({ username: name, passwordHash: "x", role }).returning();
    users.push([name, u.id, role]);
  }
  await at("2026-12-15", "02:00");
  const [coffee] = await ctx.db.insert(menuCategoriesTable).values({ name: "Coffee", revenueKind: "beverage" }).returning();
  const [kitchen] = await ctx.db.insert(menuCategoriesTable).values({ name: "Kitchen", revenueKind: "food" }).returning();
  [{ id: ids.latte }] = await ctx.db.insert(menuItemsTable).values({ name: "Latte", price: "100", categoryId: coffee.id }).returning();
  [{ id: ids.breakfast }] = await ctx.db.insert(menuItemsTable).values({ name: "Continental Breakfast", price: "650", categoryId: kitchen.id, isBreakfast: true } as any).returning();
  [{ id: ids.t1 }] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 1, name: "Table 1", token: "tok1" }).returning();
  [{ id: ids.room }] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 21, name: "103", token: "tok103", isRoom: true }).returning();
  [{ id: ids.sulimha }] = await ctx.db.insert(loyaltyCustomersTable).values({ name: "Sulimha Durbar", phone: "015550101", email: "accounts@sulimha.example", pan: "108826304" } as any).returning();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  await ok("admin", "PATCH", "/stays-settings", { sulimhaCustomerId: ids.sulimha, breakfastPrice: 800 });
  await ok("admin", "PATCH", "/hotel/settings", { sulimhaBooksStart: "2027-01-11" });
  await ok("acct", "PATCH", "/settlements/settings", { startDate: "2026-12-16" });
  // LHC's opening (typed, before the start) and Sulimha's chart approved
  await ok("admin", "POST", "/gl/opening/lines", { accountCode: "1100", debit: 5000, memo: "Float" });
  await ok("admin", "POST", "/gl/opening/confirm");
  await ok("acct", "POST", "/hotel/books/chart/approve", {});
}, 300000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("slice 3: Sulimha's book mirrors LHC's entries on what Sulimha owes LHC", () => {
  it("(2) the opening: refused until LHC has posted 10 Jan; then S2400 and S2410 come from LHC's ledger", async () => {
    await at("2027-01-09", "04:00");
    ids.bf9 = await breakfastForTwo("2027-01-09");
    ids.card9 = await cafe("t1", [[ids.latte, 3]], [{ mode: "card_sulimha_nabil", amount: 300 }]);
    await at("2027-01-10", "03:00");
    await postLhc("2027-01-09"); // LHC has posted up to 9 Jan, not 10 Jan
    await ok("acct", "POST", "/hotel/books/opening/fill", {});
    const refused = await api("acct", "POST", "/hotel/books/opening/confirm", {});
    expect(refused.status).toBe(400);
    expect(refused.body.error).toMatch(/LHC has not posted 2027-01-10 yet/);
    await at("2027-01-11", "03:00");
    await postLhc("2027-01-10");
    const fill = await ok("acct", "POST", "/hotel/books/opening/fill", {});
    expect(fill.lines.filter((l: any) => ["S2400", "S2410"].includes(l.accountCode)).map((l: any) => [l.accountCode, l.debit, l.credit])).toEqual([["S2400", 0, 1600], ["S2410", 0, 300]]);
    await ok("acct", "POST", "/hotel/books/opening/confirm", {});
  });

  it("11 Jan: a breakfast, café card money, Sulimha's payment and transfer; Sulimha waits for LHC's day, then mirrors each", async () => {
    await at("2027-01-11", "04:00");
    await breakfastForTwo("2027-01-11");
    ids.card11 = await cafe("t1", [[ids.latte, 4]], [{ mode: "card_sulimha_hbl", amount: 400 }]);
    const noAccount = await api("acct", "POST", "/receipts", { customerId: ids.sulimha, mode: "bank", bankAccount: "nabil", amount: 1600, allocations: [{ orderId: ids.bf9, amount: 1600 }] });
    expect(noAccount.status).toBe(400);
    expect(noAccount.body.error).toMatch(/which of Sulimha Durbar's accounts paid/);
    await ok("acct", "POST", "/receipts", { customerId: ids.sulimha, mode: "bank", bankAccount: "nabil", amount: 1600, allocations: [{ orderId: ids.bf9, amount: 1600 }], sulimhaAccount: "S1200" });
    await ok("acct", "POST", "/settlements", { machine: "sulimha_nabil_pos", day: "2027-01-09", received: 291.75, settledOn: "2027-01-11", reference: "SUL-TRF-0109", expectedGross: 300, bankAccount: "nabil" });
    await at("2027-01-12", "03:00");
    const waits = await api("acct", "POST", "/hotel/books/days/2027-01-11/post", {});
    expect(waits.status).toBe(400);
    expect(waits.body.error).toMatch(/LHC has not posted 2027-01-11 yet/);
    await postLhc("2027-01-11");
    await ok("acct", "POST", "/hotel/books/days/2027-01-11/post", {});
    const mirrors = (await q(`SELECT e.voucher_type, string_agg(l.account_code || ':' || (l.debit - l.credit), ' ' ORDER BY l.account_code) AS ls FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id
      WHERE e.book = 'sulimha' AND e.source_type = 'lhc_entry' GROUP BY e.id ORDER BY e.id`)).map((r: any) => `${r.voucher_type} ${r.ls}`);
    expect(mirrors.sort()).toEqual([
      "SJV S1260:400.00 S2410:-400.00",                  // café bill on Sulimha's HBL machine
      "SJV S2400:-1600.00 S5100:1600.00",                // breakfast for two invoiced to Sulimha
      "SPV S1200:-1600.00 S2400:1600.00",                // Sulimha pays LHC from its Nabil bank
      "SPV S1200:-291.75 S2410:300.00 S7000:-8.25",      // Sulimha transfers the card money, less the fee
    ].sort());
    expect(await checkOf("2027-01-11")).toMatchObject({ ledger: 2000, operational: 2000, agrees: true });
    expect([await bal("sulimha", "S2400"), await bal("sulimha", "S2410")]).toEqual([-1600, -400]);
    const { checksAt } = await import("../lib/sulimhaBooks");
    expect((await checksAt(ctx.db, "2027-01-11")).find((c: any) => c.code === "S1260")).toMatchObject({ ledger: 400, operational: 400, agrees: true }); // the café takings on the device
  });

  it("(1) LHC reopens 11 Jan after both books locked it and cancels the café bill: the mirror follows on the change's day; the check agrees", async () => {
    await at("2027-01-16", "03:00");
    await postLhc("2027-01-15");
    await postSulimha("2027-01-15");
    const s11 = await q(`SELECT md5(string_agg(e.entry_no || l.account_code || l.debit || l.credit, ',' ORDER BY e.id, l.id)) AS f FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id WHERE e.book = 'sulimha' AND e.entry_date = '2027-01-11'`);
    expect((await api("acct", "GET", "/gl/days")).body.days.find((d: any) => d.day === "2027-01-11").locked).toBe(true);
    await ok("admin", "POST", "/gl/days/2027-01-11/reopen", { reason: "the café bill paid on Sulimha's machine was a mistake" });
    await ok("admin", "PATCH", `/orders/${ids.card11}/cancel`, { reason: "charged on the wrong bill" });
    await at("2027-01-17", "03:00");
    await postLhc("2027-01-16");    // LHC's reversal of the café bill lands on 16 Jan
    await postSulimha("2027-01-16"); // and its mirror on Sulimha's 16 Jan
    const m = (await q(`SELECT e.entry_date::text AS d, string_agg(l.account_code || ':' || (l.debit - l.credit), ' ' ORDER BY l.account_code) AS ls FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id
      WHERE e.book = 'sulimha' AND e.source_type = 'lhc_entry' AND e.entry_date = '2027-01-16' GROUP BY e.id`)).map((r: any) => `${r.d} ${r.ls}`);
    expect(m).toEqual(["2027-01-16 S1260:-400.00 S2410:400.00"]);
    expect(await checkOf("2027-01-16")).toMatchObject({ ledger: 1600, operational: 1600, agrees: true });
    expect(await q(`SELECT md5(string_agg(e.entry_no || l.account_code || l.debit || l.credit, ',' ORDER BY e.id, l.id)) AS f FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id WHERE e.book = 'sulimha' AND e.entry_date = '2027-01-11'`)).toEqual(s11); // Sulimha's locked 11 Jan is untouched
  });

  it("(4) an LHC journal by hand on Sulimha's balance: a lasting warning on the Days screen until a matching Sulimha journal is linked", async () => {
    await at("2027-01-17", "05:00");
    const jv = await ok("acct", "POST", "/gl/journals", { entryDate: "2027-01-17", narration: "Sulimha: late breakfast charge agreed by phone", lines: [{ accountCode: "1300", debit: 500, customerId: ids.sulimha }, { accountCode: "4200", credit: 500 }] });
    const lhcId = jv.id ?? jv.entry?.id;
    await at("2027-01-18", "03:00");
    await postLhc("2027-01-17");
    let days = (await ok("acct", "GET", "/hotel/books/days")).lhcUnmirrored;
    expect(days.map((w: any) => w.lhcEntryId)).toEqual([lhcId]);
    expect(days[0].why).toMatch(/by hand/);
    const rv = (await ok("acct", "GET", "/hotel/books/days/2027-01-17"));
    expect(rv.problems.map((p: any) => p.message).join(" ")).toMatch(/cannot be mirrored: an LHC journal the accountant made by hand\. Post a matching Sulimha journal linked to it/);
    await postSulimha("2027-01-17"); // it can post (acknowledged); the warning stays
    expect((await checkOf("2027-01-17"))).toMatchObject({ ledger: 1600, operational: 2100, agrees: false });
    expect((await ok("acct", "GET", "/hotel/books/days")).lhcUnmirrored).toHaveLength(1);
    expect((await api("rec", "POST", `/hotel/books/lhc-links/${lhcId}/journal`, {})).status).toBe(403);
    await ok("acct", "POST", `/hotel/books/lhc-links/${lhcId}/journal`, { date: "2027-01-18", narration: "late breakfast charge", lines: [{ accountCode: "S5100", debit: 500 }, { accountCode: "S2400", credit: 500 }] });
    expect((await api("acct", "POST", `/hotel/books/lhc-links/${lhcId}/journal`, { date: "2027-01-18", lines: [{ accountCode: "S5100", debit: 1 }, { accountCode: "S2400", credit: 1 }] })).status).toBe(409);
    days = (await ok("acct", "GET", "/hotel/books/days")).lhcUnmirrored;
    expect(days).toEqual([]);
    expect(await checkOf("2027-01-18")).toMatchObject({ ledger: 2100, operational: 2100, agrees: true });
  });

  it("(3) no screen, export or total adds the two books: Sulimha's statements are Sulimha's only; LHC's are LHC's only; one LHC figure on Sulimha's side", async () => {
    // Sulimha's trial balance and statements equal its own book, figure by figure
    const tb = await ok("acct", "GET", "/hotel/books/trial-balance?from=2027-01-11&to=2027-01-18");
    const rows = (tb.groups ?? []).flatMap((g: any) => g.rows);
    for (const r of rows) expect(r.code.startsWith("S"), r.code).toBe(true);
    expect(tb.totals.closingDr).toBe(Number((await q(`SELECT SUM(GREATEST(n, 0)) AS n FROM (SELECT SUM(jl.debit - jl.credit) AS n FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id WHERE je.book = 'sulimha' GROUP BY jl.account_code) t`))[0].n));
    // LHC's trial balance never shows an S-code and equals LHC's book
    const lt = await ok("acct", "GET", "/reports/trial-balance?to=2027-01-18&hideZero=false");
    expect(lt.rows.some((r: any) => String(r.code).startsWith("S"))).toBe(false);
    const lhcNet = new Map((await q(`SELECT jl.account_code AS c, SUM(jl.debit - jl.credit) AS n FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id WHERE je.book = 'lhc' GROUP BY 1`)).map((r: any) => [r.c, r2(Number(r.n))]));
    for (const r of lt.rows) expect(r2(r.debit - r.credit), r.code).toBe(lhcNet.get(r.code) ?? 0); // every LHC balance is LHC's book alone
    expect(lt.rows.find((r: any) => r.code === "1300")).toBeTruthy();
    // in the source, only the mirror reads LHC's book on Sulimha's side, and nothing outside it sums both books
    const src = fileURLToPath(new URL("..", import.meta.url));
    const sul = ["lib/sulimhaBooks.ts", "lib/sulimhaChart.ts", "routes/sulimhaBooks.ts"].map(f => readFileSync(src + f, "utf8"));
    for (const s of sul) expect(/book\s*=\s*\$\{LHC\}|book = 'lhc'/.test(s)).toBe(false);
    expect(readFileSync(src + "lib/sulimhaMirror.ts", "utf8")).toMatch(/je\.book = \$\{LHC\}/);
  });
});

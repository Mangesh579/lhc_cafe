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

// These tests check results, not speed: many real requests each, slow only when the machine is loaded. 20 s (10 s for a hook)
// failed them under a full run; a real hang still fails, after two or three minutes.
vi.setConfig({ testTimeout: 120000, hookTimeout: 180000 });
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
  const stay = await ok("rec", "POST", "/stays", { idType: "citizenship", idNo: "CZ-1", tableId: ids.room, guestName: `Guest ${day}`, phone: `98${day.replace(/-/g, "").slice(-8)}`, adults: 2, children: 0, breakfastIncluded: true, checkIn: day, checkOut: day });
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
    // G1: nothing was taken on Sulimha's HBL machine today, so the guest is refunded by LHC's bank; Sulimha's machine still holds the 400
    await ok("admin", "PATCH", `/orders/${ids.card11}/cancel`, { reason: "charged on the wrong bill", refundMethod: "bank", refundBank: "nabil" });
    await at("2027-01-17", "03:00");
    await postLhc("2027-01-16");    // LHC's reversal of the café bill lands on 16 Jan
    await postSulimha("2027-01-16"); // and its mirror on Sulimha's 16 Jan
    const m = (await q(`SELECT e.entry_date::text AS d, string_agg(l.account_code || ':' || (l.debit - l.credit), ' ' ORDER BY l.account_code) AS ls FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id
      WHERE e.book = 'sulimha' AND e.source_type = 'lhc_entry' AND e.entry_date = '2027-01-16' GROUP BY e.id`)).map((r: any) => `${r.d} ${r.ls}`);
    expect(m.sort()).toEqual(["2027-01-16 S1260:-400.00 S2410:400.00", "2027-01-16 S1260:400.00 S2410:-400.00"].sort()); // the reversal, and the bank refund (still owed)
    expect(await checkOf("2027-01-16")).toMatchObject({ ledger: 2000, operational: 2000, agrees: true });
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
    expect((await checkOf("2027-01-17"))).toMatchObject({ ledger: 2000, operational: 2500, agrees: false }); // G1: the 400 refunded by bank in (1) is still owed
    expect((await ok("acct", "GET", "/hotel/books/days")).lhcUnmirrored).toHaveLength(1);
    expect((await api("rec", "POST", `/hotel/books/lhc-links/${lhcId}/journal`, {})).status).toBe(403);
    await ok("acct", "POST", `/hotel/books/lhc-links/${lhcId}/journal`, { date: "2027-01-18", narration: "late breakfast charge", lines: [{ accountCode: "S5100", debit: 500 }, { accountCode: "S2400", credit: 500 }] });
    expect((await api("acct", "POST", `/hotel/books/lhc-links/${lhcId}/journal`, { date: "2027-01-18", lines: [{ accountCode: "S5100", debit: 1 }, { accountCode: "S2400", credit: 1 }] })).status).toBe(409);
    days = (await ok("acct", "GET", "/hotel/books/days")).lhcUnmirrored;
    expect(days).toEqual([]);
    expect(await checkOf("2027-01-18")).toMatchObject({ ledger: 2500, operational: 2500, agrees: true });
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

describe("reports piece: Sulimha's exports under Sulimha's header; the device settlement number and voucher", () => {
  const pdfText = (buf: Buffer) => [...buf.toString("latin1").matchAll(/\[([^\]]*)\]\s*TJ/g)].map(m => [...m[1].matchAll(/<([0-9a-fA-F]+)>/g)].map(h => Buffer.from(h[1], "hex").toString("latin1")).join("")).join("");
  const raw = async (who: string, path: string, method = "GET", body?: unknown) => {
    const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, type: r.headers.get("content-type") ?? "", name: /filename="([^"]+)"/.exec(r.headers.get("content-disposition") ?? "")?.[1] ?? "" };
  };

  it("the trial balance, P&L and balance sheet export with Sulimha's name and PAN, the screen's figures, no book column and no LHC header", async () => {
    await at("2027-01-19", "04:00");
    const { toPdf } = await import("../lib/reportExport");
    const { EXPORTS } = await import("../lib/reports/exportDocs");
    const period = { from: "2027-01-11", to: "2027-01-18" };
    const tb = await ok("acct", "GET", `/hotel/books/trial-balance?from=${period.from}&to=${period.to}`);
    const doc: any = await EXPORTS["sulimha-trial-balance"](period);
    expect(doc.business).toEqual(["Sulimha Durbar", expect.stringContaining("PAN 108826304")]);
    const total = doc.sections[0].rows.find((r: any) => r.style === "total").cells;
    for (const k of ["openingDr", "openingCr", "periodDr", "periodCr", "closingDr", "closingCr"]) expect(total[k], k).toBe(tb.totals[k]);
    const pl = await ok("acct", "GET", `/hotel/books/profit-loss?from=${period.from}&to=${period.to}`);
    const plDoc: any = await EXPORTS["sulimha-profit-loss"](period);
    expect(plDoc.sections[0].rows.at(-1).cells.amount).toBe(pl.netProfit);
    const bs = await ok("acct", "GET", `/hotel/books/balance-sheet?at=${period.to}`);
    const bsDoc: any = await EXPORTS["sulimha-balance-sheet"](period);
    expect(bsDoc.sections[0].rows.find((r: any) => r.cells.line === "Total assets").cells.amount).toBe(bs.totalAssets);
    for (const d of [doc, plDoc, bsDoc]) {
      expect(d.sections[0].columns.map((c: any) => c.key)).not.toContain("book");
      for (const r of d.sections[0].rows) if (/^\d/.test(String(r.cells.account ?? r.cells.line ?? ""))) throw new Error(`an LHC account in Sulimha's export: ${r.cells.account ?? r.cells.line}`);
      const text = pdfText(await toPdf(d, { user: "acct", at: new Date() }, { compress: false }));
      expect(text).toContain("Sulimha Durbar");
      expect(text).toContain("PAN 108826304");
      expect(text).not.toContain("Legendary House");
      expect(text).not.toContain("194139113");
    }
    const xl = await raw("acct", `/reports/export/sulimha-trial-balance?format=xlsx&from=${period.from}&to=${period.to}`);
    expect(xl.status).toBe(200);
    expect(xl.name).toMatch(/^SulimhaTrialBalance_.*\.xlsx$/); // Sulimha's file, not LHC_
    expect((await raw("acct", `/reports/export/sulimha-balance-sheet?format=pdf&to=${period.to}`)).type).toContain("application/pdf");
    expect((await raw("supervisor", `/reports/export/sulimha-profit-loss?format=pdf&from=${period.from}&to=${period.to}`)).status).toBe(403); // hotel_books only
  });

  it("a café bill on Sulimha's machine waits to be settled; the settlement takes SD-DS- last (a refusal takes none); the voucher prints once, then a COPY by the admin", async () => {
    await at("2027-01-19", "05:00");
    await cafe("t1", [[ids.latte, 3]], [{ mode: "card_sulimha_nabil", amount: 300 }]);
    await at("2027-01-20", "04:00");
    const list = await ok("acct", "GET", "/hotel/device-settlements?from=2027-01-19&to=2027-01-20");
    expect(list.toSettle).toContainEqual({ device: "nabil_pos", salesDay: "2027-01-19", gross: 300 });
    expect((await api("acct", "POST", "/hotel/device-settlements", { device: "nabil_pos", salesDay: "2027-01-19", fee: 300, bank: "nabil" })).status).toBe(400);
    const s = await ok("acct", "POST", "/hotel/device-settlements", { device: "nabil_pos", salesDay: "2027-01-19", fee: 8.25, bank: "nabil", receivedDay: "2027-01-20" });
    expect(s).toMatchObject({ settlementNo: "SD-DS-2083/84-00001", gross: 300, netReceived: 291.75 });
    const after = await ok("acct", "GET", "/hotel/device-settlements?from=2027-01-19&to=2027-01-20");
    expect(after.toSettle.some((t: any) => t.salesDay === "2027-01-19" && t.device === "nabil_pos")).toBe(false);
    expect(after.settled.find((x: any) => x.id === s.id)).toMatchObject({ settlementNo: "SD-DS-2083/84-00001", prints: 0 });
    const first = await raw("acct", `/hotel/device-settlements/${s.id}/print`, "POST", {});
    expect(first).toMatchObject({ status: 200, name: "SD-DS-2083_84-00001.pdf" });
    expect(first.type).toContain("application/pdf");
    expect((await api("acct", "POST", `/hotel/device-settlements/${s.id}/print`, {})).status).toBe(403);
    expect((await api("admin", "POST", `/hotel/device-settlements/${s.id}/print`, {})).status).toBe(400);
    expect((await raw("admin", `/hotel/device-settlements/${s.id}/print`, "POST", { reason: "torn" })).status).toBe(200);
    expect(await q(`SELECT copy_no FROM hotel_print_log WHERE doc_type = 'device_settlement' AND doc_id = ${s.id} ORDER BY copy_no`)).toEqual([{ copy_no: 0 }, { copy_no: 1 }]);
    expect((await api("rec", "POST", `/hotel/device-settlements/${s.id}/print`, {})).status).toBe(403);
    // the voucher's figures: the café part shown apart, owed to LHC
    const { deviceSettlementPdf } = await import("../lib/hotelDocs");
    expect((await deviceSettlementPdf((await q(`SELECT * FROM hotel_device_settlements WHERE id = ${s.id}`))[0], 300, { name: "Sulimha Durbar", address: "Patan", pan: "108826304" }, 1, "admin")).subarray(0, 4).toString()).toBe("%PDF");
  });
});


describe("G1 on Sulimha's machines: a café bill credited on the machine nets Sulimha's device settlement and mirrors back", () => {
  it("21 Jan: Rs 500 on Sulimha's Nabil POS, Rs 100 credited on the machine; the device settles 400; both books agree", async () => {
    await at("2027-01-21", "04:00");
    const bill = await cafe("t1", [[ids.latte, 5]], [{ mode: "card_sulimha_nabil", amount: 500 }]);
    await ok("admin", "POST", `/orders/${bill}/corrections`, { correctionType: "credit", amount: 100, reason: "one latte cold", refundMethod: "machine" });
    await at("2027-01-22", "03:00");
    const list = await ok("acct", "GET", "/hotel/device-settlements?from=2027-01-21&to=2027-01-21");
    expect(list.toSettle).toContainEqual({ device: "nabil_pos", salesDay: "2027-01-21", gross: 400 }); // the refund nets the batch
    await ok("acct", "POST", "/hotel/device-settlements", { device: "nabil_pos", salesDay: "2027-01-21", fee: 11, bank: "nabil", receivedDay: "2027-01-22" });
    await postLhc("2027-01-21");
    await postSulimha("2027-01-21");
    const m = (await q(`SELECT string_agg(l.account_code || ':' || (l.debit - l.credit), ' ' ORDER BY l.account_code) AS ls FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id
      WHERE e.book = 'sulimha' AND e.source_type = 'lhc_entry' AND e.entry_date = '2027-01-21' GROUP BY e.id ORDER BY e.id`)).map((r: any) => r.ls);
    expect(m).toEqual(["S1250:500.00 S2410:-500.00", "S1250:-100.00 S2410:100.00"]); // takings, then the credit given back on the machine
    const { checksAt } = await import("../lib/sulimhaBooks");
    const checks = await checksAt(ctx.db, "2027-01-21");
    expect(checks.find((c: any) => c.code === "S2400+S2410")).toMatchObject({ agrees: true });
    expect(checks.find((c: any) => c.code === "S1250")).toMatchObject({ agrees: true });
  });
});

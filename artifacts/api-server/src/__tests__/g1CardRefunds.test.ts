// G1 (owner, 2026-12-07; migration 049): a card or QR bill cancelled or credited says how the money went back: on the
// machine (it nets that machine's settlement of the refund day, so the fee is worked out on what the bank pays) or by
// bank transfer from Nabil or HBL (posts from the bank). A credit posts 4900 and its VAT share, like D1. The drawer is
// never touched. D6: a month closes only after every earlier month is closed.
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

import { usersTable, menuItemsTable, menuCategoriesTable, cafeTablesTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
let sign: () => void = () => {};
const setNow = (day: string, hh = "06:00") => { vi.setSystemTime(new Date(`${day}T${hh}:00Z`)); sign(); };
const r2 = (n: number) => Math.round(n * 100) / 100;
const ids: Record<string, number> = {};
async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
const ok = async (who: string, method: string, path: string, body?: unknown) => { const r = await api(who, method, path, body); expect(r.status, `${method} ${path}: ${JSON.stringify(r.body)}`).toBeLessThan(300); return r.body; };
async function sale(qty: number, mode: string, vat = false) {
  const o = (await api("staff", "POST", "/orders", { tableId: ids.t1, items: [{ menuItemId: ids.latte, quantity: qty }] })).body;
  const total = vat ? r2(qty * 100 * 1.13) : qty * 100;
  await ok("staff", "PATCH", `/orders/${o.id}/payment`, { paymentStatus: "paid", payments: [{ mode, amount: total }] });
  return o.id as number;
}
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
const bal = async (code: string, to: string) => r2(Number((await q(`SELECT COALESCE(SUM(l.debit - l.credit), 0) AS n FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE l.account_code = '${code}' AND e.entry_date <= '${to}'`))[0].n));
async function postTo(to: string) {
  for (const d of (await api("accountant", "GET", "/gl/days")).body.days.filter((x: any) => x.status === "not posted" && x.day <= to).map((x: any) => x.day).sort()) await ok("accountant", "POST", `/gl/days/${d}/post`, { note: "test" });
}
const entries = async (day: string) => (await q(`SELECT e.kind, e.source_type, string_agg(l.account_code || ':' || (l.debit - l.credit), ' ' ORDER BY l.account_code) AS ls FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id
  WHERE e.entry_date = '${day}' AND e.source_type IN ('order', 'card_refund', 'cash_movement') GROUP BY e.id ORDER BY e.id`)).map((r: any) => `${r.kind} ${r.source_type} ${r.ls}`);

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  ctx = await freshDb();
  const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
  for (const f of readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f)).sort()) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  const users: [string, number][] = [];
  for (const role of ["admin", "accountant", "supervisor", "staff"]) { const [u] = await ctx.db.insert(usersTable).values({ username: role, passwordHash: "x", role }).returning(); users.push([role, u.id]); }
  sign = () => { for (const [role, id] of users) tokens[role] = signToken({ id, username: role, role, tokenVersion: 0 }); };
  setNow("2026-12-16", "02:00");
  const [coffee] = await ctx.db.insert(menuCategoriesTable).values({ name: "Coffee", revenueKind: "beverage" }).returning();
  [{ id: ids.latte }] = await ctx.db.insert(menuItemsTable).values({ name: "Latte", price: "100", categoryId: coffee.id }).returning();
  [{ id: ids.t1 }] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 1, name: "Table 1", token: "tok1" }).returning();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  await ok("accountant", "PATCH", "/settlements/settings", { startDate: "2026-12-16" });
  await ok("admin", "POST", "/gl/opening/lines", { accountCode: "1100", debit: 5000, memo: "Float" });
  await ok("admin", "POST", "/gl/opening/confirm");
}, 300000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("G1: card and QR refunds go back on the machine or by bank; the drawer is never touched", () => {
  it("16 Dec: card and QR bills; one cancelled the same day on its machine (a void of the batch): it nets that day's settlement", async () => {
    setNow("2026-12-16", "04:00");
    await ok("supervisor", "POST", "/cash/open", { date: "2026-12-16", openingBalance: 5000 });
    ids.A = await sale(5, "card_nabil"); ids.B = await sale(3, "card_nabil"); ids.C = await sale(4, "nabil_qr"); ids.D = await sale(6, "card_hbl"); ids.E = await sale(2, "card_nabil");
    const ask = await api("admin", "PATCH", `/orders/${ids.E}/cancel`, { reason: "test" });
    expect(ask.status).toBe(400);
    expect(ask.body).toMatchObject({ needsRefundMethod: true, cardParts: [{ mode: "card_nabil", label: "LHC Nabil POS", left: 200 }] });
    expect(ask.body.error).toMatch(/Rs\. 200\.00 of this bill was paid by card or QR\. Say how it was refunded: on the card machine \(or QR\), or by bank transfer from Nabil or HBL/);
    expect((await api("admin", "PATCH", `/orders/${ids.E}/cancel`, { reason: "test", refundMethod: "bank" })).body.needsRefundMethod).toBe(true); // a bank needs which bank
    await ok("admin", "PATCH", `/orders/${ids.E}/cancel`, { refundMethod: "machine", reason: "wrong table" });
    expect((await api("supervisor", "GET", "/cash/day?date=2026-12-16")).body.expected).toBe(5000); // the drawer is not touched
    await ok("supervisor", "POST", "/cash/close", { date: "2026-12-16", counted: 5000 });
    setNow("2026-12-17", "03:00");
    await postTo("2026-12-16");
    const s = (await ok("accountant", "GET", "/settlements?from=2026-12-16&to=2026-12-16")).rows;
    expect(s.find((r: any) => r.machine === "nabil_pos")).toMatchObject({ gross: 800, refunds: 200, bills: 3 }); // 500 + 300 + 200, less the 200 refunded on it
  });

  it("17 Dec: a machine refund needs today's takings on it; bank refunds post from the bank; credits post 4900; the guards hold", async () => {
    setNow("2026-12-17", "04:00");
    await ok("supervisor", "POST", "/cash/open", { date: "2026-12-17", openingBalance: 5000 });
    ids.F = await sale(2, "card_nabil"); // today's Nabil takings: 200
    expect((await api("admin", "PATCH", `/orders/${ids.A}/cancel`, { reason: "test", refundMethod: "machine" })).body.error).toMatch(/Today's takings on LHC Nabil POS \(Rs\. 200\.00\) do not cover the refund of Rs\. 500\.00.*Refund it by bank transfer instead/);
    await ok("admin", "PATCH", `/orders/${ids.A}/cancel`, { refundMethod: "bank", refundBank: "nabil", reason: "guest left" });
    expect((await api("admin", "POST", `/orders/${ids.B}/corrections`, { correctionType: "credit", amount: 100, reason: "cold" })).body.needsRefundMethod).toBe(true);
    await ok("admin", "POST", `/orders/${ids.B}/corrections`, { correctionType: "credit", amount: 100, reason: "cold", refundMethod: "machine" });
    expect((await api("admin", "POST", `/orders/${ids.B}/corrections`, { correctionType: "credit", amount: 150, reason: "more", refundMethod: "machine" })).body.error).toMatch(/Today's takings on LHC Nabil POS \(Rs\. 100\.00\)/); // 200 - 100 already
    await ok("admin", "POST", `/orders/${ids.C}/corrections`, { correctionType: "credit", amount: 50, reason: "wrong milk", refundMethod: "bank", refundBank: "hbl" });
    expect((await api("admin", "POST", `/orders/${ids.D}/corrections`, { correctionType: "credit", amount: 700, reason: "x", refundMethod: "bank", refundBank: "hbl" })).body.error).toMatch(/Only Rs\. 600\.00 paid on LHC HBL POS is left to refund/);
    await ok("admin", "PATCH", `/orders/${ids.D}/cancel`, { reason: "test", refundMethod: "bank", refundBank: "hbl" });
    expect((await api("supervisor", "GET", "/cash/day?date=2026-12-17")).body.expected).toBe(5000);
    await ok("supervisor", "POST", "/cash/close", { date: "2026-12-17", counted: 5000 });
    // insert-only: a refund is never edited or deleted
    await expect(ctx.client.query(`DELETE FROM card_refunds`)).rejects.toThrow(/insert-only/);
    // independent SQL: what card_refunds holds
    expect(await q(`SELECT order_id, kind, mode, method, bank_account, amount::text FROM card_refunds ORDER BY id`)).toEqual([
      { order_id: ids.E, kind: "cancel", mode: "card_nabil", method: "machine", bank_account: null, amount: "200.00" },
      { order_id: ids.A, kind: "cancel", mode: "card_nabil", method: "bank", bank_account: "nabil", amount: "500.00" },
      { order_id: ids.B, kind: "credit", mode: "card_nabil", method: "machine", bank_account: null, amount: "100.00" },
      { order_id: ids.C, kind: "credit", mode: "nabil_qr", method: "bank", bank_account: "hbl", amount: "50.00" },
      { order_id: ids.D, kind: "cancel", mode: "card_hbl", method: "bank", bank_account: "hbl", amount: "600.00" },
    ]);
  });

  it("18 Dec: 17 Dec posts as it should; the machine checks and the cash agree; the settlements net the machine refunds", async () => {
    setNow("2026-12-18", "03:00");
    const rv = (await ok("accountant", "GET", "/gl/days/2026-12-17"));
    for (const c of ["Unsettled LHC Nabil POS (1250)", "Unsettled LHC HBL POS (1260)", "Unsettled QR (1270)", "Cash at the close (1100)"])
      expect(rv.reconciliation.find((x: any) => x.check === c), c).toMatchObject({ ok: true });
    await postTo("2026-12-17");
    expect((await entries("2026-12-17")).sort()).toEqual([
      "post order 1250:200.00 4010:-200.00",             // F, paid today
      "reverse order 1250:-500.00 4010:500.00",          // A's sale reversed ...
      "post card_refund 1200:-500.00 1250:500.00",       // ... the guest paid back from Nabil; the machine still pays A in full
      "post card_refund 1250:-100.00 4900:100.00",       // B credited on the machine: nets today's Nabil settlement
      "post card_refund 1210:-50.00 4900:50.00",         // C (QR) credited by bank from HBL
      "reverse order 1260:-600.00 4010:600.00",          // D's sale reversed ...
      "post card_refund 1210:-600.00 1260:600.00",       // ... refunded from HBL; the HBL machine still pays D
    ].sort());
    expect(await bal("1100", "2026-12-17")).toBe(5000); // the drawer and its account never moved
    // the settlement form: the refunds net their day, so the fee is worked out on what the bank pays
    const rows = (await ok("accountant", "GET", "/settlements?from=2026-12-16&to=2026-12-17")).rows;
    expect(rows.find((r: any) => r.machine === "nabil_pos" && r.day === "2026-12-17")).toMatchObject({ gross: 100, refunds: 100 });
    expect(rows.find((r: any) => r.machine === "hbl_pos" && r.day === "2026-12-16")).toMatchObject({ gross: 600, refunds: 0 }); // D was taken in full on the 16th
    const pv = await ok("accountant", "GET", "/settlements/preview?machine=nabil_pos&day=2026-12-16&received=778");
    expect(pv).toMatchObject({ gross: 800, refunds: 200, charge: 22, warning: null }); // 2.75% of 800 (on 1,000 it would look like 22.2%... not a 2.75% fee)
    for (const [machine, day, gross, received] of [["nabil_pos", "2026-12-16", 800, 778], ["nabil_pos", "2026-12-17", 100, 97.25], ["hbl_pos", "2026-12-16", 600, 582], ["qr", "2026-12-16", 400, 400]] as const)
      await ok("accountant", "POST", "/settlements", { machine, day, received, settledOn: "2026-12-18", reference: `ST-${machine}-${day}`, expectedGross: gross });
    setNow("2026-12-19", "03:00");
    await postTo("2026-12-18");
    for (const a of ["1250", "1260", "1270"]) expect(await bal(a, "2026-12-18"), a).toBe(0); // every machine receivable clears
    // independent SQL: Nabil and HBL banks = settlements received less the bank refunds
    expect(await bal("1200", "2026-12-18")).toBe(r2(778 + 97.25 + 400 - 500));
    expect(await bal("1210", "2026-12-18")).toBe(r2(582 - 50 - 600));
    expect(await bal("4900", "2026-12-18")).toBe(150);
  });
});

describe("D6: a month closes only after every earlier month in the book is closed", () => {
  it("Magh cannot close while Poush is open; it can once Poush is closed", async () => {
    const { reviewMonth } = await import("../lib/monthClose");
    setNow("2027-02-20", "03:00");
    await postTo("2027-02-12");
    let magh = await reviewMonth(2083, 10);
    expect(magh.blockers.join(" ")).toMatch(/Close Poush 2083 first: months close in order/);
    const refused = await api("admin", "POST", "/gl/months/2083/10/close", { note: "x" });
    expect(refused.status).toBe(400);
    expect(refused.body.error).toMatch(/Close Poush 2083 first/);
    await ok("accountant", "POST", "/gl/months/2083/9/close", { note: "test" });
    magh = await reviewMonth(2083, 10);
    expect(magh.blockers.join(" ")).not.toMatch(/months close in order/);
    await ok("accountant", "POST", "/gl/months/2083/10/close", { note: "test" });
  }, 60000); // two months of days are posted
});

describe("VAT on: a part refund on a card bill posts 4900 and its VAT share and is a negative line in the VAT sales book", () => {
  it("a credit of Rs 113 on a Rs 452 card bill: 4900 100, 2200 13, the machine 113; the book's VAT equals 2200", async () => {
    setNow("2027-02-21", "05:00");
    await ok("admin", "PATCH", "/gl/settings", { vatNumber: "194139113", vatRegistration: { number: "194139113", registeredOn: "2026-12-01" }, vatStartDate: "2027-02-22" });
    const rate = (await ok("accountant", "GET", "/gl/tax-rates")).find((r: any) => r.tax === "vat");
    await ok("accountant", "POST", `/gl/tax-rates/${rate.id}/confirm`);
    await ok("admin", "PATCH", "/gl/settings", { vatEnabled: true, confirmText: "SWITCH ON VAT" });
    setNow("2027-02-22", "04:00");
    await ok("supervisor", "POST", "/cash/open", { date: "2027-02-22", openingBalance: 5000 });
    const v = await sale(4, "card_nabil", true);
    const cr = await ok("admin", "POST", `/orders/${v}/corrections`, { correctionType: "credit", amount: 113, reason: "one latte", refundMethod: "machine" });
    await ok("supervisor", "POST", "/cash/close", { date: "2027-02-22", counted: 5000 });
    setNow("2027-02-23", "03:00");
    await postTo("2027-02-22");
    expect((await entries("2027-02-22")).filter(e => e.includes("card_refund"))).toEqual(["post card_refund 1250:-113.00 2200:13.00 4900:100.00"]);
    const { salesBook } = await import("../lib/reports/vatReturn");
    const book = await salesBook("2027-02-13", "2027-03-14");
    expect(book.find(l => l.kind === "refund")).toMatchObject({ ref: `Card refund #${cr.cardRefundIds[0]}`, vat: -13, taxable: -100, total: -113 });
    const bookVat = r2(book.reduce((t, l) => t + l.vat, 0));
    const led = r2(Number((await q(`SELECT COALESCE(SUM(l.credit - l.debit), 0) AS n FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE l.account_code = '2200' AND e.entry_date BETWEEN '2027-02-13' AND '2027-03-14'`))[0].n));
    expect(bookVat).toBe(52 - 13);
    expect(bookVat).toBe(led);
  });
});

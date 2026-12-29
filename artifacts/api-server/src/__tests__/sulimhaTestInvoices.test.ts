// ird-guards (owner, 2026-12-29): an app invoice issued before Sulimha's go-live date (every one while it is empty) is a test
// and never reaches Sulimha's ledger: not by the day's posting, not by the opening balances, not through a credit note made
// after the go-live. Paper invoices post nothing. Money does post. The real routes, PGlite; the books start 2027-01-15.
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

import { usersTable, cafeTablesTable, hotelChannelsTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "", channel = 0;
const tokens: Record<string, string> = {}, ids: Record<string, number> = {}, room: Record<string, number> = {};
const USERS = [["admin", "admin"], ["acct", "accountant"], ["rec", "reception"]];
async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
const ok = async (who: string, method: string, path: string, body?: unknown) => { const r = await api(who, method, path, body); expect(r.status, `${method} ${path}: ${JSON.stringify(r.body)}`).toBeLessThan(300); return r.body; };
async function at(day: string) {
  vi.setSystemTime(new Date(`${day}T03:00:00Z`));
  const { signToken } = await import("../lib/auth");
  for (const [username, role] of USERS) tokens[username] = signToken({ id: ids[username], username, role, tokenVersion: 0 });
}
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
const book = async (n: string, arrival: string, departure: string, rate: number) => (await ok("admin", "POST", "/hotel/reservations", { tableId: room[n], guestName: `Guest ${n}`, arrival, departure, adults: 1, rate, channelId: channel })).id as number;
const invoice = (id: number) => ok("rec", "POST", `/hotel/reservations/${id}/invoice`, {});
const pay = (id: number, amount: number) => ok("rec", "POST", `/hotel/reservations/${id}/payments`, { kind: "deposit", mode: "cash", amount });
const post = async (day: string) => { const p = await ok("acct", "POST", `/hotel/books/days/${day}/post`, {}); expect(p.checks.filter((c: any) => !c.agrees), day).toEqual([]); return p; };
const bal = async (code: string) => Math.round(100 * Number((await q(`SELECT COALESCE(SUM(jl.debit - jl.credit), 0) AS n FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id WHERE je.book = 'sulimha' AND jl.account_code = '${code}'`))[0].n)) / 100;
const documents = async () => (await q(`SELECT source_ref FROM journal_entries WHERE book = 'sulimha' AND source_type IN ('hotel_invoice', 'hotel_credit_note') ORDER BY id`)).map(e => e.source_ref);
const paper = (paperNo: string, invoiceDate: string) => ok("acct", "POST", "/hotel/books/paper-invoices", { kind: "invoice", paperNo, invoiceDate, buyerName: "Guest", taxable: 5000, nonTaxable: 0, vat: 650 });
const goLive = (d: string | null) => api("admin", "PATCH", "/hotel/settings", { sulimhaGoLiveDate: d });

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  ctx = await freshDb();
  for (const [i, n] of ["101", "102", "103", "104"].entries()) [{ id: room[n] }] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 100 + i, name: n, token: `t${n}`, isRoom: true }).returning();
  const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
  for (const f of readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f)).sort()) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  for (const [username, role] of USERS) [{ id: ids[username] }] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
  [{ id: channel }] = await ctx.db.select({ id: hotelChannelsTable.id }).from(hotelChannelsTable).where((await import("drizzle-orm")).eq(hotelChannelsTable.code, "direct"));
  await at("2027-01-10");
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  await ok("admin", "PATCH", "/hotel/settings", { sulimhaVatEnabled: true, sulimhaVatStartDate: "2027-01-10", confirm: "SWITCH ON VAT" });
  await ok("acct", "POST", "/hotel/books/chart/approve", {});
}, 300000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("test invoices never reach Sulimha's ledger", () => {
  it("the opening balances: a paid and a part-paid test invoice leave nothing; a deposit for a coming stay is held", async () => {
    ids.paid = await book("101", "2027-01-10", "2027-01-11", 5650);
    expect((await invoice(ids.paid)).invoiceNo).toMatch(/^SD-TI-/);
    await pay(ids.paid, 5650);
    ids.part = await book("102", "2027-01-10", "2027-01-11", 3390);
    await invoice(ids.part); await pay(ids.part, 1000);
    ids.coming = await book("103", "2027-01-20", "2027-01-21", 11300);
    await pay(ids.coming, 2000);
    await paper("P-1", "2027-01-10");
    await at("2027-01-15");
    const o = await ok("acct", "POST", "/hotel/books/opening/fill", {});
    expect(o.lines.map((l: any) => [l.accountCode, l.debit, l.credit])).toEqual([["S2360", 0, 2000]]);
    await ok("acct", "POST", "/hotel/books/opening/confirm", {});
  });

  it("after the books' start, with no go-live date: test invoices and paper invoices post nothing, the money does", async () => {
    ids.after = await book("104", "2027-01-15", "2027-01-16", 5650);
    ids.afterInv = (await invoice(ids.after)).id;
    await pay(ids.after, 5650);
    const s = await ok("rec", "POST", "/hotel/counter-sales", { addVat: false, lines: [{ description: "Scarf", quantity: 1, unitPrice: 1130 }], payments: [{ mode: "nabil_qr", amount: 1130 }] });
    await paper("P-2", "2027-01-15");
    await at("2027-01-16");
    const review = await ok("acct", "GET", "/hotel/books/days/2027-01-15");
    expect(review.canPost).toBe(true);
    const told = review.problems.map((p: any) => p.message).join(" ");
    expect(told).toMatch(/Not posted, test documents \(Sulimha's go-live date is not set\)/);
    expect(told).toContain(s.invoiceNo);
    await post("2027-01-15");
    expect(await documents()).toEqual([]);
    expect([await bal("S4000"), await bal("S4100"), await bal("S2200"), await bal("S1300"), await bal("S1270")]).toEqual([0, 0, 0, 0, 0]);
    expect([await bal("S1100"), await bal("S2360")]).toEqual([5650, -7650]); // the guest's cash, held until the paper invoice's own entry; + the opening's 2,000
    expect(await q(`SELECT DISTINCT source_type FROM journal_entries WHERE book = 'sulimha' AND kind = 'post'`)).toEqual([{ source_type: "hotel_payment" }]); // never a paper invoice
  });

  it("the go-live date never turns a posted day's or the opening's test invoices into real ones", async () => {
    expect((await goLive("2027-01-14")).body.error).toMatch(/on or after that day|posted|Paper invoice/);
    await q(`UPDATE sulimha_paper_invoices SET status = 'void', void_reason = 't', voided_by = 't', voided_at = now()`);
    expect((await goLive("2027-01-15")).body.error).toMatch(/books are posted up to/);
    await pay(ids.part, 2390); // the rest of the old test invoice, paid after the start: money, so it posts
    expect((await goLive("2027-01-17")).status).toBe(200);
  });

  it("from the go-live date invoices post; a test invoice takes no credit note, and one made before that rule still does not", async () => {
    await at("2027-01-17");
    const real = await invoice(ids.coming);
    const refused = await api("acct", "POST", `/hotel/invoices/${ids.afterInv}/credit-notes`, { all: true, reason: "test invoice" });
    expect(refused.status).toBe(400); expect(refused.body.error).toMatch(/is a test invoice/);
    const note = { noteNo: "SD-CN-OLD" };
    await q(`INSERT INTO hotel_credit_notes (invoice_id, note_no, note_date, kind, reason, net, vat, total, created_by) VALUES (${ids.afterInv}, '${note.noteNo}', '2027-01-17', 'full', 'test invoice', 5000, 650, 5650, 'acct')`);
    await at("2027-01-18");
    await post("2027-01-16"); await post("2027-01-17");
    expect(await documents()).toEqual([real.invoiceNo]);
    expect(await documents()).not.toContain(note.noteNo);
    expect([await bal("S4000"), await bal("S2200"), await bal("S1300")]).toEqual([-10000, -1300, 9300]); // 11,300 less the 2,000 deposit
    expect(await bal("S2360")).toBe(-(5650 + 2390));
    expect((await goLive(null)).body.error).toMatch(/books are posted up to/); // nor back into tests
  });
});

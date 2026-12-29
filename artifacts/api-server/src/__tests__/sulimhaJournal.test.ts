// sulimha-journal (owner's brief 2026-12-29; docs/design/sulimha-purchases-posting.md step 4): the general journal in Sulimha's
// own books, the monthly paper-invoice summary beside it (migration 084's payment method), and no credit note on a test
// invoice. The real routes with every migration run; the books start 2027-01-15 (1 Magh 2083).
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
import { eq } from "drizzle-orm";
import { freshDb } from "./pgliteDb";
import { PAPER_METHODS } from "../lib/sulimhaPaper";
import { isTestInvoice } from "../lib/hotelFolio";

let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "", channel = 0;
const tokens: Record<string, string> = {}, ids: Record<string, number> = {}, room: Record<string, number> = {};
const USERS = [["admin", "admin"], ["acct", "accountant"], ["sup", "supervisor"], ["rec", "reception"]];
const MIG = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
const m084 = readFileSync(`${MIG}084_paper_invoice_payment.sql`, "utf8");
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
const J = "/hotel/books/journals";
const two = (amount: number) => [{ accountCode: "S1200", debit: amount, credit: 0 }, { accountCode: "S4000", debit: 0, credit: amount }];
const count = async () => Number((await q("SELECT count(*) AS n FROM journal_entries"))[0].n);
const paper = (b: Record<string, unknown>) => ok("acct", "POST", "/hotel/books/paper-invoices", { kind: "invoice", buyerName: "Guest", nonTaxable: 0, ...b });

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  ctx = await freshDb();
  for (const [i, n] of ["101", "102"].entries()) [{ id: room[n] }] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 100 + i, name: n, token: `t${n}`, isRoom: true }).returning();
  for (const f of readdirSync(MIG).filter(f => /^\d{3}_.*\.sql$/.test(f)).sort()) await ctx.client.exec(readFileSync(MIG + f, "utf8"));
  holder.db = ctx.db;
  for (const [username, role] of USERS) [{ id: ids[username] }] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
  [{ id: channel }] = await ctx.db.select({ id: hotelChannelsTable.id }).from(hotelChannelsTable).where(eq(hotelChannelsTable.code, "direct"));
  await at("2027-01-16");
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 300000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("migration 084", () => {
  it("runs again without a change, and on a table without the column; refuses an unknown method", async () => {
    await ctx.client.exec(m084);
    await ctx.client.exec("ALTER TABLE sulimha_paper_invoices DROP COLUMN payment_method");
    await ctx.client.exec(m084); await ctx.client.exec(m084);
    expect(await q("SELECT data_type, is_nullable FROM information_schema.columns WHERE table_name = 'sulimha_paper_invoices' AND column_name = 'payment_method'")).toEqual([{ data_type: "text", is_nullable: "YES" }]);
    const def = (await q("SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = 'sulimha_paper_invoices_payment_chk'"));
    expect(def).toHaveLength(1);
    expect([...def[0].d.matchAll(/'(\w+)'/g)].map((m: any) => m[1])).toEqual(Object.keys(PAPER_METHODS)); // the database's list is the app's
  });
  it("the web form's list is the API's", () => {
    const src = readFileSync(fileURLToPath(new URL("../../../lhc-cafe/src/components/hotel/SulimhaPaperInvoices.tsx", import.meta.url)), "utf8");
    const list = src.match(/const PAID[^=]*= (\[\[.*\]\]);/)![1];
    expect(JSON.parse(list)).toEqual(Object.entries(PAPER_METHODS).map(([k, m]) => [k, m.label]));
  });
});

describe("the general journal", () => {
  it("needs the approved chart, a date the books can take, a reason and balanced lines; a refusal writes nothing", async () => {
    const before = await count();
    const no = async (b: any, re: RegExp) => { const r = await api("acct", "POST", J, b); expect(r.status, JSON.stringify(r.body)).toBe(400); expect(r.body.error).toMatch(re); };
    const good = { date: "2027-01-15", reason: "Paper invoices", lines: two(100) };
    await no(good, /not approved yet/);
    await ok("acct", "POST", "/hotel/books/chart/approve", {});
    await no({ ...good, date: "" }, /Enter the journal's date/);
    await no({ ...good, date: "2027-01-17" }, /future/);
    await no({ ...good, date: "2027-01-14" }, /books start on .*opening balances/);
    await no({ ...good, reason: "  " }, /what the journal is for/);
    await no({ ...good, lines: [{ accountCode: "S1200", debit: 100 }, { accountCode: "S4000", credit: 99.99 }] }, /./);
    await no({ ...good, lines: [] }, /./);
    await no({ ...good, lines: [{ accountCode: "S1200", debit: -5 }, { accountCode: "S4000", credit: -5 }] }, /rupees and paisa/);
    await no({ ...good, lines: [{ accountCode: "1200", debit: 5 }, { accountCode: "S4000", credit: 5 }] }, /./); // LHC's account
    await no({ ...good, lines: [{ accountCode: "S1300", debit: 5 }, { accountCode: "S4000", credit: 5 }] }, /./); // whose debt?
    await no({ ...good, billId: 999 }, /purchase bill was not found/);
    expect(await count()).toBe(before);
  });

  it("posts into Sulimha's book only, with who and when, a guest's name on their account, and once on a double tap", async () => {
    const r = await ok("admin", "POST", "/hotel/reservations", { tableId: room["101"], guestName: "Maya Rai", arrival: "2027-01-16", departure: "2027-01-17", adults: 1, rate: 5650, channelId: channel });
    ids.res = r.id;
    const o = await ok("acct", "GET", "/hotel/books/journal-options");
    const guest = o.guests.find((g: any) => g.name === "Maya Rai");
    expect(o.accounts.map((a: any) => a.code)).toEqual(expect.arrayContaining(["S1200", "S2360", "S4000"]));
    expect(o.accounts.every((a: any) => a.code.startsWith("S"))).toBe(true);
    const body = { date: "2027-01-15", reason: "Paper invoices of Magh 2083", lines: [{ accountCode: "S2360", customerId: guest.id, debit: 1130 }, { accountCode: "S4000", credit: 1000 }, { accountCode: "S2200", credit: 130 }] };
    const e = await ok("acct", "POST", J, body);
    ids.j = e.id;
    expect(e.entryNo).toMatch(/^S-JV/);
    expect((await api("acct", "POST", J, body)).status).toBe(409);
    const { journals } = await ok("acct", "GET", `${J}?from=2027-01-15&to=2027-01-16`);
    expect(journals).toHaveLength(1);
    expect(journals[0]).toMatchObject({ entryNo: e.entryNo, day: "2027-01-15", reason: body.reason, createdBy: "acct", total: 1130, canReverse: true, reversal: false });
    expect(journals[0].lines.map((l: any) => [l.accountCode, l.debit, l.credit, l.party])).toEqual([["S2360", 1130, 0, "Maya Rai"], ["S4000", 0, 1000, null], ["S2200", 0, 130, null]]);
    expect(await q("SELECT DISTINCT book, kind FROM journal_entries")).toEqual([{ book: "sulimha", kind: "manual" }]);
    expect((await q("SELECT what FROM activity_log WHERE what LIKE 'Posted Sulimha journal%'"))).toHaveLength(1);
    await expect(ctx.client.query(`UPDATE journal_entries SET narration = 'x' WHERE id = ${e.id}`)).rejects.toThrow();
    await expect(ctx.client.query(`DELETE FROM journal_entries WHERE id = ${e.id}`)).rejects.toThrow();
  });

  it("a wrong one is reversed once, with a reason, never before its own day", async () => {
    const rev = (b: any) => api("acct", "POST", `${J}/${ids.j}/reverse`, b);
    expect((await rev({ reason: "" })).status).toBe(400);
    expect((await rev({ reason: "x", date: "2027-01-14" })).status).toBe(400);
    const r = await rev({ reason: "wrong guest" });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect((await rev({ reason: "again" })).status).toBeGreaterThanOrEqual(400);
    expect((await api("acct", "POST", `${J}/${r.body.id}/reverse`, { reason: "x" })).status).toBe(400); // a reversal is not reversed
    expect((await api("acct", "POST", `${J}/99999/reverse`, { reason: "x" })).status).toBe(404);
    const { journals } = await ok("acct", "GET", `${J}?from=2027-01-15&to=2027-01-16`);
    expect(journals.map((j: any) => [j.reversal, j.canReverse, j.reversedBy])).toEqual([[true, false, null], [false, false, r.body.entryNo]]);
    expect(await q(`SELECT account_code FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.book = 'sulimha' GROUP BY 1 HAVING SUM(debit) <> SUM(credit)`)).toEqual([]);
  });

  it("the permission: the admin and the accountant by default; reception and a supervisor are refused", async () => {
    for (const who of ["sup", "rec"]) {
      expect((await api(who, "POST", J, { date: "2027-01-16", reason: "x", lines: two(1) })).status, who).toBe(403);
      expect((await api(who, "GET", J)).status, who).toBe(403);
    }
    expect((await api("admin", "POST", J, { date: "2027-01-16", reason: "By the admin", lines: two(1) })).status).toBe(201);
  });
  it("the admin gives it to a role in the role editor, and takes it away", async () => {
    const [{ id }] = await ctx.db.insert(usersTable).values({ username: "clerk", passwordHash: "x", role: "staff" }).returning(); ids.clerk = id;
    const role = await ok("admin", "POST", "/auth/roles", { name: "Books clerk" });
    await q(`UPDATE users SET role = '${role.key}' WHERE id = ${id}`);
    const { signToken } = await import("../lib/auth"); tokens.clerk = signToken({ id, username: "clerk", role: role.key, tokenVersion: 0 });
    const grant = async (name: string, acts: string[]) => { const b = await ok("admin", "POST", "/auth/bundles", { name, grants: { hotel_books: acts } }); await ok("admin", "PUT", `/auth/roles/${role.key}/bundles`, { bundleIds: [b.id], confirmWarnings: true }); };
    const post = async (reason: string) => (await api("clerk", "POST", J, { date: "2027-01-16", reason, lines: two(2) })).status;
    await grant("Books, read", ["view"]);
    expect((await api("clerk", "GET", J)).status).toBe(200); expect(await post("no")).toBe(403);
    await grant("Books, journals", ["view", "sulimha_journal"]);
    expect(await post("yes")).toBe(201);
    await grant("Books, read again", ["view"]);
    expect(await post("no more")).toBe(403);
  });

  it("a locked day refuses a journal and a reversal, and says what to do", async () => {
    await ok("acct", "POST", "/hotel/books/opening/fill", {}); await ok("acct", "POST", "/hotel/books/opening/confirm", {});
    await ok("acct", "POST", "/hotel/books/days/2027-01-15/post", {});
    await at("2027-01-25");
    const r = await api("acct", "POST", J, { date: "2027-01-15", reason: "late", lines: two(10) });
    expect(r.status).toBe(400); expect(r.body.error).toMatch(/is locked in Sulimha's books\. Date the journal on an open day/);
    expect((await api("acct", "POST", J, { date: "2027-01-25", reason: "For 15 Jan", lines: two(10) })).status).toBe(201);
  });
});

describe("the month's paper invoices added up", () => {
  it("by VAT rate and by payment, credit notes negative, voids out, an old line 'Not recorded'; it posts nothing", async () => {
    const before = await count();
    await paper({ paperNo: "A1", invoiceDate: "2027-01-20", taxable: 5000, vat: 650, paymentMethod: "cash" });
    await paper({ paperNo: "A2", invoiceDate: "2027-01-21", taxable: 1000, nonTaxable: 200, vat: 130, paymentMethod: "nabil_pos" });
    await paper({ paperNo: "A3", invoiceDate: "2027-01-21", taxable: 100, vat: 10 }); // an older screen, and an odd VAT
    await paper({ kind: "credit_note", againstNo: "A1", paperNo: "C1", invoiceDate: "2027-01-22", taxable: 1000, vat: 130, paymentMethod: "cash" });
    const v = await paper({ paperNo: "A4", invoiceDate: "2027-01-22", taxable: 9999, vat: 1299.87, paymentMethod: "cash" });
    await ok("acct", "POST", `/hotel/books/paper-invoices/${v.id}/void`, { reason: "spoiled" });
    await paper({ paperNo: "A0", invoiceDate: "2027-01-14", taxable: 700, vat: 91, paymentMethod: "cash" }); // Poush
    expect((await api("acct", "POST", "/hotel/books/paper-invoices", { kind: "invoice", paperNo: "A9", invoiceDate: "2027-01-20", buyerName: "G", taxable: 1, nonTaxable: 0, vat: 0.13, paymentMethod: "bitcoin" })).status).toBe(400);
    const s = await ok("acct", "GET", "/hotel/books/paper-summary?year=2083&month=10");
    expect(s.byRate.map((x: any) => [x.kind, x.label, x.count, x.taxable, x.nonTaxable, x.vat, x.total])).toEqual([
      ["invoice", "VAT 13%", 3, 6100, 0, 790, 6890], ["invoice", "No VAT", 1, 0, 200, 0, 200], ["credit_note", "VAT 13%", 1, -1000, 0, -130, -1130]]);
    expect(s.byMethod.map((x: any) => [x.kind, x.label, x.account, x.total])).toEqual([
      ["invoice", "Cash", "S1100", 5650], ["invoice", "Nabil POS", "S1250", 1330], ["invoice", "Not recorded", null, 110], ["credit_note", "Cash", "S1100", -1130]]);
    expect(s.total).toMatchObject({ count: 4, taxable: 5100, nonTaxable: 200, vat: 660, total: 5960 });
    expect(s.oddVat).toEqual(["A3"]);
    expect((await api("acct", "GET", "/hotel/books/paper-summary?year=2083&month=13")).status).toBe(400);
    expect((await api("rec", "GET", "/hotel/books/paper-summary?year=2083&month=10")).status).toBe(403);
    expect(await count()).toBe(before);
  });
});

describe("no credit note on a test invoice", () => {
  it("the rule: before the go-live date, or any while it is empty", () => {
    expect([isTestInvoice("2027-01-26", null), isTestInvoice("2027-01-25", "2027-01-26"), isTestInvoice("2027-01-26", "2027-01-26")]).toEqual([true, true, false]);
  });
  it("refused with a clear message before and after the go-live; one made earlier lowers no upload file; a real one is allowed", async () => {
    const sale = (d: string) => ok("rec", "POST", "/hotel/counter-sales", { addVat: false, lines: [{ description: d, quantity: 1, unitPrice: 1130 }], payments: [{ mode: "cash", amount: 1130 }] });
    const credit = (id: number) => api("acct", "POST", `/hotel/invoices/${id}/credit-notes`, { all: true, reason: "test", refundMethod: "cash" });
    const t = await sale("Scarf");
    const a = await credit(t.id);
    expect(a.status).toBe(400); expect(a.body.error).toMatch(/is a test invoice\. .*count in no VAT return.*paper credit note/);
    await at("2027-01-26");
    await ok("admin", "PATCH", "/hotel/settings", { sulimhaGoLiveDate: "2027-01-26" });
    expect((await credit(t.id)).status).toBe(400);
    expect(await q("SELECT id FROM hotel_credit_notes")).toEqual([]);
    const real = await sale("Bowl");
    const flags = Object.fromEntries((await ok("acct", "GET", "/hotel/counter-sales?from=2027-01-25&to=2027-01-26")).sales.map((s: any) => [s.invoiceNo, s.test]));
    expect(flags).toEqual({ [t.invoiceNo]: true, [real.invoiceNo]: false });

    // a note made on a test invoice before this rule, dated after the go-live
    await q(`INSERT INTO hotel_credit_notes (invoice_id, note_no, note_date, kind, reason, net, vat, total, created_by) VALUES (${t.id}, 'SD-CN-OLD', '2027-01-26', 'full', 'old', 1000, 130, 1130, 'x')`);
    const { salesUploadLines } = await import("../lib/reports/irdUpload");
    const up: any = await salesUploadLines(2083, 10, ctx.db);
    const nos = JSON.stringify(up);
    expect(nos).toContain(real.invoiceNo); expect(nos).not.toContain("SD-CN-OLD"); expect(nos).not.toContain(t.invoiceNo);
    const c = await credit(real.id);
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    expect(JSON.stringify(await salesUploadLines(2083, 10, ctx.db))).toContain(c.body.noteNo);
  });
});

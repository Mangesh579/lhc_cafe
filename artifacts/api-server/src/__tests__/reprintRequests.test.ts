// Reprint approval (owner's brief 2027-01-02, migration 085): every document with a numbered reprint is asked for, approved and
// printed the same way. Each print route with no approval, a waiting, approved, used, rejected, cancelled and expired one,
// someone else's and another bill's; the payloads an older till sends; permissions; one approval printed from two devices
// at once (also in pnpm test:pg, on separate connections). The real clock.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});
vi.mock("../middlewares/rateLimit", async (importOriginal) => ({ ...await importOriginal<object>(), generalRateLimiter: (_q: unknown, _s: unknown, next: () => void) => next() }));

import { usersTable, ordersTable, orderItemsTable, orderPaymentsTable, cafeTablesTable, menuItemsTable } from "@workspace/db";
import { nepalDay } from "../lib/ledgerData";
import { ACTIONS, AREA, LOCKED, ROUTE_ACCESS, SENSITIVE_ACTIONS, GRID_ROLES, clearAccessCache } from "../lib/access";
import { freshDb } from "./pgliteDb";

const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
const M085 = readFileSync(dir + "085_reprint_requests.sql", "utf8");
const TODAY = nepalDay(new Date());
const plus = (n: number) => new Date(Date.parse(`${TODAY}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "", latte = 0;
const tokens: Record<string, string> = {}, uid: Record<string, number> = {}, rooms: number[] = [];
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
const num = async (s: string) => Number((await q(s))[0].n);

async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  const json = (r.headers.get("content-type") ?? "").includes("json");
  return { status: r.status, pdf: (r.headers.get("content-type") ?? "").includes("pdf"), body: json ? await r.json() : Buffer.from(await r.arrayBuffer()) as any };
}
const ok = async (who: string, method: string, path: string, body?: unknown) => { const r = await api(who, method, path, body); expect(r.status, `${path}: ${JSON.stringify(r.body).slice(0, 300)}`).toBeLessThan(300); return r.body; };
async function cafeBill(extra: Record<string, unknown> = {}, paid = true) {
  const [o] = await ctx.db.insert(ordersTable).values({ totalAmount: "250", paymentMethod: "cash", paymentStatus: paid ? "paid" : "pending", orderStatus: paid ? "completed" : "pending", billType: "pan",
    paidAt: paid ? new Date() : null, invoiceNumber: paid ? `T-${randomUUID().slice(0, 8)}` : null, createdBy: "staff", ...extra } as any).returning();
  await ctx.db.insert(orderItemsTable).values({ orderId: o.id, menuItemId: latte, quantity: 1, unitPrice: "250", subtotal: "250", kotNumber: 1 } as any);
  if (paid) await ctx.db.insert(orderPaymentsTable).values({ orderId: o.id, mode: "cash", amount: "250", paidAt: new Date() } as any);
  return o.id as number;
}

// Every document with a numbered reprint: two of each, its print route, and the body an older till or open tab sends
type Doc = { type: string; path: (id: number) => string; old: Record<string, unknown>; ids: number[] };
const DOCS: Doc[] = [
  { type: "cafe_bill", path: id => `/orders/${id}/print-log`, old: { billType: "pan", reason: "Customer lost the bill" }, ids: [] },
  { type: "invoice", path: id => `/hotel/invoices/${id}/print`, old: { reason: "guest lost it" }, ids: [] },
  { type: "credit_note", path: id => `/hotel/credit-notes/${id}/print`, old: { reason: "guest lost it" }, ids: [] },
  { type: "receipt", path: id => `/hotel/payments/${id}/print`, old: { reason: "guest lost it" }, ids: [] },
  { type: "settlement", path: id => `/hotel/platform-settlements/${id}/print`, old: { reason: "torn" }, ids: [] },
  { type: "commission_payment", path: id => `/hotel/commissions/${id}/print`, old: { reason: "torn" }, ids: [] },
  { type: "device_settlement", path: id => `/hotel/device-settlements/${id}/print`, old: { reason: "torn" }, ids: [] },
];
const doc = (t: string) => DOCS.find(d => d.type === t)!;
const ask = (who: string, type: string, docId: number, more: Record<string, unknown> = {}) => api(who, "POST", "/reprint-requests", { docType: type, docId, reasonCode: "lost", ...more });
const asked = async (who: string, type: string, docId: number) => { const r = await ask(who, type, docId); expect(r.status, JSON.stringify(r.body)).toBe(201); return r.body.id as number; };
const approve = (id: number, who = "admin") => api(who, "POST", `/reprint-requests/${id}/approve`, {});
const approved = async (who: string, type: string, docId: number) => { const id = await asked(who, type, docId); expect((await approve(id)).status).toBe(200); return id; };
const status = async (who: string, id: number) => (await ok(who, "GET", "/reprint-requests/mine")).requests.find((r: any) => r.id === id)?.status;
const copies = (d: Doc, id: number) => d.type === "cafe_bill" ? q(`SELECT copy_no, reason, printed_by FROM bill_print_logs WHERE order_id = ${id} ORDER BY copy_no`)
  : q(`SELECT copy_no, reason, printed_by FROM hotel_print_log WHERE doc_type = '${d.type}' AND doc_id = ${id} ORDER BY copy_no`);

beforeAll(async () => {
  ctx = await freshDb();
  const files = readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f) && f >= "013").sort();
  for (const f of files.filter(f => f < "019")) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  for (const [i, name] of ["103", "104", "105"].entries()) rooms.push((await ctx.db.insert(cafeTablesTable).values({ tableNumber: 100 + i, name, token: `r${name}`, isRoom: true } as any).returning())[0].id);
  for (const f of files.filter(f => f >= "019" && f < "085")) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  await ctx.client.exec(`INSERT INTO access_bundles (name, created_by) VALUES ('Till', 'admin')`); // the admin's own bundle, from before 085
  await ctx.client.exec(M085); await ctx.client.exec(M085);
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const [username, role] of [["admin", "admin"], ["boss2", "admin"], ["acct", "accountant"], ["acct2", "accountant"], ["sup", "supervisor"], ["staff", "staff"], ["chef", "head_chef"], ["bar", "head_barista"], ["desk", "reception"], ["hk", "housekeeping"], ["ird", "ird"]]) {
    const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
    uid[username] = u.id; tokens[username] = signToken({ id: u.id, username, role, tokenVersion: 0 });
  }
  [{ id: latte }] = await ctx.db.insert(menuItemsTable).values({ name: "Latte", price: "250" } as any).returning();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;

  await q(`UPDATE hotel_settings SET sulimha_go_live_date = '${TODAY}'`);
  const [ota] = await q(`INSERT INTO hotel_channels (code, name, kind) VALUES ('test_ota', 'Test OTA', 'ota') RETURNING id`);
  for (const n of [0, 1]) {
    doc("cafe_bill").ids.push(await cafeBill());
    const b = (await ok("admin", "POST", "/hotel/reservations", { tableId: rooms[n], guestName: `Guest ${n}`, arrival: TODAY, departure: plus(1), adults: 1, rate: 5000 })).id;
    doc("receipt").ids.push((await ok("desk", "POST", `/hotel/reservations/${b}/payments`, { kind: "deposit", mode: "cash", amount: 1000 })).id);
    await ok("desk", "POST", `/hotel/reservations/${b}/invoice`, {});
    const [inv] = await q(`SELECT i.id, l.id AS line FROM hotel_invoices i JOIN hotel_invoice_lines l ON l.invoice_id = i.id WHERE i.reservation_id = ${b}`);
    doc("invoice").ids.push(inv.id);
    await ok("acct", "POST", `/hotel/invoices/${inv.id}/credit-notes`, { reason: "Goodwill", lines: [{ lineId: inv.line, amount: 100 }] });
    doc("credit_note").ids.push((await q(`SELECT id FROM hotel_credit_notes WHERE invoice_id = ${inv.id}`))[0].id);
    const [s] = await q(`INSERT INTO hotel_platform_settlements (channel_id, received_as, bank, day, amount_received, settlement_no, created_by) VALUES (${ota.id}, 'full', 'hbl', '${TODAY}', 100, 'SD-ST-T-${n}', 'acct') RETURNING id`);
    await q(`INSERT INTO hotel_platform_settlement_lines (settlement_id, reservation_id, booking_amount) VALUES (${s.id}, ${b}, 100)`);
    doc("settlement").ids.push(s.id);
    doc("commission_payment").ids.push((await q(`INSERT INTO hotel_commissions (reservation_id, channel_id, month, amount, mode, due_day, status, paid_day, paid_bank, paid_by, paid_at, payment_no, paid_currency, paid_npr, paid_fx_difference, created_by)
      VALUES (${b}, ${ota.id}, '${TODAY.slice(0, 7)}', 50, 'full_pay_bill_later', '${TODAY}', 'paid', '${TODAY}', 'nabil', 'acct', now(), 'SD-CP-T-${n}', 'NPR', 50, 0, 'acct') RETURNING id`))[0].id);
    doc("device_settlement").ids.push((await q(`INSERT INTO hotel_device_settlements (settlement_no, device, sales_day, gross, fee, net_received, bank, received_day, created_by) VALUES ('SD-DS-T-${n}', 'nabil_pos', '${plus(-1 - n)}', 300, 8.25, 291.75, 'nabil', '${TODAY}', 'acct') RETURNING id`))[0].id);
  }
}, 240000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); }, 120000);

describe("migration 085", () => {
  it("insert-only guards, the two settings, and the admin's own bundles given the request once (never again after an untick)", async () => {
    expect((await q(`SELECT tgname FROM pg_trigger WHERE tgrelid = 'reprint_requests'::regclass AND NOT tgisinternal ORDER BY 1`)).map(r => r.tgname)).toEqual(["reprint_requests_no_truncate", "reprint_requests_row_history"]);
    await expect(q("TRUNCATE reprint_requests")).rejects.toThrow();
    expect(await q(`SELECT key, value FROM accounting_choices WHERE key LIKE 'reprint%' ORDER BY key`)).toEqual([{ key: "reprint_prints_allowed", value: "1" }, { key: "reprint_valid_hours", value: "24" }]);
    const [b] = await q(`SELECT id FROM access_bundles WHERE name = 'Till'`);
    expect(await q(`SELECT area, action FROM access_bundle_actions WHERE bundle_id = ${b.id}`)).toEqual([{ area: "reprints", action: "reprint_request" }]);
    expect(await q(`SELECT area, level FROM access_bundle_areas WHERE bundle_id = ${b.id}`)).toEqual([{ area: "reprints", level: "view" }]);
    await q(`DELETE FROM access_bundle_actions WHERE bundle_id = ${b.id}`); await q(`DELETE FROM access_bundle_areas WHERE bundle_id = ${b.id}`);
    await ctx.client.exec(M085);
    expect(await num(`SELECT count(*) AS n FROM access_bundle_areas WHERE bundle_id = ${b.id}`)).toBe(0);
  });
  it("the database refuses a half-filled event, a second decision and a second print of the same number", async () => {
    const ev = (cols: string, vals: string) => q(`INSERT INTO reprint_requests (made_by_id, made_by, made_role, ${cols}) VALUES (1, 'x', 'staff', ${vals}) RETURNING id`);
    await expect(ev("event, doc_type, doc_id, doc_no", "'requested', 'cafe_bill', 900001, 'X'")).rejects.toThrow();
    const [r] = await ev("event, doc_type, doc_id, doc_no, reason_code, reason", "'requested', 'cafe_bill', 900001, 'X', 'lost', 'lost'");
    await expect(ev("event, request_id, valid_until, prints_allowed", `'approved', ${r.id}, now(), 6`)).rejects.toThrow();
    await expect(ev("event, request_id", `'approved', ${r.id}`)).rejects.toThrow();
    await ev("event, request_id", `'rejected', ${r.id}`);
    await expect(ev("event, request_id", `'cancelled', ${r.id}`)).rejects.toThrow();
    await ev("event, request_id, print_no, copy_no", `'printed', ${r.id}, 1, 1`);
    await expect(ev("event, request_id, print_no, copy_no", `'printed', ${r.id}, 1, 2`)).rejects.toThrow();
  });
});

describe("permissions", () => {
  it("everyone may ask, the admin reprints directly and approves, and both are sensitive boxes an admin can give", () => {
    const a = AREA.get("reprints")!;
    expect(a.view).toEqual([...GRID_ROLES]);
    expect(a.acts).toEqual({ reprint_request: [...GRID_ROLES], reprint_direct: [], reprint_approve: [] });
    expect([ACTIONS.reprint_request.label, ACTIONS.reprint_direct.label, ACTIONS.reprint_approve.label]).toEqual(["Request a bill reprint", "Reprint without approval", "Approve bill reprints"]);
    expect(SENSITIVE_ACTIONS).toEqual(expect.arrayContaining(["reprint_direct", "reprint_approve"]));
    expect(LOCKED.map(l => l.what)).not.toContain("Reprints and the print log");
    expect(ROUTE_ACCESS["POST /reprint-requests/:id/approve"]).toEqual({ areas: ["reprints"], action: "reprint_approve" });
  });
  it("the approver's list and decisions are refused to everyone else; the IRD login reaches nothing", async () => {
    for (const who of ["acct", "sup", "staff", "chef", "bar", "desk", "hk"]) {
      expect([who, (await api(who, "GET", "/reprint-requests")).status]).toEqual([who, 403]);
      expect([who, (await approve(1, who)).status]).toEqual([who, 403]);
      expect([who, (await api(who, "GET", "/reprint-requests/mine")).status]).toEqual([who, 200]);
    }
    expect((await api("ird", "GET", "/reprint-requests/mine")).status).toBe(403);
    expect((await ask("ird", "invoice", doc("invoice").ids[0])).status).toBe(403);
  });
  it("a person asks only for a bill they can open", async () => {
    expect((await ask("staff", "invoice", doc("invoice").ids[0])).status).toBe(403);
    expect((await ask("hk", "cafe_bill", doc("cafe_bill").ids[0])).status).toBe(403);
    expect((await ask("desk", "cafe_bill", doc("cafe_bill").ids[0])).status).toBe(403); // not a guest's bill
    expect((await ask("desk", "settlement", doc("settlement").ids[0])).status).toBe(403);
  });
});

describe("asking", () => {
  it("needs a reason from the list, words for Other, a real paid bill, and a document that was printed before", async () => {
    const id = doc("cafe_bill").ids[0];
    expect((await ask("staff", "cafe_bill", id, { reasonCode: "" })).body.error).toMatch(/Choose the reason/);
    expect((await ask("staff", "cafe_bill", id, { reasonCode: "other", reason: " " })).body.error).toMatch(/Write the reason/);
    expect((await ask("staff", "nonsense", id)).status).toBe(400);
    expect((await ask("staff", "toString", id)).status).toBe(400);
    expect((await ask("staff", "cafe_bill", 987654)).status).toBe(404);
    expect((await ask("staff", "cafe_bill", await cafeBill({}, false))).body.error).toBe("Only a paid bill can be reprinted.");
    expect((await ask("acct", "invoice", doc("invoice").ids[0])).body.error).toMatch(/not printed yet/);
    expect((await ask("admin", "cafe_bill", id)).body.error).toMatch(/without asking/);
  });
  it("one open request per bill and person; cancelled, it can be asked again; two taps with one number ask once", async () => {
    const id = await cafeBill();
    const r = await asked("staff", "cafe_bill", id);
    expect((await ask("staff", "cafe_bill", id)).status).toBe(409);
    await asked("bar", "cafe_bill", id); // another person has their own
    expect((await api("bar", "POST", `/reprint-requests/${r}/cancel`, {})).status).toBe(404);
    expect((await api("staff", "POST", `/reprint-requests/${r}/cancel`, {})).body.status).toBe("cancelled");
    expect((await approve(r)).status).toBe(409);
    const requestId = randomUUID();
    const two = await Promise.all([0, 1].map(() => ask("staff", "cafe_bill", id, { requestId, reasonCode: "other", reason: "Wet paper" })));
    expect(two.map(x => x.status)).toEqual([201, 201]);
    expect(two[0].body.id).toBe(two[1].body.id);
    expect(two[0].body).toMatchObject({ status: "pending", reason: "Wet paper", askedBy: "staff", docLabel: "Café bill" });
  });
  it("two devices asking at the same moment make one open request", async () => {
    const id = await cafeBill();
    expect((await Promise.all([ask("staff", "cafe_bill", id), ask("staff", "cafe_bill", id)])).map(r => r.status).sort()).toEqual([201, 409]);
  });
});

describe.each(DOCS)("$type: the print route", (d) => {
  const print = (who: string, body: Record<string, unknown> = {}, n = 0) => api(who, "POST", d.path(d.ids[n]), body);
  it("refuses without an approval, prints once with one, and logs who, the reason and the copy number", async () => {
    if (d.type !== "cafe_bill") for (const n of [0, 1]) expect((await print("acct", {}, n)).status).toBe(200); // the original, free as before
    const start = (await copies(d, d.ids[0])).length;
    // an older till: the accountant is refused as before, and a typed reason does not help
    for (const body of [{}, d.old]) expect((await print("acct", body)).status).toBe(403);
    const id = await asked("acct", d.type, d.ids[0]);
    expect((await print("acct")).status).toBe(403); // waiting
    expect((await approve(id)).body).toMatchObject({ status: "approved", decidedBy: "admin", printsAllowed: 1, prints: 0 });
    expect((await print("acct2")).status).toBe(403); // someone else's approval
    expect((await print("acct", {}, 1)).status).toBe(403); // another bill
    expect(await copies(d, d.ids[0])).toHaveLength(start);
    const done = await print("acct");
    expect(done.status).toBe(d.type === "cafe_bill" ? 201 : 200);
    if (d.type !== "cafe_bill") expect(done.pdf).toBe(true); else expect(done.body).toMatchObject({ copyNo: 1, printedBy: "acct" });
    expect((await copies(d, d.ids[0])).at(-1)).toEqual({ copy_no: 1, reason: "The guest lost the bill (approved by admin)", printed_by: "acct" });
    expect(await q(`SELECT print_no, copy_no, made_by FROM reprint_requests WHERE request_id = ${id} AND event = 'printed'`)).toEqual([{ print_no: 1, copy_no: 1, made_by: "acct" }]);
    expect(await status("acct", id)).toBe("used");
    expect((await print("acct")).status).toBe(403); // used
    expect(await copies(d, d.ids[0])).toHaveLength(start + 1);
  });
  it("refuses a rejected, a cancelled and an expired one", async () => {
    const no = await asked("acct", d.type, d.ids[0]);
    expect((await api("admin", "POST", `/reprint-requests/${no}/reject`, { note: "The guest has it" })).body).toMatchObject({ status: "rejected", note: "The guest has it" });
    expect((await print("acct")).status).toBe(403);
    const c = await asked("acct", d.type, d.ids[0]);
    await ok("acct", "POST", `/reprint-requests/${c}/cancel`, {});
    expect((await print("acct")).status).toBe(403);
    const old = await approved("acct", d.type, d.ids[0]);
    await q(`UPDATE reprint_requests SET valid_until = now() - interval '1 minute' WHERE request_id = ${old}`); // as if 24 hours passed
    expect(await status("acct", old)).toBe("expired");
    expect((await print("acct")).status).toBe(403);
    await asked("acct", d.type, d.ids[0]); // and can be asked again
  });
  it("an older till of the admin prints exactly as before: the same body, a reason needed, no approval used", async () => {
    const waiting = await q(`SELECT count(*)::int AS n FROM reprint_requests`);
    const before = (await copies(d, d.ids[0])).length;
    expect((await print("admin")).status).toBe(400);
    const r = await print("admin", d.old);
    expect(r.status).toBe(d.type === "cafe_bill" ? 201 : 200);
    const now = await copies(d, d.ids[0]);
    expect(now).toHaveLength(before + 1);
    expect(now.at(-1)).toMatchObject({ reason: d.old.reason, printed_by: "admin" });
    if (d.type === "cafe_bill") expect(r.body).toEqual({ id: expect.any(Number), orderId: d.ids[0], billType: "pan", reason: d.old.reason, printedBy: "admin", copyNo: now.at(-1).copy_no, createdAt: expect.any(String) });
    expect(await q(`SELECT count(*)::int AS n FROM reprint_requests`)).toEqual(waiting);
  });
  it("two devices at the same moment print once on one approval; a retry with the same number gets the same copy", async () => {
    const id = await approved("acct", d.type, d.ids[1]);
    const before = (await copies(d, d.ids[1])).length;
    const both = await Promise.all([print("acct", { requestId: randomUUID() }, 1), print("acct", { requestId: randomUUID() }, 1)]);
    expect(both.map(r => r.status).sort()).toEqual([d.type === "cafe_bill" ? 201 : 200, 403]);
    expect(await copies(d, d.ids[1])).toHaveLength(before + 1);
    expect(await num(`SELECT count(*) AS n FROM reprint_requests WHERE request_id = ${id} AND event = 'printed'`)).toBe(1);
    // a refused number works once the approval is there, and a lost answer is given again
    const requestId = randomUUID();
    expect((await print("acct", { requestId }, 1)).status).toBe(403);
    await approved("acct", d.type, d.ids[1]);
    const [x, y] = await Promise.all([print("acct", { requestId }, 1), print("acct", { requestId }, 1)]);
    expect([x.status, y.status]).toEqual(d.type === "cafe_bill" ? [201, 201] : [200, 200]);
    expect(d.type === "cafe_bill" ? x.body.copyNo === y.body.copyNo : x.body.equals(y.body)).toBe(true);
    expect(await copies(d, d.ids[1])).toHaveLength(before + 2);
  });
});

describe("deciding", () => {
  it("two admins at once: one decision; the note and who are kept; the activity log has a sentence", async () => {
    const r = await asked("staff", "cafe_bill", await cafeBill());
    const two = await Promise.all([approve(r), api("boss2", "POST", `/reprint-requests/${r}/reject`, {})]);
    expect(two.map(x => x.status).sort()).toEqual([200, 409]);
    expect(await num(`SELECT count(*) AS n FROM reprint_requests WHERE request_id = ${r}`)).toBe(1);
    await vi.waitFor(async () => expect(await num(`SELECT count(*) AS n FROM activity_log WHERE ref_type = 'reprint_request' AND ref_id = '${r}'`)).toBe(2));
  });
  it("the list: pending first, filters, and the signal's counts", async () => {
    const r = await asked("staff", "cafe_bill", await cafeBill());
    const all = await ok("admin", "GET", "/reprint-requests");
    const s = all.requests.map((x: any) => x.status === "pending");
    expect(s.indexOf(false)).toBe(s.lastIndexOf(true) + 1);
    expect(all.people).toEqual(expect.arrayContaining(["staff", "acct"]));
    const some = (await ok("admin", "GET", `/reprint-requests?status=used&docType=invoice&person=acct&from=${TODAY}&to=${TODAY}`)).requests;
    expect(some.length).toBeGreaterThan(0);
    for (const x of some) expect(x).toMatchObject({ status: "used", docType: "invoice", askedBy: "acct" });
    expect((await ok("admin", "GET", `/reprint-requests?from=${plus(1)}`)).requests).toEqual([]);
    expect((await api("admin", "GET", "/reprint-requests?from=x")).status).toBe(400);
    const sig = (await ok("admin", "GET", "/help-tickets/signal")).reprints;
    expect(sig.waiting).toBe(all.requests.filter((x: any) => x.status === "pending").length);
    expect(sig.lastAsked).toBe(r);
    const mine = (await ok("staff", "GET", "/help-tickets/signal")).reprints;
    expect(mine.waiting).toBeNull();
    const ready = mine.ready; await approve(r);
    const after = (await ok("staff", "GET", "/help-tickets/signal")).reprints;
    expect(after.ready).toBe(ready + 1); expect(after.last).toBeGreaterThan(mine.last);
  });
  it("the hours and the prints are the admin's settings, and an approval keeps the ones it was given", async () => {
    expect((await api("acct", "PUT", "/accounting-choices", { reprintPrintsAllowed: 2 })).status).toBe(403);
    expect((await api("admin", "PUT", "/accounting-choices", { reprintPrintsAllowed: 6 })).status).toBe(400);
    await ok("admin", "PUT", "/accounting-choices", { reprintPrintsAllowed: 2, reprintValidHours: 2 });
    const id = await cafeBill(), r = await approved("staff", "cafe_bill", id);
    await ok("admin", "PUT", "/accounting-choices", { reprintPrintsAllowed: 1, reprintValidHours: 24 });
    const [x] = (await ok("staff", "GET", "/reprint-requests/mine")).requests.filter((y: any) => y.id === r);
    expect(x.printsAllowed).toBe(2);
    expect(Math.round((Date.parse(x.validUntil) - Date.parse(x.decidedAt)) / 60000)).toBe(120);
    const prints = [];
    for (let i = 0; i < 3; i++) prints.push((await api("staff", "POST", `/orders/${id}/print-log`, {})).status);
    expect(prints).toEqual([201, 201, 403]);
  });
});

describe("the hotel desk and given permissions", () => {
  it("reception asks for a guest's café bill and gets the bill to print with it", async () => {
    const [st] = await q(`INSERT INTO room_stays (table_id, guest_name, persons, opened_by) VALUES (${rooms[2]}, 'Guest', 1, 'desk') RETURNING id`).catch(async () => q(`SELECT 0 AS id`));
    const [r] = await q(`SELECT id FROM hotel_reservations ORDER BY id LIMIT 1`);
    const stay = st.id || 4242;
    await q(`UPDATE hotel_reservations SET stay_id = ${stay} WHERE id = ${r.id}`);
    const id = await cafeBill({ roomStayId: stay, stayCharge: "extra" });
    expect((await api("desk", "POST", `/orders/${id}/print-log`, { billType: "pan", reason: "x" })).status).toBe(403);
    await approved("desk", "cafe_bill", id);
    const p = await api("desk", "POST", `/orders/${id}/print-log`, { withBill: true });
    expect(p.status).toBe(201);
    expect(p.body).toMatchObject({ copyNo: 1, bill: { id, items: [expect.objectContaining({ quantity: 1 })] } });
  });
  it("a role given Approve decides others' requests, never its own; given Reprint without approval it needs no request", async () => {
    const give = async (role: string, name: string, actions: string[]) => {
      const b = await ok("admin", "POST", "/auth/bundles", { name, grants: { order_log: ["view"], reprints: ["view", ...actions] } });
      await ok("admin", "PUT", `/auth/roles/${role}/bundles`, { bundleIds: [b.id], confirmWarnings: true }); clearAccessCache();
    };
    await give("supervisor", "Reprint approver", ["reprint_request", "reprint_approve"]);
    const id = await cafeBill();
    const own = await asked("sup", "cafe_bill", id);
    expect((await approve(own, "sup")).body.error).toBe("Someone else must decide your own request.");
    expect((await approve(await asked("staff", "cafe_bill", id), "sup")).status).toBe(200);
    await give("head_barista", "Direct reprint", ["reprint_direct"]);
    expect((await api("bar", "POST", `/orders/${id}/print-log`, { billType: "pan", reason: "Guest asked" })).status).toBe(201);
    expect((await ask("bar", "cafe_bill", id)).status).toBe(403); // the box was not ticked
  });
});

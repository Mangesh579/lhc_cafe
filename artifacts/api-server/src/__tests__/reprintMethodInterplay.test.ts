// release-3 (owner's brief 2027-01-02): reprint approvals (085) and payment method changes (086) together. One approval and a
// method changed under it, what the copy really prints (the web's own print code, run here), a login disabled or moved to
// another role while its request waits, request numbers shared by two kinds of request, the races, who sees the report and
// the requests page, and the body an older till sends. Also in pnpm test:pg (separate connections). The real clock.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});
vi.mock("../middlewares/rateLimit", async (importOriginal) => ({ ...await importOriginal<object>(), generalRateLimiter: (_q: unknown, _s: unknown, next: () => void) => next() }));

import { usersTable, ordersTable, orderItemsTable, orderPaymentsTable, menuItemsTable, cashDaysTable } from "@workspace/db";
import { nepalDay } from "../lib/ledgerData";
import { AREAS, GRID_ROLES, builtinActions, clearAccessCache } from "../lib/access";
import { freshDb } from "./pgliteDb";

const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
const WEB = fileURLToPath(new URL("../../../lhc-cafe/src/", import.meta.url));
const TODAY = nepalDay(new Date());
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "", latte = 0, reprintHtml: (order: any, copyNo: number, billType: string) => string;
const tokens: Record<string, string> = {}, uid: Record<string, number> = {};
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
const num = async (s: string) => Number((await q(s))[0].n);
async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
const ok = async (who: string, method: string, path: string, body?: unknown) => { const r = await api(who, method, path, body); expect(r.status, `${path}: ${JSON.stringify(r.body).slice(0, 300)}`).toBeLessThan(300); return r.body; };
async function cafeBill(mode = "cash", extra: Record<string, unknown> = {}) {
  const [o] = await ctx.db.insert(ordersTable).values({ totalAmount: "250", paymentMethod: mode, paymentStatus: "paid", orderStatus: "completed", billType: "pan", paidAt: new Date(), invoiceNumber: `T-${randomUUID().slice(0, 8)}`, createdBy: "staff", ...extra } as any).returning();
  await ctx.db.insert(orderItemsTable).values({ orderId: o.id, menuItemId: latte, quantity: 1, unitPrice: "250", subtotal: "250", kotNumber: 1 } as any);
  await ctx.db.insert(orderPaymentsTable).values({ orderId: o.id, mode, amount: "250", paidAt: new Date() } as any);
  return o.id as number;
}
const ask = (who: string, id: number, more: object = {}) => api(who, "POST", "/reprint-requests", { docType: "cafe_bill", docId: id, reasonCode: "lost", ...more });
const asked = async (who: string, id: number) => { const r = await ask(who, id); expect(r.status, JSON.stringify(r.body)).toBe(201); return r.body.id as number; };
const approve = (id: number) => api("admin", "POST", `/reprint-requests/${id}/approve`, {});
const print = (who: string, id: number, body: object = {}) => api(who, "POST", `/orders/${id}/print-log`, body);
const payOf = async (id: number) => (await q(`SELECT id, mode FROM order_payments WHERE order_id = ${id}`))[0];
const change = async (id: number, to: string, more: object = {}, who = "admin") => { const p = await payOf(id); return api(who, "POST", `/orders/${id}/payment-method`, { paymentId: p.id, from: p.mode, to, reason: "Wrong button pressed", ...more }); };
const LINE = /Payment method corrected on/;

beforeAll(async () => {
  // the web's print code as it is, with its page replaced by a stub that keeps what would print
  const esbuild = createRequire(import.meta.url)("esbuild") as typeof import("esbuild");
  const out = await esbuild.build({ entryPoints: [WEB + "lib/cafeReprint.ts"], bundle: true, write: false, format: "esm", platform: "browser", alias: { "@": WEB.replace(/[\\/]$/, "") }, define: { "import.meta.env": "{}" }, logLevel: "silent" });
  const web = await import("data:text/javascript;base64," + Buffer.from(out.outputFiles[0].text).toString("base64"));
  reprintHtml = (order, copyNo, billType) => {
    let html = "";
    const frame = { style: {}, contentWindow: { document: { open() {}, close() {}, write(s: string) { html += s; } }, print() {} } };
    vi.stubGlobal("document", { createElement: () => frame, body: { appendChild() {}, removeChild() {} } });
    vi.stubGlobal("setTimeout", () => 0);
    try { web.printCafeReprint(order, copyNo, billType); } finally { vi.unstubAllGlobals(); }
    return html;
  };

  ctx = await freshDb();
  for (const f of readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f) && f >= "013").sort()) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const [username, role] of [["admin", "admin"], ["boss2", "admin"], ["acct", "accountant"], ["sup", "supervisor"], ["staff", "staff"], ["staff2", "staff"], ["leaver", "staff"], ["mover", "staff"], ["bar", "head_barista"]]) {
    const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
    uid[username] = u.id; tokens[username] = signToken({ id: u.id, username, role, tokenVersion: 0 });
  }
  [{ id: latte }] = await ctx.db.insert(menuItemsTable).values({ name: "Latte", price: "250" } as any).returning();
  await ctx.db.insert(cashDaysTable).values({ day: TODAY, openingBalance: "1000", status: "open", openedBy: "admin" } as any);
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 240000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); }, 120000);

describe("one bill, an approval and a method change", () => {
  it("the approval stays good after the change, for that bill only, and its PAN copy says the method was corrected", async () => {
    const id = await cafeBill(), other = await cafeBill();
    const r = await asked("staff", id);
    await approve(r);
    expect((await change(id, "nabil_qr")).status).toBe(200);
    expect((await change(other, "nabil_qr")).status).toBe(200);
    expect((await print("staff", other)).status).toBe(403);
    const p = await print("staff", id, { withBill: true });
    expect(p.status).toBe(201);
    const html = reprintHtml(p.body.bill, p.body.copyNo, p.body.billType);
    expect(html).toMatch(LINE); expect(html).toContain("QR Payment"); expect(html).toContain("Copy of Original (1)");
    expect((await print("staff", id)).status).toBe(403); // used
  });
  it("asked before the change and approved after it: still good", async () => {
    const id = await cafeBill(), r = await asked("staff", id);
    expect((await change(id, "card_hbl")).status).toBe(200);
    expect((await approve(r)).status).toBe(200);
    expect((await print("staff", id)).status).toBe(201);
  });
  it("only a corrected PAN bill prints the line: not an unchanged bill, a VAT copy, a tax invoice or an old VAT bill", async () => {
    await ok("admin", "PUT", "/accounting-choices", { taxInvoiceMethodCorrection: "on" });
    const vat = { vatAmount: "28.76", taxableAmount: "221.24", vatRate: "13", billType: "vat" };
    const html = async (id: number, as = "pan") => { const o = await ok("admin", "GET", `/orders/${id}`); return reprintHtml(o, 1, as); };
    const plain = await cafeBill(), pan = await cafeBill(), anyType = await cafeBill("cash", { billType: null }), ti = await cafeBill("cash", { ...vat, taxInvoiceNo: "TI-2083/84-00001" }), old = await cafeBill("cash", vat);
    const before = [await html(ti), await html(old)].map(h => h.replace(/Printed [^<]*/g, ""));
    for (const id of [pan, anyType, ti, old]) expect((await change(id, "nabil_qr")).status).toBe(200);
    expect(await html(plain)).not.toMatch(LINE);
    expect(await html(pan)).toMatch(LINE);
    expect(await html(anyType, "pan")).toMatch(LINE);
    expect(await html(anyType, "vat")).not.toMatch(LINE);
    expect([await html(ti), await html(old)].map(h => h.replace(/Printed [^<]*/g, ""))).toEqual(before); // the copy repeats the invoice as issued
    expect(before[0]).toContain("TI-2083/84-00001");
    await ok("admin", "PUT", "/accounting-choices", { taxInvoiceMethodCorrection: "off" });
  });
});

describe("who", () => {
  it("a holder of Reprint without approval prints a corrected bill directly, and cannot be sent through a request", async () => {
    const id = await cafeBill();
    await change(id, "nabil_qr");
    expect((await ask("admin", id)).body.error).toMatch(/without asking/);
    expect((await print("admin", id, { billType: "pan", reason: "Guest asked" })).status).toBe(201);
    expect(await num(`SELECT count(*) AS n FROM reprint_requests WHERE doc_type = 'cafe_bill' AND (doc_id = ${id} OR request_id IN (SELECT id FROM reprint_requests WHERE doc_id = ${id}))`)).toBe(0);
  });
  it("a login disabled while its request waits: the admin can still approve or reject it, and nobody can use it", async () => {
    const one = await cafeBill(), two = await cafeBill();
    const a = await asked("leaver", one), b = await asked("leaver", two);
    await ok("admin", "POST", `/auth/users/${uid.leaver}/disable`, {});
    const waiting = (await ok("admin", "GET", "/reprint-requests?status=pending")).requests.map((x: any) => x.id);
    expect(waiting).toEqual(expect.arrayContaining([a, b]));
    expect((await approve(a)).body.status).toBe("approved");
    expect((await api("admin", "POST", `/reprint-requests/${b}/reject`, { note: "Left" })).body.status).toBe("rejected");
    expect((await print("leaver", one)).status).toBe(401); // the login itself is stopped
    for (const who of ["staff", "sup", "acct", "bar"]) expect([who, (await print(who, one)).status]).toEqual([who, 403]);
    expect(await num(`SELECT count(*) AS n FROM bill_print_logs WHERE order_id IN (${one}, ${two})`)).toBe(0);
  });
  it("a login moved to another role keeps its request, but prints only while its role may open the bill", async () => {
    const id = await cafeBill(), r = await asked("mover", id);
    const { signToken } = await import("../lib/auth");
    const move = async (role: string) => { await ok("admin", "PATCH", `/auth/users/${uid.mover}`, { role }); const [u] = await q(`SELECT token_version AS v FROM users WHERE id = ${uid.mover}`); tokens.mover = signToken({ id: uid.mover, username: "mover", role, tokenVersion: Number(u.v) }); clearAccessCache(); };
    await move("housekeeping");
    expect((await approve(r)).status).toBe(200);
    expect((await print("mover", id)).status).toBe(403);
    await move("head_barista");
    expect((await print("mover", id)).status).toBe(201);
  });
  it("the report and the requests page: the admin both; the accountant the report; staff neither, until a role gives them", async () => {
    await change(await cafeBill(), "nabil_qr");
    const see = async (who: string) => [(await api(who, "GET", `/reports/payment-method-changes?from=${TODAY}&to=${TODAY}`)).status, (await api(who, "GET", "/reprint-requests")).status, (await api(who, "GET", "/reprint-requests/mine")).status];
    expect([await see("admin"), await see("acct"), await see("staff")]).toEqual([[200, 200, 200], [200, 403, 200], [403, 403, 200]]);
    expect((await ok("acct", "GET", `/reports/payment-method-changes?from=${TODAY}&to=${TODAY}`)).changes.length).toBeGreaterThan(0);
    const b = await ok("admin", "POST", "/auth/bundles", { name: "Checks corrections", grants: { order_log: ["view"], reports: ["view"], reprints: ["view", "reprint_approve"] } });
    const was = (await q(`SELECT bundle_id FROM role_bundles WHERE role = 'head_barista'`)).map(x => x.bundle_id);
    await ok("admin", "PUT", "/auth/roles/head_barista/bundles", { bundleIds: [b.id], confirmWarnings: true }); clearAccessCache();
    expect(await see("bar")).toEqual([200, 200, 200]);
    expect((await change(await cafeBill(), "nabil_qr", {}, "bar")).status).toBe(403); // seeing the report is not changing a method
    if (was.length) await ok("admin", "PUT", "/auth/roles/head_barista/bundles", { bundleIds: was, confirmWarnings: true });
  });
});

describe("the default bundles", () => {
  it("every role asks; reprinting directly, approving and changing a payment method are the admin's until given", () => {
    for (const role of GRID_ROLES) {
      const x = builtinActions(`std:${role}`);
      expect(x.reprints, role).toEqual(["reprint_request"]); // the accountant too: no "Reprint without approval"
      expect(x.order_log ?? [], role).not.toContain("payment_method_change");
    }
    expect(AREAS.find(a => a.key === "reprints")!.view).toEqual([...GRID_ROLES]);
  });
});

describe("request numbers", () => {
  it("one number used for asking, for the change and for the print: three different things, each done once", async () => {
    const id = await cafeBill(), requestId = randomUUID(), p = await payOf(id);
    const first = await ask("staff", id, { requestId });
    expect(first.status).toBe(201);
    const body = { paymentId: p.id, from: "cash", to: "nabil_qr", reason: "x", requestId };
    expect((await api("admin", "POST", `/orders/${id}/payment-method`, body)).status).toBe(200);
    expect((await api("admin", "POST", `/reprint-requests/${first.body.id}/approve`, { requestId })).status).toBe(200);
    const copy = await print("staff", id, { requestId });
    expect(copy.status).toBe(201);
    // each again, as after a lost answer: the first answer, nothing new
    expect((await ask("staff", id, { requestId })).body.id).toBe(first.body.id);
    expect((await api("admin", "POST", `/orders/${id}/payment-method`, body)).status).toBe(200);
    expect((await print("staff", id, { requestId })).body.copyNo).toBe(copy.body.copyNo);
    expect(await q(`SELECT (SELECT count(*)::int FROM payment_method_changes WHERE order_id = ${id}) AS c, (SELECT count(*)::int FROM bill_print_logs WHERE order_id = ${id}) AS p, (SELECT count(*)::int FROM reprint_requests WHERE doc_id = ${id} AND request_id IS NULL) AS r, (SELECT count(DISTINCT action)::int FROM action_requests WHERE request_id = '${requestId}') AS a`)).toEqual([{ c: 1, p: 1, r: 1, a: 4 }]);
  });
});

describe("at the same moment", () => {
  it("two prints on one approval, two method changes on one bill, and all four together: one of each (6 rounds)", async () => {
    for (let i = 0; i < 6; i++) {
      const id = await cafeBill(), r = await asked("staff", id);
      await approve(r);
      const p = await payOf(id), body = { paymentId: p.id, from: "cash", reason: "x" };
      const [a, b, c, d] = await Promise.all([print("staff", id, { requestId: randomUUID() }), print("staff", id, { requestId: randomUUID() }),
        api("admin", "POST", `/orders/${id}/payment-method`, { ...body, to: "nabil_qr", requestId: randomUUID() }), api("boss2", "POST", `/orders/${id}/payment-method`, { ...body, to: "card_hbl", requestId: randomUUID() })]);
      expect([[a.status, b.status].sort(), [c.status, d.status].sort()], JSON.stringify([a, b, c.body?.error, d.body?.error])).toEqual([[201, 403], [200, 409]]);
      expect([await num(`SELECT count(*) AS n FROM bill_print_logs WHERE order_id = ${id}`), await num(`SELECT count(*) AS n FROM payment_method_changes WHERE order_id = ${id}`)]).toEqual([1, 1]);
    }
  });
});

describe("an older till (a cached page, without the new fields)", () => {
  it("on a corrected bill: the admin reprints with the old body and gets the old answer; anyone else is refused and nothing is written", async () => {
    const id = await cafeBill();
    await change(id, "nabil_qr");
    const old = { billType: "pan", reason: "Customer lost the bill" };
    expect((await print("staff", id, old)).status).toBe(403);
    expect(await num(`SELECT count(*) AS n FROM bill_print_logs WHERE order_id = ${id}`)).toBe(0);
    const r = await print("admin", id, old);
    expect(r.status).toBe(201);
    expect(Object.keys(r.body).sort()).toEqual(["billType", "copyNo", "createdAt", "id", "orderId", "printedBy", "reason"]);
    expect((await print("admin", id, { billType: "pan" })).status).toBe(400); // the reason was always needed
  });
  it("its print with the old body uses an approval once, and a second press is refused", async () => {
    const id = await cafeBill(), r = await asked("staff2", id);
    await approve(r);
    expect([(await print("staff2", id, { billType: "pan", reason: "x" })).status, (await print("staff2", id, { billType: "pan", reason: "x" })).status]).toEqual([201, 403]);
  });
});

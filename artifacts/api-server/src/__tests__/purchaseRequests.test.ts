// Purchase bills entered by the head chef or head barista (migration 043; owner, 2026-12-06): they wait; nothing is posted
// (stock, supplier balance, expenses, ledger) until the admin, the accountant or a supervisor approves; then the bill is posted
// as an ordinary one. Own department only; duplicates refused; reject and cancel need a reason; audited. PGlite + real routes.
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

import { usersTable, inventoryItemsTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

const MIG = readFileSync(fileURLToPath(new URL("../../../../db/migrations/043_purchase_bill_requests.sql", import.meta.url)), "utf8");
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
let rice = 0, milk = 0, supplier = 0;
async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
const n = async (t: string, where = "true") => (await q(`SELECT count(*)::int AS n FROM ${t} WHERE ${where}`))[0].n;
const stock = async (id: number) => Number((await q(`SELECT current_stock FROM inventory_items WHERE id = ${id}`))[0].current_stock);
const bill = (o: any = {}) => ({ supplierId: supplier, pan: "123456789", billNumber: "VEG-101", billDate: "2026-12-05", addsToStock: true, terms: "credit", creditDays: 15,
  lines: [{ inventoryItemId: rice, quantity: 10, amount: 1200 }], ...o });

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-06T06:00:00Z"));
  ctx = await freshDb();
  await ctx.client.exec(MIG); await ctx.client.exec(MIG); // idempotent
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const [username, role] of [["admin", "admin"], ["acct", "accountant"], ["sup", "supervisor"], ["chef", "head_chef"], ["barista", "head_barista"], ["staff", "staff"]]) {
    const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
    tokens[username] = signToken({ id: u.id, username, role, tokenVersion: 0 });
  }
  [{ id: rice }] = await ctx.db.insert(inventoryItemsTable).values({ name: "Rice", unit: "kg", department: "kitchen", currentStock: "5" }).returning();
  [{ id: milk }] = await ctx.db.insert(inventoryItemsTable).values({ name: "Milk", unit: "L", department: "bar", currentStock: "8" }).returning();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  supplier = (await api("acct", "POST", "/suppliers", { name: "Sample Veg Traders", pan: "123456789", creditDays: 15 })).body.id;
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("entering a bill for approval", () => {
  let first = 0;
  it("the head chef's bill waits: no purchase bill, no stock, no expense, no Stock Log row, no supplier balance", async () => {
    const r = await api("chef", "POST", "/purchase-bills/requests", bill());
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    first = r.body.id;
    expect(r.body).toMatchObject({ status: "pending", submittedBy: "chef", department: "kitchen", total: 1200, supplierName: "Sample Veg Traders", lines: [expect.objectContaining({ name: "Rice", quantity: 10 })] });
    expect(await n("purchase_bills")).toBe(0);
    expect(await n("expenses")).toBe(0);
    expect(await n("inventory_logs")).toBe(0);
    expect(await stock(rice)).toBe(5);
    expect((await api("acct", "GET", "/suppliers")).body.find((s: any) => s.id === supplier)).toMatchObject({ balance: 0 });
  });
  it("own department only; staff and the approvers do not use this form; the same bill cannot wait twice", async () => {
    expect((await api("chef", "POST", "/purchase-bills/requests", bill({ billNumber: "X1", lines: [{ inventoryItemId: milk, quantity: 2, amount: 200 }] }))).body.error).toMatch(/Milk is not kitchen stock/);
    expect((await api("barista", "POST", "/purchase-bills/requests", bill({ billNumber: "X2", lines: [{ inventoryItemId: rice, quantity: 2, amount: 200 }] }))).body.error).toMatch(/Rice is not drinks stock/);
    expect((await api("barista", "POST", "/purchase-bills/requests", bill({ billNumber: "MILK-9", lines: [{ inventoryItemId: milk, quantity: 4, amount: 400 }] }))).status).toBe(201);
    for (const who of ["staff", "acct", "sup", "admin"]) expect((await api(who, "POST", "/purchase-bills/requests", bill({ billNumber: `Z-${who}` }))).status).toBe(403);
    expect((await api("chef", "POST", "/purchase-bills/requests", bill())).status).toBe(409);
    expect((await api("chef", "POST", "/purchase-bills/requests", bill({ billNumber: "" }))).body.error).toMatch(/bill number/);
  });
  it("each requester sees their own; the approvers see all; staff see none", async () => {
    expect((await api("chef", "GET", "/purchase-bills/requests")).body.map((x: any) => x.billNumber)).toEqual(["VEG-101"]);
    expect((await api("barista", "GET", "/purchase-bills/requests")).body.map((x: any) => x.billNumber)).toEqual(["MILK-9"]);
    expect((await api("sup", "GET", "/purchase-bills/requests")).body.map((x: any) => x.billNumber)).toEqual(["MILK-9", "VEG-101"]);
    expect((await api("staff", "GET", "/purchase-bills/requests")).status).toBe(403);
  });
  it("a supervisor approves: the bill is posted as typed (stock, supplier balance), marked who entered it; once only", async () => {
    expect((await api("chef", "POST", `/purchase-bills/requests/${first}/approve`)).status).toBe(403);
    expect((await api("barista", "POST", `/purchase-bills/requests/${first}/approve`)).status).toBe(403);
    const a = await api("sup", "POST", `/purchase-bills/requests/${first}/approve`);
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect(a.body).toMatchObject({ status: "approved", bill: { total: 1200 } });
    expect(await stock(rice)).toBe(15);
    expect(await n("inventory_logs", `inventory_item_id = ${rice} AND movement_type = 'purchase'`)).toBe(1);
    const [pb] = await q(`SELECT bill_number, created_by, notes, total::float AS total FROM purchase_bills`);
    expect(pb).toMatchObject({ bill_number: "VEG-101", created_by: "sup", total: 1200 });
    expect(pb.notes).toMatch(/Entered by chef, approved by sup/);
    expect((await api("acct", "GET", "/suppliers")).body.find((s: any) => s.id === supplier).balance).toBe(1200);
    expect((await q(`SELECT status, decided_by, bill_id FROM purchase_bill_requests WHERE id = ${first}`))[0]).toMatchObject({ status: "approved", decided_by: "sup" });
    expect((await api("acct", "POST", `/purchase-bills/requests/${first}/approve`)).status).toBe(409);
    expect((await api("chef", "POST", "/purchase-bills/requests", bill())).body.error).toMatch(/already entered/); // the bill exists now
  });
  it("reject needs a reason and posts nothing; the person who entered it may cancel, no one else", async () => {
    const m = (await api("barista", "GET", "/purchase-bills/requests")).body[0];
    expect((await api("acct", "POST", `/purchase-bills/requests/${m.id}/reject`, {})).status).toBe(400);
    expect((await api("chef", "POST", `/purchase-bills/requests/${m.id}/reject`, { reason: "x" })).status).toBe(403);
    expect((await api("acct", "POST", `/purchase-bills/requests/${m.id}/reject`, { reason: "Wrong supplier PAN on the bill" })).body).toMatchObject({ status: "rejected", decisionReason: "Wrong supplier PAN on the bill" });
    expect(await stock(milk)).toBe(8);
    const c = (await api("barista", "POST", "/purchase-bills/requests", bill({ billNumber: "MILK-10", lines: [{ inventoryItemId: milk, quantity: 1, amount: 100 }] }))).body;
    expect((await api("chef", "POST", `/purchase-bills/requests/${c.id}/cancel`, { reason: "x" })).status).toBe(403);
    expect((await api("barista", "POST", `/purchase-bills/requests/${c.id}/cancel`, { reason: "Entered twice" })).body.status).toBe("cancelled");
    expect((await api("admin", "POST", `/purchase-bills/requests/${c.id}/approve`)).status).toBe(409);
  });
  it("approval runs today's checks: a bill entered directly meanwhile makes the request fail, and it stays waiting", async () => {
    const r = (await api("chef", "POST", "/purchase-bills/requests", bill({ billNumber: "VEG-102" }))).body;
    expect((await api("acct", "POST", "/purchase-bills", bill({ billNumber: "VEG-102" }))).status).toBe(201);
    const a = await api("admin", "POST", `/purchase-bills/requests/${r.id}/approve`);
    expect(a.status).toBe(409);
    expect(a.body.error).toMatch(/already entered/);
    expect((await q(`SELECT status FROM purchase_bill_requests WHERE id = ${r.id}`))[0].status).toBe("pending");
  });
  it("every step is in the audit log", async () => {
    const acts = (await q(`SELECT action FROM audit_log WHERE action LIKE 'purchase bill %' ORDER BY id`)).map(x => x.action);
    for (const a of ["purchase bill sent for approval", "purchase bill approved", "purchase bill rejected", "purchase bill cancelled"]) expect(acts).toContain(a);
  });
});

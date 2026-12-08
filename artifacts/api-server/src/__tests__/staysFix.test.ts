// Stays-fix (2026-11-30): renaming a guest from a room stay never changes another room's guest. A guest record shared by
// two rooms (same phone at check-in) is split instead of renamed; check-in asks before putting one phone on two open rooms.
// PGlite + the real routes.
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});

import { eq } from "drizzle-orm";
import { usersTable, ordersTable, orderItemsTable, menuItemsTable, cafeTablesTable, loyaltyCustomersTable, stayEventsTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

const mig = (f: string) => readFileSync(fileURLToPath(new URL(`../../../../db/migrations/${f}`, import.meta.url)), "utf8");
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
const rooms: Record<string, number> = {};
let club = 0, sulimha = 0, member = 0;

async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
// an open till order; with a stay and a guest it stands for an order already marked for the room but not yet billed
async function order(tableId: number, extra: Record<string, unknown> = {}) {
  const [o] = await ctx.db.insert(ordersTable).values({ tableId, totalAmount: "500", paymentMethod: "cash", paymentStatus: "pending", orderStatus: "served", createdBy: "waiter1", ...extra } as any).returning();
  await ctx.db.insert(orderItemsTable).values({ orderId: o.id, menuItemId: club, quantity: 1, unitPrice: "500", subtotal: "500", kotNumber: 1, unitCost: "50", costComplete: true });
  return o.id as number;
}
const checkIn = (room: string, o: Record<string, unknown> = {}) => api("rec", "POST", "/stays", { idType: "citizenship", idNo: "CZ-1", tableId: rooms[room], guestName: "Guest", adults: 2, children: 0, breakfastIncluded: true, checkIn: "2026-11-25", checkOut: "2026-11-28", ...o });
const chargeExtra = async (stayId: number, room: string) => api("staff", "PATCH", `/orders/${await order(rooms[room])}/payment`, { paymentStatus: "paid", roomCharge: { stayId, kind: "extra" } });
const customer = async (id: number) => (await ctx.db.select().from(loyaltyCustomersTable).where(eq(loyaltyCustomersTable.id, id)))[0];
const orderRow = async (id: number) => (await ctx.db.select().from(ordersTable).where(eq(ordersTable.id, id)))[0];
const events = async (stayId: number) => (await ctx.db.select().from(stayEventsTable).where(eq(stayEventsTable.stayId, stayId)).orderBy(stayEventsTable.id)) as any[];
// two rooms on the same phone and name (the second one confirmed)
async function pair(a: string, b: string, phone: string, name: string) {
  const first = await checkIn(a, { guestName: name, phone });
  expect(first.status, JSON.stringify(first.body)).toBe(201);
  const second = await checkIn(b, { guestName: name, phone, confirmShared: true });
  expect(second.status, JSON.stringify(second.body)).toBe(201);
  expect(second.body.customerId).toBe(first.body.customerId);
  return [first.body, second.body];
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-26T03:00:00Z"));
  ctx = await freshDb();
  await ctx.client.exec(mig("019_hotel_guests.sql"));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const [username, role] of [["admin", "admin"], ["acct", "accountant"], ["rec", "reception"], ["staff", "staff"]]) {
    const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
    tokens[username] = signToken({ id: u.id, username, role, tokenVersion: 0 });
  }
  for (const [i, n] of ["201", "202", "203", "204", "205", "206", "207", "208", "209", "210", "211", "212", "213", "214"].entries()) [{ id: rooms[n] }] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 20 + i, name: n, token: `t${n}`, isRoom: true }).returning();
  [{ id: club }] = await ctx.db.insert(menuItemsTable).values({ name: "Club sandwich", price: "500" }).returning();
  [{ id: sulimha }] = await ctx.db.insert(loyaltyCustomersTable).values({ name: "Sulimha Durbar", phone: "015500000", email: "accounts@sulimha.example" }).returning();
  [{ id: member }] = await ctx.db.insert(loyaltyCustomersTable).values({ name: "Asha Member", phone: "9800000001", email: "asha@example.com" }).returning();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  expect((await api("admin", "PATCH", "/stays-settings", { sulimhaCustomerId: sulimha })).status).toBe(200);
}, 180000);

afterAll(async () => {
  await new Promise(r => server?.close(r));
  await ctx?.client.close();
  vi.useRealTimers();
});
beforeEach(() => { vi.setSystemTime(new Date(Date.now() + 61000)); });

describe("check-in: the same phone on two open rooms is asked about", () => {
  it("409 with the other room, then accepted with confirmShared on the same guest record", async () => {
    const a = await checkIn("201", { guestName: "Bikash Gurung", phone: "9811111111" });
    expect(a.status).toBe(201);
    const again = await checkIn("202", { guestName: "Bikash Gurung", phone: "9811111111" });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ needsConfirm: "confirmShared" });
    expect(again.body.error).toBe("This phone is already on Room 201 (open). Same guest in two rooms? Save anyway?");
    expect((await api("rec", "GET", "/stays/rooms")).body.rooms.find((r: any) => r.name === "202").stay).toBeNull(); // nothing saved
    const ok = await checkIn("202", { guestName: "Bikash Gurung", phone: "9811111111", confirmShared: true });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.customerId).toBe(a.body.customerId);
  });

  it("a member with no open stay checks in without the question", async () => {
    const r = await checkIn("209", { guestName: "Asha", phone: "9800000001" });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.customerId).toBe(member);
  });
});

describe("renaming a guest shared by two rooms splits this stay", () => {
  it("the other room keeps its name; the phone and points stay on the original; only this stay's unpaid orders move", async () => {
    const rooms201 = (await api("rec", "GET", "/stays/rooms")).body.rooms;
    const s1 = rooms201.find((r: any) => r.name === "201").stay, s2 = rooms201.find((r: any) => r.name === "202").stay;
    const original = s1.customerId;
    await ctx.db.update(loyaltyCustomersTable).set({ totalPoints: 40 }).where(eq(loyaltyCustomersTable.id, original));
    const mine = await order(rooms["202"], { roomStayId: s2.id, loyaltyCustomerId: original });
    const theirs = await order(rooms["201"], { roomStayId: s1.id, loyaltyCustomerId: original });

    const r = await api("rec", "PATCH", `/stays/${s2.id}`, { guestName: "Bina Gurung" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.guestName).toBe("Bina Gurung");
    const fresh = r.body.customerId;
    expect(fresh).not.toBe(original);

    expect(await customer(original)).toMatchObject({ name: "Bikash Gurung", phone: "9811111111", totalPoints: 40, kind: "hotel_guest" });
    expect(await customer(fresh)).toMatchObject({ name: "Bina Gurung", phone: null, email: null, totalPoints: 0, kind: "hotel_guest" });
    expect((await api("rec", "GET", `/stays/${s1.id}`)).body.guestName).toBe("Bikash Gurung");
    expect((await orderRow(mine)).loyaltyCustomerId).toBe(fresh);
    expect((await orderRow(theirs)).loyaltyCustomerId).toBe(original);
    expect((await events(s2.id)).at(-1)).toMatchObject({ event: "edited", userName: "rec", detail: { field: "guestName", old: "Bikash Gurung", new: "Bina Gurung", oldCustomerId: original, newCustomerId: fresh, reason: "split from a guest shared with another room" } });
    expect((await events(s1.id)).map(e => e.event)).toEqual(["opened"]); // nothing on the other room's history

    // the Guests tab and Receivables show each room under its own name
    const guests = (await api("rec", "GET", "/stays/guests?q=Gurung")).body;
    expect(guests.find((g: any) => g.stayId === s1.id)).toMatchObject({ name: "Bikash Gurung", phone: "9811111111", customerId: original });
    expect(guests.find((g: any) => g.stayId === s2.id)).toMatchObject({ name: "Bina Gurung", phone: null, customerId: fresh });
    expect((await chargeExtra(s1.id, "201")).status).toBe(200);
    expect((await chargeExtra(s2.id, "202")).status).toBe(200);
    const recv = (await api("acct", "GET", "/receivables/customers")).body.customers;
    expect(recv.find((c: any) => c.customerId === original)).toMatchObject({ name: "Bikash Gurung", outstanding: 500 });
    expect(recv.find((c: any) => c.customerId === fresh)).toMatchObject({ name: "Bina Gurung", outstanding: 500 });
  });

  it("refused once this room has a paid extra on the shared guest", async () => {
    const [, s4] = await pair("203", "204", "9822222222", "Kiran Shrestha");
    expect((await chargeExtra(s4.id, "204")).status).toBe(200);
    const r = await api("rec", "PATCH", `/stays/${s4.id}`, { guestName: "Kiran Shah" });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe("This room's bills are already in Kiran Shrestha's account: use Wrong customer.");
    expect((await customer(s4.customerId)).name).toBe("Kiran Shrestha");
  });

  it("refused once this room's bill was printed", async () => {
    const [, s6] = await pair("205", "206", "9833333333", "Mina Tamang");
    expect((await api("rec", "POST", `/stays/${s6.id}/bill`)).status).toBe(200);
    expect((await api("rec", "PATCH", `/stays/${s6.id}`, { guestName: "Mina Lama" })).body.error).toMatch(/already in Mina Tamang's account: use Wrong customer/);
  });

  it("a guest on one stay only is renamed in place", async () => {
    const r = await checkIn("207", { guestName: "Ramm Thapa", phone: "9844444444" });
    const ok = await api("rec", "PATCH", `/stays/${r.body.id}`, { guestName: "Ram Thapa" });
    expect(ok.status).toBe(200);
    expect(ok.body.customerId).toBe(r.body.customerId);
    expect(await customer(r.body.customerId)).toMatchObject({ name: "Ram Thapa", phone: "9844444444" });
    expect((await events(r.body.id)).at(-1).detail).toMatchObject({ field: "guestName", customerId: r.body.customerId });
  });

  // fix-pack 2026-12-01: a split renames nothing on the shared record, so only this stay's own tax invoices block it
  it("shared: another room's tax invoice does not block the split; this stay's own does", async () => {
    const [s10, s11] = await pair("210", "211", "9866666666", "Sonam Lama");
    await order(rooms["210"], { roomStayId: s10.id, loyaltyCustomerId: s10.customerId, taxInvoiceNo: "TI-2083/84-00101" });
    const ok = await api("rec", "PATCH", `/stays/${s11.id}`, { guestName: "Sonam Sherpa" });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.customerId).not.toBe(s10.customerId);
    expect((await customer(s10.customerId)).name).toBe("Sonam Lama"); // the invoice's name is untouched

    const [, s13] = await pair("212", "213", "9877777777", "Pema Dolma");
    await order(rooms["213"], { roomStayId: s13.id, loyaltyCustomerId: s13.customerId, taxInvoiceNo: "TI-2083/84-00102" });
    const no = await api("rec", "PATCH", `/stays/${s13.id}`, { guestName: "Pema Lhamo" });
    expect([no.status, no.body.error]).toEqual([400, "Tax invoice TI-2083/84-00102 is already issued in the name Pema Dolma: the name on it cannot change."]);
  });

  it("not shared: any tax invoice of the guest still blocks the rename (the record itself would change)", async () => {
    const r = await checkIn("214", { guestName: "Tashi Gurung", phone: "9888888888" });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    await order(rooms["209"], { loyaltyCustomerId: r.body.customerId, taxInvoiceNo: "TI-2083/84-00103" }); // a till bill, not on this stay
    const no = await api("rec", "PATCH", `/stays/${r.body.id}`, { guestName: "Tashi Gurung Sherpa" });
    expect([no.status, no.body.error]).toEqual([400, "Tax invoice TI-2083/84-00103 is already issued in the name Tashi Gurung: the name on it cannot change."]);
  });

  it("a closed earlier stay counts as shared too (the old room's history keeps its name)", async () => {
    const first = await checkIn("208", { guestName: "Dawa Sherpa", phone: "9855555555" });
    expect((await api("rec", "POST", `/stays/${first.body.id}/close`, {})).status).toBe(200);
    const next = await checkIn("208", { guestName: "Dawa Sherpa", phone: "9855555555" }); // no open stay: no question
    expect(next.status, JSON.stringify(next.body)).toBe(201);
    const r = await api("rec", "PATCH", `/stays/${next.body.id}`, { guestName: "Pasang Sherpa" });
    expect(r.body.customerId).not.toBe(first.body.customerId);
    expect((await customer(first.body.customerId)).name).toBe("Dawa Sherpa");
  });
});

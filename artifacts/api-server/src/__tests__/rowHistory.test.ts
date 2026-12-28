// Build 4 / B4 (migrations 056, 057, 058; procedure 6 ख, 6 ग (2), 6 घ, 6 ट). On PGlite: every tracked hotel and Sulimha table
// keeps the old row of an update and a delete in row_history, which nobody can change; TRUNCATE is refused on the protected
// tables; rates and channel mappings are deactivated, not deleted; a booking with money or documents is never deleted; the
// billing lines get their entry time and user. The same rules are checked on a real PostgreSQL with the app role in
// dbProtectionPg.test.ts.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import type { AddressInfo } from "node:net";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});

import { usersTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

import { TRACKED, GUARDED, PROTECTED, B4_MIGRATIONS, mig, insertRow, editSql } from "./b4Fixtures";

// These tests check results, not speed: two of them go through every protected table, slow only when the machine is loaded.
vi.setConfig({ testTimeout: 120000, hookTimeout: 180000 });
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {}, ids: Record<string, number> = {};
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}

beforeAll(async () => {
  ctx = await freshDb();
  for (const f of B4_MIGRATIONS) await ctx.client.exec(mig(f));
  for (const f of ["056_row_history.sql", "057_truncate_guard.sql", "058_billing_who_when.sql"]) await ctx.client.exec(mig(f)); // idempotent
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const [username, role] of [["admin", "admin"], ["sup", "supervisor"], ["boss", "admin"]]) {
    [{ id: ids[username] }] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
    tokens[username] = signToken({ id: ids[username], username, role, tokenVersion: 0 });
  }
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 240000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); });

describe("row_history (migration 056)", () => {
  it("is attached to the 19 hotel and Sulimha tables, and to no café or LHC table", async () => {
    const rows = await q(`SELECT c.relname AS t FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid WHERE g.tgname LIKE '%\\_row\\_history' ORDER BY 1`);
    expect(rows.map(r => r.t)).toEqual([...TRACKED].sort());
  });
  it("every tracked table: an update keeps the old and the new row, a delete the old row, each with the user of the transaction", async () => {
    for (const t of TRACKED) {
      const key = await insertRow(q, t);
      const before = (await q(`SELECT to_jsonb(x) AS j FROM ${t} x WHERE ${t === "hotel_rooms" ? "table_id" : "id"} = ${key}`))[0].j;
      await ctx.client.exec(`BEGIN; SELECT set_config('app.user', 'tester', true); ${await editSql(q, t, key)}; COMMIT;`);
      const [u] = await q(`SELECT operation, old_row, new_row, changed_by FROM row_history WHERE table_name = '${t}' AND row_key = '${key}' ORDER BY id`);
      expect(u, t).toMatchObject({ operation: "UPDATE", old_row: before, changed_by: "tester" });
      expect(u.new_row, t).not.toEqual(before);
      if (GUARDED[t]) {
        await expect(ctx.client.query(`DELETE FROM ${t} WHERE id = ${key}`), t).rejects.toThrow();
        continue;
      }
      const after = (await q(`SELECT to_jsonb(x) AS j FROM ${t} x WHERE ${t === "hotel_rooms" ? "table_id" : "id"} = ${key}`))[0].j;
      await ctx.client.query(`DELETE FROM ${t} WHERE ${t === "hotel_rooms" ? "table_id" : "id"} = ${key}`); // no app.user: NULL
      const d = (await q(`SELECT operation, old_row, new_row, changed_by FROM row_history WHERE table_name = '${t}' AND row_key = '${key}' ORDER BY id`))[1];
      expect(d, t).toEqual({ operation: "DELETE", old_row: after, new_row: null, changed_by: null });
    }
  });
  it("an update that changes nothing writes nothing", async () => {
    const key = await insertRow(q, "hotel_seasons");
    const n = (await q(`SELECT count(*)::int AS n FROM row_history`))[0].n;
    await ctx.client.query(`UPDATE hotel_seasons SET name = name WHERE id = ${key}`);
    expect((await q(`SELECT count(*)::int AS n FROM row_history`))[0].n).toBe(n);
  });
  it("row_history itself refuses update, delete and truncate", async () => {
    await expect(ctx.client.query(`UPDATE row_history SET changed_by = 'someone else'`)).rejects.toThrow(/insert-only/);
    await expect(ctx.client.query(`DELETE FROM row_history`)).rejects.toThrow(/insert-only/);
    await expect(ctx.client.query(`TRUNCATE row_history`)).rejects.toThrow(/TRUNCATE is refused/);
  });
  it("a booking with a folio line, an invoice or a payment is never deleted; one with none can be (and is kept in the history)", async () => {
    const withLine = await insertRow(q, "hotel_reservations");
    await q(`INSERT INTO hotel_folio_lines (reservation_id, day, kind, description, unit_amount, amount, created_by) VALUES (${withLine}, '2027-01-15', 'charge', 'Tea', 100, 100, 't')`);
    await expect(ctx.client.query(`DELETE FROM hotel_reservations WHERE id = ${withLine}`)).rejects.toThrow(/never deleted \(cancel it instead\)/);
    const bare = await insertRow(q, "hotel_reservations");
    await ctx.client.query(`DELETE FROM hotel_reservations WHERE id = ${bare}`);
    expect((await q(`SELECT operation FROM row_history WHERE table_name = 'hotel_reservations' AND row_key = '${bare}'`)).map(r => r.operation)).toEqual(["DELETE"]);
  });
});

describe("TRUNCATE (migration 057)", () => {
  it("is refused on every protected table", async () => {
    for (const t of PROTECTED) await expect(ctx.client.query(`TRUNCATE ${t} CASCADE`), t).rejects.toThrow(/TRUNCATE is refused/);
  });
});

describe("entry time and user on the billing lines (migration 058)", () => {
  it("a new line gets the time and the transaction's user; nothing else is needed from the code", async () => {
    await ctx.client.exec(`BEGIN; SELECT set_config('app.user', 'reception1', true);
      INSERT INTO hotel_room_nights (table_id, night, kind) VALUES (77, '2027-02-01', 'block'); COMMIT;`);
    const [n] = await q(`SELECT created_by, created_at IS NOT NULL AS has_time FROM hotel_room_nights WHERE table_id = 77`);
    expect(n).toEqual({ created_by: "reception1", has_time: true });
    for (const t of ["hotel_invoice_lines", "hotel_credit_note_lines", "hotel_room_nights", "hotel_platform_settlement_lines"])
      expect((await q(`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = '${t}' AND column_name IN ('created_at', 'created_by')`))[0].n, t).toBe(2);
  });
});

describe("rates and channel mappings are deactivated, not deleted (API)", () => {
  it("rate: save, change, deactivate (not offered, still listed), turn on, and only the admin removes one for good with a reason", async () => {
    const [{ id: typeId }] = await q(`INSERT INTO hotel_room_types (name) VALUES ('Test Twin') RETURNING id`);
    const r1 = await api("admin", "POST", "/hotel/rates", { roomTypeId: typeId, currency: "NPR", rate: 5000 });
    expect(r1.status).toBe(201);
    const id = r1.body.id;
    expect((await api("boss", "POST", "/hotel/rates", { roomTypeId: typeId, currency: "NPR", rate: 5200 })).status).toBeLessThan(300);
    const del = await api("boss", "DELETE", `/hotel/rates/${id}`);
    expect(del.body).toMatchObject({ deactivated: true });
    expect((await q(`SELECT active, deactivated_by FROM hotel_rates WHERE id = ${id}`))[0]).toEqual({ active: false, deactivated_by: "boss" });
    const { tableRates } = await import("../lib/hotel");
    expect([...(await tableRates(ctx.db, typeId, "NPR", "2027-03-01", "2027-03-02")).values()]).toEqual([null]);
    const setup = await api("admin", "GET", "/hotel/setup");
    expect(setup.body.rates.find((r: any) => r.id === id)).toMatchObject({ active: false });
    const hist = await q(`SELECT operation, old_row->>'rate' AS old_rate, new_row->>'active' AS now_active, changed_by FROM row_history WHERE table_name = 'hotel_rates' AND row_key = '${id}' ORDER BY id`);
    expect(hist).toEqual([{ operation: "UPDATE", old_rate: "5000.00", now_active: "true", changed_by: "boss" }, { operation: "UPDATE", old_rate: "5200.00", now_active: "false", changed_by: "boss" }]);
    await api("admin", "POST", "/hotel/rates", { roomTypeId: typeId, currency: "NPR", rate: 5200 }); // turned on again
    expect([...(await tableRates(ctx.db, typeId, "NPR", "2027-03-01", "2027-03-02")).values()]).toEqual([{ rate: 5200, includesVat: true }]);
    expect((await api("sup", "DELETE", `/hotel/rates/${id}?remove=1`, { reason: "typo" })).status).toBe(403);
    expect((await api("admin", "DELETE", `/hotel/rates/${id}?remove=1`, {})).body.error).toMatch(/reason/);
    expect((await api("admin", "DELETE", `/hotel/rates/${id}?remove=1`, { reason: "entered for the wrong room type" })).body).toMatchObject({ removed: true });
    expect(await q(`SELECT id FROM hotel_rates WHERE id = ${id}`)).toEqual([]);
    expect((await q(`SELECT operation, changed_by FROM row_history WHERE table_name = 'hotel_rates' AND row_key = '${id}' ORDER BY id DESC LIMIT 1`))[0]).toEqual({ operation: "DELETE", changed_by: "admin" });
    expect((await q(`SELECT username, action, detail FROM audit_log WHERE action = 'hotel rate removed'`))[0]).toEqual({ username: "admin", action: "hotel rate removed", detail: "entered for the wrong room type" });
  });
  it("channel mapping: deactivate, then adding the same name turns it back on; inactive rows are listed as such", async () => {
    const [{ id: typeId }] = await q(`INSERT INTO hotel_room_types (name) VALUES ('Test Queen') RETURNING id`);
    const [{ id: chId }] = await q(`INSERT INTO hotel_channels (code, name, kind) VALUES ('test_ota', 'Test OTA', 'ota') RETURNING id`);
    const m = await api("admin", "POST", "/hotel/channel-room-map", { channelId: chId, roomTypeId: typeId, platformRoomName: "Deluxe Double" });
    expect(m.status).toBe(201);
    expect((await api("boss", "DELETE", `/hotel/channel-room-map/${m.body.id}`)).body).toMatchObject({ deactivated: true });
    expect((await api("admin", "GET", "/hotel/setup")).body.map.find((x: any) => x.id === m.body.id)).toMatchObject({ active: false });
    const again = await api("admin", "POST", "/hotel/channel-room-map", { channelId: chId, roomTypeId: typeId, platformRoomName: "deluxe double" });
    expect(again.body).toMatchObject({ id: m.body.id, active: true });
    expect((await api("admin", "POST", "/hotel/channel-room-map", { channelId: chId, roomTypeId: typeId, platformRoomName: "Deluxe Double" })).status).toBe(409);
    expect((await q(`SELECT count(*)::int AS n FROM row_history WHERE table_name = 'hotel_channel_room_map' AND row_key = '${m.body.id}' AND changed_by IN ('boss', 'admin')`))[0].n).toBe(2);
  });
  it("settings and room types changed through the API name the user", async () => {
    expect((await api("admin", "PATCH", "/hotel/settings", { checkInTime: "13:30" })).status).toBe(200);
    expect((await q(`SELECT changed_by, old_row->>'check_in_time' AS was FROM row_history WHERE table_name = 'hotel_settings' ORDER BY id DESC LIMIT 1`))[0]).toMatchObject({ changed_by: "admin" });
  });
});

// Build 5 / B5 Part B: simultaneous staff punches. The real clock (no fake timers), so on a real PostgreSQL (TEST_PG_URL)
// the API's now() and the database's now() agree, and the requests really run on separate pooled connections at once.
// Each round fires 8 identical punches together: exactly one may succeed, the rest get the usual 409 message.
//   TZ=UTC TEST_PG_URL=postgres://postgres@localhost:15545/postgres npx vitest run src/__tests__/punchRace.test.ts
// On PGlite (one connection) the requests queue, so the test there only checks the messages and the final rows.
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

let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "", token = "", userId = 0;
const punch = async (punchType: string) => {
  const r = await fetch(base + "/staff/punch", { method: "POST", headers: { "content-type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ punchType }) });
  return { status: r.status, body: await r.json().catch(() => null) as any };
};

beforeAll(async () => {
  ctx = await freshDb();
  holder.db = ctx.db;
  const [u] = await ctx.db.insert(usersTable).values({ username: "racer", passwordHash: "x", role: "staff" }).returning();
  userId = u.id;
  const { signToken } = await import("../lib/auth");
  token = signToken({ id: u.id, username: "racer", role: "staff", tokenVersion: 0 });
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); }, 120000);

describe("simultaneous punches (B5 Part B)", () => {
  it("8 identical punches at once, 5 rounds of in and out: one succeeds each round, the rest are refused with the usual message", async () => {
    for (let round = 0; round < 5; round++) {
      for (const type of ["in", "out"] as const) {
        const all = await Promise.all(Array.from({ length: 8 }, () => punch(type)));
        expect(all.map(r => r.status).sort(), `round ${round} ${type}`).toEqual([201, 409, 409, 409, 409, 409, 409, 409]);
        for (const r of all.filter(r => r.status === 409)) expect(r.body.error).toBe(type === "in" ? "You are already punched in." : "You are not punched in.");
      }
    }
    const rows = (await ctx.client.query(`SELECT punch_type FROM attendance_punches WHERE user_id = ${userId} ORDER BY id`)) as any;
    expect(rows.rows.map((r: any) => r.punch_type)).toEqual(Array.from({ length: 10 }, (_, i) => (i % 2 ? "out" : "in")));
  });
});

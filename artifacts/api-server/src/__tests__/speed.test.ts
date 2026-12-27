// Speed (2026-11-30): the browser's "may I?" (CORS preflight) is remembered for 2 hours instead of 5 seconds, Chrome's
// private-network question is answered, and the Speed card's routes (gzip: ordersPerf.test.ts) (ping public, server admin only,
// with the slowest calls). PGlite + the real app.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import type { AddressInfo } from "node:net";

vi.stubEnv("ALLOWED_ORIGINS", "https://lhc.example");
vi.stubEnv("PUBLIC_API_URL", "http://127.0.0.1:1"); // no tunnel in tests: that figure is simply unreachable
const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});

import { usersTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};

beforeAll(async () => {
  ctx = await freshDb();
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const role of ["admin", "staff"]) {
    const [u] = await ctx.db.insert(usersTable).values({ username: role, passwordHash: "x", role }).returning();
    tokens[role] = signToken({ id: u.id, username: role, role, tokenVersion: 0 });
  }
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 120000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); });

describe("speed", () => {
  it("the preflight is remembered for 2 hours and answers Chrome's private-network question", async () => {
    const r = await fetch(`${base}/orders`, { method: "OPTIONS", headers: { Origin: "https://lhc.example", "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "authorization", "Access-Control-Request-Private-Network": "true" } });
    expect(r.status).toBeLessThan(300);
    expect(r.headers.get("access-control-max-age")).toBe("7200");
    expect(r.headers.get("access-control-allow-private-network")).toBe("true");
    expect(r.headers.get("access-control-allow-origin")).toBe("https://lhc.example");
  });

  it("/speed/ping is public and tiny; /speed/server is the admin's, with the slowest calls", async () => {
    const p = await fetch(`${base}/speed/ping`);
    expect([p.status, p.headers.get("cache-control"), await p.json()]).toEqual([200, "no-store", { ok: true }]);
    expect((await fetch(`${base}/speed/server`, { headers: { Authorization: `Bearer ${tokens.staff}` } })).status).toBe(403);
    for (let i = 0; i < 3; i++) await fetch(`${base}/orders/${100 + i}`, { headers: { Authorization: `Bearer ${tokens.staff}` } });
    const s: any = await (await fetch(`${base}/speed/server`, { headers: { Authorization: `Bearer ${tokens.admin}` } })).json();
    expect(typeof s.dbMs).toBe("number");
    expect(s.localMs).toEqual(expect.any(Number));
    expect(s.tunnelMs).toBeNull();
    expect(s.slow.map((x: any) => x.endpoint)).toContain("GET /api/orders/:id"); // ids folded, so one row per route
    // security-speed-audit: p95 / p99 of the last 24 hours, from the same request log
    expect(s.latency).toEqual({ calls: expect.any(Number), p95Ms: expect.any(Number), p99Ms: expect.any(Number), since: expect.any(String) });
    expect(s.latency.calls).toBeGreaterThanOrEqual(3);
  });
});

// Build 3 Part C: "Back up now". The API writes one request file with only the allowed fields, admin only, never two at once,
// with an audit_log line; the status (admin and accountant) reads the stamp, the request and the last result.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { mkdtempSync, readFileSync, writeFileSync, existsSync, unlinkSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
let server: any, base = "";
const tokens: Record<string, string> = {};
const ROLES = ["admin", "accountant", "supervisor", "reception"];
const dir = mkdtempSync(join(tmpdir(), "bk-"));
const reqDir = join(dir, "backup_requests");
const env = { ...process.env };

async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];

beforeAll(async () => {
  process.env.BACKUP_STAMP_PATH = join(dir, "last_backup.txt");
  delete process.env.BACKUP_REQUEST_DIR; // the default: next to the stamp
  ctx = await freshDb();
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const role of ROLES) {
    const [u] = await ctx.db.insert(usersTable).values({ username: `u_${role}`, passwordHash: "x", role }).returning();
    tokens[role] = signToken({ id: u.id, username: u.username, role, tokenVersion: 0 });
  }
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 120000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); process.env = env; rmSync(dir, { recursive: true, force: true }); });

describe("POST /backups/request and GET /backups/status", () => {
  it("access: only the admin requests; the admin and the accountant see the status", async () => {
    for (const r of ["accountant", "supervisor", "reception"]) expect((await api(r, "POST", "/backups/request", { type: "regular" })).status).toBe(403);
    for (const r of ["supervisor", "reception"]) expect((await api(r, "GET", "/backups/status")).status).toBe(403);
    const s = await api("accountant", "GET", "/backups/status");
    expect(s.status).toBe(200);
    expect(s.body).toMatchObject({ configured: true, stamp: null, pending: null, running: null, last: null });
    expect(s.body.fyLabel).toMatch(/^\d{4}-\d{2}$/);
    expect(existsSync(reqDir)).toBe(false); // nothing written by a refused or read-only call
  });
  it("the body is { type } and nothing else", async () => {
    for (const b of [{}, { type: "full" }, { type: "regular", path: "/tmp/x" }, { type: "regular; rm -rf /" }, ["regular"]])
      expect((await api("admin", "POST", "/backups/request", b)).status, JSON.stringify(b)).toBe(400);
    expect(existsSync(join(reqDir, "request.json"))).toBe(false);
  });
  it("a regular request: one file with only id, type, user and time; a second is refused while it waits; an audit line", async () => {
    const r = await api("admin", "POST", "/backups/request", { type: "regular" });
    expect(r.status).toBe(202);
    const f = JSON.parse(readFileSync(join(reqDir, "request.json"), "utf8"));
    expect(Object.keys(f).sort()).toEqual(["id", "requestedAt", "type", "user"]);
    expect(f).toMatchObject({ type: "regular", user: "u_admin", id: r.body.id });
    expect(f.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(readdirSync(reqDir)).toEqual(["request.json"]); // no temporary file left behind
    expect((await api("admin", "POST", "/backups/request", { type: "fiscal_year" })).status).toBe(409);
    const [a] = await q(`SELECT username, action, ref, detail FROM audit_log WHERE action = 'backup_requested'`);
    expect(a).toMatchObject({ username: "u_admin", action: "backup_requested", ref: r.body.id, detail: "regular backup" });
    expect((await api("accountant", "GET", "/backups/status")).body.pending).toMatchObject({ id: r.body.id, type: "regular" });
  });
  it("refused while one is running; the status shows the stamp (time, file, size) and the last result", async () => {
    const p = join(reqDir, "request.json"), run = join(reqDir, "running.json");
    writeFileSync(run, readFileSync(p)); unlinkSync(p);
    expect((await api("admin", "POST", "/backups/request", { type: "regular" })).status).toBe(409);
    unlinkSync(run);
    writeFileSync(join(reqDir, "result.json"), JSON.stringify({ id: "x", type: "regular", status: "ok", at: "2026-12-16T10:00:00+05:45", file: "cafenexus_20261216_1000.dump", size: 12345, error: null }));
    writeFileSync(process.env.BACKUP_STAMP_PATH!, "2026-12-16T04:15:02+00:00\ncafenexus_20261216_1000.dump\n12345\n");
    const s = (await api("admin", "GET", "/backups/status")).body;
    expect(s.stamp).toEqual({ at: "2026-12-16T04:15:02.000Z", file: "cafenexus_20261216_1000.dump", size: 12345 });
    expect(s.last).toMatchObject({ status: "ok", size: 12345 });
    expect(s.running).toBeNull();
    const { backupStamp } = await import("../lib/owner");
    expect(backupStamp().at?.toISOString()).toBe("2026-12-16T04:15:02.000Z"); // the Owner page's warning reads line 1
  });
  it("a fiscal-year request carries the FY label the API computes (2083/84 -> 2083-84)", async () => {
    const r = await api("admin", "POST", "/backups/request", { type: "fiscal_year" });
    expect(r.status).toBe(202);
    const f = JSON.parse(readFileSync(join(reqDir, "request.json"), "utf8"));
    expect(Object.keys(f).sort()).toEqual(["fyLabel", "id", "requestedAt", "type", "user"]);
    const { fiscalLabel } = await import("../lib/fiscal");
    expect(f.fyLabel).toBe(fiscalLabel().replace("/", "-"));
    expect(f.fyLabel).toMatch(/^[0-9]{4}-[0-9]{2}$/);
    unlinkSync(join(reqDir, "request.json"));
  });
  it("the demo never writes into production's folder; with no folder set up the request is refused", async () => {
    const { requestDir } = await import("../lib/backupRequests");
    process.env.DEMO_MODE = "true"; process.env.BACKUP_REQUEST_DIR = "/mnt/e/lhc_cafe/backup_requests";
    expect(requestDir()).toBeNull();
    process.env.BACKUP_REQUEST_DIR = "/mnt/e/sulimhadesk_demo/backup_requests";
    expect(requestDir()).toBe("/mnt/e/sulimhadesk_demo/backup_requests");
    delete process.env.DEMO_MODE; delete process.env.BACKUP_REQUEST_DIR;
    const stamp = process.env.BACKUP_STAMP_PATH; delete process.env.BACKUP_STAMP_PATH;
    expect((await api("admin", "POST", "/backups/request", { type: "regular" })).status).toBe(503);
    process.env.BACKUP_STAMP_PATH = stamp;
  });
});
